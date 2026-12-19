import { fireEvent, screen, waitFor } from '@testing-library/react'

// The folded cue editor tells a grid notice by a pill in its header and keeps the words and the
// actions in the pill's menu; the full editor keeps them in its row. Both are reached here.
export function inNotice(testid: string): HTMLElement {
  const shown = screen.queryByTestId(testid)
  if (shown) return shown
  if (!screen.queryByTestId('grid-review-menu'))
    fireEvent.click(screen.getByTestId('grid-review-open'))
  return screen.getByTestId(testid)
}

export function findInNotice(testid: string): Promise<HTMLElement> {
  return waitFor(() => inNotice(testid))
}
