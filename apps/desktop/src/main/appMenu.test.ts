import { describe, expect, it, vi } from 'vitest'
import { MENU_TOOLS, type MenuTool } from '../shared/menuTools'
import { appMenuTemplate } from './appMenu'
import { createMenuT } from './i18n'

type Item = Electron.MenuItemConstructorOptions

function build(
  locale = 'en',
  mac = true,
  windows = false,
  toolsReady: ReadonlySet<MenuTool> = new Set(),
) {
  const run = vi.fn()
  const template = appMenuTemplate({
    appName: 'Surco',
    t: createMenuT(locale),
    accel: (id) => `accel:${id}`,
    run,
    checkForUpdates: vi.fn(),
    mac,
    windows,
    toolsReady,
    view: {
      listWaves: true,
      stackedWaves: true,
      listPositions: false,
      railNames: true,
      sidebar: true,
    },
  })
  return { template, run }
}

function menu(template: Item[], label: string): Item[] {
  const found = template.find((m) => m.label === label)
  if (!found) throw new Error(`no ${label} menu`)
  return found.submenu as Item[]
}

function click(item: Item): void {
  ;(item.click as (m: unknown, w: unknown, e: { triggeredByAccelerator?: boolean }) => void)(
    {},
    {},
    {},
  )
}

function itemFor(items: Item[], label: string): Item {
  const found = items.find((i) => i.label === label)
  if (!found) throw new Error(`no ${label} item`)
  return found
}

