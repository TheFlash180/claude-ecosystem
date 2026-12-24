// The reasoning layer. Kept free of React and Supabase so every rule here is
// directly testable — these functions decide what the user is told about a
// price, and getting them wrong means telling someone a bad deal is a good one.
import type { PricePoint } from './config';

/** Formatted by hand rather than with toLocaleString('en-ZA'), because that
 *  is not portable: Node's ICU groups with a non-breaking space (R1 749)
 *  while browsers group with a comma (R1,749), and the notifier runs on Deno
 *  — a third answer. Prices appear in the app, in push text and in tests, and
 *  all three have to agree. This is the South African convention: space for
 *  thousands, comma for cents. */
export function formatRand(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';

  const negative = v < 0;
  const abs = Math.abs(v);
  // Whole rands read better on a card; cents only appear when they exist.
  const cents = Math.round(abs * 100) % 100;
  const whole = cents === 0 ? Math.round(abs) : Math.floor(abs);

  // U+00A0 so a price never wraps between "R1" and "749" at a line end.
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
  const tail = cents === 0 ? '' : ',' + String(cents).padStart(2, '0');
  return `${negative ? '-' : ''}R${grouped}${tail}`;
}

/** Oldest → newest. Everything below assumes this order, so it is enforced
 *  here rather than trusted from the caller. */
