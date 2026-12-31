// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type React from 'react'
import { createRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TrackMetadata, WaveformResult } from '../../../shared/types'
import i18n from '../i18n'
import { createQueryClient } from '../lib/queryClient'
import { hoverTooltip } from '../test/tooltip'
import type { TrackItem } from '../types'
import { LivePlayer, Player } from './Player'

const wave: WaveformResult = {
  peaks: [0.2, 0.8, 0.5, 1],
  rms: [0.1, 0.4, 0.25, 0.5],
  durationSec: 60,
}

// The embedded waveform reads its envelope through React Query off window.api and
// draws to a canvas — both absent in jsdom, so stub the bridge and the 2D context.
beforeEach(() => {
  ;(window as unknown as { api: unknown }).api = {
    waveform: vi.fn().mockResolvedValue(wave),
    cancelAnalysis: vi.fn().mockResolvedValue(undefined),
  }
  HTMLCanvasElement.prototype.getContext = vi.fn(() => null)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// Every render needs a QueryClient in context for the waveform's useQuery; a fresh
// client per render keeps the cache from leaking between tests. The wrapper option
// (not a wrapping element) is what makes rerender keep the provider in place.
function renderUI(
  ui: React.ReactElement,
  options: { container?: HTMLElement } = {},
): ReturnType<typeof render> {
  const client = createQueryClient()
  return render(ui, {
    ...options,
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
}

function track(
  over: Partial<Omit<TrackItem, 'meta'>> & { meta?: Partial<TrackMetadata> } = {},
): TrackItem {
  return {
    id: 't1',
    inputPath: '/music/t1.wav',
    fileName: 't1.wav',
    listLabel: 't1.wav',
    query: '',
    status: 'idle',
    ...over,
    meta: {
      title: 'Still Cant',
      artist: 'DJ Carlos',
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
      ...over.meta,
    },
  }
}

function props(over = {}) {
  return {
    track: track(),
    paused: false,
    loading: false,
    currentTime: 0,
    duration: 0,
    audioRef: createRef<HTMLAudioElement>(),
    continuous: false,
    showWaveform: true,
    volume: 1,
    onToggle: vi.fn(),
    onScrub: vi.fn(),
    onSetVolume: vi.fn(),
    onToggleContinuous: vi.fn(),
    onToggleWaveform: vi.fn(),
    onReveal: vi.fn(),
    onClose: vi.fn(),
    ...over,
  }
}

function stubPointer(held: boolean): void {
  ;(window as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent = window.MouseEvent
  HTMLElement.prototype.setPointerCapture = vi.fn()
  HTMLElement.prototype.hasPointerCapture = vi.fn().mockReturnValue(held)
}

describe('Player', () => {
  it('shows what is playing', () => {
    renderUI(<Player {...props()} />)
    expect(screen.getByTestId('player-title')).toHaveTextContent('Still Cant')
    expect(screen.getByText('DJ Carlos')).toBeInTheDocument()
  })

  // The title is right above: under it, where the artist was, that it cannot be opened, and the
  // whole of it in the tooltip. The clock of a track that never opened counts nothing, and beside it
  // the words were cut before they said what was wrong.
  it('says in the place of the artist that the track cannot be opened', () => {
    renderUI(<Player {...props({ unplayable: 'unopened' })} />)
    const identity = within(screen.getByTestId('player-identity'))
    const said = identity.getByTestId('player-unplayable')
    expect(said).toHaveTextContent(i18n.t('player.cannotOpenShort'))
    expect(hoverTooltip(said)).toBe(
      `${i18n.t('player.cannotOpen', { title: 'Still Cant' })}. ${i18n.t('player.cannotOpenFile')}`,
    )
    expect(identity.queryByText('DJ Carlos')).toBeNull()
    expect(identity.queryByTestId('player-time')).toBeNull()
  })

  // It opened and sounded, so «can't be opened» was false, and the clock is how the DJ knows where the
  // damage is and lands past it.
  it('says a track that was sounding cut out, and keeps its clock', () => {
    renderUI(<Player {...props({ unplayable: 'cutOut' })} />)
    const identity = within(screen.getByTestId('player-identity'))
    const said = identity.getByTestId('player-unplayable')
    expect(said).toHaveTextContent(i18n.t('player.cutOutShort'))
    expect(hoverTooltip(said)).toBe(
      `${i18n.t('player.cutOut', { title: 'Still Cant' })}. ${i18n.t('player.cutOutFile')}`,
    )
    expect(identity.getByTestId('player-time')).toBeInTheDocument()
  })

  it('falls back to the file name when there is no title', () => {
    renderUI(<Player {...props({ track: track({ meta: { title: '' } }) })} />)
    expect(screen.getByTestId('player-title')).toHaveTextContent('t1.wav')
  })

  // The player shows the track being played — the file's own art — so dropping a new
  // cover into the editor form never repaints the player. It reads embeddedCover (frozen
  // at import), not the live/edited coverUrl the form writes.
  it('shows the embedded cover, not the edited one from the form', () => {
    renderUI(
      <Player
        {...props({
          track: track({ embeddedCover: 'file:///original.jpg', coverUrl: 'blob:edited' }),
        })}
      />,
    )
    expect(screen.getByTestId('player-cover')).toHaveAttribute('src', 'file:///original.jpg')
  })

  // A file with no embedded art shows a plain brand-color label on the vinyl, not an
  // empty black square that reads as a broken image.
  it('shows a plain label placeholder when the track has no embedded cover', () => {
    renderUI(<Player {...props({ track: track({ embeddedCover: undefined }) })} />)
    expect(screen.queryByTestId('player-cover')).toBeNull()
    expect(screen.getByTestId('player-cover-placeholder')).toBeInTheDocument()
  })

  // The cover is drawn as a vinyl disc that spins while sound is actually coming out.
  // animation-play-state (not conditional animation) is the contract: pausing must freeze
  // the record in place like a real turntable, not snap it back to 0°.
  it('spins the vinyl while playing', () => {
    renderUI(<Player {...props({ paused: false, loading: false })} />)
    expect(screen.getByTestId('player-vinyl')).toHaveStyle({ animationPlayState: 'running' })
  })

  it('freezes the vinyl when paused', () => {
    renderUI(<Player {...props({ paused: true })} />)
    expect(screen.getByTestId('player-vinyl')).toHaveStyle({ animationPlayState: 'paused' })
  })

  // While buffering from a network drive no audio is advancing, so a spinning record
  // would claim playback that isn't happening.
  it('freezes the vinyl while loading', () => {
    renderUI(<Player {...props({ paused: false, loading: true })} />)
    expect(screen.getByTestId('player-vinyl')).toHaveStyle({ animationPlayState: 'paused' })
  })

  // Coverless tracks get the same disc with a plain label, so the player never regresses
  // to the old flat square just because a file has no art.
  it('renders the disc for coverless tracks too', () => {
    renderUI(<Player {...props({ track: track({ embeddedCover: undefined }) })} />)
    expect(screen.getByTestId('player-vinyl')).toBeInTheDocument()
    expect(screen.getByTestId('player-cover-placeholder')).toBeInTheDocument()
  })

  // The slider's fill already shows the level, so a printed percentage beside it said the
  // same thing twice; the exact figure is still spoken, at every level, full volume included.
  it('speaks the volume at full volume without printing it', () => {
    renderUI(<Player {...props({ volume: 1 })} />)
    expect(screen.getByTestId('player-volume-control')).not.toHaveTextContent('100%')
    expect(screen.getByTestId('player-volume-slider')).toHaveAttribute('aria-valuetext', '100%')
  })

  it('speaks the volume once it is turned down without printing it', () => {
    renderUI(<Player {...props({ volume: 0.5 })} />)
    expect(screen.getByTestId('player-volume-control')).not.toHaveTextContent('50%')
    expect(screen.getByTestId('player-volume-slider')).toHaveAttribute('aria-valuetext', '50%')
  })

  it('toggles playback from the transport button', () => {
    const onToggle = vi.fn()
    renderUI(<Player {...props({ onToggle })} />)
    fireEvent.click(screen.getByTestId('player-toggle'))
    expect(onToggle).toHaveBeenCalledOnce()
  })

  it('labels the transport for screen readers by playback state', () => {
    const { rerender } = renderUI(<Player {...props({ paused: false })} />)
    expect(screen.getByTestId('player-toggle')).toHaveAccessibleName('Pause')
    rerender(<Player {...props({ paused: true })} />)
    expect(screen.getByTestId('player-toggle')).toHaveAccessibleName('Play')
  })

  // On a network drive the element can sit for seconds fetching data before any
  // sound comes out; without a spinner the player looks like it ignored the click.
  it('shows a spinner instead of the pause icon while the stream is buffering', () => {
    renderUI(<Player {...props({ paused: false, loading: true })} />)
    expect(screen.getByTestId('player-loading')).toBeInTheDocument()
    expect(screen.getByTestId('player-toggle')).toHaveAttribute('aria-busy', 'true')
  })

  it('keeps the play icon while paused even if data is still loading', () => {
    renderUI(<Player {...props({ paused: true, loading: true })} />)
    expect(screen.queryByTestId('player-loading')).not.toBeInTheDocument()
  })

  it('closes when the close control is clicked', () => {
    const onClose = vi.fn()
    renderUI(<Player {...props({ onClose })} />)
    fireEvent.click(screen.getByTestId('player-close'))
    expect(onClose).toHaveBeenCalledOnce()
  })

  // After scrolling or selecting elsewhere the playing track can be off-screen, so the
  // player's locate control asks App to bring it back into the list.
  it('reveals the playing track when the locate control is clicked', () => {
    const onReveal = vi.fn()
    renderUI(<Player {...props({ onReveal })} />)
    fireEvent.click(screen.getByTestId('player-reveal'))
    expect(onReveal).toHaveBeenCalledOnce()
  })

  it('shows the elapsed and total time so the listener can place the track', () => {
    renderUI(<Player {...props({ currentTime: 65, duration: 754 })} />)
    expect(screen.getByTestId('player-time')).toHaveTextContent('1:05 / 12:34')
  })

  // The scrubber is now a waveform of the track rather than a thin bar, so the
  // listener seeks against the audio they can see instead of a featureless line.
  it('renders the waveform scrubber for the playing track', async () => {
    renderUI(<Player {...props()} />)
    expect(await screen.findByTestId('waveform')).toBeInTheDocument()
  })

  it('toggles continuous playback and reflects its state to screen readers', () => {
    // The icon is the only affordance for the mode, so it must announce whether
    // auto-advance is on (aria-pressed) and report the click to persist the choice.
    const onToggleContinuous = vi.fn()
    const { rerender } = renderUI(<Player {...props({ continuous: false, onToggleContinuous })} />)
    const toggle = screen.getByTestId('player-continuous')
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(toggle)
    expect(onToggleContinuous).toHaveBeenCalledOnce()
    rerender(<Player {...props({ continuous: true, onToggleContinuous })} />)
    expect(screen.getByTestId('player-continuous')).toHaveAttribute('aria-pressed', 'true')
  })

  // The waveform is the player's heaviest work (a full-file decode that reloads per track on
  // a network drive). Hiding it must remove the strip entirely — not just visually — so the
  // <Waveform> never mounts and never kicks off that decode.
  it('omits the waveform entirely when hidden so nothing is computed', () => {
    renderUI(<Player {...props({ showWaveform: false })} />)
    expect(screen.queryByTestId('waveform')).toBeNull()
  })

  // Hiding the waveform must not hide the transport facts: the progress bar stands in for
  // the wave on a slim row, and the clock stays up on the artist line exactly where it sits
  // with the wave on, so the player still tells you where you are.
  it('keeps the volume and time when the waveform is hidden', () => {
    renderUI(
      <Player {...props({ showWaveform: false, volume: 0.5, currentTime: 65, duration: 754 })} />,
    )
    expect(screen.queryByTestId('waveform')).toBeNull()
    expect(screen.getByTestId('player-seek')).toBeInTheDocument()
    expect(screen.getByTestId('player-time')).toHaveTextContent('1:05 / 12:34')
    // Volume is not duplicated on this row: the same speaker sits in the transport above in
    // both layouts, so the whole row width goes to the progress bar.
    expect(screen.getByTestId('player-volume-slider')).toHaveValue('0.5')
  })

  // That row keeps the track scrubbable without the waveform: a click seeks proportionally.
  it('seeks from the compact progress bar when the waveform is hidden', () => {
    stubPointer(true)
    const onScrub = vi.fn()
    renderUI(<Player {...props({ showWaveform: false, duration: 100, onScrub })} />)
    const bar = screen.getByTestId('player-seek')
    bar.getBoundingClientRect = () => ({ left: 0, width: 200 }) as DOMRect
    fireEvent.pointerDown(bar, { clientX: 100, pointerId: 1 })
    expect(onScrub).toHaveBeenCalledWith(50)
  })

  it('follows the pointer while dragging the compact progress bar, clamped to its ends', () => {
    stubPointer(true)
    const onScrub = vi.fn()
    renderUI(<Player {...props({ showWaveform: false, duration: 100, onScrub })} />)
    const bar = screen.getByTestId('player-seek')
    bar.getBoundingClientRect = () => ({ left: 0, width: 200 }) as DOMRect
    fireEvent.pointerDown(bar, { clientX: 100, pointerId: 1 })
    fireEvent.pointerMove(bar, { clientX: 150, pointerId: 1 })
    expect(onScrub).toHaveBeenLastCalledWith(75)
    fireEvent.pointerMove(bar, { clientX: 400, pointerId: 1 })
    expect(onScrub).toHaveBeenLastCalledWith(100)
    fireEvent.pointerMove(bar, { clientX: -50, pointerId: 1 })
    expect(onScrub).toHaveBeenLastCalledWith(0)
  })

  it('ignores the pointer moving over the compact progress bar when it is not held', () => {
    stubPointer(false)
    const onScrub = vi.fn()
    renderUI(<Player {...props({ showWaveform: false, duration: 100, onScrub })} />)
    const bar = screen.getByTestId('player-seek')
    bar.getBoundingClientRect = () => ({ left: 0, width: 200 }) as DOMRect
    fireEvent.pointerMove(bar, { clientX: 150, pointerId: 1 })
    expect(onScrub).not.toHaveBeenCalled()
  })

  // The bar was a <button> reading e.clientX: Enter or Space on it fires a click at
  // clientX 0, so a keyboard user trying to seek threw the track back to 0:00. As a
  // slider it states where the track is and moves by keys, never by a phantom click.
  it('exposes the compact progress bar as a slider that states the position', () => {
    renderUI(<Player {...props({ showWaveform: false, currentTime: 83, duration: 245 })} />)
    const bar = screen.getByRole('slider', { name: 'Seek' })
    expect(bar).toHaveAttribute('data-testid', 'player-seek')
    expect(bar).toHaveAttribute('tabindex', '0')
    expect(bar).toHaveAttribute('aria-valuemin', '0')
    expect(bar).toHaveAttribute('aria-valuemax', '245')
    expect(bar).toHaveAttribute('aria-valuenow', '83')
    expect(bar).toHaveAttribute('aria-valuetext', '1:23 of 4:05')
  })

  // Same 5 s step as the global seek commands, so the arrows mean one thing everywhere,
  // and Shift takes the coarse step the trim and click-repair scrubbers take with it.
  it('steps the position with the arrow keys and jumps with Home and End', () => {
    const onScrub = vi.fn()
    renderUI(
      <Player {...props({ showWaveform: false, currentTime: 83, duration: 245, onScrub })} />,
    )
    const bar = screen.getByTestId('player-seek')
    fireEvent.keyDown(bar, { key: 'ArrowRight' })
    fireEvent.keyDown(bar, { key: 'ArrowLeft' })
    fireEvent.keyDown(bar, { key: 'ArrowRight', shiftKey: true })
    fireEvent.keyDown(bar, { key: 'Home' })
    fireEvent.keyDown(bar, { key: 'End' })
    expect(onScrub.mock.calls.map((c) => c[0])).toEqual([88, 78, 113, 0, 245])
  })

  // The arrows it owns must not also reach the global keymap, or one press would seek
  // twice (or, for Home/End, also jump the track list).
  it('keeps the keys it handles from reaching the global shortcuts', () => {
    renderUI(<Player {...props({ showWaveform: false, currentTime: 83, duration: 245 })} />)
    const bar = screen.getByTestId('player-seek')
    for (const key of ['ArrowLeft', 'ArrowRight', 'Home', 'End']) {
      expect(fireEvent.keyDown(bar, { key })).toBe(false)
    }
  })

  // The height tween between the two layouts is script-driven, so the reduced-motion CSS
  // cannot stop it, and with the transition off no transitionend ever arrives to release
  // the pinned height. Under reduced motion the card swaps layouts in one step and keeps
  // its natural height.
  it('swaps layouts without pinning a tweened height under reduced motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
    }))
    let height = 100
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => {
      height += 50
      return height
    })
    const { rerender } = renderUI(<Player {...props({ showWaveform: true })} />)
    rerender(<Player {...props({ showWaveform: false })} />)
    expect(screen.getByTestId('player-section').style.height).toBe('')
  })

  it('renders the waveform when shown', async () => {
    renderUI(<Player {...props({ showWaveform: true })} />)
    expect(await screen.findByTestId('waveform')).toBeInTheDocument()
  })

  // The on-player toggle is the only affordance for the preference, so it announces whether
  // the wave is shown (aria-pressed) and reports the click so App can persist the choice.
  it('toggles the waveform and reflects its state to screen readers', () => {
    const onToggleWaveform = vi.fn()
    const { rerender } = renderUI(<Player {...props({ showWaveform: true, onToggleWaveform })} />)
    const toggle = screen.getByTestId('player-waveform')
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(toggle)
    expect(onToggleWaveform).toHaveBeenCalledOnce()
    rerender(<Player {...props({ showWaveform: false, onToggleWaveform })} />)
    expect(screen.getByTestId('player-waveform')).toHaveAttribute('aria-pressed', 'false')
  })

  // Volume rides a real slider so it never collides with scrolling the track list:
  // dragging the range reports the new level to set the element volume.
  it('reports a new volume when the slider is dragged', () => {
    const onSetVolume = vi.fn()
    renderUI(<Player {...props({ volume: 1, onSetVolume })} />)
    fireEvent.change(screen.getByTestId('player-volume-slider'), { target: { value: '0.3' } })
    expect(onSetVolume).toHaveBeenCalledWith(0.3)
  })

  // The slider mirrors the live level so the control reflects the current volume.
  it('reflects the current volume on the slider', () => {
    renderUI(<Player {...props({ volume: 0.4 })} />)
    expect(screen.getByTestId('player-volume-slider')).toHaveValue('0.4')
  })

  // The card floats over the foot of the track column, so without this the last tracks of
  // the list would sit under it for good, unreachable by scrolling. It tells its column how
  // much room to keep free below the list, and gives that room back when it goes.
  it('reserves its own height plus its gaps at the foot of the column while open', () => {
    let fire = (): void => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          fire = cb
        }
        observe(): void {
          fire()
        }
        disconnect(): void {}
      },
    )
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(151)
    const column = document.createElement('div')
    document.body.append(column)
    const { unmount } = renderUI(<Player {...props()} />, { container: column })
    expect(column.style.getPropertyValue('--player-space')).toBe('167px')
    unmount()
    expect(column.style.getPropertyValue('--player-space')).toBe('')
    column.remove()
  })

  describe('reserving room while the waveform toggles', () => {
    let fire = (): void => {}
    let natural = 100
    let cardHeight = 151
    let column: HTMLDivElement

    beforeEach(() => {
      natural = 100
      cardHeight = 151
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(cb: () => void) {
            fire = cb
          }
          observe(): void {}
          disconnect(): void {}
        },
      )
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => cardHeight)
      vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => natural)
      column = document.createElement('div')
      document.body.append(column)
    })

    afterEach(() => {
      column.remove()
    })

    function endTransition(node: HTMLElement, propertyName: string): void {
      fireEvent(
        node,
        Object.assign(new Event('transitionend', { bubbles: true }), { propertyName }),
      )
    }

    function writesDuring(action: () => void): string[] {
      const writes: string[] = []
      const original = column.style.setProperty.bind(column.style)
      vi.spyOn(column.style, 'setProperty').mockImplementation((name, value) => {
        if (name === '--player-space') writes.push(String(value))
        original(name, value)
      })
      action()
      return writes
    }

    it('writes the room once, at its final size, while the height tweens', () => {
      const { rerender } = renderUI(<Player {...props({ showWaveform: true })} />, {
        container: column,
      })
      natural = 40
      const writes = writesDuring(() => {
        rerender(<Player {...props({ showWaveform: false })} />)
        for (let i = 0; i < 5; i++) fire()
      })
      expect(writes).toEqual(['107px'])
    })

    it('settles on the measured card height when the tween ends', () => {
      const { rerender } = renderUI(<Player {...props({ showWaveform: true })} />, {
        container: column,
      })
      natural = 40
      rerender(<Player {...props({ showWaveform: false })} />)
      cardHeight = 95
      fire()
      endTransition(screen.getByTestId('player-section'), 'height')
      expect(column.style.getPropertyValue('--player-space')).toBe('111px')
    })

    it('writes the room again when the card resizes after the tween ends', () => {
      const { rerender } = renderUI(<Player {...props({ showWaveform: true })} />, {
        container: column,
      })
      natural = 40
      rerender(<Player {...props({ showWaveform: false })} />)
      endTransition(screen.getByTestId('player-section'), 'height')
      cardHeight = 120
      const writes = writesDuring(() => fire())
      expect(writes).toEqual(['136px'])
    })

    it('releases the height and writes the measured room by timer when no transition ends', () => {
      vi.useFakeTimers()
      try {
        const { rerender } = renderUI(<Player {...props({ showWaveform: true })} />, {
          container: column,
        })
        natural = 40
        rerender(<Player {...props({ showWaveform: false })} />)
        const section = screen.getByTestId('player-section')
        cardHeight = 95
        act(() => {
          vi.advanceTimersByTime(1000)
        })
        expect(section.style.height).toBe('')
        expect(column.style.getPropertyValue('--player-space')).toBe('111px')
        const writes = writesDuring(() => fire())
        expect(writes).toEqual(['111px'])
      } finally {
        vi.useRealTimers()
      }
    })

    it('keeps tweening when a child element or another property finishes a transition', () => {
      const { rerender } = renderUI(<Player {...props({ showWaveform: true })} />, {
        container: column,
      })
      natural = 40
      rerender(<Player {...props({ showWaveform: false })} />)
      const section = screen.getByTestId('player-section')
      const child = section.firstElementChild as HTMLElement
      const writes = writesDuring(() => {
        endTransition(child, 'height')
        endTransition(section, 'opacity')
        fire()
      })
      expect(writes).toEqual([])
      expect(section.style.height).toBe('40px')
    })

    it('still follows the card when it resizes outside a tween', () => {
      renderUI(<Player {...props({ showWaveform: true })} />, { container: column })
      cardHeight = 200
      const writes = writesDuring(() => fire())
      expect(writes).toEqual(['216px'])
    })
  })

  // Volume lives on the transport row, never over the wave. Auditioning a track means
  // clicking along the waveform to jump around it, and a control floating on the wave
  // both hides the opening seconds and swallows the clicks meant for them — the one
  // gesture the player exists for. Nothing overlays the wave but the click-through clock.
  it('keeps the volume off the waveform so the whole wave stays scrubbable', () => {
    renderUI(<Player {...props()} />)
    const card = screen.getByTestId('player')
    fireEvent.pointerEnter(card)
    const wave = screen.getByTestId('waveform').parentElement
    expect(wave).not.toBeNull()
    expect(wave?.querySelector('[data-testid="player-volume-button"]')).toBeNull()
    expect(wave?.querySelector('[data-testid="player-volume-slider"]')).toBeNull()
  })

  // The clock rides the artist's line instead of floating on the wave, so the wave carries
  // no overlay at all and every pixel of it takes the click that seeks there.
  it('keeps the clock off the waveform so the whole wave stays scrubbable', () => {
    renderUI(<Player {...props()} />)
    const wave = screen.getByTestId('waveform').parentElement
    expect(wave).not.toBeNull()
    expect(wave?.querySelector('[data-testid="player-time"]')).toBeNull()
  })

  // Album and artist names are short, so the line under the title has room to spare; the
  // clock takes the right end of it in both layouts, which buys the wave its full height
  // back and keeps the elapsed time in one fixed place whether the wave is on or off.
  it('shows the clock on the artist line while the waveform is shown', () => {
    renderUI(<Player {...props({ showWaveform: true, currentTime: 65, duration: 754 })} />)
    const identity = screen.getByTestId('player-identity')
    expect(identity).toHaveTextContent('DJ Carlos')
    expect(identity.querySelector('[data-testid="player-time"]')).toHaveTextContent('1:05 / 12:34')
  })

  // The artist gives way to the clock, so a long credit list is cut; hovering shows it all.
  it('shows the whole artist on hover when the line cuts it', () => {
    renderUI(<Player {...props()} />)
    expect(hoverTooltip(screen.getByText('DJ Carlos'))).toBe('DJ Carlos')
  })

  it('shows the clock on the artist line while the waveform is hidden', () => {
    renderUI(<Player {...props({ showWaveform: false, currentTime: 65, duration: 754 })} />)
    const identity = screen.getByTestId('player-identity')
    expect(identity.querySelector('[data-testid="player-time"]')).toHaveTextContent('1:05 / 12:34')
  })

  // Close belongs to the card, not to the transport: dismissing the player is the standard
  // top-right affordance of any closable panel, and keeping it among the playback buttons
  // put an exit one stray click away from pause.
  it('keeps close out of the transport cluster', () => {
    renderUI(<Player {...props()} />)
    const transport = screen.getByTestId('player-toggle').parentElement
    expect(transport?.querySelector('[data-testid="player-close"]')).toBeNull()
  })

  it('still closes from the card corner', () => {
    const onClose = vi.fn()
    renderUI(<Player {...props({ onClose })} />)
    fireEvent.click(screen.getByTestId('player-close'))
    expect(onClose).toHaveBeenCalledOnce()
  })

  // The whole point of moving volume down here: it is on screen at all times, with no
  // hover and no popover, so the level is readable and adjustable in one gesture and can
  // never appear on top of the title or the wave the way a pop-out did.
  it('keeps the volume visible without any hover', () => {
    renderUI(<Player {...props({ volume: 0.7 })} />)
    expect(screen.getByTestId('player-volume-slider')).toHaveValue('0.7')
  })

  // The range runs 0 to 1, so a screen reader announced "0.7": a percentage is what a
  // listener understands as a level.
  it('reads the volume out as a percentage', () => {
    renderUI(<Player {...props({ volume: 0.7 })} />)
    expect(screen.getByTestId('player-volume-slider')).toHaveAttribute('aria-valuetext', '70%')
  })

  // Volume sits on the transport row, not on the title's line — sharing that line is what
  // squeezed a long title into an ellipsis.
  it('keeps the volume out of the title block', () => {
    renderUI(<Player {...props()} />)
    const titleBlock = screen.getByTestId('player-title').parentElement
    expect(titleBlock?.querySelector('[data-testid="player-volume-control"]')).toBeNull()
  })

  // Clicking the speaker mutes without hunting the slider to zero, and clicking again
  // restores the level it had — muting is a toggle, not a destroyed setting.
  it('mutes to silence and restores the previous level', () => {
    const onSetVolume = vi.fn()
    const { rerender } = renderUI(<Player {...props({ volume: 0.8, onSetVolume })} />)
    fireEvent.click(screen.getByTestId('player-volume-button'))
    expect(onSetVolume).toHaveBeenCalledWith(0)
    rerender(<Player {...props({ volume: 0, onSetVolume })} />)
    fireEvent.click(screen.getByTestId('player-volume-button'))
    expect(onSetVolume).toHaveBeenLastCalledWith(0.8)
  })

  // The speaker reports mute to assistive tech as state, not just as a changed glyph.
  it('marks the speaker as pressed while muted', () => {
    renderUI(<Player {...props({ volume: 0 })} />)
    expect(screen.getByTestId('player-volume-button')).toHaveAttribute('aria-pressed', 'true')
  })

  // The speaker was called "Volume" when live and "Unmute" when muted, on top of
  // aria-pressed: a muted speaker read "Unmute, pressed", which says the state twice and
  // contradicts itself. One name for the toggle, the state in aria-pressed alone.
  it('keeps one name on the mute toggle in both states', () => {
    const { rerender } = renderUI(<Player {...props({ volume: 0.8 })} />)
    const speaker = screen.getByTestId('player-volume-button')
    expect(speaker).toHaveAccessibleName('Mute')
    expect(speaker).toHaveAttribute('aria-pressed', 'false')
    rerender(<Player {...props({ volume: 0 })} />)
    expect(speaker).toHaveAccessibleName('Mute')
    expect(speaker).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('LivePlayer', () => {
  // The clock follows the <audio> element through its own events: this is what
  // lets the rest of the app stop re-rendering on every ~4Hz timeupdate.
  function audioEl(
    over: { currentTime?: number; duration?: number; paused?: boolean; readyState?: number } = {},
  ) {
    const audio = document.createElement('audio')
    Object.defineProperty(audio, 'currentTime', { value: over.currentTime ?? 0, writable: true })
    Object.defineProperty(audio, 'duration', { value: over.duration ?? 0, writable: true })
    Object.defineProperty(audio, 'paused', { value: over.paused ?? true, writable: true })
    Object.defineProperty(audio, 'readyState', { value: over.readyState ?? 0, writable: true })
    return audio
  }

  it('syncs the displayed time from the audio element on mount', () => {
    const audio = audioEl({ currentTime: 65, duration: 754 })
    const ref = createRef<HTMLAudioElement>()
    ;(ref as { current: HTMLAudioElement }).current = audio
    renderUI(
      <LivePlayer
        track={track()}
        audioRef={ref}
        onPlayPause={vi.fn()}
        onScrub={vi.fn()}
        continuous={false}
        onToggleContinuous={vi.fn()}
        showWaveform={true}
        onToggleWaveform={vi.fn()}
        onReveal={vi.fn()}
        onClose={vi.fn()}
      />,
    )
    expect(screen.getByTestId('player-time')).toHaveTextContent('1:05 / 12:34')
  })

  it('goes inert while it slides out, so a click aimed at the list behind never lands on a closing control', () => {
    const ref = createRef<HTMLAudioElement>()
    ;(ref as { current: HTMLAudioElement }).current = audioEl()
    renderUI(
      <LivePlayer
        track={track()}
        audioRef={ref}
        onPlayPause={vi.fn()}
        onScrub={vi.fn()}
        continuous={false}
        onToggleContinuous={vi.fn()}
        showWaveform={true}
        onToggleWaveform={vi.fn()}
        onReveal={vi.fn()}
        onClose={vi.fn()}
        leaving
      />,
    )
    expect(screen.getByTestId('player')).toHaveAttribute('inert')
    expect(screen.getByTestId('player')).toHaveAttribute('data-leaving')
  })

  it('stays interactive while it is showing', () => {
    const ref = createRef<HTMLAudioElement>()
    ;(ref as { current: HTMLAudioElement }).current = audioEl()
    renderUI(
      <LivePlayer
        track={track()}
        audioRef={ref}
        onPlayPause={vi.fn()}
        onScrub={vi.fn()}
        continuous={false}
        onToggleContinuous={vi.fn()}
        showWaveform={true}
        onToggleWaveform={vi.fn()}
        onReveal={vi.fn()}
        onClose={vi.fn()}
      />,
    )
    expect(screen.getByTestId('player')).not.toHaveAttribute('inert')
  })

  it('mirrors the slider onto the element volume when dragged', () => {
    const audio = audioEl()
    Object.defineProperty(audio, 'volume', { value: 1, writable: true })
    const ref = createRef<HTMLAudioElement>()
    ;(ref as { current: HTMLAudioElement }).current = audio
    renderUI(
      <LivePlayer
        track={track()}
        audioRef={ref}
        onPlayPause={vi.fn()}
        onScrub={vi.fn()}
        continuous={false}
        onToggleContinuous={vi.fn()}
        showWaveform={true}
        onToggleWaveform={vi.fn()}
        onReveal={vi.fn()}
        onClose={vi.fn()}
      />,
    )
    fireEvent.change(screen.getByTestId('player-volume-slider'), { target: { value: '0.45' } })
    expect(audio.volume).toBeCloseTo(0.45, 5)
  })

  it('advances the time as the audio element fires timeupdate', () => {
    const audio = audioEl({ duration: 754 })
    const ref = createRef<HTMLAudioElement>()
    ;(ref as { current: HTMLAudioElement }).current = audio
    renderUI(
      <LivePlayer
        track={track()}
        audioRef={ref}
        onPlayPause={vi.fn()}
        onScrub={vi.fn()}
        continuous={false}
        onToggleContinuous={vi.fn()}
        showWaveform={true}
        onToggleWaveform={vi.fn()}
        onReveal={vi.fn()}
        onClose={vi.fn()}
      />,
    )
    act(() => {
      ;(audio as unknown as { currentTime: number }).currentTime = 65
      audio.dispatchEvent(new Event('timeupdate'))
    })
    expect(screen.getByTestId('player-time')).toHaveTextContent('1:05 / 12:34')
  })

  // The card can mount after play() was already called on a still-empty element
  // (typical on slow network drives), so the spinner must come from the element's
  // readyState, not from an event the card wasn't mounted to hear.
  it('shows the spinner on mount when play started but no data has arrived', () => {
    const audio = audioEl({ paused: false, readyState: 0 })
    const ref = createRef<HTMLAudioElement>()
    ;(ref as { current: HTMLAudioElement }).current = audio
    renderUI(
      <LivePlayer
        track={track()}
        audioRef={ref}
        onPlayPause={vi.fn()}
        onScrub={vi.fn()}
        continuous={false}
        onToggleContinuous={vi.fn()}
        showWaveform={true}
        onToggleWaveform={vi.fn()}
        onReveal={vi.fn()}
        onClose={vi.fn()}
      />,
    )
    expect(screen.getByTestId('player-loading')).toBeInTheDocument()
  })

  it('swaps the spinner for the pause icon once playback actually starts', () => {
    const audio = audioEl({ paused: false, readyState: 0 })
    const ref = createRef<HTMLAudioElement>()
    ;(ref as { current: HTMLAudioElement }).current = audio
    renderUI(
      <LivePlayer
        track={track()}
        audioRef={ref}
        onPlayPause={vi.fn()}
        onScrub={vi.fn()}
        continuous={false}
        onToggleContinuous={vi.fn()}
        showWaveform={true}
        onToggleWaveform={vi.fn()}
        onReveal={vi.fn()}
        onClose={vi.fn()}
      />,
    )
    act(() => audio.dispatchEvent(new Event('playing')))
    expect(screen.queryByTestId('player-loading')).not.toBeInTheDocument()
  })

  it('brings the spinner back when playback stalls waiting for data', () => {
    const audio = audioEl({ paused: false, readyState: 4 })
    const ref = createRef<HTMLAudioElement>()
    ;(ref as { current: HTMLAudioElement }).current = audio
    renderUI(
      <LivePlayer
        track={track()}
        audioRef={ref}
        onPlayPause={vi.fn()}
        onScrub={vi.fn()}
        continuous={false}
        onToggleContinuous={vi.fn()}
        showWaveform={true}
        onToggleWaveform={vi.fn()}
        onReveal={vi.fn()}
        onClose={vi.fn()}
      />,
    )
    expect(screen.queryByTestId('player-loading')).not.toBeInTheDocument()
    act(() => audio.dispatchEvent(new Event('waiting')))
    expect(screen.getByTestId('player-loading')).toBeInTheDocument()
  })

  // The clock ticks ~4 times a second for the whole length of a track, and it is the one
  // thing in this app that re-renders continuously while a DJ works. Everything it touches
  // is paid for on every tick, forever — so what it must NOT touch is the expensive part.
  describe('the playback clock stays cheap', () => {
    function playing() {
      const audio = audioEl({ duration: 754, paused: false, readyState: 4 })
      const ref = createRef<HTMLAudioElement>()
      ;(ref as { current: HTMLAudioElement }).current = audio
      return { audio, ref }
    }

    function live(ref: React.RefObject<HTMLAudioElement | null>): React.ReactElement {
      return (
        <LivePlayer
          track={track()}
          audioRef={ref}
          onPlayPause={vi.fn()}
          onScrub={vi.fn()}
          continuous={false}
          onToggleContinuous={vi.fn()}
          showWaveform={true}
          onToggleWaveform={vi.fn()}
          onReveal={vi.fn()}
          onClose={vi.fn()}
        />
      )
    }

    it('subscribes to the element clock once, not once per component', async () => {
      // The card and the waveform strip both used to listen to timeupdate on the same
      // element, so every tick woke two components and ran two setStates where the card
      // already held the number the strip wanted. One subscription, passed down.
      const { audio, ref } = playing()
      const added: string[] = []
      const spy = vi.spyOn(audio, 'addEventListener')
      spy.mockImplementation(((type: string, ...rest: unknown[]) => {
        added.push(type)
        return HTMLMediaElement.prototype.addEventListener.call(
          audio,
          type as keyof HTMLMediaElementEventMap,
          ...(rest as [EventListenerOrEventListenerObject]),
        )
      }) as typeof audio.addEventListener)
      renderUI(live(ref))
      await act(async () => {
        await Promise.resolve()
      })
      expect(added.filter((t) => t === 'timeupdate')).toHaveLength(1)
    })

    it('does not repaint the waveform on a clock tick', async () => {
      // Repainting the strip means ~16k canvas operations for an envelope that has not
      // changed. The playhead moves by CSS (clip-path + transform) precisely so the
      // canvas can stay untouched between decodes.
      const { audio, ref } = playing()
      const calls: string[] = []
      HTMLCanvasElement.prototype.getContext = vi.fn(function (this: HTMLCanvasElement) {
        calls.push(`w=${this.width} testid=${this.getAttribute('data-testid')}`)
        return null
      }) as unknown as typeof HTMLCanvasElement.prototype.getContext
      renderUI(live(ref))
      // Two flushes: the first lets the query resolve, the second lets the draw effect it
      // triggers run. Counting before the envelope has settled would credit the decode's
      // own (correct) paint to the clock.
      await act(async () => {
        await Promise.resolve()
      })
      await act(async () => {
        await Promise.resolve()
      })
      // One tick first, so the strip is mounted and painted with a real duration before
      // the count starts: the very first tick is what gives it one.
      act(() => {
        ;(audio as unknown as { currentTime: number }).currentTime = 0.5
        audio.dispatchEvent(new Event('timeupdate'))
      })
      const afterDecode = calls.length
      expect(afterDecode).toBeGreaterThan(0)
      for (let i = 1; i <= 8; i++) {
        act(() => {
          ;(audio as unknown as { currentTime: number }).currentTime = i
          audio.dispatchEvent(new Event('timeupdate'))
        })
      }
      expect(calls.slice(afterDecode)).toEqual([])
    })
  })
})
