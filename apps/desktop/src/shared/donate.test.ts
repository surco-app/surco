import { describe, expect, it } from 'vitest'
import { DONATE_URL, donateUrl, isDonationUrl, PAYPAL_ME_URL } from './donate'

describe('donateUrl', () => {
  // The button says «Donate 15 €», so the page it opens must already say 15 €.
  it('carries the chosen amount to PayPal', () => {
    expect(donateUrl('15')).toBe(`${PAYPAL_ME_URL}/15EUR`)
  })

  it('opens the hosted page, which asks for the amount, when none is chosen', () => {
    expect(donateUrl('other')).toBe(DONATE_URL)
  })
})

describe('isDonationUrl', () => {
  it('recognises every way out to a donation and nothing else', () => {
    expect([DONATE_URL, PAYPAL_ME_URL, donateUrl('5')].map(isDonationUrl)).toEqual([
      true,
      true,
      true,
    ])
    expect(isDonationUrl('https://getsurco.app')).toBe(false)
  })
})
