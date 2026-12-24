// Pure date/time helpers for Ultimate Sport Watch — kept free of React and app
// config so they can be unit-tested. Days are South African calendar days, and
// names are written out by hand: en-ZA is "Sept" on Node and "Sep" in a browser.

export const DEFAULT_LIVE_DURATION = 7200000; // 2h

const TZ = "Africa/Johannesburg";
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December"];

/** When a fixture is. With `timeTBC` the day is known and the time is not:
 *  `date` is midday on it, and only its day means anything. */
export interface When { date: Date | null; dateTBC?: boolean; timeTBC?: boolean }

/** SAST calendar day, yyyy-mm-dd. */
export function sastDay(d: Date | number): string {
  return new Date(d).toLocaleDateString("en-CA", { timeZone: TZ });
}

function parts(d: Date) {
  const day = sastDay(d);
  const noon = new Date(`${day}T12:00:00Z`);
  return { weekday: DAYS[noon.getUTCDay()], day: noon.getUTCDate(), month: MONTHS[noon.getUTCMonth()], year: noon.getUTCFullYear() };
}

const known = (w: When): w is When & { date: Date } => !!w.date && !w.dateTBC;

/** Under way: from kick-off until its sport's usual length has passed. */
export function isOn(w: When, now: number, durationMs = DEFAULT_LIVE_DURATION): boolean {
  if (!known(w) || w.timeTBC) return false;
  return now >= w.date.getTime() && now < w.date.getTime() + durationMs;
}

/** Finished. Without a time, that is once its day has passed. */
export function isOver(w: When, now: number, durationMs = DEFAULT_LIVE_DURATION): boolean {
  if (!known(w)) return false;
  if (w.timeTBC) return sastDay(w.date) < sastDay(now);
  return now >= w.date.getTime() + durationMs;
}

export function daysUntil(d: Date, now: number): number {
  return Math.round((Date.parse(`${sastDay(d)}T12:00:00Z`) - Date.parse(`${sastDay(now)}T12:00:00Z`)) / 86400000);
}

/** The big number and its words: days while it is more than a day off, then
 *  hours and minutes. */
export function countdown(w: When, now: number): { big: string; small: string } | null {
  if (!known(w)) return null;
  const days = daysUntil(w.date, now);
  const mins = Math.ceil((w.date.getTime() - now) / 60000);
  if (w.timeTBC ? days > 0 : mins >= 1440) {
    return { big: String(days), small: days === 1 ? "day to go" : "days to go" };
  }
  if (w.timeTBC) return days === 0 ? { big: "Today", small: "" } : null;
  if (mins <= 0) return null;
  const h = Math.floor(mins / 60);
  return { big: h ? `${h} h ${mins % 60} min` : `${mins} min`, small: "to go" };
}

/** "09:10", in SAST. */
export function clock(d: Date): string {
  return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: TZ });
}

/** "Sat 10 Jul" */
export function fmtDate(d: Date): string {
  const p = parts(d);
  return `${p.weekday} ${p.day} ${p.month.slice(0, 3)}`;
}

/** "Sat 10 July 2027" */
export function longDate(d: Date): string {
  const p = parts(d);
  return `${p.weekday} ${p.day} ${p.month} ${p.year}`;
}

/** "July 2027" */
export function monthTitle(d: Date): string {
  const p = parts(d);
  return `${p.month} ${p.year}`;
}

/** The day inside a month's list: "Sat 17", or "Today" and "Tomorrow". */
export function dayInMonth(d: Date, now: number): string {
  const days = daysUntil(d, now);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  const p = parts(d);
  return `${p.weekday} ${p.day}`;
}

export const NO_TIME = "time not confirmed yet";

/** "Sat 10 Jul · 09:10", for one line on its own. */
export function whenText(w: When): string {
  if (!known(w)) return "Date to be announced";
  return `${fmtDate(w.date)} · ${w.timeTBC ? NO_TIME : clock(w.date)}`;
}
