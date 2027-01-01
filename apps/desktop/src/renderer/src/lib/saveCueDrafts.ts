import type { QueryClient } from '@tanstack/react-query'
import type { CueDraft } from '../../../shared/cueDraft'
import { type DjProgram, programOf } from '../../../shared/djProgram'
import { analysedOtherAudio } from '../../../shared/otherAudio'
import type { SaveCuesRequest } from '../../../shared/types'
import { trackCuesQuery } from '../hooks/useTrackCues'
import { askToApply } from './appliesLater'
import { askTraktorCanSave } from './askTraktorCanSave'
import { savingOverAutoSavedGrid } from './autoSavedGrid'
import { forgetStaleDrafts } from './cueDrafts'
import { cueProgramOf, programsOfSave, storedBy } from './cuePrograms'
import {
  autoMarkOf,
  cueSessionGeneration,
  draftsToSave,
  forgetDrafts,
  keepAutoMark,
  keepAutoMarkAnswered,
  keepAutoSaveTried,
  keepQueueRefused,
  keptDrafts,
  keptRelocated,
  markOnceSavedOf,
  unsavedCueTracks,
} from './cueSession'
import { recordCueEdits } from './cueTasteEdits'
import { type TwinSettings, twinPlansOf } from './cueTwins'
import { forgetGridReviews } from './forgetGridReviews'
import type { CollectionSettings } from './gridCollection'
import { markHandGrids } from './handGrid'
import { hearQueueAnswer, type QueueAnswer } from './hearQueueAnswer'
import { forgetCoveredRefusals } from './proposalRefusals'
import { saveEntered } from './saveEntered'
import { saveTaken } from './saveTaken'
import { answerRelocated, heldOnShiftedAudio, type ShiftedRead } from './shiftedAudioHeld'

export type CueDraftsSaved =
  | {
      ok: true
      mine: SaveCuesRequest[]
      twins: SaveCuesRequest[]
      programs: DjProgram[]
      draftOf: (contentId: string) => CueDraft | undefined
    }
  | { ok: false; program?: DjProgram }

// Saves the kept drafts `pick` chooses, with the flow carried onto their twins in the programs
// that can take a save now. Null when nothing chosen is pending. A chosen draft its program
// cannot take now fails the whole save before anything is written, so every draft stays.
// `answered: false` for a save Surco makes by itself: the DJ decided nothing about the cues,
// so the suggested ones must still come. Told track by track when one save carries both.
// `accepted` names the tracks whose suggestions were all just accepted, which go on listed as
// waiting until the program takes the save: those do teach.
// A draft kept from before its track was told apart sits on the grid and phrases of another
// audio: a save of everything pending leaves it unsaved rather than write it into that analysis.
// Told by the reads already taken, the editor's and the list's, so it reads nothing.
export function readsOtherAudio(client: QueryClient, contentId: string): boolean {
  // Relocated onto today's audio, its save writes today's wave under the draft, and the
  // analysis is of the file again.
  if (keptRelocated(contentId)) return false
  return client
    .getQueriesData<ShiftedRead | null>({ queryKey: trackCuesQuery(contentId).queryKey })
    .some(([, read]) => !!read && analysedOtherAudio(read))
}

// What Surco would write by itself (a batch's save, a flow carried onto a twin) also waits on an
// analysis a few frames off its file until the DJ relocates or reviews it. What the DJ saves of
// his own goes through: he placed it by ear on today's audio, and the cues he did not touch stay
// as the program has them.
export function surcoLeavesAlone(client: QueryClient, contentId: string): boolean {
  return (
    readsOtherAudio(client, contentId) ||
    client
      .getQueriesData<ShiftedRead | null>({ queryKey: trackCuesQuery(contentId).queryKey })
      .some(([, read]) => !!read && heldOnShiftedAudio(client, contentId, read))
  )
}

