import { anlzSections } from './anlz'
import type { colourWaves, monoWaves } from './anlzWaves'
import { MPEG1_FRAME_SAMPLES } from './rekordboxTimeline'

const PQTZ_HEADER = 24
const PQTZ_ENTRY = 8
const PQTZ_FLAGS = 0x80000

export function encodePqtz(
  beats: { ms: number; beat: number; bpm?: number }[],
  bpm: number,
): Buffer {
  const out = Buffer.alloc(PQTZ_HEADER + beats.length * PQTZ_ENTRY)
  out.write('PQTZ', 0, 'latin1')
  out.writeUInt32BE(PQTZ_HEADER, 4)
  out.writeUInt32BE(out.length, 8)
  out.writeUInt32BE(PQTZ_FLAGS, 16)
  out.writeUInt32BE(beats.length, 20)
  const tempo = Math.round(bpm * 100)
  beats.forEach((b, i) => {
    writeBeat(
      out,
      PQTZ_HEADER + i * PQTZ_ENTRY,
      b,
      b.bpm === undefined ? tempo : Math.round(b.bpm * 100),
    )
  })
  return out
}

const PQT2_HEADER = 56
const PQT2_FLAGS = 0x01000002
const PQT2_COUNT = 40
const PQT2_SUM = 44

// A beat sits on a whole sample, so rekordbox keeps its time as a floor in PQTZ and the
// microseconds below that millisecond in PQT2; the epsilon absorbs float error in ms * 1000.
function splitMs(ms: number): { whole: number; micros: number } {
  const total = Math.floor(ms * 1000 + 1e-6)
  return { whole: Math.floor(total / 1000), micros: total % 1000 }
}

export function encodePqt2(
  beats: { ms: number; beat: number; bpm?: number }[],
  bpm: number,
): Buffer {
  const out = Buffer.alloc(PQT2_HEADER + beats.length * 2)
  out.write('PQT2', 0, 'latin1')
  out.writeUInt32BE(PQT2_HEADER, 4)
  out.writeUInt32BE(out.length, 8)
  out.writeUInt32BE(PQT2_FLAGS, 16)
  out.writeUInt32BE(beats.length, PQT2_COUNT)
  const tempo = Math.round(bpm * 100)
  const tempoOf = (b: { bpm?: number }) => (b.bpm === undefined ? tempo : Math.round(b.bpm * 100))
  const entry = (at: number, b: { ms: number; beat: number; bpm?: number }) => {
    out.writeUInt16BE(b.beat, at)
    out.writeUInt16BE(tempoOf(b), at + 2)
    out.writeUInt32BE(splitMs(b.ms).whole, at + 4)
  }
  let sum = 0
  beats.forEach((b, i) => {
    sum += b.beat + tempoOf(b) + splitMs(b.ms).whole
    out.writeUInt16BE(splitMs(b.ms).micros, PQT2_HEADER + i * 2)
  })
  if (beats.length > 0) {
    entry(PQT2_FIRST, beats[0])
    entry(PQT2_LAST, beats[beats.length - 1])
  }
  out.writeUInt32BE(sum >>> 0, PQT2_SUM)
  return out
}

export function encodePpth(fileName: string): Buffer {
  const name = Buffer.from(`?/${fileName.normalize('NFC')}\0`, 'utf16le').swap16()
  const out = Buffer.alloc(16 + name.length)
  out.write('PPTH', 0, 'latin1')
  out.writeUInt32BE(16, 4)
  out.writeUInt32BE(out.length, 8)
  out.writeUInt32BE(name.length, 12)
  name.copy(out, 16)
  return out
}

function cueList(tag: 'PCOB' | 'PCO2', type: number): Buffer {
  const header = tag === 'PCOB' ? 24 : 20
  const out = Buffer.alloc(header)
  out.write(tag, 0, 'latin1')
  out.writeUInt32BE(header, 4)
  out.writeUInt32BE(header, 8)
  out.writeUInt32BE(type, 12)
  if (tag === 'PCOB') out.writeUInt32BE(0xffffffff, 20)
  return out
}

export function encodeEmptyCues(): { pcob: [Buffer, Buffer]; pco2: [Buffer, Buffer] } {
  return {
    pcob: [cueList('PCOB', 1), cueList('PCOB', 0)],
    pco2: [cueList('PCO2', 1), cueList('PCO2', 0)],
  }
}

const PVBR_INDEX = 400

// Only a constant-bitrate MP3 fills the last word, with its frame count times 1152; the
// 400-entry index stays zero in every fixture.
export function encodePvbr(totalSamples = 0): Buffer {
  const out = Buffer.alloc(16 + 4 + PVBR_INDEX * 4)
  out.write('PVBR', 0, 'latin1')
  out.writeUInt32BE(16, 4)
  out.writeUInt32BE(out.length, 8)
  out.writeUInt32BE(totalSamples, out.length - 4)
  return out
}

export function replaceSection(file: Buffer, tag: string, section: Buffer): Buffer {
  const found = anlzSections(file).find((s) => s.tag === tag)
  if (!found) throw new Error(`no ${tag} section`)
  const out = Buffer.concat([
    file.subarray(0, found.start),
    section,
    file.subarray(found.start + found.length),
  ])
  out.writeUInt32BE(out.length, 8)
  return out
}

const PQT2_FIRST = 24
const PQT2_LAST = 32

function writeBeat(out: Buffer, at: number, beat: { ms: number; beat: number }, tempo: number) {
  out.writeUInt16BE(beat.beat, at)
  out.writeUInt16BE(tempo, at + 2)
  out.writeUInt32BE(splitMs(beat.ms).whole, at + 4)
}

// Every file opens with the same 28-byte PMAI header; only the length at 8 differs.
const PMAI_HEADER = Buffer.from('504d41490000001c0000000000000001000100000001000000000000', 'hex')

function anlzFileOf(sections: Buffer[]): Buffer {
  const out = Buffer.concat([PMAI_HEADER, ...sections])
  out.writeUInt32BE(out.length, 8)
  return out
}

// The order is rekordbox 7's own (docs/anlz-secciones.md). Its EXT ends with PSSI, the phrases,
// which Surco leaves out because it does not detect them.
export function buildAnlzFiles(input: {
  fileName: string
  beats: { ms: number; beat: number }[]
  bpm: number
  mono: ReturnType<typeof monoWaves>
  colour: ReturnType<typeof colourWaves>
  mp3Frames?: number
}): { dat: Buffer; ext: Buffer; twoEx: Buffer } {
  const ppth = encodePpth(input.fileName)
  const { pcob, pco2 } = encodeEmptyCues()
  const { mono, colour } = input
  return {
    dat: anlzFileOf([
      ppth,
      encodePvbr((input.mp3Frames ?? 0) * MPEG1_FRAME_SAMPLES),
      encodePqtz(input.beats, input.bpm),
      mono.pwav,
      mono.pwv2,
      ...pcob,
    ]),
    ext: anlzFileOf([
      ppth,
      mono.pwv3,
      ...pcob,
      ...pco2,
      encodePqt2(input.beats, input.bpm),
      colour.pwv5,
      colour.pwv4,
    ]),
    twoEx: anlzFileOf([ppth, colour.pwv7, colour.pwv6, colour.pwvc]),
  }
}
