import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { type BeatGridFit, GRID_DETECTOR, type GridAuditRun } from '../../main/beatGrid'
import { heardStoredGrid, readCueWaveDetail, readTrackCues } from '../../main/rekordboxCues'
import type { openRekordboxDb } from '../../main/rekordboxDb'
import { sameClockAudit, sameClockFit } from '../../main/sameClockGrid'
import { adjustGrid, type GridAdjustResult } from '../../renderer/src/lib/gridAdjust'
import { beatsKey, judgedCheckOf } from '../../renderer/src/lib/gridAuditCheck'
import { acceptOnDraft, dropsOnGrid, withoutCallInBar } from '../../shared/autoMarkAccept'
import { quantizePoints, withCutFirstBeat } from '../../shared/cueBeats'
import { beatsOfDraft, startDraft, wantedOfDraft } from '../../shared/cueDraft'
import { BUNDLED_FLOWS, DEFAULT_CUE_FLOW_ID } from '../../shared/cueFlows'
import { DEFAULT_CUE_GRID_TOLERANCE } from '../../shared/cueGrid'
import { DEFAULT_CUE_QUANTIZE, quantizeOf } from '../../shared/cueQuantize'
import { nearestBeat, type WantedCue } from '../../shared/cueRules'
import { CUE_SLOTS } from '../../shared/cueSlots'
import { type GridAudit, gridVerdictOf, WORSE_SAVE_SLACK_MS } from '../../shared/gridAudit'
import {
  autoFitGrid,
  type EditableGrid,
  editableGridOf,
  type GridFit,
  gridBeats,
  SAME_TEMPO_RATIO,
} from '../../shared/gridEdit'
import { type GridSignals, gridIsSure } from '../../shared/gridSure'
import type { TrackCues } from '../../shared/types'
import { beatErrors } from './gridRun'

// The script behind scripts/measure-grid-cues.mjs: what the app says of a real collection,
// read through a copy of its rekordbox database. There is no truth on real audio, so it counts
// the app's own verdicts and what Auto and Auto mark would do, and saves nothing.

export interface CorpusOptions {
  db: string
  share: string
  limit?: number
  sample?: number
  seed: number
  concurrency: number
  out?: string
  dryRun?: true
}

export type ParsedArgs =
  | { kind: 'help' }
  | { kind: 'run'; options: CorpusOptions }
  | { kind: 'error'; message: string }

const HOW_TO_COPY = `Cómo hacer las copias, con rekordbox cerrado
  pgrep -il rekordbox        (no tiene que imprimir nada; si imprime, rekordbox está abierto)
  mkdir /tmp/rb-copia
  cp -c ~/Library/Pioneer/rekordbox/master.db /tmp/rb-copia/master.db
  test -f ~/Library/Pioneer/rekordbox/master.db-wal &&
    cp -c ~/Library/Pioneer/rekordbox/master.db-wal /tmp/rb-copia/master.db-wal
  cp -Rc ~/Library/Pioneer/rekordbox/share /tmp/rb-copia/share
El fichero master.db-wal puede guardar cambios que aún no están en master.db, así que va con
la copia si existe. El fichero master.db-shm no se copia nunca. La carpeta se crea sin -p
para que mkdir falle si ya existe, porque una copia vieja dejaría un master.db-wal de otra vez
junto al master.db nuevo, que SQLite aplicaría sin avisar, o un share dentro de share.

Ejemplo, con el informe fuera de la carpeta de la copia, que se tira al acabar
  node scripts/measure-grid-cues.mjs --db /tmp/rb-copia/master.db --share /tmp/rb-copia/share \\
    --out ~/Desktop/informe-rejilla-cues.txt
  rm -rf /tmp/rb-copia
Una vez impreso el informe, Ctrl-C es seguro.`

export const CORPUS_HELP = `Mide la rejilla y los cues de una colección real con las funciones de Surco.

Lee una copia de master.db de rekordbox y una copia de su carpeta share, oye el audio de
cada pista en solo lectura y escribe solo recuentos. Nunca escribe un título, un artista,
un nombre de fichero ni una ruta. No guarda nada en la colección ni en Surco.

La copia se abre en solo lectura y master.db no cambia ni un byte, pero SQLite deja junto a
ella master.db-shm y master.db-wal. Por eso la copia va en una carpeta que se pueda tirar.

Uso
  node scripts/measure-grid-cues.mjs --db <copia de master.db> --share <copia de share>

Opciones
  --db <fichero>        copia de master.db, fuera de ~/Library (obligatoria)
  --share <carpeta>     copia de la carpeta share de rekordbox, fuera de ~/Library (obligatoria)
  --dry-run             no oye nada, solo cuenta las pistas y cuántos ficheros de audio están
  --limit <N>           mide solo las N primeras pistas
  --sample <N>          mide N pistas al azar, siempre las mismas para la misma semilla
  --seed <S>            semilla de la muestra (1 si no se da)
  --concurrency <N>     pistas a la vez (1 si no se da; la colección puede estar en un NAS)
  --out <fichero>       guarda también el informe en un fichero que aún no exista
  --help                esta ayuda

${HOW_TO_COPY}
`

