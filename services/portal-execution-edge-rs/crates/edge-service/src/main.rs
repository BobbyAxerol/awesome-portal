#![forbid(unsafe_code)]

mod d4_command;
mod manager_event_ledger_command;
mod manager_projection_command;
// Versioned opt-in only; legacy workers cannot silently join its governed pool.
use edge_service::projection_resources;
// Source-qualified only; commissioning must supply the owning durable context.
#[allow(dead_code)]
mod pm_command_port;
// Independent business composition only; no command listener is commissioned.
#[allow(dead_code)]
mod command_gateway;

use manager_projection_command::ManagerProjectionClassIntervals;

use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque},
    convert::Infallible,
    env, fs,
    io::{BufReader, Read as _},
    net::SocketAddr,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, Once},
    time::{Duration, Instant},
};

use analytics::{
    aggregate_binding_exposure, build_capital_ledger, build_capital_preview, build_correlation,
    build_insight_batch, build_manager_query_analytics, build_order_funnel, AnalyticsError,
    CapitalPreviewRequest, DerivedAnalytics, InsightBatchRequest, ManagerQueryAnalytics,
    ManagerQueryAnalyticsFact, ManagerQueryAnalyticsInput, PopulationCompleteness,
};
use axum::{
    extract::{Path as AxumPath, Query, RawQuery, State},
    http::{
        header::{AUTHORIZATION, RETRY_AFTER},
        HeaderMap, HeaderValue, StatusCode,
    },
    response::{sse::Event, IntoResponse, Response, Sse},
    routing::{get, post},
    Json, Router,
};
use axum_server::tls_rustls::RustlsConfig;
use chrono::{DateTime, SecondsFormat, Utc};
use command_relay::current_primitive::{CurrentProtectiveAcceptance, CurrentProtectiveError};
use current_source_compat::{
    AdapterKind, CapabilityBinding as CurrentCapabilityBinding, CurrentSourceMap, ExecutionProfile,
    FactClassification, MappingError, ScreenBinding as CurrentScreenBinding,
    SourceBinding as CurrentSourceBinding, CONTRACT_VERSION as CURRENT_SOURCE_CONTRACT_VERSION,
};
use edge_auth::{DelegatedClaims, DelegationVerifier, RequiredRead};
use execution_contracts::{
    CanonicalId, CapabilitySnapshot, CapabilityState, ContractWarning, DeliveryProfile,
    ExecutionReadCapability, FreshnessState, PanelState, SourceAuthority, SourceCompleteness,
};
use futures_util::stream;
use intercell_gateway::current_acceptance::{CurrentAcceptanceError, CurrentGatewayAcceptance};
use manager_compat_authority::{
    AuthorityError as ManagerAuthorityError, BoundManagerAuthority, DeploymentEnvironment,
    ManagerCompatibilityAuthority, ManagerRequestContext, DELEGATED_RESOURCE,
    SOURCE_DB_IDENTITY_MISMATCH_CODE,
};
use manager_extension_contract::{
    ExtensionContractError, ManagerExtensionRead, ManagerExtensionRequest,
};
use manager_projection::ManagerMaterializationLimits;
use manager_v2_client::{
    ManagerV2Client, ManagerV2ClientConfig, ManagerV2ClientError, ManagerV2ClientLimits,
};
use manager_v2_contract::{
    ManagerCatalogue, ManagerPayload, ManagerRead, ManagerV2Request, OpaqueCursor, PageLimit,
    ProjectionKind, DEFAULT_PAGE_LIMIT, MAXIMUM_RESPONSE_BYTES,
};
use projection_core::{
    evaluate_freshness, resume_decision, FreshnessInput, FreshnessPolicy, ProjectionCursor,
    ProjectionScope, ResumeDecision, VenueSessionState,
};
use projection_store_pg::{
    AnalyticsReadRequirement, AnalyticsSourceRead, ManagerAnalyticsSubject,
    ManagerAnalyticsSubjectKind, PgProjectionStore, RealtimeJournalRecord,
    RealtimeScopeAvailability, SourceAdmissionDenyReason, SourceAdmissionOutcome,
    SourceAdmissionRequest, SourceReadCacheWrite, StoreError,
};
use query_api::{
    CursorCodec, EntityQueryRequest, FilterField, FilterOperator, ProjectionQueryPage, QueryError,
    QueryFilter, QuerySort,
};
use realtime_sse::{
    GapEnvelope, GapReason, RealtimeEnvelope, RealtimeFreshness, RealtimeHub, RealtimeSubscription,
    SubscriptionDelivery, COMMAND_CENTER_RESOURCE, REALTIME_SCHEMA_VERSION,
};
use rustls::{
    pki_types::{CertificateDer, PrivateKeyDer},
    server::{danger::ClientCertVerifier, WebPkiClientVerifier},
    RootCertStore, ServerConfig,
};
use serde::{Deserialize, Serialize};
use source_qualification::{
    realtime_activation::{
        accept_realtime_activation, AcceptedRealtimeActivation, RealtimeActivationEvidence,
    },
    realtime_manager_activation::{
        accept_manager_realtime_activation, AcceptedManagerRealtimeActivation,
        ManagerRealtimeActivationEvidence, MANAGER_REALTIME_RESOURCE,
    },
    shadow_screen::PAPER_WORKBENCH_SCREEN_ID as N07_PAPER_WORKBENCH_SCREEN_ID,
};
use thiserror::Error;
use tokio::{
    io::{AsyncReadExt as _, AsyncWriteExt as _},
    net::TcpStream,
    sync::RwLock,
};
use tracing::{info, warn};
use tracing_subscriber::EnvFilter;
use ts_transport::{
    BoundedSourceClient, CapabilityNegotiator, SourceTransportConfig, TransportLimits,
};
use uuid::Uuid;

const MAX_SECRET_FILE_BYTES: u64 = 1024 * 1024;
const ANALYTICS_SCREEN_SCHEMA_VERSION: &str = "execution.analytics.screen.v1";
const PAPER_WORKBENCH_SHADOW_SCHEMA_VERSION: &str = "execution.paper-workbench.shadow-panel.v1";
const PAPER_WORKBENCH_SCREEN_ID: &str = "EXECUTION_PAPER_WORKBENCH_SCREEN";
const MANAGER_V2_RESOURCE: &str = "execution:manager-v2:read";
const CURRENT_SOURCE_RESOURCE_PREFIX: &str = "execution:current-source:";
const QUERY_ANALYTICS_SCHEMA_VERSION: &str = "execution.query-analytics-envelope.v1";

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum RuntimeGate {
    Disabled,
    Enabled,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum RealtimeAuthorityMode {
    LegacyShadow,
    ManagerProjection,
}

#[derive(Clone)]
enum AcceptedRealtimeAuthority {
    Legacy(Box<AcceptedRealtimeActivation>),
    Manager(Box<AcceptedManagerRealtimeActivation>),
}

impl RuntimeGate {
    const fn is_enabled(self) -> bool {
        matches!(self, Self::Enabled)
    }
}

impl From<bool> for RuntimeGate {
    fn from(value: bool) -> Self {
        if value {
            Self::Enabled
        } else {
            Self::Disabled
        }
    }
}

#[derive(Clone)]
struct AppState {
    environment: String,
    verifier: DelegationVerifier,
    snapshot: Arc<RwLock<Option<CapabilitySnapshot>>>,
    source_probe_required: RuntimeGate,
    projection_store_required: RuntimeGate,
    projection_store_ready: Arc<RwLock<bool>>,
    projection_ingestion_required: RuntimeGate,
    projection_ingestion_ready: Arc<RwLock<bool>>,
    realtime_required: RuntimeGate,
    realtime_poller_ready: Arc<RwLock<bool>>,
    projection_store: Option<PgProjectionStore>,
    realtime_hub: Option<RealtimeHub>,
    realtime_activation: Option<AcceptedRealtimeAuthority>,
    realtime_replay_limit: usize,
    realtime_heartbeat: Duration,
    realtime_epoch_jitter: Duration,
    realtime_freshness_policy: FreshnessPolicy,
    realtime_venue_session: VenueSessionState,
    analytics_query_enabled: RuntimeGate,
    analytics_source_profile: DeliveryProfile,
    shadow_query_enabled: RuntimeGate,
    paper_workbench_shadow_enabled: RuntimeGate,
    query_cursor_codec: Option<CursorCodec>,
    shadow_query_freshness_policy: FreshnessPolicy,
    manager_v2_client: Option<ManagerV2Client>,
    manager_v2_profile_id: Option<String>,
    manager_shared_admission_maximum_rps: u16,
    manager_shared_admission_maximum_concurrency: u16,
    manager_shared_admission_maximum_wait: Duration,
    manager_shared_admission_lease_ttl: Duration,
    manager_shared_cache_ttl: Duration,
    manager_catalogue_memo: Arc<ProfileTtlMemo<ManagerCatalogue>>,
    manager_compatibility: Arc<ManagerCompatibilityAuthority>,
    current_source_map: Arc<CurrentSourceMap>,
    current_gateway_acceptance: Arc<CurrentGatewayAcceptance>,
}

#[derive(Debug)]
struct EdgeConfig {
    bind_address: SocketAddr,
    health_bind_address: SocketAddr,
    environment: String,
    tls_certificate_file: PathBuf,
    tls_private_key_file: PathBuf,
    tls_client_ca_file: PathBuf,
    delegation_jwks_file: PathBuf,
    delegation_issuer: String,
    delegation_audience: String,
    delegation_maximum_ttl_seconds: i64,
    source_origin: String,
    source_ca_file: PathBuf,
    source_client_identity_file: Option<PathBuf>,
    source_api_key_file: Option<PathBuf>,
    source_gateway_digest: String,
    source_probes_enabled: RuntimeGate,
    manager_v2_read_enabled: RuntimeGate,
    manager_v2_profile_id: Option<String>,
    manager_compatibility: Arc<ManagerCompatibilityAuthority>,
    manager_projection_enabled: RuntimeGate,
    manager_projection_rebuild_authorized: RuntimeGate,
    manager_projection_rollback_authorized: RuntimeGate,
    manager_projection_failed_epoch_id: Option<Uuid>,
    manager_projection_retained_epoch_id: Option<Uuid>,
    manager_projection_owner_digest: Option<String>,
    /// P4-E class cadence ladder. Leaving all three values unset preserves
    /// the accepted single cadence exactly.
    manager_projection_class_intervals: ManagerProjectionClassIntervals,
    /// Opt-in source-fact JSON bounds; not allocator/RSS or SQL working-set limits.
    manager_projection_materialization_limits: Option<ManagerMaterializationLimits>,
    manager_projection_s1_source_id: Option<String>,
    /// Recent window of the accumulating projection feeds in days; 0 = off (full history), which is the default.
    manager_projection_retention_days: u32,
    /// Ceiling on SOURCE pages read per feed and cycle (200 rows per page); 1..=1000, default 400.
    manager_projection_maximum_feed_pages: usize,
    manager_event_ledger_enabled: RuntimeGate,
    manager_event_ledger_reanchor_authorized: RuntimeGate,
    manager_event_ledger_admission_file: Option<PathBuf>,
    manager_event_ledger_state_file: Option<PathBuf>,
    manager_event_ledger_poll_interval: Duration,
    manager_event_ledger_page_rows: u16,
    manager_shared_admission_maximum_rps: u16,
    manager_shared_admission_maximum_concurrency: u16,
    manager_shared_admission_maximum_wait: Duration,
    manager_shared_admission_lease_ttl: Duration,
    manager_shared_cache_ttl: Duration,
    manager_catalogue_cache_ttl: Duration,
    probe_alpha_id: Option<String>,
    probe_interval: Duration,
    transport_limits: TransportLimits,
    projection_ingestion_enabled: RuntimeGate,
    projection_database_url_file: Option<PathBuf>,
    realtime_sse_enabled: RuntimeGate,
    realtime_authority_mode: RealtimeAuthorityMode,
    realtime_activation_manifest_file: Option<PathBuf>,
    realtime_queue_capacity: usize,
    realtime_replay_limit: usize,
    realtime_poll_interval: Duration,
    realtime_poll_batch: usize,
    realtime_heartbeat: Duration,
    realtime_epoch_jitter: Duration,
    realtime_freshness_policy: FreshnessPolicy,
    realtime_venue_session: VenueSessionState,
    analytics_query_enabled: RuntimeGate,
    analytics_source_profile: DeliveryProfile,
    shadow_query_enabled: RuntimeGate,
    paper_workbench_shadow_enabled: RuntimeGate,
    query_cursor_keys_file: Option<PathBuf>,
    query_cursor_active_key_id: String,
    query_cursor_ttl: Duration,
    shadow_query_freshness_policy: FreshnessPolicy,
}

struct RuntimeFeatureConfig {
    source_probes_enabled: RuntimeGate,
    projection_ingestion_enabled: RuntimeGate,
    projection_database_url_file: Option<PathBuf>,
    realtime_sse_enabled: RuntimeGate,
    realtime_authority_mode: RealtimeAuthorityMode,
    realtime_activation_manifest_file: Option<PathBuf>,
    analytics_query_enabled: RuntimeGate,
    analytics_source_profile: DeliveryProfile,
    shadow_query_enabled: RuntimeGate,
    paper_workbench_shadow_enabled: RuntimeGate,
    query_cursor_keys_file: Option<PathBuf>,
    query_cursor_active_key_id: String,
    query_cursor_ttl: Duration,
    shadow_query_freshness_policy: FreshnessPolicy,
}

impl EdgeConfig {
    fn projection_store_required(&self) -> RuntimeGate {
        RuntimeGate::from(
            self.projection_ingestion_enabled.is_enabled()
                || self.manager_projection_enabled.is_enabled()
                || self.manager_event_ledger_enabled.is_enabled()
                || self.realtime_sse_enabled.is_enabled()
                || self.analytics_query_enabled.is_enabled()
                || self.shadow_query_enabled.is_enabled()
                || self.manager_v2_read_enabled.is_enabled(),
        )
    }

    #[allow(clippy::too_many_lines)] // Keep one auditable fail-closed environment parser.
    fn from_environment() -> Result<Self, ConfigError> {
        let environment = required("EDGE_ENVIRONMENT")?;
        if !matches!(environment.as_str(), "paper" | "sandbox" | "live") {
            return Err(ConfigError::Invalid("EDGE_ENVIRONMENT"));
        }
        let bind_address = value_or("EDGE_BIND_ADDRESS", "0.0.0.0:8443")
            .parse()
            .map_err(|_| ConfigError::Invalid("EDGE_BIND_ADDRESS"))?;
        let health_bind_address: SocketAddr =
            value_or("EDGE_HEALTH_BIND_ADDRESS", "127.0.0.1:9100")
                .parse()
                .map_err(|_| ConfigError::Invalid("EDGE_HEALTH_BIND_ADDRESS"))?;
        if !health_bind_address.ip().is_loopback() {
            return Err(ConfigError::Invalid("EDGE_HEALTH_BIND_ADDRESS"));
        }
        let probe_interval_seconds = bounded_usize("EDGE_PROBE_INTERVAL_SECONDS", 30, 5, 300)?;
        let runtime = runtime_features_from_environment()?;
        let manager_v2_read_enabled =
            RuntimeGate::from(strict_boolean("EDGE_MANAGER_V2_READ_ENABLED", false)?);
        let manager_v2_profile_id =
            manager_v2_profile_from_environment(&environment, manager_v2_read_enabled)?;
        let manager_compatibility = Arc::new(manager_source_identity_pinned(
            manager_compatibility_from_release(
                &environment,
                manager_v2_profile_id.as_deref(),
                optional_release_var("EDGE_MANAGER_CATALOGUE_RELEASE_FILE")?.as_deref(),
                optional_release_var("EDGE_MANAGER_CATALOGUE_RELEASE_SHA256")?.as_deref(),
            )?,
            &environment,
            manager_v2_profile_id.as_deref(),
            optional_release_var("EDGE_MANAGER_SOURCE_DB_PIN_FILE")?.as_deref(),
            optional_release_var("EDGE_MANAGER_SOURCE_DB_PIN_SHA256")?.as_deref(),
        )?);
        let manager_projection_enabled =
            RuntimeGate::from(strict_boolean("EDGE_MANAGER_PROJECTION_ENABLED", false)?);
        if manager_projection_enabled.is_enabled() && !manager_v2_read_enabled.is_enabled() {
            return Err(ConfigError::Invalid("EDGE_MANAGER_PROJECTION_ENABLED"));
        }
        validate_realtime_runtime_dependencies(
            runtime.realtime_sse_enabled,
            runtime.realtime_authority_mode,
            runtime.projection_ingestion_enabled,
            manager_v2_read_enabled,
            runtime.analytics_query_enabled,
            runtime.shadow_query_enabled,
            runtime.paper_workbench_shadow_enabled,
        )?;
        let manager_projection_rebuild_authorized = RuntimeGate::from(strict_boolean(
            "EDGE_MANAGER_PROJECTION_REBUILD_AUTHORIZED",
            false,
        )?);
        if manager_projection_rebuild_authorized.is_enabled()
            && !manager_projection_enabled.is_enabled()
        {
            return Err(ConfigError::Invalid(
                "EDGE_MANAGER_PROJECTION_REBUILD_AUTHORIZED",
            ));
        }
        let manager_projection_rollback_authorized = RuntimeGate::from(strict_boolean(
            "EDGE_MANAGER_PROJECTION_ROLLBACK_AUTHORIZED",
            false,
        )?);
        if manager_projection_rollback_authorized.is_enabled()
            && !manager_projection_enabled.is_enabled()
        {
            return Err(ConfigError::Invalid(
                "EDGE_MANAGER_PROJECTION_ROLLBACK_AUTHORIZED",
            ));
        }
        let manager_projection_failed_epoch_id =
            optional_uuid("EDGE_MANAGER_PROJECTION_FAILED_EPOCH_ID")?;
        let manager_projection_retained_epoch_id =
            optional_uuid("EDGE_MANAGER_PROJECTION_RETAINED_EPOCH_ID")?;
        if manager_projection_rollback_authorized.is_enabled()
            && (manager_projection_failed_epoch_id.is_none()
                || manager_projection_retained_epoch_id.is_none()
                || manager_projection_failed_epoch_id == manager_projection_retained_epoch_id)
        {
            return Err(ConfigError::Invalid(
                "EDGE_MANAGER_PROJECTION_ROLLBACK_AUTHORIZED",
            ));
        }
        let manager_projection_owner_digest = optional("EDGE_MANAGER_PROJECTION_OWNER_DIGEST");
        if manager_projection_enabled.is_enabled()
            && !manager_projection_owner_digest
                .as_deref()
                .is_some_and(valid_sha256_digest)
        {
            return Err(ConfigError::Invalid("EDGE_MANAGER_PROJECTION_OWNER_DIGEST"));
        }
        let manager_projection_poll_interval = Duration::from_millis(bounded_usize(
            "EDGE_MANAGER_PROJECTION_POLL_INTERVAL_MS",
            2_000,
            250,
            60_000,
        )? as u64);
        let base_poll_ms = usize::try_from(manager_projection_poll_interval.as_millis())
            .map_err(|_| ConfigError::Invalid("EDGE_MANAGER_PROJECTION_POLL_INTERVAL_MS"))?;
        let manager_projection_class_intervals = ManagerProjectionClassIntervals {
            transactional: Duration::from_millis(bounded_usize(
                "EDGE_MANAGER_PROJECTION_POLL_INTERVAL_TRANSACTIONAL_MS",
                base_poll_ms,
                250,
                60_000,
            )? as u64),
            account_state: Duration::from_millis(bounded_usize(
                "EDGE_MANAGER_PROJECTION_POLL_INTERVAL_ACCOUNT_STATE_MS",
                base_poll_ms,
                250,
                60_000,
            )? as u64),
            metadata: Duration::from_millis(bounded_usize(
                "EDGE_MANAGER_PROJECTION_POLL_INTERVAL_METADATA_MS",
                base_poll_ms,
                250,
                60_000,
            )? as u64),
        };
        let manager_projection_materialization_limits =
            manager_materialization_limits_from_environment()?;
        let manager_projection_s1_source_id = optional("EDGE_MANAGER_PROJECTION_S1_SOURCE_ID");
        if manager_projection_s1_source_id
            .as_deref()
            .is_some_and(|value| !valid_sha256_digest(value))
        {
            return Err(ConfigError::Invalid("EDGE_MANAGER_PROJECTION_S1_SOURCE_ID"));
        }
        let manager_projection_retention_days = u32::try_from(bounded_usize(
            "EDGE_MANAGER_PROJECTION_RETENTION_DAYS",
            0,
            0,
            3_650,
        )?)
        .map_err(|_| ConfigError::Invalid("EDGE_MANAGER_PROJECTION_RETENTION_DAYS"))?;
        let manager_projection_maximum_feed_pages =
            bounded_usize("EDGE_MANAGER_PROJECTION_MAXIMUM_FEED_PAGES", 400, 1, 1_000)?;
        let manager_event_ledger_enabled =
            RuntimeGate::from(strict_boolean("EDGE_MANAGER_EVENT_LEDGER_ENABLED", false)?);
        if manager_event_ledger_enabled.is_enabled() && !manager_v2_read_enabled.is_enabled() {
            return Err(ConfigError::Invalid("EDGE_MANAGER_EVENT_LEDGER_ENABLED"));
        }
        let manager_event_ledger_reanchor_authorized = RuntimeGate::from(strict_boolean(
            "EDGE_MANAGER_EVENT_LEDGER_REANCHOR_AUTHORIZED",
            false,
        )?);
        if manager_event_ledger_reanchor_authorized.is_enabled()
            && !manager_event_ledger_enabled.is_enabled()
        {
            return Err(ConfigError::Invalid(
                "EDGE_MANAGER_EVENT_LEDGER_REANCHOR_AUTHORIZED",
            ));
        }
        let manager_event_ledger_admission_file =
            optional_path("EDGE_MANAGER_EVENT_LEDGER_ADMISSION_FILE");
        let manager_event_ledger_state_file = optional_path("EDGE_MANAGER_EVENT_LEDGER_STATE_FILE");
        if manager_event_ledger_enabled.is_enabled()
            && manager_event_ledger_admission_file.is_none()
        {
            return Err(ConfigError::Missing(
                "EDGE_MANAGER_EVENT_LEDGER_ADMISSION_FILE",
            ));
        }
        if manager_event_ledger_enabled.is_enabled() && manager_event_ledger_state_file.is_none() {
            return Err(ConfigError::Missing("EDGE_MANAGER_EVENT_LEDGER_STATE_FILE"));
        }
        let manager_event_ledger_poll_interval = Duration::from_millis(bounded_usize(
            "EDGE_MANAGER_EVENT_LEDGER_POLL_INTERVAL_MS",
            2_000,
            250,
            30_000,
        )? as u64);
        let manager_event_ledger_page_rows = u16::try_from(bounded_usize(
            "EDGE_MANAGER_EVENT_LEDGER_PAGE_ROWS",
            200,
            1,
            usize::from(manager_extension_contract::EVENT_LEDGER_MAXIMUM_PAGE_ROWS),
        )?)
        .map_err(|_| ConfigError::Invalid("EDGE_MANAGER_EVENT_LEDGER_PAGE_ROWS"))?;
        if manager_v2_read_enabled.is_enabled() && runtime.projection_database_url_file.is_none() {
            return Err(ConfigError::Missing("EDGE_PROJECTION_DATABASE_URL_FILE"));
        }
        let (realtime_freshness_policy, realtime_venue_session) =
            realtime_freshness_from_environment()?;
        let config = Self {
            bind_address,
            health_bind_address,
            environment,
            tls_certificate_file: required_path("EDGE_TLS_CERTIFICATE_FILE")?,
            tls_private_key_file: required_path("EDGE_TLS_PRIVATE_KEY_FILE")?,
            tls_client_ca_file: required_path("EDGE_TLS_CLIENT_CA_FILE")?,
            delegation_jwks_file: required_path("EDGE_DELEGATION_JWKS_FILE")?,
            delegation_issuer: required("EDGE_DELEGATION_ISSUER")?,
            delegation_audience: required("EDGE_DELEGATION_AUDIENCE")?,
            delegation_maximum_ttl_seconds: bounded_i64(
                "EDGE_DELEGATION_MAXIMUM_TTL_SECONDS",
                60,
                1,
                60,
            )?,
            source_origin: required("EDGE_SOURCE_ORIGIN")?,
            source_ca_file: required_path("EDGE_SOURCE_CA_FILE")?,
            source_client_identity_file: optional_path("EDGE_SOURCE_CLIENT_IDENTITY_FILE"),
            source_api_key_file: optional_path("EDGE_SOURCE_API_KEY_FILE"),
            source_gateway_digest: required("EDGE_SOURCE_GATEWAY_DIGEST")?,
            source_probes_enabled: runtime.source_probes_enabled,
            manager_v2_read_enabled,
            manager_v2_profile_id,
            manager_compatibility,
            manager_projection_enabled,
            manager_projection_rebuild_authorized,
            manager_projection_rollback_authorized,
            manager_projection_failed_epoch_id,
            manager_projection_retained_epoch_id,
            manager_projection_owner_digest,
            manager_projection_class_intervals,
            manager_projection_materialization_limits,
            manager_projection_s1_source_id,
            manager_projection_retention_days,
            manager_projection_maximum_feed_pages,
            manager_event_ledger_enabled,
            manager_event_ledger_reanchor_authorized,
            manager_event_ledger_admission_file,
            manager_event_ledger_state_file,
            manager_event_ledger_poll_interval,
            manager_event_ledger_page_rows,
            manager_shared_admission_maximum_rps: u16::try_from(bounded_usize(
                "EDGE_MANAGER_SHARED_ADMISSION_MAXIMUM_RPS",
                8,
                1,
                15,
            )?)
            .map_err(|_| ConfigError::Invalid("EDGE_MANAGER_SHARED_ADMISSION_MAXIMUM_RPS"))?,
            manager_shared_admission_maximum_concurrency: u16::try_from(bounded_usize(
                "EDGE_MANAGER_SHARED_ADMISSION_MAXIMUM_CONCURRENCY",
                8,
                1,
                64,
            )?)
            .map_err(|_| {
                ConfigError::Invalid("EDGE_MANAGER_SHARED_ADMISSION_MAXIMUM_CONCURRENCY")
            })?,
            manager_shared_admission_maximum_wait: Duration::from_millis(bounded_usize(
                "EDGE_MANAGER_SHARED_ADMISSION_MAXIMUM_WAIT_MS",
                1_000,
                10,
                5_000,
            )? as u64),
            manager_shared_admission_lease_ttl: Duration::from_millis(bounded_usize(
                "EDGE_MANAGER_SHARED_ADMISSION_LEASE_TTL_MS",
                7_000,
                500,
                35_000,
            )? as u64),
            manager_shared_cache_ttl: Duration::from_millis(bounded_usize(
                "EDGE_MANAGER_SHARED_CACHE_TTL_MS",
                750,
                50,
                5_000,
            )? as u64),
            // Process-local copy of the validated catalogue; 0 disables it.
            manager_catalogue_cache_ttl: Duration::from_millis(bounded_usize(
                "EDGE_MANAGER_CATALOGUE_CACHE_TTL_MS",
                30_000,
                0,
                300_000,
            )? as u64),
            probe_alpha_id: optional("EDGE_PROBE_ALPHA_ID"),
            probe_interval: Duration::from_secs(probe_interval_seconds as u64),
            transport_limits: transport_limits_from_environment()?,
            projection_ingestion_enabled: runtime.projection_ingestion_enabled,
            projection_database_url_file: runtime.projection_database_url_file,
            realtime_sse_enabled: runtime.realtime_sse_enabled,
            realtime_authority_mode: runtime.realtime_authority_mode,
            realtime_activation_manifest_file: runtime.realtime_activation_manifest_file,
            realtime_queue_capacity: bounded_usize("EDGE_REALTIME_QUEUE_CAPACITY", 256, 8, 4096)?,
            realtime_replay_limit: bounded_usize("EDGE_REALTIME_REPLAY_LIMIT", 1024, 1, 2048)?,
            realtime_poll_interval: Duration::from_millis(bounded_usize(
                "EDGE_REALTIME_POLL_INTERVAL_MS",
                100,
                25,
                5000,
            )? as u64),
            realtime_poll_batch: bounded_usize("EDGE_REALTIME_POLL_BATCH", 512, 1, 2048)?,
            realtime_heartbeat: Duration::from_secs(bounded_usize(
                "EDGE_REALTIME_HEARTBEAT_SECONDS",
                15,
                5,
                60,
            )? as u64),
            realtime_epoch_jitter: Duration::from_millis(bounded_usize(
                "EDGE_REALTIME_EPOCH_JITTER_MS",
                5000,
                0,
                30_000,
            )? as u64),
            realtime_freshness_policy,
            realtime_venue_session,
            analytics_query_enabled: runtime.analytics_query_enabled,
            analytics_source_profile: runtime.analytics_source_profile,
            shadow_query_enabled: runtime.shadow_query_enabled,
            paper_workbench_shadow_enabled: runtime.paper_workbench_shadow_enabled,
            query_cursor_keys_file: runtime.query_cursor_keys_file,
            query_cursor_active_key_id: runtime.query_cursor_active_key_id,
            query_cursor_ttl: runtime.query_cursor_ttl,
            shadow_query_freshness_policy: runtime.shadow_query_freshness_policy,
        };
        if config.manager_v2_read_enabled.is_enabled()
            && !manager_projection_command::valid_source_admission_timing(
                config.manager_shared_admission_maximum_wait,
                config.manager_shared_admission_lease_ttl,
            )
        {
            return Err(ConfigError::Invalid(
                "EDGE_MANAGER_SHARED_ADMISSION_LEASE_TTL_MS",
            ));
        }
        Ok(config)
    }
}

fn runtime_features_from_environment() -> Result<RuntimeFeatureConfig, ConfigError> {
    let source_probes_enabled =
        RuntimeGate::from(strict_boolean("EDGE_SOURCE_PROBES_ENABLED", false)?);
    let projection_ingestion_enabled =
        RuntimeGate::from(strict_boolean("EDGE_PROJECTION_INGESTION_ENABLED", false)?);
    let realtime_sse_enabled =
        RuntimeGate::from(strict_boolean("EDGE_REALTIME_SSE_ENABLED", false)?);
    let realtime_authority_mode =
        match value_or("EDGE_REALTIME_AUTHORITY_MODE", "legacy_shadow").as_str() {
            "legacy_shadow" => RealtimeAuthorityMode::LegacyShadow,
            "manager_projection" => RealtimeAuthorityMode::ManagerProjection,
            _ => return Err(ConfigError::Invalid("EDGE_REALTIME_AUTHORITY_MODE")),
        };
    let realtime_activation_manifest_file = optional_path("EDGE_REALTIME_ACTIVATION_MANIFEST_FILE");
    let analytics_query_enabled =
        RuntimeGate::from(strict_boolean("EDGE_ANALYTICS_QUERY_ENABLED", false)?);
    let shadow_query_enabled =
        RuntimeGate::from(strict_boolean("EDGE_SHADOW_QUERY_ENABLED", false)?);
    let paper_workbench_shadow_enabled = RuntimeGate::from(strict_boolean(
        "EDGE_PAPER_WORKBENCH_SHADOW_ENABLED",
        false,
    )?);
    if paper_workbench_shadow_enabled.is_enabled() && !shadow_query_enabled.is_enabled() {
        return Err(ConfigError::Invalid("EDGE_PAPER_WORKBENCH_SHADOW_ENABLED"));
    }
    command_relay_runtime_gate(strict_boolean("EDGE_COMMAND_RELAY_ENABLED", false)?)?;
    let projection_database_url_file = optional_path("EDGE_PROJECTION_DATABASE_URL_FILE");
    if (projection_ingestion_enabled.is_enabled()
        || realtime_sse_enabled.is_enabled()
        || analytics_query_enabled.is_enabled()
        || shadow_query_enabled.is_enabled())
        && projection_database_url_file.is_none()
    {
        return Err(ConfigError::Missing("EDGE_PROJECTION_DATABASE_URL_FILE"));
    }
    if realtime_sse_enabled.is_enabled() && realtime_activation_manifest_file.is_none() {
        return Err(ConfigError::Missing(
            "EDGE_REALTIME_ACTIVATION_MANIFEST_FILE",
        ));
    }
    let query_cursor_keys_file = optional_path("EDGE_QUERY_CURSOR_KEYS_FILE");
    if shadow_query_enabled.is_enabled() && query_cursor_keys_file.is_none() {
        return Err(ConfigError::Missing("EDGE_QUERY_CURSOR_KEYS_FILE"));
    }
    let shadow_query_freshness_policy = FreshnessPolicy {
        policy_version: value_or(
            "EDGE_SHADOW_QUERY_FRESHNESS_POLICY_VERSION",
            "paper.shadow-query.v1",
        ),
        warning_after_ms: bounded_i64(
            "EDGE_SHADOW_QUERY_FRESHNESS_WARNING_AFTER_MS",
            5_000,
            0,
            86_400_000,
        )?,
        stale_after_ms: bounded_i64(
            "EDGE_SHADOW_QUERY_FRESHNESS_STALE_AFTER_MS",
            30_000,
            1,
            86_400_000,
        )?,
        maximum_future_skew_ms: bounded_i64(
            "EDGE_SHADOW_QUERY_MAXIMUM_FUTURE_SKEW_MS",
            2_000,
            0,
            60_000,
        )?,
    };
    shadow_query_freshness_policy
        .validate()
        .map_err(|_| ConfigError::Invalid("EDGE_SHADOW_QUERY_FRESHNESS_POLICY"))?;
    Ok(RuntimeFeatureConfig {
        source_probes_enabled,
        projection_ingestion_enabled,
        projection_database_url_file,
        realtime_sse_enabled,
        realtime_authority_mode,
        realtime_activation_manifest_file,
        analytics_query_enabled,
        analytics_source_profile: delivery_profile(&value_or(
            "EDGE_ANALYTICS_SOURCE_PROFILE",
            "fixture",
        ))?,
        shadow_query_enabled,
        paper_workbench_shadow_enabled,
        query_cursor_keys_file,
        query_cursor_active_key_id: value_or("EDGE_QUERY_CURSOR_ACTIVE_KEY_ID", "shadow-q1"),
        query_cursor_ttl: Duration::from_secs(bounded_usize(
            "EDGE_QUERY_CURSOR_TTL_SECONDS",
            300,
            30,
            3_600,
        )? as u64),
        shadow_query_freshness_policy,
    })
}

fn validate_realtime_runtime_dependencies(
    realtime_sse_enabled: RuntimeGate,
    authority_mode: RealtimeAuthorityMode,
    projection_ingestion_enabled: RuntimeGate,
    manager_v2_read_enabled: RuntimeGate,
    analytics_query_enabled: RuntimeGate,
    shadow_query_enabled: RuntimeGate,
    paper_workbench_shadow_enabled: RuntimeGate,
) -> Result<(), ConfigError> {
    if realtime_sse_enabled.is_enabled() {
        let dependencies_ready = match authority_mode {
            RealtimeAuthorityMode::LegacyShadow => {
                projection_ingestion_enabled.is_enabled()
                    && shadow_query_enabled.is_enabled()
                    && paper_workbench_shadow_enabled.is_enabled()
            }
            RealtimeAuthorityMode::ManagerProjection => {
                manager_v2_read_enabled.is_enabled() && analytics_query_enabled.is_enabled()
            }
        };
        if !dependencies_ready {
            return Err(ConfigError::Invalid("EDGE_REALTIME_SSE_ENABLED"));
        }
    }
    Ok(())
}

fn manager_v2_profile_from_environment(
    environment: &str,
    manager_v2_read_enabled: RuntimeGate,
) -> Result<Option<String>, ConfigError> {
    let profile_id = optional("EDGE_MANAGER_V2_PROFILE_ID");
    if manager_v2_read_enabled.is_enabled()
        && !profile_id
            .as_deref()
            .is_some_and(|value| manager_profile_matches_environment(environment, value))
    {
        return Err(ConfigError::Invalid("EDGE_MANAGER_V2_PROFILE_ID"));
    }
    Ok(profile_id)
}

fn realtime_freshness_from_environment() -> Result<(FreshnessPolicy, VenueSessionState), ConfigError>
{
    let policy = FreshnessPolicy {
        policy_version: value_or(
            "EDGE_REALTIME_FRESHNESS_POLICY_VERSION",
            "paper.realtime.v1",
        ),
        warning_after_ms: bounded_i64(
            "EDGE_REALTIME_FRESHNESS_WARNING_AFTER_MS",
            2_000,
            0,
            86_400_000,
        )?,
        stale_after_ms: bounded_i64(
            "EDGE_REALTIME_FRESHNESS_STALE_AFTER_MS",
            10_000,
            1,
            86_400_000,
        )?,
        maximum_future_skew_ms: bounded_i64(
            "EDGE_REALTIME_MAXIMUM_FUTURE_SKEW_MS",
            2_000,
            0,
            60_000,
        )?,
    };
    policy
        .validate()
        .map_err(|_| ConfigError::Invalid("EDGE_REALTIME_FRESHNESS_POLICY"))?;
    let session = venue_session(&value_or("EDGE_REALTIME_VENUE_SESSION", "UNKNOWN"))?;
    Ok((policy, session))
}

fn transport_limits_from_environment() -> Result<TransportLimits, ConfigError> {
    Ok(TransportLimits {
        connect_timeout: Duration::from_millis(bounded_usize(
            "EDGE_CONNECT_TIMEOUT_MS",
            2_000,
            100,
            5_000,
        )? as u64),
        request_timeout: Duration::from_millis(bounded_usize(
            "EDGE_REQUEST_TIMEOUT_MS",
            5_000,
            250,
            15_000,
        )? as u64),
        queue_timeout: Duration::from_millis(
            bounded_usize("EDGE_QUEUE_TIMEOUT_MS", 250, 10, 2_000)? as u64,
        ),
        retry_backoff: Duration::from_millis(
            bounded_usize("EDGE_RETRY_BACKOFF_MS", 100, 0, 1_000)? as u64,
        ),
        maximum_concurrency: bounded_usize("EDGE_MAXIMUM_CONCURRENCY", 32, 1, 128)?,
        maximum_response_bytes: bounded_usize(
            "EDGE_MAXIMUM_RESPONSE_BYTES",
            2 * 1024 * 1024,
            1_024,
            8 * 1024 * 1024,
        )?,
        maximum_retries: u8::try_from(bounded_usize("EDGE_MAXIMUM_RETRIES", 1, 0, 2)?)
            .map_err(|_| ConfigError::Invalid("EDGE_MAXIMUM_RETRIES"))?,
    })
}

#[tokio::main]
async fn main() -> Result<(), ServiceError> {
    ensure_crypto_provider();
    tracing_subscriber::fmt()
        .json()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();
    match env::args().nth(1).as_deref() {
        Some("healthcheck") => healthcheck().await,
        Some("projection-check") => projection_check(false).await,
        Some("projection-migrate") => projection_check(true).await,
        Some("d4-prepare-building") => d4_command::prepare_building().await.map_err(Into::into),
        Some("d4-qualify") => d4_command::qualify().await.map_err(Into::into),
        Some("manager-projection-once") => {
            manager_projection_command::run_once_cli(&EdgeConfig::from_environment()?)
                .await
                .map_err(Into::into)
        }
        Some("manager-projection-rebuild-once") => {
            manager_projection_command::run_rebuild_once_cli(&EdgeConfig::from_environment()?)
                .await
                .map_err(Into::into)
        }
        Some("manager-projection-rollback-once") => {
            manager_projection_command::run_rollback_once_cli(&EdgeConfig::from_environment()?)
                .await
                .map_err(Into::into)
        }
        Some("manager-projection-run") => {
            manager_projection_command::run_forever(&EdgeConfig::from_environment()?)
                .await
                .map_err(Into::into)
        }
        Some("manager-event-ledger-once") => {
            manager_event_ledger_command::run_once_cli(&EdgeConfig::from_environment()?)
                .await
                .map_err(Into::into)
        }
        Some("manager-event-ledger-reanchor") => {
            manager_event_ledger_command::run_reanchor_cli(&EdgeConfig::from_environment()?)
                .await
                .map_err(Into::into)
        }
        Some("manager-event-ledger-run") => {
            manager_event_ledger_command::run_forever(&EdgeConfig::from_environment()?)
                .await
                .map_err(Into::into)
        }
        Some("serve") | None => serve(EdgeConfig::from_environment()?).await,
        Some(_) => Err(ServiceError::UnsupportedCommand),
    }
}

#[allow(clippy::too_many_lines)] // Startup composition stays explicit and ordered for auditability.
async fn serve(config: EdgeConfig) -> Result<(), ServiceError> {
    let EdgeTlsMaterial {
        certificate,
        private_key,
        client_ca,
    } = edge_tls_material(&config)?;
    let jwks = read_text(&config.delegation_jwks_file)?;
    let projection_store = connect_projection_store(&config).await?;
    let query_cursor_codec = query_cursor_codec(&config)?;
    let realtime_activation = load_realtime_activation(&config)?;

    let verifier = DelegationVerifier::from_jwks_json(
        &jwks,
        &config.delegation_issuer,
        &config.delegation_audience,
        config.delegation_maximum_ttl_seconds,
        3,
    )?;
    let (negotiator, manager_v2_client) = source_clients(&config)?;
    let manager_compatibility = Arc::clone(&config.manager_compatibility);
    let current_source_map = Arc::new(CurrentSourceMap::canonical()?);
    let current_gateway_acceptance = Arc::new(CurrentGatewayAcceptance::canonical()?);
    // N16B is compatibility-only. Loading the immutable contract at startup
    // catches source-pack drift, while EDGE_COMMAND_RELAY_ENABLED remains
    // source-dark:07's durable relay is not an authenticated HTTP adapter.
    // A read assertion or feature flag cannot install the missing PM provider.
    let _current_protective_acceptance = CurrentProtectiveAcceptance::canonical()?;
    let initial_snapshot = if config.source_probes_enabled.is_enabled() {
        Some(negotiator.probe(config.probe_alpha_id.as_deref()).await)
    } else {
        None
    };
    let snapshot = Arc::new(RwLock::new(initial_snapshot));
    let projection_store_ready = Arc::new(RwLock::new(projection_store.is_some()));
    // Connecting to PostgreSQL is not proof that the source mapper is running.
    // The D4 ingestor must explicitly publish readiness after it owns a locked
    // BUILDING epoch; until then an enabled ingestion gate stays fail-closed.
    let projection_ingestion_ready = Arc::new(RwLock::new(false));
    let realtime_poller_ready = Arc::new(RwLock::new(!config.realtime_sse_enabled.is_enabled()));
    let realtime_hub = if config.realtime_sse_enabled.is_enabled() {
        Some(RealtimeHub::new(config.realtime_queue_capacity)?)
    } else {
        None
    };
    let state = AppState {
        environment: config.environment.clone(),
        verifier,
        snapshot: Arc::clone(&snapshot),
        source_probe_required: config.source_probes_enabled,
        projection_store_required: config.projection_store_required(),
        projection_store_ready: Arc::clone(&projection_store_ready),
        projection_ingestion_required: config.projection_ingestion_enabled,
        projection_ingestion_ready: Arc::clone(&projection_ingestion_ready),
        realtime_required: config.realtime_sse_enabled,
        realtime_poller_ready: Arc::clone(&realtime_poller_ready),
        projection_store: projection_store.clone(),
        realtime_hub: realtime_hub.clone(),
        realtime_activation,
        realtime_replay_limit: config.realtime_replay_limit,
        realtime_heartbeat: config.realtime_heartbeat,
        realtime_epoch_jitter: config.realtime_epoch_jitter,
        realtime_freshness_policy: config.realtime_freshness_policy.clone(),
        realtime_venue_session: config.realtime_venue_session,
        analytics_query_enabled: config.analytics_query_enabled,
        analytics_source_profile: config.analytics_source_profile,
        shadow_query_enabled: config.shadow_query_enabled,
        paper_workbench_shadow_enabled: config.paper_workbench_shadow_enabled,
        query_cursor_codec,
        shadow_query_freshness_policy: config.shadow_query_freshness_policy.clone(),
        manager_v2_client,
        manager_v2_profile_id: config.manager_v2_profile_id.clone(),
        manager_shared_admission_maximum_rps: config.manager_shared_admission_maximum_rps,
        manager_shared_admission_maximum_concurrency: config
            .manager_shared_admission_maximum_concurrency,
        manager_shared_admission_maximum_wait: config.manager_shared_admission_maximum_wait,
        manager_shared_admission_lease_ttl: config.manager_shared_admission_lease_ttl,
        manager_shared_cache_ttl: config.manager_shared_cache_ttl,
        manager_catalogue_memo: Arc::new(ProfileTtlMemo::new(config.manager_catalogue_cache_ttl)),
        manager_compatibility,
        current_source_map,
        current_gateway_acceptance,
    };

    spawn_background_tasks(
        &config,
        negotiator,
        snapshot,
        projection_store,
        projection_store_ready,
        realtime_poller_ready,
        realtime_hub,
    );

    let private_app = private_router(state.clone());
    let health_app = health_router(state);
    let tls = RustlsConfig::from_config(Arc::new(mtls_server_config(
        &certificate,
        &private_key,
        &client_ca,
    )?));
    info!(bind_address = %config.bind_address, "starting private execution edge");
    let private_server =
        axum_server::bind_rustls(config.bind_address, tls).serve(private_app.into_make_service());
    let health_listener = tokio::net::TcpListener::bind(config.health_bind_address).await?;
    let health_server = axum::serve(health_listener, health_app);
    tokio::select! {
        result = private_server => result.map_err(ServiceError::Server),
        result = health_server => result.map_err(ServiceError::Io),
        result = tokio::signal::ctrl_c() => {
            result.map_err(ServiceError::Io)?;
            info!("shutdown signal received");
            Ok(())
        }
    }
}

struct EdgeTlsMaterial {
    certificate: Vec<u8>,
    private_key: Vec<u8>,
    client_ca: Vec<u8>,
}

fn edge_tls_material(config: &EdgeConfig) -> Result<EdgeTlsMaterial, ServiceError> {
    Ok(EdgeTlsMaterial {
        certificate: read_file(&config.tls_certificate_file)?,
        private_key: read_file(&config.tls_private_key_file)?,
        client_ca: read_file(&config.tls_client_ca_file)?,
    })
}

fn source_clients(
    config: &EdgeConfig,
) -> Result<(CapabilityNegotiator, Option<ManagerV2Client>), ServiceError> {
    let source_material = source_material(config)?;
    let source_client = BoundedSourceClient::new(SourceTransportConfig {
        source_origin: &config.source_origin,
        root_ca_pem: &source_material.ca,
        client_identity_pem: source_material.identity.as_deref(),
        source_api_key: source_material.api_key.as_deref().map(str::trim),
        observed_gateway_digest: &config.source_gateway_digest,
        limits: config.transport_limits.clone(),
    })?;
    let manager_v2_client = manager_v2_client_from_config(
        config,
        &source_material.ca,
        source_material.identity.as_deref(),
    )?;
    Ok((CapabilityNegotiator::new(source_client), manager_v2_client))
}

struct SourceMaterial {
    ca: Vec<u8>,
    identity: Option<Vec<u8>>,
    api_key: Option<String>,
}

fn source_material(config: &EdgeConfig) -> Result<SourceMaterial, ServiceError> {
    Ok(SourceMaterial {
        ca: read_file(&config.source_ca_file)?,
        identity: config
            .source_client_identity_file
            .as_deref()
            .map(read_file)
            .transpose()?,
        api_key: config
            .source_api_key_file
            .as_deref()
            .map(read_text)
            .transpose()?,
    })
}

fn manager_v2_client_from_config(
    config: &EdgeConfig,
    source_ca: &[u8],
    source_identity: Option<&[u8]>,
) -> Result<Option<ManagerV2Client>, ServiceError> {
    if !config.manager_v2_read_enabled.is_enabled() {
        return Ok(None);
    }
    let client_identity_pem =
        source_identity.ok_or(ConfigError::Missing("EDGE_SOURCE_CLIENT_IDENTITY_FILE"))?;
    let profile_id = config
        .manager_v2_profile_id
        .as_deref()
        .ok_or(ConfigError::Missing("EDGE_MANAGER_V2_PROFILE_ID"))?;
    Ok(Some(ManagerV2Client::new(ManagerV2ClientConfig {
        source_proxy_origin: &config.source_origin,
        profile_id,
        root_ca_pem: source_ca,
        client_identity_pem,
        limits: ManagerV2ClientLimits::default(),
    })?))
}

async fn connect_projection_store(
    config: &EdgeConfig,
) -> Result<Option<PgProjectionStore>, ServiceError> {
    projection_resources::validate_legacy_configuration()?;
    if !config.projection_ingestion_enabled.is_enabled()
        && !config.realtime_sse_enabled.is_enabled()
        && !config.analytics_query_enabled.is_enabled()
        && !config.shadow_query_enabled.is_enabled()
        && !config.manager_v2_read_enabled.is_enabled()
    {
        return Ok(None);
    }
    let database_url_file = config
        .projection_database_url_file
        .as_deref()
        .ok_or(ConfigError::Missing("EDGE_PROJECTION_DATABASE_URL_FILE"))?;
    let database_url = read_text(database_url_file)?;
    let store = projection_resources::connect_legacy(database_url.trim()).await?;
    store.ping().await?;
    Ok(Some(store))
}

fn query_cursor_codec(config: &EdgeConfig) -> Result<Option<CursorCodec>, ServiceError> {
    if !config.shadow_query_enabled.is_enabled() {
        return Ok(None);
    }
    let path = config
        .query_cursor_keys_file
        .as_deref()
        .ok_or(ConfigError::Missing("EDGE_QUERY_CURSOR_KEYS_FILE"))?;
    let raw = read_text(path)?;
    let serialized: BTreeMap<String, String> = serde_json::from_str(&raw)
        .map_err(|_| ConfigError::Invalid("EDGE_QUERY_CURSOR_KEYS_FILE"))?;
    let keys = serialized
        .into_iter()
        .map(|(key_id, secret)| (key_id, secret.into_bytes()))
        .collect();
    CursorCodec::new(
        config.query_cursor_active_key_id.clone(),
        keys,
        config.query_cursor_ttl,
    )
    .map(Some)
    .map_err(ServiceError::Query)
}

fn load_realtime_activation(
    config: &EdgeConfig,
) -> Result<Option<AcceptedRealtimeAuthority>, ServiceError> {
    if !config.realtime_sse_enabled.is_enabled() {
        return Ok(None);
    }
    let path = config
        .realtime_activation_manifest_file
        .as_deref()
        .ok_or(ConfigError::Missing(
            "EDGE_REALTIME_ACTIVATION_MANIFEST_FILE",
        ))?;
    let raw = read_text(path)?;
    match config.realtime_authority_mode {
        RealtimeAuthorityMode::LegacyShadow => {
            let evidence: RealtimeActivationEvidence = serde_json::from_str(&raw)
                .map_err(|_| ConfigError::Invalid("EDGE_REALTIME_ACTIVATION_MANIFEST_FILE"))?;
            accept_realtime_activation(evidence)
                .map(Box::new)
                .map(AcceptedRealtimeAuthority::Legacy)
                .map(Some)
                .map_err(|_| ConfigError::Invalid("EDGE_REALTIME_ACTIVATION_MANIFEST_FILE").into())
        }
        RealtimeAuthorityMode::ManagerProjection => {
            let evidence: ManagerRealtimeActivationEvidence = serde_json::from_str(&raw)
                .map_err(|_| ConfigError::Invalid("EDGE_REALTIME_ACTIVATION_MANIFEST_FILE"))?;
            let accepted = accept_manager_realtime_activation(evidence)
                .map_err(|_| ConfigError::Invalid("EDGE_REALTIME_ACTIVATION_MANIFEST_FILE"))?;
            let profile_id = config
                .manager_v2_profile_id
                .as_deref()
                .ok_or(ConfigError::Missing("EDGE_MANAGER_V2_PROFILE_ID"))?;
            accepted
                .profile(&config.environment, profile_id)
                .map_err(|_| ConfigError::Invalid("EDGE_REALTIME_ACTIVATION_MANIFEST_FILE"))?;
            Ok(Some(AcceptedRealtimeAuthority::Manager(Box::new(accepted))))
        }
    }
}

fn spawn_background_tasks(
    config: &EdgeConfig,
    negotiator: CapabilityNegotiator,
    snapshot: Arc<RwLock<Option<CapabilitySnapshot>>>,
    projection_store: Option<PgProjectionStore>,
    projection_store_ready: Arc<RwLock<bool>>,
    realtime_poller_ready: Arc<RwLock<bool>>,
    realtime_hub: Option<RealtimeHub>,
) {
    if config.source_probes_enabled.is_enabled() {
        let probe_alpha_id = config.probe_alpha_id.clone();
        let probe_interval = config.probe_interval;
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(probe_interval);
            interval.tick().await;
            loop {
                interval.tick().await;
                let next = negotiator.probe(probe_alpha_id.as_deref()).await;
                *snapshot.write().await = Some(next);
            }
        });
    }
    if let Some(store) = projection_store.clone() {
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(10));
            interval.tick().await;
            loop {
                interval.tick().await;
                *projection_store_ready.write().await = store.ping().await.is_ok();
            }
        });
    }
    if let (Some(store), Some(hub)) = (projection_store, realtime_hub) {
        tokio::spawn(realtime_journal_poller(RealtimeJournalPoller {
            store,
            hub,
            authority_mode: config.realtime_authority_mode,
            poll_interval: config.realtime_poll_interval,
            poll_batch: config.realtime_poll_batch,
            freshness_policy: config.realtime_freshness_policy.clone(),
            venue_session: config.realtime_venue_session,
            ready: realtime_poller_ready,
        }));
    }
}

