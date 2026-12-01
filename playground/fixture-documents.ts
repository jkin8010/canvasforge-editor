import { createEmptyDocument } from '../src/core/index.js'
import type { EditorDocument, ShapeLayer, TextLayer } from '../src/core/index.js'

// Playground 的 fixture 文档工厂。
//
// 这里刻意**只**依赖 `src/core`（与 DOM 无关）：`tests/playground/fixture-contract.test.ts`
// 需要直接对这些文档做保真校验，而 `editor-fixtures.ts` 还牵着引擎/运行时（含只在浏览器里
// 成立的模块），不能进 `tsconfig.json` 的类型检查程序。

/** Playground 只支持 LeaferJS（Fabric 适配器已于 2026-10-30 移除）。 */
export type PlaygroundEngineId = 'leafer'
export type PlaygroundScenarioId =
  | 'cutout'
  | 'channels'
  | 'texture'
  // CUT-01C-2 选区验收面（纯色块 / 渐变 / 透明 / 多层重叠）
  | 'selection-solid'
  | 'selection-gradient'
  | 'selection-transparent'
  | 'selection-layers'
  // CUT-02-FIX P2-2：旋转图层必须被显式拒绝（不得静默映射）
  | 'selection-unsupported'
  // CUT-02-FIX3：两个图像图层，用于"切层不得复用旧 draft"的回归
  | 'selection-two-images'
  // SEL-DOC-01：无蒙版图像图层（Selection→Mask 需要可附加蒙版的目标）
  | 'selection-no-mask'
  // CLIP-RENDER-01：base 蓝色方块 + 上方红色裁剪层（clipping 真实像素验收）
  | 'magic-brush'
  | 'edge-refine'
  // WARP-02：位图 PNG 图层，用于局部网格变形验收（矢量/SVG 图层会被 Warp 显式拒绝）
  | 'local-warp'
  | 'clipping-base'
  | 'clipping-raster'
  // CLIP-EDGE-02：被裁剪层位于带 scale/rotation 的父组内（嵌套父组变换不得二次作用于 overlay）
  | 'clipping-nested'
  // CLIP-EDGE-02：超宽画布（5000 > 4096）⇒ 自动降采样而不是 CLIPPING_RASTER_TOO_LARGE
  | 'clipping-large'
  // CUT-04：Magic Wand fixtures（纯色块 / 渐变+AA 边 / 噪声 / 多层变换 / 2048 大图）
  | 'wand-solid'
  | 'wand-gradient'
  | 'wand-noise'
  | 'wand-layers'
  | 'wand-large'
  | 'wand-mask'
  | 'wand-blend'
  | 'wand-vector-mask'
  | 'wand-vector-mask-inverted'
  | 'wand-group'
  | 'wand-shape'
  | 'wand-text'
  | 'wand-composite'
  | 'wand-shape-mask'
  | 'wand-text-mask'
  | 'wand-group-mask-shape'
  | 'wand-group-mask-text'
  | 'wand-stroke-mask'
  | 'wand-group-offset-image'
  | 'wand-group-offset-shape'
  | 'wand-scaled-stroke'
  | 'wand-scaled-stroke-mask'
  | 'wand-chain-scaled-group'
  | 'wand-chain-nested-outer'
  | 'wand-chain-nested-inner'
  | 'wand-chain-overflow'
  | 'wand-rotated-layer'
  | 'wand-rotated-group'
  | 'wand-rotated-group-30'
  | 'export-missing-asset'
  // E5-PNGTRIM-01：透明边框 + 内容图形（Trim 透明边界验收）
  | 'trim-alpha-border'
  // E5-PNGMETA-01：带 tEXt/gAMA/pHYs 的 PNG + 坏 CRC 对照
  | 'png-metadata'
  | 'png-metadata-bad-crc'
  // E5-METADATA-02：PNG eXIf / 损坏 TIFF
  | 'exif-metadata'
  | 'exif-metadata-bad'
  // E6-APNG-01：确定性 3 帧 APNG（不同 rect/delay/dispose/blend）
  | 'apng-info'
  | 'apng-noop'

export interface PlaygroundScenario {
  id: PlaygroundScenarioId
  /**
   * fixture 文档名。这是**文档数据**（用户在标签页上看到的名称），按规范 §2 的
   * 「图层/文档用户内容等非翻译数据不经过翻译」**不**进 i18n；同时端到端用例以它定位标签页。
   */
  documentName: string
  /** 实验室场景下拉的显示名与说明：用户可见文案 ⇒ i18n（`editor.playground.scenarios.*`）。 */
  labelKey: string
  descriptionKey: string
  sourcePreview: string
  maskPreview: string
  resultPreview: string
}

const sourcePreview = createSvgDataUrl(`
  <svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640">
    <defs><linearGradient id="bg" x2="1" y2="1"><stop stop-color="#29364a"/><stop offset="1" stop-color="#6d3f58"/></linearGradient></defs>
    <rect width="960" height="640" fill="url(#bg)"/>
    <circle cx="790" cy="120" r="72" fill="#f7ca75" opacity=".75"/>
    <path d="M240 544c15-157 76-241 240-241s225 84 240 241H240Z" fill="#e46e4f"/>
    <circle cx="480" cy="232" r="126" fill="#f1b37e"/>
    <path d="M350 226c8-128 81-188 145-188 92 0 140 64 143 184-52-37-96-57-159-57-52 0-89 22-129 61Z" fill="#242738"/>
    <path d="M389 282c31 39 64 56 91 56 39 0 78-21 112-58" fill="none" stroke="#6a3540" stroke-width="10" stroke-linecap="round"/>
    <path d="M408 234h32M520 234h32" stroke="#252638" stroke-width="13" stroke-linecap="round"/>
  </svg>
`)

const maskPreview = createSvgDataUrl(`
  <svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640">
    <rect width="960" height="640" fill="#080a0f"/>
    <path d="M240 544c15-157 76-241 240-241s225 84 240 241H240Z" fill="#fff"/>
    <circle cx="480" cy="232" r="126" fill="#fff"/>
    <path d="M350 226c8-128 81-188 145-188 92 0 140 64 143 184-52-37-96-57-159-57-52 0-89 22-129 61Z" fill="#fff"/>
  </svg>
`)

const resultPreview = createSvgDataUrl(`
  <svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640">
    <rect width="960" height="640" fill="#e8edf2"/>
    <path d="M240 544c15-157 76-241 240-241s225 84 240 241H240Z" fill="#e46e4f"/>
    <circle cx="480" cy="232" r="126" fill="#f1b37e"/>
    <path d="M350 226c8-128 81-188 145-188 92 0 140 64 143 184-52-37-96-57-159-57-52 0-89 22-129 61Z" fill="#242738"/>
    <path d="M389 282c31 39 64 56 91 56 39 0 78-21 112-58" fill="none" stroke="#6a3540" stroke-width="10" stroke-linecap="round"/>
  </svg>
`)


// ---- CUT-01C-2 选区验收面：纯色块 / 渐变 / 透明 / 多层重叠 ----
//
// 这些 fixture 的形状服务**选区数值与几何判据**，视觉细节不重要：
// - solid：左半纯黑纯白块 ⇒ 灰度覆盖度是硬边矩形（bbox/质心断言简单）；
// - gradient：水平线性渐变 ⇒ 软边，Add/Subtract 不得重复变暗；
// - transparent：透明度分区 ⇒ 验证 `alpha` 来源模式；
// - layers：图像层 + 半透明矩形层重叠 ⇒ 验证切层后 draft 目标切换。

const selectionSolidSource = createSvgDataUrl(`
  <svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640">
    <rect width="960" height="640" fill="#ffffff"/>
    <rect x="240" y="160" width="480" height="320" fill="#000000"/>
  </svg>
`)

const selectionSolidMask = createSvgDataUrl(`
  <svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640">
    <rect width="960" height="640" fill="#000000"/>
    <rect x="240" y="160" width="480" height="320" fill="#ffffff"/>
  </svg>
`)

const selectionGradientSource = createSvgDataUrl(`
  <svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640">
    <defs>
      <linearGradient id="ramp" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#000000"/>
        <stop offset="0.5" stop-color="#808080"/>
        <stop offset="1" stop-color="#ffffff"/>
      </linearGradient>
    </defs>
    <rect width="960" height="640" fill="#000000"/>
    <rect x="240" y="160" width="480" height="320" fill="url(#ramp)"/>
  </svg>
`)

const selectionGradientMask = selectionGradientSource

const selectionTransparentSource = createSvgDataUrl(`
  <svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640">
    <rect x="240" y="160" width="240" height="320" fill="#000000" opacity="1"/>
    <rect x="480" y="160" width="240" height="320" fill="#ffffff" opacity="0.35"/>
  </svg>
`)

const selectionTransparentMask = selectionTransparentSource

const selectionLayersSource = createSvgDataUrl(`
  <svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640">
    <rect width="960" height="640" fill="#ffffff"/>
    <rect x="200" y="140" width="560" height="360" fill="#000000"/>
  </svg>
`)

const selectionLayersMask = createSvgDataUrl(`
  <svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640">
    <rect width="960" height="640" fill="#000000"/>
    <rect x="200" y="140" width="560" height="360" fill="#ffffff"/>
  </svg>
`)

const clippingBaseSource = createSvgDataUrl(`
  <svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640">
    <rect x="320" y="160" width="320" height="320" fill="#2060e0"/>
  </svg>
`)

const clippingTopSource = createSvgDataUrl(`
  <svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640">
    <rect width="960" height="640" fill="#e02020"/>
  </svg>
`)

// ---- CUT-04 Magic Wand fixtures ----
// 判据是颜色距离/连通性/合成顺序，所以 fixture 用**确定性纯色块/渐变/噪声**：
// - wand-solid：两个互不连通的同色红块（连续/非连续差异）+ 中间白底；
// - wand-gradient：横向黑→白线性渐变（tolerance 纳入/排除）+ 软边圆（AA 边）；
// - wand-noise：4px 棋盘噪声（tolerance 0 下只有单个连通域被选中）；
// - wand-layers：纯红底层 + 同色缩小上层（This Layer vs All Layers 差异，含 translate/scale/flip）；
// - wand-large：2048×2048 渐变 + 红块（大图分块/UI 不冻结）。
const wandSolidSource = createSvgDataUrl(`
  <svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640">
    <rect width="960" height="640" fill="#ffffff"/>
    <rect x="200" y="140" width="240" height="240" fill="#e02020"/>
    <rect x="600" y="140" width="240" height="240" fill="#e02020"/>
  </svg>
`)

const wandGradientSource = createSvgDataUrl(`
  <svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640">
    <defs>
      <linearGradient id="ramp" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#000000"/>
        <stop offset="1" stop-color="#ffffff"/>
      </linearGradient>
      <radialGradient id="soft"><stop offset="0.85" stop-color="#3050f0"/><stop offset="1" stop-color="#3050f0" stop-opacity="0"/></radialGradient>
    </defs>
    <rect width="960" height="640" fill="#ffffff"/>
    <rect x="160" y="120" width="640" height="280" fill="url(#ramp)"/>
    <circle cx="770" cy="520" r="80" fill="url(#soft)"/>
  </svg>
`)

const wandNoiseSource = createSvgDataUrl(`
  <svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640">
    <defs>
      <pattern id="checker" width="8" height="8" patternUnits="userSpaceOnUse">
        <rect width="8" height="8" fill="#c8c8c8"/>
        <rect width="4" height="4" fill="#d2d2d2"/>
        <rect x="4" y="4" width="4" height="4" fill="#d2d2d2"/>
      </pattern>
    </defs>
    <rect width="960" height="640" fill="#ffffff"/>
    <rect x="160" y="140" width="640" height="360" fill="url(#checker)"/>
  </svg>
`)

const wandLayersSource = createSvgDataUrl(`
  <svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640">
    <rect width="960" height="640" fill="#e02020"/>
  </svg>
`)

// FIX-WAND-COMPOSE：All Layers 合成必须应用图层 mask 与 blend mode。
// - wand-mask：底层整幅红；顶层整幅绿 + 栅格蒙版只露出中间竖条（x 120..360，资产空间）。
//   ⇒ 画面 = 红底 + 绿色竖条；点在竖条上选中绿条，点在竖条外选中红区（不选中绿层）。
// - wand-blend：底层整幅红 + 右上角一块原始绿；顶层 480×320 纯绿 multiply。
//   ⇒ 画面 = 暗色 multiply 矩形 + 红底 + 原始绿块；点 multiply 区按**画面混合色**选中矩形，
//   绿块是另一个颜色（原始绿只在这里可见）。
const wandMaskBottomSource = createSvgDataUrl(`
  <svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640">
    <rect width="960" height="640" fill="#e02020"/>
  </svg>
`)

const wandMaskTopSource = createSvgDataUrl(`
  <svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640">
    <rect width="960" height="640" fill="#20a020"/>
  </svg>
`)

const wandMaskMaskSource = createSvgDataUrl(`
  <svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640">
    <rect width="960" height="640" fill="#000000"/>
    <rect x="120" y="0" width="240" height="640" fill="#ffffff"/>
  </svg>
`)

const wandBlendBottomSource = createSvgDataUrl(`
  <svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640">
    <rect width="960" height="640" fill="#e02020"/>
    <rect x="540" y="60" width="160" height="160" fill="#20a020"/>
  </svg>
`)

const wandBlendTopSource = createSvgDataUrl(`
  <svg xmlns="http://www.w3.org/2000/svg" width="480" height="320" viewBox="0 0 480 320">
    <rect width="480" height="320" fill="#20a020"/>
  </svg>
`)

