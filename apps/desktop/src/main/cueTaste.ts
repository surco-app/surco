import { randomUUID } from 'node:crypto'
import log from 'electron-log/main'
import { autoCue, type TasteTrack, type TunedTaste } from '../shared/autoCue'
import { fingerprintOf, roundedCandidates } from '../shared/autoCue/tasteTracks'
import type { CueProfile } from '../shared/cueProfile'
import { diagnoseLearnFlow, learnFlow } from '../shared/learnFlow'
import type { ProposalRefusal } from '../shared/proposalRefusals'
import type { CollectionMarks } from './rekordboxLearnFlow'
import type { QueueStore } from './rekordboxQueue'

export const RELEARN_EVERY = 10
export const RELEARN_AFTER_CORRECTIONS = 3
export const SHARE_AFTER_MS = 60_000
export const MAX_EDITS = 300
export const MAX_REFUSALS = 2000

export interface SharedEdits {
  write: (machine: string, edits: TasteTrack[]) => void
  readOthers: (machine: string) => TasteTrack[]
}

export interface CueTasteDeps {
  readCollection: (rest: () => Promise<void>) => Promise<CollectionMarks | null>
  whenIdle?: () => Promise<void>
  tune: (tracks: TasteTrack[]) => Promise<TunedTaste | null>
  shared?: SharedEdits
  marked?: () => number | Promise<number>
  newId?: () => string
  now?: () => Date
  onLearned?: (profile: CueProfile) => void
}

export interface CueTaste {
  profile: () => CueProfile | null
  edits: () => { count: number; sinceLearn: number; corrected: number }
  record: (track: TasteTrack, learnNow: boolean) => void
  learn: () => Promise<CueProfile>
  refresh: (learnNow: boolean) => Promise<void>
  flush: () => void
  refusals: () => ProposalRefusal[]
  refuse: (r: ProposalRefusal) => void
  forgetRefusals: (rs: ProposalRefusal[]) => void
  forget: (key: string) => void
}

interface Saved {
  profile: CueProfile | null
  edits: TasteTrack[]
  sinceLearn: number
  corrections?: number
  othersSeen?: number
  machine?: string
  refused?: ProposalRefusal[]
}

function isRefusal(r: unknown): r is ProposalRefusal {
  const x = r as Partial<ProposalRefusal> | null
  return typeof x?.track === 'string' && Number.isFinite(x.ms)
}

const sameRefusal = (a: ProposalRefusal, b: ProposalRefusal) => a.track === b.track && a.ms === b.ms

function parse(text: string | null): Saved {
  const empty: Saved = { profile: null, edits: [], sinceLearn: 0 }
  if (!text) return empty
  try {
    const saved = { ...empty, ...(JSON.parse(text) as Saved) }
    return {
      ...saved,
      edits: saved.edits.map((e) => ({
        ...e,
        key: fingerprintOf(e.candidates),
        candidates: roundedCandidates(e.candidates),
      })),
      refused: Array.isArray(saved.refused) ? saved.refused.filter(isRefusal) : [],
    }
  } catch (err) {
    log.warn(`cue taste unreadable, starting empty: ${String(err)}`)
    return empty
  }
}

const sameDrops = (a: number[], b: number[]) =>
  new Set(a).size === new Set(b).size && a.every((d) => b.includes(d))

// What each track teaches: an edit wins over rekordbox's reading of the same track, another
// Mac's first and this Mac's over it, unless rekordbox changed the track's drops after the edit
// was saved. Without both dates the edit wins, as edits from before they were dated did.
export function lessonsToLearn(
  collection: TasteTrack[],
  others: TasteTrack[],
  own: TasteTrack[],
): TasteTrack[] {
  const edits = new Map([...others, ...own].map((t) => [t.key, t]))
  const byKey = new Map(collection.map((t) => [t.key, t]))
  for (const edit of edits.values()) {
    const read = byKey.get(edit.key)
    const newer =
      !!read &&
      Date.parse(read.changedAt ?? '') > Date.parse(edit.savedAt ?? '') &&
      !sameDrops(read.drops, edit.drops)
    if (!newer) byKey.set(edit.key, edit)
  }
  return [...byKey.values()]
}

function flowFacts(collection: CollectionMarks) {
  const learned = learnFlow(collection.learn)
  if (!learned) return { flow: null, coverage: null, paired: null, start: null }
  const d = diagnoseLearnFlow(collection.learn)
  return {
    flow: learned.flow,
    coverage: learned.coverage,
    paired: d.countdownPaired,
    start: d.start,
  }
}

