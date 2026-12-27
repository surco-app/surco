import {
  readVirtualdjLibrary,
  type VirtualdjRoot,
  virtualdjCollection,
  virtualdjMembership,
  virtualdjPlaylist,
  virtualdjRecentCount,
  virtualdjTrackCount,
  virtualdjTree,
} from './virtualdjLibrary'
import type { VirtualdjNode } from './virtualdjLists'

type Library = ReturnType<typeof readVirtualdjLibrary>

const READS = {
  // surco: the path of Surco's separator, which only main can ask Electron for.
  tree: (library: Library, surco: string | undefined) => virtualdjTree(library, surco),
  recentCount: (library: Library, surco: string | undefined) =>
    virtualdjRecentCount(library, undefined, surco),
  trackCount: (library: Library, surco: string | undefined) => virtualdjTrackCount(library, surco),
  collection: (library: Library, surco: string | undefined) => virtualdjCollection(library, surco),
  playlist: (library: Library, { id, surco }: { id: string; surco?: string }) =>
    virtualdjPlaylist(library, id, undefined, surco),
  membership: (library: Library, paths: string[]) => virtualdjMembership(library, paths),
  // Every file the database or a list names, for main to tell whether one is VirtualDJ's.
  files: (library: Library, _arg: undefined) => [
    ...library.songs.map((s) => s.path),
    ...listPaths(library.lists),
  ],
  // The tracks of the database alone, for main to name a file's track.
  songFiles: (library: Library, _arg: undefined) => library.songs.map((s) => s.path),
  // What main needs to say, copy by copy, how many cues it has and how many lists hold it.
  listing: (library: Library, _arg: undefined) => ({
    songs: library.songs.map((s) => ({
      path: s.path,
      cues: s.pois.filter((p) => p.kind === 'cue' && (p.num ?? 0) >= 1 && (p.num ?? 0) <= 8).length,
    })),
    lists: playlistsOf(library.lists).map((n) => n.paths),
  }),
}

function playlistsOf(nodes: VirtualdjNode[]): VirtualdjNode[] {
  return nodes.flatMap((n) => (n.kind === 'playlist' ? [n] : playlistsOf(n.children ?? [])))
}

function listPaths(nodes: VirtualdjNode[]): string[] {
  return nodes.flatMap((n) => [...n.paths, ...listPaths(n.children ?? [])])
}

export type VirtualdjReadName = keyof typeof READS
export type VirtualdjReadArg<N extends VirtualdjReadName> = Parameters<(typeof READS)[N]>[1]
export type VirtualdjReadAnswer<N extends VirtualdjReadName> = ReturnType<(typeof READS)[N]>

export function runVirtualdjRead<N extends VirtualdjReadName>(
  roots: VirtualdjRoot[],
  name: N,
  arg: VirtualdjReadArg<N>,
): VirtualdjReadAnswer<N> {
  const run = READS[name] as (library: Library, arg: VirtualdjReadArg<N>) => VirtualdjReadAnswer<N>
  return run(readVirtualdjLibrary(roots), arg)
}
