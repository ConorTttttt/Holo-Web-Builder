//! Milestone 4 Sweettest: portable-project import at the persistence level.
//!
//! The browser imports a `.openweb` archive with EXISTING zome functions (no new
//! function, no DNA change; docs/formats/project-backup.md §6):
//!   stage 1: `put_asset` for every image (idempotent, deduplicated per owner);
//!   stage 2: ONE `create_site` with a NEW site_id and the first revision
//!            (SiteDraft + DraftRevision committed atomically).
//! These tests drive that exact sequence against real conductors: separate
//! installations with different agents, interruption after every step,
//! retries, restarts, and the absence of anything from the original owner.

use holochain::prelude::*;
use holochain::sweettest::*;
use sha2::{Digest, Sha256};
use site_builder::assets::{AssetData, AssetMeta, GetAssetInput, PutAssetInput};
use site_builder::drafts::*;
use site_builder_integrity::*;
use site_builder_testkit::ProbeRecord;
use std::path::{Path, PathBuf};

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../..")
}

async fn dna() -> DnaFile {
    let mut dna =
        SweetDnaFile::from_bundle(&repo_root().join("dnas/site_builder/workdir/site_builder.dna"))
            .await
            .expect("DNA bundle missing: run `npm run build:happ` first");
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

/// One installation: its own conductor, data directory, keystore and agent.
struct Install {
    conductor: SweetConductor,
    cell: SweetCell,
}

impl Install {
    async fn new() -> Self {
        let mut conductor = SweetConductor::standard().await;
        let app = conductor.setup_app("m4", &[dna().await]).await.unwrap();
        let cell = app.cells()[0].clone();
        Install { conductor, cell }
    }
    async fn call<
        I: serde::Serialize + std::fmt::Debug,
        O: serde::de::DeserializeOwned + std::fmt::Debug,
    >(
        &self,
        f: &str,
        i: I,
    ) -> O {
        self.conductor
            .call(&self.cell.zome("site_builder"), f, i)
            .await
    }
    async fn err<
        I: serde::Serialize + std::fmt::Debug,
        O: serde::de::DeserializeOwned + std::fmt::Debug,
    >(
        &self,
        f: &str,
        i: I,
    ) -> String {
        match self
            .conductor
            .call_fallible::<I, O>(&self.cell.zome("site_builder"), f, i)
            .await
        {
            Ok(v) => panic!("{f} unexpectedly succeeded: {v:?}"),
            Err(e) => format!("{e:?}"),
        }
    }
    async fn kit<
        I: serde::Serialize + std::fmt::Debug,
        O: serde::de::DeserializeOwned + std::fmt::Debug,
    >(
        &self,
        f: &str,
        i: I,
    ) -> O {
        self.conductor
            .call(&self.cell.zome("site_builder_testkit"), f, i)
            .await
    }
    async fn chain_length(&self) -> u32 {
        self.kit("chain_length", ()).await
    }
    fn agent(&self) -> AgentPubKey {
        self.cell.agent_pubkey().clone()
    }
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}
fn sha(d: &[u8]) -> [u8; 32] {
    Sha256::digest(d).into()
}
fn image(name: &str) -> Vec<u8> {
    std::fs::read(repo_root().join("ui/tests/fixtures/images").join(name)).unwrap()
}
fn project(text: &str, images: &[[u8; 32]]) -> String {
    let mut parts = vec![format!(
        r#"{{"type":"ow-heading","tagName":"h1","components":[{{"type":"textnode","content":"{text}"}}]}}"#
    )];
    parts.extend(images.iter().map(|s| format!(r#"{{"type":"ow-image","attributes":{{"data-ow":"image","role":"img","aria-label":"Photo","data-asset":"{}"}}}}"#, hex(s))));
    format!(
        r#"{{"assets":[],"styles":[],"pages":[{{"frames":[{{"component":{{"type":"wrapper","components":[{}]}}}}],"type":"main"}}],"symbols":[],"dataSources":[]}}"#,
        parts.join(",")
    )
}
fn op(n: u32) -> String {
    format!("imp{n:0>19}")
}

/// What a portable backup carries: name, project JSON and image bytes. No
/// hashes, agent keys, salts, site ids or history (docs/formats/project-backup.md).
struct Exported {
    name: String,
    project_json: String,
    images: Vec<(String, Vec<u8>)>,
}

/// Agent A "exports" the latest saved revision exactly as the browser does:
/// load_revision + get_asset for each referenced image.
async fn export(a: &Install, site: &ActionHash) -> Exported {
    let rev: RevisionContent = a
        .call(
            "load_revision",
            LoadRevisionInput {
                site: site.clone(),
                revision: None,
            },
        )
        .await;
    let mut images = Vec::new();
    for l in &rev.assets {
        let d: AssetData = a
            .call(
                "get_asset",
                GetAssetInput {
                    blob: l.blob.clone(),
                },
            )
            .await;
        assert_eq!(sha(&d.data), l.sha256);
        images.push((d.meta.mime.clone(), d.data));
    }
    Exported {
        name: rev.meta.name,
        project_json: rev.project_json,
        images,
    }
}

/// Stage 1 of an import: store every image for the RECEIVING owner and build
/// the asset links from the receiver's own blob hashes.
async fn import_assets(b: &Install, e: &Exported, upto: usize) -> Vec<AssetLink> {
    let mut links = Vec::new();
    for (mime, data) in e.images.iter().take(upto) {
        let m: AssetMeta = b
            .call(
                "put_asset",
                PutAssetInput {
                    mime: mime.clone(),
                    sha256: sha(data).to_vec(),
                    data: data.clone(),
                },
            )
            .await;
        links.push(AssetLink {
            sha256: m.sha256.clone().try_into().unwrap(),
            blob: m.blob,
        });
    }
    links.sort_by_key(|l| l.sha256);
    links
}

/// Stage 2: the website and its first revision, atomically, with a NEW site_id.
async fn import_create(
    b: &Install,
    e: &Exported,
    site_id: &str,
    links: Vec<AssetLink>,
    n: u32,
) -> CreateSiteOutput {
    b.call(
        "create_site",
        CreateSiteInput {
            site_id: site_id.into(),
            name: e.name.clone(),
            first: Some(FirstRevisionInput {
                project_json: e.project_json.clone(),
                assets: links,
                op_id: op(n),
            }),
        },
    )
    .await
}

/// Agent A with one website: three saved revisions using two images.
async fn alice_site(a: &Install) -> ActionHash {
    let png = image("landscape.png");
    let jpg = image("landscape.jpg");
    let p: AssetMeta = a
        .call(
            "put_asset",
            PutAssetInput {
                mime: "image/png".into(),
                sha256: sha(&png).to_vec(),
                data: png.clone(),
            },
        )
        .await;
    let j: AssetMeta = a
        .call(
            "put_asset",
            PutAssetInput {
                mime: "image/jpeg".into(),
                sha256: sha(&jpg).to_vec(),
                data: jpg.clone(),
            },
        )
        .await;
    let mut links = vec![
        AssetLink {
            sha256: sha(&png),
            blob: p.blob,
        },
        AssetLink {
            sha256: sha(&jpg),
            blob: j.blob,
        },
    ];
    links.sort_by_key(|l| l.sha256);
    let created: CreateSiteOutput = a
        .call(
            "create_site",
            CreateSiteInput {
                site_id: "11111111-2222-4333-8444-555555555555".into(),
                name: "Alice bakery".into(),
                first: Some(FirstRevisionInput {
                    project_json: project("v1", &[]),
                    assets: vec![],
                    op_id: op(1),
                }),
            },
        )
        .await;
    let site = created.summary.site;
    let mut parent = created.summary.latest_revision;
    for (k, (text, assets)) in [
        ("v2 private draft text", vec![]),
        ("Final bakery page", links.clone()),
    ]
    .into_iter()
    .enumerate()
    {
        let imgs: Vec<[u8; 32]> = assets.iter().map(|l: &AssetLink| l.sha256).collect();
        let o: SaveOutput = a
            .call(
                "save_revision",
                SaveRevisionInput {
                    site: site.clone(),
                    expected_parent: parent,
                    name: "Alice bakery".into(),
                    project_json: project(text, &imgs),
                    assets,
                    op_id: op(2 + k as u32),
                },
            )
            .await;
        parent = Some(o.revision.revision);
    }
    site
}

#[tokio::test(flavor = "multi_thread")]
async fn another_installation_imports_edits_and_keeps_the_project_under_its_own_identity() {
    let a = Install::new().await;
    let mut b = Install::new().await;
    assert_ne!(
        a.agent(),
        b.agent(),
        "separate installations, separate agents"
    );
    let a_site = alice_site(&a).await;
    let a_len = a.chain_length().await;
    let a_revs: Vec<RevisionMeta> = a
        .call(
            "list_revisions",
            SiteInput {
                site: a_site.clone(),
            },
        )
        .await;
    assert_eq!(a_revs.len(), 3);

    let e = export(&a, &a_site).await;
    assert_eq!(e.images.len(), 2);
    // Agent B already has a website with the same name: it must not be touched.
    let existing: CreateSiteOutput = b
        .call(
            "create_site",
            CreateSiteInput {
                site_id: "99999999-8888-4777-8666-555555555555".into(),
                name: e.name.clone(),
                first: Some(FirstRevisionInput {
                    project_json: project("B's own page", &[]),
                    assets: vec![],
                    op_id: op(50),
                }),
            },
        )
        .await;

    let links = import_assets(&b, &e, usize::MAX).await;
    let out = import_create(
        &b,
        &e,
        "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
        links.clone(),
        60,
    )
    .await;
    assert!(out.created);
    let b_site = out.summary.site.clone();
    assert_ne!(b_site, a_site, "a new local identity");
    assert_eq!(
        out.summary.revision_count, 1,
        "only the selected revision; Alice's history is not transferred"
    );

    // Content and images are identical.
    let loaded: RevisionContent = b
        .call(
            "load_revision",
            LoadRevisionInput {
                site: b_site.clone(),
                revision: None,
            },
        )
        .await;
    assert_eq!(loaded.project_json, e.project_json);
    for l in &loaded.assets {
        let d: AssetData = b
            .call(
                "get_asset",
                GetAssetInput {
                    blob: l.blob.clone(),
                },
            )
            .await;
        assert_eq!(sha(&d.data), l.sha256);
    }
    // Everything on B's side is authored by B; no record of A is referenced.
    for h in [
        &b_site,
        &loaded.meta.revision,
        &links[0].blob,
        &links[1].blob,
    ] {
        let p: ProbeRecord = b.kit("probe_get_record", h.clone()).await;
        assert_eq!(p.author.as_ref(), Some(&b.agent()));
    }
    // Different salts: the same image has a different (public) entry hash per owner.
    let a_rev: RevisionContent = a
        .call(
            "load_revision",
            LoadRevisionInput {
                site: a_site.clone(),
                revision: None,
            },
        )
        .await;
    for (la, lb) in a_rev.assets.iter().zip(loaded.assets.iter()) {
        assert_eq!(la.sha256, lb.sha256);
        let pa: ProbeRecord = a.kit("probe_get_record", la.blob.clone()).await;
        let pb: ProbeRecord = b.kit("probe_get_record", lb.blob.clone()).await;
        assert_ne!(
            pa.entry_hash, pb.entry_hash,
            "A's private salt was not transferred"
        );
    }
    // Agent B's existing website is unchanged.
    let ex: Vec<RevisionMeta> = b
        .call(
            "list_revisions",
            SiteInput {
                site: existing.summary.site.clone(),
            },
        )
        .await;
    assert_eq!(ex.len(), 1);
    let sites: Vec<SiteSummary> = b.call("list_sites", ()).await;
    assert_eq!(sites.len(), 2);

    // B edits and saves the imported website under B's identity.
    let edited: SaveOutput = b
        .call(
            "save_revision",
            SaveRevisionInput {
                site: b_site.clone(),
                expected_parent: Some(loaded.meta.revision.clone()),
                name: "Bakery (B's copy)".into(),
                project_json: e.project_json.replace("Final bakery page", "Edited by B"),
                assets: loaded.assets.clone(),
                op_id: op(61),
            },
        )
        .await;
    assert_eq!(edited.status, SaveStatus::Created);
    let p: ProbeRecord = b
        .kit("probe_get_record", edited.revision.revision.clone())
        .await;
    assert_eq!(p.author, Some(b.agent()));

    // Survives a restart of B's conductor.
    b.conductor.shutdown().await;
    b.conductor.startup().await;
    let after: RevisionContent = b
        .call(
            "load_revision",
            LoadRevisionInput {
                site: b_site.clone(),
                revision: None,
            },
        )
        .await;
    assert!(after.project_json.contains("Edited by B"));
    for l in &after.assets {
        let d: AssetData = b
            .call(
                "get_asset",
                GetAssetInput {
                    blob: l.blob.clone(),
                },
            )
            .await;
        assert_eq!(sha(&d.data), l.sha256);
    }
    let revs: Vec<RevisionMeta> = b.call("list_revisions", SiteInput { site: b_site }).await;
    assert_eq!(revs.len(), 2);

    // A is unaffected by anything B did.
    assert_eq!(a.chain_length().await, a_len);
}

#[tokio::test(flavor = "multi_thread")]
async fn interrupted_imports_never_appear_as_websites_and_retry_cleanly() {
    let a = Install::new().await;
    let mut b = Install::new().await;
    let e = export(&a, &alice_site(&a).await).await;
    let site_id = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";
    let empty = |s: &Vec<SiteSummary>| s.is_empty();

    // Interrupted before anything was written.
    let len0 = b.chain_length().await;
    let s: Vec<SiteSummary> = b.call("list_sites", ()).await;
    assert!(empty(&s));

    // Interrupted after the first image: one AssetBlob (+ the owner's AssetSalt), no website.
    import_assets(&b, &e, 1).await;
    let s: Vec<SiteSummary> = b.call("list_sites", ()).await;
    assert!(empty(&s), "a partial import is not a website");
    let len1 = b.chain_length().await;
    assert_eq!(len1, len0 + 2, "salt + one image");

    // Interrupted after all images, and the installation crashes and restarts.
    import_assets(&b, &e, usize::MAX).await;
    let len2 = b.chain_length().await;
    assert_eq!(len2, len1 + 1);
    b.conductor.shutdown().await;
    b.conductor.startup().await;
    let s: Vec<SiteSummary> = b.call("list_sites", ()).await;
    assert!(empty(&s), "still no website after a restart");

    // Stage 2 that fails (an asset link this owner does not have, e.g. A's
    // locator) writes NOTHING: the SiteDraft and the revision are one commit.
    let foreign = vec![AssetLink {
        sha256: sha(&e.images[0].1),
        blob: ActionHash::from_raw_36(vec![7; 36]),
    }];
    let imgs: Vec<[u8; 32]> = foreign.iter().map(|l| l.sha256).collect();
    let err = b
        .err::<_, CreateSiteOutput>(
            "create_site",
            CreateSiteInput {
                site_id: site_id.into(),
                name: e.name.clone(),
                first: Some(FirstRevisionInput {
                    project_json: project("x", &imgs),
                    assets: foreign,
                    op_id: op(70),
                }),
            },
        )
        .await;
    assert!(err.contains("INVALID"), "{err}");
    assert_eq!(
        b.chain_length().await,
        len2,
        "nothing written by a failed stage 2"
    );
    let s: Vec<SiteSummary> = b.call("list_sites", ()).await;
    assert!(empty(&s));

    // Retry the whole import (same attempt, same site_id): images are
    // deduplicated (nothing new), then the website appears once.
    let links = import_assets(&b, &e, usize::MAX).await;
    assert_eq!(
        b.chain_length().await,
        len2,
        "retried images are deduplicated"
    );
    let out = import_create(&b, &e, site_id, links.clone(), 71).await;
    assert!(out.created);
    let len3 = b.chain_length().await;
    assert_eq!(len3, len2 + 2, "SiteDraft + first revision");

    // The response was lost and the browser retries stage 2: idempotent by site_id.
    let again = import_create(&b, &e, site_id, links.clone(), 71).await;
    assert!(!again.created);
    assert_eq!(again.summary.site, out.summary.site);
    assert_eq!(b.chain_length().await, len3);
    let s: Vec<SiteSummary> = b.call("list_sites", ()).await;
    assert_eq!(s.len(), 1, "no duplicate website from retries");

    // A deliberate second import of the same backup is a separate, new website.
    let second = import_create(&b, &e, "cccccccc-dddd-4eee-8fff-000000000000", links, 72).await;
    assert!(second.created);
    assert_ne!(second.summary.site, out.summary.site);
    let s: Vec<SiteSummary> = b.call("list_sites", ()).await;
    assert_eq!(s.len(), 2);
    // Both load with valid image references.
    for site in [&out.summary.site, &second.summary.site] {
        let r: RevisionContent = b
            .call(
                "load_revision",
                LoadRevisionInput {
                    site: site.clone(),
                    revision: None,
                },
            )
            .await;
        for l in &r.assets {
            let d: AssetData = b
                .call(
                    "get_asset",
                    GetAssetInput {
                        blob: l.blob.clone(),
                    },
                )
                .await;
            assert_eq!(sha(&d.data), l.sha256);
        }
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn an_import_cannot_reference_another_owners_images_or_websites() {
    let a = Install::new().await;
    let b = Install::new().await;
    let a_site = alice_site(&a).await;
    let a_rev: RevisionContent = a
        .call(
            "load_revision",
            LoadRevisionInput {
                site: a_site.clone(),
                revision: None,
            },
        )
        .await;
    // Using A's blob locators directly (as if copied from A's chain) is refused for B.
    let imgs: Vec<[u8; 32]> = a_rev.assets.iter().map(|l| l.sha256).collect();
    let len = b.chain_length().await;
    let err = b
        .err::<_, CreateSiteOutput>(
            "create_site",
            CreateSiteInput {
                site_id: "dddddddd-eeee-4fff-8000-111111111111".into(),
                name: "x".into(),
                first: Some(FirstRevisionInput {
                    project_json: project("x", &imgs),
                    assets: a_rev.assets.clone(),
                    op_id: op(80),
                }),
            },
        )
        .await;
    assert!(err.contains("INVALID"), "{err}");
    assert_eq!(b.chain_length().await, len);
    // And A's website hash means nothing on B's chain.
    let err = b
        .err::<_, RevisionContent>(
            "load_revision",
            LoadRevisionInput {
                site: a_site,
                revision: None,
            },
        )
        .await;
    assert!(err.contains("NOT_FOUND"), "{err}");
}
