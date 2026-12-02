// A long list mounts a revealed row only once it has scrolled there, which can take a few
// frames. Until the row exists the focus stays where it was; past the frames it gives up,
// so a row that never mounts leaves nothing waiting. If the focus moves meanwhile (the DJ went
// back to the search or clicked elsewhere) it stops trying, so it never takes that focus away.
// Focus dropped to the body is not such a move: scrolling far unmounts the row that had it.
// A newer call is the newer selection (PageDown again, End then Home), so it cancels the
// older ones still waiting.
let generation = 0

export function focusWhenMounted(
  rows: ReadonlyMap<string, HTMLElement>,
  id: string,
  frames = 10,
): void {
  const mine = ++generation
  const from = document.activeElement
  const attempt = (left: number): void => {
    requestAnimationFrame(() => {
      if (mine !== generation) return
      const now = document.activeElement
      if (now !== from && now !== document.body) return
      const row = rows.get(id)
      if (row) row.focus({ preventScroll: true })
      else if (left > 1) attempt(left - 1)
    })
  }
  attempt(frames)
}
