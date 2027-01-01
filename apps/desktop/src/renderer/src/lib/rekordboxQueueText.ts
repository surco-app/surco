import type { TFunction } from 'i18next'
import type {
  RekordboxEditRefusal,
  RekordboxQueueApplied,
  RekordboxQueueNotice,
  RekordboxQueuePart,
  RekordboxQueueState,
  RekordboxSyncIssue,
} from '../../../shared/types'
import { baseName } from './baseName'

export interface NoticeWords {
  title: string
  why?: string
}

export interface QueueWords {
  program: string
  pillTracks: string
  pillChanges: string
  pillTracksUnplugged: string
  pillChangesUnplugged: string
  pillHalted: string
  pillElsewhere: string
  halted: string
  elsewhere: string
  discardConfirm: string
  applied: string
  appliedChanges: string
  // Its queue goes on hold when a write can be neither saved nor undone, and the hold has its
  // own mark and words.
  holds?: true
  notices: Record<RekordboxQueueNotice['code'], NoticeWords>
  parts?: { collection: string; noPlaylists: string }
}

// One title per outcome and one reason per cause, with the program named in the text: a
// batch is read as one row per reason, so every program says the same thing its own way.
const NOTICES: Record<RekordboxQueueNotice['code'], NoticeWords> = {
  ambiguous: { title: 'queueNotice.notAdded', why: 'queueNotice.why.twice' },
  'file-missing': { title: 'queueNotice.notAdded', why: 'queueNotice.why.fileGone' },
  'not-added': { title: 'queueNotice.notAdded', why: 'queueNotice.why.unreadable' },
  'disk-unknown': { title: 'queueNotice.notAdded', why: 'queueNotice.why.diskUnknown' },
  'network-path': { title: 'queueNotice.notAdded', why: 'queueNotice.why.networkPath' },
  'disk-read-only': { title: 'queueNotice.notAdded', why: 'queueNotice.why.diskReadOnly' },
  'format-refused': { title: 'queueNotice.notAdded', why: 'queueNotice.why.formatRefused' },
  'disk-not-answering': { title: 'queueNotice.notAdded', why: 'queueNotice.why.diskSilent' },
  'library-unwritable': { title: 'queueNotice.notAdded', why: 'queueNotice.why.notWrittenIn' },
  'playlist-changed': { title: 'queueNotice.notChangedIn', why: 'queueNotice.why.listChanged' },
  'playlist-gone': { title: 'queueNotice.notAddedToList', why: 'queueNotice.why.listGone' },
  'edit-changed': { title: 'queueNotice.listNotChanged', why: 'queueNotice.why.listChanged' },
  'edit-refused': { title: 'queueNotice.listNotChanged', why: 'queueNotice.why.notWrittenIn' },
  'other-volume': { title: 'queueNotice.notAddedToList', why: 'queueNotice.why.otherDrive' },
  'source-in-serato': { title: 'queueNotice.notAddedToList', why: 'queueNotice.why.originalKept' },
  'source-in-virtualdj': {
    title: 'queueNotice.notAddedToList',
    why: 'queueNotice.why.originalKept',
  },
  'cues-changed': { title: 'queueNotice.cuesNotSaved', why: 'queueNotice.why.markAgain' },
  'cues-too-many': { title: 'queueNotice.cuesNotSaved', why: 'queueNotice.why.tooMany' },
  'cues-invalid': { title: 'queueNotice.cuesNotSaved', why: 'queueNotice.why.notCues' },
  'cues-write-failed': { title: 'queueNotice.cuesNotSaved', why: 'queueNotice.why.notWritten' },
  'cues-file-busy': { title: 'queueNotice.cuesNotSaved', why: 'queueNotice.why.fileBusy' },
  'cues-old-block': { title: 'queueNotice.cuesNotSaved', why: 'queueNotice.why.oldBlock' },
  'cues-no-wave': { title: 'queueNotice.cuesNotSaved', why: 'queueNotice.why.noWave' },
  'cues-calls-dropped': { title: 'queueNotice.callsNotSaved', why: 'queueNotice.why.hotCuesOnly' },
  'cues-slot-dropped': { title: 'queueNotice.cueHNotSaved', why: 'queueNotice.why.sevenButtons' },
  'cues-adjusted': { title: 'queueNotice.cuesMoved', why: 'queueNotice.why.furthest' },
  'cues-unfit': { title: 'queueNotice.cuesOffBeats', why: 'queueNotice.why.leftInPlace' },
  'not-in-library': { title: 'queueNotice.notInLibrary', why: 'queueNotice.why.playlistsKept' },
  'tags-not-in-library': { title: 'queueNotice.notInLibrary', why: 'queueNotice.why.tagsKept' },
  'tags-changed': { title: 'queueNotice.tagsNotChanged', why: 'queueNotice.why.tagsChanged' },
  'repoint-other-volume': { title: 'queueNotice.keptOriginal', why: 'queueNotice.why.otherDrive' },
  'repoint-song-taken': { title: 'queueNotice.keptOriginal', why: 'queueNotice.why.songTaken' },
  'repoint-unwritable': { title: 'queueNotice.keptOriginal', why: 'queueNotice.why.lengthUnfit' },
  'repoint-occupied': { title: 'queueNotice.keptOriginal', why: 'queueNotice.why.fileTaken' },
  'repoint-turned-down': {
    title: 'queueNotice.keptOriginal',
    why: 'queueNotice.why.notWrittenIn',
  },
  'repoint-song-taken-gone': {
    title: 'queueNotice.oldSongMissing',
    why: 'queueNotice.why.songTakenGone',
  },
}

