//! Deterministic structural checks on `DraftRevision::project_json`.
//!
//! The full allowlist (component types, attributes, URLs, styles) is enforced in
//! TypeScript on both sides of the browser/launcher boundary
//! (`ui/src/project/validate.ts`, ADR 0008) and again on every load. Integrity
//! checks the invariants that bind the JSON to the revision: size, top-level
//! shape, and that the image references equal the revision's asset list.

use crate::entries::{hex, AssetLink, MAX_ASSETS_PER_REVISION, MAX_PROJECT_JSON_BYTES};
use serde_json::Value;
use std::collections::BTreeSet;

const TOP_LEVEL: [&str; 5] = ["assets", "styles", "pages", "symbols", "dataSources"];
/// serde_json's own recursion limit (128) bounds parsing; this bounds our walk.
const MAX_WALK_DEPTH: usize = 128;

fn is_digest_hex(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

fn collect_asset_refs(v: &Value, depth: usize, out: &mut BTreeSet<String>) -> Result<(), String> {
    if depth > MAX_WALK_DEPTH {
        return Err("project JSON is nested too deeply".into());
    }
    match v {
        Value::Object(map) => {
            for (k, child) in map {
                if k == "attributes" {
                    if let Some(r) = child.as_object().and_then(|a| a.get("data-asset")) {
                        let s = r.as_str().ok_or("data-asset must be a string")?;
                        if !is_digest_hex(s) {
                            return Err("data-asset must be a lowercase SHA-256 hex digest".into());
                        }
                        out.insert(s.to_string());
                    }
                }
                collect_asset_refs(child, depth + 1, out)?;
            }
        }
        Value::Array(items) => {
            for child in items {
                collect_asset_refs(child, depth + 1, out)?;
            }
        }
        _ => {}
    }
    Ok(())
}

/// Validate the JSON and its binding to the revision's asset list.
pub fn check_project(project_json: &str, assets: &[AssetLink]) -> Result<(), String> {
    if project_json.len() > MAX_PROJECT_JSON_BYTES {
        return Err(format!(
            "OVERSIZED: project JSON exceeds {MAX_PROJECT_JSON_BYTES} bytes"
        ));
    }
    let v: Value = serde_json::from_str(project_json)
        .map_err(|_| "project_json is not valid JSON".to_string())?;
    let obj = v.as_object().ok_or("project_json must be a JSON object")?;
    if obj.keys().any(|k| !TOP_LEVEL.contains(&k.as_str())) {
        return Err("project_json has an unsupported top-level field".into());
    }
    match obj.get("pages").and_then(Value::as_array) {
        Some(p) if p.len() == 1 => {}
        _ => return Err("project_json must contain exactly one page".into()),
    }
    if assets.len() > MAX_ASSETS_PER_REVISION {
        return Err(format!(
            "a revision may reference at most {MAX_ASSETS_PER_REVISION} assets"
        ));
    }
    if assets.windows(2).any(|w| w[0].sha256 >= w[1].sha256) {
        return Err("assets must be sorted by digest without duplicates".into());
    }
    let mut refs = BTreeSet::new();
    collect_asset_refs(&v, 0, &mut refs)?;
    let listed: BTreeSet<String> = assets.iter().map(|a| hex(&a.sha256)).collect();
    if refs != listed {
        return Err(
            "image references in the project do not match the revision's asset list".into(),
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use hdi::prelude::ActionHash;

    const PAGE: &str = r#"{"assets":[],"styles":[],"pages":[{"frames":[{"component":{"type":"wrapper","components":[IMG]}}]}],"symbols":[],"dataSources":[]}"#;

    fn link(byte: u8) -> AssetLink {
        AssetLink {
            sha256: [byte; 32],
            blob: ActionHash::from_raw_36(vec![byte; 36]),
        }
    }
    fn img(byte: u8) -> String {
        format!(
            r#"{{"type":"ow-image","attributes":{{"data-asset":"{}"}}}}"#,
            hex(&[byte; 32])
        )
    }

    #[test]
    fn accepts_matching_references() {
        assert!(check_project(&PAGE.replace("IMG", ""), &[]).is_ok());
        let p = PAGE.replace("IMG", &format!("{},{}", img(1), img(1)));
        assert!(check_project(&p, &[link(1)]).is_ok());
    }

    #[test]
    fn rejects_dangling_unused_and_malformed_references() {
        assert!(
            check_project(&PAGE.replace("IMG", &img(1)), &[]).is_err(),
            "dangling"
        );
        assert!(
            check_project(&PAGE.replace("IMG", ""), &[link(1)]).is_err(),
            "unused"
        );
        assert!(check_project(
            &PAGE.replace("IMG", r#"{"attributes":{"data-asset":"https://x"}}"#),
            &[]
        )
        .is_err());
        assert!(
            check_project(&PAGE.replace("IMG", ""), &[link(2), link(1)]).is_err(),
            "unsorted"
        );
    }

    #[test]
    fn rejects_bad_shapes_and_oversize() {
        assert!(check_project("[]", &[]).is_err());
        assert!(check_project("{\"pages\":[]}", &[]).is_err());
        assert!(check_project("{\"pages\":[{}],\"script\":1}", &[]).is_err());
        assert!(check_project("not json", &[]).is_err());
        let big = format!(
            "{{\"pages\":[{{}}],\"styles\":[\"{}\"]}}",
            "x".repeat(MAX_PROJECT_JSON_BYTES)
        );
        assert!(check_project(&big, &[])
            .unwrap_err()
            .starts_with("OVERSIZED"));
    }
}
