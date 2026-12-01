use wasm_bindgen::prelude::*;

use crate::{Facade, FacadeError};

/// Thin JavaScript ABI. All editor semantics remain in the Rust Facade and its JSON protocol.
/// VIDEO-01：帧序列 → APNG 编码（free function）。
#[wasm_bindgen]
pub fn apng_encode(request: String) -> String {
    crate::apng_encode::apng_encode_json(&request)
}

/// E6-APNG-04：APNG 导出（free function）。
#[wasm_bindgen]
pub fn apng_export(bytes: Vec<u8>, options: String) -> String {
    crate::apng_export::apng_export_json(&bytes, &options)
}

/// E6-APNG-03：APNG 帧批量 Trim（free function）。
#[wasm_bindgen]
pub fn apng_trim(bytes: Vec<u8>, options: String) -> String {
    crate::apng_trim::apng_trim_json(&bytes, &options)
}

/// APNG-D73-01：参考帧固定锚点对齐（free function）。
#[wasm_bindgen]
pub fn apng_align(bytes: Vec<u8>, options: String) -> String {
    crate::apng_align::apng_align_json(&bytes, &options)
}

/// E6-APNG-02：APNG 帧解码/合成（free function）。
#[wasm_bindgen]
pub fn apng_frames(bytes: Vec<u8>) -> String {
    crate::apng_frames::apng_frames_json(&bytes)
}

/// E6-APNG-01：APNG 容器/帧信息（free function）。
#[wasm_bindgen]
pub fn apng_info(bytes: Vec<u8>) -> String {
    crate::apng::apng_info_json(&bytes)
}

/// WARP-03：规则网格局部重采样（free function，返回结构化 JSON）。
///
/// 请求字段：`sourceBase64` / `sourceBytes`、可选 `maskBase64` / `maskBytes`、`grid`、
/// 可选 `boundaryMode`（只有 `"clamp"`）；响应 `bytesBase64` 为变形后 PNG。
#[wasm_bindgen]
pub fn local_warp(request: String) -> String {
    crate::local_warp::warp_png_json(&request)
}

/// WARP-03：规则网格局部重采样 → RGBA8（free function，供 Native/WASM 逐像素对拍）。
#[wasm_bindgen]
pub fn local_warp_rgba(request: String) -> String {
    crate::local_warp::warp_rgba_json(&request)
}

/// WARP-03：Warp 能力描述（算法版本 / 协议版本 / 边界模式 / 错误码）。
#[wasm_bindgen]
pub fn local_warp_capabilities() -> String {
    crate::local_warp::local_warp_capabilities_json()
}

/// TEX-01：对象贴图合成（free function，返回结构化 JSON）。
///
/// 请求字段：`subjectBase64`、`textureBase64`、可选 `maskBase64`、`request`（几何/不透明度/混合模式）。
/// 响应 `bytesBase64` 为合成后的 PNG。
#[wasm_bindgen]
pub fn texture_compose(request: String) -> String {
    crate::texture::compose_texture_json(&request)
}

/// TEX-01：**裸 RGBA** 贴图合成（free function，返回结构化 JSON）。
///
/// 与 `texture_compose` 的区别：主体/纹理/遮挡都以已解码的 RGBA8 传入，响应也是 RGBA8，
/// **完全跳过 PNG 编解码**。实时预览走这条入口（PNG 编解码是预览的主要开销）。
#[wasm_bindgen]
pub fn texture_compose_rgba(request: String) -> String {
    crate::texture::compose_texture_rgba_json(&request)
}

/// TEX-01：贴图能力描述（算法版本 / 协议版本 / 投影与混合模式 / 错误码）。
#[wasm_bindgen]
pub fn texture_capabilities() -> String {
    crate::texture::texture_capabilities_json()
}

/// E5-METADATA-04：PNG 元数据写回（free function）。
#[wasm_bindgen]
pub fn png_set_metadata(bytes: Vec<u8>, edits: String) -> String {
    crate::png_write::png_set_metadata_json(&bytes, &edits)
}

/// E5-METADATA-02：PNG/JPEG + Exif/TIFF 统一元信息（free function）。
#[wasm_bindgen]
pub fn image_metadata(bytes: Vec<u8>) -> String {
    crate::image_meta::image_metadata_json(&bytes)
}

