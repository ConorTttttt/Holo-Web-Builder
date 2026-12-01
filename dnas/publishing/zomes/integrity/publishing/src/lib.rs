//! OpenWeb Studio PUBLISHING integrity zome (Milestone 5; ADR 0014, ADR 0016).
//!
//! Protocol `openweb-publishing/1`. A separate DNA from the private website DNA:
//! - `PublishedSite` (public): a stable public website identity. Identity = its
//!   create-action hash; owner = its validated author. No name, no locator.
//! - `Release` (public): one immutable signed declaration that a website's files
//!   are those described by a canonical `openweb-static-site/1` manifest with the
//!   given SHA-256 digest.
//! - `PublishBinding` (PRIVATE): which private website/revision a release came from,
//!   and the operation id that makes retries idempotent. A 32-byte random nonce
//!   prevents known-content confirmation through the entry hash in the public action.
//! - `SiteReleases` link: site -> release (discovery index for release history).
//!
//! Every change to this crate changes the publishing DNA hash (never the website DNA).
//!
//! Where each rule runs (hdi 0.8.1 / holochain 0.7.1):
//! - Public entry content (`PublishedSite`, `Release`) and links: every validator.
//! - `PublishBinding` content: the author only (private; never transmitted).
//! - Release ORDERING (`RegisterAgentActivity` op): agent-activity authorities and the
//!   author's inline validation, using a hash-bounded `must_get_agent_activity` walk.
//!   Missing data yields UnresolvedDependencies (retried), never Invalid.

use hdi::prelude::*;

/// Protocol identifier (also in the DNA properties; docs/formats/publishing-protocol.md).
pub const PROTOCOL: &str = "openweb-publishing/1";
/// The only schema version this integrity zome accepts for every entry type.
pub const SCHEMA_VERSION: u16 = 1;
pub const MANIFEST_FORMAT: &str = "openweb-static-site/1";
pub const DIGEST_ALGORITHM: &str = "sha-256";
pub const DIGEST_BYTES: usize = 32;
pub const NONCE_BYTES: usize = 32;

/// Stable public website identity. Carries no private data and no name.
#[hdk_entry_helper]
#[derive(Clone, PartialEq)]
pub struct PublishedSite {
    pub schema_version: u16,
}

/// One immutable public release declaration (no hosting locator: hosting is M6).
#[hdk_entry_helper]
#[derive(Clone, PartialEq)]
pub struct Release {
    pub schema_version: u16,
    /// Create-action hash of the author's own `PublishedSite`.
    pub site: ActionHash,
    /// The author's latest earlier release of the same site; `None` only for the first.
    pub previous: Option<ActionHash>,
    pub manifest_format: String,
    pub digest_algorithm: String,
    /// SHA-256 of the canonical manifest bytes.
    #[serde(with = "serde_bytes")]
    pub manifest_digest: Vec<u8>,
}

/// PRIVATE link between the private website and its public releases.
#[hdk_entry_helper]
#[derive(Clone, PartialEq)]
pub struct PublishBinding {
    pub schema_version: u16,
    /// 32 random bytes (CSPRNG) against known-content confirmation.
    #[serde(with = "serde_bytes")]
    pub nonce: Vec<u8>,
    /// Client operation id (22 base64url characters): same id => same publication.
    pub op_id: String,
    /// The private website's UUID (website DNA `SiteDraft::site_id`).
    pub private_site_id: String,
    /// The private revision (website DNA action hash) whose files were published.
    pub private_revision: ActionHash,
    pub published_site: ActionHash,
    pub release: ActionHash,
}

#[hdk_entry_types]
#[unit_enum(UnitEntryTypes)]
pub enum EntryTypes {
    PublishedSite(PublishedSite),
    Release(Release),
    #[entry_type(visibility = "private")]
    PublishBinding(PublishBinding),
}

#[hdk_link_types]
pub enum LinkTypes {
    SiteReleases,
}

