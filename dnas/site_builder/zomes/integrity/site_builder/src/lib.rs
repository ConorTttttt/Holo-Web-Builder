//! OpenWeb Studio integrity zome (Milestone 3): private website drafts,
//! immutable revisions and private image assets. See ADR 0010 for which rule is
//! enforced where. Every change to this crate changes the DNA hash.
//!
//! Validation context (verified in holochain 0.7.1 / hdi 0.8.1):
//! - `FlatOp::CreateEntry` carries private content and is evaluated only by the
//!   author during inline validation; it is never transmitted.
//! - Remote validators receive `OpRecord::CreatePrivateEntry` (action only) and
//!   can therefore check only action-level rules.

use hdi::prelude::*;
use sha2::{Digest, Sha256};

pub mod entries;
pub mod image;
pub mod project;

pub use entries::*;

#[hdk_entry_types]
#[unit_enum(UnitEntryTypes)]
pub enum EntryTypes {
    #[entry_type(visibility = "private")]
    SiteDraft(SiteDraft),
    #[entry_type(visibility = "private")]
    DraftRevision(DraftRevision),
    #[entry_type(visibility = "private")]
    AssetBlob(AssetBlob),
    #[entry_type(visibility = "private")]
    AssetSalt(AssetSalt),
}

#[hdk_extern]
pub fn genesis_self_check(_data: GenesisSelfCheckData) -> ExternResult<ValidateCallbackResult> {
    Ok(ValidateCallbackResult::Valid)
}

fn invalid(msg: impl Into<String>) -> ExternResult<ValidateCallbackResult> {
    Ok(ValidateCallbackResult::Invalid(msg.into()))
}

/// Map a rule result to a validation outcome.
fn rule(r: Result<(), String>) -> ExternResult<ValidateCallbackResult> {
    match r {
        Ok(()) => Ok(ValidateCallbackResult::Valid),
        Err(e) => invalid(e),
    }
}

