// Fetching for the today surface.
//
// Three kinds of row, and no new RPC or policy for any of them:
//
// - World data the apps already expose public-read (fixtures, the cook list,
//   releases, prices, sync health), read with the anon key.
// - This phone's own rows. Every app is served from the same origin, so the
//   hub can hand Glovebox's and Price Watch's device tokens to those apps'
//   own list RPCs. It never creates a token: a phone that has not used the
//   app has no rows.
// - The household's rows. `babies`, `feed_events` and the workout profile are
//   readable only by a signed-in household member (`is_household_member()`,
//   packages/shared/supabase/household_access.sql), through the session
//   baby-logger stored. For anyone else the query returns nothing and the
//   card is absent, so no household detail is published by this screen.
import {
  getSupabase, sessionState, sourceFromRow, supabaseConfigured, withTimeout,
} from '@ecosystem/shared';
import type { DigestRenewal } from '../../supabase/functions/send-morning-digest/digest';
import { addDays, LIVE_MS, RELEASE_DAYS, sastDay, SPORT_DAYS } from './today';
import type {
  BabyRow, CookRow, FeedRow, MarvelRow, PriceOffer, PriceRow, SportRow, TodayInput, TrainingInput,
} from './today';

type Client = ReturnType<typeof getSupabase>;

export const EMPTY: TodayInput = {
  baby: null, sport: [], renewals: [], prices: [], marvel: [], cook: [], training: null, feeds: [],
};
export type Key = keyof TodayInput;
export const ALL = Object.keys(EMPTY) as Key[];

const TIMEOUT_MS = 20_000;

/** Each source throws when it could not be read. "Nothing to say" and "could
 *  not ask" both leave a card off the screen, so the second has to be said. */
function must<T>(r: { data: T; error: unknown }): T {
  if (r.error) throw r.error;
  return r.data;
}

/** Another app's device token, if this phone has used that app. */
function tokenOf(slug: string): string | null {
  try { return localStorage.getItem(`${slug}:device-token`); } catch { return null; }
}

async function fetchSport(sb: Client): Promise<SportRow[]> {
  const now = Date.now();
  const data = must(await sb
    .from('sport_events')
    .select('competition, home, away, home_flag, away_flag, event_date, time_tbc, result')
    .eq('date_tbc', false)
    .gt('event_date', new Date(now - LIVE_MS).toISOString())
    .lt('event_date', new Date(now + (SPORT_DAYS + 1) * 86400_000).toISOString())
    .order('event_date', { ascending: true })
    .limit(10));
  return (data ?? []).map(r => ({
    competition: r.competition, home: r.home, away: r.away,
    homeFlag: r.home_flag, awayFlag: r.away_flag, date: r.event_date, timeTbc: r.time_tbc, result: r.result,
  }));
}

/** Signed out is an answer; "cannot tell without a signal" is a failure. */
async function signedIn(sb: Client): Promise<boolean> {
  const { kind } = await sessionState(sb);
  if (kind === 'unreachable') throw new Error('session unreachable');
  return kind === 'in';
}

async function fetchTraining(sb: Client): Promise<TrainingInput | null> {
  if (!(await signedIn(sb))) return null; // household only
  const profile = must(await sb
    .from('workout_profile')
    .select('program_id, program_started_on')
    .limit(1)
    .maybeSingle());
  if (!profile?.program_id) return null;

  const [programRes, daysRes] = await Promise.all([
    sb.from('workout_programs').select('title, weeks').eq('id', profile.program_id).maybeSingle(),
    sb.from('workout_program_days').select('label').eq('program_id', profile.program_id)
      .order('day_index'),
  ]);
  const program = must(programRes);
  const days = must(daysRes);
  if (!program) return null;

  return {
    title: program.title,
    weeks: program.weeks,
    startedOn: profile.program_started_on,
    dayLabels: (days ?? []).map(d => d.label),
  };
}

/** The embedded recipe is a single row through the foreign key, but PostgREST
 *  types an embed as an array — take whichever shape comes back rather than
 *  asserting one. */
function embedded<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

async function fetchCook(sb: Client): Promise<CookRow[]> {
  const data = must(await sb
    .from('mealprep_cook_list')
    .select('added_at, mealprep_recipes(name, emoji)')
    .order('added_at', { ascending: true }));
  return (data ?? []).flatMap(row => {
    const recipe = embedded<{ name: string; emoji: string | null }>(row.mealprep_recipes);
    return recipe ? [{ name: recipe.name, emoji: recipe.emoji, addedAt: row.added_at }] : [];
  });
}

async function fetchMarvel(sb: Client): Promise<MarvelRow[]> {
  // sastDay(), not toISOString().slice(0,10): between midnight and 02:00 SAST
  // the UTC date is still yesterday.
  const today = sastDay();
  const data = must(await sb
    .from('marvel_titles')
    .select('title, release_date, media_type')
    .eq('date_tbc', false)
    .gte('release_date', today)
    .lte('release_date', addDays(today, RELEASE_DAYS))
    .order('release_date', { ascending: true })
    .limit(1));
  return (data ?? []).map(r => ({
    title: r.title, releaseDate: r.release_date, mediaType: r.media_type,
  }));
}