fn private_router(state: AppState) -> Router {
    Router::new()
        .route("/internal/v1/compatibility", get(compatibility))
        .route("/internal/v1/realtime/snapshot", get(realtime_snapshot))
        .route("/internal/v2/manager/catalogue", get(manager_catalogue))
        .route(
            "/internal/v2/manager/capabilities",
            get(manager_capabilities),
        )
        .route(
            "/internal/v2/manager/projections/:kind",
            get(manager_projection),
        )
        .route(
            "/internal/v2/manager/relations/:schema/:relation",
            get(manager_relation_records),
        )
        // EDS-11R4 is intentionally a fixed two-route extension.  It shares
        // the existing profile-bound Manager mTLS/JWT boundary, but never
        // becomes a generic source URL or relation browser.
        .route(
            "/internal/v2/manager/market/latest",
            get(manager_market_latest),
        )
        .route("/internal/v2/manager/publication", get(manager_publication))
        .route(
            "/internal/v2/manager/market/candles",
            get(manager_market_candles),
        )
        .route(
            "/internal/v1/current-source/screens/:screen_id",
            get(current_source_screen),
        )
        .route(
            "/internal/v1/current-source/screens/:screen_id/sources/:source_id/relations/:relation",
            get(current_source_relation),
        )
        .route("/internal/v1/realtime/stream", get(realtime_stream))
        .route(
            "/internal/v1/screens/gate-r2/:approval_id/capital-preview",
            post(capital_preview),
        )
        .route(
            "/internal/v1/screens/blotter/orders/:order_id/funnel",
            get(order_funnel),
        )
        .route(
            "/internal/v1/screens/alpha-360/:alpha_id/insight-previews",
            post(insight_previews),
        )
        .route(
            "/internal/v1/screens/portfolio-360/:portfolio_id/correlation",
            get(portfolio_correlation),
        )
        .route(
            "/internal/v1/screens/portfolio-360/:portfolio_id/capital-ledger",
            get(capital_ledger),
        )
        .route(
            "/internal/v1/screens/account-broker-360/:binding_id/exposure",
            get(binding_exposure),
        )
        .route(
            "/internal/v1/screens/paper-workbench/:deployment_id/:panel/query",
            post(paper_workbench_shadow_query),
        )
        .route(
            "/internal/v1/query-analytics/:subject_kind/:subject_id",
            get(manager_query_analytics),
        )
        .with_state(state)
        .merge(edge_service::scoped_backend::uncommissioned_router())
}

fn health_router(state: AppState) -> Router {
    Router::new()
        .route("/livez", get(livez))
        .route("/readyz", get(readyz))
        .with_state(state)
}

async fn compatibility(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let Some(token) = bearer(&headers) else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    if state
        .verifier
        .verify_read(
            token,
            &RequiredRead {
                environment: &state.environment,
                resource: None,
            },
        )
        .is_err()
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    match state.snapshot.read().await.clone() {
        Some(snapshot) => Json(snapshot).into_response(),
        None => StatusCode::SERVICE_UNAVAILABLE.into_response(),
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ManagerPageQuery {
    limit: Option<u16>,
    cursor: Option<String>,
}

#[derive(Serialize)]
struct ManagerProblemBody {
    error: ManagerProblem,
}

#[derive(Serialize)]
struct ManagerProblem {
    code: &'static str,
    message: &'static str,
}

#[derive(Serialize)]
struct ManagerSourceIdentityProblemBody<'a> {
    error: ManagerSourceIdentityProblem<'a>,
}

#[derive(Serialize)]
struct ManagerSourceIdentityProblem<'a> {
    code: &'static str,
    message: &'static str,
    reason: &'static str,
    pinned_database_name: &'a str,
    observed_database_name: Option<&'a str>,
}

#[derive(Debug, Serialize)]
struct CurrentSourceScreenResponse<'a> {
    schema_version: &'static str,
    authority: &'static str,
    environment: &'a str,
    profile_id: &'a str,
    profile_baseline: FactClassification,
    screen: &'a CurrentScreenBinding,
    capabilities: Vec<&'a CurrentCapabilityBinding>,
    sources: Vec<&'a CurrentSourceBinding>,
}

#[derive(Debug, Serialize)]
struct CurrentSourceRelationResponse<T: Serialize> {
    schema_version: &'static str,
    authority: &'static str,
    environment: String,
    profile_id: String,
    screen_id: String,
    source_id: String,
    adapter: AdapterKind,
    relation: String,
    classification: FactClassification,
    availability: &'static str,
    source: T,
}

struct CurrentSourceRelationContext {
    environment: String,
    profile_id: String,
    screen_id: String,
    source_id: String,
    adapter: AdapterKind,
    relation: String,
}

#[derive(Debug, Serialize)]
struct CurrentSourceProblemBody {
    error: CurrentSourceProblem,
}

#[derive(Debug, Serialize)]
struct CurrentSourceProblem {
    code: &'static str,
    message: &'static str,
    classification: FactClassification,
    availability: &'static str,
    reason_code: Option<String>,
}

async fn current_source_screen(
    State(state): State<AppState>,
    AxumPath(screen_id): AxumPath<String>,
    headers: HeaderMap,
) -> Response {
    let profile = match current_source_authorize(&state, &headers, &screen_id) {
        Ok(profile) => profile,
        Err(response) => return response,
    };
    let Ok(screen) = state.current_source_map.screen(&screen_id) else {
        return current_source_problem(
            StatusCode::NOT_FOUND,
            "CURRENT_SOURCE_SCREEN_UNKNOWN",
            "The requested screen is not part of the current-source contract.",
            FactClassification::SourceDoesNotCurrentlyExist,
            "UNAVAILABLE",
            None,
        );
    };
    let capabilities_by_id = state.current_source_map.capabilities_by_id();
    let capabilities = screen
        .read_capabilities
        .iter()
        .chain(screen.action_capabilities.iter())
        .filter_map(|id| capabilities_by_id.get(id.as_str()).copied())
        .collect::<Vec<_>>();
    let source_ids = capabilities
        .iter()
        .flat_map(|capability| capability.source_bindings.iter())
        .collect::<BTreeSet<_>>();
    let sources = state
        .current_source_map
        .source_bindings
        .iter()
        .filter(|source| source_ids.contains(&source.id))
        .collect::<Vec<_>>();
    manager_json_response(
        StatusCode::OK,
        CurrentSourceScreenResponse {
            schema_version: CURRENT_SOURCE_CONTRACT_VERSION,
            authority: "PORTAL_EXECUTION_EDGE",
            environment: &state.environment,
            profile_id: &profile.manager_profile_id,
            profile_baseline: profile.baseline,
            screen,
            capabilities,
            sources,
        },
    )
}

async fn current_source_relation(
    State(state): State<AppState>,
    AxumPath((screen_id, source_id, relation)): AxumPath<(String, String, String)>,
    Query(query): Query<ManagerPageQuery>,
    headers: HeaderMap,
) -> Response {
    let profile = match current_source_authorize(&state, &headers, &screen_id) {
        Ok(profile) => profile,
        Err(response) => return response,
    };
    let Ok(source) = state
        .current_source_map
        .screen_source(&screen_id, &source_id)
    else {
        return current_source_problem(
            StatusCode::NOT_FOUND,
            "CURRENT_SOURCE_BINDING_UNKNOWN",
            "The source is not bound to the requested screen.",
            FactClassification::SourceDoesNotCurrentlyExist,
            "UNAVAILABLE",
            None,
        );
    };
    current_source_relation_from_manager(
        &state, screen_id, source_id, relation, query, profile, source,
    )
    .await
}

#[allow(clippy::too_many_lines)] // The source-as-is validation chain must remain visible in order.
async fn current_source_relation_from_manager(
    state: &AppState,
    screen_id: String,
    source_id: String,
    relation: String,
    query: ManagerPageQuery,
    profile: &current_source_compat::ProfileBinding,
    source: &CurrentSourceBinding,
) -> Response {
    if source.adapter != AdapterKind::ManagerV2 {
        return current_source_problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "CURRENT_SOURCE_ADAPTER_NOT_ACTIVATED",
            "The mapped source adapter is not activated in this Edge runtime.",
            FactClassification::SupportedButNotActivated,
            "UNAVAILABLE",
            None,
        );
    }
    let relation_id = format!("public.{relation}");
    if !source.relations.contains(&relation_id) {
        return current_source_problem(
            StatusCode::NOT_FOUND,
            "CURRENT_SOURCE_RELATION_UNKNOWN",
            "The relation is not part of the selected screen source binding.",
            FactClassification::SourceDoesNotCurrentlyExist,
            "UNAVAILABLE",
            None,
        );
    }
    let Some(client) = state.manager_v2_client.as_ref() else {
        return current_source_problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "CURRENT_SOURCE_MANAGER_NOT_ACTIVATED",
            "The Manager-v2 source is not activated for this profile.",
            FactClassification::SupportedButNotActivated,
            "UNAVAILABLE",
            None,
        );
    };
    let limit = match manager_page_limit(query.limit) {
        Ok(limit) => limit,
        Err(response) => return response,
    };
    let catalogue = match fetch_manager_catalogue(state, &profile.manager_profile_id, client).await
    {
        Ok(catalogue) => catalogue,
        Err(response) => return response,
    };
    let manager_authority = match bind_manager_authority(state, &profile.manager_profile_id) {
        Ok(authority) => authority,
        Err(response) => return response,
    };
    if let Err(error) = manager_authority.validate_catalogue(&catalogue) {
        return manager_authority_error_response(&error);
    }
    if let Err(error) = state
        .current_source_map
        .validate_manager_source(source, &catalogue)
    {
        return current_source_mapping_error(&error);
    }
    let Some(catalogued_relation) = catalogue.relation("public", &relation) else {
        return current_source_problem(
            StatusCode::BAD_GATEWAY,
            "CURRENT_SOURCE_CATALOGUE_DRIFT",
            "The pinned relation is absent from the authenticated Manager catalogue.",
            FactClassification::SupportedButNotActivated,
            "UNAVAILABLE",
            None,
        );
    };
    let Ok(cursor) = query
        .cursor
        .map(|value| OpaqueCursor::from_relation_round_trip(value, catalogued_relation))
        .transpose()
    else {
        return current_source_problem(
            StatusCode::BAD_REQUEST,
            "CURRENT_SOURCE_CURSOR_INVALID",
            "The cursor is not valid for the selected relation and catalogue.",
            FactClassification::Connected,
            "UNAVAILABLE",
            None,
        );
    };
    let Ok(request) =
        manager_authority.relation_page_request(&catalogue, &relation_id, cursor.as_ref(), limit)
    else {
        return current_source_problem(
            StatusCode::BAD_REQUEST,
            "CURRENT_SOURCE_CURSOR_INVALID",
            "The cursor is not valid for the selected relation and catalogue.",
            FactClassification::Connected,
            "UNAVAILABLE",
            None,
        );
    };
    let context = CurrentSourceRelationContext {
        environment: state.environment.clone(),
        profile_id: profile.manager_profile_id.clone(),
        screen_id,
        source_id,
        adapter: source.adapter,
        relation: relation_id,
    };
    current_source_manager_read_response(
        admitted_manager_execute(state, &profile.manager_profile_id, client, &request).await,
        context,
    )
}

fn current_source_manager_read_response(
    read: Result<ManagerRead, ManagerDispatchError>,
    context: CurrentSourceRelationContext,
) -> Response {
    match read {
        Ok(ManagerRead::Available(ManagerPayload::RelationRecords(envelope))) => {
            manager_json_response(
                StatusCode::OK,
                CurrentSourceRelationResponse {
                    schema_version: CURRENT_SOURCE_CONTRACT_VERSION,
                    authority: "PORTAL_EXECUTION_EDGE",
                    environment: context.environment,
                    profile_id: context.profile_id,
                    screen_id: context.screen_id,
                    source_id: context.source_id,
                    adapter: context.adapter,
                    relation: context.relation,
                    classification: FactClassification::Connected,
                    availability: "AVAILABLE",
                    source: envelope,
                },
            )
        }
        Ok(ManagerRead::Available(_)) => current_source_problem(
            StatusCode::BAD_GATEWAY,
            "CURRENT_SOURCE_PAYLOAD_MISMATCH",
            "Manager returned a payload for a different operation.",
            FactClassification::Connected,
            "UNAVAILABLE",
            None,
        ),
        Ok(ManagerRead::Unavailable(unavailable)) => current_source_problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "CURRENT_SOURCE_UNAVAILABLE",
            "The mapped current source is temporarily unavailable.",
            FactClassification::Connected,
            "UNAVAILABLE",
            Some(unavailable.reason_code().to_owned()),
        ),
        Err(ManagerDispatchError::Client(error)) => current_source_client_error(&error),
        Err(ManagerDispatchError::AdmissionDenied(reason)) => current_source_problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "N21_SHARED_SOURCE_ADMISSION_DENIED",
            "The shared source budget is temporarily exhausted.",
            FactClassification::Connected,
            "UNAVAILABLE",
            Some(match reason {
                SourceAdmissionDenyReason::ConcurrencyExhausted => {
                    "SHARED_CONCURRENCY_EXHAUSTED".to_owned()
                }
                SourceAdmissionDenyReason::RateBudgetExhausted => {
                    "SHARED_RATE_BUDGET_EXHAUSTED".to_owned()
                }
            }),
        ),
        Err(ManagerDispatchError::AdmissionUnavailable) => current_source_problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "N21_SHARED_SOURCE_ADMISSION_UNAVAILABLE",
            "The shared source admission authority is unavailable.",
            FactClassification::Connected,
            "UNAVAILABLE",
            Some("SHARED_ADMISSION_FAIL_CLOSED".to_owned()),
        ),
    }
}

fn current_source_authorize<'a>(
    state: &'a AppState,
    headers: &HeaderMap,
    screen_id: &str,
) -> Result<&'a current_source_compat::ProfileBinding, Response> {
    let token = bearer(headers).ok_or_else(|| StatusCode::UNAUTHORIZED.into_response())?;
    let resource = format!("{CURRENT_SOURCE_RESOURCE_PREFIX}{screen_id}:read");
    let claims = state
        .verifier
        .verify_read(
            token,
            &RequiredRead {
                environment: &state.environment,
                resource: Some(&resource),
            },
        )
        .map_err(|_| StatusCode::FORBIDDEN.into_response())?;
    let profile = current_execution_profile(&state.environment).ok_or_else(|| {
        current_source_problem(
            StatusCode::INTERNAL_SERVER_ERROR,
            "CURRENT_SOURCE_ENVIRONMENT_INVALID",
            "The Edge environment cannot be mapped to an Execution profile.",
            FactClassification::SourceDoesNotCurrentlyExist,
            "UNAVAILABLE",
            None,
        )
    })?;
    let binding = state
        .current_source_map
        .profile(profile)
        .map_err(|error| current_source_mapping_error(&error))?;
    if claims.profile_id.as_deref() != Some(binding.manager_profile_id.as_str())
        || state.manager_v2_profile_id.as_deref() != Some(binding.manager_profile_id.as_str())
    {
        return Err(StatusCode::FORBIDDEN.into_response());
    }
    state
        .current_gateway_acceptance
        .authorize_query(&state.environment, &binding.manager_profile_id, screen_id)
        .map_err(|_| {
            current_source_problem(
                StatusCode::NOT_FOUND,
                "CURRENT_SOURCE_QUERY_NOT_ACCEPTED",
                "The requested screen is outside the accepted current Query release.",
                FactClassification::SupportedButNotActivated,
                "UNAVAILABLE",
                Some("N15B_QUERY_CAPABILITY_NOT_ACCEPTED".to_owned()),
            )
        })?;
    Ok(binding)
}

/// Authorizes a read from the Portal-owned Manager projection.
///
/// Unlike `current_source_authorize`, this path never dispatches a source
/// request and therefore must not inherit N15B's single-screen read-through
/// permit. It still binds the exact delegated resource, environment, Manager
/// profile and the canonical current-source screen inventory before the N25
/// repository can be reached.
fn manager_projection_authorize(
    state: &AppState,
    headers: &HeaderMap,
    screen_id: &str,
) -> Result<(), Response> {
    let token = bearer(headers).ok_or_else(|| StatusCode::UNAUTHORIZED.into_response())?;
    let resource = format!("{CURRENT_SOURCE_RESOURCE_PREFIX}{screen_id}:read");
    let claims = state
        .verifier
        .verify_read(
            token,
            &RequiredRead {
                environment: &state.environment,
                resource: Some(&resource),
            },
        )
        .map_err(|_| StatusCode::FORBIDDEN.into_response())?;
    let profile = current_execution_profile(&state.environment)
        .ok_or_else(|| StatusCode::FORBIDDEN.into_response())?;
    let binding = state
        .current_source_map
        .profile(profile)
        .map_err(|error| current_source_mapping_error(&error))?;
    state
        .current_source_map
        .screen(screen_id)
        .map_err(|error| current_source_mapping_error(&error))?;
    let accepted = accepted_projection_profile(
        &state.environment,
        binding.manager_profile_id.as_str(),
        state.manager_v2_profile_id.as_deref(),
    )
    .ok_or_else(|| StatusCode::FORBIDDEN.into_response())?;
    if claims.profile_id.as_deref() != Some(accepted) {
        return Err(StatusCode::FORBIDDEN.into_response());
    }
    Ok(())
}

/// Manager profiles, besides the compiled current-source binding of the environment, that may read the
/// Portal-owned projection (N25 query-analytics). Exact `(environment, profile)` tuples only, never a prefix.
const EXTRA_PROJECTION_PROFILES: [(&str, &str); 1] = [("paper", "PAPER_OKX_SWAP")];

/// The profile a projection read is authorised for: the Edge's own bound profile, and only when it is the
/// compiled binding of the environment or an exact allow-listed tuple for that environment.
fn accepted_projection_profile<'a>(
    environment: &str,
    binding_profile: &'a str,
    bound_profile: Option<&'a str>,
) -> Option<&'a str> {
    let bound = bound_profile?;
    if bound == binding_profile
        || EXTRA_PROJECTION_PROFILES
            .iter()
            .any(|(env, profile)| *env == environment && *profile == bound)
    {
        Some(bound)
    } else {
        None
    }
}

fn current_execution_profile(environment: &str) -> Option<ExecutionProfile> {
    match environment {
        "paper" => Some(ExecutionProfile::Paper),
        "sandbox" => Some(ExecutionProfile::Sandbox),
        "live" => Some(ExecutionProfile::Live),
        _ => None,
    }
}

