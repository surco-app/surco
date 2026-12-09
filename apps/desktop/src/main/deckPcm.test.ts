import type { ChildProcess } from 'node:child_process'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import log from 'electron-log/main'
import ffmpegStatic from 'ffmpeg-static'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('electron-log/main', () => ({ default: { warn: vi.fn() } }))

const spawned = vi.hoisted(() => [] as ChildProcess[])
vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:child_process')>()
  return {
    ...real,
    spawn: (...args: Parameters<typeof real.spawn>) => {
      const child = real.spawn(...args)
      spawned.push(child)
      return child
    },
  }
})

import { runCueWaveFine } from './cueWaveFine'
import { deckPcmStream } from './deckPcm'
import { releaseMediaFile } from './mediaStreams'
import { rekordboxShiftOfFile } from './rekordboxTimeline'
import { traktorLeadOfFile } from './traktorTimeline'

const FF = ffmpegStatic as unknown as string
const RATE = 44100
const CLICK_FRAME = 22050
const dir = mkdtempSync(join(tmpdir(), 'surco-deck-pcm-'))

function ff(...args: string[]): void {
  execFileSync(FF, ['-y', '-v', 'error', ...args])
}

// Two seconds of silence with one full-scale-ish sample: its peak can only be that sample, in
// any codec, so where it comes out is where the decoder puts the file's own sample 22 050.
function clickWav(path: string): void {
  const frames = RATE * 2
  const wav = Buffer.alloc(44 + frames * 2)
  wav.write('RIFF', 0, 'latin1')
  wav.writeUInt32LE(36 + frames * 2, 4)
  wav.write('WAVEfmt ', 8, 'latin1')
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(RATE, 24)
  wav.writeUInt32LE(RATE * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36, 'latin1')
  wav.writeUInt32LE(frames * 2, 40)
  wav.writeInt16LE(30000, 44 + CLICK_FRAME * 2)
  writeFileSync(path, wav)
}

const ENCODINGS: Record<string, string[]> = {
  mp3: ['-c:a', 'libmp3lame', '-b:a', '320k'],
  m4a: ['-c:a', 'aac', '-b:a', '256k'],
  flac: ['-c:a', 'flac'],
  aiff: ['-c:a', 'pcm_s16be'],
}

// Where each program's timeline puts the click, in ms past where the file's own sample
// 22 050 is: rekordbox and Traktor keep the MP3's Xing frame, encoder delay and decoder delay
// (1152 + 576 + 529 samples, what a LAME-tagged file declares), rekordbox keeps the AAC
// priming of 1024 samples, and lossless formats start on their first sample everywhere.
const PROGRAM_LEAD_MS: Record<string, { rekordbox: number; traktor: number }> = {
  mp3: {
    rekordbox: ((1152 + 576 + 529) / RATE) * 1000,
    traktor: ((1152 + 576 + 529) / RATE) * 1000,
  },
  m4a: { rekordbox: (1024 / RATE) * 1000, traktor: 0 },
  flac: { rekordbox: 0, traktor: 0 },
  aiff: { rekordbox: 0, traktor: 0 },
  wav: { rekordbox: 0, traktor: 0 },
}

const files: Record<string, string> = {}

beforeAll(() => {
  files.wav = join(dir, 'click.wav')
  clickWav(files.wav)
  for (const [ext, codec] of Object.entries(ENCODINGS)) {
    files[ext] = join(dir, `click.${ext}`)
    ff('-i', files.wav, ...codec, files[ext])
  }
  // ffmpeg signs its own MP3s "Lavc"; the files DJs play are LAME's, the case both programs
  // shift by the whole encoder and decoder delay.
  const mp3 = readFileSync(files.mp3)
  mp3.write('LAME', mp3.indexOf('Lavc'), 'latin1')
  writeFileSync(files.mp3, mp3)
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

async function bytesOf(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  return Buffer.from(await new Response(stream).arrayBuffer())
}

async function pcmOf(file: string, sampleRate: number): Promise<Float32Array> {
  const bytes = await bytesOf(deckPcmStream(file, sampleRate, new AbortController().signal))
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4)
}

function loudestFrame(pcm: Float32Array): number {
  let at = 0
  for (let i = 0; i < pcm.length; i += 2) if (Math.abs(pcm[i]) > Math.abs(pcm[at])) at = i
  return at / 2
}

function loudestIndex(levels: Uint8Array): number {
  let at = 0
  for (let i = 0; i < levels.length; i++) if (levels[i] > levels[at]) at = i
  return at
}

function exited(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) resolve()
    else child.once('exit', () => resolve())
  })
}

function gone(pid: number | undefined): boolean {
  try {
    process.kill(pid as number, 0)
    return false
  } catch {
    return true
  }
}