export async function saveCueDrafts(
  client: QueryClient,
  settings: TwinSettings & CollectionSettings,
  pick: (contentId: string) => boolean,
  savable: (contentId: string) => boolean,
  opts: {
    answered?: boolean | ((contentId: string) => boolean)
    restores?: boolean
    accepted?: ReadonlySet<string>
    // Limits how long the reads that tell the drafts still stand are waited for. When one fails
    // nothing is written.
    reading?: <T>(read: Promise<T>) => Promise<T>
  } = {},
): Promise<CueDraftsSaved | null> {
  // A track that still holds suggestions nobody answered is half done: learning from it would
  // teach a «no» where the DJ said nothing. Told now, as a wait could answer them meanwhile.
  const acceptedNow = new Map(keptDrafts().map((d) => [d.contentId, d.draft]))
  const waiting = new Set(
    [...unsavedCueTracks()].filter(
      (id) =>
        autoMarkOf(id)?.kind === 'proposed' &&
        !opts.accepted?.has(id) &&
        markOnceSavedOf(acceptedNow.get(id))?.kind !== 'marked',
    ),
  )
  await forgetStaleDrafts(client, opts.reading)
  const mine = draftsToSave().filter((r) => pick(r.contentId))
  if (mine.length === 0) return null
  // What `mine` was built from, taken before any wait: a draft edited later was not written.
  const sent = new Map(keptDrafts().map((d) => [d.contentId, d.draft]))
  const locked = mine.find((r) => !savable(r.contentId))
  if (locked) return { ok: false, program: programOf(locked.contentId) }
  const mineIds = new Set(mine.map((r) => r.contentId))
  const others = await twinPlansOf(
    client,
    keptDrafts().filter((d) => mineIds.has(d.contentId)),
    settings,
  )
  const { answered = true } = opts
  const isAnswered = (id: string) => (typeof answered === 'function' ? answered(id) : answered)
  const reqs = markHandGrids(
    [
      ...mine,
      // A twin analysed on another audio would get the flow on that audio's breaks.
      ...others.flatMap((p) =>
        p.status === 'planned' && savable(p.contentId) && !surcoLeavesAlone(client, p.contentId)
          ? [p.request]
          : [],
      ),
    ],
    settings,
    (id) => (mineIds.has(id) && isAnswered(id) ? sent.get(id) : undefined),
  )
  const programs = programsOfSave(reqs)
  const readBefore = new Map(
    mine.map((r) => [
      r.contentId,
      client.getQueryData<ShiftedRead>(trackCuesQuery(r.contentId).queryKey),
    ]),
  )
  const restores = opts.restores ? { restores: true } : undefined
  let skipped = new Set<string>()
  keepAutoSaveTried(reqs)
  // A new save starts over, as one from the editor does.
  for (const r of reqs) keepQueueRefused(r.contentId, false)
  const answers = new Map(
    mine
      .filter(
        (r) => r.relocated || (isAnswered(r.contentId) && markOnceSavedOf(sent.get(r.contentId))),
      )
      .map((r) => [r.contentId, hearQueueAnswer(r.contentId, r.path)]),
  )
  let wroteOver = (_written: string[]) => {}
  const saved = await askToApply(programs)
    .then(() => {
      wroteOver = savingOverAutoSavedGrid(reqs.map((r) => r.contentId))
      return window.api.cues.save(reqs, restores)
    })
    .then(
      (result) => {
        skipped = new Set(result.skipped)
        return true
      },
      () => false,
    )
  wroteOver(saved ? reqs.map((r) => r.contentId).filter((id) => !skipped.has(id)) : [])
  if (!saved) {
    for (const stopHearing of answers.values()) stopHearing()
    return programs.length === 1 ? { ok: false, program: programs[0] } : { ok: false }
  }
  // Read again, a track main turned away shows the notice that says why it was not written.
  for (const id of skipped) void client.invalidateQueries({ queryKey: trackCuesQuery(id).queryKey })
  const written = [...sent]
    .filter(([contentId]) => mineIds.has(contentId) && !skipped.has(contentId))
    .map(([contentId, draft]) => ({ contentId, draft }))
  void recordCueEdits(
    client,
    written.filter(({ contentId }) => !waiting.has(contentId)),
  )
  void forgetCoveredRefusals(client, written)
  // A track edited again while the save ran, or a twin the DJ started editing meanwhile,
  // keeps its draft and stays unanswered: its pending cues are not what was written. One
  // whose draft was discarded meanwhile has no other cues than the written ones.
  const now = new Map(keptDrafts().map((d) => [d.contentId, d.draft]))
  // A track main turned away was not written, and keeps its draft.
  const settled = reqs
    .map((r) => r.contentId)
    .filter((id) => !skipped.has(id) && (!now.has(id) || now.get(id) === sent.get(id)))
  for (const [id, stopHearing] of answers) if (!settled.includes(id)) stopHearing()
  for (const id of settled) if (isAnswered(id)) keepAutoMarkAnswered(id)
  // The batch's own accept tells its marks itself, once the program has the cues.
  for (const id of settled) {
    const mark = isAnswered(id) ? markOnceSavedOf(sent.get(id)) : undefined
    const req = mine.find((r) => r.contentId === id)
    const hear = answers.get(id)
    if (!mark || !req || !hear) continue
    // Not awaited, so the save is not held up: a program refuses a save only once it applies it,
    // and the track then still has its proposals to answer. The DJ may answer them, or mark the
    // track again, before the program ends: that is newer than this mark.
    const session = cueSessionGeneration()
    const before = autoMarkOf(id)
    void saveEntered(client, req, hear).then((entered) => {
      if (session !== cueSessionGeneration() || autoMarkOf(id) !== before) return
      if (entered && !unsavedCueTracks().has(id)) keepAutoMark(id, mark)
    })
  }
  // The DJ's save of a track is their look at it, grid included: what Surco adjusted or set
  // aside there is answered, as from the editor. Not a twin's, written with nobody looking.
  // Not awaited: the cues are saved, and a failure here must not read as a failed save.
  const looked = settled.filter((id) => mineIds.has(id) && isAnswered(id))
  if (looked.length > 0)
    forgetGridReviews(client, settings, looked).catch((error) => window.api.logError(String(error)))
  forgetDrafts(settled)
  // Awaited, unlike the rest: on quit the app goes as soon as this resolves, and a relocation
  // left unanswered would be offered again on a track already moved.
  await Promise.all(
    mine
      .filter((r) => r.relocated && settled.includes(r.contentId))
      .map((r) =>
        answerTaken(
          client,
          settings,
          r,
          readBefore.get(r.contentId),
          answers.get(r.contentId) ?? (() => null),
        ),
      ),
  )
  return {
    ok: true,
    mine: reqs.filter((r) => mineIds.has(r.contentId) && !skipped.has(r.contentId)),
    twins: reqs.filter((r) => !mineIds.has(r.contentId) && !skipped.has(r.contentId)),
    programs,
    draftOf: (contentId) => sent.get(contentId),
  }
}

