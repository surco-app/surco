import {
  ChevronDown,
  ChevronRight,
  Clock,
  FolderPlus,
  History,
  Library,
  ListFilter,
  ListPlus,
  Search,
  Usb,
} from 'lucide-react'
import type React from 'react'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ALL_TRACKS_ID } from '../../../shared/allTracks'
import type { DjProgram } from '../../../shared/djProgram'
import { engineSmartListUuid } from '../../../shared/engineContent'
import { MATCHING_ID } from '../../../shared/matching'
import { PREPARE_ID } from '../../../shared/prepare'
import { RECENTLY_ADDED_ID } from '../../../shared/recentlyAdded'
import { TO_REVIEW_ID } from '../../../shared/toReview'
import { travellingTree } from '../../../shared/transferPlan'
import type { PlaylistSource, SourceNode } from '../../../shared/types'
import { useSkeletonHandoff } from '../hooks/useSkeletonHandoff'
import type { NewPlaylist, NewPlaylistPrefill } from '../lib/commands'
import { MENU_SURFACE } from '../lib/floatSurface'
import { lastInputWasKeyboard } from '../lib/inputModality'
import { menuItems, menuStep } from '../lib/menuStep'
import { isPendingNode, subtreeCounts, subtreeIds } from '../lib/playlistEdits'
import { trackIdOfKey } from '../lib/playlistView'
import { carriesOnlyFiles, draggedRows, isTreeNodeDrag, TREE_NODE_TYPE } from '../lib/reorderDrag'
import { LIBRARY_NAME } from '../lib/reviewLibraries'
import { childrenByName, isSeparatorPlaylist } from '../lib/separatorPlaylist'
import { formatCount } from '../lib/stats'
import { ConfirmDialog } from './ConfirmDialog'
import { ModalExit } from './ModalShell'
import { MatchingIcon } from './SourceIcons'
import { Tooltip } from './Tooltip'

const SKELETON_NAME_WIDTHS = ['42%', '28%', '55%', '36%', '47%', '31%', '51%', '24%']

// The folders on the way to a node, so the tree can open them for the selected playlist.
function pathTo(nodes: SourceNode[], id: string, trail: SourceNode[] = []): SourceNode[] | null {
  for (const n of nodes) {
    if (n.id === id) return trail
    if (n.children) {
      const found = pathTo(n.children, id, [...trail, n])
      if (found) return found
    }
  }
  return null
}

// Every playlist with the folder names above it. Search lists these flat: with names
// repeated across folders (the measured collection has five "Todas"), the path is what
// tells the hits apart.
const indent = (depth: number): number => Math.min(depth, 4) * 18 + Math.max(depth - 4, 0) * 8

export function flattenPlaylists(
  nodes: SourceNode[],
  folders: string[] = [],
  folderIds: string[] = [],
): { node: SourceNode; folders: string[]; folderIds: string[] }[] {
  return nodes.flatMap((n) => [
    ...(n.kind === 'folder' ? [] : [{ node: n, folders, folderIds }]),
    ...flattenPlaylists(n.children ?? [], [...folders, n.name], [...folderIds, n.id]),
  ])
}

export interface PrepareNode {
  onDropTracks: (files: File[]) => void
  // Without it the library is read-only and the menu only offers Empty.
  onSave?: (name: string) => void
  onEmpty: () => void
}

