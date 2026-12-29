// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { type CueFlow, MY_FLOW, ONE_AT_32 } from '../../../shared/cueFlows'
import type { Settings, TrackCues } from '../../../shared/types'
import '../i18n'
import { ghostOf, wantedOfDraft } from '../../../shared/cueDraft'
import { resolveBindings } from '../../../shared/shortcutDefaults'
import { resetEditorSections } from '../hooks/useEditorSections'
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts'
import type { Command } from '../lib/commands'
import { resetCueSession } from '../lib/cueSession'
import { focusHeld, holdFocus, releaseHeldFocus } from '../lib/focusHold'
import { SettingsProvider } from '../lib/settingsContext'
import { runKeyClaim } from '../lib/spaceClaim'
import { installApi } from '../test/api'
import { hoverTooltip } from '../test/tooltip'
import { CuesSection } from './CuesSection'

// Passed through untouched, only counted: working out the place ghost runs the whole draft
// reducer, the cost the playing playhead must not pay on every frame.
vi.mock('../../../shared/cueDraft', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../shared/cueDraft')>()
  return { ...real, ghostOf: vi.fn(real.ghostOf), wantedOfDraft: vi.fn(real.wantedOfDraft) }
})

const { stripRenders } = vi.hoisted(() => ({ stripRenders: vi.fn() }))
vi.mock('./CueWave', async (importOriginal) => {
  const real = await importOriginal<typeof import('./CueWave')>()
  const { createElement, Profiler } = await import('react')
  return {
    ...real,
    CueWave: (props: Parameters<typeof real.CueWave>[0]) =>
      createElement(
        Profiler,
        { id: 'cue-wave', onRender: stripRenders },
        createElement(real.CueWave, props),
      ),
  }
})

const KEPT: CueFlow[] = [MY_FLOW, ONE_AT_32]
const GRID = Array.from({ length: 800 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
const READ: TrackCues = {
  contentId: '103',
  analysed: true,
  grid: GRID,
  strong: [],
  phrases: [],
  cues: [],
  wave: null,
  durationMs: 400000,
  fingerprint: 'f0',
  gridFingerprint: '',
}

const play = vi.fn<() => Promise<void>>()
const pause = vi.fn<() => void>()
const audios: { onloadedmetadata: (() => void) | null; currentTime: number }[] = []

function stubSound() {
  play.mockReset().mockResolvedValue(undefined)
  pause.mockReset()
  audios.length = 0
  vi.stubGlobal(
    'Audio',
    class {
      onloadedmetadata: (() => void) | null = null
      onended: (() => void) | null = null
      currentTime = 0
      play = play
      pause = pause
      load = vi.fn<() => void>()
      removeAttribute = vi.fn<(name: string) => void>()
      constructor() {
        audios.push(this)
      }
    },
  )
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
}

afterEach(() => {
  cleanup()
  releaseHeldFocus()
  resetEditorSections()
  resetCueSession()
  vi.unstubAllGlobals()
})

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: 400,
    height: 100,
    right: 400,
    bottom: 100,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  })
})

const rekordboxCueWaveDetail = vi.fn<Api['cues']['waveDetail']>(async () => null)

function setup(settings: Partial<Settings> = {}, read: TrackCues = READ) {
  rekordboxCueWaveDetail.mockClear()
  installApi({
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(async () => read),
      queued: vi.fn<Api['cues']['queued']>(async () => null),
      waveDetail: rekordboxCueWaveDetail,
    },
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const tree = (cue = { contentId: '103', path: '/m/g.wav', label: 'Gowan' }) => (
    <QueryClientProvider client={client}>
      <SettingsProvider settings={{ cueFlows: KEPT, activeCueFlow: 'mine', ...settings }}>
        <CuesSection cue={cue} open onToggle={vi.fn()} />
      </SettingsProvider>
    </QueryClientProvider>
  )
  const { rerender, unmount } = render(tree())
  return {
    unmount,
    changeTrack: (cue: { contentId: string; path: string; label: string }) => rerender(tree(cue)),
  }
}

const ready = () => waitFor(() => expect(screen.getByTestId('cue-detail')).toBeInTheDocument())
const position = () => screen.getByTestId('cues-position').textContent
const marks = () => screen.queryAllByTestId(/^cue-wave-(hot|call)-/)
const seekStrip = (x: number) => {
  fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: x })
  fireEvent.mouseUp(window, { clientX: x })
}
const ghostMarks = () =>
  [
    ...new Set(
      screen
        .queryAllByTestId(/^cue-(wave|detail)-ghost-(hot|call)-/)
        .map((el) => el.dataset.testid?.replace(/^cue-(wave|detail)-ghost-/, '')),
    ),
  ].sort()
