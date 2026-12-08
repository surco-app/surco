import { open } from 'node:fs/promises'
import { extname } from 'node:path'
import { leadingId3v2Size } from './id3Header'
import { cbrFrames } from './mp3Head'

const HEAD_SCAN_BYTES = 1 << 20
const ID3V2_HEADER_BYTES = 10
const MPEG1_SAMPLE_RATES = [44100, 48000, 32000]
export const MPEG1_FRAME_SAMPLES = 1152
const MP3_DECODER_DELAY = 529
const AAC_FRAME_SAMPLES = 1024
const APPLE_AAC_PRIMING = 2112
const AAC_MEASURED_PRIMING = 1024
const MP4_BOX_HEADER_BYTES = 8
const MP4_MAX_MOOV_BYTES = 64 << 20
const MPEG4_AUDIO = 0x40
const AAC_LC = 2
const AAC_SBR = 5
const AAC_SYNC_EXTENSION = 0x2b7
const AAC_MAX_MEASURED_RATE = 48000
const AAC_RATES = [
  96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350,
]
// Where a sound sample entry's own boxes start, by its QuickTime version (0, 1, 2).
const SOUND_ENTRY_BYTES = [28, 44, 64]
const XING_FIELD_BYTES = [
  [1, 4],
  [2, 4],
  [4, 100],
  [8, 4],
] as const

function mpeg1Layer3At(head: Buffer, at: number): boolean {
  return (
    head[at] === 0xff &&
    (head[at + 1] & 0xfe) === 0xfa &&
    head[at + 2] >> 4 !== 0 &&
    head[at + 2] >> 4 !== 15 &&
    ((head[at + 2] >> 2) & 3) !== 3
  )
}

function firstFrame(head: Buffer): number | null {
  let at = 0
  for (let size = leadingId3v2Size(head); size > 0; size = leadingId3v2Size(head.subarray(at)))
    at += size
  for (; at + 4 <= head.length; at++) {
    if (head[at] === 0xff && (head[at + 1] & 0xe0) === 0xe0)
      return mpeg1Layer3At(head, at) ? at : null
  }
  return null
}

export interface Mpeg1Info {
  sampleRate: number
  encoder: string
  delay: number
}

export function xingTagAt(head: Buffer, frame: number): number | null {
  const mpeg1 = ((head[frame + 1] >> 3) & 3) === 3
  const mono = head[frame + 3] >> 6 === 3
  const tagAt = frame + 4 + (mpeg1 ? (mono ? 17 : 32) : mono ? 9 : 17)
  const tag = head.toString('latin1', tagAt, tagAt + 4)
  return tag === 'Info' || tag === 'Xing' ? tagAt : null
}

export function xingEncoder(head: Buffer, tagAt: number): { encoder: string; delay: number } {
  const flags = head.readUInt32BE(tagAt + 4)
  const encoderAt = XING_FIELD_BYTES.reduce(
    (at, [flag, bytes]) => (flags & flag ? at + bytes : at),
    tagAt + 8,
  )
  return {
    encoder: head.toString('latin1', encoderAt, encoderAt + 4),
    delay: (head[encoderAt + 21] << 4) | (head[encoderAt + 22] >> 4),
  }
}

export function mpeg1Info(head: Buffer): Mpeg1Info | null {
  const frame = firstFrame(head)
  if (frame === null) return null
  const tagAt = xingTagAt(head, frame)
  if (tagAt === null) return null
  return { sampleRate: MPEG1_SAMPLE_RATES[(head[frame + 2] >> 2) & 3], ...xingEncoder(head, tagAt) }
}

export function rekordboxLeadMs(head: Buffer): number {
  const info = mpeg1Info(head)
  if (info?.encoder !== 'LAME') return 0
  return (MPEG1_FRAME_SAMPLES / info.sampleRate) * 1000
}

interface Mp4Box {
  type: string
  body: number
  end: number
}

function* mp4Boxes(buf: Buffer, start: number, end: number): Generator<Mp4Box> {
  for (let at = start; at + MP4_BOX_HEADER_BYTES <= end; ) {
    const size = buf.readUInt32BE(at)
    if (size < MP4_BOX_HEADER_BYTES || at + size > end) return
    yield {
      type: buf.toString('latin1', at + 4, at + 8),
      body: at + MP4_BOX_HEADER_BYTES,
      end: at + size,
    }
    at += size
  }
}

