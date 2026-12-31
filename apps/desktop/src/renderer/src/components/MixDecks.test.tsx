// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { type ComponentProps, Profiler, StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveBindings } from '../../../shared/shortcutDefaults'
import type { CollectionTrack, TrackCueRow } from '../../../shared/types'
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts'
import type { DeckTrack, MixDeckControls, MixDecks } from '../hooks/useMixDecks'
import i18n from '../i18n'
import es from '../i18n/locales/es.json'
import { clearDraggedRows, setDraggedRows } from '../lib/reorderDrag'
import { runKeyClaim } from '../lib/spaceClaim'
import { hoverTooltip } from '../test/tooltip'
import { MixDecks as MixDecksView, PlayerDecks } from './MixDecks'
import { PHONES_PX, PlayerDecksPlaceholder } from './PlayerDecksFrame'

const knobRenders = vi.hoisted(() => ({ count: 0 }))
const playerCommits = vi.hoisted(() => ({ count: 0 }))
vi.mock('./Knob', async (load) => {
  const real = await load<typeof import('./Knob')>()
  return {
    ...real,
    Knob: (props: Parameters<typeof real.Knob>[0]) => {
      knobRenders.count++
      return real.Knob(props)
    },
  }
})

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
    unopened: null,
    cues: track ? cues : [],
    grid: track ? GRID : [],
    durationMs: track ? 300_000 : 0,
    ready: !!track,
    decodedMs: Number.POSITIVE_INFINITY,
    bpm: track?.bpm,
    drops: [],
    provisional: false,
    measuring: false,
    liveBpm: track?.bpm,
    pitch: 0,
    tempo: 0,
    setTempo: vi.fn(),
    range: 10,
    setRange: vi.fn(),
    sync: false,
    setSync: vi.fn(),
    keyLock: true,
    keyLockAvailable: true,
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
    cueOn: false,
    setCueOn: vi.fn(),
    nudge: vi.fn(),
    jump: vi.fn(),
    beatJump: 16,
    setBeatJump: vi.fn(),
    loop: vi.fn(),
    loopState: { on: false, beats: 8, startMs: 0, endMs: 0 },
    setLoopBeats: vi.fn(),
    play: vi.fn(),
    pause: vi.fn(),
    toggle: vi.fn(),
    seek: vi.fn(() => true),
    cue: vi.fn(),
    cueRelease: vi.fn(),
    jumpCall: vi.fn(),
    jumpHot: vi.fn(),
    position: () => 0,
    placement: () => 0,
    levels: () => [0, 0],
  }
}

