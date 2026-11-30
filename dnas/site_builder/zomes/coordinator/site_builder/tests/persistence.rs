//! Milestone 3 Sweettest: private persistence against a real conductor and real
//! WASM. Requires `npm run build:happ` (builds the DNA and the test-only
//! `site_builder_testkit` coordinator WASM).
//!
//! The testkit coordinator is attached next to the production coordinator. It
//! can commit entries directly (bypassing the production coordinator), so the
//! tests below that use `forge_*` prove the INTEGRITY rules on their own.

use holochain::prelude::*;
use holochain::sweettest::*;
use sha2::{Digest, Sha256};
use site_builder::assets::{AssetData, AssetMeta, GetAssetInput, PutAssetInput};
use site_builder::drafts::*;
use site_builder_integrity::*;
use site_builder_testkit::{ForgeUpdate, ProbeRecord};
use std::path::{Path, PathBuf};
use std::time::Duration;

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../..")
}

async fn bundle_dna() -> DnaFile {
    SweetDnaFile::from_bundle(&repo_root().join("dnas/site_builder/workdir/site_builder.dna"))
        .await
        .expect("DNA bundle missing: run `npm run build:happ` first")
}

/// The shipped DNA plus the test-only coordinator. Same DNA hash (coordinators
/// are not part of it); asserted in `testkit_does_not_change_the_dna_hash`.
async fn dna_with_testkit() -> DnaFile {
    let mut dna = bundle_dna().await;
    let path = repo_root().join("target/wasm32-unknown-unknown/release/site_builder_testkit.wasm");
    let wasm = DnaWasm::from(
        std::fs::read(&path).expect("testkit WASM missing: run `npm run build:zomes`"),
    );
    let hash = DnaWasmHashed::from_content(wasm.clone()).await.into_hash();
    let def = CoordinatorZomeDef::from(ZomeDef::Wasm(WasmZomeDef::new(
        hash,
        Some(vec!["site_builder_integrity".into()]),
    )));
    dna.update_coordinators(vec![("site_builder_testkit".into(), def)], vec![wasm])
        .await
        .unwrap();
    dna
}

struct One {
    conductor: SweetConductor,
    cell: SweetCell,
}

impl One {
    async fn new() -> Self {
        let mut conductor = SweetConductor::standard().await;
        let app = conductor
            .setup_app("m3", &[dna_with_testkit().await])
            .await
            .unwrap();
        let cell = app.cells()[0].clone();
        Self { conductor, cell }
    }
    fn app(&self) -> SweetZome {
        self.cell.zome("site_builder")
    }
    fn kit(&self) -> SweetZome {
        self.cell.zome("site_builder_testkit")
    }
    async fn call<I, O>(&self, f: &str, i: I) -> O
    where
        I: serde::Serialize + std::fmt::Debug,
        O: serde::de::DeserializeOwned + std::fmt::Debug,
    {
        self.conductor.call(&self.app(), f, i).await
    }
    /// Debug text of a failed call (test assertions only; never shown to people).
    async fn err<I, O>(&self, zome: SweetZome, f: &str, i: I) -> String
    where
        I: serde::Serialize + std::fmt::Debug,
        O: serde::de::DeserializeOwned + std::fmt::Debug,
    {
        match self.conductor.call_fallible::<I, O>(&zome, f, i).await {
            Ok(v) => panic!("{f} unexpectedly succeeded: {v:?}"),
            Err(e) => format!("{e:?}"),
        }
    }
    async fn chain_length(&self) -> u32 {
        self.conductor.call(&self.kit(), "chain_length", ()).await
    }
}

const SITE_A: &str = "7f1c2b8e-4d3a-4f6b-9a2e-1c0d9e8f7a6b";
const SITE_B: &str = "0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d";

fn op(n: u8) -> String {
    format!("op{:0>20}", n)
}

fn img_component(sha: &[u8; 32]) -> String {
    format!(
        r#"{{"type":"ow-image","attributes":{{"data-ow":"image","role":"img","aria-label":"Photo","data-asset":"{}"}}}}"#,
        hex(sha)
    )
}

/// A valid openweb-project/1 document with one heading and optional images.
fn project(text: &str, images: &[[u8; 32]]) -> String {
    let mut parts = vec![format!(
        r#"{{"type":"ow-heading","tagName":"h1","components":[{{"type":"textnode","content":"{text}"}}]}}"#
    )];
    parts.extend(images.iter().map(img_component));
    format!(
        r#"{{"assets":[],"styles":[],"pages":[{{"frames":[{{"component":{{"type":"wrapper","components":[{}]}}}}],"type":"main"}}],"symbols":[],"dataSources":[]}}"#,
        parts.join(",")
    )
}

fn fixture(name: &str) -> Vec<u8> {
    std::fs::read(repo_root().join("ui/tests/fixtures/images").join(name)).unwrap()
}

fn sha(data: &[u8]) -> [u8; 32] {
    Sha256::digest(data).into()
}

