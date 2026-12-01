//! CANVASFORGE-STREAM-01：会话式 `.canvasforge` 打包（manifest/document/preview 一次写，
//! 资产逐条从 WASM 二进制写入，finish 直接返回容器字节；不保留全部资产）。

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Mutex, OnceLock};

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};
use std::io::{Cursor, Seek, SeekFrom, Write};
use std::sync::Arc;

use super::{
    validate_entry_path, write_zip_entry, DOCUMENT_ENTRY, FORMAT_ID, MAX_ENTRY_COUNT,
    MAX_ENTRY_UNCOMPRESSED_BYTES, MAX_JSON_ENTRY_BYTES, MAX_TOTAL_UNCOMPRESSED_BYTES, MANIFEST_ENTRY,
    PREVIEW_ENTRY, SUPPORTED_DOCUMENT_SCHEMA_VERSION, THUMBNAIL_ENTRY,
};

static SESSIONS: OnceLock<Mutex<HashMap<u32, PackSession>>> = OnceLock::new();
static NEXT_SESSION_ID: AtomicU32 = AtomicU32::new(1);

#[derive(Clone)]
struct ExpectedAsset {
    path: String,
    byte_size: Option<u64>,
    checksum: Option<String>,
}

/// CANVASFORGE-OPFS-01：可与 ZipWriter 同时访问的共享输出 sink。
/// `safe_len` 之前是已定稿的 ZIP 字节（不会被后续 header 回填修改）；
/// drain 只输出 [drained_len..safe_len]，当前正在写的 file 尾部留到下一次 file 定稿/finish。
#[derive(Default)]
struct SinkState {
    data: Vec<u8>,
    high_water: usize,
    safe_len: usize,
    had_backpatch: bool,
}

#[derive(Clone)]
struct SharedSink {
    state: Arc<Mutex<SinkState>>,
    position: u64,
}

impl Write for SharedSink {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        let mut state = self.state.lock().expect("pack sink lock");
        let start = self.position as usize;
        if start < state.high_water {
            // ZipWriter 回填前一个 entry 的 local header；该 entry 仍在“当前文件”，
            // 直到下一次 append 新 local header 时才能把前一文件纳入 safe_len。
            state.had_backpatch = true;
        } else if start >= state.high_water {
            if state.had_backpatch || state.high_water == 0 {
                state.safe_len = state.high_water;
                state.had_backpatch = false;
            }
            if start > state.high_water {
                state.data.resize(start, 0);
            }
        }
        if state.data.len() < start + buf.len() {
            state.data.resize(start + buf.len(), 0);
        }
        state.data[start..start + buf.len()].copy_from_slice(buf);
        self.position = (start + buf.len()) as u64;
        if self.position as usize > state.high_water {
            state.high_water = self.position as usize;
        }
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> { Ok(()) }
}

impl Seek for SharedSink {
    fn seek(&mut self, pos: SeekFrom) -> std::io::Result<u64> {
        let state = self.state.lock().expect("pack sink lock");
        let base = state.high_water as i64;
        let next = match pos {
            SeekFrom::Start(value) => value as i64,
            SeekFrom::End(value) => base + value,
            SeekFrom::Current(value) => self.position as i64 + value,
        };
        if next < 0 { return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "negative sink offset")); }
        self.position = next as u64;
        Ok(self.position)
    }
}

struct PackSession {
    zip: ZipWriter<SharedSink>,
    sink: Arc<Mutex<SinkState>>,
    drained_len: usize,
    document_entry_written: bool,
    assets: HashMap<String, ExpectedAsset>,
    metadata_expected: HashMap<String, Option<u64>>,
    metadata_written: HashSet<String>,
    written_paths: HashSet<String>,
    entry_count: u32,
    uncompressed_bytes: u64,
}

fn sessions() -> &'static Mutex<HashMap<u32, PackSession>> {
    SESSIONS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn error_json(code: &str, message: impl Into<String>) -> String {
    serde_json::json!({ "ok": false, "error": { "code": code, "message": message.into() } }).to_string()
}

/// 与读取端共享的写入限额检查；返回错误码和说明。
fn limits_exceeded(entry_count: u32, total_uncompressed: u64, entry_size: u64) -> Option<(&'static str, String)> {
    if entry_size > MAX_ENTRY_UNCOMPRESSED_BYTES {
        return Some(("ENTRY_TOO_LARGE", format!("entry is {entry_size} bytes; limit is {MAX_ENTRY_UNCOMPRESSED_BYTES}")));
    }
    if entry_count as usize > MAX_ENTRY_COUNT {
        return Some(("ENTRY_LIMIT", format!("entry count exceeds {MAX_ENTRY_COUNT}")));
    }
    if total_uncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES {
        return Some(("TOTAL_TOO_LARGE", format!("uncompressed total exceeds {MAX_TOTAL_UNCOMPRESSED_BYTES} bytes")));
    }
    None
}


