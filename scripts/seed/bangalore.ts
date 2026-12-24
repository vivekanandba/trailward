/**
 * Curated Bangalore seed (spec 02): the hand-verified source of truth the
 * pipeline enriches. These are the MANUAL records — highest merge precedence —
 * carrying canonical names, coordinates, difficulty/type, and source URLs. The
 * pipeline fills gaps (elevation fallback, road distance, Commons images) from
 * free APIs but never invents or overrides these curated fields.
 */
import type { Origin, Trek } from "../../src/lib/trek";
import { DEFAULT_ORIGIN } from "../../src/lib/trek";

export const BANGALORE_ORIGIN: Origin = DEFAULT_ORIGIN;

export const BANGALORE_SEED: Trek[] = [
  {
    id: "skandagiri",
    name: "Skandagiri",
    lat: 13.4172558,
    lng: 77.6826686,
    trailhead: {
      lat: 13.4240763,
      lng: 77.6916755,
      source: "https://www.openstreetmap.org/node/791370160",
    },
    cityId: "bangalore",
    tier: "curated",
    elevationM: 1450,
    difficulty: "Moderate",
    type: ["Hill", "Fort"],
    bestSeason: "Oct–Feb",
    nightTrek: true,
    highlights:
      "Famous pre-dawn trek to catch a sunrise above the clouds, with ruins of a hill fort near the summit.",
    nearestTown: "Chikkaballapur",
    sources: [
      "https://en.wikipedia.org/wiki/Skandagiri",
      "https://www.openstreetmap.org/node/447878377",
    ],
    verified: true,
  },
  {
    id: "nandi-hills",
    name: "Nandi Hills",
    lat: 13.3700061,
    lng: 77.6847849,
    trailhead: {
      lat: 13.3706774,
      lng: 77.6795373,
      source: "https://www.openstreetmap.org/way/396673910",
    },
    cityId: "bangalore",
    tier: "curated",
    elevationM: 1478,
    difficulty: "Easy",
    type: ["Hill", "Fort"],
    bestSeason: "Sep–Feb",
    entryFee: "₹30 / head",
    highlights:
      "Popular hill station with Tipu's fort, viewpoints and a motorable road; the trek up Nandi steps is a local favourite.",
    nearestTown: "Chikkaballapur",
    historicalNote: {
      text: "Famous fortified hill, 4,851 feet high, in the west of Kolar District, Mysore, It is the highest point in the east of the State and lies at the termination of a range of hills running north to Penukonda and the Bellary District of Madras.",
      source: "Imperial Gazetteer of India",
      year: 1908,
      url: "https://archive.org/search?query=Imperial%20Gazetteer%20of%20India",
    },
    sources: [
      "https://en.wikipedia.org/wiki/Nandi_Hills,_India",
      "https://www.openstreetmap.org/node/331759793",
    ],
    verified: true,
  },
  {
    id: "savandurga",
    name: "Savandurga",
    lat: 12.9194187,
    lng: 77.2920889,
    trailhead: {
      lat: 12.9158625,
      lng: 77.2983804,
      source: "https://www.openstreetmap.org/node/10763170457",
    },
    cityId: "bangalore",
    tier: "curated",
    elevationM: 1226,
    difficulty: "Hard",
    type: ["Monolith", "Hill"],
    bestSeason: "Oct–Feb",
    highlights:
      "One of the largest monolith hills in Asia; a steep, exposed granite climb with a temple at the base.",
    nearestTown: "Magadi",
    historicalNote: {
      text: "A conspicuous fortified hill, 4,024 feet high, in the west of Bangalore District, Mysore, It is an enormous bare dome-shaped mass of. granite, the summit consisting of two peaks separated by a chasm, each well supplied with water. It was first fortified in 1543 by an officer of the Vijayanagar kings.",
      source: "Imperial Gazetteer of India",
      year: 1908,
      url: "https://archive.org/search?query=Imperial%20Gazetteer%20of%20India",
    },
    sources: [
      "https://en.wikipedia.org/wiki/Savandurga",
      "https://www.openstreetmap.org/node/10763170459",
    ],
    verified: true,
  },
  {
    id: "makalidurga",
    name: "Makalidurga",
    lat: 13.4328652,
    lng: 77.5014981,
    trailhead: {
      lat: 13.4252764,
      lng: 77.5069476,
      source: "https://www.openstreetmap.org/way/891131284",
    },
    cityId: "bangalore",
    tier: "curated",
    elevationM: 1117,
    difficulty: "Moderate",
    type: ["Hill", "Fort"],
    bestSeason: "Oct–Feb",
    highlights:
      "Hill-fort trek reached by walking along a railway track, with a Nandi temple at the summit.",
    nearestTown: "Doddaballapur",
    sources: [
      "https://en.wikipedia.org/wiki/Makalidurga",
      "https://www.openstreetmap.org/node/3988127393",
    ],
    verified: true,
  },
  {
    id: "anthargange",
    name: "Anthargange",
    lat: 13.1493543,
    lng: 78.0978427,
    trailhead: {
      lat: 13.1413049,
      lng: 78.1049569,
      source: "https://www.openstreetmap.org/way/1246225854",
    },
    summitUnknown: true,
    cityId: "bangalore",
    tier: "curated",
    elevationM: 1226,
    difficulty: "Moderate",
    type: ["Cave", "Hill"],
    bestSeason: "Oct–Feb",
    nightTrek: true,
    highlights:
      "Volcanic rock terrain with boulder caves to scramble through; popular for cave exploration and night camping.",
    nearestTown: "Kolar",
    sources: [
      "https://en.wikipedia.org/wiki/Antaragange",
      "https://www.openstreetmap.org/node/676520030",
      "https://ecoheritage.cpreec.org/?p=6772",
    ],
    verified: true,
  },
  {
    id: "ramadevarabetta",
    name: "Ramadevarabetta",
    lat: 12.7531073,
    lng: 77.303161,
    cityId: "bangalore",
    tier: "curated",
    elevationM: 915,
    difficulty: "Easy",
    type: ["Monolith", "Hill"],
    bestSeason: "Oct–Feb",
    highlights:
      "Rocky hill in a vulture sanctuary near Ramanagara, with a Rama temple and the granite outcrops made famous by the film Sholay.",
    nearestTown: "Ramanagara",
    sources: [
      "https://en.wikipedia.org/wiki/Ramadevarabetta_Vulture_Sanctuary",
      "https://www.openstreetmap.org/node/8994102639",
    ],
    verified: true,
  },
  {
    id: "kunti-betta",
    name: "Kunti Betta",
    lat: 12.5082433,
    lng: 76.6982646,
    cityId: "bangalore",
    tier: "curated",
    elevationM: 882,
    difficulty: "Moderate",
    type: ["Hill"],
    bestSeason: "Oct–Feb",
    nightTrek: true,
    highlights:
      "Twin rocky hillocks near Pandavapura with a lake at the base; a popular night-trek-and-camp outing.",
    nearestTown: "Pandavapura",
    sources: [
      "https://en.wikipedia.org/wiki/Kunti_Betta",
      "https://www.openstreetmap.org/node/4144562019",
    ],
    verified: true,
  },
  {
    id: "channarayana-durga",
    name: "Channarayana Durga",
    lat: 13.5977419,
    lng: 77.2086651,
    trailhead: {
      lat: 13.5909182,
      lng: 77.2091004,
      source: "https://www.openstreetmap.org/node/12096469490",
    },
    cityId: "bangalore",
    tier: "curated",
    elevationM: 1100,
    difficulty: "Hard",
    type: ["Fort", "Hill"],
    bestSeason: "Oct–Feb",
    highlights:
      "Ruined hill fort with seven gates and steep rock-cut steps; a quieter, more rugged trek near Tumakuru.",
    nearestTown: "Madhugiri",
    sources: [
      "https://en.wikipedia.org/wiki/Channarayana_Durga",
      "https://www.openstreetmap.org/node/3156734709",
    ],
    verified: true,
  },
  {
    id: "devarayanadurga",
    name: "Devarayanadurga",
    lat: 13.3740537,
    lng: 77.2143445,
    cityId: "bangalore",
    tier: "curated",
    elevationM: 1195,
    difficulty: "Easy",
    type: ["Hill", "Pilgrimage"],
    bestSeason: "Sep–Feb",
    highlights:
      "Forested hill near Tumakuru with the Yoga Narasimha and Bhoga Narasimha temples and the Namada Chilume spring.",
    nearestTown: "Tumakuru",
    sources: [
      "https://en.wikipedia.org/wiki/Devarayanadurga",
      "https://www.openstreetmap.org/node/1134502251",
    ],
    verified: true,
  },
  {
    id: "madhugiri",
    name: "Madhugiri Betta",
    lat: 13.6514834,
    lng: 77.1996542,
    cityId: "bangalore",
    tier: "curated",
    elevationM: 1199,
    difficulty: "Hard",
    type: ["Monolith", "Fort"],
    bestSeason: "Oct–Feb",
    highlights:
      "Among the largest monoliths in Asia; a steep climb with fort walls and railings on the exposed upper rock face.",
    nearestTown: "Madhugiri",
    sources: [
      "https://en.wikipedia.org/wiki/Madhugiri",
      "https://www.openstreetmap.org/node/1132561849",
    ],
    verified: true,
  },
  {
    id: "shivagange",
    name: "Shivagange",
    lat: 13.1695215,
    lng: 77.2227882,
    cityId: "bangalore",
    tier: "curated",
    elevationM: 1380,
    difficulty: "Moderate",
    type: ["Hill", "Pilgrimage"],
    bestSeason: "Oct–Feb",
    highlights:
      "Cone-shaped sacred hill with temples, a Nandi statue and the Olakal Teertha crevice along the climb.",
    nearestTown: "Dabaspete",
    sources: [
      "https://en.wikipedia.org/wiki/Shivagange",
      "https://www.openstreetmap.org/node/11593407710",
    ],
    verified: true,
  },
  {
    id: "kabbaladurga",
    name: "Kabbaladurga",
    lat: 12.4980389,
    lng: 77.2949846,
    cityId: "bangalore",
    tier: "curated",
    elevationM: 1110,
    difficulty: "Hard",
    type: ["Hill", "Fort"],
    bestSeason: "Oct–Feb",
    nightTrek: true,
    highlights:
      "Steep rocky climb near Kanakapura with fort remnants; a well-known night-trek destination.",
    nearestTown: "Kanakapura",
    sources: [
      "https://en.wikipedia.org/wiki/Kabbaldurga",
      "https://www.openstreetmap.org/node/818937898",
    ],
    verified: true,
  },
  {
    id: "bilikal-rangaswamy-betta",
    name: "Bilikal Rangaswamy Betta",
    lat: 12.5549312,
    lng: 77.5118382,
    cityId: "bangalore",
    tier: "curated",
    elevationM: 1191,
    difficulty: "Moderate",
    type: ["Hill", "Pilgrimage"],
    bestSeason: "Oct–Feb",
    highlights:
      "Forested ridge near Kanakapura with a cave temple and a large white rock that gives the hill its name.",
    nearestTown: "Kanakapura",
    sources: [
      "https://en.wikipedia.org/wiki/Bilikal_Rangaswamy_Betta",
      "https://www.openstreetmap.org/node/819008637",
    ],
    verified: true,
  },
  {
    id: "hutridurga",
    name: "Hutridurga",
    lat: 12.9627384,
    lng: 77.1236799,
    cityId: "bangalore",
    tier: "curated",
    elevationM: 1158,
    difficulty: "Moderate",
    type: ["Fort", "Hill"],
    bestSeason: "Oct–Feb",
    highlights:
      "One of the nine 'durga' hill forts around Magadi, with layered stone gateways and a Shiva temple on top.",
    nearestTown: "Kunigal",
    sources: [
      "https://en.wikipedia.org/wiki/Hutridurga",
      "https://www.openstreetmap.org/node/13371780299",
    ],
    verified: true,
  },
  {
    id: "avalabetta",
    name: "Avalabetta",
    lat: 13.5775305,
    lng: 77.672685,
    cityId: "bangalore",
    tier: "curated",
    elevationM: 1219,
    difficulty: "Easy",
    type: ["Hill"],
    bestSeason: "Sep–Feb",
    highlights:
      "Short climb to a dramatic cliff-edge viewpoint with a small temple and a cantilevered rock ledge.",
    nearestTown: "Chikkaballapur",
    sources: ["https://www.openstreetmap.org/node/3861883400"],
    verified: true,
  },
  {
    id: "huliyurdurga",
    name: "Huliyurdurga",
    lat: 12.82015,
    lng: 77.03599,
    cityId: "bangalore",
    tier: "curated",
    elevationM: 845,
    difficulty: "Hard",
    type: ["Monolith", "Fort"],
    bestSeason: "Oct–Feb",
    highlights:
      "Steep monolithic hill near Kunigal with fort traces; a short but stiff scramble over bare rock.",
    nearestTown: "Kunigal",
    sources: [
      "https://en.wikipedia.org/wiki/Huliyurdurga",
      "https://www.openstreetmap.org/node/3347429146",
    ],
    verified: true,
  },
];

