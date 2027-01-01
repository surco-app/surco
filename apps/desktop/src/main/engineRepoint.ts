import { readFile, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, extname, join, relative } from 'node:path'
import log from 'electron-log/main'
import type { Database, SqlValue } from 'sql.js'
import { loadSqlJs } from './engine'
import {
  decodeLoops,
  decodeOverview,
  decodeQuickCues,
  decodeTrackData,
  deflateEngineBlob,
  encodeLoops,
  encodeQuickCues,
  inflateEngineBlob,
  quickCueSlotBytes,
} from './engineBlobs'
import {
  assertEngineClosed,
  engineOpened,
  writeEngineDatabase,
  writeEngineRow,
} from './engineLibrary'
import { renameEngineDatabase } from './engineRename'
import { engineRowFinder } from './engineRows'
import { backupOf } from './libraryBackups'
import { type PathMatchOptions, pathKey } from './libraryPathKey'
import { writeBackup } from './rekordboxSessionBackup'

// Moves an existing Engine DJ library row onto the file a conversion just produced, so the
// track keeps its id and therefore its playlists, cues, loops and beatgrid. The Engine
// twin of rekordboxLibrary.ts's repointTracks: only the row's file columns change, the
// library is backed up first, a running Engine refuses the write, two rows for one file
// refuse rather than guess, and the swap is write-then-rename.
//
// Best-effort: the conversion has already succeeded on disk by the time this runs, so
// nothing here throws to its caller. Every failure path returns a reason instead.

// The same fixed backup name engineLibrary.ts writes before its own changes.

export type EngineRepointResult =
  | { written: true; id: string }
  | { written: false; reason: 'no-match' | 'output-missing' | 'unreadable' | 'occupied' }
  | { written: false; reason: 'turned-down' }
  | { written: false; reason: 'engine-running' | 'backup-failed' | 'write-failed' }
  | { written: false; reason: 'ambiguous'; ids: string[] }

// How a conversion moved the audio under Engine's positions: the silence cut from the
// start, the converted file's sample rate when it was resampled, and its exact length in
// samples when the conversion measured it.
export interface EngineShift {
  trimmedMs: number
  sampleRateHz?: number
  sampleCount?: number
}

export interface EngineRepoint extends PathMatchOptions {
  // The file the library points at now, and the one it should point at instead.
  from: string
  to: string
  engineShift?: EngineShift
  // The source's size before a conversion rewrote it on its own path, what the row still
  // records until the new size, and the shift if any, land.
  fromBytes?: number
  // A repair in place: the trackData the row held when it was judged, without which the
  // repair already landed, and whether the length is rewritten from the row's own trackData.
  expectTrackData?: { sampleRate: number; sampleCount: number }
  fixLength?: boolean
  // A replacement no measure vouches holds the replaced file's audio (see RekordboxRepoint).
  reanalyse?: true
  // The stars the DJ changed in Surco, as Engine's own 0 to 100 in steps of 20 (see
  // shared/rating.ts). Engine keeps them only in its row and never reads the file's, so
  // stars written to the file alone left the row, and Surco's own list of it, on the old
  // ones. Written whatever the row held: Surco shows the file's stars, which Engine never
  // mirrored, so the row cannot be asked to still hold what the editor loaded. Undefined,
  // a save that did not change them, leaves the row's stars untouched; zero is a real value
  // that clears them.
  engineRating?: number
}

export const engineLengthOf = (sampleCount: number, sampleRate: number): number =>
  Math.round(sampleCount / sampleRate)

export interface EngineRepointOptions {
  // Takes the run's single pre-run copy, before the first write. A failure here refuses
  // the write like any other missing backup.
  sessionBackup?: (dbPath: string) => Promise<void>
  // The bitrate Engine would show for a file (engineBitrateKbps): null for none, undefined
  // when it cannot be told.
  bitrateOf?: (file: string) => Promise<number | null | undefined>
  // The audio a file holds, null when it cannot be told.
  audioOf?: (file: string) => Promise<{ sampleRate: number; seconds: number } | null>
}

// Engine DJ's length for a file is ffmpeg's to the sample in WAV, AIFF, FLAC, M4A and MP3 with
// and without a LAME tag (the files of docs/llevar-a-otro-programa-medidas.md), so what differs
// more than this is other audio. Any wider, a short cut still owed would pass as no cut.
const SAME_AUDIO_SEC = 0.005

