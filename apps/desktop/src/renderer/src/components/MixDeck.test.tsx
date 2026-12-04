// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CollectionTrack } from '../../../shared/types'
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
}
const ALIKE: CollectionTrack[] = [
  { contentId: '10', path: '/m/a.wav', title: 'Kisses Of Fire', artist: 'La Luna', bpm: 140 },
  { contentId: '11', path: '/m/b.wav', title: 'Que Rico', artist: 'Good Fellas', bpm: 137 },
  { contentId: '12', path: '/m/c.wav', title: 'Natjwa', artist: 'D Sigual', bpm: 140 },
]

function deckOf(drops: number[]): MixDeckControls {
  return {
    track: undefined,
    playing: false,
    cues: [],
    grid: [],
    durationMs: 0,
    bpm: undefined,
    drops,
    rate: 1,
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
    a: deckOf([120_000, 240_000]),
    b: deckOf([90_000]),
    playingId: null,
    load: vi.fn(),
    mix: vi.fn(),
    bars: 16,
    setBars: vi.fn(),
    dropIndex: { a: 0, b: 0 },
    stepDrop: vi.fn(),
    quantize: true,
    setQuantize: vi.fn(),
    sync: true,
    setSync: vi.fn(),
    keyLock: true,
    setKeyLock: vi.fn(),
    fade: 0.5,
    setFade: vi.fn(),
    ...over,
  }
}

beforeEach(() => {
  window.api = {
    waveform: vi.fn(async () => ({ peaks: [0.5, 0.8], rms: [], durationSec: 300 })),
    cancelAnalysis: vi.fn(),
  } as unknown as typeof window.api
})

afterEach(() => {
  cleanup()
  clearMaximizedSection()
})

function renderSection(mix: MixDecks, onMix = vi.fn(), onAdd = vi.fn()) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MatchingSection
        partners={[]}
        open
        program="rekordbox"
        selfIds={['1']}
        collection={[SEED, ...ALIKE]}
        similar={ALIKE}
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
    </QueryClientProvider>,
  )
  return { onMix, onAdd }
}

const maximize = () =>
  act(() => {
    fireEvent.click(document.querySelector('[data-maximize-for="matching"]') as HTMLElement)
  })

describe('the mix full screen', () => {
  // The mix needs room for two waves side by side in time; the section opens full screen
  // the way the cue editor does.
  it('opens from the section header with both tracks around their drops', () => {
    renderSection(mixOf())
    expect(screen.queryByTestId('mix-deck')).toBeNull()
    maximize()
    const deck = screen.getByTestId('mix-deck')
    expect(deck).toHaveTextContent('Here We Go')
    expect(deck).toHaveTextContent('Kisses Of Fire')
    expect(screen.getByTestId('mix-wave-a')).toBeInTheDocument()
    expect(screen.getByTestId('mix-wave-b')).toBeInTheDocument()
  })

  it('shows the track last tried as the one to mix with', () => {
    const { onMix } = renderSection(mixOf())
    fireEvent.click(screen.getAllByTestId('matching-mix')[1])
    expect(onMix).toHaveBeenCalledWith(ALIKE[1])
    maximize()
    expect(screen.getByTestId('mix-deck')).toHaveTextContent('Que Rico')
    expect(screen.getByTestId('mix-deck')).toHaveTextContent('137 → 140.0')
  })

  // The DJ cues 32, 16 or 8 bars before the drop, and tries another drop of the same track.
  it('hands the run-up, the drop steps, the fader and key lock to the mix', () => {
    const mix = mixOf()
    renderSection(mix)
    maximize()
    fireEvent.click(screen.getByTestId('mix-run-up-8'))
    expect(mix.setBars).toHaveBeenCalledWith(8)
    expect(screen.getByTestId('mix-run-up-16')).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByTestId('mix-drop-next-A'))
    expect(mix.stepDrop).toHaveBeenCalledWith('a', 1)
    expect(screen.queryByTestId('mix-drop-next-B')).toBeNull()
    fireEvent.change(screen.getByTestId('mix-fader'), { target: { value: '25' } })
    expect(mix.setFade).toHaveBeenCalledWith(0.25)
    fireEvent.click(screen.getByTestId('mix-key-lock'))
    expect(mix.setKeyLock).toHaveBeenCalledWith(false)
  })

  it('plays and pairs the track on the deck', () => {
    const mix = mixOf()
    const { onAdd } = renderSection(mix)
    maximize()
    fireEvent.click(screen.getByTestId('mix-play'))
    expect(mix.mix).toHaveBeenCalledWith(ALIKE[0])
    fireEvent.click(screen.getByTestId('mix-match'))
    expect(onAdd).toHaveBeenCalledWith(ALIKE[0])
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
    expect(screen.getByTestId('mix-key-lock')).toHaveAccessibleName(
      i18n.t('editor.matchingMixKeyLock'),
    )
  })
})
