import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import log from 'electron-log/main'
import ffmpegStatic from 'ffmpeg-static'
import {
  type Id3v2Tag,
  Id3v2UserTextInformationFrame,
  File as TagFile,
  TagTypes,
} from 'node-taglib-sharp'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('./settings', () => ({ getSettings: () => ({ traktorNmlPath: '' }) }))

import type { TrackMetadata } from '../shared/types'
import {
  buildSpectrum,
  cacheableSpectrum,
  convertArgs,
  convertTmpPath,
  coverArgs,
  coverFilter,
  foreignTagsFromFfmetadata,
  formatMatchesInput,
  parseAstats,
  parseLoudness,
  planConversion,
  previewWavArgs,
  propertiesFromProbe,
  readMeta,
  readMetaLight,
  readTags,
  SPECTRUM_TOP_HZ,
  settleQuality,
  spectrogramFilter,
  spectrogramTopHz,
  stripPictureArgs,
  tagsFromProbe,
} from './ffmpeg'

const meta: TrackMetadata = {
  title: 'Till I Come',
  artist: 'ATB',
  album: '',
  albumArtist: 'ATB',
  year: '',
  genre: '',
  grouping: '',
  comment: '',
  trackNumber: '',
  discNumber: '',
  bpm: '',
  key: '',
  publisher: '',
  catalogNumber: '',
  remixArtist: '',
}

describe('convertTmpPath', () => {
  // Bulk conversions run several jobs in parallel; two tracks resolving to the same
  // output name must never share a temp file, or their ffmpeg processes interleave
  // writes into one path and a corrupted file lands as a "successful" conversion.
  it('gives every call its own temp path for the same output', () => {
    expect(convertTmpPath('/out/song.aiff', '.aiff')).not.toBe(
      convertTmpPath('/out/song.aiff', '.aiff'),
    )
  })

  // The rename over the final output is only atomic within one volume, and ffmpeg
  // picks its muxer from the target's extension — so the temp must stay in the
  // output's own directory and keep the real extension last. Dot-prefixed so
  // Finder, Surco's own folder watcher and any other app watching the output
  // folder (rekordbox auto-import) never see the half-written file at all.
  it('stays beside the output, hidden, and keeps the extension last', () => {
    const tmp = convertTmpPath('/out/song.aiff', '.aiff')
    expect(tmp).toMatch(/^\/out\/\.song\.tmp-[0-9a-f]+\.aiff$/)
  })

  it('matches the extension case-insensitively, like planConversion input handling', () => {
    expect(convertTmpPath('/out/song.AIFF', '.aiff')).toMatch(/\.AIFF$/i)
    expect(convertTmpPath('/out/song.AIFF', '.aiff')).toContain('.tmp-')
  })
})

describe('convertArgs', () => {
  it('writes to the given (temp) target, not straight to the final output', () => {
    // we always render to a temp file and rename it over the destination, so
    // re-processing an AIFF in place can never read and write the same path
    const args = convertArgs('/in.wav', '/out.tmp.aiff', { codec: 'pcm_s24be' }, meta)
    expect(args[args.length - 1]).toBe('/out.tmp.aiff')
    expect(args).toContain('/in.wav')
  })

  it('passes through a stream-copy codec so an AIFF input is not re-encoded', () => {
    const args = convertArgs('/in.aiff', '/out.tmp.aiff', { codec: 'copy' }, meta)
    const i = args.indexOf('-c:a')
    expect(args[i + 1]).toBe('copy')
  })

  it('writes each field trimmed, so a stray space in the editor never lands in the file', () => {
    const args = convertArgs(
      '/in.wav',
      '/o.aiff',
      { codec: 'pcm_s16be' },
      { ...meta, title: '  Padded  ' },
    )
    expect(args).toContain('title=Padded')
  })

  it('drops a NUL from any field or custom field, which Node refuses in a spawn argument and would fail the whole conversion', () => {
    const args = convertArgs(
      '/in.wav',
      '/o.aiff',
      { codec: 'pcm_s16be' },
      { ...meta, albumArtist: 'Tina Cousins\0', custom: { MOOD: 'Dark\0' } },
    )
    expect(args.filter((a) => a.includes('\0'))).toEqual([])
    expect(args).toContain('album_artist=Tina Cousins')
    expect(args).toContain('MOOD=Dark')
  })

  it('inserts the normalization audio filter before the codec, ahead of -c:a', () => {
    const args = convertArgs(
      '/in.wav',
      '/o.aiff',
      { codec: 'pcm_s16be' },
      meta,
      undefined,
      'volume=3dB',
    )
    const af = args.indexOf('-af')
    expect(af).toBeGreaterThan(-1)
    expect(args[af + 1]).toBe('volume=3dB')
    // the filter must apply before the audio codec is selected
    expect(af).toBeLessThan(args.indexOf('-c:a'))
  })

  it('omits -af entirely when no filter is given, leaving a plain conversion', () => {
    expect(convertArgs('/in.wav', '/o.aiff', { codec: 'pcm_s16be' }, meta)).not.toContain('-af')
  })

  it('maps a provided cover as attached art, from its own input', () => {
    const withCover = convertArgs('/in.wav', '/o.aiff', { codec: 'pcm_s16be' }, meta, '/cover.jpg')
    expect(withCover).toContain('/cover.jpg')
    expect(withCover).toContain('attached_pic')
    expect(withCover).toContain('1:v')
  })

  // With no cover to apply, the source's own picture is carried across instead of
  // dropped: a conversion whose only job was fixing a title used to strip the artwork
  // the file already had. `?` keeps it optional so a picture-less source still converts.
  it('carries the source picture across when no cover is applied', () => {
    const args = convertArgs('/in.flac', '/o.aiff', { codec: 'pcm_s16be' }, meta)
    expect(args).toContain('0:v?')
    expect(args).toContain('attached_pic')
  })

  // Removal has to beat the carry-over, or the "remove artwork" button would do nothing
  // on any re-encode.
  it('drops the source picture when removal is requested', () => {
    const args = convertArgs(
      '/in.flac',
      '/o.aiff',
      { codec: 'pcm_s16be' },
      meta,
      undefined,
      undefined,
      undefined,
      undefined,
      true,
    )
    expect(args).not.toContain('0:v?')
    expect(args).not.toContain('attached_pic')
  })

  it('never embeds the cover into a WAV target, whose single-stream RIFF container makes ffmpeg abort with "WAVE files have exactly one stream" — the art reaches Apple Music via AppleScript instead', () => {
    const args = convertArgs('/in.flac', '/out.tmp.wav', { codec: 'pcm_s24le' }, meta, '/cover.jpg')
    expect(args).not.toContain('attached_pic')
    expect(args).not.toContain('/cover.jpg')
    expect(args).not.toContain('1:v')
  })

  it('writes the advanced tags to the ID3 frames the DJ tools and Music read', () => {
    // verified against ffmpeg: these keys land in real TBPM/TKEY/TPUB/TPOS/TPE4
    // frames and the de-facto TXXX:CATALOGNUMBER, all re-readable by ffprobe
    const args = convertArgs(
      '/in.wav',
      '/o.mp3',
      { codec: 'pcm_s16be' },
      {
        ...meta,
        bpm: '128',
        key: '8A',
        publisher: 'Kontor',
        catalogNumber: 'KON123',
        discNumber: '2',
        remixArtist: 'Airscape',
        composer: 'André Tanneberger',
        isrc: 'DEA449900124',
        mixName: 'Club Mix',
        originalYear: '1998',
      },
    )
    expect(args).toContain('TBPM=128')
    expect(args).toContain('TKEY=8A')
    expect(args).toContain('publisher=Kontor')
    expect(args).toContain('CATALOGNUMBER=KON123')
    expect(args).toContain('disc=2')
    expect(args).toContain('TPE4=Airscape')
    expect(args).toContain('composer=André Tanneberger')
    expect(args).toContain('TSRC=DEA449900124')
    expect(args).toContain('TIT3=Club Mix')
    // TORY, not TDOR: the conversion pins ID3v2.3, where TDOR does not exist
    expect(args).toContain('TORY=1998')
  })

  it('writes the compilation flag ffmpeg maps to the TCMP frame iTunes reads', () => {
    const id3 = convertArgs(
      '/in.wav',
      '/o.mp3',
      { codec: 'pcm_s16be' },
      { ...meta, compilation: '1' },
    )
    expect(id3).toContain('compilation=1')
    const flac = convertArgs('/in.wav', '/o.flac', { codec: 'flac' }, { ...meta, compilation: '1' })
    expect(flac).toContain('COMPILATION=1')
  })

  it('writes the Vorbis comment names into a FLAC target, where the ID3 frame ids would be opaque', () => {
    // verified against ffmpeg: the FLAC muxer has no ID3 mapping and writes the
    // keys verbatim, so TKEY/TBPM/TPE4 would land as comments Traktor and Mixed
    // In Key never look for — they read INITIALKEY/BPM/REMIXER in FLAC
    const args = convertArgs(
      '/in.wav',
      '/o.flac',
      { codec: 'flac' },
      {
        ...meta,
        bpm: '128',
        key: '8A',
        remixArtist: 'Airscape',
        isrc: 'DEA449900124',
        mixName: 'Club Mix',
        originalYear: '1998',
      },
    )
    expect(args).toContain('INITIALKEY=8A')
    expect(args).toContain('BPM=128')
    expect(args).toContain('REMIXER=Airscape')
    expect(args).toContain('ISRC=DEA449900124')
    expect(args).toContain('SUBTITLE=Club Mix')
    expect(args).toContain('ORIGINALYEAR=1998')
    expect(
      args.some(
        (a) =>
          a.startsWith('TKEY') ||
          a.startsWith('TBPM') ||
          a.startsWith('TPE4') ||
          a.startsWith('TSRC') ||
          a.startsWith('TIT3') ||
          a.startsWith('TORY'),
      ),
    ).toBe(false)
  })

  it('writes a blank managed field as an empty tag so a re-encode clears the source value instead of inheriting it', () => {
    // ffmpeg copies the source's global metadata into the re-encoded file by
    // default (no -map_metadata needed), so a field the user emptied in the
    // editor must be overridden with an empty tag — otherwise the original
    // comment/BPM/etc. resurfaces. Covers both a generic key (comment) and a
    // raw frame name (TBPM), which clear the carried-over value alike.
    const args = convertArgs(
      '/in.wav',
      '/o.mp3',
      { codec: 'pcm_s16be' },
      { ...meta, comment: '', bpm: '' },
    )
    expect(args).toContain('comment=')
    expect(args).toContain('TBPM=')
  })

  it('drops all carried-over metadata on clearExtras so foreign tags cannot survive', () => {
    // "Empty every metadata field" must reach frames the app never wrote — a foreign
    // NOTES the source carried would otherwise ride ffmpeg's default -map_metadata 0
    // into the re-encode untouched (only managed fields get an overriding empty tag).
    // -map_metadata -1 copies nothing, leaving only the explicit -metadata flags.
    const cleared = convertArgs(
      '/in.mp3',
      '/o.flac',
      { codec: 'flac' },
      meta,
      undefined,
      undefined,
      true,
    )
    expect(cleared).toContain('-map_metadata')
    expect(cleared[cleared.indexOf('-map_metadata') + 1]).toBe('-1')
    // A normal convert still relies on the default carry-over — no -map_metadata flag.
    const normal = convertArgs('/in.mp3', '/o.flac', { codec: 'flac' }, meta)
    expect(normal).not.toContain('-map_metadata')
  })

  // djotas, 21/09/2026: "convierto a FLAC y vuelvo a WAV y sigo viendo el campo que
  // nunca se eliminó... sigo viendo información de la anterior persona". Measured: a
  // source's encoded_by/engineer/technician/software/originator/product/source/copyright
  // ride ffmpeg's default -map_metadata 0 into the output, so a converted file kept
  // saying which studio and which tool made the ORIGINAL — beside the user's own title
  // and artist, which the editor had already replaced. They are outside TAG_FIELDS, so
  // nothing overwrote them; unlike `comment` (managed, cleared on empty) they simply
  // carried through. Cleared always, not just on clearExtras: a normal convert produces
  // the user's file, and the previous owner's toolchain is not part of it.
  it("clears the source owner's provenance fields on a normal convert", () => {
    const args = convertArgs('/in.mp3', '/o.flac', { codec: 'flac' }, meta)
    for (const field of ['engineer', 'technician', 'software', 'originator', 'product', 'source']) {
      expect(args, `${field} still rides through`).toContain(`${field}=`)
    }
    // Copyright and "encoded by" are fields now: an empty value clears them the same way,
    // which is what the editor sends while the user keeps them hidden.
    expect(args).toContain('COPYRIGHT=')
    expect(args).toContain('ENCODEDBY=')
  })

  // Reported 11/09/2026: a FLAC showing 2 stars in Surco and 5 in another tool. The
  // file carried both — RATING at 102 and "RATING WMP" at 255. Nothing wrote that on
  // Windows: the ID3 pass writes BOTH POPM users on purpose (setRating), ffmpeg carries
  // the WMP value across to the Vorbis side, and this path then rewrote only RATING. So
  // every later rating change widened the gap between the two, and whichever field a
  // program reads decided the stars it showed.
  it('keeps the WMP rating in step with the Traktor one on FLAC', () => {
    const rated = convertArgs('/in.flac', '/o.flac', { codec: 'copy' }, { ...meta, rating: '2' })
    expect(rated).toContain('RATING=traktor@native-instruments.de|102|0')
    // The non-linear WMP ramp (2 stars = 64), not the 51-step Traktor one.
    expect(rated).toContain('RATING WMP=64')

    // An erased rating clears both, or the stale WMP value would outlive the clear and
    // keep showing stars the user just removed.
    const cleared = convertArgs('/in.flac', '/o.flac', { codec: 'copy' }, { ...meta, rating: '' })
    expect(cleared).toContain('RATING=')
    expect(cleared).toContain('RATING WMP=')
  })

  // Feedback 04/11/2026, "Surco adds a 'clean' label to the Rating": an M4A bought as
  // the clean version carries iTunes' content advisory (rtng, 2 = Clean), ffprobe names
  // it `rating`, and the default -map_metadata 0 carried that 2 into the converted file,
  // where every reader of a plain RATING/TXXX value took it for two stars.
  it('does not carry an M4A content advisory into the converted file as a rating', () => {
    expect(convertArgs('/in.m4a', '/o.mp3', { codec: 'libmp3lame' }, meta)).toContain('rating=')
    expect(convertArgs('/in.mp3', '/o.mp3', { codec: 'copy' }, meta)).not.toContain('rating=')
  })

  it('clears the FLAC RATING comment when the rating field is empty', () => {
    // FLAC is the one format whose rating round-trips through ffprobe, so an empty
    // field at convert time means the file had none or the user erased it — either
    // way writing the empty tag (which deletes it) is safe, and it is what makes
    // "Empty every metadata field" actually empty the rating too.
    const args = convertArgs('/in.flac', '/o.flac', { codec: 'copy' }, { ...meta, rating: '' })
    expect(args).toContain('RATING=')
    // A set rating still writes the Traktor POPM string, not the empty clear.
    const rated = convertArgs('/in.flac', '/o.flac', { codec: 'copy' }, { ...meta, rating: '4' })
    expect(rated).toContain('RATING=traktor@native-instruments.de|204|0')
    expect(rated).not.toContain('RATING=')
    // Non-FLAC targets keep their POPM handling in the TagLib pass; no Vorbis tag.
    const mp3 = convertArgs('/in.flac', '/o.mp3', { codec: 'copy' }, { ...meta, rating: '' })
    expect(mp3.some((a) => a.startsWith('RATING'))).toBe(false)
  })

  it('marks the output bitexact so the muxer writes no ENCODER=Lavf… tag', () => {
    // Verified against ffmpeg 6.1.1: without it every FLAC gains an ENCODER Vorbis
    // comment and every MP3 a TSSE frame; with it both disappear while the MP3
    // Info/LAME gapless header stays intact. Must sit after the input, where it
    // acts as an output option.
    const args = convertArgs('/in.wav', '/o.flac', { codec: 'flac' }, meta)
    const i = args.indexOf('-fflags')
    expect(i).toBeGreaterThan(args.indexOf('/in.wav'))
    expect(args[i + 1]).toBe('+bitexact')
  })

  it('clears the alias spellings other taggers use, so stale LABEL/ORGANIZATION/ALBUMARTIST2 comments stop shadowing the fields Surco writes', () => {
    // The reader falls back to these aliases, so a leftover LABEL from a previous
    // tagger resurfaced in the editor even after the user emptied the field — and
    // other apps showed the field twice (their PUBLISHER next to ours).
    const args = convertArgs(
      '/in.flac',
      '/o.flac',
      { codec: 'copy' },
      { ...meta, publisher: 'Kontor' },
    )
    expect(args).toContain('PUBLISHER=Kontor')
    // LABEL is no longer cleared here: Traktor reads the record label from it, so it now
    // carries the value instead of being blanked (see tagFields' publisher entry). The
    // stale-alias problem this test guards stands — a leftover LABEL is overwritten with
    // the current value rather than left to shadow it.
    expect(args).toContain('LABEL=Kontor')
    expect(args).toContain('organization=')
    expect(args).toContain('albumartist2=')
    expect(args).toContain('labelno=')
    expect(args).toContain('tracknum=')
    expect(args).toContain('year=')
  })

  // The conductor's "performer" alias belongs to ID3 alone. Clearing it on an MP3 stops a
  // copied source value from landing in TPE3 beside the one Surco writes; between FLACs,
  // PERFORMER is another credit entirely and must go through untouched. Out of an ID3
  // source it is still the conductor, which a FLAC would keep as a second credit.
  it('clears the ID3-only conductor alias on an ID3 side, never between FLACs', () => {
    const credits = { ...meta, conductor: 'B. Conductor' }
    expect(convertArgs('/in.wav', '/o.mp3', { codec: 'libmp3lame' }, credits)).toContain(
      'performer=',
    )
    expect(convertArgs('/in.wav', '/o.flac', { codec: 'flac' }, credits)).toContain('performer=')
    const flac = convertArgs('/in.flac', '/o.flac', { codec: 'flac' }, credits)
    expect(flac).toContain('CONDUCTOR=B. Conductor')
    expect(flac).not.toContain('performer=')
  })

  it('never emits a clearing entry for the key it just wrote', () => {
    // The alias list contains the written name's own spelling (it is also a read
    // alias); clearing it would wipe the value in the same command.
    const flac = convertArgs(
      '/in.wav',
      '/o.flac',
      { codec: 'flac' },
      { ...meta, bpm: '128', compilation: '1' },
    )
    expect(flac).toContain('BPM=128')
    expect(flac).not.toContain('bpm=')
    expect(flac).toContain('COMPILATION=1')
    expect(flac).not.toContain('compilation=')
    const mp3 = convertArgs(
      '/in.wav',
      '/o.mp3',
      { codec: 'libmp3lame', bitrate: '320k' },
      { ...meta, bpm: '128' },
    )
    expect(mp3).toContain('TBPM=128')
    expect(mp3).not.toContain('tbpm=')
  })

  it('writes a comma-decimal BPM with a point, so the file keeps its tempo', () => {
    const args = convertArgs(
      '/in.wav',
      '/o.mp3',
      { codec: 'libmp3lame', bitrate: '320k' },
      { ...meta, bpm: '128,5' },
    )
    expect(args).toContain('TBPM=128.5')
  })

  it('sets the audio bitrate right after the codec when one is given', () => {
    // an MP3 encode needs an explicit bitrate; a stream-copy must not carry one
    const args = convertArgs('/in.wav', '/o.mp3', { codec: 'libmp3lame', bitrate: '320k' }, meta)
    const i = args.indexOf('-c:a')
    expect(args.slice(i, i + 4)).toEqual(['-c:a', 'libmp3lame', '-b:a', '320k'])
    expect(convertArgs('/in.mp3', '/o.mp3', { codec: 'copy' }, meta)).not.toContain('-b:a')
  })

  it('vacía cada tag foráneo pedido con -metadata NOMBRE=', () => {
    const args = convertArgs(
      '/in.flac',
      '/o.flac',
      { codec: 'flac' },
      meta,
      undefined,
      undefined,
      false,
      ['SERATO_MARKERS_V2', 'TRAKTOR4'],
    )
    const joined = args.join(' ')
    expect(joined).toContain('-metadata SERATO_MARKERS_V2=')
    expect(joined).toContain('-metadata TRAKTOR4=')
  })

  it('no añade clears de foráneos cuando la lista está vacía', () => {
    const args = convertArgs(
      '/in.flac',
      '/o.flac',
      { codec: 'flac' },
      meta,
      undefined,
      undefined,
      false,
      [],
    )
    expect(args.join(' ')).not.toContain('SERATO_MARKERS_V2')
  })
})

