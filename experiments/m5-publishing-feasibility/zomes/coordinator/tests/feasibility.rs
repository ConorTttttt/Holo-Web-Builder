//! Milestone 5 architecture gate: feasibility of option B (a separate publishing
//! DNA beside the UNCHANGED Milestone 4 website DNA). SYNTHETIC data only.
//!
//! Build first (inside the pinned shell):
//!   npm run build:happ
//!   bash experiments/m5-publishing-feasibility/build.sh
//! Run:
//!   CARGO_TARGET_DIR=target cargo test --manifest-path experiments/m5-publishing-feasibility/Cargo.toml \
//!     -p pubfeas --test feasibility -- --test-threads=1 --nocapture
//!
//! What is measured:
//! F1  the complete signed M4 source chain (every action hash, signature, action
//!     and entry) is byte-identical before and after adding a publishing app for
//!     the same agent, after publishing, after restarts and after rollback;
//! F2  one agent key across both cells; different DNA hashes; separate networks;
//! F3  a publication is one atomic commit (interrupted at any stage => nothing);
//!     retries replay; stale previous release refused; concurrent attempts => one;
//! F4  integrity-layer ownership/link/immutability rules (coordinator bypassed);
//! F5  a second agent retrieves the release but nothing private.

use holochain::prelude::*;
use holochain::sweettest::*;
use pubfeas::{ForgeLink, ForgeUpdate, PublishInput, PublishOutput, ReleaseView, Visibility};
use pubfeas_integrity::{Release, DIGEST_ALGORITHM, MANIFEST_FORMAT, SCHEMA_VERSION};
use sha2::{Digest, Sha256};
mod common;
use common::*;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// Milestone 4 website DNA bundle hash (network seed unset), as recorded in the M4 report.
const M4_BUNDLE_HASH: &str = "uhC0k1Png_QbXJTmEb7yUKg880W25DodEAtpbkgbI6Rr8J7-DB67I";

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../..")
}

fn seed(prefix: &str) -> String {
    let n = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    format!("{prefix}-{n:032x}")
}

async fn bundle(path: &str) -> DnaFile {
    SweetDnaFile::from_bundle(&repo_root().join(path))
        .await
        .expect("bundle missing: build first")
}

/// The M4 website DNA exactly as the launcher installs it: the shipped bundle plus a
/// per-installation random network seed (scripts/launcher/holochain-runtime.ts).
async fn website_dna(network_seed: &str) -> (RoleName, DnaFile) {
    let dna = bundle("dnas/site_builder/workdir/site_builder.dna").await;
    assert_eq!(
        dna.dna_hash().to_string(),
        M4_BUNDLE_HASH,
        "the M4 website DNA must be unchanged"
    );
    (
        "site_builder".into(),
        dna.with_network_seed(network_seed.into()).await,
    )
}

async fn publishing_dna(network_seed: &str) -> (RoleName, DnaFile) {
    let dna =
        bundle("experiments/m5-publishing-feasibility/workdir/openweb_publishing_feasibility.dna")
            .await;
    (
        "publishing".into(),
        dna.with_network_seed(network_seed.into()).await,
    )
}

fn sha(d: &[u8]) -> [u8; 32] {
    Sha256::digest(d).into()
}
fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}
fn op(n: u32) -> String {
    format!("op{:0>20}", n)
}

/// A valid openweb-project/1 document with one heading and optional images.
fn project(text: &str, images: &[[u8; 32]]) -> String {
    let mut parts = vec![format!(
        r#"{{"type":"ow-heading","tagName":"h1","components":[{{"type":"textnode","content":"{text}"}}]}}"#
    )];
    parts.extend(images.iter().map(|d| {
        format!(
            r#"{{"type":"ow-image","attributes":{{"data-ow":"image","role":"img","aria-label":"Photo","data-asset":"{}"}}}}"#,
            hex(d)
        )
    }));
    format!(
        r#"{{"assets":[],"styles":[],"pages":[{{"frames":[{{"component":{{"type":"wrapper","components":[{}]}}}}],"type":"main"}}],"symbols":[],"dataSources":[]}}"#,
        parts.join(",")
    )
}

fn image() -> PutAssetInput {
    let data = std::fs::read(repo_root().join("ui/tests/fixtures/images/landscape.png")).unwrap();
    PutAssetInput {
        mime: "image/png".into(),
        sha256: sha(&data).to_vec(),
        data,
    }
}

