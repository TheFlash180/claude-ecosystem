import React from 'react';
import { COLOURS, type PooColour } from '../lib/pooColour';

// Optional poo colour. Tap a swatch to choose it, tap it again to clear.
// Six small round swatches with a word under each: at 3am the word matters
// as much as the hue (night mode dims the screen, not the swatch).

interface Props {
  value: PooColour | null;
  onChange: (c: PooColour | null) => void;
  disabled?: boolean;
}

export default function ColourPicker({ value, onChange, disabled }: Props) {
  return (
    <div role="radiogroup" aria-label="Poo colour" style={styles.row}>
      {COLOURS.map((c) => {
        const on = value === c.value;
        return (
          <button
            key={c.value}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            onClick={() => onChange(on ? null : c.value)}
            style={{ ...styles.item, ...(on ? styles.itemOn : {}) }}
          >
            <span style={{ ...styles.swatch, background: c.swatch }} />
            <span style={styles.label}>{c.label}</span>
          </button>
        );
      })}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  row: { display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 4 },
  item: {
    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4,
    background: 'none', border: '1px solid transparent', borderRadius: 10,
    padding: '6px 0', cursor: 'pointer', color: 'var(--muted)', minHeight: 48,
  },
  itemOn: { borderColor: 'var(--nappy)', color: 'var(--text)' },
  swatch: { width: 22, height: 22, borderRadius: '50%', border: '1px solid var(--border)' },
  label: { fontSize: '0.62rem', lineHeight: 1.1, fontFamily: 'var(--font-body)', textAlign: 'center' },
};
