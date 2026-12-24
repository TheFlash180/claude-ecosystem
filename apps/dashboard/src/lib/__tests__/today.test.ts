import { describe, expect, it } from 'vitest';
import {
  addDays, babyCard, bestPrice, buildToday, cookCard, daysBetween, elapsedText, feedCards, formatRand,
  marvelCard, missingLine, priceCard, quietLine, relativeDay, renewalCards, sportCards, trainingCard,
  type BabyRow, type PriceOffer, type TodayInput,
} from '../today';

const TODAY = '2026-09-09'; // a Wednesday
const NOW = Date.parse('2026-09-09T08:00:00Z');
const HOUR = 3600_000;

const fixture = (over: Partial<Parameters<typeof sportCards>[0][number]> = {}) => ({
  competition: "Rugby's Greatest Rivalry · Test 4",
  home: 'Springboks', away: 'All Blacks',
  homeFlag: '🇿🇦', awayFlag: '🇳🇿',
  date: '2026-09-12T20:00:00+00:00', result: null,
  ...over,
});

describe('daysBetween', () => {
  it('counts whole calendar days', () => {
    expect(daysBetween('2026-09-09', '2026-09-12')).toBe(3);
    expect(daysBetween('2026-09-12', '2026-09-09')).toBe(-3);
    expect(daysBetween('2026-09-09', '2026-09-09')).toBe(0);
  });
});

describe('relativeDay', () => {
  it('names the near days', () => {
    expect(relativeDay('2026-09-09', TODAY)).toBe('Today');
    expect(relativeDay('2026-09-10', TODAY)).toBe('Tomorrow');
  });

  it('uses the weekday name inside the week', () => {
    expect(relativeDay('2026-09-12', TODAY)).toBe('Saturday');
  });

  it('counts days once the weekday would be ambiguous', () => {
    expect(relativeDay('2026-09-21', TODAY)).toBe('in 12 days');
  });
});

describe('formatRand', () => {
  it('groups thousands with a non-breaking space, matching price-watch', () => {
    // U+00A0 spelled out rather than typed, so a plain space can never sneak
    // in and make the assertion look right while comparing different strings.
    expect(formatRand(4499)).toBe('R4\u00a0499');
    expect(formatRand(17972)).toBe('R17\u00a0972');
    expect(formatRand(269)).toBe('R269');
  });
});

describe('addDays', () => {
  it('crosses a month', () => {
    expect(addDays('2026-08-30', 3)).toBe('2026-09-02');
  });
});

describe('sportCards', () => {
  const cards = (...events: ReturnType<typeof fixture>[]) => sportCards(events, TODAY, NOW);

  it('reads as the fixture and when it is, in SAST', () => {
    const [card] = cards(fixture());
    expect(card.headline).toBe('🇿🇦\u00a0Springboks vs 🇳🇿\u00a0All Blacks');
    expect(card.when).toBe('Saturday 22:00'); // 20:00 UTC in Johannesburg
  });

  it('drops the "vs" half for a one-sided event like a grand prix', () => {
    expect(cards(fixture({ home: 'Spanish Grand Prix', homeFlag: null, away: null, awayFlag: null }))[0].headline)
      .toBe('Spanish Grand Prix');
  });

  it('shows a match up to a week away and no further', () => {
    expect(cards(fixture({ date: '2026-09-16T15:00:00Z' }))).toHaveLength(1);
    expect(cards(fixture({ date: '2026-09-17T07:10:00Z' }))).toEqual([]);
    expect(cards(fixture({ date: '2027-07-10T07:10:00Z' }))).toEqual([]);
    expect(cards()).toEqual([]);
  });

  it('keeps a match on screen while it is played, with the next one after it', () => {
    const now = new Date(NOW - 30 * 60_000).toISOString();
    const later = new Date(NOW + 5 * HOUR).toISOString();
    expect(cards(fixture({ date: later }), fixture({ date: now })).map(c => c.when))
      .toEqual(['On now', 'Today 15:00']);
  });

  it('names only the day while the time is not confirmed, and never says it is on', () => {
    expect(cards(fixture({ date: '2026-09-12T10:00:00Z', timeTbc: true }))[0].when).toBe('Saturday');
    expect(cards(fixture({ date: new Date(NOW - HOUR).toISOString(), timeTbc: true }))).toEqual([]);
  });

  it('lets it go once it has a result, or two hours after the start', () => {
    expect(cards(fixture({ date: new Date(NOW - HOUR).toISOString(), result: 'W 32-17' }))).toEqual([]);
    expect(cards(fixture({ date: new Date(NOW - 2 * HOUR).toISOString() }))).toEqual([]);
  });
});

