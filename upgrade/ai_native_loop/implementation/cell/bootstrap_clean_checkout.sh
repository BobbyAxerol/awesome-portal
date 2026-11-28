#!/usr/bin/env bash
# Clean checkout for the AI Native closing (A4 §9.3; packet A4-E): the exact commit from the configured remote, the
# pins it declares checked against this host, dependencies from its own lockfiles, Chromium as the locked Playwright
# pins it. Step 1 of "Closing from a clean checkout" (cell/README.md).
#
#   bash bootstrap_clean_checkout.sh <full-sha> <dir> [--remote URL] [--link-from <checkout>] [--allow-drift]
#                                    [--accept-link-mismatch] [--full-history] [--skip-browser]
#
#   <full-sha>      40-hex commit; a branch, tag or `latest` is refused
#   <dir>           a new (or empty) directory; it becomes a detached checkout of <full-sha>
#   --remote URL    the remote to fetch from; default $AI_NATIVE_CELL_REMOTE, else the URL of the remote
#                   $AI_NATIVE_CELL_REMOTE_NAME (default primus-origin) of $AI_NATIVE_CELL_CHECKOUT
#                   (default $HOME/awesome-primus-portal); the printed URL never carries user info
#   --link-from D   instead of `npm ci`, link D's node_modules of the four lane packages after pins_check.py has
#                   compared what npm installed there with this checkout's lockfiles; recorded as linked
#   --allow-drift   accept (and record) a DRIFT of pins_check.py: host Node / Python other than the declared pins, the
#                   Playwright image absent locally, a linked install that lacks a non-optional locked package;
#                   a version or integrity mismatch is never accepted
#   --accept-link-mismatch  with --link-from: accept (and record entry by entry) a linked install whose versions or
#                   integrities differ from this checkout's lock (pins_check.py LINK_MISMATCH_ACCEPTED); the lane results
#                   are then results on that install, and run_identity.json says so
#   --full-history  fetch the full history (needed by closing_run.sh --integration-target-sha); default depth 1
#   --skip-browser  do not run `playwright install chromium`
#
# Record: <dir>/.git/ai-native-bootstrap.json (mode 600; inside .git, so the work tree stays clean) with the sha, the
# remote, the install mode, every pin check and the host toolchain. closing_run.sh copies it into run_identity.json.
# Exit codes: 0 ready · 1 a pin FAIL (or DRIFT without --allow-drift), install or browser failure · 2 usage ·
#             3 the commit could not be fetched or checked out exactly.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
usage() { sed -n '2,30p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit "${1:-2}"; }
die() { echo "bootstrap: $*" >&2; exit "${2:-2}"; }
LANE_PACKAGES=(packages/contracts apps/control-api apps/portal/frontend features/roadmap-task-board/frontend)

sha=""; dir=""; remote="${AI_NATIVE_CELL_REMOTE:-}"; link_from=""; allow=""; accept=""; depth=(--depth 1); browser=1
while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help) usage 0 ;;
    --remote) remote="${2:?--remote URL}"; shift 2 ;;
    --link-from) link_from="${2:?--link-from DIR}"; shift 2 ;;
    --allow-drift) allow=--allow-drift; shift ;;
    --accept-link-mismatch) accept=--accept-link-mismatch; shift ;;
    --full-history) depth=(); shift ;;
    --skip-browser) browser=0; shift ;;
    -*) die "unknown option $1" ;;
    *) if [[ -z "$sha" ]]; then sha="$1"; elif [[ -z "$dir" ]]; then dir="$1"; else die "unexpected argument $1"; fi; shift ;;
  esac
done
[[ -n "$sha" && -n "$dir" ]] || usage
[[ -z "$accept" || -n "$link_from" ]] || die "--accept-link-mismatch only goes with --link-from"
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || die "the commit must be a full 40-hex sha (got '$sha'); no branch, tag or latest"
[[ ! -e "$dir" || -z "$(ls -A "$dir")" ]] || die "$dir exists and is not empty"
if [[ -z "$remote" ]]; then
  checkout="${AI_NATIVE_CELL_CHECKOUT:-$HOME/awesome-primus-portal}"
  remote="$(git -C "$checkout" remote get-url "${AI_NATIVE_CELL_REMOTE_NAME:-primus-origin}" 2>/dev/null)" \
    || die "no remote: pass --remote or set AI_NATIVE_CELL_REMOTE"
