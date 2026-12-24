// The advice on a card, held to seven real price histories.
import { describe, expect, it } from 'vitest';
import {
  advise, daily, drift, drops, facts, habit, reached, targetChoices, targetNote, usualPrice, wasNever, type Advice,
} from '../insight';
import { shortLived } from '../../../supabase/functions/notify-pricewatch/habit';
import { judge, POINTS_PER_PRODUCT } from '../../../supabase/functions/notify-pricewatch/alert';
import { adviceFor, byAdvice, checkedLabel, headline } from '../compare';
import { stats } from '../price';
import type { PricePoint, TrackedProduct } from '../config';
import { EARBUDS, HUMIDIFIER, LEGO, LIGHT, MONITOR, PHONE, WATCH } from './histories';

const NOW = new Date('2026-12-24T18:00:00Z');
const DAY = 86400000;
const ALL = { EARBUDS, HUMIDIFIER, LEGO, LIGHT, MONITOR, PHONE, WATCH };
/** formatRand groups with U+00A0; these read better with a space. */
const plain = (s: string | null | undefined) => (s ?? '').replace(/\u00a0/g, ' ');
const ago = (days: number, price: number, inStock = true, listingPrice: number | null = null): PricePoint => ({
  at: new Date(NOW.getTime() - days * DAY).toISOString(), price, listingPrice, inStock, stockStatus: null,
});

describe('advise, on 24 December 2026', () => {
  const said = (p: PricePoint[]) => { const a = advise(p, NOW); return plain(`${a.label}: ${a.reason}`); };
  it('says what each record supports', () => {
    expect(said(HUMIDIFIER)).toBe('Good time to buy: The lowest in 59 days of watching.');
    expect(said(LEGO)).toBe('Better to wait: It was cheaper on 51 of the 54 days it was in stock lately.');
    expect(said(PHONE)).toBe('Better to wait: It was cheaper on 55 of the last 60 days.');
    expect(said(MONITOR)).toBe('A bit high: R100 more than it usually costs.');
    expect(said(EARBUDS)).toBe('Fair price: About what it usually costs.');
    expect(said(LIGHT)).toBe('Fair price: About what it usually costs.');
    expect(said(WATCH)).toBe('Out of stock: Gone for 12 days. The last price was R3 250.');
  });
});

describe('advise, replayed over every day of the record', () => {
  // Each day's advice from only what was known then, against the lowest price
  // it could really be bought at in the 30 days after.
  const tally: Record<string, boolean[]> = {};
  for (const p of Object.values(ALL)) {
    for (let d = Date.parse('2026-08-10T05:00:00Z'); d + 30 * DAY <= NOW.getTime(); d += DAY) {
      const known = p.filter(x => Date.parse(x.at) <= d);
      if (known.length === 0) continue;
      const { call } = advise(known, new Date(d));
      const after = daily(p, new Date(d + 31 * DAY), 30).filter(x => x.inStock).map(x => x.price);
      if (after.length) (tally[call] ??= []).push(Math.min(...after) <= known.at(-1)!.price * 0.95);
    }
  }
  const cheaperLater = (c: Advice['call']) => tally[c].filter(Boolean).length / tally[c].length;

  it('waiting paid off mostly when it said wait, and mostly not when it said buy', () => {
    expect(tally.wait.length).toBeGreaterThan(30);
    expect(tally.buy.length).toBeGreaterThan(80);
    expect(cheaperLater('wait')).toBeGreaterThan(0.75);
    expect(cheaperLater('buy')).toBeLessThan(0.4);
  });
});

describe('advise, at its edges', () => {
  it('concludes nothing from less than two weeks', () => {
    expect(advise([], NOW).call).toBe('learning');
    expect(advise([ago(3, 100)], NOW)).toMatchObject({ call: 'learning', reason: '11 more days of prices before this one can be judged.' });
    expect(advise([ago(13.5, 100), ago(1, 50)], NOW).call).toBe('learning');
  });
  it('a price that never moved is fair, not a bargain', () => {
    expect(advise([ago(40, 100)], NOW)).toMatchObject({ call: 'fair', reason: 'About this price for all 40 days watched.' });
  });
  it('a price that settled at its lowest weeks ago is simply the price', () => {
    expect(advise([ago(120, 200), ago(50, 100)], NOW).call).toBe('fair');
  });
  it('a real drop is a good time to buy', () => {
    expect(advise([ago(90, 200), ago(1, 150)], NOW).call).toBe('buy');
    expect(advise([ago(90, 200), ago(1, 195)], NOW).call).toBe('fair');
  });
  it('never calls something out of stock a good buy', () => {
    expect(advise([ago(90, 200), ago(1, 100, false)], NOW).call).toBe('out');
    expect(advise([ago(90, 200), ago(0.2, 100, false)], NOW).reason).toMatch(/^Went out of stock today/);
  });
  it('an out-of-stock price is not one it was cheaper at', () => {
    const p = [ago(60, 200), ago(40, 100, false), ago(20, 200)];
    expect(advise(p, NOW).call).toBe('fair');
    expect(stats(p, NOW).lowest).toBe(200);
  });
});

