import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type CueProgram, LIBRARY_PROGRAMS } from '../../../shared/djProgram'
import type {
  DamageFinding,
  DamageKind,
  DamageOutcome,
  DamageScan,
  DuplicateReplaceOutcome,
  LibraryStatus,
  LibraryTagSyncReport,
  LibraryTagUpdate,
  MusicReviewField,
  RemoveCopyResult,
  ReviewEntry,
  ReviewedFileUpdate,
  ReviewFix,
  ReviewOutcome,
  ReviewWriteField,
} from '../../../shared/types'
import { askToApply } from '../lib/appliesLater'
import { copyQuality, qualityRank } from '../lib/copyQuality'
import {
  damageKey,
  defaultStaged,
  repairsOf,
  settleDamage,
  summarizeDamage,
} from '../lib/damageReview'
import {
  type AudioPair,
  audioCandidates,
  type DuplicateGroup,
  duplicateGroups,
  type RecordingItem,
} from '../lib/duplicates'
import type { IncompleteFinding } from '../lib/incompleteReview'
import { libraryUpdatesOf, tagUpdatesOf } from '../lib/libraryTagUpdates'
import { prefersReducedMotion } from '../lib/motion'
import { planFixes, summarizeFixes } from '../lib/musicFixPlan'
import {
  type SpellingGroup,
  type SpellingKind,
  type SpellingVariant,
  spellingGroups,
  suggest,
} from '../lib/musicSpelling'
import {
  musicSource,
  type ReviewRemoval,
  type ReviewRemovalRun,
  type ReviewSource,
} from '../lib/reviewSource'
import { useToast } from '../lib/toastContext'
import type { TrackItem } from '../types'
import { useLatest } from './useLatest'
import { useSameAudioPairs } from './useSameAudioPairs'

export type ReviewFilter = 'all' | 'spelling' | 'duplicates' | 'damage' | 'incomplete' | 'staged'

export type IncompleteCard = IncompleteFinding & { name: string }

export const incompleteKey = (id: string) => `incomplete\0${id}`
const fillKey = (id: string, field: ReviewWriteField) => `${incompleteKey(id)}\0${field}`

export interface ReviewSpellingGroup {
  key: string
  fields: MusicReviewField[]
  kind: SpellingKind
  variants: SpellingVariant[]
  suggested: string | null
  parts: SpellingGroup[]
}

export interface DuplicateCard {
  group: DuplicateGroup
  entries: ReviewEntry[]
  formats: Record<string, string>
  locations: Record<string, string>
}

export interface ReviewRun {
  outcomes: ReviewOutcome[]
  removed: RemoveCopyResult[]
  replaced: DuplicateReplaceOutcome[]
  // The run was stopped with removed copies the libraries never heard about.
  librariesUntouched?: boolean
  before: number
  after: number | null
  librarySync: 'ok' | 'failed' | 'none'
  // Each library's own answer to the tag sync; absent when nothing was sent or the call
  // itself failed.
  tagSync?: LibraryTagSyncReport
  applyError?: string
  undoFailures?: number
  // What an undo sent the libraries when one was open or failed: the next Undo sends it again.
  libraryUndo?: LibraryTagUpdate[]
  damage?: DamageOutcome[]
}

export type ReviewPhase =
  | { name: 'writing' | 'duplicates' | 'restoring'; current: number; total: number }
  | { name: 'libraries' | 'verifying' }
  // waiting: an apply held until Music answers, with nothing written yet.
  | { name: 'checking-music'; waiting?: true }

// How long the bar takes to fill (TopProgressBar's transition), waited out before the
// result opens so the bar never jumps from part way to gone. Reduced motion has no fill to
// wait for: the bar jumps.
const FILL_MS = 300

export interface MusicReview {
  kind: ReviewSource['kind']
  status: 'loading' | 'ready' | 'empty' | 'error' | 'applying' | 'done'
  filter: ReviewFilter
  setFilter: (f: ReviewFilter) => void
  spelling: ReviewSpellingGroup[]
  duplicates: DuplicateCard[]
  damage: DamageFinding[]
  damageLoading: boolean
  damageUnread: DamageScan['unread']
  incomplete: IncompleteCard[]
  fillValue: (id: string, field: ReviewWriteField) => string
  setFillValue: (id: string, field: ReviewWriteField, value: string) => void
  stageProposals: () => void
  choice: (key: string) => string | null
  choose: (key: string, value: string) => void
  staged: ReadonlySet<string>
  toggleStaged: (key: string) => void
  ignore: (key: string) => void
  summary: {
    tracks: number
    byField: ReturnType<typeof summarizeFixes>['byField']
    duplicates: number
    damage: Partial<Record<DamageKind, number>>
  }
  planned: {
    fixes: (ReviewFix & { title: string })[]
    removals: ReviewRemoval[]
    repairs: DamageFinding[]
  }
  progress: { done: number; total: number } | null
  phase: ReviewPhase | null
  undoing: boolean
  apply: () => Promise<void>
  cancel: () => void
  undo: () => Promise<void>
  lastRun: ReviewRun | null
  // Null until main answers; a library that is on but not found is the case it exists for.
  libraries: LibraryStatus | null
  affected: (key: string) => (ReviewFix & { title: string })[]
  reviewed: number
  // Rows the list could not review because their file was not read.
  skipped: number
  musicConsulted?: boolean
  // The groups are up and Music has not said yet which files it holds.
  musicPending?: boolean
  inMusic: (id: string) => boolean
  facts: (id: string) => TrackItem | undefined
}

