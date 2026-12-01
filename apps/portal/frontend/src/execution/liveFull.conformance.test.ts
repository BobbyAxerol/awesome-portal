/**
 * Schema-oracle & fail-closed conformance suite for `readLiveFullOperations` (DEBT-UXM07-018).
 *
 * Contract model for this V1 Live Full reader:
 *  - Oracle: `packages/contracts/schemas/execution-live-full-operations.v1.schema.json`.
 *  - Unlike V2 whole-body closed readers that return `null` on any sub-field violation,
 *    `readLiveFullOperations` refuses structurally missing/refused roots (`v1Refusal`, non-object,
 *    missing `deployment` -> `null`) and applies fail-closed demotion / stripping on inner nodes:
 *    * `broker_consistency.broker_values_visible !== true` ALWAYS strips every potentially broker-derived
 *      KPI, collection row (`positions`/`orders`), and `sourceFigures` broker/difference fields;
 *    * `command_policy.{protective,risk_increasing}` default `visible: false`, `enabled: false`,
 *      and `sourceGapBlocks: true` unless the payload explicitly states booleans;
 *    * `predecessor_canary_envelope.active_for_live_full` defaults `false`;
 *    * `*Requested` flags (`sourceSideEffectRequested`, `runtimeActivationRequested`,
 *      `promotionExecutionRequested`) default `true` (blocking / fail-closed) on non-boolean values.
 */
import { afterAll, describe, expect, it } from "vitest";

import { liveGuardRules, readLiveFullOperations } from "./liveFull";
import { v1Refusal } from "./api/schemaGuard";
import type { Draft } from "./v2/testkit/matrix";
import { mutationsOf, PROBE } from "./v2/testkit/mutate";
import { canonicalDigest, loadCanonical } from "./v2/testkit/loadCanonical";
import { pollutionCases, prototypeIsClean, rootCases } from "./v2/testkit/negative";
import { validateAgainst } from "./v2/testkit/schema";

const SCHEMA = "execution-live-full-operations.v1";
const FILES = [
  "execution-live-full-operations.identity.valid.json",
  "execution-live-full-operations.unavailable.valid.json",
] as const;

const digests = Object.fromEntries(FILES.map((file) => [file, canonicalDigest(file)]));
afterAll(() => {
  for (const file of FILES) {
    expect(canonicalDigest(file), file).toBe(digests[file]);
  }
});

describe("DEBT-UXM07-018 · L0 canonical fixtures & schema oracle agreement", () => {
  it.each(FILES)("%s conforms to execution-live-full-operations.v1 and parses cleanly", (file) => {
    const raw = loadCanonical<Draft>(file);
    expect(validateAgainst(SCHEMA, "", raw), file).toEqual([]);
    const parsed = readLiveFullOperations(raw);
    expect(parsed).not.toBeNull();
    expect(parsed!.deploymentId).toBe(raw.deployment.deployment_id);
    expect(parsed!.deliveryProfile).toBe(raw.delivery_profile);
    expect(parsed!.runtimeState).toBeNull();
    expect(parsed!.productionCommandActive).toBe(false);
    expect(parsed!.brokerConsistency?.brokerValuesVisible).toBe(false);
    expect(parsed!.kpis).toHaveLength(5);
    expect(liveGuardRules(parsed!).r4Blocked).toBe(true);
  });

  it("reads the five deployment identity keys on the identity canonical fixture", () => {
    const parsed = readLiveFullOperations(loadCanonical<Draft>(FILES[0]))!;
    expect(parsed.identity).not.toBeNull();
    expect(parsed.identity?.portfolioName).toBe("Crypto Core");
  });
});

