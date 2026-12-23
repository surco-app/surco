// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import { DONATE_URL, donateUrl } from '../../../shared/donate'
import { DonateNudgeModal } from './DonateNudgeModal'

// The nudge now mounts a confetti canvas; stub matchMedia so these tests stay about the
// dialog, not the celebration.
beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }) as unknown as typeof window.matchMedia
})

afterEach(cleanup)

describe('DonateNudgeModal', () => {
  // The nudge earns its interruption by showing the user their own numbers — the
  // same conversions/time-saved summary as Settings → Stats, not a bare ask.
  it('summarizes the conversions and the time saved', () => {
    render(<DonateNudgeModal conversionCount={120} onClose={vi.fn()} />)
    expect(screen.getByTestId('donate-nudge-count')).toHaveTextContent('120')
    // 120 conversions × 4 min = 8 h, one full workday by the shared stats helper.
    expect(screen.getByTestId('donate-nudge-time')).toHaveTextContent('one workday')
  })

  // Fifteen comes chosen so a donor can say yes without deciding a figure first.
  it('opens PayPal with 15 euros unless another amount is chosen', () => {
    render(<DonateNudgeModal conversionCount={10} onClose={vi.fn()} />)
    const cta = screen.getByTestId('donate-nudge-cta')
    expect(cta).toHaveAttribute('href', donateUrl('15'))
    expect(cta).toHaveAttribute('target', '_blank')
    expect(cta).toHaveTextContent('15')
    fireEvent.click(screen.getByTestId('donate-amount-30'))
    expect(cta).toHaveAttribute('href', donateUrl('30'))
    expect(cta).toHaveTextContent('30')
  })

  it('leaves the amount to the PayPal page when the donor picks another one', () => {
    render(<DonateNudgeModal conversionCount={10} onClose={vi.fn()} />)
    fireEvent.click(screen.getByTestId('donate-amount-other'))
    expect(screen.getByTestId('donate-nudge-cta')).toHaveAttribute('href', DONATE_URL)
  })

  // Closing normally must stay cheap and repeatable; only the explicit «don't show again»
  // silences the nudge forever — that promise is the whole reason it's not nagware.
  it('closes without silencing the next milestone', () => {
    const onClose = vi.fn()
    render(<DonateNudgeModal conversionCount={10} onClose={onClose} />)
    fireEvent.click(screen.getByTestId('donate-nudge-close'))
    expect(onClose).toHaveBeenCalledWith(false)
  })

  it('silences it for good in one click', () => {
    const onClose = vi.fn()
    render(<DonateNudgeModal conversionCount={10} onClose={onClose} />)
    fireEvent.click(screen.getByTestId('donate-nudge-dismiss'))
    expect(onClose).toHaveBeenCalledWith(true)
  })
})
