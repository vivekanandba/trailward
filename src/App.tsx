import { useEffect, useMemo, useRef, useState } from "react";
import type { Trek } from "./lib/trek";
import { loadOrigin, saveOrigin } from "./lib/origin";
import { DEFAULT_FILTERS, applyFilters, ungradedHidden, type FilterState } from "./lib/filters";
import { decodeState, encodeState } from "./lib/urlState";
import { writeUrl } from "./lib/viewUrl";
import { PRESET_ORIGINS } from "./lib/cities";
import TrekMap from "./components/TrekMap";
import FilterBar from "./components/FilterBar";
import TrekDetail from "./components/TrekDetail";
import OriginSearch from "./components/OriginSearch";
import Panel from "./components/Panel";
import ThemeToggle from "./components/ThemeToggle";
import { noteUserActions, userHasActed } from "./lib/motion";
import { loadClimbed, setClimbed } from "./lib/climbed";
import { loadTheme, saveTheme, applyTheme, printInLight, type Theme } from "./lib/theme";
import { regionStats, type RegionStats } from "./lib/regionStats";
import { regionSentence } from "./lib/voice";
import { feedbackUrl } from "./lib/github";
import { loadCellsReport } from "./lib/cells";
import { difficultyColor } from "./lib/difficulty";
import { FilterIcon, MountainIcon, SearchIcon } from "./components/icons";
import TrekList from "./components/TrekList";
import { Sheet } from "./components/ui/Sheet";
import { Scrim } from "./components/ui/Scrim";
import { IconButton } from "./components/ui/Button";
import { DESKTOP_QUERY, useMediaQuery } from "./lib/useMediaQuery";
import { geolocationGranted, locateMe, nudgeSnoozed, snoozeNudge, MY_LOCATION } from "./lib/locate";
import CommandPalette from "./components/CommandPalette";
import { GUIDED_PATHS, applyPath } from "./lib/paths";
import type { IndexEntry } from "./lib/search";
import { UNGRADED_FROM_M } from "./lib/altitude";
import UpdateBanner from "./components/UpdateBanner";
import OfflineNote from "./components/OfflineNote";
import { greetOnce } from "./lib/greeting";
import { browserEnvironment, registerServiceWorker } from "./lib/serviceWorker";

