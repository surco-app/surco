import { open } from 'node:fs/promises'
import { PassThrough, pipeline, type Readable, Transform } from 'node:stream'

// Chromium's <audio> has no AIFF decoder, but an uncompressed AIFF holds the very PCM a WAV
// does, only big-endian. Rather than transcoding the whole file before the first sound (a
// full read of ~100 MB from a NAS), the player is handed a virtual WAV: a synthesized header
// followed by the AIFF's own samples with each sample's bytes reversed, computed per range
// request from just the matching bytes of the AIFF.

export interface AiffLayout {
  channels: number
  sampleRate: number
  bits: 16 | 24 | 32
  frames: number
  // Byte offset in the AIFF of the first sample frame.
  dataOffset: number
  // false for AIFF-C 'sowt', whose samples are already little-endian.
  swap: boolean
}

export type ReadAt = (position: number, length: number) => Promise<Buffer>

// A real AIFF carries a handful of chunks (COMM, SSND, ID3, MARK, INST, APPL, ...). The cap
// keeps the parse a bounded number of small reads even on a file whose chunk headers are
// nonsense that happens to look like text.
const MAX_CHUNKS = 64

const FOURCC = /^[\x20-\x7e]{4}$/

// COMM's sample rate is an 80-bit IEEE 754 extended float: a sign bit, a 15-bit exponent
// biased by 16383 and a 64-bit mantissa with an explicit integer bit. A rate that is not a
// whole number cannot go in a WAV header the same way ffmpeg would write it, so null.
function sampleRateOf(bytes: Buffer): number | null {
  const signAndExponent = bytes.readUInt16BE(0)
  if (signAndExponent & 0x8000) return null
  const fractionBits = 63 - ((signAndExponent & 0x7fff) - 16383)
  if (fractionBits < 0 || fractionBits > 63) return null
  const mantissa = bytes.readBigUInt64BE(2)
  if (mantissa & ((1n << BigInt(fractionBits)) - 1n)) return null
  const rate = Number(mantissa >> BigInt(fractionBits))
  return rate >= 1 && rate <= 1_000_000 ? rate : null
}

interface Comm {
  channels: number
  frames: number
  bits: number
  sampleRate: number | null
  swap: boolean | null
}

function commOf(body: Buffer, aifc: boolean): Comm | null {
  if (body.length < (aifc ? 22 : 18)) return null
  // Plain AIFF is big-endian PCM by definition. In AIFF-C only 'NONE' (big-endian) and
  // 'sowt' (little-endian) are raw integer PCM; fl32/fl64/ulaw/alaw/ima4 and anything
  // unknown need a real decoder, so they keep the transcode.
  const compression = aifc ? body.toString('latin1', 18, 22) : 'NONE'
  const swap = compression === 'NONE' ? true : compression === 'sowt' ? false : null
  return {
    channels: body.readUInt16BE(0),
    frames: body.readUInt32BE(2),
    bits: body.readUInt16BE(6),
    sampleRate: sampleRateOf(body.subarray(8, 18)),
    swap,
  }
}

