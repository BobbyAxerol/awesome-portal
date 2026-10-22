"""FORMULA — a safe arithmetic expression over declared series and scalars.

Definition id: ``formula.v1``. The expression is parsed with :func:`ast.parse`
(mode ``eval``) and walked against an allowlist; it is never passed to
``eval``/``exec``/``compile`` for execution.

Grammar accepted: numeric literals (int/float, converted to float; no bool,
str, bytes, complex), declared input names, ``+ - * / **``, unary ``+ -``,
parentheses, and calls ``f(arg, …)`` where ``f`` is one of
``abs min max mean std sum log exp sqrt pct_change rolling_mean rolling_std
shift`` with positional arguments only. Everything else — attributes,
subscripts, comparisons, boolean ops, lambdas, comprehensions, f-strings,
keyword arguments, ``*args``, names outside the declared inputs (including
``__import__``, ``open``, builtins) — is rejected before evaluation with
``ANALYSIS_FORMULA_INVALID``. Bounds: ≤ 2 000 characters, ≤ 600 AST nodes, ≤ 64 nested calls; never
tighter than the S3-B1 check (512 tokens, 64 levels of calls and
parentheses). Unary and ``**`` chains are bounded by the node count.

Values are IEEE doubles: a scalar ``float`` or a vector ``list[float|None]``
(``None`` = absent, e.g. warmup of a rolling function). Semantics:

* binary ops broadcast scalar ⊕ vector; vector ⊕ vector needs equal length
  (``FORMULA_SHAPE_MISMATCH``). ``None`` propagates element-wise.
* ``x / 0`` anywhere → ``FORMULA_DIVISION_BY_ZERO``; ``log(x ≤ 0)``,
  ``sqrt(x < 0)``, a negative base with a fractional exponent →
  ``FORMULA_DOMAIN_ERROR``; overflow, inf or nan → ``FORMULA_NON_FINITE``.
* ``abs log exp sqrt``: element-wise. ``min``/``max``: one vector → the
  reduction over non-null values; two or more arguments → element-wise.
* ``sum`` (``math.fsum``, exactly rounded), ``mean`` (fsum / n), ``std``
  (sample, n − 1, two-pass): reductions over non-null values; all-null →
  ``None``.
* ``pct_change(v, k=1)`` = v[t] / v[t−k] − 1; ``shift(v, k)`` = v[t−k];
  ``rolling_mean(v, n)`` / ``rolling_std(v, n)`` over the trailing n values
  ending at t (``None`` until n values exist or when the window holds a
  ``None``). ``k``/``n`` must be integer-valued scalars; ``n ∈ [1, 4096]``
  (``rolling_std`` n ≥ 2). A negative ``shift``/``pct_change`` lag reads the
  future and is allowed only when ``labels_allowed = true``
  (``FORMULA_LOOKAHEAD_FORBIDDEN``).

numpy, when present and not disabled, is used only for the element-wise
``+ - * /``, ``abs`` and ``sqrt`` on null-free vectors (IEEE correctly
rounded, bit-identical to the pure path). Everything else is pure Python.
"""

from __future__ import annotations

import ast
import math
import re
from typing import Any, Callable, Union

from . import NUMPY, errors
from .digests import es_number

FORMULA_VERSION = "formula.v1"
MAX_CHARS = 2_000
MAX_NODES = 600  # ≥ the 512 tokens the S3-B1 static check admits
MAX_DEPTH = 64  # call nesting levels; the S3-B1 check counts these and parentheses
MAX_WINDOW = 4_096
MAX_VECTOR = 8_192
NAME_RE = re.compile(r"^[a-z][a-z0-9_]{0,31}$")
NUMBER_RE = re.compile(r"^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?$")
FUNCTIONS = ("abs", "min", "max", "mean", "std", "sum", "log", "exp", "sqrt",
             "pct_change", "rolling_mean", "rolling_std", "shift")
BAR_FIELDS = ("open", "high", "low", "close", "volume")
NUMPY_MIN_LEN = 64

Value = Union[float, list]


def _invalid(detail: str, code: str = errors.FORMULA_TOKEN_NOT_ALLOWED) -> errors.AnalysisError:
    return errors.AnalysisError(code, detail)


