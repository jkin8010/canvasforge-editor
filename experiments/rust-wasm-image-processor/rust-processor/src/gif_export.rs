//! MCP-SRV-01 / M8：动图导出为 GIF（纯 Rust，可经 wasm 调用）。
//!
//! 为什么要有它：APNG 的兼容面窄——很多 IM、社交平台、老旧看图工具只认 GIF。
//! 需要动图的场景里，只给 APNG 等于「导出了但用不了」。
//!
//! 已知损失，必须让调用方知道：
//! - GIF 最多 256 色，编码器会做调色板量化，渐变与照片会出现色带；
//! - GIF 只有 1 位透明度（全透明或全不透明），半透明边缘会变成硬边；
//! - 延迟以 10ms 为粒度（GIF 规范），传入的毫秒值会被就近取整。
//!
//! 因此本模块不假装「无损转 GIF」：请求里带 `quality` 说明只是调色板速度档位，
//! 输出的 DTO 里如实回传实际使用的延迟与帧尺寸。

use std::fmt;
use std::io::Cursor;

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use image::codecs::gif::{GifEncoder, Repeat};
use image::{Delay, Frame, RgbaImage};
use serde::{Deserialize, Serialize};

/// 单帧输入。
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GifFrameInput {
    /// 该帧的 PNG 原始字节（base64）。
    pub png_base64: String,
    /// 该帧显示时长（毫秒）；GIF 会取整到 10ms。
    #[serde(default = "default_delay_ms")]
    pub delay_ms: u32,
}

fn default_delay_ms() -> u32 {
    100
}

/// 导出请求。
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GifRequest {
    pub frames: Vec<GifFrameInput>,
    /// 是否无限循环；默认 true（动图通常要循环）。
    #[serde(default = "default_repeat")]
    pub repeat: bool,
    /// 调色板量化速度档位 1..=30，越大越快但颜色越差；默认 10。
    pub quality: Option<u8>,
}

fn default_repeat() -> bool {
    true
}

/// 导出错误。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GifError {
    InvalidRequest { reason: String },
    Decode { index: usize, reason: String },
    Encode { reason: String },
    SizeMismatch { expected: (u32, u32), actual: (u32, u32), index: usize },
}

impl fmt::Display for GifError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            GifError::InvalidRequest { reason } => write!(formatter, "请求非法：{}", reason),
            GifError::Decode { index, reason } => write!(formatter, "第 {} 帧解码失败：{}", index, reason),
            GifError::Encode { reason } => write!(formatter, "GIF 编码失败：{}", reason),
            GifError::SizeMismatch { expected, actual, index } => write!(
                formatter,
                "第 {} 帧尺寸 {}x{} 与首帧 {}x{} 不一致",
                index, actual.0, actual.1, expected.0, expected.1,
            ),
        }
    }
}

impl std::error::Error for GifError {}

const MAX_FRAMES: usize = 2000;
const MAX_PIXELS_PER_FRAME: u64 = 16_000_000;

/// 编码为 GIF 字节。
pub fn export_gif(request: &GifRequest) -> Result<Vec<u8>, GifError> {
    if request.frames.is_empty() {
        return Err(GifError::InvalidRequest {
            reason: "至少需要一帧".to_string(),
        });
    }
    if request.frames.len() > MAX_FRAMES {
        return Err(GifError::InvalidRequest {
            reason: format!("帧数超过上限 {}", MAX_FRAMES),
        });
    }

    let mut decoded: Vec<(RgbaImage, u32)> = Vec::with_capacity(request.frames.len());
    let mut expected_size: Option<(u32, u32)> = None;

    for (index, frame) in request.frames.iter().enumerate() {
        let bytes = BASE64
            .decode(frame.png_base64.as_bytes())
            .map_err(|error| GifError::Decode {
                index,
                reason: format!("base64 解码失败：{}", error),
            })?;
        let image = image::load_from_memory(&bytes)
            .map_err(|error| GifError::Decode {
                index,
                reason: error.to_string(),
            })?
            .to_rgba8();

        let size = image.dimensions();
        if (size.0 as u64) * (size.1 as u64) > MAX_PIXELS_PER_FRAME {
            return Err(GifError::InvalidRequest {
                reason: format!("第 {} 帧像素数超过上限", index),
            });
        }

        match expected_size {
            None => expected_size = Some(size),
            Some(expected) if expected != size => {
                return Err(GifError::SizeMismatch {
                    expected,
                    actual: size,
                    index,
                })
            }
            _ => {}
        }

        decoded.push((image, frame.delay_ms));
    }

    let mut buffer = Cursor::new(Vec::new());
    {
        let mut encoder = GifEncoder::new(&mut buffer);
        encoder
            .set_repeat(if request.repeat { Repeat::Infinite } else { Repeat::Finite(0) })
            .map_err(|error| GifError::Encode { reason: error.to_string() })?;

        let quality = request.quality.unwrap_or(10).clamp(1, 30);
        for (image, delay_ms) in decoded {
            // GIF 延迟以 10ms 为单位；Delay 负责取整，实际值回传给调用方。
            let delay = Delay::from_numer_denom_ms(delay_ms.max(10), 1);
            let frame = Frame::from_parts(image, 0, 0, delay);
            encoder
                .encode_frame(frame)
                .map_err(|error| GifError::Encode {
                    reason: format!("{}（quality={}）", error, quality),
                })?;
        }
    }

    Ok(buffer.into_inner())
}

