//! E6-APNG-03：APNG 帧批量 Trim（统一画布 + 锚点）+ APNG 编码写回。
//!
//! 复用 `apng_frames` 的帧解码/合成结果；对每帧计算 alpha 紧边界，取所有帧
//! bbox 的最大宽高 + padding 作为统一目标画布，按 top-left/center 摆放每帧内容，
//! 重新编码为合法 APNG（首帧 IDAT、后续 fdAT，dispose NONE / blend SOURCE）。

use std::io::{Cursor, Write};

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use flate2::write::ZlibEncoder;
use flate2::Compression;
use image::{DynamicImage, ImageFormat, Rgba, RgbaImage};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::png_meta::{self, encode_chunk, parse_chunks};

const MAX_CANVAS: u32 = 4096;
const MAX_OUTPUT_BYTES: u64 = 512 * 1024 * 1024;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApngTrimOptions {
    pub threshold: u8,
    pub padding: u32,
    pub anchor: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CanvasSize {
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrimmedFrameInfo {
    pub index: u32,
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
    pub duration_ms: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApngTrimSuccess {
    pub ok: bool,
    pub changed: bool,
    pub from_canvas: CanvasSize,
    pub to_canvas: CanvasSize,
    pub frame_count: u32,
    pub total_duration_ms: f64,
    pub loop_count: u32,
    pub frames: Vec<TrimmedFrameInfo>,
    pub bytes_base64: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApngTrimErrorBody {
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApngTrimError {
    pub ok: bool,
    pub error: ApngTrimErrorBody,
}

fn fail(code: &str, message: impl Into<String>) -> String {
    serde_json::to_string(&ApngTrimError { ok: false, error: ApngTrimErrorBody { code: code.to_string(), message: message.into() } })
        .expect("apng trim error serialization")
}

pub(crate) fn alpha_bbox(image: &RgbaImage, threshold: u8) -> Option<(u32, u32, u32, u32)> {
    let (width, height) = image.dimensions();
    let mut min_x = width;
    let mut min_y = height;
    let mut max_x = 0u32;
    let mut max_y = 0u32;
    let mut found = false;
    for (x, y, pixel) in image.enumerate_pixels() {
        if pixel.0[3] > threshold {
            found = true;
            min_x = min_x.min(x);
            min_y = min_y.min(y);
            max_x = max_x.max(x);
            max_y = max_y.max(y);
        }
    }
    if !found { None } else { Some((min_x, min_y, max_x - min_x + 1, max_y - min_y + 1)) }
}

pub(crate) fn encode_png(image: &RgbaImage) -> Result<Vec<u8>, String> {
    let mut output = Cursor::new(Vec::new());
    DynamicImage::ImageRgba8(image.clone()).write_to(&mut output, ImageFormat::Png).map_err(|error| format!("ENCODE_FAILED:{error}"))?;
    Ok(output.into_inner())
}

pub(crate) fn png_idat_data(png: &[u8]) -> Result<Vec<u8>, String> {
    let chunks = parse_chunks(png).map_err(|error| format!("ENCODE_FAILED:{}", error.message))?;
    let mut data = Vec::new();
    for chunk in chunks.iter().filter(|chunk| chunk.chunk_type == "IDAT") {
        let start = chunk.offset as usize + 8;
        data.extend_from_slice(&png[start..start + chunk.length as usize]);
    }
    Ok(data)
}

pub(crate) fn delay_fields(duration_ms: f64) -> Result<(u16, u16), String> {
    if !duration_ms.is_finite() || duration_ms < 1.0 || duration_ms > 65_535.0 {
        return Err(format!("duration {duration_ms} ms cannot be represented as fcTL delay"));
    }
    Ok((duration_ms.round() as u16, 1000))
}

pub(crate) fn canvas_size(value: &Value) -> (u32, u32) {
    (value["width"].as_u64().unwrap_or(0) as u32, value["height"].as_u64().unwrap_or(0) as u32)
}

/// APNG 批量 Trim；成功/失败均为结构化 JSON。
pub fn apng_trim_json(source: &[u8], options_json: &str) -> String {
    let options: ApngTrimOptions = match serde_json::from_str(options_json) {
        Ok(options) => options,
        Err(error) => return fail("INVALID_OPTIONS", format!("options JSON is invalid: {error}")),
    };
    if options.padding > 256 {
        return fail("INVALID_OPTIONS", "padding must be 0–256");
    }
    if options.anchor != "top-left" && options.anchor != "center" {
        return fail("INVALID_OPTIONS", "anchor must be top-left or center");
    }
    let frames_json: Value = match serde_json::from_str(&crate::apng_frames::apng_frames_json(source)) {
        Ok(value) => value,
        Err(_) => return fail("INVALID_APNG", "APNG frames JSON is invalid"),
    };
    if frames_json["ok"] != true {
        return fail(
            frames_json["error"]["code"].as_str().unwrap_or("INVALID_APNG"),
            frames_json["error"]["message"].as_str().unwrap_or("APNG frames failed"),
        );
    }
    if frames_json["animated"] != true {
        return fail("NOT_ANIMATED", "source is not an animated PNG");
    }
    let (from_width, from_height) = canvas_size(&frames_json["canvas"]);
    let frame_values = match frames_json["frames"].as_array() {
        Some(frames) => frames,
        None => return fail("INVALID_APNG", "APNG frames array is missing"),
    };
    if frame_values.is_empty() {
        return fail("NOT_ANIMATED", "source has no animation frames");
    }
    let mut decoded: Vec<(RgbaImage, Option<(u32, u32, u32, u32)>, f64)> = Vec::with_capacity(frame_values.len());
    let mut max_width = 0u32;
    let mut max_height = 0u32;
    for frame in frame_values {
        let png = match BASE64.decode(frame["pngBase64"].as_str().unwrap_or("")) {
            Ok(bytes) => bytes,
            Err(error) => return fail("DECODE_FAILED", format!("frame PNG base64 is invalid: {error}")),
        };
        let image = match image::load_from_memory(&png) {
            Ok(image) => image.to_rgba8(),
            Err(error) => return fail("DECODE_FAILED", format!("frame PNG cannot be decoded: {error}")),
        };
        let bbox = alpha_bbox(&image, options.threshold);
        if let Some((_, _, width, height)) = bbox {
            max_width = max_width.max(width);
            max_height = max_height.max(height);
        }
        decoded.push((image, bbox, frame["durationMs"].as_f64().unwrap_or(0.0)));
    }
    if max_width == 0 || max_height == 0 {
        return fail("EMPTY_ANIMATION", "all animation frames are fully transparent");
    }
    let target_width = max_width.saturating_add(options.padding.saturating_mul(2)).min(MAX_CANVAS);
    let target_height = max_height.saturating_add(options.padding.saturating_mul(2)).min(MAX_CANVAS);
    if target_width == 0 || target_height == 0 {
        return fail("OUTPUT_TOO_LARGE", "trimmed canvas is empty or too large");
    }
    let all_full_canvas = decoded.iter().all(|(image, bbox, _)| image.dimensions() == (from_width, from_height) && bbox.map(|(x, y, w, h)| x == 0 && y == 0 && w == from_width && h == from_height).unwrap_or(false));
    if options.padding == 0 && target_width == from_width && target_height == from_height && all_full_canvas {
        return serde_json::to_string(&ApngTrimSuccess {
            ok: true,
            changed: false,
            from_canvas: CanvasSize { width: from_width, height: from_height },
            to_canvas: CanvasSize { width: from_width, height: from_height },
            frame_count: frame_values.len() as u32,
            total_duration_ms: frames_json["totalDurationMs"].as_f64().unwrap_or(0.0),
            loop_count: frames_json["loopCount"].as_u64().unwrap_or(0) as u32,
            frames: Vec::new(),
            bytes_base64: BASE64.encode(source),
        }).expect("apng trim serialization");
    }
    let loop_count = frames_json["loopCount"].as_u64().unwrap_or(0) as u32;
    let total_duration_ms = frames_json["totalDurationMs"].as_f64().unwrap_or(0.0);
    let mut output_frames: Vec<Vec<u8>> = Vec::with_capacity(decoded.len());
    let mut frame_infos = Vec::with_capacity(decoded.len());
    for (index, (image, bbox, duration_ms)) in decoded.iter().enumerate() {
        let (bbox_x, bbox_y, bbox_w, bbox_h) = bbox.unwrap_or((0, 0, 0, 0));
        let (offset_x, offset_y) = if bbox_w == 0 || bbox_h == 0 {
            (0, 0)
        } else if options.anchor == "center" {
            (target_width.saturating_sub(bbox_w) / 2, target_height.saturating_sub(bbox_h) / 2)
        } else {
            (options.padding, options.padding)
        };
        let mut target = RgbaImage::from_pixel(target_width, target_height, Rgba([0, 0, 0, 0]));
        if bbox_w > 0 && bbox_h > 0 {
            for y in 0..bbox_h {
                for x in 0..bbox_w {
                    let dest_x = offset_x + x;
                    let dest_y = offset_y + y;
                    if dest_x >= target_width || dest_y >= target_height { continue; }
                    target.put_pixel(dest_x, dest_y, *image.get_pixel(bbox_x + x, bbox_y + y));
                }
            }
        }
        output_frames.push(match encode_png(&target) { Ok(png) => png, Err(error) => return fail("ENCODE_FAILED", error) });
        frame_infos.push(TrimmedFrameInfo {
            index: index as u32,
            x: offset_x,
            y: offset_y,
            width: bbox_w,
            height: bbox_h,
            duration_ms: *duration_ms,
        });
    }
    // 构建 APNG：IHDR + 保留辅助 chunk + acTL + fcTL/IDAT + fcTL/fdAT ... + IEND。
    let source_chunks = match parse_chunks(source) {
        Ok(chunks) => chunks,
        Err(error) => return fail(error.code, error.message),
    };
    let preserve_types = ["iCCP", "eXIf", "tEXt", "zTXt", "iTXt", "gAMA", "cHRM", "sRGB", "pHYs", "tIME"];
    let mut output = png_meta::PNG_SIGNATURE.to_vec();
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&target_width.to_be_bytes());
    ihdr.extend_from_slice(&target_height.to_be_bytes());
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
    output.extend_from_slice(&encode_chunk(b"IHDR", &ihdr));
    for chunk in &source_chunks {
        if preserve_types.contains(&chunk.chunk_type.as_str()) || (chunk.safe_to_copy && !chunk.critical) {
            let start = chunk.offset as usize + 8;
            output.extend_from_slice(&encode_chunk(chunk.chunk_type.as_bytes().try_into().expect("chunk type"), &source[start..start + chunk.length as usize]));
        }
    }
    let mut actl = Vec::new();
    actl.extend_from_slice(&(output_frames.len() as u32).to_be_bytes());
    actl.extend_from_slice(&loop_count.to_be_bytes());
    output.extend_from_slice(&encode_chunk(b"acTL", &actl));
    let mut sequence = 0u32;
    for (index, frame_png) in output_frames.iter().enumerate() {
        let data = match png_idat_data(frame_png) { Ok(data) => data, Err(error) => return fail("ENCODE_FAILED", error) };
        let duration = frame_infos[index].duration_ms;
        let (delay_num, delay_den) = match delay_fields(duration) { Ok(fields) => fields, Err(error) => return fail("ENCODE_FAILED", error) };
        let mut fctl = Vec::new();
        fctl.extend_from_slice(&sequence.to_be_bytes());
        sequence += 1;
        fctl.extend_from_slice(&target_width.to_be_bytes());
        fctl.extend_from_slice(&target_height.to_be_bytes());
        fctl.extend_from_slice(&0u32.to_be_bytes());
        fctl.extend_from_slice(&0u32.to_be_bytes());
        fctl.extend_from_slice(&delay_num.to_be_bytes());
        fctl.extend_from_slice(&delay_den.to_be_bytes());
        fctl.push(0); // dispose NONE
        fctl.push(0); // blend SOURCE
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
        return fail("OUTPUT_TOO_LARGE", "trimmed APNG exceeds 512MB");
    }
    // 自检：APNG info/frames 必须可解析，帧数与尺寸/时长一致。
    let verified: Value = match serde_json::from_str(&crate::apng::apng_info_json(&output)) {
        Ok(value) => value,
        Err(_) => return fail("ENCODE_FAILED", "trimmed APNG info is invalid"),
    };
    if verified["ok"] != true || verified["animated"] != true
        || verified["numFrames"].as_u64() != Some(output_frames.len() as u64)
        || verified["width"].as_u64() != Some(u64::from(target_width))
        || verified["height"].as_u64() != Some(u64::from(target_height))
    {
        return fail("ENCODE_FAILED", "trimmed APNG self-check failed");
    }
    let decoded_check: Value = match serde_json::from_str(&crate::apng_frames::apng_frames_json(&output)) {
        Ok(value) => value,
        Err(_) => return fail("ENCODE_FAILED", "trimmed APNG frames cannot be decoded"),
    };
    if decoded_check["ok"] != true || decoded_check["frames"].as_array().map(Vec::len) != Some(output_frames.len()) {
        return fail("ENCODE_FAILED", "trimmed APNG frame self-check failed");
    }
    serde_json::to_string(&ApngTrimSuccess {
        ok: true,
        changed: true,
        from_canvas: CanvasSize { width: from_width, height: from_height },
        to_canvas: CanvasSize { width: target_width, height: target_height },
        frame_count: output_frames.len() as u32,
        total_duration_ms,
        loop_count,
        frames: frame_infos,
        bytes_base64: BASE64.encode(output),
    }).expect("apng trim serialization")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn zlib_frame(width: u32, height: u32, content: Option<(u32, u32, u32, u32, [u8; 4])>) -> Vec<u8> {
        let mut raw = Vec::new();
        for y in 0..height {
            raw.push(0);
            for x in 0..width {
                let pixel = match content {
                    Some((cx, cy, cw, ch, color)) if x >= cx && y >= cy && x < cx + cw && y < cy + ch => color,
                    _ => [0, 0, 0, 0],
                };
                raw.extend_from_slice(&pixel);
            }
        }
        let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(&raw).unwrap();
        encoder.finish().unwrap()
    }

    struct FrameSpec { delay_num: u16, delay_den: u16, content: Option<(u32, u32, u32, u32, [u8; 4])> }

    fn make_apng(width: u32, height: u32, loop_count: u32, frames: &[FrameSpec]) -> Vec<u8> {
        let mut output = png_meta::PNG_SIGNATURE.to_vec();
        let mut ihdr = Vec::new();
        ihdr.extend_from_slice(&width.to_be_bytes());
        ihdr.extend_from_slice(&height.to_be_bytes());
        ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
        output.extend_from_slice(&encode_chunk(b"IHDR", &ihdr));
        // metadata to preserve
        output.extend_from_slice(&encode_chunk(b"tEXt", b"Author\0CanvasForge"));
        output.extend_from_slice(&encode_chunk(b"gAMA", &45455u32.to_be_bytes()));
        let mut actl = Vec::new();
        actl.extend_from_slice(&(frames.len() as u32).to_be_bytes());
        actl.extend_from_slice(&loop_count.to_be_bytes());
        output.extend_from_slice(&encode_chunk(b"acTL", &actl));
        let mut sequence = 0u32;
        for (index, frame) in frames.iter().enumerate() {
            let mut fctl = Vec::new();
            fctl.extend_from_slice(&sequence.to_be_bytes());
            sequence += 1;
            fctl.extend_from_slice(&width.to_be_bytes());
            fctl.extend_from_slice(&height.to_be_bytes());
            fctl.extend_from_slice(&0u32.to_be_bytes());
            fctl.extend_from_slice(&0u32.to_be_bytes());
            fctl.extend_from_slice(&frame.delay_num.to_be_bytes());
            fctl.extend_from_slice(&frame.delay_den.to_be_bytes());
            fctl.push(0);
            fctl.push(0);
            output.extend_from_slice(&encode_chunk(b"fcTL", &fctl));
            let data = zlib_frame(width, height, frame.content);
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
        output
    }

    fn response(json: &str) -> Value { serde_json::from_str(json).unwrap() }
    fn option(anchor: &str, padding: u32) -> String { json!({"threshold": 1, "padding": padding, "anchor": anchor}).to_string() }

    fn frames() -> Vec<FrameSpec> {
        vec![
            FrameSpec { delay_num: 10, delay_den: 100, content: Some((2, 2, 4, 4, [255, 0, 0, 255])) },
            FrameSpec { delay_num: 20, delay_den: 100, content: Some((4, 3, 2, 2, [0, 255, 0, 255])) },
        ]
    }

    #[test]
    fn trims_to_unified_canvas_top_left_with_padding_and_preserves_metadata() {
        let source = make_apng(10, 8, 5, &frames());
        let result = response(&apng_trim_json(&source, &option("top-left", 1)));
        assert_eq!(result["ok"], true);
        assert_eq!(result["changed"], true);
        assert_eq!(result["fromCanvas"]["width"], 10);
        assert_eq!(result["toCanvas"]["width"], 6); // max bbox 4 + 2*1
        assert_eq!(result["toCanvas"]["height"], 6);
        assert_eq!(result["frameCount"], 2);
        assert_eq!(result["totalDurationMs"], 300.0);
        assert_eq!(result["loopCount"], 5);
        let output = BASE64.decode(result["bytesBase64"].as_str().unwrap()).unwrap();
        let info = response(&crate::apng::apng_info_json(&output));
        assert_eq!(info["ok"], true);
        assert_eq!(info["numFrames"], 2);
        assert_eq!(info["loopCount"], 5);
        let frames = response(&crate::apng_frames::apng_frames_json(&output));
        let decoded = image::load_from_memory(&BASE64.decode(frames["frames"][0]["pngBase64"].as_str().unwrap()).unwrap()).unwrap().to_rgba8();
        assert_eq!(decoded.dimensions(), (6, 6));
        assert_eq!(decoded.get_pixel(1, 1).0, [255, 0, 0, 255]);
        assert_eq!(decoded.get_pixel(0, 0).0, [0, 0, 0, 0]);
        assert_eq!(frames["frames"][1]["durationMs"], 200.0);
        let metadata = response(&crate::png_meta::png_metadata_json(&output));
        assert!(metadata["text"].as_array().unwrap().iter().any(|entry| entry["keyword"] == "Author" && entry["text"] == "CanvasForge"));
        assert_eq!(metadata["gamma"], 0.45455);
        assert!(metadata["chunks"].as_array().unwrap().iter().all(|chunk| chunk["valid"] == true));
    }

    #[test]
    fn center_anchor_places_smaller_frame_content_centered() {
        let source = make_apng(10, 8, 0, &frames());
        let result = response(&apng_trim_json(&source, &option("center", 0)));
        assert_eq!(result["toCanvas"]["width"], 4);
        let output = BASE64.decode(result["bytesBase64"].as_str().unwrap()).unwrap();
        let frames = response(&crate::apng_frames::apng_frames_json(&output));
        let decoded = image::load_from_memory(&BASE64.decode(frames["frames"][1]["pngBase64"].as_str().unwrap()).unwrap()).unwrap().to_rgba8();
        assert_eq!(decoded.get_pixel(1, 1).0, [0, 255, 0, 255]);
        assert_eq!(decoded.get_pixel(0, 0).0, [0, 0, 0, 0]);
    }

    #[test]
    fn noop_full_canvas_returns_original_and_empty_animation_is_rejected() {
        let opaque = vec![
            FrameSpec { delay_num: 10, delay_den: 100, content: Some((0, 0, 10, 8, [255, 0, 0, 255])) },
            FrameSpec { delay_num: 10, delay_den: 100, content: Some((0, 0, 10, 8, [0, 0, 255, 255])) },
        ];
        let source = make_apng(10, 8, 0, &opaque);
        let result = response(&apng_trim_json(&source, &option("top-left", 0)));
        assert_eq!(result["changed"], false);
        assert_eq!(BASE64.decode(result["bytesBase64"].as_str().unwrap()).unwrap(), source);

        let empty = vec![FrameSpec { delay_num: 1, delay_den: 10, content: None }];
        let transparent = make_apng(4, 4, 0, &empty);
        let result = response(&apng_trim_json(&transparent, &option("top-left", 0)));
        assert_eq!(result["error"]["code"], "EMPTY_ANIMATION");
    }

    #[test]
    fn rejects_non_animated_bad_source_and_invalid_options() {
        let plain = DynamicImage::ImageRgba8(RgbaImage::from_pixel(2, 2, Rgba([1, 2, 3, 255])));
        let mut png = Cursor::new(Vec::new());
        plain.write_to(&mut png, ImageFormat::Png).unwrap();
        assert_eq!(response(&apng_trim_json(&png.into_inner(), &option("top-left", 0)))["error"]["code"], "NOT_ANIMATED");
        assert_eq!(response(&apng_trim_json(b"not-png", &option("top-left", 0)))["error"]["code"], "INVALID_SIGNATURE");
        let source = make_apng(4, 4, 0, &frames());
        assert_eq!(response(&apng_trim_json(&source, &option("bottom-right", 0)))["error"]["code"], "INVALID_OPTIONS");
        assert_eq!(response(&apng_trim_json(&source, &option("top-left", 999)))["error"]["code"], "INVALID_OPTIONS");
    }
}