describe('convertArgs for an M4A target', () => {
  // The mp4 muxer has no ID3 to version-pin, and the cover/covr atom is written by the
  // TagLib finishing pass — embedding it here too would be redundant (and the flags
  // meaningless), so both stay off the ffmpeg command line for .m4a outputs.
  it('skips the ID3 flags and the cover embed', () => {
    const args = convertArgs('/in.flac', '/out.tmp.m4a', { codec: 'alac' }, meta, '/cover.jpg')
    expect(args).not.toContain('-write_id3v2')
    expect(args).not.toContain('attached_pic')
    expect(args).toContain('alac')
  })

  it('passes the LAME VBR level as -q:a when the plan carries one', () => {
    const args = convertArgs('/in.wav', '/o.mp3', { codec: 'libmp3lame', quality: '0' }, meta)
    expect(args).toContain('-q:a')
    expect(args).toContain('0')
    expect(args).not.toContain('-b:a')
  })

  it('emits the encoder-shaping flags (-sample_fmt, -ar, -compression_level) right after the codec', () => {
    // -sample_fmt is what pins FLAC/ALAC to the source width (the 16→24 fix): without
    // it, a float filter chain makes the encoder pick its widest input format.
    const args = convertArgs(
      '/in.wav',
      '/o.flac',
      { codec: 'flac', sampleFmt: 's16', sampleRateHz: 44100, compressionLevel: '8' },
      meta,
    )
    const i = args.indexOf('-c:a')
    expect(args.slice(i, i + 8)).toEqual([
      '-c:a',
      'flac',
      '-sample_fmt',
      's16',
      '-ar',
      '44100',
      '-compression_level',
      '8',
    ])
    expect(convertArgs('/in.aiff', '/o.aiff', { codec: 'copy' }, meta)).not.toContain('-sample_fmt')
  })
})

