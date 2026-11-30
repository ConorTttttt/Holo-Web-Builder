//! TEST-ONLY coordinator zome (never in dna.yaml, never shipped).
//!
//! - `forge_*`: commit entries directly, bypassing every check in the production
//!   coordinator, so Sweettest can prove the *integrity* rules hold on their own.
//! - `probe_*`: raw network reads a peer could make, used by the two-agent
//!   privacy tests (the production coordinator never reads the network).
use hdk::prelude::*;
use site_builder_integrity::*;

#[hdk_extern]
pub fn forge_site_draft(s: SiteDraft) -> ExternResult<ActionHash> {
    create_entry(EntryTypes::SiteDraft(s))
}

#[hdk_extern]
pub fn forge_revision(r: DraftRevision) -> ExternResult<ActionHash> {
    create_entry(EntryTypes::DraftRevision(r))
}

#[hdk_extern]
pub fn forge_asset(b: AssetBlob) -> ExternResult<ActionHash> {
    create_entry(EntryTypes::AssetBlob(b))
}

#[derive(Serialize, Deserialize, Debug)]
pub struct ForgeUpdate {
    pub original: ActionHash,
    pub revision: DraftRevision,
}

#[hdk_extern]
pub fn forge_update_revision(u: ForgeUpdate) -> ExternResult<ActionHash> {
    update_entry(u.original, EntryTypes::DraftRevision(u.revision))
}

#[hdk_extern]
pub fn forge_delete(h: ActionHash) -> ExternResult<ActionHash> {
    delete_entry(h)
}

/// What a peer can learn about a record from the network.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct ProbeRecord {
    pub found: bool,
    pub author: Option<AgentPubKey>,
    pub entry_hash: Option<EntryHash>,
    /// True if any entry content was returned.
    pub entry_present: bool,
    /// True if the action declares a private app entry type.
    pub private: bool,
}

#[hdk_extern]
pub fn probe_get_record(h: ActionHash) -> ExternResult<ProbeRecord> {
    Ok(match get(h, GetOptions::network())? {
        Some(r) => ProbeRecord {
            found: true,
            author: Some(r.action().author().clone()),
            entry_hash: r.action().entry_hash().cloned(),
            entry_present: r.entry().as_option().is_some(),
            private: matches!(r.action().entry_type(), Some(EntryType::App(d)) if d.visibility == EntryVisibility::Private),
        },
        None => ProbeRecord {
            found: false,
            author: None,
            entry_hash: None,
            entry_present: false,
            private: false,
        },
    })
}

/// Fetch an entry by hash from the network; true if any content came back.
#[hdk_extern]
pub fn probe_get_entry(h: EntryHash) -> ExternResult<bool> {
    let by_get =
        get(h.clone(), GetOptions::network())?.is_some_and(|r| r.entry().as_option().is_some());
    let by_details = match get_details(h, GetOptions::network())? {
        Some(Details::Entry(d)) => {
            let _ = d.entry;
            true
        }
        _ => false,
    };
    Ok(by_get || by_details)
}

/// Public chain activity of `agent` as seen from the network: action hashes.
#[hdk_extern]
pub fn probe_agent_activity(agent: AgentPubKey) -> ExternResult<Vec<ActionHash>> {
    let status = get_agent_activity(
        agent,
        ChainQueryFilter::new(),
        ActivityRequest::Full,
        GetOptions::network(),
    )?;
    Ok(status.valid_activity.into_iter().map(|(_, h)| h).collect())
}

/// Number of actions on the caller's own chain (storage measurements).
#[hdk_extern]
pub fn chain_length() -> ExternResult<u32> {
    Ok(query(ChainQueryFilter::new())?.len() as u32)
}
