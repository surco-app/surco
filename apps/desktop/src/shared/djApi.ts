import type { CueProgram, DjProgram } from './djProgram'
import type {
  AwaitingState,
  CollectionTrack,
  RekordboxEditResult,
  RekordboxPlaylistEdit,
  RekordboxQueueApplied,
  RekordboxQueueState,
  RekordboxSyncIssue,
  SourceNode,
  SourcePlaylistEntry,
} from './types'

// unknown means the running check failed, so nobody knows whether the program is open.
export type ApplyAnswer = 'now' | 'later' | 'unknown'

type Awaitable<T> = T | Promise<T>

export interface DjReadMain {
  available(): Awaitable<boolean>
  tree(): Awaitable<SourceNode[]>
  recentCount(): Awaitable<number>
  trackCount(): Awaitable<number>
  playlist(id: string): Awaitable<SourcePlaylistEntry[]>
  membership(paths: string[]): Awaitable<Record<string, string[]>>
  collection?(): Awaitable<CollectionTrack[]>
  matching?(): Awaitable<[string, string][]>
  playYears?(): Awaitable<number[]>
  playedTogether?(playlistIds: string[]): Awaitable<string[][]>
}

export interface MatchingPairEdit {
  pair: [string, string]
  label: string
}

export interface DjEditMain {
  save(edit: RekordboxPlaylistEdit, label: string | undefined): Promise<RekordboxEditResult>
  hasSeparator?(): Awaitable<boolean>
  match?(
    action: 'add' | 'remove',
    pair: [string, string],
    label: string,
  ): Promise<RekordboxEditResult>
  matchAll?(action: 'add' | 'remove', pairs: MatchingPairEdit[]): Promise<RekordboxEditResult[]>
}

export interface DjCueQueueMain {
  read(): Awaitable<RekordboxQueueState>
  apply(): Promise<RekordboxQueueApplied | null>
  discard(): Promise<void> | void
  // Takes edits still waiting out of the queue, all of them or none: false once any was written.
  withdraw(opIds: string[]): Promise<boolean>
  ready(): Awaitable<void>
}

export interface DjExportPayload {
  rekordbox: string
  traktor: string
  serato: { inputPath: string; outputPath?: string }[]
}

export type ExportProgram = keyof DjExportPayload

export interface DjMainProgram {
  read: DjReadMain
  edit?: DjEditMain
  cueQueue?: DjCueQueueMain
  exportCollection?(payload: never): Promise<string | null>
  pickLibraryPath?(): Promise<string | null>
  running(): Promise<boolean>
}

export type DjMainTable = Record<DjProgram, DjMainProgram>

export const DJ_CUE_QUEUE_CHANGED = 'dj:cueQueueChanged'
export const DJ_CUE_QUEUE_APPLIED = 'dj:cueQueueApplied'
export const DJ_REKORDBOX_AWAITING_CHANGED = 'dj:rekordboxAwaitingChanged'
export const DJ_SYNC_ISSUE = 'dj:syncIssue'
export const DJ_CONFIRM_CLOSE = 'dj:confirm-close'
export const DJ_CONFIRM_CLOSE_REPLY = 'dj:confirm-close-reply'
export const DJ_CONFIRM_CLOSE_SEEN = 'dj:confirm-close-seen'
export const DJ_CONFIRM_CLOSE_WITHDRAWN = 'dj:confirm-close-withdrawn'

export interface DjConfirmClose {
  id: number
  title: string
  message: string
  confirmLabel: string
  cancelLabel: string
}

export interface DjEvent<T> {
  program: DjProgram
  value: T
}

export interface DjApi {
  available(p: DjProgram): Promise<boolean>
  tree(p: DjProgram): Promise<SourceNode[]>
  recentCount(p: DjProgram): Promise<number>
  trackCount(p: DjProgram): Promise<number>
  playlist(p: DjProgram, id: string): Promise<SourcePlaylistEntry[]>
  membership(p: DjProgram, paths: string[]): Promise<Record<string, string[]>>
  collection(p: DjProgram): Promise<CollectionTrack[]>
  matching(p: DjProgram): Promise<[string, string][]>
  playYears(p: DjProgram): Promise<number[]>
  playedTogether(p: DjProgram, playlistIds: string[]): Promise<string[][]>
  editPlaylist(
    p: DjProgram,
    edit: RekordboxPlaylistEdit,
    label?: string,
  ): Promise<RekordboxEditResult>
  hasSeparator(p: DjProgram): Promise<boolean>
  match(
    p: DjProgram,
    action: 'add' | 'remove',
    pair: [string, string],
    label: string,
  ): Promise<RekordboxEditResult>
  matchAll(
    p: DjProgram,
    action: 'add' | 'remove',
    pairs: MatchingPairEdit[],
  ): Promise<RekordboxEditResult[]>
  cueQueue(p: DjProgram): Promise<RekordboxQueueState>
  applyCueQueue(p: DjProgram): Promise<RekordboxQueueApplied | null>
  discardCueQueue(p: DjProgram): Promise<void>
  withdrawEdits(p: DjProgram, opIds: string[]): Promise<boolean>
  cueQueueReady(p: DjProgram): Promise<void>
  onCueQueueChanged(p: DjProgram, cb: (state: RekordboxQueueState) => void): () => void
  onCueQueueApplied(p: DjProgram, cb: (applied: RekordboxQueueApplied) => void): () => void
  exportCollection<P extends ExportProgram>(
    p: P,
    payload: DjExportPayload[P],
  ): Promise<string | null>
  pickLibraryPath(p: DjProgram): Promise<string | null>
  running(p: DjProgram): Promise<boolean>
  askToApply(programs: CueProgram[]): Promise<Partial<Record<CueProgram, ApplyAnswer>>>
  quitProgram(program: CueProgram): Promise<boolean>
  openRekordbox(): Promise<boolean>
  onConfirmClose(cb: (question: DjConfirmClose) => void): () => void
  onConfirmCloseWithdrawn(cb: (id: number) => void): () => void
  answerConfirmClose(id: number, confirmed: boolean): void
  onSyncIssue(p: DjProgram, cb: (issue: RekordboxSyncIssue) => void): () => void
  rekordboxAwaiting(): Promise<AwaitingState>
  onRekordboxAwaitingChanged(cb: (state: AwaitingState) => void): () => void
}
