// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import type React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetEditorSections, useMaximizedSection } from './useEditorSections'
import { useMaximizeMotion } from './useMaximizeMotion'

const animate = vi.fn()

beforeEach(() => {
  animate.mockReset()
  animate.mockReturnValue({ cancel: vi.fn(), currentTime: 0 })
  HTMLElement.prototype.animate = animate as unknown as HTMLElement['animate']
})

afterEach(() => {
  cleanup()
  act(() => resetEditorSections())
  delete (HTMLElement.prototype as Partial<HTMLElement>).animate
})

let api: ReturnType<typeof useMaximizedSection>
let motion: ReturnType<typeof useMaximizeMotion>

function Harness(): React.JSX.Element {
  api = useMaximizedSection()
  motion = useMaximizeMotion(api.maximized)
  return (
    <div data-testid="editor-scroll">
      <section>
        <span data-section-header="form" />
      </section>
      <div ref={motion.overlayRef} />
    </div>
  )
}

// A shortcut or Return on the maximize button blows the section up to the window from the keyboard,
// and a keystroke expects its answer on the next frame: no zoom in or out. The click keeps it.
describe('useMaximizeMotion', () => {
  it('maximizes and restores without motion when a key did it', () => {
    render(<Harness />)
    fireEvent.keyDown(window, { key: 'Enter' })
    act(() => api.setMaximized('form'))
    expect(animate).not.toHaveBeenCalled()
    act(() => api.setMaximized(null))
    expect(animate).not.toHaveBeenCalled()
    expect(motion.leaving).toBeNull()
  })

  it('zooms when a click did it', () => {
    render(<Harness />)
    fireEvent.pointerDown(window)
    act(() => api.setMaximized('form'))
    expect(animate).toHaveBeenCalledOnce()
  })
})
