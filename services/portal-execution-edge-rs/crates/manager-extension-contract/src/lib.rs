#![forbid(unsafe_code)]

//! Fixed, non-catalogue Manager extension contracts.
//!
//! The normal Manager-v2 catalogue deliberately remains relation-only.  This
//! crate models the four separately owner-published routes used by EDS-11R4
//! and EDS-11R5.  There is no generic URL, relation, cursor, source selector,
//! database authority or browser-facing credential surface here.

use chrono::{DateTime, Utc};
use serde_json::{Map, Value};
use thiserror::Error;

pub const MARKET_CONTEXT_CONTRACT_REVISION: &str =
    "trading-system.portal-execution.market-context.v1";
/// Portal-owned source adapter revision for the already-running private Data
/// Layer.  This is deliberately separate from the Manager read contract: the
/// Data Layer does not pretend to be the Manager facade, while the Edge still
/// publishes the one frozen Manager-facing market envelope to Portal.
pub const MARKET_CONTEXT_DATA_LAYER_ADAPTER_REVISION: &str =
    "portal.execution.market-context-data-layer.v1";
pub const EVENT_LEDGER_CONTRACT_REVISION: &str = "trading-system.portal-execution.event-ledger.v1";
pub const MARKET_CONTEXT_LATEST_MAXIMUM_RESPONSE_BYTES: usize = 1_048_576;
pub const MARKET_CONTEXT_CANDLES_MAXIMUM_RESPONSE_BYTES: usize = 8_388_608;
pub const EVENT_LEDGER_MAXIMUM_RESPONSE_BYTES: usize = 8_388_608;
pub const EVENT_LEDGER_MAXIMUM_PAGE_ROWS: u16 = 1_000;
/// Contract revision of the fixed Manager publication operation.  The TS
/// facade states it in the `x-manager-contract` response header and in the
/// envelope; Core's decoder pins the same value.
pub const MANAGER_PUBLICATION_CONTRACT_REVISION: &str =
    "trading-system.portal-execution.manager-publication.v1";
/// Wire cap of one publication response (the envelope included).  Core accepts
/// 786,432 B to 1 MiB; the document itself is capped lower, see below.
pub const MANAGER_PUBLICATION_MAXIMUM_RESPONSE_BYTES: usize = 1_048_576;
/// Hard cap of the compact `data` object (the TS page: `{document, page}`),
/// the TS producer's v1 single-page bound (768 KiB).
pub const MANAGER_PUBLICATION_MAXIMUM_DATA_BYTES: usize = 786_432;
const PUBLICATION_ENVELOPE_SCHEMA: &str =
    "trading-system.portal-execution.manager-publication-envelope.v1";
const PUBLICATION_DOCUMENT_SCHEMA: &str = "trading-system.manager-publication.v1";

const MARKET_SCHEMA_VERSION: &str = "trading-system.portal-execution.market-context-envelope.v1";
const EVENT_SCHEMA_VERSION: &str = "trading-system.portal-execution.event-ledger-envelope.v1";
const MAXIMUM_TOKEN_BYTES: usize = 4_096;
const MAXIMUM_IDENTIFIER_BYTES: usize = 191;
/// The running Data Layer bounds a single provider kline response at 1,500
/// bars.  Portal's public contract may request up to 2,000 visual points; the
/// sealed adapter asks the source for at most this many and marks the result
/// `POLL_BOUNDED`/`UNKNOWN` rather than inventing missing candles.
const DATA_LAYER_MAXIMUM_RAW_CANDLES: u16 = 1_500;

/// One sealed fixed route, including only product-bounded query parameters.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ManagerExtensionRequest {
    MarketLatest {
        venue: String,
        instrument: String,
    },
    MarketCandles {
        venue: String,
        instrument: String,
        interval: String,
        from_ms: i64,
        to_ms: i64,
        point_limit: u16,
    },
    EventAnchor {
        resync: bool,
    },
    EventTail {
        lease_token: String,
        cursor: String,
        page_rows: u16,
    },
    /// The fixed Manager publication read: no argument, one page (v1).
    Publication,
}

impl ManagerExtensionRequest {
    /// Builds the fixed, argument-free Manager publication operation.
    #[must_use]
    pub const fn publication() -> Self {
        Self::Publication
    }

    /// Builds the fixed latest-observation operation.
    ///
    /// # Errors
    ///
    /// Returns [`ExtensionContractError::InvalidMarketQuery`] when either
    /// identifier is not a bounded, safe market token.
    pub fn market_latest(
        venue: impl Into<String>,
        instrument: impl Into<String>,
    ) -> Result<Self, ExtensionContractError> {
        let venue = venue.into();
        let instrument = instrument.into();
        validate_market_token(&venue)?;
        validate_market_token(&instrument)?;
        Ok(Self::MarketLatest { venue, instrument })
    }

    /// Builds the fixed bounded OHLCV operation.
    ///
    /// # Errors
    ///
    /// Returns [`ExtensionContractError::InvalidMarketQuery`] when an
    /// identifier, interval, time range, or page bound is outside the frozen
    /// Market Context contract.
    #[allow(clippy::too_many_arguments)]
    pub fn market_candles(
        venue: impl Into<String>,
        instrument: impl Into<String>,
        interval: impl Into<String>,
        from_ms: i64,
        to_ms: i64,
        point_limit: u16,
    ) -> Result<Self, ExtensionContractError> {
        let venue = venue.into();
        let instrument = instrument.into();
        let interval = interval.into();
        validate_market_token(&venue)?;
        validate_market_token(&instrument)?;
        validate_interval(&interval)?;
        if from_ms < 0
            || to_ms <= from_ms
            || to_ms - from_ms > 366_i64 * 24 * 60 * 60 * 1_000
            || point_limit == 0
            || point_limit > 2_000
        {
            return Err(ExtensionContractError::InvalidMarketQuery);
        }
        Ok(Self::MarketCandles {
            venue,
            instrument,
            interval,
            from_ms,
            to_ms,
            point_limit,
        })
    }

