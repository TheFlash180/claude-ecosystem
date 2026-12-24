/** Said in the words Baby Logger's network-error check looks for
 *  (eventQueue.ts). */
export class TimeoutError extends Error {
  constructor() { super('network timeout'); }
}

/** Give up waiting after `ms`. On a weak signal a request can hang for
 *  minutes without failing, which looks like a frozen app. */
export function withTimeout<T>(p: PromiseLike<T>, ms: number, onTimeout?: () => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => { onTimeout?.(); reject(new TimeoutError()); }, ms);
    Promise.resolve(p).then(
      (v) => { clearTimeout(t); resolve(v); },
      (e) => { clearTimeout(t); reject(e); },
    );
  });
}