#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackBeginRequest {
    pub manifest: Value,
    pub document: Value,
    #[serde(default)]
    pub document_schema_version: Option<u32>,
    #[serde(default)]
    pub preview_png_base64: Option<String>,
    #[serde(default)]
    pub thumbnail_png_base64: Option<String>,
}

fn parse_checksum(value: Option<&Value>) -> Option<String> {
    match value? {
        Value::String(value) => Some(value.clone()),
        Value::Object(object) => object.get("value").and_then(Value::as_str).map(str::to_string),
        _ => None,
    }
}

fn prepare_manifest(request: &PackBeginRequest) -> Result<(Value, HashMap<String, ExpectedAsset>, HashMap<String, Option<u64>>), String> {
    let mut manifest = request.manifest.as_object().cloned().ok_or_else(|| "manifest must be a JSON object".to_string())?;
    manifest.insert("format".into(), Value::from(FORMAT_ID));
    manifest.insert("containerVersion".into(), Value::from(1u32));
    manifest.insert("documentSchemaVersion".into(), Value::from(SUPPORTED_DOCUMENT_SCHEMA_VERSION));
    manifest.insert("document".into(), Value::from(DOCUMENT_ENTRY));
    let assets_value = manifest.remove("assets").unwrap_or_else(|| Value::Array(Vec::new()));
    let asset_items = assets_value.as_array().cloned().ok_or_else(|| "manifest.assets must be an array".to_string())?;
    let mut expected = HashMap::new();
    let mut normalized_assets = Vec::with_capacity(asset_items.len());
    for item in asset_items {
        let object = item.as_object().cloned().ok_or_else(|| "manifest asset must be an object".to_string())?;
        let path = object.get("path").and_then(Value::as_str).ok_or_else(|| "manifest asset needs a path".to_string())?.to_string();
        validate_entry_path(&path).map_err(|message| format!("UNSAFE_ENTRY:{message}"))?;
        let byte_size = object.get("byteSize").and_then(Value::as_u64);
        let checksum = parse_checksum(object.get("checksum"));
        if expected.contains_key(&path) {
            return Err(format!("ENTRY_MISMATCH:duplicate asset path {path}"));
        }
        expected.insert(path.clone(), ExpectedAsset { path: path.clone(), byte_size, checksum });
        normalized_assets.push(Value::Object(object));
    }
    manifest.insert("assets".into(), Value::Array(normalized_assets));
    let metadata_expected = match manifest.get("metadata") {
        Some(Value::Object(metadata)) => {
            let mut expected_metadata = HashMap::new();
            for (path, reference) in metadata {
                if !path.starts_with("metadata/") {
                    return Err(format!("INVALID_MANIFEST:metadata entry path {path:?} must start with metadata/"));
                }
                validate_entry_path(path).map_err(|message| format!("UNSAFE_ENTRY:{message}"))?;
                if let Some(mime_type) = reference.get("mimeType") {
                    match mime_type.as_str().map(str::trim) {
                        Some(value) if !value.is_empty() => {}
                        _ => return Err(format!("INVALID_MANIFEST:metadata {path:?} mimeType must be a non-empty string")),
                    }
                }
                let byte_size = reference.get("byteSize").and_then(Value::as_u64);
                expected_metadata.insert(path.clone(), byte_size);
            }
            expected_metadata
        }
        Some(Value::Null) | None => HashMap::new(),
        Some(_) => return Err("INVALID_MANIFEST:manifest.metadata must be an object".to_string()),
    };
    manifest.insert("preview".into(), request.preview_png_base64.as_ref().map(|_| Value::from(PREVIEW_ENTRY)).unwrap_or(Value::Null));
    manifest.insert("thumbnail".into(), request.thumbnail_png_base64.as_ref().map(|_| Value::from(THUMBNAIL_ENTRY)).unwrap_or(Value::Null));
    if request.preview_png_base64.is_none() { manifest.remove("preview"); }
    if request.thumbnail_png_base64.is_none() { manifest.remove("thumbnail"); }
    Ok((Value::Object(manifest), expected, metadata_expected))
}

fn version_of(request: &PackBeginRequest) -> Result<u32, String> {
    let version = request.document_schema_version
        .or_else(|| request.document.get("documentSchemaVersion").and_then(Value::as_u64).map(|value| value as u32))
        .unwrap_or(SUPPORTED_DOCUMENT_SCHEMA_VERSION);
    if version != SUPPORTED_DOCUMENT_SCHEMA_VERSION {
        return Err(format!("INVALID_DOCUMENT:unsupported documentSchemaVersion {version}"));
    }
    Ok(version)
}

