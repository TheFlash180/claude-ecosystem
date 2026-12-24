// Comparing one product across shops. Pure — no React, no Supabase — so the
// rules that decide which price a card shows are tested directly.
//
// The rules, in one place:
//   - Only offers that count are compared: the tracked product itself, and
//     links that are *confirmed* (same retail barcode, or a person said yes).
//     A suggestion is shown with its own question, never as a price.
//   - An offer the sync has not read in FRESH_HOURS drops out. A shop whose
//     page stopped reading must not lend yesterday's price to today's
//     comparison; the card says it cannot be read instead.
//   - The best price is the lowest *in-stock* one. If nothing is in stock the
//     lowest of all is shown, marked out of stock, rather than nothing.
import { formatRand, priceOn, shortDate, sortPoints } from './price';
import { advise, type Advice } from './insight';
import { shopName, type Offer, type PricePoint, type TrackedProduct } from './config';

export const FRESH_HOURS = 48;

/** Read recently enough to be compared. A product nobody has read yet (a link
 *  pasted a minute ago) is not fresh: it has no price to compare. */
export function isFresh(o: Offer, now: Date = new Date()): boolean {
  if (o.product.delistedAt) return false;
  if (!o.product.lastCheckedAt || o.history.length === 0) return false;
  return now.getTime() - Date.parse(o.product.lastCheckedAt) <= FRESH_HOURS * 3600_000;
}

/** The offers whose prices count: the tracked product and confirmed links,
 *  read recently. */
export function comparable(offers: Offer[], now: Date = new Date()): Offer[] {
  return offers.filter(o => o.status !== 'suggested' && isFresh(o, now));
}

export interface Best {
  offer: Offer;
  price: number;
  inStock: boolean;
}

/** The cheapest offer right now, in stock first. Ties go to the shop listed
 *  first (the tracked product), so the card does not flicker between equals. */
export function currentBest(offers: Offer[], now: Date = new Date()): Best | null {
  let best: Best | null = null;
  for (const o of comparable(offers, now)) {
    const last = sortPoints(o.history).at(-1);
    if (!last) continue;
    const cand = { offer: o, price: last.price, inStock: last.inStock };
    if (!best
      || (cand.inStock && !best.inStock)
      || (cand.inStock === best.inStock && cand.price < best.price)) {
      best = cand;
    }
  }
  return best;
}

/** One history for the card's chart and verdicts: at every moment any
 *  counted shop changed, the best price across them then. Each point says
 *  which shop it was at. Points from a link count only from when it was
 *  confirmed — before that it was not part of this product's story — so
 *  confirming a cheaper shop does not rewrite the past as a sudden drop. */
export function bestSeries(offers: Offer[], now: Date = new Date()): PricePoint[] {
  const counted = comparable(offers, now);
  if (counted.length === 0) return [];
  const since = (o: Offer) => (o.status === 'tracked' ? 0 : Date.parse(o.decidedAt ?? '') || 0);

  const times = [...new Set(counted.flatMap(o =>
    o.history.map(p => Math.max(Date.parse(p.at), since(o))),
  ))].sort((a, b) => a - b);

  const out: PricePoint[] = [];
  for (const t of times) {
    let pick: { p: PricePoint; o: Offer } | null = null;
    for (const o of counted) {
      if (t < since(o)) continue;
      const at = new Date(t);
      const price = priceOn(o.history, at);
      if (price === null) continue;
      const p = sortPoints(o.history).filter(x => Date.parse(x.at) <= t).at(-1)!;
      if (!pick
        || (p.inStock && !pick.p.inStock)
        || (p.inStock === pick.p.inStock && p.price < pick.p.price)) {
        pick = { p, o };
      }
    }
    if (!pick) continue;
    const prev = out.at(-1);
    // Only a change in what you would pay, or where, is a new point.
    if (prev && prev.price === pick.p.price && prev.inStock === pick.p.inStock && prev.retailer === pick.o.product.retailer) continue;
    out.push({ ...pick.p, at: new Date(t).toISOString(), retailer: pick.o.product.retailer });
  }
  return out;
}

