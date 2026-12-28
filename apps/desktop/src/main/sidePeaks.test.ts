import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

// The peaks are kept on disk, so Electron's folder is one made for this file.
vi.mock('electron', () => {
  const { mkdtempSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const { join } = require('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'surco-side-peaks-cache-'))
  return { app: { isPackaged: false, getPath: () => dir }, ipcMain: { handle: vi.fn() } }
})
vi.mock('electron-log/main', () => ({
  default: { warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

import { app } from 'electron'
import type { DeclickConfig } from '../shared/types'
import { activity } from './activity'
import { isAbortError } from './analysisCancel'
import { sidePeaks } from './sidePeaks'

const FF = ffmpegStatic as unknown as string
const root = mkdtempSync(join(tmpdir(), 'surco-side-peaks-'))
afterAll(() => {
  rmSync(app.getPath('userData'), { recursive: true, force: true })
  rmSync(root, { recursive: true, force: true })
})

let measured = 0
beforeEach(() => {
  measured = 0
})
activity.subscribe((event) => {
  if (event.kind === 'analyze' && event.phase === 'start') measured++
})

const OFF: DeclickConfig = { mode: 'off', noise: 'off' }

// The level of the recording at each moment, as a 24-bit side of a 440 Hz tone.
let made = 0
function recording(expr: string, seconds: number): string {
  const path = join(root, `side-${made++}.wav`)
  const source = `aevalsrc=${expr}:s=44100:d=${seconds}`
  execFileSync(FF, ['-v', 'error', '-f', 'lavfi', '-i', source, '-c:a', 'pcm_s24le', path])
  return path
}
const dbfs = (db: number): string => (10 ** (db / 20)).toFixed(8)
const TONE = 'sin(2*PI*440*t)'

const TWO_SONGS = [
  { startSec: 0, endSec: 2.5 },
  { startSec: 2.5, endSec: 5 },
]
const twoTones = (): string => recording(`if(lt(t\\,2.5)\\,${dbfs(-20)}\\,${dbfs(-8)})*${TONE}`, 5)

describe('the peaks of a side', () => {
  it('a click repaired away does not hold the side down', async () => {
    const click = `if(between(t\\,1\\,1.00004)\\,0.9\\,${dbfs(-20)}*${TONE})`
    const path = recording(click, 2.5)
    const piece = { startSec: 0, endSec: 2.5 }
    const [raw] = await sidePeaks(path, [{ ...piece, declick: OFF }])
    const [repaired] = await sidePeaks(path, [
      { ...piece, declick: { mode: 'standard', noise: 'off' } },
    ])
    expect(raw).toBeCloseTo(-0.92, 1)
    expect(repaired).toBeCloseTo(-20, 0)
  })

  it('a silent song neither fails nor counts', async () => {
    const path = recording(`if(lt(t\\,1)\\,0\\,${dbfs(-8)}*${TONE})`, 2)
    const peaks = await sidePeaks(path, [
      { startSec: 0, endSec: 0.9, declick: OFF },
      { startSec: 1, endSec: 2, declick: OFF },
    ])
    expect(peaks).toEqual([null, expect.closeTo(-8, 1)])
  })

  it('hears nothing of the songs before and after a piece', async () => {
    const level = `if(between(t\\,2.5\\,3.5)\\,${dbfs(-20)}\\,${dbfs(-3)})*${TONE}`
    const [peak] = await sidePeaks(recording(level, 6), [
      { startSec: 2.5, endSec: 3.5, declick: OFF },
    ])
    expect(peak).toBeCloseTo(-20, 1)
  })

  it('keeps each piece it measured, by where it is and how it is repaired', async () => {
    const path = twoTones()
    const pieces = TWO_SONGS.map((song) => ({ ...song, declick: OFF }))
    const first = await sidePeaks(path, pieces)
    expect(measured).toBe(2)
    expect(await sidePeaks(path, pieces)).toEqual(first)
    expect(measured).toBe(2)
    await sidePeaks(path, [{ ...pieces[0], endSec: 2.4 }, pieces[1]])
    expect(measured).toBe(3)
    await sidePeaks(path, [{ ...pieces[0], declick: { mode: 'soft', noise: 'off' } }, pieces[1]])
    expect(measured).toBe(4)
  })

  // Taken for silence, it would leave the song out of the gain of the others with nothing said.
  it('fails for a piece it cannot read, instead of taking it for silence', async () => {
    const path = twoTones()
    await expect(sidePeaks(path, [{ startSec: 60, endSec: 90, declick: OFF }])).rejects.toThrow()
    const text = join(root, 'not-audio.wav')
    copyFileSync(__filename, text)
    await expect(sidePeaks(text, [{ ...TWO_SONGS[0], declick: OFF }])).rejects.toThrow()
  })

  it('stops when it is cancelled', async () => {
    const pieces = [{ ...TWO_SONGS[0], declick: OFF }]
    await expect(sidePeaks(twoTones(), pieces, AbortSignal.abort())).rejects.toSatisfy(isAbortError)
  })
})
