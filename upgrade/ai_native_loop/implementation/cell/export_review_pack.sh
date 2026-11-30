#!/usr/bin/env bash
# Review pack + raw evidence access record of an AI Native closing (A4 §10; packet A4-E). Step 3 of "Closing from a clean
# checkout" (cell/README.md). The pack is what may leave the host (a CI artifact, a hand-off folder); the raw receipts,
# traces and logs never do.
#
#   bash export_review_pack.sh <receipt-dir> <out-dir> [--run-dir DIR] [--retention TEXT] [--no-traces]
#
#   <receipt-dir>   a receipt directory of one commit: $AI_NATIVE_CELL_HOME/receipts/<commit12> (or a copy of it)
#   <out-dir>       a new (or empty) directory; created with mode 700
#   --run-dir DIR   the closing_run.sh run directory (summary, steps, plan, run_identity, lane comparisons, logs)
#   --retention T   the retention line written into raw_evidence_access.json
#   --no-traces     keep the attempt index and screenshots, leave the traces out (named in the manifest)
#
# What goes where, what is refused and how it is redacted: cell/review_pack.py. After the copy the pack is scanned
# twice: review_pack.py's secret shapes, then `leak_scan.py --dir` with the cell's own secret values (read from the
# owner-only cell home; nothing secret is printed). A hit fails the export and the pack is emptied.
# Refused outright: a receipt dir that is (or contains) the cell home or a home directory, or an out-dir inside the
# receipt dir.
# Exit codes: 0 pack written and both scans clean · 1 a scan hit (pack emptied) or a copy failure · 2 usage / refused.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
usage() { sed -n '2,22p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit "${1:-2}"; }
die() { echo "export_review_pack: $*" >&2; exit "${2:-2}"; }

src=""; dst=""; extra=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help) usage 0 ;;
    --run-dir) extra+=(--run-dir "${2:?--run-dir DIR}"); shift 2 ;;
    --retention) extra+=(--retention "${2:?--retention TEXT}"); shift 2 ;;
    --no-traces) extra+=(--no-traces); shift ;;
    -*) die "unknown option $1" ;;
    *) if [[ -z "$src" ]]; then src="$1"; elif [[ -z "$dst" ]]; then dst="$1"; else die "unexpected argument $1"; fi; shift ;;
  esac
done
[[ -n "$src" && -n "$dst" ]] || usage
[[ -d "$src" ]] || die "no receipt directory $src"
src="$(cd "$src" && pwd -P)"
cell_home="$(cd "${AI_NATIVE_CELL_HOME:-$HOME/.config/ai-native-cell}" 2>/dev/null && pwd -P || echo /nonexistent)"
home="$(cd "$HOME" && pwd -P)"
case "$src/" in "$cell_home/"|"$home/") die "$src is the cell home or a home directory, not a receipt directory" ;; esac
case "$cell_home/" in "$src/"*) die "$src contains the cell home" ;; esac
for f in cell.env identities.json one-time-credentials.txt control-api-secrets; do
  [[ ! -e "$src/$f" ]] || die "$src holds $f: that is a cell home, not a receipt directory"
done
[[ ! -e "$dst" || -z "$(ls -A "$dst")" ]] || die "$dst exists and is not empty"
mkdir -p "$dst" && chmod 700 "$dst"
dst="$(cd "$dst" && pwd -P)"
case "$dst/" in "$src/"*) die "the pack may not sit inside the receipt directory" ;; esac
umask 077

python3 -I "$HERE/review_pack.py" "$src" "$dst" ${extra[@]+"${extra[@]}"} || exit 1
set +e
python3 -I "$HERE/leak_scan.py" --dir "$dst" > "$dst/leak_scan.txt.tmp"
scan_rc=$?
set -e
head -1 "$dst/leak_scan.txt.tmp"
if [[ $scan_rc -ne 0 ]]; then
  # names and counts only; then nothing of the pack is left to upload by mistake
  hits="$(grep -c '^hit ' "$dst/leak_scan.txt.tmp" || true)"
  find "$dst" -mindepth 1 -delete
  echo "export_review_pack: REJECTED, leak_scan found cell secret values or secret shapes in $hits pack file(s); the pack was removed" >&2
  exit 1
fi
mv "$dst/leak_scan.txt.tmp" "$dst/leak_scan.txt"
python3 -I - "$dst" <<'PY'
import hashlib, json, os, sys
pack = sys.argv[1]
digests = json.load(open(os.path.join(pack, "digests.json")))
digests["leak_scan.txt"] = hashlib.sha256(open(os.path.join(pack, "leak_scan.txt"), "rb").read()).hexdigest()
with open(os.path.join(pack, "digests.json"), "w") as handle:
    json.dump(dict(sorted(digests.items())), handle, indent=2, sort_keys=True)
    handle.write("\n")
PY
echo "export_review_pack: pack $dst (digests.json, pack_manifest.json, raw_evidence_access.json); both scans clean"
