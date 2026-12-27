import { describe, expect, it } from 'vitest'
import {
  crateTree,
  parseSeratoCrate,
  parseSeratoDatabase,
  parseSeratoLength,
  seratoDatabaseTruncated,
} from './seratoDatabase'
import { concat, frame, track, utf16be } from './seratoDatabaseFixture'

const DATABASE_V2 =
  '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'

const PRUEBAS_CRATE =
  'dnJzbgAAADgAMQAuADAALwBTAGUAcgBhAHQAbwAgAFMAYwByAGEAdABjAGgATABpAHYAZQAgAEMAcgBhAHQAZW92Y3QAAAAedHZjbgAAAAgAcwBvAG4AZ3R2Y3cAAAAGADIANQAwb3ZjdAAAACJ0dmNuAAAADABhAHIAdABpAHMAdHR2Y3cAAAAGADIANQAwb3ZjdAAAABp0dmNuAAAABgBiAHAAbXR2Y3cAAAAEADMAMG92Y3QAAAAadHZjbgAAAAYAawBlAHl0dmN3AAAABAAzADBvdmN0AAAAIHR2Y24AAAAKAGEAbABiAHUAbXR2Y3cAAAAGADIANQAwb3ZjdAAAACJ0dmNuAAAADABsAGUAbgBnAHQAaHR2Y3cAAAAGADIANQAwb3ZjdAAAACR0dmNuAAAADgBjAG8AbQBtAGUAbgB0dHZjdwAAAAYAMgA1ADBvdHJrAAAAXHB0cmsAAABUAFUAcwBlAHIAcwAvAHYAaQBjAGUAbgB0AC8ATQB1AHMAaQBjAC8AUwBlAHIAYQB0AG8AIABQAHIAdQBlAGIAYQBzAC8AUAByAGEAeQAuAG0AcAAzb3RyawAAAF5wdHJrAAAAVgBVAHMAZQByAHMALwB2AGkAYwBlAG4AdAAvAE0AdQBzAGkAYwAvAFMAZQByAGEAdABvACAAUAByAHUAZQBiAGEAcwAvAFAAcgBhAHkALgBhAGkAZgBmb3RyawAAAFxwdHJrAAAAVABVAHMAZQByAHMALwB2AGkAYwBlAG4AdAAvAE0AdQBzAGkAYwAvAFMAZQByAGEAdABvACAAUAByAHUAZQBiAGEAcwAvAFAAcgBhAHkALgBtADQAYW90cmsAAABecHRyawAAAFYAVQBzAGUAcgBzAC8AdgBpAGMAZQBuAHQALwBNAHUAcwBpAGMALwBTAGUAcgBhAHQAbwAgAFAAcgB1AGUAYgBhAHMALwBQAHIAYQB5AC4AZgBsAGEAY290cmsAAABccHRyawAAAFQAVQBzAGUAcgBzAC8AdgBpAGMAZQBuAHQALwBNAHUAcwBpAGMALwBTAGUAcgBhAHQAbwAgAFAAcgB1AGUAYgBhAHMALwBQAHIAYQB5AC4AdwBhAHY='

const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))

const VERSION = frame('vrsn', utf16be('2.0/Serato Scratch LIVE Database'))

const FULL = {
  pfil: 'Volumes/Disco/Música/Uno.mp3',
  tsng: 'Uno',
  tart: 'Artista',
  talb: 'Álbum',
  tgen: 'House',
  tbpm: '124.00',
  tkey: 'Am',
  tadd: '1700000000',
}

const PRAY = (ext: string, durationSec = 428.25) => ({
  path: `Users/vicent/Music/Serato Pruebas/Pray.${ext}`,
  title: 'Pray (W.I.P. In The Church Mix)',
  artist: 'Tina Cousins',
  album: 'Pray',
  genre: 'Electronic',
  bpm: '134.00',
  key: 'Ebm',
  addedAt: 1793688116,
  durationSec,
})

describe('parseSeratoLength', () => {
  it.each([
    ['06:01', 361],
    ['06:01.25', 361.25],
    ['1:02:03', 3723],
    ['7:08.3', 428.3],
  ])('reads %s as %s seconds', (text, seconds) => {
    expect(parseSeratoLength(text)).toBe(seconds)
  })

  it.each(['', '0', '00:00', 'abc', '1:2:3:4', '-1:00', '01:60x'])(
    'does not understand "%s"',
    (text) => {
      expect(parseSeratoLength(text)).toBeUndefined()
    },
  )
})