/// Every record of the cell's source chain, serialized: action hash, signature,
/// action and entry. Equality = the signed history is unchanged, byte for byte.
async fn signed_chain(c: &SweetConductor, cell: &CellId) -> Vec<String> {
    let dump = c
        .raw_handle()
        .dump_full_cell_state(cell, None, None)
        .await
        .unwrap();
    dump.source_chain_dump
        .records
        .iter()
        .map(|r| {
            serde_json::to_string(&(&r.action_address, &r.signature, &r.action, &r.entry)).unwrap()
        })
        .collect()
}

fn sorted(mut v: Vec<RevisionMeta>) -> Vec<RevisionMeta> {
    v.sort_by_key(|r| r.chain_seq);
    v
}

struct M4Site {
    site: ActionHash,
    revisions: Vec<RevisionMeta>,
    contents: Vec<RevisionContent>,
    blob: ActionHash,
    image_bytes: Vec<u8>,
}

/// Synthetic M4 website through the REAL M4 coordinator: an image, a website and
/// five revisions (one restores an earlier one), like a person editing over time.
async fn make_m4_history(c: &SweetConductor, web: &SweetZome) -> M4Site {
    let img = image();
    let image_bytes = img.data.clone();
    let meta: AssetMeta = c.call(web, "put_asset", img).await;
    let d: [u8; 32] = meta.sha256.clone().try_into().unwrap();
    let link = AssetLink {
        sha256: d,
        blob: meta.blob.clone(),
    };
    let created: CreateSiteOutput = c
        .call(
            web,
            "create_site",
            CreateSiteInput {
                site_id: "3b0d6c1e-8f4a-4c2b-9e7d-5a1f0c3b2d4e".into(),
                name: "Synthetic Bakery".into(),
                first: Some(FirstRevisionInput {
                    project_json: project("Version 1", &[]),
                    assets: vec![],
                    op_id: op(1),
                }),
            },
        )
        .await;
    let site = created.summary.site.clone();
    let mut parent = created.summary.latest_revision.clone();
    for (i, text) in ["Version 2", "Version 3 with photo", "Version 4"]
        .iter()
        .enumerate()
    {
        let imgs: Vec<[u8; 32]> = if text.contains("photo") {
            vec![d]
        } else {
            vec![]
        };
        let assets = if imgs.is_empty() {
            vec![]
        } else {
            vec![link.clone()]
        };
        let out: SaveOutput = c
            .call(
                web,
                "save_revision",
                SaveRevisionInput {
                    site: site.clone(),
                    expected_parent: parent.clone(),
                    name: "Synthetic Bakery".into(),
                    project_json: project(text, &imgs),
                    assets,
                    op_id: op(10 + i as u32),
                },
            )
            .await;
        parent = Some(out.revision.revision);
    }
    let revs = sorted(
        c.call(web, "list_revisions", SiteInput { site: site.clone() })
            .await,
    );
    // Restore "Version 3 with photo" as a new revision (M3 restore semantics).
    let v3 = revs[2].revision.clone();
    let _: SaveOutput = c
        .call(
            web,
            "restore_revision",
            RestoreRevisionInput {
                site: site.clone(),
                revision: v3,
                expected_parent: parent,
                op_id: op(20),
            },
        )
        .await;
    let revisions = sorted(
        c.call(web, "list_revisions", SiteInput { site: site.clone() })
            .await,
    );
    let mut contents = Vec::new();
    for r in &revisions {
        let rc: RevisionContent = c
            .call(
                web,
                "load_revision",
                LoadRevisionInput {
                    site: site.clone(),
                    revision: Some(r.revision.clone()),
                },
            )
            .await;
        contents.push(rc);
    }
    M4Site {
        site,
        revisions,
        contents,
        blob: meta.blob,
        image_bytes,
    }
}

