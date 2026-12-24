import { describe, it, expect, beforeEach, vi } from 'vitest';

// The queue talks to localStorage, window and navigator.onLine, and to a
// Supabase client. All four are stubbed here so the offline paths — the ones
// that only ever run in a dead spot at 3am — can actually be exercised.

interface Op { table: string; kind: 'insert' | 'update' | 'delete'; row: Record<string, unknown>; id?: string }

let store: Record<string, string>;
let online: boolean;
/** Every write the fake server accepted, in order. */
let applied: Op[];
/** Rows the fake server holds, by table then id. */
let serverRows: Map<string, Map<string, Record<string, unknown>>>;
/** Force the next N writes to fail as network errors. */
let failNetwork: number;
/** Tables the fake server rejects outright (constraint violation, bad column
 *  — anything that will never succeed no matter how long we retry). */
let rejectTables: Set<string>;
/** Runs inside a write, before it returns — the window in which someone taps
 *  "log a feed" while a flush is already in flight. */
let duringWrite: (() => void) | null;

function tableOf(t: string) {
  if (!serverRows.has(t)) serverRows.set(t, new Map());
  return serverRows.get(t)!;
}

/** Force the next writes to answer with this error instead. */
let failWith: { code?: string; message: string } | null;
/** The library's answer to "who is signed in", and what the phone stores. */
let auth: 'in' | 'expired' | 'out';

/** Real queries are awaited after .abortSignal(); so are these. */
const query = (run: () => Promise<unknown>) => ({ abortSignal: () => run() });

vi.mock('../session', () => ({
  sessionState: async () => ({ kind: auth === 'expired' ? 'unreachable' : auth }),
}));

vi.mock('../supabase', () => ({
  supabase: () => ({
    from(table: string) {
      return {
        insert: (row: Record<string, unknown>) => query(async () => {
          duringWrite?.();
          if (rejectTables.has(table)) return { error: { code: 'PGRST204', message: "Could not find the 'x' column" } };
          if (failWith) return { error: failWith };
          if (tableOf(table).has(String(row.id))) return { error: { code: '23505', message: `duplicate key value violates unique constraint "${table}_pkey"` } };
          if (!online || failNetwork > 0) { failNetwork--; return { error: { message: 'Failed to fetch' } }; }
          applied.push({ table, kind: 'insert', row });
          tableOf(table).set(String(row.id), { ...row });
          return { error: null };
        }),
        delete() {
          return {
            eq: (_col: string, id: string) => query(async () => {
              duringWrite?.();
              if (failWith) return { error: failWith };
              if (!online || failNetwork > 0) { failNetwork--; return { error: { message: 'Failed to fetch' } }; }
              applied.push({ table, kind: 'delete', row: {}, id });
              // Like PostgREST: deleting a row that is not there is no error.
              tableOf(table).delete(id);
              return { error: null };
            }),
          };
        },
        update(patch: Record<string, unknown>) {
          return {
            eq: (_col: string, id: string) => query(async () => {
              if (failWith) return { error: failWith };
              if (!online || failNetwork > 0) { failNetwork--; return { error: { message: 'Failed to fetch' } }; }
              applied.push({ table, kind: 'update', row: patch, id });
              const existing = tableOf(table).get(id);
              // Mirrors PostgREST: updating a missing row is not an error, it
              // simply affects nothing. That silence is what made the original
              // sleep bug invisible.
              if (existing) tableOf(table).set(id, { ...existing, ...patch });
              return { error: null };
            }),
          };
        },
      };
    },
  }),
}));

beforeEach(async () => {
  store = {};
  online = true;
  applied = [];
  serverRows = new Map();
  failNetwork = 0;
  rejectTables = new Set();
  duringWrite = null;
  failWith = null;
  auth = 'in';

  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => { store[k] = v; },
    removeItem: (k: string) => { delete store[k]; },
  });
  vi.stubGlobal('window', { dispatchEvent: () => true });
  vi.stubGlobal('navigator', { get onLine() { return online; } });
  vi.stubGlobal('Event', class { constructor(public type: string) {} });
  vi.resetModules();
});

