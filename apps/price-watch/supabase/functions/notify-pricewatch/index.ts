// Price Watch notifier (copy of record — deployed as notify-pricewatch).
// Daily at 04:35 UTC (06:35 SAST), after the sync.
//
// What is worth a push is decided in ./alert.ts, which the app's vitest tests
// against real price histories.
//
// pricewatch_notified is keyed on (track, price row), so re-running is
// idempotent while a genuine second drop still alerts.
//
// A track is judged on the best in-stock price across its shops: its own
// product plus every confirmed link (pricewatch_links). The alert names the
// shop the price is at.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import { type Alert, type AlertKind, judge, type Offer, type Point, POINTS_PER_PRODUCT } from "./alert.ts";
import { shortLived } from "./habit.ts";

const VAPID_PUBLIC = "BF_60p2HomjlU_xRcc8PvJv2_OetD7RRwNGUotulZ3iHQDKOTSIerxPr1viFH50s715Jco3mb6v-VXrzqNJntIw";

/** A cap per device per run, so a bulk repricing cannot flood a phone. */
const MAX_PER_DEVICE = 6;

let vapidReady = false;

async function ensureVapid(sb: SupabaseClient): Promise<boolean> {
  if (vapidReady) return true;
  let key = Deno.env.get("PRICEWATCH_VAPID_PRIVATE_KEY");
  if (!key) {
    const { data, error } = await sb.rpc("get_pricewatch_vapid_private_key");
    if (error || !data) return false;
    key = data as string;
  }
  webpush.setVapidDetails("https://theflash180.github.io/claude-ecosystem/", VAPID_PUBLIC, key);
  vapidReady = true;
  return true;
}

function rand(v: number): string {
  // Mirrors formatRand() in src/lib/price.ts, and for the same reason:
  // toLocaleString("en-ZA") groups differently on Deno, Node and in the
  // browser, and a push that disagrees with the card it refers to looks like
  // a bug. Keep the two in step.
  //
  // Exactly ONE deliberate difference: a plain space for grouping rather than
  // U+00A0, because some Android notification shades render the non-breaking
  // one as a box. Everything else — including showing cents only when they
  // exist — has to match, or the push says "R1 750" about a card reading
  // "R1 749,99" and the app looks like it is rounding your money away.
  const negative = v < 0;
  const abs = Math.abs(v);
  const cents = Math.round(abs * 100) % 100;
  const whole = cents === 0 ? Math.round(abs) : Math.floor(abs);
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const tail = cents === 0 ? "" : "," + String(cents).padStart(2, "0");
  return `${negative ? "-" : ""}R${grouped}${tail}`;
}

/** The shop the price is at, when it is not the obvious one. */
const SHOP_LABEL: Record<string, string> = {
  takealot: "Takealot", babycity: "Baby City", checkers: "Checkers", pnp: "PnP online",
};
/** A shop not read in this long is left out of the comparison. */
const FRESH_HOURS = 48;
/** Changes read per product. The rules in alert.ts look at the newest
 *  POINTS_PER_PRODUCT; how long its drops last needs a longer record. */
const HISTORY_POINTS = 150;
/** Products per price read, so one read stays under the API's 1000 rows,
 *  past which it is cut without an error. */
const PRODUCTS_PER_READ = Math.floor(1000 / HISTORY_POINTS);

