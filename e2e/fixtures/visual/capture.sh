#!/usr/bin/env bash
# Re-captures the records the screenshots render (spec 42 §C) from one commit:
#
#   e2e/fixtures/visual/capture.sh <commit> [--weather]
#
# Run it by hand, only when the shape of a record changes. A data refresh must
# never run it: the point of these files is that they do not follow the data.
# --weather also asks Open-Meteo again (one request); commit clock and forecast
# together. New fixtures need new baselines ("Update visual baselines").
set -euo pipefail
# Started from a hook, git would read the hook's repository instead of this one.
for var in $(git rev-parse --local-env-vars); do unset "$var"; done
cd "$(git rev-parse --show-toplevel)"
out=e2e/fixtures/visual
sha=$(git rev-parse --verify "${1:?usage: capture.sh <commit> [--weather]}^{commit}")

# The cells the default 100 km around Bengaluru touches, verbatim.
for key in 12_76 12_77 12_78 13_76 13_77 13_78; do
  git show "$sha:public/data/cells/$key.json" >"$out/cells/$key.json"
done
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git show "$sha:public/data/search-index.json" >"$tmp/search.json"
git show "$sha:src/data/climate.json" >"$tmp/climate.json"
if [ "${2:-}" = --weather ]; then
  curl -sSf -m 30 -o "$tmp/weather.json" \
    'https://api.open-meteo.com/v1/forecast?latitude=13.5021&longitude=77.6911&current=temperature_2m%2Cweather_code&daily=weather_code%2Ctemperature_2m_max%2Ctemperature_2m_min&forecast_days=3&timezone=auto'
  mv "$tmp/weather.json" "$out/weather.json"
fi

SHA=$sha DATE=$(git show -s --format=%cs "$sha") TMP=$tmp OUT=$out node -e '
const { readFileSync, readdirSync, writeFileSync } = require("node:fs");
const { SHA, DATE, TMP, OUT } = process.env;
const read = (p) => JSON.parse(readFileSync(p, "utf8"));
const write = (name, value) => writeFileSync(`${OUT}/${name}`, JSON.stringify(value));
const keys = readdirSync(`${OUT}/cells`).filter((f) => /^\d/.test(f)).sort();
const cells = Object.fromEntries(keys.map((f) => [f.replace(".json", ""), read(`${OUT}/cells/${f}`)]));
write("cells/index.json", {
  cells: Object.fromEntries(Object.entries(cells).map(([k, treks]) => [k, treks.length])),
});
// The palette searches all of India: every entry that can match "kumara",
// accents folded as the app folds them, plus the summits of these cells.
const local = new Set(Object.values(cells).flat().map((t) => t.id));
const fold = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
write("search-index.json", read(`${TMP}/search.json`).filter(
  (e) => local.has(e.id) || [e.name, ...(e.alt ?? [])].some((n) => fold(n).includes("kumara")),
));
// Rainfall cells are 0.25 degrees, keyed "floor(lat/0.25):floor(lng/0.25)".
write("climate.json", Object.fromEntries(Object.entries(read(`${TMP}/climate.json`)).filter(([k]) => {
  const [y, x] = k.split(":").map((n) => Math.floor(Number(n) / 4));
  return `${y}_${x}` in cells;
})));
writeFileSync(`${OUT}/captured.json`, JSON.stringify({ dataCommit: SHA, dataDate: DATE }, null, 2) + "\n");
'
