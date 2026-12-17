import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { PairMeasure } from './duplicateReplace'
import { parseVirtualdjDatabase } from './virtualdjDatabase'
import { replaceVirtualdjDuplicates } from './virtualdjDuplicates'
import { readVirtualdjLibrary, virtualdjLibraryRoots, virtualdjPlaylist } from './virtualdjLibrary'

const fixture = join(__dirname, 'virtualdjFixtures')
const FIXTURE_XML = readFileSync(join(fixture, 'database.xml'), 'utf8')
const FROM = '/Music/Serato Pruebas/Pray.mp3'
const WAV = '/Music/VirtualDJ Pruebas/Pray.wav'

function songBlock(xml: string, path: string): string {
  const at = xml.indexOf(`<Song FilePath="${path}"`)
  return xml.slice(at, xml.indexOf('</Song>', at))
}

function library() {
  const base = mkdtempSync(join(tmpdir(), 'surco-vdj-duplicates-'))
  const dir = join(base, 'VirtualDJ')
  cpSync(fixture, dir, { recursive: true })
  const volumes = join(base, 'Volumes')
  mkdirSync(volumes)
  const kept = join(base, 'Pray.aiff')
  writeFileSync(kept, 'aiffdata')
  let open = false
  const roots = () => virtualdjLibraryRoots(dir, volumes)
  const deps = {
    backupDir: join(base, 'virtualdj-backups'),
    roots,
    virtualdjOpen: vi.fn(async () => open),
  }
  const database = () => readFileSync(join(dir, 'database.xml'), 'utf8')
  const list = (id: string) =>
    virtualdjPlaylist(readVirtualdjLibrary(roots()), id).map((entry) => entry.path)
  return {
    base,
    dir,
    volumes,
    kept,
    deps,
    database,
    list,
    setOpen: (v: boolean) => {
      open = v
    },
  }
}

