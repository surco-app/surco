import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { describe, expect, it } from 'vitest'
import { monoWaves } from './anlzWaves'
import {
  m4aMoov,
  measuredM4a,
  rekordboxLeadMs,
  rekordboxLeadOfFile,
  rekordboxShiftMs,
  rekordboxShiftOfFile,
  rekordboxShiftOfFileIfKnown,
  rekordboxTimeline,
} from './rekordboxTimeline'
import { anlzFixture, sectionOf } from './spikeAudioFixture'

const FF = ffmpegStatic as unknown as string
const dir = mkdtempSync(join(tmpdir(), 'surco-audition-lead-'))

const MPEG1_44K_STEREO = [0xff, 0xfb, 0x90, 0x44]
const MPEG1_48K_STEREO = [0xff, 0xfb, 0x94, 0x44]
const MPEG1_44K_MONO = [0xff, 0xfb, 0x90, 0xc4]
const MPEG2_22K_STEREO = [0xff, 0xf3, 0x90, 0x44]

function infoFrame(
  header: number[],
  sideInfo: number,
  encoder: string,
  tag = 'Info',
  delay = 576,
): Buffer {
  const frame = Buffer.alloc(417)
  Buffer.from(header).copy(frame, 0)
  frame.write(tag, 4 + sideInfo, 'latin1')
  frame.writeUInt32BE(0, 8 + sideInfo)
  frame.write(encoder, 12 + sideInfo, 'latin1')
  frame[12 + sideInfo + 21] = delay >> 4
  frame[12 + sideInfo + 22] = (delay & 0x0f) << 4
  return frame
}

function vbrFrame(header: number[], encoder: string): Buffer {
  const frame = Buffer.alloc(417)
  Buffer.from(header).copy(frame, 0)
  frame.write('Xing', 36, 'latin1')
  frame.writeUInt32BE(0x0f, 40)
  frame.write('LAME', 44, 'latin1')
  frame.write(encoder, 44 + 4 + 4 + 100 + 4, 'latin1')
  return frame
}

function id3(size: number): Buffer {
  const tag = Buffer.alloc(10 + size)
  tag.write('ID3', 0, 'latin1')
  tag[3] = 3
  tag[9] = size & 0x7f
  tag[8] = (size >> 7) & 0x7f
  tag[7] = (size >> 14) & 0x7f
  tag[6] = (size >> 21) & 0x7f
  return tag
}

function box(type: string, ...body: Buffer[]): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(8 + body.reduce((n, b) => n + b.length, 0), 0)
  head.write(type, 4, 'latin1')
  return Buffer.concat([head, ...body])
}

interface TrackSpec {
  codec: string
  handler?: string
  timescale?: number
  edits?: number[]
  wideEdits?: boolean
  truncatedEdits?: boolean
}

function track(t: TrackSpec): Buffer {
  const mdhd = Buffer.alloc(24)
  mdhd.writeUInt32BE(t.timescale ?? 44100, 12)
  const hdlr = Buffer.alloc(25)
  hdlr.write(t.handler ?? 'soun', 8, 'latin1')
  const stsd = box('stsd', Buffer.from([0, 0, 0, 0, 0, 0, 0, 1]), box(t.codec, Buffer.alloc(28)))
  const media = box('mdia', box('mdhd', mdhd), box('hdlr', hdlr), box('minf', box('stbl', stsd)))
  if (t.truncatedEdits) return box('trak', media, box('edts', box('elst')))
  if (!t.edits) return box('trak', media)
  const entry = t.wideEdits ? 20 : 12
  const elst = Buffer.alloc(8 + t.edits.length * entry)
  elst[0] = t.wideEdits ? 1 : 0
  elst.writeUInt32BE(t.edits.length, 4)
  t.edits.forEach((mediaTime, i) => {
    const at = 8 + i * entry
    if (t.wideEdits) elst.writeBigInt64BE(BigInt(mediaTime), at + 8)
    else elst.writeInt32BE(mediaTime, at + 4)
  })
  return box('trak', box('edts', box('elst', elst)), media)
}

