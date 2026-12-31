import type { ActionLineStore, LineAction } from './actionLine'

type ImportPart = 'no-audio-found' | 'duplicates-skipped' | 'not-audio-skipped' | 'review'

export interface ImportLine {
  // What was said of an earlier import has nothing to do with this one.
  start: () => void
  say: (part: ImportPart, text: string, action?: LineAction) => void
  // Files whose tags could not be read. A folder walk closes one count per folder, so they are
  // told added up, in place of the Activity row told before, whose id `tell` gives.
  unread: (count: number, tell: (total: number, replaces?: string) => string) => void
}

// The line holds one message and one import may have several things to say, so they share it. A
// folder walk tells the same thing again for each folder, with the count so far, and that part is
// said again in its place.
export function createImportLine(line: ActionLineStore): ImportLine {
  let parts = new Map<ImportPart, string>()
  let action: LineAction | undefined
  let standing = false
  let unread: { total: number; row?: string } = { total: 0 }
  const clear = (): void => {
    parts = new Map()
    action = undefined
  }
  return {
    start: () => {
      clear()
      unread = { total: 0 }
    },
    unread: (count, tell) => {
      const total = unread.total + count
      unread = { total, row: tell(total, unread.row) }
    },
    say: (part, text, next) => {
      if (!standing) clear()
      parts.set(part, text)
      action = next ?? action
      line.say({
        text: [...parts.values()].join(' · '),
        tone: 'plain',
        action,
        testid: 'import-notice',
        onGone: () => {
          standing = false
        },
      })
      standing = true
    },
  }
}
