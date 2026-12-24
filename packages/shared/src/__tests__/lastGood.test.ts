import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetPersonal, readAtLabel, readLastGood, savedAtLabel, writeLastGood } from '../lastGood';

function fakeCaches() {
  const stores = new Map<string, Map<string, string>>();
  const url = (r: string | { url: string }) => new URL(typeof r === 'string' ? r : r.url, 'https://x.test').href;
  return {
    has: async (n: string) => stores.has(n),
    delete: async (n: string) => stores.delete(n),
    open: async (n: string) => {
      const m = stores.get(n) ?? new Map<string, string>();
      stores.set(n, m);
      return {
        put: async (r: string, res: Response) => { m.set(url(r), await res.text()); },
        match: async (r: string) => { const t = m.get(url(r)); return t === undefined ? undefined : new Response(t); },
        keys: async () => [...m.keys()].map(u => ({ url: u })),
        delete: async (r: { url: string }) => m.delete(url(r)),
      };
    },
  };
}

beforeEach(() => { vi.stubGlobal('caches', fakeCaches()); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('the last good copy', () => {
  it('comes back with its time, an empty answer included', async () => {
    expect(await readLastGood('a')).toBeNull();
    await writeLastGood('a', [], 5);
    expect(await readLastGood('a')).toEqual({ at: 5, data: [] });
  });
  it('is ignored when another release saved it', async () => {
    await writeLastGood('a', [1], 5, 'index-old.js');
    expect(await readLastGood('a', 'index-new.js')).toBeNull();
    expect(await readLastGood('a', 'index-old.js')).toEqual({ at: 5, data: [1] });
  });
  it('drops personal copies on sign-out and only those', async () => {
    await writeLastGood('personal:workout-plan:u1', { kg: 80 }, 5);
    await writeLastGood('meal-prep:recipes', [1], 5);
    await forgetPersonal();
    expect(await readLastGood('personal:workout-plan:u1')).toBeNull();
    expect(await readLastGood('meal-prep:recipes')).not.toBeNull();
  });
  it('does without storage quietly', async () => {
    vi.stubGlobal('caches', undefined);
    await writeLastGood('a', 1, 5);
    expect(await readLastGood('a')).toBeNull();
    await forgetPersonal();
  });
});

describe('when it was read, in SAST', () => {
  it('leaves out the day when it is today', () => {
    const now = Date.parse('2026-12-24T22:30:00Z'); // 00:30 on the 25th here
    expect(readAtLabel(Date.parse('2026-12-24T22:05:00Z'), now)).toBe('00:05');
    expect(readAtLabel(Date.parse('2026-12-24T21:05:00Z'), now)).toBe('24 Dec, 23:05');
    expect(savedAtLabel('nonsense')).toBe('');
  });
});
