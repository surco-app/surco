// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import type React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { ActionLineContext, createActionLineStore } from '../lib/actionLine'
import { useFailureHere } from './useFailureHere'

function mount(of: string) {
  const told = vi.fn()
  const line = createActionLineStore(told)
  const arrive = vi.spyOn(line, 'arrive')
  const announce = vi.spyOn(line, 'announce')
  const view = renderHook((track: string) => useFailureHere(track), {
    initialProps: of,
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <ActionLineContext value={line}>{children}</ActionLineContext>
    ),
  })
  return { ...view, arrive, announce, told }
}

describe('useFailureHere', () => {
  // One editor shows a track after another: told of the wrong one, the DJ would go back over a
  // track that is fine and miss the one that is not.
  it('never shows on a track what failed on another, and tells it in the line instead', () => {
    const { result, rerender, arrive, announce } = mount('101')
    act(() => result.current.say('Failed · Strobe', { short: 'Failed' }))
    expect(result.current.failure).toBe('Failed')
    expect(announce).toHaveBeenCalledWith('Failed · Strobe')

    const { say } = result.current
    rerender('102')
    expect(result.current.failure).toBeNull()
    act(() => say('Failed · Strobe', { short: 'Failed' }))
    expect(result.current.failure).toBeNull()
    expect(arrive).toHaveBeenCalledWith(expect.objectContaining({ text: 'Failed · Strobe' }))
  })

  // The section forgets it with the next try or the next track, and by then the DJ may want to
  // send us what it said.
  it('leaves its row in Activity, both drawn where it failed and told in the line', () => {
    const { result, rerender, told } = mount('101')
    const { say } = result.current
    act(() => say('Failed · Strobe', { short: 'Failed' }))
    expect(told.mock.calls).toEqual([[{ text: 'Failed · Strobe' }]])
    rerender('102')
    act(() => say('Failed · Strobe', { short: 'Failed' }))
    expect(told).toHaveBeenCalledTimes(2)
  })
})
