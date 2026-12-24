import { useEffect, useRef, useState } from 'react';

/** The time, moving on every `everyMs` while the page is on screen and the
 *  moment it comes back. Timers stop while a phone sleeps, so without the
 *  second half a page left open shows the time it was put away.
 *
 *  `onTick` hears which of the two it was. */
export function useNow(everyMs: number, onTick?: (cameBack: boolean) => void): number {
  const [now, setNow] = useState(Date.now);
  const latest = useRef(onTick);
  latest.current = onTick;
  useEffect(() => {
    const tick = (cameBack: boolean) => {
      if (document.visibilityState !== 'visible') return;
      setNow(Date.now());
      latest.current?.(cameBack);
    };
    const back = () => tick(true);
    // Back from one of the apps with the back button: the page was kept whole.
    const restored = (e: PageTransitionEvent) => { if (e.persisted) back(); };
    const t = setInterval(() => tick(false), everyMs);
    document.addEventListener('visibilitychange', back);
    window.addEventListener('pageshow', restored);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('pageshow', restored);
    };
  }, [everyMs]);
  return now;
}