/// The only permitted delete: an author deleting their *own* capability grant
/// (ADR 0004; dev-launcher session grants are revoked this way). Uses public
/// action metadata only, so any validator can evaluate it.
pub fn validate_delete(action: &TypedAction<DeleteData>) -> ExternResult<ValidateCallbackResult> {
    let original = must_get_action(action.data.deletes_address.clone())?;
    let original = original.action();
    if original.author() != &action.header.author {
        return invalid("Only the original author may delete a record");
    }
    match original.entry_type() {
        Some(EntryType::CapGrant) => Ok(ValidateCallbackResult::Valid),
        _ => invalid("Deletes are only permitted for the author's own capability grants"),
    }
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

/// `hash` must be a Create of `expected` by `author` (public action metadata).
/// Returns the referenced action so callers can apply ordering rules.
fn check_reference(
    hash: &ActionHash,
    expected: UnitEntryTypes,
    author: &AgentPubKey,
    what: &str,
) -> ExternResult<Result<Action, String>> {
    let referenced = must_get_action(hash.clone())?;
    let a = referenced.action().clone();
    if a.author() != author {
        return Ok(Err(format!("{what} belongs to another agent")));
    }
    if created_type(&a) != Some(expected) {
        return Ok(Err(format!("{what} is not a {expected:?}")));
    }
    Ok(Ok(a))
}

/// Author-side check that `revision` (a DraftRevision action) belongs to `site`.
/// Reads the author's own private entry during inline validation.
fn same_site(revision: &Action, site: &ActionHash, what: &str) -> ExternResult<Result<(), String>> {
    let Some(eh) = revision.entry_hash() else {
        return Ok(Err(format!("{what} has no entry")));
    };
    let entry = must_get_entry(eh.clone())?;
    match DraftRevision::try_from(entry.content) {
        Ok(r) if &r.site == site => Ok(Ok(())),
        Ok(_) => Ok(Err(format!("{what} belongs to a different website"))),
        Err(_) => Ok(Err(format!("{what} is not a revision"))),
    }
}

fn validate_site_draft(s: &SiteDraft) -> Result<(), String> {
    if s.schema_version != SCHEMA_VERSION {
        return Err("unsupported SiteDraft schema_version".into());
    }
    check_site_id(&s.site_id)?;
    check_name(&s.name)
}

fn validate_revision(
    r: &DraftRevision,
    action: &TypedAction<CreateData>,
) -> ExternResult<ValidateCallbackResult> {
    if r.schema_version != SCHEMA_VERSION {
        return invalid("unsupported DraftRevision schema_version");
    }
    if let Err(e) = check_name(&r.name)
        .and_then(|_| check_op_id(&r.op_id))
        .and_then(|_| project::check_project(&r.project_json, &r.assets))
    {
        return invalid(e);
    }
    let author = action.author();
    if let Err(e) = check_reference(&r.site, UnitEntryTypes::SiteDraft, author, "site")? {
        return invalid(e);
    }
    for (field, reference) in [("parent", &r.parent), ("restored_from", &r.restored_from)] {
        if let Some(h) = reference {
            let a = match check_reference(h, UnitEntryTypes::DraftRevision, author, field)? {
                Ok(a) => a,
                Err(e) => return invalid(e),
            };
            if a.action_seq() >= action.action_seq() {
                return invalid(format!("{field} must be earlier on the chain"));
            }
            if let Err(e) = same_site(&a, &r.site, field)? {
                return invalid(e);
            }
        }
    }
    for link in &r.assets {
        let a = match check_reference(&link.blob, UnitEntryTypes::AssetBlob, author, "asset")? {
            Ok(a) => a,
            Err(e) => return invalid(e),
        };
        let Some(eh) = a.entry_hash() else {
            return invalid("asset has no entry");
        };
        match AssetBlob::try_from(must_get_entry(eh.clone())?.content) {
            Ok(b) if b.sha256 == link.sha256 => {}
            _ => return invalid("asset digest does not match the referenced AssetBlob"),
        }
    }
    Ok(ValidateCallbackResult::Valid)
}

fn validate_asset(b: &AssetBlob) -> Result<(), String> {
    if b.schema_version != SCHEMA_VERSION {
        return Err("unsupported AssetBlob schema_version".into());
    }
    if b.data.is_empty() || b.data.len() > MAX_ASSET_BYTES {
        return Err(format!(
            "OVERSIZED: assets must be 1-{MAX_ASSET_BYTES} bytes"
        ));
    }
    let digest: [u8; 32] = Sha256::digest(&b.data).into();
    if digest != b.sha256 {
        return Err("asset SHA-256 does not match its bytes".into());
    }
    let info = image::sniff(&b.data).map_err(|e| format!("UNSUPPORTED_MEDIA: {e}"))?;
    if info.mime != b.mime {
        return Err(
            "UNSUPPORTED_MEDIA: declared media type does not match the file signature".into(),
        );
    }
    if info.width != b.width || info.height != b.height {
        return Err("asset dimensions do not match the image header".into());
    }
    Ok(())
}

/// Content rules: evaluated by the author only (inline validation).
fn validate_create_content(
    app_entry: &EntryTypes,
    action: &TypedAction<CreateData>,
) -> ExternResult<ValidateCallbackResult> {
    match app_entry {
        EntryTypes::SiteDraft(s) => rule(validate_site_draft(s)),
        EntryTypes::DraftRevision(r) => validate_revision(r, action),
        EntryTypes::AssetBlob(b) => rule(validate_asset(b)),
        EntryTypes::AssetSalt(s) => rule(if s.schema_version == SCHEMA_VERSION {
            Ok(())
        } else {
            Err("unsupported AssetSalt schema_version".into())
        }),
    }
}

const IMMUTABLE: &str = "OpenWeb Studio records are immutable: updates are not permitted";
const NO_LINKS: &str = "There are no link types in this integrity zome";

#[hdk_extern]
pub fn validate(op: Op) -> ExternResult<ValidateCallbackResult> {
    match op.flattened::<EntryTypes, ()>()? {
        FlatOp::CreateEntry(OpEntry::CreateEntry { app_entry, action }) => {
            validate_create_content(&app_entry, &action)
        }
        FlatOp::CreateEntry(OpEntry::UpdateEntry { .. }) => invalid(IMMUTABLE),
        FlatOp::CreateEntry(_) => Ok(ValidateCallbackResult::Valid),
        FlatOp::Update(OpUpdate::Entry { .. } | OpUpdate::PrivateEntry { .. }) => {
            invalid(IMMUTABLE)
        }
        FlatOp::Update(_) => Ok(ValidateCallbackResult::Valid),
        FlatOp::Delete(OpDelete { action }) => validate_delete(&action),
        FlatOp::Link(_) => invalid(NO_LINKS),
        FlatOp::CreateRecord(record) => match record {
            // All our entry types are private, so a record carrying app content
            // cannot reach a validator (hdi refuses it while flattening).
            OpRecord::CreateEntry { .. } => invalid("OpenWeb Studio entries must be private"),
            // Remote record authorities see the action only: creating one of our
            // types is valid at the action level (content rules ran on the author).
            OpRecord::CreatePrivateEntry { .. } => Ok(ValidateCallbackResult::Valid),
            OpRecord::UpdateEntry { .. } | OpRecord::UpdatePrivateEntry { .. } => {
                invalid(IMMUTABLE)
            }
            OpRecord::DeleteEntry { action, .. } => validate_delete(&action),
            OpRecord::CreateLink { .. } | OpRecord::DeleteLink { .. } => invalid(NO_LINKS),
            _ => Ok(ValidateCallbackResult::Valid),
        },
        FlatOp::AgentActivity(activity) => match activity {
            OpActivity::CreateAgent { action, .. } => {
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
            OpActivity::UpdateEntry { .. } | OpActivity::UpdatePrivateEntry { .. } => {
                invalid(IMMUTABLE)
            }
            OpActivity::CreateLink { .. } | OpActivity::DeleteLink { .. } => invalid(NO_LINKS),
            _ => Ok(ValidateCallbackResult::Valid),
        },
    }
}
