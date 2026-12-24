// Offline queue for event logging. A 3am feed logged in a dead spot must
// never be lost: writes that fail because the device is offline are queued
// in localStorage (with their real timestamps — the DB defaults would stamp
// flush time, not event time) and flushed in order once connectivity is back.
//
// Queued rows carry a client-generated id and are readable back out via
// pendingFor(), so the UI can show them immediately. That is not cosmetic:
// a sleep you cannot see is a sleep you cannot stop, because stopping is an
// update against the started row's id. Without it, tapping "Start sleep"
// offline queued a row that never appeared, so the button stayed on "Start"
// and every further tap queued another open-ended sleep.
//
// An op leaves the queue in two ways only: the server has it, or the server
// says the row itself is wrong, and then it moves to the set-aside list, which
// the app shows. Anything else (server down, busy, signed out, no signal) is
// waited out. It used to treat every error that was not a network error as
// "wrong row" and delete it, so one 503 silently lost the feeds it was for.
import { sessionState } from './session';
import { applyWrite, dropStoredSnapshot } from './snapshot';
import { supabase } from './supabase';
import { withTimeout } from './timeout';

const QUEUE_KEY = 'baby-logger:event-queue';
const REJECTED_KEY = 'baby-logger:rejected-events';

/** How long a form waits before the entry is queued instead. */
const SAVE_TIMEOUT_MS = 6000;
/** The flush runs in the background and can give a slow link longer. */
const FLUSH_TIMEOUT_MS = 20000;

/** Fired on window whenever the queue length changes, so the UI can show
 *  "N saved events waiting to sync". */
export const QUEUE_EVENT = 'baby-queue-change';

interface QueuedOp {
  kind: 'insert' | 'update' | 'delete';
  table: string;
  payload: Record<string, unknown>;
  id?: string; // update / delete target
  queuedAt: string;
  /** It was sent at least once and no answer came back, so the server may
   *  already have it. */
  sent?: boolean;
}

/** An op the server refused for good, with what it said. */
export interface RejectedOp extends QueuedOp {
  reason: string;
}

/** crypto.randomUUID needs a secure context. The app is served over https, but
 *  a fallback keeps an insecure origin (or an old webview) from throwing at the
 *  exact moment someone is trying to log a feed. */
export function newId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, ch => {
    const r = (Math.random() * 16) | 0;
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function loadList<T>(key: string): T[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]') as unknown;
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}

const loadQueue = () => loadList<QueuedOp>(QUEUE_KEY);

/** False when it could not be stored. The stored copy of old rows is given up
 *  first: that can be read again, an unsent feed cannot. */
function store(key: string, list: unknown[]): boolean {
  const text = JSON.stringify(list);
  try {
    localStorage.setItem(key, text);
    return true;
  } catch { /* full */ }
  dropStoredSnapshot(false);
  try {
    localStorage.setItem(key, text);
    return true;
  } catch {
    return false;
  }
}

function saveQueue(q: QueuedOp[]): boolean {
  const ok = store(QUEUE_KEY, q);
  window.dispatchEvent(new Event(QUEUE_EVENT));
  return ok;
}

export function queueLength(): number {
  return loadQueue().length;
}

// ---- entries the server refused ----

export function rejectedOps(): RejectedOp[] {
  return loadList<RejectedOp>(REJECTED_KEY);
}

/** Put refused entries back in the queue for another go. */
export function retryRejected() {
  const back = rejectedOps().map(({ reason: _reason, ...op }) => op);
  if (back.length === 0) return;
  if (!saveQueue([...loadQueue(), ...back])) return;
  store(REJECTED_KEY, []);
  window.dispatchEvent(new Event(QUEUE_EVENT));
}

export function discardRejected() {
  store(REJECTED_KEY, []);
  window.dispatchEvent(new Event(QUEUE_EVENT));
}

// ---- sending ----

interface DbError { message?: string; code?: string }

type Sent =
  | { kind: 'done' }
  /** Not now. `maybe` when it was sent without a clear answer. */
  | { kind: 'later'; maybe: boolean }
  | { kind: 'refused'; reason: string };

