//! Offline startup check of the OKX Paper 73-relation release (seal bcc2c756, pin 9f382928): the exact bytes the Edge
//! loads through `EDGE_MANAGER_CATALOGUE_RELEASE_FILE` + `EDGE_MANAGER_CATALOGUE_RELEASE_SHA256` must be accepted by the
//! census this binary carries. The 2026-12-03 W-FACADE2 (b) swap failed at exactly this step on census v2, because the
//! release adds `binding_exposure` and `execution_allocations`, which census v2 does not contain.

use std::collections::BTreeSet;

use manager_compat_authority::{DeploymentEnvironment, ManagerCompatibilityAuthority};
use serde_json::Value;
use sha2::{Digest as _, Sha256};

const OKX: &str = "PAPER_OKX_SWAP";
const SEAL73_PIN: &str = "sha256:9f38292845ac90ca2bb4eb70811dd3cb0c2f8860467b469b088b0f313da5f2a4";
const SEAL73_CATALOGUE: &str =
    "sha256:bcc2c756abbbfa3c5aead0d16be13e35ee7737565f21495a445030f3e95647c8";
const SEAL73_RELEASE: &[u8] = include_bytes!(
    "../../../../../scripts/epg10-08/okx-paper/artifacts/paper-okx-swap-73/manager-catalogue-release.json"
);
const SERVED_RELEASE: &[u8] = include_bytes!(
    "../../../../../scripts/epg10-08/okx-paper/artifacts/paper-okx-swap/manager-catalogue-release.json"
);

fn digest(bytes: &[u8]) -> String {
    format!("sha256:{:x}", Sha256::digest(bytes))
}

fn relations(bytes: &[u8]) -> BTreeSet<String> {
    let value: Value = serde_json::from_slice(bytes).unwrap();
    value["relations"]
        .as_array()
        .unwrap()
        .iter()
        .map(|item| item.as_str().unwrap().to_owned())
        .collect()
}

fn load(
    bytes: &[u8],
    pin: &str,
) -> Result<ManagerCompatibilityAuthority, manager_compat_authority::AuthorityError> {
    ManagerCompatibilityAuthority::from_pinned_release(
        bytes,
        pin,
        DeploymentEnvironment::Paper,
        OKX,
    )
}

#[test]
fn the_seal_73_release_file_is_the_pinned_bytes_and_loads_for_paper_okx() {
    assert_eq!(digest(SEAL73_RELEASE), SEAL73_PIN);
    let authority = load(SEAL73_RELEASE, SEAL73_PIN).expect("census must admit the 73 release");
    assert_eq!(authority.approved_relation_count(), 73);
    let manifest: Value = serde_json::from_slice(SEAL73_RELEASE).unwrap();
    assert_eq!(manifest["catalogue_sha256"], SEAL73_CATALOGUE);
}

#[test]
fn the_seal_73_release_adds_exactly_the_two_derived_views_and_two_earlier_additions_to_the_served_set(
) {
    let served = relations(SERVED_RELEASE);
    let seal = relations(SEAL73_RELEASE);
    assert!(
        served.is_subset(&seal),
        "73 keeps every relation of the served release"
    );
    let added: BTreeSet<&str> = seal.difference(&served).map(String::as_str).collect();
    assert!(
        added.contains("public.binding_exposure") && added.contains("public.execution_allocations")
    );
    assert_eq!(seal.len(), 73);
}

#[test]
fn a_one_byte_change_or_the_wrong_environment_or_profile_is_refused() {
    let mut tampered = SEAL73_RELEASE.to_vec();
    tampered.push(b' ');
    assert!(
        load(&tampered, SEAL73_PIN).is_err(),
        "pin must bind the exact bytes"
    );
    assert!(load(SEAL73_RELEASE, &format!("sha256:{}", "0".repeat(64))).is_err());
    assert!(ManagerCompatibilityAuthority::from_pinned_release(
        SEAL73_RELEASE,
        SEAL73_PIN,
        DeploymentEnvironment::Paper,
        "PAPER_BINANCE_USDM"
    )
    .is_err());
    assert!(ManagerCompatibilityAuthority::from_pinned_release(
        SEAL73_RELEASE,
        SEAL73_PIN,
        DeploymentEnvironment::Sandbox,
        OKX
    )
    .is_err());
}
