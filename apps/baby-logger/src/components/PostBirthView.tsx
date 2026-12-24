import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { mergePending, QUEUE_EVENT, restoreEvent, saveDelete, saveEvent } from '../lib/eventQueue';
import { sessionState } from '../lib/session';
import { readSnapshot, snapshotTime, writeCount, writeSnapshot, type Snapshot } from '../lib/snapshot';
import { withTimeout } from '../lib/timeout';
import type {
  Baby, FeedEvent, SleepEvent, NappyEvent, WeightEvent, TimelineEvent, EventTable, Logged,
} from '../types';
import QuickLog from './QuickLog';
import QuickFeed from './QuickFeed';
import Timeline from './Timeline';
import SummaryCards from './SummaryCards';
import FeedForm from './FeedForm';
import SleepToggle from './SleepToggle';
import NappyForm from './NappyForm';
import WeightForm from './WeightForm';
import Settings from './Settings';
import EditEventSheet from './EditEventSheet';
import FeedTimer, { TimerBar } from './FeedTimer';
import GuidePanel from './GuidePanel';
import GuideSheet from './GuideSheet';
import { loadTimer, saveTimer, startTimer, TIMER_EVENT, type Side, type TimerState } from '../lib/feedTimer';
import { dayOfLife, nextFeed, onTrack, weightCheck } from '../lib/guidance';
import { newId } from '../lib/eventQueue';
import { suggestedFeedType } from '../lib/feedSummary';
import { drainTaps, QUICK_LABEL, quickFeeds, type QuickType } from '../lib/quickFeed';
import { groupByDay } from '../lib/days';
import { babyAge } from '../lib/eventEdit';
import { dayKey } from '../lib/eventTime';
import { localIsoToday } from '../lib/dates';
import { growthCheck, type Lms } from '../lib/growth';
import { pooNote } from '../lib/pooColour';
import { nextVisit, VISIT_SOON_DAYS } from '../lib/vaccines';

// recharts is about half of this app's JavaScript and only the growth chart
// uses it. Loading it on demand keeps it off the 3am cold start; the service
// worker still precaches the chunk, so the chart opens offline too.
const GrowthChart = lazy(() => import('./GrowthChart'));

interface Props {
  baby: Baby;
  displayName: string;
  userId: string;
  onBabyUpdate: (baby: Baby) => void;
  onSignOut: () => void;
}

type Modal = 'feed' | 'sleep' | 'nappy' | 'weight' | 'growth' | 'settings' | 'timer' | 'guide' | null;

const PAGE_SIZE = 50;
const READ_TIMEOUT_MS = 15_000;
/** How long a read may take before the screen says its rows may be old. */
const SLOW_MS = 1_500;
const RECHECK_MS = 60_000;
const RETRY_READ_MS = 15_000;

/** Everything on the main screen, or null when any of it could not be read.
 *  Signed-out requests are not sent: they would read as an empty log. */
async function readServer(babyId: string, limit: number): Promise<Snapshot | null> {
  if ((await sessionState()).kind !== 'in') return null;
  const sb = supabase();
  const abort = new AbortController();
  const events = (table: EventTable, order: string) => sb.from(table).select('*')
    .eq('baby_id', babyId).order(order, { ascending: false }).limit(limit).abortSignal(abort.signal);
  try {
    const at = Date.now();
    const [f, s, n, w, p] = await withTimeout(Promise.all([
      events('feed_events', 'started_at'),
      events('sleep_events', 'started_at'),
      events('nappy_events', 'logged_at'),
      events('weight_events', 'measured_at'),
      sb.from('profiles').select('*').abortSignal(abort.signal),
    ]), READ_TIMEOUT_MS, () => abort.abort());
    if (!f.data || !s.data || !n.data || !w.data || !p.data) return null;
    return {
      babyId, at, profiles: p.data,
      rows: { feed_events: f.data, sleep_events: s.data, nappy_events: n.data, weight_events: w.data },
    };
  } catch {
    return null;
  }
}

