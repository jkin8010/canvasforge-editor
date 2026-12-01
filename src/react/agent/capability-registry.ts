/**
 * 动态 Capability Registry（AGENT-MCP-02）。
 *
 * ## 要解决的问题
 *
 * `editor.get_context` 目前把 `operationIds` 原样从 Host 透传。这意味着：
 * - 能力清单由 Host **手写**，容易与真实可用性脱节（例如选中图层没有 source/mask，
 *   `propose_mask_refine` 仍然被公布，Agent 调用后才失败）；
 * - 新增操作要同时改三处（MCP handler、Host、文档），任一处漏改就静默不一致。
 *
 * 本 Registry 把"当前到底能做什么"变成**由状态推导**的纯函数：
 *
 *   operationIds = describeCapabilities(state).filter(enabled).map(id)
 *
 * ## 设计原则
 *
 * 1. **能力按需公布**：前置条件不满足就不公布，而不是公布了再拒绝。
 *    Agent 只应看到真正可用的操作。
 * 2. **fail closed**：状态缺失或非法时**不**公布对应写操作（读操作可保守公布）。
 *    宁可少公布，也不给模型一个会失败的入口。
 * 3. **HOST 仍要独立拒绝**：Registry 只影响"公布什么"，不替代 Host 的调用时校验。
 *    隐藏能力不等于禁止调用——这是纵深防御，不是替代。
 * 4. **稳定排序**：同一状态必须给出同样的顺序，便于 fixture 对拍与告警去重。
 */

import type { EditorAgentOperation, EditorAgentScope } from './bridge-contract.js'

/** 能力的访问分类。 */
export type EditorAgentCapabilityAccess =
  /** 只读，无副作用。 */
  | 'read'
  /** 本地计算，不产生费用。 */
  | 'local-proposal'
  /** 调用外部模型，可能计费。 */
  | 'billable-proposal'

/** 能力前置条件（任一不满足则该能力不公布）。 */
export interface EditorAgentCapabilityRequirements {
  /** 必须处于给定的 scope 种类之一；缺省表示任意 scope。 */
  readonly scopes?: readonly EditorAgentScope['kind'][]
  /** 是否要求当前有选中对象。 */
  readonly requiresSelection?: boolean
  /** 是否要求选中图层具备可读的 source 资产。 */
  readonly requiresSourceAsset?: boolean
  /** 是否要求选中图层具备可读的 mask 资产。 */
  readonly requiresMaskAsset?: boolean
  /** 是否要求存在活跃的 proposal。 */
  readonly requiresProposal?: boolean
  /** 是否要求存在活跃的 job。 */
  readonly requiresJob?: boolean
  /** 资源预算上限（像素）；超出则不公布该能力。 */
  readonly maxPixels?: number
}

/** 一条能力描述。 */
export interface EditorAgentCapability {
  readonly operationId: EditorAgentOperation
  readonly schemaVersion: number
  readonly access: EditorAgentCapabilityAccess
  readonly requirements: EditorAgentCapabilityRequirements
  /** 幂等策略的人读说明（写入能力描述，供文档与 fixture 复用）。 */
  readonly idempotency: 'read-only' | 'request-id' | 'attempt-id'
}

/** 当前文档/选区/素材状态——Registry 的唯一输入。 */
export interface EditorAgentCapabilityState {
  readonly scope: EditorAgentScope
  /** 选中对象数量。 */
  readonly selectionCount: number
  readonly hasSourceAsset: boolean
  readonly hasMaskAsset: boolean
  readonly hasActiveProposal: boolean
  readonly hasActiveJob: boolean
  /** 当前操作涉及的最大像素数（用于预算判断）。 */
  readonly pixelCount?: number
  /** 素材是否已授权读；未授权时一切依赖素材的能力都不公布。 */
  readonly assetsAuthorized?: boolean
}

/** 能力 schema 版本；能力形状变更时递增。 */
export const EDITOR_AGENT_CAPABILITY_SCHEMA_VERSION = 1

/**
 * 冻结的 v1 能力清单（顺序即公布顺序）。
 *
 * 新增操作必须同时更新这里与 `EditorAgentOperation` 联合类型；
 * 单测会断言两者一致，防止"类型加了但 Registry 忘了加"。
 */
