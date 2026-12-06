// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

// ShortcutsTab reads window.api.platform when it renders, so every test starts on macOS.
vi.hoisted(() => {
  ;(globalThis.window as unknown as { api: unknown }).api = { platform: 'darwin' }
})

import {
  findConflicts,
  resolveBindings,
  SHORTCUT_DEFAULTS,
} from '../../../../shared/shortcutDefaults'
import i18n from '../../i18n'
import { isMacOS } from '../../lib/platform'
import type { SyncedDraft } from '../../lib/settingsDraft'
import type { PatchSynced } from '../../lib/settingsTabs'
import { ShortcutsTab } from './ShortcutsTab'

afterEach(cleanup)

const synced: SyncedDraft = {
  shortcutOverrides: {},
} as SyncedDraft

function renderTab(patch: PatchSynced = vi.fn()): void {
  const bindings = resolveBindings(synced.shortcutOverrides, isMacOS())
  const conflictIds = new Set(findConflicts(bindings).flat())
  render(
    <ShortcutsTab synced={synced} patch={patch} bindings={bindings} conflictIds={conflictIds} />,
  )
}

describe('ShortcutsTab on Windows', () => {
  it('shows and records Ctrl chords on Windows, whichever platform the tab was first loaded under', () => {
    const mac = window.api
    ;(window as unknown as { api: { platform: string } }).api = { platform: 'win32' }
    try {
      const patch = vi.fn()
      renderTab(patch)
      expect(screen.getByTestId('shortcut-record-find-replace')).toHaveTextContent('Ctrl+H')
      fireEvent.click(screen.getByTestId('shortcut-record-find-replace'))
      fireEvent.keyDown(screen.getByTestId('shortcut-record-find-replace'), {
        key: 'j',
        code: 'KeyJ',
        ctrlKey: true,
      })
      expect(patch).toHaveBeenCalledWith('shortcutOverrides', { 'find-replace': ['mod', 'j'] })
    } finally {
      ;(window as unknown as { api: unknown }).api = mac
    }
  })
})

// The trim commands only fire with the focus on a silence-editor handle, unlike every
// other row in this tab — a user rebinding one of them needs to see that scope called
// out, not find it mixed in with the global commands as if 'a' worked everywhere.
describe('ShortcutsTab trim group', () => {
  it('lists the silence editor commands under their own group', () => {
    renderTab()
    expect(screen.getByTestId('shortcut-group-trim')).toBeInTheDocument()
    expect(screen.getByTestId('shortcut-row-trim-start-audition')).toBeInTheDocument()
  })

  it('keeps the global commands out of the trim group', () => {
    renderTab()
    const trimGroup = screen.getByTestId('shortcut-group-trim')
    expect(trimGroup.querySelector('[data-testid="shortcut-row-play"]')).toBeNull()
  })

  // A missing translation renders the key itself, so the panel printed
  // "settings.shortcuts.groupHintTrim" where the sentence belongs. Asserting no group
  // header leaks a raw key catches the next scope added without its heading.
  it('translates every group heading and hint', () => {
    renderTab()
    for (const group of screen.getAllByTestId(/^shortcut-group-/)) {
      expect(group.textContent).not.toContain('settings.shortcuts.')
    }
  })

  // "Tags · Track metadata" or "Playback · Listening to the track" says the heading twice.
  // A group keeps its line only when it says where the keys act or what the name covers.
  it('puts no line beside a group heading that only repeats it', () => {
    renderTab()
    for (const [group, line] of [
      ['tags', 'Track metadata'],
      ['convert', 'Convert and export'],
      ['playback', 'Listening to the track'],
      ['navigate', 'Moving around the app'],
    ]) {
      expect(screen.getByTestId(`shortcut-group-${group}`)).not.toHaveTextContent(line)
    }
    expect(screen.getByTestId('shortcut-group-trim')).toHaveTextContent(
      'While the trim section is open',
    )
  })
})

// The deck keys only work in the player, and Z or A mean something else elsewhere: they sit
// under their own heading that says so, rebindable like the rest.
describe('ShortcutsTab player group', () => {
  it("lists rekordbox's deck keys under the player, with where they act", () => {
    renderTab()
    const group = screen.getByTestId('shortcut-group-player')
    expect(group).toHaveTextContent(i18n.t('settings.shortcuts.groupPlayer'))
    expect(group).toHaveTextContent(i18n.t('settings.shortcuts.groupPlayerHint'))
    expect(screen.getByTestId('shortcut-record-player-load-a')).toHaveTextContent('⇧←')
    expect(screen.getByTestId('shortcut-record-player-a-play')).toHaveTextContent('Z')
    expect(screen.getByTestId('shortcut-title-player-b-pad-d')).toHaveTextContent(
      i18n.t('commands.playerBPadD'),
    )
    expect(screen.getByTestId('shortcut-record-player-match')).toHaveTextContent('M')
    expect(screen.getByTestId('shortcut-title-player-match')).toHaveTextContent(
      i18n.t('commands.playerMatch'),
    )
    expect(group.querySelectorAll('[data-testid^="shortcut-row-"]')).toHaveLength(18)
    expect(screen.queryByTestId('shortcuts-conflict')).toBeNull()
  })
})