describe('parseSeratoDatabase', () => {
  it('reads each track with its path and the fields the tab shows, empty when Serato left one out', () => {
    const db = concat([VERSION, track(FULL), track({ pfil: 'Users/dj/Solo.wav' })])
    expect(parseSeratoDatabase(db)).toEqual([
      {
        path: 'Volumes/Disco/Música/Uno.mp3',
        title: 'Uno',
        artist: 'Artista',
        album: 'Álbum',
        genre: 'House',
        bpm: '124.00',
        key: 'Am',
        addedAt: 1700000000,
      },
      {
        path: 'Users/dj/Solo.wav',
        title: '',
        artist: '',
        album: '',
        genre: '',
        bpm: '',
        key: '',
        addedAt: null,
      },
    ])
  })

  it('reads the track length from tlen into durationSec', () => {
    const lengths = (tlen: string) =>
      parseSeratoDatabase(concat([VERSION, track({ pfil: 'a.mp3', tlen })]))[0].durationSec
    expect(lengths('06:01.25')).toBe(361.25)
    expect(lengths('06:01')).toBe(361)
    expect(lengths('1:02:03')).toBe(3723)
  })

  it('leaves durationSec undefined when tlen is missing, zero or not understood', () => {
    const lengths = (fields: Record<string, string>) =>
      parseSeratoDatabase(concat([VERSION, track({ pfil: 'a.mp3', ...fields })]))[0].durationSec
    expect(lengths({})).toBeUndefined()
    expect(lengths({ tlen: '00:00' })).toBeUndefined()
    expect(lengths({ tlen: 'soon' })).toBeUndefined()
    expect(lengths({ tlen: '6:xx' })).toBeUndefined()
  })

  const plays = (utpc: number[]) =>
    parseSeratoDatabase(
      concat([VERSION, track({ pfil: 'a.mp3' }, [frame('utpc', Uint8Array.from(utpc))])]),
    )[0]

  it('reads utpc as a big-endian u32, since decoding it as text would give a wrong play count', () => {
    expect(plays([0, 0, 1, 2]).playCount).toBe(258)
  })

  it('claims no play count for a track never played or one whose utpc cannot be read', () => {
    for (const read of [plays([0, 0, 0, 0]), plays([0, 7]), plays([0, 0, 0, 7, 0])]) {
      expect(read.path).toBe('a.mp3')
      expect(read).not.toHaveProperty('playCount')
    }
    expect(parseSeratoDatabase(concat([VERSION, track({ pfil: 'a.mp3' })]))[0]).not.toHaveProperty(
      'playCount',
    )
  })

  it('reads the database Serato DJ Pro 5 wrote', () => {
    expect(parseSeratoDatabase(bytes(DATABASE_V2))).toEqual(
      ['mp3', 'aiff', 'm4a', 'flac', 'wav'].map((ext) =>
        ext === 'mp3' ? { ...PRAY(ext, 428.33), playCount: 1 } : PRAY(ext),
      ),
    )
  })

  it('skips a tag it does not know inside a track and still reads the rest', () => {
    const unknown = frame('zzzz', Uint8Array.from([1, 2, 3]))
    const db = concat([VERSION, frame('ozzz', new Uint8Array(4)), track(FULL, [unknown])])
    expect(parseSeratoDatabase(db).map((t) => [t.path, t.key])).toEqual([[FULL.pfil, 'Am']])
  })

  it('keeps the whole tracks before a cut and never throws on truncated bytes', () => {
    const db = concat([VERSION, track(FULL), track({ pfil: 'Users/dj/Solo.wav' })])
    expect(parseSeratoDatabase(db.subarray(0, db.length - 3)).map((t) => t.path)).toEqual([
      FULL.pfil,
    ])
    const real = bytes(DATABASE_V2)
    for (let n = 0; n <= real.length; n += 13)
      expect(() => parseSeratoDatabase(real.subarray(0, n))).not.toThrow()
  })

  it('says when the bytes end inside a frame, so a half-written database is not read as the whole library', () => {
    const db = concat([VERSION, track(FULL), track({ pfil: 'Users/dj/Solo.wav' })])
    expect(seratoDatabaseTruncated(db)).toBe(false)
    expect(seratoDatabaseTruncated(db.subarray(0, db.length - 3))).toBe(true)
    expect(seratoDatabaseTruncated(concat([db, Uint8Array.from([0x6f, 0x74])]))).toBe(true)
    expect(seratoDatabaseTruncated(bytes(DATABASE_V2))).toBe(false)
  })

  it('ignores a track without a path, which Serato could not open either', () => {
    expect(parseSeratoDatabase(concat([VERSION, track({ tsng: 'Sin ruta' })]))).toEqual([])
  })
})

describe('parseSeratoCrate', () => {
  it('lists the crate tracks in the order the DJ arranged them', () => {
    expect(parseSeratoCrate(bytes(PRUEBAS_CRATE))).toEqual(
      ['mp3', 'aiff', 'm4a', 'flac', 'wav'].map(
        (ext) => `Users/vicent/Music/Serato Pruebas/Pray.${ext}`,
      ),
    )
  })

  it('reads the tracks before a cut or an unknown tag without throwing', () => {
    const crate = concat([
      frame('vrsn', utf16be('1.0/Serato ScratchLive Crate')),
      frame('otrk', concat([frame('zzzz', new Uint8Array(2)), frame('ptrk', utf16be('a.mp3'))])),
      frame('otrk', frame('ptrk', utf16be('b.mp3'))),
    ])
    expect(parseSeratoCrate(crate)).toEqual(['a.mp3', 'b.mp3'])
    expect(parseSeratoCrate(crate.subarray(0, crate.length - 1))).toEqual(['a.mp3'])
    const real = bytes(PRUEBAS_CRATE)
    for (let n = 0; n <= real.length; n += 5)
      expect(() => parseSeratoCrate(real.subarray(0, n))).not.toThrow()
  })
})

describe('crateTree', () => {
  it('nests a subcrate under its parent by the %% in its file name', () => {
    expect(crateTree(['A.crate', 'A%%B.crate', 'c.crate'])).toEqual([
      { id: 'A', name: 'A', children: [{ id: 'A%%B', name: 'B', children: [] }] },
      { id: 'c', name: 'c', children: [] },
    ])
  })

  it('sorts crates alphabetically ignoring case, as Serato lists them', () => {
    expect(crateTree(['c.crate', 'B.crate', 'a.crate', 'B%%z.crate']).map((n) => n.id)).toEqual([
      'a',
      'B',
      'c',
    ])
    expect(
      crateTree(['B.crate', 'B%%z.crate', 'B%%Y.crate'])[0].children.map((n) => n.name),
    ).toEqual(['Y', 'z'])
  })

  it('ignores files that are not crates', () => {
    expect(crateTree(['.DS_Store', 'A.crate'])).toEqual([{ id: 'A', name: 'A', children: [] }])
  })
})