    /// Builds the no-backfill event-log anchor request.
    #[must_use]
    pub const fn event_anchor(resync: bool) -> Self {
        Self::EventAnchor { resync }
    }

    /// Builds one opaque, lease-bound event tail request.
    ///
    /// # Errors
    ///
    /// Returns [`ExtensionContractError::InvalidEventTailQuery`] when the
    /// opaque lease/cursor or bounded page size is invalid.
    pub fn event_tail(
        lease_token: impl Into<String>,
        cursor: impl Into<String>,
        page_rows: u16,
    ) -> Result<Self, ExtensionContractError> {
        let lease_token = lease_token.into();
        let cursor = cursor.into();
        validate_opaque_token(&lease_token)?;
        validate_opaque_token(&cursor)?;
        if page_rows == 0 || page_rows > EVENT_LEDGER_MAXIMUM_PAGE_ROWS {
            return Err(ExtensionContractError::InvalidEventTailQuery);
        }
        Ok(Self::EventTail {
            lease_token,
            cursor,
            page_rows,
        })
    }

    #[must_use]
    pub fn blueprint(&self) -> ExtensionRequestBlueprint {
        match self {
            Self::MarketLatest { venue, instrument } => ExtensionRequestBlueprint {
                path: "/portal/execution/v2/manager/market/latest",
                query: vec![("venue", venue.clone()), ("instrument", instrument.clone())],
            },
            Self::MarketCandles {
                venue,
                instrument,
                interval,
                from_ms,
                to_ms,
                point_limit,
            } => ExtensionRequestBlueprint {
                path: "/portal/execution/v2/manager/market/candles",
                query: vec![
                    ("venue", venue.clone()),
                    ("instrument", instrument.clone()),
                    ("interval", interval.clone()),
                    ("from_ms", from_ms.to_string()),
                    ("to_ms", to_ms.to_string()),
                    ("point_limit", point_limit.to_string()),
                ],
            },
            Self::EventAnchor { resync } => ExtensionRequestBlueprint {
                path: "/portal/execution/v2/manager/events/anchor",
                query: vec![("resync", resync.to_string())],
            },
            Self::EventTail {
                lease_token,
                cursor,
                page_rows,
            } => ExtensionRequestBlueprint {
                path: "/portal/execution/v2/manager/events/tail",
                query: vec![
                    ("lease_token", lease_token.clone()),
                    ("cursor", cursor.clone()),
                    ("page_rows", page_rows.to_string()),
                ],
            },
            Self::Publication => ExtensionRequestBlueprint {
                path: "/portal/execution/v2/manager/publication",
                query: Vec::new(),
            },
        }
    }

    /// Fixed source-adapter request.  Only Market Context uses this path; it
    /// never changes the browser-facing product bound.  The provider's lower
    /// page ceiling is explicit in the resulting envelope's completeness and
    /// coverage rather than hidden by an invalid upstream request.
    #[must_use]
    pub fn data_layer_blueprint(&self) -> ExtensionRequestBlueprint {
        match self {
            Self::MarketCandles {
                venue,
                instrument,
                interval,
                from_ms,
                to_ms,
                point_limit,
            } => ExtensionRequestBlueprint {
                path: "/portal/execution/v2/manager/market/candles",
                query: vec![
                    ("venue", venue.clone()),
                    ("instrument", instrument.clone()),
                    ("interval", interval.clone()),
                    ("from_ms", from_ms.to_string()),
                    ("to_ms", to_ms.to_string()),
                    (
                        "point_limit",
                        (*point_limit)
                            .min(DATA_LAYER_MAXIMUM_RAW_CANDLES)
                            .to_string(),
                    ),
                ],
            },
            Self::MarketLatest { .. }
            | Self::EventAnchor { .. }
            | Self::EventTail { .. }
            | Self::Publication => self.blueprint(),
        }
    }

    #[must_use]
    pub const fn expected_contract_revision(&self) -> &'static str {
        match self {
            Self::MarketLatest { .. } | Self::MarketCandles { .. } => {
                MARKET_CONTEXT_CONTRACT_REVISION
            }
            Self::EventAnchor { .. } | Self::EventTail { .. } => EVENT_LEDGER_CONTRACT_REVISION,
            Self::Publication => MANAGER_PUBLICATION_CONTRACT_REVISION,
        }
    }

    #[must_use]
    pub const fn maximum_response_bytes(&self) -> usize {
        match self {
            Self::MarketLatest { .. } => MARKET_CONTEXT_LATEST_MAXIMUM_RESPONSE_BYTES,
            Self::MarketCandles { .. } => MARKET_CONTEXT_CANDLES_MAXIMUM_RESPONSE_BYTES,
            Self::EventAnchor { .. } | Self::EventTail { .. } => {
                EVENT_LEDGER_MAXIMUM_RESPONSE_BYTES
            }
            Self::Publication => MANAGER_PUBLICATION_MAXIMUM_RESPONSE_BYTES,
        }
    }
}

/// A generated query blueprint.  It is constructed only by a sealed request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExtensionRequestBlueprint {
    path: &'static str,
    query: Vec<(&'static str, String)>,
}

impl ExtensionRequestBlueprint {
    #[must_use]
    pub const fn path(&self) -> &'static str {
        self.path
    }

    #[must_use]
    pub fn query(&self) -> &[(&'static str, String)] {
        &self.query
    }
}

/// A decoded success result.  Market wire bodies can be relayed only to the
/// server-side Portal BFF; event result fields stay inside the Edge worker.
#[derive(Debug, Clone)]
pub enum ManagerExtensionRead {
    Market(MarketContextEnvelope),
    EventAnchor(EventAnchor),
    EventTail(EventTail),
    Publication(PublicationEnvelope),
    Unavailable(ManagerExtensionUnavailable),
}

