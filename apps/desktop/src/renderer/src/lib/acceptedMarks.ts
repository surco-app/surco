import type { QueryClient } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { type CueDraft, startDraft } from '../../../shared/cueDraft'
import { SAME_POSITION_MS, type WantedCue } from '../../../shared/cueRules'
import { type DjProgram, programOf } from '../../../shared/djProgram'
import { editableGridOf } from '../../../shared/gridEdit'
import type { QueuedCues, SaveCuesRequest, TrackCueRow, TrackCues } from '../../../shared/types'
import { queuedCuesQuery, trackCuesQuery } from '../hooks/useTrackCues'
import { mapWithConcurrency } from './concurrency'
import { cueProgramOf, programsOfSave } from './cuePrograms'
import {
  type AutoMark,
  cueDraftKey,
  forgetDrafts,
  keepAutoMark,
  keepDraft,
  keptDrafts,
  onCueSessionReset,
  unsavedCueTracks,
} from './cueSession'
import type { TwinSettings } from './cueTwins'
import type { CollectionSettings } from './gridCollection'
import { type CueDraftsSaved, saveCueDrafts } from './saveCueDrafts'

export interface MarksBefore {
  contentId: string
  path: string
  label: string
  flowId: string
  // Null when what a twin had could not be known, so undo says it cannot put it back instead of
  // guessing and writing over it.
  cues: WantedCue[] | null
  loopIds: string[]
  // A queued save replaced by ours is lost if the queue is dropped, so undo writes it back,
  // grid included.
  fromQueue: QueuedCues | null
  // Undo gives the proposals back. A twin had none.
  mark: AutoMark | null
  // Tells our own waiting save from a newer one, and the cues we added from the DJ's. The
  // whole save, grid included: a later save that kept our cues but moved the grid replaced
  // ours in the queue, and dropping it would lose that grid.
  wrote: QueuedCues
  // Set when two accepts on the same selection were joined. 'written': the program had written
  // the first before the second queued, so dropping the queue would leave the first in place.
  // 'changed': the track changed between the two, so undo cannot go back past it.
  joined?: 'written' | 'changed'
}

export interface AcceptedMarks {
  contentId: string
  cues: number
  // What the track's mark becomes once the program has its cues. Until then it keeps its
  // proposals: «Ya marcada» never stands for cues that are only in a draft.
  mark: AutoMark
  // A draft edited after the accept is the DJ's, not ours to save. Null when accept left the
  // track untouched for a draft of the DJ's it could not build on.
  after: CueDraft | null
  // Null when the track had a draft of the DJ's: saving it would write their changes for them.
  before: MarksBefore | null
}

type AcceptedMarksSaved =
  | {
      ok: true
      saved: AcceptedMarks[]
      pending: number
      programs: DjProgram[]
      befores: MarksBefore[]
      done: Extract<CueDraftsSaved, { ok: true }>
      // The program of a track whose save its program refused once it tried it.
      refused?: DjProgram
    }
  | { ok: false; program?: DjProgram }

export type MarksBackOutcome = 'back' | 'dropped' | 'changed' | 'locked' | 'failed' | 'unknown'

interface MarksBack {
  ok: boolean
  skipped: number
  tracks: { contentId: string; outcome: MarksBackOutcome }[]
}

// Each check reads a whole track in the main process, so a large selection goes a few at a time,
// as Save all does.
const CHECKS_AT_ONCE = 4

const near = (a: number, b: number): boolean => Math.abs(a - b) <= SAME_POSITION_MS

// A program that keeps no colour, such as Traktor, reads every hot cue back in its fixed one:
// that is what a colour we wrote looks like there, not a colour the DJ gave.
const readBackColour = (contentId: string): ((colour: number | null) => number | null) => {
  const fixed = cueProgramOf(contentId).fixedColour
  return (colour) => fixed ?? colour
}

const sameSave = (a: QueuedCues, b: QueuedCues): boolean =>
  JSON.stringify([a.wanted, a.fingerprint, a.grid ?? null, a.gridFingerprint ?? null]) ===
  JSON.stringify([b.wanted, b.fingerprint, b.grid ?? null, b.gridFingerprint ?? null])

