import { autoMatchAvailable } from '../../../shared/autoMatch'
import { DONATE_URL } from '../../../shared/donate'
import { resolveJobFormat } from '../../../shared/format'
import { isLosslessFile } from '../../../shared/sideCuts'
import { isLibraryTrack } from '../../../shared/trackOrigin'
import type {
  DeclickConfig,
  FormatSetting,
  NormalizeConfig,
  PlaylistSource,
  Settings,
  SourceNode,
} from '../../../shared/types'
import i18n from '../i18n'
import type { TrackItem } from '../types'
import { canAddToAppleMusic } from './appleMusic'
import { type Destination, isLibraryRow, neverToMusic } from './destination'
import { openFeedback } from './feedback'
import { flushPendingEdits } from './pendingEdits'
import { suspectTracks } from './triage'

// The palette's section for a command, Raycast-style: a fixed set of buckets so 47
// commands read as six short lists instead of one wall. 'tracks' is reserved for the
// go-to-track jumps filterTrackCommands builds.
type CommandGroup =
  | 'tags'
  | 'convert'
  | 'library'
  | 'playback'
  | 'navigate'
  | 'app'
  | 'playlists'
  | 'tracks'

// The order the palette shows the sections in: everyday tag work first, app chrome last.
export const COMMAND_GROUP_ORDER: CommandGroup[] = [
  'tags',
  'convert',
  'library',
  'playback',
  'navigate',
  'app',
  'playlists',
  'tracks',
]

export interface Command {
  id: string
  title: string
  keywords?: string
  hint?: string
  enabled: boolean
  // What is missing for it to run, shown where the shortcut goes while it is switched off.
  off?: string
  // Which palette section the command lists under. Required on purpose: a new
  // command without a group would silently render ungrouped.
  group: CommandGroup
  // Reached only by its shortcut: another palette entry already does the same.
  hidden?: boolean
  run: () => void
}

// Filters commands by a case-insensitive substring of the title or its keywords. With a non-empty query,
// matches are ordered by how often the user has run each (frecency), so a habitual choice
// like "Clear the list" leads over an earlier-declared "Clear metadata". Ties keep the
// declarative order (stable sort), and an empty query is left untouched so the browsable
// menu the user has memorized never reshuffles.
// Lowercases and strips diacritics, so "titulo" finds "título" (and an accented
// query still finds an unaccented title) — nobody types accents into a launcher.
function fold(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
}

export function filterCommands(
  commands: Command[],
  query: string,
  usage: Record<string, number> = {},
): Command[] {
  const listed = commands.filter((c) => !c.hidden)
  const q = fold(query.trim())
  if (!q) return listed
  const matches = listed.filter((c) => fold(`${c.title} ${c.keywords ?? ''}`).includes(q))
  return matches
    .map((c, i) => ({ c, i }))
    .sort((a, b) => (usage[b.c.id] ?? 0) - (usage[a.c.id] ?? 0) || a.i - b.i)
    .map((e) => e.c)
}

// The label a track shows in the palette: "artist — title" when both are known, else
// whichever single field exists, falling back to the frozen list label for a raw import.
export function trackLabel(t: TrackItem): string {
  const { artist, title } = t.meta
  if (artist && title) return `${artist} — ${title}`
  return title || artist || t.listLabel || t.fileName
}

// How many track jumps the palette offers for one query, so a broad term ("mix") can't
// bury the commands or turn the palette into the whole library.
const TRACK_RESULT_LIMIT = 8

// How far one ←/→ press nudges the playhead — the customary 5-second scrub step.
const SEEK_STEP_SECONDS = 5

// Turns the visible tracks into "jump to this track" palette entries for a non-empty
// query, matching on artist, title and the frozen list label. Empty query → no tracks,
// so ⌘K stays a pure command launcher until the user types something to search for.
export function filterTrackCommands(
  tracks: TrackItem[],
  query: string,
  goToTrack: (id: string) => void,
): Command[] {
  const q = fold(query.trim())
  if (!q) return []
  const out: Command[] = []
  for (const t of tracks) {
    const haystack = fold(`${t.meta.artist ?? ''} ${t.meta.title ?? ''} ${t.listLabel}`)
    if (!haystack.includes(q)) continue
    out.push({
      id: `goto:${t.id}`,
      title: trackLabel(t),
      enabled: true,
      group: 'tracks',
      run: () => goToTrack(t.id),
    })
    if (out.length >= TRACK_RESULT_LIMIT) break
  }
  return out
}

export interface PaletteTree {
  source: PlaylistSource
  name: string
  tree: SourceNode[]
}

export function filterPlaylistCommands(
  trees: PaletteTree[],
  query: string,
  open: (source: PlaylistSource, node: SourceNode, folders: string[]) => void,
): Command[] {
  const q = fold(query.trim())
  if (!q) return []
  const byName: Command[][] = []
  const byFolder: Command[][] = []
  for (const source of trees) {
    const named: Command[] = []
    const filed: Command[] = []
    const walk = (nodes: SourceNode[], folders: string[]): void => {
      for (const node of nodes) {
        if (node.kind === 'folder') {
          walk(node.children ?? [], [...folders, node.name])
          continue
        }
        const ownName = fold(node.name).includes(q)
        if (!ownName && !fold(folders.join(' ')).includes(q)) continue
        ;(ownName ? named : filed).push({
          id: `playlist:${source.source}:${node.id}`,
          title: [source.name, ...folders, node.name].join(' › '),
          enabled: true,
          group: 'playlists',
          run: () => open(source.source, node, folders),
        })
      }
    }
    walk(source.tree, [])
    byName.push(named)
    byFolder.push(filed)
  }
  return [...interleave(byName), ...interleave(byFolder)].slice(0, TRACK_RESULT_LIMIT)
}

function interleave<T>(lists: T[][]): T[] {
  const out: T[] = []
  for (let i = 0; lists.some((l) => i < l.length); i++)
    for (const l of lists) if (i < l.length) out.push(l[i])
  return out
}

// The user guide is published per-language at separate paths, so pick the one
// that matches the running locale rather than dropping everyone on Spanish.
export function guideUrl(language: string): string {
  return language === 'es' ? 'https://getsurco.app/guia' : 'https://getsurco.app/en/guide'
}