/// A validated publication envelope.  The TS document under `data` is carried
/// as the parsed value; the Edge neither recomputes nor rewrites it.
#[derive(Debug, Clone)]
pub struct PublicationEnvelope {
    wire: Value,
}

impl PublicationEnvelope {
    #[must_use]
    pub fn wire(&self) -> &Value {
        &self.wire
    }

    #[must_use]
    pub fn into_wire(self) -> Value {
        self.wire
    }
}

#[derive(Debug, Clone)]
pub struct MarketContextEnvelope {
    wire: Value,
}

impl MarketContextEnvelope {
    #[must_use]
    pub fn wire(&self) -> &Value {
        &self.wire
    }

    #[must_use]
    pub fn into_wire(self) -> Value {
        self.wire
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EventAnchor {
    pub source_epoch: String,
    pub lease_epoch: String,
    pub lease_token: String,
    pub cursor: String,
    pub snapshot_as_of_ms: i64,
    pub high_watermark: u64,
    pub retention_floor: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EventTail {
    pub source_epoch: String,
    pub lease_epoch: String,
    pub next_cursor: String,
    pub retention_floor: u64,
    pub as_of_ms: i64,
    pub events: Vec<LedgerEvent>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LedgerEvent {
    pub source_sequence: u64,
    pub event_id: String,
    pub entity: String,
    pub entity_id: String,
    pub operation: LedgerOperation,
    pub entity_version: String,
    pub observed_at_ms: i64,
    pub occurred_at_ms: i64,
    pub supersedes_event_id: Option<String>,
    pub record: Value,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LedgerOperation {
    Upsert,
    Delete,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct ManagerExtensionUnavailable {
    pub profile_id: String,
    pub reason_code: String,
}

/// Decodes an exact 200 body for the given deployment profile and fixed
/// request.  It rejects unbounded/unknown envelopes before any data reaches a
/// Portal consumer.
///
/// # Errors
///
/// Returns [`ExtensionContractError`] when the envelope is malformed, does not
/// bind to the supplied request/profile, or violates the frozen page bounds.
pub fn decode_extension_success_for_profile(
    request: &ManagerExtensionRequest,
    body: &[u8],
    expected_profile_id: &str,
) -> Result<ManagerExtensionRead, ExtensionContractError> {
    validate_profile_id(expected_profile_id)?;
    let value: Value = execution_contracts::strict_json::from_slice(body)
        .map_err(|_| ExtensionContractError::InvalidJson)?;
    let object = object(&value)?;
    let contract_revision = text(object, "contract_revision", 160)?;
    if contract_revision != request.expected_contract_revision()
        || text(object, "authority", 64)? != "EXECUTION_CELL"
        || text(object, "profile_id", 128)? != expected_profile_id
        || text(object, "availability", 32)? != "AVAILABLE"
    {
        return Err(ExtensionContractError::EnvelopeIdentityMismatch);
    }
    let expected_schema = match request {
        ManagerExtensionRequest::MarketLatest { .. }
        | ManagerExtensionRequest::MarketCandles { .. } => MARKET_SCHEMA_VERSION,
        ManagerExtensionRequest::EventAnchor { .. } | ManagerExtensionRequest::EventTail { .. } => {
            EVENT_SCHEMA_VERSION
        }
        ManagerExtensionRequest::Publication => PUBLICATION_ENVELOPE_SCHEMA,
    };
    if text(object, "schema_version", 160)? != expected_schema
        || !matches!(
            text(object, "freshness", 32)?.as_str(),
            "FRESH" | "AGING" | "DEGRADED" | "STALE"
        )
        || !matches!(
            text(object, "completeness", 32)?.as_str(),
            "COMPLETE" | "PARTIAL" | "POLL_BOUNDED"
        )
        || utc_ms(object.get("as_of_ms"))?.is_negative()
    {
        return Err(ExtensionContractError::EnvelopeIdentityMismatch);
    }
    let data = object_value(object, "data")?;
    match request {
        ManagerExtensionRequest::MarketLatest { .. }
        | ManagerExtensionRequest::MarketCandles { .. } => {
            validate_market_data(request, data)?;
            Ok(ManagerExtensionRead::Market(MarketContextEnvelope {
                wire: value,
            }))
        }
        ManagerExtensionRequest::EventAnchor { .. } => Ok(ManagerExtensionRead::EventAnchor(
            decode_event_anchor(data)?,
        )),
        ManagerExtensionRequest::EventTail { .. } => {
            Ok(ManagerExtensionRead::EventTail(decode_event_tail(data)?))
        }
        ManagerExtensionRequest::Publication => {
            validate_publication(object, data, expected_profile_id)?;
            Ok(ManagerExtensionRead::Publication(PublicationEnvelope {
                wire: value,
            }))
        }
    }
}

const PUBLICATION_ENVELOPE_KEYS: [&str; 10] = [
    "contract_revision",
    "authority",
    "profile_id",
    "availability",
    "catalogue_sha256",
    "schema_version",
    "freshness",
    "completeness",
    "as_of_ms",
    "data",
];

fn is_sha256_prefixed(value: &str) -> bool {
    value.strip_prefix("sha256:").is_some_and(|hex| {
        hex.len() == 64
            && hex
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    })
}

/// Validates the publication envelope and the shell of the TS document.  It
/// pins identity, single-page shape, digest equality and the byte cap; it does
/// not recompute census, facts or digests (Core's adapter does).
fn validate_publication(
    envelope: &Map<String, Value>,
    data: &Value,
    expected_profile_id: &str,
) -> Result<(), ExtensionContractError> {
    let invalid = ExtensionContractError::InvalidPublication;
    if envelope.len() != PUBLICATION_ENVELOPE_KEYS.len()
        || PUBLICATION_ENVELOPE_KEYS
            .iter()
            .any(|key| !envelope.contains_key(*key))
    {
        return Err(invalid);
    }
    let catalogue = text(envelope, "catalogue_sha256", 71)?;
    if !is_sha256_prefixed(&catalogue) {
        return Err(invalid);
    }
    let data = object(data)?;
    if data.len() != 2 {
        return Err(invalid);
    }
    let document = object(object_value(data, "document")?)?;
    let page = object(object_value(data, "page")?)?;
    // Compact size of `data` is the producer's page body bound.
    let compact = serde_json::to_vec(&Value::Object(data.clone()))
        .map_err(|_| ExtensionContractError::InvalidJson)?;
    if compact.len() > MANAGER_PUBLICATION_MAXIMUM_DATA_BYTES {
        return Err(ExtensionContractError::PublicationTooLarge);
    }
    let seals = object(object_value(document, "seals")?)?;
    let cut = object(object_value(document, "cut")?)?;
    let quality = object(object_value(document, "quality")?)?;
    if text(document, "schema_version", 160)? != PUBLICATION_DOCUMENT_SCHEMA
        || text(document, "profile_id", 128)? != expected_profile_id
        || text(seals, "catalogue_sha256", 64)? != catalogue["sha256:".len()..]
        || utc_ms(cut.get("as_of_ms"))? != utc_ms(envelope.get("as_of_ms"))?
        || text(quality, "freshness", 32)? != text(envelope, "freshness", 32)?
        || text(quality, "completeness", 32)? != text(envelope, "completeness", 32)?
    {
        return Err(invalid);
    }
    let page_digest = text(page, "page_digest", 71)?;
    let document_digest = text(page, "document_digest", 71)?;
    let revision = text(page, "publication_revision", 71)?;
    if page.get("page_index").and_then(Value::as_u64) != Some(0)
        || page.get("page_count").and_then(Value::as_u64) != Some(1)
        || !is_sha256_prefixed(&page_digest)
        || page_digest != document_digest
        || document_digest != revision
        || !object(object_value(page, "cut_token")?)
            .is_ok_and(|token| token.contains_key("source_set_digest"))
    {
        return Err(invalid);
    }
    Ok(())
}

/// Decodes a Manager-style 503 without treating it as a successful empty
/// source response.
///
/// # Errors
///
/// Returns [`ExtensionContractError`] when the body is not the exact typed
/// unavailable envelope for `expected_profile_id`.
pub fn decode_extension_unavailable_for_profile(
    body: &[u8],
    expected_profile_id: &str,
) -> Result<ManagerExtensionUnavailable, ExtensionContractError> {
    validate_profile_id(expected_profile_id)?;
    let value: Value = execution_contracts::strict_json::from_slice(body)
        .map_err(|_| ExtensionContractError::InvalidJson)?;
    let object = object(&value)?;
    if text(object, "authority", 64)? != "EXECUTION_CELL"
        || text(object, "profile_id", 128)? != expected_profile_id
        || text(object, "availability", 32)? != "UNAVAILABLE"
    {
        return Err(ExtensionContractError::EnvelopeIdentityMismatch);
    }
    let reason_code = text(object, "reason_code", 128)?;
    validate_reason_code(&reason_code)?;
    Ok(ManagerExtensionUnavailable {
        profile_id: expected_profile_id.to_owned(),
        reason_code,
    })
}

/// Converts the bounded, existing Data Layer JSON response into the frozen
/// Market Context envelope.  This is the Portal-owned compatibility adapter:
/// it accepts no arbitrary path, source profile or query; it neither exposes
/// the raw response nor adds any replay/history claim.
///
/// # Errors
///
/// Returns [`ExtensionContractError`] when the request is not a Market Context
/// request or the bounded Data Layer response cannot be faithfully adapted.
pub fn adapt_data_layer_market_response_for_profile(
    request: &ManagerExtensionRequest,
    body: &[u8],
    expected_profile_id: &str,
    received_at: DateTime<Utc>,
) -> Result<ManagerExtensionRead, ExtensionContractError> {
    validate_profile_id(expected_profile_id)?;
    let value: Value = execution_contracts::strict_json::from_slice(body)
        .map_err(|_| ExtensionContractError::InvalidJson)?;
    let wire = match request {
        ManagerExtensionRequest::MarketLatest { venue, instrument } => {
            adapt_data_layer_latest(venue, instrument, expected_profile_id, &value, received_at)?
        }
        ManagerExtensionRequest::MarketCandles {
            venue,
            instrument,
            interval,
            from_ms,
            to_ms,
            point_limit,
        } => adapt_data_layer_candles(
            venue,
            instrument,
            interval,
            *from_ms,
            *to_ms,
            *point_limit,
            expected_profile_id,
            &value,
            received_at,
        )?,
        ManagerExtensionRequest::EventAnchor { .. }
        | ManagerExtensionRequest::EventTail { .. }
        | ManagerExtensionRequest::Publication => {
            return Err(ExtensionContractError::InvalidMarketData);
        }
    };
    decode_extension_success_for_profile(request, wire.to_string().as_bytes(), expected_profile_id)
}

/// A typed source adapter failure still travels as an exact unavailable
/// envelope.  No raw upstream HTTP error, host or source payload reaches the
/// Portal browser.
#[must_use]
pub fn market_context_unavailable(profile_id: &str, reason_code: &str) -> ManagerExtensionRead {
    ManagerExtensionRead::Unavailable(ManagerExtensionUnavailable {
        profile_id: profile_id.to_owned(),
        reason_code: reason_code.to_owned(),
    })
}

fn adapt_data_layer_latest(
    venue: &str,
    instrument: &str,
    expected_profile_id: &str,
    value: &Value,
    received_at: DateTime<Utc>,
) -> Result<Value, ExtensionContractError> {
    require_binance_usdm(venue, expected_profile_id)?;
    let root = object(value)?;
    if text(root, "symbol", MAXIMUM_IDENTIFIER_BYTES)? != instrument
        || !is_data_layer_usdm_market(&text(root, "market", 32)?)
    {
        return Err(ExtensionContractError::InvalidMarketData);
    }
    let snapshot = object(object_value(root, "snapshot")?)?;
    if text(snapshot, "symbol", MAXIMUM_IDENTIFIER_BYTES)? != instrument
        || !is_data_layer_usdm_market(&text(snapshot, "market", 32)?)
    {
        return Err(ExtensionContractError::InvalidMarketData);
    }
    let price = decimal_text(object_value(snapshot, "price")?)?;
    let observed_at_ms = utc_ms(
        snapshot
            .get("event_time")
            .or_else(|| snapshot.get("trade_time")),
    )?;
    let provider = snapshot
        .get("provider")
        .or_else(|| root.get("provider"))
        .and_then(Value::as_str)
        .filter(|candidate| !candidate.is_empty() && candidate.len() <= 96)
        .unwrap_or("data-layer")
        .to_owned();
    let is_live = root
        .get("is_live")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    Ok(serde_json::json!({
        "schema_version": MARKET_SCHEMA_VERSION,
        "contract_revision": MARKET_CONTEXT_CONTRACT_REVISION,
        "authority": "EXECUTION_CELL",
        "profile_id": expected_profile_id,
        "availability": "AVAILABLE",
        "freshness": market_freshness(observed_at_ms, received_at, is_live),
        "completeness": "POLL_BOUNDED",
        "as_of_ms": observed_at_ms,
        "data": {
            "operation_id": "managerMarketContextLatestV1",
            "items": [{
                "venue": venue,
                "instrument": instrument,
                "value": price,
                "observation_kind": "TRADE",
                "observed_at_ms": observed_at_ms,
                "quote_currency": quote_currency(instrument)?,
                "provider": provider,
            }]
        }
    }))
}

#[allow(clippy::too_many_arguments)]
fn adapt_data_layer_candles(
    venue: &str,
    instrument: &str,
    interval: &str,
    from_ms: i64,
    to_ms: i64,
    point_limit: u16,
    expected_profile_id: &str,
    value: &Value,
    received_at: DateTime<Utc>,
) -> Result<Value, ExtensionContractError> {
    require_binance_usdm(venue, expected_profile_id)?;
    let root = object(value)?;
    if text(root, "symbol", MAXIMUM_IDENTIFIER_BYTES)? != instrument
        || !is_data_layer_usdm_market(&text(root, "market", 32)?)
    {
        return Err(ExtensionContractError::InvalidMarketData);
    }
    let params = object(object_value(root, "params")?)?;
    if text(params, "symbol", MAXIMUM_IDENTIFIER_BYTES)? != instrument
        || text(params, "interval", 32)? != interval
    {
        return Err(ExtensionContractError::InvalidMarketData);
    }
    let records = array(object_value(root, "data")?)?;
    if records.len() > usize::from(point_limit.min(DATA_LAYER_MAXIMUM_RAW_CANDLES)) {
        return Err(ExtensionContractError::InvalidMarketData);
    }
    let mut previous_open = -1_i64;
    let mut latest_close = from_ms;
    let mut items = Vec::with_capacity(records.len());
    for record in records {
        let values = array(record)?;
        if values.len() < 7 {
            return Err(ExtensionContractError::InvalidMarketData);
        }
        let open_ms = utc_ms(Some(&values[0]))?;
        let close_ms = utc_ms(Some(&values[6]))?;
        if open_ms < from_ms || close_ms > to_ms || close_ms < open_ms || open_ms <= previous_open {
            return Err(ExtensionContractError::InvalidMarketData);
        }
        previous_open = open_ms;
        latest_close = latest_close.max(close_ms);
        let open = decimal_text(&values[1])?;
        let high = decimal_text(&values[2])?;
        let low = decimal_text(&values[3])?;
        let close = decimal_text(&values[4])?;
        let volume = decimal_text(&values[5])?;
        if compare_unsigned_decimal(&high, &open)? == std::cmp::Ordering::Less
            || compare_unsigned_decimal(&high, &close)? == std::cmp::Ordering::Less
            || compare_unsigned_decimal(&low, &open)? == std::cmp::Ordering::Greater
            || compare_unsigned_decimal(&low, &close)? == std::cmp::Ordering::Greater
        {
            return Err(ExtensionContractError::InvalidMarketData);
        }
        items.push(serde_json::json!({
            "open_ms": open_ms,
            "close_ms": close_ms,
            "open": open,
            "high": high,
            "low": low,
            "close": close,
            "volume": volume,
        }));
    }
    Ok(serde_json::json!({
        "schema_version": MARKET_SCHEMA_VERSION,
        "contract_revision": MARKET_CONTEXT_CONTRACT_REVISION,
        "authority": "EXECUTION_CELL",
        "profile_id": expected_profile_id,
        "availability": "AVAILABLE",
        "freshness": market_freshness(latest_close, received_at, true),
        "completeness": "POLL_BOUNDED",
        "as_of_ms": latest_close,
        "data": {
            "operation_id": "managerMarketContextCandlesV1",
            "venue": venue,
            "instrument": instrument,
            "interval": interval,
            "coverage": "UNKNOWN",
            "sampling": "SOURCE_BOUNDED",
            "items": items,
        }
    }))
}

fn require_binance_usdm(venue: &str, profile_id: &str) -> Result<(), ExtensionContractError> {
    if venue != "BINANCE" || !profile_id.ends_with("_BINANCE_USDM") {
        return Err(ExtensionContractError::InvalidMarketData);
    }
    Ok(())
}

/// The existing loopback Data Layer publishes these three stable spellings for
/// Binance USD-M across its current-observation and kline endpoints. Keep
/// the compatibility allowance local to this sealed adapter; it must never
/// become a generic venue/market alias accepted by the Edge.
fn is_data_layer_usdm_market(value: &str) -> bool {
    value.eq_ignore_ascii_case("usdm")
        || value.eq_ignore_ascii_case("usdm_futures")
        || value.eq_ignore_ascii_case("binance_usdm")
}

fn quote_currency(instrument: &str) -> Result<&'static str, ExtensionContractError> {
    if instrument.ends_with("USDT") {
        Ok("USDT")
    } else {
        Err(ExtensionContractError::InvalidMarketData)
    }
}

fn market_freshness(
    observed_at_ms: i64,
    received_at: DateTime<Utc>,
    is_live: bool,
) -> &'static str {
    let age_ms = received_at
        .timestamp_millis()
        .saturating_sub(observed_at_ms);
    if !is_live || age_ms > 300_000 {
        "STALE"
    } else if age_ms > 60_000 {
        "DEGRADED"
    } else if age_ms > 15_000 {
        "AGING"
    } else {
        "FRESH"
    }
}

fn decimal_text(value: &Value) -> Result<String, ExtensionContractError> {
    // Data Layer's current-trade endpoint serializes price as a JSON number,
    // while its OHLCV endpoint serializes price fields as JSON strings. This
    // adapter canonicalizes either bounded decimal representation to the
    // Portal exact-decimal text wire form without doing arithmetic.
    let value = match value {
        Value::String(value) => value.clone(),
        Value::Number(value) => value.to_string(),
        _ => return Err(ExtensionContractError::InvalidMarketData),
    };
    if value.len() > 128 || !is_decimal(&value) {
        return Err(ExtensionContractError::InvalidMarketData);
    }
    Ok(value)
}

fn is_decimal(value: &str) -> bool {
    let digits = value.strip_prefix('-').unwrap_or(value);
    let mut parts = digits.split('.');
    let integer = parts.next().unwrap_or_default();
    let fraction = parts.next();
    parts.next().is_none()
        && !integer.is_empty()
        && integer.bytes().all(|byte| byte.is_ascii_digit())
        && fraction
            .is_none_or(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()))
}

fn compare_unsigned_decimal(
    left: &str,
    right: &str,
) -> Result<std::cmp::Ordering, ExtensionContractError> {
    if left.starts_with('-') || right.starts_with('-') {
        return Err(ExtensionContractError::InvalidMarketData);
    }
    let (left_integer, left_fraction) = left.split_once('.').unwrap_or((left, ""));
    let (right_integer, right_fraction) = right.split_once('.').unwrap_or((right, ""));
    let left_integer = left_integer.trim_start_matches('0');
    let right_integer = right_integer.trim_start_matches('0');
    let left_integer = if left_integer.is_empty() {
        "0"
    } else {
        left_integer
    };
    let right_integer = if right_integer.is_empty() {
        "0"
    } else {
        right_integer
    };
    let integer_order = left_integer
        .len()
        .cmp(&right_integer.len())
        .then_with(|| left_integer.cmp(right_integer));
    if integer_order != std::cmp::Ordering::Equal {
        return Ok(integer_order);
    }
    let width = left_fraction.len().max(right_fraction.len());
    Ok(format!("{left_fraction:0<width$}").cmp(&format!("{right_fraction:0<width$}")))
}

fn validate_market_data(
    request: &ManagerExtensionRequest,
    data: &Value,
) -> Result<(), ExtensionContractError> {
    let object = object(data)?;
    let operation_id = text(object, "operation_id", 128)?;
    let expected_operation = match request {
        ManagerExtensionRequest::MarketLatest { .. } => "managerMarketContextLatestV1",
        ManagerExtensionRequest::MarketCandles { .. } => "managerMarketContextCandlesV1",
        _ => return Err(ExtensionContractError::InvalidMarketData),
    };
    if operation_id != expected_operation || contains_forbidden_market_field(data, 0)? {
        return Err(ExtensionContractError::InvalidMarketData);
    }
    let items = array(object_value(object, "items")?)?;
    let maximum = match request {
        ManagerExtensionRequest::MarketLatest { .. } => 200,
        ManagerExtensionRequest::MarketCandles { .. } => 2_000,
        _ => 0,
    };
    if items.len() > maximum {
        return Err(ExtensionContractError::InvalidMarketData);
    }
    Ok(())
}

fn decode_event_anchor(data: &Value) -> Result<EventAnchor, ExtensionContractError> {
    let envelope = object(data)?;
    if text(envelope, "operation_id", 128)? != "managerEventLedgerAnchorV1"
        || text(envelope, "snapshot_semantics", 64)? != "EVENT_LOG_ANCHOR"
    {
        return Err(ExtensionContractError::InvalidEventAnchor);
    }
    let snapshot = object(object_value(envelope, "snapshot")?)?;
    if text(snapshot, "snapshot_semantics", 64)? != "EVENT_LOG_ANCHOR"
        || !array(object_value(snapshot, "records")?)?.is_empty()
    {
        return Err(ExtensionContractError::InvalidEventAnchor);
    }
    let source_epoch = parse_source_epoch(text(envelope, "source_epoch", 160)?)?;
    if source_epoch != parse_source_epoch(text(snapshot, "source_epoch", 160)?)? {
        return Err(ExtensionContractError::InvalidEventAnchor);
    }
    let high_watermark = unsigned(object_value(snapshot, "watermark_sequence")?)?;
    let retention_floor = unsigned(object_value(snapshot, "retention_floor")?)?;
    if retention_floor == 0 || retention_floor > high_watermark.saturating_add(1) {
        return Err(ExtensionContractError::InvalidEventAnchor);
    }
    let snapshot_as_of_ms = timestamp_ms(&text(snapshot, "observed_at", 64)?)?;
    let lease_epoch = identifier(text(envelope, "epoch", 160)?)?;
    let lease_token = opaque(text(envelope, "lease_token", MAXIMUM_TOKEN_BYTES)?)?;
    let cursor = opaque(text(envelope, "cursor", MAXIMUM_TOKEN_BYTES)?)?;
    let _lease_expires_at = timestamp_ms(&text(envelope, "lease_expires_at", 64)?)?;
    Ok(EventAnchor {
        source_epoch,
        lease_epoch,
        lease_token,
        cursor,
        snapshot_as_of_ms,
        high_watermark,
        retention_floor,
    })
}

fn decode_event_tail(data: &Value) -> Result<EventTail, ExtensionContractError> {
    let envelope = object(data)?;
    if text(envelope, "operation_id", 128)? != "managerEventLedgerTailV1"
        || text(envelope, "snapshot_semantics", 64)? != "EVENT_LOG_ANCHOR"
    {
        return Err(ExtensionContractError::InvalidEventTail);
    }
    let source_epoch = parse_source_epoch(text(envelope, "source_epoch", 160)?)?;
    let lease_epoch = identifier(text(envelope, "epoch", 160)?)?;
    let next_cursor = opaque(text(envelope, "cursor", MAXIMUM_TOKEN_BYTES)?)?;
    let retention_floor = unsigned(object_value(envelope, "retention_floor")?)?;
    if retention_floor == 0 {
        return Err(ExtensionContractError::InvalidEventTail);
    }
    let as_of_ms = timestamp_ms(&text(envelope, "as_of", 64)?)?;
    let events = array(object_value(envelope, "events")?)?;
    if events.len() > usize::from(EVENT_LEDGER_MAXIMUM_PAGE_ROWS) {
        return Err(ExtensionContractError::InvalidEventTail);
    }
    let mut result = Vec::with_capacity(events.len());
    let mut previous = None;
    for value in events {
        let event = decode_ledger_event(value)?;
        if previous.is_some_and(|sequence| event.source_sequence != sequence + 1) {
            return Err(ExtensionContractError::EventSequenceGap);
        }
        previous = Some(event.source_sequence);
        result.push(event);
    }
    Ok(EventTail {
        source_epoch,
        lease_epoch,
        next_cursor,
        retention_floor,
        as_of_ms,
        events: result,
    })
}

fn decode_ledger_event(value: &Value) -> Result<LedgerEvent, ExtensionContractError> {
    let event = object(value)?;
    let source_sequence = unsigned(object_value(event, "source_sequence")?)?;
    if source_sequence == 0 {
        return Err(ExtensionContractError::InvalidLedgerEvent);
    }
    let event_id = identifier(text(event, "event_id", 160)?)?;
    let entity = identifier(text(event, "entity", 160)?)?;
    let entity_id = identifier(text(event, "entity_id", 160)?)?;
    let entity_version = identifier(text(event, "entity_version", 160)?)?;
    let operation = match text(event, "operation", 16)?.as_str() {
        "UPSERT" => LedgerOperation::Upsert,
        "DELETE" => LedgerOperation::Delete,
        _ => return Err(ExtensionContractError::InvalidLedgerEvent),
    };
    let record = object_value(event, "record")?.clone();
    if !record.is_object() || contains_forbidden_event_field(&record, 0)? {
        return Err(ExtensionContractError::InvalidLedgerEvent);
    }
    let observed_at_ms = timestamp_ms(&text(event, "observed_at", 64)?)?;
    let occurred_at_ms = timestamp_ms(&text(object(&record)?, "occurred_at", 64)?)?;
    let supersedes_event_id = event
        .get("supersedes_event_id")
        .map(|value| {
            value
                .as_str()
                .map(str::to_owned)
                .ok_or(ExtensionContractError::InvalidLedgerEvent)
                .and_then(identifier)
        })
        .transpose()?;
    match operation {
        LedgerOperation::Upsert if supersedes_event_id.is_some() => {
            return Err(ExtensionContractError::InvalidLedgerEvent);
        }
        LedgerOperation::Delete if supersedes_event_id.is_none() => {
            return Err(ExtensionContractError::InvalidLedgerEvent);
        }
        LedgerOperation::Upsert | LedgerOperation::Delete => {}
    }
    Ok(LedgerEvent {
        source_sequence,
        event_id,
        entity,
        entity_id,
        operation,
        entity_version,
        observed_at_ms,
        occurred_at_ms,
        supersedes_event_id,
        record,
    })
}

fn object(value: &Value) -> Result<&Map<String, Value>, ExtensionContractError> {
    value.as_object().ok_or(ExtensionContractError::InvalidJson)
}

fn object_value<'a>(
    object: &'a Map<String, Value>,
    name: &str,
) -> Result<&'a Value, ExtensionContractError> {
    object.get(name).ok_or(ExtensionContractError::InvalidJson)
}

fn array(value: &Value) -> Result<&[Value], ExtensionContractError> {
    value
        .as_array()
        .map(Vec::as_slice)
        .ok_or(ExtensionContractError::InvalidJson)
}

fn text(
    object: &Map<String, Value>,
    name: &str,
    maximum: usize,
) -> Result<String, ExtensionContractError> {
    let value = object_value(object, name)?
        .as_str()
        .ok_or(ExtensionContractError::InvalidJson)?;
    if value.is_empty() || value.len() > maximum || value.chars().any(char::is_control) {
        return Err(ExtensionContractError::InvalidJson);
    }
    Ok(value.to_owned())
}

fn unsigned(value: &Value) -> Result<u64, ExtensionContractError> {
    value.as_u64().ok_or(ExtensionContractError::InvalidJson)
}

fn utc_ms(value: Option<&Value>) -> Result<i64, ExtensionContractError> {
    value
        .and_then(Value::as_i64)
        .filter(|value| (0..=8_640_000_000_000_000).contains(value))
        .ok_or(ExtensionContractError::InvalidJson)
}

fn timestamp_ms(value: &str) -> Result<i64, ExtensionContractError> {
    if !value.ends_with('Z') || value.len() > 64 {
        return Err(ExtensionContractError::InvalidTimestamp);
    }
    let parsed = DateTime::parse_from_rfc3339(value)
        .map_err(|_| ExtensionContractError::InvalidTimestamp)?
        .with_timezone(&Utc);
    Ok(parsed.timestamp_millis())
}

fn validate_profile_id(value: &str) -> Result<(), ExtensionContractError> {
    if !(3..=128).contains(&value.len())
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit() || byte == b'_')
    {
        return Err(ExtensionContractError::EnvelopeIdentityMismatch);
    }
    Ok(())
}

