// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { focusWhenMounted } from './focusWhenMounted'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame'] })
})

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

function row(): HTMLButtonElement {
  const el = document.createElement('button')
  document.body.append(el)
  return el
}

// A long list mounts a revealed row only once it has scrolled there, which can take a few
// frames. Focusing on the first frame alone left the focus in the search field.
describe('focusWhenMounted', () => {
  it('focuses the row when it mounts a few frames after the reveal', () => {
    const rows = new Map<string, HTMLButtonElement>()
    const el = row()
    focusWhenMounted(rows, 't1')
    vi.advanceTimersToNextFrame()
    vi.advanceTimersToNextFrame()
    rows.set('t1', el)
    vi.advanceTimersToNextFrame()
    expect(el).toHaveProperty('ownerDocument.activeElement', el)
  })

  it('gives up after its frames when the row never mounts', () => {
    const rows = new Map<string, HTMLButtonElement>()
    focusWhenMounted(rows, 't1', 3)
    for (let i = 0; i < 4; i++) vi.advanceTimersToNextFrame()
    const el = row()
    rows.set('t1', el)
    for (let i = 0; i < 4; i++) vi.advanceTimersToNextFrame()
    expect(document.activeElement).not.toBe(el)
  })
})
