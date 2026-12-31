import { FileX2 } from 'lucide-react'
import type React from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { LostTrack } from '../../../shared/lostFiles'
import { formatTime } from '../lib/duration'
import { MENU_SURFACE } from '../lib/floatSurface'

interface Props {
  // Undefined while the library is being read.
  tracks: LostTrack[] | undefined
  failed: boolean
  // No track of the playlist has its file: if none is lost, their drive is not connected.
  unplugged: boolean
  // Tracks of the library on a drive that is not there.
  away: number
  onRepair: (tracks: LostTrack[]) => void
  // Only inside a playlist the program can edit.
  remove?: { label: string; onRemove: (tracks: LostTrack[]) => void }
  // Only in a program Surco can take a track out of.
  onDelete?: (tracks: LostTrack[]) => void
}

const MENU_ITEM =
  'block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-[var(--color-hover)] focus-visible:bg-[var(--color-hover)] focus-visible:outline-none'
const EDGE = 8

// The tracks of a DJ program whose file is gone, where the list would be. They are not rows of
// the list: with no file there is nothing to play, analyse or convert, only a place to repair.
export function LostFilesList({
  tracks,
  failed,
  unplugged,
  away,
  onRepair,
  remove,
  onDelete,
}: Props): React.JSX.Element {
  const { t: tr } = useTranslation()
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  // The row the keyboard is on, the only one Tab stops at.
  const [current, setCurrent] = useState<string | null>(null)
  const anchor = useRef<string | null>(null)
  const rows = useRef(new Map<string, HTMLButtonElement>())
  const menuRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const box = menuRef.current
    if (!menu || !box) return
    const x = Math.max(EDGE, Math.min(menu.x, window.innerWidth - box.offsetWidth - EDGE))
    const y = Math.max(EDGE, Math.min(menu.y, window.innerHeight - box.offsetHeight - EDGE))
    if (x !== menu.x || y !== menu.y) setMenu({ x, y })
    else box.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
  }, [menu])
  useEffect(() => {
    if (!menu) return
    const onKey = (e: KeyboardEvent): void => {
      const items = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
      const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
      if (e.key !== 'Escape' && step === 0) return
      // Its own from here: the app would clear its selection on Esc and move it on the arrows.
      e.preventDefault()
      e.stopPropagation()
      if (step === 0) {
        setMenu(null)
        if (current) rows.current.get(current)?.focus()
        return
      }
      const at = items.indexOf(document.activeElement as HTMLElement)
      items[(at + step + items.length) % items.length]?.focus()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [menu, current])

  if (!tracks || tracks.length === 0)
    return (
      <p
        data-testid={failed ? 'lost-list-error' : tracks ? 'lost-list-none' : 'lost-list-reading'}
        role="status"
        className="p-6 text-center text-xs text-fg-faint"
      >
        {tr(
          failed
            ? 'lostFiles.unreadable'
            : !tracks
              ? 'lostFiles.reading'
              : unplugged
                ? 'lostFiles.unplugged'
                : 'lostFiles.none',
        )}
      </p>
    )

  const chosen = tracks.filter((t) => picked.has(t.contentId))
  const select = (id: string, { meta, shift }: { meta: boolean; shift: boolean }): void => {
    setCurrent(id)
    const from = tracks.findIndex((t) => t.contentId === anchor.current)
    if (shift && from >= 0) {
      const to = tracks.findIndex((t) => t.contentId === id)
      const span = tracks.slice(Math.min(from, to), Math.max(from, to) + 1)
      setPicked(new Set(span.map((t) => t.contentId)))
      return
    }
    anchor.current = id
    const next = new Set(meta ? picked : [])
    if (!next.delete(id)) next.add(id)
    setPicked(next)
  }
  // The keys of the list this one stands in for. Kept from the app, which would move or clear
  // the selection of the rows behind.
  const onRowKey = (e: React.KeyboardEvent, at: number): void => {
    const all = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a'
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (!all && (step === 0 || e.metaKey || e.ctrlKey || e.altKey)) return
    e.preventDefault()
    e.stopPropagation()
    if (all) {
      setPicked(new Set(tracks.map((t) => t.contentId)))
      return
    }
    const next = tracks[at + step]
    if (!next) return
    select(next.contentId, { meta: false, shift: e.shiftKey })
    rows.current.get(next.contentId)?.focus()
  }
  const tabStop = tracks.some((t) => t.contentId === current) ? current : tracks[0].contentId

  return (
    <div data-testid="lost-list">
      <div className="flex min-h-9 items-center gap-2 px-2">
        <span data-testid="lost-list-away" className="min-w-0 flex-1 text-xs text-fg-dim">
          {away > 0 && tr('lostFiles.away', { count: away })}
        </span>
        <button
          type="button"
          data-testid="lost-list-repair"
          onClick={() => onRepair(tracks)}
          className="press -mr-2 shrink-0 rounded-md px-2 py-1 text-xs text-[var(--color-accent)] hover:bg-[var(--color-hover)]"
        >
          {tr('lostFiles.repairAll')}
        </button>
      </div>
      <div
        role="listbox"
        aria-multiselectable="true"
        aria-label={tr('sidebar.filter.lostFiles')}
        className="flex flex-col"
      >
        {tracks.map((t, i) => {
          const selected = picked.has(t.contentId)
          return (
            <button
              key={t.contentId}
              type="button"
              role="option"
              aria-selected={selected}
              ref={(el) => {
                if (el) rows.current.set(t.contentId, el)
                else rows.current.delete(t.contentId)
              }}
              tabIndex={t.contentId === tabStop ? 0 : -1}
              onKeyDown={(e) => onRowKey(e, i)}
              data-testid={`lost-row-${t.contentId}`}
              onClick={(e) =>
                select(t.contentId, { meta: e.metaKey || e.ctrlKey, shift: e.shiftKey })
              }
              onContextMenu={(e) => {
                e.preventDefault()
                if (selected) setCurrent(t.contentId)
                else select(t.contentId, { meta: false, shift: false })
                const box = e.currentTarget.getBoundingClientRect()
                // From the keyboard there is no point to open at.
                const keyed = e.clientX === 0 && e.clientY === 0
                setMenu(
                  keyed ? { x: box.left + 24, y: box.top + 24 } : { x: e.clientX, y: e.clientY },
                )
              }}
              // Off screen the rows are not laid out: an old library can miss thousands.
              className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left [contain-intrinsic-size:auto_80px] [content-visibility:auto] focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-[var(--color-accent)] compact:py-1 ${
                selected ? 'bg-[var(--color-row-selected)]' : 'hover:bg-[var(--color-hover)]/85'
              }`}
            >
              <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-md bg-[var(--color-panel-2)] compact:h-12 compact:w-12">
                <FileX2 className="h-5 w-5 text-fg-faint" aria-hidden="true" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{t.title}</span>
                  {t.durationSec !== undefined && (
                    <span className="shrink-0 text-xs tabular-nums text-fg-dim">
                      {formatTime(t.durationSec)}
                    </span>
                  )}
                </span>
                <span className="truncate text-xs text-fg-dim">{t.artist}</span>
                {/* Cut at the end, unlike in the repair window: the title already names the track, and
                    the folder is what tells the DJ where it was. */}
                <span className="truncate text-xs text-fg-dim">{t.path}</span>
              </span>
            </button>
          )
        })}
      </div>
      {menu &&
        createPortal(
          <div className="fixed inset-0 z-50">
            <button
              type="button"
              data-testid="lost-menu-backdrop"
              aria-label={tr('common.close')}
              onClick={() => setMenu(null)}
              onContextMenu={(e) => {
                e.preventDefault()
                setMenu(null)
                // It covers the list: a right click on another row takes the menu there, as in
                // the list and in Finder.
                const row = document
                  .elementsFromPoint(e.clientX, e.clientY)
                  .find((el) => el !== e.currentTarget && !menuRef.current?.contains(el))
                  ?.closest('[role="option"]')
                row?.dispatchEvent(
                  new MouseEvent('contextmenu', {
                    bubbles: true,
                    cancelable: true,
                    clientX: e.clientX,
                    clientY: e.clientY,
                  }),
                )
              }}
              className="absolute inset-0"
            />
            <div
              ref={menuRef}
              role="menu"
              aria-label={tr('common.trackActions')}
              data-testid="lost-menu"
              style={{ top: menu.y, left: menu.x }}
              className={`${MENU_SURFACE} absolute min-w-[210px] max-w-[320px]`}
            >
              <button
                type="button"
                role="menuitem"
                data-testid="lost-menu-repair"
                onClick={() => {
                  setMenu(null)
                  onRepair(chosen)
                }}
                className={MENU_ITEM}
              >
                {tr('lostFiles.repairPicked', { count: chosen.length })}
              </button>
              {(remove || onDelete) && <hr className="my-1 h-px border-0 bg-[var(--color-line)]" />}
              {remove && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="lost-menu-remove"
                  onClick={() => {
                    setMenu(null)
                    remove.onRemove(chosen)
                  }}
                  className={`${MENU_ITEM} text-danger`}
                >
                  {remove.label}
                </button>
              )}
              {onDelete && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="lost-menu-delete"
                  onClick={() => {
                    setMenu(null)
                    onDelete(chosen)
                  }}
                  className={`${MENU_ITEM} text-danger`}
                >
                  {tr('lostFiles.delete')}
                </button>
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
