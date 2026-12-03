<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/reference/mcp/ · 版本 v0.4.0-alpha · 源文件 docs/mcp.md -->

# MCP 服务端

```canvasforge/editor``` 可以作为一个标准 MCP 服务运行，让任意 MCP 客户端在**无浏览器**环境里
打开、修改、保存工程文件。

## 快速开始

`bash
# 先构建
pnpm install && pnpm build

# 以 stdio 启动（proposal 模式，默认）
node bin/editor-mcp.mjs --workspace ./my-project

# 允许写文件
node bin/editor-mcp.mjs --workspace ./my-project --mode direct
`

## 客户端配置

Claude Desktop / 任意 MCP host：

`json
{
  "mcpServers": {
    "editor": {
      "command": "node",
      "args": ["/absolute/path/to/editor/bin/editor-mcp.mjs", "--workspace", "/absolute/path/to/project"]
    }
  }
}
`

## 工具

| 工具 | 作用 | 备注 |
| --- | --- | --- |
| `editor_open_document` | 新建空白画布，或从 manifest / 工作区文件打开 | 带 `path` 需要 `--workspace` |
| `editor_get_context` | 返回 revision、画布尺寸、图层数与可用操作 | 只读 |
| `editor_list_layers` | 图层摘要（id/名称/类型/可见性/位置/尺寸） | 不含像素 |
| `editor_add_layer` | 新建矩形、椭圆或文本图层 | 有界枚举 |
| `editor_update_layer` | 修改可见性、透明度、位置 | 只改传入字段 |
| `editor_save` | 返回 manifest；带 `path` 时写入工作区 | 写文件需 `--mode direct` |
| `editor_propose_cutout` | 请求抠图提案 | 需注入 provider，否则 `PROVIDER_UNAVAILABLE` |
| `editor_propose_mask_refine` | 请求蒙版边缘细化提案 | 同上 |
| `editor_get_job` | 查询提案 / 任务 | 未知 id 返回 `JOB_NOT_FOUND` |
| `editor_reject_patch` | 丢弃提案 | 不改文档 |
| `editor_import_image` | 导入 PNG（工作区文件或 data URL）为图片图层 | 目前只支持 PNG |
| `editor_export_asset` | 导出内联资产的原始字节（base64） | 仅 data URL 资产 |
| `editor_export_png` | 把图片图层合成为 PNG | 仅图片图层；形状/文本层会报 `UNSUPPORTED_LAYER` |
| `editor_export_gif` | 把若干帧 PNG 合成为 GIF | 有损；帧尺寸必须一致 |
| `editor_list_actions` | 列出当前选区可执行的设计动作（语义化操作，如「左对齐」） | 只读；缺省以顶层图层为目标 |
| `editor_apply_action` | 应用一个设计动作 | 动作展开成补丁后一次提交，可撤销；找不到返回 `ACTION_NOT_FOUND` |

所有写操作都接受 `expectedRevision`，与当前 revision 不一致时返回 `STALE_REVISION`。

## 两种模式

| 模式 | 启动参数 | 写文件 | 适用 |
| --- | --- | --- | --- |
| `proposal`（默认） | 无需参数 | 否，只返回 manifest | 远程客户端、多人协作 |
| `direct` | `--mode direct` | 是，限 workspace 内 | 本地单用户、CI 批处理 |

## 路径安全

所有文件路径先经工作区守卫，三种逃逸都会被拒并返回 `PATH_ESCAPE`：

1. `../` 相对穿越；
2. 绝对路径指向工作区之外；
3. **符号链接**指向工作区之外（守卫对父目录取 realpath 后判断，不只看字面路径）。

未声明 `--workspace` 时，任何带 `path` 的调用返回 `WORKSPACE_REQUIRED`。

## 提案类工具的前提

`editor_propose_*` 只产出 **proposal**，不改文档。它们需要一个 `EditorImageProvider`：

