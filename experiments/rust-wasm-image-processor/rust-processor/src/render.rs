//! MCP-SRV-01 / M7：文档渲染为 PNG（纯 Rust，可经 wasm 调用）。
//!
//! 目的：MCP 服务端在无浏览器、无 engine 的环境里要把「图层合成后的成品图」交出去。
//! 这里只做最小但正确的合成：按顺序把每层的图片按位置与尺寸贴到画布上，
//! 应用透明度与 source-over 混合，再编码成 PNG。
//!
//! 明确不做（避免假装支持）：
//! - 不做蒙版、裁剪、混合模式（除 source-over）、滤镜、文字渲染；
//! - 不支持旋转/倾斜——旋转需要重采样且与 UI 的数值约定容易出错，留给有宿主渲染时做；
//! - 不处理 ICC/色彩管理，输入按 sRGB 解释。
//!
//! 任何超出范围的图层会返回结构化的 `UnsupportedLayer`，而不是静默画错。

use std::fmt;
use std::io::Cursor;

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use image::imageops::FilterType;
use image::{ImageFormat, RgbaImage};
use serde::Deserialize;

/// 单层渲染输入。
///
/// 用 camelCase 与 TypeScript 侧对齐：请求由 TS 构造，字段名以 TS 为准。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderLayerInput {
    /// 图层类型：image（默认）/ shape。未知类型报错，不猜。
    #[serde(default = "default_layer_type", rename = "type")]
    pub layer_type: String,
    /// 该层的 PNG 原始字节（base64）；type=image 时必填。
    #[serde(default)]
    pub png_base64: String,
    /// 形状种类：rectangle / ellipse / triangle / polygon / line；type=shape 时必填。
    pub kind: Option<String>,
    /// 多边形顶点（扁平 canvas 坐标 x,y 序列）；kind=polygon 时必填。
    ///
    /// 由调用方给出而不是渲染器现算：正多边形的边数与朝向是视觉决定，
    /// 让 Rust 猜会导致客户端与 MCP 各画一套。
    #[serde(default)]
    pub points: Option<Vec<f64>>,
    /// 圆角半径，仅矩形生效。
    #[serde(default)]
    pub corner_radius: Option<f64>,
    /// 填充色 RGBA。
    #[serde(default)]
    pub fill: Option<[u8; 4]>,
    /// 描边色 RGBA。
    #[serde(default)]
    pub stroke: Option<[u8; 4]>,
    /// 描边宽度（像素）。
    #[serde(default)]
    pub stroke_width: Option<f64>,
    /// 文本内容；type=text 时必填。
    #[serde(default)]
    pub text: Option<String>,
    /// 字号（像素）。
    #[serde(default)]
    pub font_size: Option<f64>,
    /// 行高；缺省按字号 1.2 倍。
    #[serde(default)]
    pub line_height: Option<f64>,
    /// 对齐：left / center / right。
    #[serde(default)]
    pub align: Option<String>,
    /// 字体字节（base64，TTF/OTF）；type=text 时必填。
    #[serde(default)]
    pub font_base64: Option<String>,
    /// 画布坐标（左上角）。
    #[serde(default)]
    pub x: f64,
    #[serde(default)]
    pub y: f64,
    /// 目标显示尺寸；缺省用图片原始尺寸。
    pub width: Option<f64>,
    pub height: Option<f64>,
    #[serde(default = "default_opacity")]
    pub opacity: f64,
    #[serde(default = "default_visible")]
    pub visible: bool,
}

/// 把扁平的 x,y 序列配成顶点对。
///
/// 奇数长度直接报错而不是丢掉最后半个：一个错位的顶点序列会画出完全不同的形状，
/// 静默容忍会让错误一路传到出图结果里。
fn to_point_pairs(flat: Option<&[f64]>, index: usize) -> Result<Vec<(f64, f64)>, RenderError> {
    let Some(values) = flat else { return Ok(Vec::new()) };
    if values.len() % 2 != 0 {
        return Err(RenderError::UnsupportedLayer {
            index,
            reason: "points 长度必须为偶数（x,y 成对）".to_string(),
        });
    }
    Ok(values
        .chunks_exact(2)
        .map(|pair| {
            let x = if pair[0].is_finite() { pair[0] } else { 0.0 };
            let y = if pair[1].is_finite() { pair[1] } else { 0.0 };
            (x, y)
        })
        .collect())
}

fn default_opacity() -> f64 {
    1.0
}

