//! Milestone 1 Sweettest: real conductor, real WASM, real zome calls.
//!
//! Requires the DNA bundle to be built first (`npm run build:happ`), which is
//! what `npm test` does before `cargo test`.

use holochain::prelude::*;
use holochain::sweettest::*;
use site_builder::runtime::{PingInput, PingOutput, MAX_PING_MESSAGE_BYTES};
use std::path::Path;

async fn load_dna() -> DnaFile {
    let dna_path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../workdir/site_builder.dna");
    SweetDnaFile::from_bundle(&dna_path)
        .await
        .expect("DNA bundle missing: run `npm run build:happ` first")
}

#[tokio::test(flavor = "multi_thread")]
async fn ping_round_trip_returns_caller_identity() {
    let mut conductor = SweetConductor::standard().await;
    let dna_file = load_dna().await;
    let expected_dna_hash = dna_file.dna_hash().clone();
    let app = conductor.setup_app("m1-ping", &[dna_file]).await.unwrap();
    let cell = &app.cells()[0];
    let zome = cell.zome("site_builder");

    let out: PingOutput = conductor
        .call(
            &zome,
            "ping",
            PingInput {
                message: "hello, conductor".into(),
            },
        )
        .await;

    assert_eq!(out.message, "hello, conductor");
    assert_eq!(&out.agent_pub_key, cell.agent_pubkey());
    assert_eq!(out.dna_hash, expected_dna_hash);
    assert_eq!(out.dna_name, "site_builder");
}

#[tokio::test(flavor = "multi_thread")]
async fn ping_rejects_oversized_message_with_typed_error() {
    let mut conductor = SweetConductor::standard().await;
    let app = conductor
        .setup_app("m1-ping", &[load_dna().await])
        .await
        .unwrap();
    let zome = app.cells()[0].zome("site_builder");

    let result: Result<PingOutput, _> = conductor
        .call_fallible(
            &zome,
            "ping",
            PingInput {
                message: "x".repeat(MAX_PING_MESSAGE_BYTES + 1),
            },
        )
        .await;

    let err = result.expect_err("oversized message must be rejected");
    assert!(
        format!("{err:?}").contains("OVERSIZED"),
        "unexpected error: {err:?}"
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn ping_works_after_conductor_restart() {
    let mut conductor = SweetConductor::standard().await;
    let app = conductor
        .setup_app("m1-ping", &[load_dna().await])
        .await
        .unwrap();
    let cell = app.cells()[0].clone();
    let zome = cell.zome("site_builder");

    let before: PingOutput = conductor
        .call(
            &zome,
            "ping",
            PingInput {
                message: "before".into(),
            },
        )
        .await;

    conductor.shutdown().await;
    conductor.startup().await;

    let after: PingOutput = conductor
        .call(
            &zome,
            "ping",
            PingInput {
                message: "after".into(),
            },
        )
        .await;

    // Same persisted agent and DNA after restart from the same data directory.
    assert_eq!(before.agent_pub_key, after.agent_pub_key);
    assert_eq!(before.dna_hash, after.dna_hash);
}

/// Revoking a capability grant commits a `Delete` of the CapGrant entry, which
/// passes through this DNA's `validate`. The scaffold's placeholder validation
/// rejected every delete, which made scoped session grants unrevocable.
#[tokio::test(flavor = "multi_thread")]
async fn author_can_revoke_own_scoped_capability_grant() {
    let mut conductor = SweetConductor::standard().await;
    let app = conductor
        .setup_app("m1-revoke", &[load_dna().await])
        .await
        .unwrap();
    let cell_id = app.cells()[0].cell_id().clone();
    let handle = conductor.raw_handle();

    let functions = GrantedFunctions::Listed(
        [(ZomeName::from("site_builder"), FunctionName::from("ping"))]
            .into_iter()
            .collect(),
    );
    let grant_hash = handle
        .grant_zome_call_capability(GrantZomeCallCapabilityPayload {
            cell_id: cell_id.clone(),
            cap_grant: GrantZomeCallCapabilityGrant {
                tag: "m1-sweettest-session".into(),
                constraint: GrantConstraint::Assigned {
                    secret: CapSecret::from([7u8; CAP_SECRET_BYTES]),
                    assignees: [cell_id.agent_pubkey().clone()].into_iter().collect(),
                },
                grant: ZomeCallGrant { functions },
            },
        })
        .await
        .expect("grant should be committed");

    handle
        .revoke_zome_call_capability(cell_id, grant_hash)
        .await
        .expect("author must be able to revoke their own capability grant");
}
