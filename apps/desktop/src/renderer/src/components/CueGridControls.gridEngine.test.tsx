// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditableGrid } from '../../../shared/gridEdit'
import i18n from '../i18n'
import { gridResultView } from '../lib/gridResultView'
import { CueGridControls } from './CueGridControls'

// The whole file runs with an engine that has an opinion. The controls with the engine the app
// is built with by default are in CueGridControls.test.tsx, untouched.
vi.mock('../../../shared/gridEngine', async () => {
  const { fixtureGridEngine } = await import('../../../shared/gridEngine/fixture')
  return { gridEngine: fixtureGridEngine }
})

beforeEach(async () => {
  await i18n.changeLanguage('es')
})

describe('CueGridControls with a grid engine that lays on the beat it hears', () => {
  // The DJ sees the grid land over the wave and has ⌘Z, so full screen's Cuadrar lays the grid
  // where the engine hears the beat, over the side the program's lines sit nearer.
  it('puts a grid 3/8 of a beat off onto the beat the engine lays', () => {
    const phases = Array.from({ length: 50 }, (_, i) => ({ ms: 4000 + i * 6400, firstMs: 0 }))
    const onFit = vi.fn<(grid: EditableGrid) => void>()
    render(
      <CueGridControls
        grid={{ bpm: 150, anchorMs: 150 }}
        disabledReason={null}
        fit={{ bpm: 150, firstMs: 0, phases, engineData: { lays: 1 } }}
        needsFix={true}
        view={gridResultView(i18n.t, 'es', '201', {
          result: null,
          measuring: false,
          otherAudio: false,
          gate: null,
          noKicks: false,
          off: null,
        })}
        playheadMs={4046}
        onChange={vi.fn()}
        onFit={onFit}
        onDone={vi.fn()}
        dragArmed={false}
        onDragArmed={vi.fn()}
        magnet={true}
        onMagnet={vi.fn()}
        magnetReason={null}
        zones={false}
      />,
    )
    fireEvent.click(screen.getByTestId('cues-grid-auto'))
    const { anchorMs } = onFit.mock.calls[0][0]
    expect(anchorMs - Math.round(anchorMs / 400) * 400).toBeCloseTo(0, 3)
  })
})
