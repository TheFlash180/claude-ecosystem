import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from './lib/supabase';
import { forgetPersonal } from '@ecosystem/shared';
import {
  discardRejected, flushQueue, queueLength, QUEUE_EVENT, rejectedOps, retryRejected,
} from './lib/eventQueue';
import {
  clearHousehold, loadHousehold, savedHousehold, saveHousehold, type Household,
} from './lib/household';
import { sessionState, storedUserId } from './lib/session';
import { clearCachedReplies, dropStoredSnapshot, snapshotTime } from './lib/snapshot';
import { nightActive, NIGHT_PREF_EVENT, readNightPref } from './lib/night';
import type { Baby } from './types';
import AuthScreen from './components/AuthScreen';
import PreBirthView from './components/PreBirthView';
import PostBirthView from './components/PostBirthView';

/** What to show while there is no household to show. */
type Gate = 'loading' | 'unreachable' | 'auth' | 'no-access';

/** How often a queued event is retried while the phone claims to be online. */
const RETRY_MS = 15_000;

const globalStyles = `
  :root {
    --bg: #121018;
    --surface: #1C1825;
    --border: #2A2535;
    --text: #F0ECF4;
    --muted: #6B6278;
    --accent: #C4A1FF;
    --accent-secondary: #FFB5C8;
    --ok: #7DD4A0;
    --sleep: #7BA8E0;
    --nappy: #E0C97B;
    --weight: #A0D4B4;
    --danger: #E07A7A;
    --overlay: rgba(18, 16, 24, 0.8);
    --radius: 12px;
    --font-display: 'Quicksand', sans-serif;
    --font-body: 'Inter', system-ui, -apple-system, sans-serif;
    color-scheme: dark;
  }

  /* Night mode (lib/night.ts): dim and warm, nothing blue. Only the
     variables change, so every component follows without being touched;
     each category keeps its own hue so feed, sleep and nappy still read
     apart at a glance. */
  :root[data-night] {
    --bg: #0A0605;
    --surface: #140D0A;
    --border: #2A1C15;
    --text: #D9A882;
    --muted: #86664F;
    --accent: #C98A5E;
    --accent-secondary: #C9725F;
    --ok: #A89A5A;
    --sleep: #B0885A;
    --nappy: #A8914F;
    --weight: #9C8A5E;
    --danger: #B5604C;
    --overlay: rgba(10, 6, 5, 0.85);
  }

  *, *::before, *::after { box-sizing: border-box; }

  body {
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font-family: var(--font-body);
    -webkit-font-smoothing: antialiased;
    min-height: 100dvh;
  }

  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after {
      animation-duration: 0.01ms !important;
      transition-duration: 0.01ms !important;
    }
  }
`;

