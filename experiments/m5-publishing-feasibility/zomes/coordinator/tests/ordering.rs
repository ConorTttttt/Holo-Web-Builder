//! Milestone 5 release-ORDERING investigation (owner M5 implementation §4; ADR 0016).
//! SYNTHETIC data, isolated in-process network.
//!
//! The experiment DNA carries the candidate rule (`validate_release_order`, agent-activity
//! op): `previous` must be the author's latest earlier release of the same site, checked by
//! a hash-bounded `must_get_agent_activity` walk. A CONTROL bundle is identical except for
//! that rule; the measurement test compares the two.
//!
//! Run: CARGO_TARGET_DIR=target cargo test --manifest-path experiments/m5-publishing-feasibility/Cargo.toml \
//!        -p pubfeas --test ordering -- --test-threads=1 --nocapture
//! Measurement sizes: ORDERING_SIZES="10,100,500" (default "10,100,300").

use holochain::prelude::*;
use holochain::sweettest::*;
use pubfeas::{ForgeLink, PublishInput, PublishOutput, ReleaseView};
use pubfeas_integrity::{Release, DIGEST_ALGORITHM, MANIFEST_FORMAT, NOT_LATEST, SCHEMA_VERSION};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../..")
}
fn seed() -> String {
    let n = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    format!("openweb-publishing-test-{n:032x}")
}
async fn dna(control: bool, network_seed: &str) -> (RoleName, DnaFile) {
    let p = if control {
        "experiments/m5-publishing-feasibility/workdir-control/openweb_publishing_feasibility_control.dna"
    } else {
        "experiments/m5-publishing-feasibility/workdir/openweb_publishing_feasibility.dna"
    };
    let d = SweetDnaFile::from_bundle(&repo_root().join(p))
        .await
        .expect("build first");
    (
        "publishing".into(),
        d.with_network_seed(network_seed.into()).await,
    )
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
    z: SweetZome,
}
impl One {
    async fn new(control: bool) -> Self {
        let mut c = SweetConductor::standard().await;
        let app = c
            .setup_app("p", [&dna(control, &seed()).await])
            .await
            .unwrap();
        let z = app.cells()[0].zome("pubfeas");
        Self { c, z }
    }
    async fn site(&self) -> ActionHash {
        self.c.call(&self.z, "forge_site", ()).await
    }
    /// Commit a release directly (modified-coordinator path: no coordinator checks, no link).
    async fn forge(&self, r: Release) -> Result<ActionHash, String> {
        self.c
            .call_fallible::<_, ActionHash>(&self.z, "forge_release", r)
            .await
            .map_err(|e| format!("{e:?}"))
    }
    async fn ok(&self, r: Release) -> ActionHash {
        self.forge(r).await.expect("expected a valid release")
    }
    async fn refused(&self, r: Release, what: &str) {
        let e = self.forge(r).await.expect_err(what);
        assert!(e.contains(NOT_LATEST), "{what}: unexpected error {e}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn o1_first_sequential_duplicate_stale_and_repeated_first_releases() {
    let t = One::new(false).await;
    let s = t.site().await;
    // First release, then correct sequential releases.
    let r1 = t.ok(rel(&s, None, 1)).await;
    let r2 = t.ok(rel(&s, Some(r1.clone()), 2)).await;
    let r3 = t.ok(rel(&s, Some(r2.clone()), 3)).await;
    // A second "first" release of the same site.
    t.refused(rel(&s, None, 9), "repeated first release").await;
    // Duplicate predecessor (r1 already superseded by r2): an application-level branch.
    t.refused(rel(&s, Some(r1.clone()), 9), "duplicate predecessor")
        .await;
    // Stale predecessor (two behind).
    t.refused(rel(&s, Some(r2.clone()), 9), "stale predecessor")
        .await;
    // The correct next release is still accepted after the refusals.
    let _r4 = t.ok(rel(&s, Some(r3), 4)).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn o2_interleaved_sites_cross_site_and_missing_links() {
    let t = One::new(false).await;
    let (a, b) = (t.site().await, t.site().await);
    let a1 = t.ok(rel(&a, None, 1)).await;
    let b1 = t.ok(rel(&b, None, 1)).await;
    let a2 = t.ok(rel(&a, Some(a1.clone()), 2)).await; // b1 in between is another site: fine
    let b2 = t.ok(rel(&b, Some(b1.clone()), 2)).await;
    let _b3 = t.ok(rel(&b, Some(b2), 3)).await;
    let _a3 = t.ok(rel(&a, Some(a2.clone()), 3)).await; // many other-site releases between
                                                        // Cross-site predecessor (structural rule).
    let e = t.forge(rel(&a, Some(b1.clone()), 9)).await.unwrap_err();
    assert!(e.contains("different site"), "{e}");
    // None of the releases above has a SiteReleases link (forged path): ordering does not
    // depend on links, so an unlinked newer release still makes a1/a2 superseded.
    t.refused(
        rel(&a, Some(a2), 9),
        "predecessor superseded by an UNLINKED release",
    )
    .await;
    // Links are the discovery index: an unlinked release is invisible to link-based history.
    let linked: Vec<ActionHash> = t.c.call(&t.z, "site_releases", a.clone()).await;
    assert!(linked.is_empty(), "forged releases have no links");
    // A link is still validated (base/target/author/site).
    let _: ActionHash =
        t.c.call(
            &t.z,
            "forge_link",
            ForgeLink {
                base: a.clone(),
                target: a1,
            },
        )
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn o3_official_coordinator_path_same_commit_site_and_release() {
    // `publish` creates PublishedSite + Release + link + binding in ONE commit: the walk's
    // chain top is still in the scratch space during inline validation.
    let t = One::new(false).await;
    let rev = ActionHash::from_raw_36(vec![7u8; 36]);
    let mk = |op: u32, prev: Option<ActionHash>| PublishInput {
        op_id: format!("op{op:0>20}"),
        private_site_id: "3b0d6c1e-8f4a-4c2b-9e7d-5a1f0c3b2d4e".into(),
        private_revision: rev.clone(),
        expected_previous: prev,
        manifest_digest: vec![op as u8; 32],
        fail_after: None,
    };
    let p1: PublishOutput = t.c.call(&t.z, "publish", mk(1, None)).await;
    let p2: PublishOutput =
        t.c.call(&t.z, "publish", mk(2, Some(p1.release.clone())))
            .await;
    // A modified coordinator re-using p1 as predecessor is refused by integrity.
    t.refused(
        rel(&p1.site, Some(p1.release.clone()), 9),
        "branch after official releases",
    )
    .await;
    let hist: Vec<ActionHash> = t.c.call(&t.z, "site_releases", p1.site.clone()).await;
    assert_eq!(hist.len(), 2);
    let _ = p2;
}

#[tokio::test(flavor = "multi_thread")]
async fn o4_remote_authorities_validate_and_delayed_dependencies_resolve() {
    // B joins only AFTER A has published several releases (delayed dependencies), then
    // acts as an authority for A's ops. Honest history must integrate with no invalid ops.
    let mut cs = SweetConductorBatch::standard(2).await;
    let role = dna(false, &seed()).await;
    let a = cs[0].setup_app("p", [&role]).await.unwrap();
    let az = a.cells()[0].zome("pubfeas");
    let s: ActionHash = cs[0].call(&az, "forge_site", ()).await;
    let mut prev = None;
    for i in 0..5u8 {
        let h: ActionHash = cs[0]
            .call(&az, "forge_release", rel(&s, prev.clone(), i))
            .await;
        prev = Some(h);
    }
    let b = cs[1].setup_app("p", [&role]).await.unwrap();
    let bz = b.cells()[0].zome("pubfeas");
    let t0 = Instant::now();
    cs.exchange_peer_info().await;
    await_consistency([a.cells()[0].clone(), b.cells()[0].clone()].iter())
        .await
        .expect("consistency");
    let consistency = t0.elapsed();
    let seen: Option<ReleaseView> = cs[1].call(&bz, "get_release", prev.clone().unwrap()).await;
    assert!(seen.is_some(), "B retrieves A's latest release");
    let dna_hash = a.cells()[0].cell_id().dna_hash().clone();
    for (i, c) in cs.iter().enumerate() {
        let invalid = c.get_invalid_integrated_ops(&dna_hash).await.unwrap();
        assert!(
            invalid.is_empty(),
            "conductor {i}: honest history must validate everywhere ({} invalid)",
            invalid.len()
        );
    }
    println!(
        "O4: B joined after 5 releases; consistency in {:.2} s; 0 invalid ops on both conductors",
        consistency.as_secs_f64()
    );
}

fn rss_mb() -> f64 {
    let s = std::fs::read_to_string("/proc/self/status").unwrap();
    let kb: f64 = s
        .lines()
        .find(|l| l.starts_with("VmRSS:"))
        .unwrap()
        .split_whitespace()
        .nth(1)
        .unwrap()
        .parse()
        .unwrap();
    kb / 1024.0
}

fn pct(v: &mut [f64], p: f64) -> f64 {
    v.sort_by(|a, b| a.partial_cmp(b).unwrap());
    v[((v.len() as f64 - 1.0) * p).round() as usize]
}

/// Latency of one release commit (inline validation included) at history size n, with
/// and without the ordering rule, for: (a) the next release of a long single-site
/// history, (b) the next release of a site after n releases of OTHER sites (interleaved),
/// (c) the FIRST release of an old site after n other releases (longest walk).
#[tokio::test(flavor = "multi_thread")]
async fn o5_measure_validation_cost_by_history_size() {
    let sizes: Vec<usize> = std::env::var("ORDERING_SIZES")
        .unwrap_or_else(|_| "10,100,300".into())
        .split(',')
        .map(|s| s.trim().parse().unwrap())
        .collect();
    println!("ORDERING_MEASURE variant,n,case,p50_ms,p95_ms,max_ms,rss_mb");
    for control in [true, false] {
        let variant = if control { "control" } else { "ordering" };
        for &n in &sizes {
            let mut t = One::new(control).await;
            let (main, other, late) = (t.site().await, t.site().await, t.site().await);
            // Build history: n releases, mostly on `main`, every 4th on `other`.
            let (mut pm, mut po) = (None, None);
            for i in 0..n {
                if i % 4 == 3 {
                    po = Some(t.ok(rel(&other, po.clone(), (i % 250) as u8)).await);
                } else {
                    pm = Some(t.ok(rel(&main, pm.clone(), (i % 250) as u8)).await);
                }
            }
            // (a) next releases of `main`.
            let mut a = vec![];
            for k in 0..10u8 {
                let t0 = Instant::now();
                pm = Some(t.ok(rel(&main, pm.clone(), k)).await);
                a.push(t0.elapsed().as_secs_f64() * 1e3);
            }
            // (b) `other` after many `main` releases since its previous.
            let mut b = vec![];
            for k in 0..5u8 {
                for _ in 0..(n / 5).max(1) {
                    pm = Some(t.ok(rel(&main, pm.clone(), k)).await);
                }
                let t0 = Instant::now();
                po = Some(t.ok(rel(&other, po.clone(), k)).await);
                b.push(t0.elapsed().as_secs_f64() * 1e3);
            }
            // (c) first release of `late` (created before everything): the full walk.
            let t0 = Instant::now();
            let _ = t.ok(rel(&late, None, 1)).await;
            let mut c = vec![t0.elapsed().as_secs_f64() * 1e3];
            let rss = rss_mb();
            for (case, v) in [
                ("next-same-site", &mut a),
                ("interleaved-after-n/5", &mut b),
                ("first-after-all", &mut c),
            ] {
                println!(
                    "ORDERING_MEASURE {variant},{n},{case},{:.1},{:.1},{:.1},{rss:.0}",
                    pct(v, 0.5),
                    pct(v, 0.95),
                    pct(v, 1.0)
                );
            }
            let len: u32 = t.c.call(&t.z, "chain_length", ()).await;
            println!("ORDERING_CHAIN {variant},{n},chain_length={len}");
            t.c.shutdown().await;
        }
    }
}

/// Propagation: time until a second agent retrieves a release, and until both conductors
/// have integrated all ops (agent-activity validation included), at a history size.
#[tokio::test(flavor = "multi_thread")]
async fn o6_measure_propagation_with_history() {
    let sizes: Vec<usize> = std::env::var("ORDERING_PROPAGATION_N")
        .unwrap_or_else(|_| "100".into())
        .split(',')
        .map(|s| s.trim().parse().unwrap())
        .collect();
    for (n, control) in sizes.iter().flat_map(|&n| [(n, true), (n, false)]) {
        let mut cs = SweetConductorBatch::standard(2).await;
        let role = dna(control, &seed()).await;
        let apps = cs.setup_app("p", [&role]).await.unwrap();
        let ((a,), (b,)) = apps.into_tuples();
        cs.exchange_peer_info().await;
        let (az, bz) = (a.zome("pubfeas"), b.zome("pubfeas"));
        let s: ActionHash = cs[0].call(&az, "forge_site", ()).await;
        let mut prev = None;
        for i in 0..n {
            prev = Some(
                cs[0]
                    .call::<_, ActionHash>(
                        &az,
                        "forge_release",
                        rel(&s, prev.clone(), (i % 250) as u8),
                    )
                    .await,
            );
        }
        let t0 = Instant::now();
        await_consistency_s(900, [&a, &b])
            .await
            .expect("consistency");
        let backlog = t0.elapsed();
        let t1 = Instant::now();
        let last: ActionHash = cs[0]
            .call(&az, "forge_release", rel(&s, prev.clone(), 251))
            .await;
        let mut got = None;
        for _ in 0..240 {
            got = cs[1]
                .call::<_, Option<ReleaseView>>(&bz, "get_release", last.clone())
                .await;
            if got.is_some() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
        assert!(got.is_some());
        let seen = t1.elapsed();
        await_consistency_s(900, [&a, &b])
            .await
            .expect("consistency");
        let all = t1.elapsed();
        let invalid = cs[1]
            .get_invalid_integrated_ops(a.cell_id().dna_hash())
            .await
            .unwrap()
            .len();
        println!(
            "ORDERING_PROPAGATION {},{n},backlog_consistency_s={:.2},next_release_seen_by_b_s={:.2},next_release_integrated_s={:.2},invalid_ops_b={invalid},rss_mb={:.0}",
            if control { "control" } else { "ordering" },
            backlog.as_secs_f64(),
            seen.as_secs_f64(),
            all.as_secs_f64(),
            rss_mb()
        );
    }
}
