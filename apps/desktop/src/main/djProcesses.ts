import type { BrowserWindow, MessageBoxOptions } from 'electron'
import type { ApplyAnswer } from '../shared/djApi'
import type { CueProgram, DjProgram, WritableProgram } from '../shared/djProgram'
import { isEngineDjRunning, quitEngineDj } from './engineProcess'
import type { createMenuT } from './i18n'
import { isRekordboxRunning, quitRekordbox } from './rekordboxProcess'
import { isSeratoRunning, waitForSeratoExit } from './seratoProcess'
import { sharedPrompt } from './sharedPrompt'
import { isTraktorRunning, quitTraktor } from './traktorProcess'
import { isVirtualdjRunning, waitForVirtualdjExit } from './virtualdjProcess'

type MenuKey = Parameters<ReturnType<typeof createMenuT>>[0]

export type QuitReason = 'convert' | 'usb' | 'restore' | 'duplicates' | 'removal'

export const QUIT_REASONS = {
  rekordbox: ['convert', 'usb', 'restore'],
  traktor: ['convert', 'restore'],
  engine: ['convert', 'usb', 'restore', 'removal'],
  virtualdj: ['convert', 'restore', 'duplicates', 'removal'],
} as const satisfies { [P in WritableProgram]: readonly ['convert', ...QuitReason[]] }

export type ReasonOf<P extends WritableProgram> = (typeof QUIT_REASONS)[P][number]

export interface ProgramProcess {
  isRunning: () => Promise<boolean>
  quit: () => Promise<boolean>
}

export const DJ_PROCESSES: Record<DjProgram, ProgramProcess> = {
  rekordbox: { isRunning: isRekordboxRunning, quit: () => quitRekordbox() },
  traktor: { isRunning: isTraktorRunning, quit: quitTraktor },
  engine: { isRunning: isEngineDjRunning, quit: quitEngineDj },
  serato: { isRunning: isSeratoRunning, quit: () => waitForSeratoExit() },
  virtualdj: { isRunning: isVirtualdjRunning, quit: () => waitForVirtualdjExit() },
}

export async function anyDjProgramRunning(
  processes: { [P in DjProgram]: Pick<ProgramProcess, 'isRunning'> } = DJ_PROCESSES,
): Promise<boolean> {
  const answers = await Promise.all(
    Object.values(processes).map((p) => p.isRunning().catch(() => false)),
  )
  return answers.some(Boolean)
}

export interface QuitText<P extends WritableProgram = WritableProgram> {
  message: Extract<MenuKey, `${P}QuitMessage`>
  confirm: Extract<MenuKey, `${P}QuitConfirm`>
  cancel: Extract<MenuKey, `${P}QuitCancel`>
  detail: Record<ReasonOf<P>, DetailKeyOf<P> | null>
}

export const QUIT_TEXT: { [P in WritableProgram]: QuitText<P> } = {
  rekordbox: {
    message: 'rekordboxQuitMessage',
    confirm: 'rekordboxQuitConfirm',
    cancel: 'rekordboxQuitCancel',
    detail: {
      convert: 'rekordboxQuitDetail',
      usb: 'rekordboxQuitDetailUsb',
      restore: 'rekordboxQuitDetailRestore',
    },
  },
  traktor: {
    message: 'traktorQuitMessage',
    confirm: 'traktorQuitConfirm',
    cancel: 'traktorQuitCancel',
    detail: {
      convert: 'traktorQuitDetail',
      restore: 'traktorQuitDetailRestore',
    },
  },
  engine: {
    message: 'engineQuitMessage',
    confirm: 'engineQuitConfirm',
    cancel: 'engineQuitCancel',
    detail: {
      convert: 'engineQuitDetail',
      usb: 'engineQuitDetailUsb',
      restore: 'engineQuitDetailRestore',
      removal: 'engineQuitDetailRemoval',
    },
  },
  virtualdj: {
    message: 'virtualdjQuitMessage',
    confirm: 'virtualdjQuitConfirm',
    cancel: 'virtualdjQuitCancel',
    detail: {
      convert: null,
      restore: 'virtualdjQuitDetailRestore',
      duplicates: 'virtualdjQuitDetailDuplicates',
      removal: 'virtualdjQuitDetailRemoval',
    },
  },
}

