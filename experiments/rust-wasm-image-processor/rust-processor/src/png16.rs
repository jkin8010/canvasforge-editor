//! E6.2b：PNG 16 位解码通路（纯 Rust，不挂 wasm-bindgen）。
//!
//! 既有像素通路只处理 8 位 RGBA；本模块补齐 16 位 RGB / RGBA 的解码能力，输出线性排列的
//! u16 样本，供后续位深降采样或高位深导出复用。
//!
//! 约定：
//! - 只接受 colorType 2（RGB）与 6（RGBA）、bitDepth 16、非隔行（interlace 0）的 PNG；
//! - chunk CRC 归元信息路径负责校验，本通路只做结构、位深与长度校验；
//! - 任何截断或非法结构都返回结构化错误，不得 panic。

use std::fmt;
use std::io::Read;

use flate2::read::ZlibDecoder;

/// PNG 文件签名。
pub const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];

/// 解码失败原因。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Png16Error {
    /// 签名非法：文件长度不足 8 字节，或前 8 字节不匹配。
    InvalidSignature,
    /// IHDR 非法：块长度、宽高、压缩方法、过滤方法或隔行标记不合法。
    InvalidIhdr { reason: String },
    /// bitDepth 不是 16。
    UnsupportedBitDepth { bit_depth: u8 },
    /// colorType 不是 2（RGB）或 6（RGBA）。
    UnsupportedColorType { color_type: u8 },
    /// zlib 解压失败，或缺少 IDAT 数据。
    Inflate { reason: String },
    /// 数据长度不符：chunk 流被截断，或解压后的扫描线与 IHDR 声明不符。
    LengthMismatch { expected: usize, actual: usize },
    /// 行过滤器类型不在 0..=4 范围内。
    InvalidFilter { filter: u8 },
}

impl fmt::Display for Png16Error {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidSignature => write!(formatter, "PNG 签名非法"),
            Self::InvalidIhdr { reason } => write!(formatter, "IHDR 非法：{reason}"),
            Self::UnsupportedBitDepth { bit_depth } => {
                write!(formatter, "不支持的位深：{bit_depth}")
            }
            Self::UnsupportedColorType { color_type } => {
                write!(formatter, "不支持的颜色类型：{color_type}")
            }
            Self::Inflate { reason } => write!(formatter, "解压失败：{reason}"),
            Self::LengthMismatch { expected, actual } => {
                write!(formatter, "数据长度不符：期望 {expected} 字节，实际 {actual} 字节")
            }
            Self::InvalidFilter { filter } => {
                write!(formatter, "未知的行过滤器类型：{filter}")
            }
        }
    }
}

impl std::error::Error for Png16Error {}

/// 已解码的 16 位 PNG。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Png16Image {
    /// 像素宽度。
    pub width: u32,
    /// 像素高度。
    pub height: u32,
    /// 通道数：RGB 为 3，RGBA 为 4。
    pub channels: u8,
    /// 位深，恒为 16。
    pub bit_depth: u8,
    /// 逐行、逐像素、逐通道线性排列的样本（已从 big-endian 转为本机 u16）。
    pub samples: Vec<u16>,
}

impl Png16Image {
    /// 每像素样本数（等于通道数）。
    pub fn samples_per_pixel(&self) -> usize {
        self.channels as usize
    }

    /// 每行样本数。
    pub fn stride(&self) -> usize {
        self.width as usize * self.channels as usize
    }

    /// 是否带 alpha 通道。
    pub fn is_rgba(&self) -> bool {
        self.channels == 4
    }

    /// 读取指定像素的指定通道；越界或通道号非法返回 None。
    pub fn sample(&self, x: u32, y: u32, channel: u8) -> Option<u16> {
        if x >= self.width || y >= self.height || channel >= self.channels {
            return None;
        }
        let index = y as usize * self.stride()
            + x as usize * self.samples_per_pixel()
            + channel as usize;
        self.samples.get(index).copied()
    }
}

/// IHDR 中与解码相关的字段。
#[derive(Debug, Clone, Copy)]
struct Header {
    width: u32,
    height: u32,
    channels: u8,
}

