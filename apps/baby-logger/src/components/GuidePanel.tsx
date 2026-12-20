import React from 'react';
import type { NextFeed, OnTrack, WeightCheck } from '../lib/guidance';
import { pctText } from '../lib/guidance';
import { durationText } from '../lib/days';
import { clockTime } from '../lib/eventTime';
import { elapsedText } from '../lib/feedSummary';
import { centileText, type GrowthCheck } from '../lib/growth';
import { colourLabel, type PooNote } from '../lib/pooColour';
import { inDaysText, type DatedVisit } from '../lib/vaccines';

// The compact "how is she doing?" card on the main screen. Quiet when all is
// well (ticks), plain when something is short, and always one tap from the
// full guide and the red-flag list.

interface Props {
  track: OnTrack | null;
  next: NextFeed | null;
  weight: WeightCheck | null;
  /** Null until the WHO tables have loaded, or with nothing to plot. */
  growth: GrowthCheck | null;
  poo: PooNote | null;
  /** The next clinic visit, only when it is close (VISIT_SOON_DAYS). */
  visit: DatedVisit | null;
  now: number;
  onOpenGuide: () => void;
}

const MARK: Record<string, string> = { ok: '✓', low: '!', info: '·' };

export default function GuidePanel({ track, next, weight, growth, poo, visit, now, onOpenGuide }: Props) {
  const lows = track?.lines.filter((l) => l.status === 'low') ?? [];
  return (
    <section style={styles.card} aria-label="On track">
      {next && <NextFeedLine next={next} now={now} />}

      {track && (
        <>
          <div style={styles.head}>
            <span>Last 24 hours · day {track.day} of life</span>
          </div>
          {track.lines.map((l) => (
            <div key={l.key} style={styles.line}>
              <span style={{ ...styles.mark, ...(l.status === 'ok' ? styles.ok : l.status === 'low' ? styles.low : {}) }}>
                {MARK[l.status]}
              </span>
              <span style={{ flex: 1 }}>{l.label}</span>
              <span style={styles.count}>{l.count}</span>
              {l.usual && <span style={styles.usual}>usual {l.usual}</span>}
            </div>
          ))}
          {!track.fullDay && (
            <div style={styles.note}>
              Checked against what's usual once a full day has been logged.
            </div>
          )}
          {lows.length > 0 && (
            <div style={styles.warn}>
              Fewer {lows.map((l) => l.label.toLowerCase()).join(' and ')} than usual for day {track.day} of life.
              If that's right (not just unlogged), mention it to your midwife or clinic today.
            </div>
          )}
        </>
      )}

      {weight && weight.latestG !== null && weight.pct !== null && (
        <div style={styles.line}>
          <span style={{ ...styles.mark, ...(weight.status === 'low' ? styles.low : styles.ok) }}>
            {weight.status === 'low' ? '!' : '✓'}
          </span>
          <span style={{ flex: 1 }}>Weight {(weight.latestG / 1000).toFixed(2)} kg</span>
          <span style={styles.usual}>
            {pctText(weight.pct)} since birth
            {growth?.latest ? ` · ${centileText(growth.latest.z)} centile` : ''}
          </span>
        </div>
      )}
      {weight && weight.status === 'low' && <div style={styles.warn}>{weight.message}</div>}
      {growth && growth.status === 'low' && (weight?.status !== 'low') && <div style={styles.warn}>{growth.message}</div>}

      {poo && (
        <div style={styles.line}>
          <span style={{ ...styles.mark, ...(poo.status === 'low' ? styles.low : poo.status === 'ok' ? styles.ok : {}) }}>
            {MARK[poo.status]}
          </span>
          <span style={{ flex: 1 }}>Last poo {colourLabel(poo.colour)?.toLowerCase()}</span>
          {poo.status !== 'low' && <span style={styles.usual}>{poo.message}</span>}
        </div>
      )}
      {poo && poo.status === 'low' && <div style={styles.warn}>{poo.message}</div>}

      {visit && (
        <div style={styles.line}>
          <span style={styles.mark}>{'\u{1F489}'}</span>
          <span style={{ flex: 1 }}>
            <strong>{visit.age} vaccinations {inDaysText(visit.inDays)}</strong>
            <span style={styles.usual}> · {visit.vaccines.length} {visit.vaccines.length === 1 ? 'vaccine' : 'vaccines'}, take her Road-to-Health booklet</span>
          </span>
        </div>
      )}

      <button type="button" onClick={onOpenGuide} style={styles.guideBtn}>
        Guide for this week · when to call the doctor ›
      </button>
    </section>
  );
}

function NextFeedLine({ next, now }: { next: NextFeed; now: number }) {
  if (next.overdue) {
    return (
      <div style={styles.warn}>
        <strong>Last feed {elapsedText(next.sinceMs)}.</strong> Newborns usually feed 8–12 times a day,
        so offer her a feed. If she often sleeps through feeds or is hard to wake, mention it to your
        midwife or clinic.
      </div>
    );
  }
  if (next.aroundMs === null || next.typicalGapMs === null) {
    return (
      <div style={styles.nextLine}>
        Feed when she shows early cues: stirring, rooting, hands to her mouth.
      </div>
    );
  }
  const past = next.aroundMs <= now;
  return (
    <div style={styles.nextLine}>
      <strong>{past ? 'Likely hungry soon' : `Next feed around ${clockTime(new Date(next.aroundMs).toISOString())}`}</strong>
      <span style={styles.usual}> · her usual gap lately is {durationText(Math.round(next.typicalGapMs / 60000))}</span>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  card: {
    background: 'var(--surface)', borderRadius: 'var(--radius)', padding: '12px',
    marginBottom: 12, display: 'flex', flexDirection: 'column', gap: 6,
    borderTop: '2px solid var(--accent)',
  },
  head: { fontSize: '0.72rem', color: 'var(--muted)', marginTop: 2 },
  line: { display: 'flex', alignItems: 'baseline', gap: 8, fontSize: '0.85rem' },
  mark: { width: 14, textAlign: 'center', fontWeight: 700, color: 'var(--muted)' },
  ok: { color: 'var(--ok)' },
  low: { color: 'var(--danger)' },
  count: { fontWeight: 700, fontVariantNumeric: 'tabular-nums' },
  usual: { fontSize: '0.72rem', color: 'var(--muted)' },
  note: { fontSize: '0.72rem', color: 'var(--muted)' },
  warn: {
    fontSize: '0.8rem', lineHeight: 1.4, color: 'var(--text)',
    borderLeft: '3px solid var(--danger)', padding: '6px 8px', background: 'var(--bg)',
    borderRadius: 6,
  },
  nextLine: { fontSize: '0.85rem' },
  guideBtn: {
    background: 'none', border: 'none', padding: '6px 0 0', textAlign: 'left',
    color: 'var(--accent)', fontSize: '0.82rem', cursor: 'pointer', fontFamily: 'var(--font-body)',
    minHeight: 32,
  },
};
