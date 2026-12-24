import { describe, expect, it } from 'vitest';
import { DEFAULT_CATEGORIES, toCatMap, type SportEvent } from '../config';
import { arrange, awaitedSeason, shortResult, town } from '../list';

const CATS = toCatMap(DEFAULT_CATEGORIES);
const NOW = Date.parse('2026-12-24T10:00:00Z');
const ev = (id: string, date: string | null, over: Partial<SportEvent> = {}): SportEvent => ({
  id, sport: 'rugby', competition: 'The Rugby Championship · Test 1', home: 'All Blacks', away: 'Springboks',
  homeFlag: '', awayFlag: '', date: date ? new Date(date) : null, ...over,
});
const ids = (l: SportEvent[]) => l.map((e) => e.id);

describe('arrange', () => {
  it('shows the next match once, and the rest by month', () => {
    const page = arrange([
      ev('fiji', '2027-09-18T10:00:00Z', { timeTBC: true }), ev('one', '2027-07-10T07:10:00Z'), ev('two', '2027-07-17T07:10:00Z'),
      ev('ita', '2027-10-03T03:45:00Z', { competition: "Men's Rugby World Cup" }),
      ev('geo', '2027-10-10T06:45:00Z', { competition: "Men's Rugby World Cup" }),
    ], CATS, NOW);
    expect(page.next?.id).toBe('one');
    expect(page.months.map((m) => [m.title, ids(m.events)])).toEqual([
      ['July 2027', ['two']], ['September 2027', ['fiji']], ['October 2027 · Rugby World Cup', ['ita', 'geo']],
    ]);
  });

  it('does not name a cup over a month that mixes two', () => {
    const page = arrange([ev('a', '2027-07-01T10:00:00Z'), ev('b', '2027-07-10T10:00:00Z'),
      ev('c', '2027-07-12T10:00:00Z', { sport: 'f1', competition: 'Formula 1 2027 · Round 9' })], CATS, NOW);
    expect(page.months[0].title).toBe('July 2027');
  });

  it('keeps a match that is on at the top', () => {
    expect(arrange([ev('on', '2026-12-24T09:00:00Z'), ev('later', '2026-12-24T18:00:00Z')], CATS, NOW).next?.id).toBe('on');
  });

  it('lists a match with no day apart, and never as next', () => {
    const page = arrange([ev('tbc', null), ev('hinted', '2027-01-01T10:00:00Z', { dateTBC: true })], CATS, NOW);
    expect([page.next, ids(page.undated)]).toEqual([null, ['tbc', 'hinted']]);
  });

  it('plays back results for a month, newest first, without the sessions that never get one', () => {
    const page = arrange([
      ev('old', '2026-11-20T16:00:00Z', { result: 'won' }),
      ev('slot', '2026-11-29T16:40:00Z'),
      ev('final', '2026-11-29T16:40:00Z', { result: 'lost' }),
      ev('race', '2026-12-06T13:00:00Z', { sport: 'f1', f1Session: 'race', result: '🏆 X' }),
      ev('quali', '2026-12-23T14:00:00Z', { sport: 'f1', f1Session: 'qualifying' }),
      ev('yesterday', '2026-12-23T15:00:00Z'),
    ], CATS, NOW);
    expect(ids(page.played)).toEqual(['yesterday', 'race', 'final']);
  });
});

describe('awaitedSeason', () => {
  const race = (date: string) => ev(date, date, { sport: 'f1', away: null });
  it('names next year between seasons, and stops the day it is out', () => {
    expect(awaitedSeason([race('2026-12-06T13:00:00Z')], CATS, NOW)).toBe(2027);
    expect(awaitedSeason([race('2026-12-06T13:00:00Z')], CATS, Date.parse('2027-01-20T10:00:00Z'))).toBe(2027);
    expect(awaitedSeason([race('2026-12-06T13:00:00Z'), race('2027-03-07T04:00:00Z')], CATS, NOW)).toBeNull();
    expect(awaitedSeason([ev('r', '2026-11-01T10:00:00Z')], CATS, NOW)).toBeNull();
  });
});

describe('what fits on a row', () => {
  it('town', () => {
    expect(town('Eden Park, Auckland')).toBe('Auckland');
    expect(town('Twickenham')).toBe('Twickenham');
    expect(town(undefined)).toBe('');
  });

  it('result', () => {
    const r = (result: string, away: string | null = 'Springboks') => shortResult(ev('x', null, { home: 'France', away, result }));
    expect(r('France 40 - 34 Springboks')).toBe('40 - 34');
    expect(r('France win on points after Springboks')).toBe('France win on points after Springboks');
    expect(r('🏆 Max Verstappen (Red Bull)', null)).toBe('🏆 Max Verstappen');
    expect(r('Du Plessis by KO')).toBe('Du Plessis by KO');
  });
});
