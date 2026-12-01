//! E5-PNGMETA-01：PNG chunk / CRC / 元信息权威解析，以及 Trim 的 safe-to-copy 元信息保留。
//!
//! 自行遍历 PNG chunk 并计算 CRC32（不依赖 TS，也不依赖 image crate 的元信息路径），
//! 错误全部结构化返回，任何截断/签名/CRC/结构问题都不得 panic。

use std::io::Read;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use flate2::read::ZlibDecoder;
use serde::Serialize;
use serde_json::Value;

pub const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];

/// Trim 明确要保留的 ancillary chunks（卡面清单；其中部分按 PNG 规范是 unsafe-to-copy，
/// 但本产品的 Trim 语义要求保留像素无关的描述信息，故按显式 allowlist 处理）。
pub const TRIM_PRESERVED_CHUNK_TYPES: &[[u8; 4]] = &[
    *b"iCCP", *b"eXIf", *b"tEXt", *b"zTXt", *b"iTXt", *b"gAMA", *b"cHRM", *b"sRGB", *b"pHYs", *b"tIME",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PngChunkInfo {
    #[serde(rename = "type")]
    pub chunk_type: String,
    pub length: u32,
    pub offset: u32,
    pub crc: u32,
    pub valid: bool,
    pub safe_to_copy: bool,
    pub critical: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PngTextEntry {
    pub keyword: String,
    pub text: String,
    #[serde(rename = "chunkType")]
    pub chunk_type: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PngPhys {
    pub x: u32,
    pub y: u32,
    pub unit: u8,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PngSrgb {
    pub intent: u8,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PngIccp {
    pub name: String,
    pub length: usize,
    pub hash: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PngExif {
    pub length: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PngTime {
    pub year: u16,
    pub month: u8,
    pub day: u8,
    pub hour: u8,
    pub minute: u8,
    pub second: u8,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PngMetadataResponse {
    pub ok: bool,
    pub width: u32,
    pub height: u32,
    pub bit_depth: u8,
    pub color_type: u8,
    pub color_type_name: String,
    pub chunks: Vec<PngChunkInfo>,
    pub text: Vec<PngTextEntry>,
    pub gamma: Option<f64>,
    pub chromaticities: Option<Value>,
    pub srgb: Option<PngSrgb>,
    pub phys: Option<PngPhys>,
    pub time: Option<PngTime>,
    pub iccp: Option<PngIccp>,
    pub exif: Option<PngExif>,
    pub background: Option<Value>,
    pub unknown_chunks: Vec<PngChunkInfo>,
    pub crc_valid: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PngMetadataErrorBody {
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chunk: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PngMetadataError {
    pub ok: bool,
    pub error: PngMetadataErrorBody,
}

#[derive(Debug)]
pub struct PngMetaFailure {
    pub code: &'static str,
    pub message: String,
    pub chunk: Option<String>,
}

impl PngMetaFailure {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self { code, message: message.into(), chunk: None }
    }

    fn chunk(mut self, chunk: impl Into<String>) -> Self {
        self.chunk = Some(chunk.into());
        self
    }

    pub fn to_json(&self) -> String {
        serde_json::to_string(&PngMetadataError {
            ok: false,
            error: PngMetadataErrorBody {
                code: self.code.to_string(),
                message: self.message.clone(),
                chunk: self.chunk.clone(),
            },
        }).expect("png metadata error serialization")
    }
}

fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = 0xffff_ffffu32;
    for byte in bytes {
        crc ^= u32::from(*byte);
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xedb8_8320 & mask);
        }
    }
    !crc
}

fn type_is_valid(bytes: &[u8]) -> bool {
    bytes.len() == 4 && bytes.iter().all(|byte| byte.is_ascii_alphabetic())
}

fn safe_to_copy(chunk_type: &[u8]) -> bool {
    chunk_type[3].is_ascii_lowercase()
}

fn critical(chunk_type: &[u8]) -> bool {
    chunk_type[0].is_ascii_uppercase()
}

fn read_u32(bytes: &[u8], offset: usize) -> Option<u32> {
    bytes.get(offset..offset + 4).map(|slice| u32::from_be_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

/// 解析所有 chunk（不做元信息解码）；失败为结构化错误。
pub fn parse_chunks(bytes: &[u8]) -> Result<Vec<PngChunkInfo>, PngMetaFailure> {
    if bytes.len() < 8 || bytes[..8] != PNG_SIGNATURE {
        return Err(PngMetaFailure::new("INVALID_SIGNATURE", "file is not a PNG"));
    }
    let mut chunks = Vec::new();
    let mut position = 8usize;
    let mut saw_iend = false;
    while position < bytes.len() {
        if bytes.len() - position < 12 {
            return Err(PngMetaFailure::new("TRUNCATED", "PNG chunk header is truncated"));
        }
        let length = read_u32(bytes, position).expect("length");
        let chunk_type_bytes = &bytes[position + 4..position + 8];
        if !type_is_valid(chunk_type_bytes) {
            return Err(PngMetaFailure::new("INVALID_CHUNK", "PNG chunk type is invalid"));
        }
        let data_start = position + 8;
        let data_end = data_start.saturating_add(length as usize);
        let crc_end = data_end.saturating_add(4);
        if crc_end > bytes.len() {
            return Err(PngMetaFailure::new("TRUNCATED", "PNG chunk data is truncated").chunk(String::from_utf8_lossy(chunk_type_bytes).to_string()));
        }
        let stored_crc = read_u32(bytes, data_end).expect("crc");
        let actual_crc = crc32(&bytes[position + 4..data_end]);
        let chunk_type = String::from_utf8_lossy(chunk_type_bytes).to_string();
        chunks.push(PngChunkInfo {
            chunk_type: chunk_type.clone(),
            length,
            offset: position as u32,
            crc: stored_crc,
            valid: stored_crc == actual_crc,
            safe_to_copy: safe_to_copy(chunk_type_bytes),
            critical: critical(chunk_type_bytes),
        });
        position = crc_end;
        if chunk_type_bytes == b"IEND" {
            saw_iend = true;
            break;
        }
    }
    if !saw_iend {
        return Err(PngMetaFailure::new("TRUNCATED", "PNG is missing IEND"));
    }
    if chunks.first().map(|chunk| chunk.chunk_type != "IHDR").unwrap_or(true) {
        return Err(PngMetaFailure::new("MISSING_IHDR", "PNG is missing IHDR"));
    }
    if chunks.iter().all(|chunk| chunk.chunk_type != "IDAT") {
        return Err(PngMetaFailure::new("MISSING_IDAT", "PNG is missing IDAT"));
    }
    if let Some(chunk) = chunks.iter().find(|chunk| !chunk.valid) {
        return Err(PngMetaFailure::new("CRC_MISMATCH", format!("PNG chunk {} has an invalid CRC", chunk.chunk_type)).chunk(chunk.chunk_type.clone()));
    }
    Ok(chunks)
}

fn chunk_data<'a>(bytes: &'a [u8], chunk: &PngChunkInfo) -> &'a [u8] {
    let start = chunk.offset as usize + 8;
    &bytes[start..start + chunk.length as usize]
}

fn split_nul(bytes: &[u8]) -> Option<(&[u8], &[u8])> {
    let index = bytes.iter().position(|byte| *byte == 0)?;
    Some((&bytes[..index], &bytes[index + 1..]))
}

fn inflate(bytes: &[u8]) -> Result<Vec<u8>, PngMetaFailure> {
    let mut output = Vec::new();
    ZlibDecoder::new(bytes).read_to_end(&mut output).map_err(|error| {
        PngMetaFailure::new("INVALID_CHUNK", format!("PNG compressed text chunk could not be inflated: {error}"))
    })?;
    Ok(output)
}

fn latin1(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| char::from(*byte)).collect()
}

/// 解析 PNG 元信息（成功/失败均返回 JSON 字符串）。
pub fn png_metadata_json(bytes: &[u8]) -> String {
    match parse_metadata(bytes) {
        Ok(response) => serde_json::to_string(&response).expect("png metadata serialization"),
        Err(error) => error.to_json(),
    }
}

pub fn parse_metadata(bytes: &[u8]) -> Result<PngMetadataResponse, PngMetaFailure> {
    let chunks = parse_chunks(bytes)?;
    let ihdr = chunk_data(bytes, &chunks[0]);
    if ihdr.len() != 13 {
        return Err(PngMetaFailure::new("INVALID_CHUNK", "IHDR must be 13 bytes").chunk("IHDR"));
    }
    let width = read_u32(ihdr, 0).expect("width");
    let height = read_u32(ihdr, 4).expect("height");
    if width == 0 || height == 0 {
        return Err(PngMetaFailure::new("INVALID_CHUNK", "PNG dimensions must be non-zero").chunk("IHDR"));
    }
    let bit_depth = ihdr[8];
    let color_type = ihdr[9];
    let compression = ihdr[10];
    let filter = ihdr[11];
    let interlace = ihdr[12];
    if compression != 0 || filter != 0 || interlace > 1 {
        return Err(PngMetaFailure::new("INVALID_CHUNK", "unsupported PNG compression/filter/interlace").chunk("IHDR"));
    }
    let color_type_name = match color_type {
        0 => "grayscale",
        2 => "rgb",
        3 => "palette",
        4 => "grayscale-alpha",
        6 => "rgba",
        _ => return Err(PngMetaFailure::new("INVALID_CHUNK", "unsupported PNG color type").chunk("IHDR")),
    };
    let valid_depth = match color_type {
        0 => matches!(bit_depth, 1 | 2 | 4 | 8 | 16),
        2 | 4 | 6 => matches!(bit_depth, 8 | 16),
        3 => matches!(bit_depth, 1 | 2 | 4 | 8),
        _ => false,
    };
    if !valid_depth {
        return Err(PngMetaFailure::new("INVALID_CHUNK", "invalid PNG bit depth for color type").chunk("IHDR"));
    }
    let mut text = Vec::new();
    let mut gamma = None;
    let mut chromaticities = None;
    let mut srgb = None;
    let mut phys = None;
    let mut time = None;
    let mut iccp = None;
    let mut exif = None;
    let mut background = None;
    let mut unknown_chunks = Vec::new();
    for chunk in &chunks {
        let data = chunk_data(bytes, chunk);
        match chunk.chunk_type.as_str() {
            "IHDR" | "IDAT" | "IEND" | "PLTE" => {}
            "tEXt" => {
                let Some((keyword, rest)) = split_nul(data) else {
                    return Err(PngMetaFailure::new("INVALID_CHUNK", "tEXt is missing its NUL separator").chunk("tEXt"));
                };
                text.push(PngTextEntry { keyword: latin1(keyword), text: latin1(rest), chunk_type: "tEXt".into() });
            }
            "zTXt" => {
                let Some((keyword, rest)) = split_nul(data) else {
                    return Err(PngMetaFailure::new("INVALID_CHUNK", "zTXt is missing its NUL separator").chunk("zTXt"));
                };
                if rest.first() != Some(&0) {
                    return Err(PngMetaFailure::new("INVALID_CHUNK", "zTXt compression method must be 0").chunk("zTXt"));
                }
                let inflated = inflate(&rest[1..])?;
                text.push(PngTextEntry { keyword: latin1(keyword), text: latin1(&inflated), chunk_type: "zTXt".into() });
            }
            "iTXt" => {
                let Some((keyword, rest)) = split_nul(data) else {
                    return Err(PngMetaFailure::new("INVALID_CHUNK", "iTXt is missing its keyword separator").chunk("iTXt"));
                };
                let Some((flag, rest)) = rest.split_first() else {
                    return Err(PngMetaFailure::new("INVALID_CHUNK", "iTXt is missing its compression flag").chunk("iTXt"));
                };
                let Some((_method, rest)) = rest.split_first() else {
                    return Err(PngMetaFailure::new("INVALID_CHUNK", "iTXt is missing its compression method").chunk("iTXt"));
                };
                let Some((_language, rest)) = split_nul(rest) else {
                    return Err(PngMetaFailure::new("INVALID_CHUNK", "iTXt is missing its language tag").chunk("iTXt"));
                };
                let Some((_translated, rest)) = split_nul(rest) else {
                    return Err(PngMetaFailure::new("INVALID_CHUNK", "iTXt is missing its translated keyword").chunk("iTXt"));
                };
                let payload = if *flag == 1 { inflate(rest)? } else { rest.to_vec() };
                text.push(PngTextEntry { keyword: latin1(keyword), text: String::from_utf8_lossy(&payload).to_string(), chunk_type: "iTXt".into() });
            }
            "gAMA" => gamma = read_u32(data, 0).map(|value| f64::from(value) / 100_000.0),
            "cHRM" => {
                const NAMES: [&str; 8] = ["whiteX", "whiteY", "redX", "redY", "greenX", "greenY", "blueX", "blueY"];
                if data.len() >= 32 {
                    let mut map = serde_json::Map::new();
                    for (index, name) in NAMES.iter().enumerate() {
                        if let Some(value) = read_u32(data, index * 4) {
                            map.insert((*name).to_string(), serde_json::json!(f64::from(value) / 100_000.0));
                        }
                    }
                    chromaticities = Some(Value::Object(map));
                }
            }
            "sRGB" => srgb = data.first().map(|intent| PngSrgb { intent: *intent }),
            "pHYs" => {
                if data.len() >= 9 {
                    phys = Some(PngPhys {
                        x: read_u32(data, 0).expect("x"),
                        y: read_u32(data, 4).expect("y"),
                        unit: data[8],
                    });
                }
            }
            "tIME" => {
                if data.len() >= 7 {
                    time = Some(PngTime {
                        year: u16::from_be_bytes([data[0], data[1]]),
                        month: data[2],
                        day: data[3],
                        hour: data[4],
                        minute: data[5],
                        second: data[6],
                    });
                }
            }
            "iCCP" => {
                let Some((name, rest)) = split_nul(data) else {
                    return Err(PngMetaFailure::new("INVALID_CHUNK", "iCCP is missing its profile name").chunk("iCCP"));
                };
                if rest.first() != Some(&0) {
                    return Err(PngMetaFailure::new("INVALID_CHUNK", "iCCP compression method must be 0").chunk("iCCP"));
                }
                let profile = inflate(&rest[1..])?;
                iccp = Some(PngIccp {
                    name: latin1(name),
                    length: profile.len(),
                    hash: format!("{:08x}", crc32(&profile)),
                });
            }
            "eXIf" => exif = Some(PngExif { length: data.len() }),
            "bKGD" => background = Some(serde_json::json!({ "length": data.len(), "bytesBase64": BASE64.encode(data) })),
            _ => unknown_chunks.push(chunk.clone()),
        }
    }
    Ok(PngMetadataResponse {
        ok: true,
        width,
        height,
        bit_depth,
        color_type,
        color_type_name: color_type_name.to_string(),
        chunks,
        text,
        gamma,
        chromaticities,
        srgb,
        phys,
        time,
        iccp,
        exif,
        background,
        unknown_chunks,
        crc_valid: true,
    })
}

pub fn encode_chunk(chunk_type: &[u8; 4], data: &[u8]) -> Vec<u8> {
    let mut output = Vec::with_capacity(data.len() + 12);
    output.extend_from_slice(&(data.len() as u32).to_be_bytes());
    output.extend_from_slice(chunk_type);
    output.extend_from_slice(data);
    let mut crc_input = Vec::with_capacity(4 + data.len());
    crc_input.extend_from_slice(chunk_type);
    crc_input.extend_from_slice(data);
    output.extend_from_slice(&crc32(&crc_input).to_be_bytes());
    output
}

fn write_chunk(output: &mut Vec<u8>, chunk_type: &[u8; 4], data: &[u8]) {
    output.extend_from_slice(&(data.len() as u32).to_be_bytes());
    output.extend_from_slice(chunk_type);
    output.extend_from_slice(data);
    let mut crc_input = Vec::with_capacity(4 + data.len());
    crc_input.extend_from_slice(chunk_type);
    crc_input.extend_from_slice(data);
    output.extend_from_slice(&crc32(&crc_input).to_be_bytes());
}

/// 把源 PNG 中应保留的 ancillary chunks 注入到 Trim 产物（IHDR 之后、IDAT 之前），
/// 并重算 CRC。源 PNG 必须 chunk/CRC 合法（坏源仍按 Trim 失败语义）。
pub fn preserve_trim_chunks(source: &[u8], encoded: Vec<u8>) -> Result<Vec<u8>, PngMetaFailure> {
    let source_chunks = parse_chunks(source)?;
    let encoded_chunks = parse_chunks(&encoded)?;
    let mut preserved: Vec<(String, Vec<u8>)> = Vec::new();
    for chunk in &source_chunks {
        let chunk_type = chunk.chunk_type.as_str();
        if matches!(chunk_type, "IHDR" | "IDAT" | "IEND" | "PLTE") {
            continue;
        }
        let explicitly_preserved = TRIM_PRESERVED_CHUNK_TYPES.iter().any(|known| known == &chunk.chunk_type.as_bytes());
        // 未知 chunk 只在 PNG 规范允许 safe-to-copy（第 4 个字母小写）时保留。
        if explicitly_preserved || (chunk.safe_to_copy && !chunk.critical) {
            preserved.push((chunk_type.to_string(), chunk_data(source, chunk).to_vec()));
        }
    }
    if preserved.is_empty() {
        return Ok(encoded);
    }
    let mut output = Vec::with_capacity(encoded.len() + preserved.iter().map(|(_, data)| data.len() + 12).sum::<usize>());
    output.extend_from_slice(&PNG_SIGNATURE);
    for chunk in &encoded_chunks {
        let data = chunk_data(&encoded, chunk);
        if chunk.chunk_type == "IHDR" {
            write_chunk(&mut output, b"IHDR", data);
            for (chunk_type, chunk_data) in &preserved {
                let bytes: [u8; 4] = chunk_type.as_bytes().try_into().expect("chunk type length");
                write_chunk(&mut output, &bytes, chunk_data);
            }
        } else if chunk.chunk_type == "IDAT" || chunk.chunk_type == "IEND" {
            if chunk.chunk_type == "IDAT" || chunk.chunk_type == "IEND" {
                write_chunk(&mut output, chunk.chunk_type.as_bytes().try_into().expect("chunk type length"), data);
            }
        }
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageBuffer, Rgba};
    use std::io::Cursor;

    fn base_png(width: u32, height: u32, pixels: &[[u8; 4]]) -> Vec<u8> {
        let image: ImageBuffer<Rgba<u8>, Vec<u8>> = ImageBuffer::from_raw(width, height, pixels.concat()).expect("fixture");
        let mut bytes = Cursor::new(Vec::new());
        image.write_to(&mut bytes, image::ImageFormat::Png).expect("encode");
        bytes.into_inner()
    }

    fn decode_response(json: &str) -> Value {
        serde_json::from_str(json).expect("metadata JSON")
    }

    fn insert_chunks(source: &[u8], chunks: &[(&str, Vec<u8>)]) -> Vec<u8> {
        let parsed = parse_chunks(source).expect("valid base");
        let ihdr = &parsed[0];
        let ihdr_data = chunk_data(source, ihdr).to_vec();
        let mut output = PNG_SIGNATURE.to_vec();
        write_chunk(&mut output, b"IHDR", &ihdr_data);
        for (chunk_type, data) in chunks {
            write_chunk(&mut output, chunk_type.as_bytes().try_into().unwrap(), data);
        }
        for chunk in parsed.iter().skip(1) {
            if chunk.chunk_type == "IHDR" { continue; }
            write_chunk(&mut output, chunk.chunk_type.as_bytes().try_into().unwrap(), chunk_data(source, chunk));
        }
        output
    }

    fn metadata_fixture_source() -> Vec<u8> {
        let pixels = vec![[224, 32, 32, 255]; 2 * 2];
        let base = base_png(2, 2, &pixels);
        insert_chunks(&base, &[
            ("tEXt", b"Author\x00CanvasForge".to_vec()),
            ("zTXt", {
                let mut data = b"Comment\x00\x00".to_vec();
                let mut encoder = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
                std::io::Write::write_all(&mut encoder, b"compressed-text").unwrap();
                data.extend_from_slice(&encoder.finish().unwrap());
                data
            }),
            ("iTXt", b"Description\x00\x00\x00en\x00\x00inline-text".to_vec()),
            ("cHRM", [31270u32, 32900, 64000, 33000, 30000, 60000, 15000, 6000].iter().flat_map(|value| value.to_be_bytes()).collect()),
            ("gAMA", 45455u32.to_be_bytes().to_vec()),
            ("pHYs", [0u8, 0, 0x0b, 0x13, 0, 0, 0x0b, 0x13, 1].to_vec()),
            ("iCCP", {
                let mut data = b"Profile\x00\x00".to_vec();
                let mut encoder = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
                std::io::Write::write_all(&mut encoder, b"icc-profile-bytes").unwrap();
                data.extend_from_slice(&encoder.finish().unwrap());
                data
            }),
            ("eXIf", b"exif-data".to_vec()),
            ("bKGD", vec![0, 255, 0, 255, 0, 255]),
            ("prVt", b"safe-unknown".to_vec()),
            ("prVT", b"unsafe-unknown".to_vec()),
        ])
    }

    #[test]
    fn parses_chunks_crc_and_known_metadata() {
        let response = serde_json::from_str::<Value>(&png_metadata_json(&metadata_fixture_source())).unwrap();
        assert_eq!(response["ok"], true);
        assert_eq!(response["width"], 2);
        assert_eq!(response["height"], 2);
        assert_eq!(response["crcValid"], true);
        assert_eq!(response["text"][0]["keyword"], "Author");
        assert_eq!(response["text"][0]["text"], "CanvasForge");
        assert_eq!(response["gamma"], 0.45455);
        assert_eq!(response["chromaticities"]["whiteX"], 0.3127);
        assert_eq!(response["text"][1]["text"], "compressed-text");
        assert_eq!(response["text"][2]["text"], "inline-text");
        assert_eq!(response["phys"]["x"], 2835);
        assert_eq!(response["iccp"]["name"], "Profile");
        assert_eq!(response["iccp"]["length"], 17);
        assert_eq!(response["exif"]["length"], 9);
        let chunk_types: Vec<_> = response["chunks"].as_array().unwrap().iter().map(|chunk| chunk["type"].as_str().unwrap().to_string()).collect();
        assert!(chunk_types.contains(&"tEXt".to_string()));
        assert!(chunk_types.contains(&"IHDR".to_string()));
        assert!(chunk_types.contains(&"IDAT".to_string()));
        let unknown: Vec<_> = response["unknownChunks"].as_array().unwrap().iter().map(|chunk| chunk["type"].as_str().unwrap().to_string()).collect();
        assert!(unknown.contains(&"prVt".to_string()));
        assert!(unknown.contains(&"prVT".to_string()));
    }

    #[test]
    fn rejects_bad_crc_truncation_signature_and_missing_parts() {
        let valid = metadata_fixture_source();
        let mut bad_crc = valid.clone();
        let gama_offset = valid.windows(4).position(|window| window == b"gAMA").unwrap();
        bad_crc[gama_offset + 4 + 1] ^= 0xff;
        let error = decode_response(&png_metadata_json(&bad_crc));
        assert_eq!(error["ok"], false);
        assert_eq!(error["error"]["code"], "CRC_MISMATCH");

        let truncated = decode_response(&png_metadata_json(&valid[..valid.len() - 4]));
        assert_eq!(truncated["error"]["code"], "TRUNCATED");

        let bad_signature = decode_response(&png_metadata_json(b"not-a-png"));
        assert_eq!(bad_signature["error"]["code"], "INVALID_SIGNATURE");

        let base = base_png(1, 1, &[[0, 0, 0, 0]]);
        let mut no_ihdr = PNG_SIGNATURE.to_vec();
        let parsed = parse_chunks(&base).unwrap();
        write_chunk(&mut no_ihdr, b"IDAT", chunk_data(&base, &parsed[1]));
        write_chunk(&mut no_ihdr, b"IEND", b"");
        assert_eq!(decode_response(&png_metadata_json(&no_ihdr))["error"]["code"], "MISSING_IHDR");
    }

    #[test]
    fn trim_preserves_safe_metadata_and_drops_unsafe_chunks() {
        let source = metadata_fixture_source();
        let encoded = base_png(1, 1, &[[224, 32, 32, 255]]);
        let preserved = preserve_trim_chunks(&source, encoded).unwrap();
        let response = serde_json::from_str::<Value>(&png_metadata_json(&preserved)).unwrap();
        assert_eq!(response["ok"], true);
        let types: Vec<_> = response["chunks"].as_array().unwrap().iter().map(|chunk| chunk["type"].as_str().unwrap().to_string()).collect();
        for expected in ["tEXt", "gAMA", "pHYs", "iCCP", "eXIf", "prVt"] {
            assert!(types.contains(&expected.to_string()), "missing {expected}: {types:?}");
        }
        assert!(!types.contains(&"bKGD".to_string()));
        assert!(!types.contains(&"prVT".to_string()));
        assert_eq!(response["text"][0]["text"], "CanvasForge");
        assert_eq!(response["phys"]["x"], 2835);
        assert!(response["chunks"].as_array().unwrap().iter().all(|chunk| chunk["valid"] == true));
    }

    #[test]
    fn no_metadata_png_round_trips_without_extra_chunks() {
        let source = base_png(2, 2, &vec![[0, 0, 0, 0]; 4]);
        let encoded = base_png(1, 1, &[[1, 2, 3, 255]]);
        let preserved = preserve_trim_chunks(&source, encoded).unwrap();
        let response = serde_json::from_str::<Value>(&png_metadata_json(&preserved)).unwrap();
        assert_eq!(response["ok"], true);
        assert_eq!(response["text"].as_array().unwrap().len(), 0);
    }
    fn ihdr_png(bit_depth: u8, color_type: u8) -> Vec<u8> {
        let mut ihdr = Vec::new();
        ihdr.extend_from_slice(&2u32.to_be_bytes());
        ihdr.extend_from_slice(&2u32.to_be_bytes());
        ihdr.push(bit_depth);
        ihdr.push(color_type);
        ihdr.extend_from_slice(&[0, 0, 0]);
        let mut output = PNG_SIGNATURE.to_vec();
        output.extend_from_slice(&encode_chunk(b"IHDR", &ihdr));
        output.extend_from_slice(&encode_chunk(b"IDAT", &[0]));
        output.extend_from_slice(&encode_chunk(b"IEND", &[]));
        output
    }

    #[test]
    fn parses_bit_depth_and_color_type_from_ihdr() {
        let rgba8 = decode_response(&png_metadata_json(&base_png(2, 2, &vec![[1u8, 2, 3, 255]; 4])));
        assert_eq!(rgba8["bitDepth"], 8);
        assert_eq!(rgba8["colorType"], 6);
        assert_eq!(rgba8["colorTypeName"], "rgba");

        let rgb16 = decode_response(&png_metadata_json(&ihdr_png(16, 2)));
        assert_eq!(rgb16["bitDepth"], 16);
        assert_eq!(rgb16["colorType"], 2);
        assert_eq!(rgb16["colorTypeName"], "rgb");

        let gray16 = decode_response(&png_metadata_json(&ihdr_png(16, 0)));
        assert_eq!(gray16["bitDepth"], 16);
        assert_eq!(gray16["colorTypeName"], "grayscale");
    }

    #[test]
    fn rejects_invalid_bit_depth_and_color_type() {
        let bad_color = decode_response(&png_metadata_json(&ihdr_png(8, 5)));
        assert_eq!(bad_color["ok"], false);
        assert_eq!(bad_color["error"]["code"], "INVALID_CHUNK");
        let bad_depth = decode_response(&png_metadata_json(&ihdr_png(12, 2)));
        assert_eq!(bad_depth["ok"], false);
        assert_eq!(bad_depth["error"]["code"], "INVALID_CHUNK");
        let palette16 = decode_response(&png_metadata_json(&ihdr_png(16, 3)));
        assert_eq!(palette16["ok"], false);
    }

}
