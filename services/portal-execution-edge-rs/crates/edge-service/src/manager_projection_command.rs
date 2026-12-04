use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    future::Future,
    sync::Arc,
    time::Duration,
};

use chrono::{DateTime, Utc};
use manager_compat_authority::{
    AuthorityError, BoundManagerAuthority, DeploymentEnvironment, ManagerRequestContext,
    DELEGATED_RESOURCE,
};
use manager_projection::{
    checked_json_byte_sum, validate_catalogue_for_complete_cycle, BuiltProjectionCycle, FeedClass,
    ManagerFeedKeyGuard, ManagerFeedSnapshot, ManagerMaterializationError,
    ManagerMaterializationLimits, ManagerProjectionCycle, ManagerProjectionFact,
    ManagerProjectionFeed, ManagerProjectionProfile, ManagerProjectionSource, ProjectionMapError,
    FEEDS, MANAGER_PROJECTION_ADAPTER_VERSION, MAXIMUM_CYCLE_RECORDS, MAXIMUM_FEED_RECORDS,
};
use manager_v2_client::{ManagerV2Client, ManagerV2ClientConfig, ManagerV2ClientError};
use manager_v2_contract::{
    Completeness, Freshness, ManagerCatalogue, ManagerMeta, ManagerPayload, ManagerRead,
    ManagerRecord, ManagerV2Request, OpaqueCursor, PageLimit, RUNTIME_CONTRACT_REVISION,
};
use projection_core::ProjectionEpochStatus;
use projection_store_pg::{
    manager_snapshot_semantic_digest, EpochMetadata, ManagerCycleCommitInput,
    ManagerFeedObservation, ManagerProjectionLeaseAcquireOutcome, ManagerSnapshotCommitInput,
    ManagerSourceHealth, PgProjectionStore, SourceAdmissionOutcome, SourceAdmissionRequest,
    StoreError,
};
use serde::Serialize;
use thiserror::Error;
use tracing::{info, warn};
use uuid::Uuid;

use super::EdgeConfig;

const PAGE_LIMIT: u16 = 200;
const BASE_LEASE_TTL_SECONDS: u64 = 60;
const LEASE_TTL_STEP_SECONDS: u64 = 30;
const LEASE_TTL_RECORD_STEP: usize = 2_000;
const MAXIMUM_LEASE_TTL_SECONDS: u64 = 900;
const ROLLBACK_OVERLAP: Duration = Duration::from_secs(900);

#[derive(Debug, Serialize)]
pub struct ManagerProjectionRunReport {
    schema_version: &'static str,
    environment: String,
    profile_id: String,
    epoch_id: Uuid,
    cycle_id: String,
    catalogue_digest: String,
    feed_count: usize,
    snapshot_count: usize,
    record_count: usize,
    state_digest: String,
    activated: bool,
    retained_previous_epoch_id: Option<Uuid>,
    source_read_at: DateTime<Utc>,
    completed_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
struct ManagerProjectionRollbackReport {
    schema_version: &'static str,
    environment: String,
    restored_epoch_id: Uuid,
    failed_epoch_id: Uuid,
    restored_state_digest: String,
    completed_at: DateTime<Utc>,
}

/// Outcome used only by the long-running scheduler. The JSON/CLI receipt is
/// deliberately unchanged; this carries the refresh selection needed to set
/// the independent cadence timers truthfully after a successful commit.
#[derive(Debug)]
struct ProjectionCycleAttempt {
    report: ManagerProjectionRunReport,
    refreshed_classes: Vec<FeedClass>,
}

/// In-memory, complete-feed cache for the P4-E cadence ladder. It is never an
/// authority on its own: cold start or catalogue revision drift forces one
/// complete source read before any partial-class refresh can commit.
/// Candidates share immutable feeds; the owned cycle output still copies them.
#[derive(Debug, Clone, Default)]
struct ManagerProjectionFeedCache {
    feeds: BTreeMap<&'static str, Arc<ManagerFeedSnapshot>>,
}

impl ManagerProjectionFeedCache {
    fn fact_json_bytes(&self) -> Result<usize, ManagerMaterializationError> {
        self.feeds.values().try_fold(0, |total, feed| {
            checked_json_byte_sum(total, feed.fact_json_bytes()?)
        })
    }

    fn materialization_budget(
        &self,
        profile: ManagerProjectionProfile,
        catalogue_digest: &str,
        refreshed_classes: &[FeedClass],
        limits: ManagerMaterializationLimits,
    ) -> Result<ManagerFactJsonBudget, ManagerMaterializationError> {
        let retained = self.fact_json_bytes()?;
        let shared_siblings = if self.matches_catalogue(profile, catalogue_digest) {
            self.feeds
                .values()
                .filter(|snapshot| !refreshed_classes.contains(&snapshot.feed.class))
                .try_fold(0, |total, snapshot| {
                    checked_json_byte_sum(total, snapshot.fact_json_bytes()?)
                })?
        } else {
            0
        };
        ManagerFactJsonBudget::new(limits, retained, shared_siblings)
    }

    fn matches_catalogue(&self, profile: ManagerProjectionProfile, catalogue_digest: &str) -> bool {
        self.feeds.len() == FEEDS.len()
            && FEEDS.iter().all(|expected| {
                self.feeds.get(expected.feed_id).is_some_and(|snapshot| {
                    snapshot.feed == *expected
                        && snapshot.profile == profile
                        && snapshot.catalogue_digest == catalogue_digest
                })
            })
    }

    fn with_refreshed(
        &self,
        profile: ManagerProjectionProfile,
        catalogue_digest: &str,
        refreshed: Vec<ManagerFeedSnapshot>,
    ) -> Result<Self, ManagerProjectionCommandError> {
        // A reviewed catalogue/profile transition starts a cold baseline. Do
        // not compare generations across different source contracts or carry
        // stale siblings into that new baseline.
        let same_contract = self.feeds.values().all(|previous| {
            previous.profile == profile && previous.catalogue_digest == catalogue_digest
        });
        let mut next = if same_contract {
            self.clone()
        } else {
            Self::default()
        };
        for snapshot in refreshed {
            if !FEEDS.contains(&snapshot.feed)
                || snapshot.profile != profile
                || snapshot.catalogue_digest != catalogue_digest
            {
                return Err(drift(format!(
                    "refresh feed={} known_feed={} profile_match={} catalogue_match={}",
                    snapshot.feed.feed_id,
                    FEEDS.contains(&snapshot.feed),
                    snapshot.profile == profile,
                    snapshot.catalogue_digest == catalogue_digest
                )));
            }
            if let Some(previous) = next.feeds.get(snapshot.feed.feed_id) {
                match (&previous.source_snapshot, &snapshot.source_snapshot) {
                    (Some(old), Some(new)) if new.follows(old) => {}
                    (None, None) => {}
                    (old, new) => {
                        return Err(drift(format!(
                            "refresh feed={} source_snapshot old_present={} new_present={} follows={}",
                            snapshot.feed.feed_id,
                            old.is_some(),
                            new.is_some(),
                            match (old, new) {
                                (Some(old), Some(new)) => new.follows(old).to_string(),
                                _ => "n/a".to_owned(),
                            }
                        )));
                    }
                }
            }
            next.feeds.insert(snapshot.feed.feed_id, Arc::new(snapshot));
        }
        Ok(next)
    }

    fn complete_cycle(
        &self,
        profile: ManagerProjectionProfile,
        catalogue_digest: &str,
        fastest_interval: Duration,
    ) -> Result<ManagerProjectionCycle, ManagerProjectionCommandError> {
        if !self.matches_catalogue(profile, catalogue_digest) {
            return Err(ManagerProjectionCommandError::ProjectionCacheIncomplete);
        }
        let feeds = FEEDS
            .iter()
            .map(|feed| {
                self.feeds
                    .get(feed.feed_id)
                    .map(|snapshot| snapshot.as_ref().clone())
                    .ok_or(ManagerProjectionCommandError::ProjectionCacheIncomplete)
            })
            .collect::<Result<Vec<_>, _>>()?;
        Ok(ManagerProjectionCycle {
            profile,
            catalogue_digest: catalogue_digest.to_owned(),
            poll_interval_ms: i64::try_from(fastest_interval.as_millis())
                .map_err(|_| ManagerProjectionCommandError::InvalidPollInterval)?,
            feeds,
        })
    }
}

/// Accounts distinct source-fact JSON while old and candidate caches coexist,
/// then the owned complete-cycle fact copy. Shared Arc siblings are counted
/// once. This is NOT the builder's observation/digest scratch, SQL CURRENT
/// state, page buffers, allocator overhead or total RSS.
#[derive(Debug)]
struct ManagerFactJsonBudget {
    limits: ManagerMaterializationLimits,
    retained_baseline: usize,
    shared_siblings: usize,
    refreshed: usize,
}

impl ManagerFactJsonBudget {
    fn new(
        limits: ManagerMaterializationLimits,
        retained_baseline: usize,
        shared_siblings: usize,
    ) -> Result<Self, ManagerMaterializationError> {
        limits.check_retained_json_bytes(retained_baseline)?;
        limits.check_working_json_bytes(retained_baseline)?;
        Ok(Self {
            limits,
            retained_baseline,
            shared_siblings,
            refreshed: 0,
        })
    }

    fn admit_fact(&mut self, fact_json_bytes: usize) -> Result<(), ManagerMaterializationError> {
        let refreshed = checked_json_byte_sum(self.refreshed, fact_json_bytes)?;
        self.limits
            .check_retained_json_bytes(checked_json_byte_sum(self.shared_siblings, refreshed)?)?;
        self.limits
            .check_working_json_bytes(checked_json_byte_sum(self.retained_baseline, refreshed)?)?;
        // A refusal leaves the ledger unchanged; the caller cannot accumulate
        // a partial candidate and treat it as an accepted complete feed.
        self.refreshed = refreshed;
        Ok(())
    }

