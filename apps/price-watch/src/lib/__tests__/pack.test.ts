import { describe, expect, it } from 'vitest';
import {
  decodeEntities, packGroup, packOf, packQuery, packScore, perUnit,
} from '../../../supabase/functions/sync-pricewatch/pack';
import { parseBabyCitySearch, searchQuery, titleScore } from '../../../supabase/functions/sync-pricewatch/shops';

// Real titles, as the four shops listed them on 24 December 2026.
const nappies: [string, number | null, string | null][] = [
  ['Pampers Anti-Rash Shield Taped Size 2 (3-8 kg) 94 Nappies, Lotion With Aloe', 94, '2'],
  ['Pampers Anti-Rash Shield Pants Size 6 (+16 kg) 96 Nappies', 96, '6'],
  ['Pampers Anti-Rash Shield Taped Diapers - Size 4+ (9-14 Kg), 2 x66 Diapers', 132, '4+'],
  ['Pampers Baby Dry Newborn Size 2 Mini Jumbo Pack (2 x 94 diapers)', 188, '2'],
  ['Pampers Baby-Dry Diapers Size 4+ Maxi+ (2 packs x 62 diapers)', 124, '4+'],
  ["Pampers Baby Dry Nappies Jumbo Pack Size 2 94's", 94, '2'],
  ['Pampers - Premium Care 2 x 94 Nappies - Size 1 Twin Jumbo Pack', 188, '1'],
  ['Pampers Newborn Premium Care Mini Size 2 - Pack of 76 Diapers', 76, '2'],
  ['Pampers Premium Care Newborn Size 0 (<2.5 kg) 30 Nappies', 30, '0'],
  ['Pampers Premium Care No1 (2 - 5 kg) Nappies 82 Pack', 82, '1'],
  ['Pampers - Premium Care Size 4 Pants/Nappies 50\'s x 2', 100, '4'],
  ['Huggies Extra Care Disposable Nappies Size 2 (5-7kg) 66 Count Value Pack', 66, '2'],
  ['Huggies Extra Care Disposable Nappies Size 2 Up to 7kg 94 Count Jumbo Pack', 94, '2'],
  ['Huggies Gold Skin Soft Disposable Nappy Size 5 12-17kg 100 Count Megabox', 100, '5'],
  ["Huggies - Size 2 Extra Care 94's Nappies x 2", 188, '2'],
  ['Huggies Extra Care Nappies Size 2 160s Mega Pack', 160, '2'],
  ["Huggies Gold Nappies Size 0 - 2 x 25's", 50, '0'],
  ['Huggies Dry Comfort Nappies Size 4 (44 Pack)', 44, '4'],
  ['Huggies Gold Skin Soft Nappy Pants - Size 3 - 132 Pants Megabox', 132, '3'],
  ['Huggies Gold Nappies Size 4+ Jumbo 62\'s x 2 Disposable Diapers', 124, '4+'],
  ['Huggies Gold Size 2 Value Pack,  66 Nappies', 66, '2'],
  ['Huggies Dry Comfort Nappies Jumbo Pack Size 2 74', 74, '2'],
  ['Huggies Gold Skin Soft Size 5 104 Nappies Bale', 104, '5'],
  ['Huggies Gold Skin Soft Size 2 - 188 Nappies Bale&#x2F;', 188, '2'],
  ['Pampers Active Baby Size 2 Jumbo Pack - 94&&#x23;039&#x3B;s', 94, '2'],
  ['Pampers Active Baby Size 2 Vp - 68', 68, '2'],
  ['Pampers Active Set Baby Bale Size 2 Jumbo Pack 2x94&#x2F;&#x2F;', 188, '2'],
  ['Pampers Premium Care Set Size 2 Value Pack 2x76', 152, '2'],
  ['BabyThings Baby Nappies Size 1 - 100 Nappies (3-6 kg)', 100, '1'],
  ['Kisskids Newborn Bulk Baby Diapers - Size S Mega Pack - 100 Nappies', 100, null],
  // Not clear, or not one thing: no answer.
  ['Pampers - Premium Care Nappies - Size 3', null, null],
  ['Pampers Pants Size 4 Carry Pack', null, null],
  ['Huggies Gold Nappies Size 4 (2 x Huggies Gold Size 4 66 Nappies)', null, null],
  ["Huggies Gold Nappies Size 2 Jumbo 94's x 2 Disposable Diapers & 10 Wipes", null, null],
  ['Huggies Little Swimmers - Disposable Swim Pants (Size 2-3) - 12 Nappies', null, null],
  ['Scented Nappy Bags 200 Pack', null, null],
  ['Pampers Size 3 Nappies 2 Pack 60 Nappies', null, null],
  ['Pampers Size 4 - 2 Pack 60 Nappies', null, null],
];

