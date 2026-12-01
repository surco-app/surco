import { execFileSync } from 'node:child_process'
import { createReadStream, mkdtempSync, readFileSync, truncateSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import ffmpegStatic from 'ffmpeg-static'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('./settings', () => ({ getSettings: () => ({ traktorNmlPath: '' }) }))

import {
  type AiffLayout,
  parseAiff,
  parseAiffFile,
  virtualWavSize,
  wavRangeStream,
} from './aiffWav'
import { transcodeAiffToWav } from './ffmpeg'

const FF = ffmpegStatic as unknown as string
const dir = mkdtempSync(join(tmpdir(), 'surco-aiff-wav-'))
let fixtureCount = 0

function noise(bytes: number, seed: number): Buffer {
  const out = Buffer.alloc(bytes)
  let x = seed
  for (let i = 0; i < bytes; i++) {
    x = (x * 1103515245 + 12345) >>> 0
    out[i] = x >>> 24
  }
  return out
}

function ext80(rate: number): Buffer {
  const out = Buffer.alloc(10)
  const exp = Math.floor(Math.log2(rate))
  out.writeUInt16BE(16383 + exp, 0)
  out.writeBigUInt64BE(BigInt(rate) << BigInt(63 - exp), 2)
  return out
}

function chunk(id: string, body: Buffer, declared = body.length): Buffer {
  const head = Buffer.alloc(8)
  head.write(id, 0, 'latin1')
  head.writeUInt32BE(declared, 4)
  return Buffer.concat([head, body, Buffer.alloc(body.length & 1)])
}

interface Comm {
  channels: number
  frames: number
  bits: number
  rate: number
  compression?: string
}

function comm({ channels, frames, bits, rate, compression }: Comm): Buffer {
  const body = Buffer.alloc(18)
  body.writeUInt16BE(channels, 0)
  body.writeUInt32BE(frames, 2)
  body.writeUInt16BE(bits, 6)
  ext80(rate).copy(body, 8)
  if (compression === undefined) return chunk('COMM', body)
  return chunk(
    'COMM',
    Buffer.concat([body, Buffer.from(compression, 'latin1'), Buffer.from([0, 0])]),
  )
}

function ssnd(samples: Buffer, offset = 0): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(offset, 0)
  return chunk('SSND', Buffer.concat([head, noise(offset, 99), samples]))
}

function form(type: 'AIFF' | 'AIFC', chunks: Buffer[]): Buffer {
  const body = Buffer.concat(chunks)
  const head = Buffer.alloc(12)
  head.write('FORM', 0, 'latin1')
  head.writeUInt32BE(body.length + 4, 4)
  head.write(type, 8, 'latin1')
  return Buffer.concat([head, body])
}

const id3 = chunk(
  'ID3 ',
  Buffer.concat([Buffer.from('ID3\x04\x00\x00\x00\x00\x00\x05', 'latin1'), noise(5, 3)]),
)

function fixture(bytes: Buffer): string {
  const path = join(dir, `fixture-${fixtureCount++}.aiff`)
  writeFileSync(path, bytes)
  return path
}

function ffmpegAiff(args: { channels: number; rate: number; codec: string }): string {
  const path = join(dir, `ffmpeg-${fixtureCount++}.aiff`)
  execFileSync(FF, [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    `anoisesrc=d=0.3:c=white:r=${args.rate}:a=0.8`,
    '-ac',
    String(args.channels),
    '-c:a',
    args.codec,
    '-f',
    'aiff',
    path,
  ])
  return path
}

const collect = async (stream: Readable): Promise<Buffer> => {
  const parts: Buffer[] = []
  for await (const part of stream) parts.push(part as Buffer)
  return Buffer.concat(parts)
}

function riffChunks(wav: Buffer): Map<string, Buffer> {
  const chunks = new Map<string, Buffer>()
  let pos = 12
  while (pos + 8 <= wav.length) {
    const id = wav.toString('latin1', pos, pos + 4)
    const size = wav.readUInt32LE(pos + 4)
    chunks.set(id, wav.subarray(pos + 8, pos + 8 + size))
    pos += 8 + size
    if (id === 'data') chunks.set('after data', wav.subarray(pos))
    pos += size & 1
  }
  return chunks
}

async function layoutOf(path: string): Promise<AiffLayout> {
  const layout = await parseAiffFile(path)
  if (!layout) throw new Error(`no layout for ${path}`)
  return layout
}