export const SourceTree = memo(function SourceTree({
  width,
  title,
  source,
  nodes,
  failed,
  missing = false,
  notice,
  selectedId,
  onSelect,
  edit,
  fixed,
  onExportUsb,
  newPlaylistRef,
  missingFiles,
  onHideToReview,
  onCopyTracklist,
  onTakeTo,
  onLostFiles,
  takeTargets = [],
  compactSearch = false,
  smart,
  prepare: prepareNode,
}: {
  width: number
  title: string
  source: PlaylistSource
  nodes: SourceNode[] | undefined
  failed: boolean
  missing?: boolean
  notice?: string
  selectedId: string | null
  onSelect: (node: SourceNode, folders: string[]) => void
  // Organising, offered only where the source can be written (rekordbox): creating playlists
  // and folders, and taking tracks dropped on a playlist (rows dragged from the list, known
  // from lib/reorderDrag, or files from Finder). Without it the tree only browses.
  edit?: {
    onCreate: (parentId: string, name: string, folder: boolean) => void
    onDropTracks: (node: SourceNode, files: File[]) => void
    onRename?: (node: SourceNode, name: string) => void
    onDelete: (node: SourceNode) => void
    onPasteTracklist?: (node: SourceNode, create: boolean) => void
    onSession?: (node: SourceNode) => void
    onFill?: (node: SourceNode) => void
    onMove?: (
      node: SourceNode,
      parentId: string,
      beforeId: string | null,
      folders: string[],
    ) => void
    // Puts a folder's children in this order. Not offered on Serato, which lists crates by name.
    onSort?: (node: SourceNode, ids: string[]) => void
    crates?: true
    folders?: false
  }
  // Surco's own list, which takes tracks in any DJ program, written by Surco or not.
  prepare?: PrepareNode
  // Playlists the library keeps for itself (Traktor's Preparation, HISTORY…): 'tracks-only'
  // takes tracks but is never renamed or deleted; 'locked' takes nothing.
  fixed?: (node: SourceNode) => 'locked' | 'tracks-only' | null
  // The USB export, offered where it exists: rekordbox's tree on macOS and Windows.
  onExportUsb?: () => void
  newPlaylistRef?: { current: NewPlaylist | null }
  // How many tracks of each opened playlist have no file on disk, keyed `source:id`.
  missingFiles?: Record<string, number>
  onHideToReview?: () => void
  onCopyTracklist?: (node: SourceNode) => void
  // Llevar a: the other programs Surco reads here, in the rail's order.
  onTakeTo?: (node: SourceNode, to: DjProgram) => void
  // The library's tracks with no file, from its All tracks.
  onLostFiles?: () => void
  takeTargets?: readonly DjProgram[]
  // Under the decks the search field is a magnifier in the header: the field costs a row the
  // decks need, and the player's tree is browsed more than searched.
  compactSearch?: boolean
  // Surco's own smart lists, which it writes into every synced program as plain playlists.
  // They are renamed, duplicated and deleted as one list across programs, never here alone.
  smart?: {
    idsHere: ReadonlySet<string>
    canCreate: boolean
    onCreate(parentId: string): void
    onEdit(playlistId: string): void
    onRename(playlistId: string, name: string): void
    onDuplicate(playlistId: string): void
    onDelete(playlistId: string): void
    // Whether a program the lists are synced to would refuse a playlist of this name.
    nameRefused(name: string): boolean
    // Whether another playlist beside the list's has the name, in a program that refuses that.
    nameTaken(playlistId: string, name: string): Promise<boolean>
  }
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const [query, setQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  const searchToggleRef = useRef<HTMLButtonElement>(null)
  const searchShown = !compactSearch || searchOpen || query !== ''
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  // The folders holding the selected playlist are opened once per selection, during render
  // so the selection is never drawn hidden for a frame. Once, not on every render: the
  // user can still close them, and a refocus re-read of the tree must not reopen them.
  const [openedFor, setOpenedFor] = useState<string | null>(null)
  if (selectedId && nodes && openedFor !== selectedId) {
    const trail = pathTo(nodes, selectedId)
    if (trail) {
      setOpenedFor(selectedId)
      setOpened((prev) => new Set([...prev, ...trail.map((n) => n.id)]))
    }
  }
  useEffect(() => {
    if (compactSearch && searchOpen) searchRef.current?.focus()
  }, [compactSearch, searchOpen])
  const hits = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q && nodes
      ? flattenPlaylists(nodes).filter((h) => h.node.name.toLowerCase().includes(q))
      : null
  }, [nodes, query])

  const toggle = (id: string): void =>
    setOpened((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  // The name field for a playlist or folder being created, and where it goes. Enter and
  // leaving the field both keep the name (Finder's rule); Escape and an empty name drop it.
  // A playlist made from tracks elsewhere (Matching) brings the name it would get and what
  // to do with the one typed, so it is named in the same field as any other.
  // Each creation gets its own field (key), so one started while another is open never
  // inherits the text typed or offered for that one.
  type Creating = { parentId: string; folder: boolean; prefill?: NewPlaylistPrefill; key: number }
  const [creating, setCreating] = useState<Creating | null>(null)
  // Enter removes the field and a browser may still blur it on the way out; the ref makes the
  // second commit of the same field, or one of a field already replaced, find nothing to create.
  const pending = useRef<Creating | null>(null)
  const creations = useRef(0)
  const startCreating = (parentId: string, folder: boolean, prefill?: NewPlaylistPrefill): void => {
    pending.current = { parentId, folder, prefill, key: ++creations.current }
    setCreating(pending.current)
    // A search shows only its hits, which would hide the field being typed in.
    setQuery('')
  }
  useEffect(() => {
    if (!newPlaylistRef) return
    newPlaylistRef.current = edit
      ? { source, run: (prefill) => startCreating('root', false, prefill) }
      : null
    return () => {
      newPlaylistRef.current = null
    }
  })
  const commit = (target: Creating, value: string): void => {
    if (pending.current !== target) return
    pending.current = null
    setCreating(null)
    const name = value.trim()
    if (!name) return
    if (target.prefill) target.prefill.onName(name)
    else edit?.onCreate(target.parentId, name, target.folder)
  }
  const cancel = (): void => {
    pending.current = null
    setCreating(null)
  }
  const [renaming, setRenaming] = useState<string | null>(null)
  const [renameRefused, setRenameRefused] = useState(false)
  const [cutName, setCutName] = useState<string | null>(null)
  const measureName = (row: HTMLElement, id: string): void => {
    const name = row.querySelector<HTMLElement>('[data-node-name]')
    setCutName(name && name.scrollWidth > name.clientWidth ? id : null)
  }
  const renameTarget = useRef<string | null>(null)
  const [deleting, setDeleting] = useState<SourceNode | null>(null)
  const askingDelete = deleting !== null
  useEffect(() => {
    if (!askingDelete) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setDeleting(null)
      else if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [askingDelete])
  const startRename = (node: SourceNode): void => {
    setMenu(null)
    renameTarget.current = node.id
    setRenameRefused(false)
    setRenaming(node.id)
  }
  const refusedRename = (node: SourceNode, value: string): boolean =>
    smart?.idsHere.has(node.id) === true && smart.nameRefused(value.trim())
  const cancelRename = (): void => {
    renameTarget.current = null
    setRenameRefused(false)
    setRenaming(null)
  }
  // A Surco list's name a synced program refuses stays in the field on Enter, marked, and is
  // dropped when the field is left. So is a name another playlist has beside it, which only main
  // can tell.
  const commitRename = (node: SourceNode, value: string, leaving: boolean): void => {
    if (renameTarget.current !== node.id) return
    const refuse = (): void => {
      if (leaving) cancelRename()
      else setRenameRefused(true)
    }
    if (refusedRename(node, value)) {
      refuse()
      return
    }
    const name = value.trim()
    const send = (): void => {
      cancelRename()
      if (!name || name === node.name) return
      if (smart?.idsHere.has(node.id)) smart.onRename(node.id, name)
      else edit?.onRename?.(node, name)
    }
    if (!smart?.idsHere.has(node.id) || !name || name === node.name) {
      send()
      return
    }
    smart.nameTaken(node.id, name).then((taken) => {
      if (renameTarget.current !== node.id) return
      if (taken) refuse()
      else send()
    }, send)
  }
  const deleteMessage = (node: SourceNode): string => {
    if (smart?.idsHere.has(node.id)) return tr('sources.smart.deleteMessage', { name: node.name })
    if (edit?.crates) {
      const { playlists, folders } = subtreeCounts(node)
      const subcrates = playlists + folders
      return subcrates > 0
        ? tr('sources.tree.deleteCrateWithSubcrates', { name: node.name, count: subcrates })
        : tr('sources.tree.deleteCrate', { name: node.name })
    }
    if (node.kind === 'playlist') return tr('sources.tree.deletePlaylist', { name: node.name })
    const { playlists, folders } = subtreeCounts(node)
    const contents = [
      ...(playlists > 0 ? [tr('sources.tree.playlists', { count: playlists })] : []),
      ...(folders > 0 ? [tr('sources.tree.folders', { count: folders })] : []),
    ].join(tr('sources.tree.and'))
    return contents
      ? tr('sources.tree.deleteFolder', { name: node.name, contents })
      : tr('sources.tree.deleteFolderEmpty', { name: node.name })
  }
  const focusField = useCallback((el: HTMLInputElement | null) => el?.focus(), [])
  const nameRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!creating) return
    nameRef.current?.focus()
    nameRef.current?.select()
  }, [creating])
  const [menu, setMenu] = useState<{
    node: SourceNode
    x: number
    y: number
    pasteOnly: boolean
    hideOnly: boolean
    copyable: boolean
    copyOnly: boolean
    takeable: boolean
    surco: boolean
    prepare: boolean
  } | null>(null)
  const [takeOpen, setTakeOpen] = useState(false)
  const [takeSide, setTakeSide] = useState<'right' | 'left'>('right')
  const takeRef = useRef<HTMLDivElement>(null)
  const takeItemRef = useRef<HTMLButtonElement>(null)
  // Where the keyboard focus goes once the programs open or close: into them, or back to the
  // item that opens them. After the render, as the menu's own ref focuses its first item then.
  const takeFocus = useRef<'in' | 'back' | null>(null)
  const openTake = (focusIn: boolean): void => {
    const first = takeRef.current?.querySelector<HTMLElement>('[role="menuitem"]')
    // Already open, from the pointer: no render comes to move the focus, so it moves now.
    if (takeOpen && first) {
      takeFocus.current = null
      if (focusIn) first.focus()
      return
    }
    takeFocus.current = focusIn ? 'in' : null
    setTakeOpen(true)
  }
  const closeTake = (): void => {
    takeFocus.current = 'back'
    setTakeOpen(false)
  }
  useEffect(() => {
    const to = takeFocus.current
    takeFocus.current = null
    if (to === 'in' && takeOpen)
      takeRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    if (to === 'back' && !takeOpen) takeItemRef.current?.focus()
  }, [takeOpen])
  // Opened at the click, then pulled back inside the window once its size is known: from a
  // folder low in a long tree its items ran past the bottom, as the track menu's did.
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [menuAt, setMenuAt] = useState({ x: 0, y: 0 })
  const menuOpener = useRef<HTMLElement | null>(null)
  const treeRef = useRef<HTMLDivElement>(null)
  const menuOpen = menu !== null
  // Left out of the menu when the folder already reads by name: there is nothing to sort.
  const menuChildren = menu?.node.kind === 'folder' ? (menu.node.children ?? []) : []
  const byName = childrenByName(menuChildren, i18n.language)
  const menuSort = byName.some((id, i) => id !== menuChildren[i].id) ? byName : null
  useEffect(() => {
    if (!menuOpen) return
    return () => menuOpener.current?.focus()
  }, [menuOpen])
  // For an entry that takes its own row away: the focus lands on the row after it (or before,
  // at the end) rather than dropping to the page.
  const focusNeighbourOnClose = (): void => {
    const rows = [...(treeRef.current?.querySelectorAll<HTMLElement>('[data-list-row]') ?? [])]
    const at = menuOpener.current ? rows.indexOf(menuOpener.current) : -1
    menuOpener.current = rows[at + 1] ?? rows[at - 1] ?? treeRef.current
  }
  const onMenuKeyDown = (e: React.KeyboardEvent): void => {
    // Closing hands the focus back to the playlist (the effect above) before the browser's
    // own Tab runs, so the move carries on from it rather than from the menu drawn after
    // the whole tree.
    if (e.key === 'Tab') {
      setMenu(null)
      return
    }
    const inTake = takeRef.current?.contains(document.activeElement) === true
    if (inTake && (e.key === 'Escape' || e.key === 'ArrowLeft')) {
      e.preventDefault()
      e.stopPropagation()
      closeTake()
      return
    }
    if (e.key === 'ArrowRight' && document.activeElement === takeItemRef.current) {
      e.preventDefault()
      e.stopPropagation()
      openTake(true)
      return
    }
    if (e.key === 'Escape') {
      e.stopPropagation()
      setMenu(null)
      return
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.stopPropagation()
      return
    }
    // Inside the programs the arrows walk only them; outside, they skip them.
    const items = menuItems(menuRef.current, '[role="menuitem"]').filter(
      (item) => (takeRef.current?.contains(item) ?? false) === inTake,
    )
    if (items.length === 0) return
    const idx = items.indexOf(document.activeElement as HTMLElement)
    const next = menuStep(e.key, idx, items.length)
    if (next === null) return
    e.preventDefault()
    e.stopPropagation()
    items[next].focus()
  }
  useLayoutEffect(() => {
    const el = menuRef.current
    if (!menu || !el) return
    const { width, height } = el.getBoundingClientRect()
    setMenuAt({
      x: Math.min(menu.x, window.innerWidth - width - 8),
      y: Math.min(menu.y, window.innerHeight - height - 8),
    })
  }, [menu])
  useLayoutEffect(() => {
    const el = takeRef.current
    const row = el?.parentElement
    if (!takeOpen || !el || !row) return
    const fits = row.getBoundingClientRect().right + el.offsetWidth <= window.innerWidth - 8
    setTakeSide(fits ? 'right' : 'left')
  }, [takeOpen])
  const createInside = (node: SourceNode, folder: boolean): void => {
    setMenu(null)
    setOpened((prev) => new Set([...prev, node.id]))
    startCreating(node.id, folder)
  }
  // Which playlist a drag of tracks is over, and how many it carries: the list's own rows
  // when a drag from the list is in progress, otherwise the files of a drag from Finder.
  const [dropOn, setDropOn] = useState<{ id: string; count: number } | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)
  const [dropAt, setDropAt] = useState<{
    parentId: string
    beforeId: string | null
    inside: boolean
    folders: string[]
  } | null>(null)
  const draggedIds = useMemo(
    () => new Set(dragging && nodes ? subtreeIds(nodes, dragging) : []),
    [nodes, dragging],
  )
  const draggedName = useMemo(() => {
    const trail = dragging && nodes ? pathTo(nodes, dragging) : null
    const siblings = trail?.at(-1)?.children ?? nodes
    return trail && siblings?.find((n) => n.id === dragging)?.name.toLowerCase()
  }, [nodes, dragging])
  const crateNameTaken = (list: SourceNode[] | undefined): boolean =>
    Boolean(edit?.crates) &&
    (list ?? []).some((n) => n.id !== dragging && n.name.toLowerCase() === draggedName)
  const endNodeDrag = (): void => {
    setDropAt(null)
    setDragging(null)
  }
  const dropNode = (e: React.DragEvent): void => {
    e.preventDefault()
    e.stopPropagation()
    const target = dropAt
    endNodeDrag()
    if (!target || !dragging || !nodes || !edit?.onMove) return
    const trail = pathTo(nodes, dragging)
    if (!trail) return
    const parent = trail.at(-1)
    const siblings = parent?.children ?? nodes
    const index = siblings.findIndex((n) => n.id === dragging)
    const next = siblings[index + 1]?.id ?? null
    const samePlace =
      (parent?.id ?? 'root') === target.parentId &&
      (edit.crates || target.beforeId === dragging || target.beforeId === next)
    if (samePlace) return
    edit.onMove(siblings[index], target.parentId, target.beforeId, target.folders)
    if (target.inside) setOpened((prev) => new Set([...prev, target.parentId]))
  }
  const dropLine = (parentId: string, beforeId: string | null, depth: number): React.ReactNode =>
    !edit?.crates &&
    dropAt?.parentId === parentId &&
    dropAt.beforeId === beforeId &&
    !dropAt.inside && (
      <li
        key="drop-line"
        data-testid="source-tree-drop-line"
        aria-hidden="true"
        style={{ paddingLeft: 10 + indent(depth) }}
        className="pointer-events-none h-0 pr-2.5"
      >
        <div className="h-0.5 -translate-y-px rounded-full bg-[var(--color-accent)]" />
      </li>
    )
  const childRows = (
    list: SourceNode[],
    parentId: string,
    depth: number,
    folders: string[],
  ): React.ReactNode => [
    ...list.flatMap((c) => [
      dropLine(parentId, c.id, depth),
      row(c, depth, folders, parentId, list),
    ]),
    dropLine(parentId, null, depth),
  ]
  const carriesTracks = (e: React.DragEvent): boolean =>
    e.dataTransfer.types.includes('Files') || (draggedRows() !== null && carriesOnlyFiles(e))
  // Files the drag shows are what lands, so a stale record never inflates the count; the
  // record counts when the OS brings no files back, and when it brings one per recorded
  // track: two copies of a track are one file to the OS and two rows to the playlist.
  const dropCount = (e: React.DragEvent): number => {
    const files = Array.from(e.dataTransfer.items).filter((i) => i.kind === 'file').length
    const rows = draggedRows() ?? []
    return files === 0 || files === new Set(rows.map(trackIdOfKey)).size ? rows.length : files
  }

  const nameField = (parentId: string, depth: number): React.ReactNode =>
    creating?.parentId === parentId && (
      <li
        key={`creating-${creating.key}`}
        style={{ paddingLeft: 10 + indent(depth) }}
        className="pr-2.5"
      >
        <input
          ref={nameRef}
          data-testid="source-tree-name"
          defaultValue={creating.prefill?.name}
          aria-label={tr('sources.tree.name')}
          placeholder={tr('sources.tree.name')}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit(creating, e.currentTarget.value)
            if (e.key === 'Escape') {
              e.stopPropagation()
              cancel()
            }
          }}
          onBlur={(e) => {
            // Cmd-Tab or a click on another app blurs the field with the user mid-name; the
            // field stays open for when they come back instead of writing half a name.
            if (!document.hasFocus()) return
            commit(creating, e.currentTarget.value)
          }}
          className="h-[27px] w-full rounded-md border border-[var(--color-accent)] bg-[var(--color-field)] px-2 text-xs outline-none"
        />
      </li>
    )

  const row = (
    node: SourceNode,
    depth: number,
    folders: string[],
    parentId: string,
    siblings: SourceNode[],
    trail?: string,
  ): React.JSX.Element => {
    const isFolder = node.kind === 'folder'
    // Drawn as a line, but still the DJ's playlist: the row keeps selecting, its menu,
    // moving and dropping, so it can be renamed, deleted or moved from here.
    const divider = !hits && isSeparatorPlaylist(node)
    const emptyFolder = isFolder && node.children?.length === 0
    const parentCrate =
      !hits && Boolean(edit?.crates) && !isFolder && (node.children?.length ?? 0) > 0
    const expandable = isFolder || parentCrate
    const recent = node.id === RECENTLY_ADDED_ID
    const all = node.id === ALL_TRACKS_ID
    const matching = node.id === MATCHING_ID
    const review = node.id === TO_REVIEW_ID
    const prepare = node.id === PREPARE_ID
    const surco = smart?.idsHere.has(node.id) === true
    // To the program a Surco list is a plain playlist, whatever flag a reader may set on it.
    const nativeSmart = node.smart === true && !surco
    // Surco writes an Engine smart list's place among its siblings as Engine does; rekordbox's
    // writer moves none. Its rules fill it, so it is never a folder to drop into.
    const movableSmart = nativeSmart && engineSmartListUuid(node.id) !== null
    const pendingNode = isPendingNode(node.id)
    const nodeEdit =
      recent || all || matching || review || prepare || nativeSmart || pendingNode
        ? undefined
        : edit
    const fixedAs = fixed?.(node) ?? null
    const canDrag =
      Boolean(edit?.onMove) &&
      !hits &&
      !recent &&
      !all &&
      !matching &&
      !review &&
      !prepare &&
      (!nativeSmart || movableSmart) &&
      fixedAs === null &&
      !pendingNode &&
      renaming !== node.id
    // Its rules decide what a Surco list holds, so tracks dropped in would leave at the next sync.
    const dropEdit = fixedAs === 'locked' || surco ? undefined : nodeEdit
    const menuEdit = fixedAs === null ? (nativeSmart ? edit : nodeEdit) : undefined
    const pasteOnly = fixedAs === 'tracks-only' && nodeEdit?.onPasteTracklist ? nodeEdit : undefined
    // Any set the DJ made, read-only or locked included, but none of Surco's own views over
    // the whole library.
    const copyable =
      onCopyTracklist !== undefined &&
      node.kind === 'playlist' &&
      node.count !== 0 &&
      !divider &&
      !recent &&
      !all &&
      !matching &&
      !review &&
      !prepare &&
      !node.library &&
      !pendingNode
    // Surco's own views are not the DJ's sets, and a smart list or a library's own playlist
    // cannot be rebuilt elsewhere as a fixed list (main's travels rule). A folder is worked
    // out on the right click only: it walks the folder's whole subtree.
    const takeable =
      onTakeTo !== undefined &&
      takeTargets.length > 0 &&
      source !== 'appleMusic' &&
      !divider &&
      !recent &&
      !matching &&
      !review &&
      !prepare &&
      !nativeSmart &&
      !surco &&
      !node.unsupported &&
      fixedAs === null &&
      !pendingNode
    const open = opened.has(node.id)
    const selected = node.id === selectedId
    const Chevron = open ? ChevronDown : ChevronRight
    const nodeDragOver = (e: React.DragEvent): void => {
      if (!edit?.onMove || hits || !dragging) return
      if (
        recent ||
        all ||
        matching ||
        review ||
        prepare ||
        (nativeSmart && !movableSmart) ||
        // A Serato crate dropped on a crate nests inside it, and a Surco list holds only
        // what its rules pick.
        (surco && edit.crates) ||
        pendingNode ||
        draggedIds.has(node.id) ||
        crateNameTaken(node.children)
      ) {
        setDropAt(null)
        return
      }
      e.preventDefault()
      const box = e.currentTarget.getBoundingClientRect()
      const y = (e.clientY - box.top) / box.height
      const next = siblings[siblings.findIndex((n) => n.id === node.id) + 1]?.id ?? null
      if (edit.crates || (isFolder && y >= 0.25 && y <= 0.75))
        setDropAt({
          parentId: node.id,
          beforeId: null,
          inside: true,
          folders: [...folders, node.name],
        })
      else if (y < (isFolder ? 0.25 : 0.5))
        setDropAt({ parentId, beforeId: node.id, inside: false, folders })
      else setDropAt({ parentId, beforeId: next, inside: false, folders })
    }
    const insideHere = dropAt?.inside === true && dropAt.parentId === node.id
    const takeTracks = prepare
      ? prepareNode?.onDropTracks
      : dropEdit && !isFolder
        ? (files: File[]) => dropEdit.onDropTracks(node, files)
        : undefined
    const dragOver = (e: React.DragEvent): void => {
      if (isTreeNodeDrag(e)) nodeDragOver(e)
      else if (takeTracks && carriesTracks(e)) {
        e.preventDefault()
        setDropOn({ id: node.id, count: dropCount(e) })
      }
    }
    const drop = (e: React.DragEvent): void => {
      if (isTreeNodeDrag(e)) {
        if (edit?.onMove) dropNode(e)
      } else if (takeTracks && carriesTracks(e)) {
        e.preventDefault()
        e.stopPropagation()
        setDropOn(null)
        takeTracks(Array.from(e.dataTransfer.files))
      }
    }
    return (
      <li key={node.id} className={parentCrate ? 'relative' : undefined}>
        {renaming === node.id ? (
          <div style={{ paddingLeft: 10 + indent(depth) }} className="pr-2.5">
            <input
              ref={focusField}
              data-testid="source-tree-rename-field"
              aria-label={tr(renameRefused ? 'sources.smart.nameRefused' : 'sources.tree.name')}
              aria-invalid={renameRefused}
              defaultValue={node.name}
              onChange={(e) => setRenameRefused(refusedRename(node, e.currentTarget.value))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRename(node, e.currentTarget.value, false)
                if (e.key === 'Escape') {
                  e.stopPropagation()
                  cancelRename()
                }
              }}
              onBlur={(e) => {
                if (!document.hasFocus()) return
                commitRename(node, e.currentTarget.value, true)
              }}
              className={`h-[27px] w-full rounded-md border bg-[var(--color-field)] px-2 text-xs outline-none ${renameRefused ? 'border-[var(--color-danger)]' : 'border-[var(--color-accent)]'}`}
            />
          </div>
        ) : (
          <button
            type="button"
            data-testid={`source-node-${node.id}`}
            data-list-row
            aria-expanded={isFolder && !emptyFolder ? open : undefined}
            aria-current={selected || undefined}
            onClick={() => {
              if (pendingNode) return
              if (isFolder) toggle(node.id)
              else onSelect(node, folders)
            }}
            draggable={canDrag || undefined}
            onDragStart={(e) => {
              if (!canDrag) return
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData(TREE_NODE_TYPE, node.id)
              setDragging(node.id)
            }}
            onDragEnd={endNodeDrag}
            onPointerEnter={(e) => measureName(e.currentTarget, node.id)}
            onFocus={(e) => measureName(e.currentTarget, node.id)}
            data-dragging={dragging === node.id || undefined}
            onDoubleClick={surco ? () => smart?.onEdit(node.id) : undefined}
            onContextMenu={(e) => {
              if (surco) {
                e.preventDefault()
                menuOpener.current = e.currentTarget
                setTakeOpen(false)
                setMenu({
                  node,
                  x: e.clientX,
                  y: e.clientY,
                  pasteOnly: false,
                  hideOnly: false,
                  copyable: false,
                  copyOnly: false,
                  takeable: false,
                  surco: true,
                  prepare: false,
                })
                return
              }
              if (prepare) {
                if (!prepareNode) return
                e.preventDefault()
                menuOpener.current = e.currentTarget
                setTakeOpen(false)
                setMenu({
                  node,
                  x: e.clientX,
                  y: e.clientY,
                  pasteOnly: false,
                  hideOnly: false,
                  copyable: false,
                  copyOnly: false,
                  takeable: false,
                  surco: false,
                  prepare: true,
                })
                return
              }
              const hideOnly = review && onHideToReview !== undefined
              const copyOnly = !menuEdit && !pasteOnly && !hideOnly
              const takes =
                takeable &&
                (!isFolder ||
                  flattenPlaylists(
                    travellingTree(source, node.children ?? [], false, smart?.idsHere),
                  ).some((h) => !isSeparatorPlaylist(h.node)))
              if (copyOnly && !copyable && !takes && !(all && onLostFiles)) return
              e.preventDefault()
              menuOpener.current = e.currentTarget
              setTakeOpen(false)
              setMenu({
                node,
                x: e.clientX,
                y: e.clientY,
                pasteOnly: !menuEdit && !hideOnly,
                hideOnly,
                copyable,
                copyOnly,
                takeable: takes,
                surco: false,
                prepare: false,
              })
            }}
            data-drop-target={dropOn?.id === node.id || insideHere || undefined}
            onDragOver={dragOver}
            onDragLeave={(e) => {
              // Moving onto the row's own name or count fires a leave on the row itself.
              if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
              setDropOn((d) => (d?.id === node.id ? null : d))
              if (isTreeNodeDrag(e)) setDropAt(null)
            }}
            onDrop={drop}
            style={{ paddingLeft: 10 + indent(depth) }}
            className={`flex h-[28px] w-full items-center gap-1.5 rounded-md compact:h-6 pr-2.5 text-left text-section ${
              selected
                ? 'is-source-selected bg-[var(--color-source-selected)] text-[var(--color-on-source-selected)]'
                : `${isFolder ? 'text-fg' : 'text-fg-muted'} hover:bg-[var(--color-hover)]`
            } ${isFolder ? 'font-medium' : ''} ${dragging === node.id ? 'opacity-50' : ''} ${
              dropOn?.id === node.id || insideHere
                ? 'outline-dashed outline-1 -outline-offset-1 outline-[var(--color-accent)]'
                : ''
            }`}
          >
            {divider ? (
              <>
                <hr
                  data-testid={`source-node-separator-${node.id}`}
                  className="h-px w-full border-0 bg-[var(--color-line)]"
                />
                <span className="sr-only">{node.name}</span>
              </>
            ) : (
              <>
                {isFolder &&
                  (emptyFolder ? (
                    <span className="w-3 shrink-0" />
                  ) : (
                    <Chevron size={12} className="shrink-0 text-fg-faint" aria-hidden="true" />
                  ))}
                {parentCrate && <span className="w-3 shrink-0" />}
                {recent && (
                  <Clock
                    size={13}
                    data-testid="source-node-recent-icon"
                    className="shrink-0 text-fg-faint"
                    aria-hidden="true"
                  />
                )}
                {review && (
                  <History
                    size={13}
                    data-testid="source-node-review-icon"
                    className="shrink-0 text-fg-faint"
                    aria-hidden="true"
                  />
                )}
                {prepare && (
                  <ListPlus
                    size={13}
                    data-testid="source-node-prepare-icon"
                    className="shrink-0 text-fg-faint"
                    aria-hidden="true"
                  />
                )}
                {all && (
                  <Library
                    size={13}
                    data-testid="source-node-all-icon"
                    className="shrink-0 text-fg-faint"
                    aria-hidden="true"
                  />
                )}
                {nativeSmart && (
                  <ListFilter
                    size={13}
                    data-testid="source-node-smart-icon"
                    className="shrink-0 text-fg-faint"
                    aria-hidden="true"
                  />
                )}
                {surco && (
                  <ListFilter
                    size={13}
                    role="img"
                    aria-label={tr('sources.smart.title')}
                    data-testid="source-node-surco-smart-icon"
                    className="shrink-0 text-fg-faint"
                  />
                )}
                {matching && (
                  <MatchingIcon
                    size={13}
                    data-testid="source-node-matching-icon"
                    className="shrink-0 text-fg-faint"
                  />
                )}
                <span
                  data-node-name
                  dir="auto"
                  className={`min-w-0 truncate ${node.name.trim() === '' ? 'text-fg-faint' : ''}`}
                >
                  {node.name.trim() === '' ? tr('sources.tree.unnamed') : node.name}
                </span>
                <Tooltip label={cutName === node.id ? node.name : ''} />
                {trail && <span className="min-w-0 truncate text-xs text-fg-faint">{trail}</span>}
                {dropOn?.id === node.id ? (
                  <span
                    data-testid="source-drop-count"
                    className="ml-auto text-xs tabular-nums text-[var(--color-accent)]"
                  >
                    {`+${formatCount(dropOn.count, i18n.language)}`}
                  </span>
                ) : (
                  !isFolder && (
                    <span
                      data-testid={`source-node-count-${node.id}`}
                      className="ml-auto flex items-center gap-1.5 text-xs tabular-nums text-fg-faint"
                    >
                      {missingFiles?.[`${source}:${node.id}`] ? (
                        <MissingFilesDot
                          testid={`source-node-missing-${node.id}`}
                          label={tr('sources.missing', {
                            count: missingFiles[`${source}:${node.id}`],
                            name: node.name,
                          })}
                        />
                      ) : null}
                      {node.count !== undefined && formatCount(node.count, i18n.language)}
                    </span>
                  )
                )}
              </>
            )}
          </button>
        )}
        {parentCrate && renaming !== node.id && (
          <button
            type="button"
            data-testid={`source-node-expand-${node.id}`}
            aria-label={tr('sources.tree.subcrates', { name: node.name })}
            aria-expanded={open}
            onClick={() => toggle(node.id)}
            onDragOver={dragOver}
            onDrop={drop}
            style={{ left: 8 + indent(depth) }}
            className="press absolute top-[6px] flex h-4 w-4 items-center justify-center rounded text-fg-faint after:absolute after:-inset-1.5 after:content-[''] hover:text-fg"
          >
            <Chevron size={12} aria-hidden="true" />
          </button>
        )}
        {((expandable && open) || creating?.parentId === node.id) && (
          <ul>
            {childRows(node.children ?? [], node.id, depth + 1, [...folders, node.name])}
            {nameField(node.id, depth + 1)}
          </ul>
        )}
      </li>
    )
  }

  const handoff = useSkeletonHandoff(
    !missing && !failed && !nodes,
    !missing && !!nodes && !(nodes.length === 0 && !creating) && !(hits && hits.length === 0),
  )
  let body: React.ReactNode
  if (missing)
    body = (
      <p data-testid="source-tree-missing" className="px-3 text-xs text-fg-faint">
        {tr(`sources.notFound.${source}`)}
      </p>
    )
  // Only a tree never read says it failed; a failed re-read keeps the one already shown.
  else if (failed && !nodes)
    body = (
      <p data-testid="source-tree-failed" className="px-3 text-xs text-fg-faint">
        {tr(`sources.failed.${source}`)}
      </p>
    )
  else if (!nodes)
    body = (
      <div data-testid="source-tree-loading" role="status" className="relative overflow-hidden">
        <span className="sr-only">{tr('sources.loading')}</span>
        {SKELETON_NAME_WIDTHS.map((width, i) => (
          <div
            key={width}
            data-testid="source-tree-skeleton-row"
            aria-hidden="true"
            className="flex h-[28px] items-center gap-1.5 pr-2.5 pl-2.5"
            style={{ opacity: 1 - i * 0.09 }}
          >
            <span className="h-2.5 rounded bg-[var(--color-panel-2)]" style={{ width }} />
            <span className="ml-auto h-2 w-5 rounded bg-[var(--color-panel-2)]" />
          </div>
        ))}
        <span
          aria-hidden="true"
          className="spectrum-scan pointer-events-none absolute inset-y-0 left-0 w-1/3"
        />
      </div>
    )
  else if (nodes.length === 0 && !creating)
    body = <p className="px-3 text-xs text-fg-faint">{tr('sources.empty')}</p>
  else if (hits && hits.length === 0)
    body = <p className="px-3 text-xs text-fg-faint">{tr('sources.noMatch')}</p>
  else if (hits)
    body = (
      <ul data-testid="source-tree-content" {...handoff}>
        {hits.map((h) => row(h.node, 0, h.folders, 'root', [], h.folders.join(' › ')))}
      </ul>
    )
  else
    body = (
      <ul data-testid="source-tree-content" {...handoff}>
        {childRows(nodes, 'root', 0, [])}
        {nameField('root', 0)}
      </ul>
    )

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: swallows drops that miss a playlist; nothing to operate here
    <div
      ref={treeRef}
      data-testid="source-tree"
      onDrop={(e) => {
        // A drop that misses a playlist (a folder, the gaps, the title, the search box) must
        // not fall through to the window, whose drop imports the files into the list.
        if (!edit) return
        e.preventDefault()
        e.stopPropagation()
        setDropOn(null)
      }}
      style={{ width }}
      className="flex shrink-0 flex-col border-r border-[var(--color-line)] bg-[var(--color-ink)]"
    >
      <div className="flex items-center gap-1 px-3 pt-3 pb-2">
        <span className="text-sm font-semibold">{title}</span>
        {(edit || smart || onExportUsb || compactSearch) && (
          <span className="ml-auto flex gap-0.5">
            {compactSearch && (
              <button
                type="button"
                ref={searchToggleRef}
                data-testid="tree-search-toggle"
                aria-label={tr('sources.search')}
                aria-pressed={searchShown}
                onClick={() => {
                  if (query !== '') searchRef.current?.focus()
                  else {
                    setSearchOpen(!searchOpen)
                    if (searchOpen) searchToggleRef.current?.focus()
                  }
                }}
                className="press rounded p-1 text-fg-faint hover:bg-[var(--color-hover)] hover:text-fg"
              >
                <Search size={14} aria-hidden="true" />
                <Tooltip label={tr('sources.search')} />
              </button>
            )}
            {onExportUsb && (
              <button
                type="button"
                data-testid="source-tree-export-usb"
                aria-label={tr('sources.tree.exportUsb')}
                onClick={onExportUsb}
                className="press rounded p-1 text-fg-faint hover:bg-[var(--color-hover)] hover:text-fg"
              >
                <Usb size={14} aria-hidden="true" />
                <Tooltip label={tr('sources.tree.exportUsb')} />
              </button>
            )}
            {edit && (
              <button
                type="button"
                data-testid="source-tree-new-playlist"
                aria-label={tr(edit.crates ? 'sources.tree.newCrate' : 'sources.tree.newPlaylist')}
                onClick={() => startCreating('root', false)}
                className="press rounded p-1 text-fg-faint hover:bg-[var(--color-hover)] hover:text-fg"
              >
                <ListPlus size={14} aria-hidden="true" />
                <Tooltip
                  label={tr(edit.crates ? 'sources.tree.newCrate' : 'sources.tree.newPlaylist')}
                />
              </button>
            )}
            {smart && (
              <button
                type="button"
                data-testid="source-tree-new-smart"
                aria-label={tr('sources.smart.new')}
                disabled={!smart.canCreate}
                onClick={() => smart.onCreate('root')}
                className={`press rounded p-1 text-fg-faint ${
                  smart.canCreate ? 'hover:bg-[var(--color-hover)] hover:text-fg' : 'opacity-40'
                }`}
              >
                <svg
                  width={14}
                  height={14}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M3 6h11M6 12h8M9 18h5M19 4v6M16 7h6" />
                </svg>
                <Tooltip label={tr('sources.smart.new')} />
              </button>
            )}
            {edit && !edit.crates && edit.folders !== false && (
              <button
                type="button"
                data-testid="source-tree-new-folder"
                aria-label={tr('sources.tree.newFolder')}
                onClick={() => startCreating('root', true)}
                className="press rounded p-1 text-fg-faint hover:bg-[var(--color-hover)] hover:text-fg"
              >
                <FolderPlus size={14} aria-hidden="true" />
                <Tooltip label={tr('sources.tree.newFolder')} />
              </button>
            )}
          </span>
        )}
      </div>
      {notice && (
        <p data-testid="source-tree-notice" className="px-3 pb-2 text-xs text-warn">
          {notice}
        </p>
      )}
      {searchShown && (
        <label className="mx-2.5 mb-2 flex h-[30px] items-center gap-1.5 rounded-md border border-[var(--color-input-border)] bg-[var(--color-field)] px-2 text-section has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--color-accent)]">
          <Search size={13} className="text-fg-faint" aria-hidden="true" />
          <input
            ref={searchRef}
            data-testid="source-tree-search"
            aria-label={tr('sources.search')}
            placeholder={tr('sources.search')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Escape' || !compactSearch || query !== '') return
              e.stopPropagation()
              setSearchOpen(false)
              searchToggleRef.current?.focus()
            }}
            className="min-w-0 flex-1 bg-transparent outline-none focus-visible:shadow-none placeholder:text-fg-faint"
          />
        </label>
      )}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-1.5 pt-0.5 pb-2">
        {body}
        {edit?.onMove && nodes && !missing && !hits && (
          // biome-ignore lint/a11y/noStaticElementInteractions: drop target, not a control
          <div
            data-testid="source-tree-drop-end"
            onDragOver={(e) => {
              if (!isTreeNodeDrag(e) || !dragging) return
              if (crateNameTaken(nodes)) {
                setDropAt(null)
                return
              }
              e.preventDefault()
              setDropAt({ parentId: 'root', beforeId: null, inside: false, folders: [] })
            }}
            onDragLeave={(e) => {
              if (isTreeNodeDrag(e)) setDropAt(null)
            }}
            onDrop={(e) => {
              if (isTreeNodeDrag(e)) dropNode(e)
            }}
            className="min-h-[28px] flex-1"
          />
        )}
      </div>
      {menu && (
        <div className="fixed inset-0 z-50">
          <button
            type="button"
            aria-label={tr('common.close')}
            onClick={() => setMenu(null)}
            className="absolute inset-0"
          />
          <div
            ref={(el) => {
              menuRef.current = el
              el?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
            }}
            role="menu"
            aria-label={tr(
              menu.node.kind === 'folder' ? 'sources.tree.folderMenu' : 'sources.tree.menu',
            )}
            data-testid="source-tree-menu"
            onKeyDown={onMenuKeyDown}
            style={{ top: menuAt.y, left: menuAt.x }}
            className={`${MENU_SURFACE} absolute min-w-[190px]`}
          >
            {menu.surco ? (
              <>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="source-tree-edit-smart"
                  onClick={() => {
                    setMenu(null)
                    smart?.onEdit(menu.node.id)
                  }}
                  className="block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-[var(--color-hover)]"
                >
                  {tr('sources.smart.editRules')}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="source-tree-rename"
                  onClick={() => startRename(menu.node)}
                  className="block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-[var(--color-hover)]"
                >
                  {tr('sources.tree.rename')}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="source-tree-duplicate-smart"
                  onClick={() => {
                    setMenu(null)
                    smart?.onDuplicate(menu.node.id)
                  }}
                  className="block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-[var(--color-hover)]"
                >
                  {tr('sources.smart.duplicate')}
                </button>
                <hr className="my-1 h-px border-0 bg-[var(--color-line)]" />
                <button
                  type="button"
                  role="menuitem"
                  data-testid="source-tree-delete"
                  onClick={() => {
                    setDeleting(menu.node)
                    setMenu(null)
                  }}
                  className="block w-full rounded px-3 py-1.5 text-left text-sm text-danger hover:bg-[var(--color-hover)]"
                >
                  {tr('sources.tree.delete')}
                </button>
              </>
            ) : menu.prepare ? (
              <>
                {prepareNode?.onSave && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="source-tree-save-prepare"
                    onClick={() => {
                      setMenu(null)
                      startCreating('root', false, {
                        name: '',
                        onName: (name) => prepareNode.onSave?.(name),
                      })
                    }}
                    className="block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-[var(--color-hover)]"
                  >
                    {tr(
                      edit?.crates ? 'sources.tree.savePrepareCrate' : 'sources.tree.savePrepare',
                    )}
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  data-testid="source-tree-empty-prepare"
                  onClick={() => {
                    focusNeighbourOnClose()
                    prepareNode?.onEmpty()
                    setMenu(null)
                  }}
                  className="block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-[var(--color-hover)]"
                >
                  {tr('sources.tree.emptyPrepare')}
                </button>
              </>
            ) : menu.hideOnly ? (
              <button
                type="button"
                role="menuitem"
                data-testid="source-tree-hide-to-review"
                onClick={() => {
                  focusNeighbourOnClose()
                  onHideToReview?.()
                  setMenu(null)
                }}
                className="block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-[var(--color-hover)]"
              >
                {tr('sources.tree.hideToReview')}
              </button>
            ) : (
              <>
                {!menu.pasteOnly && (menu.node.kind === 'folder' || edit?.crates) && (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="source-tree-new-playlist-inside"
                      onClick={() => createInside(menu.node, false)}
                      className="block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-[var(--color-hover)]"
                    >
                      {tr(
                        edit?.crates
                          ? 'sources.tree.newCrateInside'
                          : 'sources.tree.newPlaylistInside',
                      )}
                    </button>
                    {!edit?.crates && edit?.folders !== false && (
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="source-tree-new-folder-inside"
                        onClick={() => createInside(menu.node, true)}
                        className="block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-[var(--color-hover)]"
                      >
                        {tr('sources.tree.newFolderInside')}
                      </button>
                    )}
                    {smart?.canCreate && (menu.node.kind === 'folder' || edit?.crates) && (
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="source-tree-new-smart-inside"
                        onClick={() => {
                          setMenu(null)
                          setOpened((prev) => new Set([...prev, menu.node.id]))
                          smart.onCreate(menu.node.id)
                        }}
                        className="block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-[var(--color-hover)]"
                      >
                        {tr('sources.smart.new')}
                      </button>
                    )}
                  </>
                )}
                {edit?.onPasteTracklist && !menu.node.smart && !menu.copyOnly && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="source-tree-paste-tracklist"
                    onClick={() => {
                      edit.onPasteTracklist?.(menu.node, menu.node.kind === 'folder')
                      setMenu(null)
                    }}
                    className="block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-[var(--color-hover)]"
                  >
                    {tr(
                      menu.node.kind === 'folder'
                        ? 'sources.tree.newPlaylistFromTracklist'
                        : 'sources.tree.pasteTracklist',
                    )}
                  </button>
                )}
                {menu.copyable && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="source-tree-copy-tracklist"
                    onClick={() => {
                      onCopyTracklist?.(menu.node)
                      setMenu(null)
                    }}
                    className="block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-[var(--color-hover)]"
                  >
                    {tr('sources.tree.copyTracklist')}
                  </button>
                )}
                {edit?.onSession &&
                  !menu.pasteOnly &&
                  (menu.node.kind === 'folder' || edit.crates) && (
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="source-tree-session"
                      onClick={() => {
                        edit.onSession?.(menu.node)
                        setMenu(null)
                      }}
                      className="block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-[var(--color-hover)]"
                    >
                      {tr('sources.tree.newSession')}
                    </button>
                  )}
                {edit?.onFill &&
                  !menu.pasteOnly &&
                  menu.node.kind === 'playlist' &&
                  menu.node.count === 0 && (
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="source-tree-fill-session"
                      onClick={() => {
                        edit.onFill?.(menu.node)
                        setMenu(null)
                      }}
                      className="block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-[var(--color-hover)]"
                    >
                      {tr('sources.tree.fillSession')}
                    </button>
                  )}
                {menu.takeable && (
                  <div className="relative" onPointerLeave={() => setTakeOpen(false)}>
                    <button
                      ref={takeItemRef}
                      type="button"
                      role="menuitem"
                      data-testid="source-tree-take-to"
                      aria-haspopup="menu"
                      aria-expanded={takeOpen}
                      onPointerEnter={() => setTakeOpen(true)}
                      onClick={() => openTake(lastInputWasKeyboard())}
                      className="block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-[var(--color-hover)] aria-expanded:bg-[var(--color-hover)]"
                    >
                      {`${tr('sources.menu.takeTo')} ›`}
                    </button>
                    {takeOpen && (
                      // The gap from the menu, as the track menu's submenu has, is padding of
                      // this wrapper, so the pointer crossing it never leaves the item.
                      <div
                        ref={takeRef}
                        className={`absolute top-0 ${
                          takeSide === 'right' ? 'left-full pl-1' : 'right-full pr-1'
                        }`}
                      >
                        <div
                          role="menu"
                          aria-label={tr('sources.menu.takeTo')}
                          data-testid="source-tree-take-to-programs"
                          className={`${MENU_SURFACE} min-w-[160px]`}
                        >
                          {takeTargets.map((program) => (
                            <button
                              key={program}
                              type="button"
                              role="menuitem"
                              data-testid={`source-tree-take-to-${program}`}
                              onClick={() => {
                                onTakeTo?.(menu.node, program)
                                setMenu(null)
                              }}
                              className="block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-[var(--color-hover)]"
                            >
                              {LIBRARY_NAME[program]}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
                {menu.node.id === ALL_TRACKS_ID && onLostFiles && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="source-tree-lost-files"
                    onClick={() => {
                      onLostFiles()
                      setMenu(null)
                    }}
                    className="block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-[var(--color-hover)]"
                  >
                    {tr('lostFiles.menu')}
                  </button>
                )}
                {!menu.pasteOnly && edit?.onSort && menuSort && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="source-tree-sort"
                    onClick={() => {
                      edit.onSort?.(menu.node, menuSort)
                      setMenu(null)
                    }}
                    className="block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-[var(--color-hover)]"
                  >
                    {tr('sources.tree.sortByName')}
                  </button>
                )}
                {!menu.pasteOnly && edit?.onRename && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="source-tree-rename"
                    onClick={() => startRename(menu.node)}
                    className="block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-[var(--color-hover)]"
                  >
                    {tr('sources.tree.rename')}
                  </button>
                )}
                {!menu.pasteOnly && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="source-tree-delete"
                    onClick={() => {
                      setDeleting(menu.node)
                      setMenu(null)
                    }}
                    className="block w-full rounded px-3 py-1.5 text-left text-sm text-danger hover:bg-[var(--color-hover)]"
                  >
                    {tr('sources.tree.delete')}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}
      <ModalExit>
        {deleting && (
          <ConfirmDialog
            title={tr(
              smart?.idsHere.has(deleting.id)
                ? 'sources.smart.deleteTitle'
                : edit?.crates
                  ? 'sources.tree.deleteCrateTitle'
                  : 'sources.tree.deleteTitle',
            )}
            message={deleteMessage(deleting)}
            confirmLabel={tr('sources.tree.delete')}
            destructive
            onConfirm={() =>
              smart?.idsHere.has(deleting.id)
                ? smart.onDelete(deleting.id)
                : edit?.onDelete(deleting)
            }
            onClose={() => setDeleting(null)}
          />
        )}
      </ModalExit>
    </div>
  )
})

// The pointer target is wider than the 6px dot, so its tooltip can be found by hovering.
function MissingFilesDot({ testid, label }: { testid: string; label: string }): React.JSX.Element {
  return (
    <span data-testid={testid} role="img" aria-label={label} className="-m-1 p-1">
      <span className="block h-1.5 w-1.5 rounded-full bg-warn" />
      <Tooltip label={label} />
    </span>
  )
}
