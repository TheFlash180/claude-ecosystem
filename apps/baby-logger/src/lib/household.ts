// The signed-in person and the baby: read from the server, kept on the phone
// so the app can open without it.
//
// Nothing here ever creates a row. The app used to insert a baby whenever the
// read came back without one, and a read that failed came back without one:
// one 503 made blank babies and put the pregnancy screen up. The baby's row
// exists, and profiles are filled by the signup trigger.
import type { Session } from '@supabase/supabase-js';
import type { Baby, UserProfile } from '../types';
import { supabase } from './supabase';
import { withTimeout } from './timeout';

const KEY = 'baby-logger:household';
const READ_TIMEOUT_MS = 15000;

export interface Household {
  userId: string;
  profile: UserProfile;
  baby: Baby;
}

export type HouseholdResult =
  | { kind: 'ok'; household: Household }
  /** Read cleanly and there is no baby this account may see. */
  | { kind: 'no-access' }
  /** Not read. Says nothing about what is there. */
  | { kind: 'failed' };

/** The last household read on this phone, if it was this user's. */
export function savedHousehold(userId: string | null): Household | null {
  if (!userId) return null;
  try {
    const h = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Household | null;
    return h && h.userId === userId && h.baby?.id && h.profile ? h : null;
  } catch {
    return null;
  }
}

export function saveHousehold(h: Household) {
  try { localStorage.setItem(KEY, JSON.stringify(h)); } catch { /* full: next open needs signal */ }
}

export function clearHousehold() {
  try { localStorage.removeItem(KEY); } catch { /* blocked */ }
}

export async function loadHousehold(session: Session): Promise<HouseholdResult> {
  const sb = supabase();
  const userId = session.user.id;
  try {
    const [p, b] = await withTimeout(Promise.all([
      sb.from('profiles').select('*').eq('id', userId).limit(1),
      // Ordered, so if there were ever two rows every phone picks the same.
      sb.from('babies').select('*').order('created_at').limit(1),
    ]), READ_TIMEOUT_MS);
    if (p.error || b.error || !p.data || !b.data) return { kind: 'failed' };
    const baby = b.data[0] as Baby | undefined;
    if (!baby) return { kind: 'no-access' };
    const profile = (p.data[0] as UserProfile | undefined)
      ?? { id: userId, display_name: (session.user.email ?? '').split('@')[0] };
    return { kind: 'ok', household: { userId, profile, baby } };
  } catch {
    return { kind: 'failed' };
  }
}
