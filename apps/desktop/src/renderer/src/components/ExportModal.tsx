import type React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SECONDARY_BUTTON } from '../lib/buttons'
import { mainErrorMessage } from '../lib/ipcError'
import { buildM3u } from '../lib/m3u'
import { buildRekordboxXml } from '../lib/rekordbox'
import { buildTraktorNml } from '../lib/traktor'
import { WINDOW_SCROLL } from '../lib/windowScroll'
import type { TrackItem } from '../types'
import { ModalCloseButton, ModalHeader } from './ModalHeader'
import { ModalShell } from './ModalShell'

interface Props {
  tracks: TrackItem[]
  // Which rows `tracks` is, so the modal can say what it will export.
  scope?: 'selected' | 'visible'
  onClose: () => void
  // The written collection may be imported into a program, which then uses these files.
  onExported?: (paths: string[]) => void
}

// One "Export" entry point instead of a button per DJ app: picks the target collection
// file (rekordbox .xml / Traktor .nml) and writes it via the matching IPC. Both are
// import bridges — the user points their software at the saved file. Serato etc. slot
// in here later as new rows.
export function ExportModal({
  tracks,
  scope = 'visible',
  onClose,
  onExported,
}: Props): React.JSX.Element {
  const { t: tr } = useTranslation()
  const [error, setError] = useState('')
  // A track with no converted copy exports its original source path, so the saved collection
  // would point at the un-renamed, un-normalized file. Warn (don't block) so the user can
  // choose to convert first or export the originals on purpose.
  const unconverted = tracks.filter((t) => !t.outputPath).length

  const targets = [
    {
      id: 'rekordbox',
      label: 'rekordbox',
      ext: '.xml',
      hint: tr('export.rekordboxHint'),
      run: () => window.api.dj.exportCollection('rekordbox', buildRekordboxXml(tracks)),
    },
    {
      id: 'traktor',
      label: 'Traktor',
      ext: '.nml',
      hint: tr('export.traktorHint'),
      run: () => window.api.dj.exportCollection('traktor', buildTraktorNml(tracks)),
    },
    {
      id: 'serato',
      label: 'Serato DJ',
      ext: '.crate',
      hint: tr('export.seratoHint'),
      // Main builds the crate bytes: Serato paths are relative to the volume the crate
      // is saved on, which only the save dialog knows.
      run: () =>
        window.api.dj.exportCollection(
          'serato',
          tracks.map((t) => ({ inputPath: t.inputPath, outputPath: t.outputPath })),
        ),
    },
    {
      id: 'm3u',
      label: 'M3U8',
      ext: '.m3u8',
      hint: tr('export.m3uHint'),
      run: () => window.api.exportM3u(buildM3u(tracks)),
    },
  ]

  return (
    <ModalShell
      onClose={onClose}
      backdropTestId="export-backdrop"
      labelledBy="export-title"
      className="flex w-[440px] flex-col rounded-2xl border border-[var(--color-line-strong)] bg-[var(--color-panel)] p-6"
    >
      <ModalHeader
        id="export-title"
        title={tr('export.title')}
        below={<p className="mt-1 text-sm text-fg-dim">{tr('export.subtitle')}</p>}
      >
        <ModalCloseButton testid="export-close" onClose={onClose} />
      </ModalHeader>
      <p data-testid="export-scope" className="text-xs text-fg-dim">
        {scope === 'selected'
          ? tr('common.scopeSelected', { count: tracks.length })
          : tr('common.scopeVisible', { count: tracks.length })}
      </p>
      {unconverted > 0 && (
        <p data-testid="export-unconverted" className="mt-3 text-xs text-warn">
          {tr('export.unconverted', { count: unconverted })}
        </p>
      )}
      {/* The padding, taken back by the margins, leaves the focus ring room inside the clip. */}
      <div
        data-testid="export-targets"
        className={`${WINDOW_SCROLL} mt-3 -mb-1 flex flex-col gap-2 py-1`}
      >
        {targets.map((t) => (
          <button
            key={t.id}
            type="button"
            data-testid={`export-${t.id}`}
            disabled={tracks.length === 0}
            onClick={() => {
              // Close only once the write lands: a disk-full or permission failure
              // keeps the modal open and says so, instead of closing as if the file
              // had been written. A cancelled save dialog resolves and closes quietly.
              t.run()
                .then(() => {
                  onExported?.(tracks.map((track) => track.inputPath))
                  onClose()
                })
                .catch((e: unknown) => setError(mainErrorMessage(e, tr, String(e))))
            }}
            className="press block shrink-0 rounded-lg border border-[var(--color-line)] px-4 py-3 text-left enabled:hover:bg-[var(--color-hover)] disabled:opacity-40"
          >
            <span className="flex items-center justify-between">
              <span className="text-sm font-medium">{t.label}</span>
              <span className="text-xs tabular-nums text-fg-dim">{t.ext}</span>
            </span>
            <span className="mt-1 block text-xs text-fg-dim">{t.hint}</span>
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" data-testid="export-error" className="mt-3 text-sm text-danger">
          {tr('export.failed', { error })}
        </p>
      )}
      <div className="mt-5 flex justify-end">
        <button
          type="button"
          data-testid="export-cancel"
          onClick={onClose}
          className={SECONDARY_BUTTON}
        >
          {tr('common.cancel')}
        </button>
      </div>
    </ModalShell>
  )
}
