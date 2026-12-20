import React, { useMemo } from 'react';
import { LineChart, Line, XAxis, YAxis, ResponsiveContainer, CartesianGrid } from 'recharts';
import type { WeightEvent } from '../types';
import * as WHO from '../lib/whoWfaGirls';
import { WFA_GIRLS_SOURCE } from '../lib/whoWfaGirls.meta';
import { CHART_LINES, NICE_SOURCE, centileText, growthCheck, kgAtZ, points } from '../lib/growth';
import { shortDate } from '../lib/eventTime';

// Her weigh-ins on the WHO girls' weight-for-age chart: the 3rd, 15th, 50th,
// 85th and 97th centile curves (WHO's own set), her points on top, and what
// centile each sits on. Loaded lazily with the WHO tables (~44 KB).
//
// Colours are the CSS variables, never literals: night mode swaps the
// variables, and a hardcoded hue here would stay day-bright at 3am.

interface Props {
  weights: WeightEvent[];
  birthDate: string | null;
  birthWeightG: number | null;
  onClose: () => void;
}

function weeksLabel(day: number): string {
  if (day === 0) return 'Birth';
  if (day % 30 === 0 && day >= 90) return `${day / 30}m`;
  return `${Math.round(day / 7)}w`;
}

/** Her age at a weigh-in: "birth", "day 5" (day of life, birth = day 1),
 *  "3 weeks", "4 months". */
function ageText(day: number): string {
  if (day === 0) return 'birth';
  if (day < 14) return `day ${day + 1}`;
  if (day < 91) return `${Math.floor(day / 7)} weeks`;
  return `${Math.floor(day / 30.4375)} months`;
}

