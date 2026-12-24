/**
 * ⌘K command palette (spec 38). Finds any of the ~19k NAMED summits, not just
 * the rows loaded around the current origin, and moves the map there.
 *
 * The index is fetched lazily on first open and cached for the session — it is
 * ~450 KB gzipped and has no business in the initial bundle. Renders nothing
 * when closed.
 */
import { useEffect, useRef, useState } from "react";
import { countOf, searchIndex, type IndexEntry } from "../lib/search";
import { nearestNames } from "../lib/nearest";
import { useDialogFocus } from "../lib/useDialogFocus";
import { Scrim } from "./ui/Scrim";

interface PaletteDialogProps {
  onClose(): void;
  onChoose(entry: IndexEntry): void;
  /** Injectable for tests; defaults to fetching the committed index. */
  loadIndex?: () => Promise<IndexEntry[]>;
}

interface CommandPaletteProps extends PaletteDialogProps {
  open: boolean;
}

const base = (): string => {
  const env = (import.meta as unknown as { env?: { BASE_URL?: string } }).env;
  return (env?.BASE_URL ?? "/").replace(/\/$/, "");
};

let cached: IndexEntry[] | null = null;

async function defaultLoad(): Promise<IndexEntry[]> {
  if (cached) return cached;
  const res = await fetch(`${base()}/data/search-index.json`);
  if (!res.ok) throw new Error(`index ${res.status}`);
  const body: unknown = await res.json();
  // Validate BEFORE caching: a truncated or unexpected response would
  // otherwise be cached as a success for the rest of the session, and the
  // retry path (remounting the palette) could never recover from it.
  if (!Array.isArray(body) || body.length === 0 || typeof body[0]?.name !== "string") {
    throw new Error("search index is malformed");
  }
  cached = body as IndexEntry[];
  return cached;
}

/**
 * The dialog exists only while open. useDialogFocus works on mount and unmount,
 * so a palette that stayed mounted while closed never got its Escape, its Tab
 * trap or its focus restore: the hook had run once, against nothing.
 */
export default function CommandPalette({ open, ...dialog }: CommandPaletteProps) {
  return open ? <PaletteDialog {...dialog} /> : null;
}

const optionId = (i: number): string => `palette-opt-${i}`;

