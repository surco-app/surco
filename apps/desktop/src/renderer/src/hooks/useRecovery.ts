import { useCallback, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { DjProgram } from '../../../shared/djProgram'
import { type Hold, unknownStores } from '../../../shared/recovery'
import type { ActionLineStore } from '../lib/actionLine'
import { onUnknown } from '../lib/editRefused'
import { isTypingTarget } from '../lib/keymap'
import { recoveryText } from '../lib/recovery'
import { LIBRARY_NAME } from '../lib/reviewLibraries'

const keyOf = (program: DjProgram): string => `write-unknown:${program}`

// A section at full window is modal too, but windows open over it.
const OTHER_WINDOW = '[aria-modal="true"]:not([data-shortcut-scope="editor"])'

const busyElsewhere = (): boolean =>
  isTypingTarget(document.activeElement as HTMLElement | null) ||
  document.querySelector(OTHER_WINDOW) !== null

// A library left neither saved nor undone: its steps open by themselves once, unless the DJ is
// typing or in another window, and the line keeps the way back to them while its queue is on
// hold. `held` is what each queue on hold says that broke, and the steps are never worked out from
// who told the failure. Returns what opens the steps from the pill.
export function useRecovery(
  line: ActionLineStore,
  open: (program: DjProgram, hold: Hold) => void,
  held: Partial<Record<DjProgram, Hold>>,
): (program: DjProgram) => void {
  const { t: tr } = useTranslation()
  const told = useRef(new Map<DjProgram, Hold>())
  const now = useRef(held)
  now.current = held
  const see = useCallback(
    (program: DjProgram) =>
      open(
        program,
        now.current[program] ??
          told.current.get(program) ?? { broke: unknownStores(program), waits: true },
      ),
    [open],
  )
  useEffect(
    () =>
      onUnknown((program, { broke, waits, asked, queue, text, why }) => {
        const before = told.current.has(program)
        // On hold, the queue answers it again each time the program closes, with nothing tried.
        if (before && queue && !asked) return
        const own = now.current[program]
        const hold: Hold = {
          broke,
          waits: waits ?? own?.waits ?? true,
          ...(own?.moved && { moved: own.moved }),
        }
        told.current.set(program, hold)
        line.fail({
          key: keyOf(program),
          text: text ?? { key: 'queueNotice.notSaved', values: { program: LIBRARY_NAME[program] } },
          why: why ?? { key: 'recovery.mayHaveChanged' },
          whole: recoveryText(tr, program, hold),
          action: { label: { key: 'recovery.see' }, run: () => see(program) },
          testid: 'write-unknown',
        })
        if ((!before || asked) && !busyElsewhere()) open(program, hold)
      }),
    [line, open, see, tr],
  )
  const was = useRef(held)
  useEffect(() => {
    for (const program of Object.keys(was.current) as DjProgram[])
      if (was.current[program] && !held[program]) {
        told.current.delete(program)
        line.settle(keyOf(program))
      }
    was.current = held
  }, [held, line])
  return see
}
