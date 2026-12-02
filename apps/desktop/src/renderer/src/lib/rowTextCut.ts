// Measured when the pointer or focus arrives, never while rendering: a crate has thousands
// of rows and reading layout for each would block the list.
export function rowTextCut(text: Element | null): boolean {
  if (!text) return false
  if (text.querySelector('[data-testid="track-title-fit"]')) return true
  return ['track-title', 'track-artist'].some((id) => {
    const el = text.querySelector(`[data-testid="${id}"]`)
    return el !== null && el.scrollWidth > el.clientWidth
  })
}
