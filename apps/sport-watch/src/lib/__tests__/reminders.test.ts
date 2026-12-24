import { describe, expect, it } from 'vitest';
import type { SportEvent } from '../config';
import { canRemind, matchServer, pruneToExisting, type BellServer, type Wanted } from '../reminders';

describe('pruneToExisting', () => {
  it('keeps only ids that still exist in the calendar', () => {
    const pruned = pruneToExisting(new Set(['1', '2', '20', '21']), new Set(['1', '2', '3']));
    expect([...pruned].sort()).toEqual(['1', '2']);
  });

  it('is a no-op when everything still exists', () => {
    const pruned = pruneToExisting(new Set(['1', 'f1-2026-r11-race']), new Set(['1', 'f1-2026-r11-race', '3']));
    expect(pruned.size).toBe(2);
  });

  it('handles an empty reminder set', () => {
    expect(pruneToExisting(new Set(), new Set(['1'])).size).toBe(0);
  });
});

const NOW = Date.parse('2026-12-24T10:00:00Z');
const ev = (id: string, over: Partial<SportEvent> = {}): SportEvent => ({
  id, sport: 'rugby', competition: '', home: id, away: null, homeFlag: '', awayFlag: null,
  date: new Date('2027-07-10T07:10:00Z'), ...over,
});

function fake(held: [string, number][] = []) {
  const s = { held: new Map(held), writes: 0, down: false, refuse: false, onWrite: () => {} };
  const server: BellServer = {
    list: async () => (s.down ? null : new Map(s.held)),
    set: async (e, lead) => { s.writes++; if (!s.refuse) s.held.set(e.id, lead); s.onWrite(); },
    remove: async (id) => { s.writes++; if (!s.refuse) s.held.delete(id); },
  };
  return { s, server };
}
const want = (bells: string[], leads: Wanted['leads'] = {}): Wanted =>
  ({ events: [ev('a'), ev('b'), ev('gone', { date: new Date('2026-01-01T10:00:00Z') })], bells: new Set(bells), leads });

describe('matchServer', () => {
  it('adds, corrects and removes until the two agree', async () => {
    const { s, server } = fake([['b', 60], ['old', 60]]);
    expect(await matchServer(server, () => want(['a', 'b'], { b: 1440 }), true, NOW)).toBe(true);
    expect([...s.held]).toEqual([['b', 1440], ['a', 60]]);
  });

  it('writes nothing when they already do, and leaves a lead nobody changed here', async () => {
    const { s, server } = fake([['a', 180]]);
    expect(await matchServer(server, () => want(['a']), true, NOW)).toBe(true);
    expect(s.writes).toBe(0);
  });

  it('never says yes when the server is down, or takes the write and does not keep it', async () => {
    const { s, server } = fake();
    s.down = true;
    expect(await matchServer(server, () => want(['a']), true, NOW)).toBe(false);
    s.down = false; s.refuse = true;
    expect(await matchServer(server, () => want(['a']), true, NOW)).toBe(false);
  });

  it('picks up a bell tapped while it runs', async () => {
    const { s, server } = fake();
    const bells = ['a'];
    s.onWrite = () => { if (!bells.includes('b')) bells.push('b'); };
    expect(await matchServer(server, () => want(bells), true, NOW)).toBe(true);
    expect([...s.held.keys()]).toEqual(['a', 'b']);
  });

  it('without permission removes but does not add', async () => {
    const { s, server } = fake([['old', 60]]);
    expect(await matchServer(server, () => want(['a']), false, NOW)).toBe(true);
    expect(s.held.size).toBe(0);
  });

  it('asks nothing for a match that has started', async () => {
    const { s, server } = fake();
    expect(await matchServer(server, () => want(['gone']), true, NOW)).toBe(true);
    expect(s.writes).toBe(0);
  });
});

describe('canRemind', () => {
  it('takes a match with no confirmed time, even past midday on the day', () => {
    const day = new Date('2026-12-24T10:00:00Z');
    expect(canRemind(ev('x', { date: day, timeTBC: true }), NOW + 3600000)).toBe(true);
    expect(canRemind(ev('x', { date: day }), NOW + 3600000)).toBe(false);
    expect(canRemind(ev('x', { date: null }), NOW)).toBe(false);
  });
});
