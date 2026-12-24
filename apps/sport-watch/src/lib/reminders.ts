// Reminder-set hygiene, kept pure for unit testing.
import type { SportEvent } from './config';

/** Drop reminder IDs whose event no longer exists in the calendar data.
 *  Events get removed or renumbered between releases; without pruning, their
 *  bells live on invisibly and inflate the header count. */
export function pruneToExisting(ids: Set<string>, validIds: Set<string>): Set<string> {
  return new Set([...ids].filter((id) => validIds.has(id)));
}

export const DEFAULT_LEAD_MINUTES = 60;

export const LEAD_OPTIONS = [
  { minutes: 15, label: '15 min before' },
  { minutes: 60, label: '1 hour before' },
  { minutes: 180, label: '3 hours before' },
  { minutes: 1440, label: '1 day before' },
];
export const leadLabel = (minutes: number) =>
  LEAD_OPTIONS.find((o) => o.minutes === minutes)?.label ?? `${minutes} min before`;

/** What this phone wants the server to hold. */
export interface Wanted {
  events: SportEvent[];
  bells: Set<string>;
  /** Only leads someone chose here; the rest are left as the server has them. */
  leads: Record<string, number>;
}

/** The server's side of it. `list` is null when it could not be read. */
export interface BellServer {
  list(): Promise<Map<string, number> | null>;
  set(ev: SportEvent, lead: number): Promise<unknown>;
  remove(id: string): Promise<unknown>;
}

/** Can a reminder for this still be sent? */
export function canRemind(ev: SportEvent, now: number): boolean {
  return !!ev.date && !ev.dateTBC && (!!ev.timeTBC || ev.date.getTime() > now);
}

const ROUNDS = 3;

/** Make the server match this phone, and say whether it does. "Reminder set"
 *  used to be shown before the server had answered, and stood when it failed.
 *  So the answer comes only from reading the list back, never from a write
 *  having seemed to work. `want` is asked again each round, because a bell can
 *  be tapped while this runs. */
export async function matchServer(
  server: BellServer, want: () => Wanted, canPush: boolean, now = Date.now(),
): Promise<boolean> {
  for (let round = 0; ; round++) {
    const held = await server.list();
    if (held === null) return false;
    const { events, bells, leads } = want();
    const wrong = canPush ? events.filter((e) => {
      if (!bells.has(e.id) || !canRemind(e, now)) return false;
      const lead = held.get(e.id);
      return lead === undefined || (leads[e.id] !== undefined && leads[e.id] !== lead);
    }) : [];
    const extra = [...held.keys()].filter((id) => !bells.has(id));
    if (wrong.length === 0 && extra.length === 0) return true;
    if (round === ROUNDS) return false;
    for (const e of wrong) await server.set(e, leads[e.id] ?? DEFAULT_LEAD_MINUTES);
    for (const id of extra) await server.remove(id);
  }
}
