//! E5-METADATA-02：PNG/JPEG 图片元信息 + Exif/TIFF 安全解析。
//!
//! - PNG：复用 `png_meta` 的 chunk/CRC 解析，并把 `eXIf` chunk 交给 TIFF 解析器；
//! - JPEG：解析 SOI/APPn/SOF 段，APP1 的 `Exif\0\0` 交给 TIFF 解析器；
//! - TIFF：LE/BE、IFD0→ExifIFD(0x8769)→GPSIFD(0x8825)，严格边界/循环/截断保护。
//!
//! 所有错误结构化返回；坏 Exif 只产生 diagnostics，不阻塞 PNG chunks/JPEG 段展示。

use std::collections::HashSet;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use serde::Serialize;
use serde_json::{json, Value};

use crate::png_meta::{self, PngChunkInfo};

const MAX_IFD_ENTRIES: usize = 512;
const MAX_IFD_DEPTH: usize = 8;
const MAX_VALUE_BYTES: usize = 1 << 20;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MetaDiagnostic {
    pub code: String,
    pub severity: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ifd: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chunk: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExifField {
    pub tag: u16,
    pub tag_hex: String,
    pub name: String,
    pub field_type: u16,
    pub type_name: String,
    pub count: u32,
    pub value: Value,
    pub formatted: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pointer: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExifData {
    pub byte_order: String,
    pub ifd0: Vec<ExifField>,
    pub exif: Vec<ExifField>,
    pub gps: Vec<ExifField>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JpegSegment {
    pub marker: String,
    pub code: String,
    pub offset: usize,
    pub length: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageMetadata {
    pub ok: bool,
    pub format: String,
    pub width: u32,
    pub height: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chunks: Option<Vec<PngChunkInfo>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub png: Option<png_meta::PngMetadataResponse>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub jpeg_segments: Option<Vec<JpegSegment>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exif: Option<ExifData>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub crc_valid: Option<bool>,
    pub diagnostics: Vec<MetaDiagnostic>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageMetadataErrorBody {
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chunk: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageMetadataError {
    pub ok: bool,
    pub error: ImageMetadataErrorBody,
}

#[derive(Debug, Clone)]
struct TiffFailure {
    code: &'static str,
    message: String,
    ifd: Option<String>,
}

impl TiffFailure {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self { code, message: message.into(), ifd: None }
    }

    fn ifd(mut self, ifd: impl Into<String>) -> Self {
        self.ifd = Some(ifd.into());
        self
    }

    fn diagnostic(&self) -> MetaDiagnostic {
        MetaDiagnostic {
            code: self.code.to_string(),
            severity: "error".to_string(),
            message: self.message.clone(),
            ifd: self.ifd.clone(),
            chunk: None,
        }
    }
}

#[derive(Clone, Copy)]
enum ByteOrder {
    Little,
    Big,
}

impl ByteOrder {
    fn u16(self, bytes: &[u8], offset: usize) -> Option<u16> {
        let slice = bytes.get(offset..offset + 2)?;
        Some(match self {
            Self::Little => u16::from_le_bytes([slice[0], slice[1]]),
            Self::Big => u16::from_be_bytes([slice[0], slice[1]]),
        })
    }

    fn u32(self, bytes: &[u8], offset: usize) -> Option<u32> {
        let slice = bytes.get(offset..offset + 4)?;
        Some(match self {
            Self::Little => u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]]),
            Self::Big => u32::from_be_bytes([slice[0], slice[1], slice[2], slice[3]]),
        })
    }
}

fn type_size(field_type: u16) -> Option<usize> {
    Some(match field_type {
        1 | 2 | 6 | 7 => 1,
        3 => 2,
        4 | 9 | 11 => 4,
        5 | 10 | 12 => 8,
        8 => 2,
        _ => return None,
    })
}

fn type_name(field_type: u16) -> &'static str {
    match field_type {
        1 => "BYTE",
        2 => "ASCII",
        3 => "SHORT",
        4 => "LONG",
        5 => "RATIONAL",
        6 => "SBYTE",
        7 => "UNDEFINED",
        8 => "SSHORT",
        9 => "SLONG",
        10 => "SRATIONAL",
        11 => "FLOAT",
        12 => "DOUBLE",
        _ => "UNKNOWN",
    }
}

fn field_name(tag: u16) -> &'static str {
    match tag {
        // IFD0 / TIFF baseline
        0x010F => "Make",
        0x0110 => "Model",
        0x0112 => "Orientation",
        0x011A => "XResolution",
        0x011B => "YResolution",
        0x0128 => "ResolutionUnit",
        0x0131 => "Software",
        0x0132 => "DateTime",
        0x013B => "Artist",
        0x8298 => "Copyright",
        // 指针（不参与普通字段展示）
        0x8769 => "ExifOffset",
        0x8825 => "GPSInfo",
        0xA005 => "InteropOffset",
        // Exif IFD
        0x829A => "ExposureTime",
        0x829D => "FNumber",
        0x8822 => "ExposureProgram",
        0x8827 => "ISOSpeedRatings",
        0x9000 => "ExifVersion",
        0x9003 => "DateTimeOriginal",
        0x9004 => "DateTimeDigitized",
        0x9101 => "ComponentsConfiguration",
        0x9102 => "CompressedBitsPerPixel",
        0x9201 => "ShutterSpeedValue",
        0x9202 => "ApertureValue",
        0x9203 => "BrightnessValue",
        0x9204 => "ExposureBiasValue",
        0x9205 => "MaxApertureValue",
        0x9206 => "SubjectDistance",
        0x9207 => "MeteringMode",
        0x9208 => "LightSource",
        0x9209 => "Flash",
        0x920A => "FocalLength",
        0x927C => "MakerNote",
        0x9286 => "UserComment",
        0x9290 => "SubSecTime",
        0x9291 => "SubSecTimeOriginal",
        0x9292 => "SubSecTimeDigitized",
        0xA000 => "FlashpixVersion",
        0xA001 => "ColorSpace",
        0xA002 => "PixelXDimension",
        0xA003 => "PixelYDimension",
        0xA20E => "FocalPlaneXResolution",
        0xA20F => "FocalPlaneYResolution",
        0xA210 => "FocalPlaneResolutionUnit",
        0xA217 => "SensingMethod",
        0xA300 => "FileSource",
        0xA301 => "SceneType",
        0xA401 => "CustomRendered",
        0xA402 => "ExposureMode",
        0xA403 => "WhiteBalance",
        0xA404 => "DigitalZoomRatio",
        0xA405 => "FocalLengthIn35mmFilm",
        0xA406 => "SceneCaptureType",
        0xA407 => "GainControl",
        0xA408 => "Contrast",
        0xA409 => "Saturation",
        0xA40A => "Sharpness",
        0xA40C => "SubjectDistanceRange",
        0xA420 => "ImageUniqueID",
        0xA430 => "OwnerName",
        0xA431 => "SerialNumber",
        0xA434 => "LensModel",
        0xA435 => "LensSerialNumber",
        // GPS IFD
        0x0000 => "GPSVersionID",
        0x0001 => "GPSLatitudeRef",
        0x0002 => "GPSLatitude",
        0x0003 => "GPSLongitudeRef",
        0x0004 => "GPSLongitude",
        0x0005 => "GPSAltitudeRef",
        0x0006 => "GPSAltitude",
        0x0007 => "GPSTimeStamp",
        0x0008 => "GPSSatellites",
        0x0009 => "GPSStatus",
        0x000A => "GPSMeasureMode",
        0x000B => "GPSDOP",
        0x000C => "GPSSpeedRef",
        0x000D => "GPSSpeed",
        0x000E => "GPSTrackRef",
        0x000F => "GPSTrack",
        0x0010 => "GPSImgDirectionRef",
        0x0011 => "GPSImgDirection",
        0x0012 => "GPSMapDatum",
        0x0013 => "GPSDestLatitudeRef",
        0x0014 => "GPSDestLatitude",
        0x0015 => "GPSDestLongitudeRef",
        0x0016 => "GPSDestLongitude",
        0x0017 => "GPSDestBearingRef",
        0x0018 => "GPSDestBearing",
        0x0019 => "GPSDestDistanceRef",
        0x001A => "GPSDestDistance",
        0x001B => "GPSProcessingMethod",
        0x001C => "GPSAreaInformation",
        0x001D => "GPSDateStamp",
        0x001E => "GPSDifferential",
        0x001F => "GPSHPositioningError",
        _ => "UnknownTag",
    }
}

