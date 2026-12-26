import { useEffect, useRef, useState } from "react";
import type { HillFeature, Origin, Trek } from "../lib/trek";
import { distanceFrom, formatTrip, tripDistance } from "../lib/distance";
import {
  gradedDifficulty,
  gradeLabel,
  gradeOf,
  NO_SEASON,
  seasonOf,
  seasonWithheld,
  UNGRADED_FROM_M,
  windWithheld,
} from "../lib/altitude";
import { difficultyColor } from "../lib/difficulty";
import { googleMapsDirectionsUrl } from "../lib/directions";
import { toDms } from "../lib/coords";
import { dayLabel, headingFor, rainText } from "../lib/weather";
import { useWeather } from "../lib/useWeather";
import { toGpx } from "../lib/gpx";
import { fetchLiveEnrichment, type LiveEnrichment } from "../lib/enrich";
import { nameSuggestionUrl } from "../lib/github";
import climateRaw from "../data/climate.json";
import { climateCellKey, driestMonths, wettestMonth, MONTHS } from "../lib/climate";
import { ExternalLinkIcon, XIcon } from "./icons";
import { sunTimes, type SunTimes } from "../lib/sun";
import { seasonSentence, sunSentence } from "../lib/voice";
import { prefersReducedMotion } from "../lib/motion";

// Mean monthly rainfall keyed by climate cell (spec 20) — stored once per cell
// rather than duplicated onto every trek.
const CLIMATE = climateRaw as Record<string, number[]>;

interface TrekDetailProps {
  trek: Trek;
  origin: Origin;
  onClose(): void;
  /** The day this peak was ticked on this device, if it was (spec 44 R16). */
  climbedOn?: string;
  /** Tick or untick; returns whether this device kept the change. */
  onToggleClimbed?(on: boolean): boolean;
}

/** "31 Oct 2026" from "2026-10-31". */
function longDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

