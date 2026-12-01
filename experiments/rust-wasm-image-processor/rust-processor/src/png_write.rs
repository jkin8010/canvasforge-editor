//! E5-METADATA-04：PNG 元数据编辑写回（tEXt / gAMA / pHYs）。
//!
//! 契约：
//! - 只修改元数据 chunk，IHDR 与 IDAT 逐字节复制（不重新编码像素）；
//! - 其它 ancillary chunk（iCCP/eXIf/未知 safe-to-copy 等）原样保留；
//! - 新 chunk 统一插入 IHDR 之后、其它源 chunk 之前（保证 gAMA 在 PLTE/IDAT 前），
//!   每个新 chunk 重新计算 CRC；
//! - 源 PNG 先用 `png_meta::parse_chunks` 校验签名/CRC/结构；坏源结构化拒绝；
//! - 无实际变化时返回原字节（changed=false），保证幂等。

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::png_meta::{self, encode_chunk, parse_chunks, PngChunkInfo};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextEdit {
    pub op: String,
    pub keyword: String,
    #[serde(default)]
    pub text: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PhysEdit {
    pub x: u32,
    pub y: u32,
    pub unit: u8,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PngMetadataEdits {
    #[serde(default)]
    pub text: Vec<TextEdit>,
    #[serde(default)]
    pub gamma: Option<f64>,
    #[serde(default)]
    pub phys: Option<PhysEdit>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PngWriteSuccess {
    pub ok: bool,
    pub changed: bool,
    pub bytes_base64: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PngWriteErrorBody {
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PngWriteError {
    pub ok: bool,
    pub error: PngWriteErrorBody,
}

fn failure(code: &str, message: impl Into<String>) -> String {
    serde_json::to_string(&PngWriteError {
        ok: false,
        error: PngWriteErrorBody { code: code.to_string(), message: message.into() },
    }).expect("png write error serialization")
}

fn latin1(value: &str, field: &str) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::with_capacity(value.len());
    for character in value.chars() {
        let code = u32::from(character);
        if code > 0xFF {
            return Err(format!("{field} must be Latin-1 (character U+{code:04X} is not representable)"));
        }
        bytes.push(code as u8);
    }
    Ok(bytes)
}

fn validate_keyword(keyword: &str) -> Result<Vec<u8>, String> {
    let bytes = latin1(keyword, "keyword")?;
    if bytes.is_empty() || bytes.len() > 79 {
        return Err("keyword must be 1–79 Latin-1 bytes".to_string());
    }
    if bytes.contains(&0) {
        return Err("keyword must not contain NUL".to_string());
    }
    Ok(bytes)
}

fn parse_text_keyword(data: &[u8]) -> Option<Vec<u8>> {
    let end = data.iter().position(|byte| *byte == 0)?;
    Some(data[..end].to_vec())
}

fn existing_u32(chunks: &[PngChunkInfo], source: &[u8], chunk_type: &str, at: usize) -> Option<u32> {
    let chunk = chunks.iter().find(|chunk| chunk.chunk_type == chunk_type)?;
    let start = chunk.offset as usize + 8;
    let data = &source[start..start + chunk.length as usize];
    data.get(at..at + 4).map(|slice| u32::from_be_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

fn gamma_to_u32(gamma: f64) -> Result<u32, String> {
    // PNG gAMA 存储 image gamma × 100000；inspector 以 u32/100000 显示，保证编辑回读一致。
    if !gamma.is_finite() || gamma < 0.00001 || gamma > 1000.0 {
        return Err("gamma must be a finite value in [0.00001, 1000]".to_string());
    }
    let value = (gamma * 100_000.0).round();
    if value < 1.0 || value > f64::from(u32::MAX) {
        return Err("gamma is outside the PNG gAMA range".to_string());
    }
    Ok(value as u32)
}

fn phys_data(edit: &PhysEdit) -> Result<[u8; 9], String> {
    if edit.unit > 1 {
        return Err("pHYs unit must be 0 or 1".to_string());
    }
    let mut data = [0u8; 9];
    data[..4].copy_from_slice(&edit.x.to_be_bytes());
    data[4..8].copy_from_slice(&edit.y.to_be_bytes());
    data[8] = edit.unit;
    Ok(data)
}

/// 写入元数据；成功/失败均为结构化 JSON。
pub fn png_set_metadata_json(source: &[u8], edits_json: &str) -> String {
    let edits: PngMetadataEdits = match serde_json::from_str(edits_json) {
        Ok(edits) => edits,
        Err(error) => return failure("INVALID_EDITS", format!("edits JSON is invalid: {error}")),
    };
    if !source.starts_with(&png_meta::PNG_SIGNATURE) {
        return failure("NOT_PNG", "source is not a PNG");
    }
    let chunks = match parse_chunks(source) {
        Ok(chunks) => chunks,
        Err(error) => return failure(error.code, error.message),
    };
    let mut set_text: Vec<(Vec<u8>, Vec<u8>)> = Vec::new();
    let mut remove_text: Vec<Vec<u8>> = Vec::new();
    for edit in &edits.text {
        let keyword = match validate_keyword(&edit.keyword) {
            Ok(keyword) => keyword,
            Err(message) => return failure("INVALID_KEYWORD", message),
        };
        match edit.op.as_str() {
            "set" => {
                let text = match edit.text.as_deref() {
                    Some(text) => text,
                    None => return failure("INVALID_VALUE", "text set requires a text value"),
                };
                let text_bytes = match latin1(text, "text") {
                    Ok(bytes) => bytes,
                    Err(message) => return failure("INVALID_TEXT", message),
                };
                if text_bytes.contains(&0) {
                    return failure("INVALID_TEXT", "text must not contain NUL");
                }
                set_text.push((keyword, text_bytes));
            }
            "remove" => remove_text.push(keyword),
            other => return failure("INVALID_EDITS", format!("unsupported text op: {other}")),
        }
    }
    let gamma_value = match edits.gamma {
        Some(gamma) => match gamma_to_u32(gamma) {
            Ok(value) => Some(value),
            Err(message) => return failure("INVALID_VALUE", message),
        },
        None => None,
    };
    let phys_value = match &edits.phys {
        Some(edit) => match phys_data(edit) {
            Ok(value) => Some(value),
            Err(message) => return failure("INVALID_VALUE", message),
        },
        None => None,
    };
    let existing_texts: Vec<(Vec<u8>, Vec<u8>)> = chunks.iter().filter(|chunk| chunk.chunk_type == "tEXt").filter_map(|chunk| {
        let start = chunk.offset as usize + 8;
        let data = &source[start..start + chunk.length as usize];
        parse_text_keyword(data).map(|keyword| (keyword, data.to_vec()))
    }).collect();
    let mut effective_set: Vec<(Vec<u8>, Vec<u8>)> = Vec::new();
    for (keyword, text) in set_text {
        let already_same = existing_texts.iter().any(|(existing, data)| {
            if existing != &keyword { return false; }
            let text_start = existing.len() + 1;
            data.len() > text_start && &data[text_start..] == text.as_slice()
        });
        if !already_same { effective_set.push((keyword, text)); }
    }
    let effective_remove: Vec<Vec<u8>> = remove_text.into_iter().filter(|keyword| {
        existing_texts.iter().any(|(existing, _)| existing == keyword)
    }).collect();
    let mut changed = !effective_set.is_empty() || !effective_remove.is_empty();
    let set_words: Vec<&[u8]> = effective_set.iter().map(|(keyword, _)| keyword.as_slice()).collect();
    let remove_words: Vec<&[u8]> = effective_remove.iter().map(Vec::as_slice).collect();
    let mut insert_chunks: Vec<Vec<u8>> = Vec::new();
    // Preserve/remove existing tEXt; replace semantics implemented by removing matching entries.
    for chunk in &chunks {
        if chunk.chunk_type == "tEXt" {
            let start = chunk.offset as usize + 8;
            let data = &source[start..start + chunk.length as usize];
            if let Some(keyword) = parse_text_keyword(data) {
                if set_words.iter().any(|word| *word == keyword.as_slice()) || remove_words.iter().any(|word| *word == keyword.as_slice()) {
                    changed = true;
                    continue;
                }
            }
        }
        if chunk.chunk_type == "gAMA" {
            if let Some(value) = gamma_value {
                if existing_u32(&chunks, source, "gAMA", 0) != Some(value) {
                    changed = true;
                    continue;
                }
                continue;
            }
        }
        if chunk.chunk_type == "pHYs" {
            if let Some(value) = phys_value {
                let start = chunk.offset as usize + 8;
                if source.get(start..start + 9) != Some(value.as_slice()) {
                    changed = true;
                    continue;
                }
                continue;
            }
        }
        if chunk.chunk_type == "IHDR" { continue; }
        if chunk.chunk_type == "IEND" { continue; }
        // 其余 chunk 原样保留（IDAT 也保持原字节）。
        insert_chunks.push(source[chunk.offset as usize..chunk.offset as usize + 12 + chunk.length as usize].to_vec());
    }
    let mut prepend: Vec<Vec<u8>> = Vec::new();
    for (keyword, text) in &effective_set {
        let mut data = keyword.clone();
        data.push(0);
        data.extend_from_slice(text);
        prepend.push(encode_chunk(b"tEXt", &data));
    }
    if let Some(value) = gamma_value {
        if existing_u32(&chunks, source, "gAMA", 0) != Some(value) || !chunks.iter().any(|chunk| chunk.chunk_type == "gAMA") {
            prepend.push(encode_chunk(b"gAMA", &value.to_be_bytes()));
            changed = true;
        }
    }
    if let Some(value) = phys_value {
        let already = chunks.iter().find(|chunk| chunk.chunk_type == "pHYs").map(|chunk| {
            let start = chunk.offset as usize + 8;
            source.get(start..start + 9) == Some(value.as_slice())
        }).unwrap_or(false);
        if !already || !chunks.iter().any(|chunk| chunk.chunk_type == "pHYs") {
            prepend.push(encode_chunk(b"pHYs", &value));
            changed = true;
        }
    }
    if !changed {
        return serde_json::to_string(&PngWriteSuccess { ok: true, changed: false, bytes_base64: BASE64.encode(source) }).expect("png write serialization");
    }
    let ihdr = &chunks[0];
    let ihdr_end = ihdr.offset as usize + 12 + ihdr.length as usize;
    let mut output = Vec::with_capacity(source.len() + prepend.iter().map(Vec::len).sum::<usize>());
    output.extend_from_slice(&png_meta::PNG_SIGNATURE);
    output.extend_from_slice(&source[ihdr.offset as usize..ihdr_end]);
    for chunk in &prepend { output.extend_from_slice(chunk); }
    for chunk in &insert_chunks { output.extend_from_slice(chunk); }
    output.extend_from_slice(&encode_chunk(b"IEND", b""));
    // 复检：新输出必须 chunk/CRC 合法，否则按内部错误拒绝（不静默写坏文件）。
    if let Err(error) = parse_chunks(&output) {
        return failure("WRITE_FAILED", format!("written PNG is invalid: {}", error.message));
    }
    serde_json::to_string(&PngWriteSuccess { ok: true, changed: true, bytes_base64: BASE64.encode(output) }).expect("png write serialization")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::png_meta::parse_metadata;
    use image::{ImageBuffer, Rgba};
    use std::io::Cursor;

    fn base_png(width: u32, height: u32, pixels: &[[u8; 4]]) -> Vec<u8> {
        let image: ImageBuffer<Rgba<u8>, Vec<u8>> = ImageBuffer::from_raw(width, height, pixels.concat()).expect("fixture");
        let mut bytes = Cursor::new(Vec::new());
        image.write_to(&mut bytes, image::ImageFormat::Png).expect("encode");
        bytes.into_inner()
    }

    fn insert(source: &[u8], chunks: &[(&[u8; 4], Vec<u8>)]) -> Vec<u8> {
        let parsed = parse_chunks(source).expect("valid base");
        let mut output = png_meta::PNG_SIGNATURE.to_vec();
        output.extend_from_slice(&source[parsed[0].offset as usize..(parsed[0].offset as usize + 12 + parsed[0].length as usize)]);
        for (chunk_type, data) in chunks { output.extend_from_slice(&encode_chunk(chunk_type, data)); }
        for chunk in parsed.iter().skip(1) {
            let start = chunk.offset as usize;
            output.extend_from_slice(&source[start..start + 12 + chunk.length as usize]);
        }
        output
    }

    fn decorated_png() -> (Vec<u8>, Vec<[u8; 4]>) {
        let pixels = vec![[224, 32, 32, 255], [0, 0, 0, 0]];
        let source = insert(&base_png(2, 1, &pixels), &[
            (b"tEXt", b"Author\0CanvasForge".to_vec()),
            (b"tEXt", b"Comment\0old".to_vec()),
            (b"gAMA", 45455u32.to_be_bytes().to_vec()),
            (b"pHYs", [0, 0, 0x0b, 0x13, 0, 0, 0x0b, 0x13, 1].to_vec()),
            (b"iCCP", {
                let mut data = b"Profile\0\0".to_vec();
                let mut encoder = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
                std::io::Write::write_all(&mut encoder, b"icc-profile-bytes").unwrap();
                data.extend_from_slice(&encoder.finish().unwrap());
                data
            }),
            (b"eXIf", b"exif-bytes".to_vec()),
            (b"prVt", b"unknown-safe".to_vec()),
        ]);
        (source, pixels)
    }

    fn response(json: &str) -> serde_json::Value { serde_json::from_str(json).unwrap() }

    #[test]
    fn writes_tEXt_gamma_phys_and_preserves_pixels_and_other_chunks() {
        let (source, pixels) = decorated_png();
        let edits = json!({
            "text": [
                {"op": "set", "keyword": "Author", "text": "CanvasForge Edited"},
                {"op": "remove", "keyword": "Comment"},
                {"op": "set", "keyword": "Copyright", "text": "2026 CanvasForge"}
            ],
            "gamma": 0.5,
            "phys": {"x": 2000, "y": 2000, "unit": 1}
        }).to_string();
        let result = response(&png_set_metadata_json(&source, &edits));
        assert_eq!(result["ok"], true);
        assert_eq!(result["changed"], true);
        let output = BASE64.decode(result["bytesBase64"].as_str().unwrap()).unwrap();
        let metadata = parse_metadata(&output).expect("written metadata");
        let author = metadata.text.iter().find(|entry| entry.keyword == "Author").unwrap();
        assert_eq!(author.text, "CanvasForge Edited");
        assert!(metadata.text.iter().all(|entry| entry.keyword != "Comment"));
        assert!(metadata.text.iter().any(|entry| entry.keyword == "Copyright" && entry.text == "2026 CanvasForge"));
        assert_eq!(metadata.gamma, Some(0.5));
        assert_eq!(metadata.phys.as_ref().map(|phys| (phys.x, phys.y, phys.unit)), Some((2000, 2000, 1)));
        assert_eq!(metadata.iccp.as_ref().map(|iccp| iccp.name.as_str()), Some("Profile"));
        assert!(metadata.exif.is_some());
        let types: Vec<_> = metadata.chunks.iter().map(|chunk| chunk.chunk_type.as_str()).collect();
        assert!(types.contains(&"prVt"));
        assert!(metadata.chunks.iter().all(|chunk| chunk.valid));
        // IHDR/IDAT raw bytes unchanged.
        let original = parse_chunks(&source).unwrap();
        let written = parse_chunks(&output).unwrap();
        for kind in ["IHDR", "IDAT", "IEND"] {
            let a = original.iter().find(|chunk| chunk.chunk_type == kind).unwrap();
            let b = written.iter().find(|chunk| chunk.chunk_type == kind).unwrap();
            let slice = |chunks: &[PngChunkInfo], bytes: &[u8], chunk: &PngChunkInfo| bytes[chunk.offset as usize..chunk.offset as usize + 12 + chunk.length as usize].to_vec();
            assert_eq!(slice(&original, &source, a), slice(&written, &output, b), "{kind} changed");
        }
        // Pixel bytes unchanged.
        let decoded = image::load_from_memory(&output).unwrap().to_rgba8();
        assert_eq!(decoded.into_raw(), pixels.concat());
    }

    #[test]
    fn no_change_is_idempotent_and_returns_original_bytes() {
        let (source, _) = decorated_png();
        let edits = json!({
            "text": [{"op": "set", "keyword": "Author", "text": "CanvasForge"}],
            "gamma": 0.45455,
            "phys": {"x": 2835, "y": 2835, "unit": 1}
        }).to_string();
        let result = response(&png_set_metadata_json(&source, &edits));
        assert_eq!(result["changed"], false);
        assert_eq!(BASE64.decode(result["bytesBase64"].as_str().unwrap()).unwrap(), source);
    }

    #[test]
    fn rejects_invalid_keywords_values_non_png_and_bad_crc() {
        let (source, _) = decorated_png();
        for edits in [
            json!({"text": [{"op": "set", "keyword": "", "text": "x"}]}),
            json!({"text": [{"op": "set", "keyword": "x".repeat(80), "text": "x"}]}),
            json!({"text": [{"op": "set", "keyword": "A\0B", "text": "x"}]}),
            json!({"text": [{"op": "set", "keyword": "Author", "text": "emoji 😀"}]}),
            json!({"gamma": 0.0}),
            json!({"phys": {"x": 1, "y": 1, "unit": 2}}),
            json!({"text": [{"op": "explode", "keyword": "Author"}]}),
        ] {
            let result = response(&png_set_metadata_json(&source, &edits.to_string()));
            assert_eq!(result["ok"], false, "expected rejection for {edits}");
        }
        let not_png = response(&png_set_metadata_json(b"not-png", "{}"));
        assert_eq!(not_png["error"]["code"], "NOT_PNG");
        let mut bad_crc = source.clone();
        let author = bad_crc.windows(4).position(|window| window == b"tEXt").unwrap();
        bad_crc[author + 4] ^= 0xff;
        let bad = response(&png_set_metadata_json(&bad_crc, "{}"));
        assert_eq!(bad["error"]["code"], "CRC_MISMATCH");
    }
}