// Doce filas seguidas sin ningún corte — convertir, añadir ficheros, buscar y reemplazar,
// revelar, ajustes, reproducir, pista siguiente — obligan a leer la lista entera para dar
// con una tecla. La paleta ya reparte estos mismos comandos por lo que hacen, así que el
// tab toma prestada esa clasificación en vez de inventar una segunda que acabaría
// divergiendo de ella.
describe('ShortcutsTab agrupa por función', () => {
  it('agrupa las filas por lo que hace el comando', () => {
    renderTab()
    expect(screen.getByTestId('shortcut-group-convert')).toBeInTheDocument()
    expect(screen.getByTestId('shortcut-group-playback')).toBeInTheDocument()
    expect(screen.getByTestId('shortcut-group-navigate')).toBeInTheDocument()
  })

  it('archiva cada comando en su grupo y en ningún otro', () => {
    renderTab()
    const convert = screen.getByTestId('shortcut-group-convert')
    expect(convert.querySelector('[data-testid="shortcut-row-process-current"]')).not.toBeNull()
    expect(convert.querySelector('[data-testid="shortcut-row-play"]')).toBeNull()
  })

  // Los saltos de sección y el menú de pista los ejecuta un componente, no el registro, así
  // que declaran su grupo en la tabla. Son navegación igualmente y van con el resto, no en
  // un cajón aparte.
  it('archiva con la navegación los comandos que ejecuta un componente', () => {
    renderTab()
    const navigate = screen.getByTestId('shortcut-group-navigate')
    expect(navigate.querySelector('[data-testid="shortcut-row-section-next"]')).not.toBeNull()
    expect(navigate.querySelector('[data-testid="shortcut-row-track-menu"]')).not.toBeNull()
  })

  // Nada puede escaparse de la agrupación: un comando sin sitio desaparecería del tab, y un
  // atajo que no se ve es uno que no se puede reasignar.
  it('no deja ningún comando sin grupo', () => {
    renderTab()
    for (const row of screen.getAllByTestId(/^shortcut-row-/)) {
      expect(row.closest('[data-testid^="shortcut-group-"]')).not.toBeNull()
    }
  })

  it('da una fila a cada comando de la tabla', () => {
    renderTab()
    for (const def of SHORTCUT_DEFAULTS) {
      expect(screen.getByTestId(`shortcut-row-${def.id}`)).toBeInTheDocument()
    }
  })
})

// The reset button shows only a "↺" glyph and its words lived in a hover tooltip, so a
// screen reader announced it as a bare arrow symbol with no hint of what it does.
it('names the reset button of an overridden shortcut for screen readers', () => {
  const overridden: SyncedDraft = { ...synced, shortcutOverrides: { play: ['alt', 'e'] } }
  const bindings = resolveBindings(overridden.shortcutOverrides)
  render(
    <ShortcutsTab
      synced={overridden}
      patch={vi.fn()}
      bindings={bindings}
      conflictIds={new Set()}
    />,
  )
  expect(screen.getByTestId('shortcut-reset-play')).toHaveAccessibleName(
    i18n.t('settings.shortcuts.reset'),
  )
})

// El reporte que originó esto: "option+E control+E o option+E no funciona, no hace
// nada". El chord no se formaba, así que el grabador descartaba la pulsación en
// silencio y el usuario no tenía forma de saber por qué.
it('graba una combinación con option', () => {
  const patch = vi.fn()
  renderTab(patch)
  const boton = screen.getByTestId('shortcut-record-play')
  fireEvent.click(boton)
  fireEvent.keyDown(boton, { key: '´', code: 'KeyE', altKey: true })
  expect(patch).toHaveBeenCalledWith(
    'shortcutOverrides',
    expect.objectContaining({ play: ['alt', 'e'] }),
  )
})

it('graba una combinación con control', () => {
  const patch = vi.fn()
  renderTab(patch)
  const boton = screen.getByTestId('shortcut-record-play')
  fireEvent.click(boton)
  fireEvent.keyDown(boton, { key: 'e', code: 'KeyE', ctrlKey: true })
  expect(patch).toHaveBeenCalledWith(
    'shortcutOverrides',
    expect.objectContaining({ play: ['ctrl', 'e'] }),
  )
})

// The count already sits in the confirmation ("Reset 2 shortcuts?"), the one place it
// decides anything; on the idle button it was a number to read for nothing.
describe('ShortcutsTab reset all', () => {
  it('names the action without a count until it asks to confirm', () => {
    const overrides = { add: ['mod', 'shift', 'x'], play: ['mod', 'p'] }
    const bindings = resolveBindings(overrides)
    render(
      <ShortcutsTab
        synced={{ shortcutOverrides: overrides } as unknown as SyncedDraft}
        patch={vi.fn()}
        bindings={bindings}
        conflictIds={new Set(findConflicts(bindings).flat())}
      />,
    )
    expect(screen.getByTestId('shortcuts-reset-all')).toHaveTextContent(/^Reset all$/)
    fireEvent.click(screen.getByTestId('shortcuts-reset-all'))
    expect(screen.getByTestId('shortcuts-reset-all-confirm')).toHaveTextContent(
      /^Reset 2 shortcuts\?$/,
    )
  })
})

// Recording shows a wordless "…" (the tab intro already explains the gesture) in the same
// button, so the box does not change; screen readers still hear the recording label.
describe('ShortcutsTab recording state', () => {
  it('keeps the same button, shows an ellipsis and names itself with the recording label', () => {
    renderTab()
    const idle = screen.getByTestId('shortcut-record-play')
    fireEvent.click(idle)
    const recording = screen.getByTestId('shortcut-record-play')
    expect(recording).toBe(idle)
    expect(recording).toHaveTextContent(/^…$/)
    expect(recording).toHaveAccessibleName(i18n.t('settings.shortcuts.recording'))
  })
})