async function load() {
  return await import('../eventQueue');
}

describe('saveEvent', () => {
  it('writes straight through when online', async () => {
    const { saveEvent, queueLength } = await load();
    expect(await saveEvent('feed_events', { baby_id: 'b', started_at: 't' })).toBe('saved');
    expect(queueLength()).toBe(0);
    expect(applied).toHaveLength(1);
  });

  it('queues instead of losing the event when offline', async () => {
    online = false;
    const { saveEvent, queueLength } = await load();
    expect(await saveEvent('feed_events', { baby_id: 'b', started_at: 't' })).toBe('queued');
    expect(queueLength()).toBe(1);
    expect(applied).toHaveLength(0);
  });

  it('gives every row an id up front, so a later update can find it', async () => {
    online = false;
    const { saveEvent, pendingFor } = await load();
    await saveEvent('sleep_events', { started_at: 't' });
    const [row] = pendingFor('sleep_events').inserts;
    expect(typeof row.id).toBe('string');
    expect((row.id as string).length).toBeGreaterThan(10);
  });

  it('stamps created_at, which the timeline sorts weights on', async () => {
    online = false;
    const { saveEvent, pendingFor } = await load();
    await saveEvent('weight_events', { weight_g: 3200, measured_at: 't' });
    expect(pendingFor('weight_events').inserts[0].created_at).toBeTruthy();
  });
});

describe('offline sleep round trip', () => {
  it('shows a queued sleep as active so it can be stopped', async () => {
    online = false;
    const { saveEvent, mergePending } = await load();
    await saveEvent('sleep_events', { baby_id: 'b', started_at: '2026-08-01T01:00:00Z' });

    const sleeps = mergePending<{ id: string; ended_at?: string | null }>([], 'sleep_events');
    expect(sleeps).toHaveLength(1);
    // This is the whole bug: without the queued row here, activeSleep is null,
    // the button still reads "Start sleep", and the nap can never be ended.
    expect(sleeps.find(s => !s.ended_at)).toBeTruthy();
  });

  it('applies a queued stop to the queued start, in order, on flush', async () => {
    online = false;
    const { saveEvent, saveUpdate, mergePending, flushQueue } = await load();

    await saveEvent('sleep_events', { baby_id: 'b', started_at: '2026-08-01T01:00:00Z' });
    const id = mergePending<{ id: string }>([], 'sleep_events')[0].id;
    expect(await saveUpdate('sleep_events', id, { ended_at: '2026-08-01T03:00:00Z' })).toBe('queued');

    // Stopped in the UI immediately, before any network.
    const merged = mergePending<{ id: string; ended_at?: string | null }>([], 'sleep_events');
    expect(merged[0].ended_at).toBe('2026-08-01T03:00:00Z');

    online = true;
    expect(await flushQueue()).toBe(2);
    expect(applied.map(a => a.kind)).toEqual(['insert', 'update']);
    expect(serverRows.get('sleep_events')!.get(id)!.ended_at).toBe('2026-08-01T03:00:00Z');
  });

  it('queues a stop for a row that is still queued even while online', async () => {
    const { saveEvent, saveUpdate, mergePending } = await load();
    online = false;
    await saveEvent('sleep_events', { started_at: 't' });
    const id = mergePending<{ id: string }>([], 'sleep_events')[0].id;

    // Connectivity returns between starting and stopping. The insert has still
    // not reached the server, so updating there would hit zero rows and be
    // silently dropped.
    online = true;
    expect(await saveUpdate('sleep_events', id, { ended_at: 'x' })).toBe('queued');
    expect(applied).toHaveLength(0);
  });
});