function mp4Child(buf: Buffer, path: string[], start = 0, end = buf.length): Mp4Box | undefined {
  const [type, ...rest] = path
  for (const b of mp4Boxes(buf, start, end))
    if (b.type === type) return rest.length ? mp4Child(buf, rest, b.body, b.end) : b
  return undefined
}

function editListStart(buf: Buffer, elst: Mp4Box): number | undefined {
  if (elst.body + 8 > elst.end) return undefined
  const wide = buf[elst.body] === 1
  const count = buf.readUInt32BE(elst.body + 4)
  for (let i = 0, at = elst.body + 8; i < count && at + (wide ? 20 : 12) <= elst.end; i++) {
    const mediaTime = wide ? Number(buf.readBigInt64BE(at + 8)) : buf.readInt32BE(at + 4)
    if (mediaTime >= 0) return mediaTime
    at += wide ? 20 : 12
  }
  return undefined
}

function itunSmpbPriming(buf: Buffer): number | undefined {
  const name = buf.indexOf('iTunSMPB', 0, 'latin1')
  if (name < 0) return undefined
  const data = buf.indexOf('data', name, 'latin1')
  if (data < 0) return undefined
  const fields = buf
    .toString('latin1', data + 12, data + 12 + 64)
    .trim()
    .split(/\s+/)
  const priming = Number.parseInt(fields[1] ?? '', 16)
  return Number.isNaN(priming) ? undefined : priming
}

function soundTrack(buf: Buffer, moov: Mp4Box): Mp4Box | undefined {
  for (const trak of mp4Boxes(buf, moov.body, moov.end)) {
    const hdlr = trak.type === 'trak' && mp4Child(buf, ['mdia', 'hdlr'], trak.body, trak.end)
    if (hdlr && buf.toString('latin1', hdlr.body + 8, hdlr.body + 12) === 'soun') return trak
  }
  return undefined
}

function mediaTimescale(buf: Buffer, trak: Mp4Box): number | undefined {
  const mdhd = mp4Child(buf, ['mdia', 'mdhd'], trak.body, trak.end)
  if (!mdhd) return undefined
  const at = mdhd.body + (buf[mdhd.body] === 1 ? 20 : 12)
  return at + 4 <= mdhd.end ? buf.readUInt32BE(at) || undefined : undefined
}

function isAlac(moov: Buffer, trak: Mp4Box | undefined): boolean {
  const stsd = trak && mp4Child(moov, ['mdia', 'minf', 'stbl', 'stsd'], trak.body, trak.end)
  return !!stsd && moov.toString('latin1', stsd.body + 12, stsd.body + 16) === 'alac'
}

export function m4aIsAlac(moov: Buffer): boolean {
  const root = mp4Child(moov, ['moov'])
  return !!root && isAlac(moov, soundTrack(moov, root))
}

export function m4aPrimingMs(moov: Buffer, sampleRate: number): number {
  const root = mp4Child(moov, ['moov'])
  if (!root) return (APPLE_AAC_PRIMING / sampleRate) * 1000
  const trak = soundTrack(moov, root)
  if (isAlac(moov, trak)) return 0
  const elst = trak && mp4Child(moov, ['edts', 'elst'], trak.body, trak.end)
  const edit = elst && editListStart(moov, elst)
  if (trak && edit !== undefined) return (edit / (mediaTimescale(moov, trak) ?? sampleRate)) * 1000
  return ((itunSmpbPriming(moov) ?? 0) / sampleRate) * 1000
}

export const isMp4 = (kind: string): boolean => kind === '.m4a' || kind === '.mp4'

export function rekordboxShiftMs(ext: string, head: Buffer, sampleRate: number): number {
  const kind = ext.toLowerCase()
  if (isMp4(kind)) return m4aPrimingMs(head, sampleRate)
  if (kind !== '.mp3') return 0
  const info = mpeg1Info(head)
  if (!info) return 0
  const skipped = info.encoder === 'LAME' ? info.delay + MP3_DECODER_DELAY : 0
  return ((MPEG1_FRAME_SAMPLES + skipped) / info.sampleRate) * 1000
}

// The only MP3 whose timeline in rekordbox is measured: constant bitrate with an Info frame
// (whose frame count PVBR needs) and LAME's tag (whose delay rekordboxShiftMs adds). An ffmpeg
// (Lavc) file starts about 1105 samples off in rekordbox with no fixture to pin it, and the grid
// audit runs on Surco's own decode with the same shift removed, so it would read a constant
// error as a perfect grid. Answers the frame count, Info frame included, or null.
export function measuredMp3Frames(head: Buffer): number | null {
  return mpeg1Info(head)?.encoder === 'LAME' ? cbrFrames(head) : null
}

