#![forbid(unsafe_code)]

//! N24 durable projection contract for the current Manager-v2 source.
//!
//! The crate owns only deterministic conversion of already authenticated,
//! catalogue-bound Manager records into Portal projection snapshots. It never
//! opens a connection, selects a profile, reads Trading System storage or
//! promotes an epoch. Poll-derived changes are explicitly Portal-owned deltas;
//! no owner event sequence is invented.

use std::{
    cmp::Ordering,
    collections::{BTreeMap, BTreeSet},
    sync::Arc,
};

use chrono::{DateTime, Utc};
use execution_contracts::{CanonicalId, SourceAuthority, SourceCompleteness, SourceCursor};
use manager_v2_contract::{
    CataloguedRelation, Completeness, Freshness, ManagerCatalogue, ManagerMeta, ManagerRecord,
    ManagerValue, ProjectionKind,
};
use projection_core::{
    canonical_digest, canonical_digest_of_values, ProjectionEntityKey, ProjectionEntityKind,
    ProjectionObservation, ProjectionSnapshot, SnapshotCompleteness, SourceSequenceSemantics,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest as _, Sha256};
use thiserror::Error;

pub mod economic_draft;
pub mod manager_economic_draft;
mod materialization;
pub mod pm_registry_draft;
pub mod target_catalogue;

pub use materialization::{
    bounded_json_bytes, checked_json_byte_copies, checked_json_byte_sum,
    ManagerMaterializationError, ManagerMaterializationLimits,
};

pub const MANAGER_PROJECTION_SCHEMA_VERSION: &str = "portal.execution.manager-projection.v2";
pub const MANAGER_PROJECTION_ADAPTER_VERSION: &str =
    "portal.execution.manager-projection.manager-v2.runtime.v6";
pub const PORTAL_PROJECTION_DELTA: &str = "PORTAL_PROJECTION_DELTA";
pub const DEFAULT_POLL_INTERVAL_MS: i64 = 2_000;
pub const MAXIMUM_FEED_RECORDS: usize = 20_000;
pub const MAXIMUM_CYCLE_RECORDS: usize = 80_000;
/// Absolute ceiling of source pages per feed (200 rows each); the worker's configured limit
/// (`EDGE_MANAGER_PROJECTION_MAXIMUM_FEED_PAGES`, default 400) is validated against it.
pub const MAXIMUM_FEED_PAGES: usize = 1_000;

/// Exact Manager profile bound by deployment configuration.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ManagerProjectionProfile {
    Paper,
    Sandbox,
    Live,
    /// `PAPER_OKX_SWAP`: environment `paper`, venue OKX. Added without changing the three
    /// Binance variants above.
    PaperOkx,
}

impl ManagerProjectionProfile {
    #[must_use]
    pub const fn environment(self) -> &'static str {
        match self {
            Self::Paper | Self::PaperOkx => "paper",
            Self::Sandbox => "sandbox",
            Self::Live => "live",
        }
    }

    /// Venue spelling a visible `venue` marker must carry for this profile.
    #[must_use]
    pub const fn venue(self) -> &'static str {
        match self {
            Self::PaperOkx => "OKX",
            Self::Paper | Self::Sandbox | Self::Live => "BINANCE",
        }
    }

    #[must_use]
    pub const fn profile_id(self) -> &'static str {
        match self {
            Self::Paper => "PAPER_BINANCE_USDM",
            Self::Sandbox => "SANDBOX_BINANCE_USDM",
            Self::Live => "LIVE_BINANCE_USDM",
            Self::PaperOkx => "PAPER_OKX_SWAP",
        }
    }

    /// Resolves only the four deployment-bound Manager profiles.
    ///
    /// # Errors
    ///
    /// Rejects cross-environment or caller-selected profile aliases.
    pub fn from_binding(environment: &str, profile_id: &str) -> Result<Self, ProjectionMapError> {
        match (environment, profile_id) {
            ("paper", "PAPER_BINANCE_USDM") => Ok(Self::Paper),
            ("sandbox", "SANDBOX_BINANCE_USDM") => Ok(Self::Sandbox),
            ("live", "LIVE_BINANCE_USDM") => Ok(Self::Live),
            ("paper", "PAPER_OKX_SWAP") => Ok(Self::PaperOkx),
            _ => Err(ProjectionMapError::ProfileBindingMismatch),
        }
    }
}

/// P4-E ingestion cadence class. Every current-source feed belongs to exactly
/// one class, while a projection epoch still remains a complete, atomic view.
/// The worker may refresh classes independently only after it has a complete
/// cached baseline; it never publishes a partial projection as a new truth.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum FeedClass {
    /// Orders, fills and the observed domain-event journal.
    Transactional,
    /// Positions, accounts, balances, reservations and reconciliation state.
    AccountState,
    /// Deployment, policy, portfolio, allocation and risk configuration.
    Metadata,
}

impl FeedClass {
    pub const ALL: [Self; 3] = [Self::Transactional, Self::AccountState, Self::Metadata];
}

/// The only current-source feeds allowed to populate N24 projection state.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
pub struct ManagerProjectionFeed {
    pub feed_id: &'static str,
    pub entity_kind: ProjectionEntityKind,
    pub source: ManagerProjectionSource,
    pub class: FeedClass,
}

impl ManagerProjectionFeed {
    /// A catalogue-valid record must also belong to this exact source feed.
    /// This does not establish profile scope or snapshot authority.
    ///
    /// # Errors
    /// Returns [`ProjectionMapError::RelationBindingMismatch`] on mismatch.
    pub fn validate_record_relation(
        self,
        record: &ManagerRecord,
    ) -> Result<(), ProjectionMapError> {
        let expected = self.source.relation_id().split_once('.');
        if expected != Some((record.relation().schema(), record.relation().relation())) {
            return Err(ProjectionMapError::RelationBindingMismatch);
        }
        Ok(())
    }

    /// Reject contradictory owner-declared profile markers when those cells
    /// are visible. Hidden markers and fixed context are not scope proof.
    ///
    /// # Errors
    /// Returns [`ProjectionMapError::ProfileBindingMismatch`] for a visible
    /// marker inconsistent with the existing deployment-bound profile.
    pub fn validate_visible_profile_markers(
        self,
        profile: ManagerProjectionProfile,
        relation: &CataloguedRelation,
        record: &ManagerRecord,
    ) -> Result<(), ProjectionMapError> {
        self.validate_record_relation(record)?;
        if relation.id() != record.relation() {
            return Err(ProjectionMapError::RelationBindingMismatch);
        }
        validate_visible_markers(profile, relation.profile_columns(), record.fields())
    }
}

fn validate_visible_markers(
    profile: ManagerProjectionProfile,
    declared: &[String],
    fields: &BTreeMap<String, ManagerValue>,
) -> Result<(), ProjectionMapError> {
    for marker in declared {
        let expected = match marker.as_str() {
            "profile_id" => profile.profile_id(),
            "mode" | "environment" => profile.environment(),
            "venue" => profile.venue(),
            _ => return Err(ProjectionMapError::ProfileBindingMismatch),
        };
        if let Some(value) = fields.get(marker) {
            if !matches!(value, ManagerValue::Text(actual) if actual == expected) {
                return Err(ProjectionMapError::ProfileBindingMismatch);
            }
        }
    }
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(tag = "kind", content = "value", rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ManagerProjectionSource {
    Named(ProjectionKind),
    Relation(&'static str),
}

impl ManagerProjectionSource {
    /// The Manager owner's published backing relation for each named feed.
    #[must_use]
    pub const fn relation_id(self) -> &'static str {
        match self {
            Self::Relation(relation) => relation,
            Self::Named(ProjectionKind::Portfolio) => "public.portfolios",
            Self::Named(ProjectionKind::Account) => "public.accounts",
            Self::Named(ProjectionKind::Order) => "public.orders",
            Self::Named(ProjectionKind::Fill) => "public.fills",
            Self::Named(ProjectionKind::Position) => "public.positions_v2",
            Self::Named(ProjectionKind::Reconciliation) => "public.reconciliation_findings",
            Self::Named(ProjectionKind::CommandJournal) => "public.command_journal",
        }
    }
}

/// Retention window of the accumulating feeds (owner decision 2026-11-25): rows older than the window are
/// not projected (full history stays in the source tables and in the live relation reads). Per feed, the
/// source column that carries the row time (OKX relation catalogue: `domain_events.event_ts`, `fills.trade_time`,
/// `orders.updated_at`) and, for orders, the terminal statuses that may leave the window: an order whose status
/// is not known to be terminal is always kept, so a resting order is never dropped for being quiet.
pub const ORDER_TERMINAL_STATUSES: [&str; 5] =
    ["FILLED", "CANCELED", "REJECTED", "RISK_REJECTED", "EXPIRED"];

/// The windowed feeds: `(feed_id, time column, terminal-status gate)`.
const WINDOWED_FEEDS: [(&str, &str, bool); 3] = [
    ("relation.domain_events", "event_ts", false),
    ("manager.fill", "trade_time", false),
    ("manager.order", "updated_at", true),
];

/// True when `fields` of a record of `feed_id` fall outside the window that starts at `cutoff`.
/// Fails open: a missing or non-timestamp time column, or an unknown feed, is never outside the window.
#[must_use]
pub fn outside_retention_window(
    feed_id: &str,
    fields: &BTreeMap<String, ManagerValue>,
    cutoff: DateTime<Utc>,
) -> bool {
    let Some((_, column, terminal_only)) = WINDOWED_FEEDS.iter().find(|(id, _, _)| *id == feed_id)
    else {
        return false;
    };
    let Some(ManagerValue::Timestamp(at)) = fields.get(*column) else {
        return false;
    };
    if *at >= cutoff {
        return false;
    }
    if *terminal_only {
        return matches!(fields.get("status"), Some(ManagerValue::Text(status))
            if ORDER_TERMINAL_STATUSES.contains(&status.as_str()));
    }
    true
}

/// The same predicate as [`outside_retention_window`], evaluated on the fields exactly as they are STORED in
/// a projection entity payload (`payload["fields"]`, each value serialized as `{"kind", "value"}`). The store
/// uses it as the absence proof: a prior entity may vanish from a poll under a retention window only if its
/// own stored fields are outside that window. Fails closed for the proof: anything unparsable is "not outside".
#[must_use]
pub fn outside_retention_window_stored(
    feed_id: &str,
    stored_fields: &Value,
    cutoff: DateTime<Utc>,
) -> bool {
    let Some((_, column, terminal_only)) = WINDOWED_FEEDS.iter().find(|(id, _, _)| *id == feed_id)
    else {
        return false;
    };
    let typed = |name: &str, kind: &str| -> Option<&Value> {
        let cell = stored_fields.get(name)?;
        (cell.get("kind")?.as_str()? == kind)
            .then(|| cell.get("value"))
            .flatten()
    };
    let Some(at) = typed(column, "TIMESTAMP")
        .and_then(Value::as_str)
        .and_then(|text| DateTime::parse_from_rfc3339(text).ok())
        .map(|at| at.with_timezone(&Utc))
    else {
        return false;
    };
    if at >= cutoff {
        return false;
    }
    if *terminal_only {
        return typed("status", "TEXT")
            .and_then(Value::as_str)
            .is_some_and(|status| ORDER_TERMINAL_STATUSES.contains(&status));
    }
    true
}

/// Refuse a complete worker cycle unless every feed has a catalogued source.
/// This does not certify the scope, freshness or completeness of that source.
///
/// # Errors
/// Returns [`ProjectionMapError::MissingCatalogueFeed`] for any missing feed.
pub fn validate_catalogue_for_complete_cycle(
    catalogue: &ManagerCatalogue,
) -> Result<(), ProjectionMapError> {
    for feed in FEEDS {
        let (schema, relation) = feed
            .source
            .relation_id()
            .split_once('.')
            .ok_or(ProjectionMapError::MissingCatalogueFeed)?;
        if catalogue.relation(schema, relation).is_none() {
            return Err(ProjectionMapError::MissingCatalogueFeed);
        }
    }
    Ok(())
}

/// Current, source-as-is feed set. Named projections provide the cross-profile
/// backbone. The additional relations are bounded operational/current-state
/// sources that the owner already publishes for every admitted profile.
///
/// Historical snapshot/session tables are deliberately absent: Manager-v2
/// serves them oldest-first without a snapshot token, latest-window selector
/// or incremental watermark. Periodically full-scanning those relations would
/// be both incorrect at page boundaries and unbounded as history grows.
pub const FEEDS: [ManagerProjectionFeed; 13] = [
    ManagerProjectionFeed {
        feed_id: "manager.order",
        entity_kind: ProjectionEntityKind::Order,
        source: ManagerProjectionSource::Named(ProjectionKind::Order),
        class: FeedClass::Transactional,
    },
    ManagerProjectionFeed {
        feed_id: "manager.fill",
        entity_kind: ProjectionEntityKind::Fill,
        source: ManagerProjectionSource::Named(ProjectionKind::Fill),
        class: FeedClass::Transactional,
    },
    ManagerProjectionFeed {
        feed_id: "manager.position",
        entity_kind: ProjectionEntityKind::Position,
        source: ManagerProjectionSource::Named(ProjectionKind::Position),
        class: FeedClass::AccountState,
    },
    ManagerProjectionFeed {
        feed_id: "manager.account",
        entity_kind: ProjectionEntityKind::Account,
        source: ManagerProjectionSource::Named(ProjectionKind::Account),
        class: FeedClass::AccountState,
    },
    ManagerProjectionFeed {
        feed_id: "manager.reconciliation",
        entity_kind: ProjectionEntityKind::Reconciliation,
        source: ManagerProjectionSource::Named(ProjectionKind::Reconciliation),
        class: FeedClass::AccountState,
    },
    ManagerProjectionFeed {
        feed_id: "manager.portfolio",
        entity_kind: ProjectionEntityKind::Performance,
        source: ManagerProjectionSource::Named(ProjectionKind::Portfolio),
        class: FeedClass::Metadata,
    },
    ManagerProjectionFeed {
        feed_id: "relation.strategy_deployments",
        entity_kind: ProjectionEntityKind::Runtime,
        source: ManagerProjectionSource::Relation("public.strategy_deployments"),
        class: FeedClass::Metadata,
    },
    ManagerProjectionFeed {
        feed_id: "relation.account_balances",
        entity_kind: ProjectionEntityKind::Account,
        source: ManagerProjectionSource::Relation("public.account_balances"),
        class: FeedClass::AccountState,
    },
    ManagerProjectionFeed {
        feed_id: "relation.account_policies",
        entity_kind: ProjectionEntityKind::Account,
        source: ManagerProjectionSource::Relation("public.account_policies"),
        class: FeedClass::Metadata,
    },
    ManagerProjectionFeed {
        feed_id: "relation.account_reservations",
        entity_kind: ProjectionEntityKind::Account,
        source: ManagerProjectionSource::Relation("public.account_reservations"),
        class: FeedClass::AccountState,
    },
    ManagerProjectionFeed {
        feed_id: "relation.portfolio_allocations",
        entity_kind: ProjectionEntityKind::Performance,
        source: ManagerProjectionSource::Relation("public.portfolio_allocations"),
        class: FeedClass::Metadata,
    },
    ManagerProjectionFeed {
        feed_id: "relation.risk_profiles",
        entity_kind: ProjectionEntityKind::Runtime,
        source: ManagerProjectionSource::Relation("public.risk_profiles"),
        class: FeedClass::Metadata,
    },
    ManagerProjectionFeed {
        feed_id: "relation.domain_events",
        entity_kind: ProjectionEntityKind::Event,
        source: ManagerProjectionSource::Relation("public.domain_events"),
        class: FeedClass::Transactional,
    },
];

/// Redacted, stable projection fact derived from one Manager record. The
/// source opaque record token is deliberately ignored: Manager-v2 publishes
/// it as a five-minute retrieval cursor, not a durable entity identifier.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManagerProjectionFact {
    source_key_digest: String,
    relation_id: String,
    fields: Value,
}

fn logical_fact_json_bytes<T: Serialize + ?Sized>(
    source_key_digest: &str,
    relation_id: &str,
    fields: &T,
) -> Result<usize, ManagerMaterializationError> {
    #[derive(Serialize)]
    struct BorrowedFact<'a, T: Serialize + ?Sized> {
        source_key_digest: &'a str,
        relation_id: &'a str,
        fields: &'a T,
    }
    bounded_json_bytes(
        &BorrowedFact {
            source_key_digest,
            relation_id,
            fields,
        },
        usize::MAX,
    )
}

