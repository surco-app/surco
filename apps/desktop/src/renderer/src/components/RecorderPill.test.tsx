// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Profiler } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RecorderState } from '../../../shared/recorder'
import i18n from '../i18n'
import { installApi } from '../test/api'
import { createFakeRecorder } from '../test/fakeRecorder'
import { RecorderPill } from './RecorderPill'

let fake: ReturnType<typeof createFakeRecorder>
const onOpen = vi.fn()
const onRender = vi.fn()

async function show(initial: Partial<RecorderState>, hidden = false) {
  fake = createFakeRecorder(initial)
  installApi({ recorder: fake.api })
  const pill = (isHidden: boolean) => (
    <Profiler id="pill" onRender={onRender}>
      <RecorderPill hidden={isHidden} onOpen={onOpen} />
    </Profiler>
  )
  const { rerender } = render(pill(hidden))
  await act(async () => {})
  return { hide: (isHidden: boolean) => rerender(pill(isHidden)) }
}
const face = () => screen.queryByTestId('recorder-pill-face')
const time = () => screen.getByTestId('recorder-pill-time').textContent

beforeEach(async () => {
  onOpen.mockClear()
  onRender.mockClear()
  await i18n.changeLanguage('es')
})
afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('en')
})

describe('RecorderPill', () => {
  it.each([
    ['recording', 'Grabando', 'full'],
    ['paused', 'En pausa', 'hollow'],
    ['waiting', 'Esperando a que suene', 'hollow'],
  ] as const)(
    'tells %s with its dot and its name, and goes back to the recorder',
    async (phase, word, dot) => {
      await show({ phase })
      expect(face()).toHaveAccessibleName(`${word} · Volver a la grabadora`)
      expect(screen.getByTestId('recorder-dot')).toHaveAttribute('data-dot', dot)
      fireEvent.click(face() as HTMLElement)
      expect(onOpen).toHaveBeenCalledTimes(1)
    },
  )

  it.each(['off', 'listening', 'done'] as const)('is not there while it is %s', async (phase) => {
    await show({ phase })
    expect(face()).toBeNull()
  })

  // The window already shows the same recording.
  it('is not there with a window of the recording open', async () => {
    const { hide } = await show({ phase: 'recording', seconds: 5 }, true)
    expect(face()).toBeNull()
    act(() => fake.levels([0.5, 0.5], 7.2))
    hide(false)
    expect(time()).toBe('0:07')
  })

  // They come 20 times a second, for hours.
  it('runs the time with the levels and renders nothing for them', async () => {
    await show({ phase: 'recording', seconds: 595 })
    expect(time()).toBe('9:55')
    onRender.mockClear()
    for (const sec of [599.9, 600, 3599, 3600]) act(() => fake.levels([0.5, 0.5], sec))
    expect(time()).toBe('1:00:00')
    expect(onRender).not.toHaveBeenCalled()
  })

  it('stands still in a pause', async () => {
    await show({ phase: 'recording' })
    act(() => fake.levels([0.5, 0.5], 12))
    act(() => fake.set({ phase: 'paused', seconds: 12 }))
    act(() => fake.levels([0.5, 0.5], 13))
    expect(time()).toBe('0:12')
  })

  // Nothing is laid out here, so this only proves that the longest time is there to hold the room.
  // That both share it was measured in a browser.
  it('keeps room for the hours from the first second', async () => {
    await show({ phase: 'recording' })
    const room = screen.getByTestId('recorder-pill-room')
    expect(room).toHaveTextContent('0:00:00')
    expect(room).toHaveAttribute('aria-hidden', 'true')
  })
})