// The twin's cues as the save planned on them: the flow only adds after what the twin held, and
// the plan read it through the same queries, so the cache holds what it started from. The
// program has the save by now, so reading it again would give our cues: when the cache no
// longer has it, or does not lead the save, the twin is still listed with what it had unknown.
function twinBefore(client: QueryClient, req: SaveCuesRequest, flowId: string): MarksBefore {
  const read = client.getQueryData<TrackCues | null>(trackCuesQuery(req.contentId).queryKey)
  const queued = client.getQueryData<QueuedCues | null>(queuedCuesQuery(req.contentId).queryKey)
  const fresh = !!read && !!queued && queued.fingerprint === read.fingerprint
  const had = !read
    ? null
    : fresh && queued
      ? queued.wanted
      : read.cues.map(({ id, ms, kind, color }) => ({ id, ms, kind, color }))
  const cues =
    had && JSON.stringify(req.wanted.slice(0, had.length)) === JSON.stringify(had) ? had : null
  return {
    contentId: req.contentId,
    path: req.path,
    label: req.label,
    flowId,
    cues,
    loopIds: read?.cues.filter((c) => c.loop).map((c) => c.id) ?? [],
    fromQueue: fresh ? queued : null,
    mark: null,
    wrote: req,
  }
}

async function forgetWritten(client: QueryClient, ids: string[]): Promise<void> {
  await client.invalidateQueries({ queryKey: ['rekordbox-queued-cues'] })
  await Promise.all(
    ids.map((id) => client.invalidateQueries({ queryKey: trackCuesQuery(id).queryKey })),
  )
}

// Saves, in one write, the tracks whose accepted draft is still exactly what accept left. A
// track the DJ had changes waiting on, or edited since, stays a draft for them to save.
export async function saveAcceptedMarks(
  client: QueryClient,
  accepted: AcceptedMarks[],
  settings: TwinSettings & CollectionSettings,
  savable: (contentId: string) => boolean,
): Promise<AcceptedMarksSaved | null> {
  const kept = new Map(keptDrafts().map((d) => [d.contentId, d.draft]))
  const mine = accepted.filter((a) => a.before !== null && kept.get(a.contentId) === a.after)
  if (mine.length === 0) return null
  const ids = new Set(mine.map((a) => a.contentId))
  // Accepting in a batch answers the suggestions of a track, not its grid: what waits in To
  // review for the DJ's look stays there.
  const done = await saveCueDrafts(client, settings, (id) => ids.has(id) && savable(id), savable, {
    answered: false,
    accepted: new Set(mine.flatMap((a) => (a.mark.kind === 'marked' ? [a.contentId] : []))),
  })
  // Nothing chosen could be saved now: the line names the program that held them back.
  if (!done) {
    const held = mine.find((a) => !savable(a.contentId))
    return held ? { ok: false, program: programOf(held.contentId) } : { ok: false }
  }
  if (!done.ok) return done.program ? { ok: false, program: done.program } : { ok: false }
  // Main wrote none of them: analysed on another audio since they were read.
  if (done.mine.length === 0) return { ok: false, program: programOf(mine[0].contentId) }
  const taken = await mapWithConcurrency(done.mine, CHECKS_AT_ONCE, (r) => saveEntered(client, r))
  const refused = done.mine.filter((_, at) => !taken[at])
  // A refused save leaves the track as an up-front refusal does: its proposals, and the
  // accepted cues as a draft for Guardar, on the read the program still holds. One the DJ
  // edited while the save ran keeps their newer draft.
  const editedMeanwhile = unsavedCueTracks()
  for (const r of refused) {
    const a = mine.find((m) => m.contentId === r.contentId)
    if (!a?.after || editedMeanwhile.has(r.contentId)) continue
    const { path, label, fingerprint, provisional } = r
    keepDraft(
      r.contentId,
      cueDraftKey(r.contentId, fingerprint, null),
      a.after,
      { path, label, fingerprint, ...(provisional && { provisional }) },
      null,
    )
  }
  // A twin is written by its own program, which may take it when the track's own turned it down.
  if (refused.length === done.mine.length && done.twins.length === 0)
    return { ok: false, program: programOf(refused[0].contentId) }
  const entered = done.mine.filter((_, at) => taken[at])
  const written = mine.filter((a) => entered.some((r) => r.contentId === a.contentId))
  for (const a of written) keepAutoMark(a.contentId, a.mark)
  // One edited while the save ran keeps its draft: written, yet still pending for the DJ.
  const saved = written.filter((a) => !unsavedCueTracks().has(a.contentId))
  const befores = written.flatMap((a) => (a.before ? [a.before] : []))
  // Every twin was planned from one of the tracks sent, the first with its file. One planned from
  // a refused track was still written, so it needs its way back too.
  const twins = mine
    .flatMap((a) =>
      a.before && done.mine.some((r) => r.contentId === a.contentId) ? [a.before] : [],
    )
    .filter((b, at, all) => all.findIndex((o) => o.path === b.path) === at)
    .flatMap((source) =>
      done.twins
        .filter((req) => req.path === source.path)
        .map((req) => twinBefore(client, req, source.flowId)),
    )
  await forgetWritten(
    client,
    [...done.mine, ...done.twins].map((r) => r.contentId),
  )
  return {
    ok: true,
    saved,
    pending: accepted.length - saved.length,
    programs: refused.length > 0 ? programsOfSave([...entered, ...done.twins]) : done.programs,
    befores: [...befores, ...twins],
    done: { ...done, mine: entered },
    ...(refused.length > 0 && { refused: programOf(refused[0].contentId) }),
  }
}

