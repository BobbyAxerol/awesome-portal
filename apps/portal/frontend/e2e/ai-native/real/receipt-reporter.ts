/**
 * Keeps every attempt of a real-lane test (S12-P10, A2 §11.6): its trace,
 * screenshots and error text are copied into the owner-only cell home before
 * the next run cleans the Playwright output directory, so a failed attempt is
 * kept before any retry. A passing attempt is kept the same way; its folder is
 * the receipt's `qualification_id`, which `writeReceipt` annotates.
 *
 * A trace records request headers and bodies, so each copied trace is passed
 * through `cell/redact_trace.py` (S12-P11, QE-T084): session / CSRF cookies and
 * the CSRF header are replaced by `<redacted>`. A trace that cannot be
 * redacted is deleted, never kept as recorded.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { Reporter, TestCase, TestResult } from "@playwright/test/reporter";

const HOME = process.env.AI_NATIVE_CELL_HOME ?? `${process.env.HOME}/.config/ai-native-cell`;
const ANSI = /\u001b\[[0-9;]*m/g;
const REDACT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "upgrade", "ai_native_loop", "implementation", "cell", "redact_trace.py");

/** True when the trace was rewritten without session secrets; the trace is deleted otherwise. */
function redactTrace(file: string): boolean {
  try {
    execFileSync("python3", ["-I", REDACT, file], { stdio: "ignore" });
    return true;
  } catch {
    rmSync(file, { force: true });
    return false;
  }
}

function commit12(): string {
  return (JSON.parse(readFileSync(join(HOME, "cell-identity.json"), "utf8")) as { git_commit: string }).git_commit.slice(0, 12);
}

function sha16(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 16);
}

export default class ReceiptReporter implements Reporter {
  onTestEnd(test: TestCase, result: TestResult): void {
    // S12-P13: a wave test (QE-P<n>…) is its own id up to the colon; a journey (QE-J01…) groups its attempts.
    const prefix = /^(Q[EF]-P\d+[a-z]?-[^:\s]+|Q[EF]-[A-Z0-9]+(?:-\d+)?)/.exec(test.title)?.[1] ?? "UNMAPPED";
    const annotations = [...(result.annotations ?? []), ...test.annotations];
    const ids = annotations.filter((entry) => entry.type === "qualification_id").map((entry) => entry.description ?? "");
    const name = ids[0] || `${prefix}-attempt-${result.startTime.toISOString().replace(/[:.]/g, "")}`;
    const dir = join(HOME, "receipts", commit12(), "attempts", name);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const files: { name: string; kind: string; sha256_16: string }[] = [];
    const dropped: string[] = [];
    for (const attachment of result.attachments) {
      if (!attachment.path || !existsSync(attachment.path)) continue;
      const target = join(dir, attachment.name === "trace" ? "trace.zip" : basename(attachment.path));
      copyFileSync(attachment.path, target);
      chmodSync(target, 0o600);
      if (attachment.name === "trace" && !redactTrace(target)) {
        dropped.push("trace.zip (redaction failed)");
        continue;
      }
      files.push({ name: basename(target), kind: attachment.name, sha256_16: sha16(target) });
    }
    const error = result.error?.message?.replace(ANSI, "").split("\n").find((line) => line.trim())?.trim().slice(0, 240) ?? null;
    const record = {
      test_title: test.title,
      test_prefix: prefix,
      qualification_ids: ids,
      status: result.status,
      error,
      started_at_utc: result.startTime.toISOString(),
      duration_ms: result.duration,
      retry: result.retry,
      files,
      dropped,
    };
    const file = join(dir, "attempt.json");
    writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
    chmodSync(file, 0o600);
  }
}
