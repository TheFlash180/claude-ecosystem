import React, { useState } from 'react';
import { newId, saveEvent } from '../lib/eventQueue';
import { resolveWhen, timeProblem, type When } from '../lib/eventTime';
import type { Logged } from '../types';
import WhenPicker from './WhenPicker';
import ColourPicker from './ColourPicker';
import type { PooColour } from '../lib/pooColour';

interface Props {
  babyId: string;
  userId: string;
  onDone: (logged?: Logged) => void;
}

const types = [
  { value: 'wet', label: 'Wet', emoji: '💧' },
  { value: 'dirty', label: 'Dirty', emoji: '💩' },
  { value: 'both', label: 'Both', emoji: '💧💩' },
] as const;

export default function NappyForm({ babyId, userId, onDone }: Props) {
  const [when, setWhen] = useState<When>({ kind: 'now' });
  const [colour, setColour] = useState<PooColour | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function handleTap(nappyType: string) {
    setError('');
    const loggedAt = resolveWhen(when);
    const problem = timeProblem(loggedAt);
    if (problem || !loggedAt) { setError(problem ?? 'Choose a time.'); return; }
    setSaving(true);
    const id = newId();
    const result = await saveEvent('nappy_events', {
      id,
      baby_id: babyId,
      logged_by: userId,
      nappy_type: nappyType,
      logged_at: loggedAt,
      // A wet nappy has no poo to describe; the column refuses one.
      ...(colour && nappyType !== 'wet' ? { colour } : {}),
    });
    setSaving(false);
    if (result === 'error') {
      setError("Couldn't save — check your connection and try again.");
      return;
    }
    onDone({ table: 'nappy_events', id, label: 'Nappy logged' });
  }

  return (
    <div style={styles.overlay} onClick={() => onDone()}>
      <div style={styles.sheet} onClick={(e) => e.stopPropagation()}>
        <h3 style={styles.title}>Log Nappy</h3>
        <WhenPicker value={when} onChange={setWhen} color="var(--nappy)" />
        <div style={styles.colourHead}>Poo colour, if you want to note it, then tap Dirty or Both</div>
        <div style={{ marginBottom: 12 }}>
          <ColourPicker value={colour} onChange={setColour} disabled={saving} />
        </div>
        <div style={styles.grid}>
          {types.map((t) => (
            <button
              key={t.value}
              onClick={() => handleTap(t.value)}
              disabled={saving}
              style={styles.btn}
            >
              <span style={{ fontSize: 28 }}>{t.emoji}</span>
              <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>{t.label}</span>
            </button>
          ))}
        </div>
        {error && <div style={styles.error}>{error}</div>}
        <button onClick={() => onDone()} style={styles.cancel}>Cancel</button>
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
    color: 'var(--nappy)',
    fontSize: '1.1rem',
    margin: '0 0 16px',
    fontWeight: 700,
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(3, 1fr)',
    gap: 10,
    marginBottom: 14,
  },
  colourHead: {
    fontSize: '0.72rem',
    color: 'var(--muted)',
    margin: '0 0 6px',
    fontFamily: 'var(--font-body)',
  },
  error: {
    color: 'var(--danger)',
    marginTop: 8,
    fontSize: '0.82rem',
    marginBottom: 8,
    fontFamily: 'var(--font-body)',
  },
  btn: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 6,
    background: 'var(--bg)',
    border: '1px solid var(--nappy)',
    borderRadius: 'var(--radius)',
    padding: '16px 8px',
    color: 'var(--nappy)',
    cursor: 'pointer',
    fontFamily: 'var(--font-display)',
    minHeight: 56,
  },
  cancel: {
    background: 'none',
    border: 'none',
    color: 'var(--muted)',
    cursor: 'pointer',
    fontSize: '0.85rem',
    fontFamily: 'var(--font-body)',
  },
};
