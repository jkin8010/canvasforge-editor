import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'

import type { ToolPresentationDefinition } from '../plugins/types.js'
import { useI18n } from '../../i18n/index.js'
import {
  getFillColors,
  resetFillColors,
  setFillBackground,
  setFillForeground,
  subscribeFillColors,
  swapFillColors,
} from '../fill/fill-colors.js'

interface ToolRailProps {
  tools: readonly ToolPresentationDefinition[]
  activeToolId: string | null
  onSelectTool: (toolId: string) => void
}

/** 工具条分组：把同 groupId 的成员聚到一起，单成员组保持原样。 */
interface ToolGroup {
  readonly key: string
  readonly members: readonly ToolPresentationDefinition[]
}

function groupTools(tools: readonly ToolPresentationDefinition[]): ToolGroup[] {
  const order: string[] = []
  const buckets = new Map<string, ToolPresentationDefinition[]>()
  for (const tool of tools) {
    // 无组的工具各自成组，key 加上前缀避免与 groupId 撞名。
    const key = tool.groupId ? 'group:' + tool.groupId : 'single:' + tool.toolId
    const bucket = buckets.get(key)
    if (bucket) {
      bucket.push(tool)
    } else {
      buckets.set(key, [tool])
      order.push(key)
    }
  }
  return order.map((key) => ({ key, members: buckets.get(key) ?? [] }))
}

