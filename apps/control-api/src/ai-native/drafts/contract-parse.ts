/**
 * S11-B1 (BR-59, BR-60, F7-18 / BR-62) · a static read of a draft's
 * `ALPHA_CONTRACT` literal: never executed, never imported, never evaluated.
 *
 * The source is scanned for exactly one module-level `ALPHA_CONTRACT = …`
 * assignment (column 0); its value is read as a Python literal of the subset
 * JSON can hold (dict with string keys, list, tuple, str, int, float, True,
 * False, None, unary sign on a number, adjacent string concatenation). Any
 * other expression (a name, a call, an operator, a comprehension, a set, a
 * bytes or f-string) is a typed PARSE_FAILED with its line, never a guess.
 * The parsed dict is then projected with the research declaration projector
 * (`projectResearchAlphaVersionDeclaration`, read-only import) so the
 * parameter vocabulary is exactly the one Import registers.
 *
 * Line spans (1-based, inclusive) of the contract, of each top-level key,
 * of each `parameter_space` entry and of the entrypoint `def` are recorded;
 * they are located by this AI Native parse, not by the upstream analyser.
 *
 * What this module never does: run Python, read a file, invent a default for
 * a range (the V1 vocabulary declares none), widen the projector's
 * vocabulary, or call a draft's declared `version` a registered version.
 */

import {
  projectResearchAlphaVersionDeclaration,
  type ResearchAlphaParameterDeclaration,
  type ResearchAlphaVersionDeclaration,
} from "../../research/alpha-version-declaration";

/** Bounds of the literal read (a contract is small; a larger value is refused, never truncated). */
export const ALPHA_CONTRACT_PARSE_LIMITS = Object.freeze({
  literalBytesMax: 65_536,
  depthMax: 16,
  nodesMax: 4_096,
  versionLabelMax: 64,
});

export type AlphaContractParseState = "PARSED" | "NO_CONTRACT" | "PARSE_FAILED";
export type AlphaContractParseReason =
  | "CONTRACT_NOT_DECLARED"
  | "CONTRACT_AMBIGUOUS"
  | "CONTRACT_NOT_LITERAL"
  | "CONTRACT_NOT_A_DICT"
  | "CONTRACT_TOO_LARGE"
  | "CONTRACT_STRING_UNSUPPORTED"
  | "CONTRACT_NUMBER_UNSUPPORTED";

export interface LineSpan {
  start_line: number;
  end_line: number;
}

export interface AlphaContractSpans {
  contract: LineSpan | null;
  keys: Record<string, LineSpan>;
  parameters: Record<string, LineSpan>;
  entrypoint: LineSpan | null;
}

export interface AlphaContractParse {
  state: AlphaContractParseState;
  reason_code: AlphaContractParseReason | null;
  message: string | null;
  /** The line a PARSE_FAILED stopped at (null otherwise). */
  line: number | null;
  /** The literal as read (JSON values only), or null. */
  contract: Record<string, unknown> | null;
  /** `ALPHA_CONTRACT["version"]` verbatim when it is a bounded label; a draft's declared version, never a registered one. */
  version_label: string | null;
  spans: AlphaContractSpans;
}

/** The contract projected with the Import vocabulary, or why it does not project. */
export type AlphaContractDeclaration =
  | { state: "VALID"; reason: null; declaration: ResearchAlphaVersionDeclaration; schema_version: string | null }
  | { state: "INVALID"; reason: string; declaration: null; schema_version: string | null };

class LiteralError extends Error {
  constructor(readonly reason: AlphaContractParseReason, message: string, readonly offset: number) {
    super(message);
    this.name = "LiteralError";
  }
}

const VERSION_LABEL = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$/;
const ASSIGNMENT = /^ALPHA_CONTRACT[ \t]*(?::[^=\n]*)?=(?!=)/gm;

/** 1-based line of a character offset. */
function lineAt(text: string, offset: number): number {
  let line = 1;
  for (let index = 0; index < offset && index < text.length; index += 1) if (text.charCodeAt(index) === 10) line += 1;
  return line;
}

