// Baby Logger "feed due" sender (copy of record — deployed as
// send-baby-feed-reminders). Called by pg_cron every 10 minutes
// (baby-feed-reminders).
//
// Each household phone that turned reminders on (Settings) chose a gap: 2,
// 2½, 3, 3½ or 4 hours. When that long has passed since the START of the
// last feed, it gets one push for that feed; logging the next feed re-arms
// it. The rules are in due.ts, shared with the app's tests.
//
// Who receives it: only rows in baby_push_subs, which only a signed-in
// household member can create (baby_push_save checks is_household_member()).
// Never send baby data anywhere else: see CLAUDE.md on the morning digest.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import { isDue, lastSitting, message, type FeedRow } from "./due.ts";

const VAPID_PUBLIC = "BHNJjRg4HQGawTyqz_rrQye5p6IbRrrg8hlVqn2rz7AensONh-GYRONXyEWdP10T00tNzOMAcbeTgAtZIXNydtE";

let vapidReady = false;

async function ensureVapid(sb: SupabaseClient): Promise<boolean> {
  if (vapidReady) return true;
  const { data, error } = await sb.rpc("get_baby_vapid_private_key");
  if (error || !data) return false;
  webpush.setVapidDetails("mailto:rickust18@gmail.com", VAPID_PUBLIC, data as string);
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
    .select("id, endpoint, p256dh, auth, every_minutes, last_feed_at");
  if (subRes.error) {
    return new Response(JSON.stringify({ error: subRes.error.message }), { status: 500 });
  }
  const subs = subRes.data ?? [];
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

  // The last day of feeds is plenty to find the latest sitting's start.
  const since = new Date(Date.now() - 24 * 3600000).toISOString();
  const feedRes = await sb.from("feed_events")
    .select("started_at, duration_minutes, feed_type, amount_ml")
    .eq("baby_id", baby.id).gte("started_at", since)
    .order("started_at", { ascending: false }).limit(50);
  if (feedRes.error) {
    return new Response(JSON.stringify({ error: feedRes.error.message }), { status: 500 });
  }
  const sitting = lastSitting((feedRes.data ?? []) as FeedRow[]);
  const now = Date.now();
  if (!sitting) {
    return new Response(JSON.stringify({ subs: subs.length, sent: 0, note: "no feed in 24h" }), { headers: { "Content-Type": "application/json" } });
  }

  const due = subs.filter((s) => isDue(sitting.start, s, now));
  if (due.length === 0) {
    return new Response(JSON.stringify({ subs: subs.length, due: 0, sent: 0 }), { headers: { "Content-Type": "application/json" } });
  }

  if (!(await ensureVapid(sb))) {
    return new Response(JSON.stringify({ error: "VAPID private key unavailable" }), { status: 500 });
  }

  const msg = message(baby.name, sitting.start, sitting.latest, now);
  const stamp = new Date(sitting.start).toISOString();
  let sent = 0;
  let failed = 0;
  let pruned = 0;
  for (const s of due) {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify({ ...msg, tag: "feed-due" }),
        // Stale "feed due" news is worse than none: drop it if the phone is
        // unreachable for half an hour.
        { TTL: 1800, urgency: "high" },
      );
      sent++;
      // Recorded only after delivery, so a failed send retries next run
      // (inside the window).
      await sb.from("baby_push_subs").update({ last_feed_at: stamp }).eq("id", s.id);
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
    JSON.stringify({ subs: subs.length, due: due.length, sent, failed, pruned }),
    { headers: { "Content-Type": "application/json" } },
  );
});
