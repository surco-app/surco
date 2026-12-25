import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import ffmpegStatic from 'ffmpeg-static'
import {
  Id3v2PrivateFrame,
  type Id3v2Tag,
  Id3v2UserTextInformationFrame,
  File as TagFile,
  TagTypes,
  type XiphComment,
} from 'node-taglib-sharp'
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false } }))

let traktorNmlPath = ''
// The path says WHERE the collection is; the toggle says whether to touch it. Both have
// to hold, so every case here that expects a patch sets both.
let syncTraktor = true
let syncEngineDj = false
let syncSerato = false
let syncVirtualdj = false
vi.mock('./settings', () => ({
  getSettings: () => ({ traktorNmlPath, syncTraktor, syncEngineDj, syncSerato, syncVirtualdj }),
}))

import type { TrackMetadata } from '../shared/types'
import { decodeBase91, encodeBase91 } from './base91'
import { convertAudio, toNmlLocation } from './ffmpeg'
import { beginNmlBatch, endNmlBatch } from './nmlBatch'
import { beginRekordboxBatch, endRekordboxBatch } from './rekordboxBatch'
import { readCueTree } from './tags'
import { buildTraktorTree, readTraktorCueStart, traktorCue } from './traktor4Fixture'

const FF = ffmpegStatic as unknown as string
const dir = mkdtempSync(join(tmpdir(), 'surco-cues-'))
const src = join(dir, 'in.aiff')
const XING_LEAD_MS = (2257 / 44100) * 1000

const meta: TrackMetadata = {
  title: 'Till I Come',
  artist: 'ATB',
  album: 'Movin Melodies',
  albumArtist: 'ATB',
  year: '1999',
  genre: 'Trance',
  grouping: '',
  comment: '',
  trackNumber: '2',
  discNumber: '',
  bpm: '138',
  key: '9A',
  publisher: 'Kontor',
  catalogNumber: 'KON-123',
  remixArtist: '',
}

// A raw ID3v2.3 tag carrying a single GEOB "TRAKTOR4" frame — exactly how Traktor
// stores its cue points/beatgrid on disk. Written as raw bytes (not via TagLib's
// UnknownFrame API, whose frames don't round-trip cleanly) so copyCueFrames clones
// the real on-disk shape a converted file would actually carry.
function id3WithCue(): Buffer {
  const frame = (id: string, data: Buffer) => {
    const head = Buffer.alloc(10)
    head.write(id, 0, 'latin1')
    head.writeUInt32BE(data.length, 4)
    return Buffer.concat([head, data])
  }
  const geob = frame(
    'GEOB',
    Buffer.concat([
      Buffer.from([0]),
      Buffer.from('application/octet-stream', 'latin1'),
      Buffer.from([0, 0]),
      Buffer.from('TRAKTOR4', 'latin1'),
      Buffer.from([0]),
      Buffer.from('TRAKTORCUEBLOB', 'latin1'),
    ]),
  )
  const syncsafe = (n: number) =>
    Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f])
  return Buffer.concat([Buffer.from('ID3'), Buffer.from([3, 0, 0]), syncsafe(geob.length), geob])
}

// Appends an AIFF 'ID3 ' chunk holding the raw cue tag, fixing up the FORM size.
function injectAiffCue(path: string): void {
  const base = readFileSync(path)
  const id3 = id3WithCue()
  const body = id3.length % 2 ? Buffer.concat([id3, Buffer.from([0])]) : id3
  const size = Buffer.alloc(4)
  size.writeUInt32BE(id3.length)
  const out = Buffer.concat([base, Buffer.from('ID3 '), size, body])
  out.writeUInt32BE(out.length - 8, 4)
  writeFileSync(path, out)
}

function hasCue(file: string): boolean {
  const f = TagFile.createFromPath(file)
  try {
    const tag = f.getTag(TagTypes.Id3v2, false) as Id3v2Tag | null
    return (tag?.frames ?? []).some((fr) => fr.frameId.toString() === 'GEOB')
  } finally {
    f.dispose()
  }
}

// The tree as Traktor actually stores it on an ID3 container: a PRIV frame owned
// "TRAKTOR4", raw binary. Deliberately not accepting a TXXX of the same name — that is
// exactly the shape the bug produced, and a test that took either would stay green.
function traktorPrivTree(file: string): Uint8Array | null {
  const f = TagFile.createFromPath(file)
  try {
    const tag = f.getTag(TagTypes.Id3v2, false) as Id3v2Tag | null
    const priv = (tag?.frames ?? []).find(
      (fr) => fr instanceof Id3v2PrivateFrame && fr.owner === 'TRAKTOR4',
    ) as Id3v2PrivateFrame | undefined
    return priv ? priv.privateData.toByteArray() : null
  } finally {
    f.dispose()
  }
}

function hasTraktorTxxx(file: string): boolean {
  const f = TagFile.createFromPath(file)
  try {
    const tag = f.getTag(TagTypes.Id3v2, false) as Id3v2Tag | null
    return (tag?.frames ?? []).some(
      (fr) => fr instanceof Id3v2UserTextInformationFrame && fr.description === 'TRAKTOR4',
    )
  } finally {
    f.dispose()
  }
}

