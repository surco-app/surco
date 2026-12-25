import { ArrowRight, Check, Sparkles, TriangleAlert } from 'lucide-react'
import type React from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Release, ReleaseTrack, SearchProviderId } from '../../../shared/types'
import { type Assignment, assignTracks, reassign } from '../lib/assign'
import { matchTargetOf } from '../lib/autoMatch'
import { keepCoverArg } from '../lib/coverSource'
import { formatTime } from '../lib/duration'
import { readLabelPage } from '../lib/labelPage'
import {
  buildReleaseMeta,
  confidenceTier,
  durationDiffers,
  type ReleaseMetaPatch,
  trackDisplayTitle,
} from '../lib/release'
import { useAppSettings } from '../lib/settingsContext'
import { matchStatKey } from '../lib/stats'
import type { TrackItem } from '../types'
import { Select } from './Select'
import { Tooltip } from './Tooltip'

// "A1 So Right (Original Mix) (7:17)" — position + title, with the listed duration so two
// mixes of the same name stay tellable apart in the picker.
function trackLabel(track: ReleaseTrack): string {
  const head = [track.position, trackDisplayTitle(track)].filter(Boolean).join(' ')
  return track.duration ? `${head} (${track.duration})` : head
}

interface Props {
  files: TrackItem[]
  release: Release
  // The release's provider rides along so the caller can stamp which catalog filled
  // each row (the list's per-provider match filter reads it).
  onApply: (patches: { id: string; patch: ReleaseMetaPatch }[], provider: SearchProviderId) => void
}

