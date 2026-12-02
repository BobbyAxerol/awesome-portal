use super::*;
use chrono::{TimeZone as _, Utc};

fn market_body() -> Vec<u8> {
    br#"{"schema_version":"trading-system.portal-execution.market-context-envelope.v1","contract_revision":"trading-system.portal-execution.market-context.v1","authority":"EXECUTION_CELL","profile_id":"PAPER_BINANCE_USDM","availability":"AVAILABLE","freshness":"FRESH","completeness":"COMPLETE","as_of_ms":1788500000000,"data":{"operation_id":"managerMarketContextLatestV1","items":[{"venue":"BINANCE","instrument":"BTCUSDT","value":"1.0","observation_kind":"TRADE","observed_at_ms":1788500000000,"quote_currency":"USDT","provider":"data-layer-v1-compatible"}]}}"#.to_vec()
}

#[test]
fn duplicate_extension_identity_and_nested_market_fields_are_rejected() {
    let request = ManagerExtensionRequest::market_latest("BINANCE", "BTCUSDT").unwrap();
    let raw = String::from_utf8(market_body()).unwrap();
    for ambiguous in [
        raw.replace(
            "\"profile_id\":",
            "\"profile_id\":\"FOREIGN\",\"profile_id\":",
        ),
        raw.replace("\"value\":", "\"value\":\"9\",\"value\":"),
        raw.replace("\"value\":", "\"\\u0076alue\":\"9\",\"value\":"),
    ] {
        assert_ne!(ambiguous, raw);
        assert!(matches!(
            decode_extension_success_for_profile(
                &request,
                ambiguous.as_bytes(),
                "PAPER_BINANCE_USDM"
            ),
            Err(ExtensionContractError::InvalidJson)
        ));
    }
}

#[test]
fn duplicate_unavailable_and_data_layer_fields_are_rejected_before_adaptation() {
    let request = ManagerExtensionRequest::market_latest("BINANCE", "BTCUSDT").unwrap();
    let unavailable = br#"{"authority":"EXECUTION_CELL","profile_id":"FOREIGN","profile_id":"PAPER_BINANCE_USDM","availability":"UNAVAILABLE","reason_code":"SOURCE_UNAVAILABLE"}"#;
    assert!(matches!(
        decode_extension_unavailable_for_profile(unavailable, "PAPER_BINANCE_USDM"),
        Err(ExtensionContractError::InvalidJson)
    ));
    let raw = br#"{"symbol":"BTCUSDT","market":"usdm","snapshot":{"symbol":"BTCUSDT","market":"usdm","price":"9","price":"1","event_time":1788500000000}}"#;
    assert!(matches!(
        adapt_data_layer_market_response_for_profile(
            &request,
            raw,
            "PAPER_BINANCE_USDM",
            Utc::now()
        ),
        Err(ExtensionContractError::InvalidJson)
    ));
}

#[test]
fn strict_extension_decoding_preserves_exact_deployment_profile_controls() {
    let request = ManagerExtensionRequest::market_latest("BINANCE", "BTCUSDT").unwrap();
    let paper = String::from_utf8(market_body()).unwrap();
    // Canary uses its commissioned LIVE binding, not an invented native mode.
    for profile in [
        "PAPER_BINANCE_USDM",
        "SANDBOX_BINANCE_USDM",
        "LIVE_BINANCE_USDM",
    ] {
        let raw = paper.replace("PAPER_BINANCE_USDM", profile);
        assert!(decode_extension_success_for_profile(&request, raw.as_bytes(), profile).is_ok());
        assert!(
            decode_extension_success_for_profile(&request, raw.as_bytes(), "OTHER_PROFILE")
                .is_err()
        );
    }
}

#[test]
fn latest_is_fixed_and_profile_bound() {
    let request = ManagerExtensionRequest::market_latest("BINANCE", "BTCUSDT").unwrap();
    let blueprint = request.blueprint();
    assert_eq!(
        blueprint.path(),
        "/portal/execution/v2/manager/market/latest"
    );
    assert!(matches!(
        decode_extension_success_for_profile(&request, &market_body(), "PAPER_BINANCE_USDM"),
        Ok(ManagerExtensionRead::Market(_))
    ));
    assert!(
        decode_extension_success_for_profile(&request, &market_body(), "LIVE_BINANCE_USDM")
            .is_err()
    );
}

