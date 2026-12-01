//! Milestone 5 Sweettest: the PUBLISHING DNA against a real conductor and real WASM.
//! Requires `npm run build:happ` (DNA bundle + the test-only `publishing_testkit` WASM).
//!
//! `publishing_testkit` is attached next to the production coordinator (coordinators are
//! not part of the DNA hash). Its `forge_*` functions commit directly, bypassing every
//! coordinator check, so the tests using them prove the INTEGRITY rules on their own.

use holochain::prelude::*;
use holochain::sweettest::*;
use publishing::{
    OwnPublication, PrivateSiteInput, PublishInput, PublishOutput, ReleaseReceipts, ReleaseRecord,
    SiteHistory, SiteInfo,
};
use publishing_integrity::*;
use publishing_testkit::{ForgeLink, ForgeUpdate, Probe};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

const SITE_ID: &str = "3b0d6c1e-8f4a-4c2b-9e7d-5a1f0c3b2d4e";
const OTHER_SITE_ID: &str = "0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d";

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../..")
}
fn seed() -> String {
    let n = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    format!("openweb-publishing-test-{n:032x}")
}

async fn bundle() -> DnaFile {
    SweetDnaFile::from_bundle(&repo_root().join("dnas/publishing/workdir/openweb_publishing.dna"))
        .await
        .expect("publishing DNA bundle missing: run `npm run build:happ` first")
}

/// The shipped publishing DNA plus the test-only coordinator, on a fresh test network.
async fn dna_with_testkit(network_seed: &str) -> DnaFile {
    let mut dna = bundle().await.with_network_seed(network_seed.into()).await;
    let path = repo_root().join("target/wasm32-unknown-unknown/release/publishing_testkit.wasm");
    let wasm = DnaWasm::from(
        std::fs::read(&path).expect("testkit WASM missing: run `npm run build:zomes`"),
    );
    let hash = DnaWasmHashed::from_content(wasm.clone()).await.into_hash();
    let def = CoordinatorZomeDef::from(ZomeDef::Wasm(WasmZomeDef::new(
        hash,
        Some(vec!["publishing_integrity".into()]),
    )));
    dna.update_coordinators(vec![("publishing_testkit".into(), def)], vec![wasm])
        .await
        .unwrap();
    dna
}

fn op(n: u32) -> String {
    format!("op{n:0>20}")
}
fn rev(n: u8) -> ActionHash {
    ActionHash::from_raw_36(vec![n; 36]) // synthetic private revision reference
}
fn input(n: u32, site: Option<ActionHash>, prev: Option<ActionHash>, digest: u8) -> PublishInput {
    PublishInput {
        op_id: op(n),
        private_site_id: SITE_ID.into(),
        private_revision: rev(digest),
        expected_site: site,
        expected_previous: prev,
        manifest_digest: vec![digest; 32],
    }
}
fn rel(site: &ActionHash, previous: Option<ActionHash>, b: u8) -> Release {
    Release {
        schema_version: SCHEMA_VERSION,
        site: site.clone(),
        previous,
        manifest_format: MANIFEST_FORMAT.into(),
        digest_algorithm: DIGEST_ALGORITHM.into(),
        manifest_digest: vec![b; 32],
    }
}

