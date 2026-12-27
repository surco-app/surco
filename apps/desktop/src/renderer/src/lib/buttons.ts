// The filled accent button: the one main action of a view. Two sizes, the one that closes a
// window and the one that sits inside a panel among small controls. Everything else a view
// offers is a bare word or an icon, so the fill always says «this is the way on».
const PRIMARY =
  'rounded-lg bg-[var(--color-accent)] font-medium text-[var(--color-on-accent)] hover:bg-[var(--color-accent-hover)] disabled:opacity-40 disabled:hover:bg-[var(--color-accent)]'

export const PRIMARY_BUTTON = `press ${PRIMARY} px-4 py-2 text-sm`
export const PRIMARY_BUTTON_SMALL = `press ${PRIMARY} inline-flex items-center gap-2 px-3 py-1.5 text-xs`

// Every other button is a word in the accent with no box: Cancel, Back, Redo, Adjust. A border
// made it read as a second main action beside the filled one, or as a field. It keeps the
// height of the main button it sits beside, so a footer or a panel row lines up, and only its
// hover and its press say it is a button.
const SECONDARY =
  'rounded-lg text-[var(--color-accent)] hover:bg-[var(--color-hover)] disabled:opacity-40 disabled:hover:bg-transparent'

export const SECONDARY_BUTTON = `press ${SECONDARY} px-3 py-2 text-sm`
export const SECONDARY_BUTTON_SMALL = `press ${SECONDARY} inline-flex items-center gap-2 px-3 py-1.5 text-xs`
