//! E4-CANVASFORGE-01：`.canvasforge` v1 容器的 Rust 权威读写实现。
//!
//! 物理格式为 ZIP 兼容容器（RFC §2 / Q2 默认）：PNG 等已压缩资源 store，JSON 条目 deflate。
//! 对外只暴露结构化 pack/unpack（JSON 请求/响应），UI/Core 不依赖 ZIP 细节。
//! WASM ABI 见 `wasm.rs` 的 `pack_project` / `unpack_project` 自由函数。

use std::collections::HashSet;
use std::io::{Cursor, Read, Seek, Write};

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

pub mod stream;

// ---------------------------------------------------------------------------
// 常量（容器布局 / 安全阈值 / 版本）
// ---------------------------------------------------------------------------

pub const CONTAINER_VERSION: u32 = 1;
pub const SUPPORTED_DOCUMENT_SCHEMA_VERSION: u32 = 1;
pub const FORMAT_ID: &str = "canvasforge";
pub const MANIFEST_ENTRY: &str = "manifest.json";
pub const DOCUMENT_ENTRY: &str = "document.json";
pub const PREVIEW_ENTRY: &str = "preview.png";
pub const THUMBNAIL_ENTRY: &str = "thumbnail.png";
pub const DEFAULT_GENERATOR: &str = "@canvasforge/editor";
pub const DEFAULT_TIMESTAMP: &str = "1970-01-01T00:00:00Z";

/// 安全阈值：条目数、单条目解压大小、总解压大小、JSON 条目大小。
pub const MAX_ENTRY_COUNT: usize = 4096;
pub const MAX_ENTRY_UNCOMPRESSED_BYTES: u64 = 64 * 1024 * 1024;
pub const MAX_TOTAL_UNCOMPRESSED_BYTES: u64 = 256 * 1024 * 1024;
pub const MAX_JSON_ENTRY_BYTES: u64 = 8 * 1024 * 1024;
pub const MAX_PATH_DEPTH: usize = 32;

// ---------------------------------------------------------------------------
// 错误模型（RFC §3；错误码冻结在该枚举，禁止用字符串临时错误码）
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ProjectIoErrorCode {
    ContainerCorrupt,
    #[serde(rename = "INVALID_MANIFEST")]
    InvalidManifest,
    #[serde(rename = "INVALID_DOCUMENT")]
    InvalidDocument,
    #[serde(rename = "FUTURE_CONTAINER_VERSION")]
    FutureContainerVersion,
    #[serde(rename = "MIGRATION_REQUIRED")]
    MigrationRequired,
    #[serde(rename = "MIGRATION_FAILED")]
    MigrationFailed,
    #[serde(rename = "UNSAFE_ENTRY")]
    UnsafeEntry,
    #[serde(rename = "MISSING_ASSET")]
    MissingAsset,
    #[serde(rename = "CHECKSUM_MISMATCH")]
    ChecksumMismatch,
    #[serde(rename = "ASSET_SIZE_MISMATCH")]
    AssetSizeMismatch,
    #[serde(rename = "PREVIEW_REVISION_MISMATCH")]
    PreviewRevisionMismatch,
    #[serde(rename = "UNKNOWN_CRITICAL_EXTENSION")]
    UnknownCriticalExtension,
    #[serde(rename = "DUPLICATE_ASSET_ID")]
    DuplicateAssetId,
    #[serde(rename = "UNSUPPORTED_SAMPLE_TYPE")]
    UnsupportedSampleType,
    #[serde(rename = "PREVIEW_INVALID")]
    PreviewInvalid,
    #[serde(rename = "MIGRATED_MASK_ALPHA_MODE")]
    MigratedMaskAlphaMode,
    #[serde(rename = "MIGRATED_ASSET_CHECKSUM")]
    MigratedAssetChecksum,
    #[serde(rename = "MIGRATED_ASSET_SAMPLE_TYPE")]
    MigratedAssetSampleType,
    #[serde(rename = "SOURCE_REVISION_UNKNOWN")]
    SourceRevisionUnknown,
    #[serde(rename = "PLUGIN_DATA_UNREADABLE")]
    PluginDataUnreadable,
}

impl ProjectIoErrorCode {
    fn category(self) -> ProjectIoErrorCategory {
        use ProjectIoErrorCategory::*;
        match self {
            Self::ContainerCorrupt => Container,
            Self::InvalidManifest | Self::InvalidDocument | Self::UnsafeEntry => Structure,
            Self::FutureContainerVersion | Self::MigrationRequired | Self::MigrationFailed => Version,
            Self::MissingAsset | Self::PluginDataUnreadable | Self::UnsupportedSampleType => Resource,
            Self::ChecksumMismatch | Self::AssetSizeMismatch | Self::PreviewRevisionMismatch | Self::PreviewInvalid => Integrity,
            Self::UnknownCriticalExtension => Plugin,
            Self::DuplicateAssetId => Structure,
            Self::MigratedMaskAlphaMode | Self::MigratedAssetChecksum | Self::MigratedAssetSampleType | Self::SourceRevisionUnknown => Version,
        }
    }

    fn severity(self) -> ProjectIoErrorSeverity {
        use ProjectIoErrorSeverity::*;
        match self {
            Self::MissingAsset | Self::ChecksumMismatch | Self::AssetSizeMismatch => Error,
            Self::PreviewRevisionMismatch | Self::UnsupportedSampleType | Self::PreviewInvalid => Warning,
            Self::MigratedMaskAlphaMode | Self::MigratedAssetChecksum | Self::MigratedAssetSampleType | Self::SourceRevisionUnknown => Warning,
            _ => Fatal,
        }
    }

