import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import {
  change, formatRand, lowestMarker,
  parseTakealotId, priceOn, shortDate, sparkline, stats,
  historyEntries, historyChart, scrubAt, dayLabel, heldLabel,
} from '../price';
import type { PricePoint } from '../config';

const NOW = new Date('2026-08-01T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86400000).toISOString();

function pt(days: number, price: number, extra: Partial<PricePoint> = {}): PricePoint {
  return {
    at: daysAgo(days), price, listingPrice: null, inStock: true, stockStatus: null, ...extra,
  };
}

describe('formatRand', () => {
  it('shows whole rands without decimals', () => {
    expect(formatRand(654)).toBe('R654');
  });

  it('groups thousands the South African way, with a non-breaking space', () => {
    // Written as an escape on purpose: en-ZA groups with U+00A0, which is
    // invisible in source and would otherwise look like a plain space to the
    // next person to edit this line. The nbsp is wanted — it stops "R12"
    // wrapping away from "999" at the end of a line.
    expect(formatRand(12999)).toBe('R12\u00a0999');
  });

  it('shows cents only when they exist, with a comma separator', () => {
    // en-ZA convention: R99,50 — not the R99.50 an en-GB habit would produce.
    expect(formatRand(99.5)).toBe('R99,50');
  });

  it('groups millions as well as thousands', () => {
    expect(formatRand(1234567)).toBe('R1\u00a0234\u00a0567');
  });

  it('does not depend on the host locale', () => {
    // The value must be identical whatever Intl would do here: this same
    // string is produced in the browser, in Node under test, and in Deno for
    // push text. toLocaleString('en-ZA') disagrees across all three.
    expect(formatRand(1749)).toBe('R1\u00a0749');
    expect(formatRand(1749)).not.toContain(',');
  });

  it('keeps the minus outside the R', () => {
    expect(formatRand(-250)).toBe('-R250');
  });

  it('rounds cents rather than truncating a near-whole value', () => {
    expect(formatRand(99.999)).toBe('R100');
  });

  it('renders missing prices as a dash rather than R0', () => {
    expect(formatRand(null)).toBe('—');
    expect(formatRand(undefined)).toBe('—');
    expect(formatRand(NaN)).toBe('—');
  });
});

describe('priceOn', () => {
  const points = [pt(60, 1000), pt(30, 800), pt(5, 900)];

  it('reads the series as steps, not a slope', () => {
    // 20 days ago the price was 800 — the value set 30 days ago still stood.
    expect(priceOn(points, daysAgo(20))).toBe(800);
  });

  it('returns null before the first observation', () => {
    expect(priceOn(points, daysAgo(90))).toBeNull();
  });

  it('holds the last price up to now', () => {
    expect(priceOn(points, daysAgo(0))).toBe(900);
  });

  it('is unfazed by unsorted input', () => {
    expect(priceOn([pt(5, 900), pt(60, 1000), pt(30, 800)], daysAgo(20))).toBe(800);
  });
});

describe('stats', () => {
  it('handles a single observation without dividing by zero', () => {
    const s = stats([pt(3, 750)], NOW);
    expect(s.current).toBe(750);
    expect(s.observations).toBe(1);
  });

  it('is empty, not thrown, for no data', () => {
    expect(stats([], NOW).current).toBeNull();
  });
});

describe('stats: when the low was set', () => {
  it('reports the date the lowest price was observed', () => {
    const s = stats([pt(90, 1000), pt(30, 700), pt(5, 900)], NOW);
    expect(s.lowest).toBe(700);
    expect(s.lowestAt).toBe(daysAgo(30));
  });

  it('keeps the first date when the low is matched again later', () => {
    // A price dipping back to an old record has not set a new one, and dating
    // it today would claim a drop that did not happen.
    const s = stats([pt(90, 700), pt(30, 900), pt(5, 700)], NOW);
    expect(s.lowestAt).toBe(daysAgo(90));
  });

  it('has no date when there is no data', () => {
    expect(stats([], NOW).lowestAt).toBeNull();
  });
});

describe('historyEntries', () => {
  it('lists every change newest first, with how long each price held', () => {
    const h = historyEntries([pt(30, 2299), pt(21, 2099), pt(9, 2199)], NOW);
    expect(h.map(e => e.price)).toEqual([2199, 2099, 2299]);
    expect(h.map(e => Math.round(e.heldDays))).toEqual([9, 12, 9]);
    expect(h[0].current).toBe(true);
    expect(h[0].change?.delta).toBe(100);
    expect(h[1].change?.delta).toBe(-200);
    expect(h[2].change).toBeNull();
  });

  it('marks the record low once, where it was first reached', () => {
    const h = historyEntries([pt(30, 2299), pt(21, 2099), pt(15, 2199), pt(9, 2099)], NOW);
    expect(h.filter(e => e.isLow).map(e => Math.round((NOW.getTime() - Date.parse(e.at)) / 86400000)))
      .toEqual([21]);
  });

  it('calls nothing a record when the price has never moved', () => {
    const h = historyEntries([pt(21, 3799)], NOW);
    expect(h).toHaveLength(1);
    expect(h[0].isLow).toBe(false);
    expect(Math.round(h[0].heldDays)).toBe(21);
  });

  it('shows going out of stock and coming back as their own lines', () => {
    const h = historyEntries([
      pt(30, 999), pt(20, 999, { inStock: false }), pt(10, 999, { inStock: true }),
    ], NOW);
    expect(h.map(e => e.stock)).toEqual(['back', 'out', null]);
    expect(h.every(e => e.change === null)).toBe(true);
  });

  it('folds rows where nothing changed into the one before', () => {
    const h = historyEntries([pt(30, 500), pt(20, 500), pt(10, 450)], NOW);
    expect(h.map(e => e.price)).toEqual([450, 500]);
    expect(Math.round(h[1].heldDays)).toBe(20);
  });
});

describe('historyChart', () => {
  it('scales to take in the target, so its line sits at the right height', () => {
    const c = historyChart([pt(30, 4000), pt(10, 3800)], NOW, 3000)!;
    expect(c.lo).toBe(3000);
    expect(c.hi).toBe(4000);
    expect(c.targetY).toBe(1);
    // The line itself ends at today's price, a fifth of the way up from the
    // target: 1 - (3800-3000)/(4000-3000) = 0.2.
    const end = c.line[c.line.length - 1];
    expect(end.x).toBe(1);
    expect(end.y).toBeCloseTo(0.2, 9);
  });

  it('gives a price that never moved a scale with room around it', () => {
    const c = historyChart([pt(21, 3799)], NOW)!;
    expect(c.lo).toBeLessThan(3799);
    expect(c.hi).toBeGreaterThan(3799);
    for (const p of c.line) expect(p.y).toBeCloseTo(0.5, 9);
    expect(c.low).toBeNull();
  });

  it('marks where the record low was first set', () => {
    const c = historyChart([pt(40, 1000), pt(20, 800), pt(10, 900)], NOW)!;
    expect(c.low).toEqual({ x: 0.5, y: 1 });
  });

  it('draws nothing with no history, or a reading taken just now', () => {
    expect(historyChart([], NOW)).toBeNull();
    expect(historyChart([pt(0, 100)], NOW)).toBeNull();
  });
});

describe('scrubAt', () => {
  const pts = [pt(30, 2299), pt(20, 2099, { inStock: false }), pt(10, 2199)];

  it('reads the price in force at that moment, never an in-between', () => {
    expect(scrubAt(pts, 0, NOW)?.price).toBe(2299);
    // 15 of 30 days in: the R2 099 set 20 days ago still holds.
    expect(scrubAt(pts, 0.5, NOW)).toMatchObject({ price: 2099, inStock: false });
    expect(scrubAt(pts, 1, NOW)).toMatchObject({ price: 2199, inStock: true });
  });

  it('clamps a finger dragged past either end', () => {
    expect(scrubAt(pts, -1, NOW)?.price).toBe(2299);
    expect(scrubAt(pts, 2, NOW)?.price).toBe(2199);
  });
});

describe('dayLabel and heldLabel', () => {
  it('adds the year only when it is not this year', () => {
    expect(dayLabel('2026-07-20T10:00:00Z', NOW)).toBe('20 Jul');
    expect(dayLabel('2025-07-20T10:00:00Z', NOW)).toBe('20 Jul 2025');
  });

  it('reads whole days, and says when it was less than one', () => {
    expect(heldLabel(0.4)).toBe('less than a day');
    expect(heldLabel(1.7)).toBe('1 day');
    expect(heldLabel(9.2)).toBe('9 days');
  });
});

describe('lowestMarker', () => {
  it('puts the marker on the floor of the scale, at the right moment', () => {
    // Half-way along a 100-day span, and y=1 because the low defines the
    // bottom of the chart's range.
    const m = lowestMarker([pt(100, 1000), pt(50, 800), pt(10, 900)], NOW);
    expect(m?.y).toBe(1);
    expect(m?.x).toBeCloseTo(0.5, 2);
  });

  it('marks no record on a single reading, though the line is drawn', () => {
    expect(lowestMarker([pt(3, 750)], NOW)).toBeNull();
    expect(lowestMarker([], NOW)).toBeNull();
  });

  it('pins a flat series to the middle, like the line it sits on', () => {
    expect(lowestMarker([pt(60, 500), pt(20, 500)], NOW)?.y).toBe(0.5);
  });
});

describe('shortDate', () => {
  it('is a South African calendar day', () => {
    // 00:30 UTC is already the next day in Johannesburg.
    expect(shortDate('2026-09-14T22:30:00Z')).toBe('15 Sep');
  });
});

describe('change', () => {
  it('reports a drop as negative', () => {
    const c = change(1000, 750);
    expect(c.pct).toBeCloseTo(-25);
    expect(c.direction).toBe('down');
  });

  it('does not divide by zero when the old price was zero', () => {
    const c = change(0, 500);
    expect(Number.isFinite(c.pct)).toBe(true);
    expect(c.delta).toBe(500);
  });
});

describe('sparkline', () => {
  it('draws steps, holding each price until the next reading', () => {
    const pts = sparkline([pt(30, 1000), pt(15, 500)], NOW);
    // Every segment is either horizontal or vertical, never diagonal.
    for (let i = 1; i < pts.length; i++) {
      const flat = pts[i].y === pts[i - 1].y;
      const vertical = pts[i].x === pts[i - 1].x;
      expect(flat || vertical).toBe(true);
    }
  });

  it('reaches the right edge so the line ends at today', () => {
    const pts = sparkline([pt(30, 1000), pt(15, 500)], NOW);
    expect(pts[pts.length - 1].x).toBe(1);
  });

  it('puts the cheapest price at the bottom of the box', () => {
    const pts = sparkline([pt(30, 1000), pt(15, 500)], NOW);
    expect(Math.max(...pts.map(p => p.y))).toBe(1); // y=1 is the bottom
  });

  it('draws a single reading as a flat line to today', () => {
    // The sync writes only on change, so one row is a price that has held.
    expect(sparkline([pt(5, 100)], NOW)).toEqual([{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]);
  });

  it('returns nothing to draw for no points, or a reading taken just now', () => {
    expect(sparkline([], NOW)).toEqual([]);
    expect(sparkline([pt(0, 100)], NOW)).toEqual([]);
  });

  it('pins a flat series to the middle instead of dividing by zero', () => {
    const pts = sparkline([pt(30, 700), pt(10, 700)], NOW);
    expect(pts.every(p => p.y === 0.5)).toBe(true);
  });
});

describe('parseTakealotId', () => {
  it('pulls the id out of a product URL', () => {
    expect(parseTakealotId('https://www.takealot.com/some-slug/PLID100228371'))
      .toBe('PLID100228371');
  });

  it('handles a URL with query junk appended', () => {
    expect(parseTakealotId('https://www.takealot.com/x/PLID12345?src=share'))
      .toBe('PLID12345');
  });

  it('accepts a bare numeric id', () => {
    expect(parseTakealotId('100228371')).toBe('PLID100228371');
  });

  it('rejects anything it cannot identify rather than guessing', () => {
    expect(parseTakealotId('samsung ssd')).toBeNull();
    expect(parseTakealotId('')).toBeNull();
    expect(parseTakealotId('https://www.takealot.com/')).toBeNull();
  });
});

describe('the notifier formats money the same way the app does', () => {
  // The edge function cannot import from src/, so notify-pricewatch carries
  // its own copy of formatRand. The file says to keep the two in step; this
  // reads the deployed copy of record out of the source and checks that it
  // does, because a push disagreeing with the card it refers to reads as the
  // app lying about a price.
  const src = readFileSync(
    new URL('../../../supabase/functions/notify-pricewatch/index.ts', import.meta.url),
    'utf8',
  );
  const body = src.match(/function rand\(v: number\): string \{[\s\S]*?\n\}/)?.[0];

  it('still has a rand() to compare against', () => {
    expect(body).toBeTruthy();
  });

  // Strip the TS annotations so the function can be evaluated here.
  const notifierRand = new Function(
    `${body!.replace(/: number/g, '').replace(/: string/g, '')}; return rand;`,
  )() as (v: number) => string;

  it.each([0, 5, 99.99, 100, 749.5, 1749.99, 1750, 12345.67, 999999.99, 1000000])(
    'agrees with formatRand for %p',
    (v) => {
      // The one deliberate difference: the notifier groups with a plain space
      // because some Android shades render U+00A0 as a box.
      expect(notifierRand(v)).toBe(formatRand(v).replace(/ /g, ' '));
    },
  );

  it('shows cents when they exist rather than rounding them away', () => {
    expect(notifierRand(1749.99)).toBe('R1 749,99');
    expect(notifierRand(1750)).toBe('R1 750');
  });
});
