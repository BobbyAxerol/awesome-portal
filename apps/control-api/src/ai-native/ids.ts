/**
 * Server-generated AI Native ids: `<prefix>_` + 20 lowercase RFC 4648 base32
 * characters (100 random bits from `crypto.randomBytes`).
 *
 * Ids are opaque. Nothing parses them, orders by them or derives meaning from
 * them; the browser never chooses one.
 */

import { randomBytes } from "node:crypto";

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

export type AiNativeIdPrefix = "ses" | "tsk" | "trn" | "att" | "evt" | "int" | "ctx" | "chk" | "usg" | "obx" | "aud"
  /* S2-B2: lexical index build (DX-71). */
  | "lxb"
  /* S2-B3: observation, assessment, decision, profile revision, exposure (DX-80, DX-81). */
  | "obs" | "asm" | "dcn" | "prv" | "exp"
  /* S3-B1: market binding, analysis (two letters), analysis attempt (four letters), artifact, reservation (frozen in S3_COMMON). */
  | "mkt" | "an" | "ana" | "art" | "rsv"
  /* S4-B1 (DX-111): draft, draft revision (two letters), proposal, target / test preview (two letters), validation, registration. */
  | "dft" | "dr" | "pp" | "pv" | "vt" | "val" | "reg"
  /* S5-B1 (DX-140): experiment, plan revision (two letters), plan node, approval, dispatch command, dispatch attempt, reconcile receipt. */
  | "xpt" | "pl" | "nod" | "apv" | "cmd" | "dsa" | "rcl"
  /* S6-B1 (DX-186): reuse verification, experiment control, approval revocation, pacing receipt, run cancel receipt. */
  | "ruv" | "ctl" | "rvk" | "pcr" | "rcx"
  /* S7-B1 (DX-221): review attempt, research relation, record retraction, capsule export. */
  | "rvw" | "rel" | "rtr" | "cap"
  /* S8-B1 (DX-251): provider attempt binding (actor context), egress consent, consent revocation, session provider preference. */
  | "acx" | "egc" | "egr" | "prf"
  /* S10-B1 (BR-78): persisted view-context selection. */
  | "vsl"
  /* S10-B2 (DX-295): record acceptance, core idea / invariant entry, core revision. */
  | "rac" | "cor" | "crv"
  /* S11-B3 (F14-05): run status observation (the stored projection of an upstream run status). */
  | "rso"
  // S11-B5 (BR-76): batch continuation row.
  | "bcn"
  /* S11-B4 (BR-85, BR-112, BR-83): research branch, evaluation scope revision, capsule import. */
  | "brn" | "esc" | "cim"
  /* S11-C2 (F11-07, BR-100): provider capability cache invalidation row (migration 164). */
  | "pci"
  // S11-F1 (01 Edit brief): session brief revision (migration 167).
  | "sbr"
  // S12-P2A (migration 171): batch runner instance, STEER note.
  | "bri" | "stn"
  // A3-D F41 (migration 193): preflight refusal receipt.
  | "pfr"
  // A3 W2D (A3 §7.1, §7.6, migration 204): the full verification an experiment records for its probe run.
  | "fvr"
  // S12-P2B (A2 §13.7): user preference revision (migration 180).
  | "upr";

export function newAiNativeId(prefix: AiNativeIdPrefix): string {
  const bytes = randomBytes(13); // 104 bits, the first 100 are used
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5 && out.length < 20) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  return `${prefix}_${out}`;
}