/// E5-PNGMETA-01：PNG chunk/CRC/元信息（free function，供 project/test ABI）。
#[wasm_bindgen]
pub fn png_metadata(bytes: Vec<u8>) -> String {
    crate::png_meta::png_metadata_json(&bytes)
}

/// E5-PNGTRIM-01：按 Alpha 透明边界裁切 PNG（返回结构化 JSON，含 bounds/原始尺寸/empty/字节）。
#[wasm_bindgen]
pub fn trim_png_bounds(bytes: Vec<u8>, threshold: u8, padding: u32) -> String {
    crate::trim_png::trim_png_bounds_json(&bytes, threshold, padding)
}

/// CANVASFORGE-STREAM-01：会话式打包（begin → add_asset/add_entry → finish/cancel）。
#[wasm_bindgen]
pub fn pack_begin(request: String) -> String {
    crate::project_io::stream::pack_begin_json(&request)
}

#[wasm_bindgen]
pub fn pack_add_asset(session_id: u32, path: String, bytes: Vec<u8>) -> String {
    crate::project_io::stream::pack_add_asset(session_id, &path, &bytes)
}

#[wasm_bindgen]
pub fn pack_add_entry(session_id: u32, path: String, kind: String, bytes: Vec<u8>) -> String {
    crate::project_io::stream::pack_add_entry(session_id, &path, &kind, &bytes)
}

#[wasm_bindgen]
pub fn pack_finish(session_id: u32) -> Result<Vec<u8>, JsValue> {
    crate::project_io::stream::pack_finish(session_id).map_err(|error| JsValue::from_str(&error))
}

/// CANVASFORGE-OPFS-01：drain 自上次 drain 后的 ZIP 字节；finish_drained 返回剩余尾部。
#[wasm_bindgen]
pub fn pack_drain(session_id: u32) -> Result<Vec<u8>, JsValue> {
    crate::project_io::stream::pack_drain(session_id).map_err(|error| JsValue::from_str(&error))
}

#[wasm_bindgen]
pub fn pack_finish_drained(session_id: u32) -> Result<Vec<u8>, JsValue> {
    crate::project_io::stream::pack_finish_drained(session_id).map_err(|error| JsValue::from_str(&error))
}

#[wasm_bindgen]
pub fn pack_cancel(session_id: u32) -> String {
    crate::project_io::stream::pack_cancel(session_id)
}

/// E4-CANVASFORGE-01：`.canvasforge` 打包（JSON 请求 → ZIP 兼容容器字节）。
/// 失败时返回结构化 JSON 错误字符串（`{"ok":false,"error":{...},...}`）。
#[wasm_bindgen]
pub fn pack_project(request: String) -> Result<Vec<u8>, JsValue> {
    crate::project_io::pack_project_json(&request).map_err(|error| JsValue::from_str(&error))
}

/// E4-CANVASFORGE-01：`.canvasforge` 解包（容器字节 → 结构化 JSON 响应，成功/失败均返回 JSON）。
#[wasm_bindgen]
pub fn unpack_project(bytes: Vec<u8>) -> String {
    crate::project_io::unpack_project_json(&bytes)
}

#[wasm_bindgen]
pub struct WasmFacade {
    inner: Facade,
}

