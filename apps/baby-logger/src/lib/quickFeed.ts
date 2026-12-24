// One-tap feeds: the "Fed" buttons over the log bar, and the same buttons on
// the feed-due notification.
import type { FeedEvent } from '../types';
import { latestFeed, suggestedFeedType } from './feedSummary';

export type QuickType = 'breast_left' | 'breast_right' | 'bottle';

/** Past this, "the other side from last time" is a guess: feeds have clearly
 *  gone unlogged since. Both sides are then offered alike, so half asleep
 *  nobody saves a side the app made up. */
export const SUGGEST_FOR_MS = 8 * 3600000;

/** What the buttons offer. `main` is the big one, absent when the log cannot
 *  say which is likely. The sender's `feedActions` (due.ts) offers the same
 *  for the notification; a test holds them together. */
export function quickFeeds(
  feeds: Pick<FeedEvent, 'started_at' | 'feed_type'>[], now: number,
): { main: QuickType | null; others: QuickType[] } {
  const milk = feeds.filter((f) => f.feed_type !== 'solid');
  const last = latestFeed(milk);
  if (!last) return { main: null, others: ['breast_left', 'breast_right', 'bottle'] };
  const next = suggestedFeedType(milk) as QuickType;
  if (now - Date.parse(last.started_at) > SUGGEST_FOR_MS) {
    return { main: null, others: next === 'bottle' ? ['breast_left', 'breast_right', 'bottle'] : ['breast_left', 'breast_right'] };
  }
  if (next === 'bottle') return { main: 'bottle', others: ['breast_left', 'breast_right'] };
  return { main: next, others: [next === 'breast_left' ? 'breast_right' : 'breast_left'] };
}

export const QUICK_LABEL: Record<QuickType, string> = {
  breast_left: 'left side', breast_right: 'right side', bottle: 'bottle',
};

// ---- taps on the notification ----
//
// The service worker has no sign-in and cannot use the offline queue, so it
// only writes the tap down (public/push-sw.js) in this cache, with the time
// and the id the row will carry, and opens the app, which saves it like any
// other feed. A tap that finds the app signed out, or that never manages to
// open it, waits here for the next time the app is opened.

export const TAPS_CACHE = 'baby-logger-quick-feeds';

export interface Tap { id: string; feed_type: QuickType; at: number }

export function validTap(x: unknown, now: number): x is Tap {
  const t = x as Tap | null;
  return !!t && typeof t === 'object' && typeof t.id === 'string' && /^[0-9a-f-]{36}$/i.test(t.id)
    && typeof t.feed_type === 'string' && Object.hasOwn(QUICK_LABEL, t.feed_type)
    && typeof t.at === 'number' && t.at > 0 && t.at <= now + 60000;
}

let draining = false;
let again = false;

/** Hand every waiting tap to `save`. A tap is forgotten only once `save` says
 *  it is dealt with; saved twice, its id makes it the same row. */
export async function drainTaps(save: (tap: Tap) => Promise<boolean>): Promise<void> {
  if (draining) { again = true; return; }
  if (typeof caches === 'undefined') return;
  draining = true;
  try {
    do {
      again = false;
      if (!(await caches.has(TAPS_CACHE))) return;
      const cache = await caches.open(TAPS_CACHE);
      for (const req of await cache.keys()) {
        const tap: unknown = await (await cache.match(req))?.json().catch(() => null);
        if (!validTap(tap, Date.now()) || await save(tap)) await cache.delete(req);
      }
    } while (again);
  } catch { /* storage blocked: the Fed button in the app still works */ }
  finally { draining = false; }
}
