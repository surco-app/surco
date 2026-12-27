import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { appendFile, rename, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { describe, expect, it, vi } from 'vitest'
import type { GridSignals } from '../shared/gridSure'
import { beatGrid } from './anlz'
import { spawnBackgroundDecode } from './ffmpegStream'
import { entries } from './folderTreeFixture'
import { cbrFrames } from './mp3Head'
import { createOwnAnalysis, runAnalysisWaves, runOwnAnalysis } from './ownAnalysis'
import { rekordboxShiftOfFile } from './rekordboxTimeline'
import { waveSpanMs } from './rekordboxWaveWrite'
import { anlzFixture, sectionOf, spikeAudio } from './spikeAudioFixture'
import { sendLogsTo } from './threadLog'

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return { ...actual, writeFile: vi.fn(actual.writeFile), rename: vi.fn(actual.rename) }
})

vi.mock('./ffmpegStream', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./ffmpegStream')>()
  return { ...actual, spawnBackgroundDecode: vi.fn(actual.spawnBackgroundDecode) }
})

const FF = ffmpegStatic as unknown as string
const work = mkdtempSync(join(tmpdir(), 'surco-own-analysis-'))
let fresh = 0
const freshDir = (): string => {
  const dir = join(work, `case-${fresh++}`)
  mkdirSync(dir)
  return dir
}

const files = {
  dat: Buffer.from('dat'),
  ext: Buffer.from('ext'),
  twoEx: Buffer.from('2ex'),
}
const ran = { files, bpm: 128, key: null }

function setup(over: Partial<Parameters<typeof createOwnAnalysis>[0]> = {}) {
  const dir = freshDir()
  const root = join(dir, 'own-analysis')
  const track = join(dir, 'track.wav')
  writeFileSync(track, 'audio')
  const own = createOwnAnalysis({ root, run: async () => ran, ...over })
  return { dir, root, track, own }
}

