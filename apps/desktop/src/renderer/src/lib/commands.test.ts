import { describe, expect, it, vi } from 'vitest'
import { DONATE_URL } from '../../../shared/donate'
import { SHORTCUT_DEFAULTS } from '../../../shared/shortcutDefaults'
import type { Settings, SourceNode } from '../../../shared/types'
import type { TrackItem } from '../types'
import {
  buildCommands,
  type Command,
  type CommandDeps,
  commandGroups,
  filterCommands,
  filterPlaylistCommands,
  filterTrackCommands,
  guideUrl,
  runCommand,
  trackLabel,
} from './commands'
import { holdPendingEdit } from './pendingEdits'
import { isClaimable } from './spaceClaim'

function cmd(id: string, title: string): Command {
  return { id, title, enabled: true, group: 'app', run: () => {} }
}

function track(overrides: Partial<TrackItem> = {}): TrackItem {
  return {
    id: 't1',
    inputPath: '/in/a.wav',
    fileName: 'a.wav',
    query: '',
    meta: {} as TrackItem['meta'],
    listLabel: 'a',
    status: 'done',
    outputPath: '/out/a.aiff',
    ...overrides,
  } as TrackItem
}

function makeDeps(overrides: Partial<CommandDeps> = {}): CommandDeps {
  return {
    tr: (k) => k,
    hintFor: () => '',
    platform: 'darwin',
    musicTab: false,
    tracks: [],
    visibleTracks: [],
    selected: null,
    selectedTracksCount: 0,
    selectionHidden: false,
    listHidden: false,
    settings: { outputFormat: 'aiff', searchProviders: ['discogs'], discogsToken: '' } as Settings,
    analysis: null,
    matching: null,
    autoMatchable: 0,
    canProcessSelected: false,
    canProcessAll: false,
    batching: false,
    canReviewList: false,
    cancelBatch: () => {},
    editorFormatRef: { current: null },
    editorDestinationPickRef: { current: null },
    editorNormalizeRef: { current: null },
    editorDeclickRef: { current: null },
    editorConvertLabelRef: { current: '' },
    editorLibraryRunRef: { current: null },
    trackSearchRef: { current: null },
    pickFiles: () => {},
    openListReview: vi.fn(),
    selectAll: () => {},
    moveRows: null,
    openMoveTo: null,
    askFillAll: () => {},
    moveSelection: () => {},
    stepTrackInField: () => {},
    jumpSelection: () => {},
    pageSelection: () => {},
    focusList: () => {},
    focusMatches: () => {},
    focusEditor: () => {},
    focusColumn: () => {},
    focusRegion: () => {},
    togglePlay: () => {},
    playerVisible: false,
    seek: () => {},
    processOne: () => {},
    askConvertAll: () => {},
    cancelAnalysis: () => {},
    analyzeAllQuality: () => {},
    allAnalyzed: false,
    cancelAutoMatch: () => {},
    enqueueAutoMatch: () => {},
    addTrackToAppleMusic: () => {},
    removeTrack: () => {},
    reveal: () => {},
    askClearAll: () => {},
    askTrashSuspects: () => {},
    askTrashSelected: () => {},
    bulkTracks: [],
    convertTracks: [],
    openSettings: () => {},
    openFindReplace: () => {},
    openStripNumbering: () => {},
    openExport: () => {},
    openRename: () => {},
    openSplitSide: () => {},
    openInfo: () => {},
    openActivity: () => {},
    openBackups: () => {},
    openTrackBackup: () => {},
    hasBackup: () => false,
    openHelp: () => {},
    openOnboarding: () => {},
    toggleLanguage: () => {},
    toggleTheme: () => {},
    toggleListWaves: () => {},
    toggleStackedWaves: () => {},
    toggleListPositions: () => {},
    toggleRailNames: () => {},
    toggleSidebar: () => {},
    togglePlayer: () => {},
    playerPick: null,
    clearMeta: () => {},
    deriveTags: () => {},
    numberTracks: () => {},
    applyTitleFormat: () => {},
    regenerateNames: () => {},
    trimDetected: () => {},
    titleFormatSet: false,
    undoMeta: () => {},
    canUndoMeta: () => false,
    redoMeta: () => {},
    canRedoMeta: () => false,
    canReopenLastSession: () => false,
    reopenLastSession: () => {},
    openRecorder: () => {},
    openVinylLabel: () => {},
    fillMeasured: () => {},
    acceptReview: () => {},
    fireConfetti: () => {},
    sources: [],
    selectSource: () => {},
    cueActionsRef: { current: null },
    newPlaylistRef: { current: null },
    prepareSelected: null,
    ...overrides,
  }
}

function commandById(deps: CommandDeps, id: string): Command {
  const c = buildCommands(deps).find((c) => c.id === id)
  if (!c) throw new Error(`command ${id} not found`)
  return c
}

// The native View menu runs the same command, so the palette and the menu cannot drift.
describe('toggle-list-positions', () => {
  it('turns the playlist numbers on or off from the palette', () => {
    const toggle = vi.fn()
    const command = commandById(makeDeps({ toggleListPositions: toggle }), 'toggle-list-positions')
    expect(command.enabled).toBe(true)
    command.run()
    expect(toggle).toHaveBeenCalledTimes(1)
  })
})

const commands = [
  cmd('add', 'Añadir archivos'),
  cmd('settings', 'Ajustes'),
  cmd('all', 'Procesar todo'),
]

describe('Music review commands', () => {
  it('registers the Music review only where it can run', () => {
    const open = vi.fn()
    const mac = buildCommands(makeDeps({ openMusicReview: open }))
    runCommand(mac, 'music-duplicates')
    expect(open).toHaveBeenCalledWith('duplicates')
    runCommand(mac, 'music-review')
    expect(open).toHaveBeenCalledWith('all')
    expect(
      buildCommands(makeDeps({ openMusicReview: undefined })).some((c) => c.id === 'music-review'),
    ).toBe(false)
  })

  // The palette and the list's menu decide with one rule (App's canReviewList: something
  // to review for the open target and no conversion running). Rows on screen are not that:
  // a Music playlist whose rows have no Music entry showed rows and opened nothing.
  it('offers the list review by the same rule as the list menu', () => {
    const open = vi.fn()
    const find = (deps: Partial<CommandDeps>) =>
      buildCommands(makeDeps({ openListReview: open, ...deps })).find((c) => c.id === 'list-review')
    expect(find({ tracks: [track()], canReviewList: false })?.enabled).toBe(false)
    expect(find({ tracks: [], canReviewList: true })?.enabled).toBe(true)
    const ready = buildCommands(
      makeDeps({ openListReview: open, canReviewList: true, platform: 'win32' }),
    )
    runCommand(ready, 'list-review')
    expect(open).toHaveBeenCalledTimes(1)
  })

  // Off macOS and Windows, or without a rekordbox collection, nothing would make it work:
  // not registered rather than shown disabled.
  it('offers the USB export only where it exists', () => {
    expect(buildCommands(makeDeps()).some((c) => c.id === 'export-usb')).toBe(false)
    const open = vi.fn()
    commandById(makeDeps({ openUsbExport: open }), 'export-usb').run()
    expect(open).toHaveBeenCalled()
  })
})

describe('buildCommands tracks with no file', () => {
  it('offers them only on the tab of a DJ program', () => {
    expect(buildCommands(makeDeps()).some((c) => c.id === 'lost-files')).toBe(false)
    const open = vi.fn()
    commandById(makeDeps({ openLostFiles: open }), 'lost-files').run()
    expect(open).toHaveBeenCalledOnce()
  })
})

describe('buildCommands automatic session', () => {
  it('offers the automatic session only where a playlist can be written', () => {
    expect(buildCommands(makeDeps()).some((c) => c.id === 'new-session')).toBe(false)
    const open = vi.fn()
    commandById(makeDeps({ openSessionWizard: open }), 'new-session').run()
    expect(open).toHaveBeenCalledOnce()
  })

  it('files it with the library commands and keeps it enabled', () => {
    const command = commandById(makeDeps({ openSessionWizard: vi.fn() }), 'new-session')
    expect(command.group).toBe('library')
    expect(command.enabled).toBe(true)
    expect(commandGroups().get('new-session')).toBe('library')
  })
})

