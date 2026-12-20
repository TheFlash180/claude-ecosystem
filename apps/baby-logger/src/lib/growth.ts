// Weight-for-age centiles against the WHO Child Growth Standards (girls),
// and NICE's thresholds for when a fall across centile lines is worth a
// check. Pure: no React, no Supabase.
//
// The tables (whoWfaGirls.ts, ~44 KB) are passed in rather than imported, so
// the main screen can load them lazily; only the chart and this check need
// them.
//
// Method: WHO's LMS formula, including WHO's own restricted calculation for
// z beyond ±3 (WHO Child Growth Standards, Methods and development, 2006,
// ch. 7, "Computation of centiles and z-scores"). Matches WHO's printed
// percentile tables to the gram; the tests hold it to that.
import type { WeightEvent } from '../types';
import { daysBetween } from './eventTime';

export interface Lms { L: readonly number[]; M: readonly number[]; S: readonly number[] }

export const NICE_SOURCE = {
  name: 'NICE NG75 — Faltering growth: recognition and management (1.2.1)',
  url: 'https://www.nice.org.uk/guidance/ng75/chapter/Recommendations',
} as const;

function lmsAt(t: Lms, day: number): [number, number, number] | null {
  if (!Number.isInteger(day) || day < 0 || day >= t.M.length) return null;
  return [t.L[day], t.M[day], t.S[day]];
}

function weightAtZ(l: number, m: number, s: number, z: number): number {
  return l === 0 ? m * Math.exp(s * z) : m * Math.pow(1 + l * s * z, 1 / l);
}

/** Weight (kg) at a z-score for an age in days. */
export function kgAtZ(t: Lms, day: number, z: number): number | null {
  const p = lmsAt(t, day);
  if (!p) return null;
  const [l, m, s] = p;
  if (z > 3) {
    const sd3 = weightAtZ(l, m, s, 3);
    return sd3 + (z - 3) * (sd3 - weightAtZ(l, m, s, 2));
  }
  if (z < -3) {
    const sd3 = weightAtZ(l, m, s, -3);
    return sd3 - (-3 - z) * (weightAtZ(l, m, s, -2) - sd3);
  }
  return weightAtZ(l, m, s, z);
}

/** z-score of a weight (kg) at an age in days; null outside 0–5 years. */
export function zScore(t: Lms, day: number, kg: number): number | null {
  const p = lmsAt(t, day);
  if (!p || !(kg > 0)) return null;
  const [l, m, s] = p;
  const z = l === 0 ? Math.log(kg / m) / s : (Math.pow(kg / m, l) - 1) / (l * s);
  if (z > 3) {
    const sd3 = weightAtZ(l, m, s, 3);
    return 3 + (kg - sd3) / (sd3 - weightAtZ(l, m, s, 2));
  }
  if (z < -3) {
    const sd3 = weightAtZ(l, m, s, -3);
    return -3 + (kg - sd3) / (weightAtZ(l, m, s, -2) - sd3);
  }
  return z;
}