/// 解码 16 位 PNG，返回线性排列的 RGB / RGBA 样本。
pub fn decode_png16(bytes: &[u8]) -> Result<Png16Image, Png16Error> {
    if bytes.len() < PNG_SIGNATURE.len() || bytes[..PNG_SIGNATURE.len()] != PNG_SIGNATURE {
        return Err(Png16Error::InvalidSignature);
    }

    let mut offset = PNG_SIGNATURE.len();
    let mut header: Option<Header> = None;
    let mut idat: Vec<u8> = Vec::new();
    let mut saw_end = false;
    let mut first_chunk = true;

    while offset < bytes.len() {
        // 每个 chunk 至少需要 8 字节（长度 + 类型）加 4 字节 CRC。
        if bytes.len() - offset < 8 {
            return Err(Png16Error::LengthMismatch {
                expected: offset + 8,
                actual: bytes.len(),
            });
        }
        let length = u32::from_be_bytes([
            bytes[offset],
            bytes[offset + 1],
            bytes[offset + 2],
            bytes[offset + 3],
        ]) as usize;
        let chunk_type: [u8; 4] = [
            bytes[offset + 4],
            bytes[offset + 5],
            bytes[offset + 6],
            bytes[offset + 7],
        ];
        let data_start = offset + 8;
        let data_end = data_start + length;
        // 数据段与 CRC 都必须完整落在文件内。
        let chunk_end = data_end + 4;
        if chunk_end > bytes.len() {
            return Err(Png16Error::LengthMismatch {
                expected: chunk_end,
                actual: bytes.len(),
            });
        }
        let data = &bytes[data_start..data_end];
        offset = chunk_end;

        if first_chunk && &chunk_type != b"IHDR" {
            return Err(Png16Error::InvalidIhdr {
                reason: "首个 chunk 不是 IHDR".to_string(),
            });
        }
        first_chunk = false;

        match &chunk_type {
            b"IHDR" => {
                if header.is_some() {
                    return Err(Png16Error::InvalidIhdr {
                        reason: "重复的 IHDR".to_string(),
                    });
                }
                header = Some(parse_ihdr(data)?);
            }
            b"IDAT" => {
                if header.is_none() {
                    return Err(Png16Error::InvalidIhdr {
                        reason: "IDAT 出现在 IHDR 之前".to_string(),
                    });
                }
                idat.extend_from_slice(data);
            }
            b"IEND" => {
                saw_end = true;
                break;
            }
            _ => {}
        }
    }

    let header = match header {
        Some(header) => header,
        None => {
            return Err(Png16Error::InvalidIhdr {
                reason: "缺少 IHDR".to_string(),
            });
        }
    };
    if !saw_end {
        // 最小 IEND 块为 12 字节。
        return Err(Png16Error::LengthMismatch {
            expected: offset + 12,
            actual: bytes.len(),
        });
    }
    if idat.is_empty() {
        return Err(Png16Error::Inflate {
            reason: "缺少 IDAT 数据".to_string(),
        });
    }

    let mut raw = Vec::new();
    let mut decoder = ZlibDecoder::new(&idat[..]);
    if let Err(error) = decoder.read_to_end(&mut raw) {
        return Err(Png16Error::Inflate {
            reason: error.to_string(),
        });
    }

    let pixels = unfilter(&raw, header)?;
    let mut samples = Vec::with_capacity(pixels.len() / 2);
    for pair in pixels.chunks_exact(2) {
        samples.push(u16::from_be_bytes([pair[0], pair[1]]));
    }

    Ok(Png16Image {
        width: header.width,
        height: header.height,
        channels: header.channels,
        bit_depth: 16,
        samples,
    })
}

/// 解析 IHDR：只放行 bitDepth 16、colorType 2/6、非隔行。
fn parse_ihdr(data: &[u8]) -> Result<Header, Png16Error> {
    if data.len() != 13 {
        return Err(Png16Error::InvalidIhdr {
            reason: format!("IHDR 长度应为 13，实际 {}", data.len()),
        });
    }
    let width = u32::from_be_bytes([data[0], data[1], data[2], data[3]]);
    let height = u32::from_be_bytes([data[4], data[5], data[6], data[7]]);
    let bit_depth = data[8];
    let color_type = data[9];
    let compression = data[10];
    let filter_method = data[11];
    let interlace = data[12];

    if width == 0 || height == 0 {
        return Err(Png16Error::InvalidIhdr {
            reason: "宽高必须大于零".to_string(),
        });
    }
    if compression != 0 {
        return Err(Png16Error::InvalidIhdr {
            reason: format!("压缩方法必须为 0，实际 {compression}"),
        });
    }
    if filter_method != 0 {
        return Err(Png16Error::InvalidIhdr {
            reason: format!("过滤方法必须为 0，实际 {filter_method}"),
        });
    }
    if interlace != 0 {
        return Err(Png16Error::InvalidIhdr {
            reason: format!("不支持隔行扫描，实际 {interlace}"),
        });
    }
    if color_type != 2 && color_type != 6 {
        return Err(Png16Error::UnsupportedColorType { color_type });
    }
    if bit_depth != 16 {
        return Err(Png16Error::UnsupportedBitDepth { bit_depth });
    }

    Ok(Header {
        width,
        height,
        channels: if color_type == 6 { 4 } else { 3 },
    })
}

