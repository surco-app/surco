import { Check, ListMusic, ShieldAlert, ShieldCheck } from 'lucide-react'
import type React from 'react'
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlaylistSource } from '../../../../shared/types'
import { menuItems, menuStep } from '../../lib/menuStep'
import {
  AppleMusicIcon,
  EngineIcon,
  MatchingIcon,
  RekordboxIcon,
  SeratoIcon,
  TraktorIcon,
  VirtualdjIcon,
} from '../SourceIcons'
import { Tooltip } from '../Tooltip'

// Each program's own mark, the thing a DJ already recognises from the Dock, with its name
// in small type under it. Drawn in the rail's colour, not the apps' own.
export const SOURCE_ICON: Record<PlaylistSource, typeof AppleMusicIcon> = {
  appleMusic: AppleMusicIcon,
  rekordbox: RekordboxIcon,
  engine: EngineIcon,
  traktor: TraktorIcon,
  serato: SeratoIcon,
  virtualdj: VirtualdjIcon,
}

const RailContext = createContext<{
  showNames: boolean
  openMenu: (source: PlaylistSource | null, x: number, y: number) => void
}>({ showNames: false, openMenu: () => {} })

// The column of places tracks come from, as rekordbox's own side panel has it. Each view
// composes the icons it needs inside it; the rail itself only lays them out and owns the
// right-click menu every icon shares.
export function Rail({
  width,
  showNames,
  onToggleNames,
  sidebarShown,
  onToggleSidebar,
  onHide,
  children,
}: {
  width: number
  showNames: boolean
  // Left out where the names cannot show (the player): the choice stays, dimmed.
  onToggleNames?: () => void
  sidebarShown: boolean
  onToggleSidebar: () => void
  onHide: (source: PlaylistSource) => void
  children: React.ReactNode
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const [menu, setMenu] = useState<{
    source: PlaylistSource | null
    x: number
    y: number
  } | null>(null)
  const itemRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x: 0, y: 0 })
  const openerRef = useRef<HTMLElement | null>(null)

  useLayoutEffect(() => {
    const el = menuRef.current
    if (!menu || !el) return
    const { width, height } = el.getBoundingClientRect()
    setPos({
      x: Math.max(8, Math.min(menu.x, window.innerWidth - width - 8)),
      y: Math.max(8, Math.min(menu.y, window.innerHeight - height - 8)),
    })
  }, [menu])

  useEffect(() => {
    if (!menu) return
    openerRef.current = document.activeElement as HTMLElement | null
    itemRef.current?.focus()
    return () => openerRef.current?.focus?.()
  }, [menu])

  const openMenu = (source: PlaylistSource | null, x: number, y: number): void =>
    setMenu({ source, x, y })

  return (
    <RailContext.Provider value={{ showNames, openMenu }}>
      <nav
        data-testid="source-rail"
        data-toast-anchor
        aria-label={tr('sources.rail')}
        style={{ width }}
        onContextMenu={(e) => {
          e.preventDefault()
          setMenu({ source: null, x: e.clientX, y: e.clientY })
        }}
        className="scrollbar-none flex shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-[var(--color-line)] bg-[var(--color-ink)] pt-2.5 pb-2.5"
      >
        {children}
        {menu && (
          <div className="fixed inset-0 z-50">
            <button
              type="button"
              data-testid="source-rail-menu-backdrop"
              aria-label={tr('common.close')}
              onClick={() => setMenu(null)}
              onContextMenu={(e) => {
                e.preventDefault()
                e.stopPropagation()
                setMenu(null)
              }}
              className="absolute inset-0"
            />
            <div
              ref={menuRef}
              role="menu"
              aria-label={tr('sources.rail')}
              data-testid="source-rail-menu"
              onContextMenu={(e) => {
                e.preventDefault()
                e.stopPropagation()
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape' || e.key === 'Tab') {
                  e.preventDefault()
                  e.stopPropagation()
                  setMenu(null)
                  return
                }
                const items = menuItems(menuRef.current, '[role^="menuitem"]')
                const next = menuStep(
                  e.key,
                  items.indexOf(document.activeElement as HTMLElement),
                  items.length,
                )
                if (next === null || items.length === 0) return
                e.preventDefault()
                e.stopPropagation()
                items[next].focus()
              }}
              style={{ top: pos.y, left: pos.x }}
              className="absolute min-w-[180px] rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-panel)] p-1 shadow-[var(--shadow-float)]"
            >
              {menu.source && (
                <>
                  <button
                    ref={itemRef}
                    type="button"
                    role="menuitem"
                    data-testid="source-rail-hide"
                    onClick={() => {
                      if (!menu.source) return
                      onHide(menu.source)
                      setMenu(null)
                    }}
                    className="block w-full rounded px-3 py-1.5 text-left text-sm text-fg hover:bg-[var(--color-hover)]"
                  >
                    {tr(`sources.hide.${menu.source}`)}
                  </button>
                  <hr className="my-1 h-px border-0 bg-[var(--color-line)]" />
                </>
              )}
              <button
                ref={menu.source ? undefined : itemRef}
                type="button"
                role="menuitemcheckbox"
                aria-checked={showNames}
                aria-disabled={onToggleNames === undefined || undefined}
                data-testid="source-rail-names"
                onClick={() => {
                  if (!onToggleNames) return
                  setMenu(null)
                  onToggleNames()
                }}
                className="flex w-full items-center gap-2 rounded py-1.5 pr-3 pl-2 text-left text-sm text-fg hover:bg-[var(--color-hover)] aria-disabled:opacity-40 aria-disabled:hover:bg-transparent"
              >
                <Check
                  aria-hidden="true"
                  className={`h-3.5 w-3.5 shrink-0 ${showNames ? '' : 'invisible'}`}
                />
                {tr('view.railNames')}
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="source-rail-toggle-sidebar"
                onClick={() => {
                  setMenu(null)
                  onToggleSidebar()
                }}
                className="flex w-full items-center gap-2 rounded py-1.5 pr-3 pl-2 text-left text-sm text-fg hover:bg-[var(--color-hover)]"
              >
                <span aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                {tr(sidebarShown ? 'view.hideSidebar' : 'view.sidebar')}
              </button>
            </div>
          </div>
        )}
      </nav>
    </RailContext.Provider>
  )
}