fn validate_market_token(value: &str) -> Result<(), ExtensionContractError> {
    if value.is_empty()
        || value.len() > MAXIMUM_IDENTIFIER_BYTES
        || !value.bytes().all(|byte| {
            byte.is_ascii_uppercase()
                || byte.is_ascii_digit()
                || matches!(byte, b'.' | b'_' | b':' | b'-')
        })
    {
        return Err(ExtensionContractError::InvalidMarketQuery);
    }
    Ok(())
}

fn validate_interval(value: &str) -> Result<(), ExtensionContractError> {
    if value.is_empty()
        || value.len() > 32
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
    {
        return Err(ExtensionContractError::InvalidMarketQuery);
    }
    Ok(())
}

fn validate_opaque_token(value: &str) -> Result<(), ExtensionContractError> {
    if value.is_empty()
        || value.len() > MAXIMUM_TOKEN_BYTES
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
    {
        return Err(ExtensionContractError::InvalidEventTailQuery);
    }
    Ok(())
}

fn opaque(value: String) -> Result<String, ExtensionContractError> {
    validate_opaque_token(&value)?;
    Ok(value)
}

fn identifier(value: String) -> Result<String, ExtensionContractError> {
    if value.is_empty()
        || value.len() > 160
        || !value.is_ascii()
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b':' | b'-'))
    {
        return Err(ExtensionContractError::InvalidLedgerEvent);
    }
    Ok(value)
}

