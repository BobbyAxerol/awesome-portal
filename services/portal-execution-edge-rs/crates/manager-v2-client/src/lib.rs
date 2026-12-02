#![forbid(unsafe_code)]

//! Narrow mTLS-only transport for one private Manager-v2 read profile.
//!
//! The client takes only a Source Proxy origin plus the Portal workload trust
//! anchor/client identity. The Proxy obtains the short-lived delegated JWT;
//! this crate deliberately has no JWT, issuer, Trading System database, Redis,
//! broker, CLI or V1/API-key configuration surface.

use std::{sync::Arc, time::Duration};

use futures_util::StreamExt as _;
use manager_extension_contract::{
    adapt_data_layer_market_response_for_profile, decode_extension_success_for_profile,
    decode_extension_unavailable_for_profile, market_context_unavailable, ExtensionContractError,
    ManagerExtensionRead, ManagerExtensionRequest, MARKET_CONTEXT_DATA_LAYER_ADAPTER_REVISION,
};
#[cfg(test)]
use manager_v2_contract::PROFILE_ID;
use manager_v2_contract::{
    decode_success_for_profile, decode_unavailable_for_profile, ManagerRead, ManagerV2Request,
    MAXIMUM_RESPONSE_BYTES, RUNTIME_CONTRACT_REVISION,
};
use reqwest::{
    header::{HeaderMap, HeaderName, HeaderValue, ACCEPT, RETRY_AFTER},
    redirect::Policy,
    Certificate, Client, Identity,
};
use thiserror::Error;
use tokio::sync::Semaphore;
use url::Url;
use uuid::Uuid;

/// Bounded client settings. They are deliberately tighter than the owner
/// facade's published concurrency and body limits.
#[derive(Debug, Clone)]
pub struct ManagerV2ClientLimits {
    pub connect_timeout: Duration,
    pub request_timeout: Duration,
    pub queue_timeout: Duration,
    pub maximum_concurrency: usize,
    pub maximum_response_bytes: usize,
}

impl Default for ManagerV2ClientLimits {
    fn default() -> Self {
        Self {
            connect_timeout: Duration::from_secs(2),
            request_timeout: Duration::from_secs(5),
            queue_timeout: Duration::from_millis(250),
            maximum_concurrency: 2,
            maximum_response_bytes: MAXIMUM_RESPONSE_BYTES,
        }
    }
}

/// Private mTLS inputs for the one fixed Source Proxy origin.
pub struct ManagerV2ClientConfig<'a> {
    pub source_proxy_origin: &'a str,
    /// Exact profile from the Edge deployment, never a caller-supplied value.
    pub profile_id: &'a str,
    pub root_ca_pem: &'a [u8],
    pub client_identity_pem: &'a [u8],
    pub limits: ManagerV2ClientLimits,
}

/// Sealed Manager-v2 HTTPS client. It has no generic URL or header API.
#[derive(Clone)]
pub struct ManagerV2Client {
    client: Client,
    source_proxy_origin: Url,
    profile_id: String,
    semaphore: Arc<Semaphore>,
    limits: ManagerV2ClientLimits,
}

impl ManagerV2Client {
    /// Creates the production client pinned to an HTTPS-only Source Proxy and
    /// one TLS 1.3 Portal workload identity.
    ///
    /// # Errors
    ///
    /// Rejects unsafe origins, missing/invalid mTLS material and limits outside
    /// this bounded consumer envelope.
    pub fn new(config: ManagerV2ClientConfig<'_>) -> Result<Self, ManagerV2ClientError> {
        Self::build(config, true)
    }