struct One {
    c: SweetConductor,
    cell: SweetCell,
}
impl One {
    async fn new() -> Self {
        let mut c = SweetConductor::standard().await;
        let app = c
            .setup_app("openweb_publishing", &[dna_with_testkit(&seed()).await])
            .await
            .unwrap();
        let cell = app.cells()[0].clone();
        Self { c, cell }
    }
    fn app(&self) -> SweetZome {
        self.cell.zome("publishing")
    }
    fn kit(&self) -> SweetZome {
        self.cell.zome("publishing_testkit")
    }
    async fn call<
        I: serde::Serialize + std::fmt::Debug,
        O: serde::de::DeserializeOwned + std::fmt::Debug,
    >(
        &self,
        f: &str,
        i: I,
    ) -> O {
        self.c.call(&self.app(), f, i).await
    }
    async fn kit_call<
        I: serde::Serialize + std::fmt::Debug,
        O: serde::de::DeserializeOwned + std::fmt::Debug,
    >(
        &self,
        f: &str,
        i: I,
    ) -> O {
        self.c.call(&self.kit(), f, i).await
    }
    async fn err<
        I: serde::Serialize + std::fmt::Debug,
        O: serde::de::DeserializeOwned + std::fmt::Debug,
    >(
        &self,
        zome: SweetZome,
        f: &str,
        i: I,
    ) -> String {
        match self.c.call_fallible::<I, O>(&zome, f, i).await {
            Ok(v) => panic!("{f} unexpectedly succeeded: {v:?}"),
            Err(e) => format!("{e:?}"),
        }
    }
    async fn len(&self) -> u32 {
        self.kit_call("chain_length", ()).await
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn testkit_does_not_change_the_dna_hash() {
    let s = seed();
    let plain = bundle().await.with_network_seed(s.clone()).await;
    assert_eq!(plain.dna_hash(), dna_with_testkit(&s).await.dna_hash());
}

#[tokio::test(flavor = "multi_thread")]
async fn first_publication_creates_site_release_link_and_binding_atomically() {
    let t = One::new().await;
    let base = t.len().await;
    let p: PublishOutput = t.call("publish", input(1, None, None, 1)).await;
    assert!(!p.replayed && p.previous.is_none());
    assert_eq!(
        t.len().await,
        base + 4,
        "site + release + link + binding, one commit"
    );
    let r: Option<ReleaseRecord> = t.call("get_release", p.release.clone()).await;
    let r = r.unwrap();
    assert_eq!(
        (r.site.clone(), r.manifest_digest.clone(), r.schema_version),
        (p.site.clone(), vec![1u8; 32], SCHEMA_VERSION)
    );
    assert_eq!(
        r.author,
        t.cell.agent_pubkey().clone(),
        "owner = validated author"
    );
    let info: Option<SiteInfo> = t.call("site_info", p.site.clone()).await;
    assert_eq!(info.unwrap().author, t.cell.agent_pubkey().clone());
    let mine: Option<OwnPublication> = t
        .call(
            "my_publication",
            PrivateSiteInput {
                private_site_id: SITE_ID.into(),
            },
        )
        .await;
    let mine = mine.unwrap();
    assert_eq!((mine.site, mine.releases.len()), (p.site.clone(), 1));
    assert_eq!(
        mine.releases[0].private_revision,
        rev(1),
        "the owner can find the revision a release came from"
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn later_releases_reuse_the_site_and_refuse_stale_mismatched_or_conflicting_requests() {
    let t = One::new().await;
    let p1: PublishOutput = t.call("publish", input(1, None, None, 1)).await;
    // Stale previous (None while p1 exists) and wrong public identity.
    let e = t
        .err::<_, PublishOutput>(t.app(), "publish", input(2, Some(p1.site.clone()), None, 2))
        .await;
    assert!(e.contains("STALE_RELEASE"), "{e}");
    let e = t
        .err::<_, PublishOutput>(
            t.app(),
            "publish",
            input(2, None, Some(p1.release.clone()), 2),
        )
        .await;
    assert!(e.contains("SITE_MISMATCH"), "{e}");
    let p2: PublishOutput = t
        .call(
            "publish",
            input(2, Some(p1.site.clone()), Some(p1.release.clone()), 2),
        )
        .await;
    assert_eq!(
        (p2.site.clone(), p2.previous.clone()),
        (p1.site.clone(), Some(p1.release.clone()))
    );
    // Re-releasing EARLIER content creates a NEW record (never rewrites p1).
    let p3: PublishOutput = t
        .call(
            "publish",
            input(3, Some(p1.site.clone()), Some(p2.release.clone()), 1),
        )
        .await;
    assert_ne!(p3.release, p1.release);
    let h: SiteHistory = t.call("site_history", p1.site.clone()).await;
    assert_eq!(
        (h.releases.len(), h.unavailable, h.truncated),
        (3, 0, false)
    );
    // A second private website gets its own public identity.
    let mut other = input(4, None, None, 4);
    other.private_site_id = OTHER_SITE_ID.into();
    let q: PublishOutput = t.call("publish", other).await;
    assert_ne!(q.site, p1.site);
}

#[tokio::test(flavor = "multi_thread")]
async fn retries_replay_and_the_same_op_id_with_different_content_is_refused() {
    let t = One::new().await;
    let p: PublishOutput = t.call("publish", input(1, None, None, 1)).await;
    let len = t.len().await;
    // Lost response: the identical request replays (even with expected_site now known).
    let again: PublishOutput = t.call("publish", input(1, None, None, 1)).await;
    assert!(again.replayed && again.release == p.release && again.site == p.site);
    let again2: PublishOutput = t
        .call("publish", input(1, Some(p.site.clone()), None, 1))
        .await;
    assert!(again2.replayed);
    assert_eq!(t.len().await, len, "replays write nothing");
    // Same op id, different digest / revision / website: never replayed, never replaced.
    let mut diff_digest = input(1, None, None, 1);
    diff_digest.manifest_digest = vec![9; 32];
    let mut diff_rev = input(1, None, None, 1);
    diff_rev.private_revision = rev(8);
    let mut diff_site = input(1, None, None, 1);
    diff_site.private_site_id = OTHER_SITE_ID.into();
    for (what, i) in [
        ("digest", diff_digest),
        ("revision", diff_rev),
        ("website", diff_site),
    ] {
        let e = t.err::<_, PublishOutput>(t.app(), "publish", i).await;
        assert!(e.contains("OP_ID_CONFLICT"), "{what}: {e}");
    }
    assert_eq!(t.len().await, len);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_failure_at_the_last_write_commits_nothing() {
    // The binding is the LAST write of `publish`; an invalid private website id makes
    // only the binding invalid, after the site, release and link were created in the
    // same call. Atomic commit => nothing remains (real production code path).
    let t = One::new().await;
    let base = t.len().await;
    let mut bad = input(1, None, None, 1);
    bad.private_site_id = "not-a-uuid".into();
    let e = t.err::<_, PublishOutput>(t.app(), "publish", bad).await;
    assert!(e.contains("malformed PublishBinding"), "{e}");
    assert_eq!(t.len().await, base, "no partial publication");
    let mine: Vec<OwnPublication> = t.call("my_publications", ()).await;
    assert!(mine.is_empty());
    // Malformed inputs are refused before any write.
    let mut bad_op = input(2, None, None, 1);
    bad_op.op_id = "short".into();
    let e = t.err::<_, PublishOutput>(t.app(), "publish", bad_op).await;
    assert!(e.contains("INVALID"), "{e}");
    let mut bad_digest = input(3, None, None, 1);
    bad_digest.manifest_digest = vec![1; 31];
    let e = t
        .err::<_, PublishOutput>(t.app(), "publish", bad_digest)
        .await;
    assert!(e.contains("INVALID"), "{e}");
    assert_eq!(t.len().await, base);
}

#[tokio::test(flavor = "multi_thread")]
async fn simultaneous_publications_commit_exactly_one() {
    let t = One::new().await;
    let p: PublishOutput = t.call("publish", input(1, None, None, 1)).await;
    let s = Some(p.site.clone());
    let prev = Some(p.release.clone());
    for round in 0..3u32 {
        let latest: Option<OwnPublication> = t
            .call(
                "my_publication",
                PrivateSiteInput {
                    private_site_id: SITE_ID.into(),
                },
            )
            .await;
        let prev_now = latest.unwrap().releases.last().map(|r| r.release.clone());
        let base = 10 + round * 10;
        let zome = t.app();
        let call = |k: u32| {
            t.c.call_fallible::<_, PublishOutput>(
                &zome,
                "publish",
                input(base + k, s.clone(), prev_now.clone(), (base + k) as u8),
            )
        };
        let (r0, r1, r2, r3) = tokio::join!(call(0), call(1), call(2), call(3));
        let results = [r0, r1, r2, r3];
        let ok = results.iter().filter(|r| r.is_ok()).count();
        let errors: Vec<String> = results
            .iter()
            .filter_map(|r| r.as_ref().err().map(|e| format!("{e:?}")))
            .collect();
        assert_eq!(ok, 1, "round {round}: exactly one of 4 windows commits");
        for e in &errors {
            assert!(
                e.contains("HeadMoved") || e.contains("STALE_RELEASE"),
                "round {round}: unexpected {e}"
            );
        }
    }
    let h: SiteHistory = t.call("site_history", p.site.clone()).await;
    assert_eq!(h.releases.len(), 4, "linear: 1 + 3 rounds");
    let _ = prev;
}

#[tokio::test(flavor = "multi_thread")]
async fn integrity_rejects_malformed_branching_and_mutating_records() {
    let t = One::new().await;
    let p: PublishOutput = t.call("publish", input(1, None, None, 1)).await;
    let good = rel(&p.site, Some(p.release.clone()), 2);
    let invalid = |e: &str| e.contains("Invalid") || e.contains("invalid");
    let cases = vec![
        (
            "schema version",
            Release {
                schema_version: 2,
                ..good.clone()
            },
        ),
        (
            "manifest format",
            Release {
                manifest_format: "openweb-static-site/2".into(),
                ..good.clone()
            },
        ),
        (
            "digest algorithm",
            Release {
                digest_algorithm: "md5".into(),
                ..good.clone()
            },
        ),
        (
            "short digest",
            Release {
                manifest_digest: vec![2; 31],
                ..good.clone()
            },
        ),
        (
            "long digest",
            Release {
                manifest_digest: vec![2; 33],
                ..good.clone()
            },
        ),
        (
            "site is a release",
            Release {
                site: p.release.clone(),
                ..good.clone()
            },
        ),
        (
            "previous is a site",
            Release {
                previous: Some(p.site.clone()),
                ..good.clone()
            },
        ),
        (
            "site does not exist",
            Release {
                site: ActionHash::from_raw_36(vec![3; 36]),
                ..good.clone()
            },
        ),
    ];
    for (what, r) in cases {
        let e = t.err::<_, ActionHash>(t.kit(), "forge_release", r).await;
        assert!(
            invalid(&e) || e.contains("DepMissingFromDht"),
            "{what}: {e}"
        ); // missing dependency: commit refused, nothing written
    }
    let e = t
        .err::<_, ActionHash>(t.kit(), "forge_site_version", 9u16)
        .await;
    assert!(invalid(&e), "site schema: {e}");
    // Ordering (ADR 0016): repeated first release, duplicate and stale predecessors.
    let e = t
        .err::<_, ActionHash>(t.kit(), "forge_release", rel(&p.site, None, 5))
        .await;
    assert!(e.contains(NOT_LATEST), "repeated first: {e}");
    let r2: ActionHash = t.kit_call("forge_release", good.clone()).await; // valid next (no link)
    let e = t
        .err::<_, ActionHash>(
            t.kit(),
            "forge_release",
            rel(&p.site, Some(p.release.clone()), 6),
        )
        .await;
    assert!(e.contains(NOT_LATEST), "duplicate predecessor: {e}");
    let r3: ActionHash = t
        .kit_call("forge_release", rel(&p.site, Some(r2.clone()), 7))
        .await;
    let e = t
        .err::<_, ActionHash>(t.kit(), "forge_release", rel(&p.site, Some(r2.clone()), 8))
        .await;
    assert!(e.contains(NOT_LATEST), "stale predecessor: {e}");
    // Cross-site predecessor.
    let other: ActionHash = t.kit_call("forge_site", ()).await;
    let o1: ActionHash = t.kit_call("forge_release", rel(&other, None, 1)).await;
    let e = t
        .err::<_, ActionHash>(t.kit(), "forge_release", rel(&p.site, Some(o1.clone()), 9))
        .await;
    assert!(e.contains("different site"), "{e}");
    // Links: wrong site, tagged, base not a site, deleting.
    let e = t
        .err::<_, ActionHash>(
            t.kit(),
            "forge_link",
            ForgeLink {
                base: p.site.clone(),
                target: o1.clone(),
                tag: vec![],
            },
        )
        .await;
    assert!(e.contains("different site"), "{e}");
    let e = t
        .err::<_, ActionHash>(
            t.kit(),
            "forge_link",
            ForgeLink {
                base: p.site.clone(),
                target: r3.clone(),
                tag: vec![1],
            },
        )
        .await;
    assert!(e.contains("no tag"), "{e}");
    let e = t
        .err::<_, ActionHash>(
            t.kit(),
            "forge_link",
            ForgeLink {
                base: p.release.clone(),
                target: r3.clone(),
                tag: vec![],
            },
        )
        .await;
    assert!(e.contains("not a PublishedSite"), "{e}");
    let ok_link: ActionHash = t
        .kit_call(
            "forge_link",
            ForgeLink {
                base: p.site.clone(),
                target: r3.clone(),
                tag: vec![],
            },
        )
        .await;
    let e = t
        .err::<_, ActionHash>(t.kit(), "forge_delete_link", ok_link)
        .await;
    assert!(e.contains(IMMUTABLE), "{e}");
    // Immutability of published records.
    let e = t
        .err::<_, ActionHash>(
            t.kit(),
            "forge_update",
            ForgeUpdate {
                original: p.release.clone(),
                replacement: good.clone(),
            },
        )
        .await;
    assert!(e.contains(IMMUTABLE), "{e}");
    for h in [&p.release, &p.site] {
        let e = t
            .err::<_, ActionHash>(t.kit(), "forge_delete", h.clone())
            .await;
        assert!(e.contains(IMMUTABLE), "{e}");
    }
    let r: Option<ReleaseRecord> = t.call("get_release", p.release.clone()).await;
    assert_eq!(
        r.unwrap().manifest_digest,
        vec![1u8; 32],
        "the original release is unchanged"
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn private_binding_rules_are_enforced_on_the_author() {
    let t = One::new().await;
    let p: PublishOutput = t.call("publish", input(1, None, None, 1)).await;
    let good = PublishBinding {
        schema_version: SCHEMA_VERSION,
        nonce: vec![0; 32],
        op_id: op(9),
        private_site_id: SITE_ID.into(),
        private_revision: rev(1),
        published_site: p.site.clone(),
        release: p.release.clone(),
    };
    for (what, b) in [
        (
            "short nonce",
            PublishBinding {
                nonce: vec![0; 31],
                ..good.clone()
            },
        ),
        (
            "bad op id",
            PublishBinding {
                op_id: "x".into(),
                ..good.clone()
            },
        ),
        (
            "site is a release",
            PublishBinding {
                published_site: p.release.clone(),
                ..good.clone()
            },
        ),
    ] {
        let e = t.err::<_, ActionHash>(t.kit(), "forge_binding", b).await;
        assert!(e.contains("nvalid"), "{what}: {e}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn publications_survive_a_conductor_restart_and_retries_after_restart_replay() {
    let mut t = One::new().await;
    let p: PublishOutput = t.call("publish", input(1, None, None, 1)).await;
    t.c.shutdown().await;
    t.c.startup().await;
    let mine: Option<OwnPublication> = t
        .call(
            "my_publication",
            PrivateSiteInput {
                private_site_id: SITE_ID.into(),
            },
        )
        .await;
    assert_eq!(mine.unwrap().releases[0].release, p.release);
    let again: PublishOutput = t.call("publish", input(1, None, None, 1)).await;
    assert!(
        again.replayed && again.release == p.release,
        "a retry after a crash finds the committed result"
    );
    let p2: PublishOutput = t
        .call(
            "publish",
            input(2, Some(p.site.clone()), Some(p.release.clone()), 2),
        )
        .await;
    assert_eq!(p2.previous, Some(p.release));
}

/// Two agents on one isolated in-process publishing network.
#[tokio::test(flavor = "multi_thread")]
async fn a_second_agent_retrieves_and_cannot_forge_and_the_owner_sees_peer_receipts() {
    let mut cs = SweetConductorBatch::standard(2).await;
    let dna = dna_with_testkit(&seed()).await;
    let apps = cs.setup_app("openweb_publishing", &[dna]).await.unwrap();
    let ((a,), (b,)) = apps.into_tuples();
    cs.exchange_peer_info().await;
    let (a_app, b_app, b_kit) = (
        a.zome("publishing"),
        b.zome("publishing"),
        b.zome("publishing_testkit"),
    );

    let t0 = Instant::now();
    let p: PublishOutput = cs[0].call(&a_app, "publish", input(1, None, None, 1)).await;
    let mut seen: Option<ReleaseRecord> = None;
    for _ in 0..120 {
        seen = cs[1].call(&b_app, "get_release", p.release.clone()).await;
        if seen.is_some() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    let seen = seen.expect("B retrieves A's release over the network");
    println!(
        "B retrieved A's release after {:.2} s",
        t0.elapsed().as_secs_f64()
    );
    assert_eq!(&seen.author, a.agent_pubkey());
    let info: Option<SiteInfo> = cs[1].call(&b_app, "site_info", p.site.clone()).await;
    assert_eq!(&info.unwrap().author, a.agent_pubkey());

    // Private binding: action metadata may be visible, its content is not.
    let mine: Option<OwnPublication> = cs[0]
        .call(
            &a_app,
            "my_publication",
            PrivateSiteInput {
                private_site_id: SITE_ID.into(),
            },
        )
        .await;
    assert!(mine.is_some());
    let other_view: Option<OwnPublication> = cs[1]
        .call(
            &b_app,
            "my_publication",
            PrivateSiteInput {
                private_site_id: SITE_ID.into(),
            },
        )
        .await;
    assert!(
        other_view.is_none(),
        "B has no access to A's private bindings"
    );
    let synthetic_private_revision: Probe = cs[1].call(&b_kit, "probe", rev(1)).await;
    assert!(!synthetic_private_revision.found);

    // B cannot release into, link onto or extend A's site.
    let forged = rel(&p.site, Some(p.release.clone()), 6);
    let e = format!(
        "{:?}",
        cs[1]
            .call_fallible::<_, ActionHash>(&b_kit, "forge_release", forged.clone())
            .await
            .unwrap_err()
    );
    assert!(e.contains("another agent"), "{e}");
    let b_site: ActionHash = cs[1].call(&b_kit, "forge_site", ()).await;
    let b_rel: ActionHash = cs[1]
        .call(&b_kit, "forge_release", rel(&b_site, None, 6))
        .await;
    let e = format!(
        "{:?}",
        cs[1]
            .call_fallible::<_, ActionHash>(
                &b_kit,
                "forge_link",
                ForgeLink {
                    base: p.site.clone(),
                    target: b_rel.clone(),
                    tag: vec![]
                }
            )
            .await
            .unwrap_err()
    );
    assert!(e.contains("another agent"), "{e}");
    // Identical content published by B is a DIFFERENT public identity.
    let b_same: ActionHash = cs[1]
        .call(&b_kit, "forge_release", rel(&b_site, Some(b_rel), 1))
        .await;
    let b_same_rec: Option<ReleaseRecord> = cs[1].call(&b_app, "get_release", b_same).await;
    let b_same_rec = b_same_rec.unwrap();
    assert_eq!(
        b_same_rec.manifest_digest, seen.manifest_digest,
        "same files"
    );
    assert_ne!(
        b_same_rec.site, seen.site,
        "different public website identity"
    );
    assert_ne!(b_same_rec.author, seen.author, "different publisher");

    // Peer receipt: A learns that another agent validated its release.
    let mut receipts = ReleaseReceipts { validators: vec![] };
    for _ in 0..240 {
        receipts = cs[0]
            .call(&a_app, "release_receipts", p.release.clone())
            .await;
        if !receipts.validators.is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    println!(
        "A saw {} validator receipt(s) after {:.2} s",
        receipts.validators.len(),
        t0.elapsed().as_secs_f64()
    );
    assert!(
        receipts.validators.contains(b.agent_pubkey()),
        "B's signed validation receipt reaches A"
    );
    assert!(!receipts.validators.contains(a.agent_pubkey()));

    await_consistency_s(300, [&a, &b])
        .await
        .expect("consistency");
    for (i, c) in cs.iter().enumerate() {
        let invalid = c
            .get_invalid_integrated_ops(a.cell_id().dna_hash())
            .await
            .unwrap();
        // B's forged-and-refused attempts never left B's conductor (inline validation).
        assert!(
            invalid.is_empty(),
            "conductor {i} holds {} invalid ops",
            invalid.len()
        );
    }
}