export function sortPoints(points: PricePoint[]): PricePoint[] {
  return [...points].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

export function latest(points: PricePoint[]): PricePoint | null {
  const s = sortPoints(points);
  return s.length ? s[s.length - 1] : null;
}

/** The series is sparse — a row is written only when something changed — so
 *  the price on any given day is the last observation at or before it, not an
 *  interpolation between neighbours. */
export function priceOn(points: PricePoint[], when: Date | string): number | null {
  const t = typeof when === 'string' ? Date.parse(when) : when.getTime();
  if (!Number.isFinite(t)) return null;
  let found: number | null = null;
  for (const p of sortPoints(points)) {
    if (Date.parse(p.at) <= t) found = p.price;
    else break;
  }
  return found;
}

export interface PriceStats {
  current: number | null;
  lowest: number | null;
  /** When the lowest price was first observed. The *first* time it was
   *  reached, so a price that dips back to an old low keeps the original date
   *  rather than claiming the record was set today. */
  lowestAt: string | null;
  highest: number | null;
  /** Time-weighted: a price held for 300 days should dominate one held for a
   *  day, which a plain median over a sparse series gets badly wrong. */
  typical: number | null;
  observations: number;
  /** Days between the first observation and now. */
  spanDays: number;
  /** How long the current price has been in effect. */
  daysAtCurrent: number;
}

const DAY = 86400000;

export function stats(points: PricePoint[], now: Date = new Date()): PriceStats {
  const s = sortPoints(points);
  const empty: PriceStats = {
    current: null, lowest: null, lowestAt: null, highest: null, typical: null,
    observations: 0, spanDays: 0, daysAtCurrent: 0,
  };
  if (s.length === 0) return empty;

  const nowMs = now.getTime();
  const prices = s.map(p => p.price);
  const current = prices[prices.length - 1];

  // Walked rather than Math.min'd, because the date the low was set is part of
  // the answer. Strictly-less keeps the first occurrence of a repeated low.
  let lowIndex = 0;
  for (let i = 1; i < s.length; i++) if (s[i].price < s[lowIndex].price) lowIndex = i;

  // Weight each price by how long it was in force, so "typical" describes what
  // you would actually have paid on a random day rather than what the retailer
  // happened to flick through during a one-day sale.
  const weighted: { price: number; days: number }[] = [];
  for (let i = 0; i < s.length; i++) {
    const from = Date.parse(s[i].at);
    const to = i + 1 < s.length ? Date.parse(s[i + 1].at) : nowMs;
    weighted.push({ price: s[i].price, days: Math.max(0, (to - from) / DAY) });
  }

  const totalDays = weighted.reduce((a, w) => a + w.days, 0);
  let typical: number;
  if (totalDays <= 0) {
    typical = current;
  } else {
    // Weighted median: the price in force at the midpoint of observed time.
    const byPrice = [...weighted].sort((a, b) => a.price - b.price);
    let acc = 0;
    typical = byPrice[byPrice.length - 1].price;
    for (const w of byPrice) {
      acc += w.days;
      if (acc >= totalDays / 2) { typical = w.price; break; }
    }
  }

  return {
    current,
    lowest: s[lowIndex].price,
    lowestAt: s[lowIndex].at,
    highest: Math.max(...prices),
    typical,
    observations: s.length,
    spanDays: (nowMs - Date.parse(s[0].at)) / DAY,
    daysAtCurrent: Math.max(0, (nowMs - Date.parse(s[s.length - 1].at)) / DAY),
  };
}

export type Verdict = 'lowest' | 'good' | 'typical' | 'high' | 'unknown';

export interface Assessment {
  verdict: Verdict;
  label: string;
  /** Plain-language reason, shown under the badge. */
  detail: string;
  /** True when the retailer advertises a saving that our own history says has
   *  effectively always been there. */
  fakeDiscount: boolean;
}

/** Below this much history, we say we don't know rather than guessing. A
 *  verdict from three days of data is worse than no verdict, because it gets
 *  believed.
 *
 *  History is measured in days, not rows. The sync writes a row only when the
 *  price *changes*, so a product whose price has held since it was added has
 *  one row however long it has been watched — and that is a real record of a
 *  price held for weeks, not a gap. Counting rows instead left a product
 *  "about 0 more days" from a verdict forever. */
const MIN_DAYS = 14;

export function assess(points: PricePoint[], now: Date = new Date()): Assessment {
  const st = stats(points, now);

  if (st.current === null || st.spanDays < MIN_DAYS) {
    const need = Math.max(0, Math.ceil(MIN_DAYS - st.spanDays));
    return {
      verdict: 'unknown',
      label: 'Learning',
      detail: st.current === null
        ? 'No price recorded yet.'
        : `Still building history — about ${need} more day${need === 1 ? '' : 's'} before this price can be judged.`,
      fakeDiscount: false,
    };
  }

  const { current, lowest, highest, typical } = st;
  const claimed = latest(points)?.listingPrice ?? null;

  // A "saving" is fake when the price has sat at or above today's level for
  // essentially the whole record — the discount is the permanent state.
  const fakeDiscount =
    claimed !== null && claimed > current! &&
    typical !== null && current! >= typical &&
    st.spanDays >= 30;

  const range = (highest ?? 0) - (lowest ?? 0);
  // A flat record is not a narrow-range record — it means the price never
  // moved, and calling that "the lowest ever" would be misleading.
  if (range <= 0) {
    return {
      verdict: 'typical',
      label: 'Unchanged',
      detail: `Has stayed at ${formatRand(current)} for ${Math.round(st.spanDays)} days.`,
      fakeDiscount,
    };
  }

  const position = (current! - lowest!) / range; // 0 = cheapest seen, 1 = dearest

  if (current! <= lowest!) {
    return {
      verdict: 'lowest',
      label: 'Lowest yet',
      detail: `Cheapest in the ${Math.round(st.spanDays)} days tracked.`,
      fakeDiscount,
    };
  }
  if (position <= 0.25) {
    return {
      verdict: 'good',
      label: 'Good price',
      // Deliberately not "R108 above the lowest seen": the card puts the low
      // and the gap on their own row right above this, and saying it twice in
      // consecutive lines reads as a bug. What that row cannot say is how this
      // compares to what the thing normally costs.
      detail: current! < typical!
        ? `Cheaper than its usual ${formatRand(typical)}.`
        : 'Close to the cheapest it has been.',
      fakeDiscount,
    };
  }
  if (position >= 0.75) {
    return {
      verdict: 'high',
      label: 'Pricey',
      detail: `Near its highest — usually around ${formatRand(typical)}.`,
      fakeDiscount,
    };
  }
  return {
    verdict: 'typical',
    label: 'Typical',
    detail: `Usually around ${formatRand(typical)}.`,
    fakeDiscount,
  };
}

// ---- targets, read against the record ----

/** Enough history for "the lowest seen" to mean anything. One reading is not
 *  a low, it is the only number there is — offering it as a target would tell
 *  you to wait for a price the product has already got. */
const MIN_LOW_OBSERVATIONS = 2;

/** A target that fires only *strictly* below `price`. Takealot prices are
 *  whole rands in practice, so a rand under is the smallest meaningful step;
 *  the ceil keeps it strictly below a price that carries cents (R269,99 gives
 *  R269, not R268,99). */
export function justUnder(price: number): number {
  return Math.max(1, Math.ceil(price - 1));
}

export interface TargetSuggestion {
  /** Which row the chip sits in: off today's price, or beating the record. */
  group: 'today' | 'low';
  /** The chip's label. */
  label: string;
  value: number;
}

/** Off today's price. These need no history at all, so every product gets a
 *  one-tap target from the day it is added — including one whose price has
 *  not moved, which has only a single recorded price and so no "low" to beat. */
const OFF_TODAY = [10, 20, 30];

/** One-tap targets, so a target does not have to be worked out by hand.
 *
 *  Two kinds. "10% / 20% / 30% off" today's price, always. And, once a second
 *  recorded price makes the lowest seen a real record, "Under the low" and
 *  "5% under" it — the target that says "tell me if it ever beats its best".
 *
 *  Every value is strictly below the price it is computed from, and values
 *  that collapse onto each other are dropped: on a R12 item 5% under and 10%
 *  off round to the same rand, and two identical chips are just confusing. */
export function targetSuggestions(st: PriceStats): TargetSuggestion[] {
  const candidates: TargetSuggestion[] = [];
  const cur = st.current;
  if (cur !== null && cur > 0) {
    for (const pct of OFF_TODAY) {
      const value = Math.round(cur * (1 - pct / 100));
      if (value < cur) candidates.push({ group: 'today', label: `${pct}% off`, value });
    }
  }
  if (st.lowest !== null && st.lowest > 0 && st.observations >= MIN_LOW_OBSERVATIONS) {
    const low = st.lowest;
    // justUnder floors at R1, so on a R1 low it is not under anything.
    const under = justUnder(low);
    if (under < low) candidates.push({ group: 'low', label: 'Under the low', value: under });
    const five = Math.round(low * 0.95);
    if (five < low) candidates.push({ group: 'low', label: '5% under', value: five });
  }

  const seen = new Set<number>();
  const unique: TargetSuggestion[] = [];
  for (const c of candidates) {
    if (c.value <= 0 || seen.has(c.value)) continue;
    seen.add(c.value);
    unique.push(c);
  }
  return unique;
}

/** What a target is actually asking for: how far below today's price it is,
 *  and how it sits against the record.
 *
 *  The useful warning is a target above the lowest seen: the product has
 *  already been that cheap, which is worth knowing before you wait for it.
 *  A target at or above today's price is said plainly too, because an alert
 *  fires on a *drop* to or under the target, not on a price already there. */
export function targetContext(target: number | null, st: PriceStats): string | null {
  if (target === null) return null;
  const cur = st.current;
  if (cur === null || cur <= 0) return null;

  if (target >= cur) {
    return `Today's ${formatRand(cur)} is already at or under it, so only a further drop will alert.`;
  }
  const below = `${Math.round((1 - target / cur) * 100)}% below today's ${formatRand(cur)}`;

  // One recorded price is the only price there has been since tracking began,
  // so a target under today's is under everything seen — said as such rather
  // than as a "record" that one reading cannot be.
  if (st.lowest === null || st.observations < MIN_LOW_OBSERVATIONS) {
    return `${below}, lower than any price since tracking began.`;
  }
  const gap = st.lowest - target;
  if (gap > 0) return `${below}, ${formatRand(gap)} under the lowest seen.`;
  if (gap === 0) return `${below}, exactly the lowest seen.`;
  const when = st.lowestAt ? ` on ${shortDate(st.lowestAt)}` : '';
  return `${below}. It has already been this cheap: ${formatRand(st.lowest)}${when}.`;
}

const MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/** "15 Sep", for a stat row.
 *
 *  SAST, because a price captured at 01:00 SAST belongs to that South African
 *  day and not to the UTC one before it. The month name is hand-rolled for the
 *  same reason the rands are: `toLocaleDateString('en-ZA', {month:'short'})`
 *  gives "Sept" on Node and "Sep" in a browser, so a test and the card would
 *  disagree about the same date. The day part comes from the en-CA ISO output,
 *  which is stable everywhere. */
export function shortDate(at: string): string {
  const ymd = new Date(at).toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' });
  const month = Number(ymd.slice(5, 7));
  const day = Number(ymd.slice(8, 10));
  return `${day} ${MONTHS[month - 1]}`;
}

export interface Change {
  from: number;
  to: number;
  delta: number;
  /** Negative for a drop. */
  pct: number;
  direction: 'down' | 'up' | 'flat';
}

/** The most recent movement, or null if the price has only ever been observed
 *  at one level. */
export function lastChange(points: PricePoint[]): Change | null {
  const s = sortPoints(points);
  for (let i = s.length - 1; i > 0; i--) {
    if (s[i].price !== s[i - 1].price) return change(s[i - 1].price, s[i].price);
  }
  return null;
}

export function change(from: number, to: number): Change {
  const delta = to - from;
  return {
    from, to, delta,
    // A change from zero has no meaningful percentage; report the rand move
    // instead of dividing by zero and rendering "Infinity% off".
    pct: from === 0 ? 0 : (delta / from) * 100,
    direction: delta < 0 ? 'down' : delta > 0 ? 'up' : 'flat',
  };
}

/** Points for a sparkline, in step form, normalised to a 0..1 box.
 *  Returns [] rather than a degenerate path when there is nothing to draw. */
export function sparkline(
  points: PricePoint[],
  now: Date = new Date(),
): { x: number; y: number }[] {
  const s = sortPoints(points);
  // One reading is still a line: the sync writes only on change, so a single
  // row is a price that has held from then until now.
  if (s.length === 0) return [];

  const t0 = Date.parse(s[0].at);
  const t1 = now.getTime();
  const span = t1 - t0;
  if (span <= 0) return [];

  const prices = s.map(p => p.price);
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  const range = hi - lo;

  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < s.length; i++) {
    const x = (Date.parse(s[i].at) - t0) / span;
    // y is inverted for SVG: 0 is the top, so the highest price sits highest.
    // A flat series pins to the middle rather than dividing by a zero range.
    const y = range === 0 ? 0.5 : 1 - (s[i].price - lo) / range;
    // Step, not slope: the price held until the next observation.
    if (i > 0) out.push({ x, y: out[out.length - 1].y });
    out.push({ x, y });
  }
  // Carry the final price across to "now" so the line reaches the right edge.
  out.push({ x: 1, y: out[out.length - 1].y });
  return out;
}

