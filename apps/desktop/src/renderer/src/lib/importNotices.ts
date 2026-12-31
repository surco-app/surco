import type { ActionLineStore, LineAction } from './actionLine'
import type { AppStore } from './appStore'
import { pushToast } from './toastQueue'

type ImportPart = 'no-audio-found' | 'duplicates-skipped' | 'not-audio-skipped' | 'review'

export interface ImportLine {
  // What was said of an earlier import has nothing to do with this one.
  start: () => void
  say: (part: ImportPart, text: string, action?: LineAction) => void
}

// The line holds one message and one import may have several things to say, so they share it. A
// folder walk tells the same thing again for each folder, with the count so far, and that part is
// said again in its place.
export function createImportLine(line: ActionLineStore): ImportLine {
  let parts = new Map<ImportPart, string>()
  let action: LineAction | undefined
  let standing = false
  const start = (): void => {
    parts = new Map()
    action = undefined
  }
  return {
    start,
    say: (part, text, next) => {
      if (!standing) start()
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

// Keyed, since a folder walk closes one count per folder: a crate on a network share would stack
// hundreds of cards.
export function pushMetaReadFailed(store: AppStore, message: string): void {
  pushToast(store, {
    key: 'meta-read-failed',
    tone: 'neutral',
    message,
    duration: 4000,
    testid: 'app-notice',
  })
}