fi
shown="$(printf '%s' "$remote" | sed -E 's#^([a-z+]+://)[^/@]*@#\1#')"
if [[ -n "$link_from" ]]; then
  link_from="$(cd "$link_from" && pwd)" || die "no such --link-from directory"
  for p in "${LANE_PACKAGES[@]}"; do [[ -d "$link_from/$p/node_modules" ]] || die "$link_from/$p/node_modules is missing"; done
fi

mkdir -p "$dir"; dir="$(cd "$dir" && pwd)"
echo "bootstrap: fetching $sha from $shown into $dir"
git -C "$dir" init -q
git -C "$dir" remote add origin "$remote"
git -C "$dir" fetch -q "${depth[@]}" origin "$sha" || die "fetch of $sha failed" 3
git -C "$dir" -c advice.detachedHead=false checkout -q --detach FETCH_HEAD || die "checkout of $sha failed" 3
head="$(git -C "$dir" rev-parse HEAD)"
[[ "$head" == "$sha" ]] || die "HEAD is $head, not $sha" 3
[[ -z "$(git -C "$dir" status --porcelain)" ]] || die "the fresh checkout is not clean" 3
record="$(git -C "$dir" rev-parse --absolute-git-dir)/ai-native-bootstrap.json"
pins="$(dirname "$record")/ai-native-pins.json"

set +e
python3 -I "$HERE/pins_check.py" "$dir" ${link_from:+--link-from "$link_from"} $allow $accept --record "$pins"
pins_rc=$?
set -e
[[ $pins_rc -eq 0 ]] || die "pins check failed (see the pin_* lines above; --allow-drift accepts a DRIFT, never a FAIL)" 1

if [[ -n "$link_from" ]]; then
  for p in "${LANE_PACKAGES[@]}"; do ln -s "$link_from/$p/node_modules" "$dir/$p/node_modules"; done
  install="linked from $link_from (node_modules of ${LANE_PACKAGES[*]}; compared with the lockfiles by pins_check.py)"
else
  for p in "${LANE_PACKAGES[@]}"; do
    echo "bootstrap: npm ci in $p"
    (cd "$dir/$p" && npm ci --no-audit --no-fund) || die "npm ci failed in $p" 1
  done
  install="npm ci from the lockfiles of ${LANE_PACKAGES[*]}"
fi

chromium="not checked (--skip-browser)"
if [[ $browser -eq 1 ]]; then
  # the Chromium revision is the one the locked playwright-core names; install only when its directory is absent
  where="$(cd "$dir/apps/portal/frontend" && npx playwright install --dry-run chromium 2>/dev/null | sed -n 's/^ *Install location: *//p')"
  [[ -n "$where" ]] || die "playwright install --dry-run named no location" 1
  missing=0; while read -r d; do [[ -d "$d" ]] || missing=1; done <<< "$where"
  if [[ $missing -eq 1 ]]; then (cd "$dir/apps/portal/frontend" && npx playwright install chromium) || die "playwright install chromium failed" 1; fi
  chromium="$(printf '%s\n' "$where" | xargs -n1 basename | tr '\n' ' ' | sed 's/ $//')"
fi

python3 -I - "$record" "$pins" "$sha" "$shown" "$install" "$chromium" "${depth[*]:-full}" <<'PY'
import datetime, json, os, platform, subprocess, sys
record, pins, sha, remote, install, chromium, depth = sys.argv[1:]
def version(*cmd):
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=60).stdout.strip() or None
    except OSError:
        return None
doc = {
    "schema_version": "ai-native.bootstrap-record.v1", "checkout_sha": sha, "remote": remote, "fetch": depth,
    "recorded_at_utc": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "host": platform.node(), "node_modules": install, "chromium": chromium,
    "toolchain": {"node": version("node", "--version"), "npm": version("npm", "--version"),
                  "python3": version("python3", "--version"), "git": version("git", "--version")},
    "pins": json.load(open(pins, encoding="utf8")),
}
with open(os.open(record, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf8") as handle:
    json.dump(doc, handle, indent=2, sort_keys=True)
    handle.write("\n")
print(f"bootstrap: ready at {sha} · node_modules {install.split(' (')[0]} · chromium {chromium} · pins {doc['pins']['verdict']}")
PY
