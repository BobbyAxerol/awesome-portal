#!/usr/bin/env bash
# Closing runner of the AI Native cell (A4 §9.2–§9.3; packet A4-E): the versioned form of the A3 host-only closing
# (/tmp/cellrun_a3w4.sh + reset_p15.sh + br110_drill.sh). Step 2 of "Closing from a clean checkout" (cell/README.md).
#
#   bash closing_run.sh --candidate-sha <full-sha> [--lane fast|db_worker|real_e2e|visual_shared|ops_fault|all]
#        [--provider-mode OFF|TEST_ADAPTER] [--cell-id ai-native-cell] [--integration-target-sha <full-sha>|null]
#        [--out DIR] [--spec-filter <regex>] [--dry-run]
#
#   --candidate-sha       the commit under test; the checkout ($AI_NATIVE_CELL_CHECKOUT, default the checkout holding this
#                         script) must be clean and AT this commit; `latest`, a branch or a short sha is refused
#   --lane                fast / db_worker: cell/lanes.sh on the checkout, compared with cell/lanes_baseline.json (sets);
#                         real_e2e: fresh cell volumes, images built from `git archive <sha>` of the checkout into the
#                         work dir $AI_NATIVE_CELL_SRC (never the live checkout), separate worker, sandbox probe, every
#                         real spec once (cell/closing_order.json places them; the set is the checkout's
#                         e2e/ai-native/real/*.real-spec.ts), the flag slots, the flag-off pair, the cell counts;
#                         visual_shared: the 00–06 walk at three viewports, then again in the adapter-off slot;
#                         ops_fault: BR-110, ops_check (plain, --db-pause, --db-stop), leak scan, runbook check;
#                         all (default): every lane above in that order (the cell counts after the walk)
#   --provider-mode       TEST_ADAPTER (default) or OFF; LIVE (or anything else) is refused: a non-provider closing has
#                         no vendor egress, the live provider lane is Bobby's
#   --cell-id             the compose project; cell.sh drives `ai-native-cell` only, another value is refused
#   --integration-target-sha  null (default) for a T-only closing; for Bobby's integration run the candidate is the
#                         integration commit and this is the target it was built on (it must be an ancestor of the
#                         candidate: bootstrap with --full-history); both shas go into run_identity.json
#   --out DIR             run directory (default $AI_NATIVE_CELL_HOME/closing/<commit12>-<stamp>, mode 700): plan.tsv,
#                         steps.tsv, summary.tsv / summary.txt, run_identity.json, the Playwright logs and raw output
#   --spec-filter RE      only the specs whose name matches RE (a partial run: run_identity.json says so)
#   --dry-run             print the refusal checks and the plan (spec list, slots, images to build); touch nothing
#
# One attempt per spec; the first attempt is always kept. A failed spec gets ONE more attempt only when its log or a
# member of its traces names an outside cause (RESEARCH_ADMISSION_SATURATED, ERR_NETWORK_CHANGED); the summary keeps
# both. Receipts land where the reporter writes them: $AI_NATIVE_CELL_HOME/receipts/<commit12>/ (mode 600).
# No `--update-snapshots` anywhere in a closing.
# Exit codes: 0 every step passed · 1 a spec or a step failed (see summary.txt / steps.tsv) · 2 refused or usage ·
#             3 the cell reset (teardown → build → up → identities → seed → index) failed.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
usage() { sed -n '2,38p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit "${1:-2}"; }
die() { echo "closing_run: $*" >&2; exit "${2:-2}"; }

cand=""; lane=all; mode=TEST_ADAPTER; cell_id=ai-native-cell; target=null; out=""; filter=""; dry=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help) usage 0 ;;
    --candidate-sha) cand="${2:-}"; shift 2 ;;
    --lane) lane="${2:-}"; shift 2 ;;
    --provider-mode) mode="${2:-}"; shift 2 ;;
    --cell-id) cell_id="${2:-}"; shift 2 ;;
    --integration-target-sha) target="${2:-}"; shift 2 ;;
    --out) out="${2:-}"; shift 2 ;;
    --spec-filter) filter="${2:-}"; shift 2 ;;
    --dry-run) dry=1; shift ;;
    *) die "unknown argument $1 (see --help)" ;;
  esac
