//! Milestone 1 connectivity probe.
//!
//! `ping` is a read-only zome function used to prove a real round trip
//! (client -> conductor -> WASM -> client). It commits nothing to the source
//! chain and touches no integrity types, so it does not affect the DNA hash.

use hdk::prelude::*;

/// Maximum accepted `PingInput::message` length in bytes (UTF-8).
pub const MAX_PING_MESSAGE_BYTES: usize = 256;

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct PingInput {
    pub message: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct PingOutput {
    /// The message, echoed back unchanged.
    pub message: String,
    /// The calling cell's agent public key.
    pub agent_pub_key: AgentPubKey,
    /// Hash of the DNA this cell runs.
    pub dna_hash: DnaHash,
    /// Name of the DNA from its manifest.
    pub dna_name: String,
}

#[hdk_extern]
pub fn ping(input: PingInput) -> ExternResult<PingOutput> {
    if input.message.len() > MAX_PING_MESSAGE_BYTES {
        return Err(wasm_error!(WasmErrorInner::Guest(format!(
            "OVERSIZED: message must be at most {MAX_PING_MESSAGE_BYTES} bytes"
        ))));
    }
    let agent = agent_info()?;
    let dna = dna_info()?;
    Ok(PingOutput {
        message: input.message,
        agent_pub_key: agent.agent_initial_pubkey,
        dna_hash: dna.hash,
        dna_name: dna.name,
    })
}