describe('planConversion', () => {
  const probe = vi.fn(async () => ({
    codecName: 'flac',
    sampleFmt: 's32',
    bitsPerRawSample: 24,
    sampleRate: '44100',
    channels: 2,
  }))
  const probe16 = vi.fn(async () => ({
    codecName: 'flac',
    sampleFmt: 's16',
    bitsPerRawSample: 16,
    sampleRate: '44100',
    channels: 2,
  }))

  // Each test asserts about its own probe calls, so the shared spy must start clean —
  // otherwise a test that probes (e.g. the m4a case) leaks into a later "not called" check.
  beforeEach(() => probe.mockClear())

  // A 20-bit FLAC or ALAC master decodes with bits_per_raw_sample=20. Written to s16 it
  // lost its four low bits with no dither while the plan still promised samplesKept, so
  // the MD5 self-check failed every conversion, or let a truncated file through when the
  // source digest could not be taken. s24 holds all 20 bits exactly.
  it('writes a 20-bit source to WAV and AIFF at 24 bits, keeping every sample', async () => {
    const probe20 = async () => ({
      codecName: 'flac',
      sampleFmt: 's32',
      bitsPerRawSample: 20,
      sampleRate: '44100',
      channels: 2,
    })
    const bitsProbe = async () => ({ usage: 'full' }) as never
    for (const bitDepth of ['source', 'corrected'] as const) {
      expect(
        await planConversion('/in.flac', 'wav', probe20, false, { bitDepth }, bitsProbe),
      ).toMatchObject({ codec: 'pcm_s24le', bitDepth: 24, samplesKept: true })
      expect(
        await planConversion('/in.flac', 'aiff', probe20, false, { bitDepth }, bitsProbe),
      ).toMatchObject({ codec: 'pcm_s24be', bitDepth: 24, samplesKept: true })
    }
  })

  it('stream-copies a source already in the target format', async () => {
    expect(await planConversion('/in.aiff', 'aiff', probe)).toEqual({
      codec: 'copy',
      samplesKept: true,
      ext: '.aiff',
    })
    expect(await planConversion('/in.mp3', 'mp3', probe)).toEqual({
      codec: 'copy',
      samplesKept: true,
      ext: '.mp3',
    })
    expect(await planConversion('/in.wav', 'wav', probe)).toEqual({
      codec: 'copy',
      samplesKept: true,
      ext: '.wav',
    })
    expect(await planConversion('/in.flac', 'flac', probe)).toEqual({
      codec: 'copy',
      samplesKept: true,
      ext: '.flac',
    })
    // copying never needs to inspect the stream
    expect(probe).not.toHaveBeenCalled()
  })

  // An .m4a is already in the ALAC target's container. Holding AAC it copies whatever the
  // quality pins say, like an MP3: decoding the lossy stream to ALAC only makes the file
  // four times bigger (djotas, 30/09: 11 MB in, 44 MB out). Holding ALAC it follows the
  // other lossless formats: copied unless the pins would change its audio.
  it('stream-copies an AAC .m4a into the ALAC target whatever the pins say', async () => {
    const aac = vi.fn(async () => ({
      codecName: 'aac',
      sampleFmt: 'fltp',
      bitsPerRawSample: 0,
      sampleRate: '44100',
      channels: 2,
    }))
    expect(await planConversion('/in.m4a', 'alac', aac)).toEqual({
      codec: 'copy',
      samplesKept: true,
      ext: '.m4a',
    })
    expect(
      await planConversion('/in.m4a', 'alac', aac, false, { bitDepth: '16', sampleRate: '48000' }),
    ).toEqual({ codec: 'copy', samplesKept: true, ext: '.m4a' })
  })

  // A filter has to re-encode, and an AAC source re-encoded to ALAC came back three to
  // four times bigger without sounding any better, the same bloat the copy above avoids.
  // It stays AAC at the bitrate it already had, the way an MP3 stays MP3.
  it('re-encodes an AAC .m4a as AAC at its own bitrate when a filter changes the samples', async () => {
    const aac = vi.fn(async () => ({
      codecName: 'aac',
      sampleFmt: 'fltp',
      bitsPerRawSample: 0,
      sampleRate: '44100',
      channels: 2,
      bitRate: 256000,
    }))
    expect(await planConversion('/in.m4a', 'alac', aac, true)).toEqual({
      codec: 'aac',
      bitrate: '256k',
      ext: '.m4a',
    })
  })

  it('falls back to 256 kbps when the AAC source reports no bitrate', async () => {
    const aac = vi.fn(async () => ({
      codecName: 'aac',
      sampleFmt: 'fltp',
      bitsPerRawSample: 0,
      sampleRate: '44100',
      channels: 2,
    }))
    expect(await planConversion('/in.m4a', 'alac', aac, true)).toMatchObject({
      codec: 'aac',
      bitrate: '256k',
    })
  })

  it('still resamples an AAC .m4a to a pinned rate when a filter re-encodes it', async () => {
    const aac = vi.fn(async () => ({
      codecName: 'aac',
      sampleFmt: 'fltp',
      bitsPerRawSample: 0,
      sampleRate: '44100',
      channels: 2,
      bitRate: 192000,
    }))
    expect(await planConversion('/in.m4a', 'alac', aac, true, { sampleRate: '48000' })).toEqual({
      codec: 'aac',
      bitrate: '192k',
      sampleRateHz: 48000,
      ext: '.m4a',
    })
  })

  it('copies an ALAC .m4a unless the pins would change its audio', async () => {
    const alac16 = vi.fn(async () => ({
      codecName: 'alac',
      sampleFmt: 's16p',
      bitsPerRawSample: 16,
      sampleRate: '44100',
      channels: 2,
    }))
    const alac24 = vi.fn(async () => ({
      codecName: 'alac',
      sampleFmt: 's32p',
      bitsPerRawSample: 24,
      sampleRate: '44100',
      channels: 2,
    }))
    const notPadded = vi.fn(async () => null)
    expect(await planConversion('/in.m4a', 'alac', alac16)).toEqual({
      codec: 'copy',
      samplesKept: true,
      ext: '.m4a',
    })
    expect(
      await planConversion('/in.m4a', 'alac', alac24, false, { bitDepth: '16' }, notPadded),
    ).toEqual({ codec: 'alac', bitDepth: 16, sampleFmt: 's16p', dither: true, ext: '.m4a' })
  })

  it('encodes an ALAC target from another format, pinned to the source width', async () => {
    expect(await planConversion('/in.flac', 'alac', probe16)).toEqual({
      codec: 'alac',
      bitDepth: 16,
      sampleFmt: 's16p',
      samplesKept: true,
      ext: '.m4a',
    })
  })

  // The MP3 quality setting swaps the fixed 320 CBR for LAME's V0 VBR — but a source
  // already in MP3 still stream-copies: re-encoding lossy-to-lossy only degrades it.
  it('plans V0 VBR when asked, without breaking the MP3 stream-copy shortcut', async () => {
    expect(await planConversion('/in.wav', 'mp3', probe, false, { mp3Quality: 'v0' })).toEqual({
      codec: 'libmp3lame',
      quality: '0',
      ext: '.mp3',
    })
    expect(await planConversion('/in.mp3', 'mp3', probe, false, { mp3Quality: 'v0' })).toEqual({
      codec: 'copy',
      samplesKept: true,
      ext: '.mp3',
    })
  })

  it('maps every MP3 quality choice onto its LAME flags', async () => {
    for (const [choice, bitrate] of [
      ['256', '256k'],
      ['192', '192k'],
      ['160', '160k'],
      ['128', '128k'],
    ] as const) {
      expect(await planConversion('/in.wav', 'mp3', probe, false, { mp3Quality: choice })).toEqual({
        codec: 'libmp3lame',
        bitrate,
        ext: '.mp3',
      })
    }
    expect(await planConversion('/in.wav', 'mp3', probe, false, { mp3Quality: 'v2' })).toEqual({
      codec: 'libmp3lame',
      quality: '2',
      ext: '.mp3',
    })
  })

  // The quality pins are what the user asked every file to end up as. A same-format
  // source used to copy regardless, with an editor banner offering a manual re-encode
  // and reading "your settings ask for NaN bits"; the user's call was that Surco should
  // simply apply them. Replaced in place, the original lands in Originals as any rewrite.
  it('re-encodes a same-format lossless source that misses the pinned quality', async () => {
    const probe96 = vi.fn(async () => ({
      codecName: 'flac',
      sampleFmt: 's32',
      bitsPerRawSample: 24,
      sampleRate: '96000',
      channels: 2,
    }))
    expect(
      await planConversion('/in.flac', 'flac', probe96, false, { sampleRate: '48000' }),
    ).toEqual({
      codec: 'flac',
      bitDepth: 24,
      sampleFmt: 's32',
      compressionLevel: '5',
      sampleRateHz: 48000,
      ext: '.flac',
    })
    expect(await planConversion('/in.wav', 'wav', probe96, false, { bitDepth: '16' })).toEqual({
      codec: 'pcm_s16le',
      bitDepth: 16,
      dither: true,
      ext: '.wav',
    })
  })

  // Updating tags must not touch audio that already is what the settings ask for: a
  // re-encode there is churn at best, and loses the stream-copy's verbatim cues.
  it('still copies a same-format source that already meets the pinned quality', async () => {
    expect(
      await planConversion('/in.flac', 'flac', probe16, false, {
        bitDepth: '16',
        sampleRate: '44100',
      }),
    ).toEqual({ codec: 'copy', samplesKept: true, bitDepth: 16, ext: '.flac' })
    expect(
      await planConversion('/in.aiff', 'aiff', probe, false, { bitDepth: 'corrected' }, () =>
        Promise.resolve({ usage: 'full' }),
      ),
    ).toEqual({ codec: 'copy', samplesKept: true, bitDepth: 24, ext: '.aiff' })
  })

  // The default depth policy: a 24-bit container proven to carry 16-bit audio is
  // compacted even when it stays in its own format, losslessly and without dither.
  it('compacts a padded same-format source under the corrected depth', async () => {
    expect(
      await planConversion('/in.aiff', 'aiff', probe, false, { bitDepth: 'corrected' }, () =>
        Promise.resolve({ usage: 'padded16' }),
      ),
    ).toEqual({ codec: 'pcm_s16be', bitDepth: 16, ext: '.aiff' })
  })

  // The CDJ-3000, CDJ-3000X and XDJ-AZ read WAV and AIFF at 16 or 24 bits; a 32-bit file,
  // float or integer, is outside what they load. 110 of the user's tracks were 32-bit (02/11).
  // "Corrected" writes them at 24 bits, which no club system can tell apart; "Same as source"
  // still keeps the 32 bits it promises.
  describe('a 32-bit source under the corrected depth', () => {
    const float32 = vi.fn(async () => ({
      codecName: 'pcm_f32be',
      sampleFmt: 'flt',
      bitsPerRawSample: 0,
      sampleRate: '44100',
      channels: 2,
    }))
    const int32 = vi.fn(async () => ({
      codecName: 'pcm_s32le',
      sampleFmt: 's32',
      bitsPerRawSample: 32,
      sampleRate: '44100',
      channels: 2,
    }))
    const full = () => Promise.resolve({ usage: 'full' as const })

    it('writes a float 32-bit AIFF at 24 bits, even when it stays an AIFF', async () => {
      expect(
        await planConversion('/in.aiff', 'aiff', float32, false, { bitDepth: 'corrected' }, full),
      ).toEqual({ codec: 'pcm_s24be', bitDepth: 24, ext: '.aiff' })
    })

    it('writes an integer 32-bit WAV at 24 bits', async () => {
      expect(
        await planConversion('/in.wav', 'wav', int32, false, { bitDepth: 'corrected' }, full),
      ).toEqual({ codec: 'pcm_s24le', bitDepth: 24, ext: '.wav' })
    })

    it('keeps the 32 bits under "Same as source"', async () => {
      expect(
        await planConversion('/in.aiff', 'wav', float32, false, { bitDepth: 'source' }, full),
      ).toMatchObject({ codec: 'pcm_f32le' })
    })
  })

  it('never re-encodes a same-format MP3, whatever rate is pinned', async () => {
    expect(await planConversion('/in.mp3', 'mp3', probe, false, { sampleRate: '48000' })).toEqual({
      codec: 'copy',
      samplesKept: true,
      ext: '.mp3',
    })
  })

  it('never stream-copies when normalizing, since the gain filter must re-encode the samples', async () => {
    // Same-format sources that would normally copy must encode instead, or the
    // normalization would be silently dropped (a stream copy emits the source bytes).
    expect(await planConversion('/in.mp3', 'mp3', probe, true)).toEqual({
      codec: 'libmp3lame',
      bitrate: '320k',
      ext: '.mp3',
    })
    expect(await planConversion('/in.aiff', 'aiff', probe, true)).toEqual({
      codec: 'pcm_s24be',
      bitDepth: 24,
      ext: '.aiff',
    })
    expect(await planConversion('/in.flac', 'flac', probe, true)).toEqual({
      codec: 'flac',
      bitDepth: 24,
      sampleFmt: 's32',
      compressionLevel: '5',
      ext: '.flac',
    })
  })

  // The reported 16→24 bug: loudnorm/volume filters hand the encoder float samples,
  // and an unpinned FLAC/ALAC encoder then picks its widest input format (24-bit).
  // Pinning -sample_fmt to the probed source width keeps a 44.1/16 rip at 16 bits,
  // and the reduction back from the float chain gets TPDF dither.
  it('keeps a 16-bit source at 16 bits when normalizing to FLAC/ALAC', async () => {
    expect(await planConversion('/in.flac', 'flac', probe16, true)).toEqual({
      codec: 'flac',
      bitDepth: 16,
      sampleFmt: 's16',
      compressionLevel: '5',
      dither: true,
      ext: '.flac',
    })
    expect(await planConversion('/in.wav', 'alac', probe16, true)).toEqual({
      codec: 'alac',
      bitDepth: 16,
      sampleFmt: 's16p',
      dither: true,
      ext: '.m4a',
    })
  })

  // A lossy decoder emits float as an artifact of decoding, not as source precision: an
  // MP3 stores transform coefficients, so it has no bit depth to preserve. Rendering that
  // wide invents precision the source never had — a 320k MP3 came out a FLAC three times
  // the size (60KB against 21KB, measured) with nothing audible gained, which is what
  // "Same as source" bloating a converted collection looked like to the user who hit it.
  // 16-bit is what a lossy decode actually carries, and CDJs still refuse float WAV.
  it('renders a lossy decode as 16-bit integer PCM, never 32-bit float', async () => {
    const lossy = vi.fn(async () => ({
      codecName: 'mp3float',
      sampleFmt: 'fltp',
      bitsPerRawSample: 0,
      sampleRate: '44100',
      channels: 2,
    }))
    expect(await planConversion('/in.mp3', 'wav', lossy)).toEqual({
      codec: 'pcm_s16le',
      bitDepth: 16,
      dither: true,
      ext: '.wav',
    })
    expect(await planConversion('/in.mp3', 'aiff', lossy)).toEqual({
      codec: 'pcm_s16be',
      bitDepth: 16,
      dither: true,
      ext: '.aiff',
    })
    expect(await planConversion('/in.mp3', 'flac', lossy)).toEqual({
      codec: 'flac',
      bitDepth: 16,
      sampleFmt: 's16',
      dither: true,
      compressionLevel: '5',
      ext: '.flac',
    })
  })

  // The decoder still hands over float samples even though the target is now 16-bit, so
  // the requantization needs TPDF dither exactly as it did when lossy sources landed on
  // 24 — without it a quiet passage gains quantization noise. The depth mapping and the
  // dither flag are decided in different places, so narrowing one silently dropped the
  // other: this pins them together.
  it('dithers a lossy decode down to 16 bits', async () => {
    const lossy = vi.fn(async () => ({
      codecName: 'mp3float',
      sampleFmt: 'fltp',
      bitsPerRawSample: 0,
      sampleRate: '44100',
      channels: 2,
    }))
    expect(await planConversion('/in.mp3', 'wav', lossy)).toEqual({
      codec: 'pcm_s16le',
      bitDepth: 16,
      dither: true,
      ext: '.wav',
    })
  })

  // Unlike a lossy decode, a genuine float PCM source (field recorder, DAW bounce)
  // really holds float precision — converting it behind the user's back would lose data.
  it('preserves a genuine float PCM source as 32-bit float', async () => {
    const f32 = vi.fn(async () => ({
      codecName: 'pcm_f32le',
      sampleFmt: 'flt',
      bitsPerRawSample: 0,
      sampleRate: '48000',
      channels: 2,
    }))
    expect(await planConversion('/in.wav', 'aiff', f32)).toEqual({
      codec: 'pcm_f32be',
      bitDepth: 32,
      samplesKept: true,
      ext: '.aiff',
    })
  })

  it('pins the output bit depth when the settings ask for one, dithering only reductions to 16', async () => {
    expect(await planConversion('/in.flac', 'wav', probe, false, { bitDepth: '16' })).toEqual({
      codec: 'pcm_s16le',
      bitDepth: 16,
      dither: true,
      ext: '.wav',
    })
    // Padding a 16-bit source to 24 changes no sound and makes the file half again as big, so
    // 24 fixed plans it exactly like 16 fixed.
    expect(await planConversion('/in.wav', 'flac', probe16, false, { bitDepth: '24' })).toEqual({
      codec: 'flac',
      bitDepth: 16,
      sampleFmt: 's16',
      compressionLevel: '5',
      samplesKept: true,
      ext: '.flac',
    })
    // 16→16 with no filter passes the samples through untouched: dither would only add noise.
    expect(await planConversion('/in.wav', 'flac', probe16, false, { bitDepth: '16' })).toEqual({
      codec: 'flac',
      bitDepth: 16,
      sampleFmt: 's16',
      compressionLevel: '5',
      samplesKept: true,
      ext: '.flac',
    })
  })

  it('writes a float source at 24 bits when 24 is fixed', async () => {
    const probeFloat = vi.fn(async () => ({
      codecName: 'pcm_f32le',
      sampleFmt: 'flt',
      bitsPerRawSample: 0,
      sampleRate: '44100',
      channels: 2,
    }))
    expect(
      await planConversion('/in.wav', 'wav', probeFloat, false, { bitDepth: '24' }),
    ).toMatchObject({ codec: 'pcm_s24le', bitDepth: 24 })
  })

  it('resamples only when the pinned rate differs from the source, dithering the 16-bit requantization', async () => {
    const probe48 = vi.fn(async () => ({
      codecName: 'flac',
      sampleFmt: 's16',
      bitsPerRawSample: 16,
      sampleRate: '48000',
      channels: 2,
    }))
    expect(
      await planConversion('/in.flac', 'wav', probe48, false, { sampleRate: '44100' }),
    ).toEqual({
      codec: 'pcm_s16le',
      bitDepth: 16,
      sampleRateHz: 44100,
      dither: true,
      ext: '.wav',
    })
    // Already at the pinned rate → no resample, no dither.
    expect(
      await planConversion('/in.flac', 'wav', probe48, false, { sampleRate: '48000' }),
    ).toEqual({
      codec: 'pcm_s16le',
      bitDepth: 16,
      samplesKept: true,
      ext: '.wav',
    })
    // MP3 needs the probe only to compare rates; the encoder itself never cares about depth.
    expect(await planConversion('/in.wav', 'mp3', probe48, false, { sampleRate: '44100' })).toEqual(
      {
        codec: 'libmp3lame',
        bitrate: '320k',
        sampleRateHz: 44100,
        ext: '.mp3',
      },
    )
  })

  it('passes the chosen FLAC compression level through — a size/speed trade-off, never a quality one', async () => {
    expect(await planConversion('/in.wav', 'flac', probe, false, { flacCompression: '8' })).toEqual(
      {
        codec: 'flac',
        bitDepth: 24,
        sampleFmt: 's32',
        compressionLevel: '8',
        samplesKept: true,
        ext: '.flac',
      },
    )
  })

  it('transcodes an AAC/M4A source to every target instead of stream-copying', async () => {
    // AAC/ALAC in .m4a never matches an output format, so each target encodes (the lossless
    // ones still probe the decoded bit depth). This is what lets the app ingest m4a at all.
    expect(await planConversion('/in.m4a', 'mp3', probe)).toEqual({
      codec: 'libmp3lame',
      bitrate: '320k',
      ext: '.mp3',
    })
    expect(await planConversion('/in.m4a', 'flac', probe)).toEqual({
      codec: 'flac',
      bitDepth: 24,
      sampleFmt: 's32',
      compressionLevel: '5',
      samplesKept: true,
      ext: '.flac',
    })
    expect(await planConversion('/in.m4a', 'wav', probe)).toEqual({
      codec: 'pcm_s24le',
      bitDepth: 24,
      samplesKept: true,
      ext: '.wav',
    })
    expect(await planConversion('/in.m4a', 'aiff', probe)).toEqual({
      codec: 'pcm_s24be',
      bitDepth: 24,
      samplesKept: true,
      ext: '.aiff',
    })
  })

  it('transcodes an Opus/Ogg source too rather than stream-copying', async () => {
    expect(await planConversion('/in.opus', 'flac', probe)).toEqual({
      codec: 'flac',
      bitDepth: 24,
      sampleFmt: 's32',
      compressionLevel: '5',
      samplesKept: true,
      ext: '.flac',
    })
    expect(await planConversion('/in.ogg', 'aiff', probe)).toEqual({
      codec: 'pcm_s24be',
      bitDepth: 24,
      samplesKept: true,
      ext: '.aiff',
    })
  })

  it('probes the source when encoding FLAC, pinning the encoder to the source width', async () => {
    // The flac encoder would otherwise derive its width from whatever the decode/filter
    // chain hands it — float in the normalize/lossy cases — silently widening 16→24.
    expect(await planConversion('/in.wav', 'flac', probe)).toEqual({
      codec: 'flac',
      bitDepth: 24,
      sampleFmt: 's32',
      compressionLevel: '5',
      samplesKept: true,
      ext: '.flac',
    })
    expect(probe).toHaveBeenCalledWith('/in.wav')
  })

  it('encodes a lossless source to 320 kbps MP3 without probing the bit depth', async () => {
    // MP3 is fixed-rate lossy, so the source bit depth is irrelevant
    expect(await planConversion('/in.wav', 'mp3', probe)).toEqual({
      codec: 'libmp3lame',
      bitrate: '320k',
      ext: '.mp3',
    })
    expect(probe).not.toHaveBeenCalled()
  })

  it('probes the source bit depth when encoding a lossless target to AIFF', async () => {
    // AIFF must preserve the exact bit depth, which only ffprobe can reveal
    expect(await planConversion('/in.wav', 'aiff', probe)).toEqual({
      codec: 'pcm_s24be',
      bitDepth: 24,
      samplesKept: true,
      ext: '.aiff',
    })
    expect(probe).toHaveBeenCalledWith('/in.wav')
  })

  it('probes the bit depth when encoding a lossless target to WAV, picking little-endian PCM', async () => {
    // WAV is lossless like AIFF and must preserve the exact bit depth, but its
    // PCM is little-endian (RIFF) where AIFF is big-endian — encoding a 24-bit
    // source as pcm_s24be inside a WAV would corrupt every sample
    expect(await planConversion('/in.flac', 'wav', probe)).toEqual({
      codec: 'pcm_s24le',
      bitDepth: 24,
      samplesKept: true,
      ext: '.wav',
    })
    expect(probe).toHaveBeenCalledWith('/in.flac')
  })
})