    fn check_owned_cycle_copy(&self, candidate: usize) -> Result<(), ManagerMaterializationError> {
        self.limits.check_retained_json_bytes(candidate)?;
        self.limits.check_working_json_bytes(checked_json_byte_sum(
            checked_json_byte_sum(self.retained_baseline, self.refreshed)?,
            candidate,
        )?)?;
        Ok(())
    }
}

/// Runs one complete, bounded Manager-v2 projection cycle.
///
/// # Errors
///
/// Fails closed on configuration, source, contract, paging, lease, persistence
/// or parity drift. It never retries a source request inside the cycle.
#[allow(clippy::too_many_lines)] // One bounded cycle keeps source-to-cutover ordering auditable.
pub async fn run_once(
    config: &EdgeConfig,
) -> Result<ManagerProjectionRunReport, ManagerProjectionCommandError> {
    let mut cache = ManagerProjectionFeedCache::default();
    Ok(run_once_mode(config, false, &FeedClass::ALL, &mut cache)
        .await?
        .report)
}

#[allow(clippy::too_many_lines)] // One bounded cycle keeps source-to-cutover ordering auditable.
async fn run_once_mode(
    config: &EdgeConfig,
    force_rebuild: bool,
    requested_classes: &[FeedClass],
    feed_cache: &mut ManagerProjectionFeedCache,
) -> Result<ProjectionCycleAttempt, ManagerProjectionCommandError> {
    if !config.manager_projection_enabled.is_enabled() {
        return Err(ManagerProjectionCommandError::ProjectionDisabled);
    }
    let requested_classes = normalized_classes(requested_classes);
    if requested_classes.is_empty() {
        return Err(ManagerProjectionCommandError::NoFeedClassesRequested);
    }
    let profile_id = config
        .manager_v2_profile_id
        .as_deref()
        .ok_or(ManagerProjectionCommandError::MissingProfile)?;
    let profile = ManagerProjectionProfile::from_binding(&config.environment, profile_id)?;
    let deployment_environment = DeploymentEnvironment::from_config(&config.environment)
        .ok_or(ManagerProjectionCommandError::MissingProfile)?;
    let owner_digest = config
        .manager_projection_owner_digest
        .as_deref()
        .ok_or(ManagerProjectionCommandError::MissingOwnerDigest)?;
    let database_path = config
        .projection_database_url_file
        .as_deref()
        .ok_or(ManagerProjectionCommandError::MissingDatabaseUrl)?;
    let database_url = read_nonempty(database_path)?;
    let store = crate::projection_resources::connect_legacy(database_url.trim()).await?;
    store.ping().await?;
    let scope = projection_core::ProjectionScope::new(
        execution_contracts::CanonicalId::parse("workspace_execution_manager")?,
        profile.environment(),
    )?;
    // The ticket precedes any source request. Failures are recorded after
    // the attempt, even if source setup or pagination fails early.
    let grace_ms = u64::try_from(config.shadow_query_freshness_policy.stale_after_ms)
        .map_err(|_| ManagerProjectionCommandError::InvalidPollInterval)?;
    let source_attempt = store
        .begin_manager_source_attempt(&scope, Duration::from_millis(grace_ms))
        .await?;
    // The lease of this cycle, kept outside the cycle future so an error path can release it (a lease left
    // held by a failed cycle would otherwise block the next cycle until its TTL expires).
    let held_lease: std::sync::Mutex<
        Option<(Uuid, projection_store_pg::ManagerProjectionLeaseProof)>,
    > = std::sync::Mutex::new(None);
    let cycle_started = std::time::Instant::now();
    // One retention cutoff for the whole cycle: it is both the filter of every feed read and the absence proof
    // handed to the store, so a row that left the window is retired and nothing else may vanish.
    let cycle_retention_cutoff =
        retention_cutoff(config.manager_projection_retention_days, Utc::now());
    let outcome: Result<ProjectionCycleAttempt, ManagerProjectionCommandError> = async {
        let source_ca = read_nonempty_bytes(&config.source_ca_file)?;
        let identity_path = config
            .source_client_identity_file
            .as_deref()
            .ok_or(ManagerProjectionCommandError::MissingClientIdentity)?;
        let source_identity = read_nonempty_bytes(identity_path)?;
        let client = ManagerV2Client::new(ManagerV2ClientConfig {
            source_proxy_origin: &config.source_origin,
            profile_id,
            root_ca_pem: &source_ca,
            client_identity_pem: &source_identity,
            limits: manager_v2_client::ManagerV2ClientLimits::default(),
        })?;
        let authority = &config.manager_compatibility;
        let bound = authority.bind(ManagerRequestContext {
            environment: deployment_environment,
            profile_id,
            delegated_resource: DELEGATED_RESOURCE,
            owner_contract_revision: RUNTIME_CONTRACT_REVISION,
        })?;
        let (catalogue, catalogue_digest) =
            load_catalogue(&store, config, owner_digest, &client, bound).await?;
        // A cadence refresh still publishes a complete cached epoch. Never
        // spend source requests or replace it from a partial feed catalogue.
        validate_catalogue_for_complete_cycle(&catalogue)?;
        load_and_validate_capabilities(
            &store,
            config,
            owner_digest,
            &client,
            bound,
            &catalogue_digest,
        )
        .await?;
        // A catalogue revision invalidates the complete cache atomically. The
        // first cycle under a new revision is therefore a full source baseline,
        // not a mixture of old and new contract metadata.
        let refreshed_classes = if force_rebuild
            || !feed_cache.matches_catalogue(profile, &catalogue_digest)
            || store.load_manager_source_health(&scope).await? != ManagerSourceHealth::Healthy
        {
            FeedClass::ALL.to_vec()
        } else {
            requested_classes
        };
        let mut materialization_budget = config
            .manager_projection_materialization_limits
            .map(|limits| {
                feed_cache.materialization_budget(
                    profile,
                    &catalogue_digest,
                    &refreshed_classes,
                    limits,
                )
            })
            .transpose()?;
        let mut load_stats = CycleLoadStats::default();
        let refreshed_feeds = load_feeds(
            &store,
            config,
            owner_digest,
            &client,
            bound,
            &catalogue,
            profile,
            &refreshed_classes,
            config.manager_projection_class_intervals,
            materialization_budget.as_mut(),
            &mut load_stats,
            cycle_retention_cutoff,
        )
        .await?;
        let loaded_at = cycle_started.elapsed();
        // Only install the updated cache after the complete candidate has passed
        // projection persistence/lease validation. A failure leaves the last
        // complete state intact and cannot publish a partial class as truth.
        let candidate_cache =
            feed_cache.with_refreshed(profile, &catalogue_digest, refreshed_feeds)?;
        if let Some(budget) = &materialization_budget {
            budget.check_owned_cycle_copy(candidate_cache.fact_json_bytes()?)?;
        }
        let cycle = candidate_cache
            .complete_cycle(
                profile,
                &catalogue_digest,
                config.manager_projection_class_intervals.fastest(),
            )?
            .build()?;
        let built_at = cycle_started.elapsed();
        let feed_observations: BTreeMap<_, _> = candidate_cache
            .feeds
            .iter()
            .map(|(id, snapshot)| {
                (
                    (*id).to_owned(),
                    ManagerFeedObservation {
                        as_of: snapshot.as_of,
                        source_read_at: snapshot.source_read_at,
                        poll_interval_ms: snapshot.poll_interval_ms,
                    },
                )
            })
            .collect();

        let metadata = EpochMetadata {
            adapter_version: MANAGER_PROJECTION_ADAPTER_VERSION.to_owned(),
            source_gateway_digest: config.source_gateway_digest.clone(),
            capability_snapshot_id: catalogue_digest.clone(),
        };
        let epoch = if force_rebuild {
            store
                .prepare_manager_projection_rebuild_epoch(&scope, &metadata, Utc::now())
                .await?
        } else {
            store
                .ensure_manager_projection_epoch(&scope, &metadata, Utc::now())
                .await?
        };
        let lease_ttl = manager_projection_lease_ttl(cycle.record_count);
        let lease = match store
            .acquire_manager_projection_lease(
                &scope,
                epoch.epoch_id,
                Uuid::now_v7(),
                owner_digest,
                lease_ttl,
            )
            .await?
        {
            ManagerProjectionLeaseAcquireOutcome::Acquired(grant)
            | ManagerProjectionLeaseAcquireOutcome::AlreadyHeld(grant) => grant,
        };
        if let Ok(mut held) = held_lease.lock() {
            *held = Some((epoch.epoch_id, lease.proof()));
        }
        let occurrence = store
            .manager_projection_cycle_id(
                &scope,
                epoch.epoch_id,
                lease.proof(),
                &ManagerCycleCommitInput {
                    cycle_id: cycle.cycle_id.clone(),
                    profile_id: profile.profile_id().to_owned(),
                    catalogue_digest: cycle.catalogue_digest.clone(),
                    source_input_digest: cycle.state_input_digest.clone(),
                    feed_count: cycle.feed_count,
                    record_count: cycle.record_count,
                    source_read_at: cycle.source_read_at,
                    poll_interval_ms: cycle.poll_interval_ms,
                },
            )
            .await?;
        let mut cycle = cycle.bind_durable_cycle_id(occurrence)?;
        let snapshot_count = cycle.snapshots.len();
        commit_cycle(
            &store,
            &scope,
            epoch.epoch_id,
            lease.proof(),
            &mut cycle,
            cycle_retention_cutoff,
        )
        .await?;
        let committed_at = cycle_started.elapsed();
        let cycle_receipt = store
            .commit_manager_projection_cycle_with_source_health(
                &scope,
                epoch.epoch_id,
                lease.proof(),
                &ManagerCycleCommitInput {
                    cycle_id: cycle.cycle_id.clone(),
                    profile_id: profile.profile_id().to_owned(),
                    catalogue_digest: cycle.catalogue_digest.clone(),
                    source_input_digest: cycle.state_input_digest.clone(),
                    feed_count: cycle.feed_count,
                    record_count: cycle.record_count,
                    source_read_at: cycle.source_read_at,
                    poll_interval_ms: cycle.poll_interval_ms,
                },
                &feed_observations,
                &source_attempt,
                refreshed_classes.len() == FeedClass::ALL.len(),
                Utc::now(),
            )
            .await?;
        let (activated, retained_previous_epoch_id) =
            if epoch.status == ProjectionEpochStatus::Building {
                let result = store
                    .activate_manager_projection_epoch(
                        &scope,
                        epoch.epoch_id,
                        &cycle_receipt.state_digest,
                        Utc::now(),
                        ROLLBACK_OVERLAP,
                    )
                    .await?;
                (true, result.retained_previous_epoch_id)
            } else {
                (false, None)
            };
        let sealed_at = cycle_started.elapsed();
        info!(
            retention_days = config.manager_projection_retention_days,
            maximum_feed_pages = config.manager_projection_maximum_feed_pages,
            pages_read = load_stats.pages,
            rows_read = load_stats.rows_read,
            rows_retained = load_stats.rows_retained,
            records_in_cycle = cycle.record_count,
            load_ms = loaded_at.as_millis(),
            build_ms = (built_at - loaded_at).as_millis(),
            commit_ms = (committed_at - built_at).as_millis(),
            seal_ms = (sealed_at - committed_at).as_millis(),
            "N24 Manager projection cycle phases"
        );
        // Taken before the release: after this point the error path must not release a second time.
        if let Ok(mut held) = held_lease.lock() {
            held.take();
        }
        store
            .release_manager_projection_lease(&scope, epoch.epoch_id, lease.proof())
            .await?;
        *feed_cache = candidate_cache;
        Ok(ProjectionCycleAttempt {
            report: ManagerProjectionRunReport {
                schema_version: "portal.execution.manager-projection.run.v1",
                environment: profile.environment().to_owned(),
                profile_id: profile.profile_id().to_owned(),
                epoch_id: epoch.epoch_id,
                cycle_id: cycle.cycle_id.as_str().to_owned(),
                catalogue_digest,
                feed_count: cycle.feed_count,
                snapshot_count,
                record_count: cycle.record_count,
                state_digest: cycle_receipt.state_digest,
                activated,
                retained_previous_epoch_id,
                source_read_at: cycle.source_read_at,
                completed_at: Utc::now(),
            },
            refreshed_classes,
        })
    }
    .await;
    if outcome.is_err() {
        let pending = held_lease.lock().ok().and_then(|mut held| held.take());
        if let Some((epoch_id, proof)) = pending {
            // Best effort: the lease may already be expired or replaced, which is fine.
            if let Err(error) = store
                .release_manager_projection_lease(&scope, epoch_id, proof)
                .await
            {
                warn!(error = %error, "N24 could not release the lease of a failed cycle");
            }
        }
        match store
            .record_manager_source_failure_for_active_scope(&source_attempt)
            .await
        {
            Ok(true) => {}
            Ok(false) => warn!("N24 source failure has no active Manager epoch to mark"),
            Err(error) => warn!(error = %error, "N24 could not persist source failure status"),
        }
    }
    outcome
}

/// Executes one cycle and emits only its sanitized JSON receipt to stdout.
///
/// # Errors
///
/// Propagates cycle or report serialization failures.
pub async fn run_once_cli(config: &EdgeConfig) -> Result<(), ManagerProjectionCommandError> {
    let report = run_once(config).await?;
    println!("{}", serde_json::to_string(&report)?);
    Ok(())
}

/// Runs one explicitly authorized same-identity rebuild cycle. The normal
/// worker cannot enter this path, so rebuild never happens by environment or
/// source accident.
///
/// # Errors
///
/// Rejects the default-disabled rebuild gate and all regular cycle failures.
pub async fn run_rebuild_once_cli(
    config: &EdgeConfig,
) -> Result<(), ManagerProjectionCommandError> {
    if !config.manager_projection_rebuild_authorized.is_enabled() {
        return Err(ManagerProjectionCommandError::RebuildNotAuthorized);
    }
    let mut cache = ManagerProjectionFeedCache::default();
    let report = run_once_mode(config, true, &FeedClass::ALL, &mut cache)
        .await?
        .report;
    println!("{}", serde_json::to_string(&report)?);
    Ok(())
}

/// Atomically restores the explicitly selected retained predecessor. This is
/// an operator-only one-shot command; the long-running worker cannot invoke it.
///
/// # Errors
///
/// Rejects a disabled gate, missing epoch pair, live writer or expired overlap.
pub async fn run_rollback_once_cli(
    config: &EdgeConfig,
) -> Result<(), ManagerProjectionCommandError> {
    if !config.manager_projection_rollback_authorized.is_enabled() {
        return Err(ManagerProjectionCommandError::RollbackNotAuthorized);
    }
    let failed_epoch_id = config
        .manager_projection_failed_epoch_id
        .ok_or(ManagerProjectionCommandError::MissingRollbackEpochs)?;
    let retained_epoch_id = config
        .manager_projection_retained_epoch_id
        .ok_or(ManagerProjectionCommandError::MissingRollbackEpochs)?;
    let database_path = config
        .projection_database_url_file
        .as_deref()
        .ok_or(ManagerProjectionCommandError::MissingDatabaseUrl)?;
    let database_url = read_nonempty(database_path)?;
    let profile_id = config
        .manager_v2_profile_id
        .as_deref()
        .ok_or(ManagerProjectionCommandError::MissingProfile)?;
    let profile = ManagerProjectionProfile::from_binding(&config.environment, profile_id)?;
    let scope = projection_core::ProjectionScope::new(
        execution_contracts::CanonicalId::parse("workspace_execution_manager")?,
        profile.environment(),
    )?;
    let store = crate::projection_resources::connect_legacy(database_url.trim()).await?;
    store.ping().await?;
    let rollback = store
        .rollback_manager_projection_epoch(&scope, failed_epoch_id, retained_epoch_id)
        .await?;
    let report = ManagerProjectionRollbackReport {
        schema_version: "portal.execution.manager-projection.rollback.v1",
        environment: profile.environment().to_owned(),
        restored_epoch_id: rollback.restored_epoch_id,
        failed_epoch_id: rollback.failed_epoch_id,
        restored_state_digest: rollback.restored_state_digest,
        completed_at: Utc::now(),
    };
    println!("{}", serde_json::to_string(&report)?);
    Ok(())
}

/// P4-E cadence configuration. Equal class intervals collapse into one source
/// cycle, preserving the legacy one-cycle behavior when configuration is left
/// unset.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ManagerProjectionClassIntervals {
    pub transactional: Duration,
    pub account_state: Duration,
    pub metadata: Duration,
}

impl ManagerProjectionClassIntervals {
    #[must_use]
    pub fn of(self, class: FeedClass) -> Duration {
        match class {
            FeedClass::Transactional => self.transactional,
            FeedClass::AccountState => self.account_state,
            FeedClass::Metadata => self.metadata,
        }
    }

    /// Classes at the same cadence share one source/persistence attempt.
    #[must_use]
    pub fn groups(self) -> Vec<(Duration, Vec<FeedClass>)> {
        let mut groups: Vec<(Duration, Vec<FeedClass>)> = Vec::new();
        for class in FeedClass::ALL {
            let interval = self.of(class);
            if let Some((_, classes)) = groups
                .iter_mut()
                .find(|(current_interval, _)| *current_interval == interval)
            {
                classes.push(class);
            } else {
                groups.push((interval, vec![class]));
            }
        }
        groups
    }

    #[must_use]
    pub fn fastest(self) -> Duration {
        self.transactional
            .min(self.account_state)
            .min(self.metadata)
    }
}

/// Returns indices whose group interval has elapsed. Kept pure for scheduler
/// tests; an absent last-run is represented by `Duration::MAX` and is due.
#[must_use]
pub fn due_groups(groups: &[(Duration, Vec<FeedClass>)], elapsed: &[Duration]) -> Vec<usize> {
    groups
        .iter()
        .enumerate()
        .filter(|(index, (interval, _))| elapsed.get(*index).is_some_and(|age| *age >= *interval))
        .map(|(index, _)| index)
        .collect()
}

/// Record the time AFTER an attempted cycle, not its start. A slow successful
/// refresh or failed source call must not turn the next tick into an immediate
/// retry merely because its own execution consumed the configured cadence.
fn record_attempt_completion(last_run: &mut [Option<tokio::time::Instant>], groups: &[usize]) {
    let completed_at = tokio::time::Instant::now();
    for &index in groups {
        last_run[index] = Some(completed_at);
    }
}

/// A 429 delays all classes in this worker (not other processes). The ordinary
/// cadence is the floor; bounded jitter spreads independent workers.
/// A valid server Retry-After is never shortened, including when it exceeds
/// the local exponential ceiling. This is a scheduling bound, not an RSS or
/// production-rate certificate.
fn rate_limit_delay(
    base: Duration,
    failures: u32,
    hint: Option<Duration>,
    random: u64,
) -> Duration {
    let ceiling = base
        .saturating_mul(1_u32 << failures.min(20))
        .min(Duration::from_secs(60))
        .max(base);
    let jitter_span = ceiling.saturating_sub(base).as_millis();
    let jitter_ms = u64::try_from(jitter_span).unwrap_or(u64::MAX);
    let jitter = if jitter_ms == u64::MAX {
        random
    } else {
        random % (jitter_ms + 1)
    };
    base.max(hint.unwrap_or(Duration::ZERO))
        .saturating_add(Duration::from_millis(jitter))
}

#[derive(Default)]
struct RateLimitState {
    failures: u32,
    retry_not_before: Option<tokio::time::Instant>,
}

impl RateLimitState {
    fn allows(&self, now: tokio::time::Instant) -> bool {
        self.retry_not_before.is_none_or(|deadline| now >= deadline)
    }

    fn limited(
        &mut self,
        now: tokio::time::Instant,
        base: Duration,
        hint: Option<Duration>,
        random: u64,
    ) -> Result<(), ManagerProjectionCommandError> {
        self.failures = self.failures.saturating_add(1);
        let delay = rate_limit_delay(base, self.failures, hint, random);
        self.retry_not_before = Some(
            now.checked_add(delay)
                .ok_or(ManagerProjectionCommandError::UnsafeRetryDelay)?,
        );
        Ok(())
    }

    fn recovered(&mut self) {
        self.failures = 0;
        self.retry_not_before = None;
    }
}

/// The shared permit starts before its scheduled wait. Its lifetime must cover
/// both the client queue and the whole bounded request, not just connection.
/// Bounds come from the SAME client defaults used by all Manager callers.
#[must_use]
pub(super) fn valid_source_admission_timing(maximum_wait: Duration, lease_ttl: Duration) -> bool {
    let limits = manager_v2_client::ManagerV2ClientLimits::default();
    maximum_wait
        .checked_add(limits.queue_timeout)
        .and_then(|bound| bound.checked_add(limits.request_timeout))
        .is_some_and(|bound| lease_ttl > bound)
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) struct SourceAdmissionLeaseExpired;

/// Use a conservative monotonic deadline captured BEFORE acquiring the DB
/// permit. DB acquisition/COMMIT delay therefore consumes, never extends, the
/// local budget. Normal return/timeout paths release only their exact token;
/// whole-task cancellation instead leaves that token to its existing DB expiry.
/// Cancellation bounds this LOCAL future; it is not remote-read completion or
/// proof that the upstream has cancelled its own database operation.
pub(super) async fn within_source_admission_lease<F: Future>(
    deadline: tokio::time::Instant,
    wait: Duration,
    request: F,
) -> Result<F::Output, SourceAdmissionLeaseExpired> {
    if tokio::time::Instant::now()
        .checked_add(wait)
        .is_none_or(|scheduled| scheduled >= deadline)
    {
        return Err(SourceAdmissionLeaseExpired);
    }
    tokio::time::timeout_at(deadline, async move {
        if !wait.is_zero() {
            tokio::time::sleep(wait).await;
        }
        // Explicit check matters because Tokio can poll a ready inner future
        // before its timeout timer. Never start HTTP on an expired permit.
        if tokio::time::Instant::now() >= deadline {
            return Err(SourceAdmissionLeaseExpired);
        }
        Ok(request.await)
    })
    .await
    .map_err(|_| SourceAdmissionLeaseExpired)?
}