done
[[ -n "$cand" ]] || usage

CELL_HOME="${AI_NATIVE_CELL_HOME:-$HOME/.config/ai-native-cell}"
ENV_FILE="$CELL_HOME/cell.env"
CHECKOUT="${AI_NATIVE_CELL_CHECKOUT:-$(git -C "$HERE" rev-parse --show-toplevel 2>/dev/null || true)}"
SRC="${AI_NATIVE_CELL_SRC:-$HOME/s12cell/src}"
export AI_NATIVE_CELL_HOME="$CELL_HOME" AI_NATIVE_CELL_CHECKOUT="$CHECKOUT" AI_NATIVE_CELL_SRC="$SRC"
C="$HERE/cell.sh"
c12="${cand:0:12}"
real=0; case "$lane" in real_e2e|visual_shared|ops_fault|all) real=1 ;; esac

# ---- refusals (all of them are checked, then reported together) ----------------------------------------------------
refusals=(); boot=""; verdict=""
refuse() { refusals+=("$*"); }
[[ "$cand" =~ ^[0-9a-f]{40}$ ]] || refuse "candidate '$cand' is not a full 40-hex sha (latest, a branch, a tag or a short sha is refused)"
case "$lane" in fast|db_worker|real_e2e|visual_shared|ops_fault|all) ;; *) refuse "lane '$lane' is not fast, db_worker, real_e2e, visual_shared, ops_fault or all" ;; esac
case "$mode" in
  OFF|TEST_ADAPTER) ;;
  LIVE) refuse "provider mode LIVE is refused: a non-provider closing has no vendor egress; the live provider lane is Bobby's" ;;
  *) refuse "provider mode '$mode' is not OFF or TEST_ADAPTER" ;;
esac
[[ "$cell_id" == ai-native-cell ]] || refuse "cell id '$cell_id': cell.sh drives the compose project ai-native-cell only"
if [[ -z "$CHECKOUT" || ! -d "$CHECKOUT/.git" && ! -f "$CHECKOUT/.git" ]]; then
  refuse "no checkout: set AI_NATIVE_CELL_CHECKOUT to the clean checkout (bootstrap_clean_checkout.sh)"
else
  at="$(git -C "$CHECKOUT" rev-parse HEAD 2>/dev/null || echo none)"
  [[ "$at" == "$cand" ]] || refuse "the checkout $CHECKOUT is at $at, not the candidate"
  # node_modules links of the four lane packages are what bootstrap --link-from leaves; anything else is dirt
  dirt="$(git -C "$CHECKOUT" status --porcelain | grep -v -E '^\?\? (packages/contracts|apps/control-api|apps/portal/frontend|features/roadmap-task-board/frontend)/node_modules$' || true)"
  [[ -z "$dirt" ]] || refuse "the checkout is dirty ($(printf '%s\n' "$dirt" | wc -l | tr -d ' ') paths; first: $(printf '%s\n' "$dirt" | head -1))"
  if [[ "$target" != null && -n "$target" ]]; then
    if [[ ! "$target" =~ ^[0-9a-f]{40}$ ]]; then refuse "integration target '$target' is not null or a full 40-hex sha"
    elif ! git -C "$CHECKOUT" merge-base --is-ancestor "$target" "$cand" 2>/dev/null; then
      refuse "integration target $target is not an ancestor of the candidate in the checkout (bootstrap with --full-history)"
    fi
  fi
  boot="$(git -C "$CHECKOUT" rev-parse --absolute-git-dir)/ai-native-bootstrap.json"
  if [[ -f "$boot" ]]; then
    verdict="$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["pins"]["verdict"])' "$boot")"
    [[ "$verdict" != FAIL ]] || refuse "the bootstrap record says pins FAIL"
  else
    boot=""
  fi
