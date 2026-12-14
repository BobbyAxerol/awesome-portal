"""The same loader as the Research Loop child, or a typed refusal (DX-120, Q-01).

Strategies, in order, named in the ``loader`` artifact with the sha256 of each
upstream file used and the Python version:

1. ``RESEARCH_CHILD`` (only when the job prefers it, i.e. the control-api runs
   this worker under ``AI_NATIVE_PREVIEW_PYTHON`` = the portal backend runtime):
   ``import portal_api.workers.research_child`` and call its
   ``_load_imported_entrypoint`` unchanged. Importing it needs pydantic v2,
   jsonschema and the rest of the backend runtime (``portal_api/domain``,
   ``services/engine_capabilities.py``); when the import fails the runtime is
   absent and the next strategy is considered.
2. ``DEFINITION_FILE`` (multi-definition sources only, the dispatch condition
   of ``research_child.py`` ``_load_imported_entrypoint``): load
   ``services/research_alpha_definition.py`` by file path (stdlib only) and
   call ``load_research_alpha_definition`` unchanged, then apply the execution
   profile bounds of the child. Every bound and message is READ from
   ``research_child.py`` with ``ast`` (``read_upstream_facts``); a shape that
   is no longer recognisable fails loudly as ``PREVIEW_UPSTREAM_DRIFT``.
3. otherwise FAILED ``PREVIEW_LOADER_UNAVAILABLE`` (a single-function source
   needs the backend runtime until BR-50 ships a stdlib-only public loader).

Nothing here re-implements the restricted grammar: no copy of loader logic,
no relaxed rule. Upstream ``ValueError`` messages pass verbatim as
``PREVIEW_SOURCE_REJECTED`` (``origin: UPSTREAM``). This module never execs
source: the loader builds the restricted namespace and returns the entrypoint.
"""

from __future__ import annotations

import ast
import hashlib
import importlib.util
import platform
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

from . import (PREVIEW_ENTRYPOINT_UNREADABLE, PREVIEW_LOADER_UNAVAILABLE, PREVIEW_RUNTIME_UNSUPPORTED,
               PREVIEW_SOURCE_REJECTED, PREVIEW_UPSTREAM_DRIFT, PreviewError)

PACKAGE_DIR = Path(__file__).resolve().parent
BACKEND_SRC = PACKAGE_DIR.parents[2]  # ai_native_preview → ai_native → portal_api → src
RESEARCH_CHILD_REL = "portal_api/workers/research_child.py"
DEFINITION_REL = "portal_api/services/research_alpha_definition.py"
RESEARCH_CHILD_PATH = BACKEND_SRC / RESEARCH_CHILD_REL
DEFINITION_PATH = BACKEND_SRC / DEFINITION_REL
SOURCE_SCHEMA_VERSION = "research.alpha-source.v1"  # the runtime pack this preview supports (HF-V11-13)

RESEARCH_CHILD = "RESEARCH_CHILD"
DEFINITION_FILE = "DEFINITION_FILE"


class UpstreamDrift(Exception):
    pass


# --------------------------------------------------------------- ast reads


@dataclass(frozen=True)
class UpstreamFacts:
    """Bounds and messages of the child, read (never copied) from research_child.py."""

    syntax_message: str
    min_warmup: int
    max_warmup: int
    allowed_columns: frozenset[str]
    profile_message: str
    max_pins: int
    context_schema_version: str
    output_schema_version: str
    output_keys: frozenset[str]
    max_abs_signal: float
    output_contract_message: str
    signal_message: str
    warmup_fill_value: float
    file_sha256: str

    def as_receipt(self) -> dict[str, Any]:
        return {"warmup": [self.min_warmup, self.max_warmup], "required_columns_subset_of": sorted(self.allowed_columns),
                "max_pins": self.max_pins, "context_schema_version": self.context_schema_version,
                "output_schema_version": self.output_schema_version, "max_abs_signal": repr(self.max_abs_signal),
                "upstream_warmup_fill": repr(self.warmup_fill_value)}


def _value_error_message(node: ast.AST) -> str | None:
    if (isinstance(node, ast.Raise) and isinstance(node.exc, ast.Call) and isinstance(node.exc.func, ast.Name)
            and node.exc.func.id == "ValueError" and len(node.exc.args) == 1
            and isinstance(node.exc.args[0], ast.Constant) and isinstance(node.exc.args[0].value, str)):
        return node.exc.args[0].value
    return None


