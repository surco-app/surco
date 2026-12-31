import {
  AudioLines,
  Database,
  Disc3,
  FolderDown,
  Headphones,
  Heart,
  Music,
  Radio,
  Share,
  Store,
} from 'lucide-react'
import type React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DONATE_URL, PAYPAL_ME_LABEL, PAYPAL_ME_URL } from '../../../../shared/donate'
import type { LifetimeStats, Settings } from '../../../../shared/types'
import { useFailureHere } from '../../hooks/useFailureHere'
import { formatCount, formatMatchCount, nextMilestone, timeSavedText } from '../../lib/stats'
import { renderStatsImage, statsImageCells } from '../../lib/statsImage'
import { FailureNote } from '../FailureNote'
import { Tooltip } from '../Tooltip'
import { SETTINGS_ACTION } from './SettingsPrimitives'

interface Props {
  settings: Settings
}

// The "what Surco did for me" tallies, one tile each; the label comes from
// settings.stats.<key> so the grid, the i18n files and the persisted Settings shape share
// the same key names. The two match counts live apart in the source split below, since
// together they read as one proportion, not two more equal boxes.
const ACTIVITY_CELLS: { key: keyof LifetimeStats; icon: typeof FolderDown }[] = [
  { key: 'imported', icon: FolderDown },
  { key: 'listened', icon: Headphones },
  { key: 'analyzed', icon: AudioLines },
]

// The whole activity tally set, still the one source of truth for "has anything happened"
// and for the share card's cells.
const CELLS: { key: keyof LifetimeStats; icon: typeof FolderDown }[] = [
  ...ACTIVITY_CELLS,
  { key: 'discogsMatches', icon: Disc3 },
  { key: 'bandcampMatches', icon: Store },
  { key: 'deezerMatches', icon: Radio },
  { key: 'beatportMatches', icon: AudioLines },
  { key: 'musicbrainzMatches', icon: Database },
  { key: 'itunesMatches', icon: Music },
]

// Matches by source as one proportional bar, a segment per source with the raw counts
// beside their swatches, both ranked from the most matches to the fewest. Sources with no
// matches are left out, and with none at all the card is not drawn: a chart of nothing.
function MatchSplit({
  heading,
  sources,
}: {
  heading: string
  sources: { key: string; label: string; count: number; swatch: string }[]
}): React.JSX.Element | null {
  const { i18n } = useTranslation()
  const ranked = sources.filter((s) => s.count > 0).sort((a, b) => b.count - a.count)
  if (ranked.length === 0) return null
  const total = ranked.reduce((sum, s) => sum + s.count, 0)
  return (
    <div data-testid="stats-match-split" className="text-left">
      <p className="text-xs font-medium text-fg-muted">{heading}</p>
      <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-[var(--color-field)]">
        {ranked.map((s) => (
          <div
            key={s.key}
            data-testid={`stats-match-${s.key}`}
            className={`h-full ${s.swatch}`}
            style={{ width: `${(s.count / total) * 100}%` }}
          />
        ))}
      </div>
      <div className="mt-2 flex flex-wrap justify-between gap-x-2 gap-y-1 text-xs">
        {ranked.map((s) => (
          <span
            key={s.key}
            className="inline-flex items-center gap-1 whitespace-nowrap text-fg-muted"
          >
            <span className={`h-2 w-2 rounded-full ${s.swatch}`} aria-hidden="true" />
            {s.label}
            <span
              data-testid={`stats-${s.key}Matches`}
              className="font-semibold tabular-nums text-fg"
            >
              {s.count >= 1000 && <Tooltip label={String(s.count)} />}
              {formatMatchCount(s.count, i18n.language)}
            </span>
          </span>
        ))}
      </div>
    </div>
  )
}

