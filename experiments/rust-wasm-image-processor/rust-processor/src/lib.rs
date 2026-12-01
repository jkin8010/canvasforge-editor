//! Minimal canvasforge-owned Rust/WASM image-processing boundary.
//!
//! This crate intentionally does not own a Canvas, WebGPU device, or editor UI. It owns only
//! a compatibility-backed processing session and exposes versioned JSON/byte-oriented operations
//! that can later be wrapped by wasm-bindgen.

pub mod project_io;
pub mod apng;
pub mod apng_frames;
pub mod apng_trim;
pub mod apng_align;
pub mod apng_export;
pub mod apng_encode;
pub mod image_meta;
/// WARP-03：规则网格局部重采样（Rust 权威高质量路径）。
pub mod local_warp;
/// TEX-01：对象贴图的 Rust 权威合成（平面 / 四角透视）。
pub mod texture;
pub mod png_meta;
pub mod png_write;
/// E6.2b：PNG 16 位解码通路（纯 Rust，不挂 wasm-bindgen）。
pub mod png16;
/// MCP-SRV-01 / M7：文档渲染为 PNG（纯 Rust）。
pub mod render;
/// MCP-SRV-01 / M8：动图导出为 GIF（纯 Rust）。
pub mod gif_export;
/// MCP-SRV-01 / M9：形状图层软件光栅化（纯 Rust）。
pub mod shape;
/// MCP-SRV-01 / M10：文本图层光栅化（纯 Rust，字体字节由调用方提供）。
pub mod text;
pub mod trim_png;

mod protocol;

#[cfg(feature = "wasm-bindings")]
mod wasm;

pub use protocol::{
    API_VERSION, CreateDocumentRequest, FacadeError, FacadeErrorCode, FacadeResponse,
    RenderRequest, RenderResponse,
};

use photocraft_color::{Color, ColorMode, SampleType};
use photocraft_compose::render;
use photocraft_doc::Document;
use photocraft_engine::Session;
use photocraft_geom::{Rect, Size};
use photocraft_io::{self, ExportOptions};
use serde_json::Value;
use std::io::Cursor;

/// A stateful processing session owned by the canvasforge facade.
pub struct Facade {
    session: Option<Session>,
    disposed: bool,
}


/// 把带 alpha 的图片压到白底上，用于不支持透明的格式（JPEG）。
///
/// 直接 `to_rgb8()` 会丢弃 alpha 而保留原始 RGB，透明区域会显示成黑块或脏边——
/// 必须先按 alpha 与白底混合。
fn flatten_on_white(image: &image::DynamicImage) -> image::RgbImage {
    let rgba = image.to_rgba8();
    let (width, height) = rgba.dimensions();
    let mut out = image::RgbImage::new(width, height);
    for (x, y, pixel) in rgba.enumerate_pixels() {
        let alpha = pixel[3] as u32;
        let mix = |channel: u8| -> u8 {
            ((channel as u32 * alpha + 255 * (255 - alpha)) / 255) as u8
        };
        out.put_pixel(x, y, image::Rgb([mix(pixel[0]), mix(pixel[1]), mix(pixel[2])]));
    }
    out
}


impl Default for Facade {
    fn default() -> Self {
        Self::new()
    }
}

impl Facade {
    pub fn new() -> Self {
        Self {
            session: None,
            disposed: false,
        }
    }

    pub fn init(&mut self) -> Result<FacadeResponse, FacadeError> {
        self.ensure_not_disposed()?;
        if self.session.is_none() {
            self.session = Some(Session::new());
        }
        Ok(FacadeResponse::ready(API_VERSION))
    }

    pub fn create_document(
        &mut self,
        request: CreateDocumentRequest,
    ) -> Result<FacadeResponse, FacadeError> {
        self.ensure_ready()?;
        if request.width == 0 || request.height == 0 {
            return Err(FacadeError::new(
                FacadeErrorCode::InvalidDocument,
                "Document dimensions must be greater than zero.",
            ));
        }
        let background = request.background.unwrap_or([255, 255, 255, 255]);
        let color = Color::rgba(
            f32::from(background[0]) / 255.0,
            f32::from(background[1]) / 255.0,
            f32::from(background[2]) / 255.0,
            f32::from(background[3]) / 255.0,
        );
        let document = Document::with_background(
            request.name.unwrap_or_else(|| "Untitled".to_string()),
            Size::new(request.width, request.height),
            ColorMode::Rgb,
            SampleType::U8,
            color,
        );
        let session = self
            .session
            .as_mut()
            .ok_or_else(|| FacadeError::not_ready())?;
        let index = session.add_document(document, None);
        Ok(FacadeResponse::document_created(index))
    }

    pub fn render(&mut self, request: RenderRequest) -> Result<RenderResponse, FacadeError> {
        self.ensure_ready()?;
        if request.width == 0 || request.height == 0 {
            return Err(FacadeError::new(
                FacadeErrorCode::InvalidRender,
                "Render dimensions must be greater than zero.",
            ));
        }
        let session = self.session.as_ref().ok_or_else(FacadeError::not_ready)?;
        let state = session.active().ok_or_else(|| {
            FacadeError::new(
                FacadeErrorCode::NoDocument,
                "No processor document is open.",
            )
        })?;
        let rect = Rect::new(
            request.x,
            request.y,
            request.x + request.width as i32,
            request.y + request.height as i32,
        );
        let bytes = render(&state.doc, rect).to_rgba8().pixels;
        Ok(RenderResponse {
            api_version: API_VERSION.to_string(),
            x: request.x,
            y: request.y,
            width: request.width,
            height: request.height,
            rgba8: bytes,
        })
    }

    pub fn import_document(
        &mut self,
        name: &str,
        bytes: &[u8],
    ) -> Result<FacadeResponse, FacadeError> {
        self.ensure_ready()?;
        if bytes.is_empty() {
            return Err(FacadeError::new(
                FacadeErrorCode::InvalidDocument,
                "Image bytes must not be empty.",
            ));
        }
        let imported = photocraft_io::import(name, bytes)
            .map_err(|error| FacadeError::new(FacadeErrorCode::ImportFailed, error.to_string()))?;
        let session = self.session.as_mut().ok_or_else(FacadeError::not_ready)?;
        let index = session.add_document(imported.document, Some(name.to_string()));
        Ok(FacadeResponse::imported(index, imported.warnings))
    }

