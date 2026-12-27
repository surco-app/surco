import type { OtherAudioFormat, OtherAudioShift } from '../shared/analysisShift'
import type { DropInput } from '../shared/autoCue'
import type { WantedCue } from '../shared/cueRules'
import type { GridAudit, GridAuditPriority } from '../shared/gridAudit'
import type { GridFit, GridFitPriority } from '../shared/gridEdit'
import type { AudioLengths } from '../shared/otherAudio'
import type { FineWave, LiveCues, SurcoGrid, TrackCues } from '../shared/types'
import type { AnalysisShiftPriority } from './analysisShiftMeasure'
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
  // The length each track's analysis was made on and the length of its file, only where the
  // program can tell both: what a write needs to tell an analysis of another audio. With both,
  // the file's format, which holds the two to its own band.
  lengthsOf?(
    contentIds: string[],
  ): Promise<Record<string, AudioLengths & { format?: OtherAudioFormat }>>
  // How far the file moved its audio from the one the program analysed, where the program keeps
  // a wave of that audio to hold it against.
  analysisShift?(
    contentId: string,
    priority: AnalysisShiftPriority,
  ): Promise<OtherAudioShift | null>
  waveDetail(contentId: string): Promise<Uint16Array | null>
  fineWave(contentId: string): Promise<FineWave | null>
  dropInput(contentId: string, priority?: 'high' | 'low'): Promise<DropInput | null>
  auditionLead(contentId: string): Promise<number>
  // What the decks add to a position in ffmpeg's decode of the file to land on the program's
  // timeline: the shift the fine wave is drawn with, so a deck sounds where the wave shows.
  deckLead(contentId: string): Promise<number>
  surcoGrid(contentId: string, priority?: 'high' | 'low'): Promise<SurcoGrid | null>
  gridFit(contentId: string, priority: GridFitPriority): Promise<GridFit | null>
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
