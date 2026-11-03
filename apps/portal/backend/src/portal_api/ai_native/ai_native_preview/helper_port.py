"""Bound helper invocation of a loaded source (A3 U-R6, BR-51 / F7-02).

A helper layer plots one helper the restricted loader already permits: a
module function or a static method of a helper class of a multi-definition
source, declared and validated by ``research_alpha_definition`` (the same
module the loader uses; nothing here re-implements its grammar). The helper
is taken from the namespace the loader built for the entrypoint (its
``__globals__``: the restricted builtins, the declared definitions, nothing
else), never compiled, imported or evaluated a second time.

A binding names the helper (``symbol``) and its arguments; each argument is
one of:

* ``HISTORY`` ``{column, start, stop}``: ``context["history"][column][start:stop]``
  (``stop: -1`` is ``close[:-1]``), the same tuple the entrypoint receives;
* ``PIN`` ``{name, cast}``: ``context["parameters"][name]``, with the source's
  own ``int(...)`` / ``float(...)`` when it applies one;
* ``LITERAL`` ``{value}``: a decimal number written in the source.

``check`` proves, by ``ast`` only, that the entrypoint calls ``symbol`` with
exactly these arguments (through straight-line, single assignments of the
entrypoint body such as ``close = context["history"]["close"]`` and
``known = close[:-1]``), that the arity is the helper's signature and that a
PIN names a declared parameter. Anything else is refused typed: no other
input slice, no expression that needs running the entrypoint, no guess.
``evaluate`` calls the helper once per evaluated bar with the context of
``context_loop.evaluate`` (warmup bars stay absences), checks a finite
scalar within the output bound, and writes ``repr(float(value))``.

The helper is evaluated on every evaluated bar even where the entrypoint's
own branches would not reach the call; the receipt says so
(``call_site_conditional``). Values of one bar never depend on the window
around it beyond the history the context carries (pan/zoom parity).
"""

from __future__ import annotations

import ast
import math
from dataclasses import dataclass, field
from typing import Any, Callable

from ai_native_analysis.errors import BudgetExceeded
from ai_native_analysis.limits import Deadline

from . import PREVIEW_OUTPUT_INVALID, PREVIEW_PINS_INVALID, PREVIEW_SOURCE_REJECTED, PreviewError
from .context_loop import COLUMNS, Point, Series, check_pins
from .loader_port import UpstreamFacts

PREVIEW_HELPER_NOT_DECLARED = "PREVIEW_HELPER_NOT_DECLARED"
PREVIEW_HELPER_SIGNATURE_MISMATCH = "PREVIEW_HELPER_SIGNATURE_MISMATCH"
PREVIEW_HELPER_CALL_SITE_MISMATCH = "PREVIEW_HELPER_CALL_SITE_MISMATCH"
PREVIEW_HELPER_PARAM_NOT_DECLARED = "PREVIEW_HELPER_PARAM_NOT_DECLARED"
PREVIEW_HELPER_RAISED = "PREVIEW_HELPER_RAISED"
PREVIEW_HELPER_OUTPUT_INVALID = "PREVIEW_HELPER_OUTPUT_INVALID"

_CASTS = {"int", "float"}


@dataclass(frozen=True)
class HelperBinding:
    layer_id: str
    symbol: str
    args: tuple[tuple[Any, ...], ...]  # normalised: ("HISTORY", column, start, stop) | ("PIN", name, cast) | ("LITERAL", repr)


@dataclass
class HelperPlan:
    binding: HelperBinding
    arity: int
    call_line: int
    conditional: bool
    receipt: dict[str, Any] = field(default_factory=dict)


