//! Own-source-chain access (Milestone 4: targeted reads).
//!
//! Why this shape (measured in M4, docs/adr/0013-revision-lookup-performance.md):
//! in holochain_state 0.7.1, `query` with `include_entries(true)` loads EVERY
//! entry on the author's chain (all revisions and all image bytes) and filters
//! afterwards, whatever filter is set. So the coordinator never asks for entries
//! in a query. Instead each zome call:
//! 1. takes ONE actions-only snapshot of the caller's own chain (`Own::load`),
//!    which gives entry types and chain order but no content;
//! 2. fetches the few entries it actually needs with a targeted LOCAL `get`
//!    (`GetOptions::local()`: local databases only, no network), and only for
//!    action hashes found in that snapshot of its own chain.
//!
//! Action metadata only chooses candidates. Which website a revision belongs to,
//! digests and every other field always come from the entry content itself.
//!
//! Isolation is unchanged: another agent's hashes are never in the caller's own
//! snapshot, so they resolve to NOT_FOUND before any `get`, and every fetched
//! record is re-checked (same hash, same author, same entry hash).

use hdk::prelude::*;
use site_builder_integrity::*;

/// Guest error with a machine-readable prefix (mapped to typed AppError codes
/// by the launcher; the text after the prefix never reaches the browser).
pub fn fail<T>(code: &str, msg: impl AsRef<str>) -> ExternResult<T> {
    Err(wasm_error!(WasmErrorInner::Guest(format!(
        "{code}: {}",
        msg.as_ref()
    ))))
}

/// Every chain query goes through here (counted by the benchmark-only
/// `io-stats` build; a plain `query` otherwise).
pub fn chain_query(filter: ChainQueryFilter) -> ExternResult<Vec<Record>> {
    #[cfg(feature = "io-stats")]
    let with_entries = filter.include_entries;
    let records = query(filter)?;
    #[cfg(feature = "io-stats")]
    crate::io::count_query(&records, with_entries)?;
    Ok(records)
}

pub fn decode<T>(record: &Record) -> ExternResult<T>
where
    T: TryFrom<SerializedBytes, Error = SerializedBytesError>,
{
    match record.entry().to_app_option::<T>() {
        Ok(Some(v)) => Ok(v),
        _ => fail("INTERNAL", "stored entry could not be decoded"),
    }
}

/// An actions-only snapshot of the caller's own chain (oldest first). Content
/// is fetched separately, one record at a time, with `Own::fetch`.
pub struct Own {
    agent: AgentPubKey,
    actions: Vec<Record>,
}

impl Own {
    pub fn load() -> ExternResult<Self> {
        let agent = agent_info()?.agent_initial_pubkey;
        let actions = chain_query(ChainQueryFilter::new().include_entries(false).ascending())?;
        Ok(Own { agent, actions })
    }

    /// Create actions of entry type `t`, oldest first (metadata only).
    pub fn of_type(&self, t: UnitEntryTypes) -> ExternResult<Vec<&Record>> {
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

    /// The caller's own Create action `hash` of type `t` (metadata only).
    pub fn find(&self, t: UnitEntryTypes, hash: &ActionHash) -> ExternResult<Option<&Record>> {
        Ok(self
            .of_type(t)?
            .into_iter()
            .find(|r| r.action_address() == hash))
    }

    /// Content of one of the caller's own records, found in this snapshot.
    /// Targeted local read: no other entry is loaded, and nothing is fetched
    /// from the network.
    pub fn fetch<T>(&self, action: &Record) -> ExternResult<T>
    where
        T: TryFrom<SerializedBytes, Error = SerializedBytesError>,
    {
        let hash = action.action_address();
        let got = get(hash.clone(), GetOptions::local())?;
        #[cfg(feature = "io-stats")]
        crate::io::count_get(got.as_ref());
        let Some(record) = got else {
            return fail("INTERNAL", "an own record could not be read");
        };
        // Defence in depth: exactly the record we asked for, by this agent, same entry.
        if record.action_address() != hash
            || record.action().author() != &self.agent
            || record.action().entry_hash() != action.action().entry_hash()
        {
            return fail("INTERNAL", "an own record did not match its action");
        }
        decode(&record)
    }

    /// `find` + `fetch`.
    pub fn get<T>(&self, t: UnitEntryTypes, hash: &ActionHash) -> ExternResult<Option<(Record, T)>>
    where
        T: TryFrom<SerializedBytes, Error = SerializedBytesError>,
    {
        match self.find(t, hash)? {
            Some(a) => Ok(Some((a.clone(), self.fetch(a)?))),
            None => Ok(None),
        }
    }
}