fn parse_source_epoch(value: String) -> Result<String, ExtensionContractError> {
    identifier(value).map_err(|_| ExtensionContractError::InvalidEventAnchor)
}

fn validate_reason_code(value: &str) -> Result<(), ExtensionContractError> {
    if value.is_empty()
        || value.len() > 128
        || !matches!(value.as_bytes().first(), Some(first) if first.is_ascii_uppercase())
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit() || byte == b'_')
    {
        return Err(ExtensionContractError::InvalidUnavailable);
    }
    Ok(())
}

fn contains_forbidden_market_field(
    value: &Value,
    depth: usize,
) -> Result<bool, ExtensionContractError> {
    contains_forbidden_field(
        value,
        depth,
        &[
            "raw",
            "payload",
            "credential",
            "secret",
            "cursor",
            "lease_token",
        ],
    )
}

fn contains_forbidden_event_field(
    value: &Value,
    depth: usize,
) -> Result<bool, ExtensionContractError> {
    contains_forbidden_field(
        value,
        depth,
        &[
            "raw",
            "raw_request",
            "raw_response",
            "credential",
            "secret",
            "payload",
        ],
    )
}

fn contains_forbidden_field(
    value: &Value,
    depth: usize,
    forbidden: &[&str],
) -> Result<bool, ExtensionContractError> {
    if depth > 16 {
        return Err(ExtensionContractError::InvalidJson);
    }
    match value {
        Value::Array(values) => values.iter().try_fold(false, |seen, item| {
            Ok(seen || contains_forbidden_field(item, depth + 1, forbidden)?)
        }),
        Value::Object(values) => values.iter().try_fold(false, |seen, (key, item)| {
            Ok(seen
                || forbidden.contains(&key.as_str())
                || contains_forbidden_field(item, depth + 1, forbidden)?)
        }),
        _ => Ok(false),
    }
}