export function ToolRail({
  tools,
  activeToolId,
  onSelectTool,
}: ToolRailProps): React.ReactNode {
  const { t } = useI18n()
  const railRef = useRef<HTMLDivElement | null>(null)
  const [openGroup, setOpenGroup] = useState<string | null>(null)
  /**
   * 每个组"上次选中过的成员"。
   *
   * Photoshop 的肌肉记忆是：切到别的工具再切回来，图形组仍然停在你上次用的那个形状，
   * 而不是弹回默认。所以这里按组记住选择，而不是永远取第一个。
   */
  const [groupChoice, setGroupChoice] = useState<Record<string, string>>({})

  const groups = useMemo(() => groupTools(tools), [tools])

  // 点空白处或按 Esc 收起弹层：弹层是覆盖在画布上的，不关会挡住编辑。
  useEffect(() => {
    if (!openGroup) return
    const onPointerDown = (event: PointerEvent): void => {
      if (!railRef.current?.contains(event.target as Node)) setOpenGroup(null)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpenGroup(null)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [openGroup])

  const label = (tool: ToolPresentationDefinition): string => (tool.labelKey ? t(tool.labelKey) : tool.label)

  return (
    <div
      ref={railRef}
      className="canvasforge-tool-rail"
      data-canvasforge-region="tool-rail"
      role="toolbar"
      aria-label={t('editor.toolRail.label')}
    >
      {groups.map((group) => {
        if (group.members.length === 1) {
          const tool = group.members[0] as ToolPresentationDefinition
          const Icon = tool.icon
          const active = tool.toolId === activeToolId
          return (
            <button
              key={group.key}
              type="button"
              className="canvasforge-tool-button"
              data-tool-id={tool.toolId}
              data-active={active}
              data-disabled={tool.disabled ?? false}
              disabled={tool.disabled ?? false}
              title={label(tool)}
              aria-label={label(tool)}
              aria-pressed={active}
              onClick={() => {
                if (!tool.disabled) onSelectTool(tool.toolId)
              }}
            >
              <Icon active={active} disabled={tool.disabled ?? false} />
            </button>
          )
        }

        // 组内"当前代表"：正在使用的成员 > 上次选过的成员 > 第一个。
        const current =
          group.members.find((member) => member.toolId === activeToolId)
          ?? group.members.find((member) => member.toolId === groupChoice[group.key])
          ?? (group.members[0] as ToolPresentationDefinition)
        const CurrentIcon = current.icon
        const activeInGroup = group.members.some((member) => member.toolId === activeToolId)
        const expanded = openGroup === group.key

        return (
          <div key={group.key} className="canvasforge-tool-group" data-canvasforge-tool-group={group.key}>
            <button
              type="button"
              className="canvasforge-tool-button"
              data-tool-id={current.toolId}
              data-active={activeInGroup}
              data-disabled={current.disabled ?? false}
              disabled={current.disabled ?? false}
              title={label(current)}
              aria-label={label(current)}
              aria-pressed={activeInGroup}
              onClick={() => {
                if (!current.disabled) onSelectTool(current.toolId)
              }}
            >
              <CurrentIcon active={activeInGroup} disabled={current.disabled ?? false} />
            </button>
            <button
              type="button"
              className="canvasforge-tool-group-toggle"
              data-canvasforge-tool-group-toggle={group.key}
              aria-label={label(current) + ' ▸'}
              aria-expanded={expanded}
              title={label(current)}
              onClick={() => setOpenGroup(expanded ? null : group.key)}
            >
              <span aria-hidden="true" />
            </button>
            {expanded && (
              <div
                className="canvasforge-tool-group-popover"
                role="menu"
                data-canvasforge-tool-group-popover={group.key}
                onPointerDown={(event) => event.stopPropagation()}
              >
                {group.members.map((member) => {
                  const Icon = member.icon
                  const selected = member.toolId === current.toolId
                  return (
                    <button
                      key={member.toolId}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      className="canvasforge-tool-group-item"
                      data-tool-id={member.toolId}
                      data-selected={selected}
                      disabled={member.disabled ?? false}
                      title={label(member)}
                      onClick={() => {
                        if (member.disabled) return
                        setGroupChoice((previous) => ({ ...previous, [group.key]: member.toolId }))
                        setOpenGroup(null)
                        onSelectTool(member.toolId)
                      }}
                    >
                      <Icon active={selected} disabled={member.disabled ?? false} />
                      <span>{label(member)}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )
      })}
      <FillColorSwatches />
    </div>
  )
}

/**
 * 前景 / 背景色块，放在工具条底部。
 *
 * Photoshop 把这个位置留给"当前颜色"，因为选色是几乎所有绘制动作的前置：
 * 放在工具条底部，视线不用离开左侧就能拿到；放在参数栏里则会随工具切换消失。
 *
 * 两个方块前后叠放，露出的上片是前景、下片是背景。点击任意一片调色，
 * 箭头交换两者——这是用户已经形成的肌肉记忆，不需要图注解释。
 */
function FillColorSwatches(): React.ReactNode {
  const { t } = useI18n()
  const colors = useSyncExternalStore(subscribeFillColors, getFillColors, getFillColors)

  return (
    <div className="canvasforge-color-swatches" data-canvasforge-region="color-swatches">
      <label
        className="canvasforge-color-swatch canvasforge-color-swatch-foreground"
        data-canvasforge-color="foreground"
        title={t('editor.fill.foreground')}
      >
        <span style={{ background: colors.foreground }} aria-hidden="true" />
        <input
          type="color"
          aria-label={t('editor.fill.foreground')}
          value={colors.foreground}
          onChange={(event) => setFillForeground(event.target.value)}
        />
      </label>
      <label
        className="canvasforge-color-swatch canvasforge-color-swatch-background"
        data-canvasforge-color="background"
        title={t('editor.fill.background')}
      >
        <span style={{ background: colors.background }} aria-hidden="true" />
        <input
          type="color"
          aria-label={t('editor.fill.background')}
          value={colors.background}
          onChange={(event) => setFillBackground(event.target.value)}
        />
      </label>
      <button
        type="button"
        className="canvasforge-color-swap"
        data-canvasforge-color-swap
        title={t('editor.fill.swap')}
        aria-label={t('editor.fill.swap')}
        onClick={() => swapFillColors()}
      >
        ⇄
      </button>
      <button
        type="button"
        className="canvasforge-color-reset"
        data-canvasforge-color-reset
        title={t('editor.fill.reset')}
        aria-label={t('editor.fill.reset')}
        onClick={() => resetFillColors()}
      >
        <span aria-hidden="true" />
      </button>
    </div>
  )
}
