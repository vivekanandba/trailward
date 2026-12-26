import { useEffect, useRef, useMemo, useState, type RefObject } from "react";
import { prefersReducedMotion, shouldAnimate } from "../lib/motion";
import {
  MapContainer,
  TileLayer,
  Circle,
  CircleMarker,
  Marker,
  Polyline,
  Tooltip,
  useMap,
  useMapEvents,
} from "react-leaflet";
import L from "leaflet";
import type { Difficulty, Origin, Trek } from "../lib/trek";
import { gradedDifficulty, gradeLabel, gradeOf } from "../lib/altitude";
import { difficultyColor } from "../lib/difficulty";
import { difficultyMark, markPath, type Mark } from "../lib/markers";
import { distanceFrom, tripDistance } from "../lib/distance";
import { fitController } from "../lib/fit";
import { clusterByGrid, type TrekCluster } from "../lib/cluster";
import { loadBasemap, saveBasemap, type Basemap } from "../lib/basemap";

declare module "leaflet" {
  interface PathOptions {
    /** Draw this CircleMarker as a difficulty mark instead of a disc. */
    mark?: Mark;
  }
}

// The two Leaflet internals the marks need; both are stable across 1.x.
interface SvgInternals {
  _setPath(layer: L.CircleMarker, d: string): void;
  _updateCircle(layer: L.CircleMarker): void;
}
interface CircleInternals {
  _point: L.Point;
  _radius: number;
  _empty(): boolean;
}

// Leaflet's own SVG renderer, except that a CircleMarker carrying a `mark` gets
// that shape's path. It costs what a disc costs: still one <path> per pin.
const MarkRenderer = L.SVG.extend({
  _updateCircle(this: SvgInternals, layer: L.CircleMarker) {
    const { mark } = layer.options;
    const { _point: at, _radius: r, _empty } = layer as unknown as CircleInternals;
    if (!mark || _empty.call(layer)) {
      (L.SVG.prototype as unknown as SvgInternals)._updateCircle.call(this, layer);
    } else {
      this._setPath(layer, markPath(mark, at.x, at.y, r));
    }
  },
}) as unknown as new () => L.SVG;

interface TrekMapProps {
  origin: Origin;
  radiusKm: number;
  treks: Trek[]; // already filtered (→ 05)
  selectedId?: string;
  onSelect(id: string): void;
  onRadiusChange?(km: number): void;
  maxRadiusKm?: number;
  theme?: "light" | "dark";
  /** Fraction of the viewport height the results sheet covers from below (mobile). */
  covered?: number;
}

const RADIUS_MIN = 10;
const RADIUS_STEP = 5;

// A draggable handle sitting on the ring's east edge; dragging it resizes the
// radius (snapped to the slider's step + bounds). Uses a divIcon so it needs no
// Leaflet marker-image assets. Radius commits on dragend to avoid a refit storm.
function RadiusHandle({
  origin,
  radiusKm,
  onChange,
  maxKm,
}: {
  origin: Origin;
  radiusKm: number;
  onChange(km: number): void;
  maxKm: number;
}) {
  const lngPerKm = 1 / (111.32 * Math.cos((origin.lat * Math.PI) / 180));
  const edge: [number, number] = [origin.lat, origin.lng + radiusKm * lngPerKm];
  const icon = useMemo(
    () =>
      L.divIcon({
        className: "",
        html: '<div style="width:16px;height:16px;border-radius:9999px;background:#2f6b3f;border:3px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.4);cursor:grab"></div>',
        iconSize: [16, 16],
        iconAnchor: [8, 8],
      }),
    [],
  );
  return (
    <Marker
      position={edge}
      draggable
      icon={icon}
      keyboard={false}
      eventHandlers={{
        dragend: (e) => {
          const p = (e.target as L.Marker).getLatLng();
          const raw = distanceFrom(origin, { lat: p.lat, lng: p.lng });
          const snapped = Math.round(raw / RADIUS_STEP) * RADIUS_STEP;
          onChange(Math.max(RADIUS_MIN, Math.min(maxKm, snapped)));
        },
      }}
    >
      <Tooltip direction="right" offset={[10, 0]}>
        Drag to set radius ({radiusKm} km)
      </Tooltip>
    </Marker>
  );
}