export function RailItem({
  id,
  label,
  icon,
  on,
  onPick,
  hideable,
  off,
  dot,
  dropOver = false,
  testid = `source-rail-${id}`,
  end = false,
}: {
  id: string
  label: string
  icon: React.ReactNode
  on: boolean
  onPick: () => void
  hideable?: PlaylistSource
  // Why it cannot be used now, while it cannot.
  off?: string
  dot?: React.ReactNode
  dropOver?: boolean
  testid?: string
  // Pinned to the bottom of the rail, below whatever the view composed above it.
  end?: boolean
}): React.JSX.Element {
  const { showNames, openMenu } = useContext(RailContext)
  return (
    <button
      type="button"
      data-testid={testid}
      aria-pressed={on}
      aria-label={label}
      aria-disabled={off !== undefined || undefined}
      aria-description={off}
      data-drop-over={dropOver || undefined}
      onClick={off === undefined ? onPick : undefined}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
        openMenu(hideable ?? null, e.clientX, e.clientY)
      }}
      onKeyDown={(e) => {
        if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return
        e.preventDefault()
        const box = e.currentTarget.getBoundingClientRect()
        openMenu(hideable ?? null, box.right, box.top)
      }}
      className={`press ${end ? 'mt-auto' : ''} relative flex flex-col items-center justify-center gap-0.5 rounded-lg ${
        showNames ? 'w-[64px] pt-1.5 pb-1 compact:pt-1 compact:pb-0.5' : 'h-10 w-10'
      } ${
        on ? 'bg-[var(--color-accent-soft)] text-fg' : 'text-fg-faint hover:bg-[var(--color-hover)]'
      } ${off !== undefined ? 'opacity-40' : ''} drop-rail`}
    >
      {icon}
      {dot}
      {showNames ? (
        <span
          data-testid={`source-rail-label-${id}`}
          className="max-w-full truncate px-0.5 text-label leading-tight"
        >
          {label}
        </span>
      ) : (
        <Tooltip label={off ? `${label} · ${off}` : label} />
      )}
      {showNames && off && <Tooltip label={off} />}
    </button>
  )
}

// The working list every import has always landed in.
export function RailTracks({
  on,
  onPick,
  dropOver,
}: {
  on: boolean
  onPick: () => void
  dropOver: boolean
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  return (
    <RailItem
      id="tracks"
      label={tr('sources.workingList')}
      icon={<ListMusic size={22} strokeWidth={1.6} aria-hidden="true" />}
      on={on}
      onPick={onPick}
      dropOver={dropOver}
    />
  )
}

// Music and every DJ program behave the same in the rail: a mark, a name, and a Hide in the
// right-click menu.
export function RailSource({
  source,
  on,
  onPick,
}: {
  source: PlaylistSource
  on: boolean
  onPick: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const Icon = SOURCE_ICON[source]
  return (
    <RailItem
      id={source}
      label={tr(`sources.${source}`)}
      icon={<Icon size={22} data-testid={`source-rail-icon-${source}`} />}
      on={on}
      onPick={onPick}
      hideable={source}
    />
  )
}

// What goes with the track on a deck: its saved pairs, its history and its sound-alikes. Off
// only with A empty, never because of the sound engine, as the pairs need none, and never while
// open: Match for B outlives A being emptied, and this is the icon that closes it.
export function RailMatch({
  on,
  onPick,
  loaded,
  deck,
}: {
  on: boolean
  onPick: () => void
  loaded: boolean
  deck: 'a' | 'b'
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  return (
    <RailItem
      id="match"
      label={tr('player.matchFor', { deck: deck.toUpperCase() })}
      icon={<MatchingIcon size={22} />}
      on={on}
      onPick={onPick}
      testid="rail-match"
      off={on || loaded ? undefined : tr('player.needsA')}
    />
  )
}

export function RailBackups({
  active,
  alert,
  onOpen,
}: {
  active: boolean
  alert: 'none' | 'warn' | 'danger'
  onOpen: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const { showNames } = useContext(RailContext)
  return (
    <RailItem
      id="copies"
      label={tr('copies.rail')}
      icon={
        alert === 'danger' ? (
          <ShieldAlert
            size={22}
            strokeWidth={1.6}
            aria-hidden="true"
            data-testid="source-rail-copies-icon"
            data-icon="alert"
          />
        ) : (
          <ShieldCheck
            size={22}
            strokeWidth={1.6}
            aria-hidden="true"
            data-testid="source-rail-copies-icon"
            data-icon="check"
          />
        )
      }
      on={active}
      onPick={onOpen}
      end
      dot={
        alert !== 'none' && (
          <span
            data-testid="source-rail-copies-dot"
            data-alert={alert}
            className={`absolute top-1 ${showNames ? 'right-[17px]' : 'right-1'} h-2.5 w-2.5 rounded-full border-2 border-[var(--color-ink)] ${
              alert === 'danger' ? 'bg-[var(--color-danger)]' : 'bg-[var(--color-warn)]'
            }`}
          />
        )
      }
    />
  )
}

export function RailDivider(): React.JSX.Element {
  return <hr className="my-1 h-px w-6 shrink-0 border-0 bg-[var(--color-line)]" />
}