fi
if [[ $real -eq 1 ]]; then
  [[ -f "$ENV_FILE" ]] || refuse "no cell env $ENV_FILE (cell.sh init + snapshot, once per host)"
  if [[ -f "$ENV_FILE" ]]; then
    tag="$(sed -n 's/^PORTAL_IMAGE_TAG=//p' "$ENV_FILE")"
    [[ "$tag" != latest && -n "$tag" ]] || refuse "PORTAL_IMAGE_TAG is '${tag:-unset}'; latest is refused"
  fi
  if [[ "$lane" == visual_shared || "$lane" == ops_fault ]]; then
    running="$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["git_commit"])' "$CELL_HOME/cell-identity.json" 2>/dev/null || echo none)"
    [[ "$running" == "$cand" ]] || refuse "lane $lane reads the running cell, which is at $running, not the candidate (run --lane real_e2e first)"
  fi
  if [[ -n "$CHECKOUT" ]]; then
    pw="$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["version"])' "$CHECKOUT/apps/portal/frontend/node_modules/@playwright/test/package.json" 2>/dev/null || echo absent)"
    locked="$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["packages"]["node_modules/@playwright/test"]["version"])' "$CHECKOUT/apps/portal/frontend/package-lock.json" 2>/dev/null || echo unknown)"
    [[ "$pw" == "$locked" ]] || refuse "installed @playwright/test is $pw, the lock pins $locked"
  fi
fi

set +e
errf="$(mktemp)"
plan_text="$(python3 -I "$HERE/closing_run.py" plan "${CHECKOUT:-/nonexistent}" "$HERE/closing_order.json" "$lane" "$mode" "$filter" 2>"$errf")"
plan_rc=$?
set -e
plan_err="$(cat "$errf")"; rm -f "$errf"
[[ $plan_rc -eq 0 ]] || refuse "the plan has problems: $(printf '%s' "$plan_err" | grep -v '^#' | tr '\n' ' ')"

