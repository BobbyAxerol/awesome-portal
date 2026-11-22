#!/usr/bin/env bash
# AI Native dev cell (S12 P5, DX-319) under the contributor's rootless Docker.
#
#   cell.sh init                 write the owner-only env file (no secret is printed)
#   cell.sh export <commit>      export <commit> of the checkout into the build context
#   cell.sh snapshot             bit-exact market-data snapshot the rootless containers can read
#   cell.sh build                build every image from the exported context
#   cell.sh up                   start the cell and wait for readiness
#   cell.sh activate             one-time credentials -> owner-only file (never stdout)
#   cell.sh seed                 labelled identity seed (researcher joins the admin workspace)
#   (identities: python3 -I identities.py setup | check — between activate and seed)
#   cell.sh adapter fixture|test  provider slot: fixture bridge, or the S12 P3 test adapter (then `up` again)
#   cell.sh index                publish the research dataset index the New Run setup reads (BTC/ETH 1h/4h)
#   cell.sh flag <FEATURE_AI_NATIVE_*> true|false  one flag in the cell env (then `up`)
#   cell.sh ai-native off|on     the no-restart off switch of AI Native (control-api keeps running)
#   cell.sh worker local|separate  analysis / preview in control-api, or in the isolated ai-native-worker (then `up`)
#   cell.sh worker replicas 1|2 | takeover on|off   A4-D two-replica fencing slot (then `up`)
#   cell.sh worker ps | fault pause|unpause|kill|start <worker_id>   the replicas and a labelled fault on one of them
#   cell.sh ttl <ms>             the question card TTL in the cell env (default 86400000 = 24 h; then `up`)
#   cell.sh identity             re-record the cell identity (after an env change such as a flag toggle)
#   cell.sh status | down | teardown | compose <args>
#
# Guarantees:
#   - compose project is always `ai-native-cell`; only rootless Docker (no sudo);
#   - one loopback port; every port reserved by another stack is refused;
#   - the tracked compose.yaml / deploy files are used read-only, never edited;
#   - teardown removes only containers and volumes of this project.
set -euo pipefail

PROJECT=ai-native-cell
CELL_HOME="${AI_NATIVE_CELL_HOME:-$HOME/.config/ai-native-cell}"
ENV_FILE="$CELL_HOME/cell.env"
CRED_FILE="$CELL_HOME/one-time-credentials.txt"
IDENTITY_FILE="$CELL_HOME/cell-identity.json"
ROOT="${AI_NATIVE_CELL_SRC:-$HOME/s12cell/src}"
CHECKOUT="${AI_NATIVE_CELL_CHECKOUT:-$HOME/awesome-primus-portal}"
WHEEL_SRC="${AI_NATIVE_CELL_HMD_WHEEL:-$HOME/pool_alpha/wheels/primus_historical_market_data-0.1.0rc3-py3-none-any.whl}"
SNAPSHOT_ROOT="${AI_NATIVE_CELL_SNAPSHOT_DIR:-$HOME/s12cell/hmd-snapshot}"
WHEEL_SHA=3b2a41b87ff834912556bb3039bf3e3c148bd859a1ced9ee4f52a3c658ca5663
RESERVED_PORTS=" 80 443 2000 4317 4318 4319 4320 8080 8081 8090 8095 8096 8098 18081 55432 55437 55438 "

die() { echo "cell: $*" >&2; exit 1; }

