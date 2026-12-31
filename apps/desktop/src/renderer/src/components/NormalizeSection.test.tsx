// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useEffect, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  DeclickConfig,
  NormalizeConfig,
  OutputFormat,
  TrackMetadata,
} from '../../../shared/types'
import { resetEditorSections, useMaximizedSection } from '../hooks/useEditorSections'
import i18n from '../i18n'
import { createQueryClient } from '../lib/queryClient'
import type { TrackItem } from '../types'
import { NormalizeSection } from './NormalizeSection'

const cfg: NormalizeConfig = { mode: 'none', targetLufs: -14, truePeakDb: -1, peakDb: -1 }

function track(over: Partial<TrackItem> = {}): TrackItem {
  return {
    id: 'a',
    inputPath: '/music/a.wav',
    fileName: 'a.wav',
    listLabel: 'a.wav',
    query: '',
    status: 'idle',
    meta: { title: '' } as TrackMetadata,
    ...over,
  }
}

function renderSection(
  item: TrackItem,
  selectedCount = 1,
  loudness: unknown = null,
  // The estimate only exists with a mode active, so a test that reads it passes one in.
  value: NormalizeConfig = cfg,
  showHints?: boolean,
  format: OutputFormat = 'aiff',
  open = true,
  scan: Promise<unknown> = Promise.resolve(null),
  declick?: DeclickConfig,
  api: Record<string, unknown> = {},
): ReturnType<typeof vi.fn> {
  const onChange = vi.fn()
  ;(window as unknown as { api: unknown }).api = {
    waveform: vi.fn().mockResolvedValue({ peaks: [0.5, 1], rms: [0.2, 0.4], durationSec: 10 }),
    waveformScan: vi.fn(() => scan),
    loudness: vi.fn().mockResolvedValue(loudness),
    cancelAnalysis: vi.fn(),
    peekAnalysis: vi.fn().mockResolvedValue(null),
    ...api,
  }
  const client = createQueryClient()
  render(
    <QueryClientProvider client={client}>
      <NormalizeSection
        value={value}
        open={open}
        onToggle={vi.fn()}
        onChange={onChange}
        item={item}
        selectedCount={selectedCount}
        format={format}
        showHints={showHints}
        declick={declick}
      />
    </QueryClientProvider>,
  )
  return onChange
}

// The section with a parent that keeps what it is handed, as the editor does.
function mountLive(
  first: TrackItem,
  loudness: unknown = null,
  api: Record<string, unknown> = {},
): { update: (item: TrackItem) => void } {
  ;(window as unknown as { api: unknown }).api = {
    waveform: vi.fn().mockResolvedValue({ peaks: [0.5, 1], rms: [0.2, 0.4], durationSec: 10 }),
    waveformScan: vi.fn().mockResolvedValue(null),
    loudness: vi.fn().mockResolvedValue(loudness),
    cancelAnalysis: vi.fn(),
    peekAnalysis: vi.fn().mockResolvedValue(null),
    ...api,
  }
  const client = createQueryClient()
  function Live({ item }: { item: TrackItem }): React.JSX.Element {
    const [value, setValue] = useState(cfg)
    return (
      <NormalizeSection
        value={value}
        open
        onToggle={vi.fn()}
        onChange={setValue}
        item={item}
        selectedCount={1}
        format="aiff"
      />
    )
  }
  const ui = (item: TrackItem): React.JSX.Element => (
    <QueryClientProvider client={client}>
      <Live item={item} />
    </QueryClientProvider>
  )
  const { rerender } = render(ui(first))
  return { update: (item) => rerender(ui(item)) }
}

beforeEach(() => {
  HTMLCanvasElement.prototype.getContext = vi.fn(() => null)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// The before/after pair lives with the normalization controls whose effect it
// proves. It can only exist once there IS an after: never before a conversion,
// never for an in-place export (the rewritten source leaves no honest "before"),
// and never in multi-select, where `item` is just the anchor of the selection.
describe('NormalizeSection before/after waveforms', () => {
  it('shows the pair once the track has a converted output', async () => {
    renderSection(track({ outputPath: '/out/a.aiff', status: 'done' }))
    expect(await screen.findByTestId('waveform-compare')).toBeInTheDocument()
  })

  it('shows no pair before the track converts', async () => {
    renderSection(track())
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByTestId('waveform-compare')).not.toBeInTheDocument()
  })

  it('shows no pair for an in-place export that rewrote the source', async () => {
    renderSection(track({ outputPath: '/music/a.wav', status: 'done' }))
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByTestId('waveform-compare')).not.toBeInTheDocument()
  })

  it('shows no pair in multi-select', async () => {
    renderSection(track({ outputPath: '/out/a.aiff', status: 'done' }), 3)
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByTestId('waveform-compare')).not.toBeInTheDocument()
  })

  // Before a conversion exists the section still shows the source's own waveform, so
  // the controls aren't tuned blind: the wave (and its clipping peaks) is what the
  // normalization decision is about.
  it('shows the source waveform alone before the track converts', async () => {
    renderSection(track())
    expect(await screen.findByTestId('waveform-solo')).toBeInTheDocument()
  })

  it('previews the gain off a wave and loudness already on disk before its live probe answers', async () => {
    const onDisk: Record<string, unknown> = {
      waveform: { peaks: [0.5, 1], rms: [0.2, 0.4], durationSec: 10 },
      loudness: {
        integratedLufs: -20,
        truePeakDb: -6,
        lra: 5,
        channelBalanceDb: null,
        dcOffset: null,
        crestDb: null,
        noiseFloorDb: null,
      },
    }
    ;(window as unknown as { api: unknown }).api = {
      waveform: vi.fn(() => new Promise(() => {})),
      waveformScan: vi.fn(() => new Promise(() => {})),
      loudness: vi.fn(() => new Promise(() => {})),
      cancelAnalysis: vi.fn(),
      peekAnalysis: vi.fn(async (family: string) => onDisk[family] ?? null),
    }
    render(
      <QueryClientProvider client={createQueryClient()}>
        <NormalizeSection
          value={{ ...cfg, mode: 'loudness' }}
          open
          onToggle={vi.fn()}
          onChange={vi.fn()}
          item={track()}
          selectedCount={1}
          format="aiff"
        />
      </QueryClientProvider>,
    )
    expect(await screen.findByTestId('waveform-gain-delta')).toBeInTheDocument()
  })

  it('replaces the solo waveform with the pair once converted', async () => {
    renderSection(track({ outputPath: '/out/a.aiff', status: 'done' }))
    expect(await screen.findByTestId('waveform-compare')).toBeInTheDocument()
    expect(screen.queryByTestId('waveform-solo')).not.toBeInTheDocument()
  })

  it('shows no solo waveform in multi-select', async () => {
    renderSection(track(), 3)
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByTestId('waveform-solo')).not.toBeInTheDocument()
  })

  // The wave has one place for good: bringing the pair into view would move it under the
  // eyes of whoever is already looking at it.
  it('does not scroll when the pair replaces the preview', async () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    const { update } = mountLive(track())
    await screen.findByTestId('waveform-solo')
    update(track({ outputPath: '/out/a.aiff', status: 'done' }))
    expect(await screen.findByTestId('waveform-compare')).toBeInTheDocument()
    expect(scroll).not.toHaveBeenCalled()
  })
})

