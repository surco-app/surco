import type { Settings } from './types'

// Where a converted track ends up. Modeled as one choice rather than independent
// toggles so "no copy anywhere" can't be expressed: every option keeps at least one copy.
// 'beside' writes the conversion as a fresh file next to the source, original kept.
// 'overwrite' rewrites the source file itself in place instead of producing a copy.
// Shared by Settings and the onboarding wizard so the two can never map the choice apart.
export type Destination = 'folder' | 'appleMusic' | 'beside' | 'overwrite'

// Reads the stored booleans back as the single radio choice. Overwrite is its own axis
// and wins outright, then beside-original, which is FLAC-proof (a fresh FLAC beside the
// source is fine). FLAC can't go to Apple Music, so while it's the format the remaining
// destination is pinned to the output folder. keepOutputCopy no longer forks the read:
// the retired "output folder + Apple Music" choice collapses onto Apple Music here, and
// the stored copy flag keeps honoring an old setting until the user next saves.
export function toDestination(
  addToAppleMusic: boolean,
  flac: boolean,
  overwriteOriginal: boolean,
  convertBesideOriginal = false,
): Destination {
  if (overwriteOriginal) return 'overwrite'
  if (convertBesideOriginal) return 'beside'
  if (flac || !addToAppleMusic) return 'folder'
  return 'appleMusic'
}

// The destination Settings shows for what is stored. Main reads it too: an option that only
// acts under one destination is greyed out under the others, and a greyed out option must
// not act, so both sides take it from here. Off macOS there is no Music to add to.
export function settingsDestination(
  s: Pick<Settings, 'addToAppleMusic' | 'outputFormat' | 'overwriteOriginal'> & {
    convertBesideOriginal?: boolean
  },
  macOS: boolean,
): Destination {
  return toDestination(
    s.addToAppleMusic && macOS,
    s.outputFormat === 'flac',
    s.overwriteOriginal,
    s.convertBesideOriginal,
  )
}
