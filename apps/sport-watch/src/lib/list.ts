// What the page shows and where: the next match, the ones after it by month,
// and what was played lately. Pure, so the rules are tested without a screen.
import { catOf, type CatMap, type SportEvent } from './config';
import { isOn, isOver, monthTitle } from './time';

const DAY = 86400000;
/** Played results stay for a month. */
const PLAYED_MS = 31 * DAY;
/** A result arrives with the next morning's sync. Until then a finished match
 *  says so instead of vanishing; past this, none is coming. */
const AWAITING_MS = 2 * DAY;

export interface Month { title: string; events: SportEvent[] }
export interface Page {
  next: SportEvent | null;
  months: Month[];
  /** Announced, with no day yet. */
  undated: SportEvent[];
  /** Newest first. */
  played: SportEvent[];
}

const byDate = (a: SportEvent, b: SportEvent) => a.date!.getTime() - b.date!.getTime();
const liveMs = (cats: CatMap, e: SportEvent) => catOf(cats, e.sport).liveMinutes * 60000;

export const isLiveNow = (e: SportEvent, cats: CatMap, now: number) => isOn(e, now, liveMs(cats, e));
export const isFinished = (e: SportEvent, cats: CatMap, now: number) => isOver(e, now, liveMs(cats, e));

/** Worth a line once finished. Only the race of an F1 weekend gets a result. */
function showPlayed(e: SportEvent, now: number): boolean {
  const ago = now - e.date!.getTime();
  if (e.result) return ago < PLAYED_MS;
  return ago < AWAITING_MS && (!e.f1Session || e.f1Session === 'race');
}

/** "Men's Rugby World Cup · Pool A" -> "Rugby World Cup" */
const cup = (competition: string) => competition.split(' · ')[0].replace(/^Men's /, '');

export function arrange(events: SportEvent[], cats: CatMap, now: number): Page {
  const dated = events.filter((e) => e.date && !e.dateTBC).sort(byDate);
  const [next = null, ...rest] = dated.filter((e) => !isFinished(e, cats, now));
  const months: Month[] = [];
  for (const e of rest) {
    const title = monthTitle(e.date!);
    const last = months[months.length - 1];
    if (last?.title === title) last.events.push(e);
    else months.push({ title, events: [e] });
  }
  for (const m of months) {
    // Named once for the month when every match in it is the same cup.
    const name = cup(m.events[0].competition);
    if (name && m.events.length > 1 && m.events.every((e) => cup(e.competition) === name)) m.title += ` · ${name}`;
  }
  return {
    next,
    months,
    undated: events.filter((e) => !e.date || e.dateTBC),
    played: dated.filter((e) => isFinished(e, cats, now) && showPlayed(e, now)).reverse(),
  };
}

/** Between F1 seasons nothing is listed, which looks the same as a fault. The
 *  season being waited for, or null when there is no gap to explain. */
export function awaitedSeason(events: SportEvent[], cats: CatMap, now: number): number | null {
  const f1 = events.filter((e) => e.sport === 'f1' && e.date).sort(byDate);
  if (f1.length === 0 || f1.some((e) => !isFinished(e, cats, now))) return null;
  return f1[f1.length - 1].date!.getUTCFullYear() + 1;
}

/** The town: "Eden Park, Auckland" -> "Auckland". */
export function town(venue?: string): string {
  return venue?.split(',').pop()?.trim() ?? '';
}

/** What fits beside a played match: "40 - 34", "🏆 Max Verstappen". The card
 *  names the teams already, and opens to the full line. */
export function shortResult(e: SportEvent): string {
  const r = e.result ?? '';
  if (e.away && r.startsWith(`${e.home} `) && r.endsWith(` ${e.away}`)) {
    const score = r.slice(e.home.length, r.length - e.away.length).trim();
    if (/^\d+ - \d+$/.test(score)) return score;
  }
  return r.startsWith('🏆') ? r.replace(/ \([^)]*\)$/, '') : r;
}
