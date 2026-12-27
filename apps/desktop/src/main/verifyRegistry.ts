import type { WritableProgram } from '../shared/djProgram'
import { errorWithKey } from '../shared/errorKeys'
import type { RekordboxPlaylistTarget } from '../shared/types'
import {
  PLACE_PROGRAMS,
  type PlaceCheck,
  type Verification,
  type VerifyPlace,
  type VerifyProgram,
  verificationStatus,
  withChecks,
} from '../shared/verification'
import type { EngineShift } from './engineRepoint'
import { settleHeldOriginal } from './originalKeeper'
import type { RepointResult, RepointVerdict } from './rekordboxLibrary'
import type { RekordboxMeta } from './rekordboxMetadata'
import type { NmlPatch } from './traktorNml'
import type { LostList } from './traktorPlaylistModel'
import type { EngineBefore, EngineExpect } from './verifyEngine'
import type { FileExpect } from './verifyFile'
import type { MusicExpect } from './verifyMusic'
import type { RekordboxBefore } from './verifyRekordbox'
import type { TraktorAddExpect, TraktorExpect } from './verifyTraktor'
import type { VirtualdjBefore } from './verifyVirtualdj'

type Library = WritableProgram
type Place = VerifyProgram

// One conversion as the job left it: the file and Music already judged in verification, the
// libraries it will touch still checking. from is the file the libraries followed (the copy
// replaced, else the source), source the file converted. engineStep marks an Engine row the
// job's own Engine DJ step wrote, which is there whatever the flush did.
export interface VerifyEntry {
  trackId: string
  from: string
  source: string
  to: string
  samplesKept: boolean
  originalKept: boolean
  places: Set<VerifyPlace>
  file: FileExpect
  music?: MusicExpect
  rekordbox?: RekordboxBefore
  // What the last rekordbox write of the track did to each row's cues and playlists, by row
  // (RepointResult.witnessed), kept for every later read of it.
  rekordboxWitness?: Record<string, RepointVerdict>
  engine?: EngineBefore
  virtualdj?: VirtualdjBefore
  traktorPatch?: NmlPatch
  engineStep?: boolean
  // The playlists the job asked each library to put the track in, written by the queue apply
  // that follows the flush, along with a row for a track the library never had.
  playlists?: Partial<Record<Library, RekordboxPlaylistTarget[]>>
  adds?: Partial<Record<Library, true>>
  // How the conversion moved the cues in rekordbox's timeline (the repoint's audio), handed
  // again with a repoint the library never applied.
  cueShiftMs?: number
  // The same move as Engine DJ counts it, handed again with the repoint and expected of the row.
  engineShift?: EngineShift
  // The source's size before a rewrite in place, handed again with the repoint.
  fromBytes?: number
  // The stars the save changed for Engine DJ's row (see EngineRepoint), handed again with
  // the repoint: by a retry the editor no longer counts them as a change.
  engineRating?: number
  // A replacement no measure vouches for the same audio, whose analysis Engine is to redo.
  reanalyse?: true
  // Another master, whose cues rekordbox settles on the new grid, handed again with the repoint.
  snapToGrid?: true
  names?: EngineExpect['names']
  // The tags the review left, as the move wrote them into rekordbox: its check does not read
  // them, so a retried move has to carry them again.
  meta?: RekordboxMeta
  // The original held under «Nunca» for this verdict (claimHeldOriginal).
  heldOriginal?: string
  verification: Verification
}

// A patch by the source its entry is found by, the same identity the Traktor queue keeps
// (queuedNmlPatch.from): a queued patch comes back from JSON as another object.
export const traktorPatchKey = (patch: NmlPatch) =>
  [patch.volume, patch.dir, patch.file].map((s) => s.normalize('NFC')).join('\0')

