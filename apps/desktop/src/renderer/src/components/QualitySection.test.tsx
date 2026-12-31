// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { NormalizeConfig, SpectrumResult } from '../../../shared/types'
import { resetEditorSections, useMaximizedSection } from '../hooks/useEditorSections'
import { spectrogramOptions } from '../hooks/useSpectrogram'
import i18n from '../i18n'
import { ActionLineContext, createActionLineStore } from '../lib/actionLine'
import { analysisKey } from '../lib/analysisQueries'
import { createQueryClient } from '../lib/queryClient'
import type { TrackItem } from '../types'
import { QualitySection } from './QualitySection'

// The report composition is canvas work jsdom can't run; a plain stub (not vi.fn — the
// restoreAllMocks in beforeEach would wipe a vi.fn's implementation) returns a
// recognisable data URL so the tests can assert what reaches the export dialog.
const reportInputs = vi.hoisted(() => [] as Record<string, unknown>[])
vi.mock('../lib/qualityReport', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  renderQualityReport: (input: Record<string, unknown>) => {
    reportInputs.push(input)
    return Promise.resolve('data:image/png;base64,report')
  },
}))

afterEach(cleanup)

// These cases are about the spectrogram, and mount with the loudness table off; with
// normalization off too, nothing here draws a post-conversion estimate.
const OFF: NormalizeConfig = { mode: 'none', targetLufs: -14, truePeakDb: -1, peakDb: -1 }

function track(inputPath = '/music/a.flac'): TrackItem {
  const fileName = inputPath.split('/').pop() ?? inputPath
  return {
    id: 'a',
    inputPath,
    fileName,
    listLabel: fileName,
    query: '',
    status: 'idle',
    meta: {
      title: '',
      artist: '',
      album: '',
      albumArtist: '',
      year: '',
      genre: '',
      grouping: '',
      comment: '',
      trackNumber: '',
      discNumber: '',
      bpm: '',
      key: '',
      publisher: '',
      catalogNumber: '',
      remixArtist: '',
    },
  }
}

function renderSection(
  spectrum: SpectrumResult,
  inputPath?: string,
  showHints = true,
  outputSampleRate: 'source' | '44100' | '48000' | 'corrected' = 'source',
): void {
  ;(window as unknown as { api: unknown }).api = {
    cancelAnalysis: vi.fn(),
    peekAnalysis: async () => null,
    spectrogram: vi.fn().mockResolvedValue(spectrum),
  }
  const client = createQueryClient()
  render(
    <QueryClientProvider client={client}>
      <QualitySection
        item={track(inputPath)}
        showSpectrum
        showLoudness={false}
        normalize={OFF}
        open
        onToggle={vi.fn()}
        onShowLoudnessHelp={vi.fn()}
        showHints={showHints}
        outputSampleRate={outputSampleRate}
      />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.restoreAllMocks()
})

// Folding the section away must stop its (heavy) decode, not just hide the result — the
// whole point of the collapse is "not now". So a closed section never calls ffmpeg.
// The report button is in the header from the start, off until a verdict arrives; waiting
// for it to come on is waiting for the analysis.
async function enabledReport(): Promise<HTMLElement> {
  const button = await screen.findByTestId('quality-save-report')
  await waitFor(() => expect(button).toBeEnabled())
  return button
}

describe('QualitySection skeleton handoff', () => {
  const SPECTRUM = { image: '', cutoffHz: 21000, sampleRateHz: 44100, processed: false }
  const LOUDNESS = {
    integratedLufs: -9.2,
    truePeakDb: -0.4,
    lra: 5,
    channelBalanceDb: null,
    dcOffset: null,
    crestDb: null,
    noiseFloorDb: null,
  }

  function mount(
    api: { spectrogram: () => Promise<unknown>; loudness: () => Promise<unknown> },
    seed?: (client: ReturnType<typeof createQueryClient>) => void,
  ): (open: boolean) => void {
    ;(window as unknown as { api: unknown }).api = {
      ...api,
      cancelAnalysis: vi.fn(),
      peekAnalysis: async () => null,
    }
    const client = createQueryClient()
    seed?.(client)
    const section = (open: boolean) => (
      <QueryClientProvider client={client}>
        <QualitySection
          item={track()}
          showSpectrum
          showLoudness
          normalize={OFF}
          open={open}
          onToggle={vi.fn()}
          onShowLoudnessHelp={vi.fn()}
        />
      </QueryClientProvider>
    )
    const { rerender } = render(section(true))
    return (open) => rerender(section(open))
  }

  it('fades the spectrum, its readings, its notes and the loudness in while the frame stays put, so the analysis arrives without the frame blinking', async () => {
    let analysed: (value: unknown) => void = () => {}
    let measured: (value: unknown) => void = () => {}
    mount({
      spectrogram: () =>
        new Promise((resolve) => {
          analysed = resolve
        }),
      loudness: () =>
        new Promise((resolve) => {
          measured = resolve
        }),
    })
    await screen.findByTestId('spectrum-loading')
    await screen.findByTestId('loudness-skeleton')
    await act(async () => {
      analysed(SPECTRUM)
      measured(LOUDNESS)
    })
    expect(await screen.findByTestId('spectrogram-layers')).toHaveAttribute('data-arriving')
    expect(screen.getByTestId('quality-spectrum-notes')).toHaveAttribute('data-arriving')
    expect(screen.getByTestId('quality-spectrum')).not.toHaveAttribute('data-arriving')
    expect(await screen.findByTestId('loudness-readout')).toHaveAttribute('data-arriving')
  })

  it('opens at once on an analysis that finished while the section was folded, since the placeholder it replaced is long gone', async () => {
    let analysed: (value: unknown) => void = () => {}
    let measured: (value: unknown) => void = () => {}
    const setOpen = mount({
      spectrogram: () =>
        new Promise((resolve) => {
          analysed = resolve
        }),
      loudness: () =>
        new Promise((resolve) => {
          measured = resolve
        }),
    })
    await screen.findByTestId('spectrum-loading')
    setOpen(false)
    await act(async () => {
      analysed(SPECTRUM)
      measured(LOUDNESS)
    })
    setOpen(true)
    expect(await screen.findByTestId('spectrogram-layers')).not.toHaveAttribute('data-arriving')
    expect(await screen.findByTestId('loudness-readout')).not.toHaveAttribute('data-arriving')
  })

  it('shows an analysis already read at once, since no placeholder stood in for it', () => {
    mount(
      { spectrogram: () => new Promise(() => {}), loudness: () => new Promise(() => {}) },
      (client) => {
        client.setQueryData(spectrogramOptions(track().inputPath, 'high').queryKey, SPECTRUM)
        client.setQueryData(analysisKey('loudness', track().inputPath), LOUDNESS)
      },
    )
    expect(screen.getByTestId('spectrogram-layers')).not.toHaveAttribute('data-arriving')
    expect(screen.getByTestId('loudness-readout')).not.toHaveAttribute('data-arriving')
  })
})

// Only peak mode sizes its gain from the loudest sample, and reading it decodes the whole
// file, so a track with any other option must not pay for it.
describe('QualitySection peak estimate', () => {
  function mount(
    mode: NormalizeConfig['mode'],
    over: Partial<TrackItem> = {},
  ): ReturnType<typeof vi.fn> {
    const lane = { peaks: [0.1, 10 ** (-5.3 / 20)], clipped: [false, false] }
    const waveformScan = vi.fn().mockResolvedValue({ clipped: [], channels: [lane, lane] })
    ;(window as unknown as { api: unknown }).api = {
      loudness: vi.fn().mockResolvedValue({
        integratedLufs: -18,
        truePeakDb: -4.5,
        lra: 5,
        channelBalanceDb: null,
        dcOffset: null,
        crestDb: null,
        noiseFloorDb: null,
      }),
      waveformScan,
      cancelAnalysis: vi.fn(),
      peekAnalysis: async () => null,
    }
    render(
      <QueryClientProvider client={createQueryClient()}>
        <QualitySection
          item={{ ...track(), ...over }}
          showSpectrum={false}
          showLoudness
          normalize={{ ...OFF, mode, peakDb: -1 }}
          open
          onToggle={vi.fn()}
          onShowLoudnessHelp={vi.fn()}
        />
      </QueryClientProvider>,
    )
    return waveformScan
  }

  it('announces the gain of the loudest sample, like the volume section', async () => {
    mount('peak')
    expect(await screen.findByTestId('loudness-estimate-lufs')).toHaveTextContent('→ -13.7')
    expect(screen.getByTestId('loudness-estimate-peak')).toHaveTextContent('→ -0.2')
  })

  it('does not read the samples for a loudness target', async () => {
    const waveformScan = mount('loudness')
    expect(await screen.findByTestId('loudness-estimate-lufs')).toBeInTheDocument()
    expect(waveformScan).not.toHaveBeenCalled()
  })

  // Whether the limiter engages then depends on the peak of the part kept.
  it('reads them for a loudness target once a trim narrows the file', async () => {
    const waveformScan = mount('loudness', { trim: { startSec: 1 }, duration: 10 })
    expect(await screen.findByTestId('loudness-estimate-lufs')).toBeInTheDocument()
    expect(waveformScan).toHaveBeenCalled()
  })
})