// "Been there" (spec 44 R16): a toggle kept on this device only. The tick
// celebrates in answer to a press (600 ms, allowed by name in the motion
// contract), with a short vibration where the person has not asked for less
// motion; reopening a ticked peak shows it ticked, without the celebration.
function BeenThere({
  climbedOn,
  onToggle,
}: {
  climbedOn?: string;
  onToggle(on: boolean): boolean;
}) {
  const [celebrate, setCelebrate] = useState(0);
  const [failed, setFailed] = useState(false);
  const on = climbedOn !== undefined;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <button
        type="button"
        aria-pressed={on}
        onClick={() => {
          const kept = onToggle(!on);
          setFailed(!kept);
          if (kept && !on) {
            setCelebrate((n) => n + 1);
            if (!prefersReducedMotion()) navigator.vibrate?.(20);
          }
        }}
        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-medium ${
          on
            ? "border-trail-600 bg-trail-600 text-white"
            : "border-trail-300 text-trail-700 hover:bg-trail-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
        }`}
      >
        <span key={celebrate} aria-hidden className={celebrate > 0 && on ? "climbed-in" : ""}>
          {on ? "✓" : "○"}
        </span>
        Been there
      </button>
      {on && (
        <span className="text-xs text-trail-600 dark:text-slate-400">
          Ticked on {longDate(climbedOn)}, on this device.
        </span>
      )}
      <span role="status" className="text-xs text-amber-800 dark:text-amber-200">
        {failed ? "Couldn't save that on this device." : ""}
      </span>
    </div>
  );
}

// Readable labels for the OSM-derived summit features (spec 22).
const HILL_FEATURE_LABELS: Record<HillFeature, string> = {
  fort: "Fort",
  temple: "Temple",
  cave: "Cave",
  ruins: "Ruins",
};

// Live enrichment is fetched once per pin and cached for the session, so
// reopening a pin (or clicking between pins and back) is instant and doesn't
// re-hit the APIs.
const liveEnrichCache = new Map<string, LiveEnrichment>();
const NOTHING_LIVE: LiveEnrichment = { failed: [] };

// Safe hostname for a source link; falls back to the raw string if the URL is
// malformed, so one bad source never blanks the panel (spec 00).
function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.replace("www.", "");
  } catch {
    return url;
  }
}

// Split an attribution string into leading text + a trailing URL (if any) so
// the credit can link to the license/file page. Falls back to plain text.
function splitAttribution(attribution: string): { text: string; url?: string } {
  const m = attribution.match(/(https?:\/\/\S+)\s*$/);
  if (!m) return { text: attribution };
  return {
    text: attribution
      .slice(0, m.index)
      .replace(/[—\-:\s]+$/, "")
      .trim(),
    url: m[1],
  };
}

// One labelled fact row; renders nothing when the value is absent (spec 06).
function Fact({ label, value }: { label: string; value?: string | number | null }) {
  if (value === undefined || value === null || value === "") return null;
  return (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
      <dt className="text-trail-600 dark:text-slate-400">{label}</dt>
      <dd className="text-right font-medium text-trail-900 dark:text-slate-100">{value}</dd>
    </div>
  );
}

// A single-series area sparkline of the trail's elevation profile (spec 14).
// One brand hue via currentColor (theme-aware); the numbers live as Facts above,
// so this is the visual layer, not the sole source of the data.
function ElevationProfile({ trail }: { trail: NonNullable<Trek["trail"]> }) {
  const prof = trail.profile;
  if (!prof || prof.length < 2 || trail.coords.length !== prof.length) return null;

  const dist = [0];
  for (let i = 1; i < trail.coords.length; i++) {
    const [aLat, aLng] = trail.coords[i - 1];
    const [bLat, bLng] = trail.coords[i];
    dist.push(
      dist[i - 1] +
        distanceFrom({ id: "", name: "", lat: aLat, lng: aLng }, { lat: bLat, lng: bLng }),
    );
  }
  const W = 300;
  const H = 72;
  const pad = 4;
  const maxD = dist[dist.length - 1] || 1;
  const minE = Math.min(...prof);
  const maxE = Math.max(...prof);
  const span = maxE - minE || 1;
  const px = (d: number) => pad + (d / maxD) * (W - 2 * pad);
  const py = (e: number) => pad + (1 - (e - minE) / span) * (H - 2 * pad);
  const pts = prof.map((e, i) => `${px(dist[i]).toFixed(1)},${py(e).toFixed(1)}`);
  const line = `M ${pts.join(" L ")}`;
  const area = `M ${px(0).toFixed(1)},${H - pad} L ${pts.join(" L ")} L ${px(maxD).toFixed(1)},${H - pad} Z`;

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className="mt-2 h-16 w-full text-trail-600 dark:text-trail-300"
      role="img"
      aria-label={`Elevation profile: ${Math.round(minE)}–${Math.round(maxE)} m over ~${trail.lengthKm} km`}
    >
      <path d={area} fill="currentColor" fillOpacity={0.15} />
      <path
        d={line}
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/** Today's calendar date in India, whatever the device's zone (spec 44 R6). */
function istToday(): { y: number; m: number; d: number } {
  const t = new Date(Date.now() + 330 * 60_000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

// Where the sun rises and sets (spec 44 R6): a horizon circle with the two
// bearings drawn from its centre. The sentence beside it says the same, and is
// its label, so nothing depends on the drawing.
function SunCompass({ times, label }: { times: SunTimes; label: string }) {
  if (times.kind !== "normal") return null;
  const R = 20;
  const ray = (bearing: number) => {
    const a = (bearing * Math.PI) / 180;
    return { x: 24 + R * Math.sin(a), y: 24 - R * Math.cos(a) };
  };
  const rise = ray(times.riseAzimuth);
  const set = ray(times.setAzimuth);
  return (
    <svg
      viewBox="0 0 48 48"
      className="h-12 w-12 flex-none text-trail-600 dark:text-trail-300"
      role="img"
      aria-label={label}
    >
      <circle cx={24} cy={24} r={R} fill="none" stroke="currentColor" strokeOpacity={0.3} />
      <text x={24} y={8} textAnchor="middle" style={{ fontSize: 6 }} fill="currentColor">
        N
      </text>
      <line
        x1={24}
        y1={24}
        x2={rise.x}
        y2={rise.y}
        stroke="#d97706"
        strokeWidth={2}
        strokeLinecap="round"
      />
      <line
        x1={24}
        y1={24}
        x2={set.x}
        y2={set.y}
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
      />
      <circle cx={rise.x} cy={rise.y} r={2.5} fill="#d97706" />
    </svg>
  );
}

// Mean monthly rainfall for the peak's climate cell (spec 20) as a 12-bar
// micro-chart. One measure, one hue for the bars; the driest stretch is marked
// by a shaded band BEHIND them rather than by bar colour — dry months are short
// bars, so colouring them would hide exactly what we want to point at. The
// season is also stated in text above and the full series sits in the
// aria-label, so nothing depends on colour alone.
// `noSeason` drops the band: up high it would read as a season (spec 46 R2).
function RainfallProfile({
  monthly,
  now,
  noSeason,
}: {
  monthly: number[];
  now?: number;
  noSeason: boolean;
}) {
  const dry = noSeason ? [] : driestMonths(monthly);
  const drySet = new Set(dry);
  const max = Math.max(...monthly, 1);
  const W = 300;
  const H = 56;
  const GAP = 2; // 2px surface gap between adjacent fills
  const LABEL_H = 12;
  const slot = W / 12;
  const barW = slot - GAP;
  const plotH = H - LABEL_H;
  const r = Math.min(2, barW / 2);

  // The dry run can wrap Dec→Jan; emit it as contiguous spans so the band reads
  // as one region on each side rather than 12 separate slivers.
  const spans: [number, number][] = [];
  for (let i = 0; i < 12; i++) {
    if (!drySet.has(i)) continue;
    const last = spans[spans.length - 1];
    if (last && last[1] === i - 1) last[1] = i;
    else spans.push([i, i]);
  }

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className="mt-2 h-14 w-full text-trail-600 dark:text-trail-300"
      role="img"
      aria-label={`Mean monthly rainfall in mm: ${MONTHS.map((m, i) => `${m} ${Math.round(monthly[i])}`).join(", ")}`}
    >
      {spans.map(([a, b]) => (
        <rect
          key={`band-${a}`}
          data-dry-band
          x={a * slot}
          y={0}
          width={(b - a + 1) * slot}
          height={plotH}
          rx={2}
          fill="currentColor"
          fillOpacity={0.1}
        />
      ))}
      {monthly.map((mm, i) => {
        const h = Math.max(1.5, (mm / max) * (plotH - 2));
        return (
          <rect
            key={i}
            x={i * slot + GAP / 2}
            y={plotH - h}
            width={barW}
            height={h}
            rx={r}
            fill="currentColor"
            fillOpacity={0.75}
          />
        );
      })}
      {now !== undefined && (
        // This month (spec 44 R7): an outline around its slot, so "where are
        // we in the year" reads without colour.
        <rect
          data-month-now={now}
          x={now * slot + 0.5}
          y={0.5}
          width={slot - 1}
          height={plotH - 1}
          rx={2}
          fill="none"
          stroke="currentColor"
          strokeWidth={1}
          strokeDasharray="2 1.5"
        />
      )}
      {MONTHS.map((m, i) => (
        <text
          key={m}
          x={i * slot + slot / 2}
          y={H - 2}
          textAnchor="middle"
          className={
            drySet.has(i)
              ? "fill-trail-700 font-medium dark:fill-slate-200"
              : "fill-trail-500 dark:fill-slate-400"
          }
          style={{ fontSize: 8 }}
        >
          {m[0]}
        </text>
      ))}
    </svg>
  );
}

const WEATHER_NOTES = {
  loading: "Loading the forecast…",
  offline: "You're offline. The forecast needs a connection.",
  failed: "Couldn't load the forecast.",
  unavailable: "There is no forecast for this place.",
};

// Current weather and the days ahead (spec 06), in words rather than icons.
function Weather({ lat, lng, elevationM }: { lat: number; lng: number; elevationM?: number }) {
  const { status, weather, got = "", lost, today, retry } = useWeather(lat, lng, elevationM);
  const card = useRef<HTMLDivElement>(null);
  const again = lost && (
    <button
      type="button"
      onClick={() => {
        card.current?.focus(); // the button goes once it loads
        retry();
      }}
      className="min-h-11 px-2 font-medium underline"
    >
      Try again
    </button>
  );
  const group = { ref: card, role: "group", "aria-label": "Weather", tabIndex: -1 };
  if (status !== "ready" || !weather) {
    return (
      <div {...group} className="mt-4 text-xs text-trail-600 dark:text-slate-400">
        {WEATHER_NOTES[status as keyof typeof WEATHER_NOTES]}
        {again}
      </div>
    );
  }
  const noWind = windWithheld(elevationM);
  const whole = (n?: number) => (n === undefined ? undefined : Math.round(n));
  const now = [weather.tempC !== undefined && `${whole(weather.tempC)}°C`, weather.summary];
  return (
    <div {...group} className="mt-4 rounded-lg bg-trail-50 dark:bg-slate-800 p-3">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-trail-800 dark:text-slate-100">
          {headingFor(weather, got, today)}
        </span>
        <span className="text-sm text-trail-700 dark:text-slate-300">
          {now.filter(Boolean).join(" · ")}
        </span>
      </div>
      {weather.days.length > 0 && (
        <table
          aria-label="Forecast by day"
          className="mt-2 w-full text-left text-xs tabular-nums text-trail-700 dark:text-slate-300"
        >
          <thead>
            <tr>
              {["Day", "Sky", "Rain or snow", "°C", ...(noWind ? [] : ["Wind, km/h"])].map((h) => (
                <th key={h} scope="col" className="pr-2 align-bottom font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weather.days.map((d) => (
              <tr key={d.date}>
                <th scope="row" className="whitespace-nowrap py-0.5 pr-2 font-medium">
                  {dayLabel(d.date, today)}
                </th>
                <td className="pr-2">{d.summary}</td>
                <td className="pr-2">{rainText(d)}</td>
                <td className="pr-2">
                  {[whole(d.minC), whole(d.maxC)].filter((t) => t !== undefined).join(" to ")}
                </td>
                {!noWind && <td>{whole(d.windKmh)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {lost && (
        <div className="mt-1 text-xs text-trail-700 dark:text-slate-300">
          Couldn't refresh this forecast.{again}
        </div>
      )}
      <p className="mt-1 text-[11px] text-trail-500 dark:text-slate-400">
        {elevationM !== undefined &&
          `Temperatures are adjusted to the summit's height, ${elevationM.toLocaleString("en-IN")} m. `}
        Rain covers the wider area. The % is the day's highest hourly chance.{" "}
        {elevationM === undefined
          ? "No wind is shown: we don't know this summit's height, and up high the forecast can read calm when it is not."
          : noWind
            ? "No wind is shown: up high, the forecast can read calm when the summit is not."
            : "Wind is for open ground in the wider area: a summit can be far windier."}{" "}
        Forecast:{" "}
        <a href="https://open-meteo.com/" target="_blank" rel="noreferrer" className="underline">
          Open-Meteo
        </a>
        .
      </p>
    </div>
  );
}