// What a program keeps of a save: the others leave out CALLs, and Traktor its last hot cue.
function keeps(contentId: string, cue: WantedCue): boolean {
  const program = cueProgramOf(contentId)
  return cue.kind === 0 ? program.writesCalls : program.slots.kinds.includes(cue.kind)
}

const holds = (contentId: string, cues: TrackCueRow[], wanted: WantedCue[]): boolean =>
  wanted
    .filter((w) => keeps(contentId, w))
    .every((w) => cues.some((c) => c.kind === w.kind && near(c.ms, w.ms)))

// cues.save resolves once the program has the save, and a program may still refuse it when it
// applies it (too many cues, or cues changed under it) with only a notice. So the program is
// let finish, and the save entered if it still waits, as with the program open, or if the track
// holds every cue it wrote. A track that cannot be read counts as entered: nobody saw it refused.
export async function saveEntered(client: QueryClient, req: SaveCuesRequest): Promise<boolean> {
  try {
    await window.api.cues.settle(req.contentId)
    const [read, queued] = await Promise.all([
      client.fetchQuery({ ...trackCuesQuery(req.contentId), staleTime: 0 }),
      client.fetchQuery({ ...queuedCuesQuery(req.contentId), staleTime: 0 }),
    ])
    if (queued !== null && sameSave(queued, req)) return true
    if (!read) return true
    return holds(req.contentId, read.cues, req.wanted)
  } catch {
    return true
  }
}

// Each cue the track had before, on the cue the program reads now. rekordbox keeps a database
// id per cue across a save, so there the id says which cue it is. Traktor names a cue by its
// place in the entry and Engine DJ, Serato and VirtualDJ by its slot, and accept may give the
// cues new letters, so after our save the same id can name another cue: there the cue is the
// one on the same spot, since accept never moves a cue the track had. Anything left over must
// be a cue the save added; any other cue came later and would be lost, so the track is left.
function cuesBack(
  contentId: string,
  now: TrackCueRow[],
  before: WantedCue[],
  wrote: WantedCue[],
): WantedCue[] | null {
  const idsStable = programOf(contentId) === 'rekordbox'
  const read = readBackColour(contentId)
  const left = [...now]
  const back: WantedCue[] = []
  for (const cue of before) {
    const spot = left.filter((r) => near(r.ms, cue.ms))
    const row =
      idsStable && cue.id !== undefined
        ? spot.find((r) => r.id === cue.id)
        : [...spot].sort(
            (a, b) =>
              Number(a.kind !== cue.kind) - Number(b.kind !== cue.kind) ||
              Math.abs(a.ms - cue.ms) - Math.abs(b.ms - cue.ms),
          )[0]
    if (!row) return null
    left.splice(left.indexOf(row), 1)
    // Undo takes back only what accept did: a colour that no longer is the one accept wrote
    // was given by the DJ since, in the program, and is theirs.
    const written = wrote.find((w) => w.kind === cue.kind && near(w.ms, cue.ms))
    const theirs = written !== undefined && row.color !== read(written.color)
    // The same for a nudge under SAME_POSITION_MS: the program's position is the DJ's.
    const nudged = written !== undefined && row.ms !== written.ms
    back.push({
      ...cue,
      id: row.id,
      ms: nudged ? row.ms : cue.ms,
      color: theirs ? row.color : cue.color,
    })
  }
  return left.every((r) => wrote.some((w) => w.kind === r.kind && near(w.ms, r.ms))) ? back : null
}

const loopIdsOf = (before: MarksBefore, had: WantedCue[], back: WantedCue[]): string[] =>
  had.flatMap((c, i) => {
    const id = back[i].id
    return c.id !== undefined && before.loopIds.includes(c.id) && id !== undefined ? [id] : []
  })

