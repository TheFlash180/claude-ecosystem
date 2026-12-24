// Baby Logger "feed due" sender (copy of record — deployed as
// send-baby-feed-reminders). Called by pg_cron every 10 minutes
// (baby-feed-reminders).
//
// Each household phone that turned reminders on (Settings) chose a gap: 2,
// 2½, 3, 3½ or 4 hours. When that long has passed since the START of the
// last feed, it gets one push for that feed; logging the next feed re-arms
// it. The push carries "Fed" buttons (Android), which the app logs. The same
// phones get at most one "nothing logged today" a day, from midday.
// The rules are in due.ts, shared with the app's tests.
//
// Who receives it: only rows in baby_push_subs, which only a signed-in
// household member can create (baby_push_save checks is_household_member()).
// Never send baby data anywhere else: see CLAUDE.md on the morning digest.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import {
  feedActions, isDue, lastSitting, message, nudgeDue, nudgeMessage, NUDGE_FOR_DAYS, sastDay, type FeedRow,
} from "./due.ts";

const VAPID_PUBLIC = "BHNJjRg4HQGawTyqz_rrQye5p6IbRrrg8hlVqn2rz7AensONh-GYRONXyEWdP10T00tNzOMAcbeTgAtZIXNydtE";

interface Sub {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  every_minutes: number;
  last_feed_at: string | null;
  last_nudge_on: string | null;
}

interface Job {
  s: Sub;
  payload: Record<string, unknown>;
  options: { TTL: number; urgency: "high" | "normal" };
  /** Written to the phone's row once the push has been delivered. */
  done: Partial<Pick<Sub, "last_feed_at" | "last_nudge_on">>;
}

let vapidReady = false;

async function ensureVapid(sb: SupabaseClient): Promise<boolean> {
  if (vapidReady) return true;
  const { data, error } = await sb.rpc("get_baby_vapid_private_key");
  if (error || !data) return false;
  webpush.setVapidDetails("https://theflash180.github.io/claude-ecosystem/", VAPID_PUBLIC, data as string);
  vapidReady = true;
  return true;
}

/** Only pg_cron may run this. See CLAUDE.md, "Edge functions". */
async function fromCron(req: Request, sb: SupabaseClient): Promise<boolean> {
  const secret = req.headers.get("x-cron-secret");
  if (!secret) return false;
  const { data, error } = await sb.rpc("cron_secret_ok", { p_secret: secret });
  return !error && data === true;
}

Deno.serve(async (req) => {
  const sb = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  );

  if (!(await fromCron(req, sb))) {
    return new Response(JSON.stringify({ error: "cron only" }), { status: 403 });
  }

  const subRes = await sb.from("baby_push_subs")
    .select("id, endpoint, p256dh, auth, every_minutes, last_feed_at, last_nudge_on");
  if (subRes.error) {
    return new Response(JSON.stringify({ error: subRes.error.message }), { status: 500 });
  }
  const subs = (subRes.data ?? []) as Sub[];
  // Nobody has reminders on: nothing else to read.
  if (subs.length === 0) {
    return new Response(JSON.stringify({ subs: 0, sent: 0 }), { headers: { "Content-Type": "application/json" } });
  }

  // The household's baby: born, most recent first. One today; if there were
  // ever two, each phone would be told about the one born most recently.
  const babyRes = await sb.from("babies").select("id, name, birth_date")
    .not("birth_date", "is", null).order("birth_date", { ascending: false }).limit(1);
  if (babyRes.error) {
    return new Response(JSON.stringify({ error: babyRes.error.message }), { status: 500 });
  }
  const baby = babyRes.data?.[0];
  if (!baby) {
    return new Response(JSON.stringify({ subs: subs.length, sent: 0, note: "not born yet" }), { headers: { "Content-Type": "application/json" } });
  }

  // Far enough back for the nudge; 50 rows always reach the latest sitting.
  const since = new Date(Date.now() - (NUDGE_FOR_DAYS + 1) * 86400000).toISOString();
  const [feedRes, nappyRes, sleepRes] = await Promise.all([
    sb.from("feed_events").select("started_at, duration_minutes, feed_type, amount_ml")
      .eq("baby_id", baby.id).gte("started_at", since)
      .order("started_at", { ascending: false }).limit(50),
    sb.from("nappy_events").select("logged_at").eq("baby_id", baby.id)
      .order("logged_at", { ascending: false }).limit(1),
    sb.from("sleep_events").select("started_at, ended_at").eq("baby_id", baby.id)
      .order("started_at", { ascending: false }).limit(1),
  ]);
  // Never "nothing logged" from a read that failed.
  const readError = feedRes.error ?? nappyRes.error ?? sleepRes.error;
  if (readError) {
    return new Response(JSON.stringify({ error: readError.message }), { status: 500 });
  }
  const feeds = (feedRes.data ?? []) as FeedRow[];
  const sitting = lastSitting(feeds);
  const now = Date.now();
  const times = [feeds[0]?.started_at, nappyRes.data?.[0]?.logged_at, sleepRes.data?.[0]?.started_at, sleepRes.data?.[0]?.ended_at]
    .filter((t): t is string => typeof t === "string").map((t) => Date.parse(t));
  const lastLogged = times.length ? Math.max(...times) : null;

  // One push per phone per run. They cannot both be true today (a feed that
  // is due was logged hours ago at most), but the feed wins if they ever are.
  const actions = feedActions(sitting?.latest ?? null);
  const jobs: Job[] = subs.flatMap((s): Job[] => {
    if (sitting && isDue(sitting.start, s, now)) {
      return [{
        s,
        payload: { ...message(baby.name, sitting.start, sitting.latest, now), tag: "feed-due", actions },
        // Stale "feed due" news is worse than none: drop it if the phone is
        // unreachable for half an hour.
        options: { TTL: 1800, urgency: "high" },
        done: { last_feed_at: new Date(sitting.start).toISOString() },
      }];
    }
    if (nudgeDue(lastLogged, s.last_nudge_on, now)) {
      return [{
        s,
        payload: { ...nudgeMessage(baby.name), tag: "nothing-logged", actions },
        options: { TTL: 7200, urgency: "normal" },
        done: { last_nudge_on: sastDay(now) },
      }];
    }
    return [];
  });
  if (jobs.length === 0) {
    return new Response(JSON.stringify({ subs: subs.length, due: 0, sent: 0 }), { headers: { "Content-Type": "application/json" } });
  }

  if (!(await ensureVapid(sb))) {
    return new Response(JSON.stringify({ error: "VAPID private key unavailable" }), { status: 500 });
  }

  let sent = 0;
  let failed = 0;
  let pruned = 0;
  for (const { s, payload, options, done } of jobs) {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(payload),
        options,
      );
      sent++;
      // Recorded only after delivery, so a failed send retries next run
      // (inside the window).
      await sb.from("baby_push_subs").update(done).eq("id", s.id);
    } catch (e) {
      failed++;
      const status = (e as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) {
        await sb.from("baby_push_subs").delete().eq("id", s.id);
        pruned++;
      }
    }
  }

  return new Response(
    JSON.stringify({ subs: subs.length, due: jobs.length, sent, failed, pruned }),
    { headers: { "Content-Type": "application/json" } },
  );
});
