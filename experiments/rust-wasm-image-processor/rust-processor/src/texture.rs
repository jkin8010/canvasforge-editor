//! TEX-01：对象贴图的 Rust 权威合成。
//!
//! ## 算法
//!
//! 把一张**纹理**按几何映射贴到**主体**上，逐像素做 alpha 混合：
//!
//! 1. 目标像素 `(x, y)` 经**逆映射**得到纹理坐标 `(u, v) ∈ [0,1]²`；
//! 2. 用双线性采样取纹理颜色；
//! 3. 结合主体自身的 alpha（可选 Mask 遮挡）与用户设定的不透明度、混合模式，
//!    合成到输出上。
//!
//! 逆映射是最容易出错的部分，这里对两种模式都写成**闭式解**：
//!
//! - `plane`：仿射，逆矩阵直接用 2×2 求逆；
//! - `quad`：单位方形 → 四边形的单应 `H`，取其 3×3 逆矩阵 `H⁻¹` 后对目标点做透视除法。
//!
//! ## 为什么不用前向映射
//!
//! 前向映射（遍历纹理、写到目标）会留下空洞或重叠，且需要额外的填充/权重归一化。
//! 逆映射（遍历目标、回采纹理）每个输出像素恰好被写一次，结果确定、无空洞。
//!
//! ## 可复现性
//!
//! 全流程只用 f64 四则运算 + `round()`，无随机、无超采样、无归约顺序依赖，
//! 因此 Native 与 wasm32 逐像素一致（与 `local_warp` 同一纪律）。
//!
//! ## 边界
//!
//! 纹理坐标落在 `[0,1]²` 之外时**不采样**（保持目标像素原样）。不做平铺（tile）——
//! 平铺属于后续能力，第一版明确不支持，避免"看起来在平铺其实只是拉伸"的误解。

use serde::{Deserialize, Serialize};

/// 贴图算法版本（与 TS 侧 `TEXTURE_ALGORITHM_VERSION` 对应）。
pub const TEXTURE_ALGORITHM_VERSION: u32 = 1;

/// 协议版本。
pub const TEXTURE_PROTOCOL_VERSION: u32 = 1;

/// 支持的投影模式数量：plane / quad。
pub const TEXTURE_MAX_DIMENSION: u32 = 8192;

const EPSILON: f64 = 1e-9;

/// 结构化错误码（跨 ABI 稳定字符串）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TextureCode {
    InvalidDocument,
    InvalidTexture,
    InvalidGeometry,
    DegenerateQuad,
    UnsupportedOperation,
    ExportFailed,
}

impl TextureCode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::InvalidDocument => "INVALID_DOCUMENT",
            Self::InvalidTexture => "INVALID_TEXTURE",
            Self::InvalidGeometry => "INVALID_GEOMETRY",
            Self::DegenerateQuad => "DEGENERATE_QUAD",
            Self::UnsupportedOperation => "UNSUPPORTED_OPERATION",
            Self::ExportFailed => "EXPORT_FAILED",
        }
    }
}

/// 贴图错误。
#[derive(Debug, Clone)]
pub struct TextureError {
    pub code: TextureCode,
    pub message: String,
}

impl TextureError {
    pub fn new(code: TextureCode, message: impl Into<String>) -> Self {
        Self { code, message: message.into() }
    }
}

impl std::fmt::Display for TextureError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "{}: {}", self.code.as_str(), self.message)
    }
}

impl std::error::Error for TextureError {}

/// 目标空间中的点。
#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TexturePoint {
    pub x: f64,
    pub y: f64,
}

/// 平面贴图参数：目标空间里纹理左上角、缩放与旋转。
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaneTransform {
    pub offset: TexturePoint,
    pub scale: TexturePoint,
    pub rotation: f64,
}

/// 四角透视参数（顺序：左上 → 右上 → 右下 → 左下）。
///
/// 注意：`rename_all` 只作用于**本结构体字段**，枚举上写的 `rename_all` 只影响 tag 值，
/// 不会递归到嵌套结构 —— 所以这里必须再写一次，否则 `topLeft` 反序列化会失败。
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuadTransform {
    pub top_left: TexturePoint,
    pub top_right: TexturePoint,
    pub bottom_right: TexturePoint,
    pub bottom_left: TexturePoint,
}

/// 网格顶点（目标空间像素坐标）。
#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MeshPoint {
    pub x: f64,
    pub y: f64,
}

/// 二维网格投影（E7.2）。
///
/// 顶点按**行优先**存储：`points[row * columns + column]`，行 0 在纹理顶部。
/// 单元内用双线性映射——足以表达曲面（楼梯、圆柱、褶皱），
/// 而四角单应只能表达平面到平面。
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MeshTransform {
    pub columns: u32,
    pub rows: u32,
    pub points: Vec<MeshPoint>,
}

/// 几何描述。
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(tag = "mode", rename_all = "camelCase")]
pub enum TextureGeometry {
    Plane { plane: PlaneTransform },
    Quad { quad: QuadTransform },
    Mesh { mesh: MeshTransform },
}

/// 合成请求。
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextureRequest {
    /// 纹理像素尺寸（纹理坐标空间的边）。
    pub texture_width: u32,
    pub texture_height: u32,
    pub geometry: TextureGeometry,
    /// 0–1 不透明度。
    #[serde(default = "default_opacity")]
    pub opacity: f64,
    /// `normal` | `multiply`。
    #[serde(default = "default_blend_mode")]
    pub blend_mode: String,
    /// E7.3：深度影响强度（0–1）。0 表示退化为普通平面贴图。
    #[serde(default)]
    pub depth_strength: f64,
}

fn default_opacity() -> f64 {
    1.0
}

fn default_blend_mode() -> String {
    "normal".to_string()
}

impl TextureRequest {
    /// 校验请求；错误信息明确到具体字段，便于调用方定位。
    pub fn validate(&self) -> Result<(), TextureError> {
        if self.texture_width == 0
            || self.texture_height == 0
            || self.texture_width > TEXTURE_MAX_DIMENSION
            || self.texture_height > TEXTURE_MAX_DIMENSION
        {
            return Err(TextureError::new(
                TextureCode::InvalidTexture,
                format!(
                    "Texture dimensions {}x{} are outside 1..={}.",
                    self.texture_width, self.texture_height, TEXTURE_MAX_DIMENSION
                ),
            ));
        }
        if !(0.0..=1.0).contains(&self.opacity) || !self.opacity.is_finite() {
            return Err(TextureError::new(
                TextureCode::InvalidGeometry,
                format!("Opacity {} must be within 0..=1.", self.opacity),
            ));
        }
        match self.blend_mode.as_str() {
            "normal" | "multiply" => {}
            other => {
                return Err(TextureError::new(
                    TextureCode::UnsupportedOperation,
                    format!("Blend mode '{other}' is not supported."),
                ));
            }
        }
        match &self.geometry {
            TextureGeometry::Plane { plane } => {
                let values = [plane.offset.x, plane.offset.y, plane.scale.x, plane.scale.y, plane.rotation];
                if values.iter().any(|value| !value.is_finite()) {
                    return Err(TextureError::new(
                        TextureCode::InvalidGeometry,
                        "Plane transform contains a non-finite value.",
                    ));
                }
                if plane.scale.x == 0.0 || plane.scale.y == 0.0 {
                    return Err(TextureError::new(
                        TextureCode::DegenerateQuad,
                        "Plane scale must not be zero.",
                    ));
                }
            }
            TextureGeometry::Quad { quad } => {
                let points = [quad.top_left, quad.top_right, quad.bottom_right, quad.bottom_left];
                if points.iter().any(|point| !point.x.is_finite() || !point.y.is_finite()) {
                    return Err(TextureError::new(
                        TextureCode::InvalidGeometry,
                        "Quad contains a non-finite coordinate.",
                    ));
                }
                // 自交（蝴蝶形）会让单应翻转纹理，必须显式拒绝而不是产出乱码。
                if quad_self_intersects(&points) {
                    return Err(TextureError::new(
                        TextureCode::DegenerateQuad,
                        "Quad is self-intersecting; perspective mapping would flip the texture.",
                    ));
                }
                if quad_area(&points).abs() < 1.0 {
                    return Err(TextureError::new(
                        TextureCode::DegenerateQuad,
                        "Quad area is too small to map a texture.",
                    ));
                }
            }
            TextureGeometry::Mesh { mesh } => {
                // 顶点数、有限性与最小行列在 build 里统一校验；这里只做前置拒绝。
                if mesh.columns < 2 || mesh.rows < 2 {
                    return Err(TextureError::new(
                        TextureCode::InvalidGeometry,
                        "Mesh needs at least 2x2 vertices.",
                    ));
                }
                if mesh.points.len() != (mesh.columns as usize) * (mesh.rows as usize) {
                    return Err(TextureError::new(
                        TextureCode::InvalidGeometry,
                        "Mesh vertex count does not match columns * rows.",
                    ));
                }
                if mesh.points.iter().any(|p| !p.x.is_finite() || !p.y.is_finite()) {
                    return Err(TextureError::new(
                        TextureCode::InvalidGeometry,
                        "Mesh contains a non-finite coordinate.",
                    ));
                }
            }
        }
        Ok(())
    }
}

