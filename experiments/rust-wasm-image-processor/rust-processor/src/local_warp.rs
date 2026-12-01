//! WARP-03：规则网格局部重采样（Rust 权威高质量路径）。
//!
//! 契约来源：`docs/04-editor-architecture/local-warp-and-agent-edit.md` §2 数据契约、§5 质量与兼容性。
//! Canvas 只负责低延迟预览；正式导出与 Agent 接受后的资产必须走本模块，并记录算法版本。
//!
//! # 算法选择：规则网格反向双线性采样
//!
//! 固定为**一种**算法，写死在本模块，不暴露可切换的插值枚举（§6：第一版只实现规则网格 + 固定插值）：
//!
//! - **网格**：控制点是 `(columns + 1) × (rows + 1)` 个顶点，行列号即其在网格上的位置。
//!   相邻四个顶点围成一个单元格；顶点同时带**源坐标**与**当前坐标**。
//! - **前向（源 → 当前）**：单元格内用双线性把归一化坐标 `(s, t) ∈ [0,1]²` 映射到当前坐标
//!   `p = B_current(s, t)`；同一 `(s, t)` 在源坐标四角上得到 `B_source(s, t)`。
//! - **反向（目标像素 → 源像素）**：对目标像素中心 `p`（像素 `(x, y)` 的中心是 `(x+0.5, y+0.5)`），
//!   在其所在单元格内用 Newton 迭代反解 `B_current(s, t) = p`，再用 `(s, t)` 在源坐标四角内
//!   做双线性插值取色。这就是"逐单元格双线性 + 全局反向映射"。
//!
//! 为什么选它（而不是分片仿射 / MLS / TPS）：
//!
//! 1. **可复现**：全流程只有 `f64` 加乘除、比较与 `round()`，没有超采样、没有随机、没有依赖
//!    归约顺序的求和。同一输入、同一网格、同一算法版本在 Native 与 wasm32 上逐像素一致
//!    （§5："同一输入、同一网格和同一算法版本在 Native/WASM 得到相同几何结果"）。
//! 2. **恒等即逐字节恒等**：网格恒等时每个单元格都是单位映射，Newton 在初值上即精确收敛，
//!    反向映射精确等于正向映射的逆，采样权重恰好是 `(1, 0, 0, 0)`，于是 `out == in`——
//!    **包括 alpha = 0 像素里可能存在的 RGB 残值**。这是"像素语义不变"的直接证据。
//! 3. **网格内连续**：分片仿射在单元格边界处导数不连续（可见折线）；MLS/TPS 要在 WASM 上做到
//!    位级可复现成本高，第一版明确不做。
//!
//! 明确不实现：MLS、TPS、自由变形、内容感知补像素。模型"补全新内容"必须作为
//! `candidateAsset` 另行标识，绝不能伪装成纯网格变形。
//!
//! # 采样与边界策略
//!
//! - **像素中心口径**：像素 `(x, y)` 的中心在连续坐标 `(x + 0.5, y + 0.5)`；归一化坐标与像素
//!   坐标换算为 `cont = s * width`、`index = floor(cont)`。
//! - **边界模式 `clamp`（第一版唯一模式）**：反向映射落到 `[0, width] × [0, height]` 之外时把
//!    采样坐标夹到 `[0, width - 1] × [0, height - 1]`（复制边缘像素）。不引入透明补齐：
//!    透明补齐会让"选区外不变"在选区贴边时失效（无法区分"被拉出边界"与"选区外"）。
//!    clamp 的代价（边缘拉伸）是显式且被测试断言的；更彻底的做法是 TS 侧把网格限制在
//!    `bounds` 内（WARP-01 契约）。
//! - **Mask / Selection**：逐像素覆盖度 `c ∈ [0, 1]`，逐通道 `out = round(in + (warped - in) * c)`。
//!    `c == 0` 的像素**原样复制输入字节**（不参与任何浮点运算），因此"mask 外像素语义不变"
//!    是逐字节恒等而非近似相等；`c == 1` 的像素完全取重采样结果。
//!
//! # 透明 / 半透明
//!
//! 颜色按**预乘 alpha** 加权：`sum(color_i · a_i · w_i) / sum(a_i · w_i)`；alpha 自身用普通权重。
//! 这样全透明的邻居不会把颜色"吸黑"，半透明边缘的透明残值不会污染不透明像素。
//! 采样权重和为零时（四个邻居全透明）颜色与 alpha 都取 0，不发明颜色。
//!
//! # 坐标系
//!
//! 控制点坐标统一是「源 PNG 自身的像素坐标空间」：`(0, 0)` 为源图左上角，
//! `[0, width] × [0, height]` 为像素边界网格。`space`（layer / document-selection）与
//! 旋转 / 负缩放等图层变换由调用方（TS 契约层）在换算成本空间后再传入；本模块不感知图层变换，
//! 从而保证"几何结果只由本空间的数值决定"。
//!
//! # 版本与 ABI
//!
//! - [`LOCAL_WARP_ALGORITHM_VERSION`]：算法版本，几何结果或采样口径任何变化都必须递增；
//! - [`LOCAL_WARP_PROTOCOL_VERSION`]：JSON 请求/响应结构版本，字段变更必须递增；
//! - 错误码见 [`LocalWarpCode`]。`INVALID_DOCUMENT` / `IMPORT_FAILED` / `EXPORT_FAILED` /
//!   `UNSUPPORTED_OPERATION` 与 `lib.rs::FacadeErrorCode` 同名同义（同一错误域），
//!   其余为本模块专用码。

use std::io::Cursor;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::json;

/// 算法名（写进 PNG tEXt，作为派生资产的自描述）。
pub const ALGORITHM_NAME: &str = "regular-grid-inverse-bilinear";
/// 算法版本：几何结果或采样口径任何变化都必须递增。
///
/// `1` = 规则网格反向双线性 + 像素中心口径 + clamp 边界 + 预乘 alpha 加权。
pub const LOCAL_WARP_ALGORITHM_VERSION: u32 = 1;

/// JSON 协议版本（请求/响应结构）。
pub const LOCAL_WARP_PROTOCOL_VERSION: u32 = 1;

/// 网格最大列数（含）。
pub const LOCAL_WARP_MAX_COLUMNS: u32 = 256;
/// 网格最大行数（含）。
pub const LOCAL_WARP_MAX_ROWS: u32 = 256;
/// 单边最大像素尺寸，与 `lib.rs::MAX_DECODE_DIMENSION` 口径一致。
pub const LOCAL_WARP_MAX_DIMENSION: u32 = 1 << 18;
/// 反向映射 Newton 迭代上限（每单元格）。
const INVERSE_MAX_ITERATIONS: u32 = 32;
/// 反向映射收敛阈值（归一化 `s` / `t` 坐标的残差）。
const INVERSE_TOLERANCE: f64 = 1e-12;
/// 雅可比行列式退化阈值：小于它即视为单元格折叠。
const DEGENERATE_DETERMINANT: f64 = 1e-12;

// ---------------------------------------------------------------------------
// 错误码
// ---------------------------------------------------------------------------

/// 本模块的全部错误码。`as_str()` 是跨 ABI 的稳定字符串。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LocalWarpCode {
    /// 源 PNG 为空、无法解码，或尺寸非法。
    InvalidDocument,
    /// 网格定义不合法：列/行非正或超限、控制点数量与拓扑不符、行号列号越界、
    /// 控制点重复或坐标为 NaN。
    InvalidGrid,
    /// 控制点源坐标越界 `[0, width] × [0, height]`，或任一分量为无穷。
    GridOutOfBounds,
    /// 网格退化：某单元格在源图侧面积为零（折叠），反向映射无解。
    DegenerateGrid,
    /// mask 无法解码，或尺寸与源图不一致。
    MaskMismatch,
    /// 选择为空：mask 覆盖度全为 0，没有像素受影响。
    EmptySelection,
    /// 几何运算失败：反向映射迭代不收敛（形变过于极端）。
    WarpFailed,
    /// 未知字段值，例如 `boundaryMode` 不是 `clamp`。
    UnsupportedOperation,
    /// 编码输出 PNG 失败。
    ExportFailed,
}

impl LocalWarpCode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::InvalidDocument => "INVALID_DOCUMENT",
            Self::InvalidGrid => "INVALID_GRID",
            Self::GridOutOfBounds => "GRID_OUT_OF_BOUNDS",
            Self::DegenerateGrid => "DEGENERATE_GRID",
            Self::MaskMismatch => "MASK_MISMATCH",
            Self::EmptySelection => "EMPTY_SELECTION",
            Self::WarpFailed => "WARP_FAILED",
            Self::UnsupportedOperation => "UNSUPPORTED_OPERATION",
            Self::ExportFailed => "EXPORT_FAILED",
        }
    }
}

/// 全部错误码，供测试与 ABI 文档枚举。
pub const LOCAL_WARP_CODES: [LocalWarpCode; 9] = [
    LocalWarpCode::InvalidDocument,
    LocalWarpCode::InvalidGrid,
    LocalWarpCode::GridOutOfBounds,
    LocalWarpCode::DegenerateGrid,
    LocalWarpCode::MaskMismatch,
    LocalWarpCode::EmptySelection,
    LocalWarpCode::WarpFailed,
    LocalWarpCode::UnsupportedOperation,
    LocalWarpCode::ExportFailed,
];

/// 本模块的结构化错误（与 `crate::FacadeError` 同构：`code` + `message`，camelCase JSON）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalWarpError {
    /// `LocalWarpCode::as_str()` 的稳定字符串。
    pub code: String,
    pub message: String,
}

impl LocalWarpError {
    pub fn new(code: LocalWarpCode, message: impl Into<String>) -> Self {
        Self {
            code: code.as_str().to_string(),
            message: message.into(),
        }
    }

    /// 由稳定字符串还原错误码（未知码返回 `None`）。
    pub fn code(&self) -> Option<LocalWarpCode> {
        LOCAL_WARP_CODES
            .into_iter()
            .find(|code| code.as_str() == self.code)
    }
}

impl std::fmt::Display for LocalWarpError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for LocalWarpError {}

// ---------------------------------------------------------------------------
// 输入类型
// ---------------------------------------------------------------------------

/// 边界模式：第一版固定只有 `clamp`。
///
/// 用 `#[serde(rename_all = "camelCase")]` 让 JSON 取值为字符串 `"clamp"`；
/// 其它字符串由 `parse_boundary_mode` 显式拒绝为 `UNSUPPORTED_OPERATION`。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum BoundaryMode {
    /// 越过图像边界时复制边缘像素（见模块文档"采样与边界策略"）。
    #[default]
    Clamp,
}

impl BoundaryMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Clamp => "clamp",
        }
    }
}

/// 单个控制点：源坐标与当前坐标，均为源 PNG 像素坐标空间。
#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WarpPoint {
    /// 网格列号，`0..=columns`。
    pub column: u32,
    /// 网格行号，`0..=rows`。
    pub row: u32,
    /// 源图上的位置（网格恒等时的位置）。
    pub source_x: f64,
    pub source_y: f64,
    /// 当前（拖拽后）位置。
    pub current_x: f64,
    pub current_y: f64,
}

/// 网格定义：`(columns + 1) × (rows + 1)` 个控制点，顺序任意（按 `column` / `row` 定位）。
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WarpGrid {
    pub columns: u32,
    pub rows: u32,
    pub points: Vec<WarpPoint>,
}