impl ManagerProjectionFact {
    /// Predicts full source-fact JSON bytes without copying record fields.
    /// A fixed 71-byte safe-ASCII digest placeholder has the same JSON length
    /// as every actual `sha256:` digest. This is sizing only, not validation of
    /// the record's catalogue binding or an observation/SQL/heap/RSS bound.
    ///
    /// # Errors
    /// Rejects serialization failure or byte-count overflow.
    pub fn record_logical_json_bytes(
        record: &ManagerRecord,
    ) -> Result<usize, ManagerMaterializationError> {
        let relation_id = format!(
            "{}.{}",
            record.relation().schema(),
            record.relation().relation()
        );
        logical_fact_json_bytes(
            "sha256:0000000000000000000000000000000000000000000000000000000000000000",
            &relation_id,
            record.fields(),
        )
    }

    /// Counts source fields before the existing owned JSON conversion.
    /// Identity/envelope overhead is included separately in `logical_json_bytes`.
    ///
    /// # Errors
    /// Rejects oversized fields, byte overflow or the existing mapping errors.
    pub fn from_record_with_limits(
        record: &ManagerRecord,
        relation: &CataloguedRelation,
        limits: &ManagerMaterializationLimits,
    ) -> Result<Self, ProjectionMapError> {
        limits.check_record_json_bytes(record.fields())?;
        Self::from_record(record, relation)
    }

    /// Counts the complete fact wrapper JSON through borrowed fields only.
    /// This is not heap/RSS accounting; array/container metadata is excluded.
    ///
    /// # Errors
    /// Rejects serialization failure or byte-count overflow.
    pub fn logical_json_bytes(&self) -> Result<usize, ManagerMaterializationError> {
        logical_fact_json_bytes(&self.source_key_digest, &self.relation_id, &self.fields)
    }

    /// Converts one contract-validated Manager record using the exact key
    /// columns published by its catalogue relation. No opaque retrieval token
    /// is persisted or used as identity.
    ///
    /// # Errors
    ///
    /// Rejects serialization drift or an invalid relation identifier.
    pub fn from_record(
        record: &ManagerRecord,
        relation: &CataloguedRelation,
    ) -> Result<Self, ProjectionMapError> {
        let relation_id = format!(
            "{}.{}",
            record.relation().schema(),
            record.relation().relation()
        );
        if relation.id() != record.relation() || relation.key().columns().is_empty() {
            return Err(ProjectionMapError::RelationBindingMismatch);
        }
        let fields =
            serde_json::to_value(record.fields()).map_err(|_| ProjectionMapError::Serialization)?;
        let field_object = fields
            .as_object()
            .ok_or(ProjectionMapError::FieldsMustBeObject)?;
        let stable_key = relation
            .key()
            .columns()
            .iter()
            .map(|column| {
                field_object
                    .get(column)
                    .map(|value| json!({"column": column, "value": value}))
                    .ok_or(ProjectionMapError::RelationBindingMismatch)
            })
            .collect::<Result<Vec<_>, _>>()?;
        Ok(Self {
            source_key_digest: canonical_digest(&(relation_id.as_str(), stable_key))?,
            relation_id,
            fields,
        })
    }

    /// Test/adapter constructor that still hashes the supplied source key.
    ///
    /// # Errors
    ///
    /// Rejects non-object fields, empty keys and unsafe relation identifiers.
    pub fn new(
        relation_id: &str,
        source_key: &[u8],
        fields: Value,
    ) -> Result<Self, ProjectionMapError> {
        if source_key.is_empty() || !valid_relation_id(relation_id) {
            return Err(ProjectionMapError::InvalidFact);
        }
        if !fields.is_object() {
            return Err(ProjectionMapError::FieldsMustBeObject);
        }
        Ok(Self {
            source_key_digest: sha256(source_key),
            relation_id: relation_id.to_owned(),
            fields,
        })
    }
}

/// Per-feed bounded guard for repeated stable source keys across page reads.
/// It does not deduplicate records or prove that a source scan omitted none.
#[derive(Debug, Default)]
pub struct ManagerFeedKeyGuard {
    keys: BTreeSet<[u8; 71]>,
}

impl ManagerFeedKeyGuard {
    /// Rejects a repeated identity before a worker publishes a candidate feed.
    ///
    /// # Errors
    /// Rejects a repeated or malformed stable digest, or the feed record bound.
    pub fn admit(&mut self, fact: &ManagerProjectionFact) -> Result<(), ProjectionMapError> {
        let key: [u8; 71] = fact
            .source_key_digest
            .as_bytes()
            .try_into()
            .map_err(|_| ProjectionMapError::InvalidFact)?;
        if !fact.source_key_digest.starts_with("sha256:") {
            return Err(ProjectionMapError::InvalidFact);
        }
        if self.keys.contains(&key) {
            return Err(ProjectionMapError::DuplicateSourceKey);
        }
        if self.keys.len() >= MAXIMUM_FEED_RECORDS {
            return Err(ProjectionMapError::UnsafeBound);
        }
        self.keys.insert(key);
        Ok(())
    }
}

/// One fully collected, bounded Manager feed. Pagination is completed by the
/// transport adapter before this value can be admitted to a cycle.
#[derive(Debug, Clone)]
pub struct ManagerFeedSnapshot {
    pub feed: ManagerProjectionFeed,
    pub profile: ManagerProjectionProfile,
    pub catalogue_digest: String,
    pub as_of: DateTime<Utc>,
    pub source_read_at: DateTime<Utc>,
    /// The cadence that actually refreshed this feed. It is carried through
    /// to its entity-kind snapshot; a fast transactional refresh must never
    /// make cached metadata appear to have been polled just as fast.
    pub poll_interval_ms: i64,
    pub completeness: Completeness,
    pub page_count: usize,
    /// Shared: cloning a feed snapshot (cache coexistence, `complete_cycle`) does not copy the facts.
    pub facts: Arc<Vec<ManagerProjectionFact>>,
    pub source_snapshot: Option<manager_v2_contract::s1::SourceSnapshot>,
}

impl ManagerFeedSnapshot {
    /// Sums full fact-wrapper JSON bytes without cloning the facts/payloads.
    /// Feed metadata and vector/allocator overhead are deliberately excluded.
    ///
    /// # Errors
    /// Rejects serialization failure or byte-count overflow.
    pub fn fact_json_bytes(&self) -> Result<usize, ManagerMaterializationError> {
        self.facts.iter().try_fold(0, |bytes, fact| {
            checked_json_byte_sum(bytes, fact.logical_json_bytes()?)
        })
    }

    /// Builds metadata directly from an authenticated Manager response.
    ///
    /// # Errors
    ///
    /// Rejects profile/catalogue mismatch before any fact is projected.
    pub fn from_manager_meta(
        feed: ManagerProjectionFeed,
        expected_profile: ManagerProjectionProfile,
        meta: &ManagerMeta,
        source_read_at: DateTime<Utc>,
        poll_interval_ms: i64,
        page_count: usize,
        facts: Vec<ManagerProjectionFact>,
    ) -> Result<Self, ProjectionMapError> {
        if meta.profile_id() != expected_profile.profile_id()
            || !(250..=60_000).contains(&poll_interval_ms)
        {
            return Err(ProjectionMapError::ProfileBindingMismatch);
        }
        // This snapshot cannot carry the owner's freshness enum. Reject a
        // non-fresh terminal page rather than replacing its quality with the
        // local response time. The transport also validates every prior page.
        if meta.freshness() != Freshness::Fresh {
            return Err(ProjectionMapError::InvalidFeed);
        }
        Ok(Self {
            feed,
            profile: expected_profile,
            catalogue_digest: meta.catalogue_sha256().as_str().to_owned(),
            as_of: meta.as_of(),
            source_read_at,
            poll_interval_ms,
            completeness: meta.completeness(),
            page_count,
            facts: Arc::new(facts),
            source_snapshot: meta.source_snapshot().cloned(),
        })
    }
}

/// Complete immutable input for one profile polling cycle.
#[derive(Debug, Clone)]
pub struct ManagerProjectionCycle {
    pub profile: ManagerProjectionProfile,
    pub catalogue_digest: String,
    pub poll_interval_ms: i64,
    pub feeds: Vec<ManagerFeedSnapshot>,
}

impl ManagerProjectionCycle {
    /// Sums all full fact-wrapper JSON bytes without cloning any payload.
    /// Cycle/feed metadata and vector/allocator overhead are excluded.
    ///
    /// # Errors
    /// Rejects serialization failure or byte-count overflow.
    pub fn fact_json_bytes(&self) -> Result<usize, ManagerMaterializationError> {
        self.feeds.iter().try_fold(0, |bytes, feed| {
            checked_json_byte_sum(bytes, feed.fact_json_bytes()?)
        })
    }
}

#[derive(Debug, Clone)]
pub struct BuiltProjectionCycle {
    pub cycle_id: CanonicalId,
    pub profile: ManagerProjectionProfile,
    pub catalogue_digest: String,
    pub snapshots: Vec<ProjectionSnapshot>,
    pub feed_count: usize,
    pub record_count: usize,
    pub source_read_at: DateTime<Utc>,
    /// Exact cadence per entity-kind snapshot. A composite kind takes the
    /// slowest contributing feed interval so its freshness claim is never
    /// stronger than the source data it contains.
    pub snapshot_poll_intervals: BTreeMap<ProjectionEntityKind, i64>,
    /// The oldest source read contributing to each entity-kind snapshot.
    /// Entity-level freshness must not borrow a newer timestamp from another
    /// cadence class in the same aggregate cycle.
    pub snapshot_source_read_ats: BTreeMap<ProjectionEntityKind, DateTime<Utc>>,
    /// Actual successful read time for every admitted feed, including empty
    /// feeds. A deletion must use its own feed clock, not a sibling's cache age.
    pub feed_source_read_ats: BTreeMap<String, DateTime<Utc>>,
    /// The fastest cadence represented by the complete cycle. It is used only
    /// for the aggregate heartbeat; per-snapshot cadence remains exact above.
    pub poll_interval_ms: i64,
    pub state_input_digest: String,
}

