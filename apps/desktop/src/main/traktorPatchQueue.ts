import { readFile } from 'node:fs/promises'
import type { RekordboxQueueState } from '../shared/types'
import type { MoveDeps, MoveMark } from './heldMoves'
import type { LibraryRepointResult } from './libraryRepointFlush'
import type { RekordboxQueue } from './rekordboxQueue'
import { entryStates, type NmlPatch, spareEditedEntries } from './traktorNml'
import type { SyncResult } from './traktorNmlLibrary'
import { traktorPathOf } from './traktorPlaylists'

// A conversion's collection patch kept in the Traktor queue (traktor-cue-queue.json) when
// the collection could not take it as the run ended: Traktor was open, or the write
// failed. Dropping it left the ENTRY on the old file, so an in-place AIFF to FLAC showed
// as missing with its cues and playlists cut off. The rekordbox queue keeps a run's
// repoints the same way. `from` is the source the ENTRY is found by, so converting the
// track again replaces a patch still waiting; `to` is the name the queue shows.
export interface QueuedNmlPatch {
  from: string
  to: string
  held?: MoveMark
  // The cue tree as base64: JSON has no bytes, and a Uint8Array written as is reads back
  // as an object of numbered keys.
  patch: Omit<NmlPatch, 'cueTree'> & { cueTree?: string }
  // The cues, stars and cover of the matched entry when the patch was held (see
  // spareEditedEntries): the DJ keeps working in Traktor while it waits.
  entryState?: string
}

export const traktorFileKey = (volume: string, dir: string, file: string): string =>
  [volume, dir, file].map((s) => s.normalize('NFC')).join('\0')

export function queuedNmlPatch(patch: NmlPatch, entryState?: string): QueuedNmlPatch {
  const { cueTree, ...rest } = patch
  return {
    from: traktorFileKey(patch.volume, patch.dir, patch.file),
    to: patch.outputFile ?? patch.newFile ?? patch.file,
    patch: cueTree ? { ...rest, cueTree: Buffer.from(cueTree).toString('base64') } : rest,
    ...(entryState === undefined ? {} : { entryState }),
  }
}

// The new files of the replacements among discarded patches, by the full path To review
// keeps them under: a discarded relocation leaves the entry on the replaced file.
export function discardedRelocations(queued: QueuedNmlPatch[], bootVolume: string): string[] {
  return queued
    .filter((q) => q.patch.relocates)
    .map(({ patch: p }) =>
      traktorPathOf(p.outputVolume ?? '', p.outputDir ?? '', p.outputFile ?? '', bootVolume),
    )
}

// Where each held conversion or replacement takes its file, both by full path, for a reader
// of the collection on disk that has to see past what still waits.
export function heldTraktorPaths(
  queued: QueuedNmlPatch[],
  bootVolume: string,
): Map<string, string> {
  const out = new Map<string, string>()
  for (const { patch: p } of queued) {
    const from = traktorPathOf(p.volume, p.dir, p.file, bootVolume)
    if (p.relocates)
      out.set(
        from,
        traktorPathOf(p.outputVolume ?? '', p.outputDir ?? '', p.outputFile ?? '', bootVolume),
      )
    else if (p.newFile) out.set(from, traktorPathOf(p.volume, p.dir, p.newFile, bootVolume))
  }
  return out
}

const readCollection = (path: string): Promise<string | null> =>
  readFile(path, 'utf8').catch(() => null)

export function nmlPatchOf(queued: QueuedNmlPatch): NmlPatch {
  const { cueTree, ...rest } = queued.patch
  return cueTree === undefined
    ? rest
    : { ...rest, cueTree: new Uint8Array(Buffer.from(cueTree, 'base64')) }
}

// The queue as flushTraktorSync uses it. Held patches go out on the queue's next quiet
// apply, which waits for Traktor to close instead of asking: a conversion run leaves its
// patches here rather than interrupting the DJ. Only a conversion patch counts as waiting; saved cues in the same queue are
// checked against the collection when written and do not depend on a run's order, and
// patches held for another collection wait in that collection's own queue.
export function holdInQueue(
  queue: {
    enqueue: RekordboxQueue<QueuedNmlPatch>['enqueue']
    state: () => RekordboxQueueState
    applyQuietly: () => void
  },
  bootVolume: () => string,
): { waiting: () => boolean; hold: (patches: NmlPatch[], nmlPath: string) => Promise<void> } {
  return {
    waiting: () => {
      return queue.state().items.some((i) => i.parts.some((p) => p.kind === 'repoint'))
    },
    hold: async (patches, nmlPath) => {
      const nml = await readCollection(nmlPath)
      const states = nml === null ? [] : entryStates(nml, patches, bootVolume())
      queue.enqueue(
        [],
        patches.map((p, i) => queuedNmlPatch(p, states[i])),
      )
      queue.applyQuietly()
    },
  }
}