const COUNTS = new Set(['limit', 'sample', 'seed', 'concurrency'])
const PATHS = new Set(['db', 'share', 'out'])

export function parseCorpusArgs(argv: string[]): ParsedArgs {
  if (argv.includes('--help') || argv.includes('-h')) return { kind: 'help' }
  const given: Record<string, string> = {}
  let dryRun = false
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dry-run') {
      dryRun = true
      continue
    }
    const name = argv[i].startsWith('--') ? argv[i].slice(2) : ''
    // What was typed there may be a path, so the message names its place and not its text.
    if (!COUNTS.has(name) && !PATHS.has(name))
      return { kind: 'error', message: `Opción desconocida en la posición ${i + 1}` }
    const value = argv[++i]
    if (value === undefined || value === '' || value.startsWith('--'))
      return { kind: 'error', message: `Falta el valor de --${name}` }
    if (COUNTS.has(name) && !/^[1-9]\d*$/.test(value))
      return { kind: 'error', message: `--${name} pide un número entero mayor que cero` }
    given[name] = value
  }
  if (!given.db || !given.share)
    return { kind: 'error', message: 'Faltan --db y --share, las dos copias que se leen' }
  const count = (name: string) => (given[name] === undefined ? {} : { [name]: Number(given[name]) })
  return {
    kind: 'run',
    options: {
      db: given.db,
      share: given.share,
      ...count('limit'),
      ...count('sample'),
      seed: given.seed === undefined ? 1 : Number(given.seed),
      concurrency: given.concurrency === undefined ? 1 : Number(given.concurrency),
      ...(given.out === undefined ? {} : { out: given.out }),
      ...(dryRun ? { dryRun: true as const } : {}),
    },
  }
}

export interface PathProbe {
  // The account's home and, when $HOME says another, that one too.
  homes: string[]
  realpath: (path: string) => string
  exists: (path: string) => boolean
  list: (dir: string) => string[]
  // Device and inode, or null when there is nothing there.
  identity: (path: string) => string | null
}

export const diskProbe: Omit<PathProbe, 'homes'> = {
  realpath: (path) => realpathSync(path),
  exists: (path) => existsSync(path),
  list: (dir) => readdirSync(dir),
  identity: (path) => {
    const found = statSync(path, { throwIfNoEntry: false })
    return found ? `${found.dev}:${found.ino}` : null
  },
}

// What rekordbox keeps beside its live database and a copy made with cp does not bring.
const LIVE_SIBLINGS = ['master.backup.db', 'master.backup2.db', 'networkAnalyze6.db']

const COPY = `Haz una copia en una carpeta que se pueda tirar.\n\n${HOW_TO_COPY}`

// The Mac's and Windows' disks ignore case, so ~/library is the Library too.
const folded = (path: string): string => (process.platform === 'linux' ? path : path.toLowerCase())

const inside = (path: string, dir: string): boolean => {
  const rel = relative(folded(dir), folded(path))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

// macOS reaches every folder of the home also through the data volume's firmlink, and realpath
// does not fold it back.
const DATA_VOLUME = '/System/Volumes/Data'
const unfirmlinked = (path: string): string => {
  const at = resolve(path)
  return folded(at).startsWith(folded(`${DATA_VOLUME}/`)) ? at.slice(DATA_VOLUME.length) : at
}

// Judged first on the path as written, so a path spelled under a home Library is refused
// without anything there being looked at. Then physically: the path is resolved and it and each
// of its parents is compared by device and inode with each home's Library, which catches links,
// firmlinks and any other spelling.
function underLibrary(path: string, probe: PathProbe, existing: string): boolean {
  const libraries = probe.homes.map((home) => join(home, 'Library'))
  const written = unfirmlinked(path)
  if (libraries.some((library) => inside(written, unfirmlinked(library)))) return true
  if (!probe.exists(existing)) return false
  const ids = new Set(libraries.map(probe.identity).filter((id) => id !== null))
  if (ids.size === 0) return false
  for (let at = probe.realpath(existing); ; at = dirname(at)) {
    if (ids.has(probe.identity(at) as string)) return true
    if (dirname(at) === at) return false
  }
}

export function refusalOf(options: CorpusOptions, probe: PathProbe): string | null {
  const { db, share, out } = options
  if (underLibrary(db, probe, db))
    return `La base de datos está bajo ~/Library y puede ser la que usa rekordbox. ${COPY}`
  if (!probe.exists(db)) return 'No existe la copia de la base de datos'
  const folder = dirname(probe.realpath(db))
  if (probe.list(folder).some((name) => LIVE_SIBLINGS.includes(name)))
    return `La base de datos está junto a las copias de seguridad de rekordbox, así que es la suya y no una copia. ${COPY}`
  if (underLibrary(share, probe, share))
    return `La carpeta de análisis está bajo ~/Library y puede ser la que usa rekordbox. ${COPY}`
  if (!probe.exists(share)) return 'No existe la copia de la carpeta de análisis'
  if (out !== undefined) {
    const parent = dirname(resolve(out))
    if (underLibrary(out, probe, parent)) return 'El fichero de --out no puede ir bajo ~/Library'
    // Checked now, so a run of hours does not end unable to write its report.
    if (!probe.exists(parent)) return 'No existe la carpeta del fichero de --out'
    if (probe.exists(out)) return 'El fichero de --out ya existe y no se sobrescribe'
  }
  return null
}

function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function sampleIds(
  ids: string[],
  options: Pick<CorpusOptions, 'limit' | 'sample' | 'seed'>,
): string[] {
  const sorted = [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  let chosen = sorted
  if (options.sample !== undefined) {
    const rand = seeded(options.seed)
    const out = [...sorted]
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1))
      ;[out[i], out[j]] = [out[j], out[i]]
    }
    chosen = out.slice(0, options.sample)
  }
  return options.limit === undefined ? chosen : chosen.slice(0, options.limit)
}

