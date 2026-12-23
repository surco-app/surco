// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NormalizeConfig, WaveformResult, WaveformScan } from '../../../shared/types'
import { createQueryClient } from '../lib/queryClient'
import { installApi } from '../test/api'
import '../i18n'

// Spied rather than stubbed: the redraw test counts how often the canvas is repainted,
// and everything else in this file needs the real helpers.
vi.mock('../lib/waveform', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/waveform')>()
  return { ...actual, drawWaveform: vi.fn(actual.drawWaveform) }
})

import { drawWaveform } from '../lib/waveform'
import { Strip, WaveformCompare, WaveformSolo } from './WaveformCompare'

const AFTER_COLOR = 'rgba(122, 162, 247, 0.8)'

const wave: WaveformResult = {
  peaks: [0.1, 0.9, 0.4, 1],
  rms: [0.05, 0.45, 0.2, 0.5],
  durationSec: 60,
}

const stereoWave: WaveformResult = {
  peaks: [0.1, 0.9, 0.4, 1],
  rms: [0.05, 0.45, 0.2, 0.5],
  durationSec: 60,
}

// The clip/channel scan now arrives from its own probe (window.api.waveformScan), so the
// clip marks and split lanes are mocked separately from the peaks.
const stereoScan: WaveformScan = {
  clipped: [false, false, false, true],
  channels: [
    { peaks: [0.1, 0.9, 0.4, 1], clipped: [false, false, false, true] },
    { peaks: [0.1, 0.2, 0.3, 0.4], clipped: [false, false, false, false] },
  ],
}

const CFG_NONE: NormalizeConfig = { mode: 'none', targetLufs: -14, truePeakDb: -1, peakDb: -1 }

