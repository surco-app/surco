// @vitest-environment jsdom
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', async () => (await import('../electronFake')).electronFake())
vi.mock('../../main/applemusic', async (original) => ({
  ...(await import('../fakeMusic')).appleMusicModule(await original()),
  scenarioFake: true,
}))
vi.mock('../../main/appleMusicPlaylists', async () =>
  (await import('../fakeMusic')).playlistsModule(),
)
vi.mock('../../main/appleMusicArtwork', async (original) =>
  (await import('../fakeMusic')).artworkModule(await original()),
)
vi.mock('../../main/rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))
vi.mock('../../main/engineProcess', () => ({ isEngineDjRunning: vi.fn(async () => false) }))
vi.mock('../../main/traktorProcess', () => ({ isTraktorRunning: vi.fn(async () => false) }))
vi.mock('../../main/virtualdjProcess', () => ({
  isVirtualdjRunning: vi.fn(async () => false),
  waitForVirtualdjExit: vi.fn(async () => true),
}))

import { CELLS } from './cells'
import { cellFailure } from './report'
import { runGroup } from './run'

describe.skipIf(process.platform !== 'darwin')('a matrix batch through the real pipeline', () => {
  // Same format with another extension is rewritten in place: the .aif becomes an .aiff in
  // its own folder and the .aif goes to Surco's Originals, which is no loss.
  it('runs an AIF made into an AIFF in its own folder green', async () => {
    const cell = CELLS.find((c) => c.id === 'C-aif-aiff')
    if (!cell) throw new Error('no C-aif-aiff cell')
    const [outcome] = await runGroup({ key: cell.id, cells: [cell] })
    expect(cellFailure(outcome)).toBeNull()
  }, 120_000)

  // With MP3 sources kept, the MP3 is left as it is: no AIFF, and every program still
  // plays the MP3 with its cues where they were.
  it('runs the cell that keeps MP3 sources green', async () => {
    const cell = CELLS.find((c) => c.id === 'K13')
    if (!cell) throw new Error('no K13 cell')
    const [outcome] = await runGroup({ key: cell.id, cells: [cell] })
    expect(outcome.finalPath.endsWith('.mp3')).toBe(true)
    expect(cellFailure(outcome)).toBeNull()
  }, 120_000)

  // With «remove the source» on, a loose track ends with one file, in the output folder, and
  // its source in Originals; a track a DJ program lists keeps its file where the program plays
  // it. The oracle judges each against that, so green means the setting was kept.
  it.each(CELLS.filter((c) => c.settings?.removeSourceAfterOutput).map((c) => [c.id, c] as const))(
    'runs %s, with the source removed after output, green',
    async (_id, cell) => {
      const [outcome] = await runGroup({ key: cell.id, cells: [cell] })
      expect(cellFailure(outcome)).toBeNull()
    },
    120_000,
  )

  // The copy left alone in the output folder must have read back right: one broken after it
  // is written fails the file check, and the source has to stay where it was.
  it('keeps the loose source when the copy in the output folder does not check out', async () => {
    const loose = CELLS.find((c) => c.loose && c.origin !== c.target)
    if (!loose) throw new Error('no loose cell that converts')
    const cell = { ...loose, sabotage: 'fileTruncated', expectedKey: 'fileTruncated' as const }
    let root = ''
    const [outcome] = await runGroup(
      { key: cell.id, cells: [cell] },
      {
        prepared: async (set) => {
          root = set.root
        },
      },
    )
    expect(outcome.verdict?.status).not.toBe('ok')
    expect(outcome.broken.filter((b) => b.detail.startsWith('origen:'))).toEqual([])
    expect(cellFailure(outcome)).toBeNull()
    expect(existsSync(join(root, 'Origen', `${cell.id} Café Olé.wav`.normalize('NFD')))).toBe(true)
  }, 120_000)
})