interface Descriptor {
  tag: number
  body: number
  end: number
}

// An MPEG-4 descriptor: a tag, then a length of up to four bytes of seven bits each, the top bit
// saying another follows.
function descriptorAt(buf: Buffer, at: number, end: number): Descriptor | undefined {
  let length = 0
  for (let p = at + 1; p < Math.min(end, at + 5); p++) {
    length = (length << 7) | (buf[p] & 0x7f)
    if (!(buf[p] & 0x80)) return { tag: buf[at], body: p + 1, end: Math.min(end, p + 1 + length) }
  }
  return undefined
}

// The AudioSpecificConfig in the sample entry's esds: the ES descriptor (tag 3) holds the decoder
// config (4), MPEG-4 audio (0x40), which holds the decoder specific info (5).
function audioConfig(buf: Buffer, entry: Mp4Box): Buffer | undefined {
  const children = entry.body + (SOUND_ENTRY_BYTES[buf.readUInt16BE(entry.body + 8)] ?? Infinity)
  const esds = children < entry.end ? mp4Child(buf, ['esds'], children, entry.end) : undefined
  const es = esds && descriptorAt(buf, esds.body + 4, esds.end)
  if (es?.tag !== 3) return undefined
  const flags = buf[es.body + 2]
  let at = es.body + 3
  if (flags & 0x80) at += 2
  if (flags & 0x40) at += 1 + buf[at]
  if (flags & 0x20) at += 2
  const decoder = descriptorAt(buf, at, es.end)
  if (decoder?.tag !== 4 || buf[decoder.body] !== MPEG4_AUDIO) return undefined
  const info = descriptorAt(buf, decoder.body + 13, decoder.end)
  return info?.tag === 5 ? buf.subarray(info.body, info.end) : undefined
}

function bitReader(bytes: Buffer): { read: (count: number) => number; left: () => number } {
  let at = 0
  return {
    read(count) {
      let value = 0
      for (let i = 0; i < count; i++, at++)
        value = (value << 1) | ((bytes[at >> 3] >> (7 - (at & 7))) & 1)
      return value
    },
    left: () => bytes.length * 8 - at,
  }
}

// AAC-LC (object type 2) at up to 48 kHz with a channel layout of its own, 1024-sample frames,
// no core coder and no extension, and no SBR named in a sync extension after it: ffmpeg writes
// that extension with its flag off, an implicitly signalled HE-AAC file with it on. Anything else
// is a stream the fixture did not measure; a config cut short reads as no channel layout.
function plainAacUpTo48k(config: Buffer): boolean {
  const bits = bitReader(config)
  if (bits.read(5) !== AAC_LC) return false
  const index = bits.read(4)
  const rate = index === 15 ? bits.read(24) : AAC_RATES[index]
  if (!(rate <= AAC_MAX_MEASURED_RATE)) return false
  if (bits.read(4) === 0) return false
  // GASpecificConfig: frameLengthFlag, dependsOnCoreCoder, extensionFlag.
  if (bits.read(3) !== 0) return false
  if (bits.left() < 11) return true
  if (bits.read(11) !== AAC_SYNC_EXTENSION || bits.read(5) !== AAC_SBR) return false
  return bits.left() >= 1 && bits.read(1) === 0
}

export type TimelineEnd = { mp3Frames: number } | 'aac' | 'exact'

// The only M4A whose timeline in rekordbox is measured: AAC-LC up to 48 kHz whose edit list starts
// at 1024 samples of the media timescale, as ffmpeg writes it and the spike's analysis pins it.
// ALAC has no fixture and is taken as PCM, which it decodes as, until it is measured. A moov that
// does not read, HE-AAC, an AAC with any other priming or none in an edit list, or one above
// 48 kHz is null.
export function measuredM4a(moov: Buffer): TimelineEnd | null {
  const root = mp4Child(moov, ['moov'])
  const trak = root && soundTrack(moov, root)
  if (!trak) return null
  if (isAlac(moov, trak)) return 'exact'
  const stsd = mp4Child(moov, ['mdia', 'minf', 'stbl', 'stsd'], trak.body, trak.end)
  const entry = stsd && mp4Child(moov, ['mp4a'], stsd.body + 8, stsd.end)
  const config = entry && audioConfig(moov, entry)
  if (!config || !plainAacUpTo48k(config)) return null
  const elst = mp4Child(moov, ['edts', 'elst'], trak.body, trak.end)
  return elst && editListStart(moov, elst) === AAC_MEASURED_PRIMING ? 'aac' : null
}

