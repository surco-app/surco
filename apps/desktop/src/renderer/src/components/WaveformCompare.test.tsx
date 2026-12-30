// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type React from 'react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NormalizeConfig, WaveformResult, WaveformScan } from '../../../shared/types'
import { createQueryClient } from '../lib/queryClient'
import { installApi } from '../test/api'
import '../i18n'

// Spied rather than stubbed: the redraw test counts how often the canvas is repainted,
// and everything else in this file needs the real helpers.
vi.mock('../lib/waveform', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/waveform')>()
  return {
    ...actual,
    drawWaveform: vi.fn(actual.drawWaveform),
    drawOutline: vi.fn(actual.drawOutline),
  }
})

import { drawOutline, drawWaveform } from '../lib/waveform'
import {
  WaveformCompare as Compare,
  type CompareView,
  WaveformSolo as Solo,
  Strip,
} from './WaveformCompare'

// The section lends both their places outside the wave: the strip for the tools and the line
// of the sentence for the fade.
function WaveformSolo(props: Omit<React.ComponentProps<typeof Solo>, 'toolsSlot'>) {
  const [tools, setTools] = useState<HTMLElement | null>(null)
  return (
    <>
      <span ref={setTools} data-testid="tools" />
      <Solo {...props} toolsSlot={tools} />
    </>
  )
}