/// Contract errors deliberately carry no source body, opaque cursor, lease or
/// credential value.
#[derive(Debug, Error, PartialEq, Eq)]
pub enum ExtensionContractError {
    #[error("Manager extension request contains an invalid market query")]
    InvalidMarketQuery,
    #[error("Manager extension request contains an invalid event-tail query")]
    InvalidEventTailQuery,
    #[error("Manager extension response is not the fixed JSON contract")]
    InvalidJson,
    #[error("Manager extension envelope identity drifted")]
    EnvelopeIdentityMismatch,
    #[error("Manager extension market payload is invalid or contains a forbidden field")]
    InvalidMarketData,
    #[error("Manager extension event anchor is invalid")]
    InvalidEventAnchor,
    #[error("Manager extension event tail is invalid")]
    InvalidEventTail,
    #[error("Manager extension event is invalid or contains a forbidden field")]
    InvalidLedgerEvent,
    #[error("Manager extension event page has a source sequence gap")]
    EventSequenceGap,
    #[error("Manager extension timestamp is invalid")]
    InvalidTimestamp,
    #[error("Manager extension unavailable response is invalid")]
    InvalidUnavailable,
    #[error("Manager publication envelope or document shell is invalid")]
    InvalidPublication,
    #[error("Manager publication data is above the single-page byte bound")]
    PublicationTooLarge,
}

#[cfg(test)]
mod tests;