/// TIFF tag 编号必须结合 IFD 上下文解释（Codex P2）：
/// - 0x8769/0x8825 只在 IFD0 是 Exif/GPS 结构指针；
/// - 0xA005 在 Exif IFD 是 Interop 指针，但本解析器**不读取 Interop IFD**，
///   因此不能标记为 pointer（否则会被 UI 隐藏、字段静默丢失）。
fn pointer_kind(ifd_name: &str, tag: u16) -> Option<&'static str> {
    match (ifd_name, tag) {
        ("ifd0", 0x8769) => Some("exif"),
        ("ifd0", 0x8825) => Some("gps"),
        _ => None,
    }
}

/// 名称同样按 IFD 上下文解释；不属于该 IFD 的指针编号退回 UnknownTag，
/// 以便 UI 归入「未知标签」折叠区而不是隐藏。
fn field_name_in_ifd(ifd_name: &str, tag: u16) -> &'static str {
    match (ifd_name, tag) {
        ("ifd0", 0x8769) => "ExifOffset",
        ("ifd0", 0x8825) => "GPSInfo",
        ("exif", 0xA005) => "InteropOffset",
        // 其他 IFD 中出现的指针编号不是结构指针，退回 UnknownTag（可见折叠）。
        (_, 0x8769) | (_, 0x8825) | (_, 0xA005) => "UnknownTag",
        _ => field_name(tag),
    }
}
fn enum_text(tag: u16, value: f64) -> Option<&'static str> {
    let value = value as i64;
    match tag {
        0x8822 => match value { 0 => Some("Not defined"), 1 => Some("Manual"), 2 => Some("Normal program"), 3 => Some("Aperture priority"), 4 => Some("Shutter priority"), 5 => Some("Creative program"), 6 => Some("Action program"), 7 => Some("Portrait mode"), 8 => Some("Landscape mode"), _ => None },
        0x9207 => match value { 0 => Some("Unknown"), 1 => Some("Average"), 2 => Some("Center-weighted average"), 3 => Some("Spot"), 4 => Some("Multi-spot"), 5 => Some("Pattern"), 6 => Some("Partial"), 255 => Some("Other"), _ => None },
        0x9208 => match value { 0 => Some("Unknown"), 1 => Some("Daylight"), 2 => Some("Fluorescent"), 3 => Some("Tungsten"), 4 => Some("Flash"), 9 => Some("Fine weather"), 10 => Some("Cloudy"), 11 => Some("Shade"), 12 => Some("Daylight fluorescent"), 13 => Some("Day white fluorescent"), 14 => Some("Cool white fluorescent"), 15 => Some("White fluorescent"), 17 => Some("Standard light A"), 18 => Some("Standard light B"), 19 => Some("Standard light C"), 20 => Some("D55"), 21 => Some("D65"), 22 => Some("D75"), 23 => Some("D50"), 24 => Some("ISO studio tungsten"), 255 => Some("Other"), _ => None },
        0x9209 => if value & 1 != 0 { Some("Flash fired") } else { Some("Flash did not fire") },
        0xA217 => match value { 1 => Some("Not defined"), 2 => Some("One-chip color area"), 3 => Some("Two-chip color area"), 4 => Some("Three-chip color area"), 5 => Some("Color sequential area"), 7 => Some("Trilinear"), 8 => Some("Color sequential linear"), _ => None },
        0xA300 => match value { 1 => Some("Film scanner"), 2 => Some("Reflection print scanner"), 3 => Some("DSC"), _ => None },
        0xA301 => match value { 1 => Some("Directly captured"), _ => None },
        0xA401 => match value { 0 => Some("Normal"), 1 => Some("Custom"), _ => None },
        0xA402 => match value { 0 => Some("Auto"), 1 => Some("Manual"), 2 => Some("Auto bracket"), _ => None },
        0xA403 => match value { 0 => Some("Auto"), 1 => Some("Manual"), _ => None },
        0xA406 => match value { 0 => Some("Standard"), 1 => Some("Landscape"), 2 => Some("Portrait"), 3 => Some("Night"), _ => None },
        0xA407 => match value { 0 => Some("None"), 1 => Some("Low gain up"), 2 => Some("High gain up"), 3 => Some("Low gain down"), 4 => Some("High gain down"), _ => None },
        0xA408 => match value { 0 => Some("Normal"), 1 => Some("Soft"), 2 => Some("Hard"), _ => None },
        0xA409 => match value { 0 => Some("Normal"), 1 => Some("Low saturation"), 2 => Some("High saturation"), _ => None },
        0xA40A => match value { 0 => Some("Normal"), 1 => Some("Soft"), 2 => Some("Hard"), _ => None },
        0xA40C => match value { 0 => Some("Unknown"), 1 => Some("Macro"), 2 => Some("Close"), 3 => Some("Distant"), _ => None },
        0x0128 => match value { 1 => Some("None"), 2 => Some("Inch"), 3 => Some("Centimeter"), _ => None },
        _ => None,
    }
}

