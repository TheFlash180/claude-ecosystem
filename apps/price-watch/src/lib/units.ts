// The price per nappy, per wipe or per 100 g, for the card and the search
// sheet. What is in a pack is read by pack.ts, shared with the sync.
import { packGroup, packOf, perUnit, type Pack } from '../../supabase/functions/sync-pricewatch/pack';
import type { SearchHit } from './store';
import type { TrackedProduct } from './config';
import { currentBest } from './compare';

const NOUN = { nappy: ['nappy', 'nappies'], wipe: ['wipe', 'wipes'], formula: ['', ''] } as const;

/** Always two decimals: R2,76 and R2,80 a nappy are the comparison. */
export function formatUnit(value: number, pack: Pack): string {
  const cents = Math.round(value * 100);
  const text = `R${Math.floor(cents / 100)},${String(cents % 100).padStart(2, '0')}`;
  return pack.unit === 'each' ? `${text} a ${NOUN[pack.kind][0]}` : `${text} per 100 ${pack.unit}`;
}

export interface Unit { pack: Pack; value: number; text: string; contents: string }

function contents(p: Pack): string {
  if (p.unit === 'each') return `${p.amount} ${NOUN[p.kind][1]}`;
  const big = p.amount >= 1000;
  const n = String(big ? p.amount / 1000 : p.amount).replace('.', ',');
  return `${n} ${p.unit === 'g' ? (big ? 'kg' : 'g') : (big ? 'litres' : 'ml')}`;
}

export function unitFor(title: string, price: number | null, hasVariants = false): Unit | null {
  // "From R520" is the cheapest option of several, and the count in the
  // title may belong to another one.
  if (price === null || price <= 0 || hasVariants) return null;
  const pack = packOf(title);
  if (!pack) return null;
  const value = perUnit(price, pack);
  return { pack, value, text: formatUnit(value, pack), contents: contents(pack) };
}

export const hitUnit = (h: SearchHit) => unitFor(h.title, h.price, h.hasVariants);

/** Cheapest per unit first. What cannot be bought now, and what has no unit
 *  price, goes to the end in the shop's own order. */
export function byUnitPrice(hits: SearchHit[]): SearchHit[] {
  const rank = (h: SearchHit) => {
    const u = hitUnit(h);
    return !u ? Infinity : u.value + (h.inStock ? 0 : 1e6);
  };
  return hits.map((h, i) => ({ h, i, r: rank(h) }))
    .sort((a, b) => (a.r === b.r ? a.i - b.i : a.r - b.r)).map(x => x.h);
}

export type EssentialKind = 'nappy' | 'wipe' | 'formula';

/** Only what was asked for: the right thing, in the right size. */
export function essentialHits(hits: SearchHit[], kind: EssentialKind, size: string | null): SearchHit[] {
  const seen = new Set<string>();
  return byUnitPrice(hits.filter(h => {
    const p = packOf(h.title);
    if (!p || p.kind !== kind || seen.has(h.externalId)) return false;
    // Size 4 also shows 4+, which says so in its name.
    if (size !== null && p.size?.replace('+', '') !== size) return false;
    seen.add(h.externalId);
    return true;
  }));
}

export function essentialQueries(kind: EssentialKind, size: string | null): string[] {
  if (kind === 'wipe') return ['baby wipes', 'huggies wipes', 'pampers wipes'];
  if (kind === 'formula') return [`infant formula stage ${size}`, `nan stage ${size} formula`, `baby formula ${size}`];
  return [`nappies size ${size}`, `pampers nappies size ${size}`, `huggies nappies size ${size}`];
}

/** For each tracked pack, how it stands against the others you track of the
 *  same kind and size: the cheapest, or which one is. Nothing for a pack
 *  with no rival, or while its best price is out of stock. */
export function standing(items: TrackedProduct[]): Map<string, { cheapest: boolean; of: number }> {
  const groups = new Map<string, { id: string; value: number }[]>();
  for (const i of items) {
    const best = currentBest(i.offers);
    if (!best?.inStock) continue;
    const u = unitFor(i.product.title, best.price, i.product.hasVariants);
    const g = u && packGroup(u.pack);
    if (!u || !g) continue;
    groups.set(g, [...(groups.get(g) ?? []), { id: i.track.id, value: u.value }]);
  }
  const out = new Map<string, { cheapest: boolean; of: number }>();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const low = Math.min(...list.map(x => x.value));
    for (const x of list) out.set(x.id, { cheapest: x.value <= low + 0.005, of: list.length });
  }
  return out;
}