    fn build(
        config: ManagerV2ClientConfig<'_>,
        enforce_tls: bool,
    ) -> Result<Self, ManagerV2ClientError> {
        validate_limits(&config.limits)?;
        validate_profile_id(config.profile_id)?;
        let source_proxy_origin = validate_origin(config.source_proxy_origin, enforce_tls)?;
        if enforce_tls && config.root_ca_pem.is_empty() {
            return Err(ManagerV2ClientError::MissingTrustAnchor);
        }
        if enforce_tls && config.client_identity_pem.is_empty() {
            return Err(ManagerV2ClientError::MissingClientIdentity);
        }

        let mut builder = Client::builder()
            .connect_timeout(config.limits.connect_timeout)
            .timeout(config.limits.request_timeout)
            .redirect(Policy::none())
            .no_proxy()
            .user_agent("portal-execution-edge/manager-v2.runtime.v1");
        if enforce_tls {
            if config.root_ca_pem.len() > 1024 * 1024 {
                return Err(ManagerV2ClientError::InvalidTrustAnchor);
            }
            let roots = Certificate::from_pem_bundle(config.root_ca_pem)
                .map_err(|_| ManagerV2ClientError::InvalidTrustAnchor)?;
            if roots.is_empty() {
                return Err(ManagerV2ClientError::InvalidTrustAnchor);
            }
            let identity = Identity::from_pem(config.client_identity_pem)
                .map_err(|_| ManagerV2ClientError::InvalidClientIdentity)?;
            builder = builder
                .https_only(true)
                .min_tls_version(reqwest::tls::Version::TLS_1_3)
                .max_tls_version(reqwest::tls::Version::TLS_1_3)
                .tls_built_in_root_certs(false)
                .identity(identity);
            for root in roots {
                builder = builder.add_root_certificate(root);
            }
        }
        let client = builder
            .build()
            .map_err(|_| ManagerV2ClientError::ClientConfiguration)?;
        Ok(Self {
            client,
            source_proxy_origin,
            profile_id: config.profile_id.to_owned(),
            semaphore: Arc::new(Semaphore::new(config.limits.maximum_concurrency)),
            limits: config.limits,
        })
    }

    #[cfg(test)]
    fn new_for_test(
        source_proxy_origin: &str,
        limits: ManagerV2ClientLimits,
    ) -> Result<Self, ManagerV2ClientError> {
        Self::new_for_test_with_profile(source_proxy_origin, PROFILE_ID, limits)
    }

    #[cfg(test)]
    fn new_for_test_with_profile(
        source_proxy_origin: &str,
        profile_id: &str,
        limits: ManagerV2ClientLimits,
    ) -> Result<Self, ManagerV2ClientError> {
        Self::build(
            ManagerV2ClientConfig {
                source_proxy_origin,
                profile_id,
                root_ca_pem: &[],
                client_identity_pem: &[],
                limits,
            },
            false,
        )
    }

    /// Executes exactly one fixed Manager-v2 request through the Source Proxy.
    ///
    /// The client deliberately does not retry. A future named Portal read model
    /// owns freshness and retry semantics, preventing an implicit retry from
    /// becoming a source of hidden load or incorrect state assumptions.
    ///
    /// # Errors
    ///
    /// Fails closed on queue saturation, redirect/header/content-type/body
    /// drift, unexpected status, transport failure, or typed contract failure.
    pub async fn execute(
        &self,
        request: &ManagerV2Request,
    ) -> Result<ManagerRead, ManagerV2ClientError> {
        let _permit = tokio::time::timeout(
            self.limits.queue_timeout,
            self.semaphore.clone().acquire_owned(),
        )
        .await
        .map_err(|_| ManagerV2ClientError::QueueSaturated)?
        .map_err(|_| ManagerV2ClientError::QueueClosed)?;
        self.send_once(request).await
    }

