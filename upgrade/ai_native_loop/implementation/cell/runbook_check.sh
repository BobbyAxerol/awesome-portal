#!/usr/bin/env bash
# Runbook check of the AI Native dev cell (S12-P11, A2 QE-T104): runs the
# read-only commands of cell/README.md from `/`, checks the runbook names no
# sudo and no personal home path, and writes the result (no secret) to
# $AI_NATIVE_CELL_HOME/receipts/runbook-check/<commit12>.txt (mode 600).
#
#   bash runbook_check.sh <commit12>
set -uo pipefail
CELL="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HOME_DIR="${AI_NATIVE_CELL_HOME:-$HOME/.config/ai-native-cell}"
commit12="${1:?commit12}"
out_dir="$HOME_DIR/receipts/runbook-check"
mkdir -p "$out_dir" && chmod 700 "$out_dir"
out="$out_dir/$commit12.txt"
umask 077
{
  echo "commit12=$commit12 cwd=/ user=$(id -un) sudo_used=no"
  cd /
  bash "$CELL/cell.sh" >/dev/null 2>&1; echo "help rc=$? (2 = usage printed)"
  bash "$CELL/cell.sh" status >/dev/null 2>&1; echo "status rc=$?"
  python3 -I "$CELL/identities.py" check >/dev/null 2>&1; echo "identities check rc=$?"
  python3 -I "$CELL/secret_scan.py" "$commit12" > /dev/null 2>&1; echo "secret_scan rc=$? $(grep -h '^sources_with_hits_by_kind=' "$HOME_DIR/receipts/secret-scan/$commit12.txt")"
  echo "runbook sudo lines=$(grep -c 'sudo ' "$CELL/README.md" | tr -d ' ')"
  echo "runbook /home/ lines=$(grep -c '/home/' "$CELL/README.md" | tr -d ' ')"
  echo "cell.sh /home/ lines=$(grep -c '/home/' "$CELL/cell.sh" | tr -d ' ')"
  echo "cell.sh hard-coded \$HOME paths without an override=$(grep -nE '\$HOME/' "$CELL/cell.sh" | grep -vc ':-\$HOME' | tr -d ' ')"
} > "$out"
cat "$out"
