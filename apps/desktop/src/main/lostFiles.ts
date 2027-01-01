import type { Dirent } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, sep } from 'node:path'
import type { DjProgram } from '../shared/djProgram'
import type { LostFiles, LostMatch, LostRepair, LostSearch, LostTrack } from '../shared/lostFiles'
import type { CollectionTrack } from '../shared/types'
import { AUDIO_EXTS, collectAudio } from './expand'
import type { RemovalStep } from './removeEverywhere'
import { inDiskQueue, isMissing } from './sourceStat'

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
  canRemove: (program: DjProgram) => boolean
  whenIdle: () => Promise<void>
  // What Surco keeps by file goes with the track.
  follow: (moves: FileMove[]) => void
  durationOf: (path: string) => Promise<number | null>
  tagsOf: (path: string) => Promise<{ title: string; artist: string }>
  repoint: (program: DjProgram, moves: FileMove[]) => Promise<void>
}

// Programs round the length to the second, and an MP3's is often an estimate.
const LENGTH_SLACK_SEC = 1

const AT_ONCE = 4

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
async function whereabouts(
  paths: string[],
  whenIdle?: () => Promise<void>,
): Promise<(path: string) => Whereabouts> {
  const held = new Map<string, Whereabouts | Set<string>>()
  const list = async (folder: string): Promise<void> => {
    // In the queue of the stats: listings of a share that does not answer would take
    // every libuv thread and stop the rest of the app's file access.
    // Ahead of the rest when the DJ is waiting for this list.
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
      { urgent: !whenIdle },
    )
  }
  const folders = [...new Set(paths.map((p) => dirname(p)))]
  if (!whenIdle) await eachOf(folders, list)
  else
    for (const folder of folders) {
      await whenIdle()
      await list(folder)
    }
  return (path) => {
    const names = held.get(dirname(path))
    if (!(names instanceof Set)) return names ?? 'away'
    return names.has(nameOf(path)) ? 'here' : 'gone'
  }
}

const isThere = (folder: string): Promise<boolean> =>
  inDiskQueue(
    folder,
    async () => {
      try {
        return (await stat(folder)).isDirectory()
      } catch {
        return false
      }
    },
    { urgent: true },
  )

type WithPath = CollectionTrack & { path: string }
// A streaming track has an address of its service where the others have a file.
const withPath = (t: CollectionTrack): t is WithPath =>
  t.path !== null && isAbsolute(t.path) && AUDIO_EXTS.has(extname(t.path).toLowerCase())

// The top of a drive or the home folder: walking it to look for one file would read it all.
const tooWide = (folder: string): boolean =>
  dirname(folder) === folder || dirname(folder) === '/Volumes' || folder === homedir()

function outermost(folders: string[]): string[] {
  const kept: string[] = []
  for (const f of [...new Set(folders)].sort((a, b) => a.length - b.length))
    if (!kept.some((k) => f.startsWith(k + sep))) kept.push(f)
  return kept
}

