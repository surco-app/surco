import { moveBefore, sortedSlots } from './playlistOrder'
import type { RekordboxPlaylistEdit, SourceNode } from './types'

export const PENDING_NODE = 'pending:'

export const isPendingNode = (id: string): boolean => id.startsWith(PENDING_NODE)

export function subtreeIds(nodes: readonly SourceNode[], id: string): string[] {
  const node = findNode(nodes, id)
  return node ? walkIds(node) : []
}

function walkIds(node: SourceNode): string[] {
  return [node.id, ...(node.children ?? []).flatMap(walkIds)]
}

export function movedCrateId(id: string, parentId: string): string {
  const name = id.split('%%').at(-1) ?? id
  return parentId === 'root' ? name : `${parentId}%%${name}`
}

function renamedCrates(node: SourceNode, from: string, to: string): SourceNode {
  const next: SourceNode = { ...node, id: to + node.id.slice(from.length) }
  if (node.children) next.children = node.children.map((c) => renamedCrates(c, from, to))
  return next
}

function findNode(nodes: readonly SourceNode[], id: string): SourceNode | undefined {
  for (const node of nodes) {
    if (node.id === id) return node
    const inside = findNode(node.children ?? [], id)
    if (inside) return inside
  }
  return undefined
}

function mapNode(
  nodes: readonly SourceNode[],
  id: string,
  change: (node: SourceNode) => SourceNode,
): SourceNode[] {
  return nodes.map((node) => {
    if (node.id === id) return change(node)
    if (!node.children) return node
    return { ...node, children: mapNode(node.children, id, change) }
  })
}

function withoutNode(nodes: readonly SourceNode[], id: string): SourceNode[] {
  return nodes
    .filter((node) => node.id !== id)
    .map((node) => (node.children ? { ...node, children: withoutNode(node.children, id) } : node))
}

function intoChildren(
  nodes: readonly SourceNode[],
  parentId: string,
  place: (siblings: SourceNode[]) => SourceNode[] | null,
): SourceNode[] | null {
  if (parentId === 'root') return place([...nodes])
  if (!findNode(nodes, parentId)) return null
  let failed = false
  const next = mapNode(nodes, parentId, (parent) => {
    const placed = place([...(parent.children ?? [])])
    if (!placed) {
      failed = true
      return parent
    }
    return { ...parent, children: placed }
  })
  return failed ? null : next
}

const byName = (a: SourceNode, b: SourceNode): number =>
  a.name.toLowerCase().localeCompare(b.name.toLowerCase())

export function editedTree(
  nodes: SourceNode[],
  edit: RekordboxPlaylistEdit,
  options: { crates?: boolean; createdId?: string } = {},
): SourceNode[] | null {
  if (edit.kind === 'create') {
    const created: SourceNode = {
      id: options.createdId ?? `${PENDING_NODE}${crypto.randomUUID()}`,
      name: edit.name,
      kind: edit.folder ? 'folder' : 'playlist',
      count: 0,
      ...(edit.folder ? { children: [] } : {}),
    }
    return intoChildren(nodes, edit.parentId, (siblings) => [...siblings, created])
  }
  if (edit.kind === 'rename') {
    if (!findNode(nodes, edit.playlistId)) return null
    return mapNode(nodes, edit.playlistId, (node) => ({
      ...node,
      name: edit.name,
    }))
  }
  if (edit.kind === 'delete') {
    if (!findNode(nodes, edit.playlistId)) return null
    return withoutNode(nodes, edit.playlistId)
  }
  if (edit.kind === 'sortNodes')
    return intoChildren(nodes, edit.parentId, (siblings) =>
      sortedSlots(siblings, (n) => n.id, edit.ids),
    )
  if (edit.kind !== 'moveNode') return null
  const moving = findNode(nodes, edit.playlistId)
  if (!moving) return null
  if (subtreeIds(nodes, moving.id).includes(edit.parentId)) return null
  const rest = withoutNode(nodes, moving.id)
  return intoChildren(rest, edit.parentId, (siblings) => {
    if (options.crates) {
      const renamed = renamedCrates(moving, moving.id, movedCrateId(moving.id, edit.parentId))
      return [...siblings, renamed].sort(byName)
    }
    return moveBefore([...siblings, moving], (n) => n.id, new Set([moving.id]), edit.beforeId)
  })
}
