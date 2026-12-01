//! MCP-SRV-01 / M10：文本图层光栅化（纯 Rust）。
//!
//! 用 `ab_glyph` 把 TTF/OTF 字节渲成覆盖图，再做 source-over 合成。
//!
//! 为什么字体字节由调用方传入、不内嵌：
//! 一个中文字体全量 10MB 量级，塞进 wasm 会让包体和初始化时间都失控；
//! 而「用哪个字体」本来就是产品决策。这里只提供能力，字体由上层给。
//!
//! 支持范围（有意收窄，超出即报错）：
//! - 单行与多行（按 \n 分行）、左/中/右对齐；
//! - 纯色填充、整体透明度；
//! - **不做**：字间距、行内富文本、竖排、描边、阴影、OpenType 特性。

use ab_glyph::{Font, FontRef, PxScale, ScaleFont};
use image::{Rgba, RgbaImage};

/// 文本错误。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TextError {
    /// 字体字节无法解析（不是有效 TTF/OTF）。
    InvalidFont { reason: String },
    /// 文本为空或字号非法。
    EmptyText,
}

impl std::fmt::Display for TextError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            TextError::InvalidFont { reason } => write!(formatter, "字体无法解析：{}", reason),
            TextError::EmptyText => write!(formatter, "文本为空或字号非法"),
        }
    }
}

impl std::error::Error for TextError {}

/// 文本绘制参数。
#[derive(Debug, Clone)]
pub struct TextSpec {
    pub text: String,
    /// 文本框左上角。
    pub x: f64,
    pub y: f64,
    /// 文本框尺寸，用于居中对齐的可用宽度；<=0 表示不限制。
    pub width: f64,
    pub height: f64,
    pub font_size: f64,
    /// 行高；<=0 时按 font_size * 1.2 处理。
    pub line_height: f64,
    pub color: [u8; 4],
    /// left / center / right。
    pub align: String,
    pub opacity: f64,
}

/// 把文本画到画布上。
pub fn draw_text(canvas: &mut RgbaImage, spec: &TextSpec, font_bytes: &[u8]) -> Result<(), TextError> {
    // 先校验请求本身：文本为空或字号非法时，没必要去解析字体。
    if spec.text.trim().is_empty() || !(spec.font_size > 0.0) {
        return Err(TextError::EmptyText);
    }

    // 全透明时不必解析字体，直接成功返回。
    let opacity = spec.opacity.clamp(0.0, 1.0);
    if opacity <= 0.0 {
        return Ok(());
    }

    let font = FontRef::try_from_slice(font_bytes).map_err(|error| TextError::InvalidFont {
        reason: error.to_string(),
    })?;

    let scale = PxScale::from(spec.font_size as f32);
    let scaled = font.as_scaled(scale);
    let line_height = if spec.line_height > 0.0 {
        spec.line_height
    } else {
        spec.font_size * 1.2
    };
    let ascent = scaled.ascent() as f64;

    let lines: Vec<&str> = spec.text.split('\n').collect();
    let (canvas_width, canvas_height) = canvas.dimensions();
    let limit_width = if spec.width > 0.0 { spec.width } else { 0.0 };

    for (line_index, line) in lines.iter().enumerate() {
        if line.is_empty() {
            continue;
        }
        let line_width: f64 = line
            .chars()
            .map(|character| scaled.h_advance(scaled.glyph_id(character)) as f64)
            .sum();
        let start_x = match spec.align.as_str() {
            "center" if limit_width > 0.0 => spec.x + (limit_width - line_width) / 2.0,
            "right" if limit_width > 0.0 => spec.x + limit_width - line_width,
            _ => spec.x,
        };
        let baseline = spec.y + ascent + line_index as f64 * line_height;

        let mut pen_x = start_x;
        for character in line.chars() {
            let glyph_id = scaled.glyph_id(character);
            let advance = scaled.h_advance(glyph_id) as f64;
            if !character.is_whitespace() {
                let glyph = glyph_id.with_scale_and_position(
                    scale,
                    ab_glyph::point(pen_x as f32, baseline as f32),
                );
                if let Some(outlined) = font.outline_glyph(glyph) {
                    let bounds = outlined.px_bounds();
                    outlined.draw(|gx, gy, coverage| {
                        if coverage <= 0.0 {
                            return;
                        }
                        let px = bounds.min.x as i64 + gx as i64;
                        let py = bounds.min.y as i64 + gy as i64;
                        if px < 0 || py < 0 || px >= canvas_width as i64 || py >= canvas_height as i64 {
                            return;
                        }
                        let alpha = (spec.color[3] as f64 / 255.0) * coverage as f64 * opacity;
                        blend_pixel(canvas, px as u32, py as u32, spec.color, alpha);
                    });
                }
            }
            pen_x += advance;
        }
    }

    Ok(())
}

/// 单像素 source-over 合成（与 shape / render 同一套公式）。
fn blend_pixel(canvas: &mut RgbaImage, x: u32, y: u32, color: [u8; 4], alpha: f64) {
    if alpha <= 0.0 {
        return;
    }
    let destination = canvas.get_pixel_mut(x, y);
    let destination_alpha = destination[3] as f64 / 255.0;
    let out_alpha = alpha + destination_alpha * (1.0 - alpha);
    for channel in 0..3 {
        let source_value = color[channel] as f64;
        let destination_value = destination[channel] as f64;
        let blended = if out_alpha > 0.0 {
            (source_value * alpha + destination_value * destination_alpha * (1.0 - alpha)) / out_alpha
        } else {
            destination_value
        };
        destination[channel] = blended.clamp(0.0, 255.0).round() as u8;
    }
    destination[3] = (out_alpha * 255.0).clamp(0.0, 255.0).round() as u8;
}

/// 供测试：构造一个全透明的画布。
#[cfg(test)]
fn blank(width: u32, height: u32) -> RgbaImage {
    RgbaImage::from_pixel(width, height, Rgba([0, 0, 0, 0]))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec(text: &str) -> TextSpec {
        TextSpec {
            text: text.to_string(),
            x: 0.0,
            y: 0.0,
            width: 0.0,
            height: 0.0,
            font_size: 16.0,
            line_height: 0.0,
            color: [0, 0, 0, 255],
            align: "left".to_string(),
            opacity: 1.0,
        }
    }

    #[test]
    fn rejects_invalid_font_bytes() {
        let mut canvas = blank(8, 8);
        let error = draw_text(&mut canvas, &spec("hi"), b"not a font").unwrap_err();
        assert!(matches!(error, TextError::InvalidFont { .. }));
    }

    #[test]
    fn rejects_empty_text_before_touching_the_font() {
        // 请求校验在字体解析之前：即使字体字节非法，也应先报 EmptyText。
        let error = draw_text(&mut blank(8, 8), &spec("   "), b"not a font").unwrap_err();
        assert_eq!(error, TextError::EmptyText);
    }

    #[test]
    fn rejects_zero_font_size() {
        let mut zero_size = spec("hi");
        zero_size.font_size = 0.0;
        assert_eq!(
            draw_text(&mut blank(8, 8), &zero_size, b"not a font").unwrap_err(),
            TextError::EmptyText,
        );
    }

    #[test]
    fn zero_opacity_is_a_no_op() {
        let mut invisible = spec("hi");
        invisible.opacity = 0.0;
        assert!(draw_text(&mut blank(8, 8), &invisible, b"not a font").is_ok());
    }
}
