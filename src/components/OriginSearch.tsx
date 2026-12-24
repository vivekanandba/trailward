import { useEffect, useRef, useState } from "react";
import type { Origin } from "../lib/trek";
import { countOf } from "../lib/search";
import { geocode, type GeocodeResult } from "../lib/geocode";
import { LocateIcon } from "./icons";
import { locateMe } from "../lib/locate";

interface OriginSearchProps {
  origin: Origin;
  onPick(origin: Origin): void;
}

const DROPDOWN =
  "absolute z-[1200] mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-trail-200 bg-white shadow-lg dark:border-slate-600 dark:bg-slate-900";

export default function OriginSearch({ origin, onPick }: OriginSearchProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<GeocodeResult[]>([]);
  const [open, setOpen] = useState(false);
  // What the last search came to; "idle" until the person asks for one.
  const [status, setStatus] = useState<"idle" | "searching" | "answered" | "failed">("idle");
  const [failure, setFailure] = useState("");
  const [active, setActive] = useState(-1); // highlighted option for keyboard nav
  const boxRef = useRef<HTMLDivElement>(null);

  // Editing the text drops the search it replaces, so a slow answer to an old
  // question can never land under a new one.
  const inFlight = useRef<AbortController>();
  useEffect(() => {
    setResults([]);
    setActive(-1);
    setStatus("idle");
    return () => inFlight.current?.abort();
  }, [query]);

  // Only when asked: Nominatim's policy forbids search-as-you-type (spec 03).
  const search = async () => {
    if (!query.trim()) return;
    setOpen(true);
    if (status === "searching") return; // already asked: show that it was
    const mine = new AbortController();
    inFlight.current = mine;
    setStatus("searching");
    try {
      const found = await geocode(query, mine.signal);
      if (mine.signal.aborted) return;
      setResults(found);
      setActive(-1);
      setStatus("answered");
    } catch (err) {
      if (mine.signal.aborted) return;
      setFailure((err as Error).message);
      setStatus("failed");
    }
  };

  // Close the dropdown on outside click.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const pick = (r: GeocodeResult) => {
    onPick({
      id: `geo:${r.lat.toFixed(4)},${r.lng.toFixed(4)}`,
      name: r.name,
      lat: r.lat,
      lng: r.lng,
    });
    setQuery("");
    setResults([]);
    setActive(-1);
    setOpen(false);
  };

  // Keyboard navigation for the results listbox (arrow keys / Enter / Escape).
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      setOpen(false);
      setActive(-1);
      return;
    }
    // Enter that only confirms an input method's word is not a request.
    if (e.key === "Enter" && !(open && active >= 0) && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void search();
      return;
    }
    if (results.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter" && open && active >= 0) {
      e.preventDefault();
      pick(results[active]);
    }
  };

  // Geolocation origin — "peaks near me" (spec 13). Reuses the arbitrary-origin
  // path (live discovery); handles denial/unsupported/timeout inline.
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const locateAndPick = async () => {
    setLocating(true);
    setGeoError(null);
    try {
      onPick(await locateMe());
      setQuery("");
      setOpen(false);
    } catch (err) {
      setGeoError((err as Error).message);
    } finally {
      setLocating(false);
    }
  };

  const listboxId = "origin-listbox";
  const listed = open && results.length > 0;
  const message =
    status === "searching"
      ? "Searching…"
      : status === "failed"
        ? failure
        : status === "answered"
          ? countOf(results.length) || "No place found."
          : "";
  const boxed = open && query.trim() !== "" && results.length === 0;

  return (
    <div ref={boxRef} className="relative">
      <input
        type="search"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => query.trim() && setOpen(true)}
        onKeyDown={onKeyDown}
        placeholder={`Search a place… (now: ${origin.name})`}
        aria-label="Search for an origin place"
        role="combobox"
        enterKeyHint="search"
        aria-expanded={listed}
        aria-controls={listed ? listboxId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `origin-opt-${active}` : undefined}
        className="w-full rounded-lg border border-trail-200 dark:border-slate-600 bg-white dark:bg-slate-900 py-2 pl-3 pr-11 text-sm shadow-sm focus:border-trail-500 focus:outline-none focus:ring-2 focus:ring-trail-300"
      />
      <button
        type="button"
        onClick={() => void locateAndPick()}
        disabled={locating}
        aria-label="Use my location"
        title="Use my location"
        className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-base leading-none text-trail-600 hover:bg-trail-50 disabled:opacity-50 dark:text-slate-300 dark:hover:bg-slate-800"
      >
        {locating ? "…" : <LocateIcon />}
      </button>
      {geoError && (
        <p className="mt-1 text-xs text-red-600 dark:text-red-400" role="alert">
          {geoError}
        </p>
      )}
      <div
        className={
          boxed ? `${DROPDOWN} px-3 py-2 text-sm text-trail-600 dark:text-slate-400` : "sr-only"
        }
      >
        {/* Always here, so a change of words is announced. */}
        <p role="status">{message}</p>
        {boxed && status === "idle" && (
          <button type="button" onClick={() => void search()} className="w-full text-left">
            Press Enter to search for “{query.trim()}”
          </button>
        )}
      </div>
      {listed && (
        <ul id={listboxId} role="listbox" aria-label="Places" className={DROPDOWN}>
          {results.map((r, i) => (
            <li
              key={i} // two places can share one display name
              role="option"
              id={`origin-opt-${i}`}
              aria-selected={i === active}
            >
              <button
                type="button"
                tabIndex={-1}
                onClick={() => pick(r)}
                onMouseEnter={() => setActive(i)}
                className={`block w-full px-3 py-2 text-left text-sm hover:bg-trail-50 dark:hover:bg-slate-800 ${
                  i === active ? "bg-trail-50 dark:bg-slate-800" : ""
                }`}
              >
                <span className="font-medium text-trail-900 dark:text-slate-100">{r.name}</span>
                <span className="block truncate text-xs text-trail-500 dark:text-slate-400">
                  {r.displayName}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