export const REKORDBOX_QUEUE_WORDS: QueueWords = {
  program: 'rekordbox',
  pillTracks: 'rekordboxQueue.pillTracks',
  pillChanges: 'rekordboxQueue.pillChanges',
  pillTracksUnplugged: 'rekordboxQueue.pillTracksUnplugged',
  pillChangesUnplugged: 'rekordboxQueue.pillChangesUnplugged',
  pillHalted: 'rekordboxQueue.pillHalted',
  pillElsewhere: 'rekordboxQueue.pillElsewhere',
  halted: 'rekordboxQueue.halted',
  elsewhere: 'rekordboxQueue.elsewhere',
  discardConfirm: 'rekordboxQueue.discardConfirm',
  applied: 'rekordboxQueue.applied',
  appliedChanges: 'rekordboxQueue.appliedChanges',
  holds: true,
  notices: NOTICES,
}

export const ENGINE_QUEUE_WORDS: QueueWords = {
  program: 'Engine DJ',
  pillTracks: 'engineQueue.pillTracks',
  pillChanges: 'engineQueue.pillChanges',
  pillTracksUnplugged: 'engineQueue.pillTracksUnplugged',
  pillChangesUnplugged: 'engineQueue.pillChangesUnplugged',
  pillHalted: 'engineQueue.pillHalted',
  pillElsewhere: 'engineQueue.pillElsewhere',
  halted: 'engineQueue.halted',
  elsewhere: 'engineQueue.elsewhere',
  discardConfirm: 'engineQueue.discardConfirm',
  applied: 'engineQueue.applied',
  appliedChanges: 'engineQueue.appliedChanges',
  notices: NOTICES,
}

export const TRAKTOR_QUEUE_WORDS: QueueWords = {
  program: 'Traktor',
  pillTracks: 'traktorQueue.pillTracks',
  pillChanges: 'traktorQueue.pillChanges',
  pillTracksUnplugged: 'traktorQueue.pillTracksUnplugged',
  pillChangesUnplugged: 'traktorQueue.pillChangesUnplugged',
  pillHalted: 'traktorQueue.pillHalted',
  pillElsewhere: 'traktorQueue.pillElsewhere',
  halted: 'traktorQueue.halted',
  elsewhere: 'traktorQueue.elsewhere',
  discardConfirm: 'traktorQueue.discardConfirm',
  applied: 'traktorQueue.applied',
  appliedChanges: 'traktorQueue.appliedChanges',
  notices: NOTICES,
}

// Serato and VirtualDJ give no reason when a converted track stays out, so the row only
// names it.
export const SERATO_QUEUE_WORDS: QueueWords = {
  program: 'Serato',
  pillTracks: 'seratoQueue.pillTracks',
  pillChanges: 'seratoQueue.pillChanges',
  pillTracksUnplugged: 'seratoQueue.pillTracks',
  pillChangesUnplugged: 'seratoQueue.pillChanges',
  pillHalted: 'seratoQueue.pillHalted',
  pillElsewhere: 'seratoQueue.pillTracks',
  halted: 'seratoQueue.writeUnknown',
  elsewhere: 'seratoQueue.pillTracks',
  discardConfirm: 'seratoQueue.discardConfirm',
  applied: 'seratoQueue.applied',
  appliedChanges: 'seratoQueue.appliedChanges',
  notices: { ...NOTICES, 'not-added': { title: 'queueNotice.notAdded' } },
  parts: {
    collection: 'seratoQueue.part.collection',
    noPlaylists: 'seratoQueue.part.noPlaylists',
  },
}