fn components_configuration(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| match byte { 0 => "-", 1 => "Y", 2 => "Cb", 3 => "Cr", 4 => "R", 5 => "G", 6 => "B", _ => "?" }).collect::<Vec<_>>().join(" ")
}

fn user_comment_summary(bytes: &[u8]) -> String {
    if bytes.len() >= 8 {
        let prefix = &bytes[..8];
        let body = &bytes[8..];
        if prefix == b"ASCII\0\0\0" {
            return format!("ASCII: {}", String::from_utf8_lossy(body).trim_end_matches('\0'));
        }
        if prefix == b"UNICODE\0" {
            return format!("UNICODE: {} bytes", body.len());
        }
        if prefix == b"JIS\0\0\0\0\0" {
            return format!("JIS: {} bytes", body.len());
        }
    }
    format!("UserComment ({} bytes)", bytes.len())
}

fn format_rational(numerator: i64, denominator: i64) -> String {
    if denominator == 0 {
        return format!("{numerator}/0");
    }
    let value = numerator as f64 / denominator as f64;
    if numerator.unsigned_abs() < denominator.unsigned_abs() && numerator != 0 {
        format!("1/{} ({:.4})", (denominator as f64 / numerator as f64).round() as i64, value)
    } else {
        format!("{numerator}/{denominator} ({value:.4})")
    }
}

fn formatted_for(tag: u16, numbers: &[f64], text: Option<&str>) -> String {
    if let Some(text) = text {
        return text.to_string();
    }
    match tag {
        0x829A => {
            if numbers.len() >= 2 {
                format_rational(numbers[0] as i64, numbers[1] as i64)
            } else {
                numbers.iter().map(|value| format!("{value}")).collect::<Vec<_>>().join(", ")
            }
        }
        0x829D => numbers.first().map(|value| format!("f/{value:.1}")).unwrap_or_default(),
        0x8827 => numbers.first().map(|value| format!("ISO {value:.0}")).unwrap_or_default(),
        0xA001 => numbers.first().map(|value| if *value == 1.0 { "sRGB".to_string() } else { format!("ColorSpace {value}") }).unwrap_or_default(),
        0x0112 => numbers.first().map(|value| match *value as i64 {
            1 => "Normal".into(),
            3 => "Rotate 180°".into(),
            6 => "Rotate 90° CW".into(),
            8 => "Rotate 90° CCW".into(),
            other => format!("Orientation {other}"),
        }).unwrap_or_default(),
        0xA405 => numbers.first().map(|value| format!("{value:.0} mm")).unwrap_or_default(),
        0xA404 => numbers.first().map(|value| format!("{value:.4}")).unwrap_or_default(),
        0x9202 | 0x9205 => numbers.first().map(|value| format!("f/{:.1}", 2f64.powf(value / 2.0))).unwrap_or_default(),
        0x9203 => numbers.first().map(|value| format!("{value:.2}")).unwrap_or_default(),
        0x9206 => numbers.first().map(|value| format!("{value:.2} m")).unwrap_or_default(),
        0x9102 => numbers.first().map(|value| format!("{value:.2} bits/pixel")).unwrap_or_default(),
        _ if enum_text(tag, numbers.first().copied().unwrap_or(0.0)).is_some() => enum_text(tag, numbers.first().copied().unwrap_or(0.0)).unwrap().to_string(),
        0x0002 | 0x0004 if numbers.len() >= 6 => {
            format!("{:.6}°", numbers[0] / numbers[1].max(1.0) + numbers[2] / (numbers[3].max(1.0) * 60.0) + numbers[4] / (numbers[5].max(1.0) * 3600.0))
        }
        _ => numbers.iter().map(|value| {
            if value.fract() == 0.0 { format!("{value:.0}") } else { format!("{value:.4}") }
        }).collect::<Vec<_>>().join(", "),
    }
}

