//! VIDEO-01：帧序列 → APNG 编码（MP4 抽帧导入的 Rust 权威编码器）。
//!
//! 输入 JSON：`{canvas:{width,height}, loopCount?:u32, frames:[{pngBase64,durationMs}]}`。
//! 输出合法 APNG：IHDR + acTL + 首帧 fcTL/IDAT + 后续 fcTL/fdAT + IEND，
//! dispose NONE/blend SOURCE，duration/loop 原样写入，CRC 重算并自检。

use std::io::{Cursor, Write};

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use flate2::write::ZlibEncoder;
use flate2::Compression;
use image::{DynamicImage, ImageFormat, RgbaImage};
use serde::Deserialize;
use serde_json::Value;

use crate::png_meta::{self, encode_chunk, parse_chunks};

const MAX_FRAMES: usize = 600;
const MAX_CANVAS_PIXELS: u64 = 8_294_400;
const MAX_OUTPUT_BYTES: u64 = 256 * 1024 * 1024;
const MAX_LOOP_COUNT: u32 = 65_535;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EncodeCanvas {
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EncodeFrame {
    pub png_base64: String,
    pub duration_ms: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApngEncodeRequest {
    pub canvas: EncodeCanvas,
    #[serde(default)]
    pub loop_count: Option<u32>,
    pub frames: Vec<EncodeFrame>,
}

fn fail(code: &str, message: impl Into<String>) -> String {
    serde_json::json!({ "ok": false, "error": { "code": code, "message": message.into() } }).to_string()
}

fn delay_fields(duration_ms: f64) -> Result<(u16, u16), String> {
    if !duration_ms.is_finite() || duration_ms < 1.0 || duration_ms > 65_535.0 {
        return Err(format!("duration {duration_ms} ms is outside 1–65535"));
    }
    Ok((duration_ms.round() as u16, 1000))
}

fn png_idat(png: &[u8]) -> Result<Vec<u8>, String> {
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

fn encode_apng(width: u32, height: u32, loop_count: u32, images: &[RgbaImage], durations: &[f64]) -> Result<Vec<u8>, String> {
    let mut output = png_meta::PNG_SIGNATURE.to_vec();
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&width.to_be_bytes());
    ihdr.extend_from_slice(&height.to_be_bytes());
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
    output.extend_from_slice(&encode_chunk(b"IHDR", &ihdr));
    let mut actl = Vec::new();
    actl.extend_from_slice(&(images.len() as u32).to_be_bytes());
    actl.extend_from_slice(&loop_count.to_be_bytes());
    output.extend_from_slice(&encode_chunk(b"acTL", &actl));
    let mut sequence = 0u32;
    for (index, image) in images.iter().enumerate() {
        let png = encode_png(image)?;
        let data = png_idat(&png)?;
        let (delay_num, delay_den) = delay_fields(durations[index])?;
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
    Ok(output)
}

/// 帧序列编码；成功/失败均为结构化 JSON。
pub fn apng_encode_json(request_json: &str) -> String {
    let request: ApngEncodeRequest = match serde_json::from_str(request_json) {
        Ok(request) => request,
        Err(error) => return fail("INVALID_REQUEST", format!("request JSON is invalid: {error}")),
    };
    if request.canvas.width == 0 || request.canvas.height == 0 {
        return fail("INVALID_CANVAS", "canvas dimensions must be non-zero");
    }
    if u64::from(request.canvas.width) * u64::from(request.canvas.height) > MAX_CANVAS_PIXELS {
        return fail("CANVAS_TOO_LARGE", "canvas exceeds 4K (8,294,400 pixels)");
    }
    if request.frames.is_empty() {
        return fail("FRAME_LIMIT", "at least one frame is required");
    }
    if request.frames.len() > MAX_FRAMES {
        return fail("FRAME_LIMIT", "at most 600 frames are allowed");
    }
    let loop_count = request.loop_count.unwrap_or(0);
    if loop_count > MAX_LOOP_COUNT {
        return fail("INVALID_LOOP", format!("loopCount must be 0–{MAX_LOOP_COUNT}"));
    }
    let mut images = Vec::with_capacity(request.frames.len());
    let mut durations = Vec::with_capacity(request.frames.len());
    for (index, frame) in request.frames.iter().enumerate() {
        let png = match BASE64.decode(&frame.png_base64) {
            Ok(png) => png,
            Err(error) => return fail("INVALID_FRAME", format!("frame {index} base64 is invalid: {error}")),
        };
        let image = match image::load_from_memory(&png) {
            Ok(image) => image.to_rgba8(),
            Err(error) => return fail("INVALID_FRAME", format!("frame {index} PNG cannot be decoded: {error}")),
        };
        if image.dimensions() != (request.canvas.width, request.canvas.height) {
            return fail("FRAME_SIZE_MISMATCH", format!("frame {index} is {:?}, expected {}×{}", image.dimensions(), request.canvas.width, request.canvas.height));
        }
        if delay_fields(frame.duration_ms).is_err() {
            return fail("INVALID_FRAME", format!("frame {index} duration {} is outside 1–65535 ms", frame.duration_ms));
        }
        images.push(image);
        durations.push(frame.duration_ms);
    }
    let output = match encode_apng(request.canvas.width, request.canvas.height, loop_count, &images, &durations) {
        Ok(output) => output,
        Err(message) => return fail("ENCODE_FAILED", message),
    };
    if output.len() as u64 > MAX_OUTPUT_BYTES {
        return fail("OUTPUT_TOO_LARGE", "encoded APNG exceeds 256MB");
    }
    let check: Value = match serde_json::from_str(&crate::apng::apng_info_json(&output)) {
        Ok(value) => value,
        Err(_) => return fail("ENCODE_FAILED", "encoded APNG self-check failed"),
    };
    if check["ok"] != true || check["numFrames"].as_u64() != Some(images.len() as u64)
        || check["width"].as_u64() != Some(u64::from(request.canvas.width))
        || check["height"].as_u64() != Some(u64::from(request.canvas.height))
        || check["loopCount"].as_u64() != Some(u64::from(loop_count))
    {
        return fail("ENCODE_FAILED", "encoded APNG self-check failed");
    }
    serde_json::json!({
        "ok": true,
        "bytesBase64": BASE64.encode(output),
        "frameCount": images.len(),
        "canvas": { "width": request.canvas.width, "height": request.canvas.height },
        "loopCount": loop_count,
        "totalDurationMs": durations.iter().sum::<f64>(),
    }).to_string()
}


// ---------------------------------------------------------------------------
// VIDEO-05：流式编码会话（逐帧解码→写 chunk→释放像素；不保留全部帧）。
// ---------------------------------------------------------------------------

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

static SESSIONS: OnceLock<Mutex<HashMap<u64, EncodeSession>>> = OnceLock::new();
static NEXT_SESSION_ID: AtomicU64 = AtomicU64::new(1);

struct EncodeSession {
    width: u32,
    height: u32,
    loop_count: u32,
    expected_frames: u32,
    added_frames: u32,
    total_duration_ms: f64,
    sequence: u32,
    output: Vec<u8>,
}

fn sessions() -> &'static Mutex<HashMap<u64, EncodeSession>> {
    SESSIONS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn session_fail(code: &str, message: impl Into<String>) -> String {
    fail(code, message)
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BeginRequest {
    pub canvas: EncodeCanvas,
    #[serde(default)]
    pub loop_count: Option<u32>,
    pub frame_count: u32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddFrameRequest {
    pub session_id: u64,
    pub png_base64: String,
    pub duration_ms: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionRequest {
    pub session_id: u64,
}

fn write_frame_chunk(output: &mut Vec<u8>, width: u32, height: u32, sequence: u32, frame_png: &[u8], duration_ms: f64, first: bool) -> Result<u32, String> {
    let data = png_idat(frame_png)?;
    let (delay_num, delay_den) = delay_fields(duration_ms)?;
    let mut fctl = Vec::new();
    fctl.extend_from_slice(&sequence.to_be_bytes());
    let mut next = sequence + 1;
    fctl.extend_from_slice(&width.to_be_bytes());
    fctl.extend_from_slice(&height.to_be_bytes());
    fctl.extend_from_slice(&0u32.to_be_bytes());
    fctl.extend_from_slice(&0u32.to_be_bytes());
    fctl.extend_from_slice(&delay_num.to_be_bytes());
    fctl.extend_from_slice(&delay_den.to_be_bytes());
    fctl.push(0);
    fctl.push(0);
    output.extend_from_slice(&encode_chunk(b"fcTL", &fctl));
    if first {
        output.extend_from_slice(&encode_chunk(b"IDAT", &data));
    } else {
        let mut fdat = Vec::new();
        fdat.extend_from_slice(&next.to_be_bytes());
        fdat.extend_from_slice(&data);
        output.extend_from_slice(&encode_chunk(b"fdAT", &fdat));
        next += 1;
    }
    Ok(next)
}

pub fn apng_encode_begin_json(request_json: &str) -> String {
    let request: BeginRequest = match serde_json::from_str(request_json) {
        Ok(request) => request,
        Err(error) => return session_fail("INVALID_REQUEST", format!("request JSON is invalid: {error}")),
    };
    if request.canvas.width == 0 || request.canvas.height == 0 {
        return session_fail("INVALID_CANVAS", "canvas dimensions must be non-zero");
    }
    if u64::from(request.canvas.width) * u64::from(request.canvas.height) > MAX_CANVAS_PIXELS {
        return session_fail("CANVAS_TOO_LARGE", "canvas exceeds 4K (8,294,400 pixels)");
    }
    if request.frame_count == 0 || request.frame_count as usize > MAX_FRAMES {
        return session_fail("FRAME_LIMIT", "frameCount must be 1–600");
    }
    let loop_count = request.loop_count.unwrap_or(0);
    if loop_count > MAX_LOOP_COUNT {
        return session_fail("INVALID_LOOP", format!("loopCount must be 0–{MAX_LOOP_COUNT}"));
    }
    let mut output = png_meta::PNG_SIGNATURE.to_vec();
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&request.canvas.width.to_be_bytes());
    ihdr.extend_from_slice(&request.canvas.height.to_be_bytes());
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
    output.extend_from_slice(&encode_chunk(b"IHDR", &ihdr));
    let mut actl = Vec::new();
    actl.extend_from_slice(&request.frame_count.to_be_bytes());
    actl.extend_from_slice(&loop_count.to_be_bytes());
    output.extend_from_slice(&encode_chunk(b"acTL", &actl));
    let id = NEXT_SESSION_ID.fetch_add(1, Ordering::Relaxed);
    sessions().lock().expect("session lock").insert(id, EncodeSession {
        width: request.canvas.width,
        height: request.canvas.height,
        loop_count,
        expected_frames: request.frame_count,
        added_frames: 0,
        total_duration_ms: 0.0,
        sequence: 0,
        output,
    });
    serde_json::json!({ "ok": true, "sessionId": id, "frameCount": request.frame_count, "canvas": { "width": request.canvas.width, "height": request.canvas.height }, "loopCount": loop_count }).to_string()
}

pub fn apng_encode_add_frame_json(request_json: &str) -> String {
    let request: AddFrameRequest = match serde_json::from_str(request_json) {
        Ok(request) => request,
        Err(error) => return session_fail("INVALID_REQUEST", format!("request JSON is invalid: {error}")),
    };
    // 先解码并立即用完即释放；session 锁内只保留编码输出。
    let png = match BASE64.decode(&request.png_base64) {
        Ok(png) => png,
        Err(error) => return session_fail("INVALID_FRAME", format!("frame base64 is invalid: {error}")),
    };
    let image = match image::load_from_memory(&png) {
        Ok(image) => image.to_rgba8(),
        Err(error) => return session_fail("INVALID_FRAME", format!("frame PNG cannot be decoded: {error}")),
    };
    let mut map = sessions().lock().expect("session lock");
    let Some(session) = map.get_mut(&request.session_id) else {
        return session_fail("INVALID_SESSION", "session is unknown, finished or cancelled");
    };
    if image.dimensions() != (session.width, session.height) {
        return session_fail("FRAME_SIZE_MISMATCH", format!("frame is {:?}, expected {}×{}", image.dimensions(), session.width, session.height));
    }
    if session.added_frames >= session.expected_frames {
        return session_fail("FRAME_LIMIT", "more frames than declared");
    }
    if delay_fields(request.duration_ms).is_err() {
        return session_fail("INVALID_FRAME", format!("duration {} is outside 1–65535 ms", request.duration_ms));
    }
    let frame_png = match encode_png(&image) {
        Ok(png) => png,
        Err(error) => return session_fail("ENCODE_FAILED", error),
    };
    drop(image);
    let width = session.width;
    let height = session.height;
    let first = session.added_frames == 0;
    let sequence = session.sequence;
    let mut output = std::mem::take(&mut session.output);
    let result = write_frame_chunk(&mut output, width, height, sequence, &frame_png, request.duration_ms, first);
    session.output = output;
    match result {
        Ok(next) => {
            session.sequence = next;
            session.added_frames += 1;
            session.total_duration_ms += request.duration_ms;
            if session.output.len() as u64 > MAX_OUTPUT_BYTES {
                let id = request.session_id;
                map.remove(&id);
                return session_fail("OUTPUT_TOO_LARGE", "encoded APNG exceeds 256MB");
            }
            serde_json::json!({ "ok": true, "added": session.added_frames, "frameCount": session.expected_frames, "totalDurationMs": session.total_duration_ms }).to_string()
        }
        Err(error) => session_fail("ENCODE_FAILED", error),
    }
}

pub fn apng_encode_finish_json(request_json: &str) -> String {
    let request: SessionRequest = match serde_json::from_str(request_json) {
        Ok(request) => request,
        Err(error) => return session_fail("INVALID_REQUEST", format!("request JSON is invalid: {error}")),
    };
    let Some(mut session) = sessions().lock().expect("session lock").remove(&request.session_id) else {
        return session_fail("INVALID_SESSION", "session is unknown, finished or cancelled");
    };
    if session.added_frames != session.expected_frames {
        return session_fail("FRAME_COUNT_MISMATCH", format!("declared {} frames but received {}", session.expected_frames, session.added_frames));
    }
    session.output.extend_from_slice(&encode_chunk(b"IEND", b""));
    if session.output.len() as u64 > MAX_OUTPUT_BYTES {
        return session_fail("OUTPUT_TOO_LARGE", "encoded APNG exceeds 256MB");
    }
    let check: Value = match serde_json::from_str(&crate::apng::apng_info_json(&session.output)) {
        Ok(value) => value,
        Err(_) => return session_fail("ENCODE_FAILED", "encoded APNG self-check failed"),
    };
    if check["ok"] != true || check["numFrames"].as_u64() != Some(u64::from(session.expected_frames))
        || check["width"].as_u64() != Some(u64::from(session.width)) || check["height"].as_u64() != Some(u64::from(session.height))
    {
        return session_fail("ENCODE_FAILED", "encoded APNG self-check failed");
    }
    serde_json::json!({
        "ok": true,
        "bytesBase64": BASE64.encode(&session.output),
        "frameCount": session.added_frames,
        "canvas": { "width": session.width, "height": session.height },
        "loopCount": session.loop_count,
        "totalDurationMs": session.total_duration_ms,
    }).to_string()
}

pub fn apng_encode_cancel_json(request_json: &str) -> String {
    let request: SessionRequest = match serde_json::from_str(request_json) {
        Ok(request) => request,
        Err(error) => return session_fail("INVALID_REQUEST", format!("request JSON is invalid: {error}")),
    };
    if sessions().lock().expect("session lock").remove(&request.session_id).is_none() {
        return session_fail("INVALID_SESSION", "session is unknown, finished or cancelled");
    }
    serde_json::json!({ "ok": true, "cancelled": true }).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgba, RgbaImage};

    fn png(width: u32, height: u32, color: [u8; 4]) -> String {
        BASE64.encode(encode_png(&RgbaImage::from_pixel(width, height, Rgba(color))).unwrap())
    }

    fn request(frames: Value) -> String {
        serde_json::json!({ "canvas": { "width": 4, "height": 3 }, "loopCount": 2, "frames": frames }).to_string()
    }

    fn response(json: &str) -> Value { serde_json::from_str(json).unwrap() }

    #[test]
    fn encodes_frames_and_round_trips_pixels_durations_loop() {
        let frames = serde_json::json!([
            { "pngBase64": png(4, 3, [255, 0, 0, 255]), "durationMs": 100.0 },
            { "pngBase64": png(4, 3, [0, 255, 0, 128]), "durationMs": 20.0 },
            { "pngBase64": png(4, 3, [0, 0, 255, 255]), "durationMs": 50.0 }
        ]);
        let result = response(&apng_encode_json(&request(frames)));
        assert_eq!(result["ok"], true);
        assert_eq!(result["frameCount"], 3);
        assert_eq!(result["loopCount"], 2);
        assert_eq!(result["totalDurationMs"], 170.0);
        let output = BASE64.decode(result["bytesBase64"].as_str().unwrap()).unwrap();
        let info = response(&crate::apng::apng_info_json(&output));
        assert_eq!(info["numFrames"], 3);
        assert_eq!(info["loopCount"], 2);
        let frames = response(&crate::apng_frames::apng_frames_json(&output));
        let alpha = image::load_from_memory(&BASE64.decode(frames["frames"][1]["pngBase64"].as_str().unwrap()).unwrap()).unwrap().to_rgba8();
        assert_eq!(alpha.get_pixel(0, 0).0, [0, 255, 0, 128]);
        assert_eq!(frames["frames"][2]["durationMs"], 50.0);
    }

    #[test]
    fn rejects_invalid_frames_and_limits() {
        assert_eq!(response(&apng_encode_json(&request(serde_json::json!([]))))["error"]["code"], "FRAME_LIMIT");
        let wrong = serde_json::json!([{ "pngBase64": png(3, 3, [1, 2, 3, 255]), "durationMs": 10.0 }]);
        assert_eq!(response(&apng_encode_json(&request(wrong)))["error"]["code"], "FRAME_SIZE_MISMATCH");
        let bad_base64 = serde_json::json!([{ "pngBase64": "not-base64", "durationMs": 10.0 }]);
        assert_eq!(response(&apng_encode_json(&request(bad_base64)))["error"]["code"], "INVALID_FRAME");
        let zero_duration = serde_json::json!([{ "pngBase64": png(4, 3, [1, 2, 3, 255]), "durationMs": 0.0 }]);
        assert_eq!(response(&apng_encode_json(&request(zero_duration)))["error"]["code"], "INVALID_FRAME");
        let large_canvas = serde_json::json!({ "canvas": { "width": 5000, "height": 5000 }, "frames": [] }).to_string();
        assert_eq!(response(&apng_encode_json(&large_canvas))["error"]["code"], "CANVAS_TOO_LARGE");
        let too_many = serde_json::json!({
            "canvas": { "width": 1, "height": 1 },
            "frames": (0..601).map(|_| serde_json::json!({ "pngBase64": png(1, 1, [0, 0, 0, 255]), "durationMs": 10.0 })).collect::<Vec<_>>()
        }).to_string();
        assert_eq!(response(&apng_encode_json(&too_many))["error"]["code"], "FRAME_LIMIT");
    }
    fn begin(canvas: (u32, u32), frames: u32, loop_count: u32) -> Value {
        response(&apng_encode_begin_json(&serde_json::json!({ "canvas": { "width": canvas.0, "height": canvas.1 }, "frameCount": frames, "loopCount": loop_count }).to_string()))
    }

    fn add_frame(session: u64, frame_png: &str, duration_ms: f64) -> Value {
        response(&apng_encode_add_frame_json(&serde_json::json!({ "sessionId": session, "pngBase64": frame_png, "durationMs": duration_ms }).to_string()))
    }

    fn finish(session: u64) -> Value {
        response(&apng_encode_finish_json(&serde_json::json!({ "sessionId": session }).to_string()))
    }

    #[test]
    fn streaming_encodes_288_frames_and_1080p_without_keeping_all_frames() {
        let frame_png = png(32, 32, [10, 20, 30, 255]);
        let begin_result = begin((32, 32), 288, 2);
        assert_eq!(begin_result["ok"], true);
        let session = begin_result["sessionId"].as_u64().unwrap();
        for _ in 0..288 {
            let added = add_frame(session, &frame_png, 10.0);
            assert_eq!(added["ok"], true, "{added}");
        }
        let finished = finish(session);
        assert_eq!(finished["ok"], true);
        assert_eq!(finished["frameCount"], 288);
        assert_eq!(finished["totalDurationMs"], 2880.0);
        let output = BASE64.decode(finished["bytesBase64"].as_str().unwrap()).unwrap();
        let info = response(&crate::apng::apng_info_json(&output));
        assert_eq!(info["numFrames"], 288);
        assert_eq!(info["loopCount"], 2);
        assert_eq!(info["width"], 32);
        assert_eq!(output[..8], png_meta::PNG_SIGNATURE);

        let large_png = png(1920, 1080, [1, 2, 3, 255]);
        let begin_result = begin((1920, 1080), 2, 0);
        assert_eq!(begin_result["ok"], true);
        let session = begin_result["sessionId"].as_u64().unwrap();
        assert_eq!(add_frame(session, &large_png, 100.0)["ok"], true);
        assert_eq!(add_frame(session, &large_png, 100.0)["ok"], true);
        let finished = finish(session);
        assert_eq!(finished["ok"], true);
        let output = BASE64.decode(finished["bytesBase64"].as_str().unwrap()).unwrap();
        let info = response(&crate::apng::apng_info_json(&output));
        assert_eq!(info["width"], 1920);
        assert_eq!(info["height"], 1080);
        assert_eq!(info["numFrames"], 2);
    }

    #[test]
    fn streaming_errors_cancel_and_limits() {
        assert_eq!(begin((5000, 5000), 1, 0)["error"]["code"], "CANVAS_TOO_LARGE");
        assert_eq!(begin((32, 32), 601, 0)["error"]["code"], "FRAME_LIMIT");
        let unknown = response(&apng_encode_add_frame_json(&serde_json::json!({ "sessionId": 999999, "pngBase64": png(1, 1, [0, 0, 0, 255]), "durationMs": 10.0 }).to_string()));
        assert_eq!(unknown["error"]["code"], "INVALID_SESSION");

        let session = begin((32, 32), 2, 0)["sessionId"].as_u64().unwrap();
        assert_eq!(add_frame(session, &png(1, 1, [0, 0, 0, 255]), 10.0)["error"]["code"], "FRAME_SIZE_MISMATCH");
        assert_eq!(add_frame(session, &png(32, 32, [0, 0, 0, 255]), 0.0)["error"]["code"], "INVALID_FRAME");
        assert_eq!(finish(session)["error"]["code"], "FRAME_COUNT_MISMATCH");
        assert_eq!(add_frame(session, &png(32, 32, [0, 0, 0, 255]), 10.0)["error"]["code"], "INVALID_SESSION");

        let session = begin((32, 32), 2, 0)["sessionId"].as_u64().unwrap();
        let cancelled = response(&apng_encode_cancel_json(&serde_json::json!({ "sessionId": session }).to_string()));
        assert_eq!(cancelled["ok"], true);
        assert_eq!(finish(session)["error"]["code"], "INVALID_SESSION");
    }

    #[test]
    fn streaming_matches_one_shot_structure() {
        let frames = serde_json::json!([
            { "pngBase64": png(4, 3, [255, 0, 0, 255]), "durationMs": 100.0 },
            { "pngBase64": png(4, 3, [0, 0, 255, 128]), "durationMs": 50.0 }
        ]);
        let one_shot = response(&apng_encode_json(&request(frames)));
        let one_shot_bytes = BASE64.decode(one_shot["bytesBase64"].as_str().unwrap()).unwrap();
        let session = begin((4, 3), 2, 2)["sessionId"].as_u64().unwrap();
        assert_eq!(add_frame(session, &png(4, 3, [255, 0, 0, 255]), 100.0)["ok"], true);
        assert_eq!(add_frame(session, &png(4, 3, [0, 0, 255, 128]), 50.0)["ok"], true);
        let streamed = finish(session);
        let streamed_bytes = BASE64.decode(streamed["bytesBase64"].as_str().unwrap()).unwrap();
        let one_info = response(&crate::apng::apng_info_json(&one_shot_bytes));
        let stream_info = response(&crate::apng::apng_info_json(&streamed_bytes));
        assert_eq!(one_info["numFrames"], stream_info["numFrames"]);
        assert_eq!(one_info["loopCount"], stream_info["loopCount"]);
        let one_frames = response(&crate::apng_frames::apng_frames_json(&one_shot_bytes));
        let stream_frames = response(&crate::apng_frames::apng_frames_json(&streamed_bytes));
        assert_eq!(one_frames["frames"][1]["pngBase64"], stream_frames["frames"][1]["pngBase64"]);
    }

}
