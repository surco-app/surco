import { Pencil, RefreshCw } from 'lucide-react'
import type React from 'react'
import { useTranslation } from 'react-i18next'
import { fileNamePart, formatExtension } from '../../../shared/format'
import type { OutputFormat } from '../../../shared/types'
import type { TrackItem } from '../types'
import { SectionBody } from './SectionBody'
import { SectionHeader } from './SectionHeader'
import { SECTION_ROOT } from './SectionStrip'
import { Tooltip } from './Tooltip'

interface Props {
  item: TrackItem
  // The format pick, shown as the fixed extension after the editable name.
  format: OutputFormat
  // The name shown when the track has no manual outputName: the file's own name, or the
  // pattern-derived name when auto-apply is on (App computes which).
  defaultOutputName: string
  // Settings → Naming: when on, the pattern applies automatically, so the manual
  // Reset button is redundant and hidden (the pencil stays).
  autoApply: boolean
  willEditInPlace: boolean
  inSourceFolder: boolean
  open: boolean
  onToggle: () => void
  onChangeName: (outputName: string) => void
  onRegenerateName: () => void
  onOpenRename: () => void
}

// The title and both words take 359 px in Spanish, the longest of the eight languages. Under
// that only the icons show, or the title would give way to them; the words still name them.
const WORD = 'sr-only @[23rem]:not-sr-only'

// The output file-name section: the editable name, the regenerate-from-pattern
// button, and the pattern-builder opener. The editor hides this in multi-select and
// replaces it with the overwrite notice when overwrite mode pins the name.
export function OutputNameSection({
  item,
  format,
  defaultOutputName,
  autoApply,
  willEditInPlace,
  inSourceFolder,
  open,
  onToggle,
  onChangeName,
  onRegenerateName,
  onOpenRename,
}: Props): React.JSX.Element {
  const { t: tr } = useTranslation()
  const name = item.outputName ?? defaultOutputName
  const folder = inSourceFolder
    ? ''
    : name
        .split('/')
        .map((segment) => segment.trim())
        .filter(Boolean)
        .slice(0, -1)
        .join('/')
  return (
    <div data-testid="editor-output-name" className={`@container ${SECTION_ROOT}`}>
      <SectionHeader
        sectionId="output"
        title={tr('editor.outputName')}
        open={open}
        onToggle={onToggle}
        // The exact name the export will write, verifiable without unfolding.
        summary={`${inSourceFolder ? fileNamePart(name) : name}.${formatExtension(format, item.inputPath)}`}
        summaryTestId="output-name-summary"
        // Both buttons act on the name field below, so they fold with the section;
        // folded, the header keeps only the summary of what will be written.
        right={
          open && (
            <span className="flex items-center gap-1">
              {!autoApply && (
                <button
                  type="button"
                  data-testid="regenerate-output-name"
                  aria-description={tr('editor.regenerateHint')}
                  onClick={onRegenerateName}
                  className="press relative flex h-6 items-center gap-1.5 rounded-md px-1.5 text-xs whitespace-nowrap text-fg-dim hover:bg-[var(--color-hover)] hover:text-fg"
                >
                  <RefreshCw className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className={WORD}>{tr('editor.regenerate')}</span>
                  <Tooltip label={tr('editor.regenerateHint')} align="end" />
                </button>
              )}
              <button
                type="button"
                data-testid="customize-output-name"
                aria-description={tr('editor.regenerateCustom')}
                onClick={onOpenRename}
                className="press relative flex h-6 items-center gap-1.5 rounded-md px-1.5 text-xs whitespace-nowrap text-fg-dim hover:bg-[var(--color-hover)] hover:text-fg"
              >
                <Pencil className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className={WORD}>{tr('editor.changePattern')}</span>
                <Tooltip label={tr('editor.regenerateCustom')} align="end" />
              </button>
            </span>
          )
        }
      />
      <SectionBody open={open}>
        <label className="relative mt-4 block">
          <input
            data-testid="output-name"
            value={item.outputName ?? defaultOutputName}
            onChange={(e) => onChangeName(e.target.value)}
            className="w-full rounded-lg border border-[var(--color-input-border)] bg-[var(--color-field)] py-2 pr-14 pl-3 text-sm outline-none focus:border-[var(--color-accent)]"
          />
          <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-fg-dim">
            .{formatExtension(format, item.inputPath)}
          </span>
        </label>
        {folder && (
          <p className="mt-2 text-xs text-fg-dim" data-testid="output-name-folder">
            {tr('editor.outputNameFolder', { folder })}
          </p>
        )}
        {willEditInPlace && (
          <p className="mt-2 text-xs text-fg-dim" data-testid="output-name-hint">
            {tr(
              fileNamePart(name).normalize('NFC') === item.fileName.normalize('NFC')
                ? 'editor.outputNameHintSameName'
                : 'editor.outputNameHintInPlace',
            )}
          </p>
        )}
      </SectionBody>
    </div>
  )
}
