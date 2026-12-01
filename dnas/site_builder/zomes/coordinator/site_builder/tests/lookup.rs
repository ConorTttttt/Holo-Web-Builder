//! Milestone 4 Sweettest: the targeted-read save algorithm (ADR 0013).
//!
//! A save reads only its WINDOW: the expected parent plus every revision
//! committed after it. These tests pin down the cases the M3 full scan covered
//! implicitly: interleaved websites, a long-untouched website, replays with
//! other revisions in between, foreign or unknown parents, and asset links
//! inherited from the parent versus new ones.

use holochain::prelude::*;
use holochain::sweettest::*;
use sha2::{Digest, Sha256};
use site_builder::assets::{AssetMeta, PutAssetInput};
use site_builder::drafts::*;
use site_builder_integrity::*;
use std::path::{Path, PathBuf};

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../..")
}

struct T {
    conductor: SweetConductor,
    cell: SweetCell,
    n: u32,
}

impl T {
    async fn new() -> Self {
        let dna = SweetDnaFile::from_bundle(
            &repo_root().join("dnas/site_builder/workdir/site_builder.dna"),
        )
        .await
        .unwrap();
        let mut conductor = SweetConductor::standard().await;
        let app = conductor.setup_app("m4", &[dna]).await.unwrap();
        let cell = app.cells()[0].clone();
        T {
            conductor,
            cell,
            n: 0,
        }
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
    fn op(&mut self) -> String {
        self.n += 1;
        format!("lk{:0>20}", self.n)
    }
    async fn site(&self, id: u8) -> ActionHash {
        let out: CreateSiteOutput = self
            .call(
                "create_site",
                CreateSiteInput {
                    site_id: format!("1234abcd-0000-4000-8000-0000000000{id:02}"),
                    name: format!("Site {id}"),
                    first: None,
                },
            )
            .await;
        out.summary.site
    }
    fn input(
        &mut self,
        site: &ActionHash,
        parent: Option<ActionHash>,
        text: &str,
        assets: Vec<AssetLink>,
    ) -> SaveRevisionInput {
        let imgs: Vec<String> = assets.iter().map(|l| format!(r#",{{"type":"ow-image","attributes":{{"role":"img","aria-label":"P","data-asset":"{}"}}}}"#, l.sha256.iter().map(|b| format!("{b:02x}")).collect::<String>())).collect();
        let json = format!(
            r#"{{"assets":[],"styles":[],"pages":[{{"frames":[{{"component":{{"type":"wrapper","components":[{{"type":"ow-heading","components":[{{"type":"textnode","content":"{text}"}}]}}{}]}}}}],"type":"main"}}],"symbols":[],"dataSources":[]}}"#,
            imgs.join("")
        );
        SaveRevisionInput {
            site: site.clone(),
            expected_parent: parent,
            name: "Name".into(),
            project_json: json,
            assets,
            op_id: self.op(),
        }
    }
    async fn save(
        &mut self,
        site: &ActionHash,
        parent: Option<ActionHash>,
        text: &str,
    ) -> ActionHash {
        let i = self.input(site, parent, text, vec![]);
        let o: SaveOutput = self.call("save_revision", i).await;
        assert_eq!(o.status, SaveStatus::Created);
        o.revision.revision
    }
    async fn latest(&self, site: &ActionHash) -> Option<ActionHash> {
        let s: SiteSummary = self
            .call("get_site", SiteInput { site: site.clone() })
            .await;
        s.latest_revision
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn interleaved_websites_latest_history_and_stale_detection_stay_exact() {
    let mut t = T::new().await;
    let (a, b) = (t.site(1).await, t.site(2).await);
    let a1 = t.save(&a, None, "a1").await;
    let b1 = t.save(&b, None, "b1").await;
    let a2 = t.save(&a, Some(a1.clone()), "a2").await;
    let b2 = t.save(&b, Some(b1.clone()), "b2").await;
    let b3 = t.save(&b, Some(b2.clone()), "b3").await;
    // Latest per website, despite newer revisions of the other website.
    assert_eq!(t.latest(&a).await, Some(a2.clone()));
    let la: RevisionContent = t
        .call(
            "load_revision",
            LoadRevisionInput {
                site: a.clone(),
                revision: None,
            },
        )
        .await;
    assert_eq!(la.meta.revision, a2);
    // Exact history per website (no other website's revisions, none missing).
    let ha: Vec<RevisionMeta> = t
        .call("list_revisions", SiteInput { site: a.clone() })
        .await;
    assert_eq!(
        ha.iter().map(|m| m.revision.clone()).collect::<Vec<_>>(),
        vec![a2.clone(), a1.clone()]
    );
    let hb: Vec<RevisionMeta> = t
        .call("list_revisions", SiteInput { site: b.clone() })
        .await;
    assert_eq!(hb.len(), 3);
    let sites: Vec<SiteSummary> = t.call("list_sites", ()).await;
    assert_eq!(sites.iter().map(|s| s.revision_count).sum::<u32>(), 5);
    // A save of A whose parent is A's latest is NOT stale, though B saved after it.
    let a3 = t.save(&a, Some(a2.clone()), "a3").await;
    // Stale: A's revision a3 exists after a2, behind B's revisions.
    let i = t.input(&a, Some(a2.clone()), "late", vec![]);
    let e = t.err::<_, SaveOutput>("save_revision", i).await;
    assert!(e.contains("STALE"), "{e}");
    // Stale: an expected parent from another website.
    let i = t.input(&a, Some(b3.clone()), "x", vec![]);
    let e = t.err::<_, SaveOutput>("save_revision", i).await;
    assert!(e.contains("STALE"), "{e}");
    // Stale: an unknown expected parent.
    let i = t.input(&a, Some(ActionHash::from_raw_36(vec![9; 36])), "x", vec![]);
    let e = t.err::<_, SaveOutput>("save_revision", i).await;
    assert!(e.contains("STALE"), "{e}");
    // Stale: "no parent" while the website already has revisions.
    let i = t.input(&a, None, "x", vec![]);
    let e = t.err::<_, SaveOutput>("save_revision", i).await;
    assert!(e.contains("STALE"), "{e}");
    // Loading a revision by hash checks its website.
    let e = t
        .err::<_, RevisionContent>(
            "load_revision",
            LoadRevisionInput {
                site: a.clone(),
                revision: Some(b1.clone()),
            },
        )
        .await;
    assert!(e.contains("NOT_FOUND"), "{e}");
    // Restore of another website's revision is refused.
    let op = t.op();
    let e = t
        .err::<_, SaveOutput>(
            "restore_revision",
            RestoreRevisionInput {
                site: a.clone(),
                revision: b1,
                expected_parent: Some(a3.clone()),
                op_id: op,
            },
        )
        .await;
    assert!(e.contains("NOT_FOUND"), "{e}");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_long_untouched_website_saves_after_many_revisions_of_another() {
    let mut t = T::new().await;
    let (a, c) = (t.site(1).await, t.site(3).await);
    let c1 = t.save(&c, None, "c1").await;
    let mut p = None;
    for k in 0..60 {
        p = Some(t.save(&a, p, &format!("a{k}")).await);
    }
    // C's latest is found behind 60 revisions of A; saving C on top of it works.
    assert_eq!(t.latest(&c).await, Some(c1.clone()));
    let c2 = t.save(&c, Some(c1.clone()), "c2").await;
    let hc: Vec<RevisionMeta> = t
        .call("list_revisions", SiteInput { site: c.clone() })
        .await;
    assert_eq!(
        hc.iter().map(|m| m.revision.clone()).collect::<Vec<_>>(),
        vec![c2.clone(), c1.clone()]
    );
    // And a stale save of C (parent c1) is still detected across A's revisions.
    let _ = t.save(&a, p, "a-last").await;
    let i = t.input(&c, Some(c1), "stale", vec![]);
    let e = t.err::<_, SaveOutput>("save_revision", i).await;
    assert!(e.contains("STALE"), "{e}");
}

#[tokio::test(flavor = "multi_thread")]
async fn replays_are_recognised_across_other_revisions_and_op_reuse_is_refused() {
    let mut t = T::new().await;
    let (a, b) = (t.site(1).await, t.site(2).await);
    let a1 = t.save(&a, None, "a1").await;
    let req = t.input(&a, Some(a1.clone()), "a2", vec![]);
    let first: SaveOutput = t.call("save_revision", req.clone()).await;
    assert_eq!(first.status, SaveStatus::Created);
    // Other revisions arrive in between (another website, and A itself from another window).
    let b1 = t.save(&b, None, "b1").await;
    let _a3 = t
        .save(&a, Some(first.revision.revision.clone()), "a3")
        .await;
    let _ = b1;
    // The lost-response retry: same request, same parent -> replayed, nothing written.
    let again: SaveOutput = t.call("save_revision", req.clone()).await;
    assert_eq!(again.status, SaveStatus::Replayed);
    assert_eq!(again.revision.revision, first.revision.revision);
    let h: Vec<RevisionMeta> = t
        .call("list_revisions", SiteInput { site: a.clone() })
        .await;
    assert_eq!(h.len(), 3);
    // The same op id with different content is refused.
    let mut other = req.clone();
    other.project_json = other.project_json.replace("a2", "changed");
    let e = t.err::<_, SaveOutput>("save_revision", other).await;
    assert!(e.contains("op_id was already used"), "{e}");
    // The same op id on another website is refused too.
    let mut cross = req;
    cross.site = b;
    cross.expected_parent = None;
    let e = t.err::<_, SaveOutput>("save_revision", cross).await;
    assert!(e.contains("STALE") || e.contains("op_id"), "{e}");
}

#[tokio::test(flavor = "multi_thread")]
async fn inherited_image_links_are_trusted_new_ones_are_checked() {
    let mut t = T::new().await;
    let a = t.site(1).await;
    let put = |name: &str, mime: &str| {
        let data = std::fs::read(repo_root().join("ui/tests/fixtures/images").join(name)).unwrap();
        let sha: [u8; 32] = Sha256::digest(&data).into();
        (
            PutAssetInput {
                mime: mime.into(),
                sha256: sha.to_vec(),
                data,
            },
            sha,
        )
    };
    let (p_in, p_sha) = put("landscape.png", "image/png");
    let (j_in, j_sha) = put("landscape.jpg", "image/jpeg");
    let p: AssetMeta = t.call("put_asset", p_in).await;
    let j: AssetMeta = t.call("put_asset", j_in).await;
    let png = AssetLink {
        sha256: p_sha,
        blob: p.blob.clone(),
    };
    let jpg = AssetLink {
        sha256: j_sha,
        blob: j.blob.clone(),
    };
    let i = t.input(&a, None, "one", vec![png.clone()]);
    let r1: SaveOutput = t.call("save_revision", i).await;
    // Same link as the parent: fine.
    let i = t.input(
        &a,
        Some(r1.revision.revision.clone()),
        "two",
        vec![png.clone()],
    );
    let r2: SaveOutput = t.call("save_revision", i).await;
    assert_eq!(r2.status, SaveStatus::Created);
    // A new link whose blob holds a different image: refused, nothing written.
    let bad = AssetLink {
        sha256: j_sha,
        blob: p.blob.clone(),
    };
    let mut links = vec![png.clone(), bad];
    links.sort_by_key(|l| l.sha256);
    let i = t.input(&a, Some(r2.revision.revision.clone()), "three", links);
    let e = t.err::<_, SaveOutput>("save_revision", i).await;
    assert!(e.contains("INVALID"), "{e}");
    // A new link to a non-existent blob: refused.
    let ghost = AssetLink {
        sha256: j_sha,
        blob: ActionHash::from_raw_36(vec![3; 36]),
    };
    let mut links = vec![png.clone(), ghost];
    links.sort_by_key(|l| l.sha256);
    let i = t.input(&a, Some(r2.revision.revision.clone()), "three", links);
    let e = t.err::<_, SaveOutput>("save_revision", i).await;
    assert!(e.contains("INVALID"), "{e}");
    // A correct new link: accepted.
    let mut links = vec![png, jpg];
    links.sort_by_key(|l| l.sha256);
    let i = t.input(&a, Some(r2.revision.revision.clone()), "three", links);
    let r3: SaveOutput = t.call("save_revision", i).await;
    assert_eq!(r3.status, SaveStatus::Created);
    // Restoring revision 1 (one image) on top works and keeps history.
    let op = t.op();
    let r4: SaveOutput = t
        .call(
            "restore_revision",
            RestoreRevisionInput {
                site: a.clone(),
                revision: r1.revision.revision,
                expected_parent: Some(r3.revision.revision),
                op_id: op,
            },
        )
        .await;
    assert_eq!(r4.status, SaveStatus::Created);
    let h: Vec<RevisionMeta> = t.call("list_revisions", SiteInput { site: a }).await;
    assert_eq!(h.len(), 4);
}
