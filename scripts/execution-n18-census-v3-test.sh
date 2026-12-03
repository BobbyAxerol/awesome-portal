#!/usr/bin/env bash
# N18 census v3 (v2 plus the two derived Paper publication views) gate; source-dark only, v1 and v2 files untouched.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONTRACTS="${ROOT_DIR}/services/portal-execution-edge-rs/contracts"
CONTRACT_DIR="${CONTRACTS}/manager-surface-census-v3"
E1_DIR="${CONTRACTS}/maximum-data-return-v3"

python3 -B -c "import ast,sys; ast.parse(open(sys.argv[1]).read())" "${ROOT_DIR}/scripts/execution-n18-census-v3.py"
python3 -m json.tool "${CONTRACT_DIR}/manager-surface-census.v3.schema.json" >/dev/null
python3 -m json.tool "${CONTRACT_DIR}/manager-surface-census.v3.json" >/dev/null
python3 -m json.tool "${E1_DIR}/E1_CAPTURE_PROVENANCE.json" >/dev/null
python3 -B "${ROOT_DIR}/scripts/execution-n18-census-v3.py" --verify

(cd "${CONTRACT_DIR}" && sha256sum -c MANIFEST.sha256)
(cd "${E1_DIR}" && sha256sum -c MANIFEST.sha256)

# v1 and v2 are frozen: their manifests must still verify byte for byte.
(cd "${CONTRACTS}/manager-surface-census-v2" && sha256sum -c MANIFEST.sha256)
(cd "${CONTRACTS}/maximum-data-return-v2" && sha256sum -c MANIFEST.sha256)

if grep -Eiq '(-----BEGIN|postgres(ql)?://|redis://|authorization:[[:space:]]*bearer|x-admin-token:)' \
  "${CONTRACT_DIR}/manager-surface-census.v3.json" \
  "${E1_DIR}/E1_CAPTURE_PROVENANCE.json" \
  "${E1_DIR}/DATABASE_RELATION_CENSUS.csv"; then
  echo "N18 census v3 contains secret-shaped material" >&2
  exit 1
fi

printf 'N18 census v3 gate passed.\n'