impl BuiltProjectionCycle {
    /// Binds a validated view to its durable predecessor-aware occurrence.
    /// Semantic digests stay unchanged; recurrence after an intervening state
    /// gets fresh receipt/ingestion identities, not a false historical replay.
    ///
    /// # Errors
    /// Returns a contract/serialization error for an invalid identity.
    pub fn bind_durable_cycle_id(
        mut self,
        cycle_id: CanonicalId,
    ) -> Result<Self, ProjectionMapError> {
        if self.cycle_id == cycle_id {
            return Ok(self);
        }
        for snapshot in &mut self.snapshots {
            let digest = canonical_digest(&(
                cycle_id.as_str(),
                snapshot.entity_kind,
                snapshot.snapshot_id.as_str(),
            ))?;
            snapshot.snapshot_id = CanonicalId::parse(format!(
                "n24-snapshot-{}",
                digest.trim_start_matches("sha256:")
            ))?;
            for observation in &mut snapshot.observations {
                let digest = canonical_digest(&(
                    cycle_id.as_str(),
                    &observation.entity,
                    observation.ingestion_id.as_str(),
                ))?;
                observation.ingestion_id = CanonicalId::parse(format!(
                    "n24-ingest-{}",
                    digest.trim_start_matches("sha256:")
                ))?;
                if let Some(cursor) = &mut observation.source_cursor {
                    cursor.event_id = cycle_id.clone();
                }
            }
        }
        self.cycle_id = cycle_id;
        Ok(self)
    }
}

impl ManagerProjectionCycle {
    /// Validates a full source cycle and emits one combined snapshot per entity
    /// kind. Combining feed namespaces prevents complete-snapshot tombstones
    /// from deleting sibling feeds mapped to the same entity kind.
    ///
    /// # Errors
    ///
    /// Rejects missing/duplicate feeds, partial pages, mixed metadata, unsafe
    /// bounds, duplicate entities or clock regression.
    #[allow(clippy::too_many_lines)] // One auditable pass validates and seals the complete cycle.
    pub fn build(self) -> Result<BuiltProjectionCycle, ProjectionMapError> {
        if !(250..=60_000).contains(&self.poll_interval_ms)
            || !valid_digest(&self.catalogue_digest)
            || self.feeds.len() != FEEDS.len()
        {
            return Err(ProjectionMapError::InvalidCycle);
        }
        let mut seen_feeds = BTreeSet::new();
        let mut total_records = 0_usize;
        let mut source_read_at: Option<DateTime<Utc>> = None;
        let mut snapshot_poll_intervals = BTreeMap::new();
        let mut snapshot_source_read_ats = BTreeMap::new();
        let mut feed_source_read_ats = BTreeMap::new();
        // A complete source cycle must always emit all entity-kind snapshots,
        // including empty ones. Empty is a truthful source state (notably for
        // Live before its first row) and is also how removed rows become
        // durable tombstones during the reducer transaction.
        let mut observations: BTreeMap<ProjectionEntityKind, Vec<ProjectionObservation>> = FEEDS
            .iter()
            .map(|feed| (feed.entity_kind, Vec::new()))
            .collect();
        // Light index of the state-input elements: the payloads are not copied here, the element is built
        // (and dropped) only while it is hashed.
        let mut input_index: Vec<StateInputRef> = Vec::new();
        for feed in self.feeds {
            validate_feed(&feed, self.profile, &self.catalogue_digest)?;
            if !seen_feeds.insert(feed.feed.feed_id) {
                return Err(ProjectionMapError::DuplicateFeed);
            }
            feed_source_read_ats.insert(feed.feed.feed_id.to_owned(), feed.source_read_at);
            if !(250..=60_000).contains(&feed.poll_interval_ms) {
                return Err(ProjectionMapError::InvalidFeed);
            }
            let kind_poll_interval = snapshot_poll_intervals
                .entry(feed.feed.entity_kind)
                .or_insert(feed.poll_interval_ms);
            *kind_poll_interval = (*kind_poll_interval).max(feed.poll_interval_ms);
            let kind_source_read_at = snapshot_source_read_ats
                .entry(feed.feed.entity_kind)
                .or_insert(feed.source_read_at);
            *kind_source_read_at = (*kind_source_read_at).min(feed.source_read_at);
            total_records = total_records
                .checked_add(feed.facts.len())
                .ok_or(ProjectionMapError::UnsafeBound)?;
            if total_records > MAXIMUM_CYCLE_RECORDS {
                return Err(ProjectionMapError::UnsafeBound);
            }
            // A cached full view is only as fresh as its oldest constituent
            // feed. Reporting the newest read would falsely advertise a
            // transactional refresh as fresh metadata/account state.
            source_read_at = Some(source_read_at.map_or(feed.source_read_at, |current| {
                current.min(feed.source_read_at)
            }));
            for fact in feed.facts.iter() {
                let entity_id = CanonicalId::parse(format!(
                    "{}:{}",
                    feed.feed.feed_id, fact.source_key_digest
                ))?;
                let payload = json!({
                    "change_label": PORTAL_PROJECTION_DELTA,
                    "source_feed": feed.feed.feed_id,
                    "source_relation": fact.relation_id,
                    "fields": fact.fields,
                });
                let slot = observations.entry(feed.feed.entity_kind).or_default();
                input_index.push(StateInputRef {
                    feed_id: feed.feed.feed_id,
                    entity_id: entity_id.clone(),
                    poll_interval_ms: feed.poll_interval_ms,
                    kind: feed.feed.entity_kind,
                    index: slot.len(),
                });
                slot.push(ProjectionObservation {
                    ingestion_id: CanonicalId::parse("pending")?,
                    entity: ProjectionEntityKey {
                        kind: feed.feed.entity_kind,
                        entity_id,
                    },
                    source_authority: SourceAuthority::Execution,
                    as_of: Some(feed.as_of),
                    source_read_at: feed.source_read_at,
                    source_cursor: None,
                    source_sequence: None,
                    source_sequence_semantics: SourceSequenceSemantics::PerEntityContiguous,
                    operation: projection_core::ProjectionOperation::Upsert,
                    source_completeness: SourceCompleteness::PollBounded,
                    poll_interval_ms: Some(feed.poll_interval_ms),
                    adapter_version: MANAGER_PROJECTION_ADAPTER_VERSION.to_owned(),
                    capability_snapshot_id: self.catalogue_digest.clone(),
                    payload,
                });
            }
        }
        if seen_feeds != FEEDS.iter().map(|feed| feed.feed_id).collect() {
            return Err(ProjectionMapError::MissingFeed);
        }
        // `ProjectionSnapshot` is entity-kind scoped. When one kind combines
        // feeds (for example Account includes balances and account policies),
        // every observation inherits the conservative kind cadence required
        // by the store's atomic complete-snapshot validation.
        for (kind, kind_observations) in &mut observations {
            let poll_interval_ms = *snapshot_poll_intervals
                .get(kind)
                .ok_or(ProjectionMapError::InvalidCycle)?;
            for observation in kind_observations {
                observation.poll_interval_ms = Some(poll_interval_ms);
            }
        }
        let state_input_element = |input: &StateInputRef| {
            json!({
                "feed": input.feed_id,
                "entity_id": &input.entity_id,
                "poll_interval_ms": input.poll_interval_ms,
                "payload": &observations[&input.kind][input.index].payload,
            })
        };
        input_index.sort_by(|left, right| {
            let safe = |id: &str| {
                id.bytes()
                    .all(|byte| (b'#'..=b'~').contains(&byte) && byte != b'\\')
            };
            if safe(left.entity_id.as_str()) && safe(right.entity_id.as_str()) {
                let ordering = left.entity_id.as_str().cmp(right.entity_id.as_str());
                if ordering != Ordering::Equal {
                    return ordering;
                }
            }
            state_input_element(left)
                .to_string()
                .cmp(&state_input_element(right).to_string())
        });
        let state_input_digest =
            canonical_digest_of_values(input_index.iter().map(&state_input_element));
        drop(input_index);
        let source_read_at = source_read_at.ok_or(ProjectionMapError::MissingFeed)?;
        let cycle_id = CanonicalId::parse(format!(
            "n24-cycle-{}",
            state_input_digest.trim_start_matches("sha256:")
        ))?;
        let mut snapshots = Vec::new();
        for (kind, mut kind_observations) in observations {
            kind_observations.sort_by(|left, right| left.entity.cmp(&right.entity));
            let kind_input_digest =
                canonical_digest_of_values(kind_observations.iter().map(|observation| {
                    json!({
                        "entity": &observation.entity,
                        "operation": observation.operation,
                        "source_authority": observation.source_authority,
                        "source_completeness": observation.source_completeness,
                        "poll_interval_ms": observation.poll_interval_ms,
                        "adapter_version": &observation.adapter_version,
                        "capability_snapshot_id": &observation.capability_snapshot_id,
                        "payload": &observation.payload,
                    })
                }));
            for observation in &mut kind_observations {
                let observation_digest = canonical_digest(&json!({
                    "entity": &observation.entity,
                    "operation": observation.operation,
                    "source_authority": observation.source_authority,
                    "source_completeness": observation.source_completeness,
                    "poll_interval_ms": observation.poll_interval_ms,
                    "adapter_version": &observation.adapter_version,
                    "capability_snapshot_id": &observation.capability_snapshot_id,
                    "payload": &observation.payload,
                }))?;
                observation.ingestion_id = CanonicalId::parse(format!(
                    "n24-ingest-{}",
                    observation_digest.trim_start_matches("sha256:")
                ))?;
                // Global freshness is the oldest cached feed, not an ordering
                // clock for newer transactional observations. Keep the actual
                // feed read time; the content hash is only a receipt tie-breaker.
                observation.source_cursor = Some(SourceCursor {
                    event_ts: observation.source_read_at,
                    created_at: observation.source_read_at,
                    event_id: cycle_id.clone(),
                });
            }
            let snapshot_id = CanonicalId::parse(format!(
                "n24-snapshot-{}-{}",
                kind.as_str().to_ascii_lowercase(),
                kind_input_digest.trim_start_matches("sha256:")
            ))?;
            snapshots.push(ProjectionSnapshot::new(
                snapshot_id,
                kind,
                SnapshotCompleteness::Complete,
                kind_observations.len(),
                kind_observations,
            )?);
        }
        Ok(BuiltProjectionCycle {
            cycle_id,
            profile: self.profile,
            catalogue_digest: self.catalogue_digest,
            snapshots,
            feed_count: FEEDS.len(),
            record_count: total_records,
            source_read_at,
            snapshot_poll_intervals,
            snapshot_source_read_ats,
            feed_source_read_ats,
            poll_interval_ms: self.poll_interval_ms,
            state_input_digest,
        })
    }
}

/// One state-input element without its payload. The legacy order is the lexical order of the complete
/// serialized element; ordinary elements begin with a safe ASCII `entity_id` (the first key of the sorted
/// object), so distinct such ids decide that order without serializing a payload. Ids with other bytes, and
/// equal ids, fall back to comparing the serialized elements, exactly as before.
struct StateInputRef {
    feed_id: &'static str,
    entity_id: CanonicalId,
    poll_interval_ms: i64,
    kind: ProjectionEntityKind,
    index: usize,
}

// The legacy order is the lexical order of complete serialized JSON values.
// Ordinary facts begin with a safe ASCII entity_id, so distinct such IDs
// decide that same order without serializing either payload. The closing JSON
// quote sorts before every allowed byte, preserving prefix ordering. Do not
// assume map order, ASCII IDs, or uniqueness for the fallback cases.
#[cfg(test)]
fn leading_unescaped_entity_id(value: &Value) -> Option<&str> {
    let object = value.as_object()?;
    if object.keys().next()?.as_str() != "entity_id" {
        return None;
    }
    let entity_id = object.get("entity_id")?.as_str()?;
    entity_id
        .bytes()
        .all(|byte| (b'#'..=b'~').contains(&byte) && byte != b'\\')
        .then_some(entity_id)
}

#[cfg(test)]
fn compare_state_input_facts(left: &Value, right: &Value) -> Ordering {
    if let (Some(left_id), Some(right_id)) = (
        leading_unescaped_entity_id(left),
        leading_unescaped_entity_id(right),
    ) {
        let ordering = left_id.cmp(right_id);
        if ordering != Ordering::Equal {
            return ordering;
        }
    }
    left.to_string().cmp(&right.to_string())
}