[[ "$(id -u)" != 0 ]] || die "never run as root"
[[ -z "${DOCKER_HOST:-}" || "${DOCKER_HOST}" == unix:///run/user/* ]] || die "DOCKER_HOST is not the rootless socket"
docker info --format '{{json .SecurityOptions}}' 2>/dev/null | grep -q rootless || die "rootless Docker is required"

port_of() { sed -n 's/^PORTAL_HTTP_PORT=//p' "$ENV_FILE"; }

compose() {
  [[ -f "$ENV_FILE" ]] || die "run 'cell.sh init' first"
  [[ -d "$ROOT" ]] || die "run 'cell.sh export <commit>' first"
  local port; port="$(port_of)"
  [[ "$port" =~ ^[0-9]{4,5}$ ]] || die "PORTAL_HTTP_PORT is not a port"
  case "$RESERVED_PORTS" in *" $port "*) die "port $port is reserved by another stack";; esac
  # S12-P13 (QE-T103): a later recreate (flag, ttl, worker) keeps the build stamp healthz reports instead of "unknown".
  if [[ -z "${PORTAL_BUILD_COMMIT:-}" && -f "$IDENTITY_FILE" ]]; then
    PORTAL_BUILD_COMMIT="$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["git_commit"])' "$IDENTITY_FILE")"
    export PORTAL_BUILD_COMMIT
  fi
  docker compose -p "$PROJECT" --project-directory "$ROOT" --env-file "$ENV_FILE" \
    -f "$ROOT/compose.yaml" \
    -f "$ROOT/deploy/compose.research-progress.yaml" \
    -f "$ROOT/deploy/research-preview/compose.research-preview.yaml" \
    -f "$ROOT/upgrade/ai_native_loop/implementation/cell/compose.ai-native-cell.yaml" "$@"
}

cmd_init() {
  [[ -f "$ENV_FILE" ]] && { echo "cell: $ENV_FILE exists; leaving it"; return; }
  local port="${AI_NATIVE_CELL_PORT:-18490}"
  case "$RESERVED_PORTS" in *" $port "*) die "port $port is reserved";; esac
  ss -ltn 2>/dev/null | awk 'NR>1{print $4}' | grep -q ":$port\$" && die "port $port is already listening"
  umask 077
  mkdir -p "$CELL_HOME/control-api-secrets"
  cat >"$ENV_FILE" <<ENV
PORTAL_STACK_NAME=$PROJECT
PORTAL_HTTP_PORT=$port
PORTAL_IMAGE_PREFIX=local/ai-native-cell
PORTAL_IMAGE_TAG=cell
PORTAL_ENV=local
PORTAL_PUBLIC_ORIGIN=http://localhost:$port
CONTROL_API_AUTH_MODE=dev
PREVIEW_AUTO_LOGIN_USERNAME=
CONTROL_API_SECRETS_DIR=$CELL_HOME/control-api-secrets
CONTROL_API_INTERNAL_PRINCIPAL_SECRET=$(head -c 48 /dev/urandom | base64 | tr -d '/+=\n' | head -c 48)
PORTAL_HISTORICAL_DATA_MODE=required
PORTAL_HISTORICAL_DATA_DIR=
PORTAL_HMD_READER_GID=$(getent group primus-market-data-readers | cut -d: -f3)
CONTROL_API_FEATURE_RESEARCH_RUN_PRODUCER=true
CONTROL_API_FEATURE_RESEARCH_PROGRESS=true
CONTROL_API_FEATURE_RESEARCH_RUN_LIBRARY=true
CONTROL_API_FEATURE_RESEARCH_EVIDENCE=true
CONTROL_API_FEATURE_RESEARCH_SPLIT=true
CONTROL_API_FEATURE_RESEARCH_SEARCH=true
CONTROL_API_FEATURE_RESEARCH_FREEZE=true
CONTROL_API_FEATURE_RESEARCH_CURRENT_SOURCE=true
CONTROL_API_FEATURE_RESEARCH_RETAINED_ARTIFACTS=true
CONTROL_API_FEATURE_RESEARCH_WFO_PROFILE=true
CONTROL_API_FEATURE_RESEARCH_REPLAY=true
CONTROL_API_FEATURE_RESEARCH_REPORTS=true
CONTROL_API_FEATURE_RESEARCH_LINEAGE=true
CONTROL_API_FEATURE_RESEARCH_COMPARE=true
CONTROL_API_FEATURE_RESEARCH_IMPORTED_EXECUTION=true
CONTROL_API_FEATURE_RESEARCH_ARTIFACT_BYTE_VERIFY=true
CONTROL_API_FEATURE_RESEARCH_WHATIF=true
PORTAL_FEATURE_RESEARCH_RUN_PRODUCER=true
PORTAL_FEATURE_RESEARCH_PROGRESS=true
PORTAL_FEATURE_RESEARCH_RETAINED_ARTIFACTS=true
PORTAL_FEATURE_RESEARCH_WFO_PROFILE=true
PORTAL_FEATURE_RESEARCH_IMPORTED_EXECUTION=true
PORTAL_FEATURE_RESEARCH_WHATIF=true
FEATURE_AI_NATIVE=true
FEATURE_AI_NATIVE_ANALYSIS=true
FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER=true
FEATURE_AI_NATIVE_DRAFTS=true
FEATURE_AI_NATIVE_PREVIEW=true
FEATURE_AI_NATIVE_AUTHORING=true
FEATURE_AI_NATIVE_EXPERIMENTS=true
FEATURE_AI_NATIVE_DISPATCH=true
FEATURE_AI_NATIVE_BATCH=true
FEATURE_AI_NATIVE_READOUT=true
FEATURE_AI_NATIVE_REVIEWS=true
FEATURE_AI_NATIVE_CONTEXT_V1=true
FEATURE_AI_NATIVE_CAPSULES=true
FEATURE_AI_NATIVE_PROVIDER=true
FEATURE_AI_NATIVE_USAGE_V2=true
FEATURE_AI_NATIVE_BRANCHES=true
FEATURE_AI_NATIVE_CAPSULE_IMPORT=true
FEATURE_AI_NATIVE_FIXTURE_BRIDGE=true
FEATURE_AI_NATIVE_RUN_CANCEL=false
ENV
  chmod 600 "$ENV_FILE"
  echo "cell: wrote $ENV_FILE (port $port)"
}

