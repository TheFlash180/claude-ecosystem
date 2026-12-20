// "Is she on track?" — the logged data, held up against published newborn
// guidance. Pure: no React, no Supabase.
//
// Every threshold here comes from a named source, quoted in SOURCES, and is a
// floor to reassure against, never a diagnosis. When something falls short
// the app says so plainly and points to the midwife or clinic; it never
// concludes anything on its own. A count can also be short simply because a
// feed or nappy was not logged, and every warning says that too.
//
// Day of life: the birth date has no time, so the day she was born is day 1,
// the next calendar day day 2, and so on. That matches how the UNICEF table
// counts ("Day 1-2") closely enough for a guide.
import type { FeedEvent, NappyEvent, WeightEvent } from '../types';
import { daysBetween } from './eventTime';

const HOUR = 3600000;
const DAY = 24 * HOUR;

export const SOURCES = {
  unicef: {
    name: 'UNICEF UK Baby Friendly Initiative — breastfeeding assessment tool',
    url: 'https://www.unicef.org.uk/babyfriendly/wp-content/uploads/sites/2/2018/07/breastfeeding_assessment_tool_mat.pdf',
  },
  nhsMilk: {
    name: 'NHS — Is my baby getting enough milk?',
    url: 'https://www.nhs.uk/conditions/baby/breastfeeding-and-bottle-feeding/breastfeeding-problems/enough-milk/',
  },
  aap: {
    name: 'AAP HealthyChildren — How often and how much should your baby eat?',
    url: 'https://www.healthychildren.org/English/ages-stages/baby/feeding-nutrition/Pages/How-Often-and-How-Much-Should-Your-Baby-Eat.aspx',
  },
  nhsFever: {
    name: 'NHS — High temperature (fever) in children',
    url: 'https://www.nhs.uk/conditions/fever-in-children/',
  },
  nhsJaundice: {
    name: 'NHS — Jaundice in babies',
    url: 'https://www.nhs.uk/conditions/jaundice-newborn/',
  },
  nhsSids: {
    name: 'NHS — Reduce the risk of sudden infant death syndrome',
    url: 'https://www.nhs.uk/baby/caring-for-a-newborn/reduce-the-risk-of-sudden-infant-death-syndrome/',
  },
  nhsScotWeight: {
    name: 'NHS Lothian — Large weight loss in the community (neonates)',
    url: 'https://rightdecisions.scot.nhs.uk/nhs-lothian-neonatal-guidelines/medical-and-nursing-guidelines/fluids-nutrition-gi/large-weightloss-in-the-community',
  },
} as const;

/** Day 1 is the birth date. Null before birth or without a date. */
export function dayOfLife(birthDate: string | null, todayKey: string): number | null {
  if (!birthDate) return null;
  const d = daysBetween(birthDate, todayKey);
  return d < 0 ? null : d + 1;
}

// ---- feeds as sittings ----

/** A feed row that starts within this long of the previous one ending is the
 *  same sitting: a second side logged separately, or a bottle top-up. Counted
 *  as one feed, the way the guidance counts feeds. */
export const SAME_FEED_GAP_MS = 15 * 60000;

export interface Sitting { start: number; end: number }

export function sittings(feeds: Pick<FeedEvent, 'started_at' | 'duration_minutes'>[]): Sitting[] {
  const rows = feeds
    .map((f) => {
      const start = Date.parse(f.started_at);
      return { start, end: start + (f.duration_minutes ?? 0) * 60000 };
    })
    .filter((r) => !Number.isNaN(r.start))
    .sort((a, b) => a.start - b.start);
  const out: Sitting[] = [];
  for (const r of rows) {
    const last = out[out.length - 1];
    if (last && r.start - last.end <= SAME_FEED_GAP_MS) {
      last.end = Math.max(last.end, r.end);
    } else {
      out.push({ ...r });
    }
  }
  return out;
}

// ---- what to expect, by day of life ----