function itunSmpb(priming: number): Buffer {
  const smpb = ` 00000000 ${priming.toString(16).toUpperCase().padStart(8, '0')} 00000338 0000000000015888`
  return box(
    'udta',
    box(
      'meta',
      Buffer.alloc(4),
      box(
        'ilst',
        box(
          '----',
          box('mean', Buffer.alloc(4), Buffer.from('com.apple.iTunes')),
          box('name', Buffer.alloc(4), Buffer.from('iTunSMPB')),
          box('data', Buffer.from([0, 0, 0, 1, 0, 0, 0, 0]), Buffer.from(smpb)),
        ),
      ),
    ),
  )
}

function moov(...children: Buffer[]): Buffer {
  return box('moov', ...children)
}

function appleM4a(codec: string, priming: number): Buffer {
  return moov(track({ codec }), itunSmpb(priming))
}

describe('rekordboxLeadMs', () => {
  it('puts rekordbox one frame ahead of the editor on a LAME MP3, because rekordbox plays the Info frame as silence and Chromium skips it', () => {
    expect(rekordboxLeadMs(infoFrame(MPEG1_44K_STEREO, 32, 'LAME3.100'))).toBeCloseTo(
      (1152 / 44100) * 1000,
      3,
    )
  })

  it('reads the encoder past the frame count, size, seek table and quality a VBR Xing header carries', () => {
    expect(rekordboxLeadMs(vbrFrame(MPEG1_44K_STEREO, 'LAME3.100'))).toBeCloseTo(26.122, 3)
    expect(rekordboxLeadMs(vbrFrame(MPEG1_44K_STEREO, 'Lavc58.43'))).toBe(0)
  })

  it('scales the frame by the sample rate, measured 24 ms on a 48 kHz LAME file', () => {
    expect(rekordboxLeadMs(infoFrame(MPEG1_48K_STEREO, 32, 'LAME3.99r'))).toBeCloseTo(24, 3)
  })

  it('finds the Info tag after the shorter side info of a mono frame', () => {
    expect(rekordboxLeadMs(infoFrame(MPEG1_44K_MONO, 17, 'LAME3.100'))).toBeCloseTo(26.122, 3)
  })

  it('looks past a leading ID3 tag, which nearly every library MP3 carries', () => {
    const head = Buffer.concat([id3(300), infoFrame(MPEG1_44K_STEREO, 32, 'LAME3.100')])
    expect(rekordboxLeadMs(head)).toBeCloseTo(26.122, 3)
  })

  it('leaves an ffmpeg-encoded MP3 alone, since rekordbox and the editor were measured in step on Lavc files', () => {
    expect(rekordboxLeadMs(infoFrame(MPEG1_44K_STEREO, 32, 'Lavc58.43'))).toBe(0)
  })

  it('leaves a headerless MP3 alone, where both play the first frame as audio', () => {
    const plain = Buffer.alloc(417)
    Buffer.from(MPEG1_44K_STEREO).copy(plain, 0)
    expect(rekordboxLeadMs(plain)).toBe(0)
  })

  it('does not guess for MPEG-2 files, which no measurement covered', () => {
    expect(rekordboxLeadMs(infoFrame(MPEG2_22K_STEREO, 17, 'LAME3.100'))).toBe(0)
  })

  it('reads anything that is not an MPEG stream as in step', () => {
    expect(rekordboxLeadMs(Buffer.from('RIFF....WAVEfmt '))).toBe(0)
  })
})

