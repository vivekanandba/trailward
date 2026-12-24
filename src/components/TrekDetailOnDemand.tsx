import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { trekDetailChunk } from "../lib/trekDetailChunk";
import type TrekDetail from "./TrekDetail";
import { Button } from "./ui/Button";
import { XIcon } from "./icons";

const LOADING = "Loading the details…";
const FAILED =
  "The details didn't load. You may be offline, or Trailward was updated since you opened this page.";

/**
 * TrekDetail, whose code arrives on demand (spec 06). Until it does, this holds
 * the panel's place with the same heading and close button in the same spots,
 * so the dialog has its name and nothing moves when the rest fills in. If it
 * cannot load it says so and offers a reload; doing that on our own could loop.
 * There is no "try again": Chromium remembers a failed import() for the life of
 * the page, so it could not work.
 */
export default function TrekDetailOnDemand(props: ComponentProps<typeof TrekDetail>) {
  const [Detail, setDetail] = useState(trekDetailChunk.ready);
  // Empty for the first paint: a live region announces a change, not what it
  // was born with.
  const [note, setNote] = useState("");
  const [failed, setFailed] = useState(false);
  const holder = useRef<HTMLDivElement>(null);
  const refocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (Detail) return;
    let open = true;
    setNote(LOADING);
    trekDetailChunk.load().then(
      (loaded) => {
        if (!open) return;
        // Whoever has tabbed to a button here is about to lose it.
        if (holder.current?.contains(document.activeElement)) {
          refocus.current = holder.current.closest<HTMLElement>('[role="dialog"]');
        }
        setDetail(() => loaded);
      },
      () => {
        if (!open) return;
        setFailed(true);
        setNote(FAILED);
      },
    );
    return () => {
      open = false;
    };
  }, [Detail]);
  useLayoutEffect(() => {
    refocus.current?.focus();
    refocus.current = null;
  }, [Detail]);

  if (Detail) return <Detail {...props} />;
  return (
    <div ref={holder} className="flex h-full flex-col" data-print="card">
      <div className="flex items-start justify-between gap-3 border-b border-trail-100 p-4 dark:border-slate-700">
        <h2
          id="trek-detail-title"
          className="font-display text-xl font-semibold text-trail-900 dark:text-slate-100"
        >
          {props.trek.name}
        </h2>
        <button
          type="button"
          onClick={props.onClose}
          data-print="hide"
          aria-label="Close details"
          className="rounded-md p-2 text-trail-500 hover:bg-trail-50 dark:text-slate-400 dark:hover:bg-slate-800"
        >
          <XIcon />
        </button>
      </div>
      <div className="p-4">
        <p role="status" className="text-sm text-trail-700 dark:text-slate-300">
          {note}
        </p>
        {failed && (
          <Button className="mt-3" onClick={() => window.location.reload()}>
            Reload the page
          </Button>
        )}
      </div>
    </div>
  );
}
