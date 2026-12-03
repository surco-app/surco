import { AudioWaveform, Search, X } from 'lucide-react'
import type React from 'react'
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DjProgram } from '../../../shared/djProgram'
import { EMBEDDING_TOTAL_MB } from '../../../shared/embeddingAssets'
import { keysFit, tempoNear } from '../../../shared/mixable'
import type { CollectionTrack } from '../../../shared/types'
import type { MatchingPartner } from '../lib/matchingPartners'
import { foldText } from '../lib/normalizeText'
import { LIBRARY_NAME } from '../lib/reviewLibraries'
import { SectionBody } from './SectionBody'
import { SectionHeader } from './SectionHeader'
import { MatchingIcon } from './SourceIcons'
import { Tooltip } from './Tooltip'

const RESULTS = 8
export const SIMILAR_SHOWN = 5

function searchCollection(
  collection: readonly CollectionTrack[],
  query: string,
  skip: ReadonlySet<string>,
): CollectionTrack[] {
  const words = foldText(query).split(' ').filter(Boolean)
  if (words.length === 0) return []
  const found: CollectionTrack[] = []
  for (const track of collection) {
    if (track.path === null || skip.has(track.contentId.normalize('NFC'))) continue
    const text = foldText(`${track.artist} ${track.title}`)
    if (!words.every((w) => text.includes(w))) continue
    found.push(track)
    if (found.length === RESULTS) break
  }
  return found
}