describe('renewalCards', () => {
  it('shows what is due within two weeks or late, soonest first', () => {
    const cards = renewalCards([
      { kind: 'disc', subject: 'Polo', date: '2026-09-18' },
      { kind: 'service', subject: 'Polo', date: '2026-09-24' },
      { kind: 'licence', subject: 'Sam', date: '2026-09-08' },
    ], TODAY);
    expect(cards.map(c => `${c.headline} | ${c.when}`)).toEqual([
      "Sam: driver's licence expired | 1 day ago",
      'Polo: licence disc expires | in 9 days',
    ]);
  });

  it('names today and tomorrow, and counts the last day of the window', () => {
    const when = (date: string) => renewalCards([{ kind: 'service', subject: 'Polo', date }], TODAY)[0]?.when;
    expect(when('2026-09-09')).toBe('Today');
    expect(when('2026-09-10')).toBe('Tomorrow');
    expect(when('2026-09-23')).toBe('in 14 days');
  });
});

describe('bestPrice', () => {
  const offer = (over: Partial<PriceOffer> = {}): PriceOffer => ({
    price: 500, inStock: true, checkedAt: new Date(NOW - 4 * HOUR).toISOString(), delisted: false, ...over,
  });

  it('is the cheapest shop that has it', () => {
    expect(bestPrice([offer(), offer({ price: 450 }), offer({ price: 100, inStock: false })], NOW)).toBe(450);
  });

  it('leaves out a shop not read lately, a delisted one and a zero', () => {
    expect(bestPrice([
      offer({ price: 1, checkedAt: new Date(NOW - 49 * HOUR).toISOString() }),
      offer({ price: 2, checkedAt: null }), offer({ price: 3, delisted: true }), offer({ price: 0 }),
    ], NOW)).toBeNull();
  });

  describe('priceCard', () => {
    const row = (title: string, price: number, target: number | null) => ({ title, target, offers: [offer({ price })] });

    it('counts a price at the target and not one above it', () => {
      expect(priceCard([row('LEGO', 590, 590)], NOW)).toMatchObject({ headline: 'LEGO', when: 'R590', detail: 'At your target' });
      expect(priceCard([row('LEGO', 591, 590)], NOW)).toBeNull();
    });

    it('says nothing without a target or with nothing in stock', () => {
      expect(priceCard([row('LEGO', 1, null)], NOW)).toBeNull();
      expect(priceCard([{ title: 'LEGO', target: 590, offers: [offer({ inStock: false })] }], NOW)).toBeNull();
      expect(priceCard([], NOW)).toBeNull();
    });

    it('leads with the one furthest under and counts the rest', () => {
      expect(priceCard([row('Dell', 1900, 1994), row('LEGO', 439, 590)], NOW))
        .toMatchObject({ headline: 'LEGO', detail: 'At your target, and 1 more' });
    });
  });
});

describe('marvelCard', () => {
  const t = (releaseDate: string, mediaType = 'movie') => marvelCard([{ title: 'X', releaseDate, mediaType }], TODAY);

  it('shows a release up to two weeks away', () => {
    expect(t('2026-09-11')).toMatchObject({ when: 'Friday', detail: 'Film' });
    expect(t('2026-09-23', 'show')).toMatchObject({ when: 'in 14 days', detail: 'Series' });
    expect(t('2026-09-24')).toBeNull();
    expect(marvelCard([], TODAY)).toBeNull();
  });

  // The query's bound was once a day early between midnight and 02:00 SAST,
  // and the card called a film from yesterday the next one.
  it('never shows one that is already out', () => {
    expect(t('2026-09-08')).toBeNull();
  });
});