fn default_layer_type() -> String {
    "image".to_string()
}

fn default_visible() -> bool {
    true
}

/// 渲染请求。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderRequest {
    pub width: u32,
    pub height: u32,
    /// 背景色 RGBA，缺省透明。
    #[serde(default)]
    pub background: Option<[u8; 4]>,
    #[serde(default)]
    pub layers: Vec<RenderLayerInput>,
}

/// 渲染错误。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RenderError {
    InvalidRequest { reason: String },
    UnsupportedLayer { index: usize, reason: String },
    Decode { index: usize, reason: String },
    Encode { reason: String },
}

impl fmt::Display for RenderError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            RenderError::InvalidRequest { reason } => write!(formatter, "请求非法：{}", reason),
            RenderError::UnsupportedLayer { index, reason } => {
                write!(formatter, "第 {} 层不支持：{}", index, reason)
            }
            RenderError::Decode { index, reason } => {
                write!(formatter, "第 {} 层解码失败：{}", index, reason)
            }
            RenderError::Encode { reason } => write!(formatter, "PNG 编码失败：{}", reason),
        }
    }
}

impl std::error::Error for RenderError {}

const MAX_DIMENSION: u32 = 16384;

impl RenderRequest {
    fn validate(&self) -> Result<(), RenderError> {
        if self.width == 0 || self.height == 0 {
            return Err(RenderError::InvalidRequest {
                reason: "画布尺寸不能为 0".to_string(),
            });
        }
        if self.width > MAX_DIMENSION || self.height > MAX_DIMENSION {
            return Err(RenderError::InvalidRequest {
                reason: format!("画布尺寸超过上限 {}px", MAX_DIMENSION),
            });
        }
        Ok(())
    }
}

/// 把请求渲染成 RGBA8 像素。
pub fn render_rgba(request: &RenderRequest) -> Result<RgbaImage, RenderError> {
    request.validate()?;

    let background = request.background.unwrap_or([0, 0, 0, 0]);
    let mut canvas = RgbaImage::from_pixel(request.width, request.height, image::Rgba(background));

    for (index, layer) in request.layers.iter().enumerate() {
        if !layer.visible {
            continue;
        }
        let opacity = layer.opacity.clamp(0.0, 1.0);
        if opacity == 0.0 {
            continue;
        }

        // 文本图层：字体字节由调用方提供，本模块不内嵌字体。
        if layer.layer_type == "text" {
            let text = layer.text.clone().unwrap_or_default();
            let font_base64 = layer.font_base64.as_deref().ok_or_else(|| RenderError::UnsupportedLayer {
                index,
                reason: "text 图层缺少 fontBase64（渲染器不内嵌字体）".to_string(),
            })?;
            let font_bytes = BASE64.decode(font_base64.as_bytes()).map_err(|error| RenderError::Decode {
                index,
                reason: format!("字体 base64 解码失败：{}", error),
            })?;
            let spec = crate::text::TextSpec {
                text,
                x: if layer.x.is_finite() { layer.x } else { 0.0 },
                y: if layer.y.is_finite() { layer.y } else { 0.0 },
                width: layer.width.unwrap_or(0.0),
                height: layer.height.unwrap_or(0.0),
                font_size: layer.font_size.unwrap_or(16.0),
                line_height: layer.line_height.unwrap_or(0.0),
                color: layer.fill.unwrap_or([0, 0, 0, 255]),
                align: layer.align.clone().unwrap_or_else(|| "left".to_string()),
                opacity: layer.opacity.clamp(0.0, 1.0),
            };
            crate::text::draw_text(&mut canvas, &spec, &font_bytes).map_err(|error| {
                RenderError::UnsupportedLayer {
                    index,
                    reason: error.to_string(),
                }
            })?;
            continue;
        }

        // 形状图层走软件光栅化，不经过 PNG 解码。
        if layer.layer_type == "shape" {
            let kind_name = layer.kind.as_deref().ok_or_else(|| RenderError::UnsupportedLayer {
                index,
                reason: "shape 图层缺少 kind".to_string(),
            })?;
            let kind = crate::shape::ShapeKind::parse(kind_name).ok_or_else(|| {
                RenderError::UnsupportedLayer {
                    index,
                    reason: format!("未知形状 {}", kind_name),
                }
            })?;
            let width = layer.width.unwrap_or(0.0);
            let height = layer.height.unwrap_or(0.0);
            let spec = crate::shape::ShapeSpec {
                kind,
                x: if layer.x.is_finite() { layer.x } else { 0.0 },
                y: if layer.y.is_finite() { layer.y } else { 0.0 },
                width,
                height,
                corner_radius: layer.corner_radius.unwrap_or(0.0),
                fill: layer.fill,
                stroke: layer.stroke,
                stroke_width: layer.stroke_width.unwrap_or(0.0),
                opacity: layer.opacity.clamp(0.0, 1.0),
                points: to_point_pairs(layer.points.as_deref(), index)?,
            };
            crate::shape::draw_shape(&mut canvas, &spec);
            continue;
        }

        if layer.layer_type != "image" {
            return Err(RenderError::UnsupportedLayer {
                index,
                reason: format!("未支持的图层类型 {}", layer.layer_type),
            });
        }

        let bytes = BASE64
            .decode(layer.png_base64.as_bytes())
            .map_err(|error| RenderError::Decode {
                index,
                reason: format!("base64 解码失败：{}", error),
            })?;
        let decoded = image::load_from_memory(&bytes)
            .map_err(|error| RenderError::Decode {
                index,
                reason: error.to_string(),
            })?
            .to_rgba8();

        let (source_width, source_height) = decoded.dimensions();
        let target_width = layer
            .width
            .filter(|value| value.is_finite() && *value > 0.0)
            .map(|value| value.round() as u32)
            .unwrap_or(source_width);
        let target_height = layer
            .height
            .filter(|value| value.is_finite() && *value > 0.0)
            .map(|value| value.round() as u32)
            .unwrap_or(source_height);

        if target_width == 0 || target_height == 0 {
            return Err(RenderError::UnsupportedLayer {
                index,
                reason: "目标尺寸为 0".to_string(),
            });
        }

        let scaled = if target_width == source_width && target_height == source_height {
            decoded
        } else {
            image::imageops::resize(&decoded, target_width, target_height, FilterType::Triangle)
        };

        let offset_x = if layer.x.is_finite() { layer.x.round() as i64 } else { 0 };
        let offset_y = if layer.y.is_finite() { layer.y.round() as i64 } else { 0 };

        blit(&mut canvas, &scaled, offset_x, offset_y, opacity);
    }

    Ok(canvas)
}