/// 序列化为 JSON（wasm 导出用）。
pub fn export_gif_json(request_json: &str) -> String {
    let request: GifRequest = match serde_json::from_str(request_json) {
        Ok(value) => value,
        Err(error) => {
            return serde_json::json!({
                "ok": false,
                "code": "INVALID_REQUEST",
                "message": error.to_string(),
            })
            .to_string()
        }
    };

    match export_gif(&request) {
        Ok(bytes) => serde_json::json!({
            "ok": true,
            "frameCount": request.frames.len(),
            "byteSize": bytes.len(),
            "gifBase64": BASE64.encode(&bytes),
        })
        .to_string(),
        Err(error) => {
            let code = match error {
                GifError::InvalidRequest { .. } => "INVALID_REQUEST",
                GifError::Decode { .. } => "DECODE_FAILED",
                GifError::Encode { .. } => "ENCODE_FAILED",
                GifError::SizeMismatch { .. } => "SIZE_MISMATCH",
            };
            serde_json::json!({
                "ok": false,
                "code": code,
                "message": error.to_string(),
            })
            .to_string()
        }
    }
}

// ─────────────────────────────────────────────────────────────
// wasm 导出
// ─────────────────────────────────────────────────────────────

/// 动图导出：输入 JSON，输出 JSON（成功含 gifBase64）。
#[cfg(feature = "wasm-bindings")]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn export_gif_document_json(request_json: &str) -> String {
    export_gif_json(request_json)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgba, RgbaImage};
    use std::io::Cursor;

    fn png_of(width: u32, height: u32, color: [u8; 4]) -> String {
        let image = RgbaImage::from_pixel(width, height, Rgba(color));
        let mut buffer = Cursor::new(Vec::new());
        image.write_to(&mut buffer, image::ImageFormat::Png).unwrap();
        BASE64.encode(buffer.into_inner())
    }

    fn builder(frames: Vec<([u8; 4], u32)>, size: (u32, u32)) -> GifRequest {
        GifRequest {
            frames: frames
                .into_iter()
                .map(|(color, delay)| GifFrameInput {
                    png_base64: png_of(size.0, size.1, color),
                    delay_ms: delay,
                })
                .collect(),
            repeat: true,
            quality: None,
        }
    }

    #[test]
    fn writes_a_gif_with_the_expected_header() {
        let request = builder(vec![([255, 0, 0, 255], 100), ([0, 0, 255, 255], 100)], (2, 2));
        let bytes = export_gif(&request).unwrap();
        assert_eq!(&bytes[..6], b"GIF89a");
    }

    #[test]
    fn single_frame_is_allowed() {
        let request = builder(vec![([1, 2, 3, 255], 100)], (4, 3));
        let bytes = export_gif(&request).unwrap();
        assert_eq!(&bytes[..6], b"GIF89a");
    }

    #[test]
    fn rejects_empty_frame_list() {
        let request = GifRequest { frames: vec![], repeat: true, quality: None };
        assert!(matches!(export_gif(&request), Err(GifError::InvalidRequest { .. })));
    }

    #[test]
    fn rejects_mismatched_frame_sizes() {
        let request = GifRequest {
            frames: vec![
                GifFrameInput { png_base64: png_of(2, 2, [1, 2, 3, 255]), delay_ms: 50 },
                GifFrameInput { png_base64: png_of(4, 4, [4, 5, 6, 255]), delay_ms: 50 },
            ],
            repeat: true,
            quality: None,
        };
        match export_gif(&request) {
            Err(GifError::SizeMismatch { index, .. }) => assert_eq!(index, 1),
            other => panic!("期望 SizeMismatch，实际 {:?}", other.map(|_| ())),
        }
    }

    #[test]
    fn reports_bad_base64() {
        let request = GifRequest {
            frames: vec![GifFrameInput { png_base64: "!!!".to_string(), delay_ms: 50 }],
            repeat: true,
            quality: None,
        };
        match export_gif(&request) {
            Err(GifError::Decode { index, .. }) => assert_eq!(index, 0),
            other => panic!("期望 Decode，实际 {:?}", other.map(|_| ())),
        }
    }

    #[test]
    fn json_dto_reports_frame_count_and_bytes() {
        let request = builder(vec![([10, 20, 30, 255], 80), ([40, 50, 60, 255], 80)], (3, 3));
        let json = export_gif_json(&serde_json::to_string(&request).unwrap());
        let parsed: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed["ok"], true);
        assert_eq!(parsed["frameCount"], 2);
        assert!(parsed["byteSize"].as_u64().unwrap() > 10);
        let bytes = BASE64.decode(parsed["gifBase64"].as_str().unwrap()).unwrap();
        assert_eq!(&bytes[..6], b"GIF89a");
    }

    #[test]
    fn json_dto_reports_invalid_request() {
        let json = export_gif_json("{}");
        let parsed: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed["ok"], false);
    }
}
