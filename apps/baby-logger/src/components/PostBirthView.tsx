import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { mergePending, QUEUE_EVENT, restoreEvent, saveDelete } from '../lib/eventQueue';
import type {
  Baby, UserProfile, FeedEvent, SleepEvent, NappyEvent, WeightEvent, TimelineEvent, EventTable, Logged,
} from '../types';
import QuickLog from './QuickLog';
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

/** How long "Feed logged · Undo" stays up. Long enough to notice a mis-tap
 *  with a baby in the other arm, short enough not to sit over the buttons. */
const TOAST_MS = 7000;

interface Toast {
  text: string;
  undo?: () => Promise<void>;
}

export default function PostBirthView({ baby, displayName, userId, onBabyUpdate, onSignOut }: Props) {
  const [feeds, setFeeds] = useState<FeedEvent[]>([]);
  const [sleeps, setSleeps] = useState<SleepEvent[]>([]);
  const [nappies, setNappies] = useState<NappyEvent[]>([]);
  const [weights, setWeights] = useState<WeightEvent[]>([]);
  const [profiles, setProfiles] = useState<UserProfile[]>([]);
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
  const [now, setNow] = useState(() => Date.now());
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

  // Anything still sitting in the offline queue is merged in on top of what
  // the server returned, so a feed or sleep logged in a dead spot is on screen
  // the moment it is tapped rather than only after the next sync.
  const loadData = useCallback(async () => {
    const sb = supabase();
    const [f, s, n, w, p] = await Promise.all([
      sb.from('feed_events').select('*').eq('baby_id', baby.id).order('started_at', { ascending: false }).limit(PAGE_SIZE * timelinePage),
      sb.from('sleep_events').select('*').eq('baby_id', baby.id).order('started_at', { ascending: false }).limit(PAGE_SIZE * timelinePage),
      sb.from('nappy_events').select('*').eq('baby_id', baby.id).order('logged_at', { ascending: false }).limit(PAGE_SIZE * timelinePage),
      sb.from('weight_events').select('*').eq('baby_id', baby.id).order('measured_at', { ascending: false }).limit(PAGE_SIZE * timelinePage),
      sb.from('profiles').select('*'),
    ]);
    // Falling back to `prev` rather than `[]` when the query fails: offline it
    // returns null, and emptying the list would blank out the whole history
    // just when there is no way to fetch it again. Re-merging over the previous
    // merged list is safe — rows are keyed by id, so nothing doubles up.
    setFeeds(prev => mergePending<FeedEvent>(f.data ?? prev, 'feed_events'));
    setSleeps(prev => mergePending<SleepEvent>(s.data ?? prev, 'sleep_events'));
    setNappies(prev => mergePending<NappyEvent>(n.data ?? prev, 'nappy_events'));
    setWeights(prev => mergePending<WeightEvent>(w.data ?? prev, 'weight_events'));
    if (p.data) setProfiles(p.data);
  }, [baby.id, timelinePage]);

  useEffect(() => { loadData(); }, [loadData]);

  // Live sync between the two phones. A feed logged on one appears on the
  // other within a second or two, instead of waiting for someone to reload —
  // at 3am "did you already feed her?" should never need asking.
  //
  // Realtime's socket does not survive a phone locking its screen for long,
  // and nothing re-sends what happened while it was down. So coming back to
  // the app reloads as well; the socket is the fast path, the visibility
  // reload is what makes it correct. RLS applies to Realtime exactly as to
  // queries, so only a signed-in household member receives anything.
  const loadRef = useRef(loadData);
  loadRef.current = loadData;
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
      clearTimeout(timer);
      timer = setTimeout(() => { void loadData(); }, 250);
    };
    window.addEventListener(QUEUE_EVENT, onQueueChange);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(QUEUE_EVENT, onQueueChange);
    };
  }, [loadData]);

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
    if (logged) {
      setToast({
        text: logged.label,
        undo: async () => {
          const r = await saveDelete(logged.table, logged.id);
          setToast({ text: r === 'error' ? "Couldn't undo — tap the entry to delete it." : 'Removed' });
          loadData();
        },
      });
    }
  }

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
        <div style={{ ...styles.toast, ...(timer ? { bottom: 'calc(152px + env(safe-area-inset-bottom))' } : {}) }} role="status">
          <span>{toast.text}</span>
          {toast.undo && (
            <button type="button" onClick={() => void runUndo()} style={styles.toastBtn}>Undo</button>
          )}
        </div>
      )}

      <QuickLog
        activeSleep={!!activeSleep}
        onTap={handleQuickTap}
        above={timer && modal !== 'timer' ? <TimerBar timer={timer} onOpen={() => setModal('timer')} /> : null}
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
  toast: {
    // Fixed just above the quick-log bar, whatever the scroll position.
    position: 'fixed',
    left: 16,
    right: 16,
    bottom: 'calc(96px + env(safe-area-inset-bottom))',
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
