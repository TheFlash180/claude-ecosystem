import type { CSSProperties } from 'react';
import { readAtLabel } from '../lastGood';
import type { Load } from '../useLoad';

interface Props {
  load: Pick<Load<unknown>, 'data' | 'at' | 'state' | 'reload'>;
  /** "your recipes": what could not be loaded. */
  what: string;
  /** Said after the time, when an old copy is on screen. */
  missing?: string;
  /** From the app's own palette. */
  color: string;
  style?: CSSProperties;
}

/** Nothing while all is well. Over an old copy, one line saying how old it
 *  is; with no copy at all, the reason the screen is bare. Text colour and
 *  font come from the app around it. */
export function LoadNotice({ load, what, missing, color, style }: Props) {
  const { data, at, state } = load;
  const bare = data === null;
  if (state === 'ok' || state === 'loading' || (bare && state === 'slow')) return null;
  const from = at === null ? '' : `This is from ${readAtLabel(at)}${missing ? `, so ${missing}` : ''}.`;
  return (
    <div role="status" style={{
      border: `1px solid ${color}`, borderRadius: 12, marginBottom: 12, lineHeight: 1.5,
      padding: bare ? '22px 18px' : '10px 12px', textAlign: bare ? 'center' : 'left',
      fontSize: bare ? 14.5 : 13, ...style,
    }}>
      {bare ? (
        <>
          <strong style={{ display: 'block', fontSize: 16 }}>Couldn't load {what}</strong>
          Nothing is lost: the server can't be reached right now. This keeps trying by itself.
          <button
            type="button" onClick={() => void load.reload()}
            style={{
              display: 'block', margin: '14px auto 0', minHeight: 44, padding: '10px 18px',
              background: 'transparent', color: 'inherit', border: `1px solid ${color}`,
              borderRadius: 999, font: 'inherit', fontWeight: 600, cursor: 'pointer',
            }}
          >
            Try again
          </button>
        </>
      ) : (
        <>{state === 'failed' ? "Can't reach the server." : 'Checking for changes.'} {from}</>
      )}
    </div>
  );
}