export type Verdict = 'fine' | 'shifted' | 'partial' | 'tempo' | 'otherAudio' | 'unmeasured'
export type Outcome =
  | 'untouched'
  | 'saved'
  | 'tempo'
  | 'cueJump'
  | 'noBetter'
  | 'editor'
  | 'split'
  | 'gate'
  | 'unmeasured'
export type FailKind = 'noAnalysis' | 'noFile' | 'analysisRead' | 'audio' | 'timeout'

export interface CueCounts {
  total: number
  inSilence: number
  outside: number
  offGrid: number
  offDownbeat: number
}

export interface GridReading {
  before: Verdict
  outcome: Outcome
  // p90 of each line of the grid Auto would lay to the nearest line of the program's grid.
  moveP90Ms: number | null
  otherTempo: boolean
  // Only for a saved grid: whether Auto, pressed again on what it saved, moves it again. The
  // batch skips a track it adjusted while it keeps that grid, so this is the fit's stability.
  secondPassMoves: boolean | null
}

export type OwnReading =
  | { kind: 'none' }
  | { kind: 'measured'; tempoDiffBpm: number; p90Ms: number; barRight: boolean; sure: boolean }

export interface TrackReading {
  locked: boolean
  failed?: FailKind
  grid?: GridReading
  cues?: CueCounts
  auto?:
    | { kind: 'noWave' }
    | { kind: 'none' }
    | { kind: 'marked'; added: CueCounts; changed: number }
  own?: OwnReading
}

type Beat = { ms: number; beat: number }

const BUCKETS_MS = [5, 10, 20, 50] as const
const TEMPO_BUCKETS_BPM = [0.05, 0.5] as const
// A grid of Surco's own is wrong for the DJ when its beats miss his locked ones by more than the
// app's default grid tolerance, or its 1 is elsewhere, or its tempo differs in the hundredths
// rekordbox keeps.
const OWN_WRONG_P90_MS = DEFAULT_CUE_GRID_TOLERANCE

export interface Tally {
  engine: string
  tracks: number
  locked: number
  failed: Record<FailKind, number>
  before: Record<Verdict, number>
  outcome: Record<Outcome, number>
  savedLocked: number
  moves: number[]
  moved: number
  movedOtherTempo: number
  second: { still: number; moves: number }
  cues: CueCounts
  auto: { noWave: number; none: number; marked: number; added: CueCounts; changed: number }
  own: {
    none: number
    measured: number
    tempo: number[]
    p90: number[]
    barRight: number
    sure: number
    sureWrong: number
  }
}

const noCues = (): CueCounts => ({ total: 0, inSilence: 0, outside: 0, offGrid: 0, offDownbeat: 0 })
const addCues = (to: CueCounts, from: CueCounts): void => {
  for (const key of Object.keys(to) as (keyof CueCounts)[]) to[key] += from[key]
}

export function emptyTally(engine: string): Tally {
  return {
    engine,
    tracks: 0,
    locked: 0,
    failed: { noAnalysis: 0, noFile: 0, analysisRead: 0, audio: 0, timeout: 0 },
    before: { fine: 0, shifted: 0, partial: 0, tempo: 0, otherAudio: 0, unmeasured: 0 },
    outcome: {
      untouched: 0,
      saved: 0,
      tempo: 0,
      cueJump: 0,
      noBetter: 0,
      editor: 0,
      split: 0,
      gate: 0,
      unmeasured: 0,
    },
    savedLocked: 0,
    moves: BUCKETS_MS.map(() => 0).concat(0),
    moved: 0,
    movedOtherTempo: 0,
    second: { still: 0, moves: 0 },
    cues: noCues(),
    auto: { noWave: 0, none: 0, marked: 0, added: noCues(), changed: 0 },
    own: {
      none: 0,
      measured: 0,
      tempo: TEMPO_BUCKETS_BPM.map(() => 0).concat(0),
      p90: BUCKETS_MS.map(() => 0).concat(0),
      barRight: 0,
      sure: 0,
      sureWrong: 0,
    },
  }
}

const bucketOf = (value: number, edges: readonly number[]): number => {
  const at = edges.findIndex((edge) => value <= edge)
  return at < 0 ? edges.length : at
}