const RANK = ['AIFF', 'AIF', 'WAV', 'FLAC', 'M4A']
const rankOf = (format: string) => {
  const i = RANK.indexOf(format)
  return i < 0 ? 2 : i < 4 ? 0 : 1
}

const extOf = (path: string) => (path.match(/\.([^./]+)$/)?.[1] ?? '').toUpperCase()
const toItem = (e: ReviewEntry) => ({
  id: e.id,
  artist: e.artist,
  title: e.title,
  durationSec: e.durationSec,
})
const keepsNoFile = (ids: string[], keepPid: string, locations: Record<string, string>) =>
  locations[keepPid] === '' && ids.some((id) => locations[id])

const labelOf = (e: ReviewEntry) => `${e.artist} - ${e.title}`

// Keyed by the smallest member so an ignore survives a reload and removing one cluster
// never renames its sibling that shares the recording key.
function uniqueKeys(groups: DuplicateGroup[]): DuplicateGroup[] {
  return groups.map((g) =>
    g.kind === 'duplicate' ? { ...g, key: `${g.key}#${[...g.ids].sort()[0]}` } : g,
  )
}

const audioKey = (pair: AudioPair) => `audio#${[...pair].sort().join('|')}`

// The duplicates with the audio's pairs joined in, and what ignoring each joined group has to
// remember. A group ignored by its titles stays ignored: one of its copies speaks for it, so
// another name of the recording is offered against that copy alone. And ignoring a joined group
// ignores its titles' group and its pairs, or the next review would open with either.
function reviewDuplicates(
  items: RecordingItem[],
  audioPairs: readonly AudioPair[],
  hidden: ReadonlySet<string>,
): { groups: DuplicateGroup[]; ignores: Map<string, string[]> } {
  const plain = uniqueKeys(duplicateGroups(items))
  const ignores = new Map<string, string[]>()
  const pairs = audioPairs.filter((pair) => !hidden.has(audioKey(pair)))
  if (!pairs.length) return { groups: plain, ignores }
  const candidates = audioCandidates(items)
  const paired = new Set(pairs.flat())
  const speaker = new Map<string, string>()
  for (const g of plain) {
    if (g.kind !== 'duplicate' || !hidden.has(g.key)) continue
    const one = g.ids.find((id) => paired.has(id)) ?? g.ids[0]
    for (const id of g.ids) speaker.set(id, one)
  }
  const speaks = (id: string) => speaker.get(id) ?? id
  const joined = uniqueKeys(
    duplicateGroups(
      items.filter((item) => speaks(item.id) === item.id),
      pairs.map(([a, b]) => [speaks(a), speaks(b)] as const),
    ),
  ).filter((g) => g.kind === 'duplicate')
  for (const g of joined) {
    if (!g.byAudio) continue
    const ids = new Set(g.ids)
    ignores.set(g.key, [
      ...plain
        .filter((p) => p.kind === 'duplicate' && p.ids.every((id) => ids.has(id)))
        .map((p) => p.key),
      // Every pair in it, answered or not: one confirmed later would bring the group back.
      ...candidates.filter((pair) => pair.every((id) => ids.has(speaks(id)))).map(audioKey),
    ])
  }
  const groups = [...joined, ...plain.filter((g) => g.kind === 'version' || hidden.has(g.key))]
  return { groups, ignores }
}

const single = (g: SpellingGroup): ReviewSpellingGroup => ({
  key: g.key,
  fields: [g.field],
  kind: g.kind,
  variants: g.variants,
  suggested: g.suggested,
  parts: [g],
})

function joined(parts: SpellingGroup[]): ReviewSpellingGroup {
  const ids = new Map<string, Set<string>>()
  for (const part of parts)
    for (const v of part.variants) {
      const set = ids.get(v.value) ?? new Set<string>()
      ids.set(v.value, set)
      for (const id of v.ids) set.add(id)
    }
  const variants = [...ids]
    .map(([value, set]) => ({ value, ids: [...set].sort() }))
    .sort((a, b) => b.ids.length - a.ids.length || a.value.localeCompare(b.value))
  const suggestions = new Set(parts.map((p) => p.suggested))
  return {
    key: parts
      .map((p) => p.key)
      .sort()
      .join('+'),
    fields: parts.map((p) => p.field),
    kind: parts[0].kind,
    variants,
    suggested: suggestions.size === 1 ? parts[0].suggested : suggest(variants),
    parts,
  }
}

