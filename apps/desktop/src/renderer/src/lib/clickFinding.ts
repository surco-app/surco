type ClickFinding = { kind: 'none' } | { kind: 'together'; atSec: number } | { kind: 'spread' }

// One stretch the DJ can listen through in one go.
const TOGETHER_SEC = 30

// Where the clicks sit, for the line over the wave. Only where: over 10,808 tracks neither
// their number nor their spread told dust from music.
export function clickFinding(marks: number[]): ClickFinding {
  if (marks.length === 0) return { kind: 'none' }
  const [first] = marks
  return marks[marks.length - 1] - first <= TOGETHER_SEC
    ? { kind: 'together', atSec: first }
    : { kind: 'spread' }
}
