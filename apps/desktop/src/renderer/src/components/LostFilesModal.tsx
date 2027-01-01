import { useQueryClient } from '@tanstack/react-query'
import type React from 'react'
import { Fragment, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DjProgram } from '../../../shared/djProgram'
import type { LostMatch, LostRepair, LostSearch, LostTrack } from '../../../shared/lostFiles'
import { useLatest } from '../hooks/useLatest'
import { useLostFiles } from '../hooks/useLostFiles'
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '../lib/buttons'
import { formatTime } from '../lib/duration'
import { LIBRARY_NAME } from '../lib/reviewLibraries'
import { WINDOW_SCROLL } from '../lib/windowScroll'
import { ModalCloseButton, ModalHeader } from './ModalHeader'
import { ModalShell } from './ModalShell'

interface Props {
  program: DjProgram
  // Only these tracks, picked in the list; all of them without it.
  ids?: ReadonlySet<string>
  onClose: () => void
}

const WHY = {
  several: 'lostFiles.several',
  different: 'lostFiles.different',
  used: 'lostFiles.used',
  none: 'lostFiles.notFound',
  unread: 'lostFiles.fileUnread',
} as const

// The folder gives way first: the name is what tells one file from another.
function PathLine({ path, className }: { path: string; className: string }): React.JSX.Element {
  const name = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1
  return (
    <div className={`flex text-xs ${className}`}>
      <span className="min-w-0 truncate">{path.slice(0, name)}</span>
      <span className="max-w-full shrink-0 truncate">{path.slice(name)}</span>
    </div>
  )
}

// The folder a file was in. A library keeps the paths of the computer that wrote it.
const folderOf = (path: string): string =>
  path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')))