export function runCommand(commands: Command[], id: string): void {
  const c = commands.find((c) => c.id === id)
  if (!c?.enabled) return
  flushPendingEdits()
  c.run()
}

// Everything the command registry reads or triggers, supplied by App per render so
// each command's enabled/run pair sees the current state. The registry itself is
// declarative data; keeping it here leaves App with only the wiring.
export interface CueActions {
  saveAll?: { label: string; saving: boolean; run: () => void }
  clearAll?: { enabled: boolean; run: () => void }
}

export interface NewPlaylistPrefill {
  name: string
  onName: (name: string) => void
}

export interface NewPlaylist {
  source: PlaylistSource
  run: (prefill?: NewPlaylistPrefill) => void
}

export interface CommandDeps {
  tr: (key: string, options?: Record<string, unknown>) => string
  // The palette hint for a command's effective key binding (defaults + overrides).
  hintFor: (id: string) => string
  // The host OS, supplied so the registry stays free of IPC: the Apple Music gate is
  // macOS-only and reads it through this instead of reaching for window.api.
  platform: string
  // The stream an m4a's analysis found, read where the conversion reads it.
  codecOf?: (inputPath: string) => string | undefined
  tracks: TrackItem[]
  // The filtered/sorted rows the prev/next navigation steps through and the sweeps now run over.
  visibleTracks: TrackItem[]
  selected: TrackItem | null
  selectedTracksCount: number
  // Every selected track remove would take is hidden by the search (or nothing is selected).
  selectionHidden: boolean
  // A section at full window covers the list.
  listHidden: boolean
  settings: Settings | null
  analysis: { done: number; total: number } | null
  matching: { done: number; total: number } | null
  autoMatchable: number
  canProcessSelected: boolean
  canProcessAll: boolean
  // Whether a convert-all/add-all batch is running, and its cancel — 'process-all'
  // flips into that cancel mid-run, like the sweep commands do.
  batching: boolean
  cancelBatch: () => void
  // The list menu's own rule for its review item, so the palette never offers a review the
  // menu has disabled (nothing to review in the open target, or a conversion running).
  canReviewList: boolean
  // The editor's split-button picks, read at run time so ⌘⏎ honors them.
  editorFormatRef: { readonly current: FormatSetting | null }
  editorDestinationPickRef: { readonly current: Destination | null }
  editorNormalizeRef: { readonly current: NormalizeConfig | null }
  editorDeclickRef: { readonly current: DeclickConfig | null }
  // The label the editor's convert button wears now, empty while no editor shows one.
  editorConvertLabelRef: { readonly current: string }
  // The editor's library copy action (Update or Replace), null while its body only converts.
  editorLibraryRunRef: { readonly current: ((onStarted?: () => void) => void) | null }
  // The sidebar's track-filter field, focused by ⌘F (Ctrl+F) and by the / key.
  trackSearchRef: { readonly current: HTMLInputElement | null }
  pickFiles: () => void
  // Opens the Apple Music playlist picker. Undefined off macOS and with Music hidden in
  // Settings, where the command is not registered at all rather than shown disabled.
  openApplePlaylist?: () => void
  // Undefined off macOS and while Music is no part of the setup: the review reads its library.
  openMusicReview?: (filter: 'all' | 'duplicates') => void
  // Opens the review of the loaded tracks. Every platform: it reads the list, not Music.
  openListReview: () => void
  // Undefined where the USB export does not exist (off macOS and Windows, or without a
  // rekordbox collection): not registered rather than shown disabled.
  openUsbExport?: () => void
  openSessionWizard?: () => void
  // Only on a DJ program's tab: Music looks for its own files.
  openLostFiles?: () => void
  selectAll: () => void
  // Moves the selection one line in the open playlist, as a drag would; null where the list
  // has no order of its own to change.
  moveRows: ((dir: -1 | 1) => void) | null
  openMoveTo: (() => void) | null
  askFillAll: () => void
  moveSelection: (delta: number) => void
  stepTrackInField: (delta: 1 | -1) => void
  jumpSelection: (to: 'first' | 'last') => void
  pageSelection: (dir: -1 | 1) => void
  // Move keyboard focus between the three columns (list / Discogs matches / editor).
  focusList: () => void
  focusMatches: () => void
  focusEditor: () => void
  focusColumn: (delta: 1 | -1) => void
  focusRegion: (delta: 1 | -1) => void
  togglePlay: () => void
  // Whether the player card is open — gates the ←/→ seek so the arrows only act on a
  // running player, never while it's closed.
  playerVisible: boolean
  // Nudge the playhead by ±seconds (the ←/→ shortcuts).
  seek: (delta: number) => void
  processOne: (
    id: string,
    format?: FormatSetting,
    normalize?: NormalizeConfig,
    destination?: Destination,
    declick?: DeclickConfig,
    // Fires when the conversion actually starts (after an overwrite confirm, if any), so
    // convert-and-advance only steps the selection once the run commits.
    onStarted?: () => void,
  ) => unknown
  askConvertAll: (
    targets: TrackItem[],
    format?: FormatSetting,
    normalize?: NormalizeConfig,
    destination?: Destination,
    declick?: DeclickConfig,
  ) => void
  cancelAnalysis: () => void
  analyzeAllQuality: () => void
  allAnalyzed: boolean
  cancelAutoMatch: () => void
  enqueueAutoMatch: (candidates: TrackItem[]) => void
  addTrackToAppleMusic: (id: string) => unknown
  removeTrack: (id: string) => void
  // The row menu's own remove label inside a DJ playlist ("Remove from <name>"), undefined
  // where the remove drops the row from Surco's list.
  removeLabel?: string
  // The Apple Music tab, where a row is its Music entry and removing it means Delete.
  musicTab: boolean
  // Opens the converted file in the OS file manager. Injected so the registry doesn't
  // call window.api.reveal directly.
  reveal: (path: string) => void
  askClearAll: () => void
  // The shared bulk-action scope: a deliberate multi-selection (>1) when there is one,
  // else the visible rows. Auto-match sweeps THIS set, matching Find & Replace and the
  // toolbar buttons, so a selection is never silently ignored.
  bulkTracks: TrackItem[]
  // What Convert-all runs on: the bulk scope in Tracks, only the picked rows in a library.
  convertTracks: TrackItem[]
  // Sends every flagged (suspect) visible rip to the OS Trash — the one-click
  // "clean the fakes" that turns the quality sweep into an action, not just a filter.
  askTrashSuspects: () => void
  // Sends the selected tracks' files to the OS Trash — the palette/toolbar
  // counterpart of the context menu's "Move to Trash".
  askTrashSelected: () => void
  openSettings: (tab?: 'general' | 'stats' | 'naming' | 'shortcuts') => void
  openFindReplace: () => void
  openExport: () => void
  openRename: () => void
  // Undefined in the player, which has no list to add the new tracks to.
  openSplitSide?: () => void
  openInfo: (track: TrackItem) => void
  openActivity: () => void
  // Opens Surco's backups panel, which no longer has a toolbar icon of its own.
  openBackups: () => void
  // The selected track's backups: whether it has any, and the panel searched to it.
  hasBackup: (track: TrackItem) => boolean
  openTrackBackup: (track: TrackItem) => void
  openHelp: () => void
  openOnboarding: () => void
  toggleLanguage: () => void
  // Rotates the UI theme through system → light → dark; global chrome, so it's always live.
  toggleTheme: () => void
  toggleListWaves: () => void
  toggleStackedWaves: () => void
  toggleListPositions: () => void
  toggleRailNames: () => void
  toggleSidebar: () => void
  // Null while the open tab cannot show the player.
  togglePlayer: (() => void) | null
  // The picked row in the player, null outside it or with no row picked: onto either deck,
  // unless the decks cannot take it, or to Lista with the editor open.
  playerPick: { takes: boolean; load: (deck: 'a' | 'b') => void; edit: () => void } | null
  // Empties every metadata field on the current selection (the Editor's clear button).
  clearMeta: () => void
  // Fills tags on the current selection by parsing each file name (the Editor's derive button).
  deriveTags: () => void
  fillMeasured: () => void
  // Stamps 1..N (list order) onto the bulk scope's track numbers.
  numberTracks: () => void
  // Opens the preview for dropping the leading track number from the bulk scope's titles.
  openStripNumbering: () => void
  // Rewrites the selection's titles from the settings' title format (one-shot).
  applyTitleFormat: () => void
  // Rebuilds the selection's file names from the Settings → Naming pattern.
  regenerateNames: () => void
  // Detects and stages the silence trim over the whole selection.
  trimDetected: () => void
  // Whether a title format is configured at all — the command is pointless without one.
  titleFormatSet: boolean
  // Restores the tags the last batch operation (fill-all, find & replace, clear, paste,
  // derive) overwrote. Read lazily so the palette entry reflects the stack at open time.
  undoMeta: () => void
  canUndoMeta: () => boolean
  redoMeta: () => void
  canRedoMeta: () => boolean
  canReopenLastSession: () => boolean
  reopenLastSession: () => void
  openRecorder: () => void
  openVinylLabel: () => void
  // Applies the selected track's pending 'review' suggestion — the match the sweep flagged
  // but didn't write — without opening the editor. A no-op when there's nothing to accept.
  acceptReview: () => void
  // Fires the celebration confetti — the same burst the donate nudge shows, on demand.
  fireConfetti: () => void
  sources: PlaylistSource[]
  selectSource: (source: PlaylistSource | null) => void
  autoMarkSelected?: () => void
  openCuesFull?: () => void
  // Null in a view with no DJ program, which has no Prepare list to send to.
  prepareSelected: (() => void) | null
  cueActionsRef: { readonly current: CueActions | null }
  newPlaylistRef: { readonly current: NewPlaylist | null }
}