#[wasm_bindgen]
impl WasmFacade {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self {
            inner: Facade::new(),
        }
    }

    pub fn init(&mut self) -> Result<String, JsValue> {
        self.inner.init().and_then(serialize).map_err(to_js_error)
    }

    pub fn request(&mut self, request: String) -> Result<String, JsValue> {
        self.inner.handle_json(&request).map_err(to_js_error)
    }

    pub fn import_document(&mut self, name: String, bytes: Vec<u8>) -> Result<String, JsValue> {
        self.inner
            .import_document(&name, &bytes)
            .and_then(serialize)
            .map_err(to_js_error)
    }

    pub fn inspect_png(&mut self, bytes: Vec<u8>) -> Result<String, JsValue> {
        self.inner.inspect_png(&bytes).map_err(to_js_error)
    }

    pub fn place_image(
        &mut self,
        name: String,
        bytes: Vec<u8>,
        params: String,
    ) -> Result<String, JsValue> {
        let params = serde_json::from_str(&params).map_err(|error| {
            to_js_error(FacadeError::new(
                crate::FacadeErrorCode::InvalidJson,
                error.to_string(),
            ))
        })?;
        self.inner
            .place_image(&name, &bytes, params)
            .and_then(serialize)
            .map_err(to_js_error)
    }

    pub fn export_document(&mut self, name: String) -> Result<Vec<u8>, JsValue> {
        self.inner.export_document(&name).map_err(to_js_error)
    }

    pub fn export_image(&mut self, name: String, bytes: Vec<u8>) -> Result<Vec<u8>, JsValue> {
        self.inner.export_image(&name, &bytes).map_err(to_js_error)
    }

    /// 转码导出：`format` 为 MIME，`quality` 仅对 JPEG 生效。
    #[wasm_bindgen(js_name = export_image_as)]
    pub fn export_image_as(
        &mut self,
        name: String,
        bytes: Vec<u8>,
        format: String,
        quality: Option<f32>,
    ) -> Result<Vec<u8>, JsValue> {
        self.inner
            .export_image_as(&name, &bytes, &format, quality)
            .map_err(to_js_error)
    }

    pub fn process_image(
        &mut self,
        name: String,
        bytes: Vec<u8>,
        operation: String,
    ) -> Result<Vec<u8>, JsValue> {
        let operation = serde_json::from_str(&operation).map_err(|error| {
            to_js_error(FacadeError::new(
                crate::FacadeErrorCode::InvalidJson,
                error.to_string(),
            ))
        })?;
        self.inner
            .process_image(&name, &bytes, operation)
            .map_err(to_js_error)
    }

    pub fn process_brush(
        &mut self,
        name: String,
        current: Vec<u8>,
        original: Vec<u8>,
        operation: String,
    ) -> Result<Vec<u8>, JsValue> {
        let operation = serde_json::from_str(&operation).map_err(|error| {
            to_js_error(FacadeError::new(
                crate::FacadeErrorCode::InvalidJson,
                error.to_string(),
            ))
        })?;
        self.inner
            .process_brush(&name, &current, &original, operation)
            .map_err(to_js_error)
    }

    /// CUT-07-MASKFILTER-01：掩版模糊（半径 clamp 0–64 像素）。
    pub fn blur_mask(&mut self, bytes: Vec<u8>, radius_px: f64) -> Result<Vec<u8>, JsValue> {
        self.inner.blur_mask(&bytes, radius_px).map_err(to_js_error)
    }

    /// CUT-07-MASKFILTER-01：掩版锐化（unsharp mask；amount clamp 0–3，radius clamp 0–64）。
    pub fn sharpen_mask(&mut self, bytes: Vec<u8>, amount: f64, radius_px: f64) -> Result<Vec<u8>, JsValue> {
        self.inner.sharpen_mask(&bytes, amount, radius_px).map_err(to_js_error)
    }

    pub fn process_mask(
        &mut self,
        name: String,
        source: Vec<u8>,
        mask: Vec<u8>,
        operation: String,
    ) -> Result<Vec<u8>, JsValue> {
        let operation = serde_json::from_str(&operation).map_err(|error| {
            to_js_error(FacadeError::new(
                crate::FacadeErrorCode::InvalidJson,
                error.to_string(),
            ))
        })?;
        self.inner
            .process_mask(&name, &source, &mask, operation)
            .map_err(to_js_error)
    }

    pub fn process_decontaminate(
        &mut self,
        name: String,
        source: Vec<u8>,
        mask: Vec<u8>,
        operation: String,
    ) -> Result<Vec<u8>, JsValue> {
        let operation = serde_json::from_str(&operation).map_err(|error| {
            to_js_error(FacadeError::new(
                crate::FacadeErrorCode::InvalidJson,
                error.to_string(),
            ))
        })?;
        self.inner
            .process_decontaminate(&name, &source, &mask, operation)
            .map_err(to_js_error)
    }

    pub fn process_guided_matting(
        &mut self,
        name: String,
        source: Vec<u8>,
        mask: Vec<u8>,
        operation: String,
    ) -> Result<Vec<u8>, JsValue> {
        let operation = serde_json::from_str(&operation).map_err(|error| {
            to_js_error(FacadeError::new(
                crate::FacadeErrorCode::InvalidJson,
                error.to_string(),
            ))
        })?;
        self.inner
            .process_guided_matting(&name, &source, &mask, operation)
            .map_err(to_js_error)
    }

    /// VIDEO-05：流式 APNG 编码会话。
    pub fn apng_encode_begin(&self, request: String) -> String {
        crate::apng_encode::apng_encode_begin_json(&request)
    }

    pub fn apng_encode_add_frame(&self, request: String) -> String {
        crate::apng_encode::apng_encode_add_frame_json(&request)
    }

    pub fn apng_encode_finish(&self, request: String) -> String {
        crate::apng_encode::apng_encode_finish_json(&request)
    }

    pub fn apng_encode_cancel(&self, request: String) -> String {
        crate::apng_encode::apng_encode_cancel_json(&request)
    }

    /// VIDEO-01：帧序列 → APNG 编码（结构化 JSON）。
    pub fn apng_encode(&self, request: String) -> String {
        crate::apng_encode::apng_encode_json(&request)
    }

    /// E6-APNG-04：APNG 导出（loop 参数，结构化 JSON）。
    pub fn apng_export(&self, bytes: Vec<u8>, options: String) -> String {
        crate::apng_export::apng_export_json(&bytes, &options)
    }

    /// E6-APNG-03：APNG 帧批量 Trim（统一画布/锚点，结构化 JSON）。
    pub fn apng_trim(&self, bytes: Vec<u8>, options: String) -> String {
        crate::apng_trim::apng_trim_json(&bytes, &options)
    }

    /// APNG-D73-01：参考帧固定锚点对齐（结构化 JSON）。
    pub fn apng_align(&self, bytes: Vec<u8>, options: String) -> String {
        crate::apng_align::apng_align_json(&bytes, &options)
    }

    /// E6-APNG-02：APNG 帧解码/合成（结构化 JSON + 每帧 PNG base64）。
    pub fn apng_frames(&self, bytes: Vec<u8>) -> String {
        crate::apng_frames::apng_frames_json(&bytes)
    }

    /// E6-APNG-01：APNG 容器/帧信息（结构化 JSON）。
    pub fn apng_info(&self, bytes: Vec<u8>) -> String {
        crate::apng::apng_info_json(&bytes)
    }

    /// E5-METADATA-04：PNG 元数据写回（tEXt/gAMA/pHYs，结构化 JSON）。
    pub fn png_set_metadata(&self, bytes: Vec<u8>, edits: String) -> String {
        crate::png_write::png_set_metadata_json(&bytes, &edits)
    }

    /// E5-METADATA-02：PNG/JPEG + Exif/TIFF 统一元信息（结构化 JSON）。
    pub fn image_metadata(&self, bytes: Vec<u8>) -> String {
        crate::image_meta::image_metadata_json(&bytes)
    }

    /// E5-PNGMETA-01：PNG chunk/CRC/元信息（返回结构化 JSON）。
    pub fn png_metadata(&self, bytes: Vec<u8>) -> String {
        crate::png_meta::png_metadata_json(&bytes)
    }

    /// E5-PNGTRIM-01：按 Alpha 透明边界裁切 PNG（实例方法，便于现有 bridge/loader 调用）。
    pub fn trim_png_bounds(&self, bytes: Vec<u8>, threshold: u8, padding: u32) -> String {
        crate::trim_png::trim_png_bounds_json(&bytes, threshold, padding)
    }

    pub fn dispose(&mut self) {
        self.inner.dispose();
    }
}

fn serialize<T: serde::Serialize>(value: T) -> Result<String, FacadeError> {
    serde_json::to_string(&value)
        .map_err(|error| FacadeError::new(crate::FacadeErrorCode::Serialization, error.to_string()))
}

fn to_js_error(error: FacadeError) -> JsValue {
    match serde_json::to_string(&error) {
        Ok(value) => JsValue::from_str(&value),
        Err(_) => JsValue::from_str(
            "{\"code\":\"SERIALIZATION\",\"message\":\"Rust/WASM processor facade error\"}",
        ),
    }
}
