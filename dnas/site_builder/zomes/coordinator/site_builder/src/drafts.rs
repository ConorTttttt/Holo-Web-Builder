//! Websites (SiteDraft) and their immutable revision history (DraftRevision).
//! Save semantics: ADR 0010 ("Save algorithm"). Every function reads only the
//! caller's own source chain; every write uses the default Strict chain-top
//! ordering, so a concurrent write makes this call fail with nothing written.

use crate::chain::{decode, fail, own_record, records_of};
use hdk::prelude::*;
use site_builder_integrity::project::check_project;
use site_builder_integrity::*;
use std::collections::{BTreeMap, HashMap, HashSet};

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct FirstRevisionInput {
    pub project_json: String,
    pub assets: Vec<AssetLink>,
    pub op_id: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct CreateSiteInput {
    /// Client-chosen UUID v4: repeating a create with the same id is a no-op.
    pub site_id: String,
    pub name: String,
    /// Optional first revision, committed atomically with the SiteDraft.
    pub first: Option<FirstRevisionInput>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct SiteSummary {
    /// Stable private identity: the SiteDraft create-action hash.
    pub site: ActionHash,
    pub site_id: String,
    /// Current name: the latest revision's, else the name at creation.
    pub name: String,
    pub created_at: Timestamp,
    pub latest_revision: Option<ActionHash>,
    pub latest_saved_at: Option<Timestamp>,
    pub revision_count: u32,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct CreateSiteOutput {
    pub summary: SiteSummary,
    /// False when a site with this `site_id` already existed (idempotent replay).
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
    /// Position on the source chain (strictly increasing).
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
    /// None: the latest revision.
    pub revision: Option<ActionHash>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct SaveRevisionInput {
    pub site: ActionHash,
    /// Optimistic concurrency: must equal the current latest revision.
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
    /// A new revision was committed.
    Created,
    /// Content equals the latest revision: nothing was written.
    Unchanged,
    /// This `op_id` had already been committed (e.g. a lost response): nothing written.
    Replayed,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct SaveOutput {
    pub status: SaveStatus,
    pub revision: RevisionMeta,
}

struct StoredRevision {
    record: Record,
    rev: DraftRevision,
}

fn meta(s: &StoredRevision) -> RevisionMeta {
    RevisionMeta {
        revision: s.record.action_address().clone(),
        site: s.rev.site.clone(),
        parent: s.rev.parent.clone(),
        restored_from: s.rev.restored_from.clone(),
        name: s.rev.name.clone(),
        saved_at: s.record.action().timestamp(),
        chain_seq: s.record.action().action_seq(),
        project_bytes: s.rev.project_json.len() as u32,
        asset_count: s.rev.assets.len() as u32,
    }
}

fn all_revisions() -> ExternResult<Vec<StoredRevision>> {
    records_of(UnitEntryTypes::DraftRevision, true)?
        .into_iter()
        .map(|record| {
            Ok(StoredRevision {
                rev: decode(&record)?,
                record,
            })
        })
        .collect()
}

fn site_revisions(site: &ActionHash) -> ExternResult<Vec<StoredRevision>> {
    Ok(all_revisions()?
        .into_iter()
        .filter(|s| &s.rev.site == site)
        .collect())
}

fn all_sites() -> ExternResult<Vec<(Record, SiteDraft)>> {
    records_of(UnitEntryTypes::SiteDraft, true)?
        .into_iter()
        .map(|r| {
            let d = decode(&r)?;
            Ok((r, d))
        })
        .collect()
}

fn summary(record: &Record, draft: &SiteDraft, revisions: &[&StoredRevision]) -> SiteSummary {
    let latest = revisions
        .iter()
        .max_by_key(|s| s.record.action().action_seq());
    SiteSummary {
        site: record.action_address().clone(),
        site_id: draft.site_id.clone(),
        name: latest.map_or_else(|| draft.name.clone(), |l| l.rev.name.clone()),
        created_at: record.action().timestamp(),
        latest_revision: latest.map(|l| l.record.action_address().clone()),
        latest_saved_at: latest.map(|l| l.record.action().timestamp()),
        revision_count: revisions.len() as u32,
    }
}

fn require_site(site: &ActionHash) -> ExternResult<(Record, SiteDraft)> {
    match own_record(UnitEntryTypes::SiteDraft, site)? {
        Some(r) => Ok((r.clone(), decode(&r)?)),
        None => fail(
            "NOT_FOUND",
            "website not found on this agent's source chain",
        ),
    }
}

fn check_inputs(
    name: &str,
    project_json: &str,
    assets: &[AssetLink],
    op_id: &str,
) -> ExternResult<()> {
    if let Err(e) = check_name(name).and_then(|_| check_op_id(op_id)) {
        return fail("INVALID", e);
    }
    if let Err(e) = check_project(project_json, assets) {
        return if e.starts_with("OVERSIZED") {
            Err(wasm_error!(WasmErrorInner::Guest(e)))
        } else {
            fail("INVALID", e)
        };
    }
    Ok(())
}

/// Every link must name an AssetBlob on the caller's chain with that digest.
fn check_assets(assets: &[AssetLink]) -> ExternResult<()> {
    if assets.is_empty() {
        return Ok(());
    }
    let wanted: HashSet<&ActionHash> = assets.iter().map(|a| &a.blob).collect();
    let entry_hashes: HashSet<EntryHash> = records_of(UnitEntryTypes::AssetBlob, false)?
        .iter()
        .filter(|r| wanted.contains(r.action_address()))
        .filter_map(|r| r.action().entry_hash().cloned())
        .collect();
    let mut digests: HashMap<ActionHash, [u8; 32]> = HashMap::new();
    if !entry_hashes.is_empty() {
        let filter = ChainQueryFilter::new()
            .entry_type(EntryType::try_from(UnitEntryTypes::AssetBlob)?)
            .entry_hashes(entry_hashes)
            .include_entries(true);
        for r in query(filter)? {
            let blob: AssetBlob = decode(&r)?;
            digests.insert(r.action_address().clone(), blob.sha256);
        }
    }
    for link in assets {
        if digests.get(&link.blob) != Some(&link.sha256) {
            return fail(
                "INVALID",
                "an image reference does not match an image in this agent's repository",
            );
        }
    }
    Ok(())
}

fn same_content(r: &DraftRevision, name: &str, project_json: &str, assets: &[AssetLink]) -> bool {
    r.name == name && r.project_json == project_json && r.assets == assets
}

struct NewRevision<'a> {
    site: &'a ActionHash,
    expected_parent: &'a Option<ActionHash>,
    name: &'a str,
    project_json: &'a str,
    assets: &'a [AssetLink],
    restored_from: Option<ActionHash>,
    op_id: &'a str,
}

/// The save algorithm (ADR 0010): replay → stale → unchanged → assets → commit.
fn commit_revision(n: NewRevision, existing: Vec<StoredRevision>) -> ExternResult<SaveOutput> {
    let all = all_revisions()?;
    if let Some(prev) = all.iter().find(|s| s.rev.op_id == n.op_id) {
        if &prev.rev.site == n.site
            && same_content(&prev.rev, n.name, n.project_json, n.assets)
            && prev.rev.restored_from == n.restored_from
        {
            return Ok(SaveOutput {
                status: SaveStatus::Replayed,
                revision: meta(prev),
            });
        }
        return fail("INVALID", "op_id was already used for different content");
    }
    let latest = existing
        .iter()
        .max_by_key(|s| s.record.action().action_seq());
    let latest_hash = latest.map(|l| l.record.action_address().clone());
    if &latest_hash != n.expected_parent {
        return fail("STALE", "expected parent is not the latest revision");
    }
    if let Some(l) = latest {
        if same_content(&l.rev, n.name, n.project_json, n.assets) {
            return Ok(SaveOutput {
                status: SaveStatus::Unchanged,
                revision: meta(l),
            });
        }
    }
    check_assets(n.assets)?;
    let rev = DraftRevision {
        schema_version: SCHEMA_VERSION,
        site: n.site.clone(),
        parent: latest_hash,
        name: n.name.to_string(),
        project_json: n.project_json.to_string(),
        assets: n.assets.to_vec(),
        restored_from: n.restored_from,
        op_id: n.op_id.to_string(),
    };
    let hash = create_entry(EntryTypes::DraftRevision(rev.clone()))?;
    let record = get_scratch_record(&hash, UnitEntryTypes::DraftRevision)?;
    Ok(SaveOutput {
        status: SaveStatus::Created,
        revision: meta(&StoredRevision { record, rev }),
    })
}

/// The record just written in this call (visible to `query` via the scratch space).
fn get_scratch_record(hash: &ActionHash, t: UnitEntryTypes) -> ExternResult<Record> {
    match records_of(t, false)?
        .into_iter()
        .find(|r| r.action_address() == hash)
    {
        Some(r) => Ok(r),
        None => fail("INTERNAL", "committed record not visible"),
    }
}

#[hdk_extern]
pub fn create_site(input: CreateSiteInput) -> ExternResult<CreateSiteOutput> {
    if let Err(e) = check_site_id(&input.site_id).and_then(|_| check_name(&input.name)) {
        return fail("INVALID", e);
    }
    if let Some(first) = &input.first {
        check_inputs(
            &input.name,
            &first.project_json,
            &first.assets,
            &first.op_id,
        )?;
    }
    let sites = all_sites()?;
    if let Some((record, draft)) = sites.iter().find(|(_, d)| d.site_id == input.site_id) {
        let revs = site_revisions(record.action_address())?;
        return Ok(CreateSiteOutput {
            summary: summary(record, draft, &revs.iter().collect::<Vec<_>>()),
            created: false,
        });
    }
    let draft = SiteDraft {
        schema_version: SCHEMA_VERSION,
        site_id: input.site_id.clone(),
        name: input.name.clone(),
    };
    let site = create_entry(EntryTypes::SiteDraft(draft.clone()))?;
    let site_record = get_scratch_record(&site, UnitEntryTypes::SiteDraft)?;
    let mut revs = Vec::new();
    if let Some(first) = input.first {
        let out = commit_revision(
            NewRevision {
                site: &site,
                expected_parent: &None,
                name: &input.name,
                project_json: &first.project_json,
                assets: &first.assets,
                restored_from: None,
                op_id: &first.op_id,
            },
            Vec::new(),
        )?;
        revs = site_revisions(&site)?;
        debug_assert_eq!(out.status, SaveStatus::Created);
    }
    Ok(CreateSiteOutput {
        summary: summary(&site_record, &draft, &revs.iter().collect::<Vec<_>>()),
        created: true,
    })
}

#[hdk_extern]
pub fn list_sites() -> ExternResult<Vec<SiteSummary>> {
    let sites = all_sites()?;
    let revisions = all_revisions()?;
    let mut by_site: BTreeMap<ActionHash, Vec<&StoredRevision>> = BTreeMap::new();
    for r in &revisions {
        by_site.entry(r.rev.site.clone()).or_default().push(r);
    }
    let mut out: Vec<SiteSummary> = sites
        .iter()
        .map(|(record, draft)| {
            summary(
                record,
                draft,
                by_site
                    .get(record.action_address())
                    .map_or(&[][..], |v| &v[..]),
            )
        })
        .collect();
    // Most recently saved (or created) first.
    out.sort_by_key(|s| std::cmp::Reverse(s.latest_saved_at.unwrap_or(s.created_at)));
    Ok(out)
}

#[hdk_extern]
pub fn get_site(input: SiteInput) -> ExternResult<SiteSummary> {
    let (record, draft) = require_site(&input.site)?;
    let revs = site_revisions(&input.site)?;
    Ok(summary(&record, &draft, &revs.iter().collect::<Vec<_>>()))
}

#[hdk_extern]
pub fn list_revisions(input: SiteInput) -> ExternResult<Vec<RevisionMeta>> {
    require_site(&input.site)?;
    let mut metas: Vec<RevisionMeta> = site_revisions(&input.site)?.iter().map(meta).collect();
    metas.sort_by_key(|m| std::cmp::Reverse(m.chain_seq));
    Ok(metas)
}

#[hdk_extern]
pub fn load_revision(input: LoadRevisionInput) -> ExternResult<RevisionContent> {
    require_site(&input.site)?;
    let found = match &input.revision {
        Some(h) => own_record(UnitEntryTypes::DraftRevision, h)?
            .map(|record| {
                Ok::<_, WasmError>(StoredRevision {
                    rev: decode(&record)?,
                    record,
                })
            })
            .transpose()?
            .filter(|s| s.rev.site == input.site),
        None => site_revisions(&input.site)?
            .into_iter()
            .max_by_key(|s| s.record.action().action_seq()),
    };
    match found {
        Some(s) => Ok(RevisionContent {
            meta: meta(&s),
            project_json: s.rev.project_json,
            assets: s.rev.assets,
        }),
        None => fail("NOT_FOUND", "revision not found for this website"),
    }
}

#[hdk_extern]
pub fn save_revision(input: SaveRevisionInput) -> ExternResult<SaveOutput> {
    check_inputs(
        &input.name,
        &input.project_json,
        &input.assets,
        &input.op_id,
    )?;
    require_site(&input.site)?;
    let existing = site_revisions(&input.site)?;
    commit_revision(
        NewRevision {
            site: &input.site,
            expected_parent: &input.expected_parent,
            name: &input.name,
            project_json: &input.project_json,
            assets: &input.assets,
            restored_from: None,
            op_id: &input.op_id,
        },
        existing,
    )
}

#[hdk_extern]
pub fn restore_revision(input: RestoreRevisionInput) -> ExternResult<SaveOutput> {
    if let Err(e) = check_op_id(&input.op_id) {
        return fail("INVALID", e);
    }
    require_site(&input.site)?;
    let existing = site_revisions(&input.site)?;
    let Some(target) = existing
        .iter()
        .find(|s| s.record.action_address() == &input.revision)
    else {
        return fail("NOT_FOUND", "revision not found for this website");
    };
    let (name, json, assets) = (
        target.rev.name.clone(),
        target.rev.project_json.clone(),
        target.rev.assets.clone(),
    );
    commit_revision(
        NewRevision {
            site: &input.site,
            expected_parent: &input.expected_parent,
            name: &name,
            project_json: &json,
            assets: &assets,
            restored_from: Some(input.revision.clone()),
            op_id: &input.op_id,
        },
        existing,
    )
}