describe('mergePending', () => {
  it('prefers the server row once a queued insert has landed', async () => {
    const { mergePending } = await load();
    const rows = mergePending<{ id: string; notes: string }>(
      [{ id: 'a', notes: 'from server' }], 'feed_events');
    expect(rows).toHaveLength(1);
    expect(rows[0].notes).toBe('from server');
  });

  it('applies a queued patch to a row already on the server', async () => {
    online = false;
    const { saveUpdate, mergePending } = await load();
    await saveUpdate('sleep_events', 'server-1', { ended_at: 'later' });
    const rows = mergePending<{ id: string; ended_at: string | null }>(
      [{ id: 'server-1', ended_at: null }], 'sleep_events');
    expect(rows[0].ended_at).toBe('later');
  });

  it('is idempotent when re-merging an already-merged list', async () => {
    // PostBirthView re-merges over its previous state when a refetch fails
    // offline. Doing that twice must not duplicate the queued row.
    online = false;
    const { saveEvent, mergePending } = await load();
    await saveEvent('feed_events', { started_at: 't' });

    const once = mergePending<{ id: string }>([], 'feed_events');
    const twice = mergePending<{ id: string }>(once, 'feed_events');
    expect(once).toHaveLength(1);
    expect(twice).toHaveLength(1);
    expect(twice[0].id).toBe(once[0].id);
  });

  it('keeps tables separate', async () => {
    online = false;
    const { saveEvent, mergePending } = await load();
    await saveEvent('feed_events', { started_at: 't' });
    expect(mergePending([], 'sleep_events')).toHaveLength(0);
  });
});

describe('flushQueue', () => {
  it('sends queued rows in the order they were logged', async () => {
    online = false;
    const { saveEvent, flushQueue } = await load();
    await saveEvent('feed_events', { started_at: '1' });
    await saveEvent('feed_events', { started_at: '2' });
    await saveEvent('feed_events', { started_at: '3' });

    online = true;
    expect(await flushQueue()).toBe(3);
    expect(applied.map(a => a.row.started_at)).toEqual(['1', '2', '3']);
  });

  it('stops at a network failure and keeps the rest queued', async () => {
    online = false;
    const { saveEvent, flushQueue, queueLength } = await load();
    await saveEvent('feed_events', { started_at: '1' });
    await saveEvent('feed_events', { started_at: '2' });

    online = true;
    failNetwork = 1; // first write dies
    expect(await flushQueue()).toBe(0);
    expect(queueLength()).toBe(2); // nothing lost
  });

  it('never sends the same row twice when two flushes overlap', async () => {
    online = false;
    const { saveEvent, flushQueue } = await load();
    await saveEvent('feed_events', { started_at: '1' });
    await saveEvent('feed_events', { started_at: '2' });

    online = true;
    // Connectivity flapping fires the effect twice; both flushes previously
    // read the same queue head and inserted it.
    const [a, b] = await Promise.all([flushQueue(), flushQueue()]);
    expect(a + b).toBe(2);
    expect(applied).toHaveLength(2);
  });

  it('sets aside a row the server permanently rejects rather than jamming', async () => {
    online = false;
    const { saveEvent, flushQueue, queueLength, rejectedOps } = await load();
    await saveEvent('bad_table', { started_at: '1' });
    await saveEvent('feed_events', { started_at: '2' });

    online = true;
    // The first row can never succeed. It must leave the queue rather than be
    // retried forever, or every event logged after it is stuck behind it. It
    // must not vanish either: the app shows what was set aside.
    rejectTables.add('bad_table');

    expect(await flushQueue()).toBe(1);
    expect(queueLength()).toBe(0);
    expect(applied).toHaveLength(1);
    expect(applied[0].row.started_at).toBe('2');
    expect(rejectedOps().map((o) => o.payload.started_at)).toEqual(['1']);
  });

  it('keeps an event logged mid-flush when the row ahead of it is rejected', async () => {
    online = false;
    const { saveEvent, flushQueue, queueLength } = await load();
    await saveEvent('bad_table', { started_at: '1' });

    online = true;
    rejectTables.add('bad_table');

    // A 3am feed logged while the flush is awaiting the server. It lands at
    // the tail of the stored queue, which the flush is not holding a copy of.
    duringWrite = () => {
      duringWrite = null; // once, not on the retry of every later write
      const q = JSON.parse(store['baby-logger:event-queue']);
      q.push({
        kind: 'insert',
        table: 'feed_events',
        payload: { id: 'mid-flush', started_at: '2' },
        queuedAt: 'now',
      });
      store['baby-logger:event-queue'] = JSON.stringify(q);
    };

    // Dropping the rejected head must not take the new event with it: the
    // rejection path used to save its own stale copy of the queue back.
    await flushQueue();
    expect(queueLength()).toBe(0);
    expect(applied.map((a) => a.row.started_at)).toEqual(['2']);
  });

  it('does not discard a row that failed only because the network died', async () => {
    online = false;
    const { saveEvent, flushQueue, queueLength } = await load();
    await saveEvent('feed_events', { started_at: '1' });

    online = true;
    failNetwork = 1;
    await flushQueue();
    expect(queueLength()).toBe(1);

    // Retried once the connection is back.
    expect(await flushQueue()).toBe(1);
    expect(queueLength()).toBe(0);
  });
});