fn decode_field_value(order: ByteOrder, tiff: &[u8], tag: u16, field_type: u16, count: u32, raw: &[u8]) -> Result<(Value, String), TiffFailure> {
    let count_usize = count as usize;
    if count_usize > MAX_VALUE_BYTES {
        return Err(TiffFailure::new("EXIF_INVALID", "TIFF field count exceeds safety limit"));
    }
    match field_type {
        2 => {
            let end = raw.iter().position(|byte| *byte == 0).unwrap_or(raw.len());
            let text = String::from_utf8_lossy(&raw[..end]).to_string();
            Ok((Value::String(text.clone()), text))
        }
        1 | 6 => {
            let values: Vec<u8> = raw.iter().take(count_usize).copied().collect();
            let numbers: Vec<Value> = values.iter().map(|value| json!(value)).collect();
            Ok((if numbers.len() == 1 { numbers[0].clone() } else { Value::Array(numbers) }, formatted_for(tag, &values.iter().map(|v| f64::from(*v)).collect::<Vec<_>>(), None)))
        }
        3 | 8 => {
            let mut numbers = Vec::new();
            for index in 0..count_usize {
                let value = order.u16(raw, index * 2).ok_or_else(|| TiffFailure::new("EXIF_TRUNCATED", "SHORT value is truncated"))?;
                numbers.push(if field_type == 8 { f64::from(value as i16) } else { f64::from(value) });
            }
            Ok((json!(numbers), formatted_for(tag, &numbers, None)))
        }
        4 | 9 => {
            let mut numbers = Vec::new();
            for index in 0..count_usize {
                let value = order.u32(raw, index * 4).ok_or_else(|| TiffFailure::new("EXIF_TRUNCATED", "LONG value is truncated"))?;
                numbers.push(if field_type == 9 { f64::from(value as i32) } else { f64::from(value) });
            }
            Ok((json!(numbers), formatted_for(tag, &numbers, None)))
        }
        5 | 10 => {
            let mut numbers = Vec::new();
            let mut formatted = Vec::new();
            for index in 0..count_usize {
                let numerator = order.u32(raw, index * 8).ok_or_else(|| TiffFailure::new("EXIF_TRUNCATED", "RATIONAL numerator is truncated"))?;
                let denominator = order.u32(raw, index * 8 + 4).ok_or_else(|| TiffFailure::new("EXIF_TRUNCATED", "RATIONAL denominator is truncated"))?;
                let numerator = if field_type == 10 { i64::from(numerator as i32) } else { i64::from(numerator) };
                let denominator = if field_type == 10 { i64::from(denominator as i32) } else { i64::from(denominator) };
                numbers.push(if denominator == 0 { f64::NAN } else { numerator as f64 / denominator as f64 });
                formatted.push(format_rational(numerator, denominator));
            }
            Ok((json!(numbers), formatted.join(", ")))
        }
        11 => {
            let mut numbers = Vec::new();
            for index in 0..count_usize {
                let slice = raw.get(index * 4..index * 4 + 4).ok_or_else(|| TiffFailure::new("EXIF_TRUNCATED", "FLOAT value is truncated"))?;
                numbers.push(f64::from(f32::from_bits(match order { ByteOrder::Little => u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]]), ByteOrder::Big => u32::from_be_bytes([slice[0], slice[1], slice[2], slice[3]]), })));
            }
            Ok((json!(numbers), formatted_for(tag, &numbers, None)))
        }
        12 => {
            let mut numbers = Vec::new();
            for index in 0..count_usize {
                let slice = raw.get(index * 8..index * 8 + 8).ok_or_else(|| TiffFailure::new("EXIF_TRUNCATED", "DOUBLE value is truncated"))?;
                let bits = match order { ByteOrder::Little => u64::from_le_bytes(slice.try_into().unwrap()), ByteOrder::Big => u64::from_be_bytes(slice.try_into().unwrap()) };
                numbers.push(f64::from_bits(bits));
            }
            Ok((json!(numbers), formatted_for(tag, &numbers, None)))
        }
        7 => {
            let bytes = &raw[..raw.len().min(256)];
            let formatted = match tag {
                0x9000 | 0xA000 => String::from_utf8_lossy(raw).trim_end_matches('\0').to_string(),
                0x9101 => components_configuration(raw),
                0xA300 => enum_text(0xA300, raw.first().copied().unwrap_or(0) as f64).unwrap_or("Unknown").to_string(),
                0xA301 => enum_text(0xA301, raw.first().copied().unwrap_or(0) as f64).unwrap_or("Unknown").to_string(),
                0x927C => format!("MakerNote ({} bytes)", count_usize),
                0x9286 => user_comment_summary(raw),
                _ => format!("{} bytes", count_usize),
            };
            Ok((json!({ "length": count_usize, "bytesBase64": BASE64.encode(bytes) }), formatted))
        }
        _ => Err(TiffFailure::new("EXIF_INVALID", format!("unsupported TIFF field type {field_type}"))),
    }
}

fn read_ifd(
    tiff: &[u8],
    order: ByteOrder,
    offset: usize,
    ifd_name: &str,
    visited: &mut HashSet<usize>,
    depth: usize,
) -> Result<(Vec<ExifField>, Option<usize>, Option<usize>), TiffFailure> {
    if depth > MAX_IFD_DEPTH {
        return Err(TiffFailure::new("EXIF_INVALID", "TIFF IFD depth exceeds safety limit").ifd(ifd_name));
    }
    if !visited.insert(offset) {
        return Err(TiffFailure::new("EXIF_INVALID", "TIFF IFD pointer cycle detected").ifd(ifd_name));
    }
    let count = order.u16(tiff, offset).ok_or_else(|| TiffFailure::new("EXIF_TRUNCATED", "TIFF IFD header is truncated").ifd(ifd_name))? as usize;
    if count > MAX_IFD_ENTRIES {
        return Err(TiffFailure::new("EXIF_INVALID", "TIFF IFD entry count exceeds safety limit").ifd(ifd_name));
    }
    let table_end = offset + 2 + count * 12;
    if table_end > tiff.len() {
        return Err(TiffFailure::new("EXIF_TRUNCATED", "TIFF IFD entry table is truncated").ifd(ifd_name));
    }
    let mut fields = Vec::new();
    let mut exif_pointer = None;
    let mut gps_pointer = None;
    for index in 0..count {
        let entry = offset + 2 + index * 12;
        let tag = order.u16(tiff, entry).ok_or_else(|| TiffFailure::new("EXIF_TRUNCATED", "TIFF entry tag is truncated").ifd(ifd_name))?;
        let field_type = order.u16(tiff, entry + 2).ok_or_else(|| TiffFailure::new("EXIF_TRUNCATED", "TIFF entry type is truncated").ifd(ifd_name))?;
        let value_count = order.u32(tiff, entry + 4).ok_or_else(|| TiffFailure::new("EXIF_TRUNCATED", "TIFF entry count is truncated").ifd(ifd_name))?;
        let size = type_size(field_type).ok_or_else(|| TiffFailure::new("EXIF_INVALID", format!("unsupported TIFF type {field_type}")).ifd(ifd_name))?;
        let byte_length = size.checked_mul(value_count as usize).ok_or_else(|| TiffFailure::new("EXIF_INVALID", "TIFF field size overflow").ifd(ifd_name))?;
        if byte_length > MAX_VALUE_BYTES {
            return Err(TiffFailure::new("EXIF_INVALID", "TIFF field exceeds safety limit").ifd(ifd_name));
        }
        let value_offset = if byte_length <= 4 {
            entry + 8
        } else {
            order.u32(tiff, entry + 8).ok_or_else(|| TiffFailure::new("EXIF_TRUNCATED", "TIFF value offset is truncated").ifd(ifd_name))? as usize
        };
        if value_offset.checked_add(byte_length).map(|end| end > tiff.len()).unwrap_or(true) {
            return Err(TiffFailure::new("EXIF_TRUNCATED", "TIFF field value is out of bounds").ifd(ifd_name));
        }
        let raw = &tiff[value_offset..value_offset + byte_length];
        let (value, formatted) = decode_field_value(order, tiff, tag, field_type, value_count, raw)?;
        if ifd_name == "ifd0" {
            if tag == 0x8769 {
                exif_pointer = value.as_array().and_then(|values| values.first()).and_then(Value::as_f64).map(|value| value as usize);
            } else if tag == 0x8825 {
                gps_pointer = value.as_array().and_then(|values| values.first()).and_then(Value::as_f64).map(|value| value as usize);
            }
        }
        fields.push(ExifField {
            tag,
            tag_hex: format!("0x{tag:04X}"),
            name: field_name_in_ifd(ifd_name, tag).to_string(),
            field_type,
            type_name: type_name(field_type).to_string(),
            count: value_count,
            value,
            formatted,
            pointer: pointer_kind(ifd_name, tag).map(str::to_string),
        });
    }
    Ok((fields, exif_pointer, gps_pointer))
}