cmd_export() {
  local commit="${1:?usage: cell.sh export <commit>}"
  local full; full="$(git -C "$CHECKOUT" rev-parse --verify "$commit^{commit}")"
  rm -rf "$ROOT.new" && mkdir -p "$ROOT.new"
  git -C "$CHECKOUT" archive "$full" | tar -x -C "$ROOT.new"
  printf '%s  %s\n' "$WHEEL_SHA" "$WHEEL_SRC" | sha256sum -c --quiet - || die "reader wheel digest mismatch"
  cp "$WHEEL_SRC" "$ROOT.new/vendor/hmd-reader/"
  echo "$full" > "$ROOT.new/.cell-commit"
  rm -rf "$ROOT" && mv "$ROOT.new" "$ROOT"
  echo "cell: exported $full into $ROOT"
}

cmd_snapshot() {
  # The canonical storage is readable only through the host group ACL, which a
  # rootless container never carries, so the cell reads a bit-exact copy of the
  # release manifest and the accepted crypto / vn datasets. The reader still
  # verifies the manifest on the copy; the manifest digest is recorded.
  local src=/srv/primus/historical-market-data/storage manifest created dst
  manifest="$src/_primus_metadata/release_manifest.json"
  created="$(python3 -I -c 'import json,sys;print(json.load(open(sys.argv[1]))["created_at"])' "$manifest" | tr -d ':' | cut -c1-15)"
  dst="$SNAPSHOT_ROOT/$created/storage"
  mkdir -p "$dst/_primus_metadata"
  nice -n 10 rsync -a --chmod=D755,F644 "$src/crypto" "$src/vn" "$dst/"
  install -m 644 "$manifest" "$dst/_primus_metadata/release_manifest.json"
  cmp -s "$manifest" "$dst/_primus_metadata/release_manifest.json" || die "manifest copy differs"
  sed -i "s#^PORTAL_HISTORICAL_DATA_DIR=.*#PORTAL_HISTORICAL_DATA_DIR=$dst#" "$ENV_FILE"
  printf 'cell: snapshot %s (manifest sha256 %s)\n' "$dst" "$(sha256sum "$manifest" | cut -c1-64)"
}

cmd_build() {
  local commit; commit="$(cat "$ROOT/.cell-commit")"
  PORTAL_BUILD_COMMIT="$commit" PORTAL_BUILD_DIRTY=false compose build \
    --build-arg PORTAL_HMD_READER_REQUIRED=true control-api-migrate portal-api portal-web roadmap-task-board-api
  PORTAL_BUILD_COMMIT="$commit" compose build control-api
}

