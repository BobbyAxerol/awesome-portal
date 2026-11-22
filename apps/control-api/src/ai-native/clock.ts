/**
 * Injectable wall clock (UTC epoch milliseconds). Tests replace it; nothing in
 * the module reads `Date.now()` directly, and no clock value ever enters a
 * stable context block or a prefix fingerprint.
 */

import { Injectable } from "@nestjs/common";

@Injectable()
export class AiNativeClock {
  now(): number {
    return Date.now();
  }
}
