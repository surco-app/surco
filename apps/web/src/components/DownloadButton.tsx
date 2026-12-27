import { useEffect, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import desktop from '../../../desktop/package.json'
import { type DownloadLocation, trackDownload } from '../lib/analytics'
import { downloadState } from '../lib/downloadState'
import { fetchInstallerReleasesCached, pickInstallerRelease } from '../lib/downloads'
import {
  detectMacArch,
  detectOS,
  directInstallerUrl,
  installerSuffix,
  type MacArch,
  macInstallers,
  montereyUrl,
  type OS,
} from '../lib/os'
import { btnPrimary } from '../lib/ui'
import { formatVersion } from '../lib/version'
import SendToComputer from './SendToComputer'

const REPO = 'surco-app/surco-releases'
const RELEASES = `https://github.com/${REPO}/releases/latest`

const LABEL: Record<OS, string> = {
  mac: 'Mac',
  windows: 'Windows',
  linux: 'Linux',
  other: '',
  unknown: '',
}

const primary = `inline-flex gap-2 ${btnPrimary} px-5 py-2.5`
const altLink =
  'inline-block py-1.5 -my-1.5 text-muted underline decoration-muted/35 underline-offset-[3px] transition-colors hover:text-blue hover:decoration-current'

function DownloadArrow() {
  return (
    <svg
      data-testid="download-cta-lead"
      className="size-4"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 4v12m0 0-5-5m5 5 5-5M5 20h14" />
    </svg>
  )
}

// Resolves the installer for the visitor's OS from the newest published release that
// actually carries it. A brand-new release shows up before CI finishes uploading its 12
// assets, so picking from the releases list (not just /releases/latest) keeps the previous
// build's working download instead of flashing an apology during a release.
//
// macOS ships two builds. Chromium browsers say which CPU the Mac has and get its build
// on the big button; Safari and Firefox can't tell (both report "Intel Mac"), so there it
// defaults to arm64, the vast majority of Macs. A discreet link below offers the other.
export default function DownloadButton({
  location,
  showMeta = true,
  note,
  center = false,
}: {
  // Which of the eight placements this is, reported with the click. Several of them share
  // a page, so page_path alone cannot say which CTA earned the download.
  location: DownloadLocation
  showMeta?: boolean
  // Reassurance that belongs to the button rather than the section around it.
  // The hero uses it for price and platforms. Sits directly under the CTA, above
  // the facts line, so it reads as part of the offer and not as a stray
  // caption floating below the fold.
  note?: string
  // A centred hero lines the button and its small print up on the page's axis.
  center?: boolean
}) {
  const { t } = useTranslation()
  // Resolved after mount and never in the first render: that one has to match the prerendered
  // HTML, which cannot name a platform, or React discards the whole page and builds it again.
  const [os, setOs] = useState<OS>('unknown')
  useEffect(() => {
    setOs(detectOS())
  }, [])
  const [href, setHref] = useState<string | null>(null)
  const [otherMacHref, setOtherMacHref] = useState<string | null>(null)
  const [macArch, setMacArch] = useState<MacArch | undefined>(undefined)
  const [version, setVersion] = useState<string | null>(null)
  // The installer weighs ~160-200 MB. Saying so before the click is the difference
  // between a considered download and a surprise on a metered or slow connection —
  // and the number rides in the release payload already fetched for the URL.
  const [size, setSize] = useState<number | null>(null)
  const [settled, setSettled] = useState(false)

  useEffect(() => {
    if (os === 'other' || os === 'unknown') return
    let cancelled = false
    const arch = os === 'mac' ? detectMacArch() : Promise.resolve(undefined)
    Promise.all([arch, fetchInstallerReleasesCached(REPO)])
      .then(([arch, releases]) => {
        if (cancelled) return
        const mac = macInstallers(arch)
        const suffix = os === 'mac' ? mac.primary : installerSuffix(os)
        const rel = pickInstallerRelease(releases, suffix)
        if (!rel) return
        setMacArch(arch)
        setVersion(formatVersion(rel.tag_name))
        const url = (s: string) =>
          rel.assets?.find((a) => a.name.endsWith(s))?.browser_download_url ?? null
        setHref(url(suffix))
        setSize(rel.assets?.find((a) => a.name.endsWith(suffix))?.size ?? null)
        if (os === 'mac') setOtherMacHref(url(mac.secondary))
      })
      // GitHub's API allows 60 calls an hour per IP, and a shared office or a mobile
      // carrier's address runs out of them. The installers themselves download without the
      // API, so the button builds their URLs from the version this site was built with.
      .catch(async () => {
        const known = await arch
        if (cancelled) return
        const mac = macInstallers(known)
        setMacArch(known)
        setVersion(formatVersion(desktop.version))
        setHref(
          directInstallerUrl(os === 'mac' ? mac.primary : installerSuffix(os), desktop.version),
        )
        if (os === 'mac') setOtherMacHref(directInstallerUrl(mac.secondary, desktop.version))
      })
      .finally(() => {
        if (!cancelled) setSettled(true)
      })
    return () => {
      cancelled = true
    }
  }, [os])

  // 'other' has no installer to resolve — its CTA is the generic releases link, which
  // is already a working answer — so it counts as settled rather than as a failure.
  const state = os === 'other' ? 'ready' : downloadState({ href, settled })
  // Before detection runs (the prerender) the CTA can't name a platform, so it shows the
  // same pending spinner as an in-flight fetch rather than the 'other' fallback link.
  const pending = os === 'unknown'
  const showAlternatives = os === 'mac' && otherMacHref !== null
  const chip = t(macArch === 'x64' ? 'download.archIntel' : 'download.archAppleSilicon')
  const otherChip = t(macArch === 'x64' ? 'download.archAppleSilicon' : 'download.archIntel')
  const montereyHref = montereyUrl(macArch)
  // A Windows or Linux tablet is touched like a phone but installs Surco. An iPad never does, and
  // it calls itself a Mac, so on a touch screen that name is not taken at its word.
  const runsOnTouch = os === 'windows' || os === 'linux'
  const offTouch = runsOnTouch ? '' : 'touch:hidden'
  const facts = [
    version,
    os === 'mac' && href ? chip : null,
    size !== null ? `${Math.round(size / 1_000_000)} MB` : null,
    os === 'mac' && href ? t('download.macRequirement') : null,
  ].filter((fact): fact is string => fact !== null)

  const alternatives = showAlternatives && otherMacHref && (
    <p
      data-testid="download-alternatives"
      className={`mt-2.5 text-sm text-muted touch:hidden ${center ? 'text-center' : ''}`}
    >
      <Trans
        i18nKey="download.otherMac"
        values={{ chip: otherChip }}
        components={{
          other: (
            <a
              href={otherMacHref}
              data-testid="download-other-mac"
              className={altLink}
              onClick={() =>
                trackDownload({
                  href: otherMacHref,
                  os,
                  location,
                  ...(version ? { version } : {}),
                })
              }
            >
              {otherChip}
            </a>
          ),
          monterey: (
            <a
              href={montereyHref}
              data-testid="download-monterey"
              className={altLink}
              onClick={() => trackDownload({ href: montereyHref, os, location, version: 'v1.2.3' })}
            >
              macOS 12
            </a>
          ),
        }}
      />
    </p>
  )

  return (
    <>
      {!runsOnTouch && (
        <div className={`mt-7 hidden touch:flex ${center ? 'justify-center' : ''}`}>
          <SendToComputer />
        </div>
      )}
      <div
        className={`mt-7 flex flex-col gap-4 ${offTouch} sm:flex-row sm:items-center ${
          center ? 'items-center sm:justify-center' : 'items-start'
        }`}
      >
        {pending ? (
          <button
            type="button"
            disabled
            aria-disabled="true"
            aria-busy="true"
            data-testid="download-cta-pending"
            className="inline-flex cursor-wait items-center gap-2 rounded-lg bg-surface px-5 py-2.5 font-medium text-muted ring-1 ring-line"
          >
            <svg
              data-testid="download-cta-lead"
              className="size-4 animate-spin"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
            >
              <circle
                className="opacity-25"
                cx="12"
                cy="12"
                r="9"
                stroke="currentColor"
                strokeWidth="3"
              />
              <path
                d="M21 12a9 9 0 0 0-9-9"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
              />
            </svg>
            {t('download.cta', { os: 'Mac' })}
          </button>
        ) : os === 'other' ? (
          <a
            href={RELEASES}
            className={primary}
            onClick={() => trackDownload({ href: RELEASES, os, location })}
          >
            <DownloadArrow />
            {t('download.viewDownloads')}
          </a>
        ) : href || settled ? (
          // With no installer resolved (GitHub's 60-an-hour API limit, or no build for this
          // OS) the button still leads somewhere: the release page loads without the API.
          <a
            href={href ?? RELEASES}
            data-testid="download-cta"
            className={primary}
            onClick={() =>
              trackDownload(
                href
                  ? { href, os, location, ...(version ? { version } : {}) }
                  : { href: RELEASES, os, location },
              )
            }
          >
            <DownloadArrow />
            {t('download.cta', { os: LABEL[os] })}
          </a>
        ) : (
          <button
            type="button"
            disabled
            aria-disabled="true"
            aria-busy="true"
            className="inline-flex cursor-wait items-center gap-2 rounded-lg bg-surface px-5 py-2.5 font-medium text-muted ring-1 ring-line"
          >
            <svg
              data-testid="download-cta-lead"
              className="size-4 animate-spin"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
            >
              <circle
                className="opacity-25"
                cx="12"
                cy="12"
                r="9"
                stroke="currentColor"
                strokeWidth="3"
              />
              <path
                d="M21 12a9 9 0 0 0-9-9"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
              />
            </svg>
            {t('download.cta', { os: LABEL[os] || 'Mac' })}
          </button>
        )}
      </div>
      {/* Windows ships unsigned, so SmartScreen's blue "Windows protected your PC"
          panel is systematic, not occasional — and it appears once the visitor has
          left the site, where the FAQ that explains it can't reach them. The macOS
          half of this reassurance ("notarised by Apple") is already on the page; this
          is its missing counterpart, shown only to the platform that hits the wall. */}
      {os === 'windows' && (
        <p data-testid="download-smartscreen" className="mt-3 max-w-md text-sm text-muted">
          {t('download.smartscreen')}
        </p>
      )}
      {showMeta && (
        // min-h reserves one line so the row doesn't grow from empty (prerender) to
        // version+size once the releases fetch lands, which would shift the hero. The note
        // sits on its own line above, and the facts below it name what the button downloads
        // and what it needs, so a Mac on macOS 12 learns it before the installer refuses.
        <>
          {note && (
            <p className={`mt-3.5 text-sm text-muted ${center ? 'text-center' : ''}`}>{note}</p>
          )}
          <div
            className={`${note ? 'mt-1.5' : 'mt-3.5'} flex min-h-5 flex-wrap items-center gap-x-2 gap-y-1 text-[0.8125rem] text-faint ${offTouch} ${
              center ? 'justify-center' : ''
            }`}
          >
            {state === 'pending' ? null : state === 'unsupported' ? (
              <p data-testid="download-unsupported">{t('download.unsupported')}</p>
            ) : (
              facts.length > 0 && (
                <span data-testid="download-facts" className="font-mono text-faint tabular-nums">
                  {facts.map((fact) => fact.replaceAll(' ', '\u00a0')).join(' · ')}
                </span>
              )
            )}
          </div>
        </>
      )}
      {alternatives}
    </>
  )
}