export function createCueTaste(
  store: Pick<QueueStore, 'read' | 'write'>,
  deps: CueTasteDeps,
): CueTaste {
  let saved = parse(store.read())
  const machine = saved.machine ?? (deps.newId ?? randomUUID)()
  saved = { ...saved, machine }
  let learning: Promise<CueProfile> | null = null
  let asked = false
  let hurry = (): void => {}
  const save = () => store.write(JSON.stringify({ version: 1, ...saved }))
  const now = deps.now ?? (() => new Date())

  const othersEdits = (): TasteTrack[] => {
    try {
      return deps.shared?.readOthers(machine) ?? []
    } catch (err) {
      log.warn(`cue taste: other Macs' edits unreadable, learning without them: ${String(err)}`)
      return []
    }
  }

  const markedCount = async (): Promise<number> => {
    try {
      return (await deps.marked?.()) ?? 0
    } catch (err) {
      log.warn(`cue taste: could not count the marked tracks: ${String(err)}`)
      return 0
    }
  }

  let shareTimer: ReturnType<typeof setTimeout> | null = null

  const shareEdits = (): void => {
    try {
      deps.shared?.write(machine, saved.edits)
    } catch (err) {
      log.warn(`cue taste: edits not shared with other Macs: ${String(err)}`)
    }
  }

  const shareSoon = (): void => {
    if (shareTimer) clearTimeout(shareTimer)
    shareTimer = setTimeout(() => {
      shareTimer = null
      shareEdits()
    }, SHARE_AFTER_MS)
    shareTimer.unref?.()
  }

  const flush = (): void => {
    if (!shareTimer) return
    clearTimeout(shareTimer)
    shareTimer = null
    shareEdits()
  }

  const rest = (): Promise<void> => {
    const idle = deps.whenIdle
    if (asked || !idle) return Promise.resolve()
    return Promise.race([
      idle(),
      new Promise<void>((resolve) => {
        hurry = resolve
      }),
    ])
  }

  const run = async (): Promise<CueProfile> => {
    await rest()
    saved = { ...saved, sinceLearn: 0, corrections: 0 }
    const collection = (await deps.readCollection(rest)) ?? { learn: [], taste: [] }
    await rest()
    const others = othersEdits()
    saved = { ...saved, othersSeen: others.length }
    const tuned = autoCue.canLearn
      ? await deps.tune(lessonsToLearn(collection.taste, others, saved.edits))
      : { taste: saved.profile?.taste ?? null, check: saved.profile?.check ?? null }
    const profile: CueProfile = {
      learnedAt: now().toISOString(),
      sources: { rekordbox: collection.learn.length, edits: saved.edits.length },
      taste: tuned?.taste ?? null,
      check: tuned?.check ?? null,
      ...flowFacts(collection),
    }
    saved = { ...saved, profile }
    save()
    deps.onLearned?.(profile)
    return profile
  }

  const learnWhenIdle = (): Promise<CueProfile> => {
    learning ??= run().finally(() => {
      learning = null
      asked = false
    })
    return learning
  }

  const learn = (): Promise<CueProfile> => {
    asked = true
    hurry()
    return learnWhenIdle()
  }

  const learnInBackground = (): void => {
    learnWhenIdle().catch((err) =>
      log.warn(`cue taste: learning from edits failed: ${String(err)}`),
    )
  }

  return {
    profile: () => saved.profile,
    edits: () => ({
      count: saved.edits.length,
      sinceLearn: saved.sinceLearn,
      corrected: saved.edits.filter((e) => e.outcome === 'corrected' || e.outcome === 'manual')
        .length,
    }),
    record(track, learnNow) {
      const edits = [
        ...saved.edits.filter((e) => e.key !== track.key),
        { ...track, savedAt: now().toISOString() },
      ].slice(-MAX_EDITS)
      const corrected = track.outcome === 'corrected' || track.outcome === 'manual'
      saved = {
        ...saved,
        edits,
        sinceLearn: saved.sinceLearn + 1,
        corrections: (saved.corrections ?? 0) + (corrected ? 1 : 0),
      }
      save()
      shareSoon()
      const due =
        saved.sinceLearn >= RELEARN_EVERY || (saved.corrections ?? 0) >= RELEARN_AFTER_CORRECTIONS
      if (learnNow && due && !learning && autoCue.canLearn) learnInBackground()
    },
    async refresh(learnNow) {
      if (!learnNow || learning) return
      await rest()
      const count = othersEdits().length
      const othersChanged = count > 0 && count !== (saved.othersSeen ?? 0)
      const firstTime = !saved.profile && (saved.edits.length > 0 || (await markedCount()) > 0)
      if (othersChanged || firstTime) learnInBackground()
    },
    // Saving a track empty takes its lesson back without counting as one: the DJ taught nothing.
    forget(key) {
      const edits = saved.edits.filter((e) => e.key !== key)
      if (edits.length === saved.edits.length) return
      saved = { ...saved, edits }
      save()
      shareSoon()
    },
    learn,
    flush,
    refusals: () => saved.refused ?? [],
    // Refusals stay on this Mac: the ids they hash belong to this library, so another Mac's
    // track with the same id is not the one the DJ answered.
    refuse(r) {
      const refused = saved.refused ?? []
      if (refused.some((x) => sameRefusal(x, r))) return
      saved = { ...saved, refused: [...refused, r].slice(-MAX_REFUSALS) }
      save()
    },
    forgetRefusals(rs) {
      const refused = saved.refused ?? []
      const kept = refused.filter((x) => !rs.some((r) => sameRefusal(x, r)))
      if (kept.length === refused.length) return
      saved = { ...saved, refused: kept }
      save()
    },
  }
}