def binding_of(raw: dict[str, Any]) -> HelperBinding:
    """The job's helper object (schema-checked) as a normalised tuple form."""
    args: list[tuple[Any, ...]] = []
    for arg in raw["args"]:
        if arg["kind"] == "HISTORY":
            args.append(("HISTORY", arg["column"], arg.get("start"), arg.get("stop")))
        elif arg["kind"] == "PIN":
            args.append(("PIN", arg["name"], arg.get("cast")))
        else:
            args.append(("LITERAL", repr(float(arg["value"])) if "." in arg["value"] or "e" in arg["value"].lower() else repr(int(arg["value"]))))
    return HelperBinding(raw["layer_id"], raw["symbol"], tuple(args))


def _refuse(code: str, detail: str) -> PreviewError:
    return PreviewError(PREVIEW_SOURCE_REJECTED, detail, code=code)


def _declared(module: ast.Module) -> tuple[dict[str, ast.FunctionDef], set[str]]:
    symbols: dict[str, ast.FunctionDef] = {}
    classes: set[str] = set()
    for node in module.body:
        if isinstance(node, ast.FunctionDef):
            symbols[node.name] = node
        elif isinstance(node, ast.ClassDef):
            classes.add(node.name)
            for member in node.body:
                if isinstance(member, ast.FunctionDef):
                    symbols[f"{node.name}.{member.name}"] = member
    return symbols, classes


def _int_const(node: ast.AST | None) -> int | None | str:
    """An int literal (also ``-1``), None for an absent bound, "BAD" otherwise."""
    if node is None:
        return None
    if isinstance(node, ast.Constant) and type(node.value) is int:
        return node.value
    if (isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub) and isinstance(node.operand, ast.Constant)
            and type(node.operand.value) is int):
        return -node.operand.value
    return "BAD"


def _key(node: ast.AST) -> str | None:
    return node.value if isinstance(node, ast.Constant) and isinstance(node.value, str) else None


class _Resolver:
    """Resolve an argument expression of the entrypoint to one bindable form, through single straight-line assignments."""

    def __init__(self, function: ast.FunctionDef):
        self.context = function.args.args[0].arg if function.args.args else None
        counts: dict[str, int] = {}
        self.assigned: dict[str, ast.AST] = {}
        for node in ast.walk(function):
            if isinstance(node, (ast.Assign, ast.AugAssign, ast.For, ast.comprehension)):
                targets = node.targets if isinstance(node, ast.Assign) else [node.target]
                for target in targets:
                    for name in ast.walk(target):
                        if isinstance(name, ast.Name):
                            counts[name.id] = counts.get(name.id, 0) + 1
        for node in function.body:  # straight-line, top-level assignments only
            if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
                if counts.get(node.targets[0].id) == 1:
                    self.assigned[node.targets[0].id] = node.value

    def _deref(self, node: ast.AST, depth: int = 0) -> ast.AST:
        while isinstance(node, ast.Name) and node.id in self.assigned and depth < 16:
            node, depth = self.assigned[node.id], depth + 1
        return node

    def _section(self, node: ast.AST, name: str) -> bool:
        node = self._deref(node)
        return (isinstance(node, ast.Subscript) and _key(node.slice) == name and isinstance(self._deref(node.value), ast.Name)
                and self._deref(node.value).id == self.context)  # type: ignore[attr-defined]

    def _column(self, node: ast.AST) -> str | None:
        node = self._deref(node)
        if isinstance(node, ast.Subscript) and self._section(node.value, "history"):
            column = _key(node.slice)
            return column if column in COLUMNS else None
        return None

    def resolve(self, node: ast.AST) -> tuple[Any, ...] | None:
        node = self._deref(node)
        column = self._column(node)
        if column is not None:
            return ("HISTORY", column, None, None)
        if isinstance(node, ast.Subscript) and isinstance(node.slice, ast.Slice) and node.slice.step is None:
            inner = self._column(node.value)
            start, stop = _int_const(node.slice.lower), _int_const(node.slice.upper)
            if inner is not None and start != "BAD" and stop != "BAD":
                return ("HISTORY", inner, start, stop)
            return None
        if (isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in _CASTS and len(node.args) == 1
                and not node.keywords):
            inner = self.resolve(node.args[0])
            return ("PIN", inner[1], node.func.id) if inner is not None and inner[0] == "PIN" and inner[2] is None else None
        if isinstance(node, ast.Subscript) and self._section(node.value, "parameters"):
            name = _key(node.slice)
            return ("PIN", name, None) if name is not None else None
        if isinstance(node, ast.Constant) and type(node.value) in (int, float):
            return ("LITERAL", repr(node.value))
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub) and isinstance(node.operand, ast.Constant) \
                and type(node.operand.value) in (int, float):
            return ("LITERAL", repr(-node.operand.value))
        return None


