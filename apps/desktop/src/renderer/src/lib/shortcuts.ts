// Renders a keyboard shortcut for the host platform: macOS stacks glyphs with no
// separator (⇧⌘↩), while Windows/Linux spell the modifiers out joined with '+'
// (Ctrl+Shift+Enter), since ⌘ and the glyphs are mac-only. The named tokens map to a
// symbol; on mac the modifiers are reordered to Apple's ⌃⌥⇧⌘ and enter is ↩ (Return),
// as in every macOS menu, whatever order the chord was stored in. A single-character
// token (a letter, comma, slash) is upper-cased so the canonical lower-case chord
// renders as the familiar ⌘R / Ctrl+R.
const MAC: Record<string, string> = {
  mod: '⌘',
  alt: '⌥',
  ctrl: '⌃',
  shift: '⇧',
  enter: '↩',
  backspace: '⌫',
  space: '␣',
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
}
const MAC_MODIFIER_ORDER = ['ctrl', 'alt', 'shift', 'mod']
const OTHER: Record<string, string> = {
  mod: 'Ctrl',
  alt: 'Alt',
  ctrl: 'Ctrl',
  shift: 'Shift',
  enter: 'Enter',
  backspace: 'Backspace',
  space: '␣',
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
}

export function formatShortcut(keys: string[], mac: boolean): string {
  const map = mac ? MAC : OTHER
  const ordered = mac
    ? [
        ...MAC_MODIFIER_ORDER.filter((m) => keys.includes(m)),
        ...keys.filter((k) => !MAC_MODIFIER_ORDER.includes(k)),
      ]
    : keys
  const parts = ordered.map(
    (k) => map[k] ?? (k.length === 1 || /^f\d+$/.test(k) ? k.toUpperCase() : k),
  )
  return parts.join(mac ? '' : '+')
}

// Text written once for every platform, like the changelog, names chords with the Mac
// glyphs. Off mac each chord is spelled out as formatShortcut would, and a lone modifier
// (⌥ with a click, ⌘+wheel) keeps its own name. A '+' right after the modifiers is the
// key itself (⌘+ zooms in) unless a word follows it, and a period or comma after them
// ends the sentence rather than naming a key. ⌘ and ⌃ are both Ctrl off the Mac, so a
// sentence naming ⌃ is about the Mac keys themselves and stays as written. ⌘Q is Alt+F4
// on Windows, where Electron's quit role has no accelerator.
const GLYPH_TOKEN: Record<string, string> = { '⌘': 'mod', '⌥': 'alt', '⇧': 'shift' }
const GLYPH_KEY: Record<string, string> = { '⏎': 'enter', '↩': 'enter', '⌫': 'backspace' }
const TOKEN_ORDER = ['mod', 'alt', 'shift']

export function shortcutsInText(text: string, platform: string): string {
  if (platform === 'darwin' || text.includes('⌃')) return text
  return text.replace(
    /([⌥⇧⌘]+)([A-Z0-9⏎↩⌫←→↑↓[\]=-]|\+(?!\p{L}))?/gu,
    (_, glyphs: string, key?: string) => {
      if (platform === 'win32' && glyphs === '⌘' && key === 'Q') return 'Alt+F4'
      const held = new Set([...glyphs].map((g) => GLYPH_TOKEN[g]))
      const tokens = TOKEN_ORDER.filter((t) => held.has(t))
      return formatShortcut(key ? [...tokens, GLYPH_KEY[key] ?? key] : tokens, false)
    },
  )
}
