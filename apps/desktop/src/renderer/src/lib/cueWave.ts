export const HOT_LETTER: Record<number, string> = {
  1: 'A',
  2: 'B',
  3: 'C',
  5: 'D',
  6: 'E',
  7: 'F',
  8: 'G',
  9: 'H',
  10: 'I',
  11: 'J',
  12: 'K',
  13: 'L',
  14: 'M',
  15: 'N',
  16: 'O',
  17: 'P',
}

export function barLines(grid: { ms: number; beat: number }[]): { ms: number }[] {
  return grid.filter((b) => b.beat === 1).map((b) => ({ ms: b.ms }))
}

export function peakBars(values: number[], count: number): number[] {
  if (values.length <= count) return values
  return Array.from({ length: count }, (_, i) => {
    const from = Math.floor((i * values.length) / count)
    const to = Math.floor(((i + 1) * values.length) / count)
    return Math.max(...values.slice(from, to))
  })
}
