// "Is she asleep, and for how long?" for the summary card. Pure.
import type { SleepEvent } from '../types';
import { durationText } from './days';
import { clockTime } from './eventTime';

export interface SleepState {
  asleep: boolean;
  /** "1h 5m" asleep so far, or awake since the last sleep ended. */
  for: string;
  /** Clock time it began, e.g. "11:21". */
  since: string;
}

/** Null when nothing is logged. An open sleep wins; otherwise the sleep that
 *  ended last decides how long she has been awake. Order-independent, since
 *  offline-queued rows are merged in after the server's. */
export function sleepState(sleeps: Pick<SleepEvent, 'started_at' | 'ended_at'>[], now: number): SleepState | null {
  let open: string | null = null;
  let lastEnd: string | null = null;
  for (const s of sleeps) {
    if (!s.ended_at) {
      if (!open || Date.parse(s.started_at) > Date.parse(open)) open = s.started_at;
    } else if (!lastEnd || Date.parse(s.ended_at) > Date.parse(lastEnd)) {
      lastEnd = s.ended_at;
    }
  }
  const from = open ?? lastEnd;
  if (!from) return null;
  const mins = Math.max(0, Math.floor((now - Date.parse(from)) / 60000));
  return { asleep: open !== null, for: durationText(mins), since: clockTime(from) };
}
