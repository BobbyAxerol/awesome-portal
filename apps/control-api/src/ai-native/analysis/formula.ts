/**
 * S3-B1 · formula.v1 static check (DX-91), run at creation so an invalid
 * expression is a typed 422 `ANALYSIS_FORMULA_INVALID` before anything is
 * queued. The worker evaluates the same grammar; this file never evaluates.
 *
 * Grammar: numbers (decimal, optional exponent), the operators + - * / **,
 * unary + and -, parentheses, names, and calls of the fixed function list
 * (`AI_NATIVE_FORMULA_FUNCTIONS`). A bare name must be a declared series or
 * scalar (or a bar column when a binding is named); a call must name an
 * allowed function. Anything else — attributes, subscripts, strings,
 * keywords, dunder names, unknown names, more than 512 tokens or nesting
 * deeper than 64 — is refused with a reason code.
 */

import { AI_NATIVE_FORMULA_FUNCTIONS } from "../session.contract";

export const FORMULA_BAR_COLUMNS = ["open", "high", "low", "close", "volume"] as const;

export type FormulaCheck = { ok: true; names: string[] } | { ok: false; reason: string; detail: string };

type Token = { kind: "num" | "name" | "op" | "lparen" | "rparen" | "comma"; text: string };

const FUNCTIONS: ReadonlySet<string> = new Set(AI_NATIVE_FORMULA_FUNCTIONS);

function tokenize(expression: string): Token[] | { reason: string; detail: string } {
  const tokens: Token[] = [];
  let index = 0;
  while (index < expression.length) {
    const rest = expression.slice(index);
    const space = /^\s+/.exec(rest);
    if (space) { index += space[0].length; continue; }
    const number = /^(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?/.exec(rest);
    if (number) {
      const after = expression[index + number[0].length];
      if (after !== undefined && /[A-Za-z_.]/.test(after)) return { reason: "FORMULA_SYNTAX", detail: `unexpected character after number at ${index}` };
      tokens.push({ kind: "num", text: number[0] }); index += number[0].length; continue;
    }
    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest);
    if (name) {
      if (expression[index + name[0].length] === ".") return { reason: "FORMULA_ATTRIBUTE_NOT_ALLOWED", detail: `attribute access after ${name[0]}` };
      tokens.push({ kind: "name", text: name[0] }); index += name[0].length; continue;
    }
    if (rest.startsWith("**")) { tokens.push({ kind: "op", text: "**" }); index += 2; continue; }
    const char = rest[0]!;
    if ("+-*/".includes(char)) { tokens.push({ kind: "op", text: char }); index += 1; continue; }
    if (char === "(") { tokens.push({ kind: "lparen", text: char }); index += 1; continue; }
    if (char === ")") { tokens.push({ kind: "rparen", text: char }); index += 1; continue; }
    if (char === ",") { tokens.push({ kind: "comma", text: char }); index += 1; continue; }
    return { reason: "FORMULA_TOKEN_NOT_ALLOWED", detail: `character ${JSON.stringify(char)} at ${index} is not part of formula.v1` };
    }
  return tokens;
}

/** Validate one expression against the declared names. Pure. */
export function checkFormula(expression: string, declared: readonly string[]): FormulaCheck {
  const lexed = tokenize(expression);
  if (!Array.isArray(lexed)) return { ok: false, ...lexed };
  if (lexed.length === 0) return { ok: false, reason: "FORMULA_SYNTAX", detail: "empty expression" };
  if (lexed.length > 512) return { ok: false, reason: "FORMULA_TOO_LARGE", detail: "more than 512 tokens" };
  const allowed = new Set(declared);
  const used = new Set<string>();
  let position = 0;
  const peek = () => lexed[position];
  const fail = (reason: string, detail: string): never => { throw Object.assign(new Error(detail), { reason }); };

  const expr = (depth: number): void => {
    if (depth > 64) fail("FORMULA_TOO_DEEP", "nesting deeper than 64");
    term(depth);
    while (peek()?.kind === "op" && (peek()!.text === "+" || peek()!.text === "-")) { position += 1; term(depth); }
  };
  const term = (depth: number): void => {
    unary(depth);
    while (peek()?.kind === "op" && (peek()!.text === "*" || peek()!.text === "/")) { position += 1; unary(depth); }
  };
  const unary = (depth: number): void => {
    if (peek()?.kind === "op" && (peek()!.text === "+" || peek()!.text === "-")) { position += 1; unary(depth + 1); return; }
    power(depth);
  };
  const power = (depth: number): void => {
    atom(depth);
    if (peek()?.kind === "op" && peek()!.text === "**") { position += 1; unary(depth + 1); }
  };
  const atom = (depth: number): void => {
    const token = peek();
    if (!token) fail("FORMULA_SYNTAX", "expression ends early");
    if (token!.kind === "num") { position += 1; return; }
    if (token!.kind === "lparen") {
      position += 1; expr(depth + 1);
      if (peek()?.kind !== "rparen") fail("FORMULA_SYNTAX", "missing closing parenthesis");
      position += 1; return;
    }
    if (token!.kind === "name") {
      const name = token!.text;
      if (name.startsWith("_")) fail("FORMULA_NAME_NOT_ALLOWED", `the name ${name} is not allowed`);
      position += 1;
      if (peek()?.kind === "lparen") {
        if (!FUNCTIONS.has(name)) fail("FORMULA_CALL_NOT_ALLOWED", `${name} is not an allowed function`);
        position += 1;
        if (peek()?.kind === "rparen") fail("FORMULA_SYNTAX", `${name} needs at least one argument`);
        expr(depth + 1);
        while (peek()?.kind === "comma") { position += 1; expr(depth + 1); }
        if (peek()?.kind !== "rparen") fail("FORMULA_SYNTAX", `missing closing parenthesis of ${name}`);
        position += 1; return;
      }
      if (!allowed.has(name)) fail("FORMULA_NAME_NOT_ALLOWED", `the name ${name} is not a declared series, scalar or allowed function`);
      used.add(name); return;
    }
    fail("FORMULA_SYNTAX", `unexpected ${token!.text}`);
  };

  try {
    expr(0);
    if (position !== lexed.length) fail("FORMULA_SYNTAX", `unexpected ${lexed[position]!.text}`);
  } catch (error) {
    const reason = (error as { reason?: string }).reason ?? "FORMULA_SYNTAX";
    return { ok: false, reason, detail: (error as Error).message.slice(0, 300) };
  }
  return { ok: true, names: [...used].sort() };
}
