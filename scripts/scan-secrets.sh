#!/usr/bin/env bash
# Scan the full history of one ref for secrets (spec 42 §F, CON-SEC-002).
#   scripts/scan-secrets.sh [ref]     default HEAD
#
# gitleaks is pinned by version AND checksum: a release asset can be replaced
# under the same tag. Prints rule, file, line and commit only. This repo's logs
# are public, so the matched text must never reach them, not even redacted, nor a
# file name that is itself a secret.
#
# Nothing committed can quieten it except scripts/secret-exceptions.json, whose
# every use is printed: [{ "fingerprint": "<commit>:<file>:<rule>:<line>:<column>", "reason": "…" }]
#
# Exit: 0 clean, 1 findings, 2 the scan did not happen (never read as clean).
set -uo pipefail

VERSION=8.30.1
SHA256=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb
REF="${1:-HEAD}"
EXCEPTIONS="${SECRET_EXCEPTIONS:-$(dirname "${BASH_SOURCE[0]}")/secret-exceptions.json}"

die() {
  echo "::error::secret scan did not run: $*"
  exit 2
}

shallow="$(git rev-parse --is-shallow-repository)" || die "not a git repository"
[ "$shallow" = false ] || die "shallow clone, so most of the history is missing"
sha="$(git rev-parse --verify --quiet "$REF^{commit}")" || die "cannot read $REF"
commits="$(git rev-list --count "$sha")" || die "cannot count the history of $REF"
# Scan from the git directory, not the checkout: a .gitattributes there can turn a
# file's diff off, and gitleaks reads .gitleaks.toml and .gitleaksignore there.
gitdir="$(cd "$(git rev-parse --git-common-dir)" && pwd -P)" || die "no git directory"

jq -e 'type == "array" and all(.[]; (.fingerprint | type == "string") and
  (.reason | type == "string" and test("\\S")))' "$EXCEPTIONS" > /dev/null ||
  die "every entry of $EXCEPTIONS needs a fingerprint and a reason"

tmp="$(mktemp -d)" || die "no temporary directory"
trap 'rm -rf "$tmp"' EXIT

bin="${GITLEAKS_BIN:-}"
if [ -z "$bin" ]; then
  tarball="gitleaks_${VERSION}_linux_x64.tar.gz"
  curl -fsSL --retry 3 -o "$tmp/$tarball" \
    "https://github.com/gitleaks/gitleaks/releases/download/v${VERSION}/${tarball}" ||
    die "could not download gitleaks $VERSION"
  (cd "$tmp" && sha256sum --check --status <<< "$SHA256  $tarball") ||
    die "gitleaks $VERSION does not match its pinned checksum"
  tar -xzf "$tmp/$tarball" -C "$tmp" gitleaks || die "could not unpack gitleaks"
  bin="$tmp/gitleaks"
fi

# What gitleaks 8.30.1 counts: commits with a changed line in a text file that still
# exists. -m gives a merge a patch, or a secret added while merging is never read.
expected="$(git -C "$gitdir" log -m --diff-filter=d --numstat --format='commit %H' "$sha" |
  awk '$1 == "commit" && NF == 2 { c = $2; next }
    /^[0-9]+\t[0-9]+\t/ && $1 + $2 > 0 && !seen[c]++ { n++ }
    END { print n + 0 }')" || die "cannot list the commits to scan"

printf '[extend]\nuseDefault = true\n' > "$tmp/rules.toml"
mkdir "$tmp/no-ignore-file"
# 3 for findings: gitleaks' own errors exit 1, which is also its default for a leak.
"$bin" git "$gitdir" --log-opts="-m $sha" --config "$tmp/rules.toml" \
  --gitleaks-ignore-path "$tmp/no-ignore-file" --ignore-gitleaks-allow \
  --redact=100 --exit-code 3 --no-banner --no-color --report-format json \
  --report-path "$tmp/report.json" 2> "$tmp/log"
code=$?

[ "$code" = 0 ] || [ "$code" = 3 ] || die "gitleaks exited $code"
found="$(jq length "$tmp/report.json")" || die "gitleaks wrote no readable report"
# When its `git log` fails, gitleaks still exits 0 with "no leaks found", so read
# its log for errors and hold its count to ours. The lines are git's, not a match.
errors="$(grep -c ' ERR ' "$tmp/log")"
[ "$errors" = 0 ] || die "git failed inside gitleaks ($errors errors logged)"
scanned="$(sed -nE 's/^.* INF ([0-9]+) commits scanned\.$/\1/p' "$tmp/log")"
[ -n "$scanned" ] || die "gitleaks did not say how many commits it scanned"
[ "$scanned" -gt 0 ] || die "gitleaks scanned 0 commits"
[ "$scanned" -ge "$expected" ] || die "only $scanned of $expected commits were scanned"
echo "$scanned commits scanned, $expected expected; $commits reachable, the rest change no text"

# Names are printed only if gitleaks finds nothing in them, whole or in parts.
names=withheld
if [ "$found" != 0 ]; then
  jq -r '.[].File | ., gsub("[/.]"; "\n")' "$tmp/report.json" > "$tmp/names" &&
    "$bin" stdin --config "$tmp/rules.toml" --gitleaks-ignore-path "$tmp/no-ignore-file" \
      --ignore-gitleaks-allow --redact=100 --exit-code 3 --no-banner \
      < "$tmp/names" > /dev/null 2>&1 && names=shown
fi

# The column too: gitleaks gives two secrets on one line the same fingerprint.
jq --slurpfile ok "$EXCEPTIONS" --arg names "$names" '
  ($ok[0] | map({ key: .fingerprint, value: .reason }) | from_entries) as $why
  | map(. + { id: "\(.Fingerprint):\(.StartColumn)" }) | unique_by(.id)
  | map((if $names == "shown" then .File else "(file name withheld: a name here may be a secret)" end) as $file
    | { why: $why[.id], where: "\(.RuleID)  \($file):\(.StartLine):\(.StartColumn)  \(.Commit)" })' \
  "$tmp/report.json" > "$tmp/judged.json" || die "could not apply $EXCEPTIONS"
jq -r '.[] | select(.why) | "excused: \(.where)  \(.why)"' "$tmp/judged.json"
left="$(jq 'map(select(.why | not)) | length' "$tmp/judged.json")" || die "could not count findings"

[ "$code" = 0 ] && [ "$found" != 0 ] && die "gitleaks exited 0 with $found findings"
[ "$code" = 3 ] && [ "$found" = 0 ] && die "gitleaks reported findings but listed none"
if [ "$left" = 0 ]; then
  echo "No secrets found."
  exit 0
fi
echo "::error::$left possible secret(s) in the history. Rotate first, then decide about history (CON-SEC-001, CON-PROC-010)."
jq -r '.[] | select(.why | not) | .where' "$tmp/judged.json"
exit 1