```ts
import { createEditorMcpServer } from '@jkin8010/canvasforge-editor/mcp'

const { server } = createEditorMcpServer({
  provider: myImageProvider, // cutout / maskRefine 两个方法
})
```

未注入时四个工具都会返回稳定错误码（`PROVIDER_UNAVAILABLE` / `JOB_NOT_FOUND`），不会抛异常。

## 渲染边界

`editor_export_png` 由 Rust 渲染器完成，支持三类图层：

| 图层 | 支持 | 实现 |
| --- | --- | --- |
| image | 位置、尺寸缩放、透明度、可见性 | `render.rs` source-over 合成 |
| shape | 矩形 / 椭圆、圆角、纯色填充、描边 | `shape.rs` 4x4 超采样抗锯齿 |
| text | 单行/多行、左中右对齐、纯色、整体透明度 | `text.rs` + `ab_glyph` 光栅化 |

**文本需要字体文件**：渲染器**不内嵌字体**（一个中文字体全量 10MB 量级，
塞进 wasm 会让包体与初始化时间失控）。调用 `editor_export_png` 时传
`fontPath`（工作区内的 TTF/OTF），否则文本图层返回 `UNSUPPORTED_LAYER`
并标明 `text-without-font`。

**仍不支持**：蒙版、裁剪、除 source-over 外的混合模式、旋转/倾斜、
渐变填充（非纯色的 shape 会报 `non-solid-shape-fill`）、字间距/描边字/竖排、色彩管理。

遇到不支持的情况一律返回 `UNSUPPORTED_LAYER` 并列出具体图层，
**不会静默跳过**——静默跳过会让调用方拿到一张缺东西的图却以为成功。

## APNG 与 GIF：为什么两个都要

APNG 保真度更高（24 位真彩 + 8 位 Alpha、逐帧混合模式），但兼容面窄——
很多 IM、社交平台与老旧看图工具不认，导致「导出了但对方打不开」。

GIF 兼容面最广，但是**有损转换**，必须知情：

| 限制 | 后果 |
| --- | --- |
| 最多 256 色 | 渐变与照片出现色带 |
| 1 位透明度 | 半透明边缘变硬边 |
| 延迟 10ms 粒度 | 传入毫秒值被就近取整 |

所以：能上 APNG 的场景优先 APNG，需要广泛分发时才转 GIF。
`editor_export_gif` 的 `quality` 只是调色板量化速度档位（1–30），不是画质无损开关。

## 文本与字体

当前渲染器**不渲染文本图层**（返回 `UNSUPPORTED_LAYER`）。原因不是遗漏：
Rust 侧没有字体文件与光栅化器，硬做只能得到「形状对、字体错」的结果，比明确报错更糟。

编辑器客户端自身也没有字体加载方案：`TextLayer.fontFamily` 是自由字符串，
渲染时直接用系统字体，跨平台不一致。要做真正的字体支持，需要：

1. 客户端：自托管字体文件 + `FontFace` 注册 + 有限字体列表（不依赖系统字体）；
2. 渲染端：内置字体子集 + 纯 Rust 光栅化（`ab_glyph` 一类），wasm 兼容；
3. 两端字体版本必须一致，否则「预览与导出不一致」。

这是独立工程，不在当前渲染器范围内。

## 尚未提供

- APNG 导出（MCP 侧；客户端已有 APNG 导出能力）
- HTTP 传输（当前只有 stdio）
- 蒙版/裁剪、混合模式、旋转、渐变、字距与色彩管理的渲染：`buildRenderRequest` 只构造
  纯色填充/描边的图片、形状与文本图层（文本需 `fontBase64`），其余情况整单失败并列出原因。

设计动作（`editor_list_actions` / `editor_apply_action`）与 React 侧的 Action Registry
（`src/react/actions`，驱动菜单与快捷键）是两套名字相近但不同层的概念：前者是文档级语义操作，
后者是 UI 入口与门禁；不要在文档里混用。