    /// Executes one separately versioned, fixed Manager extension operation.
    ///
    /// R4/R5 extension routes use the identical TLS 1.3 mTLS tunnel and
    /// profile-bound Source Proxy as catalogue reads, but intentionally keep a
    /// distinct contract revision and response bound.  This method exposes no
    /// generic URL, method, header or caller-selected profile.
    ///
    /// # Errors
    ///
    /// Fails closed on queue saturation, redirect/header/content-type/body
    /// drift, unexpected status, transport failure, or a typed extension
    /// contract failure.
    pub async fn execute_extension(
        &self,
        request: &ManagerExtensionRequest,
    ) -> Result<ManagerExtensionRead, ManagerV2ClientError> {
        let _permit = tokio::time::timeout(
            self.limits.queue_timeout,
            self.semaphore.clone().acquire_owned(),
        )
        .await
        .map_err(|_| ManagerV2ClientError::QueueSaturated)?
        .map_err(|_| ManagerV2ClientError::QueueClosed)?;
        match request {
            ManagerExtensionRequest::MarketLatest { .. }
            | ManagerExtensionRequest::MarketCandles { .. } => {
                self.send_market_context_data_layer_once(request).await
            }
            ManagerExtensionRequest::EventAnchor { .. }
            | ManagerExtensionRequest::EventTail { .. }
            | ManagerExtensionRequest::Publication => self.send_extension_once(request).await,
        }
    }