// Walks the FORM chunk by chunk, seeking from one chunk header to the next (never reading
// SSND's samples to find what follows), and returns null for anything the byte swap cannot
// serve exactly as ffmpeg's transcode would: the caller then falls back to that transcode.
export async function parseAiff(readAt: ReadAt, fileSize: number): Promise<AiffLayout | null> {
  const head = await readAt(0, 12)
  if (head.length < 12 || head.toString('latin1', 0, 4) !== 'FORM') return null
  const type = head.toString('latin1', 8, 12)
  if (type !== 'AIFF' && type !== 'AIFC') return null
  const aifc = type === 'AIFC'
  // A FORM that claims more than the file holds is a truncated copy: its chunks end where
  // the file does.
  const formEnd = Math.min(8 + head.readUInt32BE(4), fileSize)
  let comm: Comm | null = null
  let ssnd: { dataOffset: number; end: number } | null = null
  let pos = 12
  for (let n = 0; pos + 8 <= formEnd; n++) {
    if (n === MAX_CHUNKS) return null
    const header = await readAt(pos, 8)
    if (header.length < 8) return null
    const id = header.toString('latin1', 0, 4)
    if (!FOURCC.test(id)) return null
    const size = header.readUInt32BE(4)
    const body = pos + 8
    // A chunk running past a FORM end that the file itself goes beyond is a FORM size
    // written wrong, not a cut-off copy: ffmpeg plays the whole chunk, so clipping it here
    // would play the track short.
    if (body + size > formEnd && formEnd < fileSize) return null
    if (id === 'COMM') {
      if (comm || body + size > formEnd) return null
      comm = commOf(await readAt(body, Math.min(size, 64)), aifc)
      if (!comm) return null
    } else if (id === 'SSND') {
      if (ssnd) return null
      const fields = await readAt(body, 8)
      if (fields.length < 8) return null
      // SSND opens with `offset` and `blockSize`; the samples start `offset` bytes after
      // them (blockSize is an alignment hint ffmpeg ignores, and so do we).
      ssnd = { dataOffset: body + 8 + fields.readUInt32BE(0), end: Math.min(body + size, formEnd) }
    }
    // Chunks are padded to an even length; the pad byte is not counted in their size.
    pos = body + size + (size & 1)
  }
  if (!comm || !ssnd || comm.swap === null || comm.sampleRate === null) return null
  const { channels, bits, swap, sampleRate } = comm
  // 8-bit AIFF is signed and 8-bit WAV unsigned; 20-bit and other odd sizes are stored
  // left-justified; ffmpeg reads 'sowt' as 16-bit whatever COMM declares; more than two
  // channels gets a channel mask of ffmpeg's choosing. All rare: the transcode keeps them.
  if (bits !== 16 && bits !== 24 && bits !== 32) return null
  if (!swap && bits !== 16) return null
  if (channels !== 1 && channels !== 2) return null
  const blockAlign = channels * (bits / 8)
  const held = Math.floor(Math.max(0, ssnd.end - ssnd.dataOffset) / blockAlign)
  // ffmpeg plays SSND to its end whatever COMM says. Fewer frames than COMM (a cut-off
  // copy) is what ffmpeg plays too; more means a file that disagrees with itself, and the
  // transcode is the one that has always defined what it sounds like.
  if (held > comm.frames) return null
  if (held === 0) return null
  const layout: AiffLayout = {
    channels,
    sampleRate,
    bits,
    frames: held,
    dataOffset: ssnd.dataOffset,
    swap,
  }
  // RIFF sizes are 32-bit and a WAV header is longer than an AIFF's, so samples just under
  // 4 GiB that fit the AIFF may not fit the WAV.
  if (virtualWavSize(layout) - 8 > 0xffffffff) return null
  return layout
}

export async function parseAiffFile(path: string): Promise<AiffLayout | null> {
  const file = await open(path, 'r')
  try {
    const { size } = await file.stat()
    return await parseAiff(async (position, length) => {
      const buffer = Buffer.alloc(length)
      const { bytesRead } = await file.read(buffer, 0, length, position)
      return buffer.subarray(0, bytesRead)
    }, size)
  } finally {
    await file.close()
  }
}

// The fmt chunk ffmpeg's WAV muxer writes for the same stream, so the player gets the
// header it already plays today: WAVE_FORMAT_EXTENSIBLE above 16 bits or above 48 kHz
// (riffenc.c's rule), with ffmpeg's default channel mask (FC for mono, FL|FR for stereo).
function fmtChunk(layout: AiffLayout): Buffer {
  const bytesPerSample = layout.bits / 8
  const blockAlign = layout.channels * bytesPerSample
  const extensible = layout.bits > 16 || layout.sampleRate > 48000
  const fmt = Buffer.alloc(extensible ? 48 : 24)
  fmt.write('fmt ', 0, 'latin1')
  fmt.writeUInt32LE(extensible ? 40 : 16, 4)
  fmt.writeUInt16LE(extensible ? 0xfffe : 1, 8)
  fmt.writeUInt16LE(layout.channels, 10)
  fmt.writeUInt32LE(layout.sampleRate, 12)
  fmt.writeUInt32LE(layout.sampleRate * blockAlign, 16)
  fmt.writeUInt16LE(blockAlign, 20)
  fmt.writeUInt16LE(layout.bits, 22)
  if (!extensible) return fmt
  fmt.writeUInt16LE(22, 24)
  fmt.writeUInt16LE(layout.bits, 26)
  fmt.writeUInt32LE(layout.channels === 1 ? 0x4 : 0x3, 28)
  Buffer.from('0100000000001000800000aa00389b71', 'hex').copy(fmt, 32)
  return fmt
}