def _function(tree: ast.Module, name: str) -> ast.FunctionDef:
    for node in tree.body:
        if isinstance(node, ast.FunctionDef) and node.name == name:
            return node
    raise UpstreamDrift(f"function {name} not found in {RESEARCH_CHILD_REL}")


def _module_int(tree: ast.Module, name: str) -> int:
    for node in tree.body:
        if (isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name)
                and node.targets[0].id == name):
            value = ast.literal_eval(node.value)
            if type(value) is int:
                return value
    raise UpstreamDrift(f"integer {name} not found in {RESEARCH_CHILD_REL}")


def _str_set(node: ast.AST) -> frozenset[str] | None:
    if isinstance(node, ast.Set) and node.elts and all(isinstance(e, ast.Constant) and isinstance(e.value, str) for e in node.elts):
        return frozenset(e.value for e in node.elts)  # type: ignore[attr-defined]
    return None


def _one(items: list[Any], what: str) -> Any:
    unique = list(dict.fromkeys(items))
    if len(unique) != 1:
        raise UpstreamDrift(f"{what}: expected one shape, found {len(unique)}")
    return unique[0]


def read_upstream_facts(path: Path = RESEARCH_CHILD_PATH) -> UpstreamFacts:
    data = path.read_bytes()
    tree = ast.parse(data.decode("utf-8"), filename=str(path))
    loader = _function(tree, "_load_imported_entrypoint")
    # (a) the SyntaxError message: the first thing the loader can refuse.
    syntax = []
    for node in ast.walk(loader):
        if isinstance(node, ast.Try):
            for handler in node.handlers:
                if isinstance(handler.type, ast.Name) and handler.type.id == "SyntaxError":
                    syntax += [m for m in map(_value_error_message, handler.body) if m]
    syntax_message = _one(syntax, "SyntaxError message")
    # (b) the multi-definition branch: the If that imports research_alpha_definition.
    branches = []
    for node in ast.walk(loader):
        if isinstance(node, ast.If) and any(
                isinstance(s, ast.ImportFrom) and s.module == "portal_api.services.research_alpha_definition"
                and any(a.name == "load_research_alpha_definition" for a in s.names) for s in node.body):
            branches.append(node)
    branch = _one(branches, "multi-definition branch")
    columns = _one([s for s in map(_str_set, ast.walk(branch)) if s], "allowed column set")
    profile_message = _one([m for m in map(_value_error_message, ast.walk(branch)) if m], "profile message")
    bounds = []
    for node in ast.walk(branch):
        if (isinstance(node, ast.Compare) and isinstance(node.left, ast.Constant) and type(node.left.value) is int
                and len(node.ops) == 2 and all(isinstance(o, ast.LtE) for o in node.ops)
                and isinstance(node.comparators[1], ast.Name)):
            bounds.append((node.left.value, node.comparators[1].id))
    min_warmup, max_name = _one(bounds, "warmup bound")
    max_warmup = _module_int(tree, max_name)
    # (c) the per-bar loop of the P17 imported signal-notional task.
    p17 = _function(tree, "_run_p17_imported_signal_notional")
    pins = []
    for node in ast.walk(p17):
        if (isinstance(node, ast.Compare) and isinstance(node.left, ast.Call) and isinstance(node.left.func, ast.Name)
                and node.left.func.id == "len" and len(node.left.args) == 1 and isinstance(node.left.args[0], ast.Name)
                and node.left.args[0].id == "parameters" and len(node.ops) == 1 and isinstance(node.ops[0], ast.Gt)
                and isinstance(node.comparators[0], ast.Constant) and type(node.comparators[0].value) is int):
            pins.append(node.comparators[0].value)
    max_pins = _one(pins, "parameter count bound")
    loops = [n for n in ast.walk(p17) if isinstance(n, ast.For) and any(
        isinstance(c, ast.Call) and isinstance(c.func, ast.Name) and c.func.id == "entrypoint" for c in ast.walk(n))]
    if not loops:
        eval_fn = _function(tree, "_evaluate_imported_strategy")
        loops = [n for n in ast.walk(eval_fn) if isinstance(n, ast.For) and any(
            isinstance(c, ast.Call) and isinstance(c.func, ast.Name) and c.func.id == "entrypoint" for c in ast.walk(n))]
    loop = _one(loops, "per-bar loop")
    ctx_versions, out_versions, bounds_f, fills = [], [], [], []
    for node in ast.walk(loop):
        if isinstance(node, ast.Dict):
            for k, v in zip(node.keys, node.values):
                if isinstance(k, ast.Constant) and k.value == "schema_version" and isinstance(v, ast.Constant):
                    ctx_versions.append(v.value)
        if (isinstance(node, ast.Compare) and isinstance(node.left, ast.Call) and isinstance(node.left.func, ast.Attribute)
                and node.left.func.attr == "get" and node.left.args and isinstance(node.left.args[0], ast.Constant)
                and node.left.args[0].value == "schema_version" and isinstance(node.ops[0], ast.NotEq)
                and isinstance(node.comparators[0], ast.Constant)):
            out_versions.append(node.comparators[0].value)
        if (isinstance(node, ast.Compare) and len(node.ops) == 1 and isinstance(node.ops[0], ast.Gt)
                and isinstance(node.comparators[0], ast.Constant) and type(node.comparators[0].value) is float):
            bounds_f.append(node.comparators[0].value)
        if (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "append"
                and len(node.args) == 1 and isinstance(node.args[0], ast.Constant) and type(node.args[0].value) is float):
            fills.append(node.args[0].value)
    keys = _one([s for s in map(_str_set, ast.walk(loop)) if s], "output key set")
    messages = [m for m in (_value_error_message(n) for n in sorted(
        (n for n in ast.walk(loop) if isinstance(n, ast.Raise)), key=lambda n: n.lineno)) if m]
    if len(messages) != 2:
        raise UpstreamDrift(f"per-bar loop: expected 2 output messages, found {len(messages)}")
    return UpstreamFacts(
        syntax_message=syntax_message, min_warmup=min_warmup, max_warmup=max_warmup, allowed_columns=columns,
        profile_message=profile_message, max_pins=max_pins,
        context_schema_version=_one(ctx_versions, "context schema_version"),
        output_schema_version=_one(out_versions, "output schema_version"), output_keys=keys,
        max_abs_signal=_one(bounds_f, "signal magnitude bound"), output_contract_message=messages[0],
        signal_message=messages[1], warmup_fill_value=_one(fills, "warmup fill value"),
        file_sha256=hashlib.sha256(data).hexdigest(),
    )


