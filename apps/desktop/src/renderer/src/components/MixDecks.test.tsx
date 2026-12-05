// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CollectionTrack, TrackCueRow } from '../../../shared/types'
import { clearMaximizedSection } from '../hooks/useEditorSections'
import type { MixDeckControls, MixDecks } from '../hooks/useMixDecks'
import i18n from '../i18n'
import { MatchingSection } from './MatchingSection'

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

const GRID = Array.from({ length: 600 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
const cue = (ms: number, kind: number, color: number | null = null): TrackCueRow => ({
  id: `${ms}-${kind}`,
  ms,
  kind,
  color,
})

function deckOf(track: CollectionTrack | undefined, cues: TrackCueRow[] = []): MixDeckControls {
  return {
    track,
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
  }
}

function mixOf(over: Partial<MixDecks> = {}): MixDecks {
  return {
    a: deckOf(SEED, [cue(4_000, 0), cue(8_000, 1)]),
    b: { ...deckOf(ALIKE[0], [cue(6_000, 0), cue(10_000, 2)]), sync: true },
    playingId: null,
    load: vi.fn(),
    mix: vi.fn(),
    master: 'a',
    setMaster: vi.fn(),
    bars: 16,
    setBars: vi.fn(),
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
  } as unknown as typeof window.api
})

afterEach(() => {
  cleanup()
  clearMaximizedSection()
})

function renderSection(
  mix: MixDecks,
  { onMix = vi.fn(), onAdd = vi.fn(), similar = ALIKE, strict = false } = {},
): { onMix: typeof onMix; onAdd: typeof onAdd } {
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
          mixSeed={SEED}
          mixPlayingId={mix.playingId}
          onMix={onMix}
          onPick={vi.fn()}
          onRemove={vi.fn()}
          onToggle={vi.fn()}
          onAdd={onAdd}
          onDismiss={vi.fn()}
        />
      </QueryClientProvider>
    </Wrap>,
  )
  return { onMix, onAdd }
}

const maximize = () =>
  act(() => {
    fireEvent.click(document.querySelector('[data-maximize-for="matching"]') as HTMLElement)
  })

const deck = (letter: 'a' | 'b') => within(screen.getByTestId(`mix-deck-${letter}`))