#[test]
fn event_tail_requires_safe_contiguous_records() {
    let request = ManagerExtensionRequest::event_tail("pel2.abc", "pec2.abc", 2).unwrap();
    let body = br#"{"schema_version":"trading-system.portal-execution.event-ledger-envelope.v1","contract_revision":"trading-system.portal-execution.event-ledger.v1","authority":"EXECUTION_CELL","profile_id":"PAPER_BINANCE_USDM","availability":"AVAILABLE","freshness":"FRESH","completeness":"PARTIAL","as_of_ms":1788500000000,"data":{"operation_id":"managerEventLedgerTailV1","epoch":"abc","source_epoch":"00000000-0000-0000-0000-000000000001","snapshot_semantics":"EVENT_LOG_ANCHOR","cursor":"pec2.next","retention_floor":1,"as_of":"2026-09-06T00:00:00Z","events":[{"source_sequence":1,"event_id":"00000000-0000-0000-0000-000000000001","entity":"domain_event","entity_id":"00000000-0000-0000-0000-000000000001","operation":"UPSERT","entity_version":"1","observed_at":"2026-09-06T00:00:00Z","record":{"schema_version":"v1","occurred_at":"2026-09-06T00:00:00Z","payload_sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}}]}}"#;
    let ManagerExtensionRead::EventTail(tail) =
        decode_extension_success_for_profile(&request, body, "PAPER_BINANCE_USDM").unwrap()
    else {
        panic!("expected tail");
    };
    assert_eq!(tail.events.len(), 1);
    assert_eq!(tail.events[0].source_sequence, 1);
    // Validate ORIGINAL bytes before a Value can erase contradictory sequence
    // or nested record members. Event data stays distinct from snapshot reads.
    let raw = std::str::from_utf8(body).unwrap();
    for ambiguous in [
        raw.replace(
            "\"source_sequence\":1",
            "\"source_sequence\":9,\"source_sequence\":1",
        ),
        raw.replace(
            "\"payload_sha256\":",
            "\"payload_sha256\":null,\"payload_sha256\":",
        ),
    ] {
        assert_ne!(ambiguous, raw);
        assert!(matches!(
            decode_extension_success_for_profile(
                &request,
                ambiguous.as_bytes(),
                "PAPER_BINANCE_USDM"
            ),
            Err(ExtensionContractError::InvalidJson)
        ));
    }
}

#[test]
fn market_cannot_smuggle_raw_payload() {
    let request = ManagerExtensionRequest::market_latest("BINANCE", "BTCUSDT").unwrap();
    let mut body = String::from_utf8(market_body()).unwrap();
    body = body.replace("\"items\":[", "\"raw\":{},\"items\":[");
    assert!(matches!(
        decode_extension_success_for_profile(&request, body.as_bytes(), "PAPER_BINANCE_USDM"),
        Err(ExtensionContractError::InvalidMarketData)
    ));
}

#[test]
fn data_layer_latest_is_normalized_without_exposing_raw_source_shape() {
    let request = ManagerExtensionRequest::market_latest("BINANCE", "BTCUSDT").unwrap();
    let raw = br#"{"symbol":"BTCUSDT","market":"usdm","is_live":true,"snapshot":{"symbol":"BTCUSDT","market":"usdm","price":"105123.000000000000000001","event_time":1788500000000,"provider":"data-layer"}}"#;
    let ManagerExtensionRead::Market(envelope) = adapt_data_layer_market_response_for_profile(
        &request,
        raw,
        "PAPER_BINANCE_USDM",
        Utc.timestamp_millis_opt(1_788_500_005_000)
            .single()
            .unwrap(),
    )
    .unwrap() else {
        panic!("expected market envelope");
    };
    let wire = envelope.into_wire();
    assert_eq!(
        wire["data"]["items"][0]["value"],
        "105123.000000000000000001"
    );
    assert_eq!(wire["data"]["items"][0]["quote_currency"], "USDT");
    assert_eq!(wire["completeness"], "POLL_BOUNDED");
    assert!(wire.get("snapshot").is_none());
}