const wipes: [string, number | null][] = [
  ["Bennetts Jumbo Value Pack Wipes 6 x 80's", 480],
  ['Epi-Max Baby Sensitive Wipes 3 (80) Pack', null],
  ['Epi-Max Baby & Junior PH Balanced Sensitive Wipes 80s', 80],
  ["Johnson's Baby Gentle All Over Wipes 432's, No More Tears Formula", 432],
  ["Johnson's Baby Gentle All Over Wipes, Cleanses Gently, Pack of 288 wipes", 288],
  ['Huggies Pure Baby Wipes - 4s Value Pack - 224 Wipes', 224],
  ['Pampers Sensitive Wipes - 336 (6x56) - 100% Purified Water Wipes', 336],
  ['Pampers Sensitive Wipes - 504 (9x56) - 100% Purified Water Wipes', 504],
  ['Pure Beginnings - Biodegradable Baby Wipes with Organic Aloe 192 Pack', 192],
  ['Himalaya Soothing & Protecting Baby Wipes - 56x4 Value Pack', 224],
  ['Huggies - Pure Single 56 Baby Wipes', 56],
  ['Huggies Pure Baby Wipes 672s', 672],
  ['Cuddlers Biodegradable Baby Wipes 3 x 80 Pack', 240],
  ['Tiny Tots 80 Fragranced Baby Wipes 240 Pack', 240],
  ['Portia M Baby Wipes Unscented 72', 72],
  ['Huggies Baby Wipes &#x28;4x56&&#x23;039&#x3B;s&#x29; Pure', 224],
  ['Johnson&&#x23;039&#x3B;s Baby Wipes 6x72&&#x23;039&#x3B;s', 432],
  ['Huggies 4 Pack Natural Care Wipes', null],
  ['Huggies Pure Baby Wipes', null],
  ['Huggies 4 Pack 56 Wipes', null],
];

const formula: [string, number | null, 'g' | 'ml', string | null][] = [
  ['NESTLÉ NAN OPTIPRO Starter Infant Formula Stage 1 1.8kg', 1800, 'g', '1'],
  ['Nestle Nan Optipro 1 900g', 900, 'g', '1'],
  ['Nestle Nan 1 Protect Start 1.8kg', 1800, 'g', '1'],
  ['Nestle Nan Optipro Infant Formula Stage 3, 1.8kg', 1800, 'g', '3'],
  ['Alula No1 400gr CAN', 400, 'g', '1'],
  ['Infacare Ready to Feed Stage 1 Starter Formula 6 x 200ml', 1200, 'ml', '1'],
  ['Nestle Lactogen 1 Ready To Feed 200ml x 12', 2400, 'ml', '1'],
  ['Similac Gold Comfort 1 | Starter Infant Formula 820g', 820, 'g', '1'],
  ['Nestle Nan Optipro Gold Starter Infant Formula Stage 1 - 1.', null, 'g', null],
  ['8-in-1 Baby Bottle Sterilizer & Formula Maker Station', null, 'g', null],
  ['NESTLÉ NESTUM Stage 1 Maize Baby Cereal 500g', null, 'g', null],
];

describe('packOf reads the shops’ own titles', () => {
  it.each(nappies)('%s', (title, amount, size) => {
    const p = packOf(title);
    if (amount === null) { expect(p).toBeNull(); return; }
    expect(p).toEqual({ kind: 'nappy', amount, unit: 'each', size });
  });
  it.each(wipes)('%s', (title, amount) => {
    const p = packOf(title);
    if (amount === null) { expect(p).toBeNull(); return; }
    expect(p).toEqual({ kind: 'wipe', amount, unit: 'each', size: null });
  });
  it.each(formula)('%s', (title, amount, unit, size) => {
    const p = packOf(title);
    if (amount === null) { expect(p).toBeNull(); return; }
    expect(p).toEqual({ kind: 'formula', amount, unit, size });
  });
  it.each([
    'LEGO® Icons Bonsai Tree 10281 Building Blocks Toy Set (878 Pieces)',
    'Dell 27 SE2726H 27" (1920x1080 @ 144Hz) FHD IPS Monitor',
    'Samsung Galaxy S26 Ultra 5G 256GB Parallel Import',
    'Mentos Incredible Chew Candy Passion Fruit Flavour Sticks - 10 Piece',
    'Elektra 2.2L White Ultrasonic Humidifier with Aroma Diffuser',
  ])('leaves anything else alone: %s', t => expect(packOf(t)).toBeNull());
});

