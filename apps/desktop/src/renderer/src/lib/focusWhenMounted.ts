// A long list mounts a revealed row only once it has scrolled there, which can take a few
// frames. Until the row exists the focus stays where it was; past the frames it gives up,
// so a row that never mounts leaves nothing waiting.
export function focusWhenMounted(
  rows: ReadonlyMap<string, HTMLElement>,
  id: string,
  frames = 10,
): void {
  requestAnimationFrame(() => {
    const row = rows.get(id)
    if (row) row.focus({ preventScroll: true })
    else if (frames > 1) focusWhenMounted(rows, id, frames - 1)
  })
}