describe('the two decks full screen', () => {
  // The decks need the whole window, as the cue editor does; folded, the section stays a list.
  it('opens from the section header with the editor track on A and the candidate on B', () => {
    renderSection(mixOf())
    expect(screen.queryByTestId('mix-decks')).toBeNull()
    maximize()
    expect(screen.getByTestId('mix-deck-a')).toHaveTextContent('Here We Go')
    expect(screen.getByTestId('mix-deck-b')).toHaveTextContent('Kisses Of Fire')
  })

  // The DJ mixes from where each track's cues are: both decks draw their hot cues and CALLs
  // the way the cue editor does, on the zoomed wave and on the whole track.
  it('draws each track with its own hot cues and CALLs', () => {
    renderSection(mixOf())
    maximize()
    expect(deck('a').getByTestId('cue-detail-hot-A')).toBeInTheDocument()
    expect(deck('a').getByTestId('cue-detail-call-4000')).toBeInTheDocument()
    expect(deck('a').getByTestId('cue-wave-hot-A')).toBeInTheDocument()
    expect(deck('a').getByTestId('cue-wave-call-4000')).toBeInTheDocument()
    expect(deck('b').getByTestId('cue-detail-hot-B')).toBeInTheDocument()
    expect(deck('b').getByTestId('cue-wave-call-6000')).toBeInTheDocument()
    expect(deck('b').queryByTestId('cue-wave-call-4000')).toBeNull()
  })

  // Opening full screen shows the next track to try already on B, so the DJ sees its cues
  // before pressing anything.
  it('loads the candidate the section offers onto B', () => {
    const mix = mixOf({ b: deckOf(undefined) })
    renderSection(mix)
    maximize()
    expect(mix.load).toHaveBeenCalledWith(ALIKE[0])
    expect(screen.getByTestId('mix-deck-b')).toHaveTextContent('Kisses Of Fire')
  })

  // With no candidate B keeps its place and says how to fill it, so nothing jumps when one
  // is loaded.
  it('holds an empty B the size of a loaded one', () => {
    const mix = mixOf({ b: deckOf(undefined) })
    renderSection(mix, { similar: [] })
    maximize()
    expect(mix.load).toHaveBeenCalledWith(undefined)
    expect(deck('b').getByTestId('mix-deck-empty')).toHaveTextContent(
      i18n.t('editor.matchingMixEmpty'),
    )
    expect(deck('b').getByTestId('mix-cue')).toHaveAttribute('aria-disabled', 'true')
    expect(deck('b').getByTestId('mix-detail-slot')).toBeInTheDocument()
  })

  // Each deck is a CDJ of its own: its buttons move that deck and never the other.
  it('plays, cues and jumps the deck whose buttons are pressed', () => {
    const mix = mixOf()
    renderSection(mix)
    maximize()
    fireEvent.click(deck('a').getByTestId('cues-play'))
    expect(mix.a.toggle).toHaveBeenCalled()
    expect(mix.b.toggle).not.toHaveBeenCalled()
    expect(within(screen.getByTestId('mix-bar')).queryByTestId('cues-play')).toBeNull()
    fireEvent.click(deck('b').getByTestId('mix-cue'))
    expect(mix.b.cue).toHaveBeenCalled()
    fireEvent.click(deck('b').getByTestId('mix-call-prev'))
    expect(mix.b.jumpCall).toHaveBeenCalledWith(-1)
    fireEvent.click(deck('a').getByTestId('mix-call-next'))
    expect(mix.a.jumpCall).toHaveBeenCalledWith(1)
    fireEvent.click(deck('b').getByTestId('mix-pad-B'))
    expect(mix.b.jumpHot).toHaveBeenCalledWith(1)
  })

  // A pad with no hot cue behind it has nowhere to go: it shows dimmed and does nothing.
  it('leaves the pads without a hot cue off', () => {
    const mix = mixOf()
    renderSection(mix)
    maximize()
    expect(deck('a').getByTestId('mix-pad-A')).toHaveAttribute('data-set', 'true')
    const empty = deck('a').getByTestId('mix-pad-B')
    expect(empty).toBeDisabled()
    fireEvent.click(empty)
    expect(mix.a.jumpHot).not.toHaveBeenCalled()
  })

  // Clicking the whole track moves the deck there, as on a CDJ's needle search.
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

  it('seeks the deck from its overview', () => {
    const mix = mixOf()
    renderSection(mix)
    maximize()
    fireEvent.mouseDown(deck('b').getByTestId('cue-wave'), { button: 0, clientX: 0 })
    expect(mix.b.seek).toHaveBeenCalledWith(0)
    expect(mix.a.seek).not.toHaveBeenCalled()
  })

  // Synced, B plays at A's tempo: the DJ reads the tempo heard and how far B was pitched.
  it('shows B at the tempo it plays and hands sync and key lock to the mix', () => {
    const mix = mixOf({
      b: { ...deckOf(ALIKE[0]), sync: true, liveBpm: 140, pitch: (140 / 137 - 1) * 100 },
    })
    renderSection(mix)
    maximize()
    expect(deck('b').getByTestId('mix-bpm')).toHaveTextContent('140.00')
    expect(deck('b').getByTestId('mix-pitch')).toHaveTextContent('+2.19%')
    expect(deck('a').getByTestId('mix-bpm')).toHaveTextContent('140.00')
    expect(deck('a').queryByTestId('mix-sync')).toBeNull()
    fireEvent.click(deck('b').getByTestId('mix-sync'))
    expect(mix.b.setSync).toHaveBeenCalledWith(false)
    fireEvent.click(deck('b').getByTestId('mix-key-lock'))
    expect(mix.b.setKeyLock).toHaveBeenCalledWith(false)
  })

  // Quantize, the crossfader and the run-up the rows' ▶ cues from belong to both decks.
  it('hands quantize, the crossfader, the run-up and the pairing to the mix', () => {
    const mix = mixOf()
    const { onAdd } = renderSection(mix)
    maximize()
    expect(screen.getByTestId('mix-quantize')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByTestId('mix-quantize'))
    expect(mix.setQuantize).toHaveBeenCalledWith(false)
    fireEvent.change(screen.getByTestId('mix-fader'), { target: { value: '25' } })
    expect(mix.setFade).toHaveBeenCalledWith(0.25)
    fireEvent.click(screen.getByTestId('mix-run-up-8'))
    expect(mix.setBars).toHaveBeenCalledWith(8)
    fireEvent.click(screen.getByTestId('mix-match'))
    expect(onAdd).toHaveBeenCalledWith(ALIKE[0])
  })

  // The decks draw the fine wave the cue editor shows full screen; the rows never ask for
  // it, so walking the candidates reads it only for the track loaded on B.
  it('reads the fine wave for the two loaded decks only', async () => {
    renderSection(mixOf())
    maximize()
    await waitFor(() => expect(window.api.cues.waveFine).toHaveBeenCalledWith('10'))
    expect(window.api.cues.waveFine).toHaveBeenCalledWith('1')
    expect(window.api.cues.waveFine).not.toHaveBeenCalledWith('11')
    expect(window.api.cues.waveFine).not.toHaveBeenCalledWith('12')
  })

  // Turning SYNC on or off must not move the tempo the DJ reads, and A's tempo stands right
  // above B's: both headers hold the pitch slot at its widest, and A holds the room of B's
  // SYNC and key lock.
  it('holds the tempo columns still and aligned on both decks', () => {
    renderSection(mixOf())
    maximize()
    for (const letter of ['a', 'b'] as const) {
      const sizer = deck(letter).getByTestId('mix-pitch-sizer')
      expect(sizer).toHaveTextContent('+88.88%')
      expect(deck(letter).getByTestId('mix-pitch-slot')).toContainElement(sizer)
      expect(deck(letter).getByTestId('mix-bpm-sizer')).toHaveTextContent('888.88')
    }
    expect(deck('b').queryByTestId('mix-pitch')).toBeNull()
    const ghost = deck('a').getByTestId('mix-sync-placeholder')
    expect(ghost).toHaveAttribute('aria-hidden', 'true')
    expect(ghost).toHaveClass('invisible')
    expect(deck('b').queryByTestId('mix-sync-placeholder')).toBeNull()
  })

  // Walking the candidates with the arrows while the mix plays swaps the one heard, so the
  // DJ compares them one after another on the same beat.
  it('swaps the candidate heard as the arrows walk the rows while it plays', () => {
    const { onMix } = renderSection(mixOf({ playingId: '10' }))
    maximize()
    const rows = within(screen.getByTestId('matching-similar')).getAllByTestId(
      'matching-similar-match',
    )
    rows[0].focus()
    fireEvent.keyDown(rows[0], { key: 'ArrowDown' })
    expect(document.activeElement).toBe(rows[1])
    expect(onMix).toHaveBeenLastCalledWith(ALIKE[1])
  })

  it('leaves the mix alone when the arrows walk the rows with nothing playing', () => {
    const { onMix } = renderSection(mixOf())
    maximize()
    const rows = screen.getAllByTestId('matching-similar-match')
    rows[0].focus()
    fireEvent.keyDown(rows[0], { key: 'ArrowDown' })
    expect(onMix).not.toHaveBeenCalled()
  })

  it('names its controls', () => {
    renderSection(mixOf())
    maximize()
    expect(screen.getByTestId('mix-fader')).toHaveAccessibleName(i18n.t('editor.matchingMixFader'))
    expect(deck('b').getByTestId('mix-sync')).toHaveAccessibleName(i18n.t('editor.matchingMixSync'))
    expect(deck('b').getByTestId('mix-key-lock')).toHaveAccessibleName(
      i18n.t('editor.matchingMixKeyLock'),
    )
    expect(screen.getByTestId('mix-deck-b')).toHaveAccessibleName(
      i18n.t('editor.matchingMixDeck', { letter: 'B' }),
    )
  })
})
