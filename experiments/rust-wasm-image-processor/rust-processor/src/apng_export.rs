//! E6-APNG-04：APNG 导出（校验 + loop 参数重编码）。
//!
//! - loopCount 缺省/与原值相同 ⇒ 返回原字节 changed:false（保留原始帧编码/元信息）；
//! - loopCount 改变 ⇒ 用 `apng_frames` 解码每帧完整画布，按与 APNG Trim 相同的
//!   编码规则重编码（canvas/帧数/duration 不变、dispose NONE/blend SOURCE、安全 chunk
//!   保留、CRC 重算），并自检。

use std::io::{Cursor, Write};

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use flate2::write::ZlibEncoder;
use flate2::Compression;
use image::{DynamicImage, ImageFormat, Rgba, RgbaImage};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::png_meta::{self, encode_chunk, parse_chunks};

const MAX_LOOP_COUNT: u32 = 65_535;
const MAX_OUTPUT_BYTES: u64 = 512 * 1024 * 1024;

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ApngExportOptions {
    #[serde(default)]
    pub loop_count: Option<u32>,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportCanvas {
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApngExportSuccess {
    pub ok: bool,
    pub changed: bool,
    pub bytes_base64: String,
    pub frame_count: u32,
    pub canvas: ExportCanvas,
    pub loop_count: u32,
    pub total_duration_ms: f64,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApngExportErrorBody {
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApngExportError {
    pub ok: bool,
    pub error: ApngExportErrorBody,
}

fn fail(code: &str, message: impl Into<String>) -> String {
    serde_json::to_string(&ApngExportError { ok: false, error: ApngExportErrorBody { code: code.to_string(), message: message.into() } })
        .expect("apng export error serialization")
}

fn delay_fields(duration_ms: f64) -> Result<(u16, u16), String> {
    if !duration_ms.is_finite() || duration_ms < 1.0 || duration_ms > 65_535.0 {
        return Err(format!("duration {duration_ms} ms cannot be represented as fcTL delay"));
    }
    Ok((duration_ms.round() as u16, 1000))
}

fn png_idat_data(png: &[u8]) -> Result<Vec<u8>, String> {
    let chunks = parse_chunks(png).map_err(|error| format!("ENCODE_FAILED:{}", error.message))?;
    let mut data = Vec::new();
    for chunk in chunks.iter().filter(|chunk| chunk.chunk_type == "IDAT") {
        let start = chunk.offset as usize + 8;
        data.extend_from_slice(&png[start..start + chunk.length as usize]);
    }
    Ok(data)
}

fn encode_png(image: &RgbaImage) -> Result<Vec<u8>, String> {
    let mut output = Cursor::new(Vec::new());
    DynamicImage::ImageRgba8(image.clone()).write_to(&mut output, ImageFormat::Png).map_err(|error| format!("ENCODE_FAILED:{error}"))?;
    Ok(output.into_inner())
}

fn encode_apng(source: &[u8], images: &[RgbaImage], durations: &[f64], loop_count: u32) -> Result<Vec<u8>, String> {
    if images.is_empty() { return Err("NOT_ANIMATED:no frames".into()); }
    let (width, height) = images[0].dimensions();
    let source_chunks = parse_chunks(source).map_err(|error| format!("{}:{}", error.code, error.message))?;
    let preserve_types = ["iCCP", "eXIf", "tEXt", "zTXt", "iTXt", "gAMA", "cHRM", "sRGB", "pHYs", "tIME"];
    let mut output = png_meta::PNG_SIGNATURE.to_vec();
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&width.to_be_bytes());
    ihdr.extend_from_slice(&height.to_be_bytes());
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
    output.extend_from_slice(&encode_chunk(b"IHDR", &ihdr));
    for chunk in &source_chunks {
        if preserve_types.contains(&chunk.chunk_type.as_str()) || (chunk.safe_to_copy && !chunk.critical) {
            let start = chunk.offset as usize + 8;
            output.extend_from_slice(&encode_chunk(chunk.chunk_type.as_bytes().try_into().expect("chunk type"), &source[start..start + chunk.length as usize]));
        }
    }
    let mut actl = Vec::new();
    actl.extend_from_slice(&(images.len() as u32).to_be_bytes());
    actl.extend_from_slice(&loop_count.to_be_bytes());
    output.extend_from_slice(&encode_chunk(b"acTL", &actl));
    let mut sequence = 0u32;
    for (index, image) in images.iter().enumerate() {
        let png = encode_png(image)?;
        let data = png_idat_data(&png)?;
        let (delay_num, delay_den) = delay_fields(durations.get(index).copied().unwrap_or(0.0))?;
        let mut fctl = Vec::new();
        fctl.extend_from_slice(&sequence.to_be_bytes());
        sequence += 1;
        fctl.extend_from_slice(&width.to_be_bytes());
        fctl.extend_from_slice(&height.to_be_bytes());
        fctl.extend_from_slice(&0u32.to_be_bytes());
        fctl.extend_from_slice(&0u32.to_be_bytes());
        fctl.extend_from_slice(&delay_num.to_be_bytes());
        fctl.extend_from_slice(&delay_den.to_be_bytes());
        fctl.push(0);
        fctl.push(0);
        output.extend_from_slice(&encode_chunk(b"fcTL", &fctl));
        if index == 0 {
            output.extend_from_slice(&encode_chunk(b"IDAT", &data));
        } else {
            let mut fdat = Vec::new();
            fdat.extend_from_slice(&sequence.to_be_bytes());
            sequence += 1;
            fdat.extend_from_slice(&data);
            output.extend_from_slice(&encode_chunk(b"fdAT", &fdat));
        }
    }
    output.extend_from_slice(&encode_chunk(b"IEND", b""));
    if output.len() as u64 > MAX_OUTPUT_BYTES {
        return Err("OUTPUT_TOO_LARGE:encoded APNG exceeds 512MB".into());
    }
    let check: Value = serde_json::from_str(&crate::apng::apng_info_json(&output)).map_err(|_| "ENCODE_FAILED:self-check info invalid".to_string())?;
    if check["ok"] != true || check["numFrames"].as_u64() != Some(images.len() as u64)
        || check["width"].as_u64() != Some(u64::from(width)) || check["height"].as_u64() != Some(u64::from(height))
        || check["loopCount"].as_u64() != Some(u64::from(loop_count))
    {
        return Err("ENCODE_FAILED:self-check failed".into());
    }
    let frames_check: Value = serde_json::from_str(&crate::apng_frames::apng_frames_json(&output)).map_err(|_| "ENCODE_FAILED:self-check frames invalid".to_string())?;
    if frames_check["ok"] != true || frames_check["frames"].as_array().map(Vec::len) != Some(images.len()) {
        return Err("ENCODE_FAILED:self-check frames failed".into());
    }
    Ok(output)
}

/// APNG 导出；成功/失败均为结构化 JSON。
pub fn apng_export_json(source: &[u8], options_json: &str) -> String {
    let options: ApngExportOptions = match serde_json::from_str(options_json) {
        Ok(options) => options,
        Err(error) => return fail("INVALID_OPTIONS", format!("options JSON is invalid: {error}")),
    };
    if let Some(loop_count) = options.loop_count {
        if loop_count > MAX_LOOP_COUNT {
            return fail("INVALID_LOOP", format!("loopCount must be 0–{MAX_LOOP_COUNT}"));
        }
    }
    let info: Value = match serde_json::from_str(&crate::apng::apng_info_json(source)) {
        Ok(info) => info,
        Err(_) => return fail("INVALID_APNG", "APNG info is invalid"),
    };
    if info["ok"] != true {
        return fail(info["error"]["code"].as_str().unwrap_or("INVALID_APNG"), info["error"]["message"].as_str().unwrap_or("APNG info failed"));
    }
    if info["animated"] != true {
        return fail("NOT_ANIMATED", "source is not an animated PNG");
    }
    let original_loop = info["loopCount"].as_u64().unwrap_or(0) as u32;
    let frame_count = info["numFrames"].as_u64().unwrap_or(0) as u32;
    let canvas = ExportCanvas { width: info["width"].as_u64().unwrap_or(0) as u32, height: info["height"].as_u64().unwrap_or(0) as u32 };
    let total_duration_ms = info["frames"].as_array().map(|frames| frames.iter().map(|frame| frame["delayMs"].as_f64().unwrap_or(0.0)).sum::<f64>()).unwrap_or(0.0);
    let target_loop = options.loop_count.unwrap_or(original_loop);
    if target_loop == original_loop {
        return serde_json::to_string(&ApngExportSuccess {
            ok: true,
            changed: false,
            bytes_base64: BASE64.encode(source),
            frame_count,
            canvas,
            loop_count: original_loop,
            total_duration_ms,
        }).expect("apng export serialization");
    }
    let frames_json: Value = match serde_json::from_str(&crate::apng_frames::apng_frames_json(source)) {
        Ok(frames) => frames,
        Err(_) => return fail("DECODE_FAILED", "APNG frames JSON is invalid"),
    };
    if frames_json["ok"] != true {
        return fail(frames_json["error"]["code"].as_str().unwrap_or("DECODE_FAILED"), frames_json["error"]["message"].as_str().unwrap_or("APNG frames failed"));
    }
    let values = match frames_json["frames"].as_array() {
        Some(values) => values,
        None => return fail("DECODE_FAILED", "APNG frames array is missing"),
    };
    let mut images = Vec::with_capacity(values.len());
    let mut durations = Vec::with_capacity(values.len());
    for frame in values {
        let png = match BASE64.decode(frame["pngBase64"].as_str().unwrap_or("")) {
            Ok(png) => png,
            Err(error) => return fail("DECODE_FAILED", format!("frame PNG base64 invalid: {error}")),
        };
        let image = match image::load_from_memory(&png) {
            Ok(image) => image.to_rgba8(),
            Err(error) => return fail("DECODE_FAILED", format!("frame PNG cannot be decoded: {error}")),
        };
        images.push(image);
        durations.push(frame["durationMs"].as_f64().unwrap_or(0.0));
    }
    let output = match encode_apng(source, &images, &durations, target_loop) {
        Ok(output) => output,
        Err(message) => {
            let mut split = message.splitn(2, ':');
            let code = split.next().unwrap_or("ENCODE_FAILED");
            return fail(code, split.next().unwrap_or(&message));
        }
    };
    serde_json::to_string(&ApngExportSuccess {
        ok: true,
        changed: true,
        bytes_base64: BASE64.encode(output),
        frame_count,
        canvas,
        loop_count: target_loop,
        total_duration_ms,
    }).expect("apng export serialization")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn zlib_frame(width: u32, height: u32, color: [u8; 4]) -> Vec<u8> {
        let mut raw = Vec::new();
        for _ in 0..height {
            raw.push(0);
            for _ in 0..width { raw.extend_from_slice(&color); }
        }
        let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(&raw).unwrap();
        encoder.finish().unwrap()
    }

    fn make_apng(loop_count: u32) -> Vec<u8> {
        let (width, height) = (4u32, 3u32);
        let mut output = png_meta::PNG_SIGNATURE.to_vec();
        let mut ihdr = Vec::new();
        ihdr.extend_from_slice(&width.to_be_bytes());
        ihdr.extend_from_slice(&height.to_be_bytes());
        ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
        output.extend_from_slice(&encode_chunk(b"IHDR", &ihdr));
        output.extend_from_slice(&encode_chunk(b"tEXt", b"Author\0CanvasForge"));
        output.extend_from_slice(&encode_chunk(b"gAMA", &45455u32.to_be_bytes()));
        let mut actl = Vec::new();
        actl.extend_from_slice(&2u32.to_be_bytes());
        actl.extend_from_slice(&loop_count.to_be_bytes());
        output.extend_from_slice(&encode_chunk(b"acTL", &actl));
        let mut sequence = 0u32;
        for (index, color) in [[255u8, 0, 0, 255], [0, 0, 255, 255]].iter().enumerate() {
            let mut fctl = Vec::new();
            fctl.extend_from_slice(&sequence.to_be_bytes()); sequence += 1;
            fctl.extend_from_slice(&width.to_be_bytes());
            fctl.extend_from_slice(&height.to_be_bytes());
            fctl.extend_from_slice(&0u32.to_be_bytes());
            fctl.extend_from_slice(&0u32.to_be_bytes());
            fctl.extend_from_slice(&(10u16 + index as u16).to_be_bytes());
            fctl.extend_from_slice(&100u16.to_be_bytes());
            fctl.push(0);
            fctl.push(0);
            output.extend_from_slice(&encode_chunk(b"fcTL", &fctl));
            let data = zlib_frame(width, height, *color);
            if index == 0 {
                output.extend_from_slice(&encode_chunk(b"IDAT", &data));
            } else {
                let mut fdat = Vec::new();
                fdat.extend_from_slice(&sequence.to_be_bytes()); sequence += 1;
                fdat.extend_from_slice(&data);
                output.extend_from_slice(&encode_chunk(b"fdAT", &fdat));
            }
        }
        output.extend_from_slice(&encode_chunk(b"IEND", b""));
        output
    }

    fn response(json: &str) -> Value { serde_json::from_str(json).unwrap() }

    #[test]
    fn keep_returns_original_bytes() {
        let source = make_apng(2);
        let result = response(&apng_export_json(&source, "{}"));
        assert_eq!(result["changed"], false);
        assert_eq!(result["loopCount"], 2);
        assert_eq!(BASE64.decode(result["bytesBase64"].as_str().unwrap()).unwrap(), source);
    }

    #[test]
    fn changes_loop_and_preserves_frames_durations_pixels_and_metadata() {
        let source = make_apng(2);
        let before: Value = response(&crate::apng_frames::apng_frames_json(&source));
        for loop_count in [0u32, 2, 5] {
            let result = response(&apng_export_json(&source, &json!({"loopCount": loop_count}).to_string()));
            assert_eq!(result["ok"], true, "loop {loop_count}");
            assert_eq!(result["changed"], loop_count != 2);
            let output = BASE64.decode(result["bytesBase64"].as_str().unwrap()).unwrap();
            let info = response(&crate::apng::apng_info_json(&output));
            assert_eq!(info["loopCount"], loop_count);
            assert_eq!(info["numFrames"], 2);
            assert_eq!(info["width"], 4);
            assert_eq!(info["height"], 3);
            let after = response(&crate::apng_frames::apng_frames_json(&output));
            assert_eq!(after["frames"].as_array().unwrap().len(), before["frames"].as_array().unwrap().len());
            for index in 0..2 {
                assert_eq!(after["frames"][index]["durationMs"], before["frames"][index]["durationMs"]);
                let a = image::load_from_memory(&BASE64.decode(after["frames"][index]["pngBase64"].as_str().unwrap()).unwrap()).unwrap().to_rgba8();
                let b = image::load_from_memory(&BASE64.decode(before["frames"][index]["pngBase64"].as_str().unwrap()).unwrap()).unwrap().to_rgba8();
                assert_eq!(a.into_raw(), b.into_raw());
            }
            let metadata = response(&crate::png_meta::png_metadata_json(&output));
            assert!(metadata["text"].as_array().unwrap().iter().any(|entry| entry["keyword"] == "Author"));
            assert_eq!(metadata["gamma"], 0.45455);
            assert!(metadata["chunks"].as_array().unwrap().iter().all(|chunk| chunk["valid"] == true));
        }
    }

    #[test]
    fn rejects_invalid_loop_non_animated_and_bad_source() {
        let source = make_apng(0);
        assert_eq!(response(&apng_export_json(&source, &json!({"loopCount": 65536}).to_string()))["error"]["code"], "INVALID_LOOP");
        assert_eq!(response(&apng_export_json(&source, &json!({"loopCount": -1}).to_string()))["error"]["code"], "INVALID_OPTIONS");
        let example = DynamicImage::ImageRgba8(RgbaImage::from_pixel(2, 2, Rgba([1, 2, 3, 255])));
        let mut png = Cursor::new(Vec::new());
        example.write_to(&mut png, ImageFormat::Png).unwrap();
        assert_eq!(response(&apng_export_json(&png.into_inner(), "{}"))["error"]["code"], "NOT_ANIMATED");
        assert_eq!(response(&apng_export_json(b"not-png", "{}"))["error"]["code"], "INVALID_SIGNATURE");
    }
}
