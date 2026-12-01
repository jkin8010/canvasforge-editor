/**
 * 可执行动作候选列表。
 *
 * 两类信息刻意分开：
 * - **动作**（本组件）：意图，如「左对齐」「紧凑 8px」；
 * - **参数**（属性面板其余部分）：数值，如宽高、颜色、字号。
 * 混排会让用户分不清自己在改数值还是在做一件事。
 *
 * 悬停时给出**变更清单**（不真改文档）：动作会一次重排多个图层，
 * 点错一次的代价是整行位移，靠撤销回退体验不好。预览先解决"看清会改成什么"。
 */

import { useState } from 'react'

import { useEditor } from '../../editor/editor-context.js'
import { describePatches, listCandidates } from '../../../core/actions/types.js'
import { ensureBuiltinDesignActions } from '../../../core/actions/builtin/index.js'
import { useI18n } from '../../../i18n/index.js'

export function ActionCandidates(): React.ReactNode {
  const { t } = useI18n()
  const { document, selection, applyPatches } = useEditor()
  const [hovered, setHovered] = useState<{ key: string; details: readonly string[] } | null>(null)

  // 注册是幂等的；放在渲染期调用即可，不引入额外生命周期。
  ensureBuiltinDesignActions()

  const candidates = listCandidates({ document, selection })
  if (candidates.length === 0) return null

  // 多选时以**最后选中**的图层为参照（Figma 的惯例：关键对象是你最后点的那个）。
  // 单选时不给参考——参照自身没有意义，给了也只会让参照类动作白占位置。
  const context = {
    document,
    selection,
    ...(selection.length >= 2 ? { referenceLayerId: selection[selection.length - 1] } : {}),
  }

  return (
    <div className="canvasforge-action-candidates" data-canvasforge-region="action-candidates">
      <span className="canvasforge-property-label">{t('panel.canvasforge.builtin.properties.actions.title')}</span>
      <div className="canvasforge-action-candidates-list">
        {candidates.map((candidate) => {
          const key = candidate.kind + '/' + candidate.label
          return (
            <button
              key={key}
              type="button"
              className="canvasforge-action-candidate"
              data-canvasforge-action-candidate={key}
              title={candidate.description}
              onMouseEnter={() => {
                const patches = candidate.expand(context)
                setHovered({
                  key,
                  details:
                    patches.length === 0
                      ? [t('panel.canvasforge.builtin.properties.actions.noop')]
                      : describePatches(patches, document),
                })
              }}
              onMouseLeave={() => setHovered((current) => (current?.key === key ? null : current))}
              onFocus={() => {
                const patches = candidate.expand(context)
                setHovered({
                  key,
                  details:
                    patches.length === 0
                      ? [t('panel.canvasforge.builtin.properties.actions.noop')]
                      : describePatches(patches, document),
                })
              }}
              onBlur={() => setHovered((current) => (current?.key === key ? null : current))}
              onClick={() => {
                const patches = candidate.expand(context)
                if (patches.length === 0) return
                void applyPatches(patches, candidate.label)
              }}
            >
              {candidate.label}
            </button>
          )
        })}
      </div>
      {hovered && (
        <div className="canvasforge-action-preview" role="status" data-canvasforge-action-preview={hovered.key}>
          {hovered.details.map((detail, index) => (
            <span key={detail + index} className="canvasforge-action-preview-line">
              {detail}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
