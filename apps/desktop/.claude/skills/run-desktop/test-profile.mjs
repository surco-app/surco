import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// A new profile sees the libraries of whoever runs the script. Music on the rail copies its
// Grouping into the real audio files, and with no path of its own the app opens the rekordbox
// collection they play from. A script that wants one of them points at its own copy.
export function testProfile(ud, settings = {}) {
  const profile = {
    hasSeenOnboarding: true,
    lastSeenChangelogVersion: '99.0.0',
    donateNudgeDismissed: true,
    rekordboxDbPath: join(ud, 'no-rekordbox', 'master.db'),
    ...settings,
    addToAppleMusic: false,
    hiddenSources: [...new Set([...(settings.hiddenSources ?? []), 'appleMusic'])],
  }
  mkdirSync(ud, { recursive: true })
  writeFileSync(join(ud, 'settings.json'), JSON.stringify(profile))
  return profile
}
