//! OpenWeb Studio PUBLISHING coordinator (Milestone 5; ADR 0014, ADR 0016).
//! Coordinator code does not affect the publishing DNA hash.
//!
//! Every function the development launcher may call is listed in the publishing
//! session grant (`scripts/launcher/holochain-runtime.ts`) and has a typed launcher
//! endpoint. There is no generic zome-call endpoint.
//!
//! Transaction model (ADR 0014 §5): `publish` performs EVERY write of one publication
//! (first `PublishedSite`, `Release`, `SiteReleases` link, private `PublishBinding`) in
//! one zome call, so the conductor commits all of them atomically or nothing. The
//! private website cell is never written by publishing.
//!
//! Own-chain reads follow ADR 0013: one actions-only snapshot per call, then targeted
//! LOCAL gets. Network reads (`get_release`, `site_history`, `site_info`) fetch public
//! records that Holochain has validated.

use hdk::prelude::*;
use publishing_integrity::*;

/// Guest error with a machine-readable prefix (mapped to typed AppError codes by the
/// launcher; the text after the prefix never reaches the browser).
fn fail<T>(code: &str, msg: &str) -> ExternResult<T> {
    Err(wasm_error!(WasmErrorInner::Guest(format!("{code}: {msg}"))))
}

/// Upper bound on releases returned by one history read (resource limit).
pub const MAX_HISTORY: usize = 1000;

#[hdk_extern]
pub fn init() -> ExternResult<InitCallbackResult> {
    Ok(InitCallbackResult::Pass)
}

// ---------------------------------------------------------------- own chain (ADR 0013)

struct Own {
    agent: AgentPubKey,
    actions: Vec<Record>,
}

impl Own {
    fn load() -> ExternResult<Self> {
        let agent = agent_info()?.agent_initial_pubkey;
        let actions = query(ChainQueryFilter::new().include_entries(false).ascending())?;
        Ok(Own { agent, actions })
    }
    fn of_type(&self, t: UnitEntryTypes) -> ExternResult<Vec<&Record>> {
        let et = EntryType::try_from(t)?;
        Ok(self
            .actions
            .iter()
            .filter(|r| {
                r.action().action_type() == ActionType::Create
                    && r.action().entry_type() == Some(&et)
            })
            .collect())
    }
    /// Targeted local read of one of the caller's own records from this snapshot.
    fn fetch<T>(&self, action: &Record) -> ExternResult<T>
    where
        T: TryFrom<SerializedBytes, Error = SerializedBytesError>,
    {
        let hash = action.action_address();
        let Some(record) = get(hash.clone(), GetOptions::local())? else {
            return fail("INTERNAL", "an own record could not be read");
        };
        if record.action_address() != hash
            || record.action().author() != &self.agent
            || record.action().entry_hash() != action.action().entry_hash()
        {
            return fail("INTERNAL", "an own record did not match its action");
        }
        match record.entry().to_app_option::<T>() {
            Ok(Some(v)) => Ok(v),
            _ => fail("INTERNAL", "stored entry could not be decoded"),
        }
    }
    /// All private bindings (oldest first) with their action hashes.
    fn bindings(&self) -> ExternResult<Vec<(ActionHash, Timestamp, PublishBinding)>> {
        self.of_type(UnitEntryTypes::PublishBinding)?
            .into_iter()
            .map(|a| {
                Ok((
                    a.action_address().clone(),
                    a.action().timestamp(),
                    self.fetch::<PublishBinding>(a)?,
                ))
            })
            .collect()
    }
    fn release(&self, hash: &ActionHash) -> ExternResult<Option<(Timestamp, Release)>> {
        match self
            .of_type(UnitEntryTypes::Release)?
            .into_iter()
            .find(|a| a.action_address() == hash)
        {
            Some(a) => Ok(Some((a.action().timestamp(), self.fetch::<Release>(a)?))),
            None => Ok(None),
        }
    }
}