#[hdk_extern]
pub fn genesis_self_check(_data: GenesisSelfCheckData) -> ExternResult<ValidateCallbackResult> {
    Ok(ValidateCallbackResult::Valid)
}

pub const IMMUTABLE: &str = "publishing records are immutable";
pub const NOT_LATEST: &str =
    "release history must be linear: `previous` is not the latest release of this site on the author's chain";

fn invalid(msg: impl Into<String>) -> ExternResult<ValidateCallbackResult> {
    Ok(ValidateCallbackResult::Invalid(msg.into()))
}

/// Which of our entry types an action created, if it is an app-entry Create.
pub fn created_type(action: &Action) -> Option<UnitEntryTypes> {
    match (&action.data, action.entry_type()) {
        (ActionData::Create(_), Some(EntryType::App(def))) => {
            UnitEntryTypes::try_from(ScopedEntryDefIndex {
                zome_index: def.zome_index,
                zome_type: def.entry_index,
            })
            .ok()
        }
        _ => None,
    }
}

/// `hash` must be a Create of `expected` authored by `author` (public action metadata).
fn own_reference(
    hash: &ActionHash,
    expected: UnitEntryTypes,
    author: &AgentPubKey,
    what: &str,
) -> ExternResult<Result<Action, String>> {
    let a = must_get_action(hash.clone())?.action().clone();
    if a.author() != author {
        return Ok(Err(format!("{what} belongs to another agent")));
    }
    if created_type(&a) != Some(expected) {
        return Ok(Err(format!("{what} is not a {expected:?}")));
    }
    Ok(Ok(a))
}

fn release_at(hash: &ActionHash) -> ExternResult<Option<Release>> {
    let record = must_get_valid_record(hash.clone())?;
    Ok(record.entry().to_app_option::<Release>().ok().flatten())
}

fn validate_release(
    r: &Release,
    author: &AgentPubKey,
    seq: u32,
) -> ExternResult<ValidateCallbackResult> {
    if r.schema_version != SCHEMA_VERSION {
        return invalid("unsupported Release schema_version");
    }
    if r.manifest_format != MANIFEST_FORMAT {
        return invalid("unsupported manifest format");
    }
    if r.digest_algorithm != DIGEST_ALGORITHM {
        return invalid("unsupported digest algorithm");
    }
    if r.manifest_digest.len() != DIGEST_BYTES {
        return invalid("a SHA-256 digest is exactly 32 bytes");
    }
    let site = match own_reference(&r.site, UnitEntryTypes::PublishedSite, author, "site")? {
        Ok(a) => a,
        Err(e) => return invalid(e),
    };
    if site.action_seq() >= seq {
        return invalid("site must be earlier on the author's chain");
    }
    if let Some(prev) = &r.previous {
        let a = match own_reference(prev, UnitEntryTypes::Release, author, "previous release")? {
            Ok(a) => a,
            Err(e) => return invalid(e),
        };
        if a.action_seq() >= seq {
            return invalid("previous release must be earlier on the author's chain");
        }
        match release_at(prev)? {
            Some(p) if p.site == r.site => {}
            Some(_) => return invalid("previous release belongs to a different site"),
            None => return invalid("previous release has no Release entry"),
        }
    }
    Ok(ValidateCallbackResult::Valid)
}

fn uuid_v4(s: &str) -> bool {
    let b = s.as_bytes();
    let hex = |c: u8| c.is_ascii_digit() || (b'a'..=b'f').contains(&c);
    b.len() == 36
        && b.iter().enumerate().all(|(i, &c)| match i {
            8 | 13 | 18 | 23 => c == b'-',
            14 => c == b'4',
            19 => matches!(c, b'8' | b'9' | b'a' | b'b'),
            _ => hex(c),
        })
}

fn op_id_ok(s: &str) -> bool {
    s.len() == 22
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
}