/** Where the lowest price sits in the sparkline's 0..1 box, so the chart can
 *  mark it.
 *
 *  `y` is always 1 — the low is the bottom of the scale by construction — but
 *  it is returned rather than assumed so the marker cannot drift out of step
 *  if `sparkline` ever changes how it normalises. Null when there is nothing
 *  to draw, matching `sparkline` returning []. */
export function lowestMarker(
  points: PricePoint[],
  now: Date = new Date(),
): { x: number; y: number } | null {
  const s = sortPoints(points);
  // A single reading draws a flat line but no record dot: one price is not a
  // low, it is the only number there is (same rule as the target chips).
  if (s.length < 2) return null;

  const t0 = Date.parse(s[0].at);
  const span = now.getTime() - t0;
  if (span <= 0) return null;

  let lowIndex = 0;
  for (let i = 1; i < s.length; i++) if (s[i].price < s[lowIndex].price) lowIndex = i;

  const prices = s.map(p => p.price);
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  const range = hi - lo;

  return {
    x: Math.min(1, (Date.parse(s[lowIndex].at) - t0) / span),
    y: range === 0 ? 0.5 : 1 - (s[lowIndex].price - lo) / range,
  };
}

// ---- the full history, behind a tap on the chart ----

export interface HistoryEntry {
  at: string;
  price: number;
  /** Against the entry before it; null for the first, and for a stock-only
   *  change where the price stayed put. */
  change: Change | null;
  /** How long this price (and stock state) held: until the next entry, or
   *  until now for the current one. */
  heldDays: number;
  inStock: boolean;
  /** Set when this entry is the moment it went out of, or came back into,
   *  stock. */
  stock: 'out' | 'back' | null;
  /** The first time the lowest price was reached. Only ever set once there
   *  are two prices to compare, for the same reason the card hides the low
   *  row until then. */
  isLow: boolean;
  current: boolean;
  /** The shop, on the best-price series; null on a single shop's history. */
  retailer: string | null;
}