record_identity() {
  # Identity of the tested cell (A2 §11.6, §16.2): commit, images, migration, the
  # market-data snapshot digest, the QuantBT engine release and the FEATURE_*
  # flags (boolean values only; nothing else is read from the env file).
  local commit images="" service id image data_dir manifest manifest_sha engine native hmd features
  commit="$(cat "$ROOT/.cell-commit")"
  for service in control-api portal-api quant-worker-py portal-web roadmap-task-board-api portal-postgres portal-nats; do
    id="$(compose ps -q "$service" | head -n1)"; [[ -n "$id" ]] || continue
    image="$(docker inspect -f '{{.Image}}' "$id")"
    images+="$service=$image;"
  done
  data_dir="$(sed -n 's/^PORTAL_HISTORICAL_DATA_DIR=//p' "$ENV_FILE")"
  manifest="$data_dir/_primus_metadata/release_manifest.json"
  manifest_sha="$( [[ -f "$manifest" ]] && sha256sum "$manifest" | cut -c1-64 || echo "")"
  read -r engine native hmd < <(compose exec -T quant-worker-py python -I -c \
    'import importlib.metadata as m; print(*(m.version(p) for p in ("quantbt-engine", "quantbt-native", "primus-historical-market-data")))' 2>/dev/null || echo "- - -")
  features="$(grep -E '^FEATURE_[A-Z0-9_]+=(true|false)$' "$ENV_FILE" | tr '\n' ';')"
  python3 -I - "$IDENTITY_FILE" "$PROJECT" "$commit" "$images" "$(ls "$ROOT/apps/control-api/migrations" | tail -n1)" \
    "$(basename "$(dirname "$data_dir")")" "$manifest_sha" "$engine" "$native" "$hmd" "$features" <<'PY'
import json, sys, datetime
out, project, commit, images, migration, snapshot, manifest_sha, engine, native, hmd, features = sys.argv[1:]
pairs = lambda text: dict(item.split("=", 1) for item in text.split(";") if item)
ident = {
    "project": project, "git_commit": commit,
    "recorded_at_utc": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "images": pairs(images), "last_migration": migration,
    "data_snapshot": {"label": snapshot, "release_manifest_sha256": manifest_sha or None},
    "engine_release": {"quantbt-engine": engine, "quantbt-native": native, "primus-historical-market-data": hmd},
    "features": {key: value == "true" for key, value in pairs(features).items()},
}
with open(out, "w") as handle:
    json.dump(ident, handle, indent=2); handle.write("\n")
PY
  chmod 600 "$IDENTITY_FILE"
  echo "cell: identity recorded in $IDENTITY_FILE"
}

cmd_up() {
  local commit; commit="$(cat "$ROOT/.cell-commit")"
  # A4-D: with the separate worker on, `AI_NATIVE_WORKER_REPLICAS` (1 by default, `cell.sh worker replicas`) sets its replica count.
  local replicas scale=()
  replicas="$(sed -n 's/^AI_NATIVE_WORKER_REPLICAS=//p' "$ENV_FILE")"
  if grep -q '^COMPOSE_PROFILES=.*separate-worker' "$ENV_FILE"; then scale=(--scale "ai-native-worker=${replicas:-1}"); fi
  PORTAL_BUILD_COMMIT="$commit" compose up -d --no-build ${scale[@]+"${scale[@]}"}
  local port; port="$(port_of)"
  curl --fail --silent --show-error --retry 30 --retry-delay 2 --retry-all-errors --max-time 5 -o /dev/null \
    "http://127.0.0.1:$port/api/control/readyz"
  curl --fail --silent --show-error --retry 30 --retry-delay 2 --retry-all-errors --max-time 5 -o /dev/null \
    "http://127.0.0.1:$port/api/ready"
  record_identity
}

cmd_activate() {
  umask 077
  compose run --rm --no-deps control-api-bootstrap \
    node dist/cli/bootstrap.js --file bootstrap-users.yaml --print-one-time-credentials >"$CRED_FILE"
  chmod 600 "$CRED_FILE"
  echo "cell: one-time credentials written to $CRED_FILE (owner-only); nothing printed"
}