pub fn pack_begin_json(request_json: &str) -> String {
    let request: PackBeginRequest = match serde_json::from_str(request_json) {
        Ok(request) => request,
        Err(error) => return error_json("INVALID_MANIFEST", format!("pack begin JSON is invalid: {error}")),
    };
    if request.document.as_object().is_none() {
        return error_json("INVALID_DOCUMENT", "document must be a JSON object");
    }
    if let Err(message) = version_of(&request) {
        return error_json("INVALID_DOCUMENT", message);
    }
    let (manifest, assets, metadata_expected) = match prepare_manifest(&request) {
        Ok(value) => value,
        Err(message) => {
            let mut split = message.splitn(2, ':');
            return error_json(split.next().unwrap_or("INVALID_MANIFEST"), split.next().unwrap_or(&message));
        }
    };
    let mut document = request.document.clone();
    if let Some(object) = document.as_object_mut() {
        object.insert("documentSchemaVersion".into(), Value::from(SUPPORTED_DOCUMENT_SCHEMA_VERSION));
    }
    let document_bytes = match serde_json::to_vec(&document) {
        Ok(bytes) => bytes,
        Err(error) => return error_json("INVALID_DOCUMENT", format!("document serialization failed: {error}")),
    };
    let manifest_bytes = match serde_json::to_vec(&manifest) {
        Ok(bytes) => bytes,
        Err(error) => return error_json("INVALID_MANIFEST", format!("manifest serialization failed: {error}")),
    };
    if manifest_bytes.len() as u64 > MAX_JSON_ENTRY_BYTES || document_bytes.len() as u64 > MAX_JSON_ENTRY_BYTES {
        return error_json("JSON_TOO_LARGE", format!("manifest/document JSON exceeds {MAX_JSON_ENTRY_BYTES} bytes"));
    }
    let reserved_entries = 2u32 + request.preview_png_base64.as_ref().map(|_| 1).unwrap_or(0) + request.thumbnail_png_base64.as_ref().map(|_| 1).unwrap_or(0) + assets.len() as u32 + metadata_expected.len() as u32;
    if let Some((code, message)) = limits_exceeded(reserved_entries, 0, 0) {
        return error_json(code, message);
    }
    let sink_data = Arc::new(Mutex::new(SinkState::default()));
    let sink = SharedSink { state: Arc::clone(&sink_data), position: 0 };
    let mut zip = ZipWriter::new(sink);
    if let Err(error) = write_zip_entry(&mut zip, MANIFEST_ENTRY, &manifest_bytes, CompressionMethod::Deflated) {
        return error_json("PACK_FAILED", error.error.message);
    }
    if let Err(error) = write_zip_entry(&mut zip, DOCUMENT_ENTRY, &document_bytes, CompressionMethod::Deflated) {
        return error_json("PACK_FAILED", error.error.message);
    }
    let mut entry_count = 2u32;
    let mut uncompressed = (manifest_bytes.len() + document_bytes.len()) as u64;
    for (field, name, encoded) in [("preview", PREVIEW_ENTRY, request.preview_png_base64.as_ref()), ("thumbnail", THUMBNAIL_ENTRY, request.thumbnail_png_base64.as_ref())] {
        let Some(encoded) = encoded else { continue };
        let bytes = match BASE64.decode(encoded) {
            Ok(bytes) => bytes,
            Err(error) => return error_json("INVALID_MANIFEST", format!("{field} is not valid base64: {error}")),
        };
        if bytes.len() < 8 || &bytes[..8] != b"\x89PNG\r\n\x1a\n" {
            return error_json("PREVIEW_INVALID", format!("{field} must be a PNG"));
        }
        if let Some((code, message)) = limits_exceeded(entry_count + 1, uncompressed + bytes.len() as u64, bytes.len() as u64) {
            return error_json(code, message);
        }
        if let Err(error) = write_zip_entry(&mut zip, name, &bytes, CompressionMethod::Stored) {
            return error_json("PACK_FAILED", error.error.message);
        }
        entry_count += 1;
        uncompressed += bytes.len() as u64;
    }
    let id = NEXT_SESSION_ID.fetch_add(1, Ordering::Relaxed);
    sessions().lock().expect("pack session lock").insert(id, PackSession {
        zip,
        sink: sink_data,
        drained_len: 0,
        document_entry_written: true,
        assets,
        metadata_expected,
        metadata_written: HashSet::new(),
        written_paths: HashSet::new(),
        entry_count,
        uncompressed_bytes: uncompressed,
    });
    json!({ "ok": true, "sessionId": id, "assetCount": request.manifest.get("assets").and_then(Value::as_array).map(Vec::len).unwrap_or(0) }).to_string()
}

