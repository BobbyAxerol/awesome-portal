"""S12-A3 W2B · F12 (A3 §11.5): a short Control API restart does not lose an admitted run.

The worker's two posts that used to give up at once are bounded here:

* the P05 receipt post (``ResearchRetainedReceiptClient._post``) retries a
  transport failure inside one outage window, never an HTTP answer, and
  retries a failure after the bytes left only for the operations Control API
  replays by the receipt identity (``reserve``, ``seal``);
* the P11 start acknowledgement waits through an outage longer than the
  stale-lease race window, keeps the local lease alive while it waits, and
  still gives up at the outage bound.

A crash that cannot be resumed is not covered here: Control API's lease sweep
ends it LOST_LEASE → RETRY_WAIT / FAILED (``research-a3w2b-restart.db.spec.ts``).
"""

from __future__ import annotations

import asyncio
import io
import json
import socket
import urllib.error
from pathlib import Path
from types import SimpleNamespace

import pytest

from portal_api.services import research_progress_relay as relay_module
from portal_api.services import research_retained_receipt as receipt_module
from portal_api.services.research_progress import ResearchProgressJournal
from portal_api.services.research_progress_relay import ResearchProgressRelay
from portal_api.services.research_retained_receipt import (
    ResearchRetainedReceiptClient,
    ResearchRetainedReceiptError,
)
from portal_api.workers import durable_worker as worker_module
from portal_api.workers.durable_worker import _await_start_acknowledged, _flush_terminal_progress


class _Response:
    def __init__(self, body: dict, status: int = 200) -> None:
        self.status = status
        self._raw = json.dumps(body).encode("utf-8")

    def __enter__(self) -> "_Response":
        return self

    def __exit__(self, *_exc: object) -> None:
        return None

    def read(self, limit: int) -> bytes:
        return self._raw[:limit]


class _Clock:
    """Virtual time: ``sleep`` advances ``monotonic``; nothing really waits."""

    def __init__(self) -> None:
        self.now = 1_000.0
        self.slept: list[float] = []

    def monotonic(self) -> float:
        return self.now

    def sleep(self, seconds: float) -> None:
        self.slept.append(seconds)
        self.now += seconds


def _refused() -> urllib.error.URLError:
    return urllib.error.URLError(ConnectionRefusedError(111, "Connection refused"))


def _http(code: int, problem: str) -> urllib.error.HTTPError:
    body = io.BytesIO(json.dumps({"error": {"code": problem}}).encode("utf-8"))
    return urllib.error.HTTPError("http://control-api:4000/x", code, "refused", {}, body)


@pytest.fixture()
def clock(monkeypatch: pytest.MonkeyPatch) -> _Clock:
    value = _Clock()
    monkeypatch.setattr(receipt_module, "_monotonic", value.monotonic)
    monkeypatch.setattr(receipt_module, "_sleep", value.sleep)
    return value


def _client() -> ResearchRetainedReceiptClient:
    return ResearchRetainedReceiptClient(endpoint="http://control-api:4000", secret="p05-test-principal-secret")


def _scripted(monkeypatch: pytest.MonkeyPatch, script: list[object]) -> list[tuple[str, bytes]]:
    """urlopen answers from ``script`` in order: an exception is raised, a dict is a 200 body."""
    sent: list[tuple[str, bytes]] = []

    def urlopen(request, timeout):  # noqa: ANN001 -- urllib's own signature
        sent.append((request.full_url, request.data))
        step = script.pop(0)
        if isinstance(step, BaseException):
            raise step
        return _Response(step)

    monkeypatch.setattr(receipt_module.urllib.request, "urlopen", urlopen)
    return sent


RESERVED = {"schema_version": "research.artifact-reservation.v1", "artifact_id": "rart_x", "artifact_revision": 1,
            "state": "WRITING", "replayed": False}


# --------------------------------------------------------------- P05 receipt post


def test_refused_connect_is_retried_with_the_same_identity_until_control_api_is_back(monkeypatch, clock) -> None:
    sent = _scripted(monkeypatch, [_refused(), _refused(), _refused(), RESERVED])
    assert _client()._post("reserve", {"artifact_id": "rart_x", "lease_epoch": 1}) == RESERVED
    assert len(sent) == 4
    # The retried post is the same bytes: Control API keys its replay on them.
    assert len({body for _url, body in sent}) == 1
    assert clock.slept == [0.5, 1.0, 2.0]


def test_an_unresolved_name_during_a_container_recreate_is_retried(monkeypatch, clock) -> None:
    gone = urllib.error.URLError(socket.gaierror(-2, "Name or service not known"))
    sent = _scripted(monkeypatch, [gone, RESERVED])
    assert _client()._post("reserve", {"artifact_id": "rart_x"}) == RESERVED
    assert len(sent) == 2


