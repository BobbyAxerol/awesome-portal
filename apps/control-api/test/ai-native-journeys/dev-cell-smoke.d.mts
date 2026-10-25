/** S11-C3 · types of `dev-cell-smoke.mjs` (the script stays plain Node so it runs on a cell without a TypeScript loader). */

export type SmokeVerdict = "READY" | "MISSING_SERVICE" | "MISSING_FLAG" | "MISSING_PERMISSION" | "NOT_REACHABLE";
export type SmokeEnv = Record<string, string | undefined>;

export interface ManifestService {
  id: string;
  compose_service: string | null;
  port_name: string;
  port: number | null;
  port_source: string;
  url_key: string | null;
  default_url: string | null;
  health: { kind: "HTTP_GET" | "TCP" | "NONE" | "LOCAL_STATIC"; path?: string; expect_status?: number; source: string; [key: string]: unknown };
}

export interface DevCellManifest {
  schema_version: "ai_native.dev_cell_manifest.v1";
  verdicts: SmokeVerdict[];
  probe_hosts: string[];
  services: ManifestService[];
  flags: {
    research: Array<{ name: string; line: string; why: string }>;
    ai_native: Array<{ name: string; journeys: string[]; note?: string }>;
    must_stay_off: Array<{ name: string; why: string }>;
  };
  settings: Array<{ name: string; kind: string; journeys: string[]; why: string }>;
  identity: { id: string; role: string; workspace_key: string; session_token_key: string; [key: string]: unknown };
  adapter_binding: { id: string; profile_id: string; flag: string; alpha_version_key: string; probe: { method: string; path: string; expect: string } };
  journeys: Record<string, { title: string; requires: string[] }>;
  /* S11-K2 (A: 7.3f): a non-ADMIN member and the refusals it must get. */
  researcher_identity?: { id: string; role: string; workspace_key: string; session_token_key: string; [key: string]: unknown };
  negative_rows?: Array<{ id: string; identity: string; method: string; path: string; inputs: string[]; flags?: string[]; probe?: "JOURNEY_ONLY";
    expect: { status: number; json?: Record<string, unknown> }; source: string }>;
}

export interface ProbeAnswer {
  verdict: SmokeVerdict | string;
  reason_code: string | null;
}

export interface SmokeProbes {
  mode: string;
  service(service: ManifestService, env: SmokeEnv): Promise<ProbeAnswer>;
  identity(manifest: DevCellManifest, env: SmokeEnv): Promise<ProbeAnswer>;
  binding(manifest: DevCellManifest, env: SmokeEnv): Promise<ProbeAnswer>;
  /* S11-K2 (A: 7.3f): optional; absent → the negative rows are NOT_RUN PROBE_NOT_PROVIDED. */
  researcher?(manifest: DevCellManifest, env: SmokeEnv): Promise<ProbeAnswer>;
  negative?(row: NonNullable<DevCellManifest["negative_rows"]>[number], manifest: DevCellManifest, env: SmokeEnv): Promise<NegativeAnswer>;
}

/** S11-K2 (A: 7.3f): PASS = refused as declared, FAIL = answered (a permission leak), NOT_RUN = not evaluated (reason). */
export type NegativeStatus = "PASS" | "FAIL" | "NOT_RUN";
export interface NegativeAnswer {
  status: NegativeStatus;
  reason_code: string | null;
}

export interface SmokePrerequisite {
  id: string;
  kind: "FLAG" | "SETTING" | "SERVICE" | "IDENTITY" | "BINDING";
  verdict: SmokeVerdict;
  reason_code: string | null;
  observed?: string;
}

export interface SmokeReport {
  schema_version: "ai_native.dev_cell_smoke.v1";
  mode: string;
  started_nothing: true;
  prerequisites: SmokePrerequisite[];
  journeys: Record<string, { ready: boolean; blocked_by: string[] }>;
  summary: Record<SmokeVerdict, number>;
  /* S11-K2 (A: 7.3f): present when the manifest declares a researcher identity. */
  negatives?: { identity: { id: string; verdict: SmokeVerdict; reason_code: string | null }; rows: Array<{ id: string } & NegativeAnswer> };
  verdict: "READY" | "NOT_READY";
}

export interface ProbeOptions {
  fetchImpl?: (url: string, init: { method: string; headers?: Record<string, string>; signal?: AbortSignal; redirect?: string }) => Promise<{ status: number; json(): Promise<unknown> }>;
  connectImpl?: (host: string, port: number, timeoutMs: number) => Promise<unknown>;
  timeoutMs?: number;
  pathDirs?: string[];
  exists?: (path: string) => boolean;
  repoRoot?: string;
}

export const SCHEMA_VERSION: "ai_native.dev_cell_smoke.v1";
export const VERDICTS: readonly SmokeVerdict[];
export const NEGATIVE_STATUSES: readonly NegativeStatus[]; // S11-K2
export function loadManifest(path?: string): DevCellManifest;
export function parseEnvFile(text: string): Record<string, string>;
export function prerequisitesOf(manifest: DevCellManifest): Array<{ id: string; kind: SmokePrerequisite["kind"]; name: string }>;
export function runSmoke(input: { manifest: DevCellManifest; env: SmokeEnv; probes: SmokeProbes }): Promise<SmokeReport>;
export function offlineProbes(options?: ProbeOptions): SmokeProbes;
export function networkProbes(manifest: DevCellManifest, options?: ProbeOptions): SmokeProbes;
export function formatReport(report: SmokeReport): string[];
export function main(argv: string[], io?: { env?: SmokeEnv; write?: (line: string) => void; probes?: SmokeProbes }): Promise<number>;