/** Minimums per 24 hours. Sources:
 *  - Feeds: UNICEF UK "at least 8-12 feeds in 24 hours", "Day 1 at least
 *    3-4 feeds"; AAP "8 times is generally recommended as the minimum".
 *  - Wet: UNICEF UK "Day 1-2 = 1-2 or more", "Day 3-4 = 3-4 or more",
 *    "At least 5-6 heavy, wet nappies" around day 5, "Day 6 plus = 6 or
 *    more"; NHS "From day 5 onwards ... at least 6 heavy, wet nappies".
 *    Read as one per day of life up to six, which sits on the low edge of
 *    each band.
 *  - Dirty: UNICEF UK "Day 1-2 = 1 or more ... meconium", "Day 3-4 = 2
 *    (preferably more)"; NHS "From the fourth day, at least 2 soft, yellow
 *    poos ... every day for the first few weeks".
 *  Null where the guidance stops giving a number: feeds and dirty nappies
 *  after four weeks (breastfed babies' patterns vary widely by then), wet
 *  nappies after six. */
export interface Expected { feeds: number | null; wet: number | null; dirty: number | null }

export function expectedFor(day: number): Expected {
  return {
    feeds: day <= 28 ? (day === 1 ? 3 : 8) : null,
    wet: day <= 42 ? Math.min(day, 6) : null,
    dirty: day <= 28 ? (day <= 2 ? 1 : 2) : null,
  };
}

export type Status = 'ok' | 'low' | 'info';

export interface CheckLine {
  key: 'feeds' | 'wet' | 'dirty';
  label: string;
  count: number;
  /** "8–12 a day", "4 or more" … */
  usual: string | null;
  status: Status;
}

export interface OnTrack {
  day: number;
  /** False until the log covers a full 24 hours: before that every count is
   *  short only because logging has just started, and nothing is flagged. */
  fullDay: boolean;
  lines: CheckLine[];
}

/** The last 24 hours against the day's expectations. `loggingSince` is the
 *  earliest event of any kind that is loaded. */
export function onTrack(
  feeds: Pick<FeedEvent, 'started_at' | 'duration_minutes'>[],
  nappies: Pick<NappyEvent, 'logged_at' | 'nappy_type'>[],
  day: number,
  loggingSince: number | null,
  now: number,
): OnTrack {
  const from = now - DAY;
  const inWindow = (t: number) => t > from && t <= now;
  const feedCount = sittings(feeds).filter((s) => inWindow(s.start)).length;
  let wet = 0;
  let dirty = 0;
  for (const n of nappies) {
    if (!inWindow(Date.parse(n.logged_at))) continue;
    if (n.nappy_type !== 'dirty') wet++;
    if (n.nappy_type !== 'wet') dirty++;
  }
  const fullDay = loggingSince !== null && loggingSince <= from;
  const exp = expectedFor(day);
  const status = (count: number, min: number | null): Status =>
    min === null || !fullDay ? 'info' : count >= min ? 'ok' : 'low';

  return {
    day,
    fullDay,
    lines: [
      {
        key: 'feeds', label: 'Feeds', count: feedCount,
        usual: exp.feeds === null ? null : day === 1 ? '3–4 or more on day 1' : '8–12 a day',
        status: status(feedCount, exp.feeds),
      },
      {
        key: 'wet', label: 'Wet nappies', count: wet,
        usual: exp.wet === null ? null : `${exp.wet} or more`,
        status: status(wet, exp.wet),
      },
      {
        key: 'dirty', label: 'Dirty nappies', count: dirty,
        usual: exp.dirty === null ? null : `${exp.dirty} or more`,
        status: status(dirty, exp.dirty),
      },
    ],
  };
}

// ---- next feed ----

/** Past this, a newborn is due a feed whatever her own rhythm says: 8 feeds
 *  in 24 hours is one every 3 hours. */
export const LONG_GAP_MS = 3 * HOUR;