const wandLargeSource = createSvgDataUrl(`
  <svg xmlns="http://www.w3.org/2000/svg" width="2048" height="2048" viewBox="0 0 2048 2048">
    <defs>
      <linearGradient id="big" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#101820"/>
        <stop offset="1" stop-color="#f0f4f8"/>
      </linearGradient>
    </defs>
    <rect width="2048" height="2048" fill="url(#big)"/>
    <rect x="256" y="256" width="512" height="512" fill="#e02020"/>
  </svg>
`)

const trimAlphaBorderSource = createSvgDataUrl(`
  <svg xmlns="http://www.w3.org/2000/svg" width="120" height="100" viewBox="0 0 120 100">
    <rect x="20" y="15" width="60" height="40" fill="#e02020"/>
    <circle cx="50" cy="35" r="10" fill="#20a020"/>
  </svg>
`)

const pngMetadataSource = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAHgAAABkCAYAAABNcPQyAAAAC3RFWHRBdXRob3IAUWlzZXWibUsAAAAEZ0FNQQAAsY8L/GEFAAAACXBIWXMAAAsTAAALEwEAmpwYAAAAxElEQVR42u3a0Q2AIAxAQUbp6I7mJhonQBKKAndJJ3jhp7QUAAAAAAAAgD7OiGunEVhggQUWWGCBBRZYYIEFFlhggQUWWOC2iUPgpQI/QWsj8ISB34QdGVrgj+NmRxb4B3EzIwsssMAj4mZFFlhggQUWWOBVA/eMmxFZYC9YYIEFFlhggW2ybLIEFthvksD+gwV20SGwmyyBXVUKLLDAAgsssMACCyywwAILLLDAAAAAAAAAAAAAAAAAAAAAAAAAAADAfm4azpR+Aw/lvQAAAABJRU5ErkJggg=='
const pngMetadataBadCrcSource = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAHgAAABkCAYAAABNcPQyAAAAC3RFWHRBdXRob3IAUWlzZXWibUsAAAAEZ0FNQQAAsY/0/GEFAAAACXBIWXMAAAsTAAALEwEAmpwYAAAAxElEQVR42u3a0Q2AIAxAQUbp6I7mJhonQBKKAndJJ3jhp7QUAAAAAAAAgD7OiGunEVhggQUWWGCBBRZYYIEFFlhggQUWWOC2iUPgpQI/QWsj8ISB34QdGVrgj+NmRxb4B3EzIwsssMAj4mZFFlhggQUWWOBVA/eMmxFZYC9YYIEFFlhggW2ybLIEFthvksD+gwV20SGwmyyBXVUKLLDAAgsssMACCyywwAILLLDAAAAAAAAAAAAAAAAAAAAAAAAAAADAfm4azpR+Aw/lvQAAAABJRU5ErkJggg=='

const exifMetadataSource = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAHgAAABkCAYAAABNcPQyAAADZmVYSWZJSSoACAAAAAcADwECAAUAAABiAAAAEAECAAsAAABoAAAAEgEDAAEAAAABAAAAMQECAAwAAAB0AAAAMgECABQAAACAAAAAaYcEAAEAAACUAAAAJYgEAAEAAACkAgAAAAAAAFFpc2UAAFFpc2VDYW0gWDEAAFFpc2UgRWRpdG9yADIwMjY6MTA6MjMgMTI6MDA6MDAAIgCaggUAAQAAADICAACdggUAAQAAADoCAAAniAMAAQAAAGQAAAAAkAcABAAAADAyMzEDkAIAFAAAAEICAAABkQcABAAAAAECAwACkQUAAQAAAFYCAAADkgoAAQAAAF4CAAAFkgUAAQAAAGYCAACQkgIABAAAADEyMwCRkgIABAAAADQ1NgCSkgIABAAAADc4OQB8kgcACAAAAG4CAACGkgcAEAAAAHYCAAAAoAcABAAAADAxMDABoAMAAQAAAAEAAAACoAQAAQAAAEAAAAADoAQAAQAAADAAAAAFoAQAAQAAAAAAAAAAowcAAQAAAAMAAAABowcAAQAAAAEAAAABpAMAAQAAAAAAAAACpAMAAQAAAAIAAAADpAMAAQAAAAEAAAAEpAUAAQAAAIQCAAAFpAMAAQAAACUAAAAGpAMAAQAAAAEAAAAHpAMAAQAAAAAAAAAIpAMAAQAAAAEAAAAJpAMAAQAAAAIAAAAKpAMAAQAAAAAAAAAMpAMAAQAAAAIAAAA0pAIADwAAAIwCAAChxwIABwAAAJwCAAAAAAAAAQAAAH0AAAAcAAAACgAAADIwMjY6MTA6MjMgMTI6MDA6MDAABAAAAAEAAAD/////AgAAABwAAAAKAAAATUFLRVIxMjNBU0NJSQAAAGhlbGxvIQEAAAABAAAAUWlzZSBMZW5zIDUwbW0AAGN1c3RvbQAACAABAAIAAgAAAE4AAAACAAUAAwAAAAoDAAADAAIAAgAAAEUAAAAEAAUAAwAAACIDAAAFAAEAAQAAAAAAAAAGAAUAAQAAADoDAAAHAAUAAwAAAEIDAAAdAAIACwAAAFoDAAAAAAAAHwAAAAEAAAAOAAAAAQAAAB4AAAABAAAAeQAAAAEAAAAcAAAAAQAAAAAAAAABAAAAeAAAAAEAAAAEAAAAAQAAAAAAAAABAAAAAAAAAAEAAAAyMDI2OjEwOjIzAACC7qxAAAAAC3RFWHRBdXRob3IAUWlzZXWibUsAAAAEZ0FNQQAAsY8L/GEFAAAACXBIWXMAAAsTAAALEwEAmpwYAAAAmklEQVR42u3RMQ0AAAjAMKTgXxVOwAPho02mYBEAAAAAAAAANyqzP2WwwQYbbLDBBhtssMEGG2ywwQYbbLDBBhtssMEGG2ywwQYbbLDBBhtssMEGG2ywwQYbbLDBBhtssMEGG2ywwQYbbLDBBhtssMEGG2ywwQYbbLDBBhtssMEGG2wwAAAAAAAAAAAAAAAAAAAAAAAAAADA3gBq6+O+18VgVAAAAABJRU5ErkJggg=='
const exifMetadataBadSource = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAHgAAABkCAYAAABNcPQyAAAAFGVYSWZJSSoACAAAAAcADwECAAUAAABiANPMAmgAAACaSURBVHja7dExDQAACMAwpOBfFU7AA+GjTaZgEQAAAAAAAAA3KrM/ZbDBBhtssMEGG2ywwQYbbLDBBhtssMEGG2ywwQYbbLDBBhtssMEGG2ywwQYbbLDBBhtssMEGG2ywwQYbbLDBBhtssMEGG2ywwQYbbLDBBhtssMEGG2ywwQYbbDAAAAAAAAAAAAAAAAAAAAAAAAAAAMDeAGrr477XxWBUAAAAAElFTkSuQmCC'

const apngInfoSource = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAFAAAAA8CAYAAADxJz2MAAAACGFjVEwAAAADAAAAAM7tusAAAAAaZmNUTAAAAAAAAABQAAAAPAAAAAAAAAAAAAoAZAAA1udjTAAAAFpJREFUeNrt0AEJAAAIBDGjfP9UNtEaChtcgasCAAA4q5O5nIEGGmiggQYaaKCBBhpooIEGGmiggQYaaKCBBhpooIEGGmiggQYaaKCBBhpo4M+BAAAAAAAAjy05tPHYM0OGBQAAABpmY1RMAAAAAQAAACgAAAAeAAAACgAAAAoAAgBkAQEEC/f4AAAAMWZkQVQAAAACeNrtzjENAAAIBDGkvHScggQWxja5/aqAH+nMZwYNGjRo0KBBgwYB4LYl3DFzcTPqrgAAABpmY1RMAAAAAwAAABQAAAAUAAAAFAAAABQABQAAAgAxKNCZAAAAI2ZkQVQAAAAEeNpjYBgFQxcoKJz4TwweNXDUwJFt4CigHwAAJ6HKvR/aSb8AAAAASUVORK5CYII='
const apngNoopSource = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAFAAAAA8CAYAAADxJz2MAAAACGFjVEwAAAACAAAAAPONk3AAAAAaZmNUTAAAAAAAAABQAAAAPAAAAAAAAAAAAAoAZAAA1udjTAAAAGdJREFUeNrt0CEBAAAIAzCivH8qmkAHBGpiBVadDHclQaBAgQIRKFCgQAQKFCgQgQIFCkSgQIECEShQoEAEChQoEIECBQpEoECBAhEoUKBABAoUKFCgCIECBQpEoECBAhEoUKBABH5ZjprHik7hcKwAAAAaZmNUTAAAAAEAAABQAAAAPAAAAAAAAAAAAAIAZAAAfeTCWQAAAGtmZEFUAAAAAnja7dAhAQAACAMworx/ElpBBwRqYgVWSQ93JUGgQIECEShQoEAEChQoEIECBQpEoECBAhEoUKBABAoUKBCBAgUKRKBAgQIRKFCgQAQKFChQoAiBAgUKRKBAgQIRKFCgQAR+WbHpBXs3YY0wAAAAAElFTkSuQmCC'

/**
 * WARP-02 验收源图：**位图 PNG**（不是 SVG）。
 *
 * 局部网格变形要逐像素重采样，SVG 需要先栅格化，因此默认的 SVG 场景会被 Warp 入口
 * 显式拒绝。这张图带斜向渐变 + 一个色块，控制点被拖动后像素变化明显，便于断言
 * "确实变形了"而不是"看起来没变"。
 */
const localWarpSource = createPngDataUrl(160, 120, (data) => {
  for (let y = 0; y < 120; y += 1) {
    for (let x = 0; x < 160; x += 1) {
      const offset = (y * 160 + x) * 4
      const inBlock = x >= 40 && x < 120 && y >= 30 && y < 90
      data[offset] = inBlock ? 220 : Math.round((x / 160) * 255)
      data[offset + 1] = inBlock ? 60 : Math.round((y / 120) * 255)
      data[offset + 2] = inBlock ? 40 : 120
      data[offset + 3] = 255
    }
  }
})

