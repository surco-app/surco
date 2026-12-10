// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import '../i18n'
import { resetRowWaves } from '../lib/rowWaves'
import { RowWave } from './RowWave'

beforeEach(() => {
  ;(window as unknown as { api: Partial<Api> }).api = {
    rowWaves: vi.fn<Api['rowWaves']>(async () => ({
      '/a.DAT': Array(100).fill(0.5),
      '/m/new.aiff': Array(100).fill(0.4),
    })),
  }
})
afterEach(() => {
  cleanup()
  resetRowWaves()
})

const request = { path: '/m/a.wav', analysisPath: '/a.DAT' }
const cues = [
  { ms: 0, kind: 1, color: 42 },
  { ms: 32000, kind: 0, color: null },
  { ms: 64000, kind: 2, color: 22 },
]

describe('RowWave', () => {
  // Words in every unanalysed row turned a list fresh from a library into a column of the
  // same sentence, and the dashed line that replaced them looked like a playlist separator
  // under the row. The slot holds a disabled stand-in wave instead, in faint ink so it never
  // passes for the track's own, and the sentence goes to screen readers.
  it('marks a track rekordbox has not analysed with a disabled stand-in wave, and names it for screen readers', () => {
    render(
      <RowWave
        request={{ path: '/m/new.aiff' }}
        cues={[]}
        durationSec={370}
        pending={false}
        active
        unanalyzed="rekordbox"
      />,
    )
    expect(screen.getByTestId('track-unanalyzed').querySelector('path')).toHaveAttribute(
      'fill',
      'var(--color-fg-faint)',
    )
    expect(screen.queryByTestId('track-wave-bars')).not.toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Not analyzed in rekordbox' })).toBeInTheDocument()
  })

  // Cues set by hand on a track rekordbox has not analysed were drawn over the note that
  // stood in for the wave, letters on top of words. Surco measured the wave when those
  // cues were set, so the row draws it under them as any row does, in faint ink because it
  // is Surco's and not rekordbox's, and a dashed ring says what is missing.
  it('draws Surco’s own wave in faint ink under cues set on a track rekordbox has not analysed', async () => {
    render(
      <RowWave
        request={{ path: '/m/new.aiff' }}
        cues={cues}
        durationSec={128}
        pending={false}
        active
        unanalyzed="rekordbox"
      />,
    )
    const bars = await screen.findByTestId('track-wave-bars')
    expect(bars.querySelector('path')).toHaveAttribute('fill', 'var(--color-fg-faint)')
    expect(screen.queryByTestId('track-unanalyzed')).not.toBeInTheDocument()
    expect(screen.getByTestId('track-unanalyzed-mark')).toBeInTheDocument()
    expect(screen.getByTestId('track-wave')).toHaveAccessibleName(
      '2 hot cues. Not analyzed in rekordbox',
    )
  })

  it('never writes the note under cues, even before Surco’s wave arrives', () => {
    ;(window as unknown as { api: Partial<Api> }).api = {
      rowWaves: vi.fn<Api['rowWaves']>(async () => ({})),
    }
    render(
      <RowWave
        request={{ path: '/m/new.aiff' }}
        cues={cues}
        durationSec={128}
        pending={false}
        active
        unanalyzed="rekordbox"
      />,
    )
    expect(screen.queryByTestId('track-unanalyzed')).not.toBeInTheDocument()
    expect(screen.getByTestId('track-unanalyzed-mark')).toBeInTheDocument()
  })

  it('keeps the note, and no wave, while the track has no cues', async () => {
    render(
      <RowWave
        request={{ path: '/m/new.aiff' }}
        cues={[]}
        durationSec={128}
        pending={false}
        active
        unanalyzed="rekordbox"
      />,
    )
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.getByTestId('track-unanalyzed')).toBeInTheDocument()
    expect(screen.queryByTestId('track-wave-bars')).not.toBeInTheDocument()
    expect(screen.queryByTestId('track-unanalyzed-mark')).not.toBeInTheDocument()
  })

  it('draws an analysed track’s wave in the accent', async () => {
    render(<RowWave request={request} cues={cues} durationSec={128} pending={false} active />)
    const bars = await screen.findByTestId('track-wave-bars')
    expect(bars.querySelector('path')).toHaveAttribute('fill', 'var(--color-accent)')
    expect(screen.queryByTestId('track-unanalyzed-mark')).not.toBeInTheDocument()
  })

  it('stays quiet about analysis for a track rekordbox has analysed', async () => {
    render(<RowWave request={request} cues={[]} durationSec={128} pending={false} active />)
    await screen.findByTestId('track-wave-bars')
    expect(screen.queryByTestId('track-unanalyzed')).not.toBeInTheDocument()
  })

  // A converting row used to swap its wave for a line of words, and the DJ lost the track
  // they were watching. The wave stays where it is, faint, and fills in the accent as far as
  // the conversion has come; at the end the fill covers it and it is the ordinary wave again.
  it('fills the wave as far as the conversion has come, over a faint copy of the whole wave', async () => {
    render(
      <RowWave
        request={request}
        cues={cues}
        durationSec={128}
        pending={false}
        active
        progress={0.85}
      />,
    )
    const ghost = await screen.findByTestId('track-wave-bars')
    const fill = screen.getByTestId('track-convert-fill')
    expect(fill.style.clipPath).toBe('inset(0px 15% 0px 0px)')
    expect(fill.querySelector('path')?.getAttribute('d')).toBe(
      ghost.querySelector('path')?.getAttribute('d'),
    )
    expect(ghost).toHaveAttribute('opacity', '0.25')
    expect(screen.getAllByTestId('track-hot-cue')).toHaveLength(2)
  })

  // Before the wave arrives there is nothing to fill, and a row with no visible progress
  // reads as stalled; a flat line carries the same fill until the bars land.
  it('fills a flat line while the wave has not arrived', () => {
    ;(window as unknown as { api: Partial<Api> }).api = {
      rowWaves: vi.fn<Api['rowWaves']>(async () => ({})),
    }
    render(
      <RowWave
        request={request}
        cues={[]}
        durationSec={128}
        pending={false}
        active
        progress={0.2}
      />,
    )
    expect(screen.queryByTestId('track-wave-bars')).not.toBeInTheDocument()
    expect(screen.getByTestId('track-convert-fill').style.clipPath).toBe('inset(0px 80% 0px 0px)')
  })

  it('draws no progress on a row that is not converting', async () => {
    render(<RowWave request={request} cues={[]} durationSec={128} pending={false} active />)
    expect(await screen.findByTestId('track-wave-bars')).not.toHaveAttribute('opacity', '0.25')
    expect(screen.queryByTestId('track-convert-fill')).not.toBeInTheDocument()
  })

  it('draws the wave once it arrives', async () => {
    render(<RowWave request={request} cues={[]} durationSec={128} pending={false} active />)
    expect(await screen.findByTestId('track-wave-bars')).toBeInTheDocument()
  })

  it('asks nothing until its row is on screen, yet draws a wave it already knows', async () => {
    const { rerender } = render(
      <RowWave request={request} cues={[]} durationSec={128} pending={false} active={false} />,
    )
    await new Promise((r) => setTimeout(r, 30))
    expect(window.api.rowWaves).not.toHaveBeenCalled()
    rerender(<RowWave request={request} cues={[]} durationSec={128} pending={false} active />)
    expect(await screen.findByTestId('track-wave-bars')).toBeInTheDocument()
    rerender(
      <RowWave request={request} cues={[]} durationSec={128} pending={false} active={false} />,
    )
    expect(screen.getByTestId('track-wave-bars')).toBeInTheDocument()
  })

  it('places hot cues as lettered squares and memory cues as triangles along the track', () => {
    render(<RowWave request={request} cues={cues} durationSec={128} pending={false} active />)
    const hot = screen.getAllByTestId('track-hot-cue')
    expect(hot.map((h) => h.textContent)).toEqual(['A', 'B'])
    expect(hot[1].style.left).toContain('50%')
    expect(hot[1].style.transform).toBe('translateX(-50%)')
    expect(screen.getAllByTestId('track-memory-cue')).toHaveLength(1)
    expect(screen.getByTestId('track-wave')).toHaveAccessibleName('2 hot cues')
  })

  it('draws a CALL at the height of its hot cue, centred, behind the square', () => {
    render(
      <RowWave
        request={request}
        cues={[
          { ms: 0, kind: 1, color: 42 },
          { ms: 0, kind: 0, color: null },
        ]}
        durationSec={128}
        pending={false}
        active
      />,
    )
    const hot = screen.getByTestId('track-hot-cue')
    const call = screen.getByTestId('track-memory-cue')
    expect(call.style.left).toBe(hot.style.left)
    expect(call.style.transform).toBe('translateX(-50%)')
    expect(hot.style.transform).toBe('translateX(-50%)')
    expect(call.style.top).toBe(hot.style.top)
    expect(call.compareDocumentPosition(hot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('puts every CALL at the top height, the drop alone and the ones behind hot cues', () => {
    render(
      <RowWave
        request={request}
        cues={[
          { ms: 0, kind: 1, color: 42 },
          { ms: 0, kind: 0, color: null },
          { ms: 64000, kind: 0, color: null },
        ]}
        durationSec={128}
        pending={false}
        active
      />,
    )
    expect(new Set(screen.getAllByTestId('track-memory-cue').map((c) => c.style.top))).toEqual(
      new Set(['0px']),
    )
  })

  it('draws one triangle for memory cues stacked at the same spot, as collections passed through Traktor carry them', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const stacked = [
      { ms: 32000, kind: 0, color: null },
      { ms: 32000, kind: 0, color: null },
      { ms: 48000, kind: 0, color: null },
    ]
    render(<RowWave request={request} cues={stacked} durationSec={128} pending={false} active />)
    expect(screen.getAllByTestId('track-memory-cue')).toHaveLength(2)
    expect(error).not.toHaveBeenCalled()
    error.mockRestore()
  })

  it('draws no cue it cannot place, for a track with no length or a cue past the end', () => {
    const { rerender } = render(
      <RowWave request={request} cues={cues} durationSec={0} pending={false} active />,
    )
    expect(screen.queryAllByTestId('track-hot-cue')).toHaveLength(0)
    rerender(
      <RowWave
        request={request}
        cues={[{ ms: 999000, kind: 1, color: null }]}
        durationSec={128}
        pending={false}
        active
      />,
    )
    expect(screen.queryAllByTestId('track-hot-cue')).toHaveLength(0)
  })

  it('draws cues still waiting for rekordbox hollow', () => {
    render(<RowWave request={request} cues={cues} durationSec={128} pending active />)
    expect(screen.getByTestId('track-wave')).toHaveAttribute('data-pending', 'true')
    expect(screen.getByTestId('track-wave')).toHaveAccessibleName(
      '2 hot cues waiting for rekordbox',
    )
  })

  it('paints each cue in the colour rekordbox gives it', () => {
    render(<RowWave request={request} cues={cues} durationSec={128} pending={false} active />)
    const [a, b] = screen.getAllByTestId('track-hot-cue')
    expect(a).toHaveStyle({ backgroundColor: '#e62828' })
    expect(b).toHaveStyle({ backgroundColor: '#28e214' })
    expect(screen.getByTestId('track-memory-cue')).toHaveStyle({ borderTopColor: '#e62828' })
  })

  it('keeps a waiting cue hollow in its own colour', () => {
    render(<RowWave request={request} cues={cues} durationSec={128} pending active />)
    const [a] = screen.getAllByTestId('track-hot-cue')
    expect(a).toHaveStyle({ borderColor: '#e62828', color: '#e62828' })
  })

  it('marks a track whose cues wait for rekordbox even before it has any hot cue', () => {
    render(<RowWave request={request} cues={[]} durationSec={128} pending active />)
    expect(screen.getByTestId('track-cue-pending')).toBeInTheDocument()
    expect(screen.getByTestId('track-wave')).toHaveAccessibleName('Cues waiting for rekordbox')
  })

  it('draws each pending Auto marcar proposal as a dashed line where it falls', () => {
    render(
      <RowWave
        request={request}
        cues={[]}
        durationSec={200}
        pending={false}
        active
        proposals={[50000, 150000]}
      />,
    )
    const lines = screen.getAllByTestId('track-wave-proposal')
    expect(lines.map((l) => l.style.left)).toEqual(['25%', '75%'])
  })
})
