// What a price record says about today: buy, wait or fair, and the habits
// behind it. Pure, and descriptive on purpose: every sentence is a count of
// something that happened, never a forecast. The replay over real 2026
// histories in the tests is what the thresholds rest on.
import { formatRand, shortDate, sortPoints } from './price';
import type { PricePoint } from './config';

const DAY = 86400000;
/** The days a price is compared with. */
export const WINDOW = 60;
/** Fewer days than this in the record, and nothing is concluded. */
export const MIN_DAYS = 14;
/** Prices within this of each other are the same price: R2 248 is not a
 *  cheaper day than R2 249. */
const SAME = 0.02;
/** A difference worth waiting for, or worth buying for. */
const WORTH = 0.05;
/** A drop, for the habit: this far under what it had usually cost. */
const DROP = 0.1;
/** Fewer drops than this is chance, not a habit. */
const MIN_DROPS = 3;

interface Day { at: number; price: number; inStock: boolean }

/** The price in force at this time of day on each of the last `days` days,
 *  oldest first, today left out. The record is sparse, so this turns "a row
 *  per change" into days that can be counted. */
export function daily(points: PricePoint[], now: Date, days = Infinity): Day[] {
  const s = sortPoints(points);
  if (s.length === 0) return [];
  const first = Date.parse(s[0].at);
  const n = Math.min(days, Math.floor((now.getTime() - first) / DAY));
  const out: Day[] = [];
  let i = 0;
  for (let k = n; k >= 1; k--) {
    const at = now.getTime() - k * DAY;
    while (i + 1 < s.length && Date.parse(s[i + 1].at) <= at) i++;
    out.push({ at, price: s[i].price, inStock: s[i].inStock });
  }
  return out;
}

/** The same, with today on the end. */
function withToday(points: PricePoint[], now: Date): Day[] {
  const last = sortPoints(points).at(-1);
  return last ? [...daily(points, now), { at: now.getTime(), price: last.price, inStock: last.inStock }] : [];
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)];
};

export type Call = 'buy' | 'fair' | 'wait' | 'out' | 'learning';
export interface Advice { call: Call; label: string; reason: string }

const LABEL: Record<Call, string> = {
  buy: 'Good time to buy', fair: 'Fair price', wait: 'Better to wait',
  out: 'Out of stock', learning: 'Still learning',
};
const say = (call: Call, reason: string): Advice => ({ call, label: LABEL[call], reason });
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function advise(points: PricePoint[], now: Date = new Date()): Advice {
  const last = sortPoints(points).at(-1);
  if (!last) return say('learning', 'The first price arrives with the next check.');
  if (!last.inStock) {
    const away = Math.floor((now.getTime() - outSince(points)) / DAY);
    return say('out', away < 1
      ? `Went out of stock today. The last price was ${formatRand(last.price)}.`
      : `Gone for ${plural(away, 'day')}. The last price was ${formatRand(last.price)}.`);
  }

  const all = daily(points, now);
  const record = all.filter(d => d.inStock).map(d => d.price);
  if (all.length < MIN_DAYS || record.length < MIN_DAYS) {
    const left = MIN_DAYS - Math.min(all.length, record.length);
    return say('learning', `${plural(left, 'more day')} of prices before this one can be judged.`);
  }

  const recent = all.slice(-WINDOW);
  const sold = recent.filter(d => d.inStock).map(d => d.price);
  const cur = last.price;
  const hi = Math.max(...record);
  const lo = Math.min(...record);
  if (hi <= cur * (1 + SAME) && lo >= cur * (1 - SAME)) {
    return say('fair', `About this price for all ${all.length} days watched.`);
  }

  // Too few days on sale lately to count: compare with nothing, rather than
  // with a handful.
  if (sold.length < MIN_DAYS) return say('fair', `Usually ${formatRand(median(record))}.`);

  const span = sold.length === recent.length
    ? `the last ${sold.length} days`
    : `the ${sold.length} days it was in stock lately`;
  const cheaper = sold.filter(p => p < cur * (1 - SAME)).length;
  const dearer = sold.filter(p => p > cur * (1 + SAME)).length;
  const muchCheaper = sold.filter(p => p <= cur * (1 - WORTH)).length;
  const usual = median(sold);

  // Below what it usually costs, and hardly ever cheaper. Being at its lowest
  // is not enough on its own: a price that settled there weeks ago is simply
  // the price now.
  if (cheaper <= sold.length * 0.1 && cur <= usual * (1 - WORTH)) {
    return say('buy', cur <= lo
      ? `The lowest in ${all.length} days of watching.`
      : `Lower than on ${dearer} of ${span}.`);
  }
  if (muchCheaper >= sold.length / 2) {
    return say('wait', `It was cheaper on ${cheaper} of ${span}.`);
  }
  // An ordinary price, on something that keeps going on special.
  const h = habit(points.filter(p => Date.parse(p.at) > now.getTime() - 120 * DAY), now);
  if (h && h.price <= cur * (1 - DROP) && h.lastAt > now.getTime() - 45 * DAY) {
    return say('wait', `It often drops to about ${formatRand(h.price)}.`);
  }
  const gap = Math.round(Math.abs(cur - usual));
  if (Math.abs(cur - usual) <= usual * SAME) return say('fair', 'About what it usually costs.');
  return {
    call: 'fair', label: cur > usual ? 'A bit high' : LABEL.fair,
    reason: `${formatRand(gap)} ${cur > usual ? 'more' : 'less'} than it usually costs.`,
  };
}