fn normalized_classes(classes: &[FeedClass]) -> Vec<FeedClass> {
    FeedClass::ALL
        .into_iter()
        .filter(|class| classes.contains(class))
        .collect()
}

/// Polls forever with independent bounded cadence classes. Every commit still
/// contains all feeds: fresh class data is joined with an in-memory complete
/// baseline, and a cold start/catalogue change reloads all feeds atomically.
/// Failures retain the last complete projection and wait for their next due
/// tick; no browser or source retry loop is created here.
///
/// # Errors
///
/// Rejects disabled or unsafe startup configuration before entering the loop.
pub async fn run_forever(config: &EdgeConfig) -> Result<(), ManagerProjectionCommandError> {
    if !config.manager_projection_enabled.is_enabled() {
        return Err(ManagerProjectionCommandError::ProjectionDisabled);
    }
    let class_groups = config.manager_projection_class_intervals.groups();
    let mut cache = ManagerProjectionFeedCache::default();
    let mut interval = tokio::time::interval(config.manager_projection_class_intervals.fastest());
    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut last_run: Vec<Option<tokio::time::Instant>> = vec![None; class_groups.len()];
    let mut rate_limit = RateLimitState::default();
    loop {
        interval.tick().await;
        let now = tokio::time::Instant::now();
        if !rate_limit.allows(now) {
            continue;
        }
        let elapsed = last_run
            .iter()
            .map(|previous| previous.map_or(Duration::MAX, |at| now.duration_since(at)))
            .collect::<Vec<_>>();
        let due = due_groups(&class_groups, &elapsed);
        if due.is_empty() {
            continue;
        }
        let requested_classes = due
            .iter()
            .flat_map(|index| class_groups[*index].1.iter().copied())
            .collect::<Vec<_>>();
        match run_once_mode(config, false, &requested_classes, &mut cache).await {
            Ok(attempt) => {
                rate_limit.recovered();
                let ProjectionCycleAttempt {
                    report,
                    refreshed_classes,
                } = attempt;
                let completed_groups = class_groups
                    .iter()
                    .enumerate()
                    .filter(|(_, (_, classes))| {
                        classes
                            .iter()
                            .all(|class| refreshed_classes.contains(class))
                    })
                    .map(|(index, _)| index)
                    .collect::<Vec<_>>();
                record_attempt_completion(&mut last_run, &completed_groups);
                info!(
                    environment = report.environment,
                    epoch_id = %report.epoch_id,
                    cycle_id = report.cycle_id,
                    record_count = report.record_count,
                    activated = report.activated,
                    retention_days = config.manager_projection_retention_days,
                    classes = ?refreshed_classes,
                    "N24 Manager projection cadence cycle committed"
                );
            }
            Err(error) => {
                // Only the groups attempted on this tick are deferred. A
                // failed account-state poll cannot slow the transactional
                // class, and each class still has a bounded retry cadence.
                record_attempt_completion(&mut last_run, &due);
                match &error {
                    ManagerProjectionCommandError::Client(ManagerV2ClientError::RateLimited {
                        retry_after,
                    }) => {
                        let random = Uuid::now_v7().as_u64_pair().1;
                        rate_limit.limited(
                            tokio::time::Instant::now(),
                            config.manager_projection_class_intervals.fastest(),
                            *retry_after,
                            random,
                        )?;
                    }
                    // Never substitute a shorter local retry for an invalid
                    // upstream Retry-After; leave the last projection intact.
                    ManagerProjectionCommandError::Client(
                        ManagerV2ClientError::InvalidRetryAfter,
                    ) => {
                        return Err(error);
                    }
                    _ => {}
                }
                warn!(error = %error, "N24 Manager projection cadence cycle failed closed");
            }
        }
    }
}

async fn load_catalogue(
    store: &PgProjectionStore,
    config: &EdgeConfig,
    owner_digest: &str,
    client: &ManagerV2Client,
    authority: BoundManagerAuthority<'_>,
) -> Result<(ManagerCatalogue, String), ManagerProjectionCommandError> {
    match admitted_projection_execute(
        store,
        config,
        owner_digest,
        client,
        &authority.catalogue_request(),
    )
    .await?
    {
        ManagerRead::Available(ManagerPayload::Catalogue(envelope)) => {
            require_complete_source(envelope.meta())?;
            authority.validate_catalogue(envelope.data())?;
            let digest = envelope.meta().catalogue_sha256().as_str().to_owned();
            let catalogue = envelope.into_data();
            if catalogue.catalogue_revision().as_str() != digest {
                return Err(drift(format!(
                    "catalogue revision {} != meta catalogue_sha256 {}",
                    catalogue.catalogue_revision().as_str(),
                    digest
                )));
            }
            Ok((catalogue, digest))
        }
        ManagerRead::Available(_) => Err(ManagerProjectionCommandError::UnexpectedPayload),
        ManagerRead::Unavailable(_) => Err(ManagerProjectionCommandError::SourceUnavailable),
    }
}

async fn load_and_validate_capabilities(
    store: &PgProjectionStore,
    config: &EdgeConfig,
    owner_digest: &str,
    client: &ManagerV2Client,
    authority: BoundManagerAuthority<'_>,
    catalogue_digest: &str,
) -> Result<(), ManagerProjectionCommandError> {
    match admitted_projection_execute(
        store,
        config,
        owner_digest,
        client,
        &authority.capabilities_request(),
    )
    .await?
    {
        ManagerRead::Available(ManagerPayload::Capabilities(envelope)) => {
            require_complete_source(envelope.meta())?;
            if envelope.meta().catalogue_sha256().as_str() != catalogue_digest {
                return Err(drift(format!(
                    "capabilities meta catalogue_sha256 {} != catalogue {}",
                    envelope.meta().catalogue_sha256().as_str(),
                    catalogue_digest
                )));
            }
            authority.validate_capabilities(envelope.data())?;
            Ok(())
        }
        ManagerRead::Available(_) => Err(ManagerProjectionCommandError::UnexpectedPayload),
        ManagerRead::Unavailable(_) => Err(ManagerProjectionCommandError::SourceUnavailable),
    }
}

#[allow(clippy::too_many_arguments)] // Keep every immutable source/admission binding explicit.
async fn load_feeds(
    store: &PgProjectionStore,
    config: &EdgeConfig,
    owner_digest: &str,
    client: &ManagerV2Client,
    authority: BoundManagerAuthority<'_>,
    catalogue: &ManagerCatalogue,
    profile: ManagerProjectionProfile,
    classes: &[FeedClass],
    class_intervals: ManagerProjectionClassIntervals,
    mut materialization_budget: Option<&mut ManagerFactJsonBudget>,
    stats: &mut CycleLoadStats,
    window_cutoff: Option<DateTime<Utc>>,
) -> Result<Vec<ManagerFeedSnapshot>, ManagerProjectionCommandError> {
    if classes.is_empty() {
        return Err(ManagerProjectionCommandError::NoFeedClassesRequested);
    }
    let mut feeds = Vec::with_capacity(FEEDS.len());
    let mut record_count = 0_usize;
    for feed in FEEDS.iter().filter(|feed| classes.contains(&feed.class)) {
        let remaining = MAXIMUM_CYCLE_RECORDS
            .checked_sub(record_count)
            .ok_or(ManagerProjectionCommandError::CycleBoundExceeded)?;
        let snapshot = load_feed(
            store,
            config,
            owner_digest,
            client,
            authority,
            catalogue,
            profile,
            *feed,
            i64::try_from(class_intervals.of(feed.class).as_millis())
                .map_err(|_| ManagerProjectionCommandError::InvalidPollInterval)?,
            remaining,
            materialization_budget.as_deref_mut(),
            stats,
            window_cutoff,
        )
        .await?;
        record_count = record_count
            .checked_add(snapshot.facts.len())
            .filter(|count| *count <= MAXIMUM_CYCLE_RECORDS)
            .ok_or(ManagerProjectionCommandError::CycleBoundExceeded)?;
        feeds.push(snapshot);
    }
    Ok(feeds)
}

#[allow(clippy::too_many_arguments, clippy::too_many_lines)] // Feed collection shares the exact cycle bindings above.
async fn load_feed(
    store: &PgProjectionStore,
    config: &EdgeConfig,
    owner_digest: &str,
    client: &ManagerV2Client,
    authority: BoundManagerAuthority<'_>,
    catalogue: &ManagerCatalogue,
    profile: ManagerProjectionProfile,
    feed: ManagerProjectionFeed,
    poll_interval_ms: i64,
    remaining_cycle_records: usize,
    mut materialization_budget: Option<&mut ManagerFactJsonBudget>,
    stats: &mut CycleLoadStats,
    window_cutoff: Option<DateTime<Utc>>,
) -> Result<ManagerFeedSnapshot, ManagerProjectionCommandError> {
    let mut cursor: Option<OpaqueCursor> = None;
    let mut seen_cursors = BTreeSet::new();
    let mut page_count = 0_usize;
    let mut facts = Vec::new();
    let mut keys = ManagerFeedKeyGuard::default();
    let mut previous_meta: Option<ManagerMeta> = None;
    let mut oldest_page_boundary: Option<(DateTime<Utc>, DateTime<Utc>)> = None;
    loop {
        page_count += 1;
        check_feed_bounds(
            page_count,
            config.manager_projection_maximum_feed_pages,
            0,
            usize::MAX,
        )?;
        stats.pages += 1;
        let request = match feed.source {
            ManagerProjectionSource::Named(kind) => authority.projection_request(
                catalogue,
                kind,
                cursor.as_ref(),
                PageLimit::new(PAGE_LIMIT)?,
            )?,
            ManagerProjectionSource::Relation(relation) => authority.relation_page_request(
                catalogue,
                relation,
                cursor.as_ref(),
                PageLimit::new(PAGE_LIMIT)?,
            )?,
        };
        let (meta, records, next) = page_result(
            admitted_projection_execute(store, config, owner_digest, client, &request).await?,
            feed,
        )?;
        // Capture the read boundary after the response so a complete current
        // snapshot never claims to have been observed before its source as_of.
        let source_read_at = Utc::now();
        validate_page_meta(
            previous_meta.as_ref(),
            &meta,
            next.is_some(),
            profile,
            catalogue,
        )?;
        validate_m0_page(
            &meta,
            feed,
            profile,
            records.len(),
            page_count,
            next.is_some(),
            config.manager_projection_s1_source_id.as_deref(),
        )?;
        accumulate_page_boundary(&mut oldest_page_boundary, meta.as_of(), source_read_at)?;
        // Recent window: rows outside it are dropped page by page, before anything is accumulated, so the
        // worker holds only the window (the pages are still all read: the Manager has no time filter).
        stats.rows_read += records.len();
        let records = apply_retention_window(records, feed, window_cutoff);
        stats.rows_retained += records.len();
        let next_count = facts
            .len()
            .checked_add(records.len())
            .ok_or(ManagerProjectionCommandError::FeedBoundExceeded)?;
        check_feed_bounds(
            page_count,
            config.manager_projection_maximum_feed_pages,
            next_count,
            remaining_cycle_records,
        )?;
        for record in &records {
            // Named pages can decode any relation in the catalogue; the TS
            // feed contract binds each projection to one backing relation.
            let relation = catalogue
                .relation(record.relation().schema(), record.relation().relation())
                .ok_or(ManagerProjectionCommandError::CatalogueDrift)?;
            feed.validate_visible_profile_markers(profile, relation, record)?;
            let fact = if let Some(budget) = materialization_budget.as_deref_mut() {
                // Count borrowed fields/envelope before cloning any fact or
                // growing the accumulated feed. Transport page limits remain
                // separate and are not a whole-cycle memory guarantee.
                budget.limits.check_record_json_bytes(record.fields())?;
                budget.admit_fact(ManagerProjectionFact::record_logical_json_bytes(record)?)?;
                ManagerProjectionFact::from_record_with_limits(record, relation, &budget.limits)?
            } else {
                ManagerProjectionFact::from_record(record, relation)?
            };
            append_unique_feed_fact(&mut keys, &mut facts, fact)?;
        }
        let Some(next) = next else {
            // The last page proves completeness, not that earlier pages were
            // observed at its later timestamp. Use conservative feed-wide
            // boundaries without claiming a transactional source snapshot.
            let (oldest_as_of, oldest_read_at) = oldest_page_boundary
                .ok_or_else(|| drift("final page without any accumulated page boundary"))?;
            let mut snapshot = ManagerFeedSnapshot::from_manager_meta(
                feed,
                profile,
                &meta,
                oldest_read_at,
                poll_interval_ms,
                page_count,
                facts,
            )
            .map_err(ManagerProjectionCommandError::from)?;
            snapshot.as_of = oldest_as_of;
            return Ok(snapshot);
        };
        if !seen_cursors.insert(next.as_str().to_owned()) {
            return Err(ManagerProjectionCommandError::CursorCycle);
        }
        previous_meta = Some(meta);
        cursor = Some(next);
    }
}

fn append_unique_feed_fact(
    keys: &mut ManagerFeedKeyGuard,
    facts: &mut Vec<ManagerProjectionFact>,
    fact: ManagerProjectionFact,
) -> Result<(), ProjectionMapError> {
    keys.admit(&fact)?;
    facts.push(fact);
    Ok(())
}

fn accumulate_page_boundary(
    boundary: &mut Option<(DateTime<Utc>, DateTime<Utc>)>,
    as_of: DateTime<Utc>,
    source_read_at: DateTime<Utc>,
) -> Result<(), ManagerProjectionCommandError> {
    // Validate each pair before taking minima: otherwise one valid older
    // page could hide a different page whose source time is in the future.
    if as_of > source_read_at {
        return Err(drift(format!(
            "page as_of {as_of} is after source_read_at {source_read_at}"
        )));
    }
    *boundary = Some(match *boundary {
        Some((oldest_as_of, oldest_read_at)) => {
            (oldest_as_of.min(as_of), oldest_read_at.min(source_read_at))
        }
        None => (as_of, source_read_at),
    });
    Ok(())
}

/// Total source tries per page when the Manager facade answers 429 with a short `Retry-After`.
const SOURCE_BUSY_MAXIMUM_ATTEMPTS: usize = 3;
/// Longest `Retry-After` treated as the facade's concurrency back-pressure (it sends 1 s). A longer hint is a rate-window
/// refusal, which keeps failing the cycle exactly as before.
const SOURCE_BUSY_MAXIMUM_RETRY_AFTER: Duration = Duration::from_secs(2);
/// Upper bound (exclusive) of the random delay added to the facade's `Retry-After`, so that two callers refused in the
/// same instant do not collide again.
const SOURCE_BUSY_JITTER_MILLISECONDS: u64 = 250;

/// Delay before the next try of a page that the Manager facade refused with a short `Retry-After`, or `None` when the
/// error is not that refusal or the tries are spent. `attempt` is the number of tries already made (1-based). A
/// missing `Retry-After` is never guessed: it fails the cycle as before.
fn source_busy_retry_delay(
    error: &ManagerProjectionCommandError,
    attempt: usize,
    random: u64,
) -> Option<Duration> {
    let ManagerProjectionCommandError::Client(ManagerV2ClientError::RateLimited {
        retry_after: Some(retry_after),
    }) = error
    else {
        return None;
    };
    if attempt >= SOURCE_BUSY_MAXIMUM_ATTEMPTS || *retry_after > SOURCE_BUSY_MAXIMUM_RETRY_AFTER {
        return None;
    }
    Some(*retry_after + Duration::from_millis(random % SOURCE_BUSY_JITTER_MILLISECONDS))
}

