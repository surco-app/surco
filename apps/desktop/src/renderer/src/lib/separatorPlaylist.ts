import type { SourceNode } from '../../../shared/types'

// rekordbox has no dividers, so DJs split the tree with empty playlists named "-----" or
// "───"; one made only of line characters is drawn as the divider it stands for. Stars are
// left out: "***" and "*****" are how DJs name their rating playlists.
const SEPARATOR_NAME = /^(?=(?:\s*[-─—_]){3})[-─—_\s]+$/

export function isSeparatorPlaylist(node: SourceNode): boolean {
  return node.kind === 'playlist' && node.count === 0 && SEPARATOR_NAME.test(node.name)
}

// The children of a folder by name, as ids. A playlist named as a line is how the DJ splits a
// folder into parts, so each line stays where it is and the lists between two are sorted alone.
export function childrenByName(children: readonly SourceNode[], language: string): string[] {
  const collator = new Intl.Collator(language, { numeric: true, sensitivity: 'base' })
  const parts: SourceNode[][] = [[]]
  for (const child of children) {
    if (isSeparatorPlaylist(child)) parts.push([child], [])
    else parts[parts.length - 1].push(child)
  }
  return parts.flatMap((part) =>
    part.toSorted((a, b) => collator.compare(a.name, b.name)).map((n) => n.id),
  )
}