export function StatsTab({ settings }: Props): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const { failure, say, clear } = useFailureHere()
  const { conversionCount, stats } = settings
  const anyActivity = conversionCount > 0 || CELLS.some(({ key }) => stats[key] > 0)
  const milestone = nextMilestone(conversionCount)
  const saved = timeSavedText(tr, conversionCount, i18n.language)
  // Composes the story-sized share card (an Instagram-ready PNG of these same numbers)
  // and hands it to the save dialog. Guarded against double-clicks while composing.
  const [sharing, setSharing] = useState(false)
  const shareImage = async (): Promise<void> => {
    if (sharing) return
    setSharing(true)
    clear()
    try {
      const png = renderStatsImage({
        title: tr('settings.stats.shareTitle'),
        language: i18n.language,
        conversionCount,
        countLabel: tr('settings.stats.shareHeroLabel'),
        cells: statsImageCells(stats).map(({ key, value }) => ({
          value,
          label: tr(`settings.stats.${key}`),
        })),
        timeSaved: conversionCount > 0 ? saved.headline : null,
        perTrack: conversionCount > 0 ? saved.perTrack : null,
        footer: tr('settings.stats.shareFooter'),
      })
      await window.api.exportStatsImage(png)
    } catch (err) {
      // Composition only draws numbers already on screen, but the save still crosses IPC to
      // write a file — permissions, a full disk, a bad path. The user pressed Share and saw
      // the spinner finish; silence here reads as "it worked" with no image to show for it.
      console.error('stats image failed', err)
      say(tr('errors.statsImage'))
    } finally {
      setSharing(false)
    }
  }
  return (
    <div className="flex min-h-[280px] flex-col items-center justify-center text-center">
      {conversionCount > 0 && (
        <>
          <p data-testid="stats-count" className="text-figure font-semibold tabular-nums text-fg">
            {formatCount(conversionCount, i18n.language)}
          </p>
          <p className="mt-0.5 text-sm text-fg-muted">{tr('settings.stats.count')}</p>
          {milestone !== null && (
            <div data-testid="stats-milestone" className="mt-3 w-full max-w-xs">
              <div className="h-1.5 overflow-hidden rounded-full bg-[var(--color-field)]">
                <div
                  className="h-full rounded-full bg-[var(--color-accent)]"
                  style={{ width: `${Math.min(100, (conversionCount / milestone) * 100)}%` }}
                />
              </div>
              <p className="mt-1.5 text-xs text-fg-dim">
                {tr('settings.stats.milestone', {
                  milestone: formatCount(milestone, i18n.language),
                  remaining: formatCount(milestone - conversionCount, i18n.language),
                })}
              </p>
            </div>
          )}
        </>
      )}
      {anyActivity ? (
        <div className="mt-4 flex w-full max-w-xl flex-col gap-3">
          {/* The three "what Surco did" tallies read as equals; the number leads, the
              label sits under it. */}
          <div className="grid grid-cols-3 gap-6">
            {ACTIVITY_CELLS.map(({ key, icon: Icon }) => (
              <div key={key} data-testid={`stats-${key}`} className="min-w-0">
                <Icon size={15} className="mx-auto text-fg-dim" aria-hidden="true" />
                <p
                  data-testid={`stats-${key}-figure`}
                  className="mt-1.5 text-xl font-semibold tracking-[-0.02em] tabular-nums text-fg"
                >
                  {formatCount(stats[key], i18n.language)}
                </p>
                <p className="mt-0.5 text-xs leading-tight text-fg-muted">
                  {tr(`settings.stats.${key}`)}
                </p>
              </div>
            ))}
          </div>
          <MatchSplit
            heading={tr('settings.stats.matchSources')}
            sources={[
              {
                key: 'discogs',
                label: tr('settings.provider.discogs'),
                count: stats.discogsMatches,
                swatch: 'bg-[var(--color-accent)]',
              },
              {
                key: 'bandcamp',
                label: tr('settings.provider.bandcamp'),
                count: stats.bandcampMatches,
                swatch: 'bg-[var(--color-fg-dim)]/70',
              },
              {
                key: 'deezer',
                label: tr('settings.provider.deezer'),
                count: stats.deezerMatches,
                swatch: 'bg-[var(--color-good)]',
              },
              {
                key: 'beatport',
                label: tr('settings.provider.beatport'),
                count: stats.beatportMatches,
                swatch: 'bg-[var(--color-warn)]',
              },
              {
                key: 'musicbrainz',
                label: tr('settings.provider.musicbrainz'),
                count: stats.musicbrainzMatches,
                swatch: 'bg-[var(--color-accent)]/40',
              },
              {
                key: 'itunes',
                label: tr('settings.provider.itunes'),
                count: stats.itunesMatches,
                swatch: 'bg-[var(--color-good)]/50',
              },
            ]}
          />
        </div>
      ) : (
        <p data-testid="stats-empty" className="max-w-xs text-sm text-fg-muted">
          {tr('settings.stats.empty')}
        </p>
      )}
      {conversionCount > 0 && (
        <p data-testid="stats-time-saved" className="mt-3 text-sm text-fg">
          {saved.headline}
          <span className="text-fg-dim"> ({saved.perTrack})</span>
        </p>
      )}

      <p
        data-testid="stats-roi-donate"
        className="mt-4 w-full max-w-md border-t border-[var(--color-line)] pt-4 text-xs text-fg-muted"
      >
        {tr('settings.stats.roiDonate')}
      </p>

      <div className="mt-3 flex items-center gap-2">
        <a
          data-testid="stats-donate"
          href={DONATE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={`${SETTINGS_ACTION} inline-flex items-center gap-2 font-medium hover:bg-[var(--color-hover)]`}
        >
          <Heart size={14} />
          {tr('settings.stats.donateCta')}
        </a>
        {anyActivity && (
          <button
            type="button"
            data-testid="stats-share"
            onClick={() => void shareImage()}
            disabled={sharing}
            className={`${SETTINGS_ACTION} inline-flex items-center gap-2 font-medium`}
          >
            <Share size={14} aria-hidden="true" />
            {tr('settings.stats.share')}
          </button>
        )}
      </div>
      {anyActivity && (
        <div
          data-testid="stats-share-failure"
          className="mt-2 flex h-4 max-w-full justify-center text-label"
        >
          {failure && <FailureNote text={failure} />}
        </div>
      )}
      <p className="mt-2 text-xs text-fg-muted">
        {tr('settings.stats.paypalMe')}{' '}
        <a
          data-testid="stats-paypal-me"
          href={PAYPAL_ME_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="text-fg underline underline-offset-2 hover:text-[var(--color-accent)]"
        >
          {PAYPAL_ME_LABEL}
        </a>
      </p>
    </div>
  )
}