fn put_input(name: &str, mime: &str) -> PutAssetInput {
    let data = fixture(name);
    PutAssetInput {
        mime: mime.into(),
        sha256: sha(&data).to_vec(),
        data,
    }
}

async fn create(t: &One, site_id: &str, name: &str) -> SiteSummary {
    let out: CreateSiteOutput = t
        .call(
            "create_site",
            CreateSiteInput {
                site_id: site_id.into(),
                name: name.into(),
                first: None,
            },
        )
        .await;
    out.summary
}

async fn save(
    t: &One,
    site: &ActionHash,
    parent: Option<ActionHash>,
    text: &str,
    op_id: String,
) -> SaveOutput {
    t.call(
        "save_revision",
        SaveRevisionInput {
            site: site.clone(),
            expected_parent: parent,
            name: "Bakery".into(),
            project_json: project(text, &[]),
            assets: vec![],
            op_id,
        },
    )
    .await
}

fn valid_revision(site: &ActionHash, parent: Option<ActionHash>, text: &str) -> DraftRevision {
    DraftRevision {
        schema_version: SCHEMA_VERSION,
        site: site.clone(),
        parent,
        name: "Forged".into(),
        project_json: project(text, &[]),
        assets: vec![],
        restored_from: None,
        op_id: op(99),
    }
}

// ---------------------------------------------------------------------------

