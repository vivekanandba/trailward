/**
 * The trek panel's code, loaded on demand (spec 06, spec 44 R2). The panel
 * brings the nationwide rainfall table with it: about 285 KB that the first
 * paint has no use for.
 *
 * Not React.lazy: that shows its fallback for a moment even when the code is
 * already here, and has no say in how a failure is handled.
 */
import type TrekDetail from "../components/TrekDetail";

export interface OnDemand<T> {
  /** The value, once loaded. */
  ready(): T | undefined;
  /** Load it, or join the load under way. A failure is not remembered here. */
  load(): Promise<T>;
}

export function onDemand<T>(fetchIt: () => Promise<T>): OnDemand<T> {
  let value: T | undefined;
  let pending: Promise<T> | undefined;
  return {
    ready: () => value,
    load: () =>
      (pending ??= fetchIt().then(
        (v) => (value = v),
        (err: unknown) => {
          pending = undefined;
          throw err;
        },
      )),
  };
}

export const trekDetailChunk: OnDemand<typeof TrekDetail> = onDemand(() =>
  import("../components/TrekDetail").then((m) => m.default),
);

/**
 * Fetch the panel before it is asked for, so opening a trek does not wait: at
 * once for a link straight to a trek, else when the page has loaded and gone
 * idle, or at the first sign of someone using it. A failure here is silent:
 * nobody asked yet, and opening a trek will say so. Returns an undo.
 */
export function preloadTrekDetail(chunk: Pick<OnDemand<unknown>, "load"> = trekDetailChunk) {
  const INTENT = ["pointerover", "keydown"] as const;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let idle: number | undefined;
  const stop = (): void => {
    for (const type of INTENT) window.removeEventListener(type, go);
    window.removeEventListener("load", whenIdle);
    clearTimeout(timer);
    if (idle !== undefined) window.cancelIdleCallback(idle);
  };
  const go = (): void => {
    stop();
    chunk.load().catch(() => {});
  };
  const whenIdle = (): void => {
    // Safari has no requestIdleCallback.
    if ("requestIdleCallback" in window) idle = window.requestIdleCallback(go, { timeout: 5000 });
    else timer = setTimeout(go, 1000);
  };

  if (new URLSearchParams(window.location.search).has("sel")) {
    go();
    return stop;
  }
  for (const type of INTENT) window.addEventListener(type, go);
  if (document.readyState === "complete") whenIdle();
  else window.addEventListener("load", whenIdle, { once: true });
  return stop;
}