async function fetchRenewals(sb: Client): Promise<DigestRenewal[]> {
  const token = tokenOf('glovebox');
  if (!token) return [];
  const [cars, people] = (await Promise.all([
    sb.rpc('glovebox_list_vehicles', { p_token: token }),
    sb.rpc('glovebox_list_people', { p_token: token }),
  ])).map(must);
  const out: DigestRenewal[] = [];
  const add = (kind: DigestRenewal['kind'], subject: string, date: string | null) => {
    if (date) out.push({ kind, subject, date });
  };
  for (const v of cars ?? []) {
    add('disc', v.name, v.disc_expiry);
    add('service', v.name, v.service_due);
  }
  for (const p of people ?? []) add('licence', p.name, p.licence_expiry);
  return out;
}

interface Listing { product_id: string; last_checked_at: string | null; delisted_at: string | null }

/** What this phone tracks with a target, and the latest price at each shop
 *  that counts: its own, and links confirmed as the same product. */
async function fetchPrices(sb: Client): Promise<PriceRow[]> {
  const token = tokenOf('price-watch');
  if (!token) return [];
  const [tracks, links] = (await Promise.all([
    sb.rpc('pricewatch_list_tracks', { p_token: token }),
    sb.rpc('pricewatch_list_links', { p_token: token }),
  ])).map(must) as [
    (Listing & { id: string; title: string; target_price: number | string | null })[] | null,
    (Listing & { track_id: string; status: string })[] | null,
  ];

  const latest = async (l: Listing): Promise<PriceOffer[]> => {
    const rows = must(await sb
      .from('pricewatch_prices')
      .select('price, in_stock')
      .eq('product_id', l.product_id)
      .order('captured_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(1));
    return (rows ?? []).map(r => ({
      price: Number(r.price), inStock: r.in_stock,
      checkedAt: l.last_checked_at, delisted: l.delisted_at !== null,
    }));
  };
  return Promise.all((tracks ?? []).filter(t => t.target_price !== null).map(async t => ({
    title: t.title,
    target: Number(t.target_price),
    offers: (await Promise.all(
      [t, ...(links ?? []).filter(l => l.track_id === t.id && l.status === 'confirmed')].map(latest),
    )).flat(),
  })));
}

/** The same three tables the morning summary watches. */
const FEEDS = [
  ['sport-watch', 'Sport Watch', 'sport_sources'],
  ['marvel-watch', 'Marvel Watch', 'marvel_sources'],
  ['price-watch', 'Price Watch', 'pricewatch_sources'],
] as const;

async function fetchFeeds(sb: Client): Promise<FeedRow[]> {
  return Promise.all(FEEDS.map(async ([slug, app, table]) => {
    const rows = must(await sb.from(table).select('key, label, enabled, last_ok_at, last_error'));
    return {
      slug, app,
      sources: (rows ?? []).map(r => sourceFromRow({ ...r, last_run_at: null, last_count: null })),
    };
  }));
}

async function fetchBaby(sb: Client): Promise<BabyRow | null> {
  const readAt = Date.now();
  if (!(await signedIn(sb))) return null; // nothing to show, and nothing leaks
  const data = must(await sb
    .from('babies')
    .select('id, name, due_date, birth_date, week_anchor')
    .limit(1)
    .maybeSingle());
  if (!data?.due_date) return null;
  const baby: BabyRow = {
    name: data.name, dueDate: data.due_date, weekAnchor: data.week_anchor,
    birthDate: data.birth_date, readAt,
  };
  // Once the baby is here the countdown gives way to the last feed, read
  // through the same session and the same RLS as the babies row.
  if (data.birth_date) {
    const feed = must(await sb
      .from('feed_events')
      .select('feed_type, amount_ml, started_at')
      .eq('baby_id', data.id)
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle());
    baby.lastFeed = feed
      ? { feedType: feed.feed_type, amountMl: feed.amount_ml, startedAt: feed.started_at }
      : null;
  }
  return baby;
}

/** Every source, and what the hub's line calls it when it cannot be read. */
const SOURCES: { [K in Key]: [name: string, read: (sb: Client) => Promise<TodayInput[K]>] } = {
  baby: ['Baby Logger', fetchBaby],
  sport: ['fixtures', fetchSport],
  renewals: ['Glovebox', fetchRenewals],
  prices: ['prices', fetchPrices],
  marvel: ['releases', fetchMarvel],
  cook: ['the cook list', fetchCook],
  training: ['your programme', fetchTraining],
  feeds: ['whether the apps are updating', fetchFeeds],
};
export const nameOf = (key: Key) => SOURCES[key][0];

export const canRead = supabaseConfigured;

/** One source, or null when it could not be read: a wrapper, because "no baby"
 *  is an answer too. */
export async function fetchSource<K extends Key>(key: K): Promise<{ value: TodayInput[K] } | null> {
  try {
    return { value: await withTimeout(SOURCES[key][1](getSupabase()), TIMEOUT_MS) };
  } catch {
    return null;
  }
}