export const playgroundScenarios: readonly PlaygroundScenario[] = [
  { id: 'cutout', documentName: '透明主体抠图', labelKey: 'editor.playground.scenarios.cutout.label', descriptionKey: 'editor.playground.scenarios.cutout.description', sourcePreview, maskPreview, resultPreview },
  { id: 'channels', documentName: '通道诊断', labelKey: 'editor.playground.scenarios.channels.label', descriptionKey: 'editor.playground.scenarios.channels.description', sourcePreview, maskPreview, resultPreview },
  { id: 'texture', documentName: '对象贴图预览', labelKey: 'editor.playground.scenarios.texture.label', descriptionKey: 'editor.playground.scenarios.texture.description', sourcePreview, maskPreview, resultPreview },
  { id: 'selection-solid', documentName: '选区验收 · 纯色块', labelKey: 'editor.playground.scenarios.selectionSolid.label', descriptionKey: 'editor.playground.scenarios.selectionSolid.description', sourcePreview: selectionSolidSource, maskPreview: selectionSolidMask, resultPreview: selectionSolidSource },
  { id: 'selection-gradient', documentName: '选区验收 · 渐变软边', labelKey: 'editor.playground.scenarios.selectionGradient.label', descriptionKey: 'editor.playground.scenarios.selectionGradient.description', sourcePreview: selectionGradientSource, maskPreview: selectionGradientMask, resultPreview: selectionGradientSource },
  { id: 'selection-transparent', documentName: '选区验收 · 透明区域', labelKey: 'editor.playground.scenarios.selectionTransparent.label', descriptionKey: 'editor.playground.scenarios.selectionTransparent.description', sourcePreview: selectionTransparentSource, maskPreview: selectionTransparentMask, resultPreview: selectionTransparentSource },
  { id: 'selection-layers', documentName: '选区验收 · 多层重叠', labelKey: 'editor.playground.scenarios.selectionLayers.label', descriptionKey: 'editor.playground.scenarios.selectionLayers.description', sourcePreview: selectionLayersSource, maskPreview: selectionLayersMask, resultPreview: selectionLayersSource },
  { id: 'selection-unsupported', documentName: '选区验收 · 旋转图层（不支持）', labelKey: 'editor.playground.scenarios.selectionUnsupported.label', descriptionKey: 'editor.playground.scenarios.selectionUnsupported.description', sourcePreview: selectionLayersSource, maskPreview: selectionLayersMask, resultPreview: selectionLayersSource },
  { id: 'selection-two-images', documentName: '选区验收 · 双图像图层', labelKey: 'editor.playground.scenarios.selectionTwoImages.label', descriptionKey: 'editor.playground.scenarios.selectionTwoImages.description', sourcePreview: selectionLayersSource, maskPreview: selectionLayersMask, resultPreview: selectionLayersSource },
  { id: 'selection-no-mask', documentName: '选区验收 · 无蒙版图层', labelKey: 'editor.playground.scenarios.selectionNoMask.label', descriptionKey: 'editor.playground.scenarios.selectionNoMask.description', sourcePreview: selectionLayersSource, maskPreview: selectionLayersMask, resultPreview: selectionLayersSource },
  { id: 'edge-refine', documentName: '边缘修整验收 · 合成分层边缘', labelKey: 'editor.playground.scenarios.edgeRefine.label', descriptionKey: 'editor.playground.scenarios.edgeRefine.description', sourcePreview, maskPreview, resultPreview },
  { id: 'local-warp', documentName: '局部网格变形验收 · PNG 图层', labelKey: 'editor.playground.scenarios.localWarp.label', descriptionKey: 'editor.playground.scenarios.localWarp.description', sourcePreview: localWarpSource, maskPreview: localWarpSource, resultPreview: localWarpSource },
  { id: 'magic-brush', documentName: '魔法笔刷验收 · 软边 Mask', labelKey: 'editor.playground.scenarios.magicBrush.label', descriptionKey: 'editor.playground.scenarios.magicBrush.description', sourcePreview, maskPreview, resultPreview },
  { id: 'clipping-base', documentName: '裁剪蒙版验收 · 基础方块', labelKey: 'editor.playground.scenarios.clippingBase.label', descriptionKey: 'editor.playground.scenarios.clippingBase.description', sourcePreview: clippingBaseSource, maskPreview: clippingTopSource, resultPreview: clippingTopSource },
  { id: 'clipping-raster', documentName: '裁剪蒙版验收 · 栅格 shape/text/group', labelKey: 'editor.playground.scenarios.clippingRaster.label', descriptionKey: 'editor.playground.scenarios.clippingRaster.description', sourcePreview: clippingBaseSource, maskPreview: clippingTopSource, resultPreview: clippingTopSource },
  { id: 'clipping-nested', documentName: '裁剪蒙版验收 · 嵌套父组变换', labelKey: 'editor.playground.scenarios.clippingNested.label', descriptionKey: 'editor.playground.scenarios.clippingNested.description', sourcePreview: clippingBaseSource, maskPreview: clippingTopSource, resultPreview: clippingTopSource },
  { id: 'clipping-large', documentName: '裁剪蒙版验收 · 超宽画布自动降采样', labelKey: 'editor.playground.scenarios.clippingLarge.label', descriptionKey: 'editor.playground.scenarios.clippingLarge.description', sourcePreview: clippingBaseSource, maskPreview: clippingTopSource, resultPreview: clippingTopSource },
  { id: 'wand-solid', documentName: '魔棒验收 · 纯色块', labelKey: 'editor.playground.scenarios.wandSolid.label', descriptionKey: 'editor.playground.scenarios.wandSolid.description', sourcePreview: wandSolidSource, maskPreview: wandSolidSource, resultPreview: wandSolidSource },
  { id: 'wand-gradient', documentName: '魔棒验收 · 渐变与软边', labelKey: 'editor.playground.scenarios.wandGradient.label', descriptionKey: 'editor.playground.scenarios.wandGradient.description', sourcePreview: wandGradientSource, maskPreview: wandGradientSource, resultPreview: wandGradientSource },
  { id: 'wand-noise', documentName: '魔棒验收 · 噪声', labelKey: 'editor.playground.scenarios.wandNoise.label', descriptionKey: 'editor.playground.scenarios.wandNoise.description', sourcePreview: wandNoiseSource, maskPreview: wandNoiseSource, resultPreview: wandNoiseSource },
  { id: 'wand-layers', documentName: '魔棒验收 · 多层变换', labelKey: 'editor.playground.scenarios.wandLayers.label', descriptionKey: 'editor.playground.scenarios.wandLayers.description', sourcePreview: wandLayersSource, maskPreview: wandLayersSource, resultPreview: wandLayersSource },
  { id: 'wand-large', documentName: '魔棒验收 · 2048 大图', labelKey: 'editor.playground.scenarios.wandLarge.label', descriptionKey: 'editor.playground.scenarios.wandLarge.description', sourcePreview: wandLargeSource, maskPreview: wandLargeSource, resultPreview: wandLargeSource },
  { id: 'wand-mask', documentName: '魔棒验收 · 图层蒙版', labelKey: 'editor.playground.scenarios.wandMask.label', descriptionKey: 'editor.playground.scenarios.wandMask.description', sourcePreview: wandMaskBottomSource, maskPreview: wandMaskMaskSource, resultPreview: wandMaskTopSource },
  { id: 'wand-blend', documentName: '魔棒验收 · 混合模式', labelKey: 'editor.playground.scenarios.wandBlend.label', descriptionKey: 'editor.playground.scenarios.wandBlend.description', sourcePreview: wandBlendBottomSource, maskPreview: wandBlendTopSource, resultPreview: wandBlendTopSource },
  { id: 'wand-vector-mask', documentName: '魔棒验收 · 矢量蒙版', labelKey: 'editor.playground.scenarios.wandVectorMask.label', descriptionKey: 'editor.playground.scenarios.wandVectorMask.description', sourcePreview: wandMaskBottomSource, maskPreview: wandMaskMaskSource, resultPreview: wandMaskTopSource },
  { id: 'wand-vector-mask-inverted', documentName: '魔棒验收 · 矢量蒙版反相', labelKey: 'editor.playground.scenarios.wandVectorMaskInverted.label', descriptionKey: 'editor.playground.scenarios.wandVectorMaskInverted.description', sourcePreview: wandMaskBottomSource, maskPreview: wandMaskMaskSource, resultPreview: wandMaskTopSource },
  { id: 'wand-group', documentName: '魔棒验收 · 组与继承蒙版', labelKey: 'editor.playground.scenarios.wandGroup.label', descriptionKey: 'editor.playground.scenarios.wandGroup.description', sourcePreview: wandMaskBottomSource, maskPreview: wandMaskMaskSource, resultPreview: wandMaskTopSource },
  { id: 'wand-shape', documentName: '魔棒验收 · 形状层', labelKey: 'editor.playground.scenarios.wandShape.label', descriptionKey: 'editor.playground.scenarios.wandShape.description', sourcePreview: wandMaskBottomSource, maskPreview: wandMaskMaskSource, resultPreview: wandMaskTopSource },
  { id: 'wand-text', documentName: '魔棒验收 · 文本层', labelKey: 'editor.playground.scenarios.wandText.label', descriptionKey: 'editor.playground.scenarios.wandText.description', sourcePreview: wandMaskBottomSource, maskPreview: wandMaskMaskSource, resultPreview: wandMaskTopSource },
  { id: 'wand-composite', documentName: '魔棒验收 · 完整可见合成', labelKey: 'editor.playground.scenarios.wandComposite.label', descriptionKey: 'editor.playground.scenarios.wandComposite.description', sourcePreview: wandMaskBottomSource, maskPreview: wandMaskMaskSource, resultPreview: wandMaskTopSource },
  { id: 'wand-shape-mask', documentName: '魔棒验收 · 形状蒙版', labelKey: 'editor.playground.scenarios.wandShapeMask.label', descriptionKey: 'editor.playground.scenarios.wandShapeMask.description', sourcePreview: wandMaskBottomSource, maskPreview: wandMaskMaskSource, resultPreview: wandMaskTopSource },
  { id: 'wand-text-mask', documentName: '魔棒验收 · 文本蒙版', labelKey: 'editor.playground.scenarios.wandTextMask.label', descriptionKey: 'editor.playground.scenarios.wandTextMask.description', sourcePreview: wandMaskBottomSource, maskPreview: wandMaskMaskSource, resultPreview: wandMaskTopSource },
  { id: 'wand-group-mask-shape', documentName: '魔棒验收 · 组蒙版与形状', labelKey: 'editor.playground.scenarios.wandGroupMaskShape.label', descriptionKey: 'editor.playground.scenarios.wandGroupMaskShape.description', sourcePreview: wandMaskBottomSource, maskPreview: wandMaskMaskSource, resultPreview: wandMaskTopSource },
  { id: 'wand-group-mask-text', documentName: '魔棒验收 · 组蒙版与文本', labelKey: 'editor.playground.scenarios.wandGroupMaskText.label', descriptionKey: 'editor.playground.scenarios.wandGroupMaskText.description', sourcePreview: wandMaskBottomSource, maskPreview: wandMaskMaskSource, resultPreview: wandMaskTopSource },
  { id: 'wand-stroke-mask', documentName: '魔棒验收 · 描边与矢量蒙版', labelKey: 'editor.playground.scenarios.wandStrokeMask.label', descriptionKey: 'editor.playground.scenarios.wandStrokeMask.description', sourcePreview: wandMaskBottomSource, maskPreview: wandMaskMaskSource, resultPreview: wandMaskTopSource },
  { id: 'wand-group-offset-image', documentName: '魔棒验收 · 组蒙版与偏移图像', labelKey: 'editor.playground.scenarios.wandGroupOffsetImage.label', descriptionKey: 'editor.playground.scenarios.wandGroupOffsetImage.description', sourcePreview: wandMaskBottomSource, maskPreview: wandMaskMaskSource, resultPreview: wandMaskTopSource },
  { id: 'wand-group-offset-shape', documentName: '魔棒验收 · 组蒙版与偏移形状', labelKey: 'editor.playground.scenarios.wandGroupOffsetShape.label', descriptionKey: 'editor.playground.scenarios.wandGroupOffsetShape.description', sourcePreview: wandMaskBottomSource, maskPreview: wandMaskMaskSource, resultPreview: wandMaskTopSource },
  { id: 'wand-scaled-stroke', documentName: '魔棒验收 · 缩放描边（对照）', labelKey: 'editor.playground.scenarios.wandScaledStroke.label', descriptionKey: 'editor.playground.scenarios.wandScaledStroke.description', sourcePreview: wandMaskBottomSource, maskPreview: wandMaskMaskSource, resultPreview: wandMaskTopSource },
  { id: 'wand-scaled-stroke-mask', documentName: '魔棒验收 · 缩放描边与矢量蒙版', labelKey: 'editor.playground.scenarios.wandScaledStrokeMask.label', descriptionKey: 'editor.playground.scenarios.wandScaledStrokeMask.description', sourcePreview: wandMaskBottomSource, maskPreview: wandMaskMaskSource, resultPreview: wandMaskTopSource },
  { id: 'wand-chain-scaled-group', documentName: '魔棒验收 · 缩放旋转组的继承蒙版', labelKey: 'editor.playground.scenarios.wandChainScaledGroup.label', descriptionKey: 'editor.playground.scenarios.wandChainScaledGroup.description', sourcePreview: wandMaskBottomSource, maskPreview: wandMaskMaskSource, resultPreview: wandMaskTopSource },
  { id: 'wand-chain-nested-outer', documentName: '魔棒验收 · 嵌套组（外层蒙版）', labelKey: 'editor.playground.scenarios.wandChainNestedOuter.label', descriptionKey: 'editor.playground.scenarios.wandChainNestedOuter.description', sourcePreview: wandMaskBottomSource, maskPreview: wandMaskMaskSource, resultPreview: wandMaskTopSource },
  { id: 'wand-chain-nested-inner', documentName: '魔棒验收 · 嵌套组（内层蒙版）', labelKey: 'editor.playground.scenarios.wandChainNestedInner.label', descriptionKey: 'editor.playground.scenarios.wandChainNestedInner.description', sourcePreview: wandMaskBottomSource, maskPreview: wandMaskMaskSource, resultPreview: wandMaskTopSource },
  { id: 'wand-chain-overflow', documentName: '魔棒验收 · 超出蒙版范围', labelKey: 'editor.playground.scenarios.wandChainOverflow.label', descriptionKey: 'editor.playground.scenarios.wandChainOverflow.description', sourcePreview: wandMaskBottomSource, maskPreview: wandMaskMaskSource, resultPreview: wandMaskTopSource },
  { id: 'wand-rotated-layer', documentName: '魔棒验收 · 旋转图层对拍', labelKey: 'editor.playground.scenarios.wandRotatedLayer.label', descriptionKey: 'editor.playground.scenarios.wandRotatedLayer.description', sourcePreview: wandMaskBottomSource, maskPreview: wandMaskMaskSource, resultPreview: wandMaskTopSource },
  { id: 'wand-rotated-group', documentName: '魔棒验收 · 旋转组（15°）', labelKey: 'editor.playground.scenarios.wandRotatedGroup.label', descriptionKey: 'editor.playground.scenarios.wandRotatedGroup.description', sourcePreview: wandMaskBottomSource, maskPreview: wandMaskMaskSource, resultPreview: wandMaskTopSource },
  { id: 'export-missing-asset', documentName: '导出验收 · 资源不可读', labelKey: 'editor.playground.scenarios.exportMissingAsset.label', descriptionKey: 'editor.playground.scenarios.exportMissingAsset.description', sourcePreview: wandMaskBottomSource, maskPreview: wandMaskMaskSource, resultPreview: wandMaskTopSource },
  { id: 'trim-alpha-border', documentName: 'Trim 验收 · 透明边框', labelKey: 'editor.playground.scenarios.trimAlphaBorder.label', descriptionKey: 'editor.playground.scenarios.trimAlphaBorder.description', sourcePreview: trimAlphaBorderSource, maskPreview: trimAlphaBorderSource, resultPreview: trimAlphaBorderSource },
  { id: 'png-metadata', documentName: 'PNG 元信息 · 保留', labelKey: 'editor.playground.scenarios.pngMetadata.label', descriptionKey: 'editor.playground.scenarios.pngMetadata.description', sourcePreview: pngMetadataSource, maskPreview: pngMetadataSource, resultPreview: pngMetadataSource },
  { id: 'png-metadata-bad-crc', documentName: 'PNG 元信息 · 坏 CRC', labelKey: 'editor.playground.scenarios.pngMetadataBadCrc.label', descriptionKey: 'editor.playground.scenarios.pngMetadataBadCrc.description', sourcePreview: pngMetadataBadCrcSource, maskPreview: pngMetadataBadCrcSource, resultPreview: pngMetadataBadCrcSource },
  { id: 'exif-metadata', documentName: 'Exif 元信息 · PNG eXIf', labelKey: 'editor.playground.scenarios.exifMetadata.label', descriptionKey: 'editor.playground.scenarios.exifMetadata.description', sourcePreview: exifMetadataSource, maskPreview: exifMetadataSource, resultPreview: exifMetadataSource },
  { id: 'exif-metadata-bad', documentName: 'Exif 元信息 · 损坏 TIFF', labelKey: 'editor.playground.scenarios.exifMetadataBad.label', descriptionKey: 'editor.playground.scenarios.exifMetadataBad.description', sourcePreview: exifMetadataBadSource, maskPreview: exifMetadataBadSource, resultPreview: exifMetadataBadSource },
  { id: 'apng-info', documentName: 'APNG 帧信息', labelKey: 'editor.playground.scenarios.apngInfo.label', descriptionKey: 'editor.playground.scenarios.apngInfo.description', sourcePreview: apngInfoSource, maskPreview: apngInfoSource, resultPreview: apngInfoSource },
  { id: 'apng-noop', documentName: 'APNG · 无透明边距', labelKey: 'editor.playground.scenarios.apngNoop.label', descriptionKey: 'editor.playground.scenarios.apngNoop.description', sourcePreview: apngNoopSource, maskPreview: apngNoopSource, resultPreview: apngNoopSource },
  { id: 'wand-rotated-group-30', documentName: '魔棒验收 · 旋转组（30°）', labelKey: 'editor.playground.scenarios.wandRotatedGroup30.label', descriptionKey: 'editor.playground.scenarios.wandRotatedGroup30.description', sourcePreview: wandMaskBottomSource, maskPreview: wandMaskMaskSource, resultPreview: wandMaskTopSource },
]