interface Node {
  value: unknown;
  start: number;
  end: number;
  /** Object entries with the offsets of each key and value end (dicts only). */
  entries?: Array<{ key: string; keyStart: number; valueEnd: number; value: Node }>;
}

/** A recursive-descent reader of the Python literal subset, starting at `offset`. */
class LiteralReader {
  private nodes = 0;

  constructor(private readonly text: string, private position: number, private readonly origin: number) {}

  get offset(): number {
    return this.position;
  }

  /** Whitespace, comments and line continuations (inside brackets newlines are whitespace too). */
  private skip(insideBrackets: boolean): void {
    for (;;) {
      const char = this.text[this.position];
      if (char === " " || char === "\t" || char === "\r" || char === "\f") this.position += 1;
      else if (char === "\\" && this.text[this.position + 1] === "\n") this.position += 2;
      else if (char === "\n" && insideBrackets) this.position += 1;
      else if (char === "#" && insideBrackets) {
        while (this.position < this.text.length && this.text[this.position] !== "\n") this.position += 1;
      } else return;
    }
  }

  private fail(reason: AlphaContractParseReason, message: string): never {
    throw new LiteralError(reason, message, this.position);
  }

  private count(): void {
    this.nodes += 1;
    if (this.nodes > ALPHA_CONTRACT_PARSE_LIMITS.nodesMax) this.fail("CONTRACT_TOO_LARGE", `the literal holds more than ${ALPHA_CONTRACT_PARSE_LIMITS.nodesMax} values`);
    if (this.position - this.origin > ALPHA_CONTRACT_PARSE_LIMITS.literalBytesMax) this.fail("CONTRACT_TOO_LARGE", "the literal is larger than 65 536 characters");
  }

  /** The top-level value (newlines outside brackets end it). */
  top(): Node {
    this.skip(false);
    const node = this.value(0, false);
    this.skip(false);
    const rest = this.text[this.position];
    if (rest !== undefined && rest !== "\n" && rest !== "#" && rest !== ";") this.fail("CONTRACT_NOT_LITERAL", "the value continues with an expression that is not a literal");
    return node;
  }

