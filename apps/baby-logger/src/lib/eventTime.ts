// Times as the phone shows them. Pure: no React, no Supabase.
//
// Everything here uses the phone's own clock and timezone, like the rest of
// the app (SummaryCards' "today", dates.ts) and like the <input
// type="datetime-local"> the edit sheet uses, which has no timezone of its
// own. Mixing SAST-pinned and device-local would put a feed in the wrong day
// the moment the two disagree.
//
// Month and weekday names are looked up here rather than locale-formatted:
// a test and the screen must agree on the same day (see CLAUDE.md).

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const pad = (n: number) => String(n).padStart(2, '0');

/** yyyy-mm-dd of the phone's calendar day the instant falls on. */
export function dayKey(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 24-hour clock time, e.g. "03:05". */
export function clockTime(iso: string): string {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Whole calendar days from `from` to `to` (both yyyy-mm-dd). Midday
 *  anchors, so neither DST nor the time of day can shift it by one. */
export function daysBetween(from: string, to: string): number {
  const a = Date.parse(from + 'T12:00:00Z');
  const b = Date.parse(to + 'T12:00:00Z');
  return Math.round((b - a) / 86400000);
}

/** "Today", "Yesterday", or "Fri 18 Dec". */
export function dayLabel(key: string, todayKey: string): string {
  const diff = daysBetween(key, todayKey);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  const d = new Date(key + 'T12:00:00Z');
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** "18 Dec" for a yyyy-mm-dd date. */
export function shortDate(key: string): string {
  const d = new Date(key + 'T12:00:00Z');
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** The value an <input type="datetime-local"> wants: local "yyyy-mm-ddThh:mm". */
export function toLocalInput(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return `${dayKey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Back from the input to an ISO instant, or null for anything that is not a
 *  complete local date and time (an emptied field, a half-typed value). Built
 *  from its parts rather than handed to Date.parse, whose reading of a string
 *  without a zone has differed between engines. */
export function fromLocalInput(value: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number);
  const dt = new Date(y, mo - 1, d, h, mi);
  // Rejects 31 Feb and the like, which Date would silently roll over.
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d
      || dt.getHours() !== h || dt.getMinutes() !== mi) return null;
  return dt.toISOString();
}

/** How "when did this happen?" was answered on a logging form. */
export type When =
  | { kind: 'now' }
  | { kind: 'ago'; minutes: number }
  | { kind: 'at'; local: string };

/** The instant a form's choice stands for, or null when "Earlier" was picked
 *  and the time is not filled in properly. */
export function resolveWhen(when: When, now = new Date()): string | null {
  switch (when.kind) {
    case 'now': return now.toISOString();
    case 'ago': return new Date(now.getTime() - when.minutes * 60000).toISOString();
    case 'at': return fromLocalInput(when.local);
  }
}

/** A couple of minutes' grace: the other phone's clock may run slightly ahead. */
const FUTURE_GRACE_MS = 2 * 60000;

/** Why a chosen time cannot be saved, or null if it can. */
export function timeProblem(iso: string | null, now = new Date()): string | null {
  if (!iso) return 'Choose a date and time.';
  if (Date.parse(iso) > now.getTime() + FUTURE_GRACE_MS) return "That time hasn't happened yet.";
  return null;
}
