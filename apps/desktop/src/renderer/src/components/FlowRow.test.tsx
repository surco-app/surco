// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type CueFlow, MIX_IN, REKORDBOX_PHRASES } from '../../../shared/cueFlows'
import { ALL_SLOTS, flowOutcome } from '../../../shared/cueRules'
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
    expect(screen.getByTestId(`${id}-description`)).toHaveClass('line-clamp-2')
  })
})