/// Reads one projection page, retrying a bounded number of times when the Manager facade refuses it with a short
/// `Retry-After` (its global concurrency gate admits two requests; Edge admits more, and Core reads share the gate).
/// Each try takes a fresh admission lease, so a wait never holds a lease. Anything else, a long `Retry-After`, a
/// missing hint or the third refusal, fails the cycle as before and the last complete projection stays intact.
async fn admitted_projection_execute(
    store: &PgProjectionStore,
    config: &EdgeConfig,
    owner_digest: &str,
    client: &ManagerV2Client,
    request: &ManagerV2Request,
) -> Result<ManagerRead, ManagerProjectionCommandError> {
    let mut attempt = 0_usize;
    loop {
        attempt += 1;
        let result =
            admitted_projection_execute_once(store, config, owner_digest, client, request).await;
        let Err(error) = &result else {
            return result;
        };
        let random = Uuid::now_v7().as_u64_pair().1;
        let Some(delay) = source_busy_retry_delay(error, attempt, random) else {
            return result;
        };
        warn!(
            attempt,
            delay_ms = u64::try_from(delay.as_millis()).unwrap_or(u64::MAX),
            "N24 Manager projection page refused by the facade (429), retrying after Retry-After"
        );
        tokio::time::sleep(delay).await;
    }
}

/// Routes every projection source call through the same `PostgreSQL` authority
/// used by the serving Edge. This keeps finite and long-running workers inside
/// the profile-wide Source Proxy budget instead of relying on an HTTP 429 as
/// flow control. A denied permit fails the cycle without retrying the source.
async fn admitted_projection_execute_once(
    store: &PgProjectionStore,
    config: &EdgeConfig,
    owner_digest: &str,
    client: &ManagerV2Client,
    request: &ManagerV2Request,
) -> Result<ManagerRead, ManagerProjectionCommandError> {
    if !valid_source_admission_timing(
        config.manager_shared_admission_maximum_wait,
        config.manager_shared_admission_lease_ttl,
    ) {
        return Err(ManagerProjectionCommandError::SourceAdmissionDenied);
    }
    let profile_id = config
        .manager_v2_profile_id
        .as_deref()
        .ok_or(ManagerProjectionCommandError::MissingProfile)?;
    let deadline = tokio::time::Instant::now() + config.manager_shared_admission_lease_ttl;
    let admission = store
        .acquire_source_admission(&SourceAdmissionRequest {
            source_id: "manager-v2".to_owned(),
            profile_id: profile_id.to_owned(),
            owner_id: format!("projection:{owner_digest}:{}", Uuid::now_v7()),
            maximum_requests_per_second: config.manager_shared_admission_maximum_rps,
            maximum_concurrency: config.manager_shared_admission_maximum_concurrency,
            maximum_wait: config.manager_shared_admission_maximum_wait,
            lease_ttl: config.manager_shared_admission_lease_ttl,
        })
        .await?;
    let lease = match admission {
        SourceAdmissionOutcome::Accepted(lease) => lease,
        SourceAdmissionOutcome::Denied(_) => {
            return Err(ManagerProjectionCommandError::SourceAdmissionDenied);
        }
    };
    let result = within_source_admission_lease(deadline, lease.wait, client.execute(request)).await;
    store.release_source_admission(&lease).await?;
    result
        .map_err(|_| ManagerProjectionCommandError::SourceAdmissionDenied)?
        .map_err(Into::into)
}

fn page_result(
    read: ManagerRead,
    feed: ManagerProjectionFeed,
) -> Result<(ManagerMeta, Vec<ManagerRecord>, Option<OpaqueCursor>), ManagerProjectionCommandError>
{
    match (feed.source, read) {
        (
            ManagerProjectionSource::Named(expected),
            ManagerRead::Available(ManagerPayload::Projection(envelope)),
        ) => {
            if envelope.data().kind() != expected {
                return Err(ManagerProjectionCommandError::UnexpectedPayload);
            }
            let meta = envelope.meta().clone();
            let page = envelope.into_data();
            Ok((meta, page.items().to_vec(), page.next_cursor().cloned()))
        }
        (
            ManagerProjectionSource::Relation(expected),
            ManagerRead::Available(ManagerPayload::RelationRecords(envelope)),
        ) => {
            let actual = format!(
                "{}.{}",
                envelope.data().relation().schema(),
                envelope.data().relation().relation()
            );
            if actual != expected {
                return Err(ManagerProjectionCommandError::UnexpectedPayload);
            }
            let meta = envelope.meta().clone();
            let page = envelope.into_data();
            Ok((meta, page.items().to_vec(), page.next_cursor().cloned()))
        }
        (_, ManagerRead::Unavailable(_)) => Err(ManagerProjectionCommandError::SourceUnavailable),
        _ => Err(ManagerProjectionCommandError::UnexpectedPayload),
    }
}

/// Counts of one cycle's source reads, logged once per cycle so growth is visible without a debugger.
#[derive(Debug, Default, Clone, Copy)]
struct CycleLoadStats {
    pages: usize,
    rows_read: usize,
    rows_retained: usize,
}

/// The per-page bounds of one feed: the page ceiling counts SOURCE pages read, the feed and cycle caps count
/// RETAINED rows (rows outside the retention window are not counted).
fn check_feed_bounds(
    page_count: usize,
    maximum_pages: usize,
    retained_total: usize,
    remaining_cycle_records: usize,
) -> Result<(), ManagerProjectionCommandError> {
    if page_count > maximum_pages {
        return Err(ManagerProjectionCommandError::PageBoundExceeded);
    }
    if retained_total > MAXIMUM_FEED_RECORDS {
        return Err(ManagerProjectionCommandError::FeedBoundExceeded);
    }
    if retained_total > remaining_cycle_records {
        return Err(ManagerProjectionCommandError::CycleBoundExceeded);
    }
    Ok(())
}

/// Start of the retention window, or `None` when it is off (0 days).
fn retention_cutoff(days: u32, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
    (days > 0).then(|| now - chrono::TimeDelta::days(i64::from(days)))
}

fn apply_retention_window(
    records: Vec<ManagerRecord>,
    feed: ManagerProjectionFeed,
    cutoff: Option<DateTime<Utc>>,
) -> Vec<ManagerRecord> {
    let Some(cutoff) = cutoff else {
        return records;
    };
    records
        .into_iter()
        .filter(|record| {
            !manager_projection::outside_retention_window(feed.feed_id, record.fields(), cutoff)
        })
        .collect()
}

/// Drift error with a static-site description built only from non-secret facts
/// (relation/profile/venue identifiers, digests, counts, timestamps; never payloads).
fn drift(detail: impl Into<String>) -> ManagerProjectionCommandError {
    ManagerProjectionCommandError::CycleMetadataDrift(detail.into())
}

#[allow(clippy::too_many_arguments)] // All immutable request bindings are checked together.
fn validate_m0_page(
    meta: &ManagerMeta,
    feed: ManagerProjectionFeed,
    profile: ManagerProjectionProfile,
    count: usize,
    page_count: usize,
    has_next: bool,
    expected_source: Option<&str>,
) -> Result<(), ManagerProjectionCommandError> {
    let is_m0 = matches!(
        feed.source.relation_id(),
        "public.account_balances" | "public.portfolios"
    );
    let Some(snapshot) = meta.source_snapshot() else {
        return if expected_source.is_some() && is_m0 {
            Err(drift(format!(
                "m0 relation {} page has no source_snapshot but a source pin is expected",
                feed.source.relation_id()
            )))
        } else {
            Ok(())
        };
    };
    let scope_matches = match (&snapshot.scope, snapshot.relation.as_str()) {
        (None, "public.portfolios") => true,
        (Some(scope), "public.account_balances") => {
            scope.mode == profile.environment() && scope.venue == profile.venue()
        }
        _ => false,
    };
    let mut failed: Vec<String> = Vec::new();
    if snapshot.relation != feed.source.relation_id() {
        failed.push(format!(
            "relation snapshot={} feed={}",
            snapshot.relation,
            feed.source.relation_id()
        ));
    }
    if expected_source != Some(snapshot.source_id.as_str()) {
        failed.push(format!(
            "source_id snapshot={} expected={}",
            snapshot.source_id,
            expected_source.unwrap_or("none")
        ));
    }
    if !scope_matches {
        failed.push(format!(
            "scope snapshot={:?} expected_mode={} expected_venue={} relation={}",
            snapshot.scope.as_ref().map(|s| (&s.mode, &s.venue)),
            profile.environment(),
            profile.venue(),
            snapshot.relation
        ));
    }
    if snapshot.status != "COMPLETE" || snapshot.reason.is_some() {
        failed.push(format!(
            "status={} reason={:?}",
            snapshot.status, snapshot.reason
        ));
    }
    if snapshot.total_in_scope != count as u64 {
        failed.push(format!(
            "total_in_scope={} records={count}",
            snapshot.total_in_scope
        ));
    }
    if page_count != 1 || has_next {
        failed.push(format!("page_count={page_count} has_next={has_next}"));
    }
    if !failed.is_empty() {
        return Err(drift(format!(
            "m0 feed={}: {}",
            feed.feed_id,
            failed.join("; ")
        )));
    }
    Ok(())
}

fn validate_page_meta(
    previous: Option<&ManagerMeta>,
    current: &ManagerMeta,
    has_next: bool,
    profile: ManagerProjectionProfile,
    catalogue: &ManagerCatalogue,
) -> Result<(), ManagerProjectionCommandError> {
    require_fresh_source(current.freshness())?;
    if current.profile_id() != profile.profile_id()
        || current.catalogue_sha256() != catalogue.catalogue_revision()
        || !valid_page_shape(
            previous.map(ManagerMeta::as_of),
            current.as_of(),
            current.completeness(),
            has_next,
        )
        || previous.is_some_and(|previous| {
            previous.profile_id() != current.profile_id()
                || previous.catalogue_sha256() != current.catalogue_sha256()
        })
    {
        return Err(drift(format!(
            "page meta profile_id={} expected={}; catalogue_sha256={} revision={}; as_of={} completeness={:?} has_next={has_next} previous_as_of={:?}; previous_profile_or_catalogue_differs={}",
            current.profile_id(),
            profile.profile_id(),
            current.catalogue_sha256().as_str(),
            catalogue.catalogue_revision().as_str(),
            current.as_of(),
            current.completeness(),
            previous.map(ManagerMeta::as_of),
            previous.is_some_and(|previous| {
                previous.profile_id() != current.profile_id()
                    || previous.catalogue_sha256() != current.catalogue_sha256()
            })
        )));
    }
    Ok(())
}

// The materialized projection records a local observation time and cannot
// represent an upstream stale/degraded quality flag. Never let a newer local
// read timestamp turn an explicitly non-fresh source page into fresh data.
fn require_fresh_source(freshness: Freshness) -> Result<(), ManagerProjectionCommandError> {
    if freshness == Freshness::Fresh {
        Ok(())
    } else {
        Err(ManagerProjectionCommandError::SourceNotFresh)
    }
}

// Catalogue and capabilities are not paginated: an incomplete contract
// cannot safely authorize a complete replacement of the cached projection.
fn require_complete_source(meta: &ManagerMeta) -> Result<(), ManagerProjectionCommandError> {
    require_fresh_source(meta.freshness())?;
    if meta.completeness() == Completeness::Complete {
        Ok(())
    } else {
        Err(drift(format!(
            "catalogue/capabilities completeness={:?} (Complete required)",
            meta.completeness()
        )))
    }
}

fn valid_page_shape(
    previous_as_of: Option<DateTime<Utc>>,
    current_as_of: DateTime<Utc>,
    completeness: Completeness,
    has_next: bool,
) -> bool {
    previous_as_of.is_none_or(|previous| current_as_of >= previous)
        && matches!(
            (has_next, completeness),
            (true, Completeness::Partial) | (false, Completeness::Complete)
        )
}

/// The per-kind commit inputs of a built cycle, produced lazily. Each kind snapshot is MOVED out of the cycle
/// into its commit input (no clone) and the input is dropped by the caller right after that kind committed, so
/// the cycle holds one kind's observations less after every commit instead of all kinds until the cycle ends,
/// and the clone that doubled the committing kind is gone. Order, content and digests are exactly those of the
/// former `for snapshot in &cycle.snapshots` loop with `snapshot.clone()`.
struct SnapshotCommitInputs {
    cycle_id: execution_contracts::CanonicalId,
    profile_id: String,
    catalogue_digest: String,
    snapshot_poll_intervals: BTreeMap<projection_core::ProjectionEntityKind, i64>,
    snapshot_source_read_ats: BTreeMap<projection_core::ProjectionEntityKind, DateTime<Utc>>,
    remaining: std::vec::IntoIter<projection_core::ProjectionSnapshot>,
}

impl SnapshotCommitInputs {
    /// Takes the snapshots out of the cycle; the cycle keeps its identity and metadata.
    fn drain(cycle: &mut BuiltProjectionCycle) -> Self {
        Self {
            cycle_id: cycle.cycle_id.clone(),
            profile_id: cycle.profile.profile_id().to_owned(),
            catalogue_digest: cycle.catalogue_digest.clone(),
            snapshot_poll_intervals: cycle.snapshot_poll_intervals.clone(),
            snapshot_source_read_ats: cycle.snapshot_source_read_ats.clone(),
            remaining: std::mem::take(&mut cycle.snapshots).into_iter(),
        }
    }

    #[cfg(test)]
    fn remaining(&self) -> usize {
        self.remaining.len()
    }
}

impl Iterator for SnapshotCommitInputs {
    type Item = Result<ManagerSnapshotCommitInput, ManagerProjectionCommandError>;

    fn next(&mut self) -> Option<Self::Item> {
        let snapshot = self.remaining.next()?;
        Some((|| {
            let poll_interval_ms = *self
                .snapshot_poll_intervals
                .get(&snapshot.entity_kind)
                .ok_or(ManagerProjectionCommandError::InvalidPollInterval)?;
            let source_read_at = *self
                .snapshot_source_read_ats
                .get(&snapshot.entity_kind)
                .ok_or(ManagerProjectionCommandError::ProjectionCacheIncomplete)?;
            Ok(ManagerSnapshotCommitInput {
                cycle_id: self.cycle_id.clone(),
                profile_id: self.profile_id.clone(),
                catalogue_digest: self.catalogue_digest.clone(),
                source_input_digest: manager_snapshot_semantic_digest(&snapshot.observations)?,
                source_read_at,
                poll_interval_ms,
                snapshot,
            })
        })())
    }
}

async fn commit_cycle(
    store: &PgProjectionStore,
    scope: &projection_core::ProjectionScope,
    epoch_id: Uuid,
    proof: projection_store_pg::ManagerProjectionLeaseProof,
    cycle: &mut BuiltProjectionCycle,
    retention_cutoff: Option<DateTime<Utc>>,
) -> Result<(), ManagerProjectionCommandError> {
    // A run owns one freshly acquired UUID lease and commits exactly one cycle
    // sequentially. This internal proof is never shared with Portal callers.
    // After interruption a new run acquires a new fenced lease and can replace
    // partial state with its complete current view; no pending-cycle lockout.
    let feed_source_read_ats = cycle.feed_source_read_ats.clone();
    for input in SnapshotCommitInputs::drain(cycle) {
        let input = input?;
        store
            .commit_manager_projection_poll_with_retention_absence(
                scope,
                epoch_id,
                proof,
                &input,
                &feed_source_read_ats,
                Utc::now(),
                retention_cutoff,
            )
            .await?;
        // `input` (this kind's observations) is dropped here, before the next kind is processed.
    }
    Ok(())
}

