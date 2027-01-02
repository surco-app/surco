import { useCallback, useState } from 'react'
import type { SharedFlow } from '../../../shared/cueFlowPackage'
import type { DjProgram } from '../../../shared/djProgram'
import type { Hold } from '../../../shared/recovery'
import type { MoveList, MoveSpot } from '../lib/moveTo'
import type { SettingsTab } from '../lib/settingsTabs'
import type { TrackItem } from '../types'

export type { SettingsTab }

export interface ConfirmModal {
  title: string
  message: string
  items?: string[]
  confirmLabel: string
  cancelLabel?: string
  confirmDisabled?: boolean
  destructive?: boolean
  dontAskAgainLabel?: string
  onConfirm: (dontAskAgain?: boolean) => void
  onCancel?: () => void
}

// The one modal/overlay currently open, or null. A single discriminated union (instead
// of a boolean per modal) makes the "only one open at a time" invariant impossible to
// break, and lets the keyboard/overlay logic read a single value.
export type ActiveModal =
  | { type: 'settings'; tab: SettingsTab; program?: DjProgram; incoming?: SharedFlow[] }
  | { type: 'onboarding' }
  | { type: 'donateNudge' }
  | { type: 'whatsNew'; lastSeen: string }
  | { type: 'help' }
  | { type: 'feedback'; error?: string; stack?: string }
  | { type: 'loudnessHelp' }
  | { type: 'findReplace' }
  | { type: 'stripNumbering' }
  | { type: 'rename' }
  | { type: 'info'; track: TrackItem }
  | { type: 'export' }
  | { type: 'recorder' }
  | { type: 'vinylLabel' }
  | { type: 'palette' }
  // The rows to move, by row key: a playlist can hold a track twice.
  | { type: 'moveTo'; rows: string[] }
  | { type: 'addAt'; request: AddAtRequest }
  | { type: 'confirm'; confirm: ConfirmModal }
  | { type: 'recovery'; program: DjProgram; hold: Hold }
  | null

export interface AddAtRequest {
  list: MoveList
  adding: { count: number; name: string; playlist: string }
  onPick: (spot: MoveSpot) => void
}

export interface Overlays {
  activeModal: ActiveModal
  openSettings: (tab?: SettingsTab, program?: DjProgram, incoming?: SharedFlow[]) => void
  openOnboarding: () => void
  openDonateNudge: () => void
  openWhatsNew: (lastSeen: string) => void
  openHelp: () => void
  openFeedback: (error?: string, stack?: string) => void
  openLoudnessHelp: () => void
  openFindReplace: () => void
  openStripNumbering: () => void
  openRename: () => void
  openInfo: (track: TrackItem) => void
  openExport: () => void
  openRecorder: () => void
  openVinylLabel: () => void
  openMoveTo: (rows: string[]) => void
  openAddAt: (request: AddAtRequest) => void
  openPalette: () => void
  // ⌘K from the keyboard toggles rather than opens, so a second press dismisses it.
  togglePalette: () => void
  openConfirm: (confirm: ConfirmModal) => void
  openRecovery: (program: DjProgram, hold: Hold) => void
  close: () => void
  // Close only if the palette is still the active modal — a command run from the palette
  // may have opened another modal, which must win over the palette's own close.
  closeIfPalette: () => void
}

// Owns the single-overlay state machine and the typed actions that drive it. Centralizing
// it here (instead of scattered setActiveModal calls) keeps the per-modal openers in one
// place; every action has a stable identity, so it can be handed to memoized children and
// read from a subscribe-once listener without re-binding.
export function useOverlays(): Overlays {
  const [activeModal, setActiveModal] = useState<ActiveModal>(null)
  const openSettings = useCallback(
    (tab: SettingsTab = 'general', program?: DjProgram, incoming?: SharedFlow[]) =>
      setActiveModal({ type: 'settings', tab, program, incoming }),
    [],
  )
  const openOnboarding = useCallback(() => setActiveModal({ type: 'onboarding' }), [])
  const openDonateNudge = useCallback(() => setActiveModal({ type: 'donateNudge' }), [])
  const openWhatsNew = useCallback(
    (lastSeen: string) => setActiveModal({ type: 'whatsNew', lastSeen }),
    [],
  )
  const openHelp = useCallback(() => setActiveModal({ type: 'help' }), [])
  const openFeedback = useCallback(
    (error?: string, stack?: string) => setActiveModal({ type: 'feedback', error, stack }),
    [],
  )
  const openLoudnessHelp = useCallback(() => setActiveModal({ type: 'loudnessHelp' }), [])
  const openFindReplace = useCallback(() => setActiveModal({ type: 'findReplace' }), [])
  const openStripNumbering = useCallback(() => setActiveModal({ type: 'stripNumbering' }), [])
  const openRename = useCallback(() => setActiveModal({ type: 'rename' }), [])
  const openInfo = useCallback((track: TrackItem) => setActiveModal({ type: 'info', track }), [])
  const openExport = useCallback(() => setActiveModal({ type: 'export' }), [])
  const openRecorder = useCallback(() => setActiveModal({ type: 'recorder' }), [])
  const openVinylLabel = useCallback(() => setActiveModal({ type: 'vinylLabel' }), [])
  const openMoveTo = useCallback((rows: string[]) => setActiveModal({ type: 'moveTo', rows }), [])
  const openAddAt = useCallback(
    (request: AddAtRequest) => setActiveModal({ type: 'addAt', request }),
    [],
  )
  // The palette only opens over nothing. Replacing another modal would drop the wizard
  // (which ignores Escape on purpose), a pending confirm or text typed in find & replace.
  const openPalette = useCallback(
    () => setActiveModal((m) => (m === null ? { type: 'palette' } : m)),
    [],
  )
  const togglePalette = useCallback(
    () =>
      setActiveModal((m) => (m === null ? { type: 'palette' } : m.type === 'palette' ? null : m)),
    [],
  )
  const openConfirm = useCallback(
    (confirm: ConfirmModal) => setActiveModal({ type: 'confirm', confirm }),
    [],
  )
  const openRecovery = useCallback(
    (program: DjProgram, hold: Hold) => setActiveModal({ type: 'recovery', program, hold }),
    [],
  )
  const close = useCallback(() => setActiveModal(null), [])
  const closeIfPalette = useCallback(
    () => setActiveModal((m) => (m?.type === 'palette' ? null : m)),
    [],
  )
  return {
    activeModal,
    openSettings,
    openOnboarding,
    openDonateNudge,
    openWhatsNew,
    openHelp,
    openFeedback,
    openLoudnessHelp,
    openFindReplace,
    openStripNumbering,
    openRename,
    openInfo,
    openExport,
    openRecorder,
    openVinylLabel,
    openMoveTo,
    openAddAt,
    openPalette,
    togglePalette,
    openConfirm,
    openRecovery,
    close,
    closeIfPalette,
  }
}
