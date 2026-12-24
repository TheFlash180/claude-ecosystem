import { useEffect, useRef, useState } from 'react';
import { Loader2, Package, Search, X } from 'lucide-react';
import { P } from '../lib/config';
import { formatRand } from '../lib/price';
import { hitFromShopLink, searchMany, searchProducts, type SearchHit } from '../lib/store';
import { essentialHits, essentialQueries, hitUnit, type EssentialKind } from '../lib/units';

/** The baby things worth comparing by the unit, and the sizes each comes in. */
const ESSENTIALS: { kind: EssentialKind; label: string; sizeWord: string; sizes: string[] }[] = [
  { kind: 'nappy', label: 'Nappies', sizeWord: 'Size', sizes: ['0', '1', '2', '3', '4', '5', '6'] },
  { kind: 'wipe', label: 'Wipes', sizeWord: '', sizes: [] },
  { kind: 'formula', label: 'Formula', sizeWord: 'Stage', sizes: ['1', '2', '3'] },
];

interface Props {
  open: boolean;
  onClose: () => void;
  onAdd: (hit: SearchHit) => void;
  /** Already-tracked external ids, so the sheet can say so instead of letting
   *  someone add the same thing twice and wonder why nothing happened. */
  tracked: Set<string>;
}

export function AddSheet({ open, onClose, onAdd, tracked }: Props) {
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);
  const [kind, setKind] = useState<EssentialKind | null>(null);
  const [size, setSize] = useState<string | null>(null);
  // Guards against an earlier, slower response overwriting a later one.
  const runRef = useRef(0);

  useEffect(() => {
    if (!open) {
      runRef.current++;
      setQuery(''); setHits([]); setError(null); setSearched(false); setBusy(false);
      setKind(null); setSize(null);
    }
  }, [open]);

  const essential = ESSENTIALS.find(e => e.kind === kind) ?? null;

  const browse = async (k: EssentialKind, s: string | null) => {
    setKind(k); setSize(s); setHits([]); setError(null); setSearched(false);
    const run = ++runRef.current;
    if (s === null && k !== 'wipe') { setBusy(false); return; } // a size comes first
    setBusy(true);
    const out = await searchMany(essentialQueries(k, s));
    if (run !== runRef.current) return;
    setHits(essentialHits(out.results, k, s));
    setError(out.error);
    setSearched(true);
    setBusy(false);
  };

  useEffect(() => {
    const q = query.trim();
    if (q === '') return; // the buttons, or nothing yet
    setKind(null); setSize(null);
    // Whatever was still on its way answers a question no longer asked.
    runRef.current++;
    if (q.length < 2) { setHits([]); setSearched(false); setError(null); setBusy(false); return; }

    // A product link from Baby City, Checkers or PnP is tracked as it is:
    // there is nothing to search, and the match job gives it its first price
    // within half an hour.
    const pasted = hitFromShopLink(q);
    if (pasted) { setHits([pasted]); setError(null); setSearched(true); setBusy(false); return; }

    const run = ++runRef.current;
    setBusy(true);
    const timer = setTimeout(async () => {
      const out = await searchProducts(q);
      if (run !== runRef.current) return; // a newer search has started
      setHits(out.results);
      setError(out.error);
      setSearched(true);
      setBusy(false);
    }, 350);

    return () => clearTimeout(timer);
  }, [query]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Add a product"
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, background: '#000A', zIndex: 50,
        display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          background: P.surface, borderTop: `1px solid ${P.border}`,
          borderRadius: '18px 18px 0 0', width: '100%', maxWidth: 560,
          maxHeight: '88vh', display: 'flex', flexDirection: 'column',
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}
      >
        <header style={{
          display: 'flex', alignItems: 'center', gap: 10,
          padding: '14px 16px 10px', borderBottom: `1px solid ${P.border}`,
        }}>
          <h2 style={{
            margin: 0, flex: 1, fontFamily: P.display, fontSize: 16,
            fontWeight: 700, color: P.text,
          }}>
            Track a product
          </h2>
          <button onClick={onClose} aria-label="Close" style={{
            background: 'transparent', border: 'none', color: P.sub, cursor: 'pointer', padding: 4,
          }}>
            <X size={18} />
          </button>
        </header>

        <div style={{ padding: '12px 16px' }}>
          <div style={{ position: 'relative' }}>
            <Search size={15} color={P.muted} style={{
              position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)',
            }} />
            <input
              autoFocus
              value={query}
              onChange={e => {
                setQuery(e.target.value);
                if (e.target.value.trim() === '') {
                  runRef.current++;
                  setHits([]); setSearched(false); setError(null); setBusy(false);
                }
              }}
              placeholder="Search Takealot, or paste a link"
              style={{
                width: '100%', boxSizing: 'border-box',
                background: P.raised, color: P.text,
                border: `1px solid ${P.border}`, borderRadius: 12,
                // 16px: iOS zooms the whole page into any smaller input.
                padding: '11px 12px 11px 32px', fontSize: 16, fontFamily: P.body,
              }}
            />
            {busy && (
              <Loader2 size={15} color={P.muted} style={{
                position: 'absolute', right: 11, top: '50%', transform: 'translateY(-50%)',
                animation: 'pw-spin 1s linear infinite',
              }} />
            )}
          </div>
          <p style={{ margin: '8px 2px 0', fontSize: 11, color: P.muted, fontFamily: P.body }}>
            Pasting a link is the reliable way to get one exact product. Takealot,
            Baby City, Checkers and PnP links all work.
          </p>

          {query.trim() === '' && (
            <div style={{ display: 'grid', gap: 8, marginTop: 12 }}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <span style={{ fontSize: 12, color: P.sub, fontFamily: P.body }}>For the baby:</span>
                {ESSENTIALS.map(e => (
                  <button key={e.kind} aria-pressed={kind === e.kind} style={chip(kind === e.kind)}
                          onClick={() => void browse(e.kind, null)}>
                    {e.label}
                  </button>
                ))}
              </div>
              {essential && essential.sizes.length > 0 && (
                <div role="group" aria-label={essential.sizeWord} style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <span style={{ fontSize: 12, color: P.sub, fontFamily: P.body }}>{essential.sizeWord}</span>
                  {essential.sizes.map(s => (
                    <button key={s} aria-pressed={size === s} aria-label={`${essential.sizeWord} ${s}`}
                            style={{ ...chip(size === s), minWidth: 38 }}
                            onClick={() => void browse(essential.kind, s)}>
                      {s}
                    </button>
                  ))}
                </div>
              )}
              {essential && hits.length > 0 && (
                <p style={{ margin: 0, fontSize: 11.5, color: P.muted, fontFamily: P.body, lineHeight: 1.45 }}>
                  Takealot, cheapest {kind === 'formula' ? 'by weight' : `per ${kind}`} first. Track one and
                  Baby City and PnP are searched for the same pack.
                  {kind === 'formula' && ' Formulas are not all alike: check with your clinic before changing.'}
                </p>
              )}
            </div>
          )}
        </div>

        <div style={{ overflowY: 'auto', padding: '0 10px 14px', display: 'grid', gap: 6 }}>
          {error && (
            <p style={{
              margin: '4px 6px', fontSize: 13, color: P.amber, fontFamily: P.body,
            }}>
              {error}. Nothing was added — try again in a moment.
            </p>
          )}

          {!error && searched && hits.length === 0 && (
            <p style={{ margin: '4px 6px', fontSize: 13, color: P.sub, fontFamily: P.body }}>
              {query.trim() !== ''
                ? <>Nothing found for “{query.trim()}”.</>
                : <>Nothing found with a pack size that could be read. Try searching by name.</>}
            </p>
          )}

          {hits.map(hit => {
            const unit = hitUnit(hit);
            const already = tracked.has(`${hit.retailer}:${hit.externalId}`);
            return (
              <button
                key={hit.externalId}
                onClick={() => { if (!already) onAdd(hit); }}
                disabled={already}
                style={{
                  display: 'flex', gap: 10, alignItems: 'center', textAlign: 'left',
                  background: 'transparent', border: `1px solid ${P.border}`,
                  borderRadius: 12, padding: 9,
                  cursor: already ? 'default' : 'pointer',
                  opacity: already ? 0.5 : 1,
                  width: '100%',
                }}
              >
                {hit.imageUrl ? (
                  <img src={hit.imageUrl} alt="" loading="lazy" style={{
                    width: 42, height: 42, objectFit: 'contain',
                    borderRadius: 8, background: '#fff', flexShrink: 0,
                  }} />
                ) : (
                  <div style={{
                    width: 42, height: 42, borderRadius: 8, background: P.raised,
                    display: 'grid', placeItems: 'center', flexShrink: 0,
                  }}>
                    <Package size={16} color={P.muted} />
                  </div>
                )}

                <span style={{ minWidth: 0, flex: 1 }}>
                  <span style={{
                    display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                    fontSize: 13, color: P.text, fontFamily: P.body, lineHeight: 1.3,
                  }}>
                    {hit.title}
                  </span>
                  <span style={{
                    display: 'block', marginTop: 3, fontSize: 12,
                    color: P.violet, fontWeight: 600, fontFamily: P.body,
                  }}>
                    {hit.price === null
                      ? <span style={{ color: P.sub, fontWeight: 400 }}>Price arrives within half an hour</span>
                      : <>{hit.hasVariants ? 'from ' : ''}{formatRand(hit.price)}</>}
                    {unit && <span style={{ color: P.text }}> · {unit.text}</span>}
                    {already && <span style={{ color: P.muted, fontWeight: 400 }}> · already tracked</span>}
                    {!already && !hit.inStock && (
                      <span style={{ color: P.amber, fontWeight: 400 }}> · out of stock</span>
                    )}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function chip(on: boolean): React.CSSProperties {
  return {
    background: on ? `${P.violet}2A` : 'transparent', color: on ? P.violet : P.text,
    border: `1px solid ${on ? P.violet : P.border}`, borderRadius: 999,
    padding: '8px 13px', fontSize: 13, fontWeight: 600, fontFamily: P.body, cursor: 'pointer',
  };
}