export default function GrowthChart({ weights, birthDate, birthWeightG, onClose }: Props) {
  const model = useMemo(() => {
    if (!birthDate) return null;
    const check = growthCheck(WHO, birthDate, birthWeightG, weights);
    const pts = points(WHO, birthDate, weights);
    // The birth weight from the babies row counts as a day-0 point when no
    // weigh-in is dated on the birth date.
    if (check && !pts.some((p) => p.day === 0)) pts.unshift(check.birth);
    const lastDay = pts.length ? pts[pts.length - 1].day : 0;
    // Show a little ahead of the last weigh-in: at least 8 weeks, in whole weeks.
    const maxDay = Math.min(1856, Math.max(56, Math.ceil((lastDay + 28) / 7) * 7));
    const step = maxDay <= 140 ? 1 : 7;
    const curves = CHART_LINES.map((line) => {
      const data: { day: number; kg: number }[] = [];
      for (let d = 0; d <= maxDay; d += step) data.push({ day: d, kg: +kgAtZ(WHO, d, line.z)!.toFixed(3) });
      return { ...line, data };
    });
    const tickStep = maxDay <= 84 ? 14 : maxDay <= 182 ? 28 : maxDay <= 400 ? 90 : 180;
    const ticks: number[] = [];
    for (let d = 0; d <= maxDay; d += tickStep) ticks.push(d);
    // Whole kilograms on the side: from just under the lowest line (or
    // point) to just over the highest.
    const all = [...curves.flatMap((c) => c.data.map((d) => d.kg)), ...pts.map((p) => p.kg)];
    const lo = Math.floor(Math.min(...all));
    const hi = Math.ceil(Math.max(...all));
    const kgTicks: number[] = [];
    for (let k = lo; k <= hi; k++) kgTicks.push(k);
    return { check, pts, maxDay, curves, ticks, kgDomain: [lo, hi] as [number, number], kgTicks };
  }, [weights, birthDate, birthWeightG]);

  return (
    <div style={styles.overlay} onClick={onClose}>
      <div style={styles.sheet} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Growth">
        <h3 style={styles.title}>Growth</h3>

        {!model ? (
          <p style={styles.empty}>The chart starts once her birth date is set.</p>
        ) : model.pts.length === 0 ? (
          <p style={styles.empty}>Log her birth weight (Weight, dated on her birth day) to see her on the chart.</p>
        ) : (
          <>
            <div style={{ width: '100%', height: 240 }}>
              <ResponsiveContainer>
                <LineChart margin={{ top: 8, right: 30, bottom: 0, left: -18 }}>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="2 4" vertical={false} />
                  <XAxis
                    type="number" dataKey="day" domain={[0, model.maxDay]} ticks={model.ticks}
                    tickFormatter={weeksLabel} allowDuplicatedCategory={false}
                    tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={{ stroke: 'var(--border)' }} tickLine={false}
                  />
                  <YAxis
                    type="number" dataKey="kg" domain={model.kgDomain} ticks={model.kgTicks}
                    tickFormatter={(v: number) => `${v} kg`}
                    tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={false} tickLine={false} width={56}
                  />
                  {model.curves.map((c) => (
                    <Line
                      key={c.label} data={c.data} dataKey="kg" type="monotone" dot={false}
                      isAnimationActive={false} activeDot={false}
                      stroke="var(--muted)" strokeOpacity={c.z === 0 ? 0.9 : 0.45}
                      strokeWidth={c.z === 0 ? 1.5 : 1} strokeDasharray={c.z === 0 ? undefined : '4 3'}
                      label={(p: { index?: number; x?: number | string; y?: number | string }) =>
                        p.index === c.data.length - 1
                          ? <text key={c.label} x={Number(p.x ?? 0) + 3} y={Number(p.y ?? 0) + 3} fontSize={9} fill="var(--muted)">{c.label}</text>
                          : <g key={`${c.label}-${p.index}`} />}
                    />
                  ))}
                  <Line
                    data={model.pts} dataKey="kg" type="linear" isAnimationActive={false}
                    stroke="var(--weight)" strokeWidth={2}
                    dot={{ fill: 'var(--weight)', stroke: 'var(--weight)', r: 4 }} activeDot={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <div style={styles.legend}>
              <span><span style={{ ...styles.key, background: 'var(--weight)' }} /> Her weight</span>
              <span><span style={{ ...styles.key, background: 'var(--muted)' }} /> WHO centiles for girls</span>
            </div>

            {model.check && (
              <div style={model.check.status === 'low' ? styles.warn : styles.note}>{model.check.message}</div>
            )}

            <div style={styles.list}>
              {[...model.pts].reverse().map((p) => (
                <div key={p.on} style={styles.row}>
                  <span style={{ flex: 1 }}>{shortDate(p.on)} · {ageText(p.day)}</span>
                  <span style={styles.kg}>{p.kg.toFixed(2)} kg</span>
                  <span style={styles.centile}>{centileText(p.z)}</span>
                </div>
              ))}
            </div>
          </>
        )}

        <p style={styles.source}>
          Centiles: <a href={WFA_GIRLS_SOURCE.url} target="_blank" rel="noreferrer" style={styles.link}>WHO Child Growth Standards</a>,
          the standard behind the chart in her Road-to-Health booklet. When to worry: <a href={NICE_SOURCE.url} target="_blank" rel="noreferrer" style={styles.link}>NICE NG75</a>.
          Home scales and weighing in clothes add error; the clinic's plot is the one that counts.
        </p>

        <button onClick={onClose} style={styles.close}>Close</button>
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  overlay: {
    position: 'fixed', inset: 0, background: 'var(--overlay)', display: 'flex',
    alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: 16,
  },
  sheet: {
    background: 'var(--surface)', borderRadius: 16, padding: '20px 16px', width: '100%',
    maxWidth: 500, maxHeight: '92vh', overflowY: 'auto',
  },
  title: {
    fontFamily: 'var(--font-display)', color: 'var(--weight)', fontSize: '1.1rem',
    margin: '0 0 12px', fontWeight: 700, textAlign: 'center',
  },
  empty: { color: 'var(--muted)', fontSize: '0.9rem', textAlign: 'center' },
  legend: { display: 'flex', gap: 14, justifyContent: 'center', fontSize: '0.72rem', color: 'var(--muted)', margin: '4px 0 10px' },
  key: { display: 'inline-block', width: 10, height: 3, borderRadius: 2, verticalAlign: 'middle', marginRight: 4 },
  note: { fontSize: '0.82rem', lineHeight: 1.4, color: 'var(--text)', marginBottom: 10 },
  warn: {
    fontSize: '0.82rem', lineHeight: 1.4, color: 'var(--text)', marginBottom: 10,
    borderLeft: '3px solid var(--danger)', padding: '6px 8px', background: 'var(--bg)', borderRadius: 6,
  },
  list: { display: 'flex', flexDirection: 'column', borderTop: '1px solid var(--border)' },
  row: { display: 'flex', gap: 10, alignItems: 'baseline', padding: '7px 0', borderBottom: '1px solid var(--border)', fontSize: '0.85rem' },
  kg: { fontWeight: 700, fontVariantNumeric: 'tabular-nums' },
  centile: { width: 96, textAlign: 'right', color: 'var(--muted)', fontSize: '0.78rem' },
  source: { fontSize: '0.7rem', color: 'var(--muted)', lineHeight: 1.45, marginTop: 12 },
  link: { color: 'var(--muted)' },
  close: {
    display: 'block', margin: '12px auto 0', background: 'none', border: 'none',
    color: 'var(--muted)', cursor: 'pointer', fontSize: '0.85rem', fontFamily: 'var(--font-body)',
  },
};