fn current_source_mapping_error(error: &MappingError) -> Response {
    let code = match error {
        MappingError::ManagerRelationMissing(_) => "CURRENT_SOURCE_CATALOGUE_DRIFT",
        _ => "CURRENT_SOURCE_CONTRACT_REJECTED",
    };
    current_source_problem(
        StatusCode::BAD_GATEWAY,
        code,
        "The current-source mapping does not match its authenticated source.",
        FactClassification::SupportedButNotActivated,
        "UNAVAILABLE",
        None,
    )
}

fn current_source_client_error(error: &ManagerV2ClientError) -> Response {
    let (status, code) = match error {
        ManagerV2ClientError::QueueSaturated
        | ManagerV2ClientError::QueueClosed
        | ManagerV2ClientError::RequestFailed
        | ManagerV2ClientError::RateLimited { .. } => (
            StatusCode::SERVICE_UNAVAILABLE,
            "CURRENT_SOURCE_TRANSPORT_UNAVAILABLE",
        ),
        _ => (
            StatusCode::BAD_GATEWAY,
            "CURRENT_SOURCE_UPSTREAM_CONTRACT_REJECTED",
        ),
    };
    let response = current_source_problem(
        status,
        code,
        "The current source did not satisfy the bounded transport contract.",
        FactClassification::Connected,
        "UNAVAILABLE",
        None,
    );
    if let ManagerV2ClientError::RateLimited { retry_after } = error {
        with_retry_after(response, *retry_after)
    } else {
        response
    }
}

fn with_retry_after(mut response: Response, retry_after: Option<Duration>) -> Response {
    if let Some(delay) = retry_after {
        let seconds = delay
            .as_secs()
            .saturating_add(u64::from(delay.subsec_nanos() != 0));
        if let Ok(value) = HeaderValue::from_str(&seconds.to_string()) {
            response.headers_mut().insert(RETRY_AFTER, value);
        }
    }
    response
}

fn current_source_problem(
    status: StatusCode,
    code: &'static str,
    message: &'static str,
    classification: FactClassification,
    availability: &'static str,
    reason_code: Option<String>,
) -> Response {
    manager_json_response(
        status,
        CurrentSourceProblemBody {
            error: CurrentSourceProblem {
                code,
                message,
                classification,
                availability,
                reason_code,
            },
        },
    )
}

async fn manager_catalogue(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let access = match manager_request_client(&state, &headers) {
        Ok(access) => access,
        Err(response) => return response,
    };
    manager_catalogue_response(
        admitted_manager_execute(
            &state,
            access.profile_id,
            access.client,
            &access.authority.catalogue_request(),
        )
        .await,
        &access.authority,
    )
}

async fn manager_capabilities(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let access = match manager_request_client(&state, &headers) {
        Ok(access) => access,
        Err(response) => return response,
    };
    manager_capabilities_response(
        admitted_manager_execute(
            &state,
            access.profile_id,
            access.client,
            &access.authority.capabilities_request(),
        )
        .await,
        &access.authority,
    )
}

async fn manager_projection(
    State(state): State<AppState>,
    AxumPath(kind): AxumPath<String>,
    Query(query): Query<ManagerPageQuery>,
    headers: HeaderMap,
) -> Response {
    let access = match manager_request_client(&state, &headers) {
        Ok(access) => access,
        Err(response) => return response,
    };
    let Some(kind) = ProjectionKind::from_path_segment(&kind) else {
        return manager_problem(
            StatusCode::BAD_REQUEST,
            "MANAGER_V2_INVALID_PROJECTION",
            "The requested Manager projection is not part of the fixed contract.",
        );
    };
    let limit = match manager_page_limit(query.limit) {
        Ok(limit) => limit,
        Err(response) => return response,
    };
    let catalogue = match fetch_manager_catalogue(&state, access.profile_id, access.client).await {
        Ok(catalogue) => catalogue,
        Err(response) => return response,
    };
    let Ok(cursor) = query
        .cursor
        .map(|value| OpaqueCursor::from_projection_round_trip(value, &catalogue, kind))
        .transpose()
    else {
        return manager_problem(
            StatusCode::BAD_REQUEST,
            "MANAGER_V2_INVALID_CURSOR",
            "The Manager pagination cursor is invalid for this request.",
        );
    };
    let Ok(request) = access
        .authority
        .projection_request(&catalogue, kind, cursor.as_ref(), limit)
    else {
        return manager_problem(
            StatusCode::BAD_GATEWAY,
            "MANAGER_V2_AUTHORITY_REJECTED",
            "The Manager projection is not accepted by the compatibility authority.",
        );
    };
    manager_read_response(
        admitted_manager_execute(&state, access.profile_id, access.client, &request).await,
        |payload| match payload {
            ManagerPayload::Projection(envelope) => Some(envelope),
            _ => None,
        },
    )
}

async fn manager_relation_records(
    State(state): State<AppState>,
    AxumPath((schema, relation)): AxumPath<(String, String)>,
    Query(query): Query<ManagerPageQuery>,
    headers: HeaderMap,
) -> Response {
    let access = match manager_request_client(&state, &headers) {
        Ok(access) => access,
        Err(response) => return response,
    };
    if !manager_identifier(&schema) || !manager_identifier(&relation) {
        return manager_problem(
            StatusCode::BAD_REQUEST,
            "MANAGER_V2_INVALID_RELATION",
            "The requested Manager relation is invalid.",
        );
    }
    let limit = match manager_page_limit(query.limit) {
        Ok(limit) => limit,
        Err(response) => return response,
    };
    let catalogue = match fetch_manager_catalogue(&state, access.profile_id, access.client).await {
        Ok(catalogue) => catalogue,
        Err(response) => return response,
    };
    let Some(catalogued_relation) = catalogue.relation(&schema, &relation) else {
        return manager_problem(
            StatusCode::NOT_FOUND,
            "MANAGER_V2_RELATION_NOT_CATALOGUED",
            "The requested relation is not present in the active Manager catalogue.",
        );
    };
    let Ok(cursor) = query
        .cursor
        .map(|value| OpaqueCursor::from_relation_round_trip(value, catalogued_relation))
        .transpose()
    else {
        return manager_problem(
            StatusCode::BAD_REQUEST,
            "MANAGER_V2_INVALID_CURSOR",
            "The Manager pagination cursor is invalid for this relation.",
        );
    };
    let relation_id = format!("{schema}.{relation}");
    let Ok(request) =
        access
            .authority
            .relation_page_request(&catalogue, &relation_id, cursor.as_ref(), limit)
    else {
        return manager_problem(
            StatusCode::BAD_GATEWAY,
            "MANAGER_V2_AUTHORITY_REJECTED",
            "The Manager relation is not accepted by the compatibility authority.",
        );
    };
    manager_read_response(
        admitted_manager_execute(&state, access.profile_id, access.client, &request).await,
        |payload| match payload {
            ManagerPayload::RelationRecords(envelope) => Some(envelope),
            _ => None,
        },
    )
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ManagerMarketLatestQuery {
    venue: String,
    instrument: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ManagerMarketCandlesQuery {
    venue: String,
    instrument: String,
    interval: String,
    from_ms: i64,
    to_ms: i64,
    point_limit: u16,
}

/// Relays one profile-bound current observation.  The Edge validates the
/// named product query before it can reach the private Source Proxy; it never
/// lets a caller choose a route, source, profile or credential.
async fn manager_market_latest(
    State(state): State<AppState>,
    Query(query): Query<ManagerMarketLatestQuery>,
    headers: HeaderMap,
) -> Response {
    let access = match manager_extension_request_client(&state, &headers) {
        Ok(access) => access,
        Err(response) => return response,
    };
    let Ok(request) = ManagerExtensionRequest::market_latest(query.venue, query.instrument) else {
        return manager_problem(
            StatusCode::BAD_REQUEST,
            "MANAGER_MARKET_QUERY_INVALID",
            "The market observation query is outside the fixed contract.",
        );
    };
    manager_extension_read_response(
        admitted_manager_extension_execute(&state, access.profile_id, access.client, &request)
            .await,
        |read| match read {
            ManagerExtensionRead::Market(envelope) => Some(envelope.into_wire()),
            _ => None,
        },
    )
}

/// Relays the one fixed Manager publication page.  No argument exists: any
/// query string is refused, the Edge validates the envelope and byte bound and
/// carries the TS document unchanged (no revision stamping, no store).
async fn manager_publication(
    State(state): State<AppState>,
    RawQuery(query): RawQuery,
    headers: HeaderMap,
) -> Response {
    let access = match manager_extension_request_client(&state, &headers) {
        Ok(access) => access,
        Err(response) => return response,
    };
    if query.is_some_and(|query| !query.is_empty()) {
        return manager_problem(
            StatusCode::BAD_REQUEST,
            "MANAGER_PUBLICATION_QUERY_INVALID",
            "The Manager publication read takes no query arguments.",
        );
    }
    let request = ManagerExtensionRequest::publication();
    let read =
        admitted_manager_extension_execute(&state, access.profile_id, access.client, &request)
            .await;
    if matches!(
        &read,
        Err(ManagerExtensionDispatchError::Client(
            ManagerV2ClientError::ResponseTooLarge
                | ManagerV2ClientError::Extension(ExtensionContractError::PublicationTooLarge)
        ))
    ) {
        return manager_problem(
            StatusCode::BAD_GATEWAY,
            "MANAGER_PUBLICATION_RESPONSE_TOO_LARGE",
            "The Manager publication is above the single-page byte bound.",
        );
    }
    manager_extension_read_response(read, |read| match read {
        ManagerExtensionRead::Publication(envelope) => Some(envelope.into_wire()),
        _ => None,
    })
}

/// Relays one bounded current OHLCV range.  Query range and cardinality stay
/// fixed in `manager-extension-contract`; the browser sees only the Portal
/// BFF DTO after Control API validates this source envelope.
async fn manager_market_candles(
    State(state): State<AppState>,
    Query(query): Query<ManagerMarketCandlesQuery>,
    headers: HeaderMap,
) -> Response {
    let access = match manager_extension_request_client(&state, &headers) {
        Ok(access) => access,
        Err(response) => return response,
    };
    let Ok(request) = ManagerExtensionRequest::market_candles(
        query.venue,
        query.instrument,
        query.interval,
        query.from_ms,
        query.to_ms,
        query.point_limit,
    ) else {
        return manager_problem(
            StatusCode::BAD_REQUEST,
            "MANAGER_MARKET_QUERY_INVALID",
            "The market candle query is outside the fixed contract.",
        );
    };
    manager_extension_read_response(
        admitted_manager_extension_execute(&state, access.profile_id, access.client, &request)
            .await,
        |read| match read {
            ManagerExtensionRead::Market(envelope) => Some(envelope.into_wire()),
            _ => None,
        },
    )
}

struct AuthorizedManagerRequest<'a> {
    client: &'a ManagerV2Client,
    authority: BoundManagerAuthority<'a>,
    profile_id: &'a str,
}

/// Extension operations intentionally do not bind the relation/catalogue
/// authority: their source revision, path, query vocabulary and response
/// schema are sealed in `manager-extension-contract` instead.  They still use
/// exactly the same delegated resource and profile/environment binding as a
/// normal Manager read.
struct AuthorizedManagerExtensionRequest<'a> {
    client: &'a ManagerV2Client,
    profile_id: &'a str,
}

fn manager_extension_request_client<'a>(
    state: &'a AppState,
    headers: &HeaderMap,
) -> Result<AuthorizedManagerExtensionRequest<'a>, Response> {
    let token = bearer(headers).ok_or_else(|| StatusCode::UNAUTHORIZED.into_response())?;
    let claims = state
        .verifier
        .verify_read(
            token,
            &RequiredRead {
                environment: &state.environment,
                resource: Some(MANAGER_V2_RESOURCE),
            },
        )
        .map_err(|_| StatusCode::FORBIDDEN.into_response())?;
    if claims.profile_id.as_deref() != state.manager_v2_profile_id.as_deref() {
        return Err(StatusCode::FORBIDDEN.into_response());
    }
    let client = state.manager_v2_client.as_ref().ok_or_else(|| {
        manager_problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "MANAGER_EXTENSION_READ_DISABLED",
            "Manager extension read-through is disabled for this Edge runtime.",
        )
    })?;
    let profile_id = state
        .manager_v2_profile_id
        .as_deref()
        .ok_or_else(|| StatusCode::FORBIDDEN.into_response())?;
    Ok(AuthorizedManagerExtensionRequest { client, profile_id })
}

fn manager_request_client<'a>(
    state: &'a AppState,
    headers: &HeaderMap,
) -> Result<AuthorizedManagerRequest<'a>, Response> {
    let token = bearer(headers).ok_or_else(|| StatusCode::UNAUTHORIZED.into_response())?;
    let claims = state
        .verifier
        .verify_read(
            token,
            &RequiredRead {
                environment: &state.environment,
                resource: Some(MANAGER_V2_RESOURCE),
            },
        )
        .map_err(|_| StatusCode::FORBIDDEN.into_response())?;
    if claims.profile_id.as_deref() != state.manager_v2_profile_id.as_deref() {
        return Err(StatusCode::FORBIDDEN.into_response());
    }
    let client = state.manager_v2_client.as_ref().ok_or_else(|| {
        manager_problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "MANAGER_V2_READ_DISABLED",
            "Manager read-through is disabled for this Edge runtime.",
        )
    })?;
    let profile_id = state
        .manager_v2_profile_id
        .as_deref()
        .ok_or_else(|| StatusCode::FORBIDDEN.into_response())?;
    let authority = bind_manager_authority(state, profile_id)?;
    Ok(AuthorizedManagerRequest {
        client,
        authority,
        profile_id,
    })
}

fn bind_manager_authority<'a>(
    state: &'a AppState,
    profile_id: &str,
) -> Result<BoundManagerAuthority<'a>, Response> {
    let environment = DeploymentEnvironment::from_config(&state.environment).ok_or_else(|| {
        manager_problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "MANAGER_COMPAT_ENVIRONMENT_DENIED",
            "The Edge deployment environment is not accepted by Manager compatibility policy.",
        )
    })?;
    state
        .manager_compatibility
        .bind(ManagerRequestContext {
            environment,
            profile_id,
            delegated_resource: DELEGATED_RESOURCE,
            owner_contract_revision: manager_v2_contract::RUNTIME_CONTRACT_REVISION,
        })
        .map_err(|error| manager_authority_error_response(&error))
}

fn manager_page_limit(value: Option<u16>) -> Result<PageLimit, Response> {
    PageLimit::new(value.unwrap_or(DEFAULT_PAGE_LIMIT)).map_err(|_| {
        manager_problem(
            StatusCode::BAD_REQUEST,
            "MANAGER_V2_INVALID_PAGE_LIMIT",
            "The Manager page limit must be between 1 and 200.",
        )
    })
}

fn manager_identifier(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 63
        && matches!(value.as_bytes().first(), Some(byte) if byte.is_ascii_alphabetic() || *byte == b'_')
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
}

fn manager_profile_matches_environment(environment: &str, profile_id: &str) -> bool {
    let expected_prefix = match environment {
        "paper" => "PAPER_",
        "sandbox" => "SANDBOX_",
        "live" => "LIVE_",
        _ => return false,
    };
    profile_id.starts_with(expected_prefix)
        && (expected_prefix.len() + 2..=128).contains(&profile_id.len())
        && profile_id
            .bytes()
            .all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit() || byte == b'_')
}

#[derive(Debug)]
enum ManagerDispatchError {
    AdmissionDenied(SourceAdmissionDenyReason),
    AdmissionUnavailable,
    Client(ManagerV2ClientError),
}

/// Executes one and only one Manager request after a PostgreSQL-coordinated
/// source/profile permit. There is deliberately no retry branch: a timeout or
/// ambiguous dispatch is returned to the caller exactly once.
async fn admitted_manager_execute(
    state: &AppState,
    profile_id: &str,
    client: &ManagerV2Client,
    request: &ManagerV2Request,
) -> Result<ManagerRead, ManagerDispatchError> {
    let store = state
        .projection_store
        .as_ref()
        .ok_or(ManagerDispatchError::AdmissionUnavailable)?;
    let deadline = tokio::time::Instant::now() + state.manager_shared_admission_lease_ttl;
    let admission = store
        .acquire_source_admission(&SourceAdmissionRequest {
            source_id: "manager-v2".to_owned(),
            profile_id: profile_id.to_owned(),
            owner_id: format!("edge:{}", Uuid::now_v7()),
            maximum_requests_per_second: state.manager_shared_admission_maximum_rps,
            maximum_concurrency: state.manager_shared_admission_maximum_concurrency,
            maximum_wait: state.manager_shared_admission_maximum_wait,
            lease_ttl: state.manager_shared_admission_lease_ttl,
        })
        .await
        .map_err(|_| ManagerDispatchError::AdmissionUnavailable)?;
    let lease = match admission {
        SourceAdmissionOutcome::Accepted(lease) => lease,
        SourceAdmissionOutcome::Denied(reason) => {
            return Err(ManagerDispatchError::AdmissionDenied(reason));
        }
    };
    let result = manager_projection_command::within_source_admission_lease(
        deadline,
        lease.wait,
        client.execute(request),
    )
    .await;
    store
        .release_source_admission(&lease)
        .await
        .map_err(|_| ManagerDispatchError::AdmissionUnavailable)?;
    let read = result
        .map_err(|_| ManagerDispatchError::AdmissionUnavailable)?
        .map_err(ManagerDispatchError::Client);
    // A Manager whose catalogue changed under a remembered copy answers with a
    // contract mismatch; drop the copy so the next request re-reads it.
    if matches!(
        read,
        Err(ManagerDispatchError::Client(
            ManagerV2ClientError::Contract(_)
        ))
    ) {
        state.manager_catalogue_memo.invalidate(profile_id);
    }
    read
}

#[derive(Debug)]
enum ManagerExtensionDispatchError {
    AdmissionDenied(SourceAdmissionDenyReason),
    AdmissionUnavailable,
    Client(ManagerV2ClientError),
}

/// Executes a sealed R4/R5 extension through the same cross-replica admission
/// slot as Manager-v2 itself.  Keeping the source id identical is deliberate:
/// market/event operations cannot bypass the configured shared Manager rate
/// or concurrency budget by claiming a second source namespace.
async fn admitted_manager_extension_execute(
    state: &AppState,
    profile_id: &str,
    client: &ManagerV2Client,
    request: &ManagerExtensionRequest,
) -> Result<ManagerExtensionRead, ManagerExtensionDispatchError> {
    let store = state
        .projection_store
        .as_ref()
        .ok_or(ManagerExtensionDispatchError::AdmissionUnavailable)?;
    let deadline = tokio::time::Instant::now() + state.manager_shared_admission_lease_ttl;
    let admission = store
        .acquire_source_admission(&SourceAdmissionRequest {
            source_id: "manager-v2".to_owned(),
            profile_id: profile_id.to_owned(),
            owner_id: format!("edge-extension:{}", Uuid::now_v7()),
            maximum_requests_per_second: state.manager_shared_admission_maximum_rps,
            maximum_concurrency: state.manager_shared_admission_maximum_concurrency,
            maximum_wait: state.manager_shared_admission_maximum_wait,
            lease_ttl: state.manager_shared_admission_lease_ttl,
        })
        .await
        .map_err(|_| ManagerExtensionDispatchError::AdmissionUnavailable)?;
    let lease = match admission {
        SourceAdmissionOutcome::Accepted(lease) => lease,
        SourceAdmissionOutcome::Denied(reason) => {
            return Err(ManagerExtensionDispatchError::AdmissionDenied(reason));
        }
    };
    let result = manager_projection_command::within_source_admission_lease(
        deadline,
        lease.wait,
        client.execute_extension(request),
    )
    .await;
    store
        .release_source_admission(&lease)
        .await
        .map_err(|_| ManagerExtensionDispatchError::AdmissionUnavailable)?;
    result
        .map_err(|_| ManagerExtensionDispatchError::AdmissionUnavailable)?
        .map_err(ManagerExtensionDispatchError::Client)
}

/// Process-local, time-bounded copy of one validated answer per profile.
/// A hit never outlives `ttl` (zero disables the memo); only values the caller
/// chose to `put` are kept, so errors are never remembered.
#[derive(Debug)]
struct ProfileTtlMemo<T> {
    ttl: Duration,
    entries: Mutex<HashMap<String, (Instant, T)>>,
}

impl<T: Clone> ProfileTtlMemo<T> {
    fn new(ttl: Duration) -> Self {
        Self {
            ttl,
            entries: Mutex::new(HashMap::new()),
        }
    }

    fn get(&self, profile_id: &str) -> Option<T> {
        let entries = self.entries.lock().ok()?;
        entries
            .get(profile_id)
            .filter(|(stored_at, _)| stored_at.elapsed() < self.ttl)
            .map(|(_, value)| value.clone())
    }

    fn put(&self, profile_id: &str, value: &T) {
        if self.ttl.is_zero() {
            return;
        }
        if let Ok(mut entries) = self.entries.lock() {
            entries.insert(profile_id.to_owned(), (Instant::now(), value.clone()));
        }
    }

    fn invalidate(&self, profile_id: &str) {
        if let Ok(mut entries) = self.entries.lock() {
            entries.remove(profile_id);
        }
    }
}

async fn fetch_manager_catalogue(
    state: &AppState,
    profile_id: &str,
    client: &ManagerV2Client,
) -> Result<ManagerCatalogue, Response> {
    if let Some(catalogue) = state.manager_catalogue_memo.get(profile_id) {
        return Ok(catalogue);
    }
    let catalogue = fetch_shared_manager_catalogue(state, profile_id, client).await?;
    // Remember only a catalogue that matches the frozen authority and the
    // pinned source database; anything else is re-read on every call so a
    // repaired Manager is seen immediately.
    if catalogue_matches_release(state, profile_id, &catalogue) {
        state.manager_catalogue_memo.put(profile_id, &catalogue);
    }
    Ok(catalogue)
}

fn catalogue_matches_release(
    state: &AppState,
    profile_id: &str,
    catalogue: &ManagerCatalogue,
) -> bool {
    let authority = &state.manager_compatibility;
    let relations = authority.validate_catalogue(catalogue);
    let identity = authority.validate_source_identity(profile_id, catalogue);
    relations.is_ok() && identity.is_ok()
}

async fn fetch_shared_manager_catalogue(
    state: &AppState,
    profile_id: &str,
    client: &ManagerV2Client,
) -> Result<ManagerCatalogue, Response> {
    const SOURCE_ID: &str = "manager-v2";
    const ADAPTER_REVISION: &str = "portal.execution.manager-adapter.runtime-v1";
    const OPERATION_ID: &str = "managerCatalog";
    let store = state.projection_store.as_ref().ok_or_else(|| {
        manager_problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "N21_SHARED_CACHE_UNAVAILABLE",
            "The shared Manager catalogue cache is unavailable.",
        )
    })?;
    if let Some(cached) = store
        .load_source_read_cache(SOURCE_ID, profile_id, ADAPTER_REVISION, OPERATION_ID)
        .await
        .map_err(|_| {
            manager_problem(
                StatusCode::SERVICE_UNAVAILABLE,
                "N21_SHARED_CACHE_UNAVAILABLE",
                "The shared Manager catalogue cache is unavailable.",
            )
        })?
    {
        let body = serde_json::to_vec(&cached.response_body).map_err(|_| {
            manager_problem(
                StatusCode::BAD_GATEWAY,
                "N21_SHARED_CACHE_CONTRACT_INVALID",
                "The cached Manager catalogue no longer matches its contract.",
            )
        })?;
        return match manager_v2_contract::decode_success_for_profile(
            &ManagerV2Request::catalogue(),
            &body,
            profile_id,
        ) {
            Ok(ManagerPayload::Catalogue(envelope)) => Ok(envelope.into_data()),
            _ => Err(manager_problem(
                StatusCode::BAD_GATEWAY,
                "N21_SHARED_CACHE_CONTRACT_INVALID",
                "The cached Manager catalogue no longer matches its contract.",
            )),
        };
    }
    match admitted_manager_execute(state, profile_id, client, &ManagerV2Request::catalogue()).await
    {
        Ok(ManagerRead::Available(ManagerPayload::Catalogue(envelope))) => {
            let metadata = envelope.meta();
            let write = SourceReadCacheWrite {
                source_id: SOURCE_ID.to_owned(),
                profile_id: profile_id.to_owned(),
                adapter_revision: ADAPTER_REVISION.to_owned(),
                operation_id: OPERATION_ID.to_owned(),
                authority: metadata.authority().to_owned(),
                freshness: serde_enum_name(metadata.freshness())?,
                completeness: serde_enum_name(metadata.completeness())?,
                as_of: metadata.as_of(),
                response_body: serde_json::to_value(&envelope).map_err(|_| {
                    manager_problem(
                        StatusCode::BAD_GATEWAY,
                        "N21_SOURCE_PROVENANCE_INVALID",
                        "The Manager catalogue cannot be cached without exact provenance.",
                    )
                })?,
                ttl: state.manager_shared_cache_ttl,
            };
            store.store_source_read_cache(&write).await.map_err(|_| {
                manager_problem(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "N21_SHARED_CACHE_UNAVAILABLE",
                    "The shared Manager catalogue cache is unavailable.",
                )
            })?;
            Ok(envelope.into_data())
        }
        Ok(ManagerRead::Available(_)) => Err(manager_problem(
            StatusCode::BAD_GATEWAY,
            "MANAGER_V2_UNEXPECTED_PAYLOAD",
            "Manager returned a response that does not match the requested operation.",
        )),
        Ok(ManagerRead::Unavailable(unavailable)) => Err(manager_json_response(
            StatusCode::SERVICE_UNAVAILABLE,
            unavailable,
        )),
        Err(error) => Err(manager_dispatch_error_response(&error)),
    }
}

fn serde_enum_name<T: Serialize>(value: T) -> Result<String, Response> {
    serde_json::to_value(value)
        .ok()
        .and_then(|value| value.as_str().map(str::to_owned))
        .ok_or_else(|| {
            manager_problem(
                StatusCode::BAD_GATEWAY,
                "N21_SOURCE_PROVENANCE_INVALID",
                "The Manager source provenance is invalid.",
            )
        })
}

fn manager_dispatch_error_response(error: &ManagerDispatchError) -> Response {
    match error {
        ManagerDispatchError::Client(error) => manager_client_error_response(error),
        ManagerDispatchError::AdmissionDenied(SourceAdmissionDenyReason::ConcurrencyExhausted) => {
            manager_problem(
                StatusCode::SERVICE_UNAVAILABLE,
                "N21_SHARED_CONCURRENCY_EXHAUSTED",
                "The Edge-wide Manager concurrency budget is exhausted.",
            )
        }
        ManagerDispatchError::AdmissionDenied(SourceAdmissionDenyReason::RateBudgetExhausted) => {
            manager_problem(
                StatusCode::SERVICE_UNAVAILABLE,
                "N21_SHARED_RATE_BUDGET_EXHAUSTED",
                "The Edge-wide Manager rate budget is exhausted.",
            )
        }
        ManagerDispatchError::AdmissionUnavailable => manager_problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "N21_SHARED_ADMISSION_UNAVAILABLE",
            "The Edge-wide Manager admission authority is unavailable.",
        ),
    }
}

fn manager_extension_dispatch_error_response(error: &ManagerExtensionDispatchError) -> Response {
    match error {
        ManagerExtensionDispatchError::Client(error) => manager_client_error_response(error),
        ManagerExtensionDispatchError::AdmissionDenied(
            SourceAdmissionDenyReason::ConcurrencyExhausted,
        ) => manager_problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "N21_SHARED_CONCURRENCY_EXHAUSTED",
            "The Edge-wide Manager concurrency budget is exhausted.",
        ),
        ManagerExtensionDispatchError::AdmissionDenied(
            SourceAdmissionDenyReason::RateBudgetExhausted,
        ) => manager_problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "N21_SHARED_RATE_BUDGET_EXHAUSTED",
            "The Edge-wide Manager rate budget is exhausted.",
        ),
        ManagerExtensionDispatchError::AdmissionUnavailable => manager_problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "N21_SHARED_ADMISSION_UNAVAILABLE",
            "The Edge-wide Manager admission authority is unavailable.",
        ),
    }
}

fn manager_extension_read_response<T, F>(
    read: Result<ManagerExtensionRead, ManagerExtensionDispatchError>,
    select: F,
) -> Response
where
    T: Serialize,
    F: FnOnce(ManagerExtensionRead) -> Option<T>,
{
    match read {
        Ok(ManagerExtensionRead::Unavailable(unavailable)) => {
            manager_json_response(StatusCode::SERVICE_UNAVAILABLE, unavailable)
        }
        Ok(payload) => match select(payload) {
            Some(payload) => manager_json_response(StatusCode::OK, payload),
            None => manager_problem(
                StatusCode::BAD_GATEWAY,
                "MANAGER_EXTENSION_UNEXPECTED_PAYLOAD",
                "Manager returned a payload for a different fixed extension operation.",
            ),
        },
        Err(error) => manager_extension_dispatch_error_response(&error),
    }
}

fn manager_catalogue_response(
    read: Result<ManagerRead, ManagerDispatchError>,
    authority: &BoundManagerAuthority<'_>,
) -> Response {
    match read {
        Ok(ManagerRead::Available(ManagerPayload::Catalogue(envelope))) => {
            if let Err(error) = authority.validate_catalogue(envelope.data()) {
                return manager_authority_error_response(&error);
            }
            manager_json_response(StatusCode::OK, envelope)
        }
        Ok(ManagerRead::Available(_)) => manager_problem(
            StatusCode::BAD_GATEWAY,
            "MANAGER_V2_UNEXPECTED_PAYLOAD",
            "Manager returned a response that does not match the requested operation.",
        ),
        Ok(ManagerRead::Unavailable(unavailable)) => {
            manager_json_response(StatusCode::SERVICE_UNAVAILABLE, unavailable)
        }
        Err(error) => manager_dispatch_error_response(&error),
    }
}

fn manager_capabilities_response(
    read: Result<ManagerRead, ManagerDispatchError>,
    authority: &BoundManagerAuthority<'_>,
) -> Response {
    match read {
        Ok(ManagerRead::Available(ManagerPayload::Capabilities(envelope))) => {
            if let Err(error) = authority.validate_capabilities(envelope.data()) {
                return manager_authority_error_response(&error);
            }
            manager_json_response(StatusCode::OK, envelope)
        }
        Ok(ManagerRead::Available(_)) => manager_problem(
            StatusCode::BAD_GATEWAY,
            "MANAGER_V2_UNEXPECTED_PAYLOAD",
            "Manager returned a response that does not match the requested operation.",
        ),
        Ok(ManagerRead::Unavailable(unavailable)) => {
            manager_json_response(StatusCode::SERVICE_UNAVAILABLE, unavailable)
        }
        Err(error) => manager_dispatch_error_response(&error),
    }
}

fn manager_authority_error_response(error: &ManagerAuthorityError) -> Response {
    if let Some((reason, pinned, observed)) = error.source_identity_detail() {
        return manager_source_identity_problem(reason, pinned, observed);
    }
    let (status, code, message) = match error {
        ManagerAuthorityError::EnvironmentDenied
        | ManagerAuthorityError::ProfileDenied
        | ManagerAuthorityError::ResourceDenied
        | ManagerAuthorityError::AdapterNotDeployable => (
            StatusCode::FORBIDDEN,
            "MANAGER_COMPAT_BINDING_DENIED",
            "The Manager deployment binding is not authorized.",
        ),
        ManagerAuthorityError::TransportNotQualified => (
            StatusCode::SERVICE_UNAVAILABLE,
            "MANAGER_COMPAT_TRANSPORT_NOT_QUALIFIED",
            "The Manager transport has not been qualified for this deployment profile.",
        ),
        ManagerAuthorityError::RelationNotApproved => (
            StatusCode::NOT_FOUND,
            "MANAGER_COMPAT_RELATION_NOT_APPROVED",
            "The relation is not part of the frozen Manager compatibility surface.",
        ),
        ManagerAuthorityError::Contract(_) => (
            StatusCode::BAD_REQUEST,
            "MANAGER_COMPAT_REQUEST_INVALID",
            "The Manager request violates an opaque key, cursor or page bound.",
        ),
        _ => (
            StatusCode::BAD_GATEWAY,
            "MANAGER_COMPAT_SOURCE_DRIFT",
            "The Manager source no longer matches the accepted compatibility contract.",
        ),
    };
    manager_problem(status, code, message)
}

fn manager_read_response<T, F>(
    read: Result<ManagerRead, ManagerDispatchError>,
    select: F,
) -> Response
where
    T: Serialize,
    F: FnOnce(ManagerPayload) -> Option<T>,
{
    match read {
        Ok(ManagerRead::Available(payload)) => match select(payload) {
            Some(payload) => manager_json_response(StatusCode::OK, payload),
            None => manager_problem(
                StatusCode::BAD_GATEWAY,
                "MANAGER_V2_UNEXPECTED_PAYLOAD",
                "Manager returned a response that does not match the requested operation.",
            ),
        },
        Ok(ManagerRead::Unavailable(unavailable)) => {
            manager_json_response(StatusCode::SERVICE_UNAVAILABLE, unavailable)
        }
        Err(error) => manager_dispatch_error_response(&error),
    }
}

fn manager_client_error_response(error: &ManagerV2ClientError) -> Response {
    match error {
        ManagerV2ClientError::QueueSaturated
        | ManagerV2ClientError::QueueClosed
        | ManagerV2ClientError::RequestFailed => manager_problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "MANAGER_V2_SOURCE_UNAVAILABLE",
            "Manager source is temporarily unavailable.",
        ),
        ManagerV2ClientError::RateLimited { retry_after } => with_retry_after(
            manager_problem(
                StatusCode::SERVICE_UNAVAILABLE,
                "MANAGER_V2_SOURCE_UNAVAILABLE",
                "Manager source is temporarily unavailable.",
            ),
            *retry_after,
        ),
        // A fixed relation page can be made smaller without widening a route,
        // cursor, profile, or byte budget.  Preserve this distinction so the
        // Portal BFF can make one bounded server-owned page-size adjustment
        // instead of misclassifying valid high-density evidence as a contract
        // failure.
        ManagerV2ClientError::ResponseTooLarge
        | ManagerV2ClientError::UnexpectedHttpStatus(413) => manager_problem(
            StatusCode::PAYLOAD_TOO_LARGE,
            "MANAGER_V2_SOURCE_RESPONSE_TOO_LARGE",
            "Manager relation page exceeded the published byte limit.",
        ),
        ManagerV2ClientError::InvalidSourceProxyOrigin
        | ManagerV2ClientError::InvalidProfileId
        | ManagerV2ClientError::MissingTrustAnchor
        | ManagerV2ClientError::InvalidTrustAnchor
        | ManagerV2ClientError::MissingClientIdentity
        | ManagerV2ClientError::InvalidClientIdentity
        | ManagerV2ClientError::UnsafeLimits
        | ManagerV2ClientError::ClientConfiguration
        | ManagerV2ClientError::RedirectDenied
        | ManagerV2ClientError::ContractHeaderMismatch
        | ManagerV2ClientError::ExtensionContractHeaderMismatch
        | ManagerV2ClientError::MarketContextAdapterHeaderMismatch
        | ManagerV2ClientError::InvalidContentType
        | ManagerV2ClientError::InvalidRetryAfter
        | ManagerV2ClientError::UnexpectedHttpStatus(_)
        | ManagerV2ClientError::ExtensionUnexpectedHttpStatus(_)
        | ManagerV2ClientError::MarketContextAdapterUnexpectedHttpStatus(_)
        | ManagerV2ClientError::Contract(_)
        | ManagerV2ClientError::Extension(_) => manager_problem(
            StatusCode::BAD_GATEWAY,
            "MANAGER_V2_SOURCE_CONTRACT_REJECTED",
            "Manager source response did not satisfy the fixed read contract.",
        ),
    }
}

