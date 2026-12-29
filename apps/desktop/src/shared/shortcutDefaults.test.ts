import { describe, expect, it } from 'vitest'
import {
  findConflicts,
  matchChord,
  resolveBindings,
  SHORTCUT_DEFAULTS,
  withoutCommand,
} from './shortcutDefaults'

describe('resolveBindings', () => {
  it('returns the defaults when there are no overrides', () => {
    const b = resolveBindings()
    expect(b.get('add')).toEqual(['mod', 'o'])
    expect(b.get('rename')).toEqual(['mod', 'shift', 'r'])
  })

  it('applies an override and ignores unknown command ids', () => {
    const b = resolveBindings({ add: ['mod', 'shift', 'a'], nope: ['x'] })
    expect(b.get('add')).toEqual(['mod', 'shift', 'a'])
    expect(b.has('nope')).toBe(false)
  })

  // An empty-array override is a deliberate unbind, so the matcher stops firing it.
  it('treats an empty-array override as unbound', () => {
    const b = resolveBindings({ play: [] })
    expect(b.get('play')).toEqual([])
    expect(matchChord(b, ['space'], false)).toBeNull()
  })
})

describe('matchChord', () => {
  const b = resolveBindings()

  it('resolves the default chords to their commands', () => {
    expect(matchChord(b, ['mod', 'enter'], false)).toBe('process-current')
    expect(matchChord(b, ['mod', 'shift', 'enter'], false)).toBe('process-all')
    expect(matchChord(b, ['mod', 'r'], false)).toBe('reveal')
    expect(matchChord(b, ['mod', 'shift', 'r'], false)).toBe('rename')
    expect(matchChord(b, ['mod', 'f'], false)).toBe('search')
    expect(matchChord(b, ['mod', 'alt', 'f'], false)).toBe('find-replace')
    expect(matchChord(b, ['mod', 'shift', 'm'], false)).toBe('add-apple-music')
    expect(matchChord(b, ['?'], false)).toBe('shortcuts')
  })

  // ⌘F is the search key everywhere else on the Mac, so it has to reach the list search
  // from inside a metadata field too, and find & replace moves to ⌥⌘F with it.
  it('keeps ⌘F search and ⌥⌘F find & replace live from a focused field', () => {
    expect(matchChord(b, ['mod', 'f'], true)).toBe('search')
    expect(matchChord(b, ['mod', 'alt', 'f'], true)).toBe('find-replace')
  })

  // Finder's Get Info chord, the keyboard way to the file's facts. It fires from a
  // focused field too, like the other mod chords.
  it('binds ⌘I to the track info window', () => {
    expect(matchChord(b, ['mod', 'i'], true)).toBe('info')
  })

  // The list-wide toolbar actions are bindable too, so the palette, the keymap and the
  // Shortcuts tab all expose them.
  it('resolves the list-wide action chords', () => {
    expect(matchChord(b, ['mod', 'a'], false)).toBe('select-all')
    expect(matchChord(b, ['mod', 'shift', 'f'], false)).toBe('fill-all')
    expect(matchChord(b, ['mod', 'shift', 'a'], false)).toBe('analyze-quality')
    expect(matchChord(b, ['mod', 'shift', 'd'], false)).toBe('auto-match')
    expect(matchChord(b, ['mod', 'shift', 'e'], false)).toBe('export')
    expect(matchChord(b, ['mod', 'shift', 's'], false)).toBe('stats')
    expect(matchChord(b, ['mod', 'shift', 'l'], false)).toBe('toggle-language')
  })

  // ⌘A has to keep selecting text inside a field; only outside one does it select every
  // track, so it carries the typing guard despite being a mod-combo.
  it('suppresses select-all while typing so ⌘A still selects text in a field', () => {
    expect(matchChord(b, ['mod', 'a'], true)).toBeNull()
    expect(matchChord(b, ['mod', 'a'], false)).toBe('select-all')
  })

  // Mod-combos still fire while typing (so ⌘⏎ converts mid-edit), but bare keys don't
  // (so Space types a space) and ⌘⌫ is suppressed (so ⌫ deletes text, not the track).
  it('applies the typing guard: mod-combos fire, bare keys and ⌘⌫ do not', () => {
    expect(matchChord(b, ['mod', 'enter'], true)).toBe('process-current')
    expect(matchChord(b, ['space'], true)).toBeNull()
    expect(matchChord(b, ['space'], false)).toBe('play')
    expect(matchChord(b, ['mod', 'backspace'], true)).toBeNull()
    expect(matchChord(b, ['mod', 'backspace'], false)).toBe('remove')
  })

  it('fires ⌥↓/⌥↑ from inside a field so the next track is reached without leaving it, while a bare-key rebind of them stays silent so typing is never stolen', () => {
    expect(matchChord(b, ['alt', 'down'], true)).toBe('next-in-field')
    expect(matchChord(b, ['alt', 'up'], true)).toBe('prev-in-field')
    const bare = resolveBindings({ 'next-in-field': ['n'] })
    expect(matchChord(bare, ['n'], true)).toBeNull()
  })

  // The editor's own clean-up actions (Tag / Eraser) and the fake-purge get first-class
  // chords so the keyboard-first flow doesn't have to detour through ⌘K for them.
  it('resolves the editor and quality clean-up chords', () => {
    expect(matchChord(b, ['mod', 't'], false)).toBe('derive-tags')
    expect(matchChord(b, ['mod', 'e'], false)).toBe('clear-meta')
    expect(matchChord(b, ['mod', 'shift', 'backspace'], false)).toBe('trash-suspects')
  })

  // derive-tags / clear-meta are editor actions the user may fire with a field focused (like
  // the column-jump chords), so they stay live while typing. trash-suspects deletes files, so
  // it carries the typing guard like ⌘⌫ remove — ⌫ mid-edit must never purge the crate.
  it('keeps the editor chords live while typing but guards the destructive trash-suspects', () => {
    expect(matchChord(b, ['mod', 't'], true)).toBe('derive-tags')
    expect(matchChord(b, ['mod', 'e'], true)).toBe('clear-meta')
    expect(matchChord(b, ['mod', 'shift', 'backspace'], true)).toBeNull()
    expect(matchChord(b, ['mod', 'shift', 'backspace'], false)).toBe('trash-suspects')
  })

  it('returns null for an unbound chord', () => {
    expect(matchChord(b, ['mod', '9'], false)).toBeNull()
  })

  // ⌘Z is the undo for batch tag operations only while the focus is out of a field —
  // mid-edit the press must fall through to the native in-field text undo instead.
  it('suppresses undo-meta while typing so a field keeps its native text undo', () => {
    expect(matchChord(b, ['mod', 'z'], false)).toBe('undo-meta')
    expect(matchChord(b, ['mod', 'z'], true)).toBeNull()
  })

  it('binds redo-meta to ⇧⌘Z outside a field and leaves the press to the native text redo inside one', () => {
    expect(matchChord(b, ['mod', 'shift', 'z'], false)).toBe('redo-meta')
    expect(matchChord(b, ['mod', 'shift', 'z'], true)).toBeNull()
  })
})

