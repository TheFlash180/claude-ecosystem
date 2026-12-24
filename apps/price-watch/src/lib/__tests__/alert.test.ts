// The rules for what is worth a push, replayed over price histories the app
// really recorded in 2026.
import { describe, it, expect } from 'vitest';
import {
  alertFor, judge, worthwhileDrop, type Alert, type AlertInput, type Offer, type Point,
} from '../../../supabase/functions/notify-pricewatch/alert';

type Row = [day: string, price: number, inStock?: boolean];

const LEGO: Row[] = [
  ['08-01', 763], ['08-04', 766], ['08-11', 823], ['08-12', 1099], ['08-14', 766], ['08-15', 763],
  ['08-17', 766], ['08-18', 763], ['09-08', 899], ['09-10', 763], ['09-12', 763], ['09-15', 655],
  ['09-16', 763], ['09-21', 759], ['09-23', 699], ['09-24', 759], ['09-26', 799], ['10-11', 760],
  ['10-16', 759], ['10-19', 699], ['10-20', 760], ['10-21', 759], ['10-24', 758], ['10-28', 761],
  ['11-06', 812], ['11-07', 774], ['11-11', 439], ['11-12', 774], ['11-16', 609], ['11-17', 774],
  ['11-21', 739], ['11-22', 774], ['11-24', 499], ['11-26', 898], ['11-27', 887], ['11-28', 1098],
  ['11-29', 887], ['11-30', 1099], ['12-01', 649], ['12-02', 1099], ['12-03', 1129], ['12-04', 1149],
  ['12-05', 1195], ['12-08', 609], ['12-09', 887], ['12-10', 1259], ['12-11', 887], ['12-12', 815],
  ['12-14', 639], ['12-15', 1299], ['12-17', 815, false], ['12-19', 1299], ['12-20', 815, false], ['12-24', 1299],
];
const GARMIN: Row[] = [
  ['09-08', 4499], ['09-12', 4499], ['10-19', 3999], ['10-21', 2999], ['10-22', 3999], ['10-26', 3599],
  ['10-28', 3250, false], ['10-29', 3599], ['11-04', 3250, false], ['11-05', 3599], ['11-30', 3250, false], ['12-08', 3599],
  ['12-09', 3250, false], ['12-11', 3599], ['12-12', 3250, false],
];
const HUAWEI: Row[] = [
  ['08-01', 549], ['08-08', 399], ['08-12', 455], ['08-13', 399], ['09-12', 399], ['10-19', 299],
  ['11-02', 399], ['11-03', 299], ['11-06', 549], ['11-11', 299], ['11-15', 279], ['11-16', 299],
  ['11-21', 279], ['11-22', 299], ['11-27', 199], ['11-28', 299], ['12-01', 399], ['12-03', 299],
  ['12-14', 459], ['12-15', 279], ['12-16', 299],
];

let nextId = 1;
const points = (rows: Row[]): Point[] => rows.map(([day, price, inStock = true]) => ({
  id: nextId++, captured_at: `2026-${day}T04:05:00Z`, price, in_stock: inStock,
})).reverse();
const offer = (rows: Row[], extra: Partial<Offer> = {}): Offer => ({
  productId: 'takealot', since: Date.parse('2026-01-01'), linked: false, points: points(rows), ...extra,
});

/** Every alert the series would have sent, as the daily run saw it grow. */
function replay(rows: Row[], target: number | null, tracked = '2026-01-01'): string[] {
  const out: string[] = [];
  for (let n = 1; n <= rows.length; n++) {
    const a = judge([offer(rows.slice(0, n), { since: Date.parse(tracked) })], target);
    if (a) out.push(`${rows[n - 1][0]} ${a.kind} ${a.price}`);
  }
  return out;
}

describe('replaying real histories', () => {
  it('a LEGO set that swings between R439 and R1 299: only the target hits', () => {
    expect(replay(LEGO, 590, '2026-09-16')).toEqual(['11-11 target 439', '11-24 target 499']);
  });

  it('without a target, the record low is still heard', () => {
    expect(replay(LEGO, null)).toContain('11-11 drop 439');
  });

  it('a watch that goes in and out of stock far above its target is quiet about it', () => {
    expect(replay(GARMIN, 2849)).toEqual(['10-19 drop 3999', '10-21 drop 2999']);
  });

  it('every dip under the target is heard, and the new lows before it', () => {
    expect(replay(HUAWEI, 284)).toEqual([
      '08-08 drop 399', '10-19 drop 299', '11-15 target 279', '11-21 target 279',
      '11-27 target 199', '12-15 target 279',
    ]);
  });
});

