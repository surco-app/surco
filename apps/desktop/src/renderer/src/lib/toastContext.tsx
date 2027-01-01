import { createContext, useContext } from 'react'
import type { LineMessage } from './actionLine'
import type { ActionStep } from './actionUndo'

// How a component deep in the tree says in the bar what was done, without App handing it the line.
export interface ToastReporter {
  // What happened with nothing to undo, said in the bar.
  reportNotice: (message: string, tone?: LineMessage['tone']) => void
  // What the user just did, said in the bar with Undo to take it back. ⌘Z takes it back too, in
  // its turn, long after another message took its place. Returns the way to drop both.
  reportUndo: (
    message: string,
    onUndo: ActionStep['undo'],
    opts?: Pick<ActionStep, 'onSettle' | 'shortcut'> & { testid?: string },
  ) => () => void
}

// A component is drawn without the provider in its own tests.
const FALLBACK: ToastReporter = {
  reportNotice: () => {},
  reportUndo: () => () => {},
}

const ToastContext = createContext<ToastReporter>(FALLBACK)

export const ToastProvider = ToastContext.Provider

export function useToast(): ToastReporter {
  return useContext(ToastContext)
}
