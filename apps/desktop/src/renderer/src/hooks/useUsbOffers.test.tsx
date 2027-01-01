// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { UsbHolder, UsbVolume } from '../../../shared/types'
import { useUsbOffers } from './useUsbOffers'

afterEach(cleanup)

const stick = (uuid: string, by: UsbHolder['by'] = 'surco') =>
  ({ uuid, name: `Stick ${uuid}`, holder: { by, at: 1 } }) as UsbVolume

function setup(...plugged: UsbVolume[]) {
  const hook = renderHook(
    ({ volumes, choosing }: { volumes: UsbVolume[] | null; choosing: boolean }) =>
      useUsbOffers(volumes && { volumes, lastKey: null }, choosing),
    { initialProps: { volumes: plugged as UsbVolume[] | null, choosing: false } },
  )
  return {
    offered: () => hook.result.current.offers.map((v) => v.uuid),
    offers: () => hook.result.current.offers,
    dismiss: (uuid: string) => act(() => hook.result.current.dismiss(uuid)),
    plug: (volumes: UsbVolume[] | null, choosing = false) => hook.rerender({ volumes, choosing }),
  }
}

describe('useUsbOffers', () => {
  it('offers a stick with an export on it once plugged in, not one there from the start nor an empty one', () => {
    const { offered, plug } = setup(stick('A'))
    expect(offered()).toEqual([])
    plug([stick('A'), stick('B', 'rekordbox'), stick('C', 'empty')])
    expect(offered()).toEqual(['B'])
  })

  // Export to a stick in the pocket is an offer that cannot be taken.
  it('takes the offer away with its stick, and brings it back with it', () => {
    const { offered, plug } = setup()
    plug([stick('A')])
    plug([])
    expect(offered()).toEqual([])
    plug([stick('A')])
    expect(offered()).toEqual(['A'])
  })

  it('offers nothing once dismissed, until another stick comes', () => {
    const { offered, plug, dismiss } = setup()
    plug([stick('A')])
    dismiss('A')
    plug([stick('A')])
    expect(offered()).toEqual([])
    plug([stick('A'), stick('B')])
    expect(offered()).toEqual(['B'])
  })

  it('puts away one stick and keeps offering the other', () => {
    const { offered, plug, dismiss } = setup()
    plug([stick('A'), stick('B')])
    dismiss('B')
    expect(offered()).toEqual(['A'])
  })

  // Nobody would take the offer away once the stick is out.
  it('offers nothing once the sticks are not watched', () => {
    const { offered, plug } = setup()
    plug([stick('A')])
    plug(null)
    expect(offered()).toEqual([])
    plug([stick('A')])
    expect(offered()).toEqual([])
  })

  it('offers nothing with the chooser open, nor after it', () => {
    const { offered, plug } = setup()
    plug([stick('A')])
    plug([stick('A'), stick('B')], true)
    expect(offered()).toEqual([])
    plug([stick('A'), stick('B')])
    expect(offered()).toEqual([])
  })

  // The bar is drawn again with every new list, and the list is read again all the time.
  it('keeps the same offers when a list brings nothing new', () => {
    const { offers, plug } = setup()
    plug([stick('A')])
    const first = offers()
    plug([stick('A')])
    expect(offers()).toBe(first)
  })
})
