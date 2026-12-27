import { randomUUID } from 'node:crypto'
import { type IpcMainInvokeEvent, ipcMain } from 'electron'
import type { DropInput } from '../shared/autoCue'
import type { CueFlow } from '../shared/cueFlows'
import { CUE_PROGRAMS, type CueProgram, type LibraryProgram, programOf } from '../shared/djProgram'
import type { GridAudit, GridAuditPriority } from '../shared/gridAudit'
import type { GridFit, GridFitPriority } from '../shared/gridEdit'
import { isGridRef } from '../shared/gridReview'
import { type AudioLengths, analysedOtherAudio } from '../shared/otherAudio'
import type { CommentMode } from '../shared/phraseCount'
import type {
  CopyReason,
  FineWave,
  LibraryTracks,
  LiveCues,
  QueuedCues,
  SaveCommentRequest,
  SaveCuesRequest,
  SurcoGrid,
  TrackCues,
} from '../shared/types'
import type { CueSource } from './cueSource'
import type { GridReviewStore } from './gridReviewStore'
import { rekordboxShareDir } from './rekordboxArtwork'
import { completableOps } from './rekordboxCompleteOnClose'
import { withCollection } from './rekordboxPlaylistsIpc'
import type { ProvisionalList } from './rekordboxProvisional'
import { answersOf, relocatedSave } from './relocatedAnswers'

