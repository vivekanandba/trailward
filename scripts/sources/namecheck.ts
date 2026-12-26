/**
 * Is a suggested name on record for this summit? (spec 47). Looks the name up
 * in free, no-key sources around the pin and gives one of five answers. A
 * source that fails to answer is never read as one that has nothing.
 *
 * `assessName` is the pure decision; `checkName` gathers the records for it.
 */
import { distanceFrom } from "../../src/lib/distance";
import { isComparable, sameName, splitNames } from "../lib/nameMatch";
import { geonamesSummitsAll } from "./geonames";
import { fetchJson } from "./http";
import { fetchOverpass } from "./overpass";

/** Records are looked for this far out; only nearer ones can count. */
export const SEARCH_RADIUS_M = 1000;
/** A record this near can be the pin's summit: the distance under which the
 *  detector itself treats a named summit as the same hill (spec 27). */
export const SAME_SUMMIT_M = 400;
/** Beyond this, the record must also give a height that agrees. */
export const CLOSE_M = 200;
/** A different name no more than this much farther out than the match is on the
 *  same summit as far as anyone can tell from coordinates. */
const COORDINATE_SLACK_M = 50;
/** An open map can be edited by the person making the suggestion, so an entry
 *  counts once it has stood unchanged, in public view, for this long. */
export const SETTLED_DAYS = 30;

export type Origin = "OpenStreetMap" | "Wikidata" | "GeoNames";

/** One place record from a source. */
export interface PlaceRecord {
  origin: Origin;
  url: string;
  names: string[];
  lat?: number;
  lng?: number;
  elevationM?: number;
  /** Only a summit or a fort can be a hill's name; only a summit can dispute one. */
  kind: "summit" | "fort" | "other";
  /** When the record last changed (ISO), for sources anyone can edit. */
  changedOn?: string;
}

export interface Pin {
  lat: number;
  lng: number;
  elevationM?: number;
}

export interface Evidence {
  source: Origin;
  url: string;
  /** The name as the source spells it. */
  name: string;
  distanceM: number;
  checkedOn: string;
}

export interface OtherName {
  source: Origin;
  url: string;
  name: string;
  distanceM: number;
}

export type Verdict =
  | { status: "corroborated"; evidence: Evidence[] }
  | { status: "contradicted"; others: OtherName[]; matches: OtherName[] }
  | { status: "too_new"; matches: OtherName[] }
  | { status: "not_found"; nearMisses: { url: string; source: Origin; why: string }[] }
  | { status: "could_not_check"; unreachable: string[] };

const metres = (a: Pin, b: { lat: number; lng: number }): number =>
  Math.round(distanceFrom({ id: "pin", name: "", ...a }, b) * 1000);

/** Do two heights allow one summit? Undefined when either is unknown. */
function heightsAgree(a?: number, b?: number): boolean | undefined {
  if (a === undefined || b === undefined) return undefined;
  return Math.abs(a - b) <= Math.max(100, 0.03 * Math.max(a, b));
}

/** Why this record can't be about the pin's summit, or undefined when it can. */
function misfit(r: PlaceRecord, pin: Pin, neighbours: Pin[]): string | undefined {
  if (r.lat === undefined || r.lng === undefined) return "it has no position";
  const at = { lat: r.lat, lng: r.lng };
  const d = metres(pin, at);
  if (d > SAME_SUMMIT_M) return `it is ${(d / 1000).toFixed(1)} km away`;
  const agree = heightsAgree(pin.elevationM, r.elevationM);
  if (agree === false) return `its height is ${r.elevationM} m, the pin's is ${pin.elevationM} m`;
  if (d > CLOSE_M && agree === undefined) return `it is ${d} m away and gives no height`;
  if (neighbours.some((n) => metres(n, at) < d)) return "it is nearer to another summit on the map";
  return undefined;
}

