//! Image sniffing for AssetBlob validation: the media type comes from the file
//! signature (never from a filename or declaration), and dimensions/frame counts
//! come from the container headers. Nothing is decoded; every read is
//! bounds-checked, so malformed input yields an error, never a panic.
//!
//! The same rules are implemented in TypeScript (`shared/image-sniff.ts`) for the
//! launcher and browser; `ui/tests/fixtures/images/` exercises both.

use crate::entries::{MAX_IMAGE_FRAMES, MAX_IMAGE_PIXELS, MAX_IMAGE_SIDE};

pub const ALLOWED_MIME: [&str; 4] = ["image/png", "image/jpeg", "image/webp", "image/gif"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImageInfo {
    pub mime: &'static str,
    pub width: u32,
    pub height: u32,
    pub frames: u32,
}

fn u16be(b: &[u8], i: usize) -> Option<u32> {
    Some(u32::from(u16::from_be_bytes([*b.get(i)?, *b.get(i + 1)?])))
}
fn u16le(b: &[u8], i: usize) -> Option<u32> {
    Some(u32::from(u16::from_le_bytes([*b.get(i)?, *b.get(i + 1)?])))
}
fn u24le(b: &[u8], i: usize) -> Option<u32> {
    Some(
        u32::from(*b.get(i)?)
            | (u32::from(*b.get(i + 1)?) << 8)
            | (u32::from(*b.get(i + 2)?) << 16),
    )
}
fn u32be(b: &[u8], i: usize) -> Option<u32> {
    Some(u32::from_be_bytes([
        *b.get(i)?,
        *b.get(i + 1)?,
        *b.get(i + 2)?,
        *b.get(i + 3)?,
    ]))
}
fn u32le(b: &[u8], i: usize) -> Option<u32> {
    Some(u32::from_le_bytes([
        *b.get(i)?,
        *b.get(i + 1)?,
        *b.get(i + 2)?,
        *b.get(i + 3)?,
    ]))
}

fn png(b: &[u8]) -> Option<ImageInfo> {
    // Signature, then the first chunk must be IHDR (length 13).
    if b.get(..8)? != [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]
        || u32be(b, 8)? != 13
        || b.get(12..16)? != b"IHDR"
    {
        return None;
    }
    // Every chunk must lie inside the file, there must be image data, and the
    // file must end exactly at IEND (no truncation, no appended payload).
    let mut i = 8usize;
    let mut has_idat = false;
    loop {
        let len = u32be(b, i)? as usize;
        let kind = b.get(i + 4..i + 8)?;
        has_idat |= kind == b"IDAT";
        i = i.checked_add(12)?.checked_add(len)?;
        if i > b.len() {
            return None;
        }
        if kind == b"IEND" {
            if i != b.len() || !has_idat {
                return None;
            }
            break;
        }
    }
    Some(ImageInfo {
        mime: "image/png",
        width: u32be(b, 16)?,
        height: u32be(b, 20)?,
        frames: 1,
    })
}

/// Skip GIF data sub-blocks starting at `i`; returns the index after the terminator.
fn gif_skip_subblocks(b: &[u8], mut i: usize) -> Option<usize> {
    loop {
        let n = *b.get(i)? as usize;
        i += 1;
        if n == 0 {
            return Some(i);
        }
        i = i.checked_add(n)?;
        if i > b.len() {
            return None;
        }
    }
}

fn gif(b: &[u8]) -> Option<ImageInfo> {
    let sig = b.get(..6)?;
    if sig != b"GIF87a" && sig != b"GIF89a" {
        return None;
    }
    let (width, height) = (u16le(b, 6)?, u16le(b, 8)?);
    let packed = *b.get(10)?;
    let mut i = 13usize;
    if packed & 0x80 != 0 {
        i += 3 * (1usize << ((packed & 7) + 1));
    }
    let mut frames = 0u32;
    loop {
        match *b.get(i)? {
            0x2c => {
                // Image descriptor: frame size must also respect the limits.
                let (fw, fh) = (u16le(b, i + 5)?, u16le(b, i + 7)?);
                if fw > MAX_IMAGE_SIDE || fh > MAX_IMAGE_SIDE {
                    return None;
                }
                let p = *b.get(i + 9)?;
                i += 10;
                if p & 0x80 != 0 {
                    i += 3 * (1usize << ((p & 7) + 1));
                }
                b.get(i)?; // LZW minimum code size
                i = gif_skip_subblocks(b, i + 1)?;
                frames += 1;
                if frames > MAX_IMAGE_FRAMES {
                    return Some(ImageInfo {
                        mime: "image/gif",
                        width,
                        height,
                        frames,
                    });
                }
            }
            0x21 => {
                b.get(i + 1)?; // extension label
                i = gif_skip_subblocks(b, i + 2)?;
            }
            0x3b => {
                if i + 1 != b.len() {
                    return None;
                }
                break;
            }
            _ => return None,
        }
    }
    if frames == 0 {
        return None;
    }
    Some(ImageInfo {
        mime: "image/gif",
        width,
        height,
        frames,
    })
}

fn jpeg(b: &[u8]) -> Option<ImageInfo> {
    if b.get(..3)? != [0xff, 0xd8, 0xff] || !b.ends_with(&[0xff, 0xd9]) {
        return None;
    }
    let mut i = 2usize;
    loop {
        if *b.get(i)? != 0xff {
            return None;
        }
        while *b.get(i)? == 0xff {
            i += 1;
        }
        let m = *b.get(i)?;
        i += 1;
        match m {
            0x01 | 0xd0..=0xd7 => continue, // standalone markers
            0xd8..=0xda => return None,     // SOI again, EOI or SOS before any SOF
            _ => {}
        }
        let len = u16be(b, i)? as usize;
        if len < 2 {
            return None;
        }
        if matches!(m, 0xc0..=0xcf) && !matches!(m, 0xc4 | 0xc8 | 0xcc) {
            let height = u16be(b, i + 3)?;
            let width = u16be(b, i + 5)?;
            return Some(ImageInfo {
                mime: "image/jpeg",
                width,
                height,
                frames: 1,
            });
        }
        i = i.checked_add(len)?;
    }
}

fn webp(b: &[u8]) -> Option<ImageInfo> {
    if b.get(..4)? != b"RIFF" || b.get(8..12)? != b"WEBP" {
        return None;
    }
    let riff_end = (u32le(b, 4)? as usize).checked_add(8)?;
    if riff_end != b.len() {
        return None;
    }
    let b = &b[..riff_end];
    let first = b.get(12..16)?;
    let (width, height, animated) = match first {
        b"VP8 " => {
            if b.get(23..26)? != [0x9d, 0x01, 0x2a] {
                return None;
            }
            (u16le(b, 26)? & 0x3fff, u16le(b, 28)? & 0x3fff, false)
        }
        b"VP8L" => {
            if *b.get(20)? != 0x2f {
                return None;
            }
            let bits = u32le(b, 21)?;
            ((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1, false)
        }
        b"VP8X" => (
            u24le(b, 24)? + 1,
            u24le(b, 27)? + 1,
            *b.get(20)? & 0x02 != 0,
        ),
        _ => return None,
    };
    // Walk the chunks: they must tile the RIFF payload exactly; count frames.
    let mut i = 12usize;
    let mut frames = 0u32;
    while i < b.len() {
        let fourcc = b.get(i..i + 4)?;
        let size = u32le(b, i + 4)? as usize;
        if fourcc == b"ANMF" {
            frames += 1;
        }
        i = i.checked_add(8)?.checked_add(size)?.checked_add(size & 1)?;
        if i > b.len() {
            return None;
        }
    }
    let frames = if animated { frames } else { 1 };
    if frames == 0 {
        return None;
    }
    Some(ImageInfo {
        mime: "image/webp",
        width,
        height,
        frames,
    })
}

/// Identify an allowed image from its bytes and check the resource limits.
pub fn sniff(bytes: &[u8]) -> Result<ImageInfo, String> {
    let info = png(bytes)
        .or_else(|| jpeg(bytes))
        .or_else(|| gif(bytes))
        .or_else(|| webp(bytes))
        .ok_or_else(|| "not a valid PNG, JPEG, WebP or GIF image".to_string())?;
    if info.width == 0
        || info.height == 0
        || info.width > MAX_IMAGE_SIDE
        || info.height > MAX_IMAGE_SIDE
    {
        return Err(format!(
            "image dimensions must be 1-{MAX_IMAGE_SIDE} pixels per side"
        ));
    }
    if u64::from(info.width) * u64::from(info.height) > MAX_IMAGE_PIXELS {
        return Err("image has too many pixels".into());
    }
    if info.frames > MAX_IMAGE_FRAMES {
        return Err(format!(
            "animated images may have at most {MAX_IMAGE_FRAMES} frames"
        ));
    }
    Ok(info)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png_bytes(w: u32, h: u32) -> Vec<u8> {
        let mut v = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
        v.extend_from_slice(b"IHDR");
        v.extend_from_slice(&w.to_be_bytes());
        v.extend_from_slice(&h.to_be_bytes());
        v.extend_from_slice(&[8, 6, 0, 0, 0, 0, 0, 0, 0]);
        v.extend_from_slice(&[0, 0, 0, 1]);
        v.extend_from_slice(b"IDAT");
        v.extend_from_slice(&[0, 0, 0, 0, 0]);
        v.extend_from_slice(&[0, 0, 0, 0]);
        v.extend_from_slice(b"IEND");
        v.extend_from_slice(&[0, 0, 0, 0]);
        v
    }

    #[test]
    fn rejects_truncated_files_and_appended_payloads() {
        let p = png_bytes(4, 4);
        assert!(sniff(&p).is_ok());
        assert!(sniff(&p[..40]).is_err(), "truncated after IHDR");
        let mut polyglot = p.clone();
        polyglot.extend_from_slice(b"<script>alert(1)</script>");
        assert!(sniff(&polyglot).is_err(), "data after IEND");
        let mut no_idat = p[..33].to_vec();
        no_idat.extend_from_slice(&p[p.len() - 12..]);
        assert!(sniff(&no_idat).is_err(), "no image data");
    }

    #[test]
    fn png_dimensions_and_limits() {
        assert_eq!(
            sniff(&png_bytes(640, 480)).unwrap(),
            ImageInfo {
                mime: "image/png",
                width: 640,
                height: 480,
                frames: 1
            }
        );
        assert!(sniff(&png_bytes(0, 10)).is_err());
        assert!(sniff(&png_bytes(8193, 10)).is_err());
        assert!(
            sniff(&png_bytes(8192, 8192)).is_err(),
            "64 MP exceeds the pixel limit"
        );
    }

    #[test]
    fn rejects_svg_html_and_truncation() {
        assert!(sniff(b"<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>").is_err());
        assert!(sniff(b"<!doctype html><script>alert(1)</script>").is_err());
        assert!(sniff(&png_bytes(10, 10)[..20]).is_err());
        assert!(sniff(&[0xff, 0xd8, 0xff]).is_err());
        assert!(sniff(b"GIF89a").is_err());
        assert!(sniff(b"RIFF\x04\0\0\0WEBP").is_err());
        assert!(sniff(&[]).is_err());
    }

    #[test]
    fn gif_frames_are_counted() {
        let mut g = b"GIF89a".to_vec();
        g.extend_from_slice(&[2, 0, 3, 0, 0, 0, 0]);
        for _ in 0..3 {
            g.extend_from_slice(&[0x2c, 0, 0, 0, 0, 2, 0, 3, 0, 0, 2, 1, 0x44, 0]);
        }
        g.push(0x3b);
        assert_eq!(
            sniff(&g).unwrap(),
            ImageInfo {
                mime: "image/gif",
                width: 2,
                height: 3,
                frames: 3
            }
        );
    }

    #[test]
    fn jpeg_sof_after_app_segment() {
        let mut j = vec![0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0];
        j.extend_from_slice(&[0xff, 0xc0, 0, 11, 8, 0, 20, 0, 30, 1, 1, 0x11, 0]);
        j.extend_from_slice(&[0xff, 0xd9]);
        assert_eq!(
            sniff(&j).unwrap(),
            ImageInfo {
                mime: "image/jpeg",
                width: 30,
                height: 20,
                frames: 1
            }
        );
    }

    #[test]
    fn webp_lossless_dimensions() {
        let mut w = b"RIFF".to_vec();
        w.extend_from_slice(&18u32.to_le_bytes());
        w.extend_from_slice(b"WEBPVP8L");
        w.extend_from_slice(&5u32.to_le_bytes());
        let bits: u32 = (9) | (4 << 14);
        w.push(0x2f);
        w.extend_from_slice(&bits.to_le_bytes());
        w.push(0); // padding to even size
        assert_eq!(
            sniff(&w).unwrap(),
            ImageInfo {
                mime: "image/webp",
                width: 10,
                height: 5,
                frames: 1
            }
        );
    }
}
