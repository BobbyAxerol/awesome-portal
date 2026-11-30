/**
 * S4-B1 template catalog (DX-118): `packages/contracts/ai-native/templates/
 * index.json` and the byte copies it names. V1 holds one entry,
 * `sma-regime-example@1.0.0` = `upgrade/ai_native_loop/examples/
 * sma_regime_example.py` (sha256 `03bd2225…`, hi-fi `dr_0001`).
 *
 * The bytes are served only when their sha256 and length equal the index; a
 * drifted, missing or unreadable file is 503 (never a silently different
 * template). An unknown template id is 422 `DRAFT_TEMPLATE_UNKNOWN`.
 *
 * What it never does: read outside the template directory (the file name is
 * a fixed grammar from the index), cache across a digest change, or execute
 * a template.
 */

import { existsSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";

import { Inject, Injectable, Optional } from "@nestjs/common";

import { AiNativeError } from "../ai-native.error";
import { AiNativeTemplateIndexSchema } from "./drafts.contract";
import { byteLength, sourceDigest } from "./drafts.logic";

/** Repository default: `<repo>/packages/contracts/ai-native/templates` (same depth from src/ and dist/). */
export const DEFAULT_TEMPLATE_DIR = resolve(__dirname, "../../../../../packages/contracts/ai-native/templates");

/** DI token of an alternative template directory (tests); absent → the repository default. */
export const AI_NATIVE_DRAFT_TEMPLATE_DIR = Symbol("AI_NATIVE_DRAFT_TEMPLATE_DIR");

export interface DraftTemplate {
  template_id: string;
  source_text: string;
  source_digest: string;
}

function unavailable(): AiNativeError {
  return AiNativeError.unavailable("The draft template store is not available here; nothing was created.");
}

@Injectable()
export class AiNativeDraftTemplates {
  private readonly dir: string;

  constructor(@Optional() @Inject(AI_NATIVE_DRAFT_TEMPLATE_DIR) dir?: string | null) {
    this.dir = dir ?? DEFAULT_TEMPLATE_DIR;
  }

  /** The verified bytes of one template. */
  load(templateId: string): DraftTemplate {
    const index = this.index();
    const entry = index.templates.find((item) => item.template_id === templateId);
    if (!entry) throw new AiNativeError("DRAFT_TEMPLATE_UNKNOWN", "This template is not in the catalog.", 422);
    const file = resolve(this.dir, entry.file);
    if (basename(file) !== entry.file || !existsSync(file)) throw unavailable();
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      throw unavailable();
    }
    if (sourceDigest(text) !== entry.source_digest || byteLength(text) !== entry.byte_length) throw unavailable();
    return { template_id: entry.template_id, source_text: text, source_digest: entry.source_digest };
  }

  private index() {
    const file = resolve(this.dir, "index.json");
    if (!existsSync(file)) throw unavailable();
    try {
      const parsed = AiNativeTemplateIndexSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
      if (!parsed.success) throw unavailable();
      return parsed.data;
    } catch (error) {
      if (error instanceof AiNativeError) throw error;
      throw unavailable();
    }
  }
}
