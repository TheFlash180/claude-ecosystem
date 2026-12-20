import React, { useEffect, useState } from 'react';
import { newId, saveEvent, saveUpdate } from '../lib/eventQueue';
import { sleepProblem } from '../lib/eventEdit';
import { resolveWhen, timeProblem, type When } from '../lib/eventTime';
import type { Logged, SleepEvent } from '../types';
import WhenPicker from './WhenPicker';

interface Props {
  babyId: string;
  userId: string;
  activeSleep: SleepEvent | null;
  onToggle: (logged?: Logged) => void;
}

export default function SleepToggle({ babyId, userId, activeSleep, onToggle }: Props) {
  const [elapsed, setElapsed] = useState('');
  const [when, setWhen] = useState<When>({ kind: 'now' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!activeSleep) { setElapsed(''); return; }
    function tick() {
      const start = new Date(activeSleep!.started_at).getTime();
      const diff = Date.now() - start;
      const h = Math.floor(diff / 3600000);
      const m = Math.floor((diff % 3600000) / 60000);
      const s = Math.floor((diff % 60000) / 1000);
      setElapsed(h > 0 ? `${h}h ${m}m` : `${m}m ${s}s`);
    }
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [activeSleep]);

  async function handleToggle() {
    setError('');
    const at = resolveWhen(when);
    const problem = timeProblem(at)
      ?? (activeSleep && at ? sleepProblem(activeSleep.started_at, at) : null);
    if (problem || !at) { setError(problem ?? 'Choose a time.'); return; }
    setSaving(true);
    const id = activeSleep ? activeSleep.id : newId();
    const result = activeSleep
      ? await saveUpdate('sleep_events', activeSleep.id, { ended_at: at })
      : await saveEvent('sleep_events', {
          id,
          baby_id: babyId,
          logged_by: userId,
          started_at: at,
        });
    setSaving(false);
    if (result === 'error') {
      setError("Couldn't save — check your connection and try again.");
      return;
    }
    // Stopping is an edit, not a new row, so there is nothing to undo by
    // deleting; a wrong wake-up time is corrected by tapping the sleep.
    onToggle(activeSleep ? undefined : { table: 'sleep_events', id, label: 'Sleep started' });
  }

  return (
    <div style={styles.overlay} onClick={() => onToggle()}>
      <div style={styles.sheet} onClick={(e) => e.stopPropagation()}>
        <h3 style={styles.title}>
          {activeSleep ? 'Currently sleeping' : 'Start sleep'}
        </h3>

        {activeSleep && elapsed && (
          <div style={styles.elapsed}>{elapsed}</div>
        )}

        <WhenPicker
          value={when}
          onChange={setWhen}
          color="var(--sleep)"
          label={activeSleep ? 'Woke up' : 'Fell asleep'}
        />

        <button onClick={handleToggle} disabled={saving} style={{
          ...styles.btn,
          background: activeSleep ? 'var(--sleep)' : 'var(--surface)',
          color: activeSleep ? '#121018' : 'var(--sleep)',
          border: activeSleep ? 'none' : '1px solid var(--sleep)',
        }}>
          {saving ? '...' : activeSleep ? 'Stop sleep' : 'Start sleep'}
        </button>

        {error && <div style={styles.error}>{error}</div>}
        <button onClick={() => onToggle()} style={styles.cancel}>Close</button>
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  overlay: {
    position: 'fixed',
    inset: 0,
    background: 'var(--overlay)',
    display: 'flex',
    alignItems: 'flex-end',
    justifyContent: 'center',
    zIndex: 50,
  },
  sheet: {
    background: 'var(--surface)',
    borderRadius: '16px 16px 0 0',
    padding: '24px 20px',
    width: '100%',
    maxWidth: 480,
    textAlign: 'center',
    paddingBottom: 'max(24px, env(safe-area-inset-bottom))',
  },
  title: {
    fontFamily: 'var(--font-display)',
    color: 'var(--sleep)',
    fontSize: '1.1rem',
    margin: '0 0 12px',
    fontWeight: 700,
  },
  elapsed: {
    fontFamily: 'var(--font-display)',
    fontSize: '2rem',
    fontWeight: 700,
    color: 'var(--sleep)',
    marginBottom: 16,
  },
  error: {
    color: '#e07a7a',
    fontSize: '0.82rem',
    marginBottom: 8,
    fontFamily: 'var(--font-body)',
  },
  btn: {
    width: '100%',
    borderRadius: 'var(--radius)',
    padding: '14px',
    fontSize: '1rem',
    fontWeight: 600,
    cursor: 'pointer',
    fontFamily: 'var(--font-display)',
    marginBottom: 8,
  },
  cancel: {
    background: 'none',
    border: 'none',
    color: 'var(--muted)',
    cursor: 'pointer',
    fontSize: '0.85rem',
    fontFamily: 'var(--font-body)',
    marginTop: 4,
  },
};
