import { describe, expect, it } from 'vitest'
import { VERIFY_DETAIL_KEYS } from '../../shared/verification'
import { CELLS, type Cell, groupsOf, MATRIX_PROGRAMS, qualitySettings } from './cells'

const layer = (name: Cell['layer']) => CELLS.filter((cell) => cell.layer === name)

const CLASS_OF: Record<string, string> = {
  'aiff>wav': 'keep',
  'flac>mp3': 'toLossy',
  'mp3n>aiff': 'fromLossy',
}
const DESTS = ['folder', 'beside', 'overwrite', 'appleMusic', 'appleMusicCopy']
const PROGRAMS = [...MATRIX_PROGRAMS, 'music', 'all']
const STATES = ['closed', 'open', 'retry']
const CLASSES = ['keep', 'toLossy', 'fromLossy']
const toMusic = (dest: string) => dest.startsWith('appleMusic')

// The matrix is only worth its run time if a red cell today is the same cell tomorrow and
// the 182 combinations it claims are the ones it runs. These are fixed data, so the proof
// that they cover what the spec promises can be pure.
describe('the results matrix cells', () => {
  // A change made in Surco has to reach every library holding the track, and the bug that
  // started this layer was a rename only one program followed. Each edit is judged alone,
  // in place, with programs synced, left out of sync, and open.
  it('renames and retitles in place in layer R, with libraries synced, unsynced and open', () => {
    const r = layer('R')
    expect(r.every((cell) => cell.dest === 'overwrite' && cell.edit)).toBe(true)
    expect(r.some((cell) => cell.edit?.rename && cell.programs === 'all')).toBe(true)
    expect(r.some((cell) => cell.edit?.title && !cell.edit.rename)).toBe(true)
    expect(r.some((cell) => cell.edit?.rename && cell.programs !== 'all')).toBe(true)
    expect(r.some((cell) => cell.edit?.rename && cell.state === 'open')).toBe(true)
    expect(r.some((cell) => cell.edit?.rename && cell.programs === 'music')).toBe(true)
    expect(r.some((cell) => cell.edit?.rename && !cell.edit.keptBy)).toBe(true)
    expect(r.some((cell) => cell.edit?.rename && cell.edit.keptBy?.length)).toBe(true)
    expect(new Set(groupsOf(r).map((g) => g.cells.length))).toEqual(new Set([1]))
  })

  it('has 182 cells with unique ids', () => {
    expect(CELLS).toHaveLength(182)
    expect(new Set(CELLS.map((cell) => cell.id)).size).toBe(182)
    const counts = Object.fromEntries(
      (['C', 'D', 'Q', 'K', 'S', 'R', 'U'] as const).map((name) => [name, layer(name).length]),
    )
    expect(counts).toEqual({ C: 50, D: 35, Q: 44, K: 17, S: 27, R: 5, U: 4 })
    expect(layer('K').map((cell) => cell.id)).toEqual(
      Array.from({ length: 17 }, (_, i) => `K${String(i + 1).padStart(2, '0')}`),
    )
  })

  it('crosses every origin with every format in layer C', () => {
    const pairs = new Set(layer('C').map((cell) => `${cell.origin}>${cell.target}`))
    expect(pairs.size).toBe(50)
  })

  // «Actualizar» on a library copy rewrites it where the DJ programs hold it: a depth or a
  // rate fixed in Settings reaches it, and nothing else may change its audio. One cell per
  // promise, each on a copy in its own format: a depth pin, a rate pin, an MP3 that a rate
  // pin cannot touch, and a normalize left on in Settings.
  it('runs Update on a library copy in its own format, once per promise, in layer U', () => {
    const u = layer('U')
    expect(
      u.every((cell) => cell.update && cell.programs === 'all' && cell.state === 'closed'),
    ).toBe(true)
    expect(u.map((cell) => `${cell.quality} ${cell.origin}>${cell.target}`)).toEqual([
      'bits16 wav24>wav',
      'rate48 wav16>wav',
      'rate48 mp3n>mp3',
      'normalize flac>flac',
    ])
    expect(CELLS.filter((cell) => cell.update && cell.layer !== 'U')).toEqual([])
  })

  // A pair of factors that never meet is a bug the matrix cannot see: Traktor with a folder
  // destination, or Music with the program left open, would ship untested.
  it('covers every pair of values of any two D factors', () => {
    const rows = layer('D').map((cell) => {
      const conversion = CLASS_OF[`${cell.origin}>${cell.target}`]
      expect(conversion, `${cell.id} converts outside the three classes`).toBeDefined()
      return [cell.dest, cell.programs, cell.state, conversion]
    })
    const seen = new Set<string>()
    for (const row of rows)
      for (let i = 0; i < 4; i++)
        for (let j = i + 1; j < 4; j++) seen.add(`${i}=${row[i]}|${j}=${row[j]}`)
    const missing: string[] = []
    for (const dest of DESTS)
      for (const programs of PROGRAMS)
        for (const state of STATES)
          for (const conversion of CLASSES) {
            if (programs === 'music' && !toMusic(dest)) continue
            const row = [dest, programs, state, conversion]
            for (let i = 0; i < 4; i++)
              for (let j = i + 1; j < 4; j++) {
                const pair = `${i}=${row[i]}|${j}=${row[j]}`
                if (!seen.has(pair)) missing.push(pair)
              }
          }
    expect([...new Set(missing)]).toEqual([])
  })

  it('pins Traktor with a folder destination and beside it, so the matrix tells them apart', () => {
    const closedKeep = (dest: string) =>
      layer('D').find(
        (cell) =>
          cell.dest === dest &&
          cell.programs === 'traktor' &&
          cell.state === 'closed' &&
          CLASS_OF[`${cell.origin}>${cell.target}`] === 'keep',
      )
    expect(closedKeep('folder')).toBeDefined()
    expect(closedKeep('beside')).toBeDefined()
  })

  // Music with another destination is only meaningful as a track already in Music that a
  // rewrite in place renames without adding it there, which is what layer R checks.
  it('never sends FLAC to Music, and pairs Music with another destination only to rewrite in place', () => {
    for (const cell of CELLS) {
      if (toMusic(cell.dest)) expect(cell.target, cell.id).not.toBe('flac')
      if (cell.programs === 'music' && !toMusic(cell.dest))
        expect([cell.layer, cell.dest], cell.id).toEqual(['R', 'overwrite'])
    }
  })

  // The self-check sees every sabotage the matrix makes: none is left a blind spot.
  it('names a reachable detail key for every sabotage', () => {
    const sabotaged = layer('S')
    expect(sabotaged.every((cell) => cell.sabotage)).toBe(true)
    expect(CELLS.filter((cell) => cell.sabotage && cell.layer !== 'S')).toEqual([])
    expect(sabotaged.filter((cell) => cell.expectBroken)).toEqual([])
    expect(sabotaged).toHaveLength(27)
    for (const cell of sabotaged) {
      expect(VERIFY_DETAIL_KEYS, cell.id).toContain(cell.expectedKey)
      expect(cell.sabotage, cell.id).toBe(cell.expectedKey)
    }
    expect(new Set(sabotaged.map((cell) => cell.expectedKey)).size).toBe(27)
    for (const cell of sabotaged.filter((c) => c.expectedKey?.startsWith('music')))
      expect(toMusic(cell.dest), cell.id).toBe(true)
  })

  // The core runs in every `npm test`: a cell red for a bug already known would leave the
  // normal suite red until that bug is fixed, which hides every new red behind it. The
  // appleMusicCopy destination stays out of the core, though its cells run green.
  it('keeps 19 cells in the core and none expected broken', () => {
    const core = CELLS.filter((cell) => cell.core)
    expect(core).toHaveLength(19)
    for (const cell of core) {
      expect(cell.expectBroken, cell.id).toBeUndefined()
    }
    const sabotages = core.flatMap((cell) => (cell.sabotage ? [cell.sabotage] : []))
    expect(sabotages.sort()).toEqual(
      [
        'filePcmDiffers',
        'fileTagDiffers',
        'rekordboxStillOld',
        'engineSizeDiffers',
        'traktorStillOld',
        'musicDuplicate',
      ].sort(),
    )
    const coreDests = new Set(core.map((cell) => cell.dest))
    for (const dest of DESTS.filter((d) => d !== 'appleMusicCopy'))
      expect(coreDests.has(dest as Cell['dest']), dest).toBe(true)
    const conversions = core
      .filter((cell) => cell.layer === 'C')
      .map((cell) => `${cell.origin}>${cell.target}`)
    expect(conversions.sort()).toEqual(
      ['flac>aiff', 'aiff>wav', 'wav16>flac', 'mp3n>aiff', 'flac>mp3'].sort(),
    )
    for (const id of ['K04', 'K09', 'K10', 'K14', 'D12'])
      expect(core.map((cell) => cell.id)).toContain(id)
  })

  // One openSurco per batch is how a DJ uses it (one batch, one flush) and what keeps the
  // full matrix in minutes.
  it('runs layer C as five batches of ten', () => {
    const groups = groupsOf(layer('C'))
    expect(groups).toHaveLength(5)
    for (const group of groups) {
      expect(group.cells).toHaveLength(10)
      expect(new Set(group.cells.map((cell) => cell.target)).size).toBe(1)
    }
  })

  // A sabotage or a regression's own fixture (an NFD row, twin rows, a name already taken)
  // would leak into every other track of a shared batch and judge them on a library they
  // were not built for.
  it('runs every sabotaged and every regression cell on its own', () => {
    const groups = groupsOf(CELLS)
    for (const cell of CELLS.filter(
      (c) => c.sabotage || c.layer === 'K' || c.layer === 'R' || c.layer === 'U',
    )) {
      const group = groups.find((g) => g.cells.includes(cell))
      expect(group?.cells, cell.id).toEqual([cell])
    }
    expect(groups.flatMap((g) => g.cells)).toHaveLength(182)
    expect(new Set(groups.map((g) => g.key)).size).toBe(groups.length)
  })

  it('groups only cells that share how they are converted and where they go', () => {
    for (const group of groupsOf(CELLS)) {
      const shapes = new Set(
        group.cells.map((cell) =>
          JSON.stringify([
            cell.target,
            cell.dest,
            cell.programs,
            cell.state,
            cell.quality,
            cell.settings ?? null,
          ]),
        ),
      )
      expect(shapes.size, group.key).toBe(1)
    }
  })

  // Upconverting MP3 is off for every cell but the one that proves a kept MP3 is left
  // alone; a cell inheriting the user's default would test a different pipeline.
  it('keeps MP3 sources only in the cell that proves they are left alone', () => {
    for (const cell of CELLS) {
      const settings = { ...qualitySettings(cell.quality), ...cell.settings }
      expect(settings.keepMp3Sources, cell.id).toBe(cell.id === 'K13')
    }
  })

  // Twin rows are one file reached two ways, which the disk proves: since 31/10 (Bamio) both
  // follow the new file, since one left behind breaks once the original goes. Declaring a
  // refusal here would keep the cell red over the behaviour the app chose on purpose.
  it('expects the twin rows both moved, with nothing declared broken', () => {
    const twins = CELLS.find((cell) => cell.id === 'K08')
    expect(twins?.expectedKey).toBeUndefined()
    expect(twins?.expectBroken).toBeUndefined()
  })

  // With the setting on, the copy in the output folder becomes the only one: a loose track has
  // to lose its source both when it is converted and when it is only copied, and a track a DJ
  // program lists must not lose it, since the programs still play that file.
  it('removes the source of a loose track converted or copied to the output folder, never of a library track', () => {
    const removing = CELLS.filter((cell) => cell.settings?.removeSourceAfterOutput)
    expect(removing.every((cell) => cell.layer === 'K' && cell.dest === 'folder')).toBe(true)
    const loose = removing.filter((cell) => cell.loose)
    expect(loose.map((cell) => cell.origin === cell.target).sort()).toEqual([false, true])
    expect(removing.filter((cell) => !cell.loose)).toHaveLength(1)
    expect(CELLS.filter((cell) => cell.loose && !cell.settings?.removeSourceAfterOutput)).toEqual(
      [],
    )
  })

  it('turns each quality into the settings that change the samples', () => {
    expect(qualitySettings('source')).toEqual({ keepMp3Sources: false })
    expect(qualitySettings('rate48')).toEqual({ keepMp3Sources: false, outputSampleRate: '48000' })
    expect(qualitySettings('bits16')).toEqual({ keepMp3Sources: false, outputBitDepth: '16' })
    expect(qualitySettings('bits24')).toEqual({ keepMp3Sources: false, outputBitDepth: '24' })
    expect(qualitySettings('corrected')).toEqual({
      keepMp3Sources: false,
      outputBitDepth: 'corrected',
      outputSampleRate: 'corrected',
    })
    expect(qualitySettings('rate44')).toEqual({ keepMp3Sources: false, outputSampleRate: '44100' })
    expect(qualitySettings('normalize')).toEqual({
      keepMp3Sources: false,
      normalize: { mode: 'loudness', targetLufs: -14, truePeakDb: -1, peakDb: -1 },
    })
    expect(qualitySettings('bitsSource')).toEqual({
      keepMp3Sources: false,
      outputBitDepth: 'source',
    })
    expect(qualitySettings('trim')).toEqual({ keepMp3Sources: false })
  })

  // Every depth and rate a DJ can pick in Settings has to reach a library track too, and
  // each one only shows on the source it changes: a float and a padded 16-in-24 WAV are the
  // two that «24 bits» and «Corregida» treat differently from a plain 24-bit file.
  it('crosses seven quality settings with six origin and target pairs in layer Q, plus the source depth on a float and «Corregida» on a resampled recording', () => {
    const shapes = layer('Q').map((cell) => `${cell.quality} ${cell.origin}>${cell.target}`)
    expect(new Set(shapes).size).toBe(44)
    expect(new Set(layer('Q').map((cell) => cell.quality))).toEqual(
      new Set([
        'rate48',
        'rate44',
        'bits16',
        'bits24',
        'bitsSource',
        'corrected',
        'normalize',
        'trim',
      ]),
    )
    for (const cell of layer('Q')) {
      expect([
        'wav24>aiff',
        'wav24>wav',
        'flac>flac',
        'mp3n>wav',
        'wav32f>wav',
        'wav16in24>wav',
        'wav96up>wav',
      ]).toContain(`${cell.origin}>${cell.target}`)
      expect(cell.quality).not.toBe('source')
    }
  })

  it('names every cell in Spanish without an em dash or an explanatory colon', () => {
    for (const cell of CELLS) {
      expect(cell.name, cell.id).not.toMatch(/[—:]/)
      expect(cell.name.length, cell.id).toBeGreaterThan(0)
    }
    expect(new Set(CELLS.map((cell) => cell.name)).size).toBe(182)
  })
})
