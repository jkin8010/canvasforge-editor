//! E6-APNG-02：APNG 帧解码 + 按 dispose/blend 合成完整画布，输出每帧 PNG。
//!
//! 复用 `png_meta`/`apng` 的容器校验（无 acTL ⇒ animated=false），只做帧解码与合成，
//! 不修改文档。安全上限：512 帧、画布 ≤16M 像素、单帧 ≤64M 像素、输出 ≤512MB。

use std::io::{Cursor, Write};

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use flate2::write::ZlibEncoder;
use flate2::Compression;
use image::{DynamicImage, ImageFormat, Rgba, RgbaImage};
use serde::Serialize;

use crate::png_meta::{self, encode_chunk, parse_chunks, PngChunkInfo};

const MAX_FRAMES: usize = 512;
const MAX_CANVAS_PIXELS: u64 = 16_000_000;
const MAX_FRAME_PIXELS: u64 = 64_000_000;
const MAX_OUTPUT_BYTES: u64 = 512 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApngDecodedFrame {
    pub index: u32,
    pub duration_ms: f64,
    pub dispose_op: u8,
    pub dispose_op_name: String,
    pub blend_op: u8,
    pub blend_op_name: String,
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
    pub png_base64: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApngFramesSuccess {
    pub ok: bool,
    pub animated: bool,
    pub canvas: CanvasSize,
    pub loop_count: u32,
    pub total_duration_ms: f64,
    pub frames: Vec<ApngDecodedFrame>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasSize {
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApngFramesErrorBody {
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApngFramesError {
    pub ok: bool,
    pub error: ApngFramesErrorBody,
}

fn fail(code: &str, message: impl Into<String>) -> String {
    serde_json::to_string(&ApngFramesError {
        ok: false,
        error: ApngFramesErrorBody { code: code.to_string(), message: message.into() },
    }).expect("apng frames error serialization")
}

struct ParsedFrame {
    width: u32,
    height: u32,
    x: u32,
    y: u32,
    delay_num: u16,
    delay_den: u16,
    dispose: u8,
    blend: u8,
    uses_default: bool,
    data: Vec<u8>,
}

fn chunk_data<'a>(source: &'a [u8], chunk: &PngChunkInfo) -> &'a [u8] {
    let start = chunk.offset as usize + 8;
    &source[start..start + chunk.length as usize]
}

fn u16_be(data: &[u8], offset: usize) -> u16 { u16::from_be_bytes([data[offset], data[offset + 1]]) }
fn u32_be(data: &[u8], offset: usize) -> u32 { u32::from_be_bytes([data[offset], data[offset + 1], data[offset + 2], data[offset + 3]]) }

fn dispose_name(op: u8) -> &'static str { match op { 0 => "NONE", 1 => "BACKGROUND", _ => "PREVIOUS" } }
fn blend_name(op: u8) -> &'static str { match op { 0 => "SOURCE", _ => "OVER" } }

fn delay_ms(num: u16, den: u16) -> f64 {
    let den = if den == 0 { 100 } else { den };
    f64::from(num) / f64::from(den) * 1000.0
}

/// 从 APNG 中收集每帧的压缩数据（容器已由 `apng_info` 校验）。
fn collect_frames(source: &[u8]) -> Result<(Vec<ParsedFrame>, Vec<(u8, u8)>, Vec<u8>), String> {
    let chunks = parse_chunks(source).map_err(|error| format!("{}:{}", error.code, error.message))?;
    let ihdr = &chunks[0];
    let ihdr_data = chunk_data(source, ihdr);
    let bit_depth = ihdr_data[8];
    let color_type = ihdr_data[9];
    if bit_depth != 8 {
        return Err(format!("UNSUPPORTED_DEPTH:{bit_depth}"));
    }
    let actl = chunks.iter().position(|chunk| chunk.chunk_type == "acTL");
    if actl.is_none() {
        return Ok((Vec::new(), vec![(bit_depth, color_type)], Vec::new()));
    }
    let mut frames: Vec<ParsedFrame> = Vec::new();
    let mut current: Option<ParsedFrame> = None;
    let mut palette: Vec<u8> = Vec::new();
    let mut transparency: Vec<u8> = Vec::new();
    for chunk in &chunks {
        match chunk.chunk_type.as_str() {
            "PLTE" => palette = chunk_data(source, chunk).to_vec(),
            "tRNS" => transparency = chunk_data(source, chunk).to_vec(),
            "fcTL" => {
                if let Some(frame) = current.take() {
                    if frame.data.is_empty() { return Err("INVALID_APNG_FRAME:frame has no data".into()); }
                    frames.push(frame);
                }
                let data = chunk_data(source, chunk);
                if data.len() != 26 { return Err("INVALID_APNG:fcTL must be 26 bytes".into()); }
                current = Some(ParsedFrame {
                    width: u32_be(data, 4),
                    height: u32_be(data, 8),
                    x: u32_be(data, 12),
                    y: u32_be(data, 16),
                    delay_num: u16_be(data, 20),
                    delay_den: u16_be(data, 22),
                    dispose: data[24],
                    blend: data[25],
                    uses_default: false,
                    data: Vec::new(),
                });
            }
            "IDAT" => {
                if let Some(frame) = current.as_mut() {
                    if frames.is_empty() && !frame.uses_default {
                        frame.uses_default = true;
                        frame.data.extend_from_slice(chunk_data(source, chunk));
                    }
                }
            }
            "fdAT" => {
                if let Some(frame) = current.as_mut() {
                    let data = chunk_data(source, chunk);
                    if data.len() < 4 { return Err("INVALID_APNG_FRAME:fdAT is truncated".into()); }
                    frame.data.extend_from_slice(&data[4..]);
                }
            }
            _ => {}
        }
    }
    if let Some(frame) = current.take() {
        if frame.data.is_empty() { return Err("INVALID_APNG_FRAME:frame has no data".into()); }
        frames.push(frame);
    }
    Ok((frames, vec![(bit_depth, color_type)], if color_type == 3 { palette.into_iter().chain(transparency).collect() } else { Vec::new() }))
}

fn decode_frame_data(
    frame: &ParsedFrame,
    bit_depth: u8,
    color_type: u8,
    palette: &[u8],
    transparency: &[u8],
    canvas_width: u32,
    canvas_height: u32,
) -> Result<RgbaImage, String> {
    let (width, height) = if frame.uses_default { (canvas_width, canvas_height) } else { (frame.width, frame.height) };
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&width.to_be_bytes());
    ihdr.extend_from_slice(&height.to_be_bytes());
    ihdr.extend_from_slice(&[bit_depth, color_type, 0, 0, 0]);
    let mut png = png_meta::PNG_SIGNATURE.to_vec();
    png.extend_from_slice(&encode_chunk(b"IHDR", &ihdr));
    // 调色板：PLTE/tRNS 必须位于 IDAT 前。
    if color_type == 3 && !palette.is_empty() {
        png.extend_from_slice(&encode_chunk(b"PLTE", palette));
        if !transparency.is_empty() { png.extend_from_slice(&encode_chunk(b"tRNS", transparency)); }
    }
    png.extend_from_slice(&encode_chunk(b"IDAT", &frame.data));
    png.extend_from_slice(&encode_chunk(b"IEND", b""));
    let decoded = image::load_from_memory(&png).map_err(|error| format!("DECODE_FAILED:{error}"))?;
    Ok(decoded.to_rgba8())
}

fn blend_over(dst: [u8; 4], src: [u8; 4]) -> [u8; 4] {
    let sa = f64::from(src[3]) / 255.0;
    let da = f64::from(dst[3]) / 255.0;
    let out_a = sa + da * (1.0 - sa);
    if out_a <= f64::EPSILON {
        return [0, 0, 0, 0];
    }
    [
        ((f64::from(src[0]) * sa + f64::from(dst[0]) * da * (1.0 - sa)) / out_a).round() as u8,
        ((f64::from(src[1]) * sa + f64::from(dst[1]) * da * (1.0 - sa)) / out_a).round() as u8,
        ((f64::from(src[2]) * sa + f64::from(dst[2]) * da * (1.0 - sa)) / out_a).round() as u8,
        (out_a * 255.0).round() as u8,
    ]
}

fn encode_png(image: &RgbaImage) -> Result<Vec<u8>, String> {
    let mut output = Cursor::new(Vec::new());
    DynamicImage::ImageRgba8(image.clone())
        .write_to(&mut output, ImageFormat::Png)
        .map_err(|error| format!("DECODE_FAILED:{error}"))?;
    Ok(output.into_inner())
}

/// 解码 + 合成 APNG 帧；成功/失败均为结构化 JSON。
pub fn apng_frames_json(source: &[u8]) -> String {
    let info: serde_json::Value = match serde_json::from_str(&crate::apng::apng_info_json(source)) {
        Ok(info) => info,
        Err(_) => return fail("INVALID_APNG", "APNG info is invalid"),
    };
    if info["ok"] != true {
        return fail(info["error"]["code"].as_str().unwrap_or("INVALID_APNG"), info["error"]["message"].as_str().unwrap_or("APNG info failed"));
    }
    let canvas_width = info["width"].as_u64().unwrap_or(0) as u32;
    let canvas_height = info["height"].as_u64().unwrap_or(0) as u32;
    let canvas = CanvasSize { width: canvas_width, height: canvas_height };
    if info["animated"] != true {
        return serde_json::to_string(&ApngFramesSuccess {
            ok: true,
            animated: false,
            canvas,
            loop_count: 0,
            total_duration_ms: 0.0,
            frames: Vec::new(),
        }).expect("apng frames serialization");
    }
    if u64::from(canvas_width) * u64::from(canvas_height) > MAX_CANVAS_PIXELS {
        return fail("CANVAS_TOO_LARGE", "APNG canvas exceeds 16M pixels");
    }
    let (parsed_frames, formats, palette_blob) = match collect_frames(source) {
        Ok(value) => value,
        Err(message) => {
            let mut split = message.splitn(2, ':');
            let code = split.next().unwrap_or("INVALID_APNG_FRAME");
            let text = split.next().unwrap_or(&message);
            return fail(code, text);
        }
    };
    let (bit_depth, color_type) = formats.first().copied().unwrap_or((8, 6));
    let (palette, transparency) = palette_blob.split_at(palette_blob.len().min(256 * 3));
    if parsed_frames.len() > MAX_FRAMES {
        return fail("FRAME_LIMIT", "APNG has more than 512 frames");
    }
    let mut canvas_pixels: Vec<[u8; 4]> = vec![[0, 0, 0, 0]; (canvas_width * canvas_height) as usize];
    let mut frames = Vec::with_capacity(parsed_frames.len());
    let mut total_duration = 0.0f64;
    let mut total_output_bytes = 0u64;
    let mut before_render: Option<Vec<[u8; 4]>> = None;
    for (index, frame) in parsed_frames.iter().enumerate() {
        if u64::from(frame.width) * u64::from(frame.height) > MAX_FRAME_PIXELS {
            return fail("FRAME_TOO_LARGE", "APNG frame exceeds 64M pixels");
        }
        if index > 0 {
            let previous = &parsed_frames[index - 1];
            match previous.dispose {
                1 => {
                    for y in previous.y..previous.y.saturating_add(previous.height) {
                        for x in previous.x..previous.x.saturating_add(previous.width) {
                            canvas_pixels[(y * canvas_width + x) as usize] = [0, 0, 0, 0];
                        }
                    }
                }
                2 => {
                    if let Some(saved) = before_render.take() {
                        canvas_pixels = saved;
                    }
                }
                _ => {}
            }
        }
        let saved_before = canvas_pixels.clone();
        let decoded = match decode_frame_data(frame, bit_depth, color_type, palette, transparency, canvas_width, canvas_height) {
            Ok(decoded) => decoded,
            Err(message) => {
                let mut split = message.splitn(2, ':');
                let code = split.next().unwrap_or("DECODE_FAILED");
                return fail(code, split.next().unwrap_or(&message));
            }
        };
        if frame.uses_default {
            // 默认图是整幅画布；仅取 fcTL 矩形。
            if frame.width > decoded.width() || frame.height > decoded.height() {
                return fail("INVALID_APNG_FRAME", "default image is smaller than its frame rectangle");
            }
            for y in 0..frame.height {
                for x in 0..frame.width {
                    let source_pixel = decoded.get_pixel(frame.x + x, frame.y + y).0;
                    let target = &mut canvas_pixels[((frame.y + y) * canvas_width + frame.x + x) as usize];
                    *target = if frame.blend == 0 { source_pixel } else { blend_over(*target, source_pixel) };
                }
            }
        } else {
            for y in 0..frame.height {
                for x in 0..frame.width {
                    let source_pixel = decoded.get_pixel(x, y).0;
                    let target = &mut canvas_pixels[((frame.y + y) * canvas_width + frame.x + x) as usize];
                    *target = if frame.blend == 0 { source_pixel } else { blend_over(*target, source_pixel) };
                }
            }
        }
        let image: RgbaImage = RgbaImage::from_fn(canvas_width, canvas_height, |x, y| Rgba(canvas_pixels[(y * canvas_width + x) as usize]));
        let png = match encode_png(&image) {
            Ok(png) => png,
            Err(message) => return fail("ENCODE_FAILED", message),
        };
        total_output_bytes += png.len() as u64;
        if total_output_bytes > MAX_OUTPUT_BYTES {
            return fail("OUTPUT_TOO_LARGE", "APNG decoded output exceeds 512MB");
        }
        let duration = delay_ms(frame.delay_num, frame.delay_den);
        total_duration += duration;
        frames.push(ApngDecodedFrame {
            index: index as u32,
            duration_ms: duration,
            dispose_op: frame.dispose,
            dispose_op_name: dispose_name(frame.dispose).to_string(),
            blend_op: frame.blend,
            blend_op_name: blend_name(frame.blend).to_string(),
            x: frame.x,
            y: frame.y,
            width: frame.width,
            height: frame.height,
            png_base64: BASE64.encode(png),
        });
        before_render = Some(saved_before);
    }
    serde_json::to_string(&ApngFramesSuccess {
        ok: true,
        animated: true,
        canvas,
        loop_count: info["loopCount"].as_u64().unwrap_or(0) as u32,
        total_duration_ms: total_duration,
        frames,
    }).expect("apng frames serialization")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::png_meta::parse_chunks;

    fn zlib_raw(width: u32, height: u32, pixel: [u8; 4]) -> Vec<u8> {
        let mut raw = Vec::new();
        for _ in 0..height {
            raw.push(0);
            for _ in 0..width { raw.extend_from_slice(&pixel); }
        }
        let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(&raw).unwrap();
        encoder.finish().unwrap()
    }

    struct FrameSpec { width: u32, height: u32, x: u32, y: u32, delay_num: u16, delay_den: u16, dispose: u8, blend: u8, use_idat: bool, color: [u8; 4] }

    fn apng_with_frames(specs: &[FrameSpec]) -> Vec<u8> {
        let width = 4u32;
        let height = 4u32;
        // default full red image via image crate
        let default: RgbaImage = RgbaImage::from_pixel(width, height, Rgba([255, 0, 0, 255]));
        let png = encode_png(&default).unwrap();
        let chunks = parse_chunks(&png).unwrap();
        let mut out = png_meta::PNG_SIGNATURE.to_vec();
        let ihdr = &chunks[0];
        out.extend_from_slice(&png[ihdr.offset as usize..(ihdr.offset as usize + 12 + ihdr.length as usize)]);
        let mut actl = Vec::new();
        actl.extend_from_slice(&(specs.len() as u32).to_be_bytes());
        actl.extend_from_slice(&2u32.to_be_bytes());
        out.extend_from_slice(&encode_chunk(b"acTL", &actl));
        let mut seq = 0u32;
        for spec in specs {
            let mut fctl = Vec::new();
            fctl.extend_from_slice(&seq.to_be_bytes()); seq += 1;
            fctl.extend_from_slice(&spec.width.to_be_bytes());
            fctl.extend_from_slice(&spec.height.to_be_bytes());
            fctl.extend_from_slice(&spec.x.to_be_bytes());
            fctl.extend_from_slice(&spec.y.to_be_bytes());
            fctl.extend_from_slice(&spec.delay_num.to_be_bytes());
            fctl.extend_from_slice(&spec.delay_den.to_be_bytes());
            fctl.push(spec.dispose);
            fctl.push(spec.blend);
            out.extend_from_slice(&encode_chunk(b"fcTL", &fctl));
            if spec.use_idat {
                let idat = chunks.iter().find(|chunk| chunk.chunk_type == "IDAT").unwrap();
                out.extend_from_slice(&png[idat.offset as usize..(idat.offset as usize + 12 + idat.length as usize)]);
            } else {
                let mut fdat = Vec::new();
                fdat.extend_from_slice(&seq.to_be_bytes()); seq += 1;
                fdat.extend_from_slice(&zlib_raw(spec.width, spec.height, spec.color));
                out.extend_from_slice(&encode_chunk(b"fdAT", &fdat));
            }
        }
        out.extend_from_slice(&encode_chunk(b"IEND", b""));
        out
    }

    fn png_pixels(base64: &str) -> RgbaImage {
        image::load_from_memory(&BASE64.decode(base64).unwrap()).unwrap().to_rgba8()
    }

    #[test]
    fn composes_frames_with_dispose_and_blend() {
        let specs = [
            FrameSpec { width: 4, height: 4, x: 0, y: 0, delay_num: 10, delay_den: 100, dispose: 0, blend: 0, use_idat: true, color: [0, 0, 0, 0] },
            FrameSpec { width: 2, height: 2, x: 1, y: 1, delay_num: 2, delay_den: 100, dispose: 1, blend: 0, use_idat: false, color: [0, 255, 0, 255] },
            FrameSpec { width: 1, height: 1, x: 0, y: 0, delay_num: 5, delay_den: 0, dispose: 0, blend: 1, use_idat: false, color: [0, 0, 255, 128] },
        ];
        let source = apng_with_frames(&specs);
        let result: serde_json::Value = serde_json::from_str(&apng_frames_json(&source)).unwrap();
        assert_eq!(result["ok"], true);
        assert_eq!(result["animated"], true);
        assert_eq!(result["totalDurationMs"], 170.0);
        assert_eq!(result["loopCount"], 2);
        let frames = result["frames"].as_array().unwrap();
        assert_eq!(frames.len(), 3);
        let frame0 = png_pixels(frames[0]["pngBase64"].as_str().unwrap());
        assert_eq!(frame0.get_pixel(0, 0).0, [255, 0, 0, 255]);
        let frame1 = png_pixels(frames[1]["pngBase64"].as_str().unwrap());
        assert_eq!(frame1.get_pixel(1, 1).0, [0, 255, 0, 255]);
        assert_eq!(frame1.get_pixel(0, 0).0, [255, 0, 0, 255]);
        // frame1 dispose BACKGROUND clears its rect; frame2 blends semi-transparent blue at (0,0).
        let frame2 = png_pixels(frames[2]["pngBase64"].as_str().unwrap());
        let blended = frame2.get_pixel(0, 0).0;
        // OVER: 半透明蓝叠在红色上 ⇒ alpha 255，蓝色约 50%。
        assert_eq!(blended[3], 255);
        assert!(blended[0] > 100 && blended[0] < 160);
        assert!(blended[2] > 100 && blended[2] < 160);
        assert_eq!(frame2.get_pixel(1, 1).0[3], 0);
    }

    #[test]
    fn previous_dispose_restores_pre_frame_canvas() {
        let specs = [
            FrameSpec { width: 4, height: 4, x: 0, y: 0, delay_num: 1, delay_den: 10, dispose: 0, blend: 0, use_idat: true, color: [0, 0, 0, 0] },
            FrameSpec { width: 2, height: 2, x: 0, y: 0, delay_num: 1, delay_den: 10, dispose: 2, blend: 0, use_idat: false, color: [0, 255, 0, 255] },
            FrameSpec { width: 1, height: 1, x: 0, y: 0, delay_num: 1, delay_den: 10, dispose: 0, blend: 0, use_idat: false, color: [0, 0, 255, 255] },
        ];
        let result: serde_json::Value = serde_json::from_str(&apng_frames_json(&apng_with_frames(&specs))).unwrap();
        let frames = result["frames"].as_array().unwrap();
        let frame2 = png_pixels(frames[2]["pngBase64"].as_str().unwrap());
        assert_eq!(frame2.get_pixel(0, 0).0, [0, 0, 255, 255]);
        assert_eq!(frame2.get_pixel(3, 3).0, [255, 0, 0, 255]);
    }

    #[test]
    fn non_animated_and_bad_frame_data_are_structured() {
        let default = encode_png(&RgbaImage::from_pixel(2, 2, Rgba([1, 2, 3, 255]))).unwrap();
        let info: serde_json::Value = serde_json::from_str(&apng_frames_json(&default)).unwrap();
        assert_eq!(info["ok"], true);
        assert_eq!(info["animated"], false);
        assert_eq!(info["frames"].as_array().unwrap().len(), 0);

        let specs = [
            FrameSpec { width: 4, height: 4, x: 0, y: 0, delay_num: 1, delay_den: 10, dispose: 0, blend: 0, use_idat: true, color: [0, 0, 0, 0] },
            FrameSpec { width: 2, height: 2, x: 0, y: 0, delay_num: 1, delay_den: 10, dispose: 0, blend: 0, use_idat: false, color: [0, 255, 0, 255] },
        ];
        let mut broken = apng_with_frames(&specs);
        // Corrupt the last fdAT payload's zlib data (before its CRC): flip a byte in the payload.
        let fdat = broken.windows(4).position(|window| window == b"fdAT").unwrap();
        broken[fdat + 12] ^= 0xff;
        // Re-encode the chunk CRC is not updated => container CRC error; parser rejects before decode.
        let result: serde_json::Value = serde_json::from_str(&apng_frames_json(&broken)).unwrap();
        assert_eq!(result["ok"], false);
    }
    #[test]
    fn bad_zlib_with_valid_crc_reports_decode_error() {
        let specs = [
            FrameSpec { width: 4, height: 4, x: 0, y: 0, delay_num: 1, delay_den: 10, dispose: 0, blend: 0, use_idat: true, color: [0, 0, 0, 0] },
            FrameSpec { width: 2, height: 2, x: 0, y: 0, delay_num: 1, delay_den: 10, dispose: 0, blend: 0, use_idat: false, color: [0, 255, 0, 255] },
        ];
        let valid = apng_with_frames(&specs);
        let chunks = parse_chunks(&valid).unwrap();
        let fdat = chunks.iter().find(|chunk| chunk.chunk_type == "fdAT").unwrap();
        let start = fdat.offset as usize;
        let end = start + 12 + fdat.length as usize;
        let original_payload = &valid[fdat.offset as usize + 8..fdat.offset as usize + 8 + fdat.length as usize];
        let mut invalid_payload = vec![0u8; fdat.length as usize];
        invalid_payload[..4].copy_from_slice(&original_payload[..4]);
        let mut broken = Vec::new();
        broken.extend_from_slice(&valid[..start]);
        broken.extend_from_slice(&encode_chunk(b"fdAT", &invalid_payload));
        broken.extend_from_slice(&valid[end..]);
        let result: serde_json::Value = serde_json::from_str(&apng_frames_json(&broken)).unwrap();
        assert_eq!(result["ok"], false);
        assert!(matches!(result["error"]["code"].as_str(), Some("DECODE_FAILED") | Some("INVALID_APNG_FRAME")));
    }

    #[test]
    fn rejects_canvas_over_limit() {
        let base = encode_png(&RgbaImage::from_pixel(1, 1, Rgba([1, 2, 3, 255]))).unwrap();
        let chunks = parse_chunks(&base).unwrap();
        let mut out = png_meta::PNG_SIGNATURE.to_vec();
        let mut ihdr = Vec::new();
        ihdr.extend_from_slice(&5000u32.to_be_bytes());
        ihdr.extend_from_slice(&4000u32.to_be_bytes());
        ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
        out.extend_from_slice(&encode_chunk(b"IHDR", &ihdr));
        out.extend_from_slice(&encode_chunk(b"acTL", &[0, 0, 0, 1, 0, 0, 0, 0]));
        let mut fctl = Vec::new();
        fctl.extend_from_slice(&0u32.to_be_bytes());
        fctl.extend_from_slice(&1u32.to_be_bytes());
        fctl.extend_from_slice(&1u32.to_be_bytes());
        fctl.extend_from_slice(&0u32.to_be_bytes());
        fctl.extend_from_slice(&0u32.to_be_bytes());
        fctl.extend_from_slice(&1u16.to_be_bytes());
        fctl.extend_from_slice(&10u16.to_be_bytes());
        fctl.push(0);
        fctl.push(0);
        out.extend_from_slice(&encode_chunk(b"fcTL", &fctl));
        let idat = chunks.iter().find(|chunk| chunk.chunk_type == "IDAT").unwrap();
        out.extend_from_slice(&base[idat.offset as usize..(idat.offset as usize + 12 + idat.length as usize)]);
        out.extend_from_slice(&encode_chunk(b"IEND", b""));
        let result: serde_json::Value = serde_json::from_str(&apng_frames_json(&out)).unwrap();
        assert_eq!(result["error"]["code"], "CANVAS_TOO_LARGE");
    }

}
