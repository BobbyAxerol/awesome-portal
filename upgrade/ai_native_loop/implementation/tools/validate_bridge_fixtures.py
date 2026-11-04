#!/usr/bin/env python3
"""Validate provider-bridge fixtures against the v1 JSON Schemas (stdlib only).

status: PROPOSED · PENDING_BOBBY_BASELINE. Run: python3 -I validate_fixtures.py [bridge_dir]
S11-K3 (contract candidate 1.1.0-proposed, PROVIDER_BRIDGE_CONTRACT_V1_1_0_PROPOSED.md):
the four CI-12 error transcripts (provider_unavailable, context_too_large,
capability_unsupported, auth_revoked) and the BR-118 candidate pull_refused
are canonical cases with their own expectations; a new transcript rule says a
`turn.completed AWAITING_TOOL_RESULTS` names only tool calls of its attempt.

What it checks
  1. Schema: a small JSON Schema 2020-12 subset interpreter (type, const, enum,
     required, properties, additionalProperties, items, min/maxItems,
     min/maxLength, pattern, minimum, oneOf, not, $ref, format date-time).
     A schema that uses any other keyword fails loudly, so nothing is skipped.
  2. Transcript rules: request first; sequence contiguous per turn+attempt with
     byte-identical replay only after a resume request; one tool result per
     tool_call_id; interaction reply matches the requested revision; a terminal
     event closes the transcript; usage reconciled by provider request +
     revision (never summed per usage.updated); input arithmetic holds.
  3. Per-case expectations for the nine V11 §9.7 transcripts and six §9.8 cache cases.
  4. Native usage samples: field names restricted to V11 §14.9; a reference
     mapping reproduces the expected canonical receipt.
  5. Negative probes: hand-made bad documents must be rejected.
  6. No secret-like strings in any fixture.
Exit 0 when everything passes, 1 otherwise.
"""
from __future__ import annotations

import copy
import json
import os
import re
import sys
from typing import Any