/// 重采样请求（Native 入口）。
///
/// `mask_coverage` 是**已归一化**的逐像素覆盖度（行主序，`len == width * height`，
/// `0..=255`，`255` = 完全受影响）。mask 的通道语义（alpha / 亮度）由调用方沿用现有
/// `process_mask` 的 `detect_mask_channel` 口径解析成覆盖度后传入——本模块只消费一维覆盖度，
/// 不在 Rust 侧出现第二份 mask 语义判定。
#[derive(Debug, Clone, Copy)]
pub struct WarpRequest<'a> {
    pub source_png: &'a [u8],
    pub grid: &'a WarpGrid,
    pub mask_coverage: Option<&'a [u8]>,
    pub boundary: BoundaryMode,
}

/// 几何结果：与源图同尺寸的 RGBA8 缓冲（`pixels.len() == width * height * 4`）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WarpResult {
    pub width: u32,
    pub height: u32,
    pub algorithm_version: u32,
    pub pixels: Vec<u8>,
}

// ---------------------------------------------------------------------------
// 网格 → 单元格
// ---------------------------------------------------------------------------

/// 单元格：四角按 `(i, j)`、`(i+1, j)`、`(i, j+1)`、`(i+1, j+1)` 顺序存放源坐标与当前坐标。
#[derive(Debug, Clone, Copy)]
struct Cell {
    source: [[f64; 2]; 4],
    current: [[f64; 2]; 4],
    /// 当前坐标轴对齐包围盒 `[min_x, min_y, max_x, max_y]`（像素归类的快速筛）。
    bounds: [f64; 4],
}

/// 校验网格并展平成单元格数组（行主序）。任何失败都是结构化错误，绝不 panic。
fn build_cells(grid: &WarpGrid, width: u32, height: u32) -> Result<Vec<Cell>, LocalWarpError> {
    if grid.columns == 0 || grid.rows == 0 {
        return Err(LocalWarpError::new(
            LocalWarpCode::InvalidGrid,
            "A warp grid requires at least one column and one row.",
        ));
    }
    if grid.columns > LOCAL_WARP_MAX_COLUMNS || grid.rows > LOCAL_WARP_MAX_ROWS {
        return Err(LocalWarpError::new(
            LocalWarpCode::InvalidGrid,
            format!(
                "A warp grid is limited to {LOCAL_WARP_MAX_COLUMNS} columns and {LOCAL_WARP_MAX_ROWS} rows (got {}x{}).",
                grid.columns, grid.rows
            ),
        ));
    }
    let vertex_columns = grid.columns as usize + 1;
    let vertex_rows = grid.rows as usize + 1;
    let expected = vertex_columns * vertex_rows;
    if grid.points.len() != expected {
        return Err(LocalWarpError::new(
            LocalWarpCode::InvalidGrid,
            format!(
                "A {}x{} warp grid expects {expected} control points (a (columns+1)x(rows+1) vertex lattice), got {}.",
                grid.columns,
                grid.rows,
                grid.points.len()
            ),
        ));
    }

    // 顶点槽位：`NAN` 标记"尚未填充"，用于检测缺失与重复。
    let mut source = vec![[f64::NAN; 2]; expected];
    let mut current = vec![[f64::NAN; 2]; expected];
    for point in &grid.points {
        if point.column >= vertex_columns as u32 || point.row >= vertex_rows as u32 {
            return Err(LocalWarpError::new(
                LocalWarpCode::InvalidGrid,
                format!(
                    "Warp point at column {} row {} is outside the {vertex_columns}x{vertex_rows} vertex topology.",
                    point.column, point.row
                ),
            ));
        }
        if [
            point.source_x,
            point.source_y,
            point.current_x,
            point.current_y,
        ]
        .iter()
        .any(|value| value.is_nan())
        {
            return Err(LocalWarpError::new(
                LocalWarpCode::InvalidGrid,
                format!(
                    "Warp point at column {} row {} has a NaN coordinate.",
                    point.column, point.row
                ),
            ));
        }
        let slot = point.row as usize * vertex_columns + point.column as usize;
        if !source[slot][0].is_nan() {
            return Err(LocalWarpError::new(
                LocalWarpCode::InvalidGrid,
                format!(
                    "Duplicate warp point at column {} row {}.",
                    point.column, point.row
                ),
            ));
        }
        source[slot] = [point.source_x, point.source_y];
        current[slot] = [point.current_x, point.current_y];
    }

    // 源坐标必须落在源图像素边界网格 `[0, width] × [0, height]` 内：外侧没有像素可采。
    let max_x = f64::from(width);
    let max_y = f64::from(height);
    for (slot, point) in source.iter().enumerate() {
        if !point[0].is_finite() || !point[1].is_finite() {
            return Err(LocalWarpError::new(
                LocalWarpCode::GridOutOfBounds,
                format!(
                    "Warp vertex (column {}, row {}) has a non-finite source coordinate.",
                    slot % vertex_columns,
                    slot / vertex_columns
                ),
            ));
        }
        if point[0] < 0.0 || point[0] > max_x || point[1] < 0.0 || point[1] > max_y {
            return Err(LocalWarpError::new(
                LocalWarpCode::GridOutOfBounds,
                format!(
                    "Warp vertex (column {}, row {}) source coordinate ({}, {}) is outside the {width}x{height} source.",
                    slot % vertex_columns,
                    slot / vertex_columns,
                    point[0],
                    point[1]
                ),
            ));
        }
    }

    let mut cells = Vec::with_capacity(grid.columns as usize * grid.rows as usize);
    for row in 0..grid.rows as usize {
        for column in 0..grid.columns as usize {
            let i00 = row * vertex_columns + column;
            let i10 = i00 + 1;
            let i01 = i00 + vertex_columns;
            let i11 = i01 + 1;
            let source_corners = [source[i00], source[i10], source[i01], source[i11]];
            let current_corners = [current[i00], current[i10], current[i01], current[i11]];
            // 源侧退化（面积为零）→ 反向映射无解，显式报 DEGENERATE_GRID 而不是产出黑块。
            if !(quad_area(source_corners) > DEGENERATE_DETERMINANT) {
                return Err(LocalWarpError::new(
                    LocalWarpCode::DegenerateGrid,
                    format!(
                        "Source grid cell (column {column}, row {row}) has zero area; the warp cannot be inverted."
                    ),
                ));
            }
            cells.push(Cell {
                source: source_corners,
                current: current_corners,
                bounds: bbox(current_corners),
            });
        }
    }
    Ok(cells)
}

/// 四边形面积（鞋带公式；顶点按 `(0,0) → (1,0) → (1,1) → (0,1)` 环绕）。
fn quad_area(corners: [[f64; 2]; 4]) -> f64 {
    let order = [0usize, 1, 3, 2];
    let mut twice = 0.0;
    for index in 0..4 {
        let a = corners[order[index]];
        let b = corners[order[(index + 1) % 4]];
        twice += a[0] * b[1] - b[0] * a[1];
    }
    (twice / 2.0).abs()
}