/** Every change the product has been through, newest first.
 *
 *  The series is already sparse — a row is written only when the price or the
 *  stock changed — but rows that changed neither (a re-import, a duplicate)
 *  are folded into the one before, so each line here is something that
 *  actually happened. */
export function historyEntries(points: PricePoint[], now: Date = new Date()): HistoryEntry[] {
  const s = sortPoints(points);
  const kept: PricePoint[] = [];
  for (const p of s) {
    const prev = kept[kept.length - 1];
    // A move to another shop at the same price is still a line: where you
    // would buy it changed.
    if (!prev || prev.price !== p.price || prev.inStock !== p.inStock || prev.retailer !== p.retailer) kept.push(p);
  }
  if (kept.length === 0) return [];

  const distinct = new Set(kept.map(p => p.price)).size;
  let lowIndex = 0;
  for (let i = 1; i < kept.length; i++) if (kept[i].price < kept[lowIndex].price) lowIndex = i;

  const out: HistoryEntry[] = kept.map((p, i) => {
    const prev = i > 0 ? kept[i - 1] : null;
    const until = i + 1 < kept.length ? Date.parse(kept[i + 1].at) : now.getTime();
    return {
      at: p.at,
      price: p.price,
      change: prev && prev.price !== p.price ? change(prev.price, p.price) : null,
      heldDays: Math.max(0, (until - Date.parse(p.at)) / DAY),
      inStock: p.inStock,
      stock: !prev ? null : prev.inStock && !p.inStock ? 'out' : !prev.inStock && p.inStock ? 'back' : null,
      isLow: distinct > 1 && i === lowIndex,
      current: i === kept.length - 1,
      retailer: p.retailer ?? null,
    };
  });
  return out.reverse();
}

