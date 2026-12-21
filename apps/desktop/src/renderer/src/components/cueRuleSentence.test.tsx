// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BUNDLED_FLOWS, type CueRule } from '../../../shared/cueFlows'
import { cueRuleSentence } from '../../../shared/cueRuleSentence'
import i18n from '../i18n'
import { CueRuleRow } from './CueRuleRow'

afterEach(cleanup)

const SWATCH = /^cue-rule-0-color-(\d+)$/

// What a DJ reads on the row: the words and the current choice of every token, menus closed.
// Left out is what is never read as part of the sentence: the rule number (aria-hidden), the
// remove button (an icon) and colour squares that only show a colour. A square's distance is
// on screen, and the squares stand apart, so each one is its own word. A square with its own
// conditions shows them only as a border; its accessible name says them, and the sentence
// must too, or the web would promise a cue Surco leaves out. They open with a full stop, so
// they hang on the word before them, the square's distance or the colour mode.
function rowText(row: HTMLElement): string {
  let text = ''
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      text += node.textContent ?? ''
      return
    }
    if (!(node instanceof HTMLElement) || node.getAttribute('aria-hidden') === 'true') return
    const slot = node.dataset.testid?.match(SWATCH)?.[1]
    if (slot !== undefined) {
      if (node.textContent) text += ` ${node.textContent}`
      if (node.dataset.own) {
        const name = i18n.t('settings.cueFlows.block.color', { n: Number(slot) + 1 })
        const conditions = (node.getAttribute('aria-label') ?? '').slice(name.length)
        text = text.trimEnd() + conditions
      }
      return
    }
    node.childNodes.forEach(walk)
  }
  walk(row)
  return text.replace(/\s+/g, ' ').trim()
}

function rowOf(rule: CueRule): string {
  render(<CueRuleRow rule={rule} index={0} onChange={vi.fn()} onRemove={vi.fn()} />)
  const text = rowText(screen.getByTestId('cue-rule-0'))
  cleanup()
  return text
}

const say = (rule: CueRule, lng: string) => cueRuleSentence(rule, i18n.t, lng)

const LANGUAGES = ['ca', 'de', 'en', 'es', 'fr', 'it', 'ja', 'pt-BR']

const RULES = BUNDLED_FLOWS.flatMap((flow) =>
  flow.rules.map((rule, i) => ({ name: `${flow.id} rule ${i + 1}`, rule })),
)

describe('cueRuleSentence', () => {
  it('has bundled rules to compare, so the test below can never pass on an empty list', () => {
    expect(RULES.length).toBeGreaterThan(0)
  })

  for (const lng of LANGUAGES) {
    it(`reads like its row in ${lng}, so the web never says a rule differently from Settings`, async () => {
      await i18n.changeLanguage(lng)
      try {
        for (const { name, rule } of RULES) expect(say(rule, lng), name).toBe(rowOf(rule))
      } finally {
        await i18n.changeLanguage('en')
      }
    })
  }

  it('says the conditions a repetition has of its own in the words of its colour square, which the bundled flows never use', async () => {
    const rules: CueRule[] = [
      {
        from: 'drop',
        direction: 'back',
        bars: 16,
        repeat: 3,
        when: 'fits',
        place: 'both',
        color: { each: [1, 22, 42] },
        whenEach: ['rule', 'before:32', 'fits+in:up|down'],
      },
      {
        from: 'chorus',
        direction: 'forward',
        bars: 8,
        repeat: 2,
        when: 'room',
        gap: 4,
        place: 'hot',
        color: { fixed: 5 },
        whenEach: ['all:after:16+in:chorus'],
      },
    ]
    for (const lng of LANGUAGES) {
      await i18n.changeLanguage(lng)
      try {
        for (const rule of rules) {
          const row = rowOf(rule)
          expect(row).not.toBe(rowOf({ ...rule, whenEach: undefined }))
          expect(say(rule, lng)).toBe(row)
        }
      } finally {
        await i18n.changeLanguage('en')
      }
    }
  })
})