describe('deckPcmStream', () => {
  // The deck engine plays the bytes as interleaved stereo floats at its context's rate: a
  // byte short or a channel missing shifts or silences every sample after it.
  it('decodes a 48 kHz mono file to one second of stereo floats at 44.1 kHz', async () => {
    const mono = join(dir, 'mono48k.wav')
    ff(
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:sample_rate=48000:duration=1',
      '-c:a',
      'pcm_s16le',
      mono,
    )

    const pcm = await pcmOf(mono, 44100)

    expect(Math.abs(pcm.length - 44100 * 2)).toBeLessThanOrEqual(2)
    for (let i = 0; i < pcm.length; i += 2) expect(pcm[i + 1]).toBe(pcm[i])
  })

  // What the DJ hears must sit where the waveform draws it, within 1 ms, on every program's
  // timeline. The waveform is ffmpeg's decode moved by each program's shift, and the deck adds
  // the same shift (its deckLead), so the deck's decode has to put each sample exactly where
  // the waveform's decode does: here, on the file's own sample, in every format.
  for (const ext of ['wav', 'mp3', 'm4a', 'flac', 'aiff']) {
    it(`plays the ${ext} click on the program's timeline where the waveform draws it`, async () => {
      const file = files[ext]
      const frame = loudestFrame(await pcmOf(file, RATE))
      const waveMs = loudestIndex(await runCueWaveFine(file, FF, RATE, 1, 30_000))
      const deckMs = (frame / RATE) * 1000

      expect(Math.abs(frame - CLICK_FRAME)).toBeLessThanOrEqual(1)
      expect(Math.abs(deckMs - waveMs)).toBeLessThanOrEqual(1)
      const sourceMs = (CLICK_FRAME / RATE) * 1000
      const rekordbox = await rekordboxShiftOfFile(file, RATE)
      const traktor = (await traktorLeadOfFile(file)) ?? 0
      expect(
        Math.abs(deckMs + rekordbox - (sourceMs + PROGRAM_LEAD_MS[ext].rekordbox)),
      ).toBeLessThanOrEqual(1)
      expect(
        Math.abs(deckMs + traktor - (sourceMs + PROGRAM_LEAD_MS[ext].traktor)),
      ).toBeLessThanOrEqual(1)
    })
  }

  // The deck may run at 48 kHz: the resampler must not move the click either.
  it('keeps the click on its sample when asked at 48 kHz', async () => {
    for (const ext of ['wav', 'mp3', 'm4a', 'flac', 'aiff']) {
      const frame = loudestFrame(await pcmOf(files[ext], 48000))
      expect(Math.abs(frame - (CLICK_FRAME * 48000) / RATE), ext).toBeLessThanOrEqual(1)
    }
  })

  // Loading another track over a deck abandons the decode in flight; an ffmpeg left behind
  // keeps a core busy and a file open (on Windows, unsaveable) for the rest of the track. A
  // pipe that never delivers stands for a file on a stalled share: ffmpeg waits on it without
  // ever writing, so only a kill can end it. It has to be one ffmpeg cannot catch: on Linux a
  // SIGTERM that lands once ffmpeg is up only sets its quit flag, and the open of the stalled
  // file goes back to waiting, so the release of a saved-over track would wait for ever.
  function stalled(name: string): string {
    const fifo = join(dir, name)
    execFileSync('mkfifo', [fifo])
    return fifo
  }

  function spawnedChild(before: number): Promise<ChildProcess> {
    const child = spawned[before]
    return new Promise((resolve) => child.once('spawn', () => resolve(child)))
  }

  it('kills ffmpeg when the request is aborted', async () => {
    const abort = new AbortController()
    const before = spawned.length
    const reader = deckPcmStream(stalled('abort.wav'), 48000, abort.signal).getReader()
    const child = await spawnedChild(before)

    abort.abort()

    await expect(reader.read()).rejects.toBeDefined()
    await exited(child)
    expect(gone(child.pid)).toBe(true)
    expect(child.signalCode).toBe('SIGKILL')
  })

  // A deck left silent by a file ffmpeg cannot read must say why in the log: a user's report
  // with nothing there cannot be told from a deck that never asked.
  it('logs the file and what ffmpeg said when a decode fails', async () => {
    const broken = join(dir, 'broken.flac')
    writeFileSync(broken, Buffer.from('not audio at all'))
    vi.mocked(log.warn).mockClear()

    await expect(
      bytesOf(deckPcmStream(broken, RATE, new AbortController().signal)),
    ).rejects.toThrow()

    expect(log.warn).toHaveBeenCalledTimes(1)
    const [line, reason] = vi.mocked(log.warn).mock.calls[0]
    expect(line).toContain(broken)
    expect(String(reason)).toMatch(/cannot determine format|invalid data/i)
  })

  // Leaving a deck mid-load is the DJ moving on, not a file that failed.
  it('logs nothing when the decode is abandoned', async () => {
    vi.mocked(log.warn).mockClear()
    const abort = new AbortController()
    const before = spawned.length
    const reader = deckPcmStream(stalled('quiet.wav'), 48000, abort.signal).getReader()
    const child = await spawnedChild(before)

    abort.abort()
    await reader.read().catch(() => {})
    await exited(child)

    expect(log.warn).not.toHaveBeenCalled()
  })

  it('kills ffmpeg when the reader gives up on the stream', async () => {
    const before = spawned.length
    const reader = deckPcmStream(
      stalled('cancel.wav'),
      48000,
      new AbortController().signal,
    ).getReader()
    const child = await spawnedChild(before)

    await reader.cancel()

    await exited(child)
    expect(gone(child.pid)).toBe(true)
  })

  // A save landing over a track releases it before each rename: on Windows the decode's ffmpeg
  // holding the file failed the save as "in use", by Surco itself. The release ends it, waits
  // for it to be gone, and ends the deck's stream inside a frame, which no finished decode does:
  // the deck reads that as let go of, not as a file it could not read.
  it('is let go of by a release of its file, which resolves once ffmpeg is gone', async () => {
    vi.mocked(log.warn).mockClear()
    const file = stalled('released.wav')
    const before = spawned.length
    const reader = deckPcmStream(file, 48000, new AbortController().signal).getReader()
    const child = await spawnedChild(before)

    await releaseMediaFile(file)

    expect(child.exitCode !== null || child.signalCode !== null).toBe(true)
    let bytes = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.length
    }
    expect(bytes % 8).not.toBe(0)
    expect(log.warn).not.toHaveBeenCalled()
  })

  it('leaves nothing for a release to wait on once a decode has ended', async () => {
    await pcmOf(files.wav, RATE)
    const before = spawned.length

    await releaseMediaFile(files.wav)

    expect(spawned).toHaveLength(before)
  })
})
