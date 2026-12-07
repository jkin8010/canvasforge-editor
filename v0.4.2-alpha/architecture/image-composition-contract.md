<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/architecture/image-composition-contract/ · 版本 v0.4.2-alpha · 源文件 docs/04-editor-architecture/image-composition-contract.md -->

# Mask、像素与导出契约

- 状态：目标规范；现有 Adapter/Processor 待按此统一
- 更新：2026-10-12
- 交付：E1 契约、E2 Mask/导出，E6 高精度能力

## 1. Mask 编辑和计算

### 编辑视图与操作分配

Mask/贴图编辑都提供两类画布视图：在主体/原图上叠加预览的合成视图，以及暂时隔离主体影响的沉浸式视图。视图切换只改变预览上下文，不改变编辑对象、草稿、参数或 HistoryScope。

画布是主要的预览和直接操作空间。凡是能在画布中看见并可空间定位的内容，优先支持直接操作：Mask 上绘制/擦除/修边；贴图在主体上的定位、透视控制点、网格变形和遮挡预览。属性栏补充难以直接操作或需要精确输入的参数，例如通道组合公式、羽化/强度数值、坐标、几何参数和对齐选项。

画布和属性栏必须读写同一个 Draft/编辑会话：画布拖动更新属性值，属性输入即时更新画布。两种入口创建的操作进入当前同一个子 History，不能各自维护副本状态或独立撤销栈。纯显示操作（视图切换、Overlay 透明度、平铺缩放/平移）不写像素、不提交文档 History。

Mask 编辑的正式入口是 Layers 中的 Mask 缩略图：双击缩略图打开独立的 Mask Editor 模态工作区。弹窗有自己的画布、工具栏、工具属性栏和编辑状态；其工具种类/交互规范与主编辑器一致，但工具实例、活动工具、属性状态、选择和画布状态均属于 Mask Editor，不切换、借用或污染主工作区。工作目标是 Mask 图像资源，不是主体图层，也不是 Masks 属性面板。进入时捕获 Mask 基线并创建 Mask 子会话；主画布与主文档保持不变。

Mask Editor 默认显示黑白灰覆盖率图，并允许画布工具直接增删/变换元素。工具产生的颜色在进入 Mask 资源前归一为灰度（例如红色按已声明、跨 Rust/WASM 一致的 luminance 规则转换），避免把 RGB 色彩当作 Mask 语义；纯黑/纯白/中间灰分别表示不透明度覆盖 0/1/中间值。Alpha 输入也必须按文档规定转换为覆盖率，不能静默混淆 Alpha 与 luminance。

Mask Editor 可切换 Mask-only 灰度检查与主体+Mask Overlay 检查；Overlay 透明度只影响观察，不改 Mask 像素。两种预览绑定同一编辑草稿和 Mask 子 History。保存/确认将净变化作为一笔原子操作提交到主文档及主 History；不保存/取消关闭弹窗并丢弃草稿，不改变主文档或主 Redo；还原将草稿恢复到进入编辑时捕获的 Mask 基线，并作为子 History 操作可撤销。关闭或切换目标遇到未保存修改时必须明确询问，不得静默丢弃或提交。

Masks 属性面板保留状态、来源、反相/启用、像素选择转换及非空间精确参数；它不是 Mask 像素创作的主要入口。不能要求用户通过参数面板猜测画布中 Mask 的变化。Masks 面板与 Mask Editor 读写同一 Mask 子会话；非空间参数编辑也必须即时更新 Mask/主体预览并进入同一个子 History。

贴图沉浸式视图隐藏主体，显示独立贴图纹理，支持单张、平铺及适配/像素级检查；在此视图中编辑的是贴图像素/纹理。主体合成视图显示贴图投影到主体后的效果；此处编辑的是贴图几何/映射和与主体 Mask 的关系。若操作会改变纹理像素或几何映射，工具状态须明确显示当前目标，避免沉浸式纹理编辑误改投影参数。

属性栏是画布的精确控制面板，不是另一条编辑路径。所有参数变更应即时反映当前视图；属性栏不能绕过 Draft、HistoryScope、revision 校验或确认/取消规则。

| 参数 | 含义 | 持久化与输出 |
| --- | --- | --- |
| overlayOpacity | 编辑遮罩叠在原图上的显示透明度 | 默认会话/工作区状态；不影响导出像素 |
| strength | Mask 对图层 Alpha 的作用强度，0 不作用、1 完整作用 | 文档参数，影响合成 |
| brushOpacity | 单笔划覆盖强度 | 工具状态；已提交笔划/资源包含效果 |

Mask mode 是 alpha 或 luminance；Vector Mask 先栅格化为标准覆盖率。未设置 mode 的旧文档需显式迁移规则及 fixture，不能直接把当前所有 Mask 解释为同一种通道。灰度值表示 0–1 覆盖率，作为数据处理，不自动套用照片的 Gamma；用于 Mask 的图像输入需有明确通道提取与归一化步骤。

令 M 为提取的覆盖率，反相后得到 M'。单 Mask 的语义为：

