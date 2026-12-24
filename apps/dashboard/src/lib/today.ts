// What needs someone today, assembled from the apps' own data. Every card is a
// link into the app it came from rather than a second place to do the work.
//
// A card has to earn its place by being near. Until 24 December 2026 each app
// always showed its next thing, and Today was a match 198 days away, a film
// 356 days away and a programme that had finished six weeks before, with the
// baby third.
//
// Pure: no React, no Supabase. `todayData.ts` does the fetching and hands the
// rows in already shaped.
import { staleMessage, staleSources, type Source } from '@ecosystem/shared';
import { RENEWAL_DAYS, type DigestRenewal } from '../../supabase/functions/send-morning-digest/digest';

/** SAST calendar day. Between midnight and 02:00 a UTC date is yesterday here,
 *  and every one of these cards is about "today". */
export function sastDay(now = new Date()): string {
  return now.toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' });
}

/** Whole days between two yyyy-mm-dd days. Midday anchor, so no DST slip. */
export function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000,
  );
}

export function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** "Today" / "Tomorrow" / "Saturday" / "in 12 days". Named weekdays inside the
 *  week read better than a count — "Saturday" is when you would actually watch
 *  it, "in 4 days" makes you work it out. */
export function relativeDay(day: string, today = sastDay()): string {
  const diff = daysBetween(today, day);
  if (diff < 0) return 'past';
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff <= 6) {
    return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-ZA', {
      weekday: 'long', timeZone: 'UTC',
    });
  }
  return `in ${diff} days`;
}

/** The SAST calendar day and clock time of an instant. */
export function sastParts(iso: string): { day: string; time: string } {
  const d = new Date(iso);
  return {
    day: d.toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' }),
    time: d.toLocaleTimeString('en-ZA', {
      hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Johannesburg',
    }),
  };
}

/** South African convention: space for thousands, and a non-breaking one so a
 *  price never wraps between "R4" and "499". Matches price-watch's
 *  `formatRand`, which is hand-rolled because toLocaleString disagrees with
 *  itself across Node, browsers and Deno — and these cards render alongside
 *  prices that app formatted. Cents are dropped: a card wants the round
 *  number. */
export function formatRand(v: number): string {
  const whole = Math.round(v);
  return `R${String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}`;
}

/** How far ahead each kind of card starts to show. Glovebox uses the morning
 *  summary's own RENEWAL_DAYS, so the two never disagree. */
export const SPORT_DAYS = 7;
export const RELEASE_DAYS = 14;
/** A recipe queued longer ago than this is a list nobody is cooking from. */
export const COOK_DAYS = 7;
/** How long a fixture counts as on: Sport Watch's own default. */
export const LIVE_MS = 2 * 3600_000;
/** Price Watch's rule: a shop not read in this long is not compared. */
export const PRICE_FRESH_MS = 48 * 3600_000;
/** The feed is read every minute, so past this the hub does not know. */
export const FEED_UNSURE_MS = 3 * 60_000;

export interface TodayCard {
  key: string;
  /** App slug, so the card picks up that app's colour. */
  slug: string;
  label: string;
  headline: string;
  /** Set apart on the right: a day, a time or a price. */
  when?: string;
  detail?: string;
  href: string;
}

// ---- inputs ----

export interface SportRow {
  competition: string;
  home: string; away: string | null;
  homeFlag: string | null; awayFlag: string | null;
  date: string;
  /** The day is known, the time is not: `date` is midday on it. */
  timeTbc?: boolean;
  result: string | null;
}

export interface TrainingInput {
  title: string;
  weeks: number;
  startedOn: string | null;
  dayLabels: string[];
}

export interface CookRow { name: string; emoji: string | null; addedAt: string }
export interface MarvelRow { title: string; releaseDate: string; mediaType: string }

/** One shop's latest reading of a tracked product. */
export interface PriceOffer { price: number; inStock: boolean; checkedAt: string | null; delisted: boolean }
export interface PriceRow { title: string; target: number | null; offers: PriceOffer[] }