function renderWithQuery(ui: React.ReactElement): ReturnType<typeof render> {
  const client = createQueryClient()
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

beforeEach(() => {
  // jsdom has no 2D canvas context (it logs a not-implemented error and returns
  // null); the draw helper already handles null, so stub it to keep the noise out.
  HTMLCanvasElement.prototype.getContext = vi.fn(() => null)
  // jsdom implements no PointerEvent either; aliasing it to MouseEvent lets fireEvent
  // carry clientX into the hover-readout handler (same trick as Waveform.test).
  ;(window as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent = window.MouseEvent
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Strip skeleton handoff', () => {
  const strip = (loading: boolean) => (
    <Strip
      wave={loading ? undefined : wave}
      loading={loading}
      loudness={undefined}
      color={AFTER_COLOR}
    />
  )

  it('fades the wave and everything drawn over it in while its box stays put, so the field the skeleton already showed does not blink', () => {
    const client = createQueryClient()
    const { rerender } = render(
      <QueryClientProvider client={client}>{strip(true)}</QueryClientProvider>,
    )
    rerender(<QueryClientProvider client={client}>{strip(false)}</QueryClientProvider>)
    expect(screen.getByTestId('waveform-strip')).toHaveAttribute('data-arriving')
    expect(screen.getByTestId('waveform-scroller')).not.toHaveAttribute('data-arriving')
  })

  it('shows a wave already decoded at once, since no skeleton stood in for it', () => {
    renderWithQuery(strip(false))
    expect(screen.getByTestId('waveform-strip')).not.toHaveAttribute('data-arriving')
  })
})

describe('WaveformCompare', () => {
  // The whole point of the pair: the "after" strip must decode the converted file,
  // not re-show the source — that's how a DJ sees what normalization actually did.
  it('decodes and labels both the source and the converted file', async () => {
    const waveform = vi.fn().mockResolvedValue(wave)
    ;(window as unknown as { api: unknown }).api = { waveform, cancelAnalysis: vi.fn() }
    renderWithQuery(<WaveformCompare inputPath="/m/a.wav" outputPath="/out/a.aiff" enabled />)
    expect(await screen.findByTestId('waveform-compare')).toBeInTheDocument()
    expect(screen.getByTestId('waveform-before')).toBeInTheDocument()
    expect(screen.getByTestId('waveform-after')).toBeInTheDocument()
    // Both strips are the open track's own A/B, so they decode at 'urgent' — the priority
    // useWaveform asks — to jump ahead of the selected track's 'high' passes and any sweep.
    await waitFor(() => expect(waveform).toHaveBeenCalledWith('/out/a.aiff', 'urgent'))
    expect(waveform).toHaveBeenCalledWith('/m/a.wav', 'urgent')
  })

  // The placeholder must be drawn through the same canvas raster as the real strips
  // (thin mirrored bars), so it previews the wave to come instead of reading as a
  // blocky graphic stamped over the panel.
  it('shows a canvas-drawn decoding skeleton per strip while the peaks are pending', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockReturnValue(new Promise<WaveformResult>(() => {})),
      waveformScan: vi.fn().mockResolvedValue(null),
    }
    renderWithQuery(<WaveformCompare inputPath="/m/a.wav" outputPath="/out/a.aiff" enabled />)
    const skeletons = await screen.findAllByTestId('waveform-compare-loading')
    expect(skeletons).toHaveLength(2)
    for (const skeleton of skeletons) expect(skeleton.tagName).toBe('CANVAS')
  })

  // The full-length decode is the heaviest analysis; a folded-away section must not
  // pay for it. Mirrors the spectrogram/loudness gating in QualitySection.
  it('does not decode while disabled', async () => {
    const waveform = vi.fn().mockResolvedValue(wave)
    ;(window as unknown as { api: unknown }).api = { waveform, cancelAnalysis: vi.fn() }
    renderWithQuery(
      <WaveformCompare inputPath="/m/a.wav" outputPath="/out/a.aiff" enabled={false} />,
    )
    await waitFor(() => expect(screen.getByTestId('waveform-compare')).toBeInTheDocument())
    expect(waveform).not.toHaveBeenCalled()
  })

  // Djotas's ask behind the whole block: after converting, the figures must be the
  // OUTPUT's real measurement, not the source's — that's how you know what
  // normalization actually applied. Each legend carries its own file's numbers.
  it('shows each file’s measured loudness in its legend', async () => {
    const loudness = vi.fn(async (path: string) => ({
      integratedLufs: path === '/out/a.aiff' ? -9.2 : -21.8,
      truePeakDb: path === '/out/a.aiff' ? -0.8 : -18.1,
      lra: 0,
      channelBalanceDb: null,
      dcOffset: null,
      noiseFloorDb: null,
      crestDb: null,
    }))
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue(wave),
      waveformScan: vi.fn().mockResolvedValue(null),
      loudness,
    }
    renderWithQuery(<WaveformCompare inputPath="/m/a.wav" outputPath="/out/a.aiff" enabled />)
    const before = await screen.findByTestId('waveform-before')
    const after = screen.getByTestId('waveform-after')
    await waitFor(() => expect(before).toHaveTextContent('-21.8 LUFS · -18.1 dBTP'))
    expect(after).toHaveTextContent('-9.2 LUFS · -0.8 dBTP')
  })

  // GitHub-style image diff: besides side-by-side, an overlaid view draws both
  // envelopes on one canvas so the gain difference reads directly — the legends
  // (and their figures) stay up regardless of the view.
  it('switches to an overlaid single canvas and back', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue(wave),
      waveformScan: vi.fn().mockResolvedValue(null),
      loudness: vi.fn().mockResolvedValue(null),
    }
    renderWithQuery(<WaveformCompare inputPath="/m/a.wav" outputPath="/out/a.aiff" enabled />)
    expect(await screen.findByTestId('waveform-side')).toBeInTheDocument()
    expect(screen.queryByTestId('waveform-overlay')).not.toBeInTheDocument()

    fireEvent.click(screen.getByTestId('waveform-view-overlay'))
    expect(screen.getByTestId('waveform-overlay')).toBeInTheDocument()
    expect(screen.queryByTestId('waveform-side')).not.toBeInTheDocument()
    expect(screen.getByTestId('waveform-before')).toBeInTheDocument()
    expect(screen.getByTestId('waveform-after')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('waveform-view-side'))
    expect(screen.getByTestId('waveform-side')).toBeInTheDocument()
  })

  it('fades the overlaid waves in while their box stays put, so the field the skeleton already showed does not blink', async () => {
    const decodes: ((result: WaveformResult) => void)[] = []
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn(
        () =>
          new Promise<WaveformResult>((resolve) => {
            decodes.push(resolve)
          }),
      ),
      waveformScan: vi.fn().mockResolvedValue(null),
      loudness: vi.fn().mockResolvedValue(null),
    }
    renderWithQuery(<WaveformCompare inputPath="/m/a.wav" outputPath="/out/a.aiff" enabled />)
    fireEvent.click(await screen.findByTestId('waveform-view-overlay'))
    await screen.findByTestId('waveform-compare-loading')
    await act(async () => {
      for (const decode of decodes) decode(wave)
    })
    await waitFor(() =>
      expect(screen.queryByTestId('waveform-compare-loading')).not.toBeInTheDocument(),
    )
    expect(screen.getByTestId('waveform-overlay-canvas')).toHaveAttribute('data-arriving')
    expect(screen.getByTestId('waveform-overlay')).not.toHaveAttribute('data-arriving')
  })

  it('shows the overlay at once when switched to after both waves decoded, since no skeleton stood in for it', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue(wave),
      waveformScan: vi.fn().mockResolvedValue(null),
      loudness: vi.fn().mockResolvedValue(null),
    }
    renderWithQuery(<WaveformCompare inputPath="/m/a.wav" outputPath="/out/a.aiff" enabled />)
    await screen.findByTestId('waveform-side')
    await waitFor(() =>
      expect(screen.queryByTestId('waveform-compare-loading')).not.toBeInTheDocument(),
    )
    fireEvent.click(screen.getByTestId('waveform-view-overlay'))
    expect(screen.getByTestId('waveform-overlay-canvas')).not.toHaveAttribute('data-arriving')
  })

  // On barely-changed audio the two envelopes cover each other and the overlay reads
  // as one wave — GitHub's onion-skin answer: a fade slider that crossfades the
  // "after" layer over the "before", so scrubbing it makes the difference move.
  it('offers an onion-skin fade slider in the overlaid view only', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue(wave),
      waveformScan: vi.fn().mockResolvedValue(null),
      loudness: vi.fn().mockResolvedValue(null),
    }
    renderWithQuery(<WaveformCompare inputPath="/m/a.wav" outputPath="/out/a.aiff" enabled />)
    await screen.findByTestId('waveform-side')
    expect(screen.queryByTestId('waveform-overlay-fade')).not.toBeInTheDocument()

    fireEvent.click(screen.getByTestId('waveform-view-overlay'))
    const fade = screen.getByTestId('waveform-overlay-fade') as HTMLInputElement
    expect(fade.value).toBe('0.5')
    fireEvent.change(fade, { target: { value: '0' } })
    expect(fade.value).toBe('0')
  })

  // A range from 0 to 1 is read out as "0.5", which says nothing about what is on screen;
  // the value text names how strongly the "after" layer shows.
  it('reads the fade out as how much of the after layer shows', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue(wave),
      waveformScan: vi.fn().mockResolvedValue(null),
      loudness: vi.fn().mockResolvedValue(null),
    }
    renderWithQuery(<WaveformCompare inputPath="/m/a.wav" outputPath="/out/a.aiff" enabled />)
    await screen.findByTestId('waveform-side')
    fireEvent.click(screen.getByTestId('waveform-view-overlay'))
    const fade = screen.getByTestId('waveform-overlay-fade')
    expect(fade).toHaveAttribute('aria-valuetext', 'After at 50%')
    fireEvent.change(fade, { target: { value: '0.2' } })
    expect(fade).toHaveAttribute('aria-valuetext', 'After at 20%')
  })

  // The comparison strips split into L/R lanes too — but only side by side; the
  // overlaid view already stacks two envelopes, and four lanes would be unreadable.
  it('offers the split-channels toggle in the side view only', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue(stereoWave),
      waveformScan: vi.fn().mockResolvedValue(stereoScan),
      loudness: vi.fn().mockResolvedValue(null),
    }
    renderWithQuery(<WaveformCompare inputPath="/m/a.wav" outputPath="/out/a.aiff" enabled />)
    await screen.findByTestId('waveform-side')
    expect(await screen.findByTestId('waveform-split')).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(screen.getByTestId('waveform-view-overlay'))
    expect(screen.queryByTestId('waveform-split')).not.toBeInTheDocument()
  })
})