describe('delete and undo', () => {
  it('deletes straight through when online', async () => {
    const { saveEvent, saveDelete, queueLength } = await load();
    await saveEvent('feed_events', { id: 'f1', started_at: 't' });
    expect(await saveDelete('feed_events', 'f1')).toBe('saved');
    expect(tableOf('feed_events').has('f1')).toBe(false);
    expect(queueLength()).toBe(0);
  });

  it('hides a row deleted offline at once, and deletes it on the server once back', async () => {
    const { saveEvent, saveDelete, mergePending, flushQueue } = await load();
    await saveEvent('nappy_events', { id: 'n1', logged_at: 't' });
    online = false;
    expect(await saveDelete('nappy_events', 'n1')).toBe('queued');
    // The server still holds it; the screen must not.
    const serverList = [{ id: 'n1' }, { id: 'n2' }];
    expect(mergePending(serverList, 'nappy_events').map((r) => r.id)).toEqual(['n2']);
    online = true;
    expect(await flushQueue()).toBe(1);
    expect(tableOf('nappy_events').has('n1')).toBe(false);
    // Queue empty again: whatever the server returns is shown as it is.
    expect(mergePending(serverList, 'nappy_events').map((r) => r.id)).toEqual(['n1', 'n2']);
  });

  it('takes a row that never left the phone back out of the queue, edits and all', async () => {
    online = false;
    const { saveEvent, saveUpdate, saveDelete, queueLength, flushQueue, mergePending } = await load();
    await saveEvent('sleep_events', { id: 's1', started_at: 't' });
    await saveUpdate('sleep_events', 's1', { ended_at: 'u' });
    await saveEvent('feed_events', { id: 'f1', started_at: 't' });
    expect(queueLength()).toBe(3);
    expect(await saveDelete('sleep_events', 's1')).toBe('saved');
    expect(queueLength()).toBe(1);
    expect(mergePending([], 'sleep_events')).toEqual([]);
    online = true;
    await flushQueue();
    // Nothing about the sleep ever reached the server; the feed did.
    expect(applied.map((o) => `${o.kind}:${o.table}`)).toEqual(['insert:feed_events']);
  });

  it('queues the delete behind an insert that is being flushed right now', async () => {
    online = false;
    const { saveEvent, saveDelete, flushQueue, queueLength } = await load();
    await saveEvent('feed_events', { id: 'f1', started_at: 't' });
    online = true;
    let result: Promise<string> | null = null;
    duringWrite = () => {
      duringWrite = null;
      // Pulling the insert out now would make the flush drop the wrong op.
      result = saveDelete('feed_events', 'f1');
    };
    await flushQueue();
    expect(await result).toBe('queued');
    // The same flush carries on to the delete it found behind the insert.
    expect(queueLength()).toBe(0);
    expect(applied.map((o) => o.kind)).toEqual(['insert', 'delete']);
    expect(tableOf('feed_events').has('f1')).toBe(false);
  });

  it('undo after a delete that reached the server puts the same row back', async () => {
    const { saveEvent, saveDelete, restoreEvent } = await load();
    await saveEvent('feed_events', { id: 'f1', started_at: '2026-12-20T01:00:00Z', feed_type: 'bottle' });
    const row = { ...tableOf('feed_events').get('f1')! };
    await saveDelete('feed_events', 'f1');
    expect(await restoreEvent('feed_events', row)).toBe('saved');
    expect(tableOf('feed_events').get('f1')).toEqual(row);
  });

  it('undo of a delete still waiting offline withdraws it, sending nothing', async () => {
    const { saveEvent, saveDelete, restoreEvent, queueLength, mergePending } = await load();
    await saveEvent('feed_events', { id: 'f1', started_at: 't' });
    online = false;
    await saveDelete('feed_events', 'f1');
    const row = { ...tableOf('feed_events').get('f1')! };
    expect(await restoreEvent('feed_events', row)).toBe('saved');
    expect(queueLength()).toBe(0);
    expect(mergePending([row as { id: string }], 'feed_events')).toHaveLength(1);
    expect(applied.map((o) => o.kind)).toEqual(['insert']);
  });

  it('undo of a never-synced row that was deleted logs it again', async () => {
    online = false;
    const { saveEvent, saveDelete, restoreEvent, pendingFor } = await load();
    await saveEvent('nappy_events', { id: 'n1', logged_at: 't' });
    const row = pendingFor('nappy_events').inserts[0];
    await saveDelete('nappy_events', 'n1');
    expect(pendingFor('nappy_events').inserts).toHaveLength(0);
    expect(await restoreEvent('nappy_events', row)).toBe('queued');
    expect(pendingFor('nappy_events').inserts.map((r) => r.id)).toEqual(['n1']);
  });

  it('a re-insert queued behind a pending delete is what survives', async () => {
    const { saveEvent, saveDelete, mergePending, flushQueue } = await load();
    await saveEvent('feed_events', { id: 'f1', started_at: 't' });
    const row = { ...tableOf('feed_events').get('f1')! };
    online = false;
    await saveDelete('feed_events', 'f1');
    online = true;
    // Same id, ops still queued: it must go behind the delete, not around it.
    expect(await saveEvent('feed_events', row)).toBe('queued');
    expect(mergePending<{ id: string }>([], 'feed_events').map((r) => r.id)).toEqual(['f1']);
    await flushQueue();
    expect(tableOf('feed_events').has('f1')).toBe(true);
  });

  it('a permanent rejection of a delete does not jam the queue', async () => {
    online = false;
    const { saveDelete, saveEvent, flushQueue, queueLength } = await load();
    await saveDelete('weight_events', 'w1');
    await saveEvent('feed_events', { id: 'f1', started_at: 't' });
    online = true;
    await flushQueue();
    expect(queueLength()).toBe(0);
    expect(tableOf('feed_events').has('f1')).toBe(true);
  });
});