describe('createOwnAnalysis', () => {
  it('keeps the three files rekordbox reads when the grid is sure, with the analysed file’s size and date', async () => {
    const { root, track, own } = setup()
    const analysis = await own.analyse(track)
    const { size, mtimeMs } = await stat(track)
    expect(analysis).toEqual({
      path: track,
      size,
      mtimeMs,
      bpm: 128,
      key: null,
      dir: expect.any(String),
    })
    expect(entries(root)).toEqual([analysis?.dir.slice(root.length + 1)])
    expect(entries(analysis?.dir ?? '')).toEqual(['ANLZ0000.2EX', 'ANLZ0000.DAT', 'ANLZ0000.EXT'])
    expect(readFileSync(join(analysis?.dir ?? '', 'ANLZ0000.DAT'))).toEqual(files.dat)
    expect(readFileSync(join(analysis?.dir ?? '', 'ANLZ0000.EXT'))).toEqual(files.ext)
    expect(readFileSync(join(analysis?.dir ?? '', 'ANLZ0000.2EX'))).toEqual(files.twoEx)
  })

  it('keeps nothing when the track could not be analysed', async () => {
    const { root, track, own } = setup({ run: async () => null })
    expect(await own.analyse(track)).toBeNull()
    expect(entries(root)).toEqual([])
  })

  it('keeps nothing when the audio changes while it is analysed, because the result belongs to the old audio', async () => {
    const { root, track, own } = setup({
      run: async (path) => {
        await appendFile(path, ' and more')
        return ran
      },
    })
    expect(await own.analyse(track)).toBeNull()
    expect(entries(root)).toEqual([])
  })

  it('keeps two tracks of the same name, size and date in different folders apart', async () => {
    const { dir, root, track, own } = setup()
    const twin = join(dir, 'other', 'track.wav')
    mkdirSync(dirname(twin))
    writeFileSync(twin, 'audio')
    const date = new Date('2026-12-01T10:00:00Z')
    utimesSync(track, date, date)
    utimesSync(twin, date, date)
    const first = await own.analyse(track)
    const second = await own.analyse(twin)
    expect(first?.dir).not.toBe(second?.dir)
    expect(entries(root)).toHaveLength(2)
  })

  it('never reuses the files of a track rewritten since, even at the same size', async () => {
    const { root, track, own } = setup()
    utimesSync(track, new Date('2026-12-01T10:00:00Z'), new Date('2026-12-01T10:00:00Z'))
    const first = await own.analyse(track)
    writeFileSync(track, 'AUDIO')
    utimesSync(track, new Date('2026-12-02T10:00:00Z'), new Date('2026-12-02T10:00:00Z'))
    const rewritten = await own.analyse(track)
    expect(first?.dir).not.toBe(rewritten?.dir)
    expect(entries(root)).toHaveLength(2)
  })

  it('leaves no folder behind when a write fails, so a half-written analysis never reaches rekordbox', async () => {
    const { root, track, own } = setup()
    const real = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    vi.mocked(writeFile)
      .mockImplementationOnce(real.writeFile)
      .mockRejectedValueOnce(new Error('disk full'))
    await expect(own.analyse(track)).rejects.toThrow('disk full')
    expect(entries(root)).toEqual([])
  })

  it('discards its own folder and nothing beside it', async () => {
    const { root, track, own } = setup()
    const analysis = await own.analyse(track)
    const neighbour = join(root, 'neighbour')
    mkdirSync(neighbour)
    writeFileSync(join(neighbour, 'keep'), 'x')
    await own.discard({ dir: analysis?.dir ?? '' })
    expect(entries(root)).toEqual(['neighbour'])
    expect(entries(neighbour)).toEqual(['keep'])
  })

  it('analyses the same file twice into one complete folder, both calls answering', async () => {
    const { root, track, own } = setup()
    const first = await own.analyse(track)
    const second = await own.analyse(track)
    expect(second?.dir).toBe(first?.dir)
    expect(entries(root)).toEqual([first?.dir.slice(root.length + 1)])
    expect(entries(first?.dir ?? '')).toEqual(['ANLZ0000.2EX', 'ANLZ0000.DAT', 'ANLZ0000.EXT'])
  })

  it('answers two analyses of the same file at once with one complete folder', async () => {
    const { root, track, own } = setup()
    const [a, b] = await Promise.all([own.analyse(track), own.analyse(track)])
    expect(a?.dir).toBe(b?.dir)
    expect(entries(root)).toEqual([a?.dir.slice(root.length + 1)])
    expect(entries(a?.dir ?? '')).toEqual(['ANLZ0000.2EX', 'ANLZ0000.DAT', 'ANLZ0000.EXT'])
  })

  it('leaves an earlier complete analysis of the same bytes as it is, even when writing again would fail', async () => {
    const { root, track, own } = setup()
    const first = await own.analyse(track)
    vi.mocked(writeFile).mockRejectedValueOnce(new Error('disk full'))
    vi.mocked(rename).mockRejectedValueOnce(new Error('disk gone'))
    try {
      expect((await own.analyse(track))?.dir).toBe(first?.dir)
      expect(entries(root)).toEqual([first?.dir.slice(root.length + 1)])
      expect(entries(first?.dir ?? '')).toEqual(['ANLZ0000.2EX', 'ANLZ0000.DAT', 'ANLZ0000.EXT'])
    } finally {
      vi.mocked(writeFile).mockReset()
      vi.mocked(rename).mockReset()
    }
  })

  it('leaves no folder when putting the first analysis in place fails', async () => {
    const { root, track, own } = setup()
    vi.mocked(rename).mockRejectedValueOnce(new Error('disk gone'))
    await expect(own.analyse(track)).rejects.toThrow('disk gone')
    expect(entries(root)).toEqual([])
  })

  it('refuses to discard a folder outside its own, or its own whole folder', async () => {
    const { dir, root, track, own } = setup()
    const analysis = await own.analyse(track)
    const outside = join(dir, 'outside')
    mkdirSync(outside)
    writeFileSync(join(outside, 'keep'), 'x')
    await expect(own.discard({ dir: outside })).rejects.toThrow()
    await expect(own.discard({ dir: join(root, '..', 'outside') })).rejects.toThrow()
    await expect(own.discard({ dir: root })).rejects.toThrow()
    const prefixSibling = `${root}-other`
    mkdirSync(prefixSibling)
    writeFileSync(join(prefixSibling, 'keep'), 'x')
    await expect(own.discard({ dir: prefixSibling })).rejects.toThrow()
    expect(entries(prefixSibling)).toEqual(['keep'])
    await expect(own.discard({ dir: join(analysis?.dir ?? '', 'ANLZ0000.DAT') })).rejects.toThrow()
    expect(entries(outside)).toEqual(['keep'])
    expect(entries(analysis?.dir ?? '')).toHaveLength(3)
    expect(existsSync(track)).toBe(true)
  })
})

