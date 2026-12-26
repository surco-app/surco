import type { TagChange } from './types'

export const sameText = (a: string, b: string): boolean => a.normalize('NFC') === b.normalize('NFC')

// Whether a program still holds the name a review read. Most reads trim and some programs
// store the spaces a file carries, so the same name can reach here with them or without:
// only a real difference is one the DJ chose.
export const sameName = (held: string, read: string): boolean => sameText(held.trim(), read.trim())

// Already the new text. A change of nothing but how the accents are composed looks the same
// before and after, so there only the exact text counts.
export const saysNew = (held: string, { from, to }: TagChange): boolean =>
  held === to || (sameText(held, to) && !sameText(from, to))

// A name that is neither the one the review read nor the one it writes: the DJ's own, left
// alone and told in the done sheet.
export const keepsOwnName = (held: string, change: TagChange): boolean =>
  !sameName(held, change.from) && !saysNew(held, change)