function hasPopm(file: string): boolean {
  const f = TagFile.createFromPath(file)
  try {
    const tag = f.getTag(TagTypes.Id3v2, false) as Id3v2Tag | null
    return (tag?.frames ?? []).some((fr) => fr.frameId.toString() === 'POPM')
  } finally {
    f.dispose()
  }
}

const cover = join(dir, 'cover.jpg')

beforeAll(() => {
  // A real, decodable integer-PCM AIFF so convertAudio's probe/re-encode runs for
  // real, with a raw Traktor GEOB cue frame written into its ID3 chunk.
  execFileSync(FF, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', src])
  injectAiffCue(src)
  execFileSync(FF, [
    '-y',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=c=red:s=16x16:d=1',
    '-frames:v',
    '1',
    cover,
  ])
})

describe('convertAudio cue preservation', () => {
  // The reported bug: converting a cued track to another format is a plain
  // re-encode (no loudness pass), and ffmpeg rebuilds the tag dropping Traktor's
  // GEOB cue/beatgrid frame. The frame was only restored on the normalize path,
  // so a straight format change silently lost every cue.
  it('keeps the source GEOB cue frame when re-encoding to an ID3 target without normalizing', async () => {
    expect(hasCue(src)).toBe(true)
    const out = join(dir, 'out.mp3')
    await convertAudio(src, out, 'mp3', meta)
    expect(hasCue(out)).toBe(true)
  })

  // Regression guard for the directional calibration (10/09/2026). That calibration means
  // there is now ALWAYS a shift to apply on the MP3 routes, so every cue frame goes
  // through the re-anchoring parser — including one whose payload this build cannot read,
  // such as a blob written by another tool or a future Traktor. The parser's policy is to
  // drop what it cannot re-anchor rather than leave it pointing at wrong beats, which is
  // right for a trim (the audio really moved) but wrong here: nothing moved under these
  // cues, so dropping them turns a cosmetic marker correction into silent data loss.
  //
  // A frame Surco cannot re-anchor is copied across untouched instead, so the DJ keeps the
  // cues they had. This is exactly the v0.76 bug ("converting loses every cue") reached
  // through a new door, and it is the one thing the calibration must not resurrect.
  it('keeps a cue frame it cannot re-anchor instead of dropping it', async () => {
    const own = mkdtempSync(join(tmpdir(), 'surco-unreadable-'))
    const cued = join(own, 'in.aiff')
    execFileSync(FF, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', cued])
    injectAiffCue(cued)

    const out = join(own, 'out.mp3')
    await convertAudio(cued, out, 'mp3', meta)

    expect(hasCue(out)).toBe(true)
  })

  // A rated track exercises the encode path's TagLib pass (POPM has no ffmpeg
  // flag) on top of the cue carry-over — both must land in the output, whatever
  // shape the tag passes take.
  it('keeps both the cue frame and the rating when re-encoding a rated track', async () => {
    const out = join(dir, 'out-rated.mp3')
    await convertAudio(src, out, 'mp3', { ...meta, rating: '4' })
    expect(hasCue(out)).toBe(true)
    const f = TagFile.createFromPath(out)
    try {
      const tag = f.getTag(TagTypes.Id3v2, false) as Id3v2Tag | null
      const popm = (tag?.frames ?? []).filter((fr) => fr.frameId.toString() === 'POPM')
      expect(popm.length).toBeGreaterThan(0)
    } finally {
      f.dispose()
    }
  })

  // "Clear metadata" then convert: clearExtras forces the empty rating to wipe the
  // POPM the source carried, and now the Traktor cue blob too — "clear everything"
  // means everything, cues included.
  it('wipes the rating and the cue frame on a cleared convert', async () => {
    // A fresh cued source in its own dir: TagLib holds files open across a shared
    // temp dir, so this test mints its own to stay independent of the others.
    const own = mkdtempSync(join(tmpdir(), 'surco-clear-'))
    const cued = join(own, 'in.aiff')
    execFileSync(FF, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', cued])
    injectAiffCue(cued)

    // First give the source a real rating in an mp3, then clear-convert it.
    const rated = join(own, 'rated-src.mp3')
    await convertAudio(cued, rated, 'mp3', { ...meta, rating: '4' })
    expect(hasPopm(rated)).toBe(true)

    const out = join(own, 'out-cleared.mp3')
    await convertAudio(
      rated,
      out,
      'mp3',
      { ...meta, rating: '' },
      undefined, // coverPath
      undefined, // normalize
      true, // removeCover
      undefined, // quality
      undefined, // onChild
      undefined, // onTmp
      undefined, // finderCovers
      undefined, // declick
      undefined, // trim
      true, // clearExtras
    )

    expect(hasCue(out)).toBe(false)
    expect(hasPopm(out)).toBe(false)
  })

  // djotas's FLAC library, end to end: the TRAKTOR4 comment survives ffmpeg on its
  // own, so before this the cues came out the far side still measured from the
  // pre-trim start — every marker sitting late by the whole cut. Now the same
  // parser MP3 uses re-anchors them through the armoring, hotcues by the cut and
  // the grid marker by its phase.
  it('re-anchors the FLAC cue comment through a trimming convert', async () => {
    const own = mkdtempSync(join(tmpdir(), 'surco-flacconv-'))
    const cued = join(own, 'in.flac')
    const tree = buildTraktorTree([
      traktorCue('AutoGrid', 4, 143.38, 0),
      traktorCue('Drop', 0, 79672.64, 1),
    ])
    execFileSync(FF, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=4',
      '-metadata',
      `TRAKTOR4=${encodeBase91(tree)}`,
      cued,
    ])

    const out = join(own, 'out.flac')
    await convertAudio(
      cued,
      out,
      'flac',
      { ...meta, bpm: '138.30' },
      undefined, // coverPath
      undefined, // normalize
      false, // removeCover
      undefined, // quality
      undefined, // onChild
      undefined, // onTmp
      undefined, // finderCovers
      undefined, // declick
      { startSec: 1.3 }, // trim
    )

    const f = TagFile.createFromPath(out)
    const armored = (f.getTag(TagTypes.Xiph, false) as XiphComment | null)?.getField(
      'TRAKTOR4',
    )?.[0]
    f.dispose()
    expect(armored).toBeDefined()
    expect(readTraktorCueStart(decodeBase91(armored as string), 1)).toBeCloseTo(78372.64)
  })

  // The library move users actually make: an AIFF crate with cues converted to FLAC. The
  // output extension picks the cue path, so .flac routes to shiftFlacCues — which only
  // re-anchors a TRAKTOR4 comment that rode the encode by itself. Coming from AIFF the cues
  // were in an ID3 GEOB that ffmpeg does not translate into a Vorbis comment, so there is
  // nothing to shift and they are simply gone. Crossing tag families has to carry them over.
  it('carries the cues over when converting a cued AIFF to FLAC', async () => {
    const own = mkdtempSync(join(tmpdir(), 'surco-aiff2flac-'))
    const cued = join(own, 'in.aiff')
    execFileSync(FF, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', cued])
    injectAiffCue(cued)
    expect(hasCue(cued)).toBe(true)

    const out = join(own, 'out.flac')
    await convertAudio(cued, out, 'flac', meta)

    const f = TagFile.createFromPath(out)
    const armored = (f.getTag(TagTypes.Xiph, false) as XiphComment | null)?.getField(
      'TRAKTOR4',
    )?.[0]
    f.dispose()
    expect(armored).toBeDefined()
  })

  // The mirror of the AIFF→FLAC case, and the one djotas reported: a FLAC crate
  // converted to MP3/AIFF. The output extension is ID3, so it routes to copyCueFrames —
  // which reads ID3 frames off a FLAC source and finds none, leaving the destination with
  // whatever ffmpeg made of the Vorbis comment. ffmpeg maps an unknown comment to a TXXX
  // text frame, so the tree arrives armored as text under a description Traktor never
  // reads: the analyzer sees "Traktor data" while Traktor itself shows no cues at all.
  // Only a PRIV owned TRAKTOR4 counts as carried over.
  it('carries the cues over as a PRIV frame when converting a cued FLAC to MP3', async () => {
    const own = mkdtempSync(join(tmpdir(), 'surco-flac2mp3-'))
    const cued = join(own, 'in.flac')
    const tree = buildTraktorTree([
      traktorCue('AutoGrid', 4, 143.38, 0),
      traktorCue('Drop', 0, 79672.64, 1),
    ])
    execFileSync(FF, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=4',
      '-metadata',
      `TRAKTOR4=${encodeBase91(tree)}`,
      cued,
    ])

    const out = join(own, 'out.mp3')
    await convertAudio(cued, out, 'mp3', meta)

    expect(traktorPrivTree(out)).not.toBeNull()
    expect(readTraktorCueStart(traktorPrivTree(out) as Uint8Array, 1)).toBeCloseTo(
      79672.64 + XING_LEAD_MS,
    )
    // The TXXX ffmpeg wrote is the wrong alphabet for Traktor; carrying the tree over
    // must replace it, not sit alongside it as a second copy that tools disagree about.
    expect(hasTraktorTxxx(out)).toBe(false)
  })

  // The rated variant of the case above. A rating routes the conversion through the
  // writeTags branch instead (ffmpeg.ts), which folds the carry-over in through cueSource —
  // and that read half only knows ID3 frames. So a FLAC that is both cued and rated took a
  // different path to the same loss, which the unrated test alone would not catch.
  it('carries the cues over as a PRIV frame from a rated FLAC to MP3', async () => {
    const own = mkdtempSync(join(tmpdir(), 'surco-flac2mp3rated-'))
    const cued = join(own, 'in.flac')
    const tree = buildTraktorTree([traktorCue('Drop', 0, 79672.64, 1)])
    execFileSync(FF, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=4',
      '-metadata',
      `TRAKTOR4=${encodeBase91(tree)}`,
      cued,
    ])

    const out = join(own, 'out.mp3')
    await convertAudio(cued, out, 'mp3', { ...meta, rating: '5' })

    expect(hasPopm(out)).toBe(true)
    expect(traktorPrivTree(out)).not.toBeNull()
    expect(hasTraktorTxxx(out)).toBe(false)
  })

  // AIFF is the other half of the report: it shares the ID3 route with MP3 but reaches it
  // through a different container, and the AIFF in the user's own diff was the one showing
  // the TXXX. Cheap to pin, and it fails independently if the route ever narrows to .mp3.
  it('carries the cues over as a PRIV frame when converting a cued FLAC to AIFF', async () => {
    const own = mkdtempSync(join(tmpdir(), 'surco-flac2aiff-'))
    const cued = join(own, 'in.flac')
    const tree = buildTraktorTree([traktorCue('Drop', 0, 79672.64, 1)])
    execFileSync(FF, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=4',
      '-metadata',
      `TRAKTOR4=${encodeBase91(tree)}`,
      cued,
    ])

    const out = join(own, 'out.aiff')
    await convertAudio(cued, out, 'aiff', meta)

    expect(traktorPrivTree(out)).not.toBeNull()
    expect(hasTraktorTxxx(out)).toBe(false)
  })

  // A trim moves the audio under the stored positions, and this route re-anchors through
  // the same parser the others use. Without this the shift argument could be dropped
  // entirely and every other test here would stay green — the cues would just silently
  // point at the wrong beats, which is the failure mode hardest to notice by ear.
  it('re-anchors the cues through a trimming FLAC to MP3 convert', async () => {
    const own = mkdtempSync(join(tmpdir(), 'surco-flac2mp3trim-'))
    const cued = join(own, 'in.flac')
    const tree = buildTraktorTree([
      traktorCue('AutoGrid', 4, 143.38, 0),
      traktorCue('Drop', 0, 79672.64, 1),
    ])
    execFileSync(FF, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=4',
      '-metadata',
      `TRAKTOR4=${encodeBase91(tree)}`,
      cued,
    ])

    const out = join(own, 'out.mp3')
    await convertAudio(
      cued,
      out,
      'mp3',
      { ...meta, bpm: '138.30' },
      undefined, // coverPath
      undefined, // normalize
      false, // removeCover
      undefined, // quality
      undefined, // onChild
      undefined, // onTmp
      undefined, // finderCovers
      undefined, // declick
      { startSec: 1.3 }, // trim
    )

    const tree2 = traktorPrivTree(out)
    expect(tree2).not.toBeNull()
    expect(readTraktorCueStart(tree2 as Uint8Array, 1)).toBeCloseTo(78372.64 + XING_LEAD_MS)
  })

  // The re-encode path folds the cue carry-over into the same writeTags call as the
  // rating (cueSource: input, see ffmpeg.ts), so a clearExtras re-encode must not let
  // that carry-over reinject the very cues clearExtras just wiped — converting a cued
  // AIFF to a different ID3 format (forcing the encode path, not the in-place stream
  // copy) with clearExtras must drop the cue for good.
  it('does not reinject the source cue frame on a cleared re-encode to a different format', async () => {
    expect(hasCue(src)).toBe(true)
    const out = join(dir, 'out-cleared-reencode.mp3')
    await convertAudio(
      src,
      out,
      'mp3',
      meta,
      undefined, // coverPath
      undefined, // normalize
      false, // removeCover
      undefined, // quality
      undefined, // onChild
      undefined, // onTmp
      undefined, // finderCovers
      undefined, // declick
      undefined, // trim
      true, // clearExtras
    )
    expect(hasCue(out)).toBe(false)
  })

  // The clearExtras counterpart for a FLAC source: "clear metadata" must win over the
  // FLAC→ID3 carry-over exactly as it already does over the ID3→ID3 one. Without the
  // guard the re-armoring runs after the wipe and puts the cues back — a clear that
  // silently keeps the cues is worse than no clear at all.
  it('does not re-armor the FLAC cues on a cleared convert to MP3', async () => {
    const own = mkdtempSync(join(tmpdir(), 'surco-flac2mp3clear-'))
    const cued = join(own, 'in.flac')
    const tree = buildTraktorTree([traktorCue('Drop', 0, 79672.64, 1)])
    execFileSync(FF, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=4',
      '-metadata',
      `TRAKTOR4=${encodeBase91(tree)}`,
      cued,
    ])

    const out = join(own, 'out.mp3')
    await convertAudio(
      cued,
      out,
      'mp3',
      meta,
      undefined, // coverPath
      undefined, // normalize
      false, // removeCover
      undefined, // quality
      undefined, // onChild
      undefined, // onTmp
      undefined, // finderCovers
      undefined, // declick
      undefined, // trim
      true, // clearExtras
    )

    expect(traktorPrivTree(out)).toBeNull()
    expect(hasTraktorTxxx(out)).toBe(false)
  })

  // The other crossing: an AIFF crate moving to FLAC re-armors its ID3 cues into a Vorbis
  // comment, and "clear metadata" has to win over that carry-over too.
  it('does not re-armor the ID3 cues on a cleared convert to FLAC', async () => {
    const own = mkdtempSync(join(tmpdir(), 'surco-aiff2flacclear-'))
    const cued = join(own, 'in.aiff')
    execFileSync(FF, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', cued])
    injectAiffCue(cued)
    expect(hasCue(cued)).toBe(true)

    const out = join(own, 'out.flac')
    await convertAudio(
      cued,
      out,
      'flac',
      meta,
      undefined, // coverPath
      undefined, // normalize
      false, // removeCover
      undefined, // quality
      undefined, // onChild
      undefined, // onTmp
      undefined, // finderCovers
      undefined, // declick
      undefined, // trim
      true, // clearExtras
    )

    expect(readCueTree(out)).toBeNull()
  })

  // El NML se actualiza con lo que la conversión dejó en el fichero de salida, así
  // que el patch se registra después de escribir los cues, no antes. Sin ruta de
  // colección configurada no se registra nada: la feature está apagada.
  it('records a collection patch for a converted track when a collection is configured', async () => {
    traktorNmlPath = '/Users/dj/collection.nml'
    beginNmlBatch()
    const out = join(dir, 'out-nml.flac')
    await convertAudio(src, out, 'flac', { ...meta, bpm: '138.30' })

    const patches = endNmlBatch()

    expect(patches).toHaveLength(1)
    expect(patches[0].file).toBe('in.aiff')
    expect(patches[0].newFile).toBe('out-nml.flac')
    expect(patches[0].bpm).toBeCloseTo(138.3)
    expect(patches[0].cueTree).toBeDefined()
  })

  it('carries the title, artist, album and genre a conversion changed, from what the file said before, so Traktor shows the new names', async () => {
    traktorNmlPath = '/Users/dj/collection.nml'
    const tagged = join(dir, 'tagged.aiff')
    execFileSync(FF, [
      '-y',
      '-loglevel',
      'error',
      '-i',
      src,
      '-c',
      'copy',
      '-write_id3v2',
      '1',
      '-metadata',
      'title=Old Title',
      '-metadata',
      'artist=ATB',
      '-metadata',
      'album=Old Album',
      '-metadata',
      'genre=Trance',
      tagged,
    ])
    beginNmlBatch()
    await convertAudio(tagged, join(dir, 'tagged-out.flac'), 'flac', meta)

    expect(endNmlBatch()[0].tags).toEqual({
      title: { from: 'Old Title', to: 'Till I Come' },
      album: { from: 'Old Album', to: 'Movin Melodies' },
    })
  })

  // The 23/11 replacement test: an artist typed in Surco reached neither Serato nor VirtualDJ,
  // whose sync reads the names with the move, because the names were only read for Traktor
  // and Engine DJ.
  it.each([
    ['Serato', () => (syncSerato = true)],
    ['VirtualDJ', () => (syncVirtualdj = true)],
  ])('hands %s the names a conversion changed with the move', async (_, sync) => {
    traktorNmlPath = ''
    syncTraktor = false
    sync()
    const tagged = join(dir, 'program-tagged.aiff')
    execFileSync(FF, [
      '-y',
      '-loglevel',
      'error',
      '-i',
      src,
      '-c',
      'copy',
      '-write_id3v2',
      '1',
      '-metadata',
      'title=Old Title',
      '-metadata',
      'artist=ATB',
      '-metadata',
      'album=Movin Melodies',
      '-metadata',
      'genre=Trance',
      tagged,
    ])
    beginRekordboxBatch()
    try {
      await convertAudio(tagged, join(dir, 'program-out.flac'), 'flac', meta)
    } finally {
      syncSerato = false
      syncVirtualdj = false
      syncTraktor = true
    }

    expect(endRekordboxBatch()[0].names).toEqual({
      title: { from: 'Old Title', to: 'Till I Come' },
    })
  })

  it('hands Engine DJ the names a conversion changed with the move, from what the file said before', async () => {
    traktorNmlPath = ''
    syncEngineDj = true
    const tagged = join(dir, 'engine-tagged.aiff')
    execFileSync(FF, [
      '-y',
      '-loglevel',
      'error',
      '-i',
      src,
      '-c',
      'copy',
      '-write_id3v2',
      '1',
      '-metadata',
      'title=Old Title',
      '-metadata',
      'artist=ATB',
      '-metadata',
      'album=Movin Melodies',
      '-metadata',
      'genre=Trance',
      tagged,
    ])
    beginRekordboxBatch()
    try {
      await convertAudio(tagged, join(dir, 'engine-out.flac'), 'flac', meta)
    } finally {
      syncEngineDj = false
    }

    expect(endRekordboxBatch()[0].names).toEqual({
      title: { from: 'Old Title', to: 'Till I Come' },
    })
  })

  // Engine DJ keeps the stars only in its row: a rating written to the file alone left
  // Engine, and Surco's list of it, on the old stars. Only stars the save changed travel,
  // so a save of something else never rewrites what the DJ rated in Engine meanwhile.
  describe('the stars a conversion changed, for Engine DJ', () => {
    const rated = join(dir, 'engine-rated.mp3')
    beforeAll(async () => {
      await convertAudio(src, rated, 'mp3', { ...meta, rating: '3' })
    })

    async function starsHanded(
      rating: string,
      out: string,
      clearExtras?: boolean,
    ): Promise<number | undefined> {
      traktorNmlPath = ''
      syncEngineDj = true
      beginRekordboxBatch()
      try {
        await convertAudio(
          rated,
          join(dir, out),
          'mp3',
          { ...meta, rating },
          undefined, // coverPath
          undefined, // normalize
          undefined, // removeCover
          undefined, // quality
          undefined, // onChild
          undefined, // onTmp
          undefined, // finderCovers
          undefined, // declick
          undefined, // trim
          clearExtras,
        )
      } finally {
        syncEngineDj = false
      }
      return endRekordboxBatch()[0].engineRating
    }

    it('hands Engine DJ the new stars on its own 0 to 100 scale', async () => {
      expect(await starsHanded('5', 'engine-stars-set.mp3')).toBe(100)
    })

    it('hands Engine DJ zero when the DJ took the stars off', async () => {
      expect(await starsHanded('', 'engine-stars-off.mp3')).toBe(0)
    })

    it('hands Engine DJ zero when the metadata was cleared', async () => {
      expect(await starsHanded('', 'engine-stars-cleared.mp3', true)).toBe(0)
    })

    it('hands Engine DJ nothing when the stars are the ones the file had', async () => {
      expect(await starsHanded('3', 'engine-stars-same.mp3')).toBeUndefined()
    })
  })

  it('carries no names when the conversion left them as the file had them', async () => {
    traktorNmlPath = '/Users/dj/collection.nml'
    const same = join(dir, 'same.aiff')
    execFileSync(FF, [
      '-y',
      '-loglevel',
      'error',
      '-i',
      src,
      '-c',
      'copy',
      '-write_id3v2',
      '1',
      '-metadata',
      'title=Till I Come',
      '-metadata',
      'artist=ATB',
      '-metadata',
      'album=Movin Melodies',
      '-metadata',
      'genre=Trance',
      same,
    ])
    beginNmlBatch()
    await convertAudio(same, join(dir, 'same-out.flac'), 'flac', meta)

    expect(endNmlBatch()[0].tags).toBeUndefined()
  })

  // meta.bpm es un string: una pista sin BPM tiene que llegar como undefined, nunca
  // como NaN. Un NaN parece un valor y se cuela hasta el filtro de cuesToXml, donde
  // descarta el ancla de rejilla sin decir nada — el fallo silencioso que esta guarda
  // existe para evitar.
  it('leaves the bpm undefined when the track has none', async () => {
    traktorNmlPath = '/Users/dj/collection.nml'
    beginNmlBatch()
    await convertAudio(src, join(dir, 'out-nobpm.flac'), 'flac', { ...meta, bpm: '' })

    expect(endNmlBatch()[0].bpm).toBeUndefined()
  })

  // Con la ruta vacía (por defecto) no se toca nada: ni lecturas de disco extra ni
  // patches acumulados que nadie va a volcar.
  it('records nothing when no collection path is configured', async () => {
    traktorNmlPath = ''
    beginNmlBatch()
    await convertAudio(src, join(dir, 'out-off.flac'), 'flac', meta)

    expect(endNmlBatch()).toEqual([])
  })

  // Vaciar la ruta era lo único que apagaba la sincronización: un efecto invisible que
  // nadie adivina. Ahora manda el interruptor, y con él apagado la ruta sigue ahí sin que
  // se toque la colección — ni se acumulen patches que nadie va a volcar.
  it('records nothing when the collection path is set but the toggle is off', async () => {
    traktorNmlPath = '/Users/dj/collection.nml'
    syncTraktor = false
    beginNmlBatch()
    await convertAudio(src, join(dir, 'out-toggle-off.flac'), 'flac', meta)

    expect(endNmlBatch()).toEqual([])
    syncTraktor = true
  })

  // Hallazgo crítico 1: el caso por defecto (overwriteOriginal: false) manda la
  // salida a outputDir, una carpeta distinta de la del origen. volume/dir salen
  // del INPUT; newFile, del basename del OUTPUT — si newFile se escribiera igual
  // aquí, la ENTRY quedaría repuntada a un FICHERO QUE NO EXISTE en la carpeta del
  // origen (mismo volume/dir, nombre del output) y Traktor la marcaría perdida,
  // con su historial de playlists y reproducciones. Cuando el output cae en otra
  // carpeta, newFile debe quedar undefined: sólo los cues se actualizan in place,
  // sobre la ENTRY que sigue apuntando al fichero que de verdad está ahí.
  it('does not repoint the entry when the output lands in a different directory than the input', async () => {
    traktorNmlPath = '/Users/dj/collection.nml'
    beginNmlBatch()
    const otherDir = mkdtempSync(join(tmpdir(), 'surco-cues-outdir-'))
    const out = join(otherDir, 'out-elsewhere.flac')
    await convertAudio(src, out, 'flac', { ...meta, bpm: '138.30' })

    const patches = endNmlBatch()

    expect(patches).toHaveLength(1)
    expect(patches[0].file).toBe('in.aiff')
    expect(patches[0].newFile).toBeUndefined()
    expect(patches[0].cueTree).toBeDefined()
  })

  // Hallazgo importante 3: clearCoverArt existe en NmlPatch y está probado a nivel
  // de applyPatches, pero nada en producción lo fijaba nunca — la mitad del
  // problema que motiva la feature (Traktor sigue mostrando la carátula vieja
  // cacheada por COVERARTID) seguía sin arreglarse. Cuando la conversión escribió
  // una carátula nueva en el fichero (coverPath presente y removeCover no activo,
  // la misma señal que ya usa embedCover/finderCovers arriba), el patch debe pedir
  // que Traktor la relea en vez de servir la que tiene en caché.
  it('sets clearCoverArt on the patch when the conversion wrote artwork', async () => {
    traktorNmlPath = '/Users/dj/collection.nml'
    beginNmlBatch()
    const out = join(dir, 'out-cover.flac')
    await convertAudio(src, out, 'flac', meta, cover)

    const patches = endNmlBatch()

    expect(patches).toHaveLength(1)
    expect(patches[0].refreshCoverArt).toBe(true)
  })

  // Reportado el 06/09/2026 y reproducido en cinco equipos: Traktor seguía mostrando
  // la carátula vieja tras convertir. La condición anterior (coverPath presente) sólo
  // cubría al usuario que aplica arte NUEVO; una conversión que ARRASTRA la carátula
  // del origen (-map 0:v?) escribe igualmente un fichero nuevo, y la miniatura que
  // Traktor tiene cacheada bajo el COVERARTID sigue siendo la del fichero viejo. La
  // conversión sí cambió el arte de sitio, así que la caché hay que invalidarla igual.
  it('sets clearCoverArt when the conversion carried the artwork over', async () => {
    traktorNmlPath = '/Users/dj/collection.nml'
    beginNmlBatch()
    const out = join(dir, 'out-nocover.flac')
    await convertAudio(src, out, 'flac', meta)

    const patches = endNmlBatch()

    expect(patches[0].refreshCoverArt).toBe(true)
  })

  // La otra cara: si se pidió BORRAR la carátula, el fichero sale sin arte y no hay
  // nada que Traktor deba releer. Limpiar el COVERARTID entonces sólo le costaría un
  // re-análisis para acabar sin miniatura igual.
  it('does not set clearCoverArt when the conversion removed the artwork', async () => {
    traktorNmlPath = '/Users/dj/collection.nml'
    beginNmlBatch()
    const out = join(dir, 'out-removed.flac')
    await convertAudio(src, out, 'flac', meta, undefined, undefined, true)

    const patches = endNmlBatch()

    expect(patches[0].refreshCoverArt).toBeFalsy()
  })
})

