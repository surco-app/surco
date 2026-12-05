// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CollectionTrack, TrackCueRow } from '../../../shared/types'
import { clearMaximizedSection } from '../hooks/useEditorSections'
import type { DeckTrack, MixDeckControls, MixDecks } from '../hooks/useMixDecks'
import i18n from '../i18n'
import { runKeyClaim } from '../lib/spaceClaim'
import { hoverTooltip } from '../test/tooltip'
import { MatchingSection } from './MatchingSection'
import { MixDecks as MixDecksView } from './MixDecks'

const SEED: CollectionTrack = {
  contentId: '1',
  path: '/m/seed.wav',
  title: 'Here We Go',
  artist: 'The Bass',
  bpm: 140,
  key: '8A',
}
const ALIKE: CollectionTrack[] = [
  { contentId: '10', path: '/m/a.wav', title: 'Kisses Of Fire', artist: 'La Luna', bpm: 137 },
  { contentId: '11', path: '/m/b.wav', title: 'Que Rico', artist: 'Good Fellas', bpm: 137 },
  { contentId: '12', path: '/m/c.wav', title: 'Natjwa', artist: 'D Sigual', bpm: 140 },
]

const onDeck = (track: CollectionTrack): DeckTrack => ({ ...track, program: 'rekordbox' })

