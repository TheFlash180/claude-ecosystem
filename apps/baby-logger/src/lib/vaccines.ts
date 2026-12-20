// South Africa's public immunisation schedule (EPI-SA), as dates for her.
// Pure: no React, no Supabase.
//
// Source: National Department of Health, Primary Healthcare Standard
// Treatment Guidelines, Chapter 13 Immunisation, 13.2 "Childhood
// immunisation schedule", Version 1.1, 6 December 2024 (the schedule in force
// since the 2024 switch to Measles/Rubella and PCV10). The clinic records
// what was actually given in her Road-to-Health booklet; this only says when
// each visit falls, so the app keeps no record of jabs and never says one
// was missed.
import { daysBetween } from './eventTime';

export const EPI_SOURCE = {
  name: 'National Department of Health — PHC Standard Treatment Guidelines, Ch. 13 Immunisation (v1.1, Dec 2024)',
  url: 'https://health.gov.za/wp-content/uploads/2025/01/Primary-Healthcare-Chapter-13-Immunisation-with-supporting-NEMLC-report-update-Version-1.1-6-December-2024.pdf',
} as const;

type Age = { days: number } | { months: number };

export interface Visit {
  key: string;
  age: string;
  at: Age;
  vaccines: string[];
}

/** 13.2 Childhood immunisation schedule, row for row. Hexavalent is
 *  DTaP-IPV-HB-Hib; RV rotavirus; PCV pneumococcal; OPV oral polio. */
export const SCHEDULE: Visit[] = [
  { key: 'birth', age: 'At birth', at: { days: 0 }, vaccines: ['BCG (TB)', 'OPV0 (polio drops)'] },
  { key: '6w', age: '6 weeks', at: { days: 42 }, vaccines: ['OPV1 (polio drops)', 'Rotavirus 1', 'Hexavalent 1', 'PCV1 (pneumococcal)'] },
  { key: '10w', age: '10 weeks', at: { days: 70 }, vaccines: ['Hexavalent 2'] },
  { key: '14w', age: '14 weeks', at: { days: 98 }, vaccines: ['Rotavirus 2', 'Hexavalent 3', 'PCV2 (pneumococcal)'] },
  { key: '6m', age: '6 months', at: { months: 6 }, vaccines: ['Measles/Rubella 1'] },
  { key: '9m', age: '9 months', at: { months: 9 }, vaccines: ['PCV3 (pneumococcal)'] },
  { key: '12m', age: '12 months', at: { months: 12 }, vaccines: ['Measles/Rubella 2'] },
  { key: '18m', age: '18 months', at: { months: 18 }, vaccines: ['Hexavalent 4'] },
  { key: '6y', age: '6 years', at: { months: 72 }, vaccines: ['Tdap'] },
  { key: '12y', age: '12 years', at: { months: 144 }, vaccines: ['Tdap'] },
];

/** Hexavalent covers six: diphtheria, tetanus, whooping cough (pertussis),
 *  polio, hepatitis B and Hib. Said once on the Guide page. */
export const HEXAVALENT_NOTE =
  'Hexavalent is one injection against six illnesses: diphtheria, tetanus, whooping cough, polio, hepatitis B and Hib.';

/** Calendar months on a YYYY-MM-DD, clamped to the month's last day
 *  (31 Aug + 6 months is 28 Feb, not 3 March). */
export function addMonths(ymd: string, n: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const total = (y * 12 + (m - 1)) + n;
  const ny = Math.floor(total / 12);
  const nm = total % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  const pad = (v: number) => String(v).padStart(2, '0');
  return `${ny}-${pad(nm + 1)}-${pad(Math.min(d, last))}`;
}

export function visitDate(birthDate: string, v: Visit): string {
  return 'days' in v.at ? addDays(birthDate, v.at.days) : addMonths(birthDate, v.at.months);
}

export interface DatedVisit extends Visit {
  date: string;
  /** Whole days from today (negative = past). */
  inDays: number;
}

/** The repo's shared pair (CLAUDE.md, "Dates"): midday anchor, no slips. */
export function addDays(ymd: string, n: number): string {
  const d = new Date(ymd + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function datedSchedule(birthDate: string, todayKey: string): DatedVisit[] {
  return SCHEDULE.map((v) => {
    const date = visitDate(birthDate, v);
    return { ...v, date, inDays: daysBetween(todayKey, date) };
  });
}

/** The next visit still ahead (today counts as ahead). The birth visit is
 *  given in hospital, so it is never "next" once she is home. */
export function nextVisit(birthDate: string, todayKey: string): DatedVisit | null {
  return datedSchedule(birthDate, todayKey).find((v) => v.key !== 'birth' && v.inDays >= 0) ?? null;
}

/** "today", "tomorrow", "in 5 days", "in 3 weeks". */
export function inDaysText(n: number): string {
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n < 14) return `in ${n} days`;
  return `in ${Math.round(n / 7)} weeks`;
}

/** The main screen mentions a visit only when it is close enough to plan
 *  around; the Guide page always lists them all. */
export const VISIT_SOON_DAYS = 7;