/// 轴对齐包围盒 `[min_x, min_y, max_x, max_y]`。
fn bbox(corners: [[f64; 2]; 4]) -> [f64; 4] {
    let mut bounds = [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
    for point in corners {
        bounds[0] = bounds[0].min(point[0]);
        bounds[1] = bounds[1].min(point[1]);
        bounds[2] = bounds[2].max(point[0]);
        bounds[3] = bounds[3].max(point[1]);
    }
    bounds
}

/// 四角双线性插值（`(s, t) ∈ [0,1]²`）。
fn bilinear(corners: [[f64; 2]; 4], s: f64, t: f64) -> [f64; 2] {
    let [a, b, c, d] = corners;
    let w0 = (1.0 - s) * (1.0 - t);
    let w1 = s * (1.0 - t);
    let w2 = (1.0 - s) * t;
    let w3 = s * t;
    [
        w0 * a[0] + w1 * b[0] + w2 * c[0] + w3 * d[0],
        w0 * a[1] + w1 * b[1] + w2 * c[1] + w3 * d[1],
    ]
}

impl Cell {
    /// 前向双线性：`(s, t)` → 当前坐标。
    fn current_point(&self, s: f64, t: f64) -> [f64; 2] {
        bilinear(self.current, s, t)
    }

    /// 前向双线性对 `(s, t)` 的解析偏导：返回 `[dp_ds, dp_dt]`。
    fn current_derivatives(&self, s: f64, t: f64) -> [[f64; 2]; 2] {
        let [a, b, c, d] = self.current;
        [
            [
                (1.0 - t) * (b[0] - a[0]) + t * (d[0] - c[0]),
                (1.0 - t) * (b[1] - a[1]) + t * (d[1] - c[1]),
            ],
            [
                (1.0 - s) * (c[0] - a[0]) + s * (d[0] - b[0]),
                (1.0 - s) * (c[1] - a[1]) + s * (d[1] - b[1]),
            ],
        ]
    }

    /// 轴对齐包围盒测试（含 1e-9 松弛，避免共享边界上的像素因浮点误差被漏掉）。
    fn contains(&self, point: [f64; 2]) -> bool {
        const SLACK: f64 = 1e-9;
        point[0] >= self.bounds[0] - SLACK
            && point[0] <= self.bounds[2] + SLACK
            && point[1] >= self.bounds[1] - SLACK
            && point[1] <= self.bounds[3] + SLACK
    }

    /// 反向映射：当前坐标 `target` → `(s, t)`。
    ///
    /// Newton 迭代（初值取单元格中心）而非解析解：解析解在凹四边形上会选错根，
    /// Newton 从中心出发对常规形变收敛快，且恒等网格上第一步即精确收敛（残差为 0）。
    /// 返回 `Ok(None)` 表示解不在本单元格内 → 该像素属于相邻单元格或网格外。
    fn inverse(&self, target: [f64; 2]) -> Result<Option<[f64; 2]>, LocalWarpError> {
        if !self.contains(target) {
            return Ok(None);
        }
        let mut s = 0.5;
        let mut t = 0.5;
        for _ in 0..INVERSE_MAX_ITERATIONS {
            let current = self.current_point(s, t);
            let residual = [current[0] - target[0], current[1] - target[1]];
            let [dp_ds, dp_dt] = self.current_derivatives(s, t);
            let determinant = dp_ds[0] * dp_dt[1] - dp_ds[1] * dp_dt[0];
            if !determinant.is_finite() || determinant.abs() <= DEGENERATE_DETERMINANT {
                return Err(LocalWarpError::new(
                    LocalWarpCode::DegenerateGrid,
                    "A grid cell collapses to zero area in the warped image.",
                ));
            }
            // 解 J · [ds, dt] = -residual。
            let step_s = (residual[0] * dp_dt[1] - residual[1] * dp_dt[0]) / determinant;
            let step_t = (-residual[0] * dp_ds[1] + residual[1] * dp_ds[0]) / determinant;
            s -= step_s;
            t -= step_t;
            if !s.is_finite() || !t.is_finite() {
                return Ok(None);
            }
            if step_s.abs() <= INVERSE_TOLERANCE && step_t.abs() <= INVERSE_TOLERANCE {
                const SLACK: f64 = 1e-9;
                let inside = s >= -SLACK && s <= 1.0 + SLACK && t >= -SLACK && t <= 1.0 + SLACK;
                return Ok(inside.then_some([s, t]));
            }
            // 跑出单元格邻域即交给别的单元格，避免在错误单元里发散。
            if s.abs() > 4.0 || t.abs() > 4.0 {
                return Ok(None);
            }
        }
        Err(LocalWarpError::new(
            LocalWarpCode::WarpFailed,
            "Inverse warp mapping did not converge; the deformation is too extreme.",
        ))
    }
}

/// 定位像素所属单元格，返回 `(单元格下标, s, t)`；不在任何单元格内返回 `None`。
///
/// 共享边界上的像素可能同时落在两个单元格的包围盒里：按单元格行主序取**第一个**
/// 精确收敛的解，保证结果与遍历顺序无关（可复现）。
fn locate(cells: &[Cell], point: [f64; 2]) -> Result<Option<(usize, f64, f64)>, LocalWarpError> {
    for (index, cell) in cells.iter().enumerate() {
        if !cell.contains(point) {
            continue;
        }
        if let Some([s, t]) = cell.inverse(point)? {
            return Ok(Some((index, s, t)));
        }
    }
    Ok(None)
}

// ---------------------------------------------------------------------------
// 采样
// ---------------------------------------------------------------------------

/// 把连续采样坐标夹到 `[0, width - 1] × [0, height - 1]`（`clamp` 边界模式）。
fn clamp_coordinates(x: f64, y: f64, width: u32, height: u32) -> (f64, f64) {
    // 连续坐标域是 [0.5, width - 0.5]：那才是"像素中心的集合"。
    // 夹到 [0, width - 1] 会让最后一个像素的中心（width - 0.5）被挤成
    // width - 1（倒数第二个像素的中心），整层向右偏半个像素。
    let max_x = f64::from(width) - 0.5;
    let max_y = f64::from(height) - 0.5;
    (x.clamp(0.5, max_x.max(0.5)), y.clamp(0.5, max_y.max(0.5)))
}

/// 在源图上做双线性采样（像素中心口径 + 预乘 alpha 加权），返回 RGBA8。
///
/// 调用方传入**连续采样坐标**：像素 `i` 的中心是 `i + 0.5`。因此左邻居索引是
/// `floor(cont - 0.5)`，小数部分是 `cont - 0.5 - floor(cont - 0.5)`；
/// 直接用 `floor(cont)` 会让 `cont = 0.5`（第一个像素中心）落到 0/1 之间的 50/50 混合，
/// 这是本模块最容易写错的一处。
///
/// 网格外的坐标在 [`clamp_coordinates`] 处被夹到边缘像素 —— 这是 `clamp` 边界的唯一实现点。
fn sample(source: &[u8], width: u32, height: u32, cont_x: f64, cont_y: f64) -> [u8; 4] {
    let (x, y) = clamp_coordinates(cont_x, cont_y, width, height);
    // 平移到"像素索引坐标"：x = 0 表示第一个像素的中心。
    let index_x = x - 0.5;
    let index_y = y - 0.5;
    let x0 = index_x.floor();
    let y0 = index_y.floor();
    let fx = index_x - x0;
    let fy = index_y - y0;
    // 越界（例如 cont = 0 落在第一个像素中心左侧）用相邻像素，再统一 clamp 索引。
    let x0 = (x0 as i64).clamp(0, i64::from(width) - 1) as u32;
    let y0 = (y0 as i64).clamp(0, i64::from(height) - 1) as u32;
    // 权重恰好为零的邻居折叠到主邻居上：恒等采样因此是**严格**的像素拷贝
    // （否则 `x - floor(x)` 的极小非零残差会让颜色出现 1 个 LSB 的偏移）。
    let x1 = if fx == 0.0 { x0 } else { (x0 + 1).min(width - 1) };
    let y1 = if fy == 0.0 { y0 } else { (y0 + 1).min(height - 1) };
    let weights = [
        (1.0 - fx) * (1.0 - fy),
        fx * (1.0 - fy),
        (1.0 - fx) * fy,
        fx * fy,
    ];
    let offsets = [
        (y0 * width + x0) as usize * 4,
        (y0 * width + x1) as usize * 4,
        (y1 * width + x0) as usize * 4,
        (y1 * width + x1) as usize * 4,
    ];
    let mut alpha_sum = 0.0;
    let mut premultiplied = [0.0f64; 3];
    for (weight, offset) in weights.iter().zip(offsets) {
        let alpha = f64::from(source[offset + 3]);
        alpha_sum += alpha * weight;
        for channel in 0..3 {
            premultiplied[channel] += f64::from(source[offset + channel]) * alpha * weight;
        }
    }
    let weight_sum: f64 = weights.iter().sum();
    if weight_sum <= 0.0 {
        // 数值边界：权重全为 0（理论上不会出现），保持全透明。
        return [0, 0, 0, 0];
    }
    if alpha_sum > 0.0 {
        return [
            round_unit(premultiplied[0] / alpha_sum),
            round_unit(premultiplied[1] / alpha_sum),
            round_unit(premultiplied[2] / alpha_sum),
            // alpha 是"未插值"的通道：按权重归一化，而不是按 alpha 归一化。
            round_unit(alpha_sum / weight_sum),
        ];
    }
    // 参与采样的邻居**全部**透明：预乘归一化会得到 0/0，颜色无从定义。
    // 此时退回直通（straight-alpha）加权：alpha = 0，颜色是邻居 RGB 残值的加权平均。
    // 这样"全透明区域 + 透明像素里的历史 RGB 残值"都不被发明或抹掉，
    // 恒等网格下仍是严格的逐字节拷贝。
    let mut straight = [0.0f64; 3];
    for (weight, offset) in weights.iter().zip(offsets) {
        for channel in 0..3 {
            straight[channel] += f64::from(source[offset + channel]) * weight;
        }
    }
    [
        round_unit(straight[0] / weight_sum),
        round_unit(straight[1] / weight_sum),
        round_unit(straight[2] / weight_sum),
        0,
    ]
}

/// 把 `0..=255` 的浮点值四舍五入并夹到 `u8`。
fn round_unit(value: f64) -> u8 {
    value.round().clamp(0.0, 255.0) as u8
}

// ---------------------------------------------------------------------------
// 主入口：几何重采样（纯函数）
// ---------------------------------------------------------------------------

/// 对一个像素求重采样结果。`(s, t)` 与单元格由 [`locate`] 给出；找不到答案时（像素在网格外）
/// 采样源图左上缘 `(0.0, 0.0)` —— 网格外像素不参与变形，`clamp` 语义下它的像在网格外，
/// 因此取源图边缘像素（见模块文档"采样与边界策略"）。
fn warp_pixel(
    cells: &[Cell],
    source: &[u8],
    width: u32,
    height: u32,
    x: u32,
    y: u32,
) -> Result<[u8; 4], LocalWarpError> {
    let pixel = [f64::from(x) + 0.5, f64::from(y) + 0.5];
    // 先在所在单元格内精确反解；落在任何单元格内时就是精确解。
    if let Some((index, s, t)) = locate(cells, pixel)? {
        let source_point = bilinear(cells[index].source, s, t);
        return Ok(sample(source, width, height, source_point[0], source_point[1]));
    }
    // 像素在网格外侧（形变把网格边界内缩）：`clamp` 语义 = 复制网格边缘的像。
    // 取最近的单元格，把 (s, t) 夹到 [0, 1]，用同一单元格的源侧映射取值。
    let (index, s, t) = nearest_cell(cells, pixel);
    let source_point = bilinear(
        cells[index].source,
        s.clamp(0.0, 1.0),
        t.clamp(0.0, 1.0),
    );
    Ok(sample(source, width, height, source_point[0], source_point[1]))
}

/// 找到离 `point` 最近的单元格，并返回它在单元格连续域内的归一化坐标（可能超出 [0,1]）。
///
/// 距离用轴对齐包围盒的平方距离：对 `clamp` 语义而言"最近边界"足够，
/// 且不需要再次迭代反解（该像素本来就不在单元格内，Newton 可能不收敛）。
fn nearest_cell(cells: &[Cell], point: [f64; 2]) -> (usize, f64, f64) {
    let mut best = (0usize, 0.5, 0.5, f64::INFINITY);
    for (index, cell) in cells.iter().enumerate() {
        let [min_x, min_y, max_x, max_y] = cell.bounds;
        let dx = (min_x - point[0]).max(0.0).max(point[0] - max_x);
        let dy = (min_y - point[1]).max(0.0).max(point[1] - max_y);
        let distance = dx * dx + dy * dy;
        if distance < best.3 {
            // 包围盒的线性归一化是单元格双线性映射的良好近似；越界部分随后被 clamp。
            let s = if max_x > min_x { (point[0] - min_x) / (max_x - min_x) } else { 0.5 };
            let t = if max_y > min_y { (point[1] - min_y) / (max_y - min_y) } else { 0.5 };
            best = (index, s, t, distance);
        }
    }
    (best.0, best.1, best.2)
}

/// 纯几何重采样：输入解码后的源 RGBA 与该尺寸的网格，输出同尺寸 RGBA。
///
/// 本函数不含 I/O，是 Native 测试与 [`warp_rgba_bytes`] 的共用实现，也是 Native/WASM
/// 对拍的唯一几何来源。
pub fn warp_rgba(
    source_rgba: &[u8],
    width: u32,
    height: u32,
    grid: &WarpGrid,
) -> Result<Vec<u8>, LocalWarpError> {
    let expected = (width as usize) * (height as usize) * 4;
    if width == 0 || height == 0 || source_rgba.len() != expected {
        return Err(LocalWarpError::new(
            LocalWarpCode::InvalidDocument,
            format!(
                "Source buffer does not match {width}x{height} RGBA8 (got {} bytes, expected {expected}).",
                source_rgba.len()
            ),
        ));
    }
    let cells = build_cells(grid, width, height)?;
    let mut output = vec![0u8; expected];
    for y in 0..height {
        for x in 0..width {
            let sampled = warp_pixel(&cells, source_rgba, width, height, x, y)?;
            let base = ((y as usize) * width as usize + x as usize) * 4;
            output[base..base + 4].copy_from_slice(&sampled);
        }
    }
    Ok(output)
}

/// 解析 mask 覆盖度 PNG 为逐像素 `0..=255` 覆盖度（行主序）。
///
/// 通道语义与本 crate 既有的 `detect_mask_channel` 完全一致：
/// **整张图完全不透明 → 取亮度**（规范遮罩：`0.2126R + 0.7152G + 0.0722B`，再乘 alpha）；
/// **否则 → 取 alpha**（历史 alpha 语义遮罩）。这里不引入第二套判定规则。
fn decode_mask_coverage(bytes: &[u8]) -> Result<(u32, u32, Vec<u8>), LocalWarpError> {
    let mask = image::load_from_memory(bytes)
        .map_err(|error| {
            LocalWarpError::new(
                LocalWarpCode::MaskMismatch,
                format!("Mask is not a decodable image: {error}"),
            )
        })?
        .to_rgba8();
    let (width, height) = mask.dimensions();
    let luminance = mask.pixels().all(|pixel| pixel.0[3] == 255);
    let coverage = mask
        .pixels()
        .map(|pixel| {
            let [red, green, blue, alpha] = pixel.0;
            if luminance {
                let luma =
                    0.2126 * f32::from(red) + 0.7152 * f32::from(green) + 0.0722 * f32::from(blue);
                ((luma * f32::from(alpha)) / 255.0).round().clamp(0.0, 255.0) as u8
            } else {
                alpha
            }
        })
        .collect();
    Ok((width, height, coverage))
}

/// 把重采样结果按 mask 覆盖度混合回原图。`coverage == 0` 的像素**逐字节复制**原值。
fn blend_with_coverage(
    original: &[u8],
    warped: &[u8],
    coverage: &[u8],
) -> Result<Vec<u8>, LocalWarpError> {
    if original.len() != warped.len() || original.len() / 4 != coverage.len() {
        return Err(LocalWarpError::new(
            LocalWarpCode::MaskMismatch,
            "Mask coverage length must equal the source pixel count.",
        ));
    }
    let mut output = Vec::with_capacity(original.len());
    for (index, &value) in coverage.iter().enumerate() {
        let base = index * 4;
        if value == 0 {
            // 覆盖度为零：不参与浮点运算，逐字节保持输入（"mask 外像素语义不变"的实现）。
            output.extend_from_slice(&original[base..base + 4]);
            continue;
        }
        for channel in 0..4 {
            let inside = f64::from(original[base + channel]);
            if value == 255 {
                output.push(warped[base + channel]);
                continue;
            }
            let warped_value = f64::from(warped[base + channel]);
            let alpha = f64::from(value) / 255.0;
            output.push(round_unit(inside + (warped_value - inside) * alpha));
        }
    }
    Ok(output)
}

/// 主入口（Native）：源 PNG 字节 + 网格 + 可选 mask 覆盖度 → 变形后的 PNG 字节。
///
/// 语义：
/// - 输出 PNG 与源图同尺寸（局部重采样不改变画布尺寸，因此不可能产生"整层缩放"）；
/// - `mask_coverage == None` → 整张图参与变形（等价于覆盖度全 255）；
/// - `mask_coverage == Some(全 0)` → [`LocalWarpCode::EmptySelection`]（空选择显式拒绝）；
/// - 覆盖度 0 之外的所有像素按 [`blend_with_coverage`] 混合。
pub fn warp_png_bytes(request: WarpRequest<'_>) -> Result<Vec<u8>, LocalWarpError> {
    match request.boundary {
        BoundaryMode::Clamp => {}
    }
    let (width, height, source_rgba) = decode_source(request.source_png)?;
    let coverage = match request.mask_coverage {
        Some(coverage) => {
            // 一维覆盖度入口：调用方已按 `detect_mask_channel` 解析过通道语义。
            if coverage.len() != (width as usize) * (height as usize) {
                return Err(LocalWarpError::new(
                    LocalWarpCode::MaskMismatch,
                    format!(
                        "Mask coverage must have {width}x{height} = {} entries, got {}.",
                        (width as usize) * (height as usize),
                        coverage.len()
                    ),
                ));
            }
            coverage.to_vec()
        }
        None => vec![255u8; (width as usize) * (height as usize)],
    };
    if coverage.iter().all(|&value| value == 0) {
        return Err(LocalWarpError::new(
            LocalWarpCode::EmptySelection,
            "The selection is empty; no pixel is covered by the mask.",
        ));
    }
    let warped = warp_rgba(&source_rgba, width, height, request.grid)?;
    let blended = blend_with_coverage(&source_rgba, &warped, &coverage)?;
    encode_rgba(width, height, &blended)
}

/// 便捷入口：直接返回 RGBA8 缓冲（跳过 PNG 编解码），供对拍与测试使用。
pub fn warp_rgba_bytes(
    source_png: &[u8],
    grid: &WarpGrid,
    mask_coverage: Option<&[u8]>,
    boundary: BoundaryMode,
) -> Result<WarpResult, LocalWarpError> {
    let (width, height, source_rgba) = decode_source(source_png)?;
    let coverage = match mask_coverage {
        Some(coverage) => {
            if coverage.len() != (width as usize) * (height as usize) {
                return Err(LocalWarpError::new(
                    LocalWarpCode::MaskMismatch,
                    format!(
                        "Mask coverage must have {width}x{height} = {} entries, got {}.",
                        (width as usize) * (height as usize),
                        coverage.len()
                    ),
                ));
            }
            coverage.to_vec()
        }
        None => vec![255u8; (width as usize) * (height as usize)],
    };
    if coverage.iter().all(|&value| value == 0) {
        return Err(LocalWarpError::new(
            LocalWarpCode::EmptySelection,
            "The selection is empty; no pixel is covered by the mask.",
        ));
    }
    let _ = boundary;
    let warped = warp_rgba(&source_rgba, width, height, grid)?;
    let blended = blend_with_coverage(&source_rgba, &warped, &coverage)?;
    Ok(WarpResult {
        width,
        height,
        algorithm_version: LOCAL_WARP_ALGORITHM_VERSION,
        pixels: blended,
    })
}

fn decode_source(bytes: &[u8]) -> Result<(u32, u32, Vec<u8>), LocalWarpError> {
    if bytes.is_empty() {
        return Err(LocalWarpError::new(
            LocalWarpCode::InvalidDocument,
            "Source PNG bytes must not be empty.",
        ));
    }
    let decoded = image::load_from_memory(bytes)
        .map_err(|error| {
            LocalWarpError::new(
                LocalWarpCode::InvalidDocument,
                format!("Source is not a decodable PNG: {error}"),
            )
        })?
        .to_rgba8();
    let (width, height) = decoded.dimensions();
    if width == 0
        || height == 0
        || width > LOCAL_WARP_MAX_DIMENSION
        || height > LOCAL_WARP_MAX_DIMENSION
    {
        return Err(LocalWarpError::new(
            LocalWarpCode::InvalidDocument,
            format!(
                "Source dimensions {width}x{height} are outside 1..={LOCAL_WARP_MAX_DIMENSION}."
            ),
        ));
    }
    Ok((width, height, decoded.into_raw()))
}

fn encode_rgba(width: u32, height: u32, pixels: &[u8]) -> Result<Vec<u8>, LocalWarpError> {
    let image = image::RgbaImage::from_raw(width, height, pixels.to_vec()).ok_or_else(|| {
        LocalWarpError::new(
            LocalWarpCode::InvalidDocument,
            "Warp buffer does not match the source dimensions.",
        )
    })?;
    let mut output = Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(image)
        .write_to(&mut output, image::ImageFormat::Png)
        .map_err(|error| {
            LocalWarpError::new(
                LocalWarpCode::ExportFailed,
                format!("Failed to encode warped PNG: {error}"),
            )
        })?;
    // §5："正式导出和 Agent 接受后的资产必须走 Rust/WASM 高质量路径，并记录算法版本"。
    // 版本写进 PNG 的 tEXt 摘要（作为派生资产的自描述），同时也在 JSON 响应里返回；
    // 写回失败不影响像素结果（除签名外的 chunk 复制不会改变 IHDR/IDAT）。
    let annotated = crate::png_write::png_set_metadata_json(
        &output.into_inner(),
        &json!({ "text": [{ "op": "set", "keyword": "AlgorithmVersion", "text": LOCAL_WARP_ALGORITHM_VERSION.to_string() }, { "op": "set", "keyword": "Algorithm", "text": ALGORITHM_NAME }] })
            .to_string(),
    );
    match serde_json::from_str::<serde_json::Value>(&annotated) {
        Ok(value) if value.get("ok").and_then(serde_json::Value::as_bool) == Some(true) => {
            let encoded = value
                .get("bytesBase64")
                .and_then(serde_json::Value::as_str)
                .unwrap_or_default();
            BASE64.decode(encoded).map_err(|error| {
                LocalWarpError::new(
                    LocalWarpCode::ExportFailed,
                    format!("Failed to annotate the warped PNG: {error}"),
                )
            })
        }
        _ => Err(LocalWarpError::new(
            LocalWarpCode::ExportFailed,
            "Failed to annotate the warped PNG with its algorithm version.",
        )),
    }
}

// ---------------------------------------------------------------------------
// JSON ABI（wasm 与 facade 共用）
// ---------------------------------------------------------------------------

/// 请求信封。`source` 可以是 base64 字符串（`sourceBase64`），也可以是裸字节
/// （`sourceBytes`，由 wasm 侧直接传入，省一次 base64 编解码）。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalWarpRequestJson {
    /// 源 PNG 的 base64（与 `sourceBytes` 二选一，`sourceBytes` 优先）。
    #[serde(default)]
    pub source_base64: Option<String>,
    /// 源 PNG 的裸字节（wasm 侧使用）。
    #[serde(default, skip_deserializing)]
    pub source_bytes: Option<Vec<u8>>,
    /// 可选 mask：base64（`maskBase64`）或裸字节（`maskBytes`）。
    #[serde(default)]
    pub mask_base64: Option<String>,
    #[serde(default, skip_deserializing)]
    pub mask_bytes: Option<Vec<u8>>,
    pub grid: WarpGrid,
    /// `"clamp"`（默认，也是第一版唯一取值）。其它取值 → `UNSUPPORTED_OPERATION`。
    #[serde(default)]
    pub boundary_mode: Option<String>,
}

