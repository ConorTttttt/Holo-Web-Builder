//! Wire mirrors of the Milestone 4 coordinator's input/output types
//! (dnas/site_builder/zomes/coordinator/site_builder/src/{drafts,assets}.rs, tag
//! m4-portability-and-export). The M4 crates cannot be linked here: two integrity
//! zomes in one native binary export the same `__num_entry_types` symbol. Calling
//! the real M4 WASM through these mirrors makes the test a black-box test of M4.
#![allow(dead_code)]
use holochain::prelude::*;

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct PutAssetInput {
    pub mime: String,
    #[serde(with = "serde_bytes")]
    pub sha256: Vec<u8>,
    #[serde(with = "serde_bytes")]
    pub data: Vec<u8>,
}
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct AssetMeta {
    pub blob: ActionHash,
    #[serde(with = "serde_bytes")]
    pub sha256: Vec<u8>,
    pub mime: String,
    pub width: u32,
    pub height: u32,
    pub bytes: u32,
    pub deduplicated: bool,
}
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct GetAssetInput {
    pub blob: ActionHash,
}
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct AssetData {
    pub meta: AssetMeta,
    #[serde(with = "serde_bytes")]
    pub data: Vec<u8>,
}
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub struct AssetLink {
    #[serde(with = "serde_bytes")]
    pub sha256: [u8; 32],
    pub blob: ActionHash,
}
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct FirstRevisionInput {
    pub project_json: String,
    pub assets: Vec<AssetLink>,
    pub op_id: String,
}
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct CreateSiteInput {
    pub site_id: String,
    pub name: String,
    pub first: Option<FirstRevisionInput>,
}
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct SiteSummary {
    pub site: ActionHash,
    pub site_id: String,
    pub name: String,
    pub created_at: Timestamp,
    pub latest_revision: Option<ActionHash>,
    pub latest_saved_at: Option<Timestamp>,
    pub revision_count: u32,
}
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct CreateSiteOutput {
    pub summary: SiteSummary,
    pub created: bool,
}
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct SiteInput {
    pub site: ActionHash,
}
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct RevisionMeta {
    pub revision: ActionHash,
    pub site: ActionHash,
    pub parent: Option<ActionHash>,
    pub restored_from: Option<ActionHash>,
    pub name: String,
    pub saved_at: Timestamp,
    pub chain_seq: u32,
    pub project_bytes: u32,
    pub asset_count: u32,
}
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct RevisionContent {
    pub meta: RevisionMeta,
    pub project_json: String,
    pub assets: Vec<AssetLink>,
}
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct LoadRevisionInput {
    pub site: ActionHash,
    pub revision: Option<ActionHash>,
}
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct SaveRevisionInput {
    pub site: ActionHash,
    pub expected_parent: Option<ActionHash>,
    pub name: String,
    pub project_json: String,
    pub assets: Vec<AssetLink>,
    pub op_id: String,
}
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct RestoreRevisionInput {
    pub site: ActionHash,
    pub revision: ActionHash,
    pub expected_parent: Option<ActionHash>,
    pub op_id: String,
}
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum SaveStatus {
    Created,
    Unchanged,
    Replayed,
}
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct SaveOutput {
    pub status: SaveStatus,
    pub revision: RevisionMeta,
}