/** Pure: weigh the records around a pin against a suggested name. */
export function assessName(
  name: string,
  pin: Pin,
  records: PlaceRecord[],
  now: Date,
  neighbours: Pin[] = [],
): Exclude<Verdict, { status: "could_not_check" }> {
  const seen = new Map(records.map((r) => [r.url, r]));
  const matches: OtherName[] = [];
  const settled: OtherName[] = [];
  const others: OtherName[] = [];
  const nearMisses: { url: string; source: Origin; why: string }[] = [];
  const settledBefore = now.getTime() - SETTLED_DAYS * 86_400_000;

  for (const r of seen.values()) {
    const hit = r.names.find((n) => sameName(name, n));
    const why = misfit(r, pin, neighbours);
    const said = (n: string): OtherName => ({
      source: r.origin,
      url: r.url,
      name: n,
      distanceM: metres(pin, { lat: r.lat!, lng: r.lng! }),
    });
    if (hit !== undefined) {
      if (r.kind === "other")
        nearMisses.push({ url: r.url, source: r.origin, why: "it is not a hill or a fort" });
      else if (why) nearMisses.push({ url: r.url, source: r.origin, why });
      else {
        matches.push(said(hit));
        // A date that can't be read is not proof the entry has settled.
        if (r.origin === "GeoNames" || Date.parse(r.changedOn ?? "") <= settledBefore) {
          settled.push(said(hit));
        }
      }
    } else if (r.kind === "summit" && !why) {
      const other = r.names.find(isComparable);
      if (other !== undefined) others.push(said(other));
    }
  }

  const reach =
    matches.length > 0
      ? Math.min(...matches.map((m) => m.distanceM)) + COORDINATE_SLACK_M
      : CLOSE_M;
  const disputing = others.filter((o) => o.distanceM <= reach);
  if (disputing.length > 0) {
    return { status: "contradicted", others: disputing, matches };
  }
  if (settled.length > 0) {
    const checkedOn = now.toISOString().slice(0, 10);
    return { status: "corroborated", evidence: settled.map((m) => ({ ...m, checkedOn })) };
  }
  if (matches.length > 0) return { status: "too_new", matches };
  return { status: "not_found", nearMisses };
}

/** Records an issue links to, as ids only: a link is never fetched as given. */
export interface LinkedIds {
  osm: { type: "node" | "way" | "relation"; id: string }[];
  items: string[];
  articles: { lang: string; title: string }[];
}

const MAX_LINKS = 3;

