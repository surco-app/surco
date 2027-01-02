// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useOverlays } from './useOverlays'

// ⌘K must never tear down another modal. The onboarding wizard ignores Escape on purpose,
// a confirm dialog is waiting for an answer and find & replace may hold typed text, so the
// palette replacing any of them loses the user's place with no way back.
describe('useOverlays palette over another modal', () => {
  it('keeps the onboarding wizard open when ⌘K toggles the palette', () => {
    const { result } = renderHook(() => useOverlays())
    act(() => result.current.openOnboarding())
    act(() => result.current.togglePalette())
    expect(result.current.activeModal).toEqual({ type: 'onboarding' })
  })

  it('keeps find & replace open when the menu opens the palette', () => {
    const { result } = renderHook(() => useOverlays())
    act(() => result.current.openFindReplace())
    act(() => result.current.openPalette())
    expect(result.current.activeModal).toEqual({ type: 'findReplace' })
  })

  it('still opens the palette with nothing open and closes it on a second ⌘K', () => {
    const { result } = renderHook(() => useOverlays())
    act(() => result.current.togglePalette())
    expect(result.current.activeModal).toEqual({ type: 'palette' })
    act(() => result.current.togglePalette())
    expect(result.current.activeModal).toBeNull()
  })
})

describe('useOverlays recorder', () => {
  it('opens the recorder', () => {
    const { result } = renderHook(() => useOverlays())
    act(() => result.current.openRecorder())
    expect(result.current.activeModal).toEqual({ type: 'recorder' })
  })
})

describe('useOverlays feedback', () => {
  it('opens the feedback dialog carrying the error it reports', () => {
    const { result } = renderHook(() => useOverlays())
    act(() => result.current.openFeedback('boom', 'at x'))
    expect(result.current.activeModal).toEqual({ type: 'feedback', error: 'boom', stack: 'at x' })
  })
})

describe('useOverlays settings', () => {
  // A row in the editor that sends the DJ to set Traktor up has to land on Traktor, not on
  // whichever program the DJ software tab would open on.
  it('opens Settings on the program it was asked for', () => {
    const { result } = renderHook(() => useOverlays())
    act(() => result.current.openSettings('programs', 'traktor'))
    expect(result.current.activeModal).toEqual({
      type: 'settings',
      tab: 'programs',
      program: 'traktor',
    })
  })

  // Help sends the DJ to Settings → Sources from its token answer; Help has to give way to
  // Settings rather than stay open over it.
  it('replaces Help with Settings when Help opens it', () => {
    const { result } = renderHook(() => useOverlays())
    act(() => result.current.openHelp())
    act(() => result.current.openSettings('search'))
    expect(result.current.activeModal).toEqual({ type: 'settings', tab: 'search' })
  })
})
