import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, describe, expect, it } from 'vitest'
import { anlzFile, pqtzSection, section, u32 } from '../../main/anlzFixture'
import { REKORDBOX_BEAT_AFTER_RISE_MS } from '../../main/beatGrid'
import { FILE_TYPES, openRekordboxDb } from '../../main/rekordboxDb'
import { makeRekordbox } from '../rekordboxFixture'
import { wordsOf } from './bandWords'
import {
  addReading,
  diskProbe,
  emptyTally,
  type PathProbe,
  parseCorpusArgs,
  refusalOf,
  reportOf,
  sampleIds,
  type TrackReading,
} from './corpus'
import { programGridOf } from './programGrid'
import type { Recipe } from './recipe'
import { synthTrack } from './synth'

const DESKTOP = resolve(__dirname, '../../..')
const SCRIPT = join(DESKTOP, 'scripts', 'measure-grid-cues.mjs')
const run = promisify(execFile)

const made: string[] = []
const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'surco-corpus-'))
  made.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

// The report is lines of «label  count» under unindented section titles; reading it back by
// section keeps a count from being taken from another section that shares its label.
function countsOf(report: string): Map<string, number> {
  const counts = new Map<string, number>()
  let heading = ''
  for (const line of report.split('\n')) {
    const item = /^ {2}(.+?) {2,}(\d+)\b/.exec(line)
    if (item) counts.set(`${heading} > ${item[1].trim()}`, Number(item[2]))
    else if (line.trim() !== '' && !line.startsWith(' ')) heading = line.trim()
  }
  return counts
}

describe('parseCorpusArgs', () => {
  it('asks for a copy of the database and of the analysis folder, the two things it reads', () => {
    expect(parseCorpusArgs([]).kind).toBe('error')
    expect(parseCorpusArgs(['--db', 'a/master.db']).kind).toBe('error')
    expect(parseCorpusArgs(['--share', 'a/share']).kind).toBe('error')
  })

  it('reads one track at a time by default, since the collection may live on a NAS', () => {
    const parsed = parseCorpusArgs(['--db', 'c/master.db', '--share', 'c/share'])
    expect(parsed).toEqual({
      kind: 'run',
      options: { db: 'c/master.db', share: 'c/share', seed: 1, concurrency: 1 },
    })
  })

  it('takes a limit, a seeded sample, a concurrency and a report file', () => {
    const parsed = parseCorpusArgs([
      '--db',
      'c/master.db',
      '--share',
      'c/share',
      '--limit',
      '20',
      '--sample',
      '200',
      '--seed',
      '7',
      '--concurrency',
      '2',
      '--out',
      'r.txt',
    ])
    expect(parsed).toEqual({
      kind: 'run',
      options: {
        db: 'c/master.db',
        share: 'c/share',
        limit: 20,
        sample: 200,
        seed: 7,
        concurrency: 2,
        out: 'r.txt',
      },
    })
  })

  // A playlist is chosen by its name, and a name says what the DJ plays: the script never
  // takes one.
  it('refuses a playlist and any option it does not know', () => {
    expect(parseCorpusArgs(['--db', 'd', '--share', 's', '--playlist', '3']).kind).toBe('error')
    expect(parseCorpusArgs(['--db', 'd', '--share', 's', '--playlist-index', '3']).kind).toBe(
      'error',
    )
    expect(parseCorpusArgs(['--db', 'd', '--share', 's', '--verbose']).kind).toBe('error')
  })

  it('refuses a count that is not a whole number above zero', () => {
    for (const bad of ['0', '-3', '2.5', 'x', ''])
      expect(parseCorpusArgs(['--db', 'd', '--share', 's', '--limit', bad]).kind).toBe('error')
    expect(parseCorpusArgs(['--db', 'd', '--share', 's', '--concurrency']).kind).toBe('error')
  })

  it('answers --help before anything else', () => {
    expect(parseCorpusArgs(['--help']).kind).toBe('help')
    expect(parseCorpusArgs(['--db', 'd', '-h']).kind).toBe('help')
  })
})