export interface PlaygroundEngineSelection {
  id: PlaygroundEngineId
  runtimeState: 'ready' | 'unavailable' | 'wasm'
}

export function readPlaygroundEngineSelection(search: string): PlaygroundEngineSelection {
  const params = new URLSearchParams(search)
  // `?engine=` 已废弃：只剩 Leafer，任何取值都解析为 leafer（不保留 Fabric 兼容分支）。
  return {
    id: 'leafer',
    runtimeState: params.get('runtime') === 'unavailable'
      ? 'unavailable'
      : params.get('runtime') === 'wasm'
        ? 'wasm'
        : 'ready',
  }
}

/**
 * `?locale=` 解析（规范 §5）：用 URL/query 固定 locale 便于端到端验收。
 * 返回 `undefined` 表示**没有请求**（此时按规范 §2 的协商链走宿主注入 → 浏览器 → 默认 `zh-CN`）。
 * 该入口只作为**宿主注入**，绝不写 `canvasforge.editor.locale` 用户偏好（规范 §5）。
 */
export function readPlaygroundLocale(search: string): string | undefined {
  const requested = new URLSearchParams(search).get('locale')?.trim()
  return requested ? requested : undefined
}

export function createPlaygroundDocuments(scenario: PlaygroundScenarioId = 'cutout') {
  const first = createEmptyDocument({
      id: 'playground-document',
      name: playgroundScenarios.find((item) => item.id === scenario)?.documentName ?? 'Editor Playground',
      width: 1280,
      height: 720,
      background: '#ffffff',
    })
  addPlaygroundImage(first, scenario)
  return [
    first,
    createEmptyDocument({
      id: 'playground-document-2',
      name: 'Second Canvas',
      width: 900,
      height: 600,
      background: '#f4efe6',
    }),
  ] as const
}
export function createImportedPngDocument(
  name: string,
  dataUrl: string | undefined,
  width: number,
  height: number,
  mimeType = 'image/png',
  source?: EditorDocument['assets'][string]['source'],
): EditorDocument {
  const documentId = `playground-imported-png-${++importedPngSequence}`
  const document = createEmptyDocument({
    id: documentId,
    name,
    // 画布与导入图片**等尺寸**：固定 1280x720 会让竖图/超大图四周留出大片空白，
    // 用户第一眼看到的不是"正在编辑这张图"。
    width: Math.max(1, Math.round(width)),
    height: Math.max(1, Math.round(height)),
    background: '#ffffff',
  })
  const imageAsset = {
    id: `${documentId}-asset`,
    kind: 'image' as const,
    mimeType,
    source: source ?? { kind: 'data' as const, data: dataUrl ?? '' },
    width,
    height,
  }
  // 画布已与图片等尺寸，图层按 1:1 铺满画布。
  // 早前为了塞进固定 1280x720 画布而套 scale，导致图片四周留白、缩放值不是 1。
  const scale = 1
  const layer = {
    id: `${documentId}-layer`,
    type: 'image' as const,
    name,
    parentId: null,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'source-over' as const,
    size: { width, height },
    transform: {
      // 左上角对齐 (0,0)：画布与图片同尺寸时这是唯一正确的位置。
      x: 0,
      y: 0,
      scaleX: scale,
      scaleY: scale,
      rotation: 0,
      skewX: 0,
      skewY: 0,
      flipX: false,
      flipY: false,
      pivot: { x: 0.5, y: 0.5 },
    },
    assetId: imageAsset.id,
  }
  document.assets = { [imageAsset.id]: imageAsset }
  document.layers = { [layer.id]: layer }
  document.rootLayerIds = [layer.id]

  return document
}

let importedPngSequence = 0

