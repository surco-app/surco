import type { MetaTextKey, Release, ReleaseTrack } from '../../../shared/types'
import type { TrackItem } from '../types'
import { keepCoverArg } from './coverSource'
import { buildReleaseMeta, type ReleaseMetaPatch } from './release'

interface ApplySettings {
  importFields: MetaTextKey[]
  genrePresets: string[]
  ignoredGenres: string[]
  fullReleaseDate: boolean
  replaceLowResCover: boolean
}

// What applying a release to several files writes on each, by the user's settings. Match each
// file's text tags to its track, but keep any cover it already carries rather than overwriting
// it with the release image — the same non-destructive rule as the single-track editor. Files
// with no cover are filled from the release, and one without a track is left alone.
export function releasePatches(
  rows: { file: TrackItem | undefined; track: ReleaseTrack | undefined }[],
  release: Release,
  settings: ApplySettings,
): { id: string; patch: ReleaseMetaPatch }[] {
  return rows.flatMap(({ file, track }) =>
    file && track
      ? [
          {
            id: file.id,
            patch: buildReleaseMeta(
              file.meta,
              release,
              track,
              keepCoverArg(file, settings.replaceLowResCover),
              settings.importFields,
              settings.genrePresets,
              settings.fullReleaseDate,
              file.appliedRelease,
              settings.ignoredGenres,
            ),
          },
        ]
      : [],
  )
}
