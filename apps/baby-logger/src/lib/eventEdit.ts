// What a log form may save, decided before anything is written. Pure: no
// React, no Supabase.
//
// Numbers are read strictly. "3.4" in a grams box used to be parseInt'd to 3
// and saved as a 3 g baby; a value the field cannot mean is refused with a
// reason rather than quietly reinterpreted (same rule as workout-plan's
// parkrun time, CLAUDE.md).
import type { FeedEvent, TimelineEvent } from '../types';

type FeedType = FeedEvent['feed_type'];

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/** A whole number within [min, max]; blank is allowed when `optional`. */
export function parseWhole(
  text: string, min: number, max: number, what: string, optional: boolean,
): Parsed<number | null> {
  const t = text.trim();
  if (t === '') {
    return optional ? { ok: true, value: null } : { ok: false, error: `Enter ${what}.` };
  }
  if (!/^\d+$/.test(t)) return { ok: false, error: `${capital(what)} must be a whole number.` };
  const n = Number(t);
  if (n < min || n > max) return { ok: false, error: `${capital(what)} should be between ${min} and ${max}.` };
  return { ok: true, value: n };
}

function capital(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export const isBreast = (t: FeedType | string) => t === 'breast_left' || t === 'breast_right';

/** Duration and amount for a feed of this type. Only the field that belongs
 *  to the type is kept: a duration typed before switching to Bottle must not
 *  ride along onto a bottle feed (the form hides the box, not the value). */
export function feedDetails(
  type: FeedType | string, durationText: string, amountText: string,
): Parsed<{ duration_minutes: number | null; amount_ml: number | null }> {
  if (isBreast(type)) {
    const d = parseWhole(durationText, 1, 180, 'minutes', true);
    return d.ok ? { ok: true, value: { duration_minutes: d.value, amount_ml: null } } : d;
  }
  if (type === 'bottle') {
    const a = parseWhole(amountText, 1, 400, 'ml', true);
    return a.ok ? { ok: true, value: { duration_minutes: null, amount_ml: a.value } } : a;
  }
  return { ok: true, value: { duration_minutes: null, amount_ml: null } };
}

export function parseWeight(text: string): Parsed<number> {
  if (/^\s*\d{1,2}[.,]\d*\s*$/.test(text)) {
    return { ok: false, error: 'Enter the weight in grams, e.g. 3400 (not kilograms).' };
  }
  const w = parseWhole(text, 300, 30000, 'the weight in grams', false);
  return w.ok ? { ok: true, value: w.value as number } : w;
}

const MAX_SLEEP_MS = 24 * 3600000;

/** Why these sleep times cannot be saved, or null. `end` null means still asleep. */
export function sleepProblem(startIso: string, endIso: string | null): string | null {
  if (endIso === null) return null;
  const ms = Date.parse(endIso) - Date.parse(startIso);
  if (ms <= 0) return 'Woke up has to be after fell asleep.';
  if (ms > MAX_SLEEP_MS) return 'That is longer than 24 hours. Check the times.';
  return null;
}

/** Notes are optional; blank saves as null, not an empty string. */
export function cleanNotes(text: string): string | null {
  const t = text.trim();
  return t === '' ? null : t.slice(0, 500);
}

/** "Born today", "2 days old", "3 weeks 2 days old". Null before the birth
 *  date or without one. Both arguments are yyyy-mm-dd. */
export function babyAge(birthDate: string | null, todayKey: string): string | null {
  if (!birthDate) return null;
  const a = Date.parse(birthDate + 'T12:00:00Z');
  const b = Date.parse(todayKey + 'T12:00:00Z');
  const days = Math.round((b - a) / 86400000);
  if (Number.isNaN(days) || days < 0) return null;
  if (days === 0) return 'Born today';
  if (days < 14) return `${days} day${days === 1 ? '' : 's'} old`;
  const weeks = Math.floor(days / 7);
  const rest = days % 7;
  if (weeks < 8 && rest > 0) return `${weeks} weeks ${rest} day${rest === 1 ? '' : 's'} old`;
  return `${weeks} weeks old`;
}

/** The instant an event sorts and groups by. Weights carry only a date, so
 *  they sort by when they were entered, as they always have. */
export function eventTime(e: TimelineEvent): string {
  switch (e.type) {
    case 'feed': return e.data.started_at;
    case 'sleep': return e.data.started_at;
    case 'nappy': return e.data.logged_at;
    case 'weight': return e.data.created_at;
  }
}
