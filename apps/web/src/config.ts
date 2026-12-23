// The donation links are the app's own, so the site and the app never send anyone to
// different places.
export {
  DEFAULT_DONATION,
  DONATE_URL,
  DONATION_AMOUNTS,
  type DonationAmount,
  donateUrl,
  donationLabel,
  PAYPAL_ME_LABEL,
  PAYPAL_ME_URL,
} from '../../desktop/src/shared/donate'

// Google Analytics 4 measurement ID. Public by design (it ships in the page),
// so it lives in source rather than an env var.
export const GA_MEASUREMENT_ID = 'G-QWKNHNEBQE'

export const ISSUES_URL = 'https://github.com/surco-app/surco/issues/new'
