import { type WritableProgram, writableInOrder } from '../../shared/djProgram'
import type { OutputFormat, Settings } from '../../shared/types'
import type { VerifyDetailKey } from '../../shared/verification'

export type Origin =
  | 'wav16'
  | 'wav24'
  | 'wav32f'
  | 'wav16in24'
  | 'wav96up'
  | 'aif'
  | 'aiff'
  | 'flac'
  | 'alac'
  | 'aac'
  | 'mp3x'
  | 'mp3n'
  | 'mp3j'
export type FileDest = 'folder' | 'beside' | 'overwrite' | 'appleMusic' | 'appleMusicCopy'
export const MATRIX_PROGRAMS = writableInOrder(['rekordbox', 'engine', 'traktor', 'virtualdj'])

export type MatrixProgram = WritableProgram

export type Programs = MatrixProgram | 'music' | 'all'
export type CellState = 'closed' | 'open' | 'retry'
export type Quality =
  | 'source'
  | 'rate48'
  | 'rate44'
  | 'bits16'
  | 'bits24'
  | 'bitsSource'
  | 'corrected'
  | 'normalize'
  | 'trim'
export type InvariantName =
  | 'format'
  | 'pcm'
  | 'points'
  | 'cues'
  | 'playlists'
  | 'tags'
  | 'cover'
  | 'unique'
  | 'collateral'
  | 'names'
export type SabotageId = string

export interface Cell {
  id: string
  layer: 'C' | 'D' | 'Q' | 'K' | 'S' | 'R' | 'U'
  name: string
  origin: Origin
  target: OutputFormat
  dest: FileDest
  programs: Programs
  state: CellState
  quality: Quality
  settings?: Partial<Settings>
  sabotage?: SabotageId
  expectedKey?: VerifyDetailKey
  // What the cell is known to break, with expectedKey naming how the self-check says so: the
  // result is judged against exactly this set.
  expectBroken?: { invariant: InvariantName; why: string }[]
  // keptBy: the programs that list the track and cannot follow a rename, unsynced or synced and
  // open. The rename is refused, the tags go onto the file under its own name, and the DJ is
  // told which programs held it: renamed anyway, the DJ ended with two files.
  edit?: { rename?: string; title?: string; keptBy?: MatrixProgram[] }
  // «Actualizar» in the editor on the library copy, in place of a conversion.
  update?: true
  // No library lists the track: only a loose track has a destination of its own, so only it
  // goes to the output folder, and only its source may be removed once it is there.
  loose?: true
  core: boolean
}

type Row = Omit<Cell, 'layer' | 'core' | 'name'> & { name?: string; core?: boolean }

const ORIGINS: Origin[] = [
  'wav16',
  'wav24',
  'aif',
  'aiff',
  'flac',
  'alac',
  'aac',
  'mp3x',
  'mp3n',
  'mp3j',
]
const TARGETS: OutputFormat[] = ['aiff', 'wav', 'flac', 'alac', 'mp3']

const ORIGIN_NAME: Record<Origin, string> = {
  wav16: 'WAV 16 bits',
  wav24: 'WAV 24 bits a 96 kHz',
  wav32f: 'WAV 32 bits en coma flotante',
  wav16in24: 'WAV de 16 bits dentro de 24',
  wav96up: 'WAV 24 bits a 96 kHz remuestreado desde 44,1 kHz',
  aif: 'AIF',
  aiff: 'AIFF',
  flac: 'FLAC',
  alac: 'ALAC',
  aac: 'AAC',
  mp3x: 'MP3 con cabecera Xing',
  mp3n: 'MP3 sin cabecera Xing',
  mp3j: 'MP3 con basura delante',
}
const TARGET_NAME: Record<OutputFormat, string> = {
  aiff: 'AIFF',
  wav: 'WAV',
  flac: 'FLAC',
  alac: 'ALAC',
  mp3: 'MP3',
}
const DEST_NAME: Record<FileDest, string> = {
  folder: 'en carpeta',
  beside: 'junto al original',
  overwrite: 'sobre el original',
  appleMusic: 'a Music',
  appleMusicCopy: 'a Music con copia en carpeta',
}
const PROGRAMS_NAME: Record<Programs, string> = {
  rekordbox: 'con rekordbox',
  engine: 'con Engine',
  traktor: 'con Traktor',
  virtualdj: 'con VirtualDJ',
  music: 'con Music',
  all: 'con rekordbox, Engine, Traktor y VirtualDJ',
}
const STATE_NAME: Record<CellState, string> = {
  closed: '',
  open: ', programa abierto hasta el final',
  retry: ', primera lectura fallida y Reintentar',
}
const QUALITY_NAME: Record<Quality, string> = {
  source: '',
  rate48: ' a 48 kHz',
  rate44: ' a 44,1 kHz',
  bits16: ' a 16 bits',
  bits24: ' a 24 bits',
  bitsSource: ' con la profundidad del original',
  corrected: ' con profundidad y frecuencia corregidas',
  normalize: ' normalizado',
  trim: ' sin los 2 s de silencio inicial',
}