describe('buildCommands library sources', () => {
  const ids = (deps: Partial<CommandDeps>) =>
    buildCommands(makeDeps(deps))
      .map((c) => c.id)
      .filter((id) => id.startsWith('source-'))

  it('offers one jump per source the rail draws, and none when the rail is not drawn', () => {
    expect(ids({ sources: [] })).toEqual([])
    expect(ids({ sources: ['rekordbox', 'traktor'] })).toEqual([
      'source-tracks',
      'source-rekordbox',
      'source-traktor',
    ])
  })

  it('names each source the way the rail does', () => {
    const tr = (k: string, o?: Record<string, unknown>) => (o ? `${k}(${o.name})` : k)
    const titles = buildCommands(makeDeps({ tr, sources: ['engine'] }))
      .filter((c) => c.id.startsWith('source-'))
      .map((c) => c.title)
    expect(titles).toEqual([
      'commands.goToSource(sources.workingList)',
      'commands.goToSource(sources.engine)',
    ])
  })

  it('selects the source exactly as a click on its rail icon does', () => {
    const selectSource = vi.fn()
    const commands = buildCommands(makeDeps({ sources: ['appleMusic'], selectSource }))
    runCommand(commands, 'source-appleMusic')
    expect(selectSource).toHaveBeenLastCalledWith('appleMusic')
    runCommand(commands, 'source-tracks')
    expect(selectSource).toHaveBeenLastCalledWith(null)
  })
})

describe('buildCommands cue auto mark', () => {
  it('is offered only while the editor shows its auto mark button for the selection', () => {
    expect(buildCommands(makeDeps()).some((c) => c.id === 'cues-auto-mark-selected')).toBe(false)
    const autoMarkSelected = vi.fn()
    const c = commandById(makeDeps({ autoMarkSelected }), 'cues-auto-mark-selected')
    expect(c.title).toBe('editor.cues.auto.selected')
    c.run()
    expect(autoMarkSelected).toHaveBeenCalledTimes(1)
  })
})

describe('buildCommands cue editor full screen', () => {
  it('opens the cue editor full screen from ⌘⇧C, and only while the selected track has cues to edit', () => {
    expect(commandById(makeDeps(), 'cues-open-full').enabled).toBe(false)
    const openCuesFull = vi.fn()
    const c = commandById(makeDeps({ openCuesFull }), 'cues-open-full')
    expect(c.title).toBe('commands.cuesOpenFull')
    c.run()
    expect(openCuesFull).toHaveBeenCalledTimes(1)
    expect(SHORTCUT_DEFAULTS.find((d) => d.id === 'cues-open-full')?.chord).toEqual([
      'mod',
      'shift',
      'c',
    ])
  })
})

