use std::{
    collections::{BTreeMap, BTreeSet},
    time::Duration,
};

use chrono::{DateTime, TimeDelta, Utc};
use execution_contracts::{CanonicalId, SourceAuthority, SourceCompleteness, SourceCursor};
use futures_util::TryStreamExt as _;
use manager_projection::FEEDS;
use projection_core::{
    canonical_digest, canonical_digest_of_values, semantic_state_digest, ProjectionEntityKey,
    ProjectionEntityKind, ProjectionObservation, ProjectionOperation, ProjectionScope,
    ProjectionSnapshot, SnapshotCompleteness, SourceSequenceSemantics,
};
use serde::{Deserialize, Serialize};
use sqlx::{Postgres, Row, Transaction};
use uuid::Uuid;

use super::{
    i64_from_u64, ActivatedEpoch, EpochWriteAuthority, ManagerSourceAttempt, PgProjectionStore,
    StoreApplyOutcome, StoreError,
};

pub const MANAGER_PROJECTION_SOURCE_SCOPE: &str = "MANAGER_V2";
const MINIMUM_LEASE_TTL: Duration = Duration::from_secs(5);
const MAXIMUM_LEASE_TTL: Duration = Duration::from_secs(900);
const MAXIMUM_MANAGER_RECORDS: usize = 80_000;
const OCCURRENCE_PREFIX: &str = "n24v6:";
const REQUIRED_SNAPSHOT_KINDS: [&str; 8] = [
    "ACCOUNT",
    "EVENT",
    "FILL",
    "ORDER",
    "PERFORMANCE",
    "POSITION",
    "RECONCILIATION",
    "RUNTIME",
];

/// Computes the content identity of one Manager snapshot without transport
/// receipt timestamps, cursors or ingestion identifiers. Those fields prove
/// observation freshness, but they must not turn an unchanged full snapshot
/// into thousands of false business deltas.
///
/// # Errors
///
/// Returns a projection serialization error for a non-canonical payload.
pub fn manager_snapshot_semantic_digest(
    observations: &[ProjectionObservation],
) -> Result<String, StoreError> {
    // Streamed element by element: byte-identical to `canonical_digest` of the collected array, without the
    // full copy of the kind's observations that `collect` plus `to_value` and `canonicalize` made.
    Ok(canonical_digest_of_values(
        observations.iter().map(manager_observation_semantic_value),
    ))
}

/// Computes the idempotency identity for one Manager snapshot fact. Transport
/// receipt timestamps and retrieval cursors are intentionally absent; poll
/// liveness is persisted in the bounded epoch heartbeat instead.
fn manager_observation_semantic_digest(
    observation: &ProjectionObservation,
) -> Result<String, StoreError> {
    canonical_digest(&manager_observation_semantic_value(observation)).map_err(StoreError::from)
}

