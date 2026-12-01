//! MCP-SRV-01 / M9：形状图层的软件光栅化（纯 Rust）。
//!
//! 支持矩形、椭圆、三角形、多边形、线条——与 ShapeLayer.shape 的全部取值对齐。
//! 三角形与多边形共用一套「多边形」判定：三角形只是顶点数为 3 的多边形，
//! 分开实现会产生两套边界约定，而边界差一个像素就是导出结果不一致。
//! 抗锯齿用 **4x4 超采样**：对每个像素取 16 个子样本点判断是否在形状内，
//! 覆盖率即命中比例。比距离场简单、比二值化好看，代价是 16 次判断/像素，
//! 而 MCP 出图是低频操作，这个开销可以接受。
//!
//! 边界约定（与 Canvas 的 fillRect 对齐）：
//! - 矩形覆盖 [x, x+width) × [y, y+height)，右下边界不含，避免相邻矩形出现 2px 重叠；
//! - 椭圆内切于给定矩形，圆心在矩形中心。

use image::RgbaImage;

/// 形状类型。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ShapeKind {
    Rectangle,
    Ellipse,
    /// 三角形；由 width/height 推出顶点，不读用户点位。
    Triangle,
    /// 多边形；顶点由 ShapeSpec 的 points 给出（画布坐标）。
    Polygon,
    /// 线条；画成有厚度的带，零面积路径在部分渲染路径上不可见也无法被点中。
    Line,
}

impl ShapeKind {
    /// 从图层声明的字符串解析；未知值返回 None，由调用方报错而不是猜。
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "rectangle" | "rect" => Some(ShapeKind::Rectangle),
            "ellipse" | "circle" => Some(ShapeKind::Ellipse),
            "triangle" => Some(ShapeKind::Triangle),
            "polygon" => Some(ShapeKind::Polygon),
            "line" => Some(ShapeKind::Line),
            _ => None,
        }
    }
}

/// 单个形状的绘制参数。
#[derive(Debug, Clone)]
pub struct ShapeSpec {
    pub kind: ShapeKind,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    /// 圆角半径；仅矩形生效，超过短边一半时按一半截断。
    pub corner_radius: f64,
    /// 填充色 RGBA；None 表示不填充。
    pub fill: Option<[u8; 4]>,
    pub stroke: Option<[u8; 4]>,
    pub stroke_width: f64,
    pub opacity: f64,
    /// 多边形顶点（画布坐标）；仅 Polygon 使用。
    ///
    /// 点位由调用方给而不是由 Rust 现算：正多边形的边数与朝向是视觉决定，
    /// 由渲染器猜会把六边形画成别的样子，而且客户端与 MCP 会各猜一套。
    pub points: Vec<(f64, f64)>,
}

const SUBSAMPLES: i32 = 4;

/// 判断点是否在圆角矩形内。
fn inside_rounded_rect(px: f64, py: f64, x: f64, y: f64, width: f64, height: f64, radius: f64) -> bool {
    if px < x || py < y || px >= x + width || py >= y + height {
        return false;
    }
    if radius <= 0.0 {
        return true;
    }
    let limit = width.min(height) / 2.0;
    let r = radius.min(limit);
    if r <= 0.0 {
        return true;
    }

    let left = x + r;
    let right = x + width - r;
    let top = y + r;
    let bottom = y + height - r;
    let center_x = if px < left { left } else if px > right { right } else { px };
    let center_y = if py < top { top } else if py > bottom { bottom } else { py };
    let dx = px - center_x;
    let dy = py - center_y;
    dx * dx + dy * dy <= r * r
}

/// 判断点是否在椭圆内（内切于给定矩形）。
fn inside_ellipse(px: f64, py: f64, x: f64, y: f64, width: f64, height: f64) -> bool {
    if width <= 0.0 || height <= 0.0 {
        return false;
    }
    let rx = width / 2.0;
    let ry = height / 2.0;
    let cx = x + rx;
    let cy = y + ry;
    let nx = (px - cx) / rx;
    let ny = (py - cy) / ry;
    nx * nx + ny * ny <= 1.0
}

