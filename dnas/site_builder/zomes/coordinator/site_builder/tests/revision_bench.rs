//! Milestone 4 revision-history benchmark (M4B). Ignored by default; run with
//!   npm run bench:revisions -- <label>
//! (see scripts/m4-revision-bench.sh: builds the instrumented coordinator first).
//!
//! One real conductor, real WASM, one agent, THREE websites on the same source
//! chain with several images each. Revisions are added in the pattern an editing
//! person produces: mostly to the website being edited (A), regularly to B, rarely
//! to C. At each checkpoint (total revisions on the chain) it measures:
//! - latency (p50/p95/max) through the SHIPPED coordinator `site_builder`;
//! - what each operation reads, through the benchmark-only instrumented copy of
//!   the same coordinator (`site_builder_io`, cargo feature `io-stats`) attached
//!   to the same cell, so both see the same chain;
//! - process memory (VmRSS, and VmHWM reset before the measured operations);
//! - the conductor database size on disk and the logical payload committed.
//! Output: JSON to $BENCH_OUT (default .dev/logs/m4/bench-<label>.json).
#![cfg(feature = "io-stats")]

use holochain::prelude::*;
use holochain::sweettest::*;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use site_builder::assets::{AssetData, AssetMeta, GetAssetInput, PutAssetInput};
use site_builder::drafts::*;
use site_builder::io::{IoStats, Measure, Measured};
use site_builder_integrity::AssetLink;
use std::path::{Path, PathBuf};
use std::time::Instant;

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../..")
}

async fn dna() -> DnaFile {
    let mut dna =
        SweetDnaFile::from_bundle(&repo_root().join("dnas/site_builder/workdir/site_builder.dna"))
            .await
            .expect("run npm run build:happ");
    let path = repo_root().join("target/io-stats/wasm32-unknown-unknown/release/site_builder.wasm");
    let wasm = DnaWasm::from(
        std::fs::read(&path).expect("instrumented WASM missing: run scripts/m4-revision-bench.sh"),
    );
    let hash = DnaWasmHashed::from_content(wasm.clone()).await.into_hash();
    let def = CoordinatorZomeDef::from(ZomeDef::Wasm(WasmZomeDef::new(
        hash,
        Some(vec!["site_builder_integrity".into()]),
    )));
    dna.update_coordinators(vec![("site_builder_io".into(), def)], vec![wasm])
        .await
        .unwrap();
    dna
}

// ---- synthetic content --------------------------------------------------------

fn crc32(data: &[u8]) -> u32 {
    let mut c = 0xffff_ffffu32;
    for &b in data {
        c ^= b as u32;
        for _ in 0..8 {
            c = if c & 1 != 0 {
                0xedb8_8320 ^ (c >> 1)
            } else {
                c >> 1
            };
        }
    }
    !c
}

/// A valid, incompressible RGB PNG (zlib "stored" blocks, deterministic noise).
fn noise_png(side: u32, seed: u64) -> Vec<u8> {
    let row = side as usize * 3 + 1;
    let mut raw = vec![0u8; row * side as usize];
    let mut x = seed.wrapping_mul(0x9e37_79b9_7f4a_7c15) | 1;
    for (i, b) in raw.iter_mut().enumerate() {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        *b = if i % row == 0 { 0 } else { x as u8 };
    }
    let mut z = vec![0x78, 0x01];
    for (i, chunk) in raw.chunks(65_535).enumerate() {
        let last = (i + 1) * 65_535 >= raw.len();
        z.push(last as u8);
        let n = chunk.len() as u16;
        z.extend_from_slice(&n.to_le_bytes());
        z.extend_from_slice(&(!n).to_le_bytes());
        z.extend_from_slice(chunk);
    }
    let (mut a, mut b) = (1u32, 0u32);
    for &v in &raw {
        a = (a + v as u32) % 65_521;
        b = (b + a) % 65_521;
    }
    z.extend_from_slice(&((b << 16) | a).to_be_bytes());
    let chunk = |t: &[u8], d: &[u8]| -> Vec<u8> {
        let mut out = (d.len() as u32).to_be_bytes().to_vec();
        let mut td = t.to_vec();
        td.extend_from_slice(d);
        out.extend_from_slice(&td);
        out.extend_from_slice(&crc32(&td).to_be_bytes());
        out
    };
    let mut ihdr = side.to_be_bytes().to_vec();
    ihdr.extend_from_slice(&side.to_be_bytes());
    ihdr.extend_from_slice(&[8, 2, 0, 0, 0]);
    let mut png = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
    png.extend(chunk(b"IHDR", &ihdr));
    png.extend(chunk(b"IDAT", &z));
    png.extend(chunk(b"IEND", &[]));
    png
}