    fn recoverable(self) -> bool {
        !matches!(self, Self::ContainerCorrupt | Self::InvalidManifest | Self::InvalidDocument | Self::UnsafeEntry)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProjectIoErrorCategory {
    Container,
    Version,
    Structure,
    Integrity,
    Resource,
    Plugin,
    Io,
    Capability,
    Internal,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProjectIoErrorSeverity {
    Fatal,
    Error,
    Warning,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ProjectIoRecoveryMode {
    None,
    PreviewOnly,
    ReadOnly,
    Partial,
    Normal,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectIoIssue {
    pub code: ProjectIoErrorCode,
    pub category: ProjectIoErrorCategory,
    pub severity: ProjectIoErrorSeverity,
    pub recoverable: bool,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub entry_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub asset_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<Value>,
}

impl ProjectIoIssue {
    fn new(code: ProjectIoErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            category: code.category(),
            severity: code.severity(),
            recoverable: code.recoverable(),
            message: message.into(),
            entry_path: None,
            asset_id: None,
            details: None,
        }
    }

    fn entry(mut self, path: impl Into<String>) -> Self {
        self.entry_path = Some(path.into());
        self
    }

    fn asset(mut self, asset_id: impl Into<String>) -> Self {
        self.asset_id = Some(asset_id.into());
        self
    }

    fn details(mut self, details: Value) -> Self {
        self.details = Some(details);
        self
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectIoRecovery {
    pub mode: ProjectIoRecoveryMode,
    pub opened: bool,
    pub editable: bool,
    pub writable: bool,
    #[serde(default)]
    pub usable_assets: Vec<String>,
    #[serde(default)]
    pub blocked_assets: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectIoErrorResponse {
    pub ok: bool,
    pub error: ProjectIoIssue,
    pub recovery: ProjectIoRecovery,
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    pub diagnostics: Vec<ProjectIoIssue>,
    /// 致命错误时若 preview 可解码，返回其字节供只读预览恢复（base64）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview: Option<EntryPayload>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EntryPayload {
    pub bytes_base64: String,
    pub mime_type: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stale: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub valid: Option<bool>,
}

#[derive(Debug)]
pub(crate) struct Fatal {
    error: ProjectIoIssue,
    diagnostics: Vec<ProjectIoIssue>,
    preview: Option<EntryPayload>,
    mode: ProjectIoRecoveryMode,
}

fn fatal_issue(code: ProjectIoErrorCode, message: impl Into<String>) -> Fatal {
    Fatal::new(ProjectIoIssue::new(code, message))
}

impl Fatal {
    fn entry(mut self, path: impl Into<String>) -> Self {
        self.error.entry_path = Some(path.into());
        self
    }

    fn new(error: ProjectIoIssue) -> Self {
        let mode = if error.recoverable {
            ProjectIoRecoveryMode::None
        } else {
            ProjectIoRecoveryMode::None
        };
        Self { error, diagnostics: Vec::new(), preview: None, mode }
    }

    fn with_preview(mut self, preview: Option<EntryPayload>) -> Self {
        if preview.is_some() {
            self.mode = ProjectIoRecoveryMode::PreviewOnly;
        }
        self.preview = preview;
        self
    }

    fn into_response(self) -> ProjectIoErrorResponse {
        ProjectIoErrorResponse {
            ok: false,
            error: self.error,
            recovery: ProjectIoRecovery {
                mode: self.mode,
                opened: false,
                editable: false,
                writable: false,
                usable_assets: Vec::new(),
                blocked_assets: Vec::new(),
            },
            diagnostics: self.diagnostics,
            preview: self.preview,
        }
    }
}

// ---------------------------------------------------------------------------
// pack 请求模型
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackRequest {
    #[serde(default)]
    pub manifest: Option<Value>,
    pub document: Value,
    #[serde(default)]
    pub document_schema_version: Option<u32>,
    #[serde(default)]
    pub assets: Vec<AssetInput>,
    #[serde(default)]
    pub plugin_data: Option<Value>,
    #[serde(default)]
    pub metadata: Option<Value>,
    #[serde(default)]
    pub preview: Option<EntryInput>,
    #[serde(default)]
    pub thumbnail: Option<EntryInput>,
    #[serde(default)]
    pub created_at: Option<String>,
    #[serde(default)]
    pub updated_at: Option<String>,
    #[serde(default)]
    pub generator: Option<String>,
    #[serde(default)]
    pub extensions: Option<Value>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EntryInput {
    pub bytes_base64: String,
    #[serde(default)]
    pub mime_type: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetInput {
    pub id: String,
    pub kind: String,
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default)]
    pub mime_type: Option<String>,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
    #[serde(default)]
    pub sample_type: Option<String>,
    #[serde(default)]
    pub alpha_mode: Option<String>,
    #[serde(default)]
    pub color_space: Option<Value>,
    #[serde(default)]
    pub transfer_function: Option<String>,
    #[serde(default)]
    pub metadata: Option<Value>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
    pub bytes_base64: String,
}

// ---------------------------------------------------------------------------
// 公共 API：JSON 字符串 <-> 容器字节
// ---------------------------------------------------------------------------

/// 打包 `.canvasforge` 容器。成功返回 ZIP 字节；失败返回结构化 JSON 错误字符串。
pub fn pack_project_json(request_json: &str) -> Result<Vec<u8>, String> {
    let request: PackRequest = serde_json::from_str(request_json).map_err(|error| {
        serialize_error(
            ProjectIoIssue::new(ProjectIoErrorCode::InvalidManifest, format!("pack request JSON is invalid: {error}")),
            Vec::new(),
        )
    })?;
    pack_project(request).map_err(|fatal| serialize_error(fatal.error, fatal.diagnostics))
}

/// 解包 `.canvasforge` 容器。**总是**返回结构化 JSON（成功或失败），便于宿主统一处理。
pub fn unpack_project_json(bytes: &[u8]) -> String {
    match unpack_project(bytes) {
        Ok(response) => serde_json::to_string(&response)
            .unwrap_or_else(|error| serialize_error(ProjectIoIssue::new(ProjectIoErrorCode::ContainerCorrupt, error.to_string()), Vec::new())),
        Err(fatal) => serde_json::to_string(&fatal.into_response())
            .unwrap_or_else(|_| "{\"ok\":false,\"error\":{\"code\":\"CONTAINER_CORRUPT\",\"category\":\"container\",\"severity\":\"fatal\",\"recoverable\":false,\"message\":\"internal serialization failure\"},\"recovery\":{\"mode\":\"none\",\"opened\":false,\"editable\":false,\"writable\":false}}".to_string()),
    }
}

fn serialize_error(error: ProjectIoIssue, diagnostics: Vec<ProjectIoIssue>) -> String {
    serde_json::to_string(&ProjectIoErrorResponse {
        ok: false,
        error,
        recovery: ProjectIoRecovery {
            mode: ProjectIoRecoveryMode::None,
            opened: false,
            editable: false,
            writable: false,
            usable_assets: Vec::new(),
            blocked_assets: Vec::new(),
        },
        diagnostics,
        preview: None,
    })
    .unwrap_or_else(|_| "{\"ok\":false}".to_string())
}

// ---------------------------------------------------------------------------
// pack
// ---------------------------------------------------------------------------

pub(crate) fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn decode_base64(value: &str, field: &str) -> Result<Vec<u8>, Fatal> {
    BASE64.decode(value).map_err(|error| {
        Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::InvalidManifest, format!("{field} is not valid base64: {error}")))
    })
}

fn encode_base64(bytes: &[u8]) -> String {
    BASE64.encode(bytes)
}

fn extension_for_mime(mime: &str) -> &'static str {
    match mime {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/webp" => "webp",
        "image/svg+xml" => "svg",
        "application/octet-stream" => "bin",
        _ => "bin",
    }
}

pub(crate) fn validate_entry_path(path: &str) -> Result<(), String> {
    if path.is_empty() {
        return Err("entry path is empty".into());
    }
    if path.starts_with('/') || path.contains('\\') {
        return Err(format!("entry path {path:?} must be a relative POSIX path"));
    }
    if path.len() >= 2 && path.as_bytes()[1] == b':' {
        return Err(format!("entry path {path:?} must not be a Windows drive path"));
    }
    let segments: Vec<&str> = path.split('/').collect();
    if segments.len() > MAX_PATH_DEPTH {
        return Err(format!("entry path {path:?} exceeds the depth limit"));
    }
    for segment in segments {
        if segment.is_empty() || segment == "." || segment == ".." {
            return Err(format!("entry path {path:?} contains an unsafe segment"));
        }
        if segment.chars().any(|character| character == '\0') {
            return Err(format!("entry path {path:?} contains a NUL byte"));
        }
    }
    Ok(())
}

fn ensure_object(value: &Value, field: &str) -> Result<Map<String, Value>, Fatal> {
    value.as_object().cloned().ok_or_else(|| {
        Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::InvalidManifest, format!("{field} must be a JSON object")))
    })
}

pub(crate) fn write_zip_entry<W: Write + Seek>(zip: &mut ZipWriter<W>, name: &str, bytes: &[u8], method: CompressionMethod) -> Result<(), Fatal> {
    let options = SimpleFileOptions::default().compression_method(method).unix_permissions(0o644);
    zip.start_file(name, options).map_err(|error| {
        Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::ContainerCorrupt, format!("failed to create entry {name}: {error}")))
    })?;
    zip.write_all(bytes).map_err(|error| {
        Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::ContainerCorrupt, format!("failed to write entry {name}: {error}")))
    })
}

