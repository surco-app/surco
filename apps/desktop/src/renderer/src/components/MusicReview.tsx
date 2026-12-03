import type { TFunction } from 'i18next'
import {
  ArrowDownUp,
  CaseSensitive,
  ChevronLeft,
  CircleDashed,
  Copy as CopyIcon,
  List,
  ListChecks,
  ListMusic,
  type LucideIcon,
  ShieldAlert,
  SpellCheck,
} from 'lucide-react'
import type React from 'react'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  isWritable,
  type LibraryProgram,
  READ_ONLY_PROGRAMS,
  type ReadOnlyProgram,
} from '../../../shared/djProgram'
import { KEEPS_REPLACED } from '../../../shared/keepsReplaced'
import type { DamageFinding, DamageNote, DamageOutcome, ListMusicStep } from '../../../shared/types'
import {
  type DuplicateCard,
  type IncompleteCard,
  incompleteKey,
  type MusicReview as Review,
  type ReviewFilter,
  type ReviewPhase,
  type ReviewSpellingGroup,
} from '../hooks/useMusicReview'
import { useStableCallback } from '../hooks/useStableCallback'
import { damageKey } from '../lib/damageReview'
import { errorKeyOf } from '../lib/ipcError'
import { ownsKeystroke } from '../lib/keymap'
import { INVISIBLE } from '../lib/musicSpelling'
import { LIBRARY_NAME, TAG_LIBRARIES } from '../lib/reviewLibraries'
import { REVIEW_COPY } from '../lib/reviewSource'
import { DIALOG_BUTTON, DIALOG_CANCEL, DIALOG_OK, DIALOG_PANEL } from './ConfirmDialog'
import {
  DamageCertainty,
  damageAfter,
  damageKindLabel,
  damageNote,
  damageTitle,
} from './DamageDetail'
import { FilterBar, FilterOption } from './FilterBar'
import {
  CoverPlaceholder,
  listRowClass,
  PILL_TEXT,
  PILL_TONE,
  ROW_DETAIL,
  ROW_TITLE,
  ROW_TRAILING,
  ToneBadge,
  TonePill,
} from './ListRow'
import { ModalExit, ModalShell } from './ModalShell'
import { SearchInput } from './SearchInput'
import { Select } from './Select'
import { PrimaryAction } from './Toolbar'
import { Tooltip } from './Tooltip'
import { TopProgressBar } from './TopProgressBar'

const OK = `${DIALOG_BUTTON} ${DIALOG_OK}`

export function fieldsLabel(t: TFunction, group: ReviewSpellingGroup): string {
  return group.fields.length > 1
    ? t('musicReview.bothArtists')
    : t(`musicReview.field.${group.fields[0]}`)
}

function Sheet({
  testId,
  titleId,
  onClose,
  primaryRef,
  children,
}: {
  testId: string
  titleId: string
  onClose: () => void
  primaryRef: React.RefObject<HTMLButtonElement | null>
  children: React.ReactNode
}) {
  useEffect(() => {
    primaryRef.current?.focus()
  }, [primaryRef])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // Captured and prevented: the app's own Escape handler is registered first and
      // skips a handled press, so only the sheet closes.
      e.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])
  return (
    <ModalShell
      onClose={onClose}
      backdropTestId={`${testId}-backdrop`}
      dialogTestId={testId}
      labelledBy={titleId}
      className={`grid gap-3 ${DIALOG_PANEL}`}
    >
      {children}
    </ModalShell>
  )
}

function Confirm({
  review,
  busy,
  onCancel,
}: {
  review: Review
  busy: boolean
  onCancel: () => void
}) {
  const { t, i18n } = useTranslation()
  const copy = REVIEW_COPY[review.kind]
  const { tracks, byField, duplicates } = review.summary
  const note = (n: DamageNote) => damageNote(t, i18n.language, n)
  const damage = Object.entries(review.summary.damage).reduce<Record<string, number>>(
    (out, [kind, n]) => {
      const label = damageKindLabel(kind as DamageFinding['kind'])
      out[label] = (out[label] ?? 0) + (n ?? 0)
      return out
    },
    {},
  )
  const repairs = Object.values(damage).reduce((a, b) => a + b, 0)
  const noMusic = review.kind === 'list' && review.musicConsulted === undefined
  const applyRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  // Duplicates go to the Trash with no undo, so a reflex Enter lands on Cancel, as in
  // the app's destructive ConfirmDialog.
  const destructive = duplicates > 0
  return (
    <Sheet
      testId="music-review-confirm"
      titleId="music-review-confirm-title"
      onClose={onCancel}
      primaryRef={destructive ? cancelRef : applyRef}
    >
      <h3 id="music-review-confirm-title" className="text-base font-semibold">
        {t('musicReview.confirm.title', { count: tracks + duplicates + repairs })}
      </h3>
      <dl className="grid gap-1 text-sm">
        {Object.entries(byField).map(([field, n]) => (
          <div
            key={field}
            className="flex justify-between border-b border-[var(--color-line)] py-1"
          >
            <dt>{t(`musicReview.field.${field}`)}</dt>
            <dd className="tabular-nums">{n}</dd>
          </div>
        ))}
        {duplicates > 0 && (
          <div className="flex justify-between border-b border-[var(--color-line)] py-1">
            <dt>{t(copy.confirmRemoved)}</dt>
            <dd className="tabular-nums">{duplicates}</dd>
          </div>
        )}
        {Object.entries(damage).map(([label, n]) => (
          <div
            key={label}
            data-testid={`music-review-confirm-damage-${label}`}
            className="flex justify-between border-b border-[var(--color-line)] py-1"
          >
            <dt>{t(`damage.kind.${label}`)}</dt>
            <dd className="tabular-nums">{n}</dd>
          </div>
        ))}
      </dl>
      <ul
        data-testid="music-review-confirm-changes"
        className="grid max-h-48 gap-1 overflow-y-auto text-xs text-fg-dim"
      >
        {review.planned.fixes.map((fix) => (
          <li key={`${fix.id}\0${fix.field}`} data-testid="music-review-confirm-change">
            <span className="font-medium text-fg">{fix.title}</span>
            {' · '}
            {t(`musicReview.field.${fix.field}`)}
            {' · '}
            {fix.from && `${fix.from} → `}
            <span className="text-fg">{fix.to}</span>
          </li>
        ))}
        {review.planned.removals.map((r) => (
          <li key={r.removeId} data-testid="music-review-confirm-change">
            {t('musicReview.confirm.changeRemove', { label: r.label, keep: r.keepLabel })}
          </li>
        ))}
        {review.planned.repairs.map((f) => {
          const after = damageAfter(f, review.choice(damageKey(f)), note)
          return (
            <li key={f.id} data-testid="music-review-confirm-change">
              <span className="font-medium text-fg">{damageTitle(review, f.path)}</span>
              {' · '}
              {t(`damage.kind.${damageKindLabel(f.kind)}`)}
              {' · '}
              {note(f.before)}
              {after && (
                <>
                  {' → '}
                  <span className="text-fg">{after}</span>
                </>
              )}
            </li>
          )
        })}
      </ul>
      {duplicates > 0 && (
        <p className="text-xs text-fg-dim">
          {t(noMusic ? 'listReview.confirm.playlistsNoMusic' : copy.confirmPlaylists)}.{' '}
          {t(noMusic ? 'listReview.confirm.trashNoMusic' : copy.confirmTrash)}.
        </p>
      )}
      {duplicates > 0 && <p className="text-xs text-fg-dim">{t('musicReview.removedNoUndo')}</p>}
      {duplicates > 0 && review.kind === 'list' && review.musicConsulted === false && (
        <p data-testid="music-review-confirm-music-check" className="text-xs text-fg-dim">
          {t('listReview.confirm.musicCheck')}
        </p>
      )}
      <p className="text-xs text-fg-dim">{t('musicReview.confirm.untouched')}</p>
      <p className="text-xs text-fg-dim">{t('musicReview.confirm.libraries')}</p>
      {missingLibraries(review).map((name) => (
        <p key={name} data-testid="music-review-confirm-missing" className="text-xs text-fg-dim">
          {t('musicReview.confirm.libraryMissing', { library: name })}
        </p>
      ))}
      <p className="text-xs text-fg-dim">
        {t(repairs > 0 ? 'damage.confirmBackup' : 'musicReview.confirm.backup')}
      </p>
      <div className="flex justify-end gap-1.5">
        <button
          type="button"
          data-testid="music-review-confirm-cancel"
          ref={cancelRef}
          className={DIALOG_CANCEL}
          onClick={onCancel}
        >
          {t('musicReview.confirm.cancel')}
        </button>
        <button
          type="button"
          data-testid="music-review-confirm-apply"
          ref={applyRef}
          data-destructive={destructive ? 'true' : 'false'}
          className={
            destructive ? `${DIALOG_BUTTON} bg-[var(--color-danger)] hover:brightness-110` : OK
          }
          disabled={busy}
          onClick={() => {
            onCancel()
            void review.apply()
          }}
        >
          {t('musicReview.confirm.apply')}
        </button>
      </div>
    </Sheet>
  )
}