function addPlaygroundImage(document: EditorDocument, scenario: PlaygroundScenarioId): void {
  // E2-EXPORT-01：资源不可读场景——验证导出不会把缺层结果当作成功。
  if (scenario === 'export-missing-asset') {
    const brokenAssetId = 'playground-export-broken-asset'
    document.assets[brokenAssetId] = {
      id: brokenAssetId,
      kind: 'image',
      mimeType: 'image/png',
      source: { kind: 'data', data: 'data:image/png;base64,QUJD' },
      width: 128,
      height: 128,
    } as never
    document.layers['playground-export-broken-layer'] = {
      id: 'playground-export-broken-layer',
      type: 'image',
      name: 'Export · unreadable asset',
      parentId: null,
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'source-over',
      size: { width: 128, height: 128 },
      transform: { x: 320, y: 240, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
      assetId: brokenAssetId,
    } as never
    document.rootLayerIds = [...document.rootLayerIds, 'playground-export-broken-layer']
    return
  }
  if (scenario === 'wand-mask' || scenario === 'wand-blend') {
    addWandComposeFixture(document, scenario)
    return
  }
  if (scenario === 'wand-vector-mask' || scenario === 'wand-vector-mask-inverted') {
    addWandVectorMaskFixture(document, scenario === 'wand-vector-mask-inverted')
    return
  }
  if (scenario === 'wand-group-mask-shape' || scenario === 'wand-group-mask-text') {
    addWandGroupMaskChildFixture(document, scenario)
    return
  }
  if (scenario === 'wand-stroke-mask') {
    addWandStrokeMaskFixture(document)
    return
  }
  if (scenario === 'wand-group-offset-image' || scenario === 'wand-group-offset-shape') {
    addWandGroupOffsetFixture(document, scenario)
    return
  }
  if (scenario === 'wand-scaled-stroke' || scenario === 'wand-scaled-stroke-mask') {
    addWandScaledStrokeFixture(document, scenario === 'wand-scaled-stroke-mask')
    return
  }
  if (scenario === 'wand-chain-scaled-group' || scenario === 'wand-chain-nested-outer'
    || scenario === 'wand-chain-nested-inner' || scenario === 'wand-chain-overflow') {
    addWandChainFixture(document, scenario)
    return
  }
  if (scenario === 'wand-rotated-layer' || scenario === 'wand-rotated-group' || scenario === 'wand-rotated-group-30') {
    addWandRotatedFixture(document, scenario)
    return
  }
  if (scenario === 'wand-group' || scenario === 'wand-shape' || scenario === 'wand-text' || scenario === 'wand-composite'
    || scenario === 'wand-shape-mask' || scenario === 'wand-text-mask') {
    addWandFullCompositeFixture(document, scenario)
    return
  }
  // E5-PNGTRIM-01：透明边框 fixture（无蒙版，便于直接 trim）。
  if (scenario === 'trim-alpha-border') {
    const asset = {
      id: 'playground-trim-source',
      kind: 'image' as const,
      mimeType: 'image/svg+xml',
      source: { kind: 'data' as const, data: trimAlphaBorderSource },
      width: 120,
      height: 100,
    }
    document.assets = { [asset.id]: asset }
    document.layers = {
      'playground-trim-layer': {
        id: 'playground-trim-layer',
        type: 'image',
        name: 'Trim · alpha border',
        parentId: null,
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'source-over',
        size: { width: 120, height: 100 },
        transform: { x: 200, y: 150, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
        assetId: asset.id,
      },
    }
    document.rootLayerIds = ['playground-trim-layer']
    return
  }
  // E5-PNGMETA-01：PNG 元信息场景（tEXt+gAMA+pHYs；无蒙版，可 Trim 验证保留）。
  if (scenario === 'png-metadata' || scenario === 'png-metadata-bad-crc') {
    const badCrc = scenario === 'png-metadata-bad-crc'
    const asset = {
      id: 'playground-png-metadata-source',
      kind: 'image' as const,
      mimeType: 'image/png',
      source: { kind: 'data' as const, data: badCrc ? pngMetadataBadCrcSource : pngMetadataSource },
      width: 120,
      height: 100,
    }
    document.assets = { [asset.id]: asset }
    document.layers = {
      'playground-png-metadata-layer': {
        id: 'playground-png-metadata-layer',
        type: 'image',
        name: badCrc ? 'PNG metadata · bad CRC' : 'PNG metadata',
        parentId: null,
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'source-over',
        size: { width: 120, height: 100 },
        transform: { x: 200, y: 150, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
        assetId: asset.id,
      },
    }
    document.rootLayerIds = ['playground-png-metadata-layer']
    return
  }
  // E5-METADATA-02：PNG eXIf（有效/截断）场景，透明边框便于同时验证 Trim 保留 eXIf。
  if (scenario === 'exif-metadata' || scenario === 'exif-metadata-bad') {
    const badExif = scenario === 'exif-metadata-bad'
    const asset = {
      id: 'playground-exif-source',
      kind: 'image' as const,
      mimeType: 'image/png',
      source: { kind: 'data' as const, data: badExif ? exifMetadataBadSource : exifMetadataSource },
      width: 120,
      height: 100,
    }
    document.assets = { [asset.id]: asset }
    document.layers = {
      'playground-exif-layer': {
        id: 'playground-exif-layer',
        type: 'image',
        name: badExif ? 'Exif · invalid TIFF' : 'Exif · PNG eXIf',
        parentId: null,
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'source-over',
        size: { width: 120, height: 100 },
        transform: { x: 200, y: 150, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
        assetId: asset.id,
      },
    }
    document.rootLayerIds = ['playground-exif-layer']
    return
  }
  // E6-APNG-01：3 帧 APNG fixture（默认图 = 首帧；第二/三帧使用 fdAT）。
  if (scenario === 'apng-info' || scenario === 'apng-noop') {
    const noop = scenario === 'apng-noop'
    const asset = {
      id: 'playground-apng-source',
      kind: 'image' as const,
      mimeType: 'image/png',
      source: { kind: 'data' as const, data: noop ? apngNoopSource : apngInfoSource },
      width: 80,
      height: 60,
    }
    document.assets = { [asset.id]: asset }
    document.layers = {
      'playground-apng-layer': {
        id: 'playground-apng-layer',
        type: 'image',
        name: noop ? 'APNG · noop' : 'APNG · frames',
        parentId: null,
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'source-over',
        size: { width: 80, height: 60 },
        transform: { x: 200, y: 150, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
        assetId: asset.id,
      },
    }
    document.rootLayerIds = ['playground-apng-layer']
    return
  }
  if (scenario === 'clipping-base') {
    const baseAsset = { id: 'playground-clipping-base', kind: 'image' as const, mimeType: 'image/svg+xml', source: { kind: 'data' as const, data: clippingBaseSource }, width: 960, height: 640 }
    const topAsset = { id: 'playground-clipping-top', kind: 'image' as const, mimeType: 'image/svg+xml', source: { kind: 'data' as const, data: clippingTopSource }, width: 960, height: 640 }
    const baseLayer = {
      id: 'playground-clipping-base-layer', type: 'image' as const, name: 'Clipping base · blue square', parentId: null,
      visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const,
      size: { width: 960, height: 640 }, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0, y: 0 } },
      assetId: baseAsset.id,
    }
    const topLayer = {
      id: 'playground-clipping-top-layer', type: 'image' as const, name: 'Clipped · red fill', parentId: null,
      visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const,
      size: { width: 960, height: 640 }, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0, y: 0 } },
      assetId: topAsset.id,
      clipping: { enabled: true, baseLayerId: baseLayer.id },
    }
    document.canvas = { ...document.canvas, width: 960, height: 640, background: { kind: 'solid', color: '#ffffff' } }
    document.assets = { [baseAsset.id]: baseAsset, [topAsset.id]: topAsset }
    document.layers = { [baseLayer.id]: baseLayer, [topLayer.id]: topLayer }
    document.rootLayerIds = [baseLayer.id, topLayer.id]
    return
  }
    if (scenario === 'clipping-raster') {
    const transform0 = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0, y: 0 } }
    const baseShape = {
      id: 'playground-clip-base-shape', type: 'shape' as const, shape: 'rectangle' as const, name: 'Base shape · blue square',
      parentId: 'playground-clip-base-group', visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const,
      size: { width: 320, height: 320 }, transform: { ...transform0, x: 320, y: 160 }, fill: { kind: 'solid' as const, color: '#2060e0' },
    }
    const baseGroup = {
      id: 'playground-clip-base-group', type: 'group' as const, name: 'Clipping base · group', parentId: null,
      visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const,
      size: { width: 960, height: 640 }, transform: transform0, childIds: [baseShape.id],
    }
    const clippedShape = {
      id: 'playground-clip-shape', type: 'shape' as const, shape: 'rectangle' as const, name: 'Clipped shape · red',
      parentId: null, visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const,
      size: { width: 300, height: 200 }, transform: { ...transform0, x: 100, y: 100 }, fill: { kind: 'solid' as const, color: '#e02020' },
      clipping: { enabled: true, baseLayerId: baseGroup.id },
    }
    const clippedText = {
      id: 'playground-clip-text', type: 'text' as const, name: 'Clipped text · RASTER',
      parentId: null, visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const,
      size: { width: 400, height: 80 }, transform: { ...transform0, x: 100, y: 300 }, text: 'RASTER', fontFamily: 'sans-serif', fontSize: 64, align: 'left' as const,
      fill: { kind: 'solid' as const, color: '#f0d020' }, clipping: { enabled: true, baseLayerId: baseGroup.id },
    }
    const groupChild = {
      id: 'playground-clip-group-child', type: 'shape' as const, shape: 'rectangle' as const, name: 'Group child · green fill',
      parentId: 'playground-clip-group', visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const,
      size: { width: 960, height: 640 }, transform: transform0, fill: { kind: 'solid' as const, color: '#20a060' },
    }
    const clippedGroup = {
      id: 'playground-clip-group', type: 'group' as const, name: 'Clipped group · green bar', parentId: null,
      visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const,
      size: { width: 960, height: 640 }, transform: transform0, childIds: [groupChild.id], clipping: { enabled: true, baseLayerId: baseGroup.id },
    }
    document.canvas = { ...document.canvas, width: 960, height: 640, background: { kind: 'solid', color: '#ffffff' } }
    document.assets = {}
    document.layers = { [baseGroup.id]: baseGroup, [baseShape.id]: baseShape, [clippedShape.id]: clippedShape, [clippedText.id]: clippedText, [clippedGroup.id]: clippedGroup, [groupChild.id]: groupChild } as never
    document.rootLayerIds = [baseGroup.id, clippedGroup.id, clippedShape.id, clippedText.id]
    return
  }
  if (scenario === 'clipping-large') {
    // CLIP-EDGE-02：画布宽 5000 > CLIPPING_RASTER_MAX_DIMENSION(4096) ⇒ overlay 自动降采样
    // （几何/alpha 比例不变），而不是直接 CLIPPING_RASTER_TOO_LARGE。
    const identity = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0, y: 0 } }
    const baseShape = {
      id: 'playground-large-base-shape', type: 'shape' as const, shape: 'rectangle' as const, name: 'Large base shape · blue square',
      parentId: 'playground-large-base-group', visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const,
      size: { width: 2000, height: 600 }, transform: { ...identity, x: 1200, y: 20 }, fill: { kind: 'solid' as const, color: '#2060e0' },
    }
    const baseGroup = {
      id: 'playground-large-base-group', type: 'group' as const, name: 'Large base · group', parentId: null,
      visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const,
      size: { width: 5000, height: 640 }, transform: identity, childIds: [baseShape.id],
    }
    const clippedShape = {
      id: 'playground-large-clipped-shape', type: 'shape' as const, shape: 'rectangle' as const, name: 'Large clipped shape · red',
      parentId: null, visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const,
      size: { width: 1200, height: 400 }, transform: { ...identity, x: 1000, y: 100 }, fill: { kind: 'solid' as const, color: '#e02020' },
      clipping: { enabled: true, baseLayerId: baseGroup.id },
    }
    document.canvas = { ...document.canvas, width: 5000, height: 640, background: { kind: 'solid' as const, color: '#ffffff' } }
    document.assets = {}
    document.layers = { [baseGroup.id]: baseGroup, [baseShape.id]: baseShape, [clippedShape.id]: clippedShape } as never
    document.rootLayerIds = [baseGroup.id, clippedShape.id]
    return
  }
  if (scenario === 'clipping-nested') {
    // CLIP-EDGE-02：clipped 层位于**带 scale/rotation 的父组**内。overlay 是文档空间烘焙的纹理，
    // 因此它的几何必须与导出完全一致（父组变换只应通过文档矩阵参与烘焙，不得在 overlay 上再作用一次）。
    const identity = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0, y: 0 } }
    const baseShape = {
      id: 'playground-nested-base-shape', type: 'shape' as const, shape: 'rectangle' as const, name: 'Nested base shape · blue square',
      parentId: 'playground-nested-base-group', visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const,
      size: { width: 360, height: 360 }, transform: { ...identity, x: 280, y: 140 }, fill: { kind: 'solid' as const, color: '#2060e0' },
    }
    const baseGroup = {
      id: 'playground-nested-base-group', type: 'group' as const, name: 'Nested base · group', parentId: null,
      visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const,
      size: { width: 960, height: 640 }, transform: identity, childIds: [baseShape.id],
    }
    // 父组：绕 (0,0) 旋转 12° + 缩放 1.25（非平移父组）。
    const outer = {
      id: 'playground-nested-outer', type: 'group' as const, name: 'Nested outer group · rot12 scale1.25', parentId: null,
      visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const,
      size: { width: 960, height: 640 },
      transform: { ...identity, x: 120, y: 80, scaleX: 1.25, scaleY: 1.25, rotation: 12 },
      childIds: ['playground-nested-clipped-shape', 'playground-nested-clipped-text'],
    }
    const clippedShape = {
      id: 'playground-nested-clipped-shape', type: 'shape' as const, shape: 'rectangle' as const, name: 'Nested clipped shape · red',
      parentId: outer.id, visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const,
      size: { width: 320, height: 220 }, transform: { ...identity, x: 260, y: 180 }, fill: { kind: 'solid' as const, color: '#e02020' },
      clipping: { enabled: true, baseLayerId: baseGroup.id },
    }
    const clippedText = {
      id: 'playground-nested-clipped-text', type: 'text' as const, name: 'Nested clipped text · RASTER',
      parentId: outer.id, visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const,
      size: { width: 320, height: 72 }, transform: { ...identity, x: 300, y: 420 }, text: 'RASTER', fontFamily: 'sans-serif', fontSize: 56, align: 'left' as const,
      fill: { kind: 'solid' as const, color: '#f0d020' }, clipping: { enabled: true, baseLayerId: baseGroup.id },
    }
    document.canvas = { ...document.canvas, width: 960, height: 640, background: { kind: 'solid' as const, color: '#ffffff' } }
    document.assets = {}
    document.layers = { [baseGroup.id]: baseGroup, [baseShape.id]: baseShape, [outer.id]: outer, [clippedShape.id]: clippedShape, [clippedText.id]: clippedText } as never
    document.rootLayerIds = [baseGroup.id, outer.id]
    return
  }
  const source = playgroundScenarios.find((item) => item.id === scenario) ?? playgroundScenarios[0]!
  // CUT-04：2048×2048 大图场景（其余场景沿用 960×640）。
  const isLarge = scenario === 'wand-large'
  const imageWidth = isLarge ? 2048 : 960
  const imageHeight = isLarge ? 2048 : 640
  if (isLarge) {
    document.canvas = { ...document.canvas, width: imageWidth, height: imageHeight }
  }
  const imageAsset = {
    id: 'playground-source-image',
    kind: 'image' as const,
    mimeType: 'image/svg+xml',
    source: { kind: 'data' as const, data: source.sourcePreview },
    width: imageWidth,
    height: imageHeight,
  }
  const maskAsset = {
    id: 'playground-source-mask',
    kind: 'image' as const,
    mimeType: 'image/svg+xml',
    source: { kind: 'data' as const, data: source.maskPreview },
    width: imageWidth,
    height: imageHeight,
  }
  // 真实创建流程会给 pristine original 分配**独立**的资产 id
  // （`createAddRasterMaskPatches` / `createAttachRasterMaskPatches` 都写 `<maskId>-original`）。
  // 实验室 fixture 必须保持同样的形状：一旦 `originalAssetId === assetId`，restore 画笔就会
  // 退化成恒等变换（“原图”被 erase 原地改写），而且会出现真实文档里不可能的形状——
  // 历史上它让 Masks 面板的 Remove 抛过 `Cannot remove missing path`。
  // 见 `findFixtureContractViolations()` 的守卫。
  const maskOriginalAsset = {
    ...maskAsset,
    id: 'playground-source-mask-original',
  }
  const layer = {
    id: 'playground-subject',
    type: 'image' as const,
    name: 'Subject · playground fixture',
    parentId: null,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'source-over' as const,
    size: { width: imageWidth, height: imageHeight },
    transform: isLarge
      ? { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }
      : { x: 160, y: 40, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
    assetId: imageAsset.id,
    mask: {
      id: 'playground-mask',
      assetId: maskAsset.id,
      originalAssetId: maskOriginalAsset.id,
      inverted: false,
      linked: true,
      enabled: true,
      origin: 'human' as const,
      revision: { id: 'playground-mask-revision', origin: 'human' as const, sourceRevision: 'playground-fixture' },
    },
  }
  document.assets = {
    [imageAsset.id]: imageAsset,
    [maskAsset.id]: maskAsset,
    [maskOriginalAsset.id]: maskOriginalAsset,
  }
  document.layers = { [layer.id]: layer }
  document.rootLayerIds = [layer.id]
  if (scenario === 'local-warp') {
    // WARP-02：默认 fixture 是 **SVG** 源，而局部网格变形需要可逐像素重采样的位图，
    // 入口会显式拒绝 SVG（不隐式栅格化）。这里把源资产换成真 PNG，并去掉 mask
    // ——本场景只验收"网格变形 + 一笔 History"，不带 Mask 语义。
    const pngAsset = {
      ...imageAsset,
      mimeType: 'image/png',
      source: { kind: 'data' as const, data: localWarpSource },
      // 资产尺寸必须等于 PNG 的真实像素尺寸（160x120），Warp 网格即铺满该空间。
      width: 160,
      height: 120,
    }
    document.assets = { [imageAsset.id]: pngAsset }
    // 图层 size 必须与**资产**像素尺寸一致：Warp 网格铺满资产像素空间，
    // 若图层被缩放到别的尺寸，预览与 Rust 采样之间就要额外换算，容易错位。
    document.layers = {
      [layer.id]: {
        ...layer,
        name: 'Subject · local warp',
        mask: undefined,
        size: { width: 160, height: 120 },
        transform: { x: 160, y: 60, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
      },
    }
    document.rootLayerIds = [layer.id]
    return
  }
  if (scenario === 'magic-brush' || scenario === 'edge-refine') {
    // CUT-06-MB-MVP：软边 PNG Mask。
    //
    // 历史上这里内联的 base64 **是坏的**：解码后 99.8% 的像素 alpha=0，唯一不透明区域
    // 是顶部 1 像素高的横条。它被当成"软边 Mask"使用，实际是"几乎全透明"——
    // 合成后硬切边界看起来像竖线，这正是 EDGE-FIXTURE-01 记录的现象。
    //
    // 现在程序化生成，几何刻意与验收用例对齐：
    // - **外圈保持纯黑（删除）**：`OUTSIDE` 取样点位于此，必须是稳定值，
    //   否则"ROI 外像素不变"的断言会因 mask 本身有梯度而失效；
    // - 中间是一条**软边过渡带**，笔刷 ROI 落在其中，才有可改变的空间；
    // - 中心为实心白（保留）。
    const maskUrl = createPngDataUrl(960, 640, (data) => {
      // 实心保留区：**刻意让软边过渡带穿过验收 ROI (410–460, 330–380)**，
      // 否则笔刷落在纯白区里没有任何可改变的像素，用例会假失败。
      const solid = { x0: 440, y0: 350, x1: 660, y1: 460 }
      // 软边过渡带的宽度（像素）。
      const feather = 60
      for (let y = 0; y < 640; y += 1) {
        for (let x = 0; x < 960; x += 1) {
          const offset = (y * 960 + x) * 4
          // 到实心区的"外部距离"：0 = 实心区边界上，feather = 完全在外部。
          const dx = Math.max(solid.x0 - x, x - solid.x1, 0)
          const dy = Math.max(solid.y0 - y, y - solid.y1, 0)
          const distance = Math.hypot(dx, dy)
          // 实心区内部为 1，过渡带线性降到 0，其余保持 0（纯黑，稳定不变）。
          const value = distance <= 0 ? 1 : Math.max(0, 1 - distance / feather)
          const level = Math.round(value * 255)
          data[offset] = level
          data[offset + 1] = level
          data[offset + 2] = level
          data[offset + 3] = 255
        }
      }
    })
    document.assets = {
      ...document.assets,
      [maskAsset.id]: { ...maskAsset, mimeType: 'image/png', source: { kind: 'data', data: maskUrl } },
      [maskOriginalAsset.id]: { ...maskOriginalAsset, mimeType: 'image/png', source: { kind: 'data', data: maskUrl } },
    }
  }
  // FIX-WAND-FULL-COMPOSITE 性能场景：2048² 上再叠一层组（含组内图像）与文本，
  // 保证 All Layers 完整合成仍按 8ms 时间片执行（E2E 断言 chunks/心跳）。
  if (isLarge) {
    const group = {
      ...layer,
      id: 'playground-wand-large-group',
      name: 'Wand · large group',
      type: 'group' as const,
      childIds: [layer.id],
      parentId: null,
      mask: undefined,
      transform: { ...layer.transform },
    }
    delete (group as { assetId?: string }).assetId
    const text: TextLayer = {
      id: 'playground-wand-large-text',
      type: 'text',
      name: 'Wand · large text',
      parentId: null,
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'source-over',
      size: { width: 900, height: 160 },
      transform: { x: 400, y: 900, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0, y: 0 } },
      text: 'COMPOSITE 2048',
      fontFamily: 'sans-serif',
      fontSize: 96,
      align: 'left',
      fill: { kind: 'solid', color: '#202020' },
    }
    document.layers[layer.id] = { ...layer, parentId: group.id } as never
    document.layers[group.id] = group as never
    document.layers[text.id] = text
    document.rootLayerIds = [group.id, text.id]
  }
  // 旋转图层场景：Marquee 选区必须被显式拒绝（冻结契约不支持旋转/斜切映射）。
  if (scenario === 'selection-unsupported') {
    document.layers[layer.id] = { ...layer, transform: { ...layer.transform, rotation: 15 } }
  }
  // 无蒙版场景：去掉图层蒙版，供 Selection→Mask 写入蒙版的用例使用。
  if (scenario === 'selection-no-mask') {
    const { mask: _mask, ...layerWithoutMask } = layer
    document.layers[layer.id] = layerWithoutMask
    delete document.assets[maskAsset.id]
    delete document.assets[maskOriginalAsset.id]
  }
  // 双图像图层场景：第二个图像图层（缩放 0.6、独立位置）用于验证"切层必须换 draft 目标"。
  if (scenario === 'selection-two-images') {
    const secondary = {
      ...layer,
      id: 'playground-subject-secondary',
      name: 'Subject · secondary',
      transform: { ...layer.transform, x: 460, y: 120, scaleX: 0.6, scaleY: 0.6 },
    }
    document.layers[secondary.id] = secondary
    document.rootLayerIds = [layer.id, secondary.id]
  }
  // 魔棒多层场景：同色下层（铺满）+ 缩小并水平翻转的上层 ⇒
  // This Layer（只合成目标层）与 All Layers（合成可见文档）的命中范围不同。
  if (scenario === 'wand-layers') {
    // FIX-WAND-COMPOSE：合成现在会应用图层 mask；本场景只验证"多层变换 + This/All Layers"
    // 的合成顺序，mask 会改变命中的像素集，因此这里显式去掉 fixture 自带的蒙版
    //（mask 语义由 wand-mask 场景单独覆盖）。既有断言保持原样。
    const { mask: _bottomMask, ...bottom } = layer
    delete document.assets[maskAsset.id]
    delete document.assets[maskOriginalAsset.id]
    const upper = {
      ...bottom,
      id: 'playground-wand-upper',
      name: 'Wand · upper',
      transform: { ...bottom.transform, x: 300, y: 200, scaleX: 0.25, scaleY: 0.25, flipX: true },
    }
    document.layers[bottom.id] = bottom
    document.layers[upper.id] = upper
    document.rootLayerIds = [bottom.id, upper.id]
  }
  // 多层重叠场景：再叠一个半透明矩形层，用于验证"切层后选区 draft 目标切换"。
  if (scenario === 'selection-layers') {
    const overlay: ShapeLayer = {
      id: 'playground-selection-overlay-layer',
      type: 'shape',
      shape: 'rectangle',
      name: 'Overlay block',
      parentId: null,
      visible: true,
      locked: false,
      opacity: 0.6,
      blendMode: 'source-over',
      size: { width: 420, height: 260 },
      transform: { x: 420, y: 240, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
      fill: { kind: 'solid', color: '#4c8bf5' },
    }
    document.layers[overlay.id] = overlay
    document.rootLayerIds = [layer.id, overlay.id]
  }
}

/**
 * FIX-WAND-COMPOSE fixtures：用真实图层 mask / blendMode 构造"画面 ≠ 单层原始色"的场景。
 * 两个图层都位于文档 (160,40)、尺寸 960×640（transform 恒等），便于 E2E 用文档坐标断言 bbox。
 */
function addWandComposeFixture(document: EditorDocument, scenario: 'wand-mask' | 'wand-blend'): void {
  const transform = {
    x: 160, y: 40, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0,
    flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 },
  }
  const makeImageAsset = (id: string, data: string, width: number, height: number) => ({
    id,
    kind: 'image' as const,
    mimeType: 'image/svg+xml',
    source: { kind: 'data' as const, data },
    width,
    height,
  })
  const bottomAsset = makeImageAsset(
    'wand-compose-bottom',
    scenario === 'wand-mask' ? wandMaskBottomSource : wandBlendBottomSource,
    960,
    640,
  )
  const topAsset = makeImageAsset(
    'wand-compose-top',
    scenario === 'wand-mask' ? wandMaskTopSource : wandBlendTopSource,
    scenario === 'wand-mask' ? 960 : 480,
    scenario === 'wand-mask' ? 640 : 320,
  )
  const bottomLayer = {
    id: 'wand-compose-bottom',
    type: 'image' as const,
    name: 'Wand · bottom',
    parentId: null,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'source-over' as const,
    size: { width: 960, height: 640 },
    transform: { ...transform },
    assetId: bottomAsset.id,
  }
  const topLayer = {
    id: 'wand-compose-top',
    type: 'image' as const,
    name: 'Wand · top',
    parentId: null,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: scenario === 'wand-blend' ? ('multiply' as const) : ('source-over' as const),
    size: scenario === 'wand-mask' ? { width: 960, height: 640 } : { width: 480, height: 320 },
    transform: scenario === 'wand-mask' ? { ...transform } : { ...transform, x: 160, y: 120 },
    assetId: topAsset.id,
    ...(scenario === 'wand-mask'
      ? {
          mask: {
            id: 'wand-compose-mask',
            assetId: 'wand-compose-mask-asset',
            originalAssetId: 'wand-compose-mask-original',
            inverted: false,
            linked: true,
            enabled: true,
            origin: 'human' as const,
            revision: { id: 'wand-compose-mask-revision', origin: 'human' as const, sourceRevision: 'playground-fixture' },
          },
        }
      : {}),
  }
  document.assets = { [bottomAsset.id]: bottomAsset, [topAsset.id]: topAsset }
  if (scenario === 'wand-mask') {
    const maskAsset = makeImageAsset('wand-compose-mask-asset', wandMaskMaskSource, 960, 640)
    document.assets[maskAsset.id] = maskAsset
    document.assets['wand-compose-mask-original'] = { ...maskAsset, id: 'wand-compose-mask-original' }
  }
  document.layers = { [bottomLayer.id]: bottomLayer, [topLayer.id]: topLayer }
  document.rootLayerIds = [bottomLayer.id, topLayer.id]
}