// CARTO street basemaps (Voyager light / Dark Matter dark) + an OpenTopoMap
// terrain option (contours + hillshade). Attribution per source (spec 13).
const CARTO_ATTRIB =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>';
const TILES = {
  light: {
    url: "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png",
    attribution: CARTO_ATTRIB,
    maxZoom: 20,
  },
  dark: {
    url: "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
    attribution: CARTO_ATTRIB,
    maxZoom: 20,
  },
  terrain: {
    url: "https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png",
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)',
    maxZoom: 17,
  },
} as const;

// Cluster only dense sets (live discovery can return up to 100 peaks) and only
// while zoomed out; curated sets (≈16) never cluster.
const CLUSTER_THRESHOLD = 24;
const CLUSTER_MAX_ZOOM = 11;
// Interactive ring radius: 16 px → 32 px diameter, + Leaflet's own tap
// tolerance ≈ the 44 px touch-target intent without giant overlap in dense areas.
const HIT_RADIUS_PX = 16;

// Leaflet caches its container size at init and only recomputes on window
// `resize`. On mobile the container also resizes without a window resize —
// orientation changes, the dvh viewport shifting as the address bar hides, and
// our own flex layout settling — which leaves tiles grey or half-rendered until
// an interaction. Observe the container and invalidate on any size change.
function InvalidateOnResize() {
  const map = useMap();
  useEffect(() => {
    const el = map.getContainer();
    const ro = new ResizeObserver(() => map.invalidateSize({ animate: false }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [map]);
  return null;
}

// Bring a newly selected pin into view: a selection made from the LIST can
// point at a marker far outside the viewport, so the map answers by panning
// (spec 33). A pin already comfortably in view never yanks the map.
function PanToSelected({ treks, selectedId }: { treks: Trek[]; selectedId?: string }) {
  const map = useMap();
  useEffect(() => {
    if (!selectedId) return;
    const t = treks.find((x) => x.id === selectedId);
    if (!t) return;
    const inView = map.getBounds().pad(-0.1).contains([t.lat, t.lng]);
    // A `?sel=` deep link pans before anyone acted: jump, do not glide (spec 44).
    if (!inView) map.panTo([t.lat, t.lng], { animate: shouldAnimate() });
    // Deliberately NOT reacting to treks identity — only a selection change pans.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, selectedId]);
  return null;
}

// Frame the radius ring AND every result marker, so treks just outside the ring
// aren't off-screen and a lopsided result set isn't wasted to one corner.
function FitToResults({
  origin,
  radiusKm,
  treks,
}: {
  origin: Origin;
  radiusKm: number;
  treks: Trek[];
}) {
  const map = useMap();
  const hasResults = treks.length > 0;
  const lastOrigin = useRef<string | undefined>(undefined);
  const fitter = useRef<ReturnType<typeof fitController> | null>(null);
  fitter.current ??= fitController(map);
  useEffect(() => {
    const bounds = L.latLng(origin.lat, origin.lng).toBounds(radiusKm * 2 * 1000);
    for (const t of treks) bounds.extend([t.lat, t.lng]);
    const here = `${origin.lat},${origin.lng}`;
    const moved = lastOrigin.current !== undefined && lastOrigin.current !== here;
    lastOrigin.current = here;
    fitter.current!.fit(bounds, moved, shouldAnimate());
    // Refit on origin/radius change and when results first appear (e.g. discovery
    // loading) — NOT on every filter tweak, which would yank the map mid-typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, origin.lat, origin.lng, radiusKm, hasResults]);
  return null;
}

// MapContainer passes unknown props to Leaflet, not to the DOM, so the map's
// name has to be set on the container itself. The zoom buttons come after every
// pin in Leaflet's DOM; moved to the front, they are the map's first tab stops.
function NameMap() {
  const map = useMap();
  useEffect(() => {
    const el = map.getContainer();
    el.setAttribute("role", "region");
    el.setAttribute("aria-label", "Map of treks");
    const zoom = el.querySelector(".leaflet-top.leaflet-left");
    if (zoom) el.prepend(zoom);
  }, [map]);
  return null;
}

// Pins and clusters are buttons to a keyboard and a screen reader (spec 37).
// Only what is in view is a tab stop: the padded margin around the view and the
// part behind the results sheet are drawn too, and focus must not land there.
function useMapButton(
  layer: RefObject<L.CircleMarker | L.Marker>,
  name: string,
  inView: boolean,
): void {
  useEffect(() => {
    const el = layer.current?.getElement();
    if (!el) return;
    el.setAttribute("role", "button");
    el.setAttribute("aria-label", name);
    el.setAttribute("tabindex", inView ? "0" : "-1");
  }, [layer, name, inView]);
}

/** Runs `act` when a focused pin or cluster is pressed with Enter or Space. */
function onPress(e: L.LeafletKeyboardEvent, act: () => void): void {
  const { key, repeat } = e.originalEvent;
  if (key !== "Enter" && key !== " ") return;
  e.originalEvent.preventDefault(); // Space would scroll the page
  if (!repeat) act();
}

function TrekPin({
  trek,
  origin,
  selected,
  inView,
  onSelect,
}: {
  trek: Trek;
  origin: Origin;
  selected: boolean;
  inView: boolean;
  onSelect(id: string): void;
}) {
  const isDiscovery = trek.tier === "discovery";
  // Colour by (estimated) difficulty; unknown-difficulty peaks fall back to the
  // slate discovery colour (a white fill vanished into the terrain basemap).
  const grade = gradedDifficulty(trek);
  const color = difficultyColor(grade);
  const trip = tripDistance(origin, trek);
  // Size discovery pins by their hidden-gem score so top picks read first.
  const baseRadius =
    isDiscovery && trek.discoveryScore !== undefined ? 6 + Math.round(trek.discoveryScore * 5) : 8;
  // Unnamed terrain-detected pins are the bulk of the nationwide set (spec 31):
  // render them recessive — smaller, translucent — so named summits read first.
  const unnamed = trek.name.startsWith("Unnamed");
  const label = gradeLabel(trek);
  const away = `~${Math.round(trip.km)} km${trip.byRoad ? " by road" : ""}`;
  const hit = useRef<L.CircleMarker>(null);
  useMapButton(hit, `${trek.name}, ${label}, ${away}`, inView);
  return (
    <>
      {selected && (
        // Soft brand-green halo under the selected pin so "what did I just
        // open?" is answered on the map itself (spec 33).
        <CircleMarker
          center={[trek.lat, trek.lng]}
          radius={18}
          interactive={false}
          pathOptions={{ stroke: false, fillColor: "#2f6b3f", fillOpacity: 0.25 }}
        />
      )}
      <CircleMarker
        center={[trek.lat, trek.lng]}
        radius={selected ? 11 : unnamed ? Math.max(4, baseRadius - 2) : baseRadius}
        interactive={false}
        pathOptions={{
          // Solid white halo + a drop-shadow (see .trek-pin in index.css) so the
          // marker reads clearly over the busy terrain basemap; solid fill for punch.
          color: selected ? "#1c3927" : "#ffffff",
          weight: selected ? 3.5 : unnamed ? 1.5 : 3,
          fillColor: color,
          mark: difficultyMark(grade),
          // Slate fades into the light tiles sooner than the difficulty colours do,
          // and takes the white dot with it.
          fillOpacity: unnamed && !selected ? (grade ? 0.55 : 0.85) : 1,
          className: "trek-pin",
        }}
      />
      {/* The interaction surface: an invisible ring well past the visual pin.
          8–16 px pins were the "my tap did nothing" report (spec 33). */}
      <CircleMarker
        ref={hit}
        center={[trek.lat, trek.lng]}
        radius={HIT_RADIUS_PX}
        pathOptions={{ stroke: false, fillOpacity: 0, fillColor: "#000", className: "trek-hit" }}
        eventHandlers={{
          click: () => onSelect(trek.id),
          keydown: (e) => onPress(e, () => onSelect(trek.id)),
        }}
      >
        <Tooltip direction="top" offset={[0, -6]}>
          <span className="font-semibold">{trek.name}</span>
          <br />
          {label} · {away}
          {trek.elevationM ? ` · ${trek.elevationM} m` : ""}
        </Tooltip>
      </CircleMarker>
    </>
  );
}

function ClusterPin({
  cluster,
  icon,
  inView,
  onSelect,
}: {
  cluster: TrekCluster;
  icon: L.DivIcon;
  inView: boolean;
  onSelect(id: string): void;
}) {
  const map = useMap();
  const { members } = cluster;
  const marker = useRef<L.Marker>(null);
  useMapButton(marker, `${members.length} treks, zoom in`, inView);
  const open = () => {
    // A click must always ANSWER (spec 33). When every member is
    // near-coincident, fitBounds cannot zoom further — open the
    // strongest member instead of doing visibly nothing.
    const bounds = L.latLngBounds(members.map((m) => [m.lat, m.lng] as [number, number]));
    const targetZoom = map.getBoundsZoom(bounds, false, L.point(40, 40));
    if (targetZoom > map.getZoom()) {
      map.fitBounds(bounds, {
        padding: [40, 40],
        maxZoom: CLUSTER_MAX_ZOOM + 2,
        animate: !prefersReducedMotion(),
      });
      // Zooming takes this cluster off the map, and focus with it: hand focus to
      // the map. Clicks too, because that is what a screen reader sends.
      map.getContainer().focus({ preventScroll: true });
      return;
    }
    const top = [...members].sort(
      (a, b) =>
        (b.discoveryScore ?? -1) - (a.discoveryScore ?? -1) ||
        (b.reliefM ?? -1) - (a.reliefM ?? -1),
    )[0];
    onSelect(top.id);
  };
  return (
    <Marker
      ref={marker}
      position={[cluster.lat, cluster.lng]}
      icon={icon}
      // Leaflet's own keyboard support adds a tab stop that Enter does not
      // activate and no name; useMapButton and onPress do both.
      keyboard={false}
      eventHandlers={{
        click: open,
        keydown: (e) => onPress(e, open),
      }}
    >
      <Tooltip direction="top" offset={[0, -22]}>
        {members.length} treks — click to zoom
      </Tooltip>
    </Marker>
  );
}

// Trek markers with proximity clustering for dense sets. Lives inside the map so
// it can read zoom; selected pin renders last so it sits above its neighbours.
function Markers({
  origin,
  treks,
  selectedId,
  onSelect,
  covered = 0,
}: Omit<TrekMapProps, "radiusKm" | "theme">) {
  const map = useMap();
  const [zoom, setZoom] = useState(() => map.getZoom());
  const [bounds, setBounds] = useState(() => map.getBounds());
  useMapEvents({
    zoomend: () => {
      setZoom(map.getZoom());
      setBounds(map.getBounds());
    },
    moveend: () => setBounds(map.getBounds()),
  });

  // Viewport culling: only markers within the current view (padded) are drawn,
  // so an uncapped set (spec 11 — filters, not a top-N, do the capping) costs
  // only what's on screen. The full set still drives the list + filters.
  const bbox = `${bounds.getSouth()},${bounds.getWest()},${bounds.getNorth()},${bounds.getEast()}`;
  const inView = useMemo(() => {
    const padded = bounds.pad(0.25);
    return treks.filter((t) => padded.contains([t.lat, t.lng]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [treks, bbox]);

  const clustered = inView.length > CLUSTER_THRESHOLD && zoom < CLUSTER_MAX_ZOOM;
  // Grid cell shrinks as you zoom in, so clusters break apart naturally.
  const step = 0.7 / Math.pow(2, Math.max(0, zoom - 7));
  const groups = useMemo(
    () =>
      clustered
        ? clusterByGrid(inView, step)
        : inView.map((t) => ({ lat: t.lat, lng: t.lng, members: [t] })),
    [inView, clustered, step],
  );

  const clusters = groups.filter((g) => g.members.length > 1);
  // divIcons are cheap but identity-sensitive: cache per label so React
  // doesn't churn DOM nodes on every pan (spec 33).
  const clusterIcon = useMemo(() => {
    const cache = new Map<string, L.DivIcon>();
    return (count: number): L.DivIcon => {
      const label =
        count > 99 ? "99+" : count > 9 ? `${Math.floor(count / 10) * 10}+` : String(count);
      let icon = cache.get(label);
      if (!icon) {
        icon = L.divIcon({
          className: "trek-cluster",
          html: `<span>${label}</span>`,
          iconSize: [44, 44],
          iconAnchor: [22, 22],
        });
        cache.set(label, icon);
      }
      return icon;
    };
  }, []);
  const singles = groups.filter((g) => g.members.length === 1).map((g) => g.members[0]);
  // Render the selected pin last (SVG paint order = z-order for CircleMarkers).
  const orderedSingles = [...singles].sort(
    (a, b) => Number(a.id === selectedId) - Number(b.id === selectedId),
  );

  // What a person can see: the view, less the strip behind the results sheet.
  const sheetTop = map.getSize().y - covered * window.innerHeight;
  const lowest = map.containerPointToLatLng([0, sheetTop]).lat;
  const visible = (at: { lat: number; lng: number }) =>
    at.lat >= lowest && bounds.contains([at.lat, at.lng]);

  return (
    <>
      {clusters.map((c) => (
        <ClusterPin
          key={`cluster:${c.members.map((m) => m.id).join(",")}`}
          cluster={c}
          icon={clusterIcon(c.members.length)}
          inView={visible(c)}
          onSelect={onSelect}
        />
      ))}
      {orderedSingles.map((t) => (
        <TrekPin
          key={t.id}
          trek={t}
          origin={origin}
          selected={t.id === selectedId}
          inView={visible(t)}
          onSelect={onSelect}
        />
      ))}
    </>
  );
}

// Chrome lets Tab reach any SVG shape that listens for focus, and Leaflet's
// tooltip does. The origin does nothing when pressed, so it is named but not a stop.
function OriginDot({ origin }: { origin: Origin }) {
  const dot = useRef<L.CircleMarker>(null);
  useEffect(() => {
    const el = dot.current?.getElement();
    el?.setAttribute("role", "img");
    el?.setAttribute("aria-label", `${origin.name} (origin)`);
    el?.setAttribute("tabindex", "-1");
  }, [origin.name]);
  return (
    <CircleMarker
      ref={dot}
      center={[origin.lat, origin.lng]}
      radius={7}
      pathOptions={{ color: "#ffffff", weight: 2, fillColor: "#1c3927", fillOpacity: 1 }}
    >
      <Tooltip direction="top" offset={[0, -6]}>
        {origin.name} (origin)
      </Tooltip>
    </CircleMarker>
  );
}

/** The legend's copy of a pin: the same shape, colour and white outline. */
function LegendMark({ difficulty }: { difficulty?: Difficulty }) {
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4 flex-none" aria-hidden>
      <path
        d={markPath(difficultyMark(difficulty), 8, 8.5, 5)}
        fill={difficultyColor(difficulty)}
        stroke="#fff"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function TrekMap({
  origin,
  radiusKm,
  treks,
  selectedId,
  onSelect,
  onRadiusChange,
  maxRadiusKm = 150,
  theme = "light",
  covered = 0,
}: TrekMapProps) {
  const [basemap, setBasemap] = useState<Basemap>(loadBasemap);
  const [renderer] = useState(() => new MarkRenderer());
  const pickBasemap = (b: Basemap) => {
    setBasemap(b);
    saveBasemap(b);
  };
  const tiles = basemap === "terrain" ? TILES.terrain : theme === "dark" ? TILES.dark : TILES.light;
  const legendCounts = useMemo(() => {
    const counts = { Easy: 0, Moderate: 0, Hard: 0, "Not graded": 0, Unverified: 0 };
    for (const t of treks) {
      const g = gradeOf(t);
      if ("difficulty" in g) counts[g.difficulty]++;
      else counts[g.kind === "high-altitude" ? "Not graded" : "Unverified"]++;
    }
    return counts;
  }, [treks]);
  const selectedTrail = treks.find((t) => t.id === selectedId)?.trail;

  return (
    <div className="relative h-full w-full">
      <MapContainer
        center={[origin.lat, origin.lng]}
        zoom={9}
        scrollWheelZoom
        className="h-full w-full"
        renderer={renderer}
      >
        <TileLayer
          key={`${basemap}-${theme}`}
          url={tiles.url}
          attribution={tiles.attribution}
          maxZoom={tiles.maxZoom}
        />

        <NameMap />
        <InvalidateOnResize />
        <FitToResults origin={origin} radiusKm={radiusKm} treks={treks} />
        <PanToSelected treks={treks} selectedId={selectedId} />

        {/* Radius ring + origin marker */}
        <Circle
          center={[origin.lat, origin.lng]}
          radius={radiusKm * 1000}
          pathOptions={{ color: "#2f6b3f", weight: 1.5, fillColor: "#2f6b3f", fillOpacity: 0.06 }}
        />
        {onRadiusChange && (
          <RadiusHandle
            origin={origin}
            radiusKm={radiusKm}
            onChange={onRadiusChange}
            maxKm={maxRadiusKm}
          />
        )}
        <OriginDot origin={origin} />

        {selectedTrail && (
          <Polyline
            positions={selectedTrail.coords}
            pathOptions={{ color: "#2f6b3f", weight: 4, opacity: 0.9 }}
          />
        )}

        <Markers
          origin={origin}
          treks={treks}
          selectedId={selectedId}
          onSelect={onSelect}
          covered={covered}
        />
      </MapContainer>

      {/* Basemap toggle — street map vs topographic terrain (spec 13). */}
      <div
        className="absolute right-2 top-2 z-[500] flex overflow-hidden rounded-lg border border-trail-200 bg-white text-xs font-medium shadow dark:border-slate-600 dark:bg-slate-800"
        role="group"
        aria-label="Basemap"
      >
        {(["map", "terrain"] as const).map((b) => (
          <button
            key={b}
            type="button"
            onClick={() => pickBasemap(b)}
            aria-pressed={basemap === b}
            className={`px-2.5 py-1 capitalize ${
              basemap === b
                ? "bg-trail-600 text-white"
                : "text-trail-700 hover:bg-trail-50 dark:text-slate-200 dark:hover:bg-slate-700"
            }`}
          >
            {b}
          </button>
        ))}
      </div>

      {/* Difficulty legend with live counts (spec 15/33): what the shapes
          and colours mean AND how many of each are in the current result set.
          It rides just above the results sheet, but never up over the zoom buttons. */}
      <div
        data-testid="legend"
        style={{
          bottom: covered ? `min(${covered * 100}dvh + 0.5rem, 100% - 11rem)` : "2rem",
        }}
        className="absolute left-2 z-[500] max-w-[45vw] rounded-lg border border-trail-200 bg-white/90 px-2.5 py-1.5 text-[11px] shadow backdrop-blur-sm dark:border-slate-600 dark:bg-slate-800/90"
      >
        {(["Easy", "Moderate", "Hard"] as const).map((d) => (
          <div key={d} className="flex items-center gap-1.5 text-trail-700 dark:text-slate-300">
            <LegendMark difficulty={d} />
            {d} · {legendCounts[d].toLocaleString()}
          </div>
        ))}
        {/* Same mark for both: neither has a grade, for different reasons. */}
        {(["Not graded", "Unverified"] as const).map(
          (k) =>
            legendCounts[k] > 0 && (
              <div key={k} className="flex items-center gap-1.5 text-trail-500 dark:text-slate-400">
                <LegendMark />
                {k} · {legendCounts[k].toLocaleString()}
              </div>
            ),
        )}
      </div>
    </div>
  );
}