fn validate_feed(
    feed: &ManagerFeedSnapshot,
    profile: ManagerProjectionProfile,
    catalogue_digest: &str,
) -> Result<(), ProjectionMapError> {
    if !FEEDS.contains(&feed.feed)
        || feed.profile != profile
        || feed.catalogue_digest != catalogue_digest
        || feed.completeness != Completeness::Complete
        || feed.page_count == 0
        || feed.page_count > MAXIMUM_FEED_PAGES
        || feed.facts.len() > MAXIMUM_FEED_RECORDS
        || feed.source_read_at < feed.as_of
        || !(250..=60_000).contains(&feed.poll_interval_ms)
    {
        return Err(ProjectionMapError::InvalidFeed);
    }
    if let ManagerProjectionSource::Relation(expected_relation) = feed.feed.source {
        if feed
            .facts
            .iter()
            .any(|fact| fact.relation_id != expected_relation)
        {
            return Err(ProjectionMapError::RelationBindingMismatch);
        }
    }
    Ok(())
}

fn valid_relation_id(value: &str) -> bool {
    let Some((schema, relation)) = value.split_once('.') else {
        return false;
    };
    let valid_part = |part: &str| {
        !part.is_empty()
            && part
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'_')
    };
    value.len() <= 128 && valid_part(schema) && valid_part(relation)
}

fn valid_digest(value: &str) -> bool {
    value.strip_prefix("sha256:").is_some_and(|hex| {
        hex.len() == 64
            && hex
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    })
}

fn sha256(input: &[u8]) -> String {
    format!("sha256:{:x}", Sha256::digest(input))
}

