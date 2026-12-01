//! APNG-D73-01：参考帧 + 固定锚点对齐（统一画布、非负 offset）。
//!
//! 与 `apng_trim` 独立：选取一帧为参考，把每帧 alpha bbox 的锚点
//! （top-left 或 center）对齐到参考帧 bbox 的同一锚点；所有帧放入统一画布，
//! 必要时整体平移保证 offset 非负。该模式会消除帧间相对位移（保留动作位移后续卡）。

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use image::{Rgba, RgbaImage};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::apng_trim::{alpha_bbox, canvas_size, delay_fields, encode_png, png_idat_data, CanvasSize};
use crate::png_meta::{self, encode_chunk, parse_chunks};

const MAX_CANVAS: u32 = 4096;
const MAX_OUTPUT_BYTES: u64 = 512 * 1024 * 1024;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApngAlignTarget {
    pub x: u32,
    pub y: u32,
}

fn default_align_mode() -> String { "fixed-anchor".to_string() }

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApngAlignOptions {
    pub reference_frame: u32,
    pub anchor: String,
    #[serde(default = "default_align_mode")]
    pub mode: String,
    #[serde(default)]
    pub target: Option<ApngAlignTarget>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlignedFrameInfo {
    pub index: u32,
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
    pub duration_ms: f64,
    pub anchor_x: u32,
    pub anchor_y: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlignPoint {
    pub x: i32,
    pub y: i32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApngAlignSuccess {
    pub ok: bool,
    pub changed: bool,
    pub from_canvas: CanvasSize,
    pub to_canvas: CanvasSize,
    pub reference_frame: u32,
    pub anchor: String,
    pub mode: String,
    pub reference_anchor: AlignPoint,
    pub suggested_target: AlignPoint,
    pub global_delta: AlignPoint,
    pub frame_count: u32,
    pub total_duration_ms: f64,
    pub loop_count: u32,
    pub frames: Vec<AlignedFrameInfo>,
    pub bytes_base64: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApngAlignErrorBody {
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApngAlignError {
    pub ok: bool,
    pub error: ApngAlignErrorBody,
}

fn fail(code: &str, message: impl Into<String>) -> String {
    serde_json::to_string(&ApngAlignError { ok: false, error: ApngAlignErrorBody { code: code.to_string(), message: message.into() } })
        .expect("apng align error serialization")
}

struct DecodedFrame {
    image: RgbaImage,
    bbox: Option<(u32, u32, u32, u32)>,
    duration_ms: f64,
}

fn reference_anchor(reference: (u32, u32, u32, u32), center: bool) -> (i32, i32) {
    if center {
        ((reference.0 + reference.2 / 2) as i32, (reference.1 + reference.3 / 2) as i32)
    } else {
        (reference.0 as i32, reference.1 as i32)
    }
}

/// Alpha 加权质心（0–255 权重，整张源画布坐标；floor 取整）。
fn alpha_centroid(image: &RgbaImage) -> Option<(u32, u32)> {
    let mut sum_alpha: u64 = 0;
    let mut sum_x: u64 = 0;
    let mut sum_y: u64 = 0;
    for (x, y, pixel) in image.enumerate_pixels() {
        let alpha = u64::from(pixel.0[3]);
        if alpha == 0 { continue; }
        sum_alpha += alpha;
        sum_x += alpha * u64::from(x);
        sum_y += alpha * u64::from(y);
    }
    if sum_alpha == 0 { None } else { Some(((sum_x / sum_alpha) as u32, (sum_y / sum_alpha) as u32)) }
}

fn fixed_anchor_position(bbox: Option<(u32, u32, u32, u32)>, target: (i32, i32), center: bool) -> (i32, i32) {
    let Some((_, _, width, height)) = bbox else { return (0, 0) };
    if center {
        (target.0 - (width / 2) as i32, target.1 - (height / 2) as i32)
    } else {
        target
    }
}

fn encode_aligned_apng(
    source: &[u8],
    target_width: u32,
    target_height: u32,
    frames: &[(RgbaImage, f64)],
    loop_count: u32,
) -> Result<Vec<u8>, String> {
    let source_chunks = parse_chunks(source).map_err(|error| format!("{}:{}", error.code, error.message))?;
    let mut output = png_meta::PNG_SIGNATURE.to_vec();
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&target_width.to_be_bytes());
    ihdr.extend_from_slice(&target_height.to_be_bytes());
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
    output.extend_from_slice(&encode_chunk(b"IHDR", &ihdr));
    let preserve_types = ["iCCP", "eXIf", "tEXt", "zTXt", "iTXt", "gAMA", "cHRM", "sRGB", "pHYs", "tIME"];
    for chunk in &source_chunks {
        if preserve_types.contains(&chunk.chunk_type.as_str()) || (chunk.safe_to_copy && !chunk.critical) {
            let start = chunk.offset as usize + 8;
            output.extend_from_slice(&encode_chunk(chunk.chunk_type.as_bytes().try_into().expect("chunk type"), &source[start..start + chunk.length as usize]));
        }
    }
    let mut actl = Vec::new();
    actl.extend_from_slice(&(frames.len() as u32).to_be_bytes());
    actl.extend_from_slice(&loop_count.to_be_bytes());
    output.extend_from_slice(&encode_chunk(b"acTL", &actl));
    let mut sequence = 0u32;
    let mut png_frames = Vec::with_capacity(frames.len());
    for (image, duration_ms) in frames {
        png_frames.push((encode_png(image)?, *duration_ms));
    }
    for (index, (frame_png, duration_ms)) in png_frames.iter().enumerate() {
        let data = png_idat_data(frame_png)?;
        let (delay_num, delay_den) = delay_fields(*duration_ms)?;
        let mut fctl = Vec::new();
        fctl.extend_from_slice(&sequence.to_be_bytes());
        sequence += 1;
        fctl.extend_from_slice(&target_width.to_be_bytes());
        fctl.extend_from_slice(&target_height.to_be_bytes());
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
    Ok(output)
}

/// APNG 参考帧固定锚点对齐；成功/失败均为结构化 JSON。
pub fn apng_align_json(source: &[u8], options_json: &str) -> String {
    let options: ApngAlignOptions = match serde_json::from_str(options_json) {
        Ok(options) => options,
        Err(error) => return fail("INVALID_OPTIONS", format!("options JSON is invalid: {error}")),
    };
    if options.anchor != "top-left" && options.anchor != "center" {
        return fail("INVALID_OPTIONS", "anchor must be top-left or center");
    }
    let frames_json: Value = match serde_json::from_str(&crate::apng_frames::apng_frames_json(source)) {
        Ok(value) => value,
        Err(_) => return fail("INVALID_APNG", "APNG frames JSON is invalid"),
    };
    if frames_json["ok"] != true {
        return fail(frames_json["error"]["code"].as_str().unwrap_or("INVALID_APNG"), frames_json["error"]["message"].as_str().unwrap_or("APNG frames failed"));
    }
    if frames_json["animated"] != true {
        return fail("EMPTY_FRAMES", "source is not an animated PNG");
    }
    let (from_width, from_height) = canvas_size(&frames_json["canvas"]);
    let frame_values = match frames_json["frames"].as_array() {
        Some(frames) => frames,
        None => return fail("EMPTY_FRAMES", "APNG frames array is missing"),
    };
    if frame_values.is_empty() {
        return fail("EMPTY_FRAMES", "source has no animation frames");
    }
    if options.reference_frame as usize >= frame_values.len() {
        return fail("INVALID_OPTIONS", "referenceFrame is out of range");
    }
    let mut decoded: Vec<DecodedFrame> = Vec::with_capacity(frame_values.len());
    let mut any_content = false;
    for frame in frame_values {
        let png = match BASE64.decode(frame["pngBase64"].as_str().unwrap_or("")) {
            Ok(bytes) => bytes,
            Err(error) => return fail("DECODE_FAILED", format!("frame PNG base64 is invalid: {error}")),
        };
        let image = match image::load_from_memory(&png) {
            Ok(image) => image.to_rgba8(),
            Err(error) => return fail("DECODE_FAILED", format!("frame PNG cannot be decoded: {error}")),
        };
        let bbox = alpha_bbox(&image, 0);
        any_content |= bbox.is_some();
        decoded.push(DecodedFrame { image, bbox, duration_ms: frame["durationMs"].as_f64().unwrap_or(0.0) });
    }
    if !any_content {
        return fail("EMPTY_FRAMES", "all animation frames are fully transparent");
    }
    let reference = match decoded[options.reference_frame as usize].bbox {
        Some(bbox) => bbox,
        None => return fail("EMPTY_REFERENCE", "reference frame is fully transparent"),
    };
    let center = options.anchor == "center";
    if options.mode != "fixed-anchor" && options.mode != "preserve-motion" {
        return fail("INVALID_OPTIONS", "mode must be fixed-anchor or preserve-motion");
    }
    let reference_anchor = reference_anchor(reference, center);
    let target = match options.target {
        Some(target) => (target.x, target.y),
        None => (reference_anchor.0.max(0) as u32, reference_anchor.1.max(0) as u32),
    };
    if target.0 > from_width || target.1 > from_height {
        return fail("INVALID_OPTIONS", "target must be within the source canvas");
    }
    let target_i = (target.0 as i32, target.1 as i32);
    let global_delta = (target_i.0 - reference_anchor.0, target_i.1 - reference_anchor.1);
    let suggested_target = match alpha_centroid(&decoded[options.reference_frame as usize].image) {
        Some((x, y)) => (x, y),
        None => return fail("EMPTY_REFERENCE", "reference frame is fully transparent"),
    };
    let preserve_motion = options.mode == "preserve-motion";
    let mut positions: Vec<(i32, i32)> = Vec::with_capacity(decoded.len());
    let mut min_x = i32::MAX;
    let mut min_y = i32::MAX;
    let mut max_x = i32::MIN;
    let mut max_y = i32::MIN;
    for frame in &decoded {
        let (x, y) = if preserve_motion {
            frame.bbox.map(|(bx, by, _, _)| (bx as i32 + global_delta.0, by as i32 + global_delta.1)).unwrap_or((0, 0))
        } else {
            fixed_anchor_position(frame.bbox, target_i, center)
        };
        positions.push((x, y));
        if let Some((_, _, width, height)) = frame.bbox {
            min_x = min_x.min(x);
            min_y = min_y.min(y);
            max_x = max_x.max(x.saturating_add(width as i32));
            max_y = max_y.max(y.saturating_add(height as i32));
        }
    }
    if min_x == i32::MAX || min_y == i32::MAX {
        return fail("EMPTY_FRAMES", "all animation frames are fully transparent");
    }
    let shift_x = -min_x;
    let shift_y = -min_y;
    let to_width_i64 = (max_x as i64 - min_x as i64).max(1);
    let to_height_i64 = (max_y as i64 - min_y as i64).max(1);
    if to_width_i64 > MAX_CANVAS as i64 || to_height_i64 > MAX_CANVAS as i64 {
        return fail("OUTPUT_TOO_LARGE", "aligned canvas exceeds 4096px");
    }
    let to_width = to_width_i64 as u32;
    let to_height = to_height_i64 as u32;
    let frames: Vec<AlignedFrameInfo> = decoded.iter().enumerate().map(|(index, frame)| {
        let (x, y) = positions[index];
        let (width, height) = frame.bbox.map(|(_, _, width, height)| (width, height)).unwrap_or((0, 0));
        let final_x = (x + shift_x).max(0) as u32;
        let final_y = (y + shift_y).max(0) as u32;
        let (anchor_x, anchor_y) = if center {
            (final_x + width / 2, final_y + height / 2)
        } else {
            (final_x, final_y)
        };
        AlignedFrameInfo { index: index as u32, x: final_x, y: final_y, width, height, duration_ms: frame.duration_ms, anchor_x, anchor_y }
    }).collect();
    let unchanged = to_width == from_width && to_height == from_height && decoded.iter().zip(&frames).all(|(frame, info)| {
        frame.bbox.map(|(x, y, _, _)| info.x == x && info.y == y).unwrap_or(true)
    });
    let loop_count = frames_json["loopCount"].as_u64().unwrap_or(0) as u32;
    let total_duration_ms = frames_json["totalDurationMs"].as_f64().unwrap_or(0.0);
    if unchanged {
        return serde_json::to_string(&ApngAlignSuccess {
            ok: true, changed: false,
            from_canvas: CanvasSize { width: from_width, height: from_height },
            to_canvas: CanvasSize { width: from_width, height: from_height },
            reference_frame: options.reference_frame, anchor: options.anchor, mode: options.mode.clone(),
            reference_anchor: AlignPoint { x: reference_anchor.0, y: reference_anchor.1 },
            suggested_target: AlignPoint { x: suggested_target.0 as i32, y: suggested_target.1 as i32 },
            global_delta: AlignPoint { x: global_delta.0, y: global_delta.1 },
            frame_count: frames.len() as u32, total_duration_ms, loop_count, frames,
            bytes_base64: BASE64.encode(source),
        }).expect("apng align serialization");
    }
    let mut output_images = Vec::with_capacity(decoded.len());
    for (index, frame) in decoded.iter().enumerate() {
        let mut target = RgbaImage::from_pixel(to_width, to_height, Rgba([0, 0, 0, 0]));
        if let Some((bbox_x, bbox_y, bbox_w, bbox_h)) = frame.bbox {
            let info = &frames[index];
            for y in 0..bbox_h {
                for x in 0..bbox_w {
                    let dest_x = info.x + x;
                    let dest_y = info.y + y;
                    if dest_x < to_width && dest_y < to_height {
                        target.put_pixel(dest_x, dest_y, *frame.image.get_pixel(bbox_x + x, bbox_y + y));
                    }
                }
            }
        }
        output_images.push((target, frame.duration_ms));
    }
    let output = match encode_aligned_apng(source, to_width, to_height, &output_images, loop_count) {
        Ok(output) => output,
        Err(error) => {
            let code = error.split(':').next().unwrap_or("ENCODE_FAILED").to_string();
            if code == "OUTPUT_TOO_LARGE" || code == "ENCODE_FAILED" || code == "INVALID_APNG" || code == "DECODE_FAILED" {
                return fail(&code, error);
            }
            return fail("ENCODE_FAILED", error);
        }
    };
    if output.len() as u64 > MAX_OUTPUT_BYTES {
        return fail("OUTPUT_TOO_LARGE", "aligned APNG exceeds 512MB");
    }
    let verified: Value = match serde_json::from_str(&crate::apng::apng_info_json(&output)) {
        Ok(value) => value,
        Err(_) => return fail("ENCODE_FAILED", "aligned APNG info is invalid"),
    };
    if verified["ok"] != true || verified["animated"] != true
        || verified["numFrames"].as_u64() != Some(frames.len() as u64)
        || verified["width"].as_u64() != Some(u64::from(to_width))
        || verified["height"].as_u64() != Some(u64::from(to_height))
    {
        return fail("ENCODE_FAILED", "aligned APNG self-check failed");
    }
    let decoded_check: Value = match serde_json::from_str(&crate::apng_frames::apng_frames_json(&output)) {
        Ok(value) => value,
        Err(_) => return fail("ENCODE_FAILED", "aligned APNG frames cannot be decoded"),
    };
    if decoded_check["ok"] != true || decoded_check["frames"].as_array().map(Vec::len) != Some(frames.len()) {
        return fail("ENCODE_FAILED", "aligned APNG frame self-check failed");
    }
    serde_json::to_string(&ApngAlignSuccess {
        ok: true, changed: true,
        from_canvas: CanvasSize { width: from_width, height: from_height },
        to_canvas: CanvasSize { width: to_width, height: to_height },
        reference_frame: options.reference_frame, anchor: options.anchor, mode: options.mode.clone(),
        reference_anchor: AlignPoint { x: reference_anchor.0, y: reference_anchor.1 },
        suggested_target: AlignPoint { x: suggested_target.0 as i32, y: suggested_target.1 as i32 },
        global_delta: AlignPoint { x: global_delta.0, y: global_delta.1 },
        frame_count: frames.len() as u32, total_duration_ms, loop_count, frames,
        bytes_base64: BASE64.encode(output),
    }).expect("apng align serialization")
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::ZlibEncoder;
    use flate2::Compression;
    use std::io::Write;
    use serde_json::json;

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
        output.extend_from_slice(&encode_chunk(b"tEXt", b"Author\0CanvasForge"));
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
    fn option(reference: u32, anchor: &str) -> String { format!("{{\"referenceFrame\":{reference},\"anchor\":\"{anchor}\"}}") }
    fn option_with(reference: u32, anchor: &str, mode: &str, target: Option<(u32, u32)>) -> String {
        match target {
            Some((x, y)) => format!("{{\"referenceFrame\":{reference},\"anchor\":\"{anchor}\",\"mode\":\"{mode}\",\"target\":{{\"x\":{x},\"y\":{y}}}}}"),
            None => format!("{{\"referenceFrame\":{reference},\"anchor\":\"{anchor}\",\"mode\":\"{mode}\"}}"),
        }
    }

    fn moving_frames() -> Vec<FrameSpec> {
        vec![
            FrameSpec { delay_num: 10, delay_den: 100, content: Some((2, 2, 4, 4, [255, 0, 0, 255])) },
            FrameSpec { delay_num: 20, delay_den: 100, content: Some((10, 6, 6, 5, [0, 255, 0, 255])) },
            FrameSpec { delay_num: 30, delay_den: 100, content: Some((20, 20, 3, 3, [0, 0, 255, 255])) },
        ]
    }

    #[test]
    fn top_left_alignment_uses_reference_anchor_and_unified_canvas() {
        let source = make_apng(32, 32, 4, &moving_frames());
        let result = response(&apng_align_json(&source, &option(0, "top-left")));
        assert_eq!(result["ok"], true);
        assert_eq!(result["changed"], true);
        assert_eq!(result["referenceFrame"], 0);
        assert_eq!(result["fromCanvas"]["width"], 32);
        assert_eq!(result["toCanvas"]["width"], 6);
        assert_eq!(result["toCanvas"]["height"], 5);
        assert_eq!(result["frameCount"], 3);
        assert_eq!(result["totalDurationMs"], 600.0);
        assert_eq!(result["loopCount"], 4);
        for frame in result["frames"].as_array().unwrap() {
            assert_eq!(frame["x"], 0);
            assert_eq!(frame["y"], 0);
            assert_eq!(frame["anchorX"], 0);
            assert_eq!(frame["anchorY"], 0);
        }
        let output = BASE64.decode(result["bytesBase64"].as_str().unwrap()).unwrap();
        let info = response(&crate::apng::apng_info_json(&output));
        assert_eq!(info["numFrames"], 3);
        assert_eq!(info["loopCount"], 4);
        let frames = response(&crate::apng_frames::apng_frames_json(&output));
        assert_eq!(frames["frames"].as_array().unwrap().len(), 3);
        assert_eq!(frames["frames"][1]["durationMs"], 200.0);
        let first = image::load_from_memory(&BASE64.decode(frames["frames"][0]["pngBase64"].as_str().unwrap()).unwrap()).unwrap().to_rgba8();
        assert_eq!(first.dimensions(), (6, 5));
        assert_eq!(first.get_pixel(0, 0).0, [255, 0, 0, 255]);
        assert_eq!(first.get_pixel(5, 4).0, [0, 0, 0, 0]);
    }

    #[test]
    fn center_alignment_expands_canvas_and_keeps_offsets_non_negative() {
        let frames = vec![
            FrameSpec { delay_num: 10, delay_den: 100, content: Some((0, 0, 4, 4, [255, 0, 0, 255])) },
            FrameSpec { delay_num: 10, delay_den: 100, content: Some((10, 0, 8, 4, [0, 255, 0, 255])) },
            FrameSpec { delay_num: 10, delay_den: 100, content: Some((20, 20, 2, 2, [0, 0, 255, 255])) },
        ];
        let source = make_apng(32, 32, 0, &frames);
        let result = response(&apng_align_json(&source, &option(0, "center")));
        assert_eq!(result["ok"], true);
        assert_eq!(result["toCanvas"]["width"], 8);
        assert_eq!(result["toCanvas"]["height"], 4);
        for frame in result["frames"].as_array().unwrap() {
            assert!(frame["x"].as_u64().unwrap() < 8);
            assert!(frame["y"].as_u64().unwrap() < 4);
            assert_eq!(frame["anchorX"], 4);
            assert_eq!(frame["anchorY"], 2);
        }
        let output = BASE64.decode(result["bytesBase64"].as_str().unwrap()).unwrap();
        let decoded = response(&crate::apng_frames::apng_frames_json(&output));
        let first = image::load_from_memory(&BASE64.decode(decoded["frames"][0]["pngBase64"].as_str().unwrap()).unwrap()).unwrap().to_rgba8();
        assert_eq!(first.dimensions(), (8, 4));
        assert_eq!(first.get_pixel(2, 0).0, [255, 0, 0, 255]);
    }

    #[test]
    fn rejects_empty_reference_empty_frames_and_invalid_options() {
        let source = make_apng(8, 8, 0, &[
            FrameSpec { delay_num: 10, delay_den: 100, content: None },
            FrameSpec { delay_num: 10, delay_den: 100, content: Some((2, 2, 2, 2, [1, 2, 3, 255])) },
        ]);
        assert_eq!(response(&apng_align_json(&source, &option(0, "top-left")))["error"]["code"], "EMPTY_REFERENCE");
        let all_empty = make_apng(8, 8, 0, &[
            FrameSpec { delay_num: 10, delay_den: 100, content: None },
            FrameSpec { delay_num: 10, delay_den: 100, content: None },
        ]);
        assert_eq!(response(&apng_align_json(&all_empty, &option(0, "top-left")))["error"]["code"], "EMPTY_FRAMES");
        assert_eq!(response(&apng_align_json(&source, &option(2, "top-left")))["error"]["code"], "INVALID_OPTIONS");
        assert_eq!(response(&apng_align_json(&source, &option(1, "bottom-right")))["error"]["code"], "INVALID_OPTIONS");
        assert_eq!(response(&apng_align_json(b"not-png", &option(0, "top-left")))["error"]["code"], "INVALID_SIGNATURE");
    }

    #[test]
    fn already_aligned_frames_are_unchanged() {
        let opaque = vec![
            FrameSpec { delay_num: 10, delay_den: 100, content: Some((0, 0, 8, 8, [255, 0, 0, 255])) },
            FrameSpec { delay_num: 10, delay_den: 100, content: Some((0, 0, 8, 8, [0, 0, 255, 255])) },
        ];
        let source = make_apng(8, 8, 0, &opaque);
        let result = response(&apng_align_json(&source, &option(1, "center")));
        assert_eq!(result["changed"], false);
        assert_eq!(BASE64.decode(result["bytesBase64"].as_str().unwrap()).unwrap(), source);
        assert_eq!(result["frames"].as_array().unwrap().len(), 2);
    }
    #[test]
    fn fixed_anchor_accepts_custom_target_and_reports_delta() {
        let source = make_apng(32, 32, 0, &moving_frames());
        let result = response(&apng_align_json(&source, &option_with(0, "top-left", "fixed-anchor", Some((4, 3)))));
        assert_eq!(result["ok"], true);
        assert_eq!(result["mode"], "fixed-anchor");
        assert_eq!(result["referenceAnchor"], json!({"x": 2, "y": 2}));
        assert_eq!(result["globalDelta"], json!({"x": 2, "y": 1}));
        assert_eq!(result["suggestedTarget"], json!({"x": 3, "y": 3}));
        assert_eq!(result["toCanvas"]["width"], 6);
        assert_eq!(result["toCanvas"]["height"], 5);
        for frame in result["frames"].as_array().unwrap() {
            assert_eq!(frame["x"], 0);
            assert_eq!(frame["y"], 0);
        }
    }

    #[test]
    fn preserve_motion_applies_one_global_delta_and_keeps_relative_distance() {
        let source = make_apng(32, 32, 3, &moving_frames());
        let result = response(&apng_align_json(&source, &option_with(0, "top-left", "preserve-motion", Some((5, 4)))));
        assert_eq!(result["ok"], true);
        assert_eq!(result["mode"], "preserve-motion");
        assert_eq!(result["globalDelta"], json!({"x": 3, "y": 2}));
        assert_eq!(result["referenceAnchor"], json!({"x": 2, "y": 2}));
        let frames = result["frames"].as_array().unwrap();
        // 相对位移必须与源 bbox 一致：f1-f0 = (8,4)，f2-f0 = (18,18)。
        assert_eq!(frames[1]["x"].as_i64().unwrap() - frames[0]["x"].as_i64().unwrap(), 8);
        assert_eq!(frames[1]["y"].as_i64().unwrap() - frames[0]["y"].as_i64().unwrap(), 4);
        assert_eq!(frames[2]["x"].as_i64().unwrap() - frames[0]["x"].as_i64().unwrap(), 18);
        assert_eq!(frames[2]["y"].as_i64().unwrap() - frames[0]["y"].as_i64().unwrap(), 18);
        assert_eq!(result["toCanvas"]["width"], 21);
        assert_eq!(result["toCanvas"]["height"], 21);
        let output = BASE64.decode(result["bytesBase64"].as_str().unwrap()).unwrap();
        let info = response(&crate::apng::apng_info_json(&output));
        assert_eq!(info["numFrames"], 3);
        assert_eq!(info["loopCount"], 3);
    }

    #[test]
    fn centroids_are_alpha_weighted_and_reject_bad_targets_modes() {
        let mut image = RgbaImage::from_pixel(8, 8, Rgba([255, 0, 0, 1]));
        for y in 0..8 { image.put_pixel(0, y, Rgba([255, 0, 0, 255])); }
        let centroid = alpha_centroid(&image).unwrap();
        assert!(centroid.0 < 4, "asymmetric alpha centroid must be left of bbox center: {centroid:?}");
        assert!(centroid.1 < 4);

        let source = make_apng(32, 32, 0, &moving_frames());
        assert_eq!(response(&apng_align_json(&source, &option_with(0, "top-left", "fixed-anchor", Some((99, 3)))))["error"]["code"], "INVALID_OPTIONS");
        assert_eq!(response(&apng_align_json(&source, &option_with(0, "top-left", "slide", None)))["error"]["code"], "INVALID_OPTIONS");
        assert_eq!(response(&apng_align_json(&source, "{\"referenceFrame\":0,\"anchor\":\"top-left\",\"target\":{\"x\":-1,\"y\":0}}"))["error"]["code"], "INVALID_OPTIONS");
    }

}