SUPPORTED = {
    "$schema", "$id", "$defs", "$ref", "$comment", "title", "description", "examples", "default",
    "type", "const", "enum", "required", "properties", "additionalProperties", "items",
    "minItems", "maxItems", "minLength", "maxLength", "pattern", "minimum", "maximum",
    "oneOf", "not", "format",
}
DATE_TIME = re.compile(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$")

SCHEMA_FOR_VERSION = {
    "ai_native.agent_bridge.request.v1": "request.v1.json",
    "ai_native.agent_bridge.event.v1": "event.v1.json",
    "ai_native.agent_bridge.error.v1": "error.v1.json",
    "ai_native.agent_bridge.capabilities.v1": "capabilities.v1.json",
    "ai_native.context_delivery_plan.v1": "context_delivery_plan.v1.json",
    "ai_native.agent_bridge.usage_receipt.v1": "usage_receipt.v1.json",
    "ai_native.agent_bridge.tool_result.v1": "tool_result.v1.json",
    "ai_native.agent_bridge.interaction_result.v1": "interaction_result.v1.json",
}
TRANSCRIPT_CASES = ["plain_text", "read_tool", "read_evidence", "write_proposal", "question_reply", "cancel",
                    "timeout", "quota", "malformed_tool", "reconnect",
                    # S11-K3: CI-12 error transcripts (1.0.0 codes) and the BR-118 candidate clause (1.1.0-proposed).
                    "provider_unavailable", "context_too_large", "capability_unsupported", "auth_revoked", "pull_refused"]
# S11-K3 (BR-118, candidate §6.2): the bridge error an adapter ends the turn with after a refused content pull.
PULL_REFUSAL_ERRORS = {("CONTEXT_TOO_LARGE", "SHRINK_CONTEXT", True), ("CANCELLED", "NONE", False),
                       ("CAPABILITY_UNSUPPORTED", "WAIT_USER", False), ("CAPABILITY_UNSUPPORTED", "NONE", False)}
CACHE_CASES = ["NO_CACHE_SUPPORT", "USAGE_NOT_REPORTED", "COLD_WRITE", "PARTIAL_READ", "WARM_READ",
               "CACHE_OPTION_REJECTED"]
NATIVE_FIELDS = {
    "openai_shaped": {"cached_tokens", "cache_write_tokens"},
    "claude_shaped": {"input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"},
    "deepseek_shaped": {"prompt_cache_hit_tokens", "prompt_cache_miss_tokens"},
}
BLOCK_RANK = {"TRUSTED_POLICY": 0, "TRUSTED_RUNTIME_REFERENCE": 1, "APPROVED_SKILL": 2,
              "UNTRUSTED_REFERENCE_DATA": 3, "CURRENT_TASK_DATA": 4}
SECRET_PATTERNS = [
    ("PRIVATE_KEY_BLOCK", re.compile(r"-----BEGIN ([A-Z]+ )*PRIVATE KEY-----")),
    ("OPENAI_STYLE_KEY", re.compile(r"\bsk-(proj-)?[A-Za-z0-9_-]{20,}")),
    ("ANTHROPIC_STYLE_KEY", re.compile(r"\bsk-ant-[A-Za-z0-9_-]{10,}")),
    ("AWS_ACCESS_KEY", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("GITHUB_TOKEN", re.compile(r"\b(ghp|gho|ghs|ghu)_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{20,}")),
    ("BEARER_LITERAL", re.compile(r"Bearer [A-Za-z0-9._~+/=-]{24,}")),
    ("JSON_SECRET_LITERAL", re.compile(r'"(api_key|apiKey|access_token|refresh_token|client_secret|password|session_token|cookie)"\s*:\s*"[^"<>{}$]{8,}"')),
]
TERMINAL = {"turn.failed", "turn.cancelled"}


# --------------------------------------------------------------------------- schema subset

class Store:
    def __init__(self, directory: str):
        self.docs: dict[str, Any] = {}
        for name in sorted(os.listdir(directory)):
            if name.endswith(".v1.json"):
                with open(os.path.join(directory, name), "r", encoding="utf-8") as handle:
                    self.docs[name] = json.load(handle)
        self.problems = [p for name, doc in self.docs.items() for p in self._audit(doc, name)]

    def _audit(self, node: Any, where: str) -> list[str]:
        out: list[str] = []
        if isinstance(node, dict):
            for key, value in node.items():
                if key in ("properties", "$defs"):
                    for sub, schema in value.items():
                        out += self._audit(schema, "%s/%s/%s" % (where, key, sub))
                elif key in ("items", "additionalProperties", "not"):
                    if isinstance(value, dict):
                        out += self._audit(value, where + "/" + key)
                elif key == "oneOf":
                    for i, schema in enumerate(value):
                        out += self._audit(schema, "%s/oneOf/%d" % (where, i))
                elif key not in SUPPORTED:
                    out.append("%s: unsupported keyword %r" % (where, key))
        return out

    def resolve(self, ref: str, base: str) -> tuple[Any, str]:
        doc_name, _, pointer = ref.partition("#")
        doc_name = os.path.basename(doc_name) if doc_name else base
        node = self.docs[doc_name]
        for part in [p for p in pointer.split("/") if p]:
            node = node[part.replace("~1", "/").replace("~0", "~")]
        return node, doc_name


def _type_ok(value: Any, typ: str) -> bool:
    return {
        "object": isinstance(value, dict),
        "array": isinstance(value, list),
        "string": isinstance(value, str),
        "integer": isinstance(value, int) and not isinstance(value, bool),
        "number": isinstance(value, (int, float)) and not isinstance(value, bool),
        "boolean": isinstance(value, bool),
        "null": value is None,
    }[typ]


def _jeq(a: Any, b: Any) -> bool:
    if isinstance(a, bool) or isinstance(b, bool):
        return type(a) is type(b) and a == b
    return a == b


def validate(value: Any, schema: Any, store: Store, base: str, path: str = "$") -> list[str]:
    if schema is True:
        return []
    if schema is False:
        return ["%s: rejected by false schema" % path]
    errors: list[str] = []
    if "$ref" in schema:
        target, target_base = store.resolve(schema["$ref"], base)
        errors += validate(value, target, store, target_base, path)
    if "type" in schema:
        types = schema["type"] if isinstance(schema["type"], list) else [schema["type"]]
        if not any(_type_ok(value, t) for t in types):
            return errors + ["%s: expected type %s" % (path, "|".join(types))]
    if "const" in schema and not _jeq(value, schema["const"]):
        errors.append("%s: expected const %r" % (path, schema["const"]))
    if "enum" in schema and not any(_jeq(value, option) for option in schema["enum"]):
        errors.append("%s: %r not in enum" % (path, value))
    if isinstance(value, dict):
        for key in schema.get("required", []):
            if key not in value:
                errors.append("%s: missing required %r" % (path, key))
        props = schema.get("properties", {})
        for key, sub in value.items():
            if key in props:
                errors += validate(sub, props[key], store, base, "%s.%s" % (path, key))
            elif "additionalProperties" in schema:
                extra = schema["additionalProperties"]
                if extra is False:
                    errors.append("%s: unexpected property %r" % (path, key))
                elif isinstance(extra, dict):
                    errors += validate(sub, extra, store, base, "%s.%s" % (path, key))
    if isinstance(value, list):
        if "minItems" in schema and len(value) < schema["minItems"]:
            errors.append("%s: fewer than %d items" % (path, schema["minItems"]))
        if "maxItems" in schema and len(value) > schema["maxItems"]:
            errors.append("%s: more than %d items" % (path, schema["maxItems"]))
        if "items" in schema:
            for i, item in enumerate(value):
                errors += validate(item, schema["items"], store, base, "%s[%d]" % (path, i))
    if isinstance(value, str):
        if "minLength" in schema and len(value) < schema["minLength"]:
            errors.append("%s: shorter than %d" % (path, schema["minLength"]))
        if "maxLength" in schema and len(value) > schema["maxLength"]:
            errors.append("%s: longer than %d" % (path, schema["maxLength"]))
        if "pattern" in schema and not re.search(schema["pattern"], value):
            errors.append("%s: %r does not match pattern" % (path, value))
        if schema.get("format") == "date-time" and not DATE_TIME.match(value):
            errors.append("%s: not an RFC 3339 date-time" % path)
    if _type_ok(value, "number"):
        if "minimum" in schema and value < schema["minimum"]:
            errors.append("%s: below minimum %s" % (path, schema["minimum"]))
        if "maximum" in schema and value > schema["maximum"]:
            errors.append("%s: above maximum %s" % (path, schema["maximum"]))
    if "oneOf" in schema:
        passing = [i for i, sub in enumerate(schema["oneOf"]) if not validate(value, sub, store, base, path)]
        if len(passing) != 1:
            detail = ""
            if not passing:
                best = min((validate(value, sub, store, base, path) for sub in schema["oneOf"]), key=len)
                detail = " (closest branch: %s)" % "; ".join(best[:3])
            errors.append("%s: matches %d oneOf branches, expected 1%s" % (path, len(passing), detail))
    if "not" in schema and not validate(value, schema["not"], store, base, path):
        errors.append("%s: matches a 'not' schema" % path)
    return errors


def validate_doc(doc: Any, store: Store) -> list[str]:
    version = doc.get("schema_version") if isinstance(doc, dict) else None
    schema_name = SCHEMA_FOR_VERSION.get(version or "")
    if not schema_name:
        return ["unknown schema_version %r" % version]
    return validate(doc, store.docs[schema_name], store, schema_name)


# --------------------------------------------------------------------------- semantic rules

def receipt_arithmetic(receipt: dict[str, Any]) -> list[str]:
    q, basis = receipt["quantities"], receipt["category_basis"]
    errors: list[str] = []
    parts = [q["ordinary_input_tokens"], q["cache_read_input_tokens"], q["cache_write_input_tokens"]]
    if q["input_total_tokens"] is not None and all(p is not None for p in parts):
        if q["input_total_tokens"] != sum(parts):
            errors.append("input_total %s != ordinary+read+write %s" % (q["input_total_tokens"], sum(parts)))
    if q["input_total_tokens"] is not None and any(p is None for p in parts):
        errors.append("input_total reported while a bucket is unknown")
    if q["cache_write_buckets"]:
        bucket_sum = sum(b["tokens"] for b in q["cache_write_buckets"])
        if q["cache_write_input_tokens"] != bucket_sum:
            errors.append("write buckets sum %d != cache_write_input_tokens %s" % (bucket_sum, q["cache_write_input_tokens"]))
    for field, key in (("ordinary_input_tokens", "ordinary_input"), ("cache_read_input_tokens", "cache_read"),
                       ("cache_write_input_tokens", "cache_write"), ("output_tokens", "output")):
        value, b = q[field], basis[key]
        if b == "UNKNOWN" and value is not None:
            errors.append("%s has a value but basis UNKNOWN" % field)
        if b != "UNKNOWN" and value is None:
            errors.append("%s is null but basis %s" % (field, b))
        if b == "CONFIRMED_ABSENT" and value not in (0, None):
            errors.append("%s CONFIRMED_ABSENT but non-zero" % field)
    if receipt["availability"] == "NOT_REPORTED" and any(v is not None for k, v in q.items() if k != "cache_write_buckets"):
        errors.append("NOT_REPORTED receipt carries numbers")
    if receipt["availability"] == "REPORTED" and any(basis[k] == "UNKNOWN" for k in basis):
        errors.append("REPORTED receipt has UNKNOWN categories; use PARTIAL")
    return errors


def check_transcript(items: list[Any]) -> tuple[list[str], dict[str, Any]]:
    errors: list[str] = []
    info: dict[str, Any] = {"events": [], "tool_results": [], "interaction_results": [], "requests": []}
    if not items or not isinstance(items[0], dict) or items[0].get("schema_version") != "ai_native.agent_bridge.request.v1":
        return ["first item must be a request.v1"], info
    first = items[0]
    turn, attempt = first["turn_id"], first["attempt_id"]
    if first["request_key"] != "%s:%s" % (turn, attempt):
        errors.append("request_key must be turn_id:attempt_id")
    plan = first.get("context_delivery_plan")
    if plan:
        ranks = [BLOCK_RANK[b["kind"]] for b in plan["blocks"]]
        if ranks != sorted(ranks):
            errors.append("context blocks not ordered stable-first (trusted before untrusted/dynamic)")
    seen_seq: dict[int, Any] = {}
    last_seq = 0
    resumed = False
    closed = False
    tool_calls: dict[str, Any] = {}
    interactions: dict[str, Any] = {}
    usage_latest: dict[str, dict[str, Any]] = {}
    for idx, item in enumerate(items):
        version = item.get("schema_version")
        where = "item %d" % idx
        if version == "ai_native.agent_bridge.request.v1":
            info["requests"].append(item)
            if idx > 0:
                if not item.get("resume"):
                    errors.append(where + ": a second request must be a resume")
                if item["request_key"] != first["request_key"] or item["turn_id"] != turn or item["attempt_id"] != attempt:
                    errors.append(where + ": resume must reuse turn, attempt and request_key")
                if item.get("resume", {}).get("after_sequence", -1) > last_seq:
                    errors.append(where + ": resume after a sequence never received")
                resumed = True
            continue
        if version == "ai_native.agent_bridge.event.v1":
            if item["turn_id"] != turn or item["attempt_id"] != attempt:
                errors.append(where + ": event for another turn/attempt")
            seq = item["sequence"]
            if seq in seen_seq:
                if not resumed:
                    errors.append(where + ": repeated sequence %d without resume" % seq)
                elif seen_seq[seq] != item:
                    errors.append(where + ": replay of sequence %d is not identical" % seq)
                info["events"].append(dict(item, _replay=True))
                continue
            if closed:
                errors.append(where + ": event after terminal event")
            if seq != last_seq + 1:
                errors.append(where + ": sequence %d after %d (gap)" % (seq, last_seq))
            seen_seq[seq] = copy.deepcopy(item)
            last_seq = seq
            info["events"].append(item)
            typ, payload = item["type"], item["payload"]
            if typ == "tool.call.completed":
                if payload["tool_call_id"] in tool_calls:
                    errors.append(where + ": duplicate tool_call_id")
                tool_calls[payload["tool_call_id"]] = item
            elif typ == "interaction.requested":
                interactions[payload["interaction_id"]] = payload
            elif typ == "usage.updated":
                receipt = payload["receipt"]
                errors += [where + ": " + e for e in receipt_arithmetic(receipt)]
                key = receipt["provider_request_ref"]
                prev = usage_latest.get(key)
                if prev and receipt["usage_revision"] <= prev["usage_revision"]:
                    errors.append(where + ": usage revision did not increase for " + key)
                if prev and prev["marker"] == "FINAL":
                    errors.append(where + ": usage after FINAL for " + key)
                if receipt["turn_id"] != turn or receipt["attempt_id"] != attempt:
                    errors.append(where + ": receipt for another turn/attempt")
                usage_latest[key] = receipt
            elif typ in TERMINAL:
                closed = True
            elif typ == "turn.completed" and payload["terminal_reason"] == "AWAITING_TOOL_RESULTS":
                # S11-K3 (candidate rule 7): the pending ids are tool calls this attempt completed.
                unknown = [tcid for tcid in payload["pending_tool_call_ids"] if tcid not in tool_calls]
                if unknown:
                    errors.append(where + ": AWAITING_TOOL_RESULTS names unknown tool calls " + ", ".join(unknown))
            elif typ == "turn.completed" and payload["terminal_reason"] == "END_TURN":
                closed = True
            continue
        if version == "ai_native.agent_bridge.tool_result.v1":
            info["tool_results"].append(item)
            tcid = item["tool_call_id"]
            if tcid not in tool_calls:
                errors.append(where + ": tool result for unknown tool_call_id " + tcid)
            if sum(1 for r in info["tool_results"] if r["tool_call_id"] == tcid) > 1:
                errors.append(where + ": second tool result for " + tcid + " (duplicate side effect)")
            if item["request_key"] != "%s:%s:%s" % (turn, attempt, tcid):
                errors.append(where + ": tool result request_key must be turn:attempt:tool_call_id")
            continue
        if version == "ai_native.agent_bridge.interaction_result.v1":
            info["interaction_results"].append(item)
            asked = interactions.get(item["interaction_id"])
            if not asked:
                errors.append(where + ": reply to unknown interaction")
            elif asked["revision"] != item["expected_revision"]:
                errors.append(where + ": reply revision mismatch")
            if len([r for r in info["interaction_results"] if r["interaction_id"] == item["interaction_id"]]) > 1:
                errors.append(where + ": second reply to the same interaction")
            continue
        errors.append(where + ": unexpected document %r" % version)
    real_events = [e for e in info["events"] if not e.get("_replay")]
    if not real_events:
        errors.append("no events")
    else:
        last = real_events[-1]
        ok_end = last["type"] in TERMINAL or (last["type"] == "turn.completed" and last["payload"]["terminal_reason"] == "END_TURN")
        if not ok_end:
            errors.append("transcript does not end with a terminal event")
    info["usage_latest"] = usage_latest
    info["tool_calls"] = tool_calls
    return errors, info


def reconcile(info: dict[str, Any]) -> str:
    receipts = list(info["usage_latest"].values())
    if not receipts:
        return "usage: none reported"
    totals = [r["quantities"]["input_total_tokens"] for r in receipts]
    outs = [r["quantities"]["output_tokens"] for r in receipts]
    tin = "UNKNOWN" if any(t is None for t in totals) else str(sum(totals))
    tout = "UNKNOWN" if any(o is None for o in outs) else str(sum(outs))
    return "usage: %d provider request(s), input_total=%s, output=%s" % (len(receipts), tin, tout)


def case_expectations(case: str, info: dict[str, Any]) -> list[str]:
    ev = [e for e in info["events"] if not e.get("_replay")]
    types = [e["type"] for e in ev]
    last = ev[-1] if ev else {"type": None, "payload": {}}
    err = (last["payload"].get("error") or {}) if last["type"] == "turn.failed" else {}
    trs = info["tool_results"]
    out: list[str] = []

    def need(cond: bool, msg: str) -> None:
        if not cond:
            out.append(msg)

    end_turn = last["type"] == "turn.completed" and last["payload"].get("terminal_reason") == "END_TURN"
    if case == "plain_text":
        need("tool.call.completed" not in types and end_turn, "plain text must end END_TURN without tools")
    elif case in ("read_tool", "read_evidence"):
        need(any(e["payload"].get("name", "").startswith("research.read") for e in ev if e["type"] == "tool.call.completed"), "read tool call missing")
        need(trs and all(t["outcome"] == "SUCCEEDED" and t["operation_receipt_ref"] for t in trs) and end_turn, "read tool result with receipt then END_TURN")
    elif case == "write_proposal":
        need(any("propose" in e["payload"].get("name", "") for e in ev if e["type"] == "tool.call.completed"), "proposal tool call missing")
        need(trs and "not applied" in (trs[0].get("output") or {}).get("content", "") and end_turn, "proposal must stay unapplied")
    elif case == "question_reply":
        need("interaction.requested" in types and info["interaction_results"] and end_turn, "question, reply, END_TURN")
        need(all(r["effect"] == "CONTEXT_ONLY" for r in info["interaction_results"]), "reply must be CONTEXT_ONLY")
    elif case == "cancel":
        need(last["type"] == "turn.cancelled" and last["payload"]["quantbt_effect"] == "NONE_MODEL_TURN_ONLY", "cancel must not touch QuantBT")
    elif case == "timeout":
        need(err.get("code") == "TIMEOUT" and err.get("consumer_action") == "RECONCILE_RECEIPTS_FIRST", "timeout after tool must reconcile receipts first")
        need(err.get("side_effect_state") == "TOOL_RESULTS_COMMITTED", "timeout case must report committed tool results")
    elif case == "quota":
        need(err.get("code") == "QUOTA_EXCEEDED" and err.get("auto_fallback") is False and err.get("consumer_action") == "WAIT_USER", "quota must stop with no fallback")
    elif case == "malformed_tool":
        need(err.get("code") == "MALFORMED_TOOL_CALL" and err.get("side_effect_state") == "NONE_DISPATCHED", "malformed tool must not dispatch")
        need(err.get("tool_call_id") not in info["tool_calls"], "malformed tool call must not appear as tool.call.completed")
    elif case == "reconnect":
        need(len(info["requests"]) == 2 and any(e.get("_replay") for e in info["events"]), "reconnect needs one resume and one replayed event")
        need(len(trs) == len({t["tool_call_id"] for t in trs}), "tool must not run twice")
        need(end_turn, "reconnect must finish END_TURN")
    elif case in ("provider_unavailable", "context_too_large", "capability_unsupported", "auth_revoked", "pull_refused"):
        # S11-K3: CI-12 error transcripts and the BR-118 candidate; every one ends with exactly one typed turn.failed, no fallback.
        need(last["type"] == "turn.failed" and err.get("auto_fallback") is False, case + " must end with a typed turn.failed, auto_fallback false")
        committed = bool(trs)
        if case == "provider_unavailable":
            need(err.get("code") == "PROVIDER_UNAVAILABLE" and err.get("retryable") is True
                 and err.get("consumer_action") in ("RETRY_SAME_ATTEMPT", "NEW_ATTEMPT"), "provider unavailable is retryable by a retry or a new attempt")
            need(err.get("side_effect_state") == ("TOOL_RESULTS_COMMITTED" if committed else "NONE_DISPATCHED"), "provider unavailable reports what was dispatched")
        elif case == "context_too_large":
            need(err.get("code") == "CONTEXT_TOO_LARGE" and err.get("retryable") is True and err.get("consumer_action") == "SHRINK_CONTEXT"
                 and err.get("side_effect_state") == "NONE_DISPATCHED", "context too large: shrink and retry, nothing dispatched")
            need("tool.call.completed" not in types, "context too large never reaches a tool")
        elif case == "capability_unsupported":
            need(err.get("code") == "CAPABILITY_UNSUPPORTED" and err.get("retryable") is False and err.get("consumer_action") == "NONE"
                 and err.get("side_effect_state") == "NONE_DISPATCHED", "capability unsupported: not retryable, nothing dispatched")
        elif case == "auth_revoked":
            need(err.get("code") == "AUTH_REVOKED" and err.get("retryable") is False and err.get("consumer_action") == "RECONNECT_CONNECTION",
                 "auth revoked asks to reconnect, never retried")
            need(err.get("side_effect_state") == ("TOOL_RESULTS_COMMITTED" if committed else "NONE_DISPATCHED"),
                 "auth revoked reports a tool result committed earlier in the attempt (candidate §6.1)")
        else:
            need(len(ev) == 1, "a refused pull makes no provider request: the turn.failed is the only event (candidate §6.2)")
            need((err.get("code"), err.get("consumer_action"), err.get("retryable")) in PULL_REFUSAL_ERRORS and err.get("side_effect_state") == "NONE_DISPATCHED",
                 "a refused pull ends with one of the candidate §6.2 bridge errors, nothing dispatched")
    elif case in CACHE_CASES:
        need(bool(info["requests"][0].get("context_delivery_plan")), "cache case must send a context_delivery_plan")
        finals = [r for r in info["usage_latest"].values() if r["marker"] == "FINAL"]
        need(len(finals) == 1, "cache case needs one FINAL receipt")
        if finals:
            r = finals[0]
            q = r["quantities"]
            need(r["cache_outcome"] == case, "cache_outcome must be " + case)
            notices = last["payload"].get("notices", []) if last["type"] == "turn.completed" else []
            if case == "NO_CACHE_SUPPORT":
                need(r["category_basis"]["cache_read"] == "CONFIRMED_ABSENT", "no-cache must confirm absence, not guess 0")
            if case == "USAGE_NOT_REPORTED":
                need(r["availability"] == "NOT_REPORTED" and r["cost"]["state"] == "UNKNOWN" and "USAGE_NOT_REPORTED" in notices, "unknown usage must stay unknown")
            if case == "COLD_WRITE":
                need(q["cache_read_input_tokens"] == 0 and (q["cache_write_input_tokens"] or 0) > 0, "cold write: read 0, write > 0")
            if case == "PARTIAL_READ":
                need((q["cache_read_input_tokens"] or 0) > 0 and ((q["ordinary_input_tokens"] or 0) + (q["cache_write_input_tokens"] or 0)) > 0, "partial read: read > 0 and some non-read input")
            if case == "WARM_READ":
                need((q["cache_read_input_tokens"] or 0) > 0 and q["cache_write_input_tokens"] == 0, "warm read: read > 0, write 0")
            if case == "CACHE_OPTION_REJECTED":
                need("CACHE_OPTION_REJECTED" in notices and end_turn, "rejected option is a notice; the turn continues")
    return out


def reference_native_mapping(family: str, native: dict[str, Any]) -> tuple[dict[str, Any], dict[str, str]]:
    """Consumer-side reference of the mapping Bobby owns (V11 §14.9). [ĐỀ XUẤT]"""
    q: dict[str, Any] = {"ordinary_input_tokens": None, "cache_read_input_tokens": None,
                         "cache_write_input_tokens": None, "input_total_tokens": None, "output_tokens": None}
    basis = {"ordinary_input": "UNKNOWN", "cache_read": "UNKNOWN", "cache_write": "UNKNOWN", "output": "UNKNOWN"}
    if family == "claude_shaped":
        pairs = (("input_tokens", "ordinary_input_tokens", "ordinary_input"),
                 ("cache_read_input_tokens", "cache_read_input_tokens", "cache_read"),
                 ("cache_creation_input_tokens", "cache_write_input_tokens", "cache_write"))
    elif family == "openai_shaped":
        pairs = (("cached_tokens", "cache_read_input_tokens", "cache_read"),
                 ("cache_write_tokens", "cache_write_input_tokens", "cache_write"))
    elif family == "deepseek_shaped":
        pairs = (("prompt_cache_miss_tokens", "ordinary_input_tokens", "ordinary_input"),
                 ("prompt_cache_hit_tokens", "cache_read_input_tokens", "cache_read"))
    else:
        raise KeyError(family)
    for native_key, canon, b in pairs:
        if native.get(native_key) is not None:
            q[canon] = native[native_key]
            basis[b] = "REPORTED"
    buckets = [q["ordinary_input_tokens"], q["cache_read_input_tokens"], q["cache_write_input_tokens"]]
    if all(v is not None for v in buckets):
        q["input_total_tokens"] = sum(buckets)
    return q, basis


def check_native(doc: dict[str, Any], store: Store) -> list[str]:
    errors: list[str] = []
    family = doc.get("provider_family")
    if family not in NATIVE_FIELDS:
        return ["unknown provider_family %r" % family]
    extra = set(doc["native_usage"]) - NATIVE_FIELDS[family]
    if extra:
        errors.append("native fields outside V11 §14.9 list: %s" % sorted(extra))
    if any("price" in k or "cost" in k for k in doc["native_usage"]):
        errors.append("native sample must not carry prices")
    receipt = doc["expected_receipt"]
    errors += ["expected_receipt " + e for e in validate_doc(receipt, store)]
    if errors:
        return errors
    errors += ["expected_receipt " + e for e in receipt_arithmetic(receipt)]
    q, basis = reference_native_mapping(family, doc["native_usage"])
    for key, value in q.items():
        if receipt["quantities"][key] != value:
            errors.append("mapping %s: expected %r, receipt has %r" % (key, value, receipt["quantities"][key]))
    if receipt["category_basis"] != basis:
        errors.append("mapping basis differs: %r vs %r" % (receipt["category_basis"], basis))
    return errors


# --------------------------------------------------------------------------- negative probes

def negative_probes(fixtures: dict[str, Any], store: Store) -> list[tuple[str, bool]]:
    req = copy.deepcopy(fixtures["transcript_plain_text.json"][0])
    with_key = dict(req, api_key="placeholder-not-a-key")
    ev_tool = copy.deepcopy(next(i for i in fixtures["transcript_read_tool.json"] if i.get("type") == "tool.call.completed"))
    partial = copy.deepcopy(ev_tool)
    partial["payload"]["arguments_complete"] = False
    wrong_payload = copy.deepcopy(ev_tool)
    wrong_payload["type"] = "text.delta"
    receipt = copy.deepcopy(next(i for i in fixtures["cache_WARM_READ.json"] if i.get("type") == "usage.updated")["payload"]["receipt"])
    receipt_zero = copy.deepcopy(receipt)
    receipt_zero["quantities"]["output_tokens"] = "0"
    err = copy.deepcopy(next(i for i in fixtures["transcript_quota.json"] if i.get("type") == "turn.failed")["payload"]["error"])
    err_fallback = dict(err, auto_fallback=True)
    err_code = dict(err, code="RATE_LIMITED_SOMETHING")
    inter = copy.deepcopy(next(i for i in fixtures["transcript_question_reply.json"] if i.get("type") == "interaction.requested"))
    inter_approval = copy.deepcopy(inter)
    inter_approval["payload"]["effect"] = "APPROVE_RUN"
    tr = copy.deepcopy(fixtures["transcript_read_tool.json"][next(i for i, x in enumerate(fixtures["transcript_read_tool.json"]) if x.get("schema_version", "").endswith("tool_result.v1"))])
    tr_both = dict(tr, failure={"code": "X_FAILED", "message_safe": "x", "retryable": False})
    caps = copy.deepcopy(fixtures["capabilities.json"])
    caps_auto = copy.deepcopy(caps)
    caps_auto["built_in_tools_policy"]["auto_approved_tools"] = ["shell.exec"]
    probes = [
        ("request with api_key field", with_key),
        ("tool call with partial arguments", partial),
        ("payload under the wrong type tag", wrong_payload),
        ("usage count as string", receipt_zero),
        ("error with auto_fallback true", err_fallback),
        ("error with unknown code", err_code),
        ("interaction granting approval", inter_approval),
        ("tool result with output and failure", tr_both),
        ("capabilities with auto-approved tool", caps_auto),
    ]
    return [(name, bool(validate_doc(doc, store))) for name, doc in probes]


# --------------------------------------------------------------------------- main

def main(argv: list[str]) -> int:
    bridge_dir = os.path.abspath(argv[1]) if len(argv) > 1 else os.path.dirname(os.path.abspath(__file__))
    fixture_dir = os.path.join(bridge_dir, "fixtures")
    store = Store(bridge_dir)
    failures = 0
    print("schemas: %d loaded (%s)" % (len(store.docs), ", ".join(sorted(store.docs))))
    for problem in store.problems:
        print("SCHEMA FAIL " + problem)
        failures += 1
    fixtures: dict[str, Any] = {}
    for name in sorted(os.listdir(fixture_dir)):
        if name.endswith(".json"):
            with open(os.path.join(fixture_dir, name), "r", encoding="utf-8") as handle:
                text = handle.read()
            hits = [sid for sid, rx in SECRET_PATTERNS if rx.search(text)]
            if hits:
                print("FAIL %s: secret-like content %s" % (name, hits))
                failures += 1
            fixtures[name] = json.loads(text)
    expected = (["transcript_%s.json" % c for c in TRANSCRIPT_CASES] + ["cache_%s.json" % c for c in CACHE_CASES]
                + ["native_usage_%s.json" % f for f in NATIVE_FIELDS] + ["capabilities.json"])
    missing = sorted(set(expected) - set(fixtures))
    unexpected = sorted(set(fixtures) - set(expected))
    for name in missing:
        print("FAIL missing fixture " + name)
        failures += 1
    for name in unexpected:
        print("FAIL unexpected fixture " + name)
        failures += 1
    for name in expected:
        if name not in fixtures:
            continue
        doc = fixtures[name]
        errors: list[str] = []
        detail = ""
        if name == "capabilities.json":
            errors = validate_doc(doc, store)
            detail = "%d model profile(s)" % len(doc.get("model_profiles", []))
        elif name.startswith("native_usage_"):
            errors = check_native(doc, store)
            q = doc["expected_receipt"]["quantities"]
            detail = "read=%s write=%s ordinary=%s total=%s" % (q["cache_read_input_tokens"], q["cache_write_input_tokens"], q["ordinary_input_tokens"], q["input_total_tokens"])
        else:
            if not isinstance(doc, list):
                errors = ["transcript must be a JSON array"]
            else:
                for i, item in enumerate(doc):
                    errors += ["item %d %s" % (i, e) for e in validate_doc(item, store)]
                if not errors:
                    sem, info = check_transcript(doc)
                    errors += sem
                    if not sem:
                        case = name[len("transcript_"):-5] if name.startswith("transcript_") else name[len("cache_"):-5]
                        errors += case_expectations(case, info)
                        detail = "%d items, %s" % (len(doc), reconcile(info))
        status = "PASS" if not errors else "FAIL"
        print("%s %s %s" % (status, name, detail))
        for e in errors[:12]:
            print("     - " + e)
        failures += bool(errors)
    if not missing and "transcript_plain_text.json" in fixtures:
        probes = negative_probes(fixtures, store)
        rejected = sum(1 for _, ok in probes if ok)
        for name, ok in probes:
            if not ok:
                print("FAIL negative probe accepted: " + name)
                failures += 1
        print("negative probes: %d/%d rejected" % (rejected, len(probes)))
    print("result: %s (%d failure(s), %d fixture(s))" % ("PASS" if not failures else "FAIL", failures, len(fixtures)))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