def _call_target(node: ast.Call) -> str | None:
    if isinstance(node.func, ast.Name):
        return node.func.id
    if isinstance(node.func, ast.Attribute) and isinstance(node.func.value, ast.Name):
        return f"{node.func.value.id}.{node.func.attr}"
    return None


def check(source_text: str, entrypoint: str, contract: dict[str, Any], pins: dict[str, Any], binding: HelperBinding,
          validate: Callable[..., tuple[ast.Module, dict[str, Any]]]) -> HelperPlan:
    """Prove the binding against the validated module; ``validate`` is ``validate_research_alpha_definition``."""
    try:
        module, _contract = validate(source_text, expected_entrypoint=entrypoint)
    except ValueError as exc:
        raise PreviewError(PREVIEW_SOURCE_REJECTED, str(exc), origin="UPSTREAM") from None
    symbols, _classes = _declared(module)
    helper = symbols.get(binding.symbol)
    if helper is None or binding.symbol == entrypoint:
        raise _refuse(PREVIEW_HELPER_NOT_DECLARED, f"{binding.symbol[:128]!r} is not a declared helper of this source")
    arity = len(helper.args.posonlyargs) + len(helper.args.args)
    if arity != len(binding.args):
        raise _refuse(PREVIEW_HELPER_SIGNATURE_MISMATCH,
                      f"{binding.symbol} takes {arity} positional arguments; the binding names {len(binding.args)}")
    declared = contract.get("parameter_space") if isinstance(contract.get("parameter_space"), dict) else {}
    for arg in binding.args:
        if arg[0] == "PIN" and (arg[1] not in declared):
            raise _refuse(PREVIEW_HELPER_PARAM_NOT_DECLARED, f"parameter {str(arg[1])[:64]!r} is not declared in ALPHA_CONTRACT.parameter_space")
        if arg[0] == "PIN" and arg[1] not in pins:
            raise PreviewError(PREVIEW_PINS_INVALID, f"the helper reads parameter {str(arg[1])[:64]!r}, which the preview does not pin")
    function = symbols[entrypoint]
    resolver = _Resolver(function)
    conditional_nodes = {id(n) for top in function.body if not isinstance(top, (ast.Assign, ast.Return, ast.Expr))
                         for n in ast.walk(top)}
    for node in ast.walk(function):
        if isinstance(node, ast.Call) and _call_target(node) == binding.symbol and not node.keywords:
            resolved = tuple(resolver.resolve(arg) for arg in node.args)
            if resolved == binding.args:
                plan = HelperPlan(binding, arity, node.lineno, id(node) in conditional_nodes)
                plan.receipt = {"layer_id": binding.layer_id, "symbol": binding.symbol, "arity": arity, "call_line": node.lineno,
                                "call_site_conditional": plan.conditional,
                                "args": [list(arg) for arg in binding.args],
                                "evaluated": "every evaluated bar, with the entrypoint's context"}
                return plan
    raise _refuse(PREVIEW_HELPER_CALL_SITE_MISMATCH,
                  f"{entrypoint} has no call {binding.symbol}(…) with exactly the bound arguments; nothing else is plotted")