#[test]
fn data_layer_current_wire_number_and_real_snapshot_market_alias_are_normalized() {
    let request = ManagerExtensionRequest::market_latest("BINANCE", "BTCUSDT").unwrap();
    let raw = br#"{"symbol":"BTCUSDT","market":"usdm","is_live":true,"snapshot":{"symbol":"BTCUSDT","market":"binance_usdm","price":78668.4,"event_time":1788500000000,"provider":"data-layer"}}"#;
    let ManagerExtensionRead::Market(envelope) = adapt_data_layer_market_response_for_profile(
        &request,
        raw,
        "PAPER_BINANCE_USDM",
        Utc.timestamp_millis_opt(1_788_500_005_000)
            .single()
            .unwrap(),
    )
    .unwrap() else {
        panic!("expected market envelope");
    };
    let wire = envelope.into_wire();
    assert_eq!(wire["data"]["items"][0]["value"], "78668.4");
    assert!(wire.get("snapshot").is_none());
}

#[test]
fn data_layer_candles_use_provider_bound_and_unknown_coverage() {
    let request =
        ManagerExtensionRequest::market_candles("BINANCE", "BTCUSDT", "1m", 1_000, 3_000, 2_000)
            .unwrap();
    let blueprint = request.data_layer_blueprint();
    assert!(blueprint
        .query()
        .contains(&("point_limit", "1500".to_owned())));
    let raw = br#"{"symbol":"BTCUSDT","market":"usdm","params":{"symbol":"BTCUSDT","interval":"1m","limit":1500},"data":[[1000,"100","110","90","105","12.500",1999,"0",0,"0","0","0"],[2000,"105","115","95","110","3",2999,"0",0,"0","0","0"]]}"#;
    let ManagerExtensionRead::Market(envelope) = adapt_data_layer_market_response_for_profile(
        &request,
        raw,
        "LIVE_BINANCE_USDM",
        Utc.timestamp_millis_opt(3_000).single().unwrap(),
    )
    .unwrap() else {
        panic!("expected market envelope");
    };
    let wire = envelope.into_wire();
    assert_eq!(wire["data"]["coverage"], "UNKNOWN");
    assert_eq!(wire["data"]["sampling"], "SOURCE_BOUNDED");
    assert_eq!(wire["data"]["items"].as_array().unwrap().len(), 2);
}

#[test]
fn data_layer_adapter_rejects_profile_venue_and_non_decimal_drift() {
    let request = ManagerExtensionRequest::market_latest("BINANCE", "BTCUSDT").unwrap();
    let raw = br#"{"symbol":"BTCUSDT","market":"spot","snapshot":{"symbol":"BTCUSDT","market":"spot","price":1,"event_time":1788500000000}}"#;
    assert!(adapt_data_layer_market_response_for_profile(
        &request,
        raw,
        "PAPER_BINANCE_USDM",
        Utc::now(),
    )
    .is_err());
    assert!(adapt_data_layer_market_response_for_profile(
        &request,
        br#"{"symbol":"BTCUSDT","market":"usdm","snapshot":{"symbol":"BTCUSDT","market":"usdm","price":true,"event_time":1788500000000}}"#,
        "PAPER_BINANCE_USDM",
        Utc::now(),
    )
    .is_err());
    assert!(adapt_data_layer_market_response_for_profile(
        &request,
        br#"{"symbol":"BTCUSDT","market":"usdm","snapshot":{"symbol":"BTCUSDT","market":"usdm","price":"1","event_time":1788500000000}}"#,
        "PAPER_DNSE_VNM",
        Utc::now(),
    )
    .is_err());
}

const PUBLICATION_PROFILE: &str = "PAPER_OKX_SWAP";

fn publication_envelope() -> Value {
    let digest = format!("sha256:{}", "d".repeat(64));
    serde_json::json!({
        "contract_revision": MANAGER_PUBLICATION_CONTRACT_REVISION,
        "authority": "EXECUTION_CELL",
        "profile_id": PUBLICATION_PROFILE,
        "availability": "AVAILABLE",
        "catalogue_sha256": format!("sha256:{}", "a".repeat(64)),
        "schema_version": "trading-system.portal-execution.manager-publication-envelope.v1",
        "freshness": "FRESH",
        "completeness": "COMPLETE",
        "as_of_ms": 1_795_680_900_000_i64,
        "data": {
            "document": {
                "schema_version": "trading-system.manager-publication.v1",
                "profile_id": PUBLICATION_PROFILE,
                "seals": {
                    "catalogue_sha256": "a".repeat(64),
                    "profile_sha256": "b".repeat(64),
                    "field_policy_sha256": "c".repeat(64)
                },
                "cut": {"as_of_ms": 1_795_680_900_000_i64},
                "quality": {"completeness": "COMPLETE", "freshness": "FRESH", "reasons": []},
                "census": {"tuples": []},
                "facts": []
            },
            "page": {
                "page_index": 0,
                "page_count": 1,
                "page_digest": digest,
                "document_digest": digest,
                "publication_revision": digest,
                "cut_token": {"as_of_ms": 1_795_680_900_000_i64, "source_set_digest": digest}
            }
        }
    })
}