describe('runOwnAnalysis', () => {
  const audio = join(work, 'audio')
  mkdirSync(audio)
  const raw = join(audio, 'spike.f32')
  writeFileSync(raw, Buffer.from(spikeAudio(44100).buffer))
  const SPIKE_SAMPLES = spikeAudio(44100).length
  const encode = (name: string, ...args: string[]): string => {
    const file = join(audio, name)
    execFileSync(FF, [
      '-y',
      '-v',
      'error',
      '-f',
      'f32le',
      '-ar',
      '44100',
      '-ac',
      '1',
      '-i',
      raw,
      ...args,
      file,
    ])
    return file
  }
  // ffmpeg writes its own Lavc tag in the Info frame; LAME's tag has the same layout, so naming
  // the encoder LAME gives the MP3 rekordbox's measured LAME timeline, as cuesIpc's tests do.
  const encodeLame = (name: string, ...args: string[]): string => {
    const file = encode(name, ...args)
    const bytes = readFileSync(file)
    bytes.write('LAME', bytes.indexOf('Lavc'), 'latin1')
    writeFileSync(file, bytes)
    return file
  }
  const sure = () => true
  const job = async (input: string, sampleRate = 44100) => {
    const shiftMs = await rekordboxShiftOfFile(input, 44100)
    return runOwnAnalysis(
      {
        input,
        ffmpegPath: FF,
        sampleRate,
        shiftMs,
        durationMs: shiftMs + (SPIKE_SAMPLES / 44100) * 1000,
      },
      sure,
    )
  }
  const pwv3Entries = (ext: Buffer) => sectionOf(ext, 'PWV3').readUInt32BE(16)
  const pvbrTotal = (dat: Buffer) => {
    const pvbr = sectionOf(dat, 'PVBR')
    return pvbr.readUInt32BE(pvbr.length - 4)
  }

  it('analyses a WAV on rekordbox’s timeline: its grid, tempo, key and as many waveform entries as rekordbox drew', async () => {
    const out = await job(encode('spike.wav'))
    expect(out).not.toBeNull()
    if (!out) return
    const grid = beatGrid(Buffer.from(out.files.dat))
    expect(out.bpm).toBeCloseTo(128, 1)
    expect(Math.round(out.bpm * 100) / 100).toBe(out.bpm)
    expect(grid[0].bpm).toBe(out.bpm)
    expect(Math.abs(grid[0].ms - 100)).toBeLessThan(5)
    expect(grid.length).toBeGreaterThan(220)
    expect(out.key).not.toBeNull()
    const pqt2 = sectionOf(Buffer.from(out.files.ext), 'PQT2')
    const micros = grid.map((_, i) => pqt2.readUInt16BE(56 + i * 2))
    expect(micros.some((us) => us > 0)).toBe(true)
    expect(micros.every((us) => us < 1000)).toBe(true)
    expect(pwv3Entries(Buffer.from(out.files.ext))).toBe(pwv3Entries(anlzFixture('wav', 'EXT')))
    expect(pvbrTotal(Buffer.from(out.files.dat))).toBe(0)
  }, 30_000)

  it('draws the waves alone of a track rekordbox analysed, the very bytes of the whole analysis, so a relocated track gets the wave Surco would write', async () => {
    const input = encode('spike-waves.wav')
    const shiftMs = await rekordboxShiftOfFile(input, 44100)
    const durationMs = shiftMs + (SPIKE_SAMPLES / 44100) * 1000
    const waves = await runAnalysisWaves({
      input,
      ffmpegPath: FF,
      sampleRate: 44100,
      shiftMs,
      durationMs,
    })
    const whole = await job(input)
    if (!waves || !whole) throw new Error('not analysed')
    expect(
      Buffer.from(waves.colour.pwv5).equals(sectionOf(Buffer.from(whole.files.ext), 'PWV5')),
    ).toBe(true)
    expect(
      Buffer.from(waves.mono.pwav).equals(sectionOf(Buffer.from(whole.files.dat), 'PWAV')),
    ).toBe(true)
    expect(
      Buffer.from(waves.colour.pwvc).equals(sectionOf(Buffer.from(whole.files.twoEx), 'PWVC')),
    ).toBe(true)
    expect(
      await runAnalysisWaves({
        input,
        ffmpegPath: FF,
        sampleRate: 44100,
        shiftMs,
        durationMs: 20 * 60_000 + 1,
      }),
    ).toBeNull()
  }, 30_000)

  // Ten stereo seconds of the spike in a 32-bit float WAV, the right channel at half the left's
  // level, with whatever the test does to the samples (left, right, left…).
  const FLOAT_FRAMES = 441_000
  const wavesOfFloats = async (name: string, change: (samples: Float32Array) => void) => {
    const mono = spikeAudio(44100).subarray(441_000, 441_000 + FLOAT_FRAMES)
    const samples = Float32Array.from({ length: FLOAT_FRAMES * 2 }, (_, i) =>
      i % 2 ? mono[i >> 1] / 2 : mono[i >> 1],
    )
    change(samples)
    const pcm = join(audio, `${name}.f32`)
    const input = join(audio, `${name}.wav`)
    writeFileSync(pcm, Buffer.from(samples.buffer))
    const format = ['-f', 'f32le', '-ar', '44100', '-ac', '2']
    execFileSync(FF, ['-y', '-v', 'error', ...format, '-i', pcm, '-c:a', 'pcm_f32le', input])
    const waves = await runAnalysisWaves({
      input,
      ffmpegPath: FF,
      sampleRate: 44100,
      shiftMs: 0,
      durationMs: 10_000,
    })
    if (!waves) throw new Error('no waves')
    return waves
  }
  const at = (index: number, value: number) => (samples: Float32Array) => {
    samples[index] = value
  }

  it.each([
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['minus Infinity', Number.NEGATIVE_INFINITY],
  ])('draws a file with one %s sample as if it were silent there', async (name, value) => {
    const broken = await wavesOfFloats(`broken-${name}`, at(300_000, value))
    expect(broken).toEqual(await wavesOfFloats(`silent-${name}`, at(300_000, 0)))
    expect(Buffer.from(broken.mono.pwv3).some((v, i) => i >= 24 && (v & 31) === 31)).toBe(true)
  })

  it('counts one stray sample far over full scale as full scale, so the track is not drawn flat', async () => {
    expect(await wavesOfFloats('stray', at(300_000, 40))).toEqual(
      await wavesOfFloats('stray-full', at(300_000, 1)),
    )
  })

  // rekordbox's drawings of 50 MP3 and M4A files that decode past full scale are the ones of each
  // channel cut there before they are mixed: cut after the mix, or not at all, they come out lower.
  it('cuts each channel at full scale before mixing them, as rekordbox does', async () => {
    const loud = await wavesOfFloats('loud', (samples) => {
      for (let i = 0; i < samples.length; i++) samples[i] *= 1.8
    })
    const cut = await wavesOfFloats('loud-cut', (samples) => {
      for (let i = 0; i < samples.length; i++)
        samples[i] = Math.max(-1, Math.min(1, samples[i] * 1.8))
    })
    expect(loud).toEqual(cut)
  })

  // The cut takes seconds on a long file, and samples stored as integers can neither pass full
  // scale nor hold NaN.
  it.each([
    ['pcm_s16le', false],
    ['pcm_s24be', false],
    ['pcm_u8', false],
    ['flac', false],
    ['alac', false],
    ['pcm_f32le', true],
    ['pcm_f64be', true],
    ['mp3', true],
    ['aac', true],
    ['', true],
    [undefined, true],
  ])('cuts the decode of a %s file at full scale: %s', async (codec, cut) => {
    vi.mocked(spawnBackgroundDecode).mockClear()
    await runAnalysisWaves({
      input: encode('spike-codec.wav', '-t', '2'),
      ffmpegPath: FF,
      sampleRate: 44100,
      codec,
      shiftMs: 0,
      durationMs: 2000,
    })
    const [[, args]] = vi.mocked(spawnBackgroundDecode).mock.calls
    expect(args.some((arg) => arg.includes('clip('))).toBe(cut)
  })

  // rekordbox's seek index is only known for a LAME CBR MP3, which the whole analysis needs;
  // the waves of a track rekordbox already analysed need only the decode and its codec delay,
  // so a VBR or other encoder's MP3 relocated onto today's audio still gets today's wave.
  it('draws the waves of a VBR MP3 from another encoder, to the end of its audio', async () => {
    const input = encode('spike-vbr.mp3', '-c:a', 'libmp3lame', '-q:a', '2')
    const shiftMs = await rekordboxShiftOfFile(input, 44100)
    const durationMs = shiftMs + (SPIKE_SAMPLES / 44100) * 1000
    const waves = await runAnalysisWaves({
      input,
      ffmpegPath: FF,
      sampleRate: 44100,
      shiftMs,
      durationMs,
    })
    if (!waves) throw new Error('no waves')
    expect(Math.abs((waveSpanMs(waves) ?? 0) - durationMs)).toBeLessThan(60)
  }, 30_000)

  it('analyses an M4A on rekordbox’s timeline, priming and last AAC frame included', async () => {
    const out = await job(encode('spike.m4a', '-c:a', 'aac', '-b:a', '256k'))
    expect(out).not.toBeNull()
    if (!out) return
    expect(pwv3Entries(Buffer.from(out.files.ext))).toBe(pwv3Entries(anlzFixture('m4a', 'EXT')))
    expect(pvbrTotal(Buffer.from(out.files.dat))).toBe(0)
  }, 30_000)

  it('analyses a constant-bitrate MP3 over its whole frames and writes them in the seek index', async () => {
    const input = encodeLame('spike-cbr.mp3', '-b:a', '320k')
    const out = await job(input)
    expect(out).not.toBeNull()
    if (!out) return
    const frames = cbrFrames(readFileSync(input)) ?? 0
    expect(pvbrTotal(Buffer.from(out.files.dat))).toBe(frames * 1152)
    expect(pwv3Entries(Buffer.from(out.files.ext))).toBe(Math.ceil((frames * 1152 * 150) / 44100))
  }, 30_000)

  // A beat sits 2 ms after the kick's rise and an entry lasts 6.67 ms, so a grid and a waveform on
  // the same timeline put the kick's first loud entry within one entry of its beat. The spike's
  // outro still kicks on beat 223, far enough in for a wrong tempo or length to show.
  const LOUD = 10
  const ENTRY_MS = 1000 / 150
  const firstLoudMs = (ext: Buffer, fromMs: number) => {
    const pwv3 = sectionOf(ext, 'PWV3')
    const body = pwv3.subarray(pwv3.readUInt32BE(4))
    for (let i = Math.max(0, Math.floor(fromMs / ENTRY_MS)); i < body.length; i++)
      if ((body[i] & 0x1f) >= LOUD) return i * ENTRY_MS
    return Number.NaN
  }
  it.each([
    ['WAV', 'spike-grid.wav', [] as string[], encode],
    ['M4A', 'spike-grid.m4a', ['-c:a', 'aac', '-b:a', '256k'], encode],
    ['CBR MP3', 'spike-grid.mp3', ['-b:a', '320k'], encodeLame],
  ])(
    'lays the %s grid on the kicks its waveform draws',
    async (_kind, name, args, encoded) => {
      const out = await job(encoded(name, ...args))
      expect(out).not.toBeNull()
      if (!out) return
      const grid = beatGrid(Buffer.from(out.files.dat))
      const ext = Buffer.from(out.files.ext)
      for (const beat of [grid[0], grid[223]])
        expect(Math.abs(firstLoudMs(ext, beat.ms - 100) - beat.ms)).toBeLessThanOrEqual(ENTRY_MS)
    },
    30_000,
  )

  // The waveform decode and every waveform are most of the work, and an unsure grid is never
  // written: the verdict comes right after the grid, and its signals stay in the log for the
  // measurement that will set the thresholds.
  it('stops after the grid when it is not sure, decoding once and logging the track with its signals', async () => {
    const input = encode('spike-unsure.wav')
    const decoder = vi.mocked(spawnBackgroundDecode)
    decoder.mockClear()
    const lines: string[] = []
    sendLogsTo({ info: (text) => lines.push(text), warn: (text) => lines.push(text) })
    const sure = vi.fn((_signals: GridSignals | null) => false)
    try {
      const shiftMs = await rekordboxShiftOfFile(input, 44100)
      const out = await runOwnAnalysis(
        {
          input,
          ffmpegPath: FF,
          sampleRate: 44100,
          shiftMs,
          durationMs: shiftMs + (SPIKE_SAMPLES / 44100) * 1000,
        },
        sure,
      )
      expect(out).toBeNull()
    } finally {
      sendLogsTo({ info: () => {}, warn: () => {} })
    }
    expect(sure).toHaveBeenCalledTimes(1)
    const signals = sure.mock.calls[0][0]
    expect(signals).toEqual(expect.objectContaining({ phaseScore: expect.any(Number) }))
    expect(decoder.mock.calls.map(([, args]) => args[args.indexOf('-ar') + 1])).toEqual(['11025'])
    expect(lines).toEqual([
      `own analysis of spike-unsure.wav left to rekordbox, grid not sure: ${JSON.stringify(signals)}`,
    ])
  }, 30_000)

  it('leaves out a track over 20 minutes before decoding it, because a long mix would hold more than a gigabyte', async () => {
    const input = encode('spike-long.wav')
    const decoder = vi.mocked(spawnBackgroundDecode)
    decoder.mockClear()
    const at = (durationMs: number) =>
      runOwnAnalysis({ input, ffmpegPath: FF, sampleRate: 44100, shiftMs: 0, durationMs })
    expect(await at(20 * 60_000 + 1)).toBeNull()
    expect(decoder).not.toHaveBeenCalled()
    decoder.mockImplementationOnce(() => {
      throw new Error('decoder reached')
    })
    await expect(at(20 * 60_000 - 1)).rejects.toThrow('decoder reached')
  }, 30_000)

  it('leaves out a constant-bitrate MP3 that ffmpeg encoded, because rekordbox starts it about 25 ms off and nothing has measured by how much', async () => {
    expect(await job(encode('spike-lavc.mp3', '-b:a', '320k'))).toBeNull()
    expect(await job(encodeLame('spike-lame.mp3', '-b:a', '320k'))).not.toBeNull()
  }, 30_000)

  // A decoder that keeps going past what the probe promised, as a file whose header
  // under-reports its length would: the samples stream in until somebody stops it.
  const endless = (cap: number) => {
    const sent = { samples: 0 }
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      killed: false,
      kill: vi.fn(() => {
        child.killed = true
        setImmediate(() => child.emit('close', null))
        return true
      }),
    })
    const chunk = Buffer.alloc(1 << 20)
    const feed = () => {
      for (let i = 0; i < 16 && !child.killed; i++) {
        child.stdout.emit('data', chunk)
        sent.samples += chunk.length / 4
      }
      if (child.killed) return
      if (sent.samples > cap) child.emit('close', 0)
      else setImmediate(feed)
    }
    const spawn = () => {
      setImmediate(feed)
      return child as unknown as ReturnType<typeof spawnBackgroundDecode>
    }
    return { spawn, child, sent }
  }
  const TWENTY_MINUTES_AT = (rate: number) => 20 * 60 * rate
  const CHUNK_SAMPLES = (1 << 20) / 4

  it('stops the grid decode and keeps nothing once it passes 20 minutes, whatever the probe said, so a lying header cannot fill the app’s memory', async () => {
    const decoder = vi.mocked(spawnBackgroundDecode)
    const { spawn, child, sent } = endless(2 * TWENTY_MINUTES_AT(11025))
    decoder.mockImplementationOnce(spawn)
    const input = encode('spike-lies.wav')
    const out = await runOwnAnalysis({
      input,
      ffmpegPath: FF,
      sampleRate: 44100,
      shiftMs: 0,
      durationMs: 60_000,
    })
    expect(out).toBeNull()
    expect(child.kill).toHaveBeenCalled()
    expect(sent.samples).toBeLessThanOrEqual(TWENTY_MINUTES_AT(11025) + CHUNK_SAMPLES)
  }, 60_000)

  it('stops the waveform decode and keeps nothing once it passes 20 minutes, whatever the probe said', async () => {
    const decoder = vi.mocked(spawnBackgroundDecode)
    const { spawnBackgroundDecode: real } =
      await vi.importActual<typeof import('./ffmpegStream')>('./ffmpegStream')
    const { spawn, child, sent } = endless(2 * TWENTY_MINUTES_AT(8000))
    decoder.mockImplementationOnce(real).mockImplementationOnce(spawn)
    const input = encode('spike-lies-wave.wav')
    const shiftMs = await rekordboxShiftOfFile(input, 44100)
    const out = await runOwnAnalysis(
      {
        input,
        ffmpegPath: FF,
        sampleRate: 8000,
        shiftMs,
        durationMs: shiftMs + (SPIKE_SAMPLES / 44100) * 1000,
      },
      sure,
    )
    expect(out).toBeNull()
    expect(child.kill).toHaveBeenCalled()
    expect(sent.samples).toBeLessThanOrEqual(TWENTY_MINUTES_AT(8000) + CHUNK_SAMPLES)
  }, 60_000)

  // Only ALAC and AAC-LC with its priming in the edit list are measured (measuredM4a): an AAC
  // file that does not say its priming is left out before it is decoded.
  it('leaves out an M4A whose timeline is not measured, before decoding it', async () => {
    const file = encode('spike-no-edits.m4a', '-c:a', 'aac', '-b:a', '256k')
    const bytes = readFileSync(file)
    bytes.write('free', bytes.indexOf('edts', 0, 'latin1'), 'latin1')
    writeFileSync(file, bytes)
    const decoder = vi.mocked(spawnBackgroundDecode)
    decoder.mockClear()
    expect(await job(file)).toBeNull()
    expect(decoder).not.toHaveBeenCalled()
    expect(await job(encode('spike-alac.m4a', '-c:a', 'alac'))).not.toBeNull()
  }, 30_000)

  it('leaves out a variable-bitrate MP3 and one without an Info header, whose seek index nobody knows', async () => {
    expect(await job(encode('spike-vbr.mp3', '-q:a', '2'))).toBeNull()
    expect(await job(encode('spike-bare.mp3', '-b:a', '320k', '-write_xing', '0'))).toBeNull()
  }, 30_000)

  it('leaves out audio too short to fit a grid', async () => {
    const file = join(audio, 'short.wav')
    execFileSync(FF, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=2',
      file,
    ])
    expect(await job(file)).toBeNull()
  }, 30_000)

  it('leaves out a format rekordbox does not analyse', async () => {
    expect(await job(encode('spike.ogg', '-c:a', 'libvorbis'))).toBeNull()
  }, 30_000)

  it('fails like the other decoding jobs when the audio cannot be decoded', async () => {
    const file = join(audio, 'broken.wav')
    writeFileSync(file, 'not audio')
    await expect(job(file)).rejects.toThrow()
  }, 30_000)

  it('draws the waveforms of a high-rate file at 48 kHz at most, because the drawing does not depend on the rate and 96 kHz doubles the memory', async () => {
    vi.mocked(spawnBackgroundDecode).mockClear()
    await job(encode('spike-rate.wav'), 96000)
    const rates = vi
      .mocked(spawnBackgroundDecode)
      .mock.calls.map(([, args]) => args[args.indexOf('-ar') + 1])
    expect(rates).toEqual(['11025', '48000'])
  }, 30_000)
})
