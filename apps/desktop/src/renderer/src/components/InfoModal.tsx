import type React from 'react'
import { useTranslation } from 'react-i18next'
import { useSkeletonHandoff } from '../hooks/useSkeletonHandoff'
import { useTrackProperties } from '../hooks/useTrackProperties'
import { WINDOW_SCROLL } from '../lib/windowScroll'
import type { TrackItem } from '../types'
import { ModalCloseButton, ModalHeader } from './ModalHeader'
import { ModalShell } from './ModalShell'
import { PropertiesReadout } from './PropertiesReadout'
import { PropertiesSkeleton } from './PropertiesSkeleton'

interface Props {
  track: TrackItem
  onClose: () => void
}

// The read-only technical facts of one file, opened on demand (⌘I, the track menu,
// the palette) the way Finder's Get Info is: the same readout as the editor's
// Properties section, reachable with that section folded, hidden or off screen.
export function InfoModal({ track, onClose }: Props): React.JSX.Element {
  const { t: tr } = useTranslation()
  const { data: properties, isError } = useTrackProperties(track.inputPath, true)
  const handoff = useSkeletonHandoff(properties === undefined && !isError, !!properties)
  return (
    <ModalShell
      onClose={onClose}
      backdropTestId="info-backdrop"
      dialogTestId="info-modal"
      labelledBy="info-title"
      cap="80vh"
      className="flex w-[640px] max-w-[calc(100vw-2rem)] flex-col rounded-2xl border border-[var(--color-line-strong)] bg-[var(--color-panel)] p-6"
    >
      <ModalHeader id="info-title" title={tr('info.title')} flush>
        <ModalCloseButton testid="info-close" onClose={onClose} />
      </ModalHeader>
      <div className={`${WINDOW_SCROLL} pb-1`}>
        {properties ? (
          <PropertiesReadout
            properties={properties}
            fileName={track.fileName}
            inputPath={track.inputPath}
            duration={track.duration}
            handoff={handoff}
          />
        ) : properties === null || isError ? (
          <p className="mt-4 text-xs text-fg-dim">{tr('editor.propertiesUnavailable')}</p>
        ) : (
          <PropertiesSkeleton
            inputPath={track.inputPath}
            fileName={track.fileName}
            duration={track.duration}
          />
        )}
      </div>
    </ModalShell>
  )
}
