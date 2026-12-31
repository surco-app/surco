// @vitest-environment jsdom
import { chmodSync, existsSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', async () => (await import('./electronFake')).electronFake())

import { type AppScenario, openApp } from './app'
import { audioMd5, listFiles, makeTrack, scenarioDir } from './fixtures'

let surco: AppScenario | undefined
let locked: string | undefined

afterEach(() => {
  // A folder left locked could not be cleaned up afterwards.
  if (locked) chmodSync(locked, 0o755)
  locked = undefined
  surco?.close()
  surco = undefined
})

const aiffs = (folder: string): string[] =>
  listFiles(folder).filter((f) => f.endsWith('.aiff') && !f.startsWith('.'))

const badges = (): string[] =>
  screen.getAllByTestId('track-status-badge').map((b) => b.getAttribute('data-tone') ?? '')

// Several files whose converted name is already taken reach the question together.
describe('Convert several files whose names are taken', () => {
  it.each<[string, boolean, string[]]>([
    ['asks for each one', false, ['One.aiff', 'Three.aiff', 'Two.aiff']],
    ['asks once when the answer is for the rest', true, [expect.stringMatching(/\.aiff$/)]],
  ])(
    '%s, and keeping both replaces none',
    async (_, conflictForAll, questions) => {
      const folder = scenarioDir(`taken-names-${conflictForAll}`)
      const output = join(folder, 'Converted')
      mkdirSync(output)
      const names = ['One', 'Two', 'Three']
      const sources = names.map((title) =>
        makeTrack(join(folder, `${title}.flac`), { title, artist: 'A' }),
      )
      const taken = names.map((title) =>
        makeTrack(join(output, `${title}.aiff`), { title, artist: 'A', signal: 'noise' }),
      )
      const before = taken.map(audioMd5)
      const asked: string[] = []
      surco = await openApp({
        settings: { outputDir: output },
        destination: 'folder',
        conflictForAll,
        onConflict: (name) => {
          asked.push(name)
          return 'keepBoth'
        },
      })
      await surco.drop(...sources)
      await surco.convertAll()
      await screen.findByTestId('batch-summary', {}, { timeout: 60_000 })
      expect([...asked].sort()).toEqual(questions)
      expect(aiffs(output)).toHaveLength(6)
      expect(taken.map(audioMd5)).toEqual(before)
    },
    120_000,
  )
})

describe('Convert a file that is not where the list left it', () => {
  it('says so, and still converts the others', async () => {
    const folder = scenarioDir('moved-file')
    const gone = makeTrack(join(folder, 'Gone.flac'), { title: 'Gone', artist: 'A' })
    makeTrack(join(folder, 'Here.flac'), { title: 'Here', artist: 'A' })
    surco = await openApp({ settings: {}, destination: 'beside' })
    await surco.drop(folder)
    renameSync(gone, join(folder, 'Elsewhere.flac'))
    await surco.convertAll()
    await screen.findByTestId('batch-summary', {}, { timeout: 60_000 })
    expect(aiffs(folder)).toEqual(['Here.aiff'])
    expect(badges()).toContain('danger')
  }, 120_000)
})

// Windows has no such permission bits, and root reads and writes past them.
describe.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'Convert into a folder that cannot be written',
  () => {
    it('leaves the original alone and marks the row', async () => {
      const folder = scenarioDir('locked-folder')
      const source = makeTrack(join(folder, 'Locked.flac'), { title: 'Locked', artist: 'A' })
      const before = audioMd5(source)
      surco = await openApp({ settings: {}, destination: 'beside' })
      await surco.drop(folder)
      chmodSync(folder, 0o555)
      locked = folder
      await surco.convertAll()
      await screen.findByTestId('batch-summary', {}, { timeout: 60_000 })
      await waitFor(() => expect(badges()).toEqual(['danger']))
      expect(existsSync(source)).toBe(true)
      expect(audioMd5(source)).toBe(before)
      expect(aiffs(folder)).toEqual([])
    }, 120_000)
  },
)
