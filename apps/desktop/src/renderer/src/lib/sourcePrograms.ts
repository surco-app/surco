import { queryOptions } from '@tanstack/react-query'
import type { Api } from '../../../preload/api'
import { type DjProgram, exportsUsbOn } from '../../../shared/djProgram'
import { TRAKTOR_BUILT_IN, TRAKTOR_HISTORY } from '../../../shared/traktorContent'
import type {
  CollectionTrack,
  PlaylistSource,
  RekordboxEditResult,
  RekordboxPlaylistEdit,
  Settings,
  SourceNode,
  SourcePlaylistEntry,
  UsbProgram,
} from '../../../shared/types'
import type { SourceBrowser } from '../hooks/useSourceBrowser'
import { CUE_PROGRAMS, type CueProgram } from './cuePrograms'

export interface SourceRead {
  available(): Promise<boolean>
  tree(): Promise<SourceNode[]>
  recentCount(): Promise<number>
  trackCount(): Promise<number>
  playlist(id: string): Promise<SourcePlaylistEntry[]>
  membership(paths: string[]): Promise<Record<string, string[]>>
  collection?(): Promise<CollectionTrack[]>
}

function sourceRead(p: DjProgram, has: { collection: boolean }): SourceRead {
  return {
    available: () => window.api.dj.available(p),
    tree: () => window.api.dj.tree(p),
    recentCount: () => window.api.dj.recentCount(p),
    trackCount: () => window.api.dj.trackCount(p),
    playlist: (id) => window.api.dj.playlist(p, id),
    membership: (paths) => window.api.dj.membership(p, paths),
    ...(has.collection && { collection: () => window.api.dj.collection(p) }),
  }
}

export const SOURCE_READ: Record<DjProgram, SourceRead> = {
  rekordbox: sourceRead('rekordbox', { collection: true }),
  traktor: sourceRead('traktor', { collection: true }),
  engine: sourceRead('engine', { collection: true }),
  serato: sourceRead('serato', { collection: true }),
  virtualdj: sourceRead('virtualdj', { collection: true }),
}

export function sourceCollectionOptions(p: DjProgram) {
  return queryOptions({
    queryKey: ['source-collection', p],
    queryFn: () => SOURCE_READ[p].collection?.() ?? Promise.resolve([]),
    staleTime: 60_000,
  })
}

export type EditMessagePrefix =
  | 'sources.edit.'
  | 'sources.editTraktor.'
  | 'sources.editSerato.'
  | 'sources.editEngine.'
  | 'sources.editVirtualdj.'

export interface SourceEdit {
  save(edit: RekordboxPlaylistEdit, label?: string): Promise<RekordboxEditResult>
  messagePrefix: EditMessagePrefix
  gate: 'none' | 'traktorCollection'
  kinds?: ReadonlySet<RekordboxPlaylistEdit['kind']>
  folders?: false
}

export type FixedNode = 'locked' | 'tracks-only' | null

export interface SourceProgram {
  separator: (() => Promise<boolean>) | null
  edit: SourceEdit | null
  fixedNode: ((node: SourceNode, atRoot: boolean) => FixedNode) | null
  usb: boolean
  missingLibraryCheck: boolean
  marksOrigin: boolean
  fillsLoaded: boolean
  addsUncollected: boolean
  fieldTestIdPrefix: string
  membershipKey: string
  invalidatesOnEdit: boolean
  crates: boolean
  // Whether a playlist can hold a track twice. Engine DJ keys a playlist's rows by track and
  // a Serato crate lists a file once: their writers skip a repeat, so no gesture asks for one.
  repeats: boolean
  // Whether a row is named by its place in the playlist, so that its linkId is another row's once
  // an order is written, until the playlist is read again.
  linksByPlace: boolean
  idJoin: string | null
  stagesChanges: boolean
}