// A credit misspelled as artist is usually misspelled the same way as album artist; the
// user decides it once, so both fields show as one group in the place of the first. The
// fields need not hold the same set of spellings: one shared spelling makes it one name.
export function mergeSpelling(groups: SpellingGroup[]): ReviewSpellingGroup[] {
  const albumArtist = groups.filter((g) => g.field === 'albumArtist')
  const paired = new Map<SpellingGroup, SpellingGroup>()
  for (const g of groups) {
    if (g.field !== 'artist') continue
    const values = new Set(g.variants.map((v) => v.value))
    const at = albumArtist.findIndex(
      (a) => a.kind === g.kind && a.variants.some((v) => values.has(v.value)),
    )
    if (at < 0) continue
    paired.set(g, albumArtist[at])
    albumArtist.splice(at, 1)
  }
  const taken = new Set(paired.values())
  return groups.flatMap((g) => {
    if (taken.has(g)) return []
    const partner = paired.get(g)
    return [partner ? joined([g, partner]) : single(g)]
  })
}

function pending(
  spelling: SpellingGroup[],
  duplicates: DuplicateGroup[],
  ignored: ReadonlySet<string>,
  touches: (ids: string[]) => boolean = () => true,
) {
  return {
    spelling: mergeSpelling(spelling.filter((g) => !ignored.has(g.key))).filter((g) =>
      g.parts.some((p) => p.variants.some((v) => touches(v.ids))),
    ).length,
    duplicates: duplicates.filter(
      (g) => g.kind === 'duplicate' && !ignored.has(g.key) && touches(g.ids),
    ).length,
  }
}

function pendingCount(
  spelling: SpellingGroup[],
  duplicates: DuplicateGroup[],
  ignored: ReadonlySet<string>,
): number {
  const counts = pending(spelling, duplicates, ignored)
  return counts.spelling + counts.duplicates
}

const groupsOf = (
  entries: ReviewEntry[],
  genreSeparator?: string,
  audioPairs: readonly AudioPair[] = [],
  hidden: ReadonlySet<string> = new Set(),
) =>
  [
    spellingGroups(entries, genreSeparator),
    reviewDuplicates(entries.map(toItem), audioPairs, hidden).groups,
  ] as const

export function pendingGroups(
  entries: ReviewEntry[],
  ignored: readonly string[],
  touching: ReadonlySet<string>,
  genreSeparator?: string,
) {
  return pending(...groupsOf(entries, genreSeparator), new Set(ignored), (ids) =>
    ids.some((id) => touching.has(id)),
  )
}