def test_a_refused_connect_is_bounded_and_ends_as_the_existing_terminal_error(monkeypatch, clock) -> None:
    sent = _scripted(monkeypatch, [_refused() for _ in range(64)])
    with pytest.raises(ResearchRetainedReceiptError, match="P05 private authority is unavailable"):
        _client()._post("seal", {"artifact_id": "rart_x"})
    # One outage window, never an unbounded loop: well inside the 90 s P06 lease.
    assert sum(clock.slept) <= receipt_module._OUTAGE_WINDOW_SECONDS
    assert sum(clock.slept) >= receipt_module._OUTAGE_WINDOW_SECONDS - 5.0
    assert len(sent) == len(clock.slept) + 1
    assert max(clock.slept) <= 5.0


@pytest.mark.parametrize("code,problem", [(409, "RESEARCH_ARTIFACT_FENCE_REJECTED"), (400, "RESEARCH_PROGRESS_INVALID"),
                                          (503, "RESEARCH_PROGRESS_UNAVAILABLE")])
def test_an_http_answer_is_a_decision_and_is_never_retried(monkeypatch, clock, code: int, problem: str) -> None:
    sent = _scripted(monkeypatch, [_http(code, problem), RESERVED])
    with pytest.raises(ResearchRetainedReceiptError, match=f"P05 reserve was refused \\({code} {problem}\\)"):
        _client()._post("reserve", {"artifact_id": "rart_x"})
    assert len(sent) == 1
    assert clock.slept == []


@pytest.mark.parametrize("lost", [TimeoutError("timed out"), ConnectionResetError(104, "reset by peer"),
                                  urllib.error.URLError(ConnectionResetError(104, "reset by peer"))])
def test_a_lost_answer_is_retried_only_for_operations_control_api_replays(monkeypatch, clock, lost) -> None:
    sent = _scripted(monkeypatch, [lost, {"schema_version": "research.artifact-seal.v1", "sealed": True, "replayed": True}])
    assert _client()._post("seal", {"artifact_id": "rart_x"})["replayed"] is True
    assert len(sent) == 2
    # A companion batch is not in the replay-proven set: an ambiguous failure stays terminal.
    sent = _scripted(monkeypatch, [lost, RESERVED])
    with pytest.raises(ResearchRetainedReceiptError, match="P05 private authority is unavailable"):
        _client()._post("fixed-replay/batches", {"artifact_id": "rart_x"})
    assert len(sent) == 1


def _request():
    return SimpleNamespace(
        workspace_id="ws_f12", run_id="rrun_f12", job_id="rjob_f12", worker_attempt_id="rwa_f12", lease_epoch=1,
        research=SimpleNamespace(
            is_final_audit=False, qualification_binding=None, alpha_version_id="av_f12",
            adapter_contract_digest="a" * 64, requested_spec_digest="b" * 64,
            effective_spec_digest="c" * 64, dataset_binding_digest="d" * 64,
        ),
    )


def test_retain_across_a_restart_reserves_and_seals_exactly_once(tmp_path: Path, monkeypatch, clock) -> None:
    """Control API is down at reserve, then loses the seal answer: one reservation, one seal, the same digest."""
    authority: dict[str, dict] = {}
    applied: list[str] = []
    script = iter(["DOWN", "DOWN", "UP", "APPLY_THEN_LOSE", "UP"])

    def urlopen(request, timeout):  # noqa: ANN001
        operation = request.full_url.rsplit("/", 1)[-1]
        body = json.loads(request.data)
        step = next(script)
        if step == "DOWN":
            raise _refused()
        row = authority.setdefault(body["artifact_id"], {})
        if operation == "reserve":
            replayed = "revision" in row
            row.setdefault("revision", 1)
            if not replayed:
                applied.append("reserve")
            answer = {"schema_version": "research.artifact-reservation.v1", "artifact_id": body["artifact_id"],
                      "artifact_revision": row["revision"], "state": "WRITING", "replayed": replayed}
        else:
            replayed = row.get("manifest_digest") == body["manifest_digest"]
            if not replayed:
                assert "manifest_digest" not in row, "a second, different seal would be a duplicate"
                row["manifest_digest"] = body["manifest_digest"]
                applied.append("seal")
            answer = {"schema_version": "research.artifact-seal.v1", "sealed": True, "replayed": replayed}
        if step == "APPLY_THEN_LOSE":
            raise TimeoutError("the answer was lost in the restart")
        return _Response(answer)

    monkeypatch.setattr(receipt_module.urllib.request, "urlopen", urlopen)
    digest = _client().retain(request=_request(), receipt={"schema_version": "f12", "engine": {"bars": 3}},
                              artifact_root=tmp_path, fence_validator=lambda fence: True)
    assert len(digest) == 64
    assert applied == ["reserve", "seal"]
    assert len(authority) == 1


# ------------------------------------------------------------- P11 start acknowledgement


