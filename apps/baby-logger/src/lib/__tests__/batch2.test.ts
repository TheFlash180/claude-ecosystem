process.env.TZ = 'Africa/Johannesburg';
import { describe, expect, it } from 'vitest';
import { addMonths, datedSchedule, inDaysText, nextVisit, SCHEDULE } from '../vaccines';
import { centileText, CHART_LINES, growthCheck, kgAtZ, normalCdf, points, zScore } from '../growth';
import * as WHO from '../whoWfaGirls';
import { pooNote } from '../pooColour';
import {
  agoText, isDue, lastSitting, message, nextText, sastClock, SEND_WINDOW_MS,
} from '../../../supabase/functions/send-baby-feed-reminders/due';

describe('vaccine schedule (EPI-SA, PHC Ch. 13 v1.1)', () => {
  it('has every row of 13.2 in order', () => {
    expect(SCHEDULE.map((v) => v.age)).toEqual([
      'At birth', '6 weeks', '10 weeks', '14 weeks', '6 months', '9 months', '12 months', '18 months', '6 years', '12 years',
    ]);
    expect(SCHEDULE.find((v) => v.key === '6w')!.vaccines).toHaveLength(4);
    expect(SCHEDULE.find((v) => v.key === '14w')!.vaccines.join()).toMatch(/Rotavirus 2.*Hexavalent 3.*PCV2/);
  });

  it('dates each visit from the birth date', () => {
    const d = Object.fromEntries(datedSchedule('2026-12-18', '2026-12-20').map((v) => [v.key, v.date]));
    expect(d).toMatchObject({
      birth: '2026-12-18', '6w': '2027-01-29', '10w': '2027-02-26', '14w': '2027-03-26',
      '6m': '2027-06-18', '9m': '2027-09-18', '12m': '2027-12-18', '18m': '2028-06-18', '6y': '2032-12-18',
    });
  });

  it('clamps months to the end of a shorter month', () => {
    expect(addMonths('2026-08-31', 6)).toBe('2027-02-28');
    expect(addMonths('2027-08-31', 6)).toBe('2028-02-29');
    expect(addMonths('2026-12-18', 1)).toBe('2027-01-18');
  });

  it('next visit skips the hospital birth dose and counts today as ahead', () => {
    expect(nextVisit('2026-12-18', '2026-12-20')).toMatchObject({ key: '6w', inDays: 40 });
    expect(nextVisit('2026-12-18', '2027-01-29')).toMatchObject({ key: '6w', inDays: 0 });
    expect(nextVisit('2026-12-18', '2027-01-30')).toMatchObject({ key: '10w' });
    expect(nextVisit('2026-12-18', '2040-01-01')).toBeNull();
  });

  it('reads the gap plainly', () => {
    expect([0, 1, 5, 13, 14, 40].map(inDaysText)).toEqual(['today', 'tomorrow', 'in 5 days', 'in 13 days', 'in 2 weeks', 'in 6 weeks']);
  });
});