pub(crate) fn pack_project(request: PackRequest) -> Result<Vec<u8>, Fatal> {
    let document_object = ensure_object(&request.document, "document")?;
    let requested_version = request
        .document_schema_version
        .or_else(|| document_object.get("documentSchemaVersion").and_then(Value::as_u64).map(|value| value as u32))
        .unwrap_or(SUPPORTED_DOCUMENT_SCHEMA_VERSION);
    if requested_version != SUPPORTED_DOCUMENT_SCHEMA_VERSION {
        return Err(Fatal::new(ProjectIoIssue::new(
            ProjectIoErrorCode::InvalidDocument,
            format!("unsupported documentSchemaVersion {requested_version}; this writer supports 1"),
        )));
    }
    let mut document = request.document.clone();
    if let Some(object) = document.as_object_mut() {
        object.insert("documentSchemaVersion".into(), Value::from(SUPPORTED_DOCUMENT_SCHEMA_VERSION));
    }

    let mut manifest = request.manifest.as_ref().map(|value| value.as_object().cloned())
        .flatten()
        .unwrap_or_default();
    manifest.insert("format".into(), Value::from(FORMAT_ID));
    manifest.insert("containerVersion".into(), Value::from(CONTAINER_VERSION));
    manifest.insert("documentSchemaVersion".into(), Value::from(SUPPORTED_DOCUMENT_SCHEMA_VERSION));
    manifest.insert("document".into(), Value::from(DOCUMENT_ENTRY));

    let mut entry_payloads: Vec<(String, Vec<u8>, CompressionMethod)> = Vec::new();
    let mut asset_items: Vec<Value> = Vec::new();
    let mut asset_ids = HashSet::new();
    let mut asset_paths = HashSet::new();
    for asset in request.assets {
        if !asset_ids.insert(asset.id.clone()) {
            return Err(Fatal::new(ProjectIoIssue::new(
                ProjectIoErrorCode::DuplicateAssetId,
                format!("duplicate asset id {}", asset.id),
            ).asset(asset.id.clone())));
        }
        let mime_type = asset.mime_type.clone().unwrap_or_else(|| "application/octet-stream".into());
        let path = asset.path.clone().unwrap_or_else(|| {
            format!("assets/{}/{}.{}", asset.kind, asset.id, extension_for_mime(&mime_type))
        });
        validate_entry_path(&path).map_err(|message| {
            Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::UnsafeEntry, message).asset(asset.id.clone()).entry(path.clone()))
        })?;
        if !asset_paths.insert(path.clone()) {
            return Err(Fatal::new(ProjectIoIssue::new(
                ProjectIoErrorCode::InvalidManifest,
                format!("duplicate asset path {path}"),
            ).asset(asset.id.clone()).entry(path.clone())));
        }
        let bytes = decode_base64(&asset.bytes_base64, &format!("asset {} bytes", asset.id))?;
        let byte_size = bytes.len() as u64;
        let checksum = sha256_hex(&bytes);
        let mut item = asset.extra.clone();
        item.insert("id".into(), Value::from(asset.id.clone()));
        item.insert("kind".into(), Value::from(asset.kind.clone()));
        item.insert("path".into(), Value::from(path.clone()));
        item.insert("mimeType".into(), Value::from(mime_type.clone()));
        item.insert("byteSize".into(), Value::from(byte_size));
        item.insert(
            "checksum".into(),
            serde_json::json!({ "algorithm": "sha256", "value": checksum }),
        );
        if let Some(width) = asset.width {
            item.insert("width".into(), Value::from(width));
        }
        if let Some(height) = asset.height {
            item.insert("height".into(), Value::from(height));
        }
        if let Some(sample_type) = asset.sample_type {
            item.insert("sampleType".into(), Value::from(sample_type));
        }
        if let Some(alpha_mode) = asset.alpha_mode {
            item.insert("alphaMode".into(), Value::from(alpha_mode));
        }
        if let Some(color_space) = asset.color_space {
            item.insert("colorSpace".into(), color_space);
        }
        if let Some(transfer_function) = asset.transfer_function {
            item.insert("transferFunction".into(), Value::from(transfer_function));
        }
        if let Some(metadata) = asset.metadata {
            item.insert("metadata".into(), metadata);
        }
        asset_items.push(Value::Object(item));
        entry_payloads.push((path, bytes, CompressionMethod::Stored));
    }
    manifest.insert("assets".into(), Value::Array(asset_items));

    let mut plugin_data_manifest = Map::new();
    if let Some(plugin_data) = request.plugin_data {
        let plugin_object = ensure_object(&plugin_data, "pluginData")?;
        for (namespace, raw) in plugin_object {
            validate_entry_path(&namespace).map_err(|message| {
                Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::UnsafeEntry, message))
            })?;
            let mut plugin = ensure_object(&raw, &format!("pluginData.{namespace}"))?;
            let blobs = plugin.remove("blobs").unwrap_or(Value::Array(Vec::new()));
            let blobs = blobs.as_array().cloned().unwrap_or_default();
            let mut blob_refs = Vec::new();
            for blob in blobs {
                let blob_object = blob.as_object().cloned().ok_or_else(|| {
                    Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::InvalidManifest, format!("pluginData.{namespace}.blobs[] must be objects")))
                })?;
                let blob_path = blob_object.get("path").and_then(Value::as_str).ok_or_else(|| {
                    Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::InvalidManifest, format!("pluginData.{namespace}.blobs[] needs a path")))
                })?.to_string();
                let full_path = format!("plugin-data/{namespace}/{blob_path}");
                validate_entry_path(&full_path).map_err(|message| {
                    Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::UnsafeEntry, message).entry(full_path.clone()))
                })?;
                let encoded = blob_object.get("bytesBase64").and_then(Value::as_str).ok_or_else(|| {
                    Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::InvalidManifest, format!("pluginData.{namespace} blob {blob_path} needs bytesBase64")))
                })?;
                let bytes = decode_base64(encoded, "plugin data blob")?;
                blob_refs.push(serde_json::json!({
                    "path": blob_path,
                    "byteSize": bytes.len() as u64,
                    "checksum": { "algorithm": "sha256", "value": sha256_hex(&bytes) },
                }));
                entry_payloads.push((full_path, bytes, CompressionMethod::Stored));
            }
            plugin.insert("blobs".into(), Value::Array(blob_refs));
            plugin_data_manifest.insert(namespace, Value::Object(plugin));
        }
    }
    manifest.insert("pluginData".into(), Value::Object(plugin_data_manifest));

    let mut metadata_manifest = Map::new();
    if let Some(metadata) = request.metadata {
        let metadata_object = ensure_object(&metadata, "metadata")?;
        for (name, raw) in metadata_object {
            let path = if name.starts_with("metadata/") { name.clone() } else { format!("metadata/{name}") };
            validate_entry_path(&path).map_err(|message| {
                Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::UnsafeEntry, message).entry(path.clone()))
            })?;
            let encoded = raw.as_str().map(str::to_string).or_else(|| {
                raw.get("bytesBase64").and_then(Value::as_str).map(str::to_string)
            }).ok_or_else(|| {
                Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::InvalidManifest, format!("metadata {name} needs bytesBase64")))
            })?;
            let bytes = decode_base64(&encoded, "metadata bytes")?;
            let mime_type = raw.get("mimeType").and_then(Value::as_str).map(str::trim).filter(|value| !value.is_empty());
            let mut reference = serde_json::json!({
                "byteSize": bytes.len() as u64,
                "checksum": { "algorithm": "sha256", "value": sha256_hex(&bytes) },
            });
            if let Some(mime_type) = mime_type {
                reference["mimeType"] = Value::from(mime_type);
            }
            metadata_manifest.insert(path.clone(), reference);
            entry_payloads.push((path, bytes, CompressionMethod::Stored));
        }
    }
    if metadata_manifest.is_empty() {
        manifest.remove("metadata");
    } else {
        manifest.insert("metadata".into(), Value::Object(metadata_manifest));
    }

    let write_image = |field: &str, entry_name: &str, input: Option<EntryInput>, manifest: &mut Map<String, Value>, entries: &mut Vec<(String, Vec<u8>, CompressionMethod)>| -> Result<(), Fatal> {
        if let Some(input) = input {
            let bytes = decode_base64(&input.bytes_base64, field)?;
            if bytes.len() < 8 || &bytes[..8] != b"\x89PNG\r\n\x1a\n" {
                return Err(Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::PreviewInvalid, format!("{field} must be a PNG"))));
            }
            manifest.insert(field.into(), Value::from(entry_name));
            entries.push((entry_name.into(), bytes, CompressionMethod::Stored));
        } else {
            manifest.remove(field);
        }
        Ok(())
    };
    write_image("preview", PREVIEW_ENTRY, request.preview, &mut manifest, &mut entry_payloads)?;
    write_image("thumbnail", THUMBNAIL_ENTRY, request.thumbnail, &mut manifest, &mut entry_payloads)?;

    if let Some(extensions) = request.extensions {
        manifest.insert("extensions".into(), extensions);
    } else {
        manifest.entry("extensions").or_insert_with(|| Value::Object(Map::new()));
    }
    manifest.insert("createdAt".into(), Value::from(request.created_at.unwrap_or_else(|| DEFAULT_TIMESTAMP.into())));
    manifest.insert("updatedAt".into(), Value::from(request.updated_at.unwrap_or_else(|| DEFAULT_TIMESTAMP.into())));
    manifest.insert("generator".into(), Value::from(request.generator.unwrap_or_else(|| DEFAULT_GENERATOR.into())));
    if !manifest.contains_key("previewSourceRevision") {
        manifest.remove("previewSourceRevision");
    }

    let document_bytes = serde_json::to_vec(&document).map_err(|error| {
        Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::InvalidDocument, format!("document serialization failed: {error}")))
    })?;
    let manifest_bytes = serde_json::to_vec(&Value::Object(manifest)).map_err(|error| {
        Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::InvalidManifest, format!("manifest serialization failed: {error}")))
    })?;

    let cursor = Cursor::new(Vec::new());
    let mut zip = ZipWriter::new(cursor);
    write_zip_entry(&mut zip, MANIFEST_ENTRY, &manifest_bytes, CompressionMethod::Deflated)?;
    write_zip_entry(&mut zip, DOCUMENT_ENTRY, &document_bytes, CompressionMethod::Deflated)?;
    entry_payloads.sort_by(|left, right| left.0.cmp(&right.0));
    for (name, bytes, method) in entry_payloads {
        write_zip_entry(&mut zip, &name, &bytes, method)?;
    }
    let cursor = zip.finish().map_err(|error| {
        Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::ContainerCorrupt, format!("failed to finalize ZIP: {error}")))
    })?;
    Ok(cursor.into_inner())
}

