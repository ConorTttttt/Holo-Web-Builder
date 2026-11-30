//! Private entry types (ADR 0010). Every field change here changes the DNA hash.

use hdi::prelude::*;

/// The only schema version this integrity zome accepts for every entry type.
pub const SCHEMA_VERSION: u16 = 1;
/// Provisional draft-revision limit: encoded project JSON bytes (256 KiB).
pub const MAX_PROJECT_JSON_BYTES: usize = 256 * 1024;
/// Provisional individual asset limit (1 MiB).
pub const MAX_ASSET_BYTES: usize = 1024 * 1024;
/// Website names: 1..=120 Unicode scalar values.
pub const MAX_NAME_CHARS: usize = 120;
/// Distinct assets one revision may reference.
pub const MAX_ASSETS_PER_REVISION: usize = 200;
/// Image limits (header-declared dimensions; resource-consumption guard).
pub const MAX_IMAGE_SIDE: u32 = 8192;
pub const MAX_IMAGE_PIXELS: u64 = 32 * 1024 * 1024;
pub const MAX_IMAGE_FRAMES: u32 = 500;

/// Stable private identity of one website.
#[hdk_entry_helper]
#[derive(Clone, PartialEq)]
pub struct SiteDraft {
    pub schema_version: u16,
    /// UUID v4, lowercase, chosen by the client so `create_site` is idempotent.
    pub site_id: String,
    /// Name at creation. Later names live in `DraftRevision::name`.
    pub name: String,
}

/// Maps one image digest used in a revision to the AssetBlob that stores it.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct AssetLink {
    #[serde(with = "serde_bytes")]
    pub sha256: [u8; 32],
    pub blob: ActionHash,
}

/// One immutable saved state of a website.
#[hdk_entry_helper]
#[derive(Clone, PartialEq)]
pub struct DraftRevision {
    pub schema_version: u16,
    /// Create-action hash of the SiteDraft (same author).
    pub site: ActionHash,
    /// Previous latest revision of the same site; `None` only for the first.
    pub parent: Option<ActionHash>,
    pub name: String,
    /// Validated `openweb-project/1` JSON (no image bytes).
    pub project_json: String,
    /// Sorted by digest, unique; exactly the digests referenced by `data-asset`.
    pub assets: Vec<AssetLink>,
    /// Set when this revision restores the content of an earlier one.
    pub restored_from: Option<ActionHash>,
    /// Client idempotency key: 128 random bits, base64url (22 characters).
    pub op_id: String,
}

/// One image in the owner's private asset repository.
#[hdk_entry_helper]
#[derive(Clone, PartialEq)]
pub struct AssetBlob {
    pub schema_version: u16,
    #[serde(with = "serde_bytes")]
    pub sha256: [u8; 32],
    /// Sniffed from the bytes; must equal the declared type.
    pub mime: String,
    pub width: u32,
    pub height: u32,
    /// The owner's AssetSalt: makes the public entry hash unguessable by peers.
    #[serde(with = "serde_bytes")]
    pub salt: [u8; 32],
    #[serde(with = "serde_bytes")]
    pub data: Vec<u8>,
}

/// Random value private to the owner (see ADR 0010, fact 3).
#[hdk_entry_helper]
#[derive(Clone, PartialEq)]
pub struct AssetSalt {
    pub schema_version: u16,
    #[serde(with = "serde_bytes")]
    pub salt: [u8; 32],
}

pub fn hex(bytes: &[u8]) -> String {
    const H: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        s.push(H[(b >> 4) as usize] as char);
        s.push(H[(b & 15) as usize] as char);
    }
    s
}

/// Characters never allowed in names: C0/C1 controls, bidi controls, zero-width and
/// other invisible characters (mirrors `ui/src/project/values.ts`).
pub fn is_unsafe_text_char(c: char) -> bool {
    let u = c as u32;
    matches!(u,
        0x0000..=0x001f | 0x007f..=0x009f | 0x061c | 0x115f..=0x1160 | 0x17b4..=0x17b5
        | 0x180e | 0x200b..=0x200f | 0x2028..=0x202e | 0x2060..=0x206f | 0xfeff | 0xfff9..=0xfffb)
}

pub fn check_name(name: &str) -> Result<(), String> {
    let n = name.chars().count();
    if n == 0 || n > MAX_NAME_CHARS || name.trim().is_empty() {
        return Err(format!("name must be 1-{MAX_NAME_CHARS} characters"));
    }
    if name.chars().any(is_unsafe_text_char) {
        return Err("name contains control or invisible characters".into());
    }
    Ok(())
}

/// Lowercase UUID v4: 8-4-4-4-12 hex, version nibble 4, variant 8/9/a/b.
pub fn check_site_id(id: &str) -> Result<(), String> {
    let b = id.as_bytes();
    let ok = b.len() == 36
        && b.iter().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => *c == b'-',
            _ => c.is_ascii_digit() || (b'a'..=b'f').contains(c),
        })
        && b[14] == b'4'
        && matches!(b[19], b'8' | b'9' | b'a' | b'b');
    if ok {
        Ok(())
    } else {
        Err("site_id must be a lowercase UUID v4".into())
    }
}

pub fn check_op_id(id: &str) -> Result<(), String> {
    if id.len() == 22
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
    {
        Ok(())
    } else {
        Err("op_id must be 22 base64url characters".into())
    }
}
