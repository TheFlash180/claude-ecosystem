// The timeline, split into days with a one-line total for each. Pure.
import type { TimelineEvent } from '../types';
import { eventTime } from './eventEdit';
import { dayKey, dayLabel } from './eventTime';

export interface DayGroup {
  key: string;
  label: string;
  events: TimelineEvent[];
  /** "8 feeds · 6 nappies (5 wet, 2 dirty) · 9h 40m asleep", or null when the
   *  day may be only partly loaded and a total would be an undercount. */
  summary: string | null;
}

export function durationText(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function summarise(events: TimelineEvent[]): string {
  let feeds = 0, nappies = 0, wet = 0, dirty = 0, sleepMins = 0;
  for (const e of events) {
    if (e.type === 'feed') feeds++;
    else if (e.type === 'nappy') {
      nappies++;
      if (e.data.nappy_type !== 'dirty') wet++;
      if (e.data.nappy_type !== 'wet') dirty++;
    } else if (e.type === 'sleep' && e.data.ended_at) {
      const ms = Date.parse(e.data.ended_at) - Date.parse(e.data.started_at);
      if (ms > 0) sleepMins += Math.floor(ms / 60000);
    }
  }
  const parts: string[] = [];
  if (feeds) parts.push(`${feeds} feed${feeds === 1 ? '' : 's'}`);
  if (nappies) parts.push(`${nappies} napp${nappies === 1 ? 'y' : 'ies'} (${wet} wet, ${dirty} dirty)`);
  if (sleepMins) parts.push(`${durationText(sleepMins)} asleep`);
  return parts.join(' · ');
}

/** Newest day first, newest event first within each day.
 *
 *  `incompleteThrough` is the latest day that a capped query may have cut
 *  short: each table loads its newest N rows, so the oldest day on screen can
 *  be missing feeds that are simply on the next page. Days up to and
 *  including it get no total. */
export function groupByDay(
  events: TimelineEvent[], todayKey: string, incompleteThrough: string | null = null,
): DayGroup[] {
  const sorted = [...events].sort((a, b) => Date.parse(eventTime(b)) - Date.parse(eventTime(a)));
  const groups: DayGroup[] = [];
  for (const e of sorted) {
    const key = dayKey(eventTime(e));
    let g = groups[groups.length - 1];
    if (!g || g.key !== key) {
      g = { key, label: dayLabel(key, todayKey), events: [], summary: null };
      groups.push(g);
    }
    g.events.push(e);
  }
  for (const g of groups) {
    if (incompleteThrough === null || g.key > incompleteThrough) {
      const s = summarise(g.events);
      g.summary = s || null;
    }
  }
  return groups;
}