export default function App() {
  // Opens on what this phone last read, before any request: at 3am the buttons
  // are there at once, signal or not. The server's answer replaces it.
  const [household, setHousehold] = useState<Household | null>(() => savedHousehold(storedUserId()));
  const [gate, setGate] = useState<Gate>('loading');
  const [online, setOnline] = useState(navigator.onLine);
  const [pendingSync, setPendingSync] = useState(queueLength());
  const [rejected, setRejected] = useState(() => rejectedOps().length);

  useEffect(() => {
    const onQueueChange = () => {
      setPendingSync(queueLength());
      setRejected(rejectedOps().length);
    };
    window.addEventListener(QUEUE_EVENT, onQueueChange);
    return () => window.removeEventListener(QUEUE_EVENT, onQueueChange);
  }, []);

  // Flush queued offline events on start-up and whenever we come back
  // online. The view follows the queue by itself (QUEUE_EVENT). It used to be
  // remounted here, which closed whatever form was open and lost what had
  // been typed in it.
  //
  // Coming back online is not enough on its own. On a weak signal the phone
  // still reports itself online while requests die, so a feed is queued with
  // `online` never changing — and it used to sit there, visible on this phone
  // and absent from the other, until the app was restarted. While anything is
  // waiting, retry on a timer and whenever the app is brought back to the
  // front. flushQueue guards against overlapping runs.
  // Signed out, there is nothing to send as; signing in starts it.
  const hasPending = pendingSync > 0;
  const signedIn = household !== null;
  useEffect(() => {
    if (!online || !signedIn) return;
    const flush = () => { void flushQueue(); };
    flush();
    if (!hasPending) return;
    const t = setInterval(flush, RETRY_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') flush();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [online, hasPending, signedIn]);

  useEffect(() => {
    const style = document.createElement('style');
    style.textContent = globalStyles;
    document.head.appendChild(style);
    return () => { document.head.removeChild(style); };
  }, []);

  // Night mode: re-checked every minute so "auto" turns on at 19:00 with the
  // app open, and immediately when the setting changes.
  useEffect(() => {
    const root = document.documentElement;
    const meta = document.querySelector('meta[name="theme-color"]');
    const apply = () => {
      const on = nightActive(readNightPref());
      if (on) root.dataset.night = '1';
      else delete root.dataset.night;
      // The status bar is drawn by the phone, outside the page's CSS.
      meta?.setAttribute('content', on ? '#0A0605' : '#121018');
    };
    apply();
    const t = setInterval(apply, 60000);
    window.addEventListener(NIGHT_PREF_EVENT, apply);
    return () => {
      clearInterval(t);
      window.removeEventListener(NIGHT_PREF_EVENT, apply);
    };
  }, []);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Who is signed in, and which baby. Only a clean answer changes the screen:
  // "could not find out" keeps what is there and tries again.
  const confirmed = useRef(false);
  const checking = useRef(false);
  const checkAgain = useRef(false);
  const check = useCallback(async () => {
    if (checking.current) { checkAgain.current = true; return; }
    checking.current = true;
    checkAgain.current = false;
    try {
      const auth = await sessionState();
      if (auth.kind === 'out') {
        confirmed.current = true;
        signedOut();
        return;
      }
      const r = auth.kind === 'in' ? await loadHousehold(auth.session) : { kind: 'failed' as const };
      // Signed out, or in as someone else, while that was being read.
      if (auth.kind === 'in' && storedUserId() !== auth.session.user.id) {
        checkAgain.current = true;
        return;
      }
      if (r.kind === 'ok') {
        confirmed.current = true;
        saveHousehold(r.household);
        setHousehold(r.household);
      } else if (r.kind === 'no-access') {
        confirmed.current = true;
        setHousehold(null);
        setGate('no-access');
      } else {
        confirmed.current = false;
        setGate('unreachable');
      }
    } finally {
      checking.current = false;
      if (checkAgain.current) void check();
    }
  }, []);

  function signedOut() {
    setHousehold(null);
    setGate('auth');
    clearHousehold();
    dropStoredSnapshot(true);
    void clearCachedReplies();
    void forgetPersonal();
  }

  useEffect(() => {
    void check();
    const { data: { subscription } } = supabase().auth.onAuthStateChange((event) => {
      // Not INITIAL_SESSION: it reports "no session" for a token that merely
      // could not be renewed, and check() above tells those apart.
      if (event === 'SIGNED_OUT') {
        if (storedUserId() === null) signedOut();
      } else if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
        // After this callback returns: the library is still inside its own
        // update here, and asking it for the session waits on that.
        setTimeout(() => {
          setGate((g) => (g === 'auth' ? 'loading' : g));
          void check();
          // Straight away: after a failed renewal the library waits up to a
          // minute before the next, and entries have waited through that.
          void flushQueue();
        }, 0);
      }
    });
    const again = () => { if (!confirmed.current && document.visibilityState === 'visible') void check(); };
    const t = setInterval(again, RETRY_MS);
    window.addEventListener('online', again);
    document.addEventListener('visibilitychange', again);
    return () => {
      subscription.unsubscribe();
      clearInterval(t);
      window.removeEventListener('online', again);
      document.removeEventListener('visibilitychange', again);
    };
  }, [check]);

  // The other phone setting the birth date (or renaming the baby) switches
  // this one over too, rather than leaving it on the pregnancy countdown
  // until someone thinks to reload on the one day that matters most.
  const babyId = household?.baby.id;
  useEffect(() => {
    if (!babyId) return;
    const sb = supabase();
    const channel = sb
      .channel(`baby-row-${babyId}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'babies', filter: `id=eq.${babyId}` },
        (payload) => handleBabyUpdate(payload.new as Baby),
      )
      .subscribe();
    return () => { void sb.removeChannel(channel); };
  }, [babyId]);

  function handleBabyUpdate(b: Baby) {
    setHousehold((h) => {
      if (!h) return h;
      const next = { ...h, baby: b };
      saveHousehold(next);
      return next;
    });
  }

  async function handleSignOut() {
    await supabase().auth.signOut();
  }

  if (!household && gate !== 'auth') {
    return (
      <div style={{
        display: 'flex', flexDirection: 'column', gap: 16, alignItems: 'center', justifyContent: 'center',
        minHeight: '100dvh', padding: 24, textAlign: 'center',
      }}>
        <div style={{ color: 'var(--accent)', fontFamily: 'var(--font-display)', fontSize: '1.2rem' }}>
          {gate === 'loading' ? 'Loading...'
            : gate === 'unreachable' ? "Can't reach the server"
              : "This account can't see the baby log"}
        </div>
        {gate === 'unreachable' && (
          <>
            <p style={{ margin: 0, maxWidth: 320, lineHeight: 1.5 }}>
              You're still signed in. This phone needs a connection once before it can open without one.
              It keeps trying by itself.
            </p>
            <button type="button" onClick={() => { setGate('loading'); void check(); }} style={gateBtn}>Try again</button>
          </>
        )}
        {gate === 'no-access' && (
          <>
            <p style={{ margin: 0, maxWidth: 320, lineHeight: 1.5 }}>
              It's signed in, but it isn't one of this household's accounts.
            </p>
            <button type="button" onClick={() => void handleSignOut()} style={gateBtn}>Sign out</button>
          </>
        )}
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100dvh', paddingBottom: 'env(safe-area-inset-bottom)' }}>
      {!online && (
        <div style={{
          background: 'var(--nappy)',
          color: '#121018',
          textAlign: 'center',
          padding: '4px 8px',
          fontSize: '0.75rem',
          fontWeight: 600,
        }}>
          {pendingSync > 0
            ? `Offline — ${pendingSync} event${pendingSync === 1 ? '' : 's'} saved on this phone, syncing when you're back`
            : 'Offline — new events are saved on this phone and sync later'}
        </div>
      )}
      {online && signedIn && pendingSync > 0 && (
        <div style={{
          background: 'var(--sleep)',
          color: '#121018',
          textAlign: 'center',
          padding: '4px 8px',
          fontSize: '0.75rem',
          fontWeight: 600,
        }}>
          {pendingSync} saved event{pendingSync === 1 ? '' : 's'} on this phone, waiting to sync
        </div>
      )}
      {rejected > 0 && (
        <div role="alert" style={{
          background: 'var(--surface)', borderBottom: '1px solid var(--danger)',
          padding: '10px 16px', fontSize: '0.85rem', lineHeight: 1.5,
        }}>
          The server refused {rejected === 1 ? 'a saved change' : `${rejected} saved changes`}: {refusedText()}.
          {' '}Try again, or remove {rejected === 1 ? 'it' : 'them'} and log {rejected === 1 ? 'it' : 'them'} again.
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button
              type="button" style={gateBtn}
              onClick={() => { retryRejected(); void flushQueue(); }}
            >Try again</button>
            <button
              type="button" style={gateBtn}
              onClick={() => { if (window.confirm('Remove from this phone for good?')) discardRejected(); }}
            >Remove</button>
          </div>
        </div>
      )}
      {!household && <AuthScreen waiting={pendingSync} />}
      {household && !household.baby.birth_date && (
        <PreBirthView
          baby={household.baby}
          displayName={household.profile.display_name}
          onBabyUpdate={handleBabyUpdate}
          onSignOut={handleSignOut}
        />
      )}
      {household?.baby.birth_date && (
        <PostBirthView
          key={household.baby.id}
          baby={household.baby}
          displayName={household.profile.display_name}
          userId={household.userId}
          onBabyUpdate={handleBabyUpdate}
          onSignOut={handleSignOut}
        />
      )}
    </div>
  );
}

const TABLE_NAMES: Record<string, string> = {
  feed_events: 'feed', sleep_events: 'sleep', nappy_events: 'nappy', weight_events: 'weight',
};

/** "feed 14:05, nappy 15:10": enough to know which ones to log again. */
function refusedText(): string {
  return rejectedOps().map((op) => {
    const when = op.payload.started_at ?? op.payload.logged_at ?? op.payload.created_at ?? op.queuedAt;
    const at = Date.parse(String(when));
    return `${TABLE_NAMES[op.table] ?? 'entry'}${Number.isNaN(at) ? '' : ` ${snapshotTime(at, Date.now())}`}`;
  }).join(', ');
}

const gateBtn: React.CSSProperties = {
  background: 'none', border: '1px solid var(--border)', borderRadius: 'var(--radius)',
  color: 'var(--accent)', padding: '10px 16px', fontSize: '0.9rem', cursor: 'pointer',
  fontFamily: 'var(--font-body)', minHeight: 44,
};