fn write_asset(session: &mut PackSession, path: &str, bytes: &[u8]) -> Result<u32, (String, String)> {
    if let Some((code, message)) = limits_exceeded(session.entry_count + 1, session.uncompressed_bytes + bytes.len() as u64, bytes.len() as u64) {
        return Err((code.into(), message));
    }
    let expected = session.assets.get(path).cloned().ok_or_else(|| ("ENTRY_MISMATCH".to_string(), format!("unexpected asset path {path}")))?;
    if !session.written_paths.insert(path.to_string()) {
        return Err(("ENTRY_MISMATCH".into(), format!("duplicate asset path {path}")));
    }
    let byte_size = bytes.len() as u64;
    if let Some(expected_size) = expected.byte_size {
        if expected_size != byte_size {
            return Err(("ASSET_SIZE_MISMATCH".into(), format!("asset {path} expected {expected_size} bytes, got {byte_size}")));
        }
    }
    if let Some(checksum) = expected.checksum {
        if checksum != super::sha256_hex(bytes) {
            return Err(("CHECKSUM_MISMATCH".into(), format!("asset {path} checksum mismatch")));
        }
    }
    if let Err(error) = write_zip_entry(&mut session.zip, path, bytes, CompressionMethod::Stored) {
        return Err(("PACK_FAILED".into(), error.error.message));
    }
    session.entry_count += 1;
    session.uncompressed_bytes += byte_size;
    if session.uncompressed_bytes > MAX_TOTAL_UNCOMPRESSED_BYTES {
        return Err(("OUTPUT_TOO_LARGE".into(), "packed project exceeds the uncompressed size limit".into()));
    }
    Ok(session.entry_count)
}

pub fn pack_add_asset(session_id: u32, path: &str, bytes: &[u8]) -> String {
    let mut map = sessions().lock().expect("pack session lock");
    let Some(session) = map.get_mut(&session_id) else {
        return error_json("INVALID_SESSION", "session is unknown, finished or cancelled");
    };
    match write_asset(session, path, bytes) {
        Ok(entry_count) => json!({ "ok": true, "entryCount": entry_count, "byteSize": bytes.len() as u64 }).to_string(),
        Err((code, message)) => {
            if matches!(code.as_str(), "CHECKSUM_MISMATCH" | "ASSET_SIZE_MISMATCH" | "ENTRY_TOO_LARGE" | "ENTRY_LIMIT" | "TOTAL_TOO_LARGE") {
                map.remove(&session_id);
            }
            error_json(&code, message)
        }
    }
}

pub fn pack_add_entry(session_id: u32, path: &str, kind: &str, bytes: &[u8]) -> String {
    if let Err(message) = validate_entry_path(path) {
        return error_json("UNSAFE_ENTRY", message);
    }
    let mut map = sessions().lock().expect("pack session lock");
    let Some(session) = map.get_mut(&session_id) else {
        return error_json("INVALID_SESSION", "session is unknown, finished or cancelled");
    };
    let metadata_path = path.starts_with("metadata/") || session.metadata_expected.contains_key(path);
    if metadata_path {
        let Some(expected_size) = session.metadata_expected.get(path) else {
            map.remove(&session_id);
            return error_json("ENTRY_MISMATCH", format!("unexpected metadata entry {path}"));
        };
        if let Some(expected_size) = expected_size {
            if *expected_size != bytes.len() as u64 {
                map.remove(&session_id);
                return error_json("ASSET_SIZE_MISMATCH", format!("metadata entry {path} size mismatch"));
            }
        }
    }
    if session.written_paths.contains(path) || path == MANIFEST_ENTRY || path == DOCUMENT_ENTRY {
        return error_json("ENTRY_MISMATCH", format!("duplicate entry path {path}"));
    }
    if let Some((code, message)) = limits_exceeded(session.entry_count + 1, session.uncompressed_bytes + bytes.len() as u64, bytes.len() as u64) {
        map.remove(&session_id);
        return error_json(code, message);
    }
    let method = if kind == "json" { CompressionMethod::Deflated } else { CompressionMethod::Stored };
    if let Err(error) = write_zip_entry(&mut session.zip, path, bytes, method) {
        return error_json("PACK_FAILED", error.error.message);
    }
    session.written_paths.insert(path.to_string());
    if metadata_path { session.metadata_written.insert(path.to_string()); }
    session.entry_count += 1;
    session.uncompressed_bytes += bytes.len() as u64;
    json!({ "ok": true, "entryCount": session.entry_count }).to_string()
}

fn finish_session(session_id: u32) -> Result<(Arc<Mutex<SinkState>>, usize), String> {
    let Some(session) = sessions().lock().expect("pack session lock").remove(&session_id) else {
        return Err(error_json("INVALID_SESSION", "session is unknown, finished or cancelled"));
    };
    if !session.document_entry_written {
        return Err(error_json("INVALID_SESSION", "session is incomplete"));
    }
    let missing: Vec<String> = session.assets.keys().filter(|path| !session.written_paths.contains(*path)).cloned().collect();
    if !missing.is_empty() {
        return Err(error_json("ENTRY_MISMATCH", format!("missing asset entries: {}", missing.join(", "))));
    }
    let missing_metadata: Vec<String> = session.metadata_expected.keys().filter(|path| !session.metadata_written.contains(*path)).cloned().collect();
    if !missing_metadata.is_empty() {
        return Err(error_json("MISSING_ASSET", format!("missing metadata entries: {}", missing_metadata.join(", "))));
    }
    let drained_len = session.drained_len;
    let sink = Arc::clone(&session.sink);
    let cursor = session.zip.finish().map_err(|error| error_json("PACK_FAILED", format!("failed to finalize ZIP: {error}")))?;
    drop(cursor);
    Ok((sink, drained_len))
}