// What a collection write knew: the FILE of the entry each patch matched in the NML it wrote
// over (matchedEntryFiles inside syncCollection), by traktorPatchKey, null where Traktor had
// no entry, and what the write did to that entry's cues (cuesWritten); or 'failed' when
// nothing was written.
export type TraktorWrite =
  | {
      before: Map<string, string | null>
      cuesKept?: Map<string, boolean | null>
      cuesUnmoved?: Map<string, boolean | null>
      lists?: Map<string, { id: string; name: string }[] | null>
      listsLost?: Map<string, LostList[] | null>
      stayed?: string[]
    }
  | 'failed'

// 'failed' is a write that went wrong or a flush that threw: nothing is known, nothing pending.
// 'later' is an end nested in a batch still open: it took nothing, the outer end will.
export interface FlushOutcome {
  rekordbox: 'written' | 'queued' | 'off' | 'failed' | 'later'
  engine: 'written' | 'queued' | 'off' | 'failed' | 'later'
  traktor: TraktorWrite | 'queued' | 'off' | 'later'
  virtualdj: 'written' | 'queued' | 'off' | 'failed' | 'later'
  added?: Partial<Record<'rekordbox' | 'engine' | 'serato' | 'traktor' | 'virtualdj', string[]>>
  // The new files of replacements whose entry stayed on the old file there, the way
  // TraktorWrite.stayed says it for Traktor.
  stayed?: Partial<Record<'rekordbox' | 'engine' | 'virtualdj', string[]>>
  // The new files of the replacements whose move the run queued for Serato.
  seratoMoved?: string[]
}

// How a queue apply went; Traktor's carries its write's facts like the flush.
export type QueueApplied = 'written' | TraktorWrite

type Read<T> = Promise<T[] | 'unreadable'>

export interface VerifyRegistryDeps {
  emit: (trackId: string, v: Verification) => void
  readRekordbox: (list: VerifyEntry[]) => Read<PlaceCheck>
  readEngine: (list: VerifyEntry[]) => Read<PlaceCheck>
  readTraktor: (list: (TraktorExpect | TraktorAddExpect)[]) => Read<PlaceCheck | null>
  readVirtualdj: (list: VerifyEntry[]) => Read<PlaceCheck>
  readSerato: (list: VerifyEntry[]) => Read<PlaceCheck>
  readFile: (e: FileExpect) => Promise<PlaceCheck>
  readMusic: (e: MusicExpect) => Promise<PlaceCheck>
  // True when the library is not there to take the repoint now: it waits in the queue until
  // the library is back. One found open is told by the apply (afterQueueWaits).
  requeue: (place: Place, e: VerifyEntry) => boolean
  exists: (path: string) => Promise<boolean>
  // One file's comparable spelling as the libraries resolve it (links, case, composition):
  // two paths name the same file when their keys match.
  pathKey?: (path: string) => string
}

const PROGRAM: Record<Place, string> = {
  rekordbox: 'rekordbox',
  engine: 'Engine DJ',
  traktor: 'Traktor',
  virtualdj: 'VirtualDJ',
  serato: 'Serato',
}

const pending = (place: Place): PlaceCheck => ({
  place,
  state: 'pending',
  detail: { key: 'pending', params: { program: PROGRAM[place] } },
})
const checking = (place: Place): PlaceCheck => ({
  place,
  state: 'checking',
  detail: { key: 'checking' },
})
const unreadable = (place: Place): PlaceCheck => ({
  place,
  state: 'unreadable',
  detail: { key: `${place}Unreadable` },
})

// Serato takes no playlists or adds from a conversion through the check: only its move.
const inPlaylists = (e: VerifyEntry, place: Place) =>
  place !== 'serato' && ((e.playlists?.[place]?.length ?? 0) > 0 || e.adds?.[place] === true)

// A source with no row in rekordbox or Engine was never touched there: nothing to list.
const LISTED: Record<
  Library,
  { touches: (e: VerifyEntry) => boolean; byJob: (e: VerifyEntry) => boolean }