/// Author-only (private entry): shape and own references.
fn validate_binding(
    b: &PublishBinding,
    author: &AgentPubKey,
) -> ExternResult<ValidateCallbackResult> {
    if b.schema_version != SCHEMA_VERSION {
        return invalid("unsupported PublishBinding schema_version");
    }
    if b.nonce.len() != NONCE_BYTES || !op_id_ok(&b.op_id) || !uuid_v4(&b.private_site_id) {
        return invalid("malformed PublishBinding");
    }
    if let Err(e) = own_reference(
        &b.published_site,
        UnitEntryTypes::PublishedSite,
        author,
        "site",
    )? {
        return invalid(e);
    }
    match own_reference(&b.release, UnitEntryTypes::Release, author, "release")? {
        Err(e) => invalid(e),
        Ok(_) => match release_at(&b.release)? {
            Some(r) if r.site == b.published_site => Ok(ValidateCallbackResult::Valid),
            _ => invalid("binding release belongs to a different site"),
        },
    }
}

fn validate_create(
    entry: &EntryTypes,
    author: &AgentPubKey,
    seq: u32,
) -> ExternResult<ValidateCallbackResult> {
    match entry {
        EntryTypes::PublishedSite(s) => {
            if s.schema_version == SCHEMA_VERSION {
                Ok(ValidateCallbackResult::Valid)
            } else {
                invalid("unsupported PublishedSite schema_version")
            }
        }
        EntryTypes::Release(r) => validate_release(r, author, seq),
        EntryTypes::PublishBinding(b) => validate_binding(b, author),
    }
}

/// SiteReleases: base = the author's own PublishedSite; target = the author's own
/// Release of that same site; empty tag.
fn validate_site_release_link(
    action: &TypedAction<CreateLinkData>,
) -> ExternResult<ValidateCallbackResult> {
    let author = action.author();
    if !action.data.tag.0.is_empty() {
        return invalid("SiteReleases links carry no tag");
    }
    let Some(base) = action.data.base_address.clone().into_action_hash() else {
        return invalid("link base must be an action hash");
    };
    let Some(target) = action.data.target_address.clone().into_action_hash() else {
        return invalid("link target must be an action hash");
    };
    if let Err(e) = own_reference(&base, UnitEntryTypes::PublishedSite, author, "link base")? {
        return invalid(e);
    }
    if let Err(e) = own_reference(&target, UnitEntryTypes::Release, author, "link target")? {
        return invalid(e);
    }
    match release_at(&target)? {
        Some(r) if r.site == base => Ok(ValidateCallbackResult::Valid),
        _ => invalid("link target is a release of a different site"),
    }
}

/// Release ORDERING (ADR 0016). Deterministic: a hash-bounded walk of the author's
/// own chain from this action's `prev_action` down to an anchor fixed by the signed
/// entry (the declared `previous`, or the site's creation for a first release).
/// Releases of a site cannot precede the site's creation, so "no other release of
/// this site between anchor and here" means `previous` is the author's latest earlier
/// release of that site. Cost: actions since the anchor (measured in ADR 0016).
fn validate_release_order(
    action: &TypedAction<CreateData>,
) -> ExternResult<ValidateCallbackResult> {
    let release = match Release::try_from(must_get_entry(action.entry_hash().clone())?.content) {
        Ok(r) => r,
        Err(_) => return invalid("not a Release entry"),
    };
    let anchor = release
        .previous
        .clone()
        .unwrap_or_else(|| release.site.clone());
    let Some(prev_action) = action.prev_action().cloned() else {
        return invalid("a release cannot be the first action of a chain");
    };
    let walk = must_get_agent_activity(
        action.author().clone(),
        ChainFilter::until_hash(prev_action, anchor.clone()).include_cached_entries(),
    )?;
    for item in walk {
        let a = item.action.action();
        if item.action.as_hash() == &anchor || created_type(a) != Some(UnitEntryTypes::Release) {
            continue;
        }
        let entry = match item.cached_entry {
            Some(e) => e,
            None => match a.entry_hash() {
                Some(eh) => must_get_entry(eh.clone())?.content,
                None => continue,
            },
        };
        if let Ok(other) = Release::try_from(entry) {
            if other.site == release.site {
                return invalid(NOT_LATEST);
            }
        }
    }
    Ok(ValidateCallbackResult::Valid)
}

