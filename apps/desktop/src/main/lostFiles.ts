import type { Dirent } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute } from 'node:path'
import type { DjProgram } from '../shared/djProgram'
import type { LostFiles, LostMatch, LostRepair, LostSearch, LostTrack } from '../shared/lostFiles'
import type { CollectionTrack } from '../shared/types'
import { createConcurrencyLimiter } from './analysisLimiter'
import { AUDIO_EXTS, collectAudio } from './expand'
import { inDiskQueue, isMissing, onSystemDisk } from './sourceStat'

export interface FileMove {
  from: string
  to: string
}

export interface LostFilesDeps {
  collection: (program: DjProgram) => Promise<CollectionTrack[]>
  // The files whose track waits in the program's queue to be pointed at another one.
  waiting: (program: DjProgram) => ReadonlySet<string>
  // The files a repoint not written yet gives to a track.
  taken: () => string[]
  canWrite: (program: DjProgram) => boolean
  // What Surco keeps by file goes with the track.
  follow: (moves: FileMove[]) => void
  durationOf: (path: string) => Promise<number | null>
  tagsOf: (path: string) => Promise<{ title: string; artist: string }>
  repoint: (program: DjProgram, moves: FileMove[]) => Promise<void>
}

// Programs round the length to the second, and an MP3's is often an estimate.
const LENGTH_SLACK_SEC = 1

const AT_ONCE = 4

// One less than the disk queue takes, for every search together: what the DJ drops meanwhile
// still gets a turn, also when the window is closed and opened again.
const folders = createConcurrencyLimiter(2)

const spelled = (s: string): string => s.normalize('NFC').toLowerCase()
const nameOf = (path: string): string => spelled(basename(path))

async function eachOf<T>(items: T[], run: (item: T) => Promise<void>): Promise<void> {
  const left = [...items]
  const worker = async (): Promise<void> => {
    for (let next = left.shift(); next !== undefined; next = left.shift()) await run(next)
  }
  await Promise.all(Array.from({ length: AT_ONCE }, worker))
}

type Whereabouts = 'here' | 'gone' | 'away'

// Asked folder by folder, never file by file: a library on a NAS pays about 340 ms per 100
// stats, over a minute for 20,000 tracks, and one listing answers for a whole folder.
async function whereabouts(paths: string[]): Promise<(path: string) => Whereabouts> {
  const held = new Map<string, Whereabouts | Set<string>>()
  const list = async (folder: string): Promise<void> => {
    // In the queue of the stats: listings of a share that does not answer would take
    // every libuv thread and stop the rest of the app's file access.
    // Ahead of the rest, since the DJ is waiting for this list.
    await inDiskQueue(
      folder,
      async () => {
        try {
          const entries: Dirent[] = await readdir(folder, { withFileTypes: true })
          held.set(folder, new Set(entries.map((e) => spelled(e.name))))
        } catch (err) {
          const missing = await isMissing(folder, err as NodeJS.ErrnoException)
          held.set(folder, missing ? 'gone' : 'away')
        }
      },
      { urgent: true },
    )
  }
  const all = [...new Set(paths.map((p) => dirname(p)))]
  // The system disk answers at once and takes no turn in that queue, so it waits for no share.
  await Promise.all([
    eachOf(
      all.filter((folder) => onSystemDisk(folder)),
      list,
    ),
    ...all.filter((folder) => !onSystemDisk(folder)).map((f) => folders.run(() => list(f))),
  ])
  return (path) => {
    const names = held.get(dirname(path))
    if (!(names instanceof Set)) return names ?? 'away'
    return names.has(nameOf(path)) ? 'here' : 'gone'
  }
}

type WithPath = CollectionTrack & { path: string }
// A streaming track has an address of its service where the others have a file.
const withPath = (t: CollectionTrack): t is WithPath =>
  t.path !== null && isAbsolute(t.path) && AUDIO_EXTS.has(extname(t.path).toLowerCase())