/// A valid openweb-project/1 document of about `target` bytes referencing `images`.
fn project(target: usize, label: &str, images: &[String]) -> String {
    let para = "Fresh bread every morning, made with local flour and patience. ".repeat(6);
    let mut sections: Vec<Value> = Vec::new();
    let mut i = 0;
    loop {
        sections.push(json!({"type": "ow-section", "attributes": {"data-ow": "section", "id": format!("s{i}")}, "components": [
            {"type": "ow-heading", "tagName": "h2", "attributes": {"data-ow": "heading"}, "components": [{"type": "textnode", "content": format!("{label} section {i}")}]},
            {"type": "ow-paragraph", "attributes": {"data-ow": "paragraph"}, "components": [{"type": "textnode", "content": para}]}
        ]}));
        i += 1;
        let mut comps = sections.clone();
        for sha in images {
            comps.push(json!({"type": "ow-image", "attributes": {"data-ow": "image", "role": "img", "aria-label": "Photo", "data-asset": sha}}));
        }
        let doc = json!({"assets": [], "styles": [], "pages": [{"frames": [{"component": {"type": "wrapper", "components": comps}}], "type": "main"}], "symbols": [], "dataSources": []});
        let s = serde_json::to_string(&doc).unwrap();
        if s.len() >= target {
            return s;
        }
    }
}

fn op(n: u64) -> String {
    format!("{n:022}")
}

// ---- measurement helpers --------------------------------------------------------

fn status_kb(key: &str) -> u64 {
    std::fs::read_to_string("/proc/self/status")
        .unwrap_or_default()
        .lines()
        .find(|l| l.starts_with(key))
        .and_then(|l| l.split_whitespace().nth(1))
        .and_then(|v| v.parse().ok())
        .unwrap_or(0)
}
fn reset_peak() {
    let _ = std::fs::write("/proc/self/clear_refs", "5");
}
fn dir_bytes(p: &Path) -> u64 {
    std::fs::read_dir(p)
        .map(|rd| {
            rd.flatten()
                .map(|e| {
                    let m = e.metadata().unwrap();
                    if m.is_dir() {
                        dir_bytes(&e.path())
                    } else {
                        m.len()
                    }
                })
                .sum()
        })
        .unwrap_or(0)
}
fn stats(mut xs: Vec<f64>) -> Value {
    xs.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let q = |f: f64| xs[((f * xs.len() as f64) as usize).min(xs.len() - 1)];
    let r = |v: f64| (v * 10.0).round() / 10.0;
    json!({"n": xs.len(), "p50": r(q(0.5)), "p95": r(q(0.95)), "max": r(*xs.last().unwrap())})
}
fn io(s: &IoStats) -> Value {
    serde_json::to_value(s).unwrap()
}

struct Site {
    hash: ActionHash,
    latest: Option<ActionHash>,
    images: Vec<String>,
    links: Vec<AssetLink>,
    bytes: usize,
}

struct Bench {
    conductor: SweetConductor,
    cell: SweetCell,
    n_ops: u64,
    payload: u64,
}

