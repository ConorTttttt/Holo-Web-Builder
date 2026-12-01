//! Benchmark-only I/O accounting (cargo feature `io-stats`; never part of the
//! shipped coordinator or the hApp). Counts what one operation reads from the
//! source chain:
//! - what the host RETURNED to the zome (records, entries, entry bytes);
//! - what the host LOADED for queries with `include_entries(true)`. In
//!   holochain_state 0.7.1 `SourceChain::query` loads EVERY entry on the
//!   author's chain and filters afterwards (`source_chain_records`), so this is
//!   measured here by summing all entries on the chain once per such query.
//! - targeted local `get`s (one record each).

use crate::assets::{GetAssetInput, PutAssetInput};
use crate::drafts::{LoadRevisionInput, RestoreRevisionInput, SaveRevisionInput, SiteInput};
use hdk::prelude::*;
use std::cell::RefCell;

#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
pub struct IoStats {
    pub queries: u32,
    pub queries_with_entries: u32,
    pub actions_returned: u64,
    pub entries_returned: u64,
    pub entry_bytes_returned: u64,
    pub host_entries_loaded: u64,
    pub host_entry_bytes_loaded: u64,
    pub gets: u32,
    pub get_entry_bytes: u64,
}

thread_local! {
    static STATS: RefCell<IoStats> = RefCell::new(IoStats::default());
}

fn entry_bytes(r: &Record) -> u64 {
    match r.entry().as_option() {
        Some(e) => holochain_serialized_bytes::encode(e)
            .map(|b| b.len() as u64)
            .unwrap_or(0),
        None => 0,
    }
}

pub fn count_query(records: &[Record], with_entries: bool) -> ExternResult<()> {
    let (mut host_n, mut host_b) = (0u64, 0u64);
    if with_entries {
        // What the host loaded: every entry on the chain (measured, not counted twice).
        for r in query(ChainQueryFilter::new().include_entries(true))? {
            if r.entry().as_option().is_some() {
                host_n += 1;
                host_b += entry_bytes(&r);
            }
        }
    }
    STATS.with(|s| {
        let mut s = s.borrow_mut();
        s.queries += 1;
        s.actions_returned += records.len() as u64;
        if with_entries {
            s.queries_with_entries += 1;
            s.host_entries_loaded += host_n;
            s.host_entry_bytes_loaded += host_b;
        }
        for r in records {
            if r.entry().as_option().is_some() {
                s.entries_returned += 1;
                s.entry_bytes_returned += entry_bytes(r);
            }
        }
    });
    Ok(())
}

pub fn count_get(record: Option<&Record>) {
    STATS.with(|s| {
        let mut s = s.borrow_mut();
        s.gets += 1;
        if let Some(r) = record {
            s.get_entry_bytes += entry_bytes(r);
        }
    });
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub enum Measure {
    ListSites,
    GetSite(SiteInput),
    ListRevisions(SiteInput),
    LoadRevision(LoadRevisionInput),
    Save(SaveRevisionInput),
    Restore(RestoreRevisionInput),
    GetAsset(GetAssetInput),
    PutAsset(PutAssetInput),
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct Measured {
    pub stats: IoStats,
    /// None if the operation succeeded, else its error text (benchmark only).
    pub error: Option<String>,
}

/// Run one operation and report what it read. Benchmark builds only.
#[hdk_extern]
pub fn io_measure(m: Measure) -> ExternResult<Measured> {
    STATS.with(|s| *s.borrow_mut() = IoStats::default());
    let r: Result<(), WasmError> = match m {
        Measure::ListSites => crate::drafts::list_sites(()).map(|_| ()),
        Measure::GetSite(i) => crate::drafts::get_site(i).map(|_| ()),
        Measure::ListRevisions(i) => crate::drafts::list_revisions(i).map(|_| ()),
        Measure::LoadRevision(i) => crate::drafts::load_revision(i).map(|_| ()),
        Measure::Save(i) => crate::drafts::save_revision(i).map(|_| ()),
        Measure::Restore(i) => crate::drafts::restore_revision(i).map(|_| ()),
        Measure::GetAsset(i) => crate::assets::get_asset(i).map(|_| ()),
        Measure::PutAsset(i) => crate::assets::put_asset(i).map(|_| ()),
    };
    Ok(Measured {
        stats: STATS.with(|s| s.borrow().clone()),
        error: r.err().map(|e| format!("{e:?}")),
    })
}