describe('QualitySection analysis gating', () => {
  it('does not analyze while the section is collapsed', async () => {
    const spectrogram = vi
      .fn()
      .mockResolvedValue({ image: '', cutoffHz: 21000, sampleRateHz: 44100, processed: false })
    ;(window as unknown as { api: unknown }).api = {
      spectrogram,
      cancelAnalysis: vi.fn(),
      peekAnalysis: async () => null,
    }
    const client = createQueryClient()
    render(
      <QueryClientProvider client={client}>
        <QualitySection
          item={track()}
          showSpectrum
          showLoudness={false}
          normalize={OFF}
          open={false}
          onToggle={vi.fn()}
          onShowLoudnessHelp={vi.fn()}
        />
      </QueryClientProvider>,
    )
    await new Promise((r) => setTimeout(r, 0))
    expect(spectrogram).not.toHaveBeenCalled()
  })

  it('shows a spectrum already analysed on disk before its live probe answers', async () => {
    const onDisk = {
      image: 'data:image/png;base64,AAAA',
      cutoffHz: 21000,
      sampleRateHz: 44100,
      processed: false,
    }
    ;(window as unknown as { api: unknown }).api = {
      spectrogram: vi.fn(() => new Promise(() => {})),
      cancelAnalysis: vi.fn(),
      peekAnalysis: vi.fn(async (family: string) => (family === 'spectrogram' ? onDisk : null)),
    }
    const client = createQueryClient()
    render(
      <QueryClientProvider client={client}>
        <QualitySection
          item={track()}
          showSpectrum
          showLoudness={false}
          normalize={OFF}
          open
          onToggle={vi.fn()}
          onShowLoudnessHelp={vi.fn()}
        />
      </QueryClientProvider>,
    )

    expect(await screen.findByTestId('spectrogram')).toBeInTheDocument()
  })

  it('shows a loudness already measured on disk before its live probe answers', async () => {
    const onDisk = {
      integratedLufs: -9.2,
      truePeakDb: -0.4,
      lra: 5,
      channelBalanceDb: null,
      dcOffset: null,
      crestDb: null,
      noiseFloorDb: null,
    }
    ;(window as unknown as { api: unknown }).api = {
      spectrogram: vi.fn(() => new Promise(() => {})),
      loudness: vi.fn(() => new Promise(() => {})),
      cancelAnalysis: vi.fn(),
      peekAnalysis: vi.fn(async (family: string) => (family === 'loudness' ? onDisk : null)),
    }
    const client = createQueryClient()
    render(
      <QueryClientProvider client={client}>
        <QualitySection
          item={track()}
          showSpectrum={false}
          showLoudness
          normalize={OFF}
          open
          onToggle={vi.fn()}
          onShowLoudnessHelp={vi.fn()}
        />
      </QueryClientProvider>,
    )

    expect(await screen.findByTestId('loudness-readout')).toBeInTheDocument()
  })

  // A measurement that fails resolved to nothing, and the readout simply vanished: with
  // no figures and no word, the section looked like it had forgotten the track.
  it('says the volume could not be measured when the measurement fails', async () => {
    ;(window as unknown as { api: unknown }).api = {
      spectrogram: vi.fn(() => new Promise(() => {})),
      loudness: vi.fn().mockResolvedValue(null),
      cancelAnalysis: vi.fn(),
      peekAnalysis: vi.fn(async () => null),
    }
    render(
      <QueryClientProvider client={createQueryClient()}>
        <QualitySection
          item={track()}
          showSpectrum={false}
          showLoudness
          normalize={OFF}
          open
          onToggle={vi.fn()}
          onShowLoudnessHelp={vi.fn()}
        />
      </QueryClientProvider>,
    )
    expect(await screen.findByTestId('loudness-failed')).toHaveTextContent(
      'The volume of this track could not be measured.',
    )
    // Volume and peak hold their place, empty, so the section reads the same.
    const main = screen.getByTestId('loudness-figures')
    expect(within(main).getByTestId('loudness-pill-lufs')).toHaveTextContent('–')
    expect(within(main).getByTestId('loudness-pill-peak')).toHaveTextContent('–')
  })

  // The image drew but no cutoff could be read (a silent or ungradeable file): no badge,
  // no caption, nothing to say why the verdict is missing.
  it('says the cutoff could not be read when the spectrum has none', async () => {
    ;(window as unknown as { api: unknown }).api = {
      spectrogram: vi
        .fn()
        .mockResolvedValue({ image: '', cutoffHz: null, sampleRateHz: 44100, processed: false }),
      cancelAnalysis: vi.fn(),
      peekAnalysis: vi.fn(async () => null),
    }
    render(
      <QueryClientProvider client={createQueryClient()}>
        <QualitySection
          item={track()}
          showSpectrum
          showLoudness={false}
          normalize={OFF}
          open
          onToggle={vi.fn()}
          onShowLoudnessHelp={vi.fn()}
        />
      </QueryClientProvider>,
    )
    expect(await screen.findByTestId('quality-no-cutoff')).toHaveTextContent(
      'The frequency cutoff of this track could not be read, so there is no quality verdict.',
    )
  })

  // The report button used to pop into the header when the analysis landed, shifting the
  // header under the pointer. It is there from the start, off until there is a verdict.
  it('keeps the report button in the header while the analysis runs, disabled', () => {
    ;(window as unknown as { api: unknown }).api = {
      spectrogram: vi.fn(() => new Promise(() => {})),
      cancelAnalysis: vi.fn(),
      peekAnalysis: vi.fn(async () => null),
    }
    render(
      <QueryClientProvider client={createQueryClient()}>
        <QualitySection
          item={track()}
          showSpectrum
          showLoudness={false}
          normalize={OFF}
          open
          onToggle={vi.fn()}
          onShowLoudnessHelp={vi.fn()}
        />
      </QueryClientProvider>,
    )
    expect(screen.getByTestId('quality-save-report')).toBeDisabled()
  })

  // The editor only mounts this for the selected track — the one the user is waiting on.
  // During an auto-match sweep the background floods the analysis limiter with 'low'
  // decodes, so the selected track's spectrum must ask for 'high' to jump the queue,
  // otherwise it stalls on "Analyzing spectrum…" behind the whole crate.
  it('requests the selected track spectrum at high priority', async () => {
    const spectrogram = vi
      .fn()
      .mockResolvedValue({ image: '', cutoffHz: 21000, sampleRateHz: 44100, processed: false })
    ;(window as unknown as { api: unknown }).api = {
      spectrogram,
      cancelAnalysis: vi.fn(),
      peekAnalysis: async () => null,
    }
    const client = createQueryClient()
    render(
      <QueryClientProvider client={client}>
        <QualitySection
          item={track()}
          showSpectrum
          showLoudness={false}
          normalize={OFF}
          open
          onToggle={vi.fn()}
          onShowLoudnessHelp={vi.fn()}
        />
      </QueryClientProvider>,
    )
    await vi.waitFor(() => expect(spectrogram).toHaveBeenCalled())
    expect(spectrogram).toHaveBeenCalledWith('/music/a.flac', 'high')
  })

  it('decodes the selected track at once and cancels it when the selection moves past', async () => {
    const spectrogram = vi.fn(() => new Promise(() => {}))
    const cancelAnalysis = vi.fn()
    ;(window as unknown as { api: unknown }).api = {
      spectrogram,
      cancelAnalysis,
      peekAnalysis: async () => null,
    }
    const client = createQueryClient()
    const { unmount } = render(
      <QueryClientProvider client={client}>
        <QualitySection
          item={track()}
          showSpectrum
          showLoudness={false}
          normalize={OFF}
          open
          onToggle={vi.fn()}
          onShowLoudnessHelp={vi.fn()}
        />
      </QueryClientProvider>,
    )
    await new Promise((r) => setTimeout(r, 50))
    unmount()
    await vi.waitFor(() => expect(cancelAnalysis).toHaveBeenCalledWith('/music/a.flac'))
  })
})