function described(row: Row): string {
  return `${ORIGIN_NAME[row.origin]} a ${TARGET_NAME[row.target]}${QUALITY_NAME[row.quality]} ${DEST_NAME[row.dest]} ${PROGRAMS_NAME[row.programs]}${STATE_NAME[row.state]}`
}

function cell(layer: Cell['layer'], row: Row): Cell {
  return { ...row, layer, name: row.name ?? described(row), core: row.core ?? false }
}

const CORE_C = new Set(['flac>aiff', 'aiff>wav', 'wav16>flac', 'mp3n>aiff', 'flac>mp3'])

const LAYER_C: Cell[] = TARGETS.flatMap((target) =>
  ORIGINS.map((origin) =>
    cell('C', {
      id: `C-${origin}-${target}`,
      origin,
      target,
      dest: 'folder',
      programs: 'all',
      state: 'closed',
      quality: 'source',
      core: CORE_C.has(`${origin}>${target}`),
    }),
  ),
)

const CONVERSION = {
  keep: { origin: 'aiff', target: 'wav' },
  toLossy: { origin: 'flac', target: 'mp3' },
  fromLossy: { origin: 'mp3n', target: 'aiff' },
} as const

const PAIRWISE: [FileDest, Programs, CellState, keyof typeof CONVERSION, boolean?][] = [
  ['folder', 'rekordbox', 'closed', 'keep'],
  ['folder', 'engine', 'open', 'fromLossy'],
  ['folder', 'traktor', 'retry', 'toLossy'],
  ['folder', 'all', 'open', 'fromLossy'],
  ['beside', 'rekordbox', 'open', 'toLossy'],
  ['beside', 'engine', 'retry', 'keep'],
  ['beside', 'traktor', 'closed', 'fromLossy'],
  ['beside', 'all', 'retry', 'keep'],
  ['overwrite', 'rekordbox', 'retry', 'fromLossy'],
  ['overwrite', 'engine', 'closed', 'toLossy', true],
  ['overwrite', 'traktor', 'open', 'keep'],
  ['overwrite', 'all', 'closed', 'toLossy', true],
  ['appleMusic', 'rekordbox', 'closed', 'keep'],
  ['appleMusic', 'engine', 'open', 'fromLossy'],
  ['appleMusic', 'traktor', 'retry', 'toLossy'],
  ['appleMusic', 'music', 'closed', 'keep', true],
  ['appleMusic', 'all', 'open', 'fromLossy'],
  ['appleMusicCopy', 'rekordbox', 'open', 'toLossy'],
  ['appleMusicCopy', 'engine', 'retry', 'keep'],
  ['appleMusicCopy', 'traktor', 'closed', 'fromLossy'],
  ['appleMusicCopy', 'music', 'open', 'toLossy'],
  ['appleMusicCopy', 'all', 'retry', 'keep'],
  ['appleMusic', 'music', 'retry', 'fromLossy'],
  ['folder', 'traktor', 'closed', 'keep'],
  ['beside', 'traktor', 'closed', 'keep'],
  ['beside', 'all', 'closed', 'keep', true],
  ['appleMusicCopy', 'music', 'closed', 'keep'],
  ['overwrite', 'all', 'closed', 'keep'],
  ['folder', 'virtualdj', 'closed', 'fromLossy'],
  ['folder', 'virtualdj', 'open', 'keep'],
  ['beside', 'virtualdj', 'retry', 'toLossy'],
  ['beside', 'virtualdj', 'closed', 'keep'],
  ['overwrite', 'virtualdj', 'closed', 'toLossy'],
  ['appleMusic', 'virtualdj', 'closed', 'keep'],
  ['appleMusicCopy', 'virtualdj', 'open', 'fromLossy'],
]

