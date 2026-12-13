import { join } from 'node:path'
import { concat, frame, type RawFrame, rawFramesOf, utf16be } from '../shared/serato'
import type { SeratoLibraryRoot } from './seratoLibrary'
import type { SeratoDraft } from './seratoLibraryWrite'

export type CrateTrack = { keep: number } | { path: string }

const utf16 = new TextDecoder('utf-16be')

function pathOf(track: RawFrame): string {
  const inner = rawFramesOf(track.body)
  const ptrk = inner?.find((f) => f.tag === 'ptrk')
  return ptrk ? utf16.decode(ptrk.body) : ''
}

export function crateTrackPaths(bytes: Uint8Array): string[] | null {
  const frames = rawFramesOf(bytes)
  if (!frames) return null
  return frames.filter((f) => f.tag === 'otrk').map(pathOf)
}

export function withCrateTracks(bytes: Uint8Array, tracks: CrateTrack[]): Uint8Array | null {
  const frames = rawFramesOf(bytes)
  if (!frames) return null
  const existing = frames.filter((f) => f.tag === 'otrk')
  const block: Uint8Array[] = []
  for (const track of tracks) {
    if ('keep' in track) {
      const kept = existing[track.keep]
      if (!kept) return null
      block.push(kept.raw)
    } else {
      block.push(frame('otrk', frame('ptrk', utf16be(track.path))))
    }
  }
  const first = frames.findIndex((f) => f.tag === 'otrk')
  const out: Uint8Array[] = []
  frames.forEach((f, i) => {
    if (i === first) out.push(...block)
    if (f.tag !== 'otrk') out.push(f.raw)
  })
  if (first === -1) out.push(...block)
  return concat(out)
}

// Points every crate entry holding fromPfil at toPfil in the same position, since DJs order
// crates by hand, and one left on the old path is a dead row once that file is retired. Each
// path keeps the form (NFC or NFD) the crate stored it in.
export function withCrateTrackRepointed(
  bytes: Uint8Array,
  fromPfil: string,
  toPfil: string,
): Uint8Array | null {
  const paths = crateTrackPaths(bytes)
  if (!paths) return null
  const wanted = fromPfil.normalize('NFC')
  if (!paths.some((path) => path.normalize('NFC') === wanted)) return null
  return withCrateTracks(
    bytes,
    paths.map((path, i) =>
      path.normalize('NFC') !== wanted
        ? { keep: i }
        : { path: toPfil.normalize(path !== path.normalize('NFC') ? 'NFD' : 'NFC') },
    ),
  )
}

// A crate already holding the new file only loses the old row, or the track would be in it
// twice. Null when the crate never held the old file.
export function withoutCrateTrack(
  bytes: Uint8Array,
  paths: string[],
  path: string,
): Uint8Array | null {
  const kept = paths.flatMap((p, i) =>
    p.normalize('NFC') === path.normalize('NFC') ? [] : [{ keep: i }],
  )
  return kept.length === paths.length ? null : withCrateTracks(bytes, kept)
}

// Every crate of the root gets the rewrite; a crate that cannot be read in full stops the
// walk, since it may list the track past the cut.
function rewriteCrates(
  draft: SeratoDraft,
  root: SeratoLibraryRoot,
  rewrite: (bytes: Uint8Array, paths: string[]) => Uint8Array | null,
): boolean | 'truncated' {
  const subcrates = join(root.dir, 'Subcrates')
  let changed = false
  for (const name of draft.list(subcrates).filter((n) => n.endsWith('.crate'))) {
    const file = join(subcrates, name)
    const bytes = draft.read(file)
    const paths = bytes && crateTrackPaths(bytes)
    if (!bytes || !paths) return 'truncated'
    const crate = rewrite(bytes, paths)
    if (crate) {
      draft.write(file, crate)
      changed = true
    }
  }
  return changed
}

// Every crate row on the old file moves to the new one in place, except in a crate that
// already lists the new file, which only loses the old row so the track is in it once.
export function cratesFollow(
  draft: SeratoDraft,
  root: SeratoLibraryRoot,
  from: string,
  to: string,
): boolean | 'truncated' {
  return rewriteCrates(draft, root, (bytes, paths) =>
    paths.some((path) => path.normalize('NFC') === to.normalize('NFC'))
      ? withoutCrateTrack(bytes, paths, from)
      : withCrateTrackRepointed(bytes, from, to),
  )
}

export function cratesList(
  draft: SeratoDraft,
  root: SeratoLibraryRoot,
  path: string,
): boolean | 'truncated' {
  const wanted = path.normalize('NFC')
  let listed = false
  const walk = rewriteCrates(draft, root, (_bytes, paths) => {
    if (paths.some((p) => p.normalize('NFC') === wanted)) listed = true
    return null
  })
  return walk === 'truncated' ? walk : listed
}

export function cratesDrop(
  draft: SeratoDraft,
  root: SeratoLibraryRoot,
  path: string,
): boolean | 'truncated' {
  return rewriteCrates(draft, root, (bytes, paths) => withoutCrateTrack(bytes, paths, path))
}

// Whether every crate of the root reads in full, the walk above unchanged and nothing
// rewritten: one cut short makes repointSerato refuse its whole apply.
export function cratesReadable(draft: SeratoDraft, root: SeratoLibraryRoot): boolean {
  return rewriteCrates(draft, root, () => null) !== 'truncated'
}

export function validCrateName(name: string): boolean {
  return name.trim() !== '' && !name.includes('%%') && !name.includes('/')
}

export function crateIdOf(parentId: string, name: string): string {
  return parentId === 'root' ? name : `${parentId}%%${name}`
}

export function crateFamily(ids: Iterable<string>, id: string): string[] {
  return [...ids].filter((candidate) => candidate === id || candidate.startsWith(`${id}%%`))
}

export function renamedCrateId(id: string, renamed: string, name: string): string {
  const cut = renamed.lastIndexOf('%%')
  const parent = cut === -1 ? '' : renamed.slice(0, cut + 2)
  return `${parent}${name}${id.slice(renamed.length)}`
}

export function crateFileOf(root: SeratoLibraryRoot, id: string): string {
  return join(root.dir, 'Subcrates', `${id}.crate`)
}

const under = (file: string, root: string) =>
  file.toLowerCase().startsWith(`${root.toLowerCase()}/`)

export function seratoRootOf(file: string, roots: SeratoLibraryRoot[]): SeratoLibraryRoot | null {
  const external = roots.find((r) => r.root !== '/' && under(file, r.root))
  if (external) return external
  if (under(file, '/Volumes')) return null
  return roots.find((r) => r.root === '/') ?? null
}

export function seratoPathOn(file: string, root: SeratoLibraryRoot): string {
  const rest = root.root !== '/' && under(file, root.root) ? file.slice(root.root.length) : file
  return rest.replace(/^\/+/, '')
}

export function seratoLinkId(index: number, crateFile: string, path: string): string {
  return `${index}:${encodeURIComponent(crateFile)}:${encodeURIComponent(path)}`
}

export function parseSeratoLinkId(
  linkId: string,
): { index: number; crateFile: string; path: string } | null {
  const match = linkId.match(/^(\d+):([^:]+):([^:]+)$/)
  if (!match) return null
  try {
    return {
      index: Number(match[1]),
      crateFile: decodeURIComponent(match[2]),
      path: decodeURIComponent(match[3]),
    }
  } catch {
    return null
  }
}