const missingLibraries = (review: Review) =>
  TAG_LIBRARIES.filter(([library]) => {
    const status = review.libraries?.[library]
    return status?.enabled && !status.found
  }).map(([, name]) => name)

type DestinationState = 'ok' | 'warn'

interface Destination {
  id: string
  label: string
  state: DestinationState
  detail: string
}

const DESTINATION_ICON: Record<DestinationState, string> = { ok: '✓', warn: '!' }

const LEFT_OUT_KEY: Record<ReadOnlyProgram, string> = {
  serato: 'listReview.seratoLeftOut',
}

const ALL_LEFT_OUT_KEY: Record<ReadOnlyProgram, string> = {
  serato: 'listReview.emptySerato',
}

function emptyListKey(leftOut: Record<ReadOnlyProgram, number> | undefined, empty: string): string {
  const from = READ_ONLY_PROGRAMS.filter((p) => (leftOut?.[p] ?? 0) > 0)
  if (from.length === 1) return ALL_LEFT_OUT_KEY[from[0]]
  return from.length > 1 ? 'listReview.emptyReadOnly' : empty
}
const DESTINATION_TONE: Record<DestinationState, string> = {
  ok: 'text-good',
  warn: 'text-warn',
}

const joined = (parts: (string | false)[]) => parts.filter(Boolean).join(' · ')

const DAMAGE_TARGETS = [
  ['file', 'genre-'],
  ['traktor', 'traktor-'],
  ['engine', 'engine-'],
] as const
const DAMAGE_STATES = ['repaired', 'pending', 'mismatch', 'unchanged', 'failed'] as const
const DAMAGE_ERRORS = ['pathNotAllowed', 'libraryOff', 'unreadable'] as const

function damageDestinations(t: TFunction, outcomes: DamageOutcome[]): Destination[] {
  return DAMAGE_TARGETS.flatMap(([target, prefix]): Destination[] => {
    const mine = outcomes.filter((o) => o.id.startsWith(prefix))
    if (mine.length === 0) return []
    const count = (state: DamageOutcome['state']) => mine.filter((o) => o.state === state).length
    return [
      {
        id: `damage-${target}`,
        label: target === 'file' ? t('damage.done.file') : LIBRARY_NAME[target],
        state: count('repaired') + count('unchanged') === mine.length ? 'ok' : 'warn',
        detail: joined([
          ...DAMAGE_STATES.map(
            (state) => count(state) > 0 && t(`damage.done.${state}`, { count: count(state) }),
          ),
          ...DAMAGE_ERRORS.map(
            (error) =>
              mine.some((o) => o.state === 'failed' && o.error === error) &&
              t(`damage.done.error.${error}`),
          ),
          mine.some((o) => o.state === 'failed' && o.error && errorKeyOf(o.error) === 'noBackup') &&
            t('errors.noBackup'),
        ]),
      },
    ]
  })
}

function Stat({ testId, value, label }: { testId: string; value: number; label: string }) {
  return (
    <div
      data-testid={`music-review-done-stat-${testId}`}
      className="rounded-lg border border-[var(--color-line)] px-3 py-2.5"
    >
      <span className="block text-xl font-semibold tabular-nums">{value}</span>
      <span className="block text-xs text-fg-dim">{label}</span>
    </div>
  )
}