/// source-over 混合：把 `source` 贴到 `canvas` 的 (offset_x, offset_y)。
///
/// 越界部分直接跳过，不做环绕也不 panic。
fn blit(canvas: &mut RgbaImage, source: &RgbaImage, offset_x: i64, offset_y: i64, opacity: f64) {
    let (canvas_width, canvas_height) = canvas.dimensions();
    let (source_width, source_height) = source.dimensions();

    for source_y in 0..source_height {
        let target_y = offset_y + source_y as i64;
        if target_y < 0 || target_y >= canvas_height as i64 {
            continue;
        }
        for source_x in 0..source_width {
            let target_x = offset_x + source_x as i64;
            if target_x < 0 || target_x >= canvas_width as i64 {
                continue;
            }

            let pixel = source.get_pixel(source_x, source_y);
            let alpha = (pixel[3] as f64 / 255.0) * opacity;
            if alpha <= 0.0 {
                continue;
            }

            let destination = canvas.get_pixel_mut(target_x as u32, target_y as u32);
            let destination_alpha = destination[3] as f64 / 255.0;
            let out_alpha = alpha + destination_alpha * (1.0 - alpha);

            for channel in 0..3 {
                let source_value = pixel[channel] as f64;
                let destination_value = destination[channel] as f64;
                let blended = if out_alpha > 0.0 {
                    (source_value * alpha + destination_value * destination_alpha * (1.0 - alpha))
                        / out_alpha
                } else {
                    destination_value
                };
                destination[channel] = blended.clamp(0.0, 255.0).round() as u8;
            }
            destination[3] = (out_alpha * 255.0).clamp(0.0, 255.0).round() as u8;
        }
    }
}

/// 渲染并编码为 PNG 字节。
pub fn render_png(request: &RenderRequest) -> Result<Vec<u8>, RenderError> {
    let canvas = render_rgba(request)?;
    let mut buffer = Cursor::new(Vec::new());
    canvas
        .write_to(&mut buffer, ImageFormat::Png)
        .map_err(|error| RenderError::Encode {
            reason: error.to_string(),
        })?;
    Ok(buffer.into_inner())
}