#[derive(Debug, Error)]
pub enum ProjectionMapError {
    #[error("Manager projection deployment profile does not match the environment")]
    ProfileBindingMismatch,
    #[error("Manager projection fact is invalid")]
    InvalidFact,
    #[error("Manager projection fields must be an object")]
    FieldsMustBeObject,
    #[error("Manager projection feed is invalid or incomplete")]
    InvalidFeed,
    #[error("Manager projection relation binding drifted")]
    RelationBindingMismatch,
    #[error("Manager projection cycle is invalid")]
    InvalidCycle,
    #[error("Manager projection feed is duplicated")]
    DuplicateFeed,
    #[error("Manager projection source key repeated within a feed")]
    DuplicateSourceKey,
    #[error("Manager projection cycle is missing a required feed")]
    MissingFeed,
    #[error("Manager catalogue does not cover the complete projection feed set")]
    MissingCatalogueFeed,
    #[error("Manager projection bound was exceeded")]
    UnsafeBound,
    #[error("Manager projection serialization failed")]
    Serialization,
    #[error(transparent)]
    Materialization(#[from] ManagerMaterializationError),
    #[error(transparent)]
    Contract(#[from] execution_contracts::ContractError),
    #[error(transparent)]
    Projection(#[from] projection_core::ProjectionError),
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone as _;
    use manager_v2_contract::{
        decode_success_for_profile, ManagerCatalogue, ManagerPayload, ManagerV2Request, PageLimit,
        RUNTIME_CONTRACT_REVISION,
    };

    fn at(seconds: i64) -> DateTime<Utc> {
        Utc.timestamp_opt(seconds, 0).single().unwrap()
    }

    fn feed_catalogue_without(omitted: Option<&str>) -> ManagerCatalogue {
        let digest = format!("sha256:{}", "a".repeat(64));
        let relations: Vec<Value> = FEEDS
            .iter()
            .map(|feed| feed.source.relation_id())
            .filter(|relation| Some(*relation) != omitted)
            .map(|relation| {
                let (schema, name) = relation.split_once('.').unwrap();
                json!({"id":{"schema":schema,"relation":name}, "kind":"TABLE",
                    "safe_columns":[{"name":"id","ordinal":1,"data_type":"text","nullable":false}],
                    "secret_cell_excluded_column_count":0,
                    "key":{"status":"PRIMARY_KEY","name":null,"columns":["id"]},
                    "profile_classification":"FIXED_PROFILE_CONTEXT", "profile_columns":[],
                    "query_status":"QUALIFIED_TS_OC_03D1"})
            })
            .collect();
        let body = serde_json::to_vec(&json!({
            "contract_version":RUNTIME_CONTRACT_REVISION,"authority":"EXECUTION_CELL",
            "profile_id":"PAPER_BINANCE_USDM","catalogue_sha256":digest,
            "availability":"AVAILABLE","freshness":"FRESH","completeness":"COMPLETE",
            "trace_id":"feed-coverage-test","as_of":"2026-09-01T00:00:00Z",
            "data":{"catalogue_revision":digest,"relation_count":relations.len(),"relations":relations}
        })).unwrap();
        let ManagerPayload::Catalogue(envelope) =
            decode_success_for_profile(&ManagerV2Request::catalogue(), &body, "PAPER_BINANCE_USDM")
                .unwrap()
        else {
            panic!("expected catalogue")
        };
        envelope.into_data()
    }

    #[test]
    fn complete_cycle_requires_every_named_and_relation_feed_before_polling() {
        assert!(validate_catalogue_for_complete_cycle(&feed_catalogue_without(None)).is_ok());
        for feed in FEEDS {
            let missing = feed_catalogue_without(Some(feed.source.relation_id()));
            assert!(
                matches!(
                    validate_catalogue_for_complete_cycle(&missing),
                    Err(ProjectionMapError::MissingCatalogueFeed)
                ),
                "{}",
                feed.feed_id
            );
        }
    }

    #[test]
    fn state_input_sort_preserves_legacy_json_order_and_digest() {
        let mut values = vec![
            json!({"entity_id":"manager.order:sha256:aaa", "payload":{"text":"wide 🍵"}}),
            json!({"entity_id":"manager.order:sha256:aa", "payload":{"value":1}}),
            json!({"entity_id":"manager.order:sha256:aaa", "payload":{"value":2}}),
            json!({"entity_id":"manager.order:sha256:aaa", "payload":{"value":1}}),
            json!({"entity_id":"quote\"backslash\\\n", "payload":{"value":1}}),
            json!({"entity_id":"Việt 😀", "payload":{"value":2}}),
            json!({"entity_id":"!prefix", "payload":{"value":3}}),
            json!({"entity_id":"", "payload":{"value":4}}),
            json!({"entity_id":null, "payload":{"value":5}}),
            json!({"aaa":"non-leading", "entity_id":"safe", "payload":{}}),
            json!({"payload":{"value":6}}),
            json!([1, 2, 3]),
        ];
        for index in 0..128 {
            values.push(json!({
                "entity_id": format!("manager.orders:sha256:{index:064x}"),
                "feed": "manager.orders",
                "payload": {"nested": [{"ordinal":index}, {"text":"\"\\Việt"}]},
                "poll_interval_ms": 2000,
            }));
        }
        values.reverse();
        let mut legacy = values.clone();
        legacy.sort_by_key(Value::to_string);
        values.sort_by(compare_state_input_facts);
        assert_eq!(values, legacy);
        assert_eq!(
            canonical_digest(&values).unwrap(),
            canonical_digest(&legacy).unwrap()
        );
    }

    #[test]
    fn state_input_comparator_matches_legacy_for_ascii_and_fallback_pairs() {
        let mut values = vec![
            json!({"entity_id":""}),
            json!({"entity_id":null}),
            json!({"entity_id":12}),
            json!({"aaa":true,"entity_id":"a"}),
            json!([1]),
            json!(null),
            json!({"entity_id":"Việt"}),
            json!({"entity_id":"😀"}),
        ];
        for code in 0_u8..=127 {
            let id = char::from(code).to_string();
            values.push(json!({"entity_id":id,"payload":{"suffix":0}}));
            values.push(json!({"entity_id":format!("{id}a"),"payload":{"suffix":1}}));
            values.push(json!({"entity_id":id,"payload":{"suffix":2}}));
        }
        for left in &values {
            for right in &values {
                assert_eq!(
                    compare_state_input_facts(left, right),
                    left.to_string().cmp(&right.to_string())
                );
            }
        }
    }

    #[test]
    fn decoded_non_fresh_metadata_never_becomes_a_current_snapshot() {
        let digest = format!("sha256:{}", "a".repeat(64));
        for (freshness, accepted) in [
            ("FRESH", true),
            ("DEGRADED", false),
            ("STALE", false),
            ("UNAVAILABLE", false),
            ("UNKNOWN", false),
        ] {
            let wire = json!({
                "contract_version": RUNTIME_CONTRACT_REVISION,
                "authority": "EXECUTION_CELL",
                "profile_id": "PAPER_BINANCE_USDM",
                "catalogue_sha256": digest,
                "availability": "AVAILABLE",
                "freshness": freshness,
                "completeness": "COMPLETE",
                "trace_id": "TEST_ONLY-quality",
                "as_of": "2026-09-01T00:00:00Z",
                "data": {
                    "catalogue_revision": digest,
                    "relation_count": 1,
                    "relations": [{
                        "id": {"schema": "public", "relation": "orders"},
                        "kind": "TABLE",
                        "safe_columns": [{"name":"id", "ordinal":1, "data_type":"text", "nullable":false}],
                        "secret_cell_excluded_column_count": 0,
                        "key": {"status":"PRIMARY_KEY", "name":null, "columns":["id"]},
                        "profile_classification": "FIXED_PROFILE_CONTEXT",
                        "profile_columns": [],
                        "query_status": "QUALIFIED_TS_OC_03D1"
                    }]
                }
            });
            let payload = decode_success_for_profile(
                &ManagerV2Request::catalogue(),
                &serde_json::to_vec(&wire).unwrap(),
                "PAPER_BINANCE_USDM",
            )
            .unwrap();
            let ManagerPayload::Catalogue(envelope) = payload else {
                panic!("expected catalogue");
            };
            let result = ManagerFeedSnapshot::from_manager_meta(
                FEEDS[0],
                ManagerProjectionProfile::Paper,
                envelope.meta(),
                at(2_000_000_000),
                DEFAULT_POLL_INTERVAL_MS,
                1,
                Vec::new(),
            );
            assert_eq!(result.is_ok(), accepted, "{freshness}");
        }
    }

    fn cycle(profile: ManagerProjectionProfile) -> ManagerProjectionCycle {
        let catalogue = format!("sha256:{}", "a".repeat(64));
        ManagerProjectionCycle {
            profile,
            catalogue_digest: catalogue.clone(),
            poll_interval_ms: DEFAULT_POLL_INTERVAL_MS,
            feeds: FEEDS
                .iter()
                .map(|feed| {
                    let relation = match feed.source {
                        ManagerProjectionSource::Relation(relation) => relation,
                        ManagerProjectionSource::Named(kind) => match kind {
                            ProjectionKind::Order => "public.orders",
                            ProjectionKind::Fill => "public.binance_fills",
                            ProjectionKind::Position => "public.positions_v2",
                            ProjectionKind::Account => "public.broker_accounts",
                            ProjectionKind::Reconciliation => "public.reconciliation_records",
                            ProjectionKind::Portfolio => "public.portfolios",
                            ProjectionKind::CommandJournal => unreachable!(),
                        },
                    };
                    ManagerFeedSnapshot {
                        feed: *feed,
                        profile,
                        catalogue_digest: catalogue.clone(),
                        as_of: at(10),
                        source_read_at: at(11),
                        poll_interval_ms: DEFAULT_POLL_INTERVAL_MS,
                        completeness: Completeness::Complete,
                        page_count: 1,
                        source_snapshot: None,
                        facts: Arc::new(vec![ManagerProjectionFact::new(
                            relation,
                            feed.feed_id.as_bytes(),
                            json!({"id": {"kind": "TEXT", "value": feed.feed_id}}),
                        )
                        .unwrap()]),
                    }
                })
                .collect(),
        }
    }

    fn catalogue_and_order_record(
        record_key: &str,
        status: &str,
    ) -> (ManagerCatalogue, ManagerRecord) {
        let digest = format!("sha256:{}", "a".repeat(64));
        let envelope = |data: Value| {
            json!({
                "contract_version": RUNTIME_CONTRACT_REVISION,
                "authority": "EXECUTION_CELL",
                "profile_id": "PAPER_BINANCE_USDM",
                "catalogue_sha256": digest,
                "availability": "AVAILABLE",
                "freshness": "FRESH",
                "completeness": "COMPLETE",
                "trace_id": "manager-projection-key-test",
                "as_of": "2026-09-01T00:00:00Z",
                "data": data,
            })
        };
        let relation = |name: &str, key_column: &str| {
            json!({
                "id": {"schema": "public", "relation": name},
                "kind": "TABLE",
                "safe_columns": [
                    {"name": key_column, "ordinal": 1, "data_type": "text", "nullable": false},
                    {"name": "status", "ordinal": 2, "data_type": "text", "nullable": false}
                ],
                "secret_cell_excluded_column_count": 0,
                "key": {"status": "PRIMARY_KEY", "name": null, "columns": [key_column]},
                "profile_classification": "FIXED_PROFILE_CONTEXT",
                "profile_columns": [],
                "query_status": "QUALIFIED_TS_OC_03D1"
            })
        };
        let catalogue_body = serde_json::to_vec(&envelope(json!({
            "catalogue_revision": digest,
            "relation_count": 2,
            "relations": [
                relation("orders", "order_id"),
                relation("fills", "fill_id")
            ]
        })))
        .unwrap();
        let ManagerPayload::Catalogue(catalogue_envelope) = decode_success_for_profile(
            &ManagerV2Request::catalogue(),
            &catalogue_body,
            "PAPER_BINANCE_USDM",
        )
        .unwrap() else {
            panic!("expected catalogue");
        };
        let catalogue = catalogue_envelope.into_data();
        let orders = catalogue.relation("public", "orders").unwrap();
        let request =
            ManagerV2Request::relation_records(orders, None, PageLimit::default()).unwrap();
        let page_body = serde_json::to_vec(&envelope(json!({
            "relation": {"schema": "public", "relation": "orders"},
            "items": [{
                "relation": {"schema": "public", "relation": "orders"},
                "record_key": record_key,
                "fields": {
                    "order_id": {"kind": "TEXT", "value": "order-42"},
                    "status": {"kind": "TEXT", "value": status}
                }
            }],
            "next_cursor": null
        })))
        .unwrap();
        let ManagerPayload::RelationRecords(records) =
            decode_success_for_profile(&request, &page_body, "PAPER_BINANCE_USDM").unwrap()
        else {
            panic!("expected relation records");
        };
        let record = records.data().items()[0].clone();
        (catalogue, record)
    }

    #[test]
    fn worker_feed_record_requires_exact_ts_backing_relation() {
        let (catalogue, order) = catalogue_and_order_record("TEST_ONLY_TOKEN", "OPEN");
        let order_feed = FEEDS
            .iter()
            .find(|feed| feed.feed_id == "manager.order")
            .unwrap();
        let fill_feed = FEEDS
            .iter()
            .find(|feed| feed.feed_id == "manager.fill")
            .unwrap();
        let balance_feed = FEEDS
            .iter()
            .find(|feed| feed.feed_id == "relation.account_balances")
            .unwrap();
        assert!(order_feed.validate_record_relation(&order).is_ok());
        assert!(order_feed
            .validate_visible_profile_markers(
                ManagerProjectionProfile::Paper,
                catalogue.relation("public", "orders").unwrap(),
                &order,
            )
            .is_ok());
        assert!(matches!(
            order_feed.validate_visible_profile_markers(
                ManagerProjectionProfile::Paper,
                catalogue.relation("public", "fills").unwrap(),
                &order,
            ),
            Err(ProjectionMapError::RelationBindingMismatch)
        ));
        assert!(matches!(
            fill_feed.validate_record_relation(&order),
            Err(ProjectionMapError::RelationBindingMismatch)
        ));
        assert!(matches!(
            balance_feed.validate_record_relation(&order),
            Err(ProjectionMapError::RelationBindingMismatch)
        ));
    }

    #[test]
    fn okx_paper_profile_binds_only_its_own_tuple_and_venue() {
        assert!(matches!(
            ManagerProjectionProfile::from_binding("paper", "PAPER_OKX_SWAP"),
            Ok(ManagerProjectionProfile::PaperOkx)
        ));
        for (environment, profile_id) in [
            ("sandbox", "PAPER_OKX_SWAP"),
            ("live", "PAPER_OKX_SWAP"),
            ("paper", "SANDBOX_OKX_SWAP"),
            ("paper", "PAPER_OKX"),
        ] {
            assert!(ManagerProjectionProfile::from_binding(environment, profile_id).is_err());
        }
        let profile = ManagerProjectionProfile::PaperOkx;
        assert_eq!(profile.environment(), "paper");
        assert_eq!(profile.profile_id(), "PAPER_OKX_SWAP");
        let markers = ["profile_id", "mode", "environment", "venue"].map(str::to_owned);
        let mut fields = BTreeMap::from([
            (
                "profile_id".to_owned(),
                ManagerValue::Text("PAPER_OKX_SWAP".to_owned()),
            ),
            ("mode".to_owned(), ManagerValue::Text("paper".to_owned())),
            (
                "environment".to_owned(),
                ManagerValue::Text("paper".to_owned()),
            ),
            ("venue".to_owned(), ManagerValue::Text("OKX".to_owned())),
        ]);
        assert!(validate_visible_markers(profile, &markers, &fields).is_ok());
        fields.insert("venue".to_owned(), ManagerValue::Text("BINANCE".to_owned()));
        assert!(validate_visible_markers(profile, &markers, &fields).is_err());
        // The Binance profiles keep refusing OKX rows.
        fields.insert("venue".to_owned(), ManagerValue::Text("OKX".to_owned()));
        fields.insert(
            "profile_id".to_owned(),
            ManagerValue::Text("PAPER_BINANCE_USDM".to_owned()),
        );
        assert!(
            validate_visible_markers(ManagerProjectionProfile::Paper, &markers, &fields).is_err()
        );
    }

    #[test]
    fn visible_markers_bind_exact_profile_mode_and_venue() {
        let markers = ["profile_id", "mode", "environment", "venue"].map(str::to_owned);
        for profile in [
            ManagerProjectionProfile::Paper,
            ManagerProjectionProfile::Sandbox,
            ManagerProjectionProfile::Live,
        ] {
            let mut fields = BTreeMap::from([
                (
                    "profile_id".to_owned(),
                    ManagerValue::Text(profile.profile_id().to_owned()),
                ),
                (
                    "mode".to_owned(),
                    ManagerValue::Text(profile.environment().to_owned()),
                ),
                (
                    "environment".to_owned(),
                    ManagerValue::Text(profile.environment().to_owned()),
                ),
                ("venue".to_owned(), ManagerValue::Text("BINANCE".to_owned())),
            ]);
            assert!(validate_visible_markers(profile, &markers, &fields).is_ok());
            for (key, invalid) in [
                ("profile_id", "PAPER_OKX"),
                ("mode", "LIVE"),
                ("environment", "other"),
                ("venue", "OKX"),
                ("venue", "binance"),
            ] {
                let prior = fields.insert(key.to_owned(), ManagerValue::Text(invalid.to_owned()));
                assert!(matches!(
                    validate_visible_markers(profile, &markers, &fields),
                    Err(ProjectionMapError::ProfileBindingMismatch)
                ));
                fields.insert(key.to_owned(), prior.unwrap());
            }
            fields.insert("venue".to_owned(), ManagerValue::Null);
            assert!(matches!(
                validate_visible_markers(profile, &markers, &fields),
                Err(ProjectionMapError::ProfileBindingMismatch)
            ));
        }
    }

    #[test]
    fn hidden_markers_and_shared_context_are_not_invented_scope_proof() {
        let markers = ["mode".to_owned(), "venue".to_owned()];
        let fields = BTreeMap::from([("venue".to_owned(), ManagerValue::Text("OKX".to_owned()))]);
        assert!(validate_visible_markers(
            ManagerProjectionProfile::Paper,
            &markers,
            &BTreeMap::new()
        )
        .is_ok());
        assert!(validate_visible_markers(ManagerProjectionProfile::Paper, &[], &fields).is_ok());
        assert!(validate_visible_markers(
            ManagerProjectionProfile::Paper,
            &["unknown".to_owned()],
            &fields
        )
        .is_err());
    }

    #[test]
    fn decoded_catalogue_and_record_enforce_visible_venue_at_worker_boundary() {
        let digest = format!("sha256:{}", "a".repeat(64));
        let envelope = |data: Value| {
            json!({
                "contract_version": RUNTIME_CONTRACT_REVISION,
                "authority": "EXECUTION_CELL", "profile_id": "PAPER_BINANCE_USDM",
                "catalogue_sha256": digest, "availability": "AVAILABLE",
                "freshness": "FRESH", "completeness": "COMPLETE",
                "trace_id": "TEST_ONLY-visible-scope", "as_of": "2026-09-01T00:00:00Z",
                "data": data,
            })
        };
        let catalogue_wire = envelope(json!({
            "catalogue_revision": digest, "relation_count": 1,
            "relations": [{
                "id": {"schema": "public", "relation": "orders"}, "kind": "TABLE",
                "safe_columns": [
                    {"name":"order_id", "ordinal":1, "data_type":"text", "nullable":false},
                    {"name":"venue", "ordinal":2, "data_type":"text", "nullable":false}
                ],
                "secret_cell_excluded_column_count": 0,
                "key": {"status":"PRIMARY_KEY", "name":null, "columns":["order_id"]},
                "profile_classification":"RELATION_PROFILE_MARKERS_PRESENT",
                "profile_columns":["venue"], "query_status":"QUALIFIED_TS_OC_03D1"
            }]
        }));
        let ManagerPayload::Catalogue(envelope_catalogue) = decode_success_for_profile(
            &ManagerV2Request::catalogue(),
            &serde_json::to_vec(&catalogue_wire).unwrap(),
            "PAPER_BINANCE_USDM",
        )
        .unwrap() else {
            panic!("expected catalogue")
        };
        let catalogue = envelope_catalogue.into_data();
        let relation = catalogue.relation("public", "orders").unwrap();
        let request =
            ManagerV2Request::relation_records(relation, None, PageLimit::default()).unwrap();
        let feed = FEEDS
            .iter()
            .find(|feed| feed.feed_id == "manager.order")
            .unwrap();
        for (venue, allowed) in [("BINANCE", true), ("OKX", false)] {
            let body = envelope(json!({
                "relation":{"schema":"public","relation":"orders"},
                "items":[{"relation":{"schema":"public","relation":"orders"},
                    "record_key":"TEST_ONLY", "fields":{
                        "order_id":{"kind":"TEXT","value":"order-42"},
                        "venue":{"kind":"TEXT","value":venue}
                    }}], "next_cursor":null
            }));
            let ManagerPayload::RelationRecords(records) = decode_success_for_profile(
                &request,
                &serde_json::to_vec(&body).unwrap(),
                "PAPER_BINANCE_USDM",
            )
            .unwrap() else {
                panic!("expected records")
            };
            assert_eq!(
                feed.validate_visible_profile_markers(
                    ManagerProjectionProfile::Paper,
                    relation,
                    &records.data().items()[0]
                )
                .is_ok(),
                allowed
            );
        }
    }

    #[test]
    fn worker_rejects_wrong_backing_relation_even_when_named_page_decodes() {
        let (catalogue, _) = catalogue_and_order_record("TEST_ONLY_TOKEN", "OPEN");
        let request = ManagerV2Request::projection(
            &catalogue,
            ProjectionKind::Fill,
            None,
            PageLimit::default(),
        )
        .unwrap();
        let wire = serde_json::to_vec(&json!({
            "contract_version": RUNTIME_CONTRACT_REVISION,
            "authority": "EXECUTION_CELL",
            "profile_id": "PAPER_BINANCE_USDM",
            "catalogue_sha256": format!("sha256:{}", "a".repeat(64)),
            "availability": "AVAILABLE", "freshness": "FRESH",
            "completeness": "COMPLETE", "trace_id": "TEST_ONLY",
            "as_of": "2026-09-01T00:00:00Z",
            "data": {"kind": "fill", "items": [{
                "relation": {"schema": "public", "relation": "orders"},
                "record_key": "TEST_ONLY_TOKEN",
                "fields": {
                    "order_id": {"kind": "TEXT", "value": "order-42"},
                    "status": {"kind": "TEXT", "value": "OPEN"}
                }
            }], "next_cursor": null}
        }))
        .unwrap();
        let ManagerPayload::Projection(page) =
            decode_success_for_profile(&request, &wire, "PAPER_BINANCE_USDM").unwrap()
        else {
            panic!("expected decoded projection")
        };
        let feed = FEEDS
            .iter()
            .find(|feed| feed.feed_id == "manager.fill")
            .unwrap();
        assert!(matches!(
            feed.validate_record_relation(&page.data().items()[0]),
            Err(ProjectionMapError::RelationBindingMismatch)
        ));
    }

    #[test]
    fn bounded_record_accepts_exact_fields_size_and_refuses_one_byte_less() {
        let (catalogue, record) = catalogue_and_order_record("TEST_ONLY_TOKEN", "OPEN");
        let relation = catalogue.relation("public", "orders").unwrap();
        let bytes = serde_json::to_vec(record.fields()).unwrap().len();
        let exact = ManagerMaterializationLimits::new(bytes, 4096, 8192).unwrap();
        assert_eq!(
            ManagerProjectionFact::from_record_with_limits(&record, relation, &exact).unwrap(),
            ManagerProjectionFact::from_record(&record, relation).unwrap()
        );
        let too_small = ManagerMaterializationLimits::new(bytes - 1, 4096, 8192).unwrap();
        assert!(matches!(
            ManagerProjectionFact::from_record_with_limits(&record, relation, &too_small),
            Err(ProjectionMapError::Materialization(
                ManagerMaterializationError::RecordJsonLimitExceeded
            ))
        ));
    }

    #[test]
    fn fact_preflight_matches_actual_envelope_including_unicode_and_identity() {
        for status in ["OPEN", "FILLED", "TEST_ONLY_\"\\Việt 😀"] {
            let (catalogue, record) = catalogue_and_order_record("TEST_ONLY_TOKEN", status);
            let fact = ManagerProjectionFact::from_record(
                &record,
                catalogue.relation("public", "orders").unwrap(),
            )
            .unwrap();
            let actual = fact.logical_json_bytes().unwrap();
            let expected = serde_json::to_vec(&json!({
                "source_key_digest": fact.source_key_digest,
                "relation_id": fact.relation_id,
                "fields": fact.fields,
            }))
            .unwrap()
            .len();
            assert_eq!(actual, expected);
            assert_eq!(
                ManagerProjectionFact::record_logical_json_bytes(&record),
                Ok(actual)
            );
            assert_eq!(fact.source_key_digest.len(), 71);
            let fields_only = serde_json::to_vec(record.fields()).unwrap().len();
            assert!(actual > fields_only);
            let limits =
                ManagerMaterializationLimits::new(fields_only, actual - 1, actual).unwrap();
            assert_eq!(
                limits.check_record_json_bytes(record.fields()),
                Ok(fields_only)
            );
            assert_eq!(
                limits.check_retained_json_bytes(actual),
                Err(ManagerMaterializationError::RetainedJsonLimitExceeded)
            );
        }
    }

    #[test]
    fn fact_record_limit_refuses_large_field_without_changing_legacy_constructor() {
        let (catalogue, record) =
            catalogue_and_order_record("TEST_ONLY_TOKEN", &"TEST_ONLY_".repeat(100));
        let relation = catalogue.relation("public", "orders").unwrap();
        let limits = ManagerMaterializationLimits::new(128, 4096, 8192).unwrap();
        assert!(matches!(
            ManagerProjectionFact::from_record_with_limits(&record, relation, &limits),
            Err(ProjectionMapError::Materialization(
                ManagerMaterializationError::RecordJsonLimitExceeded
            ))
        ));
        assert!(ManagerProjectionFact::from_record(&record, relation).is_ok());
    }

    #[test]
    fn snapshot_and_cycle_count_full_facts_without_metadata_or_container_bytes() {
        let mut source = cycle(ManagerProjectionProfile::Paper);
        let expected = source
            .feeds
            .iter()
            .map(|feed| {
                let bytes = feed.facts[0].logical_json_bytes().unwrap();
                assert_eq!(feed.fact_json_bytes(), Ok(bytes));
                bytes
            })
            .sum::<usize>();
        assert_eq!(source.fact_json_bytes(), Ok(expected));
        Arc::make_mut(&mut source.feeds[0].facts).clear();
        assert_eq!(source.feeds[0].fact_json_bytes(), Ok(0));
        for feed in &mut source.feeds {
            Arc::make_mut(&mut feed.facts).clear();
        }
        assert_eq!(source.fact_json_bytes(), Ok(0));
    }

    #[test]
    fn bounded_record_mapping_preserves_legacy_cycle_and_business_digests() {
        let (catalogue, record) = catalogue_and_order_record("TEST_ONLY_TOKEN", "OPEN");
        let relation = catalogue.relation("public", "orders").unwrap();
        let limits = ManagerMaterializationLimits::new(4096, 65_536, 262_144).unwrap();
        let mut legacy = cycle(ManagerProjectionProfile::Paper);
        let mut bounded = legacy.clone();
        legacy.feeds[0].facts =
            Arc::new(vec![
                ManagerProjectionFact::from_record(&record, relation).unwrap()
            ]);
        bounded.feeds[0].facts = Arc::new(vec![ManagerProjectionFact::from_record_with_limits(
            &record, relation, &limits,
        )
        .unwrap()]);
        assert_eq!(legacy.fact_json_bytes(), bounded.fact_json_bytes());
        let legacy = legacy.build().unwrap();
        let bounded = bounded.build().unwrap();
        assert_eq!(legacy.cycle_id, bounded.cycle_id);
        assert_eq!(legacy.state_input_digest, bounded.state_input_digest);
        assert_eq!(legacy.snapshots.len(), bounded.snapshots.len());
        for (legacy, bounded) in legacy.snapshots.iter().zip(&bounded.snapshots) {
            assert_eq!(legacy.snapshot_id, bounded.snapshot_id);
            assert_eq!(legacy.entity_kind, bounded.entity_kind);
            assert_eq!(legacy.completeness, bounded.completeness);
            assert_eq!(legacy.expected_count, bounded.expected_count);
            assert_eq!(legacy.observations, bounded.observations);
        }
    }

    #[test]
    fn bounded_record_still_rejects_wrong_catalogue_relation() {
        let (catalogue, record) = catalogue_and_order_record("TEST_ONLY_TOKEN", "OPEN");
        let wrong_relation = catalogue.relation("public", "fills").unwrap();
        let limits = ManagerMaterializationLimits::new(4096, 4096, 8192).unwrap();
        assert!(matches!(
            ManagerProjectionFact::from_record_with_limits(&record, wrong_relation, &limits),
            Err(ProjectionMapError::RelationBindingMismatch)
        ));
    }

    #[test]
    fn catalogue_key_identity_ignores_rotating_record_cursor() {
        let (first_catalogue, first_record) =
            catalogue_and_order_record("rotating-token-iat-1-exp-2", "OPEN");
        let (second_catalogue, second_record) =
            catalogue_and_order_record("rotating-token-iat-2-exp-3", "OPEN");
        let first = ManagerProjectionFact::from_record(
            &first_record,
            first_catalogue.relation("public", "orders").unwrap(),
        )
        .unwrap();
        let second = ManagerProjectionFact::from_record(
            &second_record,
            second_catalogue.relation("public", "orders").unwrap(),
        )
        .unwrap();

        assert_eq!(first.source_key_digest, second.source_key_digest);
        assert_eq!(first.fields, second.fields);
        assert!(!format!("{first:?}").contains("rotating-token"));
    }

    #[test]
    fn business_change_preserves_entity_identity_but_changes_fact_state() {
        let (first_catalogue, first_record) = catalogue_and_order_record("token-1", "OPEN");
        let (second_catalogue, second_record) = catalogue_and_order_record("token-2", "FILLED");
        let first = ManagerProjectionFact::from_record(
            &first_record,
            first_catalogue.relation("public", "orders").unwrap(),
        )
        .unwrap();
        let second = ManagerProjectionFact::from_record(
            &second_record,
            second_catalogue.relation("public", "orders").unwrap(),
        )
        .unwrap();

        assert_eq!(first.source_key_digest, second.source_key_digest);
        assert_ne!(first.fields, second.fields);
    }

    #[test]
    fn per_feed_guard_rejects_repeated_stable_key_even_with_rotating_token_or_changed_state() {
        let (catalogue, original) = catalogue_and_order_record("token-1", "OPEN");
        let (_, repeated) = catalogue_and_order_record("token-2", "OPEN");
        let (_, changed) = catalogue_and_order_record("token-3", "FILLED");
        let relation = catalogue.relation("public", "orders").unwrap();
        let first = ManagerProjectionFact::from_record(&original, relation).unwrap();
        let same = ManagerProjectionFact::from_record(&repeated, relation).unwrap();
        let updated = ManagerProjectionFact::from_record(&changed, relation).unwrap();
        let other = ManagerProjectionFact::new("public.orders", b"another-key", json!({})).unwrap();
        let mut keys = ManagerFeedKeyGuard::default();
        keys.admit(&first).unwrap();
        assert!(matches!(
            keys.admit(&same),
            Err(ProjectionMapError::DuplicateSourceKey)
        ));
        assert!(matches!(
            keys.admit(&updated),
            Err(ProjectionMapError::DuplicateSourceKey)
        ));
        keys.admit(&other).unwrap();
        let mut another_feed = ManagerFeedKeyGuard::default();
        another_feed.admit(&first).unwrap();
    }

    #[test]
    fn per_feed_guard_refuses_malformed_key_and_caps_distinct_keys() {
        let mut bad = ManagerProjectionFact::new("public.orders", b"a", json!({})).unwrap();
        bad.source_key_digest = "bad".to_owned();
        let mut keys = ManagerFeedKeyGuard::default();
        assert!(matches!(
            keys.admit(&bad),
            Err(ProjectionMapError::InvalidFact)
        ));
        for n in 0..MAXIMUM_FEED_RECORDS {
            let fact =
                ManagerProjectionFact::new("public.orders", &n.to_le_bytes(), json!({})).unwrap();
            keys.admit(&fact).unwrap();
        }
        let excess = ManagerProjectionFact::new("public.orders", b"excess", json!({})).unwrap();
        assert!(matches!(
            keys.admit(&excess),
            Err(ProjectionMapError::UnsafeBound)
        ));
    }

    #[test]
    fn catalogue_relation_mismatch_fails_closed() {
        let (catalogue, record) = catalogue_and_order_record("token-1", "OPEN");
        let error = ManagerProjectionFact::from_record(
            &record,
            catalogue.relation("public", "fills").unwrap(),
        )
        .unwrap_err();
        assert!(matches!(error, ProjectionMapError::RelationBindingMismatch));
    }

    #[test]
    fn all_profiles_build_deterministic_complete_snapshots() {
        for profile in [
            ManagerProjectionProfile::Paper,
            ManagerProjectionProfile::Sandbox,
            ManagerProjectionProfile::Live,
        ] {
            let first = cycle(profile).build().unwrap();
            let second = cycle(profile).build().unwrap();
            assert_eq!(first.cycle_id, second.cycle_id);
            assert_eq!(first.state_input_digest, second.state_input_digest);
            assert_eq!(first.feed_count, FEEDS.len());
            assert_eq!(first.record_count, FEEDS.len());
            assert_eq!(first.snapshots.len(), 8);
            assert!(first.snapshots.iter().all(|snapshot| {
                snapshot.completeness == SnapshotCompleteness::Complete
                    && snapshot.observations.iter().all(|observation| {
                        observation.source_completeness == SourceCompleteness::PollBounded
                            && observation.source_sequence.is_none()
                            && observation.payload["change_label"] == PORTAL_PROJECTION_DELTA
                    })
            }));
        }
    }

    #[test]
    fn observation_time_drift_does_not_create_a_false_semantic_delta() {
        let first = cycle(ManagerProjectionProfile::Paper).build().unwrap();
        let mut later = cycle(ManagerProjectionProfile::Paper);
        for feed in &mut later.feeds {
            feed.as_of = at(20);
            feed.source_read_at = at(21);
        }
        let later = later.build().unwrap();

        assert_eq!(later.state_input_digest, first.state_input_digest);
        assert_eq!(later.cycle_id, first.cycle_id);
        assert_eq!(
            later
                .snapshots
                .iter()
                .map(|snapshot| snapshot.snapshot_id.as_str())
                .collect::<Vec<_>>(),
            first
                .snapshots
                .iter()
                .map(|snapshot| snapshot.snapshot_id.as_str())
                .collect::<Vec<_>>()
        );
        assert_eq!(
            later
                .snapshots
                .iter()
                .flat_map(|snapshot| snapshot.observations.iter())
                .map(|observation| observation.ingestion_id.as_str())
                .collect::<Vec<_>>(),
            first
                .snapshots
                .iter()
                .flat_map(|snapshot| snapshot.observations.iter())
                .map(|observation| observation.ingestion_id.as_str())
                .collect::<Vec<_>>()
        );
    }

    #[test]
    fn empty_live_cycle_still_emits_all_complete_snapshots() {
        let mut source = cycle(ManagerProjectionProfile::Live);
        for feed in &mut source.feeds {
            Arc::make_mut(&mut feed.facts).clear();
        }
        let built = source.build().unwrap();
        assert_eq!(built.feed_count, FEEDS.len());
        assert_eq!(built.record_count, 0);
        assert_eq!(built.snapshots.len(), 8);
        assert!(built.snapshots.iter().all(|snapshot| {
            snapshot.completeness == SnapshotCompleteness::Complete
                && snapshot.expected_count == 0
                && snapshot.observations.is_empty()
        }));
    }

    #[test]
    fn partial_missing_duplicate_cross_profile_and_relation_drift_fail_closed() {
        let mut partial = cycle(ManagerProjectionProfile::Paper);
        partial.feeds[0].completeness = Completeness::Partial;
        assert!(matches!(
            partial.build(),
            Err(ProjectionMapError::InvalidFeed)
        ));

        let mut exhausted = cycle(ManagerProjectionProfile::Paper);
        exhausted.feeds[0].page_count = MAXIMUM_FEED_PAGES;
        exhausted.feeds[0].completeness = Completeness::Partial;
        assert!(matches!(
            exhausted.build(),
            Err(ProjectionMapError::InvalidFeed)
        ));
        let mut over_bound = cycle(ManagerProjectionProfile::Paper);
        over_bound.feeds[0].page_count = MAXIMUM_FEED_PAGES + 1;
        assert!(matches!(
            over_bound.build(),
            Err(ProjectionMapError::InvalidFeed)
        ));
        let mut complete_at_bound = cycle(ManagerProjectionProfile::Paper);
        complete_at_bound.feeds[0].page_count = MAXIMUM_FEED_PAGES;
        assert!(complete_at_bound.build().is_ok());

        let mut missing = cycle(ManagerProjectionProfile::Paper);
        missing.feeds.pop();
        assert!(matches!(
            missing.build(),
            Err(ProjectionMapError::InvalidCycle)
        ));

        let mut duplicate = cycle(ManagerProjectionProfile::Paper);
        duplicate.feeds[1] = duplicate.feeds[0].clone();
        assert!(matches!(
            duplicate.build(),
            Err(ProjectionMapError::DuplicateFeed)
        ));

        let mut cross_profile = cycle(ManagerProjectionProfile::Sandbox);
        cross_profile.feeds[0].profile = ManagerProjectionProfile::Live;
        assert!(matches!(
            cross_profile.build(),
            Err(ProjectionMapError::InvalidFeed)
        ));

        let mut relation_drift = cycle(ManagerProjectionProfile::Live);
        Arc::make_mut(&mut relation_drift.feeds[6].facts)[0].relation_id =
            "public.orders".to_owned();
        assert!(matches!(
            relation_drift.build(),
            Err(ProjectionMapError::RelationBindingMismatch)
        ));
    }

    #[test]
    fn source_key_is_one_way_and_poll_delta_never_claims_event_authority() {
        let raw_key = b"owner-opaque-key-secret-ish";
        let fact = ManagerProjectionFact::new("public.orders", raw_key, json!({})).unwrap();
        assert!(!format!("{fact:?}").contains("owner-opaque"));
        let built = cycle(ManagerProjectionProfile::Paper).build().unwrap();
        let serialized = serde_json::to_string(
            &built
                .snapshots
                .iter()
                .flat_map(|snapshot| snapshot.observations.iter())
                .collect::<Vec<_>>(),
        )
        .unwrap();
        assert!(serialized.contains(PORTAL_PROJECTION_DELTA));
        assert!(serialized.contains("POLL_BOUNDED"));
        assert!(!serialized.contains("EVENT_SOURCED"));
    }

    #[test]
    fn current_feed_set_excludes_unbounded_oldest_first_history() {
        let feeds = FEEDS
            .iter()
            .map(|feed| feed.feed_id)
            .collect::<BTreeSet<_>>();
        assert_eq!(feeds.len(), 13);
        for forbidden in [
            "relation.execution_sessions",
            "relation.account_equity_snapshots",
            "relation.performance_snapshots",
            "relation.portfolio_equity_snapshots",
            "relation.performance_events",
        ] {
            assert!(!feeds.contains(forbidden));
        }
        for required in [
            "relation.strategy_deployments",
            "relation.account_balances",
            "relation.account_policies",
            "relation.account_reservations",
            "relation.portfolio_allocations",
            "relation.risk_profiles",
            "relation.domain_events",
        ] {
            assert!(feeds.contains(required));
        }
    }

    #[test]
    fn current_feed_set_has_one_explicit_cadence_class_per_feed() {
        let transactional = FEEDS
            .iter()
            .filter(|feed| feed.class == FeedClass::Transactional)
            .count();
        let account_state = FEEDS
            .iter()
            .filter(|feed| feed.class == FeedClass::AccountState)
            .count();
        let metadata = FEEDS
            .iter()
            .filter(|feed| feed.class == FeedClass::Metadata)
            .count();

        assert_eq!(transactional + account_state + metadata, FEEDS.len());
        assert_eq!(transactional, 3);
        assert_eq!(account_state, 5);
        assert_eq!(metadata, 5);
    }

    #[test]
    fn complete_cached_cycle_retains_each_entity_kind_cadence() {
        let profile = ManagerProjectionProfile::Paper;
        let mut input = cycle(profile);
        input.poll_interval_ms = 1_000;
        for feed in &mut input.feeds {
            feed.poll_interval_ms = match feed.feed.class {
                FeedClass::Transactional => 1_000,
                FeedClass::AccountState => 10_000,
                FeedClass::Metadata => 60_000,
            };
        }

        let built = input.build().expect("complete cadence-aware cycle");
        assert_eq!(built.poll_interval_ms, 1_000);
        assert_eq!(
            built
                .snapshot_poll_intervals
                .get(&ProjectionEntityKind::Event),
            Some(&1_000)
        );
        assert_eq!(
            built
                .snapshot_poll_intervals
                .get(&ProjectionEntityKind::Account),
            // Account combines fast balances/reservations with the slower
            // account-policy feed, so its composite truth uses the
            // conservative slowest cadence.
            Some(&60_000)
        );
        assert_eq!(
            built
                .snapshot_poll_intervals
                .get(&ProjectionEntityKind::Runtime),
            Some(&60_000)
        );
        for snapshot in &built.snapshots {
            let expected = built.snapshot_poll_intervals[&snapshot.entity_kind];
            assert!(snapshot
                .observations
                .iter()
                .all(|observation| observation.poll_interval_ms == Some(expected)));
        }
    }

    #[test]
    fn cached_cycle_reports_oldest_source_read_as_global_freshness() {
        let profile = ManagerProjectionProfile::Paper;
        let mut input = cycle(profile);
        input.feeds[0].source_read_at = at(30);
        input.feeds[1].source_read_at = at(11);

        let built = input.build().expect("complete cycle");
        assert_eq!(built.source_read_at, at(11));
    }

    #[test]
    fn durable_occurrence_binding_changes_receipts_not_semantic_state() {
        let original = cycle(ManagerProjectionProfile::Paper).build().unwrap();
        let first = original
            .clone()
            .bind_durable_cycle_id(CanonicalId::parse("occurrence-a").unwrap())
            .unwrap();
        let again = first
            .clone()
            .bind_durable_cycle_id(first.cycle_id.clone())
            .unwrap();
        let recurrence = original
            .clone()
            .bind_durable_cycle_id(CanonicalId::parse("occurrence-a-after-b").unwrap())
            .unwrap();
        assert_eq!(first.state_input_digest, original.state_input_digest);
        assert_eq!(recurrence.state_input_digest, original.state_input_digest);
        for ((first, again), recurrence) in first
            .snapshots
            .iter()
            .zip(&again.snapshots)
            .zip(&recurrence.snapshots)
        {
            assert_eq!(first.snapshot_id, again.snapshot_id);
            assert_eq!(first.observations, again.observations);
            assert_ne!(first.snapshot_id, recurrence.snapshot_id);
            for (left, right) in first.observations.iter().zip(&recurrence.observations) {
                assert_eq!(left.entity, right.entity);
                assert_eq!(left.payload, right.payload);
                assert_ne!(left.ingestion_id, right.ingestion_id);
                assert_ne!(left.source_cursor, right.source_cursor);
            }
        }
    }

    #[test]
    fn occurrence_binding_preserves_complete_sibling_feed_membership() {
        let built = cycle(ManagerProjectionProfile::Paper)
            .build()
            .unwrap()
            .bind_durable_cycle_id(CanonicalId::parse("occurrence-test").unwrap())
            .unwrap();
        let account = built
            .snapshots
            .iter()
            .find(|snapshot| snapshot.entity_kind == ProjectionEntityKind::Account)
            .unwrap();
        let feeds: BTreeSet<_> = account
            .observations
            .iter()
            .map(|observation| observation.payload["source_feed"].as_str().unwrap())
            .collect();
        let expected: BTreeSet<_> = FEEDS
            .iter()
            .filter(|feed| feed.entity_kind == ProjectionEntityKind::Account)
            .map(|feed| feed.feed_id)
            .collect();
        assert_eq!(feeds, expected);
        assert_eq!(account.completeness, SnapshotCompleteness::Complete);
        assert_eq!(account.expected_count, account.observations.len());
    }

    #[test]
    fn fast_feed_ordering_advances_while_cached_global_freshness_stays_old() {
        let mut first = cycle(ManagerProjectionProfile::Paper);
        let order = first
            .feeds
            .iter_mut()
            .find(|feed| feed.feed.entity_kind == ProjectionEntityKind::Order)
            .unwrap();
        order.source_read_at = at(12);
        let mut next = first.clone();
        let order = next
            .feeds
            .iter_mut()
            .find(|feed| feed.feed.entity_kind == ProjectionEntityKind::Order)
            .unwrap();
        order.source_read_at = at(13);
        Arc::make_mut(&mut order.facts)[0].fields["corrected"] = json!(true);
        let first = first
            .build()
            .unwrap()
            .bind_durable_cycle_id(CanonicalId::parse("zzz-earlier-receipt").unwrap())
            .unwrap();
        let next = next
            .build()
            .unwrap()
            .bind_durable_cycle_id(CanonicalId::parse("aaa-newer-receipt").unwrap())
            .unwrap();
        assert_eq!(first.source_read_at, at(11));
        assert_eq!(next.source_read_at, at(11));
        let order_cursor = |built: &BuiltProjectionCycle| {
            built
                .snapshots
                .iter()
                .find(|snapshot| snapshot.entity_kind == ProjectionEntityKind::Order)
                .unwrap()
                .observations[0]
                .source_cursor
                .clone()
                .unwrap()
        };
        let previous = order_cursor(&first);
        let incoming = order_cursor(&next);
        assert_eq!(previous.event_ts, at(12));
        assert_eq!(incoming.event_ts, at(13));
        assert!(incoming.event_id < previous.event_id);
        assert!(incoming > previous);
    }

    #[test]
    fn empty_feed_retains_actual_read_clock_for_tombstone_proof() {
        let mut input = cycle(ManagerProjectionProfile::Paper);
        let balances = input
            .feeds
            .iter_mut()
            .find(|feed| feed.feed.feed_id == "relation.account_balances")
            .unwrap();
        Arc::make_mut(&mut balances.facts).clear();
        balances.source_read_at = at(23);
        let built = input.build().unwrap();
        assert_eq!(built.feed_source_read_ats.len(), FEEDS.len());
        assert_eq!(
            built.feed_source_read_ats["relation.account_balances"],
            at(23)
        );
        assert_eq!(
            built.snapshot_source_read_ats[&ProjectionEntityKind::Account],
            at(11)
        );
    }

    #[test]
    fn retention_window_drops_old_rows_with_exact_boundary_and_fails_open() {
        let cutoff = DateTime::parse_from_rfc3339("2026-11-18T00:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let at = |text: &str| {
            ManagerValue::Timestamp(
                DateTime::parse_from_rfc3339(text)
                    .unwrap()
                    .with_timezone(&Utc),
            )
        };
        let fields = |column: &str, time: &str, status: Option<&str>| {
            let mut map = BTreeMap::from([(column.to_owned(), at(time))]);
            if let Some(status) = status {
                map.insert("status".to_owned(), ManagerValue::Text(status.to_owned()));
            }
            map
        };
        assert!(outside_retention_window(
            "relation.domain_events",
            &fields("event_ts", "2026-11-17T23:59:59Z", None),
            cutoff
        ));
        assert!(!outside_retention_window(
            "relation.domain_events",
            &fields("event_ts", "2026-11-18T00:00:00Z", None),
            cutoff
        ));
        assert!(outside_retention_window(
            "manager.fill",
            &fields("trade_time", "2026-11-01T00:00:00Z", None),
            cutoff
        ));
        assert!(!outside_retention_window(
            "manager.fill",
            &fields("trade_time", "2026-11-19T00:00:00Z", None),
            cutoff
        ));
        let old = "2026-11-01T00:00:00Z";
        for status in ORDER_TERMINAL_STATUSES {
            assert!(outside_retention_window(
                "manager.order",
                &fields("updated_at", old, Some(status)),
                cutoff
            ));
        }
        for status in ["NEW", "OPEN", "PARTIALLY_FILLED", "SUBMITTED", "anything"] {
            assert!(!outside_retention_window(
                "manager.order",
                &fields("updated_at", old, Some(status)),
                cutoff
            ));
        }
        assert!(!outside_retention_window(
            "manager.order",
            &fields("updated_at", old, None),
            cutoff
        ));
        // fail open: wrong column, non-timestamp value, feeds without a window
        assert!(!outside_retention_window(
            "manager.fill",
            &fields("event_ts", old, None),
            cutoff
        ));
        let text = BTreeMap::from([("trade_time".to_owned(), ManagerValue::Text(old.to_owned()))]);
        assert!(!outside_retention_window("manager.fill", &text, cutoff));
        for feed in [
            "manager.position",
            "manager.account",
            "relation.account_balances",
            "manager.portfolio",
            "relation.risk_profiles",
        ] {
            assert!(!outside_retention_window(
                feed,
                &fields("updated_at", old, Some("FILLED")),
                cutoff
            ));
        }
    }

    fn status_kib(key: &str) -> u64 {
        std::fs::read_to_string("/proc/self/status")
            .unwrap()
            .lines()
            .find_map(|l| l.strip_prefix(key))
            .and_then(|v| v.trim().trim_end_matches("kB").trim().parse().ok())
            .unwrap()
    }

    /// Worker-side memory probe (no database): `WORKER_PROBE_ROWS=12958 [WORKER_PROBE_BYTES=1100]
    /// cargo test -p manager-projection worker_memory_phase_probe -- --ignored --nocapture`.
    /// Models one cycle of the worker: real page decode (200 records per page, decoded then dropped), fact
    /// build, feed snapshots, the deep clone made by `complete_cycle`, the builder (`build`), and the old and
    /// candidate caches coexisting. Reports RSS and peak per phase.
    #[test]
    #[ignore = "measurement only"]
    #[allow(clippy::too_many_lines)]
    fn worker_memory_phase_probe() {
        let total: usize = std::env::var("WORKER_PROBE_ROWS").unwrap().parse().unwrap();
        let bytes: usize = std::env::var("WORKER_PROBE_BYTES").map_or(1100, |v| v.parse().unwrap());
        let digest = format!("sha256:{}", "a".repeat(64));
        let envelope = |data: Value| {
            json!({"contract_version": RUNTIME_CONTRACT_REVISION, "authority": "EXECUTION_CELL",
                "profile_id": "PAPER_BINANCE_USDM", "catalogue_sha256": digest, "availability": "AVAILABLE",
                "freshness": "FRESH", "completeness": "COMPLETE", "trace_id": "probe", "as_of": "2026-09-01T00:00:00Z", "data": data})
        };
        let columns: Vec<String> = std::iter::once("id".to_owned())
            .chain((1..=12).map(|n| format!("c{n:02}")))
            .collect();
        let relation = |name: &str| {
            json!({"id": {"schema": "public", "relation": name}, "kind": "TABLE",
                "safe_columns": columns.iter().enumerate().map(|(i, c)| json!({"name": c, "ordinal": i + 1, "data_type": "text", "nullable": false})).collect::<Vec<_>>(),
                "secret_cell_excluded_column_count": 0, "key": {"status": "PRIMARY_KEY", "name": null, "columns": ["id"]},
                "profile_classification": "FIXED_PROFILE_CONTEXT", "profile_columns": [], "query_status": "QUALIFIED_TS_OC_03D1"})
        };
        let body = serde_json::to_vec(&envelope(
            json!({"catalogue_revision": digest, "relation_count": 3,
            "relations": [relation("probe_events"), relation("probe_orders"), relation("probe_fills")]}),
        ))
        .unwrap();
        let ManagerPayload::Catalogue(cat) =
            decode_success_for_profile(&ManagerV2Request::catalogue(), &body, "PAPER_BINANCE_USDM")
                .unwrap()
        else {
            panic!()
        };
        let catalogue = cat.into_data();
        let split = [
            ("probe_events", "domain_events", total * 7193 / 12958),
            ("probe_orders", "orders", total * 3039 / 12958),
            ("probe_fills", "fills", total * 2576 / 12958),
        ];
        let cell = "x".repeat(bytes / 12);
        let report = |phase: &str| {
            println!(
                "PHASE {phase:<34} VmRSS={:>8}KiB VmHWM={:>8}KiB",
                status_kib("VmRSS:"),
                status_kib("VmHWM:")
            );
        };
        report("0 start");
        let mut by_relation: BTreeMap<&str, Vec<ManagerProjectionFact>> = BTreeMap::new();
        for (name, target, count) in split {
            let rel = catalogue.relation("public", name).unwrap();
            let request =
                ManagerV2Request::relation_records(rel, None, PageLimit::new(200).unwrap())
                    .unwrap();
            let mut made = 0;
            while made < count {
                let n = (count - made).min(200);
                let items: Vec<Value> = (made..made + n).map(|k| {
                    let mut fields = serde_json::Map::new();
                    fields.insert("id".into(), json!({"kind": "TEXT", "value": format!("{name}-{k:08}")}));
                    for c in 1..=12 { fields.insert(format!("c{c:02}"), json!({"kind": "TEXT", "value": format!("{cell}{k}")})); }
                    json!({"relation": {"schema": "public", "relation": name}, "record_key": format!("{name}-{k}"), "fields": fields})
                }).collect();
                let page = serde_json::to_vec(&envelope(json!({"relation": {"schema": "public", "relation": name}, "items": items, "next_cursor": null}))).unwrap();
                let ManagerPayload::RelationRecords(records) =
                    decode_success_for_profile(&request, &page, "PAPER_BINANCE_USDM").unwrap()
                else {
                    panic!()
                };
                for record in records.data().items() {
                    let fields = serde_json::to_value(record.fields()).unwrap();
                    let relation_id = format!("public.{target}");
                    by_relation.entry(target).or_default().push(
                        ManagerProjectionFact::new(
                            &relation_id,
                            record.record_key().as_str().as_bytes(),
                            fields,
                        )
                        .unwrap(),
                    );
                }
                made += n;
            }
        }
        report("1 pages decoded + facts built");
        let profile = ManagerProjectionProfile::Paper;
        let mut feeds = Vec::new();
        for feed in &FEEDS {
            let relation_name = match feed.feed_id {
                "relation.domain_events" => "domain_events",
                "manager.order" => "orders",
                "manager.fill" => "fills",
                _ => "",
            };
            let mut facts = by_relation.remove(relation_name).unwrap_or_default();
            if facts.is_empty() {
                let rel = match feed.source {
                    ManagerProjectionSource::Relation(r) => r,
                    ManagerProjectionSource::Named(_) => "public.test_only",
                };
                facts.push(
                    ManagerProjectionFact::new(
                        rel,
                        feed.feed_id.as_bytes(),
                        json!({"id": {"kind": "TEXT", "value": feed.feed_id}}),
                    )
                    .unwrap(),
                );
            }
            feeds.push(ManagerFeedSnapshot {
                feed: *feed,
                profile,
                catalogue_digest: digest.clone(),
                as_of: at(10),
                source_read_at: at(11),
                poll_interval_ms: DEFAULT_POLL_INTERVAL_MS,
                completeness: Completeness::Complete,
                page_count: 1,
                source_snapshot: None,
                facts: Arc::new(facts),
            });
        }
        report("2 feed snapshots (candidate cache)");
        let old_cache = feeds.clone();
        report("3 + old cache coexisting (clone)");
        let cycle = ManagerProjectionCycle {
            profile,
            catalogue_digest: digest.clone(),
            poll_interval_ms: DEFAULT_POLL_INTERVAL_MS,
            feeds: feeds.clone(),
        };
        report("4 + complete_cycle deep clone");
        let built = cycle.build().unwrap();
        report("5 + builder output (observations)");
        println!(
            "PROBE rows={total} records_in_cycle={} snapshots={}",
            built.record_count,
            built.snapshots.len()
        );
        drop((old_cache, built, feeds));
        report("6 after dropping everything");
    }

    /// Orders-like row of 29 columns (the widest live shape) with nested and non-ASCII values.
    fn wide_fields(n: usize, relation: &str) -> Value {
        let mut map = serde_json::Map::new();
        for c in 0..29 {
            let value = match c % 5 {
                0 => {
                    json!({"kind": "TEXT", "value": format!("{relation}-{n}-{c} Việt 😀 \"q\" \\")})
                }
                1 => json!({"kind": "DECIMAL", "value": format!("{n}.{c:018}")}),
                2 => json!({"kind": "INTEGER", "value": n * 31 + c}),
                3 => json!({"kind": "NULL", "value": null}),
                _ => json!({"kind": "TIMESTAMP", "value": "2026-11-25T01:02:03.456789Z"}),
            };
            map.insert(
                format!("col_{c:02}_{}", if c % 2 == 0 { "z" } else { "a" }),
                value,
            );
        }
        Value::Object(map)
    }

    #[test]
    #[allow(clippy::too_many_lines)]
    fn streamed_cycle_digests_are_byte_identical_to_the_legacy_canonical_digests() {
        let digest = format!("sha256:{}", "a".repeat(64));
        let profile = ManagerProjectionProfile::Paper;
        let feeds: Vec<ManagerFeedSnapshot> = FEEDS
            .iter()
            .enumerate()
            .map(|(index, feed)| {
                let relation = match feed.source {
                    ManagerProjectionSource::Relation(relation) => relation,
                    ManagerProjectionSource::Named(_) => "public.test_only",
                };
                let count = if feed.feed_id == "relation.domain_events" {
                    700
                } else {
                    40 + index * 7
                };
                let facts = (0..count)
                    .map(|n| {
                        ManagerProjectionFact::new(
                            relation,
                            format!("{}-{n}", feed.feed_id).as_bytes(),
                            wide_fields(n, relation),
                        )
                        .unwrap()
                    })
                    .collect::<Vec<_>>();
                ManagerFeedSnapshot {
                    feed: *feed,
                    profile,
                    catalogue_digest: digest.clone(),
                    as_of: at(10),
                    source_read_at: at(11),
                    poll_interval_ms: DEFAULT_POLL_INTERVAL_MS
                        + i64::try_from(index).unwrap() * 250,
                    completeness: Completeness::Complete,
                    page_count: 1,
                    source_snapshot: None,
                    facts: Arc::new(facts),
                }
            })
            .collect();
        // Legacy algorithm, kept here as the oracle: full Vec of elements, sorted, canonical_digest.
        let mut legacy_input = Vec::new();
        for feed in &feeds {
            for fact in feed.facts.iter() {
                let entity_id = format!("{}:{}", feed.feed.feed_id, fact.source_key_digest);
                legacy_input.push(json!({
                    "feed": feed.feed.feed_id,
                    "entity_id": entity_id,
                    "poll_interval_ms": feed.poll_interval_ms,
                    "payload": json!({
                        "change_label": PORTAL_PROJECTION_DELTA,
                        "source_feed": feed.feed.feed_id,
                        "source_relation": fact.relation_id,
                        "fields": fact.fields,
                    }),
                }));
            }
        }
        legacy_input.sort_by(compare_state_input_facts);
        let legacy_state = canonical_digest(&legacy_input).unwrap();
        let built = ManagerProjectionCycle {
            profile,
            catalogue_digest: digest,
            poll_interval_ms: DEFAULT_POLL_INTERVAL_MS,
            feeds,
        }
        .build()
        .unwrap();
        assert_eq!(built.state_input_digest, legacy_state);
        assert!(built
            .cycle_id
            .as_str()
            .ends_with(legacy_state.trim_start_matches("sha256:")));
        for snapshot in &built.snapshots {
            let legacy_kind = canonical_digest(
                &snapshot
                    .observations
                    .iter()
                    .map(|observation| {
                        json!({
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
            assert!(
                snapshot
                    .snapshot_id
                    .as_str()
                    .ends_with(legacy_kind.trim_start_matches("sha256:")),
                "kind snapshot id for {:?}",
                snapshot.entity_kind
            );
        }
    }

    #[test]
    fn stored_field_predicate_equals_the_typed_predicate_on_serialized_fields() {
        let cutoff = DateTime::parse_from_rfc3339("2026-11-18T00:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let times = [
            "2026-11-17T23:59:59.999999Z",
            "2026-11-18T00:00:00Z",
            "2026-11-18T00:00:00.000001Z",
            "2026-01-01T00:00:00Z",
        ];
        let statuses = [
            None,
            Some("FILLED"),
            Some("CANCELED"),
            Some("REJECTED"),
            Some("RISK_REJECTED"),
            Some("EXPIRED"),
            Some("NEW"),
            Some("OPEN"),
            Some("PARTIALLY_FILLED"),
        ];
        let feeds = [
            ("relation.domain_events", "event_ts"),
            ("manager.fill", "trade_time"),
            ("manager.order", "updated_at"),
            ("manager.order", "submitted_at"),
            ("manager.position", "updated_at"),
        ];
        let mut checked = 0;
        for (feed, column) in feeds {
            for time in times {
                for status in statuses {
                    let mut fields = BTreeMap::from([(
                        column.to_owned(),
                        ManagerValue::Timestamp(
                            DateTime::parse_from_rfc3339(time)
                                .unwrap()
                                .with_timezone(&Utc),
                        ),
                    )]);
                    if let Some(status) = status {
                        fields.insert("status".to_owned(), ManagerValue::Text(status.to_owned()));
                    }
                    let stored = serde_json::to_value(&fields).unwrap();
                    assert_eq!(
                        outside_retention_window_stored(feed, &stored, cutoff),
                        outside_retention_window(feed, &fields, cutoff),
                        "{feed} {column} {time} {status:?}"
                    );
                    checked += 1;
                }
            }
        }
        assert_eq!(checked, 5 * 4 * 9);
        // unparsable or wrongly typed stored values are never "outside"
        for stored in [
            json!({}),
            json!({"event_ts": {"kind": "TEXT", "value": "2026-01-01T00:00:00Z"}}),
            json!({"event_ts": {"kind": "TIMESTAMP", "value": "not a time"}}),
            json!({"event_ts": {"kind": "TIMESTAMP", "value": null}}),
            json!("event_ts"),
        ] {
            assert!(!outside_retention_window_stored(
                "relation.domain_events",
                &stored,
                cutoff
            ));
        }
    }
}
