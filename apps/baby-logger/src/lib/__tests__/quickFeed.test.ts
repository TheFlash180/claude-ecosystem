process.env.TZ = 'Africa/Johannesburg';
import { describe, expect, it } from 'vitest';
import { quickFeeds, SUGGEST_FOR_MS, validTap, type QuickType } from '../quickFeed';
import { feedActions, nudgeDue, nudgeMessage } from '../../../supabase/functions/send-baby-feed-reminders/due';

const T = (s: string) => Date.parse(s);
const NOW = T('2026-12-24T03:00:00+02:00');
const fed = (feed_type: 'breast_left' | 'breast_right' | 'bottle' | 'solid', hoursAgo: number) =>
  ({ feed_type, started_at: new Date(NOW - hoursAgo * 3600000).toISOString() });

describe('one-tap feed buttons', () => {
  it('leads with the other side, and offers the same side too', () => {
    expect(quickFeeds([fed('breast_left', 3), fed('breast_right', 6)], NOW)).toEqual({ main: 'breast_right', others: ['breast_left'] });
    expect(quickFeeds([fed('breast_right', 3)], NOW)).toEqual({ main: 'breast_left', others: ['breast_right'] });
  });
  it('repeats a bottle but keeps both sides in reach', () => {
    expect(quickFeeds([fed('bottle', 2)], NOW)).toEqual({ main: 'bottle', others: ['breast_left', 'breast_right'] });
  });
  it('does not guess a side once feeds have clearly gone unlogged', () => {
    expect(quickFeeds([fed('breast_left', SUGGEST_FOR_MS / 3600000 + 1)], NOW)).toEqual({ main: null, others: ['breast_left', 'breast_right'] });
    expect(quickFeeds([], NOW)).toEqual({ main: null, others: ['breast_left', 'breast_right', 'bottle'] });
  });
  it('looks past solids', () => {
    expect(quickFeeds([fed('solid', 1), fed('breast_left', 3)], NOW).main).toBe('breast_right');
  });
  it('the notification leads with the same one', () => {
    for (const type of ['breast_left', 'breast_right', 'bottle'] as const) {
      const row = { ...fed(type, 3), duration_minutes: null };
      expect(feedActions(row)[0].action).toBe(quickFeeds([row], NOW).main);
    }
    const all = (['breast_left', 'breast_right', 'bottle', 'solid'] as const)
      .flatMap((t) => feedActions({ ...fed(t, 1), duration_minutes: null }));
    for (const a of all) expect(validTap({ id: crypto.randomUUID(), feed_type: a.action as QuickType, at: NOW }, NOW)).toBe(true);
  });
});

describe('taps left by the notification', () => {
  const ok = { id: '11111111-1111-4111-8111-111111111111', feed_type: 'breast_left', at: NOW - 1000 };
  it('accepts a tap, however long it waited', () => {
    expect(validTap(ok, NOW)).toBe(true);
    expect(validTap({ ...ok, at: NOW - 3 * 86400000 }, NOW)).toBe(true);
  });
  it('refuses anything else', () => {
    for (const bad of [null, 'x', {}, { ...ok, id: 'x' }, { ...ok, feed_type: 'solid' }, { ...ok, feed_type: 'toString' }, { ...ok, at: NOW + 3600000 }]) {
      expect(validTap(bad, NOW)).toBe(false);
    }
  });
});

describe('nothing logged today', () => {
  const yesterday = T('2026-12-23T22:00:00+02:00');
  const at = (hhmm: string) => T(`2026-12-24T${hhmm}:00+02:00`);
  it('speaks from midday until six, once a day', () => {
    expect(nudgeDue(yesterday, null, at('11:59'))).toBe(false);
    expect(nudgeDue(yesterday, null, at('12:00'))).toBe(true);
    expect(nudgeDue(yesterday, '2026-12-23', at('17:59'))).toBe(true);
    expect(nudgeDue(yesterday, '2026-12-24', at('12:10'))).toBe(false);
    expect(nudgeDue(yesterday, null, at('18:00'))).toBe(false);
  });
  it('counts the day in South Africa, not UTC', () => {
    expect(nudgeDue(at('00:30'), null, at('12:00'))).toBe(false); // still the 23rd in UTC
  });
  it('is quiet with an empty log, and after a week of nothing', () => {
    expect(nudgeDue(null, null, at('12:00'))).toBe(false);
    expect(nudgeDue(at('12:00') - 8 * 86400000, null, at('12:00'))).toBe(false);
  });
  it('blames nobody', () => {
    expect(nudgeMessage('Test Name')).toEqual({
      title: 'Nothing logged for Test today', body: 'One tap logs the next feed. No need to fill in what was missed.',
    });
  });
});
