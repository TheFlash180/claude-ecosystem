import React from 'react';
import { QUICK_LABEL, type QuickType } from '../lib/quickFeed';

interface Props {
  main: QuickType | null;
  others: QuickType[];
  /** Just logged one: the buttons rest while Undo is up, so a second tap in
   *  the dark cannot log the other side as well. */
  resting: boolean;
  onFed: (type: QuickType) => void;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** One tap logs a feed at this minute. No form, nothing to type; the entry
 *  can be corrected later like any other. */
export default function QuickFeed({ main, others, resting, onFed }: Props) {
  return (
    <div style={styles.row} role="group" aria-label="Log a feed now">
      {main && (
        <button
          type="button" disabled={resting} onClick={() => onFed(main)}
          style={{ ...styles.btn, ...styles.main, opacity: resting ? 0.45 : 1 }}
        >
          Fed now · {QUICK_LABEL[main]}
        </button>
      )}
      {others.map((t) => (
        <button
          key={t} type="button" disabled={resting} onClick={() => onFed(t)}
          aria-label={`Fed now · ${QUICK_LABEL[t]}`}
          style={{ ...styles.btn, opacity: resting ? 0.45 : 1 }}
        >
          {main ? capital(QUICK_LABEL[t].replace(' side', '')) : `Fed · ${QUICK_LABEL[t].replace(' side', '')}`}
        </button>
      ))}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  row: { display: 'flex', gap: 8, marginBottom: 8 },
  btn: {
    flex: '1 1 0', minHeight: 56, padding: '8px 6px', cursor: 'pointer',
    background: 'var(--surface)', color: 'var(--accent-secondary)',
    border: '1px solid var(--accent-secondary)', borderRadius: 'var(--radius)',
    fontFamily: 'var(--font-display)', fontSize: '0.95rem', fontWeight: 600,
  },
  main: { flex: '3 1 0', background: 'var(--accent-secondary)', color: '#121018', fontSize: '1.05rem' },
};
