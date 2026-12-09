import { describe, expect, it } from 'vitest'
import { trackChange } from './trackChange'

describe('trackChange', () => {
  it('adds what was not known and removes what is no longer wanted', () => {
    expect(
      trackChange(
        [
          { id: 'a', name: 'A' },
          { id: 'b', name: 'B' },
        ],
        ['a', 'c'],
      ),
    ).toEqual({
      adds: [{ target: { id: 'b', name: 'B' }, at: 1 }],
      removes: ['c'],
    })
  })

  it('always adds a target named without an id, and never a blank one', () => {
    expect(trackChange([{ name: 'Nuevo' }, { name: '  ' }], []).adds).toEqual([
      { target: { name: 'Nuevo' }, at: 0 },
    ])
  })

  it('leaves alone a playlist that is both known and wanted', () => {
    expect(trackChange([{ id: 'a', name: 'A' }], ['a'])).toEqual({ adds: [], removes: [] })
  })
})
