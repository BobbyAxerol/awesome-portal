import "reflect-metadata";
import type { Pool } from "pg";
import { loadConfig } from "./config";
import { buildExecutionPool, buildPool } from "./db/pool";
import { createControlApiApp } from "./app";
import { unqualifiedAccessTrust } from "./execution-v2/access-trust";
import { nativeCoreRuntimeReference, prepareNativeCoreRuntime } from "./execution-v2/native-core-runtime";
import { composeOwnedNativeCoreRuntime, NativeCoreApplicationOwner } from "./execution-v2/native-core-bootstrap";
import { nativeResearchReview } from "./execution/native-review-profile";
import { assertRegisteredResearchCurrentHumanSchema } from "./execution-v2/current-human-schema";
import { currentViewRuntimeReference, prepareCurrentViewRuntime } from "./execution-v2/current-view-runtime";
import { financialSourceRuntimeReference, prepareFinancialSourceRuntime } from "./execution-v2/financial-source-runtime";
import { prepareFinancialSourceApplication, selectPrivateCorePoolProfile } from "./execution-v2/financial-source-bootstrap";
import { nativeCurrentRuntimeReference, prepareNativeCurrentRuntime, prepareNativeCurrentApplication } from "./execution-v2/native-current-runtime";
import { commandStatusRuntimeReference, prepareCommandStatusRuntime } from "./execution-v2/command-status-runtime";
import { prepareCommandStatusApplication } from "./execution-v2/command-status-bootstrap";
import { nativeRootRuntimeReference, prepareNativeRootRuntime, prepareNativeRootApplication } from "./execution-v2/native-root-runtime";
import { managerPublicationReadEnabled } from "./execution-v2/manager-publication-source";
import { managerPublicationRuntimeReference, prepareManagerPublicationRuntime } from "./execution-v2/manager-publication-runtime";
import {
  ordinaryProfileAuthorityEnabled,
  ordinaryProfileAuthorityRuntimeReference,
  prepareOrdinaryProfileAuthorityRuntime,
} from "./execution-v2/ordinary-profile-authority-runtime";
import { accessDigest } from "./execution-v2/access-digest";
import { approvalEvidenceDependency } from "./approval-evidence/approval-evidence.bootstrap";
import { equityProjectionSourceDependency } from "./equity-projection/equity-projection-source.bootstrap";
import { typedAbsenceDependency } from "./typed-absence/typed-absence.bootstrap";
import { assertC2P7ReviewSchemaCommissioned, c2P7ReviewRuntimeReference, prepareC2P7ReviewRuntime } from "./execution-v2/c2-p7-review-runtime";

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  const managerPubRef = managerPublicationRuntimeReference();
  if (managerPublicationReadEnabled(config) && !managerPubRef) {
    throw new Error("MANAGER_PUBLICATION_RUNTIME_CONFIG_REQUIRED");
  }
  if (managerPubRef && !managerPublicationReadEnabled(config)) {
    throw new Error("MANAGER_PUBLICATION_RUNTIME_FLAG_DISABLED");
  }
  const ordinaryAuthRef = ordinaryProfileAuthorityRuntimeReference();
  if (ordinaryProfileAuthorityEnabled(config) && !ordinaryAuthRef) {
    throw new Error("ORDINARY_PROFILE_AUTHORITY_RUNTIME_CONFIG_REQUIRED");
  }
  if (ordinaryAuthRef && !ordinaryProfileAuthorityEnabled(config)) {
    throw new Error("ORDINARY_PROFILE_AUTHORITY_RUNTIME_FLAG_DISABLED");
  }
  const reference = nativeCoreRuntimeReference();
  if (ordinaryAuthRef && reference) {
    throw new Error("ORDINARY_PROFILE_AUTHORITY_NATIVE_CONFLICT");
  }
  const native = reference ? await prepareNativeCoreRuntime(reference) : undefined;
  const ordinaryAuthRuntime = ordinaryAuthRef
    ? await prepareOrdinaryProfileAuthorityRuntime(ordinaryAuthRef, config)
    : undefined;
  const currentViewReference = currentViewRuntimeReference();
  const currentViewRuntime = currentViewReference ? await prepareCurrentViewRuntime(currentViewReference) : undefined;
  const financialReference=financialSourceRuntimeReference();
  const financialRuntime=financialReference?await prepareFinancialSourceRuntime(financialReference):undefined;
  const finiteReference=nativeCurrentRuntimeReference();
  const finiteRuntime=finiteReference?await prepareNativeCurrentRuntime(finiteReference):undefined;
  if(finiteRuntime&&!nativeResearchReview(config))throw new Error("NATIVE_CURRENT_RESEARCH_TARGET_REQUIRED");
  const statusReference=commandStatusRuntimeReference();
  const statusRuntime=statusReference?await prepareCommandStatusRuntime(statusReference):undefined;
  if(statusRuntime&&!nativeResearchReview(config))throw new Error("COMMAND_STATUS_RESEARCH_TARGET_REQUIRED");
  const rootReference=nativeRootRuntimeReference();
  const rootRuntime=rootReference?await prepareNativeRootRuntime(rootReference):undefined;
  const p7Reference=c2P7ReviewRuntimeReference();
  const reviewTarget=nativeResearchReview(config)
    ? native?.researchReviewTarget(config.EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID!) : undefined;
  if(nativeResearchReview(config)&&!reviewTarget)throw new Error("NATIVE_RESEARCH_REVIEW_COMPOSITION_REQUIRED");
  if(p7Reference&&(!nativeResearchReview(config)||!reviewTarget||!native))throw new Error("C2_P7_RESEARCH_TARGET_REQUIRED");
  if(rootRuntime&&(!nativeResearchReview(config)||!reviewTarget||accessDigest(rootRuntime.schemaTarget)!==accessDigest(reviewTarget)))
    throw new Error("NATIVE_ROOT_RESEARCH_TARGET_REQUIRED");
  const basePoolProfile = selectPrivateCorePoolProfile(native,currentViewRuntime,financialRuntime,finiteRuntime,statusRuntime,rootRuntime);
  const pool = buildPool(config.DATABASE_URL, basePoolProfile ?? ordinaryAuthRuntime?.poolProfile);
  let financialSource: Awaited<ReturnType<typeof prepareFinancialSourceApplication>> | undefined;
  let nativeCurrent: Awaited<ReturnType<typeof prepareNativeCurrentApplication>> | undefined;
  let commandStatus: Awaited<ReturnType<typeof prepareCommandStatusApplication>> | undefined;
  let nativeRoot: Awaited<ReturnType<typeof prepareNativeRootApplication>> | undefined;
  let p7Review: ReturnType<Awaited<ReturnType<typeof prepareC2P7ReviewRuntime>>["build"]> | undefined;
  const nativeDependencies = native ? await composeOwnedNativeCoreRuntime({compose:async ownedPool=>{
    if(reviewTarget)await assertRegisteredResearchCurrentHumanSchema(ownedPool,reviewTarget);
    // Both factories finish before any listener starts. A failed schema or
    // financial preparation belongs to the same bootstrap-owned pool cleanup.
    financialSource=financialRuntime?await prepareFinancialSourceApplication(ownedPool,financialRuntime):undefined;
    nativeCurrent=finiteRuntime?await prepareNativeCurrentApplication(ownedPool,finiteRuntime):undefined;
    commandStatus=statusRuntime?await prepareCommandStatusApplication(ownedPool,statusRuntime):undefined;
    nativeRoot=rootRuntime?await prepareNativeRootApplication(ownedPool,rootRuntime):undefined;
    if(p7Reference&&reviewTarget){
      // Capture the narrowed values before the deliberate `never` fence;
      // TypeScript does not retain control-flow narrowing in unreachable code.
      const selectedReference=p7Reference,selectedTarget=reviewTarget;
      // The legacy schema registration does not qualify the P7 schema/ACL.
      // Keep standalone startup closed until a P7-specific verifier exists.
      assertC2P7ReviewSchemaCommissioned();
      const prepared=await prepareC2P7ReviewRuntime(selectedReference);
      try {p7Review=prepared.build(ownedPool,selectedTarget);} finally {prepared.dispose();}
    }
    return native.compose(ownedPool,[...(financialSource?[financialSource.participant]:[]),
      ...(commandStatus?[commandStatus.participant]:[])],nativeCurrent?.provider,nativeRoot?.provider);
  }}, pool) : undefined;
  let ordinaryDependencies: Awaited<ReturnType<NonNullable<typeof ordinaryAuthRuntime>["compose"]>> | undefined;
  let managedExecutionPool: Pool | undefined;
  try {
    ordinaryDependencies = ordinaryAuthRuntime ? await ordinaryAuthRuntime.compose(pool) : undefined;
    const managerPubRuntime = managerPubRef
      ? await prepareManagerPublicationRuntime(managerPubRef, config)
      : undefined;
    managedExecutionPool = managerPubRuntime ? buildExecutionPool(config) : undefined;
    const executionManagerRuntime = managerPubRuntime && managedExecutionPool
      ? managerPubRuntime.installation(managedExecutionPool, nativeDependencies?.executionAccessTrust ?? unqualifiedAccessTrust)
      : undefined;
    const dependencies = { ...nativeDependencies,...(ordinaryDependencies??{}),...(currentViewRuntime?{currentViewRuntime}:{}),...(financialSource?{financialSource}:{}),
      ...(nativeCurrent?{nativeCurrent}:{}),...(commandStatus?{commandStatus}:{}),...(nativeRoot?{nativeRoot}:{}),
      ...(executionManagerRuntime?{executionManagerRuntime}:{}),...(p7Review??{}),...approvalEvidenceDependency(config),...equityProjectionSourceDependency(config),...typedAbsenceDependency(config) };
    const owner = native ? new NativeCoreApplicationOwner(pool) : undefined;
    try {
      const app = await createControlApiApp(config, pool, managedExecutionPool, dependencies, owner);
      const port = Number(process.env.CONTROL_API_PORT ?? 4000);
      await app.listen(port, "0.0.0.0");
      const closeManagedExecutionPool = async () => {
        if (managedExecutionPool) await managedExecutionPool.end();
      };
      if (owner) {
        // Own exactly this standalone process. owner.close invokes ALL ordinary
        // app lifecycle phases, then Core end; a failed drain never calls pg.end.
        // A failed process exits for durable recovery, never claims rollback/ACK.
        for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => {
          void owner.close().then(closeManagedExecutionPool).then(() => process.exit(0), () => {
            process.stderr.write("CONTROL_API_NATIVE_SHUTDOWN_RECOVERY_REQUIRED\n");
            process.exit(1);
          });
        });
      } else if (managedExecutionPool) {
        for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => {
          void app.close().then(closeManagedExecutionPool).then(() => process.exit(0), () => {
            process.stderr.write("CONTROL_API_MANAGER_PUBLICATION_SHUTDOWN_FAILED\n");
            process.exit(1);
          });
        });
      } else app.enableShutdownHooks();
    } catch (error) {
      if (owner) {
        try { return await owner.failStartup(error); }
        finally { await managedExecutionPool?.end().catch(() => undefined); }
      }
      await managedExecutionPool?.end().catch(() => undefined);
      if (ordinaryAuthRuntime) await pool.end().catch(() => undefined);
      throw error;
    }
  } catch (error) {
    await managedExecutionPool?.end().catch(() => undefined);
    if (!native && ordinaryAuthRuntime) await pool.end().catch(() => undefined);
    throw error;
  }
}

void bootstrap().catch(() => {
  // Never print a URL, credential, untrusted source exception or nested cause.
  // Pre-handle Nest failure is deliberately NOT_SAFE_TO_DISPOSE; OS process
  // teardown is not a successful application drain/COMMIT/rollback receipt.
  process.stderr.write("CONTROL_API_STARTUP_FAILED\n");
  process.exit(1);
});