// ---------------------------------------------------------------- publish

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct PublishInput {
    /// Client operation id (22 base64url chars). Same id + same content => replay.
    pub op_id: String,
    /// The private website's UUID.
    pub private_site_id: String,
    /// The private revision whose files were generated (website DNA action hash).
    pub private_revision: ActionHash,
    /// The public identity the person confirmed: `None` = "create a new public site".
    pub expected_site: Option<ActionHash>,
    /// The latest release the person saw (optimistic concurrency).
    pub expected_previous: Option<ActionHash>,
    #[serde(with = "serde_bytes")]
    pub manifest_digest: Vec<u8>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct PublishOutput {
    pub site: ActionHash,
    pub release: ActionHash,
    pub previous: Option<ActionHash>,
    pub committed_at: Timestamp,
    /// True when this op id had already been committed (e.g. a lost response).
    pub replayed: bool,
}

fn op_id_ok(s: &str) -> bool {
    s.len() == 22
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
}

#[hdk_extern]
pub fn publish(input: PublishInput) -> ExternResult<PublishOutput> {
    if !op_id_ok(&input.op_id) || input.manifest_digest.len() != DIGEST_BYTES {
        return fail("INVALID", "malformed publish input");
    }
    let own = Own::load()?;
    let bindings = own.bindings()?;
    // 1. Replay BEFORE stale (same rule as M3 saves). The same op id with different
    //    content is a client bug or an attack: never replay an unrelated result.
    if let Some((_, _, b)) = bindings.iter().find(|(_, _, b)| b.op_id == input.op_id) {
        let Some((at, r)) = own.release(&b.release)? else {
            return fail("INTERNAL", "binding without release");
        };
        let same = b.private_site_id == input.private_site_id
            && b.private_revision == input.private_revision
            && r.manifest_digest == input.manifest_digest
            && input
                .expected_site
                .as_ref()
                .is_none_or(|s| s == &b.published_site);
        if !same {
            return fail(
                "OP_ID_CONFLICT",
                "operation id already used for a different publication",
            );
        }
        return Ok(PublishOutput {
            site: b.published_site.clone(),
            release: b.release.clone(),
            previous: r.previous,
            committed_at: at,
            replayed: true,
        });
    }
    // 2. Stable public identity per private website, from the private bindings.
    let mine: Vec<&PublishBinding> = bindings
        .iter()
        .map(|(_, _, b)| b)
        .filter(|b| b.private_site_id == input.private_site_id)
        .collect();
    let current_site = mine.first().map(|b| b.published_site.clone());
    if current_site != input.expected_site {
        return fail(
            "SITE_MISMATCH",
            "the public website identity changed since the review",
        );
    }
    let latest = mine.last().map(|b| b.release.clone());
    if latest != input.expected_previous {
        return fail("STALE_RELEASE", "a newer release exists; review again");
    }
    // 3. One atomic commit: [site] + release + link + binding.
    let site = match current_site {
        Some(s) => s,
        None => create_entry(EntryTypes::PublishedSite(PublishedSite {
            schema_version: SCHEMA_VERSION,
        }))?,
    };
    let release = create_entry(EntryTypes::Release(Release {
        schema_version: SCHEMA_VERSION,
        site: site.clone(),
        previous: latest.clone(),
        manifest_format: MANIFEST_FORMAT.into(),
        digest_algorithm: DIGEST_ALGORITHM.into(),
        manifest_digest: input.manifest_digest.clone(),
    }))?;
    create_link(site.clone(), release.clone(), LinkTypes::SiteReleases, ())?;
    create_entry(EntryTypes::PublishBinding(PublishBinding {
        schema_version: SCHEMA_VERSION,
        nonce: random_bytes(NONCE_BYTES as u32)?.to_vec(),
        op_id: input.op_id,
        private_site_id: input.private_site_id,
        private_revision: input.private_revision,
        published_site: site.clone(),
        release: release.clone(),
    }))?;
    Ok(PublishOutput {
        site,
        release,
        previous: latest,
        committed_at: sys_time()?,
        replayed: false,
    })
}

// ---------------------------------------------------------------- owner's private view

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct OwnRelease {
    pub release: ActionHash,
    pub previous: Option<ActionHash>,
    #[serde(with = "serde_bytes")]
    pub manifest_digest: Vec<u8>,
    pub committed_at: Timestamp,
    /// PRIVATE: the website revision these files came from (owner only).
    pub private_revision: ActionHash,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct OwnPublication {
    pub private_site_id: String,
    pub site: ActionHash,
    /// Oldest first.
    pub releases: Vec<OwnRelease>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct PrivateSiteInput {
    pub private_site_id: String,
}

fn publications(own: &Own) -> ExternResult<Vec<OwnPublication>> {
    let mut out: Vec<OwnPublication> = Vec::new();
    for (_, _, b) in own.bindings()? {
        let Some((at, r)) = own.release(&b.release)? else {
            return fail("INTERNAL", "binding without release");
        };
        let item = OwnRelease {
            release: b.release.clone(),
            previous: r.previous,
            manifest_digest: r.manifest_digest,
            committed_at: at,
            private_revision: b.private_revision.clone(),
        };
        match out
            .iter_mut()
            .find(|p| p.private_site_id == b.private_site_id)
        {
            Some(p) => p.releases.push(item),
            None => out.push(OwnPublication {
                private_site_id: b.private_site_id,
                site: b.published_site,
                releases: vec![item],
            }),
        }
    }
    Ok(out)
}

/// The owner's publication state for one private website (None if never published).
#[hdk_extern]
pub fn my_publication(input: PrivateSiteInput) -> ExternResult<Option<OwnPublication>> {
    Ok(publications(&Own::load()?)?
        .into_iter()
        .find(|p| p.private_site_id == input.private_site_id))
}

/// All of the owner's publications (dashboard).
#[hdk_extern]
pub fn my_publications() -> ExternResult<Vec<OwnPublication>> {
    publications(&Own::load()?)
}

// ---------------------------------------------------------------- public network reads

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct ReleaseRecord {
    pub release: ActionHash,
    pub author: AgentPubKey,
    pub committed_at: Timestamp,
    pub schema_version: u16,
    pub site: ActionHash,
    pub previous: Option<ActionHash>,
    pub manifest_format: String,
    pub digest_algorithm: String,
    #[serde(with = "serde_bytes")]
    pub manifest_digest: Vec<u8>,
}

fn release_record(record: &Record) -> Option<ReleaseRecord> {
    let r = record.entry().to_app_option::<Release>().ok()??;
    Some(ReleaseRecord {
        release: record.action_address().clone(),
        author: record.action().author().clone(),
        committed_at: record.action().timestamp(),
        schema_version: r.schema_version,
        site: r.site,
        previous: r.previous,
        manifest_format: r.manifest_format,
        digest_algorithm: r.digest_algorithm,
        manifest_digest: r.manifest_digest,
    })
}

/// One release from the publishing network (a record Holochain has validated).
#[hdk_extern]
pub fn get_release(release: ActionHash) -> ExternResult<Option<ReleaseRecord>> {
    let Some(record) = get(release, GetOptions::network())? else {
        return Ok(None);
    };
    if created_type(record.action()) != Some(UnitEntryTypes::Release) {
        return Ok(None);
    }
    Ok(release_record(&record))
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct SiteInfo {
    pub site: ActionHash,
    pub author: AgentPubKey,
    pub created_at: Timestamp,
}

/// The public website identity (owner = author of its create action).
#[hdk_extern]
pub fn site_info(site: ActionHash) -> ExternResult<Option<SiteInfo>> {
    let Some(record) = get(site.clone(), GetOptions::network())? else {
        return Ok(None);
    };
    if created_type(record.action()) != Some(UnitEntryTypes::PublishedSite) {
        return Ok(None);
    }
    Ok(Some(SiteInfo {
        site,
        author: record.action().author().clone(),
        created_at: record.action().timestamp(),
    }))
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct SiteHistory {
    pub site: ActionHash,
    /// Releases linked from the site that this agent could retrieve (unordered).
    pub releases: Vec<ReleaseRecord>,
    /// Links whose release record could not be retrieved now (partial visibility).
    pub unavailable: u32,
    /// True when the link count exceeded MAX_HISTORY and the list was cut.
    pub truncated: bool,
}

/// Release history of a public site as visible to THIS agent now (eventually
/// consistent; never proof of the global latest).
#[hdk_extern]
pub fn site_history(site: ActionHash) -> ExternResult<SiteHistory> {
    let links = get_links(
        LinkQuery::try_new(site.clone(), LinkTypes::SiteReleases)?,
        GetStrategy::Network,
    )?;
    let truncated = links.len() > MAX_HISTORY;
    let mut releases = Vec::new();
    let mut unavailable = 0u32;
    for l in links.into_iter().take(MAX_HISTORY) {
        let Some(h) = l.target.into_action_hash() else {
            continue;
        };
        match get(h, GetOptions::network())?
            .as_ref()
            .and_then(release_record)
        {
            Some(r) if r.site == site => releases.push(r),
            Some(_) => {}
            None => unavailable += 1,
        }
    }
    Ok(SiteHistory {
        site,
        releases,
        unavailable,
        truncated,
    })
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct ReleaseReceipts {
    /// Distinct OTHER agents that signed a validation receipt for this release.
    pub validators: Vec<AgentPubKey>,
}

/// Evidence that other peers received and validated the caller's own release
/// (signed validation receipts). Empty = not yet observed by another agent.
#[hdk_extern]
pub fn release_receipts(release: ActionHash) -> ExternResult<ReleaseReceipts> {
    let me = agent_info()?.agent_initial_pubkey;
    let mut validators: Vec<AgentPubKey> = Vec::new();
    for set in get_validation_receipts(GetValidationReceiptsInput::new(release))? {
        for r in set.receipts {
            if r.validation_status != ValidationStatus::Valid {
                continue;
            }
            for v in r.validators {
                if v != me && !validators.contains(&v) {
                    validators.push(v);
                }
            }
        }
    }
    Ok(ReleaseReceipts { validators })
}