export const SOURCE_PROGRAMS: {
  [P in DjProgram]: SourceProgram & { usb: P extends UsbProgram ? true : false }
} = {
  rekordbox: {
    separator: () => window.api.dj.hasSeparator('rekordbox'),
    edit: {
      save: (...args) => window.api.dj.editPlaylist('rekordbox', ...args),
      messagePrefix: 'sources.edit.',
      gate: 'none',
    },
    fixedNode: null,
    usb: true,
    missingLibraryCheck: false,
    marksOrigin: true,
    fillsLoaded: true,
    addsUncollected: true,
    fieldTestIdPrefix: '',
    membershipKey: 'rekordbox-membership',
    invalidatesOnEdit: true,
    crates: false,
    repeats: true,
    linksByPlace: false,
    idJoin: null,
    stagesChanges: true,
  },
  traktor: {
    separator: () => window.api.dj.hasSeparator('traktor'),
    edit: {
      save: (...args) => window.api.dj.editPlaylist('traktor', ...args),
      messagePrefix: 'sources.editTraktor.',
      gate: 'traktorCollection',
    },
    fixedNode: (node, atRoot) =>
      !atRoot || !TRAKTOR_BUILT_IN.has(node.name)
        ? null
        : node.name === TRAKTOR_HISTORY
          ? 'locked'
          : 'tracks-only',
    usb: true,
    missingLibraryCheck: false,
    marksOrigin: true,
    fillsLoaded: true,
    addsUncollected: false,
    fieldTestIdPrefix: 'traktor-',
    membershipKey: 'traktor-membership',
    invalidatesOnEdit: true,
    crates: false,
    repeats: true,
    linksByPlace: true,
    idJoin: null,
    stagesChanges: false,
  },
  engine: {
    separator: null,
    edit: {
      save: (...args) => window.api.dj.editPlaylist('engine', ...args),
      messagePrefix: 'sources.editEngine.',
      gate: 'none',
      kinds: new Set([
        'create',
        'add',
        'delete',
        'remove',
        'move',
        'reorder',
        'rename',
        'moveNode',
        'sortNodes',
      ]),
      folders: false,
    },
    fixedNode: null,
    usb: true,
    missingLibraryCheck: true,
    marksOrigin: false,
    fillsLoaded: false,
    addsUncollected: false,
    fieldTestIdPrefix: 'engine-',
    membershipKey: 'engine-membership',
    invalidatesOnEdit: true,
    crates: false,
    repeats: false,
    linksByPlace: false,
    idJoin: null,
    stagesChanges: false,
  },
  serato: {
    separator: null,
    edit: {
      save: (...args) => window.api.dj.editPlaylist('serato', ...args),
      messagePrefix: 'sources.editSerato.',
      gate: 'none',
    },
    fixedNode: null,
    usb: true,
    missingLibraryCheck: false,
    marksOrigin: true,
    fillsLoaded: false,
    addsUncollected: true,
    fieldTestIdPrefix: 'serato-',
    membershipKey: 'serato-membership',
    invalidatesOnEdit: true,
    crates: true,
    repeats: false,
    linksByPlace: true,
    idJoin: '%%',
    stagesChanges: false,
  },
  virtualdj: {
    separator: null,
    edit: {
      save: (...args) => window.api.dj.editPlaylist('virtualdj', ...args),
      messagePrefix: 'sources.editVirtualdj.',
      gate: 'none',
    },
    fixedNode: null,
    usb: true,
    missingLibraryCheck: false,
    marksOrigin: true,
    fillsLoaded: false,
    addsUncollected: true,
    fieldTestIdPrefix: 'virtualdj-',
    membershipKey: 'virtualdj-membership',
    invalidatesOnEdit: true,
    crates: false,
    repeats: true,
    linksByPlace: true,
    idJoin: '/',
    stagesChanges: false,
  },
}

export function isUsbProgram(program: DjProgram): program is UsbProgram {
  return SOURCE_PROGRAMS[program].usb
}

// The rail's own list is the rule: a program turned off in Settings or not found is not drawn
// there, so it is not offered as a destination either. Serato is read on Windows but how it
// keeps a library there is not measured, so nothing is taken to it.
export function takeTargetsOf(
  from: DjProgram,
  railSources: readonly PlaylistSource[],
  platform: string,
): DjProgram[] {
  return railSources.filter(
    (s): s is DjProgram =>
      s !== 'appleMusic' && s !== from && !(s === 'serato' && platform === 'win32'),
  )
}