/// 三角形顶点：顶点朝上、底边贴满包围盒。
///
/// 与客户端 regularPolygonPoints 的朝向约定一致（起始角 -90°），
/// 否则画布上是尖朝上、导出后是尖朝下——这种差异只有出图才发现。
fn triangle_points(spec: &ShapeSpec) -> Vec<(f64, f64)> {
    vec![
        (spec.x + spec.width / 2.0, spec.y),
        (spec.x + spec.width, spec.y + spec.height),
        (spec.x, spec.y + spec.height),
    ]
}

/// 射线法判断点是否在多边形内（偶奇规则）。
///
/// 用偶奇而不是环绕数：这里只处理简单多边形，偶奇的结果与顶点顺序无关，
/// 不会因为调用方顺时针还是逆时针给出两种答案。
fn inside_polygon(points: &[(f64, f64)], px: f64, py: f64) -> bool {
    if points.len() < 3 {
        return false;
    }
    let mut inside = false;
    let mut j = points.len() - 1;
    for i in 0..points.len() {
        let (xi, yi) = points[i];
        let (xj, yj) = points[j];
        if (yi > py) != (yj > py) {
            let denom = yj - yi;
            if denom.abs() > f64::EPSILON {
                let x_at = xi + (py - yi) * (xj - xi) / denom;
                if px < x_at {
                    inside = !inside;
                }
            }
        }
        j = i;
    }
    inside
}

/// 点到线段的距离是否在半厚度以内。
///
/// 线条不做多边形化：一条水平线用多边形表示会退化成零面积，覆盖率全 0。
/// 直接算点到线段的距离，才能表达「有厚度的带」。
fn inside_thick_line(spec: &ShapeSpec, px: f64, py: f64) -> bool {
    let half = spec.stroke_width.max(1.0) / 2.0;
    let x1 = spec.x;
    let y1 = spec.y;
    let x2 = spec.x + spec.width;
    let y2 = spec.y + spec.height;
    let dx = x2 - x1;
    let dy = y2 - y1;
    let length_squared = dx * dx + dy * dy;
    if length_squared <= f64::EPSILON {
        return false;
    }
    let t = (((px - x1) * dx + (py - y1) * dy) / length_squared).clamp(0.0, 1.0);
    let nearest_x = x1 + t * dx;
    let nearest_y = y1 + t * dy;
    let diff_x = px - nearest_x;
    let diff_y = py - nearest_y;
    diff_x * diff_x + diff_y * diff_y <= half * half
}

fn inside(spec: &ShapeSpec, px: f64, py: f64) -> bool {
    match spec.kind {
        ShapeKind::Rectangle => inside_rounded_rect(px, py, spec.x, spec.y, spec.width, spec.height, spec.corner_radius),
        ShapeKind::Ellipse => inside_ellipse(px, py, spec.x, spec.y, spec.width, spec.height),
        ShapeKind::Triangle => inside_polygon(&triangle_points(spec), px, py),
        ShapeKind::Polygon => inside_polygon(&spec.points, px, py),
        ShapeKind::Line => inside_thick_line(spec, px, py),
    }
}

/// 计算像素 (px, py) 被形状覆盖的比例 0..=1。
fn coverage(spec: &ShapeSpec, px: i64, py: i64) -> f64 {
    let step = 1.0 / SUBSAMPLES as f64;
    let mut hits = 0;
    for sy in 0..SUBSAMPLES {
        for sx in 0..SUBSAMPLES {
            let sample_x = px as f64 + (sx as f64 + 0.5) * step;
            let sample_y = py as f64 + (sy as f64 + 0.5) * step;
            if inside(spec, sample_x, sample_y) {
                hits += 1;
            }
        }
    }
    hits as f64 / (SUBSAMPLES * SUBSAMPLES) as f64
}

