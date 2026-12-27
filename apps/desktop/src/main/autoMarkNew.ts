import { randomUUID } from 'node:crypto'
import { basename, extname } from 'node:path'
import log from 'electron-log/main'
import type { DropInput, DropTaste } from '../shared/autoCue'
import { autoMarkNew, type NewTrackRead } from '../shared/autoMarkNew'
import { withBars } from '../shared/barPhase'
import { activeCueFlow, MANUAL_CUE_FLOW } from '../shared/cueFlows'
import { type CueQuantize, quantizeOf } from '../shared/cueQuantize'
import { CUE_SLOTS } from '../shared/cueSlots'
import { hasDjCues } from '../shared/djCues'
import type { DjProgram } from '../shared/djProgram'
import type { GridReviews } from '../shared/gridReview'
import { type ProposalRefusal, refusedMsOf } from '../shared/proposalRefusals'
import type { Settings, TrackCues } from '../shared/types'
import type { AutoMarkPending, PendingMark } from './autoMarkPending'
import type { CueSource } from './cueSource'
import type { TracksIn } from './libraryFileUse'
import type { ProvisionalList } from './rekordboxProvisional'
import type { RekordboxQueue } from './rekordboxQueue'
import type { OpOutcome } from './rekordboxQueueOps'
import type { ReplacedStore } from './replacedStore'
import { surcoLeavesAlone } from './surcoLeavesAlone'

export interface AutoMarkDeps {
  enabled: () => boolean
  settings: () => Pick<Settings, 'activeCueFlow' | 'cueFlows' | 'cueQuantize' | 'cueLettersByTime'>
  pending: AutoMarkPending
  // Throws when the program's library is not set or cannot be read.
  tracksOf: (paths: string[], program: DjProgram) => Promise<TracksIn>
  exists: (path: string) => Promise<boolean>
  source: (program: DjProgram) => CueSource
  queue: (program: DjProgram) => Pick<
    RekordboxQueue,
    'enqueue' | 'queuedOps' | 'cuesOp' | 'state' | 'busy'
  > & {
    applyQuietly: () => void
  }
  taste: () => DropTaste | null
  refused: () => ProposalRefusal[]
  unsaved: () => ReadonlySet<string>
  // What the DJ reviewed, among it the audio of tracks a few frames off their file.
  reviews: () => GridReviews
  provisional: Pick<ProvisionalList, 'add'>
  newId?: () => string
}

interface Reading {
  read: NewTrackRead
  input: DropInput
  quantize: CueQuantize | null
  provisional: boolean
}

async function readingOf(
  program: DjProgram,
  contentId: string,
  read: TrackCues,
  source: CueSource,
  reviews: () => GridReviews,
): Promise<Reading | null> {
  if (read.analysed && read.grid.length > 0) {
    // Its grid and phrases are of another audio, or sit a few frames off the file and nobody
    // reviewed them: it waits, as an unanalysed track does, for the program to analyse the file
    // that plays or the DJ to look at it. With the file's length unknown it does not wait:
    // rekordbox's marks come from its own wave, decoding nothing that would ever give it.
    if (surcoLeavesAlone(contentId, read, reviews())) return null
    const input =
      program === 'rekordbox'
        ? await source
            .waveDetail(contentId)
            .then((words) => (words ? { grid: read.grid, phrases: read.phrases, words } : null))
        : await source.dropInput(contentId, 'low')
    if (!input) return null
    const { cues, grid, strong, phrases, soundFromMs, soundToMs } = read
    return {
      read: { cues, grid, strong, phrases, soundFromMs, soundToMs },
      input,
      quantize: null,
      provisional: false,
    }
  }
  const surco = await source.surcoGrid(contentId, 'low')
  if (!surco?.words) return null
  const grid = withBars(surco.grid, surco.words)
  // On Surco's own grid the bar is only guessed from the bass, so cues snap to beats rather
  // than to bars that may start on the wrong beat.
  return {
    read: {
      cues: read.cues,
      grid,
      strong: read.strong,
      phrases: [],
      soundFromMs: read.soundFromMs,
      soundToMs: read.soundToMs,
    },
    input: { grid, phrases: [], words: surco.words },
    quantize: 'beat',
    provisional: true,
  }
}

