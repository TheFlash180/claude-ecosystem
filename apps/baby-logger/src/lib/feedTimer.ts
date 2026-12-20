// The breastfeed timer. Pure state transitions plus a small localStorage
// wrapper, so a timer survives the screen locking, the app being closed and
// the phone restarting: it is a record of timestamps, never a running count.
//
// One sitting is saved as ONE feed row: feed_type is the side she started on,
// duration the minutes actually timed, and when both sides were used a note
// says how they split ("Left 12 min, then right 8 min"). One row per sitting
// keeps every existing rule right without touching it: the feed count, "last
// feed", the side the next feed opens on (the other side from where this one
// started, which is also the side this one finished on), and the hub's
// newborn card, which reads only the latest row.
import type { FeedEvent } from '../types';

export type Side = 'left' | 'right';

export interface Segment { side: Side; from: number; to: number | null }

export interface TimerState {
  /** Row id the saved feed will carry, fixed when the timer starts. */
  id: string;
  segments: Segment[];
}

export function startTimer(id: string, side: Side, now: number): TimerState {
  return { id, segments: [{ side, from: now, to: null }] };
}

export function isRunning(t: TimerState): boolean {
  return t.segments[t.segments.length - 1]?.to === null;
}

export function currentSide(t: TimerState): Side {
  return t.segments[t.segments.length - 1].side;
}

function closeLast(t: TimerState, now: number): Segment[] {
  return t.segments.map((s, i) =>
    i === t.segments.length - 1 && s.to === null ? { ...s, to: Math.max(s.from, now) } : s);
}

export function pauseTimer(t: TimerState, now: number): TimerState {
  return isRunning(t) ? { ...t, segments: closeLast(t, now) } : t;
}

export function resumeTimer(t: TimerState, now: number): TimerState {
  return isRunning(t) ? t : { ...t, segments: [...t.segments, { side: currentSide(t), from: now, to: null }] };
}

/** Switching also resumes a paused timer: you switch sides to feed. */
export function switchSide(t: TimerState, now: number): TimerState {
  const other: Side = currentSide(t) === 'left' ? 'right' : 'left';
  return { ...t, segments: [...closeLast(t, now), { side: other, from: now, to: null }] };
}

export interface Totals { left: number; right: number; total: number }

export function totals(t: TimerState, now: number): Totals {
  let left = 0;
  let right = 0;
  for (const s of t.segments) {
    const ms = Math.max(0, (s.to ?? now) - s.from);
    if (s.side === 'left') left += ms; else right += ms;
  }
  return { left, right, total: left + right };
}

/** "12:05" for a running clock, hours added past 60 minutes. */
export function clockText(ms: number): string {
  const s = Math.floor(Math.max(0, ms) / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(h ? 2 : 1, '0');
  return `${h ? `${h}:` : ''}${mm}:${String(sec).padStart(2, '0')}`;
}

/** A side counts once it has 30 seconds; a switch tapped by accident and
 *  switched straight back must not add "then right 0 min". */
const MIN_SIDE_MS = 30000;
/** Longer than this, the timer was almost certainly left running. */
export const MAX_FEED_MIN = 180;

const SIDE_NAME: Record<Side, string> = { left: 'Left', right: 'Right' };

export type FeedRow = Pick<FeedEvent, 'id' | 'feed_type' | 'duration_minutes' | 'started_at' | 'notes'>;

/** The feed to save, or why it cannot be saved. */
export function timerToFeed(
  t: TimerState, now: number,
): { ok: true; row: FeedRow } | { ok: false; error: string } {
  const tot = totals(t, now);
  const order: Side[] = [];
  for (const s of t.segments) if (!order.includes(s.side)) order.push(s.side);
  const used = order
    .map((side) => ({ side, ms: tot[side] }))
    .filter((x) => x.ms >= MIN_SIDE_MS)
    .map((x) => ({ side: x.side, min: Math.max(1, Math.round(x.ms / 60000)) }));
  if (used.length === 0) {
    return { ok: false, error: 'Less than 30 seconds timed. Keep timing, or discard it.' };
  }
  const minutes = used.reduce((a, x) => a + x.min, 0);
  if (minutes > MAX_FEED_MIN) {
    return {
      ok: false,
      error: 'That is over 3 hours, so the timer was probably left running. Discard it and log the feed with the Feed button instead.',
    };
  }
  const first = used[0];
  // The first segment of the side she started on, which may be before a
  // sub-30-second false start on the other side.
  const startedAt = t.segments.find((s) => s.side === first.side)!.from;
  return {
    ok: true,
    row: {
      id: t.id,
      feed_type: first.side === 'left' ? 'breast_left' : 'breast_right',
      duration_minutes: minutes,
      started_at: new Date(startedAt).toISOString(),
      notes: used.length > 1
        ? `${SIDE_NAME[used[0].side]} ${used[0].min} min, then ${used[1].side} ${used[1].min} min`
        : null,
    },
  };
}

// ---- storage ----

const KEY = 'baby-logger:feed-timer';
export const TIMER_EVENT = 'baby-feed-timer-change';

function valid(x: unknown): x is TimerState {
  if (!x || typeof x !== 'object') return false;
  const t = x as TimerState;
  return typeof t.id === 'string' && Array.isArray(t.segments) && t.segments.length > 0
    && t.segments.every((s) => (s.side === 'left' || s.side === 'right')
      && typeof s.from === 'number' && (s.to === null || typeof s.to === 'number'));
}

export function loadTimer(): TimerState | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const t = JSON.parse(raw);
    return valid(t) ? t : null;
  } catch {
    return null;
  }
}

export function saveTimer(t: TimerState | null) {
  try {
    if (t) localStorage.setItem(KEY, JSON.stringify(t));
    else localStorage.removeItem(KEY);
  } catch { /* storage blocked: the timer lives only while the app is open */ }
  window.dispatchEvent(new Event(TIMER_EVENT));
}
