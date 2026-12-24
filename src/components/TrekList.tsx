/**
 * The result list (spec 33) — rows, loading skeletons, empty state, and the
 * overflow footer — extracted from App so the desktop rail and the mobile
 * results sheet compose the same list without duplication.
 */
import type { Trek } from "../lib/trek";
import { gradeLabel, UNGRADED_FROM_M } from "../lib/altitude";
import { suggestTrekUrl } from "../lib/github";
import { MountainIcon } from "./icons";

interface TrekListProps {
  treks: Trek[]; // capped, ranked rows
  loading: boolean;
  originName: string;
  selectedId?: string;
  onSelect(id: string): void;
  overflow: number;
  empty: boolean; // true when filters matched nothing (and not loading)
  onClearFilters(): void;
  /** The next radius to offer when the list is empty; none at the largest. */
  widenTo?: number;
  onWiden?(km: number): void;
  /** Map cells of this area that failed to load (spec 44 R11). */
  missingCells?: number;
  onRetry?(): void;
  /** Summits the difficulty filter drops because they have no grade (spec 46). */
  ungradedHidden?: number;
}

export default function TrekList({
  treks,
  loading,
  originName,
  selectedId,
  onSelect,
  overflow,
  empty,
  onClearFilters,
  widenTo,
  onWiden,
  missingCells = 0,
  onRetry,
  ungradedHidden = 0,
}: TrekListProps) {
  const partial = !loading && missingCells > 0;
  return (
    <>
      {/* The loading announcement sits OUTSIDE the busy list (aria-busy holds
          back updates within it), and the live region is ALWAYS present: most
          screen readers announce only changes to a region that already
          exists, not one created with its text in it (spec 42 §E). */}
      <p className="sr-only" role="status">
        {loading
          ? `Loading peaks near ${originName}…`
          : partial
            ? "Some peaks here may be missing."
            : ""}
      </p>
      {!loading && ungradedHidden > 0 && (
        <p className="px-4 py-2 text-xs text-trail-600 dark:text-slate-400">
          {ungradedHidden === 1 ? "1 summit" : `${ungradedHidden.toLocaleString()} summits`} at{" "}
          {UNGRADED_FROM_M.toLocaleString("en-IN")} m or higher left out: we do not grade them.
          Clear the difficulty filter to see {ungradedHidden === 1 ? "it" : "them"}.
        </p>
      )}
      <ul
        id="results"
        tabIndex={-1}
        // Busy while cells load. Assistive tech hears the region is updating, and
        // the e2e suite waits on aria-busy="false" — a state that cannot be met
        // before the list has rendered, unlike waiting for "Loading" to detach
        // (spec 42 §E).
        aria-busy={loading}
        className="flex-1 divide-y divide-trail-50 focus-visible:-outline-offset-2 dark:divide-slate-700"
      >
        {loading &&
          Array.from({ length: 6 }, (_, i) => (
            <li key={`skeleton-${i}`} aria-hidden className="flex items-center gap-3 px-4 py-3">
              <div className="h-9 w-9 flex-none rounded bg-trail-100 dark:bg-slate-700" />
              <div className="min-w-0 flex-1">
                <div className="h-4 w-1/2 rounded bg-trail-100 dark:bg-slate-700" />
                <div className="mt-1.5 h-3 w-3/4 rounded bg-trail-100 dark:bg-slate-700" />
              </div>
            </li>
          ))}
        {partial && (
          // Neither an empty list nor a short one is proof of what is here
          // after a failed fetch (spec 44 R11): say what happened, above the
          // rows, where it is read before them.
          <li
            className={`px-4 text-center text-sm text-trail-500 dark:text-slate-400 ${empty ? "py-8" : "py-3"}`}
          >
            {missingCells === 1 ? "1 part" : `${missingCells} parts`} of this area could not load,
            so this list may be missing peaks. Check your connection.
            <button
              type="button"
              onClick={onRetry}
              className="mt-3 block w-full font-medium text-trail-700 underline hover:text-trail-900 dark:text-slate-300 dark:hover:text-slate-100"
            >
              Try again
            </button>
          </li>
        )}
        {empty && missingCells === 0 && (
          <li className="px-4 py-8 text-center text-sm text-trail-500 dark:text-slate-400">
            <MountainIcon
              className="mx-auto mb-2 text-3xl text-trail-300 dark:text-slate-600"
              aria-hidden
            />
            No treks match. Try widening the radius or clearing filters.
            {widenTo !== undefined && onWiden && (
              <button
                type="button"
                onClick={() => onWiden(widenTo)}
                className="mt-3 block w-full font-medium text-trail-700 underline hover:text-trail-900 dark:text-slate-300 dark:hover:text-slate-100"
              >
                Widen to {widenTo} km
              </button>
            )}
            <button
              type="button"
              onClick={onClearFilters}
              className="mt-3 block w-full font-medium text-trail-700 underline hover:text-trail-900 dark:text-slate-300 dark:hover:text-slate-100"
            >
              Clear filters
            </button>
            <a
              href={suggestTrekUrl()}
              target="_blank"
              rel="noreferrer"
              className="mt-2 block font-medium text-trail-700 underline hover:text-trail-900 dark:text-slate-300 dark:hover:text-slate-100"
            >
              Know a trek we're missing? Suggest it.
            </a>
          </li>
        )}
        {/* Skeletons REPLACE results while loading — stale rows mixed under a
          loading indicator read as current data (spec 33). */}
        {!loading &&
          treks.map((t) => (
            <li key={t.id} id={`trek-row-${t.id}`}>
              <button
                type="button"
                onClick={() => onSelect(t.id)}
                aria-current={t.id === selectedId || undefined}
                className={`flex w-full items-center gap-3 border-l-4 px-4 py-3 text-left hover:bg-trail-50 dark:hover:bg-slate-800 ${
                  t.id === selectedId
                    ? "border-trail-600 bg-trail-50 dark:border-trail-400 dark:bg-slate-800"
                    : "border-transparent"
                }`}
              >
                {t.image && (
                  <img
                    src={t.image.url}
                    alt=""
                    loading="lazy"
                    className="h-10 w-10 flex-none rounded object-cover"
                  />
                )}
                <span className="min-w-0">
                  <span className="block truncate font-medium text-trail-900 dark:text-slate-100">
                    {t.name}
                  </span>
                  <span className="block text-xs text-trail-500 dark:text-slate-400">
                    {gradeLabel(t)}
                    {t.elevationM ? ` · ${t.elevationM} m` : ""}
                    {t.reliefM !== undefined
                      ? ` · ${t.reliefM} m relief`
                      : t.nearestTown
                        ? ` · ${t.nearestTown}`
                        : ""}
                  </span>
                </span>
              </button>
            </li>
          ))}
        {!loading && overflow > 0 && (
          <li className="px-4 py-3 text-xs text-trail-500 dark:text-slate-400">
            +{overflow.toLocaleString()} more on the map. Search, filter, or shrink the radius to
            bring them into this list.
          </li>
        )}
      </ul>
    </>
  );
}