export function addReading(tally: Tally, r: TrackReading): void {
  if (r.locked) tally.locked++
  if (r.failed) {
    tally.failed[r.failed]++
    return
  }
  tally.tracks++
  if (r.grid) {
    const g = r.grid
    tally.before[g.before]++
    tally.outcome[g.outcome]++
    if (g.outcome === 'saved' && r.locked) tally.savedLocked++
    if (g.moveP90Ms !== null) {
      tally.moved++
      tally.moves[bucketOf(g.moveP90Ms, BUCKETS_MS)]++
      if (g.otherTempo) tally.movedOtherTempo++
    }
    if (g.secondPassMoves === true) tally.second.moves++
    if (g.secondPassMoves === false) tally.second.still++
  }
  if (r.cues) addCues(tally.cues, r.cues)
  if (r.auto?.kind === 'noWave') tally.auto.noWave++
  if (r.auto?.kind === 'none') tally.auto.none++
  if (r.auto?.kind === 'marked') {
    tally.auto.marked++
    addCues(tally.auto.added, r.auto.added)
    tally.auto.changed += r.auto.changed
  }
  if (r.own?.kind === 'none') tally.own.none++
  if (r.own?.kind === 'measured') {
    const o = r.own
    tally.own.measured++
    tally.own.tempo[bucketOf(o.tempoDiffBpm, TEMPO_BUCKETS_BPM)]++
    tally.own.p90[bucketOf(o.p90Ms, BUCKETS_MS)]++
    if (o.barRight) tally.own.barRight++
    if (o.sure) tally.own.sure++
    const wrong = !o.barRight || o.p90Ms > OWN_WRONG_P90_MS || o.tempoDiffBpm > TEMPO_BUCKETS_BPM[0]
    if (o.sure && wrong) tally.own.sureWrong++
  }
}

const LABEL_WIDTH = 46
const decimal = (x: number) => x.toFixed(1).replace('.', ',')
const row = (label: string, n: number, of?: number): string => {
  const count = `  ${label.padEnd(LABEL_WIDTH)}${String(n).padStart(6)}`
  return of === undefined || of === 0 ? count : `${count}  ${decimal((100 * n) / of).padStart(5)} %`
}
const plain = (x: number) => String(x).replace('.', ',')
const rangeLabels = (edges: readonly number[], unit: string): string[] =>
  edges
    .map((edge, i) =>
      i === 0
        ? `hasta ${plain(edge)} ${unit}`
        : `de ${plain(edges[i - 1])} a ${plain(edge)} ${unit}`,
    )
    .concat(`más de ${plain(edges[edges.length - 1])} ${unit}`)

export function reportOf(tally: Tally, inCopy: number): string[] {
  const t = tally
  const gridded = Object.values(t.before).reduce((a, b) => a + b, 0)
  const saved = t.outcome.saved
  const lines = [
    'Rejilla y cues de una copia de la colección, solo recuentos',
    `Motor de Auto marcar ${t.engine}`,
    '',
    'Pistas',
    row('en la copia', inCopy),
    row('medidas', t.tracks),
    row('sin análisis de rekordbox', t.failed.noAnalysis),
    row('sin fichero de audio', t.failed.noFile),
    row('fallo al leer el análisis', t.failed.analysisRead),
    row('fallo al oír el audio', t.failed.audio),
    row('el disco no respondió a tiempo', t.failed.timeout),
    row('con la rejilla bloqueada por el DJ', t.locked),
    '',
    'Rejilla antes de Auto',
    row('bien', t.before.fine, gridded),
    row('desplazada', t.before.shifted, gridded),
    row('a trozos', t.before.partial, gridded),
    row('otro tempo', t.before.tempo, gridded),
    row('sin medir', t.before.unmeasured, gridded),
    '',
    'Qué haría Auto',
    row('la deja como está', t.outcome.untouched, gridded),
    row('la guarda', saved, gridded),
    row('la guarda sobre una rejilla bloqueada', t.savedLocked, gridded),
    row('a revisar por otro tempo', t.outcome.tempo, gridded),
    row('a revisar porque un cue salta', t.outcome.cueJump, gridded),
    row('a revisar porque no mejora', t.outcome.noBetter, gridded),
    row('a revisar para cuadrarla en el editor', t.outcome.editor, gridded),
    row('a revisar porque la partiría en tramos', t.outcome.split, gridded),
    row('a revisar porque la rejilla no se puede editar', t.outcome.gate, gridded),
    row('sin medir', t.outcome.unmeasured, gridded),
    '',
    'Cuánto movería Auto la rejilla',
    ...rangeLabels(BUCKETS_MS, 'ms').map((label, i) => row(label, t.moves[i], t.moved)),
    row('con otro tempo', t.movedOtherTempo, t.moved),
    '',
    'Estabilidad del ajuste, Auto otra vez sobre lo guardado (el lote no lo hace)',
    row('la deja quieta', t.second.still, saved),
    row('la vuelve a mover', t.second.moves, saved),
    '',
    'Cues que ya tiene la pista',
    row('en total', t.cues.total),
    row('donde no suena nada', t.cues.inSilence, t.cues.total),
    row('fuera de la pista', t.cues.outside, t.cues.total),
    row('fuera de la rejilla', t.cues.offGrid, t.cues.total),
    row('fuera del 1 del compás', t.cues.offDownbeat, t.cues.total),
    '',
    'Auto marcar',
    row('sin onda de rekordbox', t.auto.noWave, t.tracks),
    row('nada que añadir', t.auto.none, t.tracks),
    row('pistas a las que añadiría cues', t.auto.marked, t.tracks),
    row('cues que añadiría', t.auto.added.total),
    row('de ellos donde no suena nada', t.auto.added.inSilence, t.auto.added.total),
    row('de ellos fuera de la pista', t.auto.added.outside, t.auto.added.total),
    row('de ellos fuera de la rejilla', t.auto.added.offGrid, t.auto.added.total),
    row('de ellos fuera del 1 del compás', t.auto.added.offDownbeat, t.auto.added.total),
    row('cues de la pista que movería o quitaría', t.auto.changed, t.cues.total),
    '',
    'Rejilla propia frente a la bloqueada',
    row('sin rejilla propia', t.own.none, t.locked),
    row('con rejilla propia', t.own.measured, t.locked),
    ...rangeLabels(TEMPO_BUCKETS_BPM, 'BPM').map((label, i) =>
      row(`tempo a ${label} del bloqueado`, t.own.tempo[i], t.own.measured),
    ),
    ...rangeLabels(BUCKETS_MS, 'ms').map((label, i) =>
      row(`golpes (p90) a ${label} de los bloqueados`, t.own.p90[i], t.own.measured),
    ),
    row('el 1 coincide', t.own.barRight, t.own.measured),
    row('segura según Surco', t.own.sure, t.own.measured),
    row('segura y equivocada', t.own.sureWrong, t.own.sure),
  ]
  return lines
}