const LAYER_D: Cell[] = PAIRWISE.map(([dest, programs, state, conversion, core], i) =>
  cell('D', {
    id: `D${String(i + 1).padStart(2, '0')}`,
    ...CONVERSION[conversion],
    dest,
    programs,
    state,
    quality: 'source',
    core,
  }),
)

const LAYER_Q: Cell[] = (
  ['rate48', 'rate44', 'bits16', 'bits24', 'corrected', 'normalize', 'trim'] as const
).flatMap((quality) =>
  (
    [
      ['wav24', 'aiff'],
      ['wav24', 'wav'],
      ['flac', 'flac'],
      ['mp3n', 'wav'],
      ['wav32f', 'wav'],
      ['wav16in24', 'wav'],
    ] as const
  ).map(([origin, target]) =>
    cell('Q', {
      id: `Q-${quality}-${origin}${origin === 'wav24' && target === 'wav' ? '-kept' : ''}`,
      origin,
      target,
      dest: 'folder',
      programs: 'all',
      state: 'closed',
      quality,
    }),
  ),
)

const LAYER_Q_EXTRA: Cell[] = [
  cell('Q', {
    id: 'Q-bitsSource-wav32f',
    origin: 'wav32f',
    target: 'wav',
    dest: 'folder',
    programs: 'all',
    state: 'closed',
    quality: 'bitsSource',
  }),
  cell('Q', {
    id: 'Q-corrected-wav96up',
    origin: 'wav96up',
    target: 'wav',
    dest: 'folder',
    programs: 'all',
    state: 'closed',
    quality: 'corrected',
  }),
]

const K_ROWS: Row[] = [
  {
    id: 'K01',
    name: 'AIFF a WAV a Music con la entrada del AIFF ya etiquetada, el WAV entra como entrada nueva y la vieja no queda',
    origin: 'aiff',
    target: 'wav',
    dest: 'appleMusic',
    programs: 'music',
    state: 'closed',
    quality: 'source',
  },
  {
    id: 'K02',
    name: 'WAV a AIFF a Music con la entrada del WAV ya en la biblioteca, sin quedarse con la entrada vieja',
    origin: 'wav16',
    target: 'aiff',
    dest: 'appleMusic',
    programs: 'music',
    state: 'closed',
    quality: 'source',
  },
  {
    id: 'K03',
    name: 'FLAC a WAV a Music con carpeta multimedia, sin Unknown Artist y con los tags que Music no escribe en el WAV',
    origin: 'flac',
    target: 'wav',
    dest: 'appleMusic',
    programs: 'music',
    state: 'closed',
    quality: 'source',
  },
  {
    id: 'K04',
    name: 'AIFF a WAV con las mismas muestras conserva el análisis de rekordbox',
    origin: 'aiff',
    target: 'wav',
    dest: 'folder',
    programs: 'rekordbox',
    state: 'closed',
    quality: 'source',
    core: true,
  },
  {
    id: 'K05',
    name: 'FLAC a MP3 a Music conserva el grouping en TIT1 y GRP1',
    origin: 'flac',
    target: 'mp3',
    dest: 'appleMusic',
    programs: 'music',
    state: 'closed',
    quality: 'source',
  },
  {
    id: 'K06',
    name: 'FLAC a MP3 escribe pista 3 de 12, disco 1 de 2 y la posición de vinilo A2',
    origin: 'flac',
    target: 'mp3',
    dest: 'folder',
    programs: 'all',
    state: 'closed',
    quality: 'source',
  },
  {
    id: 'K07',
    name: 'AIFF a WAV encuentra la fila de rekordbox guardada con el nombre en NFD',
    origin: 'aiff',
    target: 'wav',
    dest: 'folder',
    programs: 'rekordbox',
    state: 'closed',
    quality: 'source',
  },
  {
    id: 'K08',
    name: 'AIFF a WAV con dos filas de rekordbox para el mismo fichero por el enlace de Music mueve las dos al fichero nuevo',
    origin: 'aiff',
    target: 'wav',
    dest: 'folder',
    programs: 'rekordbox',
    state: 'closed',
    quality: 'source',
  },
  {
    id: 'K09',
    name: 'MP3 con cabecera Xing a FLAC deja los cues donde estaban',
    origin: 'mp3x',
    target: 'flac',
    dest: 'folder',
    programs: 'all',
    state: 'closed',
    quality: 'source',
    core: true,
  },
  {
    id: 'K10',
    name: 'FLAC a AIFF sin el silencio inicial y con Reintentar mueve los cues una sola vez',
    origin: 'flac',
    target: 'aiff',
    dest: 'folder',
    programs: 'all',
    state: 'retry',
    quality: 'trim',
    core: true,
  },
  {
    id: 'K11',
    name: 'FLAC a FLAC sobre el original, que es su propio origen',
    origin: 'flac',
    target: 'flac',
    dest: 'overwrite',
    programs: 'all',
    state: 'closed',
    quality: 'source',
  },
  {
    id: 'K12',
    name: 'FLAC a AIFF junto al original con el nombre ya ocupado, todos los programas apuntan al (2)',
    origin: 'flac',
    target: 'aiff',
    dest: 'beside',
    programs: 'all',
    state: 'closed',
    quality: 'source',
  },
  {
    id: 'K13',
    name: 'MP3 sin cabecera Xing a AIFF conservando los MP3 se queda en MP3 en su sitio',
    origin: 'mp3n',
    target: 'aiff',
    dest: 'folder',
    programs: 'all',
    state: 'closed',
    quality: 'source',
    settings: { keepMp3Sources: true },
  },
  {
    id: 'K14',
    name: 'FLAC a AIFF con rekordbox abierto todo el lote pasa de en cola a pendiente y a aplicado sin marca intermedia',
    origin: 'flac',
    target: 'aiff',
    dest: 'folder',
    programs: 'rekordbox',
    state: 'open',
    quality: 'source',
    core: true,
  },
  {
    id: 'K15',
    name: 'WAV suelto a AIFF en carpeta quitando el origen, el WAV pasa a Originales y solo queda el AIFF',
    origin: 'wav16',
    target: 'aiff',
    dest: 'folder',
    programs: 'rekordbox',
    state: 'closed',
    quality: 'source',
    settings: { removeSourceAfterOutput: true },
    loose: true,
  },
  {
    id: 'K16',
    name: 'AIFF suelto copiado a la carpeta quitando el origen, el de la entrada pasa a Originales',
    origin: 'aiff',
    target: 'aiff',
    dest: 'folder',
    programs: 'rekordbox',
    state: 'closed',
    quality: 'source',
    settings: { removeSourceAfterOutput: true },
    loose: true,
  },
  {
    id: 'K17',
    name: 'AIFF de la biblioteca a AIFF con el ajuste de quitar el origen se queda en su sitio para los programas',
    origin: 'aiff',
    target: 'aiff',
    dest: 'folder',
    programs: 'all',
    state: 'closed',
    quality: 'source',
    settings: { removeSourceAfterOutput: true },
  },
]

