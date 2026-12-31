import { matchChord } from '../../../shared/shortcutDefaults'
import { type Chord, eventToChord, type KeyLike } from '../../../shared/shortcuts'
import { markFocusMove } from './inputModality'

export function moveIndex(length: number, current: number, delta: number): number {
  if (length === 0) return -1
  if (current === -1) return 0
  return Math.min(length - 1, Math.max(0, current + delta))
}

// Absolute jump to the first or last row, used by Home/End. Unlike moveIndex it ignores
// the current position — End always lands on the last row even from an empty selection.
export function jumpIndex(length: number, to: 'first' | 'last'): number {
  if (length === 0) return -1
  return to === 'first' ? 0 : length - 1
}

// How many rows a PageUp/PageDown steps: the rows that fit in the viewport minus one, so
// the row at the edge carries over as context the way it does in Finder. Always ≥ 1 so a
// row taller than the viewport (or an unmeasured 0 step) still advances by one.
export function pageSize(viewport: number, rowStep: number): number {
  if (rowStep <= 0) return 1
  return Math.max(1, Math.floor(viewport / rowStep) - 1)
}

// Whether the focused element owns the keystroke, so the global shortcuts keep
// their hands off it. Beyond text fields this includes <select> (its own arrow
// and space keys drive the options — e.g. the album-match dropdown) and any
// contenteditable surface. A checkbox takes no typing, so it is not one; which of its keys
// reach the app is ownsKeystroke's call. A radio stays, its arrows move the choice.
export function isTypingTarget(
  el: { tagName: string; isContentEditable?: boolean; type?: string } | null,
): boolean {
  if (!el) return false
  return (
    (el.tagName === 'INPUT' && el.type !== 'checkbox') ||
    el.tagName === 'TEXTAREA' ||
    el.tagName === 'SELECT' ||
    el.isContentEditable === true
  )
}

// Whether the focused element keeps this key, or the focus with no key at all, from the app.
// A checkbox takes no typing, so ⌘ and Ctrl shortcuts pass through it (⌘Z right after a
// tick), but every bare key stays with it as it always did: the playlists tree moves its
// focus between row checkboxes, and k, Escape or Enter there must not act behind it.
export function ownsKeystroke(
  el: Element | null,
  e?: { metaKey?: boolean; ctrlKey?: boolean },
): boolean {
  if (isTypingTarget(el)) return true
  return !!el?.matches?.('input[type="checkbox"]') && !e?.metaKey && !e?.ctrlKey
}

// Whether ⌘← or ⌘→ may leave the field. Inside a text field those keys are the caret's
// jump to the start or end of the line on macOS, and Ctrl+← is a word jump on Windows, so
// the column only changes once the caret already sits at that edge with nothing selected.
export function caretAtEdge(el: Element | null, side: 'start' | 'end'): boolean {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return true
  if (el.selectionStart === null) return true
  if (el.selectionStart !== el.selectionEnd) return false
  return el.selectionStart === (side === 'start' ? 0 : el.value.length)
}

// Whether a menu of the line or the queue is open where a section at full window carries them for
// the toolbar. Read from the page: the menus keep their own state, out of the section's reach.
// One left open behind a window is out of anybody's reach, and the keys are the window's.
export function barMenuOpen(within: ParentNode): boolean {
  const opener = within.querySelector('[data-testid="maximized-bar"] [aria-expanded="true"]')
  return opener !== null && opener.closest('[inert]') === null
}

// Whose a key is in a section that carries them. The keys that press, leave and close a control
// are its 'own'. While one of their menus is open the rest are nobody's, wherever the focus is:
// a click on the words of a menu leaves it on the editor behind, which would delete a cue. Only
// what is being typed goes on. Null leaves the key to the section, ⌘ and Ctrl shortcuts included.
export function barKeyOf(
  el: Element | null,
  e: { key: string; metaKey: boolean; ctrlKey: boolean },
  { menuOpen, typing }: { menuOpen: boolean; typing: boolean },
): 'own' | 'swallow' | null {
  if (e.metaKey || e.ctrlKey) return null
  const inBar = !!el?.closest('[data-testid="maximized-bar"]')
  if (e.key === 'Tab' || e.key === 'Escape') return inBar || menuOpen ? 'own' : null
  if (inBar && (e.key === 'Enter' || e.key === ' ')) return 'own'
  return menuOpen && !typing ? 'swallow' : null
}

// Space is how the keyboard presses a button, so a button the user tabbed to keeps it.
// :focus-visible tells that apart from the focus a mouse click leaves behind, where Space
// has to keep auditioning. The track row is a button too, but as a list option its Space
// is the player's. A checkbox ticks on Space however it got the focus, as it did while it
// still counted as a typing target.
export function pressesOnSpace(el: Element | null): boolean {
  if (!el?.matches) return false
  if (el.matches('input[type="checkbox"]')) return true
  return el.matches('button:not([role="option"]), [role="button"]') && el.matches(':focus-visible')
}

// Los ámbitos de atajos activos, del más cercano al foco hacia fuera. Se lee del DOM y no
// de estado en React a propósito — así no puede desincronizarse de lo que el usuario ve
// enfocado.
//
// La cadena entera y no sólo el ancestro más cercano: los ámbitos se anidan (TrimSection
// declara 'trim' dentro del 'editor' de Editor), y con el más cercano el de fuera quedaba
// tapado. Con el foco en el handle del recorte, ⌘] y ⌘[ —de ámbito 'editor'— dejaban de
// resolver: la tecla llegaba al listener y moría, y sólo volvía al salir de la sección.
// Anidar un ámbito añade alcance; no debe quitar el de arriba.
export function activeScope(el: Element | null): string[] {
  const scopes: string[] = []
  let at = el?.closest?.('[data-shortcut-scope]') ?? null
  while (at) {
    const name = at.getAttribute('data-shortcut-scope')
    if (name) scopes.push(name)
    at = at.parentElement?.closest('[data-shortcut-scope]') ?? null
  }
  return scopes
}

