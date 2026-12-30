import { describe, expect, it } from 'vitest'
import type { EditableGrid } from '../../../shared/gridEdit'
import { gridGate } from './gridGate'

const GRID: EditableGrid = { bpm: 128, anchorMs: 0 }
const ZONED: EditableGrid = {
  bpm: 128,
  anchorMs: 0,
  zones: [{ fromMs: 60000, bpm: 130, anchorMs: 60010 }],
}
const open = {
  contentId: '103',
  read: { analysed: true, clockLeadMs: null },
  grid: GRID,
  onSurcoGrid: false,
}

describe('gridGate', () => {
  it('closes the grid where the editor closes Auto', () => {
    expect(gridGate(open)).toBeNull()
    expect(gridGate({ ...open, contentId: 'serato:/a.mp3' })).toBe('editor.cues.grid.serato')
    expect(gridGate({ ...open, contentId: 'traktor:/a.mp3' })).toBe('editor.cues.grid.unmeasured')
    expect(
      gridGate({ ...open, contentId: 'traktor:/a.mp3', read: { analysed: true, clockLeadMs: 26 } }),
    ).toBeNull()
    expect(gridGate({ ...open, read: { analysed: false } })).toBe('editor.cues.grid.provisional')
    expect(gridGate({ ...open, onSurcoGrid: true })).toBe('editor.cues.grid.surcoDraft')
    expect(gridGate({ ...open, grid: null })).toBe('editor.cues.grid.varying')
    expect(gridGate({ ...open, grid: ZONED })).toBeNull()
    expect(
      gridGate({
        ...open,
        contentId: 'engine:7',
        read: { analysed: true, clockLeadMs: 0 },
        grid: ZONED,
      }),
    ).toBe('editor.cues.grid.varying')
  })

  // Markers on one tempo read as a plain grid, but Surco writes a single one: moved here, the
  // save was refused and took the cues with it.
  it('closes a Traktor grid with several markers even where they all keep one tempo', () => {
    const read = { analysed: true, clockLeadMs: 0, severalGridMarkers: true as const }
    expect(gridGate({ ...open, contentId: 'traktor:/a.flac', read })).toBe(
      'editor.cues.grid.markers',
    )
  })

  // A grid fitted to the file that plays would be written inside an analysis of another audio.
  it('closes the grid of a track whose program analysed another audio, before any other reason', () => {
    const other = { analysed: true, clockLeadMs: null, analysisMs: 389_170, fileMs: 411_340 }
    expect(gridGate({ ...open, read: other })).toBe('editor.cues.grid.otherAudio')
    expect(gridGate({ ...open, read: other, onSurcoGrid: true })).toBe(
      'editor.cues.grid.otherAudio',
    )
    expect(gridGate({ ...open, read: { ...other, fileMs: 389_200 } })).toBeNull()
  })

  // Relocated, the draft's grid is on today's audio, and its save writes today's wave too.
  it("opens the grid of such a track once its draft is relocated onto today's audio", () => {
    const other = { analysed: true, clockLeadMs: null, analysisMs: 389_170, fileMs: 411_340 }
    expect(gridGate({ ...open, read: other, relocated: true })).toBeNull()
  })
})
