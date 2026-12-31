import type React from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { blocksOfRows, type MoveList, type MoveSpot, moveSpots } from '../lib/moveTo'
import { ModalShell } from './ModalShell'
import { SegmentedControl } from './SegmentedControl'

export interface MoveToProps {
  list: MoveList
  // Empty when the tracks come from elsewhere: `adding` then names them and the playlist.
  picked: readonly string[]
  adding?: { count: number; name: string; playlist: string }
  onMove: (spot: MoveSpot, wholeBlocks: boolean) => void
  onClose: () => void
}

const SCOPES = ['track', 'block'] as const

export function MoveToModal({
  list,
  picked,
  adding,
  onMove,
  onClose,
}: MoveToProps): React.JSX.Element {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<(typeof SCOPES)[number]>('track')
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const wholeBlocks = scope === 'block'
  const rowOf = useMemo(() => new Map(list.rows.map((row) => [row.key, row])), [list])
  const pickedSet = useMemo(() => new Set(picked), [picked])
  const moving = useMemo(
    () => (wholeBlocks ? blocksOfRows(list, pickedSet) : picked),
    [wholeBlocks, list, pickedSet, picked],
  )
  const spots = useMemo(
    () => moveSpots(list, pickedSet, wholeBlocks, query),
    [list, pickedSet, wholeBlocks, query],
  )
  const hasBlocks = !adding && list.order.length > list.rows.length
  const optionId = (spot: MoveSpot | undefined): string | undefined =>
    spot && `move-to-option-${spot.after ?? 'start'}`
  const activeId = optionId(spots[active])

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  // As in the palette: virtual focus never scrolls on its own, and jsdom has no scrollIntoView.
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' })
  }, [activeId])

  function pick(spot: MoveSpot | undefined): void {
    if (!spot) return
    onMove(spot, wholeBlocks)
    onClose()
  }

  function onKeyDown(e: React.KeyboardEvent): void {
    // Return and the arrows belong to a Japanese or Chinese keyboard while it composes.
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((a) => Math.min(spots.length - 1, a + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.max(0, a - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      pick(spots[active])
    }
  }

  const heading = adding
    ? t(adding.count === 1 ? 'moveTo.addTitle' : 'moveTo.addTitleMany', adding)
    : moving.length === 1
      ? t('moveTo.title', { name: rowOf.get(moving[0])?.title ?? '' })
      : t('moveTo.titleMany', { count: moving.length })

  return (
    <ModalShell
      onClose={onClose}
      backdropTestId="move-to-backdrop"
      dialogTestId="move-to"
      labelledBy="move-to-title"
      align="top"
      // A step of the palette, where it is usually opened from: it appears as bare as that.
      instant
      className="w-[560px] overflow-hidden rounded-2xl border border-[var(--color-line-strong)] bg-[var(--color-panel)]"
    >
      <div className="flex h-11 items-center gap-4 pt-2 pr-3 pl-4">
        <h2
          id="move-to-title"
          data-testid="move-to-title"
          className="min-w-0 flex-1 truncate text-xs text-fg-muted"
        >
          {heading}
        </h2>
        {hasBlocks && (
          <SegmentedControl
            options={SCOPES}
            value={scope}
            onChange={(next) => {
              setScope(next)
              setActive(0)
              inputRef.current?.focus()
            }}
            testidPrefix="move-to-scope"
            labelFor={(option) =>
              option === 'block' ? t('moveTo.block') : t('moveTo.track', { count: picked.length })
            }
            label={t('moveTo.scope')}
            dense
          />
        )}
      </div>
      <input
        ref={inputRef}
        data-testid="move-to-input"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setActive(0)
        }}
        onKeyDown={onKeyDown}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={spots.length > 0}
        aria-controls="move-to-listbox"
        aria-activedescendant={activeId}
        aria-label={t('moveTo.placeholder')}
        placeholder={t('moveTo.placeholder')}
        className="w-full border-b border-[var(--color-line)] bg-transparent px-4 pt-2 pb-3.5 text-xl outline-none focus-visible:shadow-[inset_0_-2px_0_0_var(--color-accent)]"
      />
      <div
        role="listbox"
        id="move-to-listbox"
        aria-label={t('moveTo.placeholder')}
        className="max-h-[50vh] overflow-y-auto p-2"
      >
        {spots.length === 0 && (
          <p className="px-3 py-6 text-center text-xs text-fg-dim">{t('palette.empty')}</p>
        )}
        {spots.map((spot, i) => {
          const ahead = spot.after === null ? undefined : rowOf.get(spot.after)
          return (
            // biome-ignore lint/a11y/useKeyWithClickEvents: options are operated from the combobox input's keydown (arrows + Enter) via aria-activedescendant, not per-row
            // biome-ignore lint/a11y/useFocusableInteractive: options use virtual focus via aria-activedescendant, so they are intentionally not tab stops
            <div
              key={spot.after ?? 'start'}
              role="option"
              id={optionId(spot)}
              data-testid="move-to-option"
              aria-selected={i === active}
              onClick={() => pick(spot)}
              onMouseMove={() => setActive(i)}
              className={`flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-left text-sm ${
                i === active ? 'bg-[var(--color-accent-soft)]' : ''
              }`}
            >
              <span className="w-8 shrink-0 text-right font-semibold tabular-nums">
                {spot.position}
              </span>
              <span className="min-w-0 flex-1 truncate">
                {ahead ? t('moveTo.after', { name: ahead.title }) : t('moveTo.start')}
              </span>
              {ahead?.artist && (
                <span className="max-w-[40%] shrink-0 truncate text-xs text-fg-dim">
                  {ahead.artist}
                </span>
              )}
            </div>
          )
        })}
      </div>
    </ModalShell>
  )
}
