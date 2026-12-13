import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join } from 'node:path'
import log from 'electron-log/main'
import type { CopyReason, LibraryCopy, RestoreRefusal, RestoreResult } from '../shared/types'
import { HISTORY_KEEP } from './libraryHistory'
import type { RestoreDeps } from './libraryRestore'
import type { SeratoLibraryRoot } from './seratoLibrary'
import {
  backupFolderName,
  commitSeratoDraft,
  createSeratoDraft,
  SERATO_HISTORY,
  seratoRootLabel,
} from './seratoLibraryWrite'

export interface SeratoCopiesDeps {
  backupDir: string
  roots: () => SeratoLibraryRoot[]
  now?: () => Date
}

interface Manifest {
  reason: CopyReason
  takenAt: number
  // Each library's folder in the copy, to the root it was copied from, so a restore puts every
  // folder back exactly where it came from. Copies taken before it have none.
  roots?: Record<string, string>
}

const MANIFEST = 'copy.json'
const PARTIAL = '.partial'
const DATABASE = 'database V2'
const SUBCRATES = 'Subcrates'
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z(?:-\d+)?$/

// How copies named a library's folder before they recorded its root: a drive named Music
// shared the home library's folder.
const legacyLabelOf = (root: SeratoLibraryRoot) =>
  root.root === '/' ? 'Music' : basename(root.root)

const homeOf = (roots: SeratoLibraryRoot[]) => roots.find((r) => r.root === '/')

export function seratoCopyKey(roots: SeratoLibraryRoot[]): string {
  const root = homeOf(roots) ?? roots[0]
  return root ? join(root.dir, DATABASE) : ''
}

const historyDir = (deps: SeratoCopiesDeps) => join(deps.backupDir, SERATO_HISTORY)

