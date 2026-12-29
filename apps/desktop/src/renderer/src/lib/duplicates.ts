import { VERSION_GAP_SEC } from '../../../shared/copyVersion'
import type { TrackItem } from '../types'
import { splitActs } from './musicSpelling'
import { foldText } from './normalizeText'

export interface RecordingItem {
  id: string
  artist: string
  title: string
  durationSec?: number
}

export interface DuplicateGroup {
  key: string
  kind: 'duplicate' | 'version'
  ids: string[]
  // At least one copy is here for its audio alone, under a title that says another version.
  byAudio?: true
}

export type AudioPair = readonly [string, string]

export const SAME_RECORDING_SEC = 5

const FEATURING = /[([]\s*(?:feat|ft|featuring)\.?\s[^)\]]*[)\]]/gi
const ORIGINAL = /[([]\s*original(?:\s+(?:mix|version))?\s*[)\]]/gi

const KEYS_KEPT = 50_000
const keys = new Map<string, string | null>()

// Uses the same foldText the matcher and search use, so what the app considers "the
// same track" never disagrees between features. Rows missing either field have no key:
// a fresh drop's untagged rows would otherwise read as one giant duplicate set. foldText
// turns "&" into "and", so a spelled-out "and" splits the acts the same way.
export function recordingKey(artist: string, title: string): string | null {
  const id = `${artist}\0${title}`
  const known = keys.get(id)
  if (known !== undefined) return known
  if (keys.size >= KEYS_KEPT) keys.clear()
  const key = foldedKey(artist, title)
  keys.set(id, key)
  return key
}

function foldedKey(artist: string, title: string): string | null {
  const acts = [
    ...new Set(
      splitActs(artist)
        .flatMap((act) => foldText(act).split(' and '))
        .filter(Boolean),
    ),
  ].sort()
  const core = foldText(title.replace(FEATURING, '').replace(ORIGINAL, ''))
  if (acts.length === 0 || !core) return null
  return `${acts.join('+')}|${core}`
}

const INNER_BRACKETS = /[([][^()[\]]*[)\]]/g

function withoutBrackets(title: string): string {
  let bare = title
  for (;;) {
    const next = bare.replace(INNER_BRACKETS, ' ')
    if (next === bare) return bare
    bare = next
  }
}

// The pairs only their audio can settle: one artist, titles that differ in nothing but what
// the brackets say, and lengths no further apart than one master's own drift. In 2,448 real
// tracks there were 18 within 8 s, 7 of them one recording under two names.
export function audioCandidates(items: RecordingItem[]): AudioPair[] {
  const byBareKey = new Map<string, RecordingItem[]>()
  for (const item of items) {
    if (item.durationSec === undefined) continue
    const key = recordingKey(item.artist, withoutBrackets(item.title))
    if (!key) continue
    const members = byBareKey.get(key)
    if (members) members.push(item)
    else byBareKey.set(key, [item])
  }
  const pairs: AudioPair[] = []
  for (const members of byBareKey.values())
    members.forEach((a, i) => {
      for (const b of members.slice(i + 1)) {
        if (Math.abs((a.durationSec ?? 0) - (b.durationSec ?? 0)) > VERSION_GAP_SEC) continue
        if (recordingKey(a.artist, a.title) === recordingKey(b.artist, b.title)) continue
        pairs.push([a.id, b.id])
      }
    })
  return pairs
}

// Single-link clusters by length: a third copy within 5 s of the second still joins the first.
function byLength(items: RecordingItem[]): RecordingItem[][] {
  const sorted = [...items].sort((a, b) => (a.durationSec ?? 0) - (b.durationSec ?? 0))
  const clusters: RecordingItem[][] = []
  for (const item of sorted) {
    const last = clusters.at(-1)
    const prev = last?.at(-1)
    if (
      last &&
      prev &&
      Math.abs((item.durationSec ?? 0) - (prev.durationSec ?? 0)) <= SAME_RECORDING_SEC
    )
      last.push(item)
    else clusters.push([item])
  }
  return clusters
}

// One recording is one group: two that share a copy would each offer to remove the other's.
function joinByAudio(
  groups: DuplicateGroup[],
  items: RecordingItem[],
  pairs: readonly AudioPair[],
): DuplicateGroup[] {
  const byId = new Map(items.map((item) => [item.id, item]))
  const groupOf = new Map<string, DuplicateGroup>()
  for (const g of groups) if (g.kind === 'duplicate') for (const id of g.ids) groupOf.set(id, g)
  const joined = new Set(groups)
  for (const [a, b] of pairs) {
    const first = byId.get(a)
    if (!first || !byId.has(b)) continue
    const ga = groupOf.get(a)
    const gb = groupOf.get(b)
    if (ga && ga === gb) continue
    const members = new Set([...(ga?.ids ?? [a]), ...(gb?.ids ?? [b])])
    const group: DuplicateGroup = {
      key: `${recordingKey(first.artist, withoutBrackets(first.title))}|audio`,
      kind: 'duplicate',
      ids: items.filter((item) => members.has(item.id)).map((item) => item.id),
      byAudio: true,
    }
    if (ga) joined.delete(ga)
    if (gb) joined.delete(gb)
    joined.add(group)
    for (const id of members) groupOf.set(id, group)
  }
  return [...joined]
}

export function duplicateGroups(
  items: RecordingItem[],
  audioPairs: readonly AudioPair[] = [],
): DuplicateGroup[] {
  const byKey = new Map<string, RecordingItem[]>()
  for (const item of items) {
    const key = recordingKey(item.artist, item.title)
    if (!key) continue
    const members = byKey.get(key)
    if (members) members.push(item)
    else byKey.set(key, [item])
  }
  const groups: DuplicateGroup[] = []
  for (const [key, members] of byKey) {
    if (members.length < 2) continue
    const known = members.filter((m) => m.durationSec !== undefined)
    if (known.length === 0) {
      groups.push({ key, kind: 'duplicate', ids: members.map((m) => m.id) })
      continue
    }
    const clusters = byLength(known)
    for (const c of clusters)
      if (c.length > 1) groups.push({ key, kind: 'duplicate', ids: c.map((m) => m.id) })
    if (clusters.length > 1 || known.length < members.length)
      groups.push({ key: `${key}|version`, kind: 'version', ids: members.map((m) => m.id) })
  }
  return audioPairs.length ? joinByAudio(groups, items, audioPairs) : groups
}

export function duplicateIds(
  tracks: TrackItem[],
  audioPairs: readonly AudioPair[] = [],
): Set<string> {
  const groups = duplicateGroups(
    tracks.map((t) => ({
      id: t.id,
      artist: t.meta.artist ?? '',
      title: t.meta.title ?? '',
      durationSec: t.duration,
    })),
    audioPairs,
  )
  return new Set(groups.filter((g) => g.kind === 'duplicate').flatMap((g) => g.ids))
}
