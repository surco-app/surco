// @vitest-environment jsdom
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', async () => (await import('./electronFake')).electronFake())
vi.mock('../main/traktorProcess', () => ({ isTraktorRunning: vi.fn().mockResolvedValue(false) }))
vi.mock('../main/rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))
// What main would tell the window once a queue is applied, and the queues it applies.
const booted = vi.hoisted(() => ({
  queues: undefined as import('./harness').Queues | undefined,
  applied: new Map<string, (applied: import('../shared/types').RekordboxQueueApplied) => void>(),
  memberships: 0,
}))
// The harness answers rekordbox's and Traktor's reads with a fixed "not available"; the
// playlist field reads the library itself, so both programs' real reads are wired, as main
// wires them (index.ts registerDjIpc).
vi.mock('./harness', async (original) => {
  const harness = await original<typeof import('./harness')>()
  const { traktorRead } = await import('../main/traktorPlaylistsIpc')
  const { rekordboxRead } = await import('../main/rekordboxPlaylistsIpc')
  const { getSettings } = await import('../main/settings')
  const { bootVolumeName } = await import('../main/traktorNmlLibrary')
  const { readFollowingQueue } = await import('../main/queuedMembership')
  return {
    ...harness,
    bootMain: (options: Parameters<typeof harness.bootMain>[0]) => {
      const boot = harness.bootMain(options)
      const reads = {
        traktor: readFollowingQueue(
          traktorRead(() => getSettings().traktorNmlPath, {
            bootVolume: () => bootVolumeName(),
          }),
          () => harness.queuedMovesIn(boot.queues, 'traktor'),
        ),
        rekordbox: readFollowingQueue(
          rekordboxRead(
            () => getSettings().rekordboxDbPath,
            () => getSettings().rekordboxDbPath,
            {},
          ),
          () => harness.queuedMovesIn(boot.queues, 'rekordbox'),
        ),
      }
      const dj = boot.api.dj
      const wired =
        <K extends keyof typeof reads.traktor>(op: K) =>
        (program: string, ...args: unknown[]) =>
          program === 'traktor' || program === 'rekordbox'
            ? (reads[program][op] as (...a: unknown[]) => unknown)(...args)
            : (dj[op as keyof typeof dj] as (...a: unknown[]) => unknown)(program, ...args)
      boot.api.dj = {
        ...dj,
        available: wired('available'),
        tree: wired('tree'),
        recentCount: wired('recentCount'),
        trackCount: wired('trackCount'),
        playlist: wired('playlist'),
        membership: (program: string, paths: string[]) => {
          booted.memberships += 1
          return wired('membership')(program, paths)
        },
        collection: wired('collection'),
      } as typeof dj
      boot.api.traktorCanSave = async () => true
      boot.api.dj.onCueQueueApplied = (program, cb) => {
        booted.applied.set(program, cb)
        return () => booted.applied.delete(program)
      }
      booted.queues = boot.queues
      return boot
    },
  }
})

import { toNmlLocation } from '../main/ffmpeg'
import { openRekordboxDb } from '../main/rekordboxDb'
import { isRekordboxRunning } from '../main/rekordboxProcess'
import { findEntries } from '../main/traktorNml'
import { bootVolumeName } from '../main/traktorNmlLibrary'
import { isTraktorRunning } from '../main/traktorProcess'
import { type AppScenario, openApp } from './app'
import { makeTrack, scenarioDir } from './fixtures'
import { makeRekordbox, rekordboxRow } from './rekordboxFixture'

function traktorCollection(source: string): string {
  const { volume: pathVolume, dir, file } = toNmlLocation(source)
  const volume = pathVolume || bootVolumeName()
  return `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<NML VERSION="19"><HEAD COMPANY="www.native-instruments.com" PROGRAM="Traktor"></HEAD>
<COLLECTION ENTRIES="1">
<ENTRY MODIFIED_DATE="2026/10/14" TITLE="Record" ARTIST="A"><LOCATION DIR="${dir}" FILE="${file}" VOLUME="${volume}" VOLUMEID="${volume}"></LOCATION>
</ENTRY>
</COLLECTION>
<PLAYLISTS><NODE TYPE="FOLDER" NAME="$ROOT"><SUBNODES COUNT="1">
<NODE TYPE="PLAYLIST" NAME="Peak"><PLAYLIST ENTRIES="1" TYPE="LIST" UUID="peak">
<ENTRY><PRIMARYKEY TYPE="TRACK" KEY="${volume}${dir}${file}"></PRIMARYKEY></ENTRY>
</PLAYLIST></NODE>
</SUBNODES></NODE></PLAYLISTS>
</NML>
`
}

function rekordboxWithPlaylist(dir: string, source: string): string {
  const db = makeRekordbox(dir, [
    { id: '900001', path: source, title: 'Other', artist: 'B', fileType: 11, playlists: ['77'] },
  ])
  const open = openRekordboxDb(db)
  if (!open) throw new Error(`scenario: could not reopen ${db}`)
  open
    .prepare(
      `INSERT INTO djmdPlaylist (ID, Seq, Name, Attribute, ParentID, rb_local_deleted)
       VALUES ('77', 1, 'Warmup', 0, 'root', 0)`,
    )
    .run()
  open.close()
  return db
}

const FIELD = { traktor: 'traktor-playlists-field', rekordbox: 'playlists-field' }

const shownIn = (program: keyof typeof FIELD): string =>
  within(screen.getByTestId(FIELD[program])).getByTestId('playlists-where').textContent ?? ''

// Replace in library: in another format a library row is copied next to the original unless
// the DJ picks it, and only the replaced file is one the programs move to.
async function convertToAiff(): Promise<void> {
  fireEvent.click(screen.getByTestId('process-format-toggle'))
  fireEvent.click(screen.getByTestId('process-format-aiff'))
  fireEvent.click(screen.getByTestId('process-format-toggle'))
  fireEvent.click(screen.getByTestId('process-destination-library'))
  fireEvent.click(screen.getByTestId('process-btn'))
}

// The library is written in the flush at the batch's end, after the editor already asked the
// new file's playlists: that early "none" must not stay, or the field offers to add a track
// the DJ already has in a playlist.
describe('A library row converted to another format in its folder', () => {
  let surco: AppScenario
  let nml: string
  let db: string
  let folder: string

  beforeAll(async () => {
    folder = scenarioDir('library-row-playlists')
    const traktorSource = makeTrack(join(folder, 'Record.wav'), { title: 'Record', artist: 'A' })
    const rekordboxSource = makeTrack(join(folder, 'Other.wav'), { title: 'Other', artist: 'B' })
    nml = join(scenarioDir('library-row-playlists-traktor'), 'collection.nml')
    writeFileSync(nml, traktorCollection(traktorSource))
    db = rekordboxWithPlaylist(
      join(scenarioDir('library-row-playlists-rekordbox'), 'rekordbox'),
      rekordboxSource,
    )
    surco = await openApp({
      settings: {
        syncTraktor: true,
        traktorNmlPath: nml,
        syncRekordbox: true,
        rekordboxDbPath: db,
      },
      destination: 'overwrite',
    })
    await surco.drop(traktorSource)
    await surco.drop(rekordboxSource)
  }, 120_000)

  afterAll(() => {
    surco?.close()
  })

  it('still shows the Traktor playlist it is in', async () => {
    await surco.select('Record')
    await waitFor(() => expect(shownIn('traktor')).toContain('Peak'), { timeout: 30_000 })
    await convertToAiff()
    await vi.waitFor(
      () =>
        expect(findEntries(readFileSync(nml, 'utf8')).map((e) => e.file)).toContain('Record.aiff'),
      { timeout: 60_000, interval: 200 },
    )
    await waitFor(() => expect(shownIn('traktor')).toContain('Peak'), { timeout: 15_000 })
  }, 120_000)

  it('still shows the rekordbox playlist it is in', async () => {
    await surco.select('Other')
    await waitFor(() => expect(shownIn('rekordbox')).toContain('Warmup'), { timeout: 30_000 })
    await convertToAiff()
    await vi.waitFor(
      () => expect(rekordboxRow(db, '900001').path).toBe(join(folder, 'Other.aiff')),
      { timeout: 60_000, interval: 200 },
    )
    await waitFor(() => expect(shownIn('rekordbox')).toContain('Warmup'), { timeout: 15_000 })
  }, 120_000)
})

// With the program open the repoint waits in its queue until it closes, and the library still
// lists the old file: read for the new one, the field showed no playlist and offered to add the
// track to the one it is in.
describe('A library row converted in its folder while its program is open', () => {
  let surco: AppScenario
  let nml: string
  let db: string
  let folder: string

  beforeAll(async () => {
    folder = scenarioDir('library-row-playlists-open')
    const traktorSource = makeTrack(join(folder, 'Record.wav'), { title: 'Record', artist: 'A' })
    const rekordboxSource = makeTrack(join(folder, 'Other.wav'), { title: 'Other', artist: 'B' })
    nml = join(scenarioDir('library-row-playlists-open-traktor'), 'collection.nml')
    writeFileSync(nml, traktorCollection(traktorSource))
    db = rekordboxWithPlaylist(
      join(scenarioDir('library-row-playlists-open-rekordbox'), 'rekordbox'),
      rekordboxSource,
    )
    surco = await openApp({
      settings: {
        syncTraktor: true,
        traktorNmlPath: nml,
        syncRekordbox: true,
        rekordboxDbPath: db,
      },
      destination: 'overwrite',
    })
    await surco.drop(traktorSource)
    await surco.drop(rekordboxSource)
  }, 120_000)

  afterAll(() => {
    vi.mocked(isTraktorRunning).mockResolvedValue(false)
    vi.mocked(isRekordboxRunning).mockResolvedValue(false)
    surco?.close()
  })

  const queued = (program: 'traktor' | 'rekordbox') =>
    booted.queues?.[program].queuedRepoints().length ?? 0

  const closeAndApply = async (program: 'traktor' | 'rekordbox') => {
    vi.mocked(program === 'traktor' ? isTraktorRunning : isRekordboxRunning).mockResolvedValue(
      false,
    )
    await booted.queues?.[program].apply(async () => true)
    const before = booted.memberships
    await act(async () => {
      booted.applied.get(program)?.({ tracks: 1, changes: 1, notices: [], written: [] })
    })
    await waitFor(() => expect(booted.memberships).toBeGreaterThan(before), { timeout: 15_000 })
  }

  it('shows the rekordbox playlist it is in, then reads it from the new file once rekordbox closes', async () => {
    vi.mocked(isRekordboxRunning).mockResolvedValue(true)
    await surco.select('Other')
    await waitFor(() => expect(shownIn('rekordbox')).toContain('Warmup'), { timeout: 30_000 })
    await convertToAiff()
    await vi.waitFor(() => expect(queued('rekordbox')).toBe(1), { timeout: 60_000, interval: 200 })
    expect(rekordboxRow(db, '900001').path).toBe(join(folder, 'Other.wav'))
    await waitFor(() => expect(shownIn('rekordbox')).toContain('Warmup'), { timeout: 15_000 })
    await closeAndApply('rekordbox')
    expect(rekordboxRow(db, '900001').path).toBe(join(folder, 'Other.aiff'))
    expect(queued('rekordbox')).toBe(0)
    await waitFor(() => expect(shownIn('rekordbox')).toContain('Warmup'), { timeout: 15_000 })
  }, 120_000)

  it('shows the Traktor playlist it is in, then reads it from the new file once Traktor closes', async () => {
    vi.mocked(isTraktorRunning).mockResolvedValue(true)
    await surco.select('Record')
    await waitFor(() => expect(shownIn('traktor')).toContain('Peak'), { timeout: 30_000 })
    await convertToAiff()
    await vi.waitFor(() => expect(queued('traktor')).toBe(1), { timeout: 60_000, interval: 200 })
    expect(findEntries(readFileSync(nml, 'utf8')).map((e) => e.file)).toContain('Record.wav')
    await waitFor(() => expect(shownIn('traktor')).toContain('Peak'), { timeout: 15_000 })
    await closeAndApply('traktor')
    expect(findEntries(readFileSync(nml, 'utf8')).map((e) => e.file)).toContain('Record.aiff')
    expect(queued('traktor')).toBe(0)
    await waitFor(() => expect(shownIn('traktor')).toContain('Peak'), { timeout: 15_000 })
  }, 120_000)
})