async function virtualWav(path: string, layout: AiffLayout): Promise<Buffer> {
  const size = virtualWavSize(layout)
  const { body } = wavRangeStream(layout, 0, size - 1, (start, end) =>
    createReadStream(path, { start, end }),
  )
  return collect(body)
}

async function transcoded(path: string): Promise<Buffer> {
  const out = join(dir, `transcode-${fixtureCount++}.wav`)
  await transcodeAiffToWav(path, out)
  return readFileSync(out)
}

const stereo16 = (frames: number, seed = 1) => noise(frames * 4, seed)

describe('a virtual WAV served from an AIFF', () => {
  // The cue editor and the players turn audio.currentTime into positions in the track, and a
  // DJ's cue points are stored against those positions to the millisecond. Today every AIFF
  // reaches the player as ffmpeg's WAV transcode; the virtual WAV must hold exactly the same
  // samples from exactly the same first one, or every cue would drift against the music. The
  // fmt chunk is compared byte for byte too: it is the one Chromium already plays today.
  const cases: [string, () => string][] = [
    ['16-bit mono 44.1 kHz', () => ffmpegAiff({ channels: 1, rate: 44100, codec: 'pcm_s16be' })],
    ['16-bit stereo 48 kHz', () => ffmpegAiff({ channels: 2, rate: 48000, codec: 'pcm_s16be' })],
    ['24-bit stereo 44.1 kHz', () => ffmpegAiff({ channels: 2, rate: 44100, codec: 'pcm_s24be' })],
    ['24-bit mono 48 kHz', () => ffmpegAiff({ channels: 1, rate: 48000, codec: 'pcm_s24be' })],
    ['32-bit stereo 44.1 kHz', () => ffmpegAiff({ channels: 2, rate: 44100, codec: 'pcm_s32be' })],
    [
      'AIFF-C sowt 16-bit stereo',
      () => ffmpegAiff({ channels: 2, rate: 44100, codec: 'pcm_s16le' }),
    ],
    [
      '16-bit stereo 96 kHz',
      () =>
        fixture(
          form('AIFF', [
            comm({ channels: 2, frames: 3001, bits: 16, rate: 96000 }),
            ssnd(stereo16(3001)),
          ]),
        ),
    ],
    [
      'a non-zero SSND offset',
      () =>
        fixture(
          form('AIFF', [
            comm({ channels: 2, frames: 2000, bits: 24, rate: 44100 }),
            ssnd(noise(2000 * 6, 5), 12),
          ]),
        ),
    ],
    [
      'COMM after SSND',
      () =>
        fixture(
          form('AIFF', [
            ssnd(stereo16(2500)),
            comm({ channels: 2, frames: 2500, bits: 16, rate: 44100 }),
          ]),
        ),
    ],
    [
      'an ID3 chunk before SSND',
      () =>
        fixture(
          form('AIFF', [
            comm({ channels: 2, frames: 2500, bits: 16, rate: 44100 }),
            id3,
            ssnd(stereo16(2500)),
          ]),
        ),
    ],
    [
      'an ID3 chunk after SSND',
      () =>
        fixture(
          form('AIFF', [
            comm({ channels: 2, frames: 2500, bits: 16, rate: 44100 }),
            ssnd(stereo16(2500)),
            id3,
          ]),
        ),
    ],
    [
      'an odd-sized chunk before SSND',
      () =>
        fixture(
          form('AIFF', [
            comm({ channels: 2, frames: 2500, bits: 16, rate: 44100 }),
            chunk('ANNO', Buffer.from('odd', 'latin1')),
            ssnd(stereo16(2500)),
          ]),
        ),
    ],
    [
      'AIFF-C NONE 24-bit stereo',
      () =>
        fixture(
          form('AIFC', [
            chunk('FVER', Buffer.from([0xa2, 0x80, 0x51, 0x40])),
            comm({ channels: 2, frames: 1800, bits: 24, rate: 48000, compression: 'NONE' }),
            ssnd(noise(1800 * 6, 7)),
          ]),
        ),
    ],
    [
      '24-bit mono with an odd number of frames, padded to even',
      () =>
        fixture(
          form('AIFF', [
            comm({ channels: 1, frames: 1001, bits: 24, rate: 44100 }),
            ssnd(noise(1001 * 3, 8)),
          ]),
        ),
    ],
  ]

  it.each(cases)('carries the transcode’s samples and format: %s', async (_name, make) => {
    const path = make()
    const layout = await layoutOf(path)

    const virtual = await virtualWav(path, layout)
    const reference = await transcoded(path)
    const ours = riffChunks(virtual)
    const theirs = riffChunks(reference)

    expect(virtual.length).toBe(virtualWavSize(layout))
    expect(virtual.readUInt32LE(4)).toBe(virtual.length - 8)
    expect(ours.get('fmt ')).toEqual(theirs.get('fmt '))
    expect(ours.get('data')?.length).toBe(theirs.get('data')?.length)
    expect(ours.get('data')?.equals(theirs.get('data') as Buffer)).toBe(true)
    expect(ours.get('after data')).toEqual(theirs.get('after data'))
  })

  // A copy cut short (an interrupted download or file copy) still plays today up to where
  // its samples stop; the virtual WAV must stop there too instead of announcing, and then
  // reading, samples that do not exist.
  it('clamps a truncated SSND to the whole frames the file really holds', async () => {
    const whole = form('AIFF', [
      comm({ channels: 2, frames: 3000, bits: 24, rate: 44100 }),
      ssnd(noise(3000 * 6, 9)),
    ])
    const path = fixture(whole.subarray(0, whole.length - 1000))
    const layout = await layoutOf(path)

    const virtual = await virtualWav(path, layout)
    const reference = await transcoded(path)

    expect(layout.frames).toBe(Math.floor((3000 * 6 - 1000) / 6))
    expect(riffChunks(virtual).get('data')).toEqual(riffChunks(reference).get('data'))
  })
})