export const EDITOR_AGENT_CAPABILITIES: readonly EditorAgentCapability[] = [
  {
    operationId: 'editor.get_context',
    schemaVersion: EDITOR_AGENT_CAPABILITY_SCHEMA_VERSION,
    access: 'read',
    // 永远可读：Agent 需要它来了解文档状态。
    requirements: {},
    idempotency: 'read-only',
  },
  {
    operationId: 'editor.get_job',
    schemaVersion: EDITOR_AGENT_CAPABILITY_SCHEMA_VERSION,
    access: 'read',
    requirements: { requiresJob: true },
    idempotency: 'read-only',
  },
  {
    operationId: 'editor.preview_patch',
    schemaVersion: EDITOR_AGENT_CAPABILITY_SCHEMA_VERSION,
    access: 'read',
    requirements: { requiresProposal: true },
    idempotency: 'read-only',
  },
  {
    operationId: 'editor.reject_patch',
    schemaVersion: EDITOR_AGENT_CAPABILITY_SCHEMA_VERSION,
    access: 'read',
    requirements: { requiresProposal: true },
    idempotency: 'request-id',
  },
  {
    operationId: 'editor.propose_cutout',
    schemaVersion: EDITOR_AGENT_CAPABILITY_SCHEMA_VERSION,
    access: 'billable-proposal',
    requirements: { requiresSelection: true, requiresSourceAsset: true },
    idempotency: 'attempt-id',
  },
  {
    operationId: 'editor.propose_mask_refine',
    schemaVersion: EDITOR_AGENT_CAPABILITY_SCHEMA_VERSION,
    access: 'local-proposal',
    // 精修必须有 source + mask 两者，且只能作用于 mask scope。
    requirements: {
      scopes: ['mask'],
      requiresSelection: true,
      requiresSourceAsset: true,
      requiresMaskAsset: true,
    },
    idempotency: 'attempt-id',
  },
]

/** 单条能力是否在当前状态下可用。 */
export function isCapabilityEnabled(
  capability: EditorAgentCapability,
  state: EditorAgentCapabilityState,
): boolean {
  const { requirements } = capability

  // fail closed：素材未授权时，任何依赖素材的能力都不公布。
  const dependsOnAssets = requirements.requiresSourceAsset === true || requirements.requiresMaskAsset === true
  if (dependsOnAssets && state.assetsAuthorized === false) return false

  if (requirements.scopes && !requirements.scopes.includes(state.scope.kind)) return false
  if (requirements.requiresSelection && state.selectionCount <= 0) return false
  if (requirements.requiresSourceAsset && !state.hasSourceAsset) return false
  if (requirements.requiresMaskAsset && !state.hasMaskAsset) return false
  if (requirements.requiresProposal && !state.hasActiveProposal) return false
  if (requirements.requiresJob && !state.hasActiveJob) return false

  // 预算：像素数缺失（undefined）时**不**判定为超预算 —— 缺省是"未知"，
  // 但资源上限是硬约束，未知就不应阻止只读能力；写能力已在上面被素材条件约束。
  if (requirements.maxPixels !== undefined && state.pixelCount !== undefined) {
    if (!Number.isFinite(state.pixelCount) || state.pixelCount > requirements.maxPixels) return false
  }

  return true
}

/**
 * 按当前状态计算应公布的 `operationIds`。
 *
 * 返回值保持 `EDITOR_AGENT_CAPABILITIES` 的声明顺序（稳定），便于 fixture 对拍。
 */
export function resolveOperationIds(state: EditorAgentCapabilityState): readonly EditorAgentOperation[] {
  return EDITOR_AGENT_CAPABILITIES
    .filter((capability) => isCapabilityEnabled(capability, state))
    .map((capability) => capability.operationId)
}

/** 返回**全部**能力描述（不做筛选），供 MCP 工具清单与文档生成。 */
export function listCapabilities(): readonly EditorAgentCapability[] {
  return EDITOR_AGENT_CAPABILITIES
}

/** 按 operationId 查能力描述。 */
export function findCapability(operationId: string): EditorAgentCapability | undefined {
  return EDITOR_AGENT_CAPABILITIES.find((capability) => capability.operationId === operationId)
}

/**
 * 把 Host 自报的 `operationIds` 与 Registry 推导结果取交集。
 *
 * 用途：Host 可能因为自身版本落后而少报（取交集自然收敛），也可能多报（取交集挡住）。
 * **绝不允许**出现"Host 报了但 Registry 认为不可用"的操作被公布给 Agent。
 */
export function intersectWithHostClaims(
  state: EditorAgentCapabilityState,
  hostClaimed: readonly string[],
): readonly EditorAgentOperation[] {
  const resolved = new Set<string>(resolveOperationIds(state))
  return hostClaimed.filter((id): id is EditorAgentOperation => resolved.has(id))
}