  private value(depth: number, inside: boolean): Node {
    if (depth > ALPHA_CONTRACT_PARSE_LIMITS.depthMax) this.fail("CONTRACT_TOO_LARGE", `the literal nests deeper than ${ALPHA_CONTRACT_PARSE_LIMITS.depthMax}`);
    this.count();
    this.skip(inside);
    const start = this.position;
    const char = this.text[this.position];
    if (char === "{") return this.dict(depth, start);
    if (char === "[") return this.sequence(depth, start, "]");
    if (char === "(") return this.sequence(depth, start, ")");
    if (char === "\"" || char === "'" || (char !== undefined && /[rRuUbBfF]/.test(char) && /^[rRuUbBfF]{1,2}["']/.test(this.text.slice(this.position, this.position + 3)))) {
      return this.strings(inside, start);
    }
    if (char === "-" || char === "+" || (char !== undefined && /[0-9.]/.test(char))) return this.number(start, inside);
    const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(this.text.slice(this.position, this.position + 64))?.[0] ?? null;
    if (word === "True" || word === "False" || word === "None") {
      this.position += word.length;
      return { value: word === "None" ? null : word === "True", start, end: this.position };
    }
    return this.fail("CONTRACT_NOT_LITERAL", word ? `\`${word}\` is a name, not a literal` : "the value is not a literal");
  }

  private dict(depth: number, start: number): Node {
    this.position += 1;
    const value: Record<string, unknown> = {};
    const entries: NonNullable<Node["entries"]> = [];
    for (;;) {
      this.skip(true);
      if (this.text[this.position] === "}") {
        this.position += 1;
        return { value, start, end: this.position, entries };
      }
      const keyStart = this.position;
      const key = this.value(depth + 1, true);
      if (typeof key.value !== "string") this.fail("CONTRACT_NOT_LITERAL", "a dict key is not a string");
      this.skip(true);
      if (this.text[this.position] !== ":") this.fail("CONTRACT_NOT_LITERAL", "a set or an expression is not a contract literal");
      this.position += 1;
      const item = this.value(depth + 1, true);
      // Python keeps the last value of a repeated key.
      value[key.value as string] = item.value;
      const existing = entries.findIndex((entry) => entry.key === key.value);
      if (existing >= 0) entries.splice(existing, 1);
      entries.push({ key: key.value as string, keyStart, valueEnd: item.end, value: item });
      this.skip(true);
      const next = this.text[this.position];
      if (next === ",") this.position += 1;
      else if (next !== "}") this.fail("CONTRACT_NOT_LITERAL", "a dict entry is followed by an expression");
    }
  }

  private sequence(depth: number, start: number, close: "]" | ")"): Node {
    this.position += 1;
    const items: Node[] = [];
    let commas = 0;
    for (;;) {
      this.skip(true);
      if (this.text[this.position] === close) {
        this.position += 1;
        // `(x)` is x; `(x,)` and `()` are tuples.
        if (close === ")" && items.length === 1 && commas === 0) return { ...items[0]!, start, end: this.position };
        return { value: items.map((item) => item.value), start, end: this.position };
      }
      items.push(this.value(depth + 1, true));
      this.skip(true);
      const next = this.text[this.position];
      if (next === ",") {
        commas += 1;
        this.position += 1;
      } else if (next !== close) this.fail("CONTRACT_NOT_LITERAL", "a list item is followed by an expression");
    }
  }

  private strings(inside: boolean, start: number): Node {
    let out = "";
    for (;;) {
      out += this.string();
      const save = this.position;
      this.skip(inside);
      const char = this.text[this.position];
      const more = char === "\"" || char === "'" || (char !== undefined && /^[rRuUbBfF]{1,2}["']/.test(this.text.slice(this.position, this.position + 3)));
      if (!more) {
        this.position = save;
        return { value: out, start, end: this.position };
      }
    }
  }

  private string(): string {
    const prefix = /^[rRuUbBfF]{0,2}/.exec(this.text.slice(this.position, this.position + 2))?.[0] ?? "";
    if (/[bBfF]/.test(prefix)) this.fail("CONTRACT_STRING_UNSUPPORTED", "bytes and f-strings are not contract literals");
    const raw = /[rR]/.test(prefix);
    this.position += prefix.length;
    const quote = this.text[this.position]!;
    const triple = this.text.slice(this.position, this.position + 3) === quote.repeat(3);
    const closing = triple ? quote.repeat(3) : quote;
    this.position += closing.length;
    let out = "";
    for (;;) {
      if (this.position >= this.text.length) this.fail("CONTRACT_NOT_LITERAL", "a string is not closed");
      if (this.text.startsWith(closing, this.position)) {
        this.position += closing.length;
        return out;
      }
      const char = this.text[this.position]!;
      if (char === "\n" && !triple) this.fail("CONTRACT_NOT_LITERAL", "a string is not closed on its line");
      if (char === "\\" && !raw) {
        out += this.escape();
        continue;
      }
      if (char === "\\" && raw) {
        out += this.text.slice(this.position, this.position + 2);
        this.position += 2;
        continue;
      }
      out += char;
      this.position += 1;
    }
  }

  private escape(): string {
    const next = this.text[this.position + 1];
    const simple: Record<string, string> = { "\\": "\\", "'": "'", "\"": "\"", n: "\n", t: "\t", r: "\r", a: "\u0007", b: "\b", f: "\f", v: "\v", "0": "\0", "\n": "" };
    if (next !== undefined && next in simple && !(next === "0" && /[0-7]/.test(this.text[this.position + 2] ?? ""))) {
      this.position += 2;
      return simple[next]!;
    }
    const hex = (length: number) => {
      const digits = this.text.slice(this.position + 2, this.position + 2 + length);
      if (!new RegExp(`^[0-9a-fA-F]{${length}}$`).test(digits)) this.fail("CONTRACT_STRING_UNSUPPORTED", "a string escape is not valid");
      const code = Number.parseInt(digits, 16);
      if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) this.fail("CONTRACT_STRING_UNSUPPORTED", "a string escape names no character");
      this.position += 2 + length;
      return String.fromCodePoint(code);
    };
    if (next === "x") return hex(2);
    if (next === "u") return hex(4);
    if (next === "U") return hex(8);
    return this.fail("CONTRACT_STRING_UNSUPPORTED", "a string escape is not supported in a contract literal");
  }

  private number(start: number, inside: boolean): Node {
    let sign = 1;
    while (this.text[this.position] === "-" || this.text[this.position] === "+") {
      if (this.text[this.position] === "-") sign = -sign;
      this.position += 1;
      this.skip(inside);
    }
    const match = /^(?:(?:[0-9](?:_?[0-9])*)?\.[0-9](?:_?[0-9])*|[0-9](?:_?[0-9])*\.?)(?:[eE][+-]?[0-9](?:_?[0-9])*)?/.exec(this.text.slice(this.position, this.position + 400));
    if (!match || match[0] === "") this.fail("CONTRACT_NOT_LITERAL", "a sign is not followed by a number");
    const spelled = match[0];
    const after = this.text[this.position + spelled.length];
    if (after !== undefined && /[A-Za-z0-9_]/.test(after)) this.fail("CONTRACT_NUMBER_UNSUPPORTED", "hex, octal, binary, complex and suffixed numbers are not contract literals");
    const plain = spelled.replaceAll("_", "");
    if (/^0[0-9]+$/.test(plain)) this.fail("CONTRACT_NUMBER_UNSUPPORTED", "a leading zero is not a Python integer");
    const isFloat = /[.eE]/.test(plain);
    const value = sign * Number(plain);
    if (!Number.isFinite(value) || (!isFloat && !Number.isSafeInteger(value))) this.fail("CONTRACT_NUMBER_UNSUPPORTED", "the number is outside the range JSON carries exactly");
    this.position += spelled.length;
    return { value: value === 0 ? 0 : value, start, end: this.position };
  }
}

function emptySpans(): AlphaContractSpans {
  return { contract: null, keys: {}, parameters: {}, entrypoint: null };
}

function result(state: AlphaContractParseState, fields: Partial<AlphaContractParse> = {}): AlphaContractParse {
  return { state, reason_code: null, message: null, line: null, contract: null, version_label: null, spans: emptySpans(), ...fields };
}

/** The `def <entrypoint>(` at column 0 and the lines up to the next top-level statement. */
function entrypointSpan(text: string, entrypoint: unknown): LineSpan | null {
  if (typeof entrypoint !== "string" || !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(entrypoint)) return null;
  const lines = text.split("\n");
  const start = lines.findIndex((line) => new RegExp(`^(?:async[ \\t]+)?def[ \\t]+${entrypoint}[ \\t]*\\(`).test(line));
  if (start < 0) return null;
  let end = start;
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    if (!/^[ \t]/.test(line)) break;
    end = index;
  }
  return { start_line: start + 1, end_line: end + 1 };
}

/** Read `ALPHA_CONTRACT` from a draft source without running it (BR-59). */
export function parseAlphaContract(sourceText: string): AlphaContractParse {
  const matches = [...sourceText.matchAll(ASSIGNMENT)];
  if (matches.length === 0) {
    return result("NO_CONTRACT", { reason_code: "CONTRACT_NOT_DECLARED", message: "The source declares no module-level ALPHA_CONTRACT." });
  }
  if (matches.length > 1) {
    return result("PARSE_FAILED", { reason_code: "CONTRACT_AMBIGUOUS", message: "ALPHA_CONTRACT is assigned more than once; the static read does not choose one.",
      line: lineAt(sourceText, matches[1]!.index!) });
  }
  const assignment = matches[0]!;
  const valueAt = assignment.index! + assignment[0].length;
  const reader = new LiteralReader(sourceText, valueAt, valueAt);
  let node: Node;
  try {
    node = reader.top();
  } catch (error) {
    if (!(error instanceof LiteralError)) throw error;
    return result("PARSE_FAILED", { reason_code: error.reason, message: `ALPHA_CONTRACT is not read statically: ${error.message}.`.slice(0, 500), line: lineAt(sourceText, error.offset) });
  }
  if (!node.entries || node.value === null || typeof node.value !== "object" || Array.isArray(node.value)) {
    return result("PARSE_FAILED", { reason_code: "CONTRACT_NOT_A_DICT", message: "ALPHA_CONTRACT is a literal but not a dict.", line: lineAt(sourceText, node.start) });
  }
  const contract = node.value as Record<string, unknown>;
  const spans = emptySpans();
  spans.contract = { start_line: lineAt(sourceText, assignment.index!), end_line: lineAt(sourceText, node.end - 1) };
  for (const entry of node.entries) {
    spans.keys[entry.key] = { start_line: lineAt(sourceText, entry.keyStart), end_line: lineAt(sourceText, entry.valueEnd - 1) };
    if (entry.key === "parameter_space" && entry.value.entries) {
      for (const parameter of entry.value.entries) {
        spans.parameters[parameter.key] = { start_line: lineAt(sourceText, parameter.keyStart), end_line: lineAt(sourceText, parameter.valueEnd - 1) };
      }
    }
  }
  spans.entrypoint = entrypointSpan(sourceText, contract.entrypoint);
  const version = contract.version;
  const label = typeof version === "string" && VERSION_LABEL.test(version) ? version : null;
  return result("PARSED", { contract, version_label: label, spans });
}

/** The Import projection of a parsed contract (`research.alpha-version-declaration.v1`), never widened. */
export function declarationOf(parse: AlphaContractParse): AlphaContractDeclaration | null {
  if (parse.state !== "PARSED" || parse.contract === null) return null;
  const schemaVersion = typeof parse.contract.schema_version === "string" ? parse.contract.schema_version.slice(0, 120) : null;
  const entrypoint = parse.contract.entrypoint;
  try {
    const declaration = projectResearchAlphaVersionDeclaration(parse.contract, typeof entrypoint === "string" ? entrypoint : "");
    return { state: "VALID", reason: null, declaration, schema_version: schemaVersion };
  } catch (error) {
    const reason = error instanceof Error && error.message ? error.message : "The contract does not project onto the Import vocabulary.";
    return { state: "INVALID", reason: reason.slice(0, 500), declaration: null, schema_version: schemaVersion };
  }
}

export type DeclaredScalar = string | number | boolean | null;

/** True when a pin value (integer, string or `{ decimal }`) spells the declared fixed scalar. */
export function pinMatchesFixed(pin: number | string | { decimal: string }, fixed: DeclaredScalar): boolean {
  if (typeof pin === "object") return typeof fixed === "number" && Number(pin.decimal) === fixed;
  return pin === fixed;
}

/**
 * BR-60: the pins a preview of these bytes needs. Every declared parameter is
 * passed to the entrypoint verbatim, so every name is required; a fixed one
 * must spell its declared value. Null when the declaration is not VALID (the
 * worker's loader stays the authority then).
 */
export function pinRequirements(declaration: AlphaContractDeclaration | null, pins: Readonly<Record<string, number | string | { decimal: string }>>):
  { missing: string[]; fixedMismatch: Array<{ name: string; declared: DeclaredScalar }>; fixed: Record<string, DeclaredScalar> } | null {
  if (declaration === null || declaration.state !== "VALID") return null;
  const missing: string[] = [];
  const fixedMismatch: Array<{ name: string; declared: DeclaredScalar }> = [];
  const fixed: Record<string, DeclaredScalar> = {};
  for (const [name, spec] of Object.entries(declaration.declaration.parameter_space) as Array<[string, ResearchAlphaParameterDeclaration]>) {
    if (spec.kind === "fixed") fixed[name] = spec.value;
    const pin = pins[name];
    if (pin === undefined) missing.push(name);
    else if (spec.kind === "fixed" && !pinMatchesFixed(pin, spec.value)) fixedMismatch.push({ name, declared: spec.value });
  }
  return { missing, fixedMismatch, fixed };
}