export function createLostFiles(deps: LostFilesDeps) {
  // What the last search of each program found. The window asks for tracks by id and the files
  // come from here, so it can never name one to write.
  const found = new Map<DjProgram, Map<string, FileMove>>()

  // Where the list just shown found the files. The search that follows it asks no folder again:
  // one the list did not read counts as away, and the repair looks at its own files anyway.
  const seen = new Map<DjProgram, (path: string) => Whereabouts>()

  const split = (
    rows: WithPath[],
    at: (path: string) => Whereabouts,
  ): { lost: WithPath[]; away: number } => ({
    lost: rows.filter((r) => at(r.path) === 'gone'),
    away: rows.filter((r) => at(r.path) === 'away').length,
  })

  const lostOf = async (
    program: DjProgram,
    known?: (path: string) => Whereabouts,
  ): Promise<{ rows: WithPath[]; lost: WithPath[]; away: number }> => {
    const rows = (await deps.collection(program)).filter(withPath)
    const at = known ?? (await whereabouts(rows.map((r) => r.path)))
    seen.set(program, at)
    return { rows, ...split(rows, at) }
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

  // Two searches can overlap, as when the window closes on one and opens again: only the last
  // one started says what may be repaired. Its turn is taken before anything is awaited.
  const lastSearch = new Map<DjProgram, object>()
  const takeTurn = (program: DjProgram): object => {
    const turn = {}
    lastSearch.set(program, turn)
    return turn
  }

  const match = async (
    program: DjProgram,
    folders: string[],
    ids: string[] | undefined,
    kept: Map<string, FileMove>,
    turn: object,
  ): Promise<Pick<LostSearch, 'matches' | 'unread'>> => {
    if (lastSearch.get(program) === turn) found.set(program, kept)
    let unread: string | undefined
    const [{ rows, lost: all }, walked] = await Promise.all([
      lostOf(program, seen.get(program)),
      Promise.all(
        folders.map((folder) =>
          collectAudio(folder, undefined, (dir) => {
            unread ??= dir
          }),
        ),
      ),
    ])
    if (unread !== undefined) return { matches: {}, unread }
    const byName = new Map<string, string[]>()
    for (const file of walked.flat())
      byName.set(nameOf(file), [...(byName.get(nameOf(file)) ?? []), file])
    const asked = new Set(ids ?? all.map((t) => t.contentId))
    // A track not asked for can still claim the file of one that was.
    const names = new Set(all.filter((t) => asked.has(t.contentId)).map((t) => nameOf(t.path)))
    const lost = all.filter((t) => !kept.has(t.contentId) && names.has(nameOf(t.path)))
    const lostIds = new Set(all.map((t) => t.contentId))
    const played = new Set(
      [
        ...rows.filter((r) => !lostIds.has(r.contentId)).map((r) => r.path),
        ...[...kept.values()].map((m) => m.to),
        ...deps.taken(),
      ].map(spelled),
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
    for (const claimed of claims.values())
      if (claimed.length > 1)
        for (const id of claimed)
          if (matches[id].state === 'found') matches[id] = { state: 'several' }
    const moves = new Map(kept)
    for (const { contentId, path } of lost) {
      const m = matches[contentId]
      if (asked.has(contentId) && m.state === 'found')
        moves.set(contentId, { from: path, to: m.path })
    }
    if (lastSearch.get(program) === turn) found.set(program, moves)
    return {
      matches: Object.fromEntries(Object.entries(matches).filter(([id]) => asked.has(id))),
    }
  }

  const listOf = (
    program: DjProgram,
    { lost, away }: { lost: WithPath[]; away: number },
  ): LostFiles => {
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
      ...(deps.canWrite(program) && deps.canRemove(program) && { removable: true as const }),
    }
  }

  return {
    list: async (program: DjProgram): Promise<LostFiles> => listOf(program, await lostOf(program)),

    // Apart from `seen`: it can end after a list the DJ opened, with folders read before it.
    async listIdle(program: DjProgram): Promise<LostFiles> {
      await deps.whenIdle()
      const rows = (await deps.collection(program)).filter(withPath)
      const at = await whereabouts(
        rows.map((r) => r.path),
        deps.whenIdle,
      )
      return listOf(program, split(rows, at))
    },

    // What was found before stays for the tracks not asked for now, so the DJ can look for the
    // rest in one folder after another.
    async search(program: DjProgram, folder: string, ids?: string[]): Promise<LostSearch> {
      const turn = takeTurn(program)
      const kept = new Map(ids ? found.get(program) : [])
      for (const id of ids ?? []) kept.delete(id)
      return { folder, ...(await match(program, [folder], ids, kept, turn)) }
    },

    async searchBefore(
      program: DjProgram,
      ids: string[],
    ): Promise<Pick<LostSearch, 'matches' | 'unread'>> {
      const turn = takeTurn(program)
      const asked = new Set(ids)
      const { lost } = await lostOf(program, seen.get(program))
      const folderOf = new Map(
        lost.filter((t) => asked.has(t.contentId)).map((t) => [t.contentId, dirname(t.path)]),
      )
      const there = new Set<string>()
      await eachOf(
        [...new Set(folderOf.values())].filter((f) => !tooWide(f)),
        async (f) => {
          if (await isThere(f)) there.add(f)
        },
      )
      const { matches, unread } = await match(program, outermost([...there]), ids, new Map(), turn)
      return {
        ...(unread !== undefined && { unread }),
        // Nobody looked in a folder that is gone, so nothing is said of its tracks.
        matches: Object.fromEntries(
          Object.entries(matches).filter(
            ([id, m]) => m.state !== 'none' || there.has(folderOf.get(id) ?? ''),
          ),
        ),
      }
    },

    // The DJ knows which file it is, so its name and tags are not asked. A length that does not
    // match is told and not refused: the cues would sit at the times of the old audio.
    async choose(program: DjProgram, id: string, file: string): Promise<LostMatch> {
      const turn = takeTurn(program)
      const moves = new Map(found.get(program))
      moves.delete(id)
      found.set(program, moves)
      const { rows, lost } = await lostOf(program, seen.get(program))
      const track = lost.find((t) => t.contentId === id)
      if (!track) return { state: 'none' }
      const lostIds = new Set(lost.map((t) => t.contentId))
      const played = [
        ...rows.filter((r) => !lostIds.has(r.contentId)).map((r) => r.path),
        ...[...moves.values()].map((m) => m.to),
        ...deps.taken(),
      ].map(spelled)
      if (played.includes(spelled(file))) return { state: 'used' }
      const length = await deps.durationOf(file).catch(() => null)
      if (length === null) return { state: 'unread' }
      if (lastSearch.get(program) === turn)
        found.set(program, new Map(moves).set(id, { from: track.path, to: file }))
      const was = track.durationSec
      return {
        state: 'found',
        path: file,
        ...(was && Math.abs(length - was) > LENGTH_SLACK_SEC && { otherLengthSec: length }),
      }
    },

    async folderNear(program: DjProgram, ids: string[]): Promise<string | undefined> {
      const asked = new Set(ids)
      const { lost } = await lostOf(program, seen.get(program))
      const track = lost.find((t) => asked.has(t.contentId))
      if (!track) return undefined
      for (let at = dirname(track.path); dirname(at) !== at; at = dirname(at))
        if (await isThere(at)) return at
      return undefined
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

    // The list may be old by now, so the disk is asked again: a file that came back is not lost.
    async remove(program: DjProgram, ids: string[], step: RemovalStep): Promise<string[]> {
      const asked = new Set(ids)
      const rows = (await deps.collection(program))
        .filter(withPath)
        .filter((r) => asked.has(r.contentId))
      const at = await whereabouts(rows.map((r) => r.path))
      const gone = rows.filter((r) => at(r.path) === 'gone')
      const paths = gone.map((r) => r.path)
      if (paths.length === 0 || !(await step.ready(paths))) return []
      const outcomes = await step.run(paths)
      return gone.filter((_, i) => outcomes[i] === 'removed').map((r) => r.contentId)
    },
  }
}

export type LostFilesFinder = ReturnType<typeof createLostFiles>
