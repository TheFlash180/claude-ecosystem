process.env.TZ = 'Africa/Johannesburg';

import { describe, it, expect } from 'vitest';
import {
  dayOfLife, expectedFor, nextFeed, onTrack, pctText, sittings, weightCheck,
} from '../guidance';
import { RED_FLAGS, weekGuide } from '../weekGuide';
import {
  clockText, currentSide, isRunning, pauseTimer, resumeTimer, startTimer, switchSide, timerToFeed, totals,
} from '../feedTimer';

const MIN = 60000;
const H = 60 * MIN;
const T0 = Date.parse('2026-12-20T10:00:00Z'); // 12:00 SAST
const feed = (msBefore: number, duration: number | null = null) =>
  ({ started_at: new Date(T0 - msBefore).toISOString(), duration_minutes: duration });
const nappy = (msBefore: number, t: 'wet' | 'dirty' | 'both') =>
  ({ logged_at: new Date(T0 - msBefore).toISOString(), nappy_type: t });

describe('day of life', () => {
  it('counts the birth date as day 1', () => {
    expect(dayOfLife('2026-12-18', '2026-12-18')).toBe(1);
    expect(dayOfLife('2026-12-18', '2026-12-20')).toBe(3);
    expect(dayOfLife('2026-12-18', '2026-12-17')).toBeNull();
    expect(dayOfLife(null, '2026-12-20')).toBeNull();
  });
});

describe('what to expect (UNICEF UK / NHS / AAP)', () => {
  it('follows the published bands', () => {
    expect(expectedFor(1)).toEqual({ feeds: 3, wet: 1, dirty: 1 });
    expect(expectedFor(2)).toEqual({ feeds: 8, wet: 2, dirty: 1 });
    expect(expectedFor(3)).toEqual({ feeds: 8, wet: 3, dirty: 2 });
    expect(expectedFor(4)).toEqual({ feeds: 8, wet: 4, dirty: 2 });
    expect(expectedFor(6)).toEqual({ feeds: 8, wet: 6, dirty: 2 });
    expect(expectedFor(20)).toEqual({ feeds: 8, wet: 6, dirty: 2 });
  });
  it('stops giving a number where the guidance does', () => {
    expect(expectedFor(29)).toEqual({ feeds: null, wet: 6, dirty: null });
    expect(expectedFor(43)).toEqual({ feeds: null, wet: null, dirty: null });
  });
});

describe('sittings', () => {
  it('counts a second side or a top-up minutes later as the same feed', () => {
    expect(sittings([
      feed(3 * H, 15),            // 09:00 for 15 min
      feed(3 * H - 20 * MIN, 10), // 09:20, 5 min after the first ended
      feed(30 * MIN, null),       // 11:30
    ])).toHaveLength(2);
  });
  it('keeps feeds an hour apart separate, whatever order they arrive in', () => {
    expect(sittings([feed(1 * H), feed(4 * H), feed(2 * H + 30 * MIN)])).toHaveLength(3);
  });
});

describe('on track', () => {
  const dayOfFeeds = Array.from({ length: 9 }, (_, i) => feed(i * 2.5 * H + MIN, 15));
  const nappies = [
    nappy(1 * H, 'wet'), nappy(4 * H, 'both'), nappy(8 * H, 'wet'), nappy(12 * H, 'dirty'),
    nappy(30 * H, 'wet'), // outside the 24 hours
  ];

  it('ticks what meets the day and flags what is short, once a full day is logged', () => {
    const t = onTrack(dayOfFeeds, nappies, 4, T0 - 30 * H, T0);
    expect(t.fullDay).toBe(true);
    expect(t.lines.map((l) => [l.key, l.count, l.status])).toEqual([
      ['feeds', 9, 'ok'],
      ['wet', 3, 'low'],   // day 4 expects 4
      ['dirty', 2, 'ok'],  // "both" counts for each
    ]);
  });

  it('flags nothing while logging has covered less than a day', () => {
    const t = onTrack([feed(MIN)], [], 3, T0 - 2 * H, T0);
    expect(t.fullDay).toBe(false);
    expect(t.lines.every((l) => l.status === 'info')).toBe(true);
  });

  it('a full day with nothing logged at all is not a full day', () => {
    expect(onTrack([], [], 3, null, T0).fullDay).toBe(false);
  });
});

describe('next feed', () => {
  it('estimates from her usual gap lately', () => {
    // Feeds at 06:00, 08:30, 11:00 SAST: gaps 2h30 and 2h30.
    const n = nextFeed([feed(6 * H), feed(3.5 * H), feed(1 * H)], 3, T0)!;
    expect(n.typicalGapMs).toBe(2.5 * H);
    expect(n.aroundMs).toBe(T0 - 1 * H + 2.5 * H);
    expect(n.overdue).toBe(false);
  });

  it('takes the middle gap, so one long night stretch does not skew it', () => {
    const n = nextFeed([feed(10 * H), feed(5 * H), feed(3 * H), feed(1 * H)], 3, T0)!;
    expect(n.typicalGapMs).toBe(2 * H);
  });

  it('says nothing about rhythm with fewer than three feeds', () => {
    const n = nextFeed([feed(1 * H), feed(3 * H)], 3, T0)!;
    expect(n.typicalGapMs).toBeNull();
    expect(n.aroundMs).toBeNull();
  });

  it('prompts a feed past 3 hours in the first four weeks only', () => {
    expect(nextFeed([feed(3 * H + MIN)], 5, T0)!.overdue).toBe(true);
    expect(nextFeed([feed(3 * H - MIN)], 5, T0)!.overdue).toBe(false);
    expect(nextFeed([feed(4 * H)], 40, T0)!.overdue).toBe(false);
    expect(nextFeed([], 5, T0)).toBeNull();
  });
});

