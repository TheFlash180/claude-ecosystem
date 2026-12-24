// A product's price habits: its short specials, and how long they last. Pure
// and without imports: the app shows it on the card (src/lib/insight.ts) and
// notify-pricewatch says it in the alert, so the two cannot disagree.

export const DAY = 86400000;
/** Fewer days than this in the record, and nothing is concluded. */
export const MIN_DAYS = 14;
/** A drop, for the habit: this far under what it had usually cost. */
export const DROP = 0.1;
/** Fewer drops than this is chance, not a habit. */
const MIN_DROPS = 3;
/** Drops this short are worth hurrying for. */
const SHORT_DAYS = 3;

/** One change in the record: the price held until the next one. */
export interface Reading { at: string; price: number; inStock: boolean }

const sortPoints = (p: Reading[]) => [...p].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

export interface Day { at: number; price: number; inStock: boolean }

/** The price in force at this time of day on each of the last `days` days,
 *  oldest first, today left out. The record is sparse, so this turns "a row
 *  per change" into days that can be counted. */
export function daily(points: Reading[], now: Date, days = Infinity): Day[] {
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
export function withToday(points: Reading[], now: Date): Day[] {
  const last = sortPoints(points).at(-1);
  return last ? [...daily(points, now), { at: now.getTime(), price: last.price, inStock: last.inStock }] : [];
}

export const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)];
};

export interface Drop { price: number; days: number; at: number; over: boolean }

/** Each time the price fell well under what it had usually cost over the 30
 *  days before, and how long that lasted. */
export function drops(points: Reading[], now: Date = new Date()): Drop[] {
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
    if (usual > 0 && d.price <= usual * (1 - DROP)) {
      if (!open) { open = { price: d.price, days: 0, at: d.at, over: false }; out.push(open); }
      open.days++;
      open.price = Math.min(open.price, d.price);
    } else if (open) { open.over = true; open = null; }
  }
  return out;
}

export interface Habit { times: number; price: number; days: number; lastAt: number }

/** Its usual sale, once there have been enough of them to call it one. */
export function habit(points: Reading[], now: Date = new Date()): Habit | null {
  const over = drops(points, now).filter(d => d.over);
  if (over.length < MIN_DROPS) return null;
  return {
    times: over.length, price: median(over.map(d => d.price)),
    days: median(over.map(d => d.days)), lastAt: over.at(-1)!.at,
  };
}

export const lasting = (days: number) => (days <= 1 ? 'just a day' : `${days} days`);

/** "just a day", while a drop is running on something whose drops are short.
 *  Null whenever there is nothing to hurry for, or no habit to go by. */
export function shortLived(points: Reading[], now: Date = new Date()): string | null {
  const h = habit(points, now);
  if (!h || h.days > SHORT_DAYS) return null;
  return drops(points, now).at(-1)?.over === false ? lasting(h.days) : null;
}
