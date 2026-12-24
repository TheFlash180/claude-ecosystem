// Marvel Watch push sender (copy of record — deployed as
// send-marvel-reminders). Called daily by pg_cron at 07:10 UTC (09:10 SAST
// — releases are dates, so pushes land at a friendly hour).
// Two jobs:
//   1. Release reminders: stackable 1w / 3d / 1d leads per device.
//   2. Announcements: any title the TMDB sync inserted with
//      announced_pushed=false goes to EVERY subscribed device once.
// VAPID key from Vault (get_marvel_vapid_private_key) — Marvel has its OWN
// keypair since 2026-07-18; it no longer shares sport-watch's.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const VAPID_PUBLIC = "BLmIByq8Kf76APBsfcRI-vliFFaZbQyBZtJbkD3rqb8LsUv925pXbgj1DIjGejwbIew-LBJuZc8NNdJXo_7dQJI";

let vapidReady = false;

async function ensureVapid(sb: SupabaseClient): Promise<boolean> {
  if (vapidReady) return true;
  const { data, error } = await sb.rpc("get_marvel_vapid_private_key");
  if (error || !data) return false;
  const key = data as string;
  webpush.setVapidDetails("https://theflash180.github.io/claude-ecosystem/", VAPID_PUBLIC, key);
  vapidReady = true;
  return true;
}

// SAST calendar day (releases are dates, and the household lives in SAST).
function sastToday(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Johannesburg" });
}

function daysBetween(fromYmd: string, toYmd: string): number {
  return Math.round((Date.parse(toYmd) - Date.parse(fromYmd)) / 86400000);
}

function fmtNice(ymd: string): string {
  return new Date(ymd + "T12:00:00Z").toLocaleDateString("en-ZA", {
    weekday: "long", day: "numeric", month: "long",
  });
}

/** Only pg_cron may run this. The job sends x-cron-secret, read from Vault
 *  (cron_secret) as it fires, and cron_secret_ok() checks it against Vault
 *  again, service-role only, so the secret never leaves the database. Without
 *  it, anyone who found the URL could run this as often as they liked: pushes
 *  re-checked, upstream APIs hammered, the free tier's invocations spent.
 *  See CLAUDE.md, "Edge functions". */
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

  if (!(await ensureVapid(sb))) {
    return new Response(JSON.stringify({ error: "VAPID key unavailable" }), { status: 500 });
  }

  const today = sastToday();
  let sent = 0;
  let failed = 0;
  const deadSubs = new Set<string>();

  async function push(sub: { id: string; endpoint: string; p256dh: string; auth: string }, title: string, body: string): Promise<boolean> {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify({ title, body }),
        { TTL: 43200 },
      );
      sent++;
      return true;
    } catch (e: any) {
      failed++;
      if (e.statusCode === 404 || e.statusCode === 410) deadSubs.add(sub.id);
      return false;
    }
  }

  // ---- 1. due release reminders ----
  const { data: reminders, error: remErr } = await sb
    .from("marvel_push_reminders")
    .select("id, title_id, title_label, release_date, lead_days, marvel_push_subs(id, endpoint, p256dh, auth)")
    .eq("notified", false)
    .gte("release_date", today);
  if (remErr) {
    return new Response(JSON.stringify({ error: remErr.message }), { status: 500 });
  }

  // Leads stack (1w / 3d / 1d), so several windows can open in the same run —
  // a reminder set two days before release has all three open at once. The
  // wording comes from days-to-release rather than from the lead, so firing
  // each row sent the *identical* notification two or three times over.
  // Collapse to one push per device per title, keeping the widest open lead.
  // The push settles every lead already open for that pair, not just the
  // widest: an open lead left unmarked does not wait for its own day, it fires
  // tomorrow. A reminder set two days out used to push on day -2 (1w), day -1
  // (3d) and then release day (1d). Leads not yet open stay armed and fire on
  // their own days, which is what puts the 1d push on the eve of release.
  const widestOpen = new Map<string, any>();
  const openIds = new Map<string, string[]>();
  for (const r of reminders ?? []) {
    const daysOut = daysBetween(today, r.release_date);
    if (daysOut > r.lead_days) continue; // window not open yet
    const sub = (r as any).marvel_push_subs;
    if (!sub?.endpoint) continue;
    const key = `${sub.id}|${r.title_id}`;
    openIds.set(key, [...(openIds.get(key) ?? []), r.id]);
    const prev = widestOpen.get(key);
    if (!prev || r.lead_days > prev.lead_days) widestOpen.set(key, r);
  }

  const doneIds: string[] = [];
  for (const [pair, r] of widestOpen) {
    const daysOut = daysBetween(today, r.release_date);
    const sub = (r as any).marvel_push_subs;
    const when = daysOut === 0 ? "releases TODAY \u{1F37F}"
      : daysOut === 1 ? "releases tomorrow"
      : `releases in ${daysOut} days`;
    const ok = await push(sub, `\u{1F577}\u{FE0F} ${r.title_label}`, `${when} · ${fmtNice(r.release_date)}`);
    if (ok) doneIds.push(...(openIds.get(pair) ?? [r.id]));
  }
  if (doneIds.length > 0) {
    await sb.from("marvel_push_reminders").update({ notified: true }).in("id", doneIds);
  }

  // ---- 2. newly announced titles -> everyone ----
  const { data: news } = await sb
    .from("marvel_titles")
    .select("id, title, release_date, date_tbc, media_type")
    .eq("announced_pushed", false)
    .limit(5);

  let announced = 0;
  if (news && news.length > 0) {
    const { data: subs } = await sb
      .from("marvel_push_subs")
      .select("id, endpoint, p256dh, auth");
    for (const n of news) {
      const kind = n.media_type === "movie" ? "movie" : "series";
      const when = n.release_date ? fmtNice(n.release_date) : "date TBA";
      for (const sub of subs ?? []) {
        await push(sub, `\u{1F195} New Marvel ${kind} announced`, `${n.title} · ${when}`);
      }
      await sb.from("marvel_titles").update({ announced_pushed: true }).eq("id", n.id);
      announced++;
    }
  }

  // ---- cleanup dead subscriptions ----
  for (const id of deadSubs) {
    await sb.from("marvel_push_subs").delete().eq("id", id);
  }

  return new Response(
    JSON.stringify({ sent, failed, announced, today }),
    { headers: { "Content-Type": "application/json" } },
  );
});