# ------------------------------------------------------------- validation


def validate_expression(expression: str, names: set[str]) -> ast.Expression:
    if not isinstance(expression, str) or not expression.strip():
        raise _invalid("expression must be a non-empty string", errors.FORMULA_SYNTAX)
    if len(expression) > MAX_CHARS:
        raise _invalid(f"expression longer than {MAX_CHARS} characters", errors.FORMULA_TOO_LARGE)
    try:
        tree = ast.parse(expression, mode="eval")
    except (SyntaxError, ValueError, RecursionError, MemoryError) as exc:
        raise _invalid(f"the expression does not parse ({type(exc).__name__})", errors.FORMULA_SYNTAX) from None
    count = 0

    def visit(node: ast.AST, depth: int, as_func: bool = False) -> None:
        nonlocal count
        count += 1
        if count > MAX_NODES:
            raise _invalid(f"expression has more than {MAX_NODES} nodes", errors.FORMULA_TOO_LARGE)
        if depth > MAX_DEPTH:
            raise _invalid(f"expression deeper than {MAX_DEPTH}", errors.FORMULA_TOO_DEEP)
        if isinstance(node, ast.Expression):
            visit(node.body, depth)
        elif isinstance(node, ast.BinOp):
            if not isinstance(node.op, (ast.Add, ast.Sub, ast.Mult, ast.Div, ast.Pow)):
                raise _invalid(f"operator {type(node.op).__name__} is not allowed")
            visit(node.left, depth)
            visit(node.right, depth)
        elif isinstance(node, ast.UnaryOp):
            if not isinstance(node.op, (ast.UAdd, ast.USub)):
                raise _invalid(f"operator {type(node.op).__name__} is not allowed")
            visit(node.operand, depth)
        elif isinstance(node, ast.Constant):
            if isinstance(node.value, bool) or not isinstance(node.value, (int, float)):
                raise _invalid(f"a {type(node.value).__name__} literal is not allowed")
            if isinstance(node.value, int) and abs(node.value) > 10**15:
                raise _invalid("integer literal out of range", errors.FORMULA_TOO_LARGE)
        elif isinstance(node, ast.Name):
            if not isinstance(node.ctx, ast.Load):
                raise _invalid("assignment is not allowed")
            if as_func:
                if node.id not in FUNCTIONS:
                    raise _invalid(f"the call {node.id!r} is not an allowed function", errors.FORMULA_CALL_NOT_ALLOWED)
            elif node.id not in names:
                raise _invalid(f"the name {node.id!r} is not a declared series, scalar or allowed function",
                               errors.FORMULA_NAME_NOT_ALLOWED)
        elif isinstance(node, ast.Call):
            if not isinstance(node.func, ast.Name):
                raise _invalid("only direct calls of allowed functions are allowed", errors.FORMULA_CALL_NOT_ALLOWED)
            if node.keywords:
                raise _invalid("keyword arguments are not allowed", errors.FORMULA_CALL_NOT_ALLOWED)
            if any(isinstance(a, ast.Starred) for a in node.args):
                raise _invalid("star arguments are not allowed", errors.FORMULA_CALL_NOT_ALLOWED)
            visit(node.func, depth, as_func=True)
            for arg in node.args:
                visit(arg, depth + 1)
        elif isinstance(node, ast.Attribute):
            raise _invalid("attribute access is not allowed", errors.FORMULA_ATTRIBUTE_NOT_ALLOWED)
        else:
            raise _invalid(f"syntax {type(node).__name__} is not allowed")

    visit(tree, 0)
    return tree


def parse_number(text: Any, where: str) -> float:
    if isinstance(text, bool):
        raise errors.AnalysisError(errors.PARAMETERS_INVALID, f"{where}: not a number")
    if isinstance(text, (int, float)):
        value = float(text)
    elif isinstance(text, str) and NUMBER_RE.match(text.strip()):
        value = float(text.strip())
    else:
        raise errors.AnalysisError(errors.PARAMETERS_INVALID, f"{where}: not a decimal string")
    if not math.isfinite(value):
        raise errors.AnalysisError(errors.PARAMETERS_INVALID, f"{where}: not finite")
    return value


