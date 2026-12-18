// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type React from 'react'
import { useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { usePlaybackSounding } from './usePlaybackSounding'

function setApi(): ReturnType<typeof vi.fn> {
  const setPlaybackSounding = vi.fn()
  ;(window as unknown as { api: unknown }).api = { setPlaybackSounding }
  return setPlaybackSounding
}

function Harness({ decks }: { decks: boolean }): React.JSX.Element {
  const audioRef = useRef<HTMLAudioElement>(null)
  usePlaybackSounding(audioRef, decks)
  // biome-ignore lint/a11y/useMediaCaption: silent test fixture
  return <audio ref={audioRef} data-testid="audio" />
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

// Main asks before quitting while music sounds, as rekordbox does, so a stray ⌘Q never cuts
// the room. It only knows what this page tells it, on every platform, from the list and the decks.
describe('usePlaybackSounding', () => {
  it('reports the list player playing and pausing', () => {
    const sounding = setApi()
    render(<Harness decks={false} />)
    const audio = screen.getByTestId('audio')

    fireEvent.play(audio)
    expect(sounding).toHaveBeenLastCalledWith(true)
    fireEvent.pause(audio)
    expect(sounding).toHaveBeenLastCalledWith(false)
  })

  // Closing the player resets the element and its queued pause never fires: without this the
  // next quit would ask about music that has already stopped.
  it('reports silence once the list player is reset', () => {
    const sounding = setApi()
    render(<Harness decks={false} />)
    const audio = screen.getByTestId('audio')

    fireEvent.play(audio)
    fireEvent.emptied(audio)
    expect(sounding).toHaveBeenLastCalledWith(false)
  })

  it('reports a deck sounding with the list player quiet', () => {
    const sounding = setApi()
    const { rerender } = render(<Harness decks={false} />)
    expect(sounding).toHaveBeenLastCalledWith(false)
    rerender(<Harness decks />)
    expect(sounding).toHaveBeenLastCalledWith(true)
    rerender(<Harness decks={false} />)
    expect(sounding).toHaveBeenLastCalledWith(false)
  })

  it('keeps sounding while the decks stop if the list player still plays', () => {
    const sounding = setApi()
    const { rerender } = render(<Harness decks />)
    fireEvent.play(screen.getByTestId('audio'))
    rerender(<Harness decks={false} />)
    expect(sounding).toHaveBeenLastCalledWith(true)
  })
})