function WaveformCompare(
  props: Omit<React.ComponentProps<typeof Compare>, 'toolsSlot' | 'fadeSlot' | 'viewState'>,
) {
  const [tools, setTools] = useState<HTMLElement | null>(null)
  const [fade, setFade] = useState<HTMLElement | null>(null)
  const view = useState<CompareView>('side')
  return (
    <>
      <span ref={setTools} data-testid="tools" />
      <Compare {...props} viewState={view} toolsSlot={tools} fadeSlot={fade} />
      <div ref={setFade} data-testid="fade" />
    </>
  )
}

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
  it('decodes both the source and the converted file', async () => {
    const waveform = vi.fn().mockResolvedValue(wave)
    ;(window as unknown as { api: unknown }).api = { waveform, cancelAnalysis: vi.fn() }
    renderWithQuery(<WaveformCompare inputPath="/m/a.wav" outputPath="/out/a.aiff" enabled />)
    expect(await screen.findByTestId('waveform-compare')).toBeInTheDocument()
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
  // normalization actually applied. The source's figures stay beside them to compare.
  it('shows the measured before and after of both files in one line', async () => {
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
    const figures = screen.getByTestId('waveform-figures')
    await waitFor(() => expect(figures).toHaveTextContent('Volume -21.8 → -9.2 LUFS'))
    expect(figures).toHaveTextContent('Peak -18.1 → -0.8 dBTP')
    expect(figures).toHaveTextContent('Gain +12.6 dB')
  })

  // GitHub-style image diff: besides side-by-side, an overlaid view draws both
  // envelopes on one canvas so the gain difference reads directly — the figures
  // stay up regardless of the view.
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
    expect(screen.getByTestId('waveform-figures')).toBeInTheDocument()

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
  it('leaves the split-channels toggle with nothing to do in the overlaid view', async () => {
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
    expect(screen.getByTestId('waveform-split')).toHaveAttribute('aria-disabled', 'true')
  })

  // Order and colour alone leave the DJ guessing which strip is the converted file, and a
  // screen reader with nothing at all.
  it('names each strip, on screen and for a screen reader', async () => {
    installApi({ waveform: vi.fn().mockResolvedValue(wave) })
    renderWithQuery(<WaveformCompare inputPath="/m/a.wav" outputPath="/out/a.aiff" enabled />)
    const strips = screen.getAllByTestId('waveform-strip')
    for (const [i, name] of ['Before', 'After'].entries()) {
      const group = screen.getByRole('group', { name })
      expect(group).toContainElement(strips[i])
      expect(group).toHaveTextContent(name)
    }
  })

  it('names both ends of the fade slider', async () => {
    installApi({ waveform: vi.fn().mockResolvedValue(wave) })
    renderWithQuery(<WaveformCompare inputPath="/m/a.wav" outputPath="/out/a.aiff" enabled />)
    fireEvent.click(screen.getByTestId('waveform-view-overlay'))
    const fade = screen.getByTestId('waveform-overlay-fade')
    expect(fade.previousElementSibling).toHaveTextContent('Before')
    expect(fade.nextElementSibling).toHaveTextContent('After')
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
    await waitFor(() => expect(solo).toHaveTextContent('Volume -7.4 LUFS'))
    expect(solo).toHaveTextContent('Peak 0.2 dBTP')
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
    expect(await screen.findByTestId('waveform-clipped')).toHaveAccessibleName(/-1/)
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
    expect(await screen.findByTestId('waveform-clipped')).toHaveAccessibleName(
      'Peak. Sample peaks over -1.0 dBFS',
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
    expect(await screen.findByTestId('waveform-clipped')).toHaveAccessibleName('Peak. Clipping')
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
    expect(flag).toHaveAccessibleName(/-1/)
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
    await screen.findByTestId('waveform-gain-delta')
    expect(screen.queryByTestId('waveform-clipped')).not.toBeInTheDocument()
  })

  // With a trim the forecast waits for the scan, and until it lands the only thing to count is
  // the original with its head still on: a warning that would go as soon as it was read.
  it('names no peaks over the ceiling until the preview is there', async () => {
    let land: (scan: unknown) => void = () => {}
    const loudness = vi.fn().mockResolvedValue({ integratedLufs: -12, truePeakDb: 0 })
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue({ peaks: [1, 0.3], rms: [0, 0], durationSec: 10 }),
      waveformScan: vi.fn(
        () =>
          new Promise((resolve) => {
            land = resolve
          }),
      ),
      loudness,
    }
    renderWithQuery(
      <WaveformSolo
        inputPath="/m/a.wav"
        enabled
        clipDb={-1}
        normalize={{ mode: 'loudness', targetLufs: -14, truePeakDb: -1, peakDb: -1 }}
        trim={{ startSec: 5 }}
        durationSec={10}
      />,
    )
    await waitFor(() =>
      expect(screen.queryByTestId('waveform-compare-loading')).not.toBeInTheDocument(),
    )
    await waitFor(() => expect(loudness).toHaveBeenCalled())
    expect(screen.queryByTestId('waveform-clipped')).not.toBeInTheDocument()
    // The placeholder is drawn by the same function, from peaks of its own.
    const drawn = () => vi.mocked(drawWaveform).mock.calls.filter(([, peaks]) => peaks[0] === 1)
    await waitFor(() => expect(drawn()).not.toHaveLength(0))
    for (const [, , opts] of drawn()) expect(opts?.marks).toBe(false)
    const lane = { peaks: [0.99, 0.3], clipped: [false, false] }
    await act(async () => land({ clipped: [false, false], channels: [lane, lane] }))
    await screen.findByTestId('waveform-gain-delta')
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
    expect(flag).toHaveAccessibleName('Peak. Clipping')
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
    await screen.findByTestId('waveform-gain-delta')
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
  // conversion: the predicted envelope with the original traced over it, and the figures
  // name where the track lands.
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
    // The figures state the predicted OUTCOME, not the dials: -20 LUFS gaining +6 dB
    // lands the -8 dBTP peak at -2.0, well under the -1 ceiling — printing the ceiling
    // here (as it used to) claimed a peak the conversion never produces.
    expect(await screen.findByTestId('waveform-gain-delta')).toHaveTextContent('+6.0')
    const figures = screen.getByTestId('waveform-figures')
    expect(figures).toHaveTextContent('Volume -20.0 → -14.0 LUFS')
    expect(figures).toHaveTextContent('Peak -8.0 → -2.0 dBTP')
    await waitFor(() =>
      expect(drawOutline).toHaveBeenCalledWith(expect.anything(), wave.peaks, expect.any(String)),
    )
  })

  it('shows no preview while normalization is off', async () => {
    vi.mocked(drawOutline).mockClear()
    vi.mocked(drawWaveform).mockClear()
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue(wave),
      waveformScan: vi.fn().mockResolvedValue(null),
      loudness: vi.fn().mockResolvedValue(null),
    }
    renderWithQuery(<WaveformSolo inputPath="/m/a.wav" enabled clipDb={-1} normalize={CFG_NONE} />)
    await waitFor(() =>
      expect(drawWaveform).toHaveBeenCalledWith(expect.anything(), wave.peaks, expect.anything()),
    )
    expect(drawOutline).not.toHaveBeenCalled()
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
    vi.mocked(drawOutline).mockClear()
    vi.mocked(drawWaveform).mockClear()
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
    await waitFor(() =>
      expect(drawWaveform).toHaveBeenCalledWith(expect.anything(), wave.peaks, expect.anything()),
    )
    expect(drawOutline).not.toHaveBeenCalled()
  })
})

