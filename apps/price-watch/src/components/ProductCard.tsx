import { useState } from 'react';
import { Bell, Check, ChevronRight, ExternalLink, Package, Search, Store, X } from 'lucide-react';
import { amazonSearchUrl } from '../lib/amazon';
import { P, shopName, type TrackedProduct } from '../lib/config';
import { currentBest, others, seriesFor, unreadable } from '../lib/compare';
import { facts, targetChoices, targetNote, type Advice, type TargetChoice } from '../lib/insight';
import { formatRand, latest } from '../lib/price';
import { unitFor } from '../lib/units';
import { Sparkline } from './Sparkline';

export const CALL_COLOR: Record<Advice['call'], string> = {
  buy: P.green, fair: P.sub, wait: P.amber, out: P.muted, learning: P.muted,
};

interface Props {
  item: TrackedProduct;
  advice: Advice;
  /** How its unit price stands against the same size of nappy (and so on)
   *  also tracked, when there is one to compare with. */
  standing?: { cheapest: boolean; of: number };
  onSetTarget: (trackId: string, target: number | null) => void;
  /** Everything else about it: the chart, the shops, stop tracking. */
  onOpen: (trackId: string) => void;
  /** "Same product?" answered. */
  onDecide: (linkId: string, confirm: boolean) => void;
}

export function ProductCard({ item, advice, standing, onSetTarget, onOpen, onDecide }: Props) {
  const { product, track } = item;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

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

  const current = latest(history)?.price ?? null;
  const unit = unitFor(product.title, current, product.hasVariants);
  const color = CALL_COLOR[advice.call];
  // One line, the most useful. The rest is a tap away. Nothing about a price
  // that is not today's.
  const fact = best && facts(history, best.offer.history, shopName(buyAt.retailer))[0];
  const note = track.targetPrice === null ? null : targetNote(track.targetPrice, history);

  // While typing, say what the number in the box would mean before it is saved.
  const draftValue = Number(draft.trim().replace(',', '.').replace(/[^\d.]/g, ''));
  const draftNote = draftValue > 0 ? targetNote(draftValue, history) : null;

  const commit = (value: number | null) => {
    onSetTarget(track.id, value);
    setEditing(false);
  };
  const edit = () => {
    setDraft(track.targetPrice === null ? '' : String(track.targetPrice));
    setEditing(e => !e);
  };

  return (
    <article style={{
      // A grid item stretches to its widest line unless told otherwise, and
      // one long product title would push the card off a phone screen.
      minWidth: 0,
      background: P.surface,
      border: `1px solid ${P.border}`,
      borderRadius: 18,
      padding: 14,
      display: 'grid',
      gridTemplateColumns: 'minmax(0, 1fr)',
      gap: 12,
    }}>
      <button
        onClick={() => onOpen(track.id)}
        aria-label={`Details: ${product.title}`}
        style={{
          display: 'flex', gap: 12, alignItems: 'flex-start', minWidth: 0, width: '100%',
          background: 'transparent', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left',
        }}
      >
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
        <ChevronRight size={16} color={P.muted} style={{ flexShrink: 0, marginTop: 2 }} />
      </button>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 7, flexWrap: 'wrap' }}>
            {/* "from" matters: for a variant parent this is the cheapest
                option, and reading it as the price of the item you want is
                exactly the mistake this label prevents. */}
            {product.hasVariants && (
              <span style={{ fontSize: 11, color: P.muted, fontFamily: P.body }}>from</span>
            )}
            <span style={{
              fontFamily: P.display, fontSize: 28, fontWeight: 700, color: P.text, letterSpacing: '-0.03em',
            }}>
              {formatRand(current)}
            </span>
            {multiShop && best && (
              <span style={{ fontSize: 12, fontWeight: 600, color: P.sub, fontFamily: P.body }}>
                at {shopName(best.offer.product.retailer)}
              </span>
            )}
          </div>
          {unit && (
            <div style={{ marginTop: 3, fontSize: 12.5, color: P.sub, fontFamily: P.body }}>
              <strong style={{ color: P.text }}>{unit.text}</strong> · {unit.contents}
              {standing?.cheapest && (
                <div style={{ color: P.green, fontWeight: 600 }}>
                  Cheapest {unit.pack.kind === 'formula' ? 'by weight' : `per ${unit.pack.kind}`} of your {standing.of}
                </div>
              )}
            </div>
          )}
        </div>
        <button
          onClick={() => onOpen(track.id)}
          aria-label={`Price history for ${product.title}`}
          style={{ background: 'transparent', border: 'none', padding: 0, cursor: 'pointer', flexShrink: 0 }}
        >
          <Sparkline history={history} width={120} height={44} color={advice.call === 'fair' ? P.violet : color} />
        </button>
      </div>

      {/* The answer, and the count it rests on. */}
      <div style={{
        background: `${color}14`, borderLeft: `3px solid ${color}`, borderRadius: 10,
        padding: '9px 11px', fontFamily: P.body, lineHeight: 1.45,
      }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: advice.call === 'fair' ? P.text : color }}>
          {advice.label}
        </div>
        <div style={{ fontSize: 12.5, color: P.text }}>{advice.reason}</div>
        {fact && <div style={{ fontSize: 12.5, color: P.sub, marginTop: 3 }}>{fact}</div>}
      </div>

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

      {editing && (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 8 }}>
          <ChipRow chips={targetChoices(history)} onPick={commit} />

          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input
              inputMode="decimal"
              aria-label="Alert me at this price or less"
              value={draft}
              onChange={e => setDraft(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && draftValue > 0) commit(draftValue); }}
              placeholder="Or type a price"
              style={{
                flex: 1, minWidth: 0, background: P.raised, color: P.text,
                border: `1px solid ${P.border}`, borderRadius: 10,
                // 16px: iOS zooms the whole page into any smaller input.
                padding: '8px 10px', fontSize: 16, fontFamily: P.body,
              }}
            />
            <button onClick={() => commit(draftValue)} disabled={!(draftValue > 0)} style={{ ...btn(P.violet, true), opacity: draftValue > 0 ? 1 : 0.5 }}>Save</button>
            {track.targetPrice !== null && (
              <button onClick={() => commit(null)} style={btn(P.muted, false)}>Clear</button>
            )}
          </div>

          {draftNote && (
            <p style={{ margin: 0, fontSize: 11.5, color: P.sub, fontFamily: P.body }}>
              {draftNote.text}
            </p>
          )}
        </div>
      )}

      {/* Said on the card only when the alert looks out of reach. */}
      {!editing && note?.never && (
        <p style={{ margin: 0, fontSize: 12, color: P.muted, fontFamily: P.body, lineHeight: 1.45 }}>
          <Bell size={11} style={{ verticalAlign: '-1px' }} /> Your {formatRand(track.targetPrice)} alert: {note.text[0].toLowerCase() + note.text.slice(1)}
        </p>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <button onClick={edit} aria-expanded={editing} style={btn(P.violet, false)}>
          <Bell size={13} />
          {track.targetPrice === null ? 'Set alert' : `Under ${formatRand(track.targetPrice)}`}
        </button>

        {buyAt.url && (
          <a href={buyAt.url} target="_blank" rel="noopener noreferrer"
             style={{ ...btn(advice.call === 'buy' ? P.green : P.sub, advice.call === 'buy'), textDecoration: 'none' }}>
            <ExternalLink size={13} />
            Open
          </a>
        )}

        <a
          href={amazonSearchUrl(product.title, product.brand)}
          target="_blank" rel="noopener noreferrer"
          aria-label={`Check Amazon for ${product.title}`}
          style={{ ...btn(P.sub, false), textDecoration: 'none' }}
        >
          <Search size={13} />
          Amazon
        </a>
      </div>
    </article>
  );
}

