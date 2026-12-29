import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('./settings', () => ({ getSettings: () => ({ traktorNmlPath: '' }) }))

import { sameAudioThroughout } from './ffmpeg'

const FF = ffmpegStatic as unknown as string
const dir = mkdtempSync(join(tmpdir(), 'surco-same-audio-'))
const file = (name: string) => join(dir, name)
const noise = (seed: number, seconds: number) => `anoisesrc=d=${seconds}:c=pink:seed=${seed}:a=0.3`

beforeAll(() => {
  const make = (...args: string[]) => execFileSync(FF, ['-v', 'error', '-y', ...args])
  make('-f', 'lavfi', '-i', noise(5, 200), file('base.wav'))
  make('-i', file('base.wav'), '-b:a', '320k', file('copy.mp3'))
  make('-f', 'lavfi', '-i', noise(9, 200), file('other.wav'))
  make('-i', file('base.wav'), '-af', 'apad=pad_dur=4', file('longer.wav'))
  make(
    ...['-i', file('base.wav'), '-i', file('other.wav'), '-filter_complex'],
    '[0]atrim=end=120[a];[1]atrim=start=120,asetpts=PTS-STARTPTS[b];[a][b]concat=v=0:a=1',
    file('other-ending.wav'),
  )
  make(
    ...['-i', file('base.wav'), '-i', file('other.wav'), '-filter_complex'],
    '[0]atrim=end=188[a];[1]atrim=start=188,asetpts=PTS-STARTPTS[b];[a][b]concat=v=0:a=1',
    file('other-outro.wav'),
  )
  make('-i', file('base.wav'), '-t', '70', file('short.wav'))
  make('-i', file('other-outro.wav'), '-ss', '125', '-t', '70', file('short-tail.wav'))
  make('-i', file('base.wav'), '-ss', '125', '-t', '70', file('short-base.wav'))
}, 60_000)

describe('sameAudioThroughout', () => {
  // The two copies are usually different formats, which never match bit by bit.
  it('takes an MP3 of the same master for the same audio', async () => {
    expect(await sameAudioThroughout(file('base.wav'), file('copy.mp3'))).toBe(true)
  })

  it('tells another recording of the same length apart', async () => {
    expect(await sameAudioThroughout(file('base.wav'), file('other.wav'))).toBe(false)
  })

  // Two mixes that share their first minutes would otherwise be offered for removal.
  it('tells a mix with another ending apart', async () => {
    expect(await sameAudioThroughout(file('base.wav'), file('other-ending.wav'))).toBe(false)
  })

  // An outro of a dozen seconds is all that sets some edits apart, and the only place to hear
  // it is the very end, in a short track too.
  it('tells a mix with another outro apart', async () => {
    expect(await sameAudioThroughout(file('base.wav'), file('other-outro.wav'))).toBe(false)
    expect(await sameAudioThroughout(file('short-base.wav'), file('short-tail.wav'))).toBe(false)
    expect(await sameAudioThroughout(file('short.wav'), file('short.wav'))).toBe(true)
  })

  // The review rounds lengths, so the files themselves have the last word.
  it('tells a longer edit apart by the length of the files', async () => {
    expect(await sameAudioThroughout(file('base.wav'), file('longer.wav'))).toBe(false)
  })

  it('claims nothing about a file it cannot read', async () => {
    expect(await sameAudioThroughout(file('base.wav'), file('missing.wav'))).toBeNull()
  })
})