fn manager_json_response<T: Serialize>(status: StatusCode, payload: T) -> Response {
    let body = match serde_json::to_vec(&payload) {
        Ok(body) if body.len() <= MAXIMUM_RESPONSE_BYTES => body,
        Ok(_) => {
            return manager_problem(
                StatusCode::BAD_GATEWAY,
                "MANAGER_V2_RESPONSE_LIMIT_EXCEEDED",
                "Manager response exceeded the published byte limit.",
            );
        }
        Err(_) => {
            return manager_problem(
                StatusCode::BAD_GATEWAY,
                "MANAGER_V2_RESPONSE_SERIALIZATION_FAILED",
                "Manager response could not be serialized safely.",
            );
        }
    };
    let mut response = (status, [("content-type", "application/json")], body).into_response();
    let headers = response.headers_mut();
    headers.insert("cache-control", HeaderValue::from_static("no-store"));
    headers.insert(
        "x-content-type-options",
        HeaderValue::from_static("nosniff"),
    );
    response
}

/// 502 with a `reason` that tells the operator which pinned fact failed. Only
/// the database names are echoed, never the OID hash or any count.
fn manager_source_identity_problem(
    reason: &'static str,
    pinned: &str,
    observed: Option<&str>,
) -> Response {
    let body = ManagerSourceIdentityProblemBody {
        error: ManagerSourceIdentityProblem {
            code: SOURCE_DB_IDENTITY_MISMATCH_CODE,
            message: "The Manager reads a different database than the released identity pin.",
            reason,
            pinned_database_name: pinned,
            observed_database_name: observed,
        },
    };
    (StatusCode::BAD_GATEWAY, Json(body)).into_response()
}

fn manager_problem(status: StatusCode, code: &'static str, message: &'static str) -> Response {
    (
        status,
        Json(ManagerProblemBody {
            error: ManagerProblem { code, message },
        }),
    )
        .into_response()
}

async fn capital_preview(
    State(state): State<AppState>,
    AxumPath(approval_id): AxumPath<String>,
    headers: HeaderMap,
    Json(request): Json<CapitalPreviewRequest>,
) -> Response {
    let Ok(approval_id) = screen_identifier(approval_id) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    let resource = format!("execution:screen:gate-r2:{}", approval_id.as_str());
    let context = match analytics_context(&state, &headers, &resource).await {
        Ok(context) => context,
        Err(status) => return status.into_response(),
    };
    let requirement = context.requirement(&state);
    let read = context
        .store
        .load_capital_preview_source(
            &context.scope,
            &request.portfolio_id,
            &request.currency,
            &requirement,
        )
        .await;
    match read {
        Ok(read) => {
            let analytics = build_capital_preview(&request, &read.input);
            analytics_response(read, analytics)
        }
        Err(error) => analytics_store_error(&error),
    }
}

async fn order_funnel(
    State(state): State<AppState>,
    AxumPath(order_id): AxumPath<String>,
    headers: HeaderMap,
) -> Response {
    let Ok(order_id) = screen_identifier(order_id) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    let resource = format!("execution:screen:blotter:{}", order_id.as_str());
    let context = match analytics_context(&state, &headers, &resource).await {
        Ok(context) => context,
        Err(status) => return status.into_response(),
    };
    let requirement = context.requirement(&state);
    match context
        .store
        .load_order_funnel_source(&context.scope, &order_id, &requirement)
        .await
    {
        Ok(read) => {
            let analytics = build_order_funnel(&read.input);
            analytics_response(read, analytics)
        }
        Err(error) => analytics_store_error(&error),
    }
}

async fn insight_previews(
    State(state): State<AppState>,
    AxumPath(alpha_id): AxumPath<String>,
    headers: HeaderMap,
    Json(request): Json<InsightBatchRequest>,
) -> Response {
    let Ok(alpha_id) = screen_identifier(alpha_id) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    if request.items.iter().any(|item| item.alpha_id != alpha_id) {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let resource = format!("execution:screen:alpha-360:{}", alpha_id.as_str());
    let context = match analytics_context(&state, &headers, &resource).await {
        Ok(context) => context,
        Err(status) => return status.into_response(),
    };
    let requirement = context.requirement(&state);
    match context
        .store
        .load_insight_preview_source(&context.scope, &request.portfolio_id, &requirement)
        .await
    {
        Ok(read) => {
            let analytics = build_insight_batch(&request, &read.input);
            analytics_response(read, analytics)
        }
        Err(error) => analytics_store_error(&error),
    }
}

async fn portfolio_correlation(
    State(state): State<AppState>,
    AxumPath(portfolio_id): AxumPath<String>,
    headers: HeaderMap,
) -> Response {
    let Ok(portfolio_id) = screen_identifier(portfolio_id) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    let resource = format!("execution:screen:portfolio-360:{}", portfolio_id.as_str());
    let context = match analytics_context(&state, &headers, &resource).await {
        Ok(context) => context,
        Err(status) => return status.into_response(),
    };
    let requirement = context.requirement(&state);
    match context
        .store
        .load_correlation_source(&context.scope, &portfolio_id, &requirement)
        .await
    {
        Ok(read) => {
            let analytics = build_correlation(&read.input);
            analytics_response(read, analytics)
        }
        Err(error) => analytics_store_error(&error),
    }
}

async fn capital_ledger(
    State(state): State<AppState>,
    AxumPath(portfolio_id): AxumPath<String>,
    headers: HeaderMap,
) -> Response {
    let Ok(portfolio_id) = screen_identifier(portfolio_id) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    let resource = format!("execution:screen:portfolio-360:{}", portfolio_id.as_str());
    let context = match analytics_context(&state, &headers, &resource).await {
        Ok(context) => context,
        Err(status) => return status.into_response(),
    };
    let requirement = context.requirement(&state);
    match context
        .store
        .load_capital_ledger_source(&context.scope, &portfolio_id, &requirement)
        .await
    {
        Ok(read) => {
            let analytics = build_capital_ledger(&read.input);
            analytics_response(read, analytics)
        }
        Err(error) => analytics_store_error(&error),
    }
}

async fn binding_exposure(
    State(state): State<AppState>,
    AxumPath(binding_id): AxumPath<String>,
    headers: HeaderMap,
) -> Response {
    let Ok(binding_id) = binding_identifier(binding_id) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    let resource = format!(
        "execution:screen:account-broker-360:{}",
        binding_id.as_str()
    );
    let context = match analytics_context(&state, &headers, &resource).await {
        Ok(context) => context,
        Err(status) => return status.into_response(),
    };
    let requirement = context.requirement(&state);
    match context
        .store
        .load_binding_exposure_source(&context.scope, &binding_id, &requirement)
        .await
    {
        Ok(read) => {
            let analytics = aggregate_binding_exposure(&read.input);
            analytics_response(read, analytics)
        }
        Err(error) => analytics_store_error(&error),
    }
}

struct AnalyticsRequestContext {
    store: PgProjectionStore,
    scope: ProjectionScope,
    capability_snapshot_id: String,
    read_at: chrono::DateTime<Utc>,
}

impl AnalyticsRequestContext {
    fn requirement<'a>(&'a self, state: &AppState) -> AnalyticsReadRequirement<'a> {
        AnalyticsReadRequirement {
            expected_profile: state.analytics_source_profile,
            capability_snapshot_id: &self.capability_snapshot_id,
            read_at: self.read_at,
        }
    }
}

async fn analytics_context(
    state: &AppState,
    headers: &HeaderMap,
    resource: &str,
) -> Result<AnalyticsRequestContext, StatusCode> {
    if !state.analytics_query_enabled.is_enabled() {
        return Err(StatusCode::NOT_FOUND);
    }
    let store = state
        .projection_store
        .clone()
        .ok_or(StatusCode::SERVICE_UNAVAILABLE)?;
    let token = bearer(headers).ok_or(StatusCode::UNAUTHORIZED)?;
    let claims = state
        .verifier
        .verify_read(
            token,
            &RequiredRead {
                environment: &state.environment,
                resource: Some(resource),
            },
        )
        .map_err(|_| StatusCode::FORBIDDEN)?;
    let workspace_id =
        CanonicalId::parse(claims.workspace_id).map_err(|_| StatusCode::FORBIDDEN)?;
    let scope = ProjectionScope::new(workspace_id, state.environment.clone())
        .map_err(|_| StatusCode::FORBIDDEN)?;
    let snapshot = state.snapshot.read().await;
    let snapshot = snapshot
        .as_ref()
        .filter(|snapshot| snapshot_ready(snapshot))
        .ok_or(StatusCode::SERVICE_UNAVAILABLE)?;
    Ok(AnalyticsRequestContext {
        store,
        scope,
        capability_snapshot_id: snapshot.identity.capability_snapshot_id.clone(),
        read_at: Utc::now(),
    })
}

#[derive(Serialize, Deserialize)]
struct AnalyticsScreenEnvelope<T> {
    schema_version: String,
    epoch_id: uuid::Uuid,
    source_snapshot_id: uuid::Uuid,
    capability_snapshot_id: String,
    source_profile: DeliveryProfile,
    projection_sequence: u64,
    freshness_policy_version: String,
    read_at: chrono::DateTime<Utc>,
    analytics: DerivedAnalytics<T>,
}

fn analytics_response<I, O>(
    read: AnalyticsSourceRead<I>,
    analytics: Result<DerivedAnalytics<O>, AnalyticsError>,
) -> Response
where
    O: Serialize,
{
    match analytics {
        Ok(analytics) => Json(AnalyticsScreenEnvelope {
            schema_version: ANALYTICS_SCREEN_SCHEMA_VERSION.to_owned(),
            epoch_id: read.epoch_id,
            source_snapshot_id: read.source_snapshot_id,
            capability_snapshot_id: read.capability_snapshot_id,
            source_profile: read.source_profile,
            projection_sequence: read.projection_sequence,
            freshness_policy_version: read.freshness_policy_version,
            read_at: read.read_at,
            analytics,
        })
        .into_response(),
        Err(error) => analytics_error_response(&error),
    }
}

#[derive(Serialize)]
struct AnalyticsProblemBody {
    error: AnalyticsProblem,
}

#[derive(Serialize)]
struct AnalyticsProblem {
    code: &'static str,
    message: &'static str,
}

fn analytics_error_response(error: &AnalyticsError) -> Response {
    let (status, code, message) = analytics_error_contract(error);
    (
        status,
        Json(AnalyticsProblemBody {
            error: AnalyticsProblem { code, message },
        }),
    )
        .into_response()
}

fn analytics_error_contract(error: &AnalyticsError) -> (StatusCode, &'static str, &'static str) {
    match error {
        AnalyticsError::DecimalOverflow => (
            StatusCode::SERVICE_UNAVAILABLE,
            "ANALYTICS_ARITHMETIC_UNAVAILABLE",
            "Analytics could not be computed with exact decimal arithmetic.",
        ),
        AnalyticsError::BatchLimit { .. }
        | AnalyticsError::CorrelationEntityLimit { .. }
        | AnalyticsError::RankedPairLimit { .. } => (
            StatusCode::UNPROCESSABLE_ENTITY,
            "ANALYTICS_INPUT_LIMIT_EXCEEDED",
            "Analytics input exceeds the published bounded contract.",
        ),
        AnalyticsError::InvalidCurrency(_) => (
            StatusCode::UNPROCESSABLE_ENTITY,
            "ANALYTICS_INVALID_CURRENCY",
            "Analytics input contains an invalid currency code.",
        ),
        AnalyticsError::NegativeAmount { .. }
        | AnalyticsError::InconsistentAmount { .. }
        | AnalyticsError::LedgerMismatch(_) => (
            StatusCode::UNPROCESSABLE_ENTITY,
            "ANALYTICS_ACCOUNTING_MISMATCH",
            "Analytics input violates an exact accounting boundary.",
        ),
        AnalyticsError::ScopeMismatch { .. } => (
            StatusCode::UNPROCESSABLE_ENTITY,
            "ANALYTICS_SCOPE_MISMATCH",
            "Analytics input does not belong to the requested scope.",
        ),
        AnalyticsError::DuplicateIdentifier(_) => (
            StatusCode::UNPROCESSABLE_ENTITY,
            "ANALYTICS_DUPLICATE_IDENTIFIER",
            "Analytics input contains a duplicate identifier.",
        ),
        AnalyticsError::CorrelationPairCount { .. }
        | AnalyticsError::UnknownCorrelationEntity(_)
        | AnalyticsError::InvalidCorrelationCoefficient
        | AnalyticsError::SuppliedSelfCorrelation => (
            StatusCode::UNPROCESSABLE_ENTITY,
            "ANALYTICS_CORRELATION_INVALID",
            "Correlation input violates the published analytics contract.",
        ),
        AnalyticsError::InvalidSeriesRange => (
            StatusCode::UNPROCESSABLE_ENTITY,
            "ANALYTICS_SERIES_RANGE_INVALID",
            "Analytics series range cannot be represented by the canonical interval ladder.",
        ),
        AnalyticsError::SeriesPointLimit { .. } => (
            StatusCode::UNPROCESSABLE_ENTITY,
            "ANALYTICS_SERIES_POINT_LIMIT",
            "Analytics series exceeds the published point limit.",
        ),
        AnalyticsError::InvalidSeriesOrdering { .. }
        | AnalyticsError::InvalidSeriesBucket
        | AnalyticsError::UnexplainedSeriesGap => (
            StatusCode::UNPROCESSABLE_ENTITY,
            "ANALYTICS_SERIES_GAP_UNEXPLAINED",
            "Analytics series ordering, bucket alignment or gap evidence is invalid.",
        ),
        AnalyticsError::ApprovedBandLineageMismatch | AnalyticsError::InvalidApprovedBand => (
            StatusCode::UNPROCESSABLE_ENTITY,
            "ANALYTICS_APPROVED_BAND_LINEAGE_MISMATCH",
            "Approved research band lineage or bounds are invalid.",
        ),
        AnalyticsError::InvalidTileSeries(_) => (
            StatusCode::UNPROCESSABLE_ENTITY,
            "ANALYTICS_TILE_KIND_MISMATCH",
            "Insight series does not satisfy its semantic tile kind.",
        ),
        AnalyticsError::InvalidTileSampleState => (
            StatusCode::UNPROCESSABLE_ENTITY,
            "ANALYTICS_TILE_SAMPLE_STATE_INVALID",
            "Insight series and sample state are inconsistent.",
        ),
        AnalyticsError::ResponseSizeLimit { .. } => (
            StatusCode::PAYLOAD_TOO_LARGE,
            "ANALYTICS_RESPONSE_SIZE_LIMIT",
            "Analytics response exceeds the published size limit.",
        ),
        AnalyticsError::ChartRule(_) => (
            StatusCode::UNPROCESSABLE_ENTITY,
            "ANALYTICS_CHART_RULE_VIOLATION",
            "Analytics output violates chart-series.rules.v1.",
        ),
        AnalyticsError::RiskSeries(_) => (
            StatusCode::UNPROCESSABLE_ENTITY,
            "ANALYTICS_RISK_SERIES_INVALID",
            "Analytics input cannot produce the requested bounded risk series.",
        ),
    }
}

fn analytics_store_error(error: &StoreError) -> Response {
    match error {
        StoreError::AnalyticsSourceNotFound => StatusCode::NOT_FOUND.into_response(),
        StoreError::AnalyticsSourceProfileMismatch
        | StoreError::AnalyticsCapabilityMismatch
        | StoreError::AnalyticsPopulationMismatch
        | StoreError::InvalidAnalyticsSourcePayload
        | StoreError::AnalyticsSourceIntegrityMismatch
        | StoreError::AnalyticsSourceLimitExceeded
        | StoreError::AnalyticsSourcePayloadLimitExceeded
        | StoreError::ManagerProjectionCycleIncomplete
        | StoreError::ActiveEpochNotFound
        | StoreError::EpochNotFound => StatusCode::SERVICE_UNAVAILABLE.into_response(),
        _ => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum QueryAnalyticsSubjectKind {
    Deployment,
    Alpha,
    Portfolio,
    LiveGate,
}

impl QueryAnalyticsSubjectKind {
    fn parse(raw: &str) -> Option<Self> {
        match raw {
            "deployment" => Some(Self::Deployment),
            "alpha" => Some(Self::Alpha),
            "portfolio" => Some(Self::Portfolio),
            "live-gate" => Some(Self::LiveGate),
            _ => None,
        }
    }

    const fn source_screen_id(self) -> &'static str {
        match self {
            Self::Deployment => "EXECUTION_PAPER_WORKBENCH_SCREEN",
            Self::Alpha => "EXECUTION_ALPHA_360_SCREEN",
            Self::Portfolio => "EXECUTION_PORTFOLIO_360_SCREEN",
            Self::LiveGate => "EXECUTION_CANARY_CONTROL_ROOM_SCREEN",
        }
    }

    const fn store_kind(self) -> ManagerAnalyticsSubjectKind {
        match self {
            Self::Deployment => ManagerAnalyticsSubjectKind::Deployment,
            Self::Alpha => ManagerAnalyticsSubjectKind::Alpha,
            Self::Portfolio => ManagerAnalyticsSubjectKind::Portfolio,
            Self::LiveGate => ManagerAnalyticsSubjectKind::LiveGate,
        }
    }

    const fn contract_name(self) -> &'static str {
        match self {
            Self::Deployment => "DEPLOYMENT",
            Self::Alpha => "ALPHA",
            Self::Portfolio => "PORTFOLIO",
            Self::LiveGate => "LIVE_GATE",
        }
    }
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct QueryAnalyticsEnvelope {
    schema_version: &'static str,
    runtime_active: bool,
    source_side_effect_requested: bool,
    epoch_id: Uuid,
    catalogue_digest: String,
    projection_state_digest: String,
    source_fact_digest: String,
    source_fact_count: usize,
    repository_query_count: u8,
    source_read_at: DateTime<Utc>,
    read_at: DateTime<Utc>,
    analytics: ManagerQueryAnalytics,
}

#[allow(clippy::too_many_lines)] // one handler keeps auth, snapshot and immutable evidence atomic
async fn manager_query_analytics(
    State(state): State<AppState>,
    AxumPath((raw_subject_kind, raw_subject_id)): AxumPath<(String, String)>,
    headers: HeaderMap,
) -> Response {
    if !state.analytics_query_enabled.is_enabled() {
        return manager_problem(
            StatusCode::NOT_FOUND,
            "N25_QUERY_ANALYTICS_DISABLED",
            "The N25 query and analytics plane is not active in this runtime.",
        );
    }
    let Some(subject_kind) = QueryAnalyticsSubjectKind::parse(&raw_subject_kind) else {
        return manager_problem(
            StatusCode::BAD_REQUEST,
            "N25_SUBJECT_KIND_INVALID",
            "The analytics subject kind is outside the fixed N25 contract.",
        );
    };
    let subject_id = match screen_identifier(raw_subject_id) {
        Ok(value) => value,
        Err(status) => {
            return manager_problem(
                status,
                "N25_SUBJECT_ID_INVALID",
                "The analytics subject identifier is invalid.",
            )
        }
    };
    if let Err(response) =
        manager_projection_authorize(&state, &headers, subject_kind.source_screen_id())
    {
        return response;
    }
    let Some(token) = bearer(&headers) else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    let resource = format!(
        "{CURRENT_SOURCE_RESOURCE_PREFIX}{}:read",
        subject_kind.source_screen_id()
    );
    let Ok(claims) = state.verifier.verify_read(
        token,
        &RequiredRead {
            environment: &state.environment,
            resource: Some(&resource),
        },
    ) else {
        return StatusCode::FORBIDDEN.into_response();
    };
    let Ok(workspace_id) = CanonicalId::parse(claims.workspace_id) else {
        return StatusCode::FORBIDDEN.into_response();
    };
    let Ok(scope) = ProjectionScope::new(workspace_id, state.environment.clone()) else {
        return StatusCode::FORBIDDEN.into_response();
    };
    let Some(store) = state.projection_store.as_ref() else {
        return manager_problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "N25_PROJECTION_UNAVAILABLE",
            "The durable Manager projection is unavailable.",
        );
    };
    let snapshot = match store
        .load_manager_analytics_snapshot(
            &scope,
            &ManagerAnalyticsSubject {
                kind: subject_kind.store_kind(),
                id: subject_id,
            },
        )
        .await
    {
        Ok(value) => value,
        Err(error) => return n25_store_error(&error),
    };
    let read_at = Utc::now();
    let source_status =
        manager_analytics_source_status(&snapshot, read_at, &state.shadow_query_freshness_policy);
    let Some((as_of, completeness)) = manager_analytics_quality(&snapshot, source_status) else {
        return manager_problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "N25_SOURCE_OBSERVATION_UNPROVEN",
            "No source observation establishes an as-of time for this empty analytics snapshot.",
        );
    };
    let mut analytics = match build_manager_query_analytics(&ManagerQueryAnalyticsInput {
        subject_kind: subject_kind.contract_name().to_owned(),
        subject_id: snapshot.subject_id.clone(),
        environment: state.environment.clone(),
        profile_id: snapshot.profile_id.clone(),
        as_of,
        projection_state_digest: snapshot.projection_state_digest.clone(),
        completeness,
        facts: snapshot
            .facts
            .iter()
            .map(|fact| ManagerQueryAnalyticsFact {
                entity_id: fact.entity_id.clone(),
                relation: fact.source_relation.clone(),
                as_of: fact.as_of,
                fields: fact.fields.clone(),
            })
            .collect(),
    }) {
        Ok(value) => value,
        Err(error) => return analytics_error_response(&error),
    };
    apply_analytics_source_health(&mut analytics, source_status);
    manager_json_response(
        StatusCode::OK,
        QueryAnalyticsEnvelope {
            schema_version: QUERY_ANALYTICS_SCHEMA_VERSION,
            runtime_active: true,
            source_side_effect_requested: false,
            epoch_id: snapshot.epoch_id,
            catalogue_digest: snapshot.catalogue_digest,
            projection_state_digest: snapshot.projection_state_digest,
            source_fact_digest: snapshot.fact_digest,
            source_fact_count: snapshot.fact_count,
            repository_query_count: snapshot.repository_query_count,
            source_read_at: snapshot.source_read_at,
            read_at,
            analytics,
        },
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ManagerAnalyticsSourceStatus {
    Healthy,
    Degraded,
    Unproven,
    Stale,
}

fn manager_analytics_source_status(
    snapshot: &projection_store_pg::ManagerAnalyticsSnapshot,
    read_at: DateTime<Utc>,
    policy: &FreshnessPolicy,
) -> ManagerAnalyticsSourceStatus {
    use projection_store_pg::ManagerSourceHealth;
    match snapshot.source_health {
        ManagerSourceHealth::Degraded => return ManagerAnalyticsSourceStatus::Degraded,
        ManagerSourceHealth::Unknown => return ManagerAnalyticsSourceStatus::Unproven,
        ManagerSourceHealth::Healthy => {}
    }
    let latest = evaluate_freshness(
        policy,
        &FreshnessInput {
            as_of: snapshot.feed_latest_as_of,
            read_at,
            source_received_at: None,
            projected_at: None,
            venue_session: VenueSessionState::Unknown,
        },
    );
    if !matches!(
        latest.map(|value| value.state),
        Ok(FreshnessState::Ok | FreshnessState::Aging | FreshnessState::Stale)
    ) {
        return ManagerAnalyticsSourceStatus::Unproven;
    }
    let earliest = evaluate_freshness(
        policy,
        &FreshnessInput {
            as_of: snapshot.feed_as_of,
            read_at,
            source_received_at: None,
            projected_at: None,
            venue_session: VenueSessionState::Unknown,
        },
    );
    match earliest.map(|value| value.state) {
        Ok(FreshnessState::Ok | FreshnessState::Aging) => ManagerAnalyticsSourceStatus::Healthy,
        Ok(FreshnessState::Stale) => ManagerAnalyticsSourceStatus::Stale,
        Ok(FreshnessState::Unknown | FreshnessState::Paused) | Err(_) => {
            ManagerAnalyticsSourceStatus::Unproven
        }
    }
}

fn manager_analytics_quality(
    snapshot: &projection_store_pg::ManagerAnalyticsSnapshot,
    source_status: ManagerAnalyticsSourceStatus,
) -> Option<(DateTime<Utc>, PopulationCompleteness)> {
    let as_of = match (snapshot.as_of, snapshot.feed_as_of) {
        (Some(fact), Some(feed)) => fact.min(feed),
        (Some(fact), None) => fact,
        (None, Some(feed)) => feed,
        (None, None) => return None,
    };
    // A successful poll cannot certify later source health, history coverage,
    // or completeness of account/portfolio binding. An empty scoped result
    // also cannot establish absence merely from a complete feed poll.
    let completeness = if source_status != ManagerAnalyticsSourceStatus::Healthy
        || snapshot.feed_as_of.is_none()
        || snapshot.facts.is_empty()
        || snapshot
            .facts
            .iter()
            .any(|fact| fact.source_completeness == SourceCompleteness::Unknown)
    {
        PopulationCompleteness::Unknown
    } else {
        PopulationCompleteness::Partial
    };
    Some((as_of, completeness))
}

fn apply_analytics_source_health(
    analytics: &mut ManagerQueryAnalytics,
    status: ManagerAnalyticsSourceStatus,
) {
    let reason = match status {
        ManagerAnalyticsSourceStatus::Healthy => return,
        ManagerAnalyticsSourceStatus::Degraded => "N25_SOURCE_ATTEMPT_FAILED",
        ManagerAnalyticsSourceStatus::Unproven => "N25_SOURCE_HEALTH_UNPROVEN",
        ManagerAnalyticsSourceStatus::Stale => "N25_SOURCE_OBSERVATION_STALE",
    };
    if let Some(capability) = analytics
        .capabilities
        .iter_mut()
        .find(|capability| capability.capability_id == "exact-query")
    {
        capability.reason_code = Some(reason.to_owned());
    }
}

fn n25_store_error(error: &StoreError) -> Response {
    match error {
        StoreError::AnalyticsAttributionUnproven => manager_problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "N25_ATTRIBUTION_UNPROVEN",
            "The requested analytics include source facts without a proven subject binding.",
        ),
        StoreError::AnalyticsSourceNotFound
        | StoreError::ActiveEpochNotFound
        | StoreError::ManagerProjectionCycleIncomplete => manager_problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "N25_PROJECTION_CYCLE_NOT_FOUND",
            "No committed active Manager projection cycle is available.",
        ),
        StoreError::AnalyticsSourceLimitExceeded => manager_problem(
            StatusCode::PAYLOAD_TOO_LARGE,
            "N25_SOURCE_FACT_LIMIT_EXCEEDED",
            "The resource-scoped analytics population exceeds its published limit.",
        ),
        StoreError::AnalyticsSourceIntegrityMismatch
        | StoreError::InvalidAnalyticsSourcePayload
        | StoreError::InvalidManagerProjectionSnapshot
        | StoreError::PersistedVocabulary => manager_problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "N25_PROJECTION_INTEGRITY_REJECTED",
            "The Manager projection did not satisfy the fixed N25 integrity contract.",
        ),
        _ => manager_problem(
            StatusCode::INTERNAL_SERVER_ERROR,
            "N25_QUERY_ANALYTICS_FAILED",
            "The N25 query and analytics request could not be completed.",
        ),
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ShadowPanelQueryRequest {
    limit: u16,
    filters: Vec<QueryFilter>,
    sorts: Vec<QuerySort>,
    after: Option<String>,
    before: Option<String>,
}

#[derive(Debug, PartialEq, Eq)]
struct ScopedShadowQuery {
    request: EntityQueryRequest,
    required_filters: Vec<QueryFilter>,
}

impl ShadowPanelQueryRequest {
    fn into_scoped_query(
        self,
        deployment_id: &CanonicalId,
    ) -> Result<ScopedShadowQuery, StatusCode> {
        if self
            .filters
            .iter()
            .any(|filter| filter.field == FilterField::DeploymentId)
        {
            return Err(StatusCode::BAD_REQUEST);
        }
        Ok(ScopedShadowQuery {
            request: EntityQueryRequest {
                limit: self.limit,
                filters: self.filters,
                sorts: self.sorts,
                after: self.after,
                before: self.before,
            },
            required_filters: vec![QueryFilter {
                field: FilterField::DeploymentId,
                operator: FilterOperator::Eq,
                values: vec![deployment_id.as_str().to_owned()],
            }],
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum ShadowPanel {
    Orders,
    Positions,
}

impl ShadowPanel {
    fn parse(value: &str) -> Result<Self, StatusCode> {
        match value {
            "orders" => Ok(Self::Orders),
            "positions" => Ok(Self::Positions),
            _ => Err(StatusCode::NOT_FOUND),
        }
    }

    const fn entity_kind(self) -> projection_core::ProjectionEntityKind {
        match self {
            Self::Orders => projection_core::ProjectionEntityKind::Order,
            Self::Positions => projection_core::ProjectionEntityKind::Position,
        }
    }

    const fn feed_id(self) -> &'static str {
        match self {
            Self::Orders => "manager.order",
            Self::Positions => "manager.position",
        }
    }
}

#[derive(Clone, Copy)]
enum ShadowFeedObservation<'a> {
    NonManager,
    Unknown,
    Degraded,
    Observed(
        &'static str,
        &'a projection_store_pg::ManagerFeedObservation,
    ),
}

fn shadow_feed_with_health(
    observations: Option<&BTreeMap<String, projection_store_pg::ManagerFeedObservation>>,
    health: Option<projection_store_pg::ManagerSourceHealth>,
    panel: ShadowPanel,
) -> ShadowFeedObservation<'_> {
    use projection_store_pg::ManagerSourceHealth;
    match health {
        None => ShadowFeedObservation::NonManager,
        Some(ManagerSourceHealth::Unknown) => ShadowFeedObservation::Unknown,
        Some(ManagerSourceHealth::Degraded) => ShadowFeedObservation::Degraded,
        Some(ManagerSourceHealth::Healthy) => shadow_feed_observation(observations, true, panel),
    }
}

fn shadow_feed_observation(
    observations: Option<&BTreeMap<String, projection_store_pg::ManagerFeedObservation>>,
    is_manager: bool,
    panel: ShadowPanel,
) -> ShadowFeedObservation<'_> {
    match (is_manager, observations) {
        (false, _) => ShadowFeedObservation::NonManager,
        (true, None) => ShadowFeedObservation::Unknown,
        (true, Some(observations)) => observations
            .get(panel.feed_id())
            .map_or(ShadowFeedObservation::Unknown, |value| {
                ShadowFeedObservation::Observed(panel.feed_id(), value)
            }),
    }
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct PaperWorkbenchShadowEnvelope {
    schema_version: &'static str,
    screen_id: &'static str,
    delivery_profile: DeliveryProfile,
    deployment_id: String,
    panel: ShadowPanel,
    panel_state: PanelState,
    authority: &'static str,
    upstream_authorities: BTreeSet<SourceAuthority>,
    source_completeness: SourceCompleteness,
    poll_interval_ms: Option<i64>,
    freshness_state: FreshnessState,
    freshness_policy_version: String,
    age_seconds: Option<i64>,
    lag_ms: Option<i64>,
    read_at: DateTime<Utc>,
    epoch_id: Uuid,
    activation_manifest_digest: String,
    capability_snapshot_id: String,
    warnings: Vec<ContractWarning>,
    page: ProjectionQueryPage,
}

async fn paper_workbench_shadow_query(
    State(state): State<AppState>,
    AxumPath((raw_deployment_id, raw_panel)): AxumPath<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<ShadowPanelQueryRequest>,
) -> Response {
    if !state.shadow_query_enabled.is_enabled()
        || !state.paper_workbench_shadow_enabled.is_enabled()
        || state.environment != "paper"
    {
        return shadow_problem(StatusCode::NOT_FOUND, "N07_SHADOW_SCREEN_DISABLED");
    }
    let deployment_id = match screen_identifier(raw_deployment_id) {
        Ok(value) => value,
        Err(status) => return shadow_problem(status, "N07_DEPLOYMENT_ID_INVALID"),
    };
    let panel = match ShadowPanel::parse(&raw_panel) {
        Ok(value) => value,
        Err(status) => return shadow_problem(status, "N07_PANEL_NOT_COMMISSIONED"),
    };
    let Some(token) = bearer(&headers) else {
        return shadow_problem(StatusCode::UNAUTHORIZED, "N07_AUTH_REQUIRED");
    };
    let resource = format!(
        "execution:screen:paper-workbench:{}",
        deployment_id.as_str()
    );
    let Ok(claims) = state.verifier.verify_read(
        token,
        &RequiredRead {
            environment: &state.environment,
            resource: Some(&resource),
        },
    ) else {
        return shadow_problem(StatusCode::FORBIDDEN, "N07_AUTH_SCOPE_DENIED");
    };
    let Ok(workspace_id) = CanonicalId::parse(claims.workspace_id) else {
        return shadow_problem(StatusCode::FORBIDDEN, "N07_WORKSPACE_INVALID");
    };
    let Ok(scope) = ProjectionScope::new(workspace_id, state.environment.clone()) else {
        return shadow_problem(StatusCode::FORBIDDEN, "N07_SCOPE_INVALID");
    };
    let Some(store) = state.projection_store.as_ref() else {
        return shadow_problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "N07_PROJECTION_UNAVAILABLE",
        );
    };
    let Some(codec) = state.query_cursor_codec.as_ref() else {
        return shadow_problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "N07_CURSOR_AUTHORITY_UNAVAILABLE",
        );
    };
    let authority = match store
        .active_shadow_screen_authority(&scope, PAPER_WORKBENCH_SCREEN_ID)
        .await
    {
        Ok(value) => value,
        Err(error) => return shadow_store_error(&error),
    };
    let query = match body.into_scoped_query(&deployment_id) {
        Ok(value) => value,
        Err(status) => return shadow_problem(status, "N07_QUERY_SCOPE_INVALID"),
    };
    let read_at = Utc::now();
    let page = match store
        .query_entities_scoped_with_observations(
            &scope,
            panel.entity_kind(),
            &query.request,
            &query.required_filters,
            codec,
            read_at,
        )
        .await
    {
        Ok(value) if value.page.epoch_id == authority.epoch_id => value,
        Ok(_) => {
            return shadow_problem(
                StatusCode::SERVICE_UNAVAILABLE,
                "N07_EPOCH_CHANGED_RESNAPSHOT",
            )
        }
        Err(error) => return shadow_store_error(&error),
    };
    let feed_observation = shadow_feed_with_health(
        page.manager_observations.as_ref().and_then(Option::as_ref),
        page.manager_health,
        panel,
    );
    match build_shadow_envelope(
        &deployment_id,
        panel,
        authority,
        page.page,
        read_at,
        &state.shadow_query_freshness_policy,
        feed_observation,
    ) {
        Ok(value) => Json(value).into_response(),
        Err(_) => shadow_problem(StatusCode::INTERNAL_SERVER_ERROR, "N07_FRESHNESS_INVALID"),
    }
}

fn shadow_row_matches_manager_feed(row: &query_api::ProjectionQueryRow, feed_id: &str) -> bool {
    row.source_authority == SourceAuthority::Execution
        && row.source_completeness == SourceCompleteness::PollBounded
        && row.adapter_version == manager_projection::MANAGER_PROJECTION_ADAPTER_VERSION
        && row
            .entity_id
            .strip_prefix(feed_id)
            .is_some_and(|suffix| suffix.starts_with(':'))
        && row
            .payload
            .get("source_feed")
            .and_then(serde_json::Value::as_str)
            == Some(feed_id)
}

fn shadow_row_freshness_input(
    row: &query_api::ProjectionQueryRow,
    read_at: DateTime<Utc>,
    feed_observation: ShadowFeedObservation<'_>,
) -> FreshnessInput {
    // A sealed complete no-op poll proves the same Manager fact was observed
    // again without rewriting its durable semantic row. An unrelated feed or
    // an observation older than the row cannot establish that fact.
    let reobserved = match feed_observation {
        ShadowFeedObservation::Observed(feed_id, value)
            if shadow_row_matches_manager_feed(row, feed_id)
                && row.as_of <= value.as_of
                && row.source_read_at <= value.source_read_at =>
        {
            Some(value)
        }
        _ => None,
    };
    FreshnessInput {
        as_of: Some(reobserved.map_or(row.as_of, |value| value.as_of)),
        read_at,
        source_received_at: Some(
            reobserved.map_or(row.source_read_at, |value| value.source_read_at),
        ),
        // Entity projected_at predates this no-op observation; do not invent
        // a projection lag for the later seal.
        projected_at: reobserved.is_none().then_some(row.projected_at),
        venue_session: VenueSessionState::Unknown,
    }
}

