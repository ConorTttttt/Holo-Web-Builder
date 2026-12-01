//! SYNTHETIC feasibility integrity zome for the Milestone 5 architecture gate.
//!
//! NOT the final publishing schema: it exists only to measure whether a separate
//! publishing DNA can sit beside the unchanged Milestone 4 website DNA under the
//! same agent, commit public release records atomically with a private binding,
//! replicate them to a second agent, and enforce ownership at the integrity layer.
//! The final schema is designed in ADR 0014 and committed only after owner approval.

use hdi::prelude::*;

pub const SCHEMA_VERSION: u16 = 1;
pub const MANIFEST_FORMAT: &str = "openweb-static-site/1";
pub const DIGEST_ALGORITHM: &str = "sha-256";

/// Stable public website identity. Identity = this record's create-action hash;
/// owner = its validated author. Carries no private data.
#[hdk_entry_helper]
#[derive(Clone, PartialEq)]
pub struct PublishedSite {
    pub schema_version: u16,
}

/// One immutable public release declaration.
#[hdk_entry_helper]
#[derive(Clone, PartialEq)]
pub struct Release {
    pub schema_version: u16,
    pub site: ActionHash,
    pub previous: Option<ActionHash>,
    pub manifest_format: String,
    pub digest_algorithm: String,
    #[serde(with = "serde_bytes")]
    pub manifest_digest: Vec<u8>,
}

/// PRIVATE: which private website/revision a release came from, and the
/// operation id that makes retries idempotent. The 32-byte random nonce prevents
/// known-content confirmation through the public entry hash in the action.
#[hdk_entry_helper]
#[derive(Clone, PartialEq)]
pub struct PublishBinding {
    pub schema_version: u16,
    #[serde(with = "serde_bytes")]
    pub nonce: Vec<u8>,
    pub op_id: String,
    pub private_site_id: String,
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

fn invalid(msg: impl Into<String>) -> ExternResult<ValidateCallbackResult> {
    Ok(ValidateCallbackResult::Invalid(msg.into()))
}

fn created_type(action: &Action) -> Option<UnitEntryTypes> {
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

/// `hash` must be a Create of `expected` authored by `author` (public metadata).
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

fn release_of(hash: &ActionHash) -> ExternResult<Option<Release>> {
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
    if r.manifest_digest.len() != 32 {
        return invalid("a SHA-256 digest is exactly 32 bytes");
    }
    if let Err(e) = own_reference(&r.site, UnitEntryTypes::PublishedSite, author, "site")? {
        return invalid(e);
    }
    if let Some(prev) = &r.previous {
        let a = match own_reference(prev, UnitEntryTypes::Release, author, "previous release")? {
            Ok(a) => a,
            Err(e) => return invalid(e),
        };
        if a.action_seq() >= seq {
            return invalid("previous release must be earlier on the author's chain");
        }
        match release_of(prev)? {
            Some(p) if p.site == r.site => {}
            Some(_) => return invalid("previous release belongs to a different site"),
            None => return invalid("previous release has no Release entry"),
        }
    }
    Ok(ValidateCallbackResult::Valid)
}

fn validate_binding(
    b: &PublishBinding,
    author: &AgentPubKey,
) -> ExternResult<ValidateCallbackResult> {
    if b.schema_version != SCHEMA_VERSION || b.nonce.len() != 32 {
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
    if let Err(e) = own_reference(&b.release, UnitEntryTypes::Release, author, "release")? {
        return invalid(e);
    }
    Ok(ValidateCallbackResult::Valid)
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

/// SiteReleases: base = the author's own PublishedSite, target = the author's own
/// Release of that same site. Anyone else's link is invalid.
fn validate_site_release_link(
    action: &TypedAction<CreateLinkData>,
) -> ExternResult<ValidateCallbackResult> {
    let author = action.author();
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
    match release_of(&target)? {
        Some(r) if r.site == base => Ok(ValidateCallbackResult::Valid),
        _ => invalid("link target is a release of a different site"),
    }
}

const IMMUTABLE: &str = "publishing records are immutable";

/// ADR 0004: an author may delete only their OWN capability grant (session revocation).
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
pub const NOT_LATEST: &str =
    "release history must be linear: `previous` is not the latest release of this site on the author's chain";

/// Release ORDERING rule (agent-activity authorities and the author's inline validation).
///
/// Deterministic: the walk is bounded by hashes fixed in the signed action itself:
/// from this action's `prev_action` down to an anchor (the declared `previous` release,
/// or the site's creation for a first release). Releases of a site cannot precede the
/// site's creation, so "no other release of this site between anchor and here" means
/// `previous` is the author's latest earlier release of that site. Cost is proportional
/// to the author's publishing activity since that anchor, not to the whole history.
/// Missing data yields UnresolvedDependencies (retried by the conductor), never Invalid.
#[cfg(feature = "ordering")]
fn validate_release_order(
    action: &TypedAction<CreateData>,
) -> ExternResult<ValidateCallbackResult> {
    let entry_hash = action.entry_hash().clone();
    let release = match Release::try_from(must_get_entry(entry_hash)?.content) {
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
        // ADR 0004 (as in the product zome): only the author's own CapGrant may be deleted
        // (needed to revoke signing grants; added in M5 implementation).
        FlatOp::Delete(OpDelete { action }) => validate_delete(&action),
        FlatOp::Link(OpLink::CreateLink { action, link_type }) => match link_type {
            LinkTypes::SiteReleases => validate_site_release_link(&action),
        },
        FlatOp::Link(OpLink::DeleteLink { .. }) => invalid(IMMUTABLE),
        FlatOp::AgentActivity(
            OpActivity::UpdateEntry { .. } | OpActivity::UpdatePrivateEntry { .. },
        ) => invalid(IMMUTABLE),
        FlatOp::AgentActivity(OpActivity::DeleteLink { .. }) => invalid(IMMUTABLE),
        #[cfg(feature = "ordering")]
        FlatOp::AgentActivity(OpActivity::CreateEntry {
            app_entry_type: Some(UnitEntryTypes::Release),
            action,
        }) => validate_release_order(&action),
        FlatOp::AgentActivity(_) => Ok(ValidateCallbackResult::Valid),
    }
}