function PaletteDialog({ onClose, onChoose, loadIndex = defaultLoad }: PaletteDialogProps) {
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState<IndexEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(0);

  useDialogFocus(ref, { trap: true, onClose });

  // useDialogFocus focuses the dialog container; for a palette the caret
  // belongs in the input, or the user must Tab before they can type.
  useEffect(() => inputRef.current?.focus(), []);

  // Lazy: the index is only worth its bytes once somebody actually searches.
  useEffect(() => {
    let alive = true;
    loadIndex()
      .then((i) => alive && setIndex(i))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The active row can sit below the fold of the list on a short screen.
  useEffect(() => {
    document.getElementById(optionId(active))?.scrollIntoView?.({ block: "nearest" });
  }, [active]);

  // Rows also move under a resting mouse, as results arrive or the arrows scroll
  // the list, and the browser reports that as entering them. Only a pointer
  // whose position changed is a person choosing a row.
  useEffect(() => {
    let last: string | undefined;
    const onMove = (e: MouseEvent) => {
      const at = `${e.clientX},${e.clientY}`;
      const row = (e.target as Element).closest?.("[role=option]");
      if (last && at !== last && row) setActive(Number(row.id.split("-").pop()));
      last = at;
    };
    window.addEventListener("mousemove", onMove);
    return () => window.removeEventListener("mousemove", onMove);
  }, []);

  const results = index ? searchIndex(index, query) : [];
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return; // the input method's keys, not ours
    if (e.key === "ArrowDown") {
      e.preventDefault();
      // Never below 0: with no rows yet this would leave none active when they come.
      setActive((a) => Math.max(0, Math.min(results.length - 1, a + 1)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter" && results[active]) {
      e.preventDefault();
      onChoose(results[active]);
    }
  };

  // Nothing matched: offer the nearest names, never a guess (spec 44 R12).
  // Computed only when there are no results, over the named entries.
  // One suggestion per name: 1,222 names repeat, and a name that several
  // peaks share is offered once, as a search for all of them.
  const near =
    index && query.trim() && results.length === 0
      ? nearestNames(query.trim(), [
          ...new Set(index.filter((e) => !e.name.startsWith("Unnamed")).map((e) => e.name)),
        ]).map((name) => ({ name, entries: index.filter((e) => e.name === name) }))
      : [];
  const message = failed
    ? "Couldn't load the search index — check your connection."
    : near.length > 0
      ? "Nothing matches exactly. Did you mean:"
      : query.trim() && index && results.length === 0
        ? "Nothing matches — try a name like 'Savandurga' or 'Kumara'."
        : "";

  return (
    <>
      <Scrim onClick={onClose} className="fixed inset-0 z-[1290]" />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label="Search summits"
        tabIndex={-1}
        className="fixed left-1/2 top-[12vh] z-[1300] w-[min(36rem,92vw)] -translate-x-1/2 overflow-hidden rounded-xl bg-white shadow-2xl focus-visible:-outline-offset-2 dark:bg-slate-900"
      >
        <input
          ref={inputRef}
          role="combobox"
          aria-expanded={results.length > 0}
          aria-controls={results.length > 0 ? "palette-results" : undefined}
          aria-activedescendant={results[active] ? optionId(active) : undefined}
          aria-label="Search summits by name"
          aria-autocomplete="list"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          placeholder="Search any summit in India…"
          className="w-full border-b border-trail-100 bg-transparent px-4 py-3.5 text-base outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-trail-400 dark:border-slate-700"
        />
        {results.length > 0 && (
          <ul
            id="palette-results"
            role="listbox"
            aria-label="Summits"
            className="max-h-80 overflow-y-auto"
          >
            {results.map((e, i) => (
              <li key={e.id} id={optionId(i)} role="option" aria-selected={i === active}>
                <button
                  type="button"
                  tabIndex={-1} // the arrow keys move between rows, not Tab
                  onClick={() => onChoose(e)}
                  className={`flex w-full items-baseline justify-between gap-3 px-4 py-2.5 text-left ${
                    i === active ? "bg-trail-50 dark:bg-slate-800" : ""
                  }`}
                >
                  <span className="truncate font-medium text-trail-900 dark:text-slate-100">
                    {e.name}
                  </span>
                  {e.elevationM !== undefined && (
                    <span className="flex-none text-xs tabular-nums text-trail-500 dark:text-slate-400">
                      {e.elevationM} m
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
        {/* Always here, so a change of words is announced. */}
        <p
          role="status"
          className={message ? "px-4 py-3 text-sm text-trail-500 dark:text-slate-400" : "sr-only"}
        >
          {message || countOf(results.length)}
        </p>
        {near.length > 0 && (
          <ul className="px-4 pb-3">
            {near.map(({ name, entries }) => (
              <li key={name}>
                <button
                  type="button"
                  onClick={() => {
                    if (entries.length === 1) return onChoose(entries[0]);
                    setQuery(name);
                    // This button is about to go; focus must not go with it.
                    inputRef.current?.focus();
                  }}
                  className="w-full rounded px-2 py-1.5 text-left text-sm font-medium text-trail-800 hover:bg-trail-50 dark:text-slate-100 dark:hover:bg-slate-800"
                >
                  {name}
                  {entries.length > 1 && (
                    <span className="ml-1 font-normal text-trail-500 dark:text-slate-400">
                      ({entries.length} peaks)
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="border-t border-trail-100 px-4 py-2 text-xs text-trail-400 dark:border-slate-700 dark:text-slate-500">
          ↑↓ navigate · enter open · esc close
        </p>
      </div>
    </>
  );
}