/// 旧 ABI：finish 返回完整容器字节。
pub fn pack_finish(session_id: u32) -> Result<Vec<u8>, String> {
    let (sink, _) = finish_session(session_id)?;
    Ok(sink.lock().expect("pack sink lock").data.clone())
}

/// CANVASFORGE-OPFS-01：finish 后只返回上次 drain 之后的尾部（current file + central directory）。
pub fn pack_finish_drained(session_id: u32) -> Result<Vec<u8>, String> {
    let (sink, drained_len) = finish_session(session_id)?;
    let state = sink.lock().expect("pack sink lock");
    Ok(state.data[drained_len.min(state.data.len())..].to_vec())
}

/// CANVASFORGE-OPFS-01：返回自上次 drain 以来已定稿的 ZIP 字节；没有新定稿字节时返回空数组。
pub fn pack_drain(session_id: u32) -> Result<Vec<u8>, String> {
    let mut map = sessions().lock().expect("pack session lock");
    let Some(session) = map.get_mut(&session_id) else {
        return Err(error_json("INVALID_SESSION", "session is unknown, finished or cancelled"));
    };
    let state = session.sink.lock().expect("pack sink lock");
    let end = state.safe_len.min(state.data.len());
    let bytes = if end > session.drained_len { state.data[session.drained_len..end].to_vec() } else { Vec::new() };
    session.drained_len = end;
    Ok(bytes)
}

