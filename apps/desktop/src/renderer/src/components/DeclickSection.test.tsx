// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { type QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type React from 'react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mediaUrl } from '../../../shared/media'
import { resetEditorSections, useMaximizedSection } from '../hooks/useEditorSections'
import i18n from '../i18n'
import { stopAuditionsOf } from '../lib/auditionHolds'
import { createQueryClient } from '../lib/queryClient'
import { runKeyClaim } from '../lib/spaceClaim'
import type { TrackItem } from '../types'
import { DeclickSection } from './DeclickSection'

const TRACK = { inputPath: '/in/track.wav', meta: { title: 'Dusty' } } as TrackItem

afterEach(cleanup)

// Spies on the real hook's seek without changing its behaviour — needed for the one
// test where the playhead starts at 0 and a wrongly-fired seek(0) would render
// identically to no call at all, so the DOM alone cannot tell the two apart.
const seekSpy = vi.fn()
vi.mock('../hooks/useDeclickAb', async (importOriginal) => {
  const original = await importOriginal<typeof import('../hooks/useDeclickAb')>()
  return {
    ...original,
    useDeclickAb: (...args: Parameters<typeof original.useDeclickAb>) => {
      const ab = original.useDeclickAb(...args)
      return {
        ...ab,
        seek: (sec: number) => {
          seekSpy(sec)
          ab.seek(sec)
        },
      }
    },
  }
})

const play = vi.fn()
const pause = vi.fn()
// Every <audio> the A/B builds, so the tests can assert on the PAIR — the whole point
// of the feature is that two elements run in lockstep and only the volume switches.
let elements: FakeAudio[] = []

class FakeAudio {
  src: string
  volume = 1
  currentTime = 0
  // The drift-correcting frame loop skips a paused pair, so the sync tests have to say
  // the audio is actually rolling.
  paused = true
  onloadedmetadata: (() => void) | null = null
  ontimeupdate: (() => void) | null = null
  onended: (() => void) | null = null
  onerror: (() => void) | null = null
  load = vi.fn<() => void>()
  removeAttribute = vi.fn<(name: string) => void>()
  // Bound per instance so `paused` tracks this element, and resolving like the real
  // one: the frame loop is armed when both play() promises settle, so a play() that
  // never resolved would leave the pair unpinned. The shared spies stay for the
  // call-count assertions.
  play = (): Promise<void> => {
    play()
    this.paused = false
    return Promise.resolve()
  }
  pause = (): void => {
    pause()
    this.paused = true
  }
  constructor(src: string) {
    this.src = src
    elements.push(this)
  }
}

// jsdom does no layout, so every element measures 0 wide and a scrub ratio would divide
// by zero. Give the wave a width so the pointer maths has real geometry to work with.
function stubWidth(el: HTMLElement, width = 1000): void {
  el.getBoundingClientRect = () =>
    ({
      left: 0,
      width,
      right: width,
      top: 0,
      bottom: 0,
      height: 0,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect
}

// jsdom's synthetic pointer events drop clientX unless the event is built as a mouse
// event, and a scrub with no clientX is a scrub to NaN.
function pointerAt(
  el: HTMLElement,
  type: 'pointerDown' | 'pointerMove' | 'pointerUp',
  clientX: number,
): void {
  const e = new MouseEvent(type.toLowerCase(), {
    clientX,
    bubbles: true,
  })
  Object.defineProperty(e, 'pointerId', { value: 1 })
  el.dispatchEvent(e)
}

// One turn of the requestAnimationFrame loop that pins the silent leg to the audible one.
const tick = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()))

// What a browser does once both elements know their duration: it unlocks Play (a seek is
// illegal before metadata lands) and applies the cursor the user had already aimed.
const loadPair = (): void => {
  for (const el of elements) el.onloadedmetadata?.()
}

let client: QueryClient
beforeEach(() => {
  play.mockReset().mockResolvedValue(undefined)
  pause.mockReset()
  seekSpy.mockReset()
  elements = []
  client = createQueryClient()
  vi.stubGlobal('Audio', FakeAudio)
  ;(window as unknown as { api: unknown }).api = {
    declickPreview: vi.fn().mockResolvedValue({ path: '/tmp/repaired.wav' }),
    onDeclickPreviewProgress: vi.fn().mockReturnValue(() => {}),
    cancelDeclickPreview: vi.fn().mockResolvedValue(undefined),
    clicks: vi.fn().mockResolvedValue({ count: 23, marks: [10, 20, 30], scannedSec: 240 }),
    waveform: vi.fn().mockResolvedValue({ peaks: [0.5, 0.5], durationSec: 240 }),
    waveformWindow: vi.fn().mockResolvedValue(null),
    loudness: vi.fn().mockResolvedValue(null),
    peekAnalysis: vi.fn().mockResolvedValue(null),
    cancelAnalysis: vi.fn(),
  }
})

function section(
  over: Partial<React.ComponentProps<typeof DeclickSection>> = {},
): React.JSX.Element {
  return (
    <QueryClientProvider client={client}>
      <DeclickSection
        value={{ mode: 'off', noise: 'off' }}
        open
        onToggle={() => {}}
        onChange={() => {}}
        inputPath="/in/track.wav"
        item={TRACK}
        selectedCount={1}
        format="wav"
        {...over}
      />
    </QueryClientProvider>
  )
}

// Renders the preview and waits for both the A/B pair and the click probe to land —
// the marks and the click-walking depend on the latter.
async function withPreview(
  over: Partial<React.ComponentProps<typeof DeclickSection>> = {},
): Promise<void> {
  render(section({ value: { mode: 'standard', noise: 'off' }, ...over }))
  await waitFor(() => expect(screen.getByTestId('declick-finding')).not.toBeEmptyDOMElement())
  await act(async () => {
    fireEvent.click(await screen.findByTestId('declick-render'))
  })
  await screen.findByTestId('declick-ab')
}

