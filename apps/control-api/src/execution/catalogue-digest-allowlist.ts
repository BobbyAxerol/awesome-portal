import { MANAGER_DEPLOYMENTS_CATALOGUE_SHA256 } from "./maximum-data-operation.registry";
import { MAXIMUM_DATA_INTAKE_V1 } from "./maximum-data-intake";

/**
 * Per-profile, exact-digest allow-list for the live-source catalogue seal on
 * GET /manager/deployments and GET /manager/current/:operationId.  Fail closed:
 * exact string membership only (no prefix, wildcard or environment-supplied
 * values).  The legacy pinned constant is always accepted; a profile's served
 * and post-T3 seals are accepted only for that profile.  Live has no extra
 * seals (its served seal is not known).  The native epoch path is NOT governed
 * by this module (it stays on tuple A).
 */
export type CatalogueRouteFamily = "deployments" | "relations";

const PROFILE_SEALS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  PAPER_BINANCE_USDM: Object.freeze([
    "sha256:4f38c58fed81c7600aea3d5c57dbca64443fc6b47c8ffa54d60296d7cd83c811",
    "sha256:4eaca507fbc256c3e7089b90c41fa533f698b4eb141914aba5f6136ee8cbfb46",
  ]),
  PAPER_OKX_SWAP: Object.freeze([
    "sha256:14bb84b495bca93807486b4edac1f9fb45488485ee6e80842970a4848312eb29",
    "sha256:0c43022bc2a8d1a1ec7619d880fed84cdb02b661cda228fe753fe87cdb4a5135",
    "sha256:bcc2c756abbbfa3c5aead0d16be13e35ee7737565f21495a445030f3e95647c8",
    "sha256:6acaeca5043fa0e81bc984fa9dcb99a329563d9780c68e7989e8b4a06ff1c520",
  ]),
  SANDBOX_BINANCE_USDM: Object.freeze([
    "sha256:3852c844e7d06f70317bd54e53776081213d82569c6d203f78f05caa5bda15df",
  ]),
  SANDBOX_OKX_SWAP: Object.freeze([
    "sha256:40dfab307d0c997c88dbbb81087c52bf5d0bae1b2df0bc18d9f545874324ef4d",
    "sha256:8c56df273e71d03cd00b422a2a68a07ac9070f449464979eae534af49d644549",
  ]),
  LIVE_BINANCE_USDM: Object.freeze([]),
  LIVE_OKX_SWAP: Object.freeze([]),
});

function legacyPin(family: CatalogueRouteFamily): string {
  return family === "deployments"
    ? MANAGER_DEPLOYMENTS_CATALOGUE_SHA256
    : MAXIMUM_DATA_INTAKE_V1.returnPack.catalogueDigest;
}

export function acceptedCatalogueDigests(
  profileId: string | undefined,
  family: CatalogueRouteFamily,
): ReadonlySet<string> {
  const extra = profileId !== undefined && Object.prototype.hasOwnProperty.call(PROFILE_SEALS, profileId)
    ? PROFILE_SEALS[profileId]! : [];
  return new Set([legacyPin(family), ...extra]);
}

/** Returns the accepted digest (to echo) or undefined when rejected. */
export function acceptCatalogueDigest(
  profileId: string | undefined,
  family: CatalogueRouteFamily,
  value: unknown,
): string | undefined {
  return typeof value === "string" && acceptedCatalogueDigests(profileId, family).has(value) ? value : undefined;
}