/** Pure: the allow-listed records named by links in untrusted text. */
export function linkedIds(text: string): LinkedIds {
  const take = (re: RegExp): RegExpMatchArray[] => [...text.matchAll(re)].slice(0, MAX_LINKS);
  const articles: LinkedIds["articles"] = [];
  for (const m of take(
    /https?:\/\/([a-z]{2,3})(?:\.m)?\.wikipedia\.org\/wiki\/([^\s?#<>"'|)\]]+)/g,
  )) {
    try {
      const title = decodeURIComponent(m[2]).replace(/_/g, " ");
      if (title.length <= 120 && !/[|\p{C}]/u.test(title)) articles.push({ lang: m[1], title });
    } catch {
      // Not a real address: nothing to look up.
    }
  }
  return {
    osm: take(/https?:\/\/(?:www\.)?openstreetmap\.org\/(node|way|relation)\/(\d{1,12})\b/g).map(
      (m) => ({ type: m[1] as "node" | "way" | "relation", id: m[2] }),
    ),
    items: take(/https?:\/\/(?:www\.|m\.)?wikidata\.org\/(?:wiki|entity)\/(Q\d{1,10})\b/g).map(
      (m) => m[1],
    ),
    articles,
  };
}

export const NO_LINKS: LinkedIds = { osm: [], items: [], articles: [] };

// A name in any language, but not `name:etymology` and the like.
const OSM_NAME_KEY =
  /^(?:name|alt_name|old_name|official_name|local_name|loc_name|int_name|full_name)(?::[a-z]{2,3}(?:-[A-Za-z]+)?)?$/;

export function overpassQuery(pin: Pin, links: LinkedIds): string {
  const at = `around:${SEARCH_RADIUS_M},${pin.lat},${pin.lng}`;
  const tags = ["natural", "historic", "place"].map((t) => `nwr(${at})[name][${t}];`).join("");
  const linked = links.osm.map((l) => `${l.type}(${l.id});`).join("");
  return `[out:json][timeout:50];(${tags}${linked});out center meta;`;
}

function osmKind(tags: Record<string, string>): PlaceRecord["kind"] {
  if (/^(peak|hill|volcano)$/.test(tags.natural ?? "")) return "summit";
  if (/^(fort|castle|fortress)$/.test(tags.historic ?? "")) return "fort";
  if (tags.historic === "ruins" && /^(fort|castle|fortress)$/.test(tags.ruins ?? "")) return "fort";
  return "other";
}

/** Pure: Overpass JSON → records. Throws on anything that isn't an answer. */
export function parseOsm(json: unknown): PlaceRecord[] {
  const elements = (json as { elements?: unknown } | null)?.elements;
  if (!Array.isArray(elements)) throw new Error("Overpass gave no element list");
  return (
    elements as {
      type: string;
      id: number;
      lat?: number;
      lon?: number;
      center?: { lat: number; lon: number };
      timestamp?: string;
      tags?: Record<string, string>;
    }[]
  ).map((e) => {
    const tags = e.tags ?? {};
    const ele = /^\s*(\d{1,4}(?:\.\d+)?)\s*m?\s*$/.exec(tags.ele ?? "");
    return {
      origin: "OpenStreetMap" as const,
      url: `https://www.openstreetmap.org/${e.type}/${e.id}`,
      names: Object.entries(tags)
        .filter(([k]) => OSM_NAME_KEY.test(k))
        .flatMap(([, v]) => splitNames(v)),
      lat: e.lat ?? e.center?.lat,
      lng: e.lon ?? e.center?.lon,
      ...(ele && Number(ele[1]) > 0 ? { elevationM: Number(ele[1]) } : {}),
      kind: osmKind(tags),
      changedOn: e.timestamp,
    };
  });
}

// Wikidata classes that are hills or forts, from the subclass trees of
// mountain, hill, summit, fortress, fort and hillfort (read 2026-12-24). Listed
// rather than queried: those trees also hold compost heaps and coal tips.
const SUMMIT_CLASSES = new Set(
  (
    "Q8502 Q54050 Q207326 Q8072 Q169358 Q212057 Q1197120 Q534282 Q2459045 Q3294251 Q3116906 " +
    "Q3380864 Q3538399 Q27963400 Q28792430 Q14545690 Q3618634 Q55182635 Q62088999 Q1139493 " +
    "Q623319 Q131860194 Q12059057 Q233165 Q1258187 Q1740763 Q36648794 Q65255159 Q65256324 Q185552"
  ).split(" "),
);
const FORT_CLASSES = new Set("Q57831 Q1785071 Q744099".split(" "));
const METRE = "Q11573";
const FOOT = "Q3710";

interface Claim {
  rank?: string;
  mainsnak?: { datavalue?: { value?: unknown } };
}
interface Entity {
  id: string;
  missing?: unknown;
  modified?: string;
  labels?: Record<string, { value: string }>;
  aliases?: Record<string, { value: string }[]>;
  sitelinks?: Record<string, { title: string }>;
  claims?: Record<string, Claim[]>;
}

/** A Wikipedia article near the pin, by the Wikidata item it belongs to. */
export interface Article {
  item: string;
  lat?: number;
  lng?: number;
  changedOn?: string;
}

function answer<T>(json: unknown, who: string): T {
  const j = json as { error?: { code?: string }; continue?: unknown } | null;
  if (!j || typeof j !== "object") throw new Error(`${who} gave no answer`);
  if (j.error) throw new Error(`${who} refused: ${j.error.code ?? "error"}`);
  if (j.continue) throw new Error(`${who} gave only part of the answer`);
  return j as T;
}

/** Pure: Wikipedia geosearch JSON → articles that have a Wikidata item. */
export function parseArticles(json: unknown): Article[] {
  const j = answer<{
    batchcomplete?: unknown;
    query?: {
      pages?: {
        coordinates?: { lat: number; lon: number }[];
        pageprops?: { wikibase_item?: string };
        revisions?: { timestamp?: string }[];
      }[];
    };
  }>(json, "Wikipedia");
  if (j.batchcomplete === undefined) throw new Error("Wikipedia gave no complete answer");
  return (j.query?.pages ?? []).flatMap((p) =>
    p.pageprops?.wikibase_item
      ? [
          {
            item: p.pageprops.wikibase_item,
            lat: p.coordinates?.[0]?.lat,
            lng: p.coordinates?.[0]?.lon,
            changedOn: p.revisions?.[0]?.timestamp,
          },
        ]
      : [],
  );
}

/** Pure: Wikidata geosearch JSON → item ids. */
export function parseItemIds(json: unknown): string[] {
  const list = answer<{ query?: { geosearch?: { title: string }[] } }>(json, "Wikidata").query
    ?.geosearch;
  if (!Array.isArray(list)) throw new Error("Wikidata gave no result list");
  return list.map((r) => r.title).filter((t) => /^Q\d+$/.test(t));
}

/**
 * Pure: Wikidata entities → records. Wikipedia titles come in as names of their
 * item: the two are linked and copied from one another, so together they are
 * one origin, never two that agree.
 */
export function parseEntities(json: unknown, articles: Article[]): PlaceRecord[] {
  const { entities } = answer<{ entities?: Record<string, Entity> }>(json, "Wikidata");
  if (!entities) throw new Error("Wikidata gave no entities");
  return Object.values(entities)
    .filter((e) => e.missing === undefined)
    .map((e) => {
      const values = (p: string): unknown[] =>
        (e.claims?.[p] ?? [])
          .filter((c) => c.rank !== "deprecated")
          .map((c) => c.mainsnak?.datavalue?.value)
          .filter((v) => v !== undefined);
      const types = values("P31").map((v) => (v as { id?: string }).id ?? "");
      const own = values("P625")[0] as { latitude: number; longitude: number } | undefined;
      const article = own ? undefined : articles.find((a) => a.item === e.id);
      const height = values("P2044")[0] as { amount?: string; unit?: string } | undefined;
      const unit = height?.unit?.split("/").pop();
      const amount = Number(height?.amount);
      const elevationM =
        unit === METRE ? amount : unit === FOOT ? Math.round(amount * 0.3048) : undefined;
      // An article's position is only as settled as the article.
      const changedOn = [e.modified, article?.changedOn].filter(Boolean).sort().pop();
      return {
        origin: "Wikidata" as const,
        url: `https://www.wikidata.org/wiki/${e.id}`,
        names: [
          ...Object.values(e.labels ?? {}).map((l) => l.value),
          ...Object.values(e.aliases ?? {}).flatMap((a) => a.map((x) => x.value)),
          ...Object.values(e.sitelinks ?? {})
            .map((s) => s.title)
            .filter((t) => !t.includes(":"))
            .map((t) => t.replace(/\s*[(,].*$/, "")),
        ].flatMap(splitNames),
        lat: own?.latitude ?? article?.lat,
        lng: own?.longitude ?? article?.lng,
        ...(elevationM !== undefined && elevationM > 0 ? { elevationM } : {}),
        kind: types.some((t) => SUMMIT_CLASSES.has(t))
          ? ("summit" as const)
          : types.some((t) => FORT_CLASSES.has(t))
            ? ("fort" as const)
            : ("other" as const),
        changedOn,
      };
    });
}

export interface NameCheckIO {
  fetchJson: (url: string) => Promise<unknown>;
  overpass: (query: string) => Promise<unknown>;
  geonames: typeof geonamesSummitsAll;
}

/**
 * Wikidata says "too busy" with HTTP 200, so the retries in http.ts never see it.
 * Ask twice more; an answer that is still "too busy" is returned as it came.
 */
export async function askAgainWhileBusy(
  get: () => Promise<unknown>,
  pauseMs = 5_000,
): Promise<unknown> {
  let json = await get();
  for (let again = 0; again < 2; again++) {
    const code = (json as { error?: { code?: string } } | null)?.error?.code ?? "";
    if (!code.includes("too-busy")) break;
    await new Promise((r) => setTimeout(r, pauseMs));
    json = await get();
  }
  return json;
}

const liveIO: NameCheckIO = {
  fetchJson: (url) => askAgainWhileBusy(() => fetchJson(url)),
  // A lookup this small answers in seconds or not at all.
  overpass: (query) =>
    fetchOverpass(query, (url, opts) => fetchJson(url, { ...opts, timeoutMs: 60_000, retries: 1 })),
  geonames: geonamesSummitsAll,
};

const api = (host: string, params: Record<string, string>): string =>
  `https://${host}/w/api.php?${new URLSearchParams({ ...params, format: "json", formatversion: "2" })}`;

const ENTITY = { action: "wbgetentities", props: "info|labels|aliases|claims|sitelinks" };

async function wikidataRecords(
  pin: Pin,
  links: LinkedIds,
  io: NameCheckIO,
): Promise<PlaceRecord[]> {
  const at = `${pin.lat}|${pin.lng}`;
  const radius = String(SEARCH_RADIUS_M);
  const near = parseItemIds(
    await io.fetchJson(
      api("www.wikidata.org", {
        action: "query",
        list: "geosearch",
        gscoord: at,
        gsradius: radius,
        gslimit: "50",
        gsnamespace: "0",
      }),
    ),
  );
  const articles = parseArticles(
    await io.fetchJson(
      api("en.wikipedia.org", {
        action: "query",
        generator: "geosearch",
        ggscoord: at,
        ggsradius: radius,
        ggslimit: "50",
        prop: "coordinates|pageprops|revisions",
        ppprop: "wikibase_item",
        rvprop: "timestamp",
        colimit: "max",
      }),
    ),
  );
  const ids = [...new Set([...near, ...articles.map((a) => a.item)])];
  const out: PlaceRecord[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const url = api("www.wikidata.org", { ...ENTITY, ids: ids.slice(i, i + 50).join("|") });
    out.push(...parseEntities(await io.fetchJson(url), articles));
  }
  // Linked records one at a time: an id nobody has is an error for its whole
  // batch, and a bad link must not hide what the search found.
  for (const id of links.items) {
    const json = await io.fetchJson(api("www.wikidata.org", { ...ENTITY, ids: id }));
    if ((json as { error?: { code?: string } } | null)?.error?.code === "no-such-entity") continue;
    out.push(...parseEntities(json, articles));
  }
  for (const { lang, title } of links.articles) {
    const json = await io.fetchJson(
      api("www.wikidata.org", { ...ENTITY, sites: `${lang}wiki`, titles: title }),
    );
    // A language code that is no Wikipedia names nothing to look up.
    if (
      /^(badvalue|param-missing)/.test((json as { error?: { code?: string } })?.error?.code ?? "")
    )
      continue;
    out.push(...parseEntities(json, articles));
  }
  return out;
}

function geonamesRecords(pin: Pin, io: NameCheckIO): PlaceRecord[] {
  const all = io.geonames();
  // The reader gives [] for a missing snapshot; GeoNames is never empty.
  if (all.length === 0) throw new Error("the GeoNames snapshot is missing");
  return all
    .filter((s) => metres(pin, s) <= SEARCH_RADIUS_M)
    .map((s) => ({
      origin: "GeoNames" as const,
      url: `https://www.geonames.org/${s.id.replace(/^gn-/, "")}`,
      names: [s.name, ...(s.altNames ?? [])],
      lat: s.lat,
      lng: s.lng,
      elevationM: s.elevationM,
      kind: "summit" as const,
    }));
}

/** Look a name up around a pin. Never throws for a source that is down. */
export async function checkName(
  name: string,
  pin: Pin,
  opts: { links?: LinkedIds; neighbours?: Pin[]; now?: Date; io?: NameCheckIO } = {},
): Promise<Verdict> {
  const { links = NO_LINKS, neighbours = [], now = new Date(), io = liveIO } = opts;
  const records: PlaceRecord[] = [];
  const unreachable: string[] = [];
  const ask = async (who: string, get: () => PlaceRecord[] | Promise<PlaceRecord[]>) => {
    try {
      records.push(...(await get()));
    } catch (err) {
      console.log(`    ${who}: could not check — ${(err as Error).message}`);
      unreachable.push(who);
    }
  };
  await ask("GeoNames", () => geonamesRecords(pin, io));
  await ask("OpenStreetMap", async () => parseOsm(await io.overpass(overpassQuery(pin, links))));
  await ask("Wikidata and Wikipedia", () => wikidataRecords(pin, links, io));

  const verdict = assessName(name, pin, records, now, neighbours);
  // A silent source might hold the name, or a different one for this summit, so
  // neither "found" nor "not found" is safe yet. A dispute already is one.
  if (unreachable.length > 0 && verdict.status !== "contradicted") {
    return { status: "could_not_check", unreachable };
  }
  return verdict;
}