describe('rekordboxLeadOfFile', () => {
  it('reads the lead from the file on disk', async () => {
    const file = join(dir, 'lame.mp3')
    writeFileSync(file, Buffer.concat([id3(64), infoFrame(MPEG1_44K_STEREO, 32, 'LAME3.100')]))
    expect(await rekordboxLeadOfFile(file)).toBeCloseTo(26.122, 3)
  })

  it('gives a real ffmpeg MP3 no lead', async () => {
    const file = join(dir, 'ffmpeg.mp3')
    execFileSync(FF, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', file])
    expect(readFileSync(file).includes('Lavc')).toBe(true)
    expect(await rekordboxLeadOfFile(file)).toBe(0)
  })

  it('never shifts a track whose file cannot be read, so the editor keeps playing as before', async () => {
    expect(await rekordboxLeadOfFile(join(dir, 'gone.mp3'))).toBe(0)
  })

  it('only parses MP3 files, so a WAV that happens to contain sync bytes is never shifted', async () => {
    const file = join(dir, 'fake.wav')
    writeFileSync(file, infoFrame(MPEG1_44K_STEREO, 32, 'LAME3.100'))
    expect(await rekordboxLeadOfFile(file)).toBe(0)
  })
})

describe('rekordboxShiftMs', () => {
  const lame44 = infoFrame(MPEG1_44K_STEREO, 32, 'LAME3.100')

  it('puts rekordbox one frame plus the encoder delay and the decoder delay ahead of ffmpeg on a LAME MP3, measured at 51 ms across 132 of the collection', () => {
    expect(rekordboxShiftMs('.mp3', lame44, 44100)).toBeCloseTo(
      ((1152 + 576 + 529) / 44100) * 1000,
      3,
    )
  })

  it('takes the delay the encoder wrote, not a fixed one', () => {
    const late = infoFrame(MPEG1_44K_STEREO, 32, 'LAME3.100', 'Info', 1000)
    expect(rekordboxShiftMs('.mp3', late, 44100)).toBeCloseTo(
      ((1152 + 1000 + 529) / 44100) * 1000,
      3,
    )
  })

  it('scales by the frame rate of the stream, measured 47 ms on 48 kHz LAME files', () => {
    expect(
      rekordboxShiftMs('.mp3', infoFrame(MPEG1_48K_STEREO, 32, 'LAME3.100'), 48000),
    ).toBeCloseTo(((1152 + 576 + 529) / 48000) * 1000, 3)
  })

  it('puts rekordbox one frame ahead on an ffmpeg-encoded MP3, measured at 26 ms on Lavc files', () => {
    expect(
      rekordboxShiftMs('.mp3', infoFrame(MPEG1_44K_STEREO, 32, 'Lavc58.43'), 44100),
    ).toBeCloseTo((1152 / 44100) * 1000, 3)
  })

  it('keeps a headerless MP3 in step, measured within 4 ms', () => {
    const plain = Buffer.alloc(417)
    Buffer.from(MPEG1_44K_STEREO).copy(plain, 0)
    expect(rekordboxShiftMs('.mp3', plain, 44100)).toBe(0)
  })

  it('puts rekordbox the priming an Apple AAC declares ahead of ffmpeg, which ffmpeg trims and rekordbox plays, measured +48 ms in rekordbox 7 on 31/10', () => {
    expect(rekordboxShiftMs('.m4a', appleM4a('mp4a', 2112), 44100)).toBeCloseTo(
      (2112 / 44100) * 1000,
      3,
    )
    expect(rekordboxShiftMs('.m4a', appleM4a('mp4a', 1600), 44100)).toBeCloseTo(
      (1600 / 44100) * 1000,
      3,
    )
  })

  // An iTunes AAC saved as .mp4 is the same container and codec: Surco reads it as an
  // AAC everywhere else (FileType 4 on a USB, Serato's clock), so at 0 ms the grid and
  // cues sat 48 ms off the audio rekordbox plays.
  it('reads the priming of an AAC saved with the .mp4 extension like an .m4a', () => {
    expect(rekordboxShiftMs('.mp4', appleM4a('mp4a', 2112), 44100)).toBeCloseTo(
      (2112 / 44100) * 1000,
      3,
    )
  })

  it('keeps ALAC in step with PCM, measured at the same millisecond as the AIFF in rekordbox 7 on 31/10', () => {
    expect(rekordboxShiftMs('.m4a', appleM4a('alac', 0), 44100)).toBe(0)
    expect(rekordboxShiftMs('.m4a', appleM4a('alac', 2112), 44100)).toBe(0)
  })

  it('reads no priming on an AAC whose moov declares none, since ffmpeg then trims nothing and rekordbox sits where ffmpeg does', () => {
    expect(rekordboxShiftMs('.m4a', moov(track({ codec: 'mp4a' })), 44100)).toBe(0)
  })

  it("falls back to Apple's 2112 samples only when the moov cannot be read, the AAC the collection held when measured", () => {
    expect(rekordboxShiftMs('.m4a', Buffer.alloc(0), 44100)).toBeCloseTo((2112 / 44100) * 1000, 3)
    expect(rekordboxShiftMs('.m4a', Buffer.alloc(0), 48000)).toBeCloseTo(44, 3)
    expect(rekordboxShiftMs('.m4a', Buffer.from('not an mp4 at all'), 44100)).toBeCloseTo(
      (2112 / 44100) * 1000,
      3,
    )
  })

  it('falls back instead of throwing on an edit list cut short at the end of the moov, so a malformed file never fails a conversion', () => {
    expect(
      rekordboxShiftMs('.m4a', moov(track({ codec: 'mp4a', truncatedEdits: true })), 44100),
    ).toBe(0)
  })

  it('reads the sound track, not a chapter or cover track the file lists first', () => {
    const file = moov(
      track({ codec: 'text', handler: 'text', edits: [5000] }),
      track({ codec: 'mp4a', edits: [1024] }),
    )
    expect(rekordboxShiftMs('.m4a', file, 44100)).toBeCloseTo((1024 / 44100) * 1000, 3)
  })

  it("counts the edit list in the track's own timescale, which need not be the sample rate", () => {
    const file = moov(track({ codec: 'mp4a', timescale: 88200, edits: [2048] }))
    expect(rekordboxShiftMs('.m4a', file, 44100)).toBeCloseTo((2048 / 88200) * 1000, 3)
  })

  it('reads a 64-bit edit list and skips an empty edit to the first one that plays media', () => {
    const file = moov(track({ codec: 'mp4a', edits: [-1, 1024], wideEdits: true }))
    expect(rekordboxShiftMs('.m4a', file, 44100)).toBeCloseTo((1024 / 44100) * 1000, 3)
  })

  it('takes the edit list over an iTunSMPB, the one ffmpeg follows when both are there', () => {
    const file = moov(track({ codec: 'mp4a', edits: [1024] }), itunSmpb(2112))
    expect(rekordboxShiftMs('.m4a', file, 44100)).toBeCloseTo((1024 / 44100) * 1000, 3)
  })

  it('keeps PCM formats in step, measured within 2 ms on WAV and AIFF', () => {
    expect(rekordboxShiftMs('.wav', lame44, 44100)).toBe(0)
    expect(rekordboxShiftMs('.aiff', Buffer.alloc(0), 44100)).toBe(0)
  })
})

describe('rekordboxShiftOfFile', () => {
  it('reads the shift of a real ffmpeg MP3 from disk', async () => {
    const file = join(dir, 'shift.mp3')
    execFileSync(FF, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', file])
    expect(await rekordboxShiftOfFile(file, 44100)).toBeCloseTo((1152 / 44100) * 1000, 3)
  })

  it("keeps an ALAC that Surco's ffmpeg writes in step with PCM, whatever priming its edit list declares", async () => {
    const file = join(dir, 'shift-alac.m4a')
    execFileSync(FF, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=duration=1',
      '-c:a',
      'alac',
      file,
    ])
    const bytes = readFileSync(file)
    bytes.writeInt32BE(1024, bytes.indexOf('elst', 0, 'latin1') + 4 + 8 + 4)
    writeFileSync(file, bytes)
    expect(await rekordboxShiftOfFile(file, 44100)).toBe(0)
  })

  it('finds the moov ahead of the audio, where Apple and a faststart file put it', async () => {
    const file = join(dir, 'shift-aac-faststart.m4a')
    execFileSync(FF, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=duration=1',
      '-c:a',
      'aac',
      '-movflags',
      '+faststart',
      file,
    ])
    const bytes = readFileSync(file)
    expect(bytes.indexOf('moov', 0, 'latin1')).toBeLessThan(bytes.indexOf('mdat', 0, 'latin1'))
    expect(await rekordboxShiftOfFile(file, 44100)).toBeCloseTo((1024 / 44100) * 1000, 3)
  })

  it('reads the priming of an .mp4 AAC from its moov on disk', async () => {
    const file = join(dir, 'shift-aac.mp4')
    execFileSync(FF, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=duration=1',
      '-c:a',
      'aac',
      file,
    ])
    expect(await rekordboxShiftOfFile(file, 44100)).toBeCloseTo((1024 / 44100) * 1000, 3)
  })

  it("falls back to Apple's 2112 samples on an .m4a it cannot read", async () => {
    const garbage = join(dir, 'garbage.m4a')
    writeFileSync(garbage, Buffer.alloc(64, 0xff))
    expect(await rekordboxShiftOfFile(garbage, 44100)).toBeCloseTo((2112 / 44100) * 1000, 3)
    expect(await rekordboxShiftOfFile(join(dir, 'gone.m4a'), 44100)).toBeCloseTo(
      (2112 / 44100) * 1000,
      3,
    )
  })

  it('reads the 1024 samples of priming an ffmpeg AAC declares in its edit list, measured +23 ms in rekordbox 7 on 31/10', async () => {
    for (const rate of [44100, 48000]) {
      const file = join(dir, `shift-aac-${rate}.m4a`)
      execFileSync(FF, [
        '-y',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        `sine=duration=1:sample_rate=${rate}`,
        '-c:a',
        'aac',
        file,
      ])
      expect(await rekordboxShiftOfFile(file, rate)).toBeCloseTo((1024 / rate) * 1000, 3)
    }
  })

  it('reads no shift for a file it cannot open', async () => {
    expect(await rekordboxShiftOfFile(join(dir, 'gone.mp3'), 44100)).toBe(0)
  })

  it('reads the header behind an ID3 tag larger than a megabyte, as a big cover makes', async () => {
    const file = join(dir, 'covered.mp3')
    execFileSync(FF, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=1',
      file,
    ])
    writeFileSync(file, Buffer.concat([id3(3 << 20), readFileSync(file)]))
    expect(await rekordboxShiftOfFile(file, 44100)).toBeCloseTo((1152 / 44100) * 1000, 3)
  })
})

