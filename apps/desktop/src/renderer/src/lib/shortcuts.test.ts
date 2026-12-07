import { describe, expect, it } from 'vitest'
import { formatShortcut, shortcutsInText } from './shortcuts'

describe('formatShortcut', () => {
  it('writes a function key in capitals on both platforms', () => {
    expect(formatShortcut(['shift', 'f6'], true)).toBe('⇧F6')
    expect(formatShortcut(['shift', 'f6'], false)).toBe('Shift+F6')
  })

  it('stacks the mac glyphs with no separator, the native macOS style', () => {
    expect(formatShortcut(['mod', 'O'], true)).toBe('⌘O')
    expect(formatShortcut(['mod', 'shift', 'enter'], true)).toBe('⇧⌘↩')
    expect(formatShortcut(['mod', 'backspace'], true)).toBe('⌘⌫')
    expect(formatShortcut(['mod', ','], true)).toBe('⌘,')
  })

  it('spells the modifiers out joined with + off mac, because ⌘ and the glyphs are mac-only and read as gibberish on Windows', () => {
    expect(formatShortcut(['mod', 'O'], false)).toBe('Ctrl+O')
    expect(formatShortcut(['mod', 'shift', 'enter'], false)).toBe('Ctrl+Shift+Enter')
    expect(formatShortcut(['mod', 'backspace'], false)).toBe('Ctrl+Backspace')
    expect(formatShortcut(['mod', ','], false)).toBe('Ctrl+,')
  })

  // The canonical chords store keys lower-cased and use space/up/down tokens, so the
  // formatter must upper-case letters and glyph the named keys to read normally.
  it('upper-cases letters and renders the space/arrow tokens', () => {
    expect(formatShortcut(['mod', 'r'], true)).toBe('⌘R')
    expect(formatShortcut(['mod', 'shift', 'm'], false)).toBe('Ctrl+Shift+M')
    expect(formatShortcut(['space'], true)).toBe('␣')
    expect(formatShortcut(['up'], true)).toBe('↑')
    expect(formatShortcut(['down'], false)).toBe('↓')
    expect(formatShortcut(['shift', 'left'], true)).toBe('⇧←')
    expect(formatShortcut(['shift', 'right'], false)).toBe('Shift+→')
  })

  // Apple lists modifiers as ⌃ ⌥ ⇧ ⌘ in every menu, whatever order the chord was stored in,
  // so a recorded or default chord must read like the ones the user sees in macOS.
  it('writes mac modifiers in the Apple order whatever order the keys come in', () => {
    expect(formatShortcut(['mod', 'shift', 'f'], true)).toBe('⇧⌘F')
    expect(formatShortcut(['shift', 'mod', 'f'], true)).toBe('⇧⌘F')
    expect(formatShortcut(['mod', 'alt', 'x'], true)).toBe('⌥⌘X')
    expect(formatShortcut(['ctrl', 'mod', 'k'], true)).toBe('⌃⌘K')
    expect(formatShortcut(['mod', 'shift', 'alt', 'ctrl', 'k'], true)).toBe('⌃⌥⇧⌘K')
  })

  it('keeps the order given off mac', () => {
    expect(formatShortcut(['mod', 'shift', 'f'], false)).toBe('Ctrl+Shift+F')
    expect(formatShortcut(['shift', 'mod', 'f'], false)).toBe('Shift+Ctrl+F')
  })

  describe('modificadores alt y ctrl', () => {
    it('usa los glifos de macOS', () => {
      expect(formatShortcut(['alt', 'e'], true)).toBe('⌥E')
      expect(formatShortcut(['ctrl', 'e'], true)).toBe('⌃E')
      expect(formatShortcut(['mod', 'alt', 'shift', 'e'], true)).toBe('⌥⇧⌘E')
    })

    it('los deletrea fuera de macOS', () => {
      expect(formatShortcut(['alt', 'e'], false)).toBe('Alt+E')
      expect(formatShortcut(['mod', 'alt', 'e'], false)).toBe('Ctrl+Alt+E')
    })
  })
})

describe('shortcutsInText', () => {
  // Text written once for every platform (the changelog) uses the Mac glyphs, which read
  // as gibberish on Windows and Linux, so each chord is spelled out as the keys they press.
  it('spells the Mac chords in a sentence out with Ctrl, Alt and Shift off mac', () => {
    expect(shortcutsInText('⌘S guarda y ⇧⌘Z rehace.', 'win32')).toBe(
      'Ctrl+S guarda y Ctrl+Shift+Z rehace.',
    )
    expect(shortcutsInText('⌘⏎ convierte, ⌥E asigna y ⌘] avanza.', 'linux')).toBe(
      'Ctrl+Enter convierte, Alt+E asigna y Ctrl+] avanza.',
    )
    expect(shortcutsInText('con ⌘C/⌘V, ⌘+ agranda, ⌘← vuelve y (⌘K).', 'win32')).toBe(
      'con Ctrl+C/Ctrl+V, Ctrl++ agranda, Ctrl+← vuelve y (Ctrl+K).',
    )
  })

  it('names a modifier pressed alone, as with a click or the wheel', () => {
    expect(shortcutsInText('Arrástrala con ⌥ o usa ⌘+wheel.', 'win32')).toBe(
      'Arrástrala con Alt o usa Ctrl+wheel.',
    )
    expect(shortcutsInText('Arrastra con ⌥. Con ⌘, también.', 'win32')).toBe(
      'Arrastra con Alt. Con Ctrl, también.',
    )
  })

  // The Japanese changelog writes the wheel in kana, and a '+' joining ⌘ to any word must
  // stay a joiner, not become the key, or the reader is told to press Ctrl and +.
  it('joins a modifier to a word in any script', () => {
    expect(shortcutsInText('（または ⌘+ホイール）', 'win32')).toBe('（または Ctrl+ホイール）')
    expect(shortcutsInText('⌘+Élan', 'win32')).toBe('Ctrl+Élan')
  })

  // Electron's quit role has no accelerator on Windows, where a window closes with Alt+F4;
  // Linux keeps Ctrl+Q. Telling a Windows user to press Ctrl+Q would do nothing.
  it('names the way to quit that each system has', () => {
    expect(shortcutsInText('Un ⌘Q o un clic en la X', 'win32')).toBe('Un Alt+F4 o un clic en la X')
    expect(shortcutsInText('Un ⌘Q o un clic en la X', 'linux')).toBe('Un Ctrl+Q o un clic en la X')
  })

  // ⌘ and ⌃ are both Ctrl off the Mac, so a sentence that sets ⌃ apart from ⌘ (the Control
  // key that recording a shortcut used to ignore) would contradict itself once translated.
  it('leaves a sentence that names the Mac Control key as written', () => {
    const text = 'asignar ⌥E o ⌃E no pasaba nada: Surco solo entendía ⌘ y Mayús'
    expect(shortcutsInText(text, 'win32')).toBe(text)
  })

  it('leaves the text as written on mac', () => {
    expect(shortcutsInText('⇧⌘Z y ⌥', 'darwin')).toBe('⇧⌘Z y ⌥')
  })
})
