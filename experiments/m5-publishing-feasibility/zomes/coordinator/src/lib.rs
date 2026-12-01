//! SYNTHETIC feasibility coordinator (Milestone 5 architecture gate). Not shipped.
//!
//! `publish` performs every write of one publication in ONE zome call, so the
//! conductor commits the PublishedSite (first time), the Release, the SiteReleases
//! link and the private PublishBinding atomically, or nothing at all. The private
//! website cell is never written: the launcher only READS the saved revision there.
//! `fail_after` and the `forge_*` functions exist only to test that property and
//! the integrity rules; a product coordinator would not contain them.

use hdk::prelude::*;
use pubfeas_integrity::*;

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct PublishInput {
    pub op_id: String,
    pub private_site_id: String,
    pub private_revision: ActionHash,
    /// Expected latest release of this website (optimistic concurrency).
    pub expected_previous: Option<ActionHash>,
    #[serde(with = "serde_bytes")]
    pub manifest_digest: Vec<u8>,
    /// Feasibility-only fault injection: "site" | "release" | "link" | "binding".
    pub fail_after: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct PublishOutput {
    pub site: ActionHash,
    pub release: ActionHash,
    pub binding: ActionHash,
    pub replayed: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct ReleaseView {
    pub release: ActionHash,
    pub author: AgentPubKey,
    pub timestamp: Timestamp,
    pub entry: Release,
}

fn err(code: &str) -> WasmError {
    wasm_error!(WasmErrorInner::Guest(code.to_string()))
}

fn own_bindings() -> ExternResult<Vec<(ActionHash, PublishBinding)>> {
    let filter = ChainQueryFilter::new()
        .entry_type(UnitEntryTypes::PublishBinding.try_into()?)
        .include_entries(true);
    Ok(query(filter)?
        .into_iter()
        .filter_map(|r| {
            let h = r.action_address().clone();
            r.entry()
                .to_app_option::<PublishBinding>()
                .ok()
                .flatten()
                .map(|b| (h, b))
        })
        .collect())
}

fn fault(input: &PublishInput, stage: &str) -> ExternResult<()> {
    if input.fail_after.as_deref() == Some(stage) {
        return Err(err(&format!("INJECTED_FAILURE_AFTER_{stage}")));
    }
    Ok(())
}

#[hdk_extern]
pub fn publish(input: PublishInput) -> ExternResult<PublishOutput> {
    let bindings = own_bindings()?;
    // 1. Replay: the same operation id returns the original result, never a duplicate.
    if let Some((h, b)) = bindings.iter().find(|(_, b)| b.op_id == input.op_id) {
        return Ok(PublishOutput {
            site: b.published_site.clone(),
            release: b.release.clone(),
            binding: h.clone(),
            replayed: true,
        });
    }
    // 2. Stable public identity per private website, recovered from the private bindings.
    let mine: Vec<&PublishBinding> = bindings
        .iter()
        .map(|(_, b)| b)
        .filter(|b| b.private_site_id == input.private_site_id)
        .collect();
    let latest = mine.last().map(|b| b.release.clone());
    // 3. Stale check AFTER replay (same rule as M3 saves).
    if latest != input.expected_previous {
        return Err(err("STALE_PREVIOUS_RELEASE"));
    }
    let site = match mine.first() {
        Some(b) => b.published_site.clone(),
        None => create_entry(EntryTypes::PublishedSite(PublishedSite {
            schema_version: SCHEMA_VERSION,
        }))?,
    };
    fault(&input, "site")?;
    let release = create_entry(EntryTypes::Release(Release {
        schema_version: SCHEMA_VERSION,
        site: site.clone(),
        previous: latest,
        manifest_format: MANIFEST_FORMAT.into(),
        digest_algorithm: DIGEST_ALGORITHM.into(),
        manifest_digest: input.manifest_digest.clone(),
    }))?;
    fault(&input, "release")?;
    create_link(site.clone(), release.clone(), LinkTypes::SiteReleases, ())?;
    fault(&input, "link")?;
    let binding = create_entry(EntryTypes::PublishBinding(PublishBinding {
        schema_version: SCHEMA_VERSION,
        nonce: random_bytes(32)?.to_vec(),
        op_id: input.op_id.clone(),
        private_site_id: input.private_site_id.clone(),
        private_revision: input.private_revision.clone(),
        published_site: site.clone(),
        release: release.clone(),
    }))?;
    fault(&input, "binding")?;
    Ok(PublishOutput {
        site,
        release,
        binding,
        replayed: false,
    })
}

/// Public read of one release from the network (any agent).
#[hdk_extern]
pub fn get_release(release: ActionHash) -> ExternResult<Option<ReleaseView>> {
    let Some(record) = get(release.clone(), GetOptions::network())? else {
        return Ok(None);
    };
    let entry = record
        .entry()
        .to_app_option::<Release>()
        .map_err(|_| err("NOT_A_RELEASE"))?;
    Ok(entry.map(|entry| ReleaseView {
        release,
        author: record.action().author().clone(),
        timestamp: record.action().timestamp(),
        entry,
    }))
}

/// Public release history of a site from the network (eventually consistent).
#[hdk_extern]
pub fn site_releases(site: ActionHash) -> ExternResult<Vec<ActionHash>> {
    Ok(get_links(
        LinkQuery::try_new(site, LinkTypes::SiteReleases)?,
        GetStrategy::Network,
    )?
    .into_iter()
    .filter_map(|l| l.target.into_action_hash())
    .collect())
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct Visibility {
    pub found: bool,
    pub entry_present: bool,
}

/// What THIS cell's network can retrieve for an arbitrary hash (isolation tests).
#[hdk_extern]
pub fn probe(hash: ActionHash) -> ExternResult<Visibility> {
    Ok(match get(hash, GetOptions::network())? {
        None => Visibility {
            found: false,
            entry_present: false,
        },
        Some(r) => Visibility {
            found: true,
            entry_present: r.entry().as_option().is_some(),
        },
    })
}

#[hdk_extern]
pub fn binding_count() -> ExternResult<u32> {
    Ok(own_bindings()?.len() as u32)
}

#[hdk_extern]
pub fn chain_length() -> ExternResult<u32> {
    Ok(query(ChainQueryFilter::new())?.len() as u32)
}

// ---- adversarial paths: commit directly, bypassing every coordinator check ----

#[hdk_extern]
pub fn forge_release(r: Release) -> ExternResult<ActionHash> {
    create_entry(EntryTypes::Release(r))
}

#[hdk_extern]
pub fn forge_site() -> ExternResult<ActionHash> {
    create_entry(EntryTypes::PublishedSite(PublishedSite {
        schema_version: SCHEMA_VERSION,
    }))
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct ForgeLink {
    pub base: ActionHash,
    pub target: ActionHash,
}

#[hdk_extern]
pub fn forge_link(l: ForgeLink) -> ExternResult<ActionHash> {
    create_link(l.base, l.target, LinkTypes::SiteReleases, ())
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