async fn assert_m4_readable(c: &SweetConductor, web: &SweetZome, m4: &M4Site, label: &str) {
    let revs = sorted(
        c.call(
            web,
            "list_revisions",
            SiteInput {
                site: m4.site.clone(),
            },
        )
        .await,
    );
    assert_eq!(revs, m4.revisions, "{label}: revision history changed");
    for (r, want) in revs.iter().zip(&m4.contents) {
        let rc: RevisionContent = c
            .call(
                web,
                "load_revision",
                LoadRevisionInput {
                    site: m4.site.clone(),
                    revision: Some(r.revision.clone()),
                },
            )
            .await;
        assert_eq!(&rc, want, "{label}: revision content changed");
    }
    let a: AssetData = c
        .call(
            web,
            "get_asset",
            GetAssetInput {
                blob: m4.blob.clone(),
            },
        )
        .await;
    assert_eq!(a.data, m4.image_bytes, "{label}: image bytes changed");
}

fn publish_input(
    op_id: u32,
    rev: &ActionHash,
    prev: Option<ActionHash>,
    digest: [u8; 32],
) -> PublishInput {
    PublishInput {
        op_id: op(op_id),
        private_site_id: "3b0d6c1e-8f4a-4c2b-9e7d-5a1f0c3b2d4e".into(),
        private_revision: rev.clone(),
        expected_previous: prev,
        manifest_digest: digest.to_vec(),
        fail_after: None,
    }
}

/// Fixture digest of ui/tests/fixtures/exports/synthetic-bakery (M4 report §7).
fn fixture_digest() -> [u8; 32] {
    let s = std::fs::read_to_string(
        repo_root().join("ui/tests/fixtures/exports/synthetic-bakery.manifest-digest.txt"),
    )
    .unwrap();
    let s = s.trim();
    let mut out = [0u8; 32];
    for i in 0..32 {
        out[i] = u8::from_str_radix(&s[2 * i..2 * i + 2], 16).unwrap();
    }
    out
}

async fn call_err<I, O>(c: &SweetConductor, z: &SweetZome, f: &str, i: I) -> String
where
    I: serde::Serialize + std::fmt::Debug,
    O: serde::de::DeserializeOwned + std::fmt::Debug,
{
    match c.call_fallible::<I, O>(z, f, i).await {
        Ok(v) => panic!("{f} unexpectedly succeeded: {v:?}"),
        Err(e) => format!("{e:?}"),
    }
}

// ---------------------------------------------------------------------------------------