/** Standard normal CDF (Abramowitz & Stegun 7.1.26 erf, error < 1.5e-7). */
export function normalCdf(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/** z for a centile, for the lines the chart draws (WHO's own centile set). */
export const CHART_LINES = [
  { label: '3rd', z: -1.880794 },
  { label: '15th', z: -1.036433 },
  { label: '50th', z: 0 },
  { label: '85th', z: 1.036433 },
  { label: '97th', z: 1.880794 },
] as const;

/** "40th", "1st", "22nd", "below the 1st", "above the 99th". */
export function centileText(z: number): string {
  const p = normalCdf(z) * 100;
  if (p < 1) return 'below the 1st';
  if (p > 99) return 'above the 99th';
  const n = Math.round(p);
  const tens = n % 100;
  const suf = tens >= 11 && tens <= 13 ? 'th' : n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th';
  return `${n}${suf}`;
}

// ---- NICE NG75 1.2.1 ----
//
// "a centile space being the space between adjacent centile lines on the UK
// WHO growth charts": those lines (0.4th, 2nd, 9th, 25th, 50th, 75th, 91st,
// 98th, 99.6th) sit two thirds of a z-score apart, so a space is 2/3 SD.
// Thresholds for concern, after the early days of life:
//   - a fall across 1 or more spaces if birth weight was below the 9th
//   - 2 or more if it was between the 9th and 91st
//   - 3 or more if above the 91st
//   - current weight below the 2nd centile, whatever the birth weight.
// "Early days" is when weight loss is expected; NICE 1.1.1 says most babies
// are back to birth weight by 3 weeks, and the weight check already covers
// that period, so this applies to weigh-ins from day 22 (age 21 days) on.

export const CENTILE_SPACE = 2 / 3;
const Z9 = -1.340755;   // 9th centile
const Z91 = 1.340755;   // 91st
const Z2 = -2.053749;   // 2nd
export const EARLY_DAYS = 21;

export interface Point { day: number; kg: number; z: number; on: string }

export interface GrowthCheck {
  birth: Point;
  latest: Point | null;
  /** Centile spaces fallen since birth (negative = risen). */
  spacesFallen: number | null;
  status: 'ok' | 'low' | 'info';
  message: string;
}

/** Every weigh-in as a point on the chart, oldest first; ages in days from
 *  the birth date (0 = born that day). Same-day re-weighs keep the last. */
export function points(
  t: Lms, birthDate: string,
  weights: Pick<WeightEvent, 'weight_g' | 'measured_at' | 'created_at'>[],
): Point[] {
  const byDay = new Map<string, Pick<WeightEvent, 'weight_g' | 'measured_at' | 'created_at'>>();
  for (const w of weights) {
    const prev = byDay.get(w.measured_at);
    if (!prev || Date.parse(w.created_at) >= Date.parse(prev.created_at)) byDay.set(w.measured_at, w);
  }
  const out: Point[] = [];
  for (const w of byDay.values()) {
    const day = daysBetween(birthDate, w.measured_at);
    const kg = w.weight_g / 1000;
    const z = zScore(t, day, kg);
    if (z !== null) out.push({ day, kg, z, on: w.measured_at });
  }
  return out.sort((a, b) => a.day - b.day);
}

export function growthCheck(
  t: Lms, birthDate: string | null, birthWeightG: number | null,
  weights: Pick<WeightEvent, 'weight_g' | 'measured_at' | 'created_at'>[],
): GrowthCheck | null {
  if (!birthDate) return null;
  const pts = points(t, birthDate, weights);
  const birthKg = birthWeightG ? birthWeightG / 1000 : pts.find((p) => p.day === 0)?.kg ?? null;
  if (!birthKg) return null;
  const bz = zScore(t, 0, birthKg);
  if (bz === null) return null;
  const birth: Point = { day: 0, kg: birthKg, z: bz, on: birthDate };
  const later = pts.filter((p) => p.day > 0);
  const latest = later[later.length - 1] ?? null;
  if (!latest) {
    return {
      birth, latest: null, spacesFallen: null, status: 'info',
      message: `Born on the ${centileText(bz)} centile for girls.`,
    };
  }
  const spacesFallen = (bz - latest.z) / CENTILE_SPACE;
  if (latest.day <= EARLY_DAYS) {
    return {
      birth, latest, spacesFallen, status: 'info',
      message: `On the ${centileText(latest.z)} centile (born on the ${centileText(bz)}). `
        + 'Most babies dip below their birth centile in the first weeks while they regain their birth weight.',
    };
  }
  const allowed = bz < Z9 ? 1 : bz > Z91 ? 3 : 2;
  // A little slack so a fall of exactly the threshold, rounded on a home
  // scale, is not decided by the fourth decimal.
  const fell = spacesFallen >= allowed - 0.05;
  if (latest.z < Z2 || fell) {
    const why = latest.z < Z2
      ? 'below the 2nd centile'
      : `down across ${allowed === 1 ? 'a centile line' : `${allowed} or more centile lines`} since birth`;
    return {
      birth, latest, spacesFallen, status: 'low',
      message: `Her weight is ${why} (born on the ${centileText(bz)}, now the ${centileText(latest.z)}). `
        + 'NICE suggests a check at that point: mention it to your clinic and ask them to weigh and plot her. '
        + 'A home scale or a weigh-in in clothes can also be the reason.',
    };
  }
  return {
    birth, latest, spacesFallen, status: 'ok',
    message: `On the ${centileText(latest.z)} centile (born on the ${centileText(bz)}). `
      + 'Babies often drift a little between lines; it is a steady fall the clinic watches for.',
  };
}
