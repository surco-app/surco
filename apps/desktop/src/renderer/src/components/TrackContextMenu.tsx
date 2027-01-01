import type React from 'react'
import { Fragment, isValidElement, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { DjProgram } from '../../../shared/djProgram'
import { isLosslessFile } from '../../../shared/sideCuts'
import type { SourceNode } from '../../../shared/types'
import { MENU_SURFACE } from '../lib/floatSurface'
import { lastInputWasKeyboard } from '../lib/inputModality'
import { ignoreDisabledClick, menuItems, menuStep } from '../lib/menuStep'
import { isWindows } from '../lib/platform'
import { LIBRARY_NAME } from '../lib/reviewLibraries'
import { isSeparatorPlaylist } from '../lib/separatorPlaylist'
import { INLINE_WEB_SEARCHES, type WebSearchTarget, webSearchSite } from '../lib/webSearch'
import type { TrackItem } from '../types'

// What the menu offers for the open rekordbox crate. Present only while rekordbox is the
// source; openName is the playlist on screen, null when the list is not one.
export interface TrackPlaylistMenu {
  // folderIds tells two folders with one name apart; without it the names do.
  targets: { node: SourceNode; folders: string[]; folderIds?: string[] }[]
  openName: string | null
  canInsertSeparator: boolean
  onAddTo: (node: SourceNode) => void
  // Asks which track of the playlist they go behind. Only where the program lets rows be moved.
  onAddAt?: (node: SourceNode) => void
  // Only where the program lets its rows be moved. `blocked` says why this list cannot be
  // reordered as it is shown.
  move?: { onPick: () => void; blocked?: string }
  // Only where the program's writer takes a separator at all.
  onInsertSeparator?: () => void
  // Only for a row with a separator right above it.
  onRemoveSeparatorAbove?: () => void
  // Absent where a row taken out would come back: one of Surco's smart lists, refilled by its
  // rules. The menu then takes the row out of the list on screen only.
  onRemove?: () => void
}

interface Props {
  track: TrackItem
  x: number
  y: number
  onClose: () => void
  // The row's double click: plays it, or stops it when it is the one playing.
  onPlay: (track: TrackItem) => void
  playing?: boolean
  // The editor's convert button, under the verb it shows, for the rows the menu acts on.
  convertLabel: React.ReactNode
  canConvert: boolean
  onConvert: () => void
  // Cuts a recorded side into its tracks.
  onSplitSide?: () => void
  onSearch: (id: string) => void
  // Google and the sources turned on in Settings, in the order the menu lists them.
  searchTargets: WebSearchTarget[]
  onSearchWeb: (track: TrackItem, target: WebSearchTarget) => void
  // Only for a track matched on Discogs: opens that release.
  onOpenDiscogs?: (track: TrackItem) => void
  onStartOver: (track: TrackItem) => void
  onStartSession?: (track: TrackItem) => void
  onMatch?: () => void
  onFindSimilar?: () => void
  // While the sound engine downloads: nothing to rank with yet, and nothing to ask.
  findSimilarDisabled?: boolean
  matchesBlock?: boolean
  onUnmatch?: () => void
  onReverseMatch?: () => void
  onLeaveMatch?: () => void
  onMergeMatch?: () => void
  removeLabel?: string
  multi?: boolean
  onCopyMeta: (track: TrackItem) => void
  onCopyPath: (track: TrackItem) => void
  onPasteMeta: (track: TrackItem) => void
  // Whether a track's metadata has been copied and is available to paste. False hides
  // the paste item so the menu never offers a no-op.
  canPasteMeta: boolean
  onRemove: (id: string) => void
  onTrash: (track: TrackItem) => void
  onInfo: (track: TrackItem) => void
  // Whether Surco keeps a backup of this track's file, and what opens it. The entry only
  // shows for a track that has one: the keyboard's way to the row's backup mark.
  hasBackup?: boolean
  onOpenBackup?: (track: TrackItem) => void
  playlist?: TrackPlaylistMenu
  // Only where the view has a DJ program. inside: the rows are the ones Prepare shows.
  prepare?: { inside: boolean; shortcut: string; onPick: () => void }
  // Llevar a: the other programs Surco reads here, for the rows the menu acts on.
  takeTo?: { targets: readonly DjProgram[]; onTake: (to: DjProgram) => void }
  // The Apple Music tab, where the row is its Music entry: one Delete takes it out of Music and
  // the DJ libraries with its file, so neither Remove from Surco nor the Trash is offered.
  musicTab?: boolean
  // Only in the player, whose rows keep no buttons: the row onto either deck, or to Lista
  // with the editor open, each item with its key. off says why the decks cannot take it.
  decks?: {
    onLoad: (deck: 'a' | 'b') => void
    onEdit: () => void
    off?: string
    keys: { a: string; b: string; edit: string }
  }
}

// Where the playlist submenu sits against its row: shifted up by top (px, never down) and
// on the side of the menu that has room. Measured from this resting place once it opens.
const SUBMENU_REST = { top: 0, side: 'right' as Side }
const EDGE = 8
const SUBMENU_CLOSE_DELAY_MS = 250
// A folder's playlists keep the gap from their list that the list keeps from the menu, and
// rise by a box's padding and border so the first playlist sits level with the folder.
const FOLDER_GAP = 4
const FOLDER_RISE = 5
type Side = 'right' | 'left'

const searchTestid = (target: WebSearchTarget): string =>
  target === 'google' ? 'track-menu-search-web' : `track-menu-search-web-${target}`

function MenuItem({
  label,
  testid,
  danger,
  disabled,
  hint,
  shortcut,
  wrap,
  expanded,
  onClick,
  onHover,
}: {
  label: React.ReactNode
  testid: string
  danger?: boolean
  disabled?: boolean
  // Why the item cannot be used, in words under it: a greyed item with no reason reads as
  // broken.
  hint?: string
  // The key that does the same, at the item's end as in a native menu.
  shortcut?: string
  wrap?: boolean
  // Only on an item that opens a submenu. While it is open the item stays lit, so the eye
  // can follow which row the box beside it belongs to once the pointer has moved into it.
  expanded?: boolean
  onClick: () => void
  onHover?: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      role="menuitem"
      // One Tab stop for the whole menu: the arrows move between items, Tab leaves.
      tabIndex={-1}
      data-testid={testid}
      aria-disabled={disabled || undefined}
      aria-haspopup={expanded === undefined ? undefined : 'menu'}
      aria-expanded={expanded}
      onClick={onClick}
      onPointerEnter={onHover}
      className={`block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-[var(--color-hover)] aria-expanded:bg-[var(--color-hover)] aria-disabled:opacity-40 aria-disabled:hover:bg-transparent ${
        danger ? 'text-danger' : 'text-fg'
      }`}
    >
      <span className="flex min-w-0 items-baseline gap-6">
        <span
          data-testid={`${testid}-label`}
          data-wrap={wrap ? 'true' : 'false'}
          className={`block min-w-0 flex-1 ${wrap ? 'break-words' : 'truncate'}`}
        >
          {label}
        </span>
        {shortcut && (
          <span data-testid={`${testid}-key`} className="shrink-0 text-xs text-fg-faint">
            {shortcut}
          </span>
        )}
      </span>
      {hint && <span className="block text-label text-fg-faint">{hint}</span>}
    </button>
  )
}

// The playlists of one folder, beside the folder's row. The list that row sits in scrolls,
// and a box inside a scrolling one is cut at its edge, so this one is fixed to the window:
// level with the row and clear of the list (not of the row, which a scrollbar makes
// narrower), measured once it opens and again whenever something scrolls under it. It
// keeps going the way the list opened, so that it does not land on the menu, and turns
// back only where that side has no room.
function FolderPanel({
  testid,
  label,
  prefer,
  onPointerEnter,
  children,
}: {
  testid: string
  label: string
  prefer: Side
  onPointerEnter: () => void
  children: (side: Side) => React.ReactNode
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState({ top: 0, left: 0, side: prefer })
  useLayoutEffect(() => {
    const measure = (): void => {
      const el = ref.current
      const row = el?.previousElementSibling
      const list = el?.parentElement?.closest('[data-playlist-list]')
      if (!el || !row || !list) return
      const anchor = row.getBoundingClientRect()
      const from = list.getBoundingClientRect()
      const rect = el.getBoundingClientRect()
      const height = Math.min(rect.height, window.innerHeight - 2 * EDGE)
      const right = from.right + FOLDER_GAP
      const left = from.left - FOLDER_GAP - rect.width
      const fitsRight = right + rect.width <= window.innerWidth - EDGE
      const fitsLeft = left >= EDGE
      const side: Side =
        prefer === 'right'
          ? fitsRight || !fitsLeft
            ? 'right'
            : 'left'
          : fitsLeft || !fitsRight
            ? 'left'
            : 'right'
      setPlace({
        top: Math.max(EDGE, Math.min(anchor.top - FOLDER_RISE, window.innerHeight - EDGE - height)),
        // Deep in a narrow window neither side has room: it stays whole inside the window
        // over the boxes before it, since a box past the edge cannot be scrolled back.
        left: Math.max(
          EDGE,
          Math.min(side === 'right' ? right : left, window.innerWidth - EDGE - rect.width),
        ),
        side,
      })
    }
    measure()
    window.addEventListener('scroll', measure, true)
    window.addEventListener('resize', measure)
    return () => {
      window.removeEventListener('scroll', measure, true)
      window.removeEventListener('resize', measure)
    }
  }, [prefer])
  return (
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      data-testid={testid}
      data-playlist-list
      onPointerEnter={onPointerEnter}
      style={{ top: place.top, left: place.left, maxHeight: window.innerHeight - 2 * EDGE }}
      className={`${MENU_SURFACE} fixed max-w-[320px] min-w-[220px] overflow-y-auto overscroll-contain`}
    >
      {children(place.side)}
    </div>
  )
}

// A submenu that closes with the keyboard focus inside it would leave the focus on nothing,
// and the menu deaf to the arrows and to Escape: the focus steps back to the row that
// opened it, the first item of the wrapper both share.
function keepFocusIn(wrapper: Element | null | undefined): void {
  if (wrapper?.contains(document.activeElement))
    wrapper.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
}

// One level of the playlist tree: the playlists that sit right here, and one row per folder
// that opens its own level beside it. Forty dated playlists of one folder in a single
// column, each repeating the folder's name, made the menu taller than the window.
function PlaylistItems({
  targets,
  depth,
  side,
  onPick,
}: {
  targets: TrackPlaylistMenu['targets']
  depth: number
  side: Side
  onPick: (node: SourceNode) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  // A playlist or folder left without a name is still a place to add to: it carries the
  // name the tree gives it instead of an empty row.
  const named = (name: string): string => (name.trim() === '' ? tr('sources.tree.unnamed') : name)
  const [open, setOpen] = useState<string | null>(null)
  const openRef = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const keep = (): void => clearTimeout(timer.current)
  // With a folder open, the pointer crosses the rows under it on its way to that folder's
  // playlists, so what it rests on takes over only after a beat. With none open there is
  // nothing to protect and the folder opens at once.
  const aim = (key: string | null): void => {
    keep()
    if (open === null) setOpen(key)
    else if (key !== open)
      timer.current = setTimeout(() => {
        keepFocusIn(openRef.current)
        setOpen(key)
      }, SUBMENU_CLOSE_DELAY_MS)
  }
  // Two folders can share a name under one parent, so a folder is told by its id where the
  // targets carry one.
  const keyAt = (t: TrackPlaylistMenu['targets'][number]): string =>
    (t.folderIds ?? t.folders)[depth]
  const seen = new Set<string>()
  return (
    <>
      {targets.map((target) => {
        const { node } = target
        const folder = target.folders[depth]
        if (folder === undefined && isSeparatorPlaylist(node))
          return (
            <hr
              key={node.id}
              data-testid={`track-menu-separator-${node.id}`}
              className="my-1 h-px border-0 bg-[var(--color-line)]"
            />
          )
        if (folder === undefined)
          return (
            <MenuItem
              key={node.id}
              testid={`track-menu-playlist-${node.id}`}
              label={named(node.name)}
              wrap
              onHover={() => aim(null)}
              onClick={() => onPick(node)}
            />
          )
        const key = keyAt(target)
        if (seen.has(key)) return null
        seen.add(key)
        const id = (target.folderIds ?? target.folders).slice(0, depth + 1).join('/')
        return (
          <div key={`folder-${id}`} ref={open === key ? openRef : undefined}>
            <MenuItem
              testid={`track-menu-folder-${id}`}
              label={`${named(folder)} ›`}
              wrap
              expanded={open === key}
              onHover={() => aim(key)}
              // Only ever opens: the pointer resting on the row has opened it already, and
              // a click that toggled would shut what the DJ was reaching for.
              onClick={() => {
                keep()
                setOpen(key)
              }}
            />
            {open === key && (
              <FolderPanel
                testid={`track-menu-folder-items-${id}`}
                label={named(folder)}
                prefer={side}
                onPointerEnter={keep}
              >
                {(childSide) => (
                  <PlaylistItems
                    targets={targets.filter(
                      (t) => t.folders[depth] !== undefined && keyAt(t) === key,
                    )}
                    depth={depth + 1}
                    side={childSide}
                    onPick={onPick}
                  />
                )}
              </FolderPanel>
            )}
          </div>
        )
      })}
    </>
  )
}

// Right-click menu for a track or a selection, in four groups: play and convert first, then
// the tag and playlist work, the file utilities, and the destructive actions last. Over a
// selection every item stays where it is and the ones that act on a single track grey out,
// so the menu reads the same whatever is picked. Reveal/open talk to the OS directly through
// window.api; the list-level actions (search, copy, remove, trash) are delegated to App so
// the trash flow can route through its confirm dialog and the copies can confirm with a
// toast. Labels switch on platform because the OS file manager and recycle location differ
// between macOS and Windows.
export function TrackContextMenu({
  track,
  x,
  y,
  onClose,
  onPlay,
  playing = false,
  convertLabel,
  canConvert,
  onConvert,
  onSplitSide,
  onSearch,
  searchTargets,
  onSearchWeb,
  onOpenDiscogs,
  onStartOver,
  onStartSession,
  onMatch,
  onFindSimilar,
  findSimilarDisabled = false,
  matchesBlock = false,
  onUnmatch,
  onReverseMatch,
  onLeaveMatch,
  onMergeMatch,
  removeLabel,
  multi = false,
  onCopyMeta,
  onCopyPath,
  onPasteMeta,
  canPasteMeta,
  onRemove,
  onTrash,
  onInfo,
  hasBackup = false,
  onOpenBackup,
  playlist,
  prepare,
  takeTo,
  musicTab,
  decks,
}: Props): React.JSX.Element {
  const { t: tr } = useTranslation()
  const rootRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x, y })
  const isWin = isWindows()
  const [openSub, setOpenSub] = useState<'addTo' | 'addAt' | 'takeTo' | 'searchOn' | null>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(closeTimer.current), [])
  const keepSub = (): void => clearTimeout(closeTimer.current)
  // Resting on the item and clicking it both come here, so neither undoes the other: the
  // pointer has opened the submenu by the time the click lands, and a click that toggled
  // shut it again.
  const hoverSub = (which: 'addTo' | 'addAt' | 'takeTo' | 'searchOn'): void => {
    keepSub()
    if (openSub !== which) setSub(SUBMENU_REST)
    setOpenSub(which)
  }
  const leaveSub = (): void => {
    keepSub()
    closeTimer.current = setTimeout(() => {
      keepFocusIn(subRef.current?.parentElement)
      setOpenSub(null)
    }, SUBMENU_CLOSE_DELAY_MS)
  }
  const subRef = useRef<HTMLDivElement>(null)
  const [sub, setSub] = useState(SUBMENU_REST)

  // Keep the menu fully on screen — flip it back inside the viewport once we know its size.
  useLayoutEffect(() => {
    const el = menuRef.current
    if (!el) return
    const { width, height } = el.getBoundingClientRect()
    setPos({
      x: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - height - 8)),
    })
  }, [x, y])

  // The submenu hangs off its row, so from a row low in the list it ran past the bottom
  // of the window and its last playlists could not be reached. It moves up until it ends
  // inside, scrolls within a window-high box when the list is taller than the window, and
  // opens on the menu's left when the right edge has no room.
  useLayoutEffect(() => {
    const el = subRef.current
    if (!openSub || !el) return
    const rect = el.getBoundingClientRect()
    const height = Math.min(rect.height, window.innerHeight - 2 * EDGE)
    setSub({
      top: Math.max(Math.min(0, window.innerHeight - EDGE - height - rect.top), EDGE - rect.top),
      side: rect.right > window.innerWidth - EDGE ? 'left' : 'right',
    })
  }, [openSub])

  // The menu can be opened from the keyboard (Shift+F10 / the context-menu key), so move
  // focus to the first item on open and hand it back to the opener once it closes. Only
  // when the focus went down with the menu: a right click on another row has already
  // focused that row, and pulling it back to the old one would leave the new menu's
  // Escape landing on the wrong row. Opened with the pointer, the menu holds the focus itself
  // with nothing picked, as a macOS menu does: a focused first item was painted as chosen,
  // and Enter would have run it. The first arrow key lands on the first item.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    if (lastInputWasKeyboard()) {
      menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    } else {
      // Without scrolling to it: taller than the window, the menu would open at its end.
      menuRef.current?.focus({ focusVisible: false, preventScroll: true })
    }
    return () => {
      const now = document.activeElement
      if (!now || now === document.body) opener?.focus?.()
    }
  }, [])

  // The open menu owns its keys: each handled press stops propagating so the
  // window-level shortcut handler can't also move the track selection behind the
  // menu, or toggle the player when Space was meant to activate the focused item.
  // Focus always sits inside the menu (moved there on open), so Escape is caught
  // here too rather than by a window listener.
  function onMenuKeyDown(e: React.KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.stopPropagation()
      onClose()
      return
    }
    if (e.key === 'Enter' || e.key === ' ') {
      // Let the focused item's own activation run; just keep the press contained.
      e.stopPropagation()
      return
    }
    // Tab leaves the menu, so it closes like a native one and the focus goes back to the
    // opener instead of wandering off behind an orphaned menu.
    if (e.key === 'Tab') {
      e.preventDefault()
      e.stopPropagation()
      onClose()
      return
    }
    const items = menuItems(menuRef.current, '[role="menuitem"], [role="menuitemcheckbox"]')
    if (items.length === 0) return
    const idx = items.indexOf(document.activeElement as HTMLElement)
    const next = menuStep(e.key, idx, items.length)
    if (next === null) return
    e.preventDefault()
    e.stopPropagation()
    items[next].focus()
  }

  function run(action: () => void): void {
    action()
    onClose()
  }

  const addMenu = (
    which: 'addTo' | 'addAt',
    label: string,
    onAdd: (node: SourceNode) => void,
  ): React.JSX.Element => (
    <div key={which} className="relative">
      <MenuItem
        testid={which === 'addTo' ? 'track-menu-add-to' : 'track-menu-add-at'}
        label={`${label} ›`}
        expanded={openSub === which}
        onHover={() => hoverSub(which)}
        onClick={() => hoverSub(which)}
      />
      {openSub === which && (
        <div
          ref={subRef}
          role="menu"
          aria-label={label}
          data-testid="track-menu-playlists"
          data-playlist-list
          onPointerEnter={keepSub}
          data-side={sub.side}
          style={{ top: sub.top, maxHeight: window.innerHeight - 2 * EDGE }}
          className={`${MENU_SURFACE} absolute max-w-[320px] min-w-[220px] overflow-y-auto ${
            sub.side === 'right' ? 'left-full ml-1' : 'right-full mr-1'
          }`}
        >
          <PlaylistItems
            targets={playlist?.targets ?? []}
            depth={0}
            side={sub.side}
            onPick={(node) => run(() => onAdd(node))}
          />
        </div>
      )}
    </div>
  )

  // Over a selection the items that act on one track are left out instead of greyed, so the
  // menu reads only what the click does to every selected track.
  const groups = [
    !multi &&
      decks && [
        ...(['a', 'b'] as const).map((deck) => (
          <MenuItem
            key={`load-${deck}`}
            onHover={leaveSub}
            testid={`track-menu-load-${deck}`}
            label={tr(deck === 'a' ? 'player.loadA' : 'player.loadB')}
            shortcut={decks.keys[deck]}
            disabled={decks.off !== undefined}
            hint={decks.off}
            onClick={() => run(() => decks.onLoad(deck))}
          />
        )),
        <MenuItem
          key="edit"
          onHover={leaveSub}
          testid="track-menu-edit"
          label={tr('player.edit')}
          shortcut={decks.keys.edit}
          onClick={() => run(decks.onEdit)}
        />,
      ],
    [
      !multi && (
        <MenuItem
          key="play"
          onHover={leaveSub}
          testid="track-menu-play"
          label={tr(playing ? 'player.pause' : 'player.play')}
          onClick={() => run(() => onPlay(track))}
        />
      ),
      <MenuItem
        key="convert"
        onHover={leaveSub}
        testid="track-menu-convert"
        label={convertLabel}
        disabled={!canConvert}
        onClick={() => run(onConvert)}
      />,
      onSplitSide && !multi && isLosslessFile(track.inputPath) && (
        <MenuItem
          key="split-side"
          onHover={leaveSub}
          testid="track-menu-split-side"
          label={tr('trackList.context.splitSide')}
          onClick={() => run(onSplitSide)}
        />
      ),
    ],
    [
      !multi && (
        <MenuItem
          key="search"
          onHover={leaveSub}
          testid="track-menu-search"
          label={tr('trackList.context.search')}
          onClick={() => run(() => onSearch(track.id))}
        />
      ),
      !multi && onOpenDiscogs && (
        <MenuItem
          key="open-discogs"
          onHover={leaveSub}
          testid="track-menu-open-discogs"
          label={tr('trackList.context.openOnDiscogs')}
          onClick={() => run(() => onOpenDiscogs(track))}
        />
      ),
      ...(!multi && searchTargets.length <= INLINE_WEB_SEARCHES
        ? searchTargets.map((target) => (
            <MenuItem
              key={searchTestid(target)}
              onHover={leaveSub}
              testid={searchTestid(target)}
              label={tr('trackList.context.searchWeb', { site: webSearchSite(tr, target) })}
              onClick={() => run(() => onSearchWeb(track, target))}
            />
          ))
        : []),
      !multi && searchTargets.length > INLINE_WEB_SEARCHES && (
        <div key="search-on" className="relative">
          <MenuItem
            testid="track-menu-search-on"
            label={`${tr('trackList.context.searchOn')} ›`}
            expanded={openSub === 'searchOn'}
            onHover={() => hoverSub('searchOn')}
            onClick={() => hoverSub('searchOn')}
          />
          {openSub === 'searchOn' && (
            <div
              ref={subRef}
              role="menu"
              aria-label={tr('trackList.context.searchOn')}
              data-testid="track-menu-search-on-sites"
              onPointerEnter={keepSub}
              data-side={sub.side}
              style={{ top: sub.top }}
              className={`${MENU_SURFACE} absolute min-w-[160px] ${
                sub.side === 'right' ? 'left-full ml-1' : 'right-full mr-1'
              }`}
            >
              {searchTargets.map((target, i) => (
                <Fragment key={target}>
                  {i === 1 && <hr className="my-1 h-px border-0 bg-[var(--color-line)]" />}
                  <MenuItem
                    testid={searchTestid(target)}
                    label={webSearchSite(tr, target)}
                    onClick={() => run(() => onSearchWeb(track, target))}
                  />
                </Fragment>
              ))}
            </div>
          )}
        </div>
      ),
    ],
    [
      !multi && (
        <MenuItem
          key="copy-meta"
          onHover={leaveSub}
          testid="track-menu-copy-meta"
          label={tr('trackList.context.copyMeta')}
          onClick={() => run(() => onCopyMeta(track))}
        />
      ),
      canPasteMeta && (
        <MenuItem
          key="paste-meta"
          onHover={leaveSub}
          testid="track-menu-paste-meta"
          label={tr('trackList.context.pasteMeta')}
          onClick={() => run(() => onPasteMeta(track))}
        />
      ),
      !multi && (
        <MenuItem
          key="startover"
          onHover={leaveSub}
          testid="track-menu-startover"
          label={tr('trackList.context.startOver')}
          onClick={() => run(() => onStartOver(track))}
        />
      ),
      prepare && (
        <MenuItem
          key="prepare"
          onHover={leaveSub}
          testid="track-menu-prepare"
          label={tr(prepare.inside ? 'sources.menu.removeFromPrepare' : 'commands.addToPrepare')}
          shortcut={prepare.inside ? undefined : prepare.shortcut}
          onClick={() => run(prepare.onPick)}
        />
      ),
      playlist && addMenu('addTo', tr('sources.menu.addTo'), playlist.onAddTo),
      playlist?.onAddAt && addMenu('addAt', tr('sources.menu.addAt'), playlist.onAddAt),
      takeTo && takeTo.targets.length > 0 && (
        <div key="take-to" className="relative">
          <MenuItem
            testid="track-menu-take-to"
            label={`${tr('sources.menu.takeTo')} ›`}
            expanded={openSub === 'takeTo'}
            onHover={() => hoverSub('takeTo')}
            onClick={() => hoverSub('takeTo')}
          />
          {openSub === 'takeTo' && (
            <div
              ref={subRef}
              role="menu"
              aria-label={tr('sources.menu.takeTo')}
              data-testid="track-menu-take-to-programs"
              onPointerEnter={keepSub}
              data-side={sub.side}
              style={{ top: sub.top }}
              className={`${MENU_SURFACE} absolute min-w-[160px] ${
                sub.side === 'right' ? 'left-full ml-1' : 'right-full mr-1'
              }`}
            >
              {takeTo.targets.map((program) => (
                <MenuItem
                  key={program}
                  testid={`track-menu-take-to-${program}`}
                  label={LIBRARY_NAME[program]}
                  onClick={() => run(() => takeTo.onTake(program))}
                />
              ))}
            </div>
          )}
        </div>
      ),
      playlist?.move && (!multi || !playlist.move.blocked) && (
        <MenuItem
          key="move-to"
          onHover={leaveSub}
          testid="track-menu-move-to"
          label={tr('commands.moveTo')}
          disabled={playlist.move.blocked !== undefined}
          hint={playlist.move.blocked}
          onClick={() => run(() => playlist.move?.onPick())}
        />
      ),
      !multi && playlist && playlist.openName !== null && playlist.onInsertSeparator && (
        <MenuItem
          key="insert-separator"
          onHover={leaveSub}
          testid="track-menu-insert-separator"
          label={tr('sources.menu.insertSeparator')}
          disabled={!playlist.canInsertSeparator}
          hint={playlist.canInsertSeparator ? undefined : tr('sources.edit.refused.noSeparator')}
          onClick={() => run(() => playlist.onInsertSeparator?.())}
        />
      ),
      !multi && playlist && playlist.openName !== null && playlist.onRemoveSeparatorAbove && (
        <MenuItem
          key="remove-separator"
          onHover={leaveSub}
          testid="track-menu-remove-separator"
          label={tr('sources.menu.removeSeparatorAbove')}
          onClick={() => run(() => playlist.onRemoveSeparatorAbove?.())}
        />
      ),
      !multi && onStartSession && (
        <MenuItem
          key="start-session"
          onHover={leaveSub}
          testid="track-menu-start-session"
          label={tr('trackList.context.startSession')}
          onClick={() => run(() => onStartSession(track))}
        />
      ),
      onMatch && (
        <MenuItem
          key="matching"
          onHover={leaveSub}
          testid="track-menu-matching"
          label={tr(
            matchesBlock ? 'trackList.context.matchingBlock' : 'trackList.context.matching',
          )}
          onClick={() => run(onMatch)}
        />
      ),
      !multi && onFindSimilar && (
        <MenuItem
          key="similar"
          onHover={leaveSub}
          testid="track-menu-similar"
          label={tr('trackList.context.similar')}
          disabled={findSimilarDisabled}
          onClick={() => run(onFindSimilar)}
        />
      ),
      onUnmatch && (
        <MenuItem
          key="unmatch"
          onHover={leaveSub}
          testid="track-menu-unmatch"
          label={tr('trackList.context.unmatch')}
          onClick={() => run(onUnmatch)}
        />
      ),
      onReverseMatch && (
        <MenuItem
          key="reverse-match"
          onHover={leaveSub}
          testid="track-menu-reverse-match"
          label={tr('trackList.context.reverseMatch')}
          onClick={() => run(onReverseMatch)}
        />
      ),
      onLeaveMatch && (
        <MenuItem
          key="leave-match"
          onHover={leaveSub}
          testid="track-menu-leave-match"
          label={tr('trackList.context.leaveMatch')}
          onClick={() => run(onLeaveMatch)}
        />
      ),
      onMergeMatch && (
        <MenuItem
          key="merge-match"
          onHover={leaveSub}
          testid="track-menu-merge-match"
          label={tr('trackList.context.mergeMatch')}
          onClick={() => run(onMergeMatch)}
        />
      ),
    ],
    !multi && [
      <MenuItem
        key="reveal"
        onHover={leaveSub}
        testid="track-menu-reveal"
        label={tr(isWin ? 'trackList.context.revealWin' : 'trackList.context.reveal')}
        onClick={() => run(() => window.api.reveal(track.inputPath))}
      />,
      <MenuItem
        key="open"
        onHover={leaveSub}
        testid="track-menu-open"
        label={tr('trackList.context.open')}
        onClick={() => run(() => window.api.openFile(track.inputPath))}
      />,
      <MenuItem
        key="copy"
        onHover={leaveSub}
        testid="track-menu-copy"
        label={tr('trackList.context.copyPath')}
        onClick={() => run(() => onCopyPath(track))}
      />,
      <MenuItem
        key="info"
        onHover={leaveSub}
        testid="track-menu-info"
        label={tr(isWin ? 'trackList.context.infoWin' : 'trackList.context.info')}
        onClick={() => run(() => onInfo(track))}
      />,
      hasBackup && onOpenBackup && (
        <MenuItem
          key="backup"
          onHover={leaveSub}
          testid="track-menu-backup"
          label={tr('trackList.context.backup')}
          onClick={() => run(() => onOpenBackup(track))}
        />
      ),
    ],
    [
      !musicTab && !prepare?.inside && !(playlist?.openName != null && playlist.onRemove) && (
        <MenuItem
          key="remove"
          onHover={leaveSub}
          testid="track-menu-remove"
          label={removeLabel ?? tr('trackList.context.remove')}
          onClick={() => run(() => onRemove(track.id))}
        />
      ),
      playlist?.openName != null && playlist.onRemove && (
        <MenuItem
          key="remove-from"
          onHover={leaveSub}
          testid="track-menu-remove-from"
          danger
          label={tr('sources.menu.removeFrom', { name: playlist.openName })}
          onClick={() => run(() => playlist.onRemove?.())}
        />
      ),
      musicTab ? (
        <MenuItem
          key="delete"
          onHover={leaveSub}
          testid="track-menu-delete"
          danger
          label={tr('trackList.context.delete')}
          onClick={() => run(() => onTrash(track))}
        />
      ) : (
        <MenuItem
          key="trash"
          onHover={leaveSub}
          testid="track-menu-trash"
          danger
          label={tr(isWin ? 'trackList.context.trashWin' : 'trackList.context.trash')}
          onClick={() => run(() => onTrash(track))}
        />
      ),
    ],
  ]
    .map((group) => (group || []).filter(isValidElement))
    .filter((group) => group.length > 0)

  // On the body, out of the list's stacking context: inside it the panel divider beside the
  // list drew across the menu and took the clicks in its grip.
  return createPortal(
    // In a low window the menu is taller than the room there is. The layer scrolls and not the
    // menu, which would cut off the submenus that hang from its side.
    <div
      ref={rootRef}
      className="scrollbar-none fixed inset-0 z-50 overflow-y-auto overflow-x-hidden overscroll-contain"
    >
      <button
        type="button"
        data-testid="track-menu-backdrop"
        aria-label={tr('common.close')}
        onClick={onClose}
        onContextMenu={(e) => {
          e.preventDefault()
          // The backdrop covers the list, so a right click on another row lands here and the
          // gesture was spent on closing. Handing it on to the row underneath moves the menu
          // there in one click, as in Finder. Anywhere else it only closes, like a left click.
          const row = document
            .elementsFromPoint(e.clientX, e.clientY)
            .find((el) => !rootRef.current?.contains(el))
            ?.closest('[data-track-row]')
          onClose()
          row?.dispatchEvent(
            new MouseEvent('contextmenu', {
              bubbles: true,
              cancelable: true,
              clientX: e.clientX,
              clientY: e.clientY,
            }),
          )
        }}
        className="fixed inset-0"
      />
      <div
        ref={menuRef}
        role="menu"
        aria-label={tr('common.trackActions')}
        data-testid="track-menu"
        tabIndex={-1}
        onKeyDown={onMenuKeyDown}
        onClickCapture={ignoreDisabledClick}
        style={{ top: pos.y, left: pos.x }}
        className={`${MENU_SURFACE} absolute min-w-[210px] max-w-[320px] after:absolute after:top-full after:h-2 after:w-px`}
      >
        {groups.map((group, i) => (
          <Fragment key={group[0].key}>
            {i > 0 && <hr className="my-1 h-px border-0 bg-[var(--color-line)]" />}
            {group}
          </Fragment>
        ))}
      </div>
    </div>,
    document.body,
  )
}