cmd_seed() {
  # Labelled identity seed only (A2 §6.4): the researcher joins the admin's
  # personal workspace; nothing in research.* or ai_native.* is written.
  compose exec -T portal-postgres psql -X -v ON_ERROR_STOP=1 -U portal -d portal_control \
    < "$ROOT/upgrade/ai_native_loop/implementation/cell/seed-identities.sql"
  # Workspace ids are not secret; the real lanes read them from the cell home.
  umask 077
  compose exec -T portal-postgres psql -X -At -U portal -d portal_control -c \
    "SELECT coalesce(json_object_agg(u.username, w.workspace_id), '{}') FROM workspaces w JOIN portal_users u ON u.user_id = w.owner_user_id WHERE u.username LIKE 'cell-%'" \
    > "$CELL_HOME/workspaces.json"
  echo "cell: personal workspaces recorded in $CELL_HOME/workspaces.json"
}

cmd_status() {
  compose ps --format 'table {{.Service}}\t{{.Status}}\t{{.Ports}}'
  [[ -f "$IDENTITY_FILE" ]] && cat "$IDENTITY_FILE"
  local port; port="$(port_of)"
  curl -fsS -o /dev/null -w "web :$port -> %{http_code}\n" "http://127.0.0.1:$port/" || true
}

cmd_adapter() {
  # Exactly one provider path is on: the fixture bridge (default) or the
  # scripted test adapter behind the validating boundary (DX-325). Neither is
  # a native provider, so no AI lane PASS comes from this cell (DX-322).
  # In test mode the review fail-first hook (DX-340) names the QE-J05 alphas; it is boot-refused outside TEST_ADAPTER, so fixture clears it.
  # S12-P13 (QE-T076): `off` turns both paths off (no provider at all), for the provider-OFF check.
  local mode="${1:?usage: cell.sh adapter fixture|test|off}" bridge adapter slot hook
  case "$mode" in
    fixture) bridge=true; adapter=false; slot=NATIVE; hook="" ;;
    test) bridge=false; adapter=true; slot=TEST_ADAPTER; hook=qe-j05- ;;
    off) bridge=false; adapter=false; slot=NATIVE; hook="" ;;
    *) die "adapter mode must be fixture, test or off" ;;
  esac
  [[ -f "$ENV_FILE" ]] || die "run cell.sh init first"
  local tmp="$ENV_FILE.new"
  grep -v -E '^(FEATURE_AI_NATIVE_FIXTURE_BRIDGE|FEATURE_AI_NATIVE_PROVIDER_ADAPTER|AI_NATIVE_PROVIDER_ADAPTER_MODE|AI_NATIVE_TEST_ADAPTER_REVIEW_FAIL_FIRST_ALPHA_PREFIX)=' "$ENV_FILE" > "$tmp" || true
  printf 'FEATURE_AI_NATIVE_FIXTURE_BRIDGE=%s\nFEATURE_AI_NATIVE_PROVIDER_ADAPTER=%s\nAI_NATIVE_PROVIDER_ADAPTER_MODE=%s\nAI_NATIVE_TEST_ADAPTER_REVIEW_FAIL_FIRST_ALPHA_PREFIX=%s\n' "$bridge" "$adapter" "$slot" "$hook" >> "$tmp"
  chmod 600 "$tmp" && mv "$tmp" "$ENV_FILE"
  echo "cell: provider slot $slot (fixture bridge $bridge); run cell.sh up to apply"
}

cmd_flag() {
  # One AI Native flag in the owner-only env of this dev cell (e.g. RUN_CANCEL
  # for QF-04-15). A deployment's flags stay an owner decision; this edits the
  # cell only. Apply with `cell.sh up` (control-api is recreated: drain runs first, F12).
  local name="${1:?usage: cell.sh flag FEATURE_AI_NATIVE_<NAME> true|false}" value="${2:?usage: cell.sh flag <name> true|false}"
  [[ "$name" =~ ^FEATURE_AI_NATIVE_[A-Z0-9_]+$ ]] || die "only FEATURE_AI_NATIVE_* flags"
  [[ "$value" == true || "$value" == false ]] || die "value must be true or false"
  [[ -f "$ENV_FILE" ]] || die "run cell.sh init first"
  local tmp="$ENV_FILE.new"
  grep -v -E "^$name=" "$ENV_FILE" > "$tmp" || true
  printf '%s=%s\n' "$name" "$value" >> "$tmp"
  chmod 600 "$tmp" && mv "$tmp" "$ENV_FILE"
  echo "cell: $name=$value; run cell.sh up to apply"
}

