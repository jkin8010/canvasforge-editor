<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/guide/export/ · 版本 v0.4.2-alpha · 源文件 docs/guide/export.md -->

# 导出

导出不是"把画布截图"，它要处理透明背景、缩放、格式编码、文件名与失败分支。

## exportDocument

```ts
import { exportDocument } from '@jkin8010/canvasforge-editor/react'

const result = await exportDocument({
  document: doc,
  processor,
  format: 'image/png',
  background: { kind: 'transparent' },
  renderRgba: (options) => engine.renderDocumentRgba?.(options),
})

if (result.ok) {
  download(result.blob, result.fileName)
} else {
  report(result.reason, result.message)
}
```

| 输入 | 说明 |
| --- | --- |
| `document` | 要导出的文档 |
| `processor` | 只用它的 `export` 能力；不传就走 `rasterizer` / `encodePng` 路径 |
| `renderRgba(options: { transparent })` | 由引擎提供像素；透明导出要能关掉背景填充 |
| `resolver` / `rasterizer` / `encodePng` | 资源解析与兜底编码钩子 |
| `background` | `ExportDocumentBackground`：透明、画布底色或指定颜色 |
| `format` / `quality` | `ExportFormat` / `ExportQuality` |

返回 `ExportDocumentResult = ExportDocumentSuccess | ExportDocumentFailure`。**失败是返回值，不是异常**：导出失败极常见（缺字体、资源没加载完、编码器不支持），用异常表达会逼调用方到处 try。

## 导出选项

`DEFAULT_EXPORT_OPTIONS` 是一份可直接用的 `ExportOptions`：

```ts
export interface ExportOptions {
  background: ExportBackgroundChoice
  customColor?: string
  fileNameTemplate: string
  format: ExportFormat
  quality: ExportQuality
}
```

`fileNameTemplate` 由宿主决定占位符替换规则——库只把它当作模板字符串，不猜你要不要 `{index}`、`{date}`。设置面板（`showExportControls`）读写的就是这份对象。

## APNG 与动图

动图导出走处理器能力 `apng-export` / `apng-encode` / `gif-export`，以及 `/react` 导出面里的 `exportAnimatedPng` / `exportAnimatedWebp`。前提是三件事同时成立：

1. 处理器能力集包含对应项（先 `capabilities.has('apng-export')`）；
2. 文档里有帧序列（APNG 面板插件 `APNG_PANEL_PLUGIN_ID` 编辑的就是它）；
3. 帧尺寸对齐检查通过（`apng-align` / `apng-trim`）。

任一不满足就应隐藏入口，而不是导出后才发现文件是空的。

> [!WARNING]
> `exportDocumentPng` 已标记废弃。新代码用 `exportDocument` + `format`，旧签名只为兼容保留。

## 像素从哪来

三条可能的来源，按优先级：

1. 引擎的 `renderDocumentRgba`：最准确，包含图层效果、混合模式、调整层；
2. 宿主提供的 `rasterizer`：适合自有渲染管线；
3. 处理器 `render-document` 能力：无引擎环境（Node 批处理）下唯一可行。

如果三者都没有，正确行为是返回失败结果并说明原因——静默导出一张空白图是最糟的降级。