// The pre-conversion view: the source's wave alone, with the same measured figures,
// so the normalization controls are tuned against what the file actually looks like.
// The strips were Tailwind's blue-400 and slate-400, outside Tokyo Night and fixed to the
// dark theme, so the light theme drew a pale blue on pale panels. They take the theme's own
// tokens now: the converted file in the accent, the source in the faint ink, clips in red.
describe('wave colours follow the theme', () => {
  const tokens = {
    '--color-accent': '#2959aa',
    '--color-fg-faint': '#61646f',
    '--color-danger': '#8c4351',
  }
  beforeEach(() => {
    for (const [k, v] of Object.entries(tokens)) document.documentElement.style.setProperty(k, v)
  })
  afterEach(() => {
    for (const k of Object.keys(tokens)) document.documentElement.style.removeProperty(k)
  })

  it('paints the converted file in the accent and the source in the faint ink', async () => {
    const waveform = vi.fn().mockResolvedValue(wave)
    ;(window as unknown as { api: unknown }).api = { waveform, cancelAnalysis: vi.fn() }
    vi.mocked(drawWaveform).mockClear()
    renderWithQuery(<WaveformCompare inputPath="/m/a.wav" outputPath="/out/a.aiff" enabled />)
    await waitFor(() => {
      const colours = vi.mocked(drawWaveform).mock.calls.map((c) => c[2]?.color)
      expect(colours).toContain('rgba(41, 89, 170, 0.8)')
      expect(colours).toContain('rgba(97, 100, 111, 0.7)')
    })
  })

  it('strikes clips in the theme red', async () => {
    vi.mocked(drawWaveform).mockClear()
    renderWithQuery(
      <Strip
        wave={{ ...wave, clipped: [false, false, false, true] }}
        loading={false}
        loudness={undefined}
        color="rgba(41, 89, 170, 0.8)"
      />,
    )
    await waitFor(() => {
      expect(drawWaveform).toHaveBeenCalledWith(
        expect.anything(),
        wave.peaks,
        expect.objectContaining({ clipColor: 'rgba(140, 67, 81, 0.95)' }),
      )
    })
  })
})

describe('Strip base raster at high zoom', () => {
  // At a deep zoom the base canvas is stretched to zoom×100% of the panel. Rasterizing it
  // to that full width made a canvas tens of thousands of pixels wide (×32 → ~32k px) — a
  // huge GPU bitmap that janked and could spill past its clip while the editor re-rendered
  // (the "waveform smeared across the app" report). Past the hi-res takeover zoom the sharp
  // detail comes from the separate hi-res canvas, so the base only needs a modest raster.
  it('caps the base canvas raster well below the giant full-zoom width when zoomed in', () => {
    // inputPath is what turns the hi-res canvas on past the takeover zoom — a zoomable
    // section always passes it, so the base becomes the mere backdrop the cap applies to.
    const { container } = renderWithQuery(
      <Strip
        wave={wave}
        loading={false}
        loudness={undefined}
        color={AFTER_COLOR}
        inputPath="/m/a.flac"
        zoom={32}
      />,
    )
    // The first canvas is the stretched base (the hi-res one carries data-testid).
    const base = container.querySelector('canvas') as HTMLCanvasElement
    // 600 × 32 would be 19200; the bug's OVERLAY_W path reached ~32640. Capped, the base
    // stays a few thousand pixels while the hi-res canvas covers the fine detail.
    expect(base.width).toBeLessThanOrEqual(8192)
  })

  it('keeps the full base raster at 1× where there is no hi-res canvas', () => {
    const { container } = renderWithQuery(
      <Strip wave={wave} loading={false} loudness={undefined} color={AFTER_COLOR} zoom={1} />,
    )
    const base = container.querySelector('canvas') as HTMLCanvasElement
    // At 1× the base IS the wave the user sees, so it keeps its full base raster
    // (the default CANVAS_W of the side-by-side columns).
    expect(base.width).toBe(600)
  })
})

describe('Strip view reporting', () => {
  // An overlay that renders only what shows needs the window the strip already
  // tracks internally; the callback hands it out without the overlay re-deriving
  // scroll math.
  it('reports the visible window to onViewChange', async () => {
    const onViewChange = vi.fn()
    renderWithQuery(
      <Strip
        wave={wave}
        loading={false}
        loudness={undefined}
        color={AFTER_COLOR}
        onViewChange={onViewChange}
      />,
    )
    await waitFor(() => expect(onViewChange).toHaveBeenCalledWith({ from: 0, to: 1 }))
  })

  // The dropped-audio shade lets a section that shows the whole file (declick,
  // loudness) still say which head and tail the staged trim will
  // cut — dimmed, so the wave never reshapes and a grid anchored to the original
  // file doesn't jump.
  it('shades the trimmed head and tail as fractions of the strip', () => {
    renderWithQuery(
      <Strip
        wave={wave}
        loading={false}
        loudness={undefined}
        color={AFTER_COLOR}
        trimShade={{ startFrac: 0.1, endFrac: 0.25 }}
      />,
    )
    expect(screen.getByTestId('waveform-trim-shade-start')).toHaveStyle({ width: '10%' })
    expect(screen.getByTestId('waveform-trim-shade-end')).toHaveStyle({ width: '25%' })
  })

  // No trim, no shade: an untrimmed track must not dim any of its own wave.
  it('draws no shade without a staged trim', () => {
    renderWithQuery(<Strip wave={wave} loading={false} loudness={undefined} color={AFTER_COLOR} />)
    expect(screen.queryByTestId('waveform-trim-shade-start')).not.toBeInTheDocument()
    expect(screen.queryByTestId('waveform-trim-shade-end')).not.toBeInTheDocument()
  })

  // A cut on only one side shades only that side.
  it('shades only the side that is trimmed', () => {
    renderWithQuery(
      <Strip
        wave={wave}
        loading={false}
        loudness={undefined}
        color={AFTER_COLOR}
        trimShade={{ startFrac: 0.15 }}
      />,
    )
    expect(screen.getByTestId('waveform-trim-shade-start')).toBeInTheDocument()
    expect(screen.queryByTestId('waveform-trim-shade-end')).not.toBeInTheDocument()
  })
})

