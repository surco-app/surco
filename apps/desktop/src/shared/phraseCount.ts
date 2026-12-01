const PHRASE = 32
const SEPARATOR = ' · '
const COUNT = /^\d+(?: \(-?\d+\))?(?: - \d+(?: \(-?\d+\))?)*$/
const LONE_NUMBER = /^\d+$/

function nearestBeat(ms: number, grid: { ms: number }[]): number {
  let lo = 0
  let hi = grid.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (grid[mid].ms <= ms) lo = mid
    else hi = mid
  }
  return ms - grid[lo].ms <= grid[hi].ms - ms ? lo : hi
}

function phraseLabel(beats: number): string {
  const phrases = Math.floor(beats / PHRASE)
  const spare = beats % PHRASE
  if (spare === 0) return String(phrases)
  if (spare <= PHRASE / 2) return `${phrases} (${spare})`
  return `${phrases + 1} (-${PHRASE - spare})`
}

export function phraseCount(
  cues: { ms: number; kind: number; loop?: boolean }[],
  grid: { ms: number }[],
): string | null {
  if (grid.length < 2) return null
  const beats = [
    ...new Set(cues.filter((c) => c.kind === 0 && !c.loop).map((c) => nearestBeat(c.ms, grid))),
  ].sort((a, b) => a - b)
  if (beats.length < 2) return null
  return beats
    .slice(1)
    .map((beat, i) => phraseLabel(beat - beats[i]))
    .join(' - ')
}

// The tag reader trims the comment, so a count left alone in front of its separator arrives
// as "4 - 2 ·", while the file and rekordbox still hold the blank space after it.
const BARE_SEPARATOR = SEPARATOR.trimEnd()

function oldCountOf(comment: string): { count: string; rest: string } | null {
  const at = comment.indexOf(SEPARATOR)
  const ended = comment.trimEnd()
  const bare = at === -1 && ended.endsWith(BARE_SEPARATOR)
  const head =
    at !== -1 ? comment.slice(0, at) : bare ? ended.slice(0, -BARE_SEPARATOR.length) : comment
  const count = head.trim()
  // A plain number standing alone is far more often the DJ's energy rating or BPM than a
  // two-CALL count, so it only reads as an old count with the separator Surco puts after it.
  if (!COUNT.test(count) || (at === -1 && !bare && LONE_NUMBER.test(count))) return null
  return { count, rest: at === -1 ? '' : comment.slice(at + SEPARATOR.length) }
}

export function isPhraseCount(text: string): boolean {
  return COUNT.test(text.trim())
}

export function phraseCountIn(comment: string): string | null {
  return oldCountOf(comment)?.count ?? null
}

export function withPhraseCount(comment: string, count: string): string {
  // Two CALLs give a lone number, which alone reads as the DJ's own; the very count being put
  // is the one exception, or every press would pile the track its own count again.
  if (comment.trim() === count) return comment
  const rest = oldCountOf(comment)?.rest ?? comment
  return rest.trim() ? `${count}${SEPARATOR}${rest}` : count
}

export type CommentMode = 'prepend' | 'replace'

const MY_TAGS_BLOCK = /\/\*[\s\S]*?\*\/\s*$/
const EMPTY_TAGS_BLOCK = /^\/\*\s*\*\/\s*$/

export function phrasedComment(comment: string, count: string, mode: CommentMode): string {
  if (mode === 'prepend') return withPhraseCount(comment, count)
  const tags = comment.match(MY_TAGS_BLOCK)
  return tags && !EMPTY_TAGS_BLOCK.test(tags[0]) ? `${count}${SEPARATOR}${tags[0].trim()}` : count
}