describe('planConversion samplesKept', () => {
  const probeOf = (codecName: string, bits: number, sampleRate = '44100') =>
    vi.fn(async () => ({
      codecName,
      sampleFmt: bits === 16 ? 's16' : 's32',
      bitsPerRawSample: bits,
      sampleRate,
      channels: 2,
    }))

  it('keeps the samples when a lossless source changes container untouched', async () => {
    expect(await planConversion('/in.aiff', 'wav', probeOf('pcm_s16be', 16))).toMatchObject({
      samplesKept: true,
    })
    expect(await planConversion('/in.wav', 'aiff', probeOf('pcm_s16le', 16))).toMatchObject({
      samplesKept: true,
    })
  })

  it('keeps the samples across lossless codecs that hold the same width', async () => {
    expect(
      await planConversion('/in.flac', 'alac', probeOf('flac', 24), false, { bitDepth: 'source' }),
    ).toMatchObject({ samplesKept: true })
    expect(await planConversion('/in.m4a', 'flac', probeOf('alac', 16))).toMatchObject({
      samplesKept: true,
    })
  })

  it('does not keep them when a resample or a narrower depth is pinned', async () => {
    expect(
      (
        await planConversion('/in.aiff', 'wav', probeOf('pcm_s16be', 16), false, {
          sampleRate: '48000',
        })
      ).samplesKept,
    ).toBeUndefined()
    expect(
      (await planConversion('/in.flac', 'wav', probeOf('flac', 24), false, { bitDepth: '16' }))
        .samplesKept,
    ).toBeUndefined()
  })

  it('does not keep them when normalizing rewrites the audio', async () => {
    expect(
      (await planConversion('/in.aiff', 'wav', probeOf('pcm_s16be', 16), true)).samplesKept,
    ).toBeUndefined()
  })

  it('does not keep them when the source or the target is lossy', async () => {
    expect((await planConversion('/in.mp3', 'wav', probeOf('mp3', 16))).samplesKept).toBeUndefined()
    expect(
      (await planConversion('/in.wav', 'mp3', probeOf('pcm_s16le', 16))).samplesKept,
    ).toBeUndefined()
    expect((await planConversion('/in.m4a', 'wav', probeOf('aac', 16))).samplesKept).toBeUndefined()
  })

  it('does not keep them when the FLAC or ALAC encoder would requantize a float source', async () => {
    const f32 = probeOf('pcm_f32le', 32)
    const floatProbe = vi.fn(async () => ({
      ...(await f32()),
      sampleFmt: 'flt',
      bitsPerRawSample: 0,
    }))
    expect((await planConversion('/in.wav', 'flac', floatProbe)).samplesKept).toBeUndefined()
    expect((await planConversion('/in.wav', 'alac', floatProbe)).samplesKept).toBeUndefined()
    expect(await planConversion('/in.wav', 'aiff', floatProbe)).toMatchObject({ samplesKept: true })
  })

  it('does not keep a 32-bit integer source in FLAC, which stores at most 24 bits', async () => {
    const int32 = probeOf('pcm_s32le', 32)
    expect((await planConversion('/in.wav', 'flac', int32)).samplesKept).toBeUndefined()
    expect(await planConversion('/in.wav', 'alac', int32)).toMatchObject({ samplesKept: true })
  })

  it('does not treat companded PCM as lossless', async () => {
    expect(
      (await planConversion('/in.wav', 'aiff', probeOf('pcm_alaw', 16))).samplesKept,
    ).toBeUndefined()
  })

  it('keeps them on every stream copy', async () => {
    expect(await planConversion('/in.mp3', 'mp3', probeOf('mp3', 16))).toMatchObject({
      codec: 'copy',
      samplesKept: true,
    })
  })
})

describe('previewWavArgs', () => {
  it('re-encodes only the audio into the WAV the player can decode, with the given little-endian PCM codec', () => {
    // The <audio> element has no AIFF decoder, so an AIFF source is transcoded to
    // a temp WAV for playback. We keep just the audio (a stray cover stream would
    // make ffmpeg refuse the single-stream RIFF container) and re-encode the PCM
    // little-endian, since AIFF stores it big-endian and a stream copy would
    // corrupt every sample.
    const args = previewWavArgs('/in.aiff', '/out.wav', 'pcm_s24le')
    expect(args).toContain('/in.aiff')
    expect(args[args.length - 1]).toBe('/out.wav')
    const i = args.indexOf('-c:a')
    expect(args[i + 1]).toBe('pcm_s24le')
    expect(args).toContain('-map')
    expect(args[args.indexOf('-map') + 1]).toBe('0:a')
  })
})

describe('coverFilter', () => {
  it('shrinks oversized art without ever enlarging by default', () => {
    // The min() clamp is what keeps a 500px Discogs cover at 500px: blowing it up
    // would invent pixels the user didn't ask for.
    const vf = coverFilter({ maxSize: 1200, square: false, upscale: false })
    expect(vf).toBe("scale='min(1200,iw)':'min(1200,ih)':force_original_aspect_ratio=decrease")
  })

  it('scales smaller art up to the target when upscale is on', () => {
    // The opt-in for uniform library art (700×700 on every deck/grid): small covers
    // are enlarged to the box, lanczos keeping the blow-up as clean as it can be.
    const vf = coverFilter({ maxSize: 700, square: false, upscale: true })
    expect(vf).toBe('scale=700:700:force_original_aspect_ratio=decrease:flags=lanczos')
  })

  it('center-crops to square before scaling, so square+upscale lands exactly on target×target', () => {
    const vf = coverFilter({ maxSize: 700, square: true, upscale: true })
    expect(vf).toBe(
      "crop='min(iw,ih)':'min(iw,ih)',scale=700:700:force_original_aspect_ratio=decrease:flags=lanczos",
    )
  })

  it('ignores upscale when no size limit is set, since there is no target to reach', () => {
    // maxSize 0 means "no limit", which internally caps at 4000 — upscaling to that
    // sentinel would quintuple most covers for nothing.
    const vf = coverFilter({ maxSize: 0, square: false, upscale: true })
    expect(vf).toBe("scale='min(4000,iw)':'min(4000,ih)':force_original_aspect_ratio=decrease")
  })
})

describe('stripPictureArgs', () => {
  it('stream-copies only the audio into a new FLAC, dropping the malformed embedded art Chromium chokes on', () => {
    // A FLAC whose PICTURE block has an empty MIME type makes the <audio> demuxer
    // refuse the whole file. Re-muxing audio-only (a lossless stream copy, so it's
    // instant and bit-identical) leaves a file the player can decode.
    const args = stripPictureArgs('/in.flac', '/out.flac')
    expect(args).toContain('/in.flac')
    expect(args[args.length - 1]).toBe('/out.flac')
    expect(args[args.indexOf('-map') + 1]).toBe('0:a')
    expect(args[args.indexOf('-c:a') + 1]).toBe('copy')
  })
})

describe('formatMatchesInput', () => {
  it('reports a match when the export format equals the source format, so it can be updated in place instead of copied out', () => {
    // This is the gate for editing the original file: exporting a WAV to WAV (or
    // MP3→MP3, etc.) only rewrites tags on a stream copy, so there is no reason to
    // spawn a second file in the output folder — we overwrite/rename the source.
    expect(formatMatchesInput('wav', '/in.wav')).toBe(true)
    expect(formatMatchesInput('mp3', '/in.mp3')).toBe(true)
    expect(formatMatchesInput('flac', '/in.flac')).toBe(true)
    expect(formatMatchesInput('aiff', '/in.aiff')).toBe(true)
  })

  it('matches case-insensitively and accepts the .aif alias for AIFF', () => {
    // Sources arrive with whatever case the muxer wrote, and AIFF rips use both
    // .aif and .aiff — all of these are the same format and must edit in place.
    expect(formatMatchesInput('wav', '/in.WAV')).toBe(true)
    expect(formatMatchesInput('aiff', '/in.aif')).toBe(true)
  })

  it('reports no match when the export format differs, so a real conversion writes a fresh file', () => {
    // WAV→MP3 re-encodes into a new container; the original is kept untouched and
    // the converted file lands in the output folder (it is not an in-place edit).
    expect(formatMatchesInput('mp3', '/in.wav')).toBe(false)
    expect(formatMatchesInput('wav', '/in.flac')).toBe(false)
    expect(formatMatchesInput('flac', '/in.aiff')).toBe(false)
  })
})

describe('parseLoudness', () => {
  // A real ebur128=peak=true summary, printed to stderr at info level. The "LRA
  // low/high" lines and the per-section "Threshold" lines must not be mistaken for
  // the integrated I, the LRA, or the true peak we actually surface.
  const summary = [
    '[Parsed_ebur128_0 @ 0x600000] Summary:',
    '',
    '  Integrated loudness:',
    '    I:         -14.7 LUFS',
    '    Threshold: -25.0 LUFS',
    '',
    '  Loudness range:',
    '    LRA:         7.6 LU',
    '    Threshold: -35.0 LUFS',
    '    LRA low:   -19.2 LUFS',
    '    LRA high:  -11.6 LUFS',
    '',
    '  True peak:',
    '    Peak:       -0.5 dBFS',
  ].join('\n')

  it('reads integrated loudness, true peak and loudness range, ignoring the threshold and LRA low/high rows', () => {
    expect(parseLoudness(summary)).toEqual({
      integratedLufs: -14.7,
      truePeakDb: -0.5,
      lra: 7.6,
      // The integrated gate (-25), not the loudness-range one (-35): loudnorm's linear
      // pass takes it as measured_thresh.
      threshold: -25,
    })
  })

  it('maps a -inf integrated loudness or true peak (digital silence) to -Infinity so the UI can show it rather than NaN', () => {
    const silent = summary
      .replace('I:         -14.7 LUFS', 'I:         -inf LUFS')
      .replace('Peak:       -0.5 dBFS', 'Peak:       -inf dBFS')
    expect(parseLoudness(silent)).toEqual({
      integratedLufs: -Infinity,
      truePeakDb: -Infinity,
      lra: 7.6,
      threshold: -25,
    })
  })

  it('returns null when the summary is absent (e.g. ffmpeg failed before measuring) so the caller hides the readout instead of inventing zeros', () => {
    expect(parseLoudness('ffmpeg version 7.0\nsome unrelated error\n')).toBeNull()
  })

  it('reads the final Summary, not the per-frame log: at t≈0 ebur128 prints the -70 LUFS gate floor and 0.0 LU, which would brand a loud track as near-silent', () => {
    // Real shape: a stream of per-frame lines (each with its own I:/LRA:) followed
    // by the Summary. The bug was matching the first I: (the gate floor) instead.
    const withFrames = [
      '[Parsed_ebur128_0 @ 0x1] t: 0.1  TARGET:-23 LUFS  M:-120.7 S:-120.7  I: -70.0 LUFS  LRA: 0.0 LU  TPK: 2.5 1.4 dBFS',
      '[Parsed_ebur128_0 @ 0x1] t: 0.4  TARGET:-23 LUFS  M:  -5.2 S:-120.7  I:  -5.2 LUFS  LRA: 0.0 LU  TPK: 2.5 1.7 dBFS',
      summary
        .replace('I:         -14.7 LUFS', 'I:          -6.2 LUFS')
        .replace('LRA:         7.6 LU', 'LRA:         5.2 LU')
        .replace('Peak:       -0.5 dBFS', 'Peak:        2.5 dBFS'),
    ].join('\n')
    expect(parseLoudness(withFrames)).toEqual({
      integratedLufs: -6.2,
      truePeakDb: 2.5,
      lra: 5.2,
      threshold: -25,
    })
  })
})

