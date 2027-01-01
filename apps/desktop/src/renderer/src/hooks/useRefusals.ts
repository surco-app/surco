import { useEffect } from 'react'
import type { DjProgram } from '../../../shared/djProgram'
import type { ActionLineStore } from '../lib/actionLine'
import { onEdits } from '../lib/editRefused'
import { LIBRARY_NAME } from '../lib/reviewLibraries'

const WHY = {
  // Also a library it read fine and has no place for the change.
  unreadable: 'queueNotice.why.cannotChange',
  'backup-failed': 'queueNotice.why.noBackup',
  'write-failed': 'queueNotice.why.asItWas',
  'read-only': 'queueNotice.why.readOnly',
  stale: 'queueNotice.why.staleList',
  'no-separator': 'queueNotice.why.noSeparator',
} as const

// Each program refuses other names.
const BAD_NAME: Record<DjProgram, string> = {
  rekordbox: 'queueNotice.why.badName',
  traktor: 'queueNotice.why.badName',
  engine: 'queueNotice.why.badNameEngine',
  serato: 'queueNotice.why.badNameSerato',
  virtualdj: 'queueNotice.why.badNameVirtualdj',
}

// Of the list that was edited and not of the library, which may take every other change.
const OF_ONE_LIST: ReadonlySet<string> = new Set(['bad-name', 'stale', 'no-separator'])

const keyOf = (program: DjProgram, reason: string, list = ''): string =>
  `refused:${program}:${reason}${OF_ONE_LIST.has(reason) ? `:${list}` : ''}`

// What a program did not take of an edit, in the line until the DJ closes it or the program takes
// another of the same list, or any other when it was the whole library that could not be written.
export function useRefusals(line: ActionLineStore): void {
  useEffect(
    () =>
      onEdits({
        refused: (program, reason, list, name) => {
          line.fail({
            key: keyOf(program, reason, list),
            text:
              name && OF_ONE_LIST.has(reason)
                ? {
                    key: 'queueNotice.listNotSaved',
                    values: { list: name, program: LIBRARY_NAME[program] },
                  }
                : {
                    key: 'queueNotice.notSaved',
                    values: { program: LIBRARY_NAME[program] },
                  },
            why: { key: reason === 'bad-name' ? BAD_NAME[program] : WHY[reason] },
            testid: 'edit-refused',
          })
        },
        saved: (program, list) => {
          for (const reason of [...Object.keys(WHY), 'bad-name'])
            line.settle(keyOf(program, reason, list))
        },
      }),
    [line],
  )
}