const GRID = Array.from({ length: 600 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
const cue = (ms: number, kind: number, color: number | null = null): TrackCueRow => ({
  id: `${ms}-${kind}`,
  ms,
  kind,
  color,
})

function deckOf(track: CollectionTrack | undefined, cues: TrackCueRow[] = []): MixDeckControls {
  return {
    track: track ? onDeck(track) : null,
    playing: false,
    cues: track ? cues : [],
    grid: track ? GRID : [],
    durationMs: track ? 300_000 : 0,
    bpm: track?.bpm,
    drops: [],
    liveBpm: track?.bpm,
    pitch: 0,
    tempo: 0,
    setTempo: vi.fn(),
    range: 10,
    setRange: vi.fn(),
    sync: false,
    setSync: vi.fn(),
    keyLock: true,
    setKeyLock: vi.fn(),
    trim: 0.5,
    hi: 0.5,
    mid: 0.5,
    low: 0.5,
    fader: 1,
    setTrim: vi.fn(),
    setHi: vi.fn(),
    setMid: vi.fn(),
    setLow: vi.fn(),
    setFader: vi.fn(),
    nudge: vi.fn(),
    jump: vi.fn(),
    beatJump: 16,
    setBeatJump: vi.fn(),
    loop: vi.fn(),
    loopState: { on: false, beats: 8 },
    setLoopBeats: vi.fn(),
    play: vi.fn(),
    pause: vi.fn(),
    toggle: vi.fn(),
    seek: vi.fn(),
    cue: vi.fn(),
    jumpCall: vi.fn(),
    jumpHot: vi.fn(),
    position: () => 0,
    level: () => 0,
  }
}

function mixOf(over: Partial<MixDecks> = {}): MixDecks {
  return {
    a: deckOf(SEED, [cue(4_000, 0), cue(8_000, 1)]),
    b: { ...deckOf(ALIKE[0], [cue(6_000, 0), cue(10_000, 2)]), sync: true },
    playingId: null,
    loadA: vi.fn(),
    loadB: vi.fn(),
    load: vi.fn(),
    samePrograms: true,
    alignDrops: vi.fn(),
    master: 'a',
    setMaster: vi.fn(),
    quantize: true,
    setQuantize: vi.fn(),
    fade: 0.5,
    setFade: vi.fn(),
    ...over,
  }
}

beforeEach(() => {
  window.api = {
    waveform: vi.fn(async () => ({ peaks: [0.5, 0.8], rms: [], durationSec: 300 })),
    cancelAnalysis: vi.fn(),
    cues: {
      trackCues: vi.fn(async (contentId: string) => ({
        contentId,
        analysed: true,
        grid: GRID,
        cues: [],
        wave: null,
        durationMs: 300_000,
      })),
      waveDetail: vi.fn(async () => null),
      waveFine: vi.fn(async () => null),
    },
    readCover: vi.fn(async () => null),
  } as unknown as typeof window.api
})

afterEach(() => {
  cleanup()
  clearMaximizedSection()
})

function renderSection(
  mix: MixDecks,
  { onAdd = vi.fn(), similar = ALIKE, strict = false, seed = SEED } = {},
): { onAdd: typeof onAdd } {
  const Wrap = strict ? StrictMode : 'div'
  render(
    <Wrap>
      <QueryClientProvider client={new QueryClient()}>
        <MatchingSection
          partners={[]}
          open
          program="rekordbox"
          selfIds={['1']}
          collection={[SEED, ...ALIKE]}
          similar={similar}
          mix={mix}
          mixSeed={onDeck(seed)}
          mixPlayingId={mix.playingId}
          onPick={vi.fn()}
          onRemove={vi.fn()}
          onToggle={vi.fn()}
          onAdd={onAdd}
          onDismiss={vi.fn()}
        />
      </QueryClientProvider>
    </Wrap>,
  )
  return { onAdd }
}

const maximize = () =>
  act(() => {
    fireEvent.click(document.querySelector('[data-maximize-for="matching"]') as HTMLElement)
  })

const exitMix = () =>
  act(() => {
    fireEvent.click(screen.getByTestId('mix-exit'))
  })

const deck = (letter: 'a' | 'b') => within(screen.getByTestId(`mix-deck-${letter}`))
const lane = (letter: 'a' | 'b') => within(screen.getByTestId(`mix-lane-${letter}`))

// jsdom has no PointerEvent: a mouse event under the pointer's name carries the coordinates.
const pointer = (type: string, el: HTMLElement, clientY = 0) =>
  fireEvent(el, new MouseEvent(type, { bubbles: true, clientY, button: 0 }))

const pick = (trigger: HTMLElement, option: string) => {
  fireEvent.click(trigger)
  fireEvent.click(screen.getByTestId(option))
}

describe('the two decks full screen', () => {
  // The decks need the whole window, as the cue editor does; folded, the section stays a list.
  it('opens from the section header with the editor track on A and the candidate on B', () => {
    renderSection(mixOf())
    expect(screen.queryByTestId('mix-decks')).toBeNull()
    maximize()
    expect(screen.getByTestId('mix-deck-a')).toHaveTextContent('Here We Go')
    expect(screen.getByTestId('mix-deck-b')).toHaveTextContent('Kisses Of Fire')
  })

  // Full screen the strip under the decks offers the candidates; the list beside them would
  // only say it twice and squeeze the decks.
  it('trades the candidate list for the strip under the decks', () => {
    renderSection(mixOf())
    expect(screen.getByTestId('matching-similar')).toBeInTheDocument()
    maximize()
    expect(screen.queryByTestId('matching-similar')).toBeNull()
    expect(screen.queryByTestId('matching-search')).toBeNull()
    expect(screen.getByTestId('mix-next')).toBeInTheDocument()
  })

  // The DJ lines the beats up by eye: both zoomed waves stacked at the top, each with its
  // own cues, and each deck's whole track on its panel.
  it('draws each track with its own hot cues and CALLs', () => {
    renderSection(mixOf())
    maximize()
    expect(lane('a').getByTestId('cue-detail-hot-A')).toBeInTheDocument()
    expect(lane('a').getByTestId('cue-detail-call-4000')).toBeInTheDocument()
    expect(deck('a').getByTestId('cue-wave-hot-A')).toBeInTheDocument()
    expect(deck('a').getByTestId('cue-wave-call-4000')).toBeInTheDocument()
    expect(lane('b').getByTestId('cue-detail-hot-B')).toBeInTheDocument()
    expect(deck('b').getByTestId('cue-wave-call-6000')).toBeInTheDocument()
    expect(deck('b').queryByTestId('cue-wave-call-4000')).toBeNull()
  })

  // Opening full screen shows the next track to try already on B, so the DJ sees its cues
  // before pressing anything.
  it('loads the candidate the section offers onto B', () => {
    const mix = mixOf({ b: deckOf(undefined) })
    renderSection(mix)
    maximize()
    expect(mix.load).toHaveBeenCalledWith(onDeck(ALIKE[0]))
    expect(screen.getByTestId('mix-deck-b')).toHaveTextContent('Kisses Of Fire')
  })

  // With no candidate B keeps its place and says how to fill it, so nothing jumps when one
  // is loaded: the cover's square stays, and PLAY and saving are there but off.
  it('keeps an empty B the size of a loaded one, its PLAY disabled', () => {
    const mix = mixOf({ b: deckOf(undefined) })
    const { onAdd } = renderSection(mix, { similar: [] })
    maximize()
    expect(mix.loadA).toHaveBeenCalledWith(onDeck(SEED))
    expect(mix.load).not.toHaveBeenCalled()
    expect(deck('b').getByTestId('mix-deck-empty')).toHaveTextContent(
      i18n.t('editor.matchingMixEmpty'),
    )
    expect(deck('b').getByTestId('mix-cue')).toHaveAttribute('aria-disabled', 'true')
    expect(lane('b').getByTestId('mix-detail-slot')).toBeInTheDocument()
    expect(deck('b').getByTestId('mix-cover-b')).toHaveStyle({ width: '40px', height: '40px' })
    const play = deck('b').getByTestId('cues-play')
    expect(play).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(play)
    expect(mix.b.toggle).not.toHaveBeenCalled()
    const save = deck('b').getByTestId('mix-save-pair')
    expect(save).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(save)
    expect(onAdd).not.toHaveBeenCalled()
  })

  // The DJ finds a deck by its cover, at the head of the deck, with its PLAY and CUE below in
  // the transport row, PLAY lit in the deck's colour while it plays.
  it('heads each deck with its cover, above its PLAY and CUE', () => {
    const mix = mixOf()
    mix.a = { ...mix.a, playing: true }
    renderSection(mix)
    maximize()
    for (const letter of ['a', 'b'] as const) {
      const cover = deck(letter).getByTestId(`mix-cover-${letter}`)
      expect(cover).toHaveStyle({ width: '40px', height: '40px', borderRadius: '8px' })
      expect(deck(letter).getByTestId(`mix-head-${letter}`)).toContainElement(cover)
      const side = deck(letter).getByTestId(`mix-transport-${letter}`)
      for (const id of ['cues-play', 'mix-cue']) {
        const button = deck(letter).getByTestId(id)
        expect(side).toContainElement(button)
        expect(
          cover.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy()
      }
    }
    expect(deck('a').getByTestId('cues-play')).toHaveAttribute('aria-pressed', 'true')
    expect(deck('b').getByTestId('cues-play')).toHaveAttribute('aria-pressed', 'false')
    expect(window.api.readCover).toHaveBeenCalledWith('/m/seed.wav')
  })

  // Each deck is a CDJ of its own: its buttons move that deck and never the other.
  it('plays, cues and jumps the deck whose buttons are pressed', () => {
    const mix = mixOf()
    renderSection(mix)
    maximize()
    fireEvent.click(deck('a').getByTestId('cues-play'))
    expect(mix.a.toggle).toHaveBeenCalled()
    expect(mix.b.toggle).not.toHaveBeenCalled()
    fireEvent.click(deck('b').getByTestId('cues-play'))
    expect(mix.b.toggle).toHaveBeenCalled()
    expect(within(screen.getByTestId('mix-mixer')).queryByTestId('cues-play')).toBeNull()
    fireEvent.click(deck('b').getByTestId('mix-cue'))
    expect(mix.b.cue).toHaveBeenCalled()
    fireEvent.click(deck('b').getByTestId('mix-call-prev'))
    expect(mix.b.jumpCall).toHaveBeenCalledWith(-1)
    fireEvent.click(deck('a').getByTestId('mix-call-next'))
    expect(mix.a.jumpCall).toHaveBeenCalledWith(1)
    fireEvent.click(deck('b').getByTestId('mix-pad-B'))
    expect(mix.b.jumpHot).toHaveBeenCalledWith(1)
  })

  // Full screen the window is the mix: Space and Return start or stop both decks so the DJ
  // hears the blend, and never reach the list behind, whose Return opens the mini player
  // and whose arrows would change the track on A.
  it('starts and stops both decks from the keyboard, keeping the keys from the list', () => {
    const mix = mixOf()
    renderSection(mix)
    const row = document.createElement('button')
    const rowKey = vi.fn()
    row.addEventListener('keydown', rowKey)
    document.body.append(row)
    maximize()
    row.focus()
    fireEvent.keyDown(row, { key: 'Enter' })
    expect(rowKey).not.toHaveBeenCalled()
    expect(mix.a.play).toHaveBeenCalled()
    expect(mix.b.play).toHaveBeenCalled()
    expect(runKeyClaim('play')).toBe(true)
    expect(mix.a.play).toHaveBeenCalledTimes(2)
    expect(runKeyClaim('next')).toBe(true)
    expect(runKeyClaim('list-top')).toBe(true)
    row.remove()
  })

  it('stops both from the keyboard when either plays', () => {
    const mix = mixOf()
    renderSection({ ...mix, b: { ...mix.b, playing: true } })
    maximize()
    fireEvent.keyDown(document.body, { key: 'Enter' })
    expect(mix.a.pause).toHaveBeenCalled()
    expect(mix.b.pause).toHaveBeenCalled()
    expect(mix.a.play).not.toHaveBeenCalled()
  })

  // The section header's fold arrow folds nothing in the mix, so the window gets a bar of its
  // own with the mix's controls instead of a header that only offers to restore.
  it("replaces the section header with the mix's own bar", () => {
    renderSection(mixOf())
    maximize()
    expect(document.querySelector('[data-maximize-for="matching"]')).toBeNull()
    expect(screen.queryByText(i18n.t('editor.matchingTitle'))).toBeNull()
    const bar = within(screen.getByTestId('mix-bar'))
    expect(bar.getByTestId('mix-beat-a')).toBeInTheDocument()
    expect(bar.getByTestId('mix-drops')).toBeInTheDocument()
    expect(bar.getByTestId('mix-quantize')).toBeInTheDocument()
  })

  // Esc is the section's own listener; the button is for whoever reaches for the mouse, and
  // leaving must stop the decks like any other way out.
  it('leaves full screen and stops both decks from Exit', () => {
    const mix = mixOf()
    renderSection(mix)
    maximize()
    exitMix()
    expect(screen.queryByTestId('mix-decks')).toBeNull()
    expect(mix.a.pause).toHaveBeenCalled()
    expect(mix.b.pause).toHaveBeenCalled()
  })

  // What is being tried is read from the bar; with no candidate yet it names A alone.
  it('names A and B in the bar, and A alone while B is empty', () => {
    renderSection(mixOf())
    maximize()
    expect(screen.getByTestId('mix-bar-a')).toHaveTextContent('Here We Go')
    expect(screen.getByTestId('mix-bar-b')).toHaveTextContent('Kisses Of Fire')
    cleanup()
    clearMaximizedSection()
    renderSection(mixOf({ b: deckOf(undefined) }), { similar: [] })
    maximize()
    expect(screen.getByTestId('mix-bar-a')).toHaveTextContent('Here We Go')
    expect(screen.queryByTestId('mix-bar-b')).toBeNull()
  })

  // The covers are what the DJ recognises first: each title in the bar carries its own, and
  // an empty B shows none rather than a blank square that reads as a missing track.
  it("shows each deck's cover beside its title in the bar, A's alone while B is empty", () => {
    renderSection(mixOf())
    maximize()
    const bar = within(screen.getByTestId('mix-bar'))
    for (const letter of ['a', 'b'] as const) {
      const cover = bar.getByTestId(`mix-bar-cover-${letter}`)
      expect(cover).toHaveStyle({ width: '18px', height: '18px', borderRadius: '4px' })
      expect(
        cover.compareDocumentPosition(bar.getByTestId(`mix-bar-${letter}`)) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    }
    expect(window.api.readCover).toHaveBeenCalledWith('/m/seed.wav')
    expect(window.api.readCover).toHaveBeenCalledWith('/m/a.wav')
    cleanup()
    clearMaximizedSection()
    renderSection(mixOf({ b: deckOf(undefined) }), { similar: [] })
    maximize()
    expect(screen.getByTestId('mix-bar-cover-a')).toBeInTheDocument()
    expect(screen.queryByTestId('mix-bar-cover-b')).toBeNull()
  })

  // Leaving full screen leaves the mix: decks nobody can see or stop any more must not
  // keep playing under the editor.
  it('stops both decks when full screen closes', () => {
    const mix = mixOf()
    renderSection(mix)
    maximize()
    expect(mix.a.pause).not.toHaveBeenCalled()
    exitMix()
    expect(screen.queryByTestId('mix-decks')).toBeNull()
    expect(mix.a.pause).toHaveBeenCalled()
    expect(mix.b.pause).toHaveBeenCalled()
  })

  // A button or the search in the mix keeps its own Return; folded, the list keeps its keys.
  it('leaves Return to the mix control that has the focus, and the keys alone folded', () => {
    const mix = mixOf()
    renderSection(mix)
    expect(runKeyClaim('play')).toBe(false)
    maximize()
    const pad = deck('a').getByTestId('mix-pad-A')
    pad.focus()
    fireEvent.keyDown(pad, { key: 'Enter' })
    expect(mix.a.play).not.toHaveBeenCalled()
    fireEvent.keyDown(document.body, { key: 'Enter', metaKey: true })
    expect(mix.a.play).not.toHaveBeenCalled()
  })

  // The pads are the DJ's hot cues at a glance: each tile with its letter and where it sits;
  // an empty one keeps its faint letter so the DJ sees which slot is free.
  it('shows each pad with its colour and time, and leaves the empty ones off', () => {
    const mix = mixOf()
    renderSection(mix)
    maximize()
    const set = deck('a').getByTestId('mix-pad-A')
    expect(set).toHaveAttribute('data-set', 'true')
    expect(hoverTooltip(set)).toBe('0:08')
    expect(set).toHaveTextContent('0:08')
    expect(deck('a').getAllByTestId(/^mix-pad-[A-H]$/)).toHaveLength(8)
    const empty = deck('a').getByTestId('mix-pad-B')
    expect(empty).toBeDisabled()
    expect(empty).toHaveTextContent('B')
    fireEvent.click(empty)
    expect(mix.a.jumpHot).not.toHaveBeenCalled()
  })

  // The app runs under StrictMode, which mounts every component twice: a deck whose playhead
  // stopped following its clock there left the waves standing still while the music played.
  it('moves the playhead with the deck while it plays', async () => {
    let at = 0
    const mix = mixOf()
    mix.a = { ...mix.a, playing: true, position: () => at }
    renderSection(mix, { strict: true })
    maximize()
    expect(deck('a').getByTestId('mix-remaining')).toHaveTextContent('5:00.0')
    at = 60_000
    await waitFor(() => expect(deck('a').getByTestId('mix-remaining')).toHaveTextContent('4:00.0'))
  })

  // Clicking the whole track moves the deck there, as on a CDJ's needle search.
  it('seeks the deck from its overview', () => {
    const mix = mixOf()
    renderSection(mix)
    maximize()
    fireEvent.mouseDown(deck('b').getByTestId('cue-wave'), { button: 0, clientX: 0 })
    expect(mix.b.seek).toHaveBeenCalledWith(0)
    expect(mix.a.seek).not.toHaveBeenCalled()
  })

  // Synced, B plays at A's tempo: the DJ reads the tempo heard and how far B was pitched.
  it('shows each deck at the tempo it plays and how far it is pitched', () => {
    const mix = mixOf({
      b: { ...deckOf(ALIKE[0]), sync: true, liveBpm: 140, pitch: (140 / 137 - 1) * 100 },
    })
    renderSection(mix)
    maximize()
    expect(deck('b').getByTestId('mix-bpm')).toHaveTextContent('140.00')
    expect(deck('b').getByTestId('mix-pitch')).toHaveTextContent('+2.19%')
    expect(deck('a').getByTestId('mix-bpm')).toHaveTextContent('140.00')
    expect(deck('a').getByTestId('mix-pitch')).toHaveTextContent('0.00%')
  })

  // The master leads the tempo and a synced deck follows it: the DJ hands the lead over by
  // pressing MASTER on the other deck, as on rekordbox, and the master has nothing to follow.
  it('hands master, sync and key lock to the deck pressed', () => {
    const mix = mixOf()
    renderSection(mix)
    maximize()
    expect(deck('a').getByTestId('mix-master')).toHaveAttribute('aria-pressed', 'true')
    expect(deck('b').getByTestId('mix-master')).toHaveAttribute('aria-pressed', 'false')
    expect(deck('a').getByTestId('mix-sync')).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(deck('a').getByTestId('mix-sync'))
    expect(mix.a.setSync).not.toHaveBeenCalled()
    fireEvent.click(deck('b').getByTestId('mix-master'))
    expect(mix.setMaster).toHaveBeenCalledWith('b')
    fireEvent.click(deck('b').getByTestId('mix-sync'))
    expect(mix.b.setSync).toHaveBeenCalledWith(false)
    fireEvent.click(deck('b').getByTestId('mix-key-lock'))
    expect(mix.b.setKeyLock).toHaveBeenCalledWith(false)
  })

  // A CDJ's beat jump and loop: the DJ moves a whole phrase or holds the bars they are on
  // while the other track comes in, in the length they pick.
  it('jumps and loops the deck in the lengths picked', () => {
    const mix = mixOf()
    mix.b = { ...mix.b, loopState: { on: true, beats: 8 } }
    renderSection(mix)
    maximize()
    fireEvent.click(deck('a').getByTestId('mix-jump-back'))
    expect(mix.a.jump).toHaveBeenCalledWith(-16)
    fireEvent.click(deck('a').getByTestId('mix-jump-ahead'))
    expect(mix.a.jump).toHaveBeenCalledWith(16)
    pick(deck('a').getByTestId('mix-jump-size'), 'mix-jump-size-option-4')
    expect(mix.a.setBeatJump).toHaveBeenCalledWith(4)
    expect(deck('a').getByTestId('mix-loop')).toHaveAttribute('aria-pressed', 'false')
    expect(deck('b').getByTestId('mix-loop')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(deck('b').getByTestId('mix-loop'))
    expect(mix.b.loop).toHaveBeenCalled()
    pick(deck('b').getByTestId('mix-loop-size'), 'mix-loop-size-option-2')
    expect(mix.b.setLoopBeats).toHaveBeenCalledWith(2)
    expect(mix.a.loop).not.toHaveBeenCalled()
  })

  // Nudging is held, as on a jog wheel: the deck runs off tempo only while the button is down.
  it('nudges the deck while the button is held', () => {
    const mix = mixOf()
    renderSection(mix)
    maximize()
    const back = deck('b').getByTestId('mix-nudge-back')
    pointer('pointerdown', back)
    expect(mix.b.nudge).toHaveBeenLastCalledWith(-1, true)
    pointer('pointerup', back)
    expect(mix.b.nudge).toHaveBeenLastCalledWith(-1, false)
    fireEvent.pointerLeave(back)
    expect(mix.b.nudge).toHaveBeenCalledTimes(2)
    const ahead = deck('a').getByTestId('mix-nudge-ahead')
    pointer('pointerdown', ahead)
    fireEvent.pointerLeave(ahead)
    expect(mix.a.nudge).toHaveBeenNthCalledWith(1, 1, true)
    expect(mix.a.nudge).toHaveBeenNthCalledWith(2, 1, false)
  })

  // The pitch slider within the range the DJ picks, in the fine steps a CDJ moves, with the
  // centre one gesture away so a deck goes back to its own tempo.
  it('sets the tempo with the slider, resets it and changes its range', () => {
    const mix = mixOf()
    mix.b = { ...mix.b, tempo: 2.5 }
    renderSection(mix)
    maximize()
    const slider = deck('b').getByTestId('mix-tempo')
    expect(slider).toHaveAttribute('min', '-10')
    expect(slider).toHaveAttribute('max', '10')
    expect(slider).toHaveAttribute('step', '0.02')
    expect(slider).toHaveValue('2.5')
    fireEvent.change(slider, { target: { value: '-3.4' } })
    expect(mix.b.setTempo).toHaveBeenLastCalledWith(-3.4)
    fireEvent.doubleClick(slider)
    expect(mix.b.setTempo).toHaveBeenLastCalledWith(0)
    pick(deck('b').getByTestId('mix-range'), 'mix-range-option-16')
    expect(mix.b.setRange).toHaveBeenCalledWith(16)
    expect(mix.a.setTempo).not.toHaveBeenCalled()
  })

  // Dragged near the middle the slider settles on 0, the detent of a CDJ's pitch fader.
  it('settles a dragged slider on the centre detent', () => {
    const mix = mixOf()
    renderSection(mix)
    maximize()
    const slider = deck('a').getByTestId('mix-tempo')
    pointer('pointerdown', slider)
    fireEvent.change(slider, { target: { value: '0.06' } })
    expect(mix.a.setTempo).toHaveBeenLastCalledWith(0)
    pointer('pointerup', slider)
    fireEvent.change(slider, { target: { value: '0.06' } })
    expect(mix.a.setTempo).toHaveBeenLastCalledWith(0.06)
  })

  // Each deck's controls wear its own colour, so B's tempo reads as B's at a glance.
  it("fills each tempo slider in its deck's colour", () => {
    const mix = mixOf()
    mix.a = { ...mix.a, tempo: 2 }
    mix.b = { ...mix.b, tempo: -3 }
    renderSection(mix)
    maximize()
    expect(deck('a').getByTestId('mix-tempo-fill').style.backgroundColor).toBe(
      'var(--color-accent)',
    )
    expect(deck('b').getByTestId('mix-tempo-fill').style.backgroundColor).toBe('var(--color-warn)')
  })

  // A DJM channel: trim and three EQ bands turned like knobs, each channel's own.
  it('turns each channel knob of the deck it belongs to', () => {
    const mix = mixOf()
    renderSection(mix)
    maximize()
    const mixer = within(screen.getByTestId('mix-mixer'))
    const hi = mixer.getByTestId('mix-knob-b-hi')
    pointer('pointerdown', hi, 200)
    pointer('pointermove', hi, 120)
    pointer('pointerup', hi, 120)
    expect(vi.mocked(mix.b.setHi).mock.lastCall?.[0]).toBeGreaterThan(0.5)
    fireEvent.keyDown(mixer.getByTestId('mix-knob-a-trim'), { key: 'ArrowUp' })
    expect(vi.mocked(mix.a.setTrim).mock.lastCall?.[0]).toBeCloseTo(0.55, 6)
    fireEvent.keyDown(mixer.getByTestId('mix-knob-a-mid'), { key: 'ArrowDown' })
    expect(vi.mocked(mix.a.setMid).mock.lastCall?.[0]).toBeCloseTo(0.45, 6)
    fireEvent.doubleClick(mixer.getByTestId('mix-knob-b-low'))
    expect(mix.b.setLow).toHaveBeenCalledWith(0.5)
    expect(mix.a.setHi).not.toHaveBeenCalled()
    expect(mixer.getByTestId('mix-knob-a-low')).toHaveAccessibleName(
      i18n.t('editor.matchingMixOnDeck', { control: 'LOW', letter: 'A' }),
    )
  })

  // The meter is how the DJ sees one channel run hotter than the other before it is heard:
  // it moves with the deck that sounds, turns amber near the top, and a stopped deck draws
  // no frames for it.
  it('shows a level meter per channel while it plays', async () => {
    const mix = mixOf()
    mix.a = { ...mix.a, playing: true, level: () => 0.9 }
    const readB = vi.fn(() => 0.7)
    mix.b = { ...mix.b, level: readB }
    renderSection(mix, { strict: true })
    maximize()
    const mixer = within(screen.getByTestId('mix-mixer'))
    const a = mixer.getByTestId('mix-meter-a')
    await waitFor(() => expect(a).toHaveAttribute('data-level', '0.90'))
    const lit = a.querySelectorAll('[data-on]')
    expect(lit.length).toBeGreaterThan(0)
    expect([...lit].some((s) => s.getAttribute('data-hot') === 'true')).toBe(true)
    const b = mixer.getByTestId('mix-meter-b')
    expect(b).toHaveAttribute('data-level', '0.00')
    expect(b.querySelectorAll('[data-on]')).toHaveLength(0)
    expect(readB).not.toHaveBeenCalled()
  })

  // A band turned all the way down is gone from the mix, the bass swapped out: the DJ must
  // see it at a glance, without reading the knob's angle.
  it('marks a knob turned all the way down', () => {
    const mix = mixOf()
    mix.b = { ...mix.b, low: 0, hi: 0.01 }
    renderSection(mix)
    maximize()
    const mixer = within(screen.getByTestId('mix-mixer'))
    expect(mixer.getByTestId('mix-knob-b-low')).toHaveAttribute('data-cut', 'true')
    expect(mixer.getByTestId('mix-knob-b-hi')).not.toHaveAttribute('data-cut')
    expect(mixer.getByTestId('mix-knob-a-low')).not.toHaveAttribute('data-cut')
  })

  // The channel faders ride each deck's level; the crossfader blends the two.
  it('hands the channel faders and the crossfader to the mix', () => {
    const mix = mixOf()
    renderSection(mix)
    maximize()
    fireEvent.change(screen.getByTestId('mix-channel-b'), { target: { value: '40' } })
    expect(mix.b.setFader).toHaveBeenCalledWith(0.4)
    expect(mix.a.setFader).not.toHaveBeenCalled()
    fireEvent.change(screen.getByTestId('mix-fader'), { target: { value: '25' } })
    expect(mix.setFade).toHaveBeenCalledWith(0.25)
  })

  // Quantize belongs to both decks, so it sits in the header over them.
  it('hands quantize to the mix from the header', () => {
    const mix = mixOf()
    renderSection(mix)
    expect(screen.queryByTestId('mix-quantize')).toBeNull()
    maximize()
    expect(screen.getByTestId('mix-quantize')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByTestId('mix-quantize'))
    expect(mix.setQuantize).toHaveBeenCalledWith(false)
  })

  // The countdown a DJ reads before bringing the other track in: bars to this deck's next
  // drop, gone once the last one has passed. It sits inside the wave so the lane can stay low.
  it('counts each lane down to its next drop inside the lane', async () => {
    const mix = mixOf()
    mix.a = { ...mix.a, drops: [20_000], position: () => 4_000 }
    mix.b = { ...mix.b, drops: [2_000], position: () => 4_000 }
    renderSection(mix)
    maximize()
    await waitFor(() =>
      expect(lane('a').getByTestId('mix-to-drop')).toHaveTextContent('drop in 8.0 bars'),
    )
    expect(lane('b').queryByTestId('mix-to-drop')).toBeNull()
    expect(lane('b').getByTestId('mix-to-drop-sizer')).toBeInTheDocument()
    expect(lane('a').getByTestId('mix-detail-slot')).toContainElement(
      lane('a').getByTestId('mix-to-drop'),
    )
  })

  // B's wave in B's amber is what tells the two lanes apart at a glance, like the badge.
  it("draws B's wave in B's colour", async () => {
    renderSection(mixOf())
    maximize()
    await waitFor(() =>
      expect(lane('b').getByTestId('cue-detail')).toHaveAttribute('data-tone', 'amber'),
    )
    expect(lane('a').getByTestId('cue-detail')).toHaveAttribute('data-tone', 'accent')
  })

  // The DJ counts bars by eye to bring the other track in: each bar line of the wave carries
  // its number, counted from the track's first downbeat, wherever the grid starts.
  it("numbers each bar from the track's first downbeat", () => {
    const grid = Array.from({ length: 200 }, (_, i) => ({ ms: i * 500, beat: ((i + 2) % 4) + 1 }))
    renderSection(mixOf({ a: { ...deckOf(SEED), grid } }))
    maximize()
    const numbers = lane('a').getAllByTestId('mix-bar-number')
    expect(numbers[0]).toHaveTextContent(/^1$/)
    expect(numbers[0]).toHaveAttribute('data-ms', '1000')
    expect(numbers[1]).toHaveTextContent(/^2$/)
    expect(numbers[1]).toHaveAttribute('data-ms', '3000')
  })

  // With no grid there is no bar to count, and a number would claim one.
  it('shows no bar numbers on a track without a grid', () => {
    renderSection(mixOf({ b: { ...deckOf(ALIKE[0]), grid: [] } }))
    maximize()
    expect(lane('a').getAllByTestId('mix-bar-number').length).toBeGreaterThan(0)
    expect(lane('b').queryAllByTestId('mix-bar-number')).toHaveLength(0)
  })

  // The waves run edge to edge, A over B, one line marking now across both so the beats are
  // compared on it; each wave fills its lane rather than being cut at the lane's foot.
  it('stacks both waves full width under one line for now', () => {
    renderSection(mixOf())
    maximize()
    const lanes = screen.getByTestId('mix-lanes')
    expect(lanes).toContainElement(screen.getByTestId('mix-lane-a'))
    expect(lanes).toContainElement(screen.getByTestId('mix-lane-b'))
    expect(within(lanes).getByTestId('mix-now')).toBeInTheDocument()
    expect(lane('a').getByTestId('cue-detail')).toHaveStyle({ minHeight: '0' })
  })

  // Both drops breaking together is what the DJ is trying: told so while both play, or how
  // far off B is so they know which way to move it.
  it('tells whether the two drops land together while both play', async () => {
    const mix = mixOf()
    mix.a = { ...mix.a, playing: true, drops: [20_000], position: () => 4_000 }
    mix.b = { ...mix.b, playing: true, drops: [17_300], position: () => 1_000 }
    renderSection(mix)
    maximize()
    await waitFor(() =>
      expect(screen.getByTestId('mix-drops')).toHaveTextContent(
        i18n.t('editor.matchingMixTogether', { count: 8 }),
      ),
    )
    expect(screen.getByTestId('mix-drops')).toHaveAttribute('data-together', 'true')
    expect(screen.getByTestId('mix-drops').tagName).not.toBe('BUTTON')
    fireEvent.click(screen.getByTestId('mix-drops'))
    expect(mix.alignDrops).not.toHaveBeenCalled()
  })

  it('says how late B lands when the drops are apart', async () => {
    const mix = mixOf()
    mix.a = { ...mix.a, playing: true, drops: [20_000], position: () => 4_000 }
    mix.b = { ...mix.b, playing: true, drops: [17_750], position: () => 1_000 }
    renderSection(mix)
    maximize()
    await waitFor(() =>
      expect(screen.getByTestId('mix-drops')).toHaveTextContent(
        i18n.t('editor.matchingMixLate', { beats: '1.5' }),
      ),
    )
    expect(screen.getByTestId('mix-drops')).toHaveAttribute('data-together', 'false')
  })

  // Told the drops are apart, the DJ fixes it from the same place: the pill lines them up.
  it('lines the drops up from the pill when they are apart', async () => {
    const mix = mixOf()
    mix.a = { ...mix.a, playing: true, drops: [20_000], position: () => 4_000 }
    mix.b = { ...mix.b, playing: true, drops: [17_750], position: () => 1_000 }
    renderSection(mix)
    maximize()
    await waitFor(() => expect(screen.getByTestId('mix-drops').tagName).toBe('BUTTON'))
    expect(screen.getByTestId('mix-drops')).toHaveAccessibleName(i18n.t('editor.matchingMixLineUp'))
    fireEvent.click(screen.getByTestId('mix-drops'))
    expect(mix.alignDrops).toHaveBeenCalledTimes(1)
  })

  // Before pressing play the DJ can already put both decks where their drops will meet.
  it('offers to line the drops up while a deck is stopped', async () => {
    const mix = mixOf()
    mix.a = { ...mix.a, playing: true, drops: [20_000], position: () => 4_000 }
    mix.b = { ...mix.b, drops: [17_300], position: () => 1_000 }
    renderSection(mix)
    maximize()
    await waitFor(() =>
      expect(screen.getByTestId('mix-drops')).toHaveTextContent(i18n.t('editor.matchingMixLineUp')),
    )
    expect(screen.getByTestId('mix-drops')).not.toHaveAttribute('data-together')
    fireEvent.click(screen.getByTestId('mix-drops'))
    expect(mix.alignDrops).toHaveBeenCalledTimes(1)
  })

  it('says nothing about the drops when a deck has no drop ahead', async () => {
    const mix = mixOf()
    mix.a = { ...mix.a, playing: true, drops: [20_000], position: () => 4_000 }
    mix.b = { ...mix.b, drops: [500], position: () => 1_000 }
    renderSection(mix)
    maximize()
    await waitFor(() => expect(deck('a').getByTestId('mix-remaining')).toHaveTextContent('4:56.0'))
    expect(screen.getByTestId('mix-drops')).toBeEmptyDOMElement()
  })

  // The CDJ shows the beat of the bar, so the DJ puts both decks' 1 together by eye; a deck
  // with no grid has no bar to read and its row stays dark.
  it('shows on which beat of the bar each deck is, the 1 on the red bar line', async () => {
    const mix = mixOf({ b: { ...deckOf(ALIKE[0]), grid: [] } })
    mix.a = { ...mix.a, position: () => 1_000 }
    renderSection(mix)
    maximize()
    await waitFor(() =>
      expect(screen.getByTestId('mix-beat-a-3')).toHaveAttribute('data-on', 'true'),
    )
    expect(screen.getByTestId('mix-beat-a')).toHaveAttribute('aria-label', 'A, beat 3')
    for (const n of [1, 2, 3, 4])
      expect(screen.getByTestId(`mix-beat-b-${n}`)).not.toHaveAttribute('data-on', 'true')
  })

  it('lights B on its own beat of the bar', async () => {
    const mix = mixOf()
    mix.b = { ...mix.b, position: () => 1_500 }
    renderSection(mix)
    maximize()
    await waitFor(() =>
      expect(screen.getByTestId('mix-beat-b-4')).toHaveAttribute('data-on', 'true'),
    )
  })

  // Harmonic mixing at a glance: each deck says whether its key sits with the other's.
  it('tells whether each key fits the other deck', () => {
    const fits = mixOf({ b: deckOf({ ...ALIKE[0], key: '9A' }) })
    renderSection(fits)
    maximize()
    expect(deck('a').getByTestId('mix-key')).toHaveTextContent('8A')
    expect(deck('b').getByTestId('mix-key-hint')).toHaveTextContent(
      i18n.t('editor.matchingMixFits'),
    )
    cleanup()
    clearMaximizedSection()
    renderSection(mixOf({ b: deckOf({ ...ALIKE[0], key: '2B' }) }))
    maximize()
    expect(deck('b').getByTestId('mix-key-hint')).toHaveTextContent(
      i18n.t('editor.matchingMixClashes'),
    )
    expect(deck('b').getByTestId('mix-key-hint')).toHaveAttribute('data-fits', 'false')
  })

  // B is the track being tried against A, so the verdict is B's alone; on A it would only
  // repeat it. B mirrors A, its cover at the outer edge, so each deck reads from its side.
  it("mirrors deck B's header and says whether its key fits A", () => {
    renderSection(mixOf({ b: deckOf({ ...ALIKE[0], key: '9A' }) }))
    maximize()
    const head = deck('b').getByTestId('mix-head-b')
    expect(head).toHaveStyle({ flexDirection: 'row-reverse', textAlign: 'right' })
    expect(deck('a').getByTestId('mix-head-a')).toHaveStyle({ flexDirection: 'row' })
    expect(within(head).getByTestId('mix-key')).toHaveTextContent('9A')
    expect(within(head).getByTestId('mix-key-hint')).toHaveTextContent(
      i18n.t('editor.matchingMixFits'),
    )
    expect(within(head).getByTestId('mix-remaining')).toHaveTextContent('5:00.0')
    expect(within(head).getByTestId('mix-save-pair')).toBeInTheDocument()
    expect(head).toHaveTextContent('Kisses Of Fire')
  })

  it("says nothing about A's key fitting", () => {
    renderSection(mixOf({ b: deckOf({ ...ALIKE[0], key: '9A' }) }))
    maximize()
    const head = deck('a').getByTestId('mix-head-a')
    expect(within(head).getByTestId('mix-key')).toHaveTextContent('8A')
    expect(deck('a').queryByTestId('mix-key-hint')).toBeNull()
    expect(within(head).getByTestId('mix-remaining')).toBeInTheDocument()
  })

  it('gives no key hint when a key is unknown', () => {
    renderSection(mixOf())
    maximize()
    expect(deck('a').queryByTestId('mix-key-hint')).toBeNull()
    expect(deck('b').queryByTestId('mix-key')).toBeNull()
  })

  // Any track can go on B, not only the ones offered: the search finds it in the library
  // and loads it, stopped, for the DJ to place.
  it('loads a track found by the search onto B', () => {
    const mix = mixOf()
    renderSection(mix)
    maximize()
    const search = screen.getByTestId('mix-search')
    expect(search).toHaveAccessibleName(i18n.t('editor.matchingSearch', { program: 'rekordbox' }))
    fireEvent.change(search, { target: { value: 'rico' } })
    fireEvent.click(screen.getByTestId('mix-result'))
    expect(mix.load).toHaveBeenLastCalledWith(onDeck(ALIKE[1]))
    expect(mix.loadB).not.toHaveBeenCalled()
    expect(search).toHaveValue('')
  })

  it('loads the first track found on Enter', () => {
    const mix = mixOf()
    renderSection(mix)
    maximize()
    const search = screen.getByTestId('mix-search')
    fireEvent.change(search, { target: { value: 'natjwa' } })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(mix.load).toHaveBeenLastCalledWith(onDeck(ALIKE[2]))
  })

  // The offered candidates sit under the decks as chips, the one on B marked, one click from
  // being the next to try.
  it('loads a candidate chip onto B and marks the one loaded', () => {
    const mix = mixOf()
    renderSection(mix)
    maximize()
    const chips = screen.getAllByTestId('mix-chip')
    expect(chips.map((c) => c.textContent)).toEqual(
      ALIKE.map((t) => expect.stringContaining(t.title)),
    )
    expect(chips[0]).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(chips[2])
    expect(mix.load).toHaveBeenLastCalledWith(onDeck(ALIKE[2]))
  })

  // Walking the candidates with the arrows while the mix plays swaps the one heard, so the
  // DJ compares them one after another on the same beat.
  it('swaps the candidate heard as the arrows walk the chips while it plays', () => {
    const mix = mixOf({ playingId: '10' })
    renderSection(mix)
    maximize()
    const chips = screen.getAllByTestId('mix-chip')
    chips[0].focus()
    fireEvent.keyDown(chips[0], { key: 'ArrowDown' })
    expect(document.activeElement).toBe(chips[1])
    expect(mix.loadA).toHaveBeenLastCalledWith(onDeck(SEED))
    expect(mix.loadB).toHaveBeenLastCalledWith(onDeck(ALIKE[1]))
  })

  it('leaves the mix alone when the arrows walk the chips with nothing playing', () => {
    const mix = mixOf()
    renderSection(mix)
    maximize()
    const chips = screen.getAllByTestId('mix-chip')
    chips[0].focus()
    fireEvent.keyDown(chips[0], { key: 'ArrowDown' })
    expect(document.activeElement).toBe(chips[1])
    expect(mix.loadB).not.toHaveBeenCalled()
  })

  // Saving the pair is the reason to try the mix: the track on B becomes a Matching partner,
  // saved from B's own card, beside what it saves.
  it('saves the pair from deck B', () => {
    const { onAdd } = renderSection(mixOf())
    maximize()
    const save = deck('b').getByTestId('mix-save-pair')
    expect(save).toHaveTextContent(i18n.t('editor.matchingMixSave'))
    fireEvent.click(save)
    expect(onAdd).toHaveBeenCalledWith(onDeck(ALIKE[0]))
    expect(deck('a').queryByTestId('mix-save-pair')).toBeNull()
    expect(screen.queryByTestId('mix-match')).toBeNull()
  })

  // The decks draw the fine wave the cue editor shows full screen; the chips never ask for
  // it, so walking the candidates reads it only for the track loaded on B.
  it('reads the fine wave for the two loaded decks only', async () => {
    renderSection(mixOf())
    maximize()
    await waitFor(() => expect(window.api.cues.waveFine).toHaveBeenCalledWith('10'))
    expect(window.api.cues.waveFine).toHaveBeenCalledWith('1')
    expect(window.api.cues.waveFine).not.toHaveBeenCalledWith('11')
    expect(window.api.cues.waveFine).not.toHaveBeenCalledWith('12')
  })

  // Values that change as the deck plays must not move what stands beside them: the tempo
  // and the pitch hold their widest room on both decks.
  it('holds the tempo columns still on both decks', () => {
    renderSection(mixOf())
    maximize()
    for (const letter of ['a', 'b'] as const) {
      const sizer = deck(letter).getByTestId('mix-pitch-sizer')
      expect(sizer).toHaveTextContent('+88.88%')
      expect(deck(letter).getByTestId('mix-pitch-slot')).toContainElement(sizer)
      expect(deck(letter).getByTestId('mix-bpm-sizer')).toHaveTextContent('888.88')
    }
  })

  // The ring is the deck's place in the track at a glance, as on a CDJ's jog display.
  it("turns the platter's ring with the track", async () => {
    let at = 0
    const mix = mixOf()
    mix.a = { ...mix.a, playing: true, position: () => at }
    renderSection(mix)
    maximize()
    const platter = screen.getByTestId('mix-platter-a')
    expect(platter).toHaveAttribute('data-progress', '0.00')
    at = 60_000
    await waitFor(() => expect(platter).toHaveAttribute('data-progress', '0.20'))
    expect(screen.getByTestId('mix-platter-b')).toHaveAttribute('data-progress', '0.00')
  })

  // Vicent asked for djay 6's proportions: a platter a tenth of the window wide, whose cover
  // already sits in the deck's header, so it must not repeat it.
  it('draws a djay-sized platter without a cover', () => {
    renderSection(mixOf())
    maximize()
    for (const letter of ['a', 'b']) {
      const platter = screen.getByTestId(`mix-platter-${letter}`)
      expect(platter.style.width).toBe('clamp(112px, 10vw, 144px)')
      expect(platter.style.height).toBe('clamp(112px, 10vw, 144px)')
      expect(within(platter).queryByTestId(`mix-platter-cover-${letter}`)).toBeNull()
    }
    expect(screen.getByTestId('mix-mixer').style.height).toBe('clamp(112px, 10vw, 144px)')
    expect(screen.getByTestId('mix-pads-a').style.height).toBe('clamp(112px, 10vw, 144px)')
  })

  // The thick mark on the ring is where the track is, readable from across the booth.
  it("turns the platter's mark with the track", async () => {
    let at = 0
    const mix = mixOf()
    mix.a = { ...mix.a, playing: true, position: () => at }
    renderSection(mix)
    maximize()
    const mark = within(screen.getByTestId('mix-platter-a')).getByTestId('mix-platter-mark')
    expect(mark.style.transform).toBe('rotate(0deg)')
    at = 60_000
    await waitFor(() => expect(mark.style.transform).toBe('rotate(72deg)'))
    expect(
      within(screen.getByTestId('mix-platter-b')).getByTestId('mix-platter-mark').style.transform,
    ).toBe('rotate(0deg)')
  })

  // The glow says which deck is sounding without reading anything.
  it('lights the platter only while its deck plays', () => {
    const mix = mixOf()
    mix.a = { ...mix.a, playing: true }
    renderSection(mix)
    maximize()
    expect(screen.getByTestId('mix-platter-a')).toHaveAttribute('data-playing', 'true')
    expect(screen.getByTestId('mix-platter-b')).not.toHaveAttribute('data-playing')
  })

  // A named cue says what is there ("Drop", "Vocal in") so the DJ picks the pad without
  // remembering the letter; an empty pad keeps its letter so the free slot reads as one.
  it("names a pad after its cue and keeps an empty pad's letter", () => {
    const mix = mixOf()
    mix.a = { ...mix.a, cues: [{ ...cue(26_000, 1), name: 'Vocal in' }] }
    renderSection(mix)
    maximize()
    const pads = within(deck('a').getByTestId('mix-pads-a'))
    const named = pads.getByTestId('mix-pad-A')
    expect(named).toHaveTextContent('Vocal in')
    expect(named).toHaveTextContent('0:26')
    expect(hoverTooltip(named)).toBe('0:26')
    const empty = pads.getByTestId('mix-pad-B')
    expect(empty).toHaveAttribute('data-set', 'false')
    expect(empty).toHaveTextContent(/^B$/)
  })

  // The platter's centre is where the DJ looks while mixing: tempo, BPM and key; the key's
  // verdict is B's alone, since B is the track tried against A.
  it("shows tempo, BPM and key in the platter, the key's verdict only on B", () => {
    renderSection(
      mixOf({
        b: { ...deckOf({ ...ALIKE[0], key: '9A' }), liveBpm: 140, pitch: (140 / 137 - 1) * 100 },
      }),
    )
    maximize()
    const a = within(screen.getByTestId('mix-platter-a'))
    expect(a.getByTestId('mix-pitch')).toHaveTextContent('0.00%')
    expect(a.getByTestId('mix-bpm')).toHaveTextContent('140.00')
    expect(a.getByTestId('mix-platter-key')).toHaveTextContent('8A')
    expect(a.getByTestId('mix-platter-key')).not.toHaveAttribute('data-fits')
    const b = within(screen.getByTestId('mix-platter-b'))
    expect(b.getByTestId('mix-pitch')).toHaveTextContent('+2.19%')
    expect(b.getByTestId('mix-platter-key')).toHaveTextContent('9A')
    expect(b.getByTestId('mix-platter-key')).toHaveAttribute('data-fits', 'true')
    cleanup()
    clearMaximizedSection()
    renderSection(mixOf({ b: deckOf({ ...ALIKE[0], key: '2B' }) }))
    maximize()
    expect(
      within(screen.getByTestId('mix-platter-b')).getByTestId('mix-platter-key'),
    ).toHaveAttribute('data-fits', 'false')
  })

  // The redesign moves every control and drops none: each deck keeps its outer column, its
  // pads, its platter and its transport, B in the mirror of A, the mixer between the
  // platters and the crossfader between the transport rows.
  it('keeps every deck control, mirrored on B', () => {
    renderSection(mixOf())
    maximize()
    const places = {
      side: [
        'mix-sync',
        'mix-master',
        'mix-tempo',
        'mix-nudge-back',
        'mix-nudge-ahead',
        'mix-range',
        'mix-key-lock',
      ],
      pads: ['mix-pad-A', 'mix-pad-H'],
      transport: [
        'cues-play',
        'mix-cue',
        'mix-jump-back',
        'mix-jump-size',
        'mix-jump-ahead',
        'mix-loop',
        'mix-loop-size',
        'mix-call-prev',
        'mix-call-next',
      ],
    }
    for (const letter of ['a', 'b'] as const) {
      for (const [place, ids] of Object.entries(places)) {
        const box = deck(letter).getByTestId(`mix-${place}-${letter}`)
        for (const id of ids) expect(box).toContainElement(within(box).getByTestId(id))
      }
      expect(deck(letter).getAllByTestId(/^mix-pad-[A-H]$/)).toHaveLength(8)
      expect(deck(letter).getByTestId(`mix-platter-${letter}`)).toBeInTheDocument()
    }
    expect(screen.getByTestId('mix-strip-a')).toHaveStyle({ flexDirection: 'row' })
    expect(screen.getByTestId('mix-strip-b')).toHaveStyle({ flexDirection: 'row-reverse' })
    expect(screen.getByTestId('mix-transport-a')).toHaveStyle({ flexDirection: 'row' })
    expect(screen.getByTestId('mix-transport-b')).toHaveStyle({ flexDirection: 'row-reverse' })
    const precedes = (first: string, second: string) =>
      screen.getByTestId(first).compareDocumentPosition(screen.getByTestId(second)) &
      Node.DOCUMENT_POSITION_FOLLOWING
    expect(precedes('mix-platter-a', 'mix-mixer')).toBeTruthy()
    expect(precedes('mix-mixer', 'mix-platter-b')).toBeTruthy()
    expect(precedes('mix-transport-a', 'mix-fader')).toBeTruthy()
    expect(precedes('mix-fader', 'mix-transport-b')).toBeTruthy()
    expect(within(screen.getByTestId('mix-mixer')).queryByTestId('mix-fader')).toBeNull()
  })

  it('names its controls', () => {
    renderSection(mixOf())
    maximize()
    expect(screen.getByTestId('mix-fader')).toHaveAccessibleName(i18n.t('editor.matchingMixFader'))
    expect(deck('b').getByTestId('mix-sync')).toHaveAccessibleName(i18n.t('editor.matchingMixSync'))
    expect(deck('b').getByTestId('mix-key-lock')).toHaveAccessibleName(
      i18n.t('editor.matchingMixKeyLock'),
    )
    expect(deck('b').getByTestId('mix-nudge-back')).toHaveAccessibleName(
      i18n.t('editor.matchingMixNudgeBack'),
    )
    expect(deck('b').getByTestId('mix-tempo')).toHaveAccessibleName(
      i18n.t('editor.matchingMixTempo'),
    )
    expect(screen.getByTestId('mix-channel-a')).toHaveAccessibleName(
      i18n.t('editor.matchingMixOnDeck', {
        control: i18n.t('editor.matchingMixChannel'),
        letter: 'A',
      }),
    )
    expect(screen.getByTestId('mix-deck-b')).toHaveAccessibleName(
      i18n.t('editor.matchingMixDeck', { letter: 'B' }),
    )
  })
})

describe('the decks in a short window', () => {
  const windowHeight = (height: number) => {
    window.innerHeight = height
    window.matchMedia = vi.fn((query: string) => ({
      matches: height < 860 && query === '(max-height: 859px)',
    })) as unknown as typeof window.matchMedia
  }
  const resizeTo = (height: number) =>
    act(() => {
      windowHeight(height)
      window.dispatchEvent(new Event('resize'))
    })

  afterEach(() => {
    window.innerHeight = 768
    // @ts-expect-error jsdom has no matchMedia of its own
    delete window.matchMedia
  })

  // The list below the decks needs at least 5 rows: the decks give height back, never a control.
  it('compacts the decks in a short window and keeps every control', () => {
    windowHeight(700)
    renderSection(mixOf())
    maximize()
    expect(screen.getByTestId('mix-decks')).toHaveAttribute('data-compact', 'true')
    expect(screen.getByTestId('mix-lanes')).toHaveStyle({ gridTemplateRows: '64px 64px' })
    expect(screen.getByTestId('mix-platter-a')).toHaveStyle({ width: '112px', height: '112px' })
    expect(screen.getByTestId('mix-pads-a')).toHaveStyle({ height: '112px' })
    expect(screen.getByTestId('mix-mixer')).toHaveStyle({ height: '112px' })
    for (const letter of ['a', 'b'] as const) {
      const side = deck(letter).getByTestId(`mix-side-${letter}`)
      const main = within(side).getByTestId(`mix-side-main-${letter}`)
      const tempo = within(side).getByTestId(`mix-side-tempo-${letter}`)
      for (const id of ['mix-sync', 'mix-master', 'mix-side-bpm'])
        expect(main).toContainElement(within(main).getByTestId(id))
      for (const id of [
        'mix-tempo',
        'mix-nudge-back',
        'mix-nudge-ahead',
        'mix-range',
        'mix-key-lock',
      ])
        expect(tempo).toContainElement(within(tempo).getByTestId(id))
    }
  })

  // Growing the window back must not leave the decks squeezed for no reason.
  it('returns to full decks when the window grows', () => {
    windowHeight(700)
    renderSection(mixOf())
    maximize()
    resizeTo(1000)
    expect(screen.getByTestId('mix-decks')).not.toHaveAttribute('data-compact')
    expect(screen.getByTestId('mix-lanes')).toHaveStyle({ gridTemplateRows: '88px 88px' })
    expect(screen.getByTestId('mix-platter-a').style.height).toBe('clamp(112px, 10vw, 144px)')
    expect(screen.queryByTestId('mix-side-main-a')).toBeNull()
    // An inline row direction would beat flex-col and lay the full column's controls side by side.
    for (const letter of ['a', 'b']) {
      expect(screen.getByTestId(`mix-side-${letter}`).style.flexDirection).toBe('')
    }
  })
})

describe('the decks in the player', () => {
  function renderPlayer(mix: MixDecks, onList = vi.fn()): { onList: typeof onList } {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MixDecksView mix={mix} compact={false} onList={onList} />
      </QueryClientProvider>,
    )
    return { onList }
  }

  // A pair is kept in one library, so A and B from two programs cannot be saved as one; the
  // button stays where it is, dimmed, and says why instead of vanishing.
  it('keeps the pair button off when A and B come from different programs', () => {
    const onSave = vi.fn()
    const mix = mixOf()
    mix.b = { ...mix.b, track: { ...ALIKE[0], program: 'traktor' } }
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MixDecksView mix={mix} compact={false} onList={vi.fn()} onSave={onSave} />
      </QueryClientProvider>,
    )
    const save = deck('b').getByTestId('mix-save-pair')
    expect(save).toHaveAttribute('aria-disabled', 'true')
    expect(save).toHaveAccessibleName(i18n.t('editor.matchingMixSave'))
    expect(save).toHaveAccessibleDescription(i18n.t('player.otherPrograms'))
    // A dimmed control that takes no pointer can raise no tooltip in the browser; jsdom
    // ignores CSS, so the class that would swallow the hover is checked here.
    expect(save).not.toHaveClass('aria-disabled:pointer-events-none')
    expect(hoverTooltip(save)).toBe(i18n.t('player.otherPrograms'))
    fireEvent.click(save)
    expect(onSave).not.toHaveBeenCalled()
  })

  // In the player the decks are not a full screen to leave but one of the tab's two views, so
  // the bar's way out names the view it goes back to.
  it('goes back to the list from the bar, which reads Lista', () => {
    const { onList } = renderPlayer(mixOf())
    expect(screen.getByTestId('mix-exit')).toHaveTextContent(i18n.t('player.list'))
    fireEvent.click(screen.getByTestId('mix-exit'))
    expect(onList).toHaveBeenCalledTimes(1)
  })

  // The list sits under the decks in the player and is how the DJ finds the next track, so
  // its arrows and its rows' Return stay its own; Space still starts both decks.
  it('leaves the list its keys and keeps Space for both decks', () => {
    const mix = mixOf()
    renderPlayer(mix)
    const row = document.createElement('div')
    row.setAttribute('role', 'option')
    row.tabIndex = 0
    const rowKey = vi.fn()
    row.addEventListener('keydown', rowKey)
    document.body.append(row)
    row.focus()
    fireEvent.keyDown(row, { key: 'Enter' })
    expect(rowKey).toHaveBeenCalled()
    expect(mix.a.play).not.toHaveBeenCalled()
    expect(runKeyClaim('next')).toBe(false)
    expect(runKeyClaim('list-top')).toBe(false)
    expect(runKeyClaim('play')).toBe(true)
    expect(mix.a.play).toHaveBeenCalled()
    expect(mix.b.play).toHaveBeenCalled()
    row.remove()
  })

  // The player's decks change only when the DJ loads a track on them, never on their own.
  it('loads nothing on the decks by itself', () => {
    const mix = mixOf()
    renderPlayer(mix)
    expect(mix.loadA).not.toHaveBeenCalled()
    expect(mix.loadB).not.toHaveBeenCalled()
    expect(mix.load).not.toHaveBeenCalled()
  })
})