class _OutageRelay:
    """A relay whose Control API is unreachable for ``down`` flushes, then refuses ``refused`` more, then accepts."""

    def __init__(self, *, down: int = 0, refused: int = 0) -> None:
        self.down, self.refused, self.calls = down, refused, 0
        self.last_flush_unreachable = False

    async def flush(self) -> bool:
        self.calls += 1
        if self.calls <= self.down:
            self.last_flush_unreachable = True
            return False
        self.last_flush_unreachable = False
        return self.calls > self.down + self.refused


def _virtual_asyncio_time() -> tuple[_Clock, dict]:
    value = _Clock()

    async def sleep(seconds: float) -> None:
        value.sleep(seconds)

    return value, {"monotonic": value.monotonic, "sleep": sleep}


def test_start_ack_waits_out_a_control_api_restart_longer_than_the_race_window() -> None:
    clock, timing = _virtual_asyncio_time()
    relay = _OutageRelay(down=120)  # 120 × 0.25 s = 30 s unreachable: J10's restart outlived the 15 s window
    kept: list[float] = []
    assert asyncio.run(_await_start_acknowledged(relay, keepalive=lambda: kept.append(clock.now), **timing)) is True
    assert relay.calls == 121
    # The local lease (60 s) is refreshed while the worker waits, so a redelivery cannot reclaim it.
    assert len(kept) >= 5
    assert all(later - earlier <= 5.0 + 1e-9 for earlier, later in zip([1_000.0, *kept], kept))


def test_start_ack_outage_is_bounded() -> None:
    clock, timing = _virtual_asyncio_time()
    relay = _OutageRelay(down=10_000)
    assert asyncio.run(_await_start_acknowledged(relay, keepalive=lambda: None, **timing)) is False
    assert worker_module.START_ACK_OUTAGE_WINDOW_SECONDS <= clock.now - 1_000.0 <= worker_module.START_ACK_OUTAGE_WINDOW_SECONDS + 0.5


def test_start_ack_refusal_keeps_the_stale_lease_race_window() -> None:
    clock, timing = _virtual_asyncio_time()
    relay = _OutageRelay(refused=10_000)  # Control API answers, and keeps refusing: not an outage
    assert asyncio.run(_await_start_acknowledged(relay, **timing)) is False
    assert worker_module.START_ACK_WINDOW_SECONDS <= clock.now - 1_000.0 < worker_module.START_ACK_WINDOW_SECONDS + 1.0


def _journal(tmp_path: Path) -> ResearchProgressJournal:
    return ResearchProgressJournal(tmp_path / "durable", run_id="run_f12", attempt_id="ra_f12", lease_epoch=3,
                                   planned_trials=1)


@pytest.mark.parametrize("failure,unreachable", [
    (_refused(), True),
    (TimeoutError("timed out"), True),
    (_http(409, "RESEARCH_PROGRESS_STALE_LEASE"), False),
])
def test_relay_tells_an_outage_from_a_refusal(tmp_path: Path, monkeypatch, failure, unreachable: bool) -> None:
    journal = _journal(tmp_path)
    journal.emit("run_started")
    relay = ResearchProgressRelay(journal=journal, job_id="job_f12", workspace_id="ws_f12",
                                  endpoint="http://control-api:4000", secret="x" * 32)

    def urlopen(request, timeout):  # noqa: ANN001
        raise failure

    async def inline_to_thread(function, /, *args, **kwargs):  # noqa: ANN001 -- see test_research_progress.py
        return function(*args, **kwargs)

    monkeypatch.setattr(relay_module.urllib.request, "urlopen", urlopen)
    monkeypatch.setattr(relay_module.asyncio, "to_thread", inline_to_thread)
    assert relay.last_flush_unreachable is False
    assert asyncio.run(relay.flush()) is False
    assert relay.last_flush_unreachable is unreachable


# ------------------------------------------------------------- A3 closing: the terminal event (qe-a3w2b-restart-run)


def test_terminal_flush_waits_out_a_control_api_restart() -> None:
    clock, timing = _virtual_asyncio_time()
    relay = _OutageRelay(down=56)  # 56 × 0.25 s = 14 s: the cell's control-api restart that swallowed run_completed
    assert asyncio.run(_flush_terminal_progress(relay, **timing)) is True
    assert relay.calls == 57


def test_terminal_flush_outage_is_bounded() -> None:
    clock, timing = _virtual_asyncio_time()
    relay = _OutageRelay(down=10_000)
    assert asyncio.run(_flush_terminal_progress(relay, **timing)) is False
    assert worker_module.START_ACK_OUTAGE_WINDOW_SECONDS <= clock.now - 1_000.0 <= worker_module.START_ACK_OUTAGE_WINDOW_SECONDS + 0.5


def test_terminal_flush_does_not_wait_on_a_refusal() -> None:
    clock, timing = _virtual_asyncio_time()
    relay = _OutageRelay(refused=10_000)
    assert asyncio.run(_flush_terminal_progress(relay, **timing)) is False
    assert relay.calls == 1
