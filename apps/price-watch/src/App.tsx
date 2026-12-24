import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { AlertTriangle, Bell, BellOff, Plus, Tag } from 'lucide-react';
import { LoadNotice, useLoad } from '@ecosystem/shared';
import { P, type SourceHealth, type TrackedProduct } from './lib/config';
import { assess, formatRand, stats } from './lib/price';
import { seriesFor } from './lib/compare';
import {
  addShopLink, decideLink, fetchSources, fetchTracked, registerPush, setTarget, trackProduct, untrack,
  type SearchHit,
} from './lib/store';
import { standing } from './lib/units';
import { AddSheet } from './components/AddSheet';
import { HistorySheet } from './components/HistorySheet';
import { ProductCard } from './components/ProductCard';

/** A source that has not reported in this long is treated as broken. Silence
 *  and "nothing changed" look identical otherwise, and the whole point of the
 *  app is that something is watching on your behalf. */
const STALE_HOURS = 30;

/** The shops that have not reported in time, by name: with four shops,
 *  "prices may be out of date" is not enough to act on. */
function staleShops(sources: SourceHealth[]): string[] {
  return sources
    .filter(s =>
      s.enabled && (
        s.lastOkAt === null ||
        Date.now() - Date.parse(s.lastOkAt) > STALE_HOURS * 3600000
      ))
    .map(s => s.label);
}

const NO_ITEMS: TrackedProduct[] = [];
const NO_SOURCES: SourceHealth[] = [];

