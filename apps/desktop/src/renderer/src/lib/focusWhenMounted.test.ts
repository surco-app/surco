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

  // The DJ went back to the search, or clicked somewhere else, while the row was coming: the
  // focus they chose stays where they put it.
  it('leaves the focus alone once it moved while the row was on its way', () => {
    const rows = new Map<string, HTMLButtonElement>()
    const field = row()
    focusWhenMounted(rows, 't1')
    vi.advanceTimersToNextFrame()
    field.focus()
    const el = row()
    rows.set('t1', el)
    vi.advanceTimersToNextFrame()
    expect(document.activeElement).toBe(field)
  })

  // Scrolling far unmounts the row that had the focus, which drops it to the body. That is
  // the list moving, not the DJ choosing somewhere else.
  it('still focuses the row when the one that had the focus was scrolled out and unmounted', () => {
    const rows = new Map<string, HTMLButtonElement>()
    const first = row()
    first.focus()
    focusWhenMounted(rows, 't999')
    vi.advanceTimersToNextFrame()
    first.remove()
    const el = row()
    rows.set('t999', el)
    vi.advanceTimersToNextFrame()
    expect(document.activeElement).toBe(el)
  })

  // PageDown pressed again, or End then Home, before the first row mounts: the newest call
  // is the selection, so the focus lands on its row and the older call steps aside.
  it('lets the newest call win when two are waiting for their rows', () => {
    const rows = new Map<string, HTMLButtonElement>()
    focusWhenMounted(rows, 't1')
    focusWhenMounted(rows, 't2')
    const t1 = row()
    const t2 = row()
    rows.set('t1', t1)
    rows.set('t2', t2)
    vi.advanceTimersToNextFrame()
    vi.advanceTimersToNextFrame()
    expect(document.activeElement).toBe(t2)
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