export function registerCuesIpc(host: {
  collection: () => string
  beginMoment?: (reason: CopyReason, programs: LibraryProgram[]) => void
  flow: () => CueFlow
  provisional: Pick<ProvisionalList, 'add'>
  // The same file in each program the editor writes cues to, for a flow to reach them all.
  twins: (file: string) => Promise<LibraryTracks>
  // True once the user has agreed to quit: main is waiting for the writes already queued.
  closed?: () => boolean
  writeCommentToFile: (path: string, count: string, mode: CommentMode) => Promise<boolean>
  sources: Record<CueProgram, CueSource | null>
  // Done once the applies a program's queue has started are over.
  settle?: (program: CueProgram) => Promise<void>
  // Takes out of the queue the hearings of a file waiting their turn.
  stopHearing?: (file: string) => void
  // What the DJ reviewed: the page answers a relocated save on its audio as soon as the
  // program takes it, and whatever leaves the save unwritten takes that answer back
  // (relocatedAnswers.ts) by what the track was answered on before it.
  reviews?: Pick<GridReviewStore, 'list' | 'reviewAudio'>
  reviewsChanged?: () => void
}): {
  commentsWriting: () => boolean
  stopComments: () => Promise<void>
} {
  const sourceOf = (contentId: string) => host.sources[programOf(contentId)]
  const queueOf = (contentId: string) => sourceOf(contentId)?.queue ?? null
  // Every write to a program for a track passes here, whatever path in the page made it: one
  // whose program analysed another audio, as main reads it now, is not written into that
  // analysis. A length not known lets the write through, as nothing can be shown.
  const otherAudioOf = async (contentIds: string[]): Promise<Set<string>> => {
    const told = await Promise.all(
      CUE_PROGRAMS.map(async (program) => {
        const mine = contentIds.filter((id) => programOf(id) === program)
        const source = host.sources[program]
        if (mine.length === 0 || !source?.lengthsOf) return []
        const lengths: Record<string, AudioLengths> = await source.lengthsOf(mine).catch(() => ({}))
        return mine.filter((id) => analysedOtherAudio(lengths[id] ?? {}))
      }),
    )
    return new Set(told.flat())
  }
  // Each write waits on that check: chained, a later save never reaches the queue before an
  // earlier one whose check took longer.
  let writing: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const run = writing.then(work)
    writing = run.catch(() => undefined)
    return run
  }
  ipcMain.handle('cues:trackCues', async (_e, contentId: string): Promise<TrackCues | null> => {
    const source = sourceOf(contentId)
    return source ? source.trackCues(contentId) : null
  })
  ipcMain.handle('cues:liveCues', async (_e, contentIds: string[]) => {
    const out: Record<string, LiveCues> = {}
    for (const program of CUE_PROGRAMS) {
      const source = host.sources[program]
      const mine = contentIds.filter((id) => programOf(id) === program)
      if (!source || mine.length === 0) continue
      if (source.liveCues) {
        Object.assign(out, await source.liveCues(mine))
        continue
      }
      for (const id of mine) {
        const read = await source.trackCues(id)
        if (read) out[id] = { cues: read.cues, fingerprint: read.fingerprint }
      }
    }
    return out
  })
  ipcMain.handle('cues:silentCues', async (_e, contentIds: string[]) => {
    const out: Record<string, number> = {}
    for (const program of CUE_PROGRAMS) {
      const mine = contentIds.filter((id) => programOf(id) === program)
      const read = mine.length > 0 ? await host.sources[program]?.silentCues?.(mine) : undefined
      Object.assign(out, read)
    }
    return out
  })
  ipcMain.handle('cues:waveDetail', async (_e, contentId: string): Promise<Uint16Array | null> => {
    const source = sourceOf(contentId)
    return source ? source.waveDetail(contentId) : null
  })
  ipcMain.handle('cues:analysisShift', async (_e, contentId: string) => {
    return (await sourceOf(contentId)?.analysisShift?.(contentId, 'high')) ?? null
  })
  ipcMain.handle('cues:waveFine', async (_e, contentId: string): Promise<FineWave | null> => {
    const source = sourceOf(contentId)
    return source ? source.fineWave(contentId) : null
  })
  ipcMain.handle('cues:dropInput', async (_e, contentId: string): Promise<DropInput | null> => {
    const source = sourceOf(contentId)
    return source ? source.dropInput(contentId) : null
  })
  ipcMain.handle('cues:twins', (_e, file: string) => host.twins(file))
  ipcMain.handle('cues:auditionLead', async (_e, contentId: string): Promise<number> => {
    const source = sourceOf(contentId)
    return source ? source.auditionLead(contentId) : 0
  })
  ipcMain.handle('cues:deckLead', async (_e, contentId: string): Promise<number> => {
    const source = sourceOf(contentId)
    return source ? source.deckLead(contentId) : 0
  })
  ipcMain.handle('cues:surcoGrid', async (_e, contentId: string): Promise<SurcoGrid | null> => {
    const source = sourceOf(contentId)
    return source ? source.surcoGrid(contentId) : null
  })
  ipcMain.handle(
    'cues:gridFit',
    async (_e, contentId: string, priority: GridFitPriority = 'high'): Promise<GridFit | null> => {
      const source = sourceOf(contentId)
      return source ? source.gridFit(contentId, priority) : null
    },
  )
  ipcMain.handle(
    'cues:gridAudit',
    async (
      _e,
      contentId: string,
      beats: number[],
      priority: GridAuditPriority = 'high',
      asWritten = false,
    ): Promise<GridAudit | null> => {
      const source = sourceOf(contentId)
      return source ? source.gridAudit(contentId, beats, priority, asWritten) : null
    },
  )
  ipcMain.handle('rekordbox:countCompletable', async () => {
    const path = host.collection()
    const ops = withCollection(
      path,
      (db) => completableOps(db, rekordboxShareDir(path), host.flow()),
      [],
    )
    if (ops.length === 0) return 0
    const other = await otherAudioOf(ops.map((op) => op.contentId))
    return ops.filter((op) => !other.has(op.contentId)).length
  })
  ipcMain.handle('cues:queued', async (_e, contentId: string): Promise<QueuedCues | null> => {
    const source = sourceOf(contentId)
    const op = source?.queue.cuesOp(contentId)
    if (!source || !op || (op.wanted === undefined && op.drops === undefined)) return null
    const grid = {
      ...(op.grid ? { grid: op.grid, gridFingerprint: op.gridFingerprint } : {}),
      ...(op.grid && op.ownLines ? { ownLines: op.ownLines } : {}),
      ...(op.relocated ? { relocated: op.relocated } : {}),
    }
    if (op.wanted) return { wanted: op.wanted, fingerprint: op.fingerprint, ...grid }
    return {
      wanted: await source.queuedWanted(contentId, op),
      fingerprint: op.fingerprint,
      ...grid,
    }
  })
  // The page answers a relocated save once it reads as taken, when the save may have left the
  // queue already: applied, it wrote today's wave and the lengths agree; refused, there is
  // nothing to keep. So the answer is kept only while the relocated save still waits, and
  // nothing can leave it behind the save.
  ipcMain.handle('cues:answerRelocated', (_e, ref: unknown, audio: unknown): boolean => {
    if (!isGridRef(ref) || typeof audio !== 'string' || !host.reviews) return false
    const op = queueOf(ref.contentId)?.cuesOp(ref.contentId)
    if (!op || !relocatedSave(op) || !host.reviews.reviewAudio(ref, audio)) return false
    host.reviewsChanged?.()
    return true
  })
  ipcMain.handle('cues:undo', (_e, contentId: string) => {
    const queue = queueOf(contentId)
    const op = queue?.cuesOp(contentId)
    if (queue && op) queue.drop(op.id)
  })
  // A save only starts its apply, and a program that refuses the write says so with a notice
  // once it ends. Whoever needs to know if the save was taken waits here before reading.
  ipcMain.handle('cues:settle', async (_e, contentId: string): Promise<void> => {
    await host.settle?.(programOf(contentId))
  })
  ipcMain.handle('cues:stopHearing', (_e, file: string): void => host.stopHearing?.(file))
  // restores: putting back a grid or undoing the one Auto saved writes what the program held
  // before, so it goes through even on another audio.
  ipcMain.handle(
    'cues:save',
    (
      _e,
      asked: SaveCuesRequest[],
      { restores = false }: { restores?: boolean } = {},
    ): Promise<{ skipped: string[] }> =>
      inTurn(async () => {
        if (host.closed?.()) throw new Error('Surco is quitting')
        for (const req of asked) {
          const program = programOf(req.contentId)
          if (!host.sources[program]) throw new Error(`${program} has no cue source`)
        }
        // A draft relocated onto today's audio has its save write today's wave under it, so
        // the analysis it goes into is of the file again. Only rekordbox's save writes it.
        const writesWave = (r: SaveCuesRequest): boolean =>
          programOf(r.contentId) === 'rekordbox' && relocatedSave(r)
        const other = restores
          ? new Set<string>()
          : await otherAudioOf(asked.filter((r) => !writesWave(r)).map((r) => r.contentId))
        if (host.closed?.()) throw new Error('Surco is quitting')
        const reqs = asked.filter((r) => !other.has(r.contentId))
        const targets = CUE_PROGRAMS.flatMap((program) => {
          const target = host.sources[program]
          const mine = reqs.filter((r) => programOf(r.contentId) === program)
          return target && mine.length > 0 ? [{ ...target, program, mine }] : []
        })
        if (targets.length > 0)
          host.beginMoment?.(
            'cues',
            targets.map((t) => t.program),
          )
        // Kept on the save from before the first of its relocated saves still queued: by a
        // second one the store holds the answer the first gave.
        const answered = (req: SaveCuesRequest): { answeredBefore?: Record<string, string> } => {
          if (!relocatedSave(req) || !host.reviews) return {}
          const queued = queueOf(req.contentId)?.cuesOp(req.contentId)
          return {
            answeredBefore: queued?.answeredBefore ?? answersOf(host.reviews.list(), req.contentId),
          }
        }
        for (const t of targets) {
          t.queue.enqueue(
            t.mine.map((req) => ({ ...req, ...answered(req), id: randomUUID(), kind: 'cues' })),
          )
          for (const req of t.mine)
            if (req.provisional && t.program === 'rekordbox')
              host.provisional.add({
                contentId: req.contentId,
                label: req.label,
                wanted: req.wanted,
              })
          t.applyQuietly()
        }
        return { skipped: [...other] }
      }),
  )
  const savingComments = new Set<{ cancelled: boolean; done: Promise<void> }>()
  ipcMain.handle(
    'cues:saveComments',
    async (e: IpcMainInvokeEvent, items: SaveCommentRequest[], toFile: boolean) => {
      if (host.closed?.()) throw new Error('Surco is quitting')
      const target = host.sources.rekordbox
      const theirs = items.filter((item) => programOf(item.contentId) === 'rekordbox')
      if (!target) throw new Error('rekordbox has no cue source')
      // Counted on the other audio's grid, a phrase count says nothing of the file that plays.
      const { other, mine } = await inTurn(async () => {
        const other = await otherAudioOf(theirs.map((item) => item.contentId))
        if (host.closed?.()) throw new Error('Surco is quitting')
        const mine = theirs.filter((item) => !other.has(item.contentId))
        if (mine.length > 0) {
          host.beginMoment?.('review', ['rekordbox'])
          target.queue.enqueue(mine.map((item) => ({ ...item, id: randomUUID(), kind: 'comment' })))
          target.applyQuietly()
        }
        return { other, mine }
      })
      const skipped = other.size > 0 ? { skipped: [...other] } : {}
      const failed: string[] = []
      const unwritten: string[] = []
      if (mine.length === 0) return { failed, unwritten, ...skipped }
      if (!toFile) return { failed, unwritten, ...skipped }
      let finished = (): void => {}
      const run = { cancelled: false, done: new Promise<void>((r) => (finished = r)) }
      savingComments.add(run)
      const report = (done: number): void => {
        if (!e.sender.isDestroyed())
          e.sender.send('cues:commentProgress', { done, total: mine.length })
      }
      try {
        report(0)
        for (const [i, item] of mine.entries()) {
          if (run.cancelled) {
            unwritten.push(item.path)
            continue
          }
          if (!(await host.writeCommentToFile(item.path, item.count, item.mode)))
            failed.push(item.path)
          report(i + 1)
        }
      } finally {
        savingComments.delete(run)
        finished()
      }
      return { failed, unwritten, ...skipped }
    },
  )
  const cancelComments = (): void => {
    for (const run of savingComments) run.cancelled = true
  }
  ipcMain.handle('cues:cancelComments', cancelComments)
  return {
    commentsWriting: () => savingComments.size > 0,
    // Like Cancel, the files not started are skipped; only the one in progress is waited
    // for, so the quit is not held for a whole crate. A batch started meanwhile, from a window
    // opened from the Dock, is stopped and waited for the same way.
    stopComments: async () => {
      while (savingComments.size > 0) {
        const runs = [...savingComments].map((run) => run.done)
        cancelComments()
        await Promise.all(runs)
      }
    },
  }
}