    async fn send_once(
        &self,
        request: &ManagerV2Request,
    ) -> Result<ManagerRead, ManagerV2ClientError> {
        let blueprint = request.blueprint();
        let mut url = self.source_proxy_origin.clone();
        url.set_path(blueprint.path());
        if !blueprint.query().is_empty() {
            url.query_pairs_mut().extend_pairs(
                blueprint
                    .query()
                    .iter()
                    .map(|(name, value)| (*name, value.as_str())),
            );
        }
        let request_id = HeaderValue::from_str(&Uuid::now_v7().to_string())
            .map_err(|_| ManagerV2ClientError::ClientConfiguration)?;
        let response = self
            .client
            .get(url)
            .header(ACCEPT, "application/json")
            .header(HeaderName::from_static("x-request-id"), request_id)
            .send()
            .await
            .map_err(|_| ManagerV2ClientError::RequestFailed)?;
        if response.status().is_redirection() {
            return Err(ManagerV2ClientError::RedirectDenied);
        }
        let status = response.status().as_u16();
        if status == 429 {
            return Err(ManagerV2ClientError::RateLimited {
                retry_after: parse_retry_after(response.headers())?,
            });
        }
        if !matches!(status, 200 | 503) {
            return Err(ManagerV2ClientError::UnexpectedHttpStatus(status));
        }
        validate_response_headers(response.headers())?;
        if response
            .content_length()
            .is_some_and(|length| length > self.limits.maximum_response_bytes as u64)
        {
            return Err(ManagerV2ClientError::ResponseTooLarge);
        }

        let mut stream = response.bytes_stream();
        let mut body = Vec::new();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|_| ManagerV2ClientError::RequestFailed)?;
            if body.len().saturating_add(chunk.len()) > self.limits.maximum_response_bytes {
                return Err(ManagerV2ClientError::ResponseTooLarge);
            }
            body.extend_from_slice(&chunk);
        }
        match status {
            200 => decode_success_for_profile(request, &body, &self.profile_id)
                .map(ManagerRead::Available)
                .map_err(ManagerV2ClientError::from),
            503 => decode_unavailable_for_profile(&body, &self.profile_id)
                .map(ManagerRead::Unavailable)
                .map_err(ManagerV2ClientError::from),
            _ => Err(ManagerV2ClientError::UnexpectedHttpStatus(status)),
        }
    }

    async fn send_extension_once(
        &self,
        request: &ManagerExtensionRequest,
    ) -> Result<ManagerExtensionRead, ManagerV2ClientError> {
        let blueprint = request.blueprint();
        let mut url = self.source_proxy_origin.clone();
        url.set_path(blueprint.path());
        if !blueprint.query().is_empty() {
            url.query_pairs_mut().extend_pairs(
                blueprint
                    .query()
                    .iter()
                    .map(|(name, value)| (*name, value.as_str())),
            );
        }
        let request_id = HeaderValue::from_str(&Uuid::now_v7().to_string())
            .map_err(|_| ManagerV2ClientError::ClientConfiguration)?;
        let response = self
            .client
            .get(url)
            .header(ACCEPT, "application/json")
            .header(HeaderName::from_static("x-request-id"), request_id)
            .send()
            .await
            .map_err(|_| ManagerV2ClientError::RequestFailed)?;
        if response.status().is_redirection() {
            return Err(ManagerV2ClientError::RedirectDenied);
        }
        let status = response.status().as_u16();
        if !matches!(status, 200 | 503) {
            return Err(ManagerV2ClientError::ExtensionUnexpectedHttpStatus(status));
        }
        validate_extension_response_headers(
            response.headers(),
            request.expected_contract_revision(),
        )?;
        let maximum_response_bytes = request.maximum_response_bytes();
        if response
            .content_length()
            .is_some_and(|length| length > maximum_response_bytes as u64)
        {
            return Err(ManagerV2ClientError::ResponseTooLarge);
        }
        let mut stream = response.bytes_stream();
        let mut body = Vec::new();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|_| ManagerV2ClientError::RequestFailed)?;
            if body.len().saturating_add(chunk.len()) > maximum_response_bytes {
                return Err(ManagerV2ClientError::ResponseTooLarge);
            }
            body.extend_from_slice(&chunk);
        }
        match status {
            200 => decode_extension_success_for_profile(request, &body, &self.profile_id)
                .map_err(ManagerV2ClientError::Extension),
            503 => decode_extension_unavailable_for_profile(&body, &self.profile_id)
                .map(ManagerExtensionRead::Unavailable)
                .map_err(ManagerV2ClientError::Extension),
            _ => Err(ManagerV2ClientError::ExtensionUnexpectedHttpStatus(status)),
        }
    }

    /// Calls the two sealed Portal-owned Market Context adapter routes.  The
    /// Source Proxy alone can reach the loopback Data Layer; this client still
    /// has only the private mTLS origin and validates a static response-header
    /// revision before Rust converts raw provider JSON to the Edge envelope.
    async fn send_market_context_data_layer_once(
        &self,
        request: &ManagerExtensionRequest,
    ) -> Result<ManagerExtensionRead, ManagerV2ClientError> {
        let blueprint = request.data_layer_blueprint();
        let mut url = self.source_proxy_origin.clone();
        url.set_path(blueprint.path());
        if !blueprint.query().is_empty() {
            url.query_pairs_mut().extend_pairs(
                blueprint
                    .query()
                    .iter()
                    .map(|(name, value)| (*name, value.as_str())),
            );
        }
        let request_id = HeaderValue::from_str(&Uuid::now_v7().to_string())
            .map_err(|_| ManagerV2ClientError::ClientConfiguration)?;
        let response = self
            .client
            .get(url)
            .header(ACCEPT, "application/json")
            .header(HeaderName::from_static("x-request-id"), request_id)
            .send()
            .await
            .map_err(|_| ManagerV2ClientError::RequestFailed)?;
        if response.status().is_redirection() {
            return Err(ManagerV2ClientError::RedirectDenied);
        }
        let status = response.status().as_u16();
        if !matches!(status, 200 | 429 | 502 | 503) {
            return Err(ManagerV2ClientError::MarketContextAdapterUnexpectedHttpStatus(status));
        }
        validate_market_context_adapter_headers(response.headers())?;
        let maximum_response_bytes = request.maximum_response_bytes();
        if response
            .content_length()
            .is_some_and(|length| length > maximum_response_bytes as u64)
        {
            return Err(ManagerV2ClientError::ResponseTooLarge);
        }
        let mut stream = response.bytes_stream();
        let mut body = Vec::new();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|_| ManagerV2ClientError::RequestFailed)?;
            if body.len().saturating_add(chunk.len()) > maximum_response_bytes {
                return Err(ManagerV2ClientError::ResponseTooLarge);
            }
            body.extend_from_slice(&chunk);
        }
        match status {
            200 => adapt_data_layer_market_response_for_profile(
                request,
                &body,
                &self.profile_id,
                chrono::Utc::now(),
            )
            .map_err(ManagerV2ClientError::Extension),
            429 | 502 | 503 => Ok(market_context_unavailable(
                &self.profile_id,
                "MARKET_CONTEXT_SOURCE_UNAVAILABLE",
            )),
            _ => Err(ManagerV2ClientError::MarketContextAdapterUnexpectedHttpStatus(status)),
        }
    }
}