cmd_worker() {
  # Where analysis / preview jobs run (S12-P11, A7): `local` = the subprocess runner inside control-api (DX-95), `separate` = the
  # file staging transport (S11-B3) with the `ai-native-worker` service of the overlay (no network, read-only root, own limits).
  # Apply with `cell.sh up` (control-api is recreated: drain runs first, F12).
  local mode="${1:?usage: cell.sh worker local|separate|replicas|takeover|ps|fault}" runner profiles
  case "$mode" in
    replicas|takeover|ps|fault) shift; worker_slot "$mode" "$@"; return ;;
    local) runner=true; profiles="" ;;
    separate) runner=false; profiles=separate-worker ;;
    *) die "worker mode must be local or separate" ;;
  esac
  [[ -f "$ENV_FILE" ]] || die "run cell.sh init first"
  local tmp="$ENV_FILE.new"
  grep -v -E '^(FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER|COMPOSE_PROFILES)=' "$ENV_FILE" > "$tmp" || true
  printf 'FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER=%s\nCOMPOSE_PROFILES=%s\n' "$runner" "$profiles" >> "$tmp"
  chmod 600 "$tmp" && mv "$tmp" "$ENV_FILE"
  if [[ "$mode" == local ]]; then compose --profile separate-worker rm -sf ai-native-worker >/dev/null 2>&1 || true; fi
  echo "cell: analysis worker $mode; run cell.sh up to apply"
}

# A4-D (QA-07, QE-J10) · the two-replica fencing slot: the replica count and the claim fence flag in the cell env (then `up`), the
# replicas with their hostnames (a worker id is `wk-<hostname>-<boot>`), and a labelled dev-cell fault on the one replica that
# carries a worker id (pause = a stale writer that wakes up later; kill = a crash). Only containers of this project's
# `ai-native-worker` service are ever touched.
worker_slot() {
  local action="$1"; shift
  local tmp="$ENV_FILE.new"
  [[ "$action" == ps || "$action" == fault || -f "$ENV_FILE" ]] || die "run cell.sh init first"
  case "$action" in
    replicas)
      local n="${1:?usage: cell.sh worker replicas 1|2}"
      [[ "$n" == 1 || "$n" == 2 ]] || die "replicas must be 1 or 2"
      grep -v -E '^AI_NATIVE_WORKER_REPLICAS=' "$ENV_FILE" > "$tmp" || true
      printf 'AI_NATIVE_WORKER_REPLICAS=%s\n' "$n" >> "$tmp"
      chmod 600 "$tmp" && mv "$tmp" "$ENV_FILE"
      echo "cell: ai-native-worker replicas $n; run cell.sh up to apply" ;;
    takeover)
      local value
      case "${1:?usage: cell.sh worker takeover on|off}" in on) value=true ;; off) value=false ;; *) die "takeover must be on or off" ;; esac
      grep -v -E '^AI_NATIVE_WORKER_TAKEOVER=' "$ENV_FILE" > "$tmp" || true
      printf 'AI_NATIVE_WORKER_TAKEOVER=%s\n' "$value" >> "$tmp"
      chmod 600 "$tmp" && mv "$tmp" "$ENV_FILE"
      echo "cell: claim fence AI_NATIVE_WORKER_TAKEOVER=$value; run cell.sh up to apply (control-api is recreated: drain runs first, F12)" ;;
    ps)
      local name
      for name in $(worker_containers); do
        docker inspect -f "$name {{.Config.Hostname}} {{.State.Status}}" "$name"
      done ;;
    fault)
      local verb="${1:?usage: cell.sh worker fault pause|unpause|kill|start <worker_id>}" id="${2:?usage: cell.sh worker fault <verb> <worker_id>}" name host found=""
      [[ "$verb" =~ ^(pause|unpause|kill|start)$ ]] || die "fault must be pause, unpause, kill or start"
      [[ "$id" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$ ]] || die "not a worker id"
      for name in $(worker_containers); do
        host="$(docker inspect -f '{{.Config.Hostname}}' "$name")"
        if [[ "$id" == "wk-$host-"* ]]; then found="$name"; break; fi
      done
      [[ -n "$found" ]] || die "no ai-native-worker replica carries $id"
      docker "$verb" "$found" >/dev/null
      echo "cell: labelled dev-cell fault: $verb $found (worker $id)" ;;
  esac
}