/// 逐行反过滤，返回按行排列的原始字节。
fn unfilter(raw: &[u8], header: Header) -> Result<Vec<u8>, Png16Error> {
    let bpp = header.channels as usize * 2;
    let stride = (header.width as usize)
        .checked_mul(bpp)
        .ok_or_else(|| Png16Error::InvalidIhdr {
            reason: "宽度过大，扫描线长度溢出".to_string(),
        })?;
    let expected = (stride + 1)
        .checked_mul(header.height as usize)
        .ok_or_else(|| Png16Error::InvalidIhdr {
            reason: "高度过大，图像长度溢出".to_string(),
        })?;
    if raw.len() != expected {
        return Err(Png16Error::LengthMismatch {
            expected,
            actual: raw.len(),
        });
    }

    let mut pixels = Vec::with_capacity(stride * header.height as usize);
    let mut previous = vec![0u8; stride];
    for row in 0..header.height as usize {
        let start = row * (stride + 1);
        let filter = raw[start];
        let source = &raw[start + 1..start + 1 + stride];
        let mut current = vec![0u8; stride];
        match filter {
            0 => current.copy_from_slice(source),
            1 => {
                for index in 0..stride {
                    let left = if index >= bpp { current[index - bpp] } else { 0 };
                    current[index] = source[index].wrapping_add(left);
                }
            }
            2 => {
                for index in 0..stride {
                    current[index] = source[index].wrapping_add(previous[index]);
                }
            }
            3 => {
                for index in 0..stride {
                    let left = if index >= bpp {
                        u16::from(current[index - bpp])
                    } else {
                        0
                    };
                    let up = u16::from(previous[index]);
                    current[index] = source[index].wrapping_add(((left + up) / 2) as u8);
                }
            }
            4 => {
                for index in 0..stride {
                    let left = if index >= bpp { current[index - bpp] } else { 0 };
                    let up = previous[index];
                    let up_left = if index >= bpp { previous[index - bpp] } else { 0 };
                    current[index] = source[index].wrapping_add(paeth(left, up, up_left));
                }
            }
            other => return Err(Png16Error::InvalidFilter { filter: other }),
        }
        pixels.extend_from_slice(&current);
        previous = current;
    }
    Ok(pixels)
}