// ---------------------------------------------------------------------------
// unpack
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectIoDiagnosticReport {
    pub ok: bool,
    pub manifest: Value,
    pub document: Value,
    pub document_schema_version: u32,
    pub assets: Vec<Value>,
    pub plugin_data: Value,
    pub metadata: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview: Option<EntryPayload>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumbnail: Option<EntryPayload>,
    #[serde(default)]
    pub diagnostics: Vec<ProjectIoIssue>,
    #[serde(default)]
    pub migrations: Vec<Value>,
    pub recovery: ProjectIoRecovery,
}

fn read_entry_bytes(
    archive: &mut ZipArchive<Cursor<&[u8]>>,
    name: &str,
    limit: u64,
) -> Result<Vec<u8>, Fatal> {
    let mut file = archive.by_name(name).map_err(|error| {
        Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::ContainerCorrupt, format!("failed to open entry {name}: {error}")).entry(name))
    })?;
    let declared = file.size();
    if declared > limit {
        return Err(Fatal::new(ProjectIoIssue::new(
            ProjectIoErrorCode::ContainerCorrupt,
            format!("entry {name} exceeds the allowed uncompressed size"),
        ).entry(name)));
    }
    let mut bytes = Vec::with_capacity(declared.min(1 << 20) as usize);
    file.by_ref().take(limit + 1).read_to_end(&mut bytes).map_err(|error| {
        Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::ContainerCorrupt, format!("failed to read entry {name}: {error}")).entry(name))
    })?;
    if bytes.len() as u64 > limit {
        return Err(Fatal::new(ProjectIoIssue::new(
            ProjectIoErrorCode::ContainerCorrupt,
            format!("entry {name} exceeds the allowed uncompressed size"),
        ).entry(name)));
    }
    Ok(bytes)
}