const placedMarks = () =>
  screen
    .queryAllByTestId(/^cue-wave-(hot|call)-/)
    .map((el) => el.dataset.testid?.replace(/^cue-wave-/, ''))
    .sort()
const placeAtPlayhead = () => clickDetail(200)
const clickDetail = (x: number) => {
  fireEvent.mouseDown(screen.getByTestId('cue-detail'), { button: 0, clientX: x })
  fireEvent.mouseUp(window, { clientX: x })
}

describe('CuesSection folded', () => {
  it('describes the keys the cue editor answers to, so a screen reader hears them on entering', async () => {
    setup()
    await ready()
    const description = screen.getByTestId('cues-editor').getAttribute('aria-describedby')
    expect(description).toBeTruthy()
    expect(screen.getByTestId('cues-editor')).toHaveAccessibleDescription(
      /Space plays or stops.*Left and Right.*hot cues A to H.*Delete/,
    )
  })

  it('moves the playhead to the beat with a plain click on the strip, without opening full screen or placing', async () => {
    setup()
    await ready()
    fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: 128.3 })
    fireEvent.mouseUp(window, { clientX: 128.3 })
    fireEvent.click(screen.getByTestId('cue-wave'), { clientX: 128.3 })
    expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'false')
    expect(position()).toBe('2:08.5')
    expect(marks()).toHaveLength(0)
  })

  it('loads the detailed wave for the short zoomed wave while folded, so it has the resolution of full screen', async () => {
    setup()
    await ready()
    await waitFor(() => expect(rekordboxCueWaveDetail).toHaveBeenCalledWith('103'))
  })

  it('draws the overview strip from the detailed wave once it arrives, so the whole track shows real detail', async () => {
    rekordboxCueWaveDetail.mockResolvedValueOnce(new Uint16Array(3000).fill((7 << 13) | (20 << 2)))
    setup()
    await ready()
    expect(await screen.findByTestId('cue-wave-canvas')).toBeInTheDocument()
    expect(screen.queryByTestId('cue-wave-bars')).toBeNull()
  })

  it('lets the folded row wrap its actions so Save never runs past the panel at the narrowest window', async () => {
    setup()
    await ready()
    const row = screen.getByTestId('cues-folded-row')
    expect(row).toHaveAttribute('data-wrap', 'true')
    const actions = screen.getByTestId('cues-folded-actions')
    expect(actions).toHaveAttribute('data-wrap', 'true')
    expect(actions).toContainElement(screen.getByTestId('cues-save'))
    placeAtPlayhead()
    expect(actions).toContainElement(screen.getByTestId('cues-step-back'))
  })

  it('draws both waves on one surface and a row with play, zoom, time and Guardar, with the flow control up in the header', async () => {
    setup()
    await ready()
    const surface = screen.getByTestId('cues-surface')
    expect(surface).toContainElement(screen.getByTestId('cue-wave'))
    expect(surface).toContainElement(screen.getByTestId('cue-detail'))
    expect(screen.getByTestId('cue-detail').style.height).toBe('96px')
    const row = screen.getByTestId('cues-folded-row')
    for (const id of [
      'cues-play',
      'cue-zoom-out',
      'cue-zoom-reset',
      'cue-zoom-in',
      'cues-position',
      'cues-save',
    ])
      expect(row).toContainElement(screen.getByTestId(id))
    expect(screen.queryByTestId('cues-mark-here')).toBeNull()
    expect(screen.queryByTestId('cue-place-mode')).toBeNull()
    expect(surface).not.toContainElement(screen.getByTestId('cues-flow'))
    expect(row).not.toContainElement(screen.getByTestId('cues-flow'))
    expect(screen.getByTestId('cue-wave-view')).toBeInTheDocument()
  })

  it('says the bars to the point in the short form in the row, so the count of what does not fit has room beside it', async () => {
    setup()
    await ready()
    seekStrip(128)
    placeAtPlayhead()
    fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: 96 })
    fireEvent.mouseUp(window, { clientX: 96 })
    expect(screen.getByTestId('cue-detail-to-call')).toHaveTextContent(/^16 to CALL$/)
    fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: 127.4 })
    fireEvent.mouseUp(window, { clientX: 127.4 })
    expect(screen.getByTestId('cue-detail-to-call')).toHaveTextContent(/^1 to CALL$/)
  })

  it('keeps Guardar in place, quiet with nothing to save and filled once there is', async () => {
    setup()
    await ready()
    const save = screen.getByTestId('cues-save')
    expect(save).toBeDisabled()
    expect(save).toHaveAttribute('data-filled', 'false')
    seekStrip(128)
    placeAtPlayhead()
    expect(screen.getByTestId('cues-save')).toBe(save)
    expect(save).toBeEnabled()
    expect(save).toHaveAttribute('data-filled', 'true')
  })

  // Full screen draws Save and Auto mark as bare words; the folded row is small and busy, and
  // its fills are what pick them out among the text around them.
  it('keeps the fills of Save and Auto mark in the folded row', async () => {
    setup()
    await ready()
    expect(screen.getByTestId('cues-auto-mark')).toHaveClass('bg-[var(--color-accent-soft)]')
    seekStrip(128)
    placeAtPlayhead()
    expect(screen.getByTestId('cues-save')).toHaveClass('bg-[var(--color-accent-soft)]')
    expect(screen.getByTestId('cues-save-more')).toHaveClass('bg-[var(--color-accent-soft)]')
  })

  it('never places with a click or a drag on the strip, nor with a drag on the zoomed wave, which only move the playhead', async () => {
    setup()
    await ready()
    seekStrip(128.3)
    fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: 100 })
    fireEvent.mouseMove(window, { clientX: 140 })
    fireEvent.mouseUp(window, { clientX: 140 })
    fireEvent.mouseDown(screen.getByTestId('cue-detail'), { button: 0, clientX: 300 })
    fireEvent.mouseMove(window, { clientX: 250 })
    fireEvent.mouseUp(window, { clientX: 250 })
    expect(marks()).toHaveLength(0)
    expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'false')
  })

  it('draws the flow only under the pointer over the zoomed wave, and a click there places exactly what it showed in one undo step without moving the playhead', async () => {
    setup()
    await ready()
    seekStrip(128.3)
    expect(screen.queryAllByTestId(/^cue-(wave|detail)-ghost-/)).toHaveLength(0)
    fireEvent.mouseMove(screen.getByTestId('cue-detail'), { clientX: 300 })
    const shown = ghostMarks()
    expect(screen.getByTestId('cue-detail-ghost-call-136000')).toBeInTheDocument()
    expect(screen.getByTestId('cue-wave-cursor')).toBeInTheDocument()
    expect(shown.length).toBeGreaterThan(1)
    fireEvent.mouseLeave(screen.getByTestId('cue-detail'))
    expect(screen.queryAllByTestId(/^cue-(wave|detail)-ghost-/)).toHaveLength(0)
    fireEvent.mouseMove(screen.getByTestId('cue-detail'), { clientX: 300 })
    clickDetail(300)
    expect(placedMarks()).toEqual(shown)
    expect(position()).toBe('2:08.5')
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'z', metaKey: true })
    expect(marks()).toHaveLength(0)
  })

  it('undoes with ⌘Z and redoes with ⇧⌘Z while working in the folded section', async () => {
    setup()
    await ready()
    seekStrip(128)
    placeAtPlayhead()
    const editor = screen.getByTestId('cues-editor')
    fireEvent.keyDown(editor, { key: 'z', metaKey: true })
    expect(marks()).toHaveLength(0)
    fireEvent.keyDown(editor, { key: 'Z', metaKey: true, shiftKey: true })
    expect(screen.getByTestId('cue-wave-call-128000')).toBeInTheDocument()
  })

  it('marks with Enter while the focus is in the folded section, and leaves Enter alone elsewhere', async () => {
    setup()
    await ready()
    seekStrip(128)
    const outside = document.createElement('div')
    outside.tabIndex = 0
    document.body.appendChild(outside)
    act(() => outside.focus())
    fireEvent.keyDown(outside, { key: 'Enter' })
    expect(marks()).toHaveLength(0)
    act(() => screen.getByTestId('cue-wave').focus())
    fireEvent.keyDown(screen.getByTestId('cue-wave'), { key: 'Enter' })
    expect(screen.getByTestId('cue-wave-call-128000')).toBeInTheDocument()
    outside.remove()
  })

  // Discard sat in the row first, then in the flow menu among the modes, then in the Save
  // menu. The Save menu holds only ways to save, so Discard is back in the row as its own
  // button, as in the full editor, drawn as an icon so the row fits on one line.
  it('offers Descartar cambios in the row once there are changes, and keeps it out of the Save menu and the flow menu', async () => {
    setup()
    await ready()
    expect(screen.queryByTestId('cues-discard')).toBeNull()
    fireEvent.click(screen.getByTestId('cues-flow'))
    expect(screen.queryByTestId('cues-flow-option-discard-cues')).toBeNull()
    expect(screen.queryByTestId('cues-flow-option-clear-cues')).toBeNull()
    fireEvent.keyDown(screen.getByTestId('cues-flow-listbox'), { key: 'Escape' })
    seekStrip(128)
    placeAtPlayhead()
    expect(screen.getByTestId('cues-folded-row')).not.toContainElement(
      screen.queryByTestId('cues-undo'),
    )
    const more = screen.getByTestId('cues-save-more')
    expect(more.textContent).toBe('')
    fireEvent.click(more)
    const discard = screen.getByTestId('cues-discard')
    expect(screen.getByTestId('cues-folded-row')).toContainElement(discard)
    expect(screen.getByRole('menu')).not.toContainElement(discard)
    expect(discard).toHaveAccessibleName('Discard changes')
    fireEvent.click(discard)
    expect(marks()).toHaveLength(0)
    expect(screen.getByTestId('cues-save')).toBeDisabled()
  })

  // The discard button came in with the first mark, and the row it no longer fitted in broke in
  // two under the pointer that was marking.
  it('holds the room of the discard button from the start, so marking does not break the row', async () => {
    setup()
    await ready()
    const save = screen.getByTestId('cues-folded-save')
    expect(save).toHaveAttribute('data-discard-room', 'true')
    placeAtPlayhead()
    expect(screen.getByTestId('cues-discard').nextElementSibling).toBe(save)
    expect(save).toHaveAttribute('data-discard-room', 'false')
  })

  it('undoes one step with the undo button right before Guardar, enabled only with something to undo, as ⌘Z does', async () => {
    setup()
    await ready()
    const undo = screen.getByTestId('cues-step-back')
    expect(screen.getByTestId('cues-folded-row')).toContainElement(undo)
    expect(undo.nextElementSibling).toContainElement(screen.getByTestId('cues-save'))
    expect(undo).toHaveAccessibleName('Undo')
    expect(hoverTooltip(undo)).toEqual('Undo⌘Z')
    expect(undo).toBeDisabled()
    seekStrip(128)
    placeAtPlayhead()
    seekStrip(200)
    placeAtPlayhead()
    expect(screen.getByTestId('cue-wave-call-200000')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('cues-step-back'))
    expect(screen.queryByTestId('cue-wave-call-200000')).toBeNull()
    expect(screen.getByTestId('cue-wave-call-128000')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('cues-step-back'))
    expect(marks()).toHaveLength(0)
    expect(screen.getByTestId('cues-step-back')).toBeDisabled()
  })

  it('offers + CALL in Manual, which puts a CALL at the playhead, while a click on the zoomed wave places nothing', async () => {
    setup({ activeCueFlow: 'manual' })
    await ready()
    seekStrip(128)
    clickDetail(300)
    expect(marks()).toHaveLength(0)
    const add = screen.getByTestId('cues-add-call')
    expect(add).toHaveTextContent('+ CALL')
    fireEvent.click(add)
    expect(screen.getByTestId('cue-wave-call-128000')).toBeInTheDocument()
    expect(screen.queryAllByTestId(/^cue-wave-hot-/)).toHaveLength(0)
  })

  // rekordbox shows only the first 10 CALLs of a track, so + CALL greys out at ten instead of
  // adding one the DJ would never see there.
  it('greys out + CALL in Manual once the track has the ten CALLs rekordbox shows', async () => {
    const ten = Array.from({ length: 10 }, (_, i) => ({
      id: `c${i}`,
      ms: 200000 + i * 8000,
      kind: 0,
      color: null,
    }))
    setup({ activeCueFlow: 'manual' }, { ...READ, cues: ten })
    await ready()
    seekStrip(128)
    const add = screen.getByTestId('cues-add-call')
    expect(add).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(add)
    expect(screen.queryByTestId('cue-wave-call-128000')).toBeNull()
  })

  it('puts + CALL beside the bars to the CALL and out of the Save actions, so Save keeps its room at the narrowest window', async () => {
    setup({ activeCueFlow: 'manual' })
    await ready()
    seekStrip(128)
    const add = screen.getByTestId('cues-add-call')
    fireEvent.click(add)
    seekStrip(64)
    expect(screen.getByTestId('cues-folded-actions')).not.toContainElement(add)
    expect(
      screen.getByTestId('cue-detail-to-call').compareDocumentPosition(add) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  // The count takes the free width of the row: gone with its text at the last CALL, + CALL jumped
  // across the row from under the pointer while the track played.
  it('keeps the room of the bars to the CALL once the head is past the last one', async () => {
    setup({ activeCueFlow: 'manual' })
    await ready()
    seekStrip(128)
    fireEvent.click(screen.getByTestId('cues-add-call'))
    seekStrip(64)
    const room = screen.getByTestId('cue-detail-to-call-room')
    expect(room).toContainElement(screen.getByTestId('cue-detail-to-call'))
    seekStrip(200)
    expect(screen.queryByTestId('cue-detail-to-call')).toBeNull()
    expect(screen.getByTestId('cue-detail-to-call-room')).toBe(room)
  })

  it('plays from the folded section and stops when the track changes', async () => {
    stubSound()
    const { changeTrack } = setup()
    await ready()
    fireEvent.click(screen.getByTestId('cues-play'))
    expect(audios).toHaveLength(1)
    expect(screen.getByTestId('cues-play')).toHaveAccessibleName('Pause')
    changeTrack({ contentId: '104', path: '/m/h.wav', label: 'Other' })
    expect(pause).toHaveBeenCalled()
  })

  // While the preview plays the playhead moves every frame, but the ghost of what a place
  // would add only changes when the playhead crosses to another beat. Working it out per
  // frame ran the draft reducer sixty times a second for the same answer.
  it('works out the place ghost once per beat while playing, not on every frame', async () => {
    stubSound()
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
    setup()
    await ready()
    fireEvent.click(screen.getByTestId('cues-play'))
    await act(async () => audios[0].onloadedmetadata?.())
    await act(async () => (audios[0] as { onplaying?: () => void }).onplaying?.())
    const shown = position()
    const before = vi.mocked(ghostOf).mock.calls.length
    for (const sec of [64.01, 64.05, 64.1, 64.15, 64.2]) {
      audios[0].currentTime = sec
      await act(async () => frames.shift()?.(0))
    }
    expect(position()).not.toBe(shown)
    expect(vi.mocked(ghostOf).mock.calls.length - before).toBeLessThanOrEqual(1)
  })

  // The whole cue editor (wave, detail, deck, menus, twin rows) hangs off the playhead. Moving
  // it sixty times a second re-rendered all of it per frame; only the parts that draw the
  // position may follow the audio.
  it('keeps the cue editor body still while the preview plays, moving only the playhead', async () => {
    stubSound()
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
    setup()
    await ready()
    fireEvent.click(screen.getByTestId('cues-play'))
    await act(async () => audios[0].onloadedmetadata?.())
    // A real element says it sounds; without it Play counts as still waiting and the
    // spinner state turns on after its delay, mid-test.
    await act(async () => (audios[0] as { onplaying?: () => void }).onplaying?.())
    const shown = position()
    const before = vi.mocked(wantedOfDraft).mock.calls.length
    for (const sec of [64.01, 64.5, 65, 65.5, 66]) {
      audios[0].currentTime = sec
      await act(async () => frames.shift()?.(0))
    }
    expect(position()).toBe('1:06.0')
    expect(position()).not.toBe(shown)
    expect(vi.mocked(wantedOfDraft).mock.calls.length - before).toBe(0)
  })

  it('slides the strip playhead along with the preview without drawing the strip again on every frame, and leaves it where it was on pause', async () => {
    stubSound()
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
    setup()
    await ready()
    fireEvent.click(screen.getByTestId('cues-play'))
    await act(async () => audios[0].onloadedmetadata?.())
    const playheadAt = () => screen.getByTestId('cue-wave-playhead').style.transform
    const playTo = async (sec: number) => {
      audios[0].currentTime = sec
      await act(async () => frames.shift()?.(0))
    }
    await playTo(64)
    expect(playheadAt()).toBe('translateX(16%)')
    // What the editor still loads after it shows (the waves, the settle timers) draws the strip
    // once more when the machine is busy, so it lands before the count rather than inside it.
    await act(async () => new Promise((r) => setTimeout(r, 400)))
    const drawn = stripRenders.mock.calls.length
    await playTo(80)
    expect(playheadAt()).toBe('translateX(20%)')
    await playTo(100)
    expect(playheadAt()).toBe('translateX(25%)')
    expect(stripRenders.mock.calls.length).toBe(drawn)
    fireEvent.click(screen.getByTestId('cues-play'))
    expect(playheadAt()).toBe('translateX(25%)')
    audios[0].currentTime = 120
    await act(async () => frames.shift()?.(0))
    expect(playheadAt()).toBe('translateX(25%)')
  })

  it('keeps the cue editor body still while dragging the playhead along the strip', async () => {
    setup()
    await ready()
    fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: 10 })
    const before = vi.mocked(wantedOfDraft).mock.calls.length
    for (const x of [20, 40, 60, 80, 100]) fireEvent.mouseMove(window, { clientX: x })
    fireEvent.mouseUp(window, { clientX: 100 })
    expect(position()).toBe('1:40.0')
    expect(vi.mocked(wantedOfDraft).mock.calls.length - before).toBe(0)
  })

  it('lets Space stop the folded preview while it plays, instead of starting the mini-player over it, and gives Space back once stopped', async () => {
    stubSound()
    setup()
    await ready()
    expect(runKeyClaim('play')).toBe(false)
    fireEvent.click(screen.getByTestId('cues-play'))
    let handled = false
    act(() => {
      handled = runKeyClaim('play')
    })
    expect(handled).toBe(true)
    expect(pause).toHaveBeenCalled()
    expect(screen.getByTestId('cues-play')).toHaveAccessibleName('Play')
    expect(runKeyClaim('play')).toBe(false)
  })

  it('stops the preview when the mini-player starts, so two audios never sound together', async () => {
    stubSound()
    setup()
    await ready()
    fireEvent.click(screen.getByTestId('cues-play'))
    const player = document.createElement('audio')
    document.body.appendChild(player)
    act(() => {
      player.dispatchEvent(new Event('play'))
    })
    expect(pause).toHaveBeenCalled()
    expect(screen.getByTestId('cues-play')).toHaveAccessibleName('Play')
    player.remove()
  })

  it('plays the cue preview with Space while working in the folded section, and leaves Space to the mini-player elsewhere', async () => {
    stubSound()
    const player = vi.fn<() => void>()
    const commands: Command[] = [
      { id: 'play', title: 'play', enabled: true, group: 'navigate', run: player },
    ]
    renderHook(() =>
      useKeyboardShortcuts({
        isMac: true,
        overlayOpen: false,
        paletteOpen: false,
        bindings: resolveBindings(),
        getCommands: () => commands,
        onTogglePalette: () => {},
        onEscape: () => {},
        onStepTrack: () => {},
      }),
    )
    setup()
    await ready()
    const outside = document.createElement('div')
    outside.tabIndex = 0
    outside.setAttribute('data-testid', 'track-row')
    document.body.appendChild(outside)
    fireEvent.mouseDown(screen.getByTestId('cue-detail'), { button: 0, clientX: 200 })
    fireEvent.mouseUp(window, { clientX: 200 })
    act(() => screen.getByTestId('cue-wave').focus())
    fireEvent.keyDown(document.activeElement ?? document.body, { key: ' ' })
    expect(audios).toHaveLength(1)
    expect(player).not.toHaveBeenCalled()
    fireEvent.keyDown(document.activeElement ?? document.body, { key: ' ' })
    expect(screen.getByTestId('cues-play')).toHaveAccessibleName('Play')
    act(() => outside.focus())
    fireEvent.keyDown(outside, { key: ' ' })
    expect(player).toHaveBeenCalledTimes(1)
    expect(audios).toHaveLength(1)
    outside.remove()
  })

  it('keeps Space on the cue preview after a track step rebuilt the section the DJ was working in', async () => {
    stubSound()
    const player = vi.fn<() => void>()
    const commands: Command[] = [
      { id: 'play', title: 'play', enabled: true, group: 'navigate', run: player },
    ]
    renderHook(() =>
      useKeyboardShortcuts({
        isMac: true,
        overlayOpen: false,
        paletteOpen: false,
        bindings: resolveBindings(),
        getCommands: () => commands,
        onTogglePalette: () => {},
        onEscape: () => {},
        onStepTrack: () => {},
      }),
    )
    const first = setup()
    await ready()
    expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-holds-focus')
    act(() => screen.getByTestId('cue-wave').focus())
    first.unmount()
    setup()
    await ready()
    expect(screen.getByTestId('cues-editor')).toHaveFocus()
    fireEvent.keyDown(document.activeElement ?? document.body, { key: ' ' })
    expect(player).not.toHaveBeenCalled()
    expect(screen.getByTestId('cues-play')).toHaveAccessibleName('Pause')
  })

  // The next track's cues take a moment to read. Space pressed in that moment still belongs to
  // the cue editor the DJ stepped from, unless they moved on meanwhile.
  it('answers Space while the next track loads after a step from the section', async () => {
    stubSound()
    holdFocus()
    setup()
    expect(screen.queryByTestId('cue-detail')).not.toBeInTheDocument()
    let handled = false
    act(() => {
      handled = runKeyClaim('play')
    })
    expect(handled).toBe(true)
    await ready()
  })

  it('leaves Space to the mini-player when the DJ moved to the list while the next track loads', async () => {
    holdFocus()
    setup()
    const row = document.createElement('button')
    document.body.appendChild(row)
    act(() => row.focus())
    expect(runKeyClaim('play')).toBe(false)
    row.remove()
    await ready()
  })

  // With no editor to hand the focus to, a hold kept would leave every later step without its
  // focus on the list, and Space with nobody.
  it('ends the hold on a track with no grid, so the list follows the keyboard again', async () => {
    holdFocus()
    setup({}, { ...READ, analysed: false, grid: [] })
    await waitFor(() => expect(screen.getByTestId('cues-unanalysed')).toBeInTheDocument())
    expect(focusHeld()).toBe(false)
    expect(runKeyClaim('play')).toBe(false)
  })

  it('leaves the focus on the list when the DJ went there before the next track opened', async () => {
    const first = setup()
    await ready()
    act(() => screen.getByTestId('cue-wave').focus())
    first.unmount()
    const row = document.createElement('button')
    document.body.appendChild(row)
    act(() => row.focus())
    setup()
    await ready()
    expect(row).toHaveFocus()
    expect(runKeyClaim('play')).toBe(false)
    row.remove()
  })

  it('takes the focus into the section when its zoomed wave is pressed', async () => {
    setup()
    await ready()
    const editor = screen.getByTestId('cues-editor')
    expect(editor).toHaveAttribute('tabindex', '-1')
  })

  it('zooms the folded zoomed wave with the buttons in the row and goes back to 16 bars with the reset beside them, since a click on the wave now places', async () => {
    setup()
    await ready()
    fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: 128 })
    fireEvent.mouseUp(window, { clientX: 128 })
    const width = () => screen.getByTestId('cue-wave-view').style.width
    expect(width()).toBe('8%')
    const row = within(screen.getByTestId('cues-folded-row'))
    fireEvent.click(row.getByTestId('cue-zoom-in'))
    expect(width()).toBe('4%')
    fireEvent.click(row.getByTestId('cue-zoom-reset'))
    expect(width()).toBe('8%')
  })
})