function names(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

// A folder that cannot be read must not look like one without crates: restoring such a
// copy would remove every crate of the root.
function cratesIn(dir: string): string[] {
  try {
    return readdirSync(join(dir, SUBCRATES)).filter((n) => n.endsWith('.crate'))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw e
  }
}

function readManifest(folder: string): Manifest | null {
  try {
    const m = JSON.parse(readFileSync(join(folder, MANIFEST), 'utf8'))
    return typeof m.reason === 'string' && typeof m.takenAt === 'number' ? m : null
  } catch {
    return null
  }
}

function historyNames(deps: SeratoCopiesDeps): string[] {
  return names(historyDir(deps))
    .filter((n) => STAMP.test(n))
    .sort()
}

export function takeSeratoCopy(deps: SeratoCopiesDeps, reason: CopyReason): LibraryCopy {
  const roots = deps.roots()
  const now = deps.now?.() ?? new Date()
  const history = historyDir(deps)
  mkdirSync(history, { recursive: true })
  const name = backupFolderName(now)
  let folder = join(history, name)
  for (let n = 1; existsSync(folder); n++) folder = join(history, `${name}-${n}`)
  const partial = `${folder}${PARTIAL}`
  rmSync(partial, { recursive: true, force: true })
  const copyIn = (from: string, to: string) => {
    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(from, to)
  }
  try {
    mkdirSync(partial, { recursive: true })
    for (const root of roots) {
      const into = join(partial, seratoRootLabel(root))
      if (existsSync(join(root.dir, DATABASE)))
        copyIn(join(root.dir, DATABASE), join(into, DATABASE))
      for (const crate of cratesIn(root.dir))
        copyIn(join(root.dir, SUBCRATES, crate), join(into, SUBCRATES, crate))
    }
    const manifest: Manifest = {
      reason,
      takenAt: now.getTime(),
      roots: Object.fromEntries(roots.map((r) => [seratoRootLabel(r), r.root])),
    }
    writeFileSync(join(partial, MANIFEST), JSON.stringify(manifest))
    renameSync(partial, folder)
  } catch (e) {
    rmSync(partial, { recursive: true, force: true })
    throw e
  }
  const rotation = historyNames(deps).filter(
    (n) => (readManifest(join(history, n))?.reason === 'restore') === (reason === 'restore'),
  )
  for (const old of rotation.slice(0, -HISTORY_KEEP))
    rmSync(join(history, old), { recursive: true, force: true })
  return {
    id: `${SERATO_HISTORY}/${basename(folder)}`,
    collectionPath: seratoCopyKey(roots),
    takenAt: now.getTime(),
    reason,
    files: [],
  }
}

export function listSeratoCopies(deps: SeratoCopiesDeps): {
  copies: LibraryCopy[]
  restore: LibraryCopy | null
} {
  const collectionPath = seratoCopyKey(deps.roots())
  const all = historyNames(deps)
    .flatMap((name) => {
      const m = readManifest(join(historyDir(deps), name))
      return m
        ? [
            {
              id: `${SERATO_HISTORY}/${name}`,
              collectionPath,
              takenAt: m.takenAt,
              reason: m.reason,
              files: [],
            } satisfies LibraryCopy,
          ]
        : []
    })
    .sort((a, b) => b.takenAt - a.takenAt)
  const moments = all.filter((c) => c.reason !== 'restore').slice(0, HISTORY_KEEP)
  const [restore = null, ...restores] = all.filter((c) => c.reason === 'restore')
  const copies = [...moments, ...restores].sort((a, b) => b.takenAt - a.takenAt)
  return { copies, restore }
}

interface Plan {
  roots: { root: SeratoLibraryRoot; source: string }[]
  skipped: string[]
}

function planOf(copyId: string, deps: SeratoCopiesDeps): Plan | null {
  const [kind, name, ...rest] = copyId.split('/')
  if (kind !== SERATO_HISTORY || !name || rest.length > 0 || !STAMP.test(name)) return null
  const folder = join(historyDir(deps), name)
  const manifest = readManifest(folder)
  if (!manifest) return null
  const roots = deps.roots()
  const found: Plan['roots'] = []
  // A library whose drive is not connected now is left out and named, so the ones still here
  // can go back; a copy with none of its libraries connected has nothing to restore.
  if (manifest.roots) {
    const skipped: string[] = []
    for (const [label, at] of Object.entries(manifest.roots)) {
      if (!existsSync(join(folder, label))) continue
      const root = roots.find((r) => r.root === at)
      if (root) found.push({ root, source: join(folder, label) })
      else skipped.push(at === '/' ? 'Music' : basename(at))
    }
    return found.length > 0 || skipped.length === 0 ? { roots: found, skipped } : null
  }
  // An old copy's Music folder may hold the home library or a drive named Music, so it is
  // refused while both are there.
  for (const label of names(folder).filter((n) => n !== MANIFEST)) {
    const matches = roots.filter((r) => legacyLabelOf(r) === label)
    if (matches.length !== 1) return null
    found.push({ root: matches[0], source: join(folder, label) })
  }
  return { roots: found, skipped: [] }
}

export async function restoreSeratoCopy(
  copyId: string,
  deps: SeratoCopiesDeps &
    Pick<RestoreDeps, 'ensureClosed' | 'isRunning' | 'discardQueue' | 'busy'> & {
      seratoOpen: () => Promise<boolean>
    },
): Promise<RestoreResult> {
  const refused = (reason: RestoreRefusal): RestoreResult => ({ ok: false, reason })
  if (!planOf(copyId, deps)) return refused('not-found')
  try {
    if (!(await deps.ensureClosed())) return refused('running')
  } catch {
    return refused('failed')
  }
  if (deps.busy()) return refused('busy')
  try {
    if (await deps.isRunning()) return refused('running')
  } catch {
    return refused('failed')
  }
  let outcome: Awaited<ReturnType<typeof commitSeratoDraft>>
  let skipped: string[]
  try {
    const plan = planOf(copyId, deps)
    if (!plan) return refused('not-found')
    skipped = plan.skipped
    const draft = createSeratoDraft()
    for (const { root, source } of plan.roots) {
      const database = join(source, DATABASE)
      if (existsSync(database)) draft.write(join(root.dir, DATABASE), readFileSync(database))
      const wanted = cratesIn(source)
      for (const crate of wanted)
        draft.write(join(root.dir, SUBCRATES, crate), readFileSync(join(source, SUBCRATES, crate)))
      for (const crate of draft.list(join(root.dir, SUBCRATES)))
        if (crate.endsWith('.crate') && !wanted.includes(crate))
          draft.remove(join(root.dir, SUBCRATES, crate))
    }
    if (!(await deps.seratoOpen())) takeSeratoCopy(deps, 'restore')
    outcome = await commitSeratoDraft(draft, deps)
  } catch (e) {
    log.warn('Serato copy could not be restored', e)
    return refused('failed')
  }
  if (outcome === 'cancelled') return refused('running')
  if (outcome === 'backup-failed' || outcome === 'write-failed') return refused('failed')
  if (outcome === 'write-unknown') {
    deps.discardQueue()
    return refused('partial')
  }
  deps.discardQueue()
  return skipped.length > 0 ? { ok: true, skipped } : { ok: true }
}

export function recoverSeratoCopies(deps: SeratoCopiesDeps): void {
  const history = historyDir(deps)
  for (const name of names(history).filter((n) => n.endsWith(PARTIAL)))
    rmSync(join(history, name), { recursive: true, force: true })
}

// Versions before Copias kept a session copy of the Serato library in this folder, and nothing
// deletes it any more. Only that exact folder goes; a failure is logged and never stops launch.
export function removeOldSeratoSessionCopy(userData: string): void {
  try {
    rmSync(join(userData, 'serato-session'), { recursive: true, force: true })
  } catch (e) {
    log.warn('old Serato session copy not removed', e)
  }
}
