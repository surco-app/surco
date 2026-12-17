import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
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
const untaggedMp3 = () => encoded('a.mp3', ['-write_xing', '0', '-id3v2_version', '0'])
const vbrMp3 = () => encoded('a.mp3', ['-q:a', '4'])
const alacM4a = () => encoded('a.m4a', ['-c:a', 'alac'])
const ffmpegAacM4a48k = () => encoded('a.m4a', ['-ar', '48000', '-c:a', 'aac'])

async function vbriMp3(): Promise<string> {
  const file = await untaggedMp3()
  const bytes = await readFile(file)
  bytes.write('VBRI', 36, 'latin1')
  await writeFile(file, bytes)
  return file
}

// ffmpeg's own AAC encoder primes 1024 samples; the measured files (aac_at) carry 2112 in the
// edit list, so the fixture takes that edit list.
async function aacAtM4a48k(): Promise<string> {
  const file = await ffmpegAacM4a48k()
  const bytes = await readFile(file)
  const mediaTimeAt = bytes.indexOf('elst', 0, 'latin1') + 16
  expect(bytes.readUInt32BE(mediaTimeAt)).toBe(1024)
  bytes.writeUInt32BE(2112, mediaTimeAt)
  await writeFile(file, bytes)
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
    const file = await aacAtM4a48k()
    expect(await programLeadOfFile('traktor', file)).toBe(0)
    expect(await programLeadOfFile('virtualdj', file)).toBe(0)
  })

  it('puts an AAC M4A in Engine 2112 samples behind ffmpeg, so its cues move to the right beat', async () => {
    const file = await aacAtM4a48k()
    expect(await programLeadOfFile('engine', file)).toBeCloseTo(-44, 6)
  })

  it('leaves a VBR MP3 unmeasured in Engine and VirtualDJ so the transfer skips it', async () => {
    for (const file of [await vbrMp3(), await vbriMp3()])
      for (const program of ['engine', 'virtualdj'] as DjProgram[])
        expect(await programLeadOfFile(program, file)).toBeNull()
  })

  it('leaves an ALAC M4A unmeasured in Engine, Traktor and VirtualDJ', async () => {
    const file = await alacM4a()
    for (const program of ['engine', 'traktor', 'virtualdj'] as DjProgram[])
      expect(await programLeadOfFile(program, file)).toBeNull()
  })

  it('leaves an AAC M4A with a priming other than 2112 samples unmeasured', async () => {
    const file = await ffmpegAacM4a48k()
    for (const program of ['engine', 'traktor', 'virtualdj'] as DjProgram[])
      expect(await programLeadOfFile(program, file)).toBeNull()
  })
})
