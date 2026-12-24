// Fetching for the today surface.
//
// Everything here is world data the apps already expose public-read — fixtures,
// programme structure, the cook list, releases, prices — so the
// hub reads it with the anon key exactly like each app does. There is no new
// RPC and no new policy.
//
// The baby row is the exception and is deliberately different: `babies` is
// readable only by a signed-in household member (`is_household_member()`,
// packages/shared/supabase/household_access.sql), and every app is served from
// the same origin, so the Supabase client picks up the session baby-logger
// already stored. Signed in as a household member, the card appears; signed
// out, signed in as anyone else, or for anyone who loads the public site, the
// query returns nothing and it does not. RLS is the gate, so no household
// detail is published by adding this screen.
import {
  fetchAllPages, getSupabase, sessionState, supabaseConfigured, withTimeout,
} from '@ecosystem/shared';
import { sastDay } from './today';
import type {
  BabyRow, CookRow, MarvelRow, PriceRow, SportRow, TodayInput,
  TrainingInput,
} from './today';

export const EMPTY: TodayInput = {
  sport: [], training: null, cook: [], marvel: [], prices: [], baby: null,
};

const TIMEOUT_MS = 20_000;

/** Each source throws when it could not be read. "Nothing to say" and "could
 *  not ask" both leave a card off the screen, so the second has to be said. */
function must<T>(r: { data: T; error: unknown }): T {
  if (r.error) throw r.error;
  return r.data;
}

async function fetchSport(sb: ReturnType<typeof getSupabase>): Promise<SportRow[]> {
  const data = must(await sb
    .from('sport_events')
    .select('sport, competition, home, away, home_flag, away_flag, event_date, venue')
    .gt('event_date', new Date().toISOString())
    .order('event_date', { ascending: true })
    .limit(1));
  return (data ?? []).map(r => ({
    sport: r.sport, competition: r.competition, home: r.home, away: r.away,
    homeFlag: r.home_flag, awayFlag: r.away_flag, date: r.event_date, venue: r.venue,
  }));
}

/** Signed out is an answer; "cannot tell without a signal" is a failure. */
async function signedIn(sb: ReturnType<typeof getSupabase>): Promise<boolean> {
  const { kind } = await sessionState(sb);
  if (kind === 'unreachable') throw new Error('session unreachable');
  return kind === 'in';
}

async function fetchTraining(sb: ReturnType<typeof getSupabase>): Promise<TrainingInput | null> {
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

async function fetchCook(sb: ReturnType<typeof getSupabase>): Promise<CookRow[]> {
  const data = must(await sb
    .from('mealprep_cook_list')
    .select('recipe_id, mealprep_recipes(name, emoji)')
    .order('added_at', { ascending: true }));
  return (data ?? []).flatMap(row => {
    const recipe = embedded<{ name: string; emoji: string | null }>(row.mealprep_recipes);
    return recipe ? [{ name: recipe.name, emoji: recipe.emoji }] : [];
  });
}

async function fetchMarvel(sb: ReturnType<typeof getSupabase>): Promise<MarvelRow[]> {
  const data = must(await sb
    .from('marvel_titles')
    .select('title, release_date, media_type')
    .eq('date_tbc', false)
    // sastDay(), not toISOString().slice(0,10): between midnight and 02:00
    // SAST the UTC date is still yesterday, so the bound would be a day too
    // early and a film released yesterday would come back as "landing next".
    .gte('release_date', sastDay())
    .order('release_date', { ascending: true })
    .limit(1));
  return (data ?? []).map(r => ({
    title: r.title, releaseDate: r.release_date, mediaType: r.media_type,
  }));
}

/** Every point for the tracked products, with the lowest worked out here
 *  rather than in SQL — a view would be one more thing to keep in step with
 *  the table. "Lowest seen" is all-time, so this cannot be windowed to recent
 *  points; it grows with the daily sync, and if the handful of tracked
 *  products ever becomes hundreds this is the query to revisit. */
async function fetchPrices(sb: ReturnType<typeof getSupabase>): Promise<PriceRow[]> {
  // `watched`: tracked, or confirmed as the same thing at another shop. Price
  // Watch also stores other shops' listings it has only *suggested* as
  // matches, and those must not show here as if someone tracked them.
  const products = must(await sb
    .from('pricewatch_products')
    .select('id, title')
    .eq('watched', true)
    .is('delisted_at', null));
  if (!products || products.length === 0) return [];

  // Past the 1000-row cap the newest readings are the ones cut off, and the
  // card would call an old price today's.
  const points = must(await fetchAllPages((from, to) => sb
    .from('pricewatch_prices')
    .select('product_id, price, captured_at')
    .in('product_id', products.map(p => p.id))
    .order('captured_at', { ascending: true })
    .order('id', { ascending: true })
    .range(from, to)));

  const byProduct = new Map<string, number[]>();
  for (const p of points ?? []) {
    const price = Number(p.price);
    if (!Number.isFinite(price)) continue;
    byProduct.set(p.product_id, [...(byProduct.get(p.product_id) ?? []), price]);
  }

  return products.flatMap(p => {
    const series = byProduct.get(p.id);
    if (!series || series.length === 0) return [];
    return [{
      title: p.title,
      latest: series[series.length - 1],
      lowest: Math.min(...series),
      points: series.length,
    }];
  });
}

async function fetchBaby(sb: ReturnType<typeof getSupabase>): Promise<BabyRow | null> {
  if (!(await signedIn(sb))) return null; // nothing to show, and nothing leaks
  const data = must(await sb
    .from('babies')
    .select('id, name, due_date, birth_date, week_anchor')
    .limit(1)
    .maybeSingle());
  if (!data?.due_date) return null;
  const baby: BabyRow = {
    name: data.name, dueDate: data.due_date, weekAnchor: data.week_anchor,
    birthDate: data.birth_date,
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

/** What the hub could not check, in the words its line uses. */
const NAMES: Record<keyof TodayInput, string> = {
  sport: 'fixtures', training: 'your programme', baby: 'Baby Logger',
  cook: 'the cook list', prices: 'prices', marvel: 'releases',
};

export interface TodayRead { input: TodayInput; failed: string[] }

/** A source that fails keeps what `before` had for it, and is named. */
export async function fetchToday(before: TodayInput): Promise<TodayRead> {
  // getSupabase throws when the env vars are missing, which is the normal
  // state of a local build without .env.local — the tiles still work.
  if (!supabaseConfigured()) return { input: EMPTY, failed: [] };
  const sb = getSupabase();
  const failed: string[] = [];
  const get = async <K extends keyof TodayInput>(
    key: K, read: (c: typeof sb) => Promise<TodayInput[K]>,
  ): Promise<TodayInput[K]> => {
    try {
      return await withTimeout(read(sb), TIMEOUT_MS);
    } catch {
      failed.push(NAMES[key]);
      return before[key];
    }
  };

  const [sport, training, baby, cook, prices, marvel] = await Promise.all([
    get('sport', fetchSport), get('training', fetchTraining), get('baby', fetchBaby),
    get('cook', fetchCook), get('prices', fetchPrices), get('marvel', fetchMarvel),
  ]);
  return { input: { sport, training, cook, marvel, prices, baby }, failed };
}