fn shadow_feed_evaluations(
    page: &ProjectionQueryPage,
    read_at: DateTime<Utc>,
    policy: &FreshnessPolicy,
    feed_observation: ShadowFeedObservation<'_>,
) -> Result<Vec<projection_core::FreshnessEvaluation>, projection_core::ProjectionError> {
    let mut evaluations = Vec::new();
    if !matches!(feed_observation, ShadowFeedObservation::NonManager) {
        let (as_of, source_received_at) = match feed_observation {
            ShadowFeedObservation::Observed(_, value) => {
                (Some(value.as_of), Some(value.source_read_at))
            }
            ShadowFeedObservation::NonManager
            | ShadowFeedObservation::Unknown
            | ShadowFeedObservation::Degraded => (None, None),
        };
        evaluations.push(evaluate_freshness(
            policy,
            &FreshnessInput {
                as_of,
                read_at,
                source_received_at,
                projected_at: None,
                venue_session: VenueSessionState::Unknown,
            },
        )?);
        if let ShadowFeedObservation::Observed(feed_id, _) = feed_observation {
            let bad_provenance = page
                .rows
                .iter()
                .any(|row| !shadow_row_matches_manager_feed(row, feed_id));
            if bad_provenance {
                evaluations.push(evaluate_freshness(
                    policy,
                    &FreshnessInput {
                        as_of: None,
                        read_at,
                        source_received_at: None,
                        projected_at: None,
                        venue_session: VenueSessionState::Unknown,
                    },
                )?);
            }
        }
        // A feed-level observation is not proof that this deployment's
        // empty filtered population is complete or event-authoritative.
        if page.rows.is_empty() {
            evaluations.push(evaluate_freshness(
                policy,
                &FreshnessInput {
                    as_of: None,
                    read_at,
                    source_received_at: None,
                    projected_at: None,
                    venue_session: VenueSessionState::Unknown,
                },
            )?);
        }
    }
    Ok(evaluations)
}

// Evaluate each actual row tuple: independent timestamp maxima can combine
// different rows and hide an older stale or future-dated observation.
fn shadow_page_freshness(
    page: &ProjectionQueryPage,
    read_at: DateTime<Utc>,
    policy: &FreshnessPolicy,
    feed_observation: ShadowFeedObservation<'_>,
) -> Result<projection_core::FreshnessEvaluation, projection_core::ProjectionError> {
    let mut evaluations = page
        .rows
        .iter()
        .map(|row| {
            evaluate_freshness(
                policy,
                &shadow_row_freshness_input(row, read_at, feed_observation),
            )
        })
        .collect::<Result<Vec<_>, _>>()?;
    evaluations.extend(shadow_feed_evaluations(
        page,
        read_at,
        policy,
        feed_observation,
    )?);
    // Retain distinct warnings even when another row has a worse state.
    let mut row_warnings: Vec<ContractWarning> = Vec::new();
    for value in &evaluations {
        for warning in &value.warnings {
            if !row_warnings.iter().any(|known| known.code == warning.code) {
                row_warnings.push(warning.clone());
            }
        }
    }
    let mut freshness = evaluations
        .into_iter()
        .max_by_key(|value| {
            let severity = match value.state {
                FreshnessState::Ok => 0,
                FreshnessState::Aging => 1,
                FreshnessState::Paused => 2,
                FreshnessState::Unknown => 3,
                FreshnessState::Stale => 4,
            };
            (severity, value.age_seconds.unwrap_or(-1))
        })
        .map_or_else(
            || {
                evaluate_freshness(
                    policy,
                    &FreshnessInput {
                        as_of: None,
                        read_at,
                        source_received_at: None,
                        projected_at: None,
                        venue_session: VenueSessionState::Unknown,
                    },
                )
            },
            Ok,
        )?;
    for warning in row_warnings {
        if !freshness
            .warnings
            .iter()
            .any(|known| known.code == warning.code)
        {
            freshness.warnings.push(warning);
        }
    }
    if matches!(feed_observation, ShadowFeedObservation::Degraded) {
        freshness.state = FreshnessState::Stale;
    }
    Ok(freshness)
}

fn build_shadow_envelope(
    deployment_id: &CanonicalId,
    panel: ShadowPanel,
    authority: projection_store_pg::ShadowScreenAuthority,
    page: ProjectionQueryPage,
    read_at: DateTime<Utc>,
    policy: &FreshnessPolicy,
    feed_observation: ShadowFeedObservation<'_>,
) -> Result<PaperWorkbenchShadowEnvelope, projection_core::ProjectionError> {
    let upstream_authorities = page
        .rows
        .iter()
        .map(|row| row.source_authority)
        .collect::<BTreeSet<_>>();
    let source_completeness = if page.rows.is_empty()
        || page
            .rows
            .iter()
            .any(|row| row.source_completeness == SourceCompleteness::Unknown)
    {
        SourceCompleteness::Unknown
    } else if page
        .rows
        .iter()
        .all(|row| row.source_completeness == SourceCompleteness::EventSourced)
    {
        SourceCompleteness::EventSourced
    } else if page
        .rows
        .iter()
        .any(|row| row.source_completeness == SourceCompleteness::PollBounded)
    {
        SourceCompleteness::PollBounded
    } else {
        SourceCompleteness::Unknown
    };
    let poll_interval_ms = page
        .rows
        .iter()
        .filter_map(|row| row.poll_interval_ms)
        .max();
    let freshness = shadow_page_freshness(&page, read_at, policy, feed_observation)?;
    let mut warnings = freshness.warnings;
    if page.rows.is_empty() {
        warnings.push(shadow_warning(
            "EMPTY_SHADOW_PANEL",
            "No accepted projection rows match this deployment and panel query.",
        ));
    }
    if source_completeness == SourceCompleteness::PollBounded {
        warnings.push(shadow_warning(
            "POLL_BOUNDED_SOURCE",
            "The panel is a bounded poll projection, not an event-complete ledger.",
        ));
    }
    if matches!(feed_observation, ShadowFeedObservation::Degraded) {
        warnings.push(shadow_warning(
            "SOURCE_ATTEMPT_FAILED",
            "The latest known source attempt failed; the previous projection is stale.",
        ));
    } else if matches!(feed_observation, ShadowFeedObservation::Unknown) {
        warnings.push(shadow_warning(
            "SOURCE_FAILURE_STATUS_UNAVAILABLE",
            "The last successful observation does not establish current upstream health.",
        ));
    }
    if page.retention.policy_version == "UNCONFIGURED" {
        warnings.push(shadow_warning(
            "RETENTION_UNCONFIGURED",
            "Retention authority is not published for this entity page.",
        ));
    }
    // An empty local page does not establish that the source was observed
    // recently or completely. The UNKNOWN quality below must remain PARTIAL.
    let panel_state = if freshness.state == FreshnessState::Stale {
        PanelState::Stale
    } else if page.rows.is_empty()
        || !matches!(feed_observation, ShadowFeedObservation::NonManager)
        || freshness.state != FreshnessState::Ok
        || source_completeness != SourceCompleteness::EventSourced
    {
        PanelState::Partial
    } else {
        PanelState::Ok
    };
    Ok(PaperWorkbenchShadowEnvelope {
        schema_version: PAPER_WORKBENCH_SHADOW_SCHEMA_VERSION,
        screen_id: PAPER_WORKBENCH_SCREEN_ID,
        delivery_profile: DeliveryProfile::Shadow,
        deployment_id: deployment_id.as_str().to_owned(),
        panel,
        panel_state,
        authority: "PORTAL_PROJECTION",
        upstream_authorities,
        source_completeness,
        poll_interval_ms,
        freshness_state: freshness.state,
        freshness_policy_version: freshness.policy_version,
        age_seconds: freshness.age_seconds,
        lag_ms: freshness.lag_ms,
        read_at,
        epoch_id: authority.epoch_id,
        activation_manifest_digest: authority.manifest_digest,
        capability_snapshot_id: authority.capability_snapshot_id,
        warnings,
        page,
    })
}

fn shadow_warning(code: &str, message: &str) -> ContractWarning {
    ContractWarning {
        code: code.to_owned(),
        message: message.to_owned(),
    }
}

#[derive(Serialize)]
struct ShadowProblem {
    code: &'static str,
    status: u16,
}

fn shadow_problem(status: StatusCode, code: &'static str) -> Response {
    (
        status,
        Json(ShadowProblem {
            code,
            status: status.as_u16(),
        }),
    )
        .into_response()
}

fn shadow_store_error(error: &StoreError) -> Response {
    match error {
        StoreError::ShadowScreenNotActivated
        | StoreError::ActiveEpochNotFound
        | StoreError::ManagerProjectionCycleIncomplete
        | StoreError::EpochNotFound => shadow_problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "N07_SHADOW_EPOCH_UNAVAILABLE",
        ),
        StoreError::ShadowActivationEvidenceInvalid => shadow_problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "N07_ACTIVATION_EVIDENCE_INVALID",
        ),
        StoreError::Query(query_error) => match query_error {
            QueryError::CursorExpired | QueryError::CursorContextMismatch => {
                shadow_problem(StatusCode::CONFLICT, "N07_CURSOR_RESNAPSHOT_REQUIRED")
            }
            QueryError::InvalidCursor
            | QueryError::AmbiguousCursor
            | QueryError::InvalidPageLimit
            | QueryError::QueryTooComplex
            | QueryError::FilterNotAllowed
            | QueryError::InvalidFilter
            | QueryError::SortNotAllowed
            | QueryError::InvalidQuery => {
                shadow_problem(StatusCode::BAD_REQUEST, "N07_QUERY_INVALID")
            }
            _ => shadow_problem(StatusCode::SERVICE_UNAVAILABLE, "N07_QUERY_UNAVAILABLE"),
        },
        _ => shadow_problem(StatusCode::INTERNAL_SERVER_ERROR, "N07_QUERY_FAILED"),
    }
}

fn screen_identifier(raw: String) -> Result<CanonicalId, StatusCode> {
    if raw.len() > 128
        || !raw
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
    {
        return Err(StatusCode::BAD_REQUEST);
    }
    CanonicalId::parse(raw).map_err(|_| StatusCode::BAD_REQUEST)
}

/// Binding identifier for `account-broker-360/:binding_id/exposure` only.
///
/// A plain identifier keeps the exact `screen_identifier` rule.  A composite
/// virtual-account binding id joins 2..=8 segments with `@`
/// (`va@v1@paper@okx@<name>@<hash>`); every segment is
/// `[A-Za-z0-9][A-Za-z0-9._-]{0,126}` and `..` is refused.  The whole value
/// stays within 128 bytes.  Everything else (percent, slash, backslash,
/// semicolon, query/fragment marks, whitespace, control bytes, non-ASCII) is
/// outside the byte set and is refused before the id reaches the authz
/// resource string or the store.  Other screen routes are not widened.
fn binding_identifier(raw: String) -> Result<CanonicalId, StatusCode> {
    if !raw.contains('@') {
        return screen_identifier(raw);
    }
    if raw.len() > 128 || raw.contains("..") {
        return Err(StatusCode::BAD_REQUEST);
    }
    let mut segments = 0_usize;
    for segment in raw.split('@') {
        segments += 1;
        let bytes = segment.as_bytes();
        let valid = !bytes.is_empty()
            && bytes.len() <= 127
            && bytes[0].is_ascii_alphanumeric()
            && bytes
                .iter()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'));
        if !valid {
            return Err(StatusCode::BAD_REQUEST);
        }
    }
    if !(2..=8).contains(&segments) {
        return Err(StatusCode::BAD_REQUEST);
    }
    CanonicalId::parse(raw).map_err(|_| StatusCode::BAD_REQUEST)
}

async fn realtime_stream(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let (Some(store), Some(hub)) = (&state.projection_store, &state.realtime_hub) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let request = match authorize_realtime_request(&state, &headers) {
        Ok(request) => request,
        Err(status) => return status.into_response(),
    };
    let authority = match realtime_authority(&state, store, &request.scope).await {
        Ok(authority) => authority,
        Err(status) => return status.into_response(),
    };
    let authority_mode = authority.lineage.mode();
    let availability = &authority.availability;
    let mut subscription = hub.subscribe(
        request.claims.workspace_id.clone(),
        state.environment.clone(),
        request.cursor,
        request.claims.sid.clone(),
        state.realtime_epoch_jitter,
    );
    let (initial, terminal_after_initial) = match prepare_resume(
        store,
        availability,
        &request,
        &mut subscription,
        RealtimeResumePolicy {
            authority_mode,
            replay_limit: state.realtime_replay_limit,
            epoch_jitter: state.realtime_epoch_jitter,
            freshness: &state.realtime_freshness_policy,
            venue_session: state.realtime_venue_session,
        },
    )
    .await
    {
        Ok(prepared) => prepared,
        Err(status) => return status.into_response(),
    };
    let expires_in = request
        .assertion_expires_at
        .signed_duration_since(Utc::now())
        .to_std()
        .unwrap_or(Duration::ZERO)
        .saturating_sub(Duration::from_secs(2));
    let heartbeat_at = tokio::time::Instant::now() + state.realtime_heartbeat;
    let machine = StreamMachine {
        initial,
        subscription: Some(subscription),
        freshness_policy: state.realtime_freshness_policy.clone(),
        venue_session: state.realtime_venue_session,
        heartbeat: tokio::time::interval_at(heartbeat_at, state.realtime_heartbeat),
        expires_at: tokio::time::Instant::now() + expires_in,
        assertion_expires_at: request.assertion_expires_at,
        terminal_after_initial,
    };
    let stream = stream::unfold(machine, next_sse_event);
    let mut response = Sse::new(stream).into_response();
    let response_headers = response.headers_mut();
    response_headers.insert(
        "cache-control",
        HeaderValue::from_static("no-cache, no-store"),
    );
    response_headers.insert("x-accel-buffering", HeaderValue::from_static("no"));
    response_headers.insert(
        "x-content-type-options",
        HeaderValue::from_static("nosniff"),
    );
    response
}

#[derive(Serialize)]
struct RealtimeSnapshot {
    schema_version: &'static str,
    delivery_profile: &'static str,
    workspace_id: String,
    environment: String,
    projection_epoch: Uuid,
    projection_sequence: u64,
    cursor: String,
    stream_available: bool,
    resnapshot_not_before: Option<DateTime<Utc>>,
    capability_snapshot_id: String,
    activation_manifest_digest: String,
}

#[derive(Serialize)]
struct ManagerRealtimeSnapshot {
    schema_version: &'static str,
    delivery_profile: &'static str,
    workspace_id: String,
    environment: String,
    profile_id: String,
    projection_epoch: Uuid,
    projection_sequence: u64,
    cursor: String,
    stream_available: bool,
    data_state: &'static str,
    fact_count: u64,
    source_read_at: DateTime<Utc>,
    projection_state_digest: String,
    resnapshot_not_before: Option<DateTime<Utc>>,
    activation_manifest_digest: String,
}

async fn realtime_snapshot(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let Some(store) = &state.projection_store else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let (claims, scope) = match authorize_realtime_scope(&state, &headers) {
        Ok(authority) => authority,
        Err(status) => return status.into_response(),
    };
    let authority = match realtime_authority(&state, store, &scope).await {
        Ok(authority) => authority,
        Err(status) => return status.into_response(),
    };
    let cursor = ProjectionCursor {
        epoch_id: authority.availability.active.epoch.epoch_id,
        sequence: authority.availability.active.latest_available_sequence,
    };
    match authority.lineage {
        RealtimeAuthorityLineage::Legacy {
            capability_snapshot_id,
            activation_manifest_digest,
        } => Json(RealtimeSnapshot {
            schema_version: "execution.realtime-snapshot.v1",
            delivery_profile: "shadow",
            workspace_id: claims.workspace_id,
            environment: state.environment.clone(),
            projection_epoch: cursor.epoch_id,
            projection_sequence: cursor.sequence,
            cursor: cursor.to_string(),
            stream_available: true,
            resnapshot_not_before: None,
            capability_snapshot_id,
            activation_manifest_digest,
        })
        .into_response(),
        RealtimeAuthorityLineage::Manager {
            profile_id,
            fact_count,
            source_read_at,
            projection_state_digest,
            activation_manifest_digest,
        } => Json(ManagerRealtimeSnapshot {
            schema_version: "execution.manager-realtime-snapshot.v2",
            delivery_profile: "current_projection",
            workspace_id: claims.workspace_id,
            environment: state.environment.clone(),
            profile_id,
            projection_epoch: cursor.epoch_id,
            projection_sequence: cursor.sequence,
            cursor: cursor.to_string(),
            stream_available: true,
            data_state: if fact_count == 0 {
                "EMPTY_VALID"
            } else {
                "AVAILABLE"
            },
            fact_count,
            source_read_at,
            projection_state_digest,
            resnapshot_not_before: None,
            activation_manifest_digest,
        })
        .into_response(),
    }
}

struct RealtimeAuthorityDecision {
    availability: RealtimeScopeAvailability,
    lineage: RealtimeAuthorityLineage,
}

enum RealtimeAuthorityLineage {
    Legacy {
        capability_snapshot_id: String,
        activation_manifest_digest: String,
    },
    Manager {
        profile_id: String,
        fact_count: u64,
        source_read_at: DateTime<Utc>,
        projection_state_digest: String,
        activation_manifest_digest: String,
    },
}

impl RealtimeAuthorityLineage {
    const fn mode(&self) -> RealtimeAuthorityMode {
        match self {
            Self::Legacy { .. } => RealtimeAuthorityMode::LegacyShadow,
            Self::Manager { .. } => RealtimeAuthorityMode::ManagerProjection,
        }
    }
}

async fn realtime_authority(
    state: &AppState,
    store: &PgProjectionStore,
    scope: &ProjectionScope,
) -> Result<RealtimeAuthorityDecision, StatusCode> {
    let activation = state
        .realtime_activation
        .as_ref()
        .ok_or(StatusCode::SERVICE_UNAVAILABLE)?;
    let availability = match activation {
        AcceptedRealtimeAuthority::Legacy(_) => store.realtime_scope_availability(scope).await,
        AcceptedRealtimeAuthority::Manager(_) => {
            store.manager_realtime_scope_availability(scope).await
        }
    }
    .map_err(|error| match error {
        StoreError::ActiveEpochNotFound => StatusCode::SERVICE_UNAVAILABLE,
        _ => StatusCode::INTERNAL_SERVER_ERROR,
    })?;
    let lineage = match activation {
        AcceptedRealtimeAuthority::Legacy(activation) => {
            let evidence = activation.evidence();
            if evidence.scope != *scope || evidence.scope.environment != state.environment {
                return Err(StatusCode::FORBIDDEN);
            }
            let shadow = store
                .active_shadow_screen_authority(scope, N07_PAPER_WORKBENCH_SCREEN_ID)
                .await
                .map_err(|error| match error {
                    StoreError::ShadowScreenNotActivated
                    | StoreError::ShadowActivationEvidenceInvalid
                    | StoreError::ActiveEpochNotFound => StatusCode::SERVICE_UNAVAILABLE,
                    _ => StatusCode::INTERNAL_SERVER_ERROR,
                })?;
            if shadow.epoch_id != evidence.active_epoch_id
                || shadow.manifest_digest != evidence.n07_activation_manifest_digest
                || shadow.capability_snapshot_id != evidence.compatibility.capability_snapshot_id
                || availability.active.epoch.epoch_id != evidence.active_epoch_id
            {
                return Err(StatusCode::SERVICE_UNAVAILABLE);
            }
            RealtimeAuthorityLineage::Legacy {
                capability_snapshot_id: evidence.compatibility.capability_snapshot_id.clone(),
                activation_manifest_digest: activation.manifest_digest().to_owned(),
            }
        }
        AcceptedRealtimeAuthority::Manager(activation) => {
            let profile_id = state
                .manager_v2_profile_id
                .as_deref()
                .ok_or(StatusCode::SERVICE_UNAVAILABLE)?;
            let profile = activation
                .profile(&state.environment, profile_id)
                .map_err(|_| StatusCode::FORBIDDEN)?;
            let manager = store
                .active_manager_realtime_authority(scope)
                .await
                .map_err(|error| match error {
                    StoreError::ActiveEpochNotFound => StatusCode::SERVICE_UNAVAILABLE,
                    _ => StatusCode::INTERNAL_SERVER_ERROR,
                })?;
            if manager.epoch_id != availability.active.epoch.epoch_id
                || manager.latest_sequence != availability.active.latest_available_sequence
                || manager.profile_id != profile.profile_id
                || manager.catalogue_digest != profile.catalogue_digest
            {
                return Err(StatusCode::SERVICE_UNAVAILABLE);
            }
            RealtimeAuthorityLineage::Manager {
                profile_id: manager.profile_id,
                fact_count: manager.fact_count,
                source_read_at: manager.source_read_at,
                projection_state_digest: manager.state_digest,
                activation_manifest_digest: activation.manifest_digest().to_owned(),
            }
        }
    };
    Ok(RealtimeAuthorityDecision {
        availability,
        lineage,
    })
}

struct RealtimeRequest {
    claims: DelegatedClaims,
    assertion_expires_at: DateTime<Utc>,
    cursor: ProjectionCursor,
    scope: ProjectionScope,
}

#[derive(Clone, Copy)]
struct RealtimeResumePolicy<'a> {
    authority_mode: RealtimeAuthorityMode,
    replay_limit: usize,
    epoch_jitter: Duration,
    freshness: &'a FreshnessPolicy,
    venue_session: VenueSessionState,
}

fn authorize_realtime_request(
    state: &AppState,
    headers: &HeaderMap,
) -> Result<RealtimeRequest, StatusCode> {
    let (claims, scope) = authorize_realtime_scope(state, headers)?;
    let assertion_expires_at = assertion_expires_at(&claims)?;
    let cursor = requested_cursor(headers)
        .map_err(|()| StatusCode::BAD_REQUEST)?
        .ok_or(StatusCode::BAD_REQUEST)?;
    Ok(RealtimeRequest {
        claims,
        assertion_expires_at,
        cursor,
        scope,
    })
}

fn authorize_realtime_scope(
    state: &AppState,
    headers: &HeaderMap,
) -> Result<(DelegatedClaims, ProjectionScope), StatusCode> {
    let token = bearer(headers).ok_or(StatusCode::UNAUTHORIZED)?;
    let resource = match state.realtime_activation.as_ref() {
        Some(AcceptedRealtimeAuthority::Legacy(_)) => COMMAND_CENTER_RESOURCE,
        Some(AcceptedRealtimeAuthority::Manager(_)) => MANAGER_REALTIME_RESOURCE,
        None => return Err(StatusCode::SERVICE_UNAVAILABLE),
    };
    let claims = state
        .verifier
        .verify_read(
            token,
            &RequiredRead {
                environment: &state.environment,
                resource: Some(resource),
            },
        )
        .map_err(|_| StatusCode::FORBIDDEN)?;
    let workspace_id =
        CanonicalId::parse(claims.workspace_id.clone()).map_err(|_| StatusCode::FORBIDDEN)?;
    let scope = ProjectionScope::new(workspace_id, state.environment.clone())
        .map_err(|_| StatusCode::FORBIDDEN)?;
    Ok((claims, scope))
}

fn assertion_expires_at(claims: &DelegatedClaims) -> Result<DateTime<Utc>, StatusCode> {
    claims.expires_at().ok_or(StatusCode::FORBIDDEN)
}

async fn prepare_resume(
    store: &PgProjectionStore,
    availability: &RealtimeScopeAvailability,
    request: &RealtimeRequest,
    subscription: &mut RealtimeSubscription,
    policy: RealtimeResumePolicy<'_>,
) -> Result<(VecDeque<QueuedRealtimeEvent>, bool), StatusCode> {
    let decision = resume_decision(
        request.cursor,
        availability.active.as_core(),
        availability
            .retained_previous
            .as_ref()
            .map(|previous| previous.as_core()),
        &request.claims.sid,
        Utc::now(),
        policy.epoch_jitter,
    );
    match decision {
        ResumeDecision::Resume => {
            prepare_replay(store, availability, request.cursor, subscription, policy).await
        }
        ResumeDecision::Gap {
            earliest_available_sequence,
        } => {
            let mut gap = GapEnvelope::new(GapReason::HistoryEvicted, Some(request.cursor));
            gap.active_epoch_id = Some(availability.active.epoch.epoch_id);
            gap.earliest_available_sequence = Some(earliest_available_sequence);
            Ok((
                VecDeque::from([QueuedRealtimeEvent::Control(gap_event(&gap))]),
                true,
            ))
        }
        ResumeDecision::Resnapshot {
            active_epoch_id,
            resnapshot_not_before,
        } => {
            let mut gap = GapEnvelope::new(GapReason::EpochChanged, Some(request.cursor));
            gap.active_epoch_id = Some(active_epoch_id);
            gap.resnapshot_not_before = Some(resnapshot_not_before);
            Ok((
                VecDeque::from([QueuedRealtimeEvent::Control(gap_event(&gap))]),
                true,
            ))
        }
        ResumeDecision::CursorAhead {
            active_epoch_id,
            latest_available_sequence,
            resnapshot_not_before,
        } => {
            let mut gap = GapEnvelope::new(GapReason::CursorAhead, Some(request.cursor));
            gap.active_epoch_id = Some(active_epoch_id);
            gap.latest_available_sequence = Some(latest_available_sequence);
            gap.resnapshot_not_before = Some(resnapshot_not_before);
            Ok((
                VecDeque::from([QueuedRealtimeEvent::Control(gap_event(&gap))]),
                true,
            ))
        }
    }
}

async fn prepare_replay(
    store: &PgProjectionStore,
    availability: &RealtimeScopeAvailability,
    cursor: ProjectionCursor,
    subscription: &mut RealtimeSubscription,
    policy: RealtimeResumePolicy<'_>,
) -> Result<(VecDeque<QueuedRealtimeEvent>, bool), StatusCode> {
    let page = load_realtime_records(
        store,
        policy.authority_mode,
        cursor.epoch_id,
        cursor.sequence,
        policy.replay_limit,
    )
    .await
    .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    if page.has_more {
        let mut gap = GapEnvelope::new(GapReason::ReplayWindowExceeded, Some(cursor));
        gap.active_epoch_id = Some(availability.active.epoch.epoch_id);
        return Ok((
            VecDeque::from([QueuedRealtimeEvent::Control(gap_event(&gap))]),
            true,
        ));
    }

    let mut initial = VecDeque::new();
    let mut expected = cursor.sequence.saturating_add(1);
    let mut replay_cursor = cursor;
    for record in page.records {
        if record.projection_sequence != expected || record.outcome == "GAP_APPLIED" {
            return Ok((
                VecDeque::from([QueuedRealtimeEvent::Control(gap_event(&GapEnvelope::new(
                    GapReason::SourceDiscontinuity,
                    Some(replay_cursor),
                )))]),
                true,
            ));
        }
        replay_cursor = ProjectionCursor {
            epoch_id: record.epoch_id,
            sequence: record.projection_sequence,
        };
        expected = expected.saturating_add(1);
        let envelope =
            record_to_envelope(record, policy.freshness, policy.venue_session, Utc::now())
                .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        initial.push_back(QueuedRealtimeEvent::Projection(envelope));
    }
    subscription.advance_after_replay(replay_cursor);
    Ok((initial, false))
}

enum QueuedRealtimeEvent {
    Projection(RealtimeEnvelope),
    Control(Event),
}

struct StreamMachine {
    initial: VecDeque<QueuedRealtimeEvent>,
    subscription: Option<RealtimeSubscription>,
    freshness_policy: FreshnessPolicy,
    venue_session: VenueSessionState,
    heartbeat: tokio::time::Interval,
    expires_at: tokio::time::Instant,
    assertion_expires_at: DateTime<Utc>,
    terminal_after_initial: bool,
}

enum NextStreamEvent {
    Delivery(SubscriptionDelivery),
    Heartbeat,
    Expired,
}

async fn next_sse_event(
    mut machine: StreamMachine,
) -> Option<(Result<Event, Infallible>, StreamMachine)> {
    if machine.terminal_after_initial && machine.initial.is_empty() {
        return None;
    }
    if stream_assertion_expired(&machine) {
        let event = expire_stream_assertion(&mut machine);
        return Some((Ok(event), machine));
    }
    if let Some(event) = machine.initial.pop_front() {
        let event = match event {
            QueuedRealtimeEvent::Projection(envelope) => projection_event_at_delivery(
                &envelope,
                &machine.freshness_policy,
                machine.venue_session,
                Utc::now(),
            ),
            QueuedRealtimeEvent::Control(event) => event,
        };
        return Some((Ok(event), machine));
    }
    if machine.terminal_after_initial {
        return None;
    }
    let subscription = machine.subscription.as_mut()?;
    let next = tokio::select! {
        delivery = subscription.next() => NextStreamEvent::Delivery(delivery),
        _ = machine.heartbeat.tick() => NextStreamEvent::Heartbeat,
        () = tokio::time::sleep_until(machine.expires_at) => NextStreamEvent::Expired,
    };
    // Expiry may race an already-ready subscription or heartbeat. Never expose
    // queued financial data merely because `select!` chose it over the timer.
    if stream_assertion_expired(&machine) {
        let event = expire_stream_assertion(&mut machine);
        return Some((Ok(event), machine));
    }
    let event = match next {
        NextStreamEvent::Delivery(SubscriptionDelivery::Event(event)) => {
            projection_event_at_delivery(
                &event,
                &machine.freshness_policy,
                machine.venue_session,
                Utc::now(),
            )
        }
        NextStreamEvent::Delivery(SubscriptionDelivery::Gap(gap)) => {
            machine.terminal_after_initial = true;
            gap_event(&gap)
        }
        NextStreamEvent::Delivery(SubscriptionDelivery::Closed) => return None,
        NextStreamEvent::Heartbeat => json_event(
            "projection.heartbeat",
            &serde_json::json!({
                "event_type": "projection.heartbeat",
                "schema_version": REALTIME_SCHEMA_VERSION,
                "server_time": Utc::now(),
            }),
            None,
        ),
        NextStreamEvent::Expired => expire_stream_assertion(&mut machine),
    };
    Some((Ok(event), machine))
}

fn stream_assertion_expired(machine: &StreamMachine) -> bool {
    tokio::time::Instant::now() >= machine.expires_at || Utc::now() >= machine.assertion_expires_at
}

fn expire_stream_assertion(machine: &mut StreamMachine) -> Event {
    machine.initial.clear();
    machine.subscription = None;
    machine.terminal_after_initial = true;
    auth_expiring_event(&machine.assertion_expires_at)
}

#[derive(Serialize)]
struct AuthExpiringEnvelope {
    event_type: &'static str,
    schema_version: &'static str,
    reconnect_required: bool,
    expires_at: String,
}

fn auth_expiring_event(expires_at: &DateTime<Utc>) -> Event {
    json_event("auth.expiring", &auth_expiring_payload(expires_at), None)
}

fn auth_expiring_payload(expires_at: &DateTime<Utc>) -> AuthExpiringEnvelope {
    AuthExpiringEnvelope {
        event_type: "auth.expiring",
        schema_version: REALTIME_SCHEMA_VERSION,
        reconnect_required: true,
        expires_at: expires_at.to_rfc3339_opts(SecondsFormat::Secs, true),
    }
}

fn requested_cursor(headers: &HeaderMap) -> Result<Option<ProjectionCursor>, ()> {
    let last_event = header_text(headers, "last-event-id")?;
    let snapshot = header_text(headers, "x-projection-cursor")?;
    if last_event.is_some() && snapshot.is_some() && last_event != snapshot {
        return Err(());
    }
    last_event
        .or(snapshot)
        .map(str::parse)
        .transpose()
        .map_err(|_| ())
}

fn header_text<'a>(headers: &'a HeaderMap, name: &str) -> Result<Option<&'a str>, ()> {
    headers
        .get(name)
        .map(|value| value.to_str().map_err(|_| ()))
        .transpose()
}

// Borrow the payload and all provenance so per-subscriber dequeue never clones
// a potentially large event merely to update its time-dependent freshness.
#[derive(Serialize)]
struct RealtimeDeliveryView<'a> {
    event_type: &'a str,
    schema_version: &'a str,
    workspace_id: &'a str,
    environment: &'a str,
    projection_epoch: Uuid,
    projection_sequence: u64,
    entity_kind: &'a projection_core::ProjectionEntityKind,
    entity_id: &'a str,
    source_authority: &'a SourceAuthority,
    source_cursor: &'a Option<execution_contracts::SourceCursor>,
    source_sequence: Option<i64>,
    source_completeness: &'a SourceCompleteness,
    as_of: Option<DateTime<Utc>>,
    source_read_at: DateTime<Utc>,
    projected_at: DateTime<Utc>,
    freshness: FreshnessState,
    freshness_policy_version: &'a str,
    source_discontinuity: bool,
    payload: &'a serde_json::Value,
}

fn realtime_delivery_view<'a>(
    envelope: &'a RealtimeEnvelope,
    policy: &'a FreshnessPolicy,
    venue_session: VenueSessionState,
    read_at: DateTime<Utc>,
) -> RealtimeDeliveryView<'a> {
    let evaluated = evaluate_freshness(
        policy,
        &FreshnessInput {
            as_of: envelope.as_of,
            read_at,
            source_received_at: Some(envelope.source_read_at),
            projected_at: Some(envelope.projected_at),
            venue_session,
        },
    )
    .map_or(FreshnessState::Unknown, |result| result.state);
    // A delivery-time clock evaluation may only degrade an existing source
    // verdict, never erase a previously recorded non-fresh state.  A policy
    // mismatch cannot establish fresh delivery under the current policy.
    let evaluated = if envelope.freshness_policy_version == policy.policy_version {
        evaluated
    } else {
        FreshnessState::Unknown
    };
    let rank = |state| match state {
        FreshnessState::Ok => 0,
        FreshnessState::Aging => 1,
        FreshnessState::Paused => 2,
        FreshnessState::Unknown => 3,
        FreshnessState::Stale => 4,
    };
    let freshness = if rank(envelope.freshness) > rank(evaluated) {
        envelope.freshness
    } else {
        evaluated
    };
    RealtimeDeliveryView {
        event_type: &envelope.event_type,
        schema_version: &envelope.schema_version,
        workspace_id: &envelope.workspace_id,
        environment: &envelope.environment,
        projection_epoch: envelope.projection_epoch,
        projection_sequence: envelope.projection_sequence,
        entity_kind: &envelope.entity_kind,
        entity_id: &envelope.entity_id,
        source_authority: &envelope.source_authority,
        source_cursor: &envelope.source_cursor,
        source_sequence: envelope.source_sequence,
        source_completeness: &envelope.source_completeness,
        as_of: envelope.as_of,
        source_read_at: envelope.source_read_at,
        projected_at: envelope.projected_at,
        freshness,
        freshness_policy_version: &policy.policy_version,
        source_discontinuity: envelope.source_discontinuity,
        payload: &envelope.payload,
    }
}

fn projection_event_at_delivery(
    envelope: &RealtimeEnvelope,
    policy: &FreshnessPolicy,
    venue_session: VenueSessionState,
    read_at: DateTime<Utc>,
) -> Event {
    let delivery = realtime_delivery_view(envelope, policy, venue_session, read_at);
    json_event(
        &envelope.event_type,
        &delivery,
        Some(envelope.cursor().to_string()),
    )
}

fn gap_event(gap: &GapEnvelope) -> Event {
    json_event("projection.gap", gap, None)
}

fn json_event<T: Serialize>(event_type: &str, payload: &T, id: Option<String>) -> Event {
    let data = serde_json::to_string(payload)
        .unwrap_or_else(|_| "{\"event_type\":\"stream.serialization_error\"}".to_owned());
    let event = Event::default().event(event_type).data(data);
    match id {
        Some(id) => event.id(id),
        None => event,
    }
}