/// The only permitted delete: an author deleting their OWN capability grant (ADR 0004;
/// the launcher revokes session grants this way). Public action metadata only.
fn validate_delete(action: &TypedAction<DeleteData>) -> ExternResult<ValidateCallbackResult> {
    let original = must_get_action(action.data.deletes_address.clone())?;
    if original.action().author() != &action.header.author {
        return invalid("Only the original author may delete a record");
    }
    match original.action().entry_type() {
        Some(EntryType::CapGrant) => Ok(ValidateCallbackResult::Valid),
        _ => invalid(IMMUTABLE),
    }
}

#[hdk_extern]
pub fn validate(op: Op) -> ExternResult<ValidateCallbackResult> {
    match op.flattened::<EntryTypes, LinkTypes>()? {
        FlatOp::CreateEntry(OpEntry::CreateEntry { app_entry, action }) => {
            validate_create(&app_entry, action.author(), action.action_seq())
        }
        FlatOp::CreateEntry(OpEntry::UpdateEntry { .. }) => invalid(IMMUTABLE),
        FlatOp::CreateEntry(_) => Ok(ValidateCallbackResult::Valid),
        FlatOp::CreateRecord(OpRecord::CreateEntry { app_entry, action }) => {
            validate_create(&app_entry, action.author(), action.action_seq())
        }
        // Private binding: remote record authorities see the action only.
        FlatOp::CreateRecord(OpRecord::CreatePrivateEntry { .. }) => {
            Ok(ValidateCallbackResult::Valid)
        }
        FlatOp::CreateRecord(
            OpRecord::UpdateEntry { .. } | OpRecord::UpdatePrivateEntry { .. },
        ) => invalid(IMMUTABLE),
        FlatOp::CreateRecord(OpRecord::DeleteEntry { action, .. }) => validate_delete(&action),
        FlatOp::CreateRecord(OpRecord::DeleteLink { .. }) => invalid(IMMUTABLE),
        FlatOp::CreateRecord(OpRecord::CreateLink {
            action, link_type, ..
        }) => match link_type {
            LinkTypes::SiteReleases => validate_site_release_link(&action),
        },
        FlatOp::CreateRecord(_) => Ok(ValidateCallbackResult::Valid),
        FlatOp::Update(OpUpdate::Entry { .. } | OpUpdate::PrivateEntry { .. }) => {
            invalid(IMMUTABLE)
        }
        FlatOp::Update(_) => Ok(ValidateCallbackResult::Valid),
        FlatOp::Delete(OpDelete { action }) => validate_delete(&action),
        FlatOp::Link(OpLink::CreateLink { action, link_type }) => match link_type {
            LinkTypes::SiteReleases => validate_site_release_link(&action),
        },
        FlatOp::Link(OpLink::DeleteLink { .. }) => invalid(IMMUTABLE),
        FlatOp::AgentActivity(OpActivity::CreateEntry {
            app_entry_type: Some(UnitEntryTypes::Release),
            action,
        }) => validate_release_order(&action),
        FlatOp::AgentActivity(OpActivity::CreateAgent { action, .. }) => {
            let prev = action
                .prev_action()
                .ok_or_else(|| {
                    wasm_error!(WasmErrorInner::Guest("expected a prior action".into()))
                })?
                .clone();
            match &must_get_action(prev)?.action().data {
                ActionData::AgentValidationPkg(_) => Ok(ValidateCallbackResult::Valid),
                _ => invalid("The previous action for a `CreateAgent` action must be an `AgentValidationPkg`"),
            }
        }
        FlatOp::AgentActivity(
            OpActivity::UpdateEntry { .. } | OpActivity::UpdatePrivateEntry { .. },
        ) => invalid(IMMUTABLE),
        FlatOp::AgentActivity(OpActivity::DeleteLink { .. }) => invalid(IMMUTABLE),
        FlatOp::AgentActivity(_) => Ok(ValidateCallbackResult::Valid),
    }
}
