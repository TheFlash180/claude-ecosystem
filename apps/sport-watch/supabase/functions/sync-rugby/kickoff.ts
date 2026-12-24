// When a World Rugby fixture kicks off, kept plain (no Deno, no Supabase, no
// imports) so the app's vitest tests it.

export interface Kickoff {
  /** ISO instant; midday South African time on the day while `timeTbc`. */
  at: string;
  timeTbc: boolean;
}

/** No test starts before this hour where it is played. */
const EARLIEST_LOCAL_HOUR = 6;

/** A fixture whose time is not set yet comes through as midnight, at the
 *  ground or in UTC, which read as "Fri 17 Sep, 16:00" for a match on Saturday
 *  the 18th in Australia. The day it is played is then all that is known. */
export function kickoffOf(millis: number, gmtOffset?: number): Kickoff {
  const at = new Date(millis).toISOString();
  if (typeof gmtOffset !== "number" || !Number.isFinite(gmtOffset)) return { at, timeTbc: false };
  const local = new Date(millis + gmtOffset * 3600000);
  if (local.getUTCHours() >= EARLIEST_LOCAL_HOUR) return { at, timeTbc: false };
  return { at: `${local.toISOString().slice(0, 10)}T10:00:00.000Z`, timeTbc: true };
}