fn decode_publication(value: &Value) -> Result<ManagerExtensionRead, ExtensionContractError> {
    decode_extension_success_for_profile(
        &ManagerExtensionRequest::publication(),
        value.to_string().as_bytes(),
        PUBLICATION_PROFILE,
    )
}

#[test]
fn publication_is_a_fixed_argument_free_operation() {
    let request = ManagerExtensionRequest::publication();
    let blueprint = request.blueprint();
    assert_eq!(blueprint.path(), "/portal/execution/v2/manager/publication");
    assert!(blueprint.query().is_empty());
    assert_eq!(
        request.expected_contract_revision(),
        "trading-system.portal-execution.manager-publication.v1"
    );
    assert_eq!(request.maximum_response_bytes(), 1_048_576);
    assert_eq!(request.data_layer_blueprint(), request.blueprint());
}

#[test]
fn publication_envelope_is_relayed_unchanged_when_exact() {
    let envelope = publication_envelope();
    let ManagerExtensionRead::Publication(read) = decode_publication(&envelope).unwrap() else {
        panic!("expected a publication read");
    };
    assert_eq!(read.wire(), &envelope);
    // Compact bytes of the relayed value equal the input compact bytes (Core's byte check).
    assert_eq!(
        serde_json::to_vec(&read.into_wire()).unwrap(),
        serde_json::to_vec(&envelope).unwrap()
    );
}

#[test]
fn publication_refuses_identity_shape_digest_and_binding_drift() {
    type Mutation = fn(&mut Value);
    let cases: [(&str, Mutation); 14] = [
        ("foreign profile", |v| {
            v["profile_id"] = "PAPER_BINANCE_USDM".into();
        }),
        ("document profile", |v| {
            v["data"]["document"]["profile_id"] = "PAPER_BINANCE_USDM".into();
        }),
        ("extra envelope key", |v| v["extra"] = "x".into()),
        ("missing catalogue", |v| {
            v.as_object_mut().unwrap().remove("catalogue_sha256");
        }),
        ("unprefixed catalogue", |v| {
            v["catalogue_sha256"] = "a".repeat(64).into();
        }),
        ("uppercase catalogue", |v| {
            v["catalogue_sha256"] = format!("sha256:{}", "A".repeat(64)).into();
        }),
        ("seal mismatch", |v| {
            v["data"]["document"]["seals"]["catalogue_sha256"] = "e".repeat(64).into();
        }),
        ("as_of mismatch", |v| v["as_of_ms"] = 1_i64.into()),
        ("freshness mismatch", |v| v["freshness"] = "STALE".into()),
        ("completeness mismatch", |v| {
            v["completeness"] = "PARTIAL".into();
        }),
        ("two pages", |v| v["data"]["page"]["page_count"] = 2.into()),
        ("digest mismatch", |v| {
            v["data"]["page"]["page_digest"] = format!("sha256:{}", "e".repeat(64)).into();
        }),
        ("extra data key", |v| v["data"]["precomputed"] = Value::Null),
        ("wrong document schema", |v| {
            v["data"]["document"]["schema_version"] = "other".into();
        }),
    ];
    for (name, mutate) in cases {
        let mut value = publication_envelope();
        mutate(&mut value);
        assert!(
            decode_publication(&value).is_err(),
            "{name} must be refused"
        );
    }
}

