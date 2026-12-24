// When is a price worth a push? Pure and without imports: notify-pricewatch
// runs it and the app's vitest tests it.
//
// Until 24 December 2026 a drop was measured against yesterday's price. Shop
// prices swing: in four months seven tracked products sent 57 alerts, most
// of them a price coming back down to where it had been the week before
// (R1 259 to R887 on a LEGO set that had just cost R609). So a drop is now
// measured against the lowest price of the last 30 days, and "back in stock"
// has to be at a price worth having.

/** Ignore trivial moves. A R3 wobble on a R7 000 laptop is noise, and an app
 *  that pushes noise gets its notifications turned off. */
export const MIN_DROP_PCT = 3;
export const MIN_DROP_RAND = 20;
/** Or this much, which only ever matters under R200: R20 is most of a pack
 *  of wipes, so a big cut on a cheap thing counts too. */
export const CHEAP_DROP_PCT = 10;
export const CHEAP_DROP_RAND = 5;
/** A drop has to beat every price of this many days. */
export const LOW_WINDOW_DAYS = 30;
/** With a target set, "back in stock" counts only this close to it. */
export const NEAR_TARGET_PCT = 10;
/** With no target, it has to have been gone this long: some listings go out
 *  of stock and back every other day. */
export const MIN_DAYS_OUT = 3;
/** Points to read per product. The sync adds at most one a day, so this
 *  always reaches back past the window. */
export const POINTS_PER_PRODUCT = 32;

export type AlertKind = "target" | "drop" | "restock" | null;

export interface AlertInput {
  /** The best in-stock price just before this change, or null. */
  previous: number | null;
  current: number;
  targetPrice: number | null;
  wasInStock: boolean;
  inStock: boolean;
  /** The lowest in-stock price of the window before this change, or null
   *  when there was none. */
  recentLow: number | null;
  /** Days since it could last be bought, or null when it never was. */
  daysOut: number | null;
}

export function worthwhileDrop(from: number, to: number): boolean {
  const delta = from - to;
  if (from <= 0 || delta <= 0) return false;
  const pct = (delta / from) * 100;
  return (pct >= MIN_DROP_PCT && delta >= MIN_DROP_RAND) ||
    (pct >= CHEAP_DROP_PCT && delta >= CHEAP_DROP_RAND);
}

export function alertFor(i: AlertInput): AlertKind {
  // Out of stock is not a price event, and a retailer zeroing a price on
  // delist must never read as the bargain of the century.
  if (!i.inStock || i.current <= 0) return null;

  // At or under the target: the first crossing alerts, and so does every
  // further drop while it stays under. A target is an explicit statement of
  // interest, so none of the noise rules below apply to it. `current <
  // previous` is what stops a price that has not moved from alerting again.
  if (i.targetPrice !== null && i.current <= i.targetPrice) {
    if (i.previous === null || i.current < i.previous) return "target";
  }

  if (!i.wasInStock) {
    const worthIt = i.targetPrice !== null
      ? i.current <= i.targetPrice * (1 + NEAR_TARGET_PCT / 100)
      : i.daysOut === null || i.daysOut >= MIN_DAYS_OUT;
    if (worthIt) return "restock";
  }

  if (i.recentLow !== null && worthwhileDrop(i.recentLow, i.current)) return "drop";
  return null;
}

export interface Point { id: number; captured_at: string; price: number | string; in_stock: boolean }

/** One shop's listing of a tracked product. */
export interface Offer {
  productId: string;
  /** When it began to count, in ms: the track's creation, or for another
   *  shop the moment it was confirmed as the same thing. */
  since: number;
  /** Another shop's listing: its prices from before `since` are not part of
   *  this product's record, as on the card. */
  linked: boolean;
  /** Newest first, and never empty. */
  points: Point[];
}

export interface Alert {
  kind: Exclude<AlertKind, null>;
  /** The row that triggered it: what pricewatch_notified is keyed on. */
  event: Point;
  /** Where the best price is. */
  productId: string;
  price: number;
  prev: number | null;
  /** For a drop: it is the lowest in this many days (the window, or the
   *  whole record when that is shorter). */
  lowestInDays: number | null;
}

const DAY = 86400_000;
const at = (p: Point) => Date.parse(p.captured_at);

/** Judge the newest change across a product's shops. Null when there is
 *  nothing to say. Everything is measured from the time of the change, not
 *  from now, so judging the same change again tomorrow gives the same
 *  answer. */
export function judge(offers: Offer[], targetPrice: number | null): Alert | null {
  if (offers.length === 0) return null;
  const when = Math.max(...offers.map(o => at(o.points[0])));

  // The sync writes all shops' changes in one go, with one timestamp, so two
  // shops can change "at once". A track only reports what happened after it
  // existed, and a linked shop only after it was linked: otherwise adding
  // one would push a price that was already there.
  const changed = offers.filter(o => at(o.points[0]) === when && o.since <= when);
  if (changed.length === 0) return null;
  const event = changed.map(o => o.points[0]).sort((a, b) => a.id - b.id)[0];

  let best: { price: number; productId: string } | null = null;
  let previous: number | null = null;
  let recentLow: number | null = null;
  let wasInStock = false;
  let hadPrev = false;
  let lastInStock: number | null = null;
  let oldest = when;
  const windowStart = when - LOW_WINDOW_DAYS * DAY;

  for (const o of offers) {
    const now = o.points[0];
    if (now.in_stock && (!best || Number(now.price) < best.price)) {
      best = { price: Number(now.price), productId: o.productId };
    }
    // The series is sparse: each point holds until the next one.
    let until = when;
    let newest = true;
    for (const p of o.points) {
      if (at(p) >= when) continue;
      if (newest) {
        hadPrev = true;
        if (p.in_stock) {
          wasInStock = true;
          previous = previous === null ? Number(p.price) : Math.min(previous, Number(p.price));
        }
        newest = false;
      }
      const from = o.linked ? Math.max(at(p), o.since) : at(p);
      if (from < until) {
        oldest = Math.min(oldest, from);
        if (p.in_stock && Number(p.price) > 0) {
          lastInStock = Math.max(lastInStock ?? 0, until);
          if (until > windowStart) {
            recentLow = recentLow === null ? Number(p.price) : Math.min(recentLow, Number(p.price));
          }
        }
      }
      until = at(p);
    }
  }
  if (!best) return null;

  const kind = alertFor({
    previous,
    current: best.price,
    targetPrice,
    wasInStock: hadPrev ? wasInStock : true,
    inStock: true,
    recentLow,
    daysOut: lastInStock === null ? null : (when - lastInStock) / DAY,
  });
  if (!kind) return null;
  return {
    kind, event, productId: best.productId, price: best.price, prev: previous,
    lowestInDays: kind === "drop" ? Math.min(LOW_WINDOW_DAYS, Math.floor((when - oldest) / DAY)) : null,
  };
}
