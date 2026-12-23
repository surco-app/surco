import { describe, expect, it } from 'vitest'
import { donateMilestone, MIN_DAYS_BETWEEN, shouldShowDonateNudge } from './donateNudge'

const now = new Date('2026-06-10T12:00:00Z')

function state(over: Partial<Parameters<typeof shouldShowDonateNudge>[0]> = {}) {
  return {
    donateNudgeDismissed: false,
    donateNudgeLastShown: '',
    conversionCount: 120,
    hasSeenOnboarding: true,
    firstConversionAt: '2026-05-01T12:00:00Z',
    ...over,
  }
}

describe('shouldShowDonateNudge', () => {
  // The whole point of the checkbox: once the user says "don't show again", the
  // nudge is gone for good no matter how eligible the rest of the state looks.
  it('never shows once dismissed', () => {
    expect(shouldShowDonateNudge(state({ donateNudgeDismissed: true }), now)).toBe(false)
  })

  // A round figure is something to celebrate; asking someone who has barely used Surco, or
  // on every other conversion, would read as nagware.
  it('waits for the first milestone', () => {
    expect(shouldShowDonateNudge(state({ conversionCount: 99 }), now)).toBe(false)
    expect(shouldShowDonateNudge(state({ conversionCount: 100 }), now)).toBe(true)
  })

  it('asks once per milestone, not on every conversion past it', () => {
    const asked = { donateNudgeMilestone: 100 }
    expect(shouldShowDonateNudge(state({ ...asked, conversionCount: 499 }), now)).toBe(false)
    expect(shouldShowDonateNudge(state({ ...asked, conversionCount: 500 }), now)).toBe(true)
  })

  // The app cannot know whether the payment went through, but someone who opened the
  // donation page must not be asked again as if they had done nothing.
  it('leaves whoever opened the donation page alone for a year', () => {
    const recent = state({ donationOpenedAt: '2025-06-11T12:00:00Z' })
    expect(shouldShowDonateNudge(recent, now)).toBe(false)
    const aYearAgo = state({ donationOpenedAt: '2025-06-10T12:00:00Z' })
    expect(shouldShowDonateNudge(aYearAgo, now)).toBe(true)
  })

  // A hundred conversions is one big folder on a DJ's first day, so the count alone let the ask
  // cover the result of the very first batch. Real usage is a week of it.
  it('waits a week from the first conversion however many land that day', () => {
    const sameDay = state({ conversionCount: 140, firstConversionAt: '2026-06-10T09:00:00Z' })
    expect(shouldShowDonateNudge(sameDay, now)).toBe(false)
    const sixDays = state({ conversionCount: 140, firstConversionAt: '2026-06-04T13:00:00Z' })
    expect(shouldShowDonateNudge(sixDays, now)).toBe(false)
    const aWeek = state({ conversionCount: 140, firstConversionAt: '2026-06-03T12:00:00Z' })
    expect(shouldShowDonateNudge(aWeek, now)).toBe(true)
  })

  it('never shows before a first conversion is on record', () => {
    expect(shouldShowDonateNudge(state({ firstConversionAt: '' }), now)).toBe(false)
    expect(shouldShowDonateNudge(state({ firstConversionAt: undefined }), now)).toBe(false)
  })

  // The nudge must never stack on top of (or race) the first-run wizard.
  it('never shows before onboarding is done', () => {
    expect(shouldShowDonateNudge(state({ hasSeenOnboarding: false }), now)).toBe(false)
  })

  // A big batch can cross two milestones in an afternoon: never two asks in one week.
  it('enforces the cooldown since the last showing', () => {
    const justUnder = new Date(now.getTime() - (MIN_DAYS_BETWEEN * 24 - 1) * 3600 * 1000)
    const justOver = new Date(now.getTime() - (MIN_DAYS_BETWEEN * 24 + 1) * 3600 * 1000)
    expect(
      shouldShowDonateNudge(state({ donateNudgeLastShown: justUnder.toISOString() }), now),
    ).toBe(false)
    expect(
      shouldShowDonateNudge(state({ donateNudgeLastShown: justOver.toISOString() }), now),
    ).toBe(true)
  })

  // A corrupt or future timestamp must fail closed (skip) rather than spam.
  it('skips when the stored timestamp is unparseable', () => {
    expect(shouldShowDonateNudge(state({ donateNudgeLastShown: 'garbage' }), now)).toBe(false)
  })
})

describe('donateMilestone', () => {
  it('names the last round figure reached, every 5,000 past the first ones', () => {
    expect([99, 100, 499, 500, 1000, 2500, 5000, 9999, 10000, 26000].map(donateMilestone)).toEqual([
      0, 100, 100, 500, 1000, 2500, 5000, 5000, 10000, 25000,
    ])
  })
})
