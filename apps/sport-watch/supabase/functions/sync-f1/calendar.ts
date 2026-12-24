// What the F1 calendar means, kept plain (no Deno, no Supabase, no imports) so
// the app's vitest tests the rules where they run.

/** The calendar for next year comes out late in this one. */
const NEXT_SEASON_FROM_MONTH = 9; // October
/** A season starts in March. Until then "no races yet" is an answer. */
const SEASON_BY_MONTH = 2;

/** This year's season, and next year's once it could be out. */
export function seasonsToSync(now: Date): number[] {
  const year = now.getUTCFullYear();
  return now.getUTCMonth() >= NEXT_SEASON_FROM_MONTH ? [year, year + 1] : [year];
}

/** An empty calendar is normal before the season is published, and a fault
 *  after it should have started. Treated as a fault all year round, it put a
 *  false "F1 calendar is not updating" on screen every January. */
export function emptyIsNormal(season: number, now: Date): boolean {
  return season > now.getUTCFullYear() || now.getUTCMonth() < SEASON_BY_MONTH;
}

export interface SessionTime {
  /** ISO instant; midday South African time on the day while `timeTbc`. */
  at: string;
  timeTbc: boolean;
}

export function sessionTime(date?: string, time?: string): SessionTime | null {
  if (!date) return null;
  return time ? { at: `${date}T${time}`, timeTbc: false } : { at: `${date}T10:00:00Z`, timeTbc: true };
}

/** When a race's result is worth asking for. */
export function resultDue(race: SessionTime, now: number): boolean {
  return Date.parse(race.at) + (race.timeTbc ? 24 : 3) * 3600000 < now;
}