/**
 * Where each curated point was read (spec 48, which holds the full table and
 * the contradictions). `sameAs` names discovery records a person checked to be
 * this same hill though their source places them too far off for the distance
 * rule, or though this hill's own summit is unknown.
 */
export const CURATED_PROVENANCE: Record<
  string,
  { point: string; accessed: string; also: string[]; sameAs?: string[] }
> = {
  skandagiri: {
    point: "https://www.openstreetmap.org/node/447878377",
    accessed: "2026-12-24",
    also: ["wikidata:Q7533903"],
  },
  "nandi-hills": {
    point: "https://www.openstreetmap.org/node/331759793",
    accessed: "2026-12-24",
    also: ["geonames:6640022", "wikidata:Q3518367"],
  },
  savandurga: {
    point: "https://www.openstreetmap.org/node/10763170459",
    accessed: "2026-12-24",
    also: ["geonames:1256970", "wikidata:Q2723663"],
  },
  makalidurga: {
    point: "https://www.openstreetmap.org/node/3988127393",
    accessed: "2026-12-24",
    also: ["wikidata:Q6738639"],
  },
  anthargange: {
    point: "https://www.openstreetmap.org/node/676520030",
    accessed: "2026-12-24",
    also: ["wikidata:Q4770973"],
    sameAs: ["osm-676520030", "wd-Q4770973"],
  },
  ramadevarabetta: {
    point: "https://www.openstreetmap.org/node/8994102639",
    accessed: "2026-12-24",
    also: ["geonames:11252151"],
    sameAs: ["gn-11252151"],
  },
  "kunti-betta": {
    point: "https://www.openstreetmap.org/node/4144562019",
    accessed: "2026-12-24",
    also: ["wikidata:Q133855198"],
  },
  "channarayana-durga": {
    point: "https://www.openstreetmap.org/node/3156734709",
    accessed: "2026-12-24",
    also: ["wikidata:Q13159215"],
  },
  devarayanadurga: {
    point: "https://www.openstreetmap.org/node/1134502251",
    accessed: "2026-12-24",
    also: ["geonames:10851609", "wikidata:Q3883755"],
  },
  madhugiri: {
    point: "https://www.openstreetmap.org/node/1132561849",
    accessed: "2026-12-24",
    also: [],
  },
  shivagange: {
    point: "https://www.openstreetmap.org/node/11593407710",
    accessed: "2026-12-24",
    also: ["geonames:1255954", "wikidata:Q7499268"],
  },
  kabbaladurga: {
    point: "https://www.openstreetmap.org/node/818937898",
    accessed: "2026-12-24",
    also: ["geonames:1268747", "wikidata:Q56275768"],
    sameAs: ["wd-Q11929547"],
  },
  "bilikal-rangaswamy-betta": {
    point: "https://www.openstreetmap.org/node/819008637",
    accessed: "2026-12-24",
    also: ["geonames:11253581", "wikidata:Q4907756"],
  },
  hutridurga: {
    point: "https://www.openstreetmap.org/node/13371780299",
    accessed: "2026-12-24",
    also: ["wikidata:Q5950785"],
  },
  avalabetta: {
    point: "https://www.openstreetmap.org/node/3861883400",
    accessed: "2026-12-24",
    also: ["geonames:10853890"],
  },
  huliyurdurga: {
    point: "https://www.openstreetmap.org/node/3347429146",
    accessed: "2026-12-24",
    also: [],
  },
};

/** The reviewed twins alone, by curated id. */
export const CURATED_SAME_AS: Record<string, string[]> = Object.fromEntries(
  Object.entries(CURATED_PROVENANCE).map(([id, p]) => [id, p.sameAs ?? []]),
);