describe('the AIFFs that keep the transcode', () => {
  // Wrong audio is worse than a wait: anything the byte swap cannot reproduce exactly goes
  // back to ffmpeg, which knows every codec and every damaged container.
  const pcm = stereo16(500)
  const fallbacks: [string, Buffer][] = [
    [
      'AIFF-C fl32',
      form('AIFC', [
        comm({ channels: 2, frames: 250, bits: 32, rate: 44100, compression: 'fl32' }),
        ssnd(pcm),
      ]),
    ],
    [
      'AIFF-C fl64',
      form('AIFC', [
        comm({ channels: 2, frames: 125, bits: 64, rate: 44100, compression: 'fl64' }),
        ssnd(pcm),
      ]),
    ],
    [
      'AIFF-C ulaw',
      form('AIFC', [
        comm({ channels: 2, frames: 1000, bits: 16, rate: 44100, compression: 'ulaw' }),
        ssnd(pcm),
      ]),
    ],
    [
      'AIFF-C alaw',
      form('AIFC', [
        comm({ channels: 2, frames: 1000, bits: 16, rate: 44100, compression: 'alaw' }),
        ssnd(pcm),
      ]),
    ],
    [
      'AIFF-C ima4',
      form('AIFC', [
        comm({ channels: 2, frames: 1000, bits: 16, rate: 44100, compression: 'ima4' }),
        ssnd(pcm),
      ]),
    ],
    [
      'an unknown compression',
      form('AIFC', [
        comm({ channels: 2, frames: 500, bits: 16, rate: 44100, compression: 'XYZW' }),
        ssnd(pcm),
      ]),
    ],
    // ffmpeg reads sowt as 16-bit whatever the declared size, so a 24-bit sowt would not
    // match what the transcode produces.
    [
      'AIFF-C sowt at 24 bits',
      form('AIFC', [
        comm({ channels: 2, frames: 333, bits: 24, rate: 44100, compression: 'sowt' }),
        ssnd(pcm.subarray(0, 1998)),
      ]),
    ],
    // 8-bit AIFF is signed and 8-bit WAV unsigned; too rare to deserve its own conversion.
    [
      '8-bit',
      form('AIFF', [
        comm({ channels: 2, frames: 1000, bits: 8, rate: 44100 }),
        ssnd(pcm.subarray(0, 2000)),
      ]),
    ],
    [
      '20-bit',
      form('AIFF', [
        comm({ channels: 2, frames: 333, bits: 20, rate: 44100 }),
        ssnd(pcm.subarray(0, 1998)),
      ]),
    ],
    // More than two channels makes ffmpeg write a channel mask of its own choosing.
    [
      'three channels',
      form('AIFF', [
        comm({ channels: 3, frames: 333, bits: 16, rate: 44100 }),
        ssnd(pcm.subarray(0, 1998)),
      ]),
    ],
    [
      'SSND holding more than COMM says',
      form('AIFF', [comm({ channels: 2, frames: 400, bits: 16, rate: 44100 }), ssnd(pcm)]),
    ],
    ['no COMM', form('AIFF', [ssnd(pcm)])],
    ['no SSND', form('AIFF', [comm({ channels: 2, frames: 500, bits: 16, rate: 44100 })])],
    [
      'two SSND chunks',
      form('AIFF', [
        comm({ channels: 2, frames: 500, bits: 16, rate: 44100 }),
        ssnd(pcm),
        ssnd(pcm),
      ]),
    ],
    [
      'garbage after FORM',
      Buffer.concat([Buffer.from('FORM\x00\x00\x10\x00', 'latin1'), noise(4096, 4)]),
    ],
    ['not a FORM at all', noise(4096, 5)],
    [
      'a chunk id that is not text',
      form('AIFF', [
        comm({ channels: 2, frames: 500, bits: 16, rate: 44100 }),
        chunk('\x01\x02\x03\x04', Buffer.alloc(4)),
        ssnd(pcm),
      ]),
    ],
  ]

  it.each(fallbacks)('falls back for %s', async (_name, bytes) => {
    expect(await parseAiffFile(fixture(bytes))).toBeNull()
  })

  // A writer that got FORM's size wrong leaves a file that is whole on disk: ffmpeg plays
  // every sample SSND holds, so clipping SSND at the declared FORM end would cut the track
  // short. Only a file that is physically short is clamped.
  it('falls back for a FORM that declares fewer bytes than the file holds', async () => {
    const bytes = form('AIFF', [
      comm({ channels: 2, frames: 500, bits: 16, rate: 44100 }),
      ssnd(pcm),
    ])
    bytes.writeUInt32BE(bytes.readUInt32BE(4) - 1000, 4)
    expect(await parseAiffFile(fixture(bytes))).toBeNull()
  })

  // A WAV's sizes are 32-bit, and its header is longer than an AIFF's: samples just under
  // 4 GiB fit the AIFF but not the WAV, whose header could not even be written.
  it('falls back when the WAV would not fit a 32-bit RIFF size', async () => {
    const frames = 715_827_874
    const head = form('AIFF', [comm({ channels: 2, frames, bits: 24, rate: 44100 })])
    const ssndHead = Buffer.alloc(16)
    ssndHead.write('SSND', 0, 'latin1')
    ssndHead.writeUInt32BE(8 + frames * 6, 4)
    const header = Buffer.concat([head, ssndHead])
    const fileSize = header.length + frames * 6
    header.writeUInt32BE(fileSize - 8, 4)
    const layout = await parseAiff(async (position, length) => {
      const out = Buffer.alloc(Math.max(0, Math.min(length, fileSize - position)))
      header.subarray(position, position + length).copy(out)
      return out
    }, fileSize)
    expect(layout).toBeNull()
  })

  // The SSND that comes first is cut off before COMM was ever reached: nothing says what the
  // samples are.
  it('falls back for a file truncated before COMM', async () => {
    const whole = form('AIFF', [
      ssnd(pcm),
      comm({ channels: 2, frames: 500, bits: 16, rate: 44100 }),
    ])
    expect(await parseAiffFile(fixture(whole.subarray(0, 1200)))).toBeNull()
  })

  it('falls back for a sample rate that is not a whole number', async () => {
    const bytes = form('AIFF', [
      comm({ channels: 2, frames: 500, bits: 16, rate: 44100 }),
      ssnd(pcm),
    ])
    bytes.writeUInt8(bytes.readUInt8(12 + 8 + 8 + 9) | 1, 12 + 8 + 8 + 9)
    expect(await parseAiffFile(fixture(bytes))).toBeNull()
  })
})

