import { useCallback, useEffect, useRef, useState } from 'react';
import { useRetry } from '@ecosystem/shared';
import { buildToday, missingLine, quietLine, type TodayInput } from '../lib/today';
import { ALL, canRead, EMPTY, fetchSource, nameOf, type Key } from '../lib/todayData';
import { metaFor } from '../lib/appMeta';
import { useNow } from '../lib/useNow';

/** While the hub is open the last feed is read this often: the other phone may
 *  have logged one. The rest changes about once a day and is read on opening
 *  the hub and on coming back to it. */
const EVERY_MS = 60_000;

export function Today() {
  const [input, setInput] = useState<TodayInput>(EMPTY);
  const [pending, setPending] = useState<ReadonlySet<Key>>(() => new Set(ALL));
  const [failed, setFailed] = useState<ReadonlySet<Key>>(new Set());
  const [slow, setSlow] = useState(false);
  // Each source's newest read has a number, and only its answer counts: one
  // sent before the phone slept can arrive after the one sent on waking.
  const turn = useRef(new Map<Key, number>());
  const reading = useRef(new Set<Key>());

  const load = useCallback((keys: Key[]) => {
    if (!canRead()) return;
    for (const key of keys) {
      const mine = (turn.current.get(key) ?? 0) + 1;
      turn.current.set(key, mine);
      reading.current.add(key);
      void fetchSource(key).then(got => {
        if (turn.current.get(key) !== mine) return;
        reading.current.delete(key);
        if (got) setInput(i => ({ ...i, [key]: got.value }));
        setPending(s => without(s, key));
        setFailed(s => (got ? without(s, key) : new Set(s).add(key)));
      });
    }
  }, []);
  /** For timers, which would otherwise keep replacing a slow read that was
   *  about to answer. */
  const poll = (keys: Key[]) => load(keys.filter(k => !reading.current.has(k)));

  useEffect(() => {
    load(ALL);
    const t = setTimeout(() => setSlow(true), 3000);
    return () => clearTimeout(t);
  }, [load]);
  const tick = useNow(EVERY_MS, cameBack => (cameBack ? load(ALL) : poll(['baby'])));
  useRetry(failed.size > 0, () => poll([...failed]));

  // A read can finish after the last tick, and "Fed" must not count from then.
  const cards = buildToday(input, Math.max(tick, input.baby?.readAt ?? 0));
  const line = !canRead() || (pending.size > 0 && !slow) ? null
    : failed.size > 0 ? missingLine(ALL.filter(k => failed.has(k)).map(nameOf), cards.length)
      : pending.size > 0 ? 'Still checking today…'
        : quietLine(cards);

  return (
    <section className="today" aria-label="Today">
      {cards.map(card => (
        <a
          key={card.key}
          className={`today-card${card.key === 'baby' ? ' today-card--first' : ''}`}
          href={card.href}
          style={{ ['--tile' as string]: metaFor(card.slug).color }}
        >
          <span className="today-label">{card.label}</span>
          <span className="today-main">
            <span className="today-headline">{card.headline}</span>
            {card.when && <span className="today-when">{card.when}</span>}
          </span>
          {card.detail && <span className="today-detail">{card.detail}</span>}
        </a>
      ))}
      {line && <p className="today-line" role="status">{line}</p>}
    </section>
  );
}

function without(s: ReadonlySet<Key>, key: Key): ReadonlySet<Key> {
  if (!s.has(key)) return s;
  const next = new Set(s);
  next.delete(key);
  return next;
}

export const TODAY_CSS = `
.today { display: grid; gap: 10px; }
.today-line { margin: 2px; font-size: 0.88rem; line-height: 1.45; color: var(--text-dim); }

.today-card {
  display: flex; flex-direction: column; gap: 2px;
  padding: 12px 14px; text-decoration: none; color: inherit;
  background: var(--surface); border: 1px solid var(--border); border-radius: 12px;
  transition: border-color 160ms ease;
}
.today-card:hover { border-color: var(--tile); }
.today-card:focus-visible { outline: 2px solid var(--tile); outline-offset: 2px; }

.today-label { font-size: 0.8rem; font-weight: 600; color: var(--tile); }
.today-main { display: flex; justify-content: space-between; align-items: baseline; gap: 14px; }
.today-headline {
  min-width: 0; font-size: 0.96rem; font-weight: 600; line-height: 1.35;
  overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
}
.today-when { flex: none; font-size: 0.86rem; color: var(--text); font-variant-numeric: tabular-nums; }
.today-detail { font-size: 0.82rem; line-height: 1.4; color: var(--text-dim); }

/* The one thing looked up most, and at 3am. */
.today-card--first {
  padding: 17px 18px 18px; border-radius: 14px;
  border-color: color-mix(in srgb, var(--tile) 42%, var(--border));
  background: linear-gradient(180deg, color-mix(in srgb, var(--tile) 11%, var(--surface)), var(--surface));
}
.today-card--first .today-headline {
  font-size: 1.75rem; font-weight: 700; letter-spacing: -0.02em; line-height: 1.2;
  font-variant-numeric: tabular-nums;
}
.today-card--first .today-detail { font-size: 0.92rem; }
`;
