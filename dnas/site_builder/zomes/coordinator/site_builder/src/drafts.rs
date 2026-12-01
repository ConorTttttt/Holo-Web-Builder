//! Websites (SiteDraft) and their immutable revision history (DraftRevision).
//! Save semantics: ADR 0010 ("Save algorithm"); lookup strategy: ADR 0013.
//! Every function reads only the
//! caller's own source chain; every write uses the default Strict chain-top
//! ordering, so a concurrent write makes this call fail with nothing written.

use crate::chain::{fail, Own};
use hdk::prelude::*;
use site_builder_integrity::project::check_project;
use site_builder_integrity::*;
use std::collections::BTreeMap;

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
    /// The action (metadata only; content is in `rev`).
    record: Record,
    rev: DraftRevision,
    /// Size of the project JSON (kept when `rev.project_json` is dropped by `stored_light`).
    project_bytes: u32,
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
        project_bytes: s.project_bytes,
        asset_count: s.rev.assets.len() as u32,
    }
}

fn stored(own: &Own, a: &Record) -> ExternResult<StoredRevision> {
    let rev: DraftRevision = own.fetch(a)?;
    Ok(StoredRevision {
        record: a.clone(),
        project_bytes: rev.project_json.len() as u32,
        rev,
    })
}

/// As `stored`, but the project JSON is dropped right after it is measured:
/// listings need only metadata, and keeping every revision's JSON in memory
/// made long histories disproportionately slow (ADR 0013).
fn stored_light(own: &Own, a: &Record) -> ExternResult<StoredRevision> {
    let mut s = stored(own, a)?;
    s.rev.project_json = String::new();
    Ok(s)
}

/// Every revision of `site`, oldest first. Exact: each revision committed after
/// the website was created is read and its `site` field checked (action
/// metadata cannot tell which website a revision belongs to). Revisions of a
/// website can only follow its creation (integrity: earlier-on-chain parent).
fn site_revisions(own: &Own, site_action: &Record) -> ExternResult<Vec<StoredRevision>> {
    let since = site_action.action().action_seq();
    let site = site_action.action_address();
    let mut out = Vec::new();
    for a in own.of_type(UnitEntryTypes::DraftRevision)? {
        if a.action().action_seq() > since {
            let s = stored_light(own, a)?;
            if &s.rev.site == site {
                out.push(s);
            }
        }
    }
    Ok(out)
}

