import { useState } from 'react';
import {
  ArrowDownToLine, Bell, Check, ChevronRight, ExternalLink, Link2, Package, Search, Store, Trash2,
  TrendingDown, TrendingUp, X,
} from 'lucide-react';
import { amazonSearchUrl } from '../lib/amazon';
import { P, shopName, type TrackedProduct } from '../lib/config';
import { currentBest, others, seriesFor, unreadable } from '../lib/compare';
import {
  assess, formatRand, lastChange, latest, shortDate, stats, targetContext,
  targetSuggestions, type TargetSuggestion,
} from '../lib/price';
import { unitFor } from '../lib/units';
import { Sparkline } from './Sparkline';

const VERDICT_COLOR: Record<string, string> = {
  lowest: P.green,
  good: P.green,
  typical: P.sub,
  high: P.amber,
  unknown: P.muted,
};

interface Props {
  item: TrackedProduct;
  /** How its unit price stands against the same size of nappy (and so on)
   *  also tracked, when there is one to compare with. */
  standing?: { cheapest: boolean; of: number };
  onSetTarget: (trackId: string, target: number | null) => void;
  onRemove: (trackId: string) => void;
  onOpenHistory: (trackId: string) => void;
  /** "Same product?" answered. */
  onDecide: (linkId: string, confirm: boolean) => void;
  /** A product link pasted from another shop. */
  onAddLink: (trackId: string, url: string) => Promise<boolean>;
}

