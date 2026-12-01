import { HOT_KINDS } from '../../../shared/cueRules'

export type CueKey =
  | { type: 'play' }
  | { type: 'jump'; dir: 1 | -1 }
  | { type: 'beat'; dir: 1 | -1 }
  | { type: 'centre' }
  | { type: 'memory' }
  | { type: 'mark' }
  | { type: 'hot'; kind: number }
  | { type: 'remove' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'save' }
  | { type: 'zoom'; dir: 'in' | 'out' }
  | { type: 'swallow' }
  | { type: 'grid-shift'; ms: 1 | -1 | 5 | -5; held: boolean }
  | { type: 'pin'; exact: boolean }

const LIST_KEYS = ['ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']
const TRACK_CHORDS = ['backspace', 'enter', 'e', 't']

function commandChord(e: {
  key: string
  shiftKey: boolean
  altKey: boolean
  metaKey: boolean
  ctrlKey: boolean
  repeat?: boolean
}): CueKey | null {
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') return { type: 'swallow' }
  if (LIST_KEYS.includes(e.key)) return null
  const lower = e.key.toLowerCase()
  if (e.altKey) return null
  if (e.shiftKey) {
    if (lower === 'z') return { type: 'redo' }
    return lower === 'enter' ? { type: 'swallow' } : null
  }
  if (lower === 'z') return { type: 'undo' }
  // ⌃⌘S is the sidebar's chord on a Mac, so only one of the two modifiers saves. A held ⌘S
  // repeats its keydown, and with save and next each repeat would save the next track unseen.
  if (lower === 's') {
    if (e.metaKey && e.ctrlKey) return null
    return e.repeat ? { type: 'swallow' } : { type: 'save' }
  }
  return TRACK_CHORDS.includes(lower) ? { type: 'swallow' } : null
}

export function cueKeyAction(e: {
  key: string
  shiftKey: boolean
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
  repeat?: boolean
}): CueKey | null {
  if (e.metaKey || e.ctrlKey) return commandChord(e)
  if (e.altKey) {
    const held = e.repeat === true
    if (e.key === 'ArrowLeft') return { type: 'grid-shift', ms: e.shiftKey ? -1 : -5, held }
    if (e.key === 'ArrowRight') return { type: 'grid-shift', ms: e.shiftKey ? 1 : 5, held }
    return null
  }
  if (e.key === ' ') return { type: 'play' }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    const dir = e.key === 'ArrowRight' ? 1 : -1
    return e.shiftKey ? { type: 'beat', dir } : { type: 'jump', dir }
  }
  if (e.key === 'Backspace' || e.key === 'Delete') return { type: 'remove' }
  if (e.key === 'Enter') return { type: 'mark' }
  if (e.key === '+' || e.key === '=') return { type: 'zoom', dir: 'in' }
  if (e.key === '-') return { type: 'zoom', dir: 'out' }
  const lower = e.key.toLowerCase()
  if (lower === 'c') return { type: 'centre' }
  if (lower === 'm') return { type: 'memory' }
  if (lower === 'g') return { type: 'pin', exact: e.shiftKey }
  if (/^[1-8]$/.test(e.key)) return { type: 'hot', kind: HOT_KINDS[Number(e.key) - 1] }
  if (e.key.length === 1) return { type: 'swallow' }
  return null
}