describe('WaveformSolo', () => {
  it('decodes the source and shows its measured figures', async () => {
    const waveform = vi.fn().mockResolvedValue(wave)
    const loudness = vi.fn().mockResolvedValue({
      integratedLufs: -7.4,
      truePeakDb: 0.2,
      lra: 0,
      channelBalanceDb: null,
      dcOffset: null,
      noiseFloorDb: null,
      crestDb: null,
    })
    ;(window as unknown as { api: unknown }).api = { waveform, loudness, cancelAnalysis: vi.fn() }
    renderWithQuery(<WaveformSolo inputPath="/m/a.wav" enabled clipDb={-1} normalize={CFG_NONE} />)
    const solo = await screen.findByTestId('waveform-solo')
    await waitFor(() => expect(solo).toHaveTextContent('-7.4 LUFS · 0.2 dBTP'))
    // The solo strip is the open track's own wave — the one the user is looking at — so it
    // decodes at 'urgent', preempting the selected track's own 'high' passes as well as sweeps.
    expect(waveform).toHaveBeenCalledWith('/m/a.wav', 'urgent')
  })

  it('does not decode while disabled', async () => {
    const waveform = vi.fn().mockResolvedValue(wave)
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform,
      loudness: vi.fn().mockResolvedValue(null),
    }
    renderWithQuery(
      <WaveformSolo inputPath="/m/a.wav" enabled={false} clipDb={-1} normalize={CFG_NONE} />,
    )
    await waitFor(() => expect(screen.getByTestId('waveform-solo')).toBeInTheDocument())
    expect(waveform).not.toHaveBeenCalled()
  })

  // Djotas's peaks: the strip marks where the wave pokes over the active ceiling in
  // red, and the legend names the ceiling so the marks aren't a mystery color. No
  // clipping peak, no legend — a clean track must not warn.
  it('flags peaks over the ceiling in the legend', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      // 1.0 and 0.9 poke over -1 dB (0.891); the label carries the ceiling value.
      waveform: vi.fn().mockResolvedValue({ peaks: [0.1, 0.9, 0.4, 1], durationSec: 60 }),
      waveformScan: vi.fn().mockResolvedValue(null),
      loudness: vi.fn().mockResolvedValue(null),
    }
    renderWithQuery(<WaveformSolo inputPath="/m/a.wav" enabled clipDb={-1} normalize={CFG_NONE} />)
    expect(await screen.findByTestId('waveform-clipped')).toHaveTextContent('-1')
  })

  // The envelope holds sample peaks, so the marks compare dBFS against the ceiling's number.
  // Naming the ceiling in dB beside a dBTP setting read as a true-peak verdict it never was.
  it('names the flag in the unit the envelope measures', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue({ peaks: [0.1, 0.9, 0.4, 1], durationSec: 60 }),
      waveformScan: vi.fn().mockResolvedValue(null),
      loudness: vi.fn().mockResolvedValue(null),
    }
    renderWithQuery(<WaveformSolo inputPath="/m/a.wav" enabled clipDb={-1} normalize={CFG_NONE} />)
    expect(await screen.findByTestId('waveform-clipped')).toHaveTextContent(
      'Sample peaks over -1.0 dBFS',
    )
  })

  // With normalization off there is no dB line at all: the marks come from the
  // decoder's per-bucket true-clipping flags (native-rate samples pinned at full
  // scale, Audacity's exact criterion) and the label reads "Clipping".
  it('labels the decoded clipping flags as clipping', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue({ peaks: [0.1, 0.9, 0.4, 1], durationSec: 60 }),
      waveformScan: vi.fn().mockResolvedValue({ clipped: [false, false, false, true] }),
      loudness: vi.fn().mockResolvedValue(null),
    }
    renderWithQuery(<WaveformSolo inputPath="/m/a.wav" enabled normalize={CFG_NONE} />)
    expect(await screen.findByTestId('waveform-clipped')).toHaveTextContent('Clipping')
  })

  it('shows no clip flag for a hot master whose samples never pin full scale', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      // The envelope rides near full scale — loud mastering — but the decoder found
      // no pinned samples. Envelope thresholds painted tracks like this solid red;
      // the flags say what actually clipped: nothing.
      waveform: vi.fn().mockResolvedValue({ peaks: [0.9886, 0.995, 0.999], durationSec: 60 }),
      waveformScan: vi.fn().mockResolvedValue({ clipped: [false, false, false] }),
      loudness: vi.fn().mockResolvedValue(null),
    }
    renderWithQuery(<WaveformSolo inputPath="/m/a.wav" enabled normalize={CFG_NONE} />)
    await screen.findByTestId('waveform-solo')
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByTestId('waveform-clipped')).not.toBeInTheDocument()
  })

  it('shows no clip flag when the decoder could not scan for clipping', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      // No `clipped` field at all (the scan failed): no honest data, no red — the
      // envelope alone must never be promoted back into a clipping verdict.
      waveform: vi.fn().mockResolvedValue({ peaks: [0.1, 0.9, 1], durationSec: 60 }),
      waveformScan: vi.fn().mockResolvedValue(null),
      loudness: vi.fn().mockResolvedValue(null),
    }
    renderWithQuery(<WaveformSolo inputPath="/m/a.wav" enabled normalize={CFG_NONE} />)
    await screen.findByTestId('waveform-solo')
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByTestId('waveform-clipped')).not.toBeInTheDocument()
  })

  it('shows no clip flag when the wave stays under the ceiling', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue({ peaks: [0.1, 0.5, 0.4], durationSec: 60 }),
      waveformScan: vi.fn().mockResolvedValue(null),
      loudness: vi.fn().mockResolvedValue(null),
    }
    renderWithQuery(<WaveformSolo inputPath="/m/a.wav" enabled clipDb={-1} normalize={CFG_NONE} />)
    await screen.findByTestId('waveform-solo')
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByTestId('waveform-clipped')).not.toBeInTheDocument()
  })

  // The legend doubles as the switch: a click hides the red marks (a busy vinyl rip
  // can be mostly red), another brings them back. The label stays up either way so
  // the way back is obvious.
  it('toggles the clip marks from the legend', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue(wave),
      waveformScan: vi.fn().mockResolvedValue(null),
      loudness: vi.fn().mockResolvedValue(null),
    }
    renderWithQuery(<WaveformSolo inputPath="/m/a.wav" enabled clipDb={-1} normalize={CFG_NONE} />)
    const flag = await screen.findByTestId('waveform-clipped')
    expect(flag).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(flag)
    expect(screen.getByTestId('waveform-clipped')).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(screen.getByTestId('waveform-clipped'))
    expect(screen.getByTestId('waveform-clipped')).toHaveAttribute('aria-pressed', 'true')
  })

  // The same switch rides along in the previews, counting on the PREDICTED wave:
  // dialing the loudness target up makes the flag (and its red marks) appear as
  // peaks cross the true-peak ceiling — the feedback that finds the optimal value.
  it('flags predicted peaks over the ceiling in the loudness preview', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue(wave),
      waveformScan: vi.fn().mockResolvedValue(null),
      // +6 dB to -14: 0.9 and 1.0 scale past the -1 dBTP ceiling (0.891).
      loudness: vi.fn().mockResolvedValue({
        integratedLufs: -20,
        truePeakDb: -8,
        lra: 0,
        channelBalanceDb: null,
        dcOffset: null,
        noiseFloorDb: null,
        crestDb: null,
      }),
    }
    renderWithQuery(
      <WaveformSolo
        inputPath="/m/a.wav"
        enabled
        clipDb={-1}
        normalize={{ mode: 'loudness', targetLufs: -14, truePeakDb: -1, peakDb: -1 }}
      />,
    )
    const flag = await screen.findByTestId('waveform-clipped')
    expect(flag).toHaveTextContent('-1')
    expect(flag).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(flag)
    expect(screen.getByTestId('waveform-clipped')).toHaveAttribute('aria-pressed', 'false')
  })

  it('shows no flag when the loudness preview stays under its ceiling', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue(wave),
      waveformScan: vi.fn().mockResolvedValue(null),
      // -6 dB to -14: everything lands well under the ceiling.
      loudness: vi.fn().mockResolvedValue({
        integratedLufs: -8,
        truePeakDb: 0,
        lra: 0,
        channelBalanceDb: null,
        dcOffset: null,
        noiseFloorDb: null,
        crestDb: null,
      }),
    }
    renderWithQuery(
      <WaveformSolo
        inputPath="/m/a.wav"
        enabled
        clipDb={-1}
        normalize={{ mode: 'loudness', targetLufs: -14, truePeakDb: -1, peakDb: -1 }}
      />,
    )
    await screen.findByTestId('waveform-preview')
    expect(screen.queryByTestId('waveform-clipped')).not.toBeInTheDocument()
  })

  // Peak mode marks against digital clipping: a target past 0 dBFS is the one way
  // this mode can ruin a file, so red appearing is the "too far" signal.
  it('flags a peak target past digital clipping in the peak preview', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue(wave),
      waveformScan: vi.fn().mockResolvedValue(null),
      loudness: vi.fn().mockResolvedValue({ integratedLufs: -9, truePeakDb: 0 }),
    }
    renderWithQuery(
      <WaveformSolo
        inputPath="/m/a.wav"
        enabled
        clipDb={-1}
        normalize={{ mode: 'peak', targetLufs: -14, truePeakDb: -1, peakDb: 1.8 }}
      />,
    )
    const flag = await screen.findByTestId('waveform-clipped')
    // The peak preview's line IS digital clipping, so it carries the same wording.
    expect(flag).toHaveTextContent('Clipping')
  })

  it('shows no flag for a peak target at or under full scale', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue(wave),
      waveformScan: vi.fn().mockResolvedValue(null),
      loudness: vi.fn().mockResolvedValue({ integratedLufs: -9, truePeakDb: 0 }),
    }
    renderWithQuery(
      <WaveformSolo
        inputPath="/m/a.wav"
        enabled
        clipDb={-1}
        normalize={{ mode: 'peak', targetLufs: -14, truePeakDb: -1, peakDb: -1 }}
      />,
    )
    await screen.findByTestId('waveform-preview')
    expect(screen.queryByTestId('waveform-clipped')).not.toBeInTheDocument()
  })

  // Hovering the strip reads out the exact spot: the time under the cursor and that
  // bucket's level in dB — red when it pokes over the active ceiling — so a DJ can
  // pin down where a clip sits without converting or opening the player.
  it('reads out time and level under the cursor', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue(wave),
      waveformScan: vi.fn().mockResolvedValue(null),
      loudness: vi.fn().mockResolvedValue(null),
    }
    renderWithQuery(<WaveformSolo inputPath="/m/a.wav" enabled clipDb={-1} normalize={CFG_NONE} />)
    const strip = await screen.findByTestId('waveform-strip')
    // Hovering before the decode lands has nothing to read out; wait for the peaks.
    await waitFor(() =>
      expect(screen.queryByTestId('waveform-compare-loading')).not.toBeInTheDocument(),
    )
    strip.getBoundingClientRect = () =>
      ({ left: 0, width: 200, top: 0, height: 48, right: 200, bottom: 48, x: 0, y: 0 }) as DOMRect
    fireEvent.pointerMove(strip, { clientX: 150 })
    const readout = screen.getByTestId('waveform-hover')
    // 75% of 60 s = 0:45; bucket 3 of [0.1, 0.9, 0.4, 1] = 1.0 → 0.0 dB.
    expect(readout).toHaveTextContent('0:45')
    expect(readout).toHaveTextContent('0.0 dB')

    fireEvent.pointerLeave(strip)
    expect(screen.queryByTestId('waveform-hover')).not.toBeInTheDocument()
  })

  // With Loudness or Peak dialed in, the strip previews the outcome before any
  // conversion: the original stays behind in grey, the predicted envelope draws in
  // front, and the legend names the target it aims for.
  it('previews the loudness outcome over the original once measured', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue(wave),
      waveformScan: vi.fn().mockResolvedValue(null),
      loudness: vi.fn().mockResolvedValue({
        integratedLufs: -20,
        truePeakDb: -8,
        lra: 0,
        channelBalanceDb: null,
        dcOffset: null,
        noiseFloorDb: null,
        crestDb: null,
      }),
    }
    renderWithQuery(
      <WaveformSolo
        inputPath="/m/a.wav"
        enabled
        clipDb={-1}
        normalize={{ mode: 'loudness', targetLufs: -14, truePeakDb: -1, peakDb: -1 }}
      />,
    )
    const legend = await screen.findByTestId('waveform-preview')
    // The legend states the predicted OUTCOME, not the dials: -20 LUFS gaining +6 dB
    // lands the -8 dBTP peak at -2.0, well under the -1 ceiling — printing the ceiling
    // here (as it used to) claimed a peak the conversion never produces.
    expect(legend).toHaveTextContent('-14.0 LUFS')
    expect(legend).toHaveTextContent('-2.0 dBTP')
    expect(legend).toHaveTextContent('(estimated)')
    // The felt number — how hard the normalization pushes (-20 measured to -14) —
    // lives in its own chip now, signed so a boost and a cut read apart at a glance,
    // instead of trailing the target figures as one more dot-separated number.
    // The felt number lives in its OWN testid'd chip now — found on its own, not by
    // fishing it out of the legend's figures — signed so a boost and a cut read apart
    // at a glance instead of trailing the targets as one more dot-separated number.
    const delta = await screen.findByTestId('waveform-gain-delta')
    expect(delta).toHaveTextContent('+6.0 dB')
  })

  it('shows no preview while normalization is off', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue(wave),
      waveformScan: vi.fn().mockResolvedValue(null),
      loudness: vi.fn().mockResolvedValue(null),
    }
    renderWithQuery(<WaveformSolo inputPath="/m/a.wav" enabled clipDb={-1} normalize={CFG_NONE} />)
    await screen.findByTestId('waveform-solo')
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByTestId('waveform-preview')).not.toBeInTheDocument()
  })

  // rekordbox-style zoom: + stretches the strip inside a horizontal scroller so a
  // clip can be pinned down bar by bar; − steps back; the ×N label resets. The
  // envelope is still the decoded buckets — zoom widens them, it never re-reads.
  it('zooms the strip in steps and scrolls horizontally', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue(wave),
      waveformScan: vi.fn().mockResolvedValue(null),
      loudness: vi.fn().mockResolvedValue(null),
    }
    renderWithQuery(<WaveformSolo inputPath="/m/a.wav" enabled clipDb={-1} normalize={CFG_NONE} />)
    const strip = await screen.findByTestId('waveform-strip')
    expect(strip).toHaveStyle({ width: '100%' })
    expect(screen.getByTestId('waveform-zoom-out')).toBeDisabled()

    fireEvent.click(screen.getByTestId('waveform-zoom-in'))
    expect(screen.getByTestId('waveform-strip')).toHaveStyle({ width: '200%' })

    for (let i = 0; i < 7; i++) fireEvent.click(screen.getByTestId('waveform-zoom-in'))
    expect(screen.getByTestId('waveform-strip')).toHaveStyle({ width: '25600%' })
    expect(screen.getByTestId('waveform-zoom-in')).toBeDisabled()

    fireEvent.click(screen.getByTestId('waveform-zoom-out'))
    expect(screen.getByTestId('waveform-strip')).toHaveStyle({ width: '12800%' })
  })

  it('resets the zoom from the factor label', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue(wave),
      waveformScan: vi.fn().mockResolvedValue(null),
      loudness: vi.fn().mockResolvedValue(null),
    }
    renderWithQuery(<WaveformSolo inputPath="/m/a.wav" enabled clipDb={-1} normalize={CFG_NONE} />)
    await screen.findByTestId('waveform-strip')
    expect(screen.getByTestId('waveform-zoom-reset')).toBeDisabled()
    fireEvent.click(screen.getByTestId('waveform-zoom-in'))
    fireEvent.click(screen.getByTestId('waveform-zoom-in'))
    const reset = screen.getByTestId('waveform-zoom-reset')
    expect(reset).toHaveTextContent('×4')
    fireEvent.click(reset)
    expect(screen.getByTestId('waveform-strip')).toHaveStyle({ width: '100%' })
  })

  // Trackpad pinch (a ctrlKey wheel in the browser's eyes) zooms the strip
  // continuously without reaching for the buttons — the DAW muscle memory. A plain
  // wheel must NOT zoom: it stays the scroller's horizontal pan.
  it('pinch-zooms the strip and ignores plain wheel scrolling', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue(wave),
      waveformScan: vi.fn().mockResolvedValue(null),
      loudness: vi.fn().mockResolvedValue(null),
    }
    renderWithQuery(<WaveformSolo inputPath="/m/a.wav" enabled clipDb={-1} normalize={CFG_NONE} />)
    const strip = await screen.findByTestId('waveform-strip')
    const scroller = strip.parentElement as HTMLElement
    fireEvent.wheel(scroller, { deltaY: -100, ctrlKey: true })
    // exp(100 × 0.01) ≈ 2.72 — the label rounds the continuous factor to tenths.
    expect(screen.getByTestId('waveform-zoom-reset')).toHaveTextContent('×2.7')
    fireEvent.wheel(scroller, { deltaY: -100 })
    expect(screen.getByTestId('waveform-zoom-reset')).toHaveTextContent('×2.7')
  })

  // Zoomed in, "where am I in the track" needs an answer without dragging the hover
  // chip around — the ruler appears with the zoom and stays out of the ×1 overview.
  it('shows the time ruler only while zoomed', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue(wave),
      waveformScan: vi.fn().mockResolvedValue(null),
      loudness: vi.fn().mockResolvedValue(null),
    }
    renderWithQuery(<WaveformSolo inputPath="/m/a.wav" enabled clipDb={-1} normalize={CFG_NONE} />)
    await screen.findByTestId('waveform-strip')
    expect(screen.queryByTestId('waveform-ruler')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('waveform-zoom-in'))
    expect(screen.getByTestId('waveform-ruler')).toBeInTheDocument()
  })

  // Audacity-style stacked L/R lanes: the decoder ships per-channel envelopes and
  // clip flags for stereo files, and the toggle flips the strip between the mono
  // overview and the two lanes — a clip that lives in one channel only reads there.
  it('offers the split-channels toggle for stereo waves and flips it', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue(stereoWave),
      waveformScan: vi.fn().mockResolvedValue(stereoScan),
      loudness: vi.fn().mockResolvedValue(null),
    }
    renderWithQuery(<WaveformSolo inputPath="/m/a.wav" enabled normalize={CFG_NONE} />)
    const toggle = await screen.findByTestId('waveform-split')
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    const canvas = (): HTMLCanvasElement => {
      const el = screen.getByTestId('waveform-strip').querySelector('canvas')
      if (!el) throw new Error('strip canvas missing')
      return el
    }
    // Half the strip per lane would squash each channel to half the mono wave's
    // size, so splitting grows the strip: every lane keeps a readable height.
    const mono = canvas().height
    fireEvent.click(toggle)
    expect(screen.getByTestId('waveform-split')).toHaveAttribute('aria-pressed', 'true')
    expect(canvas().height).toBe(mono * 1.5)
    fireEvent.click(screen.getByTestId('waveform-split'))
    expect(screen.getByTestId('waveform-split')).toHaveAttribute('aria-pressed', 'false')
    expect(canvas().height).toBe(mono)
  })

  it('hides the split toggle when the decoder shipped no channel lanes', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      // A mono file, or a failed scan: nothing honest to split into lanes.
      waveform: vi.fn().mockResolvedValue(wave),
      waveformScan: vi.fn().mockResolvedValue(null),
      loudness: vi.fn().mockResolvedValue(null),
    }
    renderWithQuery(<WaveformSolo inputPath="/m/a.wav" enabled normalize={CFG_NONE} />)
    await screen.findByTestId('waveform-strip')
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByTestId('waveform-split')).not.toBeInTheDocument()
  })

  // The loudness preview needs the measurement; until it lands the strip stays the
  // plain original rather than guessing a gain from nothing.
  it('shows no loudness preview before the measurement lands', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue(wave),
      waveformScan: vi.fn().mockResolvedValue(null),
      loudness: vi.fn().mockResolvedValue(null),
    }
    renderWithQuery(
      <WaveformSolo
        inputPath="/m/a.wav"
        enabled
        clipDb={-1}
        normalize={{ mode: 'loudness', targetLufs: -14, truePeakDb: -1, peakDb: -1 }}
      />,
    )
    await screen.findByTestId('waveform-solo')
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByTestId('waveform-preview')).not.toBeInTheDocument()
  })
})