describe('serving a range of the virtual WAV', () => {
  const frames = 4001
  const path = fixture(
    form('AIFF', [
      comm({ channels: 1, frames, bits: 24, rate: 44100 }),
      id3,
      ssnd(noise(frames * 3, 11), 4),
    ]),
  )

  // The <audio> element seeks by asking for a byte range that can begin or end anywhere,
  // mid-sample included. Whatever it asks for must be exactly those bytes of the WAV, or
  // the samples after a seek come out shifted by a byte: loud noise, and positions off.
  it('returns exactly the bytes of the whole virtual WAV for any range', async () => {
    const layout = await layoutOf(path)
    const whole = await virtualWav(path, layout)
    const size = whole.length
    const ranges: [number, number][] = [
      [0, 0],
      [0, 10],
      [5, 43],
      [40, 50],
      [43, 44],
      [44, 44],
      [45, 46],
      [46, 1000],
      [100, 101],
      [size - 1, size - 1],
      [size - 2, size - 1],
      [size - 5, size - 1],
      [0, size - 1],
      [1, size - 2],
    ]
    let x = 7
    for (let i = 0; i < 60; i++) {
      x = (x * 1103515245 + 12345) >>> 0
      const start = x % size
      x = (x * 1103515245 + 12345) >>> 0
      ranges.push([start, start + (x % (size - start))])
    }
    for (const [start, end] of ranges) {
      const { body } = wavRangeStream(layout, start, end, (s, e) =>
        createReadStream(path, { start: s, end: e }),
      )
      expect(await collect(body), `bytes ${start}-${end}`).toEqual(whole.subarray(start, end + 1))
    }
  })

  // A seek into a long AIFF on a NAS must cost about the bytes it asks for. Reading the whole
  // file before the first byte is the wait this exists to remove.
  it('reads from disk only about the bytes of the range asked for', async () => {
    const bigFrames = 20_000_000
    const big = fixture(
      form('AIFF', [comm({ channels: 2, frames: bigFrames, bits: 16, rate: 44100 })]),
    )
    const ssndHead = Buffer.alloc(16)
    ssndHead.write('SSND', 0, 'latin1')
    ssndHead.writeUInt32BE(8 + bigFrames * 4, 4)
    writeFileSync(big, Buffer.concat([readFileSync(big), ssndHead]))
    const formSize = readFileSync(big).length + bigFrames * 4
    const file = await open(big, 'r+')
    const sizeField = Buffer.alloc(4)
    sizeField.writeUInt32BE(formSize - 8)
    await file.write(sizeField, 0, 4, 4)
    await file.close()
    truncateSync(big, formSize)
    const layout = await layoutOf(big)
    const files: ReturnType<typeof createReadStream>[] = []

    const start = 40_000_001
    const { body } = wavRangeStream(layout, start, start + 99, (s, e) => {
      const stream = createReadStream(big, { start: s, end: e })
      files.push(stream)
      return stream
    })
    const served = await collect(body)

    expect(layout.frames).toBe(bigFrames)
    expect(served.length).toBe(100)
    expect(files).toHaveLength(1)
    expect(files[0].bytesRead).toBeLessThanOrEqual(104)
  })

  // Parsing happens on the first request of every AIFF played, from the NAS: it must be a few
  // small reads hopping chunk header to chunk header, never a pass over the samples.
  it('parses the container with the same few small reads whatever the file size', async () => {
    const sizes = [1000, 2_000_000]
    const read: number[] = []
    for (const n of sizes) {
      const bytes = form('AIFF', [
        comm({ channels: 2, frames: n, bits: 16, rate: 44100 }),
        ssnd(stereo16(n)),
        id3,
      ])
      let total = 0
      const layout = await parseAiff(async (position, length) => {
        total += length
        return bytes.subarray(position, position + length)
      }, bytes.length)
      expect(layout?.frames).toBe(n)
      read.push(total)
    }
    expect(read[0]).toBe(read[1])
    expect(read[1]).toBeLessThan(200)
  })

  // A range that lies inside the 44-byte header needs no file at all; nothing is opened, so
  // nothing has to be released before an export either.
  it('opens no file for a range inside the header', async () => {
    const layout = await layoutOf(path)
    const opener = vi.fn((s: number, e: number) => createReadStream(path, { start: s, end: e }))
    const { file, body } = wavRangeStream(layout, 0, 20, opener)
    await collect(body)
    expect(file).toBeNull()
    expect(opener).not.toHaveBeenCalled()
  })

  // Saving over a track first destroys the stream that holds its file (Windows refuses to
  // rename an open file). The player abandons a range on every seek, so cancelling the
  // body has to close the file underneath it.
  it('closes the file when the body is destroyed mid-way', async () => {
    const long = fixture(
      form('AIFF', [
        comm({ channels: 2, frames: 500_000, bits: 16, rate: 44100 }),
        ssnd(stereo16(500_000)),
      ]),
    )
    const layout = await layoutOf(long)
    const { file, body } = wavRangeStream(layout, 0, virtualWavSize(layout) - 1, (s, e) =>
      createReadStream(long, { start: s, end: e }),
    )
    const closed = new Promise<void>((resolve) => file?.on('close', () => resolve()))
    body.once('data', () => body.destroy())
    await closed
    expect(file?.destroyed).toBe(true)
    expect(file?.bytesRead).toBeLessThan(500_000 * 4)
  })
})