describe('rekordboxShiftOfFileIfKnown', () => {
  const written = (name: string, head: Buffer): string => {
    const file = join(dir, name)
    writeFileSync(file, Buffer.concat([head, Buffer.alloc(2048)]))
    return file
  }

  it('knows the shift of an MPEG-1 head, including the headerless one measured in step', async () => {
    const lame = written('known-lame.mp3', infoFrame(MPEG1_44K_STEREO, 32, 'LAME3.100'))
    expect(await rekordboxShiftOfFileIfKnown(lame, 44100)).toBeCloseTo(
      ((1152 + 576 + 529) / 44100) * 1000,
      3,
    )
    const plain = Buffer.alloc(417)
    Buffer.from(MPEG1_44K_STEREO).copy(plain, 0)
    expect(await rekordboxShiftOfFileIfKnown(written('known-plain.mp3', plain), 44100)).toBe(0)
  })

  it('does not know the shift of an MP3 whose first frame it cannot read, where a cue at 0 would be a guess', async () => {
    const mpeg2 = written('unknown-mpeg2.mp3', infoFrame(MPEG2_22K_STEREO, 17, 'LAME3.100'))
    expect(await rekordboxShiftOfFileIfKnown(mpeg2, 22050)).toBeNull()
    expect(await rekordboxShiftOfFileIfKnown(join(dir, 'gone-known.mp3'), 44100)).toBeNull()
  })

  it('knows the shift of the formats that never read a head the same way as before', async () => {
    expect(await rekordboxShiftOfFileIfKnown(join(dir, 'a.wav'), 44100)).toBe(0)
  })
})