describe('findConflicts', () => {
  it('reports no conflicts for the defaults', () => {
    expect(findConflicts(resolveBindings())).toEqual([])
  })

  it('groups commands that resolve to the same chord', () => {
    const conflicts = findConflicts(resolveBindings({ reveal: ['mod', 'o'] }))
    expect(conflicts).toEqual([['add', 'reveal']])
  })

  // La clave del conflicto es el chord completo, así que ⌥E y E no chocan. Es lo que
  // permite que un teclado de macros use combinaciones sin desplazar los atajos de siempre.
  it('no marca conflicto entre una tecla y la misma con un modificador', () => {
    const bindings = new Map([
      ['add', ['alt', 'e']],
      ['reveal', ['e']],
    ])
    expect(findConflicts(bindings)).toEqual([])
  })
})

describe('matchChord con ámbito', () => {
  it('no dispara un comando de ámbito cuando no hay ámbito activo', () => {
    const bindings = new Map([['track-menu', ['shift', 'f10']]])
    expect(matchChord(bindings, ['shift', 'f10'], false, null)).toBeNull()
  })

  it('dispara un comando de ámbito cuando su ámbito está activo', () => {
    const bindings = new Map([['track-menu', ['shift', 'f10']]])
    expect(matchChord(bindings, ['shift', 'f10'], false, 'track-list')).toBe('track-menu')
  })

  it('no dispara un comando de ámbito bajo un ámbito distinto', () => {
    const bindings = new Map([['track-menu', ['shift', 'f10']]])
    expect(matchChord(bindings, ['shift', 'f10'], false, 'otro')).toBeNull()
  })

  it('sigue disparando los comandos globales dentro de un ámbito', () => {
    const bindings = new Map([['settings', ['mod', ',']]])
    expect(matchChord(bindings, ['mod', ','], false, 'track-list')).toBe('settings')
  })

  // Un comando de ámbito gana al global que comparte su chord mientras ese ámbito está
  // activo: si mandara el orden de la tabla, el global declarado antes se lo quedaría.
  // Hoy ningún par de la tabla real colisiona, así que se prueba con un mapa propio.
  it('prefiere el comando de ámbito al global que comparte chord', () => {
    const bindings = new Map([
      ['seek-back', ['left']],
      ['track-menu', ['left']],
    ])
    expect(matchChord(bindings, ['left'], false, 'track-list')).toBe('track-menu')
    expect(matchChord(bindings, ['left'], false, null)).toBe('seek-back')
  })
})