fn manager_observation_semantic_value(observation: &ProjectionObservation) -> serde_json::Value {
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
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ManagerProjectionLeaseProof {
    pub lease_id: Uuid,
    pub fencing_token: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManagerProjectionLeaseGrant {
    pub scope: ProjectionScope,
    pub epoch_id: Uuid,
    pub lease_id: Uuid,
    pub fencing_token: u64,
    pub expires_at: DateTime<Utc>,
}

impl ManagerProjectionLeaseGrant {
    #[must_use]
    pub const fn proof(&self) -> ManagerProjectionLeaseProof {
        ManagerProjectionLeaseProof {
            lease_id: self.lease_id,
            fencing_token: self.fencing_token,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ManagerProjectionLeaseAcquireOutcome {
    Acquired(ManagerProjectionLeaseGrant),
    AlreadyHeld(ManagerProjectionLeaseGrant),
}

#[derive(Debug, Clone)]
pub struct ManagerSnapshotCommitInput {
    pub cycle_id: CanonicalId,
    pub profile_id: String,
    pub catalogue_digest: String,
    pub source_input_digest: String,
    pub source_read_at: DateTime<Utc>,
    pub poll_interval_ms: i64,
    pub snapshot: ProjectionSnapshot,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManagerSnapshotCommitReceipt {
    pub snapshot_id: CanonicalId,
    pub entity_kind: ProjectionEntityKind,
    pub applied_count: usize,
    pub removed_count: usize,
    pub state_digest: String,
    pub already_durable: bool,
}

#[derive(Debug, Clone)]
pub struct ManagerCycleCommitInput {
    pub cycle_id: CanonicalId,
    pub profile_id: String,
    pub catalogue_digest: String,
    pub source_input_digest: String,
    pub feed_count: usize,
    pub record_count: usize,
    pub source_read_at: DateTime<Utc>,
    pub poll_interval_ms: i64,
}

/// One successful, fully paginated feed observation; this is not a health
/// signal for attempts made after the cycle was sealed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ManagerFeedObservation {
    pub as_of: DateTime<Utc>,
    pub source_read_at: DateTime<Utc>,
    pub poll_interval_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManagerProjectionCycleReceipt {
    pub cycle_id: CanonicalId,
    pub state_digest: String,
    pub already_durable: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ManagerProjectionEpochSelection {
    pub epoch_id: Uuid,
    pub status: projection_core::ProjectionEpochStatus,
    pub created: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManagerProjectionRollback {
    pub restored_epoch_id: Uuid,
    pub failed_epoch_id: Uuid,
    pub restored_state_digest: String,
}

impl PgProjectionStore {
    /// Resolves a semantic view against the current durable cycle predecessor.
    /// Retries before sealing resolve identically. Consecutive unchanged views
    /// reuse the current receipt; A→B→A gets a different occurrence from old A.
    /// No timestamps or invented source sequences determine this identity.
    ///
    /// # Errors
    /// Rejects invalid bounds, scope, lease, epoch or existing metadata drift.
    pub async fn manager_projection_cycle_id(
        &self,
        scope: &ProjectionScope,
        epoch_id: Uuid,
        proof: ManagerProjectionLeaseProof,
        input: &ManagerCycleCommitInput,
    ) -> Result<CanonicalId, StoreError> {
        validate_cycle_input(scope, input)?;
        let mut transaction = self.pool.begin().await?;
        validate_lease_tx(&mut transaction, scope, epoch_id, proof).await?;
        self.lock_epoch_tx(
            &mut transaction,
            scope,
            epoch_id,
            EpochWriteAuthority::BuildingOrActive,
        )
        .await?;
        let latest = latest_manager_cycle_tx(&mut transaction, epoch_id).await?;
        if let Some(row) = &latest {
            if row.try_get::<String, _>("source_input_digest")? == input.source_input_digest
                && row.try_get::<String, _>("state_digest")?
                    == semantic_state_digest(
                        &load_digest_entities_tx(&mut transaction, epoch_id).await?,
                    )?
            {
                if row.try_get::<String, _>("profile_id")? != input.profile_id
                    || row.try_get::<String, _>("catalogue_digest")? != input.catalogue_digest
                    || required_usize(row.try_get("record_count")?)? != input.record_count
                {
                    return Err(StoreError::ManagerProjectionCommitCollision);
                }
                let current = CanonicalId::parse(row.try_get::<String, _>("cycle_id")?)?;
                transaction.commit().await?;
                return Ok(current);
            }
        }
        let predecessor = latest
            .as_ref()
            .map(|row| row.try_get::<String, _>("cycle_id"))
            .transpose()?;
        let predecessor = manager_predecessor_digest(epoch_id, predecessor.as_deref())?;
        let result = CanonicalId::parse(format!(
            "{OCCURRENCE_PREFIX}{}:{}",
            predecessor.trim_start_matches("sha256:"),
            input.source_input_digest.trim_start_matches("sha256:")
        ))?;
        transaction.commit().await?;
        Ok(result)
    }

    /// Selects the newest exact N24 ACTIVE/BUILDING epoch or creates a new
    /// BUILDING epoch when compatibility identity changed.
    ///
    /// # Errors
    ///
    /// Rejects invalid metadata and database failures. It never reuses an
    /// incompatible epoch.
    pub async fn ensure_manager_projection_epoch(
        &self,
        scope: &ProjectionScope,
        metadata: &super::EpochMetadata,
        created_at: DateTime<Utc>,
    ) -> Result<ManagerProjectionEpochSelection, StoreError> {
        metadata.validate()?;
        if let Some(row) = sqlx::query(
            "SELECT epoch_id,status FROM portal_projection.epochs
             WHERE workspace_id=$1 AND environment=$2
               AND adapter_version=$3 AND source_gateway_digest=$4
               AND capability_snapshot_id=$5 AND status IN ('ACTIVE','BUILDING')
             ORDER BY CASE status WHEN 'BUILDING' THEN 0 ELSE 1 END, created_at DESC LIMIT 1",
        )
        .bind(scope.workspace_id.as_str())
        .bind(&scope.environment)
        .bind(&metadata.adapter_version)
        .bind(&metadata.source_gateway_digest)
        .bind(&metadata.capability_snapshot_id)
        .fetch_optional(&self.pool)
        .await?
        {
            return Ok(ManagerProjectionEpochSelection {
                epoch_id: row.try_get("epoch_id")?,
                status: parse_epoch_status(&row.try_get::<String, _>("status")?)?,
                created: false,
            });
        }
        let epoch_id = self
            .create_building_epoch(scope, metadata, created_at)
            .await?;
        Ok(ManagerProjectionEpochSelection {
            epoch_id,
            status: projection_core::ProjectionEpochStatus::Building,
            created: true,
        })
    }

    /// Prepares exactly one same-compatibility BUILDING epoch for an explicit
    /// rebuild. A transaction-scoped advisory lock prevents horizontally
    /// scaled operators from creating parallel rebuilds for one profile.
    ///
    /// # Errors
    ///
    /// Rejects metadata drift while a BUILDING epoch already exists and all
    /// database failures.
    pub async fn prepare_manager_projection_rebuild_epoch(
        &self,
        scope: &ProjectionScope,
        metadata: &super::EpochMetadata,
        created_at: DateTime<Utc>,
    ) -> Result<ManagerProjectionEpochSelection, StoreError> {
        metadata.validate()?;
        let mut transaction = self.pool.begin().await?;
        let lock_identity = format!(
            "n24-manager-rebuild:{}:{}",
            scope.workspace_id.as_str(),
            scope.environment
        );
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
            .bind(lock_identity)
            .execute(&mut *transaction)
            .await?;
        if let Some(row) = sqlx::query(
            "SELECT epoch_id,adapter_version,source_gateway_digest,capability_snapshot_id
             FROM portal_projection.epochs
             WHERE workspace_id=$1 AND environment=$2 AND status='BUILDING'
             ORDER BY created_at DESC LIMIT 1 FOR UPDATE",
        )
        .bind(scope.workspace_id.as_str())
        .bind(&scope.environment)
        .fetch_optional(&mut *transaction)
        .await?
        {
            if row.try_get::<String, _>("adapter_version")? != metadata.adapter_version
                || row.try_get::<String, _>("source_gateway_digest")?
                    != metadata.source_gateway_digest
                || row.try_get::<String, _>("capability_snapshot_id")?
                    != metadata.capability_snapshot_id
            {
                return Err(StoreError::ManagerProjectionRebuildBusy);
            }
            let epoch_id = row.try_get("epoch_id")?;
            transaction.commit().await?;
            return Ok(ManagerProjectionEpochSelection {
                epoch_id,
                status: projection_core::ProjectionEpochStatus::Building,
                created: false,
            });
        }
        let epoch_id = Uuid::now_v7();
        sqlx::query(
            "INSERT INTO portal_projection.epochs
             (epoch_id,workspace_id,environment,status,adapter_version,
              source_gateway_digest,capability_snapshot_id,created_at)
             VALUES ($1,$2,$3,'BUILDING',$4,$5,$6,$7)",
        )
        .bind(epoch_id)
        .bind(scope.workspace_id.as_str())
        .bind(&scope.environment)
        .bind(&metadata.adapter_version)
        .bind(&metadata.source_gateway_digest)
        .bind(&metadata.capability_snapshot_id)
        .bind(created_at)
        .execute(&mut *transaction)
        .await?;
        transaction.commit().await?;
        Ok(ManagerProjectionEpochSelection {
            epoch_id,
            status: projection_core::ProjectionEpochStatus::Building,
            created: true,
        })
    }

    /// Acquires one database-clock/fencing-token lease per workspace/profile.
    ///
    /// # Errors
    ///
    /// Rejects invalid TTL/owner/scope, non-writable epochs and active owners.
    #[allow(clippy::too_many_arguments, clippy::too_many_lines)]
    pub async fn acquire_manager_projection_lease(
        &self,
        scope: &ProjectionScope,
        epoch_id: Uuid,
        lease_id: Uuid,
        owner_digest: &str,
        ttl: Duration,
    ) -> Result<ManagerProjectionLeaseAcquireOutcome, StoreError> {
        validate_lease_input(lease_id, owner_digest, ttl)?;
        let mut transaction = self.pool.begin().await?;
        self.lock_epoch_tx(
            &mut transaction,
            scope,
            epoch_id,
            EpochWriteAuthority::BuildingOrActive,
        )
        .await?;
        let now: DateTime<Utc> = sqlx::query_scalar("SELECT clock_timestamp()")
            .fetch_one(&mut *transaction)
            .await?;
        let expires_at = now
            .checked_add_signed(
                TimeDelta::from_std(ttl).map_err(|_| StoreError::InvalidManagerProjectionLease)?,
            )
            .ok_or(StoreError::InvalidManagerProjectionLease)?;
        let existing = sqlx::query(
            "SELECT epoch_id,lease_id,owner_digest,fencing_token,expires_at
             FROM portal_projection.manager_projection_leases
             WHERE workspace_id=$1 AND environment=$2 AND source_scope_id=$3
             FOR UPDATE",
        )
        .bind(scope.workspace_id.as_str())
        .bind(&scope.environment)
        .bind(MANAGER_PROJECTION_SOURCE_SCOPE)
        .fetch_optional(&mut *transaction)
        .await?;
        let (grant, already) = if let Some(row) = existing {
            let persisted_expiry: DateTime<Utc> = row.try_get("expires_at")?;
            let persisted_fence = required_fence(row.try_get("fencing_token")?)?;
            if persisted_expiry > now {
                if row.try_get::<Uuid, _>("epoch_id")? != epoch_id
                    || row.try_get::<String, _>("owner_digest")? != owner_digest
                {
                    return Err(StoreError::ManagerProjectionLeaseBusy);
                }
                if row.try_get::<Uuid, _>("lease_id")? == lease_id {
                    (
                        lease_grant(scope, epoch_id, lease_id, persisted_fence, persisted_expiry),
                        true,
                    )
                } else {
                    // Same owner identity and epoch with a different lease id: a restarted process
                    // reclaiming the lease of its own dead incarnation. The fencing token is bumped so the
                    // old incarnation's proof is refused from now on.
                    let fence = persisted_fence
                        .checked_add(1)
                        .ok_or(StoreError::NumericOverflow)?;
                    sqlx::query(
                        "UPDATE portal_projection.manager_projection_leases
                         SET lease_id=$4,fencing_token=$5,acquired_at=$6,renewed_at=$6,expires_at=$7,updated_at=$6
                         WHERE workspace_id=$1 AND environment=$2 AND source_scope_id=$3",
                    )
                    .bind(scope.workspace_id.as_str())
                    .bind(&scope.environment)
                    .bind(MANAGER_PROJECTION_SOURCE_SCOPE)
                    .bind(lease_id)
                    .bind(i64_from_u64(fence)?)
                    .bind(now)
                    .bind(expires_at)
                    .execute(&mut *transaction)
                    .await?;
                    (
                        lease_grant(scope, epoch_id, lease_id, fence, expires_at),
                        false,
                    )
                }
            } else {
                let fence = persisted_fence
                    .checked_add(1)
                    .ok_or(StoreError::NumericOverflow)?;
                sqlx::query(
                    "UPDATE portal_projection.manager_projection_leases
                     SET epoch_id=$4,lease_id=$5,owner_digest=$6,fencing_token=$7,
                         acquired_at=$8,renewed_at=$8,expires_at=$9,updated_at=$8
                     WHERE workspace_id=$1 AND environment=$2 AND source_scope_id=$3",
                )
                .bind(scope.workspace_id.as_str())
                .bind(&scope.environment)
                .bind(MANAGER_PROJECTION_SOURCE_SCOPE)
                .bind(epoch_id)
                .bind(lease_id)
                .bind(owner_digest)
                .bind(i64_from_u64(fence)?)
                .bind(now)
                .bind(expires_at)
                .execute(&mut *transaction)
                .await?;
                (
                    lease_grant(scope, epoch_id, lease_id, fence, expires_at),
                    false,
                )
            }
        } else {
            sqlx::query(
                "INSERT INTO portal_projection.manager_projection_leases
                 (workspace_id,environment,source_scope_id,epoch_id,lease_id,owner_digest,
                  fencing_token,acquired_at,renewed_at,expires_at,updated_at)
                 VALUES ($1,$2,$3,$4,$5,$6,1,$7,$7,$8,$7)",
            )
            .bind(scope.workspace_id.as_str())
            .bind(&scope.environment)
            .bind(MANAGER_PROJECTION_SOURCE_SCOPE)
            .bind(epoch_id)
            .bind(lease_id)
            .bind(owner_digest)
            .bind(now)
            .bind(expires_at)
            .execute(&mut *transaction)
            .await?;
            (lease_grant(scope, epoch_id, lease_id, 1, expires_at), false)
        };
        transaction.commit().await?;
        Ok(if already {
            ManagerProjectionLeaseAcquireOutcome::AlreadyHeld(grant)
        } else {
            ManagerProjectionLeaseAcquireOutcome::Acquired(grant)
        })
    }

    /// Renews an exact lease. Database time remains authoritative.
    ///
    /// # Errors
    ///
    /// Rejects an expired, stale or replaced fencing proof.
    pub async fn renew_manager_projection_lease(
        &self,
        scope: &ProjectionScope,
        epoch_id: Uuid,
        proof: ManagerProjectionLeaseProof,
        owner_digest: &str,
        ttl: Duration,
    ) -> Result<ManagerProjectionLeaseGrant, StoreError> {
        validate_lease_input(proof.lease_id, owner_digest, ttl)?;
        if proof.fencing_token == 0 {
            return Err(StoreError::InvalidManagerProjectionLease);
        }
        let mut transaction = self.pool.begin().await?;
        self.lock_epoch_tx(
            &mut transaction,
            scope,
            epoch_id,
            EpochWriteAuthority::BuildingOrActive,
        )
        .await?;
        let now: DateTime<Utc> = sqlx::query_scalar("SELECT clock_timestamp()")
            .fetch_one(&mut *transaction)
            .await?;
        let expires_at = now
            .checked_add_signed(
                TimeDelta::from_std(ttl).map_err(|_| StoreError::InvalidManagerProjectionLease)?,
            )
            .ok_or(StoreError::InvalidManagerProjectionLease)?;
        let changed = sqlx::query(
            "UPDATE portal_projection.manager_projection_leases
             SET renewed_at=$8,expires_at=$9,updated_at=$8
             WHERE workspace_id=$1 AND environment=$2 AND source_scope_id=$3
               AND epoch_id=$4 AND lease_id=$5 AND owner_digest=$6
               AND fencing_token=$7 AND expires_at>$8",
        )
        .bind(scope.workspace_id.as_str())
        .bind(&scope.environment)
        .bind(MANAGER_PROJECTION_SOURCE_SCOPE)
        .bind(epoch_id)
        .bind(proof.lease_id)
        .bind(owner_digest)
        .bind(i64_from_u64(proof.fencing_token)?)
        .bind(now)
        .bind(expires_at)
        .execute(&mut *transaction)
        .await?;
        if changed.rows_affected() != 1 {
            return Err(StoreError::ManagerProjectionLeaseLost);
        }
        transaction.commit().await?;
        Ok(lease_grant(
            scope,
            epoch_id,
            proof.lease_id,
            proof.fencing_token,
            expires_at,
        ))
    }

    /// Releases an exact Manager projection lease. A stale proof cannot
    /// release a newer fencing generation.
    ///
    /// # Errors
    ///
    /// Rejects absent, expired or replaced proofs.
    pub async fn release_manager_projection_lease(
        &self,
        scope: &ProjectionScope,
        epoch_id: Uuid,
        proof: ManagerProjectionLeaseProof,
    ) -> Result<(), StoreError> {
        if proof.lease_id.is_nil() || proof.fencing_token == 0 {
            return Err(StoreError::InvalidManagerProjectionLease);
        }
        let mut transaction = self.pool.begin().await?;
        self.lock_epoch_tx(
            &mut transaction,
            scope,
            epoch_id,
            EpochWriteAuthority::BuildingOrActive,
        )
        .await?;
        let now: DateTime<Utc> = sqlx::query_scalar("SELECT clock_timestamp()")
            .fetch_one(&mut *transaction)
            .await?;
        let changed = sqlx::query(
            "UPDATE portal_projection.manager_projection_leases
             SET expires_at=$8,updated_at=$8
             WHERE workspace_id=$1 AND environment=$2 AND source_scope_id=$3
               AND epoch_id=$4 AND lease_id=$5 AND fencing_token=$6 AND expires_at>$7",
        )
        .bind(scope.workspace_id.as_str())
        .bind(&scope.environment)
        .bind(MANAGER_PROJECTION_SOURCE_SCOPE)
        .bind(epoch_id)
        .bind(proof.lease_id)
        .bind(i64_from_u64(proof.fencing_token)?)
        .bind(now)
        .bind(now)
        .execute(&mut *transaction)
        .await?;
        if changed.rows_affected() != 1 {
            return Err(StoreError::ManagerProjectionLeaseLost);
        }
        transaction.commit().await?;
        Ok(())
    }

    /// Commits one complete entity-kind snapshot under the exact lease fence.
    /// Missing rows become explicit Portal-owned tombstone observations.
    /// Internal workers own one cycle per fresh lease and await its kind commits
    /// sequentially; this proof is not a multi-cycle scheduler or Portal API.
    /// A new fenced worker may supersede an interrupted partial cycle with its
    /// complete current source view, without reconstructing lost source inputs.
    ///
    /// # Errors
    ///
    /// Rejects partial snapshots, metadata drift, stale leases, collisions,
    /// out-of-order input and database failures atomically.
    pub async fn commit_manager_projection_snapshot(
        &self,
        scope: &ProjectionScope,
        epoch_id: Uuid,
        proof: ManagerProjectionLeaseProof,
        input: &ManagerSnapshotCommitInput,
        committed_at: DateTime<Utc>,
    ) -> Result<ManagerSnapshotCommitReceipt, StoreError> {
        self.commit_manager_projection_snapshot_with_feed_reads(
            scope,
            epoch_id,
            proof,
            input,
            &BTreeMap::new(),
            committed_at,
        )
        .await
    }

    /// Commits a snapshot with trusted clocks for the complete worker feed set.
    /// Empty feeds retain their clock so absent keys use their own source read,
    /// while kind/global freshness remains conservative. An empty map retains
    /// the legacy single-clock API; production v6 workers pass all known feeds.
    ///
    /// # Errors
    /// Rejects missing/invalid clocks, namespace mismatch, stale deletion reads
    /// and every lease/snapshot/reduction failure of the legacy method.
    #[allow(clippy::too_many_lines, clippy::too_many_arguments)] // One atomic commit with additive trusted adapter metadata.
    pub async fn commit_manager_projection_snapshot_with_feed_reads(
        &self,
        scope: &ProjectionScope,
        epoch_id: Uuid,
        proof: ManagerProjectionLeaseProof,
        input: &ManagerSnapshotCommitInput,
        feed_reads: &BTreeMap<String, DateTime<Utc>>,
        committed_at: DateTime<Utc>,
    ) -> Result<ManagerSnapshotCommitReceipt, StoreError> {
        self.commit_manager_projection_snapshot_inner(
            scope,
            epoch_id,
            proof,
            input,
            feed_reads,
            committed_at,
            false,
            None,
        )
        .await
    }

    /// Commits a paginated poll only when it does not imply a deletion.
    /// Exhausting Manager's independent page transactions is not proof that
    /// an absent prior entity was deleted. Until the source provides such a
    /// proof, reject this kind atomically and report a failed poll. If earlier
    /// kinds advanced, the existing seal guard makes the view unavailable.
    ///
    /// # Errors
    /// Returns `ManagerProjectionMissingAbsenceAuthority` on any missing prior
    /// entity, in addition to the normal feed, lease and snapshot errors.
    pub async fn commit_manager_projection_poll_without_absence_authority(
        &self,
        scope: &ProjectionScope,
        epoch_id: Uuid,
        proof: ManagerProjectionLeaseProof,
        input: &ManagerSnapshotCommitInput,
        feed_reads: &BTreeMap<String, DateTime<Utc>>,
        committed_at: DateTime<Utc>,
    ) -> Result<ManagerSnapshotCommitReceipt, StoreError> {
        self.commit_manager_projection_snapshot_inner(
            scope,
            epoch_id,
            proof,
            input,
            feed_reads,
            committed_at,
            true,
            None,
        )
        .await
    }

    /// Like [`Self::commit_manager_projection_poll_without_absence_authority`], but a prior entity may be
    /// absent from the poll when its OWN stored fields are outside the retention window that starts at
    /// `retention_cutoff` (`manager_projection::outside_retention_window_stored`): it is retired with the
    /// ordinary tombstone. Any other absence still fails closed with `ManagerProjectionMissingAbsenceAuthority`.
    /// `None` is exactly the strict method.
    ///
    /// # Errors
    /// As the strict method.
    #[allow(clippy::too_many_arguments)]
    pub async fn commit_manager_projection_poll_with_retention_absence(
        &self,
        scope: &ProjectionScope,
        epoch_id: Uuid,
        proof: ManagerProjectionLeaseProof,
        input: &ManagerSnapshotCommitInput,
        feed_reads: &BTreeMap<String, DateTime<Utc>>,
        committed_at: DateTime<Utc>,
        retention_cutoff: Option<DateTime<Utc>>,
    ) -> Result<ManagerSnapshotCommitReceipt, StoreError> {
        self.commit_manager_projection_snapshot_inner(
            scope,
            epoch_id,
            proof,
            input,
            feed_reads,
            committed_at,
            true,
            retention_cutoff,
        )
        .await
    }

    #[allow(clippy::too_many_lines, clippy::too_many_arguments)]
    async fn commit_manager_projection_snapshot_inner(
        &self,
        scope: &ProjectionScope,
        epoch_id: Uuid,
        proof: ManagerProjectionLeaseProof,
        input: &ManagerSnapshotCommitInput,
        feed_reads: &BTreeMap<String, DateTime<Utc>>,
        committed_at: DateTime<Utc>,
        reject_unproven_absence: bool,
        retention_cutoff: Option<DateTime<Utc>>,
    ) -> Result<ManagerSnapshotCommitReceipt, StoreError> {
        validate_snapshot_input(scope, input)?;
        validate_manager_feed_reads(input, feed_reads, committed_at)?;
        let validated = ProjectionSnapshot::new(
            input.snapshot.snapshot_id.clone(),
            input.snapshot.entity_kind,
            input.snapshot.completeness,
            input.snapshot.expected_count,
            input.snapshot.observations.clone(),
        )?;
        let source_input_digest = manager_snapshot_semantic_digest(&validated.observations)?;
        if source_input_digest != input.source_input_digest {
            return Err(StoreError::ManagerProjectionInputDigestMismatch);
        }
        let mut transaction = self.pool.begin().await?;
        validate_lease_tx(&mut transaction, scope, epoch_id, proof).await?;
        let mut sequence = self
            .lock_epoch_tx(
                &mut transaction,
                scope,
                epoch_id,
                EpochWriteAuthority::BuildingOrActive,
            )
            .await?;
        validate_manager_occurrence_tx(&mut transaction, epoch_id, &input.cycle_id).await?;
        let current = load_manager_current_tx(
            &mut transaction,
            epoch_id,
            input.snapshot.entity_kind,
            retention_cutoff,
        )
        .await?;
        if reject_unproven_absence {
            let observed = validated
                .observations
                .iter()
                .map(|observation| observation.entity.entity_id.as_str())
                .collect::<BTreeSet<_>>();
            // An absent prior entity is acceptable only with a retention proof from its own stored fields.
            if current.iter().any(|(entity_id, prior)| {
                !observed.contains(entity_id.as_str()) && !prior.retired_by_window
            }) {
                return Err(StoreError::ManagerProjectionMissingAbsenceAuthority);
            }
        }
        let cycle_prior = sqlx::query(
            "SELECT snapshot_id,profile_id,entity_kind,source_input_digest,catalogue_digest,
                    expected_count,applied_count,removed_count,state_digest
             FROM portal_projection.manager_projection_commits
             WHERE epoch_id=$1 AND cycle_id=$2 AND entity_kind=$3",
        )
        .bind(epoch_id)
        .bind(input.cycle_id.as_str())
        .bind(input.snapshot.entity_kind.as_str())
        .fetch_optional(&mut *transaction)
        .await?;
        if let Some(row) = cycle_prior {
            validate_existing_snapshot_commit(&row, input)?;
            if !manager_snapshot_matches_current(&validated, &current)? {
                return Err(StoreError::ManagerProjectionSnapshotRejected);
            }
            transaction.commit().await?;
            return snapshot_commit_receipt(&row, input, true);
        }
        let prior = sqlx::query(
            "SELECT snapshot_id,profile_id,entity_kind,source_input_digest,catalogue_digest,
                    expected_count,applied_count,removed_count,state_digest
             FROM portal_projection.manager_projection_commits
             WHERE epoch_id=$1 AND snapshot_id=$2
             ORDER BY committed_at LIMIT 1",
        )
        .bind(epoch_id)
        .bind(input.snapshot.snapshot_id.as_str())
        .fetch_optional(&mut *transaction)
        .await?;
        if let Some(row) = prior {
            validate_existing_snapshot_commit(&row, input)?;
            if !manager_snapshot_matches_current(&validated, &current)? {
                return Err(StoreError::ManagerProjectionSnapshotRejected);
            }
            sqlx::query(
                "INSERT INTO portal_projection.manager_projection_commits
                 (epoch_id,snapshot_id,cycle_id,profile_id,entity_kind,source_input_digest,
                  catalogue_digest,fencing_token,expected_count,applied_count,removed_count,
                  source_read_at,committed_at,state_digest)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,0,0,$10,$11,$12)",
            )
            .bind(epoch_id)
            .bind(input.snapshot.snapshot_id.as_str())
            .bind(input.cycle_id.as_str())
            .bind(&input.profile_id)
            .bind(input.snapshot.entity_kind.as_str())
            .bind(&input.source_input_digest)
            .bind(&input.catalogue_digest)
            .bind(i64_from_u64(proof.fencing_token)?)
            .bind(
                i64::try_from(input.snapshot.expected_count)
                    .map_err(|_| StoreError::NumericOverflow)?,
            )
            .bind(input.source_read_at)
            .bind(committed_at)
            .bind(row.try_get::<String, _>("state_digest")?)
            .execute(&mut *transaction)
            .await?;
            transaction.commit().await?;
            return Ok(ManagerSnapshotCommitReceipt {
                snapshot_id: input.snapshot.snapshot_id.clone(),
                entity_kind: input.snapshot.entity_kind,
                applied_count: 0,
                removed_count: 0,
                state_digest: row.try_get("state_digest")?,
                already_durable: true,
            });
        }
        let stream_key = format!(
            "n24:{}:{}",
            input.profile_id,
            input.snapshot.entity_kind.as_str()
        );
        let mut applied_count = 0_usize;
        for observation in &validated.observations {
            let input_digest = manager_observation_semantic_digest(observation)?;
            if current
                .get(observation.entity.entity_id.as_str())
                .map(|entity| &entity.semantic_digest)
                == Some(&input_digest)
            {
                continue;
            }
            match self
                .apply_observation_locked_tx(
                    &mut transaction,
                    scope,
                    epoch_id,
                    &mut sequence,
                    &stream_key,
                    observation,
                    &input_digest,
                    committed_at,
                )
                .await?
            {
                StoreApplyOutcome::Applied { .. }
                | StoreApplyOutcome::Refreshed { .. }
                | StoreApplyOutcome::GapApplied { .. } => applied_count += 1,
                // A historical ingestion receipt is not proof of current state.
                StoreApplyOutcome::Duplicate { .. } => {
                    return Err(StoreError::ManagerProjectionSnapshotRejected)
                }
                StoreApplyOutcome::OutOfOrder | StoreApplyOutcome::DeadLettered { .. } => {
                    return Err(StoreError::ManagerProjectionSnapshotRejected);
                }
            }
        }
        let desired = validated
            .observations
            .iter()
            .map(|observation| observation.entity.entity_id.as_str().to_owned())
            .collect::<BTreeSet<_>>();
        let mut removed_count = 0_usize;
        for (entity_id, prior) in current.into_iter().filter(|(id, _)| !desired.contains(id)) {
            let source_read_at = manager_tombstone_read_at(input, &entity_id, &prior, feed_reads)?;
            let mut tombstone = tombstone_observation(input, entity_id)?;
            tombstone.as_of = Some(source_read_at);
            tombstone.source_read_at = source_read_at;
            if let Some(cursor) = &mut tombstone.source_cursor {
                cursor.event_ts = source_read_at;
                cursor.created_at = source_read_at;
            }
            let input_digest = manager_observation_semantic_digest(&tombstone)?;
            match self
                .apply_observation_locked_tx(
                    &mut transaction,
                    scope,
                    epoch_id,
                    &mut sequence,
                    &stream_key,
                    &tombstone,
                    &input_digest,
                    committed_at,
                )
                .await?
            {
                StoreApplyOutcome::Applied { .. }
                | StoreApplyOutcome::Refreshed { .. }
                | StoreApplyOutcome::GapApplied { .. } => removed_count += 1,
                StoreApplyOutcome::Duplicate { .. } => {
                    return Err(StoreError::ManagerProjectionSnapshotRejected)
                }
                StoreApplyOutcome::OutOfOrder | StoreApplyOutcome::DeadLettered { .. } => {
                    return Err(StoreError::ManagerProjectionSnapshotRejected);
                }
            }
        }
        let state_digest =
            semantic_state_digest(&load_digest_entities_tx(&mut transaction, epoch_id).await?)?;
        sqlx::query(
            "INSERT INTO portal_projection.snapshots
             (epoch_id,snapshot_id,entity_kind,completeness,expected_count,applied_count,
              removed_count,source_read_at,committed_at,state_digest)
             VALUES ($1,$2,$3,'COMPLETE',$4,$5,$6,$7,$8,$9)",
        )
        .bind(epoch_id)
        .bind(input.snapshot.snapshot_id.as_str())
        .bind(input.snapshot.entity_kind.as_str())
        .bind(
            i64::try_from(input.snapshot.expected_count)
                .map_err(|_| StoreError::NumericOverflow)?,
        )
        .bind(i64::try_from(applied_count).map_err(|_| StoreError::NumericOverflow)?)
        .bind(i64::try_from(removed_count).map_err(|_| StoreError::NumericOverflow)?)
        .bind(input.source_read_at)
        .bind(committed_at)
        .bind(&state_digest)
        .execute(&mut *transaction)
        .await?;
        sqlx::query(
            "INSERT INTO portal_projection.manager_projection_commits
             (epoch_id,snapshot_id,cycle_id,profile_id,entity_kind,source_input_digest,
              catalogue_digest,fencing_token,expected_count,applied_count,removed_count,
              source_read_at,committed_at,state_digest)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)",
        )
        .bind(epoch_id)
        .bind(input.snapshot.snapshot_id.as_str())
        .bind(input.cycle_id.as_str())
        .bind(&input.profile_id)
        .bind(input.snapshot.entity_kind.as_str())
        .bind(&input.source_input_digest)
        .bind(&input.catalogue_digest)
        .bind(i64_from_u64(proof.fencing_token)?)
        .bind(
            i64::try_from(input.snapshot.expected_count)
                .map_err(|_| StoreError::NumericOverflow)?,
        )
        .bind(i64::try_from(applied_count).map_err(|_| StoreError::NumericOverflow)?)
        .bind(i64::try_from(removed_count).map_err(|_| StoreError::NumericOverflow)?)
        .bind(input.source_read_at)
        .bind(committed_at)
        .bind(&state_digest)
        .execute(&mut *transaction)
        .await?;
        transaction.commit().await?;
        Ok(ManagerSnapshotCommitReceipt {
            snapshot_id: input.snapshot.snapshot_id.clone(),
            entity_kind: input.snapshot.entity_kind,
            applied_count,
            removed_count,
            state_digest,
            already_durable: false,
        })
    }

    /// Seals a cycle only after all eight entity-kind snapshots are durable.
    ///
    /// # Errors
    ///
    /// Rejects incomplete cycles, metadata drift, stale fences or collisions.
    pub async fn commit_manager_projection_cycle(
        &self,
        scope: &ProjectionScope,
        epoch_id: Uuid,
        proof: ManagerProjectionLeaseProof,
        input: &ManagerCycleCommitInput,
        committed_at: DateTime<Utc>,
    ) -> Result<ManagerProjectionCycleReceipt, StoreError> {
        self.commit_manager_projection_cycle_inner(
            scope,
            epoch_id,
            proof,
            input,
            None,
            None,
            committed_at,
        )
        .await
    }

    /// Seals the complete cycle and its successful observations atomically.
    ///
    /// # Errors
    /// Rejects incomplete or contradictory feed metadata, clock regression,
    /// stale fences, incomplete cycles and persistence failures.
    pub async fn commit_manager_projection_cycle_with_feed_observations(
        &self,
        scope: &ProjectionScope,
        epoch_id: Uuid,
        proof: ManagerProjectionLeaseProof,
        input: &ManagerCycleCommitInput,
        observations: &BTreeMap<String, ManagerFeedObservation>,
        committed_at: DateTime<Utc>,
    ) -> Result<ManagerProjectionCycleReceipt, StoreError> {
        validate_manager_feed_observations(observations, input.source_read_at, committed_at)?;
        self.commit_manager_projection_cycle_inner(
            scope,
            epoch_id,
            proof,
            input,
            Some(observations),
            None,
            committed_at,
        )
        .await
    }

    /// Seal source health and observations in the same transaction as the
    /// cycle. Only a complete attempt begun after a failure may recover it.
    /// A partial attempt can advance an already-proven healthy seal only.
    ///
    /// # Errors
    /// Rejects scope mismatch, invalid feed metadata, stale leases and
    /// incomplete or contradictory snapshots.
    #[allow(clippy::too_many_arguments)]
    pub async fn commit_manager_projection_cycle_with_source_health(
        &self,
        scope: &ProjectionScope,
        epoch_id: Uuid,
        proof: ManagerProjectionLeaseProof,
        input: &ManagerCycleCommitInput,
        observations: &BTreeMap<String, ManagerFeedObservation>,
        attempt: &ManagerSourceAttempt,
        complete_refresh: bool,
        committed_at: DateTime<Utc>,
    ) -> Result<ManagerProjectionCycleReceipt, StoreError> {
        if attempt.scope != *scope || attempt.order <= 0 {
            return Err(StoreError::ScopeMismatch);
        }
        validate_manager_feed_observations(observations, input.source_read_at, committed_at)?;
        self.commit_manager_projection_cycle_inner(
            scope,
            epoch_id,
            proof,
            input,
            Some(observations),
            Some((attempt, complete_refresh)),
            committed_at,
        )
        .await
    }

    #[allow(clippy::too_many_arguments, clippy::too_many_lines)]
    async fn commit_manager_projection_cycle_inner(
        &self,
        scope: &ProjectionScope,
        epoch_id: Uuid,
        proof: ManagerProjectionLeaseProof,
        input: &ManagerCycleCommitInput,
        observations: Option<&BTreeMap<String, ManagerFeedObservation>>,
        source_health: Option<(&ManagerSourceAttempt, bool)>,
        committed_at: DateTime<Utc>,
    ) -> Result<ManagerProjectionCycleReceipt, StoreError> {
        validate_cycle_input(scope, input)?;
        let mut transaction = self.pool.begin().await?;
        validate_lease_tx(&mut transaction, scope, epoch_id, proof).await?;
        self.lock_epoch_tx(
            &mut transaction,
            scope,
            epoch_id,
            EpochWriteAuthority::BuildingOrActive,
        )
        .await?;
        // The epoch row is locked before both this read and the failure
        // writer's upsert, so this is the health of the preceding seal.
        let health_before = if source_health.is_some() {
            Some(
                sqlx::query(
                    "SELECT COALESCE(s.last_failure_order,0) AS failure_order,
                        COALESCE(s.cleared_by_attempt,0) AS cleared_order,
                        COALESCE(s.cleared_by_attempt > s.last_failure_order
                          AND s.sealed_observed_at=h.observed_at
                          AND s.sealed_sequence=h.sealed_projection_sequence,false) AS healthy
                 FROM portal_projection.epochs e
                 LEFT JOIN portal_projection.manager_source_health s USING (epoch_id)
                 LEFT JOIN portal_projection.manager_projection_heartbeats h USING (epoch_id)
                 WHERE e.epoch_id=$1",
                )
                .bind(epoch_id)
                .fetch_one(&mut *transaction)
                .await?,
            )
        } else {
            None
        };
        validate_manager_occurrence_tx(&mut transaction, epoch_id, &input.cycle_id).await?;
        if input.cycle_id.as_str().starts_with(OCCURRENCE_PREFIX)
            && input.cycle_id.as_str().rsplit(':').next()
                != Some(input.source_input_digest.trim_start_matches("sha256:"))
        {
            return Err(StoreError::ManagerProjectionCommitCollision);
        }
        if let Some(observations) = observations {
            let previous = sqlx::query(
                "SELECT feed_observations,source_read_at FROM portal_projection.manager_projection_heartbeats WHERE epoch_id=$1 FOR UPDATE",
            )
            .bind(epoch_id)
            .fetch_optional(&mut *transaction)
            .await?;
            if let Some(previous) = previous {
                if input.source_read_at < previous.try_get::<DateTime<Utc>, _>("source_read_at")? {
                    return Err(StoreError::InvalidManagerProjectionSnapshot);
                }
                if let Some(value) =
                    previous.try_get::<Option<serde_json::Value>, _>("feed_observations")?
                {
                    let previous: BTreeMap<String, ManagerFeedObservation> =
                        serde_json::from_value(value)
                            .map_err(|_| StoreError::InvalidManagerProjectionSnapshot)?;
                    validate_manager_feed_progress(&previous, observations)?;
                }
            }
        }
        let receipt = if let Some(receipt) =
            reuse_manager_projection_cycle_tx(&mut transaction, epoch_id, input, committed_at)
                .await?
        {
            receipt
        } else {
            seal_manager_projection_cycle_tx(&mut transaction, epoch_id, input, committed_at)
                .await?
        };
        // A legacy caller cannot prove the new lineage. Clearing it is safer
        // than attaching a newer heartbeat to old successful observations.
        let serialized = observations
            .map(serde_json::to_value)
            .transpose()
            .map_err(|_| StoreError::Serialization)?;
        let changed = sqlx::query(
            "UPDATE portal_projection.manager_projection_heartbeats SET feed_observations=$2 WHERE epoch_id=$1",
        )
        .bind(epoch_id)
        .bind(serialized)
        .execute(&mut *transaction)
        .await?;
        if changed.rows_affected() != 1 {
            return Err(StoreError::ManagerProjectionCycleIncomplete);
        }
        if let (Some((attempt, complete)), Some(previous)) = (source_health, health_before) {
            let failure: i64 = previous.try_get("failure_order")?;
            let cleared: i64 = previous.try_get("cleared_order")?;
            let was_healthy: bool = previous.try_get("healthy")?;
            if attempt.order > failure && attempt.order >= cleared && (complete || was_healthy) {
                let updated = sqlx::query(
                    "INSERT INTO portal_projection.manager_source_health AS s
                       (epoch_id,cleared_by_attempt,sealed_observed_at,sealed_sequence)
                     SELECT e.epoch_id,$2,h.observed_at,h.sealed_projection_sequence
                     FROM portal_projection.epochs e
                     JOIN portal_projection.manager_projection_heartbeats h USING (epoch_id)
                     WHERE e.epoch_id=$1 AND h.sealed_projection_sequence=e.next_projection_sequence
                     ON CONFLICT (epoch_id) DO UPDATE SET
                       cleared_by_attempt=EXCLUDED.cleared_by_attempt,
                       sealed_observed_at=EXCLUDED.sealed_observed_at,
                       sealed_sequence=EXCLUDED.sealed_sequence",
                )
                .bind(epoch_id)
                .bind(attempt.order)
                .execute(&mut *transaction)
                .await?;
                if updated.rows_affected() != 1 {
                    return Err(StoreError::ManagerProjectionCycleIncomplete);
                }
            }
            // Completion is atomic with the seal. A newer full refresh can
            // retire older expired, unproven attempts in its own scope; a
            // late failure still obtains a new failure order and degrades it.
            sqlx::query(
                "DELETE FROM portal_projection.manager_source_attempts
                 WHERE workspace_id=$1 AND environment=$2 AND
                    (attempt_order=$3 OR ($4 AND attempt_order<$3
                      AND deadline <= statement_timestamp()))",
            )
            .bind(scope.workspace_id.as_str())
            .bind(&scope.environment)
            .bind(attempt.order)
            .bind(complete)
            .execute(&mut *transaction)
            .await?;
            if complete {
                sqlx::query(
                    "DELETE FROM portal_projection.manager_source_attempt_watermarks
                     WHERE workspace_id=$1 AND environment=$2 AND expired_order <= $3",
                )
                .bind(scope.workspace_id.as_str())
                .bind(&scope.environment)
                .bind(attempt.order)
                .execute(&mut *transaction)
                .await?;
            }
        } else {
            // Existing call sites cannot certify a source attempt. Never let
            // their new heartbeat inherit a previous health assertion.
            sqlx::query(
                "UPDATE portal_projection.manager_source_health
                 SET cleared_by_attempt=0,sealed_observed_at=NULL,sealed_sequence=NULL
                 WHERE epoch_id=$1",
            )
            .bind(epoch_id)
            .execute(&mut *transaction)
            .await?;
        }
        transaction.commit().await?;
        Ok(receipt)
    }

    /// Returns observations only from the active, fully sealed Manager epoch.
    /// `None` means legacy or unproven lineage, never an empty source.
    ///
    /// # Errors
    /// Rejects missing/unsealed epochs and malformed persisted observations.
    pub async fn load_manager_feed_observations(
        &self,
        scope: &ProjectionScope,
    ) -> Result<Option<BTreeMap<String, ManagerFeedObservation>>, StoreError> {
        let row = sqlx::query(
            "SELECT h.feed_observations,h.source_read_at,h.observed_at, \
                    COALESCE(h.sealed_projection_sequence=e.next_projection_sequence,false) AS sealed \
             FROM portal_projection.epochs e \
             LEFT JOIN portal_projection.manager_projection_heartbeats h USING(epoch_id) \
             WHERE e.workspace_id=$1 AND e.environment=$2 AND e.status='ACTIVE' \
               AND e.adapter_version LIKE 'portal.execution.manager-projection.%'",
        )
        .bind(scope.workspace_id.as_str())
        .bind(&scope.environment)
        .fetch_optional(&self.pool)
        .await?
        .ok_or(StoreError::EpochNotFound)?;
        if !row.try_get::<bool, _>("sealed")? {
            return Err(StoreError::ManagerProjectionCycleIncomplete);
        }
        let Some(value) = row.try_get::<Option<serde_json::Value>, _>("feed_observations")? else {
            return Ok(None);
        };
        let observations = serde_json::from_value(value)
            .map_err(|_| StoreError::InvalidManagerProjectionSnapshot)?;
        validate_manager_feed_observations(
            &observations,
            row.try_get("source_read_at")?,
            row.try_get("observed_at")?,
        )?;
        Ok(Some(observations))
    }

    /// Atomically activates a complete parity-matched N24 epoch and retains
    /// the previous epoch for rollback.
    ///
    /// # Errors
    ///
    /// Rejects incomplete cycles, digest drift, blockers and invalid overlap.
    pub async fn activate_manager_projection_epoch(
        &self,
        scope: &ProjectionScope,
        candidate_epoch_id: Uuid,
        expected_state_digest: &str,
        activated_at: DateTime<Utc>,
        overlap: Duration,
    ) -> Result<ActivatedEpoch, StoreError> {
        let overlap = TimeDelta::from_std(overlap).map_err(|_| StoreError::InvalidOverlap)?;
        if overlap < TimeDelta::minutes(5) || overlap > TimeDelta::hours(24) {
            return Err(StoreError::InvalidOverlap);
        }
        let mut transaction = self.pool.begin().await?;
        self.lock_epoch_tx(
            &mut transaction,
            scope,
            candidate_epoch_id,
            EpochWriteAuthority::BuildingOnly,
        )
        .await?;
        let latest_cycle: Option<String> = sqlx::query_scalar(
            "SELECT state_digest FROM portal_projection.manager_projection_cycles
             WHERE epoch_id=$1 ORDER BY committed_at DESC LIMIT 1",
        )
        .bind(candidate_epoch_id)
        .fetch_optional(&mut *transaction)
        .await?;
        if latest_cycle.as_deref() != Some(expected_state_digest) {
            return Err(StoreError::ParityMismatch);
        }
        let blockers: i64 = sqlx::query_scalar(
            "SELECT
               (SELECT count(*) FROM portal_projection.dead_letters
                WHERE epoch_id=$1 AND status IN ('OPEN','REPLAYING')) +
               (SELECT count(*) FROM portal_projection.gaps
                WHERE epoch_id=$1 AND resolved_at IS NULL)",
        )
        .bind(candidate_epoch_id)
        .fetch_one(&mut *transaction)
        .await?;
        if blockers != 0 {
            return Err(StoreError::EpochHasUnresolvedBlockers);
        }
        let actual = semantic_state_digest(
            &load_digest_entities_tx(&mut transaction, candidate_epoch_id).await?,
        )?;
        if actual != expected_state_digest {
            return Err(StoreError::ParityMismatch);
        }
        let previous = sqlx::query_scalar::<_, Uuid>(
            "SELECT epoch_id FROM portal_projection.epochs
             WHERE workspace_id=$1 AND environment=$2 AND status='ACTIVE' FOR UPDATE",
        )
        .bind(scope.workspace_id.as_str())
        .bind(&scope.environment)
        .fetch_optional(&mut *transaction)
        .await?;
        let overlap_until = activated_at + overlap;
        if let Some(previous_epoch_id) = previous {
            sqlx::query(
                "UPDATE portal_projection.epochs SET status='RETAINED',overlap_until=$2
                 WHERE epoch_id=$1",
            )
            .bind(previous_epoch_id)
            .bind(overlap_until)
            .execute(&mut *transaction)
            .await?;
        }
        sqlx::query(
            "UPDATE portal_projection.epochs
             SET status='ACTIVE',activated_at=$2,expected_state_digest=$3,actual_state_digest=$3
             WHERE epoch_id=$1",
        )
        .bind(candidate_epoch_id)
        .bind(activated_at)
        .bind(&actual)
        .execute(&mut *transaction)
        .await?;
        transaction.commit().await?;
        Ok(ActivatedEpoch {
            active_epoch_id: candidate_epoch_id,
            retained_previous_epoch_id: previous,
            overlap_until,
            state_digest: actual,
        })
    }

    /// Atomically restores the exact retained predecessor within its overlap
    /// window after the affected worker has stopped and its lease has expired.
    ///
    /// # Errors
    ///
    /// Rejects wrong scope/state, expired overlap, a live writer lease or
    /// missing restored-state evidence.
    pub async fn rollback_manager_projection_epoch(
        &self,
        scope: &ProjectionScope,
        failed_active_epoch_id: Uuid,
        retained_epoch_id: Uuid,
    ) -> Result<ManagerProjectionRollback, StoreError> {
        if failed_active_epoch_id == retained_epoch_id {
            return Err(StoreError::InvalidManagerProjectionRollback);
        }
        let mut transaction = self.pool.begin().await?;
        let database_now: DateTime<Utc> = sqlx::query_scalar("SELECT clock_timestamp()")
            .fetch_one(&mut *transaction)
            .await?;
        let rows = sqlx::query(
            "SELECT epoch_id,status,overlap_until,actual_state_digest
             FROM portal_projection.epochs
             WHERE workspace_id=$1 AND environment=$2 AND epoch_id=ANY($3)
             ORDER BY epoch_id FOR UPDATE",
        )
        .bind(scope.workspace_id.as_str())
        .bind(&scope.environment)
        .bind(vec![failed_active_epoch_id, retained_epoch_id])
        .fetch_all(&mut *transaction)
        .await?;
        if rows.len() != 2 {
            return Err(StoreError::InvalidManagerProjectionRollback);
        }
        let failed = rows
            .iter()
            .find(|row| row.try_get::<Uuid, _>("epoch_id").ok() == Some(failed_active_epoch_id))
            .ok_or(StoreError::InvalidManagerProjectionRollback)?;
        let retained = rows
            .iter()
            .find(|row| row.try_get::<Uuid, _>("epoch_id").ok() == Some(retained_epoch_id))
            .ok_or(StoreError::InvalidManagerProjectionRollback)?;
        let overlap_until: Option<DateTime<Utc>> = retained.try_get("overlap_until")?;
        let restored_state_digest: Option<String> = retained.try_get("actual_state_digest")?;
        if failed.try_get::<String, _>("status")? != "ACTIVE"
            || retained.try_get::<String, _>("status")? != "RETAINED"
            || overlap_until.is_none_or(|deadline| deadline < database_now)
            || restored_state_digest
                .as_deref()
                .is_none_or(|digest| !valid_digest(digest))
        {
            return Err(StoreError::InvalidManagerProjectionRollback);
        }
        let live_lease: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM portal_projection.manager_projection_leases
             WHERE workspace_id=$1 AND environment=$2 AND source_scope_id=$3
               AND expires_at>$4",
        )
        .bind(scope.workspace_id.as_str())
        .bind(&scope.environment)
        .bind(MANAGER_PROJECTION_SOURCE_SCOPE)
        .bind(database_now)
        .fetch_one(&mut *transaction)
        .await?;
        if live_lease != 0 {
            return Err(StoreError::ManagerProjectionLeaseBusy);
        }
        sqlx::query(
            "UPDATE portal_projection.epochs
             SET status='FAILED',overlap_until=NULL WHERE epoch_id=$1 AND status='ACTIVE'",
        )
        .bind(failed_active_epoch_id)
        .execute(&mut *transaction)
        .await?;
        sqlx::query(
            "UPDATE portal_projection.epochs
             SET status='ACTIVE',overlap_until=NULL WHERE epoch_id=$1 AND status='RETAINED'",
        )
        .bind(retained_epoch_id)
        .execute(&mut *transaction)
        .await?;
        // A retained snapshot's last successful poll predates the failed
        // cutover. It stays readable, but cannot become healthy merely by
        // being selected again. A new full attempt must re-establish health.
        sqlx::query(
            "UPDATE portal_projection.manager_source_health
             SET cleared_by_attempt=0,sealed_observed_at=NULL,sealed_sequence=NULL
             WHERE epoch_id=$1",
        )
        .bind(retained_epoch_id)
        .execute(&mut *transaction)
        .await?;
        let restored_state_digest =
            restored_state_digest.ok_or(StoreError::InvalidManagerProjectionRollback)?;
        transaction.commit().await?;
        Ok(ManagerProjectionRollback {
            restored_epoch_id: retained_epoch_id,
            failed_epoch_id: failed_active_epoch_id,
            restored_state_digest,
        })
    }
}

async fn latest_manager_cycle_tx(
    transaction: &mut Transaction<'_, Postgres>,
    epoch_id: Uuid,
) -> Result<Option<sqlx::postgres::PgRow>, StoreError> {
    Ok(sqlx::query(
        "SELECT cycle_id,profile_id,catalogue_digest,source_input_digest,record_count,state_digest
         FROM portal_projection.manager_projection_cycles WHERE epoch_id=$1
         ORDER BY realtime_sequence DESC NULLS LAST,committed_at DESC,cycle_id DESC LIMIT 1",
    )
    .bind(epoch_id)
    .fetch_optional(&mut **transaction)
    .await?)
}

fn manager_predecessor_digest(
    epoch_id: Uuid,
    predecessor: Option<&str>,
) -> Result<String, StoreError> {
    canonical_digest(&(epoch_id, predecessor)).map_err(StoreError::from)
}

async fn validate_manager_occurrence_tx(
    transaction: &mut Transaction<'_, Postgres>,
    epoch_id: Uuid,
    cycle_id: &CanonicalId,
) -> Result<(), StoreError> {
    let latest = latest_manager_cycle_tx(transaction, epoch_id).await?;
    let latest_id = latest
        .as_ref()
        .map(|row| row.try_get::<String, _>("cycle_id"))
        .transpose()?;
    if latest_id.as_deref() == Some(cycle_id.as_str()) {
        return Ok(());
    }
    if let Some(value) = cycle_id.as_str().strip_prefix(OCCURRENCE_PREFIX) {
        let Some((predecessor, content)) = value.split_once(':') else {
            return Err(StoreError::ManagerProjectionSnapshotRejected);
        };
        let expected = manager_predecessor_digest(epoch_id, latest_id.as_deref())?;
        if predecessor != expected.trim_start_matches("sha256:")
            || !valid_digest(&format!("sha256:{content}"))
        {
            return Err(StoreError::ManagerProjectionSnapshotRejected);
        }
    } else {
        // Preserve legacy input forms, but never revive an older sealed cycle.
        let historical: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM portal_projection.manager_projection_cycles
             WHERE epoch_id=$1 AND cycle_id=$2)",
        )
        .bind(epoch_id)
        .bind(cycle_id.as_str())
        .fetch_one(&mut **transaction)
        .await?;
        if historical {
            return Err(StoreError::ManagerProjectionSnapshotRejected);
        }
    }
    Ok(())
}

struct ManagerCurrentEntity {
    semantic_digest: String,
    source_feed: Option<String>,
    source_read_at: DateTime<Utc>,
    /// True only when a retention cutoff was given AND this entity's stored fields are outside it.
    retired_by_window: bool,
}

pub(crate) fn validate_manager_feed_observations(
    observations: &BTreeMap<String, ManagerFeedObservation>,
    cycle_read_at: DateTime<Utc>,
    committed_at: DateTime<Utc>,
) -> Result<(), StoreError> {
    if observations.len() != FEEDS.len()
        || FEEDS
            .iter()
            .any(|feed| !observations.contains_key(feed.feed_id))
        || observations.values().any(|observation| {
            observation.as_of > observation.source_read_at
                // PostgreSQL timestamptz is microsecond precision, while the
                // preserved source JSON may retain Rust nanoseconds.
                || observation.source_read_at.timestamp_micros() > committed_at.timestamp_micros()
                || !(250..=60_000).contains(&observation.poll_interval_ms)
        })
        || observations
            .values()
            .map(|o| o.source_read_at.timestamp_micros())
            .min()
            != Some(cycle_read_at.timestamp_micros())
    {
        return Err(StoreError::InvalidManagerProjectionSnapshot);
    }
    Ok(())
}

fn validate_manager_feed_progress(
    previous: &BTreeMap<String, ManagerFeedObservation>,
    current: &BTreeMap<String, ManagerFeedObservation>,
) -> Result<(), StoreError> {
    if previous.len() != current.len()
        || current.iter().any(|(feed, now)| {
            previous.get(feed).is_none_or(|before| {
                now.source_read_at < before.source_read_at
                    || (now.source_read_at == before.source_read_at && now != before)
            })
        })
    {
        return Err(StoreError::InvalidManagerProjectionSnapshot);
    }
    Ok(())
}

fn validate_manager_feed_reads(
    input: &ManagerSnapshotCommitInput,
    feed_reads: &BTreeMap<String, DateTime<Utc>>,
    committed_at: DateTime<Utc>,
) -> Result<(), StoreError> {
    if feed_reads.is_empty() {
        return Ok(());
    }
    // The builder validates the exact pure FEEDS registry once. This private
    // adapter boundary bounds that complete map without duplicating its schema.
    if feed_reads.len() != 13
        || feed_reads
            .iter()
            .any(|(feed, read_at)| feed.is_empty() || feed.len() > 128 || *read_at > committed_at)
    {
        return Err(StoreError::InvalidManagerProjectionSnapshot);
    }
    for observation in &input.snapshot.observations {
        let feed = observation
            .payload
            .get("source_feed")
            .and_then(serde_json::Value::as_str)
            .ok_or(StoreError::InvalidManagerProjectionSnapshot)?;
        if !observation
            .entity
            .entity_id
            .as_str()
            .starts_with(&format!("{feed}:"))
            || feed_reads.get(feed) != Some(&observation.source_read_at)
        {
            return Err(StoreError::InvalidManagerProjectionSnapshot);
        }
    }
    Ok(())
}

fn manager_tombstone_read_at(
    input: &ManagerSnapshotCommitInput,
    entity_id: &str,
    prior: &ManagerCurrentEntity,
    feed_reads: &BTreeMap<String, DateTime<Utc>>,
) -> Result<DateTime<Utc>, StoreError> {
    if feed_reads.is_empty() {
        return Ok(input.source_read_at);
    }
    let feed = prior
        .source_feed
        .as_deref()
        .ok_or(StoreError::InvalidManagerProjectionSnapshot)?;
    let read_at = feed_reads
        .get(feed)
        .ok_or(StoreError::InvalidManagerProjectionSnapshot)?;
    if !entity_id.starts_with(&format!("{feed}:")) || *read_at <= prior.source_read_at {
        return Err(StoreError::ManagerProjectionSnapshotRejected);
    }
    Ok(*read_at)
}

async fn load_manager_current_tx(
    transaction: &mut Transaction<'_, Postgres>,
    epoch_id: Uuid,
    kind: ProjectionEntityKind,
    retention_cutoff: Option<DateTime<Utc>>,
) -> Result<BTreeMap<String, ManagerCurrentEntity>, StoreError> {
    let mut rows = sqlx::query(
        "SELECT * FROM portal_projection.entities WHERE epoch_id=$1 AND entity_kind=$2
         ORDER BY entity_id LIMIT 80001",
    )
    .bind(epoch_id)
    .bind(kind.as_str())
    .fetch(&mut **transaction);
    // Keep the same query, transaction and epoch lock, but never collect all
    // payload-bearing SQL rows alongside the incoming complete snapshot.
    // Only the compact comparison map survives each row. SQLx/network and
    // single-row decode/digest scratch are not a total process-memory bound.
    let mut current = BTreeMap::new();
    let mut row_count = 0;
    while let Some(row) = rows.try_next().await? {
        if row_count == MAXIMUM_MANAGER_RECORDS {
            return Err(StoreError::InvalidManagerProjectionSnapshot);
        }
        row_count += 1;
        let entity = super::row_to_entity(&row)?;
        let digest = canonical_digest(&manager_projected_semantic_value(&entity))?;
        let source_feed = entity
            .payload
            .get("source_feed")
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned);
        let retired_by_window = match (retention_cutoff, source_feed.as_deref()) {
            (Some(cutoff), Some(feed)) => entity.payload.get("fields").is_some_and(|fields| {
                manager_projection::outside_retention_window_stored(feed, fields, cutoff)
            }),
            _ => false,
        };
        current.insert(
            entity.entity.entity_id.as_str().to_owned(),
            ManagerCurrentEntity {
                semantic_digest: digest,
                source_feed,
                source_read_at: entity.source_read_at,
                retired_by_window,
            },
        );
    }
    Ok(current)
}

fn manager_projected_semantic_value(
    entity: &projection_core::ProjectedEntity,
) -> serde_json::Value {
    serde_json::json!({
        "entity": &entity.entity,
        "operation": ProjectionOperation::Upsert,
        "source_authority": entity.source_authority,
        "source_completeness": entity.source_completeness,
        "poll_interval_ms": entity.poll_interval_ms,
        "adapter_version": &entity.adapter_version,
        "capability_snapshot_id": &entity.capability_snapshot_id,
        "payload": &entity.payload,
    })
}

fn manager_snapshot_matches_current(
    snapshot: &ProjectionSnapshot,
    current: &BTreeMap<String, ManagerCurrentEntity>,
) -> Result<bool, StoreError> {
    if snapshot.observations.len() != current.len() {
        return Ok(false);
    }
    for observation in &snapshot.observations {
        if current
            .get(observation.entity.entity_id.as_str())
            .map(|entity| &entity.semantic_digest)
            != Some(&manager_observation_semantic_digest(observation)?)
        {
            return Ok(false);
        }
    }
    Ok(true)
}

async fn reuse_manager_projection_cycle_tx(
    transaction: &mut Transaction<'_, Postgres>,
    epoch_id: Uuid,
    input: &ManagerCycleCommitInput,
    observed_at: DateTime<Utc>,
) -> Result<Option<ManagerProjectionCycleReceipt>, StoreError> {
    let Some(row) = sqlx::query(
        "SELECT profile_id,catalogue_digest,source_input_digest,feed_count::bigint AS feed_count,
                record_count,state_digest
         FROM portal_projection.manager_projection_cycles
         WHERE epoch_id=$1 AND cycle_id=$2",
    )
    .bind(epoch_id)
    .bind(input.cycle_id.as_str())
    .fetch_optional(&mut **transaction)
    .await?
    else {
        return Ok(None);
    };
    if row.try_get::<String, _>("profile_id")? != input.profile_id
        || row.try_get::<String, _>("catalogue_digest")? != input.catalogue_digest
        || row.try_get::<String, _>("source_input_digest")? != input.source_input_digest
        || required_usize(row.try_get("feed_count")?)? != input.feed_count
        || required_usize(row.try_get("record_count")?)? != input.record_count
    {
        return Err(StoreError::ManagerProjectionCommitCollision);
    }
    let state_digest: String = row.try_get("state_digest")?;
    if state_digest
        != semantic_state_digest(&load_digest_entities_tx(transaction, epoch_id).await?)?
    {
        return Err(StoreError::ManagerProjectionSnapshotRejected);
    }
    upsert_manager_projection_heartbeat_tx(
        transaction,
        epoch_id,
        input,
        &state_digest,
        observed_at,
    )
    .await?;
    Ok(Some(ManagerProjectionCycleReceipt {
        cycle_id: input.cycle_id.clone(),
        state_digest,
        already_durable: true,
    }))
}

async fn seal_manager_projection_cycle_tx(
    transaction: &mut Transaction<'_, Postgres>,
    epoch_id: Uuid,
    input: &ManagerCycleCommitInput,
    committed_at: DateTime<Utc>,
) -> Result<ManagerProjectionCycleReceipt, StoreError> {
    let rows = sqlx::query(
        "SELECT entity_kind,catalogue_digest,profile_id,source_input_digest
         FROM portal_projection.manager_projection_commits
         WHERE epoch_id=$1 AND cycle_id=$2 ORDER BY entity_kind",
    )
    .bind(epoch_id)
    .bind(input.cycle_id.as_str())
    .fetch_all(&mut **transaction)
    .await?;
    let kinds = rows
        .iter()
        .map(|row| row.try_get::<String, _>("entity_kind"))
        .collect::<Result<BTreeSet<_>, _>>()?;
    if kinds
        != REQUIRED_SNAPSHOT_KINDS
            .into_iter()
            .map(str::to_owned)
            .collect()
        || rows.iter().any(|row| {
            row.try_get::<String, _>("catalogue_digest").ok().as_deref()
                != Some(input.catalogue_digest.as_str())
                || row.try_get::<String, _>("profile_id").ok().as_deref()
                    != Some(input.profile_id.as_str())
        })
    {
        return Err(StoreError::ManagerProjectionCycleIncomplete);
    }
    // Digest columns only for the whole epoch (the payload jsonb is the bulk of the bytes); the payload-bearing
    // rows are decoded one entity kind at a time and only for the source-input check, so peak memory is the
    // largest kind, not the whole epoch.
    let entities = load_digest_entities_tx(transaction, epoch_id).await?;
    if input.cycle_id.as_str().starts_with(OCCURRENCE_PREFIX)
        && entities.len() != input.record_count
    {
        return Err(StoreError::ManagerProjectionCycleIncomplete);
    }
    if input.cycle_id.as_str().starts_with(OCCURRENCE_PREFIX) {
        for row in &rows {
            let kind: String = row.try_get("entity_kind")?;
            let values: Vec<_> = load_entities_of_kind_tx(transaction, epoch_id, &kind)
                .await?
                .iter()
                .map(manager_projected_semantic_value)
                .collect();
            if canonical_digest(&values)? != row.try_get::<String, _>("source_input_digest")? {
                return Err(StoreError::ManagerProjectionCycleIncomplete);
            }
        }
    }
    let state_digest = semantic_state_digest(&entities)?;
    let realtime_sequence: i64 = sqlx::query_scalar(
        "SELECT COALESCE(MAX(realtime_sequence),0)+1
           FROM portal_projection.manager_projection_cycles
          WHERE epoch_id=$1",
    )
    .bind(epoch_id)
    .fetch_one(&mut **transaction)
    .await?;
    let realtime_observation =
        serde_json::to_value(manager_cycle_observation(input, &state_digest)?)
            .map_err(|_| StoreError::Serialization)?;
    sqlx::query(
        "INSERT INTO portal_projection.manager_projection_cycles
         (epoch_id,cycle_id,profile_id,catalogue_digest,source_input_digest,feed_count,
          snapshot_count,record_count,source_read_at,committed_at,state_digest,
          realtime_sequence,realtime_observation)
         VALUES ($1,$2,$3,$4,$5,$6,8,$7,$8,$9,$10,$11,$12)",
    )
    .bind(epoch_id)
    .bind(input.cycle_id.as_str())
    .bind(&input.profile_id)
    .bind(&input.catalogue_digest)
    .bind(&input.source_input_digest)
    .bind(i32::try_from(input.feed_count).map_err(|_| StoreError::NumericOverflow)?)
    .bind(i64::try_from(input.record_count).map_err(|_| StoreError::NumericOverflow)?)
    .bind(input.source_read_at)
    .bind(committed_at)
    .bind(&state_digest)
    .bind(realtime_sequence)
    .bind(realtime_observation)
    .execute(&mut **transaction)
    .await?;
    upsert_manager_projection_heartbeat_tx(
        transaction,
        epoch_id,
        input,
        &state_digest,
        committed_at,
    )
    .await?;
    Ok(ManagerProjectionCycleReceipt {
        cycle_id: input.cycle_id.clone(),
        state_digest,
        already_durable: false,
    })
}

async fn upsert_manager_projection_heartbeat_tx(
    transaction: &mut Transaction<'_, Postgres>,
    epoch_id: Uuid,
    input: &ManagerCycleCommitInput,
    state_digest: &str,
    observed_at: DateTime<Utc>,
) -> Result<(), StoreError> {
    let changed = sqlx::query(
        "INSERT INTO portal_projection.manager_projection_heartbeats
         (epoch_id,profile_id,catalogue_digest,state_digest,record_count,poll_interval_ms,
          source_read_at,observed_at,sealed_projection_sequence)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,
          (SELECT next_projection_sequence FROM portal_projection.epochs WHERE epoch_id=$1))
         ON CONFLICT (epoch_id) DO UPDATE SET
           state_digest=EXCLUDED.state_digest,
           record_count=EXCLUDED.record_count,
           poll_interval_ms=EXCLUDED.poll_interval_ms,
           sealed_projection_sequence=EXCLUDED.sealed_projection_sequence,
           source_read_at=GREATEST(
             portal_projection.manager_projection_heartbeats.source_read_at,
             EXCLUDED.source_read_at
           ),
           observed_at=GREATEST(
             portal_projection.manager_projection_heartbeats.observed_at,
             EXCLUDED.observed_at
           )
         WHERE portal_projection.manager_projection_heartbeats.profile_id=EXCLUDED.profile_id
           AND portal_projection.manager_projection_heartbeats.catalogue_digest=EXCLUDED.catalogue_digest",
    )
    .bind(epoch_id)
    .bind(&input.profile_id)
    .bind(&input.catalogue_digest)
    .bind(state_digest)
    .bind(i64::try_from(input.record_count).map_err(|_| StoreError::NumericOverflow)?)
    .bind(input.poll_interval_ms)
    .bind(input.source_read_at)
    .bind(observed_at)
    .execute(&mut **transaction)
    .await?;
    if changed.rows_affected() != 1 {
        return Err(StoreError::ManagerProjectionCommitCollision);
    }
    Ok(())
}

async fn validate_lease_tx(
    transaction: &mut Transaction<'_, Postgres>,
    scope: &ProjectionScope,
    epoch_id: Uuid,
    proof: ManagerProjectionLeaseProof,
) -> Result<(), StoreError> {
    let row = sqlx::query(
        "SELECT epoch_id,lease_id,fencing_token,expires_at,clock_timestamp() AS checked_at
         FROM portal_projection.manager_projection_leases
         WHERE workspace_id=$1 AND environment=$2 AND source_scope_id=$3 FOR UPDATE",
    )
    .bind(scope.workspace_id.as_str())
    .bind(&scope.environment)
    .bind(MANAGER_PROJECTION_SOURCE_SCOPE)
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(StoreError::ManagerProjectionLeaseLost)?;
    let checked_at: DateTime<Utc> = row.try_get("checked_at")?;
    if row.try_get::<Uuid, _>("epoch_id")? != epoch_id
        || row.try_get::<Uuid, _>("lease_id")? != proof.lease_id
        || required_fence(row.try_get("fencing_token")?)? != proof.fencing_token
        || row.try_get::<DateTime<Utc>, _>("expires_at")? <= checked_at
    {
        return Err(StoreError::ManagerProjectionLeaseLost);
    }
    Ok(())
}

fn validate_lease_input(
    lease_id: Uuid,
    owner_digest: &str,
    ttl: Duration,
) -> Result<(), StoreError> {
    if lease_id.is_nil()
        || !valid_digest(owner_digest)
        || !(MINIMUM_LEASE_TTL..=MAXIMUM_LEASE_TTL).contains(&ttl)
    {
        return Err(StoreError::InvalidManagerProjectionLease);
    }
    Ok(())
}

fn validate_snapshot_input(
    scope: &ProjectionScope,
    input: &ManagerSnapshotCommitInput,
) -> Result<(), StoreError> {
    if input.snapshot.completeness != SnapshotCompleteness::Complete
        || input.snapshot.observations.len() > MAXIMUM_MANAGER_RECORDS
        || !profile_matches(&scope.environment, &input.profile_id)
        || !valid_digest(&input.catalogue_digest)
        || !valid_digest(&input.source_input_digest)
        || !(250..=60_000).contains(&input.poll_interval_ms)
        || input.snapshot.observations.iter().any(|observation| {
            observation.operation != ProjectionOperation::Upsert
                || observation.entity.kind != input.snapshot.entity_kind
                || observation.source_authority != SourceAuthority::Execution
                || observation.source_completeness != SourceCompleteness::PollBounded
                || observation.source_sequence.is_some()
                || observation.poll_interval_ms != Some(input.poll_interval_ms)
                || observation.capability_snapshot_id != input.catalogue_digest
        })
    {
        return Err(StoreError::InvalidManagerProjectionSnapshot);
    }
    Ok(())
}

fn validate_existing_snapshot_commit(
    row: &sqlx::postgres::PgRow,
    input: &ManagerSnapshotCommitInput,
) -> Result<(), StoreError> {
    if row.try_get::<String, _>("snapshot_id")? != input.snapshot.snapshot_id.as_str()
        || row.try_get::<String, _>("profile_id")? != input.profile_id
        || row.try_get::<String, _>("entity_kind")? != input.snapshot.entity_kind.as_str()
        || row.try_get::<String, _>("source_input_digest")? != input.source_input_digest
        || row.try_get::<String, _>("catalogue_digest")? != input.catalogue_digest
        || required_usize(row.try_get("expected_count")?)? != input.snapshot.expected_count
    {
        return Err(StoreError::ManagerProjectionCommitCollision);
    }
    Ok(())
}

fn snapshot_commit_receipt(
    row: &sqlx::postgres::PgRow,
    input: &ManagerSnapshotCommitInput,
    already_durable: bool,
) -> Result<ManagerSnapshotCommitReceipt, StoreError> {
    Ok(ManagerSnapshotCommitReceipt {
        snapshot_id: input.snapshot.snapshot_id.clone(),
        entity_kind: input.snapshot.entity_kind,
        applied_count: required_usize(row.try_get("applied_count")?)?,
        removed_count: required_usize(row.try_get("removed_count")?)?,
        state_digest: row.try_get("state_digest")?,
        already_durable,
    })
}

fn validate_cycle_input(
    scope: &ProjectionScope,
    input: &ManagerCycleCommitInput,
) -> Result<(), StoreError> {
    if !profile_matches(&scope.environment, &input.profile_id)
        || !valid_digest(&input.catalogue_digest)
        || !valid_digest(&input.source_input_digest)
        || input.feed_count != 13
        || input.record_count > 80_000
        || !(250..=60_000).contains(&input.poll_interval_ms)
    {
        return Err(StoreError::InvalidManagerProjectionCycle);
    }
    Ok(())
}

fn manager_cycle_observation(
    input: &ManagerCycleCommitInput,
    state_digest: &str,
) -> Result<ProjectionObservation, StoreError> {
    let ingestion_digest = canonical_digest(&(
        input.cycle_id.as_str(),
        input.profile_id.as_str(),
        input.catalogue_digest.as_str(),
        input.source_input_digest.as_str(),
    ))?;
    Ok(ProjectionObservation {
        ingestion_id: CanonicalId::parse(format!(
            "n26-cycle-{}",
            &ingestion_digest.trim_start_matches("sha256:")[..32]
        ))?,
        entity: ProjectionEntityKey {
            kind: ProjectionEntityKind::Runtime,
            entity_id: CanonicalId::parse("manager-projection-cycle")?,
        },
        source_authority: SourceAuthority::Execution,
        as_of: Some(input.source_read_at),
        source_read_at: input.source_read_at,
        source_cursor: None,
        source_sequence: None,
        source_sequence_semantics: SourceSequenceSemantics::PerEntityContiguous,
        operation: ProjectionOperation::Upsert,
        source_completeness: SourceCompleteness::PollBounded,
        poll_interval_ms: Some(input.poll_interval_ms),
        adapter_version: "portal.execution.manager-projection.manager-v2.runtime.v6".to_owned(),
        capability_snapshot_id: input.catalogue_digest.clone(),
        payload: serde_json::json!({
            "delta_kind": "PORTAL_PROJECTION_DELTA",
            "profile_id": input.profile_id,
            "cycle_id": input.cycle_id.as_str(),
            "state_digest": state_digest,
            "fact_count": input.record_count,
            "source_input_digest": input.source_input_digest,
        }),
    })
}

fn tombstone_observation(
    input: &ManagerSnapshotCommitInput,
    entity_id: String,
) -> Result<ProjectionObservation, StoreError> {
    let digest = canonical_digest(&(
        input.cycle_id.as_str(),
        input.snapshot.entity_kind.as_str(),
        &entity_id,
        "DELETE",
    ))?;
    Ok(ProjectionObservation {
        ingestion_id: CanonicalId::parse(format!(
            "n24-delete-{}",
            digest.trim_start_matches("sha256:")
        ))?,
        entity: ProjectionEntityKey {
            kind: input.snapshot.entity_kind,
            entity_id: CanonicalId::parse(entity_id)?,
        },
        source_authority: SourceAuthority::Execution,
        as_of: Some(input.source_read_at),
        source_read_at: input.source_read_at,
        source_cursor: Some(SourceCursor {
            event_ts: input.source_read_at,
            created_at: input.source_read_at,
            event_id: input.cycle_id.clone(),
        }),
        source_sequence: None,
        source_sequence_semantics: SourceSequenceSemantics::PerEntityContiguous,
        operation: ProjectionOperation::Delete,
        source_completeness: SourceCompleteness::PollBounded,
        poll_interval_ms: Some(input.poll_interval_ms),
        adapter_version: "portal.execution.manager-projection.manager-v2.runtime.v6".to_owned(),
        capability_snapshot_id: input.catalogue_digest.clone(),
        payload: serde_json::json!({
            "change_label": "PORTAL_PROJECTION_DELTA",
            "tombstone": true,
        }),
    })
}

/// Entities for the semantic state digest only. `semantic_state_digest` reads the payload DIGEST column and
/// never the payload, so the jsonb payload is not fetched (it is the bulk of the bytes); the digest is
/// byte-identical to the one over fully loaded entities (test `light_entities_digest_equals_full_entities_digest`).
async fn load_digest_entities_tx(
    transaction: &mut Transaction<'_, Postgres>,
    epoch_id: Uuid,
) -> Result<Vec<projection_core::ProjectedEntity>, StoreError> {
    let mut rows = sqlx::query(
        "SELECT epoch_id,projection_sequence,entity_kind,entity_id,source_authority,as_of,source_read_at,
                projected_at,source_event_ts,source_created_at,source_event_id,source_sequence,
                source_sequence_semantics,source_completeness,poll_interval_ms,adapter_version,
                capability_snapshot_id,payload_digest,'null'::jsonb AS payload
         FROM portal_projection.entities
         WHERE epoch_id=$1 ORDER BY entity_kind,entity_id LIMIT 80001",
    )
    .bind(epoch_id)
    .fetch(&mut **transaction);
    let mut entities = Vec::new();
    while let Some(row) = rows.try_next().await? {
        if entities.len() == MAXIMUM_MANAGER_RECORDS {
            return Err(StoreError::InvalidManagerProjectionSnapshot);
        }
        entities.push(super::row_to_entity(&row)?);
    }
    Ok(entities)
}

async fn load_entities_of_kind_tx(
    transaction: &mut Transaction<'_, Postgres>,
    epoch_id: Uuid,
    kind: &str,
) -> Result<Vec<projection_core::ProjectedEntity>, StoreError> {
    let mut rows = sqlx::query(
        "SELECT * FROM portal_projection.entities
         WHERE epoch_id=$1 AND entity_kind=$2 ORDER BY entity_id LIMIT 80001",
    )
    .bind(epoch_id)
    .bind(kind)
    .fetch(&mut **transaction);
    let mut entities = Vec::new();
    while let Some(row) = rows.try_next().await? {
        if entities.len() == MAXIMUM_MANAGER_RECORDS {
            return Err(StoreError::InvalidManagerProjectionSnapshot);
        }
        entities.push(super::row_to_entity(&row)?);
    }
    Ok(entities)
}

fn lease_grant(
    scope: &ProjectionScope,
    epoch_id: Uuid,
    lease_id: Uuid,
    fencing_token: u64,
    expires_at: DateTime<Utc>,
) -> ManagerProjectionLeaseGrant {
    ManagerProjectionLeaseGrant {
        scope: scope.clone(),
        epoch_id,
        lease_id,
        fencing_token,
        expires_at,
    }
}

fn profile_matches(environment: &str, profile_id: &str) -> bool {
    matches!(
        (environment, profile_id),
        ("paper", "PAPER_BINANCE_USDM" | "PAPER_OKX_SWAP")
            | ("sandbox", "SANDBOX_BINANCE_USDM")
            | ("live", "LIVE_BINANCE_USDM")
            | ("paper", "PAPER_OKX_SWAP")
    )
}

fn valid_digest(value: &str) -> bool {
    value.strip_prefix("sha256:").is_some_and(|hex| {
        hex.len() == 64
            && hex
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    })
}

fn required_fence(value: i64) -> Result<u64, StoreError> {
    u64::try_from(value)
        .ok()
        .filter(|value| *value > 0)
        .ok_or(StoreError::InvalidManagerProjectionLease)
}

fn required_usize(value: i64) -> Result<usize, StoreError> {
    usize::try_from(value).map_err(|_| StoreError::NumericOverflow)
}

fn parse_epoch_status(value: &str) -> Result<projection_core::ProjectionEpochStatus, StoreError> {
    match value {
        "BUILDING" => Ok(projection_core::ProjectionEpochStatus::Building),
        "ACTIVE" => Ok(projection_core::ProjectionEpochStatus::Active),
        _ => Err(StoreError::PersistedVocabulary),
    }
}