describe('rekordboxTimeline', () => {
  // What a gapless decoder (ffmpeg) yields for the spike in any of the three formats: the
  // 4 679 010 samples it was encoded from, without the codec's priming or padding.
  const SPIKE_SAMPLES = 4679010
  const fixtureEntries = (kind: 'wav' | 'mp3' | 'm4a') =>
    sectionOf(anlzFixture(kind, 'EXT'), 'PWV3').readUInt32BE(16)
  const drawnEntries = (samples: number) =>
    monoWaves(new Float32Array(samples), 44100).pwv3.readUInt32BE(16)

  it('keeps a WAV as it decodes, so its waveform has as many entries as rekordbox drew', () => {
    const timeline = rekordboxTimeline(44100, 0, 'exact')
    expect(timeline.lead).toBe(0)
    expect(drawnEntries(timeline.length(SPIKE_SAMPLES))).toBe(fixtureEntries('wav'))
  })

  it('places an MP3 after its Info frame and the LAME and decoder delays, and runs it to the end of its last frame, as rekordbox decodes it', () => {
    const shiftMs = rekordboxShiftMs('.mp3', infoFrame(MPEG1_44K_STEREO, 32, 'LAME'), 44100)
    const timeline = rekordboxTimeline(44100, shiftMs, { mp3Frames: 4064 })
    expect(timeline.lead).toBe(1152 + 576 + 529)
    expect(timeline.length(SPIKE_SAMPLES)).toBe(4064 * 1152)
    expect(drawnEntries(timeline.length(SPIKE_SAMPLES))).toBe(fixtureEntries('mp3'))
  })

  it('places an AAC file after its priming and pads it to a whole AAC frame, as rekordbox decodes it', () => {
    const timeline = rekordboxTimeline(44100, (1024 / 44100) * 1000, 'aac')
    expect(timeline.lead).toBe(1024)
    expect(timeline.length(SPIKE_SAMPLES)).toBe(4571 * 1024)
    expect(drawnEntries(timeline.length(SPIKE_SAMPLES))).toBe(fixtureEntries('m4a'))
  })
})