// j/k (y Home/End/RePág/AvPág) son alias fijos de navegación por la lista: no se
// configuran ni salen en Ajustes, así que un chord por defecto que los pise gana en la
// tabla y deja al alias sin efecto, en silencio. Pasó con la lupa del recorte, que
// arrancó en 'k' y se comía "pista anterior".
describe('los alias fijos de lista', () => {
  const FIJOS = ['j', 'k', 'home', 'end', 'pageup', 'pagedown']

  it('no los pisa ningún atajo por defecto', () => {
    const pisados = SHORTCUT_DEFAULTS.filter(
      (d) => d.chord.length === 1 && FIJOS.includes(d.chord[0]),
    ).map((d) => d.id)
    expect(pisados).toEqual([])
  })
})

describe('findConflicts con ámbito', () => {
  it('no marca conflicto entre un comando de ámbito y uno global', () => {
    const bindings = new Map([
      ['track-menu', ['a']],
      ['add', ['a']],
    ])
    expect(findConflicts(bindings)).toEqual([])
  })

  it('marca conflicto entre dos comandos globales con el mismo chord', () => {
    const bindings = new Map([
      ['add', ['a']],
      ['reveal', ['a']],
    ])
    expect(findConflicts(bindings)).toEqual([['add', 'reveal']])
  })
})

describe('saltos relativos de columna', () => {
  it('liga ⌘← y ⌘→ a los comandos de columna', () => {
    const b = resolveBindings()
    expect(b.get('focus-column-prev')).toEqual(['mod', 'left'])
    expect(b.get('focus-column-next')).toEqual(['mod', 'right'])
  })

  // Sin esto el salto no tiene vuelta desde un campo: sus destinos son la caja de búsqueda
  // de Discogs y los campos del editor, así que un guardián de tecleo dejaría atrapado
  // dentro sin forma de volver con el mismo atajo.
  it('dispara aunque haya un campo enfocado', () => {
    const b = resolveBindings()
    expect(matchChord(b, ['mod', 'left'], false, null)).toBe('focus-column-prev')
    expect(matchChord(b, ['mod', 'left'], true, null)).toBe('focus-column-prev')
    expect(matchChord(b, ['mod', 'right'], true, null)).toBe('focus-column-next')
  })

  it('no entra en conflicto con ningún otro atajo por defecto', () => {
    expect(findConflicts(resolveBindings())).toEqual([])
  })
})