export default function App() {
  const tracked = useLoad('price-watch:tracked', async () => {
    const [items, sources] = await Promise.all([fetchTracked(), fetchSources()]);
    return items && { items, sources };
  });
  const items = tracked.data?.items ?? NO_ITEMS;
  const sources = tracked.data?.sources ?? NO_SOURCES;
  const load = tracked.reload;
  const [adding, setAdding] = useState(false);
  const [pushOn, setPushOn] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [historyFor, setHistoryFor] = useState<string | null>(null);

  // The history sheet is a browser history entry, so Android's back button
  // closes it instead of leaving the app — the same rule as Meal Prep's
  // recipe sheet.
  useEffect(() => {
    const onPop = () => setHistoryFor(null);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const openHistory = useCallback((trackId: string) => {
    window.history.pushState({ pwHistory: true }, '');
    setHistoryFor(trackId);
  }, []);
  const closeHistory = useCallback(() => {
    if ((window.history.state as { pwHistory?: boolean } | null)?.pwHistory) window.history.back();
    else setHistoryFor(null);
  }, []);
  const historyItem = historyFor ? items.find(i => i.track.id === historyFor) ?? null : null;

  const say = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(t => (t === msg ? null : t)), 2600);
  }, []);

  useEffect(() => {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      setPushOn(true);
    }
  }, []);

  const trackedKeys = useMemo(
    () => new Set(items.map(i => `${i.product.retailer}:${i.product.externalId}`)),
    [items],
  );

  // Anything under target or at its lowest deserves to be seen first — that is
  // the moment the app exists to catch.
  const ordered = useMemo(() => {
    const rank = (i: TrackedProduct) => {
      const cur = stats(seriesFor(i)).current;
      if (i.track.targetPrice !== null && cur !== null && cur <= i.track.targetPrice) return 0;
      const v = assess(seriesFor(i)).verdict;
      if (v === 'lowest') return 1;
      if (v === 'good') return 2;
      return 3;
    };
    return [...items].sort((a, b) => rank(a) - rank(b));
  }, [items]);

  const standings = useMemo(() => standing(items), [items]);

  const savings = useMemo(() => {
    // What the tracked basket costs now versus what it typically costs. Only
    // products with enough history to have a real "typical" are counted.
    let total = 0;
    for (const i of items) {
      const series = seriesFor(i);
      const st = stats(series);
      if (assess(series).verdict === 'unknown') continue;
      if (st.current !== null && st.typical !== null && st.typical > st.current) {
        total += st.typical - st.current;
      }
    }
    return total;
  }, [items]);

  const onAdd = async (hit: SearchHit) => {
    setAdding(false);
    const ok = await trackProduct(hit, null);
    say(ok ? 'Tracking started' : 'Could not add that product');
    if (ok) await load();
  };

  const onSetTarget = async (trackId: string, target: number | null) => {
    const ok = await setTarget(trackId, target);
    if (!ok) { say('Could not save that target'); return; }
    say(target === null ? 'Target cleared' : `Alerting under ${formatRand(target)}`);
    await load();
  };

  const onDecide = async (linkId: string, confirm: boolean) => {
    const ok = await decideLink(linkId, confirm);
    if (!ok) { say('Could not save that'); return; }
    say(confirm ? 'Added to the comparison' : 'Will not suggest that again');
    await load();
  };

  const onAddLink = async (trackId: string, url: string): Promise<boolean> => {
    const res = await addShopLink(trackId, url);
    if (res === 'bad-link') { say('That is not a Baby City, Checkers or PnP product link'); return false; }
    if (res === 'failed') { say('Could not add that link'); return false; }
    say('Added: its price arrives within half an hour');
    await load();
    return true;
  };

  const onRemove = async (trackId: string) => {
    const ok = await untrack(trackId);
    if (!ok) { say('Could not stop tracking'); return; }
    tracked.edit(d => ({ ...d, items: d.items.filter(i => i.track.id !== trackId) }));
    say('Stopped tracking');
    await load();
  };

  const onPush = async () => {
    const ok = await registerPush();
    setPushOn(ok);
    say(ok ? 'Price alerts on' : 'Notifications were not allowed');
  };

  return (
    <div style={{
      background: P.bg, minHeight: '100vh', fontFamily: P.body,
      maxWidth: 560, margin: '0 auto', color: P.text,
    }}>
      <style>{`
        * { box-sizing: border-box; }
        body { margin: 0; background: ${P.bg}; }
        button:focus-visible, input:focus-visible, a:focus-visible {
          outline: 2px solid ${P.violet}; outline-offset: 2px;
        }
        @keyframes pw-spin { to { transform: translateY(-50%) rotate(360deg) } }
      `}</style>

      {toast && (
        <div role="status" style={{
          position: 'fixed', top: 'calc(14px + env(safe-area-inset-top))', left: '50%',
          transform: 'translateX(-50%)', zIndex: 200,
          background: '#1A1526', border: `1px solid ${P.violet}`, color: P.text,
          padding: '11px 20px', borderRadius: 24, fontSize: 13.5, fontWeight: 500,
          boxShadow: '0 4px 24px rgba(0,0,0,0.6)', whiteSpace: 'nowrap', pointerEvents: 'none',
        } as CSSProperties}>
          {toast}
        </div>
      )}

      <header style={{
        display: 'flex', alignItems: 'center', gap: 10,
        padding: 'calc(16px + env(safe-area-inset-top)) 16px 12px',
      }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1 style={{
            margin: 0, fontFamily: P.display, fontSize: 21, fontWeight: 700,
            letterSpacing: '-0.02em',
          }}>
            Price Watch
          </h1>
          <p style={{ margin: '3px 0 0', fontSize: 12, color: P.muted }}>
            {!tracked.data
              ? (tracked.state === 'failed' ? "Can't reach the server" : 'Loading…')
              : items.length === 0
              ? 'Nothing tracked yet'
              : `${items.length} product${items.length === 1 ? '' : 's'}`}
            {savings > 0 && (
              <> · <span style={{ color: P.green }}>{formatRand(savings)} below usual</span></>
            )}
          </p>
        </div>

        <button
          onClick={() => void onPush()}
          aria-label={pushOn ? 'Price alerts are on' : 'Turn on price alerts'}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 5,
            background: pushOn ? `${P.violet}1F` : 'transparent',
            color: pushOn ? P.violet : P.muted,
            border: `1px solid ${pushOn ? P.violet : P.border}`,
            borderRadius: 999, padding: '7px 12px', cursor: 'pointer',
            fontSize: 12.5, fontWeight: 600, fontFamily: P.body,
          }}
        >
          {pushOn ? <Bell size={14} /> : <BellOff size={14} />}
          {pushOn ? 'Alerts on' : 'Alerts off'}
        </button>
      </header>

      <main style={{ padding: '0 14px 100px' }}>
        {staleShops(sources).length > 0 && (
          <div style={{
            display: 'flex', gap: 9, alignItems: 'flex-start',
            background: `${P.amber}14`, border: `1px solid ${P.amber}40`,
            borderRadius: 12, padding: '10px 12px', marginBottom: 12,
          }}>
            <AlertTriangle size={15} color={P.amber} style={{ flexShrink: 0, marginTop: 1 }} />
            <p style={{ margin: 0, fontSize: 12, color: P.sub, lineHeight: 1.45 }}>
              {(() => {
                const names = staleShops(sources);
                const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
                return `${list} ${names.length === 1 ? 'has' : 'have'} not refreshed in over a day, so ${names.length === 1 ? 'its' : 'their'} prices below may be out of date.`;
              })()}
            </p>
          </div>
        )}

        <LoadNotice
          load={tracked} what="your products" color={P.amber}
          missing="prices may have changed since"
        />
        {!tracked.data ? tracked.state !== 'failed' && (
          <p style={{ color: P.muted, fontSize: 13, padding: '30px 4px' }}>Loading…</p>
        ) : items.length === 0 ? (
          <div style={{
            textAlign: 'center', padding: '52px 22px',
            border: `1px dashed ${P.border}`, borderRadius: 16,
          }}>
            <Tag size={26} color={P.violet} />
            <h2 style={{
              margin: '12px 0 6px', fontFamily: P.display, fontSize: 17, fontWeight: 700,
            }}>
              Watch a price
            </h2>
            <p style={{ margin: 0, fontSize: 13, color: P.sub, lineHeight: 1.5 }}>
              Add something from Takealot, Baby City, Checkers or PnP and Price Watch records what it really costs,
              day by day — so when a sale turns up you can tell whether it is one.
            </p>
          </div>
        ) : (
          <div style={{ display: 'grid', gap: 10 }}>
            {ordered.map(item => (
              <ProductCard
                key={item.track.id}
                item={item}
                standing={standings.get(item.track.id)}
                onSetTarget={(id, t) => void onSetTarget(id, t)}
                onRemove={id => void onRemove(id)}
                onOpenHistory={openHistory}
                onDecide={(id, c) => void onDecide(id, c)}
                onAddLink={onAddLink}
              />
            ))}
            <p style={{ margin: '4px 4px 0', fontSize: 11.5, color: P.muted, lineHeight: 1.5 }}>
              Check Amazon opens a search there. Price Watch cannot read Amazon's prices, so look for the exact
              product, sold by Amazon itself, before you compare.
            </p>
          </div>
        )}
      </main>

      <button
        onClick={() => setAdding(true)}
        aria-label="Add a product"
        style={{
          position: 'fixed', right: 18,
          bottom: 'calc(18px + env(safe-area-inset-bottom))',
          width: 52, height: 52, borderRadius: 26,
          background: P.violet, color: P.bg, border: 'none',
          display: 'grid', placeItems: 'center', cursor: 'pointer',
          boxShadow: '0 8px 24px #0007', zIndex: 30,
        }}
      >
        <Plus size={24} />
      </button>

      {historyItem && <HistorySheet item={historyItem} onClose={closeHistory} />}

      <AddSheet
        open={adding}
        onClose={() => setAdding(false)}
        onAdd={hit => void onAdd(hit)}
        tracked={trackedKeys}
      />
    </div>
  );
}
