// The bells on this phone, and whether the server has them.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRetry } from '@ecosystem/shared';
import type { CatMap, SportEvent } from './config';
import { isFinished } from './list';
import { bellServer, registerPush } from './push';
import { DEFAULT_LEAD_MINUTES, matchServer, pruneToExisting } from './reminders';
import { loadIdSet, loadLeads, saveIdSet, saveLead } from './storage';

const STORAGE_KEY = 'sa-sport-watch:notified';

/** set: the server has every change. off: notifications are not allowed here,
 *  so nothing can be sent. failed: not there yet, and it keeps trying. */
export type BellResult = 'set' | 'off' | 'failed';

const allowed = () => 'Notification' in window && Notification.permission === 'granted';

export function useBells(events: SportEvent[], cats: CatMap, fresh: boolean) {
  const [bells, setBells] = useState(() => loadIdSet(STORAGE_KEY));
  const [leads, setLeads] = useState(loadLeads);
  const [failed, setFailed] = useState(false);
  // What a run in progress must see: a tap changes these at once.
  const want = useRef({ events, bells, leads });
  want.current.events = events;
  const registered = useRef(false);
  const running = useRef<Promise<BellResult> | null>(null);
  const again = useRef(false);

  const once = useCallback(async (): Promise<BellResult> => {
    const canPush = allowed();
    if (canPush && !registered.current) registered.current = await registerPush();
    if (canPush && !registered.current) return 'failed';
    if (!await matchServer(bellServer, () => want.current, canPush)) return 'failed';
    return canPush ? 'set' : 'off';
  }, []);

  /** One run at a time: two would undo each other's changes. */
  const sync = useCallback((): Promise<BellResult> => {
    if (running.current) { again.current = true; return running.current; }
    running.current = (async () => {
      let result: BellResult;
      do {
        again.current = false;
        result = await once();
      } while (again.current);
      running.current = null;
      setFailed(result === 'failed');
      return result;
    })();
    return running.current;
  }, [once]);
  useRetry(failed, () => void sync());

  const keep = useCallback((next: Set<string>) => {
    want.current.bells = next;
    saveIdSet(STORAGE_KEY, next);
    setBells(next);
  }, []);

  // Once real fixtures are in: drop bells whose match no longer exists or has
  // finished, then bring the server in line.
  //
  // Only against a fresh load. Pruning is decided from absence, and a list
  // that failed to load is absent everywhere: the old bundled fallback had
  // different ids, so one failed read (a weak signal can fail one request and
  // not the next) cleared every bell and then deleted them from the server. A
  // cached list can be just as wrong the other way, missing a fixture added
  // since, so it does not prune either.
  useEffect(() => {
    if (events.length === 0 || !fresh) return;
    const now = Date.now();
    const pruned = pruneToExisting(want.current.bells,
      new Set(events.filter((e) => !isFinished(e, cats, now)).map((e) => e.id)));
    if (pruned.size !== want.current.bells.size) keep(pruned);
    // Only when permission is already there: calling pushManager.subscribe()
    // without a user gesture gets auto-denied by Chrome, which permanently
    // blocks the bell from ever prompting.
    if (allowed()) void sync();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events, fresh]);

  /** Turn a bell on or off; resolves once the server has been asked. */
  const toggle = useCallback(async (id: string): Promise<{ on: boolean; result: BellResult }> => {
    const next = new Set(want.current.bells);
    const on = !next.delete(id);
    if (on) next.add(id);
    keep(next);
    if (on && 'Notification' in window && Notification.permission !== 'granted') {
      try { await Notification.requestPermission(); } catch { /* unsupported */ }
    }
    return { on, result: await sync() };
  }, [keep, sync]);

  const setLead = useCallback((id: string, minutes: number): Promise<BellResult> => {
    saveLead(id, minutes);
    want.current.leads = { ...want.current.leads, [id]: minutes };
    setLeads(want.current.leads);
    return sync();
  }, [sync]);

  return { bells, leadOf: (id: string) => leads[id] ?? DEFAULT_LEAD_MINUTES, failed, toggle, setLead, allowed };
}
