import { describe, expect, it } from 'vitest'

import { playgroundScenarios } from '../../playground/fixture-documents.js'
import { enUS } from '../../src/i18n/bundles/en-US.js'
import { zhCN } from '../../src/i18n/bundles/zh-CN.js'

/**
 * 回归：Playground「场景」下拉必须显示真实场景名。
 *
 * 曾出现的问题：大量场景的 i18n key 被误嵌套在 `scenarios.cutout` 内部，
 * 导致 `t('editor.playground.scenarios.<id>.label')` 查不到、下拉显示回退文案 "Label"。
 * 本测试直接遍历场景清单的 `labelKey`，要求两种语言都能在该路径解析出字符串。
 */

function resolveMessage(bundle: unknown, key: string): unknown {
  let current: unknown = bundle
  for (const segment of key.split('.')) {
    if (typeof current !== 'object' || current === null || !(segment in current)) return undefined
    current = (current as Record<string, unknown>)[segment]
  }
  return current
}

describe('playground scenario labels resolve in every locale', () => {
  it('exports more than three scenarios (guard against a truncated list)', () => {
    expect(playgroundScenarios.length).toBeGreaterThan(10)
  })

  it.each(playgroundScenarios.map((scenario) => [scenario.id, scenario.labelKey] as const))(
    '%s resolves a label and description in zh-CN and en-US',
    (_id, labelKey) => {
      const descriptionKey = labelKey.replace(/\.label$/, '.description')
      for (const [locale, bundle] of [['zh-CN', zhCN], ['en-US', enUS]] as const) {
        const label = resolveMessage(bundle, labelKey)
        const description = resolveMessage(bundle, descriptionKey)
        expect(typeof label, `${locale} label for ${labelKey}`).toBe('string')
        expect(typeof description, `${locale} description for ${descriptionKey}`).toBe('string')
        expect(label, `${locale} ${labelKey} must not fall back to "Label"`).not.toBe('Label')
      }
    },
  )
})
