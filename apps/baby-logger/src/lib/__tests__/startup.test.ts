import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';

// Opening the app: who is signed in, which baby, and what to show when the
// answer is "could not find out".

let store: Record<string, string>;
let getSession: () => Promise<unknown>;
let tables: Record<string, { data: unknown; error: unknown }>;
let inserted: string[];

vi.mock('../supabase', () => ({
  supabase: () => ({
    auth: { getSession: () => getSession() },
    from(table: string) {
      const q: Record<string, unknown> = {
        insert: () => { inserted.push(table); return q; },
        then: (ok: (v: unknown) => void) => ok(tables[table]),
      };
      for (const m of ['select', 'eq', 'order', 'limit']) q[m] = () => q;
      return q;
    },
  }),
}));

const TOKEN = 'sb-ref-auth-token';
const session = { user: { id: 'u1', email: 'someone@example.com' } } as unknown as Session;
const baby = { id: 'b1', name: 'Test', birth_date: '2026-12-18' };
const profile = { id: 'u1', display_name: 'T' };

beforeEach(() => {
  store = {};
  inserted = [];
  tables = { profiles: { data: [profile], error: null }, babies: { data: [baby], error: null } };
  getSession = async () => ({ data: { session: null } });
  vi.stubEnv('VITE_SUPABASE_URL', 'https://ref.supabase.co');
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => { store[k] = v; },
    removeItem: (k: string) => { delete store[k]; },
  });
  vi.resetModules();
});

describe('sessionState', () => {
  it('is out only when nothing is stored on the phone', async () => {
    const { sessionState } = await import('../session');
    expect((await sessionState()).kind).toBe('out');
  });

  it('is unreachable, not out, when the stored sign-in could not be renewed', async () => {
    store[TOKEN] = JSON.stringify(session);
    const { sessionState } = await import('../session');
    expect((await sessionState()).kind).toBe('unreachable');
  });

  it('does not wait out the library\'s 30 seconds of retries', async () => {
    vi.useFakeTimers();
    store[TOKEN] = JSON.stringify(session);
    getSession = () => new Promise(() => {});
    const { sessionState } = await import('../session');
    const r = sessionState();
    await vi.advanceTimersByTimeAsync(4000);
    expect((await r).kind).toBe('unreachable');
    vi.useRealTimers();
  });
});

describe('loadHousehold', () => {
  it('reads the person and the baby', async () => {
    const { loadHousehold } = await import('../household');
    expect(await loadHousehold(session)).toEqual({ kind: 'ok', household: { userId: 'u1', profile, baby } });
  });

  for (const table of ['profiles', 'babies']) {
    it(`a failed ${table} read is a failed read: nothing is created`, async () => {
      tables[table] = { data: null, error: { message: 'Service Unavailable' } };
      const { loadHousehold } = await import('../household');
      expect(await loadHousehold(session)).toEqual({ kind: 'failed' });
      expect(inserted).toEqual([]);
    });
  }

  it('an account that can see no baby gets no access, and no baby of its own', async () => {
    tables.babies = { data: [], error: null };
    const { loadHousehold } = await import('../household');
    expect(await loadHousehold(session)).toEqual({ kind: 'no-access' });
    expect(inserted).toEqual([]);
  });

  it('the saved copy is only ever given back to the person it was read for', async () => {
    const { saveHousehold, savedHousehold } = await import('../household');
    saveHousehold({ userId: 'u1', profile, baby: baby as never });
    expect(savedHousehold('u1')?.baby.id).toBe('b1');
    expect(savedHousehold('u2')).toBeNull();
    expect(savedHousehold(null)).toBeNull();
  });
});

describe('the snapshot', () => {
  const snap = () => ({
    babyId: 'b1', at: 1, profiles: [],
    rows: { feed_events: [{ id: 'f1', notes: 'a' }], sleep_events: [], nappy_events: [], weight_events: [] },
  });

  it('survives a restart, for the same baby only', async () => {
    (await import('../snapshot')).writeSnapshot(snap());
    vi.resetModules();
    const m = await import('../snapshot');
    expect(m.readSnapshot('b2')).toBeNull();
    expect(m.readSnapshot('b1')?.rows.feed_events).toHaveLength(1);
  });

  it('takes accepted writes without looking any fresher', async () => {
    const m = await import('../snapshot');
    m.writeSnapshot(snap());
    m.applyWrite({ kind: 'insert', table: 'feed_events', payload: { id: 'f2' } });
    m.applyWrite({ kind: 'update', table: 'feed_events', id: 'f1', payload: { notes: 'b' } });
    m.applyWrite({ kind: 'insert', table: 'feed_events', payload: { id: 'f2' } });
    const s = m.readSnapshot('b1')!;
    expect(s.rows.feed_events).toEqual([{ id: 'f2' }, { id: 'f1', notes: 'b' }]);
    expect(s.at).toBe(1);
    m.applyWrite({ kind: 'delete', table: 'feed_events', id: 'f1', payload: {} });
    expect(m.readSnapshot('b1')!.rows.feed_events).toEqual([{ id: 'f2' }]);
    expect(m.writeCount()).toBe(4);
  });

  it('a damaged copy is no copy', async () => {
    store['baby-logger:events'] = '{"babyId":"b1","at":1}';
    expect((await import('../snapshot')).readSnapshot('b1')).toBeNull();
  });

  it('gives its age as a time, with the day when that was not today', async () => {
    const { snapshotTime } = await import('../snapshot');
    const at = new Date(2026, 11, 20, 14, 5).getTime();
    expect(snapshotTime(at, new Date(2026, 11, 20, 18).getTime())).toBe('14:05');
    expect(snapshotTime(at, new Date(2026, 11, 21, 1).getTime())).toBe('20 Dec, 14:05');
  });
});