describe('DeclickSection', () => {
  it('reads the folded row as the repair mode in words', () => {
    const { rerender } = render(section({ value: { mode: 'standard', noise: 'off' }, open: false }))
    expect(screen.getByTestId('declick-row-sentence')).toHaveTextContent('Standard repair')
    rerender(section({ value: { mode: 'off', noise: 'off' }, open: false }))
    expect(screen.getByTestId('declick-row-sentence')).toHaveTextContent('Off')
  })

  // Settings that differ change at least one of the tracks, so they are no off state.
  it('says mixed settings in the accent', () => {
    render(section({ value: { mode: 'off', noise: 'off' }, open: false, mixed: true }))
    expect(screen.getByTestId('declick-row-sentence')).toHaveTextContent('Mixed settings')
    expect(screen.getByTestId('declick-row-sentence')).toHaveAttribute('data-tone', 'accent')
  })

  // The estimate is a full scan; the folded row must never start one just to fill a
  // pill. The pill joins the folded row only once the open section has measured it, and
  // the sentence stays the mode alone so the figure is said once.
  it('pills the click estimate on the folded row only once it has been measured', async () => {
    const { rerender } = render(section({ value: { mode: 'off', noise: 'off' }, open: false }))
    expect(screen.queryByTestId('declick-estimate-pill')).not.toBeInTheDocument()
    expect(window.api.clicks).not.toHaveBeenCalled()
    rerender(section({ value: { mode: 'off', noise: 'off' }, open: true }))
    await screen.findByTestId('declick-hear', undefined, { timeout: 3000 })
    rerender(section({ value: { mode: 'off', noise: 'off' }, open: false }))
    // The count alone says nothing is repaired, as the silence found does in Trim.
    expect(screen.queryByTestId('declick-row-sentence')).toBeNull()
    expect(screen.getByTestId('declick-estimate-pill')).toHaveTextContent('~23 clicks')
    expect(
      screen.getByRole('button', { name: i18n.t('declick.title') }),
    ).toHaveAccessibleDescription(/~23 clicks/)
  })

  it('says what was found and then, in the accent, what converting will do about it', async () => {
    const { rerender } = render(section({ value: { mode: 'standard', noise: 'off' }, open: true }))
    await screen.findByTestId('declick-hear', undefined, { timeout: 3000 })
    rerender(section({ value: { mode: 'standard', noise: 'off' }, open: false }))
    const found = screen.getByTestId('declick-estimate-pill')
    const plan = screen.getByTestId('declick-row-sentence')
    expect(plan).toHaveAttribute('data-tone', 'accent')
    expect(found.compareDocumentPosition(plan) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  // Open, the finding right under the header gives the same count.
  it('leaves the count to the finding while the section is open', async () => {
    render(section({ open: true }))
    await screen.findByTestId('declick-hear', undefined, { timeout: 3000 })
    expect(screen.queryByTestId('declick-estimate-pill')).not.toBeInTheDocument()
  })

  // Traktor cues ride the re-encode into MP3, AIFF, FLAC and WAV; only ALAC has nowhere to
  // keep them. A warning on the formats that keep them teaches the DJ to ignore it.
  it('warns about dropped cues only when the format actually drops them', () => {
    const { rerender } = render(section({ value: { mode: 'off', noise: 'off' }, format: 'alac' }))
    expect(screen.queryByTestId('declick-cue-warning')).not.toBeInTheDocument()
    rerender(section({ value: { mode: 'strong', noise: 'off' }, format: 'alac' }))
    expect(screen.getByTestId('declick-cue-warning')).toHaveTextContent(
      i18n.t('declick.cueWarning'),
    )
    for (const format of ['mp3', 'aiff', 'flac', 'wav'] as const) {
      rerender(section({ value: { mode: 'strong', noise: 'off' }, format }))
      expect(screen.queryByTestId('declick-cue-warning')).not.toBeInTheDocument()
    }
  })

  it('reads every active fix on the folded row', () => {
    const { rerender } = render(
      section({ value: { mode: 'strong', noise: 'medium' }, open: false }),
    )
    expect(screen.getByTestId('declick-row-sentence')).toHaveTextContent(
      'Strong repair · medium noise reduction',
    )
    rerender(section({ value: { mode: 'off', noise: 'soft' }, open: false }))
    expect(screen.getByTestId('declick-row-sentence')).toHaveTextContent(/^Gentle noise reduction$/)
  })

  it('reports a background-noise step up through onChange, keeping the rest', () => {
    const onChange = vi.fn()
    render(section({ value: { mode: 'soft', noise: 'off' }, onChange }))
    fireEvent.click(screen.getByTestId('declick-noise-strong'))
    expect(onChange).toHaveBeenCalledWith({ mode: 'soft', noise: 'strong' })
  })

  it('renders the noise reduction on its own when Space is pressed', async () => {
    render(section({ value: { mode: 'off', noise: 'medium' } }))
    await screen.findByTestId('declick-render')
    await act(async () => {
      runKeyClaim('play')
    })
    expect(window.api.declickPreview).toHaveBeenCalledWith('/in/track.wav', {
      mode: 'off',
      noise: 'medium',
    })
  })

  it('warns about dropped cues when only the noise reduction re-encodes', () => {
    render(section({ value: { mode: 'off', noise: 'soft' }, format: 'alac' }))
    expect(screen.getByTestId('declick-cue-warning')).toBeInTheDocument()
  })

  it('reports mode picks up through onChange', () => {
    const onChange = vi.fn()
    render(section({ onChange }))
    fireEvent.click(screen.getByTestId('declick-mode-strong'))
    expect(onChange).toHaveBeenCalledWith({ mode: 'strong', noise: 'off' })
  })

  it('never counts for a multi-selection — the anchor track would misrepresent it', () => {
    render(section({ selectedCount: 3 }))
    expect(screen.queryByTestId('declick-estimate-pill')).not.toBeInTheDocument()
  })

  // The batch hands one declick override to every selected track, so with a selection
  // open this control is not the anchor track's setting — it is all of them. Hiding the
  // waveform was the only thing that changed, which left the control looking exactly as
  // it does for a single track.
  // The editor title already says "Editing 40 tracks", so the scope line names the
  // selection without counting it a second time.
  it('says the setting applies to the whole selection without repeating its count', () => {
    render(section({ selectedCount: 40 }))
    expect(screen.getByTestId('declick-scope')).toHaveTextContent(
      'This setting applies to all selected tracks.',
    )
  })

  it('says nothing about scope for a single track', () => {
    render(section({ selectedCount: 1 }))
    expect(screen.queryByTestId('declick-scope')).not.toBeInTheDocument()
  })

  // What each step does is read once: it lives in the header's help, so the wave and the
  // two ladders stay together on screen.
  it('explains every step of both ladders in the section help and not under the ladders', () => {
    render(section({ value: { mode: 'strong', noise: 'soft' } }))
    expect(screen.queryByTestId('declick-mode-hint')).not.toBeInTheDocument()
    expect(screen.queryByTestId('declick-noise-hint')).not.toBeInTheDocument()
    fireEvent.focusIn(screen.getByTestId('section-help'))
    const help = screen.getByRole('tooltip')
    for (const step of ['off', 'soft', 'standard', 'strong'])
      expect(help).toHaveTextContent(i18n.t(`declick.modeHint.${step}`))
    for (const step of ['off', 'soft', 'medium', 'strong'])
      expect(help).toHaveTextContent(i18n.t(`declick.noiseHint.${step}`))
  })

  // The header is on the way to everything in the section: read out in full, the eight steps
  // would be heard on every pass of the focus.
  it('describes the header with one sentence', () => {
    render(section())
    expect(
      screen.getByRole('button', { name: i18n.t('declick.title') }),
    ).toHaveAccessibleDescription(i18n.t('declick.hint'))
  })

  it('marks clicks already found on disk before its live probe answers', async () => {
    const api = window.api as unknown as Record<string, unknown>
    api.clicks = vi.fn(() => new Promise(() => {}))
    api.waveform = vi.fn(() => new Promise(() => {}))
    const onDisk: Record<string, unknown> = {
      clicks: { count: 3, marks: [10, 20, 30], scannedSec: 240 },
      waveform: { peaks: [0.5, 0.5], durationSec: 240 },
    }
    api.peekAnalysis = vi.fn(async (family: string) => onDisk[family] ?? null)
    render(section())
    expect(await screen.findAllByTestId('declick-mark')).toHaveLength(3)
  })

  it('states a clean track outright instead of showing a bare zero', async () => {
    ;(window.api.clicks as ReturnType<typeof vi.fn>).mockResolvedValue({
      count: 0,
      marks: [],
      scannedSec: 240,
    })
    const { rerender } = render(section())
    await waitFor(() =>
      expect(screen.getByTestId('declick-finding')).toHaveTextContent(/^No clicks found\.$/),
    )
    expect(screen.queryByTestId('declick-hear')).not.toBeInTheDocument()
    rerender(section({ open: false }))
    expect(screen.getByTestId('declick-estimate-pill')).toHaveTextContent('No clicks')
  })

  // The marks are the point of the wave: they say WHERE the damage is, which a count
  // alone never can.
  it('marks each detected click on the wave', async () => {
    render(section({ value: { mode: 'standard', noise: 'off' } }))
    await waitFor(() => expect(screen.getAllByTestId('declick-mark')).toHaveLength(3))
  })

  it('draws no marks for a multi-selection', async () => {
    render(section({ value: { mode: 'standard', noise: 'off' }, selectedCount: 3 }))
    await waitFor(() => expect(screen.queryByTestId('declick-marks')).not.toBeInTheDocument())
  })

  // Past the detector's scan limit nothing was analysed. A wave that simply stops marking
  // there would read as a clean tail — the worst kind of wrong, because it looks like an
  // answer.
  it('says where the analysis stopped instead of implying a clean tail', async () => {
    ;(window.api.clicks as ReturnType<typeof vi.fn>).mockResolvedValue({
      count: 5,
      marks: [1],
      scannedSec: 480,
    })
    ;(window.api.waveform as ReturnType<typeof vi.fn>).mockResolvedValue({
      peaks: [0.5],
      durationSec: 900,
    })
    render(section({ value: { mode: 'standard', noise: 'off' } }))
    expect(await screen.findByTestId('declick-unscanned')).toHaveTextContent('first 8 minutes')
  })

  it('renders the preview only for an active mode on a single track', async () => {
    const { rerender } = render(section({ value: { mode: 'off', noise: 'off' } }))
    expect(screen.queryByTestId('declick-render')).not.toBeInTheDocument()
    rerender(section({ value: { mode: 'standard', noise: 'off' } }))
    expect(await screen.findByTestId('declick-render')).toBeInTheDocument()
    rerender(section({ value: { mode: 'standard', noise: 'off' }, selectedCount: 3 }))
    expect(screen.queryByTestId('declick-render')).not.toBeInTheDocument()
  })

  it('renders the repaired track for the picked mode', async () => {
    await withPreview({ value: { mode: 'strong', noise: 'off' } })
    expect(window.api.declickPreview).toHaveBeenCalledWith('/in/track.wav', {
      mode: 'strong',
      noise: 'off',
    })
  })

  // The A/B is the whole feature: BOTH legs must exist, so switching between them is a
  // volume change rather than a stop-and-restart. A gap in the audio is what makes a
  // subtle difference — a dulled transient — impossible to hear.
  it('loads the original and the repaired render as one synchronized pair', async () => {
    await withPreview()
    expect(elements).toHaveLength(2)
    expect(elements[0].src).toContain(encodeURIComponent('/in/track.wav'))
    expect(elements[1].src).toContain(encodeURIComponent('/tmp/repaired.wav'))
  })

  it('switches sides by muting, never by stopping the audio', async () => {
    await withPreview()
    const [original, repaired] = elements
    // Starts on the repaired leg — what the user asked to hear.
    expect(screen.getByTestId('declick-ab-state')).toHaveTextContent('repaired')
    expect(repaired.volume).toBe(1)
    expect(original.volume).toBe(0)

    fireEvent.click(screen.getByTestId('declick-ab'))

    expect(screen.getByTestId('declick-ab-state')).toHaveTextContent('original')
    expect(original.volume).toBe(1)
    expect(repaired.volume).toBe(0)
    // The proof it is a real A/B and not two players: nothing was paused to switch.
    expect(pause).not.toHaveBeenCalled()
  })

  // The button shows which leg is playing ("Hearing: repaired") and that visible text has
  // to be its name: a fixed "Hear the repaired version" read as the opposite of what was on
  // screen once the original was playing, and voice control users say what they see.
  // aria-pressed on top of a state name would tell the state twice ("Hearing: original,
  // not pressed"), so the name alone carries it.
  it('names the A/B switch after the leg it shows playing', async () => {
    await withPreview()
    const ab = screen.getByTestId('declick-ab')
    expect(ab).toHaveAccessibleName('Hearing: repaired')
    expect(ab).not.toHaveAttribute('aria-pressed')
    fireEvent.click(ab)
    expect(ab).toHaveAccessibleName('Hearing: original')
  })

  // Without this the only reachable points in the track are the click marks: a user who
  // wants to hear how a particular passage came out has no way to get there.
  it('moves the playhead to wherever the wave is clicked', async () => {
    await withPreview()
    const overlay = screen.getByTestId('declick-marks')
    stubWidth(overlay)
    // A quarter of the way across a 240 s track.
    pointerAt(overlay, 'pointerDown', 250)
    expect(elements[1].currentTime).toBe(60)
    expect(elements[0].currentTime).toBe(60)
  })

  // The bug as reported: the section open, nothing rendered yet, Space pressed — and the
  // mini-player started playing the whole track. Claiming the key only once a preview
  // existed was the mistake. The user is looking at THIS wave; Space means "play what I am
  // looking at", so the first press renders it and plays it.
  it('renders the preview when Space is pressed before anything exists', async () => {
    render(section({ value: { mode: 'standard', noise: 'off' } }))
    await screen.findByTestId('declick-render')
    // Claimed even with no preview — otherwise the press falls through to the mini-player.
    await act(async () => {
      expect(runKeyClaim('play')).toBe(true)
    })
    expect(window.api.declickPreview).toHaveBeenCalledWith('/in/track.wav', {
      mode: 'standard',
      noise: 'off',
    })
    await screen.findByTestId('declick-ab')
  })

  // A render is tens of seconds; an impatient second press must not queue a second one.
  it('does not start a second render while one is already running', async () => {
    ;(window.api.declickPreview as ReturnType<typeof vi.fn>).mockReturnValue(new Promise(() => {}))
    render(section({ value: { mode: 'standard', noise: 'off' } }))
    await screen.findByTestId('declick-render')
    await act(async () => {
      runKeyClaim('play')
    })
    await act(async () => {
      runKeyClaim('play')
    })
    expect(window.api.declickPreview).toHaveBeenCalledTimes(1)
  })

  // Off still has a wave and a cursor on it, so Space means what it means in every other
  // mode — "play what I am looking at" — instead of jumping to the mini-player. With
  // nothing repaired, what plays is the original.
  it('plays the original on this wave when Space is pressed with the repair off', async () => {
    render(section({ value: { mode: 'off', noise: 'off' } }))
    await act(async () => {
      expect(runKeyClaim('play')).toBe(true)
    })
    expect(elements.length).toBeGreaterThan(0)
    for (const el of elements) expect(el.src).toBe(mediaUrl('/in/track.wav'))
    act(() => loadPair())
    expect(play).toHaveBeenCalled()
    expect(window.api.declickPreview).not.toHaveBeenCalled()
  })

  it('plays the original from wherever the cursor was put with the repair off', async () => {
    render(section({ value: { mode: 'off', noise: 'off' } }))
    await screen.findByTestId('declick-playhead')
    const overlay = screen.getByTestId('declick-marks')
    stubWidth(overlay)
    pointerAt(overlay, 'pointerDown', 250)
    await act(async () => {
      runKeyClaim('play')
    })
    act(() => loadPair())
    expect(elements[1].currentTime).toBe(60)
  })

  it('pauses the original on a second Space with the repair off', async () => {
    render(section({ value: { mode: 'off', noise: 'off' } }))
    await act(async () => {
      runKeyClaim('play')
    })
    await act(async () => loadPair())
    await act(async () => {
      runKeyClaim('play')
    })
    expect(pause).toHaveBeenCalled()
  })

  // Picking a mode after listening in Off must not leave Space on the bare original: the
  // user would hear an unrepaired track while the section says Standard.
  it('stops playing the original once a repair mode is picked', async () => {
    const { rerender } = render(section({ value: { mode: 'off', noise: 'off' } }))
    await act(async () => {
      runKeyClaim('play')
    })
    await act(async () => loadPair())
    rerender(section({ value: { mode: 'standard', noise: 'off' } }))
    await act(async () => {
      runKeyClaim('play')
    })
    expect(window.api.declickPreview).toHaveBeenCalledWith('/in/track.wav', {
      mode: 'standard',
      noise: 'off',
    })
  })

  // A selection shows no wave, so there is nothing here for Space to play.
  it('leaves Space to the mini-player with the repair off on a selection', () => {
    render(section({ value: { mode: 'off', noise: 'off' }, selectedCount: 3 }))
    expect(runKeyClaim('play')).toBe(false)
  })

  // Space is play/pause everywhere in Surco, so it must work here too — but the SAME
  // press would otherwise also start the mini-player, and the user would end up with the
  // whole track blaring underneath the A/B they are trying to judge. The section claims
  // the key while it is open (see spaceClaim).
  it('claims Space for its own transport while it is open', async () => {
    await withPreview()
    act(() => loadPair())
    expect(runKeyClaim('play')).toBe(true)
    expect(play).toHaveBeenCalled()
  })

  it('pauses on a second Space rather than restarting', async () => {
    await withPreview()
    act(() => loadPair())
    // play() resolves a promise before `playing` flips, so the state has to settle before
    // the second press — otherwise the test would press Space at a component that still
    // believes it is stopped.
    await act(async () => {
      runKeyClaim('play')
    })
    play.mockClear()
    await act(async () => {
      runKeyClaim('play')
    })
    expect(pause).toHaveBeenCalled()
    expect(play).not.toHaveBeenCalled()
  })

  // If the claim outlived the section, Space would be dead for the mini-player forever
  // after — the key must go back the moment the section folds away.
  it('gives Space back when it closes', async () => {
    await withPreview()
    expect(runKeyClaim('play')).toBe(true)
    cleanup()
    expect(runKeyClaim('play')).toBe(false)
  })

  it('never claims Space while folded — the mini-player still owns it', () => {
    render(section({ value: { mode: 'standard', noise: 'off' }, open: false }))
    expect(runKeyClaim('play')).toBe(false)
  })

  // Placing the cursor is not the same gesture as auditioning: a click on the wave says
  // "start from here", and blasting audio at someone who was only aiming would be the
  // kind of surprise that makes people stop touching the wave at all.
  it('does not start playing just because the wave was clicked', async () => {
    await withPreview()
    const overlay = screen.getByTestId('declick-marks')
    stubWidth(overlay)
    pointerAt(overlay, 'pointerDown', 500)
    expect(play).not.toHaveBeenCalled()
    // ...and Play then starts from where the cursor was put, not from the top.
    act(() => loadPair())
    fireEvent.click(screen.getByTestId('declick-play'))
    expect(play).toHaveBeenCalled()
    expect(elements[1].currentTime).toBe(120)
  })

  it('scrubs while the pointer is dragged across the wave', async () => {
    await withPreview()
    const overlay = screen.getByTestId('declick-marks')
    stubWidth(overlay)
    overlay.setPointerCapture = vi.fn()
    overlay.hasPointerCapture = () => true
    pointerAt(overlay, 'pointerDown', 100)
    expect(elements[1].currentTime).toBe(24)
    pointerAt(overlay, 'pointerMove', 750)
    expect(elements[1].currentTime).toBe(180)
  })

  it('clamps a scrub that runs off either end of the wave', async () => {
    await withPreview()
    const overlay = screen.getByTestId('declick-marks')
    stubWidth(overlay)
    pointerAt(overlay, 'pointerDown', -40)
    expect(elements[1].currentTime).toBe(0)
    pointerAt(overlay, 'pointerDown', 1400)
    expect(elements[1].currentTime).toBe(240)
  })

  // The scrubbable strip was pointer-only: the marks are tabulable buttons, but the
  // ground between them had no tabIndex, no role, and no onKeyDown, so a keyboard user
  // could never place the cursor anywhere but on a click.
  it('exposes the playhead as an accessible slider', async () => {
    await withPreview()
    const strip = screen.getByTestId('declick-marks')
    expect(strip).toHaveAttribute('role', 'slider')
    expect(strip).toHaveAttribute('tabindex', '0')
  })

  // A slider's children are presentational to assistive tech, so the mark buttons nested
  // inside it vanished from the accessibility tree, and a control inside a control is
  // ambiguous about which one a press belongs to. The marks sit beside the slider instead.
  it('keeps the click marks out of the slider', async () => {
    await withPreview()
    const strip = screen.getByTestId('declick-marks')
    await waitFor(() => expect(screen.getAllByTestId('declick-mark')).toHaveLength(3))
    expect(within(strip).queryAllByRole('button')).toHaveLength(0)
  })

  it('moves the playhead by the fine step in either direction', async () => {
    await withPreview()
    const strip = screen.getByTestId('declick-marks')
    strip.focus()
    fireEvent.keyDown(strip, { key: 'ArrowRight' })
    expect(strip.getAttribute('aria-valuenow')).toBe('0.01')
    fireEvent.keyDown(strip, { key: 'ArrowLeft' })
    expect(strip.getAttribute('aria-valuenow')).toBe('0')
  })

  // A bare aria-valuenow is read as a unitless number; the value text says it is a time,
  // in the same seconds the click marks are named in.
  it('reads the playhead out as a time', async () => {
    await withPreview()
    const strip = screen.getByTestId('declick-marks')
    strip.focus()
    fireEvent.keyDown(strip, { key: 'ArrowRight', shiftKey: true })
    expect(strip).toHaveAttribute('aria-valuetext', '0.25 s')
  })

  it('moves the playhead by the coarse step when Shift is held', async () => {
    await withPreview()
    const strip = screen.getByTestId('declick-marks')
    strip.focus()
    fireEvent.keyDown(strip, { key: 'ArrowRight', shiftKey: true })
    expect(strip.getAttribute('aria-valuenow')).toBe('0.25')
  })

  it('clamps the keyboard scrub at the start of the track', async () => {
    await withPreview()
    const strip = screen.getByTestId('declick-marks')
    strip.focus()
    fireEvent.keyDown(strip, { key: 'ArrowLeft' })
    expect(strip.getAttribute('aria-valuenow')).toBe('0')
  })

  it('clamps the keyboard scrub at the end of the track', async () => {
    await withPreview()
    const overlay = screen.getByTestId('declick-marks')
    stubWidth(overlay)
    // Pointer-scrubs to the far edge of a 240 s track, same as the pointer clamp test.
    act(() => pointerAt(overlay, 'pointerDown', 1400))
    overlay.focus()
    fireEvent.keyDown(overlay, { key: 'ArrowRight' })
    expect(overlay.getAttribute('aria-valuenow')).toBe('240')
  })

  // Nothing to move a cursor along before the wave has a duration — pressing an arrow
  // key here must not call seek at all, not just clamp to zero. Checked against the
  // spy rather than aria-valuenow: the playhead already starts at 0, so a seek(0) that
  // should not have fired would render identically to no call ever happening.
  it('ignores the arrow keys before a duration is known', async () => {
    ;(window.api.waveform as ReturnType<typeof vi.fn>).mockResolvedValue({
      peaks: [],
      durationSec: 0,
    })
    render(section({ value: { mode: 'standard', noise: 'off' } }))
    const strip = await screen.findByTestId('declick-marks')
    strip.focus()
    fireEvent.keyDown(strip, { key: 'ArrowRight' })
    expect(seekSpy).not.toHaveBeenCalled()
  })

  // Caught in the real app, not here: the two elements buffer and schedule independently,
  // so play() on both does NOT start them together — measured ~450 ms apart. A drifted
  // A/B compares two different moments of the song while still *sounding* like a
  // comparison, which is the one failure this feature cannot afford.
  it('re-aligns the silent leg when it drifts out of sync with the audible one', async () => {
    await withPreview()
    // Play is disabled until both elements report their duration, so the pair has to be
    // loaded first — without it the click below lands on a disabled button and nothing
    // plays at all. This test passed anyway while the frame loop ran unconditionally.
    act(() => {
      loadPair()
    })
    // Playback first: the loop is armed when both play() promises settle, and play()
    // re-aligns the pair on its way in — so a gap staged before the click would be
    // closed by that re-align rather than by the loop this asserts on.
    await act(async () => {
      fireEvent.click(screen.getByTestId('declick-play'))
    })
    const [original, repaired] = elements
    // Now the drift opens mid-playback, which is the real failure: two elements that
    // started together and slid apart as they buffered.
    repaired.currentTime = 12
    original.currentTime = 11.55
    await act(async () => {
      await tick()
      await tick()
    })
    expect(original.currentTime).toBeCloseTo(12, 2)
  })

  it('leaves a leg that is merely a few milliseconds off alone, rather than stuttering it', async () => {
    // Correcting on every frame regardless would re-seek the audio it keeps smooth.
    await withPreview()
    // Loaded and actually playing, or the loop never runs and this passes for the
    // trivial reason that nothing touched the value at all.
    act(() => {
      loadPair()
    })
    await act(async () => {
      fireEvent.click(screen.getByTestId('declick-play'))
    })
    const [original, repaired] = elements
    repaired.currentTime = 12
    original.currentTime = 11.995
    await act(async () => {
      await tick()
      await tick()
    })
    expect(original.currentTime).toBe(11.995)
  })

  // Clicks last milliseconds — dragging a playhead onto one is hopeless, so a mark you
  // cannot jump to is decoration.
  it('seeks BOTH legs to the same instant when a mark is clicked', async () => {
    await withPreview()
    fireEvent.click(screen.getAllByTestId('declick-mark')[1])
    const [original, repaired] = elements
    expect(repaired.currentTime).toBe(20)
    expect(original.currentTime).toBe(20)
  })

  it('walks to the next click from wherever the playhead is', async () => {
    await withPreview()
    fireEvent.click(screen.getByTestId('declick-skip'))
    expect(elements[1].currentTime).toBe(10)
    fireEvent.click(screen.getByTestId('declick-skip'))
    expect(elements[1].currentTime).toBe(20)
  })

  it('offers no click-walking on a clean track', async () => {
    ;(window.api.clicks as ReturnType<typeof vi.fn>).mockResolvedValue({
      count: 0,
      marks: [],
      scannedSec: 240,
    })
    await withPreview()
    expect(screen.queryByTestId('declick-skip')).not.toBeInTheDocument()
  })

  // Without a way out, a press that has to wait would sound later, when the DJ has moved on.
  it('takes back a play that is waiting for the render', async () => {
    let answer: (out: { path: string } | null) => void = () => {}
    ;(window.api.declickPreview as ReturnType<typeof vi.fn>).mockReturnValue(
      new Promise((r) => {
        answer = r
      }),
    )
    render(section({ value: { mode: 'standard', noise: 'off' } }))
    const button = await screen.findByTestId('declick-render')
    await act(async () => fireEvent.click(button))
    expect(within(button).getByTestId('audition-stop')).toBeInTheDocument()
    expect(button).toHaveAccessibleName(i18n.t('common.cancel'))
    await act(async () => fireEvent.click(button))
    expect(within(button).queryByTestId('audition-stop')).not.toBeInTheDocument()
    await act(async () => answer({ path: '/tmp/repaired.wav' }))
    await act(async () => loadPair())
    expect(play).not.toHaveBeenCalled()
    // What was rendered meanwhile is not thrown away.
    await act(async () => fireEvent.click(screen.getByTestId('declick-play')))
    expect(play).toHaveBeenCalled()
    expect(window.api.declickPreview).toHaveBeenCalledTimes(1)
  })

  it('does not take the second press of a double click as a change of mind', async () => {
    ;(window.api.declickPreview as ReturnType<typeof vi.fn>).mockReturnValue(new Promise(() => {}))
    render(section({ value: { mode: 'standard', noise: 'off' } }))
    const button = await screen.findByTestId('declick-render')
    await act(async () => fireEvent.click(button, { detail: 1 }))
    await act(async () => fireEvent.click(button, { detail: 2 }))
    expect(within(button).getByTestId('audition-stop')).toBeInTheDocument()
  })

  // A preset change invalidates the audio: playing on would tell the user that Gentle
  // sounds exactly like Strong, which is the one lie this feature cannot afford.
  it('drops the rendered preview when the preset changes', async () => {
    const { rerender } = render(section({ value: { mode: 'standard', noise: 'off' } }))
    await act(async () => {
      fireEvent.click(await screen.findByTestId('declick-render'))
    })
    expect(await screen.findByTestId('declick-ab')).toBeInTheDocument()
    ;(window.api.declickPreview as ReturnType<typeof vi.fn>).mockReturnValue(new Promise(() => {}))
    rerender(section({ value: { mode: 'strong', noise: 'off' } }))
    await waitFor(() => expect(screen.queryByTestId('declick-ab')).not.toBeInTheDocument())
    expect(window.api.cancelDeclickPreview).toHaveBeenCalled()
    expect(screen.getByTestId('declick-render')).toBeInTheDocument()
  })

  // A change of setting kills the render and main answers the dead one with no audio. That is
  // the end it was given, not a failure: reporting it as one told them the repair had broken.
  it('does not report a render the change of setting killed as failed', async () => {
    const answers: ((out: { path: string } | null) => void)[] = []
    ;(window.api.declickPreview as ReturnType<typeof vi.fn>).mockImplementation(
      () =>
        new Promise((r) => {
          answers.push(r)
        }),
    )
    const { rerender } = render(section({ value: { mode: 'standard', noise: 'off' } }))
    await act(async () => {
      fireEvent.click(await screen.findByTestId('declick-render'))
    })
    rerender(section({ value: { mode: 'strong', noise: 'off' } }))
    await act(async () => answers[0](null))
    expect(screen.queryByTestId('declick-failed')).not.toBeInTheDocument()
    expect(
      within(screen.getByTestId('declick-listen')).getByTestId('audition-progress'),
    ).toBeInTheDocument()
  })

  // Standard is rendering, the user switches to Strong and renders again. The Standard
  // render landing late must not take the place of Strong's: the A/B would play Standard
  // under the Strong dials, the one lie this preview cannot tell.
  it('keeps the current preset audio when an older render lands late', async () => {
    const answers: ((out: { path: string } | null) => void)[] = []
    ;(window.api.declickPreview as ReturnType<typeof vi.fn>).mockImplementation(
      () =>
        new Promise((r) => {
          answers.push(r)
        }),
    )
    const { rerender } = render(section({ value: { mode: 'standard', noise: 'off' } }))
    await act(async () => {
      fireEvent.click(await screen.findByTestId('declick-render'))
    })
    rerender(section({ value: { mode: 'strong', noise: 'off' } }))
    await act(async () => {
      fireEvent.click(await screen.findByTestId('declick-render'))
    })
    await act(async () => answers[1]({ path: '/tmp/strong.wav' }))
    await act(async () => answers[0]({ path: '/tmp/standard.wav' }))
    expect(elements.some((el) => el.src.includes('standard.wav'))).toBe(false)
    expect(elements.some((el) => el.src.includes('strong.wav'))).toBe(true)
  })

  it('surfaces a failed render instead of staying silent', async () => {
    ;(window.api.declickPreview as ReturnType<typeof vi.fn>).mockResolvedValue(null)
    render(section({ value: { mode: 'standard', noise: 'off' } }))
    await act(async () => {
      fireEvent.click(await screen.findByTestId('declick-render'))
    })
    expect(screen.getByTestId('declick-failed')).toBeInTheDocument()
  })
})

// A track zoomed to ×2: the scroller shows half of a strip twice its width, so the view
// is exactly the first or second half depending on where it has been scrolled.
async function zoomedIn(): Promise<{ scroller: HTMLElement; overlay: HTMLElement }> {
  await withPreview()
  fireEvent.click(screen.getByTestId('waveform-zoom-in'))
  const scroller = screen.getByTestId('waveform-scroller')
  Object.defineProperty(scroller, 'clientWidth', { value: 1000, configurable: true })
  Object.defineProperty(scroller, 'scrollWidth', { value: 2000, configurable: true })
  fireEvent.scroll(scroller)
  await act(tick)
  const overlay = screen.getByTestId('declick-marks')
  stubWidth(overlay, 2000)
  overlay.setPointerCapture = vi.fn()
  overlay.hasPointerCapture = () => true
  return { scroller, overlay }
}

// The report: zoomed in, the wave had no scrollbar and every drag moved the playhead, so
// with a mouse there was no way to reach the rest of the track at all.
describe('DeclickSection zoomed navigation', () => {
  it('pans the zoomed wave when it is dragged, leaving the playhead where it was', async () => {
    const { scroller, overlay } = await zoomedIn()
    scroller.scrollLeft = 500
    pointerAt(overlay, 'pointerDown', 400)
    pointerAt(overlay, 'pointerMove', 300)
    expect(scroller.scrollLeft).toBe(600)
    pointerAt(overlay, 'pointerUp', 300)
    expect(seekSpy).not.toHaveBeenCalled()
  })

  // Grabbing the wave must not cost the other gesture: aiming the cursor at a passage
  // is still a plain click, zoom or not.
  it('still places the playhead on a click that does not drag', async () => {
    const { overlay } = await zoomedIn()
    pointerAt(overlay, 'pointerDown', 250)
    pointerAt(overlay, 'pointerMove', 252)
    pointerAt(overlay, 'pointerUp', 252)
    expect(elements[1].currentTime).toBe(30)
  })

  it('shows the whole-track overview only while zoomed', async () => {
    await withPreview()
    expect(screen.queryByTestId('declick-overview')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('waveform-zoom-in'))
    expect(screen.getByTestId('declick-overview')).toBeInTheDocument()
  })

  it('centres the view on the spot clicked in the overview', async () => {
    const { scroller } = await zoomedIn()
    const overview = screen.getByTestId('declick-overview')
    stubWidth(overview)
    overview.setPointerCapture = vi.fn()
    pointerAt(overview, 'pointerDown', 600)
    expect(scroller.scrollLeft).toBeCloseTo(700)
  })

  it('drags the view along with the overview window', async () => {
    const { scroller } = await zoomedIn()
    const overview = screen.getByTestId('declick-overview')
    stubWidth(overview)
    overview.setPointerCapture = vi.fn()
    overview.hasPointerCapture = () => true
    pointerAt(screen.getByTestId('declick-overview-window'), 'pointerDown', 100)
    pointerAt(overview, 'pointerMove', 300)
    expect(scroller.scrollLeft).toBeCloseTo(400)
  })

  it('never scrolls the view past the end of the track', async () => {
    const { scroller } = await zoomedIn()
    const overview = screen.getByTestId('declick-overview')
    stubWidth(overview)
    overview.setPointerCapture = vi.fn()
    pointerAt(overview, 'pointerDown', 990)
    expect(scroller.scrollLeft).toBe(1000)
  })

  // Walking to a click the view does not show would move a cursor nobody can see.
  it('brings a click it walks to into view', async () => {
    ;(window.api.clicks as ReturnType<typeof vi.fn>).mockResolvedValue({
      count: 2,
      marks: [10, 200],
      scannedSec: 240,
    })
    const { scroller } = await zoomedIn()
    fireEvent.click(screen.getByTestId('declick-skip'))
    expect(scroller.scrollLeft).toBe(0)
    fireEvent.click(screen.getByTestId('declick-skip'))
    expect(scroller.scrollLeft).toBe(1000)
  })

  // A walk is an explicit ask to see that click, so it overrides a view the user had
  // dragged away from the playhead — unlike playback, which leaves that view alone.
  it('brings the click into view even after the user panned away from the playhead', async () => {
    const { scroller, overlay } = await zoomedIn()
    pointerAt(overlay, 'pointerDown', 900)
    pointerAt(overlay, 'pointerMove', 100)
    pointerAt(overlay, 'pointerUp', 100)
    fireEvent.click(screen.getByTestId('declick-skip'))
    expect(scroller.scrollLeft).toBe(0)
  })

  it('follows the playhead when playback runs off the edge of the view', async () => {
    const { scroller } = await zoomedIn()
    act(() => {
      elements[1].currentTime = 130
      elements[1].ontimeupdate?.()
    })
    expect(scroller.scrollLeft).toBeGreaterThan(800)
    expect(scroller.scrollLeft).toBeLessThan(1083)
  })

  // Following must never fight the hand: someone who dragged away to look at another
  // passage while it plays is not asking to be yanked back on every timeupdate.
  it('leaves a view the user panned away from the playhead alone', async () => {
    const { scroller, overlay } = await zoomedIn()
    pointerAt(overlay, 'pointerDown', 900)
    pointerAt(overlay, 'pointerMove', 100)
    pointerAt(overlay, 'pointerUp', 100)
    expect(scroller.scrollLeft).toBe(800)
    act(() => {
      elements[1].currentTime = 5
      elements[1].ontimeupdate?.()
    })
    expect(scroller.scrollLeft).toBe(800)
  })
})

// Panned with a mouse, the wave stopped dead the moment the button came up, where a trackpad
// carries the view on. A flick now coasts on at the speed it was let go with and slows to a
// rest, and grabbing the wave again stops it where it is.
describe('DeclickSection zoomed pan momentum', () => {
  afterEach(() => vi.useRealTimers())

  async function zoomedWithClock(): Promise<{ scroller: HTMLElement; overlay: HTMLElement }> {
    const zoomed = await zoomedIn()
    vi.useFakeTimers({ toFake: ['performance', 'requestAnimationFrame', 'cancelAnimationFrame'] })
    return zoomed
  }

  async function flick(overlay: HTMLElement, holdBeforeRelease = 0): Promise<void> {
    pointerAt(overlay, 'pointerDown', 900)
    for (const x of [860, 820, 780]) {
      vi.advanceTimersByTime(16)
      pointerAt(overlay, 'pointerMove', x)
    }
    vi.advanceTimersByTime(holdBeforeRelease)
    pointerAt(overlay, 'pointerUp', 780)
  }

  it('carries the view on after a flick and brings it to rest', async () => {
    const { scroller, overlay } = await zoomedWithClock()
    scroller.scrollLeft = 0
    await flick(overlay)
    const released = scroller.scrollLeft
    act(() => vi.advanceTimersByTime(300))
    const coasting = scroller.scrollLeft
    expect(coasting).toBeGreaterThan(released)
    act(() => vi.advanceTimersByTime(3000))
    const rest = scroller.scrollLeft
    act(() => vi.advanceTimersByTime(1000))
    expect(scroller.scrollLeft).toBe(rest)
    expect(rest).toBeGreaterThan(coasting)
    expect(rest).toBeLessThanOrEqual(1000)
  })

  it('stays where the hand left it when the hand held still before letting go', async () => {
    const { scroller, overlay } = await zoomedWithClock()
    scroller.scrollLeft = 0
    await flick(overlay, 200)
    const released = scroller.scrollLeft
    act(() => vi.advanceTimersByTime(1000))
    expect(scroller.scrollLeft).toBe(released)
  })

  it('stops where it is when the wave is grabbed mid-coast', async () => {
    const { scroller, overlay } = await zoomedWithClock()
    scroller.scrollLeft = 0
    await flick(overlay)
    act(() => vi.advanceTimersByTime(100))
    pointerAt(overlay, 'pointerDown', 500)
    const grabbed = scroller.scrollLeft
    act(() => vi.advanceTimersByTime(1000))
    expect(scroller.scrollLeft).toBe(grabbed)
  })
  // The overview, the wheel and a walk to a click move the same view; the coast must not drag
  // it back toward where the flick was heading.
  it('gives way to anything else that moves the view mid-coast', async () => {
    const { scroller, overlay } = await zoomedWithClock()
    scroller.scrollLeft = 0
    await flick(overlay)
    act(() => vi.advanceTimersByTime(100))
    scroller.scrollLeft = 100
    act(() => vi.advanceTimersByTime(1000))
    expect(scroller.scrollLeft).toBe(100)
  })
})

const answerClicks = (marks: number[]): void => {
  ;(window.api.clicks as ReturnType<typeof vi.fn>).mockResolvedValue({
    count: marks.length,
    marks,
    scannedSec: 240,
  })
}

const follows = (a: HTMLElement, b: HTMLElement): boolean =>
  (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0

describe('DeclickSection finding', () => {
  it('says how many clicks there are and where, when they sit together', async () => {
    answerClicks([200, 202, 224])
    render(section())
    await waitFor(() =>
      expect(screen.getByTestId('declick-finding')).toHaveTextContent(
        'About 3 clicks, all near 3:20.',
      ),
    )
  })

  // Japanese has one plural form, so a plural key alone would say "about 1".
  it('counts a single click without rounding it, in any language', () => {
    for (const lng of ['ca', 'de', 'en', 'es', 'fr', 'it', 'ja', 'pt-BR'])
      expect(i18n.t('declick.finding.single', { lng, time: '4:20' }), lng).not.toMatch(
        /about|unos|uns|rund|environ|circa|cerca de 1|約/i,
      )
  })

  it('says a single click is one', async () => {
    answerClicks([42])
    render(section())
    await waitFor(() =>
      expect(screen.getByTestId('declick-finding')).toHaveTextContent('One click near 0:42.'),
    )
    expect(screen.getByTestId('declick-hear')).toHaveTextContent('Hear the click')
  })

  it('keeps to one phrase however many clicks run through the track', async () => {
    answerClicks(Array.from({ length: 640 }, (_, i) => i / 3))
    render(section())
    await waitFor(() =>
      expect(screen.getByTestId('declick-finding')).toHaveTextContent(
        'About 640 clicks spread across the track.',
      ),
    )
  })

  // The room is there from the start, so the scan landing does not push the wave down.
  it('is empty while the clicks are being read, with its room already kept', async () => {
    ;(window.api.clicks as ReturnType<typeof vi.fn>).mockReturnValue(new Promise(() => {}))
    render(section())
    await screen.findByTestId('declick-playhead')
    expect(screen.getByTestId('declick-finding')).toBeEmptyDOMElement()
    expect(screen.getAllByTestId('declick-finding-sizer').length).toBeGreaterThan(0)
    expect(screen.queryByTestId('declick-hear')).not.toBeInTheDocument()
  })

  // Measured over 10,808 tracks: neither the count nor the spread tells dust from music.
  it('never says what the clicks are nor suggests repairing them, in any language', async () => {
    for (const lng of ['ca', 'de', 'en', 'es', 'fr', 'it', 'ja', 'pt-BR']) {
      const said = ['none', 'single', 'together', 'spread', 'hear']
        .map((k) => i18n.t(`declick.finding.${k}`, { lng, count: 9, time: '4:20' }))
        .join(' ')
      expect(said, lng).not.toMatch(
        /dust|music|repair|polvo|música|repara|pols|staub|musik|reparier|poussière|musique|répar|polvere|musica|ripar|poeira|repar|ほこり|音楽|修復/i,
      )
    }
  })

  it('plays the original from the first click with nothing to repair', async () => {
    render(section())
    await act(async () => fireEvent.click(await screen.findByTestId('declick-hear')))
    expect(seekSpy).toHaveBeenLastCalledWith(10)
    for (const el of elements) expect(el.src).toBe(mediaUrl('/in/track.wav'))
    await act(async () => loadPair())
    expect(elements[1].currentTime).toBe(10)
    expect(play).toHaveBeenCalled()
    expect(window.api.declickPreview).not.toHaveBeenCalled()
  })

  // The clicks are only in the original, so hearing them waits for no render, and the row
  // says which version is sounding.
  it('plays the original at once with a mode picked and nothing rendered', async () => {
    render(section({ value: { mode: 'standard', noise: 'off' } }))
    await act(async () => fireEvent.click(await screen.findByTestId('declick-hear')))
    await act(async () => loadPair())
    expect(play).toHaveBeenCalled()
    expect(window.api.declickPreview).not.toHaveBeenCalled()
    expect(screen.getByTestId('declick-ab-state')).toHaveTextContent('original')
  })

  it('switches a rendered preview to the original, where the clicks are', async () => {
    await withPreview()
    await act(async () => loadPair())
    await act(async () => fireEvent.click(screen.getByTestId('declick-hear')))
    const [original, repaired] = elements
    expect(original.volume).toBe(1)
    expect(repaired.volume).toBe(0)
    expect(original.currentTime).toBe(10)
  })
})

describe('DeclickSection layout', () => {
  it('puts the finding, the wave, the listening row and the ladders in that order', async () => {
    render(section())
    await screen.findByTestId('declick-hear')
    const order = ['declick-finding', 'declick-marks', 'declick-listen', 'declick-mode-off'].map(
      (id) => screen.getByTestId(id),
    )
    order.push(screen.getByTestId('declick-noise-off'))
    for (let i = 1; i < order.length; i++) expect(follows(order[i - 1], order[i])).toBe(true)
  })

  // Everything that comes and goes sits under the ladders, where it cannot push the wave.
  it('puts every notice after the ladders', async () => {
    ;(window.api.declickPreview as ReturnType<typeof vi.fn>).mockResolvedValue(null)
    ;(window.api.clicks as ReturnType<typeof vi.fn>).mockResolvedValue({
      count: 1,
      marks: [1],
      scannedSec: 120,
    })
    render(section({ value: { mode: 'standard', noise: 'off' }, format: 'alac' }))
    await act(async () => fireEvent.click(await screen.findByTestId('declick-render')))
    const last = screen.getByTestId('declick-noise-off')
    for (const id of ['declick-unscanned', 'declick-failed', 'declick-cue-warning'])
      expect(follows(last, await screen.findByTestId(id))).toBe(true)
  })

  // What holds the wave and everything under it still: the same four blocks in every state,
  // two of them with one exact height that their content lives inside of.
  it('keeps the same blocks through idle, render, failure, preview and zoom', async () => {
    let answer: (out: { path: string } | null) => void = () => {}
    ;(window.api.declickPreview as ReturnType<typeof vi.fn>).mockImplementation(
      () =>
        new Promise((r) => {
          answer = r
        }),
    )
    const { rerender } = render(section())
    await screen.findByTestId('declick-playhead')
    const row = screen.getByTestId('declick-listen')
    const slot = screen.getByTestId('declick-overview-slot')
    const blocks = [...(row.parentElement?.children ?? [])]
    const rowClass = row.className
    const slotClass = slot.className
    for (const el of [row, slot]) {
      expect([...el.classList].some((c) => /^h-[\d.]+$/.test(c))).toBe(true)
      expect([...el.classList].some((c) => /^(min|max)-h-/.test(c))).toBe(false)
    }
    const still = (): void => {
      expect([...(row.parentElement?.children ?? [])]).toEqual(blocks)
      expect(row.className).toBe(rowClass)
      expect(slot.className).toBe(slotClass)
    }
    await act(async () => fireEvent.click(screen.getByTestId('declick-play')))
    act(() => elements[0].onerror?.())
    expect(screen.getByTestId('declick-load-failed')).toBeInTheDocument()
    still()
    const words = row.children[1]
    rerender(section({ value: { mode: 'standard', noise: 'off' } }))
    still()
    await act(async () => fireEvent.click(screen.getByTestId('declick-render')))
    expect(row.children[1]).toBe(words)
    for (const id of ['audition-progress', 'declick-ab-state', 'waveform-zoom-in'])
      expect(within(row).getByTestId(id)).toBeInTheDocument()
    still()
    await act(async () => answer(null))
    expect(screen.getByTestId('declick-failed')).toBeInTheDocument()
    still()
    await act(async () => fireEvent.click(screen.getByTestId('declick-render')))
    await act(async () => answer({ path: '/tmp/repaired.wav' }))
    expect(within(row).getByTestId('declick-ab')).toBeInTheDocument()
    still()
    fireEvent.click(screen.getByTestId('waveform-zoom-in'))
    expect(within(slot).getByTestId('declick-overview')).toBeInTheDocument()
    still()
  })

  // Hearing the repair is what the section is for, and a bare icon read as one more tool.
  it('gives play the ring of the buttons that sound a wave', async () => {
    render(section())
    await screen.findByTestId('declick-playhead')
    expect(screen.getByTestId('declick-play')).toHaveClass('rounded-full', 'h-9', 'w-9')
  })

  // Two versions with words of different length share the switch: its place is that of the
  // longer one, so pressing it does not walk the controls beside it along.
  it('reserves the room of both versions in the switch', async () => {
    await withPreview()
    const sizers = screen.getAllByTestId('declick-ab-sizer').map((el) => el.textContent)
    expect(sizers).toEqual([i18n.t('declick.hearingRepaired'), i18n.t('declick.hearingOriginal')])
  })

  // The zoom buttons are under the overview: were its room not kept, the first press would
  // move the button away from the pointer.
  it('keeps the room of the overview while the wave is not zoomed', async () => {
    render(section())
    const slot = await screen.findByTestId('declick-overview-slot')
    expect(slot).toBeEmptyDOMElement()
    await screen.findByTestId('declick-playhead')
    fireEvent.click(screen.getByTestId('waveform-zoom-in'))
    expect(within(slot).getByTestId('declick-overview')).toBeInTheDocument()
  })

  it('keeps the room of the notices a pick brings', () => {
    render(section({ format: 'alac' }))
    const kept = screen.getAllByTestId('declick-notice-sizer').map((el) => el.textContent)
    expect(kept).toEqual([
      i18n.t('declick.loadFailed'),
      i18n.t('declick.previewFailed'),
      i18n.t('declick.cueWarning'),
    ])
  })
})

describe('DeclickSection marks', () => {
  it('turns the marks into repaired notches only while a click mode is on', async () => {
    const { rerender } = render(section())
    const marks = await screen.findAllByTestId('declick-mark')
    expect(marks[0]).not.toHaveAttribute('data-repaired')
    rerender(section({ value: { mode: 'off', noise: 'strong' } }))
    expect(screen.getAllByTestId('declick-mark')[0]).not.toHaveAttribute('data-repaired')
    rerender(section({ value: { mode: 'soft', noise: 'off' } }))
    for (const m of screen.getAllByTestId('declick-mark'))
      expect(m).toHaveAttribute('data-repaired', 'true')
  })

  // Between its notches a mark draws nothing, and a press on what looks like bare wave has to
  // place the cursor, not start the audio.
  it('takes the pointer only on the notches while a click mode is on', async () => {
    render(section({ value: { mode: 'soft', noise: 'off' } }))
    const [mark] = await screen.findAllByTestId('declick-mark')
    expect(mark).toHaveClass('pointer-events-none')
    const notches = within(mark).getAllByTestId('declick-notch')
    expect(notches).toHaveLength(2)
    for (const notch of notches) expect(notch).toHaveClass('pointer-events-auto')
    await act(async () => fireEvent.click(notches[0]))
    expect(seekSpy).toHaveBeenLastCalledWith(10)
  })

  // The area that takes the pointer is wider than the notch drawn, so on a dusty side those of
  // two neighbours overlap and the one painted last would take every press between them.
  it('plays the mark nearest to the press when two notches overlap', async () => {
    answerClicks([10, 11])
    render(section({ value: { mode: 'soft', noise: 'off' } }))
    const marks = await screen.findAllByTestId('declick-mark')
    stubWidth(screen.getByTestId('declick-mark-layer'), 960)
    const last = within(marks[1]).getAllByTestId('declick-notch')[0]
    await act(async () => fireEvent.click(last, { clientX: 41, detail: 1 }))
    expect(seekSpy).toHaveBeenLastCalledWith(10)
    await act(async () => fireEvent.click(last, { clientX: 43, detail: 1 }))
    expect(seekSpy).toHaveBeenLastCalledWith(11)
  })

  it('plays the focused mark from the keyboard, which has no position', async () => {
    answerClicks([10, 11])
    render(section({ value: { mode: 'soft', noise: 'off' } }))
    const marks = await screen.findAllByTestId('declick-mark')
    stubWidth(screen.getByTestId('declick-mark-layer'), 960)
    await act(async () => fireEvent.click(marks[1], { clientX: 0, detail: 0 }))
    expect(seekSpy).toHaveBeenLastCalledWith(11)
  })

  // A mark is there to be heard: with nothing loaded yet it used to move only the cursor.
  it('plays from a mark with nothing loaded yet', async () => {
    render(section())
    const marks = await screen.findAllByTestId('declick-mark')
    await act(async () => fireEvent.click(marks[1]))
    await act(async () => loadPair())
    expect(elements[1].currentTime).toBe(20)
    expect(play).toHaveBeenCalled()
  })
})

describe('DeclickSection listening row', () => {
  it('plays the original from the row with nothing to repair', async () => {
    render(section())
    await act(async () => fireEvent.click(screen.getByTestId('declick-play')))
    await act(async () => loadPair())
    expect(play).toHaveBeenCalled()
    expect(window.api.declickPreview).not.toHaveBeenCalled()
  })

  // Pressing play and getting a play button back after the wait would look like nothing
  // happened.
  it('plays the repaired track once the render it asked for is ready', async () => {
    await withPreview()
    expect(play).not.toHaveBeenCalled()
    await act(async () => loadPair())
    expect(play).toHaveBeenCalled()
  })

  // A render takes long enough to fold the section and move on; sound out of a section
  // nobody has open would come from nowhere.
  it('does not start by itself if the section was folded during the render', async () => {
    let answer: (out: { path: string } | null) => void = () => {}
    ;(window.api.declickPreview as ReturnType<typeof vi.fn>).mockReturnValue(
      new Promise((r) => {
        answer = r
      }),
    )
    const value = { mode: 'standard', noise: 'off' } as const
    const { rerender } = render(section({ value }))
    await act(async () => fireEvent.click(await screen.findByTestId('declick-render')))
    rerender(section({ value, open: false }))
    await act(async () => answer({ path: '/tmp/repaired.wav' }))
    await act(async () => loadPair())
    expect(play).not.toHaveBeenCalled()
  })

  it('goes from the original to the repaired version by rendering it, and plays on', async () => {
    render(section({ value: { mode: 'standard', noise: 'off' } }))
    await act(async () => fireEvent.click(await screen.findByTestId('declick-hear')))
    await act(async () => loadPair())
    play.mockClear()
    await act(async () => fireEvent.click(screen.getByTestId('declick-ab')))
    expect(window.api.declickPreview).toHaveBeenCalledTimes(1)
    const repaired = elements.slice(-1)[0]
    expect(repaired.src).toContain(encodeURIComponent('/tmp/repaired.wav'))
    await act(async () => loadPair())
    expect(repaired.currentTime).toBe(10)
    expect(play).toHaveBeenCalled()
    expect(screen.getByTestId('declick-ab-state')).toHaveTextContent('repaired')
  })

  // The answer to the old mode's render must not turn up as the new mode's.
  it('renders the new mode after a change mid-render, and drops the old answer', async () => {
    const answers: ((out: { path: string } | null) => void)[] = []
    ;(window.api.declickPreview as ReturnType<typeof vi.fn>).mockImplementation(
      () =>
        new Promise((r) => {
          answers.push(r)
        }),
    )
    const { rerender } = render(section({ value: { mode: 'standard', noise: 'off' } }))
    await act(async () => fireEvent.click(await screen.findByTestId('declick-render')))
    rerender(section({ value: { mode: 'strong', noise: 'off' } }))
    expect(window.api.declickPreview).toHaveBeenLastCalledWith('/in/track.wav', {
      mode: 'strong',
      noise: 'off',
    })
    await act(async () => answers[0]({ path: '/tmp/standard.wav' }))
    expect(screen.queryByTestId('declick-ab')).not.toBeInTheDocument()
    expect(screen.getByTestId('declick-render')).toBeInTheDocument()
    expect(elements).toHaveLength(0)
  })

  const pendingRender = (): ((out: { path: string } | null) => void) => {
    let answer: (out: { path: string } | null) => void = () => {}
    ;(window.api.declickPreview as ReturnType<typeof vi.fn>).mockReturnValue(
      new Promise((r) => {
        answer = r
      }),
    )
    return (out) => answer(out)
  }

  // The original may be sounding while the repair renders; it needs a pause on screen.
  it('keeps play and pause at hand during a render while the original is loaded', async () => {
    pendingRender()
    render(section({ value: { mode: 'standard', noise: 'off' } }))
    await act(async () => fireEvent.click(await screen.findByTestId('declick-hear')))
    await act(async () => loadPair())
    await act(async () => fireEvent.click(screen.getByTestId('declick-ab')))
    const row = screen.getByTestId('declick-listen')
    expect(within(row).getByTestId('audition-progress')).toBeInTheDocument()
    pause.mockClear()
    const button = within(row).getByTestId('declick-play')
    expect(button).toHaveAccessibleName(i18n.t('declick.pause'))
    await act(async () => fireEvent.click(button))
    expect(pause).toHaveBeenCalled()
    expect(button).toHaveAccessibleName(i18n.t('declick.play'))
  })

  it('keeps the focus on play from the press that starts a render to its end', async () => {
    const answer = pendingRender()
    render(section({ value: { mode: 'standard', noise: 'off' } }))
    const button = await screen.findByTestId('declick-render')
    button.focus()
    await act(async () => fireEvent.click(button))
    expect(document.activeElement).toBe(button)
    fireEvent.click(button)
    expect(window.api.declickPreview).toHaveBeenCalledTimes(1)
    await act(async () => answer({ path: '/tmp/repaired.wav' }))
    expect(document.activeElement).toBe(screen.getByTestId('declick-play'))
  })

  it('keeps the switch in place through the render it asks for', async () => {
    const answer = pendingRender()
    render(section({ value: { mode: 'standard', noise: 'off' } }))
    await act(async () => fireEvent.click(await screen.findByTestId('declick-hear')))
    await act(async () => loadPair())
    const ab = screen.getByTestId('declick-ab')
    ab.focus()
    await act(async () => fireEvent.click(ab))
    expect(document.activeElement).toBe(ab)
    await act(async () => answer({ path: '/tmp/repaired.wav' }))
    expect(document.activeElement).toBe(screen.getByTestId('declick-ab'))
  })

  it('takes back the switch with a second press, and leaves the original playing', async () => {
    const answer = pendingRender()
    render(section({ value: { mode: 'standard', noise: 'off' } }))
    await act(async () => fireEvent.click(await screen.findByTestId('declick-hear')))
    await act(async () => loadPair())
    await act(async () => fireEvent.click(screen.getByTestId('declick-ab')))
    await act(async () => fireEvent.click(screen.getByTestId('declick-ab')))
    pause.mockClear()
    await act(async () => answer({ path: '/tmp/repaired.wav' }))
    expect(pause).not.toHaveBeenCalled()
    expect(elements).toHaveLength(2)
    expect(screen.getByTestId('declick-ab-state')).toHaveTextContent('original')
  })

  // Waiting for the render only once play is pressed made every change of setting a wait.
  describe('rendering ahead of the play', () => {
    const off = { mode: 'off', noise: 'off' } as const
    const soft = { mode: 'soft', noise: 'off' } as const

    it('renders as soon as the setting changes, so play has it at once', async () => {
      const { rerender } = render(section({ value: off }))
      await screen.findByTestId('declick-playhead')
      await act(async () => rerender(section({ value: soft })))
      expect(window.api.declickPreview).toHaveBeenCalledWith('/in/track.wav', soft)
      await act(async () => loadPair())
      expect(play).not.toHaveBeenCalled()
      const button = screen.getByTestId('declick-play')
      expect(button).not.toHaveAttribute('aria-disabled')
      fireEvent.click(button)
      expect(play).toHaveBeenCalled()
      expect(window.api.declickPreview).toHaveBeenCalledTimes(1)
    })

    it('shows how far it got round a play that can be pressed', async () => {
      pendingRender()
      const { rerender } = render(section({ value: off }))
      await screen.findByTestId('declick-playhead')
      await act(async () => rerender(section({ value: soft })))
      const report = (window.api.onDeclickPreviewProgress as ReturnType<typeof vi.fn>).mock
        .calls[0][0]
      act(() => report(0.42))
      const button = screen.getByTestId('declick-render')
      expect(
        within(button).getByTestId('audition-progress').style.getPropertyValue('--progress'),
      ).toBe('0.42')
      expect(button).not.toHaveAttribute('aria-disabled')
      expect(within(button).queryByTestId('audition-stop')).not.toBeInTheDocument()
    })

    it('plays when it lands if play was pressed meanwhile, without rendering twice', async () => {
      const answer = pendingRender()
      const { rerender } = render(section({ value: off }))
      await screen.findByTestId('declick-playhead')
      await act(async () => rerender(section({ value: soft })))
      await act(async () => fireEvent.click(screen.getByTestId('declick-render')))
      await act(async () => answer({ path: '/tmp/repaired.wav' }))
      await act(async () => loadPair())
      expect(play).toHaveBeenCalled()
      expect(window.api.declickPreview).toHaveBeenCalledTimes(1)
    })

    // The file it rendered takes a moment to open; a press in that moment must not be lost.
    it('plays a press made while the audio it rendered is still opening', async () => {
      const { rerender } = render(section({ value: off }))
      await screen.findByTestId('declick-playhead')
      await act(async () => rerender(section({ value: soft })))
      const button = screen.getByTestId('declick-play')
      expect(within(button).queryByTestId('audition-waiting')).not.toBeInTheDocument()
      await act(async () => fireEvent.click(button))
      expect(within(button).getByTestId('audition-waiting')).toBeInTheDocument()
      expect(play).not.toHaveBeenCalled()
      await act(async () => loadPair())
      expect(play).toHaveBeenCalled()
    })

    // Swapping the pair in would cut what the DJ is listening to.
    it('leaves the original playing when it lands, and has it ready for the switch', async () => {
      const answer = pendingRender()
      const { rerender } = render(section({ value: off }))
      await screen.findByTestId('declick-playhead')
      await act(async () => rerender(section({ value: soft })))
      await act(async () => fireEvent.click(screen.getByTestId('declick-hear')))
      await act(async () => loadPair())
      pause.mockClear()
      await act(async () => answer({ path: '/tmp/repaired.wav' }))
      expect(pause).not.toHaveBeenCalled()
      expect(elements).toHaveLength(2)
      play.mockClear()
      await act(async () => fireEvent.click(screen.getByTestId('declick-ab')))
      await act(async () => loadPair())
      expect(elements.at(-1)?.src).toContain(encodeURIComponent('/tmp/repaired.wav'))
      expect(play).toHaveBeenCalled()
      expect(window.api.declickPreview).toHaveBeenCalledTimes(1)
    })

    // On Windows an open file blocks the rename that ends a conversion, and this render starts
    // without anybody asking.
    it('lets go of the file for a conversion, and renders again when play asks', async () => {
      pendingRender()
      const { rerender } = render(section({ value: off }))
      await screen.findByTestId('declick-playhead')
      await act(async () => rerender(section({ value: soft })))
      ;(window.api.cancelDeclickPreview as ReturnType<typeof vi.fn>).mockClear()
      act(() => {
        expect(stopAuditionsOf('/in/track.wav')).toBe(true)
      })
      expect(window.api.cancelDeclickPreview).toHaveBeenCalled()
      const button = screen.getByTestId('declick-render')
      expect(within(button).queryByTestId('audition-progress')).not.toBeInTheDocument()
      await act(async () => fireEvent.click(button))
      expect(window.api.declickPreview).toHaveBeenCalledTimes(2)
    })

    // A repair left on would otherwise render every track the DJ walks past.
    it('renders nothing on opening nor on moving to another track', async () => {
      const { rerender } = render(section({ value: soft }))
      await screen.findByTestId('declick-playhead')
      await act(async () =>
        rerender(section({ value: { mode: 'strong', noise: 'off' }, inputPath: '/in/next.wav' })),
      )
      expect(window.api.declickPreview).not.toHaveBeenCalled()
    })

    it('renders nothing for a folded section or a selection', async () => {
      const { rerender } = render(section({ value: off, open: false }))
      await act(async () => rerender(section({ value: soft, open: false })))
      await act(async () => rerender(section({ value: soft, selectedCount: 3 })))
      await act(async () => rerender(section({ value: off, selectedCount: 3 })))
      await act(async () => rerender(section({ value: soft, selectedCount: 3 })))
      expect(window.api.declickPreview).not.toHaveBeenCalled()
    })
  })

  it('says the audio would not load and lets play try again', async () => {
    render(section())
    await act(async () => fireEvent.click(screen.getByTestId('declick-play')))
    const button = screen.getByTestId('declick-play')
    expect(button).toHaveAttribute('aria-disabled', 'true')
    act(() => elements[0].onerror?.())
    expect(button).not.toHaveAttribute('aria-disabled')
    expect(screen.getByTestId('declick-load-failed')).toHaveTextContent(
      i18n.t('declick.loadFailed'),
    )
    play.mockClear()
    await act(async () => fireEvent.click(button))
    expect(play).toHaveBeenCalled()
    expect(screen.queryByTestId('declick-load-failed')).not.toBeInTheDocument()
    expect(elements[0].src).toBe(mediaUrl('/in/track.wav'))
  })

  // The older failure still stands (that file never loaded), but what the DJ just asked for is
  // the render, and that is the answer owed.
  it('tells the latest failure when a render fails after the original did', async () => {
    const answer = pendingRender()
    render(section({ value: { mode: 'standard', noise: 'off' } }))
    await act(async () => fireEvent.click(await screen.findByTestId('declick-hear')))
    act(() => elements[0].onerror?.())
    expect(screen.getByTestId('declick-load-failed')).toBeInTheDocument()
    await act(async () => fireEvent.click(screen.getByTestId('declick-ab')))
    expect(screen.queryByTestId('declick-load-failed')).not.toBeInTheDocument()
    await act(async () => answer(null))
    expect(screen.getByTestId('declick-failed')).toBeInTheDocument()
    expect(screen.queryByTestId('declick-load-failed')).not.toBeInTheDocument()
    await act(async () => fireEvent.click(screen.getByTestId('declick-play')))
    act(() => elements[0].onerror?.())
    expect(screen.getByTestId('declick-load-failed')).toBeInTheDocument()
    expect(screen.queryByTestId('declick-failed')).not.toBeInTheDocument()
  })

  // A live region added together with its text is not read out, so it is there from the start.
  it('announces a failure in a region that was already there', async () => {
    render(section())
    const status = screen.getByTestId('declick-failure-status')
    expect(status).toHaveAttribute('role', 'status')
    expect(status).toBeEmptyDOMElement()
    await act(async () => fireEvent.click(screen.getByTestId('declick-play')))
    act(() => elements[0].onerror?.())
    expect(screen.getByTestId('declick-failure-status')).toBe(status)
    expect(status).toHaveTextContent(i18n.t('declick.loadFailed'))
  })

  it('falls silent when the section is folded, since its pause leaves the screen', async () => {
    const { rerender } = render(section())
    await act(async () => fireEvent.click(screen.getByTestId('declick-play')))
    await act(async () => loadPair())
    pause.mockClear()
    rerender(section({ open: false }))
    expect(pause).toHaveBeenCalled()
  })

  // A selection shows no wave, so there is nothing here for Space to act on, whatever the mode.
  it('leaves Space to the mini-player for a selection with a mode on', () => {
    render(section({ value: { mode: 'standard', noise: 'off' }, selectedCount: 3 }))
    expect(runKeyClaim('play')).toBe(false)
    expect(window.api.declickPreview).not.toHaveBeenCalled()
  })

  it('falls silent when the selection grows, since its controls leave the screen', async () => {
    const { rerender } = render(section())
    await act(async () => fireEvent.click(screen.getByTestId('declick-play')))
    await act(async () => loadPair())
    pause.mockClear()
    rerender(section({ selectedCount: 3 }))
    expect(pause).toHaveBeenCalled()
  })

  // Beside «Hintergrundrauschen» the options were left 76 px at the narrowest editor and
  // «Standard» left its column, in small type on one row only. Above them it leaves both rows
  // the section's whole width.
  it('puts each label above its options until both fit side by side', () => {
    render(section())
    const ladders = screen.getByTestId('declick-ladders')
    expect(ladders.parentElement).toHaveClass('@container')
    expect(ladders).toHaveClass('grid-cols-1', '@[18rem]:grid-cols-[max-content_minmax(0,1fr)]')
  })

  it('has no wave, finding or listening row for a selection', () => {
    render(section({ selectedCount: 3 }))
    for (const id of ['declick-finding', 'declick-listen', 'declick-marks'])
      expect(screen.queryByTestId(id)).not.toBeInTheDocument()
    expect(screen.getByTestId('declick-mode-soft')).toBeInTheDocument()
  })
})

// Folded out in the editor the wave is 96 px tall, and on the whole window it stayed so.
describe('DeclickSection on the whole window', () => {
  function Maximize(): null {
    const { setMaximized } = useMaximizedSection()
    useEffect(() => setMaximized('declick'), [setMaximized])
    return null
  }
  const mount = (over: Partial<React.ComponentProps<typeof DeclickSection>> = {}): void => {
    render(
      <>
        <Maximize />
        {section(over)}
      </>,
    )
  }
  afterEach(() => act(() => resetEditorSections()))

  it('says which track it is and gives the wave the height left over', async () => {
    mount()
    expect(await screen.findByTestId('maximized-heading')).toHaveTextContent('Dusty')
    expect(screen.getByTestId('waveform-scroller')).toHaveAttribute('data-fill', 'true')
  })

  it('keeps every control of the folded section', async () => {
    mount({ value: { mode: 'soft', noise: 'off' } })
    await screen.findByTestId('maximized-heading')
    for (const id of [
      'declick-finding',
      'declick-hear',
      'declick-render',
      'declick-skip',
      'declick-mode-soft',
      'declick-noise-off',
      'waveform-zoom-in',
    ])
      expect(await screen.findByTestId(id)).toBeInTheDocument()
  })

  // Where the clicks are in the song is what the section is opened for, zoomed or not.
  it('keeps the strip with the whole song and its clicks without zooming', async () => {
    mount()
    const overview = await screen.findByTestId('declick-overview')
    await waitFor(() => expect(overview.querySelectorAll('.bg-warn').length).toBeGreaterThan(0))
    expect(screen.queryByTestId('declick-overview-window')).not.toBeInTheDocument()
  })

  it('keeps the wide selection in the layout of the column, with no wave to grow', () => {
    mount({ selectedCount: 3 })
    expect(screen.queryByTestId('maximized-heading')).not.toBeInTheDocument()
    expect(screen.getByTestId('declick-scope')).toBeInTheDocument()
  })
})
