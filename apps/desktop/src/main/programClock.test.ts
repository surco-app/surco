import { execFileSync } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { describe, expect, it } from 'vitest'
import type { DjProgram } from '../shared/djProgram'
import { programLeadOfFile } from './programClock'
import { rekordboxLeadOfFile } from './rekordboxTimeline'
import { seratoLeadOfFile } from './seratoClock'
import { traktorLeadOfFile } from './traktorTimeline'

const PROGRAMS: DjProgram[] = ['rekordbox', 'traktor', 'engine', 'serato', 'virtualdj']

async function lameMp3(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'surco-progclock-'))
  const file = join(dir, 'a.mp3')
  execFileSync(ffmpegStatic as unknown as string, [
    '-y',
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=1',
    file,
  ])
  return file
}

async function m4a(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'surco-progclock-'))
  const file = join(dir, 'a.m4a')
  await writeFile(file, Buffer.alloc(64))
  return file
}

describe('programLeadOfFile', () => {
  it('gives 0 for every program on a WAV because decoded audio and the file share one clock', async () => {
    for (const program of PROGRAMS) expect(await programLeadOfFile(program, '/m/a.wav')).toBe(0)
  })

  it('gives each program its own lead on a LAME MP3 so cues can be shifted between clocks', async () => {
    const file = await lameMp3()
    expect(await programLeadOfFile('rekordbox', file)).toBe(await rekordboxLeadOfFile(file))
    expect(await programLeadOfFile('traktor', file)).toBe(await traktorLeadOfFile(file))
    expect(await programLeadOfFile('serato', file)).toBe(0)
    expect(await programLeadOfFile('engine', file)).toBeNull()
  })

  it('places VirtualDJ MP3 cues one frame at 44.1 kHz before Serato', async () => {
    const file = await lameMp3()
    const serato = await seratoLeadOfFile(file, 44100)
    expect(await programLeadOfFile('virtualdj', file)).toBeCloseTo(serato - 26.12, 2)
  })

  it('is not measured for Engine, Traktor and VirtualDJ on an M4A', async () => {
    const file = await m4a()
    for (const program of ['engine', 'traktor', 'virtualdj'] as DjProgram[])
      expect(await programLeadOfFile(program, file)).toBeNull()
  })
})