/// 解析 TIFF/Exif；失败为结构化错误（调用方转成 diagnostics，不阻塞容器信息）。
pub fn parse_tiff(tiff: &[u8]) -> Result<ExifData, TiffFailure> {
    if tiff.len() < 8 {
        return Err(TiffFailure::new("EXIF_TRUNCATED", "TIFF header is truncated"));
    }
    let order = match &tiff[..2] {
        b"II" => ByteOrder::Little,
        b"MM" => ByteOrder::Big,
        _ => return Err(TiffFailure::new("EXIF_INVALID", "TIFF byte order must be II or MM")),
    };
    if order.u16(tiff, 2) != Some(42) {
        return Err(TiffFailure::new("EXIF_INVALID", "TIFF magic must be 42"));
    }
    let ifd0_offset = order.u32(tiff, 4).ok_or_else(|| TiffFailure::new("EXIF_TRUNCATED", "TIFF IFD0 offset is truncated"))? as usize;
    let mut visited = HashSet::new();
    let (ifd0, exif_pointer, gps_pointer) = read_ifd(tiff, order, ifd0_offset, "ifd0", &mut visited, 0)?;
    let exif = match exif_pointer {
        Some(offset) => {
            let (fields, _, _) = read_ifd(tiff, order, offset, "exif", &mut visited, 1)?;
            fields
        }
        None => Vec::new(),
    };
    let gps = match gps_pointer {
        Some(offset) => {
            let (fields, _, _) = read_ifd(tiff, order, offset, "gps", &mut visited, 1)?;
            fields
        }
        None => Vec::new(),
    };
    Ok(ExifData {
        byte_order: match order { ByteOrder::Little => "II".into(), ByteOrder::Big => "MM".into() },
        ifd0,
        exif,
        gps,
    })
}

fn exif_diagnostic(error: TiffFailure) -> MetaDiagnostic {
    error.diagnostic()
}

struct JpegParse {
    segments: Vec<JpegSegment>,
    width: u32,
    height: u32,
    exif: Option<Vec<u8>>,
    diagnostics: Vec<MetaDiagnostic>,
}

fn parse_jpeg(bytes: &[u8]) -> Result<JpegParse, ImageMetadataErrorBody> {
    if bytes.len() < 4 || bytes[0] != 0xff || bytes[1] != 0xd8 {
        return Err(ImageMetadataErrorBody { code: "INVALID_SIGNATURE".into(), message: "file is not a JPEG".into(), chunk: None });
    }
    let mut segments = Vec::new();
    let mut width = 0u32;
    let mut height = 0u32;
    let mut exif = None;
    let mut diagnostics = Vec::new();
    let mut position = 2usize;
    while position < bytes.len() {
        if bytes[position] != 0xff {
            position += 1;
            continue;
        }
        let marker_offset = position;
        position += 1;
        while position < bytes.len() && bytes[position] == 0xff { position += 1; }
        if position >= bytes.len() { break; }
        let marker = bytes[position];
        position += 1;
        if marker == 0xd9 || marker == 0xda { break; }
        if marker == 0x01 || (0xd0..=0xd7).contains(&marker) {
            continue;
        }
        if position + 2 > bytes.len() {
            diagnostics.push(MetaDiagnostic { code: "JPEG_TRUNCATED".into(), severity: "error".into(), message: "JPEG segment length is truncated".into(), ifd: None, chunk: None });
            break;
        }
        let length = u16::from_be_bytes([bytes[position], bytes[position + 1]]) as usize;
        if length < 2 || position + length > bytes.len() {
            diagnostics.push(MetaDiagnostic { code: "JPEG_TRUNCATED".into(), severity: "error".into(), message: "JPEG segment payload is truncated".into(), ifd: None, chunk: None });
            break;
        }
        let payload = &bytes[position + 2..position + length];
        let code = format!("{marker:02X}");
        let name = match marker {
            0xe0 => "APP0",
            0xe1 => "APP1",
            0xe2 => "APP2",
            0xe3 => "APP3",
            0xe4 => "APP4",
            0xe5 => "APP5",
            0xe6 => "APP6",
            0xe7 => "APP7",
            0xe8 => "APP8",
            0xe9 => "APP9",
            0xea => "APP10",
            0xeb => "APP11",
            0xec => "APP12",
            0xed => "APP13",
            0xee => "APP14",
            0xef => "APP15",
            0xc0 | 0xc1 | 0xc2 | 0xc3 | 0xc5 | 0xc6 | 0xc7 | 0xc9 | 0xca | 0xcb | 0xcd | 0xce | 0xcf => "SOF",
            0xfe => "COM",
            _ => "MARKER",
        };
        let mut description = None;
        if marker == 0xe0 && payload.starts_with(b"JFIF\0") {
            description = Some("JFIF".into());
        } else if marker == 0xe1 && payload.starts_with(b"Exif\0\0") {
            description = Some("Exif".into());
            exif = Some(payload[6..].to_vec());
        } else if marker == 0xe2 && payload.starts_with(b"ICC_PROFILE\0") {
            description = Some("ICC profile".into());
        } else if name == "SOF" && payload.len() >= 5 {
            height = u32::from(u16::from_be_bytes([payload[1], payload[2]]));
            width = u32::from(u16::from_be_bytes([payload[3], payload[4]]));
            description = Some(format!("{width}×{height}"));
        }
        segments.push(JpegSegment { marker: name.to_string(), code, offset: marker_offset, length, description });
        position += length;
    }
    Ok(JpegParse { segments, width, height, exif, diagnostics })
}