// Engine's bitrate is the stream's in rounded kbps: its own PCM rows are rate × depth ×
// channels (1411, 2117, 1536, 2304, 2822 in a real library), and a lossy stream says its
// own. What it keeps for FLAC or ALAC was never measured, so those cannot be told.
export function engineBitrateKbps(probe: {
  codecName: string
  bitRate?: number
}): number | null | undefined {
  if (probe.codecName === 'flac' || probe.codecName === 'alac') return undefined
  return probe.bitRate ? Math.round(probe.bitRate / 1000) : null
}

// Only these can yield a bitrate, so only they are probed.
const BITRATE_EXTENSIONS = new Set([
  'wav',
  'aif',
  'aiff',
  'mp3',
  'm4a',
  'mp4',
  'aac',
  'ogg',
  'opus',
])

type Blob = Uint8Array | null

const ENGINE_OVERVIEW_ENTRIES = 1024

interface Performance {
  trackData: Blob
  overviewWaveFormData: Blob
  beatData: Blob
  quickCues: Blob
  loops: Blob
}

function inflated(blob: Blob): Buffer | null {
  if (!blob || blob.length <= 4) return null
  try {
    return inflateEngineBlob(blob)
  } catch {
    return null
  }
}

// Every position Engine keeps for a track, moved onto the converted file: the cut comes off
// each one and each is rewritten at the new rate, and the overview drops the entries the cut
// took. A cue or loop inside the cut lands on the new start, as rekordbox's and Traktor's
// do, a loop keeping its length as Traktor's does; grid markers keep their spacing, so they
// may sit before it. Unset slots (-1) stay unset, and a blob that does not decode is left
// as Engine wrote it.
export function shiftEnginePerformance(perf: Performance, shift: EngineShift): Performance {
  const raw = inflated(perf.trackData)
  const track = raw && raw.length >= 16 ? raw : null
  const rawBeats = inflated(perf.beatData)
  const beats = rawBeats && rawBeats.length >= 17 ? rawBeats : null
  const from = track?.readDoubleBE(0) ?? beats?.readDoubleBE(0) ?? 0
  if (!(from > 0)) {
    if (perf.quickCues) log.warn('Engine DJ repoint: no sample rate to move the cues by')
    return perf
  }
  const to = shift.sampleRateHz ?? from
  const moved = (sample: number) => (sample / from - shift.trimmedMs / 1000) * to
  const set = (sample: number) => (sample < 0 ? sample : Math.max(0, moved(sample)))
  const was = track ? Number(track.readBigInt64BE(8)) : undefined
  const samples =
    shift.sampleCount ?? (was === undefined ? was : Math.max(0, Math.round(moved(was))))
  if (shift.trimmedMs === 0 && to === from && samples === was) return perf
  const next = { ...perf }

  if (track && samples !== undefined) {
    const length = Buffer.from(track)
    length.writeDoubleBE(to, 0)
    length.writeBigInt64BE(BigInt(samples), 8)
    next.trackData = deflateEngineBlob(length)
  }

  if (beats) {
    const grid = Buffer.from(beats)
    grid.writeDoubleBE(to, 0)
    grid.writeDoubleBE(shift.sampleCount ?? Math.max(0, moved(grid.readDoubleBE(8))), 8)
    let at = 17
    for (let g = 0; g < 2 && grid.length >= at + 8; g++) {
      const count = Number(grid.readBigInt64BE(at))
      if (count < 0 || grid.length < at + 8 + count * 24) break
      for (let i = 0; i < count; i++) {
        const m = at + 8 + i * 24
        grid.writeDoubleLE(moved(grid.readDoubleLE(m)), m)
      }
      at += 8 + count * 24
    }
    next.beatData = deflateEngineBlob(grid)
  }

  // Engine draws an overview only with its 1024 entries spread over the whole file: the 1032
  // a shift once left drew the list's thumbnail and the deck's strip black (measured in Engine
  // DJ 5.3.0 on 23/11). So the wave is resampled onto 1024 entries of the new length, each
  // the loudest of the old entries under it, and audio the old file did not have is silence.
  const overview = inflated(perf.overviewWaveFormData)
  const runSamples = overview && decodeOverview(overview) ? overview.readDoubleBE(16) : 0
  if (overview && runSamples > 0) {
    const count = Number(overview.readBigInt64BE(0))
    const span = samples ?? Math.max(0, Math.round(moved(count * runSamples)))
    const run = span / ENGINE_OVERVIEW_ENTRIES
    const old = (sample: number) => ((sample / to + shift.trimmedMs / 1000) * from) / runSamples
    const entries = Buffer.alloc(ENGINE_OVERVIEW_ENTRIES * 3)
    for (let i = 0; i < ENGINE_OVERVIEW_ENTRIES; i++) {
      const end = old((i + 1) * run)
      if (end <= 0) continue
      const first = Math.max(0, Math.floor(old(i * run)))
      const last = Math.min(count, Math.max(first + 1, Math.ceil(end)))
      for (let o = first; o < last; o++)
        for (let b = 0; b < 3; b++)
          entries[i * 3 + b] = Math.max(entries[i * 3 + b], overview[24 + o * 3 + b])
    }
    const head = Buffer.from(overview.subarray(0, 24))
    head.writeBigInt64BE(BigInt(ENGINE_OVERVIEW_ENTRIES), 0)
    if (Number(head.readBigInt64BE(8)) === count)
      head.writeBigInt64BE(BigInt(ENGINE_OVERVIEW_ENTRIES), 8)
    head.writeDoubleBE(run, 16)
    next.overviewWaveFormData = deflateEngineBlob(
      Buffer.concat([head, entries, overview.subarray(24 + count * 3)]),
    )
  }

  const rawCues = inflated(perf.quickCues)
  const cues = rawCues && decodeQuickCues(rawCues)
  if (cues) {
    const tail = Buffer.from(cues.tail)
    if (tail.length >= 17) {
      tail.writeDoubleBE(set(tail.readDoubleBE(0)), 0)
      tail.writeDoubleBE(set(tail.readDoubleBE(9)), 9)
    }
    next.quickCues = deflateEngineBlob(
      encodeQuickCues(
        cues.slots.map((slot) =>
          slot.cue ? quickCueSlotBytes({ ...slot.cue, sample: set(slot.cue.sample) }) : slot.bytes,
        ),
        tail,
      ),
    )
  }

  const loops = perf.loops && decodeLoops(Buffer.from(perf.loops))
  if (loops)
    next.loops = encodeLoops(
      loops.loops.map((loop) => {
        const start = loop.startSet ? set(loop.start) : loop.start
        const end =
          loop.startSet && loop.endSet
            ? start + ((loop.end - loop.start) * to) / from
            : loop.endSet
              ? set(loop.end)
              : loop.end
        return { ...loop, start, end }
      }),
      loops.tail,
    )
  return next
}