/// Parse both RFC Retry-After forms. A malformed or ambiguous server hint
/// fails closed rather than allowing a retry earlier than the source asked.
fn parse_retry_after(headers: &HeaderMap) -> Result<Option<Duration>, ManagerV2ClientError> {
    let all = headers.get_all(RETRY_AFTER);
    let mut values = all.iter();
    let Some(value) = values.next() else {
        return Ok(None);
    };
    if values.next().is_some() {
        return Err(ManagerV2ClientError::InvalidRetryAfter);
    }
    let value = value
        .to_str()
        .map_err(|_| ManagerV2ClientError::InvalidRetryAfter)?
        .trim();
    if !value.is_empty() && value.bytes().all(|byte| byte.is_ascii_digit()) {
        let seconds = value
            .parse::<u64>()
            .map_err(|_| ManagerV2ClientError::InvalidRetryAfter)?;
        return Ok(Some(Duration::from_secs(seconds)));
    }
    let deadline = chrono::DateTime::parse_from_rfc2822(value)
        .map_err(|_| ManagerV2ClientError::InvalidRetryAfter)?;
    let delta = deadline.signed_duration_since(chrono::Utc::now());
    Ok(Some(delta.to_std().unwrap_or(Duration::ZERO)))
}

fn validate_origin(raw: &str, require_https: bool) -> Result<Url, ManagerV2ClientError> {
    let url = Url::parse(raw).map_err(|_| ManagerV2ClientError::InvalidSourceProxyOrigin)?;
    let scheme_ok = url.scheme() == "https" || (!require_https && url.scheme() == "http");
    if !scheme_ok
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || !matches!(url.path(), "" | "/")
    {
        return Err(ManagerV2ClientError::InvalidSourceProxyOrigin);
    }
    Ok(url)
}

fn validate_limits(limits: &ManagerV2ClientLimits) -> Result<(), ManagerV2ClientError> {
    if limits.connect_timeout.is_zero()
        || limits.connect_timeout > Duration::from_secs(5)
        || limits.request_timeout < limits.connect_timeout
        || limits.request_timeout > Duration::from_secs(15)
        || limits.queue_timeout.is_zero()
        || limits.queue_timeout > Duration::from_secs(2)
        || !(1..=2).contains(&limits.maximum_concurrency)
        || !(1_024..=MAXIMUM_RESPONSE_BYTES).contains(&limits.maximum_response_bytes)
    {
        return Err(ManagerV2ClientError::UnsafeLimits);
    }
    Ok(())
}

fn validate_profile_id(profile_id: &str) -> Result<(), ManagerV2ClientError> {
    if !(3..=128).contains(&profile_id.len())
        || !profile_id
            .bytes()
            .all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit() || byte == b'_')
    {
        return Err(ManagerV2ClientError::InvalidProfileId);
    }
    Ok(())
}

fn validate_response_headers(
    headers: &reqwest::header::HeaderMap,
) -> Result<(), ManagerV2ClientError> {
    let contract = single_header_value(headers, "x-manager-contract");
    if contract != Some(RUNTIME_CONTRACT_REVISION) {
        return Err(ManagerV2ClientError::ContractHeaderMismatch);
    }
    validate_json_content_type(headers)
}

fn validate_extension_response_headers(
    headers: &reqwest::header::HeaderMap,
    expected_contract: &str,
) -> Result<(), ManagerV2ClientError> {
    let contract = single_header_value(headers, "x-manager-contract");
    if contract != Some(expected_contract) {
        return Err(ManagerV2ClientError::ExtensionContractHeaderMismatch);
    }
    validate_json_content_type(headers)
}