/// The latest revision of `site`: newest first, stop at the first match.
/// Usually the newest revision on the chain, so one read.
fn latest_of(own: &Own, site_action: &Record) -> ExternResult<Option<StoredRevision>> {
    let since = site_action.action().action_seq();
    for a in own
        .of_type(UnitEntryTypes::DraftRevision)?
        .into_iter()
        .rev()
    {
        if a.action().action_seq() <= since {
            break;
        }
        let s = stored(own, a)?;
        if &s.rev.site == site_action.action_address() {
            return Ok(Some(s));
        }
    }
    Ok(None)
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

fn require_site(own: &Own, site: &ActionHash) -> ExternResult<(Record, SiteDraft)> {
    match own.get(UnitEntryTypes::SiteDraft, site)? {
        Some(found) => Ok(found),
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
/// Links identical to ones in `verified` (the parent revision's, checked when
/// it was committed; entries are immutable) are not read again.
fn check_assets(own: &Own, assets: &[AssetLink], verified: &[AssetLink]) -> ExternResult<()> {
    for link in assets {
        if verified.contains(link) {
            continue;
        }
        let ok = match own.get::<AssetBlob>(UnitEntryTypes::AssetBlob, &link.blob)? {
            Some((_, blob)) => blob.sha256 == link.sha256,
            None => false,
        };
        if !ok {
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
///
/// Evaluated over a WINDOW (ADR 0013): the expected parent plus every revision
/// committed after it (or, with no expected parent, after the website's
/// creation). That window decides all three questions exactly:
/// - a genuine replay re-sends the same expected parent, so the revision it may
///   have committed lies after that parent: it is in the window;
/// - the request is stale exactly when a revision of this website exists after
///   the expected parent (or the expected parent is not one of its revisions);
/// - otherwise the expected parent IS the latest revision.
///
/// Strict chain-top ordering still makes check-then-commit atomic.
fn commit_revision(own: &Own, site_action: &Record, n: NewRevision) -> ExternResult<SaveOutput> {
    let revs = own.of_type(UnitEntryTypes::DraftRevision)?;
    let (anchor_seq, parent) = match n.expected_parent {
        Some(p) => match revs.iter().find(|a| a.action_address() == p) {
            Some(a) => (a.action().action_seq(), Some(stored(own, a)?)),
            // Not one of our revisions: it can never be the latest, and no
            // revision with this request's op can follow it.
            None => return fail("STALE", "expected parent is not the latest revision"),
        },
        None => (site_action.action().action_seq(), None),
    };
    let mut window = Vec::new();
    for a in revs.iter().rev() {
        if a.action().action_seq() <= anchor_seq {
            break;
        }
        window.push(stored(own, a)?);
    }

    // 1. Replay (before staleness, ADR 0011).
    if let Some(prev) = window
        .iter()
        .chain(parent.iter())
        .find(|s| s.rev.op_id == n.op_id)
    {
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
    // 2. Stale.
    let newer_of_site = window.iter().any(|s| &s.rev.site == n.site);
    let parent_of_other_site = parent.as_ref().is_some_and(|p| &p.rev.site != n.site);
    if newer_of_site || parent_of_other_site {
        return fail("STALE", "expected parent is not the latest revision");
    }
    let latest = parent;
    // 3. Unchanged.
    if let Some(l) = &latest {
        if same_content(&l.rev, n.name, n.project_json, n.assets) {
            return Ok(SaveOutput {
                status: SaveStatus::Unchanged,
                revision: meta(l),
            });
        }
    }
    // 4. Asset bindings (new ones only).
    check_assets(
        own,
        n.assets,
        latest.as_ref().map_or(&[][..], |l| &l.rev.assets[..]),
    )?;
    // 5. Commit.
    let rev = DraftRevision {
        schema_version: SCHEMA_VERSION,
        site: n.site.clone(),
        parent: latest.map(|l| l.record.action_address().clone()),
        name: n.name.to_string(),
        project_json: n.project_json.to_string(),
        assets: n.assets.to_vec(),
        restored_from: n.restored_from,
        op_id: n.op_id.to_string(),
    };
    let hash = create_entry(EntryTypes::DraftRevision(rev.clone()))?;
    let record = scratch_action(&hash, UnitEntryTypes::DraftRevision)?;
    Ok(SaveOutput {
        status: SaveStatus::Created,
        revision: meta(&StoredRevision {
            record,
            project_bytes: rev.project_json.len() as u32,
            rev,
        }),
    })
}

/// The action just written in this call (visible to `query` via the scratch space).
fn scratch_action(hash: &ActionHash, t: UnitEntryTypes) -> ExternResult<Record> {
    match Own::load()?.find(t, hash)? {
        Some(r) => Ok(r.clone()),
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
    let own = Own::load()?;
    // Idempotent by site_id (SiteDraft entries are small).
    for a in own.of_type(UnitEntryTypes::SiteDraft)? {
        let draft: SiteDraft = own.fetch(a)?;
        if draft.site_id == input.site_id {
            let revs = site_revisions(&own, a)?;
            return Ok(CreateSiteOutput {
                summary: summary(a, &draft, &revs.iter().collect::<Vec<_>>()),
                created: false,
            });
        }
    }
    let draft = SiteDraft {
        schema_version: SCHEMA_VERSION,
        site_id: input.site_id.clone(),
        name: input.name.clone(),
    };
    let site = create_entry(EntryTypes::SiteDraft(draft.clone()))?;
    let site_record = scratch_action(&site, UnitEntryTypes::SiteDraft)?;
    let mut revs = Vec::new();
    if let Some(first) = input.first {
        let own = Own::load()?;
        let out = commit_revision(
            &own,
            &site_record,
            NewRevision {
                site: &site,
                expected_parent: &None,
                name: &input.name,
                project_json: &first.project_json,
                assets: &first.assets,
                restored_from: None,
                op_id: &first.op_id,
            },
        )?;
        debug_assert_eq!(out.status, SaveStatus::Created);
        revs = site_revisions(&Own::load()?, &site_record)?;
    }
    Ok(CreateSiteOutput {
        summary: summary(&site_record, &draft, &revs.iter().collect::<Vec<_>>()),
        created: true,
    })
}

#[hdk_extern]
pub fn list_sites() -> ExternResult<Vec<SiteSummary>> {
    let own = Own::load()?;
    let mut sites = Vec::new();
    for a in own.of_type(UnitEntryTypes::SiteDraft)? {
        sites.push((a, own.fetch::<SiteDraft>(a)?));
    }
    // Every revision is read once (no image bytes): which website it belongs
    // to is only in its content.
    let mut revisions = Vec::new();
    for a in own.of_type(UnitEntryTypes::DraftRevision)? {
        revisions.push(stored_light(&own, a)?);
    }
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
    let own = Own::load()?;
    let (record, draft) = require_site(&own, &input.site)?;
    let revs = site_revisions(&own, &record)?;
    Ok(summary(&record, &draft, &revs.iter().collect::<Vec<_>>()))
}

#[hdk_extern]
pub fn list_revisions(input: SiteInput) -> ExternResult<Vec<RevisionMeta>> {
    let own = Own::load()?;
    let (record, _) = require_site(&own, &input.site)?;
    let mut metas: Vec<RevisionMeta> = site_revisions(&own, &record)?.iter().map(meta).collect();
    metas.sort_by_key(|m| std::cmp::Reverse(m.chain_seq));
    Ok(metas)
}

#[hdk_extern]
pub fn load_revision(input: LoadRevisionInput) -> ExternResult<RevisionContent> {
    let own = Own::load()?;
    let (record, _) = require_site(&own, &input.site)?;
    let found = match &input.revision {
        Some(h) => own
            .get::<DraftRevision>(UnitEntryTypes::DraftRevision, h)?
            .map(|(record, rev)| StoredRevision {
                record,
                project_bytes: rev.project_json.len() as u32,
                rev,
            })
            .filter(|s| s.rev.site == input.site),
        None => latest_of(&own, &record)?,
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
    let own = Own::load()?;
    let (site_record, _) = require_site(&own, &input.site)?;
    commit_revision(
        &own,
        &site_record,
        NewRevision {
            site: &input.site,
            expected_parent: &input.expected_parent,
            name: &input.name,
            project_json: &input.project_json,
            assets: &input.assets,
            restored_from: None,
            op_id: &input.op_id,
        },
    )
}

#[hdk_extern]
pub fn restore_revision(input: RestoreRevisionInput) -> ExternResult<SaveOutput> {
    if let Err(e) = check_op_id(&input.op_id) {
        return fail("INVALID", e);
    }
    let own = Own::load()?;
    let (site_record, _) = require_site(&own, &input.site)?;
    let Some((_, target)) = own
        .get::<DraftRevision>(UnitEntryTypes::DraftRevision, &input.revision)?
        .filter(|(_, r)| r.site == input.site)
    else {
        return fail("NOT_FOUND", "revision not found for this website");
    };
    commit_revision(
        &own,
        &site_record,
        NewRevision {
            site: &input.site,
            expected_parent: &input.expected_parent,
            name: &target.name,
            project_json: &target.project_json,
            assets: &target.assets,
            restored_from: Some(input.revision.clone()),
            op_id: &input.op_id,
        },
    )
}
