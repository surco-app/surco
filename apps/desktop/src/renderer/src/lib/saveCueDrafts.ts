import type { QueryClient } from '@tanstack/react-query'
import type { CueDraft } from '../../../shared/cueDraft'
import { type DjProgram, programOf } from '../../../shared/djProgram'
import type { SaveCuesRequest } from '../../../shared/types'
import { askToApply } from './appliesLater'
import { askTraktorCanSave } from './askTraktorCanSave'
import { forgetStaleDrafts } from './cueDrafts'
import { cueProgramOf, programsOfSave } from './cuePrograms'
import {
  draftsToSave,
  forgetDrafts,
  keepAutoMarkAnswered,
  keptDrafts,
  unsavedCueTracks,
} from './cueSession'
import { recordCueEdits } from './cueTasteEdits'
import { type TwinSettings, twinPlansOf } from './cueTwins'

export type CueDraftsSaved =
  | { ok: true; mine: SaveCuesRequest[]; draftOf: (contentId: string) => CueDraft | undefined }
  | { ok: false; program?: DjProgram }

// Saves the kept drafts `pick` chooses, with the flow carried onto their twins in the programs
// that can take a save now. Null when nothing chosen is pending. A chosen draft its program
// cannot take now fails the whole save before anything is written, so every draft stays.
export async function saveCueDrafts(
  client: QueryClient,
  settings: TwinSettings,
  pick: (contentId: string) => boolean,
  savable: (contentId: string) => boolean,
): Promise<CueDraftsSaved | null> {
  await forgetStaleDrafts(client)
  const mine = draftsToSave().filter((r) => pick(r.contentId))
  if (mine.length === 0) return null
  const locked = mine.find((r) => !savable(r.contentId))
  if (locked) return { ok: false, program: programOf(locked.contentId) }
  const mineIds = new Set(mine.map((r) => r.contentId))
  const others = await twinPlansOf(
    client,
    keptDrafts().filter((d) => mineIds.has(d.contentId)),
    settings,
  )
  const reqs = [
    ...mine,
    ...others.flatMap((p) => (p.status === 'planned' && savable(p.contentId) ? [p.request] : [])),
  ]
  const programs = programsOfSave(reqs)
  const saved = await askToApply(programs)
    .then(() => window.api.cues.save(reqs))
    .then(
      () => true,
      () => false,
    )
  if (!saved) return programs.length === 1 ? { ok: false, program: programs[0] } : { ok: false }
  const kept = new Map(keptDrafts().map((d) => [d.contentId, d.draft]))
  void recordCueEdits(
    client,
    keptDrafts()
      .filter((d) => mineIds.has(d.contentId))
      .map(({ contentId, draft }) => ({ contentId, draft })),
  )
  for (const r of reqs) keepAutoMarkAnswered(r.contentId)
  forgetDrafts(reqs.map((r) => r.contentId))
  return { ok: true, mine, draftOf: (contentId) => kept.get(contentId) }
}

export type CueDraftsSaveAll = { ok: true } | { ok: false; program?: DjProgram }

let running: Promise<CueDraftsSaveAll> | null = null

// Every pending draft, from outside any editor, for the quit dialog's Save and quit. Cancel
// leaves a save running and the next quit offers Save again, so a call while one runs waits
// on it instead of writing the same drafts a second time.
export function saveAllCueDrafts(
  client: QueryClient,
  settings: TwinSettings,
): Promise<CueDraftsSaveAll> {
  running ??= saveAll(client, settings).finally(() => {
    running = null
  })
  return running
}

// Traktor is asked only when a pending track is in it, as the editor does.
async function saveAll(client: QueryClient, settings: TwinSettings): Promise<CueDraftsSaveAll> {
  try {
    const gated = [...unsavedCueTracks()].some((id) => cueProgramOf(id).collectionGate !== null)
    const canSave = !gated || (await askTraktorCanSave())
    const saved = await saveCueDrafts(
      client,
      settings,
      () => true,
      (contentId) => canSave || cueProgramOf(contentId).collectionGate === null,
    )
    if (!saved || saved.ok) return { ok: true }
    return saved
  } catch (error) {
    window.api.logError(String(error))
    return { ok: false }
  }
}
