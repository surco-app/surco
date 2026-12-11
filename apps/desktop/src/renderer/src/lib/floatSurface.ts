// What floats over the content and goes away, a menu or a popover, is drawn one way: the panel
// tone, 8 px corners and the floating shadow, whose own 1 px ring is the only edge it needs. A
// border on top of it doubled that edge. Where it sits, how it enters and from which side it
// grows stay with each menu, since only the menu knows where its trigger is.
export const FLOAT_SURFACE = 'rounded-lg bg-[var(--color-panel)] shadow-[var(--shadow-float)]'

// A menu of rows: the 4 px inset that lets each 4 px row nest inside the 8 px corners.
export const MENU_SURFACE = `${FLOAT_SURFACE} p-1`