/** How long "Feed logged · Undo" stays up. Long enough to notice a mis-tap
 *  with a baby in the other arm, short enough not to sit over the buttons. */
const TOAST_MS = 7000;
/** How long the one-tap buttons rest after a tap. */
const REST_MS = 4000;

interface Toast {
  text: string;
  undo?: () => Promise<void>;
}

export default function PostBirthView({ baby, displayName, userId, onBabyUpdate, onSignOut }: Props) {
  // What the server last said, with anything still in the offline queue merged
  // on top, so a feed or sleep logged in a dead spot is on screen the moment it
  // is tapped. `redraw` re-reads both; it runs on every queue change.
  const [rev, setRev] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  // The clock moves too: a feed logged a second ago is later than a `now` from
  // the last half-minute tick, and the 24-hour counts would leave it out.
  const redraw = useCallback(() => { setRev((n) => n + 1); setNow(Date.now()); }, []);
  const { feeds, sleeps, nappies, weights, profiles, readAt } = useMemo(() => {
    const snap = readSnapshot(baby.id);
    const rows = <T extends { id: string }>(table: EventTable) =>
      mergePending<T>((snap?.rows[table] ?? []) as unknown as T[], table);
    return {
      feeds: rows<FeedEvent>('feed_events'),
      sleeps: rows<SleepEvent>('sleep_events'),
      nappies: rows<NappyEvent>('nappy_events'),
      weights: rows<WeightEvent>('weight_events'),
      profiles: snap?.profiles ?? [],
      readAt: snap?.at ?? null,
    };
  }, [baby.id, rev]);
  const [freshness, setFreshness] = useState<'fresh' | 'checking' | 'failed'>('fresh');
  const [modal, setModal] = useState<Modal>(null);
  // The WHO tables (~44 KB) load only once there is a weight to place.
  const [who, setWho] = useState<Lms | null>(null);
  const hasWeight = weights.length > 0 || !!baby.birth_weight_g;
  useEffect(() => {
    if (!hasWeight || !baby.birth_date || who) return;
    let alive = true;
    import('../lib/whoWfaGirls').then((m) => { if (alive) setWho(m); }).catch(() => { /* offline and not cached: no centile */ });
    return () => { alive = false; };
  }, [hasWeight, baby.birth_date, who]);
  const [timelinePage, setTimelinePage] = useState(1);
  const [editing, setEditing] = useState<TimelineEvent | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [timer, setTimer] = useState<TimerState | null>(() => loadTimer());

  // The timer lives in localStorage; follow it whoever changes it (this view,
  // the timer sheet, or another tab of the app).
  useEffect(() => {
    const sync = () => setTimer(loadTimer());
    window.addEventListener(TIMER_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(TIMER_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(t);
  }, [toast]);

  const activeSleep = sleeps.find((s) => !s.ended_at) ?? null;

  // One read at a time, all or nothing: half a read shown as current is the
  // quiet kind of wrong. A read that fails changes no rows, only says so.
  const lastOk = useRef(0);
  const reading = useRef(false);
  const readAgain = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  // By ref: "load more" during a read must raise the limit of the re-read.
  const limit = useRef(PAGE_SIZE);
  limit.current = PAGE_SIZE * timelinePage;

  const loadData = useCallback(async () => {
    redraw();
    if (reading.current) { readAgain.current = true; return; }
    reading.current = true;
    // Quick answers never show "checking"; a slow one does, over rows whose
    // age is given.
    const slow = setTimeout(() => {
      if (alive.current) setFreshness((f) => (f === 'failed' ? f : 'checking'));
    }, SLOW_MS);
    try {
      do {
        readAgain.current = false;
        const before = writeCount();
        const snap = await readServer(baby.id, limit.current);
        if (!alive.current) return;
        if (!snap) {
          setFreshness('failed');
          return;
        }
        // An entry was accepted while this was on its way, so the reply may
        // predate it: showing it would take the entry off the screen again.
        if (writeCount() !== before) { readAgain.current = true; continue; }
        writeSnapshot(snap);
        lastOk.current = Date.now();
        clearTimeout(slow);
        setFreshness('fresh');
        redraw();
      } while (readAgain.current);
    } finally {
      clearTimeout(slow);
      reading.current = false;
    }
  }, [baby.id, redraw]);

  useEffect(() => { void loadData(); }, [loadData, timelinePage]);
  const loadRef = useRef(loadData);
  loadRef.current = loadData;

  // The live socket can die without anyone being told, and a read can fail.
  // Either way, look again: soon after a failure, and once a minute otherwise,
  // so "nothing new" on screen always means the server said so just now.
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastOk.current >= RECHECK_MS || freshness === 'failed') void loadRef.current();
    }, RETRY_READ_MS);
    const now = () => { void loadRef.current(); };
    window.addEventListener('online', now);
    return () => {
      clearInterval(t);
      window.removeEventListener('online', now);
    };
  }, [freshness]);

  // Live sync between the two phones. A feed logged on one appears on the
  // other within a second or two, instead of waiting for someone to reload —
  // at 3am "did you already feed her?" should never need asking.
  //
  // Realtime's socket does not survive a phone locking its screen for long,
  // and nothing re-sends what happened while it was down. So coming back to
  // the app reloads as well; the socket is the fast path, the visibility
  // reload is what makes it correct. RLS applies to Realtime exactly as to
  // queries, so only a signed-in household member receives anything.
  useEffect(() => {
    const sb = supabase();
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Coalesced like the queue reload below: a flush of queued rows arrives
    // as one change per row.
    const reload = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { void loadRef.current(); }, 300);
    };
    const channel = sb.channel(`baby-events-${baby.id}`);
    for (const table of ['feed_events', 'sleep_events', 'nappy_events', 'weight_events']) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table, filter: `baby_id=eq.${baby.id}` },
        reload,
      );
      // Realtime cannot filter DELETE events (a deleted row arrives with its
      // id only, so there is no baby_id to match), and a filtered '*'
      // subscription never receives them. Without this, a feed removed on
      // one phone stayed on the other until the app was reopened. Only the
      // household's own baby is in these tables, so nothing is lost by not
      // filtering; it only triggers a reload, which goes through RLS.
      channel.on('postgres_changes', { event: 'DELETE', schema: 'public', table }, reload);
    }
    channel.subscribe();

    const onVisible = () => {
      if (document.visibilityState === 'visible') reload();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
      void sb.removeChannel(channel);
    };
  }, [baby.id]);

  // The queue changing means a row was just added offline, or a flush landed.
  // Either way what is on screen is now stale. Coalesced, because a flush
  // fires one event per row and each reload is five queries — twenty queued
  // feeds would otherwise mean a hundred requests on reconnect.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onQueueChange = () => {
      redraw();
      clearTimeout(timer);
      timer = setTimeout(() => { void loadData(); }, 250);
    };
    window.addEventListener(QUEUE_EVENT, onQueueChange);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(QUEUE_EVENT, onQueueChange);
    };
  }, [loadData, redraw]);

  function buildTimeline(): TimelineEvent[] {
    return [
      ...feeds.map((d): TimelineEvent => ({ type: 'feed', data: d })),
      ...sleeps.map((d): TimelineEvent => ({ type: 'sleep', data: d })),
      ...nappies.map((d): TimelineEvent => ({ type: 'nappy', data: d })),
      ...weights.map((d): TimelineEvent => ({ type: 'weight', data: d })),
    ];
  }

  /** The latest day a capped query may have cut short: a table that came
   *  back full may have more rows on that day on the next page, so its day
   *  total would undercount. */
  function incompleteThrough(): string | null {
    const cap = PAGE_SIZE * timelinePage;
    const oldest: string[] = [];
    const add = (times: string[]) => {
      if (times.length < cap) return;
      let min = times[0];
      for (const t of times) if (Date.parse(t) < Date.parse(min)) min = t;
      oldest.push(dayKey(min));
    };
    add(feeds.map((f) => f.started_at));
    add(sleeps.map((x) => x.started_at));
    add(nappies.map((n) => n.logged_at));
    add(weights.map((w) => w.created_at));
    return oldest.length ? oldest.sort().reverse()[0] : null;
  }

  function handleQuickTap(type: 'feed' | 'sleep' | 'nappy' | 'weight') {
    // A feed is already being timed: Feed opens the timer, not a second feed.
    setModal(type === 'feed' && timer ? 'timer' : type);
  }

  function handleStartTimer(side: Side) {
    saveTimer(startTimer(newId(), side, Date.now()));
    setModal('timer');
  }

  function handleFormDone(logged?: Logged) {
    setModal(null);
    loadData();
    if (logged) loggedToast(logged);
  }

  function loggedToast(logged: Logged) {
    setToast({
      text: logged.label,
      undo: async () => {
        const r = await saveDelete(logged.table, logged.id);
        setToast({ text: r === 'error' ? "Couldn't undo — tap the entry to delete it." : 'Removed' });
        loadData();
      },
    });
  }

  // One tap, one feed, at `at`. The caller's id makes a repeat the same row.
  async function saveQuickFeed(type: QuickType, id: string, at: number): Promise<boolean> {
    const r = await saveEvent('feed_events', {
      id, baby_id: baby.id, logged_by: userId, feed_type: type,
      duration_minutes: null, amount_ml: null, started_at: new Date(at).toISOString(),
    });
    if (r === 'error') {
      setToast({ text: "Couldn't save the feed. Try again." });
      return false;
    }
    loggedToast({
      table: 'feed_events', id,
      label: `Feed logged · ${QUICK_LABEL[type]}, ${snapshotTime(at, Date.now())}`,
    });
    loadData();
    return true;
  }

  // A ref as well as the state: two quick taps can both land before React
  // has drawn the buttons as resting.
  const fedBusy = useRef(false);
  const [resting, setResting] = useState(false);
  async function handleFed(type: QuickType) {
    if (fedBusy.current) return;
    fedBusy.current = true;
    setResting(true);
    setToast({ text: 'Saving the feed…' }); // on a bad signal this takes seconds
    const ok = await saveQuickFeed(type, newId(), Date.now());
    setTimeout(() => { fedBusy.current = false; setResting(false); }, ok ? REST_MS : 0);
  }

  // Feeds tapped on the notification, waiting to be saved (lib/quickFeed.ts):
  // when the app opens, when it comes back, and when the worker says so.
  const saveTap = useRef(saveQuickFeed);
  saveTap.current = saveQuickFeed;
  useEffect(() => {
    const drain = () => {
      void drainTaps(async (tap) => {
        const running = loadTimer();
        if (running && running.segments[0].from <= tap.at) {
          setToast({ text: 'This feed is already being timed' });
          return true;
        }
        return saveTap.current(tap.feed_type, tap.id, tap.at);
      });
    };
    const onVisible = () => { if (document.visibilityState === 'visible') drain(); };
    const onMessage = (e: MessageEvent) => { if (e.data?.type === 'quick-feed') drain(); };
    drain();
    document.addEventListener('visibilitychange', onVisible);
    navigator.serviceWorker?.addEventListener('message', onMessage);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      navigator.serviceWorker?.removeEventListener('message', onMessage);
    };
  }, []);

  function handleEdited() {
    setEditing(null);
    loadData();
    setToast({ text: 'Saved' });
  }

  function handleDeleted(table: EventTable, row: Record<string, unknown>, label: string) {
    setEditing(null);
    loadData();
    setToast({
      text: label,
      undo: async () => {
        const r = await restoreEvent(table, row);
        setToast({ text: r === 'error' ? "Couldn't put it back — log it again." : 'Put back' });
        loadData();
      },
    });
  }

  async function runUndo() {
    const undo = toast?.undo;
    if (!undo) return;
    setToast(null);
    await undo();
  }

  if (modal === 'settings') {
    return (
      <Settings
        baby={baby}
        onBabyUpdate={onBabyUpdate}
        onBack={() => setModal(null)}
        onSignOut={onSignOut}
      />
    );
  }

  const timeline = buildTimeline();
  const groups = groupByDay(timeline, dayKey(new Date(now)), incompleteThrough());
  const todayKey = localIsoToday();
  const age = babyAge(baby.birth_date, todayKey);
  const day = dayOfLife(baby.birth_date, todayKey);
  let loggingSince: number | null = null;
  for (const t of [
    ...feeds.map((f) => f.started_at), ...nappies.map((n) => n.logged_at), ...sleeps.map((x) => x.started_at),
  ]) {
    const ms = Date.parse(t);
    if (!Number.isNaN(ms) && (loggingSince === null || ms < loggingSince)) loggingSince = ms;
  }
  const track = day !== null ? onTrack(feeds, nappies, day, loggingSince, now) : null;
  const next = nextFeed(feeds, day, now);
  const weight = weightCheck(baby.birth_weight_g, baby.birth_date, weights);
  const growth = who ? growthCheck(who, baby.birth_date, baby.birth_weight_g, weights) : null;
  const poo = pooNote(nappies, baby.birth_date, now);
  const upcoming = baby.birth_date ? nextVisit(baby.birth_date, todayKey) : null;
  const visit = upcoming && upcoming.inDays <= VISIT_SOON_DAYS ? upcoming : null;
  const suggested = suggestedFeedType(feeds);
  const suggestedSide: Side = suggested === 'breast_right' ? 'right' : 'left';
  const totalEvents = feeds.length + sleeps.length + nappies.length + weights.length;
  const hasMore = totalEvents >= PAGE_SIZE * timelinePage;

  return (
    <div style={styles.container}>
      <header style={styles.header}>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <span style={styles.headerTitle}>
            {baby.name ?? 'Baby Logger'}
          </span>
          {age && <span style={styles.age}>{age}</span>}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={() => setModal('growth')} style={styles.headerBtn}>Growth</button>
          <button onClick={() => setModal('settings')} style={styles.headerBtn}>Settings</button>
        </div>
      </header>

      <div style={styles.content}>
        {freshness !== 'fresh' && (freshness === 'failed' || readAt !== null) && (
          <div role="status" style={styles.stale}>
            {freshness === 'failed' ? "Can't reach the server. " : 'Checking for newer entries. '}
            {readAt === null
              ? 'Earlier entries will show once it can. You can still log.'
              : `This is from ${snapshotTime(readAt, now)}, so anything logged on another phone since then isn't here yet.`}
          </div>
        )}
        <SummaryCards feeds={feeds} sleeps={sleeps} nappies={nappies} />
        {(track || next || weight || poo || visit) && (
          <GuidePanel
            track={track} next={next} weight={weight} growth={growth} poo={poo} visit={visit}
            now={now} onOpenGuide={() => setModal('guide')}
          />
        )}
        <Timeline
          groups={groups}
          profiles={profiles}
          hasMore={hasMore}
          now={now}
          onLoadMore={() => setTimelinePage((p) => p + 1)}
          onSelect={(e) => { setToast(null); setEditing(e); }}
        />
      </div>

      {toast && (
        <div style={styles.toast} role="status">
          <span>{toast.text}</span>
          {toast.undo && (
            <button type="button" onClick={() => void runUndo()} style={styles.toastBtn}>Undo</button>
          )}
        </div>
      )}

      <QuickLog
        activeSleep={!!activeSleep}
        onTap={handleQuickTap}
        above={timer
          ? modal !== 'timer' && <TimerBar timer={timer} onOpen={() => setModal('timer')} />
          : <QuickFeed {...quickFeeds(feeds, now)} resting={resting} onFed={(t) => void handleFed(t)} />}
      />

      {modal === 'timer' && (
        <FeedTimer
          babyId={baby.id}
          userId={userId}
          timer={timer}
          suggestedSide={suggestedSide}
          onClose={() => setModal(null)}
          onSaved={handleFormDone}
        />
      )}
      {modal === 'guide' && baby.birth_date && day !== null && (
        <GuideSheet
          name={baby.name}
          birthDate={baby.birth_date}
          day={day}
          todayKey={todayKey}
          weight={weight}
          growth={growth}
          onClose={() => setModal(null)}
        />
      )}

      {editing && (
        <EditEventSheet
          key={`${editing.type}-${editing.data.id}`}
          event={editing}
          loggedBy={profiles.find((p) => p.id === editing.data.logged_by)?.display_name ?? null}
          onClose={() => setEditing(null)}
          onSaved={handleEdited}
          onDeleted={handleDeleted}
        />
      )}

      {modal === 'feed' && (
        <FeedForm
          babyId={baby.id}
          userId={userId}
          defaultType={suggested}
          onDone={handleFormDone}
          onStartTimer={handleStartTimer}
        />
      )}
      {modal === 'sleep' && (
        <SleepToggle
          babyId={baby.id}
          userId={userId}
          activeSleep={activeSleep}
          onToggle={handleFormDone}
        />
      )}
      {modal === 'nappy' && (
        <NappyForm babyId={baby.id} userId={userId} onDone={handleFormDone} />
      )}
      {modal === 'weight' && (
        <WeightForm babyId={baby.id} userId={userId} onDone={handleFormDone} />
      )}
      {modal === 'growth' && (
        <Suspense fallback={null}>
          <GrowthChart
            weights={weights} birthDate={baby.birth_date} birthWeightG={baby.birth_weight_g}
            onClose={() => setModal(null)}
          />
        </Suspense>
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  container: {
    maxWidth: 480,
    margin: '0 auto',
    padding: '0 16px',
    display: 'flex',
    flexDirection: 'column',
    minHeight: '100dvh',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '16px 0',
    borderBottom: '1px solid var(--border)',
    position: 'sticky',
    top: 0,
    background: 'var(--bg)',
    zIndex: 10,
  },
  headerTitle: {
    fontFamily: 'var(--font-display)',
    fontWeight: 700,
    fontSize: '1.1rem',
    color: 'var(--accent)',
  },
  age: {
    fontSize: '0.72rem',
    color: 'var(--muted)',
    marginTop: 2,
  },
  stale: {
    border: '1px solid var(--nappy)',
    borderRadius: 'var(--radius)',
    color: 'var(--text)',
    padding: '8px 12px',
    marginBottom: 12,
    fontSize: '0.8rem',
    lineHeight: 1.45,
  },
  toast: {
    // Fixed just above the log bar and the row over it (the Fed buttons, or
    // the running timer), whatever the scroll position.
    position: 'fixed',
    left: 16,
    right: 16,
    bottom: 'calc(160px + env(safe-area-inset-bottom))',
    maxWidth: 448,
    margin: '0 auto',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    background: 'var(--text)',
    color: 'var(--bg)',
    borderRadius: 'var(--radius)',
    padding: '10px 14px',
    fontSize: '0.85rem',
    fontWeight: 600,
    zIndex: 20,
    boxShadow: '0 4px 16px rgba(0,0,0,0.35)',
  },
  toastBtn: {
    background: 'none',
    border: 'none',
    color: 'var(--bg)',
    fontWeight: 700,
    fontSize: '0.85rem',
    textDecoration: 'underline',
    cursor: 'pointer',
    padding: '6px 4px',
    fontFamily: 'var(--font-body)',
    minHeight: 32,
  },
  headerBtn: {
    background: 'none',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius)',
    color: 'var(--muted)',
    padding: '6px 12px',
    fontSize: '0.8rem',
    cursor: 'pointer',
    fontFamily: 'var(--font-body)',
  },
  content: {
    flex: 1,
    padding: '12px 0',
    overflowY: 'auto',
  },
};
