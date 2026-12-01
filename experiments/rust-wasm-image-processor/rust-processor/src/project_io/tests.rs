use super::*;
use serde_json::json;

/// 1×1 合法 PNG（确定性小夹具；不提交二进制资产）。
const PNG_BASE64: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

fn png() -> Vec<u8> {
    BASE64.decode(PNG_BASE64).unwrap()
}

fn b64(bytes: &[u8]) -> String {
    BASE64.encode(bytes)
}

fn pack_request_value() -> Value {
    json!({
        "manifest": {
            "unknownManifest": { "deep": [true, 1, { "x": "kept" }] },
            "previewSourceRevision": 42
        },
        "document": {
            "documentSchemaVersion": 1,
            "id": "doc",
            "name": "Doc",
            "canvas": { "width": 1, "height": 1, "background": { "kind": "solid", "color": "#ffffff" } },
            "metadata": { "revision": 42, "unknownDocument": { "kept": true } },
            "layers": {},
            "rootLayerIds": [],
            "assets": {}
        },
        "documentSchemaVersion": 1,
        "assets": [{
            "id": "asset-1",
            "kind": "original",
            "mimeType": "image/png",
            "width": 1,
            "height": 1,
            "sampleType": "u8",
            "alphaMode": "straight",
            "colorSpace": { "kind": "srgb", "iccProfilePath": null },
            "transferFunction": "srgb",
            "unknownAssetField": { "kept": [1, 2, 3] },
            "sourceRevision": { "documentRevision": 42, "assetId": null, "revision": 1 },
            "bytesBase64": b64(&png())
        }, {
            "id": "asset-2",
            "kind": "unknown-kind",
            "mimeType": "application/octet-stream",
            "bytesBase64": b64(b"plain-bytes"),
            "sourceRevision": { "documentRevision": 42, "assetId": null, "revision": 1 },
            "unknownSecond": "yes"
        }],
        "pluginData": {
            "acme.plugin": {
                "dataSchemaVersion": 7,
                "pluginVersion": "1.2.3",
                "settings": { "enabled": true },
                "blobs": [{ "path": "blob.bin", "bytesBase64": b64(b"plugin-blob") }]
            },
            "future.plugin": {
                "dataSchemaVersion": 99,
                "pluginVersion": "9.0.0",
                "blobs": [{ "path": "nested/blob.dat", "bytesBase64": b64(b"future-blob") }]
            }
        },
        "metadata": { "icc": b64(b"icc-profile") },
        "preview": { "bytesBase64": b64(&png()), "mimeType": "image/png" },
        "createdAt": "2026-10-12T08:00:00Z",
        "updatedAt": "2026-10-13T09:30:00Z",
        "generator": "@canvasforge/test",
        "extensions": { "acme.noncritical": { "critical": false, "value": "kept" } }
    })
}

fn pack(request: Value) -> Vec<u8> {
    pack_project(serde_json::from_value(request).expect("pack request shape")).expect("pack succeeds")
}

fn unpack(bytes: &[u8]) -> Value {
    serde_json::from_str(&unpack_project_json(bytes)).expect("unpack response is JSON")
}

fn asset_entry(id: &str, kind: &str, path: &str, bytes: &[u8]) -> Value {
    json!({
        "id": id,
        "kind": kind,
        "path": path,
        "mimeType": "image/png",
        "byteSize": bytes.len() as u64,
        "width": 1,
        "height": 1,
        "sampleType": "u8",
        "alphaMode": "straight",
        "checksum": { "algorithm": "sha256", "value": sha256_hex(bytes) }
    })
}

fn manifest(extra: Value) -> Value {
    let mut value = json!({
        "format": "mopng",
        "containerVersion": 1,
        "documentSchemaVersion": 1,
        "document": "document.json",
        "assets": [],
        "pluginData": {},
        "createdAt": "2026-10-12T08:00:00Z",
        "updatedAt": "2026-10-12T08:00:00Z",
        "generator": "@canvasforge/test",
        "extensions": {}
    });
    for (key, entry) in extra.as_object().cloned().unwrap_or_default() {
        value.as_object_mut().unwrap().insert(key, entry);
    }
    value
}


