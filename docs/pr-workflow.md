# PR review workflow

Every change lands through a pull request that runs a **reviewer↔dev review
loop** before it merges. Nothing goes straight to `main`.

The loop is deliberately adversarial with itself: the same agent (or person)
plays two roles in turn — a **reviewer** who tries to find problems, and a
**dev** who fixes them — and repeats until the reviewer has nothing left to
say. Then the PR is approved and squash-merged.

## The loop

```
        ┌─────────────────────────────────────────────┐
        │  open PR (kept open for the whole loop)      │
        └───────────────────────┬─────────────────────┘
                                 ▼
        ┌─────────────────────────────────────────────┐
   ┌───▶│  REVIEWER: /code-review high --comment       │
   │    │            → inline comments on the PR        │
   │    └───────────────────────┬─────────────────────┘
   │                findings?    │
   │            ┌── yes ─────────┤── no ──┐
   │            ▼                          ▼
   │  ┌───────────────────────┐   ┌────────────────────┐
   │  │ DEV: fix each finding, │   │ checks green &&    │
   │  │ test, commit, push,    │   │ 0 unresolved?      │
   │  │ resolve threads        │   └─────────┬──────────┘
   │  └──────────┬────────────┘             ▼
   └─────────────┘                 approve → squash-merge
```

Termination: a **clean review** (zero findings) **and** zero unresolved review
threads **and** green CI. Capped at 5 rounds — if it's still not clean, stop
and summarise rather than merge.

## How to run it

With Claude Code, just run the slash command from the feature branch:

```
/ship
```

It orchestrates the whole thing. The deterministic GitHub steps it leans on
live in [`scripts/ship.sh`](../scripts/ship.sh):

| Command                    | What it does                                                               |
| -------------------------- | -------------------------------------------------------------------------- |
| `ship.sh open [base]`      | Open (or reuse) a PR from the current branch onto `base` (default `main`). |
| `ship.sh status [pr]`      | CI state, mergeability, and unresolved-thread count.                       |
| `ship.sh threads [pr]`     | List review threads with resolved/unresolved status.                       |
| `ship.sh unresolved [pr]`  | Count of unresolved review threads.                                        |
| `ship.sh resolve-all [pr]` | Resolve every open review thread.                                          |
| `ship.sh approve [pr]`     | Submit an approving review (best-effort).                                  |
| `ship.sh merge [pr]`       | Squash-merge, delete the branch; refuses on open threads or CI not green.  |

The **judgement** — what to flag and how to fix it — is the reviewer's/dev's;
the script only performs the mechanical, repeatable GitHub actions.

## Notes

- **Every thread, or no answer:** `status`, `threads`, `unresolved`,
  `resolve-all` and `merge` read every page of review threads (GitHub serves
  100 at a time) and check the count read against the PR's total. A read that
  cannot be shown complete exits non-zero rather than reporting 0 — PRs #79 and
  #80 passed 100 threads and a first-page read hid an open one (issue #83).
- **Self-approval:** GitHub does not let you formally approve your own PR, so
  `approve` is best-effort. The real merge gate is "all threads resolved + CI
  green", not the approval stamp. When a separate reviewer account is
  available, use it to approve.
- **Keep the PR open** for the entire loop; only merge at the very end.
- A review comment you disagree with can be resolved with a **reply explaining
  why** — resolving a thread doesn't require a code change.
- CI gates the merge: [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)
  runs validate-data, typecheck, unit tests, and e2e on every pull request, and
  `ship.sh merge` refuses unless every check passed. A cancelled or skipped
  check is not a pass (no job there is conditional), and neither is a PR with no
  checks at all, or an error from `gh`: nothing says it was tested. It merges
  only the commit whose checks it read, and reads the PR back to say whether it
  merged, because `gh pr merge` can exit 1 after a merge that worked.
  Merging `main` then runs [`deploy.yml`](../.github/workflows/deploy.yml), which
  re-runs the same gates and redeploys the site.