    /// Fully decodes a PNG with Rust's PNG codec without changing the active document.
    pub fn inspect_png(&mut self, bytes: &[u8]) -> Result<String, FacadeError> {
        self.ensure_ready()?;
        if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            return Err(FacadeError::new(
                FacadeErrorCode::ImportFailed,
                "The selected file is not a PNG image.",
            ));
        }
        let decoded = decode_bounded(bytes, Some(image::ImageFormat::Png))?;
        serde_json::to_string(&serde_json::json!({
            "width": decoded.width(),
            "height": decoded.height(),
        }))
        .map_err(|error| FacadeError::new(FacadeErrorCode::Serialization, error.to_string()))
    }

    /// Places an encoded image into the active document as an embedded PhotoCraft layer.
    ///
    /// Keeping this byte-oriented is important for browser hosts: the editor can resolve a
    /// data asset without leaking a local filesystem path into the WASM engine.
    pub fn place_image(
        &mut self,
        name: &str,
        bytes: &[u8],
        params: Value,
    ) -> Result<FacadeResponse, FacadeError> {
        self.ensure_ready()?;
        if bytes.is_empty() {
            return Err(FacadeError::new(
                FacadeErrorCode::InvalidDocument,
                "Image bytes must not be empty.",
            ));
        }
        let session = self.session.as_mut().ok_or_else(FacadeError::not_ready)?;
        let result =
            photocraft_engine::file_cmds::place_bytes(session, name, bytes.to_vec(), None, &params)
                .map_err(|error| {
                    FacadeError::new(FacadeErrorCode::CommandFailed, error.to_string())
                })?;
        Ok(FacadeResponse::command_result(result))
    }

    pub fn export_document(&mut self, name: &str) -> Result<Vec<u8>, FacadeError> {
        self.ensure_ready()?;
        let session = self.session.as_ref().ok_or_else(FacadeError::not_ready)?;
        let state = session.active().ok_or_else(|| {
            FacadeError::new(
                FacadeErrorCode::NoDocument,
                "No processor document is open.",
            )
        })?;
        photocraft_io::export(&state.doc, name, &ExportOptions::default())
            .map(|result| result.bytes)
            .map_err(|error| FacadeError::new(FacadeErrorCode::ExportFailed, error.to_string()))
    }

    /// Encodes the supplied image bytes independently of the facade's active document.
    /// The initial codec contract supports PNG only; other formats are capability-gated
    /// by the host rather than silently encoded through a browser Canvas path.
    pub fn export_image(&mut self, name: &str, bytes: &[u8]) -> Result<Vec<u8>, FacadeError> {
        self.ensure_ready()?;
        if bytes.is_empty() {
            return Err(FacadeError::new(
                FacadeErrorCode::InvalidDocument,
                "Image bytes must not be empty.",
            ));
        }
        let imported = photocraft_io::import(name, bytes)
            .map_err(|error| FacadeError::new(FacadeErrorCode::ImportFailed, error.to_string()))?;
        photocraft_io::export(&imported.document, "export.png", &ExportOptions::default())
            .map(|result| result.bytes)
            .map_err(|error| FacadeError::new(FacadeErrorCode::ExportFailed, error.to_string()))
    }

    /// 把输入图片转码成目标格式。
    ///
    /// `format` 用 MIME 字符串（`image/png` / `image/jpeg` / `image/webp`），
    /// 与前端 `ExportInput.format` 一致，避免两端各维护一套枚举。
    ///
    /// `quality` 只对 JPEG 有意义（1–100）；PNG 与 WebP 在这里都是无损编码，
    /// 传了也会被忽略——WebP 的有损编码需要 libwebp 的 C 依赖，
    /// 会让 wasm 构建多一条外部工具链，代价大于收益。
    pub fn export_image_as(
        &mut self,
        name: &str,
        bytes: &[u8],
        format: &str,
        quality: Option<f32>,
    ) -> Result<Vec<u8>, FacadeError> {
        let png = self.export_image(name, bytes)?;
        if format == "image/png" {
            return Ok(png);
        }
        let decoded = image::load_from_memory_with_format(&png, image::ImageFormat::Png)
            .map_err(|error| FacadeError::new(FacadeErrorCode::ExportFailed, error.to_string()))?;
        let mut out: Vec<u8> = Vec::new();
        match format {
            "image/jpeg" => {
                // JPEG 没有 alpha 通道：透明像素必须先压到白底上，
                // 否则直接丢通道会得到黑色或随机色的边缘。
                let flattened = flatten_on_white(&decoded);
                let quality = quality.unwrap_or(90.0).clamp(1.0, 100.0) as u8;
                let mut encoder =
                    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, quality);
                encoder
                    .encode_image(&flattened)
                    .map_err(|error| FacadeError::new(FacadeErrorCode::ExportFailed, error.to_string()))?;
            }
            "image/webp" => {
                let mut encoder =
                    image::codecs::webp::WebPEncoder::new_lossless(&mut out);
                encoder
                    .encode(
                        decoded.to_rgba8().as_raw(),
                        decoded.width(),
                        decoded.height(),
                        image::ExtendedColorType::Rgba8,
                    )
                    .map_err(|error| FacadeError::new(FacadeErrorCode::ExportFailed, error.to_string()))?;
            }
            other => {
                return Err(FacadeError::new(
                    FacadeErrorCode::ExportFailed,
                    format!("Unsupported export format: {other}"),
                ))
            }
        }
        Ok(out)
    }

    /// Rasterizes an encoded image through the compatibility import/export pipeline.
    ///
    /// This is a stateless processor ABI: the editor owns the source asset and
    /// receives a new encoded asset. The facade can therefore add pixel
    /// operations without coupling the interactive renderer to Rust objects.
    pub fn process_image(
        &mut self,
        name: &str,
        bytes: &[u8],
        operation: Value,
    ) -> Result<Vec<u8>, FacadeError> {
        self.ensure_ready()?;
        if bytes.is_empty() {
            return Err(FacadeError::new(
                FacadeErrorCode::InvalidDocument,
                "Image bytes must not be empty.",
            ));
        }
        self.process_image_with_original(name, bytes, operation, None)
    }

    pub fn process_brush(
        &mut self,
        name: &str,
        current: &[u8],
        original: &[u8],
        operation: Value,
    ) -> Result<Vec<u8>, FacadeError> {
        self.ensure_ready()?;
        if current.is_empty() || original.is_empty() {
            return Err(FacadeError::new(
                FacadeErrorCode::InvalidDocument,
                "Current and original mask bytes must not be empty.",
            ));
        }
        self.process_image_with_original(name, current, operation, Some(original))
    }

    fn process_image_with_original(
        &mut self,
        name: &str,
        bytes: &[u8],
        operation: Value,
        original: Option<&[u8]>,
    ) -> Result<Vec<u8>, FacadeError> {
        let kind = operation
            .get("kind")
            .and_then(Value::as_str)
            .unwrap_or_default();
        if kind == "brush"
            && operation.get("mode").and_then(Value::as_str) == Some("restore")
            && original.is_none()
        {
            return Err(FacadeError::new(
                FacadeErrorCode::InvalidDocument,
                "Restore brush requires an original mask.",
            ));
        }
        match kind {
            "rasterize" => {
                let imported = photocraft_io::import(name, bytes).map_err(|error| {
                    FacadeError::new(FacadeErrorCode::ImportFailed, error.to_string())
                })?;
                photocraft_io::export(
                    &imported.document,
                    "processed.png",
                    &ExportOptions::default(),
                )
                .map(|result| result.bytes)
                .map_err(|error| FacadeError::new(FacadeErrorCode::ExportFailed, error.to_string()))
            }
            "channel" => {
                // 单选走 `channel`（历史字段，行为不变）；多选走 additive 的 `channels` 数组。
                // 多选的覆盖度 = 所选通道值的**算术平均**；输出恒为不透明灰度（规范遮罩），
                // 因此不再像旧的 canvas 实现那样在选中 alpha 时保留透明度 —— 那种结果会被
                // `detect_mask_channel` 判成 Alpha 语义，与其亮度含义相反。
                let selected: Vec<String> = match operation.get("channels").and_then(Value::as_array) {
                    Some(values) => values
                        .iter()
                        .filter_map(Value::as_str)
                        .map(str::to_string)
                        .collect(),
                    None => vec![
                        operation
                            .get("channel")
                            .and_then(Value::as_str)
                            .unwrap_or_default()
                            .to_string(),
                    ],
                };
                if selected.is_empty() {
                    return Err(FacadeError::new(
                        FacadeErrorCode::InvalidDocument,
                        "At least one image channel must be selected.",
                    ));
                }
                for channel in &selected {
                    if !matches!(channel.as_str(), "red" | "green" | "blue" | "alpha") {
                        return Err(FacadeError::new(
                            FacadeErrorCode::UnsupportedOperation,
                            format!("Image channel {channel} is not supported yet."),
                        ));
                    }
                }
                let imported = photocraft_io::import(name, bytes).map_err(|error| {
                    FacadeError::new(FacadeErrorCode::ImportFailed, error.to_string())
                })?;
                let normalized = photocraft_io::export(
                    &imported.document,
                    "normalized.png",
                    &ExportOptions::default(),
                )
                .map_err(|error| {
                    FacadeError::new(FacadeErrorCode::ExportFailed, error.to_string())
                })?;
                let decoded = image::load_from_memory(&normalized.bytes).map_err(|error| {
                    FacadeError::new(FacadeErrorCode::ImportFailed, error.to_string())
                })?;
                let mut pixels = decoded.to_rgba8();
                for pixel in pixels.pixels_mut() {
                    let [red, green, blue, alpha] = pixel.0;
                    let values: Vec<u8> = selected
                        .iter()
                        .map(|channel| match channel.as_str() {
                            "red" => red,
                            "green" => green,
                            "blue" => blue,
                            _ => alpha,
                        })
                        .collect();
                    let total: u32 = values.iter().map(|value| u32::from(*value)).sum();
                    let value = ((total + values.len() as u32 / 2) / values.len() as u32) as u8;
                    pixel.0 = [value, value, value, 255];
                }
                let mut output = Cursor::new(Vec::new());
                image::DynamicImage::ImageRgba8(pixels)
                    .write_to(&mut output, image::ImageFormat::Png)
                    .map_err(|error| {
                        FacadeError::new(FacadeErrorCode::ExportFailed, error.to_string())
                    })?;
                Ok(output.into_inner())
            }
            "solid-key" => {
                let background = parse_color(
                    operation
                        .get("backgroundColor")
                        .and_then(Value::as_str)
                        .unwrap_or("#ffffff"),
                )?;
                let threshold = operation
                    .get("threshold")
                    .and_then(Value::as_f64)
                    .unwrap_or(48.0)
                    .clamp(0.0, 441.67);
                let softness = operation
                    .get("softness")
                    .and_then(Value::as_f64)
                    .unwrap_or(24.0)
                    .clamp(0.0, 441.67 - threshold);
                let imported = photocraft_io::import(name, bytes).map_err(|error| {
                    FacadeError::new(FacadeErrorCode::ImportFailed, error.to_string())
                })?;
                let normalized = photocraft_io::export(
                    &imported.document,
                    "normalized.png",
                    &ExportOptions::default(),
                )
                .map_err(|error| {
                    FacadeError::new(FacadeErrorCode::ExportFailed, error.to_string())
                })?;
                let source = image::load_from_memory(&normalized.bytes)
                    .map_err(|error| {
                        FacadeError::new(FacadeErrorCode::ImportFailed, error.to_string())
                    })?
                    .to_rgba8();
                let mut mask = image::RgbaImage::new(source.width(), source.height());
                for (source_pixel, mask_pixel) in source.pixels().zip(mask.pixels_mut()) {
                    let [red, green, blue, alpha] = source_pixel.0;
                    let distance = (f64::from(red.abs_diff(background[0])).powi(2)
                        + f64::from(green.abs_diff(background[1])).powi(2)
                        + f64::from(blue.abs_diff(background[2])).powi(2))
                    .sqrt();
                    let coverage = if distance <= threshold {
                        0.0
                    } else if softness <= f64::EPSILON || distance >= threshold + softness {
                        1.0
                    } else {
                        let t = ((distance - threshold) / softness).clamp(0.0, 1.0);
                        t * t * (3.0 - 2.0 * t)
                    };
                    let output_alpha =
                        (f64::from(alpha) * coverage).round().clamp(0.0, 255.0) as u8;
                    *mask_pixel = image::Rgba([255, 255, 255, output_alpha]);
                }
                let mut output = Cursor::new(Vec::new());
                image::DynamicImage::ImageRgba8(mask)
                    .write_to(&mut output, image::ImageFormat::Png)
                    .map_err(|error| {
                        FacadeError::new(FacadeErrorCode::ExportFailed, error.to_string())
                    })?;
                Ok(output.into_inner())
            }
            // 掩码×掩码 → 掩码（MASK-03）。载荷沿用同一个双载荷入口：
            // `bytes` = base mask、`mask` = other mask，因此不需要新增 ABI 导出。
            // 掩码×掩码 → 掩码（MASK-03）。载荷沿用同一个双载荷入口：
            // `bytes` = base mask、`mask` = other mask，因此不需要新增 ABI 导出。
            // CUT-01B：覆盖度公式抽到 `CoverageCombine`（`selection-combine` 共用同一份），
            // 本分支的行为与抽取前逐位一致。
            "mask-combine" => {
                let operation_name = operation
                    .get("operation")
                    .and_then(Value::as_str)
                    .unwrap_or_default();
                let combine = CoverageCombine::from_mask_combine(operation_name).ok_or_else(|| {
                    FacadeError::new(
                        FacadeErrorCode::UnsupportedOperation,
                        format!("Mask combine operation {operation_name} is not supported yet."),
                    )
                })?;
                let other_payload = original.ok_or_else(|| {
                    FacadeError::new(
                        FacadeErrorCode::InvalidDocument,
                        "Mask combine requires a second mask.",
                    )
                })?;
                let base = decode_bounded(bytes, None)?.to_rgba8();
                let other = decode_bounded(other_payload, None)?.to_rgba8();
                if base.dimensions() != other.dimensions() {
                    return Err(FacadeError::new(
                        FacadeErrorCode::InvalidDocument,
                        "Mask combine requires both masks to have the same dimensions.",
                    ));
                }
                let coverage = combine_coverage_values(
                    &mask_coverage(&base),
                    &mask_coverage(&other),
                    combine,
                );
                encode_coverage_png(base.width(), base.height(), &coverage)
            }
            // 选区布尔（CUT-01B）：与 `mask-combine` 共用同一份覆盖度公式，仅 operation 名不同
            // （selection 的 `add` == mask 的 `union`）。双载荷槽位同上（无新增 ABI 导出）。
            "selection-combine" => {
                let operation_name = operation
                    .get("operation")
                    .and_then(Value::as_str)
                    .unwrap_or_default();
                let combine = CoverageCombine::from_selection(operation_name).ok_or_else(|| {
                    FacadeError::new(
                        FacadeErrorCode::UnsupportedOperation,
                        format!("Selection combine operation {operation_name} is not supported yet."),
                    )
                })?;
                let other_payload = original.ok_or_else(|| {
                    FacadeError::new(
                        FacadeErrorCode::InvalidDocument,
                        "Selection combine requires a second mask.",
                    )
                })?;
                let base = decode_bounded(bytes, None)?.to_rgba8();
                let other = decode_bounded(other_payload, None)?.to_rgba8();
                if base.dimensions() != other.dimensions() {
                    return Err(FacadeError::new(
                        FacadeErrorCode::InvalidDocument,
                        "Selection combine requires both masks to have the same dimensions.",
                    ));
                }
                let coverage = combine_coverage_values(
                    &mask_coverage(&base),
                    &mask_coverage(&other),
                    combine,
                );
                encode_coverage_png(base.width(), base.height(), &coverage)
            }
            // 选区形态学（CUT-01B）：源像素单位欧氏圆盘；半径四舍五入并 clamp [0, 64]；
            // 边界外视为 coverage 0（与 TS 契约 `selection-refinement.ts` 一致）。
            "selection-morphology" => {
                let mode = operation
                    .get("mode")
                    .and_then(Value::as_str)
                    .unwrap_or_default();
                let morphology = match mode {
                    "expand" => SelectionMorphology::Expand,
                    "contract" => SelectionMorphology::Contract,
                    _ => {
                        return Err(FacadeError::new(
                            FacadeErrorCode::UnsupportedOperation,
                            format!("Selection morphology mode {mode} is not supported yet."),
                        ))
                    }
                };
                let radius = operation
                    .get("radiusPx")
                    .and_then(Value::as_f64)
                    .unwrap_or(0.0);
                let (width, height, coverage) = decode_coverage(bytes)?;
                let result = morph_selection_coverage(width, height, &coverage, radius, morphology);
                encode_coverage_png(width, height, &result)
            }
            // 选区羽化（CUT-01B）：边界复制延拓的归一化方框模糊；均匀区 0/255 不变。
            "selection-feather" => {
                let radius = operation
                    .get("radiusPx")
                    .and_then(Value::as_f64)
                    .unwrap_or(0.0);
                let (width, height, coverage) = decode_coverage(bytes)?;
                let result = feather_selection_coverage(width, height, &coverage, radius);
                encode_coverage_png(width, height, &result)
            }
            // 选区复合入口（CUT-01B）：**先形态学后羽化**（契约冻结顺序）。
            // `expandPx` 正 = Expand、负 = Contract；`featherPx` 负值按 0。
            "selection-refine" => {
                let expand = operation
                    .get("expandPx")
                    .and_then(Value::as_f64)
                    .unwrap_or(0.0);
                let feather = operation
                    .get("featherPx")
                    .and_then(Value::as_f64)
                    .unwrap_or(0.0);
                let (width, height, coverage) = decode_coverage(bytes)?;
                let result = refine_selection_coverage(width, height, &coverage, expand, feather);
                encode_coverage_png(width, height, &result)
            }
            "mask-refine" => {
                let refinement = operation.get("refinement").ok_or_else(|| {
                    FacadeError::new(
                        FacadeErrorCode::InvalidDocument,
                        "Mask refinement parameters are required.",
                    )
                })?;
                let smooth = refinement
                    .get("smooth")
                    .and_then(Value::as_f64)
                    .unwrap_or(0.0)
                    .clamp(0.0, 100.0);
                let feather = refinement
                    .get("feather")
                    .and_then(Value::as_f64)
                    .unwrap_or(0.0)
                    .clamp(0.0, 100.0);
                let contrast = refinement
                    .get("contrast")
                    .and_then(Value::as_f64)
                    .unwrap_or(0.0)
                    .clamp(-100.0, 100.0);
                let shift_edge = refinement
                    .get("shiftEdge")
                    .and_then(Value::as_f64)
                    .unwrap_or(0.0)
                    .clamp(-100.0, 100.0);
                let imported = photocraft_io::import(name, bytes).map_err(|error| {
                    FacadeError::new(FacadeErrorCode::ImportFailed, error.to_string())
                })?;
                let normalized = photocraft_io::export(
                    &imported.document,
                    "normalized.png",
                    &ExportOptions::default(),
                )
                .map_err(|error| {
                    FacadeError::new(FacadeErrorCode::ExportFailed, error.to_string())
                })?;
                let decoded = image::load_from_memory(&normalized.bytes).map_err(|error| {
                    FacadeError::new(FacadeErrorCode::ImportFailed, error.to_string())
                })?;
                let mut pixels = decoded.to_rgba8();
                // 覆盖度落在哪个通道由 `detect_mask_channel` 判定，绝不绕过（PROC-03）：
                // 规范遮罩把覆盖度放在**亮度**且全不透明，历史遮罩放在 alpha。
                // 细化必须在**覆盖度**上运算并保持各自的编码不变 —— 否则一次 contrast
                // 就会把规范遮罩写成 alpha=179 的非不透明态，之后的 `detect_mask_channel`
                // 会把它判成 Alpha 语义，画笔与合成（luminance × alpha/255）全部换义。
                let channel = detect_mask_channel(&pixels);
                let mut coverage = image::GrayImage::new(pixels.width(), pixels.height());
                for (x, y, pixel) in pixels.enumerate_pixels() {
                    let value = match channel {
                        MaskChannel::Luminance => mask_luma(&pixel.0).round().clamp(0.0, 255.0) as u8,
                        MaskChannel::Alpha => pixel.0[3],
                    };
                    coverage.put_pixel(x, y, image::Luma([value]));
                }
                let blur_radius = (smooth * 0.08 + feather * 0.12) as f32;
                let refined = if blur_radius > 0.0 {
                    image::imageops::blur(&coverage, blur_radius)
                } else {
                    coverage
                };
                let contrast_factor = 1.0 + contrast / 100.0;
                let shift = shift_edge * 2.55;
                for (x, y, value) in refined.enumerate_pixels() {
                    let adjusted = ((f64::from(value.0[0]) - 128.0) * contrast_factor + 128.0 + shift)
                        .clamp(0.0, 255.0)
                        .round() as u8;
                    let pixel = pixels.get_pixel_mut(x, y);
                    match channel {
                        // 亮度分支只写 RGB 并把 alpha 钉在 255：输出仍是规范遮罩。
                        MaskChannel::Luminance => pixel.0 = [adjusted, adjusted, adjusted, 255],
                        // alpha 分支只写 alpha：与历史实现逐字节同义。
                        MaskChannel::Alpha => pixel.0[3] = adjusted,
                    }
                }
                let mut output = Cursor::new(Vec::new());
                image::DynamicImage::ImageRgba8(pixels)
                    .write_to(&mut output, image::ImageFormat::Png)
                    .map_err(|error| {
                        FacadeError::new(FacadeErrorCode::ExportFailed, error.to_string())
                    })?;
                Ok(output.into_inner())
            }
            "brush" => {
                let mode = operation
                    .get("mode")
                    .and_then(Value::as_str)
                    .unwrap_or("paint");
                if !matches!(mode, "paint" | "erase" | "restore" | "refine") {
                    return Err(FacadeError::new(
                        FacadeErrorCode::UnsupportedOperation,
                        format!("Brush mode {mode} is not supported yet."),
                    ));
                }
                let strokes = operation
                    .get("strokes")
                    .and_then(Value::as_array)
                    .ok_or_else(|| {
                        FacadeError::new(
                            FacadeErrorCode::InvalidDocument,
                            "Brush strokes are required.",
                        )
                    })?;
                let imported = photocraft_io::import(name, bytes).map_err(|error| {
                    FacadeError::new(FacadeErrorCode::ImportFailed, error.to_string())
                })?;
                let normalized = photocraft_io::export(
                    &imported.document,
                    "normalized.png",
                    &ExportOptions::default(),
                )
                .map_err(|error| {
                    FacadeError::new(FacadeErrorCode::ExportFailed, error.to_string())
                })?;
                let mut pixels = image::load_from_memory(&normalized.bytes)
                    .map_err(|error| {
                        FacadeError::new(FacadeErrorCode::ImportFailed, error.to_string())
                    })?
                    .to_rgba8();
                let original_pixels = original
                    .map(|source| {
                        decode_bounded(source, None)
                            .map(|image| image.to_rgba8())
                    })
                    .transpose()?;
                if let Some(original_pixels) = &original_pixels {
                    if original_pixels.dimensions() != pixels.dimensions() {
                        return Err(FacadeError::new(
                            FacadeErrorCode::InvalidDocument,
                            "Current and original mask dimensions must match.",
                        ));
                    }
                }
                let channel = detect_mask_channel(&pixels);
                for stroke in strokes {
                    let x = stroke.get("x").and_then(Value::as_f64).unwrap_or(-1.0);
                    let y = stroke.get("y").and_then(Value::as_f64).unwrap_or(-1.0);
                    let radius = stroke
                        .get("radius")
                        .and_then(Value::as_f64)
                        .unwrap_or(0.0)
                        .max(0.0);
                    if radius == 0.0 {
                        continue;
                    }
                    let opacity = stroke
                        .get("opacity")
                        .and_then(Value::as_f64)
                        .unwrap_or(1.0)
                        .clamp(0.0, 1.0);
                    let hardness = stroke
                        .get("hardness")
                        .and_then(Value::as_f64)
                        .unwrap_or(0.0)
                        .clamp(0.0, 1.0);
                    let pressure = stroke
                        .get("pressure")
                        .and_then(Value::as_f64)
                        .unwrap_or(1.0)
                        .clamp(0.0, 1.0);
                    let min_x = (x - radius).floor().max(0.0) as u32;
                    let max_x = (x + radius)
                        .ceil()
                        .min(f64::from(pixels.width().saturating_sub(1)))
                        as u32;
                    let min_y = (y - radius).floor().max(0.0) as u32;
                    let max_y = (y + radius)
                        .ceil()
                        .min(f64::from(pixels.height().saturating_sub(1)))
                        as u32;
                    for py in min_y..=max_y {
                        for px in min_x..=max_x {
                            let distance = (((f64::from(px) + 0.5 - x).powi(2)
                                + (f64::from(py) + 0.5 - y).powi(2))
                            .sqrt())
                                / radius;
                            if distance >= 1.0 {
                                continue;
                            }
                            let edge = if distance <= hardness {
                                1.0
                            } else {
                                1.0 - ((distance - hardness) / (1.0 - hardness.max(0.0001)))
                                    .clamp(0.0, 1.0)
                            };
                            let coverage = (edge * opacity * pressure) as f32;
                            let pixel = pixels.get_pixel_mut(px, py);
                            match channel {
                                // Opaque grayscale mask: coverage lives in the luminance, so paint
                                // must drive it towards 255 (previously this was a no-op, because
                                // alpha was already 255), restore towards the original luminance and
                                // erase towards 0. Alpha is left untouched at 255, which is what keeps
                                // auto-detection stable and what keeps the renderer's
                                // `luminance * alpha / 255` effective coverage exact.
                                MaskChannel::Luminance => {
                                    let current = mask_luma(&pixel.0);
                                    let next = if mode == "erase" {
                                        current * (1.0 - coverage)
                                    } else if mode == "restore" {
                                        let original = mask_luma(
                                            &original_pixels
                                                .as_ref()
                                                .expect("restore brush requires original mask")
                                                .get_pixel(px, py)
                                                .0,
                                        );
                                        current + (original - current) * coverage
                                    } else if mode == "refine" {
                                        current + (128.0 - current) * coverage
                                    } else {
                                        current + (255.0 - current) * coverage
                                    };
                                    let value = next.round().clamp(0.0, 255.0) as u8;
                                    pixel.0[0] = value;
                                    pixel.0[1] = value;
                                    pixel.0[2] = value;
                                }
                                // Alpha-semantic mask: unchanged behaviour, byte for byte.
                                MaskChannel::Alpha => {
                                    let alpha = f32::from(pixel.0[3]);
                                    let next = if mode == "erase" {
                                        alpha * (1.0 - coverage)
                                    } else if mode == "restore" {
                                        let original_alpha = original_pixels
                                            .as_ref()
                                            .expect("restore brush requires original mask")
                                            .get_pixel(px, py)
                                            .0[3]
                                            as f32;
                                        alpha + (original_alpha - alpha) * coverage
                                    } else if mode == "refine" {
                                        alpha + (128.0 - alpha) * coverage
                                    } else {
                                        alpha + (255.0 - alpha) * coverage
                                    };
                                    pixel.0[3] = next.round().clamp(0.0, 255.0) as u8;
                                }
                            }
                        }
                    }
                }
                let mut output = Cursor::new(Vec::new());
                image::DynamicImage::ImageRgba8(pixels)
                    .write_to(&mut output, image::ImageFormat::Png)
                    .map_err(|error| {
                        FacadeError::new(FacadeErrorCode::ExportFailed, error.to_string())
                    })?;
                Ok(output.into_inner())
            }
            "filter" => {
                let filter = operation
                    .get("filter")
                    .and_then(Value::as_str)
                    .unwrap_or_default();
                if filter != "grayscale" {
                    return Err(FacadeError::new(
                        FacadeErrorCode::UnsupportedOperation,
                        format!("Image filter {filter} is not supported yet."),
                    ));
                }
                let opaque_alpha = operation
                    .get("parameters")
                    .and_then(|parameters| parameters.get("opaqueAlpha"))
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                // Normalize vector/format-specific inputs through the compatibility layer. This keeps
                // the pixel filter independent from the source codec (SVG, PNG, JPEG, ...).
                let imported = photocraft_io::import(name, bytes).map_err(|error| {
                    FacadeError::new(FacadeErrorCode::ImportFailed, error.to_string())
                })?;
                let normalized = photocraft_io::export(
                    &imported.document,
                    "normalized.png",
                    &ExportOptions::default(),
                )
                .map_err(|error| {
                    FacadeError::new(FacadeErrorCode::ExportFailed, error.to_string())
                })?;
                let decoded = image::load_from_memory(&normalized.bytes).map_err(|error| {
                    FacadeError::new(FacadeErrorCode::ImportFailed, error.to_string())
                })?;
                let mut pixels = decoded.to_rgba8();
                for pixel in pixels.pixels_mut() {
                    let [red, green, blue, alpha] = pixel.0;
                    let luminance = (0.299 * f32::from(red)
                        + 0.587 * f32::from(green)
                        + 0.114 * f32::from(blue))
                    .round() as u8;
                    pixel.0 = [luminance, luminance, luminance, if opaque_alpha { 255 } else { alpha }];
                }
                let mut output = Cursor::new(Vec::new());
                image::DynamicImage::ImageRgba8(pixels)
                    .write_to(&mut output, image::ImageFormat::Png)
                    .map_err(|error| {
                        FacadeError::new(FacadeErrorCode::ExportFailed, error.to_string())
                    })?;
                Ok(output.into_inner())
            }
            _ => Err(FacadeError::new(
                FacadeErrorCode::UnsupportedOperation,
                format!("Rust/WASM processor does not support {kind} yet."),
            )),
        }
    }

    /// Applies an encoded grayscale/alpha mask to an encoded source image.
    ///
    /// The source is normalized through the compatibility layer so the processor accepts the same
    /// source formats as rasterize/filter. The mask is deliberately a separate byte input:
    /// callers can keep the canonical source and mask assets independent and compose them only
    /// for a derived raster result.
    /// CUT-07-MASKFILTER-01：掩版高斯近似模糊（可分离盒式，半径 clamp 0–64）。
    pub fn blur_mask(&mut self, bytes: &[u8], radius_px: f64) -> Result<Vec<u8>, FacadeError> {
        self.ensure_ready()?;
        let (width, height, coverage) = decode_coverage(bytes)?;
        let result = blur_coverage(width, height, &coverage, mask_filter_radius(radius_px));
        encode_coverage_png(width, height, &result)
    }

    /// CUT-07-MASKFILTER-01：unsharp mask（`out = clamp(mask + amount*(mask - blur))`）。
    pub fn sharpen_mask(&mut self, bytes: &[u8], amount: f64, radius_px: f64) -> Result<Vec<u8>, FacadeError> {
        self.ensure_ready()?;
        let (width, height, coverage) = decode_coverage(bytes)?;
        let result = sharpen_coverage(
            width,
            height,
            &coverage,
            mask_filter_radius(radius_px),
            mask_filter_amount(amount),
        );
        encode_coverage_png(width, height, &result)
    }

    pub fn process_mask(
        &mut self,
        name: &str,
        source: &[u8],
        mask: &[u8],
        operation: Value,
    ) -> Result<Vec<u8>, FacadeError> {
        self.ensure_ready()?;
        if source.is_empty() || mask.is_empty() {
            return Err(FacadeError::new(
                FacadeErrorCode::InvalidDocument,
                "Source and mask image bytes must not be empty.",
            ));
        }
        // 掩码×掩码（MASK-03）与选区布尔（CUT-01B）都复用本入口的两个载荷槽位：
        // `source` = base、`mask` = other。这里显式派发，因此不需要新增 ABI 导出
        //（既有 `process_mask` 签名不变）。
        if matches!(
            operation.get("kind").and_then(Value::as_str),
            Some("mask-combine") | Some("selection-combine")
        ) {
            return self.process_image_with_original(name, source, operation, Some(mask));
        }
        let mode = operation
            .get("mode")
            .and_then(Value::as_str)
            .unwrap_or("alpha");
        if mode != "alpha" && mode != "luminance" {
            return Err(FacadeError::new(
                FacadeErrorCode::UnsupportedOperation,
                format!("Mask mode {mode} is not supported yet."),
            ));
        }
        let inverted = operation
            .get("inverted")
            .and_then(Value::as_bool)
            .unwrap_or(false);

        let imported = photocraft_io::import(name, source)
            .map_err(|error| FacadeError::new(FacadeErrorCode::ImportFailed, error.to_string()))?;
        let normalized = photocraft_io::export(
            &imported.document,
            "normalized.png",
            &ExportOptions::default(),
        )
        .map_err(|error| FacadeError::new(FacadeErrorCode::ExportFailed, error.to_string()))?;
        let mut pixels = image::load_from_memory(&normalized.bytes)
            .map_err(|error| FacadeError::new(FacadeErrorCode::ImportFailed, error.to_string()))?
            .to_rgba8();
        let mask_pixels = decode_bounded(mask, None)?.to_rgba8();
        if pixels.dimensions() != mask_pixels.dimensions() {
            return Err(FacadeError::new(
                FacadeErrorCode::InvalidDocument,
                format!(
                    "Source and mask dimensions must match ({}x{} vs {}x{}).",
                    pixels.width(),
                    pixels.height(),
                    mask_pixels.width(),
                    mask_pixels.height(),
                ),
            ));
        }

        for (pixel, mask_pixel) in pixels.pixels_mut().zip(mask_pixels.pixels()) {
            let [red, green, blue, mask_alpha] = mask_pixel.0;
            let mut coverage = if mode == "luminance" {
                (0.2126 * f32::from(red) + 0.7152 * f32::from(green) + 0.0722 * f32::from(blue))
                    .round() as u8
            } else {
                mask_alpha
            };
            if mode == "luminance" {
                coverage = ((u16::from(coverage) * u16::from(mask_alpha)) / 255) as u8;
            }
            if inverted {
                coverage = 255 - coverage;
            }
            pixel.0[3] = ((u16::from(pixel.0[3]) * u16::from(coverage)) / 255) as u8;
        }

        let mut output = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(pixels)
            .write_to(&mut output, image::ImageFormat::Png)
            .map_err(|error| FacadeError::new(FacadeErrorCode::ExportFailed, error.to_string()))?;
        Ok(output.into_inner())
    }

    /// WARP-03：规则网格局部重采样（Native 入口）。
    ///
    /// `source` 是源图层 PNG，`mask` 是可选的 Selection/Mask PNG（通道语义沿用
    /// `process_mask` 的 `detect_mask_channel`），`grid` 是源 PNG 像素坐标空间的规则网格，
    /// `boundary_mode` 第一版只接受 `"clamp"`。返回与源图同尺寸的变形后 PNG；
    /// mask 外像素逐字节保持不变；输出 PNG 内嵌 tEXt `AlgorithmVersion` 记录算法版本。
    ///
    /// 错误码域：`INVALID_DOCUMENT` / `IMPORT_FAILED` / `EXPORT_FAILED` /
    /// `UNSUPPORTED_OPERATION` 复用既有 `FacadeErrorCode` 同名码，Warp 专用
    /// `INVALID_GRID` / `GRID_OUT_OF_BOUNDS` / `DEGENERATE_GRID` / `EMPTY_SELECTION` /
    /// `MASK_MISMATCH` / `WARP_FAILED` 见 `local_warp::LocalWarpCode`。
    pub fn process_local_warp(
        &mut self,
        source: &[u8],
        mask: Option<&[u8]>,
        grid: &local_warp::WarpGrid,
        boundary_mode: &str,
    ) -> Result<Vec<u8>, FacadeError> {
        self.ensure_ready()?;
        if source.is_empty() {
            return Err(FacadeError::new(
                FacadeErrorCode::InvalidDocument,
                "Source image bytes must not be empty.",
            ));
        }
        if mask.is_some_and(<[u8]>::is_empty) {
            return Err(FacadeError::new(
                FacadeErrorCode::InvalidDocument,
                "Mask bytes must not be empty when a mask is supplied.",
            ));
        }
        // 直接复用 JSON 入口：Warp 的全部解析 / 校验 / 几何 / 编码只有一份实现，
        // Native 与 wasm 不可能出现两套语义。
        use base64::Engine as _;
        let source_base64 = base64::engine::general_purpose::STANDARD.encode(source);
        let mask_base64 = mask.map(|bytes| base64::engine::general_purpose::STANDARD.encode(bytes));
        let request = serde_json::json!({
            "sourceBase64": source_base64,
            "maskBase64": mask_base64,
            "boundaryMode": boundary_mode,
            "grid": grid,
        });
        let response: serde_json::Value =
            serde_json::from_str(&local_warp::warp_png_json(&request.to_string()))
                .map_err(|error| {
                    FacadeError::new(FacadeErrorCode::Serialization, error.to_string())
                })?;
        if response.get("ok").and_then(serde_json::Value::as_bool) != Some(true) {
            let code = response
                .pointer("/error/code")
                .and_then(serde_json::Value::as_str)
                .unwrap_or("WARP_FAILED");
            let message = response
                .pointer("/error/message")
                .and_then(serde_json::Value::as_str)
                .unwrap_or("Local warp failed.");
            return Err(FacadeError::new(local_warp_facade_code(code), message));
        }
        let encoded = response
            .get("bytesBase64")
            .and_then(serde_json::Value::as_str)
            .ok_or_else(|| {
                FacadeError::new(
                    FacadeErrorCode::Serialization,
                    "Local warp response is missing bytesBase64.",
                )
            })?;
        base64::engine::general_purpose::STANDARD
            .decode(encoded)
            .map_err(|error| FacadeError::new(FacadeErrorCode::Serialization, error.to_string()))
    }

    /// Removes background-color spill from semi-transparent edge pixels using a separate mask.
    /// The source image and mask remain independent in the editor document; this returns only a
    /// derived image asset, so the operation is reversible through document history.
    pub fn process_decontaminate(
        &mut self,
        name: &str,
        source: &[u8],
        mask: &[u8],
        operation: Value,
    ) -> Result<Vec<u8>, FacadeError> {
        self.ensure_ready()?;
        if source.is_empty() || mask.is_empty() {
            return Err(FacadeError::new(
                FacadeErrorCode::InvalidDocument,
                "Source and mask image bytes must not be empty.",
            ));
        }
        let background = parse_color(
            operation
                .get("backgroundColor")
                .and_then(Value::as_str)
                .unwrap_or("#ffffff"),
        )?;
        let strength = operation
            .get("strength")
            .and_then(Value::as_f64)
            .unwrap_or(1.0)
            .clamp(0.0, 1.0);
        let imported = photocraft_io::import(name, source)
            .map_err(|error| FacadeError::new(FacadeErrorCode::ImportFailed, error.to_string()))?;
        let normalized = photocraft_io::export(
            &imported.document,
            "normalized.png",
            &ExportOptions::default(),
        )
        .map_err(|error| FacadeError::new(FacadeErrorCode::ExportFailed, error.to_string()))?;
        let mut pixels = image::load_from_memory(&normalized.bytes)
            .map_err(|error| FacadeError::new(FacadeErrorCode::ImportFailed, error.to_string()))?
            .to_rgba8();
        let mask_pixels = decode_bounded(mask, None)?.to_rgba8();
        if pixels.dimensions() != mask_pixels.dimensions() {
            return Err(FacadeError::new(
                FacadeErrorCode::InvalidDocument,
                "Source and mask dimensions must match.",
            ));
        }
        for (pixel, mask_pixel) in pixels.pixels_mut().zip(mask_pixels.pixels()) {
            let alpha = f64::from(mask_pixel.0[3]) / 255.0;
            if alpha <= 0.0 || alpha >= 1.0 || strength <= 0.0 {
                continue;
            }
            // Strength controls how much of the recovered foreground is applied. The
            // semi-transparent coverage already limits this branch, so applying another
            // `(1 - alpha)` factor would leave visible background spill at strength 1.
            let factor = strength;
            for channel in 0..3 {
                let observed = f64::from(pixel.0[channel]);
                let bg = f64::from(background[channel]);
                let recovered = ((observed - (1.0 - alpha) * bg) / alpha).clamp(0.0, 255.0);
                pixel.0[channel] = (observed + (recovered - observed) * factor).round() as u8;
            }
        }
        let mut output = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(pixels)
            .write_to(&mut output, image::ImageFormat::Png)
            .map_err(|error| FacadeError::new(FacadeErrorCode::ExportFailed, error.to_string()))?;
        Ok(output.into_inner())
    }

    /// Builds a tri-state trimap from an existing alpha mask. White is known foreground,
    /// transparent is known background, and 50% alpha marks the configurable unknown band.
    /// This is intentionally a separate asset: a later local matting worker can consume it
    /// without mutating the canonical source image or mask.
    pub fn process_guided_matting(
        &mut self,
        name: &str,
        source: &[u8],
        mask: &[u8],
        operation: Value,
    ) -> Result<Vec<u8>, FacadeError> {
        self.ensure_ready()?;
        if source.is_empty() || mask.is_empty() {
            return Err(FacadeError::new(
                FacadeErrorCode::InvalidDocument,
                "Source and mask image bytes must not be empty.",
            ));
        }
        let imported = photocraft_io::import(name, source)
            .map_err(|error| FacadeError::new(FacadeErrorCode::ImportFailed, error.to_string()))?;
        let normalized = photocraft_io::export(
            &imported.document,
            "normalized.png",
            &ExportOptions::default(),
        )
        .map_err(|error| FacadeError::new(FacadeErrorCode::ExportFailed, error.to_string()))?;
        let source_pixels = image::load_from_memory(&normalized.bytes)
            .map_err(|error| FacadeError::new(FacadeErrorCode::ImportFailed, error.to_string()))?
            .to_rgba8();
        let mask_pixels = decode_bounded(mask, None)?.to_rgba8();
        if source_pixels.dimensions() != mask_pixels.dimensions() {
            return Err(FacadeError::new(
                FacadeErrorCode::InvalidDocument,
                "Source and mask dimensions must match.",
            ));
        }
        let roi = operation.get("roi").ok_or_else(|| {
            FacadeError::new(
                FacadeErrorCode::InvalidDocument,
                "Guided matting ROI is required.",
            )
        })?;
        let roi_x = roi.get("x").and_then(Value::as_f64).unwrap_or(0.0);
        let roi_y = roi.get("y").and_then(Value::as_f64).unwrap_or(0.0);
        let roi_w = roi.get("width").and_then(Value::as_f64).unwrap_or(0.0);
        let roi_h = roi.get("height").and_then(Value::as_f64).unwrap_or(0.0);
        if roi_w <= 0.0 || roi_h <= 0.0 {
            return Err(FacadeError::new(
                FacadeErrorCode::InvalidDocument,
                "Guided matting ROI must have positive area.",
            ));
        }
        let radius = operation
            .get("unknownBandRadius")
            .and_then(Value::as_f64)
            .unwrap_or(4.0)
            .clamp(0.0, 64.0)
            .ceil() as i32;
        let mode = operation
            .get("mode")
            .and_then(Value::as_str)
            .unwrap_or("trimap");
        if mode != "trimap" && mode != "matte" {
            return Err(FacadeError::new(
                FacadeErrorCode::UnsupportedOperation,
                format!("Guided matting mode {mode} is not supported."),
            ));
        }
        let width = mask_pixels.width();
        let height = mask_pixels.height();
        let roi_start_x = roi_x.floor().clamp(0.0, f64::from(width)) as u32;
        let roi_start_y = roi_y.floor().clamp(0.0, f64::from(height)) as u32;
        let roi_end_x = (roi_x + roi_w).ceil().clamp(0.0, f64::from(width)) as u32;
        let roi_end_y = (roi_y + roi_h).ceil().clamp(0.0, f64::from(height)) as u32;
        if roi_start_x >= roi_end_x || roi_start_y >= roi_end_y {
            return Err(FacadeError::new(
                FacadeErrorCode::InvalidDocument,
                "Guided matting ROI does not intersect the source.",
            ));
        }
        let mut foreground_sum = [0.0_f64; 3];
        let mut background_sum = [0.0_f64; 3];
        let mut foreground_count = 0.0_f64;
        let mut background_count = 0.0_f64;
        if mode == "matte" {
            for y in roi_start_y..roi_end_y {
                for x in roi_start_x..roi_end_x {
                    let pixel = source_pixels.get_pixel(x, y).0;
                    let mask_alpha = mask_pixels.get_pixel(x, y).0[3];
                    if mask_alpha == 0 || mask_alpha == 255 {
                        let sum = if mask_alpha == 255 {
                            &mut foreground_sum
                        } else {
                            &mut background_sum
                        };
                        for channel in 0..3 {
                            sum[channel] += f64::from(pixel[channel]);
                        }
                        if mask_alpha == 255 {
                            foreground_count += 1.0;
                        } else {
                            background_count += 1.0;
                        }
                    }
                }
            }
            // Prompt samples are deliberately added after the mask samples. This lets a
            // foreground/background click or stroke bias the local color model without
            // changing the canonical mask first.
            if let Some(prompts) = operation.get("prompts").and_then(Value::as_array) {
                for prompt in prompts {
                    let foreground =
                        prompt.get("kind").and_then(Value::as_str) == Some("foreground");
                    let geometry = match prompt.get("geometry") {
                        Some(value) => value,
                        None => continue,
                    };
                    let mut samples: Vec<(f64, f64)> = Vec::new();
                    match geometry.get("kind").and_then(Value::as_str) {
                        Some("point") => {
                            if let (Some(x), Some(y)) = (
                                geometry.get("x").and_then(Value::as_f64),
                                geometry.get("y").and_then(Value::as_f64),
                            ) {
                                samples.push((x, y));
                            }
                        }
                        Some("rect") => {
                            if let (Some(x), Some(y), Some(w), Some(h)) = (
                                geometry.get("x").and_then(Value::as_f64),
                                geometry.get("y").and_then(Value::as_f64),
                                geometry.get("width").and_then(Value::as_f64),
                                geometry.get("height").and_then(Value::as_f64),
                            ) {
                                samples.push((x + w / 2.0, y + h / 2.0));
                            }
                        }
                        Some("stroke") => {
                            if let Some(points) = geometry.get("points").and_then(Value::as_array) {
                                for point in points {
                                    if let (Some(x), Some(y)) = (
                                        point.get("x").and_then(Value::as_f64),
                                        point.get("y").and_then(Value::as_f64),
                                    ) {
                                        samples.push((x, y));
                                    }
                                }
                            }
                        }
                        _ => {}
                    }
                    for (x, y) in samples {
                        let px = x.floor().clamp(0.0, f64::from(width.saturating_sub(1))) as u32;
                        let py = y.floor().clamp(0.0, f64::from(height.saturating_sub(1))) as u32;
                        let pixel = source_pixels.get_pixel(px, py).0;
                        let sum = if foreground {
                            &mut foreground_sum
                        } else {
                            &mut background_sum
                        };
                        for channel in 0..3 {
                            sum[channel] += f64::from(pixel[channel]);
                        }
                        if foreground {
                            foreground_count += 1.0;
                        } else {
                            background_count += 1.0;
                        }
                    }
                }
            }
            if foreground_count == 0.0 || background_count == 0.0 {
                return Err(FacadeError::new(
                    FacadeErrorCode::InvalidDocument,
                    "Guided matting requires both foreground and background pixels in the ROI.",
                ));
            }
            for channel in 0..3 {
                foreground_sum[channel] /= foreground_count;
                background_sum[channel] /= background_count;
            }
        }
        let mut trimap = image::RgbaImage::new(width, height);
        for y in 0..height {
            for x in 0..width {
                let foreground = mask_pixels.get_pixel(x, y).0[3] >= 128;
                *trimap.get_pixel_mut(x, y) =
                    image::Rgba([255, 255, 255, if foreground { 255 } else { 0 }]);
            }
        }
        for y in roi_start_y..roi_end_y {
            for x in roi_start_x..roi_end_x {
                let foreground = mask_pixels.get_pixel(x, y).0[3] >= 128;
                let mut unknown = false;
                if radius > 0 {
                    'neighbors: for dy in -radius..=radius {
                        for dx in -radius..=radius {
                            if dx * dx + dy * dy > radius * radius {
                                continue;
                            }
                            let nx = i64::from(x) + i64::from(dx);
                            let ny = i64::from(y) + i64::from(dy);
                            if nx < 0 || ny < 0 || nx >= i64::from(width) || ny >= i64::from(height)
                            {
                                continue;
                            }
                            let neighbor = mask_pixels.get_pixel(nx as u32, ny as u32).0[3] >= 128;
                            if neighbor != foreground {
                                unknown = true;
                                break 'neighbors;
                            }
                        }
                    }
                }
                let alpha = if unknown && mode == "matte" {
                    let pixel = source_pixels.get_pixel(x, y).0;
                    let foreground_distance = ((f64::from(pixel[0]) - foreground_sum[0]).powi(2)
                        + (f64::from(pixel[1]) - foreground_sum[1]).powi(2)
                        + (f64::from(pixel[2]) - foreground_sum[2]).powi(2))
                    .sqrt();
                    let background_distance = ((f64::from(pixel[0]) - background_sum[0]).powi(2)
                        + (f64::from(pixel[1]) - background_sum[1]).powi(2)
                        + (f64::from(pixel[2]) - background_sum[2]).powi(2))
                    .sqrt();
                    let confidence = if foreground_distance + background_distance <= f64::EPSILON {
                        0.5
                    } else {
                        background_distance / (foreground_distance + background_distance)
                    };
                    (confidence * 255.0).round().clamp(0.0, 255.0) as u8
                } else if unknown {
                    128
                } else if foreground {
                    255
                } else {
                    0
                };
                *trimap.get_pixel_mut(x, y) = image::Rgba([255, 255, 255, alpha]);
            }
        }
        let mut output = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(trimap)
            .write_to(&mut output, image::ImageFormat::Png)
            .map_err(|error| FacadeError::new(FacadeErrorCode::ExportFailed, error.to_string()))?;
        Ok(output.into_inner())
    }

    pub fn execute(&mut self, command: &str, params: Value) -> Result<FacadeResponse, FacadeError> {
        self.ensure_ready()?;
        if command.trim().is_empty() {
            return Err(FacadeError::new(
                FacadeErrorCode::InvalidCommand,
                "A command id is required.",
            ));
        }
        let session = self.session.as_mut().ok_or_else(FacadeError::not_ready)?;
        let result = session
            .execute(command, params)
            .map_err(|error| FacadeError::new(FacadeErrorCode::CommandFailed, error.to_string()))?;
        Ok(FacadeResponse::command_result(result))
    }

    pub fn dispose(&mut self) {
        self.session = None;
        self.disposed = true;
    }

    pub fn handle_json(&mut self, request: &str) -> Result<String, FacadeError> {
        let request: protocol::FacadeRequest = serde_json::from_str(request)
            .map_err(|error| FacadeError::new(FacadeErrorCode::InvalidJson, error.to_string()))?;
        let response = match request {
            protocol::FacadeRequest::Init => self.init()?,
            protocol::FacadeRequest::CreateDocument { document } => {
                self.create_document(document)?
            }
            protocol::FacadeRequest::Render { render } => {
                FacadeResponse::render(self.render(render)?)
            }
            protocol::FacadeRequest::Import { name, bytes } => {
                self.import_document(&name, &bytes)?
            }
            protocol::FacadeRequest::PlaceImage {
                name,
                bytes,
                params,
            } => self.place_image(
                &name,
                &bytes,
                params.unwrap_or(Value::Object(Default::default())),
            )?,
            protocol::FacadeRequest::Export { name } => {
                FacadeResponse::exported(self.export_document(&name)?, Vec::new())
            }
            protocol::FacadeRequest::Execute { command, params } => self.execute(
                &command,
                params.unwrap_or(Value::Object(Default::default())),
            )?,
            protocol::FacadeRequest::Dispose => {
                self.dispose();
                FacadeResponse::disposed()
            }
        };
        serde_json::to_string(&response)
            .map_err(|error| FacadeError::new(FacadeErrorCode::Serialization, error.to_string()))
    }

    fn ensure_ready(&self) -> Result<(), FacadeError> {
        self.ensure_not_disposed()?;
        if self.session.is_none() {
            return Err(FacadeError::not_ready());
        }
        Ok(())
    }

    fn ensure_not_disposed(&self) -> Result<(), FacadeError> {
        if self.disposed {
            Err(FacadeError::new(
                FacadeErrorCode::Disposed,
                "Rust/WASM processor has been disposed.",
            ))
        } else {
            Ok(())
        }
    }
}