pub fn pack_cancel(session_id: u32) -> String {
    if sessions().lock().expect("pack session lock").remove(&session_id).is_none() {
        return error_json("INVALID_SESSION", "session is unknown, finished or cancelled");
    }
    json!({ "ok": true, "cancelled": true }).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use zip::ZipArchive;

    fn sha(bytes: &[u8]) -> String { super::super::sha256_hex(bytes) }

    fn manifest(asset_bytes: &[u8], path: &str) -> Value {
        json!({
            "format": "canvasforge",
            "containerVersion": 1,
            "documentSchemaVersion": 1,
            "document": "document.json",
            "assets": [{ "id": "a1", "kind": "original", "path": path, "mimeType": "image/png", "byteSize": asset_bytes.len(), "checksum": { "algorithm": "sha256", "value": sha(asset_bytes) }, "sampleType": "u8", "alphaMode": "straight" }],
            "createdAt": "2026-01-01T00:00:00Z",
            "updatedAt": "2026-01-01T00:00:00Z",
            "generator": "@canvasforge/editor",
            "extensions": {}
        })
    }

    fn begin(asset_bytes: &[u8], path: &str) -> Value {
        let request = json!({
            "manifest": manifest(asset_bytes, path),
            "document": { "id": "doc", "name": "Doc", "canvas": { "width": 2, "height": 2 }, "layers": {}, "rootLayerIds": [], "assets": {} },
            "previewPngBase64": null
        });
        serde_json::from_str(&pack_begin_json(&request.to_string())).unwrap()
    }

    #[test]
    fn streams_assets_and_unpacks_with_checksums() {
        let bytes = b"\x89PNG\r\n\x1a\nstreamed-asset-bytes";
        let begin_result = begin(bytes, "assets/original/a1.png");
        let session = begin_result["sessionId"].as_u64().unwrap() as u32;
        let added = pack_add_asset(session, "assets/original/a1.png", bytes);
        assert_eq!(serde_json::from_str::<Value>(&added).unwrap()["ok"], true);
        let output = pack_finish(session).unwrap();
        assert_eq!(&output[..4], b"PK\x03\x04");
        let unpack: Value = serde_json::from_str(&super::super::unpack_project_json(&output)).unwrap();
        assert_eq!(unpack["ok"], true);
        assert_eq!(unpack["document"]["id"], "doc");
        let asset = &unpack["assets"][0];
        assert_eq!(asset["id"], "a1");
        assert_eq!(asset["bytesBase64"], BASE64.encode(bytes));
        assert_eq!(asset["checksum"]["value"], sha(bytes));
        let mut archive = ZipArchive::new(Cursor::new(output)).unwrap();
        let names: Vec<String> = (0..archive.len()).map(|index| archive.by_index(index).unwrap().name().to_string()).collect();
        assert_eq!(names[0], "manifest.json");
        assert_eq!(names[1], "document.json");
        assert!(names.contains(&"assets/original/a1.png".to_string()));
    }

    #[test]
    fn rejects_checksum_size_path_and_session_errors() {
        let bytes = b"\x89PNG\r\n\x1a\npayload";
        let begin_result = begin(bytes, "assets/original/a1.png");
        let session = begin_result["sessionId"].as_u64().unwrap() as u32;
        let bad = pack_add_asset(session, "assets/original/a1.png", &vec![b'x'; bytes.len()]);
        assert_eq!(serde_json::from_str::<Value>(&bad).unwrap()["error"]["code"], "CHECKSUM_MISMATCH");
        assert!(pack_finish(session).is_err(), "failed session must not finish");
        let begin_result = begin(bytes, "assets/original/a1.png");
        let session = begin_result["sessionId"].as_u64().unwrap() as u32;
        assert_eq!(serde_json::from_str::<Value>(&pack_add_asset(session, "../evil.png", bytes)).unwrap()["error"]["code"], "ENTRY_MISMATCH");
        assert_eq!(serde_json::from_str::<Value>(&pack_cancel(session)).unwrap()["ok"], true);
        assert_eq!(serde_json::from_str::<Value>(&pack_cancel(session)).unwrap()["error"]["code"], "INVALID_SESSION");
        let begin_result = begin(bytes, "assets/original/a1.png");
        let session = begin_result["sessionId"].as_u64().unwrap() as u32;
        let error = pack_finish(session).unwrap_err();
        assert!(error.contains("ENTRY_MISMATCH"));
    }

    #[test]
    fn rejects_unsafe_manifest_paths() {
        let bytes = b"x";
        let request = json!({ "manifest": manifest(bytes, "../evil.png"), "document": { "id": "d" } });
        let result: Value = serde_json::from_str(&pack_begin_json(&request.to_string())).unwrap();
        assert_eq!(result["error"]["code"], "UNSAFE_ENTRY");
    }
    #[test]
    fn enforces_shared_write_limits_and_failed_sessions_cannot_finish() {
        assert_eq!(limits_exceeded(MAX_ENTRY_COUNT as u32 + 1, 0, 0).unwrap().0, "ENTRY_LIMIT");
        assert_eq!(limits_exceeded(1, MAX_TOTAL_UNCOMPRESSED_BYTES + 1, 1).unwrap().0, "TOTAL_TOO_LARGE");
        assert_eq!(limits_exceeded(1, 0, MAX_ENTRY_UNCOMPRESSED_BYTES + 1).unwrap().0, "ENTRY_TOO_LARGE");

        let big_document = "x".repeat(MAX_JSON_ENTRY_BYTES as usize + 1);
        let request = json!({ "manifest": json!({ "assets": [] }), "document": { "id": "d", "payload": big_document } });
        let result: Value = serde_json::from_str(&pack_begin_json(&request.to_string())).unwrap();
        assert_eq!(result["error"]["code"], "JSON_TOO_LARGE");

        let too_many_assets: Vec<Value> = (0..=MAX_ENTRY_COUNT).map(|index| json!({
            "id": format!("a{index}"),
            "kind": "original",
            "path": format!("assets/original/a{index}.png"),
            "byteSize": 1,
            "checksum": { "algorithm": "sha256", "value": "00" },
        })).collect();
        let request = json!({ "manifest": json!({ "assets": too_many_assets }), "document": { "id": "d" } });
        let result: Value = serde_json::from_str(&pack_begin_json(&request.to_string())).unwrap();
        assert_eq!(result["error"]["code"], "ENTRY_LIMIT");
    }

    #[test]
    fn streams_declared_metadata_entries_and_rejects_missing_or_extra() {
        let bytes = b"asset";
        let mut begin_manifest = manifest(bytes, "assets/original/a1.png");
        begin_manifest["metadata"] = json!({ "metadata/note.json": { "byteSize": 2 } });
        let request = json!({ "manifest": begin_manifest, "document": { "id": "doc" } });
        let begin_value: Value = serde_json::from_str(&pack_begin_json(&request.to_string())).unwrap();
        let session = begin_value["sessionId"].as_u64().unwrap() as u32;
        assert_eq!(serde_json::from_str::<Value>(&pack_add_entry(session, "metadata/other.json", "json", b"{}")).unwrap()["error"]["code"], "ENTRY_MISMATCH");
        let begin_value: Value = serde_json::from_str(&pack_begin_json(&request.to_string())).unwrap();
        let session = begin_value["sessionId"].as_u64().unwrap() as u32;
        assert_eq!(serde_json::from_str::<Value>(&pack_add_asset(session, "assets/original/a1.png", bytes)).unwrap()["ok"], true);
        let error = pack_finish(session).unwrap_err();
        assert!(error.contains("MISSING_ASSET"));

        let begin_value: Value = serde_json::from_str(&pack_begin_json(&request.to_string())).unwrap();
        let session = begin_value["sessionId"].as_u64().unwrap() as u32;
        assert_eq!(serde_json::from_str::<Value>(&pack_add_asset(session, "assets/original/a1.png", bytes)).unwrap()["ok"], true);
        assert_eq!(serde_json::from_str::<Value>(&pack_add_entry(session, "metadata/note.json", "json", b"{}")).unwrap()["ok"], true);
        let output = pack_finish(session).unwrap();
        let unpack: Value = serde_json::from_str(&super::super::unpack_project_json(&output)).unwrap();
        assert_eq!(unpack["metadata"]["metadata/note.json"]["bytesBase64"], BASE64.encode(b"{}"));
        assert_eq!(unpack["manifest"]["metadata"]["metadata/note.json"]["byteSize"], 2);
    }

    #[test]
    fn no_metadata_project_has_no_empty_metadata_entry() {
        let bytes = b"asset";
        let request = json!({ "manifest": manifest(bytes, "assets/original/a1.png"), "document": { "id": "doc" } });
        let begin_value: Value = serde_json::from_str(&pack_begin_json(&request.to_string())).unwrap();
        let session = begin_value["sessionId"].as_u64().unwrap() as u32;
        assert_eq!(serde_json::from_str::<Value>(&pack_add_asset(session, "assets/original/a1.png", bytes)).unwrap()["ok"], true);
        let output = pack_finish(session).unwrap();
        let unpack: Value = serde_json::from_str(&super::super::unpack_project_json(&output)).unwrap();
        assert!(unpack["manifest"].get("metadata").is_none());
        assert_eq!(unpack["metadata"], json!({}));
    }

    #[test]
    fn one_shot_without_metadata_omits_manifest_metadata_and_entries() {
        let bytes = b"asset";
        let request = json!({
            "manifest": manifest(bytes, "assets/original/a1.png"),
            "document": { "id": "doc" },
            "assets": [{ "id": "a1", "kind": "original", "path": "assets/original/a1.png", "mimeType": "image/png", "bytesBase64": BASE64.encode(bytes) }]
        });
        let output = super::super::pack_project_json(&request.to_string()).unwrap();
        let unpack: Value = serde_json::from_str(&super::super::unpack_project_json(&output)).unwrap();
        assert!(unpack["manifest"].get("metadata").is_none());
        assert_eq!(unpack["metadata"], json!({}));
    }

    #[test]
    fn one_shot_metadata_mime_roundtrips_and_legacy_defaults_to_octet() {
        let bytes = b"asset";
        let request = json!({
            "manifest": manifest(bytes, "assets/original/a1.png"),
            "document": { "id": "doc" },
            "assets": [{ "id": "a1", "kind": "original", "path": "assets/original/a1.png", "mimeType": "image/png", "bytesBase64": BASE64.encode(bytes) }],
            "metadata": {
                "note.json": { "bytesBase64": BASE64.encode(b"{\"a\":1}"), "mimeType": "application/json" },
                "image.png": { "bytesBase64": BASE64.encode(b"png"), "mimeType": "image/png" },
                "legacy.bin": { "bytesBase64": BASE64.encode(b"legacy") }
            }
        });
        let output = super::super::pack_project_json(&request.to_string()).unwrap();
        let unpack: Value = serde_json::from_str(&super::super::unpack_project_json(&output)).unwrap();
        assert_eq!(unpack["metadata"]["metadata/note.json"]["mimeType"], "application/json");
        assert_eq!(unpack["metadata"]["metadata/image.png"]["mimeType"], "image/png");
        assert_eq!(unpack["metadata"]["metadata/legacy.bin"]["mimeType"], "application/octet-stream");
        assert_eq!(unpack["manifest"]["metadata"]["metadata/note.json"]["mimeType"], "application/json");
        assert!(unpack["manifest"]["metadata"]["metadata/legacy.bin"].get("mimeType").is_none());

        // 旧容器（manifest ref 无 mimeType）解包回退 octet-stream，不失败。
        let mut legacy = unpack["manifest"].clone();
        legacy["metadata"]["metadata/note.json"].as_object_mut().unwrap().remove("mimeType");
        let legacy_bytes = BASE64.decode(unpack["metadata"]["metadata/note.json"]["bytesBase64"].as_str().unwrap()).unwrap();
        let legacy_request = json!({
            "manifest": legacy,
            "document": unpack["document"],
            "assets": [{ "id": "a1", "kind": "original", "path": "assets/original/a1.png", "mimeType": "image/png", "bytesBase64": BASE64.encode(bytes) }],
            "metadata": { "note.json": { "bytesBase64": BASE64.encode(&legacy_bytes) } }
        });
        let legacy_output = super::super::pack_project_json(&legacy_request.to_string()).unwrap();
        let legacy_unpack: Value = serde_json::from_str(&super::super::unpack_project_json(&legacy_output)).unwrap();
        assert_eq!(legacy_unpack["metadata"]["metadata/note.json"]["mimeType"], "application/octet-stream");
    }

    #[test]
    fn streaming_metadata_mime_is_validated_and_roundtrips() {
        let bytes = b"asset";
        let mut begin_manifest = manifest(bytes, "assets/original/a1.png");
        begin_manifest["metadata"] = json!({ "metadata/note.json": { "byteSize": 2, "mimeType": "application/json" } });
        let request = json!({ "manifest": begin_manifest, "document": { "id": "doc" } });
        let begin_value: Value = serde_json::from_str(&pack_begin_json(&request.to_string())).unwrap();
        let session = begin_value["sessionId"].as_u64().unwrap() as u32;
        assert_eq!(serde_json::from_str::<Value>(&pack_add_asset(session, "assets/original/a1.png", bytes)).unwrap()["ok"], true);
        assert_eq!(serde_json::from_str::<Value>(&pack_add_entry(session, "metadata/note.json", "json", b"{}")).unwrap()["ok"], true);
        let output = pack_finish(session).unwrap();
        let unpack: Value = serde_json::from_str(&super::super::unpack_project_json(&output)).unwrap();
        assert_eq!(unpack["metadata"]["metadata/note.json"]["mimeType"], "application/json");

        let mut invalid = begin_manifest.clone();
        invalid["metadata"]["metadata/note.json"]["mimeType"] = json!(42);
        let invalid_request = json!({ "manifest": invalid, "document": { "id": "doc" } });
        let invalid_result: Value = serde_json::from_str(&pack_begin_json(&invalid_request.to_string())).unwrap();
        assert_eq!(invalid_result["ok"], false);
        assert_eq!(invalid_result["error"]["code"], "INVALID_MANIFEST");
    }

    #[test]
    fn drain_chunks_concatenate_to_the_same_zip_and_unpack_cleanly() {
        let bytes = b"asset";
        let mut begin_manifest = manifest(bytes, "assets/original/a1.png");
        begin_manifest["metadata"] = json!({ "metadata/note.json": { "byteSize": 2 } });
        let request = json!({ "manifest": begin_manifest, "document": { "id": "doc" } });
        let request_string = request.to_string();

        let begin_full: Value = serde_json::from_str(&pack_begin_json(&request_string)).unwrap();
        let full_session = begin_full["sessionId"].as_u64().unwrap() as u32;
        assert_eq!(serde_json::from_str::<Value>(&pack_add_asset(full_session, "assets/original/a1.png", bytes)).unwrap()["ok"], true);
        assert_eq!(serde_json::from_str::<Value>(&pack_add_entry(full_session, "metadata/note.json", "json", b"{}")).unwrap()["ok"], true);
        let full = pack_finish(full_session).unwrap();

        let begin_chunked: Value = serde_json::from_str(&pack_begin_json(&request_string)).unwrap();
        let session = begin_chunked["sessionId"].as_u64().unwrap() as u32;
        let mut chunks = Vec::new();
        chunks.extend(pack_drain(session).unwrap());
        assert_eq!(serde_json::from_str::<Value>(&pack_add_asset(session, "assets/original/a1.png", bytes)).unwrap()["ok"], true);
        chunks.extend(pack_drain(session).unwrap());
        assert!(pack_drain(session).unwrap().is_empty());
        assert_eq!(serde_json::from_str::<Value>(&pack_add_entry(session, "metadata/note.json", "json", b"{}")).unwrap()["ok"], true);
        chunks.extend(pack_drain(session).unwrap());
        chunks.extend(pack_finish_drained(session).unwrap());
        assert_eq!(chunks, full);
        let unpack: Value = serde_json::from_str(&super::super::unpack_project_json(&chunks)).unwrap();
        assert_eq!(unpack["ok"], true);

        let begin_finish_after_drain: Value = serde_json::from_str(&pack_begin_json(&request_string)).unwrap();
        let session2 = begin_finish_after_drain["sessionId"].as_u64().unwrap() as u32;
        assert_eq!(serde_json::from_str::<Value>(&pack_add_asset(session2, "assets/original/a1.png", bytes)).unwrap()["ok"], true);
        assert_eq!(serde_json::from_str::<Value>(&pack_add_entry(session2, "metadata/note.json", "json", b"{}")).unwrap()["ok"], true);
        let _ = pack_drain(session2).unwrap();
        let full_after_drain = pack_finish(session2).unwrap();
        assert_eq!(full_after_drain, full);
    }

    #[test]
    fn drain_rejects_unknown_or_finished_sessions() {
        assert!(pack_drain(999_999).is_err());
        let request = json!({ "manifest": manifest(b"asset", "assets/original/a1.png"), "document": { "id": "doc" } });
        let begin: Value = serde_json::from_str(&pack_begin_json(&request.to_string())).unwrap();
        let session = begin["sessionId"].as_u64().unwrap() as u32;
        assert_eq!(serde_json::from_str::<Value>(&pack_cancel(session)).unwrap()["ok"], true);
        assert!(pack_drain(session).is_err());
        assert!(pack_finish_drained(session).is_err());
    }

}