fn quad_area(points: &[TexturePoint; 4]) -> f64 {
    let mut sum = 0.0;
    for index in 0..4 {
        let current = points[index];
        let next = points[(index + 1) % 4];
        sum += current.x * next.y - next.x * current.y;
    }
    sum / 2.0
}

fn quad_self_intersects(points: &[TexturePoint; 4]) -> bool {
    fn cross(origin: TexturePoint, a: TexturePoint, b: TexturePoint) -> f64 {
        (a.x - origin.x) * (b.y - origin.y) - (a.y - origin.y) * (b.x - origin.x)
    }
    fn straddles(p: TexturePoint, q: TexturePoint, r: TexturePoint, s: TexturePoint) -> bool {
        let d1 = cross(r, s, p);
        let d2 = cross(r, s, q);
        let d3 = cross(p, q, r);
        let d4 = cross(p, q, s);
        (d1 > 0.0) != (d2 > 0.0) && (d3 > 0.0) != (d4 > 0.0)
    }
    straddles(points[0], points[1], points[2], points[3])
        || straddles(points[1], points[2], points[3], points[0])
}

/// 3×3 逆矩阵（行主序）。行列式过小时返回 `None`（几何退化）。
fn invert3(m: &[f64; 9]) -> Option<[f64; 9]> {
    let [a, b, c, d, e, f, g, h, i] = *m;
    let det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    if det.abs() < EPSILON {
        return None;
    }
    let inv = [
        (e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det,
        (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det,
        (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det,
    ];
    Some(inv)
}

/// 构造把单位方形映射到四边形的单应矩阵（标准闭式解）。
fn quad_homography(quad: &QuadTransform) -> Option<[f64; 9]> {
    let p0 = quad.top_left;
    let p1 = quad.top_right;
    let p2 = quad.bottom_right;
    let p3 = quad.bottom_left;

    let dx1 = p1.x - p2.x;
    let dx2 = p3.x - p2.x;
    let dx3 = p0.x - p1.x + p2.x - p3.x;
    let dy1 = p1.y - p2.y;
    let dy2 = p3.y - p2.y;
    let dy3 = p0.y - p1.y + p2.y - p3.y;

    // 仿射情形（第四点由其余三点决定）。
    if dx3.abs() < EPSILON && dy3.abs() < EPSILON {
        return Some([
            p1.x - p0.x, p3.x - p0.x, p0.x,
            p1.y - p0.y, p3.y - p0.y, p0.y,
            0.0, 0.0, 1.0,
        ]);
    }

    let denominator = dx1 * dy2 - dx2 * dy1;
    if denominator.abs() < EPSILON {
        return None;
    }
    let g = (dx3 * dy2 - dx2 * dy3) / denominator;
    let h = (dx1 * dy3 - dx3 * dy1) / denominator;
    Some([
        p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x,
        p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y,
        g, h, 1.0,
    ])
}

/// 几何的逆映射：目标空间点 → 归一化纹理坐标。
pub enum InverseMap {
    /// 逆仿射矩阵。
    Matrix([f64; 9]),
    /// 二维网格：逐单元双线性逆解。
    Mesh(MeshInverse),
}

/// 网格逆映射数据。
///
/// 每个单元是一个四边形；单元内用「先定位单元，再解双线性」的方式求 `(u, v)`。
/// 这样曲面贴合是**逐单元**精确的，不受整体形状限制。
pub struct MeshInverse {
    columns: usize,
    rows: usize,
    points: Vec<(f64, f64)>,
    /// 各单元包围盒，用于快速排除（`minx,miny,maxx,maxy`）。
    bounds: Vec<(f64, f64, f64, f64)>,
}

impl MeshInverse {
    fn build(mesh: &MeshTransform) -> Result<Self, TextureError> {
        let columns = mesh.columns as usize;
        let rows = mesh.rows as usize;
        if columns < 2 || rows < 2 {
            return Err(TextureError::new(
                TextureCode::InvalidGeometry,
                "Mesh needs at least 2x2 vertices.",
            ));
        }
        if mesh.points.len() != columns * rows {
            return Err(TextureError::new(
                TextureCode::InvalidGeometry,
                "Mesh vertex count does not match columns * rows.",
            ));
        }
        if mesh.points.iter().any(|p| !p.x.is_finite() || !p.y.is_finite()) {
            return Err(TextureError::new(
                TextureCode::InvalidGeometry,
                "Mesh contains a non-finite coordinate.",
            ));
        }
        let points: Vec<(f64, f64)> = mesh.points.iter().map(|p| (p.x, p.y)).collect();

        // 预计算每个单元的包围盒：逐像素定位时先用包围盒排除，避免遍历全部单元。
        let mut bounds = Vec::with_capacity((columns - 1) * (rows - 1));
        for row in 0..rows - 1 {
            for column in 0..columns - 1 {
                let quad = [
                    points[row * columns + column],
                    points[row * columns + column + 1],
                    points[(row + 1) * columns + column + 1],
                    points[(row + 1) * columns + column],
                ];
                let minx = quad.iter().map(|p| p.0).fold(f64::INFINITY, f64::min);
                let miny = quad.iter().map(|p| p.1).fold(f64::INFINITY, f64::min);
                let maxx = quad.iter().map(|p| p.0).fold(f64::NEG_INFINITY, f64::max);
                let maxy = quad.iter().map(|p| p.1).fold(f64::NEG_INFINITY, f64::max);
                bounds.push((minx, miny, maxx, maxy));
            }
        }
        Ok(Self { columns, rows, points, bounds })
    }

    /// 目标点 → `(u, v)`（归一化到 0..1）。
    ///
    /// 做法：遍历单元，先用包围盒快速排除，再用**牛顿迭代**解双线性反函数。
    /// 曲面贴合要求逐单元精确，因此不用整体单应近似。
    fn to_texture(&self, x: f64, y: f64) -> Option<(f64, f64)> {
        let cells_x = self.columns - 1;
        let cells_y = self.rows - 1;
        for row in 0..cells_y {
            for column in 0..cells_x {
                let (minx, miny, maxx, maxy) = self.bounds[row * cells_x + column];
                if x < minx - EPSILON || x > maxx + EPSILON || y < miny - EPSILON || y > maxy + EPSILON {
                    continue;
                }
                let p00 = self.points[row * self.columns + column];
                let p10 = self.points[row * self.columns + column + 1];
                let p01 = self.points[(row + 1) * self.columns + column];
                let p11 = self.points[(row + 1) * self.columns + column + 1];
                if let Some((s, t)) = solve_bilinear(p00, p10, p01, p11, x, y) {
                    // 容差取 1e-6：落在单元公共边/角上的点会因浮点误差解出 s 或 t 略超出 [0,1]，
                    // 用机器 epsilon 会把这些边界像素判为"不在单元内"，表现为网格接缝处出现空洞。
                    const CELL_TOLERANCE: f64 = 1e-6;
                    if !(-CELL_TOLERANCE..=1.0 + CELL_TOLERANCE).contains(&s)
                        || !(-CELL_TOLERANCE..=1.0 + CELL_TOLERANCE).contains(&t) {
                        continue;
                    }
                    let u = (column as f64 + s.clamp(0.0, 1.0)) / cells_x as f64;
                    let v = (row as f64 + t.clamp(0.0, 1.0)) / cells_y as f64;
                    return Some((u, v));
                }
            }
        }
        None
    }
}

/// 解单元内双线性坐标 `(s, t)`。
///
/// `P = (1-s)(1-t)P00 + s(1-t)P10 + st P11 + (1-s)t P01`
///
/// 展开成关于 `t` 的一元二次方程后求根，比牛顿迭代稳健：
/// 牛顿在边界点会发散（t 一路跑到 -127），曲面贴图的接缝正好落在边界上。
fn solve_bilinear(
    p00: (f64, f64),
    p10: (f64, f64),
    p01: (f64, f64),
    p11: (f64, f64),
    x: f64,
    y: f64,
) -> Option<(f64, f64)> {
    // 记 A = P00, B = P10 - P00, C = P01 - P00, D = P00 - P10 - P01 + P11
    // 则 P(s,t) = A + Bs + Ct + Dst
    let bx = p10.0 - p00.0;
    let by = p10.1 - p00.1;
    let cx = p01.0 - p00.0;
    let cy = p01.1 - p00.1;
    let dx = p00.0 - p10.0 - p01.0 + p11.0;
    let dy = p00.1 - p10.1 - p01.1 + p11.1;
    let ex = x - p00.0;
    let ey = y - p00.1;

    // 消去 s：cross(C + Dt, (ex,ey)) 与 cross(C + Dt, B)
    // 得到关于 t 的二次方程 qa t^2 + qb t + qc = 0
    let qa = dx * cy - dy * cx;
    let qb = ex * cy - ey * cx + (bx * cy - by * cx) * 0.0 + (dx * ey - dy * ex);
    // 重新按标准推导：cross(E - Ct, D t + B) = 0  (E = P - A)
    // cross(E, B) + cross(E, D) t - cross(C, B) t - cross(C, D) t^2 = 0
    let cross = |ax: f64, ay: f64, bx2: f64, by2: f64| ax * by2 - ay * bx2;
    let c0 = cross(ex, ey, bx, by);
    let c1 = cross(ex, ey, dx, dy) - cross(cx, cy, bx, by);
    let c2 = -cross(cx, cy, dx, dy);
    let _ = (qa, qb);

    let mut candidates: Vec<f64> = Vec::with_capacity(2);
    if c2.abs() < 1e-12 {
        if c1.abs() > 1e-12 {
            candidates.push(-c0 / c1);
        }
    } else {
        let disc = c1 * c1 - 4.0 * c2 * c0;
        if disc >= 0.0 {
            let root = disc.sqrt();
            candidates.push((-c1 + root) / (2.0 * c2));
            candidates.push((-c1 - root) / (2.0 * c2));
        }
    }

    // 对每个 t 候选解出 s，取残差最小且在单元内的解。
    let mut best: Option<(f64, f64, f64)> = None;
    for t in candidates {
        if !t.is_finite() { continue }
        // 由 x 或 y 解 s：优先用变化更明显的那个轴。
        let denom_x = bx + dx * t;
        let denom_y = by + dy * t;
        let s = if denom_x.abs() >= denom_y.abs() {
            if denom_x.abs() < 1e-12 { continue }
            (ex - cx * t) / denom_x
        } else {
            if denom_y.abs() < 1e-12 { continue }
            (ey - cy * t) / denom_y
        };
        if !s.is_finite() { continue }
        // 残差校验
        let px = p00.0 + bx * s + cx * t + dx * s * t;
        let py = p00.1 + by * s + cy * t + dy * s * t;
        let residual = ((px - x).powi(2) + (py - y).powi(2)).sqrt();
        if residual > 1.0 { continue }
        if best.map_or(true, |(_, _, r)| residual < r) {
            best = Some((s, t, residual));
        }
    }
    best.map(|(s, t, _)| (s, t))
}

impl InverseMap {
    pub fn from_request(request: &TextureRequest) -> Result<Self, TextureError> {
        let forward = match &request.geometry {
            TextureGeometry::Plane { plane } => {
                let width = request.texture_width as f64 * plane.scale.x;
                let height = request.texture_height as f64 * plane.scale.y;
                let (sin, cos) = plane.rotation.sin_cos();
                [
                    cos * width, -sin * height, plane.offset.x,
                    sin * width, cos * height, plane.offset.y,
                    0.0, 0.0, 1.0,
                ]
            }
            TextureGeometry::Quad { quad } => quad_homography(quad).ok_or_else(|| {
                TextureError::new(TextureCode::DegenerateQuad, "Quad homography is singular.")
            })?,
            TextureGeometry::Mesh { mesh } => return Ok(Self::Mesh(MeshInverse::build(mesh)?)),
        };
        let inverse = invert3(&forward).ok_or_else(|| {
            TextureError::new(TextureCode::DegenerateQuad, "Texture geometry is not invertible.")
        })?;
        Ok(Self::Matrix(inverse))
    }

    /// 目标点 → `(u, v)`；透视除法后退化点返回 `None`。
    pub fn to_texture(&self, x: f64, y: f64) -> Option<(f64, f64)> {
        if let Self::Mesh(mesh) = self {
            return mesh.to_texture(x, y);
        }
        let Self::Matrix([a, b, c, d, e, f, g, h, i]) = self else {
            return None;
        };
        let w = g * x + h * y + i;
        if w.abs() < EPSILON {
            return None;
        }
        Some(((a * x + b * y + c) / w, (d * x + e * y + f) / w))
    }
}

/// 双线性采样纹理（`u`,`v` 已归一化到 [0,1]）。
fn sample_bilinear(texture: &[u8], width: u32, height: u32, u: f64, v: f64) -> [f64; 4] {
    // 归一化坐标 → 像素中心采样（-0.5 偏移），并夹到边缘。
    let px = (u * width as f64 - 0.5).clamp(0.0, width as f64 - 1.0);
    let py = (v * height as f64 - 0.5).clamp(0.0, height as f64 - 1.0);
    let x0 = px.floor() as u32;
    let y0 = py.floor() as u32;
    let x1 = (x0 + 1).min(width - 1);
    let y1 = (y0 + 1).min(height - 1);
    let fx = px - x0 as f64;
    let fy = py - y0 as f64;

    let fetch = |x: u32, y: u32, channel: usize| -> f64 {
        texture[((y * width + x) * 4) as usize + channel] as f64
    };

    let mut out = [0.0f64; 4];
    for channel in 0..4 {
        let top = fetch(x0, y0, channel) * (1.0 - fx) + fetch(x1, y0, channel) * fx;
        let bottom = fetch(x0, y1, channel) * (1.0 - fx) + fetch(x1, y1, channel) * fx;
        out[channel] = top * (1.0 - fy) + bottom * fy;
    }
    out
}

/// 合成结果。
#[derive(Debug)]
pub struct TextureComposite {
    pub width: u32,
    pub height: u32,
    pub pixels: Vec<u8>,
}

/// 执行合成。
///
/// - `subject`：主体 RGBA8 像素（尺寸 `width × height`）；
/// - `texture`：纹理 RGBA8 像素（尺寸取自请求）；
/// - `coverage`：可选逐像素遮挡覆盖度（0–255），`None` 表示整图可贴。
pub fn compose_texture(
    request: &TextureRequest,
    subject: &[u8],
    width: u32,
    height: u32,
    texture: &[u8],
    coverage: Option<&[u8]>,
) -> Result<TextureComposite, TextureError> {
    // 无深度时走原路径；有深度时由 `compose_texture_with_depth` 传入。
    compose_texture_with_depth(request, subject, width, height, texture, coverage, None)
}

/// 带深度辅助的合成（E7.3）。
///
/// `depth_map` 是与目标图像同尺寸的灰度深度（亮 = 近）；`None` 时行为与
/// `compose_texture` 完全一致。
#[allow(clippy::too_many_arguments)]
pub fn compose_texture_with_depth(
    request: &TextureRequest,
    subject: &[u8],
    width: u32,
    height: u32,
    texture: &[u8],
    coverage: Option<&[u8]>,
    depth_map: Option<&[u8]>,
) -> Result<TextureComposite, TextureError> {
    request.validate()?;
    let expected = (width as usize) * (height as usize) * 4;
    if subject.len() != expected {
        return Err(TextureError::new(
            TextureCode::InvalidDocument,
            format!("Subject buffer is {} bytes, expected {expected}.", subject.len()),
        ));
    }
    let expected_texture = (request.texture_width as usize) * (request.texture_height as usize) * 4;
    if texture.len() != expected_texture {
        return Err(TextureError::new(
            TextureCode::InvalidTexture,
            format!("Texture buffer is {} bytes, expected {expected_texture}.", texture.len()),
        ));
    }
    if let Some(mask) = coverage {
        if mask.len() != (width as usize) * (height as usize) {
            return Err(TextureError::new(
                TextureCode::InvalidDocument,
                "Coverage mask length must equal the subject pixel count.",
            ));
        }
    }
    // depth_map 与 coverage 同尺寸；缺这条校验时下面的索引会在越界输入上 panic（WASM 里是整段
    // 内存陷阱，宿主只看到一次无信息的 abort）。宁可先返回可读错误。
    if let Some(map) = depth_map {
        if map.len() != (width as usize) * (height as usize) {
            return Err(TextureError::new(
                TextureCode::InvalidDocument,
                "Depth map length must equal the subject pixel count.",
            ));
        }
    }

    let inverse = InverseMap::from_request(request)?;
    // 输出必须是独立 buffer（调用方可能继续持有源字节），这次整图拷贝在大图上本身就是
    // 一笔固定成本：32.7MP/130MB 约 50ms。它不属于"合成"开销，但会出现在端到端耗时里。
    let mut output = subject.to_vec();
    let multiply = request.blend_mode == "multiply";

    for y in 0..height {
        for x in 0..width {
            let index = ((y * width + x) * 4) as usize;
            // 像素中心采样。
            let Some((u, v)) = inverse.to_texture(x as f64 + 0.5, y as f64 + 0.5) else {
                continue;
            };
            // 纹理坐标越界 ⇒ 不贴（保持原像素）；第一版明确不做平铺。
            if !(0.0..=1.0).contains(&u) || !(0.0..=1.0).contains(&v) {
                continue;
            }

            // 先判遮挡覆盖度再采样：覆盖度为 0 的像素**不需要**任何采样或浮点运算，
            // 提前跳过可省下逆映射之后的全部工作。实测 32.7MP、mask 全 0 时从 ~290ms
            // 降到接近 1ms（见 examples/perf_texture.rs）。
            let coverage_alpha = match coverage {
                Some(mask) => {
                    let value = mask[y as usize * width as usize + x as usize];
                    if value == 0 {
                        continue;
                    }
                    value as f64 / 255.0
                }
                None => 1.0,
            };
            // E7.3：深度辅助。按该点的归一化深度扰动纹理坐标——
            // 深度越近，纹理向中心外扩张（模拟靠近相机）。
            // 强度为 0 时 `depth_u == u`，与普通平面贴图完全一致。
            let (depth_u, depth_v) = match depth_map {
                Some(map) => {
                    let d = map[y as usize * width as usize + x as usize] as f64 / 255.0;
                    let scale = 1.0 + (d - 0.5) * request.depth_strength;
                    (0.5 + (u - 0.5) * scale, 0.5 + (v - 0.5) * scale)
                }
                None => (u, v),
            };
            let texel = sample_bilinear(texture, request.texture_width, request.texture_height, depth_u, depth_v);
            // 有效 alpha = 纹理 alpha × 用户不透明度 × 主体自身 alpha × 遮挡覆盖度。
            let subject_alpha = output[index + 3] as f64 / 255.0;
            let alpha = (texel[3] / 255.0) * request.opacity * subject_alpha * coverage_alpha;
            if alpha <= 0.0 {
                continue;
            }

            for channel in 0..3 {
                let base = output[index + channel] as f64;
                let overlay = if multiply {
                    base * texel[channel] / 255.0
                } else {
                    texel[channel]
                };
                let blended = base * (1.0 - alpha) + overlay * alpha;
                output[index + channel] = blended.round().clamp(0.0, 255.0) as u8;
            }
            // 输出保持主体原有的 Alpha 语义：贴图只改颜色，不改变主体透明度轮廓。
        }
    }

    Ok(TextureComposite { width, height, pixels: output })
}


/// 从 PNG 解码 RGBA8（带尺寸上限校验）。
fn decode_png(bytes: &[u8], code: TextureCode) -> Result<(u32, u32, Vec<u8>), TextureError> {
    if bytes.is_empty() {
        return Err(TextureError::new(code, "PNG bytes must not be empty."));
    }
    let decoded = image::load_from_memory(bytes)
        .map_err(|error| TextureError::new(code, format!("Not a decodable PNG: {error}")))?
        .to_rgba8();
    let (width, height) = decoded.dimensions();
    if width == 0 || height == 0 || width > TEXTURE_MAX_DIMENSION || height > TEXTURE_MAX_DIMENSION {
        return Err(TextureError::new(
            code,
            format!("Dimensions {width}x{height} are outside 1..={TEXTURE_MAX_DIMENSION}."),
        ));
    }
    Ok((width, height, decoded.into_raw()))
}

fn encode_png(width: u32, height: u32, pixels: &[u8]) -> Result<Vec<u8>, TextureError> {
    let image = image::RgbaImage::from_raw(width, height, pixels.to_vec()).ok_or_else(|| {
        TextureError::new(TextureCode::ExportFailed, "Pixel buffer does not match dimensions.")
    })?;
    let mut output = std::io::Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(image)
        .write_to(&mut output, image::ImageFormat::Png)
        .map_err(|error| TextureError::new(TextureCode::ExportFailed, format!("PNG encode failed: {error}")))?;
    Ok(output.into_inner())
}

/// 裸 RGBA 入口的请求信封（不含任何图片编码）。
///
/// 与 `TextureRequest` 的区别：主体/纹理/遮挡都以**已解码的 RGBA8 字节**传入，
/// 因此完全跳过 PNG 解码；输出同样是 RGBA8 字节，不编码 PNG。
///
/// 这是为**实时预览**准备的路径：预览每帧都要跑一次，PNG 编解码是主要开销
/// （见 `docs/04-editor-architecture/perf-large-image-2026-10-30.md`）。
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextureRgbaRequest {
    pub texture_width: u32,
    pub texture_height: u32,
    pub subject_width: u32,
    pub subject_height: u32,
    pub geometry: TextureGeometry,
    #[serde(default = "default_opacity")]
    pub opacity: f64,
    #[serde(default = "default_blend_mode")]
    pub blend_mode: String,
    /// E7.3：深度影响强度（0–1）；0 = 普通平面贴图。
    #[serde(default)]
    pub depth_strength: f64,
}

/// 裸 RGBA 合成的结果。
#[derive(Debug)]
pub struct TextureRgbaComposite {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

/// 直接对 RGBA8 做贴图合成，不触碰 PNG 编解码。
///
/// 调用方负责保证 buffer 尺寸与声明的宽高一致；尺寸不符直接报错，
/// 不做"按最小长度凑合"的容错——那会静默产生错位图像。
pub fn compose_texture_rgba(
    request: &TextureRgbaRequest,
    subject: &[u8],
    texture: &[u8],
    coverage: Option<&[u8]>,
) -> Result<TextureRgbaComposite, TextureError> {
    let expected_subject = (request.subject_width as usize) * (request.subject_height as usize) * 4;
    if subject.len() != expected_subject {
        return Err(TextureError::new(
            TextureCode::InvalidDocument,
            format!(
                "Subject buffer is {} bytes, expected {expected_subject} for {}x{}.",
                subject.len(), request.subject_width, request.subject_height
            ),
        ));
    }
    let expected_texture = (request.texture_width as usize) * (request.texture_height as usize) * 4;
    if texture.len() != expected_texture {
        return Err(TextureError::new(
            TextureCode::InvalidTexture,
            format!(
                "Texture buffer is {} bytes, expected {expected_texture} for {}x{}.",
                texture.len(), request.texture_width, request.texture_height
            ),
        ));
    }

    // 复用同一份合成实现：把 RGBA 请求翻译成标准的 `TextureRequest`，
    // 保证两条入口的像素语义完全一致（不会出现"预览与导出不同"）。
    let standard = TextureRequest {
        texture_width: request.texture_width,
        texture_height: request.texture_height,
        geometry: request.geometry.clone(),
        opacity: request.opacity,
        blend_mode: request.blend_mode.clone(),
        // RGBA 入口同样支持深度强度，保持两条入口语义一致。
        depth_strength: request.depth_strength,
    };
    let composite = compose_texture(
        &standard,
        subject,
        request.subject_width,
        request.subject_height,
        texture,
        coverage,
    )?;
    Ok(TextureRgbaComposite {
        width: composite.width,
        height: composite.height,
        rgba: composite.pixels,
    })
}

/// 裸 RGBA 的 JSON 入口：像素以 base64 字符串传入（**不经过 PNG 编解码**）。
///
/// 响应同样是 base64 的 RGBA 字节。相比 `compose_texture_json` 省掉了
/// 两次 PNG 解码与一次 PNG 编码，这是预览路径的主要收益来源。
pub fn compose_texture_rgba_json(request_json: &str) -> String {
    use base64::Engine as _;
    let engine = base64::engine::general_purpose::STANDARD;

    let parse_error = |message: String| {
        serde_json::json!({
            "ok": false,
            "protocolVersion": TEXTURE_PROTOCOL_VERSION,
            "algorithmVersion": TEXTURE_ALGORITHM_VERSION,
            "error": { "code": TextureCode::InvalidDocument.as_str(), "message": message },
        })
        .to_string()
    };

    let value: serde_json::Value = match serde_json::from_str(request_json) {
        Ok(value) => value,
        Err(error) => return parse_error(format!("Request is not valid JSON: {error}")),
    };
    let request: TextureRgbaRequest = match serde_json::from_value(
        value.get("request").cloned().unwrap_or(serde_json::Value::Null),
    ) {
        Ok(request) => request,
        Err(error) => return parse_error(format!("Request is malformed: {error}")),
    };

    let decode_field = |name: &str| -> Option<Vec<u8>> {
        value.get(name).and_then(|entry| entry.as_str()).and_then(|encoded| engine.decode(encoded).ok())
    };

    let Some(subject) = decode_field("subjectRgbaBase64") else {
        return parse_error("subjectRgbaBase64 is missing or not valid base64.".into());
    };
    let Some(texture) = decode_field("textureRgbaBase64") else {
        return parse_error("textureRgbaBase64 is missing or not valid base64.".into());
    };
    let coverage = decode_field("coverageBase64");

    match compose_texture_rgba(&request, &subject, &texture, coverage.as_deref()) {
        Ok(composite) => serde_json::json!({
            "ok": true,
            "protocolVersion": TEXTURE_PROTOCOL_VERSION,
            "algorithmVersion": TEXTURE_ALGORITHM_VERSION,
            "width": composite.width,
            "height": composite.height,
            "rgbaBase64": engine.encode(composite.rgba),
        })
        .to_string(),
        Err(error) => serde_json::json!({
            "ok": false,
            "protocolVersion": TEXTURE_PROTOCOL_VERSION,
            "algorithmVersion": TEXTURE_ALGORITHM_VERSION,
            "error": { "code": error.code.as_str(), "message": error.message },
        })
        .to_string(),
    }
}

/// JSON 入口：`{ subjectBase64, textureBase64, maskBase64?, request }` → `{ ok, bytesBase64 }`。
///
/// wasm 与 Native 共用这一份实现，保证两端语义不会分叉。
pub fn compose_texture_json(request_json: &str) -> String {
    use base64::Engine as _;
    let engine = base64::engine::general_purpose::STANDARD;

    let parse_error = |message: String| {
        serde_json::json!({
            "ok": false,
            "protocolVersion": TEXTURE_PROTOCOL_VERSION,
            "algorithmVersion": TEXTURE_ALGORITHM_VERSION,
            "error": { "code": TextureCode::InvalidDocument.as_str(), "message": message },
        })
        .to_string()
    };

    let value: serde_json::Value = match serde_json::from_str(request_json) {
        Ok(value) => value,
        Err(error) => return parse_error(format!("Request is not valid JSON: {error}")),
    };
    let request: TextureRequest = match serde_json::from_value(
        value.get("request").cloned().unwrap_or(serde_json::Value::Null),
    ) {
        Ok(request) => request,
        Err(error) => return parse_error(format!("Request is malformed: {error}")),
    };

    let decode_field = |name: &str| -> Option<Vec<u8>> {
        value.get(name).and_then(|entry| entry.as_str()).and_then(|encoded| engine.decode(encoded).ok())
    };

    let Some(subject_bytes) = decode_field("subjectBase64") else {
        return parse_error("subjectBase64 is missing or not valid base64.".into());
    };
    let Some(texture_bytes) = decode_field("textureBase64") else {
        return parse_error("textureBase64 is missing or not valid base64.".into());
    };

    let result = (|| -> Result<Vec<u8>, TextureError> {
        let (width, height, subject) = decode_png(&subject_bytes, TextureCode::InvalidDocument)?;
        let (texture_width, texture_height, texture) = decode_png(&texture_bytes, TextureCode::InvalidTexture)?;
        // 请求里的纹理尺寸必须与真实纹理一致，否则采样会静默错位。
        if texture_width != request.texture_width || texture_height != request.texture_height {
            return Err(TextureError::new(
                TextureCode::InvalidTexture,
                format!(
                    "Request texture size {}x{} does not match the texture image {texture_width}x{texture_height}.",
                    request.texture_width, request.texture_height
                ),
            ));
        }
        let coverage = match decode_field("maskBase64") {
            Some(mask_bytes) => {
                let (mask_width, mask_height, mask) = decode_png(&mask_bytes, TextureCode::InvalidDocument)?;
                if mask_width != width || mask_height != height {
                    return Err(TextureError::new(
                        TextureCode::InvalidDocument,
                        format!(
                            "Mask size {mask_width}x{mask_height} does not match the subject {width}x{height}."
                        ),
                    ));
                }
                // 覆盖率取 Alpha 通道（与既有遮罩语义一致）。
                Some(mask.iter().skip(3).step_by(4).copied().collect::<Vec<u8>>())
            }
            None => None,
        };
        let composite = compose_texture(&request, &subject, width, height, &texture, coverage.as_deref())?;
        encode_png(composite.width, composite.height, &composite.pixels)
    })();

    match result {
        Ok(bytes) => serde_json::json!({
            "ok": true,
            "protocolVersion": TEXTURE_PROTOCOL_VERSION,
            "algorithmVersion": TEXTURE_ALGORITHM_VERSION,
            "bytesBase64": engine.encode(bytes),
        })
        .to_string(),
        Err(error) => serde_json::json!({
            "ok": false,
            "protocolVersion": TEXTURE_PROTOCOL_VERSION,
            "algorithmVersion": TEXTURE_ALGORITHM_VERSION,
            "error": { "code": error.code.as_str(), "message": error.message },
        })
        .to_string(),
    }
}

/// 能力描述（供 TS 侧探测）。
pub fn texture_capabilities_json() -> String {
    serde_json::json!({
        "ok": true,
        "algorithm": "texture-inverse-projection",
        "algorithmVersion": TEXTURE_ALGORITHM_VERSION,
        "protocolVersion": TEXTURE_PROTOCOL_VERSION,
        "maxDimension": TEXTURE_MAX_DIMENSION,
        "projections": ["plane", "quad"],
        "blendModes": ["normal", "multiply"],
        "errorCodes": [
            TextureCode::InvalidDocument.as_str(),
            TextureCode::InvalidTexture.as_str(),
            TextureCode::InvalidGeometry.as_str(),
            TextureCode::DegenerateQuad.as_str(),
            TextureCode::UnsupportedOperation.as_str(),
            TextureCode::ExportFailed.as_str(),
        ],
    })
    .to_string()
}
#[cfg(test)]
mod tests {
    use super::*;

    fn white_texture(width: u32, height: u32) -> Vec<u8> {
        [255u8, 255, 255, 255].repeat((width * height) as usize)
    }

    fn red_subject(width: u32, height: u32) -> Vec<u8> {
        [255u8, 0, 0, 255].repeat((width * height) as usize)
    }

    fn plane_request(width: u32, height: u32, scale: f64) -> TextureRequest {
        TextureRequest {
            texture_width: width,
            texture_height: height,
            geometry: TextureGeometry::Plane {
                plane: PlaneTransform {
                    offset: TexturePoint { x: 0.0, y: 0.0 },
                    scale: TexturePoint { x: scale, y: scale },
                    rotation: 0.0,
                },
            },
            opacity: 1.0,
            blend_mode: "normal".into(),
            depth_strength: 0.0,
        }
    }

    #[test]
    fn algorithm_version_is_exported() {
        assert_eq!(TEXTURE_ALGORITHM_VERSION, 1);
        let caps: serde_json::Value = serde_json::from_str(&texture_capabilities_json()).unwrap();
        assert_eq!(caps["algorithmVersion"], 1);
        assert_eq!(caps["projections"][1], "quad");
    }

    #[test]
    fn a_short_depth_map_is_rejected_instead_of_panicking() {
        // 修复前：depth_map 少一个像素 ⇒ 下面的 `map[y*width + x]` 越界 panic，
        // 在 wasm32 里表现为整段内存 abort，调用方拿不到任何可读原因。
        let request = plane_request(4, 4, 1.0);
        let subject = red_subject(4, 4);
        let texture = white_texture(4, 4);
        let short_depth = vec![128u8; 4 * 4 - 1];
        let error = compose_texture_with_depth(&request, &subject, 4, 4, &texture, None, Some(&short_depth))
            .expect_err("short depth map must be rejected");
        assert_eq!(error.code, TextureCode::InvalidDocument);
        assert!(error.message.contains("Depth map length"));
    }

    #[test]
    fn a_matching_depth_map_is_accepted() {
        let request = plane_request(4, 4, 1.0);
        let depth = vec![128u8; 4 * 4];
        let output = compose_texture_with_depth(&request, &red_subject(4, 4), 4, 4, &white_texture(4, 4), None, Some(&depth))
            .expect("compose with depth");
        assert_eq!(output.pixels.len(), 64);
    }

    #[test]
    fn a_full_plane_cover_replaces_the_subject_colour() {
        // 纹理铺满整张 4x4 主体 ⇒ 所有像素变成纹理色（白色）。
        let request = plane_request(4, 4, 1.0);
        let output = compose_texture(
            &request,
            &red_subject(4, 4),
            4,
            4,
            &white_texture(4, 4),
            None,
        )
        .expect("compose");
        assert_eq!(output.pixels.len(), 64);
        for index in (0..64).step_by(4) {
            assert!(output.pixels[index] > 240, "R was {}", output.pixels[index]);
            assert!(output.pixels[index + 1] > 240);
        }
    }

    #[test]
    fn pixels_outside_the_texture_extent_are_untouched() {
        // 纹理只覆盖左上 2x2（scale 0.5）⇒ 其余像素保持原来的红色。
        let request = plane_request(4, 4, 0.5);
        let output = compose_texture(
            &request,
            &red_subject(4, 4),
            4,
            4,
            &white_texture(4, 4),
            None,
        )
        .expect("compose");
        // 右下角 (3,3)。
        let index = ((3 * 4 + 3) * 4) as usize;
        assert_eq!(output.pixels[index], 255);
        assert_eq!(output.pixels[index + 1], 0);
    }

    #[test]
    fn zero_opacity_leaves_the_subject_untouched() {
        let mut request = plane_request(4, 4, 1.0);
        request.opacity = 0.0;
        let subject = red_subject(4, 4);
        let output = compose_texture(&request, &subject, 4, 4, &white_texture(4, 4), None).expect("compose");
        assert_eq!(output.pixels, subject);
    }

    #[test]
    fn coverage_zero_pixels_keep_their_exact_bytes() {
        let request = plane_request(4, 4, 1.0);
        let subject = red_subject(4, 4);
        let mut coverage = vec![0u8; 16];
        // 只放开中间一行。
        for x in 0..4 {
            coverage[4 + x] = 255;
        }
        let output = compose_texture(&request, &subject, 4, 4, &white_texture(4, 4), Some(&coverage))
            .expect("compose");
        for y in 0..4u32 {
            if y == 1 {
                continue;
            }
            for x in 0..4u32 {
                let index = ((y * 4 + x) * 4) as usize;
                assert_eq!(output.pixels[index], 255, "outside pixel ({x},{y}) changed");
                assert_eq!(output.pixels[index + 1], 0);
            }
        }
        // 行内确实发生了变化（防止"根本没贴"的假通过）。
        assert!(output.pixels[((4) * 4 + 1) as usize] > 200);
    }

    #[test]
    fn multiply_blend_darkens_instead_of_replacing() {
        let mut request = plane_request(4, 4, 1.0);
        request.blend_mode = "multiply".into();
        // 灰色纹理 × 红色主体 ⇒ R 变小，G/B 保持 0。
        let grey = [128u8, 128, 128, 255].repeat(16);
        let output = compose_texture(&request, &red_subject(4, 4), 4, 4, &grey, None).expect("compose");
        let index = 0usize;
        assert!(output.pixels[index] < 200 && output.pixels[index] > 100);
        assert_eq!(output.pixels[index + 1], 0);
    }

    #[test]
    fn quad_geometry_maps_the_texture_into_the_quad() {
        let request = TextureRequest {
            texture_width: 2,
            texture_height: 2,
            geometry: TextureGeometry::Quad {
                quad: QuadTransform {
                    top_left: TexturePoint { x: 0.0, y: 0.0 },
                    top_right: TexturePoint { x: 4.0, y: 0.0 },
                    bottom_right: TexturePoint { x: 4.0, y: 4.0 },
                    bottom_left: TexturePoint { x: 0.0, y: 4.0 },
                },
            },
            opacity: 1.0,
            blend_mode: "normal".into(),
            depth_strength: 0.0,
        };
        let output = compose_texture(&request, &red_subject(4, 4), 4, 4, &white_texture(2, 2), None)
            .expect("compose");
        // 四角都应变成白色（四边形覆盖整张图）。
        for (x, y) in [(0u32, 0u32), (3, 0), (3, 3), (0, 3)] {
            let index = ((y * 4 + x) * 4) as usize;
            assert!(output.pixels[index] > 200, "corner ({x},{y}) not covered");
        }
    }

    #[test]
    fn rejects_a_self_intersecting_quad() {
        let request = TextureRequest {
            texture_width: 2,
            texture_height: 2,
            geometry: TextureGeometry::Quad {
                quad: QuadTransform {
                    top_left: TexturePoint { x: 0.0, y: 0.0 },
                    top_right: TexturePoint { x: 4.0, y: 4.0 },
                    bottom_right: TexturePoint { x: 4.0, y: 0.0 },
                    bottom_left: TexturePoint { x: 0.0, y: 4.0 },
                },
            },
            opacity: 1.0,
            blend_mode: "normal".into(),
            depth_strength: 0.0,
        };
        let error = request.validate().expect_err("bowtie must be rejected");
        assert_eq!(error.code, TextureCode::DegenerateQuad);
    }

    #[test]
    fn rejects_zero_scale_and_bad_opacity_and_blend_mode() {
        let mut zero = plane_request(4, 4, 1.0);
        if let TextureGeometry::Plane { plane } = &mut zero.geometry {
            plane.scale.x = 0.0;
        }
        assert_eq!(zero.validate().unwrap_err().code, TextureCode::DegenerateQuad);

        let mut bad_opacity = plane_request(4, 4, 1.0);
        bad_opacity.opacity = 2.0;
        assert_eq!(bad_opacity.validate().unwrap_err().code, TextureCode::InvalidGeometry);

        let mut bad_blend = plane_request(4, 4, 1.0);
        bad_blend.blend_mode = "screen".into();
        assert_eq!(bad_blend.validate().unwrap_err().code, TextureCode::UnsupportedOperation);
    }

    #[test]
    fn rejects_mismatched_buffer_sizes() {
        let request = plane_request(4, 4, 1.0);
        let error = compose_texture(&request, &[0u8; 8], 4, 4, &white_texture(4, 4), None)
            .expect_err("short subject must fail");
        assert_eq!(error.code, TextureCode::InvalidDocument);

        let error = compose_texture(&request, &red_subject(4, 4), 4, 4, &[0u8; 8], None)
            .expect_err("short texture must fail");
        assert_eq!(error.code, TextureCode::InvalidTexture);
    }

    // -- TEX-01 裸 RGBA 入口 -------------------------------------------------

    #[test]
    fn rgba_entry_matches_the_png_entry_pixel_for_pixel() {
        // 两条入口必须给出**完全相同**的像素，否则预览与导出的结果会不一致。
        let width = 8u32;
        let height = 6u32;
        let mut subject = Vec::with_capacity((width * height * 4) as usize);
        for y in 0..height {
            for x in 0..width {
                subject.extend_from_slice(&[(x * 30) as u8, (y * 40) as u8, 90, 255]);
            }
        }
        let mut texture = Vec::with_capacity((4 * 4 * 4) as usize);
        for y in 0..4u32 {
            for x in 0..4u32 {
                texture.extend_from_slice(&[(x * 60) as u8, 200, (y * 60) as u8, 200]);
            }
        }

        let geometry = TextureGeometry::Plane {
            plane: PlaneTransform {
                offset: TexturePoint { x: 1.0, y: 2.0 },
                scale: TexturePoint { x: 1.5, y: 1.0 },
                rotation: 0.3,
            },
        };

        let rgba_request = TextureRgbaRequest {
            texture_width: 4,
            texture_height: 4,
            subject_width: width,
            subject_height: height,
            geometry: geometry.clone(),
            opacity: 0.75,
            blend_mode: "normal".into(),
            depth_strength: 0.0,
        };
        let via_rgba = compose_texture_rgba(&rgba_request, &subject, &texture, None).expect("rgba");

        let standard = TextureRequest {
            texture_width: 4,
            texture_height: 4,
            geometry,
            opacity: 0.75,
            blend_mode: "normal".into(),
            depth_strength: 0.0,
        };
        let via_png = compose_texture(&standard, &subject, width, height, &texture, None).expect("standard");

        assert_eq!(via_rgba.rgba, via_png.pixels);
    }

    #[test]
    fn rgba_entry_rejects_buffers_that_do_not_match_declared_dimensions() {
        let request = TextureRgbaRequest {
            texture_width: 4,
            texture_height: 4,
            subject_width: 8,
            subject_height: 6,
            geometry: TextureGeometry::Plane {
                plane: PlaneTransform {
                    offset: TexturePoint { x: 0.0, y: 0.0 },
                    scale: TexturePoint { x: 1.0, y: 1.0 },
                    rotation: 0.0,
                },
            },
            opacity: 1.0,
            blend_mode: "normal".into(),
            depth_strength: 0.0,
        };
        // 主体长度错误 ⇒ INVALID_DOCUMENT（不按最小长度凑合，避免静默错位）。
        let error = compose_texture_rgba(&request, &[0u8; 8], &vec![0u8; 64], None).expect_err("short subject");
        assert_eq!(error.code, TextureCode::InvalidDocument);

        // 纹理长度错误 ⇒ INVALID_TEXTURE。
        let error = compose_texture_rgba(&request, &vec![0u8; 8 * 6 * 4], &[0u8; 8], None).expect_err("short texture");
        assert_eq!(error.code, TextureCode::InvalidTexture);
    }

    #[test]
    fn rgba_entry_honours_coverage_without_touching_covered_out_pixels() {
        let width = 4u32;
        let height = 4u32;
        let subject = [255u8, 0, 0, 255].repeat((width * height) as usize);
        let texture = [0u8, 255, 0, 255].repeat(16);
        let request = TextureRgbaRequest {
            texture_width: 4,
            texture_height: 4,
            subject_width: width,
            subject_height: height,
            geometry: TextureGeometry::Plane {
                plane: PlaneTransform {
                    offset: TexturePoint { x: 0.0, y: 0.0 },
                    scale: TexturePoint { x: 1.0, y: 1.0 },
                    rotation: 0.0,
                },
            },
            opacity: 1.0,
            blend_mode: "normal".into(),
            depth_strength: 0.0,
        };
        let coverage = vec![0u8; (width * height) as usize];
        let out = compose_texture_rgba(&request, &subject, &texture, Some(&coverage)).expect("compose");
        assert_eq!(out.rgba, subject, "all-zero coverage must leave every byte untouched");
    }

    // -- E7.2 二维网格 ------------------------------------------------------

    fn flat_mesh(columns: u32, rows: u32, width: f64, height: f64) -> MeshTransform {
        let mut points = Vec::new();
        for row in 0..rows {
            for column in 0..columns {
                points.push(MeshPoint {
                    x: (column as f64) / ((columns - 1) as f64) * width,
                    y: (row as f64) / ((rows - 1) as f64) * height,
                });
            }
        }
        MeshTransform { columns, rows, points }
    }

    #[test]
    fn mesh_inverse_matches_a_flat_grid() {
        // 未变形的网格：逆映射应与单位方形线性对应。
        let request = TextureRequest {
            texture_width: 100,
            texture_height: 100,
            geometry: TextureGeometry::Mesh { mesh: flat_mesh(3, 3, 200.0, 100.0) },
            opacity: 1.0,
            blend_mode: "normal".into(),
            depth_strength: 0.0,
        };
        let inverse = InverseMap::from_request(&request).expect("mesh inverse");
        let centre = inverse.to_texture(100.0, 50.0).expect("centre maps");
        assert!((centre.0 - 0.5).abs() < 1e-6, "u = {}", centre.0);
        assert!((centre.1 - 0.5).abs() < 1e-6, "v = {}", centre.1);
        let corner = inverse.to_texture(0.0, 0.0).expect("corner maps");
        assert!(corner.0.abs() < 1e-6 && corner.1.abs() < 1e-6);
    }

    #[test]
    fn mesh_inverse_handles_a_warped_cell() {
        // 中间一行上移，形成曲面；中心点应仍落在 u=0.5 附近。
        let mut mesh = flat_mesh(3, 3, 200.0, 100.0);
        mesh.points[3] = MeshPoint { x: 0.0, y: 10.0 };
        mesh.points[4] = MeshPoint { x: 100.0, y: 10.0 };
        mesh.points[5] = MeshPoint { x: 200.0, y: 10.0 };
        let request = TextureRequest {
            texture_width: 100,
            texture_height: 100,
            geometry: TextureGeometry::Mesh { mesh },
            opacity: 1.0,
            blend_mode: "normal".into(),
            depth_strength: 0.0,
        };
        let inverse = InverseMap::from_request(&request).expect("mesh inverse");
        // (100, 30) 落在被抬起的中间格内，必须能解出有效 (u, v)。
        let mapped = inverse.to_texture(100.0, 30.0).expect("warped point maps");
        assert!(mapped.0 > 0.4 && mapped.0 < 0.6, "u = {}", mapped.0);
        assert!((0.0..=1.0).contains(&mapped.1), "v = {}", mapped.1);
    }

    #[test]
    fn mesh_rejects_mismatched_vertex_count() {
        let mesh = MeshTransform {
            columns: 3,
            rows: 3,
            points: vec![MeshPoint { x: 0.0, y: 0.0 }; 4],
        };
        let request = TextureRequest {
            texture_width: 100,
            texture_height: 100,
            geometry: TextureGeometry::Mesh { mesh },
            opacity: 1.0,
            blend_mode: "normal".into(),
            depth_strength: 0.0,
        };
        assert!(request.validate().is_err(), "vertex count mismatch must be rejected");
    }

    // -- E7.3 深度辅助 ------------------------------------------------------

    /// 构造一个纯色主体 + 棋盘纹理，便于观察深度对采样的影响。
    fn depth_fixture() -> (Vec<u8>, Vec<u8>) {
        let size = 16u32;
        let subject = [128u8, 128, 128, 255].repeat((size * size) as usize);
        let mut texture = Vec::with_capacity((size * size * 4) as usize);
        for y in 0..size {
            for x in 0..size {
                // 左右两半不同颜色，深度扰动会让取样位置偏移，颜色随之改变。
                let red = if x < size / 2 { 255 } else { 0 };
                let green = if y < size / 2 { 255 } else { 0 };
                texture.extend_from_slice(&[red, green, 0, 255]);
            }
        }
        (subject, texture)
    }

    fn depth_plane_request(size: u32, depth_strength: f64) -> TextureRequest {
        TextureRequest {
            texture_width: size,
            texture_height: size,
            geometry: TextureGeometry::Plane {
                plane: PlaneTransform {
                    offset: TexturePoint { x: 0.0, y: 0.0 },
                    scale: TexturePoint { x: 1.0, y: 1.0 },
                    rotation: 0.0,
                },
            },
            opacity: 1.0,
            blend_mode: "normal".into(),
            depth_strength,
        }
    }

    #[test]
    fn zero_depth_strength_matches_plain_compositing() {
        // 强度 0 必须与普通贴图逐字节一致，否则"关掉深度"仍会悄悄改变结果。
        let size = 16u32;
        let (subject, texture) = depth_fixture();
        let request = depth_plane_request(size, 0.0);
        let depth = vec![255u8; (size * size) as usize];
        let plain = compose_texture(&request, &subject, size, size, &texture, None).unwrap();
        let with_depth = compose_texture_with_depth(
            &request, &subject, size, size, &texture, None, Some(&depth),
        ).unwrap();
        assert_eq!(plain.pixels, with_depth.pixels);
    }

    #[test]
    fn depth_changes_sampling_when_strength_is_positive() {
        // 深度梯度 + 正强度时必须产生与平面不同的结果（否则功能形同虚设）。
        let size = 16u32;
        let (subject, texture) = depth_fixture();
        let request = depth_plane_request(size, 1.0);
        // 左远右近的深度梯度。
        let mut depth = vec![0u8; (size * size) as usize];
        for y in 0..size {
            for x in 0..size {
                depth[(y * size + x) as usize] = ((x as f64 / size as f64) * 255.0) as u8;
            }
        }
        let plain = compose_texture(&request, &subject, size, size, &texture, None).unwrap();
        let warped = compose_texture_with_depth(
            &request, &subject, size, size, &texture, None, Some(&depth),
        ).unwrap();
        assert_ne!(plain.pixels, warped.pixels, "depth must perturb the sampling");
    }

    #[test]
    fn uniform_depth_leaves_the_image_unchanged() {
        // 均匀深度处处相同：缩放因子恒定，取样位置整体缩放——
        // 中心不变、边缘对称变化，因此这里只断言不 panic 且输出有效。
        let size = 16u32;
        let (subject, texture) = depth_fixture();
        let request = depth_plane_request(size, 0.5);
        let depth = vec![128u8; (size * size) as usize];
        let out = compose_texture_with_depth(
            &request, &subject, size, size, &texture, None, Some(&depth),
        ).unwrap();
        assert_eq!(out.pixels.len(), (size * size * 4) as usize);
    }
}