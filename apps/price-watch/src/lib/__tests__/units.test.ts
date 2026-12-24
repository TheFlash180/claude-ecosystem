import { describe, expect, it } from 'vitest';
import { byUnitPrice, essentialHits, hitUnit, standing, unitFor } from '../units';
import type { SearchHit } from '../store';
import type { TrackedProduct } from '../config';

const hit = (title: string, price: number | null, o: Partial<SearchHit> = {}): SearchHit => ({
  retailer: 'takealot', externalId: title, title, brand: null, imageUrl: null, url: null,
  price, listingPrice: null, inStock: true, stockStatus: null, hasVariants: false, ...o,
});

describe('unitFor', () => {
  it('says what one costs and what is in the pack', () => {
    expect(unitFor('Pampers Size 2 94 Nappies', 259)).toMatchObject({ text: 'R2,76 a nappy', contents: '94 nappies' });
    expect(unitFor("Bennetts Jumbo Value Pack Wipes 6 x 80's", 139)).toMatchObject({ text: 'R0,29 a wipe', contents: '480 wipes' });
    expect(unitFor('Nestle Nan Optipro 1 1.8kg', 575)).toMatchObject({ text: 'R31,94 per 100 g', contents: '1,8 kg' });
    expect(unitFor('Alula 1 Ready To Feed - (0-6 Months) 24 x 200ml', 355)).toMatchObject({ text: 'R7,40 per 100 ml', contents: '4,8 litres' });
  });
  it('rounds up a cent into a rand correctly', () => {
    expect(unitFor('Pampers Size 2 100 Nappies', 299.9)?.text).toBe('R3,00 a nappy');
  });
  it('says nothing for a "from" price or an unreadable title', () => {
    expect(hitUnit(hit("Pampers Size 5 Nappies 50's", 520, { hasVariants: true }))).toBeNull();
    expect(unitFor('Pampers Size 2 Carry Pack', 200)).toBeNull();
    expect(unitFor('Pampers Size 2 94 Nappies', null)).toBeNull();
  });
});

describe('the baby essentials search', () => {
  const hits = [
    hit('Pampers Premium Care - Size 2 Jumbo Pack - 94 Nappies', 1763),
    hit('Huggies Extra Care Disposable Nappies Size 2 (5-7kg) 66 Count Value Pack', 185),
    hit('Pampers Anti-Rash Shield Taped Size 3 (6-10 kg) 150 Nappies', 399),
    hit('Huggies Dry Comfort Disposable Nappies Size 2 74 Count Jumbo Pack', 200),
    hit("Bennetts Jumbo Value Pack Wipes 6 x 80's", 139),
    hit('Pampers Size 2 200 Nappies', 100, { inStock: false }),
    hit('Huggies Dry Comfort Disposable Nappies Size 2 74 Count Jumbo Pack', 200),
  ];
  it('keeps the size asked for, once each, cheapest per nappy first', () => {
    expect(essentialHits(hits, 'nappy', '2').map(h => h.price)).toEqual([200, 185, 1763, 100]);
  });
  it('puts what it cannot work out last, in the shop’s order', () => {
    const list = byUnitPrice([hit('Pampers Size 2 Carry Pack', 90), hits[0], hits[1]]);
    expect(list.map(h => h.price)).toEqual([185, 1763, 90]);
  });
});

describe('standing', () => {
  const now = new Date().toISOString();
  const item = (id: string, title: string, price: number, inStock = true): TrackedProduct => {
    const product = {
      id, retailer: 'takealot', externalId: id, title, brand: null, imageUrl: null, url: null,
      lastCheckedAt: now, delistedAt: null, hasVariants: false,
    };
    const history = [{ at: now, price, listingPrice: null, inStock, stockStatus: null }];
    return {
      track: { id, productId: id, targetPrice: null, enabled: true, createdAt: now }, product, history,
      offers: [{ linkId: null, status: 'tracked', reason: null, decidedAt: null, product, history }],
    };
  };
  it('compares packs of the same size only', () => {
    const s = standing([
      item('a', 'Pampers Size 2 94 Nappies', 259), item('b', 'Huggies Gold Size 2 Value Pack, 66 Nappies', 185),
      item('c', 'Pampers Size 3 76 Nappies', 100), item('d', 'LEGO Icons Bonsai Tree', 1299),
    ]);
    expect(s.get('a')).toEqual({ cheapest: true, of: 2 });
    expect(s.get('b')).toEqual({ cheapest: false, of: 2 });
    expect(s.has('c') || s.has('d')).toBe(false);
  });
  it('never calls something out of stock the cheapest', () => {
    const s = standing([item('a', 'Pampers Size 2 94 Nappies', 100, false), item('b', 'Huggies Gold Size 2 66 Nappies', 185)]);
    expect(s.size).toBe(0);
  });
});