/// PNG 规范的 Paeth 预测器。
fn paeth(left: u8, up: u8, up_left: u8) -> u8 {
    let left = i32::from(left);
    let up = i32::from(up);
    let up_left = i32::from(up_left);
    let predictor = left + up - up_left;
    let distance_left = (predictor - left).abs();
    let distance_up = (predictor - up).abs();
    let distance_up_left = (predictor - up_left).abs();
    if distance_left <= distance_up && distance_left <= distance_up_left {
        left as u8
    } else if distance_up <= distance_up_left {
        up as u8
    } else {
        up_left as u8
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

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

    fn zlib(data: &[u8]) -> Vec<u8> {
        let mut encoder =
            flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
        encoder.write_all(data).expect("zlib 压缩");
        encoder.finish().expect("zlib 收尾")
    }

    fn write_chunk(output: &mut Vec<u8>, chunk_type: &[u8; 4], data: &[u8]) {
        output.extend_from_slice(&(data.len() as u32).to_be_bytes());
        output.extend_from_slice(chunk_type);
        output.extend_from_slice(data);
        let mut crc_input = Vec::with_capacity(4 + data.len());
        crc_input.extend_from_slice(chunk_type);
        crc_input.extend_from_slice(data);
        output.extend_from_slice(&crc32(&crc_input).to_be_bytes());
    }

    fn ihdr(width: u32, height: u32, bit_depth: u8, color_type: u8) -> Vec<u8> {
        let mut data = Vec::with_capacity(13);
        data.extend_from_slice(&width.to_be_bytes());
        data.extend_from_slice(&height.to_be_bytes());
        data.push(bit_depth);
        data.push(color_type);
        data.push(0);
        data.push(0);
        data.push(0);
        data
    }

    /// 用给定 IHDR 与已过滤扫描线拼出最小 PNG（IDAT 由本测试自己 zlib 压缩）。
    fn build_png(
        width: u32,
        height: u32,
        bit_depth: u8,
        color_type: u8,
        scanlines: &[u8],
    ) -> Vec<u8> {
        let mut output = PNG_SIGNATURE.to_vec();
        write_chunk(
            &mut output,
            b"IHDR",
            &ihdr(width, height, bit_depth, color_type),
        );
        write_chunk(&mut output, b"IDAT", &zlib(scanlines));
        write_chunk(&mut output, b"IEND", &[]);
        output
    }

    /// 把 16 位样本按 big-endian 铺成字节。
    fn bytes_of(samples: &[u16]) -> Vec<u8> {
        samples
            .iter()
            .flat_map(|sample| sample.to_be_bytes())
            .collect()
    }

    /// 按 PNG 定义对单行做前向过滤（filter 0..=4）。
    fn apply_filter(raw: &[u8], previous: &[u8], filter: u8, bpp: usize) -> Vec<u8> {
        let mut output = Vec::with_capacity(raw.len() + 1);
        output.push(filter);
        for index in 0..raw.len() {
            let left = if index >= bpp { raw[index - bpp] } else { 0 };
            let up = previous[index];
            let up_left = if index >= bpp { previous[index - bpp] } else { 0 };
            let predictor = match filter {
                0 => 0,
                1 => left,
                2 => up,
                3 => ((u16::from(left) + u16::from(up)) / 2) as u8,
                _ => paeth(left, up, up_left),
            };
            output.push(raw[index].wrapping_sub(predictor));
        }
        output
    }

    #[test]
    fn decodes_minimal_rgb16_png() {
        let samples: [u16; 6] = [0x1234, 0x5678, 0x9abc, 0xdef0, 0x0001, 0x01ff];
        let mut scanlines = vec![0u8];
        scanlines.extend_from_slice(&bytes_of(&samples));

        let image = decode_png16(&build_png(2, 1, 16, 2, &scanlines)).expect("16 位 RGB 解码");
        assert_eq!(image.width, 2);
        assert_eq!(image.height, 1);
        assert_eq!(image.channels, 3);
        assert_eq!(image.bit_depth, 16);
        assert_eq!(image.samples, samples.to_vec());
        assert_eq!(image.stride(), 6);
        assert!(!image.is_rgba());
        assert_eq!(image.sample(1, 0, 2), Some(0x01ff));
        assert_eq!(image.sample(2, 0, 0), None);
    }

    #[test]
    fn decodes_minimal_rgba16_png() {
        let samples: [u16; 8] = [0xffff, 0x8000, 0x0000, 0xffff, 0x00ff, 0x0102, 0x0304, 0x7f80];
        let mut scanlines = vec![0u8];
        scanlines.extend_from_slice(&bytes_of(&samples[..4]));
        scanlines.push(0u8);
        scanlines.extend_from_slice(&bytes_of(&samples[4..]));

        let image = decode_png16(&build_png(1, 2, 16, 6, &scanlines)).expect("16 位 RGBA 解码");
        assert_eq!(image.width, 1);
        assert_eq!(image.height, 2);
        assert_eq!(image.channels, 4);
        assert!(image.is_rgba());
        assert_eq!(image.samples, samples.to_vec());
        assert_eq!(image.sample(0, 1, 3), Some(0x7f80));
    }

    #[test]
    fn unfilter_reconstructs_all_filter_types() {
        let width = 3u32;
        // 5 行正好覆盖 filter 0..=4 全部类型。
        let height = 5u32;
        let bpp = 4usize * 2;
        let stride = width as usize * bpp;
        let rows: Vec<Vec<u8>> = (0..height)
            .map(|row| {
                (0..stride)
                    .map(|index| ((row as usize * 31 + index * 7) % 251) as u8)
                    .collect()
            })
            .collect();

        let mut scanlines = Vec::new();
        let mut previous = vec![0u8; stride];
        for (row, raw) in rows.iter().enumerate() {
            scanlines.extend_from_slice(&apply_filter(raw, &previous, row as u8, bpp));
            previous = raw.clone();
        }

        let image = decode_png16(&build_png(width, height, 16, 6, &scanlines)).expect("反过滤");
        let expected: Vec<u8> = rows.concat();
        assert_eq!(bytes_of(&image.samples), expected);
    }

    #[test]
    fn matches_image_crate_rgba16_output() {
        let pixels: Vec<u16> = (0..(2 * 2 * 4))
            .map(|index| (index as u16 * 4097) ^ 0x5a5a)
            .collect();
        let buffer: image::ImageBuffer<image::Rgba<u16>, Vec<u16>> =
            image::ImageBuffer::from_raw(2, 2, pixels.clone()).expect("构造 16 位 RGBA fixture");
        let mut cursor = std::io::Cursor::new(Vec::new());
        buffer
            .write_to(&mut cursor, image::ImageFormat::Png)
            .expect("image crate 编码 16 位 PNG");

        let image = decode_png16(cursor.get_ref()).expect("解码 image crate 产物");
        assert_eq!(image.width, 2);
        assert_eq!(image.height, 2);
        assert_eq!(image.channels, 4);
        assert_eq!(image.samples, pixels);
    }

    #[test]
    fn rejects_bit_depth_8() {
        let scanlines = vec![0u8, 1, 2, 3, 4, 5, 6];
        let error = decode_png16(&build_png(2, 1, 8, 2, &scanlines)).expect_err("8 位必须被拒绝");
        assert_eq!(error, Png16Error::UnsupportedBitDepth { bit_depth: 8 });
        assert!(error.to_string().contains("位深"));
    }

    #[test]
    fn rejects_invalid_signature() {
        let mut bytes = build_png(1, 1, 16, 6, &[0u8; 9]);
        bytes[1] = b'X';
        assert_eq!(decode_png16(&bytes), Err(Png16Error::InvalidSignature));
        assert_eq!(decode_png16(&[0x89, b'P']), Err(Png16Error::InvalidSignature));
        assert_eq!(decode_png16(&[]), Err(Png16Error::InvalidSignature));
    }

    #[test]
    fn rejects_truncated_data() {
        let full = build_png(2, 1, 16, 6, &[0u8; 17]);
        // 砍掉 IDAT 之后的所有内容：chunk 流在中途断裂。
        let truncated = &full[..PNG_SIGNATURE.len() + 8 + 13 + 8 + 4];
        let error = decode_png16(truncated).expect_err("截断数据必须报错");
        assert!(matches!(error, Png16Error::LengthMismatch { .. }));
        assert!(error.to_string().contains("长度不符"));

        // 连签名都截断。
        assert_eq!(decode_png16(&full[..5]), Err(Png16Error::InvalidSignature));
    }

    #[test]
    fn rejects_scanline_length_mismatch() {
        // IHDR 声明 2x1 RGBA，扫描线却只给了 1 个像素。
        let scanlines = vec![0u8; 1 + 4];
        let error =
            decode_png16(&build_png(2, 1, 16, 6, &scanlines)).expect_err("长度不符必须报错");
        assert_eq!(
            error,
            Png16Error::LengthMismatch {
                expected: 17,
                actual: 5
            }
        );
    }
}

// ─────────────────────────────────────────────────────────────
// wasm 导出：仅供 TypeScript 侧调用，不参与 Rust 内部路径。
// ─────────────────────────────────────────────────────────────

/// 把解码结果序列化为 JSON；`samplesBase64` 是 u16 小端字节流的 base64。
#[cfg(feature = "wasm-bindings")]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn decode_png16_json(bytes: &[u8]) -> String {
    use base64::{engine::general_purpose::STANDARD, Engine as _};

    match decode_png16(bytes) {
        Ok(image) => {
            let mut buffer = Vec::with_capacity(image.samples.len() * 2);
            for sample in &image.samples {
                buffer.extend_from_slice(&sample.to_le_bytes());
            }
            serde_json::json!({
                "ok": true,
                "width": image.width,
                "height": image.height,
                "channels": image.channels,
                "bitDepth": image.bit_depth,
                "samplesBase64": STANDARD.encode(&buffer),
            })
            .to_string()
        }
        Err(error) => serde_json::json!({
            "ok": false,
            "code": error_code(&error),
            "message": error.to_string(),
        })
        .to_string(),
    }
}

/// 稳定错误码：TS 侧按字符串判断，不依赖文案。
#[cfg(feature = "wasm-bindings")]
fn error_code(error: &Png16Error) -> &'static str {
    match error {
        Png16Error::InvalidSignature => "INVALID_SIGNATURE",
        Png16Error::InvalidIhdr { .. } => "INVALID_IHDR",
        Png16Error::UnsupportedBitDepth { .. } => "UNSUPPORTED_BIT_DEPTH",
        Png16Error::UnsupportedColorType { .. } => "UNSUPPORTED_COLOR_TYPE",
        Png16Error::Inflate { .. } => "INFLATE_FAILED",
        Png16Error::LengthMismatch { .. } => "LENGTH_MISMATCH",
        Png16Error::InvalidFilter { .. } => "INVALID_FILTER",
    }
}