function performanceOf(db: Database, id: number): Performance | null {
  const statement = db.prepare(
    'SELECT trackData, overviewWaveFormData, beatData, quickCues, loops FROM PerformanceData WHERE trackId = ?',
  )
  try {
    statement.bind([id])
    return statement.step() ? (statement.getAsObject() as unknown as Performance) : null
  } finally {
    statement.free()
  }
}

function holdsTrackData(
  db: Database,
  id: string,
  expected: { sampleRate: number; sampleCount: number },
): boolean {
  const raw = performanceOf(db, Number(id))?.trackData
  const track = raw ? decodeTrackData(inflateEngineBlob(raw)) : null
  return track?.sampleRate === expected.sampleRate && track.sampleCount === expected.sampleCount
}

// Whether the file still holds the audio Engine analysed. The rate counts too: a resample that
// never reached the row leaves the length as it was and every position off. A row with neither analysis nor
// grid has no rate to move its positions by, so no cut is owed to it.
async function holdsAnalysedAudio(
  db: Database,
  id: string,
  file: string,
  audioOf: EngineRepointOptions['audioOf'],
): Promise<boolean> {
  const perf = performanceOf(db, Number(id))
  const raw = inflated(perf?.trackData ?? null)
  const track = raw && decodeTrackData(raw)
  if (!track) return !perf?.beatData
  const audio = await audioOf?.(file).catch(() => null)
  const analysed = track.sampleCount / track.sampleRate
  const same =
    !!audio &&
    audio.sampleRate === track.sampleRate &&
    Math.abs(analysed - audio.seconds) <= SAME_AUDIO_SEC
  // A cut still owed and a length measured wrong look the same in the DJ's warning.
  if (!same)
    log.warn(
      `Engine DJ repoint: ${basename(file)} is not the audio Engine analysed: ` +
        `${analysed.toFixed(3)} s at ${track.sampleRate} Hz there, ` +
        `${audio ? `${audio.seconds.toFixed(3)} s at ${audio.sampleRate} Hz` : 'not measured'} in the file`,
    )
  return same
}

