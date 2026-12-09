import { describe, expect, it } from 'vitest'
import { orderKeyOf } from './orderKey'

const ids = Array.from({ length: 13_280 }, (_, i) => `${800_000_000 + i}`)

describe('orderKeyOf', () => {
  it('keeps the key while the playlist order is the same, so the held row order is kept', () => {
    expect(orderKeyOf([...ids])).toBe(orderKeyOf(ids))
  })

  it('changes the key when two rows of a big playlist swap, so the list shows the new order', () => {
    const swapped = [...ids]
    ;[swapped[6000], swapped[6001]] = [swapped[6001], swapped[6000]]
    expect(orderKeyOf(swapped)).not.toBe(orderKeyOf(ids))
  })

  it('changes the key when a row moves to the end, as a drag to the bottom does', () => {
    const moved = [...ids.slice(1), ids[0]]
    expect(orderKeyOf(moved)).not.toBe(orderKeyOf(ids))
  })

  it('tells ids apart by where one ends, so two lists spelling the same text differ', () => {
    expect(orderKeyOf(['12', '3'])).not.toBe(orderKeyOf(['1', '23']))
  })

  it('gives no two of thousands of single swaps the same key', () => {
    const list = ids.slice(0, 1500)
    const keys = new Set<string>()
    for (let i = 0; i < list.length - 1; i++) {
      const swapped = [...list]
      ;[swapped[i], swapped[i + 1]] = [swapped[i + 1], swapped[i]]
      keys.add(orderKeyOf(swapped))
    }
    expect(keys.size).toBe(list.length - 1)
  })
})