describe('cookCard', () => {
  const queued = (name: string, daysAgo: number) => ({ name, emoji: null, addedAt: new Date(NOW - daysAgo * 24 * HOUR).toISOString() });

  it('names what was queued this week and counts the rest', () => {
    expect(cookCard([queued('Stew', 1), queued('Lasagne', 2), queued('Malva pudding', 3)], NOW)?.headline)
      .toBe('Stew, Lasagne +1');
  });

  it('drops what has sat there longer', () => {
    expect(cookCard([queued('Crunchies', 55), queued('Stew', 6)], NOW)?.headline).toBe('Stew');
    expect(cookCard([queued('Crunchies', 55)], NOW)).toBeNull();
    expect(cookCard([], NOW)).toBeNull();
  });
});

describe('trainingCard', () => {
  const twenty = { title: 'Twenty', weeks: 12, startedOn: '2026-08-17', dayLabels: ['Cindy', 'Legs & Glutes'] };

  it('derives the week from the start date and lists its sessions', () => {
    expect(trainingCard(twenty, TODAY)).toMatchObject({ headline: 'Twenty', when: 'Week 4 of 12', detail: 'Cindy · Legs & Glutes' });
  });

  it('shows through the last day and is gone the day after', () => {
    expect(trainingCard(twenty, '2026-11-08')?.when).toBe('Week 12 of 12');
    expect(trainingCard(twenty, '2026-11-09')).toBeNull();
  });

  it('stays quiet for a programme that has not started', () => {
    expect(trainingCard({ ...twenty, startedOn: '2026-10-01' }, TODAY)).toBeNull();
    expect(trainingCard({ ...twenty, startedOn: null }, TODAY)).toBeNull();
    expect(trainingCard(null, TODAY)).toBeNull();
  });
});

describe('feedCards', () => {
  const feed = (hoursAgo: number, lastError: string | null = null) => ({
    slug: 'sport-watch', app: 'Sport Watch',
    sources: [{
      key: 'f1', label: 'F1 calendar', enabled: true, lastRunAt: null, lastCount: null,
      lastOkAt: new Date(NOW - hoursAgo * HOUR).toISOString(), lastError,
    }],
  });

  it('speaks up only when an app has stopped updating', () => {
    expect(feedCards([feed(5)], NOW)).toEqual([]);
    expect(feedCards([feed(60)], NOW)[0]).toMatchObject({ label: 'Sport Watch', headline: 'F1 calendar is not updating.' });
    expect(feedCards([feed(5, 'HTTP 500')], NOW)).toHaveLength(1);
  });
});

describe('babyCard', () => {
  const baby: BabyRow = { name: null, dueDate: '2026-12-17', weekAnchor: null, readAt: NOW };

  it('counts the weeks and the days to go', () => {
    const card = babyCard(baby, TODAY, NOW);
    // 99 days to the due date, so 181 days pregnant = 25 weeks + 6.
    expect(card?.headline).toBe('Week 25 + 6d');
    expect(card?.detail).toBe('99 days to go');
  });

  it('prefers the clinic anchor for the week count', () => {
    const card = babyCard({ ...baby, weekAnchor: '2026-03-11' }, TODAY, NOW);
    expect(card?.headline).toBe('Week 26');
    expect(card?.detail).toBe('99 days to go'); // countdown stays on the due date
  });

  it('handles the due date arriving and passing', () => {
    expect(babyCard(baby, '2026-12-17')?.detail).toBe('Due today');
    expect(babyCard(baby, '2026-12-20')?.detail).toBe('3 days past the due date');
  });

  it('is absent with no baby row at all', () => {
    expect(babyCard(null, TODAY)).toBeNull();
  });

  describe('after the birth', () => {
    const now = Date.parse('2026-12-20T03:10:00Z');
    const born: BabyRow = { ...baby, name: 'Mia', birthDate: '2026-12-15', readAt: now };
    const left = { feedType: 'breast_left', amountMl: null, startedAt: '2026-12-20T01:00:00Z' } as const;

    it('swaps the countdown for the last feed, to the minute', () => {
      expect(babyCard({ ...born, lastFeed: left }, '2026-12-20', now))
        .toMatchObject({ label: 'Mia', headline: 'Fed 2h 10m ago', detail: 'Left side · right next' });
    });

    it('names a bottle and its amount', () => {
      const lastFeed = { feedType: 'bottle', amountMl: 90, startedAt: '2026-12-20T02:55:00Z' } as const;
      expect(babyCard({ ...born, lastFeed }, '2026-12-20', now))
        .toMatchObject({ headline: 'Fed 15m ago', detail: 'Bottle · 90 ml' });
    });

    it('still renders before the first feed is logged', () => {
      expect(babyCard({ ...born, lastFeed: null }, '2026-12-15', now)?.headline).toBe('No feeds logged yet');
    });

    it('stops counting up once it has not been able to check', () => {
      const card = babyCard({ ...born, lastFeed: left }, '2026-12-20', now + 2 * HOUR);
      expect(card?.headline).toBe('Last known feed 03:00');
      expect(card?.detail).toBe('Not checked since 05:10');
      expect(babyCard({ ...born, lastFeed: null }, '2026-12-20', now + 2 * HOUR)?.headline).toBe('Checking for feeds');
      expect(babyCard({ ...born, lastFeed: left }, '2026-12-21', now + 24 * HOUR)?.headline)
        .toBe('Last known feed 03:00 on 20/12');
    });
  });
});

