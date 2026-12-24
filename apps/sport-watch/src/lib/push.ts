// Web Push client. All writes go through token-checked security-definer
// RPCs — the anon key alone can no longer read or touch anyone's
// subscriptions (see supabase/schema.sql). Subscription/token
// primitives live in @ecosystem/shared (also used by marvel-watch).
import { deviceToken, ensurePushSubscription, withTimeout } from '@ecosystem/shared';
import { sb } from './supabase';
import type { BellServer } from './reminders';

const VAPID_PUBLIC = "BGYmKYowZiS3ohHCksH6TKHimd-EaDcLX5ehZMAuURlVrBixtIxEpoStOqzsXGU0ExxM_EDB_NoP22yxMWPf0Ho";
const TOKEN_KEY = "sa-sport-watch:device-token";
const TIMEOUT_MS = 10_000;

/** An RPC as this device: its answer, or null when it failed or never came. */
async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T | null> {
  const client = sb();
  if (!client) return null;
  try {
    const { data, error } = await withTimeout(
      client.rpc(name, { p_token: deviceToken(TOKEN_KEY), ...args }), TIMEOUT_MS);
    return error ? null : data as T;
  } catch {
    return null;
  }
}

/** Subscribe this device to push and register it (endpoint + device token)
 *  with the server. Safe to call repeatedly. */
export async function registerPush(): Promise<boolean> {
  const sub = await ensurePushSubscription(VAPID_PUBLIC);
  if (!sub) return false;
  const key = sub.toJSON();
  return await rpc<boolean>('push_register', {
    p_endpoint: sub.endpoint,
    p_p256dh: key.keys?.p256dh,
    p_auth: key.keys?.auth,
  }) === true;
}

export const bellServer: BellServer = {
  async list() {
    const rows = await rpc<{ event_id: string; lead_minutes: number }[]>('push_list_reminders');
    return Array.isArray(rows) ? new Map(rows.map((r) => [r.event_id, r.lead_minutes])) : null;
  },
  set: (ev, lead) => rpc('push_set_reminder', {
    p_event_id: ev.id,
    p_event_date: ev.date!.toISOString(),
    p_event_label: ev.away ? `${ev.home} vs ${ev.away}` : ev.home,
    p_lead_minutes: lead,
  }),
  remove: (id) => rpc('push_remove_reminder', { p_event_id: id }),
};
