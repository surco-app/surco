import { screen } from '@testing-library/react'
import type { GridResultKind } from '../lib/gridResultView'

// What Cuadrar's slot tells, by the button's testid: cues-fit-grid folded, cues-grid-auto in
// full screen.
export const toldBy = (button: string): GridResultKind | null =>
  screen.getByTestId(`${button}-slot`).getAttribute('data-kind') as GridResultKind | null

const VERDICTS: GridResultKind[] = [
  'on',
  'adjusted',
  'noBetter',
  'editor',
  'tempo',
  'cueJump',
  'split',
  'unmeasured',
]

// A verdict of a press, as against rest, a reading taken on opening, or the press under way.
export const tellsVerdict = (button: string): boolean => {
  const kind = toldBy(button)
  return kind !== null && VERDICTS.includes(kind)
}