describe('replaceVirtualdjDuplicates', () => {
  it('moves the removed copy’s song, cues and all, to the kept file VirtualDJ never had, and its list rows with it', async () => {
    const lib = library()
    const before = songBlock(FIXTURE_XML, FROM)
    expect(await replaceVirtualdjDuplicates([{ from: FROM, to: lib.kept }], lib.deps)).toEqual([
      { written: true, outcome: 'repointed' },
    ])
    const xml = lib.database()
    expect(xml).not.toContain(`FilePath="${FROM}"`)
    expect(songBlock(xml, lib.kept)).toBe(
      before
        .replace(`FilePath="${FROM}" FileSize="17138984"`, `FilePath="${lib.kept}" FileSize="8"`)
        .replace(' Bitrate="320"', ''),
    )
    expect(lib.list('Surco prueba')[0]).toBe(lib.kept)
    expect(lib.list('Carpeta/Dentro')).toContain(lib.kept)
    expect(lib.list('Carpeta/Dentro')).not.toContain(FROM)
  })

  it('gives the moved song the kept file’s bitrate and keeps its length, as a conversion move does without a decoded length', async () => {
    const lib = library()
    const audioOf = vi.fn(async () => ({ bitrateKbps: 1411 }))
    await replaceVirtualdjDuplicates([{ from: FROM, to: lib.kept }], { ...lib.deps, audioOf })
    expect(audioOf).toHaveBeenCalledWith(lib.kept)
    const infos = songBlock(lib.database(), lib.kept).split('\r\n')[2]
    expect(infos).toBe(
      songBlock(FIXTURE_XML, FROM).split('\r\n')[2].replace('Bitrate="320"', 'Bitrate="1411"'),
    )
  })

  it('drops the removed copy’s bitrate when the kept file’s cannot be told, so VirtualDJ reads it again', async () => {
    const lib = library()
    await replaceVirtualdjDuplicates([{ from: FROM, to: lib.kept }], {
      ...lib.deps,
      audioOf: async () => ({}),
    })
    const infos = songBlock(lib.database(), lib.kept).split('\r\n')[2]
    expect(infos).toBe(songBlock(FIXTURE_XML, FROM).split('\r\n')[2].replace(' Bitrate="320"', ''))
  })

  it('drops the removed copy’s song when the kept file has its own, and its list rows go to the kept copy', async () => {
    const lib = library()
    const withKept = FIXTURE_XML.replace(`FilePath="${WAV}"`, `FilePath="${lib.kept}"`)
    writeFileSync(join(lib.dir, 'database.xml'), withKept)
    expect(await replaceVirtualdjDuplicates([{ from: FROM, to: lib.kept }], lib.deps)).toEqual([
      { written: true, outcome: 'replaced' },
    ])
    const xml = lib.database()
    const start = withKept.indexOf(`<Song FilePath="${FROM}"`)
    const block = withKept.slice(
      withKept.lastIndexOf('\r\n', start) + 2,
      withKept.indexOf('\r\n', withKept.indexOf('</Song>', start)) + 2,
    )
    expect(block.trimEnd().endsWith('</Song>')).toBe(true)
    expect(xml).toBe(withKept.replace(block, ''))
    expect(parseVirtualdjDatabase(xml)).toHaveLength(parseVirtualdjDatabase(withKept).length - 1)
    expect(lib.list('Surco prueba')[0]).toBe(lib.kept)
  })

  it('drops the removed copy’s row from a list that already holds the kept copy, so the list never shows the track twice', async () => {
    const lib = library()
    writeFileSync(
      join(lib.dir, 'database.xml'),
      FIXTURE_XML.replace(`FilePath="${WAV}"`, `FilePath="${lib.kept}"`),
    )
    const file = join(lib.dir, 'MyLists', 'Surco prueba.vdjfolder')
    writeFileSync(
      file,
      readFileSync(file, 'utf8').replaceAll(`path="${WAV}"`, `path="${lib.kept}"`),
    )
    const others = lib.list('Surco prueba').filter((p) => p !== FROM && p !== lib.kept)
    expect(await replaceVirtualdjDuplicates([{ from: FROM, to: lib.kept }], lib.deps)).toEqual([
      { written: true, outcome: 'replaced' },
    ])
    expect(lib.list('Surco prueba').filter((p) => p === lib.kept)).toHaveLength(1)
    expect(lib.list('Surco prueba')).not.toContain(FROM)
    expect(lib.list('Surco prueba').filter((p) => p !== lib.kept)).toEqual(others)
    expect(lib.list('Carpeta/Dentro')).toEqual([lib.kept])
  })

  it('leaves VirtualDJ as it is while it is open, so the removed file stays for it', async () => {
    const lib = library()
    lib.setOpen(true)
    expect(await replaceVirtualdjDuplicates([{ from: FROM, to: lib.kept }], lib.deps)).toEqual([
      { written: false, reason: 'virtualdj-running' },
    ])
    expect(lib.database()).toBe(FIXTURE_XML)
  })

  it('says it never had a copy VirtualDJ does not know, and writes nothing', async () => {
    const lib = library()
    expect(
      await replaceVirtualdjDuplicates([{ from: '/Music/Other.mp3', to: lib.kept }], lib.deps),
    ).toEqual([{ written: false, reason: 'no-match' }])
    expect(lib.database()).toBe(FIXTURE_XML)
  })

  it('refuses to move a song onto a kept copy on another disk, leaving the song and its rows', async () => {
    const lib = library()
    const volume = join(lib.volumes, 'Public')
    mkdirSync(join(volume, 'VirtualDJ'), { recursive: true })
    writeFileSync(
      join(volume, 'VirtualDJ', 'database.xml'),
      '<?xml version="1.0" encoding="UTF-8"?>\r\n<VirtualDJ_Database Version="2026">\r\n</VirtualDJ_Database>\r\n',
    )
    const elsewhere = join(volume, 'Pray.aiff')
    writeFileSync(elsewhere, 'abcd')
    expect(await replaceVirtualdjDuplicates([{ from: FROM, to: elsewhere }], lib.deps)).toEqual([
      { written: false, reason: 'other-volume' },
    ])
    expect(lib.database()).toBe(FIXTURE_XML)
    expect(lib.list('Surco prueba')[0]).toBe(FROM)
  })
})