/// 响应信封。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalWarpResponse {
    pub ok: bool,
    pub protocol_version: u32,
    pub algorithm_version: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    /// 变形后 PNG 的 base64（`warp_png_json` 使用）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bytes_base64: Option<String>,
    /// 变形后 RGBA8 的 base64（`warp_rgba_json` 使用，供 Native/WASM 逐像素对拍）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rgba_base64: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<LocalWarpError>,
}

impl LocalWarpResponse {
    fn success_bytes(width: u32, height: u32, bytes: &[u8]) -> Self {
        Self {
            ok: true,
            protocol_version: LOCAL_WARP_PROTOCOL_VERSION,
            algorithm_version: LOCAL_WARP_ALGORITHM_VERSION,
            width: Some(width),
            height: Some(height),
            bytes_base64: Some(BASE64.encode(bytes)),
            rgba_base64: None,
            error: None,
        }
    }

    fn success_rgba(result: &WarpResult) -> Self {
        Self {
            ok: true,
            protocol_version: LOCAL_WARP_PROTOCOL_VERSION,
            algorithm_version: LOCAL_WARP_ALGORITHM_VERSION,
            width: Some(result.width),
            height: Some(result.height),
            bytes_base64: None,
            rgba_base64: Some(BASE64.encode(&result.pixels)),
            error: None,
        }
    }

    fn failure(error: LocalWarpError) -> Self {
        Self {
            ok: false,
            protocol_version: LOCAL_WARP_PROTOCOL_VERSION,
            algorithm_version: LOCAL_WARP_ALGORITHM_VERSION,
            width: None,
            height: None,
            bytes_base64: None,
            rgba_base64: None,
            error: Some(error),
        }
    }
}

fn parse_boundary_mode(value: Option<&str>) -> Result<BoundaryMode, LocalWarpError> {
    match value.unwrap_or("clamp") {
        "clamp" => Ok(BoundaryMode::Clamp),
        other => Err(LocalWarpError::new(
            LocalWarpCode::UnsupportedOperation,
            format!("Boundary mode {other:?} is not supported; only \"clamp\" is available."),
        )),
    }
}

fn decode_base64_field(field: &'static str, value: &str) -> Result<Vec<u8>, LocalWarpError> {
    BASE64.decode(value).map_err(|error| {
        LocalWarpError::new(
            LocalWarpCode::InvalidDocument,
            format!("{field} is not valid base64: {error}"),
        )
    })
}

/// 解析请求信封并取出源字节 / mask 字节。
fn resolve_payload(
    request: &LocalWarpRequestJson,
) -> Result<(Vec<u8>, Option<Vec<u8>>, BoundaryMode), LocalWarpError> {
    let source = match (&request.source_bytes, &request.source_base64) {
        (Some(bytes), _) => bytes.clone(),
        (None, Some(encoded)) => decode_base64_field("sourceBase64", encoded)?,
        (None, None) => {
            return Err(LocalWarpError::new(
                LocalWarpCode::InvalidDocument,
                "A warp request requires sourceBytes or sourceBase64.",
            ));
        }
    };
    let mask = match (&request.mask_bytes, &request.mask_base64) {
        (Some(bytes), _) => Some(bytes.clone()),
        (None, Some(encoded)) => Some(decode_base64_field("maskBase64", encoded)?),
        (None, None) => None,
    };
    let boundary = parse_boundary_mode(request.boundary_mode.as_deref())?;
    Ok((source, mask, boundary))
}