fn validate_market_context_adapter_headers(
    headers: &reqwest::header::HeaderMap,
) -> Result<(), ManagerV2ClientError> {
    let adapter = single_header_value(headers, "x-portal-source-adapter");
    if adapter != Some(MARKET_CONTEXT_DATA_LAYER_ADAPTER_REVISION) {
        return Err(ManagerV2ClientError::MarketContextAdapterHeaderMismatch);
    }
    validate_json_content_type(headers)
}

/// A response revision or media type must have one interpretation throughout
/// the proxy chain, not whichever duplicate field happened to arrive first.
fn single_header_value<'a>(headers: &'a reqwest::header::HeaderMap, name: &str) -> Option<&'a str> {
    let all = headers.get_all(name);
    let mut values = all.iter();
    let value = values.next()?.to_str().ok()?;
    if values.next().is_some() {
        return None;
    }
    Some(value)
}

fn validate_json_content_type(
    headers: &reqwest::header::HeaderMap,
) -> Result<(), ManagerV2ClientError> {
    if !single_header_value(headers, "content-type").is_some_and(|value| {
        value
            .split(';')
            .next()
            .is_some_and(|media_type| media_type.trim().eq_ignore_ascii_case("application/json"))
    }) {
        return Err(ManagerV2ClientError::InvalidContentType);
    }
    Ok(())
}

/// Bounded Manager-v2 client errors. They intentionally exclude source bodies,
/// keys and transport credentials from their values and display text.
#[derive(Debug, Error)]
pub enum ManagerV2ClientError {
    #[error("Manager-v2 Source Proxy origin is invalid")]
    InvalidSourceProxyOrigin,
    #[error("Manager-v2 deployment profile is invalid")]
    InvalidProfileId,
    #[error("Manager-v2 Source Proxy trust anchor is required")]
    MissingTrustAnchor,
    #[error("Manager-v2 Source Proxy trust anchor is invalid")]
    InvalidTrustAnchor,
    #[error("Manager-v2 Source Proxy workload mTLS identity is required")]
    MissingClientIdentity,
    #[error("Manager-v2 Source Proxy workload mTLS identity is invalid")]
    InvalidClientIdentity,
    #[error("Manager-v2 client limits are outside the approved safety envelope")]
    UnsafeLimits,
    #[error("Manager-v2 HTTP client could not be configured")]
    ClientConfiguration,
    #[error("Manager-v2 request queue is saturated")]
    QueueSaturated,
    #[error("Manager-v2 request queue is closed")]
    QueueClosed,
    #[error("Manager-v2 Source Proxy request failed")]
    RequestFailed,
    #[error("Manager-v2 Source Proxy redirect is denied")]
    RedirectDenied,
    #[error("Manager-v2 response contract header drifted or was absent")]
    ContractHeaderMismatch,
    #[error("Manager extension response contract header drifted or was absent")]
    ExtensionContractHeaderMismatch,
    #[error("Market Context source adapter revision drifted or was absent")]
    MarketContextAdapterHeaderMismatch,
    #[error("Manager-v2 response content type is not JSON")]
    InvalidContentType,
    #[error("Manager-v2 response exceeded the owner-qualified byte limit")]
    ResponseTooLarge,
    #[error("Manager-v2 Source Proxy is rate limited")]
    RateLimited { retry_after: Option<Duration> },
    #[error("Manager-v2 Source Proxy returned an invalid Retry-After")]
    InvalidRetryAfter,
    #[error("Manager-v2 Source Proxy returned unexpected HTTP status {0}")]
    UnexpectedHttpStatus(u16),
    #[error("Manager extension Source Proxy returned unexpected HTTP status {0}")]
    ExtensionUnexpectedHttpStatus(u16),
    #[error("Market Context Source Proxy returned unexpected HTTP status {0}")]
    MarketContextAdapterUnexpectedHttpStatus(u16),
    #[error(transparent)]
    Contract(#[from] manager_v2_contract::ContractError),
    #[error(transparent)]
    Extension(ExtensionContractError),
}

#[cfg(test)]
mod tests;
