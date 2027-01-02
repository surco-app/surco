import type { MenuTool } from '../shared/menuTools'
import type { createMenuT } from './i18n'
import { keymapMenuClick } from './menuCommand'

interface Params {
  appName: string
  t: ReturnType<typeof createMenuT>
  accel: (id: string) => string | undefined
  run: (id: string) => void
  checkForUpdates: () => void
  mac: boolean
  windows: boolean
  toolsReady: ReadonlySet<MenuTool>
  view: {
    listWaves: boolean
    stackedWaves: boolean
    listPositions: boolean
    railNames: boolean
    sidebar: boolean
  }
}

export function appMenuTemplate({
  appName,
  t,
  accel,
  run,
  checkForUpdates,
  mac,
  windows,
  toolsReady,
  view,
}: Params): Electron.MenuItemConstructorOptions[] {
  const keymapItem = (label: string, id: string): Electron.MenuItemConstructorOptions => ({
    label,
    accelerator: accel(id),
    registerAccelerator: false,
    click: keymapMenuClick(run, id),
  })
  const toolItem = (label: string, id: MenuTool): Electron.MenuItemConstructorOptions => ({
    id,
    label,
    enabled: toolsReady.has(id),
    click: () => run(id),
  })
  return [
    {
      label: appName,
      submenu: [
        { role: 'about' },
        { label: t('checkUpdates'), click: checkForUpdates },
        { type: 'separator' },
        keymapItem(t('settings'), 'settings'),
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: t('file'),
      submenu: [
        keymapItem(t('add'), 'add'),
        { label: t('reopenLastSession'), click: () => run('reopen-last-session') },
        keymapItem(t('info'), 'info'),
        // Reveal is renderer-owned like the others now (it used to register ⌘R itself):
        // its chord is configurable, so the keystroke must reach the keymap, not the menu.
        keymapItem(t(windows ? 'revealWin' : 'reveal'), 'reveal'),
        keymapItem(t('rename'), 'rename'),
        keymapItem(t('findReplace'), 'find-replace'),
        ...(mac ? [keymapItem(t('addAppleMusic'), 'add-apple-music')] : []),
        { type: 'separator' },
        keymapItem(t('processCurrent'), 'process-current'),
        keymapItem(t('processAll'), 'process-all'),
        { type: 'separator' },
        keymapItem(t('remove'), 'remove'),
        { label: t('removeAll'), click: () => run('remove-all') },
        { type: 'separator' },
        { role: 'close' },
      ],
    },
    { role: 'editMenu' },
    {
      label: t('tracks'),
      submenu: [
        keymapItem(t('selectAllTracks'), 'select-all'),
        keymapItem(t('fillAll'), 'fill-all'),
        { label: t('fillMeasured'), click: () => run('fill-measured') },
        keymapItem(t('reviewList'), 'list-review'),
        { type: 'separator' },
        keymapItem(t('analyzeQuality'), 'analyze-quality'),
        { type: 'separator' },
        keymapItem(t('trashSelected'), 'trash-selected'),
      ],
    },
    {
      label: t('view'),
      submenu: [
        {
          label: t('palette'),
          accelerator: 'CmdOrCtrl+K',
          registerAccelerator: false,
          click: keymapMenuClick(run, 'palette'),
        },
        { type: 'separator' },
        keymapItem(t('search'), 'search'),
        keymapItem(t('play'), 'play'),
        keymapItem(t('prev'), 'prev'),
        keymapItem(t('next'), 'next'),
        { type: 'separator' },
        keymapItem(t('stats'), 'stats'),
        { label: t('activity'), click: () => run('activity') },
        { label: t('backups'), click: () => run('backups') },
        { type: 'separator' },
        {
          ...keymapItem(t('sidebar'), 'toggle-sidebar'),
          type: 'checkbox',
          checked: view.sidebar,
        },
        {
          label: t('listWaves'),
          type: 'checkbox',
          checked: view.listWaves,
          click: () => run('toggle-list-waves'),
        },
        {
          label: t('stackedWaves'),
          type: 'checkbox',
          checked: view.stackedWaves,
          click: () => run('toggle-stacked-waves'),
        },
        {
          label: t('listPositions'),
          type: 'checkbox',
          checked: view.listPositions,
          click: () => run('toggle-list-positions'),
        },
        {
          label: t('railNames'),
          type: 'checkbox',
          checked: view.railNames,
          click: () => run('toggle-rail-names'),
        },
        { type: 'separator' },
        // Replacing Electron's default View menu dropped its zoom items, and with them the
        // only way to enlarge the interface; the roles restore ⌘+ / ⌘- / ⌘0 everywhere.
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: t('tools'),
      submenu: [
        ...(mac || windows ? [{ label: t('recorder'), click: () => run('recorder') }] : []),
        { label: t('vinylLabel'), click: () => run('vinyl-label') },
        toolItem(t('splitSide'), 'split-side'),
        { type: 'separator' },
        toolItem(t('newSession'), 'new-session'),
        toolItem(t('exportUsb'), 'export-usb'),
        ...(mac ? [toolItem(t('musicDuplicates'), 'music-duplicates')] : []),
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      label: t('help'),
      submenu: [
        { label: t('faq'), click: () => run('help') },
        { label: t('guide'), click: () => run('guide') },
        { label: t('setupAssistant'), click: () => run('onboarding') },
        { type: 'separator' },
        { label: t('website'), click: () => run('website') },
        { label: t('feedback'), click: () => run('feedback') },
      ],
    },
  ]
}