// The kept copy can be another download, rip or master: a lone removed copy's song moves onto
// it the way a Replace moves it, by the measured shift, with VirtualDJ scanning it again when no
// measure vouches for the same audio.
describe('replaceVirtualdjDuplicates moving a lone removed copy by its measure', () => {
  const CUE = (xml: string) => xml.match(/<Poi Name="Surco" Pos="([^"]*)"/)?.[1]
  const SCAN = (xml: string) => xml.match(/<Scan [^>]*Phase="([^"]*)"/)?.[1]
  const measured = (shift: PairMeasure['shift']) =>
    vi.fn(
      async (): Promise<PairMeasure> => ({
        shift,
        replaceAudio: { oldShiftMs: 0, newShiftMs: 0, sampleRateHz: 44100 },
      }),
    )

  // The cue the DJ set at 29.97 s sounds 120 ms later on the kept file, and so does the beat the
  // scan's phase names: both follow it, and the scan stays, as a Replace keeps it.
  it('shifts the cues and the phase by a measured move', async () => {
    const lib = library()
    const measure = measured({ moved: 120 })
    expect(
      await replaceVirtualdjDuplicates([{ from: FROM, to: lib.kept, measure }], lib.deps),
    ).toEqual([{ written: true, outcome: 'repointed' }])
    const song = songBlock(lib.database(), lib.kept)
    expect(CUE(song)).toBe('30.093878')
    expect(SCAN(song)).toBe('57.679456')
    expect(measure).toHaveBeenCalledTimes(1)
  })

  // Another master measured on its envelope: its beats are not the old file's, so VirtualDJ
  // scans it again, and the cues still follow the shift.
  it('shifts the cues of another master and has VirtualDJ scan it again', async () => {
    const lib = library()
    await replaceVirtualdjDuplicates(
      [{ from: FROM, to: lib.kept, measure: measured({ moved: -300, master: 'other' }) }],
      lib.deps,
    )
    const song = songBlock(lib.database(), lib.kept)
    expect(CUE(song)).toBe('29.673878')
    expect(song).not.toContain('<Scan ')
  })

  // The same audio at the same spot: the song moves exactly as it always did.
  it('keeps the scan and the cues of the same audio with no shift', async () => {
    const blind = library()
    await replaceVirtualdjDuplicates([{ from: FROM, to: blind.kept }], blind.deps)
    const lib = library()
    await replaceVirtualdjDuplicates(
      [{ from: FROM, to: lib.kept, measure: measured({ moved: 0 }) }],
      lib.deps,
    )
    expect(songBlock(lib.database(), lib.kept)).toBe(
      songBlock(blind.database(), blind.kept).replaceAll(blind.kept, lib.kept),
    )
  })

  // No measure vouches for anything: the song still moves, no cue moves, VirtualDJ scans again.
  it('moves the song with no cue moved and has VirtualDJ scan it again when nothing matched', async () => {
    const lib = library()
    expect(
      await replaceVirtualdjDuplicates(
        [{ from: FROM, to: lib.kept, measure: measured({ unmoved: 'noMatch' }) }],
        lib.deps,
      ),
    ).toEqual([{ written: true, outcome: 'repointed' }])
    const song = songBlock(lib.database(), lib.kept)
    expect(CUE(song)).toBe('29.973878')
    expect(song).not.toContain('<Scan ')
  })

  // VirtualDJ shows the song's length from its database: the kept file's own, counted in
  // samples, as a Replace writes it.
  it('writes the kept file’s length from its counted samples', async () => {
    const lib = library()
    const measure = vi.fn(
      async (): Promise<PairMeasure> => ({
        shift: { moved: 120 },
        replaceAudio: {
          oldShiftMs: 0,
          newShiftMs: 0,
          sampleRateHz: 44100,
          sampleCount: 44100 * 400,
        },
      }),
    )
    await replaceVirtualdjDuplicates([{ from: FROM, to: lib.kept, measure }], lib.deps)
    const song = songBlock(lib.database(), lib.kept)
    expect(song).toContain('SongLength="400.0"')
    expect(song).not.toContain('Point="realEnd"')
  })

  // A length VirtualDJ cannot hold leaves the song where it was, as a Replace refuses it.
  it('refuses a kept file whose length cannot be written', async () => {
    const lib = library()
    expect(
      await replaceVirtualdjDuplicates(
        [{ from: FROM, to: lib.kept, measure: measured({ moved: 120 }) }],
        { ...lib.deps, lengthOf: async () => Number.POSITIVE_INFINITY },
      ),
    ).toEqual([{ written: false, reason: 'unwritable' }])
    expect(lib.database()).toBe(FIXTURE_XML)
  })

  // A shifted cue past the kept file's end would sit on nothing, as a Replace drops it.
  it('drops a cue the shift puts past the kept file’s end', async () => {
    const lib = library()
    await replaceVirtualdjDuplicates(
      [{ from: FROM, to: lib.kept, measure: measured({ moved: 120 }) }],
      { ...lib.deps, lengthOf: async () => 200 },
    )
    const song = songBlock(lib.database(), lib.kept)
    expect(song).toContain('Name="6"')
    expect(song).not.toContain('Name="7"')
  })

  // Decoding costs seconds: only a song VirtualDJ actually moves onto the kept file takes it.
  it('measures nothing when both copies are in the library or the removed one is not', async () => {
    const lib = library()
    writeFileSync(
      join(lib.dir, 'database.xml'),
      FIXTURE_XML.replace(`FilePath="${WAV}"`, `FilePath="${lib.kept}"`),
    )
    const measure = measured({ moved: 0 })
    await replaceVirtualdjDuplicates(
      [
        { from: FROM, to: lib.kept, measure },
        { from: '/Music/Other.mp3', to: lib.kept, measure },
      ],
      lib.deps,
    )
    expect(measure).not.toHaveBeenCalled()
  })

  // A copy only a list names has no song, so no cue, to move by a measure.
  it('measures nothing for a copy only a list names', async () => {
    const lib = library()
    const listed = '/Music/Serato Pruebas/Listed only.mp3'
    const file = join(lib.dir, 'MyLists', 'Surco prueba.vdjfolder')
    writeFileSync(file, readFileSync(file, 'utf8').replace(`path="${FROM}"`, `path="${listed}"`))
    const measure = measured({ moved: 120 })
    expect(
      await replaceVirtualdjDuplicates([{ from: listed, to: lib.kept, measure }], lib.deps),
    ).toEqual([{ written: true, outcome: 'repointed' }])
    expect(measure).not.toHaveBeenCalled()
  })

  // The decode runs between the read and the write: VirtualDJ opened meanwhile would write its
  // own database back over this one on quit.
  it('writes nothing when VirtualDJ opens while the pair is measured', async () => {
    const lib = library()
    const measure = vi.fn(async (): Promise<PairMeasure> => {
      lib.setOpen(true)
      return { shift: { moved: 120 }, replaceAudio: { oldShiftMs: 0, newShiftMs: 0 } }
    })
    expect(
      await replaceVirtualdjDuplicates([{ from: FROM, to: lib.kept, measure }], lib.deps),
    ).toEqual([{ written: false, reason: 'virtualdj-running' }])
    expect(measure).toHaveBeenCalled()
    expect(lib.database()).toBe(FIXTURE_XML)
  })
})