describe('refusalOf', () => {
  const copyIn = (dir: string) => {
    mkdirSync(join(dir, 'copy', 'share'), { recursive: true })
    writeFileSync(join(dir, 'copy', 'master.db'), 'copy')
    return { db: join(dir, 'copy', 'master.db'), share: join(dir, 'copy', 'share') }
  }
  const probeOf = (home: string, touched: string[] = []): PathProbe => ({
    home,
    realpath: (p) => {
      touched.push(p)
      return diskProbe.realpath(p)
    },
    exists: (p) => {
      touched.push(p)
      return diskProbe.exists(p)
    },
    list: (p) => {
      touched.push(p)
      return diskProbe.list(p)
    },
  })

  it('accepts a copy outside the home Library', () => {
    const dir = scratch()
    const paths = copyIn(dir)
    expect(refusalOf({ ...paths, seed: 1, concurrency: 1 }, probeOf(join(dir, 'home')))).toBeNull()
  })

  // The live database is the DJ's working tool: a path under the home Library is refused on its
  // spelling alone, before anything there is looked at, and the message says how to copy it.
  it('refuses a database under the home Library without touching it', () => {
    const dir = scratch()
    const home = join(dir, 'home')
    const touched: string[] = []
    const refusal = refusalOf(
      {
        db: join(home, 'Library', 'Pioneer', 'rekordbox', 'master.db'),
        share: copyIn(dir).share,
        seed: 1,
        concurrency: 1,
      },
      probeOf(home, touched),
    )
    expect(refusal).toMatch(/copia/)
    expect(refusal).toMatch(/cp -c/)
    expect(touched.filter((p) => p.startsWith(join(home, 'Library')))).toEqual([])
  })

  // The Mac's disk ignores case, so ~/library names the same folder as ~/Library.
  it.runIf(process.platform === 'darwin')(
    'refuses the home Library spelled in another case, without touching it',
    () => {
      const dir = scratch()
      const home = join(dir, 'home')
      const touched: string[] = []
      const paths = copyIn(dir)
      const lower = join(home, 'library', 'pioneer', 'rekordbox')
      expect(
        refusalOf(
          { ...paths, db: join(lower, 'master.db'), seed: 1, concurrency: 1 },
          probeOf(home, touched),
        ),
      ).toMatch(/cp -c/)
      expect(
        refusalOf(
          { ...paths, seed: 1, concurrency: 1, out: join(lower, 'report.txt') },
          probeOf(home, touched),
        ),
      ).toMatch(/Library/)
      expect(touched.filter((p) => p.toLowerCase().startsWith(join(home, 'library')))).toEqual([])
    },
  )

  it('refuses a link that leads into the home Library', () => {
    const dir = scratch()
    const home = join(dir, 'home')
    const live = join(home, 'Library', 'Pioneer', 'rekordbox')
    mkdirSync(live, { recursive: true })
    writeFileSync(join(live, 'master.db'), 'live')
    mkdirSync(join(dir, 'looks-like-a-copy'))
    symlinkSync(join(live, 'master.db'), join(dir, 'looks-like-a-copy', 'master.db'))
    const refusal = refusalOf(
      {
        db: join(dir, 'looks-like-a-copy', 'master.db'),
        share: copyIn(dir).share,
        seed: 1,
        concurrency: 1,
      },
      probeOf(home),
    )
    expect(refusal).toMatch(/copia/)
  })

  // rekordbox keeps its backups beside the live database; a master.db with them is the live one
  // even when it lives outside the Library, as on a moved collection.
  it('refuses a database that sits beside rekordbox’s own files', () => {
    const dir = scratch()
    const paths = copyIn(dir)
    writeFileSync(join(dir, 'copy', 'master.backup.db'), 'backup')
    expect(refusalOf({ ...paths, seed: 1, concurrency: 1 }, probeOf(join(dir, 'home')))).toMatch(
      /copia/,
    )
  })

  it('refuses an analysis folder under the home Library', () => {
    const dir = scratch()
    const home = join(dir, 'home')
    const refusal = refusalOf(
      {
        db: copyIn(dir).db,
        share: join(home, 'Library', 'Pioneer', 'rekordbox', 'share'),
        seed: 1,
        concurrency: 1,
      },
      probeOf(home),
    )
    expect(refusal).toMatch(/cp -Rc/)
  })

  // The report is the only thing the script writes: never over a file that is there, and never
  // into the Library.
  it('refuses a report file that already exists or that would land in the home Library', () => {
    const dir = scratch()
    const home = join(dir, 'home')
    const paths = copyIn(dir)
    const there = join(dir, 'report.txt')
    writeFileSync(there, 'old')
    expect(refusalOf({ ...paths, seed: 1, concurrency: 1, out: there }, probeOf(home))).toMatch(
      /existe/,
    )
    expect(
      refusalOf(
        { ...paths, seed: 1, concurrency: 1, out: join(home, 'Library', 'r.txt') },
        probeOf(home),
      ),
    ).toMatch(/Library/)
    expect(
      refusalOf({ ...paths, seed: 1, concurrency: 1, out: join(dir, 'new.txt') }, probeOf(home)),
    ).toBeNull()
  })
})