// ⌃⌘S is the shortcut Finder and Mail use to hide their sidebar, so a Mac user reaches
// for it without looking it up.
describe('sidebar shortcut', () => {
  it('hides and shows the sidebar with ⌃⌘S', () => {
    const b = resolveBindings({})
    expect(matchChord(b, ['ctrl', 'mod', 's'], false)).toBe('toggle-sidebar')
  })

  it('keeps ⌃⌘S as the macOS chord', () => {
    expect(resolveBindings({}, true).get('toggle-sidebar')).toEqual(['ctrl', 'mod', 's'])
  })

  it('gives Windows Ctrl+Shift+B, because Ctrl is already mod there and ⌃⌘S cannot exist', () => {
    const b = resolveBindings({}, false)
    expect(b.get('toggle-sidebar')).toEqual(['mod', 'shift', 'b'])
    expect(matchChord(b, ['mod', 'shift', 'b'], false)).toBe('toggle-sidebar')
  })

  // ⌥⌘F would be Ctrl+Alt+F off the Mac, which AltGr+F types on a Hungarian keyboard, so
  // find & replace takes Ctrl+H there, the replace key of Notepad, Word and VS Code.
  it('gives find & replace ⌥⌘F on the Mac and Ctrl+H on Windows', () => {
    expect(resolveBindings({}, true).get('find-replace')).toEqual(['mod', 'alt', 'f'])
    const win = resolveBindings({}, false)
    expect(win.get('find-replace')).toEqual(['mod', 'h'])
    expect(matchChord(win, ['mod', 'h'], true)).toBe('find-replace')
  })

  // Windows takes Alt+Shift+↑/↓, Spotify's move keys there: Ctrl+Alt is AltGr and Ctrl+↑/↓
  // already steps tracks. Never while typing, where the arrows move the caret.
  it('moves the selection with ⌥⌘↑/↓ on the Mac and Alt+Shift+↑/↓ on Windows', () => {
    const mac = resolveBindings({}, true)
    expect(matchChord(mac, ['mod', 'alt', 'up'], false)).toBe('move-up')
    expect(matchChord(mac, ['mod', 'alt', 'down'], false)).toBe('move-down')
    expect(matchChord(mac, ['mod', 'alt', 'down'], true)).toBeNull()
    const win = resolveBindings({}, false)
    expect(matchChord(win, ['alt', 'shift', 'up'], false)).toBe('move-up')
    expect(matchChord(win, ['alt', 'shift', 'down'], false)).toBe('move-down')
    expect(matchChord(win, ['alt', 'shift', 'up'], true)).toBeNull()
  })

  it('never binds Ctrl+Alt on Windows, because AltGr arrives as Ctrl+Alt and typing ś or đ would fire it', () => {
    const withAltGr = [...resolveBindings({}, false)]
      .filter(([, chord]) => chord.includes('mod') && chord.includes('alt'))
      .map(([id]) => id)
    expect(withAltGr).toEqual([])
  })

  it('leaves the Windows table without a single clash', () => {
    expect(findConflicts(resolveBindings({}, false))).toEqual([])
  })

  // The ⌘F saved from before search took it is cleared once at launch (settings.ts). One
  // the user gives find & replace afterwards is a choice, and Settings shows its clash.
  it('keeps a ⌘F the user gives find & replace and reports its clash with search', () => {
    for (const mac of [true, false]) {
      const b = resolveBindings({ 'find-replace': ['mod', 'f'] }, mac)
      expect(b.get('find-replace')).toEqual(['mod', 'f'])
      expect(findConflicts(b)).toContainEqual(expect.arrayContaining(['search', 'find-replace']))
    }
  })

  it('lets the saved override beat the default on both platforms', () => {
    for (const mac of [true, false]) {
      const b = resolveBindings({ 'toggle-sidebar': ['mod', 'shift', 'j'] }, mac)
      expect(b.get('toggle-sidebar')).toEqual(['mod', 'shift', 'j'])
    }
  })

  it('does not hand the Windows chord to the macOS-only Apple Music command', () => {
    expect(resolveBindings({}, false).get('add-apple-music')).toEqual(['mod', 'shift', 'm'])
  })
})

describe('F6 entre regiones', () => {
  it('liga F6 y Mayus F6 a los comandos de region', () => {
    const b = resolveBindings()
    expect(b.get('focus-region-next')).toEqual(['f6'])
    expect(b.get('focus-region-prev')).toEqual(['shift', 'f6'])
  })

  it('no entra en conflicto con ningun otro atajo por defecto', () => {
    expect(findConflicts(resolveBindings())).toEqual([])
  })
})

