import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { app, ipcMain } from 'electron'
import { bootVolumeName } from './traktorNmlLibrary'
import {
  collectionsTraktorUses,
  collectionTraktorUses,
  detectTraktorNmlPaths,
  sameCollection,
} from './traktorNmlPath'

export function registerTraktorCollectionIpc(): void {
  // Proposes, never imposes (see traktorNmlPath.ts): only paths that actually exist
  // are worth offering, since the version folder itself is what changes on every
  // Traktor update — an ipcMain.handle can't take fs as a dependency, so existsSync
  // is applied here rather than inside the pure detector.
  const traktorCandidates = (): string[] =>
    detectTraktorNmlPaths(app.getPath('home'), (dir) => {
      try {
        return readdirSync(dir)
      } catch {
        return []
      }
    })
  const traktorInUse = (): string[] =>
    collectionsTraktorUses(
      traktorCandidates(),
      (path) => {
        try {
          return readFileSync(path, 'utf8')
        } catch {
          return null
        }
      },
      existsSync,
      bootVolumeName(),
    )
  // The Root Dir of an installed Traktor first: that is where Traktor reads its collection,
  // and an updated Traktor can keep the folder of an older version.
  ipcMain.handle('traktor:detectNmlPath', () => {
    return traktorInUse()[0] ?? traktorCandidates().find((path) => existsSync(path)) ?? null
  })
  // Saved into a collection no Traktor reads, nothing ever reached Traktor and nothing said
  // so: Settings and the cue editor name the collection Traktor uses instead.
  ipcMain.handle('traktor:collectionInUse', (_e, path: string) =>
    collectionTraktorUses(path, traktorInUse(), (a, b) =>
      sameCollection(a, b, realpathSync.native, process.platform),
    ),
  )
}
