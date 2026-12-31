import { describe, expect, it, vi } from 'vitest'
import { countPlace } from './countPlace'

const left = (row: string): boolean => row === 'failed'

// The press of a count promises rows: it never ends in a view without one of them.
describe('countPlace', () => {
  it('stays where one of them already is, without reading anything', async () => {
    const began = vi.fn(async () => ['failed'])
    expect(await countPlace({ left, here: ['fine', 'failed'], began })).toBe('here')
    expect(began).not.toHaveBeenCalled()
  })

  it('goes to the list the run began in when that one has them', async () => {
    expect(await countPlace({ left, here: ['fine'], began: async () => ['failed'] })).toBe('began')
  })

  it('goes to Activity when neither has any', async () => {
    expect(await countPlace({ left, here: [], began: async () => ['fine'] })).toBe('activity')
  })

  it('goes to Activity when that list cannot be read', async () => {
    const began = async () => {
      throw new Error('database is locked')
    }
    expect(await countPlace({ left, here: [], began })).toBe('activity')
  })
})