/** What it usually costs: the middle price of the last 60 days it could be
 *  bought. The one "usual" the app uses, so the card and its details agree. */
export function usualPrice(points: PricePoint[], now: Date = new Date()): number | null {
  const sold = withToday(points, now).slice(-WINDOW - 1).filter(d => d.inStock).map(d => d.price);
  return sold.length ? median(sold.length > 1 ? sold.slice(0, -1) : sold) : null;
}

/** When it was last seen in stock ended. */
function outSince(points: PricePoint[]): number {
  const s = sortPoints(points);
  let i = s.length - 1;
  while (i > 0 && !s[i - 1].inStock) i--;
  return Date.parse(s[i].at);
}

export interface Drop { price: number; days: number; at: number; over: boolean }

/** Each time the price fell well under what it had usually cost over the 30
 *  days before, and how long that lasted. */
export function drops(points: PricePoint[], now: Date = new Date()): Drop[] {
  // Today counts too, so a drop running now is a drop.
  const all = withToday(points, now);
  const out: Drop[] = [];
  let open: Drop | null = null;
  let usual = 0;
  for (let i = 0; i < all.length; i++) {
    const before = all.slice(Math.max(0, i - 30), i).filter(d => d.inStock).map(d => d.price);
    // Judged against the usual price from before it began: a long sale would
    // otherwise become its own "usual" and end itself.
    if (!open) usual = before.length >= MIN_DAYS ? median(before) : 0;
    const d = all[i];
    // Out of stock says nothing about the price: a drop carries on past it.
    if (!d.inStock) continue;
    if ( usual > 0 && d.price <= usual * (1 - DROP)) {
      if (!open) { open = { price: d.price, days: 0, at: d.at, over: false }; out.push(open); }
      open.days++;
      open.price = Math.min(open.price, d.price);
    } else if (open) { open.over = true; open = null; }
  }
  return out;
}

export interface Habit { times: number; price: number; days: number; lastAt: number }

/** Its usual sale, once there have been enough of them to call it one. */
export function habit(points: PricePoint[], now: Date = new Date()): Habit | null {
  const over = drops(points, now).filter(d => d.over);
  if (over.length < MIN_DROPS) return null;
  return {
    times: over.length, price: median(over.map(d => d.price)),
    days: median(over.map(d => d.days)), lastAt: over.at(-1)!.at,
  };
}

export interface Reach { days: number; of: number; lastAt: number | null }

/** On how many of the days it could be bought was it at `price` or less?
 *  Days, not separate dips: a price under R1 169 for months is not something
 *  that "happened twice". */
export function reached(points: PricePoint[], price: number, now: Date = new Date()): Reach {
  const sold = withToday(points, now).filter(d => d.inStock);
  const under = sold.filter(d => d.price <= price);
  return { days: under.length, of: sold.length, lastAt: under.at(-1)?.at ?? null };
}

/** The shop's "was" price, when the record has never seen it. Needs a month
 *  of prices: it says "never", and a week cannot. */