/// wasm 入口 1：请求 JSON → 变形后 PNG（返回 JSON，`bytesBase64` 字段）。
pub fn warp_png_json(request: &str) -> String {
    let response = serde_json::from_str::<LocalWarpRequestJson>(request)
        .map_err(|error| {
            LocalWarpError::new(
                LocalWarpCode::InvalidDocument,
                format!("Warp request is not valid JSON: {error}"),
            )
        })
        .and_then(|request| {
            let (source, mask, boundary) = resolve_payload(&request)?;
            let coverage = match mask {
                Some(mask_bytes) => {
                    let (source_width, source_height, _) = decode_source(&source)?;
                    let (mask_width, mask_height, coverage) = decode_mask_coverage(&mask_bytes)?;
                    if (mask_width, mask_height) != (source_width, source_height) {
                        return Err(LocalWarpError::new(
                            LocalWarpCode::MaskMismatch,
                            format!(
                                "Mask is {mask_width}x{mask_height} but the source is {source_width}x{source_height}."
                            ),
                        ));
                    }
                    Some(coverage)
                }
                None => None,
            };
            let bytes = warp_png_bytes(WarpRequest {
                source_png: &source,
                grid: &request.grid,
                mask_coverage: coverage.as_deref(),
                boundary,
            })?;
            let (width, height, _) = decode_source(&bytes)?;
            Ok(LocalWarpResponse::success_bytes(width, height, &bytes))
        })
        .unwrap_or_else(LocalWarpResponse::failure);
    serde_json::to_string(&response).unwrap_or_else(|_| {
        r#"{"ok":false,"protocolVersion":1,"algorithmVersion":1,"error":{"code":"SERIALIZATION","message":"warp response serialization failed"}}"#
            .to_string()
    })
}

/// wasm 入口 2：请求 JSON → 变形后 RGBA8（返回 JSON，`rgbaBase64` 字段）。
///
/// 与 `warp_png_json` 共享全部几何代码，因此二者的像素结果逐字节相同；输出 RGBA 只是跳过
/// PNG 编解码，用于 Native/WASM 对拍（"PNG 压缩字节不要求一致"，像素必须一致）。
pub fn warp_rgba_json(request: &str) -> String {
    let response = serde_json::from_str::<LocalWarpRequestJson>(request)
        .map_err(|error| {
            LocalWarpError::new(
                LocalWarpCode::InvalidDocument,
                format!("Warp request is not valid JSON: {error}"),
            )
        })
        .and_then(|request| {
            let (source, mask, boundary) = resolve_payload(&request)?;
            let coverage = match mask {
                Some(mask_bytes) => {
                    let (source_width, source_height, _) = decode_source(&source)?;
                    let (mask_width, mask_height, coverage) = decode_mask_coverage(&mask_bytes)?;
                    if (mask_width, mask_height) != (source_width, source_height) {
                        return Err(LocalWarpError::new(
                            LocalWarpCode::MaskMismatch,
                            format!(
                                "Mask is {mask_width}x{mask_height} but the source is {source_width}x{source_height}."
                            ),
                        ));
                    }
                    Some(coverage)
                }
                None => None,
            };
            warp_rgba_bytes(&source, &request.grid, coverage.as_deref(), boundary)
                .map(|result| LocalWarpResponse::success_rgba(&result))
        })
        .unwrap_or_else(LocalWarpResponse::failure);
    serde_json::to_string(&response).unwrap_or_else(|_| {
        r#"{"ok":false,"protocolVersion":1,"algorithmVersion":1,"error":{"code":"SERIALIZATION","message":"warp response serialization failed"}}"#
            .to_string()
    })
}