describe('NormalizeSection on a converted track', () => {
  const done = (over: Partial<TrackItem> = {}): TrackItem =>
    track({ outputPath: '/out/a.aiff', status: 'done', processedNormalize: cfg, ...over })
  // What picking Club −9 leaves on the section, and so what a conversion after it records.
  const club: NormalizeConfig = { ...cfg, mode: 'loudness', targetLufs: -9 }

  // The pair measures a file made with other settings, so keeping it up would show the DJ
  // the old result under the option just picked.
  it('goes back to the preview when an option is picked', async () => {
    mountLive(done())
    expect(await screen.findByTestId('waveform-compare')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('normalize-option-club'))
    expect(screen.queryByTestId('waveform-compare')).not.toBeInTheDocument()
    expect(screen.getByTestId('waveform-solo')).toBeInTheDocument()
  })

  it('goes back to the preview when the suggestion is applied', async () => {
    mountLive(done(), { ...measuredLoud, truePeakDb: -5.5 })
    fireEvent.click(await screen.findByTestId('normalize-suggest', undefined, { timeout: 3000 }))
    expect(screen.getByTestId('waveform-solo')).toBeInTheDocument()
  })

  it('brings the pair back once converted again onto the same file', async () => {
    const { update } = mountLive(done())
    fireEvent.click(await screen.findByTestId('normalize-option-club'))
    update(done({ status: 'processing' }))
    expect(screen.getByTestId('waveform-solo')).toBeInTheDocument()
    update(done({ processedNormalize: club }))
    expect(screen.getByTestId('waveform-compare')).toBeInTheDocument()
  })

  it('brings the pair back for a new output', async () => {
    const { update } = mountLive(done())
    fireEvent.click(await screen.findByTestId('normalize-option-club'))
    update(done({ outputPath: '/out/b.aiff', processedNormalize: club }))
    expect(screen.getByTestId('waveform-compare')).toBeInTheDocument()
  })

  it('brings the pair back when the option it was converted with is picked again', async () => {
    mountLive(done())
    fireEvent.click(await screen.findByTestId('normalize-option-club'))
    expect(screen.queryByTestId('waveform-compare')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('normalize-option-none'))
    expect(screen.getByTestId('waveform-compare')).toBeInTheDocument()
  })

  // The file being written follows the option it started with, not the one picked since.
  it('keeps the preview when the suggestion is applied during a conversion', async () => {
    const { update } = mountLive(done({ status: 'processing' }), {
      ...measuredLoud,
      truePeakDb: -5.5,
    })
    fireEvent.click(await screen.findByTestId('normalize-suggest', undefined, { timeout: 3000 }))
    expect(screen.getByTestId('waveform-solo')).toBeInTheDocument()
    update(done())
    expect(screen.getByTestId('waveform-solo')).toBeInTheDocument()
    expect(screen.queryByTestId('waveform-compare')).not.toBeInTheDocument()
  })

  it('keeps the preview when converting again under another option fails', async () => {
    const { update } = mountLive(done())
    fireEvent.click(await screen.findByTestId('normalize-option-club'))
    update(done({ status: 'processing' }))
    update(done({ status: 'error' }))
    expect(screen.getByTestId('waveform-solo')).toBeInTheDocument()
    expect(screen.queryByTestId('waveform-compare')).not.toBeInTheDocument()
  })

  // The pair's strip was the last one reading the source, and cancelling one read of a file
  // stops them all: the loudness came back empty and stayed so until the app was reopened.
  it('does not cancel the reads of the source when the preview replaces the pair', async () => {
    const never = (): Promise<never> => new Promise(() => {})
    mountLive(done(), null, { waveform: vi.fn(never), loudness: vi.fn(never) })
    await waitFor(() =>
      expect(window.api.waveform).toHaveBeenCalledWith('/music/a.wav', expect.anything()),
    )
    fireEvent.click(screen.getByTestId('normalize-option-club'))
    expect(await screen.findByTestId('waveform-solo')).toBeInTheDocument()
    expect(window.api.cancelAnalysis).not.toHaveBeenCalledWith('/music/a.wav')
  })

  // Leaving for another track and coming back mounts the section anew, with the file of the
  // old option still on the track until the new one is written, or for good if it never is.
  it.each(['processing', 'error', 'idle'] as const)(
    'opens on the preview over a file of another option while the track is %s',
    async (status) => {
      mountLive(done({ status, processedNormalize: club }))
      expect(await screen.findByTestId('waveform-solo')).toBeInTheDocument()
      expect(screen.queryByTestId('waveform-compare')).not.toBeInTheDocument()
    },
  )

  // The editor mounts anew per track: coming back to one retuned after converting must not
  // show the old file as the result of the option now picked.
  it('opens on the preview when the settings are no longer those of the file', async () => {
    mountLive(done({ processedNormalize: { ...cfg, mode: 'loudness' } }))
    expect(await screen.findByTestId('waveform-solo')).toBeInTheDocument()
    expect(screen.queryByTestId('waveform-compare')).not.toBeInTheDocument()
  })
})

// Under the wave they took a line of their own between the figures and the sentence that
// explains them. Beside maximize they are with the other control over how the wave is seen.
describe('NormalizeSection wave tools', () => {
  const strip = (): HTMLElement =>
    screen.getByTestId('section-maximize').parentElement as HTMLElement

  it('go in the title strip, not under the wave', async () => {
    mountLive(track())
    expect(strip()).toContainElement(await screen.findByTestId('waveform-zoom-in'))
  })

  it('give their place to the two views once converted', async () => {
    mountLive(track({ outputPath: '/out/a.aiff', status: 'done' }))
    expect(strip()).toContainElement(await screen.findByTestId('waveform-view-overlay'))
    expect(screen.queryByTestId('waveform-zoom-in')).not.toBeInTheDocument()
  })

  it('go away with the fold and in a multi-selection', () => {
    renderSection(track(), 1, null, cfg, undefined, 'aiff', false)
    expect(screen.queryByTestId('normalize-tools')).not.toBeInTheDocument()
    cleanup()
    renderSection(track(), 3)
    expect(screen.queryByTestId('normalize-tools')).not.toBeInTheDocument()
  })

  // The figures already tell what the sentence would, and a line of its own for the slider
  // would push the options down on a change of view.
  it('put the fade of the overlaid view where the sentence goes', async () => {
    mountLive(track({ outputPath: '/out/a.aiff', status: 'done' }))
    const verdict = screen.getByTestId('normalize-verdict')
    expect(screen.getByTestId('normalize-outcome')).not.toBeEmptyDOMElement()
    fireEvent.click(await screen.findByTestId('waveform-view-overlay'))
    expect(verdict).toContainElement(screen.getByTestId('waveform-overlay-fade'))
    // The emptied sentences share its cell and come after it: under them no drag reached it.
    expect(verdict.firstElementChild).toHaveClass('relative', 'z-10')
    expect(screen.getByTestId('normalize-outcome')).toBeEmptyDOMElement()
    expect(screen.getByTestId('normalize-finding')).toBeEmptyDOMElement()
    fireEvent.click(screen.getByTestId('waveform-view-side'))
    expect(screen.queryByTestId('waveform-overlay-fade')).not.toBeInTheDocument()
    expect(screen.getByTestId('normalize-outcome')).not.toBeEmptyDOMElement()
  })
})