/// 最小 STORE ZIP 构造器（测试用）：允许重复条目名（zip crate 的 writer 会拒绝重复名，
/// 但真实容器可能被篡改成重复条目；reader 必须拒绝）。
fn manual_store_zip(entries: &[(&str, &[u8])]) -> Vec<u8> {
    fn crc32(bytes: &[u8]) -> u32 {
        let mut crc = 0xffff_ffffu32;
        for byte in bytes {
            crc ^= u32::from(*byte);
            for _ in 0..8 {
                let mask = (crc & 1).wrapping_neg();
                crc = (crc >> 1) ^ (0xedb8_8320 & mask);
            }
        }
        !crc
    }
    let mut output = Vec::new();
    let mut central = Vec::new();
    for (name, bytes) in entries {
        let offset = output.len() as u32;
        let crc = crc32(bytes);
        let size = bytes.len() as u32;
        let name_bytes = name.as_bytes();
        // local file header
        output.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        output.extend_from_slice(&20u16.to_le_bytes());
        output.extend_from_slice(&0u16.to_le_bytes());
        output.extend_from_slice(&0u16.to_le_bytes());
        output.extend_from_slice(&0u16.to_le_bytes());
        output.extend_from_slice(&0u16.to_le_bytes());
        output.extend_from_slice(&crc.to_le_bytes());
        output.extend_from_slice(&size.to_le_bytes());
        output.extend_from_slice(&size.to_le_bytes());
        output.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        output.extend_from_slice(&0u16.to_le_bytes());
        output.extend_from_slice(name_bytes);
        output.extend_from_slice(bytes);
        // central directory header
        central.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
        central.extend_from_slice(&20u16.to_le_bytes());
        central.extend_from_slice(&20u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&crc.to_le_bytes());
        central.extend_from_slice(&size.to_le_bytes());
        central.extend_from_slice(&size.to_le_bytes());
        central.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u32.to_le_bytes());
        central.extend_from_slice(&offset.to_le_bytes());
        central.extend_from_slice(name_bytes);
    }
    let central_offset = output.len() as u32;
    output.extend_from_slice(&central);
    let central_size = central.len() as u32;
    output.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    output.extend_from_slice(&0u16.to_le_bytes());
    output.extend_from_slice(&0u16.to_le_bytes());
    output.extend_from_slice(&(entries.len() as u16).to_le_bytes());
    output.extend_from_slice(&(entries.len() as u16).to_le_bytes());
    output.extend_from_slice(&central_size.to_le_bytes());
    output.extend_from_slice(&central_offset.to_le_bytes());
    output.extend_from_slice(&0u16.to_le_bytes());
    output
}

