import { useQuery, useQueryClient } from '@tanstack/react-query'
import type React from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DjProgram } from '../../../shared/djProgram'
import type { LostMatch, LostRepair, LostTrack } from '../../../shared/lostFiles'
import { useLatest } from '../hooks/useLatest'
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '../lib/buttons'
import { LIBRARY_NAME } from '../lib/reviewLibraries'
import { WINDOW_SCROLL } from '../lib/windowScroll'
import { ModalCloseButton, ModalHeader } from './ModalHeader'
import { ModalShell } from './ModalShell'

interface Props {
  program: DjProgram
  onClose: () => void
}

const WHY = {
  several: 'lostFiles.several',
  different: 'lostFiles.different',
  used: 'lostFiles.used',
  none: 'lostFiles.notFound',
} as const

// The folder gives way first: the name is what tells one file from another.
function PathLine({ path, found }: { path: string; found: boolean }): React.JSX.Element {
  const name = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1
  return (
    <div className={`flex text-xs ${found ? 'text-fg' : 'text-fg-dim'}`}>
      <span className="min-w-0 truncate">{path.slice(0, name)}</span>
      <span className="max-w-full shrink-0 truncate">{path.slice(name)}</span>
    </div>
  )
}

export function LostFilesModal({ program, onClose }: Props): React.JSX.Element {
  const { t: tr } = useTranslation()
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState<'searching' | 'repairing' | null>(null)
  const [matches, setMatches] = useState<Record<string, LostMatch> | null>(null)
  const [outcomes, setOutcomes] = useState<Record<string, LostRepair>>({})
  const [broke, setBroke] = useState(false)
  const [unread, setUnread] = useState<string | null>(null)
  // Read on every opening: files come and go outside Surco.
  const lost = useQuery({
    queryKey: ['lost-files', program],
    queryFn: () => window.api.lostFiles.list(program),
    staleTime: 0,
    gcTime: 0,
  })

  const foundPath = (t: LostTrack): string | null => {
    const match = matches?.[t.contentId]
    return match?.state === 'found' && !t.waiting && !outcomes[t.contentId] ? match.path : null
  }
  const tracks = lost.data?.tracks ?? []
  const ready = tracks.filter((t) => foundPath(t) !== null)
  // What can be repaired first, or a handful found among hundreds would be out of sight.
  const rows = [...ready, ...tracks.filter((t) => foundPath(t) === null)]
  const repaired = Object.values(outcomes).filter((o) => o === 'repaired').length

  const run = async (kind: 'searching' | 'repairing', work: () => Promise<void>): Promise<void> => {
    setBusy(kind)
    setBroke(false)
    setUnread(null)
    try {
      await work()
    } catch {
      setBroke(true)
    } finally {
      setBusy(null)
    }
  }
  const search = (): Promise<void> =>
    run('searching', async () => {
      const result = await window.api.lostFiles.search(program)
      if (!result) return
      setOutcomes({})
      setMatches(result.unread ? null : result.matches)
      setUnread(result.unread ?? null)
    })
  const repair = (): Promise<void> =>
    run('repairing', async () => {
      const done = await window.api.lostFiles.repair(
        program,
        ready.map((t) => t.contentId),
      )
      await lost.refetch()
      setOutcomes((was) => ({ ...was, ...done }))
      void queryClient.invalidateQueries({ queryKey: ['source-playlist', program] })
      void queryClient.invalidateQueries({ queryKey: ['source-collection', program] })
    })

  const stateOf = (t: LostTrack): string | null => {
    if (t.waiting || outcomes[t.contentId] === 'waiting')
      return tr('notices.appliesLater', { program: LIBRARY_NAME[program] })
    if (outcomes[t.contentId] === 'failed') return tr('lostFiles.failed')
    const match = matches?.[t.contentId]
    return match && match.state !== 'found' ? tr(WHY[match.state]) : null
  }
  const failed = lost.isError || broke
  const readOnly = lost.data?.readOnly === true && rows.length > 0
  const problem = failed
    ? tr('lostFiles.unreadable')
    : unread
      ? tr('lostFiles.folderUnread', { folder: unread })
      : null

  const onKey = useLatest((e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return
    // Its own from here: with the window gone, the app would clear the selection on it.
    e.preventDefault()
    if (!busy) onClose()
  })
  useEffect(() => {
    const listener = (e: KeyboardEvent): void => onKey.current(e)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [onKey])

  return (
    <ModalShell
      onClose={busy ? () => {} : onClose}
      backdropTestId="lost-files-backdrop"
      dialogTestId="lost-files-dialog"
      labelledBy="lost-files-title"
      className="flex w-[640px] max-w-[calc(100vw-32px)] flex-col rounded-2xl border border-[var(--color-line-strong)] bg-[var(--color-panel)] p-6"
    >
      <ModalHeader
        id="lost-files-title"
        title={tr('lostFiles.title', { program: LIBRARY_NAME[program] })}
        below={
          lost.data && lost.data.away > 0 ? (
            <p data-testid="lost-files-away" className="mt-0.5 text-xs text-fg-dim">
              {tr('lostFiles.away', { count: lost.data.away })}
            </p>
          ) : undefined
        }
      >
        <ModalCloseButton testid="lost-files-close" onClose={busy ? () => {} : onClose} />
      </ModalHeader>

      <div className="flex h-[400px] min-h-0 flex-col">
        {rows.length === 0 ? (
          <p
            data-testid={
              failed ? 'lost-files-error' : lost.data ? 'lost-files-none' : 'lost-files-reading'
            }
            role="status"
            className="m-auto text-sm text-fg-dim"
          >
            {tr(
              failed ? 'lostFiles.unreadable' : lost.data ? 'lostFiles.none' : 'lostFiles.reading',
            )}
          </p>
        ) : (
          <ul className={WINDOW_SCROLL}>
            {rows.map((t) => {
              const path = foundPath(t)
              const state = stateOf(t)
              return (
                // Off screen the rows are not laid out: an old library can miss thousands.
                <li
                  key={t.contentId}
                  data-testid={`lost-files-row-${t.contentId}`}
                  className="flex items-center gap-3 border-t border-[var(--color-line)] py-2 [contain-intrinsic-size:auto_52px] [content-visibility:auto] first:border-t-0"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-section">
                      {t.artist && `${t.artist} - `}
                      {t.title}
                    </div>
                    <PathLine path={path ?? t.path} found={path !== null} />
                  </div>
                  {path ? (
                    <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-good" />
                  ) : (
                    state && <span className="shrink-0 text-xs text-fg-dim">{state}</span>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <div className="mt-5 flex items-center justify-end gap-2">
        <span
          data-testid="lost-files-done"
          role="status"
          className={`mr-auto text-xs min-w-0 ${problem && rows.length > 0 ? 'text-danger' : 'text-fg-dim'}`}
        >
          {problem && rows.length > 0
            ? problem
            : readOnly
              ? tr('editor.cues.traktor.noCollection')
              : repaired > 0 && tr('lostFiles.repaired', { count: repaired })}
        </span>
        <button
          type="button"
          data-testid="lost-files-search"
          disabled={busy !== null || tracks.length === 0 || readOnly}
          onClick={() => void search()}
          className={ready.length > 0 ? SECONDARY_BUTTON : PRIMARY_BUTTON}
        >
          {tr(
            busy === 'searching'
              ? 'lostFiles.searching'
              : matches
                ? 'lostFiles.searchAgain'
                : 'lostFiles.search',
          )}
        </button>
        {ready.length > 0 && (
          <button
            type="button"
            data-testid="lost-files-repair"
            disabled={busy !== null}
            onClick={() => void repair()}
            className={PRIMARY_BUTTON}
          >
            {busy === 'repairing'
              ? tr('lostFiles.repairing')
              : tr('lostFiles.repair', { count: ready.length })}
          </button>
        )}
      </div>
    </ModalShell>
  )
}
