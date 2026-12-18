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
    const { names, silent } = await volumeNames(mounts)
    const boot = bootVolume()
    const asTraktor = paths.map((path) => traktorPathOn(path, names, boot))
    const read = await tracksIn(program, asTraktor)
    const out: TracksIn = { found: new Map(), ambiguous: new Set() }
    paths.forEach((path, i) => {
      const id = read.found.get(asTraktor[i])
      if (id !== undefined) out.found.set(path, id)
      if (read.ambiguous.has(asTraktor[i])) out.ambiguous.add(path)
    })
    // A disk that did not say its name this time is looked for by the file's folders on any
    // disk: a track the batch added moments before is not told as not found for it, and one
    // on two disks is told as held twice.
    const unnamed = paths.filter((path) => {
      const mount = traktorMountOf(path)
      return mount !== null && silent.includes(mount) && !out.found.has(path)
    })
    if (unnamed.length === 0) return out
    const anyDisk = unnamed.map((path) => path.slice(`/Volumes/${traktorMountOf(path)}`.length))
    const again = await tracksIn(program, anyDisk)
    unnamed.forEach((path, i) => {
      const id = again.found.get(anyDisk[i])
      if (id !== undefined) out.found.set(path, id)
      if (again.ambiguous.has(anyDisk[i])) out.ambiguous.add(path)
    })
    return out
  }
}