export interface NextFeed {
  /** Since the last feed began. */
  sinceMs: number;
  /** Her usual gap lately (median start-to-start, last 24 hours), or null
   *  with too few feeds to say. */
  typicalGapMs: number | null;
  /** When she is likely to be hungry, from that gap. */
  aroundMs: number | null;
  /** It has been over 3 hours and she is in her first four weeks. */
  overdue: boolean;
}

export function nextFeed(
  feeds: Pick<FeedEvent, 'started_at' | 'duration_minutes'>[], day: number | null, now: number,
): NextFeed | null {
  const s = sittings(feeds).filter((x) => x.start <= now);
  if (s.length === 0) return null;
  const last = s[s.length - 1].start;
  const recent = s.filter((x) => x.start > now - DAY).map((x) => x.start);
  let typicalGapMs: number | null = null;
  if (recent.length >= 3) {
    const gaps = recent.slice(1).map((t, i) => t - recent[i]).sort((a, b) => a - b);
    const mid = Math.floor(gaps.length / 2);
    typicalGapMs = gaps.length % 2 ? gaps[mid] : Math.round((gaps[mid - 1] + gaps[mid]) / 2);
  }
  const sinceMs = Math.max(0, now - last);
  return {
    sinceMs,
    typicalGapMs,
    aroundMs: typicalGapMs === null ? null : last + typicalGapMs,
    overdue: day !== null && day <= 28 && sinceMs > LONG_GAP_MS,
  };
}

// ---- weight ----

export interface WeightCheck {
  birthG: number;
  latestG: number | null;
  latestOn: string | null;
  /** Change from birth weight, in percent (negative = lost). */
  pct: number | null;
  status: Status;
  message: string;
}

/** Birth weight is the babies row's when set, otherwise a weigh-in dated on
 *  the birth date. Thresholds: UNICEF UK "has not lost more than 10%
 *  weight"; most babies regain birth weight by 2–3 weeks (NHS Lothian
 *  neonatal guideline: "most babies will regain their birth weight within
 *  2–3 weeks"). Past three weeks and still below, it is worth mentioning. */
export function weightCheck(
  birthWeightG: number | null,
  birthDate: string | null,
  weights: Pick<WeightEvent, 'weight_g' | 'measured_at' | 'created_at'>[],
): WeightCheck | null {
  if (!birthDate) return null;
  const byDate = [...weights].sort((a, b) =>
    a.measured_at === b.measured_at
      ? Date.parse(a.created_at) - Date.parse(b.created_at)
      : a.measured_at < b.measured_at ? -1 : 1);
  const atBirth = byDate.find((w) => w.measured_at === birthDate);
  const birthG = birthWeightG ?? atBirth?.weight_g ?? null;
  if (!birthG) return null;
  const later = byDate.filter((w) => w.measured_at > birthDate);
  const latest = later[later.length - 1] ?? null;
  if (!latest) {
    return {
      birthG, latestG: null, latestOn: null, pct: null, status: 'info',
      message: 'Weigh-ins after birth will be compared with her birth weight here.',
    };
  }
  const pct = ((latest.weight_g - birthG) / birthG) * 100;
  const dayWeighed = daysBetween(birthDate, latest.measured_at) + 1;
  let status: Status = 'ok';
  let message: string;
  if (pct < -10) {
    status = 'low';
    message = 'More than 10% below birth weight. Speak to your midwife or clinic.';
  } else if (pct >= 0) {
    message = 'Back to birth weight or above.';
  } else if (dayWeighed > 21) {
    status = 'low';
    message = 'Still below birth weight after 3 weeks. Mention it at the clinic.';
  } else {
    message = 'Losing some weight in the first days is normal (up to about 10%). Most babies are back to birth weight by 2–3 weeks.';
  }
  return { birthG, latestG: latest.weight_g, latestOn: latest.measured_at, pct, status, message };
}

/** "−5.9%", "+1.2%". Hand-rolled sign: the minus is a real minus. */
export function pctText(pct: number): string {
  const r = Math.round(pct * 10) / 10;
  if (r === 0) return '0%';
  return `${r < 0 ? '−' : '+'}${Math.abs(r).toFixed(1)}%`;
}