function ChipRow({ chips, onPick }: { chips: TargetChoice[]; onPick: (value: number) => void }) {
  if (chips.length === 0) return null;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: `repeat(${chips.length}, minmax(0, 1fr))`, gap: 6 }}>
      {chips.map(c => (
        <button
          key={c.value}
          onClick={() => onPick(c.value)}
          aria-label={`Alert me at ${formatRand(c.value)}: ${c.label}, ${c.sub}`}
          style={{
            display: 'grid', gap: 1, textAlign: 'left', minWidth: 0,
            background: 'transparent', color: P.text,
            border: `1px solid ${P.violet}55`, borderRadius: 10,
            padding: '8px 10px', cursor: 'pointer', fontFamily: P.body,
          }}
        >
          <span style={{ fontSize: 11, color: P.violet, fontWeight: 600 }}>{c.label}</span>
          <span style={{ fontSize: 15, fontWeight: 700 }}>{formatRand(c.value)}</span>
          <span style={{ fontSize: 10.5, color: P.muted }}>{c.sub}</span>
        </button>
      ))}
    </div>
  );
}

export function btn(color: string, filled: boolean): React.CSSProperties {
  return {
    display: 'inline-flex', alignItems: 'center', gap: 5,
    background: filled ? color : 'transparent',
    color: filled ? P.bg : color,
    border: `1px solid ${filled ? color : P.border}`,
    borderRadius: 10, padding: '9px 11px',
    fontSize: 12, fontWeight: 600, fontFamily: P.body,
    cursor: 'pointer',
  };
}