/**
 * FIX-WAND-VECTOR-MASK：图像层 + 形状层作为 `mask.sourceLayerId`（矢量蒙版）。
 * 形状层 `visible:false`（不参与画面绘制，只作为蒙版投影源）；蒙版几何与 raster 版一致：
 * 资产 x∈[0,240)、y 全高 ⇒ 文档 x∈[280,520)。
 */
function addWandVectorMaskFixture(document: EditorDocument, inverted: boolean): void {
  const transform = {
    x: 160, y: 40, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0,
    flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 },
  }
  const makeImageAsset = (id: string, data: string) => ({
    id,
    kind: 'image' as const,
    mimeType: 'image/svg+xml',
    source: { kind: 'data' as const, data },
    width: 960,
    height: 640,
  })
  const bottomAsset = makeImageAsset('wand-vector-bottom', wandMaskBottomSource)
  const topAsset = makeImageAsset('wand-vector-top', wandMaskTopSource)
  const bottomLayer = {
    id: 'wand-vector-bottom',
    type: 'image' as const,
    name: 'Wand · vector bottom',
    parentId: null,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'source-over' as const,
    size: { width: 960, height: 640 },
    transform: { ...transform },
    assetId: bottomAsset.id,
  }
  const topLayer = {
    id: 'wand-vector-top',
    type: 'image' as const,
    name: 'Wand · vector top',
    parentId: null,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'source-over' as const,
    size: { width: 960, height: 640 },
    transform: { ...transform },
    assetId: topAsset.id,
    mask: {
      id: 'wand-vector-mask',
      sourceLayerId: 'wand-vector-mask-shape',
      inverted,
      linked: true,
      enabled: true,
      origin: 'human' as const,
      revision: { id: 'wand-vector-mask-revision', origin: 'human' as const, sourceRevision: 'playground-fixture' },
    },
  }
  const maskShape: ShapeLayer = {
    id: 'wand-vector-mask-shape',
    type: 'shape',
    shape: 'rectangle',
    name: 'Wand · vector mask source',
    parentId: null,
    // 形状只作为矢量蒙版投影源，不参与画面绘制（否则白色矩形会盖住被遮图像）。
    visible: false,
    locked: false,
    opacity: 1,
    blendMode: 'source-over',
    size: { width: 240, height: 640 },
    transform: { x: 280, y: 40, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
    fill: { kind: 'solid', color: '#ffffff' },
  }
  document.assets = { [bottomAsset.id]: bottomAsset, [topAsset.id]: topAsset }
  document.layers = { [bottomLayer.id]: bottomLayer, [topLayer.id]: topLayer, [maskShape.id]: maskShape }
  document.rootLayerIds = [bottomLayer.id, topLayer.id, maskShape.id]
}

/**
 * FIX-WAND-FULL-COMPOSITE fixtures：组（含嵌套/组 mask/继承蒙版）、shape、text 与
 * 完整可见合成。所有图层都位于文档 (160,40) 或明确的文档坐标，便于 E2E/像素对拍断言。
 * - 底色：整幅红 #e02020（960×640）。
 * - 组：外层组带栅格 mask（白条资产 x=120..360 ⇒ 文档 x=280..520），内层组里放绿图，
 *   验证组递归 + 继承蒙版 + 组内图像。
 * - shape：蓝色圆角矩形（文档 620,120,200,120）。
 * - text：深色 "WAND"（文档 150,560,420,80, 64px）。
 */
/** FIX-PIVOT-PARITY：旋转图层 / 旋转组（含 shape 子层 + 栅格组蒙版）对拍夹具。 */
function addWandRotatedFixture(
  document: EditorDocument,
  scenario: 'wand-rotated-layer' | 'wand-rotated-group' | 'wand-rotated-group-30',
): void {
  const transform = { x: 160, y: 40, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }
  const makeImageAsset = (id: string, data: string, width = 960, height = 640) => ({
    id, kind: 'image' as const, mimeType: 'image/svg+xml', source: { kind: 'data' as const, data }, width, height,
  })
  const bottomAsset = makeImageAsset('wand-rot-bottom', wandMaskBottomSource)
  document.assets = { [bottomAsset.id]: bottomAsset } as never
  document.layers = {
    'wand-rot-bottom': {
      id: 'wand-rot-bottom', type: 'image', name: 'Wand · bottom', parentId: null, visible: true, locked: false,
      opacity: 1, blendMode: 'source-over', size: { width: 960, height: 640 }, transform: { ...transform }, assetId: bottomAsset.id,
    } as never,
  }
  document.rootLayerIds = ['wand-rot-bottom']
  if (scenario === 'wand-rotated-layer') {
    document.layers['wand-rot-shape'] = {
      id: 'wand-rot-shape', type: 'shape', shape: 'rectangle', name: 'Wand · rotated layer', parentId: null,
      visible: true, locked: false, opacity: 1, blendMode: 'source-over', size: { width: 400, height: 200 },
      transform: { ...transform, x: 300, y: 200, rotation: 15 }, radius: 0, fill: { kind: 'solid', color: '#2050e0' },
    } as never
    document.rootLayerIds.push('wand-rot-shape')
    return
  }
  const rotation = scenario === 'wand-rotated-group' ? 15 : 30
  const bandMask = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="960" height="640"><rect width="100%" height="100%" fill="black"/><rect x="200" y="0" width="360" height="640" fill="white"/></svg>')}`
  document.assets['wand-rot-mask'] = makeImageAsset('wand-rot-mask', bandMask)
  const group = {
    id: 'wand-rot-group', type: 'group' as const, name: `Wand · rotated group ${rotation}`, parentId: null,
    visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const, size: { width: 960, height: 640 },
    transform: { ...transform, rotation }, childIds: ['wand-rot-child'],
    mask: {
      id: 'wand-rot-mask-ref', assetId: 'wand-rot-mask', inverted: false, linked: true, enabled: true,
      origin: 'human' as const, revision: { id: 'wand-rot-mask-revision', origin: 'human' as const, sourceRevision: 'playground-fixture' },
    },
  }
  const child = {
    id: 'wand-rot-child', type: 'shape' as const, shape: 'rectangle' as const, name: 'Wand · rotated shape child',
    parentId: group.id, visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const,
    size: { width: 300, height: 200 }, transform: { ...transform, x: 500, y: 300 }, radius: 0,
    fill: { kind: 'solid' as const, color: '#2050e0' },
  }
  document.layers[group.id] = group as never
  document.layers[child.id] = child as never
  document.rootLayerIds.push(group.id)
}

