import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { describe, expect, it } from 'vitest'
import { wavSignature, wavSignatureFile } from './wavHeader'

const FF = ffmpegStatic as unknown as string
const dir = mkdtempSync(join(tmpdir(), 'surco-wav-header-'))
let count = 0

function wav(codec: string, title = 'One'): string {
  const out = join(dir, `w-${count++}.wav`)
  execFileSync(FF, [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:sample_rate=44100:duration=1',
    '-ac',
    '2',
    '-c:a',
    codec,
    '-metadata',
    `title=${title}`,
    out,
  ])
  return out
}

function chunk(id: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8)
  head.write(id, 0, 'latin1')
  head.writeUInt32LE(body.length, 4)
  return Buffer.concat([head, body, Buffer.alloc(body.length & 1)])
}

function riff(chunks: Buffer[]): Buffer {
  const body = Buffer.concat(chunks)
  const head = Buffer.alloc(12)
  head.write('RIFF', 0, 'latin1')
  head.writeUInt32LE(body.length + 4, 4)
  head.write('WAVE', 8, 'latin1')
  return Buffer.concat([head, body])
}

function fmt16(rate = 44100): Buffer {
  const fmt = Buffer.alloc(16)
  fmt.writeUInt16LE(1, 0)
  fmt.writeUInt16LE(2, 2)
  fmt.writeUInt32LE(rate, 4)
  fmt.writeUInt32LE(rate * 4, 8)
  fmt.writeUInt16LE(4, 12)
  fmt.writeUInt16LE(16, 14)
  return chunk('fmt ', fmt)
}

const file = (bytes: Buffer): string => {
  const out = join(dir, `h-${count++}.wav`)
  writeFileSync(out, bytes)
  return out
}

// A WAV played while it is rewritten at the same path keeps decoding with the header it
// read first. The signature is what that header told the element: the format, and where
// the samples sit in the file. When it is unchanged, the element's byte offsets still
// land on the same samples and nothing needs to happen.
describe('the decoded-format signature of a WAV', () => {
  it('stays the same when only a tag after the samples changes', async () => {
    const samples = Buffer.alloc(4000, 3)
    const a = file(riff([fmt16(), chunk('data', samples), chunk('id3 ', Buffer.from('one'))]))
    const b = file(
      riff([fmt16(), chunk('data', samples), chunk('id3 ', Buffer.from('a longer one'))]),
    )
    expect(await wavSignatureFile(a)).not.toBeNull()
    expect(await wavSignatureFile(a)).toBe(await wavSignatureFile(b))
  })

  // The element asks for bytes by their offset in the file it opened: samples that moved
  // are read from the wrong place, so a moved data chunk must count as a change.
  it('changes when a chunk before the samples grows and moves them', async () => {
    const samples = Buffer.alloc(4000, 3)
    const a = file(riff([fmt16(), chunk('LIST', Buffer.from('INFOone')), chunk('data', samples)]))
    const b = file(
      riff([fmt16(), chunk('LIST', Buffer.from('INFO a longer title')), chunk('data', samples)]),
    )
    expect(await wavSignatureFile(a)).not.toBe(await wavSignatureFile(b))
  })

  it('changes with the sample format', async () => {
    expect(await wavSignatureFile(wav('pcm_s16le'))).not.toBe(
      await wavSignatureFile(wav('pcm_s24le')),
    )
  })

  it('changes with the format alone, the samples where they were', async () => {
    const samples = Buffer.alloc(4000, 3)
    const a = file(riff([fmt16(44100), chunk('data', samples)]))
    const b = file(riff([fmt16(48000), chunk('data', samples)]))
    expect(await wavSignatureFile(a)).not.toBe(await wavSignatureFile(b))
  })

  it('has none for a RIFF of another kind, whatever chunks it holds', async () => {
    const avi = riff([fmt16(), chunk('data', Buffer.alloc(40))])
    avi.write('AVI ', 8, 'latin1')
    expect(await wavSignatureFile(file(avi))).toBeNull()
  })

  it('changes with the number of samples', async () => {
    const a = file(riff([fmt16(), chunk('data', Buffer.alloc(4000))]))
    const b = file(riff([fmt16(), chunk('data', Buffer.alloc(4004))]))
    expect(await wavSignatureFile(a)).not.toBe(await wavSignatureFile(b))
  })

  it('reads the WAVs ffmpeg writes, with their LIST chunk', async () => {
    const path = wav('pcm_s16le')
    const bytes = readFileSync(path)
    const at = bytes.indexOf('data')
    expect(await wavSignatureFile(path)).toContain(`:${at + 8}:${bytes.readUInt32LE(at + 4)}`)
  })

  // Read on every first request of a playback, possibly from a NAS: a few small reads hopping
  // chunk header to chunk header, never the samples.
  it('reads the same few bytes whatever the size of the samples', async () => {
    const read: number[] = []
    for (const n of [4000, 4_000_000]) {
      const bytes = riff([fmt16(), chunk('data', Buffer.alloc(n)), chunk('id3 ', Buffer.alloc(10))])
      let total = 0
      await wavSignature(async (position, length) => {
        total += length
        return bytes.subarray(position, position + length)
      }, bytes.length)
      read.push(total)
    }
    expect(read[0]).toBe(read[1])
    expect(read[1]).toBeLessThan(120)
  })

  it('has none for a file that is not a RIFF WAVE or has no data chunk', async () => {
    expect(await wavSignatureFile(file(Buffer.from('not a wave file at all, nope')))).toBeNull()
    expect(await wavSignatureFile(file(riff([fmt16()])))).toBeNull()
    expect(await wavSignatureFile(file(riff([chunk('data', Buffer.alloc(40))])))).toBeNull()
  })
})