describe('appMenuTemplate', () => {
  // The Music review moved to the list's … menu, where it acts on the playlist open in the
  // source rail; the whole-library commands stay in the palette.
  it('keeps the Music review out of the File menu on every platform', () => {
    for (const mac of [true, false]) {
      const { template, run } = build('en', mac)
      for (const item of menu(template, 'File')) if (item.click) click(item)
      const ran = run.mock.calls.map((c) => c[0])
      expect(ran).not.toContain('music-review')
      expect(ran).not.toContain('music-duplicates')
    }
  })

  // The command follows the open source (the list, a rekordbox or a Music playlist), so its
  // label no longer names the list.
  it('reviews the list from the Tracks menu on every platform', () => {
    for (const mac of [true, false]) {
      const { template, run } = build('en', mac)
      click(itemFor(menu(template, 'Tracks'), 'Review metadata…'))
      expect(run).toHaveBeenCalledWith('list-review')
    }
  })

  it('reveals in File Explorer on Windows, where there is no Finder', () => {
    const { template, run } = build('en', false, true)
    const file = menu(template, 'File')
    expect(file.find((i) => i.label === 'Reveal in Finder')).toBeUndefined()
    click(itemFor(file, 'Show in File Explorer'))
    expect(run).toHaveBeenCalledWith('reveal')
  })

  it('has no Add to Apple Music where there is no Music to add to', () => {
    const file = menu(build('en', false).template, 'File')
    expect(file.find((i) => i.label === 'Add to Apple Music')).toBeUndefined()
  })

  // The toolbar gave up its Stats and Activity buttons and the palette button: the View
  // menu is where they are now, each with the shortcut the keymap owns.
  it('opens the palette, stats and activity from the View menu', () => {
    const { template, run } = build()
    const view = menu(template, 'View')
    const stats = itemFor(view, 'Stats')
    expect(stats.accelerator).toBe('accel:stats')
    click(stats)
    click(itemFor(view, 'Activity'))
    click(itemFor(view, 'Command palette'))
    expect(run.mock.calls.map((c) => c[0])).toEqual(['stats', 'activity', 'palette'])
  })

  // The toolbar gave up the backups icon (its running count read as files going to the
  // trash), so the View menu has to reach the panel, next to the other "what happened" one.
  it('opens the backups from the View menu', () => {
    const { template, run } = build()
    click(itemFor(menu(template, 'View'), 'Backups'))
    expect(run).toHaveBeenCalledWith('backups')
  })

  // Analyze quality left the toolbar; it runs on import by default and by hand from here.
  it('analyzes the quality of the list from the Tracks menu', () => {
    const { template, run } = build()
    const analyze = itemFor(menu(template, 'Tracks'), 'Analyze quality')
    expect(analyze.accelerator).toBe('accel:analyze-quality')
    click(analyze)
    expect(run).toHaveBeenCalledWith('analyze-quality')
  })

  // The list header dropped its row of list tools; each one is in a menu with the
  // shortcut the keymap owns, next to the ones that were already there.
  it('keeps every list tool the header gave up in the menus', () => {
    const { template, run } = build()
    const tracks = menu(template, 'Tracks')
    const file = menu(template, 'File')
    const selectAll = itemFor(tracks, 'Select all tracks')
    expect(selectAll.accelerator).toBe('accel:select-all')
    const fill = itemFor(tracks, 'Fill from file name, whole list…')
    expect(fill.accelerator).toBe('accel:fill-all')
    for (const item of [
      selectAll,
      fill,
      itemFor(file, 'Find & Replace…'),
      itemFor(file, 'Remove all'),
      itemFor(tracks, 'Move selection to Trash…'),
    ]) {
      click(item)
    }
    expect(run.mock.calls.map((c) => c[0])).toEqual([
      'select-all',
      'fill-all',
      'find-replace',
      'remove-all',
      'trash-selected',
    ])
  })

  it('reopens the last session from the File menu in every shipped language', () => {
    for (const locale of ['es', 'en', 'de', 'fr', 'pt-BR', 'ja', 'ca', 'it']) {
      const { template, run } = build(locale)
      const t = createMenuT(locale)
      click(itemFor(menu(template, t('file')), t('reopenLastSession')))
      expect(run).toHaveBeenCalledWith('reopen-last-session')
    }
    expect(createMenuT('es')('reopenLastSession')).toBe('Reabrir la última sesión')
    expect(createMenuT('en')('reopenLastSession')).toBe('Reopen last session')
  })

  // The record is on the turntable: under File or Tracks it read as something done to a file.
  it('opens the vinyl label from a Tools menu, and only there, in every shipped language', () => {
    for (const locale of ['es', 'en', 'de', 'fr', 'pt-BR', 'ja', 'ca', 'it']) {
      const { template, run } = build(locale)
      const t = createMenuT(locale)
      click(itemFor(menu(template, t('tools')), t('vinylLabel')))
      expect(run).toHaveBeenCalledWith('vinyl-label')
      expect(menu(template, t('file')).some((i) => i.label === t('vinylLabel'))).toBe(false)
    }
    expect(createMenuT('es')('tools')).toBe('Herramientas')
    expect(createMenuT('en')('tools')).toBe('Tools')
  })

  it('opens the recorder first of all the tools, in every shipped language', () => {
    for (const locale of ['es', 'en', 'de', 'fr', 'pt-BR', 'ja', 'ca', 'it']) {
      const { template, run } = build(locale)
      const t = createMenuT(locale)
      const [first] = menu(template, t('tools'))
      expect(first.label).toBe(t('recorder'))
      click(first)
      expect(run).toHaveBeenCalledWith('recorder')
    }
  })

  it('offers the recorder on Windows and not on Linux, which has none', () => {
    const labels = (windows: boolean): unknown[] =>
      menu(build('en', false, windows).template, 'Tools').map((i) => i.label)
    expect(labels(true)[0]).toBe('Record…')
    expect(labels(false)).not.toContain('Record…')
    expect(labels(false)[0]).toBe('Vinyl label…')
  })

  // Greyed out rather than gone, so a DJ learns the tool exists before having what it needs.
  it('keeps every tool in the Tools menu and greys out the ones that cannot be used', () => {
    const { template, run } = build('en', true, false, new Set(['split-side', 'export-usb']))
    const tools = menu(template, 'Tools').filter((i) => i.type !== 'separator')
    expect(tools.map((i) => [i.label, i.enabled !== false])).toEqual([
      ['Record…', true],
      ['Vinyl label…', true],
      ['Split into tracks…', true],
      ['Automatic session…', false],
      ['Export to USB…', true],
      ['Duplicates in Apple Music…', false],
    ])
    for (const item of tools) click(item)
    expect(run.mock.calls.map((c) => c[0])).toEqual(['recorder', 'vinyl-label', ...MENU_TOOLS])
  })

  it('leaves the Apple Music duplicates out where there is no Apple Music', () => {
    const { template } = build('en', false)
    expect(menu(template, 'Tools').some((i) => i.id === 'music-duplicates')).toBe(false)
  })

  it('fills the measured BPM and key from the Tracks menu in every shipped language', () => {
    for (const locale of ['es', 'en', 'de', 'fr', 'pt-BR', 'ja', 'ca', 'it']) {
      const { template, run } = build(locale)
      const t = createMenuT(locale)
      click(itemFor(menu(template, t('tracks')), t('fillMeasured')))
      expect(run).toHaveBeenCalledWith('fill-measured')
    }
    expect(createMenuT('en')('fillMeasured')).toBe('Fill in BPM and key')
  })

  // A custom View menu replaces Electron's default one, and with it went ⌘+ / ⌘- / ⌘0:
  // someone who needs larger text had no way to zoom the interface. The standard roles
  // bring the items and their accelerators back, with the labels the OS localises.
  it('lets the user zoom the interface from the View menu', () => {
    const { template } = build()
    const roles = menu(template, 'View').map((i) => i.role)
    expect(roles).toEqual(expect.arrayContaining(['resetZoom', 'zoomIn', 'zoomOut']))
  })

  it('names the Tracks menu and its items in every shipped language', () => {
    for (const locale of ['es', 'de', 'fr', 'pt-BR', 'ja', 'ca', 'it']) {
      const t = createMenuT(locale)
      const { template } = build(locale)
      expect(menu(template, t('tracks')).length).toBeGreaterThan(0)
      expect(t('stats')).not.toBe(createMenuT('en')('stats'))
    }
  })
})

