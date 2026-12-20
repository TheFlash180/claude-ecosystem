import React from 'react';
import { toLocalInput, type When } from '../lib/eventTime';

// "When did it happen?" on every log form. Logging is often done after the
// fact (the feed ended, then the phone came out), so Now is the default and
// a few taps cover the usual delays; Earlier opens a full date and time.

interface Props {
  value: When;
  onChange: (w: When) => void;
  color: string;
  /** Words before the chips, e.g. "Fell asleep". */
  label?: string;
}

const AGO = [5, 15, 30, 60];

export default function WhenPicker({ value, onChange, color, label = 'When' }: Props) {
  const chip = (active: boolean): React.CSSProperties => ({
    ...styles.chip,
    ...(active ? { borderColor: color, color } : {}),
  });

  return (
    <div style={styles.wrap}>
      <div style={styles.label}>{label}</div>
      <div style={styles.row}>
        <button type="button" onClick={() => onChange({ kind: 'now' })} style={chip(value.kind === 'now')}>
          Now
        </button>
        {AGO.map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => onChange({ kind: 'ago', minutes: m })}
            style={chip(value.kind === 'ago' && value.minutes === m)}
          >
            {m === 60 ? '1h ago' : `${m}m ago`}
          </button>
        ))}
        <button
          type="button"
          onClick={() => onChange({ kind: 'at', local: value.kind === 'at' ? value.local : toLocalInput(new Date()) })}
          style={chip(value.kind === 'at')}
        >
          Earlier…
        </button>
      </div>
      {value.kind === 'at' && (
        <input
          type="datetime-local"
          value={value.local}
          max={toLocalInput(new Date())}
          onChange={(e) => onChange({ kind: 'at', local: e.target.value })}
          style={styles.input}
        />
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  wrap: { marginBottom: 12, textAlign: 'left' },
  label: { fontSize: '0.75rem', color: 'var(--muted)', marginBottom: 6 },
  row: { display: 'flex', flexWrap: 'wrap', gap: 6 },
  chip: {
    background: 'var(--bg)',
    border: '1px solid var(--border)',
    borderRadius: 999,
    padding: '7px 11px',
    color: 'var(--muted)',
    fontSize: '0.8rem',
    cursor: 'pointer',
    fontFamily: 'var(--font-body)',
    minHeight: 34,
  },
  input: {
    width: '100%',
    marginTop: 8,
    background: 'var(--bg)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius)',
    padding: '10px 14px',
    color: 'var(--text)',
    fontSize: 16, // iOS zooms into anything smaller
    fontFamily: 'var(--font-body)',
    outline: 'none',
  },
};
