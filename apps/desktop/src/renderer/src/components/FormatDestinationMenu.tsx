import { Check, Disc3, FolderOpen } from 'lucide-react'
import type React from 'react'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { FORMAT_SETTINGS, OUTPUT_FORMATS } from '../../../shared/outputFormats'
import type { FormatSetting, LibraryCopyAction, OutputFormat } from '../../../shared/types'
import type { Destination } from '../lib/destination'
import { replaceNote } from '../lib/exportLabel'
import { ignoreDisabledClick } from '../lib/menuStep'
import { SPLIT_ITEM, SPLIT_MENU } from './SplitButton'

export function FormatDestinationMenu({
  menuRef,
  onMenuKeyDown,
  offerSource,
  formats = true,
  outputFormat,
  exportedFormat,
  destination,
  destinations,
  sourceFormats = [],
  onPickFormat,
  onPickDestination,
  clearAfter = false,
  onToggleClearAfter,
  // As wide as its widest row that must not wrap, «Export to DJ app…», and no narrower than
  // before: the other rows still wrap inside it. A fixed 224 px broke that row in two in six
  // of the eight languages, and a width fitted to this Mac's font could break it on another.
  className = `${SPLIT_MENU} w-min min-w-56`,
  bare,
  libraryCopy,
  libraryActions,
}: {
  menuRef: React.RefObject<HTMLDivElement | null>
  onMenuKeyDown: (e: React.KeyboardEvent) => void
  offerSource: boolean
  formats?: boolean
  outputFormat: FormatSetting
  exportedFormat: OutputFormat | null | undefined
  destination: Destination
  destinations: readonly Destination[]
  sourceFormats?: readonly string[]
  onPickFormat: (format: FormatSetting) => void
  onPickDestination: (destination: Destination) => void
  clearAfter?: boolean
  onToggleClearAfter?: () => void
  className?: string
  bare: boolean
  libraryCopy?: {
    heading: string
    // The row marked as what the body does; none while the copy is still compared.
    marked?: LibraryCopyAction | 'convert'
    updatable: boolean
    replaceable: boolean
    onPick: (action: LibraryCopyAction | undefined) => void
  }
  // A library track's menu: what it can do besides converting, after its destination.
  libraryActions?: { revealPath?: string; onExportCollection: () => void; onDone: () => void }
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const libraryHeadingId = useId()
  const formatHeadingId = useId()
  const destinationHeadingId = useId()
  const revealPath = libraryActions?.revealPath
  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={tr('editor.chooseFormat')}
      onKeyDown={onMenuKeyDown}
      onClickCapture={ignoreDisabledClick}
      data-bare={bare}
      className={className}
    >
      {/* First, since with a copy in the library the body's press acts on that copy: Update
          and Replace sound alike, so each says in grey what it does to it. Convert leads them,
          marked while it is what the body does: with both rows unmarked under a body saying
          Convert, the menu read as a bug (07/12). Over a copy of the same recording too, for
          the DJ who keeps that copy and wants this file in another format as well (11/12). */}
      {libraryCopy && (
        <fieldset aria-labelledby={libraryHeadingId} className="min-w-0">
          <p
            id={libraryHeadingId}
            data-testid="library-copy-heading"
            className="px-3 pt-1 pb-0.5 text-label font-medium text-fg-dim"
          >
            {libraryCopy.heading}
          </p>
          {(
            [
              ['convert', 'editor.convertAction', 'editor.libraryCopyAddsNew'],
              ['update', 'editor.update', 'editor.libraryCopyKeepsAudio'],
              ['replace', 'editor.replaceAction', 'editor.libraryCopyWithThisFile'],
            ] as const
          ).map(([action, verb, note]) => (
            <button
              key={action}
              type="button"
              data-testid={`library-copy-${action}`}
              role="menuitemradio"
              aria-checked={action === libraryCopy.marked}
              aria-disabled={
                (action === 'update'
                  ? !libraryCopy.updatable
                  : action === 'replace' && !libraryCopy.replaceable) || undefined
              }
              onClick={() => libraryCopy.onPick(action === 'convert' ? undefined : action)}
              className={`${SPLIT_ITEM} aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-transparent ${
                action === libraryCopy.marked ? 'font-medium text-[var(--color-accent)]' : ''
              }`}
            >
              <span className="flex flex-col">
                {tr(verb)}
                <span className="text-label font-normal text-fg-dim">{tr(note)}</span>
              </span>
            </button>
          ))}
        </fieldset>
      )}
      {formats && (
        <fieldset aria-labelledby={formatHeadingId} className="min-w-0">
          <p
            id={formatHeadingId}
            className={`px-3 pb-0.5 text-label font-medium text-fg-dim ${
              libraryCopy ? 'mt-1 border-t border-[var(--color-line)] pt-2' : 'pt-1'
            }`}
          >
            {tr('editor.menuFormat')}
          </p>
          {/* "Same as source" only means something over several files at once — a single
              track's own format IS its own format, so resolving it there is equivalent
              and more informative. Offered only when converting a selection. */}
          {(offerSource ? FORMAT_SETTINGS : OUTPUT_FORMATS).map((id) => (
            <button
              key={id}
              type="button"
              data-testid={`process-format-${id}`}
              role="menuitemradio"
              aria-checked={id === outputFormat}
              onClick={() => onPickFormat(id)}
              className={`${SPLIT_ITEM} ${
                id === outputFormat ? 'font-medium text-[var(--color-accent)]' : ''
              }`}
            >
              {tr(`settings.formats.${id}`)}
              {id === exportedFormat && (
                <Check className="h-3.5 w-3.5 text-good" strokeWidth={2.5} aria-hidden="true" />
              )}
            </button>
          ))}
        </fieldset>
      )}
      {destinations.length > 0 && (
        <fieldset aria-labelledby={destinationHeadingId} className="min-w-0">
          <p
            id={destinationHeadingId}
            className={`px-3 pb-0.5 text-label font-medium text-fg-dim ${
              formats ? 'mt-1 border-t border-[var(--color-line)] pt-2' : 'pt-1'
            }`}
          >
            {tr('editor.menuDestination')}
          </p>
          {destinations.map((d) => (
            <button
              key={d}
              type="button"
              data-testid={`process-destination-${d}`}
              role="menuitemradio"
              aria-checked={d === destination}
              // Music can't ingest FLAC — the same pin the Settings radio applies.
              aria-disabled={(d === 'appleMusic' && outputFormat === 'flac') || undefined}
              onClick={() => onPickDestination(d)}
              className={`${SPLIT_ITEM} aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-transparent ${
                d === destination ? 'font-medium text-[var(--color-accent)]' : ''
              }`}
            >
              {d === 'overwrite' ? (
                <span className="flex flex-col">
                  {tr(`settings.destinations.${d}`)}
                  <span className="text-label font-normal text-warn">
                    {tr('editor.menuOverwriteNote')}
                  </span>
                </span>
              ) : d === 'library' ? (
                <span className="flex flex-col">
                  {tr('editor.menuReplaceInLibrary')}
                  <span
                    data-testid="process-destination-library-note"
                    className="text-label font-normal text-warn"
                  >
                    {replaceNote(tr, i18n.language, sourceFormats)}
                  </span>
                </span>
              ) : (
                tr(`settings.destinations.${d}`)
              )}
            </button>
          ))}
        </fieldset>
      )}
      {libraryActions && (
        <div className="mt-1 border-t border-[var(--color-line)] pt-1">
          <button
            type="button"
            data-testid="export-collection"
            role="menuitem"
            onClick={() => {
              libraryActions.onDone()
              libraryActions.onExportCollection()
            }}
            className={`${SPLIT_ITEM} justify-start gap-2 whitespace-nowrap`}
          >
            <Disc3 className="h-3.5 w-3.5 shrink-0 text-fg-dim" aria-hidden="true" />
            {tr('editor.exportCollection')}
          </button>
          {revealPath && (
            <button
              type="button"
              data-testid="show-file"
              role="menuitem"
              onClick={() => {
                libraryActions.onDone()
                window.api.reveal(revealPath)
              }}
              className={`${SPLIT_ITEM} justify-start gap-2`}
            >
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-fg-dim" aria-hidden="true" />
              {tr('editor.showFile')}
            </button>
          )}
        </div>
      )}
      {/* Last and set apart: it is no choice of format or place but what happens to the
          list once the batch ends, and it stays open so the mark shows what was switched. */}
      {onToggleClearAfter && (
        <div className="mt-1 border-t border-[var(--color-line)] pt-1">
          <button
            type="button"
            data-testid="process-clear-after"
            role="menuitemcheckbox"
            aria-checked={clearAfter}
            onClick={onToggleClearAfter}
            className={`${SPLIT_ITEM} gap-2 whitespace-nowrap`}
          >
            {tr('settings.clearListAfterConvert')}
            <Check
              className={`h-3.5 w-3.5 shrink-0 text-[var(--color-accent)] ${clearAfter ? '' : 'invisible'}`}
              strokeWidth={2.5}
              aria-hidden="true"
            />
          </button>
        </div>
      )}
    </div>
  )
}