// The per-file mapping under a chosen release: auto-assigns each selected file to a
// tracklist entry (by duration, then title) and lets the user correct the few it is
// unsure about before applying title/track/artist to every file at once. Search lives
// in the editor's Discogs column; this only owns the assignment, so the two never
// reimplement the same Discogs plumbing.
export function AlbumMatchRows({ files, release: given, onApply }: Props): React.JSX.Element {
  const { t: tr } = useTranslation()
  const { importFields, genrePresets, ignoredGenres, fullReleaseDate, replaceLowResCover } =
    useAppSettings()
  const [assignments, setAssignments] = useState<Assignment[]>([])
  // Applying is otherwise silent, so flash the button to "Applied" for a moment as the
  // acknowledgement; it reverts so the user can apply again after a correction.
  const [justApplied, setJustApplied] = useState(false)
  const filesRef = useRef(files)
  filesRef.current = files
  // The editor reads the release against the focused file's artist only; a label EP by
  // several acts must also lose each other act's "Artist - " prefix. readLabelPage only
  // touches the tracks prefixed with the artist it is given and leaves its own output as it
  // is, so reading once per file's artist is every file's own reading in one release.
  const fileArtists = files.map((f) => f.meta.artist ?? '').join('\n')
  // biome-ignore lint/correctness/useExhaustiveDependencies: fileArtists stands for the artists read from filesRef, so an unrelated file edit keeps the same release.
  const release = useMemo(
    () => filesRef.current.reduce((r, f) => readLabelPage(r, f.meta.artist), given),
    [given, fileArtists],
  )

  useEffect(() => {
    if (!justApplied) return
    const id = setTimeout(() => setJustApplied(false), 2000)
    return () => clearTimeout(id)
  }, [justApplied])

  // Re-run the assignment only when the release or the set of selected files changes —
  // keyed on the file ids, not the array identity, so a manual reassignment below (or an
  // unrelated re-render) never silently rebuilds the matches and discards the fixes.
  const fileIds = files.map((f) => f.id).join(',')
  // A row the user corrected by hand stays corrected when the selection grows or shrinks:
  // only a different release starts the matching over.
  const byHand = useRef<{ release: typeof release; rows: Map<string, Assignment> }>({
    release,
    rows: new Map(),
  })
  if (byHand.current.release !== release) byHand.current = { release, rows: new Map() }
  // biome-ignore lint/correctness/useExhaustiveDependencies: filesRef is read fresh; depending on `files` would rebuild every render and wipe manual reassignments. fileIds and release are the real triggers.
  useEffect(() => {
    setAssignments(
      assignTracks(
        filesRef.current.map((f) => ({
          id: f.id,
          target: matchTargetOf(f),
        })),
        release.tracklist,
        // Pass the album name so a file whose title belongs to neither it nor the
        // near-length cut is left unassigned instead of force-matched by duration alone.
        release.title,
      ).map((a) => byHand.current.rows.get(a.id) ?? a),
    )
  }, [release, fileIds])

  function apply(): void {
    const patches = assignments.flatMap((a) => {
      const file = files.find((f) => f.id === a.id)
      if (!a.track || !file) return []
      // Match this file's text tags to its track, but keep any cover it already
      // carries rather than overwriting it with the release image — the same
      // non-destructive rule as the single-track editor. Files with no cover are
      // filled from the release.
      return [
        {
          id: a.id,
          patch: buildReleaseMeta(
            file.meta,
            release,
            a.track,
            keepCoverArg(file, replaceLowResCover),
            importFields,
            genrePresets,
            fullReleaseDate,
            file.appliedRelease,
            ignoredGenres,
          ),
        },
      ]
    })
    if (!patches.length) return
    onApply(patches, release.provider)
    window.api.recordStat(matchStatKey(release.provider), patches.length)
    setJustApplied(true)
  }

  const matchedCount = assignments.filter((a) => a.track).length

  return (
    <div className="px-3 pb-2">
      <div className="flex flex-col gap-1">
        {assignments.map((a) => {
          const file = files.find((f) => f.id === a.id)
          if (!file) return null
          const tier = a.track ? confidenceTier(a.confidence) : undefined
          const lengthMismatch =
            file.duration !== undefined &&
            a.track &&
            durationDiffers(file.duration, a.track.duration)
              ? tr('match.lengthMismatch', {
                  track: a.track.duration,
                  length: formatTime(file.duration),
                })
              : undefined
          return (
            <div key={a.id} data-testid="match-row" className="flex items-center gap-3 py-1">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">
                  <Tooltip label={file.meta.title || file.fileName} />
                  {file.meta.title || file.fileName}
                </span>
                {file.duration !== undefined && (
                  <span className="text-xs tabular-nums text-fg-dim">
                    {formatTime(file.duration)}
                  </span>
                )}
                {lengthMismatch && (
                  <span
                    data-testid={`match-length-mismatch-${a.id}`}
                    role="img"
                    aria-label={lengthMismatch}
                    className="group/dot relative ml-1 inline-flex text-warn"
                  >
                    <TriangleAlert className="h-3 w-3" aria-hidden="true" />
                    <Tooltip label={lengthMismatch} align="start" scope="dot" />
                  </span>
                )}
              </span>
              <ArrowRight className="h-4 w-4 shrink-0 text-fg-faint" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <Select
                  fullWidth
                  testid={`match-select-${a.id}`}
                  label={file.meta.title || file.fileName}
                  value={a.track ? String(release.tracklist.indexOf(a.track)) : ''}
                  onChange={(v) => {
                    setJustApplied(false)
                    setAssignments((prev) => {
                      const next = reassign(
                        prev,
                        a.id,
                        v === '' ? undefined : release.tracklist[Number(v)],
                      )
                      const row = next.find((x) => x.id === a.id)
                      if (row) byHand.current.rows.set(a.id, row)
                      return next
                    })
                  }}
                  options={[
                    { value: '', label: tr('match.unassigned') },
                    ...release.tracklist.map((track, i) => ({
                      value: String(i),
                      label: trackLabel(track),
                    })),
                  ]}
                />
              </div>
              <span className="w-4 shrink-0 text-center">
                {tier && tier !== 'low' && (
                  <span
                    data-testid={`match-confidence-${a.id}`}
                    data-confidence={tier}
                    role="img"
                    // Accent and amber were the only difference between the tiers, so the
                    // name (and its tooltip) says which one this is. A sparkle, not a tick:
                    // a check reads as applied, and nothing is until the button is pressed.
                    aria-label={tr(tier === 'high' ? 'match.suggested' : 'match.toConfirm')}
                    className={`group/dot relative flex justify-center ${
                      tier === 'high' ? 'text-[var(--color-accent)]' : 'text-warn'
                    }`}
                  >
                    <Sparkles
                      data-testid={`match-sparkle-${a.id}`}
                      className="h-3 w-3"
                      aria-hidden="true"
                    />
                    <Tooltip
                      label={tr(tier === 'high' ? 'match.suggested' : 'match.toConfirm')}
                      align="end"
                      scope="dot"
                    />
                  </span>
                )}
              </span>
            </div>
          )
        })}
      </div>
      <button
        type="button"
        data-testid="match-apply"
        onClick={apply}
        disabled={matchedCount === 0}
        className={`press mt-3 w-full rounded-lg py-2 text-sm font-medium text-[var(--color-on-accent)] disabled:opacity-40 ${
          justApplied ? 'bg-good' : 'bg-[var(--color-accent)]'
        }`}
      >
        {justApplied ? (
          <span className="inline-flex items-center justify-center gap-1.5">
            <Check className="h-4 w-4" aria-hidden="true" />
            {tr('match.applied')}
          </span>
        ) : (
          tr('match.apply', { count: matchedCount })
        )}
      </button>
      {/* The flip to "Applied" is only seen; mounted empty from the start so assistive
          tech is already listening, this says the apply happened. */}
      <span data-testid="match-status" role="status" className="sr-only">
        {justApplied ? tr('match.applied') : ''}
      </span>
    </div>
  )
}
