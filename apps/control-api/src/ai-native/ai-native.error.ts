/**
 * Typed AI Native failures (`AI_NATIVE_<SURFACE>_<KIND>`).
 *
 * This error never carries a database message, a provider payload, a relation
 * name or a stack to the browser: only the stable code and a fixed sentence.
 * 403 and 404 always carry the one neutral message (F-04), so a caller cannot
 * tell a missing session from someone else's.
 */

import { AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, type AiNativeErrorCode } from "./session.contract";

export type AiNativeErrorStatus = 400 | 403 | 404 | 409 | 503
  /* S2-B3: typed record guards (unsourced value, insufficient evidence, unresolvable ref). */
  | 422
  /* S4-B1 (DX-112): a draft source above 262 144 UTF-8 bytes (`DRAFT_SOURCE_TOO_LARGE`). */
  | 413
  /* S9-F12 (BR-58, F7-07): an upstream bad gateway keeps its status; `details.native_status` carries it too. */
  | 502;

export class AiNativeError extends Error {
  constructor(
    readonly code: AiNativeErrorCode,
    message: string,
    readonly status: AiNativeErrorStatus,
  ) {
    super(status === 403 || status === 404 ? AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE : message);
    this.name = "AiNativeError";
  }

  /** The neutral not-found refusal used for missing, foreign and denied resources alike. */
  static notFound(code: Extract<AiNativeErrorCode, `${string}_NOT_FOUND` | "AI_NATIVE_NOT_ENABLED"> = "AI_NATIVE_SESSION_NOT_FOUND"): AiNativeError {
    return new AiNativeError(code, AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, 404);
  }

  static unavailable(message = "AI Native is temporarily unavailable; retry shortly."): AiNativeError {
    return new AiNativeError("AI_NATIVE_SESSION_UNAVAILABLE", message, 503);
  }
}
