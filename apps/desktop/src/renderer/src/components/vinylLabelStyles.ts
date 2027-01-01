import { SECONDARY_BUTTON } from '../lib/buttons'

export const ICON_BUTTON =
  'press relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg disabled:opacity-40'
// What corrects a row waits for the pointer or the focus, so the count is what is read.
export const ROW_TOOLS =
  'flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100'
export const VINYL_FIELD =
  'h-8 rounded-md border border-[var(--color-line)] bg-[var(--color-field)] px-2.5 text-sm focus:border-[var(--color-accent)]'
// What is done with the whole count, at the foot of the sheet and of the window.
export const BAR_BUTTON = `${SECONDARY_BUTTON} inline-flex items-center gap-2 whitespace-nowrap`
