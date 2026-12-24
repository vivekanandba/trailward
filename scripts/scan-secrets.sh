#!/usr/bin/env bash
# Scan the full history of one ref for secrets (spec 42 §F, CON-SEC-002).
#   scripts/scan-secrets.sh [ref]     default HEAD
#
# gitleaks is pinned by version AND checksum: a release asset can be replaced
# under the same tag. Prints rule, file, line and commit only. This repo's logs
# are public, so the matched text must never reach them, not even redacted.
#
# Exit: 0 clean, 1 findings, 2 the scan did not happen (never read as clean).
set -uo pipefail

VERSION=8.30.1
SHA256=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb
REF="${1:-HEAD}"

die() {
  echo "::error::secret scan did not run: $*"
  exit 2
}

shallow="$(git rev-parse --is-shallow-repository)" || die "not a git repository"
[ "$shallow" = false ] || die "shallow clone, so most of the history is missing"
commits="$(git rev-list --count "$REF")" || die "cannot read $REF"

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

# 3 for findings: gitleaks' own errors exit 1, which is also its default for a leak.
"$bin" git . --log-opts="$REF" --redact=100 --exit-code 3 --no-banner --no-color \
  --report-format json --report-path "$tmp/report.json" 2> "$tmp/log"
code=$?

[ "$code" = 0 ] || [ "$code" = 3 ] || die "gitleaks exited $code"
found="$(jq length "$tmp/report.json")" || die "gitleaks wrote no readable report"
# A git failure inside gitleaks is logged, not always an exit code.
scanned="$(grep -oE '[0-9]+ commits scanned' "$tmp/log")" || die "gitleaks scanned no commits"
echo "$scanned of $commits reachable from $REF (merges and empty commits have no patch)"

if [ "$code" = 0 ] && [ "$found" = 0 ]; then
  echo "No secrets found."
  exit 0
fi
echo "::error::$found possible secret(s) in the history. Rotate first, then decide about history (CON-SEC-001, CON-PROC-010)."
jq -r '.[] | "\(.RuleID)  \(.File):\(.StartLine)  \(.Commit)"' "$tmp/report.json"
exit 1
