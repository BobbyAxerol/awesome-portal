/**
 * S8-B2 · the content materializer package (DX-244, DX-245): the service, its
 * Nest providers binding `AI_NATIVE_CONTEXT_MATERIALIZER`, the tool argument
 * JSON Schema converter and the refusal type an in-process adapter catches.
 * Registered by one additive `// S8-B2` hunk in `AN/ai-native.module.ts`;
 * nothing in the gateway, the compiler or FixtureBridge calls it.
 */

import type { Provider } from "@nestjs/common";

import { AI_NATIVE_CONTEXT_MATERIALIZER } from "../provider.tokens";
import { AiNativeContextMaterializerService } from "./materializer.service";

export { AiNativeContextMaterializerService, AI_NATIVE_MATERIALIZATION_MAX_CHARS, AI_NATIVE_MATERIALIZATION_MAX_MESSAGES } from "./materializer.service";
export { AiNativeMaterializeRefusalError } from "./render";
export { JSON_SCHEMA_DIALECT, UnsupportedZodNodeError, zodToJsonSchema } from "./json-schema";
export { catalogTool, catalogToolSchemas } from "./tool-schemas";

/** The provider list the module spreads: the service and the port token bound to it. */
export const AI_NATIVE_MATERIALIZER_PROVIDERS: Provider[] = [
  AiNativeContextMaterializerService,
  { provide: AI_NATIVE_CONTEXT_MATERIALIZER, useExisting: AiNativeContextMaterializerService },
];
