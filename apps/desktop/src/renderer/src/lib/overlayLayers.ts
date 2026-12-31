import type { DjProgram } from '../../../shared/djProgram'
import type { Side } from '../../../shared/sides'
import type { TransferRequest } from '../../../shared/transferPlan'
import type { SourceNode, UsbProgram } from '../../../shared/types'
import type { ActiveModal } from '../hooks/useOverlays'
import type { FillTarget } from '../hooks/useSessionRun'
import type { SourceBrowser } from '../hooks/useSourceBrowser'
import type { TrackItem } from '../types'
import type { ReviewOpening } from './reviewTarget'

export type CopiesOpening = {
  openMusic: boolean
  query: string
  key: number
}

export type SplitSideOpening = {
  track: TrackItem
  // Set to change the cuts of a side already split.
  side?: Side
  key: number
}

export type UsbOpening = {
  preselect: string | null
  source: UsbProgram
}

export type PasteTracklistOpening = {
  node: SourceNode
  create: boolean
}

export type TransferOpening = {
  request: TransferRequest
  nodes: SourceNode[]
}

export type SessionWizardOpening = {
  parentId: string
  adjust: boolean
  fill?: FillTarget
  start?: { path: string; playlistId: string }
}

export interface OverlayLayers {
  activeModal: ActiveModal
  copiesOpen: CopiesOpening | null
  review: ReviewOpening | null
  usbModal: UsbOpening | null
  pasteTracklist: PasteTracklistOpening | null
  sessionWizard: SessionWizardOpening | null
  transferModal: TransferOpening | null
  // The rules dialog of a smart list, open.
  smartList: object | null
  // The recorded side whose window is open.
  splitSide: SplitSideOpening | null
  // The program whose tracks with no file are listed.
  lostFiles: { program: DjProgram } | null
}

export interface OverlayOpen {
  overlayOpen: boolean
}

// Any open modal/overlay also swallows the global shortcuts, or space/j/k/⌘⏎ would act
// on the list behind the dialog (e.g. start a conversion behind the confirm prompt).
export function overlayOpenOf({
  activeModal,
  copiesOpen,
  review,
  usbModal,
  pasteTracklist,
  sessionWizard,
  transferModal,
  smartList,
  splitSide,
  lostFiles,
}: OverlayLayers): OverlayOpen {
  const overlayOpen =
    activeModal !== null ||
    copiesOpen !== null ||
    review !== null ||
    usbModal !== null ||
    pasteTracklist !== null ||
    sessionWizard !== null ||
    transferModal !== null ||
    smartList !== null ||
    splitSide !== null ||
    lostFiles !== null
  return { overlayOpen }
}

export interface ShowListContext {
  copiesOpen: CopiesOpening | null
  browser: Pick<SourceBrowser, 'source' | 'playlist' | 'playlistPending'>
  filesView: TrackItem[]
  review: ReviewOpening | null
  playerMounted: boolean
}

export interface ShowList {
  showList: boolean
}

export function showListOf({
  copiesOpen,
  browser,
  filesView,
  review,
  playerMounted,
}: ShowListContext): ShowList {
  const showList =
    !copiesOpen &&
    ((browser.source
      ? browser.playlist !== null || browser.playlistPending
      : filesView.length > 0) ||
      review !== null ||
      playerMounted)
  return { showList }
}
