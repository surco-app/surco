import type { TFunction } from 'i18next'
import { Folder } from 'lucide-react'
import type React from 'react'
import { useTranslation } from 'react-i18next'
import type { TrackProperties } from '../../../shared/types'
import type { useSkeletonHandoff } from '../hooks/useSkeletonHandoff'
import { formatTime } from '../lib/duration'
import { revealCommandKey } from '../lib/platform'
import { fileExtension, formatFileSize } from '../lib/properties'
import { formatKHz } from '../lib/quality'
import { Fact, FactList } from './FactList'
import { SectionSubhead } from './SectionSubhead'
import { Tooltip } from './Tooltip'

interface Props {
  properties: TrackProperties
  fileName: string
  inputPath: string
  duration: number | undefined
  handoff?: ReturnType<typeof useSkeletonHandoff>
}

// wide rows span both grid columns: a long free-text value (the file name, the folder
// button, the tag-format list) would be clipped to a half-width cell, so it keeps the
// full row while the short fixed facts pack two-up.
type PropRow = { id: string; label: string; value: string; full?: string; wide?: boolean }

// ffprobe names plain PCM by its sample type and byte order (pcm_s16le), which say nothing to
// a DJ. pcm_alaw and its kind are lossy codecs that only share the prefix.
function codecName(codec: string): string {
  return /^pcm_[suf]\d/.test(codec) ? 'PCM' : codec
}

// The rows Properties shows for a file, grouped into Audio and File, each marked wide when it
// takes both columns. The skeleton draws its placeholder from the same rows.
export function propertyGroups(
  p: TrackProperties,
  { fileName, inputPath, duration }: { fileName: string; inputPath: string; duration?: number },
  tr: TFunction,
  language: string,
): { id: string; label: string; rows: PropRow[] }[] {
  // The extension comes from the real source path, not the parsed fileName: the name has
  // dropped its extension and a "20. Title" prefix would otherwise print the title as caps.
  const ext = fileExtension(inputPath)
  // Show only the containing folder's name (the full path lives in the tooltip) so the
  // long absolute path doesn't blow out the row.
  const folderName =
    inputPath
      .slice(0, Math.max(inputPath.lastIndexOf('/'), inputPath.lastIndexOf('\\')))
      .split(/[/\\]/)
      .pop() || inputPath
  const kind = p.container.toUpperCase()
  const modeKey = p.channels <= 1 ? 'Mono' : p.channels === 2 ? 'Stereo' : 'Multi'
  const fmtDate = (ms: number | null): string =>
    ms === null
      ? ''
      : new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(ms)
  const row = (
    id: string,
    label: string,
    value: string,
    full?: string,
    wide?: boolean,
  ): PropRow | false => (value ? { id, label, value, full, wide } : false)
  const isRow = (r: PropRow | false): r is PropRow => r !== false
  return [
    {
      id: 'audio',
      label: tr('editor.propertiesGroupAudio'),
      rows: [
        row('kind', tr('editor.propKind'), kind),
        row(
          'codec',
          tr('editor.propCodec'),
          p.codec.toUpperCase() === kind ? '' : codecName(p.codec),
        ),
        row(
          'sampleRate',
          tr('editor.propSampleRate'),
          p.sampleRateHz ? formatKHz(p.sampleRateHz, language) : '',
        ),
        row(
          'bitDepth',
          tr('editor.propBitDepth'),
          p.bitDepth !== null ? tr('editor.propBitDepthValue', { bits: p.bitDepth }) : '',
        ),
        row(
          'channelMode',
          tr('editor.propChannelMode'),
          p.channels ? tr(`editor.channelMode${modeKey}`) : '',
        ),
        row(
          'bitrate',
          tr('editor.propBitrate'),
          p.bitrateKbps !== null ? tr('editor.propBitrateValue', { kbps: p.bitrateKbps }) : '',
        ),
        row(
          'duration',
          tr('editor.propDuration'),
          duration !== undefined ? formatTime(duration) : '',
        ),
        row('tagFormats', tr('editor.propTagFormats'), p.tagFormats.join(', '), undefined, true),
      ].filter(isRow),
    },
    {
      id: 'file',
      label: tr('editor.propertiesGroupFile'),
      // Short facts first so they pack two-up cleanly, then the wide free-text rows
      // (name, folder) span the full width at the end — interleaving a wide row between
      // the shorts would leave a half-empty cell whenever the shorts fell odd.
      rows: [
        row('extension', tr('editor.propExtension'), ext === kind ? '' : ext),
        row('size', tr('editor.propSize'), formatFileSize(p.sizeBytes, language)),
        row('created', tr('editor.propCreated'), fmtDate(p.createdMs)),
        row('modified', tr('editor.propModified'), fmtDate(p.modifiedMs)),
        row('fileName', tr('editor.propFileName'), fileName, undefined, true),
        row('path', tr('editor.propPath'), folderName, inputPath, true),
      ].filter(isRow),
    },
  ]
    .filter((g) => g.rows.length > 0)
    .map((group) => {
      // The wide rows sit at the end of each group, so any leftover cell can only be
      // the last SHORT row when the shorts come out odd. Stretch that one to the full
      // width too, and the grid never shows an empty half-cell.
      const shortCount = group.rows.filter((r) => !r.wide).length
      const lastShortId = shortCount % 2 === 1 ? group.rows[shortCount - 1]?.id : undefined
      return {
        ...group,
        rows: group.rows.map((r) => ({ ...r, wide: r.wide || r.id === lastShortId })),
      }
    })
}

// The technical facts ffprobe reads off the source, formatted for a human (kHz, Bit,
// kbps, MB) and grouped into Audio / File so a DJ can vet a rip. Each row drops out
// when its value is empty rather than printing a blank line.
export function PropertiesReadout({
  properties: p,
  fileName,
  inputPath,
  duration,
  handoff,
}: Props): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const groups = propertyGroups(p, { fileName, inputPath, duration }, tr, i18n.language)
  return (
    <div data-testid="properties-readout" className="mt-4 space-y-3 @container" {...handoff}>
      {groups.map((group) => (
        <div key={group.id}>
          <SectionSubhead className="mb-2 block">{group.label}</SectionSubhead>
          <FactList testid={`properties-rows-${group.id}`}>
            {group.rows.map((r) => (
              <Fact key={r.id} testid={`property-${r.id}`} label={r.label} wide={r.wide}>
                {r.id === 'path' ? (
                  <button
                    type="button"
                    data-testid="property-reveal"
                    onClick={() => window.api.reveal(inputPath)}
                    aria-label={`${tr(revealCommandKey())}: ${r.value}`}
                    className="press inline-flex max-w-full items-center gap-1.5 align-middle text-[var(--color-accent)] hover:underline"
                  >
                    <Folder className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{r.value}</span>
                    {r.full && <Tooltip label={r.full} />}
                  </button>
                ) : (
                  <span className="relative">
                    {r.value}
                    {r.full && <Tooltip label={r.full} />}
                  </span>
                )}
              </Fact>
            ))}
          </FactList>
        </div>
      ))}
    </div>
  )
}
