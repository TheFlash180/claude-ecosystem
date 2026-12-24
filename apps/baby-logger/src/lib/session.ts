// Who is signed in, without needing the network to find out.
//
// supabase-js answers "no session" both when nobody is signed in and when the
// hourly token has run out and there is no signal to renew it. Reading the
// second as the first put a login screen (which cannot work offline) in front
// of the one app that has to work at 3am in a dead spot. The difference is on
// the phone: the library keeps the stored session through a failed renewal
// and removes it only on a real sign-out or a refused token.
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { withTimeout } from './timeout';

/** The library retries a renewal for up to 30 seconds; nothing here waits
 *  that long. The renewal carries on by itself in the background. */
const SESSION_TIMEOUT_MS = 4000;

export type SessionState =
  | { kind: 'in'; session: Session }
  | { kind: 'out' }
  | { kind: 'unreachable' };

/** supabase-js's own key: `sb-<project ref>-auth-token`. */
function storageKey(): string | null {
  try {
    const url = new URL(import.meta.env.VITE_SUPABASE_URL as string);
    return `sb-${url.hostname.split('.')[0]}-auth-token`;
  } catch {
    return null;
  }
}

/** The user this phone is signed in as, or null when it is signed out. */
export function storedUserId(): string | null {
  const key = storageKey();
  if (!key) return null;
  try {
    const raw = localStorage.getItem(key);
    const id = raw ? (JSON.parse(raw) as { user?: { id?: unknown } } | null)?.user?.id : null;
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}

export async function sessionState(): Promise<SessionState> {
  let session: Session | null = null;
  try {
    const r = await withTimeout(supabase().auth.getSession(), SESSION_TIMEOUT_MS);
    session = r.data.session;
  } catch { /* timed out: decided by what is stored */ }
  if (session) return { kind: 'in', session };
  return storedUserId() === null ? { kind: 'out' } : { kind: 'unreachable' };
}
