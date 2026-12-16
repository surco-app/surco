import type { DropInput } from '../shared/autoCue'
import type { WantedCue } from '../shared/cueRules'
import type { GridAudit, GridAuditPriority } from '../shared/gridAudit'
import type { GridFit } from '../shared/gridEdit'
import type { FineWave, LiveCues, SurcoGrid, TrackCues } from '../shared/types'
import type { RekordboxQueue } from './rekordboxQueue'
import type { CuesOp, QueueOp } from './rekordboxQueueOps'

export type CueQueue = Pick<RekordboxQueue, 'cuesOp' | 'drop'> & {
  enqueue: (ops: QueueOp[]) => void
}

export interface CueReader {
  trackCues(contentId: string): Promise<TrackCues | null>
  djCues?(contentId: string): Promise<boolean>
  liveCues?(contentIds: string[]): Promise<Record<string, LiveCues>>
  // The tracks with a cue before their music starts, and by how many ms.
  silentCues?(contentIds: string[]): Promise<Record<string, number>>
  waveDetail(contentId: string): Promise<Uint16Array | null>
  fineWave(contentId: string): Promise<FineWave | null>
  dropInput(contentId: string, priority?: 'high' | 'low'): Promise<DropInput | null>
  auditionLead(contentId: string): Promise<number>
  // What the decks add to a position in ffmpeg's decode of the file to land on the program's
  // timeline: the shift the fine wave is drawn with, so a deck sounds where the wave shows.
  deckLead(contentId: string): Promise<number>
  surcoGrid(contentId: string, priority?: 'high' | 'low'): Promise<SurcoGrid | null>
  gridFit(contentId: string, priority: 'high' | 'low'): Promise<GridFit | null>
  // asWritten: the beats are a grid Surco would save, heard as the save leaves them.
  gridAudit(
    contentId: string,
    beats: number[],
    priority: GridAuditPriority,
    asWritten?: boolean,
  ): Promise<GridAudit | null>
}

export interface CueSource extends CueReader {
  queuedWanted(contentId: string, op: CuesOp): Promise<WantedCue[]>
  queue: CueQueue
  applyQuietly: () => void
}