export const VIRTUALDJ_QUEUE_WORDS: QueueWords = {
  program: 'VirtualDJ',
  pillTracks: 'virtualdjQueue.pillTracks',
  pillChanges: 'virtualdjQueue.pillChanges',
  pillTracksUnplugged: 'virtualdjQueue.pillTracksUnplugged',
  pillChangesUnplugged: 'virtualdjQueue.pillChangesUnplugged',
  pillHalted: 'virtualdjQueue.pillHalted',
  pillElsewhere: 'virtualdjQueue.pillElsewhere',
  halted: 'virtualdjQueue.writeUnknown',
  elsewhere: 'virtualdjQueue.elsewhere',
  discardConfirm: 'virtualdjQueue.discardConfirm',
  applied: 'virtualdjQueue.applied',
  appliedChanges: 'virtualdjQueue.appliedChanges',
  notices: {
    ...NOTICES,
    'not-added': { title: 'queueNotice.notAdded' },
    'not-in-library': { title: 'queueNotice.notInLibrary', why: 'queueNotice.why.cuesKept' },
  },
  parts: {
    collection: 'virtualdjQueue.part.collection',
    noPlaylists: 'virtualdjQueue.part.noPlaylists',
  },
}

export function pillText(
  tr: TFunction,
  state: RekordboxQueueState,
  words: QueueWords = REKORDBOX_QUEUE_WORDS,
): string | null {
  if (state.halted) return tr(words.pillHalted)
  if (state.writing) {
    const program = words.program
    if (state.tracks > 0) return tr('queuePill.writingTracks', { count: state.tracks, program })
    return tr('queuePill.writingChanges', { count: state.changes, program })
  }
  const tracks = state.unplugged ? words.pillTracksUnplugged : words.pillTracks
  const changes = state.unplugged ? words.pillChangesUnplugged : words.pillChanges
  if (state.tracks > 0) return tr(tracks, { count: state.tracks })
  if (state.changes > 0) return tr(changes, { count: state.changes })
  if (state.elsewhere) return tr(words.pillElsewhere, { count: state.elsewhere })
  return null
}

// The number its sentence counts, also on hold, where the sentence counts nothing.
export function pillCount({ tracks, changes, elsewhere = 0 }: RekordboxQueueState): number {
  return tracks || changes || elsewhere
}

export function partText(
  tr: TFunction,
  part: RekordboxQueuePart,
  words: QueueWords = REKORDBOX_QUEUE_WORDS,
): string {
  if (part.kind === 'playlists')
    return part.names.length > 0
      ? tr('rekordboxQueue.part.playlists', { names: part.names.join(', ') })
      : tr(words.parts?.noPlaylists ?? 'rekordboxQueue.part.noPlaylists')
  if (part.kind === 'collection' && words.parts) return tr(words.parts.collection)
  if (part.kind === 'tree') return tr(`rekordboxQueue.part.tree.${part.edit}`)
  return tr(`rekordboxQueue.part.${part.kind}`)
}

export interface CueSpot {
  contentId: string
  ms: number
}

export interface QueueRow {
  title: string
  sub: string
  goTo?: CueSpot
}

// What a program did not take, kept in the pill until the DJ closes it.
export interface QueueNotice {
  // The same thing told again takes the place of the first.
  key: string
  tone: 'warn' | 'bad'
  text: string
  why?: string
  // What to do about it, whole: a way to recover the library cannot be cut.
  detail?: string
  rows: QueueRow[]
}

// A refusal is over once the queue goes in or is discarded.
export const REFUSED_KEY = 'refused'

// What a notice adds to its row's count: the cues or CALLs it is about where it names
// them, one track otherwise.
function weight(notice: RekordboxQueueNotice): number {
  if (notice.code === 'cues-calls-dropped') return notice.calls.length
  if (notice.code === 'cues-adjusted') return notice.moved
  if (notice.code === 'cues-unfit') return notice.count
  return 1
}

function noticeRows(tr: TFunction, notices: RekordboxQueueNotice[], words: QueueWords): QueueRow[] {
  const groups = new Map<string, RekordboxQueueNotice[]>()
  for (const notice of notices) {
    const key = `${notice.code}\u0000${'playlist' in notice ? notice.playlist : ''}`
    groups.set(key, [...(groups.get(key) ?? []), notice])
  }
  return [...groups.values()].map(([first, ...rest]) => {
    const group = [first, ...rest]
    const values = {
      program: words.program,
      playlist: 'playlist' in first ? first.playlist : '',
      count: group.reduce((sum, n) => sum + weight(n), 0),
      maxMs: Math.max(...group.map((n) => (n.code === 'cues-adjusted' ? n.maxMs : 0))),
    }
    const said = words.notices[first.code]
    const names = [...new Set(group.flatMap((n) => ('track' in n ? [n.track] : [])))]
    return {
      title: tr(said.title, values),
      sub: [said.why ? tr(said.why, values) : '', names.join(', ')].filter(Boolean).join(' · '),
      ...(first.code === 'cues-unfit'
        ? { goTo: { contentId: first.contentId, ms: first.ms } }
        : {}),
    }
  })
}

