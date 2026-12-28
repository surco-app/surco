import type React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FormatSetting } from '../../../shared/types'
import type { CleanupOffer } from '../hooks/useConfirmFlows'
import type { AppleMusicIndex } from '../lib/appleMusicLibrary'
import { convertGate, holdsLooseTrack, leftOutNote } from '../lib/batch'
import { DESTINATIONS, type Destination, neverToMusic, toDestination } from '../lib/destination'
import { isMacOS } from '../lib/platform'
import type { SelectionStatus } from '../lib/selectionStatus'
import { useAppSettings } from '../lib/settingsContext'
import type { TrackItem } from '../types'
import { ConvertFooter } from './ConvertFooter'

export interface SideDoneActions {
  // What its menu picked, each undefined while the DJ has not touched it.
  onConvertAgain: (format?: FormatSetting, destination?: Destination) => void
  onAddToAppleMusic: () => void
  onCleanUp: (offer: CleanupOffer) => void
  onExportCollection: () => void
}

interface Props extends SideDoneActions {
  songs: TrackItem[]
  status: SelectionStatus
  libraryIndex: AppleMusicIndex | null
}

// The foot of a side whose songs are all converted: the one a selection of them shows. Its
// picks live here and not with the editor's, so they never reach the button of the side.
export function SideDone({
  songs,
  status,
  libraryIndex,
  onConvertAgain,
  onAddToAppleMusic,
  onCleanUp,
  onExportCollection,
}: Props): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const {
    outputFormat,
    addToAppleMusic,
    overwriteOriginal,
    convertBesideOriginal,
    normalize,
    requiredFields,
    customFields,
  } = useAppSettings()
  const [formatPick, setFormatPick] = useState<FormatSetting>()
  const [destinationPick, setDestinationPick] = useState<Destination>()
  const format = formatPick ?? outputFormat
  const leftOut = leftOutNote(
    convertGate(songs, requiredFields, customFields, libraryIndex, true),
    tr,
    i18n.language,
  )
  const destination =
    destinationPick ??
    toDestination(
      addToAppleMusic && isMacOS(),
      format === 'flac',
      overwriteOriginal,
      convertBesideOriginal,
    )
  return (
    <ConvertFooter
      item={songs[0]}
      spectrum={undefined}
      isMulti
      selectedCount={songs.length}
      status={status}
      stale={false}
      done
      incomplete={leftOut !== null}
      incompleteReason={leftOut ?? undefined}
      willEditInPlace={false}
      tagsOnly={false}
      sameFormat={false}
      upToDate={false}
      destination={destination}
      destinations={
        holdsLooseTrack(songs) ? DESTINATIONS.filter((d) => d !== 'appleMusic' || isMacOS()) : []
      }
      neverToMusic={neverToMusic(songs)}
      format={format}
      exportedFormat={null}
      musicExt={format}
      // The volume of the songs is set right above.
      normalizeCfg={{ ...normalize, mode: 'none' }}
      onOpenNormalize={() => {}}
      onSelectFormat={(picked) => {
        setFormatPick(picked)
        // Music takes no FLAC, so the pick falls back as it does in the menu of a track.
        if (picked === 'flac' && destinationPick === 'appleMusic') setDestinationPick('folder')
      }}
      onSelectDestination={setDestinationPick}
      onProcess={() => onConvertAgain(formatPick, destinationPick)}
      onAddToAppleMusic={onAddToAppleMusic}
      onCleanUp={onCleanUp}
      onExportCollection={onExportCollection}
    />
  )
}