describe('parseAstats', () => {
  // astats prints a per-channel block then an Overall block; each line carries a
  // "[Parsed_astats_0 @ ...] " prefix the parser must strip. Channel RMS gives the
  // L/R balance; the Overall DC offset flags a biased capture.
  const stats = [
    '[Parsed_astats_0 @ 0x1] Channel: 1',
    '[Parsed_astats_0 @ 0x1] DC offset: 0.000035',
    '[Parsed_astats_0 @ 0x1] RMS level dB: -15.933728',
    '[Parsed_astats_0 @ 0x1] Channel: 2',
    '[Parsed_astats_0 @ 0x1] DC offset: 0.000026',
    '[Parsed_astats_0 @ 0x1] RMS level dB: -16.689935',
    '[Parsed_astats_0 @ 0x1] Overall',
    '[Parsed_astats_0 @ 0x1] DC offset: 0.000040',
    '[Parsed_astats_0 @ 0x1] Peak level dB: -0.154044',
    '[Parsed_astats_0 @ 0x1] RMS level dB: -16.295393',
    '[Parsed_astats_0 @ 0x1] Noise floor dB: -45.202488',
  ].join('\n')

  it('derives balance from per-channel RMS, and DC/crest/noise floor from the Overall block', () => {
    const r = parseAstats(stats)
    expect(r?.balanceDb).toBeCloseTo(0.756, 2)
    expect(r?.dcOffset).toBeCloseTo(0.00004, 5)
    // crest = Overall peak − Overall RMS = -0.154 − (-16.295)
    expect(r?.crestDb).toBeCloseTo(16.141, 2)
    expect(r?.noiseFloorDb).toBeCloseTo(-45.2, 1)
  })

  it('reports a null balance for mono, where there is no second channel to compare', () => {
    const mono = [
      '[Parsed_astats_0 @ 0x1] Channel: 1',
      '[Parsed_astats_0 @ 0x1] DC offset: 0.001',
      '[Parsed_astats_0 @ 0x1] RMS level dB: -14.0',
      '[Parsed_astats_0 @ 0x1] Overall',
      '[Parsed_astats_0 @ 0x1] DC offset: 0.001',
      '[Parsed_astats_0 @ 0x1] RMS level dB: -14.0',
    ].join('\n')
    expect(parseAstats(mono)?.balanceDb).toBeNull()
  })

  it('takes the absolute DC offset, since a negative bias is just as wrong as a positive one', () => {
    const negative = stats.replace('DC offset: 0.000040', 'DC offset: -0.030000')
    expect(parseAstats(negative)?.dcOffset).toBeCloseTo(0.03, 4)
  })

  // The reported AIFF bug: a dead channel reads "-inf" and DC prints "nan", which
  // used to surface as "−∞ dB" and "NaN%". Both must be dropped to null and hidden.
  it('drops non-finite readings (a silent channel reading -inf, a nan DC offset) instead of showing −∞/NaN', () => {
    const broken = [
      '[Parsed_astats_0 @ 0x1] Channel: 1',
      '[Parsed_astats_0 @ 0x1] RMS level dB: -14.0',
      '[Parsed_astats_0 @ 0x1] Channel: 2',
      '[Parsed_astats_0 @ 0x1] RMS level dB: -inf',
      '[Parsed_astats_0 @ 0x1] Overall',
      '[Parsed_astats_0 @ 0x1] DC offset: nan',
      '[Parsed_astats_0 @ 0x1] RMS level dB: -14.0',
    ].join('\n')
    const r = parseAstats(broken)
    expect(r?.balanceDb).toBeNull()
    expect(r?.dcOffset).toBeNull()
  })

  describe('silentChannel', () => {
    const twoChannels = (first: string, second: string): string =>
      [
        '[Parsed_astats_0 @ 0x1] Channel: 1',
        `[Parsed_astats_0 @ 0x1] RMS level dB: ${first}`,
        '[Parsed_astats_0 @ 0x1] Channel: 2',
        `[Parsed_astats_0 @ 0x1] RMS level dB: ${second}`,
        '[Parsed_astats_0 @ 0x1] Overall',
        '[Parsed_astats_0 @ 0x1] RMS level dB: -14.0',
      ].join('\n')

    it('names the right channel when only the second one reads -inf', () => {
      const r = parseAstats(twoChannels('-14.0', '-inf'))
      expect(r?.silentChannel).toBe('right')
      expect(r?.balanceDb).toBeNull()
    })

    it('names the left channel when only the first one reads -inf', () => {
      const r = parseAstats(twoChannels('-inf', '-14.0'))
      expect(r?.silentChannel).toBe('left')
      expect(r?.balanceDb).toBeNull()
    })

    it('says nothing for mono, where one channel cannot be the silent one of a pair', () => {
      const mono = [
        '[Parsed_astats_0 @ 0x1] Channel: 1',
        '[Parsed_astats_0 @ 0x1] RMS level dB: -inf',
        '[Parsed_astats_0 @ 0x1] Overall',
      ].join('\n')
      expect(parseAstats(mono)?.silentChannel).toBeNull()
    })

    it('says nothing when both channels are silent, since neither one is the odd one', () => {
      expect(parseAstats(twoChannels('-inf', '-inf'))?.silentChannel).toBeNull()
    })

    it('says nothing when both channels carry signal', () => {
      expect(parseAstats(twoChannels('-14.0', '-15.0'))?.silentChannel).toBeNull()
    })

    it('says nothing for more than two channels', () => {
      const three = [
        '[Parsed_astats_0 @ 0x1] Channel: 1',
        '[Parsed_astats_0 @ 0x1] RMS level dB: -14.0',
        '[Parsed_astats_0 @ 0x1] Channel: 2',
        '[Parsed_astats_0 @ 0x1] RMS level dB: -inf',
        '[Parsed_astats_0 @ 0x1] Channel: 3',
        '[Parsed_astats_0 @ 0x1] RMS level dB: -14.0',
        '[Parsed_astats_0 @ 0x1] Overall',
      ].join('\n')
      expect(parseAstats(three)?.silentChannel).toBeNull()
    })
  })

  it('returns null when no astats block is present so the caller hides the checks', () => {
    expect(parseAstats('ffmpeg version 7.0\n')).toBeNull()
  })

  it('reads how many samples sit at the peak, the trace a limiter leaves', () => {
    const stderr = [
      '[Parsed_astats_0 @ 0x1] Overall',
      '[Parsed_astats_0 @ 0x1] Peak level dB: -0.940000',
      '[Parsed_astats_0 @ 0x1] RMS level dB: -11.670050',
      '[Parsed_astats_0 @ 0x1] Peak count: 1978.000000',
    ].join('\n')
    expect(parseAstats(stderr)?.peakCount).toBe(1978)
  })

  it('leaves the peak count unknown when astats does not print it', () => {
    const stderr = '[Parsed_astats_0 @ 0x1] Overall\n[Parsed_astats_0 @ 0x1] RMS level dB: -12'
    expect(parseAstats(stderr)?.peakCount).toBeNull()
  })
})

describe('coverArgs', () => {
  it('extracts the first embedded picture as a still image, dropping audio', () => {
    const args = coverArgs('/in.flac', '/out.jpg')
    expect(args).toContain('-an')
    expect(args).toContain('/in.flac')
    expect(args[args.length - 1]).toBe('/out.jpg')
    const i = args.indexOf('-map')
    expect(args[i + 1]).toBe('0:v:0')
    expect(args).not.toContain('-vf')
  })

  // The renderer keeps the import-time extract for the whole session, so it must be a
  // bounded thumbnail — a 3000px JPEG per row adds up to hundreds of MB on a big
  // crate. The cap keeps the aspect ratio and never upscales smaller art.
  it('caps the extracted picture to a thumbnail when a max size is given', () => {
    const args = coverArgs('/in.flac', '/out.jpg', 512)
    const i = args.indexOf('-vf')
    expect(args[i + 1]).toBe(
      "scale='min(512,iw)':'min(512,ih)':force_original_aspect_ratio=decrease",
    )
    expect(args[args.length - 1]).toBe('/out.jpg')
  })
})

describe('tagsFromProbe', () => {
  // Reported 14/09/2026 with a screenshot: the Year box read
  // "2020-12-01T00:00:00+01:00". The WAV really does carry that in its `date` tag (read
  // straight off the file), and the year field showed it verbatim. The time of day is
  // never part of a release date; the date itself is kept for the user who asked for it
  // (the IPC boundary cuts it to the year for everyone else).
  it('keeps the date but drops the time when the file dates a track with a timestamp', () => {
    const m = tagsFromProbe({
      format: { tags: { date: '2020-12-01T00:00:00+01:00' } },
    })
    expect(m.year).toBe('2020-12-01')
  })

  // An M4A has no star rating Surco reads: its `rating` is the iTunes content advisory
  // (0 none, 1/4 Explicit, 2 Clean). Read as stars, every clean track came up 2 stars
  // and every explicit one 1 or 4, ratings the user never gave.
  it('does not read an M4A content advisory as stars', () => {
    const m = tagsFromProbe({
      format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', tags: { rating: '2' } },
    })
    expect(m.rating).toBe('')
  })

  it('keeps a plain full date whole', () => {
    expect(tagsFromProbe({ format: { tags: { date: '2024-03-01' } } }).year).toBe('2024-03-01')
  })

  it('keeps only the year from a partial date', () => {
    expect(tagsFromProbe({ format: { tags: { date: '2024-03' } } }).year).toBe('2024')
  })

  // A bare year is the common case and must pass through untouched.
  it('leaves a four-digit year alone', () => {
    expect(tagsFromProbe({ format: { tags: { date: '1999' } } }).year).toBe('1999')
  })

  // Anything that does not start with a year is left as it is rather than guessed at: an
  // empty box would lose data the file really holds, and the user can still read it.
  it('leaves a date it cannot read as a year alone', () => {
    expect(tagsFromProbe({ format: { tags: { date: 'circa 1998' } } }).year).toBe('circa 1998')
  })

  it('reads every metadata field from the container format tags', () => {
    const m = tagsFromProbe({
      format: {
        tags: {
          title: 'Till I Come',
          artist: 'ATB',
          album: 'Movin Melodies',
          album_artist: 'ATB',
          date: '1999',
          genre: 'Trance',
          grouping: 'Set A',
          comment: 'vinyl rip',
          track: '3/12',
          // advanced tags re-read from the frames we write: TBPM/TKEY/TPUB/TPOS/
          // TPE4 and the de-facto TXXX:CATALOGNUMBER
          TBPM: '138',
          TKEY: '8A',
          publisher: 'Kontor',
          CATALOGNUMBER: 'KON123',
          disc: '2',
          TPE4: 'Airscape',
          DISCOGS_RELEASE_ID: '123456',
          RATING: 'traktor@native-instruments.de|204|0',
          composer: 'André Tanneberger',
          TSRC: 'DEA449900124',
          TIT3: 'Club Mix',
          TORY: '1998',
          TOPE: 'Three Drives',
          TEXT: 'A. Lyricist',
          TPE3: 'B. Conductor',
          MOOD: 'Dark',
          ENERGY: '4',
          // The collector fields, under the names mp3tag writes — reading them back is
          // what makes a library tagged with that tool and one tagged here agree.
          STYLE: 'Deep House',
          COUNTRY: 'Germany',
          MEDIATYPE: 'Vinyl, 12"',
          DISCOGS_RELEASE_URL: 'https://www.discogs.com/release/123456',
          QUALITY: 'Doubtful',
        },
      },
    })
    expect(m).toEqual({
      title: 'Till I Come',
      artist: 'ATB',
      album: 'Movin Melodies',
      albumArtist: 'ATB',
      year: '1999',
      genre: 'Trance',
      grouping: 'Set A',
      comment: 'vinyl rip',
      trackNumber: '3',
      trackTotal: '12',
      discNumber: '2',
      discTotal: '',
      copyright: '',
      encodedBy: '',
      bpm: '138',
      key: '8A',
      publisher: 'Kontor',
      catalogNumber: 'KON123',
      remixArtist: 'Airscape',
      discogsReleaseId: '123456',
      rating: '4',
      composer: 'André Tanneberger',
      isrc: 'DEA449900124',
      mixName: 'Club Mix',
      originalYear: '1998',
      originalArtist: 'Three Drives',
      lyricist: 'A. Lyricist',
      conductor: 'B. Conductor',
      compilation: '',
      mood: 'Dark',
      energy: '4',
      style: 'Deep House',
      country: 'Germany',
      mediaType: 'Vinyl, 12"',
      discogsUrl: 'https://www.discogs.com/release/123456',
      quality: 'Doubtful',
    })
  })

  // ffprobe names ID3's conductor frame (TPE3) "performer". On a FLAC, PERFORMER is the
  // performer credit, a different field: reading it as the conductor would put the wrong
  // name in the editor, and the writer clears every alias it reads.
  it('reads "performer" as the conductor on an ID3 container only', () => {
    const tags = { performer: 'B. Conductor' }
    expect(tagsFromProbe({ format: { format_name: 'mp3', tags } }).conductor).toBe('B. Conductor')
    expect(tagsFromProbe({ format: { format_name: 'aiff', tags } }).conductor).toBe('B. Conductor')
    expect(
      tagsFromProbe({ format: { format_name: 'flac', tags: { PERFORMER: 'X' } } }).conductor,
    ).toBe('')
  })

  it('reads the Vorbis comment names a FLAC export carries', () => {
    // the same fields under their FLAC names must land in the same metadata keys
    const m = tagsFromProbe({
      format: {
        tags: {
          COMPOSER: 'André Tanneberger',
          ISRC: 'DEA449900124',
          SUBTITLE: 'Club Mix',
          ORIGINALYEAR: '1998',
        },
      },
    })
    expect(m.composer).toBe('André Tanneberger')
    expect(m.isrc).toBe('DEA449900124')
    expect(m.mixName).toBe('Club Mix')
    expect(m.originalYear).toBe('1998')
  })

  it('reads the label/catalog/track spellings legacy taggers wrote as fallbacks', () => {
    // Real-world FLACs arrive with LABELNO/ALBUMARTIST2/TRACKNUM comments from older
    // taggers; reading them keeps the editor from showing blank fields for data the
    // file plainly carries (and the writer clears these same keys).
    const m = tagsFromProbe({
      format: {
        tags: { LABELNO: 'KON123', ALBUMARTIST2: 'ATB', TRACKNUM: '7' },
      },
    })
    expect(m.catalogNumber).toBe('KON123')
    expect(m.albumArtist).toBe('ATB')
    expect(m.trackNumber).toBe('7')
  })

  // TAG_FIELDS documents "first non-empty wins" for a field's alias list (year's is
  // ['date', 'year'], date first). A file passed between two taggers over its life can
  // carry a blanked-out DATE comment left by one of them alongside a real YEAR value
  // from another — the higher-priority alias existing-but-empty must not shadow real
  // data sitting in the fallback.
  it('skips an empty higher-priority alias and falls through to a non-empty fallback', () => {
    const m = tagsFromProbe({ format: { tags: { DATE: '', YEAR: '1999' } } })
    expect(m.year).toBe('1999')
  })

  // The inverse must still hold: when the higher-priority alias actually has data,
  // it wins over the fallback even if that fallback exists too.
  it('still prefers the higher-priority alias when both are present', () => {
    const m = tagsFromProbe({ format: { tags: { DATE: '2001', YEAR: '1999' } } })
    expect(m.year).toBe('2001')
  })

  it('reads the compilation flag as set only when the tag is a literal 1', () => {
    // iTunes writes TCMP=1 when set; a 0 (or junk) must read as unset so the
    // checkbox never shows ticked for a file that isn't a compilation
    expect(tagsFromProbe({ format: { tags: { TCMP: '1' } } }).compilation).toBe('1')
    expect(tagsFromProbe({ format: { tags: { compilation: '0' } } }).compilation).toBe('')
  })

  it('reads the energy tag verbatim, whatever scale wrote it', () => {
    // There is no one energy scale: Mixed In Key writes 1-10, other taggers 1-5, some a
    // word. Surco does not own this field — it carries it. Anything else would mean a
    // convert silently dropping the 8 a Mixed In Key user had already put there, which is
    // exactly the loss this field exists to stop.
    expect(tagsFromProbe({ format: { tags: { ENERGY: '4' } } }).energy).toBe('4')
    expect(tagsFromProbe({ format: { tags: { ENERGY: '8' } } }).energy).toBe('8')
    expect(tagsFromProbe({ format: { tags: { ENERGY: 'high' } } }).energy).toBe('high')
  })

  it('prefers ENERGYLEVEL over an ENERGY frame holding a foreign blob', () => {
    // Platinum Notes stashes its own base64 payload in TXXX "ENERGY" while leaving the
    // human 1-10 level in ENERGYLEVEL, the name Mixed In Key and Traktor actually read.
    // Reading ENERGY first painted that blob into the editor's energy box, and saving
    // wrote it back as if the user had typed it. The readable level has to win whenever
    // both are present.
    const m = tagsFromProbe({
      format: { tags: { ENERGY: 'eyJhbGciOiJIUzI1NiJ9.blob.xxx', ENERGYLEVEL: '7' } },
    })
    expect(m.energy).toBe('7')
  })

  it('still reads a lone ENERGY frame that carries a real level', () => {
    // The Mixed In Key-only files that made ENERGY the primary alias must keep working:
    // preferring ENERGYLEVEL must not mean ignoring ENERGY when it is all there is.
    expect(tagsFromProbe({ format: { tags: { ENERGY: '8' } } }).energy).toBe('8')
  })

  it('reads the key and BPM off an ID3v2.2 tag, which ffprobe leaves untranslated', () => {
    // ID3v2.2 names frames with three letters, not four. ffprobe maps the common ones onto
    // its own names (TT2 -> title, TP1 -> artist) but passes TKE and TBP through verbatim,
    // so without these aliases an old v2.2 rip lands in the editor with its title and artist
    // filled and the two fields a DJ actually sorts by — key and BPM — silently empty.
    const m = tagsFromProbe({ format: { tags: { TKE: '8A', TBP: '128' } } })
    expect(m.key).toBe('8A')
    expect(m.bpm).toBe('128')
  })

  it('still prefers the v2.3/v2.4 frame when a file carries both spellings', () => {
    // A file retagged by a modern tool can keep the old three-letter frame beside the new
    // one. The current frame is the one the user's tagger just wrote, so it has to win.
    const m = tagsFromProbe({
      format: { tags: { TKE: '8A', TKEY: '5A', TBP: '128', TBPM: '140' } },
    })
    expect(m.key).toBe('5A')
    expect(m.bpm).toBe('140')
  })

  it('matches tag keys case-insensitively across muxers', () => {
    // WAV/AIFF muxers emit upper- or mixed-case keys; the values must still land
    const m = tagsFromProbe({ format: { tags: { TITLE: 'X', Artist: 'Y', ALBUM_ARTIST: 'Z' } } })
    expect(m.title).toBe('X')
    expect(m.artist).toBe('Y')
    expect(m.albumArtist).toBe('Z')
  })

  it('keeps only the index when the track tag carries an "n/total" pair', () => {
    // zero-padding later strips non-digits, so a raw "3/12" would corrupt to "312"
    expect(tagsFromProbe({ format: { tags: { track: '3/12' } } }).trackNumber).toBe('3')
  })

  it('falls back to stream tags when the container carries none at format level', () => {
    const m = tagsFromProbe({ streams: [{ tags: { title: 'From Stream' } }] })
    expect(m.title).toBe('From Stream')
  })

  it('ignores tags on the attached-picture stream', () => {
    // FLAC exposes the embedded art's "Cover (front)" description as a comment tag on
    // the picture (video) stream; reading it would stamp every track with a bogus
    // comment whenever it carries cover art.
    const m = tagsFromProbe({
      format: { tags: { title: 'Snap Ya Fingaz' } },
      streams: [
        { codec_type: 'audio' },
        { codec_type: 'video', tags: { comment: 'Cover (front)' } },
      ],
    })
    expect(m.title).toBe('Snap Ya Fingaz')
    expect(m.comment).toBe('')
  })

  it('returns empty strings for every absent tag', () => {
    expect(tagsFromProbe({})).toEqual({
      title: '',
      artist: '',
      album: '',
      albumArtist: '',
      year: '',
      genre: '',
      grouping: '',
      comment: '',
      trackNumber: '',
      discNumber: '',
      bpm: '',
      key: '',
      publisher: '',
      catalogNumber: '',
      remixArtist: '',
      discogsReleaseId: '',
      rating: '',
      composer: '',
      isrc: '',
      mixName: '',
      originalYear: '',
      originalArtist: '',
      lyricist: '',
      conductor: '',
      trackTotal: '',
      discTotal: '',
      copyright: '',
      encodedBy: '',
      compilation: '',
      mood: '',
      energy: '',
      style: '',
      country: '',
      mediaType: '',
      discogsUrl: '',
      quality: '',
    })
  })
})