describe('toNmlLocation', () => {
  // Traktor no guarda la ruta del sistema: parte el volumen, la carpeta en su
  // sintaxis /: y el fichero. Una traducción mal hecha no falla — no casa ninguna
  // ENTRY, que es el fallo silencioso que más cuesta diagnosticar.
  it('splits a volume path into the collection s own shape', () => {
    expect(toNmlLocation('/Volumes/Musica_Sono/MUSICA/track.aiff')).toEqual({
      volume: 'Musica_Sono',
      dir: '/:MUSICA/:',
      file: 'track.aiff',
    })
  })

  it('keeps nested folders in order', () => {
    expect(toNmlLocation('/Volumes/X/A/B/t.mp3').dir).toBe('/:A/:B/:')
  })
})

// The first 1200 bytes of the "BeatGrid" GEOB out of the file djotas sent, gzipped: a
// Mixed In Key object whose body starts as base64 JSON and then runs on into raw bytes
// that are not part of it. Kept verbatim rather than hand-rolled because three synthetic
// approximations of it all converted cleanly — what breaks TagLib is the exact shape of
// this object, not "a foreign GEOB" in the abstract.
const MIK_BEATGRID_GZIP =
  'H4sIAAAAAAAC/y2T3Y6bMBSEc83LlB8j9ZbGKPWKYyuKSUvvsmTFYtLdVQky9tN3TsIFQuus53xnZthdvr5uY3+5j58f39z8+bHb/Xi73A//xuvuLbzE1+Icurwdzfhyv/x+v/053JZLfi7V6Mfr4XzvD99H4+qU9sKTrFIdyZNTqXZVqfd+7H6tH8lr8fJ1PbzflftcCRe7v+f3608azW32jRtyspMw9iggsGpJhZGtaGS9kJu8tm2pZY/3kCYku8Kc/Nq4fjW2DriEy3VGsc8weaZRQKDPjZ1SbeuCHKVadmUj1aJtn5PrIHYMCZQjWcop+Ni4yms5RIhFYho3BG27mYJIKVJKckpZiKLKyLZ8LrSrSx0nENkj9laB5DE28rghHzEFXlhQyinq4NONGA+VIEshJEAz69OTOOF/xN4F1gk6qrSR7YbclliPqbyxXYB/+UaM9SnXbshgC8jUrEcBokhYBVNtD+wqgmRtZLcY2WF6B7Fjgd+ZuoSXReNUSbLFHWKAzDC17edEBwGaacX+8AVvBx/kkDdyWLB2oV0PMfjgJghMhT550bgW5yqFGO6p3MheJJyMOXE/EDHIELOgOKArPcimBZGDeSh5iObfLNYZfblVA0SK7xUQGjJMWVE27F5luMBeZTAQD5Kx1aJBBBqIdUj4UYEMXUJlagzsUA2VwaMOEeLyHmInge7A2Ii/0Q1En7OZeBZutJFVyfEbrEOxChALjUNVIhUJ1HCBI8XEEWLj1g05BeLmujY3PCRsxBbnnFZsuRZ8zh57jp9dh2mt1xDS+2cvIIwO4Y3UeHWcP2nZqzgwMYo5gbZ90MIjkNhOGMklUwVwsw0Xu9cwk9j8laejfA9aCGDYhC0IXeoh1i3Js8nYHQ3XVkVOAmL5s8kVOlTjjL0ZxEMsbMSSq1KjmAgmtjM+kX5rMiah3TAzcDoQE88m9/j6a88N5yEcitk/vj2UePJcTKSaJ1qq+T+6Ol0isAQAAA=='