describe('habits', () => {
  it("finds the LEGO set's one-day specials", () => {
    expect(habit(LEGO, NOW)).toMatchObject({ times: 7, price: 609, days: 1 });
    expect(plain(facts(LEGO, LEGO, 'Takealot', NOW)[0]))
      .toBe('7 price drops so far, usually to about R609 and for just a day. Last on 14 Dec.');
  });
  it('says when a special is running, and that they do not last', () => {
    const on = new Date('2026-12-14T10:00:00Z');
    const then = LEGO.filter(p => Date.parse(p.at) <= on.getTime());
    expect(facts(then, then, 'Takealot', on)[0]).toBe('Its price drops usually last just a day, so this one may not stay.');
  });
  it('the alerts that say so are the short drops, and only those', () => {
    // Every morning's run, 30 minutes after the sync, as the notifier sees it.
    const said: string[] = []; const plainAlerts: string[] = [];
    for (const [name, p] of Object.entries(ALL)) {
      for (let d = Date.parse('2026-08-02T04:35:00Z'); d <= NOW.getTime(); d += DAY) {
        const known = p.filter(x => Date.parse(x.at) <= d);
        // It alerts on the morning of a change, not on the days after.
        if (!known.length || d - Date.parse(known.at(-1)!.at) > DAY) continue;
        const rows = known.map((x, id) => ({ id, captured_at: x.at, price: x.price, in_stock: x.inStock }))
          .reverse().slice(0, POINTS_PER_PRODUCT);
        const a = judge([{ productId: 'p', since: 0, linked: false, points: rows }], name === 'LEGO' ? 650 : null);
        if (!a) continue;
        const lasts = shortLived(known, new Date(d));
        const line = `${name} ${new Date(d).toISOString().slice(5, 10)} ${a.price}`;
        (lasts ? said : plainAlerts).push(lasts ? `${line} ${lasts}` : line);
      }
    }
    expect(said).toEqual([
      'LEGO 11-24 499 just a day', 'LEGO 12-01 649 just a day', 'LEGO 12-08 609 just a day', 'LEGO 12-14 639 just a day',
    ]);
    expect(plainAlerts.length).toBeGreaterThan(5);
  });
  it('says nothing once the drop is over, or with no habit', () => {
    expect(shortLived(LEGO, NOW)).toBeNull();
    expect(shortLived(HUMIDIFIER, NOW)).toBeNull();
    expect(shortLived([], NOW)).toBeNull();
  });
  it('going in and out of stock is not a run of drops', () => {
    expect(drops(WATCH, NOW)).toHaveLength(1);
    expect(habit(WATCH, NOW)).toBeNull();
  });
  it('two drops are not a habit', () => expect(habit(EARBUDS, NOW)).toBeNull());
  it('sees a price climbing, and not a flat one', () => {
    expect(drift(PHONE, NOW)?.up).toBe(true);
    expect(drift(EARBUDS, NOW)?.up).toBe(false);
    expect(drift(MONITOR, NOW)).toBeNull();
  });
});

describe('the "was" price', () => {
  it('is called out only when the record never saw it', () => {
    expect(plain(wasNever(MONITOR, 'Takealot', NOW))).toBe('Takealot says it was R2 949. In 109 days it has never cost more than R2 249.');
    expect(wasNever(LIGHT, 'Takealot', NOW)).toContain('never');
    // It really did cost R499.
    expect(wasNever(HUMIDIFIER, 'Takealot', NOW)).toBeNull();
    expect(wasNever(PHONE, 'Takealot', NOW)).toBeNull();
  });
  it('says nothing from under a month', () => {
    expect(wasNever([ago(20, 100, true, 300)], 'Takealot', NOW)).toBeNull();
  });
});

