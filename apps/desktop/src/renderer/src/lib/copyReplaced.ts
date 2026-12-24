import type { TrackItem } from '../types'

// Whether another file stands where the copy of this row was written. One that cannot be asked
// says nothing.
export async function copyReplaced(track: TrackItem): Promise<boolean> {
  const { outputPath, outputIdentity, outputBaked } = track
  if (!outputPath || !outputIdentity || !outputBaked) return false
  const now = await window.api.fileIdentity(outputPath).catch(() => undefined)
  if (!now) return false
  // `dev:ino` (see main/inplace.ts). The device belongs to the mount, so a NAS or a USB disk
  // mounted again can have another: that says nothing of the file.
  const [device, file] = now.split(':')
  const [ownDevice, ownFile] = outputIdentity.split(':')
  return device === ownDevice && file !== ownFile
}
