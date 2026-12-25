import type React from 'react'
import { useTranslation } from 'react-i18next'
import type { TrackProperties } from '../../../shared/types'
import { fileExtension } from '../lib/properties'
import { isLosslessContainer } from '../lib/quality'
import { Fact, FactList } from './FactList'
import { propertyGroups } from './PropertiesReadout'

// The placeholder shown while ffprobe reads a fresh track's technical facts. It is drawn on
// the rows of the real table, the Audio and File groups, so the facts land in their place.
const BAR = 'skeleton-sweep block rounded bg-[var(--color-panel-2)]'

// What ffprobe reports for a file of this extension, as far as it decides which rows show:
// PCM and AAC are named apart from their container, only lossless has a bit depth, an .m4a is
// read as AAC and the tags are taken as there. A file that proves otherwise moves a row, not
// the whole table.
function expectedProperties(inputPath: string): TrackProperties {
  const ext = fileExtension(inputPath).toLowerCase()
  const container = ['m4a', 'mp4'].includes(ext)
    ? 'mov'
    : ['aif', 'aiff'].includes(ext)
      ? 'aiff'
      : ext
  const codec = ['wav', 'aif', 'aiff'].includes(ext)
    ? 'pcm_s16le'
    : container === 'mov'
      ? 'aac'
      : ext
  return {
    codec,
    container,
    sampleRateHz: 44100,
    bitDepth: isLosslessContainer(ext) ? 16 : null,
    channels: 2,
    bitrateKbps: 320,
    sizeBytes: 1,
    createdMs: 1,
    modifiedMs: 1,
    tagFormats: ['ID3v2.3'],
  }
}

export function PropertiesSkeleton({
  inputPath,
  fileName,
  duration,
}: {
  inputPath: string
  fileName: string
  duration?: number
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const groups = propertyGroups(
    expectedProperties(inputPath),
    { fileName, inputPath, duration },
    tr,
    i18n.language,
  )
  return (
    <div data-testid="properties-skeleton" className="mt-4 space-y-3 @container">
      {groups.map((group) => (
        <div key={group.id}>
          <div className={`mb-2 h-4 w-12 ${BAR}`} />
          <FactList testid="properties-skeleton-group">
            {group.rows.map((r) => (
              <Fact key={r.id} label={<span className={`h-2.5 w-16 ${BAR}`} />} wide={r.wide}>
                <span className={`h-2.5 w-10 ${BAR}`} />
              </Fact>
            ))}
          </FactList>
        </div>
      ))}
    </div>
  )
}
