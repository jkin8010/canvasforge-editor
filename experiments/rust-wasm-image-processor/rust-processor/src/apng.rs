//! E6-APNG-01：APNG 容器/帧信息解析（只读，不做像素解码）。
//!
//! - 复用 `png_meta::parse_chunks` 校验签名/chunk/CRC/结构；
//! - 无 acTL ⇒ animated=false（普通 PNG 合法）；
//! - acTL → 按 sequence 解析 fcTL/fdAT；默认图像（IDAT）可作为首帧；
//! - 帧矩形越界、帧数不符、sequence 不连续/重复 ⇒ `INVALID_APNG`，不 panic。

use serde::Serialize;
use serde_json::json;

use crate::png_meta::{self, PngChunkInfo};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApngFrame {
    pub index: u32,
    pub sequence_number: u32,
    pub width: u32,
    pub height: u32,
    pub x_offset: u32,
    pub y_offset: u32,
    pub delay_num: u16,
    pub delay_den: u16,
    pub delay_ms: f64,
    pub dispose_op: u8,
    pub dispose_op_name: String,
    pub blend_op: u8,
    pub blend_op_name: String,
    pub data_chunks: u32,
    pub data_bytes: u32,
    pub uses_default_image: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApngInfo {
    pub ok: bool,
    pub animated: bool,
    pub width: u32,
    pub height: u32,
    pub loop_count: u32,
    pub num_frames: u32,
    pub frames: Vec<ApngFrame>,
    pub diagnostics: Vec<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApngInfoErrorBody {
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApngInfoError {
    pub ok: bool,
    pub error: ApngInfoErrorBody,
}

fn fail(code: &str, message: impl Into<String>) -> String {
    serde_json::to_string(&ApngInfoError {
        ok: false,
        error: ApngInfoErrorBody { code: code.to_string(), message: message.into() },
    }).expect("apng error serialization")
}

fn chunk_data<'a>(source: &'a [u8], chunk: &PngChunkInfo) -> &'a [u8] {
    let start = chunk.offset as usize + 8;
    &source[start..start + chunk.length as usize]
}

fn u16_be(data: &[u8], offset: usize) -> Option<u16> {
    data.get(offset..offset + 2).map(|slice| u16::from_be_bytes([slice[0], slice[1]]))
}

fn u32_be(data: &[u8], offset: usize) -> Option<u32> {
    data.get(offset..offset + 4).map(|slice| u32::from_be_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

fn dispose_name(op: u8) -> &'static str {
    match op {
        0 => "NONE",
        1 => "BACKGROUND",
        2 => "PREVIOUS",
        _ => "UNKNOWN",
    }
}

fn blend_name(op: u8) -> &'static str {
    match op {
        0 => "SOURCE",
        1 => "OVER",
        _ => "UNKNOWN",
    }
}

fn delay_ms(num: u16, den: u16) -> f64 {
    let denominator = if den == 0 { 100 } else { den };
    f64::from(num) / f64::from(denominator) * 1000.0
}

struct FrameBuilder {
    sequence_number: u32,
    width: u32,
    height: u32,
    x_offset: u32,
    y_offset: u32,
    delay_num: u16,
    delay_den: u16,
    dispose_op: u8,
    blend_op: u8,
    data_chunks: u32,
    data_bytes: u32,
    uses_default_image: bool,
}

fn finish_frame(index: u32, frame: FrameBuilder) -> ApngFrame {
    ApngFrame {
        index,
        sequence_number: frame.sequence_number,
        width: frame.width,
        height: frame.height,
        x_offset: frame.x_offset,
        y_offset: frame.y_offset,
        delay_num: frame.delay_num,
        delay_den: frame.delay_den,
        delay_ms: delay_ms(frame.delay_num, frame.delay_den),
        dispose_op: frame.dispose_op,
        dispose_op_name: dispose_name(frame.dispose_op).to_string(),
        blend_op: frame.blend_op,
        blend_op_name: blend_name(frame.blend_op).to_string(),
        data_chunks: frame.data_chunks,
        data_bytes: frame.data_bytes,
        uses_default_image: frame.uses_default_image,
    }
}

/// 解析 APNG；成功/失败均为结构化 JSON。
pub fn apng_info_json(source: &[u8]) -> String {
    let chunks = match png_meta::parse_chunks(source) {
        Ok(chunks) => chunks,
        Err(error) => return fail(error.code, error.message),
    };
    let ihdr = &chunks[0];
    let ihdr_data = chunk_data(source, ihdr);
    let Some(width) = u32_be(ihdr_data, 0) else {
        return fail("INVALID_APNG", "IHDR is truncated");
    };
    let Some(height) = u32_be(ihdr_data, 4) else {
        return fail("INVALID_APNG", "IHDR is truncated");
    };
    let Some(actl_index) = chunks.iter().position(|chunk| chunk.chunk_type == "acTL") else {
        return serde_json::to_string(&ApngInfo {
            ok: true,
            animated: false,
            width,
            height,
            loop_count: 0,
            num_frames: 0,
            frames: Vec::new(),
            diagnostics: Vec::new(),
        }).expect("apng info serialization");
    };
    let first_idat = chunks.iter().position(|chunk| chunk.chunk_type == "IDAT").unwrap_or(usize::MAX);
    if actl_index > first_idat {
        return fail("INVALID_APNG", "acTL must appear before IDAT");
    }
    let actl = chunk_data(source, &chunks[actl_index]);
    if actl.len() != 8 {
        return fail("INVALID_APNG", "acTL must be 8 bytes");
    }
    let num_frames = u32_be(actl, 0).expect("acTL frames");
    let loop_count = u32_be(actl, 4).expect("acTL plays");
    if num_frames == 0 {
        return fail("INVALID_APNG", "acTL num_frames must be at least 1");
    }
    let mut expected_sequence = 0u32;
    let mut frames: Vec<ApngFrame> = Vec::new();
    let mut current: Option<FrameBuilder> = None;
    let mut default_image_used = false;
    for chunk in chunks.iter().skip(actl_index + 1) {
        match chunk.chunk_type.as_str() {
            "fcTL" => {
                if let Some(previous) = current.take() {
                    if previous.data_chunks == 0 {
                        return fail("INVALID_APNG", "fcTL is not followed by image data");
                    }
                    frames.push(finish_frame(frames.len() as u32, previous));
                }
                let data = chunk_data(source, chunk);
                if data.len() != 26 {
                    return fail("INVALID_APNG", "fcTL must be 26 bytes");
                }
                let Some(sequence) = u32_be(data, 0) else { return fail("INVALID_APNG", "fcTL is truncated") };
                if sequence != expected_sequence {
                    return fail("INVALID_APNG", format!("fcTL sequence {sequence} is not the expected {expected_sequence}"));
                }
                expected_sequence += 1;
                let Some(frame_width) = u32_be(data, 4) else { return fail("INVALID_APNG", "fcTL width is truncated") };
                let Some(frame_height) = u32_be(data, 8) else { return fail("INVALID_APNG", "fcTL height is truncated") };
                let Some(x_offset) = u32_be(data, 12) else { return fail("INVALID_APNG", "fcTL x_offset is truncated") };
                let Some(y_offset) = u32_be(data, 16) else { return fail("INVALID_APNG", "fcTL y_offset is truncated") };
                let Some(delay_num) = u16_be(data, 20) else { return fail("INVALID_APNG", "fcTL delay_num is truncated") };
                let Some(delay_den) = u16_be(data, 22) else { return fail("INVALID_APNG", "fcTL delay_den is truncated") };
                let dispose_op = data[24];
                let blend_op = data[25];
                if frame_width == 0 || frame_height == 0 || x_offset.checked_add(frame_width).map(|end| end > width).unwrap_or(true) || y_offset.checked_add(frame_height).map(|end| end > height).unwrap_or(true) {
                    return fail("INVALID_APNG", "fcTL frame rectangle is outside the canvas");
                }
                if dispose_op > 2 || blend_op > 1 {
                    return fail("INVALID_APNG", "fcTL dispose/blend operation is invalid");
                }
                current = Some(FrameBuilder {
                    sequence_number: sequence,
                    width: frame_width,
                    height: frame_height,
                    x_offset,
                    y_offset,
                    delay_num,
                    delay_den,
                    dispose_op,
                    blend_op,
                    data_chunks: 0,
                    data_bytes: 0,
                    uses_default_image: false,
                });
            }
            "IDAT" => {
                if let Some(frame) = current.as_mut() {
                    if frames.is_empty() && frame.data_chunks == 0 && !default_image_used {
                        frame.data_chunks += 1;
                        frame.data_bytes = frame.data_bytes.saturating_add(chunk.length);
                        frame.uses_default_image = true;
                        default_image_used = true;
                    }
                }
            }
            "fdAT" => {
                let Some(frame) = current.as_mut() else {
                    return fail("INVALID_APNG", "fdAT appears before any fcTL");
                };
                let data = chunk_data(source, chunk);
                let Some(sequence) = u32_be(data, 0) else { return fail("INVALID_APNG", "fdAT is truncated") };
                if sequence != expected_sequence {
                    return fail("INVALID_APNG", format!("fdAT sequence {sequence} is not the expected {expected_sequence}"));
                }
                expected_sequence += 1;
                frame.data_chunks += 1;
                frame.data_bytes = frame.data_bytes.saturating_add(chunk.length.saturating_sub(4));
            }
            _ => {}
        }
    }
    if let Some(last) = current.take() {
        if last.data_chunks == 0 {
            return fail("INVALID_APNG", "last fcTL is not followed by image data");
        }
        frames.push(finish_frame(frames.len() as u32, last));
    }
    if frames.len() as u32 != num_frames {
        return fail("INVALID_APNG", format!("acTL declares {num_frames} frames but {} fcTL frames were found", frames.len()));
    }
    serde_json::to_string(&ApngInfo {
        ok: true,
        animated: true,
        width,
        height,
        loop_count,
        num_frames,
        frames,
        diagnostics: Vec::new(),
    }).expect("apng info serialization")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::png_meta::encode_chunk;
    use image::{ImageBuffer, Rgba};
    use std::io::Cursor;

    fn base_png() -> Vec<u8> {
        let image: ImageBuffer<Rgba<u8>, Vec<u8>> = ImageBuffer::from_raw(8, 6, vec![10; 8 * 6 * 4]).expect("fixture");
        let mut bytes = Cursor::new(Vec::new());
        image.write_to(&mut bytes, image::ImageFormat::Png).expect("encode");
        bytes.into_inner()
    }

    fn chunk_data(source: &[u8], chunk_type: &str) -> Vec<u8> {
        let chunks = png_meta::parse_chunks(source).expect("valid");
        let chunk = chunks.iter().find(|chunk| chunk.chunk_type == chunk_type).expect("chunk");
        let start = chunk.offset as usize + 8;
        source[start..start + chunk.length as usize].to_vec()
    }

    struct FrameSpec {
        width: u32,
        height: u32,
        x: u32,
        y: u32,
        delay_num: u16,
        delay_den: u16,
        dispose: u8,
        blend: u8,
        use_idat: bool,
        data: Vec<u8>,
    }

    fn make_apng(frames: usize, num_frames: u32, num_plays: u32, specs: &[FrameSpec], sequence_override: Option<u32>) -> Vec<u8> {
        let base = base_png();
        let chunks = png_meta::parse_chunks(&base).expect("base");
        let mut out = png_meta::PNG_SIGNATURE.to_vec();
        let ihdr = &chunks[0];
        out.extend_from_slice(&base[ihdr.offset as usize..(ihdr.offset as usize + 12 + ihdr.length as usize)]);
        let mut actl = Vec::new();
        actl.extend_from_slice(&num_frames.to_be_bytes());
        actl.extend_from_slice(&num_plays.to_be_bytes());
        out.extend_from_slice(&encode_chunk(b"acTL", &actl));
        let mut sequence = 0u32;
        for (index, spec) in specs.iter().take(frames).enumerate() {
            let mut fctl = Vec::new();
            fctl.extend_from_slice(&(sequence_override.unwrap_or(sequence)).to_be_bytes());
            sequence += 1;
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
                out.extend_from_slice(&base[idat.offset as usize..(idat.offset as usize + 12 + idat.length as usize)]);
            } else {
                let mut fdat = Vec::new();
                fdat.extend_from_slice(&(sequence_override.unwrap_or(sequence)).to_be_bytes());
                sequence += 1;
                fdat.extend_from_slice(&spec.data);
                out.extend_from_slice(&encode_chunk(b"fdAT", &fdat));
            }
            let _ = index;
        }
        out.extend_from_slice(&encode_chunk(b"IEND", b""));
        out
    }

    fn specs() -> Vec<FrameSpec> {
        vec![
            FrameSpec { width: 8, height: 6, x: 0, y: 0, delay_num: 1, delay_den: 10, dispose: 0, blend: 0, use_idat: true, data: Vec::new() },
            FrameSpec { width: 4, height: 3, x: 2, y: 1, delay_num: 2, delay_den: 0, dispose: 1, blend: 1, use_idat: false, data: b"frame-1".to_vec() },
            FrameSpec { width: 2, height: 2, x: 3, y: 2, delay_num: 3, delay_den: 100, dispose: 2, blend: 0, use_idat: false, data: b"frame-2".to_vec() },
        ]
    }

    fn response(json: &str) -> serde_json::Value { serde_json::from_str(json).unwrap() }

    #[test]
    fn parses_frames_delays_dispose_blend_and_default_image() {
        let apng = make_apng(3, 3, 0, &specs(), None);
        let info = response(&apng_info_json(&apng));
        assert_eq!(info["ok"], true);
        assert_eq!(info["animated"], true);
        assert_eq!(info["loopCount"], 0);
        assert_eq!(info["numFrames"], 3);
        let frames = info["frames"].as_array().unwrap();
        assert_eq!(frames.len(), 3);
        assert_eq!(frames[0]["width"], 8);
        assert_eq!(frames[0]["delayMs"], 100.0);
        assert_eq!(frames[0]["usesDefaultImage"], true);
        assert_eq!(frames[0]["disposeOpName"], "NONE");
        assert_eq!(frames[0]["blendOpName"], "SOURCE");
        assert_eq!(frames[1]["xOffset"], 2);
        assert_eq!(frames[1]["delayDen"], 0);
        assert_eq!(frames[1]["delayMs"], 20.0);
        assert_eq!(frames[1]["disposeOpName"], "BACKGROUND");
        assert_eq!(frames[1]["blendOpName"], "OVER");
        assert_eq!(frames[2]["delayMs"], 30.0);
        assert_eq!(frames[2]["disposeOpName"], "PREVIOUS");
        assert_eq!(frames[1]["dataChunks"], 1);
    }

    #[test]
    fn ordinary_png_is_not_animated() {
        let info = response(&apng_info_json(&base_png()));
        assert_eq!(info["ok"], true);
        assert_eq!(info["animated"], false);
        assert_eq!(info["frames"].as_array().unwrap().len(), 0);
        assert_eq!(info["width"], 8);
    }

    #[test]
    fn rejects_count_sequence_bounds_and_truncation() {
        let count = response(&apng_info_json(&make_apng(2, 3, 0, &specs(), None)));
        assert_eq!(count["ok"], false);
        assert_eq!(count["error"]["code"], "INVALID_APNG");
        let sequence = response(&apng_info_json(&make_apng(2, 2, 0, &specs(), Some(9))));
        assert_eq!(sequence["error"]["code"], "INVALID_APNG");
        let mut out_of_bounds = specs();
        out_of_bounds[1].x = 7;
        let bounds = response(&apng_info_json(&make_apng(2, 2, 0, &out_of_bounds, None)));
        assert_eq!(bounds["error"]["code"], "INVALID_APNG");
        let apng = make_apng(3, 3, 0, &specs(), None);
        let truncated = response(&apng_info_json(&apng[..apng.len() - 8]));
        assert_eq!(truncated["ok"], false);
        let mut bad_crc = apng.clone();
        let actl = bad_crc.windows(4).position(|window| window == b"acTL").unwrap();
        bad_crc[actl + 4] ^= 0xff;
        let crc = response(&apng_info_json(&bad_crc));
        assert_eq!(crc["error"]["code"], "CRC_MISMATCH");
    }
}