#[test]
fn publication_above_the_single_page_cap_is_a_typed_error() {
    let mut value = publication_envelope();
    value["data"]["document"]["facts"] = Value::Array(vec![Value::String(
        "x".repeat(MANAGER_PUBLICATION_MAXIMUM_DATA_BYTES),
    )]);
    assert_eq!(
        decode_publication(&value).unwrap_err(),
        ExtensionContractError::PublicationTooLarge
    );
    // Exactly at the cap is accepted: data compact bytes == cap.
    let mut value = publication_envelope();
    let baseline = serde_json::to_vec(&value["data"]).unwrap().len();
    let filler = MANAGER_PUBLICATION_MAXIMUM_DATA_BYTES - baseline - 2;
    value["data"]["document"]["facts"] = Value::Array(vec![Value::String("x".repeat(filler))]);
    assert_eq!(
        serde_json::to_vec(&value["data"]).unwrap().len(),
        MANAGER_PUBLICATION_MAXIMUM_DATA_BYTES
    );
    assert!(decode_publication(&value).is_ok());
}

#[test]
fn publication_duplicate_keys_are_refused() {
    let raw = publication_envelope().to_string().replacen(
        "\"profile_id\":",
        "\"profile_id\":\"FOREIGN\",\"profile_id\":",
        1,
    );
    assert!(matches!(
        decode_extension_success_for_profile(
            &ManagerExtensionRequest::publication(),
            raw.as_bytes(),
            PUBLICATION_PROFILE
        ),
        Err(ExtensionContractError::InvalidJson)
    ));
}

/// Optional real-path check (not run in CI): `PUBLICATION_SAMPLE_PATH` points
/// at a TS producer page (`{document, page}`, canonical bytes). The test wraps
/// it in the envelope, decodes it, and proves the relayed compact bytes equal
/// the original data bytes.
#[test]
#[ignore = "needs PUBLICATION_SAMPLE_PATH"]
fn real_producer_sample_round_trips_byte_for_byte() {
    let path = std::env::var("PUBLICATION_SAMPLE_PATH").expect("PUBLICATION_SAMPLE_PATH");
    let raw = std::fs::read(path).expect("sample");
    let page: Value = serde_json::from_slice(&raw).expect("sample json");
    let mut envelope = publication_envelope();
    let seals = page["document"]["seals"]["catalogue_sha256"]
        .as_str()
        .expect("seal")
        .to_owned();
    envelope["catalogue_sha256"] = format!("sha256:{seals}").into();
    envelope["as_of_ms"] = page["document"]["cut"]["as_of_ms"].clone();
    envelope["data"] = page;
    let ManagerExtensionRead::Publication(read) = decode_publication(&envelope).unwrap() else {
        panic!("expected a publication read");
    };
    let relayed = serde_json::to_vec(&read.wire()["data"]).unwrap();
    assert_eq!(
        relayed, raw,
        "Edge compact bytes must equal the producer bytes"
    );
}

/// Optional real-path check (not run in CI): `PUBLICATION_FACADE_DIR` points at
/// the exact HTTP bodies a real TS facade answered (`facade_response_200.json`
/// and the three `facade_response_503_*.json`). The 200 body must decode and be
/// relayed with identical compact bytes; every 503 must decode as a typed
/// unavailable with the TS reason code.
#[test]
#[ignore = "needs PUBLICATION_FACADE_DIR"]
fn real_facade_responses_decode_and_relay_byte_for_byte() {
    let dir = std::path::PathBuf::from(std::env::var("PUBLICATION_FACADE_DIR").expect("dir"));
    let raw = std::fs::read(dir.join("facade_response_200.json")).expect("200 body");
    let request = ManagerExtensionRequest::publication();
    let ManagerExtensionRead::Publication(read) =
        decode_extension_success_for_profile(&request, &raw, PUBLICATION_PROFILE).expect("200")
    else {
        panic!("expected a publication read");
    };
    assert_eq!(
        serde_json::to_vec(&read.into_wire()).unwrap(),
        raw,
        "Edge compact bytes must equal the facade bytes"
    );
    for (file, reason) in [
        (
            "facade_response_503_size_bound.json",
            "PUBLICATION_SIZE_BOUND",
        ),
        (
            "facade_response_503_not_qualified.json",
            "PUBLICATION_NOT_QUALIFIED",
        ),
        (
            "facade_response_503_source_route_absent.json",
            "PUBLICATION_SOURCE_ROUTE_ABSENT",
        ),
    ] {
        let body = std::fs::read(dir.join(file)).expect("503 body");
        let unavailable = decode_extension_unavailable_for_profile(&body, PUBLICATION_PROFILE)
            .unwrap_or_else(|error| panic!("{file}: {error}"));
        assert_eq!(unavailable.reason_code, reason, "{file}");
    }
}