// What the script needs of the app that is not a pure function: the database opened read-only,
// the audit of a grid on the file's decode, the file's clock shift in rekordbox, and Surco's own
// analysis of a file. The launcher hands in the app's own; nothing here writes.
type Db = NonNullable<ReturnType<typeof openRekordboxDb>>
export interface CorpusApp {
  openDb: (path: string) => Db | null
  measureGridAudit: (
    file: string,
    beats: number[],
    leadMs: number,
    withFit: boolean,
  ) => Promise<GridAuditRun | null>
  shiftOfFile: (file: string, sampleRate: number) => Promise<number>
  ownGrid: (
    file: string,
  ) => Promise<{ beats: Beat[]; bpm: number; signals: GridSignals | null } | null>
  engine: string
}

interface Row {
  ID: string | number
  FolderPath: string | null
  SampleRate: number | null
  Analysed: number | null
}

// A grid locked by the DJ in rekordbox (docs/rejilla-propia-medicion.md).
const LOCKED = 233

// Mix in 64, the flow every install ran before Entrada y drop became a new install's, kept so
// the corpus figures stay comparable; the tolerance is the app's default (settings.ts).
const FLOW_ID = DEFAULT_CUE_FLOW_ID
const TOLERANCE_MS = DEFAULT_CUE_GRID_TOLERANCE

function cueCounts(cues: { ms: number }[], grid: Beat[], read: TrackCues): CueCounts {
  const lines = grid.map((b) => b.ms)
  const counts = noCues()
  for (const { ms } of cues) {
    counts.total++
    if (read.soundFromMs !== undefined && ms < read.soundFromMs) counts.inSilence++
    if (ms < 0 || ms > read.durationMs) counts.outside++
    if (lines.length === 0) continue
    const at = nearestBeat(lines, ms)
    if (Math.abs(lines[at] - ms) > TOLERANCE_MS) counts.offGrid++
    else if (grid[at].beat !== 1) counts.offDownbeat++
  }
  return counts
}

// One file's readings as the app keeps them between presses (beatGridCache): the fit heard with
// the first audit, and each audit by the beats it was asked on. Held for one track only. The
// stored grid is heard with rekordbox's fractions and a grid Surco would write as asked, as
// rekordboxCueSource hears them.
function hearing(
  app: CorpusApp,
  file: string,
  leadMs: number,
  heardAs: (beats: number[]) => number[],
) {
  let fit: BeatGridFit | null | undefined
  const audits = new Map<string, Promise<GridAudit | null>>()
  const measure = async (asked: string, beats: number[], lead: number) => {
    const run = await app.measureGridAudit(asked, beats, lead, fit === undefined)
    if (!run) return null
    if (fit === undefined) fit = run.fit
    return {
      windows: run.windows,
      total: run.total,
      heardPerMinute: run.minutes > 0 ? (fit?.fine?.length ?? 0) / run.minutes : 0,
      detector: GRID_DETECTOR,
    }
  }
  const auditOf = (beats: number[], asWritten = false) => {
    const key = `${asWritten}|${beatsKey(beats)}`
    const kept = audits.get(key)
    if (kept) return kept
    const asked = asWritten ? beats : heardAs(beats)
    const audit = sameClockAudit(file, asked, measure, 'high', leadMs)
    audits.set(key, audit)
    return audit
  }
  return {
    auditOf,
    fitOf: async (beats: number[]) => {
      if (fit === undefined) await auditOf(beats)
      return sameClockFit(file, async () => fit ?? null, 'high', leadMs)
    },
  }
}

