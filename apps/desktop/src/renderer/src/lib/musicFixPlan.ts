import { DEFAULT_SEPARATOR } from '../../../shared/csv'
import type {
  MusicReviewField,
  ReviewEntry,
  ReviewFix,
  ReviewWriteField,
} from '../../../shared/types'
import { replaceSpelling, type SpellingGroup } from './musicSpelling'

export interface GroupChoice {
  group: SpellingGroup
  to: string
}

export function planFixes(
  entries: ReviewEntry[],
  choices: GroupChoice[],
  genreSeparator: string = DEFAULT_SEPARATOR,
): ReviewFix[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  const next = new Map<string, { id: string; field: MusicReviewField; value: string }>()
  for (const { group, to } of choices) {
    for (const variant of group.variants) {
      if (variant.value === to) continue
      for (const id of variant.ids) {
        const entry = byId.get(id)
        if (!entry) continue
        const key = `${id}|${group.field}`
        // Several choices can touch one credit; each must build on the previous result.
        const before = next.get(key)?.value ?? entry[group.field]
        const after = replaceSpelling(group.field, before, variant.value, to, genreSeparator)
        next.set(key, { id, field: group.field, value: after })
      }
    }
  }
  const fixes: ReviewFix[] = []
  for (const { id, field, value } of next.values()) {
    const from = (byId.get(id) as ReviewEntry)[field]
    if (from !== value) fixes.push({ id, field, from, to: value })
  }
  return fixes
}

export function summarizeFixes(fixes: ReviewFix[]): {
  tracks: number
  byField: Partial<Record<ReviewWriteField, number>>
} {
  const byField: Partial<Record<ReviewWriteField, number>> = {}
  for (const fix of fixes) byField[fix.field] = (byField[fix.field] ?? 0) + 1
  return { tracks: new Set(fixes.map((f) => f.id)).size, byField }
}