export type DetailKeyOf<P extends WritableProgram> = Extract<MenuKey, `${P}QuitDetail${string}`>

export function reasonOfDetail<P extends WritableProgram>(
  program: P,
  key: DetailKeyOf<P>,
): ReasonOf<P> {
  const text: QuitText<P> = QUIT_TEXT[program]
  const detail: Record<ReasonOf<P>, MenuKey | null> = text.detail
  const reason = (QUIT_REASONS[program] as readonly ReasonOf<P>[]).find((r) => detail[r] === key)
  if (reason === undefined) throw new Error(`No ${program} quit reason for ${key}`)
  return reason
}

export const QUIT_PROMPT_SHARING: Record<WritableProgram, 'once' | 'perReason'> = {
  rekordbox: 'perReason',
  traktor: 'once',
  engine: 'once',
  virtualdj: 'once',
}

export function createEnsureClosed(deps: {
  processes: Record<WritableProgram, ProgramProcess>
  ask: (win: BrowserWindow | null, opts: MessageBoxOptions) => Promise<number>
  t: (key: MenuKey) => string
}): <P extends WritableProgram>(
  program: P,
  win: BrowserWindow | null,
  reason?: ReasonOf<P>,
) => Promise<boolean> {
  async function askToClose<P extends WritableProgram>(
    program: P,
    win: BrowserWindow | null,
    reason: ReasonOf<P>,
  ): Promise<boolean> {
    const text: QuitText<P> = QUIT_TEXT[program]
    const detail = text.detail[reason]
    if (!detail) return false
    const response = await deps.ask(win, {
      type: 'warning',
      message: deps.t(text.message),
      detail: deps.t(detail),
      buttons: [deps.t(text.confirm), deps.t(text.cancel)],
      defaultId: 0,
      cancelId: 1,
    })
    if (response !== 0) return false
    return deps.processes[program].quit()
  }

  function closer<P extends WritableProgram>(program: P) {
    const { isRunning } = deps.processes[program]
    const perReason = QUIT_PROMPT_SHARING[program] === 'perReason'
    const prompt = sharedPrompt(
      async (_key: ReasonOf<P> | null, win: BrowserWindow | null, reason: ReasonOf<P>) => {
        if (perReason && !(await isRunning())) return true
        return askToClose(program, win, reason)
      },
    )
    return async (win: BrowserWindow | null, reason: ReasonOf<P>): Promise<boolean> => {
      if (perReason) return prompt(reason, win, reason)
      if (!(await isRunning())) return true
      return prompt(null, win, reason)
    }
  }

  const closers: {
    [P in WritableProgram]: (win: BrowserWindow | null, reason: ReasonOf<P>) => Promise<boolean>
  } = {
    rekordbox: closer('rekordbox'),
    traktor: closer('traktor'),
    engine: closer('engine'),
    virtualdj: closer('virtualdj'),
  }

  return <P extends WritableProgram>(
    program: P,
    win: BrowserWindow | null,
    reason: ReasonOf<P> = 'convert',
  ) => closers[program](win, reason)
}

export type { ApplyAnswer }

// An open program never gets a prompt: the change waits in its queue, which is applied when
// the program closes, so saving never interrupts a DJ. A failed check answers unknown, so
// the renderer does not tell the DJ a program is open when it may be closed; the write
// itself still checks before it touches the library.
export function createAskToApply(deps: {
  processes: Record<CueProgram, ProgramProcess>
}): (programs: CueProgram[]) => Promise<Partial<Record<CueProgram, ApplyAnswer>>> {
  return async (programs) => {
    const answers = await Promise.all(
      programs.map(async (program) => {
        const running = await deps.processes[program].isRunning().catch(() => null)
        return [program, running === null ? 'unknown' : running ? 'later' : 'now'] as const
      }),
    )
    return Object.fromEntries(answers)
  }
}

// The program name comes from the renderer, so one that is not a program answers false
// instead of throwing inside the IPC handler.
export function createQuitProgram(deps: {
  processes: Record<CueProgram, ProgramProcess>
}): (program: unknown) => Promise<boolean> {
  return async (program) => {
    if (typeof program !== 'string' || !Object.hasOwn(deps.processes, program)) return false
    return deps.processes[program as CueProgram].quit().catch(() => false)
  }
}
