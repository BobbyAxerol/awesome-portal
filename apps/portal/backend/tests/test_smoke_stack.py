from __future__ import annotations

from pathlib import Path


REPO_ROOT = Path(__file__).resolve().parents[4]
SMOKE_SCRIPT = REPO_ROOT / "scripts" / "smoke-stack.sh"
COMPOSE_PATHS = (
    REPO_ROOT / "compose.yaml",
    REPO_ROOT / "deploy" / "compose.production.stable-runtime.yaml",
)
MINIO_IMAGE = (
    "coollabsio/minio@"
    "sha256:69b55a1c1c5dc285ce04db96689f5b2102317fc77a50680a1874ca6efd1c87f9"
)


def test_smoke_builds_shared_image_producers_before_starting_services() -> None:
    script = SMOKE_SCRIPT.read_text(encoding="utf-8")

    assert "for service in portal-api roadmap-task-board-api portal-web control-api; do" in script
    assert '"${COMPOSE[@]}" build "${service}"' in script
    assert '"${COMPOSE[@]}" up --detach --no-build' in script
    assert '"${COMPOSE[@]}" up --detach --build' not in script


def test_compose_pins_the_available_minio_oci_index_everywhere() -> None:
    for compose_path in COMPOSE_PATHS:
        content = compose_path.read_text(encoding="utf-8")
        assert f"image: {MINIO_IMAGE}" in content
        assert "image: minio/minio:" not in content
        assert "image: quay.io/minio/minio@" not in content