export interface HistoryChart {
  /** Step line in a 0..1 box, y inverted for SVG (0 is the top). */
  line: { x: number; y: number }[];
  /** The prices at the bottom and top of the box, for the axis labels. */
  lo: number;
  hi: number;
  startAt: string;
  /** The target as a y in the same box, or null when there is none. */
  targetY: number | null;
  /** Where the record low was first set; null until there are two prices. */
  low: { x: number; y: number } | null;
}

/** The big chart in the history sheet. Same step form as the card's
 *  sparkline, but the scale also takes in the target, so a line drawn at
 *  "alert me under R3 000" sits where R3 000 really is rather than off the
 *  bottom of the chart. Null when there is nothing to draw. */
export function historyChart(
  points: PricePoint[],
  now: Date = new Date(),
  target: number | null = null,
): HistoryChart | null {
  const s = sortPoints(points);
  if (s.length === 0) return null;
  const t0 = Date.parse(s[0].at);
  const span = now.getTime() - t0;
  if (span <= 0) return null;

  const prices = s.map(p => p.price);
  const withTarget = target !== null && target > 0 ? [...prices, target] : prices;
  let lo = Math.min(...withTarget);
  let hi = Math.max(...withTarget);
  // A price that never moved still needs a scale to sit in: give it 10% of
  // headroom either side, so the line rides in the middle with real labels.
  if (hi === lo) { lo = lo * 0.9; hi = hi * 1.1; }
  const y = (price: number) => 1 - (price - lo) / (hi - lo);

  const line: { x: number; y: number }[] = [];
  for (let i = 0; i < s.length; i++) {
    const x = (Date.parse(s[i].at) - t0) / span;
    if (i > 0) line.push({ x, y: line[line.length - 1].y });
    line.push({ x, y: y(s[i].price) });
  }
  line.push({ x: 1, y: line[line.length - 1].y });

  let low: HistoryChart['low'] = null;
  if (new Set(prices).size > 1) {
    let li = 0;
    for (let i = 1; i < s.length; i++) if (s[i].price < s[li].price) li = i;
    low = { x: Math.min(1, (Date.parse(s[li].at) - t0) / span), y: y(s[li].price) };
  }

  return {
    line, lo, hi, startAt: s[0].at,
    targetY: target !== null && target > 0 ? y(target) : null,
    low,
  };
}

