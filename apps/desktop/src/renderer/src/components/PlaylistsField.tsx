import { ChevronDown } from 'lucide-react'
import type React from 'react'
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlaylistLibrary, RekordboxPlaylistTarget, SourceNode } from '../../../shared/types'
import type { PlaylistsDisabled } from '../lib/fieldSpecs'
import { lastInputWasKeyboard } from '../lib/inputModality'
import { useOpenSettings } from '../lib/openSettingsContext'
import { type PopoverPlacement, popoverPlacement } from '../lib/popoverPlacement'
import { type PlaylistOption, targetKey } from '../lib/rekordboxPlaylists'
import { SOURCE_PROGRAMS } from '../lib/sourcePrograms'
import { playlistIdsUnder } from './CheckTree'
import { chosenIdsOf, PlaylistTree, type Token } from './PlaylistTree'
import { LIBRARY_ICON } from './SourceIcons'
import { Tooltip } from './Tooltip'

const fieldTestId = (library: PlaylistLibrary, testId: string): string =>
  `${SOURCE_PROGRAMS[library].fieldTestIdPrefix}${testId}`

const POPOVER_GAP = 12

function visibleAreaOf(el: HTMLElement): { top: number; bottom: number } {
  for (let at = el.parentElement; at; at = at.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(at).overflowY)) return at.getBoundingClientRect()
  }
  return { top: 0, bottom: window.innerHeight }
}

function whereParts(
  tree: readonly SourceNode[],
  tokens: readonly Token[],
): { key: string; text: string; pending: boolean }[] {
  const ids = chosenIdsOf(tokens)
  const folders = tree.flatMap((node) => {
    if (!node.children?.length) return []
    if (!playlistIdsUnder(node).some((id) => ids.has(id))) return []
    return [{ key: node.id, text: node.name, pending: false }]
  })
  const roots = tree.flatMap((node) =>
    node.kind === 'playlist' && !node.children?.length && ids.has(node.id)
      ? [{ key: node.id, text: node.name, pending: false }]
      : [],
  )
  const pending = tokens.flatMap((t) =>
    t.target.id ? [] : [{ key: targetKey(t.target), text: t.target.name, pending: true }],
  )
  return [...folders, ...roots, ...pending]
}