export function createLostFiles(deps: LostFilesDeps) {
  // What the last search of each program found. The window asks for tracks by id and the files
  // come from here, so it can never name one to write.
  const found = new Map<DjProgram, Map<string, FileMove>>()

  const lostOf = async (
    program: DjProgram,
  ): Promise<{ rows: WithPath[]; lost: WithPath[]; away: number }> => {
    const rows = (await deps.collection(program)).filter(withPath)
    const at = await whereabouts(rows.map((r) => r.path))
    return {
      rows,
      lost: rows.filter((r) => at(r.path) === 'gone'),
      away: rows.filter((r) => at(r.path) === 'away').length,
    }
  }

  const sameSong = async (track: WithPath, file: string): Promise<boolean> => {
    if (!track.durationSec) return false
    const length = await deps.durationOf(file).catch(() => null)
    if (length === null || Math.abs(length - track.durationSec) > LENGTH_SLACK_SEC) return false
    // «01.mp3» is many songs. The DJ may have corrected one name in the program alone, so a
    // file with another title still passes when both sides say the same artist.
    const tags = await deps.tagsOf(file).catch(() => null)
    const differs = (a: string | undefined, b: string): boolean =>
      Boolean(a?.trim()) && Boolean(b.trim()) && spelled(a ?? '').trim() !== spelled(b).trim()
    const sameArtist =
      Boolean(tags?.artist.trim()) &&
      Boolean(track.artist.trim()) &&
      !differs(tags?.artist, track.artist)
    return !differs(tags?.title, track.title) || sameArtist
  }

  return {
    async list(program: DjProgram): Promise<LostFiles> {
      const { lost, away } = await lostOf(program)
      const waiting = deps.waiting(program)
      return {
        tracks: lost.map(
          ({ contentId, path, title, artist, durationSec }): LostTrack => ({
            contentId,
            path,
            title,
            artist,
            ...(durationSec !== undefined && { durationSec }),
            ...(waiting.has(path) && { waiting: true }),
          }),
        ),
        away,
        ...(!deps.canWrite(program) && { readOnly: true as const }),
      }
    },

    async search(program: DjProgram, folder: string): Promise<LostSearch> {
      found.delete(program)
      let unread: string | undefined
      const [{ rows, lost }, files] = await Promise.all([
        lostOf(program),
        collectAudio(folder, undefined, (dir) => {
          unread ??= dir
        }),
      ])
      if (unread !== undefined) return { folder, matches: {}, unread }
      const byName = new Map<string, string[]>()
      for (const file of files)
        byName.set(nameOf(file), [...(byName.get(nameOf(file)) ?? []), file])
      const lostIds = new Set(lost.map((t) => t.contentId))
      const played = new Set(
        [...rows.filter((r) => !lostIds.has(r.contentId)).map((r) => r.path), ...deps.taken()].map(
          spelled,
        ),
      )
      const matches: Record<string, LostMatch> = {}
      const claims = new Map<string, string[]>()
      await eachOf(lost, async (track) => {
        const named = byName.get(nameOf(track.path)) ?? []
        const same: string[] = []
        for (const file of named) if (await sameSong(track, file)) same.push(file)
        if (same.length === 1) {
          const [path] = same
          matches[track.contentId] = played.has(spelled(path))
            ? { state: 'used' }
            : { state: 'found', path }
          claims.set(path, [...(claims.get(path) ?? []), track.contentId])
        } else
          matches[track.contentId] = {
            state: same.length > 1 ? 'several' : named.length > 0 ? 'different' : 'none',
          }
      })
      for (const ids of claims.values())
        if (ids.length > 1)
          for (const id of ids)
            if (matches[id].state === 'found') matches[id] = { state: 'several' }
      const moves = new Map<string, FileMove>()
      for (const { contentId, path } of lost) {
        const match = matches[contentId]
        if (match.state === 'found') moves.set(contentId, { from: path, to: match.path })
      }
      found.set(program, moves)
      return { folder, matches }
    },

    async repair(program: DjProgram, ids: string[]): Promise<Record<string, LostRepair>> {
      const known = found.get(program)
      const asked = ids.flatMap((id) => {
        const move = known?.get(id)
        return move ? [{ id, ...move }] : []
      })
      const at = await whereabouts(asked.flatMap((m) => [m.from, m.to]))
      const taken = new Set(deps.taken().map(spelled))
      const moves = deps.canWrite(program)
        ? asked.filter(
            (m) => at(m.from) === 'gone' && at(m.to) === 'here' && !taken.has(spelled(m.to)),
          )
        : []
      if (moves.length > 0)
        await deps.repoint(
          program,
          moves.map(({ from, to }) => ({ from, to })),
        )
      // Read back, so a track is only called repaired when the library plays the new file and
      // not the old one. By file and not by id, which in some programs is the file itself.
      const played = new Set(
        moves.length > 0
          ? (await deps.collection(program)).filter(withPath).map((r) => spelled(r.path))
          : [],
      )
      const waiting = deps.waiting(program)
      const sent = new Map(moves.map((m) => [m.id, m]))
      const outcomes = Object.fromEntries(
        ids.map((id): [string, LostRepair] => {
          const move = sent.get(id)
          if (!move) return [id, 'failed']
          if (played.has(spelled(move.to)) && !played.has(spelled(move.from)))
            return [id, 'repaired']
          return [id, waiting.has(move.from) ? 'waiting' : 'failed']
        }),
      )
      deps.follow(
        moves.filter((m) => outcomes[m.id] !== 'failed').map(({ from, to }) => ({ from, to })),
      )
      return outcomes
    },
  }
}

export type LostFilesFinder = ReturnType<typeof createLostFiles>