/// 能力描述（供 TS facade 探测）：算法版本、协议版本、边界模式、错误码清单。
///
/// 输出与既有 `*_json` 入口风格一致：返回 JSON 字符串，字段 camelCase。
pub fn local_warp_capabilities_json() -> String {
    serde_json::to_string(&json!({
        "ok": true,
        "algorithm": "regular-grid-inverse-bilinear",
        "algorithmVersion": LOCAL_WARP_ALGORITHM_VERSION,
        "protocolVersion": LOCAL_WARP_PROTOCOL_VERSION,
        "maxColumns": LOCAL_WARP_MAX_COLUMNS,
        "maxRows": LOCAL_WARP_MAX_ROWS,
        "maxDimension": LOCAL_WARP_MAX_DIMENSION,
        "boundaryModes": [BoundaryMode::Clamp.as_str()],
        "errorCodes": LOCAL_WARP_CODES.iter().map(|code| code.as_str()).collect::<Vec<_>>(),
    }))
    .unwrap_or_else(|_| r#"{"ok":false}"#.to_string())
}

// ---------------------------------------------------------------------------
// Native 测试
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageBuffer, Rgba};

    /// 编码 RGBA fixture 为 PNG。
    fn png(width: u32, height: u32, pixels: &[[u8; 4]]) -> Vec<u8> {
        let image: ImageBuffer<Rgba<u8>, Vec<u8>> =
            ImageBuffer::from_raw(width, height, pixels.concat()).expect("fixture size");
        let mut bytes = Cursor::new(Vec::new());
        image
            .write_to(&mut bytes, image::ImageFormat::Png)
            .expect("fixture encode");
        bytes.into_inner()
    }

    fn decode(bytes: &[u8]) -> image::RgbaImage {
        image::load_from_memory(bytes)
            .expect("warp output is a PNG")
            .to_rgba8()
    }

    /// 规则网格：顶点按源图边界等分，`current` 由回调给出偏移。
    fn grid(
        columns: u32,
        rows: u32,
        width: u32,
        height: u32,
        offset: impl Fn(u32, u32) -> (f64, f64),
    ) -> WarpGrid {
        let mut points = Vec::new();
        for row in 0..=rows {
            for column in 0..=columns {
                let source_x = f64::from(column) * f64::from(width) / f64::from(columns);
                let source_y = f64::from(row) * f64::from(height) / f64::from(rows);
                let (dx, dy) = offset(column, row);
                points.push(WarpPoint {
                    column,
                    row,
                    source_x,
                    source_y,
                    current_x: source_x + dx,
                    current_y: source_y + dy,
                });
            }
        }
        WarpGrid {
            columns,
            rows,
            points,
        }
    }

    /// 恒等网格（源坐标 == 当前坐标）。
    fn identity_grid(columns: u32, rows: u32, width: u32, height: u32) -> WarpGrid {
        grid(columns, rows, width, height, |_, _| (0.0, 0.0))
    }

    /// 近不透明梯度 fixture（alpha ∈ [250, 255]）。
    ///
    /// 刻意避开低 alpha：采样采用预乘 alpha 加权，低 alpha 下颜色会被归一化到
    /// `sum(c·a·w)/sum(a·w)`，逐像素直接比色就不再直观。半透明/透明的语义
    /// 由 `transparent_neighbours_do_not_darken_semi_transparent_edges` 专门断言。
    fn gradient(width: u32, height: u32) -> Vec<[u8; 4]> {
        let mut pixels = Vec::with_capacity((width * height) as usize);
        for y in 0..height {
            for x in 0..width {
                pixels.push([
                    (x * 7 + y * 3) as u8,
                    (x * 11 + 5) as u8,
                    (y * 13 + 9) as u8,
                    250 + ((x + y) % 6) as u8,
                ]);
            }
        }
        pixels
    }


    fn source_rgba(bytes: &[u8]) -> (u32, u32, Vec<u8>) {
        decode_source(bytes).expect("source decodes")
    }


    // -- 1. 恒等网格 ---------------------------------------------------------

    #[test]
    fn identity_grid_is_pixel_identical_including_transparent_residue() {
        // alpha = 0 但 RGB 非零的像素：证明恒等网格下连残值都不被改写。
        let pixels = vec![
            [10, 20, 30, 0],
            [200, 100, 50, 255],
            [0, 0, 0, 0],
            [7, 8, 9, 128],
            [255, 255, 255, 1],
            [1, 2, 3, 254],
        ];
        let bytes = png(3, 2, &pixels);
        let (width, height, rgba) = source_rgba(&bytes);
        let warped = warp_rgba(&rgba, width, height, &identity_grid(2, 1, 3, 2)).unwrap();
        assert_eq!(warped, rgba, "identity grid must be byte-identical");

        let output = warp_png_bytes(WarpRequest {
            source_png: &bytes,
            grid: &identity_grid(2, 1, 3, 2),
            mask_coverage: None,
            boundary: BoundaryMode::Clamp,
        })
        .unwrap();
        assert_eq!(decode(&output).into_raw(), pixels.concat());
        assert_eq!(decode(&output).dimensions(), (3, 2), "warp never rescales the layer");
    }

    #[test]
    fn identity_grid_is_byte_identical_for_a_finer_grid_and_fractional_vertices() {
        // 3x3 网格 + 源图尺寸不是网格列数的整数倍：反向映射仍然精确。
        let pixels = gradient(7, 5);
        let bytes = png(7, 5, &pixels);
        let (width, height, rgba) = source_rgba(&bytes);
        let warped = warp_rgba(&rgba, width, height, &identity_grid(3, 3, 7, 5)).unwrap();
        assert_eq!(warped, rgba);
    }

    // -- 2. 位移控制点后的采样正确性 ----------------------------------------

    #[test]
    fn translating_the_grid_by_one_pixel_shifts_the_image_by_one_pixel() {
        let pixels = gradient(6, 4);
        let bytes = png(6, 4, &pixels);
        let offset_grid = grid(1, 1, 6, 4, |column, _row| {
            if column == 0 { (1.0, 0.0) } else { (1.0, 0.0) }
        });
        let output = warp_png_bytes(WarpRequest {
            source_png: &bytes,
            grid: &offset_grid,
            mask_coverage: None,
            boundary: BoundaryMode::Clamp,
        })
        .unwrap();
        let warped = decode(&output);
        // 整格右移 1px：目标像素 x 的反向解 s = (x - 0.5) / 6，源连续坐标 cont_x = s * 6 = x - 0.5。
        // 采样器把 cont 换算为索引坐标 index = cont - 0.5 = x - 1，所以：
        //   x = 0 → cont = -0.5 → clamp 到 0.5 → 源第 0 像素（左侧越界复制边缘）
        //   x ≥ 1 → index = x - 1（整数）→ 精确命中源第 x-1 像素
        let (width, height, source) = source_rgba(&bytes);
        for y in 0..4usize {
            for x in 0..6usize {
                let cont = x as f64 - 0.5;
                let expected = sample(&source, width, height, cont, y as f64 + 0.5);
                assert_eq!(
                    warped.get_pixel(x as u32, y as u32).0,
                    expected,
                    "pixel ({x}, {y}) must sample at source cont_x = {cont}"
                );
                if x >= 1 {
                    assert_eq!(
                        warped.get_pixel(x as u32, y as u32).0,
                        pixels[y * 6 + x - 1],
                        "pixel ({x}, {y}) must be the source pixel one column to the left"
                    );
                }
            }
        }
    }

    #[test]
    fn interior_control_point_displacement_interpolates_bilinearly() {
        // 2x1 网格、宽度 4：右列边界不动，左列整体右移 1px。
        // 目标 x 处反向解 s = (4 - x) / 3，源坐标 cont_x = s * 4（像素中心口径）。
        let pixels = gradient(4, 1);
        let bytes = png(4, 1, &pixels);
        let displaced = grid(2, 1, 4, 1, |column, _row| {
            if column == 0 { (1.0, 0.0) } else { (0.0, 0.0) }
        });
        let (width, height, rgba) = source_rgba(&bytes);
        let warped = warp_rgba(&rgba, width, height, &displaced).unwrap();
        // 单元格 0 的当前范围是 [1, 2]（源 [0, 2]），单元格 1 是 [2, 4]（源 [2, 4]）。
        // 目标像素 x 的 (s, t) 由反向映射给出，源连续坐标 = 2 * s（单元格 0）或 2 + 2 * s（单元格 1）。
        // 这里逐个断言它与"按公式直接采样"的结果一致，并额外钉住两个端点。
        let (width, height, source) = source_rgba(&bytes);
        let cells = build_cells(&displaced, width, height).unwrap();
        for x in 0..4u32 {
            let located = locate(&cells, [f64::from(x) + 0.5, 0.5]).unwrap();
            let expected = match located {
                Some((index, s, t)) => {
                    let point = bilinear(cells[index].source, s, t);
                    sample(&source, width, height, point[0], point[1])
                }
                None => {
                    let (index, s, t) = nearest_cell(&cells, [f64::from(x) + 0.5, 0.5]);
                    let point = bilinear(
                        cells[index].source,
                        s.clamp(0.0, 1.0),
                        t.clamp(0.0, 1.0),
                    );
                    sample(&source, width, height, point[0], point[1])
                }
            };
            let base = (x as usize) * 4;
            assert_eq!(
                [warped[base], warped[base + 1], warped[base + 2], warped[base + 3]],
                expected,
                "pixel {x} must use its cell's inverse mapping"
            );
        }
        // 端点钉死：最右像素采样 s = 0.75*2+2 = 3.5 → 源最右像素。
        assert_eq!(warped[12..16], rgba[12..16]);
        // 最左像素在网格外（单元格左边界右移到 1）→ clamp 到源第 0 像素。
        assert_eq!(warped[0..4], rgba[0..4]);
    }

    // -- 3. mask 外不变 ------------------------------------------------------

    #[test]
    fn pixels_outside_the_mask_are_byte_identical_to_the_source() {
        let pixels = gradient(5, 4);
        let bytes = png(5, 4, &pixels);
        // 覆盖度：只有中间一行 x ∈ [1, 3] 被选中。
        let mut coverage = vec![0u8; 5 * 4];
        for x in 1..=3usize {
            coverage[2 * 5 + x] = 255;
        }
        let displaced = grid(1, 1, 5, 4, |column, _row| {
            if column == 0 { (0.0, 1.0) } else { (0.0, 1.0) }
        });
        let output = warp_png_bytes(WarpRequest {
            source_png: &bytes,
            grid: &displaced,
            mask_coverage: Some(&coverage),
            boundary: BoundaryMode::Clamp,
        })
        .unwrap();
        let warped = decode(&output);
        assert_eq!(warped.dimensions(), (5, 4));
        let mut changed = 0usize;
        for y in 0..4u32 {
            for x in 0..5u32 {
                let index = (y * 5 + x) as usize;
                let actual = warped.get_pixel(x, y).0;
                if coverage[index] == 0 {
                    assert_eq!(
                        actual,
                        pixels[index],
                        "pixel ({x}, {y}) is outside the mask and must be unchanged"
                    );
                } else if actual != pixels[index] {
                    changed += 1;
                }
            }
        }
        assert!(changed > 0, "the selected row must actually be warped");
    }

    #[test]
    fn partial_coverage_blends_between_source_and_warped_pixel() {
        let original = [0u8, 100, 200, 255];
        let warped = [100u8, 100, 100, 255];
        let coverage = [0u8, 128, 255];
        let blended = blend_with_coverage(&original.repeat(3), &warped.repeat(3), &coverage).unwrap();
        assert_eq!(&blended[0..4], &original, "coverage 0 keeps the source byte-for-byte");
        // 128 / 255 = 0.502：0 + 100 * 0.502 = 50.2 → 50；100 + 0 = 100；200 - 100*0.502 → 150。
        assert_eq!(&blended[4..8], &[50, 100, 150, 255]);
        assert_eq!(&blended[8..12], &warped, "coverage 255 takes the warped pixel");
    }

    // -- 4. 越界 / 边界策略 --------------------------------------------------

    #[test]
    fn clamp_boundary_replicates_edge_pixels_when_the_grid_is_pushed_inward() {
        // 4x1 网格把整张图缩向中间：目标两端采样落到源图外侧。
        let pixels = [[0u8, 10, 20, 255], [50, 60, 70, 255], [90, 100, 110, 255], [140, 150, 160, 255]];
        let bytes = png(4, 1, &pixels);
        let shrunk = WarpGrid {
            columns: 1,
            rows: 1,
            points: vec![
                WarpPoint { column: 0, row: 0, source_x: 0.0, source_y: 0.0, current_x: 1.0, current_y: 0.0 },
                WarpPoint { column: 1, row: 0, source_x: 4.0, source_y: 0.0, current_x: 3.0, current_y: 0.0 },
                WarpPoint { column: 0, row: 1, source_x: 0.0, source_y: 1.0, current_x: 1.0, current_y: 1.0 },
                WarpPoint { column: 1, row: 1, source_x: 4.0, source_y: 1.0, current_x: 3.0, current_y: 1.0 },
            ],
        };
        let warped = decode(
            &warp_png_bytes(WarpRequest {
                source_png: &bytes,
                grid: &shrunk,
                mask_coverage: None,
                boundary: BoundaryMode::Clamp,
            })
            .unwrap(),
        );
        // 网格当前范围 [1, 3]、源范围 [0, 4]，反向解 s = (p - 1) / 2、源连续坐标 cont = 4s。
        // 采样索引 = cont - 0.5（像素中心口径），下表是逐像素的精确期望：
        //   x = 0 → p = 0.5 在网格外 → clamp 到 s = 0 → cont = 0 → 索引 clamp 到 0 → 源第 0 像素
        //   x = 1 → s = 0.25 → cont = 1.0 → 索引 0.5 → 源第 0/1 像素的中点
        //   x = 2 → s = 0.75 → cont = 3.0 → 索引 2.5 → 源第 2/3 像素的中点
        //   x = 3 → p = 3.5 在网格外 → clamp 到 s = 1 → cont = 4.0 → 索引 3 → 源第 3 像素
        assert_eq!(warped.get_pixel(0, 0).0, pixels[0], "left overflow clamps to the grid edge");
        let midpoint = |a: [u8; 4], b: [u8; 4]| {
            [
                ((u16::from(a[0]) + u16::from(b[0])) / 2) as u8,
                ((u16::from(a[1]) + u16::from(b[1])) / 2) as u8,
                ((u16::from(a[2]) + u16::from(b[2])) / 2) as u8,
            ]
        };
        let ones = warped.get_pixel(1, 0).0;
        let expected_ones = midpoint(pixels[0], pixels[1]);
        assert!([0, 1, 2].iter().all(|&c| ones[c].abs_diff(expected_ones[c]) <= 1),
            "x=1 must sample between source columns 0 and 1: {ones:?} vs {expected_ones:?}");
        let twos = warped.get_pixel(2, 0).0;
        let expected_twos = midpoint(pixels[2], pixels[3]);
        assert!([0, 1, 2].iter().all(|&c| twos[c].abs_diff(expected_twos[c]) <= 1),
            "x=2 must sample between source columns 2 and 3: {twos:?} vs {expected_twos:?}");
        assert_eq!(warped.get_pixel(3, 0).0, pixels[3], "right overflow clamps to the grid edge");
    }

    #[test]
    fn clamp_coordinates_never_leaves_the_image() {
        // 连续坐标的合法域是像素中心的集合 [0.5, size - 0.5]。
        assert_eq!(clamp_coordinates(-10.0, -10.0, 4, 3), (0.5, 0.5));
        assert_eq!(clamp_coordinates(99.0, 99.0, 4, 3), (3.5, 2.5));
        assert_eq!(clamp_coordinates(1.25, 1.75, 4, 3), (1.25, 1.75));
        // 单像素图退化：上下界都是 0.5。
        assert_eq!(clamp_coordinates(-1.0, 9.0, 1, 1), (0.5, 0.5));
    }

    #[test]
    fn anisotropic_downscaling_still_samples_the_nearest_source_pixels() {
        // 4x4 → 网格收到 [1, 3]²：目标像素全部落在网格外 → 全部 clamp 到源图四角对应像素。
        let pixels = gradient(4, 4);
        let bytes = png(4, 4, &pixels);
        let shrunk = WarpGrid {
            columns: 1,
            rows: 1,
            points: vec![
                WarpPoint { column: 0, row: 0, source_x: 0.0, source_y: 0.0, current_x: 1.0, current_y: 1.0 },
                WarpPoint { column: 1, row: 0, source_x: 4.0, source_y: 0.0, current_x: 3.0, current_y: 1.0 },
                WarpPoint { column: 0, row: 1, source_x: 0.0, source_y: 4.0, current_x: 1.0, current_y: 3.0 },
                WarpPoint { column: 1, row: 1, source_x: 4.0, source_y: 4.0, current_x: 3.0, current_y: 3.0 },
            ],
        };
        let warped = decode(
            &warp_png_bytes(WarpRequest {
                source_png: &bytes,
                grid: &shrunk,
                mask_coverage: None,
                boundary: BoundaryMode::Clamp,
            })
            .unwrap(),
        );
        assert_eq!(warped.dimensions(), (4, 4));
        // 网格收进 [1,3]²（映射到源 [0,4]²），两个方向都用同一套映射：
        //   index 0 → 在网格外 → clamp 到 s = 0 → 源第 0 像素
        //   index 1 → s = 0.25 → cont = 1.0 → 索引 0.5 → 源第 0/1 像素的中点
        //   index 2 → s = 0.75 → cont = 3.0 → 索引 2.5 → 源第 2/3 像素的中点
        //   index 3 → 在网格外 → clamp 到 s = 1 → 源第 3 像素
        assert_eq!(warped.get_pixel(0, 0).0, pixels[0], "top-left corner clamps to source 0/0");
        assert_eq!(warped.get_pixel(3, 3).0, pixels[15], "bottom-right corner clamps to source 3/3");
        let inside = |x: usize, y: usize| warped.get_pixel(x as u32, y as u32).0;
        let near = |a: [u8; 4], b: [u8; 3]| -> bool {
            [0usize, 1, 2].iter().all(|&c| a[c].abs_diff(b[c]) <= 1)
        };
        // index 1 在两个方向上都落在源第 0/1 像素的中点。
        let expected: [u8; 3] = [
            ((u16::from(pixels[0][0]) + u16::from(pixels[5][0]) + 1) / 2) as u8,
            ((u16::from(pixels[0][1]) + u16::from(pixels[5][1]) + 1) / 2) as u8,
            ((u16::from(pixels[0][2]) + u16::from(pixels[5][2]) + 1) / 2) as u8,
        ];
        assert!(near(inside(1, 1), expected), "index 1 must sit between source 0 and 1 on both axes: {:?} vs {expected:?}", inside(1, 1));
        assert_eq!(warped.dimensions(), (4, 4), "warp never changes the canvas size");
    }

    // -- 5. 透明 / 半透明 ----------------------------------------------------

    #[test]
    fn transparent_neighbours_do_not_darken_semi_transparent_edges() {
        // 源：左透明(alpha=0, RGB=0)、右不透明(alpha=255)。
        let pixels = [[0u8, 0, 0, 0], [0, 0, 0, 0], [200, 40, 20, 255], [200, 40, 20, 255], [0, 0, 0, 0], [0, 0, 0, 0]];
        // 直接验证采样函数：半透明位置的边缘像素采样点落在 alpha 过渡带上。
        let source: Vec<u8> = pixels.concat();
        let edge = sample(&source, 6, 1, 2.0, 0.5);
        // cont = 2.0 落在像素 1（中心 1.5）与像素 2（中心 2.5）之间：50/50。
        // alpha = 0.5 * 0 + 0.5 * 255 = 127.5 → 128。
        assert_eq!(edge[3], 128, "alpha blends to 127.5 → 128");
        // 颜色用预乘 alpha 加权：只有不透明邻居贡献，因此颜色保持 200 而不会被透明邻居拉黑。
        assert_eq!(edge[0], 200, "premultiplied colour ignores the transparent neighbour");
        assert_eq!(edge[1], 40);
        // cont = 1.5 恰好是透明像素 1 的中心 → 直接拷贝该像素（含 RGB 残值 0）。
        assert_eq!(sample(&source, 6, 1, 1.5, 0.5), [0, 0, 0, 0]);
        // 全部透明区域 → 输出全透明而不是黑边。
        assert_eq!(sample(&source, 6, 1, 0.5, 0.5), [0, 0, 0, 0]);
    }

    #[test]
    fn fully_transparent_source_stays_fully_transparent_under_warp() {
        let pixels = vec![[0u8, 0, 0, 0]; 4 * 4];
        let bytes = png(4, 4, &pixels);
        let shrunk = grid(1, 1, 4, 4, |column, _row| {
            if column == 0 { (0.0, 0.0) } else { (-1.0, -1.0) }
        });
        let warped = decode(
            &warp_png_bytes(WarpRequest {
                source_png: &bytes,
                grid: &shrunk,
                mask_coverage: None,
                boundary: BoundaryMode::Clamp,
            })
            .unwrap(),
        );
        assert!(warped.pixels().all(|pixel| pixel.0 == [0, 0, 0, 0]));
    }

    // -- 6. 尺寸 / 空选择 / 网格错误码 ---------------------------------------

    #[test]
    fn empty_selection_is_reported_as_a_structured_error() {
        let bytes = png(2, 2, &[[1, 2, 3, 255]; 4]);
        let coverage = vec![0u8; 4];
        let error = warp_png_bytes(WarpRequest {
            source_png: &bytes,
            grid: &identity_grid(1, 1, 2, 2),
            mask_coverage: Some(&coverage),
            boundary: BoundaryMode::Clamp,
        })
        .unwrap_err();
        assert_eq!(error.code(), Some(LocalWarpCode::EmptySelection));
        assert_eq!(error.code, "EMPTY_SELECTION");
    }

    #[test]
    fn wrong_mask_length_is_reported_as_mask_mismatch() {
        let bytes = png(2, 2, &[[1, 2, 3, 255]; 4]);
        let coverage = vec![255u8; 3];
        let error = warp_png_bytes(WarpRequest {
            source_png: &bytes,
            grid: &identity_grid(1, 1, 2, 2),
            mask_coverage: Some(&coverage),
            boundary: BoundaryMode::Clamp,
        })
        .unwrap_err();
        assert_eq!(error.code(), Some(LocalWarpCode::MaskMismatch));
    }

    #[test]
    fn invalid_source_bytes_and_buffer_sizes_are_rejected() {
        let empty = warp_png_bytes(WarpRequest {
            source_png: b"",
            grid: &identity_grid(1, 1, 2, 2),
            mask_coverage: None,
            boundary: BoundaryMode::Clamp,
        })
        .unwrap_err();
        assert_eq!(empty.code(), Some(LocalWarpCode::InvalidDocument));

        let garbage = warp_png_bytes(WarpRequest {
            source_png: b"not-a-png",
            grid: &identity_grid(1, 1, 2, 2),
            mask_coverage: None,
            boundary: BoundaryMode::Clamp,
        })
        .unwrap_err();
        assert_eq!(garbage.code(), Some(LocalWarpCode::InvalidDocument));

        let wrong_buffer = warp_rgba(&[0u8; 7], 2, 2, &identity_grid(1, 1, 2, 2)).unwrap_err();
        assert_eq!(wrong_buffer.code(), Some(LocalWarpCode::InvalidDocument));
    }

    #[test]
    fn grid_topology_errors_are_reported() {
        let bytes = png(4, 4, &gradient(4, 4));
        // 控制点数量与拓扑不符。
        let mut mismatch = identity_grid(1, 1, 4, 4);
        mismatch.points.pop();
        assert_eq!(
            build_cells(&mismatch, 4, 4).unwrap_err().code(),
            Some(LocalWarpCode::InvalidGrid)
        );
        // 零列 / 零行。
        assert_eq!(
            build_cells(
                &WarpGrid { columns: 0, rows: 1, points: Vec::new() },
                4,
                4
            )
            .unwrap_err()
            .code(),
            Some(LocalWarpCode::InvalidGrid)
        );
        // 超限网格。
        assert_eq!(
            build_cells(
                &WarpGrid {
                    columns: LOCAL_WARP_MAX_COLUMNS + 1,
                    rows: 1,
                    points: Vec::new(),
                },
                4,
                4
            )
            .unwrap_err()
            .code(),
            Some(LocalWarpCode::InvalidGrid)
        );
        // NaN 坐标。
        let mut nan_grid = identity_grid(1, 1, 4, 4);
        nan_grid.points[0].current_x = f64::NAN;
        assert_eq!(
            build_cells(&nan_grid, 4, 4).unwrap_err().code(),
            Some(LocalWarpCode::InvalidGrid)
        );
        // 行 / 列号越界。
        let mut out_of_topology = identity_grid(1, 1, 4, 4);
        out_of_topology.points[3].row = 5;
        assert_eq!(
            build_cells(&out_of_topology, 4, 4).unwrap_err().code(),
            Some(LocalWarpCode::InvalidGrid)
        );
        // 重复控制点。
        let mut duplicated = identity_grid(1, 1, 4, 4);
        duplicated.points[3].column = 0;
        duplicated.points[3].row = 0;
        assert_eq!(
            build_cells(&duplicated, 4, 4).unwrap_err().code(),
            Some(LocalWarpCode::InvalidGrid)
        );
    }

    #[test]
    fn source_coordinates_outside_the_image_are_out_of_bounds() {
        let bytes = png(4, 4, &gradient(4, 4));
        let mut outside = identity_grid(1, 1, 4, 4);
        outside.points[1].source_x = 9.0;
        let error = warp_png_bytes(WarpRequest {
            source_png: &bytes,
            grid: &outside,
            mask_coverage: None,
            boundary: BoundaryMode::Clamp,
        })
        .unwrap_err();
        assert_eq!(error.code(), Some(LocalWarpCode::GridOutOfBounds));

        let mut infinite = identity_grid(1, 1, 4, 4);
        infinite.points[2].source_y = f64::INFINITY;
        assert_eq!(
            build_cells(&infinite, 4, 4).unwrap_err().code(),
            Some(LocalWarpCode::GridOutOfBounds)
        );
    }

    #[test]
    fn collapsed_source_cell_is_degenerate() {
        // 上边两个顶点与下边两个顶点各自重合 → 四边形塌成线段，源侧面积为 0。
        let mut collapsed = identity_grid(1, 1, 4, 4);
        collapsed.points[0].source_x = 0.0;
        collapsed.points[0].source_y = 0.0;
        collapsed.points[1].source_x = 0.0;
        collapsed.points[1].source_y = 0.0;
        collapsed.points[2].source_x = 4.0;
        collapsed.points[2].source_y = 4.0;
        collapsed.points[3].source_x = 4.0;
        collapsed.points[3].source_y = 4.0;
        assert_eq!(
            build_cells(&collapsed, 4, 4).unwrap_err().code(),
            Some(LocalWarpCode::DegenerateGrid)
        );
    }

    #[test]
    fn error_codes_have_a_stable_screaming_snake_case_string() {
        for code in LOCAL_WARP_CODES {
            let text = code.as_str();
            assert!(
                text.chars().all(|character| character.is_ascii_uppercase() || character == '_'),
                "{text} must be SCREAMING_SNAKE_CASE"
            );
            assert_eq!(LocalWarpError::new(code, "x").code(), Some(code));
        }
        let capabilities: serde_json::Value =
            serde_json::from_str(&local_warp_capabilities_json()).unwrap();
        assert_eq!(capabilities["errorCodes"].as_array().unwrap().len(), LOCAL_WARP_CODES.len());
    }

    // -- 7. 算法版本 ---------------------------------------------------------

    #[test]
    fn algorithm_version_is_exported_and_reported() {
        assert_eq!(LOCAL_WARP_ALGORITHM_VERSION, 1);
        assert_eq!(LOCAL_WARP_PROTOCOL_VERSION, 1);
        let capabilities: serde_json::Value =
            serde_json::from_str(&local_warp_capabilities_json()).unwrap();
        assert_eq!(capabilities["algorithmVersion"], 1);
        assert_eq!(capabilities["protocolVersion"], 1);
        assert_eq!(capabilities["algorithm"], "regular-grid-inverse-bilinear");
        assert_eq!(capabilities["boundaryModes"][0], "clamp");

        let bytes = png(2, 2, &gradient(2, 2));
        let result = warp_rgba_bytes(&bytes, &identity_grid(1, 1, 2, 2), None, BoundaryMode::Clamp)
            .unwrap();
        assert_eq!(result.algorithm_version, LOCAL_WARP_ALGORITHM_VERSION);
    }

    // -- 7b. 输出 PNG 记录算法版本 -----------------------------------------

    #[test]
    fn output_png_records_the_algorithm_version_and_keeps_the_pixels() {
        let pixels = gradient(3, 2);
        let bytes = png(3, 2, &pixels);
        let output = warp_png_bytes(WarpRequest {
            source_png: &bytes,
            grid: &identity_grid(1, 1, 3, 2),
            mask_coverage: None,
            boundary: BoundaryMode::Clamp,
        })
        .unwrap();
        // §5：正式导出必须记录算法版本。版本写进 tEXt，像素不受影响。
        let meta: serde_json::Value =
            serde_json::from_str(&crate::image_meta::image_metadata_json(&output)).unwrap();
        let text = meta["png"]["text"].to_string() + &meta.to_string();
        assert!(text.contains("AlgorithmVersion"), "tEXt must record AlgorithmVersion: {text}");
        assert!(
            text.contains(&LOCAL_WARP_ALGORITHM_VERSION.to_string()),
            "tEXt must carry the current algorithm version"
        );
        assert!(text.contains(ALGORITHM_NAME), "tEXt must record the algorithm name");
        assert_eq!(decode(&output).into_raw(), pixels.concat(), "annotation must not touch pixels");
    }

    // -- 8. JSON ABI ---------------------------------------------------------

    #[test]
    fn json_abi_accepts_base64_payloads_and_returns_algorithm_version() {
        let bytes = png(4, 3, &gradient(4, 3));
        let request = serde_json::json!({
            "sourceBase64": BASE64.encode(&bytes),
            "grid": identity_grid(2, 1, 4, 3),
        });
        let response: serde_json::Value =
            serde_json::from_str(&warp_png_json(&request.to_string())).unwrap();
        assert_eq!(response["ok"], true);
        assert_eq!(response["algorithmVersion"], 1);
        assert_eq!(response["protocolVersion"], 1);
        assert_eq!(response["width"], 4);
        assert_eq!(response["height"], 3);
        let output = BASE64.decode(response["bytesBase64"].as_str().unwrap()).unwrap();
        assert_eq!(decode(&output).into_raw(), gradient(4, 3).concat());

        // RGBA 入口与 PNG 入口像素一致（PNG 入口只多一层编解码）。
        let rgba_response: serde_json::Value =
            serde_json::from_str(&warp_rgba_json(&request.to_string())).unwrap();
        assert_eq!(rgba_response["ok"], true);
        assert_eq!(
            BASE64.decode(rgba_response["rgbaBase64"].as_str().unwrap()).unwrap(),
            BASE64.decode(response["bytesBase64"].as_str().and_then(|_| {
                Some(BASE64.encode(decode(&output).into_raw()))
            })
            .unwrap())
            .unwrap()
        );
    }

    #[test]
    fn json_abi_uses_the_canonical_mask_channel_detection() {
        let bytes = png(2, 1, &[[0u8, 0, 0, 255], [0, 0, 0, 255]]);
        // 规范遮罩：完全不透明灰度，亮度为覆盖度 —— 左黑（选中）右白（未选中）。
        let mask = png(2, 1, &[[0u8, 0, 0, 255], [255, 255, 255, 255]]);
        let request = serde_json::json!({
            "sourceBase64": BASE64.encode(&bytes),
            "maskBase64": BASE64.encode(&mask),
            "grid": identity_grid(1, 1, 2, 1),
        });
        let response: serde_json::Value =
            serde_json::from_str(&warp_rgba_json(&request.to_string())).unwrap();
        assert_eq!(response["ok"], true);

        // mask 尺寸不一致 → MASK_MISMATCH。
        let small_mask = png(1, 1, &[[255u8, 255, 255, 255]]);
        let bad = serde_json::json!({
            "sourceBase64": BASE64.encode(&bytes),
            "maskBase64": BASE64.encode(&small_mask),
            "grid": identity_grid(1, 1, 2, 1),
        });
        let response: serde_json::Value =
            serde_json::from_str(&warp_rgba_json(&bad.to_string())).unwrap();
        assert_eq!(response["ok"], false);
        assert_eq!(response["error"]["code"], "MASK_MISMATCH");
    }

    #[test]
    fn json_abi_rejects_unknown_boundary_modes_and_bad_json() {
        let bytes = png(2, 1, &[[0u8, 0, 0, 255]; 2]);
        let request = serde_json::json!({
            "sourceBase64": BASE64.encode(&bytes),
            "boundaryMode": "transparent",
            "grid": identity_grid(1, 1, 2, 1),
        });
        let response: serde_json::Value =
            serde_json::from_str(&warp_png_json(&request.to_string())).unwrap();
        assert_eq!(response["ok"], false);
        assert_eq!(response["error"]["code"], "UNSUPPORTED_OPERATION");

        let response: serde_json::Value = serde_json::from_str(&warp_png_json("{")).unwrap();
        assert_eq!(response["ok"], false);
        assert_eq!(response["error"]["code"], "INVALID_DOCUMENT");

        let missing_source = serde_json::json!({ "grid": identity_grid(1, 1, 2, 1) });
        let response: serde_json::Value =
            serde_json::from_str(&warp_png_json(&missing_source.to_string())).unwrap();
        assert_eq!(response["error"]["code"], "INVALID_DOCUMENT");
    }

    // -- 9. 旋转 / 负缩放 fixture（几何只由传入的空间决定） ------------------

    #[test]
    fn layer_transform_is_out_of_scope_because_geometry_is_defined_in_source_space() {
        // 旋转 / 负缩放由调用方在 TS 侧换算成 source-space 坐标；本模块对同样的
        // source-space 网格必须给出同样的结果——与图层自身变换无关。
        let pixels = gradient(5, 3);
        let bytes = png(5, 3, &pixels);
        // 水平翻转的 source-space 网格（等价于图层 scaleX = -1 时调用方的换算结果）。
        let flipped = WarpGrid {
            columns: 1,
            rows: 1,
            points: vec![
                WarpPoint { column: 0, row: 0, source_x: 0.0, source_y: 0.0, current_x: 5.0, current_y: 0.0 },
                WarpPoint { column: 1, row: 0, source_x: 5.0, source_y: 0.0, current_x: 0.0, current_y: 0.0 },
                WarpPoint { column: 0, row: 1, source_x: 0.0, source_y: 3.0, current_x: 5.0, current_y: 3.0 },
                WarpPoint { column: 1, row: 1, source_x: 5.0, source_y: 3.0, current_x: 0.0, current_y: 3.0 },
            ],
        };
        let warped = decode(
            &warp_png_bytes(WarpRequest {
                source_png: &bytes,
                grid: &flipped,
                mask_coverage: None,
                boundary: BoundaryMode::Clamp,
            })
            .unwrap(),
        );
        // 水平镜像：目标连续坐标 cont_x = 5 - (x + 0.5) = 4.5 - x。
        // 由于像素 4-x 的中心恰好是 4 - x + 0.5 = 4.5 - x，采样点精确落在该像素中心，
        // 因此结果就是严格的镜像（逐字节）。
        for y in 0..3u32 {
            for x in 0..5u32 {
                assert_eq!(
                    warped.get_pixel(x, y).0,
                    pixels[(y * 5 + (4 - x)) as usize],
                    "mirrored source-space grid must mirror the pixels"
                );
            }
        }
    }
}