def parse_formula_parameters(params: dict[str, Any], *, series: dict[str, list], scalars: dict[str, Any],
                             bar_series: dict[str, list[float]] | None) -> dict[str, Any]:
    """Inputs: spec.inputs.series / scalars (decimal strings) and, when the job carries bars,
    the series open high low close volume."""
    unknown = set(params) - {"expression", "output_name"}
    if unknown:
        raise errors.AnalysisError(errors.PARAMETERS_INVALID, f"unknown parameters: {sorted(unknown)}")
    output_name = params.get("output_name")
    if not isinstance(output_name, str) or not NAME_RE.match(output_name) or output_name == "code":
        raise errors.AnalysisError(errors.PARAMETERS_INVALID, "parameters.output_name must match ^[a-z][a-z0-9_]{0,31}$ and not be 'code'")
    env: dict[str, Value] = {}
    for name, values in (series or {}).items():
        _check_name(name)
        if not isinstance(values, list) or len(values) > MAX_VECTOR:
            raise errors.AnalysisError(errors.PARAMETERS_INVALID, f"series {name} must be a list of at most {MAX_VECTOR}")
        env[name] = [parse_number(v, f"series {name}[{i}]") for i, v in enumerate(values)]
    for name, value in (scalars or {}).items():
        _check_name(name)
        if name in env:
            raise errors.AnalysisError(errors.PARAMETERS_INVALID, f"input {name!r} declared twice")
        env[name] = parse_number(value, f"scalar {name}")
    for name, values in (bar_series or {}).items():
        if name in env:
            raise errors.AnalysisError(errors.PARAMETERS_INVALID, f"input {name!r} collides with a bar series")
        env[name] = list(values)
    expression = params.get("expression")
    tree = validate_expression(expression, set(env))
    return {"expression": expression, "tree": tree, "env": env, "output_name": output_name}


def _check_name(name: Any) -> None:
    if not isinstance(name, str) or not NAME_RE.match(name) or name in FUNCTIONS:
        raise errors.AnalysisError(errors.PARAMETERS_INVALID, f"input name {name!r} must match {NAME_RE.pattern} and not be a function name")


# ------------------------------------------------------------- evaluation


def _finite(x: float) -> float:
    if not math.isfinite(x):
        raise errors.AnalysisError(errors.FORMULA_NON_FINITE, "result is not finite")
    return x