function relativeTo(libraryDir: string, file: string): string {
  return relative(libraryDir, file).split('\\').join('/')
}

// The files are probed before the library is locked: a probe on a NAS holds no write back.
export async function repointEngineTracks(
  libraryDir: string,
  repoints: EngineRepoint[],
  options: EngineRepointOptions = {},
): Promise<EngineRepointResult[]> {
  const bitrates = await Promise.all(
    repoints.map((r) =>
      options.bitrateOf && BITRATE_EXTENSIONS.has(extname(r.to).slice(1).toLowerCase())
        ? options.bitrateOf(r.to).catch(() => undefined)
        : undefined,
    ),
  )
  return writeEngineDatabase(join(libraryDir, 'Database2', 'm.db'), () =>
    writeEngineRepoints(libraryDir, repoints, options, bitrates),
  )
}

export async function writeEngineRepoints(
  libraryDir: string,
  repoints: EngineRepoint[],
  options: EngineRepointOptions = {},
  bitrates: (number | null | undefined)[] = [],
): Promise<EngineRepointResult[]> {
  const dbPath = join(libraryDir, 'Database2', 'm.db')
  const results: (EngineRepointResult | null)[] = repoints.map(() => null)

  const sizes = await Promise.all(
    repoints.map(async (r) => {
      try {
        return (await stat(r.to)).size
      } catch {
        return null
      }
    }),
  )
  sizes.forEach((size, i) => {
    if (size === null) results[i] = { written: false, reason: 'output-missing' }
  })

  const fill = (result: EngineRepointResult) => results.map((r) => r ?? result)
  if (results.every((r) => r !== null)) return results as EngineRepointResult[]

  try {
    await assertEngineClosed(dbPath)
  } catch {
    return fill({ written: false, reason: 'engine-running' })
  }

  let db: Database
  try {
    const SQL = await loadSqlJs()
    db = new SQL.Database(await readFile(dbPath))
    db.exec('SELECT id FROM Track LIMIT 1')
  } catch (e) {
    log.warn(`Engine DJ repoint: cannot read ${dbPath}: ${(e as Error).message}`)
    return fill({ written: false, reason: 'unreadable' })
  }

  try {
    const stored = (
      db.exec('SELECT id, path, fileBytes, bitrate, rating FROM Track ORDER BY id')[0]?.values ?? []
    ).map(([id, path, fileBytes, bitrate, rating]) => ({
      id: String(id),
      path: String(path),
      fileBytes,
      bitrate,
      rating,
    }))
    const find = engineRowFinder(libraryDir, stored)
    const updates: {
      index: number
      id: string
      to: string
      size: number
      shift?: EngineShift
      inPlace: boolean
      bitrate: number | null | undefined
      fixLength?: boolean
      reanalyse?: true
    }[] = []
    const stars: { index: number; id: string; rating: number }[] = []
    // The stars each earlier repoint of the run leaves on a row, by its id: the rows read
    // above do not know them yet either.
    const rated = new Map<string, number>()
    // The row each earlier repoint of the run puts on a file, by that file: the rows read
    // above do not know it yet.
    const planned = new Map<string, (typeof stored)[number]>()
    // A row on a size neither Surco nor this write knows was left behind by another program's
    // retag, or still waits for a cut that never landed. A save that moves nothing brings the
    // first up to date; the second keeps its size, which that cut's retry looks for. Measured
    // here and not with the bitrates: only these rows need it, and they are few.
    const sizeAloneIsOld = async (repoint: EngineRepoint, id: string) =>
      repoint.fromBytes !== undefined &&
      repoint.from === repoint.to &&
      !repoint.engineShift &&
      !repoint.expectTrackData &&
      !repoint.reanalyse &&
      (await holdsAnalysedAudio(db, id, repoint.to, options.audioOf))
    for (const [i, repoint] of repoints.entries()) {
      if (results[i]) continue
      const key = pathKey(repoint)
      const chained = planned.get(key(repoint.from))
      // The Engine DJ destination moves a replaced row onto the new file during the
      // conversion, before this runs: a row there still on the old file's size is that one,
      // its shift still owed.
      const onOld = chained ? [chained] : find(repoint.from, key)
      const matches =
        onOld.length === 0 && repoint.fromBytes !== undefined && repoint.from !== repoint.to
          ? find(repoint.to, key)
          : onOld
      if (matches.length === 0) {
        results[i] = { written: false, reason: 'no-match' }
        continue
      }
      if (matches.length > 1) {
        results[i] = { written: false, reason: 'ambiguous', ids: matches.map((m) => m.id) }
        continue
      }
      const claimed = planned.get(key(repoint.to))
      const onTarget = [...find(repoint.to, key), ...(claimed ? [claimed] : [])]
      if (onTarget.some((row) => row.id !== matches[0].id)) {
        results[i] = { written: false, reason: 'occupied' }
        continue
      }
      // A row already on the file takes only its new size and shift, and only while it still
      // records the source's size: the same write records the new one, so the shift lands once.
      const sizeUnknown = repoint.expectTrackData !== undefined && matches[0].fileBytes == null
      const id = matches[0].id
      const held = rated.get(id) ?? matches[0].rating ?? 0
      const rating =
        repoint.engineRating !== undefined && repoint.engineRating !== held
          ? repoint.engineRating
          : undefined
      if (rating !== undefined) {
        stars.push({ index: i, id, rating })
        rated.set(id, rating)
      }
      // The size and the trackData guard the shift and the repair, which must land once.
      // Stars move nothing, so they are still written, alone.
      const starsAlone: EngineRepointResult =
        rating === undefined ? { written: false, reason: 'no-match' } : { written: true, id }
      if (
        !chained &&
        onTarget.length > 0 &&
        !sizeUnknown &&
        (repoint.fromBytes === undefined || matches[0].fileBytes !== repoint.fromBytes) &&
        !(await sizeAloneIsOld(repoint, id))
      ) {
        if (repoint.fromBytes !== undefined && matches[0].fileBytes !== sizes[i])
          log.warn(
            `Engine DJ repoint: left ${basename(repoint.to)} on the size Engine had: ` +
              `${matches[0].fileBytes} bytes there, ${repoint.fromBytes} before the save, ${sizes[i]} now` +
              `${repoint.engineShift ? ', with its cues still to move' : ''}`,
          )
        results[i] = starsAlone
        continue
      }
      if (repoint.expectTrackData && !holdsTrackData(db, id, repoint.expectTrackData)) {
        results[i] = starsAlone
        continue
      }
      // A retag inside the tag's padding leaves the row true as it is: nothing to write.
      if (
        onTarget.length > 0 &&
        !repoint.engineShift &&
        !repoint.fixLength &&
        !repoint.reanalyse &&
        rating === undefined &&
        sizes[i] === matches[0].fileBytes &&
        (bitrates[i] === undefined || bitrates[i] === matches[0].bitrate)
      ) {
        results[i] = { written: false, reason: 'no-match' }
        continue
      }
      updates.push({
        index: i,
        id: matches[0].id,
        to: repoint.to,
        size: sizes[i] as number,
        shift: repoint.engineShift,
        inPlace: onTarget.length > 0,
        bitrate: bitrates[i],
        fixLength: repoint.fixLength,
        reanalyse: repoint.reanalyse,
      })
      results[i] = { written: true, id: matches[0].id }
      planned.delete(key(repoint.from))
      planned.set(key(repoint.to), { ...matches[0], fileBytes: sizes[i] })
    }
    if (updates.length === 0 && stars.length === 0) return results as EngineRepointResult[]

    try {
      await options.sessionBackup?.(dbPath)
      await writeBackup(dbPath, backupOf(dbPath, 'backup'))
    } catch (e) {
      log.warn(`Engine DJ repoint: backup failed: ${(e as Error).message}`)
      return results.map((r) =>
        r?.written ? { written: false, reason: 'backup-failed' } : r,
      ) as EngineRepointResult[]
    }

    const move = (u: (typeof updates)[number]) => {
      const perf = u.shift || u.fixLength ? performanceOf(db, Number(u.id)) : null
      const next = perf && u.shift && shiftEnginePerformance(perf, u.shift)
      const lengthFrom =
        next && next.trackData !== perf.trackData
          ? next.trackData
          : u.fixLength
            ? perf?.trackData
            : null
      const track = lengthFrom ? decodeTrackData(inflateEngineBlob(lengthFrom)) : null
      // Only the file columns, and the length the track list shows when the samples changed,
      // in whole seconds as Engine rounds it. A row moved to another file takes that file's
      // bitrate, or none when it cannot be told: the old file's would describe the new one
      // wrongly. A row rewritten in place keeps its bitrate unless the file says what it is now.
      const bitrate = u.inPlace ? u.bitrate : (u.bitrate ?? null)
      const set: [string, SqlValue][] = [
        ['path', relativeTo(libraryDir, u.to)],
        ['filename', basename(u.to)],
        ['fileType', extname(u.to).slice(1).toLowerCase()],
        ['fileBytes', u.size],
        ...(bitrate === undefined ? [] : [['bitrate', bitrate] as [string, SqlValue]]),
        ...(track
          ? [['length', engineLengthOf(track.sampleCount, track.sampleRate)] as [string, SqlValue]]
          : []),
      ]
      db.run(`UPDATE Track SET ${set.map(([column]) => `${column} = ?`).join(', ')} WHERE id = ?`, [
        ...set.map(([, value]) => value),
        Number(u.id),
      ])
      if (next && next !== perf)
        db.run(
          'UPDATE PerformanceData SET trackData = ?, overviewWaveFormData = ?, beatData = ?, quickCues = ?, loops = ? WHERE trackId = ?',
          [
            next.trackData,
            next.overviewWaveFormData,
            next.beatData,
            next.quickCues,
            next.loops,
            Number(u.id),
          ],
        )
      // Engine never analyses a row that says it is analysed, so the old file's grid, key and
      // overview would sit over another recording. Emptied, with isAnalyzed at 0, Engine
      // analyses the file again on its next start and keeps the hot cues and loops as they
      // are (measured in Engine DJ 5.3.0 on 23/11).
      if (u.reanalyse) {
        db.run(
          'UPDATE PerformanceData SET trackData = NULL, overviewWaveFormData = NULL, beatData = NULL WHERE trackId = ?',
          [Number(u.id)],
        )
        db.run('UPDATE Track SET isAnalyzed = 0 WHERE id = ?', [Number(u.id)])
      }
    }
    // Each track's stars and file land together, in the run's order: the last stars win.
    const starOf = new Map(stars.map((s) => [s.index, s]))
    const updateOf = new Map(updates.map((u) => [u.index, u]))
    let landed = 0
    for (const index of repoints.keys()) {
      const star = starOf.get(index)
      const update = updateOf.get(index)
      const id = star?.id ?? update?.id
      if (id === undefined) continue
      const written = writeEngineRow(db, Number(id), () => {
        if (star) db.run('UPDATE Track SET rating = ? WHERE id = ?', [star.rating, Number(star.id)])
        if (update) move(update)
      })
      if (written) landed += 1
      else results[index] = { written: false, reason: 'turned-down' }
    }
    if (landed === 0) return results as EngineRepointResult[]

    // Engine launched while the rows were being read would have loaded the old library and
    // write it back over this one on quit, so the check repeats right before the swap.
    try {
      await assertEngineClosed(dbPath)
    } catch {
      return results.map((r) =>
        r?.written ? { written: false, reason: 'engine-running' } : r,
      ) as EngineRepointResult[]
    }
    const tmp = `${dbPath}.surco-tmp`
    try {
      await writeFile(tmp, db.export())
      await renameEngineDatabase(tmp, dbPath, () => assertEngineClosed(dbPath))
    } catch (e) {
      log.warn(`Engine DJ repoint: write failed: ${(e as Error).message}`)
      await unlink(tmp).catch(() => {})
      const reason = engineOpened(e) ? 'engine-running' : 'write-failed'
      return results.map((r) =>
        r?.written ? { written: false, reason } : r,
      ) as EngineRepointResult[]
    }
    return results as EngineRepointResult[]
  } finally {
    db.close()
  }
}

export { absolute, engineRowFinder } from './engineRows'