describe('foreignTagsFromFfmetadata', () => {
  it('parsea las claves no gestionadas y omite header, comentarios, encoder y gestionados', () => {
    const dump = [
      ';FFMETADATA1',
      'title=Original',
      'artist=Artista',
      'SERATO_MARKERS_V2=YXBwbGlj',
      'TRAKTOR4=dlVHblob',
      '#un comentario',
      'MUSICBRAINZ_TRACKID=7c2136cc',
      'encoder=Lavf60.16.100',
    ].join('\n')
    const foreign = foreignTagsFromFfmetadata(dump)
    const names = foreign.map((t) => t.name)
    expect(names).toEqual(['SERATO_MARKERS_V2', 'TRAKTOR4', 'MUSICBRAINZ_TRACKID'])
    expect(foreign[0].value).toBe('YXBwbGlj')
  })

  it('deshace el escape ffmetadata de los caracteres reservados en el valor', () => {
    const foreign = foreignTagsFromFfmetadata('FOREIGN_NOTE=a\\=b\\;c')
    expect(foreign).toEqual([{ name: 'FOREIGN_NOTE', value: 'a=b;c' }])
  })

  // Un mix con capítulos ID3 CHAP vuelca cada capítulo en su sección tras las globales.
  // Sus TIMEBASE, START y END salían en «Otras etiquetas» como si fueran del fichero, y
  // «Vaciar todo» los mandaba borrar como etiquetas globales.
  it('deja de leer en la primera sección, como los capítulos de un mix', () => {
    const dump = [
      ';FFMETADATA1',
      'title=Mix',
      'MUSICBRAINZ_TRACKID=7c2136cc',
      '[CHAPTER]',
      'TIMEBASE=1/1000',
      'START=0',
      'END=4975',
      'title=Intro',
      'CHAPTER_NOTE=solo del capítulo',
    ].join('\n')
    expect(foreignTagsFromFfmetadata(dump).map((t) => t.name)).toEqual(['MUSICBRAINZ_TRACKID'])
  })

  // El muxer no escapa «[» en las claves: un TXXX «[DJ] Notes» sale tal cual delante de
  // las demás globales (medido con ffmpeg-static). Cortar ahí perdía VINYLCONDITION y la
  // siguiente conversión borraba VG+ del fichero.
  it('sigue leyendo tras una clave global que empieza por corchete', () => {
    const dump = [
      ';FFMETADATA1',
      'title=Mix',
      '[DJ] Notes=warmup',
      'VINYLCONDITION=VG+',
      'encoder=Lavf60.3.100',
      '[CHAPTER]',
      'TIMEBASE=1/1000',
      'START=0',
    ].join('\n')
    expect(foreignTagsFromFfmetadata(dump)).toEqual([
      { name: '[DJ] Notes', value: 'warmup' },
      { name: 'VINYLCONDITION', value: 'VG+' },
    ])
  })

  // ffmpeg nombra «performer» el TPE3 de un ID3, que Surco ya lee como director. En
  // «Otras etiquetas» salía repetido junto al campo; en un FLAC es otro crédito y se queda.
  it('omite el alias del director en un ID3 y lo conserva en los demás', () => {
    const dump = [';FFMETADATA1', 'performer=Karajan', 'VINYLCONDITION=VG+'].join('\n')
    expect(foreignTagsFromFfmetadata(dump, 'mp3').map((t) => t.name)).toEqual(['VINYLCONDITION'])
    expect(foreignTagsFromFfmetadata(dump, 'flac').map((t) => t.name)).toEqual([
      'performer',
      'VINYLCONDITION',
    ])
  })

  it('une un valor que continúa en la línea siguiente con backslash', () => {
    const foreign = foreignTagsFromFfmetadata('FOREIGN_MULTI=línea uno\\\nlínea dos')
    expect(foreign).toEqual([{ name: 'FOREIGN_MULTI', value: 'línea uno\nlínea dos' }])
  })
})