function mikBeatgridFrame(): Buffer {
  const body = gunzipSync(Buffer.from(MIK_BEATGRID_GZIP, 'base64'))
  const head = Buffer.alloc(10)
  head.write('GEOB', 0, 'latin1')
  head.writeUInt32BE(body.length, 4)
  return Buffer.concat([head, body])
}

function mp3WithMikBeatgrid(dir: string): string {
  const path = join(dir, 'mik.mp3')
  execFileSync(FF, [
    '-v',
    'quiet',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=1',
    '-y',
    path,
  ])
  const frame = mikBeatgridFrame()
  const syncsafe = (n: number) =>
    Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f])
  const tag = Buffer.concat([
    Buffer.from('ID3'),
    Buffer.from([4, 0, 0]),
    syncsafe(frame.length),
    frame,
  ])
  writeFileSync(path, Buffer.concat([tag, readFileSync(path)]))
  return path
}

// djotas, 27/08: "Argument out of range: index must be less than -1 / ESTO AL CONVERTIR DE
// MP3 A AIF / NO LO CONVIERTE". The message comes from TagLib, not from the audio: saving
// an ID3 tag renders every frame, and rendering a GEOB goes through the attachment parser,
// which reads its encoding byte off an empty ByteVector and throws. WAV already filters
// these out before writing (isRiffSafeCue) — but the filter was gated on RIFF_HOSTED, which
// holds only .wav, so an AIFF target wrote them unfiltered and the whole conversion died.
// The file was already encoded by then: the cue carry-over took a finished conversion down
// with it, which is why he saw no output at all.
describe('a foreign GEOB does not take an AIFF conversion down', () => {
  it('converts an mp3 carrying a Mixed In Key BeatGrid object to aiff', async () => {
    const own = mkdtempSync(join(tmpdir(), 'surco-mik-aiff-'))
    const src = mp3WithMikBeatgrid(own)

    const out = join(own, 'out.aiff')
    await convertAudio(src, out, 'aiff', { ...meta, rating: '5' })

    expect(existsSync(out)).toBe(true)
  })

  // The WAV path this mirrors, kept alongside so a change to either filter shows up here.
  it('still converts the same file to wav', async () => {
    const own = mkdtempSync(join(tmpdir(), 'surco-mik-wav-'))
    const src = mp3WithMikBeatgrid(own)

    const out = join(own, 'out.wav')
    await convertAudio(src, out, 'wav', { ...meta, rating: '5' })

    expect(existsSync(out)).toBe(true)
  })
})