> = {
  rekordbox: {
    touches: (e) => e.rekordbox !== 'absent' || inPlaylists(e, 'rekordbox'),
    byJob: () => false,
  },
  engine: {
    touches: (e) => e.engine !== 'absent' || e.engineStep === true || inPlaylists(e, 'engine'),
    byJob: (e) => e.engineStep === true,
  },
  traktor: {
    touches: (e) => e.traktorPatch !== undefined || inPlaylists(e, 'traktor'),
    byJob: () => false,
  },
  virtualdj: {
    touches: (e) =>
      (e.virtualdj !== undefined && e.virtualdj !== 'absent') || inPlaylists(e, 'virtualdj'),
    byJob: () => false,
  },
}

const without = (v: Verification, place: VerifyPlace): Verification => {
  const checks = v.checks.filter((c) => c.place !== place)
  return { status: verificationStatus(checks), checks }
}

function touches(e: VerifyEntry, place: Library): boolean {
  if (!e.places.has(place)) return false
  return LISTED[place].touches(e)
}

const stateOf = (e: VerifyEntry, place: VerifyPlace) =>
  e.verification.checks.find((c) => c.place === place)?.state

export function createVerifyRegistry(deps: VerifyRegistryDeps) {
  const pathKey = deps.pathKey ?? ((p: string) => p.normalize('NFC'))
  const samePath = (a: string, b: string) => pathKey(a) === pathKey(b)
  // A conversion written over its own path is found by the repoint on the row it already
  // moved, which would shift its cues again.
  const stillOld = (e: VerifyEntry, place: Place) =>
    !samePath(e.from, e.to) &&
    e.verification.checks.find((c) => c.place === place)?.detail.key === `${place}StillOld`
  // A Traktor patch no write ever matched has nothing to be read against: only writing it
  // again can tell.
  const neverWritten = (e: VerifyEntry, place: Place) =>
    place === 'traktor' &&
    e.traktorPatch !== undefined &&
    stateOf(e, place) === 'unreadable' &&
    !traktorBefore.has(e.trackId) &&
    !samePath(e.from, e.to)
  const entries = new Map<string, VerifyEntry>()
  // The Traktor fact each track was last written with, kept for a later re-read. A track
  // with none was never written, and its re-read cannot say anything.
  const traktorBefore = new Map<string, string | null>()
  const traktorCues = new Map<string, boolean | null>()
  const traktorUnmoved = new Map<string, boolean | null>()
  const traktorLists = new Map<string, { id: string; name: string }[]>()
  // The playlists the Traktor writes of the track took its entry out of, as each write said of
  // the collection it put on disk (listsLost). traktorLists serves the one read that follows
  // a write; these stand for every later one, and a second write adds to them: read from a
  // collection the first already damaged, it finds nothing more to lose and proves no repair.
  // A track converted again is another job, judged by its own writes alone.
  const traktorLost = new Map<string, LostList[]>()
  // Tracks whose repoint sits in a queue, by place: re-checked when that queue applies.
  const awaiting: Record<Place, Set<VerifyEntry>> = {
    rekordbox: new Set(),
    engine: new Set(),
    traktor: new Set(),
    virtualdj: new Set(),
    serato: new Set(),
  }
  // Tracks no flush has judged yet, by library, with the order they were registered in: a
  // flush judges only what was registered before its batch ended, and leaves a library it
  // took nothing from for the end that will.
  const unflushed: Record<Library, Set<VerifyEntry>> = {
    rekordbox: new Set(),
    engine: new Set(),
    traktor: new Set(),
    virtualdj: new Set(),
  }
  const order = new WeakMap<VerifyEntry, number>()
  let registered = 0

  // A track converted again while its checks were running has a newer entry; the old
  // entry's results are never sent for it.
  const live = (e: VerifyEntry) => entries.get(e.trackId) === e

  const replace = (e: VerifyEntry, result: PlaceCheck | null, place: VerifyPlace) => {
    e.verification =
      result === null ? without(e.verification, place) : withChecks(e.verification, [result])
  }
  // Each update names the conversion it belongs to and counts up from the result's seq 0:
  // the renderer keeps only the newest word about the conversion it holds.
  const stamps = new WeakMap<VerifyEntry, { job?: string; seq: number }>()
  const emit = (e: VerifyEntry) => {
    if (!live(e)) return
    const stamp = stamps.get(e) ?? { job: e.verification.job, seq: 0 }
    stamps.set(e, stamp)
    stamp.seq += 1
    const originalHeld = settleHeldOriginal(e.heldOriginal, e.verification.status)
    deps.emit(e.trackId, {
      ...e.verification,
      job: stamp.job,
      seq: stamp.seq,
      ...(originalHeld ? { originalHeld } : {}),
    })
  }

  // Tracks a flush, a queue apply or a retry is still working on: a new batch must not clear
  // one that turned ok halfway, or its emit would find it gone.
  const working = new Map<VerifyEntry, number>()
  async function during<T>(list: VerifyEntry[], work: () => Promise<T>): Promise<T> {
    for (const e of list) working.set(e, (working.get(e) ?? 0) + 1)
    try {
      return await work()
    } finally {
      for (const e of list) {
        const n = (working.get(e) ?? 1) - 1
        if (n === 0) working.delete(e)
        else working.set(e, n)
      }
    }
  }

  const hold = (place: Place, e: VerifyEntry) => {
    awaiting[place].add(e)
    replace(e, pending(place), place)
  }

  // A Traktor write reads the playlists naming the entry just before it writes, and its own
  // check holds the entry to them. A later read without a new write finds the DJ's edits in
  // Traktor since (a playlist deleted names nothing), so it does not judge them.
  const forgetLater = (place: Place, e: VerifyEntry) => {
    if (place === 'traktor') traktorLists.delete(e.trackId)
  }

  // result null re-reads what is there with the facts already known.
  async function check(place: Place, list: VerifyEntry[], result: QueueApplied | null) {
    for (const e of list) awaiting[place].delete(e)
    return CHECKS[place](list, result)
  }

  const checkRow =
    (place: Place, read: (list: VerifyEntry[]) => Read<PlaceCheck>) =>
    async (list: VerifyEntry[], result: QueueApplied | null) => {
      if (list.length === 0) return
      if (result === 'failed') {
        for (const e of list) replace(e, unreadable(place), place)
        return
      }
      settle(place, list, await read(list).catch(() => 'unreadable' as const))
    }

  // A reader that answered for some other number of tracks cannot be lined up with them.
  function settle(
    place: Place,
    list: VerifyEntry[],
    results: (PlaceCheck | null)[] | 'unreadable',
  ) {
    const aligned = results !== 'unreadable' && results.length === list.length
    list.forEach((e, i) => {
      replace(e, aligned ? results[i] : unreadable(place), place)
    })
  }

  // A failed write changed nothing: what the last one matched still holds.
  function recordTraktor(e: VerifyEntry, result: QueueApplied | null) {
    const patch = e.traktorPatch
    if (result === 'written' || !patch) traktorBefore.delete(e.trackId)
    else if (result && result !== 'failed') {
      const key = traktorPatchKey(patch)
      if (result.before.has(key)) traktorBefore.set(e.trackId, result.before.get(key) ?? null)
      else traktorBefore.delete(e.trackId)
      const cues = result.cuesKept?.get(key)
      if (cues === undefined) traktorCues.delete(e.trackId)
      else traktorCues.set(e.trackId, cues)
      const unmoved = result.cuesUnmoved?.get(key)
      if (unmoved === undefined) traktorUnmoved.delete(e.trackId)
      else traktorUnmoved.set(e.trackId, unmoved)
      const lists = result.lists?.get(key)
      if (lists) traktorLists.set(e.trackId, lists)
      else traktorLists.delete(e.trackId)
      const lost = result.listsLost?.get(key) ?? []
      const known = traktorLost.get(e.trackId) ?? []
      // A playlist a later write made vanish is gone for good, whatever the first said of it.
      if (lost.length > 0)
        traktorLost.set(e.trackId, [
          ...known.map((k) => lost.find((l) => l.id === k.id && l.gone) ?? k),
          ...lost.filter((l) => !known.some((k) => k.id === l.id)),
        ])
    }
  }

  async function checkTraktor(list: VerifyEntry[], result: QueueApplied | null) {
    const expects: { e: VerifyEntry; expect: TraktorExpect | TraktorAddExpect }[] = []
    for (const e of list) {
      const patch = e.traktorPatch
      recordTraktor(e, result)
      const before = traktorBefore.get(e.trackId)
      if (result !== 'failed' && e.adds?.traktor && (!patch || before == null))
        expects.push({
          e,
          expect: { add: true, to: e.to, playlists: e.playlists?.traktor ?? [] },
        })
      else if (result === 'failed' || !patch || before === undefined)
        replace(e, unreadable('traktor'), 'traktor')
      else
        expects.push({
          e,
          expect: {
            patch,
            before,
            cuesKept: traktorCues.get(e.trackId),
            ...(traktorUnmoved.has(e.trackId)
              ? { cuesUnmoved: traktorUnmoved.get(e.trackId) }
              : {}),
            ...(traktorLists.has(e.trackId) ? { listed: traktorLists.get(e.trackId) } : {}),
            ...(traktorLost.has(e.trackId) ? { lost: traktorLost.get(e.trackId) } : {}),
            ...(e.names ? { names: e.names } : {}),
            ...(e.playlists?.traktor ? { to: e.to, playlists: e.playlists.traktor } : {}),
          },
        })
    }
    if (expects.length === 0) return
    const results = await deps
      .readTraktor(expects.map((x) => x.expect))
      .catch(() => 'unreadable' as const)
    settle(
      'traktor',
      expects.map((x) => x.e),
      results,
    )
  }

  const CHECKS: Record<Place, (list: VerifyEntry[], result: QueueApplied | null) => Promise<void>> =
    {
      rekordbox: checkRow('rekordbox', (list) => deps.readRekordbox(list)),
      engine: checkRow('engine', (list) => deps.readEngine(list)),
      traktor: checkTraktor,
      virtualdj: checkRow('virtualdj', (list) => deps.readVirtualdj(list)),
      serato: checkRow('serato', (list) => deps.readSerato(list)),
    }

  return {
    // The first track of a new batch clears the tracks already verified: nothing more can
    // happen to them, and the registry stays the size of what is still open.
    register(e: VerifyEntry): void {
      if (PLACE_PROGRAMS.every((place) => unflushed[place].size === 0))
        for (const [id, old] of entries)
          if (old.verification.status === 'ok' && !working.has(old)) {
            entries.delete(id)
            traktorBefore.delete(id)
            traktorCues.delete(id)
            traktorUnmoved.delete(id)
            traktorLists.delete(id)
            traktorLost.delete(id)
          }
      const previous = entries.get(e.trackId)
      if (previous) {
        for (const place of PLACE_PROGRAMS) {
          awaiting[place].delete(previous)
          unflushed[place].delete(previous)
        }
        awaiting.serato.delete(previous)
      }
      entries.set(e.trackId, e)
      stamps.set(e, { job: e.verification.job, seq: e.verification.seq ?? 0 })
      traktorBefore.delete(e.trackId)
      traktorCues.delete(e.trackId)
      traktorUnmoved.delete(e.trackId)
      traktorLists.delete(e.trackId)
      traktorLost.delete(e.trackId)
      registered += 1
      order.set(e, registered)
      for (const place of PLACE_PROGRAMS) unflushed[place].add(e)
    },

    // A rekordbox write, from a flush or a queue apply, hands over what it did to the rows of
    // the tracks it moved. A write that could not tell clears what an earlier one said: it
    // may have moved the cues again. Each path is keyed once: the app resolves it on disk, and
    // a batch is hundreds of tracks.
    rekordboxWritten(list: { to: string }[], results: RepointResult[]): void {
      const byKey = new Map<string, VerifyEntry[]>()
      for (const e of entries.values()) {
        const key = pathKey(e.to)
        byKey.set(key, [...(byKey.get(key) ?? []), e])
      }
      list.forEach((repoint, i) => {
        const result = results[i]
        if (!result?.written) return
        for (const e of byKey.get(pathKey(repoint.to)) ?? []) e.rekordboxWitness = result.witnessed
      })
    },

    // Where a batch ends: its flush judges the tracks registered up to here.
    cut(): number {
      return registered
    },

    async afterFlush(outcome: FlushOutcome, upTo = registered): Promise<void> {
      for (const [place, paths] of Object.entries(outcome.added ?? {}) as [
        'rekordbox' | 'engine' | 'serato' | 'traktor' | 'virtualdj',
        string[],
      ][]) {
        // Engine DJ and Serato adds are reported only so the new tracks can be marked: the
        // check never verified adds there, and must not start reading them back.
        if (place === 'engine' || place === 'serato') continue
        const keys = new Set(paths.map(pathKey))
        for (const e of entries.values())
          if (keys.has(pathKey(e.to))) e.adds = { ...e.adds, [place]: true }
      }
      const mine = {} as Record<Library, VerifyEntry[]>
      for (const place of PLACE_PROGRAMS) {
        mine[place] =
          outcome[place] === 'later'
            ? []
            : [...unflushed[place]].filter((e) => (order.get(e) ?? 0) <= upTo)
        for (const e of mine[place]) unflushed[place].delete(e)
        mine[place] = mine[place].filter(live)
      }
      const flushed = [...new Set(PLACE_PROGRAMS.flatMap((place) => mine[place]))]
      await during(flushed, async () => {
        await Promise.all(
          PLACE_PROGRAMS.map(async (place) => {
            const listed = mine[place].filter((e) => e.places.has(place))
            const touched = listed.filter((e) => touches(e, place))
            const byJob = touched.filter((e) => LISTED[place].byJob(e))
            const byFlush = touched.filter((e) => !byJob.includes(e))
            const result = outcome[place]
            if (result === 'later') return
            for (const e of listed)
              if (!touched.includes(e) || (result === 'off' && byFlush.includes(e)))
                replace(e, null, place)
            if (result === 'queued') for (const e of byFlush) hold(place, e)
            const wrote = result === 'written' || typeof result === 'object'
            const byOps =
              wrote || result === 'queued' ? touched.filter((e) => inPlaylists(e, place)) : []
            for (const e of byOps)
              if (result === 'queued') hold(place, e)
              else {
                if (typeof result === 'object') recordTraktor(e, result)
                awaiting[place].add(e)
              }
            await Promise.all([
              check(
                place,
                byJob.filter((e) => !byOps.includes(e)),
                null,
              ),
              result === 'off' || result === 'queued'
                ? undefined
                : check(
                    place,
                    byFlush.filter((e) => !byOps.includes(e)),
                    result,
                  ),
            ])
          }),
        )
        const seratoMoved = new Set((outcome.seratoMoved ?? []).map(pathKey))
        for (const e of flushed)
          if (seratoMoved.has(pathKey(e.to))) {
            e.places.add('serato')
            awaiting.serato.add(e)
            replace(e, checking('serato'), 'serato')
          }
        for (const e of flushed) emit(e)
      })
    },

    // stillQueued: the apply was refused and left the repoints in the queue, so the tracks
    // held on them are re-checked when a later apply writes them.
    async afterQueueApplied(
      place: Place,
      result: QueueApplied,
      stillQueued = false,
    ): Promise<void> {
      const held = [...awaiting[place]]
      for (const e of held) forgetLater(place, e)
      await during(held, async () => {
        await check(place, held, result)
        if (result === 'failed' && stillQueued) for (const e of held) awaiting[place].add(e)
        for (const e of held) emit(e)
      })
    },

    // An apply that wrote the track ops: the tracks waiting on their playlists are read.
    async afterTrackOps(place: Place): Promise<void> {
      const held = [...awaiting[place]].filter((e) => inPlaylists(e, place))
      if (held.length === 0) return
      for (const e of held) forgetLater(place, e)
      await during(held, async () => {
        await check(place, held, null)
        for (const e of held) emit(e)
      })
    },

    // An apply that found the program open: the tracks a retry left checking wait for it to
    // close.
    async afterQueueWaits(place: Place): Promise<void> {
      const held = [...awaiting[place]].filter((e) => stateOf(e, place) === 'checking')
      for (const e of held) {
        replace(e, pending(place), place)
        emit(e)
      }
    },

    // The worst place decides: a file or Music entry that does not add up is converted again
    // while its source is there to convert from, and only re-read once the source is gone
    // (the only copy left would be the suspect file). A library is handed its repoint again
    // and re-checked when the queue applies; a place that could not be read is read again.
    async retry(trackId: string): Promise<'rerun-job' | 'rechecked'> {
      const e = entries.get(trackId)
      if (!e) throw errorWithKey('verifyUnknownTrack')
      return during([e], () => recheck(e))
    },

    // The DJ added the track to Music by hand after its check: Music is read again for the
    // entry that add made. A track whose job never went to Music has nothing to re-read.
    async musicAdded(trackId: string, pid: string): Promise<void> {
      const e = entries.get(trackId)
      if (!e?.music) return
      const music = { ...e.music, pid }
      e.music = music
      await during([e], async () => {
        replace(e, await deps.readMusic(music), 'appleMusic')
        emit(e)
      })
    },

    get(trackId: string): Verification | undefined {
      return entries.get(trackId)?.verification
    },
  }

  async function recheck(e: VerifyEntry): Promise<'rerun-job' | 'rechecked'> {
    const bad = (place: VerifyPlace) => stateOf(e, place) === 'mismatch'
    const sourceGone =
      (bad('file') || bad('appleMusic')) &&
      (e.source.normalize('NFC') === e.to.normalize('NFC') || !(await deps.exists(e.source)))
    if ((bad('file') || bad('appleMusic')) && !sourceGone) return 'rerun-job'

    const rereadFile = sourceGone || stateOf(e, 'file') === 'unreadable'
    const rereadMusic =
      e.music !== undefined && (sourceGone || stateOf(e, 'appleMusic') === 'unreadable')
    if (rereadFile) replace(e, await deps.readFile(e.file), 'file')
    if (rereadMusic && e.music) replace(e, await deps.readMusic(e.music), 'appleMusic')
    if (sourceGone && bad('file'))
      replace(
        e,
        {
          place: 'file',
          state: 'mismatch',
          detail: { key: 'fileSourceGone', params: { kept: e.originalKept ? 1 : 0 } },
        },
        'file',
      )
    for (const place of PLACE_PROGRAMS) forgetLater(place, e)
    const handAgain = (place: Place) => {
      hold(place, e)
      if (!deps.requeue(place, e) && stateOf(e, place) === 'pending')
        replace(e, checking(place), place)
    }
    for (const place of [...PLACE_PROGRAMS, 'serato' as const]) {
      const state = stateOf(e, place)
      // Only a library still on the old file is handed its repoint again: one that already
      // names the file would move its cues a second time.
      if (stillOld(e, place) || neverWritten(e, place)) handAgain(place)
      else if (state === 'unreadable' || state === 'mismatch') {
        await check(place, [e], null)
        if (state === 'unreadable' && stillOld(e, place)) handAgain(place)
      }
    }
    emit(e)
    return 'rechecked'
  }
}