describe('measuredM4a', () => {
  const encodeM4a = (name: string, ...args: string[]): Buffer => {
    const file = join(dir, name)
    execFileSync(FF, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=duration=1:sample_rate=44100',
      '-ac',
      '1',
      ...args,
      file,
    ])
    return readFileSync(file)
  }
  const moovOf = async (name: string, bytes: Buffer): Promise<Buffer> => {
    const file = join(dir, name)
    writeFileSync(file, bytes)
    return m4aMoov(file)
  }

  // The two kinds the spike's analyses and Surco's own ffmpeg cover: ALAC, with no priming and a
  // short last frame, and AAC-LC whose 1024 samples of priming the edit list declares.
  it('takes an ALAC as PCM and an AAC-LC with its priming in the edit list as AAC', async () => {
    const alac = encodeM4a('measured-alac.m4a', '-c:a', 'alac')
    const aac = encodeM4a('measured-aac.m4a', '-c:a', 'aac', '-b:a', '256k')
    expect(measuredM4a(await moovOf('measured-alac.m4a', alac))).toBe('exact')
    expect(measuredM4a(await moovOf('measured-aac.m4a', aac))).toBe('aac')
  })

  // Without its moov nothing says the codec or the priming, and a guess of Apple's 2112 samples
  // would put every waveform and beat a few milliseconds off with nothing to tell.
  it('leaves out a file whose moov it cannot read', async () => {
    const aac = encodeM4a('unreadable.m4a', '-c:a', 'aac')
    aac.write('free', aac.indexOf('moov', 0, 'latin1'), 'latin1')
    expect(measuredM4a(await moovOf('unreadable.m4a', aac))).toBeNull()
    expect(measuredM4a(Buffer.alloc(0))).toBeNull()
  })

  // HE-AAC decodes its core at half the rate and rebuilds the top with SBR: its priming and last
  // frame are not those of the fixture.
  it('leaves out an HE-AAC file, whether it says so in the object type or in an extension', async () => {
    const aac = encodeM4a('he-aac.m4a', '-c:a', 'aac')
    // ffmpeg's AudioSpecificConfig: AAC-LC (object type 2), 44.1 kHz, mono (00010 0100 0001
    // 000), then the sync extension 0x2b7 naming SBR (object type 5) with its flag off.
    const config = aac.indexOf(
      Buffer.from([0x12, 0x08, 0x56, 0xe5, 0x00]),
      aac.indexOf('esds', 0, 'latin1'),
    )
    expect(config).toBeGreaterThan(0)
    const explicit = Buffer.from(aac)
    explicit[config] = 0x2a
    expect(measuredM4a(await moovOf('he-aac.m4a', explicit))).toBeNull()
    const implicit = Buffer.from(aac)
    implicit[config + 4] = 0x80
    expect(measuredM4a(await moovOf('he-aac-implicit.m4a', implicit))).toBeNull()
  })

  // With no edit list ffmpeg trims no priming, and whether rekordbox does was never measured.
  it('leaves out an AAC file without an edit list', async () => {
    const aac = encodeM4a('no-edits.m4a', '-c:a', 'aac')
    aac.write('free', aac.indexOf('edts', 0, 'latin1'), 'latin1')
    expect(measuredM4a(await moovOf('no-edits.m4a', aac))).toBeNull()
  })

  // The fixture's edit list starts at 1024 samples of the media timescale, ffmpeg's priming. An
  // edit list at 0 or at Apple's 2112 says another priming, whose start rekordbox was never seen
  // to place: taken as the fixture's, every beat would be a few milliseconds off.
  it('leaves out an AAC file whose edit list does not start at the measured 1024 samples', async () => {
    const aac = encodeM4a('primed.m4a', '-c:a', 'aac')
    const mediaTime = aac.indexOf('elst', 0, 'latin1') + 4 + 8 + 4
    expect(aac.readInt32BE(mediaTime)).toBe(1024)
    for (const priming of [0, 2112]) {
      const other = Buffer.from(aac)
      other.writeInt32BE(priming, mediaTime)
      expect(measuredM4a(await moovOf(`primed-${priming}.m4a`, other))).toBeNull()
    }
  })

  // A config with 960-sample frames, one that leans on a core coder or one that leaves the
  // channels to a program config element is not the stream the fixture measured, and the parser
  // does not read further into any of them.
  it('leaves out an AAC file whose config has short frames, a core coder or no channel layout', async () => {
    const aac = encodeM4a('config.m4a', '-c:a', 'aac')
    const config = aac.indexOf(
      Buffer.from([0x12, 0x08, 0x56, 0xe5, 0x00]),
      aac.indexOf('esds', 0, 'latin1'),
    )
    expect(config).toBeGreaterThan(0)
    const short = Buffer.from(aac)
    short[config + 1] = 0x0c
    expect(measuredM4a(await moovOf('config-960.m4a', short))).toBeNull()
    const core = Buffer.from(aac)
    core[config + 1] = 0x0a
    expect(measuredM4a(await moovOf('config-core.m4a', core))).toBeNull()
    const noLayout = Buffer.from(aac)
    noLayout[config + 1] = 0x00
    expect(measuredM4a(await moovOf('config-no-layout.m4a', noLayout))).toBeNull()
  })

  // After the plain config only ffmpeg's sync extension naming SBR with its flag off is known.
  // Another word, another object type in the extension or an extension cut before its flag says
  // nothing the parser can stand behind.
  it('leaves out an AAC file whose config goes on with anything but SBR switched off', async () => {
    const aac = encodeM4a('extension.m4a', '-c:a', 'aac')
    const config = aac.indexOf(
      Buffer.from([0x12, 0x08, 0x56, 0xe5, 0x00]),
      aac.indexOf('esds', 0, 'latin1'),
    )
    expect(config).toBeGreaterThan(0)
    const otherWord = Buffer.from(aac)
    otherWord[config + 2] = 0x57
    expect(measuredM4a(await moovOf('extension-word.m4a', otherWord))).toBeNull()
    // Object type 22 in the extension where ffmpeg writes 5: 01010110111 10110 0.
    const otherType = Buffer.from(aac)
    otherType[config + 3] = 0xf6
    expect(measuredM4a(await moovOf('extension-type.m4a', otherType))).toBeNull()
    // The descriptor's last length byte, four bytes instead of five, ends the config on the
    // extension's object type.
    expect(aac[config - 1]).toBe(5)
    const cut = Buffer.from(aac)
    cut[config - 1] = 4
    expect(measuredM4a(await moovOf('extension-cut.m4a', cut))).toBeNull()
  })

  // Surco draws above 48 kHz at 48 kHz, and AAC's last frame is 1024 samples of the file's rate:
  // the end of the timeline would be off by a few entries.
  it('leaves out an AAC file above 48 kHz', async () => {
    const aac = encodeM4a('aac-96k.m4a', '-c:a', 'aac', '-ar', '96000')
    expect(measuredM4a(await moovOf('aac-96k.m4a', aac))).toBeNull()
    const at48 = encodeM4a('aac-48k.m4a', '-c:a', 'aac', '-ar', '48000')
    expect(measuredM4a(await moovOf('aac-48k.m4a', at48))).toBe('aac')
  })
})