def callable_of(entrypoint: Callable[..., Any], symbol: str) -> Callable[..., Any]:
    """The helper from the namespace the restricted loader built (the entrypoint's globals)."""
    namespace = getattr(entrypoint, "__globals__", None)
    if not isinstance(namespace, dict):
        raise _refuse(PREVIEW_HELPER_NOT_DECLARED, "the loaded entrypoint carries no definition namespace")
    if "." in symbol:
        owner, method = symbol.split(".", 1)
        holder = namespace.get(owner)
        member = holder.__dict__.get(method) if isinstance(holder, type) else None
        fn = member.__func__ if isinstance(member, staticmethod) else None
    else:
        fn = namespace.get(symbol)
    if not callable(fn):
        raise _refuse(PREVIEW_HELPER_NOT_DECLARED, f"{symbol[:128]!r} did not load with the source")
    return fn


def evaluate(fn: Callable[..., Any], plan: HelperPlan, contract: dict[str, Any], series: Series, *, lead_in: int,
             evaluation_count: int, pins: dict[str, Any], facts: UpstreamFacts, deadline: Deadline,
             out: list[Point]) -> list[Point]:
    """One point per evaluated row (kept on a budget stop), the context of ``context_loop.evaluate``."""
    check_pins(pins, facts)
    warmup = int(contract["warmup_bars"])
    required = list(contract["required_columns"])
    cols, times = series.columns, series.times
    for arg in plan.binding.args:
        if arg[0] == "HISTORY" and arg[1] not in required:
            raise _refuse(PREVIEW_HELPER_CALL_SITE_MISMATCH, f"column {arg[1]!r} is not a required column of ALPHA_CONTRACT")
    params = dict(pins)
    for index in range(lead_in, lead_in + evaluation_count):
        deadline.check()
        t = times[index]
        if index < warmup:
            out.append(Point(t, index, None, "WARMUP", None))
            continue
        start = max(0, index - warmup)
        history = {column: tuple(cols[column][start:index + 1]) for column in required}
        values: list[Any] = []
        for arg in plan.binding.args:
            if arg[0] == "HISTORY":
                values.append(history[arg[1]][arg[2]:arg[3]])
            elif arg[0] == "PIN":
                raw = params[arg[1]]
                values.append(int(raw) if arg[2] == "int" else float(raw) if arg[2] == "float" else raw)
            else:
                values.append(float(arg[1]) if "." in arg[1] or "e" in arg[1] or "inf" in arg[1] else int(arg[1]))
        try:
            value = fn(*values)
        except BudgetExceeded:
            raise
        except (MemoryError, RecursionError):
            raise
        except Exception as exc:  # noqa: BLE001 - typed, never a traceback
            raise PreviewError(PREVIEW_OUTPUT_INVALID, f"{plan.binding.symbol} raised {type(exc).__name__} at bar index {index}",
                               code=PREVIEW_HELPER_RAISED) from None
        try:
            bad = (isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(float(value))
                   or abs(float(value)) > facts.max_abs_signal)
        except OverflowError:
            bad = True
        if bad:
            raise PreviewError(PREVIEW_OUTPUT_INVALID, f"{plan.binding.symbol} returned a value that is not a finite number within the output bound "
                               f"at bar index {index}", code=PREVIEW_HELPER_OUTPUT_INVALID)
        spans = series.jumps_prefix[index] - series.jumps_prefix[start] > 0
        out.append(Point(t, index, repr(float(value)), "VALUE", spans))
    return out


__all__ = ["HelperBinding", "HelperPlan", "PREVIEW_HELPER_CALL_SITE_MISMATCH", "PREVIEW_HELPER_NOT_DECLARED",
           "PREVIEW_HELPER_OUTPUT_INVALID", "PREVIEW_HELPER_PARAM_NOT_DECLARED", "PREVIEW_HELPER_RAISED",
           "PREVIEW_HELPER_SIGNATURE_MISMATCH", "binding_of", "callable_of", "check", "evaluate"]