describe('alertFor', () => {
  const base: AlertInput = {
    previous: 1000, current: 900, targetPrice: null, wasInStock: true, inStock: true,
    recentLow: 1000, daysOut: 0,
  };

  it('fires on a price below everything recent', () => {
    expect(alertFor(base)).toBe('drop');
  });

  it('is quiet when it was this cheap a week ago', () => {
    expect(alertFor({ ...base, recentLow: 900 })).toBeNull();
    expect(alertFor({ ...base, recentLow: 850 })).toBeNull();
    expect(alertFor({ ...base, recentLow: 905 })).toBeNull();
  });

  it('fires when a target is crossed, and on every further drop under it', () => {
    expect(alertFor({ ...base, targetPrice: 950 })).toBe('target');
    expect(alertFor({ ...base, previous: 600, current: 500, targetPrice: 700 })).toBe('target');
  });

  it('does not apply the noise rules under a target', () => {
    expect(alertFor({ ...base, previous: 605, current: 600, targetPrice: 700, recentLow: 400 })).toBe('target');
  });

  it('does not nag about a price that has not moved, or rose, under target', () => {
    expect(alertFor({ ...base, previous: 500, current: 500, targetPrice: 600, recentLow: 500 })).toBeNull();
    expect(alertFor({ ...base, previous: 500, current: 550, targetPrice: 700, recentLow: 500 })).toBeNull();
  });

  it('fires on the first reading of a product already under target', () => {
    expect(alertFor({ ...base, previous: null, current: 500, targetPrice: 700, recentLow: null })).toBe('target');
  });

  const back: AlertInput = { ...base, previous: null, current: 900, wasInStock: false, recentLow: 900, daysOut: 5 };

  it('back in stock counts near the target, not far above it', () => {
    expect(alertFor({ ...back, targetPrice: 820 })).toBe('restock');
    expect(alertFor({ ...back, targetPrice: 800 })).toBeNull();
    expect(alertFor({ ...back, targetPrice: 900 })).toBe('target');
  });

  it('back in stock with no target counts once it has been gone 3 days', () => {
    expect(alertFor(back)).toBe('restock');
    expect(alertFor({ ...back, daysOut: 1 })).toBeNull();
    expect(alertFor({ ...back, daysOut: null })).toBe('restock');
  });

  it('back in stock at a new low is still a drop, however far the target', () => {
    expect(alertFor({ ...back, targetPrice: 400, recentLow: 1200 })).toBe('drop');
  });

  it('never alerts on an out-of-stock item or a zeroed price', () => {
    expect(alertFor({ ...base, inStock: false })).toBeNull();
    expect(alertFor({ ...base, current: 0 })).toBeNull();
  });
});

describe('worthwhileDrop', () => {
  it.each([
    [1000, 900, true], [7000, 6997, false], [20000, 19950, false], [200, 175, true],
    [69, 55, true], [69, 64, false], [25, 21, false], [100, 100, false], [100, 120, false], [0, 5, false],
  ])('%d to %d: %s', (from, to, yes) => {
    expect(worthwhileDrop(from, to)).toBe(yes);
  });
});

describe('judge', () => {
  it('says nothing about a price that was there when the track was made', () => {
    expect(judge([offer([['12-01', 500]], { since: Date.parse('2026-12-02') })], 900)).toBeNull();
    expect(judge([], 900)).toBeNull();
  });

  it('counts a price still in force at the start of the window', () => {
    // R500 from June until 1 December, a rise, then "down" to R600.
    expect(judge([offer([['06-01', 500], ['12-01', 900], ['12-20', 600]])], null)).toBeNull();
    // R500 ended before the window began: R600 is the best in 30 days.
    const a = judge([offer([['06-01', 500], ['10-01', 900], ['12-20', 600]])], null) as Alert;
    expect([a.kind, a.prev, a.lowestInDays]).toEqual(['drop', 900, 30]);
  });

  it('claims no more days than it has watched', () => {
    expect(judge([offer([['12-10', 900], ['12-20', 600]])], null)?.lowestInDays).toBe(10);
  });

  it('ignores a price nobody could buy at', () => {
    expect(judge([offer([['12-01', 900], ['12-05', 500, false], ['12-06', 900], ['12-20', 600]])], null)?.kind)
      .toBe('drop');
  });

  const pnp = (rows: Row[], since = '2026-01-01') =>
    offer(rows, { productId: 'pnp', linked: true, since: Date.parse(since) });

  it('names the cheapest shop', () => {
    const a = judge([offer([['11-01', 1000]]), pnp([['11-01', 1100], ['12-20', 800]])], null);
    expect([a?.productId, a?.price, a?.prev]).toEqual(['pnp', 800, 1000]);
  });

  it('is quiet when a dearer shop drops but stays dearer', () => {
    expect(judge([offer([['11-01', 700]]), pnp([['11-01', 1100], ['12-20', 800]])], null)).toBeNull();
  });

  it('hears two shops dropping in the same run', () => {
    // One insert, one timestamp: neither new price may pass for the old one.
    const a = judge([
      offer([['11-01', 1000], ['12-20', 850]]), pnp([['11-01', 1000], ['12-20', 800]]),
    ], null);
    expect([a?.kind, a?.productId, a?.prev]).toEqual(['drop', 'pnp', 1000]);
  });

  it('confirming a cheaper shop is not a drop, and its older prices are not this record', () => {
    expect(judge([offer([['11-01', 1000]]), pnp([['12-01', 700]], '2026-12-10')], null)).toBeNull();
    const a = judge([
      offer([['11-01', 1000], ['12-20', 800]]),
      pnp([['11-25', 600], ['12-05', 1200]], '2026-12-10'),
    ], null);
    expect(a?.kind).toBe('drop');
  });

  it('is keyed on the change, whichever order the shops come in', () => {
    const a = offer([['11-01', 1000], ['12-20', 850]]);
    const b = pnp([['11-01', 1000], ['12-20', 800]]);
    expect(judge([a, b], null)?.event.id).toBe(judge([b, a], null)?.event.id);
  });
});