describe('sampleIds', () => {
  const ids = Array.from({ length: 50 }, (_, i) => String(i + 1))

  it('keeps the whole collection in its own order with no sample', () => {
    expect(sampleIds(['3', '1', '2'], { seed: 1 })).toEqual(['1', '2', '3'])
    expect(sampleIds(ids, { seed: 1, limit: 3 })).toEqual(['1', '10', '11'])
  })

  // Two passes over the same copy must read the same tracks, or a change in the figures cannot
  // be told from a change in the sample.
  it('draws the same sample for the same seed and another for another seed', () => {
    const a = sampleIds(ids, { seed: 4, sample: 10 })
    expect(a).toHaveLength(10)
    expect(new Set(a).size).toBe(10)
    expect(sampleIds([...ids].reverse(), { seed: 4, sample: 10 })).toEqual(a)
    expect(sampleIds(ids, { seed: 5, sample: 10 })).not.toEqual(a)
    expect(sampleIds(ids, { seed: 4, sample: 10, limit: 2 })).toEqual(a.slice(0, 2))
  })
})

describe('reportOf', () => {
  const cues = (n: Partial<Record<string, number>>) => ({
    total: 0,
    inSilence: 0,
    outside: 0,
    offGrid: 0,
    offDownbeat: 0,
    ...n,
  })

  it('counts each track once under each heading, and a failure only by its kind', () => {
    const tally = emptyTally('público')
    const readings: TrackReading[] = [
      {
        locked: true,
        grid: {
          before: 'fine',
          outcome: 'untouched',
          moveP90Ms: null,
          otherTempo: false,
          secondPassMoves: null,
        },
        cues: cues({ total: 4, inSilence: 1, offGrid: 1 }),
        auto: { kind: 'marked', added: cues({ total: 3, offDownbeat: 1 }), changed: 1 },
        own: { kind: 'measured', tempoDiffBpm: 0.01, p90Ms: 3, barRight: true, sure: false },
      },
      {
        locked: false,
        grid: {
          before: 'shifted',
          outcome: 'saved',
          moveP90Ms: 30,
          otherTempo: false,
          secondPassMoves: true,
        },
        cues: cues({ total: 2, offDownbeat: 2 }),
        auto: { kind: 'noWave' },
      },
      { locked: false, failed: 'noFile' },
      { locked: true, failed: 'audio' },
    ]
    for (const r of readings) addReading(tally, r)
    const counts = countsOf(reportOf(tally, 6).join('\n'))
    expect(counts.get('Pistas > en la copia')).toBe(6)
    expect(counts.get('Pistas > medidas')).toBe(2)
    expect(counts.get('Pistas > sin fichero de audio')).toBe(1)
    expect(counts.get('Pistas > fallo al oír el audio')).toBe(1)
    expect(counts.get('Pistas > con la rejilla bloqueada por el DJ')).toBe(2)
    expect(counts.get('Rejilla antes de Auto > bien')).toBe(1)
    expect(counts.get('Rejilla antes de Auto > desplazada')).toBe(1)
    expect(counts.get('Qué haría Auto > la deja como está')).toBe(1)
    expect(counts.get('Qué haría Auto > la guarda')).toBe(1)
    expect(counts.get('Cuánto movería Auto la rejilla > de 20 a 50 ms')).toBe(1)
    expect(counts.get('Segunda pasada de Auto tras guardar > la vuelve a mover')).toBe(1)
    expect(counts.get('Cues que ya tiene la pista > en total')).toBe(6)
    expect(counts.get('Cues que ya tiene la pista > donde no suena nada')).toBe(1)
    expect(counts.get('Cues que ya tiene la pista > fuera del 1 del compás')).toBe(2)
    expect(counts.get('Auto marcar > sin onda de rekordbox')).toBe(1)
    expect(counts.get('Auto marcar > cues que añadiría')).toBe(3)
    expect(counts.get('Auto marcar > de ellos fuera del 1 del compás')).toBe(1)
    expect(counts.get('Auto marcar > cues de la pista que movería o quitaría')).toBe(1)
    expect(counts.get('Rejilla propia frente a la bloqueada > el 1 coincide')).toBe(1)
  })

  it('prints the share of each count over its heading with a decimal comma', () => {
    const tally = emptyTally('público')
    for (const before of ['fine', 'fine', 'tempo'] as const)
      addReading(tally, {
        locked: false,
        grid: {
          before,
          outcome: 'untouched',
          moveP90Ms: null,
          otherTempo: false,
          secondPassMoves: null,
        },
        cues: cues({}),
        auto: { kind: 'none' },
      })
    const report = reportOf(tally, 3).join('\n')
    expect(report).toMatch(/^ {2}bien +2 +66,7 %$/m)
    expect(report).not.toMatch(/—/)
  })
})