/** One app's sync health. */
export interface FeedRow { slug: string; app: string; sources: Source[] }

export interface LastFeedRow {
  feedType: 'breast_left' | 'breast_right' | 'bottle' | 'solid';
  amountMl: number | null;
  startedAt: string;
}
export interface BabyRow {
  name: string | null;
  dueDate: string;
  weekAnchor: string | null;
  /** Set once the baby is here; the card switches from countdown to feeds. */
  birthDate?: string | null;
  lastFeed?: LastFeedRow | null;
  /** Epoch ms when this was asked for. */
  readAt: number;
}
export interface TodayInput {
  baby: BabyRow | null;
  sport: SportRow[];
  renewals: DigestRenewal[];
  prices: PriceRow[];
  marvel: MarvelRow[];
  cook: CookRow[];
  training: TrainingInput | null;
  feeds: FeedRow[];
}

// ---- cards ----

const app = (slug: string) => ({ slug, href: `./${slug}/` });

/** The space after a flag does not break, or the flag ends one line and its
 *  team starts the next. */
const side = (flag: string | null, name: string) => (flag ? `${flag}\u00a0${name}` : name);

/** What is on now, then the next one within the week. */
export function sportCards(events: SportRow[], today = sastDay(), now = Date.now()): TodayCard[] {
  const card = (e: SportRow, when: string): TodayCard => ({
    key: `sport:${e.date}:${e.home}`, ...app('sport-watch'), label: 'Sport Watch',
    headline: e.away ? `${side(e.homeFlag, e.home)} vs ${side(e.awayFlag, e.away)}` : side(e.homeFlag, e.home),
    when, detail: e.competition,
  });
  const rows = [...events].sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  const on = rows.filter(e => {
    const since = now - Date.parse(e.date);
    return since >= 0 && since < LIVE_MS && !e.result && !e.timeTbc;
  });
  const cards = on.map(e => card(e, 'On now'));
  const next = rows.find(e => Date.parse(e.date) > now);
  if (next) {
    const { day, time } = sastParts(next.date);
    if (daysBetween(today, day) <= SPORT_DAYS) {
      cards.push(card(next, next.timeTbc ? relativeDay(day, today) : `${relativeDay(day, today)} ${time}`));
    }
  }
  return cards;
}

const RENEWAL: Record<DigestRenewal['kind'], [ahead: string, late: string]> = {
  disc: ['licence disc expires', 'licence disc expired'],
  service: ['service due', 'service was due'],
  licence: ["driver's licence expires", "driver's licence expired"],
};

/** Due soon or already late, soonest first. */
export function renewalCards(renewals: DigestRenewal[], today = sastDay()): TodayCard[] {
  return renewals
    .map(r => ({ ...r, days: daysBetween(today, r.date) }))
    .filter(r => r.days <= RENEWAL_DAYS)
    .sort((a, b) => a.days - b.days)
    .map(r => ({
      key: `renewal:${r.kind}:${r.subject}`, ...app('glovebox'), label: 'Glovebox',
      headline: `${r.subject}: ${RENEWAL[r.kind][r.days < 0 ? 1 : 0]}`,
      when: r.days < 0
        ? `${-r.days} day${r.days === -1 ? '' : 's'} ago`
        : r.days <= 1 ? relativeDay(r.date, today) : `in ${r.days} days`,
    }));
}

/** What it costs now: the cheapest shop that has it and was read lately. */
export function bestPrice(offers: PriceOffer[], now = Date.now()): number | null {
  const prices = offers
    .filter(o => o.inStock && !o.delisted && o.price > 0
      && o.checkedAt !== null && now - Date.parse(o.checkedAt) <= PRICE_FRESH_MS)
    .map(o => o.price);
  return prices.length > 0 ? Math.min(...prices) : null;
}

