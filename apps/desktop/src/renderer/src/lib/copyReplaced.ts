import type { TrackItem } from '../types'

// Whether another file stands where the copy of this row was written. One that cannot be asked
// says nothing.
export async function copyReplaced(track: TrackItem): Promise<boolean> {
  const { outputPath, outputIdentity, outputBaked } = track
  if (!outputPath || !outputIdentity || !outputBaked) return false
  const now = await window.api.fileIdentity(outputPath).catch(() => undefined)
  return !!now && now !== outputIdentity
}
