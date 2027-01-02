import type { WantedCue } from '../shared/cueRules'
import type { CommentMode } from '../shared/phraseCount'
import type { LibraryStore } from '../shared/recovery'
import type {
  PlaylistAddReport,
  RekordboxEditRefusal,
  RekordboxEditResult,
  RekordboxPlaylistEdit,
  RekordboxPlaylistTarget,
  RekordboxQueueNotice,
  SaveCuesRequest,
} from '../shared/types'
import type { LeftStore } from './recoveryFiles'
import type { ContentFacts } from './rekordboxContentAdd'
import { withNodeTimestamp } from './rekordboxMasterXml'
import type { RekordboxMeta } from './rekordboxMetadata'
import type { SeratoTagField } from './seratoDatabaseWrite'

export interface CrateStamp {
  tracks: string[]
}

export interface EditMade {
  playlistId?: string
  linkIds?: string[]
}

export interface TrackMade {
  playlistIds: (string | null)[]
  linkIds: string[]
}

export interface EditOp {
  id: string
  kind: 'edit'
  edit: RekordboxPlaylistEdit
  stamps: Record<string, number>
  label?: string
  files?: Record<string, CrateStamp | null>
  // Surco's own separator file, sent only when the collection had none of its own.
  separator?: ContentFacts
  made?: EditMade
}

export interface TrackOp {
  id: string
  kind: 'track'
  path: string
  from?: string
  label: string
  contentId?: string
  facts: ContentFacts | null
  meta?: RekordboxMeta
  wanted: RekordboxPlaylistTarget[]
  known: string[]
  stamps: Record<string, number>
  add?: true
  // Llevar a takes the DJ's own audio as it is: no writer changes its file, not even its date.
  carried?: true
  made?: TrackMade
}

export interface CuesOp extends Omit<SaveCuesRequest, 'wanted'> {
  id: string
  kind: 'cues'
  wanted?: WantedCue[]
  drops?: number[]
  previousDrops?: number[]
  notices?: RekordboxQueueNotice[]
  // On a relocated save, what its track was answered on before it, by gridReviewKey
  // (relocatedAnswers.ts).
  answeredBefore?: Record<string, string>
}

export interface TagsOp {
  id: string
  kind: 'tags'
  path: string
  label: string
  fields: Partial<Record<SeratoTagField, string>>
  from?: Partial<Record<SeratoTagField, string>>
}

export interface MatchOp {
  id: string
  kind: 'match'
  action: 'add' | 'remove'
  pair: [string, string]
  label: string
}

export interface CommentOp {
  id: string
  kind: 'comment'
  contentId: string
  path: string
  label: string
  count: string
  mode: CommentMode
}

// Surco's own analysis of the file at path (ownAnalysis.ts), its three files in dir, handed to
// a track rekordbox has not analysed. size and mtimeMs are the file's when it was analysed.
export interface AnalysisOp {
  id: string
  kind: 'analysis'
  contentId: string
  path: string
  label: string
  size: number
  mtimeMs: number
  bpm: number
  key: { camelot: string; name: string } | null
  dir: string
}

export type QueueOp = EditOp | TrackOp | CuesOp | TagsOp | MatchOp | CommentOp | AnalysisOp

export interface OpOutcome {
  id: string
  applied: boolean
  reason?: RekordboxEditRefusal
  report?: PlaylistAddReport
  createdId?: string
  contentId?: string
  uncounted?: true
  added?: true
  // Where an analysis Surco wrote now lives, as the row's AnalysisDataPath holds it.
  analysisPath?: string
  notices: RekordboxQueueNotice[]
}

// A stamp a write of a batch split in several put on a playlist, from the ones it replaced.
export interface OwnStamp {
  from: number[]
  to: number
}

export type BatchResult =
  // stamped: what the writes of a batch split in several stamped, by playlist id.
  // sound: the parts it wrote, of a library that keeps several; all of it when it does not say.
  | {
      ok: true
      wrote: boolean
      outcomes: OpOutcome[]
      stamped?: Record<string, OwnStamp>
      sound?: LibraryStore[]
    }
  // written: what earlier writes of a batch split in several put in before this one failed.
  | {
      ok: false
      reason: RekordboxEditRefusal
      written?: OpOutcome[]
      stamped?: Record<string, OwnStamp>
      // Of a 'write-unknown', what it may have left half done and how to put it back.
      broke?: LeftStore[]
      // What the same batch wrote whole before it failed.
      sound?: LibraryStore[]
    }

const EDIT_RANK: Record<RekordboxPlaylistEdit['kind'], number> = {
  create: -1,
  add: 2,
  move: 2,
  reorder: 2,
  remove: 2,
  insertSeparator: 2,
  rename: 3,
  moveNode: 3,
  sortNodes: 3,
  delete: 5,
}

export function opRank(op: QueueOp): number {
  if (op.kind === 'track') return 0
  if (op.kind === 'tags' || op.kind === 'comment' || op.kind === 'analysis') return 1
  if (op.kind === 'cues') return 4
  if (op.kind === 'match') return 2
  return EDIT_RANK[op.edit.kind]
}

export interface XmlDraft {
  xml: string | null
  taken: Set<string>
  // The recorded playlist id of every make the batch refused: what was meant for a playlist
  // that could not be made must not land in whatever holds that id.
  unmade: Set<string>
  // The NFC path of each collection entry the batch inserted, to its id: a later edit's track
  // that the collection lacked when planned is that entry.
  inserted: Map<string, string>
  now: number
}

export function bumpNode(draft: XmlDraft, playlistId: string): void {
  if (draft.xml !== null) draft.xml = withNodeTimestamp(draft.xml, playlistId, draft.now)
}

export function editResultOfOutcome(outcome: OpOutcome | undefined): RekordboxEditResult {
  if (!outcome) return { applied: false, reason: 'write-failed' }
  if (!outcome.applied) {
    const reason = outcome.reason ?? 'write-failed'
    return outcome.report
      ? { applied: false, reason, report: outcome.report }
      : { applied: false, reason }
  }
  return {
    applied: true,
    ...(outcome.createdId ? { createdId: outcome.createdId } : {}),
    ...(outcome.report ? { report: outcome.report } : {}),
  }
}
