// When is a feed due, and what does the push say? A plain module with no
// imports, so the edge function (Deno) and the app's vitest both load it.
//
// The rules match the app's own (src/lib/feedSummary.ts, src/lib/guidance.ts)
// and the hub's newborn card; keep them in step:
//  - A sitting is a run of feed rows each starting within 15 minutes of the
//    previous one ending (a second side, a top-up). The feed timer already
//    saves one row per sitting.
//  - The gap is counted from the START of the last sitting, the way feeds
//    are spaced ("every 2 to 3 hours").
//  - The next side is the other side from the latest breast row; a bottle
//    or solids feed suggests the same again.

export const SAME_FEED_GAP_MS = 15 * 60000;
/** A push is only worth sending close to the moment it became due. A run
 *  missed for longer than this (an outage, a phone just subscribed long
 *  after the last feed) stays quiet rather than sending stale news. */
export const SEND_WINDOW_MS = 90 * 60000;
export const MIN_EVERY = 60;
export const MAX_EVERY = 360;

export interface FeedRow {
  started_at: string;
  duration_minutes: number | null;
  feed_type: string;
  amount_ml?: number | null;
}

export interface Device {
  every_minutes: number;
  /** Start of the sitting this device was last reminded about, if any. */
  last_feed_at: string | null;
}

/** Start (ms) of the latest sitting, and the latest row itself. */
export function lastSitting(feeds: FeedRow[]): { start: number; latest: FeedRow } | null {
  const rows = feeds
    .map((f) => ({ f, start: Date.parse(f.started_at) }))
    .filter((r) => !Number.isNaN(r.start))
    .sort((a, b) => b.start - a.start);
  if (rows.length === 0) return null;
  let start = rows[0].start;
  for (let i = 1; i < rows.length; i++) {
    const end = rows[i].start + (rows[i].f.duration_minutes ?? 0) * 60000;
    if (start - end <= SAME_FEED_GAP_MS) start = Math.min(start, rows[i].start);
    else break;
  }
  return { start, latest: rows[0].f };
}

/** Should this device be told now? Once per sitting, inside the window. */
export function isDue(sittingStart: number, device: Device, now: number): boolean {
  const every = Math.min(MAX_EVERY, Math.max(MIN_EVERY, device.every_minutes)) * 60000;
  const dueAt = sittingStart + every;
  if (now < dueAt || now - dueAt > SEND_WINDOW_MS) return false;
  if (device.last_feed_at && Date.parse(device.last_feed_at) === sittingStart) return false;
  return true;
}

/** South Africa keeps UTC+2 all year (no daylight saving), so the clock is
 *  computed, not locale-formatted: the same text in Deno, Node and a test. */
export function sastClock(ms: number): string {
  const d = new Date(ms + 2 * 3600000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

export function agoText(ms: number): string {
  const mins = Math.max(0, Math.floor(ms / 60000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export function nextText(latest: FeedRow): string {
  switch (latest.feed_type) {
    case 'breast_left': return 'Right side next.';
    case 'breast_right': return 'Left side next.';
    case 'bottle': return latest.amount_ml ? `Last was a ${latest.amount_ml} ml bottle.` : 'Last was a bottle.';
    default: return '';
  }
}

export function message(name: string | null, sittingStart: number, latest: FeedRow, now: number) {
  const who = name?.trim().split(/\s+/)[0] || 'Baby';
  const body = `Last feed started ${agoText(now - sittingStart)} ago, at ${sastClock(sittingStart)}. ${nextText(latest)}`.trim();
  return { title: `${who} may be ready for a feed`, body };
}

export interface Action { action: string; title: string }

/** The notification's buttons. `action` is the feed_type the app will log
 *  (public/push-sw.js); the likelier side first, as in the app's own one-tap
 *  buttons (src/lib/quickFeed.ts). Android shows two at most. */
export function feedActions(latest: FeedRow | null): Action[] {
  const left = { action: 'breast_left', title: 'Fed · left side' };
  const right = { action: 'breast_right', title: 'Fed · right side' };
  switch (latest?.feed_type) {
    case 'breast_left': return [right, left];
    case 'bottle': return [{ action: 'bottle', title: 'Fed · bottle' }];
    case 'solid': return [];
    default: return [left, right];
  }
}

// ---- "nothing logged today" ----
//
// One gentle push a day to the phones that have reminders on, when a day has
// reached midday (SAST) with no feed, nappy or sleep in it. After a week with
// nothing at all it stops: the log is not in use, and saying so daily would
// only be nagging.
export const NUDGE_FROM_HOUR = 12;
export const NUDGE_UNTIL_HOUR = 18;
export const NUDGE_FOR_DAYS = 7;

export function sastDay(ms: number): string {
  return new Date(ms + 2 * 3600000).toISOString().slice(0, 10);
}

/** `lastLogged`: when the latest feed, nappy or sleep happened, in ms. */
export function nudgeDue(lastLogged: number | null, lastNudgeOn: string | null, now: number): boolean {
  if (lastLogged === null) return false;
  const hour = new Date(now + 2 * 3600000).getUTCHours();
  if (hour < NUDGE_FROM_HOUR || hour >= NUDGE_UNTIL_HOUR) return false;
  const today = sastDay(now);
  if (sastDay(lastLogged) >= today || lastNudgeOn === today) return false;
  return now - lastLogged <= NUDGE_FOR_DAYS * 86400000;
}

export function nudgeMessage(name: string | null) {
  const who = name?.trim().split(/\s+/)[0] || 'Baby';
  return {
    title: `Nothing logged for ${who} today`,
    body: 'One tap logs the next feed. No need to fill in what was missed.',
  };
}