// Two tracks a DJ could have: one whose grid he locked and left exact, with a cue in the silence
// before the music, and one whose grid sits 30 ms late, with a cue on the second beat and a
// memory cue off the grid. Their names, folders and artists are planted so that any of them
// reaching the output is caught.
const PLANTED = ['PLANTEDTITLEQX', 'PLANTEDARTISTQX', 'PLANTEDFOLDERQX', 'PLANTEDFILEQX']

const recipeOf = (id: string, programGrid: Recipe['programGrid']): Recipe => ({
  id,
  bpm: 124,
  firstBeatMs: 0,
  leadSilenceMs: 1500,
  sections: [
    { kind: 'kicks', bars: 8 },
    { kind: 'drop', bars: 16 },
    { kind: 'outro', bars: 8 },
  ],
  programGrid,
  expect: { before: 'fine', outcome: 'untouched' },
})

function wavOf(pcm: Float32Array, rate: number): Buffer {
  const data = Buffer.alloc(pcm.length * 2)
  for (let i = 0; i < pcm.length; i++)
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, pcm[i])) * 32767), i * 2)
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + data.length, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(rate, 24)
  header.writeUInt32LE(rate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(data.length, 40)
  return Buffer.concat([header, data])
}

function pwv5Of(words: Uint16Array): Buffer {
  const body = Buffer.alloc(words.length * 2)
  for (const [i, w] of words.entries()) body.writeUInt16BE(w, i * 2)
  return section('PWV5', Buffer.concat([u32(2), u32(words.length), u32(0x00960305)]), body)
}

function collectionOf(dir: string) {
  const music = join(dir, `music ${PLANTED[2]}`)
  const share = join(dir, 'copy', 'share')
  mkdirSync(music, { recursive: true })
  const tracks = [
    { id: '11', recipe: recipeOf('locked', { kind: 'exact' }), analysed: 233 },
    { id: '12', recipe: recipeOf('late', { kind: 'shifted', ms: 30 }), analysed: 105 },
  ].map(({ id, recipe, analysed }) => {
    const synth = synthTrack(recipe)
    const path = join(music, `${PLANTED[3]} ${id}.wav`)
    writeFileSync(path, wavOf(synth.pcm, synth.sampleRate))
    // The program's grid runs back into the lead silence from a beat 2; pqtzSection numbers the
    // beats 1 to 4 from its first, so the grid is cut to start on a 1.
    const program = programGridOf(synth.truth, recipe.programGrid, recipe.bpm).beats
    const beats = program
      .slice(program.findIndex((b) => b.beat === 1))
      .map((b) => Math.round(b.ms + REKORDBOX_BEAT_AFTER_RISE_MS))
    const anlz = `/PIONEER/USBANLZ/${id}/0/ANLZ0000.DAT`
    mkdirSync(join(share, 'PIONEER', 'USBANLZ', id, '0'), { recursive: true })
    writeFileSync(join(share, `.${anlz}`), anlzFile(pqtzSection(beats, recipe.bpm)))
    writeFileSync(
      join(share, `.${anlz.replace(/\.DAT$/, '.EXT')}`),
      anlzFile(pwv5Of(wordsOf(synth.pcm, synth.sampleRate))),
    )
    return { id, path, anlz, analysed, beats, durationMs: synth.truth.durationMs }
  })
  const db = makeRekordbox(
    join(dir, 'copy'),
    tracks.map((t) => ({
      id: t.id,
      path: t.path,
      title: `${PLANTED[0]} ${t.id}`,
      artist: PLANTED[1],
      fileType: FILE_TYPES.wav,
      analysisDataPath: t.anlz,
      analysed: t.analysed,
    })),
  )
  const write = openRekordboxDb(db)
  if (!write) throw new Error('fixture database did not open')
  write.exec('ALTER TABLE djmdCue ADD COLUMN ColorTableIndex INTEGER')
  const cue = write.prepare(
    `INSERT INTO djmdCue (ID, ContentID, InMsec, OutMsec, Kind, rb_local_deleted)
     VALUES (?, ?, ?, -1, ?, 0)`,
  )
  for (const t of tracks)
    write
      .prepare('UPDATE djmdContent SET Length = ?, SampleRate = 44100 WHERE ID = ?')
      .run(Math.round(t.durationMs / 1000), t.id)
  const [locked, late] = tracks
  cue.run('c1', locked.id, 300, 1)
  cue.run('c2', late.id, late.beats[33], 2)
  cue.run('c3', late.id, late.beats[42] + 37, 0)
  write.close()
  return { db, share }
}

