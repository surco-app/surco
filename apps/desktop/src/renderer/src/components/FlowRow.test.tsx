// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type CueFlow, MIX_IN, REKORDBOX_PHRASES, START_AND_DROP } from '../../../shared/cueFlows'
import { ALL_SLOTS, flowOutcome } from '../../../shared/cueRules'
import { hotCueColor } from '../../../shared/rekordboxCueColors'
import i18n from '../i18n'
import { flowOption } from './FlowRow'
import { Select } from './Select'

vi.mock('../../../shared/cueRules', async (actual) => {
  const real = await actual<typeof import('../../../shared/cueRules')>()
  return { ...real, flowOutcome: vi.fn(real.flowOutcome) }
})

afterEach(cleanup)

const FLOWS: CueFlow[] = [1, 2, 4, 8, 12, 16, 24, 32, 48, 64].flatMap((bars) =>
  (['hot', 'call'] as const).map((place) => ({
    ...MIX_IN,
    id: `own-${bars}-${place}`,
    name: `Own ${bars} ${place}`,
    rules: [{ ...MIX_IN.rules[0], bars, place }],
  })),
)

function picker(flows: CueFlow[]) {
  return (
    <Select
      testid="flow"
      label="Flow"
      value={flows[0].id}
      onChange={() => {}}
      options={flows.map((f) => flowOption(f, i18n.t, 'flow', ALL_SLOTS))}
    />
  )
}

// The editor builds its picker on every render, playing included, and Settings hands it a
// fresh copy of every flow on each change it saves. Planning runs the rule engine twice a flow.
describe('the flow picker’s planning', () => {
  it('plans nothing while closed and each of twenty flows once across copies and openings', () => {
    const plans = vi.mocked(flowOutcome)
    const { rerender } = render(picker(FLOWS))
    rerender(picker(structuredClone(FLOWS)))
    expect(plans).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('flow'))
    expect(plans).toHaveBeenCalledTimes(2 * FLOWS.length)
    fireEvent.keyDown(screen.getByTestId('flow-listbox'), { key: 'Escape' })
    rerender(picker(structuredClone(FLOWS)))
    fireEvent.click(screen.getByTestId('flow'))
    expect(screen.getByTestId('flow-option-own-64-call-row')).toBeInTheDocument()
    expect(plans).toHaveBeenCalledTimes(2 * FLOWS.length)
  })
})

// A row that grew with its words would move the rows under it and widen the picker with the
// language, so the box is fixed and a long name or line gives way inside it.
describe('a flow row', () => {
  it('keeps its fixed box and cuts a long name and a long line inside it', () => {
    const long: CueFlow = { ...REKORDBOX_PHRASES, name: 'Subidón '.repeat(30) }
    render(
      <Select
        testid="flow"
        label="Flow"
        value={long.id}
        onChange={() => {}}
        options={[flowOption(long, i18n.t, 'flow', ALL_SLOTS)]}
      />,
    )
    fireEvent.click(screen.getByTestId('flow'))
    const id = `flow-option-${long.id}`
    expect(screen.getByTestId(`${id}-row`)).toHaveClass('h-11', 'grid-cols-[216px_304px_28px]')
    expect(screen.getByTestId(`${id}-name`)).toHaveClass('truncate')
    expect(screen.getByTestId(`${id}-description`)).toHaveClass('line-clamp-2', 'text-balance')
  })
})

// Balancing the lines broke Japanese inside a word («アウト / ロ»), as Japanese has no spaces to
// break at. The page carries the language, so the browser breaks Japanese between phrases and
// leaves the other languages balanced at their spaces.
describe('a flow row’s line', () => {
  it('breaks Japanese between phrases and keeps every language balanced', () => {
    render(
      <Select
        testid="flow"
        label="Flow"
        value={REKORDBOX_PHRASES.id}
        onChange={() => {}}
        options={[flowOption(REKORDBOX_PHRASES, i18n.t, 'flow', ALL_SLOTS)]}
      />,
    )
    fireEvent.click(screen.getByTestId('flow'))
    expect(screen.getByTestId(`flow-option-${REKORDBOX_PHRASES.id}-description`)).toHaveClass(
      'text-balance',
      '[word-break:auto-phrase]',
    )
  })
})

// The description column is narrow, and Spanish broke «hot / cue» over its two lines, which
// read as two words. The term is one, so it is drawn in a span that does not break; the
// string and what a screen reader hears stay as they are.
describe('a flow’s description', () => {
  it('keeps «hot cue» on one line where a language writes it as two words', async () => {
    await i18n.changeLanguage('es')
    try {
      render(
        <Select
          testid="flow"
          label="Flow"
          value={REKORDBOX_PHRASES.id}
          onChange={() => {}}
          options={[flowOption(REKORDBOX_PHRASES, i18n.t, 'flow', ALL_SLOTS)]}
        />,
      )
      fireEvent.click(screen.getByTestId('flow'))
      const id = `flow-option-${REKORDBOX_PHRASES.id}`
      expect(screen.getByTestId(`${id}-description`)).toHaveTextContent(
        /^Un CALL en cada drop y un hot cue donde empieza el outro$/,
      )
      const term = screen.getByTestId(`${id}-description-term`)
      expect(term).toHaveTextContent(/^hot cue$/)
      expect(term).toHaveClass('whitespace-nowrap')
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})

// Green and yellow squares stood out at 1.75:1 and 2.22:1 from the light theme's white row, so
// each one is edged in its own colour mixed towards the text, as a flow rule's own colour chip.
describe('a hot cue on the timeline', () => {
  it('is edged in its own colour darkened towards the text', () => {
    render(
      <Select
        testid="flow"
        label="Flow"
        value={START_AND_DROP.id}
        onChange={() => {}}
        options={[flowOption(START_AND_DROP, i18n.t, 'flow', ALL_SLOTS)]}
      />,
    )
    fireEvent.click(screen.getByTestId('flow'))
    const square = screen.getByTestId('flow-option-entrada-y-drop-square-A')
    expect(square.style.getPropertyValue('--cue')).toBe(hotCueColor(32))
    expect(square).toHaveClass('stroke-[color:color-mix(in_srgb,var(--cue)_75%,var(--color-fg))]')
  })
})