describe('elapsedText', () => {
  it('keeps minutes past the hour and drops a zero', () => {
    expect(elapsedText(130 * 60000)).toBe('2h 10m ago');
    expect(elapsedText(180 * 60000)).toBe('3h ago');
    expect(elapsedText(20 * 1000)).toBe('just now');
  });
});

const empty: TodayInput = {
  baby: null, sport: [], renewals: [], prices: [], marvel: [], cook: [], training: null, feeds: [],
};

describe('buildToday', () => {
  it('is empty when nothing is on', () => {
    expect(buildToday(empty, NOW)).toEqual([]);
  });

  it('puts the baby first', () => {
    const cards = buildToday({
      ...empty,
      sport: [fixture()],
      training: { title: 'Twenty', weeks: 12, startedOn: '2026-08-17', dayLabels: ['Cindy'] },
      baby: { name: 'Mia', dueDate: '2026-12-17', weekAnchor: null, readAt: NOW },
    }, NOW);
    expect(cards.map(c => c.slug)).toEqual(['baby-logger', 'sport-watch', 'workout-plan']);
  });

  // The hub on 24 December 2026: six cards, one of them about that day.
  it('shows only the baby on the day this was written for', () => {
    const now = Date.parse('2026-12-24T19:32:00Z');
    const cards = buildToday({
      ...empty,
      baby: {
        name: 'Mia', dueDate: '2026-12-17', weekAnchor: null, birthDate: '2026-12-18', readAt: now,
        lastFeed: { feedType: 'breast_left', amountMl: null, startedAt: '2026-12-24T18:03:33Z' },
      },
      sport: [fixture({ date: '2027-07-10T07:10:00Z' })],
      renewals: [{ kind: 'service', subject: 'Car', date: '2027-02-16' }],
      prices: [{ title: 'Humidifier', target: 335, offers: [{ price: 379, inStock: true, checkedAt: '2026-12-24T04:05:00Z', delisted: false }] }],
      marvel: [{ title: 'Avengers: Secret Wars', releaseDate: '2027-12-15', mediaType: 'movie' }],
      cook: [{ name: 'Crunchies', emoji: null, addedAt: '2026-10-30T11:10:36Z' }],
      training: { title: 'Twenty', weeks: 12, startedOn: '2026-08-17', dayLabels: ['Cindy'] },
    }, now);
    expect(cards.map(c => c.headline)).toEqual(['Fed 1h 28m ago']);
    expect(quietLine(cards)).toBe('Nothing else needs you today.');
  });
});

describe('quietLine', () => {
  it('has nothing to add when there is something on', () => {
    expect(quietLine(buildToday({ ...empty, sport: [fixture()] }, NOW))).toBeNull();
    expect(quietLine([])).toBe('Nothing needs you today.');
  });
});

describe('missingLine', () => {
  it('says nothing when everything was read', () => {
    expect(missingLine([], 0)).toBeNull();
  });
  it('names what could not be checked', () => {
    expect(missingLine(['prices'], 0)).toBe("Couldn't check prices. Still trying.");
    expect(missingLine(['fixtures', 'prices', 'releases'], 2))
      .toBe("Couldn't check fixtures, prices or releases. Still trying.");
  });
  it('does not pass a dead server off as a quiet day', () => {
    expect(missingLine(['a', 'b', 'c', 'd'], 0)).toContain("Can't reach the server, so today's cards are missing");
    expect(missingLine(['a', 'b', 'c', 'd'], 1)).toBe("Can't reach the server. Still trying.");
  });
});