class Evaluator:
    def __init__(self, env: dict[str, Value], *, labels_allowed: bool, deadline: Any, use_numpy: bool = True):
        self.env = env
        self.labels_allowed = labels_allowed
        self.deadline = deadline
        self.np = NUMPY if use_numpy else None
        self.numpy_used = False

    # -- helpers
    def _len(self, a: Value, b: Value) -> int | None:
        la = len(a) if isinstance(a, list) else None
        lb = len(b) if isinstance(b, list) else None
        if la is not None and lb is not None and la != lb:
            raise errors.AnalysisError(errors.FORMULA_SHAPE_MISMATCH, f"vector lengths {la} and {lb} differ")
        return la if la is not None else lb

    def _elementwise2(self, a: Value, b: Value, fn: Callable[[float, float], float], np_op: str | None) -> Value:
        n = self._len(a, b)
        if n is None:
            return _finite(fn(a, b))  # type: ignore[arg-type]
        self.deadline.check()
        av = a if isinstance(a, list) else None
        bv = b if isinstance(b, list) else None
        if (self.np is not None and np_op and n >= NUMPY_MIN_LEN
                and (av is None or None not in av) and (bv is None or None not in bv)):
            np = self.np
            left = np.asarray(av if av is not None else a, dtype=np.float64)
            right = np.asarray(bv if bv is not None else b, dtype=np.float64)
            if np_op == "divide" and bool(np.any(right == 0.0)):
                raise errors.AnalysisError(errors.FORMULA_DIVISION_BY_ZERO, "division by zero")
            with np.errstate(all="ignore"):
                res = getattr(np, np_op)(left, right)
            if not bool(np.all(np.isfinite(res))):
                raise errors.AnalysisError(errors.FORMULA_NON_FINITE, "result is not finite")
            self.numpy_used = True
            return [float(x) for x in res.tolist()]
        out: list[float | None] = []
        for i in range(n):
            x = av[i] if av is not None else a
            y = bv[i] if bv is not None else b
            out.append(None if x is None or y is None else _finite(fn(x, y)))  # type: ignore[arg-type]
        return out

    def _elementwise1(self, a: Value, fn: Callable[[float], float], np_op: str | None = None) -> Value:
        if not isinstance(a, list):
            return _finite(fn(a))
        self.deadline.check()
        if self.np is not None and np_op and len(a) >= NUMPY_MIN_LEN and None not in a:
            np = self.np
            arr = np.asarray(a, dtype=np.float64)
            if np_op == "sqrt" and bool(np.any(arr < 0.0)):
                raise errors.AnalysisError(errors.FORMULA_DOMAIN_ERROR, "sqrt of a negative value")
            self.numpy_used = True
            return [float(x) for x in getattr(np, np_op)(arr).tolist()]
        return [None if x is None else _finite(fn(x)) for x in a]

    # -- arithmetic
    @staticmethod
    def _div(x: float, y: float) -> float:
        if y == 0.0:
            raise errors.AnalysisError(errors.FORMULA_DIVISION_BY_ZERO, "division by zero")
        return x / y

    @staticmethod
    def _pow(x: float, y: float) -> float:
        try:
            return math.pow(x, y)
        except OverflowError:
            raise errors.AnalysisError(errors.FORMULA_NON_FINITE, "power overflow") from None
        except (ValueError, ZeroDivisionError):
            raise errors.AnalysisError(errors.FORMULA_DOMAIN_ERROR, "power outside its domain") from None

    @staticmethod
    def _log(x: float) -> float:
        if x <= 0.0:
            raise errors.AnalysisError(errors.FORMULA_DOMAIN_ERROR, "log of a non-positive value")
        return math.log(x)

    @staticmethod
    def _sqrt(x: float) -> float:
        if x < 0.0:
            raise errors.AnalysisError(errors.FORMULA_DOMAIN_ERROR, "sqrt of a negative value")
        return math.sqrt(x)

    @staticmethod
    def _exp(x: float) -> float:
        try:
            return math.exp(x)
        except OverflowError:
            raise errors.AnalysisError(errors.FORMULA_NON_FINITE, "exp overflow") from None

    def evaluate(self, node: ast.AST) -> Value:
        if isinstance(node, ast.Expression):
            return self.evaluate(node.body)
        if isinstance(node, ast.Constant):
            return float(node.value)
        if isinstance(node, ast.Name):
            value = self.env[node.id]
            return list(value) if isinstance(value, list) else value
        if isinstance(node, ast.UnaryOp):
            v = self.evaluate(node.operand)
            if isinstance(node.op, ast.USub):
                return self._elementwise1(v, lambda x: -x, "negative")
            return v
        if isinstance(node, ast.BinOp):
            a = self.evaluate(node.left)
            b = self.evaluate(node.right)
            if isinstance(node.op, ast.Add):
                return self._elementwise2(a, b, lambda x, y: x + y, "add")
            if isinstance(node.op, ast.Sub):
                return self._elementwise2(a, b, lambda x, y: x - y, "subtract")
            if isinstance(node.op, ast.Mult):
                return self._elementwise2(a, b, lambda x, y: x * y, "multiply")
            if isinstance(node.op, ast.Div):
                return self._elementwise2(a, b, self._div, "divide")
            return self._elementwise2(a, b, self._pow, None)
        if isinstance(node, ast.Call):
            name = node.func.id  # type: ignore[attr-defined]
            args = [self.evaluate(a) for a in node.args]
            return self._call(name, args)
        raise _invalid(f"syntax {type(node).__name__} is not allowed")  # pragma: no cover - validated earlier

    # -- functions
    def _arity(self, name: str, args: list[Value], lo: int, hi: int) -> None:
        if not lo <= len(args) <= hi:
            raise _invalid(f"{name} takes {lo}..{hi} arguments, got {len(args)}", errors.FORMULA_ARGUMENTS_INVALID)

    def _int_scalar(self, name: str, v: Value, lo: int, hi: int) -> int:
        if isinstance(v, list) or v is None or v != int(v) or not lo <= int(v) <= hi:
            raise _invalid(f"{name}: window/lag must be an integer scalar in [{lo}, {hi}]", errors.FORMULA_ARGUMENTS_INVALID)
        return int(v)

    def _vector(self, name: str, v: Value) -> list:
        if not isinstance(v, list):
            raise errors.AnalysisError(errors.FORMULA_SHAPE_MISMATCH, f"{name} needs a vector argument")
        return v

    def _call(self, name: str, args: list[Value]) -> Value:
        if name == "abs":
            self._arity(name, args, 1, 1)
            return self._elementwise1(args[0], abs, "absolute")
        if name == "log":
            self._arity(name, args, 1, 1)
            return self._elementwise1(args[0], self._log)
        if name == "exp":
            self._arity(name, args, 1, 1)
            return self._elementwise1(args[0], self._exp)
        if name == "sqrt":
            self._arity(name, args, 1, 1)
            return self._elementwise1(args[0], self._sqrt, "sqrt")
        if name in ("min", "max"):
            self._arity(name, args, 1, 16)
            pick = min if name == "min" else max
            if len(args) == 1:
                if not isinstance(args[0], list):
                    return args[0]
                vals = [x for x in args[0] if x is not None]
                return pick(vals) if vals else None  # type: ignore[return-value]
            acc = args[0]
            for other in args[1:]:
                acc = self._elementwise2(acc, other, lambda x, y: pick(x, y), None)
            return acc
        if name in ("sum", "mean", "std"):
            self._arity(name, args, 1, 1)
            v = args[0]
            vals = [x for x in v if x is not None] if isinstance(v, list) else [v]
            if not vals:
                return None  # type: ignore[return-value]
            if name == "sum":
                return _finite(math.fsum(vals))
            m = math.fsum(vals) / len(vals)
            if name == "mean":
                return _finite(m)
            if len(vals) < 2:
                return None  # type: ignore[return-value]
            return _finite(math.sqrt(math.fsum((x - m) * (x - m) for x in vals) / (len(vals) - 1)))
        if name in ("shift", "pct_change"):
            self._arity(name, args, 1 if name == "pct_change" else 2, 2)
            v = self._vector(name, args[0])
            k = self._int_scalar(name, args[1], -MAX_WINDOW, MAX_WINDOW) if len(args) > 1 else 1
            if k < 0 and not self.labels_allowed:
                raise errors.AnalysisError(errors.FORMULA_LOOKAHEAD_FORBIDDEN, f"{name} with a negative lag reads the future")
            n = len(v)
            lagged = [v[t - k] if 0 <= t - k < n else None for t in range(n)]
            if name == "shift":
                return lagged
            return self._elementwise2(v, lagged, lambda x, y: self._div(x, y) - 1.0, None)
        if name in ("rolling_mean", "rolling_std"):
            self._arity(name, args, 2, 2)
            v = self._vector(name, args[0])
            lo = 2 if name == "rolling_std" else 1
            n = self._int_scalar(name, args[1], lo, MAX_WINDOW)
            out: list[float | None] = []
            for t in range(len(v)):
                if t % 256 == 0:
                    self.deadline.check()
                if t + 1 < n:
                    out.append(None)
                    continue
                window = v[t + 1 - n:t + 1]
                if None in window:
                    out.append(None)
                    continue
                m = math.fsum(window) / n
                if name == "rolling_mean":
                    out.append(_finite(m))
                else:
                    out.append(_finite(math.sqrt(math.fsum((x - m) * (x - m) for x in window) / (n - 1))))
            return out
        raise _invalid(f"call to {name!r} is not allowed", errors.FORMULA_CALL_NOT_ALLOWED)  # pragma: no cover


def value_text(x: float | None) -> str | None:
    """Shortest round-trip text (ECMAScript formatting) — full precision."""
    return None if x is None else es_number(x)
