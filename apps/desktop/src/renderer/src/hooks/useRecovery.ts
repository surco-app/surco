import { useCallback, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { DjProgram } from '../../../shared/djProgram'
import type { ActionLineStore } from '../lib/actionLine'
import { onUnknown } from '../lib/editRefused'
import { isTypingTarget } from '../lib/keymap'
import { type RecoveryAbout, recoveryText } from '../lib/recovery'
import { LIBRARY_NAME } from '../lib/reviewLibraries'

const keyOf = (program: DjProgram): string => `write-unknown:${program}`

// A section at full window is modal too, but windows open over it.
const OTHER_WINDOW = '[aria-modal="true"]:not([data-shortcut-scope="editor"])'

const busyElsewhere = (): boolean =>
  isTypingTarget(document.activeElement as HTMLElement | null) ||
  document.querySelector(OTHER_WINDOW) !== null

// A library left neither saved nor undone: its steps open by themselves once, unless the DJ is
// typing or in another window, and the line keeps the way back to them while its queue is on
// hold. `held` are the programs on hold now. Returns what opens the steps from the pill.
export function useRecovery(
  line: ActionLineStore,
  open: (program: DjProgram, about: RecoveryAbout) => void,
  held: DjProgram[],
): (program: DjProgram) => void {
  const { t: tr } = useTranslation()
  const told = useRef(new Map<DjProgram, RecoveryAbout>())
  const see = useCallback(
    (program: DjProgram) => open(program, told.current.get(program) ?? 'library'),
    [open],
  )
  useEffect(
    () =>
      onUnknown((program, { about, asked, text, why }) => {
        const before = told.current.get(program)
        // On hold, the queue answers it again each time the program closes, with nothing tried.
        if (before && about === 'library' && !asked) return
        const now = before === 'lists' ? before : about
        told.current.set(program, now)
        line.fail({
          key: keyOf(program),
          text: text ?? { key: 'queueNotice.notSaved', values: { program: LIBRARY_NAME[program] } },
          why: why ?? { key: 'recovery.mayHaveChanged' },
          whole: recoveryText(tr, program, now),
          action: { label: { key: 'recovery.see' }, run: () => see(program) },
          testid: 'write-unknown',
        })
        if ((!before || asked) && !busyElsewhere()) see(program)
      }),
    [line, see, tr],
  )
  const was = useRef(held)
  useEffect(() => {
    for (const program of was.current)
      if (!held.includes(program)) {
        told.current.delete(program)
        line.settle(keyOf(program))
      }
    was.current = held
  }, [held, line])
  return see
}