describe('NormalizeSection layout', () => {
  const loud: NormalizeConfig = { mode: 'loudness', targetLufs: -14, truePeakDb: -1, peakDb: -1 }

  function renderWith(
    over: {
      open?: boolean
      value?: NormalizeConfig
      format?: OutputFormat
      onChange?: (config: NormalizeConfig) => void
      loudness?: unknown
      // Measured already, while the section was open.
      seeded?: unknown
      selectedCount?: number
    } = {},
  ): ReturnType<typeof render> {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      peekAnalysis: vi.fn().mockResolvedValue(null),
      waveform: vi.fn().mockResolvedValue({ peaks: [0.5, 1], rms: [0.2, 0.4], durationSec: 10 }),
      loudness: vi.fn().mockResolvedValue(over.loudness ?? null),
    }
    const client = createQueryClient()
    if (over.seeded) client.setQueryData(['loudness', track().inputPath], over.seeded)
    return render(
      <QueryClientProvider client={client}>
        <NormalizeSection
          value={over.value ?? cfg}
          open={over.open ?? true}
          onToggle={vi.fn()}
          onChange={over.onChange ?? vi.fn()}
          item={track()}
          selectedCount={over.selectedCount ?? 1}
          format={over.format ?? 'alac'}
        />
      </QueryClientProvider>,
    )
  }

  // The header ⓘ says what the section does, like every other section's. As a button it
  // opened the loudness-metrics help instead, so the sentence it showed promised one thing
  // and the click delivered another.
  it('keeps the header info as a plain note about the section', () => {
    renderWith()
    const info = screen.getByTestId('section-help')
    expect(info).toHaveAttribute('role', 'note')
    expect(info).toHaveTextContent(i18n.t('normalize.editorHint'))
  })

  it('reads the off state as the original loudness', () => {
    renderWith({ open: false, value: cfg })
    expect(screen.getByTestId('normalize-row-sentence')).toHaveTextContent('Original loudness')
    expect(screen.getByTestId('normalize-row-sentence')).toHaveAttribute('data-tone', 'muted')
    expect(screen.queryByTestId('normalize-active-badge')).not.toBeInTheDocument()
  })

  it('names the target while the measurement is not there', () => {
    renderWith({ open: false, value: loud })
    expect(screen.getByTestId('normalize-row-sentence')).toHaveTextContent('Levels to -14 LUFS')
    expect(screen.getByTestId('normalize-row-sentence')).toHaveAttribute('data-tone', 'accent')
  })

  // The folded sentence already names the target in LUFS or dBFS, which says the mode, so
  // a mode badge beside it only repeated it.
  it('lets the folded sentence alone say the active mode', () => {
    renderWith({ open: false, value: loud })
    expect(screen.getByTestId('normalize-row-sentence')).toHaveTextContent('LUFS')
    expect(screen.queryByTestId('normalize-active-badge')).toBeNull()
  })

  // The folded header always carried the true-peak ceiling next to the target; the
  // sentence that replaced the bare figures must not lose it.
  it('keeps the true-peak ceiling beside the loudness target', () => {
    renderWith({ open: false, value: loud })
    expect(screen.getByTestId('normalize-row-sentence')).toHaveTextContent(
      `Levels to -14 LUFS · ${loud.truePeakDb} dBTP`,
    )
  })

  // As one string it was cut in the middle of the ceiling, "-1 d…", in a common editor width.
  it('keeps the ceiling apart from the target, so it goes whole when it does not fit', () => {
    renderWith({ open: false, value: loud })
    expect(screen.getByTestId('normalize-row-sentence-detail')).toHaveTextContent(
      `· ${loud.truePeakDb} dBTP`,
    )
  })

  // "Where it is now and where it will land" is the whole decision; once the measurement
  // the section already runs has landed, the row says both, and only the second in the accent.
  it('says where the track sounds now and where it will come out once measured', async () => {
    renderWith({
      open: false,
      value: loud,
      loudness: { integratedLufs: -21.8, truePeakDb: -3, lra: 6 },
    })
    await waitFor(
      () => expect(screen.getByTestId('normalize-found-pill')).toHaveTextContent(/^-21\.8 LUFS$/),
      { timeout: 3000 },
    )
    const plan = screen.getByTestId('normalize-row-sentence')
    expect(plan).toHaveTextContent(/^Levels to -14 LUFS/)
    expect(plan).toHaveAttribute('data-tone', 'accent')
    expect(
      screen.getByTestId('normalize-found-pill').compareDocumentPosition(plan) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('says the measured loudness alone with nothing picked, which already tells it stays', () => {
    renderWith({
      open: false,
      value: cfg,
      seeded: { integratedLufs: -21.8, truePeakDb: -3, lra: 6 },
    })
    expect(screen.getByTestId('normalize-found-pill')).toHaveTextContent(/^-21\.8 LUFS$/)
    expect(screen.queryByTestId('normalize-row-sentence')).toBeNull()
  })

  it('names the peak ceiling in peak mode', () => {
    renderWith({
      open: false,
      value: { mode: 'peak', targetLufs: -14, truePeakDb: -1, peakDb: -0.1 },
    })
    expect(screen.getByTestId('normalize-row-sentence')).toHaveTextContent('Peak at -0.1 dBFS')
  })

  it('drops the sentence once the section is open', () => {
    renderWith({ open: true, value: loud })
    expect(screen.queryByTestId('normalize-row-sentence')).not.toBeInTheDocument()
  })

  // In a multi-selection the anchor's measurement would pass for the whole batch.
  it('names only the target for a multi-selection', async () => {
    renderWith({
      open: false,
      value: loud,
      selectedCount: 3,
      loudness: { integratedLufs: -21.8, truePeakDb: -3, lra: 6 },
    })
    await new Promise((r) => setTimeout(r, 500))
    expect(screen.getByTestId('normalize-row-sentence')).toHaveTextContent('Levels to -14 LUFS')
  })

  // The cue warning used to sit between the dials and the wave, right where the eye
  // travels from moving the target to seeing the preview. It closes the section as a
  // footnote instead, and exactly once.
  it('shows the cue warning once, below the waveform', async () => {
    renderWith({ value: loud })
    const warning = await screen.findByTestId('normalize-cue-warning')
    expect(screen.getAllByText(/Re-encodes the audio/)).toHaveLength(1)
    const strip = screen.getByTestId('waveform-strip')
    expect(strip.compareDocumentPosition(warning) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  // Only ALAC loses the Traktor cues on the re-encode; on every other format a warning
  // would be noise the DJ learns to skip past. Its room stays: this section closes the
  // editor, so getting shorter would pull the wave down.
  it.each<[string, NormalizeConfig, OutputFormat]>([
    ['for a format that keeps the cues', loud, 'flac'],
    ['while normalization is off', cfg, 'alac'],
  ])('keeps the room of the cue warning, unseen, %s', async (_, value, format) => {
    renderWith({ value, format })
    expect(await screen.findByTestId('normalize-cue-warning')).toHaveClass('invisible')
    cleanup()
    renderWith({ value: loud, format: 'alac' })
    expect(await screen.findByTestId('normalize-cue-warning')).not.toHaveClass('invisible')
  })

  it('leads with the wave, then says one thing about it, then the options', () => {
    renderWith({ value: loud })
    const order = [
      'normalize-wave-slot',
      'normalize-verdict',
      'normalize-option-none',
      'normalize-cue-warning',
    ].map((id) => screen.getByTestId(id))
    for (let i = 1; i < order.length; i++)
      expect(
        order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
  })
})

// The measurement used to ride the header as its own pill. It doesn't any more: it was
// typographically identical to the target summary beside it (same template, same units,
// same tabular-nums), so the header printed one figure twice with nothing saying which was
// which — and it took 164px of a 241px header, truncating the target to "No…". The figure
// is not lost: the estimate below opens with it, and Quality grades it by colour.
describe('NormalizeSection measured figures', () => {
  it('opens the estimate with the source measurement instead of a header pill', async () => {
    renderSection(
      track(),
      1,
      { integratedLufs: -8.6, truePeakDb: 0.2, loudnessRange: 5, samplePeakDb: 0.1 },
      // The estimate only renders with a mode active — mode 'none' has nothing to predict.
      { mode: 'loudness', targetLufs: -14, truePeakDb: -1, peakDb: -1 },
    )
    // Target -14 from -8.6 is -5.4 dB of gain, landing the 0.2 dBTP peak at -5.2.
    const figures = await screen.findByTestId('waveform-figures')
    await waitFor(() => expect(figures).toHaveTextContent('Volume -8.6 → -14.0 LUFS'), {
      timeout: 3000,
    })
    expect(figures).toHaveTextContent('Peak 0.2 → -5.2 dBTP')
    expect(screen.queryByTestId('normalize-measured-pill')).not.toBeInTheDocument()
    expect(screen.queryByTestId('normalize-prediction')).not.toBeInTheDocument()
  })

  it('shows no pill before the measurement exists', async () => {
    renderSection(track())
    await screen.findByTestId('waveform-solo')
    expect(screen.queryByTestId('normalize-measured-pill')).not.toBeInTheDocument()
  })

  // With several rows selected the dials look exactly as they do for one track, but the
  // batch applies whatever they say to EVERY selected track — one shared override, not a
  // per-track value. The section hid its waveform and said nothing else, so a user tuning
  // what looked like this track's loudness was silently setting it for all forty.
  describe('scope of a multi-selection', () => {
    // The editor title already says "Editing 40 tracks", so the scope line names the
    // selection without counting it a second time.
    it('says the settings apply to the whole selection without repeating its count', () => {
      renderSection(track(), 40)
      expect(screen.getByTestId('normalize-scope')).toHaveTextContent(
        'These settings apply to all selected tracks.',
      )
    })

    // The anchor's wave, figures and suggestion would pass for the whole selection's.
    it('shows nothing measured on one track, only the options', async () => {
      renderSection(
        track(),
        3,
        { integratedLufs: -18, truePeakDb: -5.5, lra: 6 },
        {
          ...cfg,
          mode: 'loudness',
        },
      )
      await new Promise((r) => setTimeout(r, 0))
      expect(screen.getByTestId('normalize-option-none')).toBeInTheDocument()
      for (const id of ['normalize-finding', 'normalize-wave-slot', 'normalize-outcome'])
        expect(screen.queryByTestId(id)).not.toBeInTheDocument()
    })

    // A batch to ALAC loses the cues of every track in it, so the warning counts even more
    // here than on one track. Its room stays for the same reason as there.
    it.each<[string, Partial<NormalizeConfig>, OutputFormat, boolean]>([
      ['warns that ALAC loses the cues', { mode: 'loudness' }, 'alac', true],
      ['keeps the room of the warning for FLAC', { mode: 'loudness' }, 'flac', false],
      ['keeps the room of the warning on Off', { mode: 'none' }, 'alac', false],
    ])('%s', (_, over, format, shown) => {
      renderSection(track(), 3, null, { ...cfg, ...over }, undefined, format)
      const warning = screen.getByTestId('normalize-cue-warning')
      expect(warning.classList.contains('invisible')).toBe(!shown)
      expect(
        screen.getByTestId('normalize-option-none').compareDocumentPosition(warning) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    })

    it('says nothing about scope for a single track', () => {
      renderSection(track(), 1)
      expect(screen.queryByTestId('normalize-scope')).not.toBeInTheDocument()
    })
  })
})

const measuredLoud = {
  integratedLufs: -16.3,
  truePeakDb: -3.3,
  lra: 6.8,
  channelBalanceDb: null,
  dcOffset: null,
  crestDb: null,
  noiseFloorDb: null,
}

describe('NormalizeSection finding', () => {
  function mount(truePeakDb: number, value: NormalizeConfig = cfg): ReturnType<typeof vi.fn> {
    return renderSection(track(), 1, { ...measuredLoud, truePeakDb }, value)
  }

  // Normalization starts off, which is when a DJ most needs to be told there is room. Channels
  // taken separately would not all move by the gain offered, so that goes off with it.
  it('raises the track to a peak of -1 when the suggestion is taken', async () => {
    const onChange = mount(-5.5, {
      ...cfg,
      peakDb: -3,
      peakPerChannel: true,
      removeDcOffset: true,
    })
    fireEvent.click(await screen.findByTestId('normalize-suggest', undefined, { timeout: 3000 }))
    expect(onChange).toHaveBeenCalledExactlyOnceWith({
      ...cfg,
      mode: 'peak',
      peakDb: -1,
      peakPerChannel: false,
      removeDcOffset: true,
    })
  })

  // One peak sizes the button, the sentence and the figures, or they would announce three
  // different results for one conversion. -4.5 dBTP with its loudest sample at -5.3.
  it('sizes everything from the loudest sample, as the conversion does', async () => {
    const lane = (peak: number) => ({ peaks: [0.1, peak], clipped: [false, false] })
    const scan = { clipped: [false, false], channels: [lane(0.3), lane(10 ** (-5.3 / 20))] }
    renderSection(
      track(),
      1,
      { ...measuredLoud, integratedLufs: -18, truePeakDb: -4.5 },
      { ...cfg, mode: 'peak', peakDb: -2 },
      undefined,
      'aiff',
      true,
      Promise.resolve(scan),
    )
    await waitFor(
      () => expect(screen.getByTestId('normalize-outcome')).toHaveAttribute('data-plan', 'gain'),
      { timeout: 3000 },
    )
    const figures = screen.getByTestId('waveform-figures')
    expect(figures).toHaveTextContent('Volume -18.0 → -14.7 LUFS')
    expect(figures).toHaveTextContent('Peak -4.5 → -1.2 dBTP')
    expect(figures).toHaveTextContent('Gain +3.3 dB')
  })

  // Announced from the true peak first, every figure would change under the DJ's eyes when
  // the scan lands.
  it('announces no peak result until the scan is in', async () => {
    renderSection(
      track(),
      1,
      { ...measuredLoud, truePeakDb: -5.5 },
      { ...cfg, mode: 'peak', peakDb: -2 },
      undefined,
      'aiff',
      true,
      new Promise(() => {}),
    )
    await waitFor(() => expect(window.api.loudness).toHaveBeenCalled(), { timeout: 3000 })
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.getByTestId('normalize-finding')).toBeEmptyDOMElement()
    expect(screen.getByTestId('normalize-outcome')).toBeEmptyDOMElement()
    expect(screen.queryByTestId('waveform-gain-delta')).not.toBeInTheDocument()
  })

  const lane = (...peaks: number[]) => ({ peaks, clipped: peaks.map(() => false) })
  const db = (level: number): number => 10 ** (level / 20)

  // A needle drop in a head that is being cut: the conversion never measures it, so counting
  // it would announce less room than the track has.
  it('sizes the room on what a trim keeps', async () => {
    const wave = lane(db(-2), db(-8), db(-8), db(-9))
    renderSection(
      track({ trim: { startSec: 3 }, duration: 12 }),
      1,
      { ...measuredLoud, truePeakDb: -1.5 },
      { ...cfg, mode: 'peak', peakDb: -2 },
      undefined,
      'aiff',
      true,
      Promise.resolve({ clipped: [], channels: [wave, wave] }),
      undefined,
      { waveform: vi.fn().mockResolvedValue({ ...wave, rms: wave.peaks, durationSec: 12 }) },
    )
    const figures = screen.getByTestId('waveform-figures')
    await waitFor(() => expect(figures).toHaveTextContent('Gain +6.0 dB'), { timeout: 3000 })
    // -8.0 with the 0.5 dB the true peak had over the samples of the whole file.
    expect(figures).toHaveTextContent('Peak -1.5 dBTP')
    // The head would clip, but it is not in the file being made.
    expect(screen.queryByTestId('waveform-clipped')).not.toBeInTheDocument()
  })

  // One channel is drawn as it is, so the wave itself holds its loudest sample.
  it('reads the loudest sample of a mono file off its wave', async () => {
    renderSection(
      track(),
      1,
      { ...measuredLoud, truePeakDb: -4 },
      cfg,
      undefined,
      'aiff',
      true,
      Promise.resolve({ clipped: [] }),
      undefined,
      {
        waveform: vi
          .fn()
          .mockResolvedValue({ peaks: [db(-5), 0.1], rms: [0.1, 0.1], durationSec: 10 }),
        properties: vi.fn().mockResolvedValue({ channels: 1 }),
      },
    )
    expect(
      await screen.findByRole('button', { name: 'Raise 4.0 dB' }, { timeout: 3000 }),
    ).toBeInTheDocument()
  })

  // Repairing clicks or centring the signal changes the peaks before the gain is sized, by an
  // amount nothing here has measured. Better no offer than one the file contradicts.
  it.each([
    ['clicks are repaired', cfg, { mode: 'standard', noise: 'off' } as DeclickConfig, 0],
    ['noise is reduced', cfg, { mode: 'off', noise: 'soft' } as DeclickConfig, 0],
    ['an offset is removed', { ...cfg, removeDcOffset: true }, undefined, 0.02],
  ])('offers nothing while %s, holding the room', async (_, value, declick, dcOffset) => {
    renderSection(
      track(),
      1,
      { ...measuredLoud, truePeakDb: -5.5, dcOffset },
      value,
      undefined,
      'aiff',
      true,
      undefined,
      declick,
    )
    await waitFor(() => expect(screen.getByTestId('waveform-figures')).toHaveTextContent('-16.3'))
    expect(screen.getByTestId('normalize-finding')).toBeEmptyDOMElement()
    expect(screen.getAllByTestId('normalize-finding-sizer')).toHaveLength(2)
  })

  // One sentence under the wave: with nothing picked it is what the track allows, and from
  // then on what the pick will do.
  it('gives way to the outcome once an option is picked', async () => {
    mountLive(track(), { ...measuredLoud, truePeakDb: -5.5 })
    await screen.findByTestId('normalize-suggest', undefined, { timeout: 3000 })
    expect(screen.getByTestId('normalize-outcome')).toBeEmptyDOMElement()
    fireEvent.click(screen.getByTestId('normalize-option-club'))
    expect(screen.getByTestId('normalize-finding')).toBeEmptyDOMElement()
    expect(screen.getByTestId('normalize-outcome')).not.toBeEmptyDOMElement()
  })

  // The button goes away with the press, and a keyboard focus on it would fall to the page.
  it('hands the focus to the option it picks', async () => {
    mountLive(track(), { ...measuredLoud, truePeakDb: -5.5 })
    const suggest = await screen.findByTestId('normalize-suggest', undefined, { timeout: 3000 })
    suggest.focus()
    fireEvent.click(suggest)
    expect(screen.getByTestId('normalize-option-peak')).toHaveFocus()
    expect(screen.getByTestId('normalize-option-peak')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('waveform-figures')).toHaveTextContent('Gain +4.5 dB')
  })

  it('still offers it when there is no offset to remove', async () => {
    mount(-5.5, { ...cfg, removeDcOffset: true })
    expect(
      await screen.findByTestId('normalize-suggest', undefined, { timeout: 3000 }),
    ).toBeInTheDocument()
  })

  it('suggests nothing without a decibel of room', async () => {
    mount(-1.5)
    await waitFor(
      () => expect(screen.getByTestId('normalize-finding')).toHaveTextContent('no room'),
      { timeout: 3000 },
    )
    expect(screen.queryByTestId('normalize-suggest')).not.toBeInTheDocument()
  })
})

// A user emailed asking why his files sometimes came out at -1.0 dBTP and sometimes lower.
// The answer is whether the limiter had to act on his track, so the section says it BEFORE
// converting.
describe('NormalizeSection outcome', () => {
  async function outcome(
    value: NormalizeConfig,
    loudness: Partial<typeof measuredLoud> = {},
  ): Promise<HTMLElement> {
    renderSection(track(), 1, { ...measuredLoud, ...loudness }, value)
    const line = screen.getByTestId('normalize-outcome')
    await waitFor(() => expect(line).not.toBeEmptyDOMElement(), { timeout: 3000 })
    return line
  }

  it('says an untouched track stays as it is, with no need of a measurement', () => {
    renderSection(track())
    const line = screen.getByTestId('normalize-outcome')
    expect(line).toHaveAttribute('data-plan', 'none')
    expect(line).toHaveTextContent('It stays as it is.')
  })

  it('says a constant gain is enough when the peaks stay under the ceiling', async () => {
    const line = await outcome(
      { ...cfg, mode: 'loudness', targetLufs: -13 },
      { integratedLufs: -18.2, truePeakDb: -6.5 },
    )
    expect(line).toHaveAttribute('data-plan', 'gain')
    expect(line).toHaveTextContent('The whole track moves evenly, without the limiter.')
  })

  it('announces for a peak target the same gain the suggestion offers', async () => {
    const line = await outcome({ ...cfg, mode: 'peak' }, { truePeakDb: -5.5 })
    expect(line).toHaveAttribute('data-plan', 'gain')
    expect(screen.getByTestId('waveform-figures')).toHaveTextContent('Gain +4.5 dB')
  })

  // The gain stands among the figures right over it, and read twice in two lines.
  it.each([-15, -13, -9])(
    'leaves the gain to the figures for a target of %s',
    async (targetLufs) => {
      const line = await outcome({ ...cfg, mode: 'loudness', targetLufs })
      const gain = screen.getByTestId('waveform-gain-delta').textContent
      expect(gain).toMatch(/^[+-]?\d+\.\d$/)
      expect(line).not.toHaveTextContent(gain ?? '')
    },
  )

  // Each channel then gets the gain its own peak needs, so no single figure moves the track
  // evenly.
  it('says each channel goes to the peak on its own when they are taken separately', async () => {
    const line = await outcome({ ...cfg, mode: 'peak', peakDb: -1.5, peakPerChannel: true })
    expect(line).toHaveAttribute('data-plan', 'gain')
    expect(line).toHaveTextContent('Takes each channel to -1.5 dB separately, without the limiter.')
  })

  // The box stays ticked when the mode changes, but only peak mode reads it.
  it('ignores the separate channels for a loudness target', async () => {
    const line = await outcome(
      { ...cfg, mode: 'loudness', targetLufs: -13, peakPerChannel: true },
      { integratedLufs: -18.2, truePeakDb: -6.5 },
    )
    expect(line).toHaveTextContent('The whole track moves evenly')
  })

  // By how much says how hard the limiter works on this track, which decides whether a loud
  // target is worth the punch it trades. +3.3 dB lands the -3.3 peak at 0.0, 1 dB over.
  it('says how much of the peaks the limiter holds back, and that so little is not heard', async () => {
    const line = await outcome({ ...cfg, mode: 'loudness', targetLufs: -13 })
    expect(line).toHaveAttribute('data-plan', 'limited')
    expect(line).toHaveTextContent(
      'The limiter trims up to 1.0 dB off the sharpest peaks, too little to hear.',
    )
    expect(screen.queryByTestId('normalize-outcome-mark')).not.toBeInTheDocument()
  })

  // Past 3 dB the limiter no longer shaves tips only: the loudest hits lose punch, and a DJ
  // picking a hot target has to see that without opening anything. +7.3 dB lands the -3.3
  // peak at 4.0, 5 dB over the ceiling.
  it('warns of the punch a hard-working limiter costs', async () => {
    const line = await outcome({ ...cfg, mode: 'loudness', targetLufs: -9 })
    expect(line).toHaveTextContent(
      'The limiter holds back up to 5.0 dB of peaks, at the cost of a little punch.',
    )
    expect(screen.getByTestId('normalize-outcome-mark')).toBeInTheDocument()
  })

  // A user wrote in missing the note that told him where the peaks end and why a file can
  // land under its target. It is one hover or one Tab away, with this track's figures.
  it('keeps the whole mechanism one focus away', async () => {
    const line = await outcome({ ...cfg, mode: 'loudness', targetLufs: -9 })
    act(() => line.focus())
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'Its peaks would pass the ceiling by 5.0 dB, so the limiter holds them at -1.0 dBTP. Surco measures the file and, if it still crosses, renders it again with the peaks held lower, so it can land a little under -9.0 LUFS.',
    )
  })

  // "Pass the ceiling by 0.0 dB" is the figure that once read as if nothing passed.
  it('explains a graze without a figure that rounds to zero', async () => {
    const line = await outcome(
      { ...cfg, mode: 'loudness', targetLufs: -15 },
      { integratedLufs: -14.85, truePeakDb: -0.82 },
    )
    act(() => line.focus())
    const tip = screen.getByRole('tooltip')
    expect(tip).toHaveTextContent('Its peaks would land right on the -1.0 dBTP ceiling')
    expect(tip).not.toHaveTextContent('0.0')
  })

  // Nothing is held, so there is no mechanism to tell and no stop for the keyboard.
  it('has nothing more to tell when the limiter stays out', async () => {
    const line = await outcome(
      { ...cfg, mode: 'loudness', targetLufs: -13 },
      { integratedLufs: -18.2, truePeakDb: -6.5 },
    )
    expect(line).not.toHaveAttribute('tabindex')
  })

  // A user sent a screenshot reading "pass the ceiling by 0.0 dB": the peak was a few
  // hundredths over, enough for the limiter, and the figure read as if nothing passed. It was
  // once detected by comparing with "0.0", which a Spanish UI writes "0,0".
  it.each([
    ['en', 'barely grazes the peaks', '0.0'],
    ['es', 'apenas roza los picos', '0,0'],
  ])(
    'says in %s that the limiter only grazes them when that rounds to zero',
    async (lang, words, zero) => {
      await i18n.changeLanguage(lang)
      try {
        const line = await outcome(
          { ...cfg, mode: 'loudness', targetLufs: -15 },
          { integratedLufs: -14.85, truePeakDb: -0.82 },
        )
        expect(line).toHaveAttribute('data-plan', 'limited')
        expect(line).toHaveTextContent(words)
        expect(line).not.toHaveTextContent(zero)
      } finally {
        await i18n.changeLanguage('en')
      }
    },
  )

  // No measurement means no honest sentence.
  it('promises nothing without a measurement', async () => {
    renderSection(track(), 1, null, { ...cfg, mode: 'loudness' })
    await new Promise((r) => setTimeout(r, 0))
    const line = screen.getByTestId('normalize-outcome')
    expect(line).toBeEmptyDOMElement()
    expect(line).not.toHaveAttribute('data-plan')
  })

  // The figures are what the choice is made on, not an explanation.
  it('goes away with the explanations while the figures and the suggestion stay', async () => {
    renderSection(track(), 1, measuredLoud, cfg, false)
    const figures = await screen.findByTestId('waveform-figures')
    await waitFor(() => expect(figures).toHaveTextContent('-16.3 LUFS'), { timeout: 3000 })
    expect(screen.queryByTestId('normalize-outcome')).not.toBeInTheDocument()
    expect(screen.getByTestId('normalize-suggest')).toBeInTheDocument()
  })
})

describe('NormalizeSection reads', () => {
  const lane = { peaks: [0.1, 0.5], clipped: [false, false] }
  const found = {
    waveform: { peaks: [0.5, 1], rms: [0.2, 0.4], durationSec: 10 },
    waveformScan: { clipped: [false, false], channels: [lane, lane] },
    loudness: { ...measuredLoud, truePeakDb: -5.5 },
  }

  // Every first read stays in flight. Cancelling one read of a file stops them all, and main
  // answers each with the same nothing it gives for a file it cannot measure.
  function mountMidRead(value: NormalizeConfig) {
    const inFlight: ((stopped: boolean) => void)[] = []
    const read = (result: unknown) =>
      vi
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => inFlight.push((stopped) => resolve(stopped ? null : result))),
        )
        .mockResolvedValue(result)
    const settle = (stopped: boolean): void => {
      for (const end of inFlight.splice(0)) end(stopped)
    }
    const api = {
      waveform: read(found.waveform),
      waveformScan: read(found.waveformScan),
      loudness: read(found.loudness),
      cancelAnalysis: vi.fn(async () => settle(true)),
      peekAnalysis: vi.fn().mockResolvedValue(null),
    }
    ;(window as unknown as { api: unknown }).api = api
    const client = createQueryClient()
    const ui = (open: boolean, shown = true): React.JSX.Element => (
      <QueryClientProvider client={client}>
        {shown && (
          <NormalizeSection
            value={value}
            open={open}
            onToggle={vi.fn()}
            onChange={vi.fn()}
            item={track()}
            selectedCount={1}
            format="aiff"
          />
        )}
      </QueryClientProvider>
    )
    const { rerender } = render(ui(true))
    return {
      api,
      land: () => settle(false),
      show: (open: boolean, shown?: boolean) => rerender(ui(open, shown)),
    }
  }
  const options: [string, NormalizeConfig][] = [
    ['off', cfg],
    ['on', { ...cfg, mode: 'peak', peakDb: -2 }],
  ]
  // Over a loudest sample of -6.0, up to -1 or to the option's -2: the loudness and the scan
  // both have to be there.
  const offer = () => screen.findByText(/^Raise 5\.0 dB$|^\+4\.0$/, undefined, { timeout: 3000 })

  it.each(options)('keeps its reads when folded midway, with an option %s', async (_, value) => {
    const { api, land, show } = mountMidRead(value)
    await waitFor(() => expect(api.loudness).toHaveBeenCalledOnce())
    show(false)
    await act(async () => land())
    show(true)
    expect(await offer()).toBeInTheDocument()
    expect(api.cancelAnalysis).not.toHaveBeenCalled()
    expect(api.loudness).toHaveBeenCalledOnce()
  })

  it.each(options)('measures again a track left midway, with an option %s', async (_, value) => {
    const { api, show } = mountMidRead(value)
    await waitFor(() => expect(api.loudness).toHaveBeenCalledOnce())
    show(true, false)
    await waitFor(() => expect(api.cancelAnalysis).toHaveBeenCalled())
    await act(async () => {})
    show(true)
    expect(await offer()).toBeInTheDocument()
    expect(api.loudness).toHaveBeenCalledTimes(2)
    expect(api.waveformScan).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['folded', 1, false],
    ['with several tracks selected', 3, true],
  ])('decodes nothing while %s', async (_, selected, open) => {
    renderSection(track(), selected, null, cfg, undefined, 'aiff', open)
    await new Promise((r) => setTimeout(r, 0))
    expect(window.api.waveform).not.toHaveBeenCalled()
    expect(window.api.waveformScan).not.toHaveBeenCalled()
  })
})

// The section closes a scrolling editor: one that got shorter with an option would clamp the
// scroll and move the wave.
describe('NormalizeSection height', () => {
  const OPTIONS: NormalizeConfig[] = [
    cfg,
    { ...cfg, mode: 'peak' },
    { ...cfg, mode: 'peak', peakPerChannel: true },
    { ...cfg, mode: 'loudness' },
    { ...cfg, mode: 'loudness', targetLufs: -9 },
  ]
  const reserved = (): string[] =>
    ['normalize-finding-sizer', 'normalize-outcome-sizer'].flatMap((id) =>
      screen.queryAllByTestId(id).map((el) => el.outerHTML),
    )
  const rows = (): number =>
    screen.getByTestId('normalize-verdict').parentElement?.children.length ?? 0

  it.each([true, false])('is the same for every option, with explanations %s', (showHints) => {
    const seen = OPTIONS.flatMap((value) =>
      [null, measuredLoud].map((loudness) => {
        renderSection(track(), 1, loudness, value, showHints)
        const room = { rows: rows(), reserved: reserved() }
        cleanup()
        return room
      }),
    )
    expect(seen[0].reserved.length).toBe(showHints ? 8 : 2)
    for (const room of seen) expect(room).toEqual(seen[0])
  })

  it('stays when the pair gives way to the preview', async () => {
    mountLive(track({ outputPath: '/out/a.aiff', status: 'done' }))
    await screen.findByTestId('waveform-compare')
    const before = { rows: rows(), reserved: reserved() }
    fireEvent.click(screen.getByTestId('normalize-option-club'))
    expect({ rows: rows(), reserved: reserved() }).toEqual(before)
  })
})

describe('NormalizeSection folded summary', () => {
  // The section's one-line summary repeated the target and ceiling as raw numbers, so a
  // decimal target typed in Settings read "-14.5" in a Spanish UI.
  it('writes a decimal target and ceiling in the app language', async () => {
    await i18n.changeLanguage('es')
    try {
      renderSection(
        track(),
        1,
        measuredLoud,
        { ...cfg, mode: 'loudness', targetLufs: -14.5, truePeakDb: -1.5 },
        undefined,
        'aiff',
        false,
      )
      const summary = await screen.findByTestId('normalize-row-sentence')
      expect(summary.textContent).toContain('-14,5')
      expect(summary.textContent).toContain('-1,5 dBTP')
      expect(summary.textContent).not.toMatch(/\d\.\d/)
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})

describe('NormalizeSection on a song of a vinyl side', () => {
  // The room of one song is what keeps it below the loudest of its side: raised by it, the song
  // would leave the one gain they share.
  it('suggests no raise while the song goes by the whole side', async () => {
    renderSection(
      track(),
      1,
      { ...measuredLoud, truePeakDb: -5.5 },
      { ...cfg, mode: 'peak', peakDb: -6, wholeSide: true },
    )
    await waitFor(
      () => expect(screen.getByTestId('normalize-outcome')).toHaveAttribute('data-plan', 'gain'),
      { timeout: 3000 },
    )
    expect(screen.queryByTestId('normalize-suggest')).toBeNull()
    expect(screen.getByTestId('normalize-finding')).toBeEmptyDOMElement()
  })
})

// Folded out in the editor the wave is 96 px tall, and on the whole window it stayed so, with
// two thirds of it empty. Maximized, the section is laid out like the full cue editor.
describe('NormalizeSection on the whole window', () => {
  function Maximize(): null {
    const { setMaximized } = useMaximizedSection()
    useEffect(() => setMaximized('normalize'), [setMaximized])
    return null
  }
  const maximize = (): void => {
    render(<Maximize />)
  }
  afterEach(() => act(() => resetEditorSections()))

  const LOUD = { integratedLufs: -10.8, truePeakDb: -0.4, samplePeakDb: -0.5, dcOffset: 0 }

  it('says which track it is, since it covers the list and the editor', async () => {
    mountLive(
      track({
        duration: 240,
        meta: { title: 'Pray', artist: 'Gowan', bpm: '120', key: '6A' } as TrackMetadata,
      }),
    )
    maximize()
    const heading = await screen.findByTestId('maximized-heading')
    for (const fact of ['Pray', 'Gowan', '4:00', '120 BPM', '6A'])
      expect(heading).toHaveTextContent(fact)
  })

  // A toast lands on the corner where the controls are.
  it('lifts the toasts over its controls', async () => {
    mountLive(track())
    maximize()
    const picker = await screen.findByTestId('normalize-option-none')
    expect(picker.closest('[data-toast-lift]')).not.toBeNull()
  })

  it('leaves the window from its own button', async () => {
    mountLive(track())
    maximize()
    fireEvent.click(await screen.findByRole('button', { name: i18n.t('editor.sectionRestore') }))
    expect(screen.queryByTestId('maximized-heading')).not.toBeInTheDocument()
    expect(screen.getByTestId('section-title')).toBeInTheDocument()
  })

  it('gives the wave the height left over instead of a fixed one', async () => {
    mountLive(track(), LOUD)
    maximize()
    await screen.findByTestId('maximized-heading')
    expect(screen.getByTestId('waveform-scroller')).toHaveAttribute('data-fill', 'true')
  })

  it('keeps every control and figure of the folded section', async () => {
    mountLive(track(), LOUD)
    maximize()
    await screen.findByTestId('maximized-heading')
    for (const id of [
      'waveform-figures',
      'normalize-verdict',
      'normalize-option-none',
      'normalize-target-lufs',
      'normalize-remove-dc',
      'waveform-zoom-in',
    ])
      expect(await screen.findByTestId(id)).toBeInTheDocument()
  })

  // Zoomed in, the wave alone hides where in the song it is.
  it('moves the zoomed wave from the strip with the whole song', async () => {
    mountLive(track(), LOUD)
    maximize()
    const overview = await screen.findByTestId('normalize-overview')
    expect(screen.queryByTestId('normalize-overview-window')).not.toBeInTheDocument()
    fireEvent.click(await screen.findByTestId('waveform-zoom-in'))
    const scroller = screen.getByTestId('waveform-scroller')
    Object.defineProperty(scroller, 'scrollWidth', { value: 2000, configurable: true })
    Object.defineProperty(scroller, 'clientWidth', { value: 1000, configurable: true })
    overview.getBoundingClientRect = () => ({ left: 0, width: 1000 }) as DOMRect
    fireEvent.scroll(scroller)
    await waitFor(() =>
      expect(screen.getByTestId('normalize-overview-window')).toHaveStyle({ width: '50%' }),
    )
    // jsdom drops clientX from a pointer event it builds itself.
    fireEvent(overview, new MouseEvent('pointerdown', { clientX: 1000, bubbles: true }))
    expect(scroller.scrollLeft).toBe(1000)
  })

  // A narrower window keeps the scroll where it was in pixels, with no scroll event to say that
  // the wave now shows another stretch of the song.
  it('keeps the box of the strip on what the wave shows when the window changes size', async () => {
    const resized: (() => void)[] = []
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          resized.push(cb)
        }
        observe(): void {}
        disconnect(): void {}
      },
    )
    try {
      mountLive(track(), LOUD)
      maximize()
      await screen.findByTestId('normalize-overview')
      fireEvent.click(await screen.findByTestId('waveform-zoom-in'))
      const scroller = screen.getByTestId('waveform-scroller')
      const size = (width: number): void => {
        Object.defineProperty(scroller, 'scrollWidth', { value: width * 2, configurable: true })
        Object.defineProperty(scroller, 'clientWidth', { value: width, configurable: true })
      }
      size(1000)
      scroller.scrollLeft = 500
      fireEvent.scroll(scroller)
      await waitFor(() =>
        expect(screen.getByTestId('normalize-overview-window')).toHaveStyle({ left: '25%' }),
      )
      size(500)
      act(() => {
        for (const cb of resized) cb()
      })
      await waitFor(() =>
        expect(screen.getByTestId('normalize-overview-window')).toHaveStyle({ left: '50%' }),
      )
    } finally {
      vi.unstubAllGlobals()
    }
  })

  // The strip keeps the source while the wave shows what the option will do, so it has to
  // say so, but with nothing picked both are the same.
  it('names the strip as the source only while the wave is a preview', async () => {
    mountLive(track(), LOUD)
    maximize()
    const overview = await screen.findByTestId('normalize-overview')
    expect(overview).not.toHaveTextContent(i18n.t('editor.waveformBefore'))
    fireEvent.click(screen.getByTestId('normalize-option-club'))
    await waitFor(() => expect(overview).toHaveTextContent(i18n.t('editor.waveformBefore')))
  })

  // The two waves already show the whole song each.
  it('shows the two waves without the strip once converted', async () => {
    mountLive(track({ outputPath: '/out/a.aiff', status: 'done' }), LOUD)
    maximize()
    expect(await screen.findByTestId('waveform-view-overlay')).toBeInTheDocument()
    for (const strip of screen.getAllByTestId('waveform-scroller'))
      expect(strip).toHaveAttribute('data-fill', 'true')
    expect(screen.queryByTestId('normalize-overview')).not.toBeInTheDocument()
  })
})
