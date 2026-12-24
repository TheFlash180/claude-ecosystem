// Loading something without ever showing "could not read it" as "there is
// nothing": a failed read used to say "0 recipes", or invite you to add a
// vehicle that was already there.
import { useCallback, useEffect, useRef, useState } from 'react';
import { readLastGood, writeLastGood } from './lastGood';
import { withTimeout } from './timeout';

const RETRY_MS = 15_000;
const TIMEOUT_MS = 20_000;
/** How long a read may take before the screen says its rows may be old. */
const SLOW_MS = 3_000;

/** While `failed`, try again: every 15 seconds, when the signal returns, and
 *  on coming back to the app. */
export function useRetry(failed: boolean, retry: () => void): void {
  const latest = useRef(retry);
  latest.current = retry;
  useEffect(() => {
    if (!failed) return;
    const again = () => { if (document.visibilityState === 'visible') latest.current(); };
    const t = setInterval(again, RETRY_MS);
    window.addEventListener('online', again);
    document.addEventListener('visibilitychange', again);
    return () => {
      clearInterval(t);
      window.removeEventListener('online', again);
      document.removeEventListener('visibilitychange', again);
    };
  }, [failed]);
}

export type LoadState = 'loading' | 'slow' | 'failed' | 'ok';

export interface Load<T> {
  /** null only when neither the server nor the phone has given an answer:
   *  never "empty". */
  data: T | null;
  /** When `data` was read from the server. */
  at: number | null;
  state: LoadState;
  /** Read again; resolves to what the server said, or null if it failed. */
  reload: () => Promise<T | null>;
  /** Read again unless a read is already under way: for timers, which would
   *  otherwise keep replacing a slow read that was about to answer. */
  poll: () => void;
  /** Change what is on screen, ahead of a write or after one. */
  edit: (fn: (data: T) => T) => void;
  /** Run a write. A read that overlaps it may predate it, so its answer is
   *  thrown away and asked for again afterwards. */
  write: <R>(fn: () => Promise<R>) => Promise<R>;
}

interface Shown<T> { key: string | null; data: T | null; at: number | null; state: LoadState }

/** `read` returns null (or throws) when it failed. `key` names the copy kept
 *  on the phone, and changing it starts afresh; null loads nothing. */
export function useLoad<T>(key: string | null, read: () => Promise<T | null>): Load<T> {
  const start = (): Shown<T> => ({ key, data: null, at: null, state: 'loading' });
  const [shown, setShown] = useState<Shown<T>>(start);
  const readRef = useRef(read);
  readRef.current = read;
  // Each read has a number; only the newest one's answer counts.
  const turn = useRef(0);
  const reading = useRef(false);
  const writing = useRef(0);
  const dropped = useRef(false);

  const reload = useCallback(async (): Promise<T | null> => {
    if (key === null) return null;
    if (writing.current > 0) { dropped.current = true; return null; }
    const mine = ++turn.current;
    const current = () => turn.current === mine;
    reading.current = true;
    const slow = setTimeout(() => {
      if (current()) setShown(s => (s.state === 'failed' ? s : { ...s, state: 'slow' }));
    }, SLOW_MS);
    let fresh: T | null = null;
    const at = Date.now();
    try { fresh = await withTimeout(readRef.current(), TIMEOUT_MS); } catch { /* failed: null */ }
    clearTimeout(slow);
    if (!current()) return fresh;
    reading.current = false;
    if (fresh === null) {
      setShown(s => ({ ...s, state: 'failed' }));
    } else {
      setShown({ key, data: fresh, at, state: 'ok' });
      void writeLastGood(key, fresh, at);
    }
    return fresh;
  }, [key]);

  useEffect(() => {
    setShown(s => (s.key === key && s.data === null ? s : start()));
    if (key === null) return;
    let live = true;
    void readLastGood<T>(key).then(saved => {
      if (live && saved) setShown(s => (s.data === null ? { ...s, data: saved.data, at: saved.at } : s));
    });
    void reload();
    return () => { live = false; turn.current++; reading.current = false; };
    // `start` only closes over `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, reload]);

  const poll = useCallback(() => { if (!reading.current) void reload(); }, [reload]);
  useRetry(key !== null && shown.state === 'failed', poll);

  const edit = useCallback((fn: (data: T) => T) => {
    setShown(s => (s.data === null ? s : { ...s, data: fn(s.data) }));
  }, []);

  const write = useCallback(async <R,>(fn: () => Promise<R>): Promise<R> => {
    if (reading.current) { turn.current++; reading.current = false; dropped.current = true; }
    writing.current++;
    try {
      return await fn();
    } finally {
      writing.current--;
      if (writing.current === 0 && dropped.current) { dropped.current = false; void reload(); }
    }
  }, [reload]);

  // Until the effect above has run, a new key must not show the old one's data.
  const now = shown.key === key ? shown : start();
  return { data: now.data, at: now.at, state: now.state, reload, poll, edit, write };
}