// Puts each track back as it was before the accept and saves them all in one write. A track
// is skipped, and said so, when the DJ changed it since in Surco or in the program. The reads
// go out a few at a time, so a large selection neither waits track by track nor stalls the app.
export async function undoAcceptedMarks(
  client: QueryClient,
  befores: MarksBefore[],
  settings: TwinSettings & CollectionSettings,
  savable: (contentId: string) => boolean,
): Promise<MarksBack> {
  const outcomes = new Map<string, MarksBackOutcome>()
  const putBack: { before: MarksBefore; draft: CueDraft }[] = []
  const readNow = (contentId: string) =>
    client.fetchQuery({ ...trackCuesQuery(contentId), staleTime: 0 }).catch(() => null)
  const reads = await mapWithConcurrency(befores, CHECKS_AT_ONCE, ({ contentId }) =>
    Promise.all([
      client.fetchQuery({ ...queuedCuesQuery(contentId), staleTime: 0 }),
      readNow(contentId),
    ]),
  )
  const takenOut: MarksBefore[] = []
  const writeBack = (
    before: MarksBefore,
    had: WantedCue[],
    read: TrackCues | null,
    queued: QueuedCues | null,
    ours: boolean,
  ): void => {
    const { contentId } = before
    if (!savable(contentId)) {
      outcomes.set(contentId, 'locked')
      return
    }
    // Our save still waits, so the program holds what it held when we queued it, unless the DJ
    // edited the track there since: then writing back would throw that edit away.
    const moved = ours && read !== null && read.fingerprint !== before.wrote.fingerprint
    // With a joined accept whose first save the program wrote, the cues it holds are that
    // save's: they are found by where they sit, never by the ids they had before it.
    const verbatim = ours && before.joined !== 'written'
    const back =
      !read || moved
        ? null
        : verbatim
          ? had
          : cuesBack(contentId, read.cues, had, before.wrote.wanted)
    if (!read || !back) {
      outcomes.set(contentId, 'changed')
      return
    }
    const earlier = verbatim ? before.fromQueue : null
    const programGrid = earlier ? editableGridOf(read.grid) : null
    const draft = earlier
      ? startDraft(
          back,
          before.flowId,
          before.loopIds,
          earlier.grid ?? programGrid,
          earlier.gridFingerprint ?? read.gridFingerprint,
          programGrid,
        )
      : startDraft(back, before.flowId, loopIdsOf(before, had, back))
    keepDraft(
      contentId,
      cueDraftKey(contentId, read.fingerprint, queued),
      draft,
      { path: before.path, label: before.label, fingerprint: read.fingerprint },
      ours ? queued : null,
    )
    putBack.push({ before, draft })
  }
  for (const [at, before] of befores.entries()) {
    const { contentId } = before
    const had = before.cues
    if (had === null) {
      outcomes.set(contentId, 'unknown')
      continue
    }
    if (unsavedCueTracks().has(contentId) || before.joined === 'changed') {
      outcomes.set(contentId, 'changed')
      continue
    }
    const [queued, read] = reads[at]
    const ours = queued !== null && sameSave(queued, before.wrote)
    if (queued !== null && !ours) {
      outcomes.set(contentId, 'changed')
      continue
    }
    // Taking a waiting save out drops the whole queued save of the track. When the accept was
    // built on an earlier waiting save, ours replaced it, so dropping would lose that one too:
    // it is written back instead.
    if (ours && !before.fromQueue && before.joined !== 'written') {
      const dropped = await window.api.cues.undo(contentId).then(
        () => true,
        () => false,
      )
      if (dropped) takenOut.push(before)
      else outcomes.set(contentId, 'failed')
      continue
    }
    writeBack(before, had, read, queued, ours)
  }
  // The program may have written a save between the read above and its drop, and dropping one
  // that has left the queue does nothing: read again, such a track is put back as a written one.
  await Promise.all(
    [...new Map(takenOut.map((b) => [programOf(b.contentId), b.contentId])).values()].map((id) =>
      window.api.cues.settle(id).catch(() => {}),
    ),
  )
  const after = await mapWithConcurrency(takenOut, CHECKS_AT_ONCE, (b) => readNow(b.contentId))
  for (const [at, before] of takenOut.entries()) {
    const { contentId, cues, wrote, mark } = before
    const read = after[at]
    if (
      cues &&
      read &&
      read.fingerprint !== wrote.fingerprint &&
      holds(contentId, read.cues, wrote.wanted)
    ) {
      writeBack(before, cues, read, null, false)
      continue
    }
    outcomes.set(contentId, 'dropped')
    if (mark) keepAutoMark(contentId, mark)
  }
  let ok = ![...outcomes.values()].includes('failed')
  if (putBack.length > 0) {
    const ids = new Set(putBack.map((p) => p.before.contentId))
    const done = await saveCueDrafts(client, settings, (id) => ids.has(id), savable, {
      answered: false,
      restores: true,
    })
    const saved = done?.ok === true
    // Kept only for this save: when it fails, no draft is left that the DJ never made.
    if (!saved) {
      const now = new Map(keptDrafts().map((d) => [d.contentId, d.draft]))
      forgetDrafts(
        putBack.flatMap((p) =>
          now.get(p.before.contentId) === p.draft ? [p.before.contentId] : [],
        ),
      )
      ok = false
    }
    for (const { before } of putBack) {
      outcomes.set(before.contentId, saved ? 'back' : 'failed')
      if (saved && before.mark) keepAutoMark(before.contentId, before.mark)
    }
  }
  const touched = [...outcomes].flatMap(([id, outcome]) =>
    outcome === 'back' || outcome === 'dropped' ? [id] : [],
  )
  if (touched.length > 0) await forgetWritten(client, touched)
  const tracks = befores.map((b) => ({
    contentId: b.contentId,
    outcome: outcomes.get(b.contentId) ?? 'changed',
  }))
  return {
    ok,
    skipped: tracks.filter((t) => ['changed', 'locked', 'unknown'].includes(t.outcome)).length,
    tracks,
  }
}