export type Column = 'list' | 'matches' | 'editor'

// El orden visual de las columnas en la ventana, que es el que recorren ⌘← y ⌘→.
const COLUMNS: Column[] = ['list', 'matches', 'editor']

// La columna que contiene un elemento, leída del DOM por la misma razón que `activeScope`:
// así no puede desincronizarse de lo que el usuario ve enfocado. Cada columna se reconoce
// por el contenedor que ya la delimita.
export function columnOf(el: Element | null): Column | null {
  if (!el?.closest) return null
  if (el.closest('[data-testid="sidebar"]')) return 'list'
  if (el.closest('[data-testid="matches-column"]')) return 'matches'
  if (el.closest('[data-shortcut-scope="editor"]')) return 'editor'
  return null
}

// Hace tope en los extremos en vez de dar la vuelta: saltar del editor a la lista de un
// golpe deja al usuario sin saber de qué lado de la ventana está. Sin columna de partida
// se entra por la lista, que es el principio del recorrido.
export function nextColumn(current: Column | null, delta: 1 | -1): Column {
  if (!current) return 'list'
  const i = COLUMNS.indexOf(current)
  return COLUMNS[Math.min(COLUMNS.length - 1, Math.max(0, i + delta))]
}

export type Region = 'rail' | 'list' | 'editor'

const REGIONS: Region[] = ['rail', 'list', 'editor']

export const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
]

// Where the focus lands on entering the editor. A side has no title to write, so it is entered
// by its first control.
export const EDITOR_ENTRY = '[data-testid="field-title"], [data-testid="side-editor"] button'

// The first control of a section at full window, past what it says of the last thing done:
// Return there would undo something the DJ was not looking at.
export const MAXIMIZED_ENTRY = FOCUSABLE.map(
  (f) => `[data-testid="section-maximized-overlay"] ${f}:not([data-testid="maximized-bar"] *)`,
).join(', ')

const REGION_TARGETS: Record<Region, string[]> = {
  rail: ['[data-testid="source-rail"] [aria-pressed="true"]', '[data-testid="source-rail"] button'],
  list: ['[data-testid="track-row"][tabindex="0"]'],
  editor: [MAXIMIZED_ENTRY, EDITOR_ENTRY],
}

export function regionOf(el: Element | null): Region | null {
  if (!el?.closest) return null
  if (el.closest('[data-testid="source-rail"]')) return 'rail'
  const column = columnOf(el)
  if (column === 'list') return 'list'
  return column === null ? null : 'editor'
}

export function nextRegion(current: Region | null, delta: 1 | -1): Region {
  if (!current) return 'list'
  const i = REGIONS.indexOf(current)
  return REGIONS[(i + delta + REGIONS.length) % REGIONS.length]
}

// A maximized section is a modal dialog over the whole window: the keys that jump between
// regions, columns or sections stay inside it, since what lies behind is hidden or inert.
export function inMaximizedSection(el: Element | null): boolean {
  return Boolean(el?.closest?.('[data-testid="section-maximized-overlay"]'))
}

export function cycleRegion(from: Element | null, delta: 1 | -1): void {
  if (inMaximizedSection(from)) return
  let region = regionOf(from)
  for (let tries = 0; tries < REGIONS.length; tries++) {
    region = nextRegion(region, delta)
    const target = REGION_TARGETS[region]
      .map((selector) => document.querySelector<HTMLElement>(selector))
      .find(Boolean)
    if (target) {
      markFocusMove()
      target.focus()
      return
    }
  }
}

// Resolves a key event to a command id using the configurable bindings, falling back
// to the fixed vim aliases. `bindings` is the merged defaults+overrides map; `isMac`
// picks ⌘ vs Ctrl as the `mod` key.
export function keyToCommandId(
  e: KeyLike,
  typing: boolean,
  bindings: Map<string, Chord>,
  isMac: boolean,
  scope: string | string[] | null = null,
): string | null {
  const chord = eventToChord(e, isMac)
  if (!chord) return null
  const id = matchChord(bindings, chord, typing, scope)
  if (id) return id
  // Shift is an intensity modifier for the bare-key commands (the trim nudges take their
  // coarse step with it), not part of the chord, so ⇧W has to resolve to the same command
  // as W. The direct match runs first so a command deliberately rebound TO a shift chord
  // still wins; only when nothing owns the chord as pressed is the shift dropped.
  if (chord[0] === 'shift' && chord.length > 1) {
    const bare = matchChord(bindings, chord.slice(1), typing, scope)
    if (bare) return bare
  }
  // j/k are fixed vim aliases for list navigation — deliberately not configurable and
  // not shown in the Shortcuts tab, so power-user muscle memory keeps working without a
  // second editable row per command. Only when a field doesn't own the keystroke.
  if (!typing && chord.length === 1) {
    if (chord[0] === 'j') return 'next'
    if (chord[0] === 'k') return 'prev'
    // / was the search key before ⌘F took it, and stays for whoever already uses it.
    if (chord[0] === '/') return 'search'
    // Home/End/PageUp/PageDown are fixed list-navigation aliases too — standard on every
    // platform, so they stay out of the rebind UI rather than adding four editable rows.
    if (chord[0] === 'home') return 'list-top'
    if (chord[0] === 'end') return 'list-bottom'
    if (chord[0] === 'pagedown') return 'list-page-down'
    if (chord[0] === 'pageup') return 'list-page-up'
  }
  return null
}