/// Decode limits for every caller-supplied image byte input.
///
/// `import_document` / `export_image` / the pixel operations decode through the compatibility
/// layer, which enforces one limit set (`photocraft-codecs::Limits::default()`: 262144 per side,
/// 2^30 pixels and an 8 GiB / 2 GiB allocation budget). The direct `image` decodes in this file
/// must not be laxer than that, otherwise the PNG import-check ABI accepts a file the import ABI
/// then refuses. `image`'s own default only bounds the allocation (512 MiB), which a
/// wide-but-thin PNG such as 300000x1 slips under.
const MAX_DECODE_DIMENSION: u32 = 1 << 18;

fn decode_limits() -> image::Limits {
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(MAX_DECODE_DIMENSION);
    limits.max_image_height = Some(MAX_DECODE_DIMENSION);
    limits
}

/// Decodes caller-supplied image bytes under [`decode_limits`].
///
/// `format` is `Some` when the caller already verified the container (the PNG import check);
/// `None` sniffs the format from the bytes, matching `image::load_from_memory`. Every failure
/// becomes a structured [`FacadeErrorCode::ImportFailed`], so a malformed or oversized input can
/// never reach a panic (which in WASM would poison the instance into its `aborted` state).
fn decode_bounded(
    bytes: &[u8],
    format: Option<image::ImageFormat>,
) -> Result<image::DynamicImage, FacadeError> {
    let mut reader = match format {
        Some(format) => image::ImageReader::with_format(Cursor::new(bytes), format),
        None => image::ImageReader::new(Cursor::new(bytes))
            .with_guessed_format()
            .map_err(|error| {
                FacadeError::new(FacadeErrorCode::ImportFailed, error.to_string())
            })?,
    };
    reader.limits(decode_limits());
    reader.decode().map_err(decode_failed)
}

/// 把 WARP 模块的稳定错误码字符串映射回既有 `FacadeErrorCode`。
///
/// Warp 专用码（`INVALID_GRID` 等）在既有 `FacadeErrorCode` 中没有对应变体，统一落到
/// `InvalidDocument`（网格是文档的一部分），保证既有错误码枚举不被改动；
/// 精确的 Warp 码仍保留在 `message` 里，并可通过 `local_warp::LocalWarpCode` 直接取得。
fn local_warp_facade_code(code: &str) -> FacadeErrorCode {
    match code {
        "UNSUPPORTED_OPERATION" => FacadeErrorCode::UnsupportedOperation,
        "EXPORT_FAILED" => FacadeErrorCode::ExportFailed,
        "IMPORT_FAILED" => FacadeErrorCode::ImportFailed,
        _ => FacadeErrorCode::InvalidDocument,
    }
}

fn decode_failed(error: image::ImageError) -> FacadeError {
    FacadeError::new(FacadeErrorCode::ImportFailed, error.to_string())
}

/// Which channel of a mask image carries the brush coverage.
///
/// The canonical mask of this editor is an **opaque grayscale** image whose luminance is the
/// coverage (see `src/core/document/mask-types.ts:22`, which models `mode?: 'alpha' | 'luminance'`,
/// and the grayscale conversion the Mask Editor performs before saving). Alpha-semantic masks —
/// where a transparent pixel means "excluded" — are also supported.
///
/// The brush therefore selects *(a) auto-detection*: a fully opaque image is treated as
/// luminance, anything else keeps the historical alpha semantics.
///
/// Evidence for auto-detection over the alternatives:
/// 1. it is *total and decidable* for every mask this editor produces (the Mask Editor save path
///    asserts `transparent === 0`, i.e. strictly opaque), and it needs no new protocol field;
/// 2. it is *stable across repeated operations*: the luminance branch writes only RGB and leaves
///    alpha at 255, the alpha branch writes only alpha, so neither branch can flip the image into
///    the other category through its own output;
/// 3. it *cannot break alpha-semantic masks*: those are non-opaque by definition, so they keep
///    byte-identical alpha behaviour to the previous implementation.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum MaskChannel {
    /// Coverage lives in the grayscale RGB channels; alpha stays opaque.
    Luminance,
    /// Coverage lives in the alpha channel (historical behaviour).
    Alpha,
}

fn detect_mask_channel(pixels: &image::RgbaImage) -> MaskChannel {
    if pixels.pixels().all(|pixel| pixel.0[3] == 255) {
        MaskChannel::Luminance
    } else {
        MaskChannel::Alpha
    }
}

/// 单个像素的覆盖度：按 `detect_mask_channel` 判定的通道取值。
/// 规范遮罩取亮度（`mask_luma`），历史遮罩取 alpha。
fn coverage_of(pixel: &[u8; 4], channel: MaskChannel) -> u8 {
    match channel {
        MaskChannel::Luminance => mask_luma(pixel).round().clamp(0.0, 255.0) as u8,
        MaskChannel::Alpha => pixel[3],
    }
}

/// Grayscale luminance of a mask pixel, matching the renderer's compositing weights
/// (`0.2126 R + 0.7152 G + 0.0722 B`, see `applyRasterMaskPreview` in the Leafer bridge).
fn mask_luma(pixel: &[u8; 4]) -> f32 {
    f32::from(pixel[0]) * 0.2126 + f32::from(pixel[1]) * 0.7152 + f32::from(pixel[2]) * 0.0722
}

// ---------------------------------------------------------------------------
// Coverage 布尔 / 选区运算（CUT-01B）
//
// 单一公式来源：既有的 `mask-combine`（MASK-03）与新增的 `selection-combine`（CUT-01B）
// 都调用 `CoverageCombine::apply` —— 任何调用点都不得再写第二份布尔规则。
// 输出恒为**不透明灰度**（alpha=255、RGB 相等），与规范遮罩约定一致。
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum CoverageCombine {
    Replace,
    Intersect,
    Union,
    Subtract,
}

impl CoverageCombine {
    /// `mask-combine` 的 ABI operation 名（既有协议，不得改名）。
    fn from_mask_combine(name: &str) -> Option<Self> {
        match name {
            "replace" => Some(Self::Replace),
            "intersect" => Some(Self::Intersect),
            "union" => Some(Self::Union),
            "subtract" => Some(Self::Subtract),
            _ => None,
        }
    }

    /// `selection-combine` 的 operation 名；`add` 与 `union` 是同一个 `max` 语义
    /// （契约见 `src/core/selection/selection-coverage.ts`）。
    fn from_selection(name: &str) -> Option<Self> {
        match name {
            "replace" => Some(Self::Replace),
            "intersect" => Some(Self::Intersect),
            "add" => Some(Self::Union),
            "subtract" => Some(Self::Subtract),
            _ => None,
        }
    }

    fn apply(self, base: u8, other: u8) -> u8 {
        match self {
            Self::Replace => other,
            Self::Intersect => base.min(other),
            Self::Union => base.max(other),
            // subtract = base · (1 − other)，按 255 归一化并四舍五入；与 TS 契约同一条整数公式。
            Self::Subtract => ((u32::from(base) * u32::from(255 - other) + 127) / 255) as u8,
        }
    }
}

/// 单张遮罩的覆盖度序列（行主序）；覆盖度通道沿用 `detect_mask_channel` 的自动判定。
fn mask_coverage(image: &image::RgbaImage) -> Vec<u8> {
    let channel = detect_mask_channel(image);
    image
        .pixels()
        .map(|pixel| coverage_of(&pixel.0, channel))
        .collect()
}

fn combine_coverage_values(base: &[u8], other: &[u8], operation: CoverageCombine) -> Vec<u8> {
    base.iter()
        .zip(other.iter())
        .map(|(base, other)| operation.apply(*base, *other))
        .collect()
}

/// 把覆盖度序列编码为**不透明灰度** PNG。
fn encode_coverage_png(width: u32, height: u32, coverage: &[u8]) -> Result<Vec<u8>, FacadeError> {
    let mut image = image::RgbaImage::new(width, height);
    for (index, value) in coverage.iter().enumerate() {
        let x = index as u32 % width;
        let y = index as u32 / width;
        image.put_pixel(x, y, image::Rgba([*value, *value, *value, 255]));
    }
    let mut output = Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(image)
        .write_to(&mut output, image::ImageFormat::Png)
        .map_err(|error| FacadeError::new(FacadeErrorCode::ExportFailed, error.to_string()))?;
    Ok(output.into_inner())
}

fn decode_coverage(bytes: &[u8]) -> Result<(u32, u32, Vec<u8>), FacadeError> {
    let image = decode_bounded(bytes, None)?.to_rgba8();
    let coverage = mask_coverage(&image);
    Ok((image.width(), image.height(), coverage))
}

// ---------------------------------------------------------------------------
// Mask Blur / Sharpen（CUT-07-MASKFILTER-01）
//
// 核与边界口径（契约）：
// - 可分离盒式近似（两次一维盒式 = 近似高斯），半径取整数像素 `radius`；
// - 半径 clamp 到 [0, 64]（非有限→0，四舍五入）；amount clamp 到 [0, 3]（非有限→0）；
// - 边界像素使用**复制延拓**（窗口越界部分取最近边缘像素）——与 `image` crate 的
//   `blur` 边界口径一致，不会出现亮度衰减到 0 的黑边；
// - 输出恒为**规范遮罩**：不透明灰度 PNG（RGB=覆盖度，alpha=255）；
// - blur 半径 0 / sharpen amount 0 恒等。
// ---------------------------------------------------------------------------
const MASK_FILTER_MAX_RADIUS_PX: f64 = 64.0;
const MASK_FILTER_MAX_AMOUNT: f64 = 3.0;

fn mask_filter_radius(value: f64) -> u32 {
    if !value.is_finite() || value <= 0.0 {
        return 0;
    }
    value.round().clamp(0.0, MASK_FILTER_MAX_RADIUS_PX) as u32
}

fn mask_filter_amount(value: f64) -> f64 {
    if !value.is_finite() || value <= 0.0 {
        return 0.0;
    }
    value.clamp(0.0, MASK_FILTER_MAX_AMOUNT)
}

/// 一维盒式模糊：窗口 `[x-radius, x+radius]`，越界取最近边缘（复制延拓），
/// 结果按 f64 均值四舍五入。
fn box_blur_1d(values: &[u8], radius: u32) -> Vec<u8> {
    let length = values.len();
    if radius == 0 || length == 0 {
        return values.to_vec();
    }
    let window = (radius as usize) * 2 + 1;
    let radius = radius as isize;
    let clamp_index = |index: isize| index.clamp(0, length as isize - 1) as usize;
    let mut result = vec![0u8; length];
    // FIX-MASKFILTER-PERF：滑动窗口和 O(N)（原实现每个像素都重加整个窗口，O(N*radius)）。
    // 边界仍用复制延拓：窗口越界位置取最近边缘像素，与旧实现逐字节一致。
    let mut sum: u64 = (0..window)
        .map(|offset| u64::from(values[clamp_index(offset as isize - radius)]))
        .sum();
    for index in 0..length {
        result[index] = (sum as f64 / window as f64).round() as u8;
        if index + 1 < length {
            let outgoing = clamp_index(index as isize - radius);
            let incoming = clamp_index(index as isize + radius + 1);
            sum -= u64::from(values[outgoing]);
            sum += u64::from(values[incoming]);
        }
    }
    result
}

fn blur_coverage(width: u32, height: u32, coverage: &[u8], radius: u32) -> Vec<u8> {
    if radius == 0 || width == 0 || height == 0 {
        return coverage.to_vec();
    }
    let width_usize = width as usize;
    let height_usize = height as usize;
    // 水平 pass
    let mut horizontal = vec![0u8; coverage.len()];
    for y in 0..height_usize {
        let row = &coverage[y * width_usize..(y + 1) * width_usize];
        horizontal[y * width_usize..(y + 1) * width_usize].copy_from_slice(&box_blur_1d(row, radius));
    }
    // 垂直 pass
    let mut result = vec![0u8; coverage.len()];
    let mut column = vec![0u8; height_usize];
    for x in 0..width_usize {
        for y in 0..height_usize {
            column[y] = horizontal[y * width_usize + x];
        }
        let blurred = box_blur_1d(&column, radius);
        for y in 0..height_usize {
            result[y * width_usize + x] = blurred[y];
        }
    }
    result
}

fn sharpen_coverage(width: u32, height: u32, coverage: &[u8], radius: u32, amount: f64) -> Vec<u8> {
    if amount <= 0.0 || radius == 0 || width == 0 || height == 0 {
        return coverage.to_vec();
    }
    let blurred = blur_coverage(width, height, coverage, radius);
    coverage
        .iter()
        .zip(blurred.iter())
        .map(|(mask, blur)| {
            let value = f64::from(*mask) + amount * (f64::from(*mask) - f64::from(*blur));
            value.clamp(0.0, 255.0).round() as u8
        })
        .collect()
}

/// 契约冻结的上限（源像素）：见 `selection-refinement.ts#SELECTION_REFINEMENT_MAX_RADIUS_PX`。
const SELECTION_MAX_RADIUS_PX: f64 = 64.0;

/// 形态学半径：非有限 → 0；四舍五入；取绝对值（TS `expandSelectionCoverage` 语义）；clamp [0, 64]。
fn morphology_radius(value: f64) -> i32 {
    if !value.is_finite() {
        return 0;
    }
    value.abs().round().clamp(0.0, SELECTION_MAX_RADIUS_PX) as i32
}