export function LostFilesModal({ program, ids, onClose }: Props): React.JSX.Element {
  const { t: tr } = useTranslation()
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState<'searching' | 'choosing' | 'repairing' | null>(null)
  const [matches, setMatches] = useState<Record<string, LostMatch> | null>(null)
  const [outcomes, setOutcomes] = useState<Record<string, LostRepair>>({})
  const [broke, setBroke] = useState(false)
  const [unread, setUnread] = useState<string | null>(null)
  // Read on every opening: files come and go outside Surco.
  const lost = useLostFiles(program, true)

  const foundPath = (t: LostTrack): string | null => {
    const match = matches?.[t.contentId]
    return match?.state === 'found' && !t.waiting && !outcomes[t.contentId] ? match.path : null
  }
  const tracks = (lost.data?.tracks ?? []).filter((t) => !ids || ids.has(t.contentId))
  const ready = tracks.filter((t) => foundPath(t) !== null)
  // What can be repaired first, or a handful found among hundreds would be out of sight.
  const rows = [...ready, ...tracks.filter((t) => foundPath(t) === null)]
  const groups = new Map<string, LostTrack[]>()
  for (const t of rows) groups.set(folderOf(t.path), [...(groups.get(folderOf(t.path)) ?? []), t])
  // Where to look for them is still to be said.
  const unfound = tracks.filter((t) => foundPath(t) === null && !t.waiting)
  const repaired = Object.values(outcomes).filter((o) => o === 'repaired').length

  const run = async (
    kind: 'searching' | 'choosing' | 'repairing',
    work: () => Promise<void>,
  ): Promise<void> => {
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
  const search = (
    look: (program: DjProgram, ids: string[]) => Promise<Omit<LostSearch, 'folder'> | null>,
  ): Promise<void> =>
    run('searching', async () => {
      const asked = unfound.map((t) => t.contentId)
      const result = await look(program, asked)
      if (!result) return
      setOutcomes({})
      // What was known of the tracks asked for is forgotten there too, even when a folder that
      // could not be read says nothing new of them.
      setMatches((was) => {
        const next = { ...was }
        for (const id of asked) delete next[id]
        return { ...next, ...result.matches }
      })
      setUnread(result.unread ?? null)
    })
  // A renamed file is never found by its name. Only with one track in the window: a file cannot
  // be the one of several.
  const alone = tracks.length === 1 && !tracks[0].waiting ? tracks[0].contentId : null
  const choose = (id: string): Promise<void> =>
    run('choosing', async () => {
      const match = await window.api.lostFiles.choose(program, id)
      if (!match) return
      setOutcomes({})
      setMatches((was) => ({ ...was, [id]: match }))
    })
  // The files are often still in the folder they were, one folder deeper: looked at before the
  // DJ is asked for another.
  const lookedBefore = useRef(false)
  const lookBefore = useLatest(() => {
    if (lookedBefore.current || !lost.data) return
    lookedBefore.current = true
    if (unfound.length > 0 && !lost.data.readOnly) void search(window.api.lostFiles.searchBefore)
  })
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the list arrives
  useEffect(() => lookBefore.current(), [lost.data])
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

  const otherLength = (t: LostTrack): string | null => {
    const match = matches?.[t.contentId]
    return match?.state === 'found' && match.otherLengthSec && t.durationSec
      ? tr('lostFiles.otherLength', {
          length: formatTime(match.otherLengthSec),
          was: formatTime(t.durationSec),
        })
      : null
  }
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
    if (busy !== 'repairing') onClose()
  })
  useEffect(() => {
    const listener = (e: KeyboardEvent): void => onKey.current(e)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [onKey])

  return (
    <ModalShell
      onClose={busy === 'repairing' ? () => {} : onClose}
      backdropTestId="lost-files-backdrop"
      dialogTestId="lost-files-dialog"
      labelledBy="lost-files-title"
      className="flex w-[640px] max-w-[calc(100vw-32px)] flex-col rounded-2xl border border-[var(--color-line-strong)] bg-[var(--color-panel)] p-6"
    >
      <ModalHeader
        id="lost-files-title"
        title={tr('lostFiles.title', { program: LIBRARY_NAME[program] })}
        below={
          !ids && lost.data && lost.data.away > 0 ? (
            <p data-testid="lost-files-away" className="mt-0.5 text-xs text-fg-dim">
              {tr('lostFiles.away', { count: lost.data.away })}
            </p>
          ) : undefined
        }
      >
        <ModalCloseButton
          testid="lost-files-close"
          onClose={busy === 'repairing' ? () => {} : onClose}
        />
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
            {ids && repaired > 0 && !failed
              ? tr('lostFiles.repaired', { count: repaired })
              : tr(
                  failed
                    ? 'lostFiles.unreadable'
                    : lost.data
                      ? 'lostFiles.none'
                      : 'lostFiles.reading',
                )}
          </p>
        ) : (
          <ul className={WINDOW_SCROLL}>
            {[...groups].map(([folder, inFolder]) => (
              <Fragment key={folder}>
                <li
                  data-testid="lost-files-folder"
                  className="truncate pt-4 pb-1 text-xs text-fg-muted first:pt-1"
                >
                  {folder}
                </li>
                {inFolder.map((t) => {
                  const path = foundPath(t)
                  const state = stateOf(t)
                  return (
                    // Off screen the rows are not laid out: an old library can miss thousands.
                    <li
                      key={t.contentId}
                      data-testid={`lost-files-row-${t.contentId}`}
                      className="flex items-center gap-3 border-t border-[var(--color-line)] py-2 [contain-intrinsic-size:auto_52px] [content-visibility:auto]"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-section">
                          {t.artist && `${t.artist} - `}
                          {t.title}
                        </div>
                        <PathLine
                          path={path ?? t.path}
                          className={path === null ? 'text-fg-dim' : 'text-fg'}
                        />
                      </div>
                      {path && otherLength(t) ? (
                        <span className="shrink-0 text-xs text-warn">{otherLength(t)}</span>
                      ) : path ? (
                        <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-good" />
                      ) : (
                        state && <span className="shrink-0 text-xs text-fg-dim">{state}</span>
                      )}
                    </li>
                  )
                })}
              </Fragment>
            ))}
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
        {alone !== null && (
          <button
            type="button"
            data-testid="lost-files-choose"
            disabled={busy !== null || readOnly}
            onClick={() => void choose(alone)}
            className={SECONDARY_BUTTON}
          >
            {tr('lostFiles.choose')}
          </button>
        )}
        <button
          type="button"
          data-testid="lost-files-search"
          disabled={busy !== null || unfound.length === 0 || readOnly}
          onClick={() => void search(window.api.lostFiles.search)}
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