// The id → group map, for surfaces that need to classify commands without being able to
// build the registry (Settings' Shortcuts tab has no access to the app's state). Derived
// from the registry itself rather than copied, so a new command is filed correctly with
// no second list to keep in step. The deps are inert: `group` is declared literally on
// every entry, so nothing here reads state.
export function commandGroups(): Map<string, string> {
  const inert = new Proxy({} as CommandDeps, {
    get: (_t, key) => {
      if (key === 'tr' || key === 'hintFor') return () => ''
      if (key === 'platform') return 'darwin'
      if (
        key === 'selected' ||
        key === 'settings' ||
        key === 'analysis' ||
        key === 'matching' ||
        key === 'playerPick'
      )
        return null
      if (
        key === 'tracks' ||
        key === 'visibleTracks' ||
        key === 'bulkTracks' ||
        key === 'convertTracks' ||
        key === 'sources'
      )
        return []
      if (String(key).endsWith('Ref')) return { current: null }
      if (
        key === 'titleFormatSet' ||
        key === 'playerVisible' ||
        key === 'batching' ||
        key === 'musicTab' ||
        key === 'selectionHidden' ||
        key === 'listHidden'
      )
        return false
      if (key === 'selectedTracksCount' || key === 'autoMatchable') return 0
      return () => undefined
    },
  })
  return new Map(buildCommands(inert).map((c) => [c.id, c.group]))
}

// What changes the rows of the list themselves. With the list hidden the DJ would not see which
// row it was, and in a program's playlist it is written there. Move to… is not one: its window
// shows the rows and where they go.
const NEEDS_LIST_IN_SIGHT = new Set([
  'move-up',
  'move-down',
  'remove',
  'remove-all',
  'trash-selected',
  'trash-suspects',
  'select-all',
])

export const canSplitSide = (selected: TrackItem | null | undefined, count: number): boolean =>
  !!selected && count <= 1 && isLosslessFile(selected.inputPath)

export function buildCommands(deps: CommandDeps): Command[] {
  const commands = listCommands(deps)
  if (!deps.listHidden) return commands
  return commands.map((c) => (NEEDS_LIST_IN_SIGHT.has(c.id) ? { ...c, enabled: false } : c))
}

