import type { TFunction } from 'i18next'

export type OutcomeTone = 'bad' | 'warn' | 'neutral'

// Something the last conversion of a track, or what was done to its files since, left to tell.
export interface TrackOutcome {
  // Of outcomes.<key>, what happened and why.
  key: string
  tone: OutcomeTone
  params?: Record<string, unknown>
  // The reason when it is only known as it happens, in place of the one its key has.
  detail?: string
  // What the failure said as it came, for a report.
  technical?: string
}

// Why the old copy of a replacement is still in Music.
export const OLD_COPY_LEFT = {
  error: 'removeOldCopyError',
  mismatch: 'removeOldCopyMismatch',
  carry: 'removeOldCopyCarry',
} as const

// A file of the track that was asked to go to the Trash and stayed.
export interface KeptFile {
  id: string
  path: string
  name: string
  held: 'listed' | 'music' | 'unverified'
}

export const TRASH_KEPT: Record<KeptFile['held'], string> = {
  listed: 'trashKeptListed',
  music: 'trashKeptMusic',
  unverified: 'trashKeptUnverified',
}

const WEIGHT: Record<OutcomeTone, number> = { bad: 0, warn: 1, neutral: 2 }

export function sortedOutcomes(outcomes: TrackOutcome[] | undefined): TrackOutcome[] {
  return (outcomes ?? []).toSorted((a, b) => WEIGHT[a.tone] - WEIGHT[b.tone])
}

export function worstOutcome(outcomes: TrackOutcome[] | undefined): TrackOutcome | undefined {
  return sortedOutcomes(outcomes)[0]
}

export function flagsRow(outcomes: TrackOutcome[] | undefined): boolean {
  return (outcomes ?? []).some((o) => o.tone !== 'neutral')
}

export function withoutOutcomes(
  outcomes: TrackOutcome[] | undefined,
  keys: readonly string[],
): TrackOutcome[] | undefined {
  const left = outcomes?.filter((o) => !keys.includes(o.key))
  return left?.length ? left : undefined
}

export function noted(outcomes: TrackOutcome[] | undefined, outcome: TrackOutcome): TrackOutcome[] {
  return [...(withoutOutcomes(outcomes, [outcome.key]) ?? []), outcome]
}

const isOf = ({ params }: TrackOutcome, path: string): boolean =>
  typeof params?.path === 'string' && params.path.normalize('NFC') === path.normalize('NFC')

const STAYED = Object.values(TRASH_KEPT)

// That a file of the track stayed is over once it goes, and the track may have another.
export function withoutStayed(
  outcomes: TrackOutcome[] | undefined,
  path: string,
): TrackOutcome[] | undefined {
  const left = outcomes?.filter(
    (o) => ![...STAYED, 'originalKept'].includes(o.key) || !isOf(o, path),
  )
  return left?.length ? left : undefined
}

export const stayedNote = ({ held, name, path }: KeptFile): TrackOutcome => ({
  key: TRASH_KEPT[held],
  tone: 'warn',
  params: { name, path },
})

export const withStayed = (
  outcomes: TrackOutcome[] | undefined,
  file: KeptFile,
): TrackOutcome[] => [
  ...(outcomes ?? []).filter((o) => !STAYED.includes(o.key) || !isOf(o, file.path)),
  stayedNote(file),
]

export const outcomeWhat = ({ key, params }: TrackOutcome, tr: TFunction): string =>
  tr(`outcomes.${key}.what`, params)

export const outcomeWhy = ({ key, params, detail }: TrackOutcome, tr: TFunction): string =>
  detail ?? tr(`outcomes.${key}.why`, params)

export const outcomeText = (outcome: TrackOutcome, tr: TFunction): string =>
  `${outcomeWhat(outcome, tr)} · ${outcomeWhy(outcome, tr)}`

const joinedText = (outcomes: TrackOutcome[], tr: TFunction): string | undefined =>
  outcomes.length > 0 ? outcomes.map((o) => outcomeText(o, tr)).join(' · ') : undefined

// What marks the row, whole, for where the footer is not at hand.
export const flaggedText = (
  outcomes: TrackOutcome[] | undefined,
  tr: TFunction,
): string | undefined =>
  joinedText(
    sortedOutcomes(outcomes).filter((o) => o.tone !== 'neutral'),
    tr,
  )

// Neutral, but the file the DJ may take for replaced or removed is still in use.
const LISTED = ['libraryCopied', 'originalKept']

// What the row of a run in Activity gives of a track, as its own row may have left the list.
export const listedText = (
  outcomes: TrackOutcome[] | undefined,
  tr: TFunction,
): string | undefined =>
  joinedText(
    sortedOutcomes(outcomes).filter((o) => o.tone !== 'neutral' || LISTED.includes(o.key)),
    tr,
  )
