//! OpenWeb Studio coordinator zome. Coordinator code does not affect the DNA hash.
//!
//! Every function the development launcher may call is listed in its session
//! capability grant (`scripts/launcher/holochain-runtime.ts`) and has a typed,
//! input-validating launcher endpoint. There is no generic zome-call endpoint.
use hdk::prelude::*;

pub mod assets;
pub mod chain;
pub mod drafts;
#[cfg(feature = "io-stats")]
pub mod io;
pub mod runtime;

/// No setup work: nothing is committed until the owner creates or saves something.
#[hdk_extern]
pub fn init() -> ExternResult<InitCallbackResult> {
    Ok(InitCallbackResult::Pass)
}