function Done({
  review,
  busy,
  onContinue,
}: {
  review: Review
  busy: boolean
  onContinue: () => void
}) {
  const { t } = useTranslation()
  const continueRef = useRef<HTMLButtonElement>(null)
  const run = review.lastRun
  if (!run) return null
  const copy = REVIEW_COPY[review.kind]
  const list = review.kind === 'list'
  const undone = run.undoFailures !== undefined
  const keptForLibrary = run.replaced.filter((r) => r.keptForLibrary).length
  const trashed = run.replaced.filter((r) => r.fileTrashed).length
  const inBackups = run.replaced.filter((r) => r.fileTrashed && r.inBackups).length
  const inTrash = trashed - inBackups
  // A list copy is removed when its file went to the Trash: only then does it leave the list.
  const removed = list ? trashed : run.removed.filter((r) => r.outcome === 'removed').length
  const keptBy = (steps: ListMusicStep[]) =>
    run.replaced.filter(
      (r) => r.keptForMusic && !r.musicEntryRemoved && r.music && steps.includes(r.music),
    ).length
  const keptForMusic = keptBy(['held', 'kept-no-entry', 'ambiguous'])
  const musicRemovalFailed = keptBy(['mismatch', 'failed'])
  const musicUnchecked = keptBy(['unchecked'])
  const heldForEntry = run.replaced.filter((r) => r.musicEntryRemoved).length
  const leftMusic = run.replaced.filter((r) => r.music === 'removed' || r.musicEntryRemoved).length
  const replacedIn = (library: LibraryProgram) =>
    isWritable(library) ? run.replaced.map((r) => r[library]) : []
  const musicPlaylists = run.replaced.reduce((n, r) => n + (r.musicPlaylists ?? 0), 0)
  const trashFailed = run.replaced.filter((r) => r.trashFailed).length
  const keptShared = run.replaced.filter((r) => r.keptShared).length
  const musicMismatch = list ? run.outcomes.filter((o) => o.music.includes('mismatch')).length : 0
  const missing = [
    ...new Set([
      ...missingLibraries(review),
      ...TAG_LIBRARIES.filter(([library]) => run.tagSync?.[library].outcome === 'missing').map(
        ([, name]) => name,
      ),
    ]),
  ]
  const reachedLibraries = run.librarySync !== 'none' || run.replaced.length > 0
  const libraryWarnings = TAG_LIBRARIES.flatMap(([library, name]) => {
    const count = (o: string) => replacedIn(library).filter((x) => x === o).length
    const tags = run.tagSync?.[library].outcome
    const open = undone ? 'musicReview.done.undoLibraryOpen' : 'musicReview.done.libraryTagsOpen'
    const tagsFailed = undone
      ? 'musicReview.done.undoLibraryFailed'
      : 'musicReview.done.libraryTagsFailed'
    return [
      ...(count('skipped') && !missing.includes(name)
        ? [t(copy.librarySkipped, { library: name })]
        : []),
      ...(count('failed') ? [t(copy.libraryReplaceFailed, { library: name })] : []),
      ...(tags === 'open' ? [t(open, { library: name })] : []),
      ...(tags === 'failed' ? [t(tagsFailed, { library: name })] : []),
    ]
  })
  const libraryQueued = TAG_LIBRARIES.some(
    ([library]) => run.tagSync?.[library].outcome === 'queued',
  )
  const libraryLeft = TAG_LIBRARIES.some(([library]) => {
    const tags = run.tagSync?.[library].outcome
    return tags === 'open' || tags === 'failed'
  })
  const failedRemovals = run.removed.filter(
    (r) => r.outcome === 'playlist-failed' || r.outcome === 'failed' || r.outcome === 'mismatch',
  ).length
  const musicSet = run.outcomes.filter((o) => o.music.includes('set')).length
  const tracksFixed = run.outcomes.filter(
    (o) => o.music.includes('set') || (o.music.includes('held') && o.file === 'written'),
  ).length
  // The list writes the file first and Music only after, so a list fix is done once its
  // file is; the Music review is done once Music is, whatever its file said.
  const corrected =
    (list ? run.outcomes.filter((o) => o.file === 'written').length : tracksFixed) +
    (run.damage ?? []).filter((d) => d.state === 'repaired').length
  const partial = run.outcomes.filter((o) =>
    list
      ? o.file === 'unchanged'
      : o.music.includes('set') && (o.file === 'unchanged' || o.file === 'missing'),
  ).length
  // Only a backup brings a file back; without one, setting Music back alone would leave
  // it saying one thing and the file another.
  const undoable =
    run.outcomes.some(
      (o) => o.backupId !== undefined || (o.file !== 'written' && o.music.includes('set')),
    ) ||
    (run.libraryUndo?.length ?? 0) > 0 ||
    (run.damage ?? []).some((d) => d.backupId !== undefined && d.id.startsWith('genre-'))
  const musicFailed =
    run.outcomes.filter((o) => o.music.some((m) => m === 'failed' || (!list && m === 'mismatch')))
      .length +
    failedRemovals +
    musicRemovalFailed
  const fileFailed = run.outcomes.filter(
    (o) => o.file === 'failed' || (list && o.file === 'missing'),
  ).length
  const failed =
    run.outcomes.filter((o) =>
      list
        ? o.file === 'failed' || o.file === 'missing' || o.music.includes('failed')
        : o.file === 'failed' || o.music.some((m) => m === 'failed' || m === 'mismatch'),
    ).length + failedRemovals
  const warnings = [
    ...(run.undoFailures ? [t('musicReview.done.undoFailed', { count: run.undoFailures })] : []),
    ...(!undone && failed > 0 ? [t('musicReview.done.failed', { count: failed })] : []),
    ...(!undone && run.applyError !== undefined ? [t(copy.applyError)] : []),
    ...(run.librarySync === 'failed' ? [t('musicReview.done.libraryFailed')] : []),
    ...(reachedLibraries
      ? missing.map((name) => t('musicReview.done.libraryMissing', { library: name }))
      : []),
    ...libraryWarnings,
    ...(run.librariesUntouched ? [t('musicReview.done.librariesUntouched')] : []),
    ...(keptShared ? [t('listReview.done.keptShared', { count: keptShared })] : []),
    ...(musicRemovalFailed
      ? [t('listReview.done.musicFailed', { count: musicRemovalFailed })]
      : []),
    ...(musicUnchecked ? [t('listReview.done.musicUnchecked', { count: musicUnchecked })] : []),
    ...(trashFailed ? [t('listReview.done.trashFailed', { count: trashFailed })] : []),
  ]
  const inMusic =
    run.outcomes.some((o) => o.musicId !== undefined) ||
    run.replaced.some((r) => r.music !== undefined && r.music !== 'none')
  // A library the change reached, or should have and missed, gets a row; one that is off or
  // had nothing to take is left out. A miss always shows, which is what hid a rekordbox that
  // got nothing.
  const libraryRow = (
    library: (typeof TAG_LIBRARIES)[number][0],
    name: (typeof TAG_LIBRARIES)[number][1],
  ): Destination | null => {
    const status = review.libraries?.[library]
    const row = (state: DestinationState, detail: string) => ({
      id: library,
      label: name,
      state,
      detail,
    })
    if (status && !status.enabled) return null
    if (missing.includes(name)) return row('warn', t('musicReview.done.where.missing'))
    const outcomes = replacedIn(library).filter((o) => o !== undefined)
    const count = (o: string) => outcomes.filter((x) => x === o).length
    const tags = run.tagSync?.[library]
    if (count('skipped')) return row('warn', t('musicReview.done.where.skipped'))
    if (count('failed') || tags?.outcome === 'failed')
      return row('warn', t('musicReview.done.where.replaceFailed'))
    if (tags?.outcome === 'open') return row('warn', t('musicReview.done.where.open'))
    if (status && run.librariesUntouched) return row('warn', t('musicReview.done.where.untouched'))
    if (status && run.librarySync === 'failed')
      return row('warn', t('musicReview.done.where.unconfirmed'))
    if (!status && !outcomes.length && !tags) return null
    if (tags?.outcome === 'queued') return row('ok', t('musicReview.done.where.queued'))
    const moved = count('replaced') + count('repointed')
    const held = isWritable(library) && KEEPS_REPLACED[library] ? count('replaced') : 0
    const updated = tags?.outcome === 'updated' ? tags.count : 0
    const detail = joined([
      updated > 0 && t('musicReview.done.where.updated', { count: updated }),
      moved > 0 && t('musicReview.done.where.replaced', { count: moved }),
      held > 0 && t('musicReview.done.where.held', { count: held }),
    ])
    return detail ? row('ok', detail) : null
  }
  const written = run.outcomes.filter((o) => o.file === 'written').length
  const backups = run.outcomes.filter((o) => o.backupId !== undefined).length
  const damageRows = damageDestinations(t, run.damage ?? [])
  const libraryRepairs = (run.damage ?? []).some(
    (d) => !d.id.startsWith('genre-') && (d.state === 'repaired' || d.state === 'pending'),
  )
  const musicDetail =
    !list && run.applyError !== undefined
      ? t('musicReview.done.where.notApplied')
      : joined([
          musicSet > 0 && t('musicReview.done.where.tracks', { count: musicSet }),
          !list && removed > 0 && t('musicReview.done.where.removed', { count: removed }),
          leftMusic > 0 && t('listReview.done.musicRemoved', { count: leftMusic }),
          musicPlaylists > 0 && t('listReview.done.where.playlists', { count: musicPlaylists }),
          musicMismatch > 0 && t('listReview.done.musicMismatch', { count: musicMismatch }),
          musicFailed > 0 && t('musicReview.done.where.failed', { count: musicFailed }),
          musicUnchecked > 0 && t('listReview.done.where.unchecked', { count: musicUnchecked }),
        ])
  const filesDetail =
    list && run.applyError !== undefined
      ? t('musicReview.done.where.notApplied')
      : joined([
          written > 0 && t('musicReview.done.where.written', { count: written }),
          backups > 0 && t('musicReview.done.where.backups', { count: backups }),
          partial > 0 && t(copy.partial, { count: partial }),
          fileFailed > 0 && t('musicReview.done.where.fileFailed', { count: fileFailed }),
        ])
  const destinations: Destination[] = undone
    ? []
    : [
        ...(musicDetail &&
        (list ? inMusic : run.outcomes.length || run.removed.length || run.applyError !== undefined)
          ? [
              {
                id: 'music',
                label: 'Apple Music',
                state:
                  (!list && run.applyError !== undefined) || musicFailed || musicUnchecked
                    ? 'warn'
                    : 'ok',
                detail: musicDetail,
              } as const,
            ]
          : []),
        ...(filesDetail && (run.outcomes.length || (list && run.applyError !== undefined))
          ? [
              {
                id: 'files',
                label: t('musicReview.done.where.files'),
                state: fileFailed || (list && run.applyError !== undefined) ? 'warn' : 'ok',
                detail: filesDetail,
              } as const,
            ]
          : []),
        ...TAG_LIBRARIES.flatMap(([library, name]) => libraryRow(library, name) ?? []),
        ...(inTrash || keptForLibrary || keptForMusic || heldForEntry
          ? [
              {
                id: 'trash',
                label: t('musicReview.done.where.trash'),
                state: 'ok',
                detail: joined([
                  inTrash > 0 && t('musicReview.done.where.trashed', { count: inTrash }),
                  keptForLibrary > 0 && t('musicReview.done.where.kept', { count: keptForLibrary }),
                  keptForMusic > 0 && t('listReview.done.keptForMusic', { count: keptForMusic }),
                  heldForEntry > 0 &&
                    t('listReview.done.where.heldForEntry', { count: heldForEntry }),
                ]),
              } as const,
            ]
          : []),
        ...damageRows,
        ...(inBackups
          ? [
              {
                id: 'backups',
                label: t('trash.title'),
                state: 'ok',
                detail: t('musicReview.done.where.trashed', { count: inBackups }),
              } as const,
            ]
          : []),
      ]
  const warned = warnings.length > 0
  const librariesShort = destinations.some(
    (d) => d.state === 'warn' && TAG_LIBRARIES.some(([library]) => library === d.id),
  )
  // "Libraries" only when a DJ library really took something; Music is named on its own.
  const djReceived = TAG_LIBRARIES.some(([library]) => {
    const tags = run.tagSync?.[library]
    return (
      (tags?.outcome === 'updated' && tags.count > 0) ||
      replacedIn(library).some((o) => o === 'replaced' || o === 'repointed')
    )
  })
  const musicReceived = musicSet > 0 || leftMusic > 0 || (!list && removed > 0)
  const nothing =
    !undone &&
    written === 0 &&
    corrected === 0 &&
    removed === 0 &&
    partial === 0 &&
    !musicReceived &&
    !djReceived
  const tone = warned ? 'warn' : nothing ? 'neutral' : 'good'
  return (
    <Sheet
      testId="music-review-done"
      titleId="music-review-done-title"
      onClose={onContinue}
      primaryRef={continueRef}
    >
      <div className="flex items-center gap-3">
        <span
          data-testid="music-review-done-badge"
          data-tone={tone}
          aria-hidden="true"
          className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-sm font-semibold ${tone === 'neutral' ? 'bg-fg-faint/15 text-fg-dim' : PILL_TONE[tone]}`}
        >
          {{ warn: '!', neutral: '–', good: '✓' }[tone]}
        </span>
        <div className="min-w-0">
          <h3
            id="music-review-done-title"
            data-testid="music-review-done-title"
            className="text-base font-semibold"
          >
            {undone
              ? warned
                ? t('musicReview.done.undoTitleWarnings', { count: warnings.length })
                : t('musicReview.done.undoTitle')
              : nothing
                ? t('musicReview.done.titleNothing')
                : warned
                  ? t('musicReview.done.titleWarnings', { count: warnings.length })
                  : t(copy.doneTitle)}
          </h3>
          <p data-testid="music-review-done-subtitle" className="mt-0.5 text-sm text-fg-dim">
            {undone
              ? run.undoFailures
                ? t('musicReview.done.undoSubtitleFailed')
                : libraryLeft || run.librarySync === 'failed'
                  ? t('musicReview.done.undoSubtitleLibraries')
                  : t('musicReview.done.undoSubtitle')
              : partial > 0
                ? t(
                    list ? 'listReview.done.subtitlePartial' : 'musicReview.done.subtitleMusicOnly',
                    {
                      count: partial,
                    },
                  )
                : librariesShort
                  ? t('musicReview.done.subtitleLibraries')
                  : nothing
                    ? t('musicReview.done.subtitleNothing')
                    : djReceived && !libraryQueued
                      ? t('musicReview.done.subtitle')
                      : musicReceived
                        ? t('musicReview.done.subtitleFilesMusic')
                        : t('musicReview.done.subtitleFiles')}
          </p>
        </div>
      </div>
      {warned && (
        <div
          data-testid="music-review-done-warnings"
          className="grid gap-1 rounded-lg border border-warn/30 bg-warn/10 px-3 py-2.5 text-sm"
        >
          <p data-testid="music-review-done-warnings-title" className="font-semibold text-warn">
            {t('musicReview.done.warnings', { count: warnings.length })}
          </p>
          {warnings.map((line) => (
            <p key={line} data-testid="music-review-done-warning" className="text-fg-dim">
              {line}
            </p>
          ))}
        </div>
      )}
      {!undone && (corrected > 0 || removed > 0) && (
        <div
          data-testid="music-review-done-stats"
          className="grid auto-cols-fr grid-flow-col gap-2"
        >
          {corrected > 0 && (
            <Stat
              testId="corrected"
              value={corrected}
              label={t('musicReview.done.stat.corrected', { count: corrected })}
            />
          )}
          {removed > 0 && (
            <Stat
              testId="removed"
              value={removed}
              label={t('musicReview.done.stat.removed', { count: removed })}
            />
          )}
        </div>
      )}
      {destinations.length > 0 && (
        <>
          <h4
            data-testid="music-review-done-where"
            className="text-section font-semibold text-fg-muted"
          >
            {t('musicReview.done.where.title')}
          </h4>
          <div className="grid gap-1.5">
            {destinations.map((d) => (
              <div
                key={d.id}
                data-testid={`music-review-done-dest-${d.id}`}
                data-state={d.state}
                className="flex items-baseline gap-2.5 rounded-lg border border-[var(--color-line)] px-4 py-2.5"
              >
                <span
                  data-testid="music-review-done-dest-icon"
                  aria-hidden="true"
                  className={`w-3 shrink-0 text-center text-sm ${DESTINATION_TONE[d.state]}`}
                >
                  {DESTINATION_ICON[d.state]}
                </span>
                <span
                  data-testid="music-review-done-dest-label"
                  className="shrink-0 text-sm font-medium"
                >
                  {d.label}
                </span>
                <span
                  data-testid="music-review-done-dest-detail"
                  className="min-w-0 flex-1 text-right text-xs tabular-nums text-fg-dim"
                >
                  {d.detail}
                </span>
              </div>
            ))}
          </div>
        </>
      )}
      {!undone && libraryRepairs && (
        <p data-testid="damage-undo-note" className="text-xs text-fg-faint">
          {t('damage.done.undoNote')}
        </p>
      )}
      <div className="flex items-center gap-1.5">
        {undoable && (
          <button
            type="button"
            data-testid="music-review-undo"
            className={DIALOG_CANCEL}
            disabled={busy}
            onClick={() => void review.undo()}
          >
            {t('musicReview.done.undo')}
          </button>
        )}
        <button
          type="button"
          data-testid="music-review-continue"
          ref={continueRef}
          className={`ml-auto ${OK}`}
          onClick={onContinue}
        >
          {t('musicReview.done.continue')}
        </button>
      </div>
    </Sheet>
  )
}

const FILTERS: Record<Review['kind'], ReviewFilter[]> = {
  music: ['all', 'spelling', 'duplicates', 'incomplete', 'staged'],
  list: ['all', 'spelling', 'duplicates', 'damage', 'incomplete', 'staged'],
}
const FILTER_ICONS: Record<ReviewFilter, LucideIcon> = {
  all: List,
  spelling: SpellCheck,
  duplicates: CopyIcon,
  damage: ShieldAlert,
  incomplete: CircleDashed,
  staged: ListChecks,
}

export type ReviewSort = 'default' | 'tracks' | 'name'

const trackCount = (g: ReviewSpellingGroup) => new Set(g.variants.flatMap((v) => v.ids)).size

const collator = new Intl.Collator()
const byName = (a: string, b: string) => collator.compare(a, b)
const byMost = (a: number, b: number) => b - a

function sortedBy<T, K>(items: T[], keyOf: (item: T) => K, compare: (a: K, b: K) => number): T[] {
  return items
    .map((item) => ({ item, key: keyOf(item) }))
    .sort((a, b) => compare(a.key, b.key))
    .map((entry) => entry.item)
}

const nameOf = (review: Review, g: ReviewSpellingGroup) =>
  review.choice(g.key) ?? g.variants[0].value
const duplicateName = (c: DuplicateCard) => `${c.entries[0]?.artist} · ${c.entries[0]?.title}`

// A search ignores case, accents and the invisible characters the review exists to find.
const fold = (value: string) =>
  value.normalize('NFD').replace(/\p{M}/gu, '').replace(INVISIBLE, '').toLowerCase()

export function visibleGroups(
  review: Review,
  search: string,
  sort: ReviewSort,
): {
  spelling: ReviewSpellingGroup[]
  duplicates: DuplicateCard[]
  damage: DamageFinding[]
  incomplete: IncompleteCard[]
} {
  const query = fold(search.trim())
  const hit = (texts: string[]) => !query || texts.some((text) => fold(text).includes(query))
  const on = (kind: ReviewFilter) =>
    review.filter === 'all' || review.filter === 'staged' || review.filter === kind
  const kept = (key: string) => review.filter !== 'staged' || review.staged.has(key)
  const spelling = on('spelling')
    ? review.spelling.filter(
        (g) => kept(g.key) && hit([nameOf(review, g), ...g.variants.map((v) => v.value)]),
      )
    : []
  const duplicates = on('duplicates')
    ? review.duplicates.filter(
        (c) =>
          kept(c.group.key) && hit(c.entries.flatMap((e) => [e.artist, e.title, e.album ?? ''])),
      )
    : []
  const damage = on('damage')
    ? review.damage.filter((f) => kept(damageKey(f)) && hit([damageTitle(review, f.path), f.path]))
    : []
  const incomplete = on('incomplete')
    ? review.incomplete.filter((f) => kept(incompleteKey(f.id)) && hit([f.name]))
    : []
  if (sort === 'name')
    return {
      spelling: sortedBy(spelling, (g) => nameOf(review, g), byName),
      duplicates: sortedBy(duplicates, duplicateName, byName),
      damage: sortedBy(damage, (f) => damageTitle(review, f.path), byName),
      incomplete: sortedBy(incomplete, (f) => f.name, byName),
    }
  if (sort === 'tracks')
    return {
      spelling: sortedBy(spelling, trackCount, byMost),
      duplicates: sortedBy(duplicates, (c) => c.entries.length, byMost),
      damage,
      incomplete,
    }
  return { spelling, duplicates, damage, incomplete }
}

export type VisibleGroups = ReturnType<typeof visibleGroups>

export const visibleKeys = ({ spelling, duplicates, damage, incomplete }: VisibleGroups) => [
  ...spelling.map((g) => g.key),
  ...duplicates.map((c) => c.group.key),
  ...damage.map(damageKey),
  ...incomplete.map((f) => incompleteKey(f.id)),
]

const RISKY_KINDS = new Set(['typo', 'version'])

const Row = memo(function Row({
  id,
  selected,
  staged,
  kind,
  name,
  detail,
  count,
  onSelect,
}: {
  selected: boolean
  staged: boolean
  kind: ReviewSpellingGroup['kind'] | DuplicateCard['group']['kind']
  name: string
  detail: string
  count?: number
  id: string
  onSelect: (key: string) => void
}) {
  const { t } = useTranslation()
  return (
    <div
      role="option"
      data-testid="music-review-row"
      data-staged={staged || undefined}
      aria-selected={selected}
      tabIndex={selected ? 0 : -1}
      onClick={() => onSelect(id)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return
        e.preventDefault()
        onSelect(id)
      }}
      className={`cursor-default ${listRowClass(selected, false)}`}
    >
      <span className="relative shrink-0">
        <CoverPlaceholder testid="music-review-row-cover" />
        {staged && (
          <>
            <ToneBadge testid="music-review-row-staged" tone="attention" />
            <span className="sr-only">{t('musicReview.inTray')}</span>
          </>
        )}
      </span>
      <span data-fit className="relative min-w-0 flex-1">
        <span data-testid="music-review-row-title-line" className="flex items-center gap-2">
          <span className="relative block min-w-0 flex-1 truncate">
            <span data-testid="music-review-row-name" className={ROW_TITLE}>
              <Tooltip label={name} />
              {name}
            </span>
          </span>
          {count !== undefined && (
            <span data-testid="music-review-row-count" className={ROW_TRAILING}>
              {t('musicReview.tracks', { count })}
            </span>
          )}
        </span>
        <span data-testid="music-review-row-detail-line" className="flex items-center gap-2">
          <span data-testid="music-review-row-detail" className={ROW_DETAIL}>
            {detail}
          </span>
          <span className="flex shrink-0 justify-end">
            <TonePill testid="music-review-row-pill" tone={RISKY_KINDS.has(kind) ? 'warn' : 'good'}>
              <span data-testid="music-review-row-kind" className={PILL_TEXT}>
                {t(`musicReview.badge.${kind}`)}
              </span>
            </TonePill>
          </span>
        </span>
      </span>
    </div>
  )
})

const DamageRow = memo(function DamageRow({
  id,
  finding,
  selected,
  staged,
  name,
  onSelect,
}: {
  finding: DamageFinding
  selected: boolean
  staged: boolean
  name: string
  id: string
  onSelect: (key: string) => void
}) {
  const { t } = useTranslation()
  return (
    <div
      role="option"
      data-testid="damage-row"
      data-staged={staged || undefined}
      aria-selected={selected}
      tabIndex={selected ? 0 : -1}
      onClick={() => onSelect(id)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return
        e.preventDefault()
        onSelect(id)
      }}
      className={`cursor-default ${listRowClass(selected, false)}`}
    >
      <span className="relative shrink-0">
        <CoverPlaceholder testid="music-review-row-cover" />
        {staged && (
          <>
            <ToneBadge testid="music-review-row-staged" tone="attention" />
            <span className="sr-only">{t('musicReview.inTray')}</span>
          </>
        )}
      </span>
      <span data-fit className="relative min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="relative block min-w-0 flex-1 truncate">
            <span data-testid="music-review-row-name" className={ROW_TITLE}>
              <Tooltip label={name} />
              {name}
            </span>
          </span>
        </span>
        <span className="flex items-center gap-2">
          <span data-testid="music-review-row-detail" className={ROW_DETAIL}>
            {t(`damage.kind.${damageKindLabel(finding.kind)}`)}
          </span>
          <span className="flex shrink-0 justify-end">
            <DamageCertainty finding={finding} />
          </span>
        </span>
      </span>
    </div>
  )
})

export const editorNames = (t: TFunction, card: IncompleteCard) =>
  (card.editor?.fields ?? []).map((f) => f.label ?? t(`fields.${f.key}`))

export const missingLabel = (t: TFunction, card: IncompleteCard) =>
  t('musicReview.incomplete.missing', {
    fields: [
      ...card.fields.map((f) => t(`musicReview.field.${f.field}`)),
      ...editorNames(t, card),
    ].join(', '),
  })

const IncompleteRow = memo(function IncompleteRow({
  id,
  card,
  filled,
  selected,
  staged,
  onSelect,
}: {
  card: IncompleteCard
  filled: boolean
  selected: boolean
  staged: boolean
  id: string
  onSelect: (key: string) => void
}) {
  const { t } = useTranslation()
  const source =
    card.fields.find((f) => f.proposal)?.proposal?.source ??
    (filled ? 'typed' : card.fields.length === 0 ? 'editor' : undefined)
  return (
    <div
      role="option"
      data-testid="incomplete-row"
      data-staged={staged || undefined}
      aria-selected={selected}
      tabIndex={selected ? 0 : -1}
      onClick={() => onSelect(id)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return
        e.preventDefault()
        onSelect(id)
      }}
      className={`cursor-default min-w-0 ${listRowClass(selected, false)}`}
    >
      <span className="relative shrink-0">
        <CoverPlaceholder testid="music-review-row-cover" />
        {staged && (
          <>
            <ToneBadge testid="music-review-row-staged" tone="attention" />
            <span className="sr-only">{t('musicReview.inTray')}</span>
          </>
        )}
      </span>
      <span data-fit className="relative min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="relative block min-w-0 flex-1 truncate">
            <span data-testid="music-review-row-name" className={ROW_TITLE}>
              <Tooltip label={card.name} />
              {card.name}
            </span>
          </span>
        </span>
        <span className="flex items-center gap-2">
          <span data-testid="music-review-row-detail" className={ROW_DETAIL}>
            {missingLabel(t, card)}
          </span>
          {source && (
            <span className="flex shrink-0 justify-end">
              <TonePill testid="music-review-row-pill" tone={source !== 'editor' ? 'good' : 'warn'}>
                <span data-testid="incomplete-row-source" className={PILL_TEXT}>
                  {t(`musicReview.incomplete.source.${source}`)}
                </span>
              </TonePill>
            </span>
          )}
        </span>
      </span>
    </div>
  )
})

// `busy` is a conversion running elsewhere in the app: it writes the same files and the
// same library databases, so nothing here may start a write until it ends.
export function MusicReview({
  review,
  selectedKey,
  onSelect,
  onClose,
  busy = false,
  visible,
  search,
  onSearch,
  sort,
  onSort,
  confirming,
  onConfirming,
  scopeName,
}: {
  review: Review
  // The groups the search and sort leave, filtered once by the selection above.
  visible: VisibleGroups
  selectedKey: string | null
  onSelect: (key: string) => void
  onClose: () => void
  busy?: boolean
  search: string
  onSearch: (value: string) => void
  sort: ReviewSort
  onSort: (sort: ReviewSort) => void
  confirming: boolean
  onConfirming: (open: boolean) => void
  // The playlist the review was opened on, named in its scope line.
  scopeName?: string
}) {
  const { t } = useTranslation()
  const copy = REVIEW_COPY[review.kind]
  const applying = review.status === 'applying'
  const [doneSeen, setDoneSeen] = useState<object | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const select = useStableCallback(onSelect)
  const counts = useMemo(
    () => ({
      all:
        review.spelling.length +
        review.duplicates.length +
        review.damage.length +
        review.incomplete.length,
      spelling: review.spelling.length,
      duplicates: review.duplicates.length,
      damage: review.damage.length,
      incomplete: review.incomplete.length,
      staged: [
        ...review.spelling.map((g) => g.key),
        ...review.duplicates.map((c) => c.group.key),
        ...review.damage.map(damageKey),
        ...review.incomplete.map((f) => incompleteKey(f.id)),
      ].filter((key) => review.staged.has(key)).length,
    }),
    [review.spelling, review.duplicates, review.damage, review.incomplete, review.staged],
  )
  const keys = visibleKeys(visible)
  const at = selectedKey === null ? -1 : keys.indexOf(selectedKey)
  const nothing = hasNothingToReview(review)
  const filled = useMemo(
    () =>
      new Set(
        review.incomplete
          .filter((f) => f.fields.some((x) => review.fillValue(f.id, x.field).trim()))
          .map((f) => f.id),
      ),
    [review.incomplete, review.fillValue],
  )
  const proposals = useMemo(
    () =>
      review.incomplete.filter((f) => !review.staged.has(incompleteKey(f.id)) && filled.has(f.id))
        .length,
    [review.incomplete, review.staged, filled],
  )
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || applying) return
      if (ownsKeystroke(e.target as Element, e)) return
      if (document.querySelector('[aria-modal="true"]')) return
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [applying, onClose])
  return (
    <div data-testid="music-review" className="relative flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 border-b border-[var(--color-line)] bg-[var(--color-ink)]">
        <button
          type="button"
          data-testid="music-review-close"
          className="press flex w-full items-center gap-1 border-b border-[var(--color-line)] px-2.5 py-2 text-left text-xs font-medium text-[var(--color-accent)] outline-none transition-colors hover:bg-[var(--color-hover)] disabled:opacity-40"
          disabled={applying}
          onClick={onClose}
        >
          <ChevronLeft className="h-3 w-3" aria-hidden="true" />
          {t('musicReview.tracks')}
          <kbd className="ml-auto rounded border border-[var(--color-line-strong)] px-1 font-sans text-label font-normal text-fg-faint">
            esc
          </kbd>
        </button>
        {!nothing && (
          <div className="flex items-center gap-1.5 px-1.5 pt-2">
            <SearchInput
              className="flex-1"
              testid="music-review-search"
              value={search}
              onChange={onSearch}
              onClear={() => onSearch('')}
              onKeyDown={(e) => {
                if (e.key !== 'Escape') return
                if (search) {
                  e.stopPropagation()
                  onSearch('')
                } else {
                  e.currentTarget.blur()
                }
              }}
              ariaLabel={t('musicReview.search')}
              placeholder={t('musicReview.search')}
              clearLabel={t('sidebar.search.clear')}
            />
          </div>
        )}
        {!nothing && (
          <FilterBar
            testid="music-review-filter"
            trigger={{
              Icon: FILTER_ICONS[review.filter],
              label: t(`musicReview.filter.${review.filter}`),
              count: counts[review.filter],
            }}
            listLabel={t('musicReview.title')}
            focusTestId={`music-review-filter-${review.filter}`}
            options={(close) =>
              FILTERS[review.kind].map((f) => (
                <FilterOption
                  key={f}
                  testid={`music-review-filter-${f}`}
                  Icon={FILTER_ICONS[f]}
                  label={t(`musicReview.filter.${f}`)}
                  count={counts[f]}
                  selected={review.filter === f}
                  onClick={() => {
                    review.setFilter(f)
                    close()
                  }}
                />
              ))
            }
            counterTestId="music-review"
            visibleCount={keys.length}
            selectedPosition={at < 0 ? null : at + 1}
            selectedCount={1}
            onRevealSelected={() =>
              listRef.current
                ?.querySelector('[aria-selected="true"]')
                ?.scrollIntoView({ block: 'nearest' })
            }
          >
            <Select
              testid="music-review-sort"
              bare
              value={sort}
              onChange={(v) => onSort(v as ReviewSort)}
              label={t('musicReview.sort.label')}
              options={[
                { value: 'default', label: t('musicReview.sort.default'), icon: ArrowDownUp },
                { value: 'name', label: t('sidebar.sort.name'), icon: CaseSensitive },
                { value: 'tracks', label: t('musicReview.sort.tracks'), icon: ListMusic },
              ]}
            />
          </FilterBar>
        )}
        {review.kind === 'list' && review.status !== 'loading' && (
          <p
            data-testid="list-review-scope"
            className={`px-2 pb-2 text-xs text-fg-faint ${nothing ? 'pt-2' : ''}`}
          >
            {[
              scopeName === undefined
                ? t('listReview.scope', { count: review.reviewed })
                : t('listReview.scopePlaylist', { count: review.reviewed, name: scopeName }),
              ...(review.skipped > 0 ? [t('listReview.skipped', { count: review.skipped })] : []),
              ...READ_ONLY_PROGRAMS.flatMap((p) =>
                review.leftOut?.[p] ? [t(LEFT_OUT_KEY[p], { count: review.leftOut[p] })] : [],
              ),
              ...(review.musicConsulted === false ? [t('listReview.musicUnchecked')] : []),
              ...review.damageUnread.map((library) =>
                t('damage.unread', { library: LIBRARY_NAME[library] }),
              ),
            ].join(' · ')}
            {review.damageLoading && (
              <span data-testid="list-review-damage-loading" aria-live="polite">
                {` · ${t('damage.loading')}`}
              </span>
            )}
          </p>
        )}
      </div>
      <div
        data-testid="music-review-scroll"
        className="grid min-h-0 flex-1 content-start gap-2 overflow-y-auto p-1.5"
      >
        {review.status === 'loading' && (
          <p
            data-testid="music-review-loading"
            aria-live="polite"
            className="p-1.5 text-xs text-fg-faint"
          >
            {t(copy.loading)}
          </p>
        )}
        {review.status === 'empty' && (
          <p data-testid="music-review-empty" className="p-1.5 text-xs text-fg-faint">
            {t(
              review.kind === 'list' && review.skipped === 0
                ? emptyListKey(review.leftOut, copy.empty)
                : copy.empty,
            )}
          </p>
        )}
        {review.status === 'error' && (
          <p data-testid="music-review-error" className="p-1.5 text-xs text-fg-faint">
            {t(copy.error)}
          </p>
        )}
        {!nothing && search.trim() !== '' && keys.length === 0 && (
          <p data-testid="music-review-no-match" className="p-6 text-center text-xs text-fg-faint">
            {t('musicReview.noMatch')}
          </p>
        )}
        {visible.incomplete.length > 0 && proposals > 0 && (
          <button
            type="button"
            data-testid="incomplete-stage-all"
            disabled={applying}
            onClick={review.stageProposals}
            className="press justify-self-start rounded px-1.5 py-1 text-xs font-medium text-[var(--color-accent)] outline-none transition-colors hover:bg-[var(--color-hover)] disabled:opacity-40"
          >
            {t('musicReview.incomplete.stageAll', { count: proposals })}
          </button>
        )}
        <div
          ref={listRef}
          role="listbox"
          aria-label={t('musicReview.title')}
          className="grid"
          onKeyDown={(e) => {
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
            e.preventDefault()
            const options = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="option"]')]
            const next = Math.min(
              Math.max(at + (e.key === 'ArrowDown' ? 1 : -1), 0),
              keys.length - 1,
            )
            if (next < 0) return
            onSelect(keys[next])
            options[next]?.focus()
          }}
        >
          {visible.spelling.map((g) => (
            <Row
              key={g.key}
              selected={g.key === selectedKey}
              staged={review.staged.has(g.key)}
              kind={g.kind}
              name={nameOf(review, g)}
              detail={fieldsLabel(t, g)}
              count={trackCount(g)}
              id={g.key}
              onSelect={select}
            />
          ))}
          {visible.duplicates.map((c) => (
            <Row
              key={c.group.key}
              selected={c.group.key === selectedKey}
              staged={review.staged.has(c.group.key)}
              kind={c.group.kind}
              name={duplicateName(c)}
              detail={
                c.group.kind === 'version'
                  ? t('musicReview.kind.version')
                  : t('musicReview.kind.duplicate', { count: c.entries.length })
              }
              id={c.group.key}
              onSelect={select}
            />
          ))}
          {visible.damage.map((f) => (
            <DamageRow
              key={damageKey(f)}
              finding={f}
              selected={damageKey(f) === selectedKey}
              staged={review.staged.has(damageKey(f))}
              name={damageTitle(review, f.path)}
              id={damageKey(f)}
              onSelect={select}
            />
          ))}
          {visible.incomplete.map((f) => (
            <IncompleteRow
              key={incompleteKey(f.id)}
              card={f}
              filled={filled.has(f.id)}
              selected={incompleteKey(f.id) === selectedKey}
              staged={review.staged.has(incompleteKey(f.id))}
              id={incompleteKey(f.id)}
              onSelect={select}
            />
          ))}
        </div>
      </div>
      <ModalExit>
        {confirming && <Confirm review={review} busy={busy} onCancel={() => onConfirming(false)} />}
      </ModalExit>
      <ModalExit>
        {(review.status === 'done' || review.status === 'ready') &&
          review.lastRun &&
          doneSeen !== review.lastRun && (
            <Done review={review} busy={busy} onContinue={() => setDoneSeen(review.lastRun)} />
          )}
      </ModalExit>
    </div>
  )
}

function phaseLabel(t: TFunction, phase: ReviewPhase | null, kind: Review['kind']): string {
  const copy = REVIEW_COPY[kind]
  if (phase === null || phase.name === 'verifying') return t(copy.phaseVerifying)
  if (phase.name === 'checking-music') return t('listReview.phase.checkingMusic')
  if (kind === 'list' && phase.name === 'duplicates') return t('listReview.phase.duplicates')
  if (phase.name === 'writing')
    return t(copy.phaseWriting, { current: phase.current, total: phase.total })
  if ('current' in phase)
    return t(`musicReview.phase.${phase.name}`, { current: phase.current, total: phase.total })
  return t(`musicReview.phase.${phase.name}`)
}

// The review has nothing to show only once it is ready and no warning of any kind is left,
// whatever the search or the filter hide. The detail pane says so on its own.
export function hasNothingToReview(review: Review): boolean {
  return (
    review.status === 'ready' &&
    review.spelling.length +
      review.duplicates.length +
      review.damage.length +
      review.incomplete.length ===
      0 &&
    !review.damageLoading
  )
}

// The review's batch takes the toolbar's main button while the review is open: Apply with
// the count, and while it runs, the step it is on, pressed to stop.
export function MusicReviewAction({
  review,
  busy,
  onConfirm,
}: {
  review: Review
  busy: boolean
  onConfirm: () => void
}) {
  const { t } = useTranslation()
  const running = review.status === 'applying'
  const label = phaseLabel(t, review.phase, review.kind)
  const changes =
    review.summary.tracks +
    review.summary.duplicates +
    Object.values(review.summary.damage).reduce((a, b) => a + (b ?? 0), 0)
  // Main's read of every Music location before trashing cannot be interrupted, and the list
  // removes all its copies, Music deletions included, in that same single call.
  const stoppable =
    !review.undoing &&
    review.phase?.name !== 'checking-music' &&
    !(review.kind === 'list' && review.phase?.name === 'duplicates')
  // Nothing is reserved until there is something to apply, so entering a review that finds
  // nothing leaves the toolbar where it was. Once in, Apply stays until the review closes:
  // unstaging or applying back to 0 must not make the toolbar jump twice.
  const [shown, setShown] = useState(false)
  if (!shown && (changes > 0 || running)) setShown(true)
  const applyLabel = t('musicReview.applyCount', { count: changes })
  // The button never narrows while the review is open: every label it has shown stays in its
  // cell as an invisible sizer, counts and steps alike. Digits are zeroed because tabular
  // digits all share one width, so "1 of 3" and "2 of 3" are one sizer. The label for 0 is
  // there from the start since unstaging and applying come back to it.
  const [sizers, setSizers] = useState(() => [t('musicReview.applyCount', { count: 0 })])
  const sized = (running ? label : applyLabel).replace(/\d/g, '0')
  if ((shown || changes > 0 || running) && !sizers.includes(sized)) setSizers([...sizers, sized])
  return (
    <>
      <span role="status" className="sr-only">
        {running ? label : ''}
      </span>
      {shown && (
        <span className="animate-toolbar-action-in flex items-center gap-2">
          <div
            aria-hidden="true"
            data-testid="music-review-apply-divider"
            className="mx-1 h-5 w-px self-center bg-[var(--color-line)]"
          />
          <PrimaryAction
            testid="music-review-apply"
            Icon={ListChecks}
            label={applyLabel}
            sizers={sizers}
            running={running}
            runningLabel={
              <span key={review.phase?.name} className="animate-footer-swap inline-block">
                {label}
              </span>
            }
            cancelLabel={t('musicReview.stop')}
            ready={!busy && review.staged.size > 0}
            onRun={onConfirm}
            onCancel={stoppable ? review.cancel : undefined}
          />
        </span>
      )}
    </>
  )
}

// The steps with a count fill the bar; the ones without (the libraries, the reread) and
// the wait for the first track slide it.
export function MusicReviewProgress({
  review,
  fallback = null,
}: {
  review: Review
  fallback?: React.ReactNode
}) {
  if (review.status !== 'applying') return fallback
  const { progress, phase } = review
  const counted =
    progress !== null &&
    progress.done > 0 &&
    phase?.name !== 'libraries' &&
    phase?.name !== 'verifying'
  return <TopProgressBar fraction={counted ? progress.done / progress.total : null} />
}