fn record_to_envelope(
    record: RealtimeJournalRecord,
    freshness_policy: &FreshnessPolicy,
    venue_session: VenueSessionState,
    read_at: chrono::DateTime<Utc>,
) -> Result<RealtimeEnvelope, projection_core::ProjectionError> {
    let freshness = evaluate_freshness(
        freshness_policy,
        &FreshnessInput {
            as_of: record.observation.as_of,
            read_at,
            source_received_at: Some(record.observation.source_read_at),
            projected_at: Some(record.projected_at),
            venue_session,
        },
    )?;
    let mut envelope = RealtimeEnvelope::from_observation(
        record.workspace_id,
        record.environment,
        record.epoch_id,
        record.projection_sequence,
        record.observation,
        record.projected_at,
        RealtimeFreshness {
            state: freshness.state,
            policy_version: freshness.policy_version,
        },
    );
    envelope.source_discontinuity = record.outcome == "GAP_APPLIED";
    Ok(envelope)
}

struct RealtimeJournalPoller {
    store: PgProjectionStore,
    hub: RealtimeHub,
    authority_mode: RealtimeAuthorityMode,
    poll_interval: Duration,
    poll_batch: usize,
    freshness_policy: FreshnessPolicy,
    venue_session: VenueSessionState,
    ready: Arc<RwLock<bool>>,
}

async fn realtime_journal_poller(poller: RealtimeJournalPoller) {
    let RealtimeJournalPoller {
        store,
        hub,
        authority_mode,
        poll_interval,
        poll_batch,
        freshness_policy,
        venue_session,
        ready,
    } = poller;
    let mut interval = tokio::time::interval(poll_interval);
    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);

    // Initial database unavailability must not permanently kill the poller.
    // Existing ACTIVE epochs start at their high-water mark; replay remains an
    // explicit per-client cursor concern rather than a process-start fan-out.
    let mut cursors = loop {
        interval.tick().await;
        match active_realtime_watermarks(&store, authority_mode).await {
            Ok(active) => {
                let cursors = active
                    .into_iter()
                    .map(|epoch| (epoch.epoch_id, epoch.latest_sequence))
                    .collect();
                *ready.write().await = true;
                break cursors;
            }
            Err(_error) => {
                *ready.write().await = false;
                warn!(
                    code = "REALTIME_STORE_UNAVAILABLE",
                    "realtime journal poller startup retry"
                );
            }
        }
    };

    loop {
        interval.tick().await;
        match poll_active_realtime_epochs(
            &store,
            &hub,
            authority_mode,
            &mut cursors,
            poll_batch,
            &freshness_policy,
            venue_session,
        )
        .await
        {
            Ok(()) => *ready.write().await = true,
            Err(_error) => {
                *ready.write().await = false;
                warn!(
                    code = "REALTIME_STORE_UNAVAILABLE",
                    "realtime journal poll failed without discarding epoch cursors"
                );
            }
        }
    }
}

async fn poll_active_realtime_epochs(
    store: &PgProjectionStore,
    hub: &RealtimeHub,
    authority_mode: RealtimeAuthorityMode,
    cursors: &mut HashMap<uuid::Uuid, u64>,
    poll_batch: usize,
    freshness_policy: &FreshnessPolicy,
    venue_session: VenueSessionState,
) -> Result<(), StoreError> {
    let active = active_realtime_watermarks(store, authority_mode).await?;
    let active_ids: HashSet<_> = active.iter().map(|epoch| epoch.epoch_id).collect();
    for epoch in active {
        let Some(mut after) = cursors.get(&epoch.epoch_id).copied() else {
            // One real event from the newly authoritative epoch is enough to
            // terminate old subscriptions with an epoch_changed gap. Skip the
            // rebuild backlog and continue from the activation high-water.
            if epoch.latest_sequence > 0 {
                if let Some(record) =
                    load_realtime_records(store, authority_mode, epoch.epoch_id, 0, 1)
                        .await?
                        .records
                        .into_iter()
                        .next()
                {
                    hub.publish(record_to_envelope(
                        record,
                        freshness_policy,
                        venue_session,
                        Utc::now(),
                    )?);
                }
            }
            cursors.insert(epoch.epoch_id, epoch.latest_sequence);
            continue;
        };

        loop {
            let page =
                load_realtime_records(store, authority_mode, epoch.epoch_id, after, poll_batch)
                    .await?;
            for record in page.records {
                let sequence = record.projection_sequence;
                hub.publish(record_to_envelope(
                    record,
                    freshness_policy,
                    venue_session,
                    Utc::now(),
                )?);
                after = sequence;
                cursors.insert(epoch.epoch_id, sequence);
            }
            if !page.has_more {
                break;
            }
        }
    }
    cursors.retain(|epoch_id, _| active_ids.contains(epoch_id));
    Ok(())
}

async fn active_realtime_watermarks(
    store: &PgProjectionStore,
    authority_mode: RealtimeAuthorityMode,
) -> Result<Vec<projection_store_pg::RealtimeActiveEpochWatermark>, StoreError> {
    match authority_mode {
        RealtimeAuthorityMode::LegacyShadow => store.active_realtime_epoch_watermarks().await,
        RealtimeAuthorityMode::ManagerProjection => {
            store.active_manager_realtime_epoch_watermarks().await
        }
    }
}

async fn load_realtime_records(
    store: &PgProjectionStore,
    authority_mode: RealtimeAuthorityMode,
    epoch_id: Uuid,
    after: u64,
    limit: usize,
) -> Result<projection_store_pg::RealtimeJournalPage, StoreError> {
    match authority_mode {
        RealtimeAuthorityMode::LegacyShadow => {
            store.load_realtime_records(epoch_id, after, limit).await
        }
        RealtimeAuthorityMode::ManagerProjection => {
            store
                .load_manager_realtime_records(epoch_id, after, limit)
                .await
        }
    }
}

async fn livez() -> impl IntoResponse {
    (StatusCode::OK, Json(ProbeResponse { status: "live" }))
}

async fn readyz(State(state): State<AppState>) -> Response {
    let snapshot = state.snapshot.read().await;
    let dependencies = RequiredDependencyReadiness {
        source: DependencyReadiness::from_bool(
            !state.source_probe_required.is_enabled()
                || snapshot.as_ref().is_some_and(snapshot_ready),
        ),
        projection_store: DependencyReadiness::from_bool(
            !state.projection_store_required.is_enabled()
                || *state.projection_store_ready.read().await,
        ),
        projection_ingestion: DependencyReadiness::from_bool(
            !state.projection_ingestion_required.is_enabled()
                || *state.projection_ingestion_ready.read().await,
        ),
        realtime: DependencyReadiness::from_bool(
            !state.realtime_required.is_enabled() || *state.realtime_poller_ready.read().await,
        ),
    };
    let ready = service_ready(dependencies);
    let status = if ready {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    };
    (
        status,
        Json(ProbeResponse {
            status: if ready { "ready" } else { "not_ready" },
        }),
    )
        .into_response()
}

#[derive(Clone, Copy)]
struct RequiredDependencyReadiness {
    source: DependencyReadiness,
    projection_store: DependencyReadiness,
    projection_ingestion: DependencyReadiness,
    realtime: DependencyReadiness,
}

#[derive(Clone, Copy)]
struct DependencyReadiness(bool);

impl DependencyReadiness {
    const fn from_bool(value: bool) -> Self {
        Self(value)
    }

    const fn is_ready(self) -> bool {
        self.0
    }
}

fn service_ready(dependencies: RequiredDependencyReadiness) -> bool {
    dependencies.source.is_ready()
        && dependencies.projection_store.is_ready()
        && dependencies.projection_ingestion.is_ready()
        && dependencies.realtime.is_ready()
}

fn snapshot_ready(snapshot: &CapabilitySnapshot) -> bool {
    matches!(
        snapshot
            .capabilities
            .get(&ExecutionReadCapability::Contracts)
            .map(|value| value.state),
        Some(CapabilityState::Supported)
    ) && matches!(
        snapshot
            .capabilities
            .get(&ExecutionReadCapability::Health)
            .map(|value| value.state),
        Some(CapabilityState::ReadOnly)
    )
}

fn bearer(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(AUTHORIZATION)?
        .to_str()
        .ok()?
        .strip_prefix("Bearer ")
        .filter(|value| !value.is_empty())
}

#[derive(Serialize)]
struct ProbeResponse {
    status: &'static str,
}

fn mtls_server_config(
    certificate_pem: &[u8],
    private_key_pem: &[u8],
    client_ca_pem: &[u8],
) -> Result<ServerConfig, ServiceError> {
    let certificates = certificates(certificate_pem)?;
    let private_key = private_key(private_key_pem)?;
    let verifier = mtls_client_verifier(client_ca_pem)?;
    let mut server = ServerConfig::builder_with_protocol_versions(&[&rustls::version::TLS13])
        .with_client_cert_verifier(verifier)
        .with_single_cert(certificates, private_key)
        .map_err(|_| ServiceError::InvalidTlsMaterial)?;
    server.alpn_protocols = vec![b"h2".to_vec(), b"http/1.1".to_vec()];
    Ok(server)
}

fn mtls_client_verifier(client_ca_pem: &[u8]) -> Result<Arc<dyn ClientCertVerifier>, ServiceError> {
    ensure_crypto_provider();
    let mut roots = RootCertStore::empty();
    for certificate in certificates(client_ca_pem)? {
        roots
            .add(certificate)
            .map_err(|_| ServiceError::InvalidTlsMaterial)?;
    }
    if roots.is_empty() {
        return Err(ServiceError::InvalidTlsMaterial);
    }
    WebPkiClientVerifier::builder(Arc::new(roots))
        .build()
        .map_err(|_| ServiceError::InvalidTlsMaterial)
}

fn ensure_crypto_provider() {
    static INSTALL: Once = Once::new();
    INSTALL.call_once(|| {
        let _ = rustls::crypto::ring::default_provider().install_default();
    });
}

fn certificates(raw: &[u8]) -> Result<Vec<CertificateDer<'static>>, ServiceError> {
    let mut reader = BufReader::new(raw);
    let certificates = rustls_pemfile::certs(&mut reader)
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| ServiceError::InvalidTlsMaterial)?;
    if certificates.is_empty() {
        return Err(ServiceError::InvalidTlsMaterial);
    }
    Ok(certificates)
}

fn private_key(raw: &[u8]) -> Result<PrivateKeyDer<'static>, ServiceError> {
    rustls_pemfile::private_key(&mut BufReader::new(raw))
        .map_err(|_| ServiceError::InvalidTlsMaterial)?
        .ok_or(ServiceError::InvalidTlsMaterial)
}

async fn healthcheck() -> Result<(), ServiceError> {
    let address: SocketAddr = value_or("EDGE_HEALTH_BIND_ADDRESS", "127.0.0.1:9100")
        .parse()
        .map_err(|_| ConfigError::Invalid("EDGE_HEALTH_BIND_ADDRESS"))?;
    if !address.ip().is_loopback() {
        return Err(ConfigError::Invalid("EDGE_HEALTH_BIND_ADDRESS").into());
    }
    let mut stream = tokio::time::timeout(Duration::from_secs(2), TcpStream::connect(address))
        .await
        .map_err(|_| ServiceError::HealthcheckFailed)??;
    stream
        .write_all(b"GET /readyz HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")
        .await?;
    let mut response = [0_u8; 64];
    let size = stream.read(&mut response).await?;
    if response[..size].starts_with(b"HTTP/1.1 200") {
        Ok(())
    } else {
        Err(ServiceError::HealthcheckFailed)
    }
}

fn required(name: &'static str) -> Result<String, ConfigError> {
    optional(name).ok_or(ConfigError::Missing(name))
}

fn optional(name: &str) -> Option<String> {
    env::var(name).ok().filter(|value| !value.trim().is_empty())
}

fn value_or(name: &str, default: &str) -> String {
    optional(name).unwrap_or_else(|| default.to_owned())
}

fn required_path(name: &'static str) -> Result<PathBuf, ConfigError> {
    required(name).map(PathBuf::from)
}

fn optional_path(name: &str) -> Option<PathBuf> {
    optional(name).map(PathBuf::from)
}

fn optional_release_var(name: &'static str) -> Result<Option<String>, ConfigError> {
    match env::var(name) {
        Err(env::VarError::NotPresent) => Ok(None),
        Ok(value) if value.is_empty() => Ok(None),
        Ok(value) if value.trim() == value => Ok(Some(value)),
        Ok(_) | Err(env::VarError::NotUnicode(_)) => Err(ConfigError::Invalid(name)),
    }
}

// Only local trusted process configuration may select a release; callers and
// upstream responses cannot influence the release manifest or its byte pin.
fn manager_compatibility_from_release(
    environment: &str,
    profile: Option<&str>,
    file: Option<&str>,
    expected_digest: Option<&str>,
) -> Result<ManagerCompatibilityAuthority, ConfigError> {
    const CONFIG: &str = "EDGE_MANAGER_CATALOGUE_RELEASE";
    match (file, expected_digest) {
        (None, None) => {
            ManagerCompatibilityAuthority::canonical().map_err(|_| ConfigError::Invalid(CONFIG))
        }
        (Some(path), Some(digest)) => {
            let environment = DeploymentEnvironment::from_config(environment)
                .ok_or(ConfigError::Invalid(CONFIG))?;
            let profile = profile.ok_or(ConfigError::Invalid(CONFIG))?;
            let file = fs::File::open(path).map_err(|_| ConfigError::Invalid(CONFIG))?;
            if !file
                .metadata()
                .map_err(|_| ConfigError::Invalid(CONFIG))?
                .is_file()
            {
                return Err(ConfigError::Invalid(CONFIG));
            }
            let mut bytes = Vec::new();
            file.take(65_537)
                .read_to_end(&mut bytes)
                .map_err(|_| ConfigError::Invalid(CONFIG))?;
            ManagerCompatibilityAuthority::from_pinned_release(&bytes, digest, environment, profile)
                .map_err(|_| ConfigError::Invalid(CONFIG))
        }
        _ => Err(ConfigError::Invalid(CONFIG)),
    }
}

/// Optional database-identity pin on top of the (possibly release-narrowed)
/// authority. Both unset keeps today's behaviour; exactly one set is an error.
fn manager_source_identity_pinned(
    authority: ManagerCompatibilityAuthority,
    environment: &str,
    profile: Option<&str>,
    file: Option<&str>,
    expected_digest: Option<&str>,
) -> Result<ManagerCompatibilityAuthority, ConfigError> {
    const CONFIG: &str = "EDGE_MANAGER_SOURCE_DB_PIN";
    match (file, expected_digest) {
        (None, None) => Ok(authority),
        (Some(path), Some(digest)) => {
            let environment = DeploymentEnvironment::from_config(environment)
                .ok_or(ConfigError::Invalid(CONFIG))?;
            let profile = profile.ok_or(ConfigError::Invalid(CONFIG))?;
            let file = fs::File::open(path).map_err(|_| ConfigError::Invalid(CONFIG))?;
            let mut bytes = Vec::new();
            file.take(65_537)
                .read_to_end(&mut bytes)
                .map_err(|_| ConfigError::Invalid(CONFIG))?;
            authority
                .with_source_identity_pin(&bytes, digest, environment, profile)
                .map_err(|_| ConfigError::Invalid(CONFIG))
        }
        _ => Err(ConfigError::Invalid(CONFIG)),
    }
}

fn optional_uuid(name: &'static str) -> Result<Option<Uuid>, ConfigError> {
    optional(name)
        .map(|value| Uuid::parse_str(&value).map_err(|_| ConfigError::Invalid(name)))
        .transpose()
}

const MANAGER_MATERIALIZATION_LIMIT_NAMES: [&str; 3] = [
    "EDGE_MANAGER_PROJECTION_MAX_RECORD_JSON_BYTES",
    "EDGE_MANAGER_PROJECTION_MAX_RETAINED_JSON_BYTES",
    "EDGE_MANAGER_PROJECTION_MAX_WORKING_JSON_BYTES",
];

fn manager_materialization_limits_from_environment(
) -> Result<Option<ManagerMaterializationLimits>, ConfigError> {
    let mut values = [None, None, None];
    for (slot, name) in values.iter_mut().zip(MANAGER_MATERIALIZATION_LIMIT_NAMES) {
        *slot = env::var_os(name)
            .map(|value| value.into_string().map_err(|_| ConfigError::Invalid(name)))
            .transpose()?;
    }
    manager_materialization_limits(values.each_ref().map(|value| value.as_deref()))
}

/// All absent preserves compatibility. Any explicit value (including empty or
/// non-Unicode) requires a complete, valid set; never silently falls back.
fn manager_materialization_limits(
    values: [Option<&str>; 3],
) -> Result<Option<ManagerMaterializationLimits>, ConfigError> {
    if values.iter().all(Option::is_none) {
        return Ok(None);
    }
    let mut parsed = [0; 3];
    for ((slot, value), name) in parsed
        .iter_mut()
        .zip(values)
        .zip(MANAGER_MATERIALIZATION_LIMIT_NAMES)
    {
        let value = value.ok_or(ConfigError::Missing(name))?;
        if value.is_empty() || !value.bytes().all(|byte| byte.is_ascii_digit()) {
            return Err(ConfigError::Invalid(name));
        }
        *slot = value.parse().map_err(|_| ConfigError::Invalid(name))?;
    }
    ManagerMaterializationLimits::new(parsed[0], parsed[1], parsed[2])
        .map(Some)
        .map_err(|_| ConfigError::Invalid("EDGE_MANAGER_PROJECTION_MATERIALIZATION_LIMITS"))
}

fn bounded_usize(
    name: &'static str,
    default: usize,
    minimum: usize,
    maximum: usize,
) -> Result<usize, ConfigError> {
    let parsed = optional(name).map_or(Ok(default), |raw| {
        raw.parse().map_err(|_| ConfigError::Invalid(name))
    })?;
    if (minimum..=maximum).contains(&parsed) {
        Ok(parsed)
    } else {
        Err(ConfigError::Invalid(name))
    }
}

fn bounded_i64(
    name: &'static str,
    default: i64,
    minimum: i64,
    maximum: i64,
) -> Result<i64, ConfigError> {
    let parsed = optional(name).map_or(Ok(default), |raw| {
        raw.parse().map_err(|_| ConfigError::Invalid(name))
    })?;
    if (minimum..=maximum).contains(&parsed) {
        Ok(parsed)
    } else {
        Err(ConfigError::Invalid(name))
    }
}

fn strict_boolean(name: &'static str, default: bool) -> Result<bool, ConfigError> {
    match optional(name).as_deref() {
        None => Ok(default),
        Some("true") => Ok(true),
        Some("false") => Ok(false),
        Some(_) => Err(ConfigError::Invalid(name)),
    }
}

fn valid_sha256_digest(value: &str) -> bool {
    value.strip_prefix("sha256:").is_some_and(|hex| {
        hex.len() == 64
            && hex
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    })
}

fn delivery_profile(value: &str) -> Result<DeliveryProfile, ConfigError> {
    match value {
        "fixture" => Ok(DeliveryProfile::Fixture),
        "shadow" => Ok(DeliveryProfile::Shadow),
        "paper" => Ok(DeliveryProfile::Paper),
        "sandbox" => Ok(DeliveryProfile::Sandbox),
        "live_canary" => Ok(DeliveryProfile::LiveCanary),
        "live_full" => Ok(DeliveryProfile::LiveFull),
        _ => Err(ConfigError::Invalid("EDGE_ANALYTICS_SOURCE_PROFILE")),
    }
}

fn venue_session(value: &str) -> Result<VenueSessionState, ConfigError> {
    match value {
        "OPEN" => Ok(VenueSessionState::Open),
        "PAUSED" => Ok(VenueSessionState::Paused),
        "UNKNOWN" => Ok(VenueSessionState::Unknown),
        _ => Err(ConfigError::Invalid("EDGE_REALTIME_VENUE_SESSION")),
    }
}

fn read_file(path: &Path) -> Result<Vec<u8>, ServiceError> {
    let metadata = fs::metadata(path)?;
    if !metadata.is_file() || metadata.len() == 0 || metadata.len() > MAX_SECRET_FILE_BYTES {
        return Err(ServiceError::UnsafeSecretFile);
    }
    fs::read(path).map_err(ServiceError::Io)
}

fn read_text(path: &Path) -> Result<String, ServiceError> {
    String::from_utf8(read_file(path)?).map_err(|_| ServiceError::UnsafeSecretFile)
}

async fn projection_check(migrate: bool) -> Result<(), ServiceError> {
    let path = required_path("EDGE_PROJECTION_DATABASE_URL_FILE")?;
    let database_url = read_text(&path)?;
    let store = projection_store_pg::PgProjectionStore::connect(database_url.trim()).await?;
    if migrate {
        store.migrate().await?;
    }
    store.ping().await?;
    Ok(())
}