// Vicent mixes with rekordbox's Performance keys, so the player answers the same ones. They
// live in their own scope: outside the player Z, A and Q are the silence editor's and ⌘↵
// processes the track, and in the player the deck keys win over both.
describe('the player keys', () => {
  const b = resolveBindings()
  const player = ['track-list', 'player']

  it("binds rekordbox's Performance keys to each deck in the player", () => {
    expect(matchChord(b, ['shift', 'left'], false, player)).toBe('player-load-a')
    expect(matchChord(b, ['shift', 'right'], false, player)).toBe('player-load-b')
    expect(matchChord(b, ['z'], false, player)).toBe('player-a-play')
    expect(matchChord(b, ['n'], false, player)).toBe('player-b-play')
    expect(matchChord(b, ['a'], false, player)).toBe('player-a-cue')
    expect(matchChord(b, ['h'], false, player)).toBe('player-b-cue')
    expect(matchChord(b, ['q'], false, player)).toBe('player-a-sync')
    expect(matchChord(b, ['y'], false, player)).toBe('player-b-sync')
    expect(['1', '2', '3', '4'].map((k) => matchChord(b, [k], false, player))).toEqual([
      'player-a-pad-a',
      'player-a-pad-b',
      'player-a-pad-c',
      'player-a-pad-d',
    ])
    expect(['6', '7', '8', '9'].map((k) => matchChord(b, [k], false, player))).toEqual([
      'player-b-pad-a',
      'player-b-pad-b',
      'player-b-pad-c',
      'player-b-pad-d',
    ])
    expect(matchChord(b, ['mod', 'enter'], false, player)).toBe('player-edit')
  })

  // Best with A orders the list by itself when a track loads on A, so there is no key to ask
  // for it: M, which used to open Match, is free again.
  it('has no key for Match any more', () => {
    expect(SHORTCUT_DEFAULTS.some((s) => s.id === 'player-match')).toBe(false)
    expect(matchChord(b, ['m'], false, player)).toBeNull()
  })

  it('leaves the keys to the rest of the app outside the player', () => {
    expect(matchChord(b, ['z'], false, 'track-list')).toBe('trim-start-clear')
    expect(matchChord(b, ['1'], false, null)).toBeNull()
    expect(matchChord(b, ['mod', 'enter'], false, 'track-list')).toBe('process-current')
  })

  it('never takes a key typed in a text field', () => {
    for (const chord of [['z'], ['1'], ['shift', 'left'], ['mod', 'enter']])
      expect(matchChord(b, chord, true, player) ?? '').not.toMatch(/^player-/)
  })

  it('lists every player key under its own heading, clear of the others', () => {
    const ids = SHORTCUT_DEFAULTS.filter((d) => d.scope === 'player').map((d) => d.id)
    expect(ids).toHaveLength(17)
    expect(SHORTCUT_DEFAULTS.filter((d) => d.group === 'player').map((d) => d.id)).toEqual(ids)
    expect(findConflicts(b)).toEqual([])
  })
})

describe('the prepare key', () => {
  const b = resolveBindings()

  it('sends to Prepare from a row, in Lista and in the player', () => {
    expect(matchChord(b, ['p'], false, ['track-list'])).toBe('add-to-prepare')
    expect(matchChord(b, ['p'], false, ['track-list', 'player'])).toBe('add-to-prepare')
  })

  it('keeps P trimming with the focus inside the trim section', () => {
    expect(matchChord(b, ['p'], false, ['trim', 'editor'])).toBe('trim-end-forward')
    expect(matchChord(b, ['p'], false, null)).toBe('trim-end-forward')
  })

  it('gives P back to the trim on a row where there is no Prepare', () => {
    expect(matchChord(withoutCommand(b, 'add-to-prepare'), ['p'], false, ['track-list'])).toBe(
      'trim-end-forward',
    )
    expect(b.get('add-to-prepare')).toEqual(['p'])
  })

  it('is no conflict with the trim key in Settings', () => {
    expect(findConflicts(b)).toEqual([])
  })
})