describe('unit prices', () => {
  it('per nappy, and per 100 g', () => {
    expect(perUnit(259, packOf('Pampers Size 2 94 Nappies')!)).toBeCloseTo(2.755, 3);
    expect(perUnit(575, packOf('Nestle Nan Optipro 1 1.8kg')!)).toBeCloseTo(31.94, 2);
  });
  it('compares only like with like', () => {
    const g = (t: string) => packGroup(packOf(t)!);
    expect(g('Pampers Size 2 94 Nappies')).toBe(g('Huggies Gold Size 2 Value Pack, 66 Nappies'));
    expect(g('Pampers Size 2 94 Nappies')).not.toBe(g('Pampers Size 3 94 Nappies'));
    expect(g('Alula 1 Ready To Feed 24 x 200ml')).not.toBe(g('Alula No1 1.8kg CAN'));
    expect(g('Kisskids Diapers - Size S - 100 Nappies')).toBeNull();
  });
});

describe('the same pack at another shop', () => {
  const pampers = 'Pampers Anti-Rash Shield Taped Size 2 (3-8 kg) 94 Nappies, Lotion With Aloe';
  it('is worth asking about when brand, size, count and range agree', () => {
    expect(titleScore(pampers, 'Pampers New Baby Size 2 Jumbo Pack 94 Nappies', 'Pampers')).toBeGreaterThan(0.3);
    expect(titleScore('Huggies Dry Comfort Disposable Nappies Size 2 74 Count Jumbo Pack', 'Huggies Dry Comfort Nappies Jumbo Pack Size 2 74 Pack', 'Huggies')).toBeGreaterThan(0.3);
    expect(titleScore('NESTLÉ NAN OPTIPRO Starter Infant Formula Stage 1 900g', 'Nestle Nan Optipro 1 900g', 'NESTLÉ')).toBeGreaterThan(0.3);
  });
  it.each([
    ['another size', 'Pampers New Baby Size 1 Jumbo Pack 94 Nappies'],
    ['another count', 'Pampers New Baby Size 2 Jumbo Pack 188 Nappies'],
    ['another range', 'Pampers Premium Care Size 2 94 Nappies'],
    ['another brand', 'Huggies Gold Size 2 (5-7kg) 94 Nappies'],
    ['a count it cannot read', 'Pampers Size 2 Carry Pack'],
  ])('never %s', (_n, other) => expect(titleScore(pampers, other, 'Pampers')).toBe(0));
  it('keeps one maker’s formulas apart', () => {
    const nan = 'NESTLÉ NAN OPTIPRO Starter Infant Formula Stage 1 1.8kg';
    for (const other of ['Nestle Lactogen 1 1.8kg', 'Nestle Nan Optipro Gold Stage 1 Gold Milk Powder 1.8kg', 'Nestle Nan Optipro 2 1.8kg', 'Nestle Nan 1 Protect Start 1.8kg']) {
      expect(titleScore(nan, other, 'Nestle'), other).toBe(0);
    }
  });
  it('leaves other products to the general rule', () => {
    expect(packScore('Chelino Polo Travel System', 'Chelino Polo Travel System', 'Chelino')).toBeNull();
    expect(packQuery('Chelino Polo Travel System', 'Chelino')).toBeNull();
  });
  it('searches with the size in the query', () => {
    expect(searchQuery(pampers, 'Pampers')).toBe('pampers size 2 nappies');
    expect(searchQuery('Huggies Pure Baby Wipes - 4s Value Pack - 224 Wipes', 'Huggies')).toBe('huggies pure baby wipes');
    expect(searchQuery('NESTLÉ NAN OPTIPRO Starter Infant Formula Stage 1 900g', 'NESTLÉ')).toBe('nestle nan optipro 1');
  });
});

describe('Baby City’s doubly escaped names', () => {
  it('come out as text', () => {
    expect(decodeEntities('94&&#x23;039&#x3B;s')).toBe("94's");
    expect(decodeEntities('Johnson&#039;s &amp; Co')).toBe("Johnson's & Co");
    const html = '<a href="https://www.babycity.co.za/pampers-active-94" class="product photo product-item-photo"><img src="x.jpg" alt="Pampers Active Baby Size 2 Jumbo Pack 2x94&#x2F;&#x2F;"></a>';
    expect(parseBabyCitySearch(html)[0].title).toBe('Pampers Active Baby Size 2 Jumbo Pack 2x94');
  });
});
