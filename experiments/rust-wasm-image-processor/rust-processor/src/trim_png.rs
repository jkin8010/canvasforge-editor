//! E5-PNGTRIM-01：按 Alpha 透明边界裁切 PNG（Rust 权威边界计算）。
//!
//! - `alpha > threshold` 视为不透明内容；threshold 是 u8（0–255）；
//! - padding 向四周扩展并 clamp 到图像边界；padding 上限 `MAX_TRIM_PADDING`；
//! - 全透明：`empty=true`，返回原 PNG 字节与原尺寸（绝不产生 0×0）；
//! - 输出为裁切后的 PNG，并带 `bounds` / `original` / `empty` 结构化信息。

use std::io::Cursor;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use serde::{Deserialize, Serialize};

pub const MAX_TRIM_PADDING: u32 = 256;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrimBounds {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrimOriginalSize {
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrimPngResponse {
    pub ok: bool,
    pub empty: bool,
    pub bounds: TrimBounds,
    pub original: TrimOriginalSize,
    pub bytes_base64: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrimPngError {
    pub ok: bool,
    pub code: String,
    pub message: String,
}

/// 计算 alpha 紧边界（不含 padding；空图返回 None）。
fn alpha_bounds(rgba: &image::RgbaImage, threshold: u8) -> Option<TrimBounds> {
    let (width, height) = rgba.dimensions();
    let mut min_x = width;
    let mut min_y = height;
    let mut max_x = 0u32;
    let mut max_y = 0u32;
    let mut found = false;
    for (x, y, pixel) in rgba.enumerate_pixels() {
        if pixel.0[3] > threshold {
            found = true;
            min_x = min_x.min(x);
            min_y = min_y.min(y);
            max_x = max_x.max(x);
            max_y = max_y.max(y);
        }
    }
    if !found {
        return None;
    }
    Some(TrimBounds { x: min_x, y: min_y, width: max_x - min_x + 1, height: max_y - min_y + 1 })
}

fn expand_bounds(bounds: TrimBounds, padding: u32, width: u32, height: u32) -> TrimBounds {
    let padding = padding.min(MAX_TRIM_PADDING);
    let x = bounds.x.saturating_sub(padding);
    let y = bounds.y.saturating_sub(padding);
    let right = (bounds.x + bounds.width).saturating_add(padding).min(width);
    let bottom = (bounds.y + bounds.height).saturating_add(padding).min(height);
    TrimBounds { x, y, width: right.saturating_sub(x).max(1), height: bottom.saturating_sub(y).max(1) }
}

/// 主入口：解 PNG → 计算 bounds/padding → 裁切 PNG。错误以结构化 JSON 返回。
pub fn trim_png_bounds_json(source: &[u8], threshold: u8, padding: u32) -> String {
    let decoded = match image::load_from_memory(source) {
        Ok(image) => image,
        Err(error) => {
            return serde_json::to_string(&TrimPngError {
                ok: false,
                code: "INVALID_PNG".to_string(),
                message: format!("source is not a decodable PNG: {error}"),
            }).unwrap_or_else(|_| "{\"ok\":false,\"code\":\"INVALID_PNG\",\"message\":\"decode failed\"}".to_string());
        }
    };
    let rgba = decoded.to_rgba8();
    let (width, height) = rgba.dimensions();
    let original = TrimOriginalSize { width, height };
    let Some(raw_bounds) = alpha_bounds(&rgba, threshold) else {
        return serde_json::to_string(&TrimPngResponse {
            ok: true,
            empty: true,
            bounds: TrimBounds { x: 0, y: 0, width, height },
            original,
            bytes_base64: BASE64.encode(source),
        }).expect("trim response serialization");
    };
    // E5-PNGMETA-01：源 PNG 必须 chunk/CRC 合法（坏源保持 Trim 失败语义）。
    if let Err(error) = crate::png_meta::parse_chunks(source) {
        return serde_json::to_string(&TrimPngError {
            ok: false,
            code: error.code.to_string(),
            message: error.message,
        }).expect("trim error serialization");
    }
    let bounds = expand_bounds(raw_bounds, padding, width, height);
    let cropped = image::imageops::crop_imm(&rgba, bounds.x, bounds.y, bounds.width, bounds.height).to_image();
    let mut output = Cursor::new(Vec::new());
    if let Err(error) = image::DynamicImage::ImageRgba8(cropped).write_to(&mut output, image::ImageFormat::Png) {
        return serde_json::to_string(&TrimPngError {
            ok: false,
            code: "EXPORT_FAILED".to_string(),
            message: format!("failed to encode trimmed PNG: {error}"),
        }).expect("trim error serialization");
    }
    let encoded = match crate::png_meta::preserve_trim_chunks(source, output.into_inner()) {
        Ok(bytes) => bytes,
        Err(error) => {
            return serde_json::to_string(&TrimPngError {
                ok: false,
                code: error.code.to_string(),
                message: error.message,
            }).expect("trim error serialization");
        }
    };
    serde_json::to_string(&TrimPngResponse {
        ok: true,
        empty: false,
        bounds,
        original,
        bytes_base64: BASE64.encode(encoded),
    }).expect("trim response serialization")
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageBuffer, Rgba};

    fn png(width: u32, height: u32, pixels: &[[u8; 4]]) -> Vec<u8> {
        let image: ImageBuffer<Rgba<u8>, Vec<u8>> = ImageBuffer::from_raw(width, height, pixels.concat()).expect("fixture size");
        let mut bytes = Cursor::new(Vec::new());
        image.write_to(&mut bytes, image::ImageFormat::Png).expect("fixture encode");
        bytes.into_inner()
    }

    fn decode_response(json: &str) -> TrimPngResponse {
        serde_json::from_str(json).expect("response JSON")
    }

    fn transparent(width: u32, height: u32) -> Vec<[u8; 4]> {
        vec![[0, 0, 0, 0]; (width * height) as usize]
    }

    #[test]
    fn threshold_uses_alpha_strictly_greater_than_value() {
        let mut pixels = transparent(3, 1);
        pixels[0][3] = 1;
        pixels[1][3] = 2;
        pixels[2][3] = 255;
        let response = decode_response(&trim_png_bounds_json(&png(3, 1, &pixels), 1, 0));
        assert_eq!(response.bounds, TrimBounds { x: 1, y: 0, width: 2, height: 1 });
        let response255 = decode_response(&trim_png_bounds_json(&png(3, 1, &pixels), 255, 0));
        assert_eq!(response255.bounds, TrimBounds { x: 0, y: 0, width: 3, height: 1 });
    }

    #[test]
    fn padding_expands_and_clamps_to_image_edges() {
        let mut pixels = transparent(5, 4);
        pixels[2 * 5 + 2] = [255, 0, 0, 255];
        let response = decode_response(&trim_png_bounds_json(&png(5, 4, &pixels), 1, 1));
        assert_eq!(response.bounds, TrimBounds { x: 1, y: 1, width: 3, height: 3 });
        let clamped = decode_response(&trim_png_bounds_json(&png(5, 4, &pixels), 1, 100));
        assert_eq!(clamped.bounds, TrimBounds { x: 0, y: 0, width: 5, height: 4 });
        let huge = decode_response(&trim_png_bounds_json(&png(5, 4, &pixels), 1, u32::MAX));
        assert_eq!(huge.bounds, TrimBounds { x: 0, y: 0, width: 5, height: 4 });
    }

    #[test]
    fn fully_transparent_returns_empty_without_zero_dimensions() {
        let response = decode_response(&trim_png_bounds_json(&png(4, 3, &transparent(4, 3)), 0, 0));
        assert!(response.ok);
        assert!(response.empty);
        assert_eq!(response.bounds, TrimBounds { x: 0, y: 0, width: 4, height: 3 });
        assert_eq!(response.original, TrimOriginalSize { width: 4, height: 3 });
        assert_eq!(BASE64.decode(&response.bytes_base64).unwrap(), png(4, 3, &transparent(4, 3)));
    }

    #[test]
    fn fully_opaque_is_in_place_with_full_bounds() {
        let pixels = vec![[255, 0, 0, 255]; 4];
        let response = decode_response(&trim_png_bounds_json(&png(2, 2, &pixels), 1, 0));
        assert!(!response.empty);
        assert_eq!(response.bounds, TrimBounds { x: 0, y: 0, width: 2, height: 2 });
        assert_eq!(response.original, TrimOriginalSize { width: 2, height: 2 });
    }

    #[test]
    fn single_corner_pixel_and_padding_crop_exact_pixels() {
        let mut pixels = transparent(6, 5);
        pixels[4 * 6 + 4] = [10, 20, 30, 255];
        let response = decode_response(&trim_png_bounds_json(&png(6, 5, &pixels), 0, 0));
        assert_eq!(response.bounds, TrimBounds { x: 4, y: 4, width: 1, height: 1 });
        let cropped = image::load_from_memory(&BASE64.decode(&response.bytes_base64).unwrap()).unwrap().to_rgba8();
        assert_eq!(cropped.dimensions(), (1, 1));
        assert_eq!(cropped.get_pixel(0, 0).0, [10, 20, 30, 255]);
    }

    #[test]
    fn rejects_invalid_png_with_structured_error() {
        let response = serde_json::from_str::<TrimPngError>(&trim_png_bounds_json(b"not-png", 1, 0)).unwrap();
        assert!(!response.ok);
        assert_eq!(response.code, "INVALID_PNG");
    }
}
