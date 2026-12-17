import { execFileSync } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('./settings', () => ({ getSettings: () => ({ traktorNmlPath: '' }) }))

import type { DjProgram } from '../shared/djProgram'
import { programLeadOfFile } from './programClock'
import { rekordboxLeadOfFile } from './rekordboxTimeline'
import { traktorLeadOfFile } from './traktorTimeline'

const PROGRAMS: DjProgram[] = ['rekordbox', 'traktor', 'engine', 'serato', 'virtualdj']

async function encoded(name: string, args: string[]): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'surco-progclock-'))
  const file = join(dir, name)
  execFileSync(ffmpegStatic as unknown as string, [
    '-y',
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=1',
    ...args,
    file,
  ])
  return file
}

const lameMp3 = () => encoded('a.mp3', [])
const untaggedMp3 = () => encoded('a.mp3', ['-write_xing', '0'])
const aacM4a48k = () => encoded('a.m4a', ['-ar', '48000', '-c:a', 'aac'])

describe('programLeadOfFile', () => {
  it('gives 0 for every program on a WAV because decoded audio and the file share one clock', async () => {
    for (const program of PROGRAMS) expect(await programLeadOfFile(program, '/m/a.wav')).toBe(0)
  })

  it('gives each program its own lead on a LAME MP3 so cues can be shifted between clocks', async () => {
    const file = await lameMp3()
    expect(await programLeadOfFile('rekordbox', file)).toBe(await rekordboxLeadOfFile(file))
    expect(await programLeadOfFile('traktor', file)).toBe(await traktorLeadOfFile(file))
    expect(await programLeadOfFile('serato', file)).toBe(0)
    expect(await programLeadOfFile('engine', file)).toBe(0)
  })

  it('reads a LAME MP3 in Engine and VirtualDJ on the clock of its WAV, as their grids measured', async () => {
    const file = await lameMp3()
    expect(await programLeadOfFile('engine', file)).toBe(0)
    expect(await programLeadOfFile('virtualdj', file)).toBe(0)
  })

  it('reads an MP3 with no gapless tag on ffmpeg clock in Traktor, Engine and VirtualDJ', async () => {
    const file = await untaggedMp3()
    for (const program of ['traktor', 'engine', 'virtualdj'] as DjProgram[])
      expect(await programLeadOfFile(program, file)).toBe(0)
  })

  it('reads an AAC M4A on ffmpeg clock in Traktor and VirtualDJ', async () => {
    const file = await aacM4a48k()
    expect(await programLeadOfFile('traktor', file)).toBe(0)
    expect(await programLeadOfFile('virtualdj', file)).toBe(0)
  })

  it('puts an AAC M4A in Engine 2112 samples behind ffmpeg, so its cues move to the right beat', async () => {
    const file = await aacM4a48k()
    expect(await programLeadOfFile('engine', file)).toBeCloseTo(-44, 6)
  })
})