function dataSize(layout: AiffLayout): number {
  return layout.frames * layout.channels * (layout.bits / 8)
}

function wavHeader(layout: AiffLayout): Buffer {
  const fmt = fmtChunk(layout)
  const riff = Buffer.alloc(12)
  riff.write('RIFF', 0, 'latin1')
  riff.writeUInt32LE(virtualWavSize(layout) - 8, 4)
  riff.write('WAVE', 8, 'latin1')
  const data = Buffer.alloc(8)
  data.write('data', 0, 'latin1')
  data.writeUInt32LE(dataSize(layout), 4)
  return Buffer.concat([riff, fmt, data])
}

// An odd-sized data chunk (24-bit mono, odd frame count) ends in a zero pad byte, as in the
// WAV ffmpeg writes.
export function virtualWavSize(layout: AiffLayout): number {
  const data = dataSize(layout)
  return (layout.bits > 16 || layout.sampleRate > 48000 ? 68 : 44) + data + (data & 1)
}

function reverse24(samples: Buffer): void {
  for (let i = 0; i < samples.length; i += 3) {
    const first = samples[i]
    samples[i] = samples[i + 2]
    samples[i + 2] = first
  }
}

// Reverses each sample's bytes as the file flows through, carrying a sample split across
// two reads over to the next one, then drops the bytes before the range's first byte and
// after its last: a range may start or end mid-sample, but samples can only be swapped whole.
function swapper(layout: AiffLayout, skip: number, take: number, tail: Buffer): Transform {
  const bytesPerSample = layout.bits / 8
  let carry = Buffer.alloc(0)
  let toSkip = skip
  let left = take
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      const bytes = carry.length ? Buffer.concat([carry, chunk]) : chunk
      const whole = bytes.length - (bytes.length % bytesPerSample)
      carry = Buffer.from(bytes.subarray(whole))
      let out = bytes.subarray(0, whole)
      if (layout.swap) {
        if (bytesPerSample === 2) out.swap16()
        else if (bytesPerSample === 4) out.swap32()
        else reverse24(out)
      }
      const skipped = Math.min(toSkip, out.length)
      out = out.subarray(skipped)
      toSkip -= skipped
      out = out.subarray(0, left)
      left -= out.length
      done(null, out.length ? out : undefined)
    },
    flush(done) {
      done(null, tail.length ? tail : undefined)
    },
  })
}

// Streams bytes start..end (inclusive) of the virtual WAV. `file` is the stream holding the
// AIFF's descriptor (null when the range lies inside the header and no file is opened): it
// is the one to register for release before an export, and it is torn down along with the
// body when the player abandons the range. Nothing is buffered beyond the stream's own
// high-water mark: the read flows with backpressure through the swap.
export function wavRangeStream<S extends Readable>(
  layout: AiffLayout,
  start: number,
  end: number,
  openRange: (start: number, end: number) => S,
): { file: S | null; body: Readable } {
  const header = wavHeader(layout)
  const data = dataSize(layout)
  const body = new PassThrough()
  if (start < header.length) body.write(header.subarray(start, end + 1))
  const tail = end >= header.length + data ? Buffer.alloc(1) : Buffer.alloc(0)
  const from = Math.max(start, header.length) - header.length
  const to = Math.min(end, header.length + data - 1) - header.length
  if (from > to) {
    body.end(tail)
    return { file: null, body }
  }
  const bytesPerSample = layout.bits / 8
  const firstSample = Math.floor(from / bytesPerSample)
  const lastSample = Math.floor(to / bytesPerSample)
  const file = openRange(
    layout.dataOffset + firstSample * bytesPerSample,
    layout.dataOffset + (lastSample + 1) * bytesPerSample - 1,
  )
  const swap = swapper(layout, from - firstSample * bytesPerSample, to - from + 1, tail)
  // pipeline destroys every stage when any of them closes early, which is what closes the
  // file when the player cancels the body. The error that carries is the cancel itself.
  pipeline(file, swap, body, () => {})
  return { file, body }
}