fn png_is_valid(bytes: &[u8]) -> bool {
    bytes.len() >= 8 && &bytes[..8] == b"\x89PNG\r\n\x1a\n"
}

fn parse_checksum(value: &Value) -> Option<String> {
    if let Some(text) = value.as_str() {
        return Some(text.to_ascii_lowercase());
    }
    value.get("value").and_then(Value::as_str).map(|text| text.to_ascii_lowercase())
}

fn fatal_with_optional_preview(
    archive: Option<&mut ZipArchive<Cursor<&[u8]>>>,
    issue: ProjectIoIssue,
    preview_path: Option<String>,
    diagnostics: Vec<ProjectIoIssue>,
) -> Fatal {
    let mut fatal = Fatal::new(issue);
    fatal.diagnostics = diagnostics;
    if let Some(archive) = archive {
        if let Some(path) = preview_path {
            if let Ok(bytes) = read_entry_bytes(archive, &path, MAX_ENTRY_UNCOMPRESSED_BYTES) {
                if png_is_valid(&bytes) {
                    fatal = fatal.with_preview(Some(EntryPayload {
                        bytes_base64: encode_base64(&bytes),
                        mime_type: "image/png".into(),
                        stale: Some(true),
                        valid: Some(true),
                    }));
                }
            }
        }
    }
    fatal
}

/// 独立扫描 ZIP 中央目录：`zip` crate 在解析时会按名字去重，重复条目名就永远看不到，
/// 因此必须在交给它之前用原始中央目录做一次条目名/重复/阈值校验。
fn scan_zip_entries(bytes: &[u8]) -> Result<Vec<String>, Fatal> {
    let eocd_signature = [0x50u8, 0x4b, 0x05, 0x06];
    let search_start = bytes.len().saturating_sub(65_557);
    let eocd = (search_start..bytes.len().saturating_sub(3)).rev().find(|index| {
        bytes.get(*index..index + 4) == Some(&eocd_signature)
    }).ok_or_else(|| {
        fatal_issue(ProjectIoErrorCode::ContainerCorrupt, "ZIP end-of-central-directory record is missing")
    })?;
    let eocd = eocd as usize;
    let read_u16 = |offset: usize| -> Option<u16> { bytes.get(offset..offset + 2).map(|slice| u16::from_le_bytes([slice[0], slice[1]])) };
    let read_u32 = |offset: usize| -> Option<u32> { bytes.get(offset..offset + 4).map(|slice| u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]])) };
    let entry_count = read_u16(eocd + 10).ok_or_else(|| fatal_issue(ProjectIoErrorCode::ContainerCorrupt, "ZIP EOCD is truncated"))? as usize;
    if entry_count == u16::MAX as usize {
        return Err(fatal_issue(ProjectIoErrorCode::ContainerCorrupt, "ZIP64 containers are not supported by v1"));
    }
    let central_size = read_u32(eocd + 12).ok_or_else(|| fatal_issue(ProjectIoErrorCode::ContainerCorrupt, "ZIP EOCD is truncated"))? as usize;
    let central_offset = read_u32(eocd + 16).ok_or_else(|| fatal_issue(ProjectIoErrorCode::ContainerCorrupt, "ZIP EOCD is truncated"))? as usize;
    if entry_count > MAX_ENTRY_COUNT {
        return Err(fatal_issue(ProjectIoErrorCode::ContainerCorrupt, format!("container has {entry_count} entries (limit {MAX_ENTRY_COUNT})")));
    }
    let central_end = central_offset.checked_add(central_size).ok_or_else(|| fatal_issue(ProjectIoErrorCode::ContainerCorrupt, "ZIP central directory size overflow"))?;
    if central_end > bytes.len() {
        return Err(fatal_issue(ProjectIoErrorCode::ContainerCorrupt, "ZIP central directory exceeds file size"));
    }
    let mut names = Vec::with_capacity(entry_count);
    let mut seen = HashSet::new();
    let mut total_size = 0u64;
    let mut position = central_offset;
    for _ in 0..entry_count {
        if bytes.get(position..position + 4) != Some(&[0x50, 0x4b, 0x01, 0x02]) {
            return Err(fatal_issue(ProjectIoErrorCode::ContainerCorrupt, "ZIP central directory entry signature is invalid"));
        }
        let flags = read_u16(position + 8).unwrap_or(0);
        if flags & 0x0001 != 0 {
            return Err(fatal_issue(ProjectIoErrorCode::ContainerCorrupt, "encrypted ZIP entries are not supported"));
        }
        let uncompressed = read_u32(position + 24).unwrap_or(0) as u64;
        let name_len = read_u16(position + 28).ok_or_else(|| fatal_issue(ProjectIoErrorCode::ContainerCorrupt, "ZIP central directory entry is truncated"))? as usize;
        let extra_len = read_u16(position + 30).unwrap_or(0) as usize;
        let comment_len = read_u16(position + 32).unwrap_or(0) as usize;
        let name_start = position + 46;
        let name_bytes = bytes.get(name_start..name_start + name_len).ok_or_else(|| fatal_issue(ProjectIoErrorCode::ContainerCorrupt, "ZIP entry name is truncated"))?;
        let name = std::str::from_utf8(name_bytes).map_err(|_| fatal_issue(ProjectIoErrorCode::UnsafeEntry, "ZIP entry name is not valid UTF-8"))?.to_string();
        if name.ends_with('/') {
            position = name_start + name_len + extra_len + comment_len;
            continue;
        }
        validate_entry_path(&name).map_err(|message| fatal_issue(ProjectIoErrorCode::UnsafeEntry, message).entry(name.clone()))?;
        if !seen.insert(name.clone()) {
            return Err(fatal_issue(ProjectIoErrorCode::UnsafeEntry, format!("duplicate entry {name}")).entry(name));
        }
        if uncompressed > MAX_ENTRY_UNCOMPRESSED_BYTES {
            return Err(fatal_issue(ProjectIoErrorCode::ContainerCorrupt, format!("entry {name} exceeds the per-entry size limit")).entry(name));
        }
        total_size = total_size.saturating_add(uncompressed);
        if total_size > MAX_TOTAL_UNCOMPRESSED_BYTES {
            return Err(fatal_issue(ProjectIoErrorCode::ContainerCorrupt, "container exceeds the total uncompressed size limit"));
        }
        names.push(name);
        position = name_start + name_len + extra_len + comment_len;
    }
    Ok(names)
}

