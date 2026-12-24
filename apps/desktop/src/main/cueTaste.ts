import { randomUUID } from 'node:crypto'
import log from 'electron-log/main'
import { autoCue, type TasteTrack, type TunedTaste } from '../shared/autoCue'
import { fingerprintOf, roundedCandidates } from '../shared/autoCue/tasteTracks'
import type { CueProfile } from '../shared/cueProfile'
import { diagnoseLearnFlow, learnFlow } from '../shared/learnFlow'
import { sameRefusalTrack } from '../shared/proposalRefusals'
import type { CollectionMarks } from './rekordboxLearnFlow'
import type { QueueStore } from './rekordboxQueue'

export const RELEARN_EVERY = 10
export const RELEARN_AFTER_CORRECTIONS = 3
export const SHARE_AFTER_MS = 60_000
export const MAX_EDITS = 300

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
  forget: (track: string) => void
}

interface Saved {
  profile: CueProfile | null
  edits: TasteTrack[]
  sinceLearn: number
  corrections?: number
  othersSeen?: number
  machine?: string
}

// The taste is opened as the app starts, and the next save writes the whole file again: one the
// system will not hand over or that no longer parses is kept next to it, for a person to mend,
// and Surco learns again from the collection.
function open(store: QueueStore): { saved: Saved; kept: boolean } {
  const empty: Saved = { profile: null, edits: [], sinceLearn: 0 }
  try {
    const text = store.read()
    if (!text) return { saved: empty, kept: true }
    const saved = { ...empty, ...(JSON.parse(text) as Saved) }
    return {
      saved: {
        ...saved,
        edits: saved.edits.map((e) => ({
          ...e,
          key: fingerprintOf(e.candidates),
          candidates: roundedCandidates(e.candidates),
        })),
      },
      kept: true,
    }
  } catch (err) {
    log.warn(`cue taste unreadable, set aside as .unreadable: ${String(err)}`)
    try {
      store.setAside()
      return { saved: empty, kept: true }
    } catch (aside) {
      // Whatever held the file from being read holds it from being moved too, an antivirus or a
      // sync client for a moment as likely as not: nothing is written over it this session.
      log.warn(`cue taste could not be set aside, not saved this session: ${String(aside)}`)
      return { saved: empty, kept: false }
    }
  }
}

const sameDrops = (a: number[], b: number[]) =>
  new Set(a).size === new Set(b).size && a.every((d) => b.includes(d))

// The key follows the candidates, which a new analysis or a grid moved by hand changes: the
// track's own name tells it, and only lessons saved before they carried one go by key.
const sameTrack = (a: TasteTrack, b: TasteTrack) =>
  a.track !== undefined && b.track !== undefined
    ? sameRefusalTrack(a.track, b.track)
    : a.key === b.key

// What each track teaches: an edit wins over rekordbox's reading of the same track, another
// Mac's first and this Mac's over it, unless rekordbox changed the track's drops after the edit
// was saved. Without both dates the edit wins, as edits from before they were dated did.
export function lessonsToLearn(
  collection: TasteTrack[],
  others: TasteTrack[],
  own: TasteTrack[],
): TasteTrack[] {
  const edits: TasteTrack[] = []
  for (const edit of [...others, ...own]) {
    const at = edits.findIndex((e) => sameTrack(e, edit))
    if (at < 0) edits.push(edit)
    else edits[at] = edit
  }
  const lessons = [...collection]
  for (const edit of edits) {
    const at = collection.findIndex((t) => sameTrack(t, edit))
    if (at < 0) {
      lessons.push(edit)
      continue
    }
    const read = collection[at]
    const newer =
      Date.parse(read.changedAt ?? '') > Date.parse(edit.savedAt ?? '') &&
      !sameDrops(read.drops, edit.drops)
    if (!newer) lessons[at] = edit
  }
  return lessons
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

export function createCueTaste(store: QueueStore, deps: CueTasteDeps): CueTaste {
  const opened = open(store)
  let saved = opened.saved
  const machine = saved.machine ?? (deps.newId ?? randomUUID)()
  saved = { ...saved, machine }
  let learning: Promise<CueProfile> | null = null
  let asked = false
  let hurry = (): void => {}
  const save = () => {
    if (opened.kept) store.write(JSON.stringify({ version: 1, ...saved }))
  }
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
        ...saved.edits.filter((e) => !sameTrack(e, track)),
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
    forget(track) {
      const edits = saved.edits.filter(
        (e) => e.track === undefined || !sameRefusalTrack(e.track, track),
      )
      if (edits.length === saved.edits.length) return
      saved = { ...saved, edits }
      save()
      shareSoon()
    },
    learn,
    flush,
  }
}