/** FIX-MASK-CHAIN：变换链/嵌套组/越界语义的验收夹具。 */
function addWandChainFixture(
  document: EditorDocument,
  scenario: 'wand-chain-scaled-group' | 'wand-chain-nested-outer' | 'wand-chain-nested-inner' | 'wand-chain-overflow',
): void {
  const transform = { x: 160, y: 40, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }
  const makeImageAsset = (id: string, data: string, width = 960, height = 640) => ({
    id, kind: 'image' as const, mimeType: 'image/svg+xml', source: { kind: 'data' as const, data }, width, height,
  })
  const bottomAsset = makeImageAsset('wand-chain-bottom', wandMaskBottomSource)
  const bandMask = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="960" height="640"><rect width="100%" height="100%" fill="black"/><rect x="200" y="0" width="360" height="640" fill="white"/></svg>')}`
  const allWhiteMask = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="100%" height="100%" fill="white"/></svg>')}`
  const imageBandMask = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="960" height="640"><rect width="100%" height="100%" fill="black"/><rect x="200" y="0" width="360" height="640" fill="white"/></svg>')}`
  const greenData = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200"><rect width="600" height="200" fill="#20b060"/></svg>')}`
  document.assets = { [bottomAsset.id]: bottomAsset } as never
  document.layers = {
    'wand-chain-bottom': {
      id: 'wand-chain-bottom', type: 'image', name: 'Wand · bottom', parentId: null, visible: true, locked: false,
      opacity: 1, blendMode: 'source-over', size: { width: 960, height: 640 }, transform: { ...transform }, assetId: bottomAsset.id,
    } as never,
  }
  document.rootLayerIds = ['wand-chain-bottom']
  const maskRef = (id: string, assetId: string, inverted = false) => ({
    id, assetId, inverted, linked: true, enabled: true, origin: 'human' as const,
    revision: { id: `${id}-revision`, origin: 'human' as const, sourceRevision: 'playground-fixture' },
  })
  if (scenario === 'wand-chain-overflow') {
    document.assets['wand-chain-overflow-mask'] = makeImageAsset('wand-chain-overflow-mask', allWhiteMask, 400, 300)
    document.assets['wand-chain-overflow-child'] = makeImageAsset('wand-chain-overflow-child', greenData, 600, 200)
    const group = {
      id: 'wand-chain-overflow-group', type: 'group' as const, name: 'Wand · overflow group', parentId: null,
      visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const, size: { width: 400, height: 300 },
      transform: { ...transform, x: 300, y: 200 }, childIds: ['wand-chain-overflow-child'],
      mask: maskRef('wand-chain-overflow-mask-ref', 'wand-chain-overflow-mask'),
    }
    const child = {
      id: 'wand-chain-overflow-child', type: 'image' as const, name: 'Wand · overflow child', parentId: group.id,
      visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const, size: { width: 600, height: 200 },
      transform: { ...transform, x: 300, y: 200 }, assetId: 'wand-chain-overflow-child',
    }
    document.layers[group.id] = group as never
    document.layers[child.id] = child as never
    document.rootLayerIds.push(group.id)
    return
  }
  document.assets['wand-chain-band-mask'] = makeImageAsset('wand-chain-band-mask', bandMask)
  const childShape = (parentId: string) => ({
    id: 'wand-chain-child', type: 'shape' as const, shape: 'rectangle' as const, name: 'Wand · chain child', parentId,
    visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const, size: { width: 400, height: 100 },
    transform: { ...transform, x: 450, y: 280 }, radius: 0, fill: { kind: 'solid' as const, color: '#2050e0' },
  })
  if (scenario === 'wand-chain-scaled-group') {
    const group = {
      id: 'wand-chain-outer', type: 'group' as const, name: 'Wand · scaled group', parentId: null,
      visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const, size: { width: 960, height: 640 },
      transform: { ...transform, scaleX: 1.5, scaleY: 1.5 }, childIds: ['wand-chain-child'],
      mask: maskRef('wand-chain-band-mask-ref', 'wand-chain-band-mask'),
    }
    const childTexture = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120"><rect width="200" height="120" fill="#20b060"/></svg>')}`
    document.assets['wand-chain-texture'] = makeImageAsset('wand-chain-texture', childTexture, 200, 120)
    const child = {
      id: 'wand-chain-child', type: 'image' as const, name: 'Wand · chain image child', parentId: group.id,
      visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const, size: { width: 200, height: 120 },
      transform: { ...transform, x: 500, y: 300 }, assetId: 'wand-chain-texture',
    }
    document.layers[group.id] = group as never
    document.layers[child.id] = child as never
    document.rootLayerIds.push(group.id)
    return
  }
  // nested：外层/内层各挂一次蒙版；inner group 带偏移，child 跨过蒙版边界。
  const nestedChild = childShape('wand-chain-inner')
  const outer = {
    id: 'wand-chain-outer', type: 'group' as const, name: 'Wand · outer group', parentId: null,
    visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const, size: { width: 960, height: 640 },
    transform: { ...transform }, childIds: ['wand-chain-inner'],
    ...(scenario === 'wand-chain-nested-outer' ? { mask: maskRef('wand-chain-band-mask-ref', 'wand-chain-band-mask') } : {}),
  }
  const inner = {
    id: 'wand-chain-inner', type: 'group' as const, name: 'Wand · inner group', parentId: outer.id,
    visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const, size: { width: 400, height: 300 },
    transform: { ...transform, x: 400, y: 250 }, childIds: [nestedChild.id],
    ...(scenario === 'wand-chain-nested-inner'
      ? {
          mask: {
            id: 'wand-chain-inner-mask-ref', assetId: 'wand-chain-inner-mask', inverted: false, linked: true, enabled: true,
            origin: 'human' as const, revision: { id: 'wand-chain-inner-mask-revision', origin: 'human' as const, sourceRevision: 'playground-fixture' },
          },
        }
      : {}),
  }
  document.assets['wand-chain-inner-mask'] = makeImageAsset('wand-chain-inner-mask', `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="100%" height="100%" fill="black"/><rect x="80" y="0" width="220" height="300" fill="white"/></svg>')}`, 400, 300)
  void imageBandMask
  document.layers[outer.id] = outer as never
  document.layers[inner.id] = inner as never
  document.layers[nestedChild.id] = nestedChild as never
  document.rootLayerIds.push(outer.id)
}

/** FIX-MASK-GEOMETRY：大组 + 组栅格蒙版（竖条可见）+ 偏移且更小的子层（image/shape）。 */
function addWandGroupOffsetFixture(
  document: EditorDocument,
  scenario: 'wand-group-offset-image' | 'wand-group-offset-shape',
): void {
  const transform = { x: 160, y: 40, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }
  const makeImageAsset = (id: string, data: string, width = 960, height = 640) => ({
    id, kind: 'image' as const, mimeType: 'image/svg+xml', source: { kind: 'data' as const, data }, width, height,
  })
  // 组蒙版：组本地 x 200..560 的竖条可见（其余隐藏）。
  const bandMask = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="960" height="640"><rect width="100%" height="100%" fill="black"/><rect x="200" y="0" width="360" height="640" fill="white"/></svg>')}`
  const childData = scenario === 'wand-group-offset-image'
    ? `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="#20b060"/></svg>')}`
    : undefined
  const bottomAsset = makeImageAsset('wand-go-bottom', wandMaskBottomSource)
  const maskAsset = makeImageAsset('wand-go-mask', bandMask)
  document.assets = { [bottomAsset.id]: bottomAsset, [maskAsset.id]: maskAsset }
  if (childData) document.assets['wand-go-child'] = makeImageAsset('wand-go-child', childData, 300, 200)
  const childPosition = { ...transform, x: 500, y: 300 }
  const child = scenario === 'wand-group-offset-image'
    ? {
        id: 'wand-go-child', type: 'image' as const, name: 'Wand · offset image child', parentId: 'wand-go-group',
        visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const,
        size: { width: 300, height: 200 }, transform: childPosition, assetId: 'wand-go-child',
      }
    : {
        id: 'wand-go-child', type: 'shape' as const, shape: 'rectangle' as const, name: 'Wand · offset shape child', parentId: 'wand-go-group',
        visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const,
        size: { width: 300, height: 200 }, transform: childPosition, radius: 0, fill: { kind: 'solid' as const, color: '#2050e0' },
      }
  document.layers = {
    'wand-go-bottom': {
      id: 'wand-go-bottom', type: 'image', name: 'Wand · bottom', parentId: null, visible: true, locked: false,
      opacity: 1, blendMode: 'source-over', size: { width: 960, height: 640 }, transform: { ...transform }, assetId: bottomAsset.id,
    } as never,
  }
  const group = {
    id: 'wand-go-group', type: 'group' as const, name: 'Wand · offset group', parentId: null, visible: true, locked: false,
    opacity: 1, blendMode: 'source-over' as const, size: { width: 960, height: 640 }, transform: { ...transform },
    childIds: [child.id],
    mask: { id: 'wand-go-group-mask', assetId: maskAsset.id, inverted: false, linked: true, enabled: true, origin: 'human' as const, revision: { id: 'wand-go-mask-revision', origin: 'human' as const, sourceRevision: 'playground-fixture' } },
  }
  document.layers[group.id] = group as never
  document.layers[child.id] = child as never
  document.rootLayerIds = ['wand-go-bottom', group.id]
}

/** FIX-MASK-GEOMETRY：scaleX=2 的 shape 描边实际宽度（带/不带矢量蒙版对照）。 */
function addWandScaledStrokeFixture(document: EditorDocument, masked: boolean): void {
  const transform = { x: 160, y: 40, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }
  const makeImageAsset = (id: string, data: string) => ({
    id, kind: 'image' as const, mimeType: 'image/svg+xml', source: { kind: 'data' as const, data }, width: 960, height: 640,
  })
  const bottomAsset = makeImageAsset('wand-ss-bottom', wandMaskBottomSource)
  document.assets = { [bottomAsset.id]: bottomAsset }
  document.layers = {
    'wand-ss-bottom': {
      id: 'wand-ss-bottom', type: 'image', name: 'Wand · bottom', parentId: null, visible: true, locked: false,
      opacity: 1, blendMode: 'source-over', size: { width: 960, height: 640 }, transform: { ...transform }, assetId: bottomAsset.id,
    } as never,
    'wand-ss-shape': {
      id: 'wand-ss-shape', type: 'shape', shape: 'rectangle', name: 'Wand · scaled stroke shape', parentId: null,
      visible: true, locked: false, opacity: 1, blendMode: 'source-over', size: { width: 200, height: 120 },
      transform: { ...transform, x: 620, y: 120, scaleX: 2, scaleY: 1 }, radius: 0,
      fill: { kind: 'solid', color: '#2050e0' }, stroke: { kind: 'solid', color: '#ffcc00' }, strokeWidth: 8,
      ...(masked ? { mask: { id: 'wand-ss-mask-ref', sourceLayerId: 'wand-ss-mask', inverted: false, enabled: true } } : {}),
    } as never,
    ...(masked
      ? {
          'wand-ss-mask': {
            id: 'wand-ss-mask', type: 'shape', shape: 'rectangle', name: 'Wand · scaled stroke mask source', parentId: null,
            visible: false, locked: false, opacity: 1, blendMode: 'source-over', size: { width: 200, height: 120 },
            transform: { ...transform, x: 620, y: 120 }, fill: { kind: 'solid', color: '#ffffff' },
          } as never,
        }
      : {}),
  } as never
  document.rootLayerIds = masked ? ['wand-ss-bottom', 'wand-ss-shape', 'wand-ss-mask'] : ['wand-ss-bottom', 'wand-ss-shape']
}

/** FIX-GROUP-MASK：组蒙版继承到 shape/text 子层的验收夹具。 */
function addWandGroupMaskChildFixture(
  document: EditorDocument,
  scenario: 'wand-group-mask-shape' | 'wand-group-mask-text',
): void {
  const transform = { x: 160, y: 40, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }
  const makeImageAsset = (id: string, data: string) => ({
    id, kind: 'image' as const, mimeType: 'image/svg+xml', source: { kind: 'data' as const, data }, width: 960, height: 640,
  })
  // 组蒙版：左半白（可见）、右半黑（隐藏）。
  const halfMask = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="960" height="640"><rect width="100%" height="100%" fill="black"/><rect width="480" height="640" fill="white"/></svg>')}`
  const bottomAsset = makeImageAsset('wand-gm-bottom', wandMaskBottomSource)
  const groupMaskAsset = makeImageAsset('wand-gm-mask', halfMask)
  document.assets = { [bottomAsset.id]: bottomAsset, [groupMaskAsset.id]: groupMaskAsset }
  document.layers = {
    'wand-gm-bottom': {
      id: 'wand-gm-bottom', type: 'image', name: 'Wand · bottom', parentId: null, visible: true, locked: false,
      opacity: 1, blendMode: 'source-over', size: { width: 960, height: 640 }, transform: { ...transform }, assetId: bottomAsset.id,
    } as never,
  }
  document.rootLayerIds = ['wand-gm-bottom']
  const child = scenario === 'wand-group-mask-shape'
    ? {
        id: 'wand-gm-child', type: 'shape' as const, shape: 'rectangle' as const, name: 'Wand · masked shape child', parentId: 'wand-gm-group',
        visible: true, locked: false, opacity: 1, blendMode: 'source-over' as const, size: { width: 200, height: 120 },
        transform: { ...transform, x: 500, y: 300 }, radius: 0, fill: { kind: 'solid' as const, color: '#2050e0' },
      }
    : {
        id: 'wand-gm-child', type: 'text' as const, text: 'GROUP MASK', fontFamily: 'sans-serif', fontSize: 64, align: 'left' as const,
        name: 'Wand · masked text child', parentId: 'wand-gm-group', visible: true, locked: false, opacity: 1,
        blendMode: 'source-over' as const, size: { width: 420, height: 80 }, transform: { ...transform, x: 500, y: 300 },
        fill: { kind: 'solid' as const, color: '#101010' },
      }
  const group = {
    id: 'wand-gm-group', type: 'group' as const, name: 'Wand · masked group', parentId: null, visible: true, locked: false,
    opacity: 1, blendMode: 'source-over' as const, size: { width: 960, height: 640 }, transform: { ...transform },
    childIds: [child.id],
    mask: { id: 'wand-gm-group-mask', assetId: groupMaskAsset.id, inverted: false, linked: true, enabled: true, origin: 'human' as const, revision: { id: 'wand-gm-mask-revision', origin: 'human' as const, sourceRevision: 'playground-fixture' } },
  }
  document.layers[group.id] = group as never
  document.layers[child.id] = child as never
  document.rootLayerIds.push(group.id)
}