// Compact overview of the peaks in view (spec 15): count, a difficulty-spread
// bar (single-purpose micro-chart), highest, most-rugged, top hidden-gem.
function RegionStatsCard({ stats, place }: { stats: RegionStats; place: string }) {
  const { spread } = stats;
  const graded = spread.Easy + spread.Moderate + spread.Hard;
  return (
    <div className="border-b border-trail-100 px-4 py-3 text-xs dark:border-slate-700">
      {/* Opens as a sentence about the place (spec 44 R8), built only from
          the numbers below it. */}
      <p data-testid="region-sentence" className="text-sm text-trail-800 dark:text-slate-100">
        {regionSentence(stats, place)}
      </p>
      {graded > 0 && (
        <div
          className="mt-2 flex h-2 gap-px overflow-hidden rounded-full"
          role="img"
          aria-label={`Difficulty spread: ${spread.Easy} easy, ${spread.Moderate} moderate, ${spread.Hard} hard`}
        >
          {(["Easy", "Moderate", "Hard"] as const).map((d) =>
            spread[d] > 0 ? (
              <span
                key={d}
                style={{
                  width: `${(spread[d] / graded) * 100}%`,
                  backgroundColor: difficultyColor(d),
                }}
              />
            ) : null,
          )}
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-x-3 text-trail-600 dark:text-slate-400">
        {stats.highestM !== undefined && <span>highest {stats.highestM} m</span>}
        {stats.maxReliefM !== undefined && <span>max relief {stats.maxReliefM} m</span>}
        {stats.tooHigh > 0 && (
          <span>
            {stats.tooHigh.toLocaleString()} not graded ({UNGRADED_FROM_M.toLocaleString("en-IN")} m
            or higher)
          </span>
        )}
      </div>
    </div>
  );
}

// A growing radius waits this long for the drag to stop before it loads.
const RADIUS_SETTLE_MS = 300;

// How long to wait before writing the URL again after the browser refused.
const URL_RETRY_MS = 1000;
// Marks the history entry an opened panel added, so closing can take it back.
const PANEL_ENTRY = { trekPanel: true };

// The dataset is nationwide (spec 30) — every origin gets the same reach.
const MAX_RADIUS_KM = 500;

export default function App() {
  // Seed from the URL (shareable / reload-restorable), falling back to the
  // persisted origin and defaults (spec 03/05).
  const [initial] = useState(() => decodeState(new URLSearchParams(window.location.search)));
  const [origin, setOrigin] = useState(() => initial.origin ?? loadOrigin());
  const [filters, setFilters] = useState<FilterState>(() => initial.filters);
  const [selectedId, setSelectedId] = useState<string | undefined>(() => initial.selectedId);

  // Service worker (spec 43). Registered here rather than in main.tsx so the
  // "a new version is waiting" handshake can reach the UI — the worker never
  // skips waiting on its own, so without an offer the update never applies
  // while a tab stays open. The logic lives in lib/serviceWorker and is
  // tested there; this is only the wiring.
  const [applyUpdate, setApplyUpdate] = useState<(() => void) | undefined>();
  useEffect(() => {
    const env = browserEnvironment((apply) => setApplyUpdate(() => apply));
    // Deferred to `load`: registration re-fetches the shell to precache it,
    // and competing with first paint is exactly what the old window-load
    // registration in main.tsx avoided.
    env.whenIdle(() => void registerServiceWorker(env, `${import.meta.env.BASE_URL}sw.js`));
  }, []);

  // Light/dark theme (spec 08). The initial class is set pre-paint by an inline
  // script in index.html; here we own the runtime toggle + persistence.
  // A line for whoever opens the console (spec 44 R15).
  useEffect(() => greetOnce(), []);
  // "Been there" (spec 44 R16): this device's ticked peaks.
  const [climbed, setClimbedMap] = useState(loadClimbed);
  const climbedIds = useMemo(() => new Set(climbed.keys()), [climbed]);
  const toggleClimbed = (id: string, on: boolean): boolean => {
    const kept = setClimbed(id, on);
    if (kept) setClimbedMap(loadClimbed());
    return kept;
  };
  const [theme, setTheme] = useState<Theme>(loadTheme);
  // Motion answers an action, never a page load (spec 44 register row 6).
  // Listening starts before the first paint can be pressed.
  useState(() => noteUserActions(window));
  useEffect(() => printInLight(), []);
  useEffect(() => {
    applyTheme(theme);
  }, [theme]);
  // Persist ONLY on an explicit toggle, so a first-time visitor keeps following
  // their OS light/dark preference until they actually choose.
  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    saveTheme(next);
  };

  // Live-location origin (spec 34). The persisted origin goes stale the
  // moment the user travels — refresh it from the device, but never steal a
  // shared view: a URL that carries an origin or selection always wins.
  // Silent path: only when geolocation permission is ALREADY granted (no
  // prompt possible). Otherwise a dismissible nudge offers one tap to the
  // native permission flow.
  const [locationNudge, setLocationNudge] = useState(false);
  const [nudgeError, setNudgeError] = useState<string | null>(null);
  // A fix can take ten seconds. Places picked and peaks opened meanwhile are
  // the later choice, so the answer that arrives late gives way to them.
  const placePicks = useRef(0);
  const openPeak = useRef(selectedId);
  useEffect(() => {
    openPeak.current = selectedId;
  }, [selectedId]);
  useEffect(() => {
    if (initial.origin || initial.selectedId) return; // deep link wins
    let active = true;
    void geolocationGranted().then(async (granted) => {
      if (!active) return;
      if (granted) {
        try {
          const before = placePicks.current;
          const here = await locateMe();
          if (active && placePicks.current === before && !openPeak.current) pickOrigin(here);
        } catch {
          // Silent path stays silent: keep the persisted origin.
        }
      } else if (typeof navigator !== "undefined" && navigator.geolocation && !nudgeSnoozed()) {
        setLocationNudge(true);
      }
    });
    return () => {
      active = false;
    };
    // Mount-only: this is a load-time refresh, not a tracker.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const locateFromNudge = async () => {
    try {
      setNudgeError(null);
      const before = placePicks.current;
      const here = await locateMe(); // user-initiated → native prompt is fine
      if (placePicks.current !== before) return;
      pickOrigin(here);
      setLocationNudge(false);
    } catch (err) {
      setNudgeError((err as Error).message);
    }
  };

  // Nationwide, region-free data (spec 30): fetch exactly the 1° cells the
  // current origin+radius touches — ANY searched place works, not just the
  // presets — cached per session, streamed in behind a loading state.
  const [nearbyTreks, setNearbyTreks] = useState<Trek[] | null>(null);
  const [loadingCells, setLoadingCells] = useState(true);
  // Cells that failed this load (spec 44 R11): an empty list is then not a
  // fact about the radius. `retry` re-runs the load on request.
  const [missingCells, setMissingCells] = useState(0);
  const [retry, setRetry] = useState(0);
  // The widest radius asked for around this place: anything within it is here
  // or on its way, so only going past it means new downloads.
  const asked = useRef<{ lat: number; lng: number; radiusKm: number } | null>(null);
  useEffect(() => {
    let active = true;
    const { lat, lng } = origin;
    const { radiusKm } = filters;
    setLoadingCells(true);
    const samePlace = asked.current?.lat === lat && asked.current.lng === lng;
    const widest = samePlace ? asked.current!.radiusKm : 0;
    const load = () => {
      asked.current = { lat, lng, radiusKm: Math.max(widest, radiusKm) };
      loadCellsReport(lat, lng, radiusKm)
        .then((r) => {
          if (!active) return;
          setNearbyTreks(r.treks);
          setMissingCells(r.missing);
        })
        .catch(() => {
          if (!active) return;
          // The index itself failed: nothing of this area is known.
          setNearbyTreks([]);
          setMissingCells(1);
        })
        .finally(() => active && setLoadingCells(false));
    };
    // Every step of a drag is a new radius. Loading each one fetched the cells
    // of radii only passed through: 500 km is megabytes (spec 30).
    let timer: number | undefined;
    if (samePlace && radiusKm > widest) timer = window.setTimeout(load, RADIUS_SETTLE_MS);
    else load();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
    // Only the fields that change what is fetched, not the objects they sit in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [origin.lat, origin.lng, filters.radiusKm, retry]);

  // Mirror origin/filters/selection into the URL so the view is shareable and
  // survives reload. Opening the detail panel pushes a history entry (so Back
  // closes it); everything else replaces, to avoid spamming history on every
  // filter nudge.
  const prevSelectedRef = useRef(selectedId);
  const prevOriginRef = useRef(origin);
  const poppingRef = useRef(false); // set while applying a browser back/forward
  // Set from "the panel was closed" until the Back that removes its entry has
  // landed: the timer that stops waiting for it. The URL is not written
  // meanwhile: it would hit the wrong entry.
  const closingRef = useRef<number>();
  const [settled, setSettled] = useState(0);
  useEffect(() => {
    if (closingRef.current) return;
    const qs = encodeState(origin, filters, selectedId);
    const url = `${window.location.pathname}?${qs}`;
    // Only a genuine user-initiated open pushes; a state change caused by
    // popstate must replace, or Forward-navigation would re-push a duplicate.
    const opening =
      !poppingRef.current && prevSelectedRef.current === undefined && selectedId !== undefined;
    const closing =
      !poppingRef.current && prevSelectedRef.current !== undefined && selectedId === undefined;
    // Moving to another place is a step Back should return from, so an entry
    // that changed place is an ordinary one: closing its panel keeps it.
    const moved = !poppingRef.current && prevOriginRef.current !== origin;
    prevSelectedRef.current = selectedId;
    prevOriginRef.current = origin;
    poppingRef.current = false;
    const current: unknown = window.history.state;
    const ownEntry = (current as typeof PANEL_ENTRY | null)?.trekPanel === true;
    if (closing && ownEntry && !moved) {
      // If that Back never lands, go on writing to the entry we are on.
      closingRef.current = window.setTimeout(() => {
        closingRef.current = undefined;
        setSettled((n) => n + 1);
      }, URL_RETRY_MS);
      window.history.back();
      return;
    }
    const keepsEntry = opening || ownEntry;
    const state = selectedId !== undefined && keepsEntry && !moved ? PANEL_ENTRY : null;
    let timer: number | undefined;
    const write = () => {
      if (!writeUrl(url, opening ? "push" : "replace", state)) {
        timer = window.setTimeout(write, URL_RETRY_MS);
      }
    };
    write();
    return () => window.clearTimeout(timer);
  }, [origin, filters, selectedId, settled]);

  // Back/forward restores the encoded view and closes any open panel.
  useEffect(() => {
    const onPop = () => {
      if (closingRef.current) {
        // Our own Back after a close: the view on screen stays as it is, with
        // any filters changed while the panel was open, and is written here.
        window.clearTimeout(closingRef.current); // or it would end a later close early
        closingRef.current = undefined;
        setSettled((n) => n + 1);
        return;
      }
      poppingRef.current = true;
      placePicks.current++; // Back to a place is choosing it
      const s = decodeState(new URLSearchParams(window.location.search));
      if (s.origin) setOrigin(s.origin);
      setFilters(s.filters);
      setSelectedId(s.selectedId);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // A selection made on the MAP must answer in the list too: scroll its row
  // into view (spec 33). Depends on loadingCells so a DEEP-LINKED selection
  // scrolls once the rows actually exist, not before. Rows beyond the 300-row
  // cap have no row — accepted.
  useEffect(() => {
    if (!selectedId || loadingCells) return;
    document
      .getElementById(`trek-row-${selectedId}`)
      ?.scrollIntoView({ block: "nearest", behavior: "auto" });
  }, [selectedId, loadingCells]);

  // Cells arrive in arbitrary order — restore the canonical ranking the list
  // cap depends on: curated first, then hidden-gem score, then relief.
  const baseTreks = useMemo(() => {
    const t = [...(nearbyTreks ?? [])];
    t.sort(
      (a, b) =>
        Number(b.tier === "curated") - Number(a.tier === "curated") ||
        (b.discoveryScore ?? -1) - (a.discoveryScore ?? -1) ||
        (b.reliefM ?? -1) - (a.reliefM ?? -1),
    );
    return t;
  }, [nearbyTreks]);
  const visible = useMemo(
    () => applyFilters(baseTreks, origin, filters, climbedIds),
    [baseTreks, origin, filters, climbedIds],
  );
  // Curated vs discovery split of what's currently on screen, so the banner can
  // say "N lesser-known peaks" whether they stand alone (a preset region) or
  // supplement curated treks (Bangalore).
  const discoveryCount = useMemo(
    () => visible.filter((t) => t.tier === "discovery").length,
    [visible],
  );
  const hasCurated = useMemo(() => visible.some((t) => t.tier === "curated"), [visible]);
  const maxRadiusKm = MAX_RADIUS_KM;
  // Terrain filters (hidden-gems / min-relief) only make sense where peaks carry
  // a score/relief; the region-stats card summarises what's in view (spec 15).
  const showTerrainFilters = useMemo(
    () => baseTreks.some((t) => t.discoveryScore !== undefined || t.reliefM !== undefined),
    [baseTreks],
  );
  const stats = useMemo(() => regionStats(visible), [visible]);
  // Summits a difficulty filter drops for having no grade (spec 46).
  const hiddenUngraded = useMemo(
    () => ungradedHidden(baseTreks, origin, filters, climbedIds),
    [baseTreks, origin, filters, climbedIds],
  );
  // GeoNames listed summits can push a region past several thousand pins. The map
  // culls to the viewport, but the list rail would choke rendering them all — so
  // cap the rows (data order is curated → ranked discovery → listed, so the top
  // stays the most relevant) and tell the user the rest are on the map / behind
  // filters.
  const LIST_CAP = 300;
  const shown = useMemo(() => visible.slice(0, LIST_CAP), [visible]);
  const overflow = visible.length - shown.length;

  // Look up the selection among the currently-visible treks so the detail panel
  // closes automatically when active filters exclude the selected trek (#6).
  // Except the "been there" filter: unticking the open peak must not close
  // its panel, or the person could not undo the untick (spec 44 R16).
  const selected = useMemo(
    () =>
      visible.find((t) => t.id === selectedId) ??
      (filters.climbedOnly
        ? applyFilters(baseTreks, origin, { ...filters, climbedOnly: false }, climbedIds).find(
            (t) => t.id === selectedId,
          )
        : undefined),
    [visible, selectedId, filters, baseTreks, origin, climbedIds],
  );
  // Whether the detail panel slides in is decided the moment it opens and held
  // while it stays open: adding the class later would replay the slide.
  const panelWasOpen = useRef(false);
  const panelSlides = useRef(false);
  if (!!selected !== panelWasOpen.current) {
    panelWasOpen.current = !!selected;
    if (selected) panelSlides.current = userHasActed();
  }
  const panelEnter = panelSlides.current;

  // Only offer the trail-length / duration filters when at least one trek in the
  // current set actually carries the field; otherwise the slider would silently
  // empty the list (spec 05). Curated Bangalore treks currently have neither.
  const showTrailLength = useMemo(
    () => baseTreks.some((t) => t.trailLengthKm !== undefined),
    [baseTreks],
  );
  const showDuration = useMemo(
    () => baseTreks.some((t) => t.durationHrs !== undefined),
    [baseTreks],
  );

  const pickOrigin = (o: typeof origin) => {
    placePicks.current++;
    setOrigin(o);
    saveOrigin(o);
    setSelectedId(undefined);
    if (filters.radiusKm > MAX_RADIUS_KM) setFilters((f) => ({ ...f, radiusKm: MAX_RADIUS_KM }));
  };

  // Breakpoint split is JS-driven (spec 33): the FilterBar's input ids can't
  // render twice, so mobile and desktop compose DIFFERENT trees from the same
  // pieces. Defaults to desktop where matchMedia is absent (jsdom).
  const isDesktop = useMediaQuery(DESKTOP_QUERY);

  // Mobile sheets (spec 33): results always present (non-modal), filters and
  // detail as modal layers above it.
  const [resultsSnap, setResultsSnap] = useState(1); // 0 peek · 1 half · 2 full
  const [detailSnap, setDetailSnap] = useState(0); // 0 half · 1 full
  // Every trek opens at HALF (spec 33) — a full-drag on one must not leak
  // into the next.
  useEffect(() => {
    setDetailSnap(0);
  }, [selectedId]);
  const [filtersOpen, setFiltersOpen] = useState(false);

  // ⌘K / Ctrl-K opens the palette (spec 38). Ignored while the user is typing
  // in a field, so it never steals a keystroke from the filters.
  const [paletteOpen, setPaletteOpen] = useState(false);
  const isMac =
    typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform ?? "");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "k" || !(e.metaKey || e.ctrlKey)) return;
      const el = document.activeElement;
      const typing =
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        (el as HTMLElement | null)?.isContentEditable;
      if (typing && !paletteOpen) return;
      e.preventDefault();
      setPaletteOpen((o) => !o);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [paletteOpen]);

  // Choosing a result moves the origin there AND selects it, so the map
  // actually travels to the summit rather than filtering in place.
  const choosePaletteResult = (e: IndexEntry) => {
    pickOrigin({ id: `geo:${e.lat},${e.lng}`, name: e.name, lat: e.lat, lng: e.lng });
    setSelectedId(e.id);
    setPaletteOpen(false);
  };
  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (filters.difficulties.length) n++;
    if (filters.types.length) n++;
    if (filters.elevation) n++;
    if (filters.trailLengthMaxKm !== undefined) n++;
    if (filters.durationMaxHrs !== undefined) n++;
    if (filters.permitRequired !== undefined) n++;
    if (filters.nightOnly) n++;
    if (filters.hiddenGemsOnly) n++;
    if (filters.namedOnly) n++;
    if (filters.climbedOnly) n++;
    if (filters.minReliefM !== undefined) n++;
    if (filters.query.trim()) n++;
    return n;
  }, [filters]);

  // When a MODAL layer is open on mobile, inert the rest of the app so
  // assistive tech / pointer can't reach the backdrop. Desktop detail stays
  // non-modal (clicking another peak switches the open detail).
  const panelOpen = Boolean(selected);
  const headerRef = useRef<HTMLElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const mapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const inert = !isDesktop && (panelOpen || filtersOpen);
    for (const el of [headerRef.current, asideRef.current, mapRef.current]) {
      if (el) el.inert = inert;
    }
  }, [panelOpen, filtersOpen, isDesktop]);
  // Reset transient mobile layers when the breakpoint flips.
  useEffect(() => {
    if (isDesktop) setFiltersOpen(false);
  }, [isDesktop]);

  const filterBar = (
    <FilterBar
      filters={filters}
      onChange={setFilters}
      resultCount={visible.length}
      showTrailLength={showTrailLength}
      showDuration={showDuration}
      maxRadiusKm={maxRadiusKm}
      showTerrainFilters={showTerrainFilters}
    />
  );

  const presetChips = (
    <div className="flex gap-2 overflow-x-auto p-3 lg:flex-wrap lg:border-b lg:border-trail-100 lg:p-4 dark:lg:border-slate-700">
      {PRESET_ORIGINS.map((c) => {
        const active = c.id === origin.id;
        return (
          <button
            key={c.id}
            type="button"
            onClick={() => pickOrigin(c)}
            aria-pressed={active}
            className={`flex-none rounded-full border px-3 py-1 text-xs transition ${
              active
                ? "border-transparent bg-trail-600 text-white shadow-sm"
                : "border-trail-200 bg-white text-trail-700 hover:border-trail-400 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-slate-500"
            }`}
          >
            {c.name}
          </button>
        );
      })}
    </div>
  );

  // Attribution is a licence obligation (spec 36): the sources page must be
  // reachable from the app, not only from a search result.
  const siteLinks = (
    <p className="border-t border-trail-100 p-4 text-center text-xs text-trail-500 dark:border-slate-700 dark:text-slate-400">
      <a
        href="/trailward/about/"
        className="underline hover:text-trail-700 dark:hover:text-slate-200"
      >
        About
      </a>
      {" · "}
      <a
        href="/trailward/sources/"
        className="underline hover:text-trail-700 dark:hover:text-slate-200"
      >
        Sources &amp; licences
      </a>
      {" · "}
      <a
        href="/trailward/data/"
        className="underline hover:text-trail-700 dark:hover:text-slate-200"
      >
        Data
      </a>
      {" · "}
      <a
        href={feedbackUrl()}
        target="_blank"
        rel="noreferrer"
        className="underline hover:text-trail-700 dark:hover:text-slate-200"
      >
        Feedback
      </a>
    </p>
  );

  // Guided paths (spec 38): an answer to "where do I start", shown only when
  // the user has not already expressed a preference.
  const filtersAreDefault =
    filters.difficulties.length === 0 &&
    filters.types.length === 0 &&
    !filters.nightOnly &&
    !filters.hiddenGemsOnly &&
    !filters.namedOnly &&
    !filters.climbedOnly &&
    filters.minReliefM === undefined &&
    filters.query.trim() === "";

  const pathChips = filtersAreDefault ? (
    <div className="flex flex-wrap gap-2 border-b border-trail-100 px-4 pb-3 dark:border-slate-700">
      {GUIDED_PATHS.map((p) => (
        <button
          key={p.id}
          type="button"
          title={p.reason}
          onClick={() => setFilters((f) => applyPath(f, p))}
          className="rounded-full border border-trail-200 bg-white px-3 py-1 text-xs text-trail-700 transition hover:border-trail-400 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-slate-500"
        >
          {p.label}
        </button>
      ))}
    </div>
  ) : null;

  const statsAndBanner = (
    <>
      {locationNudge && (
        <div className="flex flex-wrap items-center gap-2 border-b border-trail-100 bg-trail-50 px-4 py-2 text-xs text-trail-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
          <span className="min-w-0 flex-1">
            Seeing treks near <strong>{origin.name}</strong>
            {nudgeError ? ` — ${nudgeError}` : "."}
          </span>
          <button
            type="button"
            onClick={() => void locateFromNudge()}
            className="rounded-full bg-trail-600 px-3 py-1 font-medium text-white hover:bg-trail-700"
          >
            Use my location
          </button>
          <button
            type="button"
            onClick={() => {
              snoozeNudge(); // a week of quiet — the header pin stays available
              setLocationNudge(false);
            }}
            aria-label="Dismiss location suggestion"
            className="rounded-full px-2 py-1 text-trail-500 hover:bg-trail-100 dark:text-slate-400 dark:hover:bg-slate-700"
          >
            Not now
          </button>
        </div>
      )}
      {loadingCells && (
        // Reserve the stats card's slot so the rail doesn't jump when the
        // real card arrives (spec 33).
        <div aria-hidden className="border-b border-trail-100 px-4 py-3 dark:border-slate-700">
          <div className="h-4 w-2/3 rounded bg-trail-100 dark:bg-slate-700" />
          <div className="mt-2 h-2 rounded bg-trail-100 dark:bg-slate-700" />
        </div>
      )}
      {!loadingCells && visible.length > 0 && (
        <RegionStatsCard
          stats={stats}
          // A live location is "you", not "My location" (spec 44 R8).
          place={origin.name === MY_LOCATION ? "you" : origin.name}
        />
      )}
      {discoveryCount > 0 && !loadingCells && (
        <p className="border-b border-trail-100 bg-amber-50 px-4 py-2 text-xs text-amber-800 dark:border-slate-700 dark:bg-amber-500/10 dark:text-amber-200">
          {hasCurated
            ? `Plus ${discoveryCount} lesser-known ${discoveryCount === 1 ? "peak" : "peaks"} near ${origin.name}, ranked by terrain (relief, steepness) and how off-the-beaten-path they are — community, unverified.`
            : `Peaks near ${origin.name} ranked by terrain (relief, steepness) and how off-the-beaten-path they are — community, unverified.`}
        </p>
      )}
    </>
  );

  const trekList = (
    <TrekList
      ungradedHidden={hiddenUngraded}
      treks={shown}
      loading={loadingCells}
      originName={origin.name}
      selectedId={selectedId}
      onSelect={setSelectedId}
      overflow={overflow}
      empty={!loadingCells && visible.length === 0}
      onClearFilters={() => setFilters(DEFAULT_FILTERS)}
      // Spec 44 R11: a control that does what the advice says.
      widenTo={
        filters.radiusKm < maxRadiusKm ? Math.min(maxRadiusKm, filters.radiusKm * 2) : undefined
      }
      onWiden={(km) => setFilters((f) => ({ ...f, radiusKm: km }))}
      missingCells={missingCells}
      onRetry={() => setRetry((n) => n + 1)}
    />
  );

  const trekMap = (
    <TrekMap
      origin={origin}
      radiusKm={filters.radiusKm}
      treks={visible}
      selectedId={selectedId}
      onSelect={setSelectedId}
      onRadiusChange={(km) => setFilters((f) => ({ ...f, radiusKm: km }))}
      maxRadiusKm={maxRadiusKm}
      theme={theme}
    />
  );

  return (
    <div className="flex h-full flex-col">
      <UpdateBanner onApply={applyUpdate} onDismiss={() => setApplyUpdate(undefined)} />
      <OfflineNote />
      {/* Skip link (spec 37): first in tab order, revealed on focus. On a map
          app the alternative is tabbing through map controls forever. */}
      <a
        href="#results"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-[1300] focus:rounded-lg focus:bg-trail-600 focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        Skip to results
      </a>
      {/* Header */}
      <header
        ref={headerRef}
        data-print="hide"
        className="flex flex-wrap items-center gap-3 border-b border-trail-100 bg-white px-4 py-3 shadow-sm dark:border-slate-700 dark:bg-slate-900"
      >
        <div className="flex items-center gap-2">
          <MountainIcon className="text-2xl text-trail-600 dark:text-trail-400" aria-hidden />
          <h1 className="font-display text-xl font-bold tracking-tight text-trail-800 dark:text-slate-100">
            Trailward
          </h1>
        </div>
        <div className="ml-auto w-full max-w-md sm:w-80">
          <OriginSearch origin={origin} onPick={pickOrigin} picks={placePicks} />
        </div>
        {/* Feedback lives in GitHub Issues (spec 29) — prefilled, zero infra.
            On mobile it moves into the results sheet footer to keep one row. */}
        {isDesktop && (
          <a
            href={feedbackUrl()}
            target="_blank"
            rel="noreferrer"
            className="rounded-lg border border-trail-200 px-3 py-2 text-sm font-medium text-trail-700 hover:border-trail-400 hover:bg-trail-50 dark:border-slate-600 dark:text-slate-300 dark:hover:border-slate-500 dark:hover:bg-slate-800"
          >
            Feedback
          </a>
        )}
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          aria-label="Search any summit in India"
          className="hidden items-center gap-2 rounded-lg border border-trail-200 px-3 py-2 text-sm text-trail-600 hover:border-trail-400 sm:flex dark:border-slate-600 dark:text-slate-400 dark:hover:border-slate-500"
        >
          Search summits
          {/* The Command glyph (U+2318) is outside the self-hosted Inter
              subset, so it falls back to a system font whose width differs by
              platform — which shifted this whole flex row and broke the visual
              baseline between local and CI. Show it only where it is correct
              (macOS); everywhere else ASCII, which is in the subset. */}
          <kbd className="rounded border border-trail-200 px-1 text-[10px] dark:border-slate-600">
            {isMac ? "⌘K" : "Ctrl K"}
          </kbd>
        </button>
        <ThemeToggle theme={theme} onToggle={toggleTheme} />
      </header>
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onChoose={choosePaletteResult}
      />

      {isDesktop ? (
        /* Desktop: rail + map, detail as a non-modal slide-over with a visual scrim. */
        <div className="flex min-h-0 flex-1 flex-row">
          <aside
            data-print="list"
            ref={asideRef}
            className="flex min-h-0 w-80 flex-none flex-col overflow-y-auto border-r border-trail-100 dark:border-slate-700"
          >
            {presetChips}
            <div className="border-b border-trail-100 p-4 dark:border-slate-700">{filterBar}</div>
            {pathChips}
            {statsAndBanner}
            {trekList}
            {siteLinks}
          </aside>

          <main className="relative min-h-0 flex-1">
            <div ref={mapRef} className="h-full w-full" data-print="hide">
              {trekMap}
            </div>
            {selected && (
              <>
                {/* Visual-only frosting over the MAP (spec 33): the panel reads
                    as a layer, while pins stay clickable to switch the detail. */}
                <Scrim pointerEvents={false} className="absolute inset-0 z-[1001] print:hidden" />
                <Panel
                  onClose={() => setSelectedId(undefined)}
                  labelledBy="trek-detail-title"
                  modal={false}
                  // Slides in only when opened by an action; a `?sel=` deep link
                  // shows it in place (spec 44 register row 6).
                  className={`${panelEnter ? "panel-enter " : ""}print-frame absolute inset-y-0 right-0 z-[1010] w-full max-w-sm overflow-hidden border-l border-trail-100 bg-white shadow-2xl focus-visible:-outline-offset-2 dark:border-slate-700 dark:bg-slate-900`}
                >
                  <TrekDetail
                    trek={selected}
                    origin={origin}
                    onClose={() => setSelectedId(undefined)}
                    climbedOn={climbed.get(selected.id)}
                    onToggleClimbed={(on) => toggleClimbed(selected.id, on)}
                  />
                </Panel>
              </>
            )}
          </main>
        </div>
      ) : (
        /* Mobile: full-height map behind a results sheet; filters and detail
           are modal sheet layers (spec 33 / spec 08's bottom-sheet contract). */
        <div className="relative min-h-0 flex-1">
          <div ref={mapRef} className="h-full w-full" data-print="hide">
            {trekMap}
          </div>

          <Sheet
            snapPoints={[0.22, 0.55, 0.92]}
            snap={resultsSnap}
            onSnapChange={setResultsSnap}
            // Present from page load, not opened by the user: taking focus
            // here pushed the skip link out of reach on mobile entirely.
            autoFocus={false}
            labelledBy="results-sheet-title"
            className="print-list"
          >
            <div className="flex items-center gap-2 border-b border-trail-100 px-4 pb-2 dark:border-slate-700">
              <h2
                id="results-sheet-title"
                className="flex-1 text-sm font-semibold text-trail-800 dark:text-slate-100"
              >
                {loadingCells ? `Searching near ${origin.name}…` : `${visible.length} treks`}
              </h2>
              <IconButton
                aria-label="Search any summit in India"
                variant="secondary"
                onClick={() => setPaletteOpen(true)}
              >
                <SearchIcon />
              </IconButton>
              <IconButton
                aria-label={`Filters${activeFilterCount ? ` (${activeFilterCount} active)` : ""}`}
                variant="secondary"
                onClick={() => setFiltersOpen(true)}
                className="relative"
              >
                <FilterIcon />
                {activeFilterCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-trail-600 px-1 text-[11px] font-bold text-white">
                    {activeFilterCount}
                  </span>
                )}
              </IconButton>
            </div>
            {presetChips}
            {pathChips}
            {statsAndBanner}
            {trekList}
            {siteLinks}
          </Sheet>

          {filtersOpen && (
            <Sheet
              snapPoints={[0.92]}
              snap={0}
              onSnapChange={() => {}}
              modal
              onClose={() => setFiltersOpen(false)}
              labelledBy="filters-sheet-title"
            >
              <div className="px-4 pb-6">
                <h2
                  id="filters-sheet-title"
                  className="pb-3 text-sm font-semibold text-trail-800 dark:text-slate-100"
                >
                  Filters
                </h2>
                {filterBar}
              </div>
            </Sheet>
          )}

          {selected && (
            <Sheet
              snapPoints={[0.55, 0.92]}
              snap={detailSnap}
              onSnapChange={setDetailSnap}
              modal
              onClose={() => setSelectedId(undefined)}
              labelledBy="trek-detail-title"
              className="print-frame"
            >
              <TrekDetail
                trek={selected}
                origin={origin}
                onClose={() => setSelectedId(undefined)}
                climbedOn={climbed.get(selected.id)}
                onToggleClimbed={(on) => toggleClimbed(selected.id, on)}
              />
            </Sheet>
          )}
        </div>
      )}
    </div>
  );
}
