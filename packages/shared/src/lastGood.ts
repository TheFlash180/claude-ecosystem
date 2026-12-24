// The last answer the server gave this phone, kept with the time it was read,
// so an app can open on it without a signal and say how old it is.
//
// In the Cache API and not localStorage: every app shares one origin and so
// one 5 MB localStorage, and Baby Logger's queue of unsent entries lives
// there. A few years of prices must not be what stops a feed being saved.

const CACHE = 'last-good';
/** Keys that start with this hold a signed-in person's data. */
export const PERSONAL = 'personal:';

/** The bundle's own file name, which changes with every release that changes
 *  the app. A copy saved by other code may have another shape, and drawing it
 *  could crash the app each time it opens, so it is ignored. */
const BUILD: string = import.meta.url;

export interface Saved<T> { at: number; data: T }

const address = (key: string) => `/__last-good/${encodeURIComponent(key)}`;

export async function readLastGood<T>(key: string, build = BUILD): Promise<Saved<T> | null> {
  try {
    if (!(await caches.has(CACHE))) return null;
    const hit = await (await caches.open(CACHE)).match(address(key));
    const s = hit ? await hit.json() as (Saved<T> & { build?: unknown }) | null : null;
    if (!s || s.build !== build || typeof s.at !== 'number' || s.data == null) return null;
    return { at: s.at, data: s.data };
  } catch {
    return null;
  }
}

export async function writeLastGood<T>(key: string, data: T, at: number, build = BUILD): Promise<void> {
  try {
    await (await caches.open(CACHE)).put(address(key), new Response(JSON.stringify({ build, at, data })));
  } catch { /* blocked or full: the next open without signal says so */ }
}

/** Signed out: nothing personal stays behind, whichever app it came from. */
export async function forgetPersonal(): Promise<void> {
  try {
    if (!(await caches.has(CACHE))) return;
    const cache = await caches.open(CACHE);
    for (const req of await cache.keys()) {
      if (new URL(req.url).pathname.startsWith(address(PERSONAL))) await cache.delete(req);
    }
  } catch { /* best effort */ }
}

/** Until December 2026 each app's service worker kept Supabase replies here
 *  and answered slow reads with them, old rows looking like current ones.
 *  Nothing fills it any more; this clears what is left on the phone. */
export function dropWorkerReplies(): void {
  if (typeof caches === 'undefined') return;
  void caches.delete('supabase').catch(() => { /* best effort */ });
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "10 Oct, 14:05" in SAST. */
export function savedAtLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const ymd = d.toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' });
  const hm = d.toLocaleTimeString('en-GB', { timeZone: 'Africa/Johannesburg', hour: '2-digit', minute: '2-digit', hour12: false });
  return `${Number(ymd.slice(8))} ${MONTHS[Number(ymd.slice(5, 7)) - 1]}, ${hm}`;
}

/** The same, without the day when it is today. */
export function readAtLabel(at: number, now = Date.now()): string {
  const [day, time] = savedAtLabel(new Date(at).toISOString()).split(', ');
  return day === savedAtLabel(new Date(now).toISOString()).split(', ')[0] ? time : `${day}, ${time}`;
}