describe('measure-grid-cues.mjs', () => {
  it('runs the app on a copy and prints only counts, never a title, an artist or a path', async () => {
    const dir = scratch()
    const { db, share } = collectionOf(dir)
    const { stdout, stderr } = await run(process.execPath, [SCRIPT, '--db', db, '--share', share], {
      cwd: DESKTOP,
      maxBuffer: 16 * 1024 * 1024,
    })
    const counts = countsOf(stdout)
    expect(counts.get('Pistas > en la copia')).toBe(2)
    expect(counts.get('Pistas > medidas')).toBe(2)
    expect(counts.get('Pistas > con la rejilla bloqueada por el DJ')).toBe(1)
    expect(counts.get('Rejilla antes de Auto > bien')).toBe(1)
    expect(counts.get('Rejilla antes de Auto > desplazada')).toBe(1)
    expect(counts.get('Qué haría Auto > la deja como está')).toBe(1)
    expect(counts.get('Qué haría Auto > la guarda')).toBe(1)
    expect(counts.get('Segunda pasada de Auto tras guardar > la deja quieta')).toBe(1)
    expect(counts.get('Cues que ya tiene la pista > en total')).toBe(3)
    expect(counts.get('Cues que ya tiene la pista > donde no suena nada')).toBe(1)
    expect(counts.get('Cues que ya tiene la pista > fuera de la rejilla')).toBe(2)
    expect(counts.get('Cues que ya tiene la pista > fuera del 1 del compás')).toBe(1)
    // Surco's own grid on the clean locked track lands on the DJ's beats and his 1.
    const own = (label: string) => counts.get(`Rejilla propia frente a la bloqueada > ${label}`)
    expect(own('con rejilla propia')).toBe(1)
    expect(own('tempo a hasta 0,05 BPM del bloqueado')).toBe(1)
    expect(own('golpes (p90) a hasta 5 ms de los bloqueados')).toBe(1)
    expect(own('el 1 coincide')).toBe(1)
    for (const planted of [...PLANTED, dir, db, share]) {
      expect(stdout).not.toContain(planted)
      expect(stderr).not.toContain(planted)
    }
  }, 180_000)

  it('stops before opening anything when the database is under the home Library', async () => {
    // vitest's setup points HOME at a folder of the test run, so the Library named here is that
    // run's, never the real one.
    expect(homedir()).not.toBe(process.env.SURCO_REAL_HOME)
    const dir = scratch()
    mkdirSync(join(dir, 'share'))
    const live = join(homedir(), 'Library', 'Pioneer', 'rekordbox', 'master.db')
    const failed = await run(
      process.execPath,
      [SCRIPT, '--db', live, '--share', join(dir, 'share')],
      { cwd: DESKTOP },
    ).catch((e: { code: number; stdout: string; stderr: string }) => e)
    expect('code' in failed && failed.code).toBe(1)
    expect(failed.stderr).toMatch(/cp -c/)
    expect(failed.stdout).toBe('')
  }, 60_000)
})