/// 羽化半径：非有限或负值 → 0；四舍五入；clamp [0, 64]（与 TS `featherSelectionCoverage` 一致）。
fn feather_radius(value: f64) -> i32 {
    if !value.is_finite() || value <= 0.0 {
        return 0;
    }
    value.round().clamp(0.0, SELECTION_MAX_RADIUS_PX) as i32
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum SelectionMorphology {
    Expand,
    Contract,
}

/// 欧氏圆盘形态学（与 TS 契约相同）：`dx² + dy² ≤ r²`；边界外视为 coverage 0。
///
/// 精确等价于"逐像素遍历圆盘邻点"的定义，但复杂度从 `O(px · r²)` 降到 `O(px · r)`：
/// 圆盘按 `dy` 分解成 `2r+1` 条水平线段，每条半宽 `h(dy) = floor(sqrt(r² − dy²))`；
/// 水平方向用 van Herk–Gil–Werman 滑动窗口求极值（`O(1)` 摊销/像素），
/// 再把结果按 `dy` 平移合并（`max`/`min`）。
/// 相同半宽的 `dy` 只算一次水平窗口（`dy = ±k` 常成对共享），进一步减少常数。
fn morph_selection_coverage(
    width: u32,
    height: u32,
    coverage: &[u8],
    radius_px: f64,
    morphology: SelectionMorphology,
) -> Vec<u8> {
    let radius = morphology_radius(radius_px);
    if radius == 0 {
        return coverage.to_vec();
    }
    let w = width as usize;
    let h = height as usize;
    // 边界外一律视为 coverage 0（契约）：
    // - Expand 的 max(., 0) 不改变结果；
    // - Contract 的 min(., 0) 会让贴边像素腐蚀为 0（水平方向由窗口 padding=0 实现，
    //   垂直方向由下面的"圆盘越界行"规则实现）。
    let neutral = match morphology {
        SelectionMorphology::Expand => 0u8,
        SelectionMorphology::Contract => 255u8,
    };
    let mut output = vec![neutral; w * h];
    // 半宽 → dy 列表（同一半宽共用一份水平窗口结果）。半径上限 64，线性查找足够快。
    let mut groups: Vec<(i32, Vec<i32>)> = Vec::new();
    for dy in -radius..=radius {
        let half = disc_half_width(radius, dy);
        match groups.iter_mut().find(|(existing, _)| *existing == half) {
            Some((_, offsets)) => offsets.push(dy),
            None => groups.push((half, vec![dy])),
        }
    }
    let mut horizontal = vec![neutral; w * h];
    let mut padded = Vec::new();
    let mut prefix = Vec::new();
    let mut suffix = Vec::new();
    for (half, offsets) in groups {
        if half > 0 {
            let half = half as usize;
            padded.resize(w + half * 2, 0);
            prefix.resize(w + half * 2, neutral);
            suffix.resize(w + half * 2, neutral);
            for y in 0..h {
                horizontal_extreme_row(
                    &coverage[y * w..(y + 1) * w],
                    w,
                    half,
                    morphology,
                    &mut horizontal[y * w..(y + 1) * w],
                    &mut padded,
                    &mut prefix,
                    &mut suffix,
                );
            }
        }
        let source = if half > 0 { &horizontal } else { coverage };
        for dy in offsets {
            for y in 0..h {
                if morphology == SelectionMorphology::Contract && (y < radius as usize || y + radius as usize >= h) {
                    // 圆盘至少有一行落在栅格外 ⇒ min(., 0) = 0（契约：边界外 coverage 0）。
                    continue;
                }
                let source_y = y as i32 + dy;
                if source_y < 0 || source_y >= h as i32 {
                    continue;
                }
                let source_start = source_y as usize * w;
                let target_start = y * w;
                let target = &mut output[target_start..target_start + w];
                let values = &source[source_start..source_start + w];
                match morphology {
                    SelectionMorphology::Expand => {
                        for (target, value) in target.iter_mut().zip(values.iter()) {
                            if *value > *target {
                                *target = *value;
                            }
                        }
                    }
                    SelectionMorphology::Contract => {
                        for (target, value) in target.iter_mut().zip(values.iter()) {
                            if *value < *target {
                                *target = *value;
                            }
                        }
                    }
                }
            }
        }
    }
    if morphology == SelectionMorphology::Contract {
        // 竖直方向圆盘越界的行：min(., 0) = 0（契约：栅格边界外 coverage 0）。
        let radius = radius as usize;
        for y in 0..h {
            if y < radius || y + radius >= h {
                output[y * w..(y + 1) * w].fill(0);
            }
        }
    }
    output
}

/// 圆盘第 `dy` 行的精确半宽：`floor(sqrt(r² − dy²))`（整数校验，避免浮点边界）。
fn disc_half_width(radius: i32, dy: i32) -> i32 {
    let limit = radius * radius - dy * dy;
    if limit < 0 {
        return -1;
    }
    let mut half = (limit as f64).sqrt().floor() as i32;
    while (half + 1) * (half + 1) <= limit {
        half += 1;
    }
    while half * half > limit {
        half -= 1;
    }
    half
}

/// 单行的 1D 滑动窗口极值（van Herk–Gil–Werman），窗口 `2*half+1`，边界外取 `identity`。
/// `horizontal` 是输出行；`padded`/`prefix`/`suffix` 为复用的临时缓冲。
#[allow(clippy::too_many_arguments)]
fn horizontal_extreme_row(
    row: &[u8],
    width: usize,
    half: usize,
    morphology: SelectionMorphology,
    out: &mut [u8],
    padded: &mut [u8],
    prefix: &mut [u8],
    suffix: &mut [u8],
) {
    // 边界外覆盖度一律 0（与产品语义一致）；Contract 的 min 因此会在贴边处归零。
    let neutral = match morphology {
        SelectionMorphology::Expand => 0u8,
        SelectionMorphology::Contract => 255u8,
    };
    let length = width + half * 2;
    padded[..half].fill(0);
    padded[half..half + width].copy_from_slice(row);
    padded[half + width..length].fill(0);
    let window = half * 2 + 1;
    let combine = |left: u8, right: u8| match morphology {
        SelectionMorphology::Expand => left.max(right),
        SelectionMorphology::Contract => left.min(right),
    };
    let mut block = 0;
    while block < length {
        let end = (block + window).min(length);
        let mut acc = neutral;
        for index in (block..end).rev() {
            acc = combine(acc, padded[index]);
            suffix[index] = acc;
        }
        let mut acc = neutral;
        for index in block..end {
            acc = combine(acc, padded[index]);
            prefix[index] = acc;
        }
        block = end;
    }
    for x in 0..width {
        out[x] = combine(suffix[x], prefix[x + window - 1]);
    }
}

/// 边界复制延拓的归一化方框模糊（与 TS 契约相同的取整/边界规则）：
/// 窗口 = `2r+1`，边缘像素复制延拓（clamp-to-edge），内部用四舍五入均值。
/// 对均匀区域（全 0 / 全 255）是恒等。
///
/// 复杂度 `O(px)`：两趟可分离**运行和**滑动窗口（每像素 O(1) 更新），不再是每像素重复累加窗口。
fn feather_selection_coverage(
    width: u32,
    height: u32,
    coverage: &[u8],
    radius_px: f64,
) -> Vec<u8> {
    let radius = feather_radius(radius_px);
    if radius == 0 {
        return coverage.to_vec();
    }
    let width = width as usize;
    let height = height as usize;
    let radius = radius as usize;
    let window = (radius * 2 + 1) as u32;
    let round = |sum: u32| ((sum + window / 2) / window) as u8;
    // 水平方向
    let mut horizontal = vec![0u8; width * height];
    for y in 0..height {
        let row = &coverage[y * width..(y + 1) * width];
        let mut sum = 0u32;
        for offset in -(radius as isize)..=(radius as isize) {
            sum += u32::from(row[clamp_index(offset, width)]);
        }
        horizontal[y * width] = round(sum);
        for x in 1..width {
            let remove = clamp_index(x as isize - radius as isize - 1, width);
            let add = clamp_index(x as isize + radius as isize, width);
            sum = sum - u32::from(row[remove]) + u32::from(row[add]);
            horizontal[y * width + x] = round(sum);
        }
    }
    // 垂直方向（对水平结果做同样的运行和）
    let mut output = vec![0u8; width * height];
    for x in 0..width {
        let mut sum = 0u32;
        for offset in -(radius as isize)..=(radius as isize) {
            sum += u32::from(horizontal[clamp_index(offset, height) * width + x]);
        }
        output[x] = round(sum);
        for y in 1..height {
            let remove = clamp_index(y as isize - radius as isize - 1, height);
            let add = clamp_index(y as isize + radius as isize, height);
            sum = sum - u32::from(horizontal[remove * width + x]) + u32::from(horizontal[add * width + x]);
            output[y * width + x] = round(sum);
        }
    }
    output
}

/// 0..len 的 clamp 索引（负值/越界都夹到端点；用于 clamp-to-edge 延拓）。
fn clamp_index(value: isize, length: usize) -> usize {
    value.clamp(0, length as isize - 1) as usize
}

/// 有符号半径取整：非有限 → 0；`sign(x) * round(|x|)`，再 clamp 到 ±64。
fn rounded_signed_radius(value: f64) -> f64 {
    if !value.is_finite() {
        return 0.0;
    }
    let magnitude = value.abs().round().min(SELECTION_MAX_RADIUS_PX);
    value.signum() * magnitude
}

/// 复合入口：**先形态学后羽化**（契约冻结顺序）。
/// `expand_px` 正 = Expand、负 = Contract（四舍五入并 clamp ±64）；`feather_px` 负值按 0。
fn refine_selection_coverage(
    width: u32,
    height: u32,
    coverage: &[u8],
    expand_px: f64,
    feather_px: f64,
) -> Vec<u8> {
    // P2 冻结口径：先对**绝对值**四舍五入，再恢复符号（half away from zero）。
    // 与 TS `normalizeSelectionRefinement` 完全一致：-0.5→-1、-1.5→-2、1.5→2、-0.4→0。
    let expand = rounded_signed_radius(expand_px);
    let mut result = coverage.to_vec();
    if expand > 0.0 {
        result = morph_selection_coverage(width, height, &result, expand, SelectionMorphology::Expand);
    } else if expand < 0.0 {
        result = morph_selection_coverage(width, height, &result, -expand, SelectionMorphology::Contract);
    }
    feather_selection_coverage(width, height, &result, feather_px)
}

fn parse_color(value: &str) -> Result<[u8; 3], FacadeError> {
    let trimmed = value.trim();
    let hex = trimmed.strip_prefix('#').unwrap_or(trimmed);
    if hex.len() != 6 && hex.len() != 8 {
        return Err(FacadeError::new(
            FacadeErrorCode::InvalidDocument,
            format!("Color must be #RRGGBB or #RRGGBBAA, got {value}."),
        ));
    }
    let parse = |range: std::ops::Range<usize>| {
        u8::from_str_radix(&hex[range], 16).map_err(|_| {
            FacadeError::new(
                FacadeErrorCode::InvalidDocument,
                format!("Color must be hexadecimal, got {value}."),
            )
        })
    };
    Ok([parse(0..2)?, parse(2..4)?, parse(4..6)?])
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Encodes a small RGBA fixture so a test can pin the exact channel semantics of the input.
    fn rgba_fixture(width: u32, height: u32, pixels: &[[u8; 4]]) -> Vec<u8> {
        let image = image::RgbaImage::from_raw(width, height, pixels.concat()).expect("fixture size");
        let mut bytes = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(image)
            .write_to(&mut bytes, image::ImageFormat::Png)
            .expect("fixture encode");
        bytes.into_inner()
    }

    /// Canonical mask fixture: **fully opaque** grayscale, so coverage lives in the RGB channels.
    fn opaque_gray_fixture(width: u32, height: u32, value: u8) -> Vec<u8> {
        let pixels = vec![[value, value, value, 255]; (width * height) as usize];
        rgba_fixture(width, height, &pixels)
    }

    /// Alpha-semantic fixture: not fully opaque, so coverage lives in the alpha channel.
    fn translucent_white_fixture(width: u32, height: u32) -> Vec<u8> {
        let pixels = vec![[255, 255, 255, 254]; (width * height) as usize];
        rgba_fixture(width, height, &pixels)
    }

    fn rgba_pixels(bytes: &[u8]) -> image::RgbaImage {
        image::load_from_memory(bytes)
            .expect("processor output is a PNG")
            .to_rgba8()
    }

    /// A brush stroke centred on pixel `(x, y)` with the given coverage shape.
    fn stroke_json(mode: &str, x: f64, y: f64, radius: f64, opacity: f64, hardness: f64) -> Value {
        json!({
            "kind": "brush",
            "mode": mode,
            "strokes": [{ "x": x, "y": y, "radius": radius, "opacity": opacity, "hardness": hardness }]
        })
    }

    #[test]
    fn creates_and_renders_a_document() {
        let mut facade = Facade::new();
        facade.init().unwrap();
        facade
            .create_document(CreateDocumentRequest {
                name: Some("smoke".into()),
                width: 8,
                height: 6,
                background: Some([255, 255, 255, 255]),
            })
            .unwrap();
        let output = facade
            .render(RenderRequest {
                x: 0,
                y: 0,
                width: 8,
                height: 6,
            })
            .unwrap();
        assert_eq!(output.rgba8.len(), 8 * 6 * 4);
        assert_eq!(&output.rgba8[..4], &[255, 255, 255, 255]);
    }

    #[test]
    fn json_protocol_is_versioned_and_structured() {
        let mut facade = Facade::new();
        let response = facade.handle_json(r#"{"op":"init"}"#).unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&response).unwrap()["apiVersion"],
            API_VERSION
        );
        let response = facade.handle_json(&serde_json::to_string(&json!({
            "op": "createDocument",
            "document": { "name": "json", "width": 4, "height": 4, "background": [0, 0, 0, 255] }
        })).unwrap()).unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&response).unwrap()["kind"],
            "documentCreated"
        );
    }

    #[test]
    fn places_importable_image_bytes_into_active_document() {
        let mut source = Facade::new();
        source.init().unwrap();
        source
            .create_document(CreateDocumentRequest {
                name: Some("source".into()),
                width: 2,
                height: 2,
                background: Some([255, 0, 0, 255]),
            })
            .unwrap();
        let bytes = source.export_document("source.png").unwrap();

        let mut destination = Facade::new();
        destination.init().unwrap();
        destination
            .create_document(CreateDocumentRequest {
                name: Some("destination".into()),
                width: 8,
                height: 8,
                background: Some([255, 255, 255, 255]),
            })
            .unwrap();
        let response = destination
            .place_image("embedded.png", &bytes, json!({ "center": [4, 4] }))
            .unwrap();
        assert_eq!(response.kind, "commandResult");
        assert!(response.result.unwrap()["layer"].is_number());
    }

    #[test]
    fn exports_and_imports_a_png_document() {
        let mut source = Facade::new();
        source.init().unwrap();
        source
            .create_document(CreateDocumentRequest {
                name: Some("png".into()),
                width: 8,
                height: 6,
                background: Some([255, 0, 0, 255]),
            })
            .unwrap();
        let png = source.export_document("image.png").unwrap();
        assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));

        let mut imported = Facade::new();
        imported.init().unwrap();
        imported.import_document("image.png", &png).unwrap();
        let rendered = imported
            .render(RenderRequest {
                x: 0,
                y: 0,
                width: 8,
                height: 6,
            })
            .unwrap();
        assert_eq!(&rendered.rgba8[..4], &[255, 0, 0, 255]);
    }

    #[test]
    fn rasterizes_an_encoded_image_through_the_processor_abi() {
        let mut source = Facade::new();
        source.init().unwrap();
        source
            .create_document(CreateDocumentRequest {
                name: Some("processor".into()),
                width: 4,
                height: 3,
                background: Some([0, 255, 0, 255]),
            })
            .unwrap();
        let png = source.export_document("source.png").unwrap();

        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor
            .process_image("source.png", &png, json!({ "kind": "rasterize" }))
            .unwrap();
        assert!(result.starts_with(b"\x89PNG\r\n\x1a\n"));
    }

    fn gray_mask_fixture(width: u32, height: u32, values: &[u8]) -> Vec<u8> {
        let pixels: Vec<[u8; 4]> = values.iter().map(|value| [*value, *value, *value, 255]).collect();
        rgba_fixture(width, height, &pixels)
    }

    fn decoded_gray_values(bytes: &[u8]) -> (u32, u32, Vec<u8>) {
        let image = rgba_pixels(bytes);
        (image.width(), image.height(), image.pixels().map(|pixel| pixel.0[0]).collect())
    }

    #[test]
    fn mask_blur_keeps_a_constant_mask_unchanged() {
        let mut facade = Facade::new();
        facade.init().unwrap();
        let source = opaque_gray_fixture(8, 8, 173);
        let result = facade.blur_mask(&source, 3.2).unwrap();
        let (width, height, values) = decoded_gray_values(&result);
        assert_eq!((width, height), (8, 8));
        assert!(values.iter().all(|value| *value == 173));
        // 输出是规范遮罩：不透明灰度。
        let image = rgba_pixels(&result);
        assert!(image.pixels().all(|pixel| pixel.0[3] == 255 && pixel.0[0] == pixel.0[1] && pixel.0[1] == pixel.0[2]));
    }

    #[test]
    fn mask_blur_spreads_a_single_pixel_with_the_box_kernel() {
        let mut values = vec![0u8; 25];
        values[2 * 5 + 2] = 255;
        let source = gray_mask_fixture(5, 5, &values);
        let mut facade = Facade::new();
        facade.init().unwrap();
        let result = facade.blur_mask(&source, 1.0).unwrap();
        let (_, _, blurred) = decoded_gray_values(&result);
        assert_eq!(blurred[2 * 5 + 2], 28);
        assert_eq!(blurred[1 * 5 + 2], 28);
        assert_eq!(blurred[2 * 5 + 1], 28);
        assert_eq!(blurred[0], 0);
        assert_eq!(blurred[4 * 5 + 4], 0);
    }

    #[test]
    fn mask_blur_clamps_edges_with_replication() {
        let source = gray_mask_fixture(3, 1, &[0, 0, 255]);
        let mut facade = Facade::new();
        facade.init().unwrap();
        let result = facade.blur_mask(&source, 1.0).unwrap();
        let (_, _, blurred) = decoded_gray_values(&result);
        assert_eq!(blurred, vec![0, 85, 170]);
    }

    #[test]
    fn mask_blur_zero_radius_is_identity_and_radius_is_clamped() {
        let values = [0u8, 255, 0, 64, 192];
        let source = gray_mask_fixture(5, 1, &values);
        let mut facade = Facade::new();
        facade.init().unwrap();
        assert_eq!(decoded_gray_values(&facade.blur_mask(&source, 0.0).unwrap()).2, values.to_vec());
        // 非有限半径 ⇒ 0（恒等）。
        assert_eq!(decoded_gray_values(&facade.blur_mask(&source, f64::NAN).unwrap()).2, values.to_vec());
        // 半径 clamp 到 64：更大半径与 64 结果一致。
        let clamped = decoded_gray_values(&facade.blur_mask(&source, 64.0).unwrap()).2;
        let oversized = decoded_gray_values(&facade.blur_mask(&source, 500.0).unwrap()).2;
        assert_eq!(clamped, oversized);
    }

    #[test]
    fn mask_blur_goldens_an_8x8_step() {
        let mut values = vec![0u8; 64];
        for y in 0..8 {
            for x in 4..8 {
                values[y * 8 + x] = 255;
            }
        }
        let source = gray_mask_fixture(8, 8, &values);
        let mut facade = Facade::new();
        facade.init().unwrap();
        let result = facade.blur_mask(&source, 1.0).unwrap();
        let (width, height, blurred) = decoded_gray_values(&result);
        assert_eq!((width, height), (8, 8));
        for y in 0..8 {
            assert_eq!(&blurred[y * 8..(y + 1) * 8], &[0, 0, 0, 85, 170, 255, 255, 255]);
        }
    }

    /// FIX-MASKFILTER-PERF：滑动窗口实现必须与旧的全窗口累加**逐字节等价**（含边界复制延拓）。
    #[test]
    fn box_blur_sliding_window_matches_naive_reference() {
        fn naive(values: &[u8], radius: usize) -> Vec<u8> {
            let length = values.len();
            if radius == 0 || length == 0 {
                return values.to_vec();
            }
            let window = radius * 2 + 1;
            let mut result = vec![0u8; length];
            for index in 0..length {
                let mut sum = 0u64;
                for offset in 0..window {
                    let position = index as isize + offset as isize - radius as isize;
                    let clamped = position.clamp(0, length as isize - 1) as usize;
                    sum += u64::from(values[clamped]);
                }
                result[index] = (sum as f64 / window as f64).round() as u8;
            }
            result
        }
        let mut seed = 0x1234_5678u32;
        let mut values = Vec::with_capacity(64);
        for _ in 0..64 {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            values.push((seed >> 16) as u8);
        }
        for radius in [1usize, 3, 8, 21] {
            assert_eq!(box_blur_1d(&values, radius as u32), naive(&values, radius), "radius {radius}");
        }
    }

    /// FIX-MASKFILTER-PERF：大图 + 最大半径的性能验证（默认 ignored；用 release 跑）：
    /// `cargo test --release --locked -- --ignored blur_large_radius`。
    #[test]
    #[ignore = "performance: run with --release and --ignored"]
    fn blur_large_radius_linear_benchmark() {
        let width = 1024u32;
        let height = 1024u32;
        let coverage = vec![128u8; (width * height) as usize];
        let started = std::time::Instant::now();
        let blurred = blur_coverage(width, height, &coverage, 64);
        let elapsed = started.elapsed();
        assert_eq!(blurred.len(), coverage.len());
        assert!(blurred.iter().all(|value| *value == 128));
        // 4MP/半径 64 在 release 下应远低于 2s；旧的 O(N*radius) 实现约 10 亿次窗口累加。
        assert!(elapsed.as_secs_f64() < 2.0, "blur took {:?}", elapsed);
    }

    #[test]
    fn mask_sharpen_keeps_a_constant_mask_unchanged() {
        let source = opaque_gray_fixture(6, 6, 91);
        let mut facade = Facade::new();
        facade.init().unwrap();
        let result = facade.sharpen_mask(&source, 2.0, 2.0).unwrap();
        let (_, _, values) = decoded_gray_values(&result);
        assert!(values.iter().all(|value| *value == 91));
    }

    #[test]
    fn mask_sharpen_amount_zero_is_identity() {
        let values: Vec<u8> = (0..16).map(|index| (index * 17) as u8).collect();
        let source = gray_mask_fixture(4, 4, &values);
        let mut facade = Facade::new();
        facade.init().unwrap();
        assert_eq!(decoded_gray_values(&facade.sharpen_mask(&source, 0.0, 3.0).unwrap()).2, values);
        assert_eq!(decoded_gray_values(&facade.sharpen_mask(&source, f64::NAN, 3.0).unwrap()).2, values);
    }

    #[test]
    fn mask_sharpen_goldens_an_edge_and_enhances_both_sides() {
        let mut values = vec![64u8; 64];
        for y in 0..8 {
            for x in 4..8 {
                values[y * 8 + x] = 192;
            }
        }
        let source = gray_mask_fixture(8, 8, &values);
        let mut facade = Facade::new();
        facade.init().unwrap();
        let result = facade.sharpen_mask(&source, 1.0, 1.0).unwrap();
        let (_, _, sharpened) = decoded_gray_values(&result);
        for y in 0..8 {
            assert_eq!(&sharpened[y * 8..(y + 1) * 8], &[64, 64, 64, 21, 235, 192, 192, 192]);
        }
        // clamp：amount 超过 3 等同于 3。
        let clamped = decoded_gray_values(&facade.sharpen_mask(&source, 3.0, 1.0).unwrap()).2;
        let oversized = decoded_gray_values(&facade.sharpen_mask(&source, 99.0, 1.0).unwrap()).2;
        assert_eq!(clamped, oversized);
    }

    #[test]
    fn refines_a_png_mask_without_requiring_a_document_import_roundtrip() {
        let mut mask = image::RgbaImage::new(3, 1);
        mask.put_pixel(0, 0, image::Rgba([255, 255, 255, 0]));
        mask.put_pixel(1, 0, image::Rgba([255, 255, 255, 128]));
        mask.put_pixel(2, 0, image::Rgba([255, 255, 255, 255]));
        let mut encoded = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(mask)
            .write_to(&mut encoded, image::ImageFormat::Png)
            .unwrap();

        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor.process_image("mask.png", &encoded.into_inner(), json!({
            "kind": "mask-refine",
            "refinement": { "smooth": 0, "feather": 2, "contrast": 0, "shiftEdge": 0 }
        })).unwrap();

        let decoded = image::load_from_memory(&result).unwrap().to_rgba8();
        assert_eq!(decoded.dimensions(), (3, 1));
        assert!(result.starts_with(b"\x89PNG\r\n\x1a\n"));
    }

    #[test]
    fn refines_luminance_coverage_and_keeps_a_canonical_mask_opaque() {
        // 规范遮罩：覆盖度在亮度通道、alpha 全 255。
        let mut mask = image::RgbaImage::new(4, 1);
        for (index, value) in [0u8, 64, 128, 255].into_iter().enumerate() {
            mask.put_pixel(index as u32, 0, image::Rgba([value, value, value, 255]));
        }
        let mut encoded = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(mask)
            .write_to(&mut encoded, image::ImageFormat::Png)
            .unwrap();
        let input = encoded.into_inner();
        assert_eq!(
            detect_mask_channel(&image::load_from_memory(&input).unwrap().to_rgba8()),
            MaskChannel::Luminance
        );

        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor
            .process_image(
                "mask.png",
                &input,
                json!({
                    "kind": "mask-refine",
                    "refinement": { "smooth": 0, "feather": 0, "contrast": -50, "shiftEdge": 0 }
                }),
            )
            .unwrap();

        let decoded = image::load_from_memory(&result).unwrap().to_rgba8();
        // 细化前后判定一致：依然是 Luminance，且输出仍全不透明。
        assert_eq!(detect_mask_channel(&decoded), MaskChannel::Luminance);
        // contrast=-50 ⇒ factor 0.5 ⇒ (v-128)*0.5+128，四舍五入。
        let expected = [[64u8; 3], [96; 3], [128; 3], [192; 3]];
        for (index, want) in expected.into_iter().enumerate() {
            let pixel = decoded.get_pixel(index as u32, 0).0;
            assert_eq!(pixel[0], want[0], "pixel {index} red");
            assert_eq!(pixel[1], want[1], "pixel {index} green");
            assert_eq!(pixel[2], want[2], "pixel {index} blue");
            assert_eq!(pixel[3], 255, "pixel {index} must stay opaque");
        }
    }

    #[test]
    fn refines_a_legacy_alpha_mask_without_flipping_its_channel() {
        let mut mask = image::RgbaImage::new(3, 1);
        for (index, alpha) in [0u8, 128, 255].into_iter().enumerate() {
            mask.put_pixel(index as u32, 0, image::Rgba([255, 255, 255, alpha]));
        }
        let mut encoded = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(mask)
            .write_to(&mut encoded, image::ImageFormat::Png)
            .unwrap();
        let input = encoded.into_inner();
        assert_eq!(
            detect_mask_channel(&image::load_from_memory(&input).unwrap().to_rgba8()),
            MaskChannel::Alpha
        );

        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor
            .process_image(
                "mask.png",
                &input,
                json!({
                    "kind": "mask-refine",
                    "refinement": { "smooth": 0, "feather": 0, "contrast": -50, "shiftEdge": 0 }
                }),
            )
            .unwrap();

        let decoded = image::load_from_memory(&result).unwrap().to_rgba8();
        assert_eq!(detect_mask_channel(&decoded), MaskChannel::Alpha);
        for (index, want) in [64u8, 128, 192].into_iter().enumerate() {
            let pixel = decoded.get_pixel(index as u32, 0).0;
            assert_eq!(pixel, [255, 255, 255, want], "pixel {index}");
        }
    }

    #[test]
    fn blurs_luminance_coverage_without_touching_alpha() {
        let mut mask = image::RgbaImage::new(9, 1);
        for x in 0..9u32 {
            let value = if x == 4 { 255 } else { 0 };
            mask.put_pixel(x, 0, image::Rgba([value, value, value, 255]));
        }
        let mut encoded = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(mask)
            .write_to(&mut encoded, image::ImageFormat::Png)
            .unwrap();

        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor
            .process_image(
                "mask.png",
                &encoded.into_inner(),
                json!({
                    "kind": "mask-refine",
                    "refinement": { "smooth": 0, "feather": 5, "contrast": 0, "shiftEdge": 0 }
                }),
            )
            .unwrap();

        let decoded = image::load_from_memory(&result).unwrap().to_rgba8();
        assert_eq!(detect_mask_channel(&decoded), MaskChannel::Luminance);
        // 中心仍是峰值，两侧原本为 0 的像素被羽化抬起 ⇒ 覆盖度真的被模糊了。
        let centre = decoded.get_pixel(4, 0).0[0];
        let left = decoded.get_pixel(3, 0).0[0];
        let right = decoded.get_pixel(5, 0).0[0];
        assert!(left > 0 && right > 0, "neighbours must gain coverage: {left}/{right}");
        assert!(centre > left && centre > right, "centre {centre} must stay the peak");
        assert!(decoded.pixels().all(|pixel| pixel.0[3] == 255));
    }

    #[test]
    fn keeps_a_mask_unchanged_when_no_refinement_is_requested() {
        let mut mask = image::RgbaImage::new(2, 1);
        mask.put_pixel(0, 0, image::Rgba([32, 32, 32, 255]));
        mask.put_pixel(1, 0, image::Rgba([200, 200, 200, 255]));
        let mut encoded = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(mask.clone())
            .write_to(&mut encoded, image::ImageFormat::Png)
            .unwrap();

        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor
            .process_image(
                "mask.png",
                &encoded.into_inner(),
                json!({
                    "kind": "mask-refine",
                    "refinement": { "smooth": 0, "feather": 0, "contrast": 0, "shiftEdge": 0 }
                }),
            )
            .unwrap();

        assert_eq!(image::load_from_memory(&result).unwrap().to_rgba8(), mask);
    }

    /// MASK-03：四种集合运算在**覆盖度**上定义，输出恒为不透明灰度。
    fn combine_two_masks(
        processor: &mut Facade,
        base: &image::RgbaImage,
        other: &image::RgbaImage,
        operation: &str,
    ) -> image::RgbaImage {
        let mut base_png = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(base.clone())
            .write_to(&mut base_png, image::ImageFormat::Png)
            .unwrap();
        let mut other_png = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(other.clone())
            .write_to(&mut other_png, image::ImageFormat::Png)
            .unwrap();
        let result = processor
            .process_mask(
                "mask.png",
                &base_png.into_inner(),
                &other_png.into_inner(),
                json!({ "kind": "mask-combine", "operation": operation }),
            )
            .unwrap();
        image::load_from_memory(&result).unwrap().to_rgba8()
    }

    fn luma_mask(values: &[u8]) -> image::RgbaImage {
        let mut mask = image::RgbaImage::new(values.len() as u32, 1);
        for (index, value) in values.iter().enumerate() {
            mask.put_pixel(index as u32, 0, image::Rgba([*value, *value, *value, 255]));
        }
        mask
    }

    #[test]
    fn combines_masks_with_the_four_set_operations_on_coverage() {
        let base = luma_mask(&[0, 64, 200, 255]);
        let other = luma_mask(&[255, 0, 100, 255]);
        let mut processor = Facade::new();
        processor.init().unwrap();

        // replace：取 other 的覆盖度
        let replaced = combine_two_masks(&mut processor, &base, &other, "replace");
        assert_eq!(
            [0, 1, 2, 3].map(|x| replaced.get_pixel(x, 0).0[0]),
            [255, 0, 100, 255]
        );
        // intersect：逐像素取小
        let intersected = combine_two_masks(&mut processor, &base, &other, "intersect");
        assert_eq!(
            [0, 1, 2, 3].map(|x| intersected.get_pixel(x, 0).0[0]),
            [0, 0, 100, 255]
        );
        // union：逐像素取大
        let united = combine_two_masks(&mut processor, &base, &other, "union");
        assert_eq!(
            [0, 1, 2, 3].map(|x| united.get_pixel(x, 0).0[0]),
            [255, 64, 200, 255]
        );
        // subtract = base · (1 − other)，含四舍五入：64·(1−0)=64；200·(1−100/255)=121.6→122
        let subtracted = combine_two_masks(&mut processor, &base, &other, "subtract");
        assert_eq!(
            [0, 1, 2, 3].map(|x| subtracted.get_pixel(x, 0).0[0]),
            [0, 64, 122, 0]
        );
        // 四种运算的输出都必须是不透明灰度（规范遮罩）。
        for result in [&replaced, &intersected, &united, &subtracted] {
            assert_eq!(detect_mask_channel(result), MaskChannel::Luminance);
            assert!(result.pixels().all(|pixel| {
                pixel.0[3] == 255 && pixel.0[0] == pixel.0[1] && pixel.0[1] == pixel.0[2]
            }));
        }
    }

    #[test]
    fn combines_legacy_alpha_masks_through_their_alpha_coverage() {
        let mut base = image::RgbaImage::new(2, 1);
        base.put_pixel(0, 0, image::Rgba([9, 9, 9, 200]));
        base.put_pixel(1, 0, image::Rgba([9, 9, 9, 0]));
        let mut other = image::RgbaImage::new(2, 1);
        other.put_pixel(0, 0, image::Rgba([7, 7, 7, 100]));
        other.put_pixel(1, 0, image::Rgba([7, 7, 7, 255]));

        let mut processor = Facade::new();
        processor.init().unwrap();
        let united = combine_two_masks(&mut processor, &base, &other, "union");
        // 覆盖度来自 alpha（全不透明判定不成立）⇒ 取大；输出被规范化为不透明灰度。
        assert_eq!(united.get_pixel(0, 0).0, [200, 200, 200, 255]);
        assert_eq!(united.get_pixel(1, 0).0, [255, 255, 255, 255]);
        assert_eq!(detect_mask_channel(&united), MaskChannel::Luminance);
    }

    #[test]
    fn rejects_mask_combine_inputs_that_cannot_be_combined() {
        let mut processor = Facade::new();
        processor.init().unwrap();
        let mut base_png = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(luma_mask(&[10, 20]))
            .write_to(&mut base_png, image::ImageFormat::Png)
            .unwrap();
        let base_png = base_png.into_inner();
        let mut wider_png = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(luma_mask(&[10, 20, 30]))
            .write_to(&mut wider_png, image::ImageFormat::Png)
            .unwrap();
        let wider_png = wider_png.into_inner();

        // 尺寸不一致 ⇒ InvalidDocument（不静默）
        let error = processor
            .process_mask(
                "mask.png",
                &base_png,
                &wider_png,
                json!({ "kind": "mask-combine", "operation": "union" }),
            )
            .unwrap_err();
        assert_eq!(error.code, FacadeErrorCode::InvalidDocument);
        assert!(error.message.contains("same dimensions"));

        // 未知运算 ⇒ UnsupportedOperation
        let error = processor
            .process_mask(
                "mask.png",
                &base_png,
                &base_png,
                json!({ "kind": "mask-combine", "operation": "xor" }),
            )
            .unwrap_err();
        assert_eq!(error.code, FacadeErrorCode::UnsupportedOperation);
        assert!(error.message.contains("xor"));

        // 缺少第二个载荷 ⇒ InvalidDocument
        let error = processor
            .process_image(
                "mask.png",
                &base_png,
                json!({ "kind": "mask-combine", "operation": "union" }),
            )
            .unwrap_err();
        assert_eq!(error.code, FacadeErrorCode::InvalidDocument);
        assert!(error.message.contains("second mask"));
    }

    #[test]
    fn combines_fully_transparent_masks_deterministically() {
        // 全透明（alpha 全 0）⇒ 覆盖度 0；并集仍是全透明输入的另一侧，结果确定且不报错。
        let transparent = image::RgbaImage::new(2, 1);
        let opaque = luma_mask(&[255, 0]);
        let mut processor = Facade::new();
        processor.init().unwrap();
        let union = combine_two_masks(&mut processor, &transparent, &opaque, "union");
        assert_eq!(union.get_pixel(0, 0).0, [255, 255, 255, 255]);
        assert_eq!(union.get_pixel(1, 0).0, [0, 0, 0, 255]);
        let intersect = combine_two_masks(&mut processor, &transparent, &opaque, "intersect");
        assert_eq!(intersect.get_pixel(0, 0).0, [0, 0, 0, 255]);
        assert_eq!(intersect.get_pixel(1, 0).0, [0, 0, 0, 255]);
    }

    // -----------------------------------------------------------------
    // CUT-01B：选区运算（selection-combine / morphology / feather / refine）
    // 黄金值直接复用 CUT-01A 的 TS 契约测试（src/core/selection/**）。
    // -----------------------------------------------------------------

    fn selection_png(width: u32, height: u32, values: &[u8]) -> Vec<u8> {
        let mut image = image::RgbaImage::new(width, height);
        for (index, value) in values.iter().enumerate() {
            image.put_pixel(
                index as u32 % width,
                index as u32 / width,
                image::Rgba([*value, *value, *value, 255]),
            );
        }
        let mut encoded = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(image)
            .write_to(&mut encoded, image::ImageFormat::Png)
            .unwrap();
        encoded.into_inner()
    }

    fn selection_values(bytes: &[u8]) -> (u32, u32, Vec<u8>) {
        let image = image::load_from_memory(bytes).unwrap().to_rgba8();
        let values = image.pixels().map(|pixel| pixel.0[0]).collect();
        (image.width(), image.height(), values)
    }

    fn assert_opaque_grayscale(bytes: &[u8]) {
        let image = image::load_from_memory(bytes).unwrap().to_rgba8();
        for pixel in image.pixels() {
            assert_eq!(pixel.0[3], 255, "selection output must be opaque");
            assert_eq!(pixel.0[0], pixel.0[1], "selection output must be grayscale");
            assert_eq!(pixel.0[1], pixel.0[2], "selection output must be grayscale");
        }
    }

    fn combine_selections(
        processor: &mut Facade,
        base: &[u8],
        other: &[u8],
        operation: &str,
    ) -> Vec<u8> {
        processor
            .process_mask(
                "selection.png",
                base,
                other,
                json!({ "kind": "selection-combine", "operation": operation }),
            )
            .unwrap()
    }

    fn selection_morphology(
        processor: &mut Facade,
        input: &[u8],
        mode: &str,
        radius_px: f64,
    ) -> Vec<u8> {
        processor
            .process_image(
                "selection.png",
                input,
                json!({ "kind": "selection-morphology", "mode": mode, "radiusPx": radius_px }),
            )
            .unwrap()
    }

    fn selection_feather(processor: &mut Facade, input: &[u8], radius_px: f64) -> Vec<u8> {
        processor
            .process_image(
                "selection.png",
                input,
                json!({ "kind": "selection-feather", "radiusPx": radius_px }),
            )
            .unwrap()
    }

    fn selection_refine(
        processor: &mut Facade,
        input: &[u8],
        expand_px: f64,
        feather_px: f64,
    ) -> Vec<u8> {
        processor
            .process_image(
                "selection.png",
                input,
                json!({ "kind": "selection-refine", "expandPx": expand_px, "featherPx": feather_px }),
            )
            .unwrap()
    }

    #[test]
    fn selection_combine_matches_the_frozen_ts_golden_table() {
        // base = [0, 64, 200, 255]、other = [255, 0, 100, 255]（CUT-01A 契约 golden）。
        let base = selection_png(4, 1, &[0, 64, 200, 255]);
        let other = selection_png(4, 1, &[255, 0, 100, 255]);
        let mut processor = Facade::new();
        processor.init().unwrap();

        let replaced = combine_selections(&mut processor, &base, &other, "replace");
        assert_eq!(selection_values(&replaced).2, vec![255, 0, 100, 255]);
        let added = combine_selections(&mut processor, &base, &other, "add");
        assert_eq!(selection_values(&added).2, vec![255, 64, 200, 255]);
        let intersected = combine_selections(&mut processor, &base, &other, "intersect");
        assert_eq!(selection_values(&intersected).2, vec![0, 0, 100, 255]);
        let subtracted = combine_selections(&mut processor, &base, &other, "subtract");
        assert_eq!(selection_values(&subtracted).2, vec![0, 64, 122, 0]);
        for result in [&replaced, &added, &intersected, &subtracted] {
            assert_opaque_grayscale(result);
        }
    }

    #[test]
    fn selection_combine_shares_the_mask_combine_formula_bit_for_bit() {
        // 同一输入下 selection-combine 必须与 mask-combine 逐位相同（单一公式来源）。
        let base = luma_mask(&[0, 64, 200, 255]);
        let other = luma_mask(&[255, 0, 100, 255]);
        let mut processor = Facade::new();
        processor.init().unwrap();
        let pairs = [("replace", "replace"), ("intersect", "intersect"), ("add", "union"), ("subtract", "subtract")];
        for (selection_operation, mask_operation) in pairs {
            let selection = combine_selections(
                &mut processor,
                &selection_png(4, 1, &[0, 64, 200, 255]),
                &selection_png(4, 1, &[255, 0, 100, 255]),
                selection_operation,
            );
            let mask = combine_two_masks(&mut processor, &base, &other, mask_operation);
            assert_eq!(
                selection_values(&selection).2,
                mask.pixels().map(|pixel| pixel.0[0]).collect::<Vec<u8>>(),
                "selection-combine {selection_operation} must reuse mask-combine {mask_operation}"
            );
        }
    }

    #[test]
    fn selection_combine_keeps_soft_edges_idempotent() {
        let base = selection_png(1, 1, &[128]);
        let mut processor = Facade::new();
        processor.init().unwrap();
        let added = combine_selections(&mut processor, &base, &base, "add");
        assert_eq!(selection_values(&added).2, vec![128]);
        // 对照：naive 相加会是 255（契约禁止）。
        assert_ne!(selection_values(&added).2, vec![255]);
    }

    #[test]
    fn selection_morphology_expands_with_a_euclidean_disc() {
        let mut processor = Facade::new();
        processor.init().unwrap();
        let mut center = vec![0u8; 25];
        center[12] = 255;
        let center_png = selection_png(5, 5, &center);

        let (width, height, expanded) = selection_values(&selection_morphology(&mut processor, &center_png, "expand", 1.0));
        assert_eq!((width, height), (5, 5));
        assert_eq!(
            expanded,
            vec![
                0, 0, 0, 0, 0,
                0, 0, 255, 0, 0,
                0, 255, 255, 255, 0,
                0, 0, 255, 0, 0,
                0, 0, 0, 0, 0,
            ]
        );
        let (_, _, diamond) = selection_values(&selection_morphology(&mut processor, &center_png, "expand", 2.0));
        assert_eq!(
            diamond,
            vec![
                0, 0, 255, 0, 0,
                0, 255, 255, 255, 0,
                255, 255, 255, 255, 255,
                0, 255, 255, 255, 0,
                0, 0, 255, 0, 0,
            ]
        );
    }

    #[test]
    fn selection_morphology_contracts_from_raster_edges() {
        let mut processor = Facade::new();
        processor.init().unwrap();
        let solid = selection_png(5, 5, &[255u8; 25]);
        let (_, _, contracted) = selection_values(&selection_morphology(&mut processor, &solid, "contract", 1.0));
        assert_eq!(
            contracted,
            vec![
                0, 0, 0, 0, 0,
                0, 255, 255, 255, 0,
                0, 255, 255, 255, 0,
                0, 255, 255, 255, 0,
                0, 0, 0, 0, 0,
            ]
        );
    }

    #[test]
    fn selection_morphology_rounds_and_clamps_radius() {
        let mut processor = Facade::new();
        processor.init().unwrap();
        let mut center = vec![0u8; 49];
        center[24] = 255;
        let center_png = selection_png(7, 7, &center);
        // 1.6 → 2（四舍五入）；与 2 逐位相同。
        let rounded = selection_morphology(&mut processor, &center_png, "expand", 1.6);
        let expected = selection_morphology(&mut processor, &center_png, "expand", 2.0);
        assert_eq!(selection_values(&rounded).2, selection_values(&expected).2);
        // 超大半径 clamp 到 64：3x3 单点膨胀后全选。
        let mut tiny_center = vec![0u8; 9];
        tiny_center[4] = 255;
        let (_, _, clamped) = selection_values(&selection_morphology(
            &mut processor,
            &selection_png(3, 3, &tiny_center),
            "expand",
            10_000.0,
        ));
        assert_eq!(clamped, vec![255u8; 9]);
    }

    #[test]
    fn selection_feather_matches_the_ts_golden_and_keeps_uniform_regions() {
        let mut processor = Facade::new();
        processor.init().unwrap();
        // [255,255,0,0] 羽化半径 1 → [255,170,85,0]（边界复制延拓）。
        let edge = selection_png(4, 1, &[255, 255, 0, 0]);
        let (_, _, feathered) = selection_values(&selection_feather(&mut processor, &edge, 1.0));
        assert_eq!(feathered, vec![255, 170, 85, 0]);
        assert_opaque_grayscale(&selection_feather(&mut processor, &edge, 1.0));
        // 均匀区保持不变：全 255 / 全 0。
        let solid = selection_png(5, 3, &[255u8; 15]);
        let (_, _, solid_feathered) = selection_values(&selection_feather(&mut processor, &solid, 2.0));
        assert_eq!(solid_feathered, vec![255u8; 15]);
        let empty = selection_png(5, 3, &[0u8; 15]);
        let (_, _, empty_feathered) = selection_values(&selection_feather(&mut processor, &empty, 2.0));
        assert_eq!(empty_feathered, vec![0u8; 15]);
        // 负半径 = 不处理。
        let (_, _, untouched) = selection_values(&selection_feather(&mut processor, &edge, -3.0));
        assert_eq!(untouched, vec![255, 255, 0, 0]);
    }

    #[test]
    fn selection_refine_runs_morphology_before_feather() {
        let mut processor = Facade::new();
        processor.init().unwrap();
        let mut center = vec![0u8; 49];
        center[24] = 255;
        let base = selection_png(7, 7, &center);

        let refined = selection_refine(&mut processor, &base, 1.0, 1.0);
        let (_, _, refined_values) = selection_values(&refined);
        // 冻结顺序：先形态学、再羽化 —— 用 crate 内部函数复算同一路径。
        let (width, height, coverage) = decode_coverage(&base).unwrap();
        let expected = feather_selection_coverage(
            width,
            height,
            &morph_selection_coverage(width, height, &coverage, 1.0, SelectionMorphology::Expand),
            1.0,
        );
        assert_eq!(refined_values, expected);
        // 反序（先羽化后形态学）必须不同，证明顺序被钉住。
        let reversed = morph_selection_coverage(
            width,
            height,
            &feather_selection_coverage(width, height, &coverage, 1.0),
            1.0,
            SelectionMorphology::Expand,
        );
        assert_ne!(refined_values, reversed);

        // 负 expandPx = Contract。
        let contracted = selection_refine(&mut processor, &selection_png(5, 5, &[255u8; 25]), -1.0, 0.0);
        assert_eq!(selection_values(&contracted).2, selection_values(&selection_morphology(&mut processor, &selection_png(5, 5, &[255u8; 25]), "contract", 1.0)).2);
        // 半径被 clamp 到 ±64 / [0, 64]，非有限值为 0。
        let huge = selection_refine(&mut processor, &base, 10_000.0, 10_000.0);
        assert_opaque_grayscale(&huge);
        let nan = selection_refine(&mut processor, &base, f64::NAN, f64::NAN);
        assert_eq!(selection_values(&nan).2, selection_values(&base).2);
    }

    #[test]
    fn selection_signed_refinement_radius_rounds_half_away_from_zero() {
        // P2 冻结口径：先 |x| 四舍五入、再恢复符号（与 TS `normalizeSelectionRefinement` 一致）。
        assert_eq!(rounded_signed_radius(-0.5), -1.0);
        assert_eq!(rounded_signed_radius(-1.5), -2.0);
        assert_eq!(rounded_signed_radius(-2.5), -3.0);
        assert_eq!(rounded_signed_radius(1.5), 2.0);
        assert_eq!(rounded_signed_radius(2.5), 3.0);
        assert_eq!(rounded_signed_radius(-0.4), 0.0);
        assert_eq!(rounded_signed_radius(0.4), 0.0);
        assert_eq!(rounded_signed_radius(-63.5), -64.0);
        assert_eq!(rounded_signed_radius(63.5), 64.0);
        assert_eq!(rounded_signed_radius(-64.5), -64.0);
        assert_eq!(rounded_signed_radius(64.5), 64.0);
        assert_eq!(rounded_signed_radius(f64::NAN), 0.0);

        // 最终覆盖度映射（不只是半径）：9x9 全选 + 负半径 → 对应半径的 Contract。
        let mut processor = Facade::new();
        processor.init().unwrap();
        let solid = selection_png(9, 9, &[255u8; 81]);
        let cases = [(-0.5f64, 1.0), (-1.5, 2.0), (-2.5, 3.0)];
        for (expand, contracted_radius) in cases {
            let refined = selection_refine(&mut processor, &solid, expand, 0.0);
            let expected = selection_morphology(&mut processor, &solid, "contract", contracted_radius);
            assert_eq!(
                selection_values(&refined).2,
                selection_values(&expected).2,
                "expandPx={expand} must round to -{contracted_radius}"
            );
        }
        // 正半值 → Expand；±0.4 → 恒等。
        let expanded = selection_refine(&mut processor, &solid, 1.5, 0.0);
        let expected_expand = selection_morphology(&mut processor, &solid, "expand", 2.0);
        assert_eq!(selection_values(&expanded).2, selection_values(&expected_expand).2);
        let noop = selection_refine(&mut processor, &solid, -0.4, 0.0);
        assert_eq!(selection_values(&noop).2, vec![255u8; 81]);
    }

    #[test]
    fn selection_operations_reject_unknown_names() {
        let mut processor = Facade::new();
        processor.init().unwrap();
        let base = selection_png(2, 1, &[0, 255]);
        let error = processor
            .process_mask(
                "selection.png",
                &base,
                &base,
                json!({ "kind": "selection-combine", "operation": "xor" }),
            )
            .unwrap_err();
        assert_eq!(error.code, FacadeErrorCode::UnsupportedOperation);
        assert!(error.message.contains("xor"));

        let error = processor
            .process_image(
                "selection.png",
                &base,
                json!({ "kind": "selection-morphology", "mode": "smooth", "radiusPx": 1.0 }),
            )
            .unwrap_err();
        assert_eq!(error.code, FacadeErrorCode::UnsupportedOperation);
        assert!(error.message.contains("smooth"));

        // 缺少第二个载荷 ⇒ InvalidDocument。
        let error = processor
            .process_image(
                "selection.png",
                &base,
                json!({ "kind": "selection-combine", "operation": "add" }),
            )
            .unwrap_err();
        assert_eq!(error.code, FacadeErrorCode::InvalidDocument);
        assert!(error.message.contains("second mask"));

        // 尺寸不一致 ⇒ InvalidDocument。
        let wider = selection_png(3, 1, &[0, 255, 128]);
        let error = processor
            .process_mask(
                "selection.png",
                &base,
                &wider,
                json!({ "kind": "selection-combine", "operation": "add" }),
            )
            .unwrap_err();
        assert_eq!(error.code, FacadeErrorCode::InvalidDocument);
        assert!(error.message.contains("same dimensions"));
    }

    #[test]
    fn averages_multi_selected_channels_into_an_opaque_mask() {
        let mut source = image::RgbaImage::new(3, 1);
        source.put_pixel(0, 0, image::Rgba([10, 20, 30, 40]));
        source.put_pixel(1, 0, image::Rgba([200, 100, 0, 255]));
        source.put_pixel(2, 0, image::Rgba([0, 0, 0, 0]));
        let mut encoded = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(source)
            .write_to(&mut encoded, image::ImageFormat::Png)
            .unwrap();

        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor
            .process_image(
                "image.png",
                &encoded.into_inner(),
                json!({ "kind": "channel", "channel": "red", "channels": ["red", "green"] }),
            )
            .unwrap();
        let decoded = image::load_from_memory(&result).unwrap().to_rgba8();

        // 覆盖度 = 所选通道的平均：(10+20)/2=15、(200+100)/2=150、(0+0)/2=0
        assert_eq!(decoded.get_pixel(0, 0).0, [15, 15, 15, 255]);
        assert_eq!(decoded.get_pixel(1, 0).0, [150, 150, 150, 255]);
        assert_eq!(decoded.get_pixel(2, 0).0, [0, 0, 0, 255]);
        // 选中 alpha 时不再保留透明度：输出恒为规范遮罩（Alpha 语义不会再被误判）。
        assert_eq!(detect_mask_channel(&decoded), MaskChannel::Luminance);
    }

    #[test]
    fn keeps_single_channel_behaviour_unchanged() {
        let mut source = image::RgbaImage::new(1, 1);
        source.put_pixel(0, 0, image::Rgba([10, 20, 30, 40]));
        let mut encoded = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(source)
            .write_to(&mut encoded, image::ImageFormat::Png)
            .unwrap();

        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor
            .process_image(
                "image.png",
                &encoded.into_inner(),
                json!({ "kind": "channel", "channel": "alpha" }),
            )
            .unwrap();
        let decoded = image::load_from_memory(&result).unwrap().to_rgba8();
        // 单选 alpha 与历史行为逐字节一致：[40,40,40,255]
        assert_eq!(decoded.get_pixel(0, 0).0, [40, 40, 40, 255]);
    }

    #[test]
    fn grayscales_an_encoded_image_through_the_processor_abi() {
        let mut source = Facade::new();
        source.init().unwrap();
        source
            .create_document(CreateDocumentRequest {
                name: Some("processor".into()),
                width: 1,
                height: 1,
                background: Some([255, 0, 0, 255]),
            })
            .unwrap();
        let png = source.export_document("source.png").unwrap();

        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor
            .process_image(
                "source.png",
                &png,
                json!({ "kind": "filter", "filter": "grayscale" }),
            )
            .unwrap();
        let pixel = image::load_from_memory(&result)
            .unwrap()
            .to_rgba8()
            .get_pixel(0, 0)
            .0;
        assert_eq!(pixel, [76, 76, 76, 255]);
    }

    #[test]
    fn mask_grayscale_can_make_transparent_canvas_pixels_opaque_black() {
        let pixels = image::RgbaImage::from_raw(2, 1, vec![255, 0, 0, 0, 0, 255, 0, 128]).unwrap();
        let mut encoded = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(pixels)
            .write_to(&mut encoded, image::ImageFormat::Png)
            .unwrap();
        let mut processor = Facade::new();
        processor.init().unwrap();

        let result = processor
            .process_image(
                "mask.png",
                &encoded.into_inner(),
                json!({ "kind": "filter", "filter": "grayscale", "parameters": { "opaqueAlpha": true } }),
            )
            .unwrap();
        let pixels = image::load_from_memory(&result).unwrap().to_rgba8();
        // PhotoCraft's compatibility import flattens fully transparent RGB;
        // the mask contract this test protects is opaque output coverage.
        assert_eq!(pixels.get_pixel(0, 0).0[3], 255);
        assert_eq!(pixels.get_pixel(1, 0).0, [150, 150, 150, 255]);
    }

    #[test]
    fn previews_an_individual_color_channel() {
        let mut source = Facade::new();
        source.init().unwrap();
        source
            .create_document(CreateDocumentRequest {
                name: Some("channel".into()),
                width: 1,
                height: 1,
                background: Some([12, 180, 44, 99]),
            })
            .unwrap();
        let png = source.export_document("source.png").unwrap();

        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor
            .process_image(
                "source.png",
                &png,
                json!({ "kind": "channel", "channel": "green" }),
            )
            .unwrap();
        let pixel = image::load_from_memory(&result)
            .unwrap()
            .to_rgba8()
            .get_pixel(0, 0)
            .0;
        assert_eq!(pixel, [180, 180, 180, 255]);
    }

    #[test]
    fn applies_a_soft_erase_brush_to_alpha() {
        // 非全不透明 ⇒ alpha 语义（与 MASK-BRUSH-02 之前的实现逐字节一致）。
        let mask = translucent_white_fixture(3, 1);
        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor
            .process_image("mask.png", &mask, stroke_json("erase", 1.5, 0.5, 1.5, 1.0, 0.0))
            .unwrap();
        let pixels = rgba_pixels(&result);
        assert!(pixels.get_pixel(1, 0).0[3] < 20);
        assert!(pixels.get_pixel(0, 0).0[3] < 255);

        let restored = processor
            .process_brush(
                "mask.png",
                &result,
                &mask,
                stroke_json("restore", 1.5, 0.5, 1.5, 1.0, 1.0),
            )
            .unwrap();
        let restored_pixels = rgba_pixels(&restored);
        assert_eq!(restored_pixels.get_pixel(1, 0).0[3], 254);
    }

    #[test]
    fn scales_brush_coverage_by_pen_pressure_when_present() {
        // 第二个像素 alpha=254 只用于把整幅判成 alpha 语义；笔画只覆盖第一个像素。
        let mask = rgba_fixture(2, 1, &[[255, 255, 255, 255], [255, 255, 255, 254]]);
        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor
            .process_image(
                "mask.png",
                &mask,
                json!({
                    "kind": "brush", "mode": "erase",
                    "strokes": [{ "x": 0.5, "y": 0.5, "radius": 1.0, "opacity": 1.0, "hardness": 1.0, "pressure": 0.25 }]
                }),
            )
            .unwrap();
        let pixels = rgba_pixels(&result);
        let alpha = pixels.get_pixel(0, 0).0[3];
        assert!(
            alpha > 180 && alpha < 200,
            "expected pressure-scaled alpha, got {alpha}"
        );
        assert_eq!(pixels.get_pixel(1, 0).0, [255, 255, 255, 254]);
    }

    #[test]
    fn refine_brush_marks_an_unknown_alpha_band() {
        let mask = rgba_fixture(2, 1, &[[255, 255, 255, 255], [255, 255, 255, 254]]);
        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor
            .process_image("mask.png", &mask, stroke_json("refine", 0.5, 0.5, 1.0, 1.0, 1.0))
            .unwrap();
        let alpha = rgba_pixels(&result).get_pixel(0, 0).0[3];
        assert_eq!(alpha, 128);
    }

    // --- luminance-semantic masks: the brush must write the coverage it is asked for ---------

    #[test]
    fn paint_brush_brightens_the_luminance_of_an_opaque_mask() {
        // 残差回归（MASK-BRUSH-02）：修复前 paint 写 alpha，而规范遮罩 alpha 已恒为 255，
        // 于是 paint 是恒等变换 —— 这里以 coverage=0 的遮罩为起点，paint 必须真的改写亮度。
        let mask = opaque_gray_fixture(4, 1, 0);
        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor
            .process_image("mask.png", &mask, stroke_json("paint", 2.0, 0.5, 1.5, 0.5, 1.0))
            .unwrap();
        let painted = rgba_pixels(&result).get_pixel(2, 0).0;
        assert_eq!(painted, [128, 128, 128, 255]);
        // 笔画之外的像素不变。
        assert_eq!(rgba_pixels(&result).get_pixel(0, 0).0, [0, 0, 0, 255]);
    }

    #[test]
    fn erase_brush_darkens_the_luminance_of_an_opaque_mask() {
        let mask = opaque_gray_fixture(4, 1, 255);
        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor
            .process_image("mask.png", &mask, stroke_json("erase", 2.0, 0.5, 1.5, 1.0, 1.0))
            .unwrap();
        assert_eq!(rgba_pixels(&result).get_pixel(2, 0).0, [0, 0, 0, 255]);
    }

    #[test]
    fn restore_brush_returns_the_luminance_to_the_original() {
        let original = opaque_gray_fixture(4, 1, 255);
        let current = opaque_gray_fixture(4, 1, 0);
        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor
            .process_brush(
                "mask.png",
                &current,
                &original,
                stroke_json("restore", 2.0, 0.5, 1.5, 1.0, 1.0),
            )
            .unwrap();
        assert_eq!(rgba_pixels(&result).get_pixel(2, 0).0, [255, 255, 255, 255]);
    }

    #[test]
    fn refine_brush_writes_the_128_luminance_band() {
        let mask = opaque_gray_fixture(4, 1, 255);
        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor
            .process_image("mask.png", &mask, stroke_json("refine", 2.0, 0.5, 1.5, 1.0, 1.0))
            .unwrap();
        assert_eq!(rgba_pixels(&result).get_pixel(2, 0).0, [128, 128, 128, 255]);
    }

    #[test]
    fn scales_luminance_coverage_by_pen_pressure() {
        let mask = opaque_gray_fixture(4, 1, 0);
        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor
            .process_image(
                "mask.png",
                &mask,
                json!({
                    "kind": "brush", "mode": "paint",
                    "strokes": [{ "x": 2.0, "y": 0.5, "radius": 1.5, "opacity": 1.0, "hardness": 1.0, "pressure": 0.25 }]
                }),
            )
            .unwrap();
        let value = rgba_pixels(&result).get_pixel(2, 0).0[0];
        assert!(
            value > 55 && value < 75,
            "expected pressure-scaled luminance, got {value}"
        );
    }

    #[test]
    fn zero_coverage_leaves_an_opaque_mask_byte_identical() {
        let mask = opaque_gray_fixture(4, 1, 200);
        let mut processor = Facade::new();
        processor.init().unwrap();
        for mode in ["paint", "erase", "refine"] {
            let result = processor
                .process_image("mask.png", &mask, stroke_json(mode, 2.0, 0.5, 1.5, 0.0, 1.0))
                .unwrap();
            assert_eq!(
                rgba_pixels(&result).into_raw(),
                rgba_pixels(&mask).into_raw(),
                "coverage=0 must not change an opaque mask ({mode})"
            );
        }
    }

    #[test]
    fn overlapping_luminance_strokes_accumulate_coverage() {
        let mask = opaque_gray_fixture(4, 1, 0);
        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor
            .process_image(
                "mask.png",
                &mask,
                json!({
                    "kind": "brush", "mode": "paint",
                    "strokes": [
                        { "x": 2.0, "y": 0.5, "radius": 1.5, "opacity": 0.5, "hardness": 1.0 },
                        { "x": 2.0, "y": 0.5, "radius": 1.5, "opacity": 0.5, "hardness": 1.0 }
                    ]
                }),
            )
            .unwrap();
        // 0 -> 128 -> 192（每次覆盖 50%）。
        assert_eq!(rgba_pixels(&result).get_pixel(2, 0).0, [192, 192, 192, 255]);
    }

    #[test]
    fn luminance_writes_keep_the_mask_opaque_so_the_channel_choice_is_stable() {
        let mask = opaque_gray_fixture(4, 1, 0);
        let mut processor = Facade::new();
        processor.init().unwrap();
        let painted = processor
            .process_image("mask.png", &mask, stroke_json("paint", 2.0, 0.5, 1.5, 1.0, 1.0))
            .unwrap();
        assert!(
            rgba_pixels(&painted).pixels().all(|pixel| pixel.0[3] == 255),
            "a luminance brush must not introduce transparency"
        );
        // 第二次落笔仍然按亮度语义处理（否则 alpha 会重新变成覆盖度）。
        let erased = processor
            .process_image("mask.png", &painted, stroke_json("erase", 2.0, 0.5, 1.5, 1.0, 1.0))
            .unwrap();
        assert_eq!(rgba_pixels(&erased).get_pixel(2, 0).0, [0, 0, 0, 255]);
    }

    #[test]
    fn alpha_semantics_leave_the_rgb_channels_untouched() {
        let mask = rgba_fixture(2, 1, &[[10, 20, 30, 200], [40, 50, 60, 254]]);
        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor
            .process_image("mask.png", &mask, stroke_json("erase", 0.5, 0.5, 1.0, 1.0, 1.0))
            .unwrap();
        let pixels = rgba_pixels(&result);
        assert_eq!(pixels.get_pixel(0, 0).0[..3], [10, 20, 30]);
        assert!(pixels.get_pixel(0, 0).0[3] < 5);
        assert_eq!(pixels.get_pixel(1, 0).0, [40, 50, 60, 254]);
    }

    #[test]
    fn one_translucent_pixel_selects_the_alpha_channel_for_the_whole_mask() {
        // 通道判定是**逐图**而非逐像素：只要有一个像素不透明就不成立。
        let mask = rgba_fixture(3, 1, &[[255, 255, 255, 255], [255, 255, 255, 255], [255, 255, 255, 254]]);
        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor
            .process_image("mask.png", &mask, stroke_json("erase", 0.5, 0.5, 1.0, 1.0, 1.0))
            .unwrap();
        let pixels = rgba_pixels(&result);
        assert_eq!(pixels.get_pixel(0, 0).0, [255, 255, 255, 0]);
        assert_eq!(pixels.get_pixel(1, 0).0, [255, 255, 255, 255]);
    }

    // --- payload contract: the ABI is raster-only ------------------------------------------
    //
    // The editor document model deliberately allows `image/svg+xml` assets (newly created raster
    // masks, test selections, vector-layer masks, legacy imports). Normalizing those bytes is the
    // **caller's** job (`src/processor/raster-input.ts` rasterizes them through the browser);
    // these two tests pin the Rust half of that contract. Rust must never panic on an
    // undecodable payload — a panic poisons the WASM instance — and it must keep accepting the
    // raster payloads the normalizer produces.

    fn svg_fixture() -> Vec<u8> {
        br#"<svg xmlns="http://www.w3.org/2000/svg" width="4" height="1"><rect width="4" height="1" fill="white"/></svg>"#.to_vec()
    }

    fn assert_structured_import_failure(result: Result<Vec<u8>, FacadeError>, label: &str) {
        match result {
            Ok(bytes) => panic!("{label} must be refused as undecodable, but produced {} bytes", bytes.len()),
            Err(error) => assert_eq!(error.code, FacadeErrorCode::ImportFailed, "{label}: {error:?}"),
        }
    }

    #[test]
    fn refuses_undecodable_payloads_with_a_structured_import_failure() {
        let svg = svg_fixture();
        let png = opaque_gray_fixture(4, 1, 255);
        let mut processor = Facade::new();
        processor.init().unwrap();

        // Source path (`photocraft_io::import`).
        for operation in [
            json!({ "kind": "rasterize" }),
            json!({ "kind": "channel", "channel": "red" }),
            json!({ "kind": "filter", "filter": "grayscale" }),
            json!({ "kind": "mask-refine", "refinement": { "smooth": 1, "feather": 0, "contrast": 0, "shiftEdge": 0 } }),
            json!({ "kind": "solid-key", "backgroundColor": "#ffffff", "threshold": 48, "softness": 24 }),
            stroke_json("paint", 2.0, 0.5, 1.5, 1.0, 1.0),
        ] {
            let kind = operation["kind"].as_str().unwrap_or_default().to_string();
            assert_structured_import_failure(processor.process_image("mask.svg", &svg, operation), &kind);
        }

        // Mask path and brush-`original` path (`image` crate with only the `png` feature).
        assert_structured_import_failure(
            processor.process_mask("a.png", &png, &svg, json!({ "kind": "mask", "mode": "alpha", "inverted": false })),
            "mask",
        );
        assert_structured_import_failure(
            processor.process_decontaminate("a.png", &png, &svg, json!({ "kind": "decontaminate-color", "backgroundColor": "#ffffff", "strength": 1.0 })),
            "decontaminate-color",
        );
        assert_structured_import_failure(
            processor.process_guided_matting("a.png", &png, &svg, json!({ "kind": "guided-matting", "roi": { "x": 0, "y": 0, "width": 4, "height": 1 }, "prompts": [], "mode": "trimap", "unknownBandRadius": 4 })),
            "guided-matting",
        );
        assert_structured_import_failure(
            processor.process_brush("a.png", &png, &svg, stroke_json("restore", 2.0, 0.5, 1.5, 1.0, 1.0)),
            "brush restore original",
        );
    }

    #[test]
    fn still_accepts_the_raster_payloads_the_normalizer_produces() {
        let png = opaque_gray_fixture(4, 1, 255);
        let mut processor = Facade::new();
        processor.init().unwrap();

        assert!(processor
            .process_image("mask.png", &png, json!({ "kind": "rasterize" }))
            .is_ok());
        assert!(processor
            .process_image("mask.png", &png, stroke_json("paint", 2.0, 0.5, 1.5, 1.0, 1.0))
            .is_ok());
        assert!(processor
            .process_brush("mask.png", &png, &png, stroke_json("restore", 2.0, 0.5, 1.5, 1.0, 1.0))
            .is_ok());
        assert!(processor
            .process_mask("mask.png", &png, &png, json!({ "kind": "mask", "mode": "alpha", "inverted": false }))
            .is_ok());
    }

    #[test]
    fn applies_an_alpha_mask_to_an_encoded_image() {
        let mut source = Facade::new();
        source.init().unwrap();
        source
            .create_document(CreateDocumentRequest {
                name: Some("processor".into()),
                width: 2,
                height: 1,
                background: Some([255, 0, 0, 255]),
            })
            .unwrap();
        let source_png = source.export_document("source.png").unwrap();

        let mut mask_pixels = image::RgbaImage::new(2, 1);
        mask_pixels.put_pixel(0, 0, image::Rgba([255, 255, 255, 255]));
        mask_pixels.put_pixel(1, 0, image::Rgba([255, 255, 255, 0]));
        let mut mask_output = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(mask_pixels)
            .write_to(&mut mask_output, image::ImageFormat::Png)
            .unwrap();

        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor
            .process_mask(
                "source.png",
                &source_png,
                &mask_output.into_inner(),
                json!({ "kind": "mask", "mode": "alpha" }),
            )
            .unwrap();
        let pixels = image::load_from_memory(&result).unwrap().to_rgba8();
        assert_eq!(pixels.get_pixel(0, 0).0, [255, 0, 0, 255]);
        assert_eq!(pixels.get_pixel(1, 0).0, [255, 0, 0, 0]);
    }

    #[test]
    fn creates_a_soft_solid_key_mask_without_changing_the_source() {
        let mut source_pixels = image::RgbaImage::new(2, 1);
        source_pixels.put_pixel(0, 0, image::Rgba([255, 255, 255, 255]));
        source_pixels.put_pixel(1, 0, image::Rgba([255, 0, 0, 255]));
        let mut source_output = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(source_pixels)
            .write_to(&mut source_output, image::ImageFormat::Png)
            .unwrap();

        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor
            .process_image(
                "source.png",
                &source_output.into_inner(),
                json!({ "kind": "solid-key", "backgroundColor": "#ffffff", "threshold": 0, "softness": 0 }),
            )
            .unwrap();
        let pixels = image::load_from_memory(&result).unwrap().to_rgba8();
        assert_eq!(pixels.get_pixel(0, 0).0, [255, 255, 255, 0]);
        assert_eq!(pixels.get_pixel(1, 0).0, [255, 255, 255, 255]);
    }

    #[test]
    fn decontaminates_semi_transparent_edge_color_using_the_mask() {
        let mut source_pixels = image::RgbaImage::new(1, 1);
        source_pixels.put_pixel(0, 0, image::Rgba([255, 128, 128, 255]));
        let mut source_output = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(source_pixels)
            .write_to(&mut source_output, image::ImageFormat::Png)
            .unwrap();
        let mut mask_pixels = image::RgbaImage::new(1, 1);
        mask_pixels.put_pixel(0, 0, image::Rgba([255, 255, 255, 128]));
        let mut mask_output = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(mask_pixels)
            .write_to(&mut mask_output, image::ImageFormat::Png)
            .unwrap();

        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor
            .process_decontaminate(
                "source.png",
                &source_output.into_inner(),
                &mask_output.into_inner(),
                json!({ "kind": "decontaminate-color", "backgroundColor": "#ffffff", "strength": 1 }),
            )
            .unwrap();
        let pixel = image::load_from_memory(&result)
            .unwrap()
            .to_rgba8()
            .get_pixel(0, 0)
            .0;
        assert!(
            pixel[1] < 10 && pixel[2] < 10,
            "expected white spill to be removed, got {pixel:?}"
        );
        assert_eq!(pixel[3], 255);
    }

    #[test]
    fn builds_an_unknown_band_trimap_from_a_mask() {
        let mut source_pixels = image::RgbaImage::new(3, 1);
        for x in 0..3 {
            source_pixels.put_pixel(x, 0, image::Rgba([20, 40, 60, 255]));
        }
        let mut source_output = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(source_pixels)
            .write_to(&mut source_output, image::ImageFormat::Png)
            .unwrap();
        let mut mask_pixels = image::RgbaImage::new(3, 1);
        mask_pixels.put_pixel(0, 0, image::Rgba([255, 255, 255, 255]));
        mask_pixels.put_pixel(1, 0, image::Rgba([255, 255, 255, 0]));
        mask_pixels.put_pixel(2, 0, image::Rgba([255, 255, 255, 0]));
        let mut mask_output = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(mask_pixels)
            .write_to(&mut mask_output, image::ImageFormat::Png)
            .unwrap();
        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor.process_guided_matting(
            "source.png",
            &source_output.into_inner(),
            &mask_output.into_inner(),
            json!({ "kind": "guided-matting", "roi": { "x": 0, "y": 0, "width": 3, "height": 1 }, "unknownBandRadius": 1 }),
        ).unwrap();
        let pixels = image::load_from_memory(&result).unwrap().to_rgba8();
        assert_eq!(pixels.get_pixel(0, 0).0[3], 128);
        assert_eq!(pixels.get_pixel(1, 0).0[3], 128);
        assert_eq!(pixels.get_pixel(2, 0).0[3], 0);
    }

    #[test]
    fn guided_matte_uses_local_foreground_and_background_colors() {
        let mut source_pixels = image::RgbaImage::new(3, 1);
        source_pixels.put_pixel(0, 0, image::Rgba([255, 0, 0, 255]));
        source_pixels.put_pixel(1, 0, image::Rgba([128, 0, 128, 255]));
        source_pixels.put_pixel(2, 0, image::Rgba([0, 0, 255, 255]));
        let mut source_output = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(source_pixels)
            .write_to(&mut source_output, image::ImageFormat::Png)
            .unwrap();
        let mut mask_pixels = image::RgbaImage::new(3, 1);
        mask_pixels.put_pixel(0, 0, image::Rgba([255, 255, 255, 255]));
        mask_pixels.put_pixel(1, 0, image::Rgba([255, 255, 255, 128]));
        mask_pixels.put_pixel(2, 0, image::Rgba([255, 255, 255, 0]));
        let mut mask_output = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(mask_pixels)
            .write_to(&mut mask_output, image::ImageFormat::Png)
            .unwrap();
        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor.process_guided_matting(
            "source.png",
            &source_output.into_inner(),
            &mask_output.into_inner(),
            json!({ "kind": "guided-matting", "mode": "matte", "roi": { "x": 0, "y": 0, "width": 3, "height": 1 }, "unknownBandRadius": 1 }),
        ).unwrap();
        let pixels = image::load_from_memory(&result).unwrap().to_rgba8();
        assert!(
            pixels.get_pixel(1, 0).0[3] > 110 && pixels.get_pixel(1, 0).0[3] < 145,
            "unexpected matte alpha: {}",
            pixels.get_pixel(1, 0).0[3]
        );
        assert_eq!(pixels.get_pixel(0, 0).0[3], 255);
        assert_eq!(pixels.get_pixel(2, 0).0[3], 0);
    }

    #[test]
    fn guided_matte_limits_recomputation_to_roi_and_accepts_prompts() {
        let mut source_pixels = image::RgbaImage::new(5, 1);
        for x in 0..5 {
            source_pixels.put_pixel(x, 0, image::Rgba([20 + x as u8 * 20, 40, 60, 255]));
        }
        let mut source_output = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(source_pixels)
            .write_to(&mut source_output, image::ImageFormat::Png)
            .unwrap();
        let mut mask_pixels = image::RgbaImage::new(5, 1);
        mask_pixels.put_pixel(0, 0, image::Rgba([255, 255, 255, 255]));
        for x in 1..5 {
            mask_pixels.put_pixel(x, 0, image::Rgba([255, 255, 255, 0]));
        }
        let mut mask_output = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(mask_pixels)
            .write_to(&mut mask_output, image::ImageFormat::Png)
            .unwrap();
        let mut processor = Facade::new();
        processor.init().unwrap();
        let result = processor.process_guided_matting(
            "source.png",
            &source_output.into_inner(),
            &mask_output.into_inner(),
            json!({
                "kind": "guided-matting",
                "roi": { "x": 1, "y": 0, "width": 2, "height": 1 },
                "unknownBandRadius": 1,
                "prompts": [
                    { "kind": "foreground", "geometry": { "kind": "point", "x": 1, "y": 0 } },
                    { "kind": "background", "geometry": { "kind": "stroke", "points": [{ "x": 2, "y": 0 }] } }
                ]
            }),
        )
        .unwrap();
        let pixels = image::load_from_memory(&result).unwrap().to_rgba8();
        assert_eq!(pixels.get_pixel(0, 0).0[3], 255);
        assert_eq!(pixels.get_pixel(4, 0).0[3], 0);
        assert_eq!(pixels.get_pixel(1, 0).0[3], 128);
        assert_eq!(pixels.get_pixel(2, 0).0[3], 0);
    }

    #[test]
    fn rejects_operations_after_dispose() {
        let mut facade = Facade::new();
        facade.init().unwrap();
        facade.dispose();
        assert_eq!(facade.init().unwrap_err().code, FacadeErrorCode::Disposed);
    }

    // -----------------------------------------------------------------
    // CUT-01B2：selection 形态学 / 羽化 benchmark（可复跑）
    //
    //   cargo test --release --locked -- --ignored --nocapture benchmark_selection_operations
    //
    // `CANVASFORGE_BENCH_NAIVE=1` 时额外跑「旧实现」（O(px·r²) 逐邻点 + 重复窗口羽化）做同机对照，
    // 仅对 ≤1024² 的尺寸启用，避免 2048² r=64 单次要几十秒。
    // -----------------------------------------------------------------

    /// 旧实现（O(px·r²) 逐像素邻点）——只作为 benchmark 对照与正确性 oracle，不进入产品路径。
    fn naive_morph_selection_coverage(
        width: u32,
        height: u32,
        coverage: &[u8],
        radius_px: f64,
        morphology: SelectionMorphology,
    ) -> Vec<u8> {
        let radius = morphology_radius(radius_px);
        if radius == 0 {
            return coverage.to_vec();
        }
        let mut offsets: Vec<(i32, i32)> = Vec::new();
        for dy in -radius..=radius {
            for dx in -radius..=radius {
                if dx * dx + dy * dy <= radius * radius {
                    offsets.push((dx, dy));
                }
            }
        }
        let width_i = width as i32;
        let height_i = height as i32;
        let mut output = vec![0u8; coverage.len()];
        for y in 0..height_i {
            for x in 0..width_i {
                let mut value = match morphology {
                    SelectionMorphology::Expand => 0u8,
                    SelectionMorphology::Contract => 255u8,
                };
                for (dx, dy) in &offsets {
                    let px = x + dx;
                    let py = y + dy;
                    let sample = if px < 0 || py < 0 || px >= width_i || py >= height_i {
                        0
                    } else {
                        coverage[(py * width_i + px) as usize]
                    };
                    value = match morphology {
                        SelectionMorphology::Expand => value.max(sample),
                        SelectionMorphology::Contract => value.min(sample),
                    };
                }
                output[(y * width_i + x) as usize] = value;
            }
        }
        output
    }

    /// 旧实现（逐像素重复累加窗口）——benchmark 对照。
    fn naive_feather_selection_coverage(
        width: u32,
        height: u32,
        coverage: &[u8],
        radius_px: f64,
    ) -> Vec<u8> {
        let radius = feather_radius(radius_px);
        if radius == 0 {
            return coverage.to_vec();
        }
        let window = (radius * 2 + 1) as u32;
        let width_i = width as i32;
        let height_i = height as i32;
        let mut horizontal = vec![0u8; coverage.len()];
        for y in 0..height_i {
            for x in 0..width_i {
                let mut sum = 0u32;
                for offset in -radius..=radius {
                    let px = (x + offset).clamp(0, width_i - 1);
                    sum += u32::from(coverage[(y * width_i + px) as usize]);
                }
                horizontal[(y * width_i + x) as usize] = ((sum + window / 2) / window) as u8;
            }
        }
        let mut output = vec![0u8; coverage.len()];
        for y in 0..height_i {
            for x in 0..width_i {
                let mut sum = 0u32;
                for offset in -radius..=radius {
                    let py = (y + offset).clamp(0, height_i - 1);
                    sum += u32::from(horizontal[(py * width_i + x) as usize]);
                }
                output[(y * width_i + x) as usize] = ((sum + window / 2) / window) as u8;
            }
        }
        output
    }

    fn benchmark_coverage(width: u32, height: u32) -> Vec<u8> {
        let mut state = 0x1234_5678u32;
        let mut coverage = Vec::with_capacity((width * height) as usize);
        for index in 0..(width * height) {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            let noise = (state >> 24) as u8;
            let x = index % width;
            let y = index / width;
            let gradient = ((x * 255) / width.max(1)) as u8;
            coverage.push(gradient ^ (noise / 4) ^ ((y / 8) as u8));
        }
        coverage
    }

    fn coverage_checksum(coverage: &[u8]) -> u32 {
        coverage
            .iter()
            .fold(0u32, |state, value| state.wrapping_mul(31).wrapping_add(u32::from(*value)))
    }

    /// oracle：优化实现必须与旧实现逐值一致（覆盖所有半径 1..=64 与边界形状）。
    #[test]
    fn optimized_morphology_and_feather_match_the_reference_implementation() {
        let mut state = 0x0bad_f00du32;
        let mut random = || {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (state >> 24) as u8
        };
        let mut pattern = Vec::with_capacity(11 * 9);
        for index in 0..(11 * 9) {
            let x = index % 11;
            let y = index / 11;
            pattern.push(if (x as i32 - 5).abs() + (y as i32 - 4).abs() < 4 { 255 } else { random() % 3 * 120 });
        }
        for radius in 1..=64 {
            for morphology in [SelectionMorphology::Expand, SelectionMorphology::Contract] {
                assert_eq!(
                    morph_selection_coverage(11, 9, &pattern, f64::from(radius), morphology),
                    naive_morph_selection_coverage(11, 9, &pattern, f64::from(radius), morphology),
                    "morphology {morphology:?} r={radius} must stay exact"
                );
            }
            assert_eq!(
                feather_selection_coverage(11, 9, &pattern, f64::from(radius)),
                naive_feather_selection_coverage(11, 9, &pattern, f64::from(radius)),
                "feather r={radius} must stay exact"
            );
        }
        // 边界情形：全 0 / 全 255 / 单像素。
        for coverage in [vec![0u8; 12], vec![255u8; 12], {
            let mut single = vec![0u8; 12];
            single[6] = 255;
            single
        }] {
            for radius in [1u32, 2, 8, 32, 64] {
                assert_eq!(
                    morph_selection_coverage(4, 3, &coverage, f64::from(radius), SelectionMorphology::Expand),
                    naive_morph_selection_coverage(4, 3, &coverage, f64::from(radius), SelectionMorphology::Expand),
                );
                assert_eq!(
                    morph_selection_coverage(4, 3, &coverage, f64::from(radius), SelectionMorphology::Contract),
                    naive_morph_selection_coverage(4, 3, &coverage, f64::from(radius), SelectionMorphology::Contract),
                );
                assert_eq!(
                    feather_selection_coverage(4, 3, &coverage, f64::from(radius)),
                    naive_feather_selection_coverage(4, 3, &coverage, f64::from(radius)),
                );
            }
        }
    }

    #[test]
    #[ignore = "benchmark: run with `cargo test --release --locked -- --ignored --nocapture benchmark_selection_operations`"]
    fn benchmark_selection_operations() {
        use std::time::Instant;

        let include_naive = std::env::var("CANVASFORGE_BENCH_NAIVE").is_ok();
        let sizes = [(512u32, 512u32), (1024, 1024), (2048, 2048)];
        let radii = [1i32, 8, 32, 64];
        println!("BENCH selection morphology/feather (native release; ms; checksum guards DCE)");
        println!("sizes: 512,1024,2048; radii: 1,8,32,64; naive comparison: {include_naive}");
        for (width, height) in sizes {
            let coverage = benchmark_coverage(width, height);
            for radius in radii {
                for morphology in [SelectionMorphology::Expand, SelectionMorphology::Contract] {
                    let started = Instant::now();
                    let output = morph_selection_coverage(width, height, &coverage, f64::from(radius), morphology);
                    let elapsed = started.elapsed().as_secs_f64() * 1000.0;
                    println!(
                        "BENCH optimized morphology {:?} {width}x{height} r={radius}: {elapsed:.1} ms checksum={}",
                        morphology,
                        coverage_checksum(&output)
                    );
                    if include_naive && width * height <= 1024 * 1024 {
                        let started = Instant::now();
                        let naive = naive_morph_selection_coverage(width, height, &coverage, f64::from(radius), morphology);
                        let naive_elapsed = started.elapsed().as_secs_f64() * 1000.0;
                        assert_eq!(naive, output, "optimized must stay exact");
                        println!(
                            "BENCH naive     morphology {:?} {width}x{height} r={radius}: {naive_elapsed:.1} ms",
                            morphology
                        );
                    }
                }
                let started = Instant::now();
                let output = feather_selection_coverage(width, height, &coverage, f64::from(radius));
                let elapsed = started.elapsed().as_secs_f64() * 1000.0;
                println!(
                    "BENCH optimized feather    {width}x{height} r={radius}: {elapsed:.1} ms checksum={}",
                    coverage_checksum(&output)
                );
                if include_naive && width * height <= 1024 * 1024 {
                    let started = Instant::now();
                    let naive = naive_feather_selection_coverage(width, height, &coverage, f64::from(radius));
                    let naive_elapsed = started.elapsed().as_secs_f64() * 1000.0;
                    assert_eq!(naive, output, "optimized feather must stay exact");
                    println!("BENCH naive     feather    {width}x{height} r={radius}: {naive_elapsed:.1} ms");
                }
            }
        }
    }
}

