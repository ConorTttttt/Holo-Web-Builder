//! Own-source-chain access. The production coordinator never reads from the
//! network: every lookup is a `query` of the caller's own chain, so another
//! agent's action hashes resolve to NOT_FOUND even if gossip delivered their
//! (content-free) actions to this node.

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

fn entry_type(t: UnitEntryTypes) -> ExternResult<EntryType> {
    EntryType::try_from(t)
}

/// All records of one of our entry types on this agent's chain, oldest first.
pub fn records_of(t: UnitEntryTypes, include_entries: bool) -> ExternResult<Vec<Record>> {
    query(
        ChainQueryFilter::new()
            .entry_type(entry_type(t)?)
            .include_entries(include_entries)
            .ascending(),
    )
}

/// Records of type `t` whose entry hash is `eh` (content loaded for those only).
pub fn records_with_entry(t: UnitEntryTypes, eh: EntryHash) -> ExternResult<Vec<Record>> {
    query(
        ChainQueryFilter::new()
            .entry_type(entry_type(t)?)
            .entry_hashes([eh].into_iter().collect())
            .include_entries(true),
    )
}

/// The caller's own record `hash` of type `t`, with its content, or None.
/// Two cheap queries: actions only (to find the entry hash), then that entry.
pub fn own_record(t: UnitEntryTypes, hash: &ActionHash) -> ExternResult<Option<Record>> {
    let Some(eh) = records_of(t, false)?
        .into_iter()
        .find(|r| r.action_address() == hash)
        .and_then(|r| r.action().entry_hash().cloned())
    else {
        return Ok(None);
    };
    Ok(records_with_entry(t, eh)?
        .into_iter()
        .find(|r| r.action_address() == hash))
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