// cueGridBatch.ts adjustOne for a track with nothing queued and no draft: the program's beats
// as they are, the DJ's cues, the default flow, playhead 0 and rekordbox's tempo zones.
async function batchPass(
  heard: ReturnType<typeof hearing>,
  grid: Beat[],
  cues: WantedCue[],
  loops: string[],
  read: TrackCues,
): Promise<{
  before: Verdict
  result: GridAdjustResult | { kind: 'gate' }
  fitted: EditableGrid | null
}> {
  const kicks = grid.map((b) => b.ms)
  const checkOf = async (beats: number[], on = kicks, asWritten = false) =>
    judgedCheckOf(await heard.auditOf(beats, asWritten), on)
  const before = await checkOf(kicks)
  const verdict: Verdict =
    before === null ? 'unmeasured' : (gridVerdictOf(before, TOLERANCE_MS)?.kind ?? 'fine')
  const programGrid = editableGridOf(grid)
  const draft = startDraft(cues, FLOW_ID, loops, programGrid, read.gridFingerprint, programGrid)
  // gridGate: a rekordbox grid the editor cannot hold is put up for review untouched.
  if (draft.grid === null) return { before: verdict, result: { kind: 'gate' }, fitted: null }
  const gridded = { ...draft, grid: draft.grid }
  const placed = withCutFirstBeat(grid)
  const fit = await heard.fitOf(kicks)
  const result = await adjustGrid({
    draft: gridded,
    beats: kicks,
    // Nothing is pending, so the draft's grid is rekordbox's and the batch hands over the beats
    // rekordbox stores (cueGridBatch.ts:75), which a fit may round to exactly.
    stored: kicks,
    ctx: {
      beats: placed.map((b) => b.ms),
      snapTo: quantizePoints(placed, quantizeOf(read, DEFAULT_CUE_QUANTIZE)),
      strong: read.strong,
      phrases: read.phrases,
      soundFromMs: read.soundFromMs,
      flows: BUNDLED_FLOWS,
      lettersByTime: true,
      slots: CUE_SLOTS.rekordbox,
    },
    fitOf: async () => fit,
    kicks,
    durationMs: read.durationMs,
    toleranceMs: TOLERANCE_MS,
    zones: true,
    wholeMs: true,
    checkOf,
  })
  if (result.kind === 'adjusted') return { before: verdict, result, fitted: result.draft.grid }
  const fitted = result.kind === 'review' && fit ? reviewedFit(gridded.grid, fit, kicks) : null
  return { before: verdict, result, fitted: fitted === gridded.grid ? null : fitted }
}

// adjustGrid keeps the grid it puts up for review to itself and has no way to hand it out, so the
// same pure call it makes inside, at playhead 0 with rekordbox's zones, gives it back and the
// report can say how far Auto wanted to move it. A test holds it to the grid adjustGrid saves.
export const reviewedFit = (grid: EditableGrid, fit: GridFit, kicks: number[]): EditableGrid =>
  autoFitGrid(grid, fit, 0, kicks, true)

const outcomeOf = (result: GridAdjustResult | { kind: 'gate' }): Outcome => {
  switch (result.kind) {
    case 'fine':
      return 'untouched'
    case 'adjusted':
      return 'saved'
    case 'review':
      return result.reason.kind
    default:
      return result.kind
  }
}

const movedBeyondSlack = (a: number[], b: number[]): boolean =>
  (beatErrors(a, b)?.max ?? 0) > WORSE_SAVE_SLACK_MS ||
  (beatErrors(b, a)?.max ?? 0) > WORSE_SAVE_SLACK_MS

export async function gridReading(
  heard: ReturnType<typeof hearing>,
  read: TrackCues,
): Promise<GridReading> {
  const baseline = read.cues.map(({ id, ms, kind, color }) => ({ id, ms, kind, color }))
  const loops = read.cues.filter((c) => c.loop).map((c) => c.id)
  const first = await batchPass(heard, read.grid, baseline, loops, read)
  const outcome = outcomeOf(first.result)
  const kicks = read.grid.map((b) => b.ms)
  const after = first.fitted && gridBeats(first.fitted, read.durationMs)
  const programBpm = editableGridOf(read.grid)?.bpm
  let secondPassMoves: boolean | null = null
  if (first.result.kind === 'adjusted' && after) {
    // Saved, rekordbox holds the new grid, each beat floored to the millisecond
    // (src/main/anlzWrite.ts:36-40), and the cues as Auto moved them: the next press starts from
    // there as from any other grid. The batch itself skips a track it adjusted while it keeps that
    // grid (cueGridBatch.ts:162-167), so this measures how stable the fit is.
    const held = after.map((b) => ({ ms: Math.floor(b.ms + 1e-6), beat: b.beat }))
    const again = await batchPass(heard, held, wantedOfDraft(first.result.draft.cues), loops, read)
    secondPassMoves =
      again.result.kind === 'adjusted' &&
      again.fitted !== null &&
      movedBeyondSlack(
        gridBeats(again.fitted, read.durationMs).map((b) => b.ms),
        after.map((b) => b.ms),
      )
  }
  return {
    before: first.before,
    outcome,
    moveP90Ms: after
      ? (beatErrors(
          after.map((b) => b.ms),
          kicks,
        )?.p90 ?? null)
      : null,
    otherTempo:
      first.fitted !== null &&
      programBpm !== undefined &&
      Math.abs(first.fitted.bpm - programBpm) / programBpm >= SAME_TEMPO_RATIO,
    secondPassMoves,
  }
}

