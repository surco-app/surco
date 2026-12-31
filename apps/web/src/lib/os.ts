// The visitor's OS, and the release asset that OS installs. Lives here rather than in
// DownloadButton so it can be tested: the web suite is node-environment and only picks
// up src/**/*.test.ts, so nothing that stays inside a .tsx component is reachable.

// 'other' is a real platform with no Surco build (a phone); 'unknown' is detection that
// hasn't run yet — the prerender, where there is no browser window. They must render
// differently: shipping the 'other' fallback link in the static HTML made it the CTA
// every visitor saw before hydration, pointing at a raw GitHub asset list.
export type OS = 'mac' | 'windows' | 'linux' | 'other' | 'unknown'

// Order matters. Android's UA embeds "Linux" ("Linux; Android 14") and iOS reports
// "like Mac OS X", so the mobile platforms have to be ruled out BEFORE the desktop
// tests they would otherwise match — a phone offered an x86_64 AppImage (or a .dmg)
// downloads a file it cannot run. Neither has a Surco build, so both land on 'other',
// which shows the generic "view downloads" link instead of a broken install.
export function detectOS(): OS {
  // Node 21 and later define `navigator` as a real global with a userAgent of their own
  // ("Node.js/26"), so neither tells a prerender from a browser; the missing window does.
  if (typeof window === 'undefined') return 'unknown'
  const ua = typeof navigator === 'undefined' ? undefined : navigator?.userAgent
  if (!ua) return 'unknown'
  if (/Android|iPhone|iPad|iPod/i.test(ua)) return 'other'
  if (/Windows/i.test(ua)) return 'windows'
  if (/Mac/i.test(ua)) return 'mac'
  if (/Linux|X11/i.test(ua)) return 'linux'
  return 'other'
}

// What the OS's primary installer asset ends with, for matching against a release's
// asset names. macOS resolves to arm64 because most browsers cannot distinguish Apple
// Silicon from Intel (Safari calls both "Intel Mac"); see macInstallers for the Mac that can.
// Linux is x86_64, not x64 — electron-builder renames the arch for AppImage.
const SUFFIX: Record<Exclude<OS, 'other' | 'unknown'>, string> = {
  mac: 'arm64.dmg',
  windows: '.exe',
  linux: '.AppImage',
}

export function installerSuffix(os: Exclude<OS, 'other' | 'unknown'>): string {
  return SUFFIX[os]
}

export type MacArch = 'arm64' | 'x64'

// Every Mac browser reports "Intel Mac OS X" in its user agent, so the CPU only shows
// through Chromium's client hints (Chrome, Brave, Edge). Safari and Firefox have none, and
// a browser may refuse the request; both stay unknown rather than guessing.
export async function detectMacArch(): Promise<MacArch | undefined> {
  const data = (
    navigator as {
      userAgentData?: {
        getHighEntropyValues: (hints: string[]) => Promise<{ architecture?: string }>
      }
    }
  ).userAgentData
  if (!data) return undefined
  try {
    const { architecture } = await data.getHighEntropyValues(['architecture'])
    if (architecture === 'x86') return 'x64'
    if (architecture === 'arm') return 'arm64'
    return undefined
  } catch {
    return undefined
  }
}

export function macInstallers(arch: MacArch | undefined): { primary: string; secondary: string } {
  return arch === 'x64'
    ? { primary: 'x64.dmg', secondary: 'arm64.dmg' }
    : { primary: 'arm64.dmg', secondary: 'x64.dmg' }
}

// Surco 1.3.0 moved to Electron 44, which needs macOS 13. 1.2.3 is the last build that
// opens on macOS 12 (Monterey), so it stays reachable for those Macs.
const MONTEREY_VERSION = '1.2.3'

// The asset name tail behind each installer suffix, as electron-builder uploads it. The
// suffixes stay loose for matching older releases; a URL built without the API needs the
// exact name.
const ASSET_TAIL: Record<string, string> = {
  'arm64.dmg': 'arm64.dmg',
  'x64.dmg': 'x64.dmg',
  '.exe': 'Setup.exe',
  '.AppImage': 'x86_64.AppImage',
}

export function directInstallerUrl(suffix: string, version: string): string {
  return `https://github.com/surco-app/surco-releases/releases/download/v${version}/Surco-${version}-${ASSET_TAIL[suffix]}`
}

const MONTEREY_RELEASE = `https://github.com/surco-app/surco-releases/releases/tag/v${MONTEREY_VERSION}`

// With an unknown CPU there is no installer to pick: a Monterey Mac is as likely Intel as
// Apple Silicon, so the release page, which lists both, is the safe answer.
export function montereyUrl(arch: MacArch | undefined): string {
  if (!arch) return MONTEREY_RELEASE
  return `https://github.com/surco-app/surco-releases/releases/download/v${MONTEREY_VERSION}/Surco-${MONTEREY_VERSION}-${arch}.dmg`
}

// The package managers that carry Surco. Before the system is known it is Homebrew, as the
// prerendered page has to say something.
export function installCommand(os: OS): { tool: string; command: string } | null {
  if (os === 'windows') return { tool: 'winget', command: 'winget install SurcoApp.Surco' }
  if (os === 'linux') return null
  return { tool: 'Homebrew', command: 'brew install --cask surco-app/surco/surco' }
}