function listCommands(deps: CommandDeps): Command[] {
  const {
    tr,
    hintFor,
    platform,
    codecOf,
    tracks,
    visibleTracks,
    selected,
    selectedTracksCount,
    selectionHidden,
    settings,
    analysis,
    matching,
    autoMatchable,
    canProcessSelected,
    canProcessAll,
    batching,
    cancelBatch,
    canReviewList,
    editorFormatRef,
    editorDestinationPickRef,
    editorNormalizeRef,
    editorDeclickRef,
    editorConvertLabelRef,
    editorLibraryRunRef,
    trackSearchRef,
    pickFiles,
    openApplePlaylist,
    openMusicReview,
    openListReview,
    openUsbExport,
    openSessionWizard,
    openLostFiles,
    selectAll,
    moveRows,
    openMoveTo,
    askFillAll,
    moveSelection,
    stepTrackInField,
    jumpSelection,
    pageSelection,
    focusList,
    focusMatches,
    focusEditor,
    focusColumn,
    focusRegion,
    togglePlay,
    playerVisible,
    seek,
    processOne,
    askConvertAll,
    cancelAnalysis,
    analyzeAllQuality,
    allAnalyzed,
    cancelAutoMatch,
    enqueueAutoMatch,
    addTrackToAppleMusic,
    removeTrack,
    removeLabel,
    musicTab,
    reveal,
    askClearAll,
    bulkTracks,
    convertTracks,
    askTrashSuspects,
    askTrashSelected,
    openSettings,
    openFindReplace,
    openExport,
    openRename,
    openSplitSide,
    openInfo,
    openActivity,
    openBackups,
    hasBackup,
    openTrackBackup,
    openHelp,
    openOnboarding,
    toggleLanguage,
    toggleTheme,
    toggleListWaves,
    toggleStackedWaves,
    toggleListPositions,
    toggleRailNames,
    toggleSidebar,
    togglePlayer,
    playerPick,
    clearMeta,
    deriveTags,
    fillMeasured,
    numberTracks,
    openStripNumbering,
    applyTitleFormat,
    regenerateNames,
    trimDetected,
    titleFormatSet,
    undoMeta,
    canUndoMeta,
    redoMeta,
    canRedoMeta,
    canReopenLastSession,
    reopenLastSession,
    openRecorder,
    openVinylLabel,
    acceptReview,
    fireConfetti,
    sources,
    selectSource,
    autoMarkSelected,
    openCuesFull,
    cueActionsRef,
    newPlaylistRef,
    prepareSelected,
  } = deps
  const cueSaveAll = cueActionsRef.current?.saveAll
  const cueClearAll = cueActionsRef.current?.clearAll
  const newPlaylist = newPlaylistRef.current
  // What a convert acts on: the picked rows over a selection (bulkTracks is the selection
  // then), else the one open track.
  const editedTracks = selectedTracksCount > 1 ? bulkTracks : selected ? [selected] : []
  const needsTrack = selected ? undefined : tr('commands.off.track')
  return [
    {
      id: 'add',
      group: 'library',
      title: tr('commands.add'),
      hint: hintFor('add'),
      enabled: true,
      run: pickFiles,
    },
    ...(openApplePlaylist
      ? [
          {
            id: 'import-apple-playlist',
            group: 'library' as const,
            title: tr('commands.importApplePlaylist'),
            hint: hintFor('import-apple-playlist'),
            enabled: true,
            run: openApplePlaylist,
          },
        ]
      : []),
    ...(openMusicReview
      ? [
          {
            id: 'music-review',
            group: 'library' as const,
            title: tr('commands.musicReview'),
            hint: hintFor('music-review'),
            enabled: true,
            run: () => openMusicReview('all'),
          },
          {
            id: 'music-duplicates',
            group: 'library' as const,
            title: tr('commands.musicDuplicates'),
            hint: hintFor('music-duplicates'),
            enabled: true,
            run: () => openMusicReview('duplicates'),
          },
        ]
      : []),
    ...(prepareSelected
      ? [
          {
            id: 'add-to-prepare',
            group: 'library' as const,
            title: tr('commands.addToPrepare'),
            hint: hintFor('add-to-prepare'),
            enabled: selectedTracksCount > 0 || !!selected,
            run: prepareSelected,
          },
        ]
      : []),
    {
      id: 'list-review',
      group: 'library',
      title: tr('commands.listReview'),
      hint: hintFor('list-review'),
      enabled: canReviewList,
      run: openListReview,
    },
    ...(openUsbExport
      ? [
          {
            id: 'export-usb',
            group: 'library' as const,
            title: tr('commands.exportUsb'),
            hint: hintFor('export-usb'),
            enabled: true,
            run: openUsbExport,
          },
        ]
      : []),
    ...(openLostFiles
      ? [
          {
            id: 'lost-files',
            group: 'library' as const,
            title: tr('lostFiles.menu'),
            hint: hintFor('lost-files'),
            enabled: true,
            run: openLostFiles,
          },
        ]
      : []),
    ...(openSessionWizard
      ? [
          {
            id: 'new-session',
            group: 'library' as const,
            title: tr('commands.newSession'),
            hint: hintFor('new-session'),
            enabled: true,
            run: openSessionWizard,
          },
        ]
      : []),
    ...(autoMarkSelected
      ? [
          {
            id: 'cues-auto-mark-selected',
            group: 'library' as const,
            title: tr('editor.cues.auto.selected'),
            hint: hintFor('cues-auto-mark-selected'),
            enabled: true,
            run: autoMarkSelected,
          },
        ]
      : []),
    {
      id: 'cues-open-full',
      group: 'library' as const,
      title: tr('commands.cuesOpenFull'),
      hint: hintFor('cues-open-full'),
      enabled: openCuesFull !== undefined,
      run: () => openCuesFull?.(),
    },
    ...(cueSaveAll
      ? [
          {
            id: 'cues-save-all',
            group: 'library' as const,
            title: cueSaveAll.label,
            hint: hintFor('cues-save-all'),
            enabled: !cueSaveAll.saving,
            run: cueSaveAll.run,
          },
        ]
      : []),
    ...(cueClearAll
      ? [
          {
            id: 'cues-clear-all',
            group: 'library' as const,
            title: tr('editor.cues.clearAll'),
            hint: hintFor('cues-clear-all'),
            enabled: cueClearAll.enabled,
            run: cueClearAll.run,
          },
        ]
      : []),
    ...(newPlaylist
      ? [
          {
            id: 'new-playlist',
            group: 'library' as const,
            title: tr('commands.newPlaylist', { name: tr(`sources.${newPlaylist.source}`) }),
            hint: hintFor('new-playlist'),
            enabled: true,
            run: () => newPlaylist.run(),
          },
        ]
      : []),
    {
      id: 'find-replace',
      group: 'tags',
      title: tr('commands.findReplace'),
      hint: hintFor('find-replace'),
      enabled: tracks.length > 0,
      run: openFindReplace,
    },
    {
      id: 'select-all',
      group: 'library',
      title: tr('commands.selectAll'),
      hint: hintFor('select-all'),
      enabled: tracks.length > 0,
      run: selectAll,
    },
    {
      id: 'move-up',
      group: 'library',
      title: tr('commands.moveUp'),
      hint: hintFor('move-up'),
      enabled: moveRows !== null && selectedTracksCount > 0,
      run: () => moveRows?.(-1),
    },
    {
      id: 'move-down',
      group: 'library',
      title: tr('commands.moveDown'),
      hint: hintFor('move-down'),
      enabled: moveRows !== null && selectedTracksCount > 0,
      run: () => moveRows?.(1),
    },
    {
      id: 'move-to',
      group: 'library',
      title: tr('commands.moveTo'),
      keywords: tr('commands.moveToKeywords'),
      enabled: openMoveTo !== null && selectedTracksCount > 0,
      run: () => openMoveTo?.(),
    },
    {
      id: 'fill-all',
      group: 'tags',
      title: tr('commands.fillAll'),
      hint: hintFor('fill-all'),
      enabled: tracks.length > 0,
      run: askFillAll,
    },
    {
      // Fills tags from the file name for the current selection — the Editor's Tag button.
      id: 'derive-tags',
      group: 'tags',
      title: tr('commands.deriveTags'),
      hint: hintFor('derive-tags'),
      enabled: !!selected,
      off: needsTrack,
      run: deriveTags,
    },
    {
      id: 'fill-measured',
      group: 'tags',
      title: tr('commands.fillMeasured'),
      enabled: !!selected,
      off: needsTrack,
      run: fillMeasured,
    },
    {
      // Writes the bulk scope's list order into the track numbers (1..N) — for albums
      // with no Discogs release to take positions from. Needs at least two tracks in
      // scope: numbering a single row has no order to express.
      id: 'number-tracks',
      group: 'tags',
      title: tr('commands.numberTracks'),
      hint: hintFor('number-tracks'),
      enabled: bulkTracks.length > 1,
      run: numberTracks,
    },
    {
      // Drops the leading track number from the bulk scope's titles ("1. Shake It",
      // "A1 - Deep Cut"). Opens a preview rather than applying blind: it rewrites a
      // whole scope, and the numbering it strips is not always obvious at a glance.
      id: 'strip-numbering',
      group: 'tags',
      title: tr('commands.stripNumbering'),
      hint: hintFor('strip-numbering'),
      enabled: bulkTracks.length > 0,
      run: openStripNumbering,
    },
    {
      // Rewrites the selection's titles from the settings' title format — the bulk twin
      // of the title field's ⋯ menu row. Needs a configured format and a selection.
      id: 'apply-title-format',
      group: 'tags',
      title: tr('commands.applyTitleFormat'),
      hint: hintFor('apply-title-format'),
      enabled: !!selected && titleFormatSet,
      off: needsTrack ?? tr('commands.off.titleFormat'),
      run: applyTitleFormat,
    },
    {
      // Empties every metadata field on the current selection — the Editor's Eraser button.
      id: 'clear-meta',
      group: 'tags',
      title: tr('commands.clearMeta'),
      hint: hintFor('clear-meta'),
      enabled: !!selected,
      off: needsTrack,
      run: clearMeta,
    },
    {
      // Rolls back the last batch tag operation — the escape hatch for a mistaken
      // fill-all, find & replace, clear, paste or derive.
      id: 'undo-meta',
      group: 'tags',
      title: tr('commands.undoMeta'),
      hint: hintFor('undo-meta'),
      enabled: canUndoMeta(),
      run: undoMeta,
    },
    {
      id: 'redo-meta',
      group: 'tags',
      title: tr('commands.redoMeta'),
      hint: hintFor('redo-meta'),
      enabled: canRedoMeta(),
      run: redoMeta,
    },
    {
      id: 'prev',
      group: 'navigate',
      title: tr('commands.prev'),
      hint: hintFor('prev'),
      enabled: visibleTracks.length > 0,
      run: () => moveSelection(-1),
    },
    {
      id: 'next',
      group: 'navigate',
      title: tr('commands.next'),
      hint: hintFor('next'),
      enabled: visibleTracks.length > 0,
      run: () => moveSelection(1),
    },
    {
      id: 'prev-in-field',
      group: 'navigate',
      title: tr('commands.prevInField'),
      hint: hintFor('prev-in-field'),
      enabled: visibleTracks.length > 0,
      run: () => stepTrackInField(-1),
    },
    {
      id: 'next-in-field',
      group: 'navigate',
      title: tr('commands.nextInField'),
      hint: hintFor('next-in-field'),
      enabled: visibleTracks.length > 0,
      run: () => stepTrackInField(1),
    },
    {
      // Home/End/PageUp/PageDown are fixed aliases (not in the rebind UI), so their hints
      // are the literal key glyphs rather than a binding looked up from the keymap.
      id: 'list-top',
      group: 'navigate',
      title: tr('commands.listTop'),
      hint: '↖',
      enabled: visibleTracks.length > 0,
      run: () => jumpSelection('first'),
    },
    {
      id: 'list-bottom',
      group: 'navigate',
      title: tr('commands.listBottom'),
      hint: '↘',
      enabled: visibleTracks.length > 0,
      run: () => jumpSelection('last'),
    },
    {
      id: 'list-page-up',
      group: 'navigate',
      title: tr('commands.listPageUp'),
      hint: '⇞',
      enabled: visibleTracks.length > 0,
      run: () => pageSelection(-1),
    },
    {
      id: 'list-page-down',
      group: 'navigate',
      title: tr('commands.listPageDown'),
      hint: '⇟',
      enabled: visibleTracks.length > 0,
      run: () => pageSelection(1),
    },
    {
      id: 'play',
      group: 'playback',
      title: tr('commands.play'),
      hint: hintFor('play'),
      enabled: !!selected,
      off: needsTrack,
      run: togglePlay,
    },
    {
      id: 'seek-back',
      group: 'playback',
      title: tr('commands.seekBack'),
      hint: hintFor('seek-back'),
      enabled: playerVisible,
      run: () => seek(-SEEK_STEP_SECONDS),
    },
    {
      id: 'seek-forward',
      group: 'playback',
      title: tr('commands.seekForward'),
      hint: hintFor('seek-forward'),
      enabled: playerVisible,
      run: () => seek(SEEK_STEP_SECONDS),
    },
    {
      id: 'search',
      group: 'library',
      title: tr('commands.search'),
      hint: hintFor('search'),
      enabled: tracks.length > 0,
      run: () => trackSearchRef.current?.focus(),
    },
    {
      // Jump focus to the track list (the selected row).
      id: 'focus-list',
      group: 'navigate',
      title: tr('commands.focusList'),
      hint: hintFor('focus-list'),
      enabled: visibleTracks.length > 0,
      run: focusList,
    },
    {
      // Jump focus to the Discogs matches column (first result, else the search box).
      id: 'focus-matches',
      group: 'navigate',
      title: tr('commands.focusMatches'),
      hint: hintFor('focus-matches'),
      enabled: !!selected,
      off: needsTrack,
      run: focusMatches,
    },
    {
      // Jump focus to the editor column (the first metadata field).
      id: 'focus-editor',
      group: 'navigate',
      title: tr('commands.focusEditor'),
      hint: hintFor('focus-editor'),
      enabled: !!selected,
      off: needsTrack,
      run: focusEditor,
    },
    {
      // Jump focus one column to the left / right of wherever it is now.
      // Always enabled: the global handler calls preventDefault before checking `enabled`,
      // so a disabled command here would just eat the keypress — and these two no longer
      // have macOS's native start/end-of-line binding to fall back on.
      id: 'focus-column-prev',
      group: 'navigate',
      title: tr('commands.focusColumnPrev'),
      hint: hintFor('focus-column-prev'),
      enabled: true,
      run: () => focusColumn(-1),
    },
    {
      id: 'focus-column-next',
      group: 'navigate',
      title: tr('commands.focusColumnNext'),
      hint: hintFor('focus-column-next'),
      enabled: true,
      run: () => focusColumn(1),
    },
    {
      id: 'focus-region-prev',
      group: 'navigate',
      title: tr('commands.focusRegionPrev'),
      hint: hintFor('focus-region-prev'),
      enabled: true,
      run: () => focusRegion(-1),
    },
    {
      id: 'focus-region-next',
      group: 'navigate',
      title: tr('commands.focusRegionNext'),
      hint: hintFor('focus-region-next'),
      enabled: true,
      run: () => focusRegion(1),
    },
    ...(sources.length > 0
      ? [
          { id: 'tracks', name: tr('sources.workingList'), source: null },
          ...sources.map((s) => ({ id: s, name: tr(`sources.${s}`), source: s })),
        ].map(({ id, name, source }) => ({
          id: `source-${id}`,
          group: 'navigate' as const,
          title: tr('commands.goToSource', { name }),
          hint: hintFor(`source-${id}`),
          enabled: true,
          run: () => selectSource(source),
        }))
      : []),
    {
      id: 'process-current',
      group: 'convert',
      title: editorConvertLabelRef.current || tr('commands.processCurrent'),
      hint: hintFor('process-current'),
      // Over several picked tracks ⌘⏎ converts the selection, the same batch the footer
      // button names, rather than the one open track (the user's call, 06/11).
      enabled: selectedTracksCount > 1 ? canProcessAll : canProcessSelected,
      run: () => {
        if (selectedTracksCount > 1) {
          askConvertAll(
            convertTracks,
            editorFormatRef.current ?? undefined,
            editorNormalizeRef.current ?? undefined,
            editorDestinationPickRef.current ?? undefined,
            editorDeclickRef.current ?? undefined,
          )
          return
        }
        if (!selected) return
        // The body updates or replaces the library copy, so ⌘⏎ does the same; a plain convert
        // would add a second copy beside the one the body names.
        if (editorLibraryRunRef.current) {
          editorLibraryRunRef.current(() => moveSelection(1))
          return
        }
        // Convert-and-advance: the conversion runs in the background, so move straight to
        // the next track — ⌘⏎ ⌘⏎ … works through the crate without a manual step between.
        // The advance rides onStarted so an in-place overwrite confirms first: a cancelled
        // dialog leaves the selection put, and a confirmed one advances as it fires.
        processOne(
          selected.id,
          editorFormatRef.current ?? undefined,
          editorNormalizeRef.current ?? undefined,
          undefined,
          editorDeclickRef.current ?? undefined,
          () => moveSelection(1),
        )
      },
    },
    // A library track has no Edit the original, so it is not among its commands.
    ...(editedTracks.length > 0 && editedTracks.every(isLibraryRow)
      ? []
      : [
          {
            id: 'convert-edit-original',
            group: 'convert' as const,
            title: tr('commands.convertEditOriginal'),
            hint: hintFor('convert-edit-original'),
            enabled: canProcessSelected && selectedTracksCount <= 1,
            run: () => {
              if (!selected) return
              processOne(
                selected.id,
                editorFormatRef.current ?? undefined,
                editorNormalizeRef.current ?? undefined,
                'overwrite',
                editorDeclickRef.current ?? undefined,
              )
            },
          },
        ]),
    {
      // Toggles the batch: starts a convert-all, or cancels the one running — same
      // flip as the sweep commands, so a misfired run can be stopped from the palette
      // that started it (queued tracks bail; in-flight conversions finish).
      id: 'process-all',
      group: 'convert',
      title: tr('commands.processAll'),
      hint: hintFor('process-all'),
      enabled: batching ? true : canProcessAll,
      run: () => {
        if (batching) cancelBatch()
        else {
          // Replace in library is a pick of the menu that showed it, the open track's or the
          // selection's the editor shows. Over the whole list no row on screen says Replace,
          // so there it counts as no pick and the library rows are copied.
          const pick = editorDestinationPickRef.current ?? undefined
          const listWide =
            selectedTracksCount <= 1 && convertTracks.some((t) => t.id !== selected?.id)
          // Over the open track alone it is the body's run: one that acts on another program's
          // copy hides the destinations, and a Replace in library left behind would run unseen.
          const openAlone = convertTracks.length === 1 && convertTracks[0].id === selected?.id
          if (openAlone && editorLibraryRunRef.current) {
            editorLibraryRunRef.current()
            return
          }
          askConvertAll(
            convertTracks,
            editorFormatRef.current ?? undefined,
            editorNormalizeRef.current ?? undefined,
            listWide && pick === 'library' ? undefined : pick,
            editorDeclickRef.current ?? undefined,
          )
        }
      },
    },
    {
      // Toggles the quality sweep: starts it, or cancels a running one — the same button
      // the toolbar shows, off when that one is: once the rows it takes are all analyzed.
      id: 'analyze-quality',
      group: 'library',
      title: tr('commands.analyzeQuality'),
      hint: hintFor('analyze-quality'),
      enabled: analysis ? true : !allAnalyzed,
      run: () => {
        if (analysis) cancelAnalysis()
        else analyzeAllQuality()
      },
    },
    {
      // The payoff of the quality sweep: move every flagged rip to the Trash in one
      // step, instead of right-clicking each row. Scoped to the visible set, so a filter narrows
      // what it deletes; disabled when nothing visible is flagged, so it never fires on an empty set.
      id: 'trash-suspects',
      group: 'library',
      title: tr('commands.trashSuspects'),
      hint: hintFor('trash-suspects'),
      enabled: suspectTracks(visibleTracks).length > 0,
      run: askTrashSuspects,
    },
    {
      // Sends the selection's files to the OS Trash — the same flow as the
      // context menu's "Move to Trash", surfaced where the keyboard can reach it.
      id: 'trash-selected',
      group: 'library',
      title: tr('commands.trashSelected'),
      hint: hintFor('trash-selected'),
      enabled: selectedTracksCount > 0 || !!selected,
      hidden: musicTab,
      run: askTrashSelected,
    },
    {
      // Toggles the auto-match sweep. Needs sources that can run (autoMatchAvailable) and at
      // least one unmatched visible track, mirroring the toolbar button's disabled rule. Matches the visible rows
      // so an active filter narrows the sweep to what's shown.
      id: 'auto-match',
      group: 'tags',
      title: tr('commands.autoMatch'),
      hint: hintFor('auto-match'),
      enabled: matching ? true : !!settings && autoMatchAvailable(settings) && autoMatchable > 0,
      run: () => {
        if (matching) cancelAutoMatch()
        else enqueueAutoMatch(bulkTracks)
      },
    },
    {
      // Applies the review-tier suggestion the sweep flagged on the selected track, straight
      // from the list — the keyboard-first alternative to opening the editor and clicking it.
      // Enabled only while the selection actually carries a pending suggestion.
      id: 'accept-review',
      group: 'tags',
      title: tr('commands.acceptReview'),
      hint: hintFor('accept-review'),
      enabled: !!selected?.reviewMatch,
      run: acceptReview,
    },
    {
      id: 'export',
      group: 'convert',
      title: tr('commands.export'),
      hint: hintFor('export'),
      enabled: bulkTracks.length > 0,
      run: openExport,
    },
    {
      // The converted file when there is one, else the file the user imported: before a
      // conversion there is still something on disk to show, and a ⌘R that silently does
      // nothing reads as a broken key rather than as "convert it first".
      id: 'reveal',
      group: 'library',
      title: tr(platform === 'win32' ? 'commands.revealWin' : 'commands.reveal'),
      hint: hintFor('reveal'),
      enabled: !!(selected?.outputPath ?? selected?.inputPath),
      run: () => {
        const path = selected?.outputPath ?? selected?.inputPath
        if (path) reveal(path)
      },
    },
    {
      id: 'info',
      group: 'library',
      title: tr('commands.info'),
      hint: hintFor('info'),
      enabled: !!selected,
      off: needsTrack,
      run: () => selected && openInfo(selected),
    },
    {
      id: 'track-backup',
      group: 'library',
      title: tr('commands.trackBackup'),
      hint: hintFor('track-backup'),
      enabled: !!selected && hasBackup(selected),
      off: needsTrack ?? tr('commands.off.noBackup'),
      run: () => selected && openTrackBackup(selected),
    },
    {
      // Builds the output name from a pattern. Only one track has a File name section
      // (multi-select hides it), so the command follows the same single-track rule.
      id: 'rename',
      group: 'convert',
      title: tr('commands.rename'),
      keywords: tr('commands.renameKeywords'),
      hint: hintFor('rename'),
      enabled: !!selected && selectedTracksCount <= 1,
      off: needsTrack ?? tr('commands.off.oneTrack'),
      run: openRename,
    },
    {
      // Rebuilds file names from the Settings pattern over the whole selection — the
      // bulk twin of the File name section's Regenerate button, which multi-select
      // hides.
      id: 'regenerate-names',
      group: 'convert',
      title: tr('commands.regenerateNames'),
      keywords: tr('commands.renameKeywords'),
      hint: hintFor('regenerate-names'),
      enabled: !!selected,
      off: needsTrack,
      run: regenerateNames,
    },
    {
      // The bulk twin of the trim section's scissors markers: detects and stages
      // each selected track's silence trim in one press. Detection only suggests —
      // what converts is exactly what this stages, visible and resettable per track.
      id: 'trim-detected',
      group: 'convert',
      title: tr('commands.trimDetected'),
      hint: hintFor('trim-detected'),
      enabled: !!selected,
      off: needsTrack,
      run: trimDetected,
    },
    {
      id: 'split-side',
      group: 'convert',
      title: tr('trackList.context.splitSide'),
      keywords: tr('commands.splitSideKeywords'),
      hint: hintFor('split-side'),
      enabled: !!openSplitSide && canSplitSide(selected, selectedTracksCount),
      off: !openSplitSide
        ? undefined
        : (needsTrack ??
          tr(selectedTracksCount > 1 ? 'commands.off.oneTrack' : 'commands.off.lossless')),
      run: () => openSplitSide?.(),
    },
    ...(platform === 'darwin' && !(selected && neverToMusic([selected]))
      ? [
          {
            id: 'add-apple-music',
            group: 'convert' as const,
            title: tr('commands.addAppleMusic'),
            hint: hintFor('add-apple-music'),
            enabled:
              !!selected &&
              canAddToAppleMusic(
                selected,
                platform,
                resolveJobFormat(
                  settings?.outputFormat ?? 'aiff',
                  selected.inputPath,
                  'aiff',
                  settings?.keepMp3Sources ?? false,
                  isLibraryTrack(selected),
                  false,
                  codecOf?.(selected.inputPath),
                ),
              ),
            run: () => selected && addTrackToAppleMusic(selected.id),
          },
        ]
      : []),
    {
      id: 'remove',
      group: 'library',
      title: musicTab ? tr('trackList.context.delete') : (removeLabel ?? tr('commands.remove')),
      hint: hintFor('remove'),
      // A search can hide selected tracks, and remove leaves those out: a row the DJ cannot
      // see may be in a DJ playlist that has no undo. With all of them hidden, ⌘⌫ waits.
      enabled: !selectionHidden && (musicTab ? selectedTracksCount > 0 || !!selected : !!selected),
      run: () => {
        if (musicTab) askTrashSelected()
        else if (selected) removeTrack(selected.id)
      },
    },
    {
      id: 'remove-all',
      group: 'library',
      title: tr('commands.clearAll'),
      enabled: visibleTracks.length > 0,
      run: askClearAll,
    },
    {
      id: 'reopen-last-session',
      group: 'library',
      title: tr('commands.reopenLastSession'),
      enabled: canReopenLastSession(),
      run: reopenLastSession,
    },
    ...(platform === 'darwin' || platform === 'win32'
      ? [
          {
            id: 'recorder',
            group: 'library' as const,
            title: tr('commands.recorder'),
            keywords: tr('commands.recorderKeywords'),
            enabled: true,
            run: openRecorder,
          },
        ]
      : []),
    {
      id: 'vinyl-label',
      group: 'library',
      title: tr('commands.vinylLabel'),
      keywords: tr('commands.vinylLabelKeywords'),
      enabled: true,
      run: openVinylLabel,
    },
    {
      id: 'settings',
      group: 'app',
      title: tr('commands.settings'),
      hint: hintFor('settings'),
      enabled: true,
      run: () => openSettings(),
    },
    {
      id: 'shortcuts',
      group: 'app',
      title: tr('commands.shortcuts'),
      hint: hintFor('shortcuts'),
      enabled: true,
      run: () => openSettings('shortcuts'),
    },
    {
      id: 'stats',
      group: 'app',
      title: tr('commands.stats'),
      hint: hintFor('stats'),
      enabled: true,
      run: () => openSettings('stats'),
    },
    {
      id: 'activity',
      group: 'app',
      title: tr('commands.activity'),
      hint: hintFor('activity'),
      enabled: true,
      run: openActivity,
    },
    {
      id: 'backups',
      group: 'app',
      title: tr('commands.backups'),
      hint: hintFor('backups'),
      enabled: true,
      run: openBackups,
    },
    {
      // Flips the UI between the two shipped locales. Not persisted on purpose: the app
      // re-detects the language from the OS on every launch, so this is a per-session
      // override for trying the other translation.
      id: 'toggle-language',
      group: 'app',
      title: tr('commands.toggleLanguage'),
      hint: hintFor('toggle-language'),
      enabled: true,
      run: toggleLanguage,
    },
    {
      // Rotates system → light → dark. Persisted, unlike the language toggle: the theme is
      // a real preference, and this is the palette twin of the Settings segmented control.
      id: 'toggle-theme',
      group: 'app',
      title: tr('commands.toggleTheme'),
      hint: hintFor('toggle-theme'),
      enabled: true,
      run: toggleTheme,
    },
    {
      id: 'toggle-list-waves',
      group: 'app',
      title: tr('commands.toggleListWaves'),
      hint: hintFor('toggle-list-waves'),
      enabled: true,
      run: toggleListWaves,
    },
    {
      id: 'toggle-stacked-waves',
      group: 'app',
      title: tr('commands.toggleStackedWaves'),
      hint: hintFor('toggle-stacked-waves'),
      enabled: true,
      run: toggleStackedWaves,
    },
    {
      id: 'toggle-list-positions',
      group: 'app',
      title: tr('commands.toggleListPositions'),
      hint: hintFor('toggle-list-positions'),
      enabled: true,
      run: toggleListPositions,
    },
    {
      id: 'toggle-rail-names',
      group: 'app',
      title: tr('commands.toggleRailNames'),
      hint: hintFor('toggle-rail-names'),
      enabled: true,
      run: toggleRailNames,
    },
    {
      id: 'toggle-sidebar',
      group: 'app',
      title: tr('commands.toggleSidebar'),
      hint: hintFor('toggle-sidebar'),
      enabled: true,
      run: toggleSidebar,
    },
    {
      id: 'toggle-player',
      group: 'app',
      title: tr('commands.togglePlayer'),
      hint: hintFor('toggle-player'),
      enabled: togglePlayer !== null,
      run: () => togglePlayer?.(),
    },
    ...(playerPick
      ? [
          {
            id: 'player-load-a',
            group: 'playback' as const,
            title: tr('commands.playerLoadA'),
            hint: hintFor('player-load-a'),
            enabled: playerPick.takes,
            run: () => playerPick.load('a'),
          },
          {
            id: 'player-load-b',
            group: 'playback' as const,
            title: tr('commands.playerLoadB'),
            hint: hintFor('player-load-b'),
            enabled: playerPick.takes,
            run: () => playerPick.load('b'),
          },
          {
            id: 'player-edit',
            group: 'playback' as const,
            title: tr('commands.playerEdit'),
            hint: hintFor('player-edit'),
            enabled: true,
            run: playerPick.edit,
          },
        ]
      : []),
    {
      id: 'help',
      group: 'app',
      title: tr('commands.help'),
      enabled: true,
      run: openHelp,
    },
    {
      id: 'onboarding',
      group: 'app',
      title: tr('commands.onboarding'),
      enabled: true,
      run: openOnboarding,
    },
    {
      id: 'feedback',
      group: 'app',
      title: tr('commands.feedback'),
      enabled: true,
      run: () => openFeedback(),
    },
    {
      id: 'guide',
      group: 'app',
      title: tr('commands.guide'),
      enabled: true,
      run: () => window.open(guideUrl(i18n.language)),
    },
    {
      id: 'donate',
      group: 'app',
      title: tr('commands.donate'),
      enabled: true,
      run: () => window.open(DONATE_URL),
    },
    {
      id: 'website',
      group: 'app',
      title: tr('commands.website'),
      enabled: true,
      run: () => window.open('https://getsurco.app/'),
    },
    {
      // A little joy on demand: the same corner-to-centre burst the donate nudge fires.
      id: 'confetti',
      group: 'app',
      title: tr('commands.confetti'),
      enabled: true,
      run: fireConfetti,
    },
  ]
}
