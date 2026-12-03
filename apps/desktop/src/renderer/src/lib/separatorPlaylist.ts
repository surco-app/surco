import type { SourceNode } from '../../../shared/types'

// rekordbox has no dividers, so DJs split the tree with empty playlists named "-----" or
// "───"; one made only of line characters is drawn as the divider it stands for.
const SEPARATOR_NAME = /^(?=(?:\s*[-─—_=·*]){3})[-─—_=·*\s]+$/

export function isSeparatorPlaylist(node: SourceNode): boolean {
  return node.kind === 'playlist' && node.count === 0 && SEPARATOR_NAME.test(node.name)
}