pub(crate) fn unpack_project(bytes: &[u8]) -> Result<ProjectIoDiagnosticReport, Fatal> {
    // 1) 先用原始中央目录校验条目名/重复/阈值（zip crate 会按名字去重）。
    let entry_names = scan_zip_entries(bytes)?;
    let entry_indices: HashSet<String> = entry_names.iter().cloned().collect();
    let mut archive = ZipArchive::new(Cursor::new(bytes)).map_err(|error| {
        Fatal::new(ProjectIoIssue::new(
            ProjectIoErrorCode::ContainerCorrupt,
            format!("not a readable ZIP-compatible container: {error}"),
        ))
    })?;

    let manifest_bytes = if entry_indices.contains(MANIFEST_ENTRY) {
        read_entry_bytes(&mut archive, MANIFEST_ENTRY, MAX_JSON_ENTRY_BYTES)?
    } else {
        return Err(Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::InvalidManifest, "container has no manifest.json")));
    };
    let manifest: Value = serde_json::from_slice(&manifest_bytes).map_err(|error| {
        Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::InvalidManifest, format!("manifest.json is not valid JSON: {error}")))
    })?;
    let mut manifest_object = ensure_object(&manifest, "manifest")?;
    if manifest_object.get("format").and_then(Value::as_str) != Some(FORMAT_ID) {
        return Err(Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::InvalidManifest, "manifest.format must be \"canvasforge\"")));
    }
    let container_version = manifest_object.get("containerVersion").and_then(Value::as_u64).ok_or_else(|| {
        Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::InvalidManifest, "manifest.containerVersion must be an integer"))
    })? as u32;
    let preview_path_hint = manifest_object.get("preview").and_then(Value::as_str).map(str::to_string);
    if container_version > CONTAINER_VERSION {
        let issue = ProjectIoIssue::new(
            ProjectIoErrorCode::FutureContainerVersion,
            format!("containerVersion {container_version} is newer than supported version {CONTAINER_VERSION}"),
        );
        return Err(fatal_with_optional_preview(Some(&mut archive), issue, preview_path_hint.or_else(|| Some(PREVIEW_ENTRY.into())), Vec::new()));
    }
    if container_version < CONTAINER_VERSION {
        return Err(Fatal::new(ProjectIoIssue::new(
            ProjectIoErrorCode::MigrationRequired,
            format!("containerVersion {container_version} needs an unsupported container migration"),
        )));
    }

    // 2) 未知 critical 扩展：结构性拒绝；非 critical 原样保留。
    let mut diagnostics: Vec<ProjectIoIssue> = Vec::new();
    if let Some(extensions) = manifest_object.get("extensions") {
        if let Some(extension_object) = extensions.as_object() {
            for (key, value) in extension_object {
                if value.get("critical").and_then(Value::as_bool) == Some(true) {
                    let issue = ProjectIoIssue::new(
                        ProjectIoErrorCode::UnknownCriticalExtension,
                        format!("unknown critical extension {key}"),
                    ).entry(key.clone());
                    return Err(fatal_with_optional_preview(Some(&mut archive), issue, preview_path_hint.or_else(|| Some(PREVIEW_ENTRY.into())), diagnostics));
                }
            }
        }
    }

    // 3) document 读取 + 版本/迁移。
    let document_path = manifest_object.get("document").and_then(Value::as_str).unwrap_or(DOCUMENT_ENTRY).to_string();
    validate_entry_path(&document_path).map_err(|message| {
        Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::InvalidManifest, message).entry(document_path.clone()))
    })?;
    if !entry_indices.contains(&document_path) {
        let issue = ProjectIoIssue::new(ProjectIoErrorCode::InvalidDocument, format!("container is missing {document_path}"));
        return Err(fatal_with_optional_preview(Some(&mut archive), issue, preview_path_hint.or_else(|| Some(PREVIEW_ENTRY.into())), diagnostics));
    }
    let document_bytes = read_entry_bytes(&mut archive, &document_path, MAX_JSON_ENTRY_BYTES)?;
    let mut document: Value = serde_json::from_slice(&document_bytes).map_err(|error| {
        Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::InvalidDocument, format!("{document_path} is not valid JSON: {error}")))
    })?;
    if !document.is_object() {
        return Err(Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::InvalidDocument, "document.json must be a JSON object")));
    }

    let manifest_version = manifest_object.get("documentSchemaVersion").and_then(Value::as_u64).map(|value| value as u32);
    let document_version = document.get("documentSchemaVersion").and_then(Value::as_u64).map(|value| value as u32);
    if let (Some(manifest_version), Some(document_version)) = (manifest_version, document_version) {
        if manifest_version != document_version {
            return Err(Fatal::new(ProjectIoIssue::new(
                ProjectIoErrorCode::InvalidDocument,
                format!("manifest.documentSchemaVersion ({manifest_version}) does not match document.documentSchemaVersion ({document_version})"),
            )));
        }
    }
    let effective_version = manifest_version.or(document_version).unwrap_or(0);
    if effective_version > SUPPORTED_DOCUMENT_SCHEMA_VERSION {
        let issue = ProjectIoIssue::new(
            ProjectIoErrorCode::MigrationRequired,
            format!("documentSchemaVersion {effective_version} is newer than supported version {SUPPORTED_DOCUMENT_SCHEMA_VERSION}"),
        );
        return Err(fatal_with_optional_preview(Some(&mut archive), issue, preview_path_hint.or_else(|| Some(PREVIEW_ENTRY.into())), diagnostics));
    }
    let mut migrations: Vec<Value> = Vec::new();
    let needs_legacy_migration = effective_version == 0 || manifest_version.is_none() || document_version.is_none() && effective_version <= 1;
    if effective_version > SUPPORTED_DOCUMENT_SCHEMA_VERSION {
        unreachable!();
    }
    if needs_legacy_migration {
        let migrated = migrate_legacy_document(&mut document, &mut manifest_object, &mut diagnostics);
        if !migrated {
            return Err(Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::MigrationFailed, "document migration failed")));
        }
        migrations.push(serde_json::json!({ "from": 0, "to": SUPPORTED_DOCUMENT_SCHEMA_VERSION }));
    }
    document.as_object_mut().map(|object| object.insert("documentSchemaVersion".into(), Value::from(SUPPORTED_DOCUMENT_SCHEMA_VERSION)));
    manifest_object.insert("documentSchemaVersion".into(), Value::from(SUPPORTED_DOCUMENT_SCHEMA_VERSION));

    // 4) 资源校验。
    let manifest_assets = manifest_object.get("assets").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut assets_output: Vec<Value> = Vec::new();
    let mut usable_ids: Vec<String> = Vec::new();
    let mut blocked_ids: Vec<String> = Vec::new();
    let mut asset_seen_ids = HashSet::new();
    for raw_asset in manifest_assets {
        let mut asset = raw_asset.as_object().cloned().ok_or_else(|| {
            Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::InvalidManifest, "manifest.assets entries must be objects"))
        })?;
        let asset_id = asset.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
        if asset_id.is_empty() {
            return Err(Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::InvalidManifest, "asset.id is required")));
        }
        if !asset_seen_ids.insert(asset_id.clone()) {
            return Err(Fatal::new(ProjectIoIssue::new(
                ProjectIoErrorCode::DuplicateAssetId,
                format!("duplicate asset id {asset_id}"),
            ).asset(asset_id)));
        }
        let path = asset.get("path").and_then(Value::as_str).unwrap_or_default().to_string();
        validate_entry_path(&path).map_err(|message| {
            Fatal::new(ProjectIoIssue::new(ProjectIoErrorCode::UnsafeEntry, message).asset(asset_id.clone()).entry(path.clone()))
        })?;
        let mut state = "ok";
        let mut bytes: Option<Vec<u8>> = None;
        if !entry_indices.contains(&path) {
            diagnostics.push(ProjectIoIssue::new(
                ProjectIoErrorCode::MissingAsset,
                format!("asset {asset_id} entry {path} is missing"),
            ).asset(asset_id.clone()).entry(path.clone()));
            state = "missing";
            blocked_ids.push(asset_id.clone());
        } else {
            let data = read_entry_bytes(&mut archive, &path, MAX_ENTRY_UNCOMPRESSED_BYTES)?;
            let actual_size = data.len() as u64;
            let declared_size = asset.get("byteSize").and_then(Value::as_u64);
            if let Some(declared) = declared_size {
                if declared != actual_size {
                    diagnostics.push(ProjectIoIssue::new(
                        ProjectIoErrorCode::AssetSizeMismatch,
                        format!("asset {asset_id} byteSize {declared} does not match {actual_size}"),
                    ).asset(asset_id.clone()).entry(path.clone()).details(serde_json::json!({ "expected": declared, "actual": actual_size })));
                    state = "corrupted";
                    blocked_ids.push(asset_id.clone());
                }
            }
            let actual_checksum = sha256_hex(&data);
            let declared_checksum = asset.get("checksum").and_then(parse_checksum);
            match declared_checksum {
                Some(expected) if expected != actual_checksum => {
                    diagnostics.push(ProjectIoIssue::new(
                        ProjectIoErrorCode::ChecksumMismatch,
                        format!("asset {asset_id} checksum does not match"),
                    ).asset(asset_id.clone()).entry(path.clone()).details(serde_json::json!({ "expected": expected, "actual": actual_checksum })));
                    state = "corrupted";
                    blocked_ids.push(asset_id.clone());
                }
                Some(_) => {}
                None => {
                    diagnostics.push(ProjectIoIssue::new(
                        ProjectIoErrorCode::MigratedAssetChecksum,
                        format!("asset {asset_id} had no checksum; computed sha256 during migration"),
                    ).asset(asset_id.clone()).entry(path.clone()));
                    asset.insert("checksum".into(), serde_json::json!({ "algorithm": "sha256", "value": actual_checksum }));
                    asset.insert("byteSize".into(), Value::from(actual_size));
                }
            }
            if state == "ok" {
                usable_ids.push(asset_id.clone());
            }
            let sample_type = asset.get("sampleType").and_then(Value::as_str);
            if matches!(sample_type, Some("u16" | "f32")) {
                diagnostics.push(ProjectIoIssue::new(
                    ProjectIoErrorCode::UnsupportedSampleType,
                    format!("asset {asset_id} uses unsupported sampleType {sample_type:?}; opened read-only for fidelity-sensitive work"),
                ).asset(asset_id.clone()).entry(path.clone()));
            }
            if asset.get("sourceRevision").is_none() {
                diagnostics.push(ProjectIoIssue::new(
                    ProjectIoErrorCode::SourceRevisionUnknown,
                    format!("asset {asset_id} has no sourceRevision; no revision was fabricated"),
                ).asset(asset_id.clone()).entry(path.clone()));
            }
            bytes = Some(data);
        }
        asset.insert("state".into(), Value::from(state));
        if let Some(bytes) = bytes {
            asset.insert("bytesBase64".into(), Value::from(encode_base64(&bytes)));
        }
        assets_output.push(Value::Object(asset));
    }

    // 5) pluginData：未知 namespace 原样保留，blob checksum 校验 + 内联。
    let mut plugin_data_output = Map::new();
    if let Some(plugin_data) = manifest_object.get("pluginData").cloned() {
        let plugin_object = plugin_data.as_object().cloned().unwrap_or_default();
        for (namespace, raw) in plugin_object {
            let mut plugin = raw.as_object().cloned().unwrap_or_default();
            let blobs = plugin.remove("blobs").and_then(|value| value.as_array().cloned()).unwrap_or_default();
            let mut blobs_output = Vec::new();
            for blob in blobs {
                let path = blob.get("path").and_then(Value::as_str).unwrap_or_default().to_string();
                let full_path = format!("plugin-data/{namespace}/{path}");
                let declared_checksum = blob.get("checksum").and_then(parse_checksum);
                if !entry_indices.contains(&full_path) {
                    diagnostics.push(ProjectIoIssue::new(
                        ProjectIoErrorCode::PluginDataUnreadable,
                        format!("plugin data blob {full_path} is missing"),
                    ).entry(full_path.clone()));
                    blobs_output.push(serde_json::json!({ "path": path, "state": "missing" }));
                    continue;
                }
                let data = read_entry_bytes(&mut archive, &full_path, MAX_ENTRY_UNCOMPRESSED_BYTES)?;
                let actual = sha256_hex(&data);
                if declared_checksum.as_deref() != Some(actual.as_str()) {
                    diagnostics.push(ProjectIoIssue::new(
                        ProjectIoErrorCode::PluginDataUnreadable,
                        format!("plugin data blob {full_path} checksum mismatch"),
                    ).entry(full_path.clone()).details(serde_json::json!({ "expected": declared_checksum, "actual": actual })));
                }
                blobs_output.push(serde_json::json!({
                    "path": path,
                    "bytesBase64": encode_base64(&data),
                    "checksum": { "algorithm": "sha256", "value": actual },
                }));
            }
            plugin.insert("blobs".into(), Value::Array(blobs_output));
            plugin_data_output.insert(namespace, Value::Object(plugin));
        }
    }

    // 6) metadata 独立条目。
    let mut metadata_output = Map::new();
    if let Some(metadata) = manifest_object.get("metadata").cloned() {
        if let Some(metadata_object) = metadata.as_object() {
            for (path, reference) in metadata_object {
                if !entry_indices.contains(path) {
                    diagnostics.push(ProjectIoIssue::new(
                        ProjectIoErrorCode::MissingAsset,
                        format!("metadata entry {path} is missing"),
                    ).entry(path.clone()));
                    continue;
                }
                let data = read_entry_bytes(&mut archive, path, MAX_ENTRY_UNCOMPRESSED_BYTES)?;
                let mime_type = reference.get("mimeType").and_then(Value::as_str).map(str::trim).filter(|value| !value.is_empty())
                    .unwrap_or("application/octet-stream");
                metadata_output.insert(path.clone(), serde_json::json!({
                    "bytesBase64": encode_base64(&data),
                    "mimeType": mime_type,
                }));
            }
        }
    }

    // 7) preview / thumbnail + revision 一致性。
    let preview_revision = manifest_object.get("previewSourceRevision").and_then(Value::as_u64);
    let document_revision = document.get("metadata").and_then(|value| value.get("revision")).and_then(Value::as_u64);
    let mut preview_output = None;
    if let Some(path) = manifest_object.get("preview").and_then(Value::as_str) {
        if entry_indices.contains(path) {
            let data = read_entry_bytes(&mut archive, path, MAX_ENTRY_UNCOMPRESSED_BYTES)?;
            let valid = png_is_valid(&data);
            if !valid {
                diagnostics.push(ProjectIoIssue::new(ProjectIoErrorCode::PreviewInvalid, "preview.png is not a valid PNG").entry(path.to_string()));
            }
            let stale = match (preview_revision, document_revision) {
                (Some(preview), Some(document)) if preview == document => false,
                (Some(preview), Some(document)) => {
                    diagnostics.push(ProjectIoIssue::new(
                        ProjectIoErrorCode::PreviewRevisionMismatch,
                        format!("previewSourceRevision {preview} does not match document.metadata.revision {document}"),
                    ).entry(path.to_string()).details(serde_json::json!({ "previewSourceRevision": preview, "documentRevision": document })));
                    true
                }
                _ => true,
            };
            preview_output = Some(EntryPayload {
                bytes_base64: encode_base64(&data),
                mime_type: "image/png".into(),
                stale: Some(stale),
                valid: Some(valid),
            });
        } else {
            diagnostics.push(ProjectIoIssue::new(ProjectIoErrorCode::PreviewInvalid, format!("preview entry {path} is missing")).entry(path.to_string()));
        }
    }
    let mut thumbnail_output = None;
    if let Some(path) = manifest_object.get("thumbnail").and_then(Value::as_str) {
        if entry_indices.contains(path) {
            let data = read_entry_bytes(&mut archive, path, MAX_ENTRY_UNCOMPRESSED_BYTES)?;
            thumbnail_output = Some(EntryPayload {
                bytes_base64: encode_base64(&data),
                mime_type: "image/png".into(),
                stale: None,
                valid: Some(png_is_valid(&data)),
            });
        }
    }

    let has_error = diagnostics.iter().any(|issue| matches!(issue.severity, ProjectIoErrorSeverity::Error));
    let has_read_only = diagnostics.iter().any(|issue| matches!(issue.code, ProjectIoErrorCode::ChecksumMismatch | ProjectIoErrorCode::AssetSizeMismatch | ProjectIoErrorCode::DuplicateAssetId));
    let unsupported_sample = diagnostics.iter().any(|issue| matches!(issue.code, ProjectIoErrorCode::UnsupportedSampleType));
    let mode = if has_read_only {
        ProjectIoRecoveryMode::ReadOnly
    } else if has_error || !diagnostics.is_empty() {
        ProjectIoRecoveryMode::Partial
    } else {
        ProjectIoRecoveryMode::Normal
    };
    let recovery = ProjectIoRecovery {
        mode,
        opened: true,
        editable: mode != ProjectIoRecoveryMode::ReadOnly,
        writable: (mode == ProjectIoRecoveryMode::Normal || (mode == ProjectIoRecoveryMode::Partial && !has_error && !unsupported_sample)),
        usable_assets: usable_ids,
        blocked_assets: blocked_ids,
    };
    Ok(ProjectIoDiagnosticReport {
        ok: true,
        manifest: Value::Object(manifest_object),
        document,
        document_schema_version: SUPPORTED_DOCUMENT_SCHEMA_VERSION,
        assets: assets_output,
        plugin_data: Value::Object(plugin_data_output),
        metadata: Value::Object(metadata_output),
        preview: preview_output,
        thumbnail: thumbnail_output,
        diagnostics,
        migrations,
        recovery,
    })
}

