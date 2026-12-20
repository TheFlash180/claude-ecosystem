// "Feed due" reminders on this phone: turn on, change the gap, turn off.
// The rows live in baby_push_subs behind three RPCs that only a signed-in
// household member may call (apps/baby-logger/supabase/push.sql); the
// sender is send-baby-feed-reminders. Baby Logger's own VAPID keypair; its
// private half is in Vault as baby_vapid_private_key.
import { deviceToken, ensurePushSubscription } from '@ecosystem/shared';
import { supabase } from './supabase';

export const VAPID_PUBLIC = 'BHNJjRg4HQGawTyqz_rrQye5p6IbRrrg8hlVqn2rz7AensONh-GYRONXyEWdP10T00tNzOMAcbeTgAtZIXNydtE';
const TOKEN_KEY = 'baby-logger:device-token';

/** The gaps offered, in minutes. The RPC accepts 60–360. */
export const GAPS = [120, 150, 180, 210, 240] as const;

export function gapText(min: number): string {
  const h = Math.floor(min / 60);
  return min % 60 === 0 ? `${h}h` : `${h}½h`;
}

export function pushSupported(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator
    && 'PushManager' in window && 'Notification' in window;
}

/** This phone's gap, null when off, or 'error' when it could not be read
 *  (offline): a failed read is not "off". */
export async function getReminder(): Promise<number | null | 'error'> {
  const { data, error } = await supabase().rpc('baby_push_get', { p_token: deviceToken(TOKEN_KEY) });
  if (error) return 'error';
  return typeof data === 'number' ? data : null;
}

export type EnableResult = 'ok' | 'unsupported' | 'denied' | 'error';

export async function enableReminders(everyMinutes: number): Promise<EnableResult> {
  if (!pushSupported()) return 'unsupported';
  const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (permission !== 'granted') return 'denied';
  const sub = await ensurePushSubscription(VAPID_PUBLIC);
  if (!sub) return 'error';
  const json = sub.toJSON();
  const { data, error } = await supabase().rpc('baby_push_save', {
    p_token: deviceToken(TOKEN_KEY),
    p_endpoint: sub.endpoint,
    p_p256dh: json.keys?.p256dh ?? '',
    p_auth: json.keys?.auth ?? '',
    p_every_minutes: everyMinutes,
  });
  return !error && data === true ? 'ok' : 'error';
}

export async function disableReminders(): Promise<boolean> {
  const { data, error } = await supabase().rpc('baby_push_remove', { p_token: deviceToken(TOKEN_KEY) });
  return !error && data === true;
}