if [[ $dry -eq 1 ]]; then
  echo "closing_run DRY RUN (nothing is started, built, written or changed)"
  echo "candidate=$cand lane=$lane provider_mode=$mode cell_id=$cell_id integration_target=${target:-null}"
  echo "checkout=$CHECKOUT work_dir(git archive target)=$SRC cell_home=$CELL_HOME suite=$HERE"
  echo "bootstrap_record=${boot:-none}${boot:+ verdict=$verdict}"
  echo "out=${out:-$CELL_HOME/closing/$c12-<stamp>} receipts=$CELL_HOME/receipts/$c12/"
  if [[ $real -eq 1 && ( "$lane" == real_e2e || "$lane" == all ) ]]; then
    echo "images to build (cell.sh build, from the archive of $c12): control-api-migrate portal-api portal-web roadmap-task-board-api, then control-api (control-api-python.Containerfile); quant-worker-py reuses the portal-api image; portal-postgres / portal-nats are pinned upstream images"
  fi
  printf '%s\n' "$plan_err" | { grep '^#' || true; } | sed 's/^# /plan: /'
  if [[ ${#refusals[@]} -gt 0 ]]; then printf 'WOULD REFUSE: %s\n' "${refusals[@]}"; else echo "refusal checks: none"; fi
  printf '%s\n' "$plan_text" | awk -F'\t' '
    NF==0 { next }
    $1=="spec" { n++; printf "%4d  spec  %-22s %s%s\n", n, $2, $3, ($4 == "" ? "" : "   env " $4); next }
    $1=="slot_begin" { v=$5; if (length(v) > 60) v=substr(v,1,57) "..."; printf "      slot+ %s (%s %s=%s)\n", $2, $3, $4, v; next }
    $1=="slot_end" { printf "      slot- %s (%s %s restore %s)\n", $2, $3, $4, $5; next }
    { line=$1; for (i=2;i<=NF;i++) line=line " " $i; printf "      step  %s\n", line }
    END { printf "specs in plan: %d\n", n }'
  [[ ${#refusals[@]} -eq 0 ]] && exit 0 || exit 1
fi
if [[ ${#refusals[@]} -gt 0 ]]; then printf 'closing_run: REFUSED: %s\n' "${refusals[@]}" >&2; exit 2; fi

# ---- the run --------------------------------------------------------------------------------------------------------
started="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
[[ -n "$out" ]] || out="$CELL_HOME/closing/$c12-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$out" && chmod 700 "$out"
out="$(cd "$out" && pwd)"
# The run keeps the default file modes: `cell.sh export` writes the git archive the containers bind-mount, and under
# umask 077 (closing 5, first real run: postgres could not read preview.conf, the worker could not open its module) the
# non-root container users of rootless Docker saw every file as 0600. The out dir is 0700 (above), the env file is
# chmod 600 where it is written, and the out dir and receipts are `chmod -R go-rwx` at the end.
umask 022
printf '%s\n' "$plan_text" > "$out/plan.tsv"
: > "$out/steps.tsv"; : > "$out/summary.tsv"
FE="$SRC/apps/portal/frontend"
failed=0

identity() {  # $1 = status; every value goes in as an argument, nothing is interpolated into code
  python3 -I - "$out/identity_args.json" "$1" "$cand" "$target" "$HERE" "$lane" "$mode" "$cell_id" "$filter" "$started" \
    "$CELL_HOME" "$boot" "$ENV_FILE" "$c12" "$CHECKOUT" <<'PY'
import json, platform, subprocess, sys
path, status, cand, target, here, lane, mode, cell_id, flt, started, home, boot, env, c12, checkout = sys.argv[1:]
def v(*cmd, cwd=None):
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=120, cwd=cwd).stdout.strip() or None
    except OSError:
        return None
suite_sha = v("git", "-C", here, "rev-parse", "HEAD")
json.dump({"candidate_sha": cand, "integration_target_sha": None if target in ("", "null") else target,
           "suite": {"path": here, "sha": suite_sha,
                     "dirty": bool(v("git", "-C", here, "status", "--porcelain", "--", ".")) if suite_sha else None},
           "lane": lane, "provider_mode": mode, "cell_id": cell_id, "spec_filter": flt, "host": platform.node(),
           "started": started, "ended": None if status == "RUNNING" else v("date", "-u", "+%Y-%m-%dT%H:%M:%SZ"),
           "status": status, "cell_identity": f"{home}/cell-identity.json", "bootstrap_record": boot, "cell_env": env,
           "receipts_dir": f"{home}/receipts/{c12}",
           "toolchain": {"node": v("node", "--version"), "npm": v("npm", "--version"), "python3": v("python3", "--version"),
                         "playwright": v("npx", "playwright", "--version", cwd=f"{checkout}/apps/portal/frontend"),
                         "docker": v("docker", "version", "--format", "{{.Server.Version}}"),
                         "compose": v("docker", "compose", "version", "--short")}},
          open(path, "w"))
PY
  python3 -I "$HERE/closing_run.py" identity "$out" "$out/identity_args.json"
  rm -f "$out/identity_args.json"
}
step_log() { printf '%s\t%s\t%s\n' "$1" "$2" "$3" >> "$out/steps.tsv"; echo "step $1 rc=$2 $3"; [[ "$2" == 0 ]] || failed=1; }
ce() { docker exec "${cell_id}-control-api-1" printenv "$1" 2>/dev/null | head -c "${2:-80}"; }
env_unset() { local tmp="$ENV_FILE.new"; grep -v "^$1=" "$ENV_FILE" > "$tmp" || true; chmod 600 "$tmp"; mv "$tmp" "$ENV_FILE"; }
env_set() {  # key value quote|plain
  local tmp="$ENV_FILE.new"; grep -v "^$1=" "$ENV_FILE" > "$tmp" || true
  if [[ "$3" == quote ]]; then printf "%s='%s'\n" "$1" "$2" >> "$tmp"; else printf '%s=%s\n' "$1" "$2" >> "$tmp"; fi
  chmod 600 "$tmp"; mv "$tmp" "$ENV_FILE"
}
up() { bash "$C" up >> "$out/cell.log" 2>&1; }

admission_used() {
  bash "$C" compose exec -T portal-postgres psql -U portal -d portal_control -tAc "SELECT coalesce(max(c),0) FROM (SELECT count(*) c FROM research.import_sources s WHERE s.expires_at>now() AND NOT EXISTS (SELECT 1 FROM research.alpha_versions v WHERE v.workspace_id=s.workspace_id AND v.source_file_ref=s.source_file_ref) GROUP BY s.workspace_id,s.actor_user_id) x" 2>/dev/null </dev/null | tr -d '[:space:]'
}
# S12-P21: Research admits 8 unregistered sources per actor for 10 minutes; each spec waits for room (a wait, never a way round it)
admit_wait() {
  local name=$1 cap=$2 used i
  for i in $(seq 1 72); do
    used="$(admission_used)"; [[ "${used:-0}" -le "$cap" ]] && return 0
    [[ $i == 1 ]] && echo "admission_wait used=$used cap=$cap before $name" >> "$out/steps.tsv"
    sleep 10
  done
  echo "admission_wait timed out before $name used=$used" >> "$out/steps.tsv"
}
attempt() {  # tag name env -> rc ; seconds in $secs
  local tag=$1 name=$2 env_list=$3 t0 rc
  t0=$(date +%s)
  local envs=(); [[ -z "$env_list" ]] || IFS=';' read -r -a envs <<< "$env_list"
  set +e
  (cd "$FE" && env ${envs[@]+"${envs[@]}"} timeout 3000 npx playwright test -c e2e/ai-native/real/playwright.real.config.ts \
     "$(python3 -I -c 'import re, sys; print(re.escape(sys.argv[1]) + r"\.real-spec\.ts")' "$name")" \
     --output "$out/res-$tag-$name") > "$out/$tag-$name.log" 2>&1 </dev/null
  rc=$?
  set -e
  secs=$(( $(date +%s) - t0 ))
  return $rc
}
run_spec() {  # phase name env
  local phase=$1 name=$2 env_list=$3 tag first_rc first_s retry_rc=- retry_s=- cls cause
  tag="$(printf '%s' "$phase" | tr ':' '_')"
  admit_wait "$name" 3
  if attempt "$tag" "$name" "$env_list"; then first_rc=0; else first_rc=$?; fi
  first_s=$secs
  if [[ $first_rc -eq 0 ]]; then cls=PASS
  else
    cause="$(python3 -I "$HERE/closing_run.py" classify "$out" "$tag" "$name")"
    if [[ -n "$cause" ]]; then
      admit_wait "$name" 0
      if attempt "retry_$tag" "$name" "$env_list"; then retry_rc=0; else retry_rc=$?; fi
      retry_s=$secs
      cls="OUTSIDE_CAUSE[$(printf '%s' "$cause" | tr ' ' ',')]_RETRY_$([[ $retry_rc -eq 0 ]] && echo PASS || echo FAIL)"
      [[ $retry_rc -eq 0 ]] || failed=1
    else
      cls=FAIL_NO_OUTSIDE_CAUSE; failed=1
    fi
  fi
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$name" "$phase" "$first_rc" "$first_s" "$retry_rc" "$retry_s" "$cls" >> "$out/summary.tsv"
  echo "$name [$phase] first rc=$first_rc ${first_s}s retry rc=$retry_rc $cls"
}
reset_cell() {  # adapter mode; the steps of the A3 reset_p15.sh, against the clean checkout's archive
  local a=$1 s
  {
    for s in teardown "export $cand" build "adapter $a" "flag FEATURE_AI_NATIVE_RUN_CANCEL true" "worker separate" up activate; do
      echo "== cell.sh $s"; bash "$C" $s || { echo "RESET_FAILED cell.sh $s"; return 3; }
    done
    if [[ -f "$CELL_HOME/identities.json" ]]; then mv "$CELL_HOME/identities.json" "$CELL_HOME/identities.pre-$c12-$(date -u +%Y%m%dT%H%M%SZ).json"; fi
    echo "== identities setup / check"; python3 -I "$HERE/identities.py" setup && python3 -I "$HERE/identities.py" check || { echo "RESET_FAILED identities"; return 3; }
    for s in seed index; do echo "== cell.sh $s"; bash "$C" $s || { echo "RESET_FAILED cell.sh $s"; return 3; }; done
    python3 -I "$HERE/identities.py" check || { echo "RESET_FAILED identities check"; return 3; }
    # the specs run from the archive; Playwright and the reporter come from the clean checkout's install
    ln -sfn "$(readlink -f "$CHECKOUT/apps/portal/frontend/node_modules")" "$FE/node_modules"
    bash "$C" status
  } >> "$out/reset.log" 2>&1
}

identity RUNNING
echo "closing_run: $cand lane=$lane provider_mode=$mode out=$out"
while IFS=$'\t' read -r -u 3 kind f1 f2 f3 f4 f5; do
  case "$kind" in
    lanes)
      set +e; bash "$HERE/lanes.sh" "$CHECKOUT" --lane "$f1" --out "$out/lanes-$f1" > "$out/lanes-$f1.txt" 2>&1 </dev/null; rc=$?; set -e
      step_log "lanes:$f1" "$rc" "$(grep -E '^lanes=' "$out/lanes-$f1.txt" | tail -1)" ;;
    reset)
      set +e; reset_cell "$f1"; rc=$?; set -e
      step_log reset "$rc" "$(grep -E 'git_commit|RESET_FAILED' "$out/reset.log" | tail -2 | tr '\n' ' ')"
      if [[ $rc -ne 0 ]]; then identity RESET_FAILED; die "the cell reset failed (see $out/reset.log)" 3; fi ;;
    sandbox_probe)
      mkdir -p "$CELL_HOME/receipts/sandbox-probe"
      w="$(docker ps --filter "label=com.docker.compose.project=$cell_id" --filter label=com.docker.compose.service=ai-native-worker --format '{{.Names}}')"
      if [[ -n "$w" ]]; then
        set +e; docker exec -i "$w" python3 -I -B - < "$HERE/worker_sandbox_probe.py" > "$CELL_HOME/receipts/sandbox-probe/$c12.txt" 2>&1; rc=$?; set -e
        step_log sandbox_probe "$rc" "$(tail -1 "$CELL_HOME/receipts/sandbox-probe/$c12.txt")"
      else step_log sandbox_probe 1 "no ai-native-worker container (worker separate expected)"; fi ;;
    spec) run_spec "$f1" "$f2" "$f3" ;;
    slot_begin)
      set +e
      case "$f2" in
        ttl) bash "$C" ttl "$f4" >/dev/null && up ;;
        flag) bash "$C" flag "$f3" "$f4" >/dev/null && up ;;
        env) env_set "$f3" "$f4" "$f5" && up ;;
        # A4-D (QA-07, AR-4): the two-replica fencing slot — a second separate worker, the takeover on, and the
        # spec's fault hook (cell.sh worker fault pause|unpause <worker_id>) in this process's environment.
        worker) bash "$C" worker replicas "$f4" >/dev/null && bash "$C" worker takeover on >/dev/null && up && export WORKER_KILL_HOOK="bash $C worker fault" ;;
      esac
      rc=$?; set -e
      key="${f3#CONTROL_API_}"; [[ "$f2" == ttl ]] && key=AI_NATIVE_INTERACTION_TTL_MS; [[ "$f2" == worker ]] && key=AI_NATIVE_WORKER_TAKEOVER
      step_log "slot+:$f1" "$rc" "value=$(ce "$key" 60)" ;;
    slot_end)
      set +e
      case "$f2" in
        ttl) bash "$C" ttl "$f4" >/dev/null && up ;;
        flag) bash "$C" flag "$f3" "$f4" >/dev/null && up ;;
        env) env_unset "$f3" && up ;;
        worker) unset WORKER_KILL_HOOK; bash "$C" worker replicas "$f4" >/dev/null && bash "$C" worker takeover off >/dev/null && up ;;
      esac
      rc=$?; set -e
      key="${f3#CONTROL_API_}"; [[ "$f2" == ttl ]] && key=AI_NATIVE_INTERACTION_TTL_MS; [[ "$f2" == worker ]] && key=AI_NATIVE_WORKER_TAKEOVER
      step_log "slot-:$f1" "$rc" "value=[$(ce "$key" 60)]" ;;
    skip) printf '%s\t%s\t%s\n' "skip:$f1" - "$f2" >> "$out/steps.tsv"; echo "skip $f1: $f2" ;;
    worker_evidence)
      w="${cell_id}-ai-native-worker-1"
      { echo; echo "# separate worker evidence"; echo "control-api LOCAL_RUNNER=$(ce FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER)"
        echo "worker container id=$(docker ps --filter "name=$w" --format '{{.ID}}')"
        echo "worker heartbeat files: $(docker exec "$w" ls /var/lib/ai-native/transport/workers 2>&1 | tr '\n' ' ')"
        echo "acked analysis attempts: $(docker exec "$w" sh -c 'ls /var/lib/ai-native/transport/acked | grep -vc claim' 2>&1)"
        echo "docker inspect: $(docker inspect "$w" --format 'network={{.HostConfig.NetworkMode}} readonly={{.HostConfig.ReadonlyRootfs}} capdrop={{.HostConfig.CapDrop}} secopt={{.HostConfig.SecurityOpt}} mem={{.HostConfig.Memory}} pids={{.HostConfig.PidsLimit}} user={{.Config.User}}' 2>&1)"
      } >> "$CELL_HOME/receipts/sandbox-probe/$c12.txt"
      step_log worker_evidence 0 "appended to receipts/sandbox-probe/$c12.txt" ;;
    ai_native_flag)
      # FEATURE_AI_NATIVE recreates control-api only (as the A3 closings did), then waits for its health check
      set +e
      sed -i "s/^FEATURE_AI_NATIVE=.*/FEATURE_AI_NATIVE=$f1/" "$ENV_FILE"; chmod 600 "$ENV_FILE"
      bash "$C" compose up -d --no-deps control-api >> "$out/cell.log" 2>&1
      for _ in $(seq 1 60); do bash "$C" compose ps control-api 2>/dev/null | grep -q healthy && break; sleep 5; done
      grep -q "^FEATURE_AI_NATIVE=$f1$" "$ENV_FILE"; rc=$?; set -e
      step_log "ai_native_flag:$f1" "$rc" "control-api FEATURE_AI_NATIVE=$(ce FEATURE_AI_NATIVE)" ;;
    adapter)
      set +e; bash "$C" adapter "$f1" >> "$out/cell.log" 2>&1 && up; rc=$?; set -e
      step_log "adapter:$f1" "$rc" "mode=$(ce AI_NATIVE_PROVIDER_ADAPTER_MODE)" ;;
    br110)
      br="$CELL_HOME/receipts/br110-$c12"
      set +e; bash "$HERE/br110_drill.sh" "$br" > "$out/br110.log" 2>&1 </dev/null; rc=$?; chmod 600 "$br"/* 2>/dev/null; set -e
      step_log br110 "$rc" "$(grep -E '^row_count_diff_lines|^drill_db_dropped' "$br/summary.txt" 2>/dev/null | tr '\n' ' ')" ;;
    ops_check)
      mkdir -p "$CELL_HOME/receipts/ops-check"
      sfx=""; arg=(); [[ "$f1" == - ]] || { sfx=".${f1#--}"; arg=("$f1"); }
      set +e; bash "$HERE/ops_check.sh" ${arg[@]+"${arg[@]}"} > "$CELL_HOME/receipts/ops-check/$c12$sfx.txt" 2>&1 </dev/null; rc=$?; set -e
      step_log "ops_check${sfx}" "$rc" "$(tail -1 "$CELL_HOME/receipts/ops-check/$c12$sfx.txt")" ;;
    leak_scan)
      set +e; python3 -I "$HERE/leak_scan.py" "$c12" > "$out/leak_scan.txt" 2>&1; rc=$?; set -e
      hits="$(sed -n 's/^sources_with_hits_by_kind=//p' "$out/leak_scan.txt")"
      [[ "$hits" == none ]] || rc=1
      step_log leak_scan "$rc" "sources_with_hits_by_kind=$hits" ;;
    runbook_check)
      set +e; bash "$HERE/runbook_check.sh" "$c12" > "$out/runbook_check.txt" 2>&1; rc=$?; set -e
      step_log runbook_check "$rc" "$(grep -E 'sudo lines|/home/ lines' "$out/runbook_check.txt" | tr '\n' ' ')" ;;
    *) die "plan step '$kind' is unknown" ;;
  esac
done 3< "$out/plan.tsv"

[[ -s "$out/summary.tsv" ]] && python3 -I "$HERE/closing_run.py" summary "$out"
chmod -R go-rwx "$out" "$CELL_HOME/receipts" 2>/dev/null || true
identity "$([[ $failed -eq 0 ]] && echo PASS || echo FAIL)"
echo "closing_run: done status=$([[ $failed -eq 0 ]] && echo PASS || echo FAIL) out=$out"
exit "$failed"