const LAYER_K: Cell[] = K_ROWS.map((row) => cell('K', row))

const SABOTAGE_BASE: Record<'file' | 'music' | MatrixProgram, Row> = {
  file: {
    id: '',
    origin: 'flac',
    target: 'aiff',
    dest: 'folder',
    programs: 'rekordbox',
    state: 'closed',
    quality: 'source',
  },
  music: {
    id: '',
    origin: 'flac',
    target: 'aiff',
    dest: 'appleMusic',
    programs: 'music',
    state: 'closed',
    quality: 'source',
  },
  rekordbox: {
    id: '',
    origin: 'flac',
    target: 'aiff',
    dest: 'folder',
    programs: 'rekordbox',
    state: 'closed',
    quality: 'source',
  },
  engine: {
    id: '',
    origin: 'flac',
    target: 'aiff',
    dest: 'folder',
    programs: 'engine',
    state: 'closed',
    quality: 'source',
  },
  traktor: {
    id: '',
    origin: 'flac',
    target: 'aiff',
    dest: 'beside',
    programs: 'traktor',
    state: 'closed',
    quality: 'source',
  },
  virtualdj: {
    id: '',
    origin: 'flac',
    target: 'aiff',
    dest: 'folder',
    programs: 'virtualdj',
    state: 'closed',
    quality: 'source',
  },
}

const CORE_SABOTAGES = new Set([
  'filePcmDiffers',
  'fileTagDiffers',
  'rekordboxStillOld',
  'engineSizeDiffers',
  'traktorStillOld',
  'musicDuplicate',
])