export function canEdit(
  sourceEdit: SourceEdit | null,
  kind: RekordboxPlaylistEdit['kind'],
): boolean {
  return !sourceEdit?.kinds || sourceEdit.kinds.has(kind)
}

export interface OpenProgramContext {
  browser: Pick<SourceBrowser, 'source'>
  settings: Settings | null
}

export interface OpenProgram {
  sourceProgram: DjProgram | null
  resultsTab: PlaylistSource | 'tracks'
  resultsFolded: boolean
  sourceEdit: SourceEdit | null
  traktorNmlPath: string
  checksTraktorCollection: boolean
}

export function openProgramOf({ browser, settings }: OpenProgramContext): OpenProgram {
  const sourceProgram = browser.source === 'appleMusic' ? null : browser.source
  const resultsTab = browser.source ?? 'tracks'
  const sourceEdit = sourceProgram && SOURCE_PROGRAMS[sourceProgram].edit
  return {
    sourceProgram,
    resultsTab,
    resultsFolded: settings?.foldedResults?.[resultsTab] ?? false,
    sourceEdit,
    traktorNmlPath: settings?.traktorNmlPath ?? '',
    checksTraktorCollection: sourceEdit?.gate === 'traktorCollection',
  }
}

export interface ProgramEditsContext {
  sourceProgram: DjProgram | null
  sourceEdit: SourceEdit | null
  traktorCanSave: boolean
  browser: Pick<SourceBrowser, 'sources' | 'libraryMissing'>
  platform: Api['platform']
}

export interface ProgramEdits {
  editableSource: DjProgram | null
  editProgram: DjProgram
  usbAvailable: boolean
  treeUsbProgram: UsbProgram | null
  runningNote: CueProgram['runningNote']
  idJoin: string | null
  fixedNode: SourceProgram['fixedNode']
  canRename: boolean
  canMoveNode: boolean
  canSortNodes: boolean
  noFolders: boolean
  readsCollection: boolean
}

export function programEditsOf({
  sourceProgram,
  sourceEdit,
  traktorCanSave,
  browser,
  platform,
}: ProgramEditsContext): ProgramEdits {
  // Traktor's tree is organised like rekordbox's once its collection is confirmed in
  // Settings, the only one Surco writes to.
  const editableSource =
    sourceEdit && (sourceEdit.gate === 'none' || traktorCanSave) ? sourceProgram : null
  // The USB export: macOS and Windows, with a rekordbox collection or from the Engine DJ
  // tree.
  const usbPlatform = platform === 'darwin' || platform === 'win32'
  return {
    editableSource,
    editProgram: editableSource ?? 'rekordbox',
    usbAvailable: usbPlatform && browser.sources.includes('rekordbox'),
    treeUsbProgram:
      usbPlatform &&
      sourceProgram &&
      isUsbProgram(sourceProgram) &&
      exportsUsbOn(sourceProgram, platform) &&
      (SOURCE_PROGRAMS[sourceProgram].missingLibraryCheck ||
        browser.sources.includes(sourceProgram)) &&
      !browser.libraryMissing
        ? sourceProgram
        : null,
    runningNote: sourceProgram && CUE_PROGRAMS[sourceProgram].runningNote,
    idJoin: sourceProgram ? SOURCE_PROGRAMS[sourceProgram].idJoin : null,
    fixedNode: sourceProgram && SOURCE_PROGRAMS[sourceProgram].fixedNode,
    canRename: canEdit(sourceEdit, 'rename'),
    canMoveNode: canEdit(sourceEdit, 'moveNode'),
    canSortNodes:
      canEdit(sourceEdit, 'sortNodes') &&
      Boolean(sourceProgram && !SOURCE_PROGRAMS[sourceProgram].crates),
    noFolders: sourceEdit?.folders === false,
    readsCollection: Boolean(sourceProgram && SOURCE_READ[sourceProgram].collection),
  }
}
