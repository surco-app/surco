import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, describe, expect, it } from 'vitest'
import { beatGrid } from '../../main/anlz'
import { anlzFile, pqtzSection, section, u32 } from '../../main/anlzFixture'
import { encodePqt2 } from '../../main/anlzWrite'
import { REKORDBOX_BEAT_AFTER_RISE_MS } from '../../main/beatGrid'
import { FILE_TYPES, openRekordboxDb } from '../../main/rekordboxDb'
import { adjustGrid } from '../../renderer/src/lib/gridAdjust'
import { startDraft } from '../../shared/cueDraft'
import { BUNDLED_FLOWS, DEFAULT_CUE_FLOW_ID } from '../../shared/cueFlows'
import type { GridAudit } from '../../shared/gridAudit'
import { editableGridOf } from '../../shared/gridEdit'
import type { TrackCues } from '../../shared/types'
import { makeRekordbox } from '../rekordboxFixture'
import { wordsOf } from './bandWords'
import {
  addReading,
  type CorpusApp,
  diskProbe,
  emptyTally,
  exitAfterDrain,
  gridReading,
  measureTrack,
  type PathProbe,
  parseCorpusArgs,
  refusalOf,
  reportOf,
  reviewedFit,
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

  it('takes --dry-run anywhere, with no value', () => {
    const parsed = parseCorpusArgs(['--dry-run', '--db', 'd', '--share', 's', '--limit', '3'])
    expect(parsed).toEqual({
      kind: 'run',
      options: { db: 'd', share: 's', limit: 3, seed: 1, concurrency: 1, dryRun: true },
    })
  })

  // A mistyped option can be a path; the message says where it is, not what it says.
  it('does not repeat an unknown option back', () => {
    const parsed = parseCorpusArgs(['--db', 'd', '--share', 's', '/Users/someone/Music/a.mp3'])
    expect(parsed).toEqual({ kind: 'error', message: 'Opción desconocida en la posición 5' })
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
  const probeOf = (home: string, touched: string[] = [], other?: string): PathProbe => ({
    homes: other ? [home, other] : [home],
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
    identity: (p) => {
      touched.push(p)
      return diskProbe.identity(p)
    },
  })
  const libraryIn = (home: string) => {
    const live = join(home, 'Library', 'Pioneer', 'rekordbox')
    mkdirSync(join(live, 'share'), { recursive: true })
    writeFileSync(join(live, 'master.db'), 'live')
    return live
  }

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

  it('refuses the home Library reached with .. or a trailing slash', () => {
    const dir = scratch()
    const home = join(dir, 'home')
    const live = libraryIn(home)
    const paths = copyIn(dir)
    const options = { ...paths, seed: 1, concurrency: 1 }
    const back = `${join(dir, 'copy')}/../home/Library/Pioneer/rekordbox`
    expect(refusalOf({ ...options, db: `${back}/master.db` }, probeOf(home))).toMatch(/cp -c/)
    expect(refusalOf({ ...options, share: `${live}/share/` }, probeOf(home))).toMatch(/cp -Rc/)
    expect(refusalOf({ ...options, out: `${back}/r.txt` }, probeOf(home))).toMatch(/Library/)
  })

  // realpath leaves macOS's data-volume spelling as it is, so the path written that way reaches
  // the home Library with no link to resolve. Only the comparison by device and inode sees it.
  it.runIf(process.platform === 'darwin')(
    'refuses the home Library reached through /System/Volumes/Data',
    () => {
      // The home is spelled through /var and the path through /private/var, so no comparison of
      // spellings can match them.
      const dir = scratch()
      expect(diskProbe.realpath(dir)).not.toBe(dir)
      const home = join(dir, 'home')
      const live = libraryIn(home)
      const options = { ...copyIn(dir), seed: 1, concurrency: 1 }
      const firm = (p: string) => `/System/Volumes/Data${diskProbe.realpath(p)}`
      expect(diskProbe.exists(firm(live))).toBe(true)
      expect(refusalOf({ ...options, db: `${firm(live)}/master.db` }, probeOf(home))).toMatch(
        /cp -c/,
      )
      expect(refusalOf({ ...options, share: `${firm(live)}/share` }, probeOf(home))).toMatch(
        /cp -Rc/,
      )
      expect(refusalOf({ ...options, out: `${firm(live)}/new.txt` }, probeOf(home))).toMatch(
        /Library/,
      )
    },
  )

  it('refuses the /System/Volumes/Data spelling of the home Library without touching it', () => {
    const dir = scratch()
    const home = join(dir, 'home')
    const touched: string[] = []
    const db = `/System/Volumes/Data${join(home, 'Library', 'Pioneer', 'rekordbox', 'master.db')}`
    expect(
      refusalOf({ ...copyIn(dir), db, seed: 1, concurrency: 1 }, probeOf(home, touched)),
    ).toMatch(/cp -c/)
    expect(touched.filter((p) => p.includes(join(home, 'Library')))).toEqual([])
  })

  // $HOME can be moved, the account's home cannot: both are guarded.
  it('guards the Library of every home it is given', () => {
    const dir = scratch()
    const account = join(dir, 'account')
    libraryIn(account)
    const options = { ...copyIn(dir), seed: 1, concurrency: 1 }
    const db = join(account, 'Library', 'Pioneer', 'rekordbox', 'master.db')
    expect(refusalOf({ ...options, db }, probeOf(join(dir, 'moved'), [], account))).toMatch(/cp -c/)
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

  // A run takes hours; it must not end unable to write the report it was asked for.
  it('refuses a report file whose folder does not exist', () => {
    const dir = scratch()
    const options = { ...copyIn(dir), seed: 1, concurrency: 1 }
    expect(
      refusalOf({ ...options, out: join(dir, 'nowhere', 'r.txt') }, probeOf(join(dir, 'home'))),
    ).toMatch(/carpeta/)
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
    expect(
      counts.get(
        'Estabilidad del ajuste, Auto otra vez sobre lo guardado (el lote no lo hace) > la vuelve a mover',
      ),
    ).toBe(1)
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
  // rekordbox keeps master.db in WAL mode, where even a read-only open needs the -shm and -wal
  // files beside it.
  write.pragma('journal_mode = WAL')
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

const sha = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex')

describe('measure-grid-cues.mjs', () => {
  it('runs the app on a copy and prints only counts, never a title, an artist or a path', async () => {
    const dir = scratch()
    const { db, share } = collectionOf(dir)
    const folder = dirname(db)
    const before = { entries: readdirSync(folder), bytes: sha(db) }
    const { stdout, stderr } = await run(process.execPath, [SCRIPT, '--db', db, '--share', share], {
      cwd: DESKTOP,
      maxBuffer: 16 * 1024 * 1024,
    })
    // SQLite opens a WAL database read-only only with its -shm and -wal files beside it: those
    // two are left next to the copy, and the database itself does not change by a byte.
    expect(sha(db)).toBe(before.bytes)
    const added = readdirSync(folder).filter((name) => !before.entries.includes(name))
    expect(added.sort()).toEqual(['master.db-shm', 'master.db-wal'])
    // The process ends itself once the report is out; the pipe still gets every line of it.
    expect(stdout.endsWith('\n')).toBe(true)
    expect(stdout.trimEnd().split('\n').at(-1)).toMatch(/^ {2}segura y equivocada +\d+$/)
    const counts = countsOf(stdout)
    expect(counts.get('Pistas > en la copia')).toBe(2)
    expect(counts.get('Pistas > medidas')).toBe(2)
    expect(counts.get('Pistas > con la rejilla bloqueada por el DJ')).toBe(1)
    expect(counts.get('Rejilla antes de Auto > bien')).toBe(1)
    expect(counts.get('Rejilla antes de Auto > desplazada')).toBe(1)
    expect(counts.get('Qué haría Auto > la deja como está')).toBe(1)
    expect(counts.get('Qué haría Auto > la guarda')).toBe(1)
    expect(
      counts.get(
        'Estabilidad del ajuste, Auto otra vez sobre lo guardado (el lote no lo hace) > la deja quieta',
      ),
    ).toBe(1)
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

  it('with --dry-run hears nothing and counts the tracks and their files', async () => {
    const dir = scratch()
    const { db, share } = collectionOf(dir)
    rmSync(join(dir, `music ${PLANTED[2]}`, `${PLANTED[3]} 12.wav`))
    const out = join(dir, 'informe.txt')
    const { stdout, stderr } = await run(
      process.execPath,
      [SCRIPT, '--db', db, '--share', share, '--dry-run', '--out', out],
      { cwd: DESKTOP },
    )
    expect(readFileSync(out, 'utf8')).toBe(stdout)
    const counts = countsOf(stdout)
    expect(counts.get('Pistas > elegidas')).toBe(2)
    expect(counts.get('Pistas > con fichero de audio')).toBe(1)
    expect(counts.get('Pistas > sin fichero de audio')).toBe(1)
    expect(stdout).not.toMatch(/Rejilla antes de Auto/)
    for (const planted of [...PLANTED, dir]) {
      expect(stdout).not.toContain(planted)
      expect(stderr).not.toContain(planted)
    }
  }, 60_000)

  it('stops before opening anything when the database is under the home Library', async () => {
    // vitest's setup points HOME at a folder of the test run, so the Library named here is that
    // run's, never the real one.
    expect(process.env.SURCO_REAL_HOME).toBeDefined()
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

describe('measureTrack', () => {
  // A dead network mount never answers: the track is counted and the run goes on.
  it('gives a track up when its file does not answer in time', async () => {
    const dir = scratch()
    const { db: path, share } = collectionOf(dir)
    const db = openRekordboxDb(path, { readonly: true })
    if (!db) throw new Error('fixture database did not open')
    const row = db
      .prepare('SELECT ID, FolderPath, SampleRate, Analysed FROM djmdContent WHERE ID = ?')
      .get('12') as Parameters<typeof measureTrack>[3]
    const app: CorpusApp = {
      openDb: () => db,
      measureGridAudit: async () => null,
      shiftOfFile: () => new Promise(() => {}),
      ownGrid: async () => null,
      engine: 'público',
    }
    try {
      const reading = await measureTrack(app, db, share, row, { fileMs: 1000, trackMs: 50 })
      expect(reading).toEqual({ locked: false, failed: 'timeout' })
    } finally {
      db.close()
    }
  })

  // What the collection measure reports is what the app tells the DJ, so it hears rekordbox's grid
  // as rekordboxCueSource does, with the microseconds PQT2 keeps below each millisecond.
  it('hears the stored grid with the fractions rekordbox keeps beside it', async () => {
    const dir = scratch()
    const { db: path, share } = collectionOf(dir)
    const db = openRekordboxDb(path, { readonly: true })
    if (!db) throw new Error('fixture database did not open')
    const row = db
      .prepare('SELECT ID, FolderPath, SampleRate, Analysed FROM djmdContent WHERE ID = ?')
      .get('12') as Parameters<typeof measureTrack>[3]
    const { AnalysisDataPath: anlz } = db
      .prepare('SELECT AnalysisDataPath FROM djmdContent WHERE ID = ?')
      .get('12') as { AnalysisDataPath: string }
    const stored = beatGrid(readFileSync(join(share, `.${anlz}`))).map((b) => b.ms)
    writeFileSync(
      join(share, `.${anlz.replace(/\.DAT$/, '.EXT')}`),
      anlzFile(
        encodePqt2(
          stored.map((ms) => ({ ms: ms + 0.5, beat: 1 })),
          124,
        ),
      ),
    )
    const asked: number[][] = []
    const app: CorpusApp = {
      openDb: () => db,
      measureGridAudit: async (_file, beats) => {
        asked.push(beats)
        return null
      },
      shiftOfFile: async () => 0,
      ownGrid: async () => null,
      engine: 'público',
    }
    try {
      await measureTrack(app, db, share, row)
      expect(asked[0]).toEqual(stored.map((ms) => ms + 0.5))
    } finally {
      db.close()
    }
  })
})

describe('exitAfterDrain', () => {
  // Ending the process while a pipe still holds part of the report would cut it short.
  it('ends the process only after every stream has taken in what was written', () => {
    const pending: (() => void)[] = []
    const stream = { write: (_chunk: string, done: () => void) => pending.push(done) }
    const exits: number[] = []
    exitAfterDrain([stream, stream], (code) => exits.push(code), 3)
    expect(exits).toEqual([])
    pending[0]()
    expect(exits).toEqual([])
    pending[1]()
    expect(exits).toEqual([3])
  })
})

describe('gridReading', () => {
  // «I Believe In Dreams»: rekordbox's whole milliseconds read as off tempo and the fit, which
  // rounds to those very beats, reads on the kicks. The batch saves nothing and sets it aside,
  // since the beats it leaves read off; told as saved, the report would count a grid that never
  // moves, and a second pass.
  it('counts a fit that rounds to the beats rekordbox stores as no better, not a save', async () => {
    const durationMs = 60_000
    const grid = Array.from({ length: 120 }, (_, i) => ({ ms: 200 + i * 500, beat: (i % 4) + 1 }))
    const read: TrackCues = {
      contentId: '1',
      analysed: true,
      grid,
      strong: [],
      phrases: [],
      cues: [],
      wave: null,
      durationMs,
      fingerprint: 'f',
      gridFingerprint: 'g',
    }
    const onTheKicks = (beats: number[]): GridAudit => ({
      windows: beats.filter((_, i) => i % 8 === 0).map((ms) => ({ ms, offsetMs: 0 })),
      total: Math.ceil(beats.length / 8),
      periodMs: 500,
      heardPerMinute: 120,
    })
    const heard = {
      auditOf: async (beats: number[]): Promise<GridAudit> =>
        beats.every(Number.isInteger)
          ? { windows: [], total: 15, periodMs: 500, heardPerMinute: 120 }
          : onTheKicks(beats),
      fitOf: async () => ({ bpm: 120, firstMs: 200.2 }),
    }
    const reading = await gridReading(heard, read)
    expect(reading.before).toBe('tempo')
    expect(reading.outcome).toBe('noBetter')
    expect(reading.secondPassMoves).toBeNull()
  })
})

describe('reviewedFit', () => {
  // The grid Auto puts up for review is rebuilt outside adjustGrid with the same call; if
  // adjustGrid ever lays its grid another way, the saved one tells.
  it('lays the same grid adjustGrid saves', async () => {
    const beats = Array.from({ length: 64 }, (_, i) => ({ ms: 1030 + i * 500, beat: (i % 4) + 1 }))
    const grid = editableGridOf(beats)
    if (!grid) throw new Error('no grid')
    const fit = { bpm: 120, firstMs: 1002 }
    const kicks = beats.map((b) => b.ms)
    let asked = 0
    const result = await adjustGrid({
      draft: { ...startDraft([], DEFAULT_CUE_FLOW_ID, [], grid, '', grid), grid },
      ctx: { beats: kicks, snapTo: kicks, strong: [], phrases: [], flows: BUNDLED_FLOWS },
      beats: kicks,
      fitOf: async () => fit,
      kicks,
      durationMs: 40_000,
      toleranceMs: 10,
      zones: true,
      checkOf: async () =>
        asked++ === 0
          ? { kind: 'measured', medianMs: 28, sustainedMs: 28 }
          : { kind: 'measured', medianMs: 0, sustainedMs: 0 },
    })
    expect(result.kind).toBe('adjusted')
    if (result.kind === 'adjusted') expect(reviewedFit(grid, fit, kicks)).toEqual(result.draft.grid)
  })
})
