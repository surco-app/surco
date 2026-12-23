// @vitest-environment jsdom
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'

const usb = vi.hoisted(() => ({ stick: '', volume: null as unknown, events: [] as unknown[] }))

vi.mock('electron', async () => ({
  ...(await import('./electronFake')).electronFake(),
  BrowserWindow: {
    fromWebContents: () => null,
    getAllWindows: () => [
      {
        webContents: {
          isDestroyed: () => false,
          send: (channel: string, payload: unknown) => {
            if (channel === 'usb:event') usb.events.push(payload)
          },
        },
      },
    ],
  },
  dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
}))
vi.mock('../main/applemusic', async (original) => ({
  ...(await import('./fakeMusic')).appleMusicModule(await original()),
  scenarioFake: true,
}))
vi.mock('../main/appleMusicPlaylists', async () => (await import('./fakeMusic')).playlistsModule())
vi.mock('../main/appleMusicArtwork', async (original) =>
  (await import('./fakeMusic')).artworkModule(await original()),
)
vi.mock('../main/usbVolumes', () => ({
  systemVolumeSource: () => ({ idAt: async () => 'BATTERY-STICK' }),
  readVolumes: async () => [usb.volume],
  watchVolumes: () => {},
  stickHolder: async () => ({ by: 'empty', at: null }),
}))
vi.mock('../main/rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))

import { openRekordboxDb } from '../main/rekordboxDb'
import { writeRekordboxExportFixture } from '../main/rekordboxExportFixture'
import { isRekordboxRunning } from '../main/rekordboxProcess'
import { USB_PROGRAM_VIEW } from '../renderer/src/components/UsbExportModal'
import type { SettingsDestination } from '../renderer/src/lib/destination'
import type { UsbExportEvent, UsbPlanResult, UsbStartResult, UsbWarning } from '../shared/types'
import { registerUsb, STAGED_XML, type StickList, sticks, stickVolume } from './djPrograms/usb'
import { music } from './fakeMusic'
import { makeTrack, scenarioDir } from './fixtures'
import { type DjAsk, invokeMain, openSurco, type Scenario } from './harness'
import { REKORDBOX_FILE_TYPE } from './matrix/libraries'

const LIST = 'Cabina'
const LIST_ID = '70001'
const HOT_MS = 3000
const MEMORY_MS = 5000
const TOLERANCE_MS = 2
// What rekordbox counts before the first sample of an MP3 Surco encodes and not of a FLAC:
// one MPEG frame (rekordboxTimeline.ts). The cues have to land that much later on the MP3.
const MP3_LEAD_MS = (1152 / 44100) * 1000
const FLAC_TYPE = REKORDBOX_FILE_TYPE['.flac']
const MP3_TYPE = REKORDBOX_FILE_TYPE['.mp3']

const running = vi.mocked(isRekordboxRunning)
// The export's close dialog: the DJ says Close and rekordbox quits, as quitRekordbox waits for.
const exportCloses = async (): Promise<boolean> => {
  running.mockResolvedValue(false)
  return true
}

interface Row {
  id: string
  path: string
  fileType: number
  cuesMs: number[]
}

function rowsOf(db: string): Row[] {
  const open = openRekordboxDb(db, { readonly: true })
  if (!open) throw new Error('scenario: master.db unreadable')
  try {
    const rows = open
      .prepare(
        `SELECT ID AS id, FolderPath AS path, FileType AS fileType
           FROM djmdContent WHERE coalesce(rb_local_deleted, 0) = 0 ORDER BY ID`,
      )
      .all() as Omit<Row, 'cuesMs'>[]
    const cues = open.prepare(
      `SELECT InMsec FROM djmdCue WHERE ContentID = ? AND coalesce(rb_local_deleted, 0) = 0
        ORDER BY InMsec`,
    )
    return rows.map((r) => ({
      ...r,
      cuesMs: (cues.all(r.id) as { InMsec: number }[]).map((c) => c.InMsec),
    }))
  } finally {
    open.close()
  }
}

function listPaths(db: string): string[] {
  const open = openRekordboxDb(db, { readonly: true })
  if (!open) throw new Error('scenario: master.db unreadable')
  try {
    return (
      open
        .prepare(
          `SELECT c.FolderPath FROM djmdSongPlaylist s JOIN djmdContent c ON c.ID = s.ContentID
            WHERE s.PlaylistID = ? AND coalesce(s.rb_local_deleted, 0) = 0 ORDER BY s.TrackNo`,
        )
        .all(LIST_ID) as { FolderPath: string }[]
    ).map((r) => r.FolderPath)
  } finally {
    open.close()
  }
}

// The DJ's playlist as in the report: FLACs and an MP3, every one with a hot cue and a
// memory cue, and a stick of their own for each variant.
function library(name: string, flacCount: number) {
  const root = realpathSync(scenarioDir(name))
  const music = join(root, 'Música')
  const flacs = Array.from({ length: flacCount }, (_, i) =>
    makeTrack(join(music, `Pista flac ${i + 1}.flac`), {
      title: `Pista flac ${i + 1}`,
      artist: 'Surco Cabina',
      signal: 'kick',
    }),
  )
  const mp3 = makeTrack(join(music, 'Pista mp3.mp3'), {
    title: 'Pista mp3',
    artist: 'Surco Cabina',
    signal: 'kick',
  })
  const tracks = [
    ...flacs.map((path, i) => ({ path, id: String(60001 + i) })),
    { path: mp3, id: '60100' },
  ]
  const dir = join(root, 'rekordbox')
  mkdirSync(dir, { recursive: true })
  const db = join(dir, 'master.db')
  writeRekordboxExportFixture(db, {
    dbId: '123456789',
    content: tracks.map((t) => ({
      ID: t.id,
      FolderPath: t.path,
      FileType: REKORDBOX_FILE_TYPE[extname(t.path).toLowerCase()],
      Title: basename(t.path, extname(t.path)),
      Length: 8,
      FileSize: statSync(t.path).size,
      ArtistID: 'artist-1',
      Analysed: 1,
    })),
    artists: [{ ID: 'artist-1', Name: 'Surco Cabina' }],
    keys: [],
    playlists: [{ ID: LIST_ID, Name: LIST, Attribute: 0, ParentID: 'root', Seq: 1 }],
    links: tracks.map((t, i) => ({ PlaylistID: LIST_ID, ContentID: t.id, TrackNo: i + 1 })),
    cues: tracks.flatMap((t) => [
      { ContentID: t.id, InMsec: HOT_MS, OutMsec: -1, Kind: 1 },
      { ContentID: t.id, InMsec: MEMORY_MS, OutMsec: -1, Kind: 0 },
    ]),
    xml: true,
  })
  const stick = join(root, 'USB')
  mkdirSync(stick, { recursive: true })
  return { root, db, flacs, mp3, stick }
}

const request = () =>
  USB_PROGRAM_VIEW.rekordbox.request(
    [LIST_ID],
    { kind: 'volume', uuid: 'BATTERY-STICK' },
    { prune: false, settings: false },
  )

const pointAt = (stick: string): void => {
  usb.stick = stick
  usb.volume = stickVolume(stick)
}

async function summary(stick: string): Promise<UsbWarning[]> {
  pointAt(stick)
  const planned = await invokeMain<UsbPlanResult>('usb:plan', request())
  if (!planned.ok) throw new Error(`usb plan refused: ${planned.reason}`)
  return planned.plan.warnings
}

// Exportar in the modal: the real start, which closes rekordbox when it runs and reads
// master.db. The fake baken leaves the XML it was handed on the stick.
async function exportStick(stick: string): Promise<StickList | null> {
  pointAt(stick)
  const from = usb.events.length
  const started = await invokeMain<UsbStartResult>('usb:export', request())
  if (!started.ok) throw new Error(`usb export refused: ${started.reason}`)
  await vi.waitFor(
    () => {
      const done = (usb.events.slice(from) as UsbExportEvent[]).find((e) => e.type === 'finished')
      if (!done) throw new Error('usb export still running')
    },
    { timeout: 20_000 },
  )
  return sticks([]).pioneer.read(stick, LIST)
}

function stickKinds(stick: string): Record<string, string> {
  const xml = readFileSync(join(stick, STAGED_XML), 'utf8')
  return Object.fromEntries(
    [...xml.matchAll(/<TRACK TrackID="[^"]*"[^>]*?Name="([^"]*)"[^>]*?Kind="([^"]*)"/g)].map(
      (m) => [m[1], m[2]],
    ),
  )
}

const near = (actual: number[], expected: number[]): void => {
  expect(actual).toHaveLength(expected.length)
  for (const [i, ms] of actual.entries())
    expect(Math.abs(ms - expected[i]), `${ms}`).toBeLessThanOrEqual(TOLERANCE_MS)
}

const SHIFTED = [HOT_MS + MP3_LEAD_MS, MEMORY_MS + MP3_LEAD_MS]
const ORIGINAL = [HOT_MS, MEMORY_MS]
const mp3Of = (flac: string) => flac.replace(/\.flac$/, '.mp3')

// A FLAC rekordbox lists is a library row: next to the original it would be a copy, and only
// Replace in library moves its rekordbox row onto the MP3.
async function convert(
  lib: { db: string },
  paths: string[],
  destination: SettingsDestination | 'library',
  djAsk?: DjAsk,
): Promise<Scenario> {
  const surco = await openSurco({
    settings: {
      outputFormat: 'mp3',
      keepMp3Sources: true,
      autoApplyFilename: false,
      syncRekordbox: true,
      addToRekordbox: true,
      rekordboxDbPath: lib.db,
    },
    destination: destination === 'library' ? 'beside' : destination,
    djAsk,
  })
  await surco.drop(...paths)
  if (destination === 'library')
    for (const path of paths) surco.patchTrack(basename(path), { held: 'listed' })
  await surco.convertAll('confirm', 'mp3', destination === 'library' ? 'library' : undefined)
  return surco
}

beforeAll(() => {
  music.reset()
  registerUsb(scenarioDir('baken'), exportCloses)
})

describe.skipIf(process.platform !== 'darwin')('FLAC a MP3 y luego al USB', () => {
  describe('1. rekordbox cerrado, Sustituir en la biblioteca', () => {
    let lib: ReturnType<typeof library>
    let surco: Scenario
    let after: Row[]
    let list: StickList | null

    beforeAll(async () => {
      lib = library('flac-mp3-closed', 1)
      running.mockResolvedValue(false)
      surco = await convert(lib, lib.flacs, 'library')
      after = rowsOf(lib.db)
      list = await exportStick(lib.stick)
    }, 120_000)

    it('sin errores que vea el usuario', () => {
      expect(surco.errors).toEqual([])
    })

    it('reapunta la fila del FLAC al MP3 y mueve sus cues el adelanto del MP3', () => {
      const row = after.find((r) => r.id === '60001') as Row
      expect(row.path).toBe(mp3Of(lib.flacs[0]))
      expect(row.fileType).toBe(MP3_TYPE)
      near(row.cuesMs, SHIFTED)
    })

    it('lleva al USB el MP3 con los cues donde rekordbox los tiene', () => {
      const track = list?.tracks.find((t) => t.title === 'Pista flac 1')
      expect(track?.file).toBe(basename(mp3Of(lib.flacs[0])))
      near(track?.cuesMs ?? [], SHIFTED)
      expect(stickKinds(lib.stick)['Pista flac 1']).toBe('MP3 File')
    })
  })

  describe('2. rekordbox abierto al convertir, el cambio espera, y luego exportar', () => {
    let lib: ReturnType<typeof library>
    let whileOpen: Row[]
    let waiting: number
    let list: StickList | null
    let afterExport: Row[]
    let applied: Row[]
    let kinds: Record<string, string>

    beforeAll(async () => {
      lib = library('flac-mp3-open', 1)
      running.mockResolvedValue(true)
      const surco = await convert(lib, lib.flacs, 'library', {
        open: ['rekordbox'],
        close: () => running.mockResolvedValue(false),
      })
      whileOpen = rowsOf(lib.db)
      waiting = surco.rekordboxWaiting()
      list = await exportStick(lib.stick)
      kinds = stickKinds(lib.stick)
      afterExport = rowsOf(lib.db)
      await surco.rekordboxClosed()
      applied = rowsOf(lib.db)
    }, 120_000)

    it('deja el reapuntado esperando mientras rekordbox está abierto', () => {
      expect(waiting).toBe(1)
      expect(whileOpen.find((r) => r.id === '60001')).toMatchObject({
        path: lib.flacs[0],
        fileType: FLAC_TYPE,
      })
    })

    it('la exportación, que cierra rekordbox, aplica antes lo que esperaba', () => {
      expect(afterExport.find((r) => r.id === '60001')?.path).toBe(mp3Of(lib.flacs[0]))
    })

    it('lleva al USB el MP3 con los cues movidos, no el FLAC', () => {
      const track = list?.tracks.find((t) => t.title === 'Pista flac 1')
      expect(track?.file).toBe(basename(mp3Of(lib.flacs[0])))
      expect(kinds['Pista flac 1']).toBe('MP3 File')
      near(track?.cuesMs ?? [], SHIFTED)
    })

    it('al aplicarse por fin, master.db queda en el MP3 con los cues movidos', () => {
      const row = applied.find((r) => r.id === '60001') as Row
      expect(row.path).toBe(mp3Of(lib.flacs[0]))
      near(row.cuesMs, SHIFTED)
    })
  })

  describe('2b. rekordbox abierto al convertir, «Close now» en el aviso', () => {
    let lib: ReturnType<typeof library>
    let after: Row[]
    let list: StickList | null

    beforeAll(async () => {
      lib = library('flac-mp3-open-now', 1)
      running.mockResolvedValue(true)
      const surco = await convert(lib, lib.flacs, 'library', {
        open: ['rekordbox'],
        close: () => running.mockResolvedValue(false),
      })
      await window.api.dj.quitProgram('rekordbox')
      await surco.rekordboxClosed()
      after = rowsOf(lib.db)
      list = await exportStick(lib.stick)
    }, 120_000)

    it('master.db queda en el MP3 con los cues movidos', () => {
      const row = after.find((r) => r.id === '60001') as Row
      expect(row.path).toBe(mp3Of(lib.flacs[0]))
      near(row.cuesMs, SHIFTED)
    })

    it('el USB lleva el MP3 con los cues movidos', () => {
      const track = list?.tracks.find((t) => t.title === 'Pista flac 1')
      expect(track?.file).toBe(basename(mp3Of(lib.flacs[0])))
      near(track?.cuesMs ?? [], SHIFTED)
    })
  })

  describe('3. otra versión en rekordbox: el FLAC descargado no está, un MP3 viejo sí', () => {
    let root: string
    let db: string
    let flac: string
    let old: string
    let after: Row[]
    let playlist: string[]

    beforeAll(async () => {
      const lib = library('flac-mp3-other-version', 0)
      root = lib.root
      db = lib.db
      old = lib.mp3
      flac = makeTrack(join(root, 'Descargas', 'Pista mp3.flac'), {
        title: 'Pista mp3',
        artist: 'Surco Cabina',
        signal: 'kick',
      })
      running.mockResolvedValue(false)
      await convert(lib, [flac], 'beside')
      after = rowsOf(db)
      playlist = listPaths(db)
    }, 120_000)

    it('el MP3 nuevo entra en rekordbox como pista aparte', () => {
      const added = after.find((r) => r.path === mp3Of(flac))
      expect(added).toBeDefined()
      expect(added?.cuesMs).toEqual([])
    })

    it('la copia vieja conserva sus cues y sigue en la playlist', () => {
      expect(after.find((r) => r.path === old)?.cuesMs).toEqual(ORIGINAL)
      expect(playlist).toContain(old)
      expect(playlist).not.toContain(mp3Of(flac))
    })
  })

  describe('4. en lote: tres FLAC de la playlist a la vez', () => {
    let lib: ReturnType<typeof library>
    let surco: Scenario
    let after: Row[]
    let list: StickList | null

    beforeAll(async () => {
      lib = library('flac-mp3-batch', 3)
      running.mockResolvedValue(false)
      surco = await convert(lib, lib.flacs, 'library')
      after = rowsOf(lib.db)
      list = await exportStick(lib.stick)
    }, 180_000)

    it('sin errores que vea el usuario', () => {
      expect(surco.errors).toEqual([])
    })

    it('reapunta las tres filas al MP3 con los cues movidos', () => {
      for (const [i, flac] of lib.flacs.entries()) {
        const row = after.find((r) => r.id === String(60001 + i)) as Row
        expect(row.path, flac).toBe(mp3Of(flac))
        near(row.cuesMs, SHIFTED)
      }
    })

    it('el MP3 que ya estaba no se toca', () => {
      expect(after.find((r) => r.id === '60100')).toMatchObject({
        path: lib.mp3,
        cuesMs: ORIGINAL,
      })
    })

    it('el USB lleva los tres MP3 con los cues movidos y el MP3 de siempre', () => {
      expect(list?.tracks.map((t) => t.file)).toEqual([
        ...lib.flacs.map((f) => basename(mp3Of(f))),
        basename(lib.mp3),
      ])
      for (const t of list?.tracks.slice(0, 3) ?? []) near(t.cuesMs, SHIFTED)
      near(list?.tracks[3]?.cuesMs ?? [], ORIGINAL)
    })
  })

  describe('5. Sustituir el FLAC (convertir encima) con rekordbox cerrado', () => {
    let lib: ReturnType<typeof library>
    let surco: Scenario
    let after: Row[]
    let list: StickList | null

    beforeAll(async () => {
      lib = library('flac-mp3-overwrite', 1)
      running.mockResolvedValue(false)
      surco = await convert(lib, lib.flacs, 'overwrite')
      after = rowsOf(lib.db)
      list = await exportStick(lib.stick)
    }, 120_000)

    it('sin errores que vea el usuario', () => {
      expect(surco.errors).toEqual([])
    })

    it('el FLAC deja su sitio al MP3', () => {
      expect(existsSync(lib.flacs[0])).toBe(false)
      expect(existsSync(mp3Of(lib.flacs[0]))).toBe(true)
    })

    it('reapunta la fila al MP3 con los cues movidos', () => {
      const row = after.find((r) => r.id === '60001') as Row
      expect(row.path).toBe(mp3Of(lib.flacs[0]))
      near(row.cuesMs, SHIFTED)
    })

    it('el USB lleva el MP3 con los cues movidos', () => {
      const track = list?.tracks.find((t) => t.title === 'Pista flac 1')
      expect(track?.file).toBe(basename(mp3Of(lib.flacs[0])))
      near(track?.cuesMs ?? [], SHIFTED)
    })
  })

  describe('5b. Sustituir el FLAC con rekordbox abierto, «aplicar al cerrar», y luego exportar', () => {
    let lib: ReturnType<typeof library>
    let list: StickList | null
    let warnings: UsbWarning[]

    beforeAll(async () => {
      lib = library('flac-mp3-overwrite-open', 1)
      running.mockResolvedValue(true)
      await convert(lib, lib.flacs, 'overwrite', {
        open: ['rekordbox'],
        close: () => running.mockResolvedValue(false),
      })
      warnings = await summary(lib.stick)
      list = await exportStick(lib.stick)
    }, 120_000)

    it('el resumen no da la pista por perdida', () => {
      expect(warnings.find((w) => w.kind === 'unexportable')).toBeUndefined()
    })

    it('el USB lleva el MP3 con los cues movidos', () => {
      const track = list?.tracks.find((t) => t.title === 'Pista flac 1')
      expect(track?.file).toBe(basename(mp3Of(lib.flacs[0])))
      near(track?.cuesMs ?? [], SHIFTED)
    })
  })
})