// The caption under the spectrogram is the only place that explains the verdict, so
// it must say WHY this file earned its colour — a generic one-liner reads the same
// under a green badge and a red one, leaving "Bad quality" unjustified.
describe('QualitySection verdict caption', () => {
  it('explains a bad verdict as a lossy signature for an ambiguous container', async () => {
    // .m4a can hold AAC or ALAC, so the extension promises nothing: it is graded on the
    // strict scale and gets the plain bad caption rather than the transcode one, which is
    // reserved for containers that are lossless by definition.
    renderSection({ image: '', cutoffHz: 16000, sampleRateHz: 44100, processed: false }, '/m/a.m4a')
    expect(
      await screen.findByText(i18n.t('editor.qualityCaptionBad', { cutoff: '16.0 kHz' })),
    ).toBeInTheDocument()
  })

  // The editor reads the same codec the row does: an AAC's lowpass is the format, reported
  // in the caption without calling the file bad.
  it('reports an AAC .m4a cut as its encoder, not as bad quality', async () => {
    renderSection(
      {
        image: '',
        cutoffHz: 16000,
        sampleRateHz: 44100,
        processed: false,
        hasKnee: true,
        codec: 'aac',
      },
      '/m/a.m4a',
    )
    expect(
      await screen.findByText(i18n.t('editor.qualityCaptionLossy', { cutoff: '16.0 kHz' })),
    ).toBeInTheDocument()
  })

  it('explains a warn verdict as the high-bitrate-lossy ambiguity zone', async () => {
    renderSection({ image: '', cutoffHz: 18000, sampleRateHz: 44100, processed: false }, '/m/a.m4a')
    expect(
      await screen.findByText(i18n.t('editor.qualityCaptionWarn', { cutoff: '18.0 kHz' })),
    ).toBeInTheDocument()
  })

  // Surco measures where the spectrum stops, not the source bitrate — the two only
  // correlate. A YouTube 128 upscaled to 320 leaves sparse highs that push the measured
  // line up, so a confident "~192 kbps" guess reads as wrong to anyone who knows the file.
  // The captions for the inconclusive verdicts (good = reaches the line, warn = short of it)
  // must describe the observation, never name a bitrate — a guess an expert spots instantly.
  // The bad/transcode captions are exempt: a detected knee IS a lossy signature, so naming
  // it is a measurement, not a guess.
  it.each(['editor.qualityCaptionGood', 'editor.qualityCaptionWarn'])(
    'does not pin a specific source bitrate in %s',
    (key) => {
      expect(i18n.t(key, { cutoff: '19.0 kHz' })).not.toMatch(/kbps/)
    },
  )

  // For sound engineers the caption is a data readout, not coaching: it states what was
  // measured and stops. The spectrogram above it already invites a listen, so an advice
  // clause ("give it a listen before you play it") is noise that pads the line. Guard both
  // locales so a future reword can't quietly bring the coaching back.
  const CAPTION_KEYS = [
    'editor.qualityCaptionGood',
    'editor.qualityCaptionWarn',
    'editor.qualityCaptionBad',
    'editor.qualityCaptionProcessed',
    'editor.qualityCaptionGenuine',
    'editor.qualityCaptionTranscode',
  ]
  it.each(CAPTION_KEYS)('keeps %s a fact, with no listen-before-you-play advice', (key) => {
    for (const lng of ['en', 'es']) {
      const text = i18n.getFixedT(lng)(key, { cutoff: '19.0 kHz' })
      expect(text).not.toMatch(/listen|escúcha|antes de pinchar|before you play/i)
    }
  })

  // A full-band good verdict is already said twice on screen — the green badge and
  // the cutoff chip on the spectrogram — so the caption would be the third telling.
  // It stays reserved for verdicts that need justifying (warn/bad/processed/genuine).
  it('shows no caption for a plain full-band good verdict', async () => {
    renderSection({ image: '', cutoffHz: 21000, sampleRateHz: 44100, processed: false })
    await screen.findByTestId('quality-badge')
    expect(
      screen.queryByText(i18n.t('editor.qualityCaptionGood', { cutoff: '21.0 kHz' })),
    ).not.toBeInTheDocument()
  })

  // The report action lives in the section header as a quiet icon — a rare action on
  // its own bordered row cost a full row of height under an already-tall spectrogram.
  it('offers the report from the header, above the spectrogram', async () => {
    renderSection(
      { image: 'data:image/png;base64,x', cutoffHz: 21000, sampleRateHz: 44100, processed: false },
      '/m/a.flac',
    )
    const button = await enabledReport()
    const spectrogram = screen.getByTestId('spectrogram')
    expect(
      button.compareDocumentPosition(spectrogram) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  // The save crosses IPC to write a file, so it fails for ordinary reasons — no permission,
  // a full disk. It used to console.error and stop: the spinner finished, no file appeared,
  // and nothing was said, which reads exactly like success. Whatever else happens, the user
  // who pressed the button has to be told it didn't work.
  describe('a report that cannot be saved', () => {
    const line = createActionLineStore()
    const announced = () => line.getState().announcements.at(-1)?.text
    const mount = (exportQualityReport: () => Promise<string | null>) => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      ;(window as unknown as { api: unknown }).api = {
        cancelAnalysis: vi.fn(),
        peekAnalysis: async () => null,
        spectrogram: vi.fn().mockResolvedValue({
          image: 'x',
          cutoffHz: 21000,
          sampleRateHz: 44100,
          processed: false,
        }),
        exportQualityReport,
      }
      return render(
        <QueryClientProvider client={createQueryClient()}>
          <ActionLineContext.Provider value={line}>
            <QualitySection
              item={track('/m/a.flac')}
              showSpectrum
              showLoudness={false}
              normalize={OFF}
              open
              onToggle={vi.fn()}
              onShowLoudnessHelp={vi.fn()}
              showHints
            />
          </ActionLineContext.Provider>
        </QueryClientProvider>,
      )
    }

    // Its button is the only thing here about the report, in a header with no room to spare: it
    // turns into the mark in its own box, so nothing of the header moves, and says it at once.
    it('is said on its own button, until the next try', async () => {
      let answer: { save: (path: string) => void } | undefined
      const save = vi
        .fn<() => Promise<string | null>>()
        .mockRejectedValueOnce(new Error('EACCES'))
        .mockImplementationOnce(() => new Promise((res) => (answer = { save: res })))
      mount(save)
      const message = i18n.t('errors.qualityReport')
      fireEvent.click(await enabledReport())

      const button = await screen.findByTestId('quality-save-report')
      await waitFor(() => expect(button).toHaveAttribute('data-failed', 'true'))
      expect(button).toHaveAccessibleName(`${message} ${i18n.t('editor.saveQualityReport')}`)
      expect(await screen.findByRole('tooltip')).toHaveTextContent(message)
      expect(announced()).toBe(message)

      fireEvent.click(await enabledReport())
      expect(button).not.toHaveAttribute('data-failed')
      expect(screen.queryByRole('tooltip')).toBeNull()
      await act(async () => answer?.save('/m/report.png'))
      expect(button).not.toHaveAttribute('data-failed')
    })

    // The words are there to be read once; the mark is what stays.
    it('takes its words down after a while and keeps the mark', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      onTestFinished(() => {
        vi.useRealTimers()
      })
      mount(vi.fn().mockRejectedValue(new Error('EACCES')))
      fireEvent.click(await enabledReport())
      expect(await screen.findByRole('tooltip')).toBeInTheDocument()
      await act(async () => vi.advanceTimersByTime(10_000))
      expect(screen.queryByRole('tooltip')).toBeNull()
      expect(screen.getByTestId('quality-save-report')).toHaveAttribute('data-failed', 'true')
    })

    // The DJ went on to another track while it was being written: its button is gone, and the
    // failure has to be told somewhere.
    it('is said on the line when its section has gone', async () => {
      let answer: { fail: (e: Error) => void } | undefined
      const { unmount } = mount(() => new Promise((_res, rej) => (answer = { fail: rej })))
      fireEvent.click(await enabledReport())
      await waitFor(() => expect(answer).toBeDefined())
      unmount()
      await act(async () => answer?.fail(new Error('EACCES')))
      expect(line.getState().message).toMatchObject({
        text: i18n.t('errors.qualityReport'),
        tone: 'warn',
      })
    })
  })

  // The Damaged pill names the verdict and the convert footer explains it where the
  // decision is made; a red caption under the spectrum said it a third time.
  it('names a file that stops decoding before its stated length Damaged instead of grading its highs', async () => {
    renderSection({
      image: '',
      cutoffHz: 22000,
      sampleRateHz: 44100,
      processed: false,
      hasKnee: false,
      damaged: true,
    })
    expect(await screen.findByTestId('quality-damaged')).toHaveTextContent(
      i18n.t('editor.qualityDamaged'),
    )
    expect(screen.queryByTestId('quality-damaged-note')).toBeNull()
    expect(document.body).not.toHaveTextContent('stops decoding')
    expect(screen.queryByTestId('quality-badge')).toBeNull()
  })

  // At the narrowest editor the badge is only a dot, and a dot says nothing to a screen reader.
  it('describes the section with its verdict and its padding', async () => {
    renderSection({
      image: '',
      cutoffHz: 22000,
      sampleRateHz: 44100,
      processed: false,
      hasKnee: false,
      bitsUsage: 'padded16',
    })
    await screen.findByTestId('quality-bits-pill')
    expect(
      screen.getByRole('button', { name: i18n.t('editor.qualityTitle') }),
    ).toHaveAccessibleDescription(
      `${i18n.t('editor.qualityGood')} ${i18n.t('editor.qualityBitsPill')}`,
    )
  })

  // The verdict lands late: after the button in the row, it pushed it along under the pointer.
  // Where they are drawn is measured in a browser; this holds the order in the page.
  it('puts the verdict before the save image button in the page', async () => {
    renderSection({ image: '', cutoffHz: 22000, sampleRateHz: 44100, processed: false })
    const badge = await screen.findByTestId('quality-badge')
    expect(
      badge.compareDocumentPosition(screen.getByTestId('quality-save-report')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('flags regenerated highs with a Reprocessed badge, not Bad quality over cutoff boilerplate', async () => {
    // The enhancer hump reaches past the good line, so a "full spectrum" view under
    // a "Bad quality" badge reads as a contradiction. The processed case gets its
    // own badge naming the manipulation, paired with its enhancer caption.
    renderSection({ image: '', cutoffHz: 16000, sampleRateHz: 44100, processed: true })
    expect(
      await screen.findByText(i18n.t('editor.qualityCaptionProcessed', { cutoff: '16.0 kHz' })),
    ).toBeInTheDocument()
    expect(screen.getByTestId('quality-badge')).toHaveTextContent(i18n.t('editor.qualityProcessed'))
  })

  it('passes a knee-free dark master as good, with the genuine-master caption not the warn one', async () => {
    // A real false positive: a genuine master tapers smoothly to ~18 kHz with no
    // codec knee. It must read as Good quality, and the caption must explain it is a
    // gently rolled-off but genuine master — not the "~192 kbps source" warn text.
    renderSection({
      image: '',
      cutoffHz: 18000,
      sampleRateHz: 44100,
      processed: false,
      hasKnee: false,
    })
    expect(
      await screen.findByText(i18n.t('editor.qualityCaptionGenuine', { cutoff: '18.0 kHz' })),
    ).toBeInTheDocument()
    expect(screen.getByTestId('quality-badge')).toHaveTextContent(i18n.t('editor.qualityGood'))
  })

  it('shows the upsample note when a high-rate file walls off at 22.05 kHz', async () => {
    // Orthogonal to the codec verdict: a 48 kHz file whose real bandwidth ends at
    // 22.05 kHz is upsampled from 44.1 kHz. The note must appear so a green badge
    // does not read as a clean bill of hi-res.
    renderSection({
      image: '',
      cutoffHz: 20000,
      sampleRateHz: 48000,
      processed: false,
      hasKnee: false,
      upsampled: true,
    })
    expect(await screen.findByTestId('quality-upsampled')).toHaveTextContent(
      i18n.t('editor.qualityUpsampled'),
    )
  })

  // The headline case for a DJ: a .flac that is really a re-encoded lossy file. A codec
  // knee can't occur in genuine lossless, so the badge names the fraud ("Fake lossless")
  // rather than the generic "Bad quality", and the caption says the container is lying.
  it('flags a lossless file with a codec knee as a fake-lossless transcode', async () => {
    renderSection(
      { image: '', cutoffHz: 16000, sampleRateHz: 44100, processed: false, hasKnee: true },
      '/music/a.flac',
    )
    expect(await screen.findByTestId('quality-badge')).toHaveTextContent(
      i18n.t('editor.qualityTranscode'),
    )
    expect(
      screen.getByText(i18n.t('editor.qualityCaptionTranscode', { cutoff: '16.0 kHz' })),
    ).toBeInTheDocument()
  })

  // The same knee in a lossy container is the format working as designed, not a fraud and
  // not a defect: the badge stays green, and the caption is where the low bitrate is
  // reported. Grading it red taught users to distrust files that were exactly what they
  // claimed to be — the reported complaint this gating exists to prevent.
  it('keeps a lossy container green and reports its cut in the caption', async () => {
    renderSection(
      { image: '', cutoffHz: 16000, sampleRateHz: 44100, processed: false, hasKnee: true },
      '/music/a.mp3',
    )
    expect(await screen.findByTestId('quality-badge')).toHaveTextContent(
      i18n.t('editor.qualityGood'),
    )
    expect(
      screen.getByText(i18n.t('editor.qualityCaptionLossy', { cutoff: '16.0 kHz' })),
    ).toBeInTheDocument()
  })

  it('shows no upsample note for a genuine high-rate file', async () => {
    renderSection({
      image: '',
      cutoffHz: 20000,
      sampleRateHz: 48000,
      processed: false,
      hasKnee: false,
      upsampled: false,
    })
    await screen.findByTestId('quality-badge')
    expect(screen.queryByTestId('quality-upsampled')).not.toBeInTheDocument()
  })

  // The reported gap: a real 192 kHz file said nothing at all about its rate, so "checked and
  // the content is genuinely there" looked identical to "never analysed". A confirmed hi-res
  // file now says so, and must not be mistaken for the upsample accusation.
  it('confirms a verified hi-res file instead of staying silent about its rate', async () => {
    renderSection({
      image: '',
      cutoffHz: 22050,
      sampleRateHz: 192000,
      processed: false,
      hasKnee: false,
      upsampled: false,
      resolution: 'hires',
    })
    expect(await screen.findByTestId('quality-hires')).toBeInTheDocument()
    expect(screen.queryByTestId('quality-upsampled')).not.toBeInTheDocument()
  })

  // artexjay 24/09: "it does not come from 44.1 kHz" only denied, and a denial read like a
  // defect to someone who is not an audio engineer. The line has to confirm what the file is.
  it('names the verified rate so the hi-res line reads as a confirmation', async () => {
    renderSection({
      image: '',
      cutoffHz: 22050,
      sampleRateHz: 96000,
      processed: false,
      hasKnee: false,
      upsampled: false,
      resolution: 'hires',
    })
    expect(await screen.findByTestId('quality-hires')).toHaveTextContent('96 kHz')
  })

  // The honest third state: an unreadable probe proves nothing either way, and dressing that
  // up as a pass would be inventing a verdict nobody measured.
  it('says the rate could not be verified rather than implying it passed', async () => {
    renderSection({
      image: '',
      cutoffHz: 22050,
      sampleRateHz: 192000,
      processed: false,
      hasKnee: false,
      upsampled: false,
      resolution: 'unknown',
    })
    expect(await screen.findByTestId('quality-resolution-unknown')).toBeInTheDocument()
    expect(screen.queryByTestId('quality-hires')).not.toBeInTheDocument()
  })

  // A plain 44.1 kHz file makes no hi-res claim, so it must not gain a line telling the user
  // something they did not ask about and that carries no signal.
  it('stays silent about the rate on a native 44.1 kHz file', async () => {
    renderSection({
      image: '',
      cutoffHz: 20000,
      sampleRateHz: 44100,
      processed: false,
      hasKnee: false,
      upsampled: false,
      resolution: 'native',
    })
    await screen.findByTestId('quality-badge')
    expect(screen.queryByTestId('quality-hires')).not.toBeInTheDocument()
    expect(screen.queryByTestId('quality-resolution-unknown')).not.toBeInTheDocument()
  })
})

// Red is alarming, so it is kept for the two verdicts that are measured and serious: a
// lossy source inside a lossless container, and a bad-quality cut. Everything the
// detectors only suspect is amber, and the padded-depth fact is neutral.
describe('verdict colours', () => {
  it.each([
    [{ cutoffHz: 16000, hasKnee: true }, '/m/a.flac', 'danger'],
    [{ cutoffHz: 16000, hasKnee: true }, '/m/a.m4a', 'danger'],
    [{ cutoffHz: 18500, hasKnee: true }, '/m/a.m4a', 'warn'],
    [{ cutoffHz: 16000, processed: true }, '/m/a.flac', 'warn'],
  ])('paints %o in %s as %s', async (fields, path, tone) => {
    renderSection({ image: '', sampleRateHz: 44100, processed: false, ...fields }, path)
    expect(await screen.findByTestId('quality-badge')).toHaveAttribute('data-tone', tone)
  })

  it('names a regenerated-highs verdict as a possibility, not a fact', () => {
    expect(i18n.t('editor.qualityProcessed')).toBe('Possibly reprocessed')
  })

  it('argues regenerated highs in amber, matching the pill', async () => {
    renderSection(
      { image: '', cutoffHz: 16000, sampleRateHz: 44100, processed: true, humpPeakHz: 19000 },
      '/m/a.flac',
    )
    expect(await screen.findByTestId('quality-evidence')).toHaveAttribute('data-tone', 'warn')
  })

  it('states padded depth as a neutral fact, pill and block alike', async () => {
    renderSection(
      {
        image: '',
        cutoffHz: 21000,
        sampleRateHz: 44100,
        processed: false,
        hasKnee: false,
        bitsUsage: 'padded16',
        bitsLowPct: 0,
      },
      '/m/a.flac',
    )
    expect(await screen.findByTestId('quality-bits-pill')).toHaveAttribute('data-tone', 'neutral')
    expect(screen.getByTestId('quality-bits-padded')).toHaveAttribute('data-tone', 'neutral')
  })
})

describe('QualitySection analysis failure', () => {
  afterEach(cleanup)

  it('shows a compact error state, not the raw ffmpeg command, when the analysis fails', async () => {
    // ffmpeg dumps its full command and temp paths on failure — useless to a user
    // and already logged in main. The section must show a friendly icon + message,
    // never that wall of text.
    const raw = 'Command failed: /Applications/Surco.app/.../ffmpeg ... Cannot determine format'
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      peekAnalysis: async () => null,
      spectrogram: vi.fn().mockRejectedValue(new Error(raw)),
    }
    const client = createQueryClient()
    render(
      <QueryClientProvider client={client}>
        <QualitySection
          item={track()}
          showSpectrum
          showLoudness={false}
          normalize={OFF}
          open
          onToggle={vi.fn()}
          onShowLoudnessHelp={vi.fn()}
        />
      </QueryClientProvider>,
    )
    const error = await screen.findByTestId('quality-error')
    expect(error).toHaveTextContent(i18n.t('editor.analyzeError'))
    expect(screen.queryByText(raw)).not.toBeInTheDocument()
  })

  // A track moved or renamed in Finder is the everyday case, and "could not analyse the
  // audio" sends the DJ looking for a damaged file instead of a stale path. The main
  // process stamps that failure with a key, which must survive Electron's IPC wrapper.
  it('names a file that is no longer there instead of blaming the audio', async () => {
    const raw =
      "Error invoking remote method 'audio:spectrogram': Error: SURCO_ERR:fileMissing: /Users/dj/Track.flac: No such file or directory"
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      peekAnalysis: async () => null,
      spectrogram: vi.fn().mockRejectedValue(new Error(raw)),
    }
    const client = createQueryClient()
    render(
      <QueryClientProvider client={client}>
        <QualitySection
          item={track()}
          showSpectrum
          showLoudness={false}
          normalize={OFF}
          open
          onToggle={vi.fn()}
          onShowLoudnessHelp={vi.fn()}
        />
      </QueryClientProvider>,
    )

    const error = await screen.findByTestId('quality-error')
    expect(error).toHaveTextContent(i18n.t('errors.fileMissing'))
    expect(error).not.toHaveTextContent(i18n.t('editor.analyzeError'))
  })
})

// The report button is the shareable proof: "is this FLAC fake?" threads live on
// screenshots, so the verdict must leave the app as a single PNG. The composition is
// canvas work (mocked here); what the section owns is showing the action only when
// there is a verdict to share and handing the composed image to the save dialog.
describe('QualitySection shareable report', () => {
  it('saves the composed report through the export dialog', async () => {
    const exportQualityReport = vi.fn().mockResolvedValue('/tmp/report.png')
    renderSection(
      { image: 'data:image/png;base64,x', cutoffHz: 16000, sampleRateHz: 44100, processed: false },
      '/m/a.flac',
    )
    ;(window as unknown as { api: { exportQualityReport: unknown } }).api.exportQualityReport =
      exportQualityReport
    fireEvent.click(await enabledReport())
    await waitFor(() => expect(exportQualityReport).toHaveBeenCalled())
    expect(exportQualityReport.mock.calls[0][0]).toBe('data:image/png;base64,report')
    expect(exportQualityReport.mock.calls[0][1]).toContain('a.flac')
  })

  // The shared PNG is the proof users post in "is this fake?" threads, so it must say
  // exactly what the section says, not an older wording the UI no longer stands behind.
  async function saveAndRead(
    spectrum: SpectrumResult,
    path: string,
    showHints = true,
  ): Promise<Record<string, unknown>> {
    reportInputs.length = 0
    renderSection(spectrum, path, showHints)
    ;(window as unknown as { api: { exportQualityReport: unknown } }).api.exportQualityReport = vi
      .fn()
      .mockResolvedValue('/tmp/r.png')
    fireEvent.click(await enabledReport())
    await waitFor(() => expect(reportInputs).toHaveLength(1))
    return reportInputs[0]
  }

  it('writes the same evidence line the section shows', async () => {
    const input = await saveAndRead(
      { image: 'x', cutoffHz: 16000, sampleRateHz: 44100, processed: true, humpPeakHz: 19000 },
      '/m/a.flac',
    )
    expect(input.caption).toBe(
      i18n.t('editor.qualityEvidenceHump', { cutoff: '16.0 kHz', peak: '19.0 kHz' }),
    )
  })

  it('writes the full-band chip and the no-cut line for a good file, whatever the hints', async () => {
    const input = await saveAndRead(
      {
        image: 'x',
        cutoffHz: 22050,
        sampleRateHz: 44100,
        processed: false,
        hasKnee: false,
        fineStepDb: 6,
      },
      '/m/a.flac',
      false,
    )
    expect(input.cutoffLabel).toBe('highs ≥ 22 kHz')
    expect(input.caption).toBe(i18n.t('editor.qualityEvidenceGood', { drop: 6 }))
  })

  it('writes the rate and padded-depth findings the section shows', async () => {
    const input = await saveAndRead(
      {
        image: 'x',
        cutoffHz: 21000,
        sampleRateHz: 96000,
        processed: false,
        hasKnee: false,
        resolution: 'hires',
        bitsUsage: 'padded16',
      },
      '/m/a.flac',
    )
    expect(input.notes).toEqual([
      i18n.t('editor.qualityHiRes', { rate: '96 kHz' }),
      i18n.t('editor.qualityBitsPadded'),
    ])
  })

  it('offers no report while there is no verdict to share', async () => {
    renderSection(
      { image: 'data:image/png;base64,x', cutoffHz: null, sampleRateHz: 44100, processed: false },
      '/m/a.flac',
    )
    expect(await screen.findByTestId('spectrogram')).toBeInTheDocument()
    expect(screen.getByTestId('quality-save-report')).toBeDisabled()
  })
})

// The verdict argues itself with the numbers it was decided on — the same
// pedagogy the normalize plan card brought: a "my FLAC is not lossy" dispute
// should arrive with the measured evidence already on screen.
describe('verdict evidence', () => {
  it('argues a transcode with the measured cut, in one short line', async () => {
    renderSection(
      {
        image: '',
        cutoffHz: 16000,
        sampleRateHz: 44100,
        processed: false,
        hasKnee: true,
        fineStepDb: 43.2,
      },
      '/m/a.flac',
    )
    const evidence = await screen.findByTestId('quality-evidence')
    expect(evidence).toHaveTextContent(
      i18n.t('editor.qualityEvidenceTranscode', { cutoff: '16.0 kHz' }),
    )
    expect(
      screen.getAllByText(i18n.t('editor.qualityEvidenceTranscode', { cutoff: '16.0 kHz' })),
    ).toHaveLength(1)
  })

  it('reports a lossy-container cut as normal for the format', async () => {
    renderSection(
      {
        image: '',
        cutoffHz: 16000,
        sampleRateHz: 44100,
        processed: false,
        hasKnee: true,
        fineStepDb: 30.6,
      },
      '/m/a.mp3',
    )
    const evidence = await screen.findByTestId('quality-evidence')
    expect(evidence).toHaveTextContent(
      i18n.t('editor.qualityEvidenceLossy', { cutoff: '16.0 kHz' }),
    )
  })

  // The pill says the file is fine, and the line under it says why: the cut is what the
  // format does. An amber edge beside a green pill read as a warning the DJ had to act on.
  it('frames a lossy-container cut as a neutral fact beside the green pill', async () => {
    renderSection(
      {
        image: '',
        cutoffHz: 16000,
        sampleRateHz: 44100,
        processed: false,
        hasKnee: true,
        fineStepDb: 30.6,
      },
      '/m/a.mp3',
    )
    expect(await screen.findByTestId('quality-evidence')).toHaveAttribute('data-tone', 'neutral')
    expect(screen.getByTestId('quality-badge')).toHaveAttribute('data-tone', 'good')
  })

  it('keeps the measured claim when hints are off', async () => {
    renderSection(
      {
        image: '',
        cutoffHz: 16000,
        sampleRateHz: 44100,
        processed: false,
        hasKnee: true,
        fineStepDb: 43.2,
      },
      '/m/a.flac',
      false,
    )
    const evidence = await screen.findByTestId('quality-evidence')
    expect(evidence).toHaveTextContent(
      i18n.t('editor.qualityEvidenceTranscode', { cutoff: '16.0 kHz' }),
    )
  })

  it('counts the saw-tooth for a Reprocessed verdict: how many rises and where', async () => {
    renderSection(
      {
        image: '',
        cutoffHz: 16500,
        sampleRateHz: 44100,
        processed: true,
        teethCount: 3,
        teethFromHz: 17500,
        teethToHz: 20000,
      },
      '/m/a.flac',
    )
    const evidence = await screen.findByTestId('quality-evidence')
    expect(evidence).toHaveTextContent(
      i18n.t('editor.qualityEvidenceTeeth', { teeth: 3, from: '17.5 kHz', to: '20.0 kHz' }),
    )
  })

  it('names the hump peak over the valley for an enhancer verdict', async () => {
    renderSection(
      {
        image: '',
        cutoffHz: 16000,
        sampleRateHz: 44100,
        processed: true,
        humpPeakHz: 19000,
      },
      '/m/a.flac',
    )
    const evidence = await screen.findByTestId('quality-evidence')
    expect(evidence).toHaveTextContent(
      i18n.t('editor.qualityEvidenceHump', { cutoff: '16.0 kHz', peak: '19.0 kHz' }),
    )
  })

  // The shelf fired on limited club masters and confirmed no reprocessed file, so it is
  // stated as what was seen, in a neutral tone, under a verdict it no longer decides.
  it('states a flat shelf as a neutral, inconclusive observation', async () => {
    renderSection(
      {
        image: '',
        cutoffHz: 22050,
        sampleRateHz: 44100,
        processed: false,
        hasKnee: false,
        flatShelf: true,
      },
      '/m/a.flac',
      false,
    )
    const evidence = await screen.findByTestId('quality-evidence')
    expect(evidence).toHaveTextContent(i18n.t('editor.qualityEvidenceShelf'))
    expect(evidence).toHaveAttribute('data-tone', 'neutral')
    expect(screen.getByTestId('quality-badge')).toHaveTextContent(i18n.t('editor.qualityGood'))
    for (const lng of ['en', 'es']) {
      expect(i18n.getFixedT(lng)('editor.qualityEvidenceShelf')).not.toMatch(/synthetic|sintétic/i)
    }
  })

  it('lets a full-band good verdict earn its badge while hints are on', async () => {
    // The plain good verdict stays caption-free (badge + chip already tell it
    // twice); with hints on and a measured step available, the reassurance line
    // says WHY it is good — the shape, not just the reach.
    renderSection({
      image: '',
      cutoffHz: 21000,
      sampleRateHz: 44100,
      processed: false,
      hasKnee: false,
      fineStepDb: 4.5,
    })
    const evidence = await screen.findByTestId('quality-evidence')
    expect(evidence).toHaveTextContent(i18n.t('editor.qualityEvidenceGood', { drop: 5 }))
  })

  // A knee-free spectrum can still carry a step as steep as a codec wall; saying "no codec
  // cut" beside a codec-sized drop would contradict the number it cites.
  it('drops the no-codec-cut line when the measured step reaches the codec-wall size', async () => {
    renderSection({
      image: '',
      cutoffHz: 21000,
      sampleRateHz: 44100,
      processed: false,
      hasKnee: false,
      fineStepDb: 28,
    })
    await screen.findByTestId('quality-badge')
    expect(screen.queryByTestId('quality-evidence')).not.toBeInTheDocument()
  })

  it('keeps the plain good verdict silent when hints are off', async () => {
    renderSection(
      {
        image: '',
        cutoffHz: 21000,
        sampleRateHz: 44100,
        processed: false,
        hasKnee: false,
        fineStepDb: 4.5,
      },
      '/m/a.flac',
      false,
    )
    await screen.findByTestId('quality-badge')
    expect(screen.queryByTestId('quality-evidence')).not.toBeInTheDocument()
  })

  it('falls back to the old captions when a cached analysis has no evidence', async () => {
    // Analyses cached before the evidence fields existed still deserve a verdict
    // sentence — the un-numbered caption, exactly as before.
    renderSection(
      { image: '', cutoffHz: 16000, sampleRateHz: 44100, processed: false, hasKnee: true },
      '/m/a.flac',
    )
    expect(
      await screen.findByText(i18n.t('editor.qualityCaptionTranscode', { cutoff: '16.0 kHz' })),
    ).toBeInTheDocument()
    expect(screen.queryByTestId('quality-evidence')).not.toBeInTheDocument()
  })

  // The same discipline the captions live under: state the measurement, never
  // guess a bitrate, never coach a listen.
  const EVIDENCE_PARAMS = {
    cutoff: '19.0 kHz',
    drop: 43,
    teeth: 3,
    from: '17.5 kHz',
    to: '20.0 kHz',
    peak: '19.0 kHz',
  }
  it.each([
    'editor.qualityEvidenceGood',
    'editor.qualityEvidenceTranscode',
    'editor.qualityEvidenceLossy',
    'editor.qualityEvidenceTeeth',
    'editor.qualityEvidenceHump',
    'editor.qualityEvidenceShelf',
  ])('keeps %s a measurement: no bitrate guess, no listening advice', (key) => {
    for (const lng of ['en', 'es']) {
      const text = i18n.getFixedT(lng)(key, EVIDENCE_PARAMS)
      expect(text).not.toBe(key)
      expect(text).not.toMatch(/kbps/)
      expect(text).not.toMatch(/listen|escúcha|antes de pinchar|before you play/i)
    }
  })
})

// The bit-depth verdict and the corrected-rate plan, both argued with the
// measurement: the padding reading is the low-byte share of the first minute, and the
// on-convert card says what the policy will do to THIS file before it happens.
describe('bit depth verdict and corrected-rate plan', () => {
  const base = {
    image: '',
    cutoffHz: 21000,
    sampleRateHz: 44100,
    processed: false,
    hasKnee: false,
  }

  // The scan reads only the first minute and allows up to 0.05% of low-byte samples (a
  // fade), so "zero in every sample" was false: the line says what was measured.
  it('flags a padded 16-in-24 container with its pill and the measured reading', async () => {
    renderSection({ ...base, bitsUsage: 'padded16', bitsLowPct: 0 }, '/m/a.flac')
    const note = await screen.findByTestId('quality-bits-padded')
    expect(note).toHaveTextContent(i18n.t('editor.qualityBitsPadded'))
    for (const lng of ['en', 'es']) {
      const t = i18n.getFixedT(lng)
      expect(t('editor.qualityBitsPadded')).not.toMatch(/every sample|todas las muestras/)
      expect(t('editor.qualityBitsPaddedWhy')).toMatch(/first minute|primer minuto/)
    }
    expect(screen.getByTestId('quality-bits-pill')).toHaveTextContent(
      i18n.t('editor.qualityBitsPill'),
    )
    // The didactic why-line rides the hints toggle.
    expect(note).toHaveTextContent(i18n.t('editor.qualityBitsPaddedWhy'))
  })

  it('keeps the padding proof but drops the didactic lines when hints are off', async () => {
    renderSection({ ...base, bitsUsage: 'padded16', bitsLowPct: 0 }, '/m/a.flac', false)
    const note = await screen.findByTestId('quality-bits-padded')
    expect(note).toHaveTextContent(i18n.t('editor.qualityBitsPadded'))
    expect(screen.queryByText(i18n.t('editor.qualityBitsPaddedWhy'))).not.toBeInTheDocument()
  })

  // With inline explanations off the section shows findings only: one line per finding.
  // What converting will do is advice, so it rides the same toggle as the why-line.
  it('states what converting will do only while hints are on', async () => {
    renderSection({ ...base, bitsUsage: 'padded16', bitsLowPct: 0 }, '/m/a.flac', true)
    expect(await screen.findByTestId('quality-bits-padded')).toHaveTextContent(
      i18n.t('editor.qualityBitsPaddedNote'),
    )
    cleanup()
    renderSection({ ...base, bitsUsage: 'padded16', bitsLowPct: 0 }, '/m/a.flac', false)
    expect(await screen.findByTestId('quality-bits-padded')).not.toHaveTextContent(
      i18n.t('editor.qualityBitsPaddedNote'),
    )
  })

  it('lets a real 24-bit file earn its depth while hints are on', async () => {
    renderSection({ ...base, bitsUsage: 'full', bitsLowPct: 99.6 }, '/m/a.flac')
    const note = await screen.findByTestId('quality-bits-full')
    expect(note).toHaveTextContent('99.6%')
  })

  it('keeps the real-24 reassurance quiet when hints are off', async () => {
    renderSection({ ...base, bitsUsage: 'full', bitsLowPct: 99.6 }, '/m/a.flac', false)
    await screen.findByTestId('quality-badge')
    expect(screen.queryByTestId('quality-bits-full')).not.toBeInTheDocument()
  })

  it('says the depth could not be verified instead of staying silent', async () => {
    renderSection({ ...base, bitsUsage: 'unknown' }, '/m/a.flac')
    const note = await screen.findByTestId('quality-bits-unknown')
    expect(note).toHaveTextContent(i18n.t('editor.qualityBitsUnknown'))
  })

  it('keeps the could-not-verify line quiet when hints are off', async () => {
    renderSection({ ...base, bitsUsage: 'unknown' }, '/m/a.flac', false)
    await screen.findByTestId('quality-badge')
    expect(screen.queryByTestId('quality-bits-unknown')).not.toBeInTheDocument()
  })

  it('says nothing about bits when a cached analysis has no verdict', async () => {
    renderSection({ ...base }, '/m/a.flac')
    await screen.findByTestId('quality-badge')
    expect(screen.queryByTestId('quality-bits-padded')).not.toBeInTheDocument()
    expect(screen.queryByTestId('quality-bits-full')).not.toBeInTheDocument()
  })

  it('announces the corrected-rate rewrite on a proven upsample', async () => {
    renderSection(
      { ...base, sampleRateHz: 48000, resolution: 'upsampled' },
      '/m/a.flac',
      true,
      'corrected',
    )
    const plan = await screen.findByTestId('quality-convert-plan')
    expect(plan).toHaveTextContent('48 kHz')
    expect(plan).toHaveTextContent('44.1 kHz')
  })

  // A bordered card gave a side note more weight than the verdict above it.
  it('says the rewrite in one line of plain text, not a card', async () => {
    renderSection(
      { ...base, sampleRateHz: 48000, resolution: 'upsampled' },
      '/m/a.flac',
      true,
      'corrected',
    )
    const plan = await screen.findByTestId('quality-convert-plan')
    expect(plan.tagName).toBe('P')
    expect(plan.childElementCount).toBe(0)
    expect(plan.className).not.toMatch(/\b(border|bg-|rounded)/)
    expect(plan).toHaveTextContent("On convert, 48 kHz → 44.1 kHz, the audio's real rate")
  })

  it('shows no rewrite line when the policy is off or the verdict clears the file', async () => {
    renderSection(
      { ...base, sampleRateHz: 48000, resolution: 'upsampled' },
      '/m/a.flac',
      true,
      'source',
    )
    await screen.findByTestId('quality-badge')
    expect(screen.queryByTestId('quality-convert-plan')).not.toBeInTheDocument()
    cleanup()
    renderSection(
      { ...base, sampleRateHz: 96000, resolution: 'hires' },
      '/m/a.flac',
      true,
      'corrected',
    )
    await screen.findByTestId('quality-badge')
    expect(screen.queryByTestId('quality-convert-plan')).not.toBeInTheDocument()
  })
})

// The analysis takes seconds and its outcome lands as a pill and an image, neither of
// which a screen reader announces: the user heard nothing start and nothing finish. One
// live region, mounted from the first frame so its changes are actually announced, says
// both.
describe('QualitySection announcements', () => {
  it('announces that the analysis started and then its verdict with the cutoff', async () => {
    renderSection({ image: '', cutoffHz: 16000, sampleRateHz: 44100, processed: false }, '/m/a.m4a')
    const status = screen.getByTestId('quality-status')
    expect(status).toHaveAttribute('role', 'status')
    expect(status).toHaveTextContent(i18n.t('editor.analyzing'))
    await screen.findByTestId('quality-badge')
    expect(screen.getByTestId('quality-status')).toBe(status)
    expect(status).toHaveTextContent(i18n.t('editor.qualityBad'))
    expect(status).toHaveTextContent(i18n.t('editor.spectrumCutoff', { cutoff: '16.0 kHz' }))
  })
})

// 18/12 Vicent disliked the three full sentences stacked under the spectrogram, each in its
// own format. The findings now read as one line of short facts beside the image's own chip;
// the sentence that proves each one moves to its tooltip and stays in the text a screen
// reader hears, so nothing measured is lost, only the wall of prose.
describe('facts line under the spectrogram', () => {
  const labels = (): string[] =>
    screen.getAllByTestId('quality-fact-label').map((el) => el.textContent ?? '')

  it('sums up a good 48 kHz real 24-bit file as three short facts on one line', async () => {
    renderSection({
      image: '',
      cutoffHz: 21000,
      sampleRateHz: 48000,
      processed: false,
      hasKnee: false,
      fineStepDb: 7,
      resolution: 'hires',
      bitsUsage: 'full',
      bitsLowPct: 99.6,
    })
    await screen.findByTestId('quality-spectrum')
    expect(labels()).toEqual([
      i18n.t('editor.qualityFactNoCut'),
      i18n.t('editor.qualityFactHiRes', { rate: '48 kHz' }),
      i18n.t('editor.qualityFactBitsFull'),
    ])
    expect(screen.getByTestId('quality-bits-full')).toHaveTextContent(
      i18n.t('editor.qualityBitsFull', { pct: 99.6 }),
    )
  })

  it('names the problems of a fake-lossless upsampled padded file in a few words each', async () => {
    renderSection(
      {
        image: '',
        cutoffHz: 16000,
        sampleRateHz: 48000,
        processed: false,
        hasKnee: true,
        fineStepDb: 43,
        resolution: 'upsampled',
        bitsUsage: 'padded16',
        bitsLowPct: 0,
      },
      '/m/a.flac',
    )
    await screen.findByTestId('quality-spectrum')
    expect(labels()).toEqual([
      i18n.t('editor.qualityFactCut', { cutoff: '16.0 kHz' }),
      i18n.t('editor.qualityFactUpsampled'),
      i18n.t('editor.qualityFactBitsPadded'),
    ])
  })

  it('keeps the short words free of the long sentence, which only the tooltip and screen reader carry', async () => {
    renderSection(
      {
        image: '',
        cutoffHz: 16000,
        sampleRateHz: 44100,
        processed: false,
        hasKnee: true,
        fineStepDb: 43,
      },
      '/m/a.flac',
    )
    const evidence = await screen.findByTestId('quality-evidence')
    const label = evidence.querySelector('[data-testid="quality-fact-label"]')
    expect(label).toHaveAttribute('aria-hidden', 'true')
    expect(label).not.toHaveTextContent(
      i18n.t('editor.qualityEvidenceTranscode', { cutoff: '16.0 kHz' }),
    )
    expect(evidence).toHaveTextContent(
      i18n.t('editor.qualityEvidenceTranscode', { cutoff: '16.0 kHz' }),
    )
  })

  it('says regenerated highs, a flat shelf and unverified checks in their own short words', async () => {
    renderSection({
      image: '',
      cutoffHz: 16000,
      sampleRateHz: 96000,
      processed: true,
      hasKnee: false,
      humpPeakHz: 19000,
      resolution: 'unknown',
      bitsUsage: 'unknown',
    })
    await screen.findByTestId('quality-spectrum')
    expect(labels()).toEqual([
      i18n.t('editor.qualityFactRegenerated'),
      i18n.t('editor.qualityFactResolutionUnknown'),
      i18n.t('editor.qualityFactBitsUnknown'),
    ])
    cleanup()
    renderSection({
      image: '',
      cutoffHz: 21000,
      sampleRateHz: 44100,
      processed: false,
      hasKnee: false,
      flatShelf: true,
    })
    await screen.findByTestId('quality-spectrum')
    expect(labels()).toEqual([i18n.t('editor.qualityFactShelf')])
  })
})

// A file with nothing in it has every band equally empty, which read as highs that reach the
// top: it said good quality of no audio at all.
describe('a track with no signal', () => {
  const BLANK = {
    image: '',
    cutoffHz: 22050,
    sampleRateHz: 44100,
    processed: false,
    hasKnee: false,
    fineStepDb: 0,
  }
  const NOTHING = {
    integratedLufs: -70,
    truePeakDb: null,
    lra: 0,
    channelBalanceDb: null,
    dcOffset: 0,
    crestDb: null,
    noiseFloorDb: null,
  }

  function mount(
    loudness: () => Promise<unknown>,
    showLoudness = true,
    spectrum: Omit<typeof BLANK, 'fineStepDb'> & { fineStepDb?: number } = BLANK,
  ) {
    const exportQualityReport = vi.fn().mockResolvedValue('/tmp/r.png')
    ;(window as unknown as { api: unknown }).api = {
      spectrogram: vi.fn().mockResolvedValue(spectrum),
      loudness,
      exportQualityReport,
      cancelAnalysis: vi.fn(),
      peekAnalysis: async () => null,
    }
    render(
      <QueryClientProvider client={createQueryClient()}>
        <QualitySection
          item={track()}
          showSpectrum
          showLoudness={showLoudness}
          normalize={OFF}
          open
          onToggle={vi.fn()}
          onShowLoudnessHelp={vi.fn()}
        />
      </QueryClientProvider>,
    )
  }

  it.each([true, false])(
    'says there is no audio, with a neutral mark (volume figures shown: %s)',
    async (showLoudness) => {
      mount(async () => NOTHING, showLoudness)
      const badge = await screen.findByTestId('quality-badge')
      expect(badge).toHaveTextContent('No audio')
      expect(badge).toHaveAttribute('data-tone', 'neutral')
      expect(screen.getByTestId('quality-status')).toHaveTextContent('Audio quality: No audio')
      expect(screen.getByTestId('quality-silent')).toHaveAttribute('data-tone', 'neutral')
      expect(screen.queryByTestId('quality-evidence')).not.toBeInTheDocument()
      expect(screen.getByTestId('quality-spectrum')).not.toHaveTextContent('22 kHz')
      expect(document.querySelector('[data-grade]')).toBeNull()
    },
  )

  it('says so in the saved report too', async () => {
    reportInputs.length = 0
    mount(async () => NOTHING)
    await screen.findByText('No audio')
    fireEvent.click(await enabledReport())
    await waitFor(() => expect(reportInputs).toHaveLength(1))
    expect(reportInputs[0]).toMatchObject({
      verdict: 'silent',
      verdictLabel: 'No audio',
      cutoffLabel: null,
      notes: [],
    })
  })

  it('gives no verdict while it does not know yet, so none is taken back', async () => {
    mount(() => new Promise(() => {}))
    await screen.findByTestId('quality-spectrum')
    expect(screen.queryByTestId('quality-badge')).not.toBeInTheDocument()
    expect(screen.queryByTestId('quality-evidence')).not.toBeInTheDocument()
    expect(screen.getByTestId('quality-spectrum')).not.toHaveTextContent('22 kHz')
  })

  it.each([
    ['resolves empty', async () => null],
    ['fails', () => Promise.reject(new Error('EIO'))],
  ])('gives no verdict on a blank spectrum when the loudness %s', async (_, loudness) => {
    mount(loudness, false)
    expect(await screen.findByTestId('quality-no-cutoff', {}, { timeout: 5000 })).toHaveTextContent(
      'no quality verdict',
    )
    expect(screen.queryByTestId('quality-badge')).not.toBeInTheDocument()
    expect(screen.getByTestId('quality-save-report')).toBeDisabled()
  })

  // An analysis from before the steepest step was kept. Its picture is still there, and one
  // of nothing weighs 411 bytes against the hundreds of KB of music.
  describe('analyzed by an older version', () => {
    const old = (bytes: number) => ({
      ...BLANK,
      fineStepDb: undefined,
      image: `data:image/png;base64,${'A'.repeat(bytes)}`,
    })

    it('is told by its empty picture, with the volume figures hidden too', async () => {
      mount(async () => NOTHING, false, old(548))
      expect(await screen.findByTestId('quality-badge')).toHaveTextContent('No audio')
    })

    it('is not measured again when the picture has something in it', async () => {
      const loudness = vi.fn(async () => NOTHING)
      mount(loudness, false, old(17_000))
      expect(await screen.findByTestId('quality-badge')).toHaveTextContent('Good quality')
      expect(loudness).not.toHaveBeenCalled()
    })
  })

  it('keeps the verdict of a very quiet track', async () => {
    mount(async () => ({ ...NOTHING, truePeakDb: -68.3 }))
    expect(await screen.findByTestId('quality-badge')).toHaveTextContent('Good quality')
  })

  it('does not measure the volume of a track with highs just to know this', async () => {
    const loudness = vi.fn(async () => NOTHING)
    mount(loudness, false, { ...BLANK, fineStepDb: 4 })
    expect(await screen.findByTestId('quality-badge')).toHaveTextContent('Good quality')
    expect(loudness).not.toHaveBeenCalled()
  })
})

// "Good quality" speaks of the spectrum alone, and a green dot over a peak in red read as a
// contradiction.
describe('a good spectrum with a peak over 0', () => {
  const GOOD = { image: '', cutoffHz: 21000, sampleRateHz: 44100, processed: false }
  const LEVELS = {
    integratedLufs: -9.7,
    lra: 8.3,
    channelBalanceDb: 0.1,
    dcOffset: 0,
    crestDb: 11.6,
    noiseFloorDb: null,
  }
  function mount(
    loudness: () => Promise<unknown>,
    spectrum: object = GOOD,
    showLoudness = true,
    client = createQueryClient(),
    open = true,
  ) {
    ;(window as unknown as { api: unknown }).api = {
      spectrogram: vi.fn().mockResolvedValue(spectrum),
      loudness,
      cancelAnalysis: vi.fn(),
      peekAnalysis: async () => null,
    }
    render(
      <QueryClientProvider client={client}>
        <QualitySection
          item={track()}
          showSpectrum
          showLoudness={showLoudness}
          normalize={OFF}
          open={open}
          onToggle={vi.fn()}
          onShowLoudnessHelp={vi.fn()}
        />
      </QueryClientProvider>,
    )
  }

  it('names the peak in amber, to the eye and to a screen reader', async () => {
    mount(async () => ({ ...LEVELS, truePeakDb: 0.9 }))
    const peak = await screen.findByTestId('quality-peak-pill')
    expect(peak).toHaveTextContent(/^High peak$/)
    expect(peak).toHaveAttribute('data-tone', 'warn')
    // Amber over the whole phrase warned of the quality too, which is good.
    expect(screen.getByTestId('quality-badge')).toHaveTextContent(/^Good quality$/)
    expect(screen.getByTestId('quality-badge')).toHaveAttribute('data-tone', 'neutral')
    expect(screen.getByTestId('quality-status')).toHaveTextContent('Good quality, high peak')
  })

  // 0.04 reads 0.0 in the figures, which carry no red there either.
  it.each([-0.4, 0, 0.04])('stays green with a peak of %s', async (truePeakDb) => {
    mount(async () => ({ ...LEVELS, truePeakDb }))
    const badge = await screen.findByTestId('quality-badge')
    expect(badge).toHaveTextContent(/^Good quality$/)
    expect(badge).toHaveAttribute('data-tone', 'good')
    expect(screen.queryByTestId('quality-peak-pill')).toBeNull()
  })

  it('waits for the peak, so the green is never said and taken back', async () => {
    let land = (_: unknown): void => {}
    mount(
      () =>
        new Promise((r) => {
          land = r
        }),
    )
    await screen.findByTestId('spectrogram-frame')
    expect(screen.queryByTestId('quality-badge')).not.toBeInTheDocument()
    await act(async () => land({ ...LEVELS, truePeakDb: 0.9 }))
    expect(await screen.findByTestId('quality-peak-pill')).toBeInTheDocument()
  })

  it('does not hold the verdict for a volume that could not be measured', async () => {
    mount(() => Promise.reject(new Error('no')))
    expect(await screen.findByTestId('quality-badge')).toHaveTextContent(/^Good quality$/)
  })

  // Folded, the volume is not measured, so there is no peak to wait for.
  it('gives the verdict of the spectrum in a folded section', async () => {
    const client = createQueryClient()
    client.setQueryData(['spectrogram', track().inputPath], GOOD)
    mount(() => new Promise(() => {}), GOOD, true, client, false)
    expect(await screen.findByTestId('quality-badge')).toHaveTextContent(/^Good quality$/)
  })

  it('leaves a worse verdict as it is', async () => {
    mount(async () => ({ ...LEVELS, truePeakDb: 0.9 }), { ...GOOD, processed: true })
    expect(await screen.findByTestId('quality-badge')).toHaveTextContent(
      i18n.t('editor.qualityProcessed'),
    )
  })

  it('says nothing of the peak with the volume figures hidden', async () => {
    mount(async () => ({ ...LEVELS, truePeakDb: 0.9 }), GOOD, false)
    expect(await screen.findByTestId('quality-badge')).toHaveTextContent(/^Good quality$/)
  })
})

// The row under the spectrum landed with the analysis and pushed the volume 24 px down.
describe('the room of the notes under the spectrum', () => {
  async function rowOf(outputSampleRate: 'source' | 'corrected', showHints = true) {
    let analysed: (value: unknown) => void = () => {}
    ;(window as unknown as { api: unknown }).api = {
      spectrogram: () =>
        new Promise((resolve) => {
          analysed = resolve
        }),
      cancelAnalysis: vi.fn(),
      peekAnalysis: async () => null,
    }
    render(
      <QueryClientProvider client={createQueryClient()}>
        <QualitySection
          item={track()}
          showSpectrum
          showLoudness={false}
          normalize={OFF}
          open
          onToggle={vi.fn()}
          onShowLoudnessHelp={vi.fn()}
          showHints={showHints}
          outputSampleRate={outputSampleRate}
        />
      </QueryClientProvider>,
    )
    const room = () =>
      ['quality-facts', 'quality-plan-line'].map((id) => screen.queryByTestId(id)?.className)
    await screen.findByTestId('spectrum-loading')
    const waiting = room()
    await act(async () => {
      analysed({ image: '', cutoffHz: 21000, sampleRateHz: 44100, processed: false })
    })
    await screen.findByTestId('spectrogram')
    return { waiting, landed: room() }
  }

  it('is kept from the skeleton on, with or without anything to say', async () => {
    for (const hints of [true, false]) {
      const { waiting, landed } = await rowOf('source', hints)
      expect(waiting[0]).toContain('min-h-')
      expect(landed).toEqual(waiting)
      cleanup()
    }
  })

  it('counts the line of the rate plan only where a plan can come', async () => {
    const { waiting, landed } = await rowOf('corrected')
    expect(waiting[1]).toContain('min-h-')
    expect(landed).toEqual(waiting)
    cleanup()
    expect((await rowOf('source')).waiting[1]).toBeUndefined()
  })
})

// The spectrum took 70% of the window's height and pushed the figures out of it.
describe('QualitySection on the whole window', () => {
  function Maximize(): null {
    const { setMaximized } = useMaximizedSection()
    useEffect(() => setMaximized('quality'), [setMaximized])
    return null
  }
  afterEach(() => act(() => resetEditorSections()))
  const FIGURES = {
    integratedLufs: -9.2,
    truePeakDb: -0.4,
    lra: 5,
    channelBalanceDb: 0.1,
    dcOffset: 0,
    crestDb: 9,
    noiseFloorDb: -70,
  }
  const mount = (spectrogram: () => Promise<unknown>, showSpectrum = true): void => {
    ;(window as unknown as { api: unknown }).api = {
      cancelAnalysis: vi.fn(),
      peekAnalysis: async () => null,
      spectrogram,
      loudness: async () => FIGURES,
    }
    const item = track()
    render(
      <QueryClientProvider client={createQueryClient()}>
        <Maximize />
        <QualitySection
          item={{ ...item, meta: { ...item.meta, title: 'Pray' } }}
          showSpectrum={showSpectrum}
          showLoudness
          normalize={OFF}
          open
          onToggle={vi.fn()}
          onShowLoudnessHelp={vi.fn()}
        />
      </QueryClientProvider>,
    )
  }
  const good = { image: '', cutoffHz: 21000, sampleRateHz: 44100, processed: false }

  it('gives the spectrum the height left over and keeps the verdict and the seven figures', async () => {
    mount(async () => good)
    expect(await screen.findByTestId('maximized-heading')).toHaveTextContent('Pray')
    expect(await screen.findByTestId('spectrogram-frame')).toHaveAttribute('data-fill', 'true')
    expect(await screen.findByTestId('quality-badge')).toBeInTheDocument()
    expect(screen.getByTestId('quality-save-report')).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByTestId('loudness-figures').querySelectorAll('dt')).toHaveLength(7),
    )
    // One beside the other, so none is left under the edge of the window.
    expect(screen.getByTestId('loudness-figures')).toHaveAttribute('data-row', 'true')
  })

  it('holds the same frame while the analysis runs', async () => {
    mount(() => new Promise(() => {}))
    expect(await screen.findByTestId('spectrum-loading')).toHaveAttribute('data-fill', 'true')
  })

  // With only the figures shown there is nothing to grow, and a row of them at the foot of an
  // empty window would read as a spectrum that failed.
  it('keeps the layout of the column without the spectrum', async () => {
    mount(async () => good, false)
    expect(await screen.findByTestId('loudness-figures')).toBeInTheDocument()
    expect(screen.queryByTestId('maximized-heading')).not.toBeInTheDocument()
  })
})