/// 把渲染结果序列化为 JSON（wasm 导出用）。
pub fn render_png_json(request_json: &str) -> String {
    let request: RenderRequest = match serde_json::from_str(request_json) {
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

    match render_png(&request) {
        Ok(bytes) => serde_json::json!({
            "ok": true,
            "width": request.width,
            "height": request.height,
            "pngBase64": BASE64.encode(&bytes),
        })
        .to_string(),
        Err(error) => {
            let code = match error {
                RenderError::InvalidRequest { .. } => "INVALID_REQUEST",
                RenderError::UnsupportedLayer { .. } => "UNSUPPORTED_LAYER",
                RenderError::Decode { .. } => "DECODE_FAILED",
                RenderError::Encode { .. } => "ENCODE_FAILED",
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

/// MCP 文档渲染：输入 JSON，输出 JSON（成功含 pngBase64）。
#[cfg(feature = "wasm-bindings")]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn render_document_json(request_json: &str) -> String {
    render_png_json(request_json)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgba, RgbaImage};
    use std::io::Cursor;

    fn png_of(width: u32, height: u32, color: [u8; 4]) -> String {
        let image = RgbaImage::from_pixel(width, height, Rgba(color));
        let mut buffer = Cursor::new(Vec::new());
        image.write_to(&mut buffer, ImageFormat::Png).unwrap();
        BASE64.encode(buffer.into_inner())
    }

    fn request(json: &str) -> RenderRequest {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn fills_background_when_no_layers() {
        let parsed = request(r#"{"width":4,"height":3,"background":[10,20,30,255],"layers":[]}"#);
        let canvas = render_rgba(&parsed).unwrap();
        assert_eq!(canvas.dimensions(), (4, 3));
        assert_eq!(canvas.get_pixel(0, 0).0, [10, 20, 30, 255]);
        assert_eq!(canvas.get_pixel(3, 2).0, [10, 20, 30, 255]);
    }

    #[test]
    fn blits_an_opaque_layer_at_its_offset() {
        let parsed = request(&format!(
            r#"{{"width":4,"height":4,"layers":[{{"pngBase64":"{}","x":1,"y":2}}]}}"#,
            png_of(2, 2, [255, 0, 0, 255])
        ));
        let canvas = render_rgba(&parsed).unwrap();
        assert_eq!(canvas.get_pixel(1, 2).0, [255, 0, 0, 255]);
        assert_eq!(canvas.get_pixel(2, 3).0, [255, 0, 0, 255]);
        assert_eq!(canvas.get_pixel(0, 0).0, [0, 0, 0, 0]);
        assert_eq!(canvas.get_pixel(3, 3).0, [0, 0, 0, 0]);
    }

    #[test]
    fn later_layers_paint_over_earlier_ones() {
        let parsed = request(&format!(
            r#"{{"width":2,"height":2,"layers":[{{"pngBase64":"{}"}},{{"pngBase64":"{}"}}]}}"#,
            png_of(2, 2, [255, 0, 0, 255]),
            png_of(2, 2, [0, 0, 255, 255])
        ));
        let canvas = render_rgba(&parsed).unwrap();
        assert_eq!(canvas.get_pixel(0, 0).0, [0, 0, 255, 255]);
    }

    #[test]
    fn applies_layer_opacity() {
        let parsed = request(&format!(
            r#"{{"width":1,"height":1,"background":[0,0,0,255],"layers":[{{"pngBase64":"{}","opacity":0.5}}]}}"#,
            png_of(1, 1, [255, 255, 255, 255])
        ));
        let canvas = render_rgba(&parsed).unwrap();
        let pixel = canvas.get_pixel(0, 0).0;
        assert!((126..=129).contains(&pixel[0]), "实际 {}", pixel[0]);
        assert_eq!(pixel[3], 255);
    }

    #[test]
    fn skips_hidden_and_zero_opacity_layers() {
        let parsed = request(&format!(
            r#"{{"width":1,"height":1,"background":[0,0,0,255],"layers":[
                {{"pngBase64":"{}","visible":false}},
                {{"pngBase64":"{}","opacity":0.0}}
            ]}}"#,
            png_of(1, 1, [255, 0, 0, 255]),
            png_of(1, 1, [0, 255, 0, 255])
        ));
        let canvas = render_rgba(&parsed).unwrap();
        assert_eq!(canvas.get_pixel(0, 0).0, [0, 0, 0, 255]);
    }

    #[test]
    fn clips_layers_that_hang_off_the_canvas() {
        let parsed = request(&format!(
            r#"{{"width":2,"height":2,"layers":[{{"pngBase64":"{}","x":-1,"y":-1}}]}}"#,
            png_of(3, 3, [0, 255, 0, 255])
        ));
        let canvas = render_rgba(&parsed).unwrap();
        assert_eq!(canvas.get_pixel(0, 0).0, [0, 255, 0, 255]);
        assert_eq!(canvas.get_pixel(1, 1).0, [0, 255, 0, 255]);
    }

    #[test]
    fn resizes_layer_to_requested_size() {
        let parsed = request(&format!(
            r#"{{"width":4,"height":4,"layers":[{{"pngBase64":"{}","width":4,"height":4}}]}}"#,
            png_of(2, 2, [7, 8, 9, 255])
        ));
        let canvas = render_rgba(&parsed).unwrap();
        assert_eq!(canvas.get_pixel(0, 0).0, [7, 8, 9, 255]);
        assert_eq!(canvas.get_pixel(3, 3).0, [7, 8, 9, 255]);
    }

    #[test]
    fn rejects_zero_sized_canvas() {
        let parsed = request(r#"{"width":0,"height":10,"layers":[]}"#);
        assert!(matches!(
            render_rgba(&parsed),
            Err(RenderError::InvalidRequest { .. })
        ));
    }

    #[test]
    fn reports_bad_base64_as_decode_error() {
        let parsed = request(r#"{"width":2,"height":2,"layers":[{"pngBase64":"!!!!"}]}"#);
        match render_rgba(&parsed) {
            Err(RenderError::Decode { index, .. }) => assert_eq!(index, 0),
            other => panic!("期望 Decode 错误，实际 {:?}", other.map(|_| ())),
        }
    }

    #[test]
    fn render_png_json_returns_base64_png() {
        let json = r#"{"width":2,"height":2,"background":[1,2,3,255],"layers":[]}"#;
        let output = render_png_json(json);
        let parsed: serde_json::Value = serde_json::from_str(&output).unwrap();
        assert_eq!(parsed["ok"], true);
        assert_eq!(parsed["width"], 2);
        let bytes = BASE64.decode(parsed["pngBase64"].as_str().unwrap()).unwrap();
        assert_eq!(&bytes[..8], &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]);
    }


    #[test]
    fn renders_a_shape_layer_from_json() {
        let parsed = request(
            r#"{"width":4,"height":4,"layers":[{"type":"shape","kind":"rectangle","x":1,"y":1,"width":2,"height":2,"fill":[255,0,0,255]}]}"#,
        );
        let canvas = render_rgba(&parsed).unwrap();
        assert_eq!(canvas.get_pixel(1, 1).0, [255, 0, 0, 255]);
        assert_eq!(canvas.get_pixel(0, 0).0, [0, 0, 0, 0]);
    }

    #[test]
    fn renders_an_ellipse_layer() {
        let parsed = request(
            r#"{"width":8,"height":8,"layers":[{"type":"shape","kind":"ellipse","x":0,"y":0,"width":8,"height":8,"fill":[0,255,0,255]}]}"#,
        );
        let canvas = render_rgba(&parsed).unwrap();
        assert_eq!(canvas.get_pixel(4, 4).0, [0, 255, 0, 255]);
        assert_eq!(canvas.get_pixel(0, 0).0, [0, 0, 0, 0]);
    }

    #[test]
    fn layers_stack_in_order_across_types() {
        let parsed = request(
            r#"{"width":4,"height":4,"layers":[
                {"type":"shape","kind":"rectangle","x":0,"y":0,"width":4,"height":4,"fill":[0,0,255,255]},
                {"type":"shape","kind":"rectangle","x":0,"y":0,"width":2,"height":2,"fill":[255,0,0,255]}
            ]}"#,
        );
        let canvas = render_rgba(&parsed).unwrap();
        assert_eq!(canvas.get_pixel(0, 0).0, [255, 0, 0, 255]);
        assert_eq!(canvas.get_pixel(3, 3).0, [0, 0, 255, 255]);
    }


    #[test]
    fn rejects_text_layer_without_font_bytes() {
        let parsed = request(
            r#"{"width":4,"height":4,"layers":[{"type":"text","text":"hi","fontSize":12,"fill":[0,0,0,255]}]}"#,
        );
        match render_rgba(&parsed) {
            Err(RenderError::UnsupportedLayer { index, reason }) => {
                assert_eq!(index, 0);
                assert!(reason.contains("fontBase64"), "实际 {}", reason);
            }
            other => panic!("期望 UnsupportedLayer，实际 {:?}", other.map(|_| ())),
        }
    }

    #[test]
    fn rejects_text_layer_with_invalid_font_bytes() {
        let parsed = request(
            r#"{"width":4,"height":4,"layers":[{"type":"text","text":"hi","fontSize":12,"fontBase64":"bm90IGEgZm9udA=="}]}"#,
        );
        assert!(matches!(
            render_rgba(&parsed),
            Err(RenderError::UnsupportedLayer { .. })
        ));
    }

    #[test]
    #[test]
    fn rejects_unknown_shape_kind() {
        let parsed = request(
            r#"{"width":4,"height":4,"layers":[{"type":"shape","kind":"blob","width":2,"height":2}]}"#,
        );
        match render_rgba(&parsed) {
            Err(RenderError::UnsupportedLayer { index, .. }) => assert_eq!(index, 0),
            other => panic!("期望 UnsupportedLayer，实际 {:?}", other.map(|_| ())),
        }
    }

    #[test]
    fn renders_a_triangle_with_the_apex_up() {
        let parsed = request(
            r#"{"width":4,"height":4,"layers":[{"type":"shape","kind":"triangle","width":4,"height":4,"fill":[255,0,0,255]}]}"#,
        );
        let canvas = render_rgba(&parsed).expect("triangle renders");
        // 顶部中央应当被覆盖，左上角与右上角应当空着——这是「尖朝上」的判据。
        assert!(canvas.get_pixel(2, 0)[3] > 0, "顶点应被填充");
        assert_eq!(canvas.get_pixel(0, 0)[3], 0, "左上角应在三角形外");
        assert_eq!(canvas.get_pixel(3, 0)[3], 0, "右上角应在三角形外");
        assert!(canvas.get_pixel(0, 3)[3] > 0, "底边应被填充");
    }

    #[test]
    fn renders_a_polygon_from_caller_points() {
        // 正方形多边形，顶点顺时针给齐
        let parsed = request(
            r#"{"width":4,"height":4,"layers":[{"type":"shape","kind":"polygon","width":4,"height":4,"points":[0,0,4,0,4,4,0,4],"fill":[0,255,0,255]}]}"#,
        );
        let canvas = render_rgba(&parsed).expect("polygon renders");
        assert!(canvas.get_pixel(1, 1)[3] > 0);
        assert!(canvas.get_pixel(3, 3)[3] > 0);
    }

    #[test]
    fn rejects_odd_point_arrays() {
        let parsed = request(
            r#"{"width":4,"height":4,"layers":[{"type":"shape","kind":"polygon","width":4,"height":4,"points":[0,0,4],"fill":[0,255,0,255]}]}"#,
        );
        match render_rgba(&parsed) {
            Err(RenderError::UnsupportedLayer { reason, .. }) => assert!(reason.contains("偶数")),
            other => panic!("期望 UnsupportedLayer，实际 {:?}", other.map(|_| ())),
        }
    }

    #[test]
    fn renders_a_line_as_a_band() {
        // 水平线：stroke_width=2 → 第 0、1 行被覆盖，第 2 行空
        let parsed = request(
            r#"{"width":4,"height":4,"layers":[{"type":"shape","kind":"line","x":0,"y":0,"width":4,"height":0,"strokeWidth":2,"fill":[0,0,255,255]}]}"#,
        );
        let canvas = render_rgba(&parsed).expect("line renders");
        assert!(canvas.get_pixel(2, 0)[3] > 0, "线带内应被填充");
        assert_eq!(canvas.get_pixel(2, 3)[3], 0, "远离线带处应空着");
    }

    #[test]
    fn rejects_unknown_layer_type() {
        let parsed = request(
            r#"{"width":4,"height":4,"layers":[{"type":"video","width":2,"height":2}]}"#,
        );
        assert!(matches!(
            render_rgba(&parsed),
            Err(RenderError::UnsupportedLayer { .. })
        ));
    }

    #[test]
    fn render_png_json_reports_invalid_json() {
        let output = render_png_json("not json");
        let parsed: serde_json::Value = serde_json::from_str(&output).unwrap();
        assert_eq!(parsed["ok"], false);
        assert_eq!(parsed["code"], "INVALID_REQUEST");
    }
}