describe('alert prices', () => {
  it('counts days, today included', () => {
    expect(reached(LEGO, 590, NOW)).toMatchObject({ days: 3, of: 140 });
    expect(reached([ago(10, 100), ago(0.1, 80)], 90, NOW).days).toBe(1);
  });
  it('offers what has really happened, always under today', () => {
    expect(targetChoices(LEGO, NOW).map(c => `${c.label} ${c.value} ${c.sub}`)).toEqual([
      'Usual special 609 seen on 5 days', 'Lowest seen 439 seen on 1 day', '10% off 1169 seen on 132 days',
    ]);
    for (const p of Object.values(ALL)) {
      for (const c of targetChoices(p, NOW)) expect(c.value).toBeLessThan(p.at(-1)!.price);
    }
    expect(targetChoices([ago(1, 1000)], NOW).map(c => c.value)).toEqual([900, 800]);
    expect(targetChoices([], NOW)).toEqual([]);
  });
  it('says when an alert price has never been seen', () => {
    expect(targetNote(15793, PHONE, NOW)).toMatchObject({ never: true });
    expect(plain(targetNote(15793, PHONE, NOW)?.text)).toBe('Not once this low in 122 days. The lowest was R17 548.');
    expect(targetNote(590, LEGO, NOW)).toMatchObject({ never: false });
    expect(plain(targetNote(400, EARBUDS, NOW)?.text)).toMatch(/^Today's R299 is already there/);
  });
});

describe('the card and the page', () => {
  const item = (history: PricePoint[], o: { target?: number; checked?: string; gone?: string } = {}): TrackedProduct => {
    const product = {
      id: 'p', retailer: 'takealot', externalId: 'x', title: 't', brand: null, imageUrl: null, url: null,
      lastCheckedAt: o.checked ?? '2026-12-24T04:05:02Z', delistedAt: o.gone ?? null, hasVariants: false,
    };
    return {
      track: { id: 't', productId: 'p', targetPrice: o.target ?? null, enabled: true, createdAt: '2026-08-01T00:00:00Z' },
      product, history,
      offers: [{ linkId: null, status: 'tracked', reason: null, decidedAt: null, product, history }],
    };
  };
  it('an old price is never called a good one', () => {
    expect(adviceFor(item(HUMIDIFIER, { checked: '2026-12-20T04:05:00Z' }), NOW)).toMatchObject({ label: 'Not checked lately', call: 'learning' });
    expect(adviceFor(item(HUMIDIFIER, { gone: '2026-12-23T04:05:00Z' }), NOW)).toMatchObject({ label: 'No longer listed', call: 'out' });
  });
  it('under your own target is always a buy, but not out of stock', () => {
    expect(adviceFor(item(EARBUDS, { target: 299 }), NOW)).toMatchObject({ call: 'buy', label: 'Under your target' });
    expect(adviceFor(item(WATCH, { target: 3500 }), NOW).call).toBe('out');
  });
  it('puts what to buy first and what cannot be bought last', () => {
    const order = byAdvice([item(WATCH), item(LEGO), item(LIGHT), item(HUMIDIFIER), item(EARBUDS, { target: 299 })], NOW);
    expect(order.map(o => o.advice.label)).toEqual(['Under your target', 'Good time to buy', 'Fair price', 'Better to wait', 'Out of stock']);
  });
  it('says the day in one line', () => {
    expect(headline(['buy', 'fair'])).toBe('1 good buy today');
    expect(headline(['buy', 'buy'])).toBe('2 good buys today');
    expect(headline(['wait', 'learning'])).toBe('Nothing to rush for today');
    expect(headline(['learning'])).toBe('Learning your prices');
  });
  it('gives the time of the check in South Africa', () => {
    expect(checkedLabel([item(LEGO)], NOW)).toBe('today 06:05');
    expect(checkedLabel([item(LEGO)], new Date('2026-12-24T22:30:00Z'))).toBe('24 Dec 06:05');
    expect(checkedLabel([], NOW)).toBeNull();
  });
  it('one usual price everywhere', () => {
    expect(usualPrice(MONITOR, NOW)).toBe(2149);
    // By days, not by rows: a one-day special does not move it.
    expect(usualPrice([ago(90, 1000), ago(2, 500), ago(1, 1000)], NOW)).toBe(1000);
    expect(usualPrice([ago(1, 50)], NOW)).toBe(50);
    expect(usualPrice([], NOW)).toBeNull();
  });
});