fn manager_projection_lease_ttl(record_count: usize) -> Duration {
    let additional_steps = record_count.saturating_sub(1) / LEASE_TTL_RECORD_STEP;
    let additional_seconds = u64::try_from(additional_steps)
        .unwrap_or(u64::MAX)
        .saturating_mul(LEASE_TTL_STEP_SECONDS);
    Duration::from_secs(
        BASE_LEASE_TTL_SECONDS
            .saturating_add(additional_seconds)
            .min(MAXIMUM_LEASE_TTL_SECONDS),
    )
}

fn read_nonempty(path: &std::path::Path) -> Result<String, ManagerProjectionCommandError> {
    String::from_utf8(read_nonempty_bytes(path)?)
        .map_err(|_| ManagerProjectionCommandError::InvalidFile)
}

fn read_nonempty_bytes(path: &std::path::Path) -> Result<Vec<u8>, ManagerProjectionCommandError> {
    let metadata = fs::metadata(path)?;
    if !metadata.is_file() || metadata.len() == 0 || metadata.len() > 1024 * 1024 {
        return Err(ManagerProjectionCommandError::InvalidFile);
    }
    Ok(fs::read(path)?)
}

#[derive(Debug, Error)]
pub enum ManagerProjectionCommandError {
    #[error(transparent)]
    Materialization(#[from] ManagerMaterializationError),
    #[error("N24 Manager projection worker is disabled")]
    ProjectionDisabled,
    #[error("N24 Manager projection profile is missing")]
    MissingProfile,
    #[error("N24 Manager projection owner digest is missing")]
    MissingOwnerDigest,
    #[error("N24 projection database URL is missing")]
    MissingDatabaseUrl,
    #[error("N24 Manager projection mTLS identity is missing")]
    MissingClientIdentity,
    #[error("N24 Manager projection poll interval is invalid")]
    InvalidPollInterval,
    #[error("N24 Manager projection cadence request selected no feed class")]
    NoFeedClassesRequested,
    #[error("N24 Manager projection cadence cache is not a complete current baseline")]
    ProjectionCacheIncomplete,
    #[error("N24 Manager source returned typed unavailability")]
    SourceUnavailable,
    #[error("N24 Manager source metadata is not fresh")]
    SourceNotFresh,
    #[error("N24 Manager source admission budget denied the finite request")]
    SourceAdmissionDenied,
    #[error("N24 Manager source retry delay is not representable")]
    UnsafeRetryDelay,
    #[error("N24 Manager source returned an unexpected payload")]
    UnexpectedPayload,
    #[error("N24 Manager page metadata drifted within a cycle: {0}")]
    CycleMetadataDrift(String),
    #[error("N24 Manager catalogue no longer contains a record relation")]
    CatalogueDrift,
    #[error("N24 Manager pagination exceeded the bounded page limit")]
    PageBoundExceeded,
    #[error("N24 Manager feed exceeded the bounded record limit")]
    FeedBoundExceeded,
    #[error("N24 Manager cycle exceeded the bounded record limit")]
    CycleBoundExceeded,
    #[error("N24 Manager pagination cursor formed a cycle")]
    CursorCycle,
    #[error("N24 Manager same-identity rebuild was not explicitly authorized")]
    RebuildNotAuthorized,
    #[error("N24 Manager rollback was not explicitly authorized")]
    RollbackNotAuthorized,
    #[error("N24 Manager rollback epoch pair is missing")]
    MissingRollbackEpochs,
    #[error("N24 Manager projection input file is invalid")]
    InvalidFile,
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    Json(#[from] serde_json::Error),
    #[error(transparent)]
    Contract(#[from] execution_contracts::ContractError),
    #[error(transparent)]
    ManagerContract(#[from] manager_v2_contract::ContractError),
    #[error(transparent)]
    Client(#[from] ManagerV2ClientError),
    #[error(transparent)]
    Authority(#[from] AuthorityError),
    #[error(transparent)]
    Mapping(#[from] ProjectionMapError),
    #[error(transparent)]
    Projection(#[from] projection_core::ProjectionError),
    #[error(transparent)]
    Store(#[from] StoreError),
    #[error(transparent)]
    ProjectionResources(#[from] crate::projection_resources::ProjectionResourceError),
}

#[cfg(all(test, feature = "manager-projection-pg-test"))]
mod http_pg_qualification {
    include!("manager_projection_http_pg_test.rs");
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone as _;

    fn m0_meta(relation: &str, mode: &str, venue: &str, status: &str) -> ManagerMeta {
        use manager_v2_contract::decode_success;
        use serde_json::json;
        let digest = format!("sha256:{}", "a".repeat(64));
        let mut wire = json!({"contract_version":RUNTIME_CONTRACT_REVISION,"authority":"EXECUTION_CELL",
            "profile_id":"PAPER_BINANCE_USDM","catalogue_sha256":digest,"availability":"AVAILABLE",
            "freshness":"FRESH","completeness":"COMPLETE","trace_id":"TEST_ONLY_M0","as_of":"2026-11-12T00:00:00Z",
            "data":{"catalogue_revision":digest,"relation_count":1,"relations":[{
                "id":{"schema":"public","relation":relation},"kind":"TABLE",
                "safe_columns":[{"name":"id","ordinal":1,"data_type":"text","nullable":false}],
                "secret_cell_excluded_column_count":0,"key":{"status":"PRIMARY_KEY","name":null,"columns":["id"]},
                "profile_classification":"FIXED_PROFILE_CONTEXT","profile_columns":[],"query_status":"QUALIFIED_TS_OC_03D1"}]}});
        let ManagerPayload::Catalogue(catalogue) = decode_success(
            &ManagerV2Request::catalogue(),
            &serde_json::to_vec(&wire).unwrap(),
        )
        .unwrap() else {
            panic!()
        };
        let request = ManagerV2Request::relation_records(
            catalogue.data().relation("public", relation).unwrap(),
            None,
            PageLimit::default(),
        )
        .unwrap();
        wire["data"] = json!({"relation":{"schema":"public","relation":relation},"items":[],"next_cursor":null});
        wire["completeness"] = json!(status);
        wire["source_snapshot"] = json!({"version":"edge-s1.v1","mechanism":"M0","source_id":digest,
            "relation":format!("public.{relation}"), "scope":if relation == "portfolios" {serde_json::Value::Null} else {json!({"mode":mode,"venue":venue})},
            "generation":{"at":"2026-11-12T00:00:00Z","snapshot":"10:20:11,12"},"total_in_scope":0,
            "status":status,"reason":if status=="COMPLETE" {serde_json::Value::Null} else {json!("SCOPE_EXCEEDS_ONE_PAGE")},"absence_authority":false});
        let ManagerPayload::RelationRecords(records) =
            decode_success(&request, &serde_json::to_vec(&wire).unwrap()).unwrap()
        else {
            panic!()
        };
        records.meta().clone()
    }

    #[test]
    fn m0_worker_checks_pin_scope_count_single_page_and_partial() {
        let feed = FEEDS
            .iter()
            .find(|feed| feed.feed_id == "relation.account_balances")
            .copied()
            .unwrap();
        let profile = ManagerProjectionProfile::Paper;
        let digest = format!("sha256:{}", "a".repeat(64));
        let meta = m0_meta("account_balances", "paper", "BINANCE", "COMPLETE");
        assert!(validate_m0_page(&meta, feed, profile, 0, 1, false, Some(&digest)).is_ok());
        for (count, pages, next, pin) in [
            (1, 1, false, Some(digest.as_str())),
            (0, 2, false, Some(digest.as_str())),
            (0, 1, true, Some(digest.as_str())),
            (0, 1, false, None),
            (0, 1, false, Some("sha256:other")),
        ] {
            assert!(validate_m0_page(&meta, feed, profile, count, pages, next, pin).is_err());
        }
        for (mode, venue, status) in [
            ("live", "BINANCE", "COMPLETE"),
            ("paper", "OKX", "COMPLETE"),
            ("paper", "binance", "COMPLETE"),
            ("paper", "BINANCE", "PARTIAL"),
        ] {
            let invalid = m0_meta("account_balances", mode, venue, status);
            assert!(validate_m0_page(&invalid, feed, profile, 0, 1, false, Some(&digest)).is_err());
        }
        let shared = m0_meta("portfolios", "paper", "BINANCE", "COMPLETE");
        let portfolio = FEEDS
            .iter()
            .find(|feed| feed.feed_id == "manager.portfolio")
            .copied()
            .unwrap();
        assert!(validate_m0_page(&shared, portfolio, profile, 0, 1, false, Some(&digest)).is_ok());
        assert!(validate_m0_page(&shared, feed, profile, 0, 1, false, Some(&digest)).is_err());
    }

    #[test]
    fn m0_worker_binds_the_scope_venue_to_the_profile() {
        let feed = FEEDS
            .iter()
            .find(|feed| feed.feed_id == "relation.account_balances")
            .copied()
            .unwrap();
        let digest = format!("sha256:{}", "a".repeat(64));
        let okx = m0_meta("account_balances", "paper", "OKX", "COMPLETE");
        let binance = m0_meta("account_balances", "paper", "BINANCE", "COMPLETE");
        let check = |meta: &ManagerMeta, profile: ManagerProjectionProfile| {
            validate_m0_page(meta, feed, profile, 0, 1, false, Some(&digest))
        };
        assert!(check(&okx, ManagerProjectionProfile::PaperOkx).is_ok());
        assert!(check(&binance, ManagerProjectionProfile::PaperOkx).is_err());
        assert!(check(&okx, ManagerProjectionProfile::Paper).is_err());
        for profile in [
            ManagerProjectionProfile::Paper,
            ManagerProjectionProfile::Sandbox,
            ManagerProjectionProfile::Live,
        ] {
            let meta = m0_meta(
                "account_balances",
                profile.environment(),
                "BINANCE",
                "COMPLETE",
            );
            assert!(check(&meta, profile).is_ok());
        }
        let text = check(&binance, ManagerProjectionProfile::PaperOkx)
            .unwrap_err()
            .to_string();
        assert!(text.contains("drifted within a cycle: m0 feed=relation.account_balances"));
        assert!(text.contains("expected_venue=OKX") && text.contains("scope snapshot="));
        assert!(!text.contains("total_in_scope") && !text.contains("page_count"));
        let wrong_mode = m0_meta("account_balances", "live", "OKX", "COMPLETE");
        assert!(check(&wrong_mode, ManagerProjectionProfile::PaperOkx).is_err());
    }

    #[test]
    fn page_cap_counts_source_pages_and_the_row_caps_count_retained_rows() {
        let now = Utc.with_ymd_and_hms(2026, 11, 25, 12, 0, 0).unwrap();
        let cutoff = retention_cutoff(7, now).unwrap();
        // 25,000 source rows of one feed in 125 pages of 200: 20,000 events older than the window, 5,000 recent.
        let row = |n: usize| {
            let recent = n >= 20_000;
            let at = if recent {
                now - chrono::TimeDelta::hours(1)
            } else {
                now - chrono::TimeDelta::days(30)
            };
            std::collections::BTreeMap::from([(
                "event_ts".to_owned(),
                manager_v2_contract::ManagerValue::Timestamp(at),
            )])
        };
        let run = |window: Option<DateTime<Utc>>,
                   maximum_pages: usize|
         -> Result<usize, ManagerProjectionCommandError> {
            let mut retained = 0_usize;
            for page in 0..125 {
                check_feed_bounds(page + 1, maximum_pages, 0, usize::MAX)?;
                let kept = (page * 200..(page + 1) * 200)
                    .filter(|n| {
                        window.is_none_or(|cutoff| {
                            !manager_projection::outside_retention_window(
                                "relation.domain_events",
                                &row(*n),
                                cutoff,
                            )
                        })
                    })
                    .count();
                retained += kept;
                check_feed_bounds(page + 1, maximum_pages, retained, MAXIMUM_CYCLE_RECORDS)?;
            }
            Ok(retained)
        };
        // window drops the 20,000 old rows: only 5,000 retained, 125 pages are read under a 400-page ceiling
        assert_eq!(run(Some(cutoff), 400).unwrap(), 5_000);
        // no window: 25,000 retained rows exceed the 20,000 feed cap (typed)
        assert!(matches!(
            run(None, 400),
            Err(ManagerProjectionCommandError::FeedBoundExceeded)
        ));
        // page ceiling lower than the pages needed (the old fixed 100): typed PageBoundExceeded even with the window
        assert!(matches!(
            run(Some(cutoff), 100),
            Err(ManagerProjectionCommandError::PageBoundExceeded)
        ));
        // the cycle cap counts retained rows too
        assert!(matches!(
            check_feed_bounds(1, 400, 10_000, 9_999),
            Err(ManagerProjectionCommandError::CycleBoundExceeded)
        ));
        assert!(check_feed_bounds(400, 400, MAXIMUM_FEED_RECORDS, MAXIMUM_CYCLE_RECORDS).is_ok());
    }

    #[test]
    fn retention_cutoff_is_off_at_zero_days_and_exact_otherwise() {
        let now = Utc.with_ymd_and_hms(2026, 11, 25, 12, 0, 0).unwrap();
        assert_eq!(retention_cutoff(0, now), None);
        assert_eq!(
            retention_cutoff(7, now),
            Some(Utc.with_ymd_and_hms(2026, 11, 18, 12, 0, 0).unwrap())
        );
        let feed = FEEDS
            .iter()
            .find(|feed| feed.feed_id == "relation.domain_events")
            .copied()
            .unwrap();
        // window off: the page is returned untouched
        assert!(apply_retention_window(Vec::new(), feed, None).is_empty());
        assert!(apply_retention_window(Vec::new(), feed, retention_cutoff(7, now)).is_empty());
    }

    #[test]
    fn m0_cache_fence_keeps_old_candidate_on_downgrade_or_rewind() {
        let profile = ManagerProjectionProfile::Paper;
        let digest = format!("sha256:{}", "a".repeat(64));
        let mut cache = complete_cache(profile, &digest);
        let feed = FEEDS
            .iter()
            .find(|feed| feed.feed_id == "relation.account_balances")
            .copied()
            .unwrap();
        let mut original = cache.feeds[feed.feed_id].as_ref().clone();
        original.source_snapshot = m0_meta("account_balances", "paper", "BINANCE", "COMPLETE")
            .source_snapshot()
            .cloned();
        cache.feeds.insert(feed.feed_id, Arc::new(original.clone()));
        let mut next = original.clone();
        next.source_snapshot.as_mut().unwrap().generation.snapshot = "20:30:".into();
        let accepted = cache.with_refreshed(profile, &digest, vec![next]).unwrap();
        assert!(accepted
            .with_refreshed(profile, &digest, vec![original.clone()])
            .is_err());
        original.source_snapshot = None;
        assert!(accepted
            .with_refreshed(profile, &digest, vec![original])
            .is_err());
        assert_eq!(
            accepted.feeds[feed.feed_id]
                .source_snapshot
                .as_ref()
                .unwrap()
                .generation
                .snapshot,
            "20:30:"
        );
    }

    #[test]
    fn m0_catalogue_transition_requires_a_new_complete_baseline() {
        let profile = ManagerProjectionProfile::Paper;
        let old_digest = format!("sha256:{}", "a".repeat(64));
        let new_digest = format!("sha256:{}", "b".repeat(64));
        let old = complete_cache(profile, &old_digest);
        let feed = FEEDS
            .iter()
            .find(|feed| feed.feed_id == "relation.account_balances")
            .copied()
            .unwrap();
        let mut fresh = old.feeds[feed.feed_id].as_ref().clone();
        fresh.catalogue_digest = new_digest.clone();
        fresh.source_snapshot = m0_meta("account_balances", "paper", "BINANCE", "COMPLETE")
            .source_snapshot()
            .cloned();
        let partial = old
            .with_refreshed(profile, &new_digest, vec![fresh.clone()])
            .unwrap();
        assert_eq!(partial.feeds.len(), 1);
        assert!(partial
            .complete_cycle(profile, &new_digest, Duration::from_secs(2))
            .is_err());
        let baseline = FEEDS
            .iter()
            .map(|expected| {
                if *expected == feed {
                    fresh.clone()
                } else {
                    let mut item = old.feeds[expected.feed_id].as_ref().clone();
                    item.catalogue_digest = new_digest.clone();
                    item
                }
            })
            .collect();
        let next = old.with_refreshed(profile, &new_digest, baseline).unwrap();
        assert!(next
            .complete_cycle(profile, &new_digest, Duration::from_secs(2))
            .is_ok());
        assert!(old.matches_catalogue(profile, &old_digest));
    }

    #[test]
    fn repeated_key_never_enters_worker_candidate_feed() {
        let mut keys = ManagerFeedKeyGuard::default();
        let mut facts = Vec::new();
        let first = ManagerProjectionFact::new(
            "public.orders",
            b"same-key",
            serde_json::json!({"status":"OPEN"}),
        )
        .unwrap();
        let changed = ManagerProjectionFact::new(
            "public.orders",
            b"same-key",
            serde_json::json!({"status":"FILLED"}),
        )
        .unwrap();
        append_unique_feed_fact(&mut keys, &mut facts, first).unwrap();
        assert!(matches!(
            append_unique_feed_fact(&mut keys, &mut facts, changed),
            Err(ProjectionMapError::DuplicateSourceKey)
        ));
        assert_eq!(facts.len(), 1);
    }

    #[test]
    fn rate_limit_delay_is_bounded_jittered_and_never_shortens_server_hint() {
        let base = Duration::from_secs(2);
        assert_eq!(rate_limit_delay(base, 1, None, 0), base);
        assert_eq!(
            rate_limit_delay(base, 1, None, 2_000),
            Duration::from_secs(4)
        );
        assert_eq!(rate_limit_delay(base, 2, None, 0), base);
        assert_eq!(
            rate_limit_delay(base, 30, None, u64::MAX),
            Duration::from_millis(29_729)
        );
        assert_eq!(
            rate_limit_delay(base, 30, Some(Duration::from_secs(120)), 1_000),
            Duration::from_secs(121)
        );
        for failures in 1..=100 {
            for seed in [0, 1, u64::MAX] {
                let delay = rate_limit_delay(base, failures, None, seed);
                assert!(delay >= base && delay <= Duration::from_secs(60));
            }
        }
    }

    #[test]
    fn rate_limit_state_waits_then_recovers_without_skipping_original_cadence() {
        let start = tokio::time::Instant::now();
        let mut state = RateLimitState::default();
        assert!(state.allows(start));
        state
            .limited(
                start,
                Duration::from_secs(2),
                Some(Duration::from_secs(5)),
                1_000,
            )
            .unwrap();
        assert!(!state.allows(start + Duration::from_millis(5_999)));
        assert!(state.allows(start + Duration::from_secs(6)));
        state
            .limited(
                start + Duration::from_secs(6),
                Duration::from_secs(2),
                None,
                6_000,
            )
            .unwrap();
        assert!(!state.allows(start + Duration::from_secs(13)));
        assert!(state.allows(start + Duration::from_secs(14)));
        state.recovered();
        assert!(state.allows(start + Duration::from_secs(14)));
        assert_eq!(state.failures, 0);
    }

    #[test]
    fn long_cycle_completion_defers_attempted_classes_without_delaying_peers() {
        let groups = vec![
            (Duration::from_secs(2), vec![FeedClass::Transactional]),
            (Duration::from_secs(10), vec![FeedClass::AccountState]),
            (Duration::from_secs(60), vec![FeedClass::Metadata]),
        ];
        // TEST_ONLY: an attempted cycle consumed much longer than its cadence.
        let started = tokio::time::Instant::now() - Duration::from_secs(90);
        let mut last_run = vec![Some(started); groups.len()];
        record_attempt_completion(&mut last_run, &[0, 1]);
        let completed = last_run[0].unwrap();
        assert!(completed.duration_since(started) >= Duration::from_secs(90));
        assert_eq!(last_run[1], Some(completed));
        assert_eq!(last_run[2], Some(started));
        let due_at = |now: tokio::time::Instant| {
            let elapsed = last_run
                .iter()
                .map(|last| now.duration_since(last.unwrap()))
                .collect::<Vec<_>>();
            due_groups(&groups, &elapsed)
        };
        // Success and failure both use this completion marker. Neither may
        // immediately retry the attempted groups; an independent peer stays due.
        assert_eq!(due_at(completed), vec![2]);
        assert_eq!(due_at(completed + Duration::from_secs(2)), vec![0, 2]);
        assert_eq!(due_at(completed + Duration::from_secs(10)), vec![0, 1, 2]);
    }

    #[test]
    fn cold_full_refresh_completion_resets_every_refreshed_class() {
        let started = tokio::time::Instant::now() - Duration::from_secs(90);
        let mut last_run = vec![Some(started); FeedClass::ALL.len()];
        let classes = FeedClass::ALL;
        let completed = classes
            .iter()
            .enumerate()
            .map(|(index, _)| index)
            .collect::<Vec<_>>();
        record_attempt_completion(&mut last_run, &completed);
        assert!(last_run.iter().all(|at| *at == last_run[0]));
        assert!(last_run[0].unwrap() > started);
    }

    #[test]
    fn source_busy_retry_honours_short_retry_after_with_bounded_jitter_and_tries() {
        let busy = |retry_after| {
            ManagerProjectionCommandError::Client(ManagerV2ClientError::RateLimited { retry_after })
        };
        let one = Some(Duration::from_secs(1));
        for random in [0, 1, 249, 250, u64::MAX] {
            let delay = source_busy_retry_delay(&busy(one), 1, random).unwrap();
            assert!(delay >= Duration::from_secs(1));
            assert!(delay < Duration::from_millis(1250));
        }
        assert!(source_busy_retry_delay(&busy(one), 2, 0).is_some());
        // The third refusal fails the cycle exactly as before.
        assert_eq!(source_busy_retry_delay(&busy(one), 3, 0), None);
        assert!(source_busy_retry_delay(&busy(Some(Duration::from_secs(2))), 1, 0).is_some());
        // A longer hint is a rate-window refusal; a missing hint is never guessed.
        assert_eq!(
            source_busy_retry_delay(&busy(Some(Duration::from_secs(3))), 1, 0),
            None
        );
        assert_eq!(
            source_busy_retry_delay(&busy(Some(Duration::from_secs(60))), 1, 0),
            None
        );
        assert_eq!(source_busy_retry_delay(&busy(None), 1, 0), None);
        // Other failures are not retried here.
        assert_eq!(
            source_busy_retry_delay(
                &ManagerProjectionCommandError::Client(ManagerV2ClientError::RequestFailed),
                1,
                0
            ),
            None
        );
        assert_eq!(
            source_busy_retry_delay(&ManagerProjectionCommandError::SourceAdmissionDenied, 1, 0),
            None
        );
    }

    #[test]
    fn source_permit_ttl_covers_scheduled_wait_queue_and_entire_request() {
        let limits = manager_v2_client::ManagerV2ClientLimits::default();
        let wait = Duration::from_secs(1);
        let bound = wait + limits.queue_timeout + limits.request_timeout;
        assert!(!valid_source_admission_timing(wait, bound));
        assert!(valid_source_admission_timing(
            wait,
            bound + Duration::from_nanos(1)
        ));
        assert!(valid_source_admission_timing(wait, Duration::from_secs(7)));
        assert!(!valid_source_admission_timing(
            wait,
            Duration::from_millis(500)
        ));
        assert!(!valid_source_admission_timing(
            Duration::from_secs(5),
            Duration::from_secs(7)
        ));
    }

    #[test]
    fn source_permit_timing_overflow_fails_closed() {
        assert!(!valid_source_admission_timing(Duration::MAX, Duration::MAX));
        assert!(!valid_source_admission_timing(
            Duration::ZERO,
            Duration::ZERO
        ));
    }

    #[tokio::test]
    async fn expired_acquisition_and_oversized_wait_never_start_request() {
        use std::cell::Cell;
        for (deadline, wait) in [
            (tokio::time::Instant::now(), Duration::ZERO),
            (
                tokio::time::Instant::now() - Duration::from_secs(1),
                Duration::ZERO,
            ),
            (
                tokio::time::Instant::now() + Duration::from_secs(1),
                Duration::from_secs(2),
            ),
        ] {
            let calls = Cell::new(0);
            let result = within_source_admission_lease(deadline, wait, async {
                calls.set(calls.get() + 1);
            })
            .await;
            assert_eq!(result, Err(SourceAdmissionLeaseExpired));
            assert_eq!(calls.get(), 0);
        }
    }

    #[tokio::test]
    async fn source_permit_timeout_drops_local_future_without_remote_completion_claim() {
        use std::cell::Cell;
        struct DropWitness<'a>(&'a Cell<bool>);
        impl Drop for DropWitness<'_> {
            fn drop(&mut self) {
                self.0.set(true);
            }
        }
        let polled = Cell::new(false);
        let dropped = Cell::new(false);
        let result = within_source_admission_lease(
            tokio::time::Instant::now() + Duration::from_secs(1),
            Duration::ZERO,
            async {
                let witness = DropWitness(&dropped);
                polled.set(true);
                std::future::pending::<()>().await;
                drop(witness);
            },
        )
        .await;
        assert_eq!(result, Err(SourceAdmissionLeaseExpired));
        assert!(polled.get());
        assert!(dropped.get());
    }

    #[tokio::test]
    async fn source_permit_preserves_request_failure_without_retry() {
        use std::cell::Cell;
        let calls = Cell::new(0);
        let result: Result<Result<(), &str>, SourceAdmissionLeaseExpired> =
            within_source_admission_lease(
                tokio::time::Instant::now() + Duration::from_secs(1),
                Duration::ZERO,
                async {
                    calls.set(calls.get() + 1);
                    Err("TEST_ONLY-request-failure")
                },
            )
            .await;
        assert_eq!(result, Ok(Err("TEST_ONLY-request-failure")));
        assert_eq!(calls.get(), 1);
    }

    fn at(second: u32) -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 9, 1, 0, 0, second)
            .single()
            .unwrap()
    }

    #[test]
    fn current_source_page_shape_accepts_partial_then_complete() {
        assert!(valid_page_shape(None, at(1), Completeness::Partial, true));
        assert!(valid_page_shape(
            Some(at(1)),
            at(2),
            Completeness::Partial,
            true
        ));
        assert!(valid_page_shape(
            Some(at(2)),
            at(3),
            Completeness::Complete,
            false
        ));
        assert!(valid_page_shape(None, at(1), Completeness::Complete, false));
    }

    #[test]
    fn paginated_feed_uses_oldest_page_observation_boundaries() {
        let mut boundary = None;
        accumulate_page_boundary(&mut boundary, at(1), at(5)).unwrap();
        assert_eq!(boundary, Some((at(1), at(5))));
        accumulate_page_boundary(&mut boundary, at(2), at(4)).unwrap();
        assert_eq!(boundary, Some((at(1), at(4))));
        // A local clock correction must never make the first page newer.
        accumulate_page_boundary(&mut boundary, at(3), at(3)).unwrap();
        assert_eq!(boundary, Some((at(1), at(3))));
        assert!(matches!(
            accumulate_page_boundary(&mut boundary, at(4), at(2)),
            Err(ManagerProjectionCommandError::CycleMetadataDrift(_))
        ));
        assert_eq!(boundary, Some((at(1), at(3))));
    }

    #[test]
    fn paginated_feed_oldest_boundary_is_checked_by_cycle_validation() {
        let profile = ManagerProjectionProfile::Paper;
        let digest = format!("sha256:{}", "a".repeat(64));
        let baseline = complete_cache(profile, &digest);
        let mut source = baseline.feeds[FEEDS[0].feed_id].as_ref().clone();
        // Defence in depth even if a caller ever bypasses the accumulator.
        (source.as_of, source.source_read_at) = (at(3), at(2));
        source.page_count = 2;
        let candidate = baseline
            .with_refreshed(profile, &digest, vec![source])
            .unwrap();
        assert!(candidate
            .complete_cycle(profile, &digest, Duration::from_millis(2_000))
            .unwrap()
            .build()
            .is_err());
    }

    #[test]
    fn paginated_feed_oldest_boundary_reaches_built_observations() {
        let profile = ManagerProjectionProfile::Paper;
        let digest = format!("sha256:{}", "a".repeat(64));
        let baseline = cache_with_facts(profile, &digest);
        let mut source = baseline.feeds[FEEDS[0].feed_id].as_ref().clone();
        let mut boundary = None;
        accumulate_page_boundary(&mut boundary, at(1), at(2)).unwrap();
        accumulate_page_boundary(&mut boundary, at(4), at(5)).unwrap();
        (source.as_of, source.source_read_at) = boundary.unwrap();
        source.page_count = 2;
        let built = baseline
            .with_refreshed(profile, &digest, vec![source])
            .unwrap()
            .complete_cycle(profile, &digest, Duration::from_millis(2_000))
            .unwrap()
            .build()
            .unwrap();
        let observation = built
            .snapshots
            .iter()
            .flat_map(|snapshot| &snapshot.observations)
            .find(|observation| observation.payload["source_feed"] == FEEDS[0].feed_id)
            .unwrap();
        assert_eq!(observation.as_of, Some(at(1)));
        assert_eq!(observation.source_read_at, at(2));
    }

    #[test]
    fn projection_rejects_every_non_fresh_owner_state() {
        assert!(require_fresh_source(Freshness::Fresh).is_ok());
        for freshness in [
            Freshness::Degraded,
            Freshness::Stale,
            Freshness::Unavailable,
            Freshness::Unknown,
        ] {
            assert!(matches!(
                require_fresh_source(freshness),
                Err(ManagerProjectionCommandError::SourceNotFresh)
            ));
        }
    }

    #[test]
    fn pagination_rejects_stale_intermediate_and_terminal_pages() {
        use manager_v2_contract::decode_success_for_profile;
        use serde_json::json;

        let digest = format!("sha256:{}", "a".repeat(64));
        let wire = |freshness: &str, completeness: &str| {
            serde_json::to_vec(&json!({
                "contract_version": RUNTIME_CONTRACT_REVISION,
                "authority": "EXECUTION_CELL",
                "profile_id": "PAPER_BINANCE_USDM",
                "catalogue_sha256": digest,
                "availability": "AVAILABLE",
                "freshness": freshness,
                "completeness": completeness,
                "trace_id": "TEST_ONLY-page-quality",
                "as_of": "2026-09-01T00:00:00Z",
                "data": {
                    "catalogue_revision": digest,
                    "relation_count": 1,
                    "relations": [{
                        "id": {"schema":"public", "relation":"orders"},
                        "kind":"TABLE",
                        "safe_columns":[{"name":"id", "ordinal":1, "data_type":"text", "nullable":false}],
                        "secret_cell_excluded_column_count":0,
                        "key":{"status":"PRIMARY_KEY", "name":null, "columns":["id"]},
                        "profile_classification":"FIXED_PROFILE_CONTEXT",
                        "profile_columns":[],
                        "query_status":"QUALIFIED_TS_OC_03D1"
                    }]
                }
            }))
            .unwrap()
        };
        let decode = |freshness, completeness| {
            let payload = decode_success_for_profile(
                &ManagerV2Request::catalogue(),
                &wire(freshness, completeness),
                "PAPER_BINANCE_USDM",
            )
            .unwrap();
            let ManagerPayload::Catalogue(envelope) = payload else {
                panic!("expected catalogue");
            };
            envelope
        };
        let fresh_partial = decode("FRESH", "PARTIAL");
        let stale_partial = decode("STALE", "PARTIAL");
        let stale_final = decode("STALE", "COMPLETE");
        let fresh_final = decode("FRESH", "COMPLETE");
        let catalogue = fresh_partial.data();
        let profile = ManagerProjectionProfile::Paper;
        assert!(require_complete_source(fresh_final.meta()).is_ok());
        assert!(matches!(
            require_complete_source(fresh_partial.meta()),
            Err(ManagerProjectionCommandError::CycleMetadataDrift(_))
        ));
        assert!(matches!(
            require_complete_source(stale_final.meta()),
            Err(ManagerProjectionCommandError::SourceNotFresh)
        ));
        assert!(validate_page_meta(None, fresh_partial.meta(), true, profile, catalogue).is_ok());
        for (page, has_next) in [(&stale_partial, true), (&stale_final, false)] {
            assert!(matches!(
                validate_page_meta(
                    Some(fresh_partial.meta()),
                    page.meta(),
                    has_next,
                    profile,
                    catalogue
                ),
                Err(ManagerProjectionCommandError::SourceNotFresh)
            ));
        }
        assert!(validate_page_meta(
            Some(fresh_partial.meta()),
            fresh_final.meta(),
            false,
            profile,
            catalogue
        )
        .is_ok());
    }

    #[test]
    fn current_source_page_shape_rejects_drift_and_false_completion() {
        assert!(!valid_page_shape(
            Some(at(2)),
            at(1),
            Completeness::Partial,
            true
        ));
        assert!(!valid_page_shape(None, at(1), Completeness::Complete, true));
        assert!(!valid_page_shape(None, at(1), Completeness::Partial, false));
        assert!(!valid_page_shape(None, at(1), Completeness::Unknown, false));
    }

    #[test]
    fn lease_ttl_scales_with_bounded_snapshot_work() {
        assert_eq!(manager_projection_lease_ttl(0), Duration::from_secs(60));
        assert_eq!(manager_projection_lease_ttl(2_000), Duration::from_secs(60));
        assert_eq!(
            manager_projection_lease_ttl(8_797),
            Duration::from_secs(180)
        );
        assert_eq!(
            manager_projection_lease_ttl(80_000),
            Duration::from_secs(900)
        );
    }

    fn empty_feed_snapshot(
        feed: ManagerProjectionFeed,
        profile: ManagerProjectionProfile,
        catalogue_digest: &str,
        source_read_at: DateTime<Utc>,
        poll_interval_ms: i64,
    ) -> ManagerFeedSnapshot {
        ManagerFeedSnapshot {
            feed,
            profile,
            catalogue_digest: catalogue_digest.to_owned(),
            as_of: at(1),
            source_read_at,
            poll_interval_ms,
            completeness: Completeness::Complete,
            page_count: 1,
            facts: Arc::new(Vec::new()),
            source_snapshot: None,
        }
    }

    fn complete_cache(
        profile: ManagerProjectionProfile,
        catalogue_digest: &str,
    ) -> ManagerProjectionFeedCache {
        ManagerProjectionFeedCache {
            feeds: FEEDS
                .iter()
                .map(|feed| {
                    (
                        feed.feed_id,
                        Arc::new(empty_feed_snapshot(
                            *feed,
                            profile,
                            catalogue_digest,
                            at(2),
                            2_000,
                        )),
                    )
                })
                .collect(),
        }
    }

    fn cache_with_facts(
        profile: ManagerProjectionProfile,
        catalogue_digest: &str,
    ) -> ManagerProjectionFeedCache {
        let feeds = FEEDS
            .iter()
            .map(|feed| {
                let mut snapshot =
                    empty_feed_snapshot(*feed, profile, catalogue_digest, at(2), 2_000);
                let relation = match feed.source {
                    ManagerProjectionSource::Relation(relation) => relation,
                    ManagerProjectionSource::Named(_) => "public.test_only",
                };
                Arc::make_mut(&mut snapshot.facts).push(
                    ManagerProjectionFact::new(
                        relation,
                        feed.feed_id.as_bytes(),
                        serde_json::json!({"TEST_ONLY": "source_fact_json", "amount": "1.23000000"}),
                    )
                    .unwrap(),
                );
                snapshot
            })
            .collect();
        ManagerProjectionFeedCache::default()
            .with_refreshed(profile, catalogue_digest, feeds)
            .unwrap()
    }

    fn transactional_refresh(cache: &ManagerProjectionFeedCache) -> Vec<ManagerFeedSnapshot> {
        FEEDS
            .iter()
            .filter(|feed| feed.class == FeedClass::Transactional)
            .map(|feed| {
                let mut snapshot = cache.feeds[feed.feed_id].as_ref().clone();
                snapshot.source_read_at = at(20);
                snapshot
            })
            .collect()
    }

    #[test]
    fn fact_json_budget_preflight_and_retained_bounds_are_inclusive() {
        let limits = ManagerMaterializationLimits::new(1, 8, 8).unwrap();
        let exact = ManagerFactJsonBudget::new(limits, 8, 3).unwrap();
        assert_eq!(exact.retained_baseline, 8);
        assert_eq!(exact.shared_siblings, 3);
        assert_eq!(exact.refreshed, 0);
        assert!(matches!(
            ManagerFactJsonBudget::new(limits, 9, 0),
            Err(ManagerMaterializationError::RetainedJsonLimitExceeded)
        ));

        let limits = ManagerMaterializationLimits::new(1, 8, 16).unwrap();
        let mut budget = ManagerFactJsonBudget::new(limits, 0, 0).unwrap();
        assert_eq!(budget.admit_fact(8), Ok(()));
        assert_eq!(budget.refreshed, 8);
        assert_eq!(
            budget.admit_fact(1),
            Err(ManagerMaterializationError::RetainedJsonLimitExceeded)
        );
        assert_eq!(budget.refreshed, 8);
    }

    #[test]
    fn fact_json_budget_working_refusal_does_not_advance_ledger() {
        let limits = ManagerMaterializationLimits::new(1, 8, 10).unwrap();
        let mut budget = ManagerFactJsonBudget::new(limits, 6, 2).unwrap();
        assert_eq!(budget.admit_fact(4), Ok(()));
        assert_eq!(budget.refreshed, 4);
        assert_eq!(
            budget.admit_fact(1),
            Err(ManagerMaterializationError::WorkingJsonLimitExceeded)
        );
        assert_eq!(budget.refreshed, 4);
        assert_eq!(budget.retained_baseline, 6);
        assert_eq!(budget.shared_siblings, 2);
        assert_eq!(budget.admit_fact(0), Ok(()));
    }

    #[test]
    fn fact_json_budget_rejects_each_checked_sum_overflow() {
        let limits = ManagerMaterializationLimits::new(1, usize::MAX, usize::MAX).unwrap();
        let mut refreshed = ManagerFactJsonBudget::new(limits, 0, 0).unwrap();
        assert_eq!(refreshed.admit_fact(usize::MAX), Ok(()));
        assert_eq!(
            refreshed.admit_fact(1),
            Err(ManagerMaterializationError::ByteCountOverflow)
        );
        assert_eq!(refreshed.refreshed, usize::MAX);

        for shared_siblings in [0, usize::MAX] {
            let mut baseline =
                ManagerFactJsonBudget::new(limits, usize::MAX, shared_siblings).unwrap();
            assert_eq!(
                baseline.admit_fact(1),
                Err(ManagerMaterializationError::ByteCountOverflow)
            );
            assert_eq!(baseline.refreshed, 0);
            assert_eq!(
                baseline.check_owned_cycle_copy(1),
                Err(ManagerMaterializationError::ByteCountOverflow)
            );
        }
    }

    #[test]
    fn cache_budget_counts_shared_arcs_once_and_owned_cycle_separately() {
        let profile = ManagerProjectionProfile::Paper;
        let digest = format!("sha256:{}", "a".repeat(64));
        let baseline = cache_with_facts(profile, &digest);
        let baseline_bytes = baseline.fact_json_bytes().unwrap();
        let refreshed = transactional_refresh(&baseline);
        let refreshed_bytes: usize = refreshed
            .iter()
            .map(|snapshot| snapshot.fact_json_bytes().unwrap())
            .sum();
        let working = baseline_bytes * 2 + refreshed_bytes;
        let limits =
            ManagerMaterializationLimits::new(baseline_bytes, baseline_bytes, working).unwrap();
        let mut budget = baseline
            .materialization_budget(profile, &digest, &[FeedClass::Transactional], limits)
            .unwrap();
        assert_eq!(budget.retained_baseline, baseline_bytes);
        assert_eq!(budget.shared_siblings, baseline_bytes - refreshed_bytes);
        for snapshot in &refreshed {
            for fact in snapshot.facts.iter() {
                budget
                    .admit_fact(fact.logical_json_bytes().unwrap())
                    .unwrap();
            }
        }
        let candidate = baseline
            .with_refreshed(profile, &digest, refreshed)
            .unwrap();
        let unique = baseline
            .feeds
            .values()
            .chain(candidate.feeds.values())
            .map(|snapshot| (Arc::as_ptr(snapshot), snapshot.fact_json_bytes().unwrap()))
            .collect::<BTreeMap<_, _>>();
        let refreshed_count = FEEDS
            .iter()
            .filter(|feed| feed.class == FeedClass::Transactional)
            .count();
        assert_eq!(unique.len(), FEEDS.len() + refreshed_count);
        assert_eq!(
            unique.values().sum::<usize>(),
            baseline_bytes + refreshed_bytes
        );
        let candidate_bytes = candidate.fact_json_bytes().unwrap();
        assert_eq!(candidate_bytes, baseline_bytes);
        assert_eq!(budget.check_owned_cycle_copy(candidate_bytes), Ok(()));
        for feed in FEEDS {
            assert_eq!(
                Arc::ptr_eq(
                    &baseline.feeds[feed.feed_id],
                    &candidate.feeds[feed.feed_id]
                ),
                feed.class != FeedClass::Transactional,
            );
        }
    }

    #[test]
    fn owned_cycle_budget_refusal_preserves_shared_baseline() {
        for profile in [
            ManagerProjectionProfile::Paper,
            ManagerProjectionProfile::Sandbox,
            ManagerProjectionProfile::Live,
        ] {
            let digest = format!("sha256:{}", "a".repeat(64));
            let baseline = cache_with_facts(profile, &digest);
            let original = baseline.clone();
            let baseline_bytes = baseline.fact_json_bytes().unwrap();
            let refreshed = transactional_refresh(&baseline);
            let refreshed_bytes: usize = refreshed
                .iter()
                .map(|snapshot| snapshot.fact_json_bytes().unwrap())
                .sum();
            let exact_working = baseline_bytes * 2 + refreshed_bytes;
            let limits = ManagerMaterializationLimits::new(
                baseline_bytes,
                baseline_bytes,
                exact_working - 1,
            )
            .unwrap();
            let mut budget = baseline
                .materialization_budget(profile, &digest, &[FeedClass::Transactional], limits)
                .unwrap();
            for snapshot in &refreshed {
                for fact in snapshot.facts.iter() {
                    budget
                        .admit_fact(fact.logical_json_bytes().unwrap())
                        .unwrap();
                }
            }
            let candidate = baseline
                .with_refreshed(profile, &digest, refreshed)
                .unwrap();
            assert_eq!(
                budget.check_owned_cycle_copy(candidate.fact_json_bytes().unwrap()),
                Err(ManagerMaterializationError::WorkingJsonLimitExceeded)
            );
            // The caller has not requested the owned cycle after the refusal;
            // candidate disposal cannot mutate/install the original baseline.
            drop(candidate);
            assert_eq!(baseline.fact_json_bytes().unwrap(), baseline_bytes);
            for feed in FEEDS {
                assert!(Arc::ptr_eq(
                    &baseline.feeds[feed.feed_id],
                    &original.feeds[feed.feed_id],
                ));
                assert_eq!(Arc::strong_count(&baseline.feeds[feed.feed_id]), 2);
                assert_eq!(baseline.feeds[feed.feed_id].source_read_at, at(2));
            }
        }
    }

    #[test]
    fn cache_budget_keeps_old_baseline_during_metadata_drift_and_full_refresh() {
        for profile in [
            ManagerProjectionProfile::Paper,
            ManagerProjectionProfile::Sandbox,
            ManagerProjectionProfile::Live,
        ] {
            let digest = format!("sha256:{}", "a".repeat(64));
            let changed_digest = format!("sha256:{}", "b".repeat(64));
            let baseline = cache_with_facts(profile, &digest);
            let bytes = baseline.fact_json_bytes().unwrap();
            let limits = ManagerMaterializationLimits::new(bytes, bytes, bytes * 3).unwrap();
            let changed_profile = if profile == ManagerProjectionProfile::Paper {
                ManagerProjectionProfile::Live
            } else {
                ManagerProjectionProfile::Paper
            };
            let partial = [FeedClass::Transactional];
            for (requested_profile, requested_digest, classes) in [
                (profile, changed_digest.as_str(), &partial[..]),
                (changed_profile, digest.as_str(), &partial[..]),
                (profile, digest.as_str(), &FeedClass::ALL[..]),
            ] {
                let budget = baseline
                    .materialization_budget(requested_profile, requested_digest, classes, limits)
                    .unwrap();
                assert_eq!(budget.retained_baseline, bytes);
                assert_eq!(budget.shared_siblings, 0);
                assert_eq!(budget.refreshed, 0);
            }
            let too_small = ManagerMaterializationLimits::new(1, bytes - 1, bytes * 3).unwrap();
            assert!(matches!(
                baseline.materialization_budget(
                    profile,
                    &changed_digest,
                    &FeedClass::ALL,
                    too_small
                ),
                Err(ManagerMaterializationError::RetainedJsonLimitExceeded)
            ));
            assert!(baseline.matches_catalogue(profile, &digest));
        }
    }

    #[test]
    fn empty_profile_cache_budget_preserves_complete_empty_cycles() {
        let limits = ManagerMaterializationLimits::new(1, 1, 1).unwrap();
        for profile in [
            ManagerProjectionProfile::Paper,
            ManagerProjectionProfile::Sandbox,
            ManagerProjectionProfile::Live,
        ] {
            let digest = format!("sha256:{}", "a".repeat(64));
            let baseline = complete_cache(profile, &digest);
            let budget = baseline
                .materialization_budget(profile, &digest, &FeedClass::ALL, limits)
                .unwrap();
            assert_eq!(baseline.fact_json_bytes(), Ok(0));
            assert_eq!(budget.retained_baseline, 0);
            assert_eq!(budget.shared_siblings, 0);
            assert_eq!(budget.refreshed, 0);
            assert_eq!(budget.check_owned_cycle_copy(0), Ok(()));
            let cycle = baseline
                .complete_cycle(profile, &digest, Duration::from_millis(1_000))
                .unwrap()
                .build()
                .unwrap();
            assert_eq!(cycle.feed_count, FEEDS.len());
            assert_eq!(cycle.record_count, 0);
            assert_eq!(cycle.snapshots.len(), 8);
            assert!(cycle.snapshots.iter().all(|snapshot| {
                snapshot.completeness == projection_core::SnapshotCompleteness::Complete
                    && snapshot.expected_count == 0
                    && snapshot.observations.is_empty()
            }));
        }
    }

    #[test]
    fn equal_class_intervals_collapse_to_the_legacy_single_cycle() {
        let intervals = ManagerProjectionClassIntervals {
            transactional: Duration::from_millis(2_000),
            account_state: Duration::from_millis(2_000),
            metadata: Duration::from_millis(2_000),
        };
        let groups = intervals.groups();
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].0, Duration::from_millis(2_000));
        assert_eq!(groups[0].1, FeedClass::ALL);
        assert_eq!(intervals.fastest(), Duration::from_millis(2_000));
    }

    #[test]
    fn distinct_class_intervals_only_make_due_groups_eligible() {
        let intervals = ManagerProjectionClassIntervals {
            transactional: Duration::from_millis(1_000),
            account_state: Duration::from_millis(10_000),
            metadata: Duration::from_millis(60_000),
        };
        let groups = intervals.groups();
        assert_eq!(groups.len(), 3);
        assert_eq!(
            due_groups(
                &groups,
                &[
                    Duration::from_millis(10_000),
                    Duration::from_millis(10_000),
                    Duration::from_millis(10_000),
                ],
            ),
            vec![0, 1]
        );
    }

    #[test]
    fn never_run_groups_are_due_for_the_complete_cold_baseline() {
        let intervals = ManagerProjectionClassIntervals {
            transactional: Duration::from_millis(1_000),
            account_state: Duration::from_millis(5_000),
            metadata: Duration::from_millis(30_000),
        };
        let groups = intervals.groups();

        assert_eq!(
            due_groups(&groups, &vec![Duration::MAX; groups.len()]),
            vec![0, 1, 2]
        );
    }

    #[test]
    fn cache_requires_a_full_baseline_and_preserves_sibling_feeds() {
        let profile = ManagerProjectionProfile::Paper;
        let digest = format!("sha256:{}", "a".repeat(64));
        let empty = ManagerProjectionFeedCache::default();
        assert!(matches!(
            empty.complete_cycle(profile, &digest, Duration::from_millis(1_000)),
            Err(ManagerProjectionCommandError::ProjectionCacheIncomplete)
        ));

        let baseline = complete_cache(profile, &digest);
        let changed = empty_feed_snapshot(FEEDS[0], profile, &digest, at(20), 1_000);
        let next = baseline
            .with_refreshed(profile, &digest, vec![changed])
            .expect("valid partial refresh preserves complete cache");
        assert!(!Arc::ptr_eq(
            &baseline.feeds[FEEDS[0].feed_id],
            &next.feeds[FEEDS[0].feed_id],
        ));
        assert_eq!(baseline.feeds[FEEDS[0].feed_id].source_read_at, at(2));
        for feed in &FEEDS[1..] {
            assert!(Arc::ptr_eq(
                &baseline.feeds[feed.feed_id],
                &next.feeds[feed.feed_id],
            ));
        }
        let cycle = next
            .complete_cycle(profile, &digest, Duration::from_millis(1_000))
            .expect("still a complete candidate cycle");

        assert_eq!(cycle.feeds.len(), FEEDS.len());
        assert_eq!(cycle.feeds[0].source_read_at, at(20));
        assert_eq!(cycle.feeds[1].source_read_at, at(2));
        assert!(next.matches_catalogue(profile, &digest));
        assert!(!next.matches_catalogue(profile, &format!("sha256:{}", "b".repeat(64))));
    }

    #[test]
    fn cache_clones_share_immutable_feed_snapshots() {
        let digest = format!("sha256:{}", "a".repeat(64));
        let baseline = complete_cache(ManagerProjectionProfile::Paper, &digest);
        let cloned = baseline.clone();

        for feed in FEEDS {
            let original = &baseline.feeds[feed.feed_id];
            assert!(Arc::ptr_eq(original, &cloned.feeds[feed.feed_id]));
            assert_eq!(Arc::strong_count(original), 2);
        }
        drop(cloned);
        assert!(baseline
            .feeds
            .values()
            .all(|snapshot| Arc::strong_count(snapshot) == 1));
    }

    #[test]
    fn rejected_refresh_preserves_shared_baseline_snapshots() {
        let profile = ManagerProjectionProfile::Paper;
        let digest = format!("sha256:{}", "a".repeat(64));
        let baseline = complete_cache(profile, &digest);
        let original = baseline.clone();
        let changed = empty_feed_snapshot(FEEDS[0], profile, &digest, at(20), 1_000);
        let valid = empty_feed_snapshot(FEEDS[1], profile, &digest, at(20), 1_000);
        let mut wrong_profile = valid.clone();
        wrong_profile.profile = ManagerProjectionProfile::Live;
        let mut wrong_catalogue = valid.clone();
        wrong_catalogue.catalogue_digest = format!("sha256:{}", "b".repeat(64));
        let mut unknown_feed = valid;
        unknown_feed.feed.feed_id = "TEST_ONLY_unknown_feed";

        for invalid in [wrong_profile, wrong_catalogue, unknown_feed] {
            assert!(matches!(
                baseline.with_refreshed(profile, &digest, vec![changed.clone(), invalid]),
                Err(ManagerProjectionCommandError::CycleMetadataDrift(_))
            ));
            for feed in FEEDS {
                assert!(Arc::ptr_eq(
                    &baseline.feeds[feed.feed_id],
                    &original.feeds[feed.feed_id],
                ));
                assert_eq!(baseline.feeds[feed.feed_id].source_read_at, at(2));
                assert_eq!(Arc::strong_count(&baseline.feeds[feed.feed_id]), 2);
            }
        }
        assert!(baseline.matches_catalogue(profile, &digest));
    }

    #[test]
    fn shared_cache_cycle_preserves_legacy_owned_business_digest() {
        for profile in [
            ManagerProjectionProfile::Paper,
            ManagerProjectionProfile::Sandbox,
            ManagerProjectionProfile::Live,
        ] {
            let digest = format!("sha256:{}", "a".repeat(64));
            let mut owned_feeds = FEEDS
                .iter()
                .map(|feed| empty_feed_snapshot(*feed, profile, &digest, at(2), 2_000))
                .collect::<Vec<_>>();
            let fact = |status: &str| {
                ManagerProjectionFact::new(
                    "public.orders",
                    b"TEST_ONLY_cache_order",
                    serde_json::json!({
                        "quantity": {"kind": "DECIMAL", "value": "1.23000000"},
                        "status": {"kind": "TEXT", "value": status},
                    }),
                )
                .unwrap()
            };
            owned_feeds[0].facts = Arc::new(vec![fact("OPEN")]);
            let baseline = ManagerProjectionFeedCache::default()
                .with_refreshed(profile, &digest, owned_feeds.clone())
                .unwrap();
            let old = baseline
                .complete_cycle(profile, &digest, Duration::from_millis(1_000))
                .unwrap()
                .build()
                .unwrap();
            owned_feeds[0].facts = Arc::new(vec![fact("FILLED")]);
            owned_feeds[0].source_read_at = at(20);
            owned_feeds[0].poll_interval_ms = 1_000;
            let next = baseline
                .with_refreshed(profile, &digest, vec![owned_feeds[0].clone()])
                .unwrap();
            let expected = ManagerProjectionCycle {
                profile,
                catalogue_digest: digest.clone(),
                poll_interval_ms: 1_000,
                feeds: owned_feeds,
            }
            .build()
            .unwrap();
            let actual = next
                .complete_cycle(profile, &digest, Duration::from_millis(1_000))
                .unwrap()
                .build()
                .unwrap();

            assert_eq!(actual.state_input_digest, expected.state_input_digest);
            assert_ne!(actual.state_input_digest, old.state_input_digest);
            assert_eq!(actual.cycle_id, expected.cycle_id);
            assert_eq!(actual.feed_count, FEEDS.len());
            assert_eq!(actual.record_count, 1);
            let observation = actual
                .snapshots
                .iter()
                .flat_map(|snapshot| &snapshot.observations)
                .next()
                .unwrap();
            assert_eq!(
                observation.payload["fields"]["quantity"]["value"],
                "1.23000000"
            );
            assert_eq!(observation.payload["fields"]["status"]["value"], "FILLED");
            assert_eq!(actual.source_read_at, expected.source_read_at);
            assert_eq!(
                actual.snapshot_poll_intervals,
                expected.snapshot_poll_intervals
            );
            assert_eq!(
                actual.snapshot_source_read_ats,
                expected.snapshot_source_read_ats
            );
            assert_eq!(actual.feed_source_read_ats, expected.feed_source_read_ats);
            assert_eq!(actual.snapshots.len(), expected.snapshots.len());
            for (actual, expected) in actual.snapshots.iter().zip(&expected.snapshots) {
                assert_eq!(actual.snapshot_id, expected.snapshot_id);
                assert_eq!(actual.entity_kind, expected.entity_kind);
                assert_eq!(actual.completeness, expected.completeness);
                assert_eq!(actual.expected_count, expected.expected_count);
                assert_eq!(actual.observations, expected.observations);
            }
        }
    }

    /// A built cycle with `rows` wide records spread like the live OKX epoch (events, orders, fills, rest).
    fn wide_built_cycle(rows: usize) -> BuiltProjectionCycle {
        use manager_projection::{ManagerProjectionCycle, ManagerProjectionSource};
        let digest = format!("sha256:{}", "a".repeat(64));
        let profile = ManagerProjectionProfile::PaperOkx;
        let feeds = FEEDS
            .iter()
            .map(|feed| {
                let relation = match feed.source {
                    ManagerProjectionSource::Relation(relation) => relation,
                    ManagerProjectionSource::Named(_) => "public.test_only",
                };
                let count = match feed.feed_id {
                    "relation.domain_events" => rows * 7193 / 12958,
                    "manager.order" => rows * 3039 / 12958,
                    "manager.fill" => rows * 2576 / 12958,
                    _ => 3,
                };
                let facts = (0..count.max(1))
                    .map(|n| {
                        let mut fields = serde_json::Map::new();
                        for c in 0..29 {
                            fields.insert(
                                format!("col_{c:02}"),
                                serde_json::json!({"kind": "TEXT", "value": format!("{}-{n}-{c}-{}", feed.feed_id, "x".repeat(36))}),
                            );
                        }
                        ManagerProjectionFact::new(
                            relation,
                            format!("{}-{n}", feed.feed_id).as_bytes(),
                            serde_json::Value::Object(fields),
                        )
                        .unwrap()
                    })
                    .collect::<Vec<_>>();
                let mut snapshot = empty_feed_snapshot(*feed, profile, &digest, at(2), 2_000);
                snapshot.facts = Arc::new(facts);
                snapshot
            })
            .collect();
        ManagerProjectionCycle {
            profile,
            catalogue_digest: digest,
            poll_interval_ms: 2_000,
            feeds,
        }
        .build()
        .unwrap()
    }

    #[test]
    fn snapshot_commit_inputs_equal_the_cloned_inputs_and_release_each_kind_after_its_commit() {
        let mut cycle = wide_built_cycle(400);
        // legacy inputs: the former loop over `&cycle.snapshots` with `snapshot.clone()`
        let legacy: Vec<String> = cycle
            .snapshots
            .iter()
            .map(|snapshot| {
                let input = ManagerSnapshotCommitInput {
                    cycle_id: cycle.cycle_id.clone(),
                    profile_id: cycle.profile.profile_id().to_owned(),
                    catalogue_digest: cycle.catalogue_digest.clone(),
                    source_input_digest: manager_snapshot_semantic_digest(&snapshot.observations)
                        .unwrap(),
                    source_read_at: cycle.snapshot_source_read_ats[&snapshot.entity_kind],
                    poll_interval_ms: cycle.snapshot_poll_intervals[&snapshot.entity_kind],
                    snapshot: snapshot.clone(),
                };
                format!("{input:?}")
            })
            .collect();
        let total = legacy.len();
        assert_eq!(total, 8);
        let (cycle_id, record_count, state_digest) = (
            cycle.cycle_id.clone(),
            cycle.record_count,
            cycle.state_input_digest.clone(),
        );
        let mut inputs = SnapshotCommitInputs::drain(&mut cycle);
        // the cycle keeps its identity and metadata but no longer holds any snapshot
        assert!(cycle.snapshots.is_empty());
        assert_eq!(
            (
                &cycle.cycle_id,
                cycle.record_count,
                &cycle.state_input_digest
            ),
            (&cycle_id, record_count, &state_digest)
        );
        let mut produced = Vec::new();
        while let Some(input) = inputs.next() {
            produced.push(format!("{:?}", input.unwrap()));
            // each kind is released as it is consumed: one fewer kept after every input
            assert_eq!(inputs.remaining(), total - produced.len());
        }
        assert_eq!(produced, legacy);
    }

    #[test]
    fn streamed_snapshot_semantic_digest_equals_the_legacy_canonical_digest() {
        let cycle = wide_built_cycle(600);
        assert!(!cycle.snapshots.is_empty());
        for snapshot in &cycle.snapshots {
            let legacy = projection_core::canonical_digest(
                &snapshot
                    .observations
                    .iter()
                    .map(|observation| {
                        serde_json::json!({
                            "entity": &observation.entity,
                            "operation": observation.operation,
                            "source_authority": observation.source_authority,
                            "source_completeness": observation.source_completeness,
                            "poll_interval_ms": observation.poll_interval_ms,
                            "adapter_version": &observation.adapter_version,
                            "capability_snapshot_id": &observation.capability_snapshot_id,
                            "payload": &observation.payload,
                        })
                    })
                    .collect::<Vec<_>>(),
            )
            .unwrap();
            assert_eq!(
                manager_snapshot_semantic_digest(&snapshot.observations).unwrap(),
                legacy
            );
        }
        assert_eq!(
            manager_snapshot_semantic_digest(&[]).unwrap(),
            projection_core::canonical_digest(&Vec::<serde_json::Value>::new()).unwrap()
        );
    }

    /// Residency probe: `COMMIT_PROBE_ROWS=12958 COMMIT_PROBE_MODE=clone|move cargo test -p edge-service
    /// commit_residency_probe -- --ignored --nocapture`. Models the commit loop of one cycle: the store step
    /// is modelled as serialising every observation payload (what binding it as jsonb costs), the store's
    /// own internal copies are NOT included (they need Postgres).
    #[test]
    #[ignore = "measurement only"]
    fn commit_residency_probe() {
        fn status_kib(key: &str) -> u64 {
            std::fs::read_to_string("/proc/self/status")
                .unwrap()
                .lines()
                .find_map(|l| l.strip_prefix(key))
                .and_then(|v| v.trim().trim_end_matches("kB").trim().parse().ok())
                .unwrap()
        }
        let rows: usize = std::env::var("COMMIT_PROBE_ROWS").unwrap().parse().unwrap();
        let mode = std::env::var("COMMIT_PROBE_MODE").unwrap();
        let report = |phase: &str| {
            println!(
                "PHASE {phase:<36} VmRSS={:>8}KiB VmHWM={:>8}KiB",
                status_kib("VmRSS:"),
                status_kib("VmHWM:")
            );
        };
        let model_store = |input: &ManagerSnapshotCommitInput| -> usize {
            input
                .snapshot
                .observations
                .iter()
                .map(|o| serde_json::to_vec(&o.payload).unwrap().len())
                .sum()
        };
        report("0 start");
        let mut cycle = wide_built_cycle(rows);
        report("1 cycle built (all kinds resident)");
        let mut bytes = 0;
        if mode == "clone" {
            for (n, snapshot) in cycle.snapshots.iter().enumerate() {
                let input = ManagerSnapshotCommitInput {
                    cycle_id: cycle.cycle_id.clone(),
                    profile_id: cycle.profile.profile_id().to_owned(),
                    catalogue_digest: cycle.catalogue_digest.clone(),
                    source_input_digest: manager_snapshot_semantic_digest(&snapshot.observations)
                        .unwrap(),
                    source_read_at: cycle.snapshot_source_read_ats[&snapshot.entity_kind],
                    poll_interval_ms: cycle.snapshot_poll_intervals[&snapshot.entity_kind],
                    snapshot: snapshot.clone(),
                };
                bytes += model_store(&input);
                if n == 0 {
                    report("2 first kind committed (clone)");
                }
            }
        } else {
            let mut inputs = SnapshotCommitInputs::drain(&mut cycle);
            let mut n = 0;
            #[allow(clippy::while_let_on_iterator)]
            while let Some(input) = inputs.next() {
                let input = input.unwrap();
                bytes += model_store(&input);
                n += 1;
                if n == 1 {
                    report("2 first kind committed (move)");
                }
            }
        }
        report("3 all kinds committed");
        println!("PROBE rows={rows} mode={mode} modelled_bytes={bytes}");
        drop(cycle);
        report("4 cycle dropped");
    }
}
