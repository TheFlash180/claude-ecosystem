import { useEffect, useState } from 'react';
import { Bell, BellOff } from 'lucide-react';
import { supabaseConfigured } from '@ecosystem/shared';
import {
  disableMorning, enableMorning, morningStatus, type MorningState,
} from '../lib/morning';

/** One line at the foot of the hub: the switch for the 07:00 summary. */
export function MorningSummary() {
  const [state, setState] = useState<MorningState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!supabaseConfigured()) return;
    let live = true;
    void morningStatus().then(s => { if (live) setState(s); }).catch(() => { if (live) setState('off'); });
    return () => { live = false; };
  }, []);

  if (state === null) return null;

  const toggle = async () => {
    setBusy(true);
    try {
      setState(state === 'on' ? await disableMorning() : await enableMorning());
    } catch {
      // Leave the state as it was; the next tap tries again.
    } finally {
      setBusy(false);
    }
  };

  if (state === 'unsupported') {
    return (
      <p className="morning">
        <BellOff size={14} aria-hidden="true" />
        <span>Add the hub to your home screen to get a 07:00 summary.</span>
      </p>
    );
  }
  if (state === 'denied') {
    return (
      <p className="morning">
        <BellOff size={14} aria-hidden="true" />
        <span>Notifications are blocked for this site. Allow them in the browser to get the 07:00 summary.</span>
      </p>
    );
  }

  const on = state === 'on';
  return (
    <p className="morning">
      <Bell size={14} aria-hidden="true" />
      {/* Short enough for one line on a phone; the quiet-day rule is in the
          tooltip rather than wrapping the bell onto a line of its own. */}
      <span title="Sent only on days with something on — a quiet day sends nothing.">
        {on ? '07:00 summary is on' : 'Get a 07:00 summary of the day'}
      </span>
      <button type="button" className="morning-btn" onClick={() => void toggle()} disabled={busy}>
        {busy ? '…' : on ? 'Turn off' : 'Turn on'}
      </button>
    </p>
  );
}

export const MORNING_CSS = `
.morning {
  display: flex; align-items: center; gap: 8px;
  margin: 22px 0 0; font-size: 0.82rem; line-height: 1.4; color: var(--text-dim);
}
.morning svg { flex: none; }
.morning-btn {
  margin-left: auto; min-height: 44px; padding: 0 2px 0 14px;
  font: inherit; font-weight: 600; color: var(--text);
  background: none; border: 0; cursor: pointer; white-space: nowrap;
}
.morning-btn:focus-visible { outline: 2px solid var(--text-dim); outline-offset: 2px; border-radius: 6px; }
.morning-btn:disabled { opacity: 0.6; cursor: default; }
`;