describe('buildCommands cue batch save', () => {
  it('is offered only while the cue editor shows its batch save button', () => {
    expect(buildCommands(makeDeps()).some((c) => c.id === 'cues-save-all')).toBe(false)
    expect(
      buildCommands(makeDeps({ cueActionsRef: { current: {} } })).some(
        (c) => c.id === 'cues-save-all',
      ),
    ).toBe(false)
  })

  it('names the target as the button does and runs the button own save', () => {
    const run = vi.fn()
    const saveAll = { label: 'Guardar 3 pistas en Traktor', saving: false, run }
    const c = commandById(makeDeps({ cueActionsRef: { current: { saveAll } } }), 'cues-save-all')
    expect(c.title).toBe('Guardar 3 pistas en Traktor')
    expect(c.enabled).toBe(true)
    c.run()
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('stays disabled while that save is running, as the button does', () => {
    const saveAll = { label: 'x', saving: true, run: vi.fn() }
    expect(
      commandById(makeDeps({ cueActionsRef: { current: { saveAll } } }), 'cues-save-all').enabled,
    ).toBe(false)
  })
})

describe('buildCommands cue clear all', () => {
  it('is offered only while the full screen cue editor shows its Clear all', () => {
    expect(buildCommands(makeDeps()).some((c) => c.id === 'cues-clear-all')).toBe(false)
    expect(
      buildCommands(makeDeps({ cueActionsRef: { current: {} } })).some(
        (c) => c.id === 'cues-clear-all',
      ),
    ).toBe(false)
  })

  it('runs the button own clear and follows its disabled state', () => {
    const run = vi.fn()
    const deps = (enabled: boolean) =>
      makeDeps({ cueActionsRef: { current: { clearAll: { enabled, run } } } })
    expect(commandById(deps(false), 'cues-clear-all').enabled).toBe(false)
    const c = commandById(deps(true), 'cues-clear-all')
    expect(c.title).toBe('editor.cues.clearAll')
    expect(c.enabled).toBe(true)
    c.run()
    expect(run).toHaveBeenCalledTimes(1)
  })
})

describe('buildCommands new playlist', () => {
  it('is offered only while the open library tab can be edited', () => {
    expect(buildCommands(makeDeps()).some((c) => c.id === 'new-playlist')).toBe(false)
  })

  it('names the open library and runs the tree own Nueva playlist', () => {
    const run = vi.fn()
    const tr = (k: string, o?: Record<string, unknown>) => (o ? `${k}(${o.name})` : k)
    const c = commandById(
      makeDeps({ tr, newPlaylistRef: { current: { source: 'rekordbox', run } } }),
      'new-playlist',
    )
    expect(c.title).toBe('commands.newPlaylist(sources.rekordbox)')
    expect(c.enabled).toBe(true)
    c.run()
    expect(run).toHaveBeenCalledTimes(1)
  })
})

describe('runCommand pending field text', () => {
  // A command can read or write the open track in the same keystroke that a field is still
  // holding typed text for its pause; the text has to reach the track before the command
  // looks at it, or ⌘⏎ converts the old title.
  it('commits text still being typed before the command runs', () => {
    const order: string[] = []
    const release = holdPendingEdit(() => order.push('flush'))
    try {
      runCommand([{ ...cmd('x', 'X'), run: () => order.push('run') }], 'x')
    } finally {
      release()
    }
    expect(order).toEqual(['flush', 'run'])
  })
})

describe('guideUrl', () => {
  // The web guide ships per-language at distinct paths, so a Spanish user must
  // not be dropped on the English page (and vice versa) when they open it.
  it('sends Spanish users to the Spanish guide', () => {
    expect(guideUrl('es')).toBe('https://getsurco.app/guia')
  })

  it('sends every other locale to the English guide', () => {
    expect(guideUrl('en')).toBe('https://getsurco.app/en/guide')
    expect(guideUrl('fr')).toBe('https://getsurco.app/en/guide')
  })
})

describe('filterCommands', () => {
  // Spanish (and French, Portuguese…) command titles carry accents the user won't
  // bother typing in a quick launcher: "titulo" must find "título", and an accented
  // query must still find an unaccented title.
  it('matches ignoring accents in both the query and the title', () => {
    const cmds = [cmd('apply-title-format', 'Aplicar el formato del título a la selección')]
    expect(filterCommands(cmds, 'titulo', {}).map((c) => c.id)).toEqual(['apply-title-format'])
    expect(filterCommands(cmds, 'formáto', {}).map((c) => c.id)).toEqual(['apply-title-format'])
  })

  it('finds a command by the word people use for it, not only by its title', () => {
    const cmds = [{ ...cmd('rename', 'Generar nombre del archivo…'), keywords: 'renombrar' }]
    expect(filterCommands(cmds, 'renombrar', {}).map((c) => c.id)).toEqual(['rename'])
  })

  it('returns every command when the query is empty, so the menu is browsable', () => {
    expect(filterCommands(commands, '').map((c) => c.id)).toEqual(['add', 'settings', 'all'])
  })

  it('matches case-insensitively on a substring of the title', () => {
    expect(filterCommands(commands, 'proc').map((c) => c.id)).toEqual(['all'])
    expect(filterCommands(commands, 'AJUSTES').map((c) => c.id)).toEqual(['settings'])
  })

  it('ignores surrounding whitespace in the query', () => {
    expect(filterCommands(commands, '  add ').map((c) => c.id)).toEqual([])
    expect(filterCommands(commands, '  añadir ').map((c) => c.id)).toEqual(['add'])
  })

  it('returns nothing when no title matches', () => {
    expect(filterCommands(commands, 'zzz')).toEqual([])
  })

  // Frecency: among the commands that match the query, the ones the user runs most
  // rise to the top. "Clear the list" beats "Clear metadata" when it's used more, even
  // though it's declared later — so the habitual choice lands under the cursor.
  it('orders matches by usage count so the most-used command leads', () => {
    const cmds = [cmd('clear-meta', 'Clear metadata'), cmd('clear-list', 'Clear the list')]
    const ordered = filterCommands(cmds, 'clear', { 'clear-list': 5, 'clear-meta': 1 })
    expect(ordered.map((c) => c.id)).toEqual(['clear-list', 'clear-meta'])
  })

  // A tie (or two never-used commands) keeps the declarative order, so the list stays
  // predictable instead of shuffling arbitrarily.
  it('falls back to declarative order when usage is equal', () => {
    const cmds = [cmd('clear-meta', 'Clear metadata'), cmd('clear-list', 'Clear the list')]
    expect(filterCommands(cmds, 'clear', {}).map((c) => c.id)).toEqual(['clear-meta', 'clear-list'])
    expect(
      filterCommands(cmds, 'clear', { 'clear-meta': 3, 'clear-list': 3 }).map((c) => c.id),
    ).toEqual(['clear-meta', 'clear-list'])
  })

  // An empty query stays in declarative order regardless of usage: the browsable menu
  // the user has memorized must not reshuffle just because some commands are used more.
  it('keeps declarative order for an empty query even with usage data', () => {
    expect(filterCommands(commands, '', { all: 99 }).map((c) => c.id)).toEqual([
      'add',
      'settings',
      'all',
    ])
  })
})

function meta(artist: string, title: string): TrackItem['meta'] {
  return { artist, title } as TrackItem['meta']
}

describe('trackLabel', () => {
  it('joins artist and title when both are present', () => {
    expect(trackLabel(track({ meta: meta('Daft Punk', 'Da Funk') }))).toBe('Daft Punk — Da Funk')
  })

  it('falls back to whichever of title, artist or list label exists', () => {
    expect(trackLabel(track({ meta: meta('', 'Da Funk') }))).toBe('Da Funk')
    expect(trackLabel(track({ meta: meta('', ''), listLabel: 'rawfile' }))).toBe('rawfile')
  })
})

describe('filterTrackCommands', () => {
  const tracks = [
    track({ id: 't1', meta: meta('Daft Punk', 'Da Funk') }),
    track({ id: 't2', meta: meta('Justice', 'Genesis') }),
    track({ id: 't3', meta: meta('', ''), listLabel: 'untitled-daft-demo' }),
  ]

  it('returns nothing for an empty query, so ⌘K stays a command launcher until you type', () => {
    expect(filterTrackCommands(tracks, '  ', () => {})).toEqual([])
  })

  it('matches case-insensitively across artist, title and the frozen list label', () => {
    expect(filterTrackCommands(tracks, 'daft', () => {}).map((c) => c.id)).toEqual([
      'goto:t1',
      'goto:t3',
    ])
    expect(filterTrackCommands(tracks, 'GENESIS', () => {}).map((c) => c.id)).toEqual(['goto:t2'])
  })

  it('jumps to the track id when its result runs', () => {
    const goToTrack = vi.fn()
    filterTrackCommands(tracks, 'justice', goToTrack)[0].run()
    expect(goToTrack).toHaveBeenCalledWith('t2')
  })

  it('caps the results so a broad query cannot flood the palette', () => {
    const many = Array.from({ length: 20 }, (_, i) =>
      track({ id: `m${i}`, meta: meta('Mix', `Track ${i}`) }),
    )
    expect(filterTrackCommands(many, 'mix', () => {}).length).toBe(8)
  })
})

describe('filterPlaylistCommands', () => {
  const node = (id: string, name: string, kind: 'folder' | 'playlist', children?: SourceNode[]) =>
    ({ id, name, kind, count: 0, children }) as SourceNode
  const trees = [
    {
      source: 'rekordbox' as const,
      name: 'rekordbox',
      tree: [
        node('f', 'Cárcel', 'folder', [node('p1', 'Peak time', 'playlist')]),
        node('p2', 'Cantaditas', 'playlist'),
      ],
    },
    { source: 'traktor' as const, name: 'Traktor', tree: [node('p3', 'carcer edits', 'playlist')] },
  ]

  it('returns nothing until something is typed, so browsing ⌘K stays the command catalogue', () => {
    expect(filterPlaylistCommands(trees, ' ', () => {})).toEqual([])
  })

  // People remember the playlist, not which program holds it, and often not the accents:
  // the folder a playlist sits in counts as part of its name.
  it('finds playlists across every source by their name or their folders, without accents', () => {
    const found = filterPlaylistCommands(trees, 'carcel', () => {})
    expect(found.map((c) => c.title)).toEqual(['rekordbox › Cárcel › Peak time'])
    expect(filterPlaylistCommands(trees, 'carce', () => {}).map((c) => c.title)).toEqual([
      'Traktor › carcer edits',
      'rekordbox › Cárcel › Peak time',
    ])
    expect(found[0].group).toBe('playlists')
  })

  // A big folder named like the query must not fill every slot: playlists named like it
  // come first, and each source keeps a share so one library cannot hide the others.
  it('puts playlists named like the query first and gives every source a share', () => {
    const many = (prefix: string) =>
      Array.from({ length: 10 }, (_, i) => node(`${prefix}${i}`, `${i}`, 'playlist'))
    const crowded = [
      {
        source: 'appleMusic' as const,
        name: 'Music',
        tree: [node('m', 'Cantaditas', 'folder', many('m'))],
      },
      {
        source: 'rekordbox' as const,
        name: 'rekordbox',
        tree: [
          node('r', 'CANTADITAS', 'folder', many('r')),
          node('x', 'Cantaditas 98', 'playlist'),
        ],
      },
    ]
    const titles = filterPlaylistCommands(crowded, 'canta', () => {}).map((c) => c.title)
    expect(titles[0]).toBe('rekordbox › Cantaditas 98')
    expect(titles).toHaveLength(8)
    expect(titles.filter((t) => t.startsWith('Music')).length).toBeGreaterThan(0)
    expect(titles.filter((t) => t.startsWith('rekordbox › CANTADITAS')).length).toBeGreaterThan(0)
  })

  it('never offers a folder as a place to open', () => {
    expect(filterPlaylistCommands(trees, 'cárcel', () => {}).map((c) => c.title)).not.toContain(
      'rekordbox › Cárcel',
    )
  })

  it('opens the playlist in its own source when its result runs', () => {
    const open = vi.fn()
    filterPlaylistCommands(trees, 'peak', open)[0].run()
    expect(open).toHaveBeenCalledWith('rekordbox', expect.objectContaining({ id: 'p1' }), [
      'Cárcel',
    ])
  })
})

describe('runCommand', () => {
  // The palette, the keyboard shortcuts and the native menu all trigger actions
  // by command id. Routing them through one runner keeps the three in sync and
  // enforces the `enabled` gate in a single place, so a disabled action can
  // never fire no matter which surface invoked it.
  it('runs the matching command when it is enabled', () => {
    const run = vi.fn()
    runCommand([{ id: 'add', title: '', enabled: true, group: 'library', run }], 'add')
    expect(run).toHaveBeenCalledOnce()
  })

  it('never runs a disabled command', () => {
    const run = vi.fn()
    runCommand([{ id: 'add', title: '', enabled: false, group: 'library', run }], 'add')
    expect(run).not.toHaveBeenCalled()
  })

  it('does nothing for an unknown id', () => {
    const run = vi.fn()
    runCommand([{ id: 'add', title: '', enabled: true, group: 'library', run }], 'missing')
    expect(run).not.toHaveBeenCalled()
  })

  // The menu's Help → Setup assistant re-opens the wizard through the same registry
  // the palette uses, so both entry points can never drift.
  it('opens the onboarding wizard from the onboarding command', () => {
    const openOnboarding = vi.fn()
    runCommand(buildCommands(makeDeps({ openOnboarding })), 'onboarding')
    expect(openOnboarding).toHaveBeenCalledOnce()
  })
})

describe('buildCommands convert editing the original', () => {
  it('converts the selected track over its original this once, without stepping on', () => {
    const processOne = vi.fn((_id, _f, _n, _d, _dk, onStarted?: () => void) => onStarted?.())
    const moveSelection = vi.fn()
    const cmd = commandById(
      makeDeps({ selected: track(), canProcessSelected: true, processOne, moveSelection }),
      'convert-edit-original',
    )
    expect(cmd.title).toBe('commands.convertEditOriginal')
    cmd.run()
    expect(processOne).toHaveBeenCalledWith('t1', undefined, undefined, 'overwrite', undefined)
    expect(moveSelection).not.toHaveBeenCalled()
  })

  it('follows the convert button: one track that can be converted', () => {
    const enabled = (deps: Partial<CommandDeps>) =>
      commandById(makeDeps({ selected: track(), ...deps }), 'convert-edit-original').enabled
    expect(enabled({ canProcessSelected: false })).toBe(false)
    expect(enabled({ canProcessSelected: true, selectedTracksCount: 2 })).toBe(false)
    expect(enabled({ canProcessSelected: true, selectedTracksCount: 1 })).toBe(true)
  })
})

// A library track has no destination: Edit the original is not among its commands, as it is
// not in its button's menu.
describe('buildCommands for a library track', () => {
  it('does not offer Edit the original for a track a library uses', () => {
    const ids = (selected: ReturnType<typeof track>) =>
      buildCommands(makeDeps({ selected, canProcessSelected: true })).map((c) => c.id)
    expect(ids({ ...track(), programs: ['rekordbox'] })).not.toContain('convert-edit-original')
    expect(ids({ ...track(), held: 'listed' })).not.toContain('convert-edit-original')
    expect(ids(track())).toContain('convert-edit-original')
  })

  // Over several picked tracks it is hidden only when every one of them is a library track;
  // a loose one in the selection is what the command would act on.
  it('hides Edit the original only when every selected track is a library one', () => {
    const library = { ...track(), programs: ['rekordbox' as const] }
    const loose = { ...track(), id: 't2' }
    const ids = (bulkTracks: TrackItem[]) =>
      buildCommands(
        makeDeps({
          selected: library,
          selectedTracksCount: 2,
          bulkTracks,
          canProcessSelected: true,
        }),
      ).map((c) => c.id)
    expect(ids([library, { ...library, id: 't3' }])).not.toContain('convert-edit-original')
    expect(ids([library, loose])).toContain('convert-edit-original')
  })

  // The palette adds to Music no more than the done footer does: never a library track Music
  // does not list. A Music row keeps it, since that updates its own entry.
  it('does not offer the Apple Music add for a library track that is not from Music', () => {
    const offered = (selected: TrackItem) =>
      buildCommands(makeDeps({ platform: 'darwin', selected })).some(
        (c) => c.id === 'add-apple-music',
      )
    expect(offered({ ...track(), programs: ['traktor'] })).toBe(false)
    expect(offered({ ...track(), held: 'listed' })).toBe(false)
    expect(offered({ ...track(), fromAppleMusic: true })).toBe(true)
    expect(offered(track())).toBe(true)
  })
})

describe('buildCommands convert-and-advance', () => {
  // ⌘⏎ kicks off the current track's conversion (which runs in the background) and moves
  // to the next track, so the shortcut works through the crate without a manual step. The
  // advance rides processOne's onStarted callback so an in-place overwrite confirms first:
  // it fires when the run actually commits, not while a confirm dialog is still open.
  it('processes the selected track then advances the selection when the run starts', () => {
    // Fire onStarted synchronously, standing in for a conversion that starts with no confirm.
    const processOne = vi.fn((_id, _f, _n, _d, _dk, onStarted?: () => void) => onStarted?.())
    const moveSelection = vi.fn()
    const cmd = commandById(
      makeDeps({ selected: track(), canProcessSelected: true, processOne, moveSelection }),
      'process-current',
    )
    cmd.run()
    expect(processOne).toHaveBeenCalledWith(
      't1',
      undefined,
      undefined,
      undefined,
      undefined,
      expect.any(Function),
    )
    expect(moveSelection).toHaveBeenCalledWith(1)
  })

  // A cancelled overwrite confirm never calls onStarted, so the selection must stay put —
  // the shortcut can't step past a track whose conversion the user just declined.
  it('leaves the selection put when the run never starts (confirm cancelled)', () => {
    const processOne = vi.fn() // never invokes onStarted
    const moveSelection = vi.fn()
    const cmd = commandById(
      makeDeps({ selected: track(), canProcessSelected: true, processOne, moveSelection }),
      'process-current',
    )
    cmd.run()
    expect(moveSelection).not.toHaveBeenCalled()
  })

  // With a library copy found, the body updates or replaces it, so ⌘⏎ must do what the body
  // says: a plain convert would add a second copy beside the one the user meant to act on.
  it('runs the library copy action on ⌘⏎ instead of converting', () => {
    const run = vi.fn((onStarted?: () => void) => onStarted?.())
    const processOne = vi.fn()
    const moveSelection = vi.fn()
    const cmd = commandById(
      makeDeps({
        selected: track(),
        canProcessSelected: true,
        processOne,
        moveSelection,
        editorLibraryRunRef: { current: run },
      }),
      'process-current',
    )
    cmd.run()
    expect(run).toHaveBeenCalledWith(expect.any(Function))
    expect(processOne).not.toHaveBeenCalled()
    expect(moveSelection).toHaveBeenCalledWith(1)
  })
})

describe('buildCommands ⌘⏎ over a selection', () => {
  // With several tracks picked, ⌘⏎ converted only the open one and stepped on, while the
  // header's button converted the selection: two Converts with different reach over the
  // same pick. The user chose the selection (06/11).
  it('converts the whole selection instead of the open track when several are picked', () => {
    const askConvertAll = vi.fn()
    const processOne = vi.fn()
    const picked = [track({ id: 'p1' }), track({ id: 'p2' })]
    const cmd = commandById(
      makeDeps({
        selected: picked[0],
        selectedTracksCount: 2,
        canProcessSelected: true,
        canProcessAll: true,
        convertTracks: picked,
        askConvertAll,
        processOne,
      }),
      'process-current',
    )
    expect(cmd.enabled).toBe(true)
    cmd.run()
    expect(askConvertAll).toHaveBeenCalledWith(picked, undefined, undefined, undefined, undefined)
    expect(processOne).not.toHaveBeenCalled()
  })

  it('follows the selection gate, not the open track, when several are picked', () => {
    const cmd = commandById(
      makeDeps({
        selected: track(),
        selectedTracksCount: 2,
        canProcessSelected: true,
        canProcessAll: false,
      }),
      'process-current',
    )
    expect(cmd.enabled).toBe(false)
  })
})

describe('buildCommands process-all toggle', () => {
  // Like the sweep commands, 'process-all' flips meaning mid-run: a misfired Convert
  // all must be cancellable from the same palette entry that started it, instead of
  // running unstoppably to the end of the crate.
  it('cancels the running batch instead of starting another', () => {
    const cancelBatch = vi.fn()
    const askConvertAll = vi.fn()
    const cmd = commandById(
      makeDeps({ batching: true, canProcessAll: false, cancelBatch, askConvertAll }),
      'process-all',
    )
    expect(cmd.enabled).toBe(true)
    cmd.run()
    expect(cancelBatch).toHaveBeenCalledOnce()
    expect(askConvertAll).not.toHaveBeenCalled()
  })
})

// Replace in library is picked in the open track's menu, or the selection's the editor shows.
// Carried onto a Convert all over the whole list, every library row in it was replaced with
// nothing on screen saying Replace: there the pick counts as none, so they are copied.
describe('buildCommands process-all with Replace in library picked', () => {
  const open = track({ id: 'open', programs: ['rekordbox'] })
  const other = track({ id: 'other', programs: ['rekordbox'] })

  it('runs a list-wide Convert all as if nothing was picked', () => {
    const askConvertAll = vi.fn()
    commandById(
      makeDeps({
        canProcessAll: true,
        askConvertAll,
        selected: open,
        selectedTracksCount: 1,
        convertTracks: [open, other],
        editorDestinationPickRef: { current: 'library' },
      }),
      'process-all',
    ).run()
    expect(askConvertAll).toHaveBeenCalledWith(
      [open, other],
      undefined,
      undefined,
      undefined,
      undefined,
    )
  })

  it('keeps the pick for the selection the editor shows', () => {
    const askConvertAll = vi.fn()
    commandById(
      makeDeps({
        canProcessAll: true,
        askConvertAll,
        selected: open,
        selectedTracksCount: 2,
        convertTracks: [open, other],
        editorDestinationPickRef: { current: 'library' },
      }),
      'process-all',
    ).run()
    expect(askConvertAll).toHaveBeenCalledWith(
      [open, other],
      undefined,
      undefined,
      'library',
      undefined,
    )
  })

  // The body acts on another program's copy and hides the destinations, so Replace in library
  // is on no screen: over the open track alone the palette runs what the body and ⌘⏎ run.
  it('runs the body copy action for the open track alone when the body acts on the copy', () => {
    const askConvertAll = vi.fn()
    const run = vi.fn()
    commandById(
      makeDeps({
        canProcessAll: true,
        askConvertAll,
        selected: open,
        selectedTracksCount: 1,
        convertTracks: [open],
        editorDestinationPickRef: { current: 'library' },
        editorLibraryRunRef: { current: run },
      }),
      'process-all',
    ).run()
    expect(run).toHaveBeenCalledOnce()
    expect(askConvertAll).not.toHaveBeenCalled()
  })

  it('still converts the whole list when the open track body acts on a copy', () => {
    const askConvertAll = vi.fn()
    const run = vi.fn()
    commandById(
      makeDeps({
        canProcessAll: true,
        askConvertAll,
        selected: open,
        selectedTracksCount: 1,
        convertTracks: [open, other],
        editorLibraryRunRef: { current: run },
      }),
      'process-all',
    ).run()
    expect(run).not.toHaveBeenCalled()
    expect(askConvertAll).toHaveBeenCalledOnce()
  })

  it('keeps the pick when the run is the open track alone', () => {
    const askConvertAll = vi.fn()
    commandById(
      makeDeps({
        canProcessAll: true,
        askConvertAll,
        selected: open,
        selectedTracksCount: 1,
        convertTracks: [open],
        editorDestinationPickRef: { current: 'library' },
      }),
      'process-all',
    ).run()
    expect(askConvertAll).toHaveBeenCalledWith([open], undefined, undefined, 'library', undefined)
  })
})

describe('buildCommands trash-suspects gate', () => {
  const suspect = (id: string) =>
    track({
      id,
      spectrum: { cutoffHz: 16000, sampleRateHz: 44100, processed: false },
    } as Partial<TrackItem>)
  const clean = (id: string) =>
    track({
      id,
      spectrum: { cutoffHz: 21000, sampleRateHz: 44100, processed: false },
    } as Partial<TrackItem>)

  // The action deletes files, so it must stay disabled unless the visible list actually holds a
  // flagged rip — a DJ hitting it on an all-clean crate should find nothing to run, not an
  // empty confirmed deletion. It reads the visible set so a filter that hides the fakes disables it.
  it('enables the action only when a visible track is flagged as suspect', () => {
    expect(
      commandById(makeDeps({ visibleTracks: [suspect('a'), clean('b')] }), 'trash-suspects')
        .enabled,
    ).toBe(true)
    expect(
      commandById(makeDeps({ visibleTracks: [clean('a'), clean('b')] }), 'trash-suspects').enabled,
    ).toBe(false)
    expect(commandById(makeDeps({ visibleTracks: [] }), 'trash-suspects').enabled).toBe(false)
  })

  // Running it delegates to the injected flow (which confirms and trashes) rather than deleting
  // inline, keeping the destructive path routed through App's confirm dialog.
  it('runs the injected trash flow', () => {
    const askTrashSuspects = vi.fn()
    commandById(
      makeDeps({ visibleTracks: [suspect('a')], askTrashSuspects }),
      'trash-suspects',
    ).run()
    expect(askTrashSuspects).toHaveBeenCalledOnce()
  })
})

// With the toolbar icon gone, the palette is the keyboard's way into the backups: typing
// "backup" has to find the panel from anywhere, with or without a track selected.
describe('buildCommands backups', () => {
  it('opens the backups panel', () => {
    const openBackups = vi.fn()
    const command = commandById(makeDeps({ openBackups }), 'backups')
    expect(command.enabled).toBe(true)
    command.run()
    expect(openBackups).toHaveBeenCalledOnce()
  })
})

// The palette twin of the row's backup mark, for the selected track: enabled only when
// that track has a backup, so typing "backup" never offers a panel with nothing for it.
describe('buildCommands track backup', () => {
  it("opens the selected track's backup only when it has one", () => {
    const openTrackBackup = vi.fn()
    const a = track({ id: 'a' })
    const on = commandById(
      makeDeps({ selected: a, hasBackup: () => true, openTrackBackup }),
      'track-backup',
    )
    expect(on.enabled).toBe(true)
    on.run()
    expect(openTrackBackup).toHaveBeenCalledWith(a)
    expect(
      commandById(makeDeps({ selected: a, hasBackup: () => false }), 'track-backup').enabled,
    ).toBe(false)
    expect(commandById(makeDeps({ selected: null }), 'track-backup').enabled).toBe(false)
  })
})

describe('buildCommands accept-review gate', () => {
  // Accepting a review suggestion only makes sense when the selected track carries one, so the
  // command (and its shortcut) stay disabled otherwise — running it on a track with no pending
  // suggestion would be a confusing no-op the user can't tell from a failure.
  it('enables accept-review only when the selected track has a pending suggestion', () => {
    const withReview = track({
      reviewMatch: { release: {}, track: {}, result: {} },
    } as Partial<TrackItem>)
    expect(commandById(makeDeps({ selected: withReview }), 'accept-review').enabled).toBe(true)
    expect(commandById(makeDeps({ selected: track() }), 'accept-review').enabled).toBe(false)
    expect(commandById(makeDeps({ selected: null }), 'accept-review').enabled).toBe(false)
  })

  it('runs the injected accept-review flow', () => {
    const acceptReview = vi.fn()
    const withReview = track({
      reviewMatch: { release: {}, track: {}, result: {} },
    } as Partial<TrackItem>)
    commandById(makeDeps({ selected: withReview, acceptReview }), 'accept-review').run()
    expect(acceptReview).toHaveBeenCalledOnce()
  })
})

describe('buildCommands platform-gated entries', () => {
  // The "add to Apple Music" command is the only one whose enabled state turns on the
  // host OS: the Music AppleScript bridge is macOS-only. These pin that gate so a future
  // refactor of how the platform reaches buildCommands cannot silently offer the action
  // on Windows/Linux or hide it on macOS.
  it('enables "add to Apple Music" on macOS for a converted non-FLAC track', () => {
    const deps = makeDeps({ platform: 'darwin', selected: track() })
    expect(commandById(deps, 'add-apple-music').enabled).toBe(true)
  })

  // An m4a analysed as ALAC converts to the FLAC the setting asks for, which Music cannot take:
  // the command judged it by the ALAC the keep setting used to hold it in.
  it('disables "add to Apple Music" for an m4a measured as ALAC that converts to FLAC', () => {
    const m4a = track({ inputPath: '/in/a.m4a', fileName: 'a.m4a' })
    const settings = {
      outputFormat: 'flac',
      keepMp3Sources: true,
      searchProviders: ['discogs'],
      discogsToken: '',
    } as Settings
    const held = makeDeps({ platform: 'darwin', selected: m4a, settings })
    expect(commandById(held, 'add-apple-music').enabled).toBe(true)
    const measured = makeDeps({
      platform: 'darwin',
      selected: m4a,
      settings,
      codecOf: () => 'alac',
    })
    expect(commandById(measured, 'add-apple-music').enabled).toBe(false)
  })

  it('leaves "add to Apple Music" out off macOS even for the same track', () => {
    const deps = makeDeps({ platform: 'win32', selected: track() })
    expect(buildCommands(deps).find((c) => c.id === 'add-apple-music')).toBeUndefined()
  })

  // Reveal-in-finder prefers the converted file, and running it hands that exact path to
  // the injected reveal. Pinning both halves guards that the registry routes the reveal
  // through its dependency rather than calling window.api.
  it('reveals the selected track output path', () => {
    const reveal = vi.fn()
    const withOutput = commandById(makeDeps({ reveal, selected: track() }), 'reveal')
    expect(withOutput.enabled).toBe(true)
    withOutput.run()
    expect(reveal).toHaveBeenCalledWith('/out/a.aiff')
  })

  // Before a track is converted there is no output, but the file the user imported is
  // right there on disk — so ⌘R reveals that instead of doing nothing. A shortcut that
  // silently no-ops reads as broken: the palette greys the row, the key press gives no
  // clue at all.
  it('falls back to the source file when the track has not been converted', () => {
    const reveal = vi.fn()
    const noOutput = commandById(
      makeDeps({ reveal, selected: track({ outputPath: undefined }) }),
      'reveal',
    )
    expect(noOutput.enabled).toBe(true)
    noOutput.run()
    expect(reveal).toHaveBeenCalledWith('/in/a.wav')
  })

  it('disables reveal with no track selected', () => {
    expect(commandById(makeDeps({ selected: null }), 'reveal').enabled).toBe(false)
  })

  // ⌘I opens the file's technical facts for the track the editor is showing, whether
  // or not the Properties section is part of the user's editor layout.
  it('opens the info window for the selected track', () => {
    const openInfo = vi.fn()
    const selected = track()
    const info = commandById(makeDeps({ openInfo, selected }), 'info')
    expect(info.enabled).toBe(true)
    info.run()
    expect(openInfo).toHaveBeenCalledWith(selected)
  })

  it('disables info with no track selected', () => {
    expect(commandById(makeDeps({ selected: null }), 'info').enabled).toBe(false)
  })

  // The ←/→ seek nudges the playhead by ±5s and is gated on the player being open, so the
  // arrows never scrub a closed player. Pinning the sign guards the two commands don't swap.
  it('seeks ±5s only while the player is open', () => {
    const seek = vi.fn()
    const closed = makeDeps({ seek, playerVisible: false })
    expect(commandById(closed, 'seek-back').enabled).toBe(false)
    expect(commandById(closed, 'seek-forward').enabled).toBe(false)

    const open = makeDeps({ seek, playerVisible: true })
    const back = commandById(open, 'seek-back')
    const forward = commandById(open, 'seek-forward')
    expect(back.enabled).toBe(true)
    back.run()
    expect(seek).toHaveBeenCalledWith(-5)
    forward.run()
    expect(seek).toHaveBeenCalledWith(5)
  })

  // The donate command is a launcher for the PayPal page and is always available, so
  // support reaches it from ⌘K without needing a track loaded. Pinning the URL guards
  // against it drifting away from the single DONATE_URL the Stats tab and nudge share.
  it('always offers the donate command and opens the shared donate URL', () => {
    const open = vi.fn()
    vi.stubGlobal('window', { open })
    const donate = commandById(makeDeps(), 'donate')
    expect(donate.enabled).toBe(true)
    donate.run()
    expect(open).toHaveBeenCalledWith(DONATE_URL)
    vi.unstubAllGlobals()
  })
})

describe('buildCommands editor + theme entries', () => {
  // Theme is global chrome like the language toggle, so it's always reachable from ⌘K —
  // no track needed — and simply rotates through the three preferences.
  it('always offers toggle-theme and runs it', () => {
    const toggleTheme = vi.fn()
    const cmd = commandById(makeDeps({ toggleTheme }), 'toggle-theme')
    expect(cmd.enabled).toBe(true)
    cmd.run()
    expect(toggleTheme).toHaveBeenCalledOnce()
  })

  // The title-format apply needs BOTH a selection to act on and a configured format —
  // with either missing the command would be a silent no-op, so it greys out instead.
  it('gates apply-title-format on a selection and a configured format, and runs it', () => {
    const applyTitleFormat = vi.fn()
    const noFormat = makeDeps({ applyTitleFormat, selected: track(), titleFormatSet: false })
    expect(commandById(noFormat, 'apply-title-format').enabled).toBe(false)
    const noSelection = makeDeps({ applyTitleFormat, selected: null, titleFormatSet: true })
    expect(commandById(noSelection, 'apply-title-format').enabled).toBe(false)

    const ready = makeDeps({ applyTitleFormat, selected: track(), titleFormatSet: true })
    const cmd = commandById(ready, 'apply-title-format')
    expect(cmd.enabled).toBe(true)
    cmd.run()
    expect(applyTitleFormat).toHaveBeenCalledOnce()
  })

  // The bulk rename djotas asked for: it acts on the selection (the File name
  // section's button is single-track and hidden in multi), and overwrite mode pins
  // every name to the original, so the command greys out there instead of lying.
  // Nobody who records vinyl looks for this in a context menu they have not opened yet.
  it('splits the recording of a side, one lossless file at a time', () => {
    const openSplitSide = vi.fn()
    const split = (overrides: Partial<CommandDeps>): Command | undefined =>
      buildCommands(makeDeps({ openSplitSide, selectedTracksCount: 1, ...overrides })).find(
        (c) => c.id === 'split-side',
      )
    const side = track({ inputPath: '/in/Side A.flac' })
    expect(split({})?.enabled).toBe(false)
    expect(split({ selected: track({ inputPath: '/in/a.mp3' }) })?.enabled).toBe(false)
    expect(split({ selected: side, selectedTracksCount: 2 })?.enabled).toBe(false)
    expect(split({ selected: side, openSplitSide: undefined })?.enabled).toBe(false)
    // Switched off without a word, Enter did nothing and nobody could tell why.
    expect(split({})?.off).toBe('commands.off.track')
    expect(split({ selected: track({ inputPath: '/in/a.mp3' }) })?.off).toBe(
      'commands.off.lossless',
    )
    expect(split({ selected: side, selectedTracksCount: 2 })?.off).toBe('commands.off.oneTrack')
    const ready = split({ selected: side })
    expect(ready?.enabled).toBe(true)
    ready?.run()
    expect(openSplitSide).toHaveBeenCalledOnce()
  })

  it('gates regenerate-names on a selection, overwrite included since it renames the originals, and runs it', () => {
    const regenerateNames = vi.fn()
    const noSelection = makeDeps({ regenerateNames, selected: null })
    expect(commandById(noSelection, 'regenerate-names').enabled).toBe(false)
    const overwrite = makeDeps({
      regenerateNames,
      selected: track(),
      settings: {
        outputFormat: 'aiff',
        overwriteOriginal: true,
        searchProviders: ['discogs'],
        discogsToken: '',
      } as Settings,
    })
    expect(commandById(overwrite, 'regenerate-names').enabled).toBe(true)
    expect(commandById(overwrite, 'rename').enabled).toBe(true)

    const ready = makeDeps({ regenerateNames, selected: track() })
    const cmd = commandById(ready, 'regenerate-names')
    expect(cmd.enabled).toBe(true)
    cmd.run()
    expect(regenerateNames).toHaveBeenCalledOnce()
  })

  // The bulk trim detection acts on the selection like the other sweeps, so it is
  // gated on a track being selected and otherwise fires the App-side sweep.
  it('gates trim-detected on a selection and runs it', () => {
    const trimDetected = vi.fn()
    expect(commandById(makeDeps({ trimDetected, selected: null }), 'trim-detected').enabled).toBe(
      false,
    )
    const cmd = commandById(makeDeps({ trimDetected, selected: track() }), 'trim-detected')
    expect(cmd.enabled).toBe(true)
    cmd.run()
    expect(trimDetected).toHaveBeenCalledOnce()
  })

  // Clear-metadata and derive-from-filename act on the current selection, so both must be
  // gated on a track being selected — firing them with nothing selected would be a no-op
  // the user can't see, so the palette greys them out instead.
  it('gates clear-meta and derive-tags on a selected track and runs them', () => {
    const clearMeta = vi.fn()
    const deriveTags = vi.fn()
    const none = makeDeps({ clearMeta, deriveTags, selected: null })
    expect(commandById(none, 'clear-meta').enabled).toBe(false)
    expect(commandById(none, 'derive-tags').enabled).toBe(false)

    const withSel = makeDeps({ clearMeta, deriveTags, selected: track() })
    const clear = commandById(withSel, 'clear-meta')
    const derive = commandById(withSel, 'derive-tags')
    expect(clear.enabled).toBe(true)
    expect(derive.enabled).toBe(true)
    clear.run()
    derive.run()
    expect(clearMeta).toHaveBeenCalledOnce()
    expect(deriveTags).toHaveBeenCalledOnce()
  })

  // Numbering stamps 1..N over the bulk scope's track numbers; with a single track
  // in scope there is no order to write, so the palette greys the entry out.
  it('gates number-tracks on a multi-track scope and runs it', () => {
    const numberTracks = vi.fn()
    const single = makeDeps({ numberTracks, bulkTracks: [track()] })
    expect(commandById(single, 'number-tracks').enabled).toBe(false)

    const many = makeDeps({ numberTracks, bulkTracks: [track(), track({ id: 't2' })] })
    const command = commandById(many, 'number-tracks')
    expect(command.enabled).toBe(true)
    command.run()
    expect(numberTracks).toHaveBeenCalledOnce()
  })

  // Stripping numbering needs tracks in scope but not a multi-selection: cleaning a
  // single "1. Shake It" is a legitimate one-track fix.
  it('gates strip-numbering on a non-empty scope and opens the preview', () => {
    const openStripNumbering = vi.fn()
    const empty = makeDeps({ openStripNumbering, bulkTracks: [] })
    expect(commandById(empty, 'strip-numbering').enabled).toBe(false)

    const one = makeDeps({ openStripNumbering, bulkTracks: [track()] })
    const command = commandById(one, 'strip-numbering')
    expect(command.enabled).toBe(true)
    command.run()
    expect(openStripNumbering).toHaveBeenCalledOnce()
  })

  // Export writes the bulk scope, not the whole list. With a filter hiding every row the
  // palette offered an export that saved an empty collection file.
  it('gates export on a non-empty bulk scope, not on the loaded tracks', () => {
    const hidden = makeDeps({ tracks: [track()], bulkTracks: [] })
    expect(commandById(hidden, 'export').enabled).toBe(false)
    const inScope = makeDeps({ tracks: [track()], bulkTracks: [track()] })
    expect(commandById(inScope, 'export').enabled).toBe(true)
  })

  // Undo is only offered while there is something recorded to roll back — a dead entry
  // in the palette would promise a recovery that can't happen.
  it('gates undo-meta on a non-empty undo stack and runs it', () => {
    const undoMeta = vi.fn()
    expect(commandById(makeDeps({ undoMeta, canUndoMeta: () => false }), 'undo-meta').enabled).toBe(
      false,
    )
    const cmd = commandById(makeDeps({ undoMeta, canUndoMeta: () => true }), 'undo-meta')
    expect(cmd.enabled).toBe(true)
    cmd.run()
    expect(undoMeta).toHaveBeenCalledOnce()
  })

  it('offers redo-meta only while an undone step waits to be reapplied, and runs it', () => {
    const redoMeta = vi.fn()
    expect(commandById(makeDeps({ redoMeta, canRedoMeta: () => false }), 'redo-meta').enabled).toBe(
      false,
    )
    const cmd = commandById(makeDeps({ redoMeta, canRedoMeta: () => true }), 'redo-meta')
    expect(cmd.enabled).toBe(true)
    cmd.run()
    expect(redoMeta).toHaveBeenCalledOnce()
  })

  // The confetti command is pure fun, always available, and just fires the burst.
  it('always offers confetti and fires it', () => {
    const fireConfetti = vi.fn()
    const cmd = commandById(makeDeps({ fireConfetti }), 'confetti')
    expect(cmd.enabled).toBe(true)
    cmd.run()
    expect(fireConfetti).toHaveBeenCalledOnce()
  })
})

describe('buildCommands trash-selected gate', () => {
  // The palette's "Move the selection to Trash" mirrors the context menu action; with
  // nothing selected there is nothing to trash, so the entry must read as unavailable.
  it('enables the action only with a selection', () => {
    expect(commandById(makeDeps({ selected: track() }), 'trash-selected').enabled).toBe(true)
    expect(commandById(makeDeps({ selectedTracksCount: 3 }), 'trash-selected').enabled).toBe(true)
    expect(commandById(makeDeps(), 'trash-selected').enabled).toBe(false)
  })

  // Running it delegates to the injected flow (which confirms and trashes) rather than
  // deleting inline, keeping the destructive path routed through App's confirm dialog.
  it('runs the injected trash flow', () => {
    const askTrashSelected = vi.fn()
    commandById(makeDeps({ askTrashSelected, selected: track() }), 'trash-selected').run()
    expect(askTrashSelected).toHaveBeenCalled()
  })
})

describe('recorder', () => {
  // The record goes to the computer before there is anything in the list.
  it('opens with an empty list', () => {
    const openRecorder = vi.fn()
    const command = commandById(
      makeDeps({ tracks: [], visibleTracks: [], selected: null, openRecorder }),
      'recorder',
    )
    expect(command.enabled).toBe(true)
    command.run()
    expect(openRecorder).toHaveBeenCalledTimes(1)
  })

  it('comes right before the vinyl label', () => {
    const ids = buildCommands(makeDeps()).map((c) => c.id)
    expect(ids[ids.indexOf('recorder') + 1]).toBe('vinyl-label')
  })

  it('is there on Windows and not on Linux, which has no recorder', () => {
    const on = (platform: string): boolean =>
      buildCommands(makeDeps({ platform })).some((c) => c.id === 'recorder')
    expect(on('win32')).toBe(true)
    expect(on('linux')).toBe(false)
  })
})

describe('vinyl-label', () => {
  // The record is on the turntable, so there is nothing in the list to select first.
  it('opens with an empty list', () => {
    const openVinylLabel = vi.fn()
    const command = commandById(
      makeDeps({ tracks: [], visibleTracks: [], selected: null, openVinylLabel }),
      'vinyl-label',
    )
    expect(command.enabled).toBe(true)
    command.run()
    expect(openVinylLabel).toHaveBeenCalledTimes(1)
  })
})

describe('reopen-last-session', () => {
  it('follows the session hook for availability and runs its reopen', () => {
    const reopenLastSession = vi.fn()
    const off = commandById(makeDeps({ reopenLastSession }), 'reopen-last-session')
    expect(off.enabled).toBe(false)
    const on = commandById(
      makeDeps({ reopenLastSession, canReopenLastSession: () => true }),
      'reopen-last-session',
    )
    expect(on).toMatchObject({
      enabled: true,
      group: 'library',
      title: 'commands.reopenLastSession',
    })
    on.run()
    expect(reopenLastSession).toHaveBeenCalledTimes(1)
  })
})

describe('buildCommands clear-the-list gate', () => {
  // The palette clears what the DJ sees, like the header button; with a filter hiding every
  // row there is nothing on screen to clear, so the entry must not offer a confirm for none.
  it('enables the clear only when rows are visible', () => {
    const hidden = makeDeps({ tracks: [track()], visibleTracks: [] })
    expect(commandById(hidden, 'remove-all').enabled).toBe(false)
    const shown = makeDeps({ tracks: [track()], visibleTracks: [track()] })
    expect(commandById(shown, 'remove-all').enabled).toBe(true)
  })
})

describe('buildCommands navigation with one track', () => {
  // With a single visible track and nothing selected, ↓ must still select it: the commands
  // used to need two rows, which left the lone track unreachable from the keyboard.
  it.each([
    'prev',
    'next',
    'prev-in-field',
    'next-in-field',
    'list-top',
    'list-bottom',
    'list-page-up',
    'list-page-down',
  ])('enables %s when one track is visible', (id) => {
    const deps = makeDeps({ visibleTracks: [track()] })
    expect(commandById(deps, id).enabled).toBe(true)
  })

  it('disables the navigation when nothing is visible', () => {
    const deps = makeDeps({ visibleTracks: [] })
    expect(commandById(deps, 'next').enabled).toBe(false)
  })

  it('runs next through moveSelection', () => {
    const moveSelection = vi.fn()
    commandById(makeDeps({ visibleTracks: [track()], moveSelection }), 'next').run()
    expect(moveSelection).toHaveBeenCalledWith(1)
  })
})

describe('buildCommands bulk scope', () => {
  // The palette's Convert-all and Auto-match must act on the shared bulk scope (a
  // deliberate multi-selection when there is one, else the visible rows) — the same
  // set the toolbar's own buttons sweep — never unconditionally on the visible list.
  // Convert reads its own scope, which App narrows to the picked rows in a library.
  it('converts the convert scope, not the visible rows', () => {
    const askConvertAll = vi.fn()
    const picked = [track({ id: 'sel1' }), track({ id: 'sel2' })]
    commandById(
      makeDeps({
        canProcessAll: true,
        askConvertAll,
        convertTracks: picked,
        bulkTracks: [track({ id: 'bulk' })],
        visibleTracks: [track({ id: 'other' })],
      }),
      'process-all',
    ).run()
    expect(askConvertAll).toHaveBeenCalledWith(picked, undefined, undefined, undefined, undefined)
  })

  // A token is only a prerequisite when Discogs is one of the sources; Bandcamp and Deezer
  // run without one, so a DJ who picked only those must still be able to start the sweep.
  it('offers auto-match without a token when Discogs is not a source', () => {
    const deps = (over: Partial<Settings>) =>
      makeDeps({
        settings: { outputFormat: 'aiff', discogsToken: '', ...over } as Settings,
        autoMatchable: 1,
      })
    expect(commandById(deps({ searchProviders: ['bandcamp'] }), 'auto-match').enabled).toBe(true)
    expect(commandById(deps({ searchProviders: ['discogs'] }), 'auto-match').enabled).toBe(false)
  })

  it('auto-matches the bulk scope, not the visible rows', () => {
    const enqueueAutoMatch = vi.fn()
    const bulk = [track({ id: 'sel1' })]
    commandById(
      makeDeps({
        settings: {
          outputFormat: 'aiff',
          discogsToken: 'tok',
          searchProviders: ['discogs'],
        } as Settings,
        autoMatchable: 1,
        enqueueAutoMatch,
        bulkTracks: bulk,
        visibleTracks: [track({ id: 'other' })],
      }),
      'auto-match',
    ).run()
    expect(enqueueAutoMatch).toHaveBeenCalledWith(bulk)
  })
})

// Ajustes agrupa sus filas por lo que hace cada comando, y la fuente de esa taxonomía es
// la misma que usa la paleta: una sola clasificación en toda la app en vez de dos que
// acaben divergiendo. Este mapa es lo que el tab consulta.
describe('commandGroups', () => {
  it('devuelve el grupo declarado por cada comando', () => {
    const g = commandGroups()
    expect(g.get('process-current')).toBe('convert')
    expect(g.get('play')).toBe('playback')
    expect(g.get('focus-editor')).toBe('navigate')
  })

  // Se deriva del registro real, así que un comando nuevo aparece sin tocar nada más: si
  // esto se copiara a mano, la copia envejecería en silencio.
  it('cubre todos los comandos del registro', () => {
    expect(commandGroups().size).toBeGreaterThan(40)
  })
})

// Las dos regresiones de la rama de atajos fueron el mismo defecto: una tecla que
// matchChord resuelve pero que nadie ejecuta, así que el preventDefault del listener
// global la mata sin hacer nada. Sólo hay tres formas válidas de que un atajo se
// ejecute, y todo comando de la tabla tiene que caer en una: el registro global
// (runCommand), un ámbito cuyo componente lo maneja en su onKeyDown, o una sección
// abierta que lo reclama (claimKeys). Sin ninguna de las tres, la tecla muere callada.
describe('cada atajo lo ejecuta alguien', () => {
  const registeredIds = new Set(buildCommands(makeDeps()).map((c) => c.id))

  for (const def of SHORTCUT_DEFAULTS) {
    if (def.scope) continue
    it(`deja el comando '${def.id}' en manos del registro o de una sección`, () => {
      expect(registeredIds.has(def.id) || isClaimable(def.id)).toBe(true)
    })
  }
})

describe('F6 region commands', () => {
  it('step the focus one region in each direction, with nothing to gate them', () => {
    const focusRegion = vi.fn()
    const deps = makeDeps({ focusRegion })
    expect(commandById(deps, 'focus-region-next').enabled).toBe(true)
    runCommand(buildCommands(deps), 'focus-region-next')
    runCommand(buildCommands(deps), 'focus-region-prev')
    expect(focusRegion.mock.calls).toEqual([[1], [-1]])
  })
})

describe('fill-measured', () => {
  it('is disabled without a selection and runs the fill when there is one', () => {
    const fillMeasured = vi.fn()
    expect(commandById(makeDeps({ fillMeasured, selected: null }), 'fill-measured').enabled).toBe(
      false,
    )
    const command = commandById(makeDeps({ fillMeasured, selected: track() }), 'fill-measured')
    expect(command.enabled).toBe(true)
    expect(command.title).toBe('commands.fillMeasured')
    command.run()
    expect(fillMeasured).toHaveBeenCalledOnce()
  })
})

// Inside a DJ program's playlist the remove drops the row from that playlist, not from Surco,
// so the palette names it as the row's menu does.
describe('buildCommands inside a DJ playlist', () => {
  it("names the DJ playlist the row leaves, as the row's menu does, instead of Surco", () => {
    const remove = commandById(
      makeDeps({ selected: track(), removeLabel: 'Quitar de Warm up' }),
      'remove',
    )
    expect(remove.title).toBe('Quitar de Warm up')
  })
})

// A search can hide every selected track. ⌘⌫ would then remove rows the DJ cannot see, maybe
// from a DJ playlist that has no undo, so the command waits until one is shown again.
describe('remove with the selected tracks hidden', () => {
  it('is disabled and does nothing while none of the selected tracks is among the shown rows', () => {
    const removeTrack = vi.fn()
    const askTrashSelected = vi.fn()
    const hidden = track({ id: 'hidden' })
    for (const musicTab of [false, true]) {
      const commands = buildCommands(
        makeDeps({
          musicTab,
          selected: hidden,
          selectedTracksCount: 1,
          selectionHidden: true,
          removeTrack,
          askTrashSelected,
        }),
      )
      expect(commands.find((c) => c.id === 'remove')?.enabled).toBe(false)
      runCommand(commands, 'remove')
    }
    expect(removeTrack).not.toHaveBeenCalled()
    expect(askTrashSelected).not.toHaveBeenCalled()
  })
})

// Behind a section at full window the DJ sees the open track and no list: what changes the rows
// would do it unseen. What acts on that track and leaves it where it is still works.
describe('with the list hidden by a section at full window', () => {
  const ready = (over: Partial<CommandDeps>) => {
    const open = track({
      spectrum: { cutoffHz: 16000, sampleRateHz: 44100, processed: false },
    } as Partial<TrackItem>)
    return buildCommands(
      makeDeps({
        selected: open,
        selectedTracksCount: 1,
        tracks: [open],
        visibleTracks: [open],
        bulkTracks: [open],
        moveRows: vi.fn(),
        openMoveTo: vi.fn(),
        prepareSelected: vi.fn(),
        canProcessSelected: true,
        ...over,
      }),
    )
      .filter((c) => c.enabled)
      .map((c) => c.id)
  }

  it.each([false, true])(
    'holds what changes the rows, and nothing else (Music tab %s)',
    (musicTab) => {
      const shown = ready({ musicTab })
      const hidden = ready({ musicTab, listHidden: true })
      expect(shown.filter((id) => !hidden.includes(id)).sort()).toEqual([
        'move-down',
        'move-up',
        'remove',
        'remove-all',
        'select-all',
        'trash-selected',
        'trash-suspects',
      ])
      expect(hidden).toEqual(
        expect.arrayContaining(['process-current', 'clear-meta', 'add-to-prepare', 'move-to']),
      )
    },
  )
})

// In the Apple Music tab a row is the Music entry: removing it only from Surco's list would
// leave the entry behind, so the keyboard and the palette offer the same one Delete as the
// row's menu, with its dialog. The clear stays a list action there too: sent to Delete it
// would throw away the whole visible library.
describe('buildCommands in the Apple Music tab', () => {
  it('sends remove to the Delete flow over the selection instead of dropping the row', () => {
    const askTrashSelected = vi.fn()
    const removeTrack = vi.fn()
    const remove = commandById(
      makeDeps({ musicTab: true, askTrashSelected, removeTrack, selected: track() }),
      'remove',
    )
    expect(remove.title).toBe('trackList.context.delete')
    remove.run()
    expect(askTrashSelected).toHaveBeenCalledTimes(1)
    expect(removeTrack).not.toHaveBeenCalled()
  })

  it('keeps remove dropping only the row in any other tab', () => {
    const askTrashSelected = vi.fn()
    const removeTrack = vi.fn()
    const remove = commandById(
      makeDeps({ musicTab: false, askTrashSelected, removeTrack, selected: track() }),
      'remove',
    )
    expect(remove.title).toBe('commands.remove')
    remove.run()
    expect(removeTrack).toHaveBeenCalledWith('t1')
    expect(askTrashSelected).not.toHaveBeenCalled()
  })

  it('sends trash-selected to the same Delete flow', () => {
    const askTrashSelected = vi.fn()
    commandById(
      makeDeps({ musicTab: true, askTrashSelected, selected: track() }),
      'trash-selected',
    ).run()
    expect(askTrashSelected).toHaveBeenCalledTimes(1)
  })

  // Two palette entries that both delete would read as two different actions: the palette
  // lists Delete once, and trash-selected keeps only its shortcut there.
  it('lists Delete once in the palette while the trash shortcut still reaches it', () => {
    const askTrashSelected = vi.fn()
    const commands = buildCommands(
      makeDeps({ musicTab: true, askTrashSelected, selected: track() }),
    )
    const deleting = filterCommands(commands, '').filter((c) =>
      ['remove', 'trash-selected'].includes(c.id),
    )
    expect(deleting.map((c) => [c.id, c.title])).toEqual([['remove', 'trackList.context.delete']])
    deleting[0].run()
    runCommand(commands, 'trash-selected')
    expect(askTrashSelected).toHaveBeenCalledTimes(2)
  })

  // A selection made with ⌘-click can have no focused row: Delete acts on the selection there,
  // like the shortcut, so it is offered as soon as anything is selected.
  it('enables Delete for a selection with no focused row, and remove only with one elsewhere', () => {
    expect(
      commandById(makeDeps({ musicTab: true, selectedTracksCount: 2 }), 'remove').enabled,
    ).toBe(true)
    expect(commandById(makeDeps({ musicTab: true }), 'remove').enabled).toBe(false)
    expect(commandById(makeDeps({ selectedTracksCount: 2 }), 'remove').enabled).toBe(false)
  })

  it('lists both in the palette in any other tab', () => {
    const ids = filterCommands(buildCommands(makeDeps({ selected: track() })), '').map((c) => c.id)
    expect(ids).toEqual(expect.arrayContaining(['remove', 'trash-selected']))
  })

  it('keeps the clear a list action that never reaches the Delete flow', () => {
    const askTrashSelected = vi.fn()
    const askClearAll = vi.fn()
    commandById(
      makeDeps({
        musicTab: true,
        askTrashSelected,
        askClearAll,
        tracks: [track()],
        visibleTracks: [track()],
      }),
      'remove-all',
    ).run()
    expect(askClearAll).toHaveBeenCalledTimes(1)
    expect(askTrashSelected).not.toHaveBeenCalled()
  })
})

// In the player the picked row goes on a deck or to the editor from the keyboard; the keys
// are only the player's, so outside it the palette offers none of the three.
describe('the player row commands', () => {
  it('loads the picked row on either deck and edits it, only in the player', () => {
    expect(buildCommands(makeDeps()).some((c) => c.id.startsWith('player-'))).toBe(false)
    const load = vi.fn()
    const edit = vi.fn()
    const deps = makeDeps({ playerPick: { takes: true, load, edit } })
    runCommand(buildCommands(deps), 'player-load-a')
    runCommand(buildCommands(deps), 'player-load-b')
    runCommand(buildCommands(deps), 'player-edit')
    expect(load.mock.calls).toEqual([['a'], ['b']])
    expect(edit).toHaveBeenCalledOnce()
  })

  // Finding a B is the order Best with A gives the list, not a view to open.
  it('has no command to open Match', () => {
    const deps = makeDeps({ playerPick: { takes: true, load: vi.fn(), edit: vi.fn() } })
    expect(buildCommands(deps).some((c) => c.id === 'player-match')).toBe(false)
  })

  // A row whose file is gone or that has no deck id is still a track to edit.
  it('keeps the loads off for a row the decks cannot take', () => {
    const deps = makeDeps({ playerPick: { takes: false, load: vi.fn(), edit: vi.fn() } })
    expect(commandById(deps, 'player-load-a').enabled).toBe(false)
    expect(commandById(deps, 'player-load-b').enabled).toBe(false)
    expect(commandById(deps, 'player-edit').enabled).toBe(true)
  })
})

describe('add-to-prepare', () => {
  it('offers Add to Prepare in the palette only in a DJ program', () => {
    expect(buildCommands(makeDeps()).some((c) => c.id === 'add-to-prepare')).toBe(false)
    const send = vi.fn()
    const command = commandById(
      makeDeps({ prepareSelected: send, selectedTracksCount: 2 }),
      'add-to-prepare',
    )
    expect(command.enabled).toBe(true)
    expect(command.group).toBe('library')
    command.run()
    expect(send).toHaveBeenCalledOnce()
  })
})
