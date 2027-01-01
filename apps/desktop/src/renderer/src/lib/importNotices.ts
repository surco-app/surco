import type { ActionLineStore, LineAction, LineMessage } from './actionLine'

type ImportPart = 'duplicates-skipped' | 'not-audio-skipped' | 'review'

export interface ImportLine {
  // What was said of an earlier import has nothing to do with this one. That nothing was audio is
  // a warning, which would stand over the files that come in now, so it goes.
  start: () => void
  say: (part: ImportPart, text: string, action?: LineAction) => void
  // Nothing brought in was audio, so how many were left out says it twice. With no text it was
  // said where the DJ is looking, and the count alone is taken back.
  noAudio: (text?: string) => void
  // Files whose tags could not be read. A folder walk closes one count per folder, so they are
  // told together, in place of the Activity row told before, whose id `tell` gives.
  unread: (names: string[], tell: (names: string[], replaces?: string) => string) => void
}

// The line holds one message and one import may have several things to say, so they share it. A
// folder walk tells the same thing again for each folder, with the count so far, and that part is
// said again in its place.
export function createImportLine(line: ActionLineStore): ImportLine {
  let parts = new Map<ImportPart, string>()
  let action: LineAction | undefined
  let standing = false
  let takeBack = (): void => {}
  let takeNoAudioBack = (): void => {}
  let unread: { names: string[]; row?: string } = { names: [] }
  const clear = (): void => {
    parts = new Map()
    action = undefined
  }
  const show = (text: string, tone: LineMessage['tone']): void => {
    takeBack = line.say({
      text,
      tone,
      action,
      testid: 'import-notice',
      onGone: () => {
        standing = false
      },
    })
    standing = true
  }
  return {
    start: () => {
      takeNoAudioBack()
      clear()
      unread = { names: [] }
    },
    unread: (more, tell) => {
      const names = [...unread.names, ...more]
      unread = { names, row: tell(names, unread.row) }
    },
    say: (part, text, next) => {
      if (!standing) clear()
      parts.set(part, text)
      action = next ?? action
      show([...parts.values()].join(' · '), 'plain')
    },
    noAudio: (text) => {
      if (parts.has('not-audio-skipped')) takeBack()
      clear()
      if (!text) return
      show(text, 'warn')
      takeNoAudioBack = takeBack
    },
  }
}
