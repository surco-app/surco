import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { handlers, showSaveDialog, showOpenDialog } = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  showSaveDialog: vi.fn(async (_opts: { title?: string; defaultPath?: string }) => ({
    canceled: true,
    filePath: undefined,
  })),
  showOpenDialog: vi.fn(async (_opts: { title?: string; filters?: unknown }) => ({
    canceled: true,
    filePaths: [] as string[],
  })),
}))

vi.mock('electron', () => ({
  dialog: { showSaveDialog, showOpenDialog },
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn),
  },
}))
vi.mock('./settings', () => ({ defaults: {}, getSettings: () => ({}), replaceSettings: vi.fn() }))

import { collectionExporters, registerExportIpc } from './exportIpc'
import { createMenuT } from './i18n'

beforeEach(() => {
  handlers.clear()
  showSaveDialog.mockClear()
  showOpenDialog.mockClear()
})

async function titleOf(channel: string, ...args: unknown[]): Promise<string | undefined> {
  const exporters: Record<string, ((arg: never) => Promise<unknown>) | undefined> = {
    'dialog:exportRekordbox': collectionExporters(() => createMenuT('en')).rekordbox,
    'dialog:exportTraktor': collectionExporters(() => createMenuT('en')).traktor,
    'dialog:exportSerato': collectionExporters(() => createMenuT('en')).serato,
  }
  const exporter = exporters[channel]
  if (exporter) await exporter(args[0] as never)
  else await handlers.get(channel)?.({}, ...args)
  return (showSaveDialog.mock.calls[0] ?? showOpenDialog.mock.calls[0])?.[0].title
}

// The save and open panels are the main process's own windows, so the renderer's language
// never reaches them. Their titles were written in Spanish, and every user in every
// language was asked "Exporta a Traktor" by a panel sitting on top of an English app.
describe('the export dialogs', () => {
  it.each([
    ['dialog:exportRekordbox', 'Export to rekordbox', ''],
    ['dialog:exportTraktor', 'Export to Traktor', ''],
    ['dialog:exportSerato', 'Export to Serato', []],
    ['dialog:exportQualityReport', 'Save the quality report', 'data:image/png;base64,', 'x'],
    ['dialog:exportStatsImage', 'Save your stats', 'data:image/png;base64,'],
    ['dialog:exportM3u', 'Export to M3U8', ''],
    ['dialog:exportSettings', 'Export the settings'],
    ['dialog:importSettings', 'Import the settings'],
    ['dialog:exportCueFlow', 'Export the flow', '{}', 'x'],
    ['dialog:importCueFlow', 'Import a flow'],
  ])('titles %s in the app language', async (channel, title, ...args) => {
    registerExportIpc(() => createMenuT('en'), vi.fn())
    expect(await titleOf(channel, ...args)).toBe(title)
  })

  it('names the stats image in the app language', async () => {
    registerExportIpc(() => createMenuT('en'), vi.fn())
    await handlers.get('dialog:exportStatsImage')?.({}, 'data:image/png;base64,')
    expect(showSaveDialog.mock.calls[0]?.[0].defaultPath).toBe('My Surco stats.png')
  })
})

// The exported file is what the user sends to another DJ, so it must carry the flow's
// own name and the extension Surco is registered to open on a double click.
describe('exporting a cue flow', () => {
  it('writes the package to the chosen path as a .surcoflow named after the flow', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'surco-export-')), 'Mine.surcoflow')
    showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: path } as never)
    registerExportIpc(() => createMenuT('en'), vi.fn())
    const saved = await handlers.get('dialog:exportCueFlow')?.({}, '{"surcoflow":1}', 'A/B: C')
    expect(showSaveDialog.mock.calls[0]?.[0].defaultPath).toBe('A B C.surcoflow')
    expect(saved).toBe(path)
    expect(readFileSync(path, 'utf8')).toBe('{"surcoflow":1}')
  })

  it('gives null when the save dialog is cancelled', async () => {
    registerExportIpc(() => createMenuT('en'), vi.fn())
    expect(await handlers.get('dialog:exportCueFlow')?.({}, '{}', 'x')).toBeNull()
  })
})

// The Import dialog is one more way in: whatever it picks takes the same route as a
// double-clicked file, and a file Surco cannot read still says so instead of doing nothing.
describe('importing a cue flow', () => {
  it('routes the picked file text, or empty text when it is not a flow', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-import-'))
    const good = join(dir, 'a.surcoflow')
    writeFileSync(good, '{"surcoflow":1}')
    const route = vi.fn()
    registerExportIpc(() => createMenuT('en'), route)

    showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [good] } as never)
    await handlers.get('dialog:importCueFlow')?.({})
    showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: [join(dir, 'gone.surcoflow')],
    } as never)
    await handlers.get('dialog:importCueFlow')?.({})
    await handlers.get('dialog:importCueFlow')?.({})

    expect(showOpenDialog.mock.calls[0]?.[0].filters).toEqual([
      { name: 'Surco flow', extensions: ['surcoflow'] },
    ])
    expect(route.mock.calls).toEqual([['{"surcoflow":1}'], ['']])
  })
})
