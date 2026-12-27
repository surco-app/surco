import type { Settings } from '../../../shared/types'

// The donate nudge is deliberately gentle: Surco asks for support, it never nags.
// It rides the moment of value: it's evaluated after a conversion run finishes, and only
// when the total has passed a round figure not asked about yet. A week from the first
// conversion and a week between showings hold it back when one big batch crosses several.
// Opening a donation page keeps it quiet for a year, and the dismissed flag (the modal's
// "don't show again") wins over everything.
const FIRST_MILESTONES = [100, 500, 1000, 2500]
const MILESTONE_STEP = 5000
export const MIN_DAYS_SINCE_FIRST = 7
export const MIN_DAYS_BETWEEN = 7
export const QUIET_DAYS_AFTER_DONATING = 365

const DAY_MS = 24 * 3600 * 1000

type NudgeState = Pick<
  Settings,
  | 'donateNudgeDismissed'
  | 'donateNudgeLastShown'
  | 'donateNudgeMilestone'
  | 'donationOpenedAt'
  | 'conversionCount'
  | 'hasSeenOnboarding'
  | 'firstConversionAt'
>

export function donateMilestone(conversionCount: number): number {
  if (conversionCount >= MILESTONE_STEP)
    return Math.floor(conversionCount / MILESTONE_STEP) * MILESTONE_STEP
  return FIRST_MILESTONES.findLast((m) => conversionCount >= m) ?? 0
}

// Unparseable timestamps fail closed: skipping a nudge is free, showing it on every
// conversion is exactly what this module exists to prevent.
function daysHavePassed(since: string, days: number, now: Date): boolean {
  return now.getTime() - Date.parse(since) >= days * DAY_MS
}

export function shouldShowDonateNudge(settings: NudgeState, now: Date): boolean {
  if (settings.donateNudgeDismissed) return false
  if (!settings.hasSeenOnboarding) return false
  if (donateMilestone(settings.conversionCount) <= (settings.donateNudgeMilestone ?? 0))
    return false
  if (!daysHavePassed(settings.firstConversionAt ?? '', MIN_DAYS_SINCE_FIRST, now)) return false
  if (
    settings.donateNudgeLastShown &&
    !daysHavePassed(settings.donateNudgeLastShown, MIN_DAYS_BETWEEN, now)
  )
    return false
  return (
    !settings.donationOpenedAt ||
    daysHavePassed(settings.donationOpenedAt, QUIET_DAYS_AFTER_DONATING, now)
  )
}
