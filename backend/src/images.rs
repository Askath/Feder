use crate::{AppError, document};
use base64::prelude::*;
use image::{ImageFormat, ImageReader};
use markdown::{ParseOptions, mdast::Node, to_mdast};
use regex::Regex;
use sqlx::PgConnection;
use std::sync::LazyLock;
use std::{
    collections::{HashMap, HashSet},
    io::{Cursor, Read},
};
use tokio::sync::Semaphore;

pub struct Upload {
    pub bytes: Vec<u8>,
    pub mime: &'static str,
}

pub async fn decode(encoded: String) -> Result<Upload, AppError> {
    static SLOTS: Semaphore = Semaphore::const_new(2);
    let permit = SLOTS.acquire().await.map_err(|_| AppError::Unavailable)?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        validate(&encoded).ok_or(AppError::Invalid)
    })
    .await
    .map_err(|_| AppError::Unavailable)?
}

fn validate(encoded: &str) -> Option<Upload> {
    let bytes = BASE64_STANDARD.decode(encoded).ok()?;
    if bytes.len() > 20 * 1024 * 1024 {
        return None;
    }
    let format = image::guess_format(&bytes).ok()?;
    let mime = match format {
        ImageFormat::Jpeg if bytes.ends_with(&[255, 217]) => "image/jpeg",
        ImageFormat::Png => "image/png",
        _ => return None,
    };
    let reader = || ImageReader::with_format(Cursor::new(&bytes), format);
    let (w, h) = reader().into_dimensions().ok()?;
    if w == 0 || h == 0 || w.checked_mul(h)? > 16_000_000 {
        return None;
    }
    if format == ImageFormat::Png {
        check_png(&bytes, w, h)?;
    }
    let mut limits = image::Limits::default();
    limits.max_alloc = Some(256 * 1024 * 1024);
    let mut decoder = reader();
    decoder.limits(limits);
    decoder.decode().ok()?;
    Some(Upload { bytes, mime })
}

// Decoders may ignore ancillary CRCs, trailing chunks or excess inflated data.
fn check_png(bytes: &[u8], w: u32, h: u32) -> Option<()> {
    let mut chunks = bytes.get(8..)?;
    let mut compressed = Vec::new();
    let mut ended = false;
    loop {
        let size = u32::from_be_bytes(chunks.get(..4)?.try_into().ok()?) as usize;
        let chunk = chunks.get(4..8 + size)?;
        if crc32fast::hash(chunk)
            != u32::from_be_bytes(chunks.get(8 + size..12 + size)?.try_into().ok()?)
        {
            return None;
        }
        let kind = &chunk[..4];
        if !kind.iter().all(u8::is_ascii_alphabetic) || !kind[2].is_ascii_uppercase() {
            return None;
        }
        match kind {
            b"IHDR" if chunks.len() != bytes.len() - 8 || size != 13 => return None,
            b"IDAT" if ended => return None,
            b"IDAT" => compressed.extend_from_slice(&chunk[4..]),
            b"IEND" if size == 0 && chunks.len() == 12 => break,
            b"IEND" => return None,
            _ if !compressed.is_empty() => ended = true,
            _ => {}
        }
        chunks = &chunks[12 + size..];
    }
    let channels = match bytes[25] {
        0 | 3 => 1,
        2 => 3,
        4 => 2,
        6 => 4,
        _ => return None,
    };
    let bits = channels * u64::from(bytes[24]);
    let passes: &[(u32, u32, u32, u32)] = if bytes[28] == 0 {
        &[(0, 0, 1, 1)]
    } else {
        &[
            (0, 0, 8, 8),
            (4, 0, 8, 8),
            (0, 4, 4, 8),
            (2, 0, 4, 4),
            (0, 2, 2, 4),
            (1, 0, 2, 2),
            (0, 1, 1, 2),
        ]
    };
    let mut expected = 0;
    for &(x, y, dx, dy) in passes {
        if w > x && h > y {
            let width = u64::from((w - x).div_ceil(dx));
            expected += u64::from((h - y).div_ceil(dy)) * (1 + (width * bits).div_ceil(8))
        }
    }
    let mut z = flate2::bufread::ZlibDecoder::new(&compressed[..]);
    let actual = std::io::copy(&mut z.by_ref().take(expected + 1), &mut std::io::sink()).ok()?;
    (actual == expected && z.total_in() == compressed.len() as u64).then_some(())
}

pub async fn rewrite(
    db: &mut PgConnection,
    source: &str,
    markdown: &mut String,
) -> Result<Vec<(String, String)>, AppError> {
    let body = document::body(markdown);
    let offset = markdown.len() - body.len();
    let tree = to_mdast(body, &ParseOptions::gfm()).map_err(|_| AppError::Invalid)?;
    let mut stack = vec![&tree];
    let mut definitions = HashMap::new();
    let mut refs = HashSet::new();
    let mut targets = vec![];
    while let Some(node) = stack.pop() {
        match node {
            Node::Image(img) => targets.push((node, img.url.as_str())),
            Node::ImageReference(img) => {
                refs.insert(&img.identifier);
            }
            Node::Definition(def) => {
                definitions
                    .entry(&def.identifier)
                    .or_insert((node, def.url.as_str()));
            }
            _ => {}
        }
        if let Some(children) = node.children() {
            stack.extend(children.iter().rev())
        }
    }
    targets.extend(refs.iter().filter_map(|key| definitions.get(key).copied()));
    let mut spans = vec![];
    for (node, url) in targets {
        let Some(id) = url.strip_prefix("attachment/") else {
            continue;
        };
        if id.len() != 36 || uuid::Uuid::try_parse(id).is_err() {
            continue;
        }
        let pos = node.position().ok_or(AppError::Invalid)?;
        let raw = &body[pos.start.offset..pos.end.offset];
        // The AST resolves escapes and entities. Locate the original destination
        // before its optional title, preserving angle brackets and source spelling elsewhere.
        static DESTINATION: LazyLock<Regex> = LazyLock::new(|| {
            Regex::new(
            r#"(?s)\][(:]\s*<?([^\s<>()]+)>?(?:\s+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^)\\])*\)))?\s*\)?\z"#
        ).unwrap()
        });
        if let Some(dest) = DESTINATION.captures(raw).and_then(|c| c.get(1)) {
            let at = offset + pos.start.offset;
            spans.push((at + dest.start(), at + dest.end(), id.to_owned()));
        }
    }
    let ids = spans.iter().map(|s| s.2.clone()).collect::<Vec<_>>();
    let owned = sqlx::query_file_scalar!("queries/images/owned.sql", source, &ids)
        .fetch_all(db)
        .await?;
    let replacements: HashMap<_, _> = owned
        .into_iter()
        .map(|old| (old, uuid::Uuid::new_v4().to_string()))
        .collect();
    spans.sort_by_key(|s| s.0);
    for (start, end, id) in spans.into_iter().rev() {
        if let Some(new) = replacements.get(&id) {
            markdown.replace_range(start..end, &format!("attachment/{new}"))
        }
    }
    Ok(replacements.into_iter().collect())
}
