<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/architecture/png-compatibility-matrix/ · 版本 v0.4.1-alpha · 源文件 docs/04-editor-architecture/png-compatibility-matrix.md -->

# PNG 兼容矩阵

- 状态：维护中
- 事实来源：`src/processor/png-metadata-types.ts`、`png-ihdr.ts` 与 E2E 用例
- 适用范围：单图 PNG 的元数据读取/写回与像素改动

## 1. 为什么要这个矩阵

PNG 的元数据散落在多个 Chunk 里，不同软件对未知 Chunk、CRC、safe-to-copy 位的处理各不相同。
「我们写进去的东西别人还能不能打开」和「别人写的文件我们会不会读坏」必须分开验证，
所以本文件按**读写两个方向**记录，而不是笼统说「支持 PNG」。

## 2. 读取能力

处理器返回统一结构（`PngMetadataSuccess`），当前覆盖：

| 字段 | 来源 Chunk | 说明 |
| --- | --- | --- |
| `width` / `height` | IHDR | — |
| `bitDepth` | IHDR | 1 / 2 / 4 / 8 / 16 |
| `colorType` / `colorTypeName` | IHDR | 0 灰度 / 2 RGB / 3 调色板 / 4 灰度+Alpha / 6 RGBA |
| `chunks` | 全部 | 原始 Chunk 列表（类型、长度、CRC 状态） |
| `text` | tEXt / zTXt / iTXt | 关键词 + 内容，压缩与国际化文本均解析 |
| `gamma` | gAMA | 存储值为 ×100000，展示时还原 |
| `chromaticities` | cHRM | 八项色度坐标 |
| `srgb` | sRGB | 渲染意图 |
| `phys` | pHYs | 像素密度与单位（0 未知 / 1 米） |
| `time` | tIME | 最后修改时间 |
| `iccp` | iCCP | 配置名 + 压缩数据摘要 |
| `exif` | eXIf | 原始 Exif 块 |
| `background` | bKGD | 原样透传 |
| `unknownChunks` | 其余 | 保留但不解释语义 |
| `crcValid` | — | 任一 Chunk CRC 不符即为 `false` |

**不做的**：不自行实现第二套 PNG 解析器；位深与色彩相关的权威解析在 Rust codec，TypeScript 只消费结构化结果。

## 3. 写回策略

当前 `PngMetadataWriteSpec` 只开放三类可编辑项：

| 可编辑 | 规则 |
| --- | --- |
| 文本（tEXt/zTXt/iTXt） | 按关键词增/改/删；新增优先写 tEXt，含非 Latin-1 字符时降级为 iTXt |
| `gamma` | 写入归一化后的整数存储值 |
| `phys` | 写入 x/y 与单位；单位 0 表示「未知」，不伪造 |

**其余 Chunk 一律不改写**，只按 safe-to-copy 规则决定保留或丢弃：

- 辅助 Chunk（第二字母小写）：副本可安全复制；
- 未知 critical Chunk（第二字母大写）：**拒绝编辑**并报错，不做「猜一个」的处理；
- 私有辅助 Chunk 命名：第二字母小写、第三字母大写，第四字母按复制语义选择。

像素改动的导出不复用原文件的 IDAT：只要像素变了，IDAT 必须重编；
「只改元数据」的路径尽量保留原 IDAT 以免重编码损失。

## 4. 第三方软件行为矩阵

验证口径：用同一份 fixture 在下列软件里打开并另存，观察哪些 Chunk 存活。
**记录的是软件版本，不是「主流软件都支持」这种结论。**

| 软件 | 版本 | 打开主图 | 另存后 tEXt | 另存后 gAMA/pHYs | 另存后未知辅助 Chunk |
| --- | --- | --- | --- | --- | --- |
| Adobe Photoshop | 待测 | 待测 | 待测 | 待测 | 待测 |
| GIMP | 待测 | 待测 | 待测 | 待测 | 待测 |
| macOS 预览 | 待测 | 待测 | 待测 | 待测 | 待测 |
| Chrome | 待测 | 待测 | 待测 | 待测 | 待测 |
| ImageMagick（convert） | 待测 | 待测 | 待测 | 待测 | 待测 |
| ffmpeg | 待测 | 待测 | 待测 | 待测 | 待测 |

> 「待测」表示尚未实测。**不填猜测值**：这一栏的价值全在真实性，编造比留空更糟。

## 5. Fixtures

生成脚本：`node scripts/make-png-fixtures.mjs <输出目录>`

产出四类样本，覆盖元数据与像素两条改动路径：

| 文件 | 覆盖点 |
| --- | --- |
| `text-chunks.png` | tEXt + zTXt + iTXt 三种文本 Chunk |
| `color-chunks.png` | gAMA + sRGB + cHRM + pHYs |
| `alpha-padding.png` | 四周透明、中心不透明，用于 Trim 边界与 padding |
| `fully-transparent.png` | 全透明图，验证 Trim 的空输入规则 |

每个样本都用标准 zlib + CRC 手工构造，不依赖第三方图像库，便于在 CI 里稳定重建。

## 6. 验收

- 元数据改动与像素改动**分开**验证，不用一个用例混跑；
- 未知 critical Chunk 必须报错而不是静默丢弃（有用例）；
- 「普通软件能显示主图」是底线，不承诺它们保存后仍保留工程扩展；
- 矩阵里每一格都要能指向一次实测记录，没有记录就继续写「待测」。