// The list waves are a view choice like Finder's path bar: the View menu carries it with a
// tick that says the state, and the click goes through the same command as the right-click.
describe('View menu list waves', () => {
  it('ticks the waves while they are shown and toggles them through the command', () => {
    const { template, run } = build()
    const item = itemFor(menu(template, 'View'), 'Show Waveforms in List')
    expect(item.type).toBe('checkbox')
    expect(item.checked).toBe(true)
    click(item)
    expect(run).toHaveBeenCalledWith('toggle-list-waves')
  })
})

// The lanes over the decks cost the list 176 px, so the View menu offers them as a choice too.
describe('View menu stacked waves', () => {
  it('ticks the waves while they are shown and toggles them through the command', () => {
    const { template, run } = build()
    const item = itemFor(menu(template, 'View'), 'Stacked Waves')
    expect(item.type).toBe('checkbox')
    expect(item.checked).toBe(true)
    click(item)
    expect(run).toHaveBeenCalledWith('toggle-stacked-waves')
  })
})

// The playlist numbers are a view choice too, so the View menu carries them beside the waves.
describe('View menu playlist numbers', () => {
  it('ticks the numbers only while they are shown and toggles them through the command', () => {
    const { template, run } = build()
    const item = itemFor(menu(template, 'View'), 'Show Numbers')
    expect(item.type).toBe('checkbox')
    expect(item.checked).toBe(false)
    click(item)
    expect(run).toHaveBeenCalledWith('toggle-list-positions')
  })
})

describe('View menu rail names', () => {
  it('ticks the source names while they show and toggles them through the command', () => {
    const { template, run } = build()
    const item = itemFor(menu(template, 'View'), 'Show Source Names')
    expect(item.type).toBe('checkbox')
    expect(item.checked).toBe(true)
    click(item)
    expect(run).toHaveBeenCalledWith('toggle-rail-names')
  })
})

describe('View menu sidebar', () => {
  it("ticks the sidebar while it shows, with the keymap's shortcut, and toggles it through the command", () => {
    const { template, run } = build()
    const item = itemFor(menu(template, 'View'), 'Show Sidebar')
    expect(item.type).toBe('checkbox')
    expect(item.checked).toBe(true)
    expect(item.accelerator).toBe('accel:toggle-sidebar')
    click(item)
    expect(run).toHaveBeenCalledWith('toggle-sidebar')
  })

  it('carries the accelerator on Windows too, so the shortcut shows in the menu there', () => {
    const { template } = build('en', false, true)
    const item = itemFor(menu(template, 'View'), 'Show Sidebar')
    expect(item.accelerator).toBe('accel:toggle-sidebar')
  })
})