/** Is it the row that is wrong, rather than the moment? Only then is there no
 *  point in trying again: bad values (22), broken constraints (23), unknown
 *  columns or tables (42, PGRST2). 42501 is the exception in its class: it
 *  means "not allowed", which is what a signed-out request is told. */
export function isRefusal(err: DbError): boolean {
  const code = err.code ?? '';
  if (code === '42501') return false;
  return /^(22|23|42)[0-9A-Z]{3}$/.test(code) || /^PGRST2\d\d$/.test(code);
}

/** The insert landed on an earlier try whose answer never came back. */
function alreadyThere(op: QueuedOp, err: DbError): boolean {
  return op.kind === 'insert' && err.code === '23505' && /_pkey/.test(err.message ?? '');
}

async function send(op: QueuedOp, timeoutMs: number): Promise<Sent> {
  // Without a live session the request would go out as a stranger's.
  const auth = await sessionState();
  if (auth.kind !== 'in') return { kind: 'later', maybe: false };

  const abort = new AbortController();
  const table = supabase().from(op.table);
  const query = op.kind === 'insert'
    ? table.insert(op.payload)
    : op.kind === 'delete'
      ? table.delete().eq('id', op.id ?? '')
      : table.update(op.payload).eq('id', op.id ?? '');
  let error: DbError | null;
  try {
    ({ error } = await withTimeout(query.abortSignal(abort.signal), timeoutMs, () => abort.abort()));
  } catch {
    return { kind: 'later', maybe: true };
  }
  if (!error || alreadyThere(op, error)) {
    applyWrite(op);
    return { kind: 'done' };
  }
  if (isRefusal(error)) return { kind: 'refused', reason: error.message ?? error.code ?? 'refused' };
  return { kind: 'later', maybe: true };
}

/** One write from the screen: straight to the server, or into the queue. */
async function sendOrQueue(op: QueuedOp): Promise<SaveResult> {
  const r = await send(op, SAVE_TIMEOUT_MS);
  if (r.kind === 'done') return 'saved';
  if (r.kind === 'refused') return 'error';
  return enqueue({ ...op, ...(r.maybe ? { sent: true } : {}) });
}

/** Queued writes for one table, ready to merge into what the server returned.
 *  Updates are kept separate because they can target a row that is already on
 *  the server as well as one still sitting in the queue. Deletes are the ids
 *  whose last queued op removes them: those must vanish from the screen now,
 *  not after the next sync, or a mistaken feed stays on display while the
 *  phone is offline and still counts as "last feed". */
export interface Pending {
  inserts: Record<string, unknown>[];
  updates: Map<string, Record<string, unknown>>;
  deletes: Set<string>;
}

export function pendingFor(table: string): Pending {
  const inserts = new Map<string, Record<string, unknown>>();
  const updates = new Map<string, Record<string, unknown>>();
  const deletes = new Set<string>();

  // Replayed in queue order, which is the order the server will apply them in:
  // a delete then an undo (insert) leaves the row, an insert then a delete
  // leaves nothing.
  for (const op of loadQueue()) {
    if (op.table !== table) continue;
    if (op.kind === 'insert') {
      const id = String(op.payload.id);
      inserts.set(id, op.payload);
      deletes.delete(id);
    } else if (op.kind === 'delete') {
      if (!op.id) continue;
      inserts.delete(op.id);
      updates.delete(op.id);
      deletes.add(op.id);
    } else if (op.id && !deletes.has(op.id)) {
      // Later patches win.
      updates.set(op.id, { ...(updates.get(op.id) ?? {}), ...op.payload });
    }
  }
  return { inserts: [...inserts.values()], updates, deletes };
}

/** Server rows plus anything still queued, with queued patches applied. Rows
 *  the server already returned take precedence over a queued insert with the
 *  same id, which happens in the window between a flush and the next refetch. */