function MatchButton({
  testid,
  onClick,
}: {
  testid: string
  onClick: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  return (
    <button
      type="button"
      data-testid={testid}
      onClick={onClick}
      aria-label={tr('trackList.context.matching')}
      className="press relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--color-accent)]/60 text-[var(--color-accent)] hover:bg-[var(--color-accent)] hover:text-[var(--color-on-accent)]"
    >
      <MatchingIcon size={15} />
      <Tooltip label={tr('trackList.context.matching')} />
    </button>
  )
}

export function MatchingSection({
  partners,
  selfId,
  program,
  collection,
  suggested = [],
  similar,
  seedKey,
  seedBpm,
  similarInvite = false,
  onEnableSimilar,
  onDismissSimilar,
  onShowSimilar,
  onPick,
  onRemove,
  onAdd,
  open,
  onToggle,
}: {
  partners: MatchingPartner[]
  selfId: string
  program: DjProgram
  collection: readonly CollectionTrack[] | undefined
  suggested?: readonly { track: CollectionTrack; times: number }[]
  similar?: readonly CollectionTrack[]
  seedKey?: string
  seedBpm?: number
  similarInvite?: boolean
  onEnableSimilar?: () => void
  onDismissSimilar?: () => void
  onShowSimilar?: () => void
  onPick: (partner: MatchingPartner) => void
  onRemove: (partner: MatchingPartner) => void
  onAdd: (track: CollectionTrack) => void
  open: boolean
  onToggle: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLDivElement>(null)
  const skip = useMemo(
    () => new Set([selfId, ...partners.map((p) => p.contentId)].map((id) => id.normalize('NFC'))),
    [selfId, partners],
  )
  // A suggested track is already one click away above; listed again it would take the place
  // of a sound-alike the DJ has not seen.
  const alike = useMemo(() => {
    const offered = new Set(suggested.map(({ track }) => track.contentId.normalize('NFC')))
    return (similar ?? [])
      .filter((t) => {
        const id = t.contentId.normalize('NFC')
        return !skip.has(id) && !offered.has(id)
      })
      .slice(0, SIMILAR_SHOWN)
  }, [similar, skip, suggested])
  const results = useMemo(
    () => (collection ? searchCollection(collection, query, skip) : []),
    [query, collection, skip],
  )
  return (
    <div
      data-testid="matching-section"
      className="mt-6 border-t border-[var(--color-line)] pt-6 compact:mt-3 compact:pt-3"
    >
      <SectionHeader
        sectionId="matching"
        title={tr('editor.matchingTitle')}
        open={open}
        onToggle={onToggle}
        summary={partners.length > 0 ? String(partners.length) : undefined}
      />
      <SectionBody open={open}>
        {partners.length > 0 && (
          <ul className="mt-4 flex flex-col gap-px overflow-hidden rounded-lg bg-[var(--color-line)]">
            {partners.map((p) => (
              <li
                key={p.contentId}
                className="group flex items-center bg-[var(--color-panel)] hover:bg-[var(--color-hover)]"
              >
                <button
                  type="button"
                  data-testid="matching-partner"
                  onClick={() => onPick(p)}
                  className="press flex min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left"
                >
                  <MatchingIcon size={14} className="shrink-0 text-[var(--color-accent)]" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-fg">{p.title}</span>
                    <span className="block truncate text-xs text-fg-dim">{p.artist}</span>
                  </span>
                  {p.key && (
                    <span
                      data-testid="matching-partner-key"
                      className="max-w-[5.5rem] shrink-0 truncate rounded border border-[var(--color-line-strong)] px-1 text-label text-fg-dim"
                    >
                      {p.key}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  data-testid="matching-partner-remove"
                  onClick={() => onRemove(p)}
                  className="press mr-2 shrink-0 rounded px-2 py-1 text-xs text-fg-dim opacity-0 hover:text-fg focus-visible:opacity-100 group-hover:opacity-100"
                >
                  {tr('editor.matchingRemove')}
                </button>
              </li>
            ))}
          </ul>
        )}
        {suggested.length > 0 && (
          <div className="mt-4 flex flex-col gap-1.5">
            <p className="text-xs text-fg-dim">{tr('editor.matchingPlayedWith')}</p>
            {suggested.map(({ track, times }) => (
              <div
                key={track.contentId}
                data-testid="matching-suggested"
                className="flex items-center gap-3 rounded-lg border border-dashed border-[var(--color-accent)]/45 px-3 py-2"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-fg">{track.title}</span>
                  <span className="block truncate text-xs text-fg-dim">
                    {track.artist} · {tr('editor.matchingTimesShort', { count: times })}
                  </span>
                </span>
                <MatchButton testid="matching-suggested-match" onClick={() => onAdd(track)} />
              </div>
            ))}
          </div>
        )}
        {similarInvite ? (
          <div
            data-testid="matching-similar-invite"
            className="mt-4 flex items-center gap-3 rounded-lg border border-dashed border-[var(--color-accent)]/45 px-3 py-2"
          >
            <AudioWaveform
              size={14}
              className="shrink-0 text-[var(--color-accent)]"
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm text-fg">{tr('editor.matchingSimilar')}</span>
              <span className="block truncate text-xs text-fg-dim">
                {tr('editor.matchingSimilarSize', { mb: EMBEDDING_TOTAL_MB })}
              </span>
            </span>
            <button
              type="button"
              data-testid="matching-similar-enable"
              onClick={onEnableSimilar}
              className="press shrink-0 rounded-md border border-[var(--color-accent)]/60 px-2 py-1 text-xs text-[var(--color-accent)] hover:bg-[var(--color-hover)]"
            >
              {tr('editor.matchingSimilarEnable')}
            </button>
            <button
              type="button"
              data-testid="matching-similar-dismiss"
              onClick={onDismissSimilar}
              aria-label={tr('sources.matchingDismiss')}
              className="press relative flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-fg-dim hover:bg-[var(--color-hover)] hover:text-fg"
            >
              <X className="h-3 w-3" aria-hidden="true" />
              <Tooltip label={tr('sources.matchingDismiss')} />
            </button>
          </div>
        ) : (
          alike.length > 0 && (
            <div data-testid="matching-similar" className="mt-4 flex flex-col gap-1.5">
              <p className="text-xs text-fg-dim">{tr('editor.matchingSimilar')}</p>
              {alike.map((track) => {
                const fits = keysFit(track.key, seedKey)
                const near = tempoNear(track.bpm, seedBpm)
                return (
                  <div
                    key={track.contentId}
                    className="flex items-center gap-3 rounded-lg border border-dashed border-[var(--color-accent)]/45 px-3 py-2"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-fg">{track.title}</span>
                      <span className="block truncate text-xs text-fg-dim">{track.artist}</span>
                    </span>
                    <span className="flex w-9 shrink-0 justify-end">
                      {track.key && (
                        <span
                          data-testid="matching-similar-key"
                          data-fits={fits}
                          className={`max-w-9 truncate rounded border px-1 text-label ${
                            fits
                              ? 'border-[var(--color-accent)]/60 text-[var(--color-accent)]'
                              : 'border-[var(--color-line-strong)] text-fg-dim'
                          }`}
                        >
                          {track.key}
                        </span>
                      )}
                    </span>
                    <span
                      data-testid="matching-similar-bpm"
                      data-near={near}
                      className={`w-[26px] shrink-0 text-right text-xs tabular-nums ${
                        near ? 'text-fg-dim' : 'text-fg-faint'
                      }`}
                    >
                      {track.bpm ? Math.round(track.bpm) : ''}
                    </span>
                    <MatchButton testid="matching-similar-match" onClick={() => onAdd(track)} />
                  </div>
                )
              })}
              {onShowSimilar && (
                <button
                  type="button"
                  data-testid="matching-similar-more"
                  onClick={onShowSimilar}
                  className="press self-start rounded px-1 py-0.5 text-xs text-fg-dim hover:text-fg"
                >
                  {tr('sources.matchingMore')}
                </button>
              )}
            </div>
          )
        )}
        <div ref={searchRef} className="mt-3 flex flex-col gap-1.5">
          <label className="flex items-center gap-2 rounded-md border border-[var(--color-input-border)] bg-[var(--color-field)] px-2.5 py-1.5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--color-accent)]">
            <Search size={14} className="shrink-0 text-fg-faint" aria-hidden="true" />
            <input
              data-testid="matching-search"
              aria-label={tr('editor.matchingSearch', { program: LIBRARY_NAME[program] })}
              placeholder={tr('editor.matchingSearch', { program: LIBRARY_NAME[program] })}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && query !== '') {
                  e.stopPropagation()
                  setQuery('')
                }
              }}
              onBlur={(e) => {
                if (!searchRef.current?.contains(e.relatedTarget)) setQuery('')
              }}
              className="min-w-0 flex-1 bg-transparent text-sm text-fg outline-none focus-visible:shadow-none placeholder:text-fg-faint"
            />
          </label>
          {results.length > 0 && (
            <ul className="flex flex-col overflow-hidden rounded-lg border border-[var(--color-line)]">
              {results.map((track) => (
                <li key={track.contentId}>
                  <button
                    type="button"
                    data-testid="matching-result"
                    onClick={() => {
                      setQuery('')
                      onAdd(track)
                    }}
                    className="press flex w-full min-w-0 flex-col px-3 py-1.5 text-left hover:bg-[var(--color-hover)]"
                  >
                    <span className="truncate text-sm text-fg">{track.title}</span>
                    <span className="truncate text-xs text-fg-dim">{track.artist}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SectionBody>
    </div>
  )
}