export function wasNever(own: PricePoint[], shop: string, now: Date = new Date()): string | null {
  const last = sortPoints(own).at(-1);
  const all = daily(own, now);
  if (!last?.inStock || !last.listingPrice || last.listingPrice <= last.price || all.length < 30) return null;
  const hi = Math.max(...own.map(p => p.price));
  if (last.listingPrice <= hi * (1 + SAME)) return null;
  return `${shop} says it was ${formatRand(last.listingPrice)}. In ${all.length} days it has never cost more than ${formatRand(hi)}.`;
}

/** How its price has moved over two months, if it has. */
export function drift(points: PricePoint[], now: Date = new Date()): { up: boolean; text: string } | null {
  const all = daily(points, now, WINDOW + 14).filter(d => d.inStock);
  const then = all.filter(d => d.at < now.getTime() - (WINDOW - 0.5) * DAY).map(d => d.price);
  const lately = all.filter(d => d.at > now.getTime() - 14.5 * DAY).map(d => d.price);
  if (then.length < 10 || lately.length < 10) return null;
  const a = median(then); const b = median(lately);
  if (Math.abs(b - a) < a * WORTH) return null;
  return {
    up: b > a,
    text: `It has been ${b > a ? 'climbing' : 'coming down'}: usually ${formatRand(b)} now, ${formatRand(a)} two months ago.`,
  };
}

const lasting = (days: number) => (days <= 1 ? 'just a day' : `${days} days`);

/** Everything worth saying about a product's price, the most useful first.
 *  `own` is the shop's own record: its "was" price is judged on that. */
export function facts(points: PricePoint[], own: PricePoint[], shop: string, now: Date = new Date()): string[] {
  const h = habit(points, now);
  const running = drops(points, now).at(-1)?.over === false;
  const move = drift(points, now);
  return [
    h && running && h.days <= 3 && `Its price drops usually last ${lasting(h.days)}, so this one may not stay.`,
    h && `${h.times} price drops so far, usually to about ${formatRand(h.price)} and for ${lasting(h.days)}. Last on ${shortDate(new Date(h.lastAt).toISOString())}.`,
    move?.up && move.text,
    wasNever(own, shop, now),
    move && !move.up && move.text,
  ].filter((x): x is string => !!x);
}

export interface TargetChoice { value: number; label: string; sub: string }

/** One-tap alert prices, each with how often it has really happened. */
export function targetChoices(points: PricePoint[], now: Date = new Date()): TargetChoice[] {
  const last = sortPoints(points).at(-1);
  if (!last || last.price <= 0) return [];
  const sold = points.filter(p => p.inStock).map(p => p.price);
  const h = habit(points, now);
  const list: [string, number | null][] = [
    ['Usual special', h && Math.ceil(h.price)],
    ['Lowest seen', new Set(sold).size > 1 ? Math.ceil(Math.min(...sold)) : null],
    ['10% off', Math.round(last.price * 0.9)],
    ['20% off', Math.round(last.price * 0.8)],
  ];
  const out: TargetChoice[] = [];
  for (const [label, value] of list) {
    if (value === null || value <= 0 || value >= last.price || out.some(o => o.value === value)) continue;
    const n = reached(points, value, now).days;
    out.push({ value, label, sub: n ? `seen on ${plural(n, 'day')}` : 'not seen yet' });
  }
  return out.slice(0, 3);
}

/** Is this alert price realistic? `never` when the record has not once been
 *  there, which is worth saying before someone waits months for it. */
export function targetNote(target: number, points: PricePoint[], now: Date = new Date()): { never: boolean; text: string } | null {
  const last = sortPoints(points).at(-1);
  if (!last) return null;
  if (last.inStock && target >= last.price) {
    return { never: false, text: `Today's ${formatRand(last.price)} is already there, so only a further drop will alert.` };
  }
  const { days, of, lastAt } = reached(points, target, now);
  if (of === 0) return null;
  if (days > 0) {
    return { never: false, text: `It has been this low on ${days} of ${plural(of, 'day')}, last on ${shortDate(new Date(lastAt!).toISOString())}.` };
  }
  const low = Math.min(...points.filter(p => p.inStock).map(p => p.price));
  return { never: true, text: `Not once this low in ${plural(Math.max(1, daily(points, now).length), 'day')}. The lowest was ${formatRand(low)}.` };
}
