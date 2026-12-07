<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/architecture/hdr-pipeline-contract/ · 版本 v0.4.2-alpha · 源文件 docs/04-editor-architecture/hdr-pipeline-contract.md -->

# HDR 与位深管线契约

- 状态：契约冻结（E6.2 第一步）；实现分批推进
- 事实来源：`src/core/color/transfer.ts`、`src/processor/png-ihdr.ts`、`src/react/png-metadata.ts`

## 1. 当前是诚实的 SDR 管线

现有行为（已实现，且 UI 会明确告知用户）：

- 16 位 PNG 的**原始字节逐字节保留**，不重新编码；
- 画布预览与 PNG 导出都是 **SDR 8-bit**；
- 打开 16 位图时展示提示：「已逐字节保留 HDR/16-bit 原图；画布预览与 PNG 导出均为 SDR 8-bit」。

这不是缺陷，是边界声明。本契约要解决的是「要真做 16 位处理时，颜色在哪算」这个问题，
避免后续各模块各自发明一套近似。

## 2. 三条硬约定

### 2.1 位深表示

| 场景 | 表示 |
| --- | --- |
| 文档像素缓冲 | 8 位 RGBA8（当前唯一实现），16 位为**后续新增**的独立缓冲类型 |
| 16 位原图 | 只作为**资源**保存，不进入 8 位缓冲 |
| 混用禁止 | 不允许把 16 位数据截断后写入 8 位缓冲再声称「保真」 |

降位深必须**显式记录**：写入 `metadata` 的转换记录，而不是静默丢弃低位。

### 2.2 色彩空间与传递函数

- 默认按 **sRGB / IEC 61966-2-1** 解释，不用 gamma 2.2 近似；
- 线性化只在**需要做光学计算**时进行（合成、色调映射、滤镜），
  纯拷贝与裁剪保持在编码空间，避免无谓往返损失；
- 传递函数实现唯一来源：`src/core/color/transfer.ts`；
- 任何新增色彩空间（Display-P3、Rec.2020）必须先在本文件登记，再实现转换。

```ts
srgbToLinear(v)      // 0..1 编码 -> 0..1 线性
linearToSrgb(v)      // 反向
srgb8ToLinear / linearToSrgb8
srgb16ToLinear / linearToSrgb16
```

往返误差约定：8 位必须**逐值无损**（有人测）；16 位允许 ±1（量化边界）。

### 2.3 色调映射

当前只提供基线算子，不追求观感：

```ts
reinhardToneMap(L)            // L / (1 + L)
reinhardToneMapExposed(L, e)  // 先乘 2^e 再压缩
```

要求：

- 算子必须**单调**（有用例），否则高光会出现反转；
- 输出恒在 [0,1)，不允许溢出后再 clamp 掩盖；
- 新算子必须带着「适用场景 + 已知缺陷」登记，不接受无名算子进主路径。

## 3. E6.2 分批

| 步骤 | 内容 | 依赖 | 状态 |
| --- | --- | --- | --- |
| E6.2a | 传递函数与色调映射基线（本文件 + transfer.ts + 9 用例） | — | **已完成**（`711c9e3`） |
| E6.2b | 16 位文档缓冲与 Rust codec 对接，编辑期保持 16 位 | E6.2a | **解码面已完成**（`6772fd2` Rust `decode_png16_json`、`2e896d7` wasm facade + TS `Png16Image`）；**编辑期未做**——`src/core`（76 文件）`bitDepth` 命中 0，`EditorDocument` 仍无 16 位缓冲 |
| E6.2c | 渲染与导出：SDR 预览 + 可选 16 位导出，降位深记录 | E6.2b | 未开始 |

E6.2b 是真正的工程量所在：需要 Rust 侧 16 位通路与前端缓冲类型同时改，
不能只在 TypeScript 里「假装 16 位」。

## 4. 明确不做

- 不把 8 位缓冲包装成「HDR 支持」；
- 不在没有基准测试的情况下引入复杂算子（ACES、Filmic）；
- 不承诺单张图恢复真实场景动态范围——那需要多曝光或 RAW 来源。

## 5. 验收

- 传递函数：端点精确、分段曲线与 gamma 2.2 有可区分差异、8 位逐值往返无损、16 位 ±1；
- 色调映射：单调性、0 保持为 0、输出 < 1；
- 16 位通路（E6.2b 起）：编辑后位深不静默下降、降位深有记录、独立解码器可读。