describe('propertiesFromProbe', () => {
  const file = {
    sizeBytes: 58_400_000,
    createdMs: 1_700_000_000_000,
    modifiedMs: 1_700_000_500_000,
  }

  it('maps a 16-bit stereo WAV stream and container into display properties', () => {
    const p = propertiesFromProbe(
      {
        streams: [
          {
            codec_name: 'pcm_s16le',
            bits_per_sample: 16,
            sample_rate: '44100',
            channels: 2,
          },
        ],
        format: { format_name: 'wav', bit_rate: '1411200', size: '58400000' },
      },
      file,
    )
    expect(p).toEqual({
      codec: 'pcm_s16le',
      container: 'wav',
      sampleRateHz: 44100,
      bitDepth: 16,
      channels: 2,
      bitrateKbps: 1411,
      sizeBytes: 58_400_000,
      createdMs: 1_700_000_000_000,
      modifiedMs: 1_700_000_500_000,
      tagFormats: [],
    })
  })

  it('carries the sniffed tag formats through onto the result', () => {
    const p = propertiesFromProbe({ streams: [{}], format: {} }, file, ['ID3v2.3', 'INFO'])
    expect(p.tagFormats).toEqual(['ID3v2.3', 'INFO'])
  })

  it('reports a null bit depth for lossy streams that omit bits_per_raw_sample', () => {
    // MP3/AAC have no fixed sample size, so ffprobe leaves the field out; the UI then
    // hides the bit-depth row rather than inventing a "0 Bit" reading.
    const p = propertiesFromProbe(
      { streams: [{ codec_name: 'mp3', sample_rate: '44100', channels: 2 }], format: {} },
      file,
    )
    expect(p.bitDepth).toBeNull()
  })

  it('reads a FLAC depth from bits_per_raw_sample, where ffprobe reports bits_per_sample as 0', () => {
    const p = propertiesFromProbe(
      {
        streams: [{ codec_name: 'flac', bits_per_sample: 0, bits_per_raw_sample: '24' }],
        format: {},
      },
      file,
    )
    expect(p.bitDepth).toBe(24)
  })

  it('still reports no depth for an MP3 whose bits_per_sample ffprobe prints as 0', () => {
    const p = propertiesFromProbe(
      { streams: [{ codec_name: 'mp3', bits_per_sample: 0 }], format: {} },
      file,
    )
    expect(p.bitDepth).toBeNull()
  })

  it('keeps only the first name when the container reports an alias list', () => {
    // ffprobe prints comma-joined names for multi-format demuxers (e.g. "aiff" alone
    // but "mov,mp4,m4a,..." for MP4); we show the primary one.
    const p = propertiesFromProbe(
      { streams: [{ codec_name: 'alac' }], format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2' } },
      file,
    )
    expect(p.container).toBe('mov')
  })

  // The container rate is size*8/duration, so embedded artwork and tags inflate it: a
  // 320k CBR MP3 with a 99 KB cover read 347 kbps, and that figure is what the format
  // label shows and what Surco writes as BitRate into rekordbox and VirtualDJ rows.
  it('prefers the audio stream bitrate over the container rate inflated by artwork', () => {
    const p = propertiesFromProbe(
      {
        streams: [{ codec_name: 'mp3', bit_rate: '320000' }],
        format: { format_name: 'mp3', bit_rate: '346631' },
      },
      file,
    )
    expect(p.bitrateKbps).toBe(320)
  })

  it('falls back to the stream bitrate when the container omits one, else null', () => {
    const fromStream = propertiesFromProbe({ streams: [{ bit_rate: '320000' }], format: {} }, file)
    expect(fromStream.bitrateKbps).toBe(320)
    const none = propertiesFromProbe({ streams: [{}], format: {} }, file)
    expect(none.bitrateKbps).toBeNull()
  })

  it('takes file size and timestamps from the filesystem stat, not the container', () => {
    const p = propertiesFromProbe(
      { streams: [{}], format: { size: '999' } },
      { sizeBytes: 58_400_000, createdMs: 1_700_000_000_000, modifiedMs: 1_700_000_500_000 },
    )
    expect(p.sizeBytes).toBe(58_400_000)
    expect(p.createdMs).toBe(1_700_000_000_000)
    expect(p.modifiedMs).toBe(1_700_000_500_000)
  })
})

describe('planConversion with a corrected sample rate', () => {
  // 'corrected' is resolved to a concrete rate (or left alone) BEFORE planning,
  // by the caller that can afford the measurement. If it ever leaks this far,
  // the planner must treat it as 'source' rather than Number('corrected') = NaN.
  it('never resamples on the unresolved policy value', async () => {
    const probe = vi.fn(async () => ({
      codecName: 'flac',
      sampleFmt: 's16',
      bitsPerRawSample: 16,
      sampleRate: '48000',
      channels: 2,
    }))
    const plan = await planConversion('/in.flac', 'wav', probe, false, {
      sampleRate: 'corrected',
    })
    expect(plan.sampleRateHz).toBeUndefined()
  })
})

describe('buildSpectrum', () => {
  const deps = (over: Record<string, unknown> = {}) => ({
    probe: vi.fn(async () => ({ sampleRate: '44100' })),
    spectrogram: vi.fn(async () => 'data:image/png;base64,AAAA'),
    cutoff: vi.fn(async () => ({
      cutoffHz: 18000,
      processed: false,
      hasKnee: true,
      upsampled: false,
    })),
    shelf: vi.fn(async () => ({ shelfCutoffHz: null, kneeCutoffHz: null })),
    bits: vi.fn(async () => null),
    damaged: vi.fn(async () => false),
    ...over,
  })

  it('returns the image, measured cutoff and sample rate when everything succeeds', async () => {
    const res = await buildSpectrum('/in.flac', deps())
    expect(res.image).toBe('data:image/png;base64,AAAA')
    expect(res.cutoffHz).toBe(18000)
    expect(res.sampleRateHz).toBe(44100)
    expect(res.processed).toBe(false)
    expect(res.hasKnee).toBe(true)
    expect(res.upsampled).toBe(false)
    expect(res.cutoffError).toBeUndefined()
  })

  // An .m4a holds AAC or ALAC, and only the stream says which: without it a healthy AAC
  // was graded on the lossless scale and its encoder lowpass came out "Bad quality".
  it('carries the codec the probe read, so the container can be told apart', async () => {
    const res = await buildSpectrum(
      '/in.m4a',
      deps({ probe: vi.fn(async () => ({ sampleRate: '44100', codecName: 'aac' })) }),
    )
    expect(res.codec).toBe('aac')
  })

  it('carries the processed, knee and upsample flags through, so the verdict reads the real signals', async () => {
    const res = await buildSpectrum(
      '/in.flac',
      deps({
        cutoff: vi.fn(async () => ({
          cutoffHz: 16000,
          processed: true,
          hasKnee: false,
          upsampled: true,
        })),
      }),
    )
    expect(res.cutoffHz).toBe(16000)
    expect(res.processed).toBe(true)
    expect(res.hasKnee).toBe(false)
    expect(res.upsampled).toBe(true)
  })

  // Measured over the library sweeps, the flat shelf produced no confirmed reprocessed
  // file and fired on limited club masters, so it can no longer pass a verdict: it is
  // kept as an inconclusive observation, and the codec pass alone draws the line.
  it('keeps a flat HF shelf as an observation, never a processed verdict or a moved cutoff', async () => {
    const res = await buildSpectrum(
      '/in.flac',
      deps({
        cutoff: vi.fn(async () => ({
          cutoffHz: 22050,
          processed: false,
          hasKnee: false,
          upsampled: false,
        })),
        shelf: vi.fn(async () => ({ shelfCutoffHz: 16000, kneeCutoffHz: null })),
      }),
    )
    expect(res.processed).toBe(false)
    expect(res.cutoffHz).toBe(22050)
    expect(res.flatShelf).toBe(true)
  })

  // The captions argue the verdict with measured numbers, so the numbers the
  // detectors already computed must survive the trip instead of being discarded.
  it('passes the measured wall step through, so the caption can show its decibels', async () => {
    const res = await buildSpectrum(
      '/in.flac',
      deps({
        cutoff: vi.fn(async () => ({
          cutoffHz: 16000,
          processed: false,
          hasKnee: true,
          upsampled: false,
          fineStepDb: 43.2,
        })),
      }),
    )
    expect(res.fineStepDb).toBe(43.2)
  })

  it('passes the roughness teeth and hump evidence through untouched', async () => {
    const res = await buildSpectrum(
      '/in.flac',
      deps({
        cutoff: vi.fn(async () => ({
          cutoffHz: 16500,
          processed: true,
          hasKnee: false,
          upsampled: false,
          teethCount: 3,
          teethFromHz: 17500,
          teethToHz: 20000,
          humpPeakHz: 19000,
        })),
      }),
    )
    expect(res.teethCount).toBe(3)
    expect(res.teethFromHz).toBe(17500)
    expect(res.teethToHz).toBe(20000)
    expect(res.humpPeakHz).toBe(19000)
  })

  it('marks a seen shelf as flatShelf, and never when the codec pass already ruled', async () => {
    // The flat-shelf line must only ever describe what the shelf probe saw on its
    // own; when the codec pass found the manipulation itself, its own teeth/hump
    // evidence speaks and the shelf flag would mislabel it.
    const shelfDecided = await buildSpectrum(
      '/in.flac',
      deps({
        shelf: vi.fn(async () => ({ shelfCutoffHz: 16000, kneeCutoffHz: null })),
        cutoff: vi.fn(async () => ({
          cutoffHz: 22050,
          processed: false,
          hasKnee: false,
          upsampled: false,
        })),
      }),
    )
    expect(shelfDecided.flatShelf).toBe(true)

    const codecRuled = await buildSpectrum(
      '/in.flac',
      deps({
        shelf: vi.fn(async () => ({ shelfCutoffHz: 16000, kneeCutoffHz: null })),
        cutoff: vi.fn(async () => ({
          cutoffHz: 15000,
          processed: true,
          hasKnee: false,
          upsampled: false,
        })),
      }),
    )
    expect(codecRuled.flatShelf).toBeUndefined()
  })

  // The padding verdict rides the same cached analysis as the spectrum, so the
  // probe's answer must survive the build untouched, and a failed probe must
  // cost nothing but the note (the image and codec verdict still stand).
  it('passes the bit-usage verdict through, and absorbs a failed bits probe', async () => {
    const res = await buildSpectrum(
      '/in.flac',
      deps({ bits: vi.fn(async () => ({ usage: 'padded16', lowBytePct: 0 })) }),
    )
    expect(res.bitsUsage).toBe('padded16')
    expect(res.bitsLowPct).toBe(0)

    const failed = await buildSpectrum(
      '/in.flac',
      deps({ bits: vi.fn(async () => Promise.reject(new Error('boom'))) }),
    )
    expect(failed.bitsUsage).toBeUndefined()
    expect(failed.image).toBe('data:image/png;base64,AAAA')
  })

  it('carries the damage verdict so a truncated file never reads as healthy, and absorbs a failed check', async () => {
    const res = await buildSpectrum('/in.flac', deps({ damaged: vi.fn(async () => true) }))
    expect(res.damaged).toBe(true)

    const failed = await buildSpectrum(
      '/in.flac',
      deps({ damaged: vi.fn(async () => Promise.reject(new Error('boom'))) }),
    )
    expect(failed.damaged).toBeUndefined()
    expect(failed.image).toBe('data:image/png;base64,AAAA')
  })

  it('keeps the codec pass cutoff when it already found manipulation, even if a shelf is also seen', async () => {
    const res = await buildSpectrum(
      '/in.flac',
      deps({
        cutoff: vi.fn(async () => ({
          cutoffHz: 15000,
          processed: true,
          hasKnee: false,
          upsampled: false,
        })),
        shelf: vi.fn(async () => ({ shelfCutoffHz: 16000, kneeCutoffHz: null })),
      }),
    )
    expect(res.processed).toBe(true)
    expect(res.cutoffHz).toBe(15000)
  })

  it('flags a codec wall the biquad pass smeared below its knee, via the FFT knee', async () => {
    // The biquad pass reads the smeared wall as a knee-free taper extending to 18 kHz
    // (graded "Good"); the FFT knee catches the real wall and must turn hasKnee on and
    // pull the cutoff down to it, so the verdict grades the file "Bad".
    const res = await buildSpectrum(
      '/in.flac',
      deps({
        cutoff: vi.fn(async () => ({
          cutoffHz: 18000,
          processed: false,
          hasKnee: false,
          upsampled: false,
          fineWall: true,
        })),
        shelf: vi.fn(async () => ({ shelfCutoffHz: null, kneeCutoffHz: 15000 })),
      }),
    )
    expect(res.processed).toBe(false)
    expect(res.hasKnee).toBe(true)
    expect(res.cutoffHz).toBe(15000)
  })

  it('does not take the FFT knee on faith when the fine bands show no codec wall', async () => {
    // A loud tech-house master rolls off 12 dB across 900 Hz near 19 kHz and keeps
    // content 30 dB down all the way to Nyquist: a mastering lowpass, not a codec. The
    // codec pass checks its own knee against the fine bands and drops it; the FFT knee
    // read the same ramp as a wall and, unchecked, flagged the file "Lossy source".
    const res = await buildSpectrum(
      '/in.flac',
      deps({
        cutoff: vi.fn(async () => ({
          cutoffHz: 19000,
          processed: false,
          hasKnee: false,
          upsampled: false,
          fineWall: false,
        })),
        shelf: vi.fn(async () => ({ shelfCutoffHz: null, kneeCutoffHz: 18000 })),
      }),
    )
    expect(res.hasKnee).toBe(false)
    expect(res.cutoffHz).toBe(19000)
  })

  it('still takes the FFT knee when the fine bands do show a codec wall', async () => {
    // The 192k whose coarse knee the codec pass rejects (its floor wobbles 6 dB at
    // -140 dB, read as "recovers") still collapses 65 dB through the fine bands. That
    // is what the FFT knee is for, so a confirmed wall keeps it.
    const res = await buildSpectrum(
      '/in.flac',
      deps({
        cutoff: vi.fn(async () => ({
          cutoffHz: 19000,
          processed: false,
          hasKnee: false,
          upsampled: false,
          fineWall: true,
        })),
        shelf: vi.fn(async () => ({ shelfCutoffHz: null, kneeCutoffHz: 19000 })),
      }),
    )
    expect(res.hasKnee).toBe(true)
    expect(res.cutoffHz).toBe(19000)
  })

  // With no knee of its own the codec pass reports how far the highs reach, not a wall. A
  // dark master falls 25 dB below its plateau by 17 kHz and still has its real wall at
  // 20 kHz, which the FFT knee and the fine bands both see. Taking the lower of the two
  // graded the reach on the codec scale and called the file "Transcode at 17.0 kHz", a
  // cut it does not have, where the wall alone grades it good.
  it('takes the FFT knee over the reach of the highs when the codec pass found no knee', async () => {
    const res = await buildSpectrum(
      '/in.flac',
      deps({
        cutoff: vi.fn(async () => ({
          cutoffHz: 17000,
          processed: false,
          hasKnee: false,
          upsampled: false,
          fineWall: true,
        })),
        shelf: vi.fn(async () => ({ shelfCutoffHz: null, kneeCutoffHz: 20000 })),
      }),
    )
    expect(res.hasKnee).toBe(true)
    expect(res.cutoffHz).toBe(20000)
  })

  // A knee the codec pass found itself is a wall too, so the lower of the two walls stands.
  it('keeps the lower wall when the codec pass and the FFT knee both found one', async () => {
    const res = await buildSpectrum(
      '/in.flac',
      deps({
        cutoff: vi.fn(async () => ({
          cutoffHz: 16000,
          processed: false,
          hasKnee: true,
          upsampled: false,
          fineWall: true,
        })),
        shelf: vi.fn(async () => ({ shelfCutoffHz: null, kneeCutoffHz: 19000 })),
      }),
    )
    expect(res.cutoffHz).toBe(16000)
  })

  // The shelf and the FFT knee read the same bands: a flat top is not a codec wall, and
  // letting the knee through here would turn an inconclusive shelf into a red lossy verdict.
  it('ignores the FFT knee when a shelf is seen, and still passes no processed verdict', async () => {
    const res = await buildSpectrum(
      '/in.flac',
      deps({
        cutoff: vi.fn(async () => ({
          cutoffHz: 22050,
          processed: false,
          hasKnee: false,
          upsampled: false,
        })),
        shelf: vi.fn(async () => ({ shelfCutoffHz: 16000, kneeCutoffHz: 15000 })),
      }),
    )
    expect(res.processed).toBe(false)
    expect(res.hasKnee).toBe(false)
    expect(res.cutoffHz).toBe(22050)
  })

  // The could-not-verify line answers a rate the upsample probe can check (Nyquist above its
  // upper band, so 48 kHz and up). A 44.1 kHz file has nothing to verify, even when the
  // cutoff pass failed.
  it.each([
    ['44100', 'native'],
    ['48000', 'unknown'],
    ['96000', 'unknown'],
  ])('reports resolution for a failed cutoff pass at %s Hz as %s', async (rate, expected) => {
    const res = await buildSpectrum(
      '/in.flac',
      deps({
        probe: vi.fn(async () => ({ sampleRate: rate })),
        cutoff: vi.fn(async () => {
          throw new Error('boom')
        }),
      }),
    )
    expect(res.resolution).toBe(expected)
  })

  it('still returns the image and codec verdict when the shelf probe fails', async () => {
    const boom = new Error('shelf decode failed')
    const res = await buildSpectrum(
      '/in.flac',
      deps({
        shelf: vi.fn(async () => {
          throw boom
        }),
      }),
    )
    expect(res.image).toBe('data:image/png;base64,AAAA')
    expect(res.cutoffHz).toBe(18000)
    expect(res.processed).toBe(false)
    expect(res.shelfError).toBe(boom)
    expect(res.cutoffError).toBeUndefined()
  })

  it('still returns the image, with a null cutoff, when cutoff analysis fails', async () => {
    // The cutoff pass is a fragile per-band filtergraph that writes and re-reads
    // temp files and has repeatedly broken on Windows. Its failure must never blank
    // a spectrogram image that generated fine — that is the whole point of decoupling
    // them; otherwise one Promise.all rejection hides the image the user came to see.
    // The cutoff comes back null (not a guessed value) so the UI hides the verdict.
    const boom = new Error('ffmpeg filtergraph: Invalid argument')
    const res = await buildSpectrum(
      '/in.flac',
      deps({
        cutoff: vi.fn(async () => {
          throw boom
        }),
      }),
    )
    expect(res.image).toBe('data:image/png;base64,AAAA')
    expect(res.cutoffHz).toBeNull()
    expect(res.processed).toBe(false)
    expect(res.cutoffError).toBe(boom)
  })

  // Browsing to the next track aborts the passes still running, and a slow share can time
  // one out. The build still succeeds on the image and cutoff, so it was cached with no
  // FFT knee, no padded16 and no damaged flag until the file changed: a transcode only
  // the knee caught read clean for good. A pass cut short measured nothing, unlike one
  // that failed on the file itself, which stays cacheable.
  it('keeps out of the cache a build whose secondary pass was aborted or timed out', async () => {
    const aborted = () =>
      Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })
    const timedOut = () => Object.assign(new Error('Command failed'), { killed: true })
    for (const pass of ['shelf', 'bits', 'damaged'])
      for (const reason of [aborted, timedOut]) {
        const built = await buildSpectrum(
          '/in.flac',
          deps({
            [pass]: vi.fn(async () => {
              throw reason()
            }),
          }),
        )
        expect(cacheableSpectrum(built).cutoffFailed, `${pass} ${reason.name}`).toBe(true)
      }
    const overrun = await buildSpectrum(
      '/in.flac',
      deps({
        shelf: vi.fn(async () => {
          throw new Error('overrun')
        }),
      }),
    )
    expect(cacheableSpectrum(overrun).cutoffFailed).toBe(false)
  })

  // The fine bands are what keep the FFT knee from reading a loud master's rolloff as a
  // codec wall (v17). With the codec pass failed nothing checked the knee, and a clean
  // FLAC showed "Lossy source" on that open and in the quality sweep.
  it('does not take the FFT knee when the codec pass failed and could not check it', async () => {
    const res = await buildSpectrum(
      '/in.flac',
      deps({
        cutoff: vi.fn(async () => {
          throw new Error('ffmpeg filtergraph: Invalid argument')
        }),
        shelf: vi.fn(async () => ({ shelfCutoffHz: null, kneeCutoffHz: 16000 })),
      }),
    )
    expect(res.cutoffHz).toBeNull()
    expect(res.hasKnee).toBe(false)
  })

  it('rejects when the image itself cannot be generated, since there is nothing to show', async () => {
    const boom = new Error('showspectrumpic failed')
    await expect(
      buildSpectrum(
        '/in.flac',
        deps({
          spectrogram: vi.fn(async () => {
            throw boom
          }),
        }),
      ),
    ).rejects.toBe(boom)
  })
})

describe('cacheableSpectrum', () => {
  const built = (over: Record<string, unknown> = {}) => ({
    image: 'data:image/png;base64,AAAA',
    cutoffHz: 18000,
    sampleRateHz: 44100,
    imageTopHz: 22050,
    processed: false,
    hasKnee: false,
    upsampled: false,
    resolution: 'native' as const,
    ...over,
  })

  // The build's error fields are live-compute diagnostics, never part of the result:
  // 0.70.0 persisted a shelfError whose payload was the decode child's entire stdout
  // (a 237 MB cache entry), and every later open re-parsed and re-logged it, freezing
  // the main process — the same beachball the slim-error fix was meant to end.
  it('drops the error fields so a failed pass can never be persisted into the cache', () => {
    const slim = cacheableSpectrum(
      built({ cutoffError: new Error('boom'), shelfError: new Error('overrun') }),
    )
    expect('cutoffError' in slim).toBe(false)
    expect('shelfError' in slim).toBe(false)
    expect(slim.image).toBe('data:image/png;base64,AAAA')
    expect(slim.cutoffHz).toBe(18000)
  })

  // The caller's shouldCache still needs to know the cutoff failed (a transient
  // failure must retry next open, not pin a null verdict for the file's life), so
  // the error collapses to a flag the predicate can read.
  it('flags a cutoff failure so the caller can refuse to pin the partial result', () => {
    expect(cacheableSpectrum(built()).cutoffFailed).toBe(false)
    expect(cacheableSpectrum(built({ cutoffError: new Error('boom') })).cutoffFailed).toBe(true)
    expect(cacheableSpectrum(built({ shelfError: new Error('overrun') })).cutoffFailed).toBe(false)
  })
})

// With no Xing header ffprobe divides the file size by the bitrate, tags at the end included. A
// cover written there by another program made the track minutes longer, and the row took it for
// other audio.
describe('readMeta length of an MP3 with no frame count', () => {
  it('does not move with the tags of the file', async () => {
    const testDir = mkdtempSync(join(tmpdir(), 'surco-noxing-'))
    const bare = join(testDir, 'noxing.mp3')
    execFileSync(ffmpegStatic as string, [
      ...['-y', '-f', 'lavfi', '-i', 'anoisesrc=d=10:a=0.4', '-c:a', 'libmp3lame', '-q:a', '2'],
      ...['-write_xing', '0', '-id3v2_version', '0', bare],
    ])
    const audio = readFileSync(bare)
    const art = Buffer.alloc(300_000, 7)
    const id3v1 = Buffer.concat([Buffer.from('TAG'), Buffer.alloc(125, 32)])
    const item = Buffer.concat([...[Buffer.alloc(8), Buffer.from('Cover Art (Front)\0'), art]])
    item.writeUInt32LE(art.length, 0)
    item.writeUInt32LE(2, 4)
    const ape = (flags: number) => {
      const head = Buffer.alloc(32)
      head.write('APETAGEX', 0, 'latin1')
      head.writeUInt32LE(2000, 8)
      head.writeUInt32LE(item.length + 32, 12)
      head.writeUInt32LE(1, 16)
      head.writeUInt32LE(flags, 20)
      return head
    }
    const apeTag = Buffer.concat([ape(0xa0000000), item, ape(0x80000000)])
    const id3v2 = Buffer.concat([
      Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 2, 0]),
      Buffer.alloc(256),
    ])
    const plain = (await readMeta(bare)).duration as number
    const variants = {
      id3v1: [audio, id3v1],
      ape: [audio, apeTag],
      all: [id3v2, audio, apeTag, id3v1],
    }
    for (const [name, parts] of Object.entries(variants)) {
      const file = join(testDir, `noxing-${name}.mp3`)
      writeFileSync(file, Buffer.concat(parts))
      const read = await readMeta(file)
      expect(Math.abs((read.duration as number) - plain), name).toBeLessThan(0.01)
      // What a read from before this correction gave, for a row that still holds it.
      expect(read.durationWithTags, name).toBeGreaterThan(plain)
    }
    expect((await readMeta(bare)).durationWithTags).toBeUndefined()
  })
})