#[tokio::test(flavor = "multi_thread")]
async fn f1_f2_m4_signed_history_is_preserved_when_a_publishing_app_is_added() {
    let t0 = Instant::now();
    let mut c = SweetConductor::standard().await;
    let web_role = website_dna(&seed("openweb-dev")).await;
    let web_app = c.setup_app("openweb_studio", [&web_role]).await.unwrap();
    let agent = web_app.agent().clone();
    let web_cell = web_app.cells()[0].clone();
    let web = web_cell.zome("site_builder");

    // --- "Milestone 4 installation": history created by the real M4 coordinator.
    let m4 = make_m4_history(&c, &web).await;
    assert_eq!(m4.revisions.len(), 5);
    let chain_m4 = signed_chain(&c, web_cell.cell_id()).await;
    println!(
        "M4 website cell: {} signed records, {} revisions",
        chain_m4.len(),
        m4.revisions.len()
    );

    // --- Upgrade: stop, restart, install the publishing app for the SAME agent.
    c.shutdown().await;
    c.startup().await;
    let pub_role = publishing_dna(&seed("openweb-publishing-test")).await;
    let pub_app = c
        .setup_app_for_agent("openweb_publishing", agent.clone(), [&pub_role])
        .await
        .unwrap();
    let pub_cell = pub_app.cells()[0].clone();
    let p = pub_cell.zome("pubfeas");

    // F2: one identity, two DNAs, two cells.
    assert_eq!(
        pub_cell.agent_pubkey(),
        web_cell.agent_pubkey(),
        "same agent key"
    );
    assert_ne!(pub_cell.cell_id().dna_hash(), web_cell.cell_id().dna_hash());
    println!("agent           {}", agent);
    println!("website cell DNA {}", web_cell.cell_id().dna_hash());
    println!("publishing   DNA {}", pub_cell.cell_id().dna_hash());

    // F1: nothing about the signed M4 chain changed.
    assert_eq!(
        signed_chain(&c, web_cell.cell_id()).await,
        chain_m4,
        "after adding the publishing app"
    );
    assert_m4_readable(&c, &web, &m4, "after upgrade").await;

    // Publish revision 3 (with photo). Only the publishing cell is written.
    let rev3 = m4.revisions[2].revision.clone();
    let out: PublishOutput = c
        .call(
            &p,
            "publish",
            publish_input(1, &rev3, None, fixture_digest()),
        )
        .await;
    assert!(!out.replayed);
    assert_eq!(
        signed_chain(&c, web_cell.cell_id()).await,
        chain_m4,
        "publishing never writes the website cell"
    );
    let view: Option<ReleaseView> = c.call(&p, "get_release", out.release.clone()).await;
    let view = view.unwrap();
    assert_eq!(
        &view.author,
        web_cell.agent_pubkey(),
        "the release is signed by the website owner's agent"
    );
    assert_eq!(view.entry.manifest_digest, fixture_digest().to_vec());

    // The M4 coordinator keeps working: a new save after publishing.
    let latest = m4.revisions.last().unwrap().revision.clone();
    let saved: SaveOutput = c
        .call(
            &web,
            "save_revision",
            SaveRevisionInput {
                site: m4.site.clone(),
                expected_parent: Some(latest),
                name: "Synthetic Bakery".into(),
                project_json: project("Version 6 after publishing", &[]),
                assets: vec![],
                op_id: op(30),
            },
        )
        .await;
    assert_eq!(saved.status, SaveStatus::Created);
    let chain_after_save = signed_chain(&c, web_cell.cell_id()).await;
    assert_eq!(
        &chain_after_save[..chain_m4.len()],
        &chain_m4[..],
        "existing records unchanged; one appended"
    );

    // Restart: both apps come back with both chains intact.
    let pub_chain = signed_chain(&c, pub_cell.cell_id()).await;
    c.shutdown().await;
    c.startup().await;
    assert_eq!(
        signed_chain(&c, web_cell.cell_id()).await,
        chain_after_save,
        "website after restart"
    );
    assert_eq!(
        signed_chain(&c, pub_cell.cell_id()).await,
        pub_chain,
        "publishing after restart"
    );
    let n: u32 = c.call(&p, "binding_count", ()).await;
    assert_eq!(n, 1, "the private binding survives restarts");

    // Rollback: DISABLE (never uninstall: uninstall deletes cell databases in 0.7.1).
    c.disable_app("openweb_publishing".into(), DisabledAppReason::User)
        .await
        .unwrap();
    let e = call_err::<_, u32>(&c, &p, "binding_count", ()).await;
    println!(
        "publishing disabled -> call refused: {}",
        e.chars().take(60).collect::<String>()
    );
    let mut m4_now = M4Site {
        revisions: vec![],
        contents: vec![],
        ..m4
    };
    m4_now.revisions = sorted(
        c.call(
            &web,
            "list_revisions",
            SiteInput {
                site: m4_now.site.clone(),
            },
        )
        .await,
    );
    for r in &m4_now.revisions {
        let rc: RevisionContent = c
            .call(
                &web,
                "load_revision",
                LoadRevisionInput {
                    site: m4_now.site.clone(),
                    revision: Some(r.revision.clone()),
                },
            )
            .await;
        m4_now.contents.push(rc);
    }
    assert_eq!(m4_now.revisions.len(), 6);
    assert_eq!(
        signed_chain(&c, web_cell.cell_id()).await,
        chain_after_save,
        "website while publishing is disabled"
    );
    c.shutdown().await;
    c.startup().await; // restart while disabled: stays disabled, website unaffected
    assert_m4_readable(&c, &web, &m4_now, "restart with publishing disabled").await;
    c.enable_app("openweb_publishing".into()).await.unwrap();
    assert_eq!(
        signed_chain(&c, pub_cell.cell_id()).await,
        pub_chain,
        "re-enabled publishing chain intact"
    );
    let again: PublishOutput = c
        .call(
            &p,
            "publish",
            publish_input(1, &rev3, None, fixture_digest()),
        )
        .await;
    assert!(
        again.replayed && again.release == out.release,
        "retry after rollback replays, no duplicate"
    );
    println!("F1/F2 passed in {:.1} s", t0.elapsed().as_secs_f64());
}