async function markOne(
  program: DjProgram,
  mark: PendingMark,
  contentId: string,
  deps: AutoMarkDeps,
  queue: ReturnType<AutoMarkDeps['queue']>,
): Promise<boolean> {
  const { pending } = deps
  const free = () => !deps.unsaved().has(contentId) && !queue.cuesOp(contentId)
  if (!free()) return false
  const source = deps.source(program)
  const read = await source.trackCues(contentId)
  if (!read) return false
  const marked = source.djCues ? await source.djCues(contentId) : hasDjCues(read.cues, read.grid)
  if (marked) {
    pending.remove(mark.path, program)
    return false
  }
  const reading = await readingOf(program, contentId, read, source, deps.reviews)
  if (!reading) return false
  const settings = deps.settings()
  const wanted = autoMarkNew({
    read: reading.read,
    input: reading.input,
    taste: deps.taste(),
    flowId: activeCueFlow(settings).id,
    flows: settings.cueFlows,
    quantize: reading.quantize ?? quantizeOf(read, settings.cueQuantize),
    lettersByTime: settings.cueLettersByTime,
    slots: CUE_SLOTS[program],
    refused: refusedMsOf(deps.refused(), contentId, read.durationMs),
  })
  if (!wanted) {
    pending.remove(mark.path, program)
    return false
  }
  // Reading and analysing take seconds: meanwhile the DJ may have opened the track or queued
  // cues for it, or turned the setting off, which forgets the track.
  const waiting = pending.of(program).some((m) => m.path === mark.path && !m.opId)
  if (!free() || !deps.enabled() || !waiting) return false
  const id = (deps.newId ?? randomUUID)()
  const label = basename(mark.path, extname(mark.path))
  queue.enqueue([
    {
      id,
      kind: 'cues',
      contentId,
      path: mark.path,
      label,
      wanted,
      fingerprint: read.fingerprint,
      ...(reading.provisional ? { provisional: true as const } : {}),
    },
  ])
  if (reading.provisional && program === 'rekordbox')
    deps.provisional.add({ contentId, label, wanted })
  pending.queued(mark.path, program, id)
  return true
}

// A mark whose op left the queue without settling was undone or saved over by the DJ, as a
// discard is: marking it again would reverse their choice. During an apply the queue drops
// its ops before they settle, so then it waits.
function forgetLost(
  program: DjProgram,
  deps: AutoMarkDeps,
  queue: ReturnType<AutoMarkDeps['queue']>,
) {
  if (queue.busy()) return
  const queued = new Set(queue.queuedOps().map((op) => op.id))
  for (const mark of deps.pending.of(program))
    if (mark.opId && !queued.has(mark.opId)) deps.pending.remove(mark.path, program)
}

// With the setting off nothing waits: a mark whose op was lost would otherwise keep its
// program's watch polling, and be marked if the setting came back on long after.
export function forgetWhileOff(program: DjProgram, deps: AutoMarkDeps): void {
  forgetLost(program, deps, deps.queue(program))
  if (deps.pending.all().some((m) => !m.opId)) deps.pending.clearWaiting()
}

export async function markPending(program: DjProgram, deps: AutoMarkDeps): Promise<void> {
  if (!deps.enabled()) {
    forgetWhileOff(program, deps)
    return
  }
  const queue = deps.queue(program)
  forgetLost(program, deps, queue)
  const waiting = deps.pending.of(program).filter((m) => !m.opId)
  // The manual flow never comes out of activeCueFlow, which falls back to another flow.
  if (deps.settings().activeCueFlow === MANUAL_CUE_FLOW) {
    for (const mark of waiting) deps.pending.remove(mark.path, program)
    return
  }
  if (queue.state().halted || waiting.length === 0) return
  // Read before the library: an apply that writes the add while it is read would otherwise
  // leave a track that is neither found nor queued, and it would be dropped unmarked.
  const adding = new Set(queue.queuedOps().flatMap((op) => (op.kind === 'track' ? [op.path] : [])))
  let tracks: TracksIn
  try {
    tracks = await deps.tracksOf(
      waiting.map((m) => m.path),
      program,
    )
  } catch (err) {
    log.warn(`auto mark in ${program} left the tracks waiting, its library unread: ${String(err)}`)
    return
  }
  // Two rows for one file still mean the track is in the program: it waits for the DJ to
  // remove one, since there is no telling which row they play.
  if (tracks.ambiguous.size > 0)
    log.info(
      `auto mark in ${program} waits for ${tracks.ambiguous.size} track(s) the library holds twice: ${[...tracks.ambiguous].join(', ')}`,
    )
  let queued = false
  for (const mark of waiting) {
    if (tracks.ambiguous.has(mark.path)) continue
    const contentId = tracks.found.get(mark.path)
    if (!contentId) {
      // A VirtualDJ or Serato library on an unplugged drive reads fine without its tracks:
      // only a file still there shows the track left the program.
      if (!adding.has(mark.path) && (await deps.exists(mark.path)))
        deps.pending.remove(mark.path, program)
      continue
    }
    try {
      if (await markOne(program, mark, contentId, deps, queue)) queued = true
    } catch (err) {
      log.warn(`auto mark of ${mark.path} in ${program} left waiting: ${String(err)}`)
    }
  }
  if (queued) queue.applyQuietly()
}

export function settleMarks(
  program: DjProgram,
  outcomes: OpOutcome[],
  deps: { pending: AutoMarkPending; review: Pick<ReplacedStore, 'markedFor'> },
): boolean {
  let listed = false
  for (const outcome of outcomes) {
    const mark = deps.pending.byOp(outcome.id)
    if (!mark || mark.program !== program) continue
    if (outcome.applied) {
      deps.review.markedFor(mark.path, program)
      listed = true
    }
    // The track's cues changed between the read and the write: the DJ may have marked it, or
    // the program analysed it. The next read tells which.
    if (!outcome.applied && outcome.notices.some((n) => n.code === 'cues-changed'))
      deps.pending.release(mark.path, program)
    else deps.pending.remove(mark.path, program)
  }
  return listed
}
