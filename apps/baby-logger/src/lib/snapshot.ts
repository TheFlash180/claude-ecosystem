// What the server last said, kept on the phone with the time it said it.
//
// This replaces the service worker's cache of Supabase reads, which answered a
// slow request with an old reply that looked exactly like a new one: a feed
// from the other phone was missing and nothing on screen said so. Here the
// age travels with the rows, so the screen can say it.
//
// Queued writes are not in here; mergePending lays them on top. A write the
// server accepted is applied at once (applyWrite), so a row does not vanish
// between leaving the queue and the next successful read.
import type { EventTable, UserProfile } from '../types';

const KEY = 'baby-logger:events';
export const EVENT_TABLES: EventTable[] = ['feed_events', 'sleep_events', 'nappy_events', 'weight_events'];

type Row = Record<string, unknown> & { id: string };

export interface Snapshot {
  babyId: string;
  /** Epoch ms of the read these rows came from. */
  at: number;
  rows: Record<EventTable, Row[]>;
  profiles: UserProfile[];
}

export interface Write {
  kind: 'insert' | 'update' | 'delete';
  table: string;
  payload: Record<string, unknown>;
  id?: string;
}

let current: Snapshot | null = null;
let writes = 0;

export function readSnapshot(babyId: string): Snapshot | null {
  if (current) return current.babyId === babyId ? current : null;
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Snapshot | null;
    if (!s || s.babyId !== babyId || typeof s.at !== 'number') return null;
    if (!EVENT_TABLES.every((t) => Array.isArray(s.rows?.[t])) || !Array.isArray(s.profiles)) return null;
    current = s;
    return s;
  } catch {
    return null;
  }
}

export function writeSnapshot(s: Snapshot) {
  current = s;
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* full: kept in memory */ }
}

/** Forget it: on sign-out, and to make room for the queue, which matters more. */
export function dropStoredSnapshot(memoryToo: boolean) {
  if (memoryToo) current = null;
  try { localStorage.removeItem(KEY); } catch { /* blocked */ }
}

/** Counts accepted writes, so a read that was already on its way when one
 *  landed can be recognised as older than it, and read again. */
export function writeCount(): number {
  return writes;
}

export function applyWrite(w: Write) {
  writes++;
  if (!current) return;
  const table = w.table as EventTable;
  const rows = current.rows[table];
  if (!rows) return;
  let next: Row[];
  if (w.kind === 'insert') {
    const row = w.payload as Row;
    next = [row, ...rows.filter((r) => r.id !== row.id)];
  } else if (w.kind === 'delete') {
    next = rows.filter((r) => r.id !== w.id);
  } else {
    next = rows.map((r) => (r.id === w.id ? { ...r, ...w.payload } : r));
  }
  writeSnapshot({ ...current, rows: { ...current.rows, [table]: next } });
}

/** "14:05", or "20 Dec, 14:05" when it was not today. */
export function snapshotTime(at: number, now: number): string {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, '0');
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (d.toDateString() === new Date(now).toDateString()) return time;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d.getDate()} ${months[d.getMonth()]}, ${time}`;
}

/** Replies about the baby that older versions, and the hub, left in the
 *  service workers' shared cache. Removed on sign-out; other apps' entries
 *  in the same cache are theirs and stay. */
export async function clearCachedReplies() {
  try {
    if (!('caches' in window) || !(await caches.has('supabase'))) return;
    const cache = await caches.open('supabase');
    const mine = new Set<string>([...EVENT_TABLES, 'babies', 'profiles']);
    for (const req of await cache.keys()) {
      if (mine.has(new URL(req.url).pathname.split('/').pop() ?? '')) await cache.delete(req);
    }
  } catch { /* best effort */ }
}
