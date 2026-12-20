// Pinned to the household's timezone so local-time helpers have a fixed
// answer. Set before any Date is made.
process.env.TZ = 'Africa/Johannesburg';

import { describe, it, expect } from 'vitest';
import {
  clockTime, dayKey, dayLabel, fromLocalInput, resolveWhen, shortDate, timeProblem, toLocalInput,
} from '../eventTime';
import {
  babyAge, cleanNotes, feedDetails, parseWeight, parseWhole, sleepProblem,
} from '../eventEdit';
import { groupByDay, summarise } from '../days';
import type { TimelineEvent } from '../../types';

describe('local times', () => {
  it('reads an instant as the phone shows it (SAST is UTC+2)', () => {
    expect(clockTime('2026-12-20T01:05:00Z')).toBe('03:05');
    expect(toLocalInput('2026-12-20T01:05:30Z')).toBe('2026-12-20T03:05');
  });

  it('puts 00:30 SAST on its own day, not the UTC one', () => {
    // 22:30 UTC on the 19th is 00:30 on the 20th in Johannesburg.
    expect(dayKey('2026-12-19T22:30:00Z')).toBe('2026-12-20');
  });

  it('round-trips the datetime input', () => {
    expect(fromLocalInput('2026-12-20T03:05')).toBe('2026-12-20T01:05:00.000Z');
    expect(fromLocalInput(toLocalInput('2026-12-18T14:41:00Z'))).toBe('2026-12-18T14:41:00.000Z');
  });

  it('refuses a half-filled or impossible value instead of guessing', () => {
    expect(fromLocalInput('')).toBeNull();
    expect(fromLocalInput('2026-12-20')).toBeNull();
    expect(fromLocalInput('2026-02-31T10:00')).toBeNull();
    expect(fromLocalInput('2026-12-20T25:00')).toBeNull();
  });

  it('labels days', () => {
    expect(dayLabel('2026-12-20', '2026-12-20')).toBe('Today');
    expect(dayLabel('2026-12-19', '2026-12-20')).toBe('Yesterday');
    expect(dayLabel('2026-12-18', '2026-12-20')).toBe('Fri 18 Dec');
    expect(shortDate('2026-09-03')).toBe('3 Sep');
  });

  it('resolves the quick choices against now', () => {
    const now = new Date('2026-12-20T10:00:00Z');
    expect(resolveWhen({ kind: 'now' }, now)).toBe('2026-12-20T10:00:00.000Z');
    expect(resolveWhen({ kind: 'ago', minutes: 15 }, now)).toBe('2026-12-20T09:45:00.000Z');
    expect(resolveWhen({ kind: 'at', local: '2026-12-20T11:30' }, now)).toBe('2026-12-20T09:30:00.000Z');
    expect(resolveWhen({ kind: 'at', local: '' }, now)).toBeNull();
  });

  it('will not save a time that has not happened', () => {
    const now = new Date('2026-12-20T10:00:00Z');
    expect(timeProblem('2026-12-20T09:00:00Z', now)).toBeNull();
    expect(timeProblem('2026-12-20T10:01:00Z', now)).toBeNull(); // the other phone's clock may be ahead
    expect(timeProblem('2026-12-20T11:00:00Z', now)).toMatch(/hasn't happened/);
    expect(timeProblem(null, now)).toMatch(/Choose/);
  });
});

describe('what a form may save', () => {
  it('reads whole numbers strictly', () => {
    expect(parseWhole('', 1, 10, 'ml', true)).toEqual({ ok: true, value: null });
    expect(parseWhole('', 1, 10, 'ml', false).ok).toBe(false);
    expect(parseWhole(' 7 ', 1, 10, 'ml', true)).toEqual({ ok: true, value: 7 });
    expect(parseWhole('7.5', 1, 10, 'ml', true).ok).toBe(false);
    expect(parseWhole('-3', 1, 10, 'ml', true).ok).toBe(false);
    expect(parseWhole('11', 1, 10, 'ml', true).ok).toBe(false);
  });

  it('keeps only the field that belongs to the feed type', () => {
    // A duration typed on Left breast, then switched to Bottle, must not ride along.
    expect(feedDetails('bottle', '15', '90')).toEqual({ ok: true, value: { duration_minutes: null, amount_ml: 90 } });
    expect(feedDetails('breast_left', '15', '90')).toEqual({ ok: true, value: { duration_minutes: 15, amount_ml: null } });
    expect(feedDetails('solid', '15', '90')).toEqual({ ok: true, value: { duration_minutes: null, amount_ml: null } });
    expect(feedDetails('breast_right', '', '')).toEqual({ ok: true, value: { duration_minutes: null, amount_ml: null } });
    expect(feedDetails('bottle', '', 'lots').ok).toBe(false);
  });

  it('never turns kilograms into a 3 g baby', () => {
    expect(parseWeight('3400')).toEqual({ ok: true, value: 3400 });
    const kg = parseWeight('3.4');
    expect(kg.ok).toBe(false);
    if (!kg.ok) expect(kg.error).toMatch(/grams/);
    expect(parseWeight('3,4').ok).toBe(false);
    expect(parseWeight('34').ok).toBe(false);
    expect(parseWeight('').ok).toBe(false);
  });

  it('checks sleep times', () => {
    expect(sleepProblem('2026-12-20T01:00:00Z', null)).toBeNull();
    expect(sleepProblem('2026-12-20T01:00:00Z', '2026-12-20T03:00:00Z')).toBeNull();
    expect(sleepProblem('2026-12-20T03:00:00Z', '2026-12-20T01:00:00Z')).toMatch(/after/);
    expect(sleepProblem('2026-12-20T03:00:00Z', '2026-12-20T03:00:00Z')).toMatch(/after/);
    expect(sleepProblem('2026-12-19T01:00:00Z', '2026-12-20T03:00:00Z')).toMatch(/24 hours/);
  });

  it('saves a blank note as nothing', () => {
    expect(cleanNotes('   ')).toBeNull();
    expect(cleanNotes(' spat up ')).toBe('spat up');
  });
});

describe('age', () => {
  it('counts calendar days from the birth date', () => {
    expect(babyAge(null, '2026-12-20')).toBeNull();
    expect(babyAge('2026-12-21', '2026-12-20')).toBeNull();
    expect(babyAge('2026-12-18', '2026-12-18')).toBe('Born today');
    expect(babyAge('2026-12-18', '2026-12-19')).toBe('1 day old');
    expect(babyAge('2026-12-18', '2026-12-20')).toBe('2 days old');
    expect(babyAge('2026-12-18', '2027-01-01')).toBe('2 weeks old');
    expect(babyAge('2026-12-18', '2027-01-03')).toBe('2 weeks 2 days old');
    expect(babyAge('2026-12-18', '2027-01-02')).toBe('2 weeks 1 day old');
    expect(babyAge('2026-12-18', '2027-03-26')).toBe('14 weeks old');
  });
});

const ev = {
  feed: (id: string, at: string): TimelineEvent => ({ type: 'feed', data: {
    id, baby_id: 'b', logged_by: 'u', feed_type: 'bottle', started_at: at,
    duration_minutes: null, amount_ml: 60, notes: null, created_at: at } }),
  nappy: (id: string, at: string, t: 'wet' | 'dirty' | 'both'): TimelineEvent => ({ type: 'nappy', data: {
    id, baby_id: 'b', logged_by: 'u', nappy_type: t, logged_at: at, notes: null, created_at: at } }),
  sleep: (id: string, at: string, end: string | null): TimelineEvent => ({ type: 'sleep', data: {
    id, baby_id: 'b', logged_by: 'u', started_at: at, ended_at: end, notes: null, created_at: at } }),
};

describe('days', () => {
  it('totals a day: feeds, nappies with both counted as wet and dirty, finished sleep', () => {
    expect(summarise([
      ev.feed('f1', '2026-12-20T06:00:00Z'),
      ev.feed('f2', '2026-12-20T09:00:00Z'),
      ev.nappy('n1', '2026-12-20T06:10:00Z', 'wet'),
      ev.nappy('n2', '2026-12-20T07:10:00Z', 'both'),
      ev.sleep('s1', '2026-12-20T07:00:00Z', '2026-12-20T08:40:00Z'),
      ev.sleep('s2', '2026-12-20T10:00:00Z', null),
    ])).toBe('2 feeds · 2 nappies (2 wet, 1 dirty) · 1h 40m asleep');
    expect(summarise([ev.feed('f1', '2026-12-20T06:00:00Z')])).toBe('1 feed');
  });

  it('groups newest first by the local day, whatever order rows arrive in', () => {
    const groups = groupByDay([
      ev.feed('a', '2026-12-19T21:00:00Z'), // 23:00 on the 19th
      ev.feed('b', '2026-12-19T22:30:00Z'), // 00:30 on the 20th
      ev.nappy('c', '2026-12-20T08:00:00Z', 'wet'),
    ], '2026-12-20');
    expect(groups.map((g) => g.label)).toEqual(['Today', 'Yesterday']);
    expect(groups[0].events.map((e) => e.data.id)).toEqual(['c', 'b']);
    expect(groups[1].events.map((e) => e.data.id)).toEqual(['a']);
  });

  it('orders mixed timestamp formats by instant, not by text', () => {
    const groups = groupByDay([
      ev.feed('z', '2026-12-20T08:00:00Z'),
      ev.feed('plus', '2026-12-20T09:00:00+02:00'), // 07:00Z, earlier
    ], '2026-12-20');
    expect(groups[0].events.map((e) => e.data.id)).toEqual(['z', 'plus']);
  });

  it('gives no total for a day the page may have cut short', () => {
    const groups = groupByDay([
      ev.feed('a', '2026-12-18T08:00:00Z'),
      ev.feed('b', '2026-12-19T08:00:00Z'),
      ev.feed('c', '2026-12-20T08:00:00Z'),
    ], '2026-12-20', '2026-12-19');
    expect(groups.map((g) => g.summary)).toEqual(['1 feed', null, null]);
  });
});

import { sleepState } from '../sleepSummary';

describe('sleep card', () => {
  const now = Date.parse('2026-12-20T10:00:00Z'); // 12:00 SAST
  it('says how long she has been awake since the last sleep ended', () => {
    expect(sleepState([
      { started_at: '2026-12-20T07:40:00Z', ended_at: '2026-12-20T09:20:00Z' },
      { started_at: '2026-12-20T04:00:00Z', ended_at: '2026-12-20T05:00:00Z' },
    ], now)).toEqual({ asleep: false, for: '40m', since: '11:20' });
  });
  it('an open sleep wins, wherever it is in the list', () => {
    expect(sleepState([
      { started_at: '2026-12-20T07:40:00Z', ended_at: '2026-12-20T09:20:00Z' },
      { started_at: '2026-12-20T08:55:00Z', ended_at: null },
    ], now)).toEqual({ asleep: true, for: '1h 5m', since: '10:55' });
  });
  it('is empty with nothing logged', () => {
    expect(sleepState([], now)).toBeNull();
  });
});
