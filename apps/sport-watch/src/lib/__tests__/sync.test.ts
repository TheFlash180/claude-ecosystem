// The two syncs' own rules, tested from the files the edge functions run.
import { describe, expect, it } from 'vitest';
import { emptyIsNormal, resultDue, seasonsToSync, sessionTime } from '../../../supabase/functions/sync-f1/calendar';
import { kickoffOf } from '../../../supabase/functions/sync-rugby/kickoff';

const day = (ymd: string) => new Date(`${ymd}T05:37:00Z`);

describe('the F1 calendar', () => {
  it('asks for next season from October', () => {
    expect(seasonsToSync(day('2026-09-30'))).toEqual([2026]);
    expect(seasonsToSync(day('2026-10-01'))).toEqual([2026, 2027]);
    expect(seasonsToSync(day('2027-01-01'))).toEqual([2027]);
  });

  it('takes an empty one as "not out yet" until March, and as a fault after', () => {
    expect(emptyIsNormal(2027, day('2026-12-24'))).toBe(true);
    expect(emptyIsNormal(2027, day('2027-01-01'))).toBe(true);
    expect(emptyIsNormal(2027, day('2027-02-28'))).toBe(true);
    expect(emptyIsNormal(2027, day('2027-03-01'))).toBe(false);
    expect(emptyIsNormal(2026, day('2026-12-24'))).toBe(false);
  });

  it('keeps a missing time missing instead of calling it 14:00', () => {
    expect(sessionTime('2027-03-07', '04:00:00Z')).toEqual({ at: '2027-03-07T04:00:00Z', timeTbc: false });
    expect(sessionTime('2027-03-07')).toEqual({ at: '2027-03-07T10:00:00Z', timeTbc: true });
    expect(sessionTime()).toBeNull();
  });

  it('asks for a result 3 hours after the start, or a day later with no start time', () => {
    const at = '2027-03-07T10:00:00Z';
    const h = (n: number) => Date.parse(at) + n * 3600000;
    expect([resultDue({ at, timeTbc: false }, h(2)), resultDue({ at, timeTbc: false }, h(4))]).toEqual([false, true]);
    expect([resultDue({ at, timeTbc: true }, h(4)), resultDue({ at, timeTbc: true }, h(25))]).toEqual([false, true]);
  });
});

describe('a World Rugby kick-off', () => {
  const of = (iso: string, offset?: number) => kickoffOf(Date.parse(iso), offset);

  it('is the feed\'s own time when there is one', () => {
    // Real 2026 and 2027 fixtures, morning to evening at the ground.
    for (const [iso, offset] of [['2026-09-27T09:30:00Z', 8], ['2026-09-12T20:00:00Z', -4], ['2027-07-10T07:10:00Z', 12], ['2027-10-03T03:45:00Z', 10.5]] as const) {
      expect(of(iso, offset)).toEqual({ at: new Date(iso).toISOString(), timeTbc: false });
    }
  });

  it('is unconfirmed at midnight, on the day it is at the ground', () => {
    // Springboks v Fiji, Gosford: shown as "Fri 17 Sep, 16:00" until this.
    expect(of('2027-09-17T14:00:00Z', 10)).toEqual({ at: '2027-09-18T10:00:00.000Z', timeTbc: true });
    // Midnight UTC, 02:00 at a European ground.
    expect(of('2027-08-14T00:00:00Z', 2)).toEqual({ at: '2027-08-14T10:00:00.000Z', timeTbc: true });
  });

  it('is left alone when the feed gives no offset to judge it by', () => {
    expect(of('2027-09-17T14:00:00Z').timeTbc).toBe(false);
  });
});