export function mergePending<T extends { id: string }>(rows: T[], table: string): T[] {
  const { inserts, updates, deletes } = pendingFor(table);
  const byId = new Map<string, T>();

  for (const r of rows) if (!deletes.has(r.id)) byId.set(r.id, r);
  for (const ins of inserts) {
    const id = ins.id as string | undefined;
    if (!id || byId.has(id)) continue;
    byId.set(id, ins as unknown as T);
  }
  for (const [id, patch] of updates) {
    const existing = byId.get(id);
    if (existing) byId.set(id, { ...existing, ...patch });
  }
  return [...byId.values()];
}

export type SaveResult = 'saved' | 'queued' | 'error';

/** Insert an event row; if the device is offline (or the request dies on the
 *  network), queue it instead. The payload must carry its own timestamp
 *  column — never rely on DB defaults for queued events — and its own id, so
 *  a later update can target it whether or not it has reached the server. */
export async function saveEvent(
  table: string,
  payload: Record<string, unknown>,
): Promise<SaveResult> {
  // created_at is stamped here rather than left to the DB default so a queued
  // row has the same shape as a server one. The timeline sorts weight entries
  // on created_at, and a row missing it sorts as undefined — which throws
  // rather than merely ordering oddly.
  const row = { id: newId(), created_at: new Date().toISOString(), ...payload };

  const op: QueuedOp = { kind: 'insert', table, payload: row, queuedAt: new Date().toISOString() };

  // A row with ops still queued against its id (an undo of a delete that has
  // not synced) must go behind them, or the queued delete would land after
  // this insert and remove it again.
  if (!navigator.onLine || hasQueuedOps(table, String(row.id))) {
    return enqueue(op);
  }
  return sendOrQueue(op);
}

/** Update a row (sleep stop); same offline semantics as saveEvent. The id may
 *  belong to a row that is itself still queued — the queue is FIFO, so the
 *  insert lands first and the update finds it. */
export async function saveUpdate(
  table: string,
  id: string,
  payload: Record<string, unknown>,
): Promise<SaveResult> {
  // A row that has not reached the server yet cannot be updated there; queue
  // the patch so it is applied after its insert rather than hitting zero rows.
  // The same goes for a row with any other op waiting: a newer edit must not
  // overtake an older one, or the older one lands last and wins.
  const op: QueuedOp = { kind: 'update', table, id, payload, queuedAt: new Date().toISOString() };
  if (!navigator.onLine || hasQueuedOps(table, id)) return enqueue(op);
  return sendOrQueue(op);
}

/** Remove a row: a mistaken log, or a correction. Same offline semantics as
 *  the others, with one shortcut: a row that never left this phone is simply
 *  taken back out of the queue (with any edits queued against it), so the
 *  other phone never sees it appear and disappear.
 *
 *  That shortcut is only safe while no flush is running. The flush reads the
 *  head of the queue, awaits the write, then drops the head; pulling ops out
 *  underneath it would make it drop the wrong one. Mid-flush, the delete is
 *  queued instead and lands after the insert. The same goes for a row that was
 *  sent without an answer: the server may have it, so it needs the delete. */
export async function saveDelete(table: string, id: string): Promise<SaveResult> {
  if (!flushing && neverSent(table, id)) {
    saveQueue(loadQueue().filter(q => !(q.table === table && opTarget(q) === id)));
    return 'saved';
  }
  const op: QueuedOp = { kind: 'delete', table, id, payload: {}, queuedAt: new Date().toISOString() };
  if (!navigator.onLine || hasQueuedOps(table, id)) return enqueue(op);
  return sendOrQueue(op);
}

/** Put back a row that was just deleted (the Undo on "Deleted"). If the delete
 *  is still waiting in the queue it is withdrawn, so nothing is sent at all;
 *  otherwise the row is inserted again with its own id and timestamps. */
export async function restoreEvent(
  table: string,
  row: Record<string, unknown>,
): Promise<SaveResult> {
  const id = String(row.id);
  if (!flushing) {
    const q = loadQueue();
    const last = q.map(opTarget).lastIndexOf(id);
    if (last >= 0 && q[last].table === table && q[last].kind === 'delete') {
      q.splice(last, 1);
      saveQueue(q);
      return 'saved';
    }
  }
  return saveEvent(table, row);
}