describe('readMeta', () => {
  const FF = ffmpegStatic as unknown as string
  const testDir = mkdtempSync(join(tmpdir(), 'surco-readmeta-'))
  let flacWithForeignTag: string
  let cleanFlac: string

  beforeAll(() => {
    flacWithForeignTag = join(testDir, 'foreign.flac')
    execFileSync(FF, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=0.5',
      '-metadata',
      'title=Test Track',
      '-metadata',
      'artist=Test Artist',
      '-metadata',
      'SERATO_MARKERS_V2=YXBwbGlj',
      flacWithForeignTag,
    ])

    cleanFlac = join(testDir, 'clean.flac')
    execFileSync(FF, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=0.5',
      '-metadata',
      'title=Clean Track',
      cleanFlac,
    ])
  })

  it('includes foreignTags in the result with foreign tags present', async () => {
    const result = await readMeta(flacWithForeignTag)

    expect(result).toHaveProperty('foreignTags')
    expect(result.foreignTags).toBeInstanceOf(Array)
    expect(result.foreignTags.some((t) => t.name === 'SERATO_MARKERS_V2')).toBe(true)
  })

  it('includes an empty foreignTags array when no foreign tags are present', async () => {
    const result = await readMeta(cleanFlac)

    expect(result).toHaveProperty('foreignTags')
    expect(result.foreignTags).toBeInstanceOf(Array)
    expect(result.foreignTags.length).toBe(0)
  })

  const loggedAbout = (spy: { mock: { calls: unknown[][] } }, name: string): string | undefined =>
    spy.mock.calls.map(([line]) => String(line)).find((line) => line.includes(name))

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // A user's report (05/12/2026) carried only "could not read this file": nothing in the log
  // named the file or why the probe refused it, so the cause could only be guessed. Logged as
  // an error because a report only carries error entries, with ffprobe's reason rather than
  // the whole command line it failed on.
  it('logs which file failed to read and why', async () => {
    const garbage = join(testDir, 'garbage.mp3')
    writeFileSync(garbage, Buffer.from('not audio at all, just text'.repeat(40)))
    const error = vi.spyOn(log, 'error').mockImplementation(() => {})

    const result = await readMeta(garbage)

    expect(result.failed).toBe(true)
    const line = loggedAbout(error, 'garbage.mp3')
    expect(line).toMatch(/^metadata read failed for garbage\.mp3: [^\n]+$/)
    expect(line).not.toContain('Command failed')
  })

  // ffprobe's last line names the file by its whole path, and a report must not carry the
  // DJ's user name and folder layout.
  it('keeps the folders out of the reason it logs', async () => {
    const garbage = join(testDir, 'garbage.wav')
    writeFileSync(garbage, Buffer.from('not audio at all, just text'.repeat(40)))
    const error = vi.spyOn(log, 'error').mockImplementation(() => {})

    await readMeta(garbage)

    const line = loggedAbout(error, 'garbage.wav')
    expect(line).toMatch(/^metadata read failed for garbage\.wav: [^\n]+$/)
    expect(line).not.toContain(testDir)
  })

  // A failed read is never cached, so every later look at the row reads it again: logging
  // each attempt would bury the one line a report has room for.
  it('logs a file that keeps failing only once', async () => {
    const garbage = join(testDir, 'again.mp3')
    writeFileSync(garbage, Buffer.from('not audio at all, just text'.repeat(40)))
    const error = vi.spyOn(log, 'error').mockImplementation(() => {})

    await readMeta(garbage)
    await readMeta(garbage)
    await readMetaLight(garbage)

    expect(error.mock.calls.filter(([l]) => String(l).includes('again.mp3'))).toHaveLength(1)
  })

  // Neither is damage: one has to be found and the other needs permission.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'tells a file it may not open from one that is gone and one that is damaged',
    async () => {
      vi.spyOn(log, 'error').mockImplementation(() => {})
      const locked = join(testDir, 'locked.mp3')
      const damaged = join(testDir, 'damaged.mp3')
      writeFileSync(locked, Buffer.from('not audio at all, just text'.repeat(40)))
      writeFileSync(damaged, Buffer.from('not audio at all, just text'.repeat(40)))
      chmodSync(locked, 0o000)
      try {
        const why = async (path: string) => {
          const { failed, missing, denied } = await readMeta(path)
          return { failed, missing, denied }
        }
        expect(await why(locked)).toEqual({ failed: true, denied: true })
        expect(await why(join(testDir, 'nowhere.mp3'))).toEqual({ failed: true, missing: true })
        expect(await why(damaged)).toEqual({ failed: true })
      } finally {
        chmodSync(locked, 0o600)
      }
    },
  )

  // A moved file already shows as missing in its row; it is an ordinary state, not an error.
  it('logs nothing for a file that is no longer there', async () => {
    const error = vi.spyOn(log, 'error').mockImplementation(() => {})

    await readMeta(join(testDir, 'gone.mp3'))

    expect(loggedAbout(error, 'gone.mp3')).toBeUndefined()
  })

  it('includes an empty foreignTags array on read failure', async () => {
    const result = await readMeta('/nonexistent/path/to/file.flac')

    expect(result).toHaveProperty('foreignTags')
    expect(result.foreignTags).toEqual([])
  })

  // WAV stores foreign tags in an ID3 "id3 " chunk as TXXX frames. The bundled
  // ffprobe (4.4.1) does not surface those frames, so a WAV's foreign tags were
  // invisible to the inspector even though the file carried them — readMeta must
  // read them through ffmpeg's -f ffmetadata, which does expose them.
  it("reads a WAV file's foreign TXXX tags (invisible to the bundled ffprobe)", async () => {
    const wav = join(testDir, 'foreign.wav')
    execFileSync(FF, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=0.5',
      '-c:a',
      'pcm_s16le',
      wav,
    ])
    const f = TagFile.createFromPath(wav)
    try {
      const id3 = f.getTag(TagTypes.Id3v2, true) as Id3v2Tag
      id3.version = 3
      const txxx = Id3v2UserTextInformationFrame.fromDescription('SERATO_MARKERS_V2')
      txxx.text = ['YXBwbGlj']
      id3.addFrame(txxx)
      f.save()
    } finally {
      f.dispose()
    }

    const result = await readMeta(wav)

    expect(result.foreignTags.some((t) => t.name === 'SERATO_MARKERS_V2')).toBe(true)
  })

  // A file re-saved by Apple Music keeps its grouping only in iTunes' GRP1 frame, which
  // ffprobe doesn't surface — readMeta must fall back to reading GRP1 so the grouping isn't
  // lost on re-import. GRP1 isn't a standard TagLib identifier, so it's written as raw ID3
  // bytes: a v2.3 header + a GRP1 text frame ([encoding byte][Latin1 text]).
  const writeItunesMp3 = (name: string): string => {
    const syncsafe = (n: number) =>
      Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f])
    const frame = (id: string, data: Buffer) => {
      const head = Buffer.alloc(10)
      head.write(id, 0, 'latin1')
      head.writeUInt32BE(data.length, 4)
      return Buffer.concat([head, data])
    }
    const tit2 = frame('TIT2', Buffer.concat([Buffer.from([0]), Buffer.from('T', 'latin1')]))
    const grp1 = frame(
      'GRP1',
      Buffer.concat([Buffer.from([0]), Buffer.from('Bases, Cantaditas', 'latin1')]),
    )
    const popm = frame('POPM', Buffer.concat([Buffer.from('x\0', 'latin1'), Buffer.from([196])]))
    const body = Buffer.concat([tit2, grp1, popm])
    const header = Buffer.concat([
      Buffer.from('ID3'),
      Buffer.from([3, 0, 0]),
      syncsafe(body.length),
    ])
    const mpegFrame = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(413)])
    const audio = Buffer.concat(Array(20).fill(mpegFrame))
    const mp3 = join(testDir, name)
    writeFileSync(mp3, Buffer.concat([header, body, audio]))
    return mp3
  }

  it("reads grouping from the iTunes GRP1 frame the probe can't see", async () => {
    const result = await readMeta(writeItunesMp3('grp1.mp3'))

    expect(result.tags.grouping).toBe('Bases, Cantaditas')
  })

  // readTags is what fills the form from a copy already in the user's library (an MP3
  // Apple Music saved): without the same fallback its grouping and stars came back empty.
  it('reads the GRP1 grouping and the POPM stars through readTags as well', async () => {
    const tags = await readTags(writeItunesMp3('grp1-copy.mp3'))

    expect(tags.grouping).toBe('Bases, Cantaditas')
    expect(tags.rating).toBe('4')
  })
})

// showspectrumpic always draws 0..Nyquist, and the panel height is fixed, so the scale moved
// with the sample rate: on a 192 kHz file 20 kHz landed a fifth of the way up and the whole
// audible band was squashed into that strip while 79% of the panel showed the empty octaves
// above it. Capping the drawn range keeps every file's music filling the panel.
describe('spectrogramTopHz', () => {
  it('caps a hi-res file so the music is not squashed into the bottom of the panel', () => {
    expect(spectrogramTopHz(192000)).toBe(SPECTRUM_TOP_HZ)
    expect(spectrogramTopHz(96000)).toBe(SPECTRUM_TOP_HZ)
  })

  // The cap only ever removes empty headroom. A 44.1 kHz file's Nyquist is already below it,
  // so those images must be drawn exactly as before, all the way to 22.05 kHz.
  it('leaves 44.1 and 48 kHz files drawn to their own Nyquist', () => {
    expect(spectrogramTopHz(44100)).toBe(22050)
    expect(spectrogramTopHz(48000)).toBe(24000)
  })

  // An unreadable sample rate must not produce a zero-width band; falling back to the cap
  // draws the same picture every other file gets rather than nothing at all.
  it('falls back to the cap when the sample rate is unknown', () => {
    expect(spectrogramTopHz(0)).toBe(SPECTRUM_TOP_HZ)
  })
})

describe('spectrogramFilter', () => {
  // Below the cap there is no band to remove, so the chain must stay byte-for-byte what it
  // was: no resample, no extra pass over audio that is already framed correctly.
  it('does not resample a file already within the cap', () => {
    const filter = spectrogramFilter(44100)
    expect(filter).not.toContain('aresample')
    expect(filter).toContain('showspectrumpic')
  })

  // Above the cap, the only way to make showspectrumpic stop at the cap is to hand it audio
  // whose own Nyquist IS the cap, i.e. resample to twice it.
  it('resamples a hi-res file so the drawn range stops at the cap', () => {
    const filter = spectrogramFilter(192000)
    expect(filter).toContain(`aresample=${SPECTRUM_TOP_HZ * 2}`)
    expect(filter).toContain('showspectrumpic')
  })

  // soxr is an optional ffmpeg build flag and the bundled ffmpeg-static dies with "Error
  // reinitializing filters!" when a filter asks for it — a failure the unit tests could not
  // see because they never run ffmpeg. Naming a resampler at all is the hazard, so the chain
  // must stay on the default one.
  it('does not ask for an optional resampler the bundled ffmpeg may not have', () => {
    expect(spectrogramFilter(192000)).not.toContain('resampler=')
  })
})

describe('settleQuality', () => {
  // 'corrected' only undoes a resample the file itself proves; anything genuine or
  // unverifiable keeps its own rate, so a real 48 kHz master is never downsampled.
  it('lowers a corrected rate to 44.1 kHz only when the file proves an upsample', () => {
    expect(settleQuality({ sampleRate: 'corrected' }, 'upsampled')).toEqual({
      resolvedQuality: { sampleRate: '44100' },
      pinnedRateHz: 44100,
    })
    for (const verdict of ['native', 'hires', 'unknown'] as const)
      expect(settleQuality({ sampleRate: 'corrected' }, verdict)).toEqual({
        resolvedQuality: { sampleRate: 'source' },
        pinnedRateHz: undefined,
      })
  })

  // The normalize filter resamples back to this rate, so a fixed pin must reach it as Hz.
  it('turns a fixed rate pin into the Hz the filters resample to', () => {
    const pins = { sampleRate: '48000', bitDepth: '16' } as const
    expect(settleQuality(pins, undefined)).toEqual({ resolvedQuality: pins, pinnedRateHz: 48000 })
  })

  it('pins no rate when the source rate is kept or nothing was asked', () => {
    expect(settleQuality({ sampleRate: 'source' }, undefined).pinnedRateHz).toBeUndefined()
    expect(settleQuality(undefined, undefined)).toEqual({
      resolvedQuality: undefined,
      pinnedRateHz: undefined,
    })
  })
})

// Mp3tag's «DATE» is a frame of its own, a TXXX beside the year's: ffprobe gives both the name
// `date` and keeps the TXXX, so a DJ whose year Engine DJ shows as 1998 read 2015 in Surco.
describe('the year of an MP3 that also carries a free DATE field', () => {
  const withFrames = (version: 3 | 4, frames: [string, string][]): string => {
    const file = join(mkdtempSync(join(tmpdir(), 'surco-year-')), 'a.mp3')
    execFileSync(ffmpegStatic as unknown as string, [
      ...['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=duration=1'],
      ...['-c:a', 'libmp3lame', '-id3v2_version', '0', file],
    ])
    const body = Buffer.concat(
      frames.map(([name, value]) => {
        const free = name.startsWith('TXXX:')
        const text = Buffer.from(`\0${free ? `${name.slice(5)}\0` : ''}${value}`, 'latin1')
        const head = Buffer.alloc(10)
        head.write(name.slice(0, 4), 'latin1')
        head.writeUInt32BE(text.length, 4)
        return Buffer.concat([head, text])
      }),
    )
    const size = [body.length >> 7, body.length & 127]
    const tag = Buffer.from([0x49, 0x44, 0x33, version, 0, 0, 0, 0, ...size])
    writeFileSync(file, Buffer.concat([tag, body, readFileSync(file)]))
    return file
  }

  it('reads the year frame, the one every DJ program reads, and not the free field', async () => {
    const file = withFrames(4, [
      ['TDRC', '1998'],
      ['TXXX:DATE', '2015'],
    ])
    expect((await readTags(file)).year).toBe('1998')
    expect((await readMeta(file)).tags.year).toBe('1998')
  }, 30000)

  it('keeps the whole date the year frame holds', async () => {
    const file = withFrames(4, [
      ['TDRC', '1998-03-04'],
      ['TXXX:DATE', '2015'],
    ])
    expect((await readTags(file)).year).toBe('1998-03-04')
  }, 30000)

  it('still reads the free field when the file has no year frame', async () => {
    const file = withFrames(4, [['TXXX:DATE', '2015']])
    expect((await readTags(file)).year).toBe('2015')
  }, 30000)
})
