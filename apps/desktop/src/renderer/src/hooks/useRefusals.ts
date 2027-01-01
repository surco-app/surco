import { useEffect } from 'react'
import type { DjProgram } from '../../../shared/djProgram'
import type { ActionLineStore } from '../lib/actionLine'
import { onEdits } from '../lib/editRefused'
import { LIBRARY_NAME } from '../lib/reviewLibraries'
import { SOURCE_PROGRAMS } from '../lib/sourcePrograms'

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

const KEYS = [...Object.keys(WHY), 'bad-name']
const keyOf = (program: DjProgram, reason: string): string => `refused:${program}:${reason}`

// What a program did not take of an edit, in the line until the DJ closes it or the program takes
// another.
export function useRefusals(line: ActionLineStore): void {
  useEffect(
    () =>
      onEdits({
        refused: (program, reason) => {
          const why =
            reason === 'write-unknown'
              ? `${SOURCE_PROGRAMS[program].edit?.messagePrefix ?? 'sources.edit.'}refused.writeUnknown`
              : reason === 'bad-name'
                ? BAD_NAME[program]
                : WHY[reason]
          line.fail({
            key: keyOf(program, reason),
            text: {
              key: 'queueNotice.notSaved',
              values: { program: LIBRARY_NAME[program] },
            },
            why: { key: why },
            testid: 'edit-refused',
          })
        },
        saved: (program) => {
          for (const reason of KEYS) line.settle(keyOf(program, reason))
        },
      }),
    [line],
  )
}