/** The other counted shops, cheapest first, for the "also at" line. */
export function others(offers: Offer[], best: Best | null, now: Date = new Date()): Best[] {
  return comparable(offers, now)
    .filter(o => o !== best?.offer)
    .map(o => {
      const last = sortPoints(o.history).at(-1)!;
      return { offer: o, price: last.price, inStock: last.inStock };
    })
    .sort((a, b) => Number(b.inStock) - Number(a.inStock) || a.price - b.price);
}

/** Confirmed shops the sync could not read lately: said out loud on the card,
 *  because a missing shop and "this shop is dearer" must not look the same. */
export function unreadable(offers: Offer[], now: Date = new Date()): Offer[] {
  return offers.filter(o => o.status !== 'suggested' && !isFresh(o, now) && !o.product.delistedAt && o.history.length > 0);
}

/** The series a card is judged on: the best price across its shops, or — when
 *  none of them has been read lately — the tracked product's own history, so
 *  a card never goes blank because a sync was late. */
export function seriesFor(item: { history: PricePoint[]; offers: Offer[] }, now: Date = new Date()): PricePoint[] {
  const best = bestSeries(item.offers, now);
  return best.length > 0 ? best : item.history;
}

/** What to say about a product today. The price's own verdict, unless its
 *  price is not today's, or it is under the price its owner asked for. */
export function adviceFor(item: TrackedProduct, now: Date = new Date()): Advice {
  const { product, track } = item;
  const best = currentBest(item.offers, now);
  if (!best && product.delistedAt) {
    const last = sortPoints(item.history).at(-1);
    return {
      call: 'out', label: 'No longer listed',
      reason: `${shopName(product.retailer)} has taken it down.${last ? ` The last price was ${formatRand(last.price)}.` : ''}`,
    };
  }
  // The sync could not read it, or the phone is showing an old copy: an old
  // price must not be called a good one.
  if (!best && product.lastCheckedAt && item.history.length > 0) {
    return {
      call: 'learning', label: 'Not checked lately',
      reason: `Last read on ${shortDate(product.lastCheckedAt)}, so the price may have changed.`,
    };
  }
  const a = advise(seriesFor(item, now), now);
  if (best?.inStock && track.targetPrice !== null && best.price <= track.targetPrice) {
    return { call: 'buy', label: 'Under your target', reason: a.call === 'learning' ? `You asked for ${formatRand(track.targetPrice)} or less.` : a.reason };
  }
  return a;
}

const RANK: Record<Advice['call'], number> = { buy: 1, fair: 2, wait: 3, learning: 4, out: 5 };

/** Worth buying first, what cannot be bought last. */
export function byAdvice(items: TrackedProduct[], now: Date = new Date()): { item: TrackedProduct; advice: Advice }[] {
  const rank = (a: Advice) => (a.label === 'Under your target' ? 0 : RANK[a.call]);
  return items.map(item => ({ item, advice: adviceFor(item, now) }))
    .sort((a, b) => rank(a.advice) - rank(b.advice));
}

/** The line at the top: is there anything to do today? */
export function headline(calls: Advice['call'][]): string {
  const n = calls.filter(c => c === 'buy').length;
  if (n > 0) return `${n} good buy${n === 1 ? '' : 's'} today`;
  return calls.every(c => c === 'learning') ? 'Learning your prices' : 'Nothing to rush for today';
}

/** "today 06:05", in South African time. */
export function checkedLabel(items: TrackedProduct[], now: Date = new Date()): string | null {
  const last = items.map(i => i.product.lastCheckedAt).filter((x): x is string => !!x)
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  if (!last) return null;
  const sast = (d: Date) => new Date(d.getTime() + 2 * 3600_000).toISOString();
  const at = sast(new Date(last));
  return `${at.slice(0, 10) === sast(now).slice(0, 10) ? 'today' : shortDate(last)} ${at.slice(11, 16)}`;
}