// rekordbox refuses some saves with a notice and no error: a relocation counts once the track
// reads as saved, or the save waits. Unread, it counts unless the program turned the save down. Its
// failure is only logged: the cues are saved either way.
async function answerTaken(
  client: QueryClient,
  settings: CollectionSettings,
  req: SaveCuesRequest,
  read: ShiftedRead | undefined,
  hear: () => QueueAnswer | null,
): Promise<void> {
  try {
    const left = { grid: req.grid ?? null, cues: req.wanted.map(({ ms, kind }) => ({ ms, kind })) }
    const taken = await saveTaken(
      client,
      req.contentId,
      left,
      storedBy(cueProgramOf(req.contentId)),
    )
    const answer = hear()
    if (taken ?? answer !== 'turnedDown') await answerRelocated(client, settings, req, read)
  } catch (error) {
    window.api.logError(String(error))
  }
}

export type CueDraftsSaveAll = { ok: true } | { ok: false; program?: DjProgram }

let running: Promise<CueDraftsSaveAll> | null = null

export function quitSaveRunning(): boolean {
  return running !== null
}

export async function quitSaveSettled(): Promise<CueDraftsSaveAll | null> {
  let result: CueDraftsSaveAll | null = null
  while (running) result = await running
  return result
}

// Every pending draft, from outside any editor, for the quit dialog's Save and quit. Cancel
// leaves a save running and the next quit offers Save again, so a call while one runs waits
// for it and then saves only what is still pending: the same drafts are never written twice,
// and what the DJ edited after the running save chose its tracks is not left out.
export async function saveAllCueDrafts(
  client: QueryClient,
  settings: TwinSettings & CollectionSettings,
): Promise<CueDraftsSaveAll> {
  while (running) await running
  const mine = saveAll(client, settings)
  running = mine
  try {
    return await mine
  } finally {
    if (running === mine) running = null
  }
}

// Traktor is asked only when a pending track is in it, as the editor does.
async function saveAll(
  client: QueryClient,
  settings: TwinSettings & CollectionSettings,
): Promise<CueDraftsSaveAll> {
  try {
    const gated = [...unsavedCueTracks()].some((id) => cueProgramOf(id).collectionGate !== null)
    const canSave = !gated || (await askTraktorCanSave())
    const saved = await saveCueDrafts(
      client,
      settings,
      (contentId) => !readsOtherAudio(client, contentId),
      (contentId) =>
        (canSave || cueProgramOf(contentId).collectionGate === null) &&
        !readsOtherAudio(client, contentId),
    )
    if (!saved || saved.ok) return { ok: true }
    return saved
  } catch (error) {
    window.api.logError(String(error))
    return { ok: false }
  }
}
