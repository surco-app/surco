import type { TFunction } from 'i18next'
import type React from 'react'
import type { DjProgram } from '../../../shared/djProgram'
import type { PlaylistSource, Settings, SourceNode } from '../../../shared/types'
import type { useColumnLayout } from '../hooks/useColumnLayout'
import type { useCopies } from '../hooks/useCopies'
import type { SourceBrowser } from '../hooks/useSourceBrowser'
import { railWidth } from '../lib/columnLayout'
import { railAlert } from '../lib/copiesView'
import type { CopiesOpening } from '../lib/overlayLayers'
import type { Selection } from '../lib/selection'
import type { ProgramEdits } from '../lib/sourcePrograms'
import { Rail, RailBackups, RailSource, RailTracks } from './rail/Rail'
import { type PrepareNode, SourceTree } from './SourceTree'

const SIDEBAR_PEEK_DELAY_MS = 150
const PEEK_TREE_WIDTH = 240

export function SidebarPanel({
  showSidebar,
  sidebarPeek,
  setSidebarPeek,
  peekTimer,
  dragging,
  browser,
  toggleSidebar,
  showRailNames,
  toggleRailNames,
  setCopiesOpen,
  closeReview,
  selectSource,
  saveSettings,
  hiddenSources,
  copiesOpen,
  libraryCopies,
  openCopies,
  columns,
  tr,
  runningNote,
  programRunning,
  selectTreePlaylist,
  editableSource,
  treeEdit,
  prepare,
  smart,
  fixed,
  treeUsbProgram,
  exportTreeToUsb,
  newPlaylistRef,
  missingFiles,
  hideToReview,
  copyTracklist,
  takeTo,
  onLostFiles,
  takeTargets,
  player,
}: {
  showSidebar: boolean
  sidebarPeek: boolean
  setSidebarPeek: React.Dispatch<React.SetStateAction<boolean>>
  peekTimer: React.RefObject<ReturnType<typeof setTimeout> | undefined>
  dragging: boolean
  browser: SourceBrowser
  toggleSidebar: () => void
  showRailNames: boolean
  toggleRailNames: () => void
  setCopiesOpen: React.Dispatch<React.SetStateAction<CopiesOpening | null>>
  closeReview: () => void
  selectSource: (next: PlaylistSource | null) => Selection
  saveSettings: (patch: Partial<Settings>) => void
  hiddenSources: PlaylistSource[]
  copiesOpen: CopiesOpening | null
  libraryCopies: ReturnType<typeof useCopies>
  openCopies: (openMusic: boolean, query: string) => void
  columns: ReturnType<typeof useColumnLayout>
  tr: TFunction
  runningNote: ProgramEdits['runningNote']
  programRunning: boolean
  selectTreePlaylist: (node: SourceNode, folders: string[]) => void
  editableSource: ProgramEdits['editableSource']
  treeEdit: NonNullable<React.ComponentProps<typeof SourceTree>['edit']>
  prepare: PrepareNode | undefined
  smart: React.ComponentProps<typeof SourceTree>['smart']
  fixed: React.ComponentProps<typeof SourceTree>['fixed']
  treeUsbProgram: ProgramEdits['treeUsbProgram']
  exportTreeToUsb: () => void
  newPlaylistRef: React.ComponentProps<typeof SourceTree>['newPlaylistRef']
  missingFiles: Record<string, number>
  hideToReview: () => void
  copyTracklist: (node: SourceNode) => void
  onLostFiles?: () => void
  takeTo: (node: SourceNode, to: DjProgram) => void
  takeTargets: readonly DjProgram[]
  // Only in the player: the programs whose libraries the decks can play.
  player?: {
    programs: DjProgram[]
  }
}): React.JSX.Element {
  const pick = (next: PlaylistSource | null): void => {
    setCopiesOpen(null)
    closeReview()
    selectSource(next)
  }
  return (
    <>
      {!showSidebar && !sidebarPeek && (
        <div
          data-testid="sidebar-edge"
          aria-hidden="true"
          onPointerEnter={() => {
            peekTimer.current = setTimeout(() => setSidebarPeek(true), SIDEBAR_PEEK_DELAY_MS)
          }}
          onPointerLeave={() => clearTimeout(peekTimer.current)}
          className="absolute inset-y-0 left-0 z-30 w-2"
        />
      )}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the rail and tree inside take the keys, this only closes the overlay */}
      <div
        data-testid={showSidebar ? undefined : 'sidebar-peek'}
        data-open={(!showSidebar && sidebarPeek) || undefined}
        inert={!showSidebar && !sidebarPeek}
        onPointerLeave={showSidebar ? undefined : () => setSidebarPeek(false)}
        onKeyDown={
          showSidebar
            ? undefined
            : (e) => {
                if (e.key !== 'Escape') return
                e.stopPropagation()
                setSidebarPeek(false)
              }
        }
        className={
          showSidebar
            ? 'contents'
            : 'sidebar-peek absolute inset-y-0 left-0 z-30 flex bg-[var(--color-ink)]'
        }
      >
        {/* A source this machine lacks is not drawn at all, the same rule the Apple Music
          destination follows off macOS, but the rail always is, because Copias always has the
          music files to show. */}
        <Rail
          sidebarShown={showSidebar}
          onToggleSidebar={() => {
            setSidebarPeek(false)
            toggleSidebar()
          }}
          // Under the decks the rail is as short as the list: names would not fit
          // the programs. It keeps Lista's width, so the tree and the list beside it
          // do not move when the decks come and go.
          width={railWidth({ names: showRailNames })}
          showNames={showRailNames && !player}
          onToggleNames={player ? undefined : toggleRailNames}
          onHide={(hidden) => {
            if (browser.source === hidden) pick(null)
            saveSettings({
              hiddenSources: [...hiddenSources, hidden],
            })
          }}
        >
          {/* Tracks and Music have no grid or cues for a deck, and Copias is a screen of its own:
            under the decks the rail offers only the DJ programs. */}
          {!player && (
            <RailTracks
              on={copiesOpen === null && browser.source === null}
              onPick={() => pick(null)}
              dropOver={dragging && browser.source !== null}
            />
          )}
          {(player?.programs ?? browser.sources).map((s) => (
            <RailSource
              key={s}
              source={s}
              on={copiesOpen === null && browser.source === s}
              onPick={() => pick(s)}
            />
          ))}
          {!player && (
            <RailBackups
              active={copiesOpen !== null}
              alert={railAlert(libraryCopies.programs)}
              onOpen={() => {
                setSidebarPeek(false)
                if (!copiesOpen) openCopies(false, '')
              }}
            />
          )}
        </Rail>
        {!copiesOpen && browser.source && (
          <SourceTree
            key={browser.source}
            width={showSidebar ? columns.widths.tree : PEEK_TREE_WIDTH}
            title={tr(`sources.${browser.source}`)}
            source={browser.source}
            nodes={browser.tree}
            failed={browser.treeFailed}
            missing={browser.libraryMissing}
            notice={runningNote && programRunning ? tr(runningNote.key) : undefined}
            selectedId={browser.playlist?.id ?? null}
            onSelect={selectTreePlaylist}
            edit={editableSource ? treeEdit : undefined}
            prepare={prepare}
            smart={smart}
            fixed={fixed}
            onExportUsb={treeUsbProgram ? exportTreeToUsb : undefined}
            newPlaylistRef={newPlaylistRef}
            missingFiles={missingFiles}
            onHideToReview={hideToReview}
            onCopyTracklist={copyTracklist}
            onTakeTo={takeTo}
            onLostFiles={onLostFiles}
            takeTargets={takeTargets}
            compactSearch={!!player}
          />
        )}
      </div>
    </>
  )
}