fn migrate_legacy_document(
    document: &mut Value,
    manifest: &mut Map<String, Value>,
    diagnostics: &mut Vec<ProjectIoIssue>,
) -> bool {
    let Some(document_object) = document.as_object_mut() else { return false };
    document_object.insert("documentSchemaVersion".into(), Value::from(SUPPORTED_DOCUMENT_SCHEMA_VERSION));
    if manifest.get("documentSchemaVersion").is_none() {
        diagnostics.push(ProjectIoIssue::new(
            ProjectIoErrorCode::SourceRevisionUnknown,
            "manifest was missing documentSchemaVersion; migrated legacy document explicitly",
        ).details(serde_json::json!({ "from": 0, "to": SUPPORTED_DOCUMENT_SCHEMA_VERSION })));
        manifest.insert("documentSchemaVersion".into(), Value::from(SUPPORTED_DOCUMENT_SCHEMA_VERSION));
    }
    if let Some(assets) = manifest.get_mut("assets").and_then(Value::as_array_mut) {
        for asset in assets {
            let Some(asset_object) = asset.as_object_mut() else { continue };
            let kind = asset_object.get("kind").and_then(Value::as_str).unwrap_or_default().to_string();
            let asset_id = asset_object.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
            if asset_object.get("alphaMode").is_none() {
                // 显式规则：只有已知 mask 资源在迁移时补 straight；不得把所有旧资源当作同一通道。
                if kind == "mask" {
                    asset_object.insert("alphaMode".into(), Value::from("straight"));
                    diagnostics.push(ProjectIoIssue::new(
                        ProjectIoErrorCode::MigratedMaskAlphaMode,
                        format!("legacy mask asset {asset_id} got explicit alphaMode=straight during migration"),
                    ).asset(asset_id.clone()));
                }
            }
            if asset_object.get("sampleType").is_none() && asset_object.get("mimeType").and_then(Value::as_str) == Some("image/png") {
                asset_object.insert("sampleType".into(), Value::from("u8"));
                diagnostics.push(ProjectIoIssue::new(
                    ProjectIoErrorCode::MigratedAssetSampleType,
                    format!("legacy PNG asset {asset_id} got explicit sampleType=u8 during migration"),
                ).asset(asset_id));
            }
        }
    }
    if document_object.get("metadata").and_then(|value| value.get("revision")).is_none() {
        diagnostics.push(ProjectIoIssue::new(
            ProjectIoErrorCode::SourceRevisionUnknown,
            "legacy document has no metadata.revision; no trusted revision was fabricated",
        ));
    }
    true
}

#[cfg(test)]
mod tests;