```text
effectiveMask = enabled ? (1 - strength) + strength * M' : 1
outputAlpha = sourceAlpha * layerOpacity * effectiveMask
```

独立 Mask 编辑不会改原图。strength 默认 1；关闭 Mask 与 strength=0 都保持原有 Alpha。沉浸式视图与叠加视图共享同一 Mask 草稿和子 History。未来 Mask Stack 再定义顺序、交集/并集等组合，不把新运算隐式套到旧文档。

抠图不依赖 AI：允许手工建立 Mask/选区再用画笔精修。编辑子会话的修改进入 Draft 和子 History，具体行为见 [分层 History](scoped-history.md)。

## 2. 应用与恢复

Apply Mask to Alpha 烘焙 sourceAlpha × effectiveMask，生成不可变派生 Asset，不烘焙图层透明度。禁用或移除已烘焙 Mask，避免重复相乘；保留原图 Asset、来源 revision、Mask 输入和参数用于恢复。引用更新及 Mask 状态改变一次事务提交。

在活动 Mask 子会话内，上述事务只更新草稿/子栈，退出确认才写主文档；在主模式执行显式应用命令时记录主事务。

纹理像素修改与贴图几何映射属于不同编辑目标，均由活动贴图 Draft 管理并可分别呈现操作标签；本阶段沿用单一贴图子栈顺序撤销，不隐式建立嵌套栈。主体合成预览与纹理平铺预览读取同一组最新草稿资源。

Restore Original Alpha 从明确的原图引用恢复；不可用时报告缺失，不使用全白 Alpha 猜测。Undo 是会话行为，原图/派生关系是持久化行为，二者分开管理。

## 3. 坐标与像素描述

- 原图像素、Mask 像素、Layer、Document、Viewport 坐标必须明确转换；旋转/缩放/组变换也需验证。
- 图像资源描述 sampleType（u8/u16/f32）、channels、colorSpace/ICC、transferFunction、alphaMode（straight/premultiplied）、单位和尺寸。
- Alpha 与 Mask 是覆盖率，不对其套用 RGB 的 Gamma。
- Compositor 在线性工作色彩空间合成；边界转换 straight/premultiplied，透明 RGB 和零 Alpha 处理一致。混合模式在各后端按同一约定验证。
- 标准 PNG 样本为整数，不支持原生 f32 像素；浮点中间结果由工程资源编码存储，PNG 导出显式量化。
- 当前 RGBA8 Processor 是基线，u16/f32 操作按 capability 逐步实现；不支持时保留来源并阻止无提示的保真重算。

## 4. 文档级导出

从 EditorDocument 快照和已解析资产离屏渲染，以 canvas width/height 和导出倍率定义尺寸。导出不读取工作区截图，不带选框、笔刷轨迹或 Mask Overlay，不随 zoom/pan/DPR 改变。

等待资源解码/Mask 合成完成；失败不能静默输出未遮罩原图。Processor export 明确传入源图或文档快照，不依赖之前任务的隐式活动文档。导出 PNG、生成工程 preview 和最终贴图合成共用此契约。

PNG/APNG 权威解析和像素编解码必须由 Rust 完成；最终合成像素传入 Rust encoder，Mask/派生资产、工程 preview/thumbnail 也沿用此路径。Canvas 可产生预览或明确描述的像素缓冲，不能用 toDataURL/toBlob 取代正式文件编码。数据经过浏览器预览后不能被当作高精度来源。Rust codec 不可用时保存/导出报告能力缺失，不能静默降级。

## 5. PNG/APNG/HDR 保存规则

- 元数据编辑尽可能复用有效 IDAT；像素编辑重新编码，按规则更新/移除失效元数据。
- 未知辅助 Chunk 遵守 safe-to-copy 及排序；未知关键 Chunk 不允许盲目编辑。规则见 [W3C PNG Editors](https://www.w3.org/TR/png-3/#14Editors)。
- 私有 Chunk 四字母类型：第一小写辅助、第二小写私有、第三大写；第四按是否依赖图像数据决定。具体名称在实施时登记，不使用先前示例 qMSK 作为正式私有类型。
- APNG 各帧共享颜色/位深信息；需要处理帧局部矩形、blend/dispose，默认图用于静态查看。
- 16 位不自动等于 HDR，ICC/cICP 等描述需匹配实际像素编码。
- HDR 标准输出与 SDR 兼容输出分别验收；SDR PNG 可附带 canvasforge HDR 资源，但通用软件只保证读到 SDR 主图，不自动获得 HDR 效果。

## 6. 测试与性能

基础 Alpha 运算用精确 fixture；滤波/Matting 允许先定义误差；跨 Native/WASM 比较解码像素，浮点用明确容差。测试不同 Mask 表示、现有 Alpha、零/全强度、反相、颜色空间、坐标变换和导出倍率。

Worker 负责重计算，Promise 不等于后台执行。ROI/缓存/分块减少重复编解码与缓冲复制；大图及每笔全图处理先测量再优化。性能验收记录设备、输入尺寸、P95 延迟和峰值内存。