const KEYED: [keyof typeof SABOTAGE_BASE, VerifyDetailKey, string][] = [
  ['file', 'fileMissing', 'el fichero convertido borrado'],
  ['file', 'fileWrongFormat', 'el fichero convertido cambiado a otro contenedor'],
  ['file', 'fileTruncated', 'el fichero convertido truncado a la mitad'],
  ['file', 'filePcmDiffers', 'una muestra del fichero convertido cambiada'],
  ['file', 'fileTagDiffers', 'el título del fichero convertido cambiado'],
  ['file', 'fileNoCover', 'la carátula del fichero convertido quitada'],
  ['music', 'musicMissing', 'la entrada nueva de Music borrada'],
  ['music', 'musicWrongFile', 'la entrada de Music apuntando a otro fichero'],
  ['music', 'musicDuplicate', 'una segunda entrada de Music para el mismo fichero'],
  ['music', 'musicTagDiffers', 'otro título en la entrada de Music'],
  ['music', 'musicPlaylistLost', 'la entrada de Music sacada de una playlist'],
  ['rekordbox', 'rekordboxStillOld', 'la fila de rekordbox devuelta a la ruta vieja'],
  ['rekordbox', 'rekordboxMissing', 'la fila de rekordbox borrada'],
  ['rekordbox', 'rekordboxAmbiguous', 'la fila de rekordbox duplicada'],
  ['rekordbox', 'rekordboxSizeDiffers', 'un tamaño erróneo en la fila de rekordbox'],
  ['rekordbox', 'rekordboxCuesLost', 'un cue de rekordbox borrado durante la escritura'],
  [
    'rekordbox',
    'rekordboxCuesMisplaced',
    'un cue de rekordbox movido 500 ms durante la escritura sin cambiar cuántos hay',
  ],
  ['rekordbox', 'rekordboxAnalysisEmptied', 'el análisis de rekordbox vaciado'],
  [
    'rekordbox',
    'rekordboxPlaylistMissing',
    'un enlace de playlist de rekordbox borrado durante la escritura',
  ],
  ['engine', 'engineStillOld', 'la pista de Engine devuelta a la ruta vieja'],
  ['engine', 'engineMissing', 'la pista de Engine borrada'],
  ['engine', 'engineSizeDiffers', 'un tamaño erróneo en la pista de Engine'],
  ['engine', 'enginePerformanceChanged', 'los hot cues de Engine tocados'],
  ['traktor', 'traktorStillOld', 'la entrada de Traktor devuelta a la ruta vieja'],
  ['traktor', 'traktorMissing', 'la entrada de Traktor borrada'],
  ['traktor', 'traktorAmbiguous', 'la entrada de Traktor duplicada'],
  ['traktor', 'traktorPlaylistMissing', 'la clave de una playlist de Traktor rota'],
]

const LAYER_S: Cell[] = [
  ...KEYED.map(([place, key, what]) =>
    cell('S', {
      ...SABOTAGE_BASE[place],
      id: `S-${key}`,
      name: `Avería tras convertir, ${what}`,
      sabotage: key,
      expectedKey: key,
      core: CORE_SABOTAGES.has(key),
    }),
  ),
]

const R_ROWS: Row[] = [
  {
    id: 'R01',
    name: 'Renombrar un MP3 en su sitio con todos los programas sincronizados, todos siguen al nombre nuevo',
    origin: 'mp3n',
    target: 'mp3',
    dest: 'overwrite',
    programs: 'all',
    state: 'closed',
    quality: 'source',
    edit: { rename: 'Artista - Café Olé renombrada' },
  },
  {
    id: 'R02',
    name: 'Cambiar el título de un AIFF en su sitio con todos los programas sincronizados, todos muestran el título nuevo',
    origin: 'aiff',
    target: 'aiff',
    dest: 'overwrite',
    programs: 'all',
    state: 'closed',
    quality: 'source',
    edit: { title: 'Café Olé (Título nuevo)' },
  },
  {
    id: 'R03',
    name: 'Renombrar un MP3 en su sitio sincronizando solo rekordbox conserva el nombre, porque Engine, Traktor y VirtualDJ no pueden seguirlo, y deja un solo archivo',
    origin: 'mp3n',
    target: 'mp3',
    dest: 'overwrite',
    programs: 'rekordbox',
    state: 'closed',
    quality: 'source',
    edit: {
      rename: 'Artista - Café Olé solo rekordbox',
      keptBy: ['engine', 'traktor', 'virtualdj'],
    },
  },
  {
    id: 'R04',
    name: 'Renombrar y retitular un AIFF en su sitio con los programas abiertos conserva el nombre y deja el título nuevo en todos al cerrarse',
    origin: 'aiff',
    target: 'aiff',
    dest: 'overwrite',
    programs: 'all',
    state: 'open',
    quality: 'source',
    edit: {
      rename: 'Artista - Café Olé con todo abierto',
      title: 'Café Olé (Abierto)',
      keptBy: ['rekordbox', 'engine', 'traktor', 'virtualdj'],
    },
  },
  {
    id: 'R05',
    name: 'Renombrar y retitular en su sitio una pista de Apple Music que los programas DJ sin sincronizar también usan conserva el nombre, y Music muestra el título nuevo',
    origin: 'mp3n',
    target: 'mp3',
    dest: 'overwrite',
    programs: 'music',
    state: 'closed',
    quality: 'source',
    edit: {
      rename: 'Artista - Café Olé en Music',
      title: 'Café Olé (En Music)',
      keptBy: ['rekordbox', 'engine', 'traktor', 'virtualdj'],
    },
  },
]