/** FIX-GROUP-MASK：矢量蒙版 shape 保留描边（fill+stroke），遮挡处（含描边）被裁切。 */
function addWandStrokeMaskFixture(document: EditorDocument): void {
  const transform = { x: 160, y: 40, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }
  const makeImageAsset = (id: string, data: string) => ({
    id, kind: 'image' as const, mimeType: 'image/svg+xml', source: { kind: 'data' as const, data }, width: 960, height: 640,
  })
  const bottomAsset = makeImageAsset('wand-sm-bottom', wandMaskBottomSource)
  document.assets = { [bottomAsset.id]: bottomAsset }
  document.layers = {
    'wand-sm-bottom': {
      id: 'wand-sm-bottom', type: 'image', name: 'Wand · bottom', parentId: null, visible: true, locked: false,
      opacity: 1, blendMode: 'source-over', size: { width: 960, height: 640 }, transform: { ...transform }, assetId: bottomAsset.id,
    } as never,
    'wand-sm-stroke': {
      id: 'wand-sm-stroke', type: 'shape', shape: 'rectangle', name: 'Wand · stroked shape', parentId: null,
      visible: true, locked: false, opacity: 1, blendMode: 'source-over', size: { width: 200, height: 120 },
      transform: { ...transform, x: 620, y: 120 }, radius: 24,
      fill: { kind: 'solid', color: '#2050e0' }, stroke: { kind: 'solid', color: '#ffcc00' }, strokeWidth: 10,
      mask: { id: 'wand-sm-mask-ref', sourceLayerId: 'wand-sm-mask', inverted: false, enabled: true },
    } as never,
    'wand-sm-mask': {
      id: 'wand-sm-mask', type: 'shape', shape: 'rectangle', name: 'Wand · stroke mask source', parentId: null,
      visible: false, locked: false, opacity: 1, blendMode: 'source-over', size: { width: 100, height: 120 },
      transform: { ...transform, x: 620, y: 120 }, fill: { kind: 'solid', color: '#ffffff' },
    } as never,
  }
  document.rootLayerIds = ['wand-sm-bottom', 'wand-sm-stroke', 'wand-sm-mask']
}

function addWandFullCompositeFixture(
  document: EditorDocument,
  scenario: 'wand-group' | 'wand-shape' | 'wand-text' | 'wand-composite' | 'wand-shape-mask' | 'wand-text-mask',
): void {
  const transform = {
    x: 160, y: 40, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0,
    flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 },
  }
  const makeImageAsset = (id: string, data: string) => ({
    id,
    kind: 'image' as const,
    mimeType: 'image/svg+xml',
    source: { kind: 'data' as const, data },
    width: 960,
    height: 640,
  })
  const bottomAsset = makeImageAsset('wand-full-bottom', wandMaskBottomSource)
  const greenAsset = makeImageAsset('wand-full-green', wandMaskTopSource)
  const maskAsset = makeImageAsset('wand-full-group-mask', wandMaskMaskSource)
  const bottomLayer = {
    id: 'wand-full-bottom',
    type: 'image' as const,
    name: 'Wand · bottom',
    parentId: null,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'source-over' as const,
    size: { width: 960, height: 640 },
    transform: { ...transform },
    assetId: bottomAsset.id,
  }
  document.assets = { [bottomAsset.id]: bottomAsset, [greenAsset.id]: greenAsset, [maskAsset.id]: maskAsset }
  document.layers = { [bottomLayer.id]: bottomLayer }
  document.rootLayerIds = [bottomLayer.id]

  if (scenario === 'wand-group' || scenario === 'wand-composite') {
    const outerGroup = {
      id: 'wand-full-group',
      type: 'group' as const,
      name: 'Wand · group',
      parentId: null,
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'source-over' as const,
      size: { width: 960, height: 640 },
      transform: { ...transform },
      childIds: ['wand-full-inner-group'],
      mask: {
        id: 'wand-full-group-mask',
        assetId: maskAsset.id,
        inverted: false,
        linked: true,
        enabled: true,
        origin: 'human' as const,
        revision: { id: 'wand-full-group-mask-revision', origin: 'human' as const, sourceRevision: 'playground-fixture' },
      },
    }
    const innerGroup = {
      id: 'wand-full-inner-group',
      type: 'group' as const,
      name: 'Wand · inner group',
      parentId: outerGroup.id,
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'source-over' as const,
      size: { width: 960, height: 640 },
      transform: { ...transform },
      childIds: ['wand-full-green'],
    }
    const green = {
      id: 'wand-full-green',
      type: 'image' as const,
      name: 'Wand · group image',
      parentId: innerGroup.id,
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'source-over' as const,
      size: { width: 960, height: 640 },
      transform: { ...transform },
      assetId: greenAsset.id,
    }
    document.layers[outerGroup.id] = outerGroup as never
    document.layers[innerGroup.id] = innerGroup as never
    document.layers[green.id] = green as never
    document.rootLayerIds.push(outerGroup.id)
  }
  if (scenario === 'wand-shape' || scenario === 'wand-composite' || scenario === 'wand-shape-mask') {
    const masked = scenario === 'wand-shape-mask' || scenario === 'wand-composite'
    const shape: ShapeLayer = {
      id: 'wand-full-shape',
      type: 'shape',
      shape: 'rectangle',
      name: 'Wand · shape',
      parentId: null,
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'source-over',
      size: { width: 200, height: 120 },
      transform: { x: 620, y: 120, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
      radius: 24,
      fill: { kind: 'solid', color: '#2050e0' },
      ...(masked
        ? { mask: { id: 'wand-full-shape-mask-ref', sourceLayerId: 'wand-full-shape-mask', inverted: false, enabled: true } }
        : {}),
    }
    document.layers[shape.id] = shape
    document.rootLayerIds.push(shape.id)
    if (masked) {
      // 矢量 mask 源：只露出形状的左半（文档 x 620..720）。
      const shapeMask: ShapeLayer = {
        id: 'wand-full-shape-mask',
        type: 'shape',
        shape: 'rectangle',
        name: 'Wand · shape mask source',
        parentId: null,
        visible: false,
        locked: false,
        opacity: 1,
        blendMode: 'source-over',
        size: { width: 100, height: 120 },
        transform: { x: 620, y: 120, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
        fill: { kind: 'solid', color: '#ffffff' },
      }
      document.layers[shapeMask.id] = shapeMask
      document.rootLayerIds.push(shapeMask.id)
    }
  }
  if (scenario === 'wand-text' || scenario === 'wand-composite' || scenario === 'wand-text-mask') {
    const masked = scenario === 'wand-text-mask' || scenario === 'wand-composite'
    const text: TextLayer = {
      id: 'wand-full-text',
      type: 'text',
      name: 'Wand · text',
      parentId: null,
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'source-over',
      size: { width: 420, height: 80 },
      transform: { x: 150, y: 560, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0, y: 0 } },
      text: 'WAND',
      fontFamily: 'sans-serif',
      fontSize: 64,
      align: 'left',
      fill: { kind: 'solid', color: '#101010' },
      ...(masked
        ? { mask: { id: 'wand-full-text-mask-ref', sourceLayerId: 'wand-full-text-mask', inverted: false, enabled: true } }
        : {}),
    }
    document.layers[text.id] = text
    document.rootLayerIds.push(text.id)
    if (masked) {
      // 矢量 mask 源：只露出文本的左半（文档 x 150..360）。
      const textMask: ShapeLayer = {
        id: 'wand-full-text-mask',
        type: 'shape',
        shape: 'rectangle',
        name: 'Wand · text mask source',
        parentId: null,
        visible: false,
        locked: false,
        opacity: 1,
        blendMode: 'source-over',
        size: { width: 210, height: 80 },
        transform: { x: 150, y: 560, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
        fill: { kind: 'solid', color: '#ffffff' },
      }
      document.layers[textMask.id] = textMask
      document.rootLayerIds.push(textMask.id)
    }
  }
}

function createSvgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.trim())}`
}

/**
 * 生成一张 8-bit RGBA PNG 的 data URL（未压缩 store 块，便于在 fixture 里读）。
 *
 * 局部网格变形需要**位图**源：SVG 会被 Warp 入口显式拒绝，因此这个场景不能复用
 * 默认的 SVG 预览图。
 */

function createPngDataUrl(
  width: number,
  height: number,
  fill: (data: Uint8ClampedArray) => void,
): string {
  const pixels = new Uint8ClampedArray(width * height * 4)
  fill(pixels)

  const raw = new Uint8Array((width * 4 + 1) * height)
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 4 + 1)] = 0 // filter: none
    raw.set(pixels.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1)
  }

  const crcTable = (() => {
    const table = new Uint32Array(256)
    for (let index = 0; index < 256; index += 1) {
      let value = index
      for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
      table[index] = value >>> 0
    }
    return table
  })()
  const crc32 = (bytes: Uint8Array): number => {
    let crc = 0xffffffff
    for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
    return (crc ^ 0xffffffff) >>> 0
  }
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const typeBytes = Uint8Array.from([...type].map((character) => character.charCodeAt(0)))
    const body = new Uint8Array(typeBytes.length + data.length)
    body.set(typeBytes, 0)
    body.set(data, typeBytes.length)
    const out = new Uint8Array(12 + data.length)
    const view = new DataView(out.buffer)
    view.setUint32(0, data.length)
    out.set(body, 4)
    view.setUint32(8 + data.length, crc32(body))
    return out
  }

  const header = new Uint8Array(13)
  const headerView = new DataView(header.buffer)
  headerView.setUint32(0, width)
  headerView.setUint32(4, height)
  header[8] = 8 // bit depth
  header[9] = 6 // color type RGBA
  const chunks = [
    Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', storeDeflate(raw)),
    chunk('IEND', new Uint8Array()),
  ]
  const total = chunks.reduce((sum, entry) => sum + entry.length, 0)
  const png = new Uint8Array(total)
  let offset = 0
  for (const entry of chunks) {
    png.set(entry, offset)
    offset += entry.length
  }
  let binary = ''
  for (const byte of png) binary += String.fromCharCode(byte)
  return `data:image/png;base64,${btoa(binary)}`
}

/**
 * zlib 包装的 **deflate store（不压缩）** 块。
 *
 * playground fixture 跑在浏览器里，没有 `node:zlib`；store 块是合法的 deflate 数据，
 * 任何 PNG 解码器都能读，代价只是文件更大 —— 对验收图（160×120）完全可接受。
 */
function storeDeflate(data: Uint8Array): Uint8Array {
  const blocks: Uint8Array[] = []
  const maxBlock = 0xffff
  for (let offset = 0; offset < data.length; offset += maxBlock) {
    const end = Math.min(data.length, offset + maxBlock)
    const length = end - offset
    const last = end >= data.length ? 1 : 0
    const block = new Uint8Array(5 + length)
    block[0] = last // BFINAL + BTYPE=00（store）
    block[1] = length & 0xff
    block[2] = (length >>> 8) & 0xff
    block[3] = ~length & 0xff
    block[4] = (~length >>> 8) & 0xff
    block.set(data.subarray(offset, end), 5)
    blocks.push(block)
  }
  const body = blocks.reduce((sum, entry) => sum + entry.length, 0)
  const out = new Uint8Array(2 + body + 4)
  out[0] = 0x78 // CMF
  out[1] = 0x01 // FLG（store，最快）
  let cursor = 2
  for (const entry of blocks) {
    out.set(entry, cursor)
    cursor += entry.length
  }
  const adler = adler32(data)
  out[cursor] = (adler >>> 24) & 0xff
  out[cursor + 1] = (adler >>> 16) & 0xff
  out[cursor + 2] = (adler >>> 8) & 0xff
  out[cursor + 3] = adler & 0xff
  return out
}

function adler32(data: Uint8Array): number {
  let a = 1
  let b = 0
  for (const byte of data) {
    a = (a + byte) % 65521
    b = (b + a) % 65521
  }
  return ((b << 16) | a) >>> 0
}

function addPhotoCraftProjectionDemo(document: EditorDocument): void {
  const rectangle: ShapeLayer = {
    id: 'photocraft-rectangle',
    type: 'shape',
    shape: 'rectangle',
    name: 'Rectangle',
    parentId: null,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'source-over',
    size: { width: 260, height: 150 },
    transform: { x: 180, y: 160, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
    fill: { kind: 'solid', color: '#e0523d' },
  }
  const ellipse: ShapeLayer = {
    ...rectangle,
    id: 'photocraft-ellipse',
    shape: 'ellipse',
    name: 'Ellipse',
    transform: { ...rectangle.transform, x: 620, y: 190 },
    fill: { kind: 'solid', color: '#4c8bf5' },
  }
  const text: TextLayer = {
    id: 'photocraft-text',
    type: 'text',
    name: 'Text',
    parentId: null,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'source-over',
    size: { width: 320, height: 60 },
    transform: { x: 430, y: 430, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0, y: 0 } },
    text: 'PhotoCraft WASM',
    fontFamily: 'Arial',
    fontSize: 32,
    fill: { kind: 'solid', color: '#222222' },
    align: 'left',
  }
  document.layers = { rectangle, ellipse, text }
  document.rootLayerIds = [rectangle.id, ellipse.id, text.id]
}