const REFUSED_WHY: Partial<Record<RekordboxEditRefusal, string>> = {
  'backup-failed': 'queueNotice.why.backupRetry',
  'read-only': 'queueNotice.why.readOnly',
  unreadable: 'queueNotice.why.cannotRead',
}

export function refusedNotice(
  tr: TFunction,
  reason: RekordboxEditRefusal,
  words: QueueWords,
): QueueNotice {
  const { program } = words
  const text = tr('queueNotice.notSaved', { program })
  if (reason === 'write-unknown')
    return { key: 'unknown', tone: 'bad', text, detail: tr(words.halted), rows: [] }
  return {
    key: REFUSED_KEY,
    tone: 'bad',
    text,
    why: tr(REFUSED_WHY[reason] ?? 'queueNotice.why.asItWas', { program }),
    rows: [],
  }
}

// Nothing was refused: it goes on waiting, as it did before the DJ pressed.
export const waits = (reason: RekordboxEditRefusal): boolean =>
  reason === 'cancelled' || reason === 'rekordbox-running'

interface QueueResult {
  done?: string
  onHold?: string
  notices: QueueNotice[]
}

const landed = (
  tr: TFunction,
  { tracks, changes }: { tracks: number; changes: number },
  words: QueueWords,
): string => {
  if (tracks > 0) return tr(words.applied, { count: tracks })
  return changes > 0 ? tr(words.appliedChanges, { count: changes }) : ''
}

export function appliedResult(
  tr: TFunction,
  applied: RekordboxQueueApplied,
  words: QueueWords = REKORDBOX_QUEUE_WORDS,
): QueueResult {
  const refusal = 'refused' in applied ? applied.refused : applied.rest
  const refused =
    refusal && refusal !== 'nothing-to-add' && !waits(refusal) ? refusal : undefined
  const onHold = refused === 'write-unknown' && words.holds ? tr(words.pillHalted) : undefined
  const notices = refused && !onHold ? [refusedNotice(tr, refused, words)] : []
  if ('refused' in applied) return { onHold, notices }
  const text = landed(tr, applied, words)
  // What earlier writes put in stays in: a refusal said alone would read as nothing changed.
  // Also with the library on hold, whose own text says only that the last write is not known.
  if (text && refused)
    notices[0] = {
      ...(notices[0] ?? { key: REFUSED_KEY, tone: 'bad', rows: [] }),
      text: tr('queueNotice.restNotSaved', { program: words.program }),
      why: text,
    }
  const rows = noticeRows(tr, applied.notices, words)
  // Cues only nudged onto the grid were saved, so that is news and not something left out.
  if (!refused && applied.notices.every((n) => n.code === 'cues-adjusted'))
    return {
      done: [text, ...rows.flatMap((r) => [r.title, r.sub])].filter(Boolean).join(' · '),
      notices,
    }
  if (rows.length === 0) return { onHold, notices }
  const key = rows.map((r) => `${r.title} ${r.sub}`).join('\n')
  return { onHold, notices: [...notices, { key, tone: 'warn', text: refused ? '' : text, rows }] }
}

const BLOCKED_WHY: Record<NonNullable<RekordboxSyncIssue['blocked']>, string> = {
  'read-only': 'queueNotice.why.readOnly',
  unreadable: 'queueNotice.why.cannotRead',
  'write-failed': 'queueNotice.why.asItWas',
  'backup-failed': 'queueNotice.why.noBackup',
}

// What a conversion could not point at the new files. The program stays on the old ones, so
// the DJ has to know now rather than when a track does not load at the gig.
export function issueNotices(
  tr: TFunction,
  { blocked, ambiguous, turnedDown = [] }: RekordboxSyncIssue,
  { program }: QueueWords,
): QueueNotice[] {
  const kept = (paths: string[], why: string): QueueNotice[] => {
    if (paths.length === 0) return []
    const names = paths.map(baseName).join(', ')
    return [
      {
        key: `${why} ${names}`,
        tone: 'bad',
        text: '',
        rows: [
          {
            title: tr('queueNotice.keptOriginal', { count: paths.length }),
            sub: `${tr(why, { program })} · ${names}`,
          },
        ],
      },
    ]
  }
  return [
    ...kept(turnedDown, 'queueNotice.why.notWrittenIn'),
    ...(blocked
      ? [
          {
            key: 'blocked',
            tone: 'bad' as const,
            text: tr('queueNotice.notUpdated', { program }),
            why: tr(BLOCKED_WHY[blocked]),
            rows: [],
          },
        ]
      : kept(ambiguous, 'queueNotice.why.twice')),
  ]
}