#[tokio::test(flavor = "multi_thread")]
async fn testkit_does_not_change_the_dna_hash() {
    assert_eq!(
        bundle_dna().await.dna_hash(),
        dna_with_testkit().await.dna_hash()
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn create_list_get_sites_from_own_chain() {
    let t = One::new().await;
    let sites: Vec<SiteSummary> = t.call("list_sites", ()).await;
    assert!(sites.is_empty());

    let a = create(&t, SITE_A, "Bakery").await;
    let b = create(&t, SITE_B, "Choir").await;
    assert_eq!(
        (a.name.as_str(), a.revision_count, a.latest_revision.clone()),
        ("Bakery", 0, None)
    );

    // Idempotent by site_id: a repeated create returns the same site, writes nothing.
    let len = t.chain_length().await;
    let again: CreateSiteOutput = t
        .call(
            "create_site",
            CreateSiteInput {
                site_id: SITE_A.into(),
                name: "Other".into(),
                first: None,
            },
        )
        .await;
    assert!(!again.created);
    assert_eq!(again.summary.site, a.site);
    assert_eq!(t.chain_length().await, len);

    let sites: Vec<SiteSummary> = t.call("list_sites", ()).await;
    assert_eq!(sites.len(), 2);
    assert!(sites.iter().any(|s| s.site == b.site && s.name == "Choir"));
    let got: SiteSummary = t
        .call(
            "get_site",
            SiteInput {
                site: a.site.clone(),
            },
        )
        .await;
    assert_eq!(got, a);

    // The SiteDraft is committed with private visibility. (The author's own
    // reads return its content; the two-agent test proves peers cannot.)
    let rec = t
        .conductor
        .call::<_, ProbeRecord>(&t.kit(), "probe_get_record", a.site.clone())
        .await;
    assert!(rec.found && rec.private, "{rec:?}");
}

#[tokio::test(flavor = "multi_thread")]
async fn create_site_with_first_revision_is_atomic() {
    let t = One::new().await;
    let out: CreateSiteOutput = t
        .call(
            "create_site",
            CreateSiteInput {
                site_id: SITE_A.into(),
                name: "Bakery".into(),
                first: Some(FirstRevisionInput {
                    project_json: project("Hello", &[]),
                    assets: vec![],
                    op_id: op(1),
                }),
            },
        )
        .await;
    assert!(out.created);
    assert_eq!(out.summary.revision_count, 1);
    let loaded: RevisionContent = t
        .call(
            "load_revision",
            LoadRevisionInput {
                site: out.summary.site.clone(),
                revision: None,
            },
        )
        .await;
    assert_eq!(loaded.project_json, project("Hello", &[]));
    assert_eq!(loaded.meta.parent, None);

    // A failing first revision leaves no SiteDraft behind (one atomic commit).
    let len = t.chain_length().await;
    let e = t
        .err::<_, CreateSiteOutput>(
            t.app(),
            "create_site",
            CreateSiteInput {
                site_id: SITE_B.into(),
                name: "Bad".into(),
                first: Some(FirstRevisionInput {
                    project_json: "[]".into(),
                    assets: vec![],
                    op_id: op(2),
                }),
            },
        )
        .await;
    assert!(e.contains("INVALID"), "{e}");
    assert_eq!(t.chain_length().await, len);
}

#[tokio::test(flavor = "multi_thread")]
async fn save_list_load_revisions_and_skip_redundant_saves() {
    let t = One::new().await;
    let site = create(&t, SITE_A, "Bakery").await.site;
    let r1 = save(&t, &site, None, "One", op(1)).await;
    assert_eq!(r1.status, SaveStatus::Created);
    let r2 = save(&t, &site, Some(r1.revision.revision.clone()), "Two", op(2)).await;
    assert_eq!(r2.status, SaveStatus::Created);
    assert_eq!(r2.revision.parent, Some(r1.revision.revision.clone()));

    // Unchanged content: no new revision, nothing written.
    let len = t.chain_length().await;
    let same = save(&t, &site, Some(r2.revision.revision.clone()), "Two", op(3)).await;
    assert_eq!(same.status, SaveStatus::Unchanged);
    assert_eq!(same.revision.revision, r2.revision.revision);
    assert_eq!(t.chain_length().await, len);

    let history: Vec<RevisionMeta> = t
        .call("list_revisions", SiteInput { site: site.clone() })
        .await;
    assert_eq!(
        history
            .iter()
            .map(|m| m.revision.clone())
            .collect::<Vec<_>>(),
        vec![r2.revision.revision.clone(), r1.revision.revision.clone()]
    );
    let old: RevisionContent = t
        .call(
            "load_revision",
            LoadRevisionInput {
                site: site.clone(),
                revision: Some(r1.revision.revision.clone()),
            },
        )
        .await;
    assert_eq!(old.project_json, project("One", &[]));
    let latest: RevisionContent = t
        .call(
            "load_revision",
            LoadRevisionInput {
                site: site.clone(),
                revision: None,
            },
        )
        .await;
    assert_eq!(latest.project_json, project("Two", &[]));

    let summary: SiteSummary = t.call("get_site", SiteInput { site }).await;
    assert_eq!(summary.revision_count, 2);
    assert_eq!(summary.latest_revision, Some(r2.revision.revision));
}

#[tokio::test(flavor = "multi_thread")]
async fn rename_is_a_new_revision_and_history_keeps_old_names() {
    let t = One::new().await;
    let site = create(&t, SITE_A, "Bakery").await.site;
    let r1 = save(&t, &site, None, "Same", op(1)).await;
    let renamed: SaveOutput = t
        .call(
            "save_revision",
            SaveRevisionInput {
                site: site.clone(),
                expected_parent: Some(r1.revision.revision.clone()),
                name: "Corner Bakery".into(),
                project_json: project("Same", &[]),
                assets: vec![],
                op_id: op(2),
            },
        )
        .await;
    assert_eq!(renamed.status, SaveStatus::Created);
    let s: SiteSummary = t.call("get_site", SiteInput { site: site.clone() }).await;
    assert_eq!(s.name, "Corner Bakery");
    let h: Vec<RevisionMeta> = t.call("list_revisions", SiteInput { site }).await;
    assert_eq!(
        h.iter().map(|m| m.name.as_str()).collect::<Vec<_>>(),
        ["Corner Bakery", "Bakery"]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn malformed_revisions_are_rejected_by_coordinator_and_integrity() {
    let t = One::new().await;
    let site = create(&t, SITE_A, "Bakery").await.site;
    let len = t.chain_length().await;
    let bad = |json: &str, name: &str, op_id: &str| SaveRevisionInput {
        site: site.clone(),
        expected_parent: None,
        name: name.into(),
        project_json: json.into(),
        assets: vec![],
        op_id: op_id.into(),
    };
    for input in [
        bad("[]", "Ok", &op(1)),
        bad("not json", "Ok", &op(1)),
        bad(r#"{"pages":[{}],"script":"x"}"#, "Ok", &op(1)),
        bad(r#"{"pages":[{},{}]}"#, "Ok", &op(1)),
        bad(&project("x", &[[7; 32]]), "Ok", &op(1)), // dangling image reference
        bad(&project("x", &[]), "", &op(1)),
        bad(&project("x", &[]), "bad\u{202e}name", &op(1)),
        bad(&project("x", &[]), &"n".repeat(121), &op(1)),
        bad(&project("x", &[]), "Ok", "short"),
    ] {
        let e = t
            .err::<_, SaveOutput>(t.app(), "save_revision", input)
            .await;
        assert!(e.contains("INVALID"), "{e}");
    }
    let e = t
        .err::<_, CreateSiteOutput>(
            t.app(),
            "create_site",
            CreateSiteInput {
                site_id: "not-a-uuid".into(),
                name: "x".into(),
                first: None,
            },
        )
        .await;
    assert!(e.contains("INVALID"), "{e}");
    assert_eq!(t.chain_length().await, len, "nothing may be written");

    // Integrity alone (forged commits that bypass the coordinator).
    let mut v2 = valid_revision(&site, None, "x");
    v2.schema_version = 2;
    let mut not_json = valid_revision(&site, None, "x");
    not_json.project_json = "{".into();
    let mut dangling = valid_revision(&site, None, "x");
    dangling.project_json = project("x", &[[9; 32]]);
    let mut bad_op = valid_revision(&site, None, "x");
    bad_op.op_id = "!".into();
    for r in [v2, not_json, dangling, bad_op] {
        let e = t.err::<_, ActionHash>(t.kit(), "forge_revision", r).await;
        assert!(e.contains("InvalidCommit") || e.contains("Invalid"), "{e}");
    }
    let e = t
        .err::<_, ActionHash>(
            t.kit(),
            "forge_site_draft",
            SiteDraft {
                schema_version: 9,
                site_id: SITE_B.into(),
                name: "x".into(),
            },
        )
        .await;
    assert!(e.contains("schema_version"), "{e}");
    assert_eq!(t.chain_length().await, len);
}

#[tokio::test(flavor = "multi_thread")]
async fn oversized_revisions_and_assets_are_rejected() {
    let t = One::new().await;
    let site = create(&t, SITE_A, "Bakery").await.site;
    let filler = "x".repeat(MAX_PROJECT_JSON_BYTES);
    let big = project(&filler, &[]);
    assert!(big.len() > MAX_PROJECT_JSON_BYTES);
    let e = t
        .err::<_, SaveOutput>(
            t.app(),
            "save_revision",
            SaveRevisionInput {
                site: site.clone(),
                expected_parent: None,
                name: "x".into(),
                project_json: big.clone(),
                assets: vec![],
                op_id: op(1),
            },
        )
        .await;
    assert!(e.contains("OVERSIZED"), "{e}");
    let mut forged = valid_revision(&site, None, "x");
    forged.project_json = big;
    let e = t
        .err::<_, ActionHash>(t.kit(), "forge_revision", forged)
        .await;
    assert!(e.contains("OVERSIZED"), "{e}");

    // Exactly at the limit is accepted.
    let exact = {
        let base = project("", &[]).len();
        project(&"y".repeat(MAX_PROJECT_JSON_BYTES - base), &[])
    };
    assert_eq!(exact.len(), MAX_PROJECT_JSON_BYTES);
    let ok: SaveOutput = t
        .call(
            "save_revision",
            SaveRevisionInput {
                site,
                expected_parent: None,
                name: "x".into(),
                project_json: exact,
                assets: vec![],
                op_id: op(2),
            },
        )
        .await;
    assert_eq!(ok.status, SaveStatus::Created);

    let e = t
        .err::<_, AssetMeta>(
            t.app(),
            "put_asset",
            put_input("oversized-noise.png", "image/png"),
        )
        .await;
    assert!(e.contains("OVERSIZED"), "{e}");
}

#[tokio::test(flavor = "multi_thread")]
async fn invalid_parent_references_are_rejected() {
    let t = One::new().await;
    let site = create(&t, SITE_A, "Bakery").await.site;
    let r1 = save(&t, &site, None, "One", op(1)).await.revision.revision;

    // Parent of the wrong type (the SiteDraft itself).
    let e = t
        .err::<_, ActionHash>(
            t.kit(),
            "forge_revision",
            valid_revision(&site, Some(site.clone()), "x"),
        )
        .await;
    assert!(e.contains("parent is not a DraftRevision"), "{e}");
    // Site of the wrong type (a revision).
    let e = t
        .err::<_, ActionHash>(t.kit(), "forge_revision", valid_revision(&r1, None, "x"))
        .await;
    assert!(e.contains("site is not a SiteDraft"), "{e}");
    // Parent that does not exist anywhere: unresolvable dependency, nothing written.
    let len = t.chain_length().await;
    let ghost = ActionHash::from_raw_36(vec![3; 36]);
    let r = t
        .conductor
        .call_fallible::<_, ActionHash>(
            &t.kit(),
            "forge_revision",
            valid_revision(&site, Some(ghost), "x"),
        )
        .await;
    assert!(r.is_err());
    assert_eq!(t.chain_length().await, len);
    // The production coordinator never writes an unknown parent: STALE.
    let e = t
        .err::<_, SaveOutput>(
            t.app(),
            "save_revision",
            SaveRevisionInput {
                site: site.clone(),
                expected_parent: Some(site.clone()),
                name: "x".into(),
                project_json: project("x", &[]),
                assets: vec![],
                op_id: op(2),
            },
        )
        .await;
    assert!(e.contains("STALE"), "{e}");
}

#[tokio::test(flavor = "multi_thread")]
async fn cross_project_references_are_rejected() {
    let t = One::new().await;
    let a = create(&t, SITE_A, "A").await.site;
    let b = create(&t, SITE_B, "B").await.site;
    let ra = save(&t, &a, None, "A1", op(1)).await.revision.revision;
    let rb = save(&t, &b, None, "B1", op(2)).await.revision.revision;

    // Integrity: site B revision claiming site A's revision as its parent.
    let e = t
        .err::<_, ActionHash>(
            t.kit(),
            "forge_revision",
            valid_revision(&b, Some(ra.clone()), "x"),
        )
        .await;
    assert!(e.contains("parent belongs to a different website"), "{e}");
    let mut restored = valid_revision(&b, Some(rb.clone()), "x");
    restored.restored_from = Some(ra.clone());
    let e = t
        .err::<_, ActionHash>(t.kit(), "forge_revision", restored)
        .await;
    assert!(
        e.contains("restored_from belongs to a different website"),
        "{e}"
    );

    // Coordinator: A's revision is not a revision of B.
    let e = t
        .err::<_, RevisionContent>(
            t.app(),
            "load_revision",
            LoadRevisionInput {
                site: b.clone(),
                revision: Some(ra.clone()),
            },
        )
        .await;
    assert!(e.contains("NOT_FOUND"), "{e}");
    let e = t
        .err::<_, SaveOutput>(
            t.app(),
            "restore_revision",
            RestoreRevisionInput {
                site: b,
                revision: ra,
                expected_parent: Some(rb),
                op_id: op(3),
            },
        )
        .await;
    assert!(e.contains("NOT_FOUND"), "{e}");
}

#[tokio::test(flavor = "multi_thread")]
async fn stale_saves_are_rejected_and_idempotent_replays_write_nothing() {
    let t = One::new().await;
    let site = create(&t, SITE_A, "Bakery").await.site;
    let r1 = save(&t, &site, None, "One", op(1)).await.revision.revision;
    let _r2 = save(&t, &site, Some(r1.clone()), "Two", op(2)).await;

    // A second editor still on r1 tries to save: STALE, nothing written.
    let len = t.chain_length().await;
    let e = t
        .err::<_, SaveOutput>(
            t.app(),
            "save_revision",
            SaveRevisionInput {
                site: site.clone(),
                expected_parent: Some(r1.clone()),
                name: "Bakery".into(),
                project_json: project("Other window", &[]),
                assets: vec![],
                op_id: op(3),
            },
        )
        .await;
    assert!(e.contains("STALE"), "{e}");
    assert_eq!(t.chain_length().await, len);

    // Lost response: repeating the same op (same parent) returns the committed revision.
    let replay = save(&t, &site, Some(r1.clone()), "Two", op(2)).await;
    assert_eq!(replay.status, SaveStatus::Replayed);
    assert_eq!(t.chain_length().await, len);
    // Reusing an op_id for different content is refused.
    let e = t
        .err::<_, SaveOutput>(
            t.app(),
            "save_revision",
            SaveRevisionInput {
                site,
                expected_parent: Some(r1),
                name: "Bakery".into(),
                project_json: project("Changed", &[]),
                assets: vec![],
                op_id: op(2),
            },
        )
        .await;
    assert!(e.contains("op_id was already used"), "{e}");
}

/// Many writers race from the same parent. Strict chain-top ordering must let
/// exactly one commit; every other call fails (STALE or HeadMoved) and writes nothing.
#[tokio::test(flavor = "multi_thread")]
async fn concurrent_saves_from_the_same_parent_commit_exactly_once() {
    let t = One::new().await;
    let site = create(&t, SITE_A, "Bakery").await.site;
    let r1 = save(&t, &site, None, "Base", op(1)).await.revision.revision;
    let len = t.chain_length().await;

    let mut tasks = Vec::new();
    for i in 0..8u8 {
        let handle = t.conductor.sweet_handle();
        let zome = t.app();
        let input = SaveRevisionInput {
            site: site.clone(),
            expected_parent: Some(r1.clone()),
            name: "Bakery".into(),
            project_json: project(&format!("Window {i}"), &[]),
            assets: vec![],
            op_id: op(10 + i),
        };
        tasks.push(tokio::spawn(async move {
            handle
                .call_fallible::<_, SaveOutput>(&zome, "save_revision", input)
                .await
        }));
    }
    let mut created = 0;
    let mut rejected = Vec::new();
    for task in tasks {
        match task.await.unwrap() {
            Ok(out) => {
                assert_eq!(out.status, SaveStatus::Created);
                created += 1;
            }
            Err(e) => rejected.push(format!("{e:?}")),
        }
    }
    assert_eq!(created, 1, "exactly one concurrent save may commit");
    for e in &rejected {
        assert!(e.contains("STALE") || e.contains("HeadMoved"), "{e}");
    }
    let history: Vec<RevisionMeta> = t.call("list_revisions", SiteInput { site }).await;
    assert_eq!(history.len(), 2);
    assert_eq!(history[0].parent, Some(r1));
    assert_eq!(t.chain_length().await, len + 1);
    println!(
        "concurrency: 8 racing saves -> 1 created, {} rejected ({} STALE, {} HeadMoved)",
        rejected.len(),
        rejected.iter().filter(|e| e.contains("STALE")).count(),
        rejected.iter().filter(|e| e.contains("HeadMoved")).count()
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn assets_are_validated_deduplicated_and_bound_to_revisions() {
    let t = One::new().await;
    for (file, mime) in [
        ("landscape.png", "image/png"),
        ("landscape.jpg", "image/jpeg"),
        ("landscape.webp", "image/webp"),
        ("animated.gif", "image/gif"),
    ] {
        let m: AssetMeta = t.call("put_asset", put_input(file, mime)).await;
        assert_eq!(m.mime, mime);
        assert!(!m.deduplicated);
    }
    let png: AssetMeta = t
        .call("put_asset", put_input("landscape.png", "image/png"))
        .await;
    assert!(png.deduplicated, "identical bytes must deduplicate");
    assert_eq!((png.width, png.height), (320, 200));

    let len = t.chain_length().await;
    for _ in 0..3 {
        let again: AssetMeta = t
            .call("put_asset", put_input("landscape.png", "image/png"))
            .await;
        assert_eq!(again.blob, png.blob);
    }
    assert_eq!(
        t.chain_length().await,
        len,
        "deduplicated puts write nothing"
    );

    for (file, mime, code) in [
        ("vector.svg", "image/svg+xml", "UNSUPPORTED_MEDIA"),
        ("vector.svg", "image/png", "UNSUPPORTED_MEDIA"),
        ("html-named.png", "image/png", "UNSUPPORTED_MEDIA"),
        ("truncated.png", "image/png", "UNSUPPORTED_MEDIA"),
        ("polyglot-png-html.png", "image/png", "UNSUPPORTED_MEDIA"),
        ("huge-dimensions.png", "image/png", "UNSUPPORTED_MEDIA"),
        ("landscape.png", "image/jpeg", "UNSUPPORTED_MEDIA"),
    ] {
        let e = t
            .err::<_, AssetMeta>(t.app(), "put_asset", put_input(file, mime))
            .await;
        assert!(e.contains(code), "{file}: {e}");
    }
    let mut wrong_digest = put_input("landscape.png", "image/png");
    wrong_digest.sha256 = vec![0; 32];
    let e = t
        .err::<_, AssetMeta>(t.app(), "put_asset", wrong_digest)
        .await;
    assert!(e.contains("INVALID"), "{e}");

    // Integrity alone: a forged blob whose digest does not match its bytes.
    let data = fixture("landscape.jpg");
    let forged = AssetBlob {
        schema_version: 1,
        sha256: [1; 32],
        mime: "image/jpeg".into(),
        width: 320,
        height: 200,
        salt: [0; 32],
        data,
    };
    let e = t.err::<_, ActionHash>(t.kit(), "forge_asset", forged).await;
    assert!(e.contains("SHA-256"), "{e}");

    // Round trip and binding into a revision.
    let got: AssetData = t
        .call(
            "get_asset",
            GetAssetInput {
                blob: png.blob.clone(),
            },
        )
        .await;
    assert_eq!(got.data, fixture("landscape.png"));
    let site = create(&t, SITE_A, "Gallery").await.site;
    let digest: [u8; 32] = png.sha256.clone().try_into().unwrap();
    let link = AssetLink {
        sha256: digest,
        blob: png.blob.clone(),
    };
    let ok: SaveOutput = t
        .call(
            "save_revision",
            SaveRevisionInput {
                site: site.clone(),
                expected_parent: None,
                name: "Gallery".into(),
                project_json: project("Pics", &[digest]),
                assets: vec![link.clone()],
                op_id: op(1),
            },
        )
        .await;
    assert_eq!(ok.revision.asset_count, 1);
    // A link naming a blob whose digest differs is refused (coordinator and integrity).
    let jpg: AssetMeta = t
        .call("put_asset", put_input("landscape.jpg", "image/jpeg"))
        .await;
    let lie = AssetLink {
        sha256: digest,
        blob: jpg.blob.clone(),
    };
    let e = t
        .err::<_, SaveOutput>(
            t.app(),
            "save_revision",
            SaveRevisionInput {
                site: site.clone(),
                expected_parent: Some(ok.revision.revision.clone()),
                name: "Gallery".into(),
                project_json: project("Lie", &[digest]),
                assets: vec![lie.clone()],
                op_id: op(2),
            },
        )
        .await;
    assert!(e.contains("INVALID"), "{e}");
    let mut forged = valid_revision(&site, Some(ok.revision.revision.clone()), "Lie");
    forged.project_json = project("Lie", &[digest]);
    forged.assets = vec![lie];
    let e = t
        .err::<_, ActionHash>(t.kit(), "forge_revision", forged)
        .await;
    assert!(e.contains("asset digest does not match"), "{e}");
}

#[tokio::test(flavor = "multi_thread")]
async fn restore_creates_a_new_revision_and_preserves_history() {
    let t = One::new().await;
    let site = create(&t, SITE_A, "Bakery").await.site;
    let png: AssetMeta = t
        .call("put_asset", put_input("landscape.png", "image/png"))
        .await;
    let digest: [u8; 32] = png.sha256.clone().try_into().unwrap();
    let r1: SaveOutput = t
        .call(
            "save_revision",
            SaveRevisionInput {
                site: site.clone(),
                expected_parent: None,
                name: "Bakery".into(),
                project_json: project("With photo", &[digest]),
                assets: vec![AssetLink {
                    sha256: digest,
                    blob: png.blob.clone(),
                }],
                op_id: op(1),
            },
        )
        .await;
    let r2 = save(
        &t,
        &site,
        Some(r1.revision.revision.clone()),
        "No photo",
        op(2),
    )
    .await;

    let restored: SaveOutput = t
        .call(
            "restore_revision",
            RestoreRevisionInput {
                site: site.clone(),
                revision: r1.revision.revision.clone(),
                expected_parent: Some(r2.revision.revision.clone()),
                op_id: op(3),
            },
        )
        .await;
    assert_eq!(restored.status, SaveStatus::Created);
    assert_eq!(restored.revision.parent, Some(r2.revision.revision.clone()));
    assert_eq!(
        restored.revision.restored_from,
        Some(r1.revision.revision.clone())
    );

    let latest: RevisionContent = t
        .call(
            "load_revision",
            LoadRevisionInput {
                site: site.clone(),
                revision: None,
            },
        )
        .await;
    assert_eq!(latest.project_json, project("With photo", &[digest]));
    assert_eq!(
        latest.assets,
        vec![AssetLink {
            sha256: digest,
            blob: png.blob.clone()
        }]
    );
    let img: AssetData = t
        .call(
            "get_asset",
            GetAssetInput {
                blob: latest.assets[0].blob.clone(),
            },
        )
        .await;
    assert_eq!(
        img.data,
        fixture("landscape.png"),
        "restored asset reference resolves"
    );

    let history: Vec<RevisionMeta> = t
        .call("list_revisions", SiteInput { site: site.clone() })
        .await;
    assert_eq!(
        history.len(),
        3,
        "restoring never removes or rewrites history"
    );
    // Restoring from a stale view is refused like any stale save.
    let e = t
        .err::<_, SaveOutput>(
            t.app(),
            "restore_revision",
            RestoreRevisionInput {
                site,
                revision: r1.revision.revision,
                expected_parent: Some(r2.revision.revision),
                op_id: op(4),
            },
        )
        .await;
    assert!(e.contains("STALE"), "{e}");
}

#[tokio::test(flavor = "multi_thread")]
async fn records_are_immutable_updates_and_deletes_rejected() {
    let t = One::new().await;
    let site = create(&t, SITE_A, "Bakery").await.site;
    let r1 = save(&t, &site, None, "One", op(1)).await.revision.revision;
    let e = t
        .err::<_, ActionHash>(
            t.kit(),
            "forge_update_revision",
            ForgeUpdate {
                original: r1.clone(),
                revision: valid_revision(&site, None, "Rewritten"),
            },
        )
        .await;
    assert!(e.contains("immutable"), "{e}");
    for h in [r1, site] {
        let e = t.err::<_, ActionHash>(t.kit(), "forge_delete", h).await;
        assert!(e.contains("capability grants"), "{e}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn sites_revisions_and_assets_survive_conductor_restart() {
    let mut t = One::new().await;
    let site = create(&t, SITE_A, "Bakery").await.site;
    let png: AssetMeta = t
        .call("put_asset", put_input("landscape.webp", "image/webp"))
        .await;
    let digest: [u8; 32] = png.sha256.clone().try_into().unwrap();
    let saved: SaveOutput = t
        .call(
            "save_revision",
            SaveRevisionInput {
                site: site.clone(),
                expected_parent: None,
                name: "Bakery".into(),
                project_json: project("Persisted", &[digest]),
                assets: vec![AssetLink {
                    sha256: digest,
                    blob: png.blob.clone(),
                }],
                op_id: op(1),
            },
        )
        .await;

    t.conductor.shutdown().await;
    t.conductor.startup().await;

    let sites: Vec<SiteSummary> = t.call("list_sites", ()).await;
    assert_eq!(sites.len(), 1);
    assert_eq!(
        sites[0].latest_revision,
        Some(saved.revision.revision.clone())
    );
    let latest: RevisionContent = t
        .call(
            "load_revision",
            LoadRevisionInput {
                site: site.clone(),
                revision: None,
            },
        )
        .await;
    assert_eq!(latest.project_json, project("Persisted", &[digest]));
    let img: AssetData = t.call("get_asset", GetAssetInput { blob: png.blob }).await;
    assert_eq!(img.data, fixture("landscape.webp"));
    // Writes continue on the recovered chain.
    let next = save(
        &t,
        &site,
        Some(saved.revision.revision),
        "After restart",
        op(2),
    )
    .await;
    assert_eq!(next.status, SaveStatus::Created);
}

/// Two agents on one isolated (in-process rendezvous, loopback) network.
/// Connectivity is PROVEN first: B must see A's public actions through the
/// network before the absence of private content means anything.
#[tokio::test(flavor = "multi_thread")]
async fn another_agent_cannot_read_private_drafts_revisions_or_images() {
    let mut conductors = SweetConductorBatch::standard(2).await;
    let apps = conductors
        .setup_app("m3", &[dna_with_testkit().await])
        .await
        .unwrap();
    let ((alice,), (bob,)) = apps.into_tuples();
    conductors.exchange_peer_info().await;
    let (a_app, a_kit) = (
        alice.zome("site_builder"),
        alice.zome("site_builder_testkit"),
    );
    let (b_app, b_kit) = (bob.zome("site_builder"), bob.zome("site_builder_testkit"));

    // Alice: a website, a revision with an image.
    let png: AssetMeta = conductors[0]
        .call(&a_app, "put_asset", put_input("landscape.png", "image/png"))
        .await;
    let digest: [u8; 32] = png.sha256.clone().try_into().unwrap();
    let site: CreateSiteOutput = conductors[0]
        .call(
            &a_app,
            "create_site",
            CreateSiteInput {
                site_id: SITE_A.into(),
                name: "Alice private bakery".into(),
                first: Some(FirstRevisionInput {
                    project_json: project("Secret recipe", &[digest]),
                    assets: vec![AssetLink {
                        sha256: digest,
                        blob: png.blob.clone(),
                    }],
                    op_id: op(1),
                }),
            },
        )
        .await;
    let site_hash = site.summary.site.clone();
    let rev = site.summary.latest_revision.clone().unwrap();

    await_consistency([&alice, &bob])
        .await
        .expect("network did not reach consistency");

    // 1. Connectivity and metadata sync: Bob sees Alice's actions over the network.
    let mut activity: Vec<ActionHash> = Vec::new();
    for _ in 0..30 {
        activity = conductors[1]
            .call(&b_kit, "probe_agent_activity", alice.agent_pubkey().clone())
            .await;
        if activity.contains(&rev) {
            break;
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    assert!(
        activity.contains(&site_hash) && activity.contains(&rev) && activity.contains(&png.blob),
        "Bob must see Alice's public action metadata (connectivity proof)"
    );

    // 2. Direct retrieval: actions are found (public), content never is.
    let mut entry_hashes = Vec::new();
    for h in [&site_hash, &rev, &png.blob] {
        let p: ProbeRecord = conductors[1]
            .call(&b_kit, "probe_get_record", h.clone())
            .await;
        assert!(p.found, "action metadata is public");
        assert_eq!(p.author.as_ref(), Some(alice.agent_pubkey()));
        assert!(p.private, "declared private");
        assert!(!p.entry_present, "private content must not be returned");
        entry_hashes.push(p.entry_hash.unwrap());
    }
    for eh in entry_hashes {
        let got: bool = conductors[1].call(&b_kit, "probe_get_entry", eh).await;
        assert!(
            !got,
            "private entry content must not be retrievable by hash"
        );
    }

    // 3. Application API: Bob's coordinator only reads Bob's own chain.
    let sites: Vec<SiteSummary> = conductors[1].call(&b_app, "list_sites", ()).await;
    assert!(sites.is_empty());
    let not_found = |f: &str, r: Result<(), String>| {
        let e = r.expect_err("Bob must not read Alice's data");
        assert!(e.contains("NOT_FOUND"), "{f}: {e}");
    };
    let b = &conductors[1];
    let dbg = |e: holochain::conductor::api::error::ConductorApiError| format!("{e:?}");
    not_found(
        "get_site",
        b.call_fallible::<_, SiteSummary>(
            &b_app,
            "get_site",
            SiteInput {
                site: site_hash.clone(),
            },
        )
        .await
        .map(|_| ())
        .map_err(dbg),
    );
    not_found(
        "list_revisions",
        b.call_fallible::<_, Vec<RevisionMeta>>(
            &b_app,
            "list_revisions",
            SiteInput {
                site: site_hash.clone(),
            },
        )
        .await
        .map(|_| ())
        .map_err(dbg),
    );
    not_found(
        "load_revision",
        b.call_fallible::<_, RevisionContent>(
            &b_app,
            "load_revision",
            LoadRevisionInput {
                site: site_hash.clone(),
                revision: Some(rev.clone()),
            },
        )
        .await
        .map(|_| ())
        .map_err(dbg),
    );
    not_found(
        "get_asset",
        b.call_fallible::<_, AssetData>(
            &b_app,
            "get_asset",
            GetAssetInput {
                blob: png.blob.clone(),
            },
        )
        .await
        .map(|_| ())
        .map_err(dbg),
    );

    // 4. Bob cannot attach a revision to Alice's website, even bypassing his coordinator.
    let forged = valid_revision(&site_hash, None, "Hijack");
    let r = conductors[1]
        .call_fallible::<_, ActionHash>(&b_kit, "forge_revision", forged)
        .await;
    let e = format!("{:?}", r.expect_err("must be rejected"));
    assert!(e.contains("site belongs to another agent"), "{e}");
    // Nor reference Alice's image from his own revision.
    let own: CreateSiteOutput = conductors[1]
        .call(
            &b_app,
            "create_site",
            CreateSiteInput {
                site_id: SITE_B.into(),
                name: "Bob".into(),
                first: None,
            },
        )
        .await;
    let e = format!(
        "{:?}",
        conductors[1]
            .call_fallible::<_, SaveOutput>(
                &b_app,
                "save_revision",
                SaveRevisionInput {
                    site: own.summary.site,
                    expected_parent: None,
                    name: "Bob".into(),
                    project_json: project("Borrowed", &[digest]),
                    assets: vec![AssetLink {
                        sha256: digest,
                        blob: png.blob.clone()
                    }],
                    op_id: op(2),
                }
            )
            .await
            .expect_err("must be rejected")
    );
    assert!(e.contains("INVALID"), "{e}");
    let _ = a_kit;
}