fn raw_zip(entries: &[(&str, Vec<u8>, CompressionMethod)]) -> Vec<u8> {
    let cursor = Cursor::new(Vec::new());
    let mut zip = ZipWriter::new(cursor);
    for (name, bytes, method) in entries {
        zip.start_file(name, SimpleFileOptions::default().compression_method(*method)).unwrap();
        zip.write_all(bytes).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

fn container_with(manifest: Value, document: Value, extra_entries: &[(&str, Vec<u8>)]) -> Vec<u8> {
    let mut entries: Vec<(&str, Vec<u8>, CompressionMethod)> = vec![
        (MANIFEST_ENTRY, serde_json::to_vec(&manifest).unwrap(), CompressionMethod::Deflated),
        (DOCUMENT_ENTRY, serde_json::to_vec(&document).unwrap(), CompressionMethod::Deflated),
    ];
    for (name, bytes) in extra_entries {
        entries.push((name, bytes.clone(), CompressionMethod::Stored));
    }
    raw_zip(&entries)
}

fn error_code(response: &Value) -> String {
    response["error"]["code"].as_str().unwrap_or_default().to_string()
}

fn diagnostic_codes(response: &Value) -> Vec<String> {
    response["diagnostics"]
        .as_array()
        .map(|items| items.iter().filter_map(|item| item["code"].as_str().map(str::to_string)).collect())
        .unwrap_or_default()
}

fn repack(unpacked: &Value) -> Value {
    let mut assets = Vec::new();
    for asset in unpacked["assets"].as_array().cloned().unwrap_or_default() {
        let mut asset = asset.as_object().cloned().unwrap_or_default();
        asset.remove("state");
        assets.push(Value::Object(asset));
    }
    let mut request = json!({
        "manifest": unpacked["manifest"].clone(),
        "document": unpacked["document"].clone(),
        "documentSchemaVersion": unpacked["documentSchemaVersion"].clone(),
        "assets": assets,
        "pluginData": unpacked["pluginData"].clone(),
        "metadata": unpacked["metadata"].clone(),
        "preview": unpacked["preview"].clone(),
        "thumbnail": unpacked["thumbnail"].clone(),
    });
    if request["preview"].is_null() { request.as_object_mut().unwrap().remove("preview"); }
    if request["thumbnail"].is_null() { request.as_object_mut().unwrap().remove("thumbnail"); }
    request
}

#[test]
fn packs_and_unpacks_with_checksums_preview_and_unknown_fields() {
    let bytes = pack(pack_request_value());
    let unpacked = unpack(&bytes);
    assert_eq!(unpacked["ok"], true);
    assert_eq!(unpacked["manifest"]["format"], "mopng");
    assert_eq!(unpacked["manifest"]["containerVersion"], 1);
    assert_eq!(unpacked["manifest"]["documentSchemaVersion"], 1);
    assert_eq!(unpacked["document"]["documentSchemaVersion"], 1);
    assert_eq!(unpacked["migrations"], json!([]));
    // 未知 manifest / document / asset 字段全部保留。
    assert_eq!(unpacked["manifest"]["unknownManifest"]["deep"][0], true);
    assert_eq!(unpacked["document"]["metadata"]["unknownDocument"]["kept"], true);
    let assets = unpacked["assets"].as_array().unwrap();
    assert_eq!(assets.len(), 2);
    assert_eq!(assets[0]["unknownAssetField"]["kept"], json!([1, 2, 3]));
    assert_eq!(assets[1]["unknownSecond"], "yes");
    assert_eq!(assets[1]["kind"], "unknown-kind");
    assert_eq!(assets[0]["checksum"]["algorithm"], "sha256");
    assert_eq!(assets[0]["checksum"]["value"], sha256_hex(&png()));
    assert_eq!(assets[0]["byteSize"], png().len() as u64);
    assert_eq!(assets[0]["bytesBase64"], b64(&png()));
    // pluginData / metadata / preview 字节级保留。
    assert_eq!(unpacked["pluginData"]["acme.plugin"]["dataSchemaVersion"], 7);
    assert_eq!(
        unpacked["pluginData"]["future.plugin"]["blobs"][0]["bytesBase64"],
        b64(b"future-blob")
    );
    assert_eq!(unpacked["metadata"][0], Value::Null);
    let metadata_map = unpacked["metadata"].as_object().unwrap();
    assert_eq!(metadata_map["metadata/icc"]["bytesBase64"], b64(b"icc-profile"));
    assert_eq!(unpacked["preview"]["bytesBase64"], b64(&png()));
    assert_eq!(unpacked["preview"]["stale"], false);
    assert_eq!(unpacked["thumbnail"], Value::Null);
    assert_eq!(unpacked["recovery"]["mode"], "normal");
    assert_eq!(unpacked["recovery"]["writable"], true);
    assert!(diagnostic_codes(&unpacked).is_empty());
}

#[test]
fn computes_sha256_and_byte_size_on_write() {
    let bytes = pack(json!({
        "document": { "documentSchemaVersion": 1, "id": "doc", "metadata": { "revision": 1 } },
        "assets": [{ "id": "hello", "kind": "original", "mimeType": "application/octet-stream", "bytesBase64": b64(b"hello") }]
    }));
    let unpacked = unpack(&bytes);
    let asset = &unpacked["assets"][0];
    assert_eq!(asset["byteSize"], 5);
    assert_eq!(asset["checksum"]["value"], "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
    assert_eq!(asset["bytesBase64"], b64(b"hello"));
}

#[test]
fn unknown_fields_and_versions_round_trip_idempotently() {
    let first = unpack(&pack(pack_request_value()));
    let second = unpack(&pack(repack(&first)));
    assert_eq!(second["ok"], true);
    assert_eq!(second["manifest"]["containerVersion"], 1);
    assert_eq!(second["manifest"]["documentSchemaVersion"], 1);
    assert_eq!(second["manifest"]["unknownManifest"], first["manifest"]["unknownManifest"]);
    assert_eq!(second["document"]["metadata"]["unknownDocument"], first["document"]["metadata"]["unknownDocument"]);
    assert_eq!(second["assets"][0]["unknownAssetField"], first["assets"][0]["unknownAssetField"]);
    assert_eq!(second["assets"][1]["kind"], first["assets"][1]["kind"]);
    assert_eq!(second["assets"][1]["path"], first["assets"][1]["path"]);
    assert_eq!(second["pluginData"]["future.plugin"]["dataSchemaVersion"], 99);
    assert_eq!(
        second["pluginData"]["acme.plugin"]["blobs"][0]["bytesBase64"],
        b64(b"plugin-blob")
    );
    assert_eq!(second["manifest"]["extensions"]["acme.noncritical"]["value"], "kept");
}

#[test]
fn f01_f09_legacy_migration_is_explicit_and_conservative() {
    let mask_asset = json!({
        "id": "legacy-mask",
        "kind": "mask",
        "path": "assets/mask/legacy-mask.png",
        "mimeType": "image/png",
        "width": 1,
        "height": 1
    });
    let legacy_manifest = json!({
        "format": "mopng",
        "containerVersion": 1,
        "document": "document.json",
        "assets": [mask_asset],
        "pluginData": {},
        "createdAt": "2026-10-12T08:00:00Z",
        "updatedAt": "2026-10-12T08:00:00Z"
    });
    let legacy_document = json!({
        "id": "legacy",
        "name": "Legacy",
        "layers": {},
        "rootLayerIds": []
    });
    let bytes = container_with(legacy_manifest, legacy_document, &[("assets/mask/legacy-mask.png", png())]);
    let unpacked = unpack(&bytes);
    assert_eq!(unpacked["ok"], true);
    assert_eq!(unpacked["document"]["documentSchemaVersion"], 1);
    assert_eq!(unpacked["migrations"][0]["from"], 0);
    assert_eq!(unpacked["migrations"][0]["to"], 1);
    let codes = diagnostic_codes(&unpacked);
    assert!(codes.contains(&"MIGRATED_MASK_ALPHA_MODE".to_string()), "codes: {codes:?}");
    assert!(codes.contains(&"MIGRATED_ASSET_CHECKSUM".to_string()), "codes: {codes:?}");
    assert!(codes.contains(&"SOURCE_REVISION_UNKNOWN".to_string()), "codes: {codes:?}");
    let asset = &unpacked["assets"][0];
    assert_eq!(asset["alphaMode"], "straight");
    assert_eq!(asset["sampleType"], "u8");
    assert_eq!(asset["checksum"]["value"], sha256_hex(&png()));
    // 不编造可信 revision：legacy document 保持无 metadata.revision。
    assert_eq!(unpacked["document"]["metadata"], Value::Null);
    // 迁移产物可被再次读取（版本稳定、不重复迁移）。
    let second = unpack(&pack(repack(&unpacked)));
    assert_eq!(second["document"]["documentSchemaVersion"], 1);
    assert_eq!(second["migrations"], json!([]));
}

#[test]
fn f03_missing_assets_are_partial_not_fatal() {
    let present = png();
    let manifest = manifest(json!({
        "assets": [
            asset_entry("present", "original", "assets/original/present.png", &present),
            asset_entry("missing-mask", "mask", "assets/mask/missing.png", &present),
            asset_entry("missing-derived", "derived", "assets/derived/missing.png", &present)
        ]
    }));
    let document = json!({ "documentSchemaVersion": 1, "id": "doc", "metadata": { "revision": 1 } });
    let bytes = container_with(manifest, document, &[("assets/original/present.png", present)]);
    let unpacked = unpack(&bytes);
    assert_eq!(unpacked["ok"], true);
    let codes = diagnostic_codes(&unpacked);
    assert_eq!(codes.iter().filter(|code| *code == "MISSING_ASSET").count(), 2);
    assert_eq!(unpacked["assets"].as_array().unwrap().len(), 3);
    assert_eq!(unpacked["assets"][1]["id"], "missing-mask");
    assert_eq!(unpacked["assets"][1]["state"], "missing");
    assert_eq!(unpacked["recovery"]["mode"], "partial");
    assert_eq!(unpacked["recovery"]["writable"], false);
    assert!(unpacked["recovery"]["blockedAssets"].as_array().unwrap().contains(&json!("missing-mask")));
}

#[test]
fn f04_checksum_mismatch_is_asset_level_error() {
    let present = png();
    let mut asset = asset_entry("bad", "original", "assets/original/bad.png", &present);
    asset["checksum"]["value"] = json!("0000000000000000000000000000000000000000000000000000000000000000");
    let manifest = manifest(json!({ "assets": [asset] }));
    let document = json!({ "documentSchemaVersion": 1, "id": "doc", "metadata": { "revision": 1 } });
    let bytes = container_with(manifest, document, &[("assets/original/bad.png", present)]);
    let unpacked = unpack(&bytes);
    assert_eq!(unpacked["ok"], true);
    let mismatch = unpacked["diagnostics"].as_array().unwrap().iter()
        .find(|diagnostic| diagnostic["code"] == "CHECKSUM_MISMATCH")
        .expect("checksum diagnostic");
    assert_eq!(mismatch["assetId"], "bad");
    assert!(mismatch["details"]["expected"].as_str().is_some());
    assert!(mismatch["details"]["actual"].as_str().is_some());
    assert_eq!(mismatch["details"]["expected"], "0000000000000000000000000000000000000000000000000000000000000000");
    assert_eq!(unpacked["assets"][0]["state"], "corrupted");
    assert_eq!(unpacked["recovery"]["mode"], "read-only");
    assert_eq!(unpacked["recovery"]["writable"], false);
}

#[test]
fn f05_unknown_plugin_data_round_trips_byte_for_byte() {
    let first = unpack(&pack(pack_request_value()));
    let second = unpack(&pack(repack(&first)));
    for namespace in ["acme.plugin", "future.plugin"] {
        let first_blob = first["pluginData"][namespace]["blobs"][0]["bytesBase64"].as_str().unwrap().to_string();
        let second_blob = second["pluginData"][namespace]["blobs"][0]["bytesBase64"].as_str().unwrap().to_string();
        assert_eq!(first_blob, second_blob);
        assert_eq!(first["pluginData"][namespace]["dataSchemaVersion"], second["pluginData"][namespace]["dataSchemaVersion"]);
        assert_eq!(first["pluginData"][namespace]["pluginVersion"], second["pluginData"][namespace]["pluginVersion"]);
    }
    assert_eq!(first["pluginData"]["future.plugin"]["dataSchemaVersion"], 99);
    let serialized = serde_json::to_string(&second).unwrap();
    assert!(!serialized.contains("Bearer "));
    assert!(!serialized.contains("token="));
}

#[test]
fn f06_future_container_version_is_rejected_with_preview_recovery() {
    let manifest = json!({
        "format": "mopng",
        "containerVersion": 99,
        "documentSchemaVersion": 1,
        "document": "document.json",
        "assets": [],
        "pluginData": {},
        "preview": "preview.png",
        "createdAt": "2026-10-12T08:00:00Z",
        "updatedAt": "2026-10-12T08:00:00Z",
        "extensions": {}
    });
    let document = json!({ "documentSchemaVersion": 1, "id": "doc", "metadata": { "revision": 1 } });
    let bytes = container_with(manifest, document, &[("preview.png", png())]);
    let unpacked = unpack(&bytes);
    assert_eq!(unpacked["ok"], false);
    assert_eq!(error_code(&unpacked), "FUTURE_CONTAINER_VERSION");
    assert_eq!(unpacked["recovery"]["mode"], "preview-only");
    assert_eq!(unpacked["recovery"]["opened"], false);
    assert_eq!(unpacked["preview"]["bytesBase64"], b64(&png()));
    assert_eq!(unpacked["document"], Value::Null);
    assert_eq!(unpacked["assets"], Value::Null);
}

#[test]
fn f07_unknown_critical_extension_rejects_but_noncritical_round_trips() {
    let document = json!({ "documentSchemaVersion": 1, "id": "doc", "metadata": { "revision": 1 } });
    let critical = manifest(json!({ "extensions": { "future.critical": { "critical": true, "x": 1 } } }));
    let critical_bytes = container_with(critical, document.clone(), &[("preview.png", png())]);
    let rejected = unpack(&critical_bytes);
    assert_eq!(rejected["ok"], false);
    assert_eq!(error_code(&rejected), "UNKNOWN_CRITICAL_EXTENSION");
    assert_eq!(rejected["recovery"]["mode"], "preview-only");

    let noncritical = manifest(json!({ "extensions": { "future.optional": { "critical": false, "nested": { "kept": true } } } }));
    let accepted = unpack(&container_with(noncritical, document, &[("preview.png", png())]));
    assert_eq!(accepted["ok"], true);
    assert_eq!(accepted["manifest"]["extensions"]["future.optional"]["nested"]["kept"], true);
    let again = unpack(&pack(repack(&accepted)));
    assert_eq!(again["manifest"]["extensions"]["future.optional"]["nested"]["kept"], true);
}

#[test]
fn f08_corrupt_truncated_and_unsafe_paths_are_rejected() {
    let valid = pack(pack_request_value());
    let truncated = unpack(&valid[..valid.len() - 10]);
    assert_eq!(truncated["ok"], false);
    assert_eq!(error_code(&truncated), "CONTAINER_CORRUPT");

    let document = json!({ "documentSchemaVersion": 1, "id": "doc", "metadata": { "revision": 1 } });
    let manifest = manifest(json!({}));
    let unsafe_bytes = raw_zip(&[
        (MANIFEST_ENTRY, serde_json::to_vec(&manifest).unwrap(), CompressionMethod::Deflated),
        (DOCUMENT_ENTRY, serde_json::to_vec(&document).unwrap(), CompressionMethod::Deflated),
        ("../evil.png", png(), CompressionMethod::Stored),
    ]);
    let unsafe_unpack = unpack(&unsafe_bytes);
    assert_eq!(unsafe_unpack["ok"], false);
    assert_eq!(error_code(&unsafe_unpack), "UNSAFE_ENTRY");

    let absolute_bytes = raw_zip(&[
        (MANIFEST_ENTRY, serde_json::to_vec(&manifest).unwrap(), CompressionMethod::Deflated),
        (DOCUMENT_ENTRY, serde_json::to_vec(&document).unwrap(), CompressionMethod::Deflated),
        ("/tmp/evil.png", png(), CompressionMethod::Stored),
    ]);
    assert_eq!(unpack(&absolute_bytes)["error"]["code"], "UNSAFE_ENTRY");

    let manifest_bytes = serde_json::to_vec(&manifest).unwrap();
    let document_bytes = serde_json::to_vec(&document).unwrap();
    let png_bytes = png();
    let duplicate_bytes = manual_store_zip(&[
        (MANIFEST_ENTRY, &manifest_bytes),
        (DOCUMENT_ENTRY, &document_bytes),
        ("assets/original/a.png", &png_bytes),
        ("assets/original/a.png", &png_bytes),
    ]);
    assert_eq!(unpack(&duplicate_bytes)["error"]["code"], "UNSAFE_ENTRY");
}

#[test]
fn f09_missing_version_does_not_fabricate_a_revision() {
    let manifest = json!({
        "format": "mopng",
        "containerVersion": 1,
        "document": "document.json",
        "assets": [{
            "id": "a",
            "kind": "mask",
            "path": "assets/mask/a.png",
            "mimeType": "image/png"
        }],
        "pluginData": {},
        "createdAt": "2026-10-12T08:00:00Z",
        "updatedAt": "2026-10-12T08:00:00Z"
    });
    let document = json!({ "id": "legacy", "layers": {}, "rootLayerIds": [] });
    let bytes = container_with(manifest, document, &[("assets/mask/a.png", png())]);
    let unpacked = unpack(&bytes);
    assert_eq!(unpacked["ok"], true);
    assert_eq!(unpacked["migrations"][0]["from"], 0);
    assert_eq!(unpacked["document"]["documentSchemaVersion"], 1);
    assert!(unpacked["document"]["metadata"].is_null());
    let codes = diagnostic_codes(&unpacked);
    assert!(codes.contains(&"SOURCE_REVISION_UNKNOWN".to_string()));
    assert_eq!(unpacked["assets"][0]["sourceRevision"], Value::Null);
}

#[test]
fn f10_sample_type_and_alpha_mode_are_preserved() {
    let bytes = pack(json!({
        "document": { "documentSchemaVersion": 1, "id": "doc", "metadata": { "revision": 1 } },
        "assets": [
            {
                "id": "f32",
                "kind": "derived",
                "mimeType": "application/octet-stream",
                "width": 4,
                "height": 4,
                "sampleType": "f32",
                "alphaMode": "premultiplied",
                "colorSpace": { "kind": "linear" },
                "transferFunction": "linear",
                "bytesBase64": b64(b"f32-bytes")
            },
            {
                "id": "u16",
                "kind": "depth",
                "mimeType": "application/octet-stream",
                "width": 2,
                "height": 2,
                "sampleType": "u16",
                "alphaMode": "straight",
                "bytesBase64": b64(b"u16-bytes")
            }
        ]
    }));
    let unpacked = unpack(&bytes);
    assert_eq!(unpacked["assets"][0]["sampleType"], "f32");
    assert_eq!(unpacked["assets"][0]["alphaMode"], "premultiplied");
    assert_eq!(unpacked["assets"][0]["colorSpace"]["kind"], "linear");
    assert_eq!(unpacked["assets"][0]["transferFunction"], "linear");
    assert_eq!(unpacked["assets"][1]["sampleType"], "u16");
    assert!(diagnostic_codes(&unpacked).iter().filter(|code| *code == "UNSUPPORTED_SAMPLE_TYPE").count() >= 2);
    assert_eq!(unpacked["recovery"]["writable"], false);
    let again = unpack(&pack(repack(&unpacked)));
    assert_eq!(again["assets"][0]["sampleType"], "f32");
    assert_eq!(again["assets"][0]["alphaMode"], "premultiplied");
}

#[test]
fn preview_revision_mismatch_is_a_warning_and_marks_preview_stale() {
    let mut request = pack_request_value();
    request["manifest"]["previewSourceRevision"] = json!(41);
    let unpacked = unpack(&pack(request));
    assert_eq!(unpacked["ok"], true);
    assert_eq!(unpacked["preview"]["stale"], true);
    let codes = diagnostic_codes(&unpacked);
    assert!(codes.contains(&"PREVIEW_REVISION_MISMATCH".to_string()));
    assert_eq!(unpacked["recovery"]["mode"], "partial");
}

#[test]
fn pack_rejects_invalid_requests_and_unsafe_asset_paths() {
    let invalid_version = pack_project_json(&serde_json::to_string(&json!({
        "document": { "documentSchemaVersion": 2, "id": "doc" },
        "documentSchemaVersion": 2
    })).unwrap());
    let error: Value = serde_json::from_str(&invalid_version.unwrap_err()).unwrap();
    assert_eq!(error["error"]["code"], "INVALID_DOCUMENT");

    let unsafe_path = serde_json::from_value::<PackRequest>(json!({
        "document": { "documentSchemaVersion": 1, "id": "doc" },
        "assets": [{ "id": "a", "kind": "original", "mimeType": "image/png", "path": "../escape.png", "bytesBase64": b64(b"x") }]
    })).unwrap();
    let error = pack_project(unsafe_path).unwrap_err();
    assert_eq!(error.error.code, ProjectIoErrorCode::UnsafeEntry);

    let duplicate = serde_json::from_value::<PackRequest>(json!({
        "document": { "documentSchemaVersion": 1, "id": "doc" },
        "assets": [
            { "id": "a", "kind": "original", "mimeType": "image/png", "bytesBase64": b64(b"x") },
            { "id": "a", "kind": "original", "mimeType": "image/png", "bytesBase64": b64(b"y") }
        ]
    })).unwrap();
    let error = pack_project(duplicate).unwrap_err();
    assert_eq!(error.error.code, ProjectIoErrorCode::DuplicateAssetId);
}

#[test]
fn missing_manifest_and_invalid_manifest_are_fatal() {
    let empty = raw_zip(&[(DOCUMENT_ENTRY, serde_json::to_vec(&json!({ "documentSchemaVersion": 1 })).unwrap(), CompressionMethod::Deflated)]);
    let unpacked = unpack(&empty);
    assert_eq!(unpacked["ok"], false);
    assert_eq!(error_code(&unpacked), "INVALID_MANIFEST");

    let bad_manifest = raw_zip(&[
        (MANIFEST_ENTRY, b"not-json".to_vec(), CompressionMethod::Deflated),
        (DOCUMENT_ENTRY, b"{}".to_vec(), CompressionMethod::Deflated),
    ]);
    assert_eq!(unpack(&bad_manifest)["error"]["code"], "INVALID_MANIFEST");
}

#[test]
fn manifest_format_must_be_mopng() {
    // 文件扩展名与容器 manifest.format 必须同为 .mopng / "mopng"；
    // 旧的 "canvasforge" 取值只能被明确拒绝，不能静默接受。
    assert_eq!(FORMAT_ID, "mopng");
    let document = serde_json::to_vec(&json!({ "documentSchemaVersion": 1, "id": "doc" })).unwrap();

    let legacy = serde_json::to_vec(&manifest(json!({ "format": "canvasforge" }))).unwrap();
    let legacy_zip = raw_zip(&[
        (MANIFEST_ENTRY, legacy, CompressionMethod::Deflated),
        (DOCUMENT_ENTRY, document.clone(), CompressionMethod::Deflated),
    ]);
    let unpacked_legacy = unpack(&legacy_zip);
    assert_eq!(unpacked_legacy["ok"], false);
    assert_eq!(unpacked_legacy["error"]["code"], "INVALID_MANIFEST");
    assert!(unpacked_legacy["error"]["message"]
        .as_str()
        .unwrap()
        .contains("manifest.format must be \"mopng\""));

    let current = serde_json::to_vec(&manifest(json!({}))).unwrap();
    let current_zip = raw_zip(&[
        (MANIFEST_ENTRY, current, CompressionMethod::Deflated),
        (DOCUMENT_ENTRY, document, CompressionMethod::Deflated),
    ]);
    let unpacked_current = unpack(&current_zip);
    assert_eq!(unpacked_current["ok"], true);
    assert_eq!(unpacked_current["manifest"]["format"], "mopng");
}