/** Something this phone tracks can be bought at or under its target. */
export function priceCard(rows: PriceRow[], now = Date.now()): TodayCard | null {
  const hits = rows.flatMap(r => {
    const price = bestPrice(r.offers, now);
    return price !== null && r.target !== null && price <= r.target
      ? [{ title: r.title, price, share: price / r.target }] : [];
  }).sort((a, b) => a.share - b.share);
  if (hits.length === 0) return null;
  const more = hits.length - 1;
  return {
    key: 'price', ...app('price-watch'), label: 'Price Watch',
    headline: hits[0].title,
    when: formatRand(hits[0].price),
    detail: more > 0 ? `At your target, and ${more} more` : 'At your target',
  };
}

export function marvelCard(titles: MarvelRow[], today = sastDay()): TodayCard | null {
  // The query is bounded too, but a wrong bound must not reach the screen.
  const next = titles.find(t => {
    const days = daysBetween(today, t.releaseDate);
    return days >= 0 && days <= RELEASE_DAYS;
  });
  if (!next) return null;
  return {
    key: 'marvel', ...app('marvel-watch'), label: 'Marvel Watch',
    headline: next.title,
    when: relativeDay(next.releaseDate, today),
    detail: next.mediaType === 'show' ? 'Series' : 'Film',
  };
}

export function cookCard(cook: CookRow[], now = Date.now()): TodayCard | null {
  const names = cook
    .filter(c => now - Date.parse(c.addedAt) <= COOK_DAYS * 86400_000)
    .map(c => [c.emoji, c.name].filter(Boolean).join(' '));
  if (names.length === 0) return null;
  return {
    key: 'cook', ...app('meal-prep'), label: 'Meal Prep',
    headline: names.slice(0, 2).join(', ') + (names.length > 2 ? ` +${names.length - 2}` : ''),
    detail: 'On the cook list',
  };
}

/** Where the running programme has got to.
 *
 *  Week is derived from the start date, never stored: the same rule the Plan
 *  tab uses (workout-plan's `programProgress` is the canonical copy).
 *  Sessions are listed rather than picked: the programme says how many times
 *  a week, not which weekday, so naming "today's session" would be a fiction.
 */
export function trainingCard(t: TrainingInput | null, today = sastDay()): TodayCard | null {
  if (!t || !t.startedOn) return null;
  const elapsed = daysBetween(t.startedOn, today);
  const week = Math.floor(elapsed / 7) + 1;
  if (elapsed < 0 || week > t.weeks) return null; // not started, or finished
  return {
    key: 'training', ...app('workout-plan'), label: 'Workout Plan',
    headline: t.title,
    when: `Week ${week} of ${t.weeks}`,
    ...(t.dayLabels.length > 0 ? { detail: t.dayLabels.join(' · ') } : {}),
  };
}

/** A feed that has stopped looks like a quiet week inside its own app. */
export function feedCards(feeds: FeedRow[], now = Date.now()): TodayCard[] {
  return feeds.flatMap(f => {
    const stale = staleSources(f.sources, now);
    return stale.length === 0 ? [] : [{
      key: `feed:${f.slug}`, ...app(f.slug), label: f.app,
      headline: staleMessage(stale),
      detail: 'What it shows may be out of date',
    }];
  });
}

/** Hours and minutes: feeds are two to three hours apart, so "2h" cannot
 *  tell 2:05 from 2:55. Same rule as baby-logger's `elapsedText` — keep the
 *  two in step. */
export function elapsedText(ms: number): string {
  const mins = Math.floor(Math.max(0, ms) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) {
    const rest = mins % 60;
    return rest === 0 ? `${hrs}h ago` : `${hrs}h ${rest}m ago`;
  }
  return `${Math.floor(hrs / 24)}d ago`;
}

/** Which side, and which side is next — baby-logger's `feedLabel` and
 *  `suggestedFeedType` in one line. */
function feedDetail(f: LastFeedRow): string {
  switch (f.feedType) {
    case 'breast_left': return 'Left side · right next';
    case 'breast_right': return 'Right side · left next';
    case 'bottle': return f.amountMl ? `Bottle · ${f.amountMl} ml` : 'Bottle';
    case 'solid': return 'Solids';
  }
}