/// 把形状合成到画布（source-over）。
pub fn draw_shape(canvas: &mut RgbaImage, spec: &ShapeSpec) {
    let opacity = spec.opacity.clamp(0.0, 1.0);
    if opacity <= 0.0 || spec.width <= 0.0 {
        return;
    }
    // 高度可以为 0：水平线条就是这种情况，它的可见区域由 stroke_width 撑开。
    if spec.height < 0.0 {
        return;
    }
    if spec.fill.is_none() && spec.stroke.is_none() {
        return;
    }

    let (canvas_width, canvas_height) = canvas.dimensions();
    // 遍历范围必须覆盖线带的厚度，否则水平/垂直线条会被裁成 0 行像素。
    let half_band = if spec.kind == ShapeKind::Line { spec.stroke_width.max(1.0) / 2.0 } else { 0.0 };
    let min_x = (spec.x - half_band).floor() as i64;
    let min_y = (spec.y - half_band).floor() as i64;
    let max_x = (spec.x + spec.width + half_band).ceil() as i64;
    let max_y = (spec.y + spec.height + half_band).ceil() as i64;

    for py in min_y..max_y {
        if py < 0 || py >= canvas_height as i64 {
            continue;
        }
        for px in min_x..max_x {
            if px < 0 || px >= canvas_width as i64 {
                continue;
            }
            let ratio = coverage(spec, px, py);
            if ratio <= 0.0 {
                continue;
            }

            if let Some(fill) = spec.fill {
                let alpha = (fill[3] as f64 / 255.0) * ratio * opacity;
                blend_pixel(canvas, px as u32, py as u32, fill, alpha);
            }

            // 描边：用「外形状覆盖率 - 内形状覆盖率」得到环带，避免逐像素算距离。
            if spec.stroke.is_some() && spec.stroke_width > 0.0 {
                let stroke = spec.stroke.unwrap();
                let inner_width = (spec.width - 2.0 * spec.stroke_width).max(0.0);
                let inner_height = (spec.height - 2.0 * spec.stroke_width).max(0.0);
                let mut inner = spec.clone();
                inner.x = spec.x + spec.stroke_width;
                inner.y = spec.y + spec.stroke_width;
                inner.width = inner_width;
                inner.height = inner_height;
                inner.corner_radius = (spec.corner_radius - spec.stroke_width).max(0.0);
                let inner_ratio = if inner_width > 0.0 && inner_height > 0.0 {
                    coverage(&inner, px, py)
                } else {
                    0.0
                };
                let ring = (ratio - inner_ratio).max(0.0);
                if ring > 0.0 {
                    let alpha = (stroke[3] as f64 / 255.0) * ring * opacity;
                    blend_pixel(canvas, px as u32, py as u32, stroke, alpha);
                }
            }
        }
    }
}