const LAYER_R: Cell[] = R_ROWS.map((row) => cell('R', row))

const U_ROWS: Pick<Row, 'id' | 'name' | 'origin' | 'target' | 'quality'>[] = [
  {
    id: 'U01',
    name: 'Actualizar la copia WAV 24 bits a 96 kHz de la biblioteca con 16 bits fijos la reescribe a 16 bits en su sitio',
    origin: 'wav24',
    target: 'wav',
    quality: 'bits16',
  },
  {
    id: 'U02',
    name: 'Actualizar la copia WAV 16 bits de la biblioteca con 48 kHz fijos la reescribe a 48 kHz en su sitio',
    origin: 'wav16',
    target: 'wav',
    quality: 'rate48',
  },
  {
    id: 'U03',
    name: 'Actualizar la copia MP3 de la biblioteca con 48 kHz fijos deja su audio intacto',
    origin: 'mp3n',
    target: 'mp3',
    quality: 'rate48',
  },
  {
    id: 'U04',
    name: 'Actualizar la copia FLAC de la biblioteca con la normalización activada no la normaliza',
    origin: 'flac',
    target: 'flac',
    quality: 'normalize',
  },
]

const LAYER_U: Cell[] = U_ROWS.map((row) =>
  cell('U', { ...row, dest: 'folder', programs: 'all', state: 'closed', update: true }),
)

export const CELLS: Cell[] = [
  ...LAYER_C,
  ...LAYER_D,
  ...LAYER_Q,
  ...LAYER_Q_EXTRA,
  ...LAYER_K,
  ...LAYER_S,
  ...LAYER_R,
  ...LAYER_U,
]

export interface CellGroup {
  key: string
  cells: Cell[]
}

function batchKey(cell: Cell): string {
  if (cell.sabotage || cell.layer === 'K' || cell.layer === 'R' || cell.layer === 'U')
    return cell.id
  const base = `${cell.target} ${cell.dest} ${cell.programs} ${cell.state} ${cell.quality}`
  return cell.settings ? `${base} ${JSON.stringify(cell.settings)}` : base
}

export function groupsOf(cells: Cell[]): CellGroup[] {
  const groups = new Map<string, Cell[]>()
  for (const cell of cells) {
    const key = batchKey(cell)
    groups.set(key, [...(groups.get(key) ?? []), cell])
  }
  return [...groups].map(([key, members]) => ({ key, cells: members }))
}

const QUALITY_SETTINGS: Record<Quality, Partial<Settings>> = {
  source: {},
  rate48: { outputSampleRate: '48000' },
  rate44: { outputSampleRate: '44100' },
  bits16: { outputBitDepth: '16' },
  bits24: { outputBitDepth: '24' },
  bitsSource: { outputBitDepth: 'source' },
  corrected: { outputBitDepth: 'corrected', outputSampleRate: 'corrected' },
  normalize: { normalize: { mode: 'loudness', targetLufs: -14, truePeakDb: -1, peakDb: -1 } },
  trim: {},
}

// Un valor de un ajuste de conversión sin celda es justo lo que dejó 16 fijos sin efecto en
// biblioteca sin que nadie lo viera: cada excepción dice por qué no hay celda.
export const MATRIX_EXEMPT: Record<string, string> = {}

// The conversion settings a cell runs with once its destination is set aside: the one place
// run.ts, the oracle and the coverage test read them from, so they cannot disagree.
export function cellSettings(cell: Cell): Partial<Settings> {
  return { ...qualitySettings(cell.quality), ...cell.settings }
}

export function qualitySettings(q: Quality): Partial<Settings> {
  return { keepMp3Sources: false, ...QUALITY_SETTINGS[q] }
}
