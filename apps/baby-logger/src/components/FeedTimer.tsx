import React, { useEffect, useState } from 'react';
import { newId, saveEvent } from '../lib/eventQueue';
import {
  clockText, currentSide, isRunning, pauseTimer, resumeTimer, saveTimer, startTimer, switchSide,
  timerToFeed, totals, type Side, type TimerState,
} from '../lib/feedTimer';
import type { Logged } from '../types';

// The breastfeed timer sheet. Closing it keeps the timer going (the bar
// above the quick-log buttons shows it); only Done or Discard ends it.

interface Props {
  babyId: string;
  userId: string;
  timer: TimerState | null;
  /** Side to offer first when starting: the other side from last time. */
  suggestedSide: Side;
  onClose: () => void;
  onSaved: (logged: Logged) => void;
}

/** Re-render every second while something is ticking. */
export function useTick(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

export default function FeedTimer({ babyId, userId, timer, suggestedSide, onClose, onSaved }: Props) {
  const now = useTick(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [armDiscard, setArmDiscard] = useState(false);

  useEffect(() => {
    if (!armDiscard) return;
    const t = setTimeout(() => setArmDiscard(false), 4000);
    return () => clearTimeout(t);
  }, [armDiscard]);

  function update(next: TimerState | null) {
    setError('');
    saveTimer(next);
  }

  async function handleDone() {
    if (!timer) return;
    const stoppedAt = Date.now();
    const result = timerToFeed(timer, stoppedAt);
    if (!result.ok) { setError(result.error); return; }
    // Stop the clock first, so the minutes saved are the minutes shown.
    saveTimer(pauseTimer(timer, stoppedAt));
    setSaving(true);
    const saved = await saveEvent('feed_events', {
      ...result.row,
      baby_id: babyId,
      logged_by: userId,
      amount_ml: null,
    });
    setSaving(false);
    if (saved === 'error') {
      setError("Couldn't save — check your connection and try again. The timer is kept.");
      return;
    }
    saveTimer(null);
    onSaved({ table: 'feed_events', id: result.row.id, label: 'Feed saved' });
  }

  if (!timer) {
    return (
      <div style={styles.overlay} onClick={onClose}>
        <div style={styles.sheet} onClick={(e) => e.stopPropagation()}>
          <h3 style={styles.title}>Feed timer</h3>
          <p style={styles.lead}>Start when she latches. It keeps running if you lock the phone or close the app.</p>
          <div style={styles.grid2}>
            {(['left', 'right'] as Side[]).map((side) => (
              <button
                key={side}
                type="button"
                onClick={() => update(startTimer(newId(), side, Date.now()))}
                style={{ ...styles.startBtn, ...(side === suggestedSide ? styles.startSuggested : {}) }}
              >
                Start {side}
                {side === suggestedSide && <span style={styles.suggest}>her turn</span>}
              </button>
            ))}
          </div>
          <button type="button" onClick={onClose} style={styles.link}>Cancel</button>
        </div>
      </div>
    );
  }

  const running = isRunning(timer);
  const side = currentSide(timer);
  const tot = totals(timer, now);
  const other = side === 'left' ? 'right' : 'left';

  return (
    <div style={styles.overlay} onClick={onClose}>
      <div style={styles.sheet} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Feed timer">
        <h3 style={styles.title}>{running ? 'Feeding' : 'Paused'}</h3>
        <div style={styles.big} aria-live="off">{clockText(tot.total)}</div>
        <div style={styles.sides}>
          {(['left', 'right'] as Side[]).map((s) => (
            <div key={s} style={{ ...styles.sideBox, ...(s === side && running ? styles.sideActive : {}) }}>
              <div style={styles.sideName}>{s === 'left' ? 'Left' : 'Right'}{s === side && running ? ' · now' : ''}</div>
              <div style={styles.sideTime}>{clockText(tot[s])}</div>
            </div>
          ))}
        </div>

        <div style={styles.grid2}>
          <button type="button" onClick={() => update(switchSide(timer, Date.now()))} style={styles.secondary}>
            Switch to {other}
          </button>
          <button
            type="button"
            onClick={() => update(running ? pauseTimer(timer, Date.now()) : resumeTimer(timer, Date.now()))}
            style={styles.secondary}
          >
            {running ? 'Pause' : 'Resume'}
          </button>
        </div>

        {error && <div style={styles.error}>{error}</div>}

        <button type="button" onClick={() => void handleDone()} disabled={saving} style={styles.done}>
          {saving ? '...' : 'Done — save feed'}
        </button>
        <div style={styles.footer}>
          <button type="button" onClick={onClose} style={styles.link}>Hide (keeps timing)</button>
          <button
            type="button"
            onClick={() => (armDiscard ? update(null) : setArmDiscard(true))}
            style={{ ...styles.link, color: 'var(--danger)', fontWeight: armDiscard ? 700 : 400 }}
          >
            {armDiscard ? 'Tap again to discard' : 'Discard'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** The strip above the quick-log buttons while a timer exists. */
export function TimerBar({ timer, onOpen }: { timer: TimerState; onOpen: () => void }) {
  const now = useTick(true);
  const running = isRunning(timer);
  const side = currentSide(timer);
  return (
    <button type="button" onClick={onOpen} style={styles.bar}>
      <span>🍼 {running ? `Feeding · ${side === 'left' ? 'left' : 'right'}` : 'Feed timer paused'}</span>
      <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 700 }}>{clockText(totals(timer, now).total)}</span>
    </button>
  );
}

const styles: Record<string, React.CSSProperties> = {
  overlay: {
    position: 'fixed', inset: 0, background: 'var(--overlay)',
    display: 'flex', alignItems: 'flex-end', justifyContent: 'center', zIndex: 50,
  },
  sheet: {
    background: 'var(--surface)', borderRadius: '16px 16px 0 0', padding: '24px 20px',
    width: '100%', maxWidth: 480, textAlign: 'center',
    paddingBottom: 'max(24px, env(safe-area-inset-bottom))',
  },
  title: {
    fontFamily: 'var(--font-display)', color: 'var(--accent-secondary)',
    fontSize: '1.1rem', margin: '0 0 8px', fontWeight: 700,
  },
  lead: { fontSize: '0.85rem', color: 'var(--muted)', margin: '0 0 16px' },
  big: {
    fontFamily: 'var(--font-display)', fontSize: '3rem', fontWeight: 700,
    color: 'var(--accent-secondary)', fontVariantNumeric: 'tabular-nums', marginBottom: 12,
  },
  sides: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12 },
  sideBox: {
    background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: '8px',
  },
  sideActive: { borderColor: 'var(--accent-secondary)' },
  sideName: { fontSize: '0.75rem', color: 'var(--muted)' },
  sideTime: { fontSize: '1.1rem', fontWeight: 600, fontVariantNumeric: 'tabular-nums' },
  grid2: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12 },
  startBtn: {
    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4,
    background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 'var(--radius)',
    padding: '18px 8px', color: 'var(--text)', fontSize: '1rem', fontWeight: 600,
    cursor: 'pointer', fontFamily: 'var(--font-display)', minHeight: 64,
  },
  startSuggested: { borderColor: 'var(--accent-secondary)', color: 'var(--accent-secondary)' },
  suggest: { fontSize: '0.7rem', fontWeight: 400, color: 'var(--muted)' },
  secondary: {
    background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 'var(--radius)',
    padding: '14px 8px', color: 'var(--text)', fontSize: '0.9rem', cursor: 'pointer',
    fontFamily: 'var(--font-body)', minHeight: 48,
  },
  done: {
    width: '100%', background: 'var(--accent-secondary)', color: '#121018', border: 'none',
    borderRadius: 'var(--radius)', padding: '14px', fontSize: '1rem', fontWeight: 700,
    cursor: 'pointer', fontFamily: 'var(--font-display)', minHeight: 52,
  },
  footer: { display: 'flex', justifyContent: 'space-between', marginTop: 12 },
  link: {
    background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer',
    fontSize: '0.85rem', fontFamily: 'var(--font-body)', padding: '8px 4px', minHeight: 36,
  },
  error: { color: 'var(--danger)', fontSize: '0.82rem', marginBottom: 8 },
  bar: {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%',
    background: 'var(--accent-secondary)', color: '#121018', border: 'none',
    borderRadius: 'var(--radius)', padding: '10px 14px', fontSize: '0.9rem', fontWeight: 600,
    cursor: 'pointer', fontFamily: 'var(--font-body)', marginBottom: 8, minHeight: 44,
  },
};
