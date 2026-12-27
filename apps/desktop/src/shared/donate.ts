// PayPal hosted donate button (no backend needed); target=_blank routes through
// the window-open handler, which hands the URL to the system browser and notes that a
// donation page was opened. Shared so every link and that note agree on one source.
export const DONATE_URL = 'https://www.paypal.com/donate/?hosted_button_id=2WXQ5XRQTPA5S'

// PayPal.me sends money friend-to-friend, so no fee is taken and the whole amount
// arrives; users asked for it as an alternative to the hosted donate button.
export const PAYPAL_ME_URL = 'https://paypal.me/vicentgozalbes'
export const PAYPAL_ME_LABEL = 'paypal.me/vicentgozalbes'

export const DONATION_AMOUNTS = ['5', '15', '30', 'other'] as const
export type DonationAmount = (typeof DONATION_AMOUNTS)[number]
export const DEFAULT_DONATION: DonationAmount = '15'

// Only PayPal.me takes the amount in its address. The hosted button asks for it on its own
// page, so it is where a donor who wants another figure goes.
export function donateUrl(amount: DonationAmount): string {
  return amount === 'other' ? DONATE_URL : `${PAYPAL_ME_URL}/${amount}EUR`
}

export function donationLabel(amount: DonationAmount, language: string): string {
  return new Intl.NumberFormat(language, {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 0,
  }).format(Number(amount))
}

export function isDonationUrl(url: string): boolean {
  return url === DONATE_URL || url === PAYPAL_ME_URL || url.startsWith(`${PAYPAL_ME_URL}/`)
}
