/**
 * 操作归属矩阵：哪些交给 MCP、哪些需要多模态、哪些必须人来做。
 *
 * 为什么要有这张表而不是写在文档里：
 * 文档里的边界会腐烂——新加一个 MCP 工具时没人会回去改一段散文。
 * 放在代码里，配一条「每个 MCP 工具都必须在此登记」的测试，
 * 边界就变成可校验的事实，而不是某次会议的结论。
 *
 * 判定标准（按顺序问，命中即归类）：
 * 1. 输入能否**完整**用结构化参数描述？结果正确性能否程序判定？→ mcp
 * 2. 是否需要「看着图决定做什么」？→ multimodal
 * 3. 是否依赖连续手势、亚像素精度或实时反馈？→ human
 *
 * 注意「创建」与「绘制」是两件事：
 * 矩形可以被 MCP 以参数创建（mcp:editor_add_layer），
 * 但「用鼠标拖一个矩形出来」是人的动作（ui:rectangle）。
 * 两者都成立，不矛盾，所以矩阵里分成不同条目。
 */

export type AutomationOwner = 'mcp' | 'multimodal' | 'human'

export type OperationStatus = 'implemented' | 'planned' | 'ui-only'

export interface OperationDeclaration {
  /** `mcp:<toolName>` 或 `ui:<toolId|panelId>`。 */
  readonly id: string
  readonly owner: AutomationOwner
  readonly status: OperationStatus
  /** 一句话说明为什么归给这个归属；不写等于没判定。 */
  readonly why: string
}

export const OPERATION_MATRIX: readonly OperationDeclaration[] = [
  // ── MCP 可独立完成：结构化输入 + 结果可判定 ────────────────────────────
  { id: 'mcp:editor_open_document', owner: 'mcp', status: 'implemented', why: '参数为尺寸/背景/manifest，结果就是一份文档' },
  { id: 'mcp:editor_get_context', owner: 'mcp', status: 'implemented', why: '只读摘要，无判断成分' },
  { id: 'mcp:editor_list_layers', owner: 'mcp', status: 'implemented', why: '只读图层结构' },
  { id: 'mcp:editor_add_layer', owner: 'mcp', status: 'implemented', why: '矩形/椭圆/文本都可由参数完全描述' },
  { id: 'mcp:editor_update_layer', owner: 'mcp', status: 'implemented', why: '可见性/透明度/位置是数值字段' },
  { id: 'mcp:editor_save', owner: 'mcp', status: 'implemented', why: '序列化，无歧义' },
  { id: 'mcp:editor_import_image', owner: 'mcp', status: 'implemented', why: '给定文件即可，尺寸由 IHDR 决定' },
  { id: 'mcp:editor_export_asset', owner: 'mcp', status: 'implemented', why: '取字节，无需判断' },
  { id: 'mcp:editor_export_png', owner: 'mcp', status: 'implemented', why: '合成规则确定（source-over + 图层顺序）' },
  { id: 'mcp:editor_export_gif', owner: 'mcp', status: 'implemented', why: '帧与延迟由调用方给出' },
  { id: 'mcp:editor_get_job', owner: 'mcp', status: 'implemented', why: '轮询任务状态，本身无判断' },
  { id: 'mcp:editor_reject_patch', owner: 'mcp', status: 'implemented', why: '丢弃提案，无判断' },
  { id: 'mcp:editor_list_actions', owner: 'mcp', status: 'implemented', why: '枚举候选，只读；这正是 gap 策略第 2 级的载体' },
  { id: 'mcp:editor_apply_action', owner: 'mcp', status: 'implemented', why: '动作展开成确定补丁，输入可完整描述、结果可判定' },

  // ── 多模态：需要看图判断，MCP 只做提案通道 ──────────────────────────────
  { id: 'mcp:editor_propose_cutout', owner: 'multimodal', status: 'implemented', why: '「去掉背景保留人物」依赖视觉判断；MCP 只搬运提案' },
  { id: 'mcp:editor_propose_mask_refine', owner: 'multimodal', status: 'implemented', why: '边缘该不该吃进去要看着图决定' },

  // ── 人来做：连续手势 / 亚像素精度 / 审美判断 ────────────────────────────
  { id: 'ui:canvasforge.builtin.rectangle', owner: 'human', status: 'ui-only', why: '拖拽画矩形是连续手势；参数化创建走 mcp:editor_add_layer' },
  { id: 'ui:canvasforge.builtin.ellipse', owner: 'human', status: 'ui-only', why: '拖拽决定圆心与半径，需要实时视觉反馈' },
  { id: 'ui:canvasforge.builtin.triangle', owner: 'human', status: 'ui-only', why: '拖拽出包围盒决定朝向与比例，是手势判断' },
  { id: 'ui:canvasforge.builtin.line', owner: 'human', status: 'ui-only', why: '端点位置靠鼠标落点，精度要求亚像素' },
  { id: 'ui:canvasforge.builtin.polygon', owner: 'human', status: 'ui-only', why: '顶点序列需要连续点击' },
  { id: 'ui:canvasforge.builtin.crop', owner: 'human', status: 'ui-only', why: '裁剪框的范围是视觉取景决定' },
  { id: 'ui:canvasforge.builtin.selection', owner: 'human', status: 'ui-only', why: '套索/选框是手势轨迹' },
  { id: 'ui:canvasforge.builtin.eyedropper', owner: 'human', status: 'ui-only', why: '取色需要指向具体像素' },
  { id: 'ui:canvasforge.builtin.pen', owner: 'human', status: 'ui-only', why: '贝塞尔控制点靠手感调整' },
  { id: 'ui:canvasforge.builtin.image', owner: 'human', status: 'ui-only', why: '拖拽定位与缩放；导入本身走 mcp:editor_import_image' },
  { id: 'ui:canvasforge.builtin.text', owner: 'human', status: 'ui-only', why: '排版微调需要实时视觉反馈；参数化创建走 mcp:editor_add_layer' },
  { id: 'ui:canvasforge.builtin.apng', owner: 'human', status: 'ui-only', why: '逐帧对齐与节奏是审美判断' },
  { id: 'ui:canvasforge.builtin.magic-brush-tool', owner: 'multimodal', status: 'ui-only', why: '涂抹意图需视觉理解，属 AI 辅助' },
  { id: 'ui:canvasforge.builtin.image-metadata', owner: 'mcp', status: 'ui-only', why: '元数据读写是结构化的，UI 只是另一入口' },
]

const BY_ID = new Map(OPERATION_MATRIX.map((entry) => [entry.id, entry]))

export function findOperation(id: string): OperationDeclaration | undefined {
  return BY_ID.get(id)
}

export function operationsByOwner(owner: AutomationOwner): readonly OperationDeclaration[] {
  return OPERATION_MATRIX.filter((entry) => entry.owner === owner)
}

/** 某个 MCP 工具是否被判定为「可独立完成」。 */
export function isMcpAutonomous(toolName: string): boolean {
  return BY_ID.get('mcp:' + toolName)?.owner === 'mcp'
}