worker_containers() {
  docker ps -a --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.service=ai-native-worker" --format '{{.Names}}' | sort
}

cmd_ttl() {
  # The question card TTL of this dev cell (AI_NATIVE_INTERACTION_TTL_MS, S11-K2; the config default is 24 h): a short TTL for the
  # S12-P12 expiry run (QE-T054), then back to 86400000. A deployment's TTL stays an owner decision; this edits the cell only.
  # Apply with `cell.sh up` (control-api is recreated: drain runs first, F12).
  local ms="${1:?usage: cell.sh ttl <ms>}"
  [[ "$ms" =~ ^[0-9]{1,10}$ ]] && (( ms <= 2678400000 )) || die "ttl must be 0..2678400000 ms"
  [[ -f "$ENV_FILE" ]] || die "run cell.sh init first"
  local tmp="$ENV_FILE.new"
  grep -v -E '^AI_NATIVE_INTERACTION_TTL_MS=' "$ENV_FILE" > "$tmp" || true
  printf 'AI_NATIVE_INTERACTION_TTL_MS=%s\n' "$ms" >> "$tmp"
  chmod 600 "$tmp" && mv "$tmp" "$ENV_FILE"
  echo "cell: question card TTL ${ms} ms; run cell.sh up to apply"
}

cmd_runtime() {
  # The no-restart off switch (DX-344): creating the file turns AI Native off for every route and background pass, removing it turns
  # it back on; control-api keeps running, so a QuantBT run in flight keeps posting progress (the env flag needs a restart, F12).
  case "${1:-}" in
    off) compose exec -T control-api sh -c 'touch /var/lib/ai-native/.runtime-off' ;;
    on) compose exec -T control-api sh -c 'rm -f /var/lib/ai-native/.runtime-off' ;;
    *) die "usage: cell.sh ai-native off|on" ;;
  esac
  echo "cell: AI Native runtime switch ${1}"
}

cmd_index() {
  # The New Run setup offers a profile only for a symbol/timeframe whose bars
  # are indexed (SYMBOL_TIMEFRAME_COVERAGE_NOT_PUBLISHED otherwise). The index
  # is the operator step of portal-api's own builder, run inside the cell's
  # portal-api container; it writes only the cell's artifact volume.
  local start="${INDEX_START:-2024-01-01T00:00:00Z}" end="${INDEX_END:-2026-08-14T00:00:00Z}"
  compose exec -T portal-api python -m portal_api.services.enrich_dataset_catalog \
    --symbol BTCUSDT --symbol ETHUSDT --timeframe 1h --timeframe 4h \
    --start "$start" --end-exclusive "$end" --partition-span --apply
}

cmd_down() { compose down; }

cmd_teardown() {
  compose down
  local volumes; volumes="$(docker volume ls -q --filter "label=com.docker.compose.project=$PROJECT")"
  # shellcheck disable=SC2086
  [[ -z "$volumes" ]] || docker volume rm $volumes
  echo "cell: removed project $PROJECT and its volumes"
}

case "${1:-}" in
  init) cmd_init ;;
  export) shift; cmd_export "$@" ;;
  snapshot) cmd_snapshot ;;
  build) cmd_build ;;
  up) cmd_up ;;
  activate) cmd_activate ;;
  seed) cmd_seed ;;
  adapter) shift; cmd_adapter "$@" ;;
  index) cmd_index ;;
  flag) shift; cmd_flag "$@" ;;
  ai-native) shift; cmd_runtime "$@" ;;
  worker) shift; cmd_worker "$@" ;;
  ttl) shift; cmd_ttl "$@" ;;
  status) cmd_status ;;
  identity) record_identity ;;
  down) cmd_down ;;
  teardown) cmd_teardown ;;
  compose) shift; compose "$@" ;;
  *) sed -n '2,24p' "$0"; exit 2 ;;
esac