#[cfg(test)]
mod facade_entry_tests {
    //! `Facade::process_local_warp`（`lib.rs` 的 Native 注册）必须与 JSON 入口逐像素一致。
    //!
    //! 测试放在本模块而不是 `lib.rs`，以保持 `lib.rs` 只有最小注册。

    use super::tests_support::*;
    use super::LOCAL_WARP_ALGORITHM_VERSION;
    use crate::Facade;

    #[test]
    fn native_facade_entry_matches_the_json_entry() {
        let pixels = gradient(5, 3);
        let bytes = png(5, 3, &pixels);
        let grid = identity_grid(2, 1, 5, 3);

        let mut facade = Facade::new();
        facade.init().unwrap();
        let output = facade
            .process_local_warp(&bytes, None, &grid, "clamp")
            .expect("native warp entry succeeds");
        assert_eq!(decode(&output).into_raw(), pixels.concat(), "identity grid is byte-identical");

        // 与 JSON 入口逐字节一致（同一份实现）。
        let request = serde_json::json!({
            "sourceBase64": base64_encode(&bytes),
            "grid": grid,
        });
        let json: serde_json::Value =
            serde_json::from_str(&super::warp_png_json(&request.to_string())).unwrap();
        assert_eq!(json["ok"], true);
        assert_eq!(json["algorithmVersion"], LOCAL_WARP_ALGORITHM_VERSION);
        let json_bytes = base64_decode(json["bytesBase64"].as_str().unwrap());
        assert_eq!(decode(&json_bytes).into_raw(), decode(&output).into_raw());
    }