function mixOf(over: Partial<MixDecks> = {}): MixDecks {
  return {
    a: deckOf(SEED, [cue(4_000, 0), cue(8_000, 1)]),
    b: { ...deckOf(ALIKE[0], [cue(6_000, 0), cue(10_000, 2)]), sync: true },
    loadA: vi.fn(),
    loadB: vi.fn(),
    tryMix: vi.fn(),
    alignDrops: vi.fn(),
    master: 'a',
    setMaster: vi.fn(),
    quantize: true,
    setQuantize: vi.fn(),
    fade: 0.5,
    setFade: vi.fn(),
    headphones: false,
    cueLive: true,
    cueMix: 0.5,
    setCueMix: vi.fn(),
    phonesLevel: 0.75,
    setPhonesLevel: vi.fn(),
    eject: vi.fn(),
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

afterEach(cleanup)

beforeEach(() => {
  HTMLElement.prototype.setPointerCapture = vi.fn()
  HTMLElement.prototype.releasePointerCapture = vi.fn()
})

function renderDecks(
  mix: MixDecks,
  {
    onSave = vi.fn(),
    strict = false,
    edit = {},
    covers,
    rows,
    overlayOpen = false,
    stacked,
    onToggleStacked,
  }: {
    stacked?: boolean
    onToggleStacked?: () => void
    onSave?: (track: CollectionTrack) => void
    strict?: boolean
    edit?: { a?: () => void; b?: () => void }
    covers?: { a?: string; b?: string }
    rows?: ComponentProps<typeof PlayerDecks>['rows']
    overlayOpen?: boolean
  } = {},
): { onSave: typeof onSave; unmount: () => void; rerender: (next: MixDecks) => void } {
  const Wrap = strict ? StrictMode : 'div'
  const client = new QueryClient()
  const tree = (decks: MixDecks) => (
    <Wrap>
      <QueryClientProvider client={client}>
        <Profiler id="player" onRender={() => playerCommits.count++}>
          <PlayerDecks
            mix={decks}
            onSave={onSave}
            edit={edit}
            covers={covers}
            rows={rows}
            overlayOpen={overlayOpen}
            stacked={stacked}
            onToggleStacked={onToggleStacked}
          />
        </Profiler>
      </QueryClientProvider>
    </Wrap>
  )
  const { unmount, rerender } = render(tree(mix))
  return { onSave, unmount, rerender: (next) => rerender(tree(next)) }
}

// Read left to right as drawn: in document order, with no row reversed, by style, class or
// order, between the items and the box, which is how B used to be A's buttons drawn backwards.
function readsInOrder(box: HTMLElement, ids: string[]): boolean {
  const items = ids.map((id) => within(box).getByTestId(id))
  const reversed = items.some((item) => {
    for (let at = item.parentElement; at && at !== box.parentElement; at = at.parentElement)
      if (
        at.style.flexDirection.endsWith('reverse') ||
        at.className.split(/\s+/).some((c) => /(^|:)(flex-(row|col)-reverse|order-)/.test(c))
      )
        return true
    return false
  })
  return (
    !reversed &&
    items.every(
      (item, i) =>
        i === 0 ||
        (items[i - 1].compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    )
  )
}

const sized = (el: HTMLElement, width: number, height: number) => {
  el.getBoundingClientRect = () => new DOMRect(0, 0, width, height)
}
const press = (type: string, el: HTMLElement, at: { clientX?: number; clientY?: number } = {}) =>
  fireEvent(
    el,
    new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: 1, ...at }),
  )
const grab = (el: HTMLElement, at: { clientX?: number; clientY?: number }) =>
  press('pointerdown', el, at)

const deck = (letter: 'a' | 'b') => within(screen.getByTestId(`mix-deck-${letter}`))
const lane = (letter: 'a' | 'b') => within(screen.getByTestId(`mix-lane-${letter}`))

// jsdom has no PointerEvent: a mouse event under the pointer's name carries the coordinates.
const pointer = (type: string, el: HTMLElement, clientY = 0) =>
  fireEvent(el, new MouseEvent(type, { bubbles: true, clientY, button: 0 }))

const openRange = (letter: 'a' | 'b') => {
  fireEvent.click(deck(letter).getByTestId('mix-pitch-menu'))
  return within(deck(letter).getByTestId(`mix-range-menu-${letter}`))
}

const pick = (trigger: HTMLElement, option: string) => {
  fireEvent.click(trigger)
  fireEvent.click(screen.getByTestId(option))
}

describe('the two decks', () => {
  // The DJ lines the beats up by eye: both zoomed waves stacked at the top, each with its
  // own cues, and each deck's whole track on its panel.
  it('draws each track with its own hot cues and CALLs', () => {
    renderDecks(mixOf())
    expect(lane('a').getByTestId('cue-detail-hot-A')).toBeInTheDocument()
    expect(lane('a').getByTestId('cue-detail-call-4000')).toBeInTheDocument()
    expect(deck('a').getByTestId('cue-wave-hot-A')).toBeInTheDocument()
    expect(deck('a').getByTestId('cue-wave-call-4000')).toBeInTheDocument()
    expect(lane('b').getByTestId('cue-detail-hot-B')).toBeInTheDocument()
    expect(deck('b').getByTestId('cue-wave-call-6000')).toBeInTheDocument()
    expect(deck('b').queryByTestId('cue-wave-call-4000')).toBeNull()
  })

  // With no candidate B keeps its place and says how to fill it, so nothing jumps when one
  // is loaded: the cover's square stays, and PLAY and saving are there but off.
  it('keeps an empty B the size of a loaded one, its PLAY disabled', () => {
    const mix = mixOf({ b: deckOf(undefined) })
    const { onSave } = renderDecks(mix)
    expect(deck('b').getByTestId('mix-deck-empty')).toHaveTextContent(
      i18n.t('player.dropHintNoKey'),
    )
    expect(deck('b').getByTestId('mix-cue')).toHaveAttribute('aria-disabled', 'true')
    expect(lane('b').getByTestId('mix-detail-slot')).toBeInTheDocument()
    expect(deck('b').getByTestId('mix-cover-b')).toHaveStyle({ width: '40px', height: '40px' })
    const play = deck('b').getByTestId('cues-play')
    expect(play).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(play)
    expect(mix.b.toggle).not.toHaveBeenCalled()
    const save = screen.getByTestId('mix-save-pair')
    expect(save).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(save)
    expect(onSave).not.toHaveBeenCalled()
  })

  // A DJ loads a track and presses PLAY at once, as on a CDJ: off while the track decoded (0.6 s
  // for a 6 min MP3 on disk, measured, longer on a NAS) the press was lost with nothing to show
  // it, and the deck had to be pressed again. PLAY is taken and the deck starts once it can sound.
  // CUE stays off: it places the cue where a deck stands, which a decoding deck cannot yet say.
  it('takes PLAY while the deck decodes, keeping CUE off and showing everything else it has read', () => {
    const mix = mixOf()
    mix.b = { ...mix.b, ready: false }
    renderDecks(mix)
    const play = deck('b').getByTestId('cues-play')
    expect(play).not.toHaveAttribute('aria-disabled')
    expect(deck('b').getByTestId('mix-cue')).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(play)
    expect(mix.b.toggle).toHaveBeenCalledOnce()
    expect(deck('b').getByTestId('mix-duration')).toBeInTheDocument()
    expect(deck('b').getByTestId('cue-wave-call-6000')).toBeInTheDocument()
    expect(lane('b').queryByTestId('mix-skeleton-detail')).toBeNull()
    expect(deck('a').getByTestId('cues-play')).not.toHaveAttribute('aria-disabled')
    expect(deck('a').getByTestId('mix-cue')).not.toHaveAttribute('aria-disabled')
  })

  // In the dark theme --color-hover and --color-panel-2 are the same #292e42, so a set pad that
  // hovered to the hover token did not change at all and gave no sign it was a button.
  it('lights a set pad on hover with a tone other than its tile', () => {
    renderDecks(mixOf())
    const pad = deck('a').getByTestId('mix-pad-A')
    expect(pad).toHaveAttribute('data-set', 'true')
    expect(pad).toHaveClass('bg-[var(--color-panel-2)]', 'hover:bg-[var(--color-line-strong)]')
    expect(pad.className).not.toContain('hover:bg-[var(--color-hover)]')
  })

  // A hot cue pressed while the track decodes was queued and sounded late, whenever the decode
  // ended: the pads are off with PLAY and CUE, dimmed in their place.
  it('keeps the hot-cue pads off while the deck decodes', () => {
    const mix = mixOf()
    mix.a = { ...mix.a, ready: false }
    renderDecks(mix)
    const pad = deck('a').getByTestId('mix-pad-A')
    expect(pad).toHaveAttribute('data-set', 'true')
    expect(pad).toBeDisabled()
    fireEvent.click(pad)
    expect(mix.a.jumpHot).not.toHaveBeenCalled()
  })

  // A deck plays while its track still decodes, and nothing waits for the decode: a hot cue past
  // what is decoded has nothing to sound yet. The deck lands a hot cue on the other deck's beat,
  // up to a beat past the mark, so a pad is on only with that beat decoded too: one lit that did
  // nothing read as a broken pad.
  it('keeps a hot cue off until the beat after it is decoded', () => {
    const mix = mixOf()
    const beatMs = 60_000 / 140
    mix.a = { ...mix.a, decodedMs: 8_000 + beatMs - 1 }
    renderDecks(mix)
    expect(deck('a').getByTestId('mix-pad-A')).toBeDisabled()

    cleanup()
    mix.a = { ...mix.a, decodedMs: 8_000 + beatMs }
    renderDecks(mix)

    expect(deck('a').getByTestId('mix-pad-A')).toBeEnabled()
  })

  // CALL ahead, a beat jump ahead and a loop set land past where the deck is: a button lit
  // where they land is not decoded did nothing, read as broken, as a pad would. Back is behind
  // the deck, decoded already, and a loop on is let go of anywhere.
  it('keeps CALL ahead, beat jump ahead and loop off until a beat past where they land is decoded', () => {
    const at = (decodedMs: number, loopOn = false, position = 0) => {
      cleanup()
      const mix = mixOf()
      mix.a = {
        ...mix.a,
        decodedMs,
        loopState: { on: loopOn, beats: 8, startMs: 0, endMs: 0 },
        placement: () => position,
      }
      renderDecks(mix)
      return (testid: string) => deck('a').getByTestId(testid).getAttribute('aria-disabled')
    }
    let off = at(3857)
    expect(off('mix-loop')).toBe('true')
    expect(off('mix-call-next')).toBe('true')
    expect(off('mix-jump-ahead')).toBe('true')
    expect(off('mix-call-prev')).toBeNull()
    expect(off('mix-jump-back')).toBeNull()
    expect(at(3857, true)('mix-loop')).toBeNull()

    off = at(3858)
    expect(off('mix-loop')).toBeNull()
    expect(off('mix-call-next')).toBe('true')
    off = at(4429)
    expect(off('mix-call-next')).toBeNull()
    expect(off('mix-jump-ahead')).toBe('true')
    expect(at(7286)('mix-jump-ahead')).toBeNull()

    off = at(7000, false, 5000)
    expect(off('mix-call-next')).toBe('true')
    expect(at(7000, false, 3800)('mix-call-next')).toBe('true')
    expect(off('mix-loop')).toBe('true')
  })

  // Doubling a loop going round sends its end further on from where it starts: a length whose
  // end is not decoded yet has nothing to go round. With no loop on the length only waits for
  // the next loop, which is judged when it is set.
  it("keeps a longer loop off until a beat past its end, from the loop's start, is decoded", () => {
    const at = (decodedMs: number, loopOn: boolean) => {
      cleanup()
      const mix = mixOf()
      mix.a = {
        ...mix.a,
        decodedMs,
        loopState: { on: loopOn, beats: 8, startMs: 1000, endMs: 5000 },
        position: () => 5000,
      }
      renderDecks(mix)
      return (testid: string) => deck('a').getByTestId(testid).getAttribute('aria-disabled')
    }
    expect(at(8285, true)('mix-loop-double')).toBe('true')
    expect(at(8285, true)('mix-loop-halve')).toBeNull()
    expect(at(8286, true)('mix-loop-double')).toBeNull()
    expect(at(0, false)('mix-loop-double')).toBeNull()
  })

  // A loop going round is drawn where it goes round, in its deck's colour, on the overview, the
  // deck's own wave and its lane in the pair: a 32-beat loop played on for 15 s before it first
  // went back, and with nothing drawn the press read as doing nothing.
  it("tints the loop going round in its deck's colour on every wave of that deck", () => {
    const mix = mixOf()
    mix.a = { ...mix.a, loopState: { on: true, beats: 8, startMs: 30_000, endMs: 60_000 } }
    mix.b = { ...mix.b, loopState: { on: true, beats: 8, startMs: 0, endMs: 3_000 } }
    renderDecks(mix)
    const zone = within(deck('a').getByTestId('mix-overview-a')).getByTestId('mix-overview-loop')
    expect(zone.style.left).toBe('10%')
    expect(zone.style.width).toBe('10%')
    expect(zone.style.getPropertyValue('--loop')).toBe('var(--color-accent)')
    for (const wave of [deck('a').getByTestId('mix-deck-wave-a'), screen.getByTestId('mix-lane-a')])
      expect(within(wave).getByTestId('cue-detail-loop').style.getPropertyValue('--loop')).toBe(
        'var(--color-accent)',
      )
    expect(
      within(screen.getByTestId('mix-lane-b'))
        .getByTestId('cue-detail-loop')
        .style.getPropertyValue('--loop'),
    ).toBe('var(--color-warn-label)')
  })

  // A press on the overview past what the deck has decoded is not taken: with nothing drawn,
  // the first seconds after loading read as a wave that ignores the click.
  it('dims the part of the overview the deck has not decoded yet, like a progress bar', () => {
    const mix = mixOf()
    mix.a = { ...mix.a, decodedMs: 75_000 }
    renderDecks(mix)
    const rest = within(deck('a').getByTestId('mix-overview-a')).getByTestId(
      'mix-overview-undecoded',
    )
    expect(rest.style.left).toBe('25%')
    expect(rest.style.right).toBe('0px')
    expect(
      within(deck('b').getByTestId('mix-overview-b')).queryByTestId('mix-overview-undecoded'),
    ).toBeNull()
  })

  it('draws no loop on a deck whose loop is off', () => {
    renderDecks(mixOf())
    expect(screen.queryByTestId('mix-overview-loop')).toBeNull()
    expect(screen.queryByTestId('cue-detail-loop')).toBeNull()
  })

  // A whole track has every place decoded: CALL ahead is on as it always was, wherever the
  // deck stands, past its last CALL too.
  it('keeps CALL ahead on wherever the deck stands once the track is decoded whole', () => {
    const mix = mixOf()
    mix.a = { ...mix.a, placement: () => 200_000 }
    renderDecks(mix)
    expect(deck('a').getByTestId('mix-call-next')).not.toHaveAttribute('aria-disabled')
  })

  // A click on the waveform the deck does not take (past what is decoded) leaves the head where
  // the deck is: drawn at the click first, it jumped there and back.
  it('draws the head at a click on the waveform only when the deck takes it', () => {
    const mix = mixOf()
    mix.a = { ...mix.a, seek: vi.fn(() => false) }
    renderDecks(mix)
    fireEvent.click(within(deck('a').getByTestId('mix-overview-a')).getByTestId('cue-wave-hot-A'))
    expect(mix.a.seek).toHaveBeenCalledWith(8_000, true)
    expect(deck('a').getByTestId('mix-remaining')).toHaveTextContent('5:00.0')

    cleanup()
    mix.a = { ...mix.a, seek: vi.fn(() => true) }
    renderDecks(mix)
    fireEvent.click(within(deck('a').getByTestId('mix-overview-a')).getByTestId('cue-wave-hot-A'))

    expect(deck('a').getByTestId('mix-remaining')).toHaveTextContent('4:52.0')
  })

  // The deck's keys are in its tooltips, so a DJ finds PLAY, CUE, SYNC and the pads' keys by
  // hovering what they press, as rekordbox shows them.
  // The CUE tooltip says all three things the button does, where its name stays short.
  it('tells in the CUE tooltip what pressing, stopping and holding it do', () => {
    renderDecks(mixOf())
    expect(hoverTooltip(deck('a').getByTestId('mix-cue'))).toBe(i18n.t('editor.matchingMixCueHelp'))
    expect(deck('a').getByTestId('mix-cue')).toHaveAttribute(
      'aria-label',
      i18n.t('editor.matchingMixCue'),
    )
  })

  it('names the key of each control in its tooltip', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PlayerDecks
          mix={mixOf({ b: { ...deckOf(ALIKE[0], [cue(6_000, 0), cue(10_000, 2)]), sync: true } })}
          onSave={vi.fn()}
          edit={{}}
          deckKeys={{
            'player-a-play': 'Z',
            'player-a-cue': 'A',
            'player-b-sync': 'Y',
            'player-a-pad-a': '1',
            'player-b-pad-b': '7',
          }}
        />
      </QueryClientProvider>,
    )
    expect(hoverTooltip(deck('a').getByTestId('cues-play'))).toContain('Z')
    expect(hoverTooltip(deck('a').getByTestId('mix-cue'))).toContain('A')
    expect(hoverTooltip(deck('b').getByTestId('mix-sync'))).toContain('Y')
    expect(hoverTooltip(deck('a').getByTestId('mix-pad-A'))).toContain('1')
    expect(hoverTooltip(deck('b').getByTestId('mix-pad-B'))).toContain('7')
    expect(hoverTooltip(deck('b').getByTestId('cues-play'))).toBe(i18n.t('editor.cues.play'))
  })

  // The rows lost their →A and →B: an empty deck says how a track gets there, by dragging it
  // or with its own key.
  it('the empty deck says how to load it', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PlayerDecks
          mix={mixOf({ a: deckOf(undefined), b: deckOf(undefined) })}
          onSave={vi.fn()}
          edit={{}}
          loadKeys={{ a: '⇧←', b: '⇧→' }}
        />
      </QueryClientProvider>,
    )
    expect(deck('a').getByTestId('mix-deck-empty')).toHaveTextContent(
      i18n.t('player.dropHint', { key: '⇧←' }),
    )
    expect(deck('b').getByTestId('mix-deck-empty')).toHaveTextContent(
      i18n.t('player.dropHint', { key: '⇧→' }),
    )
  })

  // The DJ finds a deck by its cover, at the head of the deck, with its PLAY and CUE below in
  // the transport row, PLAY lit in the deck's colour while it plays.
  it('heads each deck with its cover, above its PLAY and CUE', () => {
    const mix = mixOf()
    mix.a = { ...mix.a, playing: true }
    renderDecks(mix)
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

  // A WAV carries no art, and the list fills its tile with Music's copy: the deck heads with the
  // cover the row showed, or the track the DJ just picked by its art came up blank on the deck.
  it('heads a deck with the cover its row showed, the file carrying none', () => {
    renderDecks(mixOf(), { covers: { a: 'data:image/jpeg;base64,QQ==' } })
    const art = deck('a').getByTestId('mix-cover-a').querySelector('img')
    expect(art).toHaveAttribute('src', 'data:image/jpeg;base64,QQ==')
    expect(window.api.readCover).not.toHaveBeenCalledWith('/m/seed.wav')
  })

  // Each deck is a CDJ of its own: its buttons move that deck and never the other.
  it('plays, cues and jumps the deck whose buttons are pressed', () => {
    const mix = mixOf()
    renderDecks(mix)
    fireEvent.click(deck('a').getByTestId('cues-play'))
    expect(mix.a.toggle).toHaveBeenCalled()
    expect(mix.b.toggle).not.toHaveBeenCalled()
    fireEvent.click(deck('b').getByTestId('cues-play'))
    expect(mix.b.toggle).toHaveBeenCalled()
    expect(within(screen.getByTestId('mix-mixer')).queryByTestId('cues-play')).toBeNull()
    fireEvent.pointerDown(deck('b').getByTestId('mix-cue'))
    expect(mix.b.cue).toHaveBeenCalled()
    expect(mix.b.cueRelease).not.toHaveBeenCalled()
    fireEvent.pointerUp(deck('b').getByTestId('mix-cue'))
    expect(mix.b.cueRelease).toHaveBeenCalledOnce()
    expect(mix.a.cue).not.toHaveBeenCalled()
    fireEvent.click(deck('b').getByTestId('mix-call-prev'))
    expect(mix.b.jumpCall).toHaveBeenCalledWith(-1)
    fireEvent.click(deck('a').getByTestId('mix-call-next'))
    expect(mix.a.jumpCall).toHaveBeenCalledWith(1)
    fireEvent.click(deck('b').getByTestId('mix-pad-B'))
    expect(mix.b.jumpHot).toHaveBeenCalledWith(1)
  })

  // A focused CUE answers Enter and Space as a press and a release, since a click would give
  // the deck a press with no end.
  it('holds CUE from the keyboard while Enter or Space is down', () => {
    const mix = mixOf()
    renderDecks(mix)
    const button = deck('a').getByTestId('mix-cue')
    fireEvent.keyDown(button, { key: 'Enter' })
    expect(mix.a.cue).toHaveBeenCalledOnce()
    fireEvent.keyDown(button, { key: 'Enter', repeat: true })
    expect(mix.a.cue).toHaveBeenCalledOnce()
    fireEvent.keyUp(button, { key: 'Enter' })
    expect(mix.a.cueRelease).toHaveBeenCalledOnce()
  })

  // Dragging off the button with CUE down is letting go of it, or the deck would preview for good.
  it('lets go of CUE when the pointer leaves the button', () => {
    const mix = mixOf()
    renderDecks(mix)
    const button = deck('a').getByTestId('mix-cue')
    fireEvent.pointerDown(button)
    fireEvent.pointerLeave(button)
    fireEvent.pointerUp(button)
    expect(mix.a.cueRelease).toHaveBeenCalledOnce()
  })

  // Loop and beat jump count beats on the grid, so a track with none gets nothing from them:
  // they stand dimmed rather than taking a press and saying nothing.
  it('dims the loop and the jump on a track without a grid', () => {
    const mix = mixOf({ b: { ...deckOf(ALIKE[0]), grid: [] } })
    renderDecks(mix)
    for (const id of ['mix-loop', 'mix-jump-back', 'mix-jump-ahead']) {
      expect(deck('b').getByTestId(id)).toHaveAttribute('aria-disabled', 'true')
      expect(deck('a').getByTestId(id)).not.toHaveAttribute('aria-disabled')
    }
    fireEvent.click(deck('b').getByTestId('mix-loop'))
    fireEvent.click(deck('b').getByTestId('mix-jump-ahead'))
    expect(mix.b.loop).not.toHaveBeenCalled()
    expect(mix.b.jump).not.toHaveBeenCalled()
  })

  // CALL steps between the memory markers, so a track with none has nowhere to step to.
  it('dims the call arrows on a track with no memory markers', () => {
    const mix = mixOf({ b: deckOf(ALIKE[0], [cue(10_000, 2)]) })
    renderDecks(mix)
    for (const id of ['mix-call-prev', 'mix-call-next']) {
      expect(deck('b').getByTestId(id)).toHaveAttribute('aria-disabled', 'true')
      expect(deck('a').getByTestId(id)).not.toHaveAttribute('aria-disabled')
    }
    fireEvent.click(deck('b').getByTestId('mix-call-next'))
    expect(mix.b.jumpCall).not.toHaveBeenCalled()
  })

  // A dialog open over the player owns Return (it confirms, it picks): the decks starting under
  // it would play a blend nobody asked for, as Space already leaves them alone there.
  it('leaves Return to an open dialog instead of starting both decks', () => {
    const mix = mixOf()
    renderDecks(mix, { overlayOpen: true })
    fireEvent.keyDown(document.body, { key: 'Enter' })
    expect(mix.a.play).not.toHaveBeenCalled()
    expect(mix.b.play).not.toHaveBeenCalled()
  })

  it('stops both from the keyboard when either plays', () => {
    const mix = mixOf()
    renderDecks({ ...mix, b: { ...mix.b, playing: true } })
    fireEvent.keyDown(document.body, { key: 'Enter' })
    expect(mix.a.pause).toHaveBeenCalled()
    expect(mix.b.pause).toHaveBeenCalled()
    expect(mix.a.play).not.toHaveBeenCalled()
  })

  // What acts on both decks sits once, between them under the pair button at every height,
  // as djay's: the beat meter, Quantize and the drops. A bar over the waves repeated the
  // Lista | Reproductor switch and the decks' own heads, and took room from the list.
  it('gathers the controls for both decks between them', () => {
    renderDecks(mixOf())
    const bar = screen.getByTestId('mix-bar')
    expect(screen.getByTestId('mix-center')).toContainElement(bar)
    for (const id of ['mix-save-pair', 'mix-beat-a', 'mix-quantize', 'mix-drops'])
      expect(within(bar).getByTestId(id)).toBeInTheDocument()
  })

  // djay 6's top of the middle is one centred row of what acts on both decks: the pair as an
  // icon, the beat meter, Quantize and the drops' aligner as an icon.
  it('lays the pair, the beat meter, Quantize and the aligner in one row', () => {
    renderDecks(mixOf())
    const bar = screen.getByTestId('mix-bar')
    const row = within(bar).getByTestId('mix-bar-row')
    expect(bar.children).toHaveLength(1)
    expect(bar.firstElementChild).toBe(row)
    expect(row.children).toHaveLength(4)
    expect(row.children[0]).toBe(within(row).getByTestId('mix-save-pair'))
    expect(row.children[1]).toContainElement(within(row).getByTestId('mix-beat-a'))
    expect(row.children[2]).toBe(within(row).getByTestId('mix-quantize'))
    expect(row.children[3]).toBe(within(row).getByTestId('mix-drops'))
  })

  // The words of the drops pill were irrelevant to Vicent and filled the middle: the aligner is
  // an icon, and what it does is said on hover and to a screen reader.
  it('aligns the drops from an icon whose tooltip says what it does', () => {
    renderDecks(mixOf())
    const align = screen.getByTestId('mix-drops')
    expect(align.tagName).toBe('BUTTON')
    expect(align.querySelector('svg')).not.toBeNull()
    expect(align).toHaveTextContent(/^$/)
    expect(align).toHaveAccessibleName(i18n.t('editor.matchingMixLineUp'))
    expect(hoverTooltip(align)).toBe(i18n.t('editor.matchingMixLineUp'))
  })

  // Lining the drops up needs both decks: with one empty the aligner stays where it is,
  // dimmed, instead of vanishing and leaving the DJ to wonder where it went.
  it('dims the drops aligner in its place while a deck is empty', () => {
    const mix = mixOf({ b: deckOf(undefined) })
    renderDecks(mix)
    const align = screen.getByTestId('mix-drops')
    expect(align).toHaveAccessibleName(i18n.t('editor.matchingMixLineUp'))
    expect(align).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(align)
    expect(mix.alignDrops).not.toHaveBeenCalled()
  })

  // Aligning before the grid lands would line the drops up at the wrong tempo, so the aligner
  // waits, dimmed in its place, for the deck that is still being measured.
  it('dims aligning the drops while a deck is still being measured', () => {
    const measuring = { ...deckOf(ALIKE[0]), grid: [], measuring: true }
    for (const [mix, dimmed] of [
      [mixOf({ a: measuring }), true],
      [mixOf({ b: measuring }), true],
      [mixOf(), false],
    ] as const) {
      const { unmount } = renderDecks(mix)
      const align = screen.getByTestId('mix-drops')
      fireEvent.click(align)
      if (dimmed) {
        expect(align).toHaveAttribute('aria-disabled', 'true')
        expect(mix.alignDrops).not.toHaveBeenCalled()
      } else {
        expect(align).not.toHaveAttribute('aria-disabled')
        expect(mix.alignDrops).toHaveBeenCalledTimes(1)
      }
      unmount()
    }
  })

  // A drop can lie where a deck's decode has not been yet, and a deck still loading cannot move:
  // the aligner stays dimmed in its place until both decks are ready and decoded whole.
  it('dims aligning the drops while a deck is not ready or still decoding', () => {
    for (const [mix, dimmed] of [
      [mixOf({ a: { ...deckOf(ALIKE[0]), ready: false } }), true],
      [mixOf({ b: { ...deckOf(ALIKE[1]), ready: false } }), true],
      [mixOf({ a: { ...deckOf(ALIKE[0]), decodedMs: 60_000 } }), true],
      [mixOf({ b: { ...deckOf(ALIKE[1]), decodedMs: 60_000 } }), true],
      [mixOf(), false],
    ] as const) {
      const { unmount } = renderDecks(mix)
      const align = screen.getByTestId('mix-drops')
      fireEvent.click(align)
      if (dimmed) {
        expect(align).toHaveAttribute('aria-disabled', 'true')
        expect(mix.alignDrops).not.toHaveBeenCalled()
      } else {
        expect(align).not.toHaveAttribute('aria-disabled')
        expect(mix.alignDrops).toHaveBeenCalledTimes(1)
      }
      unmount()
    }
  })

  // The DJ goes back to Lista to edit what plays, and the music has to go on meanwhile: the
  // toolbar's pill says the decks play and stops them, so leaving the view stops nothing.
  it('keeps both decks playing when the player closes', () => {
    const mix = mixOf()
    const { unmount } = renderDecks(mix)
    unmount()
    expect(mix.a.pause).not.toHaveBeenCalled()
    expect(mix.b.pause).not.toHaveBeenCalled()
  })

  // The editor is not in the player: each deck's header takes its track there. A deck whose
  // track has no row in the open list keeps the button, dimmed with the reason.
  it("edits a deck's track from its header", () => {
    const onEditA = vi.fn()
    renderDecks(mixOf(), { edit: { a: onEditA } })
    const editA = deck('a').getByTestId('mix-edit-a')
    expect(editA).toHaveAccessibleName(i18n.t('player.edit'))
    fireEvent.click(editA)
    expect(onEditA).toHaveBeenCalledOnce()
    const editB = deck('b').getByTestId('mix-edit-b')
    expect(editB).toHaveAttribute('aria-disabled', 'true')
    expect(editB).toHaveAccessibleDescription(i18n.t('player.editOff'))
    fireEvent.click(editB)
    cleanup()
    renderDecks(mixOf({ b: deckOf(undefined) }))
    expect(deck('b').getByTestId('mix-edit-b')).toHaveAttribute('aria-disabled', 'true')
    expect(deck('b').getByTestId('mix-edit-b')).not.toHaveAccessibleDescription()
  })

  // A title and artist cut by the deck's width could not be read whole anywhere: the list row
  // gives the whole of both on hover, so the deck does the same, and only when it cuts them.
  it('gives the whole title and artist on hover when the deck cuts them, as the list row does', () => {
    renderDecks(mixOf())
    const title = deck('a').getByTestId('mix-title-text-a')
    const artist = deck('a').getByTestId('mix-artist-a')
    expect(hoverTooltip(title)).toBeNull()
    for (const el of [title, artist]) {
      expect(el).toHaveAttribute('dir', 'auto')
      Object.defineProperty(el, 'scrollWidth', { configurable: true, value: 300 })
      Object.defineProperty(el, 'clientWidth', { configurable: true, value: 100 })
    }
    expect(hoverTooltip(title)).toBe(`${SEED.title} · ${SEED.artist}`)
    expect(hoverTooltip(artist)).toBe(`${SEED.title} · ${SEED.artist}`)
  })

  // The pencil edits the title it stands beside, so it follows the words instead of floating
  // mid-header; on an empty deck it stays there, dimmed, with nothing to edit. The hint on
  // how to load one says it across the deck's own wave, as djay does: in the head, beside
  // the time and the key, a narrow deck cut it.
  it('puts the pencil right after the title, also on an empty deck', () => {
    renderDecks(mixOf({ b: deckOf(undefined) }), { edit: { a: vi.fn() } })
    const titleA = deck('a').getByTestId('mix-title-a')
    expect(titleA.firstElementChild).toHaveTextContent(SEED.title)
    expect(titleA.lastElementChild).toBe(deck('a').getByTestId('mix-edit-a'))
    const titleB = deck('b').getByTestId('mix-title-b')
    expect(titleB.lastElementChild).toBe(deck('b').getByTestId('mix-edit-b'))
    expect(deck('b').getByTestId('mix-edit-b')).toHaveAttribute('aria-disabled', 'true')
    expect(
      within(deck('b').getByTestId('mix-deck-lane-b')).getByTestId('mix-deck-empty'),
    ).toBeInTheDocument()
  })

  // The deck emptied under the DJ's hands: how to load one tells them nothing of the track they
  // had there. Which one and what to look at goes in that place, and only on that deck.
  it.each([
    ['file', 'player.cannotOpenFile'],
    ['app', 'player.cannotOpenApp'],
  ] as const)('says on an empty deck which track did not open and why (%s)', (why, key) => {
    renderDecks(
      mixOf({
        a: { ...deckOf(undefined), unopened: { title: 'Alpha Night', why } },
        b: deckOf(undefined),
      }),
    )
    const said = within(deck('a').getByTestId('mix-deck-lane-a')).getByTestId('mix-deck-unopened')
    expect(said).toHaveTextContent(i18n.t('player.cannotOpen', { title: 'Alpha Night' }))
    expect(said).toHaveTextContent(i18n.t(key))
    expect(deck('a').queryByTestId('mix-deck-empty')).toBeNull()
    expect(deck('b').queryByTestId('mix-deck-unopened')).toBeNull()
    expect(deck('b').getByTestId('mix-deck-empty')).toBeInTheDocument()
  })

  // A button in the mix keeps its own Return.
  it('leaves Return to the mix control that has the focus', () => {
    const mix = mixOf()
    renderDecks(mix)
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
    renderDecks(mix)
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

  // An empty slot is only a faint outline, as djay's: a fill on all eight made a row of boxes
  // that said nothing about which slots hold a cue.
  it('draws an empty pad as an outline with no fill and keeps the fill on a set one', () => {
    renderDecks(mixOf())
    const set = deck('a').getByTestId('mix-pad-A')
    const empty = deck('a').getByTestId('mix-pad-B')
    expect(empty.className).not.toContain('bg-[var(--color-panel-2)]')
    expect(empty.className).toContain('shadow-[inset_0_0_0_1px_var(--color-line)]')
    expect(set.className).toContain('bg-[var(--color-panel-2)]')
    expect(set.className).not.toContain('shadow-[inset')
    expect(empty.className).not.toContain('hover:bg')
  })

  // The app runs under StrictMode, which mounts every component twice: a deck whose playhead
  // stopped following its clock there left the waves standing still while the music played.
  it('moves the playhead with the deck while it plays', async () => {
    let at = 0
    const mix = mixOf()
    mix.a = { ...mix.a, playing: true, position: () => at }
    renderDecks(mix, { strict: true })
    expect(deck('a').getByTestId('mix-remaining')).toHaveTextContent('5:00.0')
    at = 60_000
    await waitFor(() => expect(deck('a').getByTestId('mix-remaining')).toHaveTextContent('4:00.0'))
  })

  // Clicking the whole track moves the deck there, as on a CDJ's needle search.
  it('seeks the deck from its overview', () => {
    const mix = mixOf()
    renderDecks(mix)
    fireEvent.mouseDown(deck('b').getByTestId('cue-wave'), { button: 0, clientX: 0 })
    expect(mix.b.seek).toHaveBeenCalledWith(0)
    expect(mix.a.seek).not.toHaveBeenCalled()
  })

  // Synced, B plays at A's tempo: the DJ reads the tempo heard and how far B was pitched.
  it('shows each deck at the tempo it plays and how far it is pitched', () => {
    const mix = mixOf({
      b: { ...deckOf(ALIKE[0]), sync: true, liveBpm: 140, pitch: (140 / 137 - 1) * 100 },
    })
    renderDecks(mix)
    expect(deck('b').getByTestId('mix-bpm')).toHaveTextContent(/^140\.0$/)
    expect(deck('b').getByTestId('mix-pitch')).toHaveTextContent('+2.19%')
    expect(deck('a').getByTestId('mix-bpm')).toHaveTextContent(/^140\.0$/)
    expect(deck('a').getByTestId('mix-pitch')).toHaveTextContent('0.00%')
  })

  // The master leads the tempo and a synced deck follows it: the DJ hands the lead over by
  // pressing MASTER on the other deck, as on rekordbox, and the master has nothing to follow.
  it('hands master, sync and key lock to the deck pressed', () => {
    const mix = mixOf()
    renderDecks(mix)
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

  // An empty deck has nothing playing to lock or sync: its armed buttons say so in their
  // colour alone, and take their fill back once a track is on the deck.
  it('an empty deck shows armed controls without their fill', () => {
    const mix = mixOf({ b: { ...deckOf(undefined), sync: true }, master: 'a' })
    const { rerender } = renderDecks(mix)
    for (const id of ['mix-sync', 'mix-key-lock']) {
      expect(deck('b').getByTestId(id)).toHaveAttribute('aria-pressed', 'true')
      expect(deck('b').getByTestId(id)).toHaveAttribute('data-lit', 'text')
    }
    fireEvent.click(deck('b').getByTestId('mix-key-lock'))
    expect(mix.b.setKeyLock).toHaveBeenCalledWith(false)
    expect(deck('b').getByTestId('mix-master')).not.toHaveAttribute('data-lit')
    expect(deck('a').getByTestId('mix-master')).toHaveAttribute('data-lit', 'text')
    // The key lock is a bare note beside the fader, as djay's: it never takes a fill, loaded
    // or not, so the fader stays the one solid thing in its row.
    expect(deck('a').getByTestId('mix-key-lock')).toHaveAttribute('data-lit', 'text')
    rerender({ ...mix, master: 'b' })
    expect(deck('b').getByTestId('mix-master')).toHaveAttribute('data-lit', 'text')
    rerender({ ...mix, b: { ...mixOf().b, sync: true } })
    expect(deck('b').getByTestId('mix-sync')).toHaveAttribute('data-lit', 'fill')
    expect(deck('b').getByTestId('mix-key-lock')).toHaveAttribute('data-lit', 'text')
  })

  // A CDJ's beat jump and loop: the DJ moves a whole phrase or holds the bars they are on
  // while the other track comes in, in the length they pick.
  it('jumps and loops the deck in the lengths picked', () => {
    const mix = mixOf()
    mix.b = { ...mix.b, loopState: { on: true, beats: 8, startMs: 0, endMs: 0 } }
    renderDecks(mix)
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
    fireEvent.click(deck('b').getByTestId('mix-loop-halve'))
    expect(mix.b.setLoopBeats).toHaveBeenCalledWith(4)
    expect(mix.a.loop).not.toHaveBeenCalled()
  })

  // Nudging is held, as on a jog wheel: the deck runs off tempo only while the button is down.
  it('nudges the deck while the button is held', () => {
    const mix = mixOf()
    renderDecks(mix)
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
    renderDecks(mix)
    const slider = deck('b').getByTestId('mix-tempo')
    expect(slider).toHaveAttribute('min', '-10')
    expect(slider).toHaveAttribute('max', '10')
    expect(slider).toHaveAttribute('step', '0.02')
    expect(slider).toHaveValue('2.5')
    fireEvent.change(slider, { target: { value: '-3.4' } })
    expect(mix.b.setTempo).toHaveBeenLastCalledWith(-3.4)
    fireEvent.doubleClick(slider)
    expect(mix.b.setTempo).toHaveBeenLastCalledWith(0)
    fireEvent.click(openRange('b').getByTestId('mix-range-option-16'))
    expect(mix.b.setRange).toHaveBeenCalledWith(16)
    expect(mix.a.setTempo).not.toHaveBeenCalled()
  })

  // Dragged near the middle the slider settles on 0, the detent of a CDJ's pitch fader; keys
  // do not settle, they step.
  it('settles a dragged slider on the centre detent', () => {
    const mix = mixOf()
    renderDecks(mix)
    const slider = deck('a').getByTestId('mix-tempo')
    sized(slider, 18, 200)
    grab(slider, { clientY: 100 })
    press('pointermove', slider, { clientY: 100.5 })
    expect(mix.a.setTempo).toHaveBeenLastCalledWith(0)
    press('pointermove', slider, { clientY: 119 })
    expect(mix.a.setTempo).toHaveBeenLastCalledWith(expect.closeTo(2, 1))
    press('pointerup', slider)
    fireEvent.change(slider, { target: { value: '0.06' } })
    expect(mix.a.setTempo).toHaveBeenLastCalledWith(0.06)
  })

  // A fader is moved by its handle: pressing the track away from it moves nothing, as on a
  // mixer, and a drag moves it by how far the pointer travelled, not to where it is.
  describe('the faders are grabbed, not jumped', () => {
    const faders = [
      {
        name: 'the tempo fader',
        find: () => deck('a').getByTestId('mix-tempo'),
        size: [18, 200],
        axis: 'clientY',
        centre: 100,
        set: (mix: MixDecks) => mix.a.setTempo,
        moved: expect.closeTo(2, 1),
      },
      {
        name: 'a channel fader',
        find: () => screen.getByTestId('mix-channel-a'),
        size: [32, 200],
        axis: 'clientY',
        centre: 6,
        travel: 100,
        set: (mix: MixDecks) => mix.a.setFader,
        moved: 0.47,
      },
      {
        name: 'the crossfader',
        find: () => screen.getByTestId('mix-fader'),
        size: [200, 18],
        axis: 'clientX',
        centre: 100,
        set: (mix: MixDecks) => mix.setFade,
        moved: 0.6,
      },
    ] as const

    for (const f of faders) {
      it(`leaves ${f.name} where it is when the track is pressed away from the handle`, () => {
        const mix = mixOf()
        renderDecks(mix)
        const input = f.find()
        sized(input, f.size[0], f.size[1])
        const kept = grab(input, { [f.axis]: f.centre === 100 ? 20 : 150 })
        press('pointermove', input, { [f.axis]: 60 })
        expect(kept).toBe(false)
        expect(f.set(mix)).not.toHaveBeenCalled()
      })

      it(`moves ${f.name} by the pointer's travel from where the handle was grabbed`, () => {
        const mix = mixOf()
        renderDecks(mix)
        const input = f.find()
        sized(input, f.size[0], f.size[1])
        const travel = 'travel' in f ? f.travel : 19
        grab(input, { [f.axis]: f.centre + 3 })
        expect(f.set(mix)).not.toHaveBeenCalled()
        press('pointermove', input, { [f.axis]: f.centre + 3 + travel })
        expect(f.set(mix)).toHaveBeenLastCalledWith(f.moved)
      })
    }
  })

  // Each deck's controls wear its own colour, so B's tempo reads as B's at a glance.
  it("fills each tempo slider in its deck's colour", () => {
    const mix = mixOf()
    mix.a = { ...mix.a, tempo: 2 }
    mix.b = { ...mix.b, tempo: -3 }
    renderDecks(mix)
    expect(deck('a').getByTestId('mix-tempo-fill').style.backgroundColor).toBe(
      'var(--color-accent)',
    )
    expect(deck('b').getByTestId('mix-tempo-fill').style.backgroundColor).toBe('var(--color-warn)')
  })

  // A DJM channel: trim and three EQ bands turned like knobs, each channel's own.
  it('turns each channel knob of the deck it belongs to', () => {
    const mix = mixOf()
    renderDecks(mix)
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
      i18n.t('editor.matchingMixOnDeck', { control: 'Low', letter: 'A' }),
    )
  })

  describe('the channel meters', () => {
    let frames: FrameRequestCallback[] = []
    let clock = 0
    const at = (ms: number) =>
      act(() => {
        clock = ms
        const due = frames
        frames = []
        for (const frame of due) frame(ms)
      })
    const run = (from: number, to: number) => {
      for (let ms = from; ms <= to; ms += 16) at(ms)
    }
    const lit = (el: HTMLElement) => el.querySelectorAll('[data-on]').length
    const peak = (el: HTMLElement) =>
      [...el.children].findIndex((segment) => segment.hasAttribute('data-peak'))
    beforeEach(() => {
      frames = []
      clock = 0
      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
      vi.stubGlobal('cancelAnimationFrame', () => {})
      // The playheads settle on this clock: on the frames' one, everything at rest stops.
      vi.spyOn(performance, 'now').mockImplementation(() => clock)
    })
    afterEach(() => {
      vi.unstubAllGlobals()
      vi.mocked(performance.now).mockRestore()
    })

    // The ear hears in dB: a side at -6 dB sits in the middle of the ladder instead of half way
    // up a linear one, and the two sides of one channel show apart. A stopped deck reads nothing.
    it('lights the segments on a dB scale', () => {
      const mix = mixOf()
      mix.a = { ...mix.a, playing: true, levels: () => [1, 0.5] }
      const readB = vi.fn((): [number, number] => [0.7, 0.7])
      mix.b = { ...mix.b, levels: readB }
      renderDecks(mix, { strict: true })
      at(0)
      const mixer = within(screen.getByTestId('mix-mixer'))
      const left = mixer.getByTestId('mix-meter-a-l')
      const right = mixer.getByTestId('mix-meter-a-r')
      expect(left.children).toHaveLength(20)
      expect(lit(left)).toBe(16)
      expect(lit(right)).toBe(13)
      const zones = [...left.children].map((segment) => segment.getAttribute('data-zone'))
      expect(zones.slice(0, 13).every((zone) => zone === 'green')).toBe(true)
      expect(zones.slice(13, 16)).toEqual(['amber', 'amber', 'amber'])
      expect(zones.slice(16)).toEqual(['red', 'red', 'red', 'red'])
      expect(mixer.getByTestId('mix-meter-a')).toContainElement(left)
      expect(lit(mixer.getByTestId('mix-meter-b-l'))).toBe(0)
      expect(lit(mixer.getByTestId('mix-meter-b-r'))).toBe(0)
      expect(readB).not.toHaveBeenCalled()
    })

    // Red is the channel really over, so the DJ lowers the trim: a track at 0 dBFS or a lossy
    // one overshooting by 1 dB lights none, one pushed well past full scale lights the red.
    it('lights red only for a level over full scale', () => {
      const mix = mixOf()
      mix.a = { ...mix.a, playing: true, levels: () => [1.122, 1.2] }
      renderDecks(mix)
      at(0)
      const litRed = (el: HTMLElement) => el.querySelectorAll('[data-zone="red"][data-on]').length
      expect(litRed(screen.getByTestId('mix-meter-a-l'))).toBe(0)
      expect(litRed(screen.getByTestId('mix-meter-a-r'))).toBe(1)
    })

    // A clip lasts a frame: the top segment staying lit a second is how the DJ sees it after.
    it('holds the peak for a second', () => {
      let level: [number, number] = [2, 2]
      const mix = mixOf()
      mix.a = { ...mix.a, playing: true, levels: () => level }
      renderDecks(mix)
      at(0)
      level = [0, 0]
      const left = screen.getByTestId('mix-meter-a-l')
      run(16, 960)
      expect(peak(left)).toBe(18)
      expect(lit(left)).toBeLessThan(15)
      run(976, 1300)
      expect(peak(left)).toBeLessThan(18)
    })

    // A stopped deck's meter drifts down as a real VU does instead of going dark at once,
    // then draws no more frames: an idle mixer costs nothing.
    it('lets the level fall smoothly when the deck stops', () => {
      const mix = mixOf()
      mix.a = { ...mix.a, playing: true, levels: () => [1, 1] }
      const { rerender } = renderDecks(mix)
      at(0)
      const left = screen.getByTestId('mix-meter-a-l')
      expect(lit(left)).toBe(16)
      const read = vi.fn((): [number, number] => [0, 0])
      rerender({ ...mix, a: { ...mix.a, playing: false, levels: read } })
      run(16, 300)
      expect(lit(left)).toBeGreaterThan(10)
      expect(lit(left)).toBeLessThan(20)
      run(316, 4000)
      expect(lit(left)).toBe(0)
      expect(peak(left)).toBe(-1)
      expect(read).not.toHaveBeenCalled()
      at(4016)
      expect(frames).toHaveLength(0)
    })
  })

  // A band turned all the way down is gone from the mix, the bass swapped out: the DJ must
  // see it at a glance, without reading the knob's angle.
  it('marks a knob turned all the way down', () => {
    const mix = mixOf()
    mix.b = { ...mix.b, low: 0, hi: 0.01 }
    renderDecks(mix)
    const mixer = within(screen.getByTestId('mix-mixer'))
    expect(mixer.getByTestId('mix-knob-b-low')).toHaveAttribute('data-cut', 'true')
    expect(mixer.getByTestId('mix-knob-b-hi')).not.toHaveAttribute('data-cut')
    expect(mixer.getByTestId('mix-knob-a-low')).not.toHaveAttribute('data-cut')
  })

  // The channel faders ride each deck's level; the crossfader blends the two.
  it('hands the channel faders and the crossfader to the mix', () => {
    const mix = mixOf()
    renderDecks(mix)
    fireEvent.change(screen.getByTestId('mix-channel-b'), { target: { value: '40' } })
    expect(mix.b.setFader).toHaveBeenCalledWith(0.4)
    expect(mix.a.setFader).not.toHaveBeenCalled()
    fireEvent.change(screen.getByTestId('mix-fader'), { target: { value: '25' } })
    expect(mix.setFade).toHaveBeenCalledWith(0.25)
  })

  // The bar's toggles sit bare like the key lock beside the tempo fader: a boxed one weighed as
  // much as the beat meter between them, so on or off is said by the icon's colour alone.
  it('the bar toggles draw no box and say they are on by colour', () => {
    renderDecks(mixOf({ quantize: true }), { onSave: vi.fn() })
    for (const id of ['mix-save-pair', 'mix-quantize', 'mix-drops']) {
      const classes = screen.getByTestId(id).className
      expect(classes).not.toMatch(/(^|\s)bg-/)
      expect(classes).not.toMatch(/aria-pressed:bg-/)
    }
    expect(screen.getByTestId('mix-quantize').className).toMatch(
      /aria-pressed:text-\[var\(--color-accent\)\]/,
    )
  })

  it('Quantize off wears the same colour as the link icon off, so off never reads as on', () => {
    renderDecks(mixOf({ quantize: false }), { onSave: vi.fn() })
    const colour = (id: string) =>
      screen
        .getByTestId(id)
        .className.split(/\s+/)
        .filter((c) => /^text-/.test(c))
    expect(colour('mix-quantize')).toEqual(colour('mix-save-pair'))
    expect(colour('mix-quantize')).toEqual(colour('mix-drops'))
  })

  // The bar is as flat as the decks: Quantize is an icon that says it is on by its tint, named
  // with the same word for a screen reader and the tooltip.
  it('Quantize is a toggle marked with a Q, as rekordbox and the CDJs mark it', () => {
    const mix = mixOf({ quantize: false })
    renderDecks(mix)
    const quantize = screen.getByTestId('mix-quantize')
    expect(quantize).toHaveAccessibleName(i18n.t('editor.cues.quantize'))
    expect(quantize).toHaveAttribute('aria-pressed', 'false')
    expect(quantize).toHaveTextContent(/^Q$/)
    expect(quantize.querySelector('svg')).toBeNull()
    fireEvent.click(quantize)
    expect(mix.setQuantize).toHaveBeenCalledWith(true)
  })

  // The tab's switch already goes back to Lista, and Esc does too: a third way out in the bar
  // only repeated them and took room from what is being tried.
  it('the bar has no list button of its own', () => {
    renderDecks(mixOf())
    expect(screen.getByTestId('mix-bar')).toBeInTheDocument()
    expect(screen.queryByTestId('mix-exit')).toBeNull()
  })

  // A pair is A and B together, so saving it sits between them, over the mixer, and not on
  // B's head, where it read as something B did alone.
  it('the pair is saved from the middle, between the decks', () => {
    const { onSave } = renderDecks(mixOf())
    const save = screen.getByTestId('mix-save-pair')
    expect(screen.getByTestId('mix-center')).toContainElement(save)
    expect(screen.getByTestId('mix-deck-b')).not.toContainElement(save)
    expect(
      save.compareDocumentPosition(screen.getByTestId('mix-mixer')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    fireEvent.click(save)
    expect(onSave).toHaveBeenCalledWith(onDeck(ALIKE[0]))
  })

  // Controller capitals shout over the rest of Surco; the EQ reads as words, like Sync and Cue.
  it('names the EQ knobs in sentence case', () => {
    renderDecks(mixOf())
    for (const [knob, label] of [
      ['trim', 'Trim'],
      ['hi', 'Hi'],
      ['mid', 'Mid'],
      ['low', 'Low'],
    ] as const) {
      expect(screen.getByTestId(`mix-knob-a-${knob}`).textContent).toBe(label)
      expect(screen.getByTestId(`mix-knob-b-${knob}`).textContent).toBe(label)
    }
  })

  // Quantize belongs to both decks, so it sits in the header over them.
  it('hands quantize to the mix from the header', () => {
    const mix = mixOf()
    renderDecks(mix)
    expect(screen.getByTestId('mix-quantize')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByTestId('mix-quantize'))
    expect(mix.setQuantize).toHaveBeenCalledWith(false)
  })

  // Vicent found the «drop in N bars» chips on the two top waves irrelevant: they are gone from
  // every wave, with their words, and a zoom stands where they were.
  it('draws no drop countdown on any wave', () => {
    const mix = mixOf()
    mix.a = { ...mix.a, drops: [20_000], position: () => 4_000 }
    mix.b = { ...mix.b, drops: [2_000], position: () => 4_000 }
    renderDecks(mix)
    expect(screen.queryAllByTestId(/^mix-to-drop/)).toHaveLength(0)
    expect(i18n.exists('editor.mixDropIn')).toBe(false)
  })

  // One zoom for both top waves, as djay's, so their bars stay comparable: a single control at
  // the left edge, between the two lanes, and what it does shows in both at once.
  describe('the top waves share one zoom', () => {
    const barsShown = () => ({
      a: lane('a').getAllByTestId('mix-bar-number').length,
      b: lane('b').getAllByTestId('mix-bar-number').length,
    })

    it('has a single zoom control, in the top waves, centred between the lanes', () => {
      renderDecks(mixOf())
      const control = screen.getByTestId('mix-zoom')
      expect(screen.getAllByTestId('cue-zoom')).toHaveLength(1)
      expect(control).toContainElement(screen.getByTestId('cue-zoom'))
      expect(screen.getByTestId('mix-lanes')).toContainElement(control)
      expect(lane('a').queryByTestId('cue-zoom')).toBeNull()
      expect(lane('b').queryByTestId('cue-zoom')).toBeNull()
    })

    it('zooms in and out on both waves together', () => {
      renderDecks(mixOf())
      const start = barsShown()
      expect(start.a).toBeGreaterThan(0)
      fireEvent.click(screen.getByTestId('cue-zoom-in'))
      const closer = barsShown()
      expect(closer.a).toBeLessThan(start.a)
      expect(closer.b).toBeLessThan(start.b)
      fireEvent.click(screen.getByTestId('cue-zoom-out'))
      fireEvent.click(screen.getByTestId('cue-zoom-out'))
      const wider = barsShown()
      expect(wider.a).toBeGreaterThan(start.a)
      expect(wider.b).toBeGreaterThan(start.b)
    })

    it("also zooms each deck's own wave", () => {
      renderDecks(mixOf())
      const own = (id: string) => within(screen.getByTestId(`mix-deck-wave-${id}`))
      const start = own('a').getAllByTestId('mix-bar-number').length
      fireEvent.click(screen.getByTestId('cue-zoom-in'))
      expect(own('a').getAllByTestId('mix-bar-number').length).toBeLessThan(start)
    })

    it('goes back to the first level with reset', () => {
      renderDecks(mixOf())
      const start = barsShown()
      expect(screen.getByTestId('cue-zoom-reset')).toBeDisabled()
      fireEvent.click(screen.getByTestId('cue-zoom-in'))
      expect(screen.getByTestId('cue-zoom-reset')).toBeEnabled()
      fireEvent.click(screen.getByTestId('cue-zoom-reset'))
      expect(barsShown()).toEqual(start)
      expect(screen.getByTestId('cue-zoom-reset')).toBeDisabled()
    })
  })

  // rekordbox draws both players in one colour, so the wave is the accent on both decks and
  // the decks are told apart by their controls.
  it("draws both decks' waves in the accent", async () => {
    const bodies = new Set<string>()
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      setTransform: vi.fn(),
    } as never)
    const style = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      getPropertyValue: (name: string) => {
        bodies.add(name)
        return ''
      },
    } as never)
    renderDecks(mixOf())
    await waitFor(() => expect(bodies.has('--color-accent')).toBe(true))
    expect(bodies.has('--color-warn')).toBe(false)
    canvas.mockRestore()
    style.mockRestore()
  })

  // The DJ counts bars by eye to bring the other track in: each bar line of the wave carries
  // its number, counted from the track's first downbeat, wherever the grid starts.
  it("numbers each bar from the track's first downbeat", () => {
    const grid = Array.from({ length: 200 }, (_, i) => ({ ms: i * 500, beat: ((i + 2) % 4) + 1 }))
    renderDecks(mixOf({ a: { ...deckOf(SEED), grid } }))
    const numbers = lane('a').getAllByTestId('mix-bar-number')
    expect(numbers[0]).toHaveTextContent(/^1$/)
    expect(numbers[0]).toHaveAttribute('data-ms', '1000')
    expect(numbers[1]).toHaveTextContent(/^2$/)
    expect(numbers[1]).toHaveAttribute('data-ms', '3000')
  })

  // A time cut mid-digit reads as another time (1:00:0 for 1:00:00), so a time with hours, which
  // needs a wider cell than m:ss, gives its place up at a wider cell than the short one does.
  it('lets a hot cue time with hours hide at a wider cell than a short one', () => {
    const mix = mixOf({
      a: { ...deckOf(SEED, [cue(3_600_000, 1), cue(8_000, 2)]), durationMs: 7_980_000 },
    })
    renderDecks(mix)
    const long = within(deck('a').getByTestId('mix-pad-A')).getByTestId('mix-pad-time')
    const short = within(deck('a').getByTestId('mix-pad-B')).getByTestId('mix-pad-time')
    expect(long).toHaveTextContent('1:00:00')
    expect(long).toHaveAttribute('data-hides-under', 'hours')
    expect(short).toHaveTextContent('0:08')
    expect(short).toHaveAttribute('data-hides-under', 'minutes')
  })

  // The sentence sends the DJ to analyse the track, so it must name the program that holds the
  // track: a Traktor track is not analysed in rekordbox, and rekordbox may not be installed.
  it('names the program of the track in the not analysed sentence of its lane', () => {
    const traktor: DeckTrack = { ...onDeck(ALIKE[0]), program: 'traktor' }
    renderDecks(mixOf({ b: { ...deckOf(ALIKE[0]), track: traktor, grid: [] } }))
    const said = lane('b').getByTestId('mix-not-analysed')
    expect(said).toHaveTextContent('Traktor')
    expect(said).not.toHaveTextContent('rekordbox')
  })

  // A track rekordbox has not analysed still plays and shows its wave: the grid under it is Surco's,
  // so the lane draws like any other and says nothing about being unanalysed.
  it("draws the wave of a track rekordbox has not analysed on Surco's grid", () => {
    renderDecks(mixOf({ b: { ...deckOf(ALIKE[0]), provisional: true } }))
    expect(lane('b').getByTestId('mix-wave-fade')).toBeInTheDocument()
    expect(lane('b').queryByTestId('mix-not-analysed')).toBeNull()
  })

  // The DJ must know the beats are Surco's and not the program's, without a word on the deck.
  it("marks a deck on Surco's grid as provisional beside its tempo", () => {
    renderDecks(mixOf({ b: { ...deckOf(ALIKE[0]), provisional: true } }))
    const mark = deck('b').getByTestId('deck-b-provisional')
    const said = i18n.t('cueWave.provisionalGrid', { program: 'rekordbox' })
    expect(mark).toHaveAccessibleName(said)
    expect(hoverTooltip(mark)).toBe(said)
    expect(mark).toHaveTextContent(/^$/)
    expect(deck('a').queryByTestId('deck-a-provisional')).toBeNull()
  })

  it("does not mark a deck on the program's own grid", () => {
    renderDecks(mixOf())
    expect(screen.queryByTestId('deck-a-provisional')).toBeNull()
    expect(screen.queryByTestId('deck-b-provisional')).toBeNull()
  })

  // While Surco measures the deck already plays, so the sentence would tell the DJ to go and
  // analyse a track that is about to have its grid.
  it('shows the deck loading while Surco measures, not the not analysed sentence', () => {
    renderDecks(mixOf({ b: { ...deckOf(ALIKE[0]), grid: [], measuring: true } }))
    expect(lane('b').getByTestId('mix-skeleton-detail')).toBeInTheDocument()
    expect(deck('b').getByTestId('mix-skeleton-overview')).toBeInTheDocument()
    expect(screen.queryByTestId('mix-not-analysed')).toBeNull()
  })

  it('says the track is not analysed when Surco could not measure a grid', () => {
    renderDecks(mixOf({ b: { ...deckOf(ALIKE[0]), grid: [], measuring: false } }))
    expect(lane('b').getByTestId('mix-not-analysed')).toBeInTheDocument()
    expect(lane('b').queryByTestId('mix-skeleton-detail')).toBeNull()
  })

  // The mark comes and goes as the grid lands: a tempo that jumped aside each time would be
  // read as the number changing. Its slot is there either way, the same in both states.
  it('keeps the tempo where it is whether the mark is there or not', () => {
    const seen = (letter: 'a' | 'b', provisional: boolean) => {
      const base = deckOf(SEED)
      const { unmount } = renderDecks(
        mixOf({ [letter]: { ...base, provisional } } as Partial<
          Record<'a' | 'b', MixDeckControls>
        >),
      )
      const bpmSlot = deck(letter).getByTestId('mix-bpm-slot')
      const slot = within(bpmSlot).getByTestId(`deck-${letter}-provisional-slot`)
      const bpm = within(bpmSlot).getByTestId('mix-bpm')
      const out = {
        side: slot.getAttribute('data-side'),
        bpmParent: bpm.parentElement === bpmSlot,
        bpmIndex: Array.from(bpmSlot.children).indexOf(bpm),
        bpmText: bpm.textContent,
      }
      unmount()
      return out
    }
    for (const letter of ['a', 'b'] as const) {
      expect(seen(letter, true)).toEqual(seen(letter, false))
    }
    expect(seen('a', false).side).not.toBe(seen('b', false).side)
  })

  // The line for now crosses both lanes at their middle, where the sentence is centred, so the
  // sentence sits on an opaque plate above the line instead of being struck through by it.
  it('puts the not analysed sentence on a plate above the line for now, in the lanes and in the deck', () => {
    renderDecks(mixOf({ b: { ...deckOf(ALIKE[0]), grid: [] } }))
    for (const said of screen.getAllByTestId('mix-not-analysed')) {
      expect(said).toHaveAttribute('data-plate', 'opaque')
    }
    expect(screen.getAllByTestId('mix-not-analysed')).toHaveLength(2)
  })

  // With no grid there is no bar to count, and a number would claim one.
  it('shows no bar numbers on a track without a grid', () => {
    renderDecks(mixOf({ b: { ...deckOf(ALIKE[0]), grid: [] } }))
    expect(lane('a').getAllByTestId('mix-bar-number').length).toBeGreaterThan(0)
    expect(lane('b').queryAllByTestId('mix-bar-number')).toHaveLength(0)
  })

  // The waves run edge to edge, A over B, one line marking now across both so the beats are
  // compared on it; each wave fills its lane rather than being cut at the lane's foot.
  it('stacks both waves full width under one line for now', () => {
    renderDecks(mixOf())
    const lanes = screen.getByTestId('mix-lanes')
    expect(lanes).toContainElement(screen.getByTestId('mix-lane-a'))
    expect(lanes).toContainElement(screen.getByTestId('mix-lane-b'))
    expect(within(lanes).getByTestId('mix-now')).toBeInTheDocument()
    expect(lane('a').getByTestId('cue-detail')).toHaveStyle({ minHeight: '0' })
  })

  // Apart or stopped, the aligner asks the mix to line the drops up from the same place. Whether
  // the other deck is already where it would land is the mix's to know, not the button's.
  it('lines the drops up from the aligner when they are apart or a deck is stopped', () => {
    for (const [drops, playing] of [
      [17_750, true],
      [17_300, false],
    ] as const) {
      const mix = mixOf()
      mix.a = { ...mix.a, playing: true, drops: [20_000], position: () => 4_000 }
      mix.b = { ...mix.b, playing, drops: [drops], position: () => 1_000 }
      renderDecks(mix)
      fireEvent.click(screen.getByTestId('mix-drops'))
      expect(mix.alignDrops).toHaveBeenCalledTimes(1)
      cleanup()
    }
  })

  // The text that said how late B lands and whether the drops met is gone, with its words.
  it('says nothing in words about the drops', () => {
    const mix = mixOf()
    mix.a = { ...mix.a, playing: true, drops: [20_000], position: () => 4_000 }
    mix.b = { ...mix.b, playing: true, drops: [17_750], position: () => 1_000 }
    renderDecks(mix)
    expect(screen.getByTestId('mix-drops')).toHaveTextContent(/^$/)
    expect(screen.queryByTestId('mix-drops-words')).toBeNull()
    for (const key of ['matchingMixTogether', 'matchingMixLate', 'matchingMixEarly'])
      expect(i18n.exists(`editor.${key}`)).toBe(false)
  })

  // The CDJ shows the beat of the bar, so the DJ puts both decks' 1 together by eye; a deck
  // with no grid has no bar to read and its row stays dark.
  it('shows on which beat of the bar each deck is, the 1 on the red bar line', async () => {
    const mix = mixOf({ b: { ...deckOf(ALIKE[0]), grid: [] } })
    mix.a = { ...mix.a, position: () => 1_000 }
    renderDecks(mix)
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
    renderDecks(mix)
    await waitFor(() =>
      expect(screen.getByTestId('mix-beat-b-4')).toHaveAttribute('data-on', 'true'),
    )
  })

  // Harmonic mixing at a glance: each deck says whether its key sits with the other's.
  it('tells whether each key fits the other deck', () => {
    const fits = mixOf({ b: deckOf({ ...ALIKE[0], key: '9A' }) })
    renderDecks(fits)
    expect(deck('a').getByTestId('mix-key')).toHaveTextContent('8A')
    expect(deck('b').getByTestId('mix-key-hint')).toHaveTextContent(
      i18n.t('editor.matchingMixFits'),
    )
    cleanup()
    renderDecks(mixOf({ b: deckOf({ ...ALIKE[0], key: '2B' }) }))
    expect(deck('b').getByTestId('mix-key-hint')).toHaveTextContent(
      i18n.t('editor.matchingMixClashes'),
    )
    expect(deck('b').getByTestId('mix-key-hint')).toHaveAttribute('data-fits', 'false')
  })

  // B is the track being tried against A, so the verdict is B's alone; on A it would only
  // repeat it. B's header reads as A's, as djay's: Vicent finds each part where he found it on A.
  it('heads deck B as A and says whether its key fits A', () => {
    renderDecks(mixOf({ b: deckOf({ ...ALIKE[0], key: '9A' }) }))
    const head = deck('b').getByTestId('mix-head-b')
    for (const letter of ['a', 'b'] as const)
      expect(
        readsInOrder(deck(letter).getByTestId(`mix-head-${letter}`), [
          `mix-cover-${letter}`,
          `mix-title-${letter}`,
          `mix-head-time-${letter}`,
          `mix-head-rule-${letter}`,
        ]),
      ).toBe(true)
    expect(within(head).getByTestId('mix-key')).toHaveTextContent('9A')
    expect(within(head).getByTestId('mix-key-hint')).toHaveTextContent(
      i18n.t('editor.matchingMixFits'),
    )
    expect(within(head).getByTestId('mix-remaining')).toHaveTextContent('5:00.0')
    expect(head).toHaveTextContent('Kisses Of Fire')
  })

  it("says nothing about A's key fitting", () => {
    renderDecks(mixOf({ b: deckOf({ ...ALIKE[0], key: '9A' }) }))
    const head = deck('a').getByTestId('mix-head-a')
    expect(within(head).getByTestId('mix-key')).toHaveTextContent('8A')
    expect(deck('a').queryByTestId('mix-key-hint')).toBeNull()
    expect(within(head).getByTestId('mix-remaining')).toBeInTheDocument()
  })

  it('gives no key hint when a key is unknown', () => {
    renderDecks(mixOf())
    expect(deck('a').queryByTestId('mix-key-hint')).toBeNull()
    expect(deck('b').queryByTestId('mix-key')).toBeNull()
  })

  // Saving the pair is the reason to try the mix: the track on B becomes a Matching partner.
  it('saves the pair with the track on B', () => {
    const { onSave } = renderDecks(mixOf())
    const save = screen.getByTestId('mix-save-pair')
    expect(save).toHaveAccessibleName(i18n.t('editor.matchingMixSave'))
    expect(save).toHaveTextContent(/^$/)
    fireEvent.click(save)
    expect(onSave).toHaveBeenCalledWith(onDeck(ALIKE[0]))
    expect(deck('a').queryByTestId('mix-save-pair')).toBeNull()
    expect(screen.queryByTestId('mix-match')).toBeNull()
  })

  // An icon says nothing by itself: its tooltip always says what it does.
  it('says what the icon-only pair button does when hovered', () => {
    renderDecks(mixOf())
    const save = screen.getByTestId('mix-save-pair')
    expect(save.querySelector('svg')).not.toBeNull()
    expect(hoverTooltip(save)).toBe(i18n.t('editor.matchingMixSave'))
  })

  // The decks draw the fine wave the cue editor shows full screen, for the tracks they hold.
  it('reads the fine wave for the two loaded decks', async () => {
    renderDecks(mixOf())
    await waitFor(() => expect(window.api.cues.waveFine).toHaveBeenCalledWith('10'))
    expect(window.api.cues.waveFine).toHaveBeenCalledWith('1')
  })

  // Values that change as the deck plays must not move what stands beside them: the tempo
  // and the pitch hold their widest room on both decks.
  it('holds the tempo and the pitch still on both decks', () => {
    renderDecks(mixOf())
    for (const letter of ['a', 'b'] as const) {
      const sizer = deck(letter).getByTestId('mix-pitch-sizer')
      expect(sizer).toHaveTextContent('+88.88%')
      expect(deck(letter).getByTestId('mix-pitch-slot')).toContainElement(sizer)
      expect(deck(letter).getByTestId('mix-bpm-sizer')).toHaveTextContent(/^888\.8$/)
    }
  })

  // A named cue says what is there ("Drop", "Vocal in") so the DJ picks the pad without
  // remembering the letter; the cell is too narrow for it, so the name comes up on hover. An
  // empty pad keeps its letter so the free slot reads as one.
  it("names a pad after its cue and keeps an empty pad's letter", () => {
    const mix = mixOf()
    mix.a = { ...mix.a, cues: [{ ...cue(26_000, 1), name: 'Vocal in' }] }
    renderDecks(mix)
    const pads = within(deck('a').getByTestId('mix-cues-a'))
    const named = pads.getByTestId('mix-pad-A')
    expect(named).toHaveTextContent('0:26')
    expect(hoverTooltip(named)).toBe('Vocal in · 0:26')
    const empty = pads.getByTestId('mix-pad-B')
    expect(empty).toHaveAttribute('data-set', 'false')
    expect(empty).toHaveTextContent(/^B$/)
  })

  // The djay layout moves every control and drops none: each deck keeps its key in the head, its
  // pads in the cue row, its transport, its tempo, key lock and nudges in the column on its
  // right, the mixer between the decks and the crossfader under both decks.
  it('keeps every deck control', () => {
    renderDecks(mixOf())
    const places = (letter: 'a' | 'b') => ({
      'tempo-column': [
        'mix-sync',
        'mix-master',
        'mix-bpm',
        'mix-pitch',
        'mix-pitch-menu',
        'mix-tempo',
        'mix-key-lock',
        'mix-nudge-back',
        'mix-nudge-ahead',
      ],
      head: [`mix-edit-${letter}`],
      cues: ['mix-pad-A', 'mix-pad-H'],
      transport: [
        'cues-play',
        'mix-cue',
        'mix-call-prev',
        'mix-call-next',
        'mix-loop-halve',
        'mix-loop',
        'mix-loop-double',
        'mix-jump-back',
        'mix-jump-size',
        'mix-jump-ahead',
      ],
    })
    for (const letter of ['a', 'b'] as const) {
      for (const [place, ids] of Object.entries(places(letter))) {
        const box = deck(letter).getByTestId(`mix-${place}-${letter}`)
        for (const id of ids) expect(box).toContainElement(within(box).getByTestId(id))
      }
      expect(deck(letter).getAllByTestId(/^mix-pad-[A-H]$/)).toHaveLength(8)
      expect(openRange(letter).getByTestId('mix-range')).toBeInTheDocument()
    }
    const precedes = (first: string, second: string) =>
      screen.getByTestId(first).compareDocumentPosition(screen.getByTestId(second)) &
      Node.DOCUMENT_POSITION_FOLLOWING
    expect(precedes('mix-deck-a', 'mix-mixer')).toBeTruthy()
    expect(precedes('mix-mixer', 'mix-deck-b')).toBeTruthy()
    expect(precedes('mix-transport-a', 'mix-fader')).toBeTruthy()
    expect(precedes('mix-fader', 'mix-transport-b')).toBeTruthy()
    expect(within(screen.getByTestId('mix-mixer')).queryByTestId('mix-fader')).toBeNull()
  })

  // djay's transport reads Play, CUE, loop and jump from the left on both decks: on B, mirrored,
  // Vicent reached for Play where A keeps its jump.
  it("lays out B's transport and cover as A's", () => {
    renderDecks(mixOf({ b: deckOf(undefined) }))
    for (const letter of ['a', 'b'] as const)
      expect(
        readsInOrder(deck(letter).getByTestId(`mix-transport-${letter}`), [
          'cues-play',
          'mix-cue',
          'mix-loop',
          'mix-jump-back',
        ]),
      ).toBe(true)
    for (const box of ['parentElement', 'nextElementSibling'] as const)
      expect(deck('b').getByTestId('mix-cover-b')[box]?.className).toBe(
        deck('a').getByTestId('mix-cover-a')[box]?.className,
      )
  })

  // Moving the controls into the djay layout must not change what any of them does on
  // either deck.
  it('every deck control keeps its action', () => {
    const mix = mixOf()
    mix.b = { ...mix.b, cues: [cue(6_000, 0), cue(9_000, 1)] }
    renderDecks(mix)
    for (const letter of ['a', 'b'] as const) {
      fireEvent.pointerDown(deck(letter).getByTestId('mix-cue'))
      fireEvent.pointerUp(deck(letter).getByTestId('mix-cue'))
      for (const id of ['mix-sync', 'mix-pad-A', 'mix-loop'])
        fireEvent.click(deck(letter).getByTestId(id))
      fireEvent.click(deck(letter).getByTestId('mix-call-next'))
    }
    expect(mix.a.cue).toHaveBeenCalledTimes(1)
    expect(mix.b.cue).toHaveBeenCalledTimes(1)
    expect(mix.a.setSync).not.toHaveBeenCalled()
    expect(mix.b.setSync).toHaveBeenCalledWith(false)
    expect(mix.a.jumpHot).toHaveBeenCalledWith(0)
    expect(mix.b.jumpHot).toHaveBeenCalledWith(0)
    expect(mix.a.loop).toHaveBeenCalledTimes(1)
    expect(mix.b.loop).toHaveBeenCalledTimes(1)
    expect(mix.a.jumpCall).toHaveBeenCalledWith(1)
    expect(mix.b.jumpCall).toHaveBeenCalledWith(1)
  })

  // Surco writes words as words: controller capitals shouted next to the rest of the app.
  it('writes Sync, Master, Cue and Call as words, not in capitals', () => {
    renderDecks(mixOf())
    expect(deck('a').getByTestId('mix-sync')).toHaveTextContent(/^Sync$/)
    expect(deck('a').getByTestId('mix-master')).toHaveTextContent(/^Master$/)
    expect(deck('a').getByTestId('mix-cue')).toHaveTextContent(/^Cue$/)
    expect(deck('a').getByTestId('mix-call')).toHaveTextContent(i18n.t('player.call'))
    expect(i18n.t('player.call')).toBe('Call')
  })

  it('names its controls', () => {
    renderDecks(mixOf())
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
    expect(deck('b').getByTestId('mix-pitch-menu')).toHaveAccessibleName(
      `${i18n.t('editor.matchingMixRange')} ±10`,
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

// Both decks playing pass a beat four times a second each: the mixer, the decks and their
// faders drawn again on every one cost the renderer for nothing, since only the beat meter
// reads it.
describe('what draws again while the decks play', () => {
  let frames: FrameRequestCallback[] = []
  let clock = 0
  const at = (ms: number) =>
    act(() => {
      clock = ms
      const due = frames
      frames = []
      for (const frame of due) frame(ms)
    })
  beforeEach(() => {
    frames = []
    clock = 0
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
    vi.stubGlobal('cancelAnimationFrame', () => {})
    vi.spyOn(performance, 'now').mockImplementation(() => clock)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.mocked(performance.now).mockRestore()
  })

  // Five seconds of frames over the whole player take about 2 s alone and more than the
  // default 5 s with the full suite running beside it.
  // A deck playing ticks its playhead every frame. Any component that draws again on a tick
  // keeps the main thread's React queue busy, and a search typed meanwhile took 5 s to land.
  it('draws no component on a playhead tick, only on a new beat, while the clock and the wave still move', () => {
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      setTransform: vi.fn(),
    } as never)
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 400,
      height: 120,
    } as DOMRect)
    const mix = mixOf()
    mix.a = { ...mix.a, playing: true, drops: [60_000], position: () => clock }
    mix.b = { ...mix.b, playing: true, drops: [40_000], position: () => clock }
    renderDecks(mix)
    at(0)
    const remaining = deck('a').getByTestId('mix-remaining')
    const before = playerCommits.count
    const detail = screen.getAllByTestId('cue-detail-layer')[0].style.transform
    for (let ms = 16; ms <= 1_900; ms += 16) at(ms)
    const frames = Math.floor(1_900 / 16)
    expect(playerCommits.count - before).toBeLessThanOrEqual(frames / 10)
    expect(remaining).toHaveTextContent('4:58.')
    expect(screen.getAllByTestId('cue-detail-layer')[0].style.transform).not.toBe(detail)
    canvas.mockRestore()
    rect.mockRestore()
  }, 20_000)

  // A width asks the browser for a layout on every frame of playing, and a layout makes it
  // test where the pointer is; a scale is the compositor's alone.
  it('grows the played part of the overview by scale, not by width', () => {
    const mix = mixOf()
    mix.a = { ...mix.a, playing: true, position: () => clock }
    renderDecks(mix)
    at(0)
    const played = within(screen.getByTestId('mix-overview-a')).getByTestId('mix-played')
    at(150_000)
    expect(played.style.transform).toBe('scaleX(0.5)')
    expect(played.style.width).toBe('')
  })

  // The playhead is drawn where the deck sounds, a start lead behind where a change made now
  // lands: a swipe placed from the drawing read a deck it had just sent on as still where it
  // was, and the next step sent it to the same beat again.
  it('moves a playing deck as far on the second of two swipe steps inside one start lead as on the first', () => {
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 400,
      height: 120,
    } as DOMRect)
    let placed = 4_000
    const seek = vi.fn((ms: number) => {
      placed = ms
      return true
    })
    const mix = mixOf()
    mix.a = { ...mix.a, playing: true, position: () => 4_000, placement: () => placed, seek }
    renderDecks(mix)
    at(0)
    const stage = lane('a').getByTestId('cue-detail')

    fireEvent.wheel(stage, { deltaX: 40 })
    at(8)
    fireEvent.wheel(stage, { deltaX: 40 })

    const targets = seek.mock.calls.map(([ms]) => ms)
    expect(targets).toHaveLength(2)
    expect(targets[0]).toBeGreaterThan(4_000)
    expect(targets[1] - targets[0]).toBeGreaterThan((targets[0] - 4_000) / 2)
    rect.mockRestore()
  })

  it('drags a playing deck from where it was just sent, not from where it still sounds', () => {
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 400,
      height: 120,
    } as DOMRect)
    const seek = vi.fn()
    const mix = mixOf()
    mix.a = { ...mix.a, playing: true, position: () => 4_000, placement: () => 6_000, seek }
    renderDecks(mix)
    at(0)
    const stage = lane('a').getByTestId('cue-detail')

    fireEvent.mouseDown(stage, { button: 0, clientX: 200 })
    fireEvent.mouseMove(window, { clientX: 196 })
    fireEvent.mouseUp(window)

    expect(seek).toHaveBeenCalledOnce()
    expect(Math.abs(seek.mock.calls[0][0] - 6_000)).toBeLessThanOrEqual(500)
    rect.mockRestore()
  })

  it('a new beat redraws the beat meter, not the mixer', () => {
    const mix = mixOf()
    mix.a = { ...mix.a, playing: true, drops: [60_000], position: () => clock }
    mix.b = { ...mix.b, playing: true, drops: [40_000], position: () => clock * 1.01 }
    renderDecks(mix)
    at(0)
    const before = knobRenders.count
    const lit = new Set<string>()
    for (let ms = 16; ms <= 5_000; ms += 16) {
      at(ms)
      const on = screen.getByTestId('mix-beat-a').querySelector('[data-on]')
      if (on) lit.add(on.getAttribute('data-testid') ?? '')
    }
    expect(lit.size).toBe(4)
    expect(knobRenders.count).toBe(before)
  }, 20_000)
})