_FACTS: UpstreamFacts | None = None


def upstream_facts() -> UpstreamFacts:
    global _FACTS
    if _FACTS is None:
        try:
            _FACTS = read_upstream_facts()
        except UpstreamDrift as exc:
            raise PreviewError(PREVIEW_LOADER_UNAVAILABLE, f"upstream drift: {exc}", code=PREVIEW_UPSTREAM_DRIFT) from None
        except (OSError, SyntaxError, ValueError) as exc:
            raise PreviewError(PREVIEW_LOADER_UNAVAILABLE, f"{RESEARCH_CHILD_REL} unreadable ({type(exc).__name__})",
                               code=PREVIEW_UPSTREAM_DRIFT) from None
    return _FACTS


# --------------------------------------------------------------- loading


@dataclass
class LoadOutcome:
    entrypoint: Callable[[dict[str, Any]], Any]
    contract: dict[str, Any]
    receipt: dict[str, Any] = field(default_factory=dict)


def _sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _rel(path: Path) -> str:
    try:
        return path.resolve().relative_to(BACKEND_SRC).as_posix()
    except ValueError:
        return path.name


def _receipt(strategy: str, files: list[Path], entrypoint: str, classification: str,
             extra: dict[str, Any] | None = None, notes: list[str] | None = None) -> dict[str, Any]:
    out = {"strategy": strategy, "files": [{"path": _rel(p), "sha256": "sha256:" + _sha256_file(p)} for p in files],
           "python": platform.python_version(), "entrypoint": entrypoint, "classification": classification,
           "notes": notes or []}
    out.update(extra or {})
    return out


