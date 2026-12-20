import React from 'react';
import { colourLabel } from '../lib/pooColour';
import type { TimelineEvent, UserProfile } from '../types';
import type { DayGroup } from '../lib/days';
import { durationText } from '../lib/days';
import { eventTime } from '../lib/eventEdit';
import { clockTime, shortDate } from '../lib/eventTime';
import { elapsedText } from '../lib/feedSummary';

interface Props {
  groups: DayGroup[];
  profiles: UserProfile[];
  hasMore: boolean;
  now: number;
  onLoadMore: () => void;
  onSelect: (event: TimelineEvent) => void;
}

function getInitial(userId: string, profiles: UserProfile[]): string {
  const p = profiles.find((x) => x.id === userId);
  return p ? p.display_name.charAt(0).toUpperCase() : '?';
}

function renderEvent(event: TimelineEvent) {
  switch (event.type) {
    case 'feed': {
      const d = event.data;
      const typeLabel: Record<string, string> = {
        breast_left: 'Left breast',
        breast_right: 'Right breast',
        bottle: 'Bottle',
        solid: 'Solid food',
      };
      let detail = typeLabel[d.feed_type] ?? d.feed_type;
      if (d.duration_minutes) detail += ` · ${d.duration_minutes} min`;
      if (d.amount_ml) detail += ` · ${d.amount_ml} ml`;
      return { emoji: '\u{1F37C}', label: 'Feed', detail, color: 'var(--accent-secondary)' };
    }
    case 'sleep': {
      const d = event.data;
      let detail: string;
      if (d.ended_at) {
        const mins = Math.max(0, Math.floor((Date.parse(d.ended_at) - Date.parse(d.started_at)) / 60000));
        detail = `${durationText(mins)} · woke ${clockTime(d.ended_at)}`;
      } else {
        detail = 'Sleeping now…';
      }
      return { emoji: '\u{1F634}', label: 'Sleep', detail, color: 'var(--sleep)' };
    }
    case 'nappy': {
      const d = event.data;
      const typeLabel: Record<string, string> = { wet: 'Wet', dirty: 'Dirty', both: 'Wet & dirty' };
      const colour = d.nappy_type !== 'wet' ? colourLabel(d.colour) : null;
      const detail = (typeLabel[d.nappy_type] ?? d.nappy_type) + (colour ? ` · ${colour.toLowerCase()}` : '');
      return { emoji: '\u{1F9F7}', label: 'Nappy', detail, color: 'var(--nappy)' };
    }
    case 'weight': {
      const d = event.data;
      const kg = (d.weight_g / 1000).toFixed(2);
      return { emoji: '⚖️', label: 'Weight', detail: `${kg} kg · measured ${shortDate(d.measured_at)}`, color: 'var(--weight)' };
    }
  }
}

export default function Timeline({ groups, profiles, hasMore, now, onLoadMore, onSelect }: Props) {
  if (groups.length === 0) {
    return (
      <div style={{ textAlign: 'center', color: 'var(--muted)', padding: '32px 0' }}>
        No events yet. Use the buttons below to start logging!
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={styles.hint}>Tap an entry to change or delete it.</div>
      {groups.map((g) => (
        <section key={g.key} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={styles.dayHead}>
            <span style={styles.dayLabel}>{g.label}</span>
            {g.summary && <span style={styles.daySummary}>{g.summary}</span>}
          </div>
          {g.events.map((event) => {
            const r = renderEvent(event);
            const at = eventTime(event);
            // Weights are dated, not timed: the clock would only say when
            // someone typed it in.
            const time = event.type === 'weight'
              ? ''
              : `${clockTime(at)}${now - Date.parse(at) < 12 * 3600000 ? ` · ${elapsedText(Math.max(0, now - Date.parse(at)))}` : ''}`;
            return (
              <button
                type="button"
                key={`${event.type}-${event.data.id}`}
                onClick={() => onSelect(event)}
                style={{ ...styles.row, borderLeft: `3px solid ${r.color}` }}
              >
                <span style={{ fontSize: 20, flexShrink: 0 }}>{r.emoji}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: '0.85rem', fontWeight: 600 }}>{r.label}</div>
                  <div style={styles.detail}>{r.detail}</div>
                  {event.data.notes && <div style={styles.note}>{event.data.notes}</div>}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2, flexShrink: 0 }}>
                  {time && <span style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>{time}</span>}
                  <span style={{ ...styles.initial, background: r.color }}>
                    {getInitial(event.data.logged_by, profiles)}
                  </span>
                </div>
              </button>
            );
          })}
        </section>
      ))}
      {hasMore && (
        <button onClick={onLoadMore} style={styles.more}>
          Load more
        </button>
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  hint: { fontSize: '0.72rem', color: 'var(--muted)', textAlign: 'center' },
  dayHead: {
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
    padding: '8px 2px 0',
  },
  dayLabel: {
    fontFamily: 'var(--font-display)',
    fontWeight: 700,
    fontSize: '0.9rem',
    color: 'var(--text)',
  },
  daySummary: { fontSize: '0.72rem', color: 'var(--muted)' },
  row: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    background: 'var(--surface)',
    borderRadius: 'var(--radius)',
    padding: '10px 12px',
    border: 'none',
    width: '100%',
    textAlign: 'left',
    color: 'var(--text)',
    cursor: 'pointer',
    fontFamily: 'var(--font-body)',
  },
  detail: { fontSize: '0.78rem', color: 'var(--muted)' },
  note: {
    fontSize: '0.75rem',
    color: 'var(--text)',
    opacity: 0.8,
    marginTop: 2,
    fontStyle: 'italic',
    overflowWrap: 'anywhere',
  },
  initial: {
    width: 22,
    height: 22,
    borderRadius: '50%',
    color: '#121018',
    fontSize: '0.65rem',
    fontWeight: 700,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  more: {
    background: 'none',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius)',
    color: 'var(--muted)',
    padding: '10px',
    cursor: 'pointer',
    fontFamily: 'var(--font-body)',
    fontSize: '0.85rem',
    marginTop: 4,
  },
};
