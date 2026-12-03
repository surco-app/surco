const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

const OPENER: Record<string, string> = { ')': '(', ']': '[' }
const RIGHT_TO_LEFT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/

export function tailStart(title: string): number {
  const close = title.at(-1) ?? ''
  const open = OPENER[close]
  if (!open || RIGHT_TO_LEFT.test(title)) return -1
  let depth = 0
  for (let i = title.length - 1; i >= 0; i--) {
    if (title[i] === close) depth++
    else if (title[i] === open && --depth === 0) {
      const space = title.lastIndexOf(' ')
      return space >= i - 1 ? space : i
    }
  }
  return -1
}

const FILE_NAME = /\.[a-z][a-z0-9]*$/i

// The end of a path is the folder or file it names, the part the start of the path (the
// same few parent folders everywhere) cannot tell apart. A file keeps its folder too when
// there is room: collection.nml is the same name in every Traktor version folder.
export function pathTailStarts(text: string, path: string): number[] {
  const at = text.lastIndexOf(path)
  if (at < 0) return []
  const trimmed = path.replace(/[\\/]+$/, '')
  const separators: number[] = []
  for (let i = 0; i < trimmed.length; i++)
    if (trimmed[i] === '/' || trimmed[i] === '\\') separators.push(i)
  const last = separators.at(-1) ?? -1
  if (last <= 0) return []
  const parent = separators.at(-2) ?? -1
  const starts = FILE_NAME.test(trimmed) && parent > 0 ? [parent, last] : [last]
  return starts.map((i) => at + i)
}

function truncateMiddleFrom(
  text: string,
  start: number,
  maxWidth: number,
  measure: (text: string) => number,
  tailAlone = false,
): string {
  if (start <= 0 || measure(text) <= maxWidth) return text
  const tail = `…${text.slice(start)}`
  const room = maxWidth - measure(tail)
  let head = ''
  for (const { segment } of segmenter.segment(text.slice(0, start))) {
    if (measure(head + segment) > room) break
    head += segment
  }
  if (head !== '') return head + tail
  return tailAlone && measure(tail) <= maxWidth ? tail : text
}

// tailAlone is for a title whose start is already on screen elsewhere (a release's track
// under the release's own title): there the version alone says more than its first word.
export function truncateTitleMiddle(
  title: string,
  maxWidth: number,
  measure: (text: string) => number,
  { tailAlone = false }: { tailAlone?: boolean } = {},
): string {
  return truncateMiddleFrom(title, tailStart(title), maxWidth, measure, tailAlone)
}

export function truncatePathMiddle(
  text: string,
  path: string,
  maxWidth: number,
  measure: (text: string) => number,
): string {
  for (const start of pathTailStarts(text, path)) {
    const out = truncateMiddleFrom(text, start, maxWidth, measure)
    if (out !== text) return out
  }
  return text
}