// drawWaveform walks WAVEFORM_BUCKETS (8192) and issues up to two fillRect plus two
// fillStyle writes per bucket — ~16k canvas operations for one repaint. The strip's
// wave object was rebuilt on every render (a fresh spread of the peaks probe), so it
// was a new identity every time and the draw effect, which keys on it, ran again for
// a wave that had not changed. A pinch-zoom fires setState at 60-120 Hz, which is when
// this stops being theoretical.
describe('redraw cost', () => {
  beforeEach(() => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue(wave),
      waveformScan: vi.fn().mockResolvedValue(null),
      loudness: vi.fn().mockResolvedValue(null),
    }
  })

  // A parent re-render with the same props — the Editor re-rendering for a reason that
  // has nothing to do with this strip, which is most of them — must not repaint the
  // canvas. The strip rebuilt its wave object on every pass (a fresh spread of the
  // peaks probe), so it was a new identity each time and the draw effect, which keys on
  // it, ran again over the same 8192 buckets.
  it('does not redraw when the parent re-renders with the same wave', async () => {
    // One client across both renders: a fresh one would remount the tree and redraw
    // legitimately, which would make this pass for the wrong reason.
    const client = createQueryClient()
    function Parent({ tick }: { tick: number }): React.JSX.Element {
      return (
        <QueryClientProvider client={client}>
          {/* The tick only re-renders the parent; nothing the strip reads changes. */}
          <span data-testid="tick">{tick}</span>
          <WaveformSolo inputPath="/m/a.wav" enabled clipDb={-1} normalize={CFG_NONE} />
        </QueryClientProvider>
      )
    }
    const frames = new Map<number, FrameRequestCallback>()
    let nextFrame = 1
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      const id = nextFrame++
      frames.set(id, cb)
      return id
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      frames.delete(id)
    })
    const runFrames = (): Promise<void> =>
      act(async () => {
        const pending = [...frames.values()]
        frames.clear()
        for (const frame of pending) frame(0)
      })
    try {
      vi.mocked(drawWaveform).mockClear()
      const { rerender } = render(<Parent tick={1} />)
      await screen.findByTestId('waveform-solo')
      await waitFor(() => expect(client.isFetching()).toBe(0))
      await runFrames()
      const settledDraws = vi.mocked(drawWaveform).mock.calls.length
      expect(settledDraws).toBeGreaterThan(0)

      rerender(<Parent tick={2} />)
      await runFrames()

      expect(screen.getByTestId('tick')).toHaveTextContent('2')
      expect(vi.mocked(drawWaveform).mock.calls.length).toBe(settledDraws)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  // A trackpad pinch fires wheel events far faster than the screen repaints, and each
  // one used to repaint the strip synchronously — 8192 buckets per event, on the same
  // thread that has to keep the gesture smooth. The zoom itself must stay immediate
  // (the label and the scroller geometry follow the fingers); it is the canvas that
  // coalesces to one repaint per frame.
  it('repaints once per frame during a pinch, not once per wheel event', async () => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue(wave),
      waveformScan: vi.fn().mockResolvedValue(null),
      loudness: vi.fn().mockResolvedValue(null),
    }
    // Hold the frame callbacks so a burst of events lands inside one frame, the way a
    // real pinch does; then run them all at once, as the browser would at paint time.
    // A faithful stub: cancelAnimationFrame must actually drop the callback, because
    // the effect's cleanup cancels the pending frame on every re-run. A no-op cancel
    // would leave one stale callback per event queued and the burst would "repaint"
    // six times when the frames ran — measuring the stub, not the component.
    const frames = new Map<number, FrameRequestCallback>()
    let nextFrame = 1
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      const id = nextFrame++
      frames.set(id, cb)
      return id
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      frames.delete(id)
    })
    const runFrames = (): Promise<void> =>
      act(async () => {
        const pending = [...frames.values()]
        frames.clear()
        for (const frame of pending) frame(0)
        await Promise.resolve()
      })
    try {
      vi.mocked(drawWaveform).mockClear()
      renderWithQuery(
        <WaveformSolo inputPath="/m/a.wav" enabled clipDb={-1} normalize={CFG_NONE} />,
      )
      const strip = await screen.findByTestId('waveform-strip')
      const scroller = strip.parentElement as HTMLElement
      const spy = drawWaveform as unknown as ReturnType<typeof vi.fn>
      await waitFor(() =>
        expect(screen.queryByTestId('waveform-compare-loading')).not.toBeInTheDocument(),
      )
      await runFrames()
      const before = spy.mock.calls.length

      for (let i = 0; i < 6; i++) fireEvent.wheel(scroller, { deltaY: -20, ctrlKey: true })
      // The zoom is not deferred: six pinch steps of exp(0.2) land on ×3.3 right away.
      expect(screen.getByTestId('waveform-zoom-reset')).toHaveTextContent('×3.3')
      const duringGesture = spy.mock.calls.length

      await runFrames()

      // Six events, at most one repaint when the frame ran — never six.
      expect(duringGesture).toBe(before)
      expect(spy.mock.calls.length).toBe(before + 1)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

// Past ×8 the visible slice is re-decoded at full fidelity onto its own canvas. The panel is
// 1000 px and the track 60 s, so at ×16 a view is 3.75 s and the window fetched for it is
// that view and the two either side of it, 11.25 s from the start.
describe('Strip deep zoom detail', () => {
  const PANEL = 1000
  const ZOOM = 16
  const windowPeaks = [0.2, 0.7, 0.3]

  function deepStrip() {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(PANEL)
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(PANEL * ZOOM)
    const waveformWindow = vi.fn(async () => ({ peaks: windowPeaks, rms: [0.1, 0.3, 0.2] }))
    installApi({ waveformWindow })
    renderWithQuery(
      <Strip
        wave={wave}
        loading={false}
        loudness={undefined}
        color={AFTER_COLOR}
        inputPath="/m/a.flac"
        zoom={ZOOM}
      />,
    )
    const hiRes = screen.getByTestId('waveform-hires') as HTMLCanvasElement
    const hiResDraws = () => vi.mocked(drawWaveform).mock.calls.filter(([c]) => c === hiRes)
    return { hiRes, hiResDraws, waveformWindow }
  }

  // A bitmap narrower than the box it is stretched over scales every bar up: the "fat,
  // deformed wave" a DJ saw while hunting a clip bar by bar. Sized to the panel and cut to
  // the view, the bars stay as thin as the decode.
  it('draws the decoded window cut to the view on a bitmap the size of the panel', async () => {
    const { hiRes, hiResDraws, waveformWindow } = deepStrip()

    await waitFor(() => expect(hiResDraws()).toHaveLength(1))
    expect(waveformWindow).toHaveBeenCalledWith('/m/a.flac', 0, 11.25, expect.any(Number))
    const [, peaks, opts] = hiResDraws()[0]
    expect(peaks).toEqual(windowPeaks)
    expect(opts?.window?.from).toBe(0)
    expect(opts?.window?.to).toBeCloseTo(1 / 3)
    expect(hiRes.width).toBe(PANEL)
    expect(hiRes).toHaveStyle({ left: '0%', width: '6.25%' })
  })

  // A Retina panel has two device pixels per CSS pixel; a bitmap at CSS size draws soft.
  it('doubles the bitmap on a Retina screen', async () => {
    vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(2)
    const { hiRes, hiResDraws } = deepStrip()

    await waitFor(() => expect(hiResDraws()).toHaveLength(1))
    expect(hiRes.width).toBe(PANEL * 2)
  })

  // A fast scroll outruns the decode. Stretching the coarse overview in the meantime is
  // what drew blocks; the last good window parked where it belongs reads as loading.
  it('keeps the last window at its own place while the scrolled-to one decodes', async () => {
    const { hiRes, hiResDraws, waveformWindow } = deepStrip()
    await waitFor(() => expect(hiResDraws()).toHaveLength(1))
    waveformWindow.mockImplementation(() => new Promise(() => {}))

    const scroller = screen.getByTestId('waveform-scroller')
    scroller.scrollLeft = PANEL * ZOOM * 0.5
    fireEvent.scroll(scroller)

    await waitFor(() => expect(hiRes).toHaveStyle({ width: '18.75%' }))
    const [, peaks, opts] = hiResDraws()[hiResDraws().length - 1]
    expect(peaks).toEqual(windowPeaks)
    expect(opts?.window).toBeUndefined()
    expect(hiRes).toHaveStyle({ left: '0%' })
    expect(hiRes.width).toBe(PANEL * 0.1875 * ZOOM)
  })

  // Once the scrolled-to window lands, the detail snaps back over just the view; left at
  // the parked width it would stretch one view's bars across three.
  it('moves the detail back over the view once the scrolled-to window lands', async () => {
    const { hiRes, hiResDraws, waveformWindow } = deepStrip()
    await waitFor(() => expect(hiResDraws()).toHaveLength(1))
    let land: (r: { peaks: number[]; rms: number[] }) => void = () => {}
    waveformWindow.mockImplementation(
      () =>
        new Promise((res) => {
          land = res
        }),
    )

    const scroller = screen.getByTestId('waveform-scroller')
    scroller.scrollLeft = PANEL * ZOOM * 0.5
    fireEvent.scroll(scroller)
    await waitFor(() =>
      expect(waveformWindow).toHaveBeenCalledWith('/m/a.flac', 26.25, 11.25, expect.any(Number)),
    )
    expect(hiRes).toHaveStyle({ width: '18.75%' })
    await act(async () => land({ peaks: [0.5, 0.6], rms: [0.2, 0.3] }))

    await waitFor(() => expect(hiRes).toHaveStyle({ left: '50%', width: '6.25%' }))
    expect(hiResDraws()[hiResDraws().length - 1][1]).toEqual([0.5, 0.6])
    expect(hiRes.width).toBe(PANEL)
  })

  it('draws nothing on the detail canvas until a window has been decoded', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(PANEL)
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(PANEL * ZOOM)
    const waveformWindow = vi.fn(() => new Promise<null>(() => {}))
    installApi({ waveformWindow })
    renderWithQuery(
      <Strip
        wave={wave}
        loading={false}
        loudness={undefined}
        color={AFTER_COLOR}
        inputPath="/m/a.flac"
        zoom={ZOOM}
      />,
    )
    await waitFor(() => expect(waveformWindow).toHaveBeenCalled())
    const hiRes = screen.getByTestId('waveform-hires')
    expect(vi.mocked(drawWaveform).mock.calls.filter(([c]) => c === hiRes)).toEqual([])
  })
})
