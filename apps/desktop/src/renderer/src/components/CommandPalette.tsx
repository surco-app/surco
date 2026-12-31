import type React from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlaylistSource, SourceNode } from '../../../shared/types'
import { useStableCallback } from '../hooks/useStableCallback'
import {
  COMMAND_GROUP_ORDER,
  type Command,
  filterCommands,
  filterPlaylistCommands,
  filterTrackCommands,
  type PaletteTree,
} from '../lib/commands'
import type { TrackItem } from '../types'
import { ModalShell } from './ModalShell'

interface Props {
  commands: Command[]
  // The visible tracks ⌘K can jump to, and the jump itself. Searching by title/artist
  // turns the palette into a "go to track" launcher on top of the command list. Both are
  // optional and additive: without them the palette is a plain command launcher.
  tracks?: TrackItem[]
  onGoToTrack?: (id: string) => void
  playlists?: PaletteTree[]
  onGoToPlaylist?: (source: PlaylistSource, node: SourceNode, folders: string[]) => void
  // Per-command run counts (command id → count) that float a filtered list's most-used
  // entries to the top, and a callback to record one more run so the counts keep learning.
  usage?: Record<string, number>
  onRunCommand?: (id: string) => void
  onClose: () => void
}

export function CommandPalette({
  commands,
  tracks = [],
  onGoToTrack = () => {},
  playlists = [],
  onGoToPlaylist = () => {},
  usage = {},
  onRunCommand = () => {},
  onClose,
}: Props): React.JSX.Element {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const browsing = query.trim() === ''
  // Browsing lists only what can be done now; a query that names a command that doesn't
  // apply still finds it, dimmed, so it reads as "not now" rather than "not in Surco".
  const commandResults = filterCommands(
    browsing ? commands.filter((c) => c.enabled) : commands,
    query,
    usage,
  )
  const goToTrack = useStableCallback(onGoToTrack)
  const trackResults = useMemo(
    () => filterTrackCommands(tracks, query, goToTrack),
    [tracks, query, goToTrack],
  )
  const playlistResults = filterPlaylistCommands(playlists, query, onGoToPlaylist)
  // Raycast's split between browsing and looking up: with no query the palette is a
  // catalog — sections in the fixed everyday-relevance order, headers where the
  // group changes. A typed query is a lookup — matches rank flat by usage (the
  // frecency filterCommands already applied), because a habitual command must lead
  // no matter which section owns it. Track jumps close the list either way. One
  // flat array keeps the index-based arrow/Enter navigation untouched.
  // A query's dimmed matches close the list, after the playlists and tracks, so the
  // highlight and Enter land on something that runs.
  const results = [
    ...(browsing
      ? COMMAND_GROUP_ORDER.flatMap((g) => commandResults.filter((c) => c.group === g))
      : commandResults.filter((c) => c.enabled)),
    ...playlistResults,
    ...trackResults,
    ...(browsing ? [] : commandResults.filter((c) => !c.enabled)),
  ]
  const activeId = results[active] ? `palette-option-${results[active].id}` : undefined
  // Consecutive results split into sections at each header, so every labelled section can
  // be a named group inside the listbox; a run with no header (a query's flat matches)
  // stays ungrouped. Each entry keeps its flat index for the arrow/Enter navigation.
  const sections: { group?: string; items: { c: Command; i: number }[] }[] = []
  const jump = (c: Command | undefined): boolean =>
    c?.group === 'tracks' || c?.group === 'playlists'
  results.forEach((c, i) => {
    const header = (browsing || jump(c)) && results[i - 1]?.group !== c.group
    // The dimmed commands after the jumps start a run of their own, outside the Tracks group.
    const afterJumps = !browsing && !jump(c) && jump(results[i - 1])
    if (header || afterJumps || sections.length === 0) {
      sections.push({ group: header ? c.group : undefined, items: [] })
    }
    sections[sections.length - 1].items.push({ c, i })
  })

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  // Virtual focus (aria-activedescendant) never scrolls on its own: arrowing below
  // the fold would move the highlight off-screen and Enter would run an invisible
  // command. scrollIntoView is optional-called because jsdom doesn't implement it.
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' })
  }, [activeId])

  function runAt(i: number): void {
    const c = results[i]
    if (c?.enabled) {
      // Only real commands count toward frecency; a track jump ("goto:<id>") is a one-off
      // navigation, not a command whose ranking should stick.
      if (!c.id.startsWith('goto:') && !c.id.startsWith('playlist:')) onRunCommand(c.id)
      c.run()
      onClose()
    }
  }

  function onKeyDown(e: React.KeyboardEvent): void {
    // Return and the arrows belong to a Japanese or Chinese keyboard while it composes.
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((a) => Math.min(results.length - 1, a + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.max(0, a - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      runAt(active)
    }
  }

  return (
    <ModalShell
      onClose={onClose}
      backdropTestId="palette-backdrop"
      label={t('header.palette')}
      align="top"
      // Opened dozens of times a day, usually from the keyboard: it must appear
      // instantly (the Raycast rule) — an entrance here reads as input latency.
      instant
      className="w-[560px] overflow-hidden rounded-2xl border border-[var(--color-line-strong)] bg-[var(--color-panel)]"
    >
      {/* Filtering happens with the focus in the field, so the result count is spoken as it
          changes; empty while browsing, where no query has narrowed anything. */}
      <p data-testid="palette-count" aria-live="polite" className="sr-only">
        {browsing ? '' : t('palette.resultCount', { count: results.length })}
      </p>
      <input
        ref={inputRef}
        data-testid="palette-input"
        value={query}
        onChange={(e) => {
          // A new query re-filters the list, so the highlight follows it back to the
          // top — a stale index would point Enter at an arbitrary surviving command.
          setQuery(e.target.value)
          setActive(0)
        }}
        onKeyDown={onKeyDown}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={results.length > 0}
        aria-controls="palette-listbox"
        aria-activedescendant={activeId}
        aria-label={t('palette.placeholder')}
        placeholder={t('palette.placeholder')}
        className="w-full border-b border-[var(--color-line)] bg-transparent px-4 py-3.5 text-sm outline-none"
      />
      <div
        role="listbox"
        id="palette-listbox"
        aria-label={t('palette.placeholder')}
        className="max-h-[50vh] overflow-y-auto p-2"
      >
        {results.length === 0 && (
          <p className="px-3 py-6 text-center text-xs text-fg-dim">{t('palette.empty')}</p>
        )}
        {sections.map(({ group, items }) => {
          const options = items.map(({ c, i }) => (
            <div key={c.id}>
              {/* biome-ignore lint/a11y/useKeyWithClickEvents: options are operated from the combobox input's keydown (arrows + Enter) via aria-activedescendant, not per-row */}
              {/* biome-ignore lint/a11y/useFocusableInteractive: options use virtual focus via aria-activedescendant, so they are intentionally not tab stops */}
              <div
                role="option"
                id={`palette-option-${c.id}`}
                data-testid="palette-item"
                aria-selected={i === active}
                aria-disabled={!c.enabled}
                onClick={() => runAt(i)}
                onMouseMove={() => setActive(i)}
                // No transition either way: arrowing is a keyboard action repeated all day, and
                // a fade on the row taking the highlight lags the cursor while one on the row
                // losing it leaves a trail behind a held key.
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm ${
                  c.enabled ? 'cursor-pointer' : ''
                } ${i === active ? 'bg-[var(--color-accent-soft)]' : ''}`}
              >
                <span
                  data-testid="palette-item-title"
                  className={`min-w-0 truncate ${c.enabled ? '' : 'opacity-30'}`}
                >
                  {c.title}
                </span>
                {!c.enabled && c.off ? (
                  <span
                    data-testid="palette-item-off"
                    className="ml-4 shrink-0 text-xs text-fg-dim"
                  >
                    {c.off}
                  </span>
                ) : (
                  c.hint && (
                    <span
                      className={`ml-4 shrink-0 text-xs text-fg-dim ${c.enabled ? '' : 'opacity-30'}`}
                    >
                      {c.hint}
                    </span>
                  )
                )}
              </div>
            </div>
          ))
          if (!group) return <div key={items[0].c.id}>{options}</div>
          const headerId = `palette-group-${group}`
          return (
            // biome-ignore lint/a11y/useSemanticElements: a fieldset is a form control group; inside a listbox the ARIA group role is the one that holds options
            <div key={headerId} role="group" aria-labelledby={headerId}>
              <p
                id={headerId}
                role="presentation"
                data-testid="palette-group-header"
                className="px-3 pt-2 pb-1 text-label font-medium text-fg-dim"
              >
                {group === 'tracks' || group === 'playlists'
                  ? t(`palette.${group}`)
                  : t(`palette.groups.${group}`)}
              </p>
              {options}
            </div>
          )
        })}
      </div>
    </ModalShell>
  )
}