function opTarget(op: QueuedOp): string | undefined {
  return op.kind === 'insert' ? (op.payload.id as string | undefined) : op.id;
}

function hasQueuedOps(table: string, id: string): boolean {
  return loadQueue().some(op => op.table === table && opTarget(op) === id);
}

/** Its insert is still here and has never been sent. */
function neverSent(table: string, id: string): boolean {
  const insert = loadQueue().find(op =>
    op.table === table && op.kind === 'insert' && op.payload.id === id);
  return insert !== undefined && !insert.sent;
}

/** 'error' when the phone has no room for it: "saved on this phone" must
 *  never be said about an entry that is not. */
function enqueue(op: QueuedOp): SaveResult {
  return saveQueue([...loadQueue(), op]) ? 'queued' : 'error';
}

/** Drop the op at the head of the queue and return what is left.
 *
 *  Always re-reads rather than slicing the caller's copy: an event logged
 *  while the flush was in flight is appended to the stored queue, and writing
 *  a stale copy back over it would throw that event away. Both exits from the
 *  flush loop need this — they used to differ, and the permanent-rejection
 *  path silently dropped whatever had been logged mid-flush. */
function dropHead(): QueuedOp[] {
  const next = loadQueue().slice(1);
  saveQueue(next);
  return next;
}

/** Move a refused op out of the queue. A refused insert takes the edits queued
 *  behind it along: sent on their own they would match no row, and the server
 *  calls that a success. If the last of them is a delete, the row was unwanted
 *  anyway and all of it goes. Null when it could not be stored. */
function setAside(head: QueuedOp, reason: string): QueuedOp[] | null {
  const q = loadQueue();
  const id = opTarget(head);
  const goes = (op: QueuedOp, i: number) =>
    i === 0 || (head.kind === 'insert' && op.table === head.table && opTarget(op) === id);
  const group = q.filter(goes);
  if (group[group.length - 1].kind !== 'delete'
    && !store(REJECTED_KEY, [...rejectedOps(), ...group.map((op) => ({ ...op, reason }))])) return null;
  const rest = q.filter((op, i) => !goes(op, i));
  saveQueue(rest);
  return rest;
}

/** Only one flush at a time. Two overlapping flushes both read the same head
 *  of the queue and insert it twice — connectivity flapping is enough to
 *  trigger it, and a duplicated 3am feed is exactly the kind of quiet wrong
 *  data this app must not produce. */
let flushing = false;

/** Note on the head of the queue that it is about to be sent. Written before
 *  the request, so it is true even if the app is closed halfway. Quiet: the
 *  queue's contents did not change, so nothing needs to redraw. */
function markHeadSent() {
  const q = loadQueue();
  if (q.length === 0 || q[0].sent) return;
  q[0].sent = true;
  store(QUEUE_KEY, q);
}

/** Flush queued ops in order. Stops at anything that may pass (no signal,
 *  server trouble, signed out) and tries again later; an op the server
 *  refuses for good is set aside and shown, so one bad row can neither jam
 *  the queue nor disappear. Returns how many rows were written. */
export async function flushQueue(): Promise<number> {
  if (flushing) return 0;
  flushing = true;
  try {
    let q = loadQueue();
    if (q.length === 0) return 0;
    if ((await sessionState()).kind !== 'in') return 0;
    // Read again: the queue may have changed while that was awaited.
    q = loadQueue();
    let flushed = 0;
    while (q.length > 0) {
      markHeadSent();
      const r = await send(q[0], FLUSH_TIMEOUT_MS);
      if (r.kind === 'later') break;
      if (r.kind === 'refused') {
        const next = setAside(q[0], r.reason);
        // Nowhere to put it: leave it where it is rather than lose it.
        if (next === null) break;
        q = next;
      } else {
        flushed++;
        q = dropHead();
      }
    }
    return flushed;
  } finally {
    flushing = false;
  }
}