def read_entrypoint(source_text: str, facts_syntax_message: Callable[[], str]) -> tuple[ast.Module, str, dict[str, Any]]:
    """Parse once to read the literal ALPHA_CONTRACT (the job carries no entrypoint, S4_COMMON §Job)."""
    try:
        tree = ast.parse(source_text, filename="<imported-alpha>", mode="exec")
    except (SyntaxError, ValueError, MemoryError, RecursionError):
        raise PreviewError(PREVIEW_SOURCE_REJECTED, facts_syntax_message(), origin="UPSTREAM") from None
    literal = None
    for node in tree.body:
        if (isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name)
                and node.targets[0].id == "ALPHA_CONTRACT"):
            try:
                literal = ast.literal_eval(node.value)
            except (ValueError, TypeError, MemoryError, RecursionError):
                literal = None
            break
    if not isinstance(literal, dict):
        raise PreviewError(PREVIEW_SOURCE_REJECTED, "ALPHA_CONTRACT is not a module-level literal object",
                           code=PREVIEW_ENTRYPOINT_UNREADABLE)
    if literal.get("schema_version") != SOURCE_SCHEMA_VERSION:
        raise PreviewError(PREVIEW_RUNTIME_UNSUPPORTED,
                           f"runtime contract {str(literal.get('schema_version'))[:80]!r} is not {SOURCE_SCHEMA_VERSION}; "
                           "it needs its own runtime pack (HF-V11-13)")
    entry = literal.get("entrypoint")
    if not isinstance(entry, str) or not entry.isidentifier():
        raise PreviewError(PREVIEW_SOURCE_REJECTED, "ALPHA_CONTRACT.entrypoint is not one identifier",
                           code=PREVIEW_ENTRYPOINT_UNREADABLE)
    return tree, entry, literal


def is_multi_definition(tree: ast.Module) -> bool:
    """The dispatch condition of ``_load_imported_entrypoint`` (classes or more than one definition)."""
    definitions = [node for node in tree.body if isinstance(node, (ast.FunctionDef, ast.ClassDef))]
    return any(isinstance(node, ast.ClassDef) for node in definitions) or len(definitions) > 1


def _import_research_child() -> tuple[Any | None, str]:
    if str(BACKEND_SRC) not in sys.path:
        sys.path.append(str(BACKEND_SRC))
    try:
        import importlib

        module = importlib.import_module("portal_api.workers.research_child")
    except Exception as exc:  # noqa: BLE001 - any import failure = runtime absent
        name = getattr(exc, "name", None)
        what = f"{type(exc).__name__} {name}" if isinstance(name, str) and name.isidentifier() else type(exc).__name__
        return None, f"portal backend runtime absent ({what})"  # never a path or a message with one
    if not callable(getattr(module, "_load_imported_entrypoint", None)):
        return None, "portal_api.workers.research_child has no _load_imported_entrypoint"
    return module, ""


_DEFINITION_MODULE: Any = None


def _definition_module() -> Any:
    global _DEFINITION_MODULE
    if _DEFINITION_MODULE is None:
        spec = importlib.util.spec_from_file_location("ai_native_preview_upstream_research_alpha_definition",
                                                      DEFINITION_PATH)
        if spec is None or spec.loader is None:
            raise PreviewError(PREVIEW_LOADER_UNAVAILABLE, f"{DEFINITION_REL} cannot be loaded by path")
        module = importlib.util.module_from_spec(spec)
        try:
            spec.loader.exec_module(module)
        except Exception as exc:  # noqa: BLE001 - e.g. ast.Match missing on Python 3.9
            raise PreviewError(PREVIEW_LOADER_UNAVAILABLE,
                               f"{DEFINITION_REL} does not load on Python {platform.python_version()} "
                               f"({type(exc).__name__})") from None
        if not callable(getattr(module, "load_research_alpha_definition", None)):
            raise PreviewError(PREVIEW_LOADER_UNAVAILABLE, f"{DEFINITION_REL} has no load_research_alpha_definition",
                               code=PREVIEW_UPSTREAM_DRIFT)
        _DEFINITION_MODULE = module
    return _DEFINITION_MODULE