/** After the birth the countdown is over and the question becomes "when did
 *  she last eat?". Signed-in only, exactly like the countdown: see
 *  todayData.ts.
 *
 *  The time only counts up while it is being checked. Coming back to a hub
 *  left open used to read "Fed 3h 28m ago" with a feed logged half an hour
 *  before on the other phone. */
function newbornCard(baby: BabyRow, now: number): TodayCard {
  const base = { key: 'baby', ...app('baby-logger'), label: baby.name ? baby.name : 'Baby' };
  const f = baby.lastFeed;
  if (now - baby.readAt > FEED_UNSURE_MS) {
    const at = (ms: number) => {
      const { day, time } = sastParts(new Date(ms).toISOString());
      return day === sastDay(new Date(now)) ? time : `${time} on ${day.slice(8)}/${day.slice(5, 7)}`;
    };
    return {
      ...base,
      headline: f ? `Last known feed ${at(Date.parse(f.startedAt))}` : 'Checking for feeds',
      detail: `Not checked since ${at(baby.readAt)}`,
    };
  }
  if (!f) return { ...base, headline: 'No feeds logged yet', detail: 'Tap to log the first one' };
  return { ...base, headline: `Fed ${elapsedText(now - Date.parse(f.startedAt))}`, detail: feedDetail(f) };
}

/** Weeks and the countdown.
 *
 *  Mirrors baby-logger's `getPregnancyInfo`: the clinic-set `week_anchor`
 *  wins for the week count because a scan dates a pregnancy a few days off
 *  naive 280-days-before-due arithmetic, while the countdown stays on the due
 *  date. Keep the two in step if either changes. */
export function babyCard(
  baby: BabyRow | null, today = sastDay(), now = Date.now(),
): TodayCard | null {
  if (baby?.birthDate) return newbornCard(baby, now);
  if (!baby?.dueDate) return null;
  const daysUntilDue = daysBetween(today, baby.dueDate);
  const daysPregnant = baby.weekAnchor
    ? daysBetween(baby.weekAnchor, today)
    : 280 - daysUntilDue;
  const weeks = Math.floor(daysPregnant / 7);
  const into = daysPregnant % 7;
  return {
    key: 'baby', ...app('baby-logger'), label: baby.name ? baby.name : 'Baby',
    headline: `Week ${weeks}${into > 0 ? ` + ${into}d` : ''}`,
    detail: daysUntilDue > 0
      ? `${daysUntilDue} day${daysUntilDue === 1 ? '' : 's'} to go`
      : daysUntilDue === 0 ? 'Due today' : `${-daysUntilDue} days past the due date`,
  };
}

/** The line under Today when something could not be read. Without it a hub
 *  that cannot reach the server looks exactly like a quiet day. */
export function missingLine(failed: string[], cards: number): string | null {
  if (failed.length === 0) return null;
  if (failed.length > 3) {
    return cards === 0
      ? "Can't reach the server, so today's cards are missing. Still trying."
      : "Can't reach the server. Still trying.";
  }
  const last = failed[failed.length - 1];
  const list = failed.length === 1 ? last : `${failed.slice(0, -1).join(', ')} or ${last}`;
  return `Couldn't check ${list}. Still trying.`;
}

/** What to say when there is nothing beyond the baby: only once everything
 *  has been read, because "could not ask" is not a quiet day. */
export function quietLine(cards: TodayCard[]): string | null {
  if (cards.some(c => c.key !== 'baby')) return null;
  return cards.length > 0 ? 'Nothing else needs you today.' : 'Nothing needs you today.';
}

/** The whole surface, in the order it reads: the baby first. */
export function buildToday(input: TodayInput, now = Date.now()): TodayCard[] {
  const today = sastDay(new Date(now));
  return [
    babyCard(input.baby, today, now),
    ...sportCards(input.sport, today, now),
    ...renewalCards(input.renewals, today),
    priceCard(input.prices, now),
    marvelCard(input.marvel, today),
    cookCard(input.cook, now),
    trainingCard(input.training, today),
    ...feedCards(input.feeds, now),
  ].filter((c): c is TodayCard => c !== null);
}
