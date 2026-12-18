import type { DjProgram } from '../shared/djProgram'
import type { TracksIn } from './libraryFileUse'
import type { VolumeNames } from './macVolumeName'
import { traktorMountOf, traktorPathOn } from './traktorPlaylistEdit'

type ReadTracksIn = (program: DjProgram, paths: string[]) => Promise<TracksIn>

// Traktor is asked by the paths it names its entries by, as its writer writes them, and each
// answer goes back to the path Surco asked by: a disk mounted as «USB 1» is the disk Traktor
// names «USB», and the boot disk's link in /Volumes is the boot disk.
export function onTraktorDisks(
  tracksIn: ReadTracksIn,
  volumeNames: (mounts: string[]) => Promise<VolumeNames>,
  bootVolume: () => string,
): ReadTracksIn {
  return async (program, paths) => {
    if (program !== 'traktor') return tracksIn(program, paths)
    const mounts = [...new Set(paths.map(traktorMountOf).filter((m) => m !== null))]
    const { names } = await volumeNames(mounts)
    const boot = bootVolume()
    const asTraktor = paths.map((path) => traktorPathOn(path, names, boot))
    const read = await tracksIn(program, asTraktor)
    const out: TracksIn = { found: new Map(), ambiguous: new Set() }
    paths.forEach((path, i) => {
      const id = read.found.get(asTraktor[i])
      if (id !== undefined) out.found.set(path, id)
      if (read.ambiguous.has(asTraktor[i])) out.ambiguous.add(path)
    })
    return out
  }
}