/// PNG codec boundary tests: decode validation, encode semantics and malformed input.
///
/// Every claim in this module is asserted against the public facade ABI (`inspect_png`,
/// `import_document`, `export_image`, `process_*`), so a change to the byte-level contract fails
/// here first. Two tests deliberately pin *current* behaviour that this card records as a gap
/// rather than a guarantee; they are named `..._currently_...` and carry a TODO pointing at the
/// ABI proposal.
#[cfg(test)]
mod png_codec_tests {
    use super::*;
    use serde_json::json;
    use std::io::Cursor;

    // --- fixture builders -------------------------------------------------------------------

    fn encode_png(image: &image::DynamicImage) -> Vec<u8> {
        let mut output = Cursor::new(Vec::new());
        image.write_to(&mut output, image::ImageFormat::Png).unwrap();
        output.into_inner()
    }

    fn rgba_png(width: u32, height: u32) -> Vec<u8> {
        encode_png(&image::DynamicImage::ImageRgba8(image::RgbaImage::new(
            width, height,
        )))
    }

    fn decode(json: &str) -> serde_json::Value {
        serde_json::from_str(json).unwrap()
    }

    fn crc32(bytes: &[u8]) -> u32 {
        let mut crc = 0xFFFF_FFFFu32;
        for &byte in bytes {
            crc ^= u32::from(byte);
            for _ in 0..8 {
                crc = if crc & 1 != 0 {
                    (crc >> 1) ^ 0xEDB8_8320
                } else {
                    crc >> 1
                };
            }
        }
        !crc
    }

