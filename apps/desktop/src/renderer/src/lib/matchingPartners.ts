import type { DjProgram } from '../../../shared/djProgram'
import { MATCHING_ID } from '../../../shared/matching'
import type {
  CollectionTrack,
  RekordboxQueueState,
  SourcePlaylistEntry,
} from '../../../shared/types'
import type { MatchingAction, MatchingStep } from '../hooks/useMatchingEdit'
import type { SourceBrowser } from '../hooks/useSourceBrowser'
import { titleOf } from './matchingPaths'

export interface MatchingPartner {
  contentId: string
  path: string
  title: string
  artist: string
  key: string
  queued?: true
}

type Pair = readonly [string, string]

export interface QueuedMatch {
  action: 'add' | 'remove'
  pair: [string, string]
}

export function queuedMatchesOf(state: RekordboxQueueState): QueuedMatch[] {
  return state.items.flatMap((item) =>
    item.parts.flatMap((part) =>
      part.kind === 'matching' ? [{ action: part.action, pair: part.pair }] : [],
    ),
  )
}

const samePair = ([a, b]: Pair, [c, d]: Pair): boolean =>
  (a === c && b === d) || (a === d && b === c)

// rekordbox's pairs as they will be once what waits for it is written: the unpairings left out
// and the pairings it does not have yet apart, to be shown as waiting. The queue is written in
// order, so it is folded in order and the last action on a pair decides what it ends as.
export function pairsAfterQueue(
  pairs: readonly [string, string][],
  queued: readonly QueuedMatch[],
): { pairs: [string, string][]; waiting: [string, string][] } {
  let kept = [...pairs]
  let waiting: [string, string][] = []
  for (const q of queued) {
    if (q.action === 'remove') {
      kept = kept.filter((p) => !samePair(p, q.pair))
      waiting = waiting.filter((p) => !samePair(p, q.pair))
    } else if (![...kept, ...waiting].some((p) => samePair(p, q.pair))) {
      waiting.push(q.pair)
    }
  }
  return { pairs: kept, waiting }
}

const othersOf = (pairs: readonly Pair[], contentId: string): string[] =>
  pairs.flatMap(([a, b]) => (a === contentId ? [b] : b === contentId ? [a] : []))

// A partner rekordbox has just written may not be in its Matching playlist as last read, and a
// waiting one is not there yet: the collection names them meanwhile.
export function partnersOf(
  pairs: readonly Pair[],
  contentId: string,
  entries: readonly SourcePlaylistEntry[],
  {
    collection,
    waiting = [],
  }: { collection?: ReadonlyMap<string, CollectionTrack>; waiting?: readonly Pair[] } = {},
): MatchingPartner[] {
  const ids = new Set(othersOf(pairs, contentId))
  const queued = new Set(othersOf(waiting, contentId).filter((id) => !ids.has(id)))
  const byId = new Map(entries.map((e) => [e.contentId, e]))
  return [...ids, ...queued].flatMap((id): MatchingPartner[] => {
    if (id === contentId) return []
    const flag = queued.has(id) ? { queued: true as const } : {}
    const e = byId.get(id)
    if (e) {
      if (!e.path || e.separator || !e.preview) return []
      return [
        {
          contentId: id,
          path: e.path,
          title: titleOf(e),
          artist: e.preview.artist,
          key: e.meta.key ?? '',
          ...flag,
        },
      ]
    }
    const track = collection?.get(id)
    if (!track?.path) return []
    return [
      {
        contentId: id,
        path: track.path,
        title: track.title,
        artist: track.artist,
        key: track.key ?? '',
        ...flag,
      },
    ]
  })
}

// A pair still waiting for rekordbox on any of the tracks is not saved for all of them yet.
export function sharedPartners(lists: readonly (readonly MatchingPartner[])[]): MatchingPartner[] {
  const [first = [], ...rest] = lists
  return first.flatMap((p) => {
    const others = rest.map((list) => list.find((q) => q.contentId === p.contentId))
    if (others.some((q) => !q)) return []
    return [others.some((q) => q?.queued) ? { ...p, queued: true as const } : p]
  })
}

// Each selected track paired with one partner. rekordbox's own tracks pair by their ids, so
// `byPath` is null there and a partner it holds without a file still pairs; elsewhere the file
// is what names a track, and `byPath` finds the rekordbox pair the two files make, if any.
export function partnerSteps(
  action: MatchingAction,
  selves: readonly { track: { inputPath: string; listLabel: string }; id: string }[],
  partner: { contentId: string; path: string | null; title: string },
  byPath: ((paths: [string, string]) => [string, string] | null) | null,
): MatchingStep[] {
  return selves.flatMap(({ track, id }): MatchingStep[] => {
    const label = `${track.listLabel} · ${partner.title}`
    if (!partner.path)
      return byPath ? [] : [{ action, pair: [id, partner.contentId], label, paths: null }]
    const paths: [string, string] = [track.inputPath, partner.path]
    return [{ action, pair: byPath ? byPath(paths) : [id, partner.contentId], label, paths }]
  })
}

export interface MatchingSuggestionContext {
  inRekordbox: boolean
  collectionById: ReadonlyMap<string, CollectionTrack>
  programById: ReadonlyMap<string, CollectionTrack>
  selectedContentId: string | undefined
  matchingSelfPath: string | null
  matchingPairs: [string, string][] | undefined
  matchingPathPairs: [string, string][]
  sourceProgram: DjProgram | null
  browser: Pick<SourceBrowser, 'playlist'>
}

export interface MatchingSuggestionSource {
  suggestionTracks: ReadonlyMap<string, CollectionTrack>
  suggestionSelf: string | null | undefined
  matchedPairs: [string, string][] | undefined
  inMatching: boolean
}

export function matchingSuggestionSourceOf({
  inRekordbox,
  collectionById,
  programById,
  selectedContentId,
  matchingSelfPath,
  matchingPairs,
  matchingPathPairs,
  sourceProgram,
  browser,
}: MatchingSuggestionContext): MatchingSuggestionSource {
  return {
    suggestionTracks: inRekordbox ? collectionById : programById,
    suggestionSelf: inRekordbox ? selectedContentId : matchingSelfPath,
    matchedPairs: inRekordbox ? matchingPairs : matchingPathPairs,
    inMatching: sourceProgram !== null && browser.playlist?.id === MATCHING_ID,
  }
}
