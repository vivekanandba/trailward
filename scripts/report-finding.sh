#!/usr/bin/env bash
# Keep one open issue for something a run FOUND (spec 37), as report-failure.sh
# does for a run that failed. "This run failed" would be wrong here: the weekly
# link check succeeds, and what a person needs is the list of dead links.
#
#   GH_REPO=owner/repo RUN_URL=https://… MESSAGE=… scripts/report-finding.sh "<title>" <result>
#
#   failure → comment MESSAGE on the open issue with this title, or open one
#   success, skipped → report-failure.sh's rules: close it, or change nothing
set -euo pipefail

title="${1:-}"
result="${2:-}"
[ "$result" = "failure" ] || exec bash "$(dirname "$0")/report-failure.sh" "$title" "$result"

[ -n "$title" ] || { echo "report-finding: a title is required" >&2; exit 2; }
[ -n "${MESSAGE:-}" ] || { echo "report-finding: no MESSAGE; nothing to tell anyone" >&2; exit 2; }
: "${GH_REPO:?report-finding: GH_REPO is required}"
body="$MESSAGE"$'\n\n'"Run: ${RUN_URL:-(run URL unknown)}"

# The same match as report-failure.sh, for the reasons given there.
numbers=$(TITLE="$title" gh api --paginate "repos/$GH_REPO/issues?state=open&per_page=100" \
  --jq '.[] | select(.pull_request == null and .title == env.TITLE
    and .user.type == "Bot") | .number')
number=$(printf '%s\n' "$numbers" | sed -n 1p)

if [ -n "$number" ]; then
  gh issue comment "$number" --body "$body"
else
  gh issue create --title "$title" --body "$body"
fi
