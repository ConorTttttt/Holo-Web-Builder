//! TEST-ONLY coordinator for the publishing DNA (never in dna.yaml or the hApp).
//! Commits records DIRECTLY, bypassing every check of the production coordinator, so
//! Sweettests prove the INTEGRITY rules on their own; also probes the network as a peer.
use hdk::prelude::*;
use publishing_integrity::*;

#[hdk_extern]
pub fn forge_site() -> ExternResult<ActionHash> {
    create_entry(EntryTypes::PublishedSite(PublishedSite {
        schema_version: SCHEMA_VERSION,
    }))
}

#[hdk_extern]
pub fn forge_site_version(schema_version: u16) -> ExternResult<ActionHash> {
    create_entry(EntryTypes::PublishedSite(PublishedSite { schema_version }))
}

#[hdk_extern]
pub fn forge_release(r: Release) -> ExternResult<ActionHash> {
    create_entry(EntryTypes::Release(r))
}

#[hdk_extern]
pub fn forge_binding(b: PublishBinding) -> ExternResult<ActionHash> {
    create_entry(EntryTypes::PublishBinding(b))
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct ForgeLink {
    pub base: ActionHash,
    pub target: ActionHash,
    #[serde(with = "serde_bytes")]
    pub tag: Vec<u8>,
}

#[hdk_extern]
pub fn forge_link(l: ForgeLink) -> ExternResult<ActionHash> {
    create_link(
        l.base,
        l.target,
        LinkTypes::SiteReleases,
        LinkTag::new(l.tag),
    )
}

#[hdk_extern]
pub fn forge_delete_link(link: ActionHash) -> ExternResult<ActionHash> {
    delete_link(link, GetOptions::network())
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct ForgeUpdate {
    pub original: ActionHash,
    pub replacement: Release,
}

#[hdk_extern]
pub fn forge_update(u: ForgeUpdate) -> ExternResult<ActionHash> {
    update_entry(u.original, EntryTypes::Release(u.replacement))
}

#[hdk_extern]
pub fn forge_delete(original: ActionHash) -> ExternResult<ActionHash> {
    delete_entry(original)
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct Probe {
    pub found: bool,
    pub entry_present: bool,
    pub author: Option<AgentPubKey>,
}

/// What THIS cell's network returns for an arbitrary hash (isolation tests).
#[hdk_extern]
pub fn probe(hash: ActionHash) -> ExternResult<Probe> {
    Ok(match get(hash, GetOptions::network())? {
        None => Probe {
            found: false,
            entry_present: false,
            author: None,
        },
        Some(r) => Probe {
            found: true,
            entry_present: r.entry().as_option().is_some(),
            author: Some(r.action().author().clone()),
        },
    })
}

#[hdk_extern]
pub fn chain_length() -> ExternResult<u32> {
    Ok(query(ChainQueryFilter::new())?.len() as u32)
}