/// 单像素 source-over 合成（与 render 模块同一套公式）。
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

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgba;

    fn canvas(width: u32, height: u32) -> RgbaImage {
        RgbaImage::from_pixel(width, height, Rgba([0, 0, 0, 0]))
    }

    fn rect(x: f64, y: f64, width: f64, height: f64, color: [u8; 4]) -> ShapeSpec {
        ShapeSpec {
            kind: ShapeKind::Rectangle,
            x,
            y,
            width,
            height,
            corner_radius: 0.0,
            fill: Some(color),
            stroke: None,
            stroke_width: 0.0,
            opacity: 1.0,
            points: Vec::new(),
        }
    }

    fn sample(canvas: &RgbaImage, x: u32, y: u32) -> [u8; 4] {
        canvas.get_pixel(x, y).0
    }

    #[test]
    fn fills_an_aligned_rectangle_exactly() {
        let mut image = canvas(4, 4);
        draw_shape(&mut image, &rect(1.0, 1.0, 2.0, 2.0, [255, 0, 0, 255]));
        assert_eq!(sample(&image, 1, 1), [255, 0, 0, 255]);
        assert_eq!(sample(&image, 2, 2), [255, 0, 0, 255]);
        // 右下边界不含
        assert_eq!(sample(&image, 3, 1), [0, 0, 0, 0]);
        assert_eq!(sample(&image, 1, 3), [0, 0, 0, 0]);
        assert_eq!(sample(&image, 0, 0), [0, 0, 0, 0]);
    }

    #[test]
    fn antialiases_fractional_edges() {
        let mut image = canvas(4, 2);
        draw_shape(&mut image, &rect(0.5, 0.0, 2.0, 2.0, [255, 255, 255, 255]));
        let edge = sample(&image, 0, 0);
        // 透明底上做 source-over 时 RGB 不会被压暗，变化体现在 alpha：
        // 左边缘列覆盖率约 50%，alpha 应是中间值而不是硬跳。
        assert!(edge[3] > 60 && edge[3] < 200, "边缘 alpha 值 {}", edge[3]);
        let inner = sample(&image, 1, 0);
        assert_eq!(inner, [255, 255, 255, 255]);
    }

    #[test]
    fn ellipse_centre_is_filled_and_corners_are_not() {
        let mut image = canvas(8, 8);
        let mut spec = rect(0.0, 0.0, 8.0, 8.0, [0, 255, 0, 255]);
        spec.kind = ShapeKind::Ellipse;
        draw_shape(&mut image, &spec);
        assert_eq!(sample(&image, 4, 4), [0, 255, 0, 255]);
        assert_eq!(sample(&image, 0, 0), [0, 0, 0, 0]);
        assert_eq!(sample(&image, 7, 7), [0, 0, 0, 0]);
    }

    #[test]
    fn rounded_corners_are_transparent() {
        let mut image = canvas(8, 8);
        let mut spec = rect(0.0, 0.0, 8.0, 8.0, [0, 0, 255, 255]);
        spec.corner_radius = 3.0;
        draw_shape(&mut image, &spec);
        assert_eq!(sample(&image, 0, 0), [0, 0, 0, 0]);
        assert_eq!(sample(&image, 4, 4), [0, 0, 255, 255]);
    }

    #[test]
    fn honours_opacity() {
        let mut image = canvas(2, 2);
        let mut spec = rect(0.0, 0.0, 2.0, 2.0, [255, 255, 255, 255]);
        spec.opacity = 0.5;
        draw_shape(&mut image, &spec);
        let pixel = sample(&image, 0, 0);
        // 50% 白叠在透明底上：RGB 仍是 255，alpha 约 128。
        assert_eq!(pixel[0], 255);
        assert!((126..=129).contains(&pixel[3]), "实际 alpha {}", pixel[3]);
    }

    #[test]
    fn draws_a_stroke_ring() {
        let mut image = canvas(6, 6);
        let mut spec = rect(0.0, 0.0, 6.0, 6.0, [0, 0, 0, 0]);
        spec.fill = None;
        spec.stroke = Some([255, 0, 0, 255]);
        spec.stroke_width = 1.0;
        draw_shape(&mut image, &spec);
        // 边框上有颜色，中心没有
        assert!(sample(&image, 0, 3)[3] > 200);
        assert_eq!(sample(&image, 3, 3), [0, 0, 0, 0]);
    }

    #[test]
    fn skips_empty_or_invisible_shapes() {
        let mut image = canvas(2, 2);
        draw_shape(&mut image, &rect(0.0, 0.0, 0.0, 2.0, [255, 0, 0, 255]));
        draw_shape(&mut image, &rect(0.0, 0.0, 2.0, 2.0, [255, 0, 0, 0]));
        assert_eq!(sample(&image, 0, 0), [0, 0, 0, 0]);
    }

    #[test]
    fn parses_known_shape_names_only() {
        assert_eq!(ShapeKind::parse("rectangle"), Some(ShapeKind::Rectangle));
        assert_eq!(ShapeKind::parse("ellipse"), Some(ShapeKind::Ellipse));
        assert_eq!(ShapeKind::parse("triangle"), Some(ShapeKind::Triangle));
        assert_eq!(ShapeKind::parse("polygon"), Some(ShapeKind::Polygon));
        assert_eq!(ShapeKind::parse("line"), Some(ShapeKind::Line));
        assert_eq!(ShapeKind::parse("blob"), None);
    }
}

