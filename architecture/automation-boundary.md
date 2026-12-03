<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/architecture/automation-boundary/ · 版本 v0.4.0-alpha · 源文件 docs/04-editor-architecture/automation-boundary.md -->

# 自动化边界：MCP / 多模态 / 人

- 状态：已落为代码（`src/core/capabilities/operation-matrix.ts`）+ 守门测试
- 事实来源：`src/mcp/tools/*`、`src/react/plugins/builtin/*`

## 1. 为什么要有这份边界

编辑器有两条入口：MCP（Agent 驱动）与 UI（人驱动）。不加区分地两边都做一遍，
结果是两边都做不好——MCP 工具去模拟拖拽既脆弱又难测，UI 去做参数化批量创建又慢。

所以先判定归属，再决定往哪边投入。

**关键：这份边界不是文档口号。** 矩阵在代码里，配一条「每个 MCP 工具都必须登记」的
测试；新增工具忘了登记会直接失败。没有这条测试，任何边界文档三个月后都会过期。

## 2. 判定标准（按顺序问）

| # | 问题 | 命中归属 |
| --- | --- | --- |
| 1 | 输入能否**完整**用结构化参数描述？结果正确性能否程序判定？ | **mcp** |
| 2 | 是否需要「看着图决定做什么」？ | **multimodal** |
| 3 | 是否依赖连续手势、亚像素精度或实时反馈？ | **human** |

顺序有意义：一个操作可能同时"能被参数描述"和"人也能做"，
这时归 **mcp**（参数化优先），人操作作为 UI 的另一入口保留。

## 3. 最容易混淆的一对：创建 vs 绘制

| 操作 | 归属 | 说明 |
| --- | --- | --- |
| 创建一个 80×60 的矩形 | **mcp** `editor_add_layer` | 参数完整，结果可判定 |
| 用鼠标拖一个矩形出来 | **human** `ui:canvasforge.builtin.rectangle` | 连续手势，终点由手感决定 |

两者不矛盾，是不同操作。矩阵里分成 `mcp:editor_add_layer` 与 `ui:canvasforge.builtin.rectangle` 两条，
并有测试锁住这个区分。

同样的模式适用于：文本（参数创建 vs 排版微调）、图片（导入 vs 拖拽定位）。

## 4. 当前矩阵

### 4.1 MCP 可独立完成（14 项，已实现）

打开/读取/加层/改层/保存/导入图片/导出资产/导出 PNG/导出 GIF/查任务/丢弃提案/列动作/应用动作。
共同点：**参数能完整描述输入，输出正确性能用程序判定**。

其中 @@editor_list_actions@@ 与 @@editor_apply_action@@ 是**动作层的 MCP 入口**：
前者枚举候选（gap 策略第 2 级），后者把动作展开成确定补丁后一次性提交。

### 4.2 多模态（3 项）

| 操作 | 现状 |
| --- | --- |
| `editor_propose_cutout` | MCP 只搬运提案，实际抠图靠 provider |
| `editor_propose_mask_refine` | 同上 |
| `ui:canvasforge.builtin.magic-brush-tool` | 涂抹意图需视觉理解 |

MCP 在多模态场景里的角色是**通道**，不是决策者：它把 provider 的提案原样交给调用方，
不替用户决定「这张图该抠哪里」。

### 4.3 人来做（12 项）

形状绘制（5 种）、裁剪、选区、取色、钢笔、图片拖拽、文本排版、APNG 帧对齐。
共同点：**连续手势、亚像素精度、或审美判断**。

## 5. 这份边界如何指导开发

| 场景 | 结论 |
| --- | --- |
| 想让 MCP 也能画三角形 | 先给 `editor_add_layer` 扩 kind 枚举（参数化），**不要**让它模拟拖拽 |
| 想让三角形能导出 | 在 `shape.rs` 补多边形填充；这属于 MCP 侧能力缺口，不是 UI 问题 |
| 想让 AI 自动排版 | 归 multimodal，需要 provider，MCP 只做提案通道 |
| 想让人快速画图 | 归 human，UI 优化手感（吸附、快捷键），不追求 MCP 对齐 |

## 6. 维护纪律

1. 新增 MCP 工具 → 必须在矩阵里加一条，否则 `tests/core/operation-matrix.test.ts` 失败；
2. **必须写清判定理由**（≥6 字，不接受「同上」）——测试会拒绝敷衍的说明；
3. 归属变更要写进理由里（例如某个操作从 human 变成 mcp，说明为什么现在可以参数化）。

## 7. 已知缺口

- 三角形/线条/多边形：UI 可画、Leafer 可渲染，**Rust 渲染器与 MCP 侧未支持**，导出报 `UNSUPPORTED_LAYER`。
  按本边界，这属于「mcp 侧能力缺口」，补齐方向是扩 `editor_add_layer` 与 `shape.rs`，不是改 UI。
- 多模态三项依赖 provider 注入，当前只有契约，未接实际模型。
