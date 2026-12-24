import { describe, expect, it } from 'vitest';
import { clock, countdown, dayInMonth, DEFAULT_LIVE_DURATION, fmtDate, isOn, isOver, longDate, monthTitle, whenText } from '../time';

const NOW = Date.parse('2026-07-10T12:00:00Z'); // 14:00 SAST, a Friday
const at = (iso: string) => ({ date: new Date(iso) });
const inMinutes = (m: number) => ({ date: new Date(NOW + m * 60000) });

describe('isOn and isOver', () => {
  it('runs from kick-off until the usual length has passed', () => {
    expect(isOn(inMinutes(1), NOW)).toBe(false);
    expect(isOn(inMinutes(0), NOW)).toBe(true);
    expect(isOn(inMinutes(-119), NOW)).toBe(true);
    expect(isOver(inMinutes(-119), NOW)).toBe(false);
    expect(isOn({ date: new Date(NOW - DEFAULT_LIVE_DURATION) }, NOW)).toBe(false);
    expect(isOver({ date: new Date(NOW - DEFAULT_LIVE_DURATION) }, NOW)).toBe(true);
  });

  it('respects a longer sport (MMA cards run about 5 hours)', () => {
    expect(isOn(inMinutes(-180), NOW, 5 * 3600000)).toBe(true);
  });

  it('is neither for a match with no day yet', () => {
    expect(isOn({ date: null }, NOW)).toBe(false);
    expect(isOver({ date: null }, NOW)).toBe(false);
    expect(isOver({ ...inMinutes(-9999), dateTBC: true }, NOW)).toBe(false);
  });

  it('with no confirmed time is never "on", and is over only once its day is', () => {
    const today = { ...at('2026-07-10T10:00:00Z'), timeTBC: true };
    expect(isOn(today, NOW)).toBe(false);
    expect(isOver(today, NOW)).toBe(false);
    expect(isOver(today, Date.parse('2026-07-10T21:59:00Z'))).toBe(false); // 23:59 SAST
    expect(isOver(today, Date.parse('2026-07-10T22:01:00Z'))).toBe(true);
  });
});

describe('countdown', () => {
  it('counts calendar days, then hours and minutes on the last one', () => {
    expect(countdown(at('2027-07-10T07:10:00Z'), Date.parse('2026-12-24T18:00:00Z'))).toEqual({ big: '198', small: 'days to go' });
    expect(countdown(inMinutes(1441), NOW)).toEqual({ big: '1', small: 'day to go' });
    expect(countdown(inMinutes(1439), NOW)).toEqual({ big: '23 h 59 min', small: 'to go' });
    expect(countdown(inMinutes(42), NOW)).toEqual({ big: '42 min', small: 'to go' });
    expect(countdown(inMinutes(-1), NOW)).toBeNull();
    expect(countdown({ date: null }, NOW)).toBeNull();
  });

  it('never counts down to a time nobody has confirmed', () => {
    expect(countdown({ ...at('2026-07-11T10:00:00Z'), timeTBC: true }, NOW)).toEqual({ big: '1', small: 'day to go' });
    expect(countdown({ ...at('2026-07-10T10:00:00Z'), timeTBC: true }, NOW)).toEqual({ big: 'Today', small: '' });
  });
});

describe('how a date reads', () => {
  // 22:30 UTC = 00:30 SAST the NEXT day.
  const late = new Date('2026-07-10T22:30:00Z');

  it('is the South African day and time', () => {
    expect(clock(late)).toBe('00:30');
    expect(fmtDate(late)).toBe('Sat 11 Jul');
    expect(longDate(late)).toBe('Sat 11 July 2026');
    expect(monthTitle(new Date('2026-07-31T22:30:00Z'))).toBe('August 2026');
  });

  it('names today and tomorrow across the midnight boundary', () => {
    expect(dayInMonth(new Date('2026-07-10T21:00:00Z'), NOW)).toBe('Today');
    expect(dayInMonth(late, NOW)).toBe('Tomorrow');
    expect(dayInMonth(new Date('2026-07-12T10:00:00Z'), NOW)).toBe('Sun 12');
  });

  it('says when the time or the day is not known', () => {
    expect(whenText(at('2027-09-18T10:00:00Z'))).toBe('Sat 18 Sep · 12:00');
    expect(whenText({ ...at('2027-09-18T10:00:00Z'), timeTBC: true })).toBe('Sat 18 Sep · time not confirmed yet');
    expect(whenText({ date: null })).toBe('Date to be announced');
  });
});