#[derive(Debug, Error)]
enum ConfigError {
    #[error("required configuration {0} is missing")]
    Missing(&'static str),
    #[error("configuration {0} is invalid")]
    Invalid(&'static str),
    #[error("runtime capability unavailable: {0}")]
    Unavailable(&'static str),
}

fn command_relay_runtime_gate(requested: bool) -> Result<(), ConfigError> {
    // Current TS N12 is unpublished and does not authenticate the PM human
    // chain. Research CommandTrust is an internal seam, not a signed wire.
    // Keep read deployments unchanged; do not invent a mutation transport.
    if requested {
        return Err(ConfigError::Unavailable(
            "COMMAND_AUTHORITY_AND_TRANSPORT_UNPUBLISHED",
        ));
    }
    Ok(())
}

#[cfg(test)]
mod manager_catalogue_release_config_tests {
    use super::*;
    use sha2::{Digest as _, Sha256};

    struct OwnedFile(PathBuf);
    impl Drop for OwnedFile {
        fn drop(&mut self) {
            let _ = fs::remove_file(&self.0);
        }
    }

    #[test]
    fn default_and_partial_release_pairs_fail_closed() {
        let canonical = manager_compatibility_from_release("paper", None, None, None).unwrap();
        assert_eq!(canonical.approved_relation_count(), 109);
        assert!(manager_compatibility_from_release("paper", None, Some("/missing"), None).is_err());
        assert!(
            manager_compatibility_from_release("paper", None, None, Some("sha256:bad")).is_err()
        );
        assert!(manager_compatibility_from_release(
            "paper",
            Some("PAPER_BINANCE_USDM"),
            Some("/missing"),
            Some("sha256:bad")
        )
        .is_err());
    }

    #[test]
    fn release_file_requires_matching_bytes_profile_and_authority() {
        let path = OwnedFile(env::temp_dir().join(format!("edge-release-test-{}", Uuid::now_v7())));
        let data = serde_json::to_vec(&serde_json::json!({
            "schema_version":"portal.execution.manager-catalogue-release.v1",
            "environment":"paper", "profile_id":"PAPER_BINANCE_USDM",
            "catalogue_sha256":format!("sha256:{}", "a".repeat(64)),
            "relations":["public.orders", "public.accounts"]
        }))
        .unwrap();
        fs::write(&path.0, &data).unwrap();
        let digest = format!("sha256:{:x}", Sha256::digest(&data));
        let filename = path.0.to_str().unwrap();
        let authority = manager_compatibility_from_release(
            "paper",
            Some("PAPER_BINANCE_USDM"),
            Some(filename),
            Some(&digest),
        )
        .unwrap();
        assert_eq!(authority.approved_relation_count(), 2);
        assert!(manager_compatibility_from_release(
            "live",
            Some("LIVE_BINANCE_USDM"),
            Some(filename),
            Some(&digest)
        )
        .is_err());
        assert!(manager_compatibility_from_release(
            "paper",
            Some("PAPER_BINANCE_USDM"),
            Some(filename),
            Some("sha256:bad")
        )
        .is_err());
        fs::write(&path.0, vec![b' '; 65_537]).unwrap();
        assert!(manager_compatibility_from_release(
            "paper",
            Some("PAPER_BINANCE_USDM"),
            Some(filename),
            Some(&digest)
        )
        .is_err());
    }
}

#[cfg(test)]
mod manager_materialization_config_tests {
    use super::manager_materialization_limits;

    #[test]
    fn absent_limits_preserve_legacy_and_complete_explicit_limits_are_exact() {
        assert!(manager_materialization_limits([None, None, None])
            .unwrap()
            .is_none());
        let limits = manager_materialization_limits([Some("17"), Some("1024"), Some("4096")])
            .unwrap()
            .unwrap();
        assert_eq!(limits.max_record_json_bytes(), 17);
        assert_eq!(limits.max_retained_json_bytes(), 1024);
        assert_eq!(limits.max_working_json_bytes(), 4096);
    }

    #[test]
    fn every_partial_materialization_configuration_fails_closed() {
        for mask in 1..7 {
            let values = std::array::from_fn(|index| (mask & (1 << index) != 0).then_some("1024"));
            assert!(manager_materialization_limits(values).is_err());
        }
    }

    #[test]
    fn malformed_zero_non_monotonic_and_overflow_limits_do_not_fallback() {
        for value in [
            "",
            " ",
            " 1",
            "1 ",
            "+1",
            "-1",
            "1.0",
            "NaN",
            "0",
            "999999999999999999999999999999999999999999",
        ] {
            for index in 0..3 {
                let mut values = [Some("1024"); 3];
                values[index] = Some(value);
                assert!(manager_materialization_limits(values).is_err());
            }
        }
        assert!(
            manager_materialization_limits([Some("1025"), Some("1024"), Some("2048")]).is_err()
        );
        assert!(manager_materialization_limits([Some("1"), Some("2049"), Some("2048")]).is_err());
    }
}

#[cfg(test)]
mod command_runtime_tests {
    #[test]
    fn read_release_does_not_activate_an_unpublished_command_provider() {
        assert!(super::command_relay_runtime_gate(false).is_ok());
        assert!(matches!(
            super::command_relay_runtime_gate(true),
            Err(super::ConfigError::Unavailable(
                "COMMAND_AUTHORITY_AND_TRANSPORT_UNPUBLISHED"
            ))
        ));
    }
}

#[derive(Debug, Error)]
enum ServiceError {
    #[error(transparent)]
    Config(#[from] ConfigError),
    #[error(transparent)]
    Auth(#[from] edge_auth::AuthError),
    #[error(transparent)]
    Transport(#[from] ts_transport::TransportError),
    #[error(transparent)]
    ManagerTransport(#[from] ManagerV2ClientError),
    #[error("Manager compatibility authority rejected startup: {0}")]
    ManagerCompatibility(#[from] ManagerAuthorityError),
    #[error("current-source contract rejected: {0}")]
    CurrentSource(#[from] MappingError),
    #[error("current inter-cell gateway acceptance rejected: {0}")]
    CurrentGatewayAcceptance(#[from] CurrentAcceptanceError),
    #[error("current protective-path acceptance rejected: {0}")]
    CurrentProtectiveAcceptance(#[from] CurrentProtectiveError),
    #[error(transparent)]
    ProjectionStore(#[from] projection_store_pg::StoreError),
    #[error(transparent)]
    ProjectionResources(#[from] projection_resources::ProjectionResourceError),
    #[error(transparent)]
    D4Command(#[from] d4_command::D4CommandError),
    #[error(transparent)]
    ManagerProjectionCommand(#[from] manager_projection_command::ManagerProjectionCommandError),
    #[error(transparent)]
    ManagerEventLedgerCommand(#[from] manager_event_ledger_command::ManagerEventLedgerCommandError),
    #[error(transparent)]
    Realtime(#[from] realtime_sse::RealtimeError),
    #[error(transparent)]
    Query(#[from] query_api::QueryError),
    #[error("TLS material is invalid")]
    InvalidTlsMaterial,
    #[error("secret file violates size/type constraints")]
    UnsafeSecretFile,
    #[error("healthcheck failed")]
    HealthcheckFailed,
    #[error("unsupported execution edge command")]
    UnsupportedCommand,
    #[error("execution edge server failed")]
    Server(#[source] std::io::Error),
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

#[cfg(test)]
mod tests {
    use analytics::{
        BindingExposureResult, CapitalLedgerResult, CapitalPreview, CorrelationResult,
        InsightBatch, OrderFunnel,
    };
    use axum::body::to_bytes;
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
    use jsonwebtoken::{encode, Algorithm, EncodingKey, Header};
    use query_api::{
        ProjectionPageRetention, QuerySort, RetentionAvailability, SortDirection, SortField,
        QUERY_SCHEMA_VERSION,
    };
    use rcgen::{BasicConstraints, CertificateParams, ExtendedKeyUsagePurpose, IsCa, KeyPair};
    use rsa::{
        pkcs8::{EncodePrivateKey, LineEnding},
        rand_core::OsRng,
        traits::PublicKeyParts,
        RsaPrivateKey, RsaPublicKey,
    };
    use rustls::pki_types::{CertificateDer, UnixTime};
    use serde::de::DeserializeOwned;

    use super::*;

    struct CertificateFixture {
        ca_pem: String,
        client_der: Vec<u8>,
    }

    struct DelegationTestSigner {
        encoding: EncodingKey,
        jwks: String,
    }

    fn delegation_test_signer() -> DelegationTestSigner {
        let private = RsaPrivateKey::new(&mut OsRng, 2048).unwrap();
        let public = RsaPublicKey::from(&private);
        let pem = private.to_pkcs8_pem(LineEnding::LF).unwrap();
        DelegationTestSigner {
            encoding: EncodingKey::from_rsa_pem(pem.as_bytes()).unwrap(),
            jwks: serde_json::json!({
                "keys": [{
                    "kty": "RSA",
                    "kid": "manager-edge-test-k1",
                    "use": "sig",
                    "alg": "RS256",
                    "n": URL_SAFE_NO_PAD.encode(public.n().to_bytes_be()),
                    "e": URL_SAFE_NO_PAD.encode(public.e().to_bytes_be())
                }]
            })
            .to_string(),
        }
    }

    fn manager_claims(now: i64, resource: &str) -> DelegatedClaims {
        DelegatedClaims {
            iss: "portal-control-api".to_owned(),
            aud: "portal-execution-edge-paper".to_owned(),
            sub: "manager-test-user".to_owned(),
            sid: "manager-test-session".to_owned(),
            workspace_id: "manager-test-workspace".to_owned(),
            roles: vec!["MANAGER".to_owned()],
            scopes: vec!["execution.read".to_owned()],
            resources: vec![resource.to_owned()],
            environment: "paper".to_owned(),
            profile_id: Some("PAPER_BINANCE_USDM".to_owned()),
            jti: "manager-test-assertion".to_owned(),
            iat: now,
            nbf: now,
            exp: now + 60,
            auth_time: now - 1,
            amr: vec!["portal_session".to_owned()],
        }
    }

    fn signed_manager_claims(signer: &DelegationTestSigner, claims: &DelegatedClaims) -> String {
        encode(
            &Header {
                alg: Algorithm::RS256,
                kid: Some("manager-edge-test-k1".to_owned()),
                ..Header::default()
            },
            claims,
            &signer.encoding,
        )
        .unwrap()
    }

    fn disabled_manager_state(verifier: DelegationVerifier) -> AppState {
        AppState {
            environment: "paper".to_owned(),
            verifier,
            snapshot: Arc::new(RwLock::new(None)),
            source_probe_required: RuntimeGate::Disabled,
            projection_store_required: RuntimeGate::Disabled,
            projection_store_ready: Arc::new(RwLock::new(false)),
            projection_ingestion_required: RuntimeGate::Disabled,
            projection_ingestion_ready: Arc::new(RwLock::new(false)),
            realtime_required: RuntimeGate::Disabled,
            realtime_poller_ready: Arc::new(RwLock::new(false)),
            projection_store: None,
            realtime_hub: None,
            realtime_activation: None,
            realtime_replay_limit: 1,
            realtime_heartbeat: Duration::from_secs(5),
            realtime_epoch_jitter: Duration::ZERO,
            realtime_freshness_policy: FreshnessPolicy {
                policy_version: "manager-test-policy".to_owned(),
                warning_after_ms: 0,
                stale_after_ms: 1,
                maximum_future_skew_ms: 0,
            },
            realtime_venue_session: VenueSessionState::Unknown,
            analytics_query_enabled: RuntimeGate::Disabled,
            analytics_source_profile: DeliveryProfile::Fixture,
            shadow_query_enabled: RuntimeGate::Disabled,
            paper_workbench_shadow_enabled: RuntimeGate::Disabled,
            query_cursor_codec: None,
            shadow_query_freshness_policy: FreshnessPolicy {
                policy_version: "manager-test-shadow-policy".to_owned(),
                warning_after_ms: 0,
                stale_after_ms: 1,
                maximum_future_skew_ms: 0,
            },
            manager_v2_client: None,
            manager_v2_profile_id: Some("PAPER_BINANCE_USDM".to_owned()),
            manager_shared_admission_maximum_rps: 8,
            manager_shared_admission_maximum_concurrency: 8,
            manager_shared_admission_maximum_wait: Duration::from_secs(1),
            manager_shared_admission_lease_ttl: Duration::from_secs(7),
            manager_shared_cache_ttl: Duration::from_millis(750),
            manager_catalogue_memo: Arc::new(ProfileTtlMemo::new(Duration::ZERO)),
            manager_compatibility: Arc::new(ManagerCompatibilityAuthority::canonical().unwrap()),
            current_source_map: Arc::new(CurrentSourceMap::canonical().unwrap()),
            current_gateway_acceptance: Arc::new(CurrentGatewayAcceptance::canonical().unwrap()),
        }
    }

    fn certificate_fixture(common_name: &str) -> CertificateFixture {
        let mut ca_parameters = CertificateParams::new(Vec::<String>::new()).unwrap();
        ca_parameters.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
        let ca_key = KeyPair::generate().unwrap();
        let ca = ca_parameters.self_signed(&ca_key).unwrap();

        let mut client_parameters = CertificateParams::new(vec![common_name.to_owned()]).unwrap();
        client_parameters.extended_key_usages = vec![ExtendedKeyUsagePurpose::ClientAuth];
        let client_key = KeyPair::generate().unwrap();
        let client = client_parameters
            .signed_by(&client_key, &ca, &ca_key)
            .unwrap();
        CertificateFixture {
            ca_pem: ca.pem(),
            client_der: client.der().to_vec(),
        }
    }

    #[test]
    fn plaintext_health_must_be_loopback_only() {
        let address: SocketAddr = "127.0.0.1:9100".parse().unwrap();
        assert!(address.ip().is_loopback());
        let public: SocketAddr = "0.0.0.0:9100".parse().unwrap();
        assert!(!public.ip().is_loopback());
    }

    #[test]
    fn realtime_runtime_requires_the_selected_projection_authority() {
        assert!(matches!(
            validate_realtime_runtime_dependencies(
                RuntimeGate::Enabled,
                RealtimeAuthorityMode::LegacyShadow,
                RuntimeGate::Disabled,
                RuntimeGate::Disabled,
                RuntimeGate::Disabled,
                RuntimeGate::Enabled,
                RuntimeGate::Enabled,
            ),
            Err(ConfigError::Invalid("EDGE_REALTIME_SSE_ENABLED"))
        ));
        assert!(validate_realtime_runtime_dependencies(
            RuntimeGate::Enabled,
            RealtimeAuthorityMode::LegacyShadow,
            RuntimeGate::Enabled,
            RuntimeGate::Disabled,
            RuntimeGate::Disabled,
            RuntimeGate::Enabled,
            RuntimeGate::Enabled,
        )
        .is_ok());
        assert!(validate_realtime_runtime_dependencies(
            RuntimeGate::Enabled,
            RealtimeAuthorityMode::ManagerProjection,
            RuntimeGate::Disabled,
            RuntimeGate::Enabled,
            RuntimeGate::Enabled,
            RuntimeGate::Disabled,
            RuntimeGate::Disabled,
        )
        .is_ok());
        assert!(validate_realtime_runtime_dependencies(
            RuntimeGate::Disabled,
            RealtimeAuthorityMode::ManagerProjection,
            RuntimeGate::Disabled,
            RuntimeGate::Disabled,
            RuntimeGate::Disabled,
            RuntimeGate::Disabled,
            RuntimeGate::Disabled,
        )
        .is_ok());
    }

    #[test]
    fn bearer_parser_is_exact_and_never_accepts_query_credentials() {
        let mut headers = HeaderMap::new();
        assert_eq!(bearer(&headers), None);
        headers.insert(AUTHORIZATION, "Basic abc".parse().unwrap());
        assert_eq!(bearer(&headers), None);
        headers.insert(AUTHORIZATION, "Bearer assertion".parse().unwrap());
        assert_eq!(bearer(&headers), Some("assertion"));
    }

    #[test]
    fn manager_read_gate_requires_the_named_resource_and_fails_closed_when_disabled() {
        let signer = delegation_test_signer();
        let verifier = DelegationVerifier::from_jwks_json(
            &signer.jwks,
            "portal-control-api",
            "portal-execution-edge-paper",
            60,
            3,
        )
        .unwrap();
        let state = disabled_manager_state(verifier);
        let mut headers = HeaderMap::new();

        let Err(response) = manager_request_client(&state, &headers) else {
            panic!("missing bearer assertion must be rejected");
        };
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);

        let now = Utc::now().timestamp();
        let wrong_resource =
            signed_manager_claims(&signer, &manager_claims(now, COMMAND_CENTER_RESOURCE));
        headers.insert(
            AUTHORIZATION,
            format!("Bearer {wrong_resource}").parse().unwrap(),
        );
        let Err(response) = manager_request_client(&state, &headers) else {
            panic!("a different execution resource must be rejected");
        };
        assert_eq!(response.status(), StatusCode::FORBIDDEN);

        let manager_resource =
            signed_manager_claims(&signer, &manager_claims(now, MANAGER_V2_RESOURCE));
        headers.insert(
            AUTHORIZATION,
            format!("Bearer {manager_resource}").parse().unwrap(),
        );
        let Err(response) = manager_request_client(&state, &headers) else {
            panic!("disabled Manager read-through must not create a client");
        };
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);

        let mut wrong_profile = manager_claims(now, MANAGER_V2_RESOURCE);
        wrong_profile.profile_id = Some("SANDBOX_BINANCE_USDM".to_owned());
        let wrong_profile = signed_manager_claims(&signer, &wrong_profile);
        headers.insert(
            AUTHORIZATION,
            format!("Bearer {wrong_profile}").parse().unwrap(),
        );
        let Err(response) = manager_request_client(&state, &headers) else {
            panic!("a profile-mismatched Manager assertion must be rejected");
        };
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
    }

    #[test]
    fn current_source_gate_is_screen_and_profile_exact() {
        let signer = delegation_test_signer();
        let verifier = DelegationVerifier::from_jwks_json(
            &signer.jwks,
            "portal-control-api",
            "portal-execution-edge-paper",
            60,
            3,
        )
        .unwrap();
        let state = disabled_manager_state(verifier);
        let now = Utc::now().timestamp();
        let resource = format!("{CURRENT_SOURCE_RESOURCE_PREFIX}PAPER_TRADING_SCREEN:read");
        let token = signed_manager_claims(&signer, &manager_claims(now, &resource));
        let mut headers = HeaderMap::new();
        headers.insert(AUTHORIZATION, format!("Bearer {token}").parse().unwrap());

        let profile = current_source_authorize(&state, &headers, "PAPER_TRADING_SCREEN").unwrap();
        assert_eq!(profile.manager_profile_id, "PAPER_BINANCE_USDM");
        let unreleased_resource =
            format!("{CURRENT_SOURCE_RESOURCE_PREFIX}EXECUTION_FULL_BLOTTER_SCREEN:read");
        let unreleased_token =
            signed_manager_claims(&signer, &manager_claims(now, &unreleased_resource));
        headers.insert(
            AUTHORIZATION,
            format!("Bearer {unreleased_token}").parse().unwrap(),
        );
        let Err(response) =
            current_source_authorize(&state, &headers, "EXECUTION_FULL_BLOTTER_SCREEN")
        else {
            panic!("N15B must reject a mapped screen outside the accepted release");
        };
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    #[test]
    fn manager_projection_gate_is_exact_without_source_read_through_authority() {
        let signer = delegation_test_signer();
        let verifier = DelegationVerifier::from_jwks_json(
            &signer.jwks,
            "portal-control-api",
            "portal-execution-edge-paper",
            60,
            3,
        )
        .unwrap();
        let state = disabled_manager_state(verifier);
        let screen_id = "EXECUTION_ALPHA_360_SCREEN";
        let resource = format!("{CURRENT_SOURCE_RESOURCE_PREFIX}{screen_id}:read");
        let token =
            signed_manager_claims(&signer, &manager_claims(Utc::now().timestamp(), &resource));
        let mut headers = HeaderMap::new();
        headers.insert(AUTHORIZATION, format!("Bearer {token}").parse().unwrap());

        manager_projection_authorize(&state, &headers, screen_id).unwrap();

        let Err(response) = current_source_authorize(&state, &headers, screen_id) else {
            panic!("projection authorization must not widen N15B source read-through authority");
        };
        assert_eq!(response.status(), StatusCode::NOT_FOUND);

        let mut wrong_profile = manager_claims(Utc::now().timestamp(), &resource);
        wrong_profile.profile_id = Some("SANDBOX_BINANCE_USDM".to_owned());
        let wrong_profile = signed_manager_claims(&signer, &wrong_profile);
        headers.insert(
            AUTHORIZATION,
            format!("Bearer {wrong_profile}").parse().unwrap(),
        );
        let Err(response) = manager_projection_authorize(&state, &headers, screen_id) else {
            panic!("projection authorization must remain profile-bound");
        };
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
    }

    #[test]
    fn accepted_projection_profile_is_an_exact_allow_list() {
        let binance = "PAPER_BINANCE_USDM";
        let okx = "PAPER_OKX_SWAP";
        assert_eq!(
            accepted_projection_profile("paper", binance, Some(binance)),
            Some(binance)
        );
        assert_eq!(
            accepted_projection_profile("paper", binance, Some(okx)),
            Some(okx)
        );
        for (environment, bound) in [
            ("paper", "PAPER_OKX"),
            ("paper", "PAPER_OKX_SWAP "),
            ("paper", "paper_okx_swap"),
            ("paper", "SANDBOX_BINANCE_USDM"),
            ("paper", "PAPER_DNSE_VNM"),
            ("sandbox", okx),
            ("live", okx),
        ] {
            let binding = match environment {
                "sandbox" => "SANDBOX_BINANCE_USDM",
                "live" => "LIVE_BINANCE_USDM",
                _ => binance,
            };
            assert_eq!(
                accepted_projection_profile(environment, binding, Some(bound)),
                None
            );
        }
        assert_eq!(accepted_projection_profile("paper", binance, None), None);
        assert_eq!(
            accepted_projection_profile(
                "sandbox",
                "SANDBOX_BINANCE_USDM",
                Some("SANDBOX_BINANCE_USDM")
            ),
            Some("SANDBOX_BINANCE_USDM")
        );
        assert_eq!(
            accepted_projection_profile("live", "LIVE_BINANCE_USDM", Some("LIVE_BINANCE_USDM")),
            Some("LIVE_BINANCE_USDM")
        );
    }

    #[tokio::test]
    async fn manager_projection_gate_binds_claims_to_the_edge_profile_for_okx_and_binance() {
        let signer = delegation_test_signer();
        let screen_id = "EXECUTION_ALPHA_360_SCREEN";
        let resource = format!("{CURRENT_SOURCE_RESOURCE_PREFIX}{screen_id}:read");
        for (edge_profile, claim_profile, allowed) in [
            ("PAPER_OKX_SWAP", "PAPER_OKX_SWAP", true),
            ("PAPER_BINANCE_USDM", "PAPER_BINANCE_USDM", true),
            ("PAPER_BINANCE_USDM", "PAPER_OKX_SWAP", false),
            ("PAPER_OKX_SWAP", "PAPER_BINANCE_USDM", false),
            ("PAPER_OKX_SWAP", "PAPER_UNKNOWN_SWAP", false),
            ("PAPER_UNKNOWN_SWAP", "PAPER_UNKNOWN_SWAP", false),
            ("PAPER_OKX_SWAP", "SANDBOX_BINANCE_USDM", false),
        ] {
            let verifier = DelegationVerifier::from_jwks_json(
                &signer.jwks,
                "portal-control-api",
                "portal-execution-edge-paper",
                60,
                3,
            )
            .unwrap();
            let mut state = disabled_manager_state(verifier);
            state.manager_v2_profile_id = Some(edge_profile.to_owned());
            let mut claims = manager_claims(Utc::now().timestamp(), &resource);
            claims.profile_id = Some(claim_profile.to_owned());
            let token = signed_manager_claims(&signer, &claims);
            let mut headers = HeaderMap::new();
            headers.insert(AUTHORIZATION, format!("Bearer {token}").parse().unwrap());
            assert_eq!(
                manager_projection_authorize(&state, &headers, screen_id).is_ok(),
                allowed,
                "edge={edge_profile} claims={claim_profile}"
            );
        }
    }

    #[tokio::test]
    async fn n15b_current_source_screen_is_exact_and_unbound_source_stays_dark() {
        let signer = delegation_test_signer();
        let verifier = DelegationVerifier::from_jwks_json(
            &signer.jwks,
            "portal-control-api",
            "portal-execution-edge-paper",
            60,
            3,
        )
        .unwrap();
        let state = disabled_manager_state(verifier);
        let screen_id = "PAPER_TRADING_SCREEN";
        let resource = format!("{CURRENT_SOURCE_RESOURCE_PREFIX}{screen_id}:read");
        let token =
            signed_manager_claims(&signer, &manager_claims(Utc::now().timestamp(), &resource));
        let mut headers = HeaderMap::new();
        headers.insert(AUTHORIZATION, format!("Bearer {token}").parse().unwrap());

        let response = current_source_screen(
            State(state.clone()),
            AxumPath(screen_id.to_owned()),
            headers.clone(),
        )
        .await;
        assert_eq!(response.status(), StatusCode::OK);
        let body = to_bytes(response.into_body(), MAXIMUM_RESPONSE_BYTES)
            .await
            .unwrap();
        let body: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(body["profile_id"], "PAPER_BINANCE_USDM");
        assert_eq!(body["profile_baseline"], "CONNECTED");
        let capability_ids = body["capabilities"]
            .as_array()
            .unwrap()
            .iter()
            .map(|item| item["id"].as_str().unwrap())
            .collect::<Vec<_>>();
        assert_eq!(
            capability_ids,
            [
                "deployments.positions",
                "deployments.execution-quality",
                "sessions.current",
            ]
        );

        let response = current_source_relation(
            State(state),
            AxumPath((
                screen_id.to_owned(),
                "portal.control".to_owned(),
                "not-a-relation".to_owned(),
            )),
            Query(ManagerPageQuery {
                limit: None,
                cursor: None,
            }),
            headers,
        )
        .await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        let body = to_bytes(response.into_body(), 4096).await.unwrap();
        let body: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(
            body["error"]["classification"],
            "SOURCE_DOES_NOT_CURRENTLY_EXIST"
        );
        assert_eq!(body["error"]["availability"], "UNAVAILABLE");
    }

    #[test]
    fn manager_profiles_are_exact_environment_bound() {
        assert!(manager_profile_matches_environment(
            "paper",
            "PAPER_BINANCE_USDM"
        ));
        assert!(manager_profile_matches_environment(
            "sandbox",
            "SANDBOX_BINANCE_USDM"
        ));
        assert!(manager_profile_matches_environment(
            "live",
            "LIVE_BINANCE_USDM"
        ));
        assert!(!manager_profile_matches_environment(
            "live",
            "SANDBOX_BINANCE_USDM"
        ));
        assert!(!manager_profile_matches_environment(
            "paper",
            "PAPER_binance_USDM"
        ));
        assert!(!manager_profile_matches_environment("paper", "PAPER_"));
    }

    #[test]
    fn manager_query_inputs_and_local_error_mapping_are_bounded() {
        assert!(manager_identifier("public"));
        assert!(manager_identifier("_internal_42"));
        assert!(!manager_identifier("public.orders"));
        assert!(!manager_identifier("orders/escape"));
        assert!(!manager_identifier("9orders"));
        assert!(!manager_identifier(&"x".repeat(64)));
        assert_eq!(manager_page_limit(None).unwrap().get(), DEFAULT_PAGE_LIMIT);
        assert_eq!(manager_page_limit(Some(200)).unwrap().get(), 200);
        let Err(response) = manager_page_limit(Some(0)) else {
            panic!("zero must be rejected");
        };
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        let Err(response) = manager_page_limit(Some(201)) else {
            panic!("oversized page must be rejected");
        };
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        assert_eq!(
            manager_client_error_response(&ManagerV2ClientError::RequestFailed).status(),
            StatusCode::SERVICE_UNAVAILABLE
        );
        for response in [
            manager_client_error_response(&ManagerV2ClientError::RateLimited {
                retry_after: Some(Duration::from_millis(1_001)),
            }),
            current_source_client_error(&ManagerV2ClientError::RateLimited {
                retry_after: Some(Duration::from_millis(1_001)),
            }),
        ] {
            assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
            assert_eq!(response.headers()[RETRY_AFTER], "2");
        }
        assert!(
            !manager_client_error_response(&ManagerV2ClientError::RateLimited {
                retry_after: None,
            })
            .headers()
            .contains_key(RETRY_AFTER)
        );
        assert_eq!(
            manager_client_error_response(&ManagerV2ClientError::ContractHeaderMismatch).status(),
            StatusCode::BAD_GATEWAY
        );
        assert_eq!(
            manager_client_error_response(&ManagerV2ClientError::ResponseTooLarge).status(),
            StatusCode::PAYLOAD_TOO_LARGE
        );
        assert_eq!(
            manager_client_error_response(&ManagerV2ClientError::UnexpectedHttpStatus(413))
                .status(),
            StatusCode::PAYLOAD_TOO_LARGE
        );
    }

    #[tokio::test]
    async fn manager_source_unavailable_is_relayed_as_a_typed_owner_envelope() {
        let unavailable = manager_v2_contract::decode_unavailable(
            format!(
                concat!(
                    r#"{{"contract_version":"{}","authority":"EXECUTION_CELL","profile_id":"PAPER_BINANCE_USDM","catalogue_sha256":"sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","availability":"UNAVAILABLE","reason_code":"SOURCE_UNAVAILABLE","trace_id":"manager-edge-test"}}"#
                ),
                manager_v2_contract::RUNTIME_CONTRACT_REVISION
            )
            .as_bytes(),
        )
        .unwrap();
        let response = manager_json_response(StatusCode::SERVICE_UNAVAILABLE, unavailable);
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(response.headers().get("cache-control").unwrap(), "no-store");
        let body = to_bytes(response.into_body(), 4096).await.unwrap();
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&body).unwrap(),
            serde_json::json!({
                "contract_version": manager_v2_contract::RUNTIME_CONTRACT_REVISION,
                "authority": "EXECUTION_CELL",
                "profile_id": "PAPER_BINANCE_USDM",
                "catalogue_sha256": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                "availability": "UNAVAILABLE",
                "reason_code": "SOURCE_UNAVAILABLE",
                "trace_id": "manager-edge-test"
            })
        );
    }

    #[test]
    fn auth_expiring_payload_carries_the_verified_utc_expiry() {
        let expires_at = DateTime::parse_from_rfc3339("2026-08-22T10:00:00Z")
            .unwrap()
            .with_timezone(&Utc);

        assert_eq!(
            serde_json::to_value(auth_expiring_payload(&expires_at)).unwrap(),
            serde_json::json!({
                "event_type": "auth.expiring",
                "schema_version": REALTIME_SCHEMA_VERSION,
                "reconnect_required": true,
                "expires_at": "2026-08-22T10:00:00Z",
            })
        );
    }

    fn stream_expiry_fixture(
        expires_at: tokio::time::Instant,
        assertion_expires_at: DateTime<Utc>,
    ) -> (RealtimeHub, StreamMachine) {
        let hub = RealtimeHub::new(8).unwrap();
        let subscription = hub.subscribe(
            "TEST_ONLY_workspace",
            "paper",
            ProjectionCursor {
                epoch_id: uuid::Uuid::nil(),
                sequence: 0,
            },
            "TEST_ONLY_session",
            Duration::ZERO,
        );
        let machine = StreamMachine {
            initial: VecDeque::new(),
            subscription: Some(subscription),
            freshness_policy: FreshnessPolicy {
                policy_version: "TEST_ONLY.realtime".to_owned(),
                warning_after_ms: 5_000,
                stale_after_ms: 30_000,
                maximum_future_skew_ms: 2_000,
            },
            venue_session: VenueSessionState::Unknown,
            heartbeat: tokio::time::interval_at(
                tokio::time::Instant::now() + Duration::from_secs(60),
                Duration::from_secs(60),
            ),
            expires_at,
            assertion_expires_at,
            terminal_after_initial: false,
        };
        (hub, machine)
    }

    async fn rendered_stream_event(event: Result<Event, Infallible>) -> String {
        let response = Sse::new(stream::iter([event])).into_response();
        let bytes = to_bytes(response.into_body(), 4_096).await.unwrap();
        String::from_utf8(bytes.to_vec()).unwrap()
    }

    fn realtime_delivery_fixture(as_of: DateTime<Utc>) -> RealtimeEnvelope {
        RealtimeEnvelope {
            event_type: "order.updated".to_owned(),
            schema_version: REALTIME_SCHEMA_VERSION.to_owned(),
            workspace_id: "TEST_ONLY_workspace".to_owned(),
            environment: "paper".to_owned(),
            projection_epoch: Uuid::nil(),
            projection_sequence: 1,
            entity_kind: projection_core::ProjectionEntityKind::Order,
            entity_id: "TEST_ONLY_order".to_owned(),
            source_authority: SourceAuthority::Execution,
            source_cursor: None,
            source_sequence: Some(42),
            source_completeness: SourceCompleteness::PollBounded,
            as_of: Some(as_of),
            source_read_at: as_of,
            projected_at: as_of,
            freshness: FreshnessState::Ok,
            freshness_policy_version: "TEST_ONLY.realtime".to_owned(),
            source_discontinuity: false,
            payload: serde_json::json!({"order_id": "TEST_ONLY_order", "size": "10"}),
        }
    }

    #[tokio::test]
    async fn realtime_delivery_preserves_wire_fields_and_borrows_payload() {
        let now = Utc::now();
        let (_, machine) = stream_expiry_fixture(
            tokio::time::Instant::now() + Duration::from_secs(60),
            now + chrono::Duration::seconds(60),
        );
        let mut envelope = realtime_delivery_fixture(now);
        let view = realtime_delivery_view(
            &envelope,
            &machine.freshness_policy,
            machine.venue_session,
            now,
        );
        assert!(std::ptr::eq(view.payload, &envelope.payload));
        assert_eq!(
            serde_json::to_value(&view).unwrap(),
            serde_json::to_value(&envelope).unwrap()
        );
        let view = realtime_delivery_view(
            &envelope,
            &machine.freshness_policy,
            machine.venue_session,
            now + chrono::Duration::seconds(30),
        );
        assert_eq!(view.freshness, FreshnessState::Stale);
        let mut expected = serde_json::to_value(&envelope).unwrap();
        expected["freshness"] = serde_json::json!("STALE");
        assert_eq!(serde_json::to_value(&view).unwrap(), expected);
        envelope.freshness = FreshnessState::Stale;
        assert_eq!(
            realtime_delivery_view(
                &envelope,
                &machine.freshness_policy,
                machine.venue_session,
                now
            )
            .freshness,
            FreshnessState::Stale
        );
    }

    #[tokio::test]
    async fn realtime_delivery_fails_closed_at_boundaries_and_policy_mismatch() {
        let now = Utc::now();
        let (_, machine) = stream_expiry_fixture(
            tokio::time::Instant::now() + Duration::from_secs(60),
            now + chrono::Duration::seconds(60),
        );
        let mut envelope = realtime_delivery_fixture(now);
        let evaluate = |event: &RealtimeEnvelope, at| {
            realtime_delivery_view(event, &machine.freshness_policy, machine.venue_session, at)
                .freshness
        };
        assert_eq!(
            evaluate(&envelope, now + chrono::Duration::milliseconds(4_999)),
            FreshnessState::Ok
        );
        assert_eq!(
            evaluate(&envelope, now + chrono::Duration::milliseconds(5_000)),
            FreshnessState::Aging
        );
        assert_eq!(
            evaluate(&envelope, now + chrono::Duration::milliseconds(30_000)),
            FreshnessState::Stale
        );
        assert_eq!(
            evaluate(&envelope, now - chrono::Duration::milliseconds(2_001)),
            FreshnessState::Unknown
        );
        envelope.as_of = None;
        assert_eq!(evaluate(&envelope, now), FreshnessState::Unknown);
        envelope.as_of = Some(now);
        envelope.freshness_policy_version = "TEST_ONLY.other".to_owned();
        assert_eq!(evaluate(&envelope, now), FreshnessState::Unknown);
    }

    #[tokio::test]
    async fn stream_replay_and_live_dequeue_age_without_changing_cursor_or_payload() {
        let now = Utc::now();
        let (hub, mut machine) = stream_expiry_fixture(
            tokio::time::Instant::now() + Duration::from_secs(60),
            now + chrono::Duration::seconds(60),
        );
        let first = realtime_delivery_fixture(now - chrono::Duration::seconds(31));
        let first_cursor = first.cursor().to_string();
        machine
            .initial
            .push_back(QueuedRealtimeEvent::Projection(first));
        let (event, machine) = next_sse_event(machine).await.unwrap();
        let rendered = rendered_stream_event(event).await;
        assert!(rendered.contains("event: order.updated"));
        assert!(rendered.contains(&format!("id: {first_cursor}")));
        assert!(rendered.contains("\"freshness\":\"STALE\""));
        assert!(rendered.contains("TEST_ONLY_order"));
        // This fixture bypasses prepare_replay, so advance the live cursor as
        // the real replay path does before accepting the next live event.
        let mut machine = machine;
        machine
            .subscription
            .as_mut()
            .unwrap()
            .advance_after_replay(ProjectionCursor {
                epoch_id: Uuid::nil(),
                sequence: 1,
            });
        let mut second = realtime_delivery_fixture(now - chrono::Duration::seconds(31));
        second.projection_sequence = 2;
        let second_cursor = second.cursor().to_string();
        hub.publish(second);
        let (event, _) = tokio::time::timeout(Duration::from_secs(1), next_sse_event(machine))
            .await
            .unwrap()
            .unwrap();
        let rendered = rendered_stream_event(event).await;
        assert!(rendered.contains(&format!("id: {second_cursor}")));
        assert!(rendered.contains("\"freshness\":\"STALE\""));
        assert!(rendered.contains("TEST_ONLY_order"));
    }

    #[tokio::test]
    async fn stream_expiry_discards_typed_replay_before_serializing() {
        let now = Utc::now();
        let (_, mut machine) = stream_expiry_fixture(
            tokio::time::Instant::now() - Duration::from_millis(1),
            now + chrono::Duration::seconds(60),
        );
        machine
            .initial
            .push_back(QueuedRealtimeEvent::Projection(realtime_delivery_fixture(
                now,
            )));
        let (event, machine) = next_sse_event(machine).await.unwrap();
        let rendered = rendered_stream_event(event).await;
        assert!(rendered.contains("event: auth.expiring"));
        assert!(!rendered.contains("TEST_ONLY_order"));
        assert!(machine.initial.is_empty());
        assert!(next_sse_event(machine).await.is_none());
    }

    #[tokio::test]
    async fn expired_stream_discards_initial_data_and_closes_after_one_auth_notice() {
        let (hub, mut machine) = stream_expiry_fixture(
            tokio::time::Instant::now() - Duration::from_millis(1),
            Utc::now() + chrono::Duration::seconds(60),
        );
        machine.initial = VecDeque::from([
            QueuedRealtimeEvent::Control(
                Event::default()
                    .event("order.updated")
                    .data("TEST_ONLY_RESTRICTED_ORDER"),
            ),
            QueuedRealtimeEvent::Control(
                Event::default()
                    .event("fill.recorded")
                    .data("TEST_ONLY_RESTRICTED_FILL"),
            ),
        ]);
        let (event, machine) = next_sse_event(machine).await.unwrap();
        assert!(machine.initial.is_empty());
        assert!(machine.subscription.is_none());
        assert!(machine.terminal_after_initial);
        let body = rendered_stream_event(event).await;
        assert!(body.contains("event: auth.expiring"));
        assert!(!body.contains("TEST_ONLY_RESTRICTED"));
        assert_eq!(hub.metrics().active_subscribers, 0);
        assert!(next_sse_event(machine).await.is_none());
    }

    #[tokio::test]
    async fn wall_clock_expiry_discards_initial_data_despite_future_monotonic_deadline() {
        let (_hub, mut machine) = stream_expiry_fixture(
            tokio::time::Instant::now() + Duration::from_secs(60),
            Utc::now() - chrono::Duration::seconds(1),
        );
        machine.initial.push_back(QueuedRealtimeEvent::Control(
            Event::default()
                .event("order.updated")
                .data("TEST_ONLY_RESTRICTED_ORDER"),
        ));
        machine.terminal_after_initial = true;
        let (event, machine) = next_sse_event(machine).await.unwrap();
        let body = rendered_stream_event(event).await;
        assert!(body.contains("event: auth.expiring"));
        assert!(!body.contains("TEST_ONLY_RESTRICTED"));
        assert!(machine.initial.is_empty());
        assert!(next_sse_event(machine).await.is_none());
    }

    #[tokio::test]
    async fn valid_assertion_preserves_initial_stream_delivery() {
        let (_hub, mut machine) = stream_expiry_fixture(
            tokio::time::Instant::now() + Duration::from_secs(60),
            Utc::now() + chrono::Duration::seconds(60),
        );
        machine.initial.push_back(QueuedRealtimeEvent::Control(
            Event::default()
                .event("order.updated")
                .data("TEST_ONLY_ALLOWED_ORDER"),
        ));
        let (event, machine) = next_sse_event(machine).await.unwrap();
        let body = rendered_stream_event(event).await;
        assert!(body.contains("event: order.updated"));
        assert!(body.contains("TEST_ONLY_ALLOWED_ORDER"));
        assert!(!machine.terminal_after_initial);
        assert!(machine.subscription.is_some());
    }

    #[tokio::test]
    async fn awaiting_live_stream_terminates_at_the_assertion_deadline() {
        let (_hub, machine) = stream_expiry_fixture(
            tokio::time::Instant::now() + Duration::from_millis(5),
            Utc::now() + chrono::Duration::seconds(60),
        );
        let (event, machine) =
            tokio::time::timeout(Duration::from_secs(1), next_sse_event(machine))
                .await
                .unwrap()
                .unwrap();
        assert!(rendered_stream_event(event)
            .await
            .contains("event: auth.expiring"));
        assert!(machine.subscription.is_none());
        assert!(next_sse_event(machine).await.is_none());
    }

    #[test]
    fn unusable_assertion_expiry_is_rejected_before_stream_setup() {
        let claims = DelegatedClaims {
            iss: "issuer".to_owned(),
            aud: "audience".to_owned(),
            sub: "subject".to_owned(),
            sid: "session".to_owned(),
            workspace_id: "workspace".to_owned(),
            roles: vec!["USER".to_owned()],
            scopes: vec!["execution.read".to_owned()],
            resources: vec![COMMAND_CENTER_RESOURCE.to_owned()],
            environment: "paper".to_owned(),
            profile_id: None,
            jti: "assertion".to_owned(),
            iat: 0,
            nbf: 0,
            exp: i64::MAX,
            auth_time: 0,
            amr: vec!["portal_session".to_owned()],
        };

        assert_eq!(assertion_expires_at(&claims), Err(StatusCode::FORBIDDEN));
    }

    #[test]
    fn screen_identifiers_are_ascii_bounded_and_resource_safe() {
        assert!(screen_identifier("PF_1.alpha-2".to_owned()).is_ok());
        assert!(screen_identifier(String::new()).is_err());
        assert!(screen_identifier("../other".to_owned()).is_err());
        assert!(screen_identifier("id:other".to_owned()).is_err());
        assert!(screen_identifier("x".repeat(129)).is_err());
        // The generic screen identifier never accepts '@': only the binding route widens.
        assert!(screen_identifier("va@v1@paper@okx@name@hash".to_owned()).is_err());
    }

    #[test]
    fn binding_identifier_accepts_composite_ids_and_refuses_everything_else() {
        let ok = |raw: &str| binding_identifier(raw.to_owned()).is_ok();
        // Legacy plain ids keep the old rule exactly.
        assert!(ok("PF_1.alpha-2"));
        assert!(ok("_legacy-leading"));
        assert!(!ok(""));
        assert!(!ok("id:other"));
        // Composite ids: 2..=8 segments.
        assert!(ok("va@v1@paper@okx@alpha-1@0a1b2c3d"));
        assert!(ok("a@b"));
        assert!(ok("a@b@c@d@e@f@g@h"));
        assert!(!ok("a@b@c@d@e@f@g@h@i"));
        // Segment shape.
        assert!(!ok("@a"));
        assert!(!ok("a@"));
        assert!(!ok("a@@b"));
        assert!(!ok("a@.b"));
        assert!(!ok("a@_b"));
        assert!(!ok("a@-b"));
        assert!(ok("a@b.c_d-e"));
        assert!(!ok("a@b..c"));
        assert!(!ok("a..b@c"));
        // Forbidden bytes.
        for bad in [
            "a@b%40c",
            "a@b/c",
            "a@b\\c",
            "a@b;c",
            "a@b?c",
            "a@b#c",
            "a@b c",
            "a@b\tc",
            "a@b\nc",
            "a@b\u{0}c",
            "a@b:c",
            "a@bé",
            " a@b",
            "a@b ",
        ] {
            assert!(!ok(bad), "{bad:?} must be refused");
        }
        // Bounds: 128 bytes total, 127 per segment.
        let long_segment = "x".repeat(127);
        assert!(ok(&format!("a@{}", &long_segment[..126])));
        assert!(!ok(&format!("a@{long_segment}")));
        assert!(!ok(&format!("{}@{}", "x".repeat(64), "y".repeat(64))));
        assert!(ok(&format!("{}@{}", "x".repeat(64), "y".repeat(63))));
    }

    #[test]
    fn analytics_errors_are_typed_without_leaking_source_identifiers() {
        assert_eq!(
            analytics_error_contract(&AnalyticsError::ScopeMismatch {
                field: "portfolio_id",
            }),
            (
                StatusCode::UNPROCESSABLE_ENTITY,
                "ANALYTICS_SCOPE_MISMATCH",
                "Analytics input does not belong to the requested scope.",
            )
        );
        assert_eq!(
            analytics_error_contract(&AnalyticsError::DuplicateIdentifier(
                "sensitive-source-id".to_owned(),
            )),
            (
                StatusCode::UNPROCESSABLE_ENTITY,
                "ANALYTICS_DUPLICATE_IDENTIFIER",
                "Analytics input contains a duplicate identifier.",
            )
        );
        assert_eq!(
            analytics_error_contract(&AnalyticsError::DecimalOverflow).0,
            StatusCode::SERVICE_UNAVAILABLE
        );
    }

    #[test]
    fn all_six_analytics_openapi_fixtures_deserialize_through_rust_serde() {
        fn parse<T: DeserializeOwned>(raw: &str) {
            serde_json::from_str::<AnalyticsScreenEnvelope<T>>(raw).unwrap();
        }

        parse::<CapitalPreview>(include_str!(
            "../../../../../packages/contracts/fixtures/execution-analytics.capital-preview.valid.json"
        ));
        parse::<OrderFunnel>(include_str!(
            "../../../../../packages/contracts/fixtures/execution-analytics.order-funnel.valid.json"
        ));
        parse::<InsightBatch>(include_str!(
            "../../../../../packages/contracts/fixtures/execution-analytics.insight-batch.valid.json"
        ));
        parse::<CorrelationResult>(include_str!(
            "../../../../../packages/contracts/fixtures/execution-analytics.correlation.valid.json"
        ));
        parse::<CapitalLedgerResult>(include_str!(
            "../../../../../packages/contracts/fixtures/execution-analytics.capital-ledger.valid.json"
        ));
        parse::<BindingExposureResult>(include_str!(
            "../../../../../packages/contracts/fixtures/execution-analytics.binding-exposure.valid.json"
        ));
    }

    #[test]
    fn n25_query_analytics_contract_fixture_deserializes_through_rust_serde() {
        let envelope = serde_json::from_str::<QueryAnalyticsEnvelope>(include_str!(
            "../../../../../packages/contracts/fixtures/execution-query-analytics.empty.valid.json"
        ))
        .unwrap();
        assert_eq!(envelope.schema_version, QUERY_ANALYTICS_SCHEMA_VERSION);
        assert_eq!(envelope.repository_query_count, 1);
        assert!(!envelope.source_side_effect_requested);
        assert_eq!(envelope.analytics.subject_kind, "PORTFOLIO");
        assert_eq!(envelope.analytics.source_fact_count, 0);
    }

    fn assert_n25_status_boundaries(
        snapshot: &mut projection_store_pg::ManagerAnalyticsSnapshot,
        now: DateTime<Utc>,
    ) {
        let policy = FreshnessPolicy {
            policy_version: "TEST_ONLY".to_owned(),
            warning_after_ms: 5_000,
            stale_after_ms: 30_000,
            maximum_future_skew_ms: 2_000,
        };
        let status = |snapshot: &projection_store_pg::ManagerAnalyticsSnapshot| {
            manager_analytics_source_status(snapshot, now, &policy)
        };
        assert_eq!(status(snapshot), ManagerAnalyticsSourceStatus::Unproven);
        snapshot.feed_as_of = Some(now - chrono::TimeDelta::milliseconds(29_999));
        snapshot.feed_latest_as_of = Some(now);
        assert_eq!(status(snapshot), ManagerAnalyticsSourceStatus::Healthy);
        snapshot.feed_as_of = Some(now - chrono::TimeDelta::milliseconds(30_000));
        assert_eq!(status(snapshot), ManagerAnalyticsSourceStatus::Stale);
        snapshot.feed_latest_as_of = Some(now + chrono::TimeDelta::milliseconds(2_001));
        assert_eq!(status(snapshot), ManagerAnalyticsSourceStatus::Unproven);
        snapshot.source_health = projection_store_pg::ManagerSourceHealth::Degraded;
        assert_eq!(status(snapshot), ManagerAnalyticsSourceStatus::Degraded);
        snapshot.source_health = projection_store_pg::ManagerSourceHealth::Unknown;
        assert_eq!(status(snapshot), ManagerAnalyticsSourceStatus::Unproven);
        snapshot.source_health = projection_store_pg::ManagerSourceHealth::Healthy;
        snapshot.feed_as_of = None;
        snapshot.feed_latest_as_of = None;
    }

    #[test]
    fn n25_quality_never_invents_empty_or_fresh_population() {
        use projection_store_pg::{
            ManagerAnalyticsFact, ManagerAnalyticsSnapshot, ManagerAnalyticsSubjectKind,
        };
        let now = Utc::now();
        let mut snapshot = ManagerAnalyticsSnapshot {
            schema_version: "TEST_ONLY".to_owned(),
            epoch_id: uuid::Uuid::nil(),
            subject_kind: ManagerAnalyticsSubjectKind::LiveGate,
            subject_id: "TEST_ONLY.subject".to_owned(),
            profile_id: "PAPER_TEST".to_owned(),
            catalogue_digest: "TEST_ONLY".to_owned(),
            projection_state_digest: "TEST_ONLY".to_owned(),
            source_read_at: now,
            as_of: None,
            feed_as_of: None,
            feed_latest_as_of: None,
            source_health: projection_store_pg::ManagerSourceHealth::Healthy,
            fact_digest: "TEST_ONLY".to_owned(),
            fact_count: 0,
            repository_query_count: 1,
            facts: vec![],
        };
        assert_n25_status_boundaries(&mut snapshot, now);
        let healthy = ManagerAnalyticsSourceStatus::Healthy;
        assert_eq!(manager_analytics_quality(&snapshot, healthy), None);
        snapshot.feed_as_of = Some(now - chrono::TimeDelta::seconds(60));
        assert_eq!(
            manager_analytics_quality(&snapshot, healthy),
            Some((
                snapshot.feed_as_of.unwrap(),
                PopulationCompleteness::Unknown
            ))
        );
        snapshot.as_of = Some(now - chrono::TimeDelta::seconds(10));
        snapshot.facts.push(ManagerAnalyticsFact {
            entity_id: "TEST_ONLY.order".to_owned(),
            entity_kind: projection_core::ProjectionEntityKind::Order,
            source_relation: "public.orders".to_owned(),
            as_of: snapshot.as_of.unwrap(),
            source_read_at: now,
            source_completeness: SourceCompleteness::PollBounded,
            fields: serde_json::json!({}),
        });
        assert_eq!(
            manager_analytics_quality(&snapshot, healthy),
            Some((
                snapshot.feed_as_of.unwrap(),
                PopulationCompleteness::Partial
            ))
        );
        for status in [
            ManagerAnalyticsSourceStatus::Unproven,
            ManagerAnalyticsSourceStatus::Degraded,
            ManagerAnalyticsSourceStatus::Stale,
        ] {
            assert_eq!(
                manager_analytics_quality(&snapshot, status),
                Some((
                    snapshot.feed_as_of.unwrap(),
                    PopulationCompleteness::Unknown
                ))
            );
        }
        snapshot.facts[0].source_completeness = SourceCompleteness::Unknown;
        assert_eq!(
            manager_analytics_quality(&snapshot, healthy),
            Some((
                snapshot.feed_as_of.unwrap(),
                PopulationCompleteness::Unknown
            ))
        );
        snapshot.feed_as_of = None;
        assert_eq!(
            manager_analytics_quality(&snapshot, healthy),
            Some((snapshot.as_of.unwrap(), PopulationCompleteness::Unknown))
        );
    }

    #[test]
    fn n25_source_health_reason_keeps_wire_shape_and_unrelated_reasons() {
        let mut analytics = build_manager_query_analytics(&ManagerQueryAnalyticsInput {
            subject_kind: "DEPLOYMENT".to_owned(),
            subject_id: "TEST_ONLY.subject".to_owned(),
            environment: "paper".to_owned(),
            profile_id: "PAPER_BINANCE_USDM".to_owned(),
            as_of: Utc::now(),
            projection_state_digest: format!("sha256:{}", "a".repeat(64)),
            completeness: PopulationCompleteness::Unknown,
            facts: vec![],
        })
        .unwrap();
        let history_before = analytics
            .capabilities
            .iter()
            .find(|capability| capability.capability_id == "market-candles")
            .unwrap()
            .reason_code
            .clone();
        for (status, expected) in [
            (
                ManagerAnalyticsSourceStatus::Degraded,
                "N25_SOURCE_ATTEMPT_FAILED",
            ),
            (
                ManagerAnalyticsSourceStatus::Unproven,
                "N25_SOURCE_HEALTH_UNPROVEN",
            ),
            (
                ManagerAnalyticsSourceStatus::Stale,
                "N25_SOURCE_OBSERVATION_STALE",
            ),
        ] {
            apply_analytics_source_health(&mut analytics, status);
            assert_eq!(
                analytics
                    .capabilities
                    .iter()
                    .find(|c| c.capability_id == "exact-query")
                    .unwrap()
                    .reason_code
                    .as_deref(),
                Some(expected)
            );
            assert_eq!(
                analytics
                    .capabilities
                    .iter()
                    .find(|c| c.capability_id == "market-candles")
                    .unwrap()
                    .reason_code,
                history_before
            );
        }
        let encoded = serde_json::to_value(&analytics).unwrap();
        assert!(encoded.get("source_health").is_none());
        assert_eq!(encoded["completeness"], "UNKNOWN");
    }

    #[test]
    fn paper_workbench_shadow_fixture_deserializes_through_rust_serde() {
        let envelope = serde_json::from_str::<PaperWorkbenchShadowEnvelope>(include_str!(
            "../../../../../packages/contracts/fixtures/execution-paper-workbench.orders-shadow.valid.json"
        ))
        .unwrap();
        assert_eq!(envelope.panel, ShadowPanel::Orders);
        assert_eq!(envelope.deployment_id, "dep_74");
        assert_eq!(envelope.authority, "PORTAL_PROJECTION");
        assert_eq!(envelope.page.total_count, 91_000);
        assert_eq!(envelope.page.filtered_count, 45_500);
    }

    #[test]
    fn paper_workbench_query_scope_is_server_injected_and_not_client_replaceable() {
        let deployment = CanonicalId::parse("dep_74").unwrap();
        let request = ShadowPanelQueryRequest {
            limit: 100,
            filters: vec![QueryFilter {
                field: FilterField::Status,
                operator: FilterOperator::Eq,
                values: vec!["OPEN".to_owned()],
            }],
            sorts: vec![QuerySort {
                field: SortField::AsOf,
                direction: SortDirection::Desc,
            }],
            after: None,
            before: None,
        };
        let scoped = request.into_scoped_query(&deployment).unwrap();
        assert_eq!(scoped.request.filters.len(), 1);
        assert_eq!(scoped.required_filters.len(), 1);
        assert_eq!(scoped.required_filters[0].field, FilterField::DeploymentId);
        assert_eq!(scoped.required_filters[0].values, ["dep_74"]);

        let injected = ShadowPanelQueryRequest {
            limit: 100,
            filters: vec![QueryFilter {
                field: FilterField::DeploymentId,
                operator: FilterOperator::Eq,
                values: vec!["dep_other".to_owned()],
            }],
            sorts: scoped.request.sorts,
            after: None,
            before: None,
        };
        assert_eq!(
            injected.into_scoped_query(&deployment),
            Err(StatusCode::BAD_REQUEST)
        );
    }

    #[test]
    fn empty_shadow_panel_without_source_quality_is_partial() {
        for panel in [ShadowPanel::Orders, ShadowPanel::Positions] {
            let epoch_id = Uuid::now_v7();
            let envelope = build_shadow_envelope(
                &CanonicalId::parse("dep_74").unwrap(),
                panel,
                projection_store_pg::ShadowScreenAuthority {
                    epoch_id,
                    screen_id: PAPER_WORKBENCH_SCREEN_ID.to_owned(),
                    manifest_digest: format!("sha256:{}", "a".repeat(64)),
                    capability_snapshot_id: "cap-n07".to_owned(),
                },
                ProjectionQueryPage {
                    schema_version: QUERY_SCHEMA_VERSION.to_owned(),
                    epoch_id,
                    total_count: 0,
                    filtered_count: 0,
                    rows: Vec::new(),
                    next_cursor: None,
                    prev_cursor: None,
                    has_more: false,
                    has_previous: false,
                    applied_filters: Vec::new(),
                    applied_sort: vec![QuerySort {
                        field: SortField::AsOf,
                        direction: SortDirection::Desc,
                    }],
                    aggregates_by_currency: Vec::new(),
                    retention: ProjectionPageRetention {
                        availability: RetentionAvailability::Unknown,
                        policy_version: "UNCONFIGURED".to_owned(),
                    },
                },
                Utc::now(),
                &FreshnessPolicy {
                    policy_version: "paper.shadow-query.v1".to_owned(),
                    warning_after_ms: 5_000,
                    stale_after_ms: 30_000,
                    maximum_future_skew_ms: 2_000,
                },
                ShadowFeedObservation::NonManager,
            )
            .unwrap();
            assert_eq!(envelope.panel_state, PanelState::Partial);
            assert_eq!(envelope.freshness_state, FreshnessState::Unknown);
            assert_eq!(envelope.source_completeness, SourceCompleteness::Unknown);
            assert_eq!(envelope.epoch_id, epoch_id);
            assert_eq!(envelope.page.total_count, 0);
            assert_eq!(envelope.page.filtered_count, 0);
            assert!(envelope.page.rows.is_empty());
            assert!(envelope.upstream_authorities.is_empty());
            assert!(envelope
                .warnings
                .iter()
                .any(|warning| warning.code == "EMPTY_SHADOW_PANEL"));
            assert!(envelope
                .warnings
                .iter()
                .any(|warning| warning.code == "RETENTION_UNCONFIGURED"));
        }
    }

    #[test]
    fn shadow_page_uses_worst_row_freshness_and_unknown_completeness() {
        let fixture = serde_json::from_str::<PaperWorkbenchShadowEnvelope>(include_str!(
            "../../../../../packages/contracts/fixtures/execution-paper-workbench.orders-shadow.valid.json"
        ))
        .unwrap();
        let read_at = fixture.read_at;
        let mut fresh = fixture.page.rows[0].clone();
        fresh.as_of = read_at;
        fresh.source_read_at = read_at;
        fresh.projected_at = read_at;
        fresh.source_completeness = SourceCompleteness::EventSourced;
        let policy = FreshnessPolicy {
            policy_version: "paper.shadow-query.v1".to_owned(),
            warning_after_ms: 5_000,
            stale_after_ms: 30_000,
            maximum_future_skew_ms: 2_000,
        };
        let build = |rows| {
            let mut page = fixture.page.clone();
            page.rows = rows;
            build_shadow_envelope(
                &CanonicalId::parse("dep_74").unwrap(),
                ShadowPanel::Orders,
                projection_store_pg::ShadowScreenAuthority {
                    epoch_id: page.epoch_id,
                    screen_id: PAPER_WORKBENCH_SCREEN_ID.to_owned(),
                    manifest_digest: format!("sha256:{}", "a".repeat(64)),
                    capability_snapshot_id: "cap-n07".to_owned(),
                },
                page,
                read_at,
                &policy,
                ShadowFeedObservation::NonManager,
            )
            .unwrap()
        };
        let current = build(vec![fresh.clone()]);
        assert_eq!(current.freshness_state, FreshnessState::Ok);
        assert_eq!(current.panel_state, PanelState::Ok);

        let mut stale = fresh.clone();
        stale.as_of = read_at - chrono::TimeDelta::seconds(60);
        let mixed = build(vec![stale.clone(), fresh.clone()]);
        assert_eq!(mixed.freshness_state, FreshnessState::Stale);
        assert_eq!(mixed.panel_state, PanelState::Stale);
        assert_eq!(mixed.age_seconds, Some(60));
        let reversed = build(vec![fresh.clone(), stale.clone()]);
        assert_eq!(reversed.freshness_state, FreshnessState::Stale);
        assert_eq!(reversed.age_seconds, Some(60));

        let mut aging = fresh.clone();
        aging.as_of = read_at - chrono::TimeDelta::seconds(10);
        let aging_page = build(vec![fresh.clone(), aging]);
        assert_eq!(aging_page.freshness_state, FreshnessState::Aging);
        assert_eq!(aging_page.panel_state, PanelState::Partial);

        let mut future = fresh.clone();
        future.as_of = read_at + chrono::TimeDelta::seconds(10);
        let uncertain = build(vec![fresh.clone(), future]);
        assert_eq!(uncertain.freshness_state, FreshnessState::Unknown);
        assert_eq!(uncertain.panel_state, PanelState::Partial);
        assert!(uncertain
            .warnings
            .iter()
            .any(|warning| warning.code == "SOURCE_TIME_IN_FUTURE"));
        let mut future = fresh.clone();
        future.as_of = read_at + chrono::TimeDelta::seconds(10);
        let stale_and_future = build(vec![stale, future]);
        assert_eq!(stale_and_future.panel_state, PanelState::Stale);
        assert!(stale_and_future
            .warnings
            .iter()
            .any(|warning| warning.code == "SOURCE_TIME_IN_FUTURE"));

        let mut bounded = fresh.clone();
        bounded.source_completeness = SourceCompleteness::PollBounded;
        fresh.source_completeness = SourceCompleteness::Unknown;
        let mixed_authority = build(vec![bounded, fresh]);
        assert_eq!(
            mixed_authority.source_completeness,
            SourceCompleteness::Unknown
        );
        assert_eq!(mixed_authority.panel_state, PanelState::Partial);
    }

    #[test]
    #[allow(clippy::too_many_lines)] // one scenario with an observed and an unknown source, kept in a single test
    fn shadow_manager_feed_observations_do_not_invent_freshness() {
        let fixture = serde_json::from_str::<PaperWorkbenchShadowEnvelope>(include_str!(
            "../../../../../packages/contracts/fixtures/execution-paper-workbench.orders-shadow.valid.json"
        ))
        .unwrap();
        let read_at = fixture.read_at;
        let mut fresh = fixture.page.rows[0].clone();
        fresh.as_of = read_at;
        fresh.source_read_at = read_at;
        fresh.projected_at = read_at;
        fresh.source_completeness = SourceCompleteness::EventSourced;
        let policy = FreshnessPolicy {
            policy_version: "paper.shadow-query.v1".to_owned(),
            warning_after_ms: 5_000,
            stale_after_ms: 30_000,
            maximum_future_skew_ms: 2_000,
        };
        // A sealed feed observation can only make a row page less certain;
        // legacy/no observations remain UNKNOWN, and old/future clocks cannot
        // inherit a newer row's FRESH state.
        let mut page = fixture.page.clone();
        page.rows = vec![fresh.clone()];
        let observed = projection_store_pg::ManagerFeedObservation {
            as_of: read_at - chrono::TimeDelta::seconds(60),
            source_read_at: read_at - chrono::TimeDelta::seconds(60),
            poll_interval_ms: 1_000,
        };
        assert_eq!(
            shadow_page_freshness(&page, read_at, &policy, ShadowFeedObservation::Unknown)
                .unwrap()
                .state,
            FreshnessState::Unknown
        );
        assert_eq!(
            shadow_page_freshness(
                &page,
                read_at,
                &policy,
                ShadowFeedObservation::Observed("manager.order", &observed)
            )
            .unwrap()
            .state,
            FreshnessState::Stale
        );
        let future_observation = projection_store_pg::ManagerFeedObservation {
            as_of: read_at + chrono::TimeDelta::seconds(10),
            ..observed.clone()
        };
        assert_eq!(
            shadow_page_freshness(
                &page,
                read_at,
                &policy,
                ShadowFeedObservation::Observed("manager.order", &future_observation)
            )
            .unwrap()
            .state,
            FreshnessState::Unknown
        );
        page.rows.clear();
        let fresh_observation = projection_store_pg::ManagerFeedObservation {
            as_of: read_at,
            source_read_at: read_at,
            ..observed
        };
        assert_eq!(
            shadow_page_freshness(
                &page,
                read_at,
                &policy,
                ShadowFeedObservation::Observed("manager.order", &fresh_observation)
            )
            .unwrap()
            .state,
            FreshnessState::Unknown
        );
        page.rows = vec![fresh.clone()];
        let envelope = |page: ProjectionQueryPage, observation| {
            build_shadow_envelope(
                &CanonicalId::parse("dep_74").unwrap(),
                ShadowPanel::Orders,
                projection_store_pg::ShadowScreenAuthority {
                    epoch_id: page.epoch_id,
                    screen_id: PAPER_WORKBENCH_SCREEN_ID.to_owned(),
                    manifest_digest: format!("sha256:{}", "a".repeat(64)),
                    capability_snapshot_id: "cap-n07".to_owned(),
                },
                page,
                read_at,
                &policy,
                observation,
            )
            .unwrap()
        };
        // An observed feed means the source health is Healthy and the observation is
        // fresh, so no source-status warning is invented; the panel stays PARTIAL
        // because the source is poll-bounded, not event-complete.
        let observed = envelope(
            page.clone(),
            ShadowFeedObservation::Observed("manager.order", &fresh_observation),
        );
        assert_eq!(observed.panel_state, PanelState::Partial);
        assert!(!observed
            .warnings
            .iter()
            .any(|warning| warning.code == "SOURCE_FAILURE_STATUS_UNAVAILABLE"));
        // Only an unknown source health says that the last successful observation does
        // not establish current upstream health.
        let unknown = envelope(page, ShadowFeedObservation::Unknown);
        assert_eq!(unknown.panel_state, PanelState::Partial);
        assert!(unknown
            .warnings
            .iter()
            .any(|warning| warning.code == "SOURCE_FAILURE_STATUS_UNAVAILABLE"));
    }

    #[test]
    fn shadow_noop_poll_refreshes_only_matching_manager_feed() {
        let fixture = serde_json::from_str::<PaperWorkbenchShadowEnvelope>(include_str!(
            "../../../../../packages/contracts/fixtures/execution-paper-workbench.orders-shadow.valid.json"
        )).unwrap();
        let now = fixture.read_at;
        let policy = FreshnessPolicy {
            policy_version: "test".to_owned(),
            warning_after_ms: 5_000,
            stale_after_ms: 30_000,
            maximum_future_skew_ms: 2_000,
        };
        let mut page = fixture.page.clone();
        page.rows.truncate(1);
        let row = &mut page.rows[0];
        row.entity_id = "manager.order:sha256:test".to_owned();
        row.payload["source_feed"] = serde_json::json!("manager.order");
        row.source_authority = SourceAuthority::Execution;
        row.source_completeness = SourceCompleteness::PollBounded;
        row.adapter_version = manager_projection::MANAGER_PROJECTION_ADAPTER_VERSION.to_owned();
        row.as_of = now - chrono::TimeDelta::seconds(60);
        row.source_read_at = row.as_of;
        row.projected_at = row.as_of;
        let fresh = projection_store_pg::ManagerFeedObservation {
            as_of: now,
            source_read_at: now,
            poll_interval_ms: 1_000,
        };
        let evaluate = |page: &ProjectionQueryPage, observation| {
            shadow_page_freshness(page, now, &policy, observation)
                .unwrap()
                .state
        };
        assert_eq!(
            evaluate(
                &page,
                ShadowFeedObservation::Observed("manager.order", &fresh)
            ),
            FreshnessState::Ok
        );
        assert_eq!(
            evaluate(&page, ShadowFeedObservation::Unknown),
            FreshnessState::Stale
        );
        let old = projection_store_pg::ManagerFeedObservation {
            as_of: now - chrono::TimeDelta::seconds(60),
            source_read_at: now - chrono::TimeDelta::seconds(60),
            ..fresh.clone()
        };
        assert_eq!(
            evaluate(
                &page,
                ShadowFeedObservation::Observed("manager.order", &old)
            ),
            FreshnessState::Stale
        );
        // Even a fresh row cannot borrow the observation of a different feed.
        page.rows[0].as_of = now;
        page.rows[0].source_read_at = now;
        page.rows[0].projected_at = now;
        page.rows[0].payload["source_feed"] = serde_json::json!("manager.position");
        assert_eq!(
            evaluate(
                &page,
                ShadowFeedObservation::Observed("manager.order", &fresh)
            ),
            FreshnessState::Unknown
        );
        page.rows[0].payload["source_feed"] = serde_json::json!("manager.order");
        page.rows[0].entity_id = "manager.position:sha256:test".to_owned();
        assert_eq!(
            evaluate(
                &page,
                ShadowFeedObservation::Observed("manager.order", &fresh)
            ),
            FreshnessState::Unknown
        );
        page.rows[0].entity_id = "manager.order:sha256:test".to_owned();
        page.rows[0].source_authority = SourceAuthority::Broker;
        assert_eq!(
            evaluate(
                &page,
                ShadowFeedObservation::Observed("manager.order", &fresh)
            ),
            FreshnessState::Unknown
        );
    }

    #[test]
    fn shadow_feed_selects_panel_specific_observation() {
        let now = Utc::now();
        let order = projection_store_pg::ManagerFeedObservation {
            as_of: now - chrono::TimeDelta::seconds(60),
            source_read_at: now - chrono::TimeDelta::seconds(60),
            poll_interval_ms: 1_000,
        };
        let position = projection_store_pg::ManagerFeedObservation {
            as_of: now,
            source_read_at: now,
            ..order.clone()
        };
        let feed_map = BTreeMap::from([
            ("manager.order".to_owned(), order.clone()),
            ("manager.position".to_owned(), position.clone()),
        ]);
        assert!(
            matches!(shadow_feed_observation(Some(&feed_map), true, ShadowPanel::Orders),
            ShadowFeedObservation::Observed("manager.order", value) if value == &order)
        );
        assert!(
            matches!(shadow_feed_observation(Some(&feed_map), true, ShadowPanel::Positions),
            ShadowFeedObservation::Observed("manager.position", value) if value == &position)
        );
        assert!(matches!(
            shadow_feed_observation(None, true, ShadowPanel::Orders),
            ShadowFeedObservation::Unknown
        ));
        assert!(matches!(
            shadow_feed_observation(None, false, ShadowPanel::Orders),
            ShadowFeedObservation::NonManager
        ));
    }

    #[test]
    fn shadow_manager_health_overrides_fresh_cached_rows() {
        use projection_store_pg::ManagerSourceHealth;
        let fixture = serde_json::from_str::<PaperWorkbenchShadowEnvelope>(include_str!(
            "../../../../../packages/contracts/fixtures/execution-paper-workbench.orders-shadow.valid.json"
        )).unwrap();
        let read_at = fixture.read_at;
        let mut page = fixture.page.clone();
        let row = &mut page.rows[0];
        row.as_of = read_at;
        row.source_read_at = read_at;
        row.projected_at = read_at;
        let policy = FreshnessPolicy {
            policy_version: "paper.shadow-query.v1".to_owned(),
            warning_after_ms: 5_000,
            stale_after_ms: 30_000,
            maximum_future_skew_ms: 2_000,
        };
        let observations = BTreeMap::from([(
            "manager.order".to_owned(),
            projection_store_pg::ManagerFeedObservation {
                as_of: read_at,
                source_read_at: read_at,
                poll_interval_ms: 1_000,
            },
        )]);
        let build = |health| {
            build_shadow_envelope(
                &CanonicalId::parse("dep_74").unwrap(),
                ShadowPanel::Orders,
                projection_store_pg::ShadowScreenAuthority {
                    epoch_id: page.epoch_id,
                    screen_id: PAPER_WORKBENCH_SCREEN_ID.to_owned(),
                    manifest_digest: format!("sha256:{}", "a".repeat(64)),
                    capability_snapshot_id: "cap-n07".to_owned(),
                },
                page.clone(),
                read_at,
                &policy,
                shadow_feed_with_health(Some(&observations), health, ShadowPanel::Orders),
            )
            .unwrap()
        };
        let failed = build(Some(ManagerSourceHealth::Degraded));
        assert_eq!(failed.freshness_state, FreshnessState::Stale);
        assert_eq!(failed.panel_state, PanelState::Stale);
        assert!(failed
            .warnings
            .iter()
            .any(|warning| warning.code == "SOURCE_ATTEMPT_FAILED"));
        let unknown = build(Some(ManagerSourceHealth::Unknown));
        assert_eq!(unknown.freshness_state, FreshnessState::Unknown);
        assert_eq!(unknown.panel_state, PanelState::Partial);
        assert!(matches!(
            shadow_feed_with_health(
                Some(&observations),
                Some(ManagerSourceHealth::Healthy),
                ShadowPanel::Orders
            ),
            ShadowFeedObservation::Observed("manager.order", _)
        ));
        assert!(matches!(
            shadow_feed_with_health(Some(&observations), None, ShadowPanel::Orders),
            ShadowFeedObservation::NonManager
        ));
    }

    #[test]
    fn malformed_tls_material_fails_closed() {
        assert!(matches!(
            mtls_server_config(b"not-a-cert", b"not-a-key", b"not-a-ca"),
            Err(ServiceError::InvalidTlsMaterial)
        ));
    }

    #[test]
    fn readiness_requires_both_verified_contract_and_live_source_health() {
        let snapshot = |health: &str| -> CapabilitySnapshot {
            serde_json::from_value(serde_json::json!({
                "identity": {
                    "adapter_id": "ts-adapter-v1",
                    "source_gateway_digest": "sha256:test",
                    "source_api_version": "v1",
                    "source_contract_revision": "v1",
                    "source_schema_version": "v1",
                    "capability_snapshot_id": "cap_test",
                    "contract_checked_at": "2026-08-21T00:00:00Z"
                },
                "capabilities": {
                    "contracts": {
                        "state": "SUPPORTED",
                        "reason": "verified",
                        "checked_at": "2026-08-21T00:00:00Z"
                    },
                    "health": {
                        "state": health,
                        "reason": "probe",
                        "checked_at": "2026-08-21T00:00:00Z"
                    }
                },
                "observed_venue_products": [],
                "warnings": []
            }))
            .unwrap()
        };
        assert!(snapshot_ready(&snapshot("READ_ONLY")));
        assert!(!snapshot_ready(&snapshot("DISABLED")));
        assert!(!snapshot_ready(&snapshot("INCOMPATIBLE")));
        assert!(service_ready(RequiredDependencyReadiness {
            source: DependencyReadiness::from_bool(true),
            projection_store: DependencyReadiness::from_bool(true),
            projection_ingestion: DependencyReadiness::from_bool(true),
            realtime: DependencyReadiness::from_bool(true),
        }));
        assert!(!service_ready(RequiredDependencyReadiness {
            source: DependencyReadiness::from_bool(false),
            projection_store: DependencyReadiness::from_bool(true),
            projection_ingestion: DependencyReadiness::from_bool(true),
            realtime: DependencyReadiness::from_bool(true),
        }));
        assert!(!service_ready(RequiredDependencyReadiness {
            source: DependencyReadiness::from_bool(true),
            projection_store: DependencyReadiness::from_bool(false),
            projection_ingestion: DependencyReadiness::from_bool(true),
            realtime: DependencyReadiness::from_bool(true),
        }));
        assert!(!service_ready(RequiredDependencyReadiness {
            source: DependencyReadiness::from_bool(true),
            projection_store: DependencyReadiness::from_bool(true),
            projection_ingestion: DependencyReadiness::from_bool(false),
            realtime: DependencyReadiness::from_bool(true),
        }));
        assert!(!service_ready(RequiredDependencyReadiness {
            source: DependencyReadiness::from_bool(true),
            projection_store: DependencyReadiness::from_bool(true),
            projection_ingestion: DependencyReadiness::from_bool(true),
            realtime: DependencyReadiness::from_bool(false),
        }));
    }

    #[test]
    fn realtime_lineage_selects_its_own_replay_journal() {
        let legacy = RealtimeAuthorityLineage::Legacy {
            capability_snapshot_id: "cap_legacy".to_owned(),
            activation_manifest_digest: "sha256:legacy".to_owned(),
        };
        let manager = RealtimeAuthorityLineage::Manager {
            profile_id: "PAPER_BINANCE_USDM".to_owned(),
            fact_count: 0,
            source_read_at: Utc::now(),
            projection_state_digest: "sha256:manager".to_owned(),
            activation_manifest_digest: "sha256:activation".to_owned(),
        };

        assert_eq!(legacy.mode(), RealtimeAuthorityMode::LegacyShadow);
        assert_eq!(manager.mode(), RealtimeAuthorityMode::ManagerProjection);
    }

    #[test]
    fn catalogue_memo_serves_only_inside_its_ttl_and_never_when_disabled() {
        let memo = ProfileTtlMemo::new(Duration::from_millis(60));
        assert_eq!(memo.get("PROFILE_A"), None);
        memo.put("PROFILE_A", &"catalogue-a".to_owned());
        assert_eq!(memo.get("PROFILE_A").as_deref(), Some("catalogue-a"));
        assert_eq!(memo.get("PROFILE_B"), None);
        std::thread::sleep(Duration::from_millis(120));
        assert_eq!(memo.get("PROFILE_A"), None);

        let disabled = ProfileTtlMemo::new(Duration::ZERO);
        disabled.put("PROFILE_A", &"catalogue-a".to_owned());
        assert_eq!(disabled.get("PROFILE_A"), None);
    }

    #[test]
    fn catalogue_memo_invalidation_drops_only_the_named_profile() {
        let memo = ProfileTtlMemo::new(Duration::from_secs(30));
        memo.put("PROFILE_A", &"a".to_owned());
        memo.put("PROFILE_B", &"b".to_owned());
        memo.invalidate("PROFILE_A");
        assert_eq!(memo.get("PROFILE_A"), None);
        assert_eq!(memo.get("PROFILE_B").as_deref(), Some("b"));
        memo.put("PROFILE_A", &"a2".to_owned());
        assert_eq!(memo.get("PROFILE_A").as_deref(), Some("a2"));
    }

    #[tokio::test]
    async fn source_database_mismatch_is_a_typed_bad_gateway_with_a_reason_and_only_names() {
        use manager_compat_authority::SourceIdentityMismatchReason;

        let error = ManagerAuthorityError::SourceDbIdentityMismatch {
            reason: SourceIdentityMismatchReason::DatabaseName,
            pinned_database_name: "trading_system".to_owned(),
            observed_database_name: Some("live_data_executor".to_owned()),
        };
        let response = manager_authority_error_response(&error);
        assert_eq!(response.status(), StatusCode::BAD_GATEWAY);
        let bytes = to_bytes(response.into_body(), 4096).await.unwrap();
        let body: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(body["error"]["code"], SOURCE_DB_IDENTITY_MISMATCH_CODE);
        assert_eq!(body["error"]["reason"], "DATABASE_NAME");
        assert_eq!(body["error"]["pinned_database_name"], "trading_system");
        assert_eq!(
            body["error"]["observed_database_name"],
            "live_data_executor"
        );
        assert_eq!(body["error"].as_object().unwrap().len(), 5);

        let drift = manager_authority_error_response(&ManagerAuthorityError::CatalogueDrift);
        assert_eq!(drift.status(), StatusCode::BAD_GATEWAY);
    }

    #[tokio::test]
    async fn every_identity_mismatch_reason_is_a_typed_bad_gateway_with_its_own_code() {
        use manager_compat_authority::SourceIdentityMismatchReason as Reason;

        for (reason, code) in [
            (Reason::IdentityAbsent, "IDENTITY_ABSENT"),
            (Reason::DatabaseName, "DATABASE_NAME"),
            (Reason::DatabaseOid, "DATABASE_OID"),
            (Reason::LedgerNotReadable, "LEDGER_NOT_READABLE"),
            (Reason::LedgerBelowMinimum, "LEDGER_BELOW_MINIMUM"),
        ] {
            let error = ManagerAuthorityError::SourceDbIdentityMismatch {
                reason,
                pinned_database_name: "trading_system".to_owned(),
                observed_database_name: None,
            };
            let response = manager_authority_error_response(&error);
            assert_eq!(response.status(), StatusCode::BAD_GATEWAY, "{code}");
            let bytes = to_bytes(response.into_body(), 4096).await.unwrap();
            let body: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(
                body["error"]["code"],
                "MANAGER_V2_SOURCE_DB_IDENTITY_MISMATCH"
            );
            assert_eq!(body["error"]["reason"], code);
            assert!(
                !body.to_string().contains("5a35755d"),
                "no OID hash in the problem body"
            );
        }
    }

    #[test]
    fn the_paper_pin_is_loaded_at_start_only_for_paper_and_its_profile_with_exact_bytes() {
        const PIN: &[u8] =
            include_bytes!("../../../../../scripts/epg10-08/guard-pin/pin.paper.json");
        const PROFILE: &str = "PAPER_BINANCE_USDM";
        use sha2::Digest as _;
        let path = env::temp_dir().join(format!("edge-pin-test-{}", Uuid::now_v7()));
        fs::write(&path, PIN).unwrap();
        let file = path.to_str().unwrap();
        let digest = format!("sha256:{:x}", sha2::Sha256::digest(PIN));
        let load =
            |environment: &str, profile: Option<&str>, file: Option<&str>, digest: Option<&str>| {
                manager_source_identity_pinned(
                    ManagerCompatibilityAuthority::canonical().unwrap(),
                    environment,
                    profile,
                    file,
                    digest,
                )
            };
        assert!(
            load("paper", Some(PROFILE), None, None).is_ok(),
            "no pin: unchanged behaviour"
        );
        assert!(load("paper", Some(PROFILE), Some(file), Some(&digest)).is_ok());
        // exactly one of the two variables, another environment or profile, a wrong digest or a missing file all stop the Edge at start
        for refusal in [
            load("paper", Some(PROFILE), Some(file), None),
            load("paper", Some(PROFILE), None, Some(&digest)),
            load("sandbox", Some(PROFILE), Some(file), Some(&digest)),
            load("live", Some("LIVE_BINANCE_USDM"), Some(file), Some(&digest)),
            load("paper", Some("PAPER_OKX"), Some(file), Some(&digest)),
            load("paper", None, Some(file), Some(&digest)),
            load(
                "paper",
                Some(PROFILE),
                Some(file),
                Some(&format!("sha256:{}", "0".repeat(64))),
            ),
            load(
                "paper",
                Some(PROFILE),
                Some("/missing/pin.json"),
                Some(&digest),
            ),
        ] {
            assert!(refusal.is_err());
        }
        fs::remove_file(&path).unwrap();
    }

    #[test]
    fn the_sandbox_pin_is_loaded_at_start_only_for_sandbox_and_its_profile_with_exact_bytes() {
        const PIN: &[u8] =
            include_bytes!("../../../../../scripts/epg10-08/sandbox-switch/pin.sandbox.json");
        const PROFILE: &str = "SANDBOX_BINANCE_USDM";
        use sha2::Digest as _;
        let path = env::temp_dir().join(format!("edge-sandbox-pin-test-{}", Uuid::now_v7()));
        fs::write(&path, PIN).unwrap();
        let file = path.to_str().unwrap();
        let digest = format!("sha256:{:x}", sha2::Sha256::digest(PIN));
        let load =
            |environment: &str, profile: Option<&str>, file: Option<&str>, digest: Option<&str>| {
                manager_source_identity_pinned(
                    ManagerCompatibilityAuthority::canonical().unwrap(),
                    environment,
                    profile,
                    file,
                    digest,
                )
            };
        assert!(
            load("sandbox", Some(PROFILE), None, None).is_ok(),
            "no pin: unchanged behaviour"
        );
        assert!(load("sandbox", Some(PROFILE), Some(file), Some(&digest)).is_ok());
        for refusal in [
            load("sandbox", Some(PROFILE), Some(file), None),
            load("sandbox", Some(PROFILE), None, Some(&digest)),
            load("paper", Some(PROFILE), Some(file), Some(&digest)),
            load("live", Some("LIVE_BINANCE_USDM"), Some(file), Some(&digest)),
            load("sandbox", Some("SANDBOX_OKX"), Some(file), Some(&digest)),
            load("sandbox", None, Some(file), Some(&digest)),
            load(
                "sandbox",
                Some(PROFILE),
                Some(file),
                Some(&format!("sha256:{}", "0".repeat(64))),
            ),
            load(
                "sandbox",
                Some(PROFILE),
                Some("/missing/pin.json"),
                Some(&digest),
            ),
        ] {
            assert!(refusal.is_err());
        }
        fs::remove_file(&path).unwrap();
    }

    #[test]
    fn mtls_is_mandatory_and_rejects_a_client_from_another_ca() {
        let trusted = certificate_fixture("sgp-control-api");
        let untrusted = certificate_fixture("untrusted-client");
        let verifier = mtls_client_verifier(trusted.ca_pem.as_bytes()).unwrap();
        assert!(verifier.client_auth_mandatory());
        assert!(verifier
            .verify_client_cert(
                &CertificateDer::from(trusted.client_der),
                &[],
                UnixTime::now(),
            )
            .is_ok());
        assert!(verifier
            .verify_client_cert(
                &CertificateDer::from(untrusted.client_der),
                &[],
                UnixTime::now(),
            )
            .is_err());
    }
    #[test]
    fn unsealed_manager_cycle_maps_to_temporary_unavailability() {
        let error = StoreError::ManagerProjectionCycleIncomplete;
        assert_eq!(
            n25_store_error(&error).status(),
            StatusCode::SERVICE_UNAVAILABLE
        );
        assert_eq!(
            shadow_store_error(&error).status(),
            StatusCode::SERVICE_UNAVAILABLE
        );
        assert_eq!(
            analytics_store_error(&error).status(),
            StatusCode::SERVICE_UNAVAILABLE
        );
    }

    #[tokio::test]
    async fn unproven_analytics_attribution_is_a_typed_503() {
        let response = n25_store_error(&StoreError::AnalyticsAttributionUnproven);
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        let bytes = to_bytes(response.into_body(), 4_096).await.unwrap();
        let body: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(body["error"]["code"], "N25_ATTRIBUTION_UNPROVEN");
    }
}