describe('the decks laid out as djay', () => {
  const follows = (first: HTMLElement, second: HTMLElement) =>
    !first.contains(second) &&
    !second.contains(first) &&
    (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0

  // Vicent mixes reading each deck as djay draws it, top to bottom: what plays, where it is
  // in the whole track, its hot cues, the wave under the playhead and the transport.
  it('stacks each deck as head, overview, cue row and wave, its transport under them', () => {
    renderDecks(mixOf())
    for (const letter of ['a', 'b'] as const) {
      const stack = deck(letter).getByTestId(`mix-stack-${letter}`)
      const order = ['head', 'overview', 'cues', 'deck-lane'].map((part) =>
        within(stack).getByTestId(`mix-${part}-${letter}`),
      )
      for (let i = 1; i < order.length; i++) expect(follows(order[i - 1], order[i])).toBe(true)
      const transport = deck(letter).getByTestId(`mix-transport-${letter}`)
      expect(stack).not.toContainElement(transport)
      expect(follows(stack, transport)).toBe(true)
    }
  })

  // Each deck has its tempo in a column of its own on the mixer's side: after A's wave and
  // before B's, so the two mirror around the mixer. Vicent asked for it on 07/12 on seeing B's
  // column out at the window's edge. It runs down beside the transport row without holding any
  // of it.
  it('gives each deck a tempo column beside its wave, mirrored on B', () => {
    renderDecks(mixOf())
    for (const letter of ['a', 'b'] as const) {
      const column = deck(letter).getByTestId(`mix-tempo-column-${letter}`)
      expect(column.parentElement).toBe(screen.getByTestId(`mix-deck-${letter}`))
      const stack = deck(letter).getByTestId(`mix-stack-${letter}`)
      expect(letter === 'a' ? follows(stack, column) : follows(column, stack)).toBe(true)
      expect(column).toHaveAttribute('data-side', letter === 'a' ? 'right' : 'left')
      expect(column).not.toContainElement(deck(letter).getByTestId(`mix-transport-${letter}`))
      expect(
        readsInOrder(column, [
          'mix-sync',
          'mix-bpm',
          'mix-pitch',
          'mix-pitch-menu',
          'mix-master',
          'mix-tempo',
          'mix-key-lock',
          'mix-nudge-back',
          'mix-nudge-ahead',
        ]),
      ).toBe(true)
    }
    expect(
      follows(screen.getByTestId('mix-tempo-column-a'), screen.getByTestId('mix-center')),
    ).toBe(true)
    expect(follows(screen.getByTestId('mix-center'), screen.getByTestId('mix-deck-b'))).toBe(true)
  })

  // Both decks take the same room, tempo column included, so the mixer between them sits at the
  // exact centre of the window.
  it('gives both decks the same width with the column, 84 px of it', () => {
    renderDecks(mixOf())
    expect(screen.getByTestId('mix-deck-a')).toHaveStyle({
      gridTemplateColumns: 'minmax(0,1fr) 84px',
    })
    expect(screen.getByTestId('mix-deck-b')).toHaveStyle({
      gridTemplateColumns: '84px minmax(0,1fr)',
    })
  })

  // The header only says what is playing: the tempo's controls left it for the column, so a
  // narrow deck has no tempo line to drop under it.
  it('leaves the tempo, sync, master and key lock out of the head', () => {
    renderDecks(mixOf())
    for (const letter of ['a', 'b'] as const) {
      const head = within(deck(letter).getByTestId(`mix-head-${letter}`))
      for (const id of [
        'mix-bpm',
        'mix-pitch',
        'mix-pitch-menu',
        'mix-sync',
        'mix-master',
        'mix-key-lock',
      ])
        expect(head.queryByTestId(id)).toBeNull()
      expect(deck(letter).queryByTestId(`mix-tempo-line-${letter}`)).toBeNull()
    }
  })

  // The fader, the range's mark and the nudges are in reach at all times, as on a CDJ: nothing
  // of the tempo hides behind a popover, which only the range menu is.
  it('shows the fader and the nudges without opening anything', () => {
    renderDecks(mixOf())
    for (const letter of ['a', 'b'] as const) {
      const column = within(deck(letter).getByTestId(`mix-tempo-column-${letter}`))
      expect(column.getByTestId('mix-tempo-ticks')).toBeInTheDocument()
      expect(column.getByTestId('mix-tempo')).toBeInTheDocument()
      expect(column.getByTestId('mix-nudge-back')).toBeInTheDocument()
      expect(column.getByTestId('mix-nudge-ahead')).toBeInTheDocument()
      expect(column.getByTestId('mix-pitch-menu')).toHaveAttribute('aria-expanded', 'false')
      expect(column.queryByTestId('mix-range')).toBeNull()
    }
  })

  // djay marks the centre of the pitch fader with a green dot, and puts the key lock beside the
  // fader, as a note.
  it('marks the fader centre and lights the key lock beside it', () => {
    const mix = mixOf()
    mix.b = { ...mix.b, keyLock: false }
    renderDecks(mix)
    for (const letter of ['a', 'b'] as const)
      expect(deck(letter).getByTestId(`mix-tempo-centre-${letter}`)).toHaveAttribute(
        'aria-hidden',
        'true',
      )
    expect(deck('a').getByTestId('mix-key-lock')).toHaveAttribute('aria-pressed', 'true')
    expect(deck('b').getByTestId('mix-key-lock')).toHaveAttribute('aria-pressed', 'false')
    expect(deck('b').getByTestId('mix-key-lock')).toHaveAccessibleName(
      i18n.t('editor.matchingMixKeyLock'),
    )
    expect(hoverTooltip(deck('b').getByTestId('mix-key-lock'))).toBe(
      i18n.t('editor.matchingMixKeyLock'),
    )
    fireEvent.click(deck('b').getByTestId('mix-key-lock'))
    expect(mix.b.setKeyLock).toHaveBeenCalledWith(true)
  })

  // A set too long for memory streams from its file and cannot hold its key: the note stays
  // where it is, dimmed and not lit, so the column never shifts, and a press changes nothing,
  // leaving the DJ's key lock for the next track.
  it('dims the key lock of a deck that cannot hold its key, in its place, and ignores a press', () => {
    const mix = mixOf()
    mix.b = { ...mix.b, keyLock: true, keyLockAvailable: false }
    renderDecks(mix)
    const note = deck('b').getByTestId('mix-key-lock')
    expect(note).toHaveAttribute('aria-disabled', 'true')
    expect(note).toHaveAttribute('aria-pressed', 'false')
    expect(note).not.toHaveAttribute('data-lit')
    expect(
      readsInOrder(deck('b').getByTestId('mix-tempo-column-b'), [
        'mix-tempo',
        'mix-key-lock',
        'mix-nudge-back',
      ]),
    ).toBe(true)
    fireEvent.click(note)
    fireEvent.keyDown(note, { key: 'Enter' })
    expect(mix.b.setKeyLock).not.toHaveBeenCalled()
    const held = deck('a').getByTestId('mix-key-lock')
    expect(held).not.toHaveAttribute('aria-disabled')
    expect(held).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(held)
    expect(mix.a.setKeyLock).toHaveBeenCalledWith(false)
  })

  // The range is changed from the ▾ beside the pitch, in a small menu that opens and closes
  // like the others in the app.
  it('opens the range from the pitch and closes it again', () => {
    const mix = mixOf()
    renderDecks(mix)
    for (const letter of ['a', 'b'] as const) {
      const trigger = deck(letter).getByTestId('mix-pitch-menu')
      expect(trigger).toHaveAttribute('aria-expanded', 'false')
      const menu = openRange(letter)
      expect(trigger).toHaveAttribute('aria-expanded', 'true')
      for (const range of ['6', '10', '16'])
        expect(menu.getByTestId(`mix-range-option-${range}`)).toHaveTextContent(`±${range}`)
      expect(menu.getByTestId('mix-range-option-10')).toHaveAttribute('aria-pressed', 'true')
      expect(menu.getByTestId('mix-range-option-6')).toHaveAttribute('aria-pressed', 'false')
      fireEvent.keyDown(menu.getByTestId('mix-range'), { key: 'Escape' })
      expect(deck(letter).queryByTestId('mix-range')).toBeNull()
      openRange(letter)
      fireEvent.mouseDown(document.body)
      expect(deck(letter).queryByTestId('mix-range')).toBeNull()
    }
  })

  // The key is a second line of the time block after the total time, so a narrow deck gives its
  // own slot to the title; it keeps its testid and its verdict colour wherever it is drawn.
  it('reads the key after the total time, in the time block', () => {
    renderDecks(mixOf({ b: deckOf({ ...ALIKE[0], key: '9A' }) }))
    for (const letter of ['a', 'b'] as const) {
      const time = within(deck(letter).getByTestId(`mix-head-time-${letter}`))
      if (letter === 'a') expect(time.getByTestId('mix-key')).toHaveTextContent('8A')
      else {
        expect(time.getByTestId('mix-key')).toHaveTextContent('9A')
        expect(time.getByTestId('mix-key')).toHaveAttribute('data-fits', 'true')
      }
      expect(follows(time.getByTestId('mix-duration'), time.getByTestId('mix-key'))).toBe(true)
    }
  })

  it('says the range it holds in the ▾ tooltip', () => {
    renderDecks(mixOf())
    expect(hoverTooltip(deck('a').getByTestId('mix-pitch-menu'))).toBe(
      `${i18n.t('editor.matchingMixRange')} ±10`,
    )
  })

  // The menu is reached and left by keyboard like the menus beside it: Tab leaves it, Escape
  // closes it from the toggle too, and focus going elsewhere closes it, so it never lingers.
  describe('the range menu with the keyboard', () => {
    it('closes with Tab from inside it', () => {
      renderDecks(mixOf())
      const menu = openRange('b')
      fireEvent.keyDown(menu.getByTestId('mix-range-option-10'), { key: 'Tab' })
      expect(deck('b').queryByTestId('mix-range-menu-b')).toBeNull()
    })

    it('closes with Escape from the toggle', () => {
      renderDecks(mixOf())
      openRange('b')
      fireEvent.keyDown(deck('b').getByTestId('mix-pitch-menu'), { key: 'Escape' })
      expect(deck('b').queryByTestId('mix-range-menu-b')).toBeNull()
    })

    it('hands the focus back to the toggle when Tab or Escape closes it', () => {
      renderDecks(mixOf())
      for (const key of ['Tab', 'Escape']) {
        const menu = openRange('b')
        act(() => menu.getByTestId('mix-range-option-10').focus())
        fireEvent.keyDown(document.activeElement as HTMLElement, { key })
        expect(deck('b').queryByTestId('mix-range-menu-b')).toBeNull()
        expect(document.activeElement).toBe(deck('b').getByTestId('mix-pitch-menu'))
        act(() => (document.activeElement as HTMLElement).blur())
      }
    })

    it('closes when focus goes outside it, and stays while it moves within', () => {
      renderDecks(mixOf())
      const menu = openRange('b')
      act(() => menu.getByTestId('mix-range-option-6').focus())
      act(() => deck('b').getByTestId('mix-pitch-menu').focus())
      expect(deck('b').getByTestId('mix-range-menu-b')).toBeInTheDocument()
      act(() => deck('b').getByTestId('mix-edit-b').focus())
      expect(deck('b').queryByTestId('mix-range-menu-b')).toBeNull()
    })

    it('leaves the arrow keys to the tempo fader and keeps the menu closed', () => {
      renderDecks(mixOf())
      const slider = deck('b').getByTestId('mix-tempo')
      for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'])
        expect(fireEvent.keyDown(slider, { key })).toBe(true)
      expect(deck('b').queryByTestId('mix-range-menu-b')).toBeNull()
    })
  })

  // The tempo fader is settable from the start: keeping it in its column must not take it from
  // a deck that is empty either, and the room of the readings stays held. The fader still moves
  // within its range without a BPM, so the range stays settable too.
  it('keeps the tempo fader and the readings on an empty deck', () => {
    renderDecks(mixOf({ b: deckOf(undefined) }))
    const column = within(deck('b').getByTestId('mix-tempo-column-b'))
    expect(column.getByTestId('mix-tempo')).toBeInTheDocument()
    expect(openRange('b').getByTestId('mix-range')).toBeInTheDocument()
    expect(column.queryByTestId('mix-bpm')).toBeNull()
    expect(column.getByTestId('mix-bpm-sizer')).toHaveTextContent(/^888\.8$/)
    expect(column.queryByTestId('mix-bpm-unit')).toBeNull()
  })

  // A track with no BPM (or a BPM of 0) has no tempo to read, so the slot says so with a dash
  // instead of an empty gap; the fader still moves within its range, so the range stays open.
  it.each([undefined, 0])(
    'shows a dash for a track with a BPM of %s and keeps its range open',
    (bpm) => {
      const mix = mixOf({ b: { ...deckOf({ ...ALIKE[0], bpm }), liveBpm: undefined } })
      renderDecks(mix)
      const column = within(deck('b').getByTestId('mix-tempo-column-b'))
      expect(column.getByTestId('mix-bpm')).toHaveTextContent('–')
      expect(column.queryByTestId('mix-pitch')).toBeNull()
      expect(column.getByTestId('mix-pitch-menu')).not.toHaveAttribute('aria-disabled')
      fireEvent.click(openRange('b').getByTestId('mix-range-option-16'))
      expect(mix.b.setRange).toHaveBeenCalledWith(16)
    },
  )

  // The letter was a filled square on the cover's corner, easy to take for hot cue A right under
  // it. As djay's it is a plain letter in the deck's colour to the left of the cover, the same on
  // both decks and held in its place on an empty one.
  it('puts the deck letter as plain text to the left of the cover, on both decks', () => {
    renderDecks(mixOf({ b: deckOf(undefined) }))
    for (const letter of ['a', 'b'] as const) {
      const mark = deck(letter).getByTestId(`mix-letter-${letter}`)
      const cover = deck(letter).getByTestId(`mix-cover-${letter}`)
      expect(mark).toHaveTextContent(letter.toUpperCase())
      expect(mark).toHaveAttribute('aria-hidden', 'true')
      expect(deck(letter).getByTestId(`mix-head-${letter}`)).toContainElement(mark)
      expect(follows(mark, cover)).toBe(true)
      expect(cover.parentElement).not.toContainElement(mark)
      expect(cover.parentElement?.querySelector('[class*="ring-"]')).toBeNull()
    }
  })

  // BPM, pitch and key already stand in the head and the column: a platter repeated them.
  it('draws no platter', () => {
    renderDecks(mixOf())
    expect(screen.queryAllByTestId(/^mix-platter/)).toHaveLength(0)
  })

  // The crossfader blends both decks, so as djay 6's it runs between their transports, centred
  // under the mixer: A's transport, the crossfader, B's, one row under the decks and the mixer.
  it('runs the crossfader between the two transports, under the mixer', () => {
    renderDecks(mixOf())
    const row = screen.getByTestId('mix-crossfader')
    const decks = screen.getByTestId('mix-deck-row')
    expect(row).toContainElement(screen.getByTestId('mix-fader'))
    expect(row).toContainElement(screen.getByTestId('mix-fader-ticks'))
    expect(decks).toContainElement(row)
    expect(screen.getByTestId('mix-center')).not.toContainElement(row)
    expect(follows(screen.getByTestId('mix-center'), row)).toBe(true)
    expect(follows(screen.getByTestId('mix-transport-a'), row)).toBe(true)
    expect(follows(row, screen.getByTestId('mix-transport-b'))).toBe(true)
    expect(within(row).queryByText('A')).toBeNull()
    expect(within(row).queryByText('B')).toBeNull()
  })

  // The decks' waves run down to the transport row with nothing between them, and the row has
  // the room of its own buttons and their names: both are fixed, so loading moves nothing.
  it('gives the transport row its own track under the decks', () => {
    renderDecks(mixOf())
    const decks = screen.getByTestId('mix-deck-row')
    expect(decks).toHaveStyle({ gridTemplateRows: '296px 50px' })
    expect(decks).toHaveStyle({ rowGap: '0' })
  })

  // Call ‹ › moves between the memory cues, as Cue's second job: as djay's, the arrows stand on
  // each side of Cue in one box, always in reach, so the DJ steps through several.
  it('calls the previous and next cue from the arrows on each side of Cue', () => {
    const mix = mixOf()
    renderDecks(mix)
    expect(deck('b').queryByTestId('mix-call-menu')).toBeNull()
    fireEvent.click(deck('b').getByTestId('mix-call-prev'))
    expect(mix.b.jumpCall).toHaveBeenCalledWith(-1)
    fireEvent.click(deck('b').getByTestId('mix-call-next'))
    expect(mix.b.jumpCall).toHaveBeenLastCalledWith(1)
    expect(mix.a.jumpCall).not.toHaveBeenCalled()
  })

  // An empty deck has no cue to call.
  it("keeps an empty deck's Call off", () => {
    const mix = mixOf({ b: deckOf(undefined) })
    renderDecks(mix)
    for (const id of ['mix-call-prev', 'mix-call-next']) {
      expect(deck('b').getByTestId(id)).toHaveAttribute('aria-disabled', 'true')
      fireEvent.click(deck('b').getByTestId(id))
    }
    expect(mix.b.jumpCall).not.toHaveBeenCalled()
  })

  // As djay's, Cue, Loop and Jump are each one box with the arrows on its sides, the same on both
  // decks: the same box, the same arrows, the value or the action between them.
  it('draws Cue, Loop and Jump as one box each with an arrow on each side', () => {
    renderDecks(mixOf())
    for (const letter of ['a', 'b'] as const) {
      const d = deck(letter)
      const group = (back: string, middle: string, ahead: string) => {
        const [first, mid, last] = [back, middle, ahead].map((id) => d.getByTestId(id))
        const box = first.parentElement as HTMLElement
        expect(box).toContainElement(mid)
        expect(box).toContainElement(last)
        expect(readsInOrder(box, [back, middle, ahead])).toBe(true)
        return { box, first, last }
      }
      const cueBox = group('mix-call-prev', 'mix-cue', 'mix-call-next')
      const loopBox = group('mix-loop-halve', 'mix-loop', 'mix-loop-double')
      const jumpBox = group('mix-jump-back', 'mix-jump-size', 'mix-jump-ahead')
      expect(cueBox.box.className).toBe(loopBox.box.className)
      expect(jumpBox.box.className).toBe(loopBox.box.className)
      for (const side of ['first', 'last'] as const) {
        expect(cueBox[side].className).toBe(loopBox[side].className)
        expect(jumpBox[side].className).toBe(loopBox[side].className)
      }
    }
  })

  // djay draws Cue, Loop and Jump as bare text between arrows: a filled capsule made each group
  // weigh as much as Play, which is the only transport control with an outline.
  it('draws Cue, Loop and Jump with no fill at rest on both decks', () => {
    renderDecks(mixOf())
    for (const letter of ['a', 'b'] as const) {
      const d = deck(letter)
      for (const id of ['mix-cue', 'mix-loop', 'mix-jump-size']) {
        const classes = d.getByTestId(id).className.split(/\s+/)
        expect(classes.filter((c) => /^(aria-pressed:)?bg-/.test(c))).toEqual([])
      }
      const group = d.getByTestId('mix-cue').parentElement as HTMLElement
      expect(group.className).not.toMatch(/(^|\s)bg-/)
    }
  })

  // Play is the one outlined control, in its deck's own colour on both decks. The outline is a
  // ring inside the box so it never changes the button's size.
  // An inline box-shadow would beat the global focus ring and a keyboard user would lose the
  // focus on Play, so the outline is a class that keeps the ring when focused.
  it('keeps the focus ring on Play beside its outline', () => {
    renderDecks(mixOf())
    for (const letter of ['a', 'b'] as const) {
      expect(deck(letter).getByTestId('cues-play').className).toContain(
        'focus-visible:shadow-[inset_0_0_0_1.5px_var(--play-ring),var(--ring)]',
      )
      expect(deck(letter).getByTestId('cues-play').style.boxShadow).toBe('')
    }
  })

  it('outlines Play at 1.5px in its deck colour with no fill, playing or not', () => {
    const mix = mixOf()
    mix.a = { ...mix.a, playing: true }
    renderDecks(mix)
    const tone = { a: '--color-accent', b: '--color-warn-label' }
    for (const letter of ['a', 'b'] as const) {
      const play = deck(letter).getByTestId('cues-play')
      expect(play.style.getPropertyValue('--play-ring')).toBe(`var(${tone[letter]})`)
      expect(play.className).toContain('shadow-[inset_0_0_0_1.5px_var(--play-ring)]')
      expect(play.className).toContain(`text-[var(${tone[letter]})]`)
      expect(play.className).not.toMatch(/(^|\s)(aria-pressed:)?bg-/)
    }
  })

  // Sync speaks the transport's language: a tile at rest made it the one boxed control among
  // Play, Cue and Loop, so it is bare text with their corners, and the hover and its deck's tint
  // when lit are what say it is a button. A shadow or border would also beat the focus ring.
  it('draws Sync bare at rest like the rest of the transport, lit in its deck colour', () => {
    renderDecks(mixOf())
    for (const letter of ['a', 'b'] as const) {
      const sync = deck(letter).getByTestId('mix-sync')
      const classes = sync.className.split(/\s+/)
      expect(classes).toContain('rounded-lg')
      expect(classes.filter((c) => /^bg-/.test(c))).toEqual([])
      expect(classes).toContain('hover:bg-[var(--color-hover)]')
      expect(classes).toEqual(expect.arrayContaining(['h-[30px]', 'w-16']))
      expect(classes.filter((c) => /^(border|shadow|ring|outline)/.test(c))).toEqual([])
      expect(sync.style.boxShadow).toBe('')
    }
    expect(deck('a').getByTestId('mix-sync').className).toContain(
      'aria-pressed:text-[var(--color-accent)]',
    )
    expect(deck('b').getByTestId('mix-sync').className).toContain(
      'aria-pressed:text-[var(--color-warn-label)]',
    )
  })

  // Master is text in its deck's colour when on and faint when off, with no box, so the deck
  // that leads is the one that is coloured and nothing else about the row moves.
  it('draws Master as bare text with no fill, in its deck colour when on', () => {
    renderDecks(mixOf({ master: 'a' }))
    for (const letter of ['a', 'b'] as const) {
      const classes = deck(letter).getByTestId('mix-master').className.split(/\s+/)
      expect(classes.filter((c) => /^((aria-pressed|hover|active):)?bg-/.test(c))).toEqual([])
      expect(classes).toContain('text-[var(--color-fg-faint)]')
      expect(classes).toContain('h-[18px]')
      expect(classes).toContain('px-1.5')
    }
    expect(deck('a').getByTestId('mix-master').className).toContain(
      'aria-pressed:text-[var(--color-accent)]',
    )
    expect(deck('b').getByTestId('mix-master').className).toContain(
      'aria-pressed:text-[var(--color-warn-label)]',
    )
  })

  // djay's loop: the length between ‹ ›, halved or doubled a step at a time, and pressing
  // it starts or ends the loop.
  it('halves and doubles the loop from its arrows and toggles it from its length', () => {
    const mix = mixOf()
    renderDecks(mix)
    const loop = deck('a').getByTestId('mix-loop')
    expect(loop).toHaveTextContent(/^8$/)
    fireEvent.click(deck('a').getByTestId('mix-loop-halve'))
    expect(mix.a.setLoopBeats).toHaveBeenLastCalledWith(4)
    fireEvent.click(deck('a').getByTestId('mix-loop-double'))
    expect(mix.a.setLoopBeats).toHaveBeenLastCalledWith(16)
    fireEvent.click(loop)
    expect(mix.a.loop).toHaveBeenCalledOnce()
    cleanup()
    const ends = mixOf()
    ends.a = { ...ends.a, loopState: { on: false, beats: 1, startMs: 0, endMs: 0 } }
    ends.b = { ...ends.b, loopState: { on: false, beats: 32, startMs: 0, endMs: 0 } }
    renderDecks(ends)
    expect(deck('a').getByTestId('mix-loop-halve')).toHaveAttribute('aria-disabled', 'true')
    expect(deck('b').getByTestId('mix-loop-double')).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(deck('a').getByTestId('mix-loop-halve'))
    expect(ends.a.setLoopBeats).not.toHaveBeenCalled()
  })

  // Small words under the transport say what each group is, as djay's.
  it('names the transport groups under them', () => {
    renderDecks(mixOf())
    const transport = within(deck('a').getByTestId('mix-transport-a'))
    expect(transport.getByTestId('mix-call')).toHaveTextContent(i18n.t('player.call'))
    expect(transport.getByTestId('mix-loop-label')).toHaveTextContent(
      i18n.t('editor.matchingMixLoop'),
    )
    expect(transport.getByTestId('mix-jump-label')).toHaveTextContent(/^Jump$/)
  })

  // The head reads as djay's: time left, the track's length under it, and the key, in the
  // fit's colour on B.
  it('reads the time left over the length, and the key in its verdict colour', () => {
    renderDecks(mixOf({ b: deckOf({ ...ALIKE[0], key: '9A' }) }))
    for (const letter of ['a', 'b'] as const) {
      const time = within(deck(letter).getByTestId(`mix-head-time-${letter}`))
      expect(follows(time.getByTestId('mix-remaining'), time.getByTestId('mix-duration'))).toBe(
        true,
      )
      expect(time.getByTestId('mix-duration')).toHaveTextContent(/^5:00$/)
    }
    expect(deck('b').getByTestId('mix-key')).toHaveAttribute('data-fits', 'true')
    expect(deck('a').getByTestId('mix-key')).not.toHaveAttribute('data-fits')
    expect(screen.queryByTestId('mix-head-bpm')).toBeNull()
  })

  // As djay's, the deck is as tall as its mixer channel needs, and its own wave takes what the
  // low cue row and transport leave: the deck's height is fixed, so nothing in it moves.
  it('fixes each deck height and leaves its own wave without a height of its own', () => {
    renderDecks(mixOf())
    for (const letter of ['a', 'b'] as const) {
      expect(deck(letter).getByTestId(`mix-stack-${letter}`)).toHaveStyle({ height: '296px' })
      const wave = deck(letter).getByTestId(`mix-deck-lane-${letter}`)
      expect(wave).not.toHaveAttribute('style')
      expect(within(wave).getByTestId('cue-detail')).toBeInTheDocument()
    }
  })

  // djay's head: the time large with its tenths small, a thin rule before the key, and a thin
  // line under the head before the whole track.
  it('reads the head as djay does', () => {
    renderDecks(mixOf({ b: deckOf({ ...ALIKE[0], key: '9A' }) }))
    for (const letter of ['a', 'b'] as const) {
      const head = within(deck(letter).getByTestId(`mix-head-${letter}`))
      expect(head.getByTestId('mix-remaining-tenths')).toHaveTextContent(/^\.0$/)
      expect(head.getByTestId('mix-remaining')).toHaveTextContent('−5:00.0')
      const rule = head.getByTestId(`mix-head-rule-${letter}`)
      expect(follows(head.getByTestId('mix-remaining'), rule)).toBe(true)
      expect(follows(head.getByTestId('mix-duration'), head.getByTestId('mix-key'))).toBe(true)
      const line = deck(letter).getByTestId(`mix-head-line-${letter}`)
      expect(follows(deck(letter).getByTestId(`mix-head-${letter}`), line)).toBe(true)
      expect(follows(line, deck(letter).getByTestId(`mix-overview-${letter}`))).toBe(true)
    }
  })

  // A pad sounds on the press, as a CDJ's: one that waited for the release felt late and, when
  // the hand moved a little between down and up, did nothing at all.
  it('jumps to a hot cue as the pad is pressed, once, and still from the keyboard', () => {
    const mix = mixOf()
    renderDecks(mix)
    const pad = deck('b').getByTestId('mix-pad-B')
    fireEvent.mouseDown(pad, { button: 0 })
    expect(mix.b.jumpHot).toHaveBeenCalledOnce()
    expect(mix.b.jumpHot).toHaveBeenCalledWith(1)
    fireEvent.mouseUp(pad, { button: 0 })
    fireEvent.click(pad, { detail: 1 })
    expect(mix.b.jumpHot).toHaveBeenCalledOnce()
    fireEvent.mouseDown(pad, { button: 2 })
    expect(mix.b.jumpHot).toHaveBeenCalledOnce()
    fireEvent.click(pad, { detail: 0 })
    expect(mix.b.jumpHot).toHaveBeenCalledTimes(2)
  })

  // The two pixels between pads read as a gap but answered nothing: a press that fell there was
  // lost. The gap is now each pad's own transparent edge, so every pixel of the row is a pad.
  it('leaves no dead gap between the pads', () => {
    renderDecks(mixOf())
    const row = deck('a').getByTestId('mix-cues-a')
    expect(row.className).not.toMatch(/\bgap-/)
    expect(deck('a').getByTestId('mix-pad-A')).toHaveClass(
      'border-x',
      'border-transparent',
      'bg-clip-padding',
    )
  })

  // A hot cue on the overview is a 12 px square: grabbed only on its exact pixels, a press a
  // little off seeked the deck to where it fell instead. It is caught over 24 px and the whole
  // strip's height, and on the press, so the deck never first jumps to the pixel pressed.
  it('takes a hot cue on the overview on the press, over a hit wider than its square', () => {
    const mix = mixOf()
    renderDecks(mix)
    const overview = within(deck('a').getByTestId('mix-overview-a'))
    const mark = overview.getByTestId('cue-wave-hot-A')
    expect(mark).toHaveClass('after:w-6', 'after:h-7')
    expect(overview.getByTestId('cue-wave-call-4000')).toHaveClass('after:w-6', 'after:h-7')
    fireEvent.mouseDown(mark, { button: 0 })
    expect(mix.a.seek).toHaveBeenCalledOnce()
    expect(mix.a.seek).toHaveBeenCalledWith(8_000, true)
    fireEvent.click(mark, { detail: 1 })
    expect(mix.a.seek).toHaveBeenCalledOnce()
  })

  // Cues read the same everywhere in Surco, as on the list row: a hot cue a small square in
  // its colour with its letter, a CALL a small triangle. The overview only drops its own box.
  it('marks the overview as the list row does, hot cues as lettered squares and CALLs as triangles', () => {
    renderDecks(mixOf())
    const overview = within(deck('a').getByTestId('mix-overview-a'))
    expect(overview.getByTestId('cue-wave')).toHaveAttribute('data-strip', 'true')
    const mark = overview.getByTestId('cue-wave-hot-A')
    expect(mark).not.toHaveAttribute('data-shape')
    expect(mark).toHaveTextContent('A')
    expect(mark.style.backgroundColor).not.toBe('')
    expect(overview.getByTestId('cue-wave-call-4000')).toHaveAttribute('data-paired', 'false')
    expect(mark).toHaveAccessibleName(i18n.t('cueWave.hotCue', { letter: 'A' }))
    const mix = mixOf()
    cleanup()
    renderDecks(mix)
    fireEvent.click(within(deck('a').getByTestId('mix-overview-a')).getByTestId('cue-wave-hot-A'))
    expect(mix.a.seek).toHaveBeenCalledOnce()
    expect(mix.a.seek).toHaveBeenCalledWith(8_000, true)
  })

  // Focus comes back to the size after a pick, and a mouse pick must not light the keyboard ring on
  // it as Loop's button, pressed with the mouse, never shows one.
  it('shows no keyboard ring on the jump size after a mouse pick', () => {
    renderDecks(mixOf())
    const size = deck('a').getByTestId('mix-jump-size')
    fireEvent.click(size)
    fireEvent.click(screen.getByTestId('mix-jump-size-option-8'), { detail: 1 })
    expect(size).toHaveAttribute('data-by-pointer', 'true')
    fireEvent.keyDown(size, { key: 'ArrowDown' })
    expect(size).not.toHaveAttribute('data-by-pointer')
    fireEvent.click(screen.getByTestId('mix-jump-size-option-8'), { detail: 1 })
    expect(size).toHaveAttribute('data-by-pointer', 'true')
    fireEvent.blur(size)
    expect(size).not.toHaveAttribute('data-by-pointer')
    fireEvent.click(size)
    fireEvent.click(screen.getByTestId('mix-jump-size-option-4'), { detail: 0 })
    expect(size).not.toHaveAttribute('data-by-pointer')
  })

  it('centres the jump size between its arrows', () => {
    renderDecks(mixOf())
    const size = deck('a').getByTestId('mix-jump-size')
    expect(size).toHaveAttribute('data-plain', 'true')
    expect(size.firstElementChild).toHaveAttribute('data-align', 'center')
  })

  // djay 6's Jump: « 16 »: the size reads between the arrows, with no chevron of its own, and
  // pressing it opens the sizes; the name under the box is only «Jump».
  it('shows the jump size between its arrows and opens the sizes from it', () => {
    const mix = mixOf()
    renderDecks(mix)
    const size = deck('a').getByTestId('mix-jump-size')
    expect(deck('a').getByTestId('mix-jump-label')).toHaveTextContent(/^Jump$/)
    expect(size).toHaveTextContent(/^16$/)
    expect(size.querySelector('svg')).toBeNull()
    pick(size, 'mix-jump-size-option-8')
    expect(mix.a.setBeatJump).toHaveBeenCalledWith(8)
  })

  // djay 6's channel: the four knobs in a column on the outside, the meter and the ticked
  // fader side by side on the inside, by the line between A and B; B is A in a mirror.
  it("lays each channel out as djay 6's does", () => {
    renderDecks(mixOf())
    const center = screen.getByTestId('mix-center')
    const mixer = within(screen.getByTestId('mix-mixer'))
    for (const letter of ['a', 'b'] as const) {
      const knobs = mixer.getByTestId(`mix-channel-knobs-${letter}`)
      const level = mixer.getByTestId(`mix-channel-level-${letter}`)
      expect(
        readsInOrder(
          knobs,
          ['trim', 'hi', 'mid', 'low'].map((knob) => `mix-knob-${letter}-${knob}`),
        ),
      ).toBe(true)
      expect(within(knobs).queryByTestId(`mix-meter-${letter}`)).toBeNull()
      const meter = within(level).getByTestId(`mix-meter-${letter}`)
      const fader = within(level).getByTestId(`mix-channel-${letter}`)
      expect(within(level).getByTestId(`mix-channel-ticks-${letter}`)).toBeInTheDocument()
      expect(letter === 'a' ? follows(meter, fader) : follows(fader, meter)).toBe(true)
      expect(letter === 'a' ? follows(knobs, level) : follows(level, knobs)).toBe(true)
      expect(mixer.getByTestId(`mix-knob-${letter}-hi`).querySelector('svg')).toHaveAttribute(
        'width',
        '24',
      )
    }
    const edge = (id: string) => within(center).getByTestId(id)
    const order = [
      edge('mix-mixer-edge-a'),
      mixer.getByTestId('mix-channel-knobs-a'),
      mixer.getByTestId('mix-channel-level-a'),
      mixer.getByTestId('mix-mixer-rule'),
      mixer.getByTestId('mix-channel-level-b'),
      mixer.getByTestId('mix-channel-knobs-b'),
      edge('mix-mixer-edge-b'),
    ]
    for (let i = 1; i < order.length; i++) expect(follows(order[i - 1], order[i])).toBe(true)
  })

  // A wider meter than the first one, two bars of 5 px that read from across the booth, and 8
  // px from the fader beside it.
  it('draws each channel meter two 5 px bars wide, 8 px from its fader', () => {
    renderDecks(mixOf())
    for (const letter of ['a', 'b'] as const) {
      expect(screen.getByTestId(`mix-meter-${letter}`)).toHaveStyle({ width: '11px' })
      expect(screen.getByTestId(`mix-channel-level-${letter}`)).toHaveStyle({ columnGap: '8px' })
    }
  })

  // The mixer is a panel of its own, with a line on each outer edge and one down the middle,
  // so it reads as a different thing from the decks beside it.
  it('draws the mixer as a panel with a line on each edge and one down the middle', () => {
    renderDecks(mixOf())
    const center = screen.getByTestId('mix-center')
    for (const id of ['mix-mixer-edge-a', 'mix-mixer-edge-b', 'mix-mixer-rule']) {
      const line = within(center).getByTestId(id)
      expect(line).toHaveAttribute('aria-hidden', 'true')
      expect(line).toBeEmptyDOMElement()
    }
    expect(within(center).getByTestId('mix-mixer')).toBeInTheDocument()
  })

  // A new track's wave eases in over 120 ms by opacity alone, so a changed track does not snap
  // in; the same track drawn again stays as it is and nothing flashes.
  it("fades a deck's wave in when its track changes, not when the same track is drawn again", async () => {
    const mix = mixOf()
    const { rerender } = renderDecks(mix)
    const fade = () => lane('a').getByTestId('mix-wave-fade')
    await waitFor(() => expect(fade()).toHaveAttribute('data-shown', 'true'))
    expect(fade().style.transitionProperty).not.toBe('none')
    rerender({ ...mix, a: { ...mix.a } })
    expect(fade()).toHaveAttribute('data-shown', 'true')
    rerender({ ...mix, a: { ...deckOf(ALIKE[2]) } })
    expect(fade()).toHaveAttribute('data-shown', 'false')
    // Hidden it drops at once: a transition on the way down made the new wave dip and rise
    // again, one frame of fade instead of a fade in.
    expect(fade().style.transitionProperty).toBe('none')
    await waitFor(() => expect(fade()).toHaveAttribute('data-shown', 'true'))
    expect(fade().style.transitionProperty).not.toBe('none')
  })

  // The order checks are only worth having if a reversal done by class fails them as one done
  // by inline style does.
  it('fails the order check for a row reversed by class or by order', () => {
    for (const cls of ['flex-row-reverse', 'flex-col-reverse', 'md:order-1']) {
      const { unmount } = render(
        <div data-testid="box">
          <div className={cls}>
            <span data-testid="one" />
            <span data-testid="two" />
          </div>
        </div>,
      )
      expect(readsInOrder(screen.getByTestId('box'), ['one', 'two'])).toBe(false)
      unmount()
    }
    render(
      <div data-testid="box">
        <div className="flex gap-2">
          <span data-testid="one" />
          <span data-testid="two" />
        </div>
      </div>,
    )
    expect(readsInOrder(screen.getByTestId('box'), ['one', 'two'])).toBe(true)
  })

  // The veil blurs what is behind it, and the waves and meters behind repaint every frame: at rest
  // it is hidden, not just clear, so its blur layer is not kept alive.
  it('marks the veil as over only while a track is dragged onto the deck', () => {
    setDraggedRows(['row-1'], [])
    renderDecks(mixOf({ b: deckOf(undefined) }), {
      rows: { takes: () => true, a: vi.fn(), b: vi.fn() },
    })
    const veil = deck('b').getByTestId('mix-deck-veil')
    expect(veil).toHaveAttribute('data-over', 'false')
    fireEvent.dragOver(screen.getByTestId('mix-deck-b'), { dataTransfer: { types: ['Files'] } })
    expect(veil).toHaveAttribute('data-over', 'true')
    clearDraggedRows()
  })

  // The playhead stays away from an empty deck while a track is dragged over it too: the drop
  // wash covers the deck, and a line through it points at nothing.
  it('draws no playhead on an empty deck while a track is dragged over it', () => {
    setDraggedRows(['row-1'], [])
    renderDecks(mixOf({ b: deckOf(undefined) }), {
      rows: { takes: () => true, a: vi.fn(), b: vi.fn() },
    })
    const over = screen.getByTestId('mix-deck-b')
    fireEvent.dragEnter(over, { dataTransfer: { types: ['Files'] } })
    fireEvent.dragOver(over, { dataTransfer: { types: ['Files'] } })
    expect(over).toHaveAttribute('data-drop-target', 'true')
    expect(deck('b').getByTestId('mix-deck-veil')).toHaveAttribute('data-over', 'true')
    expect(
      within(deck('b').getByTestId('mix-deck-lane-b')).queryByTestId('mix-deck-now'),
    ).toBeNull()
    clearDraggedRows()
  })

  // A playhead over an empty deck points at nothing and was split around the drop hint: it
  // appears once the deck has a track, and the wave keeps its size either way.
  it("draws the playhead on a deck's own wave only once the deck has a track", () => {
    renderDecks(mixOf({ b: deckOf(undefined) }))
    const lanes = (letter: 'a' | 'b') => within(deck(letter).getByTestId(`mix-deck-lane-${letter}`))
    expect(lanes('a').getByTestId('mix-deck-now')).toBeInTheDocument()
    expect(lanes('b').queryByTestId('mix-deck-now')).toBeNull()
    expect(lanes('b').getByTestId('mix-deck-empty')).toBeInTheDocument()
  })

  // The deck's own wave is read against the playhead in its middle, as the waves on top are.
  it("marks now in the middle of each deck's own wave", () => {
    renderDecks(mixOf())
    for (const letter of ['a', 'b'] as const)
      expect(
        within(deck(letter).getByTestId(`mix-deck-lane-${letter}`)).getByTestId('mix-deck-now'),
      ).toBeInTheDocument()
  })

  // Loading or emptying a deck must not move its head: the time keeps its room even with
  // nothing to show, and the title box, with its pencil, keeps the same box, so nothing in the
  // head moves. jsdom lays nothing out, so the boxes' own styles are what must not change.
  it('keeps every box of the head the same whether the deck is loaded or empty', () => {
    const mix = mixOf()
    const { rerender } = renderDecks(mix)
    const styles = () =>
      (['a', 'b'] as const).flatMap((letter) =>
        [`mix-title-${letter}`, `mix-head-time-${letter}`].map((id) =>
          deck(letter).getByTestId(id).getAttribute('style'),
        ),
      )
    const loaded = styles()
    rerender({ ...mix, a: deckOf(undefined), b: deckOf(undefined) })
    expect(styles()).toEqual(loaded)
    expect(deck('a').getByTestId('mix-head-time-a')).toHaveStyle({ minWidth: '8.25ch' })
  })

  // Under an hour the clock reads m:ss.t; the duration under it already reads h:mm:ss, and two
  // formats for the same time in one block made 132:59.9 sit over 2:13:00.
  it('writes the remaining time of a set with hours, like the duration under it', () => {
    renderDecks(mixOf({ a: { ...deckOf(SEED), durationMs: 7_980_000 } }))
    expect(deck('a').getByTestId('mix-remaining')).toHaveTextContent('−2:13:00.0')
    expect(deck('a').getByTestId('mix-duration')).toHaveTextContent('2:13:00')
  })

  // The cue row is one line of eight equal cells, A to H, read like text on both decks.
  it('lays the eight hot cues out A to H in one row on both decks', () => {
    renderDecks(mixOf())
    for (const letter of ['a', 'b'] as const) {
      const row = deck(letter).getByTestId(`mix-cues-${letter}`)
      expect([...row.children].map((cell) => cell.getAttribute('data-testid'))).toEqual(
        ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map((pad) => `mix-pad-${pad}`),
      )
    }
  })
})

describe('the decks in a short window', () => {
  const windowHeight = (height: number) => {
    window.innerHeight = height
    window.matchMedia = vi.fn((query: string) => ({
      matches: height <= Number(/^\(max-height: (\d+)px\)$/.exec(query)?.[1] ?? -1),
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

  // The list below the decks needs at least 5 rows: the lanes give height back, never a
  // control, and each deck keeps its tempo column and its transport.
  it('compacts the decks in a short window and keeps every control', () => {
    windowHeight(850)
    renderDecks(mixOf())
    expect(screen.getByTestId('mix-decks')).toHaveAttribute('data-compact', 'true')
    expect(screen.getByTestId('mix-lanes')).toHaveStyle({ gridTemplateRows: '64px 64px' })
    for (const letter of ['a', 'b'] as const) {
      const column = within(deck(letter).getByTestId(`mix-tempo-column-${letter}`))
      for (const id of [
        'mix-sync',
        'mix-master',
        'mix-pitch-menu',
        'mix-tempo',
        'mix-nudge-back',
        'mix-key-lock',
      ])
        expect(column.getByTestId(id)).toBeInTheDocument()
      expect(openRange(letter).getByTestId('mix-range')).toBeInTheDocument()
      const transport = within(deck(letter).getByTestId(`mix-transport-${letter}`))
      for (const id of ['mix-loop', 'mix-call-prev', 'mix-jump-size'])
        expect(transport.getByTestId(id)).toBeInTheDocument()
    }
  })

  // Under 980 px, under 800 and under 680, the deck gives height back to the list from its own
  // wave and its faders, never a control, so five rows of the list stay in view (six at 620); the
  // mixer's knobs shrink to 22 px so its channel fader and meter keep their length.
  it('lowers each deck by its own wave in a short window', () => {
    for (const [height, deckHeight] of [
      [850, '276px'],
      [720, '248px'],
      [620, '216px'],
    ] as const) {
      windowHeight(height)
      renderDecks(mixOf())
      for (const letter of ['a', 'b'] as const)
        expect(deck(letter).getByTestId(`mix-stack-${letter}`)).toHaveStyle({
          height: deckHeight,
        })
      expect(
        within(screen.getByTestId('mix-mixer')).getByTestId('mix-knob-a-hi').querySelector('svg'),
      ).toHaveAttribute('width', '22')
      cleanup()
    }
  })

  // A 1440 × 900 laptop holds full decks or five rows of the list under them, not both:
  // measured in the app, the full decks left room for two rows.
  it('compacts the decks on a 900 px tall window', () => {
    windowHeight(900)
    renderDecks(mixOf())
    expect(screen.getByTestId('mix-decks')).toHaveAttribute('data-compact', 'true')
  })

  // Under 800 px even the compact decks left the list four rows or none: the big lanes go and
  // the bar's beat meter, drops and quantize move between the decks' heads, so five rows fit.
  it('hides the big lanes on a short window so the list keeps its rows', () => {
    windowHeight(620)
    renderDecks(mixOf())
    expect(screen.queryByTestId('mix-lanes')).toBeNull()
    for (const letter of ['a', 'b'] as const) {
      expect(deck(letter).getByTestId('cue-wave')).toBeInTheDocument()
    }
    const bar = within(screen.getByTestId('mix-bar'))
    expect(bar.getByTestId('mix-beat-a')).toBeInTheDocument()
    expect(bar.getByTestId('mix-drops')).toBeInTheDocument()
    expect(bar.getByTestId('mix-quantize')).toBeInTheDocument()
  })

  // The middle's first row is the pair as an icon, the beat meter, Quantize and the drops'
  // aligner as an icon, in that order, at any height.
  it('keeps the pair, the beat meter, Quantize and the aligner in one row when short', () => {
    windowHeight(620)
    renderDecks(mixOf())
    const row = within(screen.getByTestId('mix-bar')).getByTestId('mix-bar-row')
    expect(row.firstElementChild).toBe(within(row).getByTestId('mix-save-pair'))
    expect(row.children[1]).toContainElement(within(row).getByTestId('mix-beat-a'))
    expect(row.children[2]).toBe(within(row).getByTestId('mix-quantize'))
    expect(row.lastElementChild).toBe(within(row).getByTestId('mix-drops'))
  })

  // Growing the window back must not leave the decks squeezed for no reason.
  it('returns to full decks when the window grows', () => {
    windowHeight(700)
    renderDecks(mixOf())
    resizeTo(1000)
    expect(screen.getByTestId('mix-decks')).not.toHaveAttribute('data-compact')
    expect(screen.getByTestId('mix-lanes')).toHaveStyle({ gridTemplateRows: '88px 88px' })
  })

  // The DJ who hides the stacked waves gets their 176 px back for the list, on a tall window
  // too; each deck keeps its own big wave, so no wave is lost.
  it('hides the stacked lanes when the setting is off, and keeps each deck wave', () => {
    renderDecks(mixOf(), { stacked: false })
    expect(screen.queryByTestId('mix-lanes')).toBeNull()
    for (const letter of ['a', 'b'] as const) {
      expect(deck(letter).getByTestId('cue-wave')).toBeInTheDocument()
    }
  })

  it('draws the stacked lanes when the setting is missing', () => {
    renderDecks(mixOf())
    expect(screen.getByTestId('mix-lanes')).toBeInTheDocument()
  })

  it('reserves the same room as the real decks when the lanes are hidden by the setting', () => {
    renderDecks(mixOf(), { stacked: false })
    const real = screen.getByTestId('mix-deck-row').style.gridTemplateRows
    cleanup()
    render(<PlayerDecksPlaceholder stacked={false} />)
    expect(screen.queryByTestId('player-decks-placeholder-lanes')).toBeNull()
    expect(screen.getByTestId('player-decks-placeholder-deck').style.gridTemplateRows).toBe(real)
  })

  it('still draws the placeholder lanes while the setting is missing', () => {
    render(<PlayerDecksPlaceholder />)
    expect(screen.getByTestId('player-decks-placeholder-lanes')).toBeInTheDocument()
  })

  // Hiding the lanes is a choice made on the decks themselves, where the DJ sees the lanes.
  it('toggles the stacked waves from a right click on the decks', () => {
    const onToggleStacked = vi.fn()
    renderDecks(mixOf(), { stacked: true, onToggleStacked })
    fireEvent.contextMenu(screen.getByTestId('mix-bar'))
    const item = screen.getByTestId('view-menu-stacked-waves')
    expect(item).toHaveAttribute('aria-checked', 'true')
    expect(item).toHaveTextContent('Stacked waves')
    fireEvent.click(item)
    expect(onToggleStacked).toHaveBeenCalledTimes(1)
  })

  // The menu only opens from a right click, and a ring drawn on the control the DJ was on
  // reads as a stray selection after a mouse gesture.
  it('returns the focus without a ring when the stacked waves menu closes', () => {
    renderDecks(mixOf(), { stacked: true, onToggleStacked: vi.fn() })
    const bar = screen.getByTestId('mix-bar')
    const opener = within(bar).getAllByRole('button')[0]
    opener.focus()
    fireEvent.contextMenu(bar)
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    fireEvent.keyDown(screen.getByTestId('view-menu'), { key: 'Escape' })
    const back = focus.mock.contexts.indexOf(opener)
    expect(focus.mock.calls[back]).toEqual([{ focusVisible: false }])
    focus.mockRestore()
  })

  it('leaves the right click to what already uses it inside the decks', () => {
    renderDecks(mixOf(), { stacked: true, onToggleStacked: vi.fn() })
    const wave = deck('a').getByTestId('cue-wave')
    fireEvent.contextMenu(wave)
    expect(screen.queryByTestId('view-menu-stacked-waves')).toBeNull()
  })

  it('keeps the checkbox active on a short window, where the lanes stay hidden', () => {
    windowHeight(620)
    const onToggleStacked = vi.fn()
    renderDecks(mixOf(), { stacked: true, onToggleStacked })
    expect(screen.queryByTestId('mix-lanes')).toBeNull()
    fireEvent.contextMenu(screen.getByTestId('mix-bar'))
    const item = screen.getByTestId('view-menu-stacked-waves')
    expect(item).not.toHaveAttribute('aria-disabled')
    fireEvent.click(item)
    expect(onToggleStacked).toHaveBeenCalledTimes(1)
  })

  // The first time the player opens, the decks' chunk can still be on its way. What stands in
  // for them takes their room to the pixel at every window size (the frame, the lanes' and the
  // deck row's classes come from constants both import, so what can differ is the sizes in style), or the tree and the list
  // below jump down when the decks land, whether they land with tracks on them or empty.
  it('reserves the decks’ exact room while their chunk loads', () => {
    for (const [height, mix] of [1000, 900, 720, 620].flatMap((h) => [
      [h, mixOf()] as const,
      [h, mixOf({ a: deckOf(undefined), b: deckOf(undefined) })] as const,
    ])) {
      windowHeight(height)
      renderDecks(mix)
      expect(screen.queryAllByTestId('mix-duration')).toHaveLength(mix.a.track ? 2 : 0)
      const decks = screen.getByTestId('player-decks')
      const real = {
        lanes: screen.queryByTestId('mix-lanes') !== null,
        rows: screen.queryByTestId('mix-lanes')?.style.gridTemplateRows ?? null,
        deckRows: screen.getByTestId('mix-deck-row').style.gridTemplateRows,
        rowGap: screen.getByTestId('mix-deck-row').style.rowGap,
        deck: screen.getByTestId('mix-stack-a').style.height,
      }
      expect(decks).toBeInTheDocument()
      cleanup()
      render(<PlayerDecksPlaceholder />)
      expect(
        within(screen.getByTestId('player-decks')).getByTestId('player-decks-placeholder'),
      ).toHaveAttribute('aria-hidden', 'true')
      const lanes = screen.queryByTestId('player-decks-placeholder-lanes')
      expect(lanes !== null).toBe(real.lanes)
      expect(lanes?.style.gridTemplateRows ?? null).toBe(real.rows)
      const placeholder = screen.getByTestId('player-decks-placeholder-deck')
      expect(placeholder.style.gridTemplateRows).toBe(real.deckRows)
      expect(placeholder.style.rowGap).toBe(real.rowGap)
      expect(Number.parseFloat(real.deckRows)).toBe(Number.parseFloat(real.deck))
      expect(screen.queryByTestId('player-decks-placeholder-fader')).toBeNull()
      cleanup()
    }
  })
})

describe('the decks in the player', () => {
  function renderPlayer(mix: MixDecks): void {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MixDecksView mix={mix} compact={false} />
      </QueryClientProvider>,
    )
  }

  // A pair is kept in one library, so A and B from two programs cannot be saved as one; the
  // button stays where it is, dimmed, and says why instead of vanishing.
  it('keeps the pair button off when A and B come from different programs', () => {
    const onSave = vi.fn()
    const mix = mixOf()
    mix.b = { ...mix.b, track: { ...ALIKE[0], program: 'traktor' } }
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MixDecksView mix={mix} compact={false} onSave={onSave} />
      </QueryClientProvider>,
    )
    const save = screen.getByTestId('mix-save-pair')
    expect(save).toHaveAttribute('aria-disabled', 'true')
    expect(save).toHaveAccessibleName(i18n.t('editor.matchingMixSave'))
    expect(save).toHaveAccessibleDescription(i18n.t('player.otherPrograms'))
    // The DJ who hovers the dimmed button reads why it is off. jsdom ignores CSS, so the
    // pointer reaching it in the app is measured there, not here.
    expect(hoverTooltip(save)).toBe(i18n.t('player.otherPrograms'))
    fireEvent.click(save)
    expect(onSave).not.toHaveBeenCalled()
  })

  // A pair is A and B: with A empty the button looked ready and then saved nothing. It stays
  // where it is, dimmed, saying what is missing.
  it('keeps the pair button off while A is empty', () => {
    const onSave = vi.fn()
    const mix = mixOf()
    mix.a = { ...mix.a, track: null }
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MixDecksView mix={mix} compact={false} onSave={onSave} />
      </QueryClientProvider>,
    )
    const save = screen.getByTestId('mix-save-pair')
    expect(save).toHaveAttribute('aria-disabled', 'true')
    expect(save).toHaveAccessibleDescription(i18n.t('player.needsA'))
    expect(hoverTooltip(save)).toBe(i18n.t('player.needsA'))
    fireEvent.click(save)
    expect(onSave).not.toHaveBeenCalled()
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
    expect(mix.tryMix).not.toHaveBeenCalled()
  })
})

// Vicent mixes with rekordbox's Performance keys: in the player the same keys work each deck,
// each one doing exactly what its button does, so a key never plays what a click would not.
describe("the decks under rekordbox's keys", () => {
  function renderWithKeys(mix: MixDecks): void {
    function Keys(): null {
      useKeyboardShortcuts({
        isMac: true,
        overlayOpen: false,
        paletteOpen: false,
        bindings: resolveBindings(),
        getCommands: () => [],
        onTogglePalette: () => {},
        onEscape: () => {},
        onStepTrack: () => {},
        player: true,
      })
      return null
    }
    renderDecks(mix)
    render(<Keys />)
  }
  const press = (key: string) => fireEvent.keyDown(document.body, { key })

  it('Z and N play and pause each deck; A and H cue; Q and Y sync', () => {
    const mix = mixOf()
    renderWithKeys(mix)
    press('z')
    expect(mix.a.toggle).toHaveBeenCalledOnce()
    expect(mix.b.toggle).not.toHaveBeenCalled()
    press('n')
    expect(mix.b.toggle).toHaveBeenCalledOnce()
    press('a')
    expect(mix.a.cue).toHaveBeenCalledOnce()
    press('h')
    expect(mix.b.cue).toHaveBeenCalledOnce()
    // A is the master, whose SYNC button does nothing; B's turns its sync off.
    press('q')
    expect(mix.a.setSync).not.toHaveBeenCalled()
    press('y')
    expect(mix.b.setSync).toHaveBeenCalledWith(false)
  })

  // CUE is held on a CDJ, so its key keeps the deck previewing until it is let go.
  it('lets go of CUE when its key comes up, and only then', () => {
    const mix = mixOf()
    renderWithKeys(mix)
    press('a')
    expect(mix.a.cue).toHaveBeenCalledOnce()
    expect(mix.a.cueRelease).not.toHaveBeenCalled()
    fireEvent.keyUp(document.body, { key: 'a' })
    expect(mix.a.cueRelease).toHaveBeenCalledOnce()
    fireEvent.keyUp(document.body, { key: 'a' })
    expect(mix.a.cueRelease).toHaveBeenCalledOnce()
  })

  // An empty deck's PLAY and CUE are off, so their keys are too.
  it('does nothing on an empty deck', () => {
    const mix = mixOf({ b: deckOf(undefined) })
    renderWithKeys(mix)
    press('n')
    press('h')
    expect(mix.b.toggle).not.toHaveBeenCalled()
    expect(mix.b.cue).not.toHaveBeenCalled()
  })

  // The pads' keys are off with the pads while a deck decodes.
  it('jumps to no hot cue by key while the deck decodes', () => {
    const mix = mixOf()
    mix.a = { ...mix.a, ready: false }
    renderWithKeys(mix)
    press('1')
    expect(mix.a.jumpHot).not.toHaveBeenCalled()
  })

  // A held key repeats: Z toggling play many times a second, or a pad stuttering, is not what
  // a CDJ does with a held button. Each deck key, and Space for both, acts once per press.
  it('holding a deck key acts once', () => {
    const mix = mixOf()
    renderWithKeys(mix)
    for (const repeat of [false, true, true]) {
      fireEvent.keyDown(document.body, { key: 'z', repeat })
      fireEvent.keyDown(document.body, { key: '1', repeat })
      fireEvent.keyDown(document.body, { key: ' ', code: 'Space', repeat })
    }
    expect(mix.a.toggle).toHaveBeenCalledOnce()
    expect(mix.a.jumpHot).toHaveBeenCalledOnce()
    expect(mix.a.play).toHaveBeenCalledOnce()
  })

  // A pad with no hot cue is off, so its key jumps nowhere.
  it('1-4 and 6-9 fire the pads of A and B', () => {
    const mix = mixOf()
    renderWithKeys(mix)
    for (const key of ['1', '2', '3', '4']) press(key)
    expect(vi.mocked(mix.a.jumpHot).mock.calls).toEqual([[0]])
    for (const key of ['6', '7', '8', '9']) press(key)
    expect(vi.mocked(mix.b.jumpHot).mock.calls).toEqual([[1]])
  })
})

describe('the headphones on the mixer', () => {
  // With no headphones output chosen the mixer is the one it has always been: nothing to
  // pre-listen with means nothing to press.
  it('adds nothing without a headphones output', () => {
    renderDecks(mixOf())
    expect(screen.queryByTestId('mix-phones')).toBeNull()
    expect(screen.queryByTestId('mix-phones-cue-a')).toBeNull()
    expect(screen.queryByTestId('mix-phones-cue-b')).toBeNull()
    expect(screen.getByTestId('mix-mixer-rule')).toBeInTheDocument()
    expect(screen.getByTestId('mix-deck-row').style.gridTemplateColumns).toBe('')
  })

  // CUE sends its deck to the headphones only; the button shows whether it does, so the DJ
  // knows at a glance what is in their ears.
  it("turns each deck's CUE on and off and shows it lit", () => {
    const mix = mixOf({ headphones: true })
    const { rerender } = renderDecks(mix)
    const cueA = screen.getByTestId('mix-phones-cue-a')
    expect(cueA).toHaveAttribute('aria-pressed', 'false')
    expect(within(screen.getByTestId('mix-channel-knobs-a')).getByTestId('mix-phones-cue-a')).toBe(
      cueA,
    )
    fireEvent.click(cueA)
    expect(mix.a.setCueOn).toHaveBeenCalledWith(true)
    expect(mix.b.setCueOn).not.toHaveBeenCalled()
    rerender({ ...mix, a: { ...mix.a, cueOn: true } })
    expect(screen.getByTestId('mix-phones-cue-a')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByTestId('mix-phones-cue-a'))
    expect(mix.a.setCueOn).toHaveBeenLastCalledWith(false)
    fireEvent.click(screen.getByTestId('mix-phones-cue-b'))
    expect(mix.b.setCueOn).toHaveBeenCalledWith(true)
    // Its name starts with the CUE it shows, so a voice command for what the DJ sees finds it;
    // the longer words are the tooltip.
    expect(screen.getByTestId('mix-phones-cue-b')).toHaveAccessibleName(
      i18n.t('editor.matchingMixOnDeck', { control: 'CUE', letter: 'B' }),
    )
    expect(hoverTooltip(screen.getByTestId('mix-phones-cue-a'))).toBe(
      i18n.t('editor.matchingMixPhonesCue', { letter: 'A' }),
    )
  })

  // LEVEL sets how loud the headphones are and MIX how much of the room they hear beside the
  // cued decks, so each knob drives its own.
  it('drives the headphones level and mix from their knobs', () => {
    const mix = mixOf({ headphones: true })
    renderDecks(mix)
    const phones = within(screen.getByTestId('mix-phones'))
    const level = phones.getByTestId('mix-phones-level')
    const blend = phones.getByTestId('mix-phones-mix')
    expect(level).toHaveAccessibleName(i18n.t('editor.matchingMixOnPhones', { control: 'Level' }))
    expect(blend).toHaveAccessibleName(i18n.t('editor.matchingMixOnPhones', { control: 'Mix' }))
    expect(level).toHaveAccessibleName(/^Level\b/)
    expect(blend).toHaveAccessibleName(/^Mix\b/)
    fireEvent.keyDown(level, { key: 'ArrowUp' })
    expect(vi.mocked(mix.setPhonesLevel).mock.lastCall?.[0]).toBeCloseTo(0.8, 6)
    fireEvent.keyDown(blend, { key: 'ArrowDown' })
    expect(vi.mocked(mix.setCueMix).mock.lastCall?.[0]).toBeCloseTo(0.45, 6)
    expect(screen.getByTestId('mix-phones').querySelector('svg.lucide-headphones')).toHaveAttribute(
      'aria-hidden',
      'true',
    )
  })

  // The headphones take a column between the channels, with a rule on each side, and the
  // mixer gets wider for it: the decks give way, never a fader or a meter.
  it('puts the headphones between the channels and widens the mixer for them', () => {
    renderDecks(mixOf({ headphones: true }))
    const mixer = screen.getByTestId('mix-mixer')
    const phones = within(mixer).getByTestId('mix-phones')
    expect(within(mixer).queryByTestId('mix-mixer-rule')).toBeNull()
    expect(
      phones.compareDocumentPosition(screen.getByTestId('mix-channel-level-a')) &
        Node.DOCUMENT_POSITION_PRECEDING,
    ).toBeTruthy()
    expect(
      phones.compareDocumentPosition(screen.getByTestId('mix-channel-level-b')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    // The 220 px mixer, the column, and 10 px more on each channel for a CUE wider than its
    // knobs: the column's width and the mixer's cannot drift apart.
    expect(phones).toHaveStyle({ width: `${PHONES_PX}px` })
    expect(screen.getByTestId('mix-deck-row').style.gridTemplateColumns).toBe(
      `minmax(0,1fr) ${220 + PHONES_PX + 20}px minmax(0,1fr)`,
    )
  })

  // The column shows from the first frame on any saved choice, so the mixer never changes width:
  // when the cue has nowhere to play, its controls say so by dimming, keeping size and place.
  it('dims the CUE buttons and the headphones knobs when the headphones have no output', () => {
    renderDecks(mixOf({ headphones: true, cueLive: false }))
    for (const id of ['a', 'b']) {
      const cue = screen.getByTestId(`mix-phones-cue-${id}`)
      expect(cue).toHaveAttribute('aria-disabled', 'true')
      expect(hoverTooltip(cue)).toBe(i18n.t('editor.matchingMixPhonesOff'))
    }
    expect(screen.getByTestId('mix-phones')).toHaveAttribute('aria-disabled', 'true')
  })

  it('takes no input on the CUE buttons or the headphones knobs while the cue has no output', () => {
    const mix = mixOf({ headphones: true, cueLive: false })
    renderDecks(mix)
    fireEvent.click(screen.getByTestId('mix-phones-cue-a'))
    for (const id of ['mix-phones-level', 'mix-phones-mix']) {
      const knob = screen.getByTestId(id)
      expect(knob).toHaveAttribute('aria-disabled', 'true')
      fireEvent.keyDown(knob, { key: 'ArrowUp' })
      fireEvent.doubleClick(knob)
      fireEvent(knob, new MouseEvent('pointerdown', { bubbles: true, clientY: 200, button: 0 }))
      fireEvent(knob, new MouseEvent('pointermove', { bubbles: true, clientY: 100, button: 0 }))
    }
    expect(mix.a.setCueOn).not.toHaveBeenCalled()
    expect(mix.setPhonesLevel).not.toHaveBeenCalled()
    expect(mix.setCueMix).not.toHaveBeenCalled()
  })

  it('leaves the CUE buttons and the headphones knobs as they are when the cue is live', () => {
    renderDecks(mixOf({ headphones: true, cueLive: true }))
    expect(screen.getByTestId('mix-phones-cue-a')).not.toHaveAttribute('aria-disabled')
    expect(hoverTooltip(screen.getByTestId('mix-phones-cue-a'))).toBe(
      i18n.t('editor.matchingMixPhonesCue', { letter: 'A' }),
    )
    expect(screen.getByTestId('mix-phones')).not.toHaveAttribute('aria-disabled')
  })

  // MIX's two ends are drawn, not written: words under it read as part of its name. A dim
  // headphones icon by its CUE end and a speaker by its MASTER end, on the knob's own row; its
  // name and readout say the rest.
  it('marks the ends of MIX with a headphones and a speaker icon', () => {
    renderDecks(mixOf({ headphones: true }))
    const phones = screen.getByTestId('mix-phones')
    expect(phones).not.toHaveTextContent(/cue|master/i)
    const row = screen.getByTestId('mix-phones-mix-row')
    const [cueEnd, knob, masterEnd] = [...row.children]
    expect(knob).toBe(screen.getByTestId('mix-phones-mix'))
    expect(cueEnd).toHaveClass('lucide-headphones')
    expect(masterEnd).toHaveClass('lucide-speaker')
    for (const end of [cueEnd, masterEnd]) {
      expect(end).toHaveAttribute('aria-hidden', 'true')
      expect(end).toHaveAttribute('width', '12')
    }
    expect(phones.firstElementChild).toHaveClass('lucide-headphones')
    expect(PHONES_PX).toBeLessThan(88)
  })

  // Spanish says «plato» all over the mixer; a «deck» here alone would read as another thing.
  it('says plato in Spanish, as the rest of the mixer does', () => {
    expect(es.editor.matchingMixPhonesCue).toBe('Preescuchar el plato {{letter}}')
  })
})

describe('the headphones in the shortest window', () => {
  afterEach(() => {
    // @ts-expect-error jsdom has no matchMedia of its own
    delete window.matchMedia
  })
  const windowHeight = (height: number) => {
    window.matchMedia = vi.fn((query: string) => ({
      matches: height <= Number(/^\(max-height: (\d+)px\)$/.exec(query)?.[1] ?? -1),
    })) as unknown as typeof window.matchMedia
  }

  // At 620 px the knob column has 155 px: four 22 px knobs and a 22 px CUE overflow it and
  // TRIM's name touches HI. The knobs and CUE give the room, never the fader or the meter.
  it('fits the knobs and CUE in the column at 620 px', () => {
    windowHeight(620)
    renderDecks(mixOf({ headphones: true }))
    expect(screen.getByTestId('mix-phones-cue-a')).toHaveStyle({ height: '18px' })
    expect(screen.getByTestId('mix-knob-a-hi').querySelector('svg')).toHaveAttribute('width', '19')
  })

  it('keeps the knobs as they were without headphones', () => {
    windowHeight(620)
    renderDecks(mixOf())
    expect(screen.getByTestId('mix-knob-a-hi').querySelector('svg')).toHaveAttribute('width', '22')
  })

  it('keeps CUE at its full height in a taller window', () => {
    windowHeight(900)
    renderDecks(mixOf({ headphones: true }))
    expect(screen.getByTestId('mix-phones-cue-a')).toHaveStyle({ height: '22px' })
    expect(screen.getByTestId('mix-knob-a-hi').querySelector('svg')).toHaveAttribute('width', '22')
  })
})
