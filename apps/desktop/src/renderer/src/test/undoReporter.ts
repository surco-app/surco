import { vi } from 'vitest'
import { pushActionUndo } from '../lib/actionUndo'
import type { ToastReporter } from '../lib/toastContext'

// What App does with an Undo, for a component tested without it: the step goes on the pile
// ⌘Z reads, with no notice drawn.
export const UNDO_REPORTER: ToastReporter = {
  reportError: vi.fn(),
  reportNotice: vi.fn(),
  reportUndo: (_message, undo) => void pushActionUndo({ undo }),
}