/** What the chart says under a finger at `fraction` (0 = first reading,
 *  1 = now): the price and stock in force at that moment. Read as a step
 *  function, like everything else here — never interpolated. */
export function scrubAt(
  points: PricePoint[],
  fraction: number,
  now: Date = new Date(),
): { at: string; price: number; inStock: boolean } | null {
  const s = sortPoints(points);
  if (s.length === 0) return null;
  const t0 = Date.parse(s[0].at);
  const f = Math.min(1, Math.max(0, fraction));
  const t = t0 + f * (now.getTime() - t0);
  let found = s[0];
  for (const p of s) {
    if (Date.parse(p.at) <= t) found = p;
    else break;
  }
  return { at: new Date(t).toISOString(), price: found.price, inStock: found.inStock };
}

/** "12 Oct", or "12 Oct 2025" once the date is in another year than `now`,
 *  so a long history does not lose track of which October it means. */
export function dayLabel(at: string, now: Date = new Date()): string {
  const year = new Date(at).toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' }).slice(0, 4);
  const thisYear = now.toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' }).slice(0, 4);
  return year === thisYear ? shortDate(at) : `${shortDate(at)} ${year}`;
}

/** "9 days", "1 day", "less than a day". */
export function heldLabel(days: number): string {
  const d = Math.floor(days);
  if (d < 1) return 'less than a day';
  return `${d} day${d === 1 ? '' : 's'}`;
}

/** What the notifier decides on. Kept here so the app and the edge function
 *  can be reasoned about together, and so it is covered by these tests. */
export interface AlertInput {
  previous: number | null;
  current: number;
  targetPrice: number | null;
  wasInStock: boolean;
  inStock: boolean;
}

export type AlertKind = 'target' | 'drop' | 'restock' | null;

/** Ignore trivial moves. A R3 wobble on a R7 000 laptop is noise, and an app
 *  that pushes noise gets its notifications turned off. */
const MIN_DROP_PCT = 3;
const MIN_DROP_RAND = 20;
/** Or this much, which only ever matters under R200. */
const CHEAP_DROP_PCT = 10;
const CHEAP_DROP_RAND = 5;

export function alertFor(i: AlertInput): AlertKind {
  // Out of stock is not a price event, and a retailer zeroing a price on
  // delist must never read as the bargain of the century.
  if (!i.inStock || i.current <= 0) return null;

  // At or under the target you set: the first crossing alerts, and so does
  // every further drop while it stays under. A target is an explicit statement
  // of interest, so the noise thresholds below deliberately do not apply to it
  // — under target, a small drop is still the thing you asked to hear about.
  //
  // `current < previous` is what stops the nagging: a price that has not moved
  // does not alert, however long it sits under target. The series is sparse
  // (sync-pricewatch writes a row only when price or stock changes) so a flat
  // price usually produces no new row to judge at all, and pricewatch_notified
  // is keyed per price row — this is the third guard, not the only one.
  if (i.targetPrice !== null && i.current <= i.targetPrice) {
    if (i.previous === null || i.current < i.previous) return 'target';
  }

  if (!i.wasInStock && i.inStock) return 'restock';

  if (i.previous !== null && i.current < i.previous) {
    const c = change(i.previous, i.current);
    if (Math.abs(c.pct) >= MIN_DROP_PCT && Math.abs(c.delta) >= MIN_DROP_RAND) return 'drop';
    // R20 is most of a pack of wipes: a big cut on a cheap thing counts too.
    if (Math.abs(c.pct) >= CHEAP_DROP_PCT && Math.abs(c.delta) >= CHEAP_DROP_RAND) return 'drop';
  }
  return null;
}

/** Takealot product URLs carry the id in the last path segment, e.g.
 *  .../some-slug/PLID100228371. Accepts a bare PLID or id too, so pasting
 *  from anywhere in the app works. */
export function parseTakealotId(input: string): string | null {
  const text = input.trim();
  if (text === '') return null;

  const fromUrl = text.match(/PLID(\d+)/i);
  if (fromUrl) return `PLID${fromUrl[1]}`;

  if (/^\d{4,12}$/.test(text)) return `PLID${text}`;
  return null;
}