export interface MarksDone {
  forIds: string
  // Cues accept put on each selected track the program got, so a partly failed Deshacer can
  // count only the tracks it left.
  saved: Record<string, number>
  pending: number
  programs: DjProgram[]
  befores: MarksBefore[]
}

// The first accept's save as its program keeps it, which may drop some kinds such as CALLs and
// give the cues other ids: every cue there is one that save wrote, colour included. A cue the
// DJ added or recoloured in between is theirs, not ours to undo; one they took away has no row
// left for undo to put the track's cue back on.
function heldAsWritten(now: WantedCue[], first: MarksBefore): boolean {
  const read = readBackColour(first.contentId)
  return now.every((c) =>
    first.wrote.wanted.some(
      (w) => w.kind === c.kind && near(w.ms, c.ms) && read(w.color) === c.color,
    ),
  )
}

// A second accept on the same selection, such as the doubtful ones after Solo los seguros,
// joins the first instead of taking its Deshacer: undo puts each track back as it was before
// the first, and knows the newest save as its own.
export function joinMarksDone(earlier: MarksDone | null, next: MarksDone): MarksDone {
  if (!earlier || earlier.forIds !== next.forIds) return next
  const later = new Map(next.befores.map((b) => [b.contentId, b]))
  const known = new Set(earlier.befores.map((b) => b.contentId))
  const saved = { ...earlier.saved }
  for (const [id, cues] of Object.entries(next.saved)) saved[id] = (saved[id] ?? 0) + cues
  return {
    forIds: next.forIds,
    saved,
    pending: next.pending,
    programs: [...new Set([...earlier.programs, ...next.programs])],
    befores: [
      ...earlier.befores.map((b): MarksBefore => {
        const newer = later.get(b.contentId)
        if (!newer) return b
        // The second accept built on what the first left: waiting in the queue still, or
        // already written by the program. Anything else came between the two.
        const onQueue = newer.fromQueue !== null && sameSave(newer.fromQueue, b.wrote)
        const onWritten =
          newer.fromQueue === null && newer.cues !== null && heldAsWritten(newer.cues, b)
        return {
          ...b,
          wrote: newer.wrote,
          ...(onQueue ? {} : { joined: onWritten ? 'written' : 'changed' }),
        }
      }),
      ...next.befores.filter((b) => !known.has(b.contentId)),
    ],
  }
}

// The line and its Deshacer belong to the selection they were made for, and come back with it.
let marksDone: MarksDone | null = null
const listeners = new Set<() => void>()

export function keepMarksDone(done: MarksDone | null): void {
  marksDone = done
  for (const listener of listeners) listener()
}

// A content id names another track in the next collection, whose cues undo must never touch.
onCueSessionReset(() => keepMarksDone(null))

function subscribeMarksDone(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useMarksDone(forIds: string): MarksDone | null {
  return useSyncExternalStore(subscribeMarksDone, () =>
    marksDone?.forIds === forIds ? marksDone : null,
  )
}
