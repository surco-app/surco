import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => '/tmp' } }))

import { concat, frame, track, utf16be } from './seratoDatabaseFixture'
import { twoRoots } from './seratoLibraryFixture'
import { checkSerato } from './verifySerato'

const VERSION = frame('vrsn', utf16be('2.0/Serato Scratch LIVE Database'))

function library(...paths: string[]) {
  const { roots } = twoRoots({})
  writeFileSync(
    join(roots[0].dir, 'database V2'),
    Buffer.from(concat([VERSION, ...paths.map((p) => track({ ttyp: 'mp3', pfil: p }))])),
  )
  return roots
}

const move = { from: '/Users/dj/Music/A.mp3', to: '/Users/dj/Music/A.aiff' }

// A replacement Serato was moving is only done once its database names the new file and no
// longer the old one: until then the old file is in use and must stay.
describe('checkSerato', () => {
  it('a database that names the new file and not the old one is seratoOk', () => {
    expect(checkSerato(library('Users/dj/Music/A.aiff'), [move])).toEqual([
      { place: 'serato', state: 'ok', detail: { key: 'seratoOk', params: { format: 'AIFF' } } },
    ])
  })

  it('a database still on the old file is seratoStillOld', () => {
    expect(checkSerato(library('Users/dj/Music/A.mp3'), [move])[0].detail).toEqual({
      key: 'seratoStillOld',
      params: { format: 'MP3' },
    })
  })

  it('a database with neither file is seratoMissing', () => {
    expect(checkSerato(library('Users/dj/Music/B.mp3'), [move])[0].detail).toEqual({
      key: 'seratoMissing',
    })
  })

  it('a database that cannot be read is seratoUnreadable', () => {
    const { roots } = twoRoots({})
    mkdirSync(join(roots[0].dir, 'database V2'))
    expect(checkSerato(roots, [move])[0]).toEqual({
      place: 'serato',
      state: 'unreadable',
      detail: { key: 'seratoUnreadable' },
    })
  })
})