export function useMusicReview({
  source = musicSource,
  initialFilter,
  ignored,
  saveIgnored,
  onFilesChanged,
  onLibrariesRepointed,
  genreSeparator,
  isBusy,
}: {
  source?: ReviewSource
  initialFilter: ReviewFilter
  ignored: string[]
  saveIgnored: (keys: string[]) => void
  onFilesChanged: (updates: ReviewedFileUpdate[]) => void
  onLibrariesRepointed?: () => void
  genreSeparator?: string
  // Whether a conversion is writing the same files right now.
  isBusy?: () => boolean
}): MusicReview {
  const { t } = useTranslation()
  const { reportUndo } = useToast()
  const [status, setStatus] = useState<MusicReview['status']>('loading')
  const [entries, setEntries] = useState<ReviewEntry[]>([])
  const [filter, setFilter] = useState<ReviewFilter>(initialFilter)
  const [choices, setChoices] = useState<Record<string, string>>({})
  const [staged, setStaged] = useState<ReadonlySet<string>>(new Set())
  const [hidden, setHidden] = useState<ReadonlySet<string>>(
    () => new Set(Array.isArray(ignored) ? ignored : []),
  )
  const [locations, setLocations] = useState<Record<string, string>>({})
  const [progress, setProgress] = useState<MusicReview['progress']>(null)
  const [phase, setPhase] = useState<ReviewPhase | null>(null)
  const [undoing, setUndoing] = useState(false)
  const [lastRun, setLastRun] = useState<ReviewRun | null>(null)
  const running = useRef(false)
  const cancelled = useRef(false)

  const [allDamage, setAllDamage] = useState<DamageFinding[]>([])
  const [damageLoading, setDamageLoading] = useState(false)
  const [damageUnread, setDamageUnread] = useState<DamageScan['unread']>([])
  const [allIncomplete, setAllIncomplete] = useState<IncompleteFinding[]>([])

  const [musicPending, setMusicPending] = useState(false)
  // The first load while Music has not answered it (false: it could not be asked), and the way out for an apply held on it.
  const firstLoad = useRef<Promise<boolean | undefined> | null>(null)
  const stopWaiting = useRef<(() => void) | null>(null)

  const [libraries, setLibraries] = useState<LibraryStatus | null>(null)
  const [loaded, setLoaded] = useState<{
    skipped: number
    musicConsulted?: boolean
  }>({
    skipped: 0,
  })

  const load = useCallback(async () => {
    window.api.libraryStatus().then(setLibraries, () => {})
    // A failed reload leaves the source's Music answer reset; the scope line follows it.
    const consulted = (fallback?: boolean) => source.musicConsulted?.() ?? fallback
    const result = await source.load().catch((error) => {
      setLoaded((l) => ({ ...l, musicConsulted: consulted(l.musicConsulted) }))
      throw error
    })
    setEntries(result.entries)
    setAllIncomplete(result.incomplete ?? [])
    setLoaded({
      skipped: result.skipped,
      musicConsulted: consulted(result.musicConsulted),
    })
    return result.entries
  }, [source])

  const inMusic = useCallback(
    (id: string) => source.inMusic?.(id) ?? source.kind === 'music',
    [source],
  )
  const facts = useCallback((id: string) => source.facts?.(id), [source])

  const scanDamage = useCallback(async (): Promise<DamageFinding[] | null> => {
    if (!source.loadDamage) return null
    setDamageLoading(true)
    try {
      const scan = await Promise.resolve()
        .then(() => source.loadDamage?.())
        .catch(() => null)
      setAllDamage(scan?.findings ?? [])
      setDamageUnread(scan?.unread ?? [])
      return scan?.findings ?? null
    } finally {
      setDamageLoading(false)
    }
  }, [source])

  useEffect(() => {
    const show = (next: ReviewEntry[]) => {
      setStatus(next.length === 0 ? 'empty' : 'ready')
      void scanDamage().then((found) => {
        const sure = defaultStaged(found ?? [])
        if (sure.size) setStaged((s) => new Set([...s, ...sure]))
      })
    }
    const shown = source.preview?.()
    if (shown) {
      setEntries(shown.entries)
      setAllIncomplete(shown.incomplete ?? [])
      setLoaded({ skipped: shown.skipped })
      setMusicPending(true)
      show(shown.entries)
      const answered = load().then(
        () => source.musicConsulted?.(),
        // The groups on screen do not depend on Music: its failure is Music not consulted.
        () => {
          setLoaded((l) => ({ ...l, musicConsulted: false }))
          return false
        },
      )
      firstLoad.current = answered
      void answered.then(() => {
        if (firstLoad.current !== answered) return
        firstLoad.current = null
        setMusicPending(false)
      })
    } else load().then(show, () => setStatus('error'))
    return () => {
      stopWaiting.current?.()
      source.close?.()
    }
  }, [load, scanDamage, source])

  const byId = useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries])
  const allSpelling = useMemo(
    () => spellingGroups(entries, genreSeparator),
    [entries, genreSeparator],
  )
  const items = useMemo(() => entries.map(toItem), [entries])
  const audioPairs = useSameAudioPairs(items, source.locate)
  const { groups: allDuplicates, ignores } = useMemo(
    () => reviewDuplicates(items, audioPairs, hidden),
    [items, audioPairs, hidden],
  )
  const spelling = useMemo(
    () => mergeSpelling(allSpelling.filter((g) => !hidden.has(g.key))),
    [allSpelling, hidden],
  )
  const dupGroups = useMemo(
    () => allDuplicates.filter((g) => !hidden.has(g.key)),
    [allDuplicates, hidden],
  )
  const damage = useMemo(
    () => allDamage.filter((f) => !hidden.has(damageKey(f))),
    [allDamage, hidden],
  )
  const incomplete = useMemo(
    () =>
      allIncomplete.flatMap((f): IncompleteCard[] => {
        const e = byId.get(f.id)
        if (!e || hidden.has(incompleteKey(f.id))) return []
        return [{ ...f, name: [e.artist, e.title].filter(Boolean).join(' - ') || f.id }]
      }),
    [allIncomplete, byId, hidden],
  )
  const incompleteById = useMemo(() => new Map(incomplete.map((f) => [f.id, f])), [incomplete])
  const fillValue = useCallback(
    (id: string, field: ReviewWriteField): string => {
      const key = fillKey(id, field)
      if (key in choices) return choices[key]
      const found = incompleteById.get(id)?.fields.find((f) => f.field === field)
      return found?.proposal?.value ?? ''
    },
    [choices, incompleteById],
  )
  const fillable = useCallback(
    (f: IncompleteFinding) => f.fields.some((x) => fillValue(f.id, x.field).trim()),
    [fillValue],
  )
  const setFillValue = useCallback((id: string, field: ReviewWriteField, value: string) => {
    setChoices((c) => ({ ...c, [fillKey(id, field)]: value }))
  }, [])
  const stageProposals = useCallback(() => {
    const keys = incomplete.filter(fillable).map((f) => incompleteKey(f.id))
    setStaged((s) => new Set([...s, ...keys]))
  }, [incomplete, fillable])

  // A failed lookup is not "no file": it stays out of `locations` (unknown) and is tried
  // once more, so only an answer from Music can mark a copy as having no file.
  const attempts = useRef(new Map<string, number>())
  const inFlight = useRef(new Set<string>())
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    void retry
    const missing = [...new Set(dupGroups.flatMap((g) => g.ids))].filter(
      (pid) =>
        !(pid in locations) && !inFlight.current.has(pid) && (attempts.current.get(pid) ?? 0) < 2,
    )
    if (missing.length === 0) return
    for (const pid of missing) {
      attempts.current.set(pid, (attempts.current.get(pid) ?? 0) + 1)
      inFlight.current.add(pid)
    }
    Promise.allSettled(missing.map((id) => source.locate(id))).then((results) => {
      for (const pid of missing) inFlight.current.delete(pid)
      const found = results.flatMap((r, i) =>
        r.status === 'fulfilled' ? [[missing[i], r.value] as const] : [],
      )
      if (found.length) setLocations((l) => ({ ...l, ...Object.fromEntries(found) }))
      if (found.length < missing.length) setRetry((n) => n + 1)
    })
  }, [dupGroups, locations, retry, source])

  const formats = useMemo(
    () => Object.fromEntries(Object.entries(locations).map(([pid, path]) => [pid, extOf(path)])),
    [locations],
  )

  const duplicates = useMemo<DuplicateCard[]>(
    () =>
      dupGroups.map((group) => ({
        group,
        entries: group.ids.flatMap((id) => byId.get(id) ?? []),
        formats: Object.fromEntries(
          group.ids.filter((id) => id in formats).map((id) => [id, formats[id]]),
        ),
        locations: Object.fromEntries(
          group.ids.filter((id) => id in locations).map((id) => [id, locations[id]]),
        ),
      })),
    [dupGroups, byId, formats, locations],
  )

  const choice = useCallback(
    (key: string): string | null => {
      const d = dupGroups.find((g) => g.key === key)
      if (choices[key] && !(d && keepsNoFile(d.ids, choices[key], locations))) return choices[key]
      const found = damage.find((f) => damageKey(f) === key)
      if (found) return found.options[0] ?? null
      const s = spelling.find((g) => g.key === key)
      if (s) return s.suggested
      // Its titles say another version, so which one goes is never the app's guess.
      if (!d || d.byAudio) return null
      const withFile = d.ids.filter((id) => locations[id] !== '')
      const better = (a: string, b: string) =>
        rankOf(formats[a] ?? '') - rankOf(formats[b] ?? '') ||
        qualityRank(copyQuality(facts(a))) - qualityRank(copyQuality(facts(b)))
      return (withFile.length ? withFile : d.ids).reduce((best, id) =>
        better(id, best) < 0 ? id : best,
      )
    },
    [choices, spelling, dupGroups, formats, locations, facts, damage],
  )

  // Picks the hook froze at staging, as opposed to ones the user made: only those go when
  // their group leaves the tray.
  const frozen = useRef(new Set<string>())
  const release = useCallback((keys: string[]) => {
    const drop = keys.filter((k) => frozen.current.delete(k))
    if (drop.length)
      setChoices((c) => Object.fromEntries(Object.entries(c).filter(([k]) => !drop.includes(k))))
  }, [])

  // Staged before the audio brought another copy in: what was confirmed is no longer what the
  // group would remove, so it has to be staged again.
  const membersOf = useRef(new Map<string, string>())
  useEffect(() => {
    const members = new Map(allDuplicates.map((g) => [g.key, [...g.ids].sort().join('\0')]))
    const changed = new Set(
      [...membersOf.current].filter(([k, ids]) => members.get(k) !== ids).map(([k]) => k),
    )
    membersOf.current = members
    if (!changed.size) return
    setStaged((s) =>
      [...s].some((k) => changed.has(k)) ? new Set([...s].filter((k) => !changed.has(k))) : s,
    )
    release([...changed])
  }, [allDuplicates, release])

  const choose = useCallback((key: string, value: string) => {
    frozen.current.delete(key)
    setChoices((c) => ({ ...c, [key]: value }))
  }, [])

  const toggleStaged = useCallback(
    (key: string) => {
      const unfilled = incomplete.find((f) => incompleteKey(f.id) === key)
      if (unfilled) {
        setStaged((s) => {
          const next = new Set(s)
          if (!next.delete(key) && fillable(unfilled)) next.add(key)
          return next
        })
        return
      }
      const found = damage.find((f) => damageKey(f) === key)
      if (found) {
        if (!found.repair || found.pending) return
        setStaged((s) => {
          const next = new Set(s)
          if (!next.delete(key)) next.add(key)
          return next
        })
        return
      }
      const picked = choice(key)
      if (!picked) return
      // The copy the card shows as kept is the one removed against: a verdict or format
      // arriving after staging would otherwise swap the pick under the user.
      const dup = dupGroups.find((g) => g.key === key)
      const next = new Set(staged)
      if (next.delete(key)) {
        setStaged(next)
        release([key])
        return
      }
      const added = spelling.find((g) => g.key === key)
      if (added) {
        const values = new Set(added.variants.map((v) => v.value))
        for (const other of spelling)
          if (
            other.key !== key &&
            other.fields.some((f) => added.fields.includes(f)) &&
            other.variants.some((v) => values.has(v.value))
          )
            next.delete(other.key)
      }
      if (dup?.ids.some((id) => !(id in locations))) return
      const displaced = dup
        ? dupGroups.filter(
            (other) =>
              other.key !== key &&
              next.has(other.key) &&
              other.ids.some((id) => dup.ids.includes(id)),
          )
        : []
      for (const other of displaced) next.delete(other.key)
      if (dup && !choices[key]) {
        frozen.current.add(key)
        setChoices((c) => ({ ...c, [key]: picked }))
      }
      next.add(key)
      setStaged(next)
      release(displaced.map((g) => g.key))
    },
    [
      choice,
      choices,
      spelling,
      dupGroups,
      locations,
      staged,
      release,
      damage,
      incomplete,
      fillable,
    ],
  )

  // Undo runs from a toast some renders later, so it reads the hidden set of that moment
  // (a later ignore must stay hidden), not the one it closed over.
  const latestIgnored = useLatest({ hidden, saveIgnored })
  const ignore = useCallback(
    (key: string) => {
      const next = new Set(hidden)
      const added = (
        spelling.find((g) => g.key === key)?.parts.map((part) => part.key) ??
        ignores.get(key) ?? [key]
      ).filter((k) => !hidden.has(k))
      for (const k of added) next.add(k)
      setHidden(next)
      saveIgnored([...next])
      release([key])
      setStaged((s) => {
        const copy = new Set(s)
        copy.delete(key)
        return copy
      })
      reportUndo(t('musicReview.ignored'), () => {
        const { hidden: now, saveIgnored: save } = latestIgnored.current
        const back = new Set([...now].filter((k) => !added.includes(k)))
        setHidden(back)
        save([...back])
      })
    },
    [hidden, saveIgnored, spelling, ignores, release, reportUndo, t, latestIgnored],
  )

  const removals = useMemo<ReviewRemoval[]>(
    () =>
      dupGroups
        .filter((g) => staged.has(g.key))
        .flatMap((g) => {
          const keepId = choice(g.key) as string
          const keep = byId.get(keepId)
          if (!g.ids.includes(keepId)) return []
          return g.ids.flatMap((removeId) => {
            const removed = byId.get(removeId)
            if (removeId === keepId || !removed || !keep) return []
            return [{ removeId, keepId, label: labelOf(removed), keepLabel: labelOf(keep) }]
          })
        }),
    [dupGroups, staged, choice, byId],
  )

  const fixes = useMemo(() => {
    const removing = new Set(removals.map((r) => r.removeId))
    const fills = incomplete
      .filter((f) => staged.has(incompleteKey(f.id)) && !removing.has(f.id))
      .flatMap((f) =>
        f.fields.flatMap(({ field }): ReviewFix[] => {
          const to = fillValue(f.id, field).trim()
          return to ? [{ id: f.id, field, from: '', to }] : []
        }),
      )
    return [
      ...planFixes(
        entries.filter((e) => !removing.has(e.id)),
        spelling
          .filter((g) => staged.has(g.key))
          .flatMap((g) => g.parts.map((group) => ({ group, to: choice(g.key) as string }))),
        genreSeparator,
      ),
      ...fills,
    ]
  }, [entries, removals, spelling, staged, choice, incomplete, fillValue, genreSeparator])

  const affected = useCallback(
    (key: string) => {
      const group = spelling.find((g) => g.key === key)
      const to = choice(key)
      if (!group || to === null) return []
      return planFixes(
        entries,
        group.parts.map((part) => ({ group: part, to })),
        genreSeparator,
      ).map((fix) => ({ ...fix, title: byId.get(fix.id)?.title ?? '' }))
    },
    [spelling, choice, entries, byId, genreSeparator],
  )

  const repairs = useMemo(
    () => repairsOf(damage, staged, (key) => choices[key] ?? null),
    [damage, staged, choices],
  )

  const summary = useMemo(
    () => ({
      ...summarizeFixes(fixes),
      duplicates: removals.length,
      damage: summarizeDamage(repairs),
    }),
    [fixes, removals, repairs],
  )

  const planned = useMemo(() => {
    const repairing = new Set(repairs.map((r) => r.id))
    return {
      fixes: fixes.map((fix) => ({ ...fix, title: byId.get(fix.id)?.title ?? '' })),
      removals,
      repairs: damage.filter((f) => repairing.has(f.id)),
    }
  }, [fixes, removals, repairs, damage, byId])

  const fill = useCallback(async (total: number) => {
    setProgress({ done: total, total })
    setPhase(null)
    if (!prefersReducedMotion()) await new Promise((resolve) => setTimeout(resolve, FILL_MS))
  }, [])

  const apply = useCallback(async () => {
    if (running.current) return
    running.current = true
    cancelled.current = false
    setStatus('applying')
    const before = pendingCount(allSpelling, allDuplicates, hidden)
    const writes = new Set(fixes.map((f) => f.id)).size
    const total = writes + repairs.length + removals.length
    setProgress({ done: 0, total })
    // Written before Music says which entry each file has, the file would change and its entry
    // would not. Stopped or closed here, nothing has been touched and the tray stays as it was;
    // the same when Music could not be asked, which the user had not been told on confirming, or
    // when a conversion started meanwhile and is writing these files.
    if (firstLoad.current) {
      setPhase({ name: 'checking-music', waiting: true })
      const stopped = await Promise.race([
        firstLoad.current.then((consulted) => consulted === false || isBusy?.() === true),
        new Promise<boolean>((resolve) => {
          stopWaiting.current = () => resolve(true)
        }),
      ])
      stopWaiting.current = null
      if (stopped) {
        setProgress(null)
        setPhase(null)
        running.current = false
        setStatus('ready')
        return
      }
    }
    setPhase(
      writes || repairs.length
        ? { name: 'writing', current: 1, total: writes + repairs.length }
        : { name: 'duplicates', current: 1, total: removals.length },
    )
    const off = source.onProgress((p) => {
      setProgress({ done: p.done, total })
      setPhase({ name: 'writing', current: p.current, total: p.total })
    })
    try {
      let outcomes: ReviewOutcome[] = []
      let applyError: string | undefined
      if (fixes.length)
        try {
          outcomes = await source.applyFixes(fixes)
        } catch (error) {
          applyError = error instanceof Error ? error.message : String(error)
        }
      const updates = libraryUpdatesOf(outcomes, 'apply')
      const reviewAsks = updates.length
        ? await window.api.tagSyncPrograms(updates.map((u) => u.path)).catch((): CueProgram[] => [])
        : []
      let damageOutcomes: DamageOutcome[] = []
      if (applyError === undefined && repairs.length && source.repairDamage) {
        setPhase({ name: 'writing', current: writes + 1, total: writes + repairs.length })
        damageOutcomes = await source
          .repairDamage(repairs, reviewAsks)
          .catch(() => repairs.map(({ id }): DamageOutcome => ({ id, state: 'failed' })))
        setProgress({ done: writes + repairs.length, total })
      }
      let librariesPhase = false
      let removal: ReviewRemovalRun = {
        removed: [],
        replaced: [],
        librariesUntouched: false,
        replaceFailed: false,
      }
      if (applyError === undefined && removals.length)
        removal = await source.removeCopies(removals, {
          isCancelled: () => cancelled.current,
          onStep: (current) => setPhase({ name: 'duplicates', current, total: removals.length }),
          onDone: (done) => setProgress({ done: writes + repairs.length + done, total }),
          onLibraries: () => {
            librariesPhase = true
            setPhase({ name: 'libraries' })
          },
          onCheckingMusic: () => setPhase({ name: 'checking-music' }),
        })
      const { removed, replaced } = removal
      if (
        replaced.some((r) =>
          LIBRARY_PROGRAMS.some((p) => r[p] === 'repointed' || r[p] === 'replaced'),
        )
      )
        onLibrariesRepointed?.()
      if (updates.length && !librariesPhase) setPhase({ name: 'libraries' })
      let librarySync: ReviewRun['librarySync'] = removal.replaceFailed ? 'failed' : 'none'
      let tagSync: LibraryTagSyncReport | undefined
      if (updates.length) {
        const queued = reviewAsks.filter((p) => p === 'serato' || p === 'virtualdj')
        if (queued.length) await askToApply(queued).catch(() => {})
        const synced = await window.api.syncLibraryTags(updates).then(
          (report) => {
            tagSync = report
            return 'ok' as const
          },
          () => 'failed' as const,
        )
        if (librarySync !== 'failed') librarySync = synced
      }
      const repairedGenres = damageOutcomes.flatMap((o): LibraryTagUpdate[] => {
        const repair = repairs.find((r) => r.id === o.id)?.repair
        return o.state === 'repaired' && repair?.target === 'genre'
          ? [
              {
                path: repair.path,
                fields: {
                  genre: { from: byId.get(repair.path)?.genre ?? repair.from, to: repair.to },
                },
              },
            ]
          : []
      })
      const changedFiles = [...tagUpdatesOf(outcomes, 'apply'), ...repairedGenres]
      const trashed = replaced.filter((r) => r.fileTrashed).map((r) => r.from)
      if (changedFiles.length || trashed.length) source.settle?.(changedFiles, trashed)
      if (changedFiles.length) onFilesChanged(changedFiles)
      setPhase({ name: 'verifying' })
      const next = await load().catch(() => null)
      const rescanned = repairs.length ? await scanDamage() : null
      setStaged(new Set())
      setChoices({})
      frozen.current.clear()
      setLastRun({
        outcomes,
        removed,
        replaced,
        ...(removal.librariesUntouched ? { librariesUntouched: true } : {}),
        before,
        after: next
          ? pendingCount(...groupsOf(next, genreSeparator, audioPairs, hidden), hidden)
          : null,
        librarySync,
        ...(tagSync ? { tagSync } : {}),
        ...(applyError === undefined ? {} : { applyError }),
        ...(damageOutcomes.length ? { damage: settleDamage(damageOutcomes, rescanned ?? []) } : {}),
      })
      if (!cancelled.current) await fill(total)
    } finally {
      off()
      setProgress(null)
      setPhase(null)
      running.current = false
      setStatus('done')
    }
  }, [
    allSpelling,
    allDuplicates,
    audioPairs,
    hidden,
    fixes,
    removals,
    repairs,
    byId,
    load,
    scanDamage,
    onFilesChanged,
    onLibrariesRepointed,
    fill,
    source,
    genreSeparator,
    isBusy,
  ])

  const cancel = useCallback(() => {
    if (stopWaiting.current) {
      stopWaiting.current()
      return
    }
    cancelled.current = true
    source.cancel()
  }, [source])

  const undo = useCallback(async () => {
    if (running.current || !lastRun) return
    running.current = true
    setUndoing(true)
    setStatus('applying')
    const backedUp = (lastRun.damage ?? []).filter((d) => d.backupId && d.id.startsWith('genre-'))
    const total = lastRun.outcomes.length + backedUp.length
    setProgress({ done: 0, total })
    setPhase({ name: 'restoring', current: 1, total })
    try {
      const restored: ReviewOutcome[] = []
      const reverted: ReviewOutcome[] = []
      const failed: ReviewOutcome[] = []
      for (const [i, o] of lastRun.outcomes.entries()) {
        setPhase({ name: 'restoring', current: i + 1, total })
        setProgress({ done: i, total })
        if (o.file === 'written' && !o.backupId) {
          failed.push(o)
          continue
        }
        // A field goes back in the libraries only once whatever it followed went back: Music
        // when Music took it, else the file restored. A 'mismatch' or 'missing' left Music as
        // it was, and the libraries stay with it. Music goes first: it rewrites the file as
        // it sets the value back, so the backup restored after it is what stays on disk.
        const music = [...o.music]
        const back: ReviewWriteField[] = []
        for (const [i, f] of o.fixes.entries()) {
          if (o.music[i] !== 'set') {
            if (o.backupId && o.written.includes(f.field)) back.push(f.field)
            continue
          }
          const answer = await source.revertMusic(o, f).catch(() => 'failed' as const)
          if (answer !== 'set' && answer !== 'held') continue
          music[i] = 'none'
          back.push(f.field)
        }
        if (o.backupId) {
          try {
            await window.api.trashRestore(o.backupId, 'undo')
            restored.push(o)
          } catch {
            failed.push({ ...o, music })
            continue
          }
        }
        reverted.push({ ...o, music: o.music.map(() => 'none'), written: back })
        // The file is back already: a retry only owes Music the fields it refused.
        if (music.includes('set'))
          failed.push({ ...o, music, backupId: undefined, file: 'unchanged' })
      }
      const damageLeft: DamageOutcome[] = []
      for (const [i, d] of backedUp.entries()) {
        const at = lastRun.outcomes.length + i
        setPhase({ name: 'restoring', current: at + 1, total })
        setProgress({ done: at, total })
        await window.api.trashRestore(d.backupId as string, 'undo').catch(() => {
          damageLeft.push(d)
        })
      }
      const updates = [...(lastRun.libraryUndo ?? []), ...libraryUpdatesOf(reverted, 'undo')]
      let librarySync: ReviewRun['librarySync'] = 'none'
      let tagSync: LibraryTagSyncReport | undefined
      if (updates.length) setPhase({ name: 'libraries' })
      if (updates.length)
        librarySync = await window.api.syncLibraryTags(updates).then(
          (report) => {
            tagSync = report
            return 'ok' as const
          },
          () => 'failed' as const,
        )
      const back = [
        ...tagUpdatesOf(restored, 'undo'),
        ...backedUp
          .filter((d) => d.id.startsWith('genre-') && !damageLeft.includes(d))
          .map((d): LibraryTagUpdate => ({ path: d.id.slice(d.id.indexOf('\0') + 1), fields: {} })),
      ]
      if (back.length) source.settle?.(back, [])
      if (back.length) onFilesChanged(back)
      setPhase({ name: 'verifying' })
      await load().catch(() => null)
      if (backedUp.length) await scanDamage()
      const libraryLeft =
        librarySync === 'failed' ||
        Object.values(tagSync ?? {}).some((s) => s.outcome === 'failed' || s.outcome === 'open')
      setLastRun(
        failed.length === 0 && damageLeft.length === 0 && !libraryLeft
          ? null
          : {
              // Built afresh: the apply's own flags (a stopped run, a refused batch) are not
              // what the undo did.
              outcomes: failed,
              removed: [],
              replaced: [],
              before: lastRun.before,
              after: lastRun.after,
              librarySync,
              tagSync,
              undoFailures: failed.length + damageLeft.length,
              libraryUndo: libraryLeft ? updates : [],
              ...(damageLeft.length ? { damage: damageLeft } : {}),
            },
      )
      await fill(total)
    } finally {
      setProgress(null)
      setPhase(null)
      setUndoing(false)
      running.current = false
      setStatus('ready')
    }
  }, [lastRun, load, scanDamage, onFilesChanged, fill, source])

  // Stable between renders because the provider keeps it in state: a fresh object each
  // render would set that state again and never settle.
  return useMemo(
    () => ({
      kind: source.kind,
      status,
      filter,
      setFilter,
      spelling,
      duplicates,
      damage,
      damageLoading,
      damageUnread,
      incomplete,
      fillValue,
      setFillValue,
      stageProposals,
      choice,
      choose,
      staged,
      toggleStaged,
      ignore,
      summary,
      planned,
      progress,
      phase,
      undoing,
      apply,
      cancel,
      undo,
      lastRun,
      libraries,
      affected,
      reviewed: entries.length,
      skipped: loaded.skipped,
      musicConsulted: loaded.musicConsulted,
      musicPending,
      inMusic,
      facts,
    }),
    [
      source.kind,
      status,
      filter,
      spelling,
      duplicates,
      damage,
      damageLoading,
      damageUnread,
      incomplete,
      fillValue,
      setFillValue,
      stageProposals,
      choice,
      choose,
      staged,
      toggleStaged,
      ignore,
      summary,
      planned,
      progress,
      phase,
      undoing,
      apply,
      cancel,
      undo,
      lastRun,
      libraries,
      affected,
      entries.length,
      loaded,
      musicPending,
      inMusic,
      facts,
    ],
  )
}