// WAV never reached a cue branch. convertAudio's cascade sends it to its own writeTags
// pass (the one that fixes RIFF/iTunes tags) and that pass ran without a cueSource, so
// no carry-over happened; ID3_IN_PLACE covers only .mp3/.aiff and the FLAC arm is an
// else. A DJ converting a cued crate to WAV got "converted" and a file with no beatgrid
// — the loss Traktor shows as a track with no grid at all.
describe('cues survive a conversion to WAV', () => {
  it('carries the Traktor cue tree over to wav', async () => {
    const own = mkdtempSync(join(tmpdir(), 'surco-cue-wav-'))
    const cued = join(own, 'in.aiff')
    execFileSync(FF, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', cued])
    injectAiffCue(cued)
    expect(readCueTree(cued)).not.toBeNull()

    const out = join(own, 'out.wav')
    await convertAudio(cued, out, 'wav', meta)

    expect(readCueTree(out)).not.toBeNull()
  })

  // ALAC is the deliberate exception, pinned here so the asymmetry is a decision on
  // record rather than a gap someone "fixes" later. Traktor's tree is an ID3 structure
  // and an MP4 has no ID3 to put it in — writeTags returns at its iTunes-atom branch
  // precisely because forcing one in would corrupt the file. Armoring the tree into a
  // freeform atom (the trick FLAC uses) would write bytes no program reads back, since
  // Traktor does not read ALAC at all: it is offered for Apple Music, not for DJing.
  // What must hold is that the conversion still succeeds and stays a valid MP4.
  it('leaves an alac conversion without cues, and still valid', async () => {
    const own = mkdtempSync(join(tmpdir(), 'surco-cue-alac-'))
    const cued = join(own, 'in.aiff')
    execFileSync(FF, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', cued])
    injectAiffCue(cued)

    const out = join(own, 'out.m4a')
    await convertAudio(cued, out, 'alac', meta)

    expect(readCueTree(out)).toBeNull()
    // The tags the container CAN hold still land, so "no cues" never means "no pass".
    const f = TagFile.createFromPath(out)
    try {
      expect(f.tag.title).toBe(meta.title)
    } finally {
      f.dispose()
    }
  })
})