describe('WHO weight-for-age (girls)', () => {
  // Rows copied from WHO's own expanded percentile table: P3, P15, P50, P85, P97.
  const table: [number, number[]][] = [
    [0, [2.44, 2.779, 3.232, 3.729, 4.166]],
    [14, [2.702, 3.068, 3.569, 4.131, 4.637]],
    [42, [3.544, 3.98, 4.579, 5.254, 5.866]],
    [98, [4.72, 5.251, 5.983, 6.813, 7.571]],
    [182, [5.806, 6.427, 7.289, 8.277, 9.189]],
    [365, [7.14, 7.891, 8.946, 10.176, 11.331]],
    [730, [9.159, 10.115, 11.474, 13.079, 14.607]],
    [1856, [14.079, 15.823, 18.389, 21.552, 24.697]],
  ];

  it('has every day from birth to five years', () => {
    expect(WHO.M).toHaveLength(1857);
    expect(WHO.L).toHaveLength(1857);
    expect(WHO.S).toHaveLength(1857);
  });

  it("draws WHO's centile lines to the gram", () => {
    for (const [day, ps] of table) {
      CHART_LINES.forEach((line, i) => {
        expect(Math.abs(kgAtZ(WHO, day, line.z)! - ps[i])).toBeLessThan(0.0015);
      });
    }
  });

  it('puts a weight on the median at z 0 and reads the centile back', () => {
    expect(zScore(WHO, 0, 3.2322)).toBeCloseTo(0, 6);
    expect(centileText(zScore(WHO, 0, 2.44)!)).toBe('3rd');
    expect(centileText(zScore(WHO, 42, 5.866)!)).toBe('97th');
    expect(centileText(0)).toBe('50th');
    expect(normalCdf(1.96)).toBeCloseTo(0.975, 4);
  });

  it('suffixes centiles properly and caps the ends', () => {
    const z = (p: number) => { let lo = -5, hi = 5; for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (normalCdf(m) * 100 < p) lo = m; else hi = m; } return lo; };
    expect([1.4, 2, 3, 11, 12, 13, 21, 22, 23, 40].map((p) => centileText(z(p)))).toEqual(
      ['1st', '2nd', '3rd', '11th', '12th', '13th', '21st', '22nd', '23rd', '40th']);
    expect(centileText(-3)).toBe('below the 1st');
    expect(centileText(3)).toBe('above the 99th');
  });

  it("uses WHO's restricted method past ±3 SD (monotone, no blow-up)", () => {
    const sd3 = kgAtZ(WHO, 0, 3)!;
    const sd4 = kgAtZ(WHO, 0, 4)!;
    expect(sd4).toBeGreaterThan(sd3);
    expect(zScore(WHO, 0, sd4)).toBeCloseTo(4, 6);
    expect(zScore(WHO, 0, kgAtZ(WHO, 0, -4)!)).toBeCloseTo(-4, 6);
  });

  it('refuses ages outside the tables', () => {
    expect(zScore(WHO, -1, 3)).toBeNull();
    expect(zScore(WHO, 1857, 20)).toBeNull();
    expect(zScore(WHO, 10, 0)).toBeNull();
  });
});

