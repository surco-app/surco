import { AudioWaveform, Check, ListMusic, ShieldAlert, ShieldCheck } from 'lucide-react'
import type React from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlaylistSource } from '../../../shared/types'
import { menuItems, menuStep } from '../lib/menuStep'
import {
  AppleMusicIcon,
  EngineIcon,
  MatchingIcon,
  RekordboxIcon,
  SeratoIcon,
  TraktorIcon,
  VirtualdjIcon,
} from './SourceIcons'
import { Tooltip } from './Tooltip'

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

// The column of places tracks come from, as rekordbox's own side panel has it, with Copias
// pinned at the bottom. The first entry is the working list every import has always landed
// in; then come the DJ libraries found on this machine. A source this machine lacks is not
// drawn at all — the same rule the Apple Music destination follows off macOS — but the rail
// always is, because Copias always has the music files to show.
export function SourceRail({
  sources,
  active,
  onSelect,
  onHide,
  copies,
  width,
  showNames,
  onToggleNames,
  sidebarShown,
  onToggleSidebar,
  dropsInTracks = false,
  player,
}: {
  sources: PlaylistSource[]
  active: PlaylistSource | null
  onSelect: (source: PlaylistSource | null) => void
  onHide: (source: PlaylistSource) => void
  copies: { active: boolean; alert: 'none' | 'warn' | 'danger'; onOpen: () => void }
  width: number
  showNames: boolean
  // Left out where the names cannot show (the player): the choice stays, dimmed.
  onToggleNames?: () => void
  sidebarShown: boolean
  onToggleSidebar: () => void
  dropsInTracks?: boolean
  // Only in the player: the two ways of finding a B from the track on A, and the one on show.
  player?: {
    loaded: boolean
    similarReady: boolean
    onSimilar: () => void
    onPairs: () => void
    // Why A's pairs cannot be listed though A holds a track.
    pairsOff?: string
    view: 'similar' | 'pairs' | null
    // Why Tracks and Music, with no library to read a deck's wave and grid from, cannot be
    // picked while the player is on.
    needsLibrary: string
  }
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

  function hide(source: PlaylistSource): void {
    if (active === source) onSelect(null)
    onHide(source)
    setMenu(null)
  }

  const item = (
    key: string,
    label: string,
    icon: React.ReactNode,
    on: boolean,
    pick: () => void,
    {
      hideable,
      className = '',
      dot,
      dropOver = false,
      testid = `source-rail-${key}`,
      off,
      dimmed = false,
    }: {
      hideable?: PlaylistSource
      className?: string
      dot?: React.ReactNode
      dropOver?: boolean
      testid?: string
      // Why it cannot be used now, while it cannot.
      off?: string
      dimmed?: boolean
    } = {},
  ) => (
    <button
      key={key}
      type="button"
      data-testid={testid}
      aria-pressed={on}
      aria-label={label}
      aria-disabled={off !== undefined || undefined}
      aria-description={off}
      data-dimmed={dimmed || undefined}
      data-drop-over={dropOver || undefined}
      onClick={off === undefined ? pick : undefined}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
        setMenu({ source: hideable ?? null, x: e.clientX, y: e.clientY })
      }}
      onKeyDown={(e) => {
        if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return
        e.preventDefault()
        const box = e.currentTarget.getBoundingClientRect()
        setMenu({ source: hideable ?? null, x: box.right, y: box.top })
      }}
      className={`press ${className} relative flex flex-col items-center justify-center gap-0.5 rounded-lg ${
        showNames ? 'w-[64px] pt-1.5 pb-1 compact:pt-1 compact:pb-0.5' : 'h-10 w-10'
      } ${
        on ? 'bg-[var(--color-accent-soft)] text-fg' : 'text-fg-faint hover:bg-[var(--color-hover)]'
      } ${off !== undefined || dimmed ? 'opacity-40' : ''} drop-rail`}
    >
      {icon}
      {dot}
      {showNames ? (
        <span
          data-testid={`source-rail-label-${key}`}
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
  return (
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
      {item(
        'tracks',
        tr('sources.workingList'),
        <ListMusic size={22} strokeWidth={1.6} aria-hidden="true" />,
        !copies.active && active === null,
        () => onSelect(null),
        { dropOver: dropsInTracks, off: player?.needsLibrary },
      )}
      {sources.map((s) => {
        const Icon = SOURCE_ICON[s]
        return item(
          s,
          tr(`sources.${s}`),
          <Icon size={22} data-testid={`source-rail-icon-${s}`} />,
          !copies.active && active === s,
          () => onSelect(s),
          { hideable: s, off: s === 'appleMusic' ? player?.needsLibrary : undefined },
        )
      })}
      {player && (
        <>
          <hr className="my-1 h-px w-6 shrink-0 border-0 bg-[var(--color-line)]" />
          {item(
            'similar',
            tr('player.soundsLike'),
            <AudioWaveform size={22} strokeWidth={1.6} aria-hidden="true" />,
            player.view === 'similar',
            player.onSimilar,
            {
              testid: 'rail-similar',
              off: player.loaded ? undefined : tr('player.needsA'),
              // Off, the engine is not a dead end: the press asks to turn it on.
              dimmed: !player.similarReady,
            },
          )}
          {item(
            'pairs',
            tr('player.pairs'),
            <MatchingIcon size={22} />,
            player.view === 'pairs',
            player.onPairs,
            { testid: 'rail-pairs', off: player.loaded ? player.pairsOff : tr('player.needsA') },
          )}
        </>
      )}
      {item(
        'copies',
        tr('copies.rail'),
        copies.alert === 'danger' ? (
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
        ),
        copies.active,
        copies.onOpen,
        {
          className: 'mt-auto',
          dot: copies.alert !== 'none' && (
            <span
              data-testid="source-rail-copies-dot"
              data-alert={copies.alert}
              className={`absolute top-1 ${showNames ? 'right-[17px]' : 'right-1'} h-2.5 w-2.5 rounded-full border-2 border-[var(--color-ink)] ${
                copies.alert === 'danger' ? 'bg-[var(--color-danger)]' : 'bg-[var(--color-warn)]'
              }`}
            />
          ),
        },
      )}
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
                  onClick={() => menu.source && hide(menu.source)}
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
  )
}