// The queue's own refusal names, so a reason that stops the whole collection keeps every
// patch for the next try (as traktorCuesWrite.ts maps them for cue saves) and a patch
// that found no track is let go.
const QUEUE_REASON: Record<NonNullable<SyncResult['reason']>, string> = {
  'traktor-running': 'rekordbox-running',
  'backup-failed': 'backup-failed',
  unreadable: 'unreadable',
  'write-failed': 'write-failed',
  'no-matches': 'no-match',
}

export async function syncQueuedPatches(
  nmlPath: string,
  queued: QueuedNmlPatch[],
  sync: (nmlPath: string, patches: NmlPatch[]) => Promise<SyncResult>,
  bootVolume: string,
): Promise<LibraryRepointResult[]> {
  const patches = queued.map(nmlPatchOf)
  const nml = await readCollection(nmlPath)
  const result = await sync(
    nmlPath,
    nml === null
      ? patches
      : spareEditedEntries(
          nml,
          patches,
          queued.map((q) => q.entryState),
          bootVolume,
        ),
  )
  return queued.map(() =>
    result.written
      ? { written: true }
      : { written: false, reason: QUEUE_REASON[result.reason ?? 'write-failed'] },
  )
}

const LOCATION_KEYS = new Set(['volume', 'dir', 'file', 'tags'])

// Two patches waiting for one source. A conversion and a name fix touch different parts of
// the entry, so neither may wipe the other: a later name fix rides on the waiting patch,
// which keeps its cues and the state it was held with, and a later conversion replaces the
// earlier one whole (its cues are read from the file as it is now) but keeps the name fixes.
// A name fixed twice is checked against what the entry still says, the first fix's `from`.
export function stackNmlPatch(earlier: QueuedNmlPatch, later: QueuedNmlPatch): QueuedNmlPatch {
  const before = earlier.patch.tags
  const after = later.patch.tags
  const tags = before && {
    ...before,
    ...Object.fromEntries(
      Object.entries(after ?? {}).map(([field, change]) => {
        const first = before[field as keyof typeof before]
        return [field, first ? { from: first.from, to: change.to } : change]
      }),
    ),
  }
  const onlyTags = Object.keys(later.patch).every((key) => LOCATION_KEYS.has(key))
  if (onlyTags) return { ...earlier, patch: { ...earlier.patch, tags: tags ?? after } }
  return tags ? { ...later, patch: { ...later.patch, tags } } : later
}

// Two patches of one track while the collection is on hold (see heldMoves.ts): found where the
// first one looks for it, and left where the second one leaves it.
function joinNmlPatch(earlier: QueuedNmlPatch, later: QueuedNmlPatch): QueuedNmlPatch {
  const { held: _, ...stacked } = stackNmlPatch(earlier, later)
  const { cueTree, ...was } = earlier.patch
  const { volume, dir, file } = was
  const then = later.patch
  const shiftMs = (was.cueShift?.shiftMs ?? 0) + (then.cueShift?.shiftMs ?? 0)
  const relocates =
    earlier.patch.relocates && !then.relocates
      ? {
          relocates: true as const,
          outputVolume: then.volume,
          outputDir: then.dir,
          outputFile: then.newFile ?? then.file,
        }
      : {}
  return {
    ...stacked,
    from: earlier.from,
    patch: {
      ...was,
      // Its cues are where the file had them before the later one moved them.
      ...(cueTree && !then.cueShift && { cueTree }),
      ...stacked.patch,
      ...((was.cueShift || then.cueShift) && {
        cueShift: { ...was.cueShift, ...then.cueShift, shiftMs },
      }),
      ...relocates,
      volume,
      dir,
      file,
    },
    ...(earlier.entryState !== undefined && { entryState: earlier.entryState }),
  }
}

export const NML_MOVES: Omit<MoveDeps<QueuedNmlPatch>, 'holds'> = {
  endOf: ({ patch: p }) =>
    p.relocates
      ? traktorFileKey(p.outputVolume ?? '', p.outputDir ?? '', p.outputFile ?? '')
      : traktorFileKey(p.volume, p.dir, p.newFile ?? p.file),
  join: joinNmlPatch,
  shifts: (q) => !!q.patch.cueShift?.shiftMs,
  still: ({ patch: { cueShift: _, ...patch }, ...rest }) => ({ ...rest, patch }),
}
