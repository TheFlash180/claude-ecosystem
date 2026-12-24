// "No session" is not "signed out": the rule and the reason are in
// packages/shared/src/session.ts, which Workout Plan and the hub use too.
import { sessionState as sharedSessionState, type SessionState } from '@ecosystem/shared';
import { supabase } from './supabase';

export { storedUserId } from '@ecosystem/shared';
export type { SessionState } from '@ecosystem/shared';

export const sessionState = (): Promise<SessionState> => sharedSessionState(supabase());
