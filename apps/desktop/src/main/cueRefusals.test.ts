import { describe, expect, it, vi } from 'vitest'
import { createCueRefusals, MAX_REFUSALS } from './cueRefusals'

function memoryStore(text: string | null = null) {
  let saved = text
  return {
    read: () => saved,
    write: (t: string) => {
      saved = t
    },
  }
}

const r = { track: 'k@400', ms: 128000 }

describe('createCueRefusals', () => {
  it('remembers each suggestion the DJ refused across restarts', () => {
    const store = memoryStore()
    createCueRefusals(store).refuse(r)
    expect(createCueRefusals(store).refusals()).toEqual([r])
  })

  // Its own small file: a ✕ rewrote the whole taste file, megabytes on a real profile, on
  // every press.
  it('writes only the refusals, in a file of their own', () => {
    const store = memoryStore()
    createCueRefusals(store).refuse(r)
    expect(JSON.parse(store.read() ?? '')).toEqual({ version: 1, refused: [r] })
  })

  it('keeps a refusal once', () => {
    const store = memoryStore()
    const refusals = createCueRefusals(store)
    refusals.refuse(r)
    const write = vi.spyOn(store, 'write')
    refusals.refuse({ ...r })
    expect(refusals.refusals()).toHaveLength(1)
    expect(write).not.toHaveBeenCalled()
  })

  it('keeps only the latest, so the file stays small', () => {
    const refusals = createCueRefusals(memoryStore())
    for (let i = 0; i < MAX_REFUSALS + 5; i++) refusals.refuse({ track: 'k@400', ms: i })
    expect(refusals.refusals()).toHaveLength(MAX_REFUSALS)
    expect(refusals.refusals()[0]).toEqual({ track: 'k@400', ms: 5 })
  })

  it('forgets exactly the refusals asked, and writes nothing when none was there', () => {
    const store = memoryStore()
    const refusals = createCueRefusals(store)
    const other = { track: 'k@400', ms: 256000 }
    refusals.refuse(r)
    refusals.refuse(other)
    refusals.forgetRefusals([{ ...r }, { track: 'j@400', ms: 256000 }])
    expect(refusals.refusals()).toEqual([other])
    const write = vi.spyOn(store, 'write')
    refusals.forgetRefusals([r])
    expect(write).not.toHaveBeenCalled()
  })

  // A file it cannot read costs the DJ his ✕, never the editor: Auto mark waits for them.
  it.each([
    ['no file', null],
    ['a file that is not JSON', '{not json'],
    ['a file without a list', JSON.stringify({ version: 1 })],
    ['a file that is a list', '[]'],
    ['a file that is null', 'null'],
  ])('reads %s as no refusals', (_name, text) => {
    expect(createCueRefusals(memoryStore(text)).refusals()).toEqual([])
  })

  it('reads past the entries it cannot use', () => {
    const text = JSON.stringify({
      version: 1,
      refused: [r, { track: '', ms: 1 }, { track: 'k@400', ms: 'x' }, null, { ms: 3 }],
    })
    expect(createCueRefusals(memoryStore(text)).refusals()).toEqual([r])
  })
})