describe('growth check (NICE NG75 1.2.1)', () => {
  const w = (g: number, on: string, created = on + 'T08:00:00Z') => ({ weight_g: g, measured_at: on, created_at: created });
  // Weight at a given z on a given day, in grams, so cases are stated in centiles.
  const at = (day: number, z: number) => Math.round(kgAtZ(WHO, day, z)! * 1000);
  const dayStr = (n: number) => { const d = new Date('2026-12-18T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

  it('needs a birth date and a birth weight', () => {
    expect(growthCheck(WHO, null, 3000, [])).toBeNull();
    expect(growthCheck(WHO, '2026-12-18', null, [])).toBeNull();
  });

  it('takes birth weight from the birth-day weigh-in when the row has none', () => {
    const g = growthCheck(WHO, '2026-12-18', null, [w(2910, '2026-12-18')])!;
    expect(g.birth.kg).toBe(2.91);
    expect(g.status).toBe('info');
    expect(g.message).toMatch(/^Born on the \d+(st|nd|rd|th) centile/);
  });

  it('keeps the last of two weigh-ins on one day', () => {
    const p = points(WHO, '2026-12-18', [w(3000, '2026-12-20', '2026-12-20T08:00:00Z'), w(3100, '2026-12-20', '2026-12-20T09:00:00Z')]);
    expect(p).toHaveLength(1);
    expect(p[0].kg).toBe(3.1);
  });

  it('never flags a dip in the early days (to 3 weeks)', () => {
    const g = growthCheck(WHO, '2026-12-18', at(0, 0), [w(at(10, -2.5), dayStr(10))])!;
    expect(g.status).toBe('info');
  });

  it('flags a fall of 2 spaces from a birth between the 9th and 91st', () => {
    const fell = growthCheck(WHO, '2026-12-18', at(0, 0), [w(at(42, -1.4), dayStr(42))])!;
    expect(fell.spacesFallen!).toBeGreaterThan(2);
    expect(fell.status).toBe('low');
    expect(fell.message).toMatch(/mention it to your clinic/);
    const ok = growthCheck(WHO, '2026-12-18', at(0, 0), [w(at(42, -1.1), dayStr(42))])!;
    expect(ok.status).toBe('ok');
  });

  it('flags 1 space when born below the 9th, and wants 3 when above the 91st', () => {
    expect(growthCheck(WHO, '2026-12-18', at(0, -1.5), [w(at(42, -1.5 - 0.7), dayStr(42))])!.status).toBe('low');
    expect(growthCheck(WHO, '2026-12-18', at(0, 1.6), [w(at(42, 1.6 - 1.5), dayStr(42))])!.status).toBe('ok');
    expect(growthCheck(WHO, '2026-12-18', at(0, 1.6), [w(at(42, 1.6 - 2.05), dayStr(42))])!.status).toBe('low');
  });

  it('flags anything below the 2nd centile, whatever the birth weight', () => {
    const g = growthCheck(WHO, '2026-12-18', at(0, -2.2), [w(at(42, -2.2), dayStr(42))])!;
    expect(g.status).toBe('low');
    expect(g.message).toMatch(/below the 2nd centile/);
  });

  it('does not flag a rise', () => {
    expect(growthCheck(WHO, '2026-12-18', at(0, -1), [w(at(60, 0.5), dayStr(60))])!.status).toBe('ok');
  });
});

describe('poo colour', () => {
  const now = Date.parse('2026-12-25T10:00:00+02:00');
  const n = (colour: string | null, logged_at: string, nappy_type = 'dirty') => ({ nappy_type, logged_at, colour } as never);

  it('says nothing without a recent coloured poo', () => {
    expect(pooNote([], '2026-12-18', now)).toBeNull();
    expect(pooNote([n(null, '2026-12-25T09:00:00+02:00')], '2026-12-18', now)).toBeNull();
    expect(pooNote([n('yellow', '2026-12-22T09:00:00+02:00')], '2026-12-18', now)).toBeNull();
  });

  it('flags pale and red at once', () => {
    expect(pooNote([n('pale', '2026-12-25T09:00:00+02:00')], '2026-12-18', now)).toMatchObject({ status: 'low' });
    expect(pooNote([n('red', '2026-12-25T09:00:00+02:00', 'both')], '2026-12-18', now)).toMatchObject({ status: 'low' });
  });

  it('meconium is fine early and worth mentioning from day 5', () => {
    const early = Date.parse('2026-12-19T10:00:00+02:00');
    expect(pooNote([n('black', '2026-12-19T09:00:00+02:00')], '2026-12-18', early)).toMatchObject({ status: 'ok' });
    const d5 = pooNote([n('black', '2026-12-22T09:00:00+02:00')], '2026-12-18', Date.parse('2026-12-22T10:00:00+02:00'));
    expect(d5).toMatchObject({ status: 'low' });
    expect(d5!.message).toMatch(/day 5/);
  });

  it('uses the latest coloured poo, ignoring wet nappies', () => {
    const list = [n('black', '2026-12-24T09:00:00+02:00'), n('yellow', '2026-12-25T08:00:00+02:00'), n(null, '2026-12-25T09:30:00+02:00', 'wet')];
    expect(pooNote(list, '2026-12-18', now)).toMatchObject({ colour: 'yellow', status: 'ok' });
  });

  it('uses the SAST calendar day for day of life', () => {
    // 23:30 SAST on the 21st is the 21st in SA (day 4), though UTC says the 21st too; 00:30 SAST on the 22nd is day 5.
    const late = pooNote([n('black', '2026-12-21T23:30:00+02:00')], '2026-12-18', Date.parse('2026-12-22T01:00:00+02:00'));
    expect(late).toMatchObject({ status: 'ok' });
    const after = pooNote([n('black', '2026-12-22T00:30:00+02:00')], '2026-12-18', Date.parse('2026-12-22T01:00:00+02:00'));
    expect(after).toMatchObject({ status: 'low' });
  });
});

describe('feed-due push rules (send-baby-feed-reminders/due.ts)', () => {
  const f = (started_at: string, feed_type = 'breast_left', duration_minutes: number | null = 15, amount_ml: number | null = null) =>
    ({ started_at, feed_type, duration_minutes, amount_ml });
  const T = (s: string) => Date.parse(s);

  it('finds the start of the last sitting, joining a second side', () => {
    const s = lastSitting([
      f('2026-12-20T08:00:00Z', 'breast_left', 10),
      f('2026-12-20T08:20:00Z', 'breast_right', 8),   // 10 min after the left ended: same sitting
      f('2026-12-20T05:00:00Z'),
    ])!;
    expect(s.start).toBe(T('2026-12-20T08:00:00Z'));
    expect(s.latest.feed_type).toBe('breast_right');
    expect(lastSitting([])).toBeNull();
  });

  it('starts a new sitting after a real gap', () => {
    const s = lastSitting([f('2026-12-20T08:00:00Z', 'breast_left', 10), f('2026-12-20T08:40:00Z', 'bottle', null)])!;
    expect(s.start).toBe(T('2026-12-20T08:40:00Z'));
  });

  it('is due once the gap has passed, and only once per feed', () => {
    const start = T('2026-12-20T08:00:00Z');
    const dev = { every_minutes: 180, last_feed_at: null };
    expect(isDue(start, dev, T('2026-12-20T10:59:00Z'))).toBe(false);
    expect(isDue(start, dev, T('2026-12-20T11:00:00Z'))).toBe(true);
    expect(isDue(start, { ...dev, last_feed_at: '2026-12-20T08:00:00.000Z' }, T('2026-12-20T11:10:00Z'))).toBe(false);
    // A newer feed re-arms it.
    expect(isDue(T('2026-12-20T11:05:00Z'), { ...dev, last_feed_at: '2026-12-20T08:00:00.000Z' }, T('2026-12-20T14:05:00Z'))).toBe(true);
  });

  it('stays quiet when the moment has long passed', () => {
    const start = T('2026-12-20T08:00:00Z');
    expect(isDue(start, { every_minutes: 180, last_feed_at: null }, start + 180 * 60000 + SEND_WINDOW_MS + 1)).toBe(false);
  });

  it('keeps the gap inside 1–6 hours whatever is stored', () => {
    const start = T('2026-12-20T08:00:00Z');
    expect(isDue(start, { every_minutes: 5, last_feed_at: null }, start + 30 * 60000)).toBe(false);
  });

  it('writes the push in SAST with the next side', () => {
    expect(sastClock(T('2026-12-20T22:30:00Z'))).toBe('00:30');
    expect(agoText(185 * 60000)).toBe('3h 5m');
    expect(agoText(180 * 60000)).toBe('3h');
    expect(nextText(f('x', 'breast_left'))).toBe('Right side next.');
    expect(nextText(f('x', 'bottle', null, 90))).toBe('Last was a 90 ml bottle.');
    const m = message('Lezay Trollip', T('2026-12-20T08:00:00Z'), f('x', 'breast_right'), T('2026-12-20T11:02:00Z'));
    expect(m).toEqual({
      title: 'Lezay may be ready for a feed',
      body: 'Last feed started 3h 2m ago, at 10:00. Left side next.',
    });
    expect(message(null, 0, f('x', 'solid'), 60000).title).toBe('Baby may be ready for a feed');
  });
});