impl Bench {
    fn app(&self) -> SweetZome {
        self.cell.zome("site_builder")
    }
    fn io_zome(&self) -> SweetZome {
        self.cell.zome("site_builder_io")
    }
    async fn call<
        I: serde::Serialize + std::fmt::Debug,
        O: serde::de::DeserializeOwned + std::fmt::Debug,
    >(
        &self,
        f: &str,
        i: I,
    ) -> (O, f64) {
        let t = Instant::now();
        let o = self.conductor.call(&self.app(), f, i).await;
        (o, t.elapsed().as_secs_f64() * 1000.0)
    }
    async fn measure(&self, m: Measure) -> IoStats {
        let r: Measured = self.conductor.call(&self.io_zome(), "io_measure", m).await;
        assert!(r.error.is_none(), "measured op failed: {:?}", r.error);
        r.stats
    }
    async fn save(&mut self, s: &mut Site, label: &str) -> f64 {
        self.n_ops += 1;
        let json = project(s.bytes, label, &s.images);
        self.payload += json.len() as u64;
        let (o, ms): (SaveOutput, f64) = self
            .call(
                "save_revision",
                SaveRevisionInput {
                    site: s.hash.clone(),
                    expected_parent: s.latest.clone(),
                    name: "Bench".into(),
                    project_json: json,
                    assets: s.links.clone(),
                    op_id: op(self.n_ops),
                },
            )
            .await;
        assert_eq!(o.status, SaveStatus::Created);
        s.latest = Some(o.revision.revision);
        ms
    }
    fn save_input(&mut self, s: &Site, label: &str) -> SaveRevisionInput {
        self.n_ops += 1;
        SaveRevisionInput {
            site: s.hash.clone(),
            expected_parent: s.latest.clone(),
            name: "Bench".into(),
            project_json: project(s.bytes, label, &s.images),
            assets: s.links.clone(),
            op_id: op(self.n_ops),
        }
    }
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "benchmark: run via scripts/m4-revision-bench.sh"]
async fn revision_history_benchmark() {
    let label = std::env::var("BENCH_LABEL").unwrap_or_else(|_| "run".into());
    let checkpoints: Vec<u32> = std::env::var("BENCH_CHECKPOINTS")
        .unwrap_or_else(|_| "1,10,40,100,500,1000".into())
        .split(',')
        .map(|x| x.parse().unwrap())
        .collect();
    let out_path = std::env::var("BENCH_OUT")
        .map(PathBuf::from)
        .unwrap_or_else(|_| repo_root().join(format!(".dev/logs/m4/bench-{label}.json")));

    let mut conductor = SweetConductor::standard().await;
    let app = conductor.setup_app("bench", &[dna().await]).await.unwrap();
    let cell = app.cells()[0].clone();
    let mut b = Bench {
        conductor,
        cell,
        n_ops: 0,
        payload: 0,
    };
    let db0 = dir_bytes(b.conductor.db_path());

    // Three websites; images: A 4 x ~150 KB, B 2 x ~150 KB, C 1 x ~150 KB.
    let mut sites: Vec<Site> = Vec::new();
    let mut seed = 1u64;
    for (i, (n_img, bytes)) in [(4usize, 40_000usize), (2, 15_000), (1, 5_000)]
        .into_iter()
        .enumerate()
    {
        let mut images = Vec::new();
        let mut links = Vec::new();
        for _ in 0..n_img {
            let data = noise_png(223, seed);
            seed += 1;
            b.payload += data.len() as u64;
            let sha: [u8; 32] = Sha256::digest(&data).into();
            let (m, _): (AssetMeta, f64) = b
                .call(
                    "put_asset",
                    PutAssetInput {
                        mime: "image/png".into(),
                        sha256: sha.to_vec(),
                        data,
                    },
                )
                .await;
            images.push(sha.iter().map(|x| format!("{x:02x}")).collect::<String>());
            links.push(AssetLink {
                sha256: sha,
                blob: m.blob,
            });
        }
        let mut order: Vec<usize> = (0..links.len()).collect();
        order.sort_by_key(|&j| links[j].sha256);
        let links = order.iter().map(|&j| links[j].clone()).collect();
        let site_id = format!("00000000-0000-4000-8000-00000000000{i}");
        let (out, _): (CreateSiteOutput, f64) = b
            .call(
                "create_site",
                CreateSiteInput {
                    site_id,
                    name: format!("Site {i}"),
                    first: None,
                },
            )
            .await;
        sites.push(Site {
            hash: out.summary.site,
            latest: None,
            images,
            links,
            bytes,
        });
    }

    let mut results: Vec<Value> = Vec::new();
    let mut total: u32 = 0;
    let mut a_saves: Vec<f64> = Vec::new();
    let started = Instant::now();
    for &cp in &checkpoints {
        while total < cp {
            total += 1;
            // Pattern: C on the first save and every 100th; B every 10th; otherwise A.
            if total == 1 || total % 100 == 0 {
                b.save(&mut sites[2], &format!("c{total}")).await;
            } else if total % 10 == 0 {
                b.save(&mut sites[1], &format!("b{total}")).await;
            } else {
                let ms = b.save(&mut sites[0], &format!("a{total}")).await;
                a_saves.push(ms);
            }
        }
        if sites[0].latest.is_none() {
            let ms = b.save(&mut sites[0], "a-first").await;
            a_saves.push(ms);
            total += 1;
        }
        if sites[1].latest.is_none() {
            b.save(&mut sites[1], "b-first").await;
            total += 1;
        }
        let revisions_on_chain = total;
        eprintln!(
            "[{label}] checkpoint {revisions_on_chain} revisions ({:.0} s)",
            started.elapsed().as_secs_f64()
        );

        // ---- latency (shipped coordinator) ----
        reset_peak();
        let rss_before = status_kb("VmRSS:");
        let mut t = serde_json::Map::new();
        let recent: Vec<f64> = a_saves.iter().rev().take(20).cloned().collect();
        t.insert("save_recent_A".into(), stats(recent));
        // 5 measured saves each of the most- and least-recently edited websites.
        let mut sv_a = Vec::new();
        let mut sv_c = Vec::new();
        for k in 0..5 {
            sv_a.push(b.save(&mut sites[0], &format!("ma{total}-{k}")).await);
            sv_c.push(b.save(&mut sites[2], &format!("mc{total}-{k}")).await);
            total += 2;
        }
        t.insert("save_A".into(), stats(sv_a));
        t.insert("save_C_least_recent".into(), stats(sv_c));
        let reps = 10;
        let mut v = Vec::new();
        for _ in 0..reps {
            v.push(b.call::<_, Vec<SiteSummary>>("list_sites", ()).await.1);
        }
        t.insert("list_sites".into(), stats(v));
        for (name, s) in [("A", 0usize), ("C", 2usize)] {
            let mut v = Vec::new();
            let s = &sites[s];
            for _ in 0..reps {
                v.push(
                    b.call::<_, RevisionContent>(
                        "load_revision",
                        LoadRevisionInput {
                            site: s.hash.clone(),
                            revision: None,
                        },
                    )
                    .await
                    .1,
                );
            }
            t.insert(format!("load_latest_{name}"), stats(v));
            let mut v = Vec::new();
            for _ in 0..5 {
                v.push(
                    b.call::<_, Vec<RevisionMeta>>(
                        "list_revisions",
                        SiteInput {
                            site: s.hash.clone(),
                        },
                    )
                    .await
                    .1,
                );
            }
            t.insert(format!("list_revisions_{name}"), stats(v));
        }
        let mut v = Vec::new();
        for _ in 0..reps {
            v.push(
                b.call::<_, AssetData>(
                    "get_asset",
                    GetAssetInput {
                        blob: sites[0].links[0].blob.clone(),
                    },
                )
                .await
                .1,
            );
        }
        t.insert("get_asset".into(), stats(v));
        // Opening website A: latest revision + every image it uses.
        let mut v = Vec::new();
        for _ in 0..5 {
            let t0 = Instant::now();
            let _: RevisionContent = b
                .conductor
                .call(
                    &b.app(),
                    "load_revision",
                    LoadRevisionInput {
                        site: sites[0].hash.clone(),
                        revision: None,
                    },
                )
                .await;
            for l in &sites[0].links {
                let _: AssetData = b
                    .conductor
                    .call(
                        &b.app(),
                        "get_asset",
                        GetAssetInput {
                            blob: l.blob.clone(),
                        },
                    )
                    .await;
            }
            v.push(t0.elapsed().as_secs_f64() * 1000.0);
        }
        t.insert("open_A_with_images".into(), stats(v));
        let mut v = Vec::new();
        for k in 0..5 {
            let data = noise_png(223, 1 + (k % 4));
            let sha: [u8; 32] = Sha256::digest(&data).into();
            let (m, ms): (AssetMeta, f64) = b
                .call(
                    "put_asset",
                    PutAssetInput {
                        mime: "image/png".into(),
                        sha256: sha.to_vec(),
                        data,
                    },
                )
                .await;
            assert!(m.deduplicated);
            v.push(ms);
        }
        t.insert("put_asset_duplicate".into(), stats(v));
        let rss_peak = status_kb("VmHWM:");

        // ---- what each operation reads (instrumented copy, same chain) ----
        let mut io_ = serde_json::Map::new();
        io_.insert(
            "list_sites".into(),
            io(&b.measure(Measure::ListSites).await),
        );
        io_.insert(
            "load_latest_A".into(),
            io(&b
                .measure(Measure::LoadRevision(LoadRevisionInput {
                    site: sites[0].hash.clone(),
                    revision: None,
                }))
                .await),
        );
        io_.insert(
            "load_latest_C".into(),
            io(&b
                .measure(Measure::LoadRevision(LoadRevisionInput {
                    site: sites[2].hash.clone(),
                    revision: None,
                }))
                .await),
        );
        io_.insert(
            "list_revisions_A".into(),
            io(&b
                .measure(Measure::ListRevisions(SiteInput {
                    site: sites[0].hash.clone(),
                }))
                .await),
        );
        io_.insert(
            "list_revisions_C".into(),
            io(&b
                .measure(Measure::ListRevisions(SiteInput {
                    site: sites[2].hash.clone(),
                }))
                .await),
        );
        io_.insert(
            "get_asset".into(),
            io(&b
                .measure(Measure::GetAsset(GetAssetInput {
                    blob: sites[0].links[0].blob.clone(),
                }))
                .await),
        );
        for (name, which) in [("save_A", 0), ("save_C_least_recent", 2)] {
            let s: &mut Site = &mut sites[which];
            let input = b.save_input(s, &format!("io{total}"));
            let r: Measured = b
                .conductor
                .call(&b.io_zome(), "io_measure", Measure::Save(input))
                .await;
            assert!(r.error.is_none(), "{:?}", r.error);
            io_.insert(name.into(), io(&r.stats));
            // Learn the new latest revision.
            let summary: SiteSummary = b
                .conductor
                .call(
                    &b.app(),
                    "get_site",
                    SiteInput {
                        site: s.hash.clone(),
                    },
                )
                .await;
            s.latest = summary.latest_revision;
            total += 1;
        }
        let data = noise_png(223, 1);
        let sha: [u8; 32] = Sha256::digest(&data).into();
        io_.insert(
            "put_asset_duplicate".into(),
            io(&b
                .measure(Measure::PutAsset(PutAssetInput {
                    mime: "image/png".into(),
                    sha256: sha.to_vec(),
                    data,
                }))
                .await),
        );

        if std::env::var("BENCH_EXPECT_TARGETED").as_deref() == Ok("1") {
            for (op, st) in &io_ {
                assert_eq!(
                    st["queries_with_entries"], 0,
                    "{op}: a query loaded entries"
                );
                assert_eq!(
                    st["host_entries_loaded"], 0,
                    "{op}: the host loaded whole-chain entries"
                );
            }
        }
        results.push(json!({
            "revisions_on_chain_at_start": revisions_on_chain,
            "revisions_on_chain_after": total,
            "latency_ms": t,
            "io": io_,
            "memory_kb": {"rss_before": rss_before, "peak_during_measured_ops": rss_peak, "rss_after": status_kb("VmRSS:")},
            "storage": {"db_bytes": dir_bytes(b.conductor.db_path()) - db0, "payload_bytes": b.payload},
            "elapsed_s": started.elapsed().as_secs_f64().round(),
        }));
        std::fs::create_dir_all(out_path.parent().unwrap()).unwrap();
        std::fs::write(
            &out_path,
            serde_json::to_string_pretty(&json!({"label": label, "checkpoints": results})).unwrap(),
        )
        .unwrap();
    }

    // Restart: everything still there.
    b.conductor.shutdown().await;
    b.conductor.startup().await;
    let t0 = Instant::now();
    let sitesl: Vec<SiteSummary> = b.conductor.call(&b.app(), "list_sites", ()).await;
    eprintln!(
        "[{label}] after restart: {} sites listed in {:.0} ms; total {} revisions",
        sitesl.len(),
        t0.elapsed().as_secs_f64() * 1000.0,
        sitesl.iter().map(|s| s.revision_count).sum::<u32>()
    );
    assert_eq!(sitesl.iter().map(|s| s.revision_count).sum::<u32>(), total);
}