describe('nothing is lost to a bad moment', () => {
  const moments = [
    { message: 'Service Unavailable' },
    { message: '' },
    { message: 'Too many requests' },
    { code: 'PGRST301', message: 'JWT expired' },
    { code: 'PGRST002', message: 'Could not query the database for the schema cache' },
    { code: '42501', message: 'permission denied for table feed_events' },
    { code: '57014', message: 'canceling statement due to statement timeout' },
    { code: '25006', message: 'cannot execute INSERT in a read-only transaction' },
  ];
  for (const err of moments) {
    it(`keeps a queued feed through "${err.code ?? err.message}"`, async () => {
      online = false;
      const { saveEvent, flushQueue, queueLength, rejectedOps } = await load();
      await saveEvent('feed_events', { id: 'f1', started_at: 't' });
      online = true;
      failWith = err;
      expect(await flushQueue()).toBe(0);
      expect(queueLength()).toBe(1);
      expect(rejectedOps()).toEqual([]);
      failWith = null;
      expect(await flushQueue()).toBe(1);
      expect(tableOf('feed_events').has('f1')).toBe(true);
    });
  }

  it('queues a new entry when the server is down, instead of handing it back', async () => {
    failWith = { message: 'Service Unavailable' };
    const { saveEvent, queueLength } = await load();
    expect(await saveEvent('feed_events', { started_at: 't' })).toBe('queued');
    expect(queueLength()).toBe(1);
  });

  it('sends nothing while signed out or unable to renew, and keeps it all', async () => {
    const { saveEvent, saveUpdate, flushQueue, queueLength } = await load();
    auth = 'expired';
    expect(await saveEvent('feed_events', { id: 'f1', started_at: 't' })).toBe('queued');
    auth = 'out';
    expect(await saveUpdate('sleep_events', 's1', { ended_at: 'u' })).toBe('queued');
    expect(await flushQueue()).toBe(0);
    expect(queueLength()).toBe(2);
    expect(applied).toHaveLength(0);
    auth = 'in';
    expect(await flushQueue()).toBe(2);
  });

  it('says so when the phone has no room, rather than "saved"', async () => {
    online = false;
    vi.stubGlobal('localStorage', {
      getItem: () => null, removeItem: () => {}, setItem: () => { throw new Error('QuotaExceededError'); },
    });
    const { saveEvent } = await load();
    expect(await saveEvent('feed_events', { started_at: 't' })).toBe('error');
  });
});

