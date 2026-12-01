//! The owner's private image repository (AssetBlob), deduplicated per owner.
//!
//! Each AssetBlob includes the owner's random AssetSalt, so its (public) entry
//! hash cannot be predicted by peers who know the image, while identical images
//! from the same owner produce the same entry hash. `put_asset` finds an
//! existing copy by entry hash without loading any image bytes.

use crate::chain::{fail, Own};
use hdk::prelude::*;
use sha2::{Digest, Sha256};
use site_builder_integrity::image::{sniff, ALLOWED_MIME};
use site_builder_integrity::*;

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct PutAssetInput {
    /// Declared type; must match the sniffed signature.
    pub mime: String,
    /// Client-computed SHA-256 (verified here and in integrity).
    #[serde(with = "serde_bytes")]
    pub sha256: Vec<u8>,
    #[serde(with = "serde_bytes")]
    pub data: Vec<u8>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct AssetMeta {
    pub blob: ActionHash,
    #[serde(with = "serde_bytes")]
    pub sha256: Vec<u8>,
    pub mime: String,
    pub width: u32,
    pub height: u32,
    pub bytes: u32,
    /// True when an identical image was already stored (nothing was written).
    pub deduplicated: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct GetAssetInput {
    pub blob: ActionHash,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct AssetData {
    pub meta: AssetMeta,
    #[serde(with = "serde_bytes")]
    pub data: Vec<u8>,
}

fn meta(blob: ActionHash, b: &AssetBlob, deduplicated: bool) -> AssetMeta {
    AssetMeta {
        blob,
        sha256: b.sha256.to_vec(),
        mime: b.mime.clone(),
        width: b.width,
        height: b.height,
        bytes: b.data.len() as u32,
        deduplicated,
    }
}

/// The owner's salt, created on first use (in the same atomic call as the blob).
fn owner_salt(own: &Own) -> ExternResult<([u8; 32], bool)> {
    if let Some(a) = own.of_type(UnitEntryTypes::AssetSalt)?.first() {
        let s: AssetSalt = own.fetch(a)?;
        return Ok((s.salt, false));
    }
    let bytes = random_bytes(32)?;
    let mut salt = [0u8; 32];
    salt.copy_from_slice(bytes.as_ref());
    create_entry(EntryTypes::AssetSalt(AssetSalt {
        schema_version: SCHEMA_VERSION,
        salt,
    }))?;
    Ok((salt, true))
}

#[hdk_extern]
pub fn put_asset(input: PutAssetInput) -> ExternResult<AssetMeta> {
    if input.data.is_empty() || input.data.len() > MAX_ASSET_BYTES {
        return fail(
            "OVERSIZED",
            format!("assets must be 1-{MAX_ASSET_BYTES} bytes"),
        );
    }
    if !ALLOWED_MIME.contains(&input.mime.as_str()) {
        return fail(
            "UNSUPPORTED_MEDIA",
            "only PNG, JPEG, WebP and GIF images are supported",
        );
    }
    let digest: [u8; 32] = Sha256::digest(&input.data).into();
    if input.sha256.as_slice() != digest {
        return fail("INVALID", "SHA-256 does not match the bytes");
    }
    let info = match sniff(&input.data) {
        Ok(i) => i,
        Err(e) => return fail("UNSUPPORTED_MEDIA", e),
    };
    if info.mime != input.mime {
        return fail(
            "UNSUPPORTED_MEDIA",
            "declared media type does not match the file signature",
        );
    }
    let own = Own::load()?;
    let (salt, new_salt) = owner_salt(&own)?;
    let blob = AssetBlob {
        schema_version: SCHEMA_VERSION,
        sha256: digest,
        mime: input.mime,
        width: info.width,
        height: info.height,
        salt,
        data: input.data,
    };
    if !new_salt {
        let eh = hash_entry(&blob)?;
        // Deduplication from action metadata alone: the salted entry hash is
        // in every action, so no image bytes are loaded.
        if let Some(existing) = own
            .of_type(UnitEntryTypes::AssetBlob)?
            .into_iter()
            .find(|r| r.action().entry_hash() == Some(&eh))
        {
            return Ok(meta(existing.action_address().clone(), &blob, true));
        }
    }
    let hash = create_entry(EntryTypes::AssetBlob(blob.clone()))?;
    Ok(meta(hash, &blob, false))
}

#[hdk_extern]
pub fn get_asset(input: GetAssetInput) -> ExternResult<AssetData> {
    match Own::load()?.get::<AssetBlob>(UnitEntryTypes::AssetBlob, &input.blob)? {
        Some((_, b)) => Ok(AssetData {
            meta: meta(input.blob, &b, false),
            data: b.data,
        }),
        None => fail("NOT_FOUND", "image not found in this agent's repository"),
    }
}
