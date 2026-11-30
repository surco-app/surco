import { type WritableProgram, writableInOrder } from './djProgram'

// Serato is read only for Surco's own writes but follows a replacement through its queue, so
// the check waits for it there too.
export type VerifyProgram = WritableProgram | 'serato'
export type VerifyPlace = 'file' | 'appleMusic' | VerifyProgram
export type CheckState = 'checking' | 'ok' | 'mismatch' | 'pending' | 'unreadable'

// Every detail a check can come back with, each a string under `verify.detail.*` in every
// locale. A runtime list with the type derived from it, like ERROR_KEYS: a checker that
// sends a key not listed here does not compile, and the renderer's locale test walks the
// list so none of them reaches the screen raw.
export const VERIFY_DETAIL_KEYS = [
  'pending',
  'checking',
  'fileIdentical',
  'fileReencoded',
  'fileMissing',
  'fileWrongFormat',
  'fileTruncated',
  'filePcmDiffers',
  'fileTagDiffers',
  'fileNoCover',
  'fileCoverKept',
  'fileUnreadable',
  'fileSourceGone',
  'musicOne',
  'musicOneNoPlaylists',
  'musicMissing',
  'musicNoFile',
  'musicOtherFile',
  'musicWrongFile',
  'musicDuplicate',
  'musicTagDiffers',
  'musicNoArtwork',
  'musicPlaylistLost',
  'musicUnreadable',
  'rekordboxOk',
  'rekordboxStillOld',
  'rekordboxMissing',
  'rekordboxAmbiguous',
  'rekordboxOtherRow',
  'rekordboxSizeDiffers',
  'rekordboxCuesLost',
  'rekordboxCuesChanged',
  'rekordboxCuesMisplaced',
  'rekordboxAnalysisEmptied',
  'rekordboxAnalysisStale',
  'rekordboxPlaylistMissing',
  'rekordboxUnreadable',
  'engineOk',
  'engineStillOld',
  'engineMissing',
  'engineAmbiguous',
  'engineOtherRow',
  'engineNoFileType',
  'engineSizeDiffers',
  'engineSizeStale',
  'engineSizeStaleCues',
  'enginePerformanceChanged',
  'engineCuesMisplaced',
  'engineAnalysisStale',
  'engineNameStale',
  'enginePlaylistMissing',
  'engineUnreadable',
  'traktorOk',
  'traktorStillOld',
  'traktorMissing',
  'traktorAmbiguous',
  'traktorCuesChanged',
  'traktorNameStale',
  'traktorPlaylistMissing',
  'traktorUnreadable',
  'virtualdjOk',
  'virtualdjStillOld',
  'virtualdjMissing',
  'virtualdjSizeDiffers',
  'virtualdjPlaylistMissing',
  'virtualdjUnreadable',
  'seratoOk',
  'seratoStillOld',
  'seratoMissing',
  'seratoUnreadable',
] as const

export type VerifyDetailKey = (typeof VERIFY_DETAIL_KEYS)[number]

export interface CheckDetail {
  key: VerifyDetailKey
  params?: Record<string, string | number | string[]>
}

export interface PlaceCheck {
  place: VerifyPlace
  state: CheckState
  detail: CheckDetail
  // No retry can change this answer (a library row with no photo from before the write):
  // reading again would only say the same.
  final?: true
}

// What became of the original an overwrite replaced under «Nunca» once the checks found
// something wrong: kept in Copias, or not, for want of room (see settleHeldOriginal).
export type HeldOriginal = 'kept' | 'noRoom'

export interface Verification {
  status: 'checking' | 'ok' | 'mismatch' | 'pending'
  checks: PlaceCheck[]
  job?: string
  seq?: number
  originalHeld?: HeldOriginal
}

export const PLACE_PROGRAMS = writableInOrder(['rekordbox', 'engine', 'traktor', 'virtualdj'])

export const PLACE_ORDER: VerifyPlace[] = ['file', 'appleMusic', ...PLACE_PROGRAMS, 'serato']

export function verificationStatus(checks: PlaceCheck[]): Verification['status'] {
  if (checks.length === 0) return 'checking'
  if (checks.some((c) => c.state === 'mismatch' || c.state === 'unreadable')) return 'mismatch'
  if (checks.some((c) => c.state === 'checking')) return 'checking'
  if (checks.some((c) => c.state === 'pending')) return 'pending'
  return 'ok'
}

export function withChecks(v: Verification, replace: PlaceCheck[]): Verification {
  const replaced = new Set(replace.map((c) => c.place))
  const checks = [...v.checks.filter((c) => !replaced.has(c.place)), ...replace].sort(
    (a, b) => PLACE_ORDER.indexOf(a.place) - PLACE_ORDER.indexOf(b.place),
  )
  return { status: verificationStatus(checks), checks }
}
