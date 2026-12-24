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

/** Where the lowest price is: the first time it was reached, among the prices
 *  it could be bought at. A price on a listing that is out of stock is not a
 *  low anybody could have paid. */
function lowIndexOf(s: PricePoint[]): number {
  const any = s.some(p => p.inStock);
  let low = -1;
  for (let i = 0; i < s.length; i++) {
    if (any && !s[i].inStock) continue;
    if (low < 0 || s[i].price < s[low].price) low = i;
  }
  return low;
}

export interface PriceStats {
  current: number | null;
  lowest: number | null;
  /** When the lowest price was first observed. The *first* time it was
   *  reached, so a price that dips back to an old low keeps the original date
   *  rather than claiming the record was set today. */
  lowestAt: string | null;
  highest: number | null;
  observations: number;
  /** Days between the first observation and now. */
  spanDays: number;
}

const DAY = 86400000;

export function stats(points: PricePoint[], now: Date = new Date()): PriceStats {
  const s = sortPoints(points);
  const empty: PriceStats = {
    current: null, lowest: null, lowestAt: null, highest: null,
    observations: 0, spanDays: 0,
  };
  if (s.length === 0) return empty;

  const nowMs = now.getTime();
  const prices = s.map(p => p.price);
  const current = prices[prices.length - 1];

  const lowIndex = lowIndexOf(s);

  return {
    current,
    lowest: s[lowIndex].price,
    lowestAt: s[lowIndex].at,
    highest: Math.max(...prices),
    observations: s.length,
    spanDays: (nowMs - Date.parse(s[0].at)) / DAY,
  };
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

  const lowIndex = lowIndexOf(s);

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
  const lowIndex = lowIndexOf(kept);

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
    const li = lowIndexOf(s);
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