function TreePopover({
  app,
  tree,
  options,
  tokens,
  locked,
  count,
  onToggle,
  onClose,
}: {
  app: string
  tree: readonly SourceNode[]
  options: readonly PlaylistOption[]
  tokens: readonly Token[]
  locked?: readonly string[]
  count?: number
  onToggle: (target: RekordboxPlaylistTarget, on: boolean) => void
  onClose: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const boxRef = useRef<HTMLDivElement>(null)
  const [keyed] = useState(lastInputWasKeyboard)
  const [place, setPlace] = useState<PopoverPlacement | null>(null)
  useLayoutEffect(() => {
    const box = boxRef.current
    const field = box?.parentElement
    if (!box || !field) return
    const at = field.getBoundingClientRect()
    const area = visibleAreaOf(field)
    setPlace(
      popoverPlacement({
        above: at.top - area.top - POPOVER_GAP,
        below: area.bottom - at.bottom - POPOVER_GAP,
        height: box.offsetHeight,
      }),
    )
  }, [])
  return (
    <div
      ref={boxRef}
      data-testid="playlists-popover"
      data-side={place?.side ?? 'down'}
      data-bare={keyed}
      role="dialog"
      aria-label={tr('editor.playlists.options', { app })}
      style={{ maxHeight: place?.maxHeight }}
      className={`animate-pop-flat absolute right-0 left-0 z-20 flex flex-col overflow-hidden rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-panel)] shadow-[var(--shadow-float)] ${
        place?.side === 'up' ? 'bottom-full mb-1 origin-bottom' : 'top-full mt-1 origin-top'
      }`}
    >
      <PlaylistTree
        tree={tree}
        options={options}
        tokens={tokens}
        locked={locked}
        count={count}
        app={app}
        onToggle={onToggle}
        onEscape={onClose}
      />
    </div>
  )
}

function TreeField({
  library,
  disabled,
  label,
  testId,
  tree,
  options,
  tokens,
  locked,
  count,
  onToggle,
}: {
  library: PlaylistLibrary
  disabled?: PlaylistsDisabled
  label: string
  testId: string
  tree: readonly SourceNode[]
  options: readonly PlaylistOption[]
  tokens: readonly Token[]
  locked?: readonly string[]
  count?: number
  onToggle: (target: RekordboxPlaylistTarget, on: boolean) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const openSettings = useOpenSettings()
  const buttonId = useId()
  const countId = useId()
  const whereId = useId()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const parts = whereParts(tree, tokens)
  const app = tr(`sources.${library}`)
  const Icon = LIBRARY_ICON[library]
  return (
    <div data-testid={fieldTestId(library, testId)} className="group block beside:contents">
      <label
        htmlFor={disabled === 'unconfirmed' ? undefined : buttonId}
        data-testid="playlists-field-label"
        className="mb-1.5 compact:mb-0.5 flex items-center gap-1.5 text-xs font-medium text-fg-dim beside:col-start-1 beside:mb-0 beside:min-h-[34px] compact:beside:min-h-[30px] beside:max-w-32 beside:flex-row-reverse beside:justify-start beside:text-right"
      >
        <span aria-hidden="true">{app}</span>
        <span className="sr-only">{label}</span>
        <Icon size={12} />
      </label>
      <div ref={rootRef} className="relative min-w-0 beside:col-start-2">
        {/* Until the collection is confirmed nothing here can be picked: the field was a
            dead box whose sentence about where to set it up was cut off. A short button
            takes the DJ to that program's settings, the sentence kept for hover. */}
        {disabled === 'unconfirmed' ? (
          <button
            type="button"
            data-testid="playlists-set-up"
            onClick={() => openSettings('programs', library)}
            className="press flex h-[34px] compact:h-[30px] w-full items-center rounded-lg border border-[var(--color-line-strong)] px-2.5 text-sm text-fg-muted hover:bg-[var(--color-line)] hover:text-fg"
          >
            <Tooltip label={tr('editor.playlists.unconfirmed')} />
            {tr('editor.playlists.setUp')}
          </button>
        ) : (
          <button
            ref={buttonRef}
            id={buttonId}
            type="button"
            data-testid="playlists-summary"
            aria-expanded={open}
            aria-haspopup="dialog"
            aria-describedby={tokens.length > 0 ? `${countId} ${whereId}` : countId}
            disabled={disabled === 'checking'}
            onClick={() => setOpen((v) => !v)}
            className={`flex h-[34px] compact:h-[30px] w-full items-center gap-2 rounded-lg border bg-[var(--color-field-rest)] px-2.5 text-left text-sm outline-none transition-colors hover:bg-[var(--color-hover)]/50 focus-visible:border-[var(--color-accent)] disabled:cursor-not-allowed disabled:opacity-40 ${
              open ? 'border-[var(--color-accent)]' : 'border-[var(--color-line-strong)]'
            }`}
          >
            {tokens.length > 0 ? (
              <>
                <span
                  id={countId}
                  data-testid="playlists-count"
                  className="shrink-0 font-medium text-fg"
                >
                  {tr('editor.playlists.count', { count: tokens.length })}
                </span>
                <span
                  id={whereId}
                  data-testid="playlists-where"
                  className="min-w-0 flex-1 truncate text-xs text-fg-faint"
                >
                  {parts.map((p, i) => (
                    <Fragment key={p.key}>
                      {i > 0 && ' · '}
                      {p.pending ? (
                        <span
                          data-testid={`playlists-pending-${p.text}`}
                          data-pending="true"
                          className="text-[var(--color-accent)]"
                        >
                          <Tooltip label={tr('editor.playlists.pending')} />
                          {p.text}
                        </span>
                      ) : (
                        p.text
                      )}
                    </Fragment>
                  ))}
                </span>
              </>
            ) : (
              <span id={countId} className="min-w-0 flex-1 truncate text-fg-faint">
                {tr('editor.playlists.placeholder')}
              </span>
            )}
            <ChevronDown size={12} className="shrink-0 text-fg-faint" aria-hidden="true" />
          </button>
        )}
        {open && (
          <TreePopover
            app={app}
            tree={tree}
            options={options}
            tokens={tokens}
            locked={locked}
            count={count}
            onToggle={onToggle}
            onClose={() => {
              setOpen(false)
              buttonRef.current?.focus()
            }}
          />
        )}
      </div>
    </div>
  )
}

export function PlaylistsField({
  library = 'rekordbox',
  disabled,
  label,
  tree,
  options,
  value,
  locked,
  onChange,
}: {
  library?: PlaylistLibrary
  disabled?: PlaylistsDisabled
  label: string
  tree: SourceNode[]
  options: PlaylistOption[]
  value: RekordboxPlaylistTarget[]
  locked?: readonly string[]
  onChange: (next: RekordboxPlaylistTarget[]) => void
}): React.JSX.Element {
  return (
    <TreeField
      library={library}
      disabled={disabled}
      label={label}
      testId="playlists-field"
      tree={tree}
      options={options}
      tokens={value.map((target) => ({ target, state: 'all' }))}
      locked={locked}
      onToggle={(target, on) =>
        onChange(on ? [...value, target] : value.filter((t) => targetKey(t) !== targetKey(target)))
      }
    />
  )
}

export function PlaylistsBulkField({
  library = 'rekordbox',
  disabled,
  label,
  tree,
  options,
  states,
  locked,
  count,
  onToggle,
}: {
  library?: PlaylistLibrary
  disabled?: PlaylistsDisabled
  label: string
  tree: SourceNode[]
  options: PlaylistOption[]
  states: Token[]
  locked?: readonly string[]
  count?: number
  onToggle: (target: RekordboxPlaylistTarget, on: boolean) => void
}): React.JSX.Element {
  return (
    <TreeField
      library={library}
      disabled={disabled}
      label={label}
      testId="playlists-bulk"
      tree={tree}
      options={options}
      tokens={states}
      locked={locked}
      count={count}
      onToggle={onToggle}
    />
  )
}