fn detect_format(bytes: &[u8]) -> &'static str {
    if bytes.starts_with(&png_meta::PNG_SIGNATURE) {
        "png"
    } else if bytes.starts_with(&[0xff, 0xd8]) {
        "jpeg"
    } else {
        "unknown"
    }
}

fn error_json(code: &str, message: impl Into<String>) -> String {
    serde_json::to_string(&ImageMetadataError {
        ok: false,
        error: ImageMetadataErrorBody { code: code.to_string(), message: message.into(), chunk: None },
    }).expect("image metadata error serialization")
}

/// 统一入口：PNG / JPEG 自动识别，返回结构化 JSON。
pub fn image_metadata_json(bytes: &[u8]) -> String {
    match detect_format(bytes) {
        "png" => {
            let parsed = match png_meta::parse_metadata(bytes) {
                Ok(parsed) => parsed,
                Err(error) => return error_json(error.code, error.message),
            };
            let crc_valid = parsed.crc_valid;
            let width = parsed.width;
            let height = parsed.height;
            let mut diagnostics = Vec::new();
            let mut exif = None;
            let e_xif = png_meta::parse_chunks(bytes).ok().and_then(|chunks| {
                chunks.iter().find(|chunk| chunk.chunk_type == "eXIf").map(|chunk| {
                    let start = chunk.offset as usize + 8;
                    bytes[start..start + chunk.length as usize].to_vec()
                })
            });
            if let Some(tiff) = e_xif {
                match parse_tiff(&tiff) {
                    Ok(parsed_exif) => exif = Some(parsed_exif),
                    Err(error) => diagnostics.push(exif_diagnostic(error)),
                }
            }
            serde_json::to_string(&ImageMetadata {
                ok: true,
                format: "png".into(),
                width,
                height,
                chunks: Some(parsed.chunks.clone()),
                png: Some(parsed),
                jpeg_segments: None,
                exif,
                crc_valid: Some(crc_valid),
                diagnostics,
            }).expect("image metadata serialization")
        }
        "jpeg" => {
            let parsed = match parse_jpeg(bytes) {
                Ok(parsed) => parsed,
                Err(error) => return serde_json::to_string(&ImageMetadataError { ok: false, error }).expect("jpeg metadata error serialization"),
            };
            let mut diagnostics = parsed.diagnostics;
            let mut exif = None;
            if let Some(tiff) = parsed.exif {
                match parse_tiff(&tiff) {
                    Ok(parsed_exif) => exif = Some(parsed_exif),
                    Err(error) => diagnostics.push(exif_diagnostic(error)),
                }
            }
            serde_json::to_string(&ImageMetadata {
                ok: true,
                format: "jpeg".into(),
                width: parsed.width,
                height: parsed.height,
                chunks: None,
                png: None,
                jpeg_segments: Some(parsed.segments),
                exif,
                crc_valid: None,
                diagnostics,
            }).expect("jpeg metadata serialization")
        }
        _ => error_json("INVALID_SIGNATURE", "file is neither PNG nor JPEG"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tiff_le() -> Vec<u8> {
        // Minimal IFD0: Make=CanvasForge (ASCII external), Orientation=1 (SHORT), ExifIFD pointer.
        // Exif IFD: ExposureTime 1/125 (RATIONAL), ISO 100 (SHORT), LensModel.
        // Layout: header 8; IFD0 table 2+3*12+4=42 -> data; exif IFD after.
        let make = b"CanvasForge\0"; // 12 字节（含结尾 NUL）
        let lens = b"CanvasForge Lens\0"; // 17 字节（含结尾 NUL）
        // IFD0: 3 entries + next pointer = 42 bytes; data area starts 8+42=50.
        // Make 占 50..62；Exif IFD 紧随其后从 62 开始。
        // Exif table 2+3*12+4=42 -> 数据从 62+42=104 开始；rational at 104 (8)；lens at 112。
        let ifd0_offset = 8u32;
        let exif_offset = 62u32;
        let make_offset = 50u32;
        let rational_offset = 104u32;
        let lens_offset = 112u32;
        let mut tiff = vec![b'I', b'I', 42, 0];
        tiff.extend_from_slice(&ifd0_offset.to_le_bytes());
        tiff.extend_from_slice(&3u16.to_le_bytes());
        // entry Make ASCII count12 offset50
        tiff.extend_from_slice(&0x010Fu16.to_le_bytes());
        tiff.extend_from_slice(&2u16.to_le_bytes());
        tiff.extend_from_slice(&12u32.to_le_bytes());
        tiff.extend_from_slice(&make_offset.to_le_bytes());
        // Orientation SHORT 1 inline
        tiff.extend_from_slice(&0x0112u16.to_le_bytes());
        tiff.extend_from_slice(&3u16.to_le_bytes());
        tiff.extend_from_slice(&1u32.to_le_bytes());
        tiff.extend_from_slice(&1u16.to_le_bytes());
        tiff.extend_from_slice(&[0, 0]);
        // ExifIFD pointer LONG offset56
        tiff.extend_from_slice(&0x8769u16.to_le_bytes());
        tiff.extend_from_slice(&4u16.to_le_bytes());
        tiff.extend_from_slice(&1u32.to_le_bytes());
        tiff.extend_from_slice(&exif_offset.to_le_bytes());
        tiff.extend_from_slice(&0u32.to_le_bytes()); // next IFD
        assert_eq!(tiff.len(), 50);
        tiff.extend_from_slice(make);
        assert_eq!(tiff.len(), 62);
        // exif table
        tiff.extend_from_slice(&3u16.to_le_bytes());
        // ExposureTime RATIONAL count1 offset104
        tiff.extend_from_slice(&0x829Au16.to_le_bytes());
        tiff.extend_from_slice(&5u16.to_le_bytes());
        tiff.extend_from_slice(&1u32.to_le_bytes());
        tiff.extend_from_slice(&rational_offset.to_le_bytes());
        // ISO SHORT 100 inline
        tiff.extend_from_slice(&0x8827u16.to_le_bytes());
        tiff.extend_from_slice(&3u16.to_le_bytes());
        tiff.extend_from_slice(&1u32.to_le_bytes());
        tiff.extend_from_slice(&100u16.to_le_bytes());
        tiff.extend_from_slice(&[0, 0]);
        // Lens ASCII count17 offset112
        tiff.extend_from_slice(&0xA434u16.to_le_bytes());
        tiff.extend_from_slice(&2u16.to_le_bytes());
        tiff.extend_from_slice(&17u32.to_le_bytes());
        tiff.extend_from_slice(&lens_offset.to_le_bytes());
        tiff.extend_from_slice(&0u32.to_le_bytes());
        assert_eq!(tiff.len(), 104);
        tiff.extend_from_slice(&1u32.to_le_bytes());
        tiff.extend_from_slice(&125u32.to_le_bytes());
        assert_eq!(tiff.len(), 112);
        tiff.extend_from_slice(lens);
        tiff
    }

    #[test]
    fn pointer_tags_are_ifd_scoped() {
        // 正确 IFD：IFD0 的 Exif/GPS 指针才隐藏。
        assert_eq!(pointer_kind("ifd0", 0x8769), Some("exif"));
        assert_eq!(pointer_kind("ifd0", 0x8825), Some("gps"));
        // 错误 IFD 的编号不是指针，必须保留为可见字段（未知标签折叠）。
        assert_eq!(pointer_kind("gps", 0x8769), None);
        assert_eq!(pointer_kind("ifd0", 0xA005), None);
        // Interop 指针：解析器未读取 Interop IFD，不能隐藏。
        assert_eq!(pointer_kind("exif", 0xA005), None);
        assert_eq!(field_name_in_ifd("ifd0", 0x8769), "ExifOffset");
        assert_eq!(field_name_in_ifd("gps", 0x8769), "UnknownTag");
        assert_eq!(field_name_in_ifd("exif", 0xA005), "InteropOffset");
    }

    #[test]
    fn parses_little_endian_ifd_exif_and_types() {
        let exif = parse_tiff(&tiff_le()).expect("tiff");
        assert_eq!(exif.byte_order, "II");
        assert_eq!(exif.ifd0.iter().find(|field| field.tag == 0x010F).unwrap().formatted, "CanvasForge");
        assert_eq!(exif.ifd0.iter().find(|field| field.tag == 0x0112).unwrap().formatted, "Normal");
        let pointer = exif.ifd0.iter().find(|field| field.tag == 0x8769).unwrap();
        assert_eq!(pointer.name, "ExifOffset");
        assert_eq!(pointer.pointer.as_deref(), Some("exif"));
        assert!(!exif.exif.is_empty());
        let exposure = exif.exif.iter().find(|field| field.tag == 0x829A).unwrap();
        assert_eq!(exposure.type_name, "RATIONAL");
        assert!(exposure.formatted.contains("1/125"));
        assert_eq!(exif.exif.iter().find(|field| field.tag == 0x8827).unwrap().formatted, "ISO 100");
    }

    #[test]
    fn parses_big_endian_minimal_tiff() {
        // BE IFD0: Make "AB" inline 3 bytes; Orientation 1.
        let mut tiff = b"MM\x00\x2a".to_vec();
        tiff.extend_from_slice(&8u32.to_be_bytes());
        tiff.extend_from_slice(&2u16.to_be_bytes());
        tiff.extend_from_slice(&0x010Fu16.to_be_bytes());
        tiff.extend_from_slice(&2u16.to_be_bytes());
        tiff.extend_from_slice(&3u32.to_be_bytes());
        tiff.extend_from_slice(b"AB\0\0");
        tiff.extend_from_slice(&0x0112u16.to_be_bytes());
        tiff.extend_from_slice(&3u16.to_be_bytes());
        tiff.extend_from_slice(&1u32.to_be_bytes());
        tiff.extend_from_slice(&1u16.to_be_bytes());
        tiff.extend_from_slice(&[0, 0]);
        tiff.extend_from_slice(&0u32.to_be_bytes());
        let exif = parse_tiff(&tiff).expect("big endian");
        assert_eq!(exif.byte_order, "MM");
        assert_eq!(exif.ifd0[0].formatted, "AB");
    }

    #[test]
    fn rejects_truncated_bounds_and_cycles() {
        let truncated = parse_tiff(&tiff_le()[..20]);
        assert!(truncated.is_err());
        // Cycle: ExifIFD pointer points back to IFD0 at offset 8.
        let mut cycle = tiff_le();
        cycle[42..46].copy_from_slice(&8u32.to_le_bytes());
        let error = parse_tiff(&cycle).unwrap_err();
        assert!(error.code == "EXIF_INVALID" || error.code == "EXIF_TRUNCATED");
        // Out-of-bounds IFD0 offset.
        let mut out = tiff_le();
        out[4..8].copy_from_slice(&9999u32.to_le_bytes());
        assert!(parse_tiff(&out).is_err());
    }

    fn jpeg_with_exif(tiff: &[u8], width: u16, height: u16) -> Vec<u8> {
        let mut bytes = vec![0xff, 0xd8];
        let payload = [b"Exif\0\0".as_slice(), tiff].concat();
        bytes.extend_from_slice(&[0xff, 0xe1]);
        bytes.extend_from_slice(&((payload.len() + 2) as u16).to_be_bytes());
        bytes.extend_from_slice(&payload);
        // SOF0: length 11, precision 8, height, width, components
        bytes.extend_from_slice(&[0xff, 0xc0]);
        bytes.extend_from_slice(&11u16.to_be_bytes());
        bytes.push(8);
        bytes.extend_from_slice(&height.to_be_bytes());
        bytes.extend_from_slice(&width.to_be_bytes());
        bytes.push(3);
        bytes.extend_from_slice(&[1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]);
        bytes.extend_from_slice(&[0xff, 0xd9]);
        bytes
    }

    #[test]
    fn parses_jpeg_segments_sof_and_exif() {
        let jpeg = jpeg_with_exif(&tiff_le(), 64, 48);
        let response: Value = serde_json::from_str(&image_metadata_json(&jpeg)).unwrap();
        assert_eq!(response["ok"], true);
        assert_eq!(response["format"], "jpeg");
        assert_eq!(response["width"], 64);
        assert_eq!(response["height"], 48);
        let segments = response["jpegSegments"].as_array().unwrap();
        assert!(segments.iter().any(|segment| segment["marker"] == "APP1" && segment["description"] == "Exif"));
        assert!(segments.iter().any(|segment| segment["marker"] == "SOF"));
        assert_eq!(response["exif"]["ifd0"][0]["formatted"], "CanvasForge");
    }

    #[test]
    fn bad_exif_produces_diagnostics_not_fatal() {
        let mut jpeg = jpeg_with_exif(&tiff_le()[..10], 64, 48);
        let response: Value = serde_json::from_str(&image_metadata_json(&jpeg)).unwrap();
        assert_eq!(response["ok"], true);
        assert_eq!(response["format"], "jpeg");
        assert!(response["diagnostics"].as_array().unwrap().iter().any(|diag| diag["code"] == "EXIF_TRUNCATED"));
        // 截断到只有 SOI：返回 INVALID/TRUNCATED 结构错误不 panic。
        jpeg.truncate(1);
        let invalid: Value = serde_json::from_str(&image_metadata_json(&jpeg)).unwrap();
        assert_eq!(invalid["ok"], false);
    }

    #[test]
    fn png_exif_is_parsed_and_bad_crc_is_structured() {
        let base = image::RgbaImage::from_raw(2, 2, vec![0; 16]).unwrap();
        let mut encoded = std::io::Cursor::new(Vec::new());
        base.write_to(&mut encoded, image::ImageFormat::Png).unwrap();
        let png = encoded.into_inner();
        let tiff = tiff_le();
        // Rebuild PNG with eXIf chunk after IHDR.
        let parsed = png_meta::parse_chunks(&png).unwrap();
        let mut with_exif = png_meta::PNG_SIGNATURE.to_vec();
        let ihdr_start = parsed[0].offset as usize + 8;
        let ihdr_end = ihdr_start + parsed[0].length as usize + 4;
        with_exif.extend_from_slice(&png[8..ihdr_end]);
        with_exif.extend_from_slice(&(tiff.len() as u32).to_be_bytes());
        with_exif.extend_from_slice(b"eXIf");
        with_exif.extend_from_slice(&tiff);
        let crc = {
            fn crc32(bytes: &[u8]) -> u32 { let mut crc = 0xffff_ffffu32; for byte in bytes { crc ^= u32::from(*byte); for _ in 0..8 { let mask = (crc & 1).wrapping_neg(); crc = (crc >> 1) ^ (0xedb8_8320 & mask); } } !crc }
            let mut input = b"eXIf".to_vec(); input.extend_from_slice(&tiff); crc32(&input)
        };
        with_exif.extend_from_slice(&crc.to_be_bytes());
        with_exif.extend_from_slice(&png[ihdr_end..]);
        let response: Value = serde_json::from_str(&image_metadata_json(&with_exif)).unwrap();
        assert_eq!(response["format"], "png");
        assert_eq!(response["exif"]["ifd0"][0]["formatted"], "CanvasForge");
        let mut bad_crc = with_exif.clone();
        let exif_pos = bad_crc.windows(4).position(|w| w == b"eXIf").unwrap();
        bad_crc[exif_pos + 4] ^= 0xff;
        let invalid: Value = serde_json::from_str(&image_metadata_json(&bad_crc)).unwrap();
        assert_eq!(invalid["ok"], false);
        assert_eq!(invalid["error"]["code"], "CRC_MISMATCH");
    }
    #[test]
    fn names_and_formats_standard_tags_and_keeps_unknown_hex() {
        // IFD0 with inline-only standard tags + one truly unknown tag.
        let entries: Vec<(u16, u16, u32, [u8; 4])> = vec![
            (0x010F, 2, 3, *b"AB\0\0"),
            (0x9000, 7, 4, *b"0231"),
            (0x9101, 7, 4, [1, 2, 3, 0]),
            (0xA401, 3, 1, [0, 0, 0, 0]),
            (0xA403, 3, 1, [1, 0, 0, 0]),
            (0xA405, 3, 1, [37, 0, 0, 0]),
            (0x9290, 2, 4, *b"123\0"),
            (0xC7A1, 2, 3, *b"AB\0\0"),
        ];
        let mut tiff = b"II*\0".to_vec();
        tiff.extend_from_slice(&8u32.to_le_bytes());
        tiff.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        for (tag, field_type, count, value) in &entries {
            tiff.extend_from_slice(&tag.to_le_bytes());
            tiff.extend_from_slice(&field_type.to_le_bytes());
            tiff.extend_from_slice(&count.to_le_bytes());
            tiff.extend_from_slice(value);
        }
        tiff.extend_from_slice(&0u32.to_le_bytes());
        let exif = parse_tiff(&tiff).expect("tags");
        let field = |tag: u16| exif.ifd0.iter().find(|field| field.tag == tag).unwrap();
        assert_eq!(field(0x9000).formatted, "0231");
        assert_eq!(field(0x9101).formatted, "Y Cb Cr -");
        assert_eq!(field(0xA401).formatted, "Normal");
        assert_eq!(field(0xA403).formatted, "Manual");
        assert_eq!(field(0xA405).formatted, "37 mm");
        assert_eq!(field(0x9290).formatted, "123");
        assert_eq!(field(0xC7A1).name, "UnknownTag");
        assert_eq!(field(0xC7A1).tag_hex, "0xC7A1");
        assert_eq!(field(0xC7A1).formatted, "AB");
    }

}