describe('weight against birth weight', () => {
  const w = (g: number, on: string) => ({ weight_g: g, measured_at: on, created_at: on + 'T10:00:00Z' });

  it('uses the weigh-in on the birth date when the birth weight is not set', () => {
    const c = weightCheck(null, '2026-12-18', [w(3240, '2026-12-18'), w(3050, '2026-12-21')])!;
    expect(c.birthG).toBe(3240);
    expect(c.latestG).toBe(3050);
    expect(pctText(c.pct!)).toBe('−5.9%');
    expect(c.status).toBe('ok');
    expect(c.message).toMatch(/normal/);
  });

  it('flags more than 10% lost', () => {
    const c = weightCheck(3240, '2026-12-18', [w(2900, '2026-12-21')])!;
    expect(c.status).toBe('low');
    expect(c.message).toMatch(/10%/);
  });

  it('flags still below birth weight after three weeks, not before', () => {
    expect(weightCheck(3240, '2026-12-18', [w(3200, '2027-01-07')])!.status).toBe('ok');  // day 21
    expect(weightCheck(3240, '2026-12-18', [w(3200, '2027-01-08')])!.status).toBe('low'); // day 22
  });

  it('is happy once she is back above birth weight', () => {
    const c = weightCheck(3240, '2026-12-18', [w(3300, '2026-12-30')])!;
    expect(c.status).toBe('ok');
    expect(pctText(c.pct!)).toBe('+1.9%');
  });

  it('waits for a later weigh-in, and needs a birth weight', () => {
    expect(weightCheck(null, '2026-12-18', [w(3240, '2026-12-18')])!.latestG).toBeNull();
    expect(weightCheck(null, '2026-12-18', [w(3100, '2026-12-21')])).toBeNull();
  });
});

describe('week guide and red flags', () => {
  it('changes with her age', () => {
    expect(weekGuide(1).title).toBe('The first days');
    expect(weekGuide(3).title).toBe('The first days');
    expect(weekGuide(4).title).toBe('The end of week one');
    expect(weekGuide(14).title).toBe('Week two');
    expect(weekGuide(42).title).toBe('Weeks five and six');
    expect(weekGuide(200).title).toBe('From three months');
  });
  it('names the fever threshold for under 3 months', () => {
    expect(RED_FLAGS.sameDay.join(' ')).toMatch(/38°C/);
  });
});

describe('feed timer', () => {
  it('times sides, pauses and switches from timestamps', () => {
    let t = startTimer('id1', 'left', T0);
    expect(isRunning(t)).toBe(true);
    t = switchSide(t, T0 + 12 * MIN);
    expect(currentSide(t)).toBe('right');
    t = pauseTimer(t, T0 + 15 * MIN);
    expect(isRunning(t)).toBe(false);
    // Paused time does not count.
    t = resumeTimer(t, T0 + 25 * MIN);
    expect(currentSide(t)).toBe('right');
    expect(totals(t, T0 + 30 * MIN)).toEqual({ left: 12 * MIN, right: 8 * MIN, total: 20 * MIN });
  });

  it('saves one feed: the starting side, the minutes timed, how the sides split', () => {
    let t = startTimer('id1', 'left', T0);
    t = switchSide(t, T0 + 12 * MIN);
    const r = timerToFeed(t, T0 + 20 * MIN);
    expect(r).toEqual({ ok: true, row: {
      id: 'id1', feed_type: 'breast_left', duration_minutes: 20,
      started_at: new Date(T0).toISOString(), notes: 'Left 12 min, then right 8 min',
    } });
  });

  it('one side only has no note', () => {
    const r = timerToFeed(startTimer('id2', 'right', T0), T0 + 14 * MIN + 20000);
    expect(r.ok && r.row).toMatchObject({ feed_type: 'breast_right', duration_minutes: 14, notes: null });
  });

  it('ignores a switch tapped by mistake and switched straight back', () => {
    let t = startTimer('id3', 'left', T0);
    t = switchSide(t, T0 + 5 * MIN);
    t = switchSide(t, T0 + 5 * MIN + 10000);
    const r = timerToFeed(t, T0 + 15 * MIN);
    expect(r.ok && r.row).toMatchObject({ feed_type: 'breast_left', notes: null });
  });

  it('refuses a few seconds, and a timer left running for hours', () => {
    expect(timerToFeed(startTimer('a', 'left', T0), T0 + 20000).ok).toBe(false);
    expect(timerToFeed(startTimer('a', 'left', T0), T0 + 4 * H).ok).toBe(false);
  });

  it('shows a clock', () => {
    expect(clockText(0)).toBe('0:00');
    expect(clockText(65000)).toBe('1:05');
    expect(clockText(12 * MIN + 3000)).toBe('12:03');
    expect(clockText(H + 2 * MIN)).toBe('1:02:00');
  });
});