    #[test]
    fn native_facade_entry_reports_structured_errors() {
        let bytes = png(2, 2, &[[1, 2, 3, 255]; 4]);
        let mut facade = Facade::new();
        facade.init().unwrap();

        // 未知边界模式 → 既有 UNSUPPORTED_OPERATION。
        let error = facade
            .process_local_warp(&bytes, None, &identity_grid(1, 1, 2, 2), "transparent")
            .unwrap_err();
        assert_eq!(error.code, crate::FacadeErrorCode::UnsupportedOperation);

        // 源坐标越界 → WARP 专用码映射到 INVALID_DOCUMENT（message 保留精确原因）。
        let mut outside = identity_grid(1, 1, 2, 2);
        outside.points[1].source_x = 99.0;
        let error = facade
            .process_local_warp(&bytes, None, &outside, "clamp")
            .unwrap_err();
        assert_eq!(error.code, crate::FacadeErrorCode::InvalidDocument);
        assert!(error.message.contains("outside"), "message keeps the precise reason: {}", error.message);

        // 空选择 → 结构化错误。
        let empty_mask = png(2, 2, &[[0, 0, 0, 255]; 4]);
        let error = facade
            .process_local_warp(&bytes, Some(&empty_mask), &identity_grid(1, 1, 2, 2), "clamp")
            .unwrap_err();
        assert_eq!(error.code, crate::FacadeErrorCode::InvalidDocument);
        assert!(error.message.contains("empty"), "message keeps EMPTY_SELECTION reason: {}", error.message);

        // 空源字节 → INVALID_DOCUMENT。
        let error = facade
            .process_local_warp(&[], None, &identity_grid(1, 1, 2, 2), "clamp")
            .unwrap_err();
        assert_eq!(error.code, crate::FacadeErrorCode::InvalidDocument);

        // dispose 后 → DISPOSED（既有语义不变）。
        facade.dispose();
        let error = facade
            .process_local_warp(&bytes, None, &identity_grid(1, 1, 2, 2), "clamp")
            .unwrap_err();
        assert_eq!(error.code, crate::FacadeErrorCode::Disposed);
    }
}

#[cfg(test)]
mod tests_support {
    //! 供 `facade_entry_tests` 复用的 fixture 辅助（`tests` 模块内的辅助是私有的）。

    use super::*;
    use base64::engine::general_purpose::STANDARD as B64;
    use base64::Engine as _;
    use image::{ImageBuffer, Rgba};

    pub(super) fn png(width: u32, height: u32, pixels: &[[u8; 4]]) -> Vec<u8> {
        let image: ImageBuffer<Rgba<u8>, Vec<u8>> =
            ImageBuffer::from_raw(width, height, pixels.concat()).expect("fixture size");
        let mut bytes = Cursor::new(Vec::new());
        image
            .write_to(&mut bytes, image::ImageFormat::Png)
            .expect("fixture encode");
        bytes.into_inner()
    }

    pub(super) fn decode(bytes: &[u8]) -> image::RgbaImage {
        image::load_from_memory(bytes).expect("PNG").to_rgba8()
    }

    pub(super) fn gradient(width: u32, height: u32) -> Vec<[u8; 4]> {
        let mut pixels = Vec::with_capacity((width * height) as usize);
        for y in 0..height {
            for x in 0..width {
                pixels.push([
                    (x * 7 + y * 3) as u8,
                    (x * 11 + 5) as u8,
                    (y * 13 + 9) as u8,
                    250 + ((x + y) % 6) as u8,
                ]);
            }
        }
        pixels
    }

    pub(super) fn identity_grid(columns: u32, rows: u32, width: u32, height: u32) -> WarpGrid {
        let mut points = Vec::new();
        for row in 0..=rows {
            for column in 0..=columns {
                let x = f64::from(column) * f64::from(width) / f64::from(columns);
                let y = f64::from(row) * f64::from(height) / f64::from(rows);
                points.push(WarpPoint {
                    column,
                    row,
                    source_x: x,
                    source_y: y,
                    current_x: x,
                    current_y: y,
                });
            }
        }
        WarpGrid {
            columns,
            rows,
            points,
        }
    }

    pub(super) fn base64_encode(bytes: &[u8]) -> String {
        B64.encode(bytes)
    }

    pub(super) fn base64_decode(text: &str) -> Vec<u8> {
        B64.decode(text).expect("base64")
    }
}