export function ProductCard({ item, standing, onSetTarget, onRemove, onOpenHistory, onDecide, onAddLink }: Props) {
  const { product, track } = item;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(track.targetPrice === null ? '' : String(track.targetPrice));
  const [linking, setLinking] = useState(false);
  const [linkDraft, setLinkDraft] = useState('');

  // Everything below is judged on the best price across this product's shops
  // (lib/compare.ts): only shops confirmed as the same thing, read lately.
  const history = seriesFor(item);
  const best = currentBest(item.offers);
  const alsoAt = others(item.offers, best);
  const stale = unreadable(item.offers);
  const asking = item.offers.filter(o => o.status === 'suggested' && o.history.length > 0);
  const waiting = item.offers.filter(o => o.status === 'confirmed' && o.history.length === 0);
  const multiShop = item.offers.some(o => o.status === 'confirmed');
  const buyAt = best?.offer.product ?? product;

  const st = stats(history);
  const a = assess(history);
  const move = lastChange(history);
  const now = latest(history);
  const unit = unitFor(product.title, st.current, product.hasVariants);
  const verdictColor = VERDICT_COLOR[a.verdict] ?? P.sub;

  const suggestions = targetSuggestions(st);
  const fromToday = suggestions.filter(sg => sg.group === 'today');
  const beatLow = suggestions.filter(sg => sg.group === 'low');
  const targetNote = targetContext(track.targetPrice, st);
  // While typing, say what the number in the box would mean before it is saved.
  const draftValue = Number(draft.trim().replace(/[^\d.]/g, ''));
  const draftNote = draft.trim() !== '' && draftValue > 0 ? targetContext(draftValue, st) : null;
  // One reading is not a record, so the low row stays hidden until there is
  // something to compare against — otherwise it just repeats today's price.
  const showLow = st.lowest !== null && st.observations >= 2;
  const atLow = showLow && st.current !== null && st.current <= st.lowest!;

  const commit = (value: number | null) => {
    onSetTarget(track.id, value);
    setEditing(false);
  };

  const saveTarget = () => {
    const raw = draft.trim().replace(/[^\d.]/g, '');
    commit(raw === '' ? null : Number(raw));
  };

  return (
    <article style={{
      // A grid item stretches to its widest line unless told otherwise, and
      // one long product title would push the card off a phone screen.
      minWidth: 0,
      background: P.surface,
      border: `1px solid ${P.border}`,
      borderRadius: 16,
      padding: 14,
      display: 'grid',
      gap: 12,
    }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
        {product.imageUrl ? (
          <img
            src={product.imageUrl}
            alt=""
            loading="lazy"
            style={{
              width: 56, height: 56, objectFit: 'contain', borderRadius: 10,
              background: '#fff', flexShrink: 0,
            }}
          />
        ) : (
          <div style={{
            width: 56, height: 56, borderRadius: 10, background: P.raised,
            display: 'grid', placeItems: 'center', flexShrink: 0,
          }}>
            <Package size={20} color={P.muted} />
          </div>
        )}

        <div style={{ minWidth: 0, flex: 1 }}>
          <h3 style={{
            margin: 0, fontFamily: P.body, fontSize: 14, fontWeight: 600,
            color: P.text, lineHeight: 1.3,
            display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
            overflow: 'hidden',
          }}>
            {product.title}
          </h3>
          <div style={{ marginTop: 4, fontSize: 11, color: P.muted, fontFamily: P.body }}>
            {product.brand ? `${product.brand} · ` : ''}{shopName(product.retailer)}
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
            {/* "from" matters: for a variant parent this is the cheapest
                option, and reading it as the price of the item you want is
                exactly the mistake this label prevents. */}
            {product.hasVariants && (
              <span style={{ fontSize: 11, color: P.muted, fontFamily: P.body }}>from</span>
            )}
            <span style={{
              fontFamily: P.display, fontSize: 26, fontWeight: 700, color: P.text,
              letterSpacing: '-0.02em',
            }}>
              {formatRand(st.current)}
            </span>
            {multiShop && best && (
              <span style={{ fontSize: 12, fontWeight: 600, color: P.sub, fontFamily: P.body }}>
                at {shopName(best.offer.product.retailer)}
              </span>
            )}
            {move && (
              <span style={{
                display: 'inline-flex', alignItems: 'center', gap: 3,
                fontSize: 12, fontWeight: 600, fontFamily: P.body,
                color: move.direction === 'down' ? P.green : P.red,
              }}>
                {move.direction === 'down' ? <TrendingDown size={13} /> : <TrendingUp size={13} />}
                {Math.abs(Math.round(move.pct))}%
              </span>
            )}
          </div>

          {unit && (
            <div style={{ marginTop: 3, fontSize: 12.5, color: P.sub, fontFamily: P.body }}>
              <strong style={{ color: P.text }}>{unit.text}</strong> · {unit.contents}
            </div>
          )}

          <div style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {standing?.cheapest && unit && (
              <span style={{
                fontSize: 11, fontWeight: 600, fontFamily: P.body, color: P.green,
                border: `1px solid ${P.green}44`, background: `${P.green}18`,
                borderRadius: 999, padding: '2px 8px',
              }}>
                Cheapest {unit.pack.kind === 'formula' ? 'by weight' : `per ${unit.pack.kind}`} of your {standing.of}
              </span>
            )}
            <span style={{
              fontSize: 11, fontWeight: 600, fontFamily: P.body, color: verdictColor,
              border: `1px solid ${verdictColor}44`, background: `${verdictColor}18`,
              borderRadius: 999, padding: '2px 8px',
            }}>
              {a.label}
            </span>
            {now && !now.inStock && (
              <span style={{
                fontSize: 11, fontWeight: 600, fontFamily: P.body, color: P.amber,
                border: `1px solid ${P.amber}44`, background: `${P.amber}18`,
                borderRadius: 999, padding: '2px 8px',
              }}>
                Out of stock
              </span>
            )}
            {product.delistedAt && (
              <span style={{
                fontSize: 11, fontWeight: 600, fontFamily: P.body, color: P.red,
                border: `1px solid ${P.red}44`, background: `${P.red}18`,
                borderRadius: 999, padding: '2px 8px',
              }}>
                No longer listed
              </span>
            )}
          </div>
        </div>

        {/* The way into the full history: the chart itself, plus a word under
            it, because a chart nobody knows is tappable is just a picture. */}
        <button
          onClick={() => onOpenHistory(track.id)}
          aria-label={`Price history for ${product.title}`}
          style={{
            display: 'grid', justifyItems: 'end', gap: 3, flexShrink: 0,
            background: 'transparent', border: 'none', padding: 0, cursor: 'pointer',
          }}
        >
          <Sparkline history={history} color={a.verdict === 'high' ? P.amber : P.violet} />
          <span style={{
            display: 'inline-flex', alignItems: 'center', gap: 1,
            fontSize: 11, fontWeight: 600, color: P.violet, fontFamily: P.body,
          }}>
            History <ChevronRight size={12} />
          </span>
        </button>
      </div>

      {/* The record, always on the card rather than only inside a verdict
          sentence: it is the number you compare today's price against, and it
          is what the target chips below are built from. */}
      {showLow && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
          background: P.raised, border: `1px solid ${P.border}`,
          borderRadius: 10, padding: '7px 10px',
          fontSize: 11.5, fontFamily: P.body, color: P.sub,
        }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <ArrowDownToLine size={12} color={P.green} />
            <span style={{ color: P.muted }}>Lowest seen</span>
            <strong style={{ color: atLow ? P.green : P.text, fontWeight: 700 }}>
              {formatRand(st.lowest)}
            </strong>
            {st.lowestAt && <span style={{ color: P.muted }}>· {shortDate(st.lowestAt)}</span>}
          </span>

          {atLow ? (
            <span style={{ color: P.green, marginLeft: 'auto', fontWeight: 600 }}>at that price now</span>
          ) : st.current !== null && st.lowest !== null ? (
            <span style={{ color: P.muted, marginLeft: 'auto' }}>
              {formatRand(st.current - st.lowest)} above it
            </span>
          ) : null}
        </div>
      )}

      <p style={{ margin: 0, fontSize: 12, color: P.sub, fontFamily: P.body, lineHeight: 1.45 }}>
        {a.detail}
        {a.fakeDiscount && (
          <>
            {' '}
            <span style={{ color: P.amber }}>
              Takealot shows a saving here, but this is what it has normally cost.
            </span>
          </>
        )}
      </p>

      {/* The other shops. What is compared is said, and so is what is not:
          a shop that could not be read and a shop that is dearer must never
          look the same. */}
      {(multiShop || stale.length > 0 || waiting.length > 0) && (
        <div style={{ display: 'grid', gap: 4, fontSize: 11.5, fontFamily: P.body, color: P.sub }}>
          {alsoAt.length > 0 && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <Store size={12} color={P.muted} />
              <span style={{ color: P.muted }}>Also:</span>
              {alsoAt.map(o => (
                <a key={o.offer.product.id} href={o.offer.product.url ?? undefined} target="_blank" rel="noopener noreferrer"
                   style={{ color: P.sub, textDecoration: 'none' }}>
                  {shopName(o.offer.product.retailer)} <strong style={{ color: P.text }}>{formatRand(o.price)}</strong>
                  {!o.inStock && <span style={{ color: P.amber }}> (out of stock)</span>}
                </a>
              ))}
            </div>
          )}
          {stale.map(o => (
            <div key={o.product.id} style={{ color: P.amber }}>
              Couldn't read {shopName(o.product.retailer)} lately, so it is left out for now.
            </div>
          ))}
          {waiting.map(o => (
            <div key={o.product.id} style={{ color: P.muted }}>
              {shopName(o.product.retailer)} added: its first price arrives within half an hour.
            </div>
          ))}
          {multiShop && (
            <div style={{ color: P.muted, fontSize: 10.5 }}>
              Online prices. Delivery, and loyalty prices like Smart Shopper or Xtra Savings, are not included.
            </div>
          )}
        </div>
      )}

      {/* Found by search, and only asked about: a similar title is a reason
          to ask, never a reason to compare. */}
      {asking.map(o => {
        const last = o.history[o.history.length - 1];
        return (
          <div key={o.product.id} style={{
            display: 'flex', gap: 10, alignItems: 'center', minWidth: 0,
            border: `1px dashed ${P.violet}66`, borderRadius: 12, padding: '8px 10px',
          }}>
            {o.product.imageUrl ? (
              <img src={o.product.imageUrl} alt="" loading="lazy" style={{
                width: 38, height: 38, objectFit: 'contain', borderRadius: 8, background: '#fff', flexShrink: 0,
              }} />
            ) : <Package size={18} color={P.muted} style={{ flexShrink: 0 }} />}
            <div style={{ flex: 1, minWidth: 0, fontFamily: P.body }}>
              <div style={{ fontSize: 11, color: P.violet, fontWeight: 600 }}>
                Possible match at {shopName(o.product.retailer)} · {formatRand(last.price)}
              </div>
              <a href={o.product.url ?? undefined} target="_blank" rel="noopener noreferrer" style={{
                display: 'block', fontSize: 12, color: P.text, textDecoration: 'none',
                whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
              }}>
                {o.product.title}
              </a>
              <div style={{ fontSize: 11, color: P.muted }}>Same product?</div>
            </div>
            <button onClick={() => o.linkId && onDecide(o.linkId, true)} aria-label={`Yes, the same product at ${shopName(o.product.retailer)}`}
                    style={{ ...btn(P.green, false), padding: '7px 9px' }}>
              <Check size={14} /> Yes
            </button>
            <button onClick={() => o.linkId && onDecide(o.linkId, false)} aria-label={`No, not the same product`}
                    style={{ ...btn(P.muted, false), padding: '7px 9px' }}>
              <X size={14} />
            </button>
          </div>
        );
      })}

      {linking && (
        <form
          onSubmit={async e => {
            e.preventDefault();
            if (await onAddLink(track.id, linkDraft)) { setLinkDraft(''); setLinking(false); }
          }}
          style={{ display: 'grid', gap: 6 }}
        >
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              autoFocus
              value={linkDraft}
              onChange={e => setLinkDraft(e.target.value)}
              placeholder="Paste the other shop’s link"
              inputMode="url"
              style={{
                flex: 1, minWidth: 0, background: P.raised, color: P.text,
                border: `1px solid ${P.border}`, borderRadius: 10,
                // 16px: iOS zooms the whole page into any smaller input.
                padding: '8px 10px', fontSize: 16, fontFamily: P.body,
              }}
            />
            <button type="submit" disabled={!linkDraft.trim()} style={btn(P.violet, true)}>Add</button>
          </div>
          <p style={{ margin: 0, fontSize: 11, color: P.muted, fontFamily: P.body, lineHeight: 1.45 }}>
            Baby City, Checkers or PnP: open the same product there, copy its link and
            paste it here. Adding it says it is the same thing, so its price is compared
            from now on, the first one within half an hour.
          </p>
        </form>
      )}

      {editing && (
        <div style={{ display: 'grid', gap: 8 }}>
          {/* One tap instead of working out a percentage by hand. Off today's
              price always; beating the record once there is a record to beat. */}
          {fromToday.length > 0 && (
            <ChipRow label="Off today's price:" chips={fromToday} onPick={commit} />
          )}
          {beatLow.length > 0 && (
            <ChipRow label={`Beat the ${formatRand(st.lowest)} low:`} chips={beatLow} onPick={commit} />
          )}

          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input
              autoFocus
              inputMode="decimal"
              value={draft}
              onChange={e => setDraft(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') saveTarget(); }}
              placeholder="Alert me under…"
              style={{
                flex: 1, minWidth: 0, background: P.raised, color: P.text,
                border: `1px solid ${P.border}`, borderRadius: 10,
                // 16px: iOS zooms the whole page into any smaller input.
                padding: '8px 10px', fontSize: 16, fontFamily: P.body,
              }}
            />
            <button onClick={saveTarget} style={btn(P.violet, true)}>Save</button>
            {track.targetPrice !== null && (
              <button onClick={() => commit(null)} style={btn(P.muted, false)}>Clear</button>
            )}
          </div>

          {draftNote && (
            <p style={{ margin: 0, fontSize: 11.5, color: P.sub, fontFamily: P.body }}>
              {formatRand(draftValue)}: {draftNote}
            </p>
          )}
        </div>
      )}

      {/* Where the target sits against the record. A target the product has
          already beaten is the one worth saying out loud. */}
      {!editing && targetNote && (
        <p style={{ margin: 0, fontSize: 11.5, color: P.muted, fontFamily: P.body }}>
          {targetNote}
        </p>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        {!editing && (
          <button onClick={() => setEditing(true)} style={btn(P.violet, false)}>
            <Bell size={13} />
            {track.targetPrice === null ? 'Set target' : `Under ${formatRand(track.targetPrice)}`}
          </button>
        )}

        {buyAt.url && (
          <a href={buyAt.url} target="_blank" rel="noopener noreferrer" style={{ ...btn(P.sub, false), textDecoration: 'none' }}>
            <ExternalLink size={13} />
            {multiShop ? `Open ${shopName(buyAt.retailer)}` : 'Open'}
          </a>
        )}

        <a
          href={amazonSearchUrl(product.title, product.brand)}
          target="_blank" rel="noopener noreferrer"
          style={{ ...btn(P.sub, false), textDecoration: 'none' }}
        >
          <Search size={13} />
          Check Amazon
        </a>

        {!linking && (
          <button onClick={() => setLinking(true)} style={btn(P.sub, false)} aria-label="Add this product at another shop">
            <Link2 size={13} />
            Shop
          </button>
        )}

        <button
          onClick={() => onRemove(track.id)}
          aria-label={`Stop tracking ${product.title}`}
          style={{ ...btn(P.muted, false), marginLeft: 'auto' }}
        >
          <Trash2 size={13} />
        </button>
      </div>
    </article>
  );
}

function ChipRow({ label, chips, onPick }: {
  label: string;
  chips: TargetSuggestion[];
  onPick: (value: number) => void;
}) {
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
      <span style={{ fontSize: 11, color: P.muted, fontFamily: P.body }}>{label}</span>
      {chips.map(sg => (
        <button
          key={sg.value}
          onClick={() => onPick(sg.value)}
          title={`Alert me under ${formatRand(sg.value)}`}
          style={{
            display: 'grid', gap: 1, textAlign: 'left',
            background: 'transparent', color: P.text,
            border: `1px solid ${P.violet}55`, borderRadius: 10,
            padding: '5px 9px', cursor: 'pointer', fontFamily: P.body,
          }}
        >
          <span style={{ fontSize: 12, fontWeight: 700 }}>{formatRand(sg.value)}</span>
          <span style={{ fontSize: 10, color: P.muted }}>{sg.label}</span>
        </button>
      ))}
    </div>
  );
}

function btn(color: string, filled: boolean): React.CSSProperties {
  return {
    display: 'inline-flex', alignItems: 'center', gap: 5,
    background: filled ? color : 'transparent',
    color: filled ? P.bg : color,
    border: `1px solid ${filled ? color : P.border}`,
    borderRadius: 10, padding: '7px 11px',
    fontSize: 12, fontWeight: 600, fontFamily: P.body,
    cursor: 'pointer',
  };
}