// cueAutoMark.ts autoMarkOne then acceptOne with every proposal taken, on a track with nothing
// queued: what pressing Auto mark and Accept in the list would leave, with no taste learned.
function autoReading(db: Db, share: string, id: string, read: TrackCues): TrackReading['auto'] {
  const words = readCueWaveDetail(db, share, id)
  if (!words) return { kind: 'noWave' }
  const grid = withCutFirstBeat(read.grid)
  const found = dropsOnGrid(
    { grid: read.grid, phrases: read.phrases, words },
    grid,
    null,
    read.soundFromMs,
  )
  const open = withoutCallInBar(found, read.cues, grid)
  if (open.length === 0) return { kind: 'none' }
  const baseline = read.cues.map(({ id: cueId, ms, kind, color }) => ({
    id: cueId,
    ms,
    kind,
    color,
  }))
  const kept = startDraft(
    baseline,
    FLOW_ID,
    read.cues.filter((c) => c.loop).map((c) => c.id),
  )
  const beats = beatsOfDraft(kept, read)
  const accepted = acceptOnDraft(
    kept,
    open.map((p) => p.ms),
    beats,
    {
      beats: beats.map((b) => b.ms),
      snapTo: quantizePoints(beats, quantizeOf(read, DEFAULT_CUE_QUANTIZE)),
      strong: read.strong,
      phrases: read.phrases,
      soundFromMs: read.soundFromMs,
      flows: BUNDLED_FLOWS,
      lettersByTime: true,
      slots: CUE_SLOTS.rekordbox,
    },
    FLOW_ID,
    false,
  )
  const wanted = wantedOfDraft(accepted.cues)
  const added = wanted.filter((c) => c.id === undefined)
  const changed = baseline.filter(
    (b) => !wanted.some((w) => w.id === b.id && w.ms === b.ms && w.kind === b.kind),
  ).length
  if (added.length === 0 && changed === 0) return { kind: 'none' }
  return { kind: 'marked', added: cueCounts(added, beats, read), changed }
}

async function ownReading(app: CorpusApp, file: string, locked: Beat[]): Promise<OwnReading> {
  const own = await app.ownGrid(file)
  if (!own || own.beats.length === 0) return { kind: 'none' }
  const lockedBpm = editableGridOf(locked)?.bpm
  const lines = locked.map((b) => b.ms)
  const from = lines[0]
  const to = lines[lines.length - 1]
  const ones = own.beats.filter((b) => b.beat === 1 && b.ms >= from && b.ms <= to)
  return {
    kind: 'measured',
    tempoDiffBpm:
      lockedBpm === undefined ? Number.POSITIVE_INFINITY : Math.abs(own.bpm - lockedBpm),
    p90Ms:
      beatErrors(
        own.beats.filter((b) => b.ms >= from && b.ms <= to).map((b) => b.ms),
        lines,
      )?.p90 ?? Number.POSITIVE_INFINITY,
    barRight: ones.length > 0 && ones.every((b) => locked[nearestBeat(lines, b.ms)].beat === 1),
    sure: gridIsSure(own.signals),
  }
}

class TimedOut extends Error {}

// A dead network mount leaves stat and open waiting for ever. The track is given up and counted
// once its time is over; the call it waited on is left to settle on its own, unheard.
function within<T>(ms: number, work: Promise<T>): Promise<T> {
  work.catch(() => {})
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimedOut()), ms)
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

export interface TrackLimits {
  // To learn whether the music file is there.
  fileMs: number
  // For everything read from it: its head, its decodes and Surco's own analysis.
  trackMs: number
}
export const TRACK_LIMITS: TrackLimits = { fileMs: 30_000, trackMs: 15 * 60_000 }

const fileThere = (file: string | null, limits: TrackLimits): Promise<boolean> =>
  file
    ? within(
        limits.fileMs,
        stat(file).then(
          () => true,
          () => false,
        ),
      )
    : Promise.resolve(false)