/** "31 Oct 2026", in India time: the app's clock for dates (spec 44 R5). */
function printDate(): string {
  return new Date().toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

export default function TrekDetail({
  trek,
  origin,
  onClose,
  climbedOn,
  onToggleClimbed,
}: TrekDetailProps) {
  // Hide the hero if the image URL 404s so a dead photo never leaves a gap.
  const [imageFailed, setImageFailed] = useState(false);
  // Live, on-open enrichment (spec 19) for discovery pins that ship without a
  // baked photo / summary / town — most of the GeoNames set.
  const [live, setLive] = useState<LiveEnrichment>(NOTHING_LIVE);
  const [enriching, setEnriching] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [trek.id, trek.lat, trek.lng]);

  useEffect(() => {
    // Only fetch for discovery pins, which are the ones missing context. Even a
    // fully-baked discovery pin still benefits (wildlife is never baked), but
    // curated treks skip the network entirely.
    const needs = trek.tier === "discovery";
    setEnriching(false); // the last pin's lookup, if any, no longer counts
    if (!needs) {
      setLive(NOTHING_LIVE);
      return;
    }
    const cached = liveEnrichCache.get(trek.id);
    if (cached) {
      setLive(cached);
      return;
    }
    let active = true;
    setLive(NOTHING_LIVE);
    setEnriching(true);
    const left = new AbortController();
    const show = (e: LiveEnrichment) => active && setLive(e);
    fetchLiveEnrichment(trek.lat, trek.lng, { onPart: show, signal: left.signal })
      .then((e) => {
        // A failed source is asked again next time, not remembered as "none".
        if (e.failed.length === 0) liveEnrichCache.set(trek.id, e);
        show(e);
      })
      .catch(() => {})
      .finally(() => active && setEnriching(false));
    return () => {
      active = false;
      left.abort();
    };
  }, [trek.id, trek.lat, trek.lng, trek.tier]);

  // Rainfall profile for this peak's climate cell, when we sampled it (spec 20).
  const monthlyRain = CLIMATE[climateCellKey(trek.lat, trek.lng)];
  const wettest = monthlyRain ? wettestMonth(monthlyRain) : undefined;
  // Computed for today in India, never looked up (spec 44 R6, R7).
  const today = istToday();
  const sun = sunTimes(trek.lat, trek.lng, today.y, today.m, today.d);
  const sunLine = sunSentence(sun);
  // Up high, rainfall is shown as rainfall and nothing more (spec 46).
  const noSeason = seasonWithheld(trek);
  const seasonLine = noSeason ? undefined : seasonSentence(monthlyRain, today.m - 1);

  // Prefer baked data; fall back to whatever the live fetch found.
  const image = trek.image ?? live.image;
  const highlights = trek.highlights ?? live.highlights;
  const nearestTown = trek.nearestTown ?? live.nearestTown;

  const trip = formatTrip(tripDistance(origin, trek));

  // The date on a printed card is the day it is printed, refreshed as the
  // browser prepares to print (spec 44 R5).
  const [printedOn, setPrintedOn] = useState(printDate);
  useEffect(() => {
    const onBeforePrint = () => setPrintedOn(printDate());
    window.addEventListener("beforeprint", onBeforePrint);
    return () => window.removeEventListener("beforeprint", onBeforePrint);
  }, []);
  // For discovery peaks with no curated difficulty, colour + label by the
  // terrain-estimated difficulty (kept honest with an "est." prefix).
  const grade = gradeOf(trek);
  const color = difficultyColor(gradedDifficulty(trek));
  const difficultyText = gradeLabel(trek);
  // The computed grade even where a person's is shown above, but never up high.
  const terrainGrade = gradedDifficulty({ ...trek, difficulty: undefined });
  const credit = image ? splitAttribution(image.attribution) : null;
  // Extra Commons photos beyond the hero (spec 15).
  const galleryThumbs = (trek.gallery ?? []).filter((g) => g.url !== trek.image?.url).slice(0, 3);

  // Download the peak (and its trail, if any) as a GPX file for phone/GPS apps.
  const downloadGpx = () => {
    const blob = new Blob([toGpx(trek)], { type: "application/gpx+xml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${trek.id}.gpx`;
    // In the DOM + deferred revoke: revoking synchronously after click() races
    // the browser's fetch of the blob and intermittently aborts the download.
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  return (
    <div className="flex h-full flex-col" data-print="card">
      <div className="flex items-start justify-between gap-3 border-b border-trail-100 dark:border-slate-700 p-4">
        <div>
          <h2
            id="trek-detail-title"
            className="font-display text-xl font-semibold text-trail-900 dark:text-slate-100"
          >
            {trek.name}
          </h2>
          {/^unnamed\b/i.test(trek.name) && (
            // An invitation, not a gap (spec 44 R13): the naming flow of
            // specs 28/29, offered where the missing name is noticed.
            <p className="mt-1 text-xs text-trail-600 dark:text-slate-400">
              No one has given this summit a name we know of yet.{" "}
              <a
                href={nameSuggestionUrl(trek)}
                target="_blank"
                rel="noreferrer"
                className="font-medium underline"
              >
                Name this summit
              </a>
            </p>
          )}
          {onToggleClimbed && (
            <BeenThere
              // One toggle per peak: its celebration and error belong to this
              // trek, not to the next one the panel shows (spec 44 R16).
              key={trek.id}
              climbedOn={climbedOn}
              onToggle={onToggleClimbed}
            />
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span
              className="rounded-full px-2 py-0.5 text-xs font-medium text-white"
              style={{ backgroundColor: color }}
            >
              {difficultyText}
            </span>
            {trek.tier === "discovery" && (
              <span className="rounded-full bg-difficulty-discovery px-2 py-0.5 text-xs font-medium text-white">
                {trek.detected ? "terrain-detected · unverified" : "community · unverified"}
              </span>
            )}
            {/* Heritage designation (spec 24) — an ASI/state monument here. */}
            {trek.heritage && (
              <span
                className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200"
                title="Heritage designation from Wikidata"
              >
                {trek.heritage}
              </span>
            )}
            {/* What's on the hill (spec 22) — often the reason to pick it. */}
            {trek.hillFeatures?.map((f) => (
              <span
                key={f}
                className="rounded-full border border-trail-300 bg-white px-2 py-0.5 text-xs capitalize text-trail-700 dark:border-slate-500 dark:bg-slate-800 dark:text-slate-200"
                title="Mapped on the summit in OpenStreetMap"
              >
                {HILL_FEATURE_LABELS[f]}
              </span>
            ))}
            {trek.type?.map((t) => (
              <span
                key={t}
                className="rounded-full border border-trail-200 dark:border-slate-600 bg-trail-50 dark:bg-slate-800 px-2 py-0.5 text-xs text-trail-700 dark:text-slate-300"
              >
                {t}
              </span>
            ))}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          data-print="hide"
          aria-label="Close details"
          className="rounded-md p-2 text-trail-500 dark:text-slate-400 hover:bg-trail-50 dark:hover:bg-slate-800"
        >
          <XIcon />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        {image && !imageFailed && (
          <figure className="mb-3">
            <img
              src={image.url}
              alt={trek.image ? trek.name : `Photo taken near ${trek.name}`}
              loading="lazy"
              onError={() => setImageFailed(true)}
              className="h-44 w-full rounded-lg object-cover"
            />
            <figcaption className="mt-1 text-[11px] text-trail-500 dark:text-slate-400">
              {credit?.text}
              {credit?.url && (
                <>
                  {" "}
                  <a
                    href={credit.url}
                    target="_blank"
                    rel="noreferrer"
                    className="underline hover:text-trail-700 dark:hover:text-slate-200"
                  >
                    source
                  </a>
                </>
              )}
            </figcaption>
          </figure>
        )}
        {galleryThumbs.length > 0 && (
          <div className="mb-3 flex gap-1.5">
            {galleryThumbs.map((g) => (
              <a
                key={g.url}
                href={splitAttribution(g.attribution).url ?? g.url}
                target="_blank"
                rel="noreferrer"
                title={splitAttribution(g.attribution).text || "Wikimedia Commons"}
                className="block h-14 w-14 flex-none overflow-hidden rounded"
              >
                <img src={g.url} alt="" loading="lazy" className="h-full w-full object-cover" />
              </a>
            ))}
          </div>
        )}
        {/* Naming actions for terrain-detected pins (specs 28/29). The Google
            link is a plain Maps URL — the name is read in Google's own app and
            never enters our data; the suggest link opens a PREFILLED GitHub
            issue, which the weekly apply-suggestions job turns into the pin's
            real name. */}
        {trek.detected && (
          <div className="mb-3 flex flex-wrap gap-2">
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${trek.lat},${trek.lng}`}
              target="_blank"
              rel="noreferrer"
              className="rounded-lg border border-trail-200 px-3 py-1.5 text-xs font-medium text-trail-700 hover:border-trail-400 hover:bg-trail-50 dark:border-slate-600 dark:text-slate-300 dark:hover:border-slate-500 dark:hover:bg-slate-800"
            >
              Look up on Google Maps <ExternalLinkIcon className="inline" />
            </a>
            <a
              href={nameSuggestionUrl(trek)}
              target="_blank"
              rel="noreferrer"
              className="rounded-lg border border-trail-200 px-3 py-1.5 text-xs font-medium text-trail-700 hover:border-trail-400 hover:bg-trail-50 dark:border-slate-600 dark:text-slate-300 dark:hover:border-slate-500 dark:hover:bg-slate-800"
            >
              Know this hill's name? <ExternalLinkIcon className="inline" />
            </a>
          </div>
        )}
        {trek.altNames && trek.altNames.length > 0 && (
          <p className="mb-2 text-xs text-trail-500 dark:text-slate-400">
            Also known as {trek.altNames.join(", ")}
          </p>
        )}
        {highlights && <p className="text-sm text-trail-700 dark:text-slate-300">{highlights}</p>}
        {enriching && !highlights && !image && (
          <p className="text-xs italic text-trail-500 dark:text-slate-400" role="status">
            Looking for nearby photos & notes…
          </p>
        )}
        {!image && live.failed.includes("photo") && (
          <p className="text-xs italic text-trail-500 dark:text-slate-400" role="status">
            Couldn't check for nearby photos. Reopen to try again.
          </p>
        )}

        {grade.kind === "high-altitude" && (
          <p className="mt-2 text-sm text-trail-800 dark:text-slate-100">
            We do not grade summits at {UNGRADED_FROM_M.toLocaleString("en-IN")} m or higher. The
            thin air alone can make you seriously ill, and our estimate only looks at slope.
          </p>
        )}

        <dl className="mt-3 divide-y divide-trail-50 dark:divide-slate-700">
          <Fact label={`Distance from ${origin.name}`} value={trip} />
          <Fact label="Elevation" value={trek.elevationM ? `${trek.elevationM} m` : undefined} />
          <Fact label="Best season" value={noSeason ? NO_SEASON : seasonOf(trek)} />
          <Fact
            label="Trail length"
            value={trek.trailLengthKm ? `${trek.trailLengthKm} km` : undefined}
          />
          <Fact label="Duration" value={trek.durationHrs ? `${trek.durationHrs} h` : undefined} />
          <Fact label="Nearest town" value={nearestTown} />
          <Fact label="Protected area" value={trek.protectedArea} />
          <Fact label="Ground cover" value={trek.landCover} />
          <Fact label="Entry fee" value={trek.entryFee} />
          <Fact
            label="Permit"
            value={
              trek.permitRequired === undefined
                ? undefined
                : trek.permitRequired
                  ? "Required"
                  : "Not required"
            }
          />
          <Fact label="Night trek" value={trek.nightTrek ? "Popular" : undefined} />
        </dl>

        {/* Rainfall — mean monthly totals for this peak's climate cell (spec 20),
            so the "best season" above is shown rather than just asserted. */}
        {/* Sunrise and sunset today (spec 44 R6). */}
        <div className="mt-4 flex items-center gap-3 rounded-lg bg-trail-50 p-3 dark:bg-slate-800">
          <SunCompass times={sun} label={sunLine} />
          <p className="text-sm text-trail-800 dark:text-slate-100">{sunLine}</p>
        </div>

        {monthlyRain && (
          <div className="mt-4 rounded-lg bg-trail-50 p-3 dark:bg-slate-800">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-sm font-medium text-trail-800 dark:text-slate-100">
                Rainfall
              </span>
              {wettest && (
                <span className="text-xs text-trail-600 dark:text-slate-400">
                  wettest {wettest.month} ~{wettest.mm} mm
                </span>
              )}
            </div>
            <RainfallProfile monthly={monthlyRain} now={today.m - 1} noSeason={noSeason} />
            {seasonLine && (
              <p className="mt-1 text-xs text-trail-700 dark:text-slate-300">{seasonLine}</p>
            )}
            {noSeason && (
              <p className="mt-1 text-xs text-trail-700 dark:text-slate-300">
                This is rainfall only, not a season to go. Snow and cold can matter here, and
                rainfall says nothing about either.
              </p>
            )}
            <p className="mt-1 text-[11px] text-trail-500 dark:text-slate-400">
              Mean monthly rainfall, 2022–23 (Open-Meteo).
              {!noSeason && " The shaded band marks the driest stretch."}
            </p>
          </div>
        )}

        {/* Wildlife recorded nearby (spec 23) — fetched live from iNaturalist on
            open: research-grade observations with common names and CC photos. */}
        {live.wildlife && live.wildlife.species.length > 0 && (
          <div className="mt-4 rounded-lg bg-trail-50 p-3 dark:bg-slate-800">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-sm font-medium text-trail-800 dark:text-slate-100">
                Wildlife nearby
              </span>
              <span className="text-xs text-trail-600 dark:text-slate-400">
                {live.wildlife.records.toLocaleString()} observations
              </span>
            </div>
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {live.wildlife.species.map((s) => (
                <li
                  key={s.name}
                  title={s.attribution ?? s.name}
                  className="flex items-center gap-1.5 rounded-full border border-trail-200 bg-white py-0.5 pl-0.5 pr-2 text-xs text-trail-700 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300"
                >
                  {s.photo ? (
                    <img
                      src={s.photo}
                      alt=""
                      loading="lazy"
                      className="h-5 w-5 rounded-full object-cover"
                    />
                  ) : (
                    <span className="w-1" />
                  )}
                  {s.name}
                </li>
              ))}
            </ul>
            <p className="mt-1.5 text-[11px] text-trail-500 dark:text-slate-400">
              Research-grade observations within ~5 km (iNaturalist, CC-licensed photos). Recorded
              here, not a sighting guarantee.
            </p>
          </div>
        )}

        {/* Wikivoyage travel article (spec 23) — only notable destinations have
            one, so it appears rarely but is worth a lot when it does. */}
        {live.voyage && (
          <div className="mt-4 rounded-lg bg-trail-50 p-3 dark:bg-slate-800">
            <span className="text-sm font-medium text-trail-800 dark:text-slate-100">
              Travel guide
            </span>
            {live.voyage.summary && (
              <p className="mt-1 text-sm text-trail-700 dark:text-slate-300">
                {live.voyage.summary}
              </p>
            )}
            <a
              href={live.voyage.url}
              target="_blank"
              rel="noreferrer"
              className="mt-1 inline-block text-xs text-trail-600 underline hover:text-trail-800 dark:text-slate-400 dark:hover:text-slate-200"
            >
              {live.voyage.title} on Wikivoyage
            </a>
          </div>
        )}

        {/* Historical note (spec 21) — a coordinate-verified excerpt from a
            public-domain gazetteer. Always shown with its source + year, since
            it describes the place as it was, not as it is. */}
        {trek.historicalNote && (
          <div className="mt-4 rounded-lg border border-trail-100 p-3 dark:border-slate-700">
            <span className="text-sm font-medium text-trail-800 dark:text-slate-100">
              Historical note
            </span>
            <p className="mt-1 text-sm text-trail-700 dark:text-slate-300">
              {trek.historicalNote.text}
            </p>
            <p className="mt-1 text-[11px] text-trail-500 dark:text-slate-400">
              {trek.historicalNote.url ? (
                <a
                  href={trek.historicalNote.url}
                  target="_blank"
                  rel="noreferrer"
                  className="underline hover:text-trail-700 dark:hover:text-slate-200"
                >
                  {trek.historicalNote.source}
                </a>
              ) : (
                trek.historicalNote.source
              )}
              , {trek.historicalNote.year} — public domain; place names and conditions have changed.
            </p>
          </div>
        )}

        {/* Terrain — computed from the DEM for discovery peaks (spec 11). */}
        {trek.reliefM !== undefined && (
          <div className="mt-4 rounded-lg bg-trail-50 p-3 dark:bg-slate-800">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-trail-800 dark:text-slate-100">
                Terrain
              </span>
              {trek.discoveryScore !== undefined && (
                <span className="text-xs text-trail-600 dark:text-slate-400">
                  hidden-gem score {Math.round(trek.discoveryScore * 100)}/100
                </span>
              )}
            </div>
            <dl className="mt-1 divide-y divide-trail-100 dark:divide-slate-700">
              <Fact label="Local relief" value={`~${trek.reliefM} m`} />
              <Fact
                label="Mean slope"
                value={trek.meanSlopeDeg !== undefined ? `${trek.meanSlopeDeg}°` : undefined}
              />
              <Fact
                label="Prominence (approx)"
                value={
                  trek.prominenceProxyM !== undefined ? `~${trek.prominenceProxyM} m` : undefined
                }
              />
              <Fact label="Estimated difficulty" value={terrainGrade} />
            </dl>
            <p className="mt-1 text-[11px] text-trail-500 dark:text-slate-400">
              Computed from the Copernicus 90 m DEM; may miss small features.
            </p>
          </div>
        )}

        {/* Trail — nearest mapped OSM path + elevation profile (spec 14). */}
        {trek.trail && (
          <div className="mt-4 rounded-lg bg-trail-50 p-3 dark:bg-slate-800">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-trail-800 dark:text-slate-100">Trail</span>
              <span className="text-xs text-trail-600 dark:text-slate-400">
                nearest mapped path
              </span>
            </div>
            <dl className="mt-1 divide-y divide-trail-100 dark:divide-slate-700">
              <Fact label="Trail length" value={`~${trek.trail.lengthKm} km`} />
              <Fact label="Elevation gain" value={`~${trek.trail.gainM} m`} />
            </dl>
            <ElevationProfile trail={trek.trail} />
            <p className="mt-1 text-[11px] text-trail-500 dark:text-slate-400">
              Nearest OpenStreetMap path; elevation profile from the DEM.
            </p>
          </div>
        )}

        {/* Nearby trailhead POIs (spec 15). */}
        {trek.pois && trek.pois.length > 0 && (
          <div className="mt-4 rounded-lg bg-trail-50 p-3 dark:bg-slate-800">
            <span className="text-sm font-medium text-trail-800 dark:text-slate-100">Nearby</span>
            <dl className="mt-1 divide-y divide-trail-100 dark:divide-slate-700">
              {trek.pois.map((p) => (
                <Fact
                  key={p.kind}
                  label={{ parking: "Parking", water: "Water", viewpoint: "Viewpoint" }[p.kind]}
                  value={`~${p.distM < 1000 ? `${p.distM} m` : `${(p.distM / 1000).toFixed(1)} km`}`}
                />
              ))}
            </dl>
            <p className="mt-1 text-[11px] text-trail-500 dark:text-slate-400">
              Nearest mapped facilities (OpenStreetMap).
            </p>
          </div>
        )}

        {/* Weather (optional): the card never waits for it (spec 06). */}
        <Weather lat={trek.lat} lng={trek.lng} elevationM={trek.elevationM ?? undefined} />
      </div>

      <div className="border-t border-trail-100 dark:border-slate-700 p-4">
        {/* Paper carries what the buttons would have done (spec 44 R5). */}
        <div data-testid="print-card" className="hidden print:block mb-3 text-sm">
          <p>Coordinates: {toDms(trek.lat, trek.lng)}</p>
          <p className="break-all">Directions: {googleMapsDirectionsUrl(trek)}</p>
          <p>Printed from Trailward on {printedOn}</p>
        </div>
        <div className="flex gap-2" data-print="hide">
          <a
            href={googleMapsDirectionsUrl(trek)}
            target="_blank"
            rel="noreferrer"
            className="flex-1 rounded-lg bg-trail-600 py-2 text-center text-sm font-medium text-white hover:bg-trail-700"
          >
            Directions
          </a>
          <button
            type="button"
            onClick={downloadGpx}
            className="rounded-lg border border-trail-200 px-3 py-2 text-sm font-medium text-trail-700 hover:bg-trail-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            GPX
          </button>
        </div>
        {trek.sources.length > 0 && (
          <div className="mt-3 text-xs text-trail-600 dark:text-slate-400">
            Sources:{" "}
            {trek.sources.map((url, i) => (
              <span key={url}>
                {i > 0 && ", "}
                <a
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  className="underline hover:text-trail-800 dark:hover:text-slate-200"
                >
                  {hostnameOf(url)}
                </a>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