function message(kind: Exclude<AlertKind, null>, title: string, cur: number, prev: number | null, shop = "", lowestInDays: number | null = null) {
  const at = shop ? ` at ${shop}` : "";
  switch (kind) {
    case "target": {
      // Under target and cheaper than last time says more than "hit your
      // target" alone, which reads like a repeat of an alert already sent.
      const off = prev && prev > cur ? ` — down from ${rand(prev)}` : "";
      return { title: `\u{1F3AF} ${rand(cur)}${at} — under your target`, body: `${title}${off}` };
    }
    case "restock":
      return { title: `\u{1F4E6} Back in stock${at} — ${rand(cur)}`, body: title };
    case "drop": {
      const pct = prev && prev > 0 ? Math.round(((prev - cur) / prev) * 100) : 0;
      const low = lowestInDays !== null && lowestInDays >= 2 ? `, lowest in ${lowestInDays} days` : "";
      return {
        title: `\u{1F4C9} ${rand(cur)}${at}${pct > 0 ? ` (${pct}% off)` : ""}`,
        body: prev ? `${title} — was ${rand(prev)}${low}` : title,
      };
    }
  }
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

  const [trackRes, linkRes, subRes] = await Promise.all([
    sb.from("pricewatch_tracks").select("*").eq("enabled", true),
    sb.from("pricewatch_links").select("track_id, product_id, decided_at").eq("status", "confirmed"),
    sb.from("pricewatch_push_subs").select("id, endpoint, p256dh, auth, device_token_hash"),
  ]);

  const err = trackRes.error ?? linkRes.error ?? subRes.error;
  if (err) return new Response(JSON.stringify({ error: err.message }), { status: 500 });

  const tracks = trackRes.data ?? [];
  if (tracks.length === 0) {
    return new Response(JSON.stringify({ sent: 0, candidates: 0 }), {
      headers: { "Content-Type": "application/json" },
    });
  }

  // A track's offers: its own product, plus every product a barcode or a
  // person confirmed is the same thing at another shop. Suggestions nobody
  // has confirmed are not here, so they can never cause an alert.
  const linksByTrack = new Map<string, any[]>();
  for (const l of linkRes.data ?? []) {
    linksByTrack.set(l.track_id, [...(linksByTrack.get(l.track_id) ?? []), l]);
  }
  const productIds = [...new Set([
    ...tracks.map((t: any) => t.product_id as string),
    ...(linkRes.data ?? []).map((l: any) => l.product_id as string),
  ])];

  const chunks: string[][] = [];
  for (let i = 0; i < productIds.length; i += PRODUCTS_PER_READ) {
    chunks.push(productIds.slice(i, i + PRODUCTS_PER_READ));
  }
  const [prodReads, priceReads] = await Promise.all([
    Promise.all(chunks.map(ids => sb.from("pricewatch_products")
      .select("id, title, retailer, last_checked_at, delisted_at").in("id", ids))),
    Promise.all(chunks.map(ids =>
      sb.rpc("pricewatch_recent_prices", { p_ids: ids, p_n: HISTORY_POINTS }))),
  ]);
  const readErr = [...prodReads, ...priceReads].find(r => r.error)?.error;
  if (readErr) return new Response(JSON.stringify({ error: readErr.message }), { status: 500 });

  const products = new Map<string, any>(prodReads.flatMap(r => r.data ?? []).map((p: any) => [p.id, p]));
  const recent = new Map<string, Point[]>();
  for (const r of priceReads.flatMap(r => (r.data ?? []) as (Point & { product_id: string })[])) {
    const list = recent.get(r.product_id) ?? [];
    list.push(r);
    recent.set(r.product_id, list);
  }
  for (const list of recent.values()) {
    list.sort((a, b) => Date.parse(b.captured_at) - Date.parse(a.captured_at) || b.id - a.id);
  }

  // Every alert is keyed on some product's newest point, so only those rows
  // need looking up — not the whole table, which one read would cut at 1000
  // rows without an error, after which old alerts would be sent again.
  const latestIds = [...recent.values()].map(list => list[0].id);
  const doneRes = latestIds.length
    ? await sb.from("pricewatch_notified").select("track_id, price_id").in("price_id", latestIds)
    : { data: [], error: null };
  if (doneRes.error) return new Response(JSON.stringify({ error: doneRes.error.message }), { status: 500 });
  const already = new Set((doneRes.data ?? []).map((r: any) => `${r.track_id}|${r.price_id}`));
  const subsByDevice = new Map<string, any[]>();
  for (const s of subRes.data ?? []) {
    const list = subsByDevice.get(s.device_token_hash) ?? [];
    list.push(s);
    subsByDevice.set(s.device_token_hash, list);
  }

  interface Pending { track: any; alert: Alert; shop: string; title: string; lasts: string | null }
  const perDevice = new Map<string, Pending[]>();
  const now = Date.now();

  for (const t of tracks) {
    // Only shops read in the last two days take part. A shop that has gone
    // unreadable drops out rather than lending yesterday's price to today.
    const offers: Offer[] = [
      { productId: t.product_id as string, since: Date.parse(t.created_at), linked: false },
      ...(linksByTrack.get(t.id) ?? []).map((l: any) => ({
        productId: l.product_id as string,
        since: Math.max(Date.parse(t.created_at), Date.parse(l.decided_at ?? t.created_at)),
        linked: true,
      })),
    ].map(o => ({ ...o, points: (recent.get(o.productId) ?? []).slice(0, POINTS_PER_PRODUCT) })).filter(o => {
      const p = products.get(o.productId);
      return p && !p.delisted_at && p.last_checked_at &&
        now - Date.parse(p.last_checked_at) <= FRESH_HOURS * 3600_000 &&
        o.points.length > 0;
    });

    const alert = judge(offers, t.target_price === null ? null : Number(t.target_price));
    if (!alert || already.has(`${t.id}|${alert.event.id}`)) continue;

    const list = perDevice.get(t.device_token_hash) ?? [];
    // The alert is about the best price, but it is keyed on the event row,
    // so re-running is idempotent and the next change alerts afresh.
    list.push({
      track: t, alert,
      shop: SHOP_LABEL[products.get(alert.productId)?.retailer] ?? "",
      title: products.get(t.product_id)?.title ?? "Tracked product",
      // Judged on the shop the price is at, by the rule the card uses.
      lasts: shortLived((recent.get(alert.productId) ?? []).map(p => ({
        at: p.captured_at, price: Number(p.price), inStock: p.in_stock,
      })), new Date(now)),
    });
    perDevice.set(t.device_token_hash, list);
  }

  let sent = 0;
  let failed = 0;
  let suppressed = 0;
  const deadSubs = new Set<string>();
  const marks: { track_id: string; price_id: number; kind: string }[] = [];

  for (const [device, alerts] of perDevice) {
    const subs = subsByDevice.get(device) ?? [];
    // Biggest saving first, so whatever gets through the cap is the alert
    // worth reading.
    const saving = (a: Pending) => (a.alert.prev ?? 0) - a.alert.price;
    alerts.sort((a, b) => saving(b) - saving(a));

    for (const [i, a] of alerts.entries()) {
      if (i >= MAX_PER_DEVICE) {
        suppressed++;
        marks.push({ track_id: a.track.id, price_id: a.alert.event.id, kind: a.alert.kind });
        continue;
      }
      if (subs.length === 0) {
        marks.push({ track_id: a.track.id, price_id: a.alert.event.id, kind: a.alert.kind });
        continue;
      }

      const msg = message(a.alert.kind, a.title, a.alert.price, a.alert.prev, a.shop, a.alert.lowestInDays);
      if (a.lasts) msg.body += `. This usually lasts ${a.lasts}.`;

      let delivered = false;
      for (const sub of subs) {
        try {
          await webpush.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            JSON.stringify(msg),
            { TTL: 86400 },
          );
          sent++;
          delivered = true;
        } catch (e) {
          failed++;
          const status = (e as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) deadSubs.add(sub.id);
        }
      }
      // Only record a send that actually reached somewhere, so a total
      // delivery failure retries tomorrow rather than being lost.
      if (delivered) marks.push({ track_id: a.track.id, price_id: a.alert.event.id, kind: a.alert.kind });
    }
  }

  if (marks.length > 0) {
    await sb.from("pricewatch_notified").upsert(marks, { onConflict: "track_id,price_id" });
  }
  for (const id of deadSubs) {
    await sb.from("pricewatch_push_subs").delete().eq("id", id);
  }

  return new Response(
    JSON.stringify({ tracks: tracks.length, sent, failed, suppressed, pruned: deadSubs.size }),
    { headers: { "Content-Type": "application/json" } },
  );
});