describe("DEBT-UXM07-018 · L1/L2 root refusals, V1 refusal envelopes, and prototype pollution", () => {
  it("refuses every non-object or deployment-less root", () => {
    for (const c of rootCases()) {
      expect(readLiveFullOperations(c.value), c.name).toBeNull();
    }
    for (const badBody of [
      { error: { code: "FORBIDDEN", message: "Denied" } },
      { status: "unavailable", message: "Temporarily unavailable" },
      { unavailable: true },
    ]) {
      expect(readLiveFullOperations(badBody)).toBeNull();
    }
    for (const v2Body of [
      { schema_version: "execution.live-source-operations.v2", deployment: { deployment_id: "dep_88" } },
      { schema_version: "execution.live-full-operations.v1", provenance_basis: "SCOPED_V2", deployment: { deployment_id: "dep_88" } },
      { field_contract_revision: 2, deployment: { deployment_id: "dep_88" } },
    ]) {
      expect(v1Refusal(v2Body)).not.toBeNull();
      expect(readLiveFullOperations(v2Body)).toBeNull();
    }
  });

  it("never mutates Object.prototype across prototype-pollution payloads", () => {
    const base = loadCanonical<Draft>(FILES[0]);
    for (const c of pollutionCases(base, [[], ["deployment"], ["broker_consistency"], ["command_policy"]])) {
      expect(() => readLiveFullOperations(c.value), c.name).not.toThrow();
      expect(prototypeIsClean(), c.name).toBe(true);
    }
  });
});

describe("DEBT-UXM07-018 · L3 mutation sweep and broker suppression / fail-closed invariants", () => {
  it("never throws on whole-body mutations, ignores unknown zz_extra members, and keeps schema-invalid broker leaks impossible", () => {
    const base = loadCanonical<Draft>(FILES[0]);
    const mutants = mutationsOf(base);
    expect(mutants.length).toBeGreaterThan(200);

    for (const mutant of mutants) {
      let parsed: ReturnType<typeof readLiveFullOperations>;
      expect(() => {
        parsed = readLiveFullOperations(mutant.value);
      }, mutant.name).not.toThrow();

      const serialized = JSON.stringify(parsed!);
      if (mutant.name.endsWith("+ an extra member") && parsed! !== null) {
        expect(serialized, mutant.name).not.toContain("zz_extra");
      }

      if (parsed! !== null && mutant.path.join(".") === "broker_consistency.broker_values_visible") {
        // Only strict boolean `true` may expose broker figures; every wrong-type / null / omitted mutant stays stripped.
        if (mutant.value?.broker_consistency?.broker_values_visible !== true) {
          expect(parsed!.brokerConsistency?.brokerValuesVisible ?? false, mutant.name).toBe(false);
          const brokerKpi = parsed!.kpis.find((k) => k.key === "broker_equity");
          if (brokerKpi) expect(brokerKpi.value, mutant.name).toBeNull();
        }
      }
    }
  });

  it("fails closed on unreadable command_policy / canary-activation / side-effect request booleans and strips injected broker rows", () => {
    const raw = loadCanonical<Draft>(FILES[0]);
    raw.broker_consistency.broker_values_visible = "true";
    raw.kpis.find((k: Draft) => k.key === "broker_equity").value = "123456.78";
    raw.positions.envelope.source_authority = "BROKER";
    raw.positions.exact_total = 3;
    raw.positions.returned_count = 1;
    raw.positions.rows = [{ symbol: "BTCUSDT", notional: "50000" }];
    raw.command_policy.protective.visible = "yes";
    raw.command_policy.risk_increasing.enabled = 1;
    raw.command_policy.risk_increasing.source_gap_blocks = "false";
    raw.predecessor_canary_envelope.active_for_live_full = "true";
    raw.source_side_effect_requested = null;
    raw.runtime_activation_requested = "false";
    raw.promotion_execution_requested = 0;
    raw.zz_extra = PROBE;

    expect(validateAgainst(SCHEMA, "", raw).length).toBeGreaterThan(0);
    const parsed = readLiveFullOperations(raw)!;
    expect(parsed).not.toBeNull();
    expect(parsed.kpis.find((k) => k.key === "broker_equity")!.value).toBeNull();
    expect(parsed.withheldRows).toContain("positions");
    expect(parsed.positionRows!.rows).toEqual([]);
    expect(parsed.positionRows!.exactTotal).toBeNull();
    expect(parsed.commandPolicy!.protective!.visible).toBe(false);
    expect(parsed.commandPolicy!.riskIncreasing!.enabled).toBe(false);
    expect(parsed.commandPolicy!.riskIncreasing!.sourceGapBlocks).toBe(true);
    expect(parsed.predecessorEnvelope!.activeForLiveFull).toBe(false);
    expect(parsed.sourceSideEffectRequested).toBe(true);
    expect(parsed.runtimeActivationRequested).toBe(true);
    expect(parsed.promotionExecutionRequested).toBe(true);
    expect(JSON.stringify(parsed)).not.toContain(PROBE);
  });
});