// rekordbox draws its waveforms over the whole stream its decoder yields, not the gapless audio
// ffmpeg hands Surco: the codec's delay before it (shiftMs) and, after it, up to the end of the
// last coded frame. An MP3 runs to its frame count times 1152, the Info frame included; an AAC
// file to a whole 1024-sample frame; PCM (and ALAC, which shiftMs puts at 0) ends where it ends.
// The three fixtures pin it: WAV 4 679 010 samples, MP3 2257 + audio up to 4064 × 1152, M4A
// 1024 + audio up to 4571 × 1024 (docs/anlz-secciones.md).
export function rekordboxTimeline(
  sampleRate: number,
  shiftMs: number,
  end: TimelineEnd,
): { lead: number; length: (decoded: number) => number } {
  const lead = Math.round((shiftMs * sampleRate) / 1000)
  return {
    lead,
    length: (decoded) =>
      end === 'exact'
        ? lead + decoded
        : end === 'aac'
          ? Math.ceil((lead + decoded) / AAC_FRAME_SAMPLES) * AAC_FRAME_SAMPLES
          : end.mp3Frames * MPEG1_FRAME_SAMPLES,
  }
}

export async function mp3Head(file: string): Promise<Buffer | null> {
  if (extname(file).toLowerCase() !== '.mp3') return null
  let fh: Awaited<ReturnType<typeof open>>
  try {
    fh = await open(file, 'r')
  } catch {
    return null
  }
  try {
    const tagHeader = Buffer.alloc(ID3V2_HEADER_BYTES)
    let audioAt = 0
    for (;;) {
      const { bytesRead } = await fh.read(tagHeader, 0, ID3V2_HEADER_BYTES, audioAt)
      const size = leadingId3v2Size(tagHeader.subarray(0, bytesRead))
      if (size === 0) break
      audioAt += size
    }
    const head = Buffer.alloc(HEAD_SCAN_BYTES)
    const { bytesRead } = await fh.read(head, 0, HEAD_SCAN_BYTES, audioAt)
    return head.subarray(0, bytesRead)
  } finally {
    await fh.close()
  }
}

export async function rekordboxLeadOfFile(file: string): Promise<number> {
  const head = await mp3Head(file)
  return head ? rekordboxLeadMs(head) : 0
}

export async function m4aMoov(file: string): Promise<Buffer> {
  let fh: Awaited<ReturnType<typeof open>>
  try {
    fh = await open(file, 'r')
  } catch {
    return Buffer.alloc(0)
  }
  try {
    const { size: fileSize } = await fh.stat()
    const header = Buffer.alloc(16)
    for (let at = 0; at + MP4_BOX_HEADER_BYTES <= fileSize; ) {
      await fh.read(header, 0, 16, at)
      const short = header.readUInt32BE(0)
      const size =
        short === 1 ? Number(header.readBigUInt64BE(8)) : short === 0 ? fileSize - at : short
      if (size < MP4_BOX_HEADER_BYTES) break
      if (header.toString('latin1', 4, 8) === 'moov') {
        const moov = Buffer.alloc(Math.min(size, MP4_MAX_MOOV_BYTES))
        const { bytesRead } = await fh.read(moov, 0, moov.length, at)
        return moov.subarray(0, bytesRead)
      }
      at += size
    }
    return Buffer.alloc(0)
  } finally {
    await fh.close()
  }
}

export async function rekordboxShiftOfFile(file: string, sampleRate: number): Promise<number> {
  const ext = extname(file)
  if (isMp4(ext.toLowerCase())) return rekordboxShiftMs(ext, await m4aMoov(file), sampleRate)
  if (ext.toLowerCase() !== '.mp3') return rekordboxShiftMs(ext, Buffer.alloc(0), sampleRate)
  const head = await mp3Head(file)
  return head ? rekordboxShiftMs(ext, head, sampleRate) : 0
}

export async function rekordboxShiftOfFileIfKnown(
  file: string,
  sampleRate: number,
): Promise<number | null> {
  if (extname(file).toLowerCase() !== '.mp3') return rekordboxShiftOfFile(file, sampleRate)
  const head = await mp3Head(file)
  return head && firstFrame(head) !== null ? rekordboxShiftMs('.mp3', head, sampleRate) : null
}