// The DJ decides by looking at the wave, so nothing an option changes may move it: the wave
// comes first, and the room under it is the same whatever there is to say.
describe('the wave slot', () => {
  const measured = { integratedLufs: -18.8, truePeakDb: -5.5 }
  const PEAK: NormalizeConfig = { ...CFG_NONE, mode: 'peak' }
  const STREAMING: NormalizeConfig = { ...CFG_NONE, mode: 'loudness' }
  const CLUB: NormalizeConfig = { ...STREAMING, targetLufs: -9 }

  // Its loudest sample sits 0.8 dB under the true peak.
  const lane = { peaks: [0.1, 10 ** (-6.3 / 20)], clipped: [false, false] }
  const quietScan: WaveformScan = { clipped: [false, false], channels: [lane, lane] }

  function serve(loudness: unknown = measured): void {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      waveform: vi.fn().mockResolvedValue(stereoWave),
      waveformScan: vi.fn().mockResolvedValue(quietScan),
      loudness: vi.fn().mockResolvedValue(loudness),
    }
  }

  function solo(normalize: NormalizeConfig): React.JSX.Element {
    return <WaveformSolo inputPath="/m/a.wav" enabled normalize={normalize} />
  }

  function pair(): React.JSX.Element {
    return <WaveformCompare inputPath="/m/a.wav" outputPath="/out/a.aiff" enabled />
  }

  function mountSolo(initial: NormalizeConfig) {
    const client = createQueryClient()
    const tree = (normalize: NormalizeConfig) => (
      <QueryClientProvider client={client}>{solo(normalize)}</QueryClientProvider>
    )
    const { rerender } = render(tree(initial))
    return { pick: (normalize: NormalizeConfig) => rerender(tree(normalize)) }
  }

  // Everything that takes up room: jsdom lays nothing out, so the classes stand for it.
  // The clip flag is left out because it only fills the room its neighbour leaves.
  function room(): string[] {
    const slot = screen.getByTestId('normalize-wave-slot')
    const [waveBox, under] = [...slot.children]
    const figures = screen.getByTestId('waveform-figures')
    return [
      waveBox.querySelector('canvas')?.className ?? '',
      under.className,
      figures.className.replace('invisible', '').trim(),
      ...[...figures.children]
        .filter((el) => !el.classList.contains('hidden'))
        .map((el) => el.className),
      ...[...under.children].map((el) => el.className.replace('invisible', '').trim()),
    ]
  }

  it.each([
    ['the solo wave', solo(PEAK)],
    ['the before and after', pair()],
  ])('puts %s first and its figures under it', async (_, ui) => {
    serve()
    renderWithQuery(ui)
    const slot = await screen.findByTestId('normalize-wave-slot')
    expect(slot.firstElementChild?.querySelector('canvas')).toBeInTheDocument()
    expect(slot.firstElementChild).not.toContainElement(screen.getByTestId('waveform-figures'))
  })

  it.each([
    ['peak −1', PEAK, '-13.5 LUFS', '-0.2 dBTP', '+5.3 dB'],
    ['club', CLUB, '-9.0 LUFS', '-1.0 dBTP', '+9.8 dB'],
  ])('reads where the track lands with %s', async (_, normalize, lufs, peak, gain) => {
    serve()
    renderWithQuery(solo(normalize))
    const figures = await screen.findByTestId('waveform-figures')
    await waitFor(() => expect(figures).toHaveTextContent(`Volume -18.8 → ${lufs}`))
    expect(figures).toHaveTextContent(`Peak -5.5 → ${peak}`)
    expect(figures).toHaveTextContent(`Gain ${gain}`)
  })

  // Nothing is going to change, so an arrow between two equal figures says nothing.
  it('reads each figure once with no option on', async () => {
    serve()
    renderWithQuery(solo(CFG_NONE))
    const figures = await screen.findByTestId('waveform-figures')
    await waitFor(() =>
      expect(figures).toHaveTextContent(/^Volume -18\.8 LUFS\s*Peak -5\.5 dBTP\s*Gain 0\.0 dB$/),
    )
  })

  // The copy can differ with no option on (a cut, a repair, an MP3), so what it reads decides.
  it('reads once only the figures a converted copy left as they were', async () => {
    serve()
    const measured = (integratedLufs: number, truePeakDb: number) => ({
      integratedLufs,
      truePeakDb,
    })
    window.api.loudness = vi.fn(async (path: string) =>
      path === '/m/a.wav' ? measured(-9.7, -0.44) : measured(-9.74, -1.2),
    ) as never
    renderWithQuery(pair())
    const figures = await screen.findByTestId('waveform-figures')
    await waitFor(() =>
      expect(figures).toHaveTextContent(/^Volume -9\.7 LUFS\s*Peak -0\.4 → -1\.2 dBTP/),
    )
  })

  // Zoom sits at the end of its row, so a neighbour that vanished would drag it along.
  it('keeps the split toggle in place, dimmed, while a preview has no lanes to split', async () => {
    serve()
    const { pick } = mountSolo(CFG_NONE)
    const places = (): string[] =>
      [
        ...(screen.getByTestId('waveform-zoom-in').parentElement?.parentElement?.children ?? []),
      ].map((el) => el.className)
    await screen.findByTestId('waveform-split')
    const offered = places()
    pick(PEAK)
    await screen.findByText('+5.3')
    expect(screen.getByTestId('waveform-split')).toHaveAttribute('aria-disabled', 'true')
    expect(places()).toEqual(offered)
  })

  // Otherwise the tall wave could only be shortened by giving up the option.
  it('lets a split wave be shortened during a preview', async () => {
    serve()
    const { pick } = mountSolo(CFG_NONE)
    fireEvent.click(await screen.findByTestId('waveform-split'))
    pick(PEAK)
    await screen.findByText('+5.3')
    expect(screen.getByTestId('waveform-split')).not.toHaveAttribute('aria-disabled')
    fireEvent.click(screen.getByTestId('waveform-split'))
    expect(screen.getByTestId('waveform-strip').querySelector('canvas')).toHaveClass('h-24')
    expect(screen.getByTestId('waveform-split')).toHaveAttribute('aria-disabled', 'true')
  })

  // A natively disabled button drops the focus of whoever just pressed it.
  it('keeps the focus on the split toggle once it has nothing left to do', async () => {
    serve()
    const { pick } = mountSolo(CFG_NONE)
    fireEvent.click(await screen.findByTestId('waveform-split'))
    pick(PEAK)
    await screen.findByText('+5.3')
    const toggle = screen.getByTestId('waveform-split')
    toggle.focus()
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-disabled', 'true')
    expect(toggle).toBeEnabled()
    expect(toggle).toHaveFocus()
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
  })

  it('names the line of figures for a screen reader', async () => {
    serve()
    mountSolo(CFG_NONE)
    await screen.findByTestId('waveform-gain-delta')
    expect(screen.getByRole('group', { name: 'Loudness' })).toBe(
      screen.getByTestId('waveform-figures'),
    )
  })

  // In one line the gaps depended on the figures, and one ran into the name of the next.
  it('heads each figure with its name, in columns that no figure can widen', async () => {
    serve()
    mountSolo(CLUB)
    await screen.findByTestId('waveform-gain-delta')
    const figures = screen.getByTestId('waveform-figures')
    expect(figures).toHaveClass('grid')
    const names = within(figures).getAllByTestId('waveform-figure-name')
    expect(names.map((el) => el.textContent)).toEqual(['Volume', 'Peak', 'Gain'])
    for (const name of names) expect(name.parentElement?.parentElement).toBe(figures)
  })

  // A prediction and a measurement read alike; the pair and the untouched track are measured.
  it('tells a predicted line from a measured one', async () => {
    serve()
    const { pick } = mountSolo(CFG_NONE)
    await screen.findByTestId('waveform-gain-delta')
    const figures = screen.getByTestId('waveform-figures')
    expect(figures).not.toHaveAccessibleDescription()
    pick(PEAK)
    expect(figures).toHaveAccessibleDescription('(estimated)')
    expect(figures).not.toHaveTextContent('(estimated)')
    fireEvent.pointerEnter(figures)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('(estimated)')
  })

  it('does not call the measured pair a prediction', async () => {
    serve()
    renderWithQuery(pair())
    await screen.findByTestId('waveform-gain-delta')
    expect(screen.getByTestId('waveform-figures')).not.toHaveAccessibleDescription()
  })

  it('takes the same room for every option, measured or not', async () => {
    serve(null)
    const first = renderWithQuery(solo(PEAK))
    await screen.findByTestId('waveform-split')
    const unmeasured = room()
    first.unmount()

    serve()
    const { pick } = mountSolo(CFG_NONE)
    await screen.findByTestId('waveform-gain-delta')
    expect(room()).toEqual(unmeasured)
    for (const option of [PEAK, STREAMING, CLUB]) {
      pick(option)
      expect(room()).toEqual(unmeasured)
    }
  })

  // A silent file has no level to quote; a line of -∞ and NaN would read as a fault.
  it.each([
    ['not measured yet', null],
    ['silent', { integratedLufs: Number.NEGATIVE_INFINITY, truePeakDb: Number.NEGATIVE_INFINITY }],
  ])('keeps the line but shows no figures for a track that is %s', async (_, loudness) => {
    serve(loudness)
    renderWithQuery(solo(PEAK))
    await waitFor(() =>
      expect(screen.queryByTestId('waveform-compare-loading')).not.toBeInTheDocument(),
    )
    const figures = screen.getByTestId('waveform-figures')
    expect(figures).toHaveClass('invisible')
    expect(figures.textContent).not.toMatch(/\d|∞|NaN/)
  })

  it('takes the same room before and after converting', async () => {
    serve()
    const alone = renderWithQuery(solo(CFG_NONE))
    await screen.findByTestId('waveform-gain-delta')
    const before = room()
    alone.unmount()
    renderWithQuery(pair())
    await screen.findByTestId('waveform-gain-delta')
    expect(room()).toEqual(before)
  })

  // The lanes only exist for the source, but falling back to the short wave when an option
  // takes over would move everything under it.
  it('keeps the split height when an option replaces the lanes, and drops it only from the button', async () => {
    serve()
    const { pick } = mountSolo(CFG_NONE)
    const canvas = (): Element | null =>
      screen.getByTestId('waveform-strip').querySelector('canvas')
    fireEvent.click(await screen.findByTestId('waveform-split'))
    expect(canvas()).toHaveClass('h-36')
    pick(PEAK)
    await screen.findByText('+5.3')
    expect(canvas()).toHaveClass('h-36')
    pick(CFG_NONE)
    expect(canvas()).toHaveClass('h-36')
    fireEvent.click(screen.getByTestId('waveform-split'))
    expect(canvas()).toHaveClass('h-24')
  })

  it('keeps the split height in the overlaid view', async () => {
    serve()
    renderWithQuery(pair())
    fireEvent.click(await screen.findByTestId('waveform-split'))
    fireEvent.click(screen.getByTestId('waveform-view-overlay'))
    expect(screen.getByTestId('waveform-overlay-canvas')).toHaveClass('h-36')
  })

  // Touching an option on a converted track swaps the pair for the preview; a split of its
  // own in each would change the height right then.
  it('shares one split between the preview and the pair when given it', async () => {
    serve()
    const client = createQueryClient()
    function Both({ converted }: { converted: boolean }): React.JSX.Element {
      const split = useState(false)
      return converted ? (
        <WaveformCompare inputPath="/m/a.wav" outputPath="/out/a.aiff" enabled splitState={split} />
      ) : (
        <WaveformSolo inputPath="/m/a.wav" enabled normalize={PEAK} splitState={split} />
      )
    }
    const tree = (converted: boolean) => (
      <QueryClientProvider client={client}>
        <Both converted={converted} />
      </QueryClientProvider>
    )
    const { rerender } = render(tree(true))
    fireEvent.click(await screen.findByTestId('waveform-split'))
    rerender(tree(false))
    expect(screen.getByTestId('waveform-strip').querySelector('canvas')).toHaveClass('h-36')
  })

  // The slider once added a row of its own, so opening the overlaid view pushed down
  // everything under the wave.
  it('takes no room under the wave for the fade slider', async () => {
    serve()
    renderWithQuery(pair())
    await screen.findByTestId('waveform-gain-delta')
    const under = screen.getByTestId('waveform-figures').parentElement
    fireEvent.click(screen.getByTestId('waveform-view-overlay'))
    expect(screen.getByTestId('fade')).toContainElement(screen.getByTestId('waveform-overlay-fade'))
    expect([...(under?.children ?? [])]).toEqual([screen.getByTestId('waveform-figures')])
  })

  // The dot is out of the flow, so a target that starts to clip moves none of the figures.
  it('marks the peak figure itself when the wave pokes over the ceiling', async () => {
    serve()
    const { pick } = mountSolo(CFG_NONE)
    await screen.findByTestId('waveform-gain-delta')
    expect(screen.queryByTestId('waveform-clipped')).not.toBeInTheDocument()
    pick(CLUB)
    const flag = await screen.findByRole('button', {
      name: /^Peak\. Sample peaks over -1\.0 dBFS$/,
    })
    expect(screen.getByTestId('waveform-figures')).toContainElement(flag)
    const mark = flag.querySelector('[data-shape]')
    expect(mark).toHaveAttribute('data-shape', 'square')
    expect(mark).toHaveClass('absolute')
  })

  // The line has a hint of its own under a prediction, and both opened one over the other.
  it('explains the red peak and nothing else while it is on it', async () => {
    serve()
    renderWithQuery(solo(CLUB))
    const flag = await screen.findByTestId('waveform-clipped')
    act(() => flag.focus())
    expect(screen.getAllByRole('tooltip').map((el) => el.textContent)).toEqual([
      'Sample peaks over -1.0 dBFS',
    ])
    act(() => flag.blur())
    const figures = screen.getByTestId('waveform-figures')
    fireEvent.pointerEnter(figures)
    fireEvent.pointerOver(figures)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('(estimated)')
  })

  describe('while the gain moves', () => {
    let frames: Map<number, FrameRequestCallback>
    let now = 0
    beforeEach(() => {
      frames = new Map()
      now = 0
      let nextFrame = 1
      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
        const id = nextFrame++
        frames.set(id, cb)
        return id
      })
      vi.stubGlobal('cancelAnimationFrame', (id: number) => {
        frames.delete(id)
      })
    })
    afterEach(() => {
      vi.unstubAllGlobals()
    })

    const runFrame = (): Promise<void> =>
      act(async () => {
        now += 16
        const pending = [...frames.values()]
        frames.clear()
        for (const frame of pending) frame(now)
      })
    const loudest = (): number =>
      Math.max(...(vi.mocked(drawWaveform).mock.lastCall?.[1] ?? [Number.NaN]))

    async function settled() {
      serve()
      const mounted = mountSolo(CFG_NONE)
      await screen.findByTestId('waveform-split')
      await screen.findByTestId('waveform-gain-delta')
      await runFrame()
      vi.mocked(drawWaveform).mockClear()
      vi.mocked(drawOutline).mockClear()
      return mounted
    }

    // The eye follows the wave growing out of the original; a cut from one drawing to
    // another says something changed but not what.
    it('grows the wave from the original to the result, once per frame', async () => {
      const { pick } = await settled()
      pick(PEAK)
      const heights: number[] = []
      for (let i = 0; i < 20; i++) {
        const drawn = vi.mocked(drawWaveform).mock.calls.length
        await runFrame()
        const painted = vi.mocked(drawWaveform).mock.calls.length - drawn
        expect(painted).toBeLessThanOrEqual(1)
        if (painted) heights.push(loudest())
      }
      expect(heights.length).toBeGreaterThan(8)
      expect(heights[0]).toBeLessThan(1.2)
      expect(heights).toEqual([...heights].sort((a, b) => a - b))
      expect(heights.at(-1)).toBeCloseTo(10 ** (5.3 / 20))
      expect(vi.mocked(drawWaveform).mock.lastCall?.[2]).toMatchObject({
        limitDb: 0,
        limitMarks: 'tip',
      })
      expect(vi.mocked(drawOutline).mock.lastCall?.[1]).toBe(stereoWave.peaks)
      // The result would cover a line drawn before it.
      expect(vi.mocked(drawOutline).mock.invocationCallOrder.at(-1)).toBeGreaterThan(
        vi.mocked(drawWaveform).mock.invocationCallOrder.at(-1) ?? Number.NaN,
      )
    })

    it('shrinks back to the original when the option is taken off', async () => {
      const { pick } = await settled()
      pick(PEAK)
      for (let i = 0; i < 20; i++) await runFrame()
      pick(CFG_NONE)
      await runFrame()
      await runFrame()
      await runFrame()
      expect(loudest()).toBeGreaterThan(0)
      expect(loudest()).toBeLessThanOrEqual(1)
      for (let i = 0; i < 20; i++) await runFrame()
      expect(vi.mocked(drawWaveform).mock.lastCall?.[1]).toEqual(stereoWave.peaks)
    })

    // A figure caught halfway is true for no option.
    it('reads out the settled level under the cursor from the first frame', async () => {
      const { pick } = await settled()
      const strip = screen.getByTestId('waveform-strip')
      strip.getBoundingClientRect = () =>
        ({ left: 0, width: 200, top: 0, height: 48, right: 200, bottom: 48, x: 0, y: 0 }) as DOMRect
      // Bucket 2 of [0.1, 0.9, 0.4, 1] is 0.4, -8.0 dB, and 5.3 dB more is -2.7.
      fireEvent.pointerMove(strip, { clientX: 120 })
      expect(screen.getByTestId('waveform-hover')).toHaveTextContent('-8.0 dB')
      pick(PEAK)
      expect(screen.getByTestId('waveform-hover')).toHaveTextContent('-2.7 dB')
    })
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

  // This deep the DJ looks at single peaks, and a wave growing under them reads as a blur.
  // The window is decoded under the preview too, so going back has it at hand.
  it('switches between the option and the original at once', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(PANEL)
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(PANEL * ZOOM)
    const waveformWindow = vi.fn(async () => ({ peaks: windowPeaks, rms: windowPeaks }))
    installApi({ waveformWindow })
    const client = createQueryClient()
    const strip = (preview: { gainDb?: number; limitDb?: number }) => (
      <QueryClientProvider client={client}>
        <Strip
          wave={wave}
          loading={false}
          loudness={undefined}
          color={AFTER_COLOR}
          inputPath="/m/a.flac"
          zoom={ZOOM}
          {...preview}
        />
      </QueryClientProvider>
    )
    const { rerender } = render(strip({ gainDb: 6, limitDb: 0 }))
    const base = screen.getByTestId('waveform-strip').querySelector('canvas')
    await waitFor(() => expect(waveformWindow).toHaveBeenCalled())
    await act(async () => {})
    vi.mocked(drawWaveform).mockClear()

    rerender(strip({}))
    const hiRes = screen.getByTestId('waveform-hires')
    const draws = (on: Element | null) =>
      vi.mocked(drawWaveform).mock.calls.filter(([canvas]) => canvas === on)
    expect(draws(hiRes).map(([, peaks]) => peaks)).toEqual([windowPeaks])
    expect(draws(base)).toEqual([])

    rerender(strip({ gainDb: 6, limitDb: 0 }))
    expect(screen.queryByTestId('waveform-hires')).not.toBeInTheDocument()
    await waitFor(() => expect(draws(base)).toHaveLength(1))
    await new Promise((r) => setTimeout(r, 60))
    expect(draws(base).map(([, peaks]) => peaks[0])).toEqual([
      expect.closeTo(wave.peaks[0] * 10 ** (6 / 20)),
    ])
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