def definition_validator() -> Callable[..., Any]:
    """A3 U-R6: ``validate_research_alpha_definition`` of the loader's own module (helpers are its declared symbols)."""
    module = _definition_module()
    validate = getattr(module, "validate_research_alpha_definition", None)
    if not callable(validate):
        raise PreviewError(PREVIEW_LOADER_UNAVAILABLE, f"{DEFINITION_REL} has no validate_research_alpha_definition", code=PREVIEW_UPSTREAM_DRIFT)
    return validate


def _tag(exc: PreviewError, strategy: str) -> PreviewError:
    exc.strategy = strategy
    return exc


def load(source_text: str, *, preferred: str, allow_definition_file: bool) -> LoadOutcome:
    """Resolve a strategy and return the entrypoint, the verbatim contract and the receipt."""
    tree, entry, _literal = read_entrypoint(source_text, lambda: upstream_facts().syntax_message)
    multi = is_multi_definition(tree)
    classification = "MULTI_DEFINITION" if multi else "SINGLE_FUNCTION"
    notes: list[str] = []
    if preferred == RESEARCH_CHILD:
        module, why = _import_research_child()
        if module is not None:
            try:
                fn, contract = module._load_imported_entrypoint(source_text, expected_entrypoint=entry)
            except ValueError as exc:
                raise _tag(PreviewError(PREVIEW_SOURCE_REJECTED, str(exc), origin="UPSTREAM"), RESEARCH_CHILD) from None
            except ImportError as exc:
                # research_child imported, but its multi-definition path imports the portal_api.services
                # package (jsonschema, …): the runtime is incomplete, so it is absent for this source.
                name = getattr(exc, "name", None)
                why = f"portal backend runtime incomplete ({type(exc).__name__}" + (
                    f" {name})" if isinstance(name, str) and name.replace(".", "_").isidentifier() else ")")
            except (RecursionError, MemoryError) as exc:
                raise _tag(PreviewError(PREVIEW_SOURCE_REJECTED, f"the upstream loader stopped ({type(exc).__name__})"),
                           RESEARCH_CHILD) from None
            else:
                files = [Path(module.__file__)]
                if multi:
                    files.append(DEFINITION_PATH)
                return LoadOutcome(fn, contract, _receipt(RESEARCH_CHILD, files, entry, classification))
        notes.append(why)
    else:
        notes.append("RESEARCH_CHILD not requested (AI_NATIVE_PREVIEW_PYTHON unset)")
    if not allow_definition_file:
        raise PreviewError(PREVIEW_LOADER_UNAVAILABLE, "; ".join(notes + ["DEFINITION_FILE not allowed by the job"]))
    if not multi:
        raise PreviewError(PREVIEW_LOADER_UNAVAILABLE, "; ".join(notes + [
            "a single-function source loads only through research_child (backend runtime); BR-50"]))
    try:
        facts = upstream_facts()
        module = _definition_module()
        try:
            fn, contract = module.load_research_alpha_definition(source_text, expected_entrypoint=entry)
        except ValueError as exc:
            raise PreviewError(PREVIEW_SOURCE_REJECTED, str(exc), origin="UPSTREAM") from None
        except (RecursionError, MemoryError) as exc:
            raise PreviewError(PREVIEW_SOURCE_REJECTED, f"the upstream loader stopped ({type(exc).__name__})") from None
        warmup, required = contract.get("warmup_bars"), contract.get("required_columns")
        if (type(warmup) is not int or not facts.min_warmup <= warmup <= facts.max_warmup
                or not isinstance(required, list) or not required
                or any(column not in facts.allowed_columns for column in required)):
            raise PreviewError(PREVIEW_SOURCE_REJECTED, facts.profile_message, origin="UPSTREAM")
    except PreviewError as exc:
        exc.notes = notes
        raise _tag(exc, DEFINITION_FILE) from None
    return LoadOutcome(fn, contract, _receipt(DEFINITION_FILE, [DEFINITION_PATH, RESEARCH_CHILD_PATH], entry,
                                              classification, {"bounds": facts.as_receipt()}, notes))


__all__ = ["DEFINITION_FILE", "RESEARCH_CHILD", "LoadOutcome", "UpstreamDrift", "UpstreamFacts", "definition_validator",
           "is_multi_definition", "load", "read_upstream_facts", "upstream_facts"]