#[tokio::test(flavor = "multi_thread")]
async fn f3_publication_is_atomic_idempotent_and_refuses_stale_or_concurrent_duplicates() {
    let mut c = SweetConductor::standard().await;
    let app = c
        .setup_app(
            "openweb_publishing",
            [&publishing_dna(&seed("openweb-publishing-test")).await],
        )
        .await
        .unwrap();
    let p = app.cells()[0].zome("pubfeas");
    let rev = ActionHash::from_raw_36(vec![7u8; 36]); // synthetic private revision reference
    let base: u32 = c.call(&p, "chain_length", ()).await;

    // Interrupted after each stage: the call fails and NOTHING is committed.
    for stage in ["site", "release", "link", "binding"] {
        let mut i = publish_input(1, &rev, None, [1u8; 32]);
        i.fail_after = Some(stage.into());
        let e = call_err::<_, PublishOutput>(&c, &p, "publish", i).await;
        assert!(
            e.contains(&format!("INJECTED_FAILURE_AFTER_{stage}")),
            "{e}"
        );
        let n: u32 = c.call(&p, "chain_length", ()).await;
        assert_eq!(n, base, "interrupted after {stage}: no partial commit");
    }
    // Then the real publication; a retry with the same op id (lost response) replays.
    let r1: PublishOutput = c
        .call(&p, "publish", publish_input(1, &rev, None, [1u8; 32]))
        .await;
    let len1: u32 = c.call(&p, "chain_length", ()).await;
    assert_eq!(
        len1,
        base + 4,
        "site + release + link + binding in one commit"
    );
    let replay: PublishOutput = c
        .call(&p, "publish", publish_input(1, &rev, None, [1u8; 32]))
        .await;
    assert!(replay.replayed && replay.release == r1.release && replay.site == r1.site);
    assert_eq!(
        c.call::<_, u32>(&p, "chain_length", ()).await,
        len1,
        "replay writes nothing"
    );

    // Stale expected previous release is refused (after the replay check).
    let e =
        call_err::<_, PublishOutput>(&c, &p, "publish", publish_input(2, &rev, None, [2u8; 32]))
            .await;
    assert!(e.contains("STALE_PREVIOUS_RELEASE"), "{e}");
    let r2: PublishOutput = c
        .call(
            &p,
            "publish",
            publish_input(2, &rev, Some(r1.release.clone()), [2u8; 32]),
        )
        .await;
    assert_eq!(
        r2.site, r1.site,
        "stable public identity: no second PublishedSite"
    );
    assert_eq!(
        c.call::<_, u32>(&p, "chain_length", ()).await,
        len1 + 3,
        "release + link + binding"
    );

    // Two windows publish at the same moment against the same previous release.
    let (a, b) = tokio::join!(
        c.call_fallible::<_, PublishOutput>(
            &p,
            "publish",
            publish_input(3, &rev, Some(r2.release.clone()), [3u8; 32])
        ),
        c.call_fallible::<_, PublishOutput>(
            &p,
            "publish",
            publish_input(4, &rev, Some(r2.release.clone()), [4u8; 32])
        ),
    );
    let oks = [a.is_ok(), b.is_ok()].iter().filter(|x| **x).count();
    let loser = if a.is_err() {
        format!("{:?}", a.unwrap_err())
    } else {
        format!("{:?}", b.unwrap_err())
    };
    println!(
        "concurrent: {oks} succeeded; the other failed with: {}",
        loser.chars().take(140).collect::<String>()
    );
    assert_eq!(oks, 1, "exactly one concurrent publication commits");
    let releases: Vec<ActionHash> = c.call(&p, "site_releases", r1.site.clone()).await;
    assert_eq!(releases.len(), 3, "three releases, linear");
}

