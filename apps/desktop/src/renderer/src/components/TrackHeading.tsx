import type React from 'react'
import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import { formatTime } from '../lib/duration'
import type { TrackItem } from '../types'

export interface TrackInfo {
  title: string
  artist: string
  bpm: string
  key: string
  cover?: string
}

export function trackInfoOf(item: TrackItem): TrackInfo {
  return {
    title: item.meta.title || item.listLabel,
    artist: item.meta.artist,
    bpm: item.meta.bpm,
    key: item.meta.key,
    cover: item.coverUrl ?? item.embeddedCover ?? item.sourcePreview?.coverUrl,
  }
}

// Which track a full-window section is about: it covers the list and the editor, the two
// places that say so.
export function TrackHeading({
  testid,
  track,
  fallbackTitle,
  durationSec,
  bpm = track?.bpm,
  mark,
}: {
  // Its parts are `${testid}-cover`, `-meta`, `-duration`, `-bpm` and `-key`.
  testid: string
  track?: TrackInfo
  fallbackTitle?: string
  durationSec?: number
  // Read from the audio instead of the tags.
  bpm?: string
  mark?: React.ReactNode
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const facts = [
    durationSec !== undefined && { id: 'duration', text: formatTime(durationSec) },
    bpm && { id: 'bpm', text: tr('editor.cues.bpm', { bpm }) },
    track?.key && { id: 'key', text: track.key },
  ].filter((fact) => fact !== false && fact !== undefined && fact !== '')
  return (
    <>
      {track?.cover ? (
        <img
          data-testid={`${testid}-cover`}
          src={track.cover}
          alt=""
          className="h-10 w-10 shrink-0 rounded-md object-cover"
        />
      ) : (
        <div
          aria-hidden="true"
          className="h-10 w-10 shrink-0 rounded-md bg-[var(--color-panel-2)]"
        />
      )}
      <div className="flex min-w-0 flex-col gap-0.5">
        <div className="truncate text-base font-semibold text-fg">
          {track?.title || fallbackTitle}
        </div>
        <div className="flex min-w-0 items-center gap-1.5 text-xs">
          {track?.artist && <span className="truncate text-fg-dim">{track.artist}</span>}
          <div
            data-testid={`${testid}-meta`}
            className="flex shrink-0 items-center gap-1.5 tabular-nums text-fg-faint"
          >
            {facts.map(({ id, text }, i) => (
              <Fragment key={id}>
                {(i > 0 || track?.artist) && <span aria-hidden="true">·</span>}
                <span data-testid={`${testid}-${id}`}>{text}</span>
              </Fragment>
            ))}
          </div>
          {mark}
        </div>
      </div>
    </>
  )
}