describe('an entry whose answer never came back', () => {
  it('counts as saved when the server turns out to have it', async () => {
    const { saveEvent, flushQueue, queueLength, rejectedOps } = await load();
    failNetwork = 1;
    expect(await saveEvent('feed_events', { id: 'f1', started_at: 't' })).toBe('queued');
    tableOf('feed_events').set('f1', { id: 'f1' }); // it had landed after all
    expect(await flushQueue()).toBe(1);
    expect(queueLength()).toBe(0);
    expect(rejectedOps()).toEqual([]);
  });

  it('is deleted on the server too, not just taken off the queue', async () => {
    const { saveEvent, saveDelete, flushQueue } = await load();
    failNetwork = 1;
    await saveEvent('feed_events', { id: 'f1', started_at: 't' });
    tableOf('feed_events').set('f1', { id: 'f1' });
    expect(await saveDelete('feed_events', 'f1')).toBe('queued');
    await flushQueue();
    expect(tableOf('feed_events').has('f1')).toBe(false);
  });
});

describe('refused entries', () => {
  it('take their queued edits along, and both go through on a retry', async () => {
    online = false;
    const { saveEvent, saveUpdate, flushQueue, queueLength, rejectedOps, retryRejected } = await load();
    await saveEvent('sleep_events', { id: 's1', started_at: 't' });
    await saveUpdate('sleep_events', 's1', { ended_at: 'u' });
    await saveEvent('feed_events', { id: 'f1', started_at: 't' });
    online = true;
    rejectTables.add('sleep_events');
    expect(await flushQueue()).toBe(1);
    expect(queueLength()).toBe(0);
    expect(rejectedOps().map((o) => o.kind)).toEqual(['insert', 'update']);

    rejectTables.clear();
    retryRejected();
    expect(rejectedOps()).toEqual([]);
    expect(await flushQueue()).toBe(2);
    expect(tableOf('sleep_events').get('s1')!.ended_at).toBe('u');
  });

  it('are forgotten when the entry had been deleted anyway', async () => {
    online = false;
    const { saveEvent, saveDelete, flushQueue, queueLength, rejectedOps } = await load();
    await saveEvent('sleep_events', { id: 's1', started_at: 't' });
    online = true;
    rejectTables.add('sleep_events');
    duringWrite = () => { duringWrite = null; void saveDelete('sleep_events', 's1'); };
    await flushQueue();
    expect(queueLength()).toBe(0);
    expect(rejectedOps()).toEqual([]);
  });
});

it('a newer edit waits behind an older one still queued', async () => {
  const { saveEvent, saveUpdate, flushQueue } = await load();
  await saveEvent('sleep_events', { id: 's1', started_at: 't' });
  online = false;
  await saveUpdate('sleep_events', 's1', { ended_at: 'old' });
  online = true;
  expect(await saveUpdate('sleep_events', 's1', { ended_at: 'new' })).toBe('queued');
  await flushQueue();
  expect(tableOf('sleep_events').get('s1')!.ended_at).toBe('new');
});