export async function measureTrack(
  app: CorpusApp,
  db: Db,
  share: string,
  row: Row,
  limits: TrackLimits = TRACK_LIMITS,
): Promise<TrackReading> {
  const id = String(row.ID)
  const locked = row.Analysed === LOCKED
  let read: TrackCues | null
  try {
    read = readTrackCues(db, share, id, { wave: false })
  } catch {
    return { locked, failed: 'analysisRead' }
  }
  if (!read) return { locked, failed: 'analysisRead' }
  if (!read.analysed || read.grid.length === 0) return { locked, failed: 'noAnalysis' }
  const file = row.FolderPath
  try {
    if (!file || !(await fileThere(file, limits))) return { locked, failed: 'noFile' }
  } catch {
    return { locked, failed: 'timeout' }
  }
  const cues = cueCounts(read.cues, read.grid, read)
  let auto: TrackReading['auto']
  try {
    auto = autoReading(db, share, id, read)
  } catch {
    return { locked, failed: 'analysisRead' }
  }
  const heard = async () => {
    const leadMs = await app.shiftOfFile(file, row.SampleRate || 44100)
    const analysisPath =
      (
        db
          .prepare(
            'SELECT AnalysisDataPath FROM djmdContent WHERE ID = ? AND coalesce(rb_local_deleted, 0) = 0',
          )
          .get(id) as { AnalysisDataPath: string | null } | undefined
      )?.AnalysisDataPath ?? null
    const heardAs = (beats: number[]) => heardStoredGrid(share, analysisPath, beats)
    const grid = await gridReading(hearing(app, file, leadMs, heardAs), read)
    const own = locked ? await ownReading(app, file, read.grid) : undefined
    return { grid, own }
  }
  try {
    const { grid, own } = await within(limits.trackMs, heard())
    return { locked, grid, cues, auto, ...(own ? { own } : {}) }
  } catch (err) {
    return { locked, failed: err instanceof TimedOut ? 'timeout' : 'audio' }
  }
}

// What a run would reach, without hearing anything: the tracks chosen and whether their files
// answer.
async function dryRunOf(chosen: Row[], inCopy: number, io: CorpusIo): Promise<string[]> {
  const files = { there: 0, missing: 0, timeout: 0 }
  for (const [i, row] of chosen.entries()) {
    try {
      if (await fileThere(row.FolderPath, TRACK_LIMITS)) files.there++
      else files.missing++
    } catch {
      files.timeout++
    }
    io.progress(i + 1, chosen.length)
  }
  return [
    'Prueba sin oír nada, solo recuentos',
    '',
    'Pistas',
    row('en la copia', inCopy),
    row('elegidas', chosen.length),
    row('con fichero de audio', files.there, chosen.length),
    row('sin fichero de audio', files.missing, chosen.length),
    row('el disco no respondió a tiempo', files.timeout, chosen.length),
    row('con la rejilla bloqueada por el DJ', chosen.filter((r) => r.Analysed === LOCKED).length),
  ]
}

// Work abandoned on a track that timed out can hold a decode or a file open and keep the process,
// and the lock its wrapper holds, alive after the report. So the process is ended, but only once
// every stream has taken in all that was written to it: ending sooner cuts a piped report short.
export function exitAfterDrain(
  streams: { write: (chunk: string, done: () => void) => unknown }[],
  exit: (code: number) => void,
  code: number,
): void {
  let left = streams.length
  for (const stream of streams)
    stream.write('', () => {
      if (--left === 0) exit(code)
    })
}

export interface CorpusIo {
  app: CorpusApp
  homes: string[]
  print: (line: string) => void
  fail: (line: string) => void
  progress: (done: number, total: number) => void
  writeReport: (path: string, text: string) => void
}

export async function runCorpus(argv: string[], io: CorpusIo): Promise<number> {
  const parsed = parseCorpusArgs(argv)
  if (parsed.kind === 'help') {
    io.print(CORPUS_HELP)
    return 0
  }
  if (parsed.kind === 'error') {
    io.fail(`${parsed.message}\n\n${CORPUS_HELP}`)
    return 1
  }
  const { options } = parsed
  const refusal = refusalOf(options, { homes: io.homes, ...diskProbe })
  if (refusal) {
    io.fail(refusal)
    return 1
  }
  const db = io.app.openDb(options.db)
  if (!db) {
    io.fail('La copia no se abre como base de datos de rekordbox')
    return 1
  }
  try {
    const rows = db
      .prepare(
        `SELECT ID, FolderPath, SampleRate, Analysed FROM djmdContent
          WHERE coalesce(rb_local_deleted, 0) = 0 AND FileType <> 25`,
      )
      .all() as Row[]
    const byId = new Map(rows.map((r) => [String(r.ID), r]))
    const chosen = sampleIds([...byId.keys()], options)
    if (options.dryRun) {
      const report = await dryRunOf(
        chosen.map((id) => byId.get(id) as Row),
        rows.length,
        io,
      )
      for (const line of report) io.print(line)
      if (options.out) io.writeReport(options.out, `${report.join('\n')}\n`)
      return 0
    }
    const tally = emptyTally(io.app.engine)
    let next = 0
    let done = 0
    const worker = async () => {
      while (next < chosen.length) {
        const row = byId.get(chosen[next++]) as Row
        addReading(tally, await measureTrack(io.app, db, options.share, row))
        io.progress(++done, chosen.length)
      }
    }
    await Promise.all(Array.from({ length: options.concurrency }, worker))
    const report = reportOf(tally, rows.length)
    for (const line of report) io.print(line)
    if (options.out) io.writeReport(options.out, `${report.join('\n')}\n`)
    return 0
  } finally {
    db.close()
  }
}