#[tokio::test(flavor = "multi_thread")]
async fn f4_integrity_layer_rejects_malformed_unowned_and_mutated_records() {
    let mut c = SweetConductor::standard().await;
    let app = c
        .setup_app(
            "openweb_publishing",
            [&publishing_dna(&seed("openweb-publishing-test")).await],
        )
        .await
        .unwrap();
    let p = app.cells()[0].zome("pubfeas");
    let rev = ActionHash::from_raw_36(vec![7u8; 36]);
    let ok: PublishOutput = c
        .call(&p, "publish", publish_input(1, &rev, None, [1u8; 32]))
        .await;
    let good = Release {
        schema_version: SCHEMA_VERSION,
        site: ok.site.clone(),
        previous: Some(ok.release.clone()),
        manifest_format: MANIFEST_FORMAT.into(),
        digest_algorithm: DIGEST_ALGORITHM.into(),
        manifest_digest: vec![9u8; 32],
    };
    let cases: Vec<(&str, Release)> = vec![
        (
            "schema",
            Release {
                schema_version: 2,
                ..good.clone()
            },
        ),
        (
            "format",
            Release {
                manifest_format: "other/1".into(),
                ..good.clone()
            },
        ),
        (
            "algorithm",
            Release {
                digest_algorithm: "md5".into(),
                ..good.clone()
            },
        ),
        (
            "digest length",
            Release {
                manifest_digest: vec![9u8; 31],
                ..good.clone()
            },
        ),
        (
            "site is a release",
            Release {
                site: ok.release.clone(),
                ..good.clone()
            },
        ),
        (
            "previous is a site",
            Release {
                previous: Some(ok.site.clone()),
                ..good.clone()
            },
        ),
    ];
    for (what, r) in cases {
        let e = call_err::<_, ActionHash>(&c, &p, "forge_release", r).await;
        assert!(
            e.contains("Invalid") || e.contains("invalid"),
            "{what}: {e}"
        );
    }
    // Previous release from ANOTHER site of the same author.
    let other_site: ActionHash = c.call(&p, "forge_site", ()).await;
    let e = call_err::<_, ActionHash>(
        &c,
        &p,
        "forge_release",
        Release {
            site: other_site.clone(),
            ..good.clone()
        },
    )
    .await;
    assert!(e.contains("different site"), "{e}");
    // Link from a site to a release of another site.
    let first_other: ActionHash = c
        .call(
            &p,
            "forge_release",
            Release {
                site: other_site.clone(),
                previous: None,
                ..good.clone()
            },
        )
        .await;
    let e = call_err::<_, ActionHash>(
        &c,
        &p,
        "forge_link",
        ForgeLink {
            base: ok.site.clone(),
            target: first_other,
        },
    )
    .await;
    assert!(e.contains("different site"), "{e}");
    // Immutability.
    let e = call_err::<_, ActionHash>(
        &c,
        &p,
        "forge_update",
        ForgeUpdate {
            original: ok.release.clone(),
            replacement: good.clone(),
        },
    )
    .await;
    assert!(e.contains("immutable"), "{e}");
    let e = call_err::<_, ActionHash>(&c, &p, "forge_delete", ok.release.clone()).await;
    assert!(e.contains("immutable"), "{e}");
    // The well-formed record is accepted (so the refusals above are about content).
    let _: ActionHash = c.call(&p, "forge_release", good).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn f5_second_agent_retrieves_and_checks_the_release_but_nothing_private() {
    let mut conductors = SweetConductorBatch::standard(2).await;
    let shared = seed("openweb-publishing-test");
    let pub_role = publishing_dna(&shared).await;
    // Each installation has its OWN website network seed (launcher behaviour).
    let web_a = website_dna(&seed("openweb-dev")).await;
    let web_b = website_dna(&seed("openweb-dev")).await;
    let wa = conductors[0]
        .setup_app("openweb_studio", [&web_a])
        .await
        .unwrap();
    let wb = conductors[1]
        .setup_app("openweb_studio", [&web_b])
        .await
        .unwrap();
    let (agent_a, agent_b) = (wa.agent().clone(), wb.agent().clone());
    let pa = conductors[0]
        .setup_app_for_agent("openweb_publishing", agent_a.clone(), [&pub_role])
        .await
        .unwrap();
    let pb = conductors[1]
        .setup_app_for_agent("openweb_publishing", agent_b.clone(), [&pub_role])
        .await
        .unwrap();
    let (a_web, a_pub, b_pub) = (
        wa.cells()[0].zome("site_builder"),
        pa.cells()[0].zome("pubfeas"),
        pb.cells()[0].zome("pubfeas"),
    );
    assert_ne!(
        wa.cells()[0].cell_id().dna_hash(),
        wb.cells()[0].cell_id().dna_hash(),
        "private website networks differ"
    );
    assert_eq!(
        pa.cells()[0].cell_id().dna_hash(),
        pb.cells()[0].cell_id().dna_hash(),
        "one shared publishing network"
    );
    // Peer discovery. The batch helper `exchange_peer_info` waits until EVERY space has
    // an agent of EVERY conductor, which by design never happens here (each website
    // network has one member). So inject peer infos, then require visibility in the
    // shared publishing space only (actual connectivity is proven by retrieval below).
    let (pa_cell, pb_cell) = (
        pa.cells()[0].cell_id().clone(),
        pb.cells()[0].cell_id().clone(),
    );
    let deadline = Instant::now() + Duration::from_secs(30);
    loop {
        SweetConductor::exchange_peer_info([&conductors[0], &conductors[1]]).await;
        let a_sees_b = conductors[0]
            .wait_for_peer_visible(
                [agent_b.clone()],
                Some(pa_cell.clone()),
                Duration::from_millis(500),
            )
            .await
            .is_ok();
        let b_sees_a = conductors[1]
            .wait_for_peer_visible(
                [agent_a.clone()],
                Some(pb_cell.clone()),
                Duration::from_millis(500),
            )
            .await
            .is_ok();
        if a_sees_b && b_sees_a {
            break;
        }
        assert!(
            Instant::now() < deadline,
            "publishing peers never became visible"
        );
    }

    // A: website with history and a photo; publishes revision 3.
    let m4 = make_m4_history(&conductors[0], &a_web).await;
    let rev3 = m4.revisions[2].revision.clone();
    let t_commit = Instant::now();
    let out: PublishOutput = conductors[0]
        .call(
            &a_pub,
            "publish",
            publish_input(1, &rev3, None, fixture_digest()),
        )
        .await;

    // B retrieves the release over the isolated network (bounded polling).
    let mut seen: Option<ReleaseView> = None;
    for _ in 0..60 {
        seen = conductors[1]
            .call(&b_pub, "get_release", out.release.clone())
            .await;
        if seen.is_some() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    let seen = seen.expect("B must retrieve A's release");
    println!(
        "B observed A's release {:.2} s after commit",
        t_commit.elapsed().as_secs_f64()
    );
    assert_eq!(
        seen.author, agent_a,
        "author = A, from validated action authorship"
    );
    assert_eq!(seen.entry.manifest_digest, fixture_digest().to_vec());
    assert_eq!(seen.entry.site, out.site);
    let mut hist: Vec<ActionHash> = vec![];
    for _ in 0..60 {
        hist = conductors[1]
            .call(&b_pub, "site_releases", out.site.clone())
            .await;
        if !hist.is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    assert_eq!(
        hist,
        vec![out.release.clone()],
        "B sees the site's release history"
    );

    // Nothing private: B's publishing network has no website records at all, and the
    // private binding's action is public metadata but its content is not.
    for (what, h) in [
        ("site draft", &m4.site),
        ("revision", &rev3),
        ("image", &m4.blob),
    ] {
        let v: Visibility = conductors[1].call(&b_pub, "probe", h.clone()).await;
        assert!(!v.found, "{what} must not exist in the publishing network");
    }
    let v: Visibility = conductors[1]
        .call(&b_pub, "probe", out.binding.clone())
        .await;
    println!(
        "binding as seen by B: found={} entry_present={}",
        v.found, v.entry_present
    );
    assert!(
        !v.entry_present,
        "private binding content must not be retrievable"
    );
    let cells_b = conductors[1].raw_handle().running_cell_ids();
    assert!(
        cells_b
            .iter()
            .all(|c| c.dna_hash() != wa.cells()[0].cell_id().dna_hash()),
        "B never joins A's website network"
    );

    // B cannot release into, or link onto, A's site (integrity, coordinator bypassed).
    let forged = Release {
        schema_version: SCHEMA_VERSION,
        site: out.site.clone(),
        previous: Some(out.release.clone()),
        manifest_format: MANIFEST_FORMAT.into(),
        digest_algorithm: DIGEST_ALGORITHM.into(),
        manifest_digest: vec![6u8; 32],
    };
    let e =
        call_err::<_, ActionHash>(&conductors[1], &b_pub, "forge_release", forged.clone()).await;
    assert!(e.contains("another agent"), "{e}");
    let b_site: ActionHash = conductors[1].call(&b_pub, "forge_site", ()).await;
    let b_rel: ActionHash = conductors[1]
        .call(
            &b_pub,
            "forge_release",
            Release {
                site: b_site,
                previous: None,
                ..forged
            },
        )
        .await;
    let e = call_err::<_, ActionHash>(
        &conductors[1],
        &b_pub,
        "forge_link",
        ForgeLink {
            base: out.site.clone(),
            target: b_rel,
        },
    )
    .await;
    assert!(e.contains("another agent"), "{e}");
}