    /// Builds a PNG chunk; the CRC covers the type and data, not the length prefix.
    fn png_chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
        let mut crc_input = Vec::new();
        crc_input.extend_from_slice(kind);
        crc_input.extend_from_slice(data);
        let mut output = Vec::new();
        output.extend_from_slice(&(data.len() as u32).to_be_bytes());
        output.extend_from_slice(&crc_input);
        output.extend_from_slice(&crc32(&crc_input).to_be_bytes());
        output
    }

    /// Patches IHDR and repairs its CRC so the decoder reaches the semantic check instead of
    /// failing on the checksum.
    fn patch_ihdr(png: &[u8], mutate: impl FnOnce(&mut [u8; 13])) -> Vec<u8> {
        let mut ihdr = [0u8; 13];
        ihdr.copy_from_slice(&png[16..29]);
        mutate(&mut ihdr);
        let mut output = Vec::new();
        output.extend_from_slice(&png[..8]);
        output.extend_from_slice(&png_chunk(b"IHDR", &ihdr));
        output.extend_from_slice(&png[33..]);
        output
    }

    fn idat_chunk_span(png: &[u8]) -> (usize, usize) {
        let type_at = png.windows(4).position(|w| w == b"IDAT").unwrap();
        let length = u32::from_be_bytes([
            png[type_at - 4],
            png[type_at - 3],
            png[type_at - 2],
            png[type_at - 1],
        ]) as usize;
        (type_at - 4, type_at + 4 + length + 4)
    }

    /// A greyscale 16-bit PNG built by hand: the `image` crate only writes 16-bit through
    /// `ImageBuffer<Luma<u16>>`, and a hand-built stream keeps the exact sample values visible.
    fn gray_16_bit_png(samples: &[u16]) -> Vec<u8> {
        let mut ihdr = [0u8; 13];
        ihdr[0..4].copy_from_slice(&(samples.len() as u32).to_be_bytes());
        ihdr[4..8].copy_from_slice(&1u32.to_be_bytes());
        ihdr[8] = 16; // bit depth
        ihdr[9] = 0; // greyscale
        let mut raw = vec![0u8]; // filter type 0
        for sample in samples {
            raw.extend_from_slice(&sample.to_be_bytes());
        }
        let mut output = Vec::new();
        output.extend_from_slice(b"\x89PNG\r\n\x1a\n");
        output.extend_from_slice(&png_chunk(b"IHDR", &ihdr));
        output.extend_from_slice(&png_chunk(b"IDAT", &zlib_stored(&raw)));
        output.extend_from_slice(&png_chunk(b"IEND", &[]));
        output
    }

    /// zlib stream built from one stored (uncompressed) deflate block.
    fn zlib_stored(data: &[u8]) -> Vec<u8> {
        let mut output = vec![0x78, 0x01, 0x01];
        output.extend_from_slice(&(data.len() as u16).to_le_bytes());
        output.extend_from_slice(&(!(data.len() as u16)).to_le_bytes());
        output.extend_from_slice(data);
        let mut low: u32 = 1;
        let mut high: u32 = 0;
        for &byte in &output {
            low = (low + u32::from(byte)) % 65521;
            high = (high + low) % 65521;
        }
        output.extend_from_slice(&((high << 16) | low).to_be_bytes());
        output
    }

    /// A PNG carrying animation chunks (`acTL` + `fcTL`) around one still base frame.
    fn apng_png(base: &image::RgbaImage) -> Vec<u8> {
        let still = encode_png(&image::DynamicImage::ImageRgba8(base.clone()));
        let (idat_start, _) = idat_chunk_span(&still);
        let mut actl = Vec::new();
        actl.extend_from_slice(&2u32.to_be_bytes()); // num_frames
        actl.extend_from_slice(&0u32.to_be_bytes()); // num_plays
        let mut fctl = Vec::new();
        fctl.extend_from_slice(&0u32.to_be_bytes()); // sequence_number
        fctl.extend_from_slice(&base.width().to_be_bytes());
        fctl.extend_from_slice(&base.height().to_be_bytes());
        fctl.extend_from_slice(&0u32.to_be_bytes()); // x_offset
        fctl.extend_from_slice(&0u32.to_be_bytes()); // y_offset
        fctl.extend_from_slice(&1u16.to_be_bytes()); // delay_num
        fctl.extend_from_slice(&10u16.to_be_bytes()); // delay_den
        fctl.push(0); // dispose_op
        fctl.push(0); // blend_op
        let mut output = Vec::new();
        output.extend_from_slice(&still[..idat_start]);
        output.extend_from_slice(&png_chunk(b"acTL", &actl));
        output.extend_from_slice(&png_chunk(b"fcTL", &fctl));
        output.extend_from_slice(&still[idat_start..]);
        output
    }

    fn initialized_facade() -> Facade {
        let mut facade = Facade::new();
        facade.init().unwrap();
        facade
    }

    // --- decode: supported variants ---------------------------------------------------------

    #[test]
    fn inspect_png_reports_dimensions_for_supported_variants() {
        let mut facade = initialized_facade();

        let rgba = rgba_png(7, 3);
        assert_eq!(decode(&facade.inspect_png(&rgba).unwrap())["width"], 7);
        assert_eq!(decode(&facade.inspect_png(&rgba).unwrap())["height"], 3);

        let gray = encode_png(&image::DynamicImage::ImageLuma8(
            image::GrayImage::from_raw(2, 4, vec![0, 1, 2, 3, 4, 5, 6, 7]).unwrap(),
        ));
        assert_eq!(decode(&facade.inspect_png(&gray).unwrap())["height"], 4);

        let gray_alpha = encode_png(&image::DynamicImage::ImageLumaA8(
            image::GrayAlphaImage::from_pixel(3, 2, image::LumaA([10, 40])),
        ));
        assert_eq!(decode(&facade.inspect_png(&gray_alpha).unwrap())["width"], 3);

        // 16-bit samples decode; `inspect_png` reports only the geometry, so the depth is lost
        // at this ABI (see the `inspect_png` metadata proposal).
        let sixteen = gray_16_bit_png(&[0x1234, 0xABCD]);
        let inspected = decode(&facade.inspect_png(&sixteen).unwrap());
        assert_eq!(inspected["width"], 2);
        assert_eq!(inspected["height"], 1);
    }

    #[test]
    fn inspect_png_requires_initialization() {
        let mut facade = Facade::new();
        let error = facade.inspect_png(&rgba_png(2, 2)).unwrap_err();
        assert_eq!(error.code, FacadeErrorCode::NotInitialized);
    }

    #[test]
    fn inspect_png_does_not_change_the_active_document() {
        let mut facade = initialized_facade();
        facade
            .create_document(CreateDocumentRequest {
                name: Some("untouched".into()),
                width: 2,
                height: 2,
                background: Some([255, 255, 255, 255]),
            })
            .unwrap();
        let before = facade
            .render(RenderRequest {
                x: 0,
                y: 0,
                width: 1,
                height: 1,
            })
            .unwrap()
            .rgba8;

        facade.inspect_png(&rgba_png(5, 5)).unwrap();

        let after = facade
            .render(RenderRequest {
                x: 0,
                y: 0,
                width: 1,
                height: 1,
            })
            .unwrap()
            .rgba8;
        assert_eq!(before, after);
        assert_eq!(before, vec![255, 255, 255, 255]);
    }

    // --- decode: malformed and hostile input -------------------------------------------------

    #[test]
    fn inspect_png_rejects_input_without_a_png_signature() {
        let mut facade = initialized_facade();
        let error = facade.inspect_png(&[]).unwrap_err();
        assert_eq!(error.code, FacadeErrorCode::ImportFailed);
        assert!(error.message.contains("not a PNG"));

        let error = facade.inspect_png(b"\xff\xd8\xff\xe0not a png").unwrap_err();
        assert_eq!(error.code, FacadeErrorCode::ImportFailed);
        assert!(error.message.contains("not a PNG"));
    }

    #[test]
    fn inspect_png_rejects_truncated_streams_without_panicking() {
        let mut facade = initialized_facade();
        let valid = rgba_png(4, 4);
        let (idat_start, idat_end) = idat_chunk_span(&valid);

        for cut in [8usize, 20, idat_start, idat_start + 12, idat_end - 4] {
            let error = facade.inspect_png(&valid[..cut]).unwrap_err();
            assert_eq!(
                error.code,
                FacadeErrorCode::ImportFailed,
                "truncation at {cut} must be a structured error"
            );
        }
        // A failure must not poison the facade: the next valid call still works.
        assert_eq!(decode(&facade.inspect_png(&valid).unwrap())["width"], 4);
    }

    #[test]
    fn inspect_png_rejects_a_crc_mismatch() {
        let mut facade = initialized_facade();
        let mut corrupt = rgba_png(4, 4);
        let (_, idat_end) = idat_chunk_span(&corrupt);
        corrupt[idat_end - 1] ^= 0xFF; // last CRC byte of IDAT
        let error = facade.inspect_png(&corrupt).unwrap_err();
        assert_eq!(error.code, FacadeErrorCode::ImportFailed);
        assert!(
            error.message.contains("CRC"),
            "expected a checksum error, got {error:?}"
        );
    }

    #[test]
    fn inspect_png_rejects_unknown_colour_types_and_bit_depths() {
        let mut facade = initialized_facade();
        let valid = rgba_png(4, 4);

        let colour_type = patch_ihdr(&valid, |ihdr| ihdr[9] = 7);
        let error = facade.inspect_png(&colour_type).unwrap_err();
        assert_eq!(error.code, FacadeErrorCode::ImportFailed);
        assert!(error.message.contains("Invalid color type"));

        let bit_depth = patch_ihdr(&valid, |ihdr| {
            ihdr[8] = 3;
            ihdr[9] = 0;
        });
        let error = facade.inspect_png(&bit_depth).unwrap_err();
        assert_eq!(error.code, FacadeErrorCode::ImportFailed);
        assert!(error.message.contains("Invalid bit depth"));
    }

    #[test]
    fn inspect_png_rejects_a_declared_pixel_bomb_without_poisoning_the_facade() {
        let mut facade = initialized_facade();
        let bomb = patch_ihdr(&rgba_png(4, 4), |ihdr| {
            ihdr[0..4].copy_from_slice(&100_000u32.to_be_bytes());
            ihdr[4..8].copy_from_slice(&100_000u32.to_be_bytes());
        });
        let error = facade.inspect_png(&bomb).unwrap_err();
        assert_eq!(error.code, FacadeErrorCode::ImportFailed);
        assert!(
            error.message.contains("limit"),
            "expected a limit error, got {error:?}"
        );
        // No `aborted` instance state: the facade keeps serving requests.
        assert_eq!(decode(&facade.inspect_png(&rgba_png(1, 1)).unwrap())["height"], 1);
    }

    #[test]
    fn inspect_png_and_import_document_share_the_dimension_policy() {
        let mut facade = initialized_facade();
        let at_limit = rgba_png(MAX_DECODE_DIMENSION, 1);
        let over_limit = rgba_png(MAX_DECODE_DIMENSION + 1, 1);

        // At the boundary both ABI entry points accept.
        assert_eq!(
            decode(&facade.inspect_png(&at_limit).unwrap())["width"],
            MAX_DECODE_DIMENSION
        );
        assert_eq!(
            facade
                .import_document("at-limit.png", &at_limit)
                .unwrap()
                .kind,
            "documentImported"
        );

        // Past the boundary both refuse: the PNG import check must not accept a file that the
        // import ABI then rejects.
        let inspect_error = facade.inspect_png(&over_limit).unwrap_err();
        let import_error = facade.import_document("over-limit.png", &over_limit).unwrap_err();
        assert_eq!(inspect_error.code, FacadeErrorCode::ImportFailed);
        assert_eq!(import_error.code, FacadeErrorCode::ImportFailed);
        assert!(inspect_error.message.contains("limit"));
        assert!(import_error.message.contains("limit"));
    }

    #[test]
    fn inspect_png_keeps_a_tighter_allocation_budget_than_import_document() {
        // TODO(ABI proposal): the geometry policy now matches, but the allocation budget does not.
        // This check keeps `image`'s 512 MiB budget because the Playground calls it synchronously
        // on the main thread, while the import ABI follows the compatibility layer's large-document
        // budget (8 GiB on 64-bit, 2 GiB on 32-bit). A frame whose decoded size sits between the
        // two budgets is therefore refused by the check although the import ABI would accept it.
        let mut facade = initialized_facade();
        // 20000x7000 RGBA8 is 534 MiB decoded: over the check's budget, inside the import one.
        let declared = patch_ihdr(&rgba_png(2, 2), |ihdr| {
            ihdr[0..4].copy_from_slice(&20_000u32.to_be_bytes());
            ihdr[4..8].copy_from_slice(&7_000u32.to_be_bytes());
        });

        let inspect_error = facade.inspect_png(&declared).unwrap_err();
        assert_eq!(inspect_error.code, FacadeErrorCode::ImportFailed);
        assert!(
            inspect_error.message.contains("Memory limit exceeded"),
            "expected the check's allocation budget to reject, got {inspect_error:?}"
        );

        // The same bytes clear every import-side limit and only fail on the absent pixel data
        // ("Png: malformed data: IDAT or fDAT chunk does not have enough data for image"), which
        // is what makes this a budget asymmetry rather than a shared policy.
        let import_error = facade
            .import_document("declared.png", &declared)
            .unwrap_err();
        assert!(
            !import_error.message.contains("limit"),
            "the import ABI was expected to pass its own limit checks, got {import_error:?}"
        );
    }

    #[test]
    fn inspect_png_never_panics_on_mutated_input() {
        let mut facade = initialized_facade();
        let valid = rgba_png(4, 4);

        // Single-byte corruption across the header and chunk stream: every outcome must be a
        // value or a structured error, never a panic (a WASM panic would abort the instance).
        for index in 0..valid.len() {
            for mask in [0x01u8, 0x80, 0xFF] {
                let mut mutated = valid.clone();
                mutated[index] ^= mask;
                let _ = facade.inspect_png(&mutated);
            }
        }
        // Bit flips inside IHDR can declare absurd geometry; cover the extremes explicitly.
        for dimension in [0u32, 1, u32::MAX, 1 << 31] {
            let mutated = patch_ihdr(&valid, |ihdr| {
                ihdr[0..4].copy_from_slice(&dimension.to_be_bytes());
                ihdr[4..8].copy_from_slice(&dimension.to_be_bytes());
            });
            let _ = facade.inspect_png(&mutated);
        }
        assert_eq!(decode(&facade.inspect_png(&valid).unwrap())["width"], 4);
    }

    #[test]
    fn inspect_png_accepts_bytes_after_iend() {
        // Matches browser behaviour: trailing data after IEND is ignored rather than rejected.
        let mut facade = initialized_facade();
        let mut padded = rgba_png(4, 4);
        padded.extend_from_slice(b"trailing bytes");
        assert_eq!(decode(&facade.inspect_png(&padded).unwrap())["height"], 4);
    }

    #[test]
    fn apng_currently_decodes_the_base_frame_only() {
        // TODO(ABI proposal): an APNG reports one still frame and no warning. Frame count,
        // per-frame delay/blend/dispose metadata and a degradation warning all need new response
        // fields, so this test pins the current behaviour instead of a guarantee.
        let mut facade = initialized_facade();
        let base = image::RgbaImage::new(6, 2);
        let inspected = decode(&facade.inspect_png(&apng_png(&base)).unwrap());
        assert_eq!(inspected["width"], 6);
        assert_eq!(inspected["height"], 2);
    }

    // --- encode: source-bound export semantics ----------------------------------------------

    #[test]
    fn export_image_preserves_straight_alpha() {
        let mut facade = initialized_facade();
        let mut source = image::RgbaImage::new(2, 1);
        source.put_pixel(0, 0, image::Rgba([255, 0, 0, 128]));
        source.put_pixel(1, 0, image::Rgba([0, 255, 0, 0]));
        let encoded = facade
            .export_image("source.png", &encode_png(&image::DynamicImage::ImageRgba8(source)))
            .unwrap();

        assert!(encoded.starts_with(b"\x89PNG\r\n\x1a\n"));
        let decoded = image::load_from_memory(&encoded).unwrap().to_rgba8();
        // Straight (unassociated) alpha survives: colour is kept independent of coverage, so the
        // pipeline never silently premultiplies the editor's assets.
        assert_eq!(decoded.get_pixel(0, 0).0, [255, 0, 0, 128]);
        assert_eq!(decoded.get_pixel(1, 0).0, [0, 255, 0, 0]);
    }

    #[test]
    fn export_image_as_transcodes_to_jpeg_and_webp() {
        let mut facade = initialized_facade();
        let mut source = image::RgbaImage::new(4, 4);
        for pixel in source.pixels_mut() {
            *pixel = image::Rgba([200, 40, 20, 255]);
        }
        let png = encode_png(&image::DynamicImage::ImageRgba8(source));

        let png_out = facade
            .export_image_as("s.png", &png, "image/png", None)
            .unwrap();
        assert!(png_out.starts_with(b"\x89PNG\r\n\x1a\n"));

        let jpeg = facade
            .export_image_as("s.png", &png, "image/jpeg", Some(80.0))
            .unwrap();
        // JPEG 以 SOI 标记开头，且不再是 PNG 容器。
        assert!(jpeg.starts_with(&[0xFF, 0xD8]));
        assert!(!jpeg.starts_with(b"\x89PNG"));

        let webp = facade
            .export_image_as("s.png", &png, "image/webp", None)
            .unwrap();
        // WebP 容器：RIFF....WEBP
        assert!(webp.starts_with(b"RIFF"));
        assert_eq!(&webp[8..12], b"WEBP");
    }

    #[test]
    fn export_image_as_flattens_transparency_onto_white_for_jpeg() {
        let mut facade = initialized_facade();
        let mut source = image::RgbaImage::new(2, 1);
        // 完全透明与半透明各一像素：JPEG 没有 alpha，必须压到白底。
        source.put_pixel(0, 0, image::Rgba([0, 0, 0, 0]));
        source.put_pixel(1, 0, image::Rgba([0, 0, 0, 128]));
        let png = encode_png(&image::DynamicImage::ImageRgba8(source));

        let jpeg = facade
            .export_image_as("s.png", &png, "image/jpeg", Some(100.0))
            .unwrap();
        let decoded = image::load_from_memory_with_format(&jpeg, image::ImageFormat::Jpeg)
            .unwrap()
            .to_rgb8();
        // 全透明像素应是白色，而不是黑色——直接丢 alpha 通道会得到黑块。
        let transparent = decoded.get_pixel(0, 0).0;
        assert!(transparent[0] > 230, "expected white, got {transparent:?}");
    }

    #[test]
    fn export_image_as_honours_jpeg_quality() {
        let mut facade = initialized_facade();
        // 纯色画布对质量不敏感（DCT 系数几乎全零），必须用带噪声的内容才能看出差别。
        let mut source = image::RgbaImage::new(64, 64);
        let mut seed: u32 = 12345;
        for pixel in source.pixels_mut() {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            let v = (seed >> 24) as u8;
            *pixel = image::Rgba([v, v.wrapping_mul(3), v.wrapping_mul(7), 255]);
        }
        let png = encode_png(&image::DynamicImage::ImageRgba8(source));

        let high = facade
            .export_image_as("s.png", &png, "image/jpeg", Some(95.0))
            .unwrap();
        let low = facade
            .export_image_as("s.png", &png, "image/jpeg", Some(20.0))
            .unwrap();

        assert!(
            low.len() < high.len(),
            "quality 20 ({} bytes) should be smaller than quality 95 ({} bytes)",
            low.len(),
            high.len()
        );
    }

    #[test]
    fn export_image_as_webp_round_trips_geometry_and_pixels() {
        let mut facade = initialized_facade();
        let mut source = image::RgbaImage::new(8, 5);
        for (x, y, pixel) in source.enumerate_pixels_mut() {
            *pixel = image::Rgba([(x * 30) as u8, (y * 50) as u8, 90, 255]);
        }
        let png = encode_png(&image::DynamicImage::ImageRgba8(source.clone()));

        let webp = facade
            .export_image_as("s.png", &png, "image/webp", None)
            .unwrap();
        let decoded = image::load_from_memory_with_format(&webp, image::ImageFormat::WebP)
            .expect("webp should decode");
        // 只校验容器头是不够的：尺寸和像素才是"转码成功"的证据。
        assert_eq!(decoded.width(), 8);
        assert_eq!(decoded.height(), 5);
        assert_eq!(decoded.to_rgba8(), source);
    }

    #[test]
    fn export_image_as_jpeg_round_trips_geometry() {
        let mut facade = initialized_facade();
        let source = image::RgbaImage::from_pixel(9, 4, image::Rgba([10, 200, 30, 255]));
        let png = encode_png(&image::DynamicImage::ImageRgba8(source));

        let jpeg = facade
            .export_image_as("s.png", &png, "image/jpeg", Some(90.0))
            .unwrap();
        let decoded = image::load_from_memory_with_format(&jpeg, image::ImageFormat::Jpeg)
            .expect("jpeg should decode");
        assert_eq!(decoded.width(), 9);
        assert_eq!(decoded.height(), 4);
    }

    #[test]
    fn export_image_as_rejects_unknown_format() {
        let mut facade = initialized_facade();
        let source = image::DynamicImage::ImageRgba8(image::RgbaImage::new(2, 2));
        let err = facade
            .export_image_as("s.png", &encode_png(&source), "image/gif", None)
            .unwrap_err();
        assert!(err.to_string().contains("Unsupported export format"));
    }

    #[test]
    fn export_image_preserves_16_bit_depth() {
        let mut facade = initialized_facade();
        let encoded = facade
            .export_image("source.png", &gray_16_bit_png(&[0x1234, 0xABCD]))
            .unwrap();
        let decoded = image::load_from_memory(&encoded).unwrap();
        assert_eq!(decoded.color(), image::ColorType::L16);
        assert_eq!(decoded.to_luma16().into_raw(), vec![0x1234, 0xABCD]);
    }

    #[test]
    fn export_image_preserves_8_bit_geometry_and_pixels() {
        let mut facade = initialized_facade();
        let mut source = image::RgbaImage::new(3, 2);
        for (x, y, pixel) in source.enumerate_pixels_mut() {
            *pixel = image::Rgba([(x * 10) as u8, (y * 20) as u8, 7, 200]);
        }
        let encoded = facade
            .export_image("source.png", &encode_png(&image::DynamicImage::ImageRgba8(source.clone())))
            .unwrap();
        let decoded = image::load_from_memory(&encoded).unwrap().to_rgba8();
        assert_eq!(decoded.dimensions(), (3, 2));
        assert_eq!(decoded.into_raw(), source.into_raw());
    }

    #[test]
    fn export_image_is_capability_gated_to_png_input() {
        let mut facade = initialized_facade();
        let error = facade.export_image("source.png", &[]).unwrap_err();
        assert_eq!(error.code, FacadeErrorCode::InvalidDocument);

        let error = facade.export_image("source.png", b"not an image").unwrap_err();
        assert_eq!(error.code, FacadeErrorCode::ImportFailed);

        // A malformed PNG must not panic either.
        let error = facade
            .export_image("source.png", &rgba_png(4, 4)[..40])
            .unwrap_err();
        assert_eq!(error.code, FacadeErrorCode::ImportFailed);
    }

    #[test]
    fn export_document_writes_png_for_a_png_name() {
        let mut facade = initialized_facade();
        facade
            .create_document(CreateDocumentRequest {
                name: Some("doc".into()),
                width: 4,
                height: 4,
                background: None,
            })
            .unwrap();
        let bytes = facade.export_document("canvasforge-export.png").unwrap();
        assert!(bytes.starts_with(b"\x89PNG\r\n\x1a\n"));
    }

    // --- import: malformed PNG and the caller-supplied brush mask ---------------------------

    #[test]
    fn import_document_rejects_malformed_png() {
        let mut facade = initialized_facade();
        let valid = rgba_png(4, 4);
        let (_, idat_end) = idat_chunk_span(&valid);

        for bytes in [
            valid[..8].to_vec(),
            valid[..idat_end - 4].to_vec(),
            patch_ihdr(&valid, |ihdr| ihdr[9] = 7),
        ] {
            let error = facade.import_document("broken.png", &bytes).unwrap_err();
            assert_eq!(error.code, FacadeErrorCode::ImportFailed);
        }
        let error = facade.import_document("empty.png", &[]).unwrap_err();
        assert_eq!(error.code, FacadeErrorCode::InvalidDocument);
    }

    #[test]
    fn brush_rejects_an_oversize_original_mask_with_a_structured_error() {
        let mut facade = initialized_facade();
        let current = rgba_png(4, 4);
        let oversize = rgba_png(MAX_DECODE_DIMENSION + 1, 1);
        let error = facade
            .process_brush(
                "mask.png",
                &current,
                &oversize,
                json!({ "kind": "brush", "mode": "restore", "strokes": [] }),
            )
            .unwrap_err();
        // The oversize decode is refused before the input is decoded, so the failure is the shared
        // decode-limit error rather than a late dimension-mismatch message.
        assert_eq!(error.code, FacadeErrorCode::ImportFailed);
        assert!(
            error.message.contains("limit"),
            "expected a decode-limit error, got {error:?}"
        );
    }

    // --- pixel operations: recorded gaps ----------------------------------------------------

    #[test]
    fn filter_currently_downgrades_a_16_bit_source_to_8_bit() {
        // TODO(ABI proposal): `rasterize` preserves the 16-bit sample type while every pixel
        // operation round-trips through `DynamicImage::to_rgba8()`. Extending the eight pixel
        // operations to u16 (and reporting the output depth) is a behaviour change with new
        // fixtures, so this test pins the current downgrade for the audit.
        let mut facade = initialized_facade();
        let result = facade
            .process_image(
                "source.png",
                &gray_16_bit_png(&[0x1234, 0xABCD]),
                json!({ "kind": "filter", "filter": "grayscale" }),
            )
            .unwrap();
        let decoded = image::load_from_memory(&result).unwrap();
        assert_eq!(decoded.color(), image::ColorType::Rgba8);
        assert_eq!(decoded.to_luma8().into_raw(), vec![0x12, 0xAB]);

        // The source-bound export path keeps the depth, so the loss is specific to pixel ops.
        let preserved = facade
            .process_image(
                "source.png",
                &gray_16_bit_png(&[0x1234, 0xABCD]),
                json!({ "kind": "rasterize" }),
            )
            .unwrap();
        assert_eq!(
            image::load_from_memory(&preserved).unwrap().color(),
            image::ColorType::L16
        );
    }

    #[test]
    fn export_document_currently_encodes_the_format_named_by_the_extension() {
        // TODO(ABI proposal): the documented first codec contract is PNG-only and expects a
        // capability error for anything else, but `export_document` derives the format from the
        // name, so a JPEG/WebP name silently produces that format. The source-bound
        // `export_image` path and the TS backend are already PNG-gated.
        let mut facade = initialized_facade();
        facade
            .create_document(CreateDocumentRequest {
                name: Some("doc".into()),
                width: 4,
                height: 4,
                background: None,
            })
            .unwrap();
        let bytes = facade.export_document("canvasforge-export.jpeg").unwrap();
        assert_eq!(&bytes[..3], &[0xFF, 0xD8, 0xFF]);
    }

    // --- caller-supplied mask bytes: process_mask / process_decontaminate / guided matting ---

    /// The three ABI entry points that take a `mask: Vec<u8>` straight from the host
    /// (`wasm.rs:100`, `:118`, `:136`).
    const MASK_OPERATIONS: [&str; 3] = ["mask", "decontaminate", "guided-matting"];

    fn rgba_png_with(width: u32, height: u32, pixels: &[(u32, u32, [u8; 4])]) -> Vec<u8> {
        let mut image = image::RgbaImage::new(width, height);
        for (x, y, value) in pixels {
            image.put_pixel(*x, *y, image::Rgba(*value));
        }
        encode_png(&image::DynamicImage::ImageRgba8(image))
    }

    fn mask_operation(kind: &str) -> serde_json::Value {
        match kind {
            "mask" => json!({ "kind": "mask", "mode": "alpha", "inverted": false }),
            "decontaminate" => {
                json!({ "kind": "decontaminate-color", "backgroundColor": "#ffffff", "strength": 1 })
            }
            _ => json!({
                "kind": "guided-matting",
                "roi": { "x": 0, "y": 0, "width": 3, "height": 1 },
                "unknownBandRadius": 1,
            }),
        }
    }

    /// A 3x1 source and a same-sized alpha mask that all three operations accept.
    fn source_and_mask() -> (Vec<u8>, Vec<u8>) {
        let source = rgba_png_with(
            3,
            1,
            &[
                (0, 0, [255, 0, 0, 255]),
                (1, 0, [0, 255, 0, 255]),
                (2, 0, [0, 0, 255, 255]),
            ],
        );
        let mask = rgba_png_with(
            3,
            1,
            &[
                (0, 0, [255, 255, 255, 255]),
                (1, 0, [255, 255, 255, 128]),
                (2, 0, [255, 255, 255, 0]),
            ],
        );
        (source, mask)
    }

    fn run_mask_operation(
        facade: &mut Facade,
        kind: &str,
        source: &[u8],
        mask: &[u8],
    ) -> Result<Vec<u8>, FacadeError> {
        let operation = mask_operation(kind);
        match kind {
            "mask" => facade.process_mask("source.png", source, mask, operation),
            "decontaminate" => facade.process_decontaminate("source.png", source, mask, operation),
            _ => facade.process_guided_matting("source.png", source, mask, operation),
        }
    }

    /// An oversize mask must be refused by the shared decode policy, for the same reason the
    /// document import ABI refuses the identical bytes.
    fn assert_mask_decode_matches_import_policy(kind: &str) {
        let mut facade = initialized_facade();
        let (source, _) = source_and_mask();
        let oversize = rgba_png(MAX_DECODE_DIMENSION + 1, 1);

        let mask_error = run_mask_operation(&mut facade, kind, &source, &oversize).unwrap_err();
        assert_eq!(mask_error.code, FacadeErrorCode::ImportFailed, "{kind}");
        assert!(
            mask_error.message.contains("limit"),
            "{kind} must fail on the shared decode limit, got {mask_error:?}"
        );

        let import_error = facade.import_document("mask.png", &oversize).unwrap_err();
        assert_eq!(import_error.code, FacadeErrorCode::ImportFailed, "{kind}");
        assert!(
            import_error.message.contains("limit"),
            "{kind} import must fail on the same limit, got {import_error:?}"
        );
    }

    #[test]
    fn process_mask_rejects_an_oversize_mask() {
        assert_mask_decode_matches_import_policy("mask");
    }

    #[test]
    fn process_decontaminate_rejects_an_oversize_mask() {
        assert_mask_decode_matches_import_policy("decontaminate");
    }

    #[test]
    fn process_guided_matting_rejects_an_oversize_mask() {
        assert_mask_decode_matches_import_policy("guided-matting");
    }

    #[test]
    fn mask_operations_reject_a_corrupt_mask_with_a_structured_error() {
        for kind in MASK_OPERATIONS {
            let mut facade = initialized_facade();
            let (source, valid_mask) = source_and_mask();
            let (idat_start, _) = idat_chunk_span(&valid_mask);

            for corrupt in [
                valid_mask[..8].to_vec(),          // signature only
                valid_mask[..idat_start].to_vec(), // header without pixel data
                b"not an image".to_vec(),
                patch_ihdr(&valid_mask, |ihdr| ihdr[9] = 7),
            ] {
                let error = run_mask_operation(&mut facade, kind, &source, &corrupt).unwrap_err();
                assert_eq!(
                    error.code,
                    FacadeErrorCode::ImportFailed,
                    "{kind} must report a structured decode failure"
                );
            }

            // An empty mask is refused by the operation's own argument check, before decoding.
            let error = run_mask_operation(&mut facade, kind, &source, &[]).unwrap_err();
            assert_eq!(error.code, FacadeErrorCode::InvalidDocument, "{kind}");
        }
    }

    #[test]
    fn mask_operations_keep_serving_after_a_rejected_mask() {
        for kind in MASK_OPERATIONS {
            let mut facade = initialized_facade();
            let (source, valid_mask) = source_and_mask();

            let _ = run_mask_operation(
                &mut facade,
                kind,
                &source,
                &rgba_png(MAX_DECODE_DIMENSION + 1, 1),
            )
            .unwrap_err();
            let _ = run_mask_operation(&mut facade, kind, &source, &valid_mask[..8]).unwrap_err();

            // No `aborted` instance state: the next well-formed request still succeeds.
            let result = run_mask_operation(&mut facade, kind, &source, &valid_mask).unwrap();
            assert!(
                result.starts_with(b"\x89PNG\r\n\x1a\n"),
                "{kind} must still return a PNG after the rejected masks"
            );
        }
    }

    // --- brush restore: the crate's only `expect` -------------------------------------------

    #[test]
    fn brush_restore_without_an_original_mask_is_refused_before_the_panic_point() {
        // `process_image_with_original` guards `kind == "brush" && mode == "restore"
        // && original.is_none()` before the brush arm, and `process_image` is the only ABI entry
        // that can reach that arm without an original (`process_brush` always passes one). The
        // stroke list and radius below are shaped so that, without the guard, execution would
        // reach the restore branch and its `expect`; the guard is what makes it unreachable.
        let mut facade = initialized_facade();
        let mask = rgba_png(2, 1);
        let error = facade
            .process_image(
                "mask.png",
                &mask,
                json!({
                    "kind": "brush",
                    "mode": "restore",
                    "strokes": [{ "x": 0.5, "y": 0.5, "radius": 1.0, "opacity": 1.0, "hardness": 1.0 }]
                }),
            )
            .unwrap_err();
        assert_eq!(error.code, FacadeErrorCode::InvalidDocument);
        assert!(
            error.message.contains("Restore brush requires an original mask"),
            "expected the restore guard to fire, got {error:?}"
        );
    }

    #[test]
    fn brush_restore_with_an_original_mask_uses_the_original_coverage() {
        // The complementary direction: with an original the `expect` holds and the restored alpha
        // follows the original coverage, so the guard is the only thing keeping it unreachable.
        let mut facade = initialized_facade();
        let current = rgba_png_with(2, 1, &[(0, 0, [0, 0, 0, 0]), (1, 0, [0, 0, 0, 0])]);
        let original = rgba_png_with(2, 1, &[(0, 0, [0, 0, 0, 200]), (1, 0, [0, 0, 0, 200])]);
        let result = facade
            .process_brush(
                "mask.png",
                &current,
                &original,
                json!({
                    "kind": "brush",
                    "mode": "restore",
                    "strokes": [{ "x": 0.5, "y": 0.5, "radius": 1.0, "opacity": 1.0, "hardness": 1.0 }]
                }),
            )
            .unwrap();
        let pixels = image::load_from_memory(&result).unwrap().to_rgba8();
        assert_eq!(pixels.get_pixel(0, 0).0[3], 200);
        assert_eq!(pixels.get_pixel(1, 0).0[3], 0);
    }

    #[test]
    fn brush_abi_permutations_never_panic() {
        let mut facade = initialized_facade();
        let mask = rgba_png(2, 2);
        let stroke_sets = [
            json!([]),
            json!([{ "x": 0.5, "y": 0.5, "radius": 1.0 }]),
            json!([{ "x": -1.0e12, "y": 1.0e12, "radius": 1.0e12, "opacity": 5.0, "hardness": -3.0, "pressure": 9.0 }]),
            json!("not an array"),
            json!(null),
        ];
        for mode in ["paint", "erase", "restore", "refine", "unsupported"] {
            for strokes in &stroke_sets {
                let operation = json!({ "kind": "brush", "mode": mode, "strokes": strokes });
                let _ = facade.process_image("mask.png", &mask, operation.clone());
                let _ = facade.process_brush("mask.png", &mask, &mask, operation.clone());
                // A missing or empty original is refused by the argument check, not by a panic.
                let _ = facade.process_brush("mask.png", &mask, &[], operation.clone());
                let _ = facade.process_brush("mask.png", &[], &mask, operation);
            }
        }
        assert!(facade
            .process_image("mask.png", &mask, json!({ "kind": "rasterize" }))
            .is_ok());
    }

}
