import { extname } from 'node:path'
import {
  ByteVector,
  Id3v2AttachmentFrame,
  Id3v2CommentsFrame,
  Id3v2Frame,
  Id3v2FrameClassType,
  Id3v2FrameIdentifier,
  Id3v2FrameIdentifiers,
  Id3v2PopularimeterFrame,
  Id3v2PrivateFrame,
  Id3v2Settings,
  Id3v2Tag,
  Id3v2TextInformationFrame,
  Id3v2UnknownFrame,
  Id3v2UserTextInformationFrame,
  type InfoTag,
  type Mpeg4AppleTag,
  Mpeg4BoxType,
  Picture,
  PictureType,
  StringType,
  File as TagFile,
  TagTypes,
  type XiphComment,
} from 'node-taglib-sharp'
import { customTagName } from '../shared/customFields'
import { bpmText } from '../shared/metadata'
import {
  ratingToStars,
  starsToRating,
  starsToWmpRating,
  TRAKTOR_RATING_USER,
  WMP_RATING_USER,
} from '../shared/rating'
import { fullDateOf, MANAGED_ALIASES, TAG_FIELDS } from '../shared/tagFields'
import type { ForeignTag, MetaTextKey, ReviewRawFields, TrackMetadata } from '../shared/types'
import { decodeBase91, encodeBase91 } from './base91'
import { mixedInKeyCuesToTraktorTree, parseMixedInKeyCues } from './mixedInKey'
import { shiftTraktorCues } from './traktor4'

// TXXX descriptions ffmpeg synthesises from a source's Vorbis fields that duplicate a frame
// writeTags writes natively (COMM, POPM). Cleared on every ID3 save so the value lives in
// one place — the frame DJ software actually reads — instead of two.
const TXXX_NATIVE_MIRRORS = ['comment', 'RATING WMP', 'grouping']

// Apple Music's own grouping frame. TagLib knows no such id, so it reads one back as an
// UnknownFrame (see itunesGroupingOf) but writes it as the text frame it is.
const GRP1 = new Id3v2FrameIdentifier('GRP1', 'GRP1', 'GP1')

// Every ID3 container we write gets v2.3, pinned per tag rather than through the
// global Id3v2Settings so a library upgrade can't silently change other tag kinds.
// WAV included: mp3tag only reads a RIFF "id3 " chunk when it holds v2.3, so the
// v2.4 we used to leave there made Surco-tagged WAVs look empty in it.
const ID3_V23 = new Set(['.mp3', '.aiff', '.aif', '.wav'])

// A v2.3 genre is one text. TagLib's default splits it on ';' and '/' when reading and, on
// any later save, writes the parts back with the first turned into its ID3v1 number, so a
// pass that only adds cues left "House; Deep House" as "(35) Deep House".
Id3v2Settings.useNonStandardV2V3GenreSeparators = false

// TagLib knows TSOP, TSOA and TSOT as ID3v2.4 frames only and leaves them out of every v2.3
// tag it saves, though iTunes and mp3tag write and read them on v2.3 all the same, so any
// save of an iTunes-tagged MP3, AIFF or WAV (a list fix, a cue, an update) lost the sort
// names. The disc subtitle (TSST), the producer notice (TPRO) and the musicians (TMCL) were
// lost the same way to the v2.3 tag every update pins. TagLib offers no way to name a frame
// for another version, and its readers and setters compare these very identifier objects,
// so each one is given its v2.4 name for v2.3 too, here where every TagLib writer in Surco
// is loaded from. TMOO stays out on purpose: Surco writes the mood as TXXX MOOD, and a TMOO
// kept beside it would be read first, the old mood over the new.
for (const id of ['TSOP', 'TSOA', 'TSOT', 'TSST', 'TPRO', 'TMCL'])
  Object.assign(Id3v2FrameIdentifiers[id], { _version3: Id3v2FrameIdentifiers[id].render(4) })

// TagLib reads a v2.3 text frame up to its first null and writes its values joined by '/',
// right for v2.3's single texts but not for its involved people list: IPLS holds role and
// name pairs separated by nulls, as v2.4's TIPL and TMCL do, so a v2.3 IPLS read as its first
// word and an update pinning a v2.4 tag to v2.3 wrote the pairs as one "producer/Ann" text.
// These two keep their nulls on v2.3 as well.
type RawTextFrame = {
  frameId: Id3v2FrameIdentifier
  text: string[]
  textEncoding: StringType
  _rawData?: ByteVector
  _rawVersion: number
  parseRawData(): void
  renderFields(version: number): ByteVector
}
const textFrame = Id3v2TextInformationFrame.prototype as unknown as RawTextFrame
const isCredits = (frame: RawTextFrame) =>
  frame.frameId === Id3v2FrameIdentifiers.TIPL || frame.frameId === Id3v2FrameIdentifiers.TMCL
const parseRawData = textFrame.parseRawData
textFrame.parseRawData = function (this: RawTextFrame) {
  if (!this._rawData || this._rawVersion !== 3 || !isCredits(this)) return parseRawData.call(this)
  this._rawVersion = 4
  try {
    parseRawData.call(this)
  } finally {
    this._rawVersion = 3
  }
}
const renderFields = textFrame.renderFields
textFrame.renderFields = function (this: RawTextFrame, version: number) {
  if (version !== 3 || !isCredits(this) || (this._rawData && this._rawVersion === 3))
    return renderFields.call(this, version)
  const encoding = (
    Id3v2Frame as unknown as { correctEncoding(type: StringType, version: number): StringType }
  ).correctEncoding(this.textEncoding, 3)
  return ByteVector.concatenate(
    encoding,
    ...this.text.flatMap((value, i) => [
      ...(i > 0 ? [ByteVector.getTextDelimiter(encoding)] : []),
      ByteVector.fromString(value, encoding),
    ]),
  )
}

// Every save rebuilds TMCL from the performers' roles, which only a read of them fills, so a
// tag saved without anyone asking for the roles lost its TMCL whatever its version.
type TextFrameSetter = (id: Id3v2FrameIdentifier, ...text: string[]) => void
const id3Tag = Id3v2Tag.prototype as unknown as {
  _performersRole?: string[]
  setTextFrame: TextFrameSetter
}
const setAnyTextFrame = id3Tag.setTextFrame
id3Tag.setTextFrame = function (this: typeof id3Tag, id: Id3v2FrameIdentifier, ...text: string[]) {
  if (id === Id3v2FrameIdentifiers.TMCL && text.length === 0 && this._performersRole === undefined)
    return
  setAnyTextFrame.apply(this, [id, ...text])
}

// Traktor stores its cue points and beatgrid inside the audio file itself, in an
// ID3 GEOB frame described "TRAKTOR4". ffmpeg rebuilds the whole tag even on a
// stream copy and re-emits only the frames it understands, so GEOB is silently
// dropped. To keep the cues we must edit the existing tag in place instead of
// re-muxing — but only for the ID3-based containers where this is proven safe.
// WAV/FLAC do not round-trip GEOB cleanly through TagLib, so they stay on ffmpeg.
const ID3_IN_PLACE = new Set(['.mp3', '.aiff'])

// Containers that keep Traktor's cues in an ID3 tag, whatever the container wraps it in.
// Broader than ID3_IN_PLACE on purpose: that set is about whether the tag can be edited in
// place, which excludes WAV for a reason unrelated to where its cues live. A cue carry-over
// that needs "is the source ID3-tagged?" must ask this, or a WAV source looks cue-less.
// Both AIFF spellings: shared/format.ts states the rule outright ("AIFF rips use both
// .aif and .aiff") and expand.ts imports the pair, so a crate can hold either, while every
// sibling predicate matches them with /\.aiff?$/i. This set is asked about a SOURCE
// extension, the user's own file, whose name they chose. ID3_V23 is asked about the temp
// writeTags is handed, which carries the output's extension, and that is '.aif' too when
// Update retags a library copy in place under its own name.
// Listing only the long spelling here meant a .aif source answered false to
// keepsCuesInId3, sending its cue carry-over to shiftFlacCues — which looks for a Vorbis
// comment an AIFF has never had, and drops every hot cue and the beatgrid. The same loss
// that was fixed for WAV, reached through the spelling instead of the container.
const ID3_SOURCED = new Set(['.mp3', '.aiff', '.aif', '.wav'])

export function keepsCuesInId3(ext: string): boolean {
  return ID3_SOURCED.has(ext.toLowerCase())
}

// The Vorbis comment FLAC carries Traktor's cue/beatgrid tree in, the counterpart
// of the ID3 PRIV frame owned "TRAKTOR4" — same tree, armored as text.
const FLAC_CUE_FIELD = 'TRAKTOR4'

// Picture.fromPath derives the APIC description from the temp basename
// (surco-cover-proc-<uuid>.jpg), which mp3tag and DJ software display verbatim. Users
// read that internal name as leftover junk, so we override it with the album name —
// the cover is the release's, not the track's. Album-less files fall back to "cover".
function coverName(meta: TrackMetadata): string {
  const base = meta.album
    .replace(/[/\\:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return `${base || 'cover'}.jpg`
}

export function preservesCuesInPlace(ext: string): boolean {
  return ID3_IN_PLACE.has(ext.toLowerCase())
}

// One read through TagLib on a file of its own, opened and disposed around it. Any failure,
// opening or reading, comes back as the fallback: these reads are best-effort extras.
function withTagLibFile<T>(file: string, read: (f: TagFile) => T, fallback: T): T {
  const taglib = lazyTagLibFile(file)
  try {
    return taglib.use(read, fallback)
  } finally {
    taglib.dispose()
  }
}

// A TagLib handle opened on first use and shared by every read after it, for a caller that
// may need several of the reads below: readMeta runs on the main process for every imported
// file, and each open is a few dozen synchronous reads, often over a NAS. A read the caller
// never makes never opens the file, and a file that failed to open is not retried.
export function lazyTagLibFile(file: string): {
  use<T>(read: (f: TagFile) => T, fallback: T): T
  dispose(): void
} {
  let handle: TagFile | undefined
  let failed = false
  return {
    use(read, fallback) {
      if (failed) return fallback
      try {
        handle ??= TagFile.createFromPath(file)
      } catch {
        failed = true
        return fallback
      }
      try {
        return read(handle)
      } catch {
        return fallback
      }
    },
    dispose() {
      handle?.dispose()
    },
  }
}

// iTunes/Apple Music stores grouping in its own GRP1 frame, not the standard TIT1 that
// Surco (and TagLib's `grouping` property) writes. TagLib doesn't recognise GRP1 — it comes
// back as an UnknownFrame — and neither the bundled ffprobe nor ffmpeg surface it, so a file
// re-saved by Apple Music has a grouping the normal probe read misses. This reads that frame
// directly: an ID3 text frame body is [encoding byte][text], so the byte picks the encoding
// and the rest is the string, trailing NUL stripped. Best-effort — returns '' when there's
// no GRP1, the file can't be opened, or the frame is malformed, so readMeta only uses it as a
// fallback when the probe gave no grouping.
export function readItunesGrouping(file: string): string {
  return withTagLibFile(file, itunesGroupingOf, '')
}

export function itunesGroupingOf(f: TagFile): string {
  const id3 = f.getTag(TagTypes.Id3v2, false) as Id3v2Tag | null
  return id3 ? id3GroupingOf(id3) : ''
}

export function id3GroupingOf(id3: Id3v2Tag): string {
  const grp1 = id3.frames.find((fr) => fr.frameId.toString() === 'GRP1')
  // No GRP1: fall back to the standard TIT1 frame, which is where TagLib puts a
  // grouping and where every non-iTunes tagger looks for one. A WAV keeps its
  // grouping only in ID3 (RIFF INFO has no field for it), and ffmpeg's WAV demuxer
  // reads INFO — so without this the probe and this fallback would both miss it.
  if (!grp1) return id3.grouping ?? ''
  return id3TextOf((grp1 as Id3v2UnknownFrame).data.toByteArray())
}

// The text of an ID3 text frame body TagLib could only hand back as bytes.
export function id3TextOf(bytes: Uint8Array): string {
  if (bytes.length < 2) return ''
  const encoding = bytes[0]
  const text = Buffer.from(bytes.slice(1))
  // 0 = Latin1, 1 = UTF-16 behind a byte order mark, 2 = UTF-16BE, 3 = UTF-8. iTunes writes
  // Latin1 or UTF-8; TagLib writes 1, little endian.
  const utf16 = (body: Buffer, bigEndian: boolean) => {
    const even = Buffer.from(body.subarray(0, body.length - (body.length % 2)))
    return (bigEndian ? even.swap16() : even).toString('utf16le')
  }
  const decoded =
    encoding === 3
      ? text.toString('utf8')
      : encoding === 1
        ? utf16(text, text[0] === 0xfe && text[1] === 0xff)
        : encoding === 2
          ? utf16(text, true)
          : text.toString('latin1')
  return decoded.replace(/^\ufeff/, '').replace(/\0+$/, '')
}

// What the probe cannot see, read through TagLib's own view of the file. ffmpeg's WAV
// demuxer reads the RIFF INFO chunk and ignores the ID3 one beside it, and INFO has no
// room for label, grouping, key or BPM; it also spells album and artist IPRD/IART, while
// TagLib's INFO writer (mp3tag, Surco's own writeTags) spells them DIRC/ISTR, so a WAV
// tagged that way probed back with no artist and no album at all. AIFF's ID3 comes back
// without TIT1 or TPUB, and an M4A's tmpo atom never surfaces. Every one of those is a
// field the editor then shows empty and the next conversion writes empty — measured on
// the matrix behind convertUpdateContract (17/09/2026): an update erased an AIFF's
// grouping and label, a WAV's artist and album, an M4A's BPM. The generic tag covers the
// core fields on every container; the TXXX extras are ID3's alone.
export function readTagLibExtras(file: string): Partial<TrackMetadata> {
  return withTagLibFile(file, tagLibExtrasOf, {})
}

export function tagLibExtrasOf(f: TagFile): Partial<TrackMetadata> {
  return Object.fromEntries(
    Object.entries(tagLibFieldsOf(f)).map(([k, v]) => [
      k,
      typeof v === 'string' ? v.replaceAll('\0', '').trim() : v,
    ]),
  )
}

// The bundled ffprobe reads an ID3v2.4 text frame holding several values ("Ann\0Bob", what
// Picard, foobar2000 and beets write) as its first value alone, so the editor showed "Ann"
// and the next save, a title edit included, wrote "Ann" back as the whole artist. These are
// the fields whose frame holds more than one value, joined by ';' as the probe already
// joins a FLAC's repeated comments.
export function id3ListsOf(f: TagFile): Partial<TrackMetadata> {
  return Object.fromEntries(
    Object.entries(id3ValuesOf(f)).map(([key, values]) => [key, values.join(';').trim()]),
  )
}

export type Id3Values = Partial<Record<MetaTextKey, string[]>>

export function readId3Values(file: string): Id3Values {
  return withTagLibFile(file, id3ValuesOf, {})
}

// Every other managed field riding an ID3 text frame or a TXXX, in the order the probe reads
// them (TMOO before TXXX MOOD, ENERGYLEVEL before ENERGY). The numbers and dates are left
// out: a second value there is nothing the editor can hold.
const ID3_LIST_FRAMES: [MetaTextKey, string[]][] = [
  ['title', ['TIT2']],
  ['album', ['TALB']],
  ['grouping', ['TIT1']],
  ['key', ['TKEY']],
  ['publisher', ['TPUB']],
  ['remixArtist', ['TPE4']],
  ['isrc', ['TSRC']],
  ['mixName', ['TIT3']],
  ['originalArtist', ['TOPE']],
  ['lyricist', ['TEXT']],
  ['conductor', ['TPE3']],
  ['copyright', ['TCOP']],
  ['encodedBy', ['TENC']],
  ['mood', ['TMOO', 'TXXX:MOOD']],
  ['catalogNumber', ['TXXX:CATALOGNUMBER']],
  ['discogsReleaseId', ['TXXX:DISCOGS_RELEASE_ID']],
  ['energy', ['TXXX:ENERGYLEVEL', 'TXXX:ENERGY']],
  ['style', ['TXXX:STYLE']],
  ['country', ['TXXX:COUNTRY']],
  ['quality', ['TXXX:QUALITY']],
  ['mediaType', ['TXXX:MEDIATYPE']],
  ['discogsUrl', ['TXXX:DISCOGS_RELEASE_URL']],
]

// A TXXX's values are every frame under its description, in any case: ID3v2.3 has no null
// separator, so a tagger writing a second style there writes a second TXXX STYLE, which the
// probe never reads. Only those carry several values on v2.3; its text frames keep one.
function id3ValuesOf(f: TagFile): Id3Values {
  const id3 = f.getTag(TagTypes.Id3v2, false) as Id3v2Tag | null
  if (!id3) return {}
  const v4 = id3.version === 4
  const txxx = id3.getFramesByClassType<Id3v2UserTextInformationFrame>(
    Id3v2FrameClassType.UserTextInformationFrame,
  )
  const textOf = (name: string): string[] => {
    const [id, description] = name.split(':')
    const frames = description
      ? txxx.filter((fr) => fr.description.toUpperCase() === description)
      : v4
        ? id3.frames.filter((fr) => fr.frameId.toString() === id).slice(0, 1)
        : []
    return frames
      .flatMap((fr) => (fr as Id3v2TextInformationFrame).text ?? [])
      .filter((value) => value.trim())
  }
  const lists: [string, string[]][] = [
    ...((v4
      ? [
          ['artist', id3.performers],
          ['albumArtist', id3.albumArtists],
          ['genre', id3.genres],
          ['composer', id3.composers],
        ]
      : []) as [string, string[]][]),
    ...ID3_LIST_FRAMES.map(([key, names]): [string, string[]] => [
      key,
      names.map(textOf).find((values) => values.length > 0) ?? [],
    ]),
  ]
  return Object.fromEntries(lists.filter(([, values]) => values.length > 1))
}

// A file read before every value was still serves its first one from readMeta's cache, and
// moving that cache to a new namespace would re-read every library. So a field holding just
// the first value of the source's multi-value frame is one the DJ never touched, and every
// value is written back; a field the DJ changed or emptied is written as they left it.
const same = (a: string, b: string): boolean =>
  a.trim().normalize('NFC') === b.trim().normalize('NFC')

export function keepId3Values(meta: TrackMetadata, values: Id3Values): TrackMetadata {
  const kept = { ...meta }
  for (const [key, list] of Object.entries(values) as [MetaTextKey, string[]][])
    if (same(meta[key] ?? '', list[0])) kept[key] = list.join(';').trim()
  return kept
}

// Every TXXX holding several values, by its description upper-cased as a custom field's
// tag name is: one ID3v2.4 frame's null-separated values, or v2.3 frames sharing it.
export type UserTextValues = Record<string, string[]>

export function readUserTextValues(file: string): UserTextValues {
  return withTagLibFile(file, userTextValuesOf, {})
}

function userTextValuesOf(f: TagFile): UserTextValues {
  const id3 = f.getTag(TagTypes.Id3v2, false) as Id3v2Tag | null
  const byName: UserTextValues = {}
  for (const frame of id3?.getFramesByClassType<Id3v2UserTextInformationFrame>(
    Id3v2FrameClassType.UserTextInformationFrame,
  ) ?? []) {
    const name = frame.description.toUpperCase()
    byName[name] = [...(byName[name] ?? []), ...frame.text.filter((value) => value.trim())]
  }
  return Object.fromEntries(Object.entries(byName).filter(([, values]) => values.length > 1))
}

// A custom field shows the first value the inspector read, and every conversion hands the
// custom fields over whole, so a field still holding just that first value is one the DJ
// never touched: every value is written back, joined by ';' like a managed field's.
export function keepCustomValues(meta: TrackMetadata, values: UserTextValues): TrackMetadata {
  if (!meta.custom) return meta
  const custom = { ...meta.custom }
  for (const [key, value] of Object.entries(custom)) {
    const list = values[customTagName(key)]
    if (list && same(value, list[0])) custom[key] = list.join(';').trim()
  }
  return { ...meta, custom }
}

function albumArtistsOf(f: TagFile): string[] | undefined {
  return f.getTag(TagTypes.RiffInfo, false)
    ? f.getTag(TagTypes.Id3v2, false)?.albumArtists
    : f.tag.albumArtists
}

// The review fields as TagLib reads them, untrimmed: the list review looks for the stray
// spaces tagLibExtrasOf trims away. The NUL RIFF INFO pads with is never a spelling.
export function tagLibReviewRawOf(f: TagFile): ReviewRawFields {
  const tag = f.tag
  const raw: ReviewRawFields = {
    title: tag.title ?? '',
    artist: tag.performers?.join(', ') ?? '',
    album: tag.album ?? '',
    albumArtist: albumArtistsOf(f)?.join(', ') ?? '',
    genre: tag.genres?.join(', ') ?? '',
  }
  return Object.fromEntries(
    Object.entries(raw).map(([k, v]) => [k, (v ?? '').replaceAll('\0', '')]),
  ) as ReviewRawFields
}

function tagLibFieldsOf(f: TagFile): Partial<TrackMetadata> {
  const tag = f.tag
  const extras: Partial<TrackMetadata> = {
    title: tag.title?.trim() || '',
    artist: tag.performers?.join(', ').trim() || '',
    album: tag.album?.trim() || '',
    albumArtist: albumArtistsOf(f)?.join(', ').trim() || '',
    year: tag.year ? String(tag.year) : '',
    genre: tag.genres?.join(', ').trim() || '',
    grouping: tag.grouping?.trim() || '',
    comment: tag.comment?.trim() || '',
    trackNumber: tag.track ? String(tag.track) : '',
    discNumber: tag.disc ? String(tag.disc) : '',
    bpm: tag.beatsPerMinute ? String(tag.beatsPerMinute) : '',
    key: tag.initialKey?.trim() || '',
    publisher: tag.publisher?.trim() || '',
    remixArtist: tag.remixedBy?.trim() || '',
    mixName: tag.subtitle?.trim() || '',
    composer: tag.composers?.join(', ').trim() || '',
    isrc: tag.isrc?.trim() || '',
    conductor: tag.conductor?.trim() || '',
    copyright: tag.copyright?.trim() || '',
    trackTotal: tag.trackCount ? String(tag.trackCount) : '',
    discTotal: tag.discCount ? String(tag.discCount) : '',
  }
  const id3 = f.getTag(TagTypes.Id3v2, false) as Id3v2Tag | null
  if (!id3) return extras
  const text = (id: string): string => {
    const frame = id3.frames.find((fr) => fr.frameId.toString() === id)
    return frame ? (frame as Id3v2TextInformationFrame).text?.[0]?.trim() || '' : ''
  }
  // Takes the TXXX frames, not the tag — passing the tag throws, and lazyTagLibFile's catch
  // would turn that into a silent "no extras at all" for every field here.
  const txxx = id3.getFramesByClassType<Id3v2UserTextInformationFrame>(
    Id3v2FrameClassType.UserTextInformationFrame,
  )
  const userText = (desc: string): string =>
    Id3v2UserTextInformationFrame.findUserTextInformationFrame(txxx, desc)?.text?.[0]?.trim() || ''
  // v2.3 splits a date into TYER and a day-first TDAT; v2.4 keeps it whole in TDRC.
  const tdat = text('TDAT')
  const split = /^\d{4}$/.test(tdat) ? `${text('TYER')}-${tdat.slice(2)}-${tdat.slice(0, 2)}` : ''
  const asStored = (values: string[] | undefined, fallback = ''): string =>
    id3.version === 3 && values?.length ? values.join('/').trim() : fallback
  return {
    ...extras,
    artist: asStored(id3.performers, extras.artist),
    albumArtist: asStored(id3.albumArtists, extras.albumArtist),
    composer: asStored(id3.composers, extras.composer),
    year: fullDateOf(split) || fullDateOf(text('TDRC')) || extras.year,
    isrc: extras.isrc || text('TSRC'),
    originalArtist: text('TOPE'),
    lyricist: text('TEXT'),
    conductor: extras.conductor || text('TPE3'),
    encodedBy: text('TENC'),
    catalogNumber: userText('CATALOGNUMBER'),
    discogsReleaseId: userText('DISCOGS_RELEASE_ID'),
    energy: userText('ENERGYLEVEL') || userText('ENERGY'),
    style: userText('STYLE'),
    country: userText('COUNTRY'),
    mediaType: userText('MEDIATYPE'),
    mood: text('TMOO') || userText('MOOD'),
    quality: userText('QUALITY'),
  }
}

// Traktor's star rating lives in a POPM frame, which the bundled ffprobe never surfaces
// (unlike FLAC's Vorbis RATING comment) — so on MP3/AIFF a rated track read back unrated
// and the editor showed no stars for a file Traktor shows as five. This reads the frame
// directly, preferring Traktor's own user: a file rated in both Traktor and Windows Media
// Player carries two POPM frames whose bytes disagree by design (204 vs 196 for four
// stars), so the star count must not depend on which frame happens to come first.
// Best-effort — returns '' when there's no POPM, no ID3 tag, or the file can't be opened.
export function readPopmRating(file: string): string {
  return withTagLibFile(file, popmRatingOf, '')
}

export function popmRatingOf(f: TagFile): string {
  const id3 = f.getTag(TagTypes.Id3v2, false) as Id3v2Tag | null
  if (!id3) return ''
  const frames = id3.getFramesByClassType<Id3v2PopularimeterFrame>(
    Id3v2FrameClassType.PopularimeterFrame,
  )
  if (!frames?.length) return ''
  const byte = Id3v2PopularimeterFrame.find(frames, TRAKTOR_RATING_USER)?.rating ?? frames[0].rating
  const stars = ratingToStars(byte)
  return stars > 0 ? String(stars) : ''
}

// A free field named DATE, which Mp3tag writes beside the year, takes the year's place in
// ffprobe, which gives both frames one name and keeps the last. The year the file really has,
// '' without such a field or without a year frame, where the probe's answer stands.
function yearUnderFreeDateOf(f: TagFile): string {
  const id3 = f.getTag(TagTypes.Id3v2, false) as Id3v2Tag | null
  const free = id3
    ?.getFramesByClassType<Id3v2UserTextInformationFrame>(
      Id3v2FrameClassType.UserTextInformationFrame,
    )
    .some((frame) => frame.description.toLowerCase() === 'date')
  return free ? (tagLibExtrasOf(f).year ?? '') : ''
}

export interface TagLibRead {
  year?: string
  grouping: string
  extras: Partial<TrackMetadata>
  id3Lists: Partial<TrackMetadata>
  popm: string
  reviewRaw: ReviewRawFields
  foreignLists?: ShownList[]
}

export function readTagLibFields(file: string): TagLibRead {
  const taglib = lazyTagLibFile(file)
  try {
    const foreignLists = taglib.use(foreignListsOf, [])
    const year = taglib.use(yearUnderFreeDateOf, '')
    return {
      grouping: taglib.use(itunesGroupingOf, ''),
      extras: taglib.use(tagLibExtrasOf, {}),
      id3Lists: taglib.use(id3ListsOf, {}),
      popm: taglib.use(popmRatingOf, ''),
      reviewRaw: taglib.use(tagLibReviewRawOf, {}),
      ...(year && { year }),
      ...(foreignLists.length > 0 && { foreignLists }),
    }
  } finally {
    taglib.dispose()
  }
}

// A trim moved the audio under the stored cues: shift every position back by
// shiftMs and clamp what remains to maxMs (the trimmed length) when the tail
// was cut too. Millisecond units, like Traktor's own cue positions. `bpm` is the
// track's tempo, which the grid marker needs to keep its phase — without it a
// blob carrying a grid is dropped rather than re-anchored blind.
export interface CueShift {
  shiftMs: number
  maxMs?: number
  bpm?: number
  // Whether the audio itself was relocated (a head trim), as opposed to the cue markers
  // merely being nudged. Only the first justifies discarding cues this build cannot
  // re-anchor: with the audio moved they would point at the wrong beats, while a marker
  // nudge that drops them destroys work nothing had invalidated.
  movesAudio?: boolean
}

// Carries Traktor's cue/beatgrid frames from a source file into a freshly
// converted one. Traktor stores them in an ID3 PRIV frame owned "TRAKTOR4"
// (what real Traktor-written MP3s carry) and historically in GEOB; ffmpeg's
// re-encode drops both. A constant gain never shifts the cues in time, so
// without a trim the frames are cloned verbatim. With a trim the audio moved
// under them: PRIV bodies are re-anchored through shiftTraktorCues (checksum
// recomputed, or Traktor ignores the frame), and a frame that can't be
// re-anchored — an unknown variant, or the opaque GEOB blobs — is dropped
// rather than carried provably pointing at the wrong beats. Best-effort — any
// failure leaves the (already valid) output as-is rather than aborting the
// conversion. Only meaningful for ID3 containers.
export function copyCueFrames(source: string, dest: string, shift?: CueShift): void {
  try {
    const cues = applyCueShift(
      readCueFrames(source, (frame) => isTraktorCue(frame) && !isSeratoGeob(frame)),
      shift,
    )
    if (cues.length === 0) return

    const out = TagFile.createFromPath(dest)
    try {
      const fresh = (out.tagTypesOnDisk & TagTypes.Id3v2) === 0
      const tag = out.getTag(TagTypes.Id3v2, true) as Id3v2Tag
      if (fresh) tag.version = 3
      removeCueFrames(tag)
      for (const frame of cues) tag.addFrame(frame)
      keepGenreParentheses(tag)
      out.save()
    } finally {
      out.dispose()
    }
  } catch {
    // Cue preservation is a bonus; never let it break a successful conversion.
  }
}

const VORBIS_MANAGED = new Set(
  [...MANAGED_ALIASES, ...TAG_FIELDS.flatMap((f) => [f.vorbis ?? '', ...(f.vorbisAlso ?? [])])].map(
    (name) => name.toLowerCase(),
  ),
)

// The ID3 text frames Surco does not manage that another program writes several values
// into, or that ffmpeg leaves out of a WAV or ALAC, under the name ffmpeg's ID3 reader gives
// them; every other text frame is either Surco's own or one ffmpeg renames to a field Surco
// writes (TPE1 to artist).
const FFMPEG_ID3_TEXT_NAMES: Record<string, string> = {
  TSOP: 'ARTIST-SORT',
  TSOA: 'ALBUM-SORT',
  TSOT: 'TITLE-SORT',
  TLAN: 'LANGUAGE',
  TSST: 'TSST',
  TPRO: 'TPRO',
  TIPL: 'TIPL',
  TMCL: 'TMCL',
}

// A source tag with several values and the one value ffmpeg carries of it into a FLAC.
// ffmpeg's FLAC reader folds a comment's repeated entries into one value joined by ';',
// and its ID3 reader keeps only the first value of a frame (ID3v2.4 separates them with a
// null) and the first of two TXXX frames sharing a description (measured 23/11/2026 with
// the bundled ffmpeg).
function multiValuedTags(f: TagFile): (CarriedTag & { carried: string })[] {
  const apple = f.getTag(TagTypes.Apple, false) as Mpeg4AppleTag | null
  if (apple) return m4aTags(apple).map((tag) => ({ ...tag, carried: tag.values.at(-1) ?? '' }))
  const from = f.getTag(TagTypes.Xiph, false) as XiphComment | null
  if (from)
    return from.fieldNames.map((name) => {
      const values = from.getField(name)
      return { name, values, carried: values.join(';') }
    })
  const id3 = f.getTag(TagTypes.Id3v2, false) as Id3v2Tag | null
  if (!id3) return []
  const byName = new Map<string, string[]>()
  for (const frame of id3.getFramesByClassType<Id3v2UserTextInformationFrame>(
    Id3v2FrameClassType.UserTextInformationFrame,
  ))
    byName.set(frame.description, [...(byName.get(frame.description) ?? []), ...frame.text])
  const frames = new Map<string, string>()
  for (const frame of id3.getFramesByClassType<Id3v2TextInformationFrame>(
    Id3v2FrameClassType.TextInformationFrame,
  )) {
    const name = FFMPEG_ID3_TEXT_NAMES[frame.frameId.toString()]
    if (name) byName.set(name, [...frame.text])
    if (name) frames.set(name, frame.frameId.toString())
  }
  // iTunes' and other players' own fields, which ffmpeg reads under their description; the
  // COMM with none is the comment Surco writes.
  const languages = new Map<string, string>()
  for (const frame of id3.getFramesByClassType<Id3v2CommentsFrame>(
    Id3v2FrameClassType.CommentsFrame,
  ))
    if (frame.description && !byName.has(frame.description)) {
      byName.set(frame.description, [frame.text])
      languages.set(frame.description, frame.language)
    }
  // ffmpeg reads no v2.3 IPLS at all, so it carries nothing of one.
  const unread = (name: string) => id3.version === 3 && frames.get(name) === 'TIPL'
  return [...byName].map(([name, values]) => ({
    name,
    values,
    carried: unread(name) ? '' : values[0],
    frame: frames.get(name),
    language: languages.get(name),
  }))
}

// The inspector's rows for the tags holding several values, every value joined by ';' as
// the ffmetadata dump it reads joins a FLAC's repeated comment: ffmpeg lists an ID3 frame or
// TXXX by its first value and an M4A freeform atom by its last, and a v2.3 IPLS not at all
// (`unlisted`, a row of its own).
export type ShownList = ForeignTag & { unlisted?: true }

function foreignListsOf(f: TagFile): ShownList[] {
  return multiValuedTags(f)
    .filter(({ values, language }) => values.length > 1 && language === undefined)
    .map(({ name, values, carried, frame }) => ({
      name,
      value: values.join(';'),
      ...(carried === '' && frame && { unlisted: true as const }),
    }))
}

// Never carried by carryUnmanagedTags whatever the source holds: Surco's own fields, the
// mirrors writeTags clears, and the cue blobs the cue carries own. Traktor's tree rides a
// FLAC as a TRAKTOR4 comment that copyCuesFromFlac re-armors as a PRIV, dropping its text
// mirror; Serato's SERATO_ ones are carrySeratoCues' to keep or drop.
const NEVER_CARRIED = new Set([
  ...VORBIS_MANAGED,
  ...TXXX_NATIVE_MIRRORS.map((name) => name.toLowerCase()),
  FLAC_CUE_FIELD.toLowerCase(),
])

// Names that mean one of Surco's fields only on ID3 (ffprobe reads a TXXX PERFORMER as the
// conductor): carried into ID3 they would come back as that field, and carried out of it
// they would credit the field's value as something else. Between an M4A and a FLAC they
// mean nothing else and are kept.
const ID3_ALIASES = new Set(
  TAG_FIELDS.flatMap((f) => f.id3Aliases ?? []).map((name) => name.toLowerCase()),
)

// The sort names' MP4 home: the atoms Music sorts the library by.
const MP4_SORT_ATOMS: Record<string, string> = { TSOP: 'soar', TSOA: 'soal', TSOT: 'sonm' }

// ffmpeg carries a source's tags into an MP3 or AIFF cut to one value, a TSOP as a TXXX
// "artist-sort" nothing reads, and into a WAV or an ALAC not at all; a same-format MP3 or
// AIFF update lost the sort names to TagLib's v2.3 rendering (measured 23/11/2026 with the
// bundled ffmpeg). Each tag Surco does not manage comes back from the source in the target's
// own form, a TXXX or text frame on ID3, a freeform or sort atom on MP4 and a comment on
// the FLAC an M4A becomes (see m4aTags). `owned` names
// what Surco wrote, cleared on purpose or the DJ deleted: those stay as they are.
// Best-effort, like copyCueFrames: a file TagLib cannot open stays as ffmpeg wrote it.
export function carryUnmanagedTags(dest: string, source: string, owned: string[]): void {
  const skipped = new Set(owned.map((name) => name.toLowerCase()))
  const id3 = !/\.(m4a|flac)$/i.test(dest)
  const fromId3 = !/\.(m4a|flac)$/i.test(source)
  try {
    const from = TagFile.createFromPath(source)
    try {
      const tags = multiValuedTags(from).filter(
        ({ name, values }) =>
          values.length > 0 &&
          !NEVER_CARRIED.has(name.toLowerCase()) &&
          !((id3 || fromId3) && ID3_ALIASES.has(name.toLowerCase())) &&
          !skipped.has(name.toLowerCase()) &&
          !/^serato_/i.test(name),
      )
      if (tags.length === 0) return
      const out = TagFile.createFromPath(dest)
      try {
        const carry = (tag: CarriedTag) =>
          extname(dest).toLowerCase() === '.m4a'
            ? carryToMp4(out.tag as Mpeg4AppleTag, tag)
            : extname(dest).toLowerCase() === '.flac'
              ? carryToXiph(out.getTag(TagTypes.Xiph, true) as XiphComment, tag)
              : tag.language !== undefined
                ? carryCommentToId3(out, tag)
                : carryToId3(out, tag)
        if (tags.filter(carry).length === 0) return
        // TagLib's save rewrites a v2.3 TCON, doubling each '(' of the genre ffmpeg wrote.
        if (id3) {
          const tag = out.getTag(TagTypes.Id3v2, false) as Id3v2Tag | undefined
          if (tag) keepGenreParentheses(tag)
        }
        out.save()
      } finally {
        out.dispose()
      }
    } finally {
      from.dispose()
    }
  } catch {
    // The DJ's other tags are worth carrying, never worth failing a finished conversion for.
  }
}

type CarriedTag = {
  name: string
  values: string[]
  frame?: string
  language?: string
  vorbis?: string
}

// An M4A's standard text atoms Surco does not manage, under the name ffmpeg lists each by,
// or Picard's for the work and movement ffmpeg does not read, with the sort names' own
// ID3 frame and Vorbis field. ffmpeg carried the rest of these into an MP3, AIFF or FLAC as
// a TXXX or comment under that name, and the sort names where nothing sorts by them.
const M4A_TEXT_ATOMS: [string, string, string?, string?][] = [
  ['sonm', 'sort_name', 'TSOT', 'TITLESORT'],
  ['soar', 'sort_artist', 'TSOP', 'ARTISTSORT'],
  ['soaa', 'sort_album_artist', 'TSO2', 'ALBUMARTISTSORT'],
  ['soal', 'sort_album', 'TSOA', 'ALBUMSORT'],
  ['soco', 'sort_composer', 'TSOC', 'COMPOSERSORT'],
  ['sosn', 'sort_show'],
  ['catg', 'category'],
  ['purd', 'purchase_date'],
  ['©dir', 'director'],
  ['©wrk', 'WORK'],
  ['©mvn', 'MOVEMENTNAME'],
]

// Every freeform atom by the name ffmpeg reads it under, which drops its mean, and every
// value it holds, where ffmpeg kept the last; Serato's stay with carrySeratoCues.
function m4aTags(apple: Mpeg4AppleTag): CarriedTag[] {
  const items =
    (
      apple as unknown as {
        _ilstBox?: { children: { boxType: ByteVector; children: unknown[] }[] }
      }
    )._ilstBox?.children ?? []
  const tags: CarriedTag[] = []
  for (const item of items) {
    if (item.boxType.toString(StringType.Latin1) !== '----') continue
    const children = item.children as { boxType: ByteVector; text?: string }[]
    const named = (type: string) =>
      children.find((c) => c.boxType.toString(StringType.Latin1) === type)?.text ?? ''
    const [mean, name] = [named('mean'), named('name')]
    if (!mean || mean === 'com.serato.dj' || tags.some((tag) => tag.name === name)) continue
    tags.push({ name, values: apple.getItunesStrings(mean, name) })
  }
  for (const [atom, name, frame, vorbis] of M4A_TEXT_ATOMS)
    tags.push({
      name,
      values: apple.getQuickTimeStrings(ByteVector.fromString(atom, StringType.Latin1)),
      frame,
      vorbis,
    })
  return tags
}

function carryToId3(f: TagFile, { name, values, frame }: CarriedTag): boolean {
  const fresh = (f.tagTypesOnDisk & TagTypes.Id3v2) === 0
  const id3 = f.getTag(TagTypes.Id3v2, true) as Id3v2Tag
  if (fresh) id3.version = 3
  const mirrors = id3
    .getFramesByClassType<Id3v2UserTextInformationFrame>(
      Id3v2FrameClassType.UserTextInformationFrame,
    )
    .filter((fr) => fr.description.toLowerCase() === name.toLowerCase())
  const held = frame ? id3.frames.filter((fr) => fr.frameId.toString() === frame) : mirrors
  const texts = held.flatMap((fr) => [...(fr as Id3v2TextInformationFrame).text])
  // An ID3v2.3 text frame keeps its values joined by '/', a TXXX by a null.
  const separator = frame ? '/' : '\0'
  if (texts.join(separator) === values.join(separator)) return false
  for (const fr of new Set([...held, ...mirrors])) id3.removeFrame(fr)
  const text = frame
    ? Id3v2TextInformationFrame.fromIdentifier(Id3v2FrameIdentifiers[frame])
    : Id3v2UserTextInformationFrame.fromDescription(name)
  text.text = values
  id3.addFrame(text)
  return true
}

// A described COMM goes back as one, in place of the TXXX ffmpeg turned it into.
function carryCommentToId3(f: TagFile, { name, values, language }: CarriedTag): boolean {
  const fresh = (f.tagTypesOnDisk & TagTypes.Id3v2) === 0
  const id3 = f.getTag(TagTypes.Id3v2, true) as Id3v2Tag
  if (fresh) id3.version = 3
  const same = (description: string) => description.toLowerCase() === name.toLowerCase()
  const mirrors = id3
    .getFramesByClassType<Id3v2UserTextInformationFrame>(
      Id3v2FrameClassType.UserTextInformationFrame,
    )
    .filter((fr) => same(fr.description))
  const held = id3
    .getFramesByClassType<Id3v2CommentsFrame>(Id3v2FrameClassType.CommentsFrame)
    .filter((fr) => same(fr.description))
  if (mirrors.length === 0 && held.length === 1 && held[0].text === values[0]) return false
  for (const fr of [...held, ...mirrors]) id3.removeFrame(fr)
  const comment = Id3v2CommentsFrame.fromDescription(name, language)
  comment.text = values[0]
  id3.addFrame(comment)
  return true
}

// Under its own Vorbis name, in place of the comment ffmpeg wrote under its MP4 one.
function carryToXiph(xiph: XiphComment, { name, values, vorbis }: CarriedTag): boolean {
  const field = vorbis ?? name
  if (field === name && xiph.getField(field).join('\0') === values.join('\0')) return false
  xiph.removeField(name)
  xiph.setFieldAsStrings(field, ...values)
  return true
}

function carryToMp4(apple: Mpeg4AppleTag, { name, values, frame }: CarriedTag): boolean {
  const atom = frame && MP4_SORT_ATOMS[frame]
  if (atom) {
    const type = ByteVector.fromString(atom, StringType.Latin1)
    if (apple.getQuickTimeStrings(type).length > 0) return false
    apple.setQuickTimeStrings(type, values)
    return true
  }
  if (apple.getItunesStrings('com.apple.iTunes', name).length > 0) return false
  apple.setItunesStrings('com.apple.iTunes', name, ...values)
  return true
}

// Two MUSICBRAINZ_ARTISTID ids that ffmpeg turned into one nothing can look up. A tag Surco
// does not manage gets its values back from the source, only while the file still holds
// exactly the value ffmpeg carried: one the user deleted in the inspector, or emptied with
// the rest, was cleared and stays cleared.
function carryRepeatedComments(xiph: XiphComment, source: string, removed: string[]): void {
  const skipped = new Set(removed.map((name) => name.toLowerCase()))
  const f = TagFile.createFromPath(source)
  try {
    for (const { name, values, carried } of multiValuedTags(f)) {
      if (values.length < 2 || VORBIS_MANAGED.has(name.toLowerCase())) continue
      // A tag ffmpeg cannot read (a v2.3 IPLS) left nothing behind to tell a deletion from
      // a drop, so the DJ's deletions have to be named.
      if (skipped.has(name.toLowerCase())) continue
      const written = xiph.getField(name)
      if (written.join(';') === carried && written.length < 2)
        xiph.setFieldAsStrings(name, ...values)
    }
  } finally {
    f.dispose()
  }
}

// ffmpeg's flac muxer renames the comment on write whatever spelling it is handed
// (measured: `-metadata COMMENT=` and `-metadata comment=` both land as DESCRIPTION),
// so a FLAC target came out with the one field Traktor, Engine and mp3tag read for the
// comment gone and a DESCRIPTION in its place. A user saw exactly that comparing a file
// before and after an update (17/09/2026). Rewritten after the encode by TagLib, which
// writes the field under its own name: the value goes to COMMENT and DESCRIPTION is
// cleared, so a file an earlier Surco wrote does not keep the old text under the alias
// the reader falls back to. `multiFrom` is the file it was written from, whose
// multi-valued tags come back in this same save (see carryRepeatedComments), except the
// ones the DJ deleted (`removed`).
export function setFlacComment(
  file: string,
  comment: string,
  multiFrom?: string,
  removed: string[] = [],
): void {
  const f = TagFile.createFromPath(file)
  try {
    const xiph = f.getTag(TagTypes.Xiph, true) as XiphComment
    xiph.removeField('DESCRIPTION')
    if (comment.trim()) xiph.setFieldAsStrings('COMMENT', comment)
    else xiph.removeField('COMMENT')
    if (multiFrom) carryRepeatedComments(xiph, multiFrom, removed)
    f.save()
  } finally {
    f.dispose()
  }
}

// The FLAC counterpart of copyCueFrames. Traktor stores the same cue/beatgrid
// tree there, armored into a TRAKTOR4 Vorbis comment because comments are UTF-8
// text — and unlike ID3, ffmpeg copies that comment through a re-encode
// untouched. So nothing needs carrying over; the only case that needs work is a
// trim, where the surviving comment now measures from a start the file no longer
// has. Decode, re-anchor through the same parser MP3 uses, re-encode in place. A
// tree that can't be re-anchored is cleared only when the audio actually moved,
// matching what the ID3 path does with a frame it must drop — see `movesAudio` in
// applyCueShift for why a plain format change has to keep what it cannot parse.
// Best-effort: cue handling never fails an otherwise good conversion.
export function shiftFlacCues(file: string, shift?: CueShift): void {
  if (!shift) return
  try {
    const f = TagFile.createFromPath(file)
    try {
      const xiph = f.getTag(TagTypes.Xiph, false) as XiphComment | null
      const armored = xiph?.getField(FLAC_CUE_FIELD)?.[0]
      if (!xiph || !armored) return
      const patched = shiftTraktorCues(decodeBase91(armored), shift.shiftMs, shift.maxMs, shift.bpm)
      if (patched) xiph.setFieldAsStrings(FLAC_CUE_FIELD, encodeBase91(patched))
      else if (shift.movesAudio) xiph.removeField(FLAC_CUE_FIELD)
      else return
      f.save()
    } finally {
      f.dispose()
    }
  } catch {
    // Same bargain as the ID3 side: never break a successful conversion.
  }
}

// Cues crossing tag families: an ID3 source (MP3/AIFF) encoded to FLAC. Neither of the
// other two paths covers it — copyCueFrames writes ID3 frames a FLAC has no place for, and
// shiftFlacCues only re-anchors a TRAKTOR4 comment that rode the encode by itself, which is
// exactly what an ID3 source never produces (ffmpeg does not translate a PRIV frame into a
// Vorbis comment). So an AIFF crate converted to FLAC silently lost every cue. The PRIV
// frame holds the same tree the FLAC comment armors, so carrying it over is a re-armoring:
// read, re-anchor through the shared parser, write as base91.
// Best-effort, like both siblings: cues never fail an otherwise good conversion.
export function copyCuesToFlac(source: string, dest: string, shift?: CueShift): void {
  try {
    const tree = readTraktorTree(source)
    if (!tree) return
    // A trim has to move every stored position, and only the parsed tree can be re-anchored.
    // Traktor also writes the same payload inside an opaque GEOB blob, which no path here
    // parses; without a trim it needs no re-anchoring, so it still crosses over verbatim,
    // but a trim has to drop it rather than ship cues pointing at the wrong beats — the
    // same bargain the ID3 path already strikes in applyCueShift.
    // The calibration puts a shift on every MP3 crossing, so `movesAudio` is what keeps a
    // plain format change from discarding a tree this build merely cannot parse.
    const patched = shift ? shiftTraktorCues(tree, shift.shiftMs, shift.maxMs, shift.bpm) : tree
    const anchored = patched ?? (shift?.movesAudio ? null : tree)
    if (!anchored) return

    const out = TagFile.createFromPath(dest)
    try {
      const xiph = out.getTag(TagTypes.Xiph, true) as XiphComment
      xiph.setFieldAsStrings(FLAC_CUE_FIELD, encodeBase91(anchored))
      out.save()
    } finally {
      out.dispose()
    }
  } catch {
    // Same bargain as copyCueFrames and shiftFlacCues.
  }
}

// The mirror of copyCuesToFlac: a FLAC source encoded to an ID3 target (MP3/AIFF).
// copyCueFrames does not cover it — it reads ID3 frames off a FLAC and finds none — so the
// destination kept whatever ffmpeg made of the Vorbis comment on its own. ffmpeg maps an
// unrecognised comment to a TXXX text frame, which armors the tree under a description
// Traktor never reads: the cues look present to a tag inspector and are invisible in
// Traktor. Decode the comment, re-anchor through the shared parser, and write the PRIV
// frame real Traktor files carry — dropping that TXXX, or the file would ship the same tree
// twice in two alphabets.
// Best-effort, like every other cue path here: cues never fail an otherwise good conversion.
export function copyCuesFromFlac(source: string, dest: string, shift?: CueShift): void {
  try {
    // Not readFlacCueTree: some real FLAC libraries carry TRAKTOR4 in a leading ID3
    // PRIV/GEOB block rather than the Xiph comment, and reading only the comment left
    // those files copying their cues verbatim, with the shift applying to nothing.
    const tree = readCueTree(source)
    if (!tree) return
    // Same bargain as the siblings: a trim moved the audio under the stored positions, and
    // a tree that cannot be re-anchored is dropped rather than left pointing at wrong beats.
    // Without a move there is nothing to invalidate, so an unparseable tree crosses over as
    // it arrived — this path clears the destination's frames below, so dropping it here
    // would leave the file with no cues at all.
    const patched = shift ? shiftTraktorCues(tree, shift.shiftMs, shift.maxMs, shift.bpm) : tree
    const anchored = patched ?? (shift?.movesAudio ? null : tree)

    const out = TagFile.createFromPath(dest)
    try {
      const fresh = (out.tagTypesOnDisk & TagTypes.Id3v2) === 0
      const tag = out.getTag(TagTypes.Id3v2, true) as Id3v2Tag
      if (fresh) tag.version = 3
      removeTraktorTextMirror(tag)
      removeCueFrames(tag)
      if (anchored) {
        const priv = Id3v2PrivateFrame.fromOwner('TRAKTOR4')
        priv.privateData = ByteVector.fromByteArray(anchored)
        tag.addFrame(priv)
      }
      keepGenreParentheses(tag)
      out.save()
    } finally {
      out.dispose()
    }
  } catch {
    // Same bargain as copyCueFrames, shiftFlacCues and copyCuesToFlac.
  }
}

// The TXXX "TRAKTOR4" ffmpeg synthesises from the FLAC's Vorbis comment. Not a frame any
// Traktor file carries, and it holds the same tree the PRIV is about to carry properly, so
// it goes rather than lingering as a second, text-armored copy.
function removeTraktorTextMirror(tag: Id3v2Tag): void {
  const txxx = tag.getFramesByClassType<Id3v2UserTextInformationFrame>(
    Id3v2FrameClassType.UserTextInformationFrame,
  )
  for (const frame of txxx) if (frame.description === FLAC_CUE_FIELD) tag.removeFrame(frame)
}

// The armored tree out of a FLAC's Vorbis comment, decoded. The read half readCueTree
// already performs inline; split out so the FLAC→ID3 carry-over shares one definition of
// "the FLAC's cue tree" with it.
function readFlacCueTree(file: string): Uint8Array | null {
  try {
    const f = TagFile.createFromPath(file)
    try {
      const xiph = f.getTag(TagTypes.Xiph, false) as XiphComment | null
      const armored = xiph?.getField(FLAC_CUE_FIELD)?.[0]
      return armored ? decodeBase91(armored) : null
    } finally {
      f.dispose()
    }
  } catch {
    return null
  }
}

// The Traktor cue payload out of an ID3 source, or null when there is none to carry.
// Prefers the PRIV frame (raw tree, the shape shiftTraktorCues parses) and falls back to
// the GEOB blob, whose payload sits behind the frame's own header: an encoding byte, then
// NUL-terminated MIME type, filename and description strings.
function readTraktorTree(source: string): Uint8Array | null {
  try {
    const src = TagFile.createFromPath(source)
    try {
      const tag = src.getTag(TagTypes.Id3v2, false) as Id3v2Tag | null
      const priv = tag?.frames.find(isTraktorPriv)
      if (priv) return priv.privateData.toByteArray()
      // Every GEOB, not the first: a Mixed In Key file puts "Key" and "Energy" ahead of
      // anything else, so Traktor's object is rarely the one at the front.
      let mikCues: Uint8Array | null = null
      for (const frame of tag?.frames ?? []) {
        if (frame.frameId.toString() !== 'GEOB') continue
        const parts = geobParts(frame.render(4).toByteArray())
        if (!parts) continue
        if (isTraktorGeob(parts.description)) return parts.payload
        // Kept aside rather than returned on the spot: Traktor's own object always wins,
        // and it may still be sitting further down the frame list.
        if (parts.description === MIK_CUE_GEOB) mikCues = translateMixedInKey(parts.payload)
      }
      return mikCues
    } finally {
      src.dispose()
    }
  } catch {
    return null
  }
}

// The front cover embedded in a converted file, for rebuilding Traktor's own thumbnail
// cache (see traktorCoverCache.ts). Read straight off the finished output rather than
// carried from the conversion: the temp files a conversion works from are unlinked when
// it ends, long before the batch closes and the collection is written. Falls back to the
// first attached picture when nothing is tagged as the front cover — a file whose art
// carries no type is still the art Traktor is showing. Best-effort: an unreadable file
// or one with no picture comes back null, and the cached thumbnail simply stays as it is.
export function readEmbeddedCover(file: string): Buffer | null {
  try {
    const f = TagFile.createFromPath(file)
    try {
      const pictures = f.tag.pictures ?? []
      if (pictures.length === 0) return null
      const front = pictures.find((p) => p.type === PictureType.FrontCover) ?? pictures[0]
      return Buffer.from(front.data.toByteArray())
    } finally {
      f.dispose()
    }
  } catch {
    return null
  }
}

// What the self-check needs past the tag lines, from one parse: whether any picture is
// embedded, and the M4A numbers its trkn and tmpo atoms hold as integers. Throws when
// TagLib cannot open the file, so an unread file never passes as one with no cover.
export function readCoverAndNumbers(file: string): { cover: boolean; track: number; bpm: number } {
  const f = TagFile.createFromPath(file)
  try {
    return {
      cover: (f.tag.pictures ?? []).length > 0,
      track: f.tag.track,
      bpm: f.tag.beatsPerMinute,
    }
  } finally {
    f.dispose()
  }
}

// The NML sync needs the cue tree of the file that was just converted, not the source —
// a trim already re-anchored it there. ID3 (MP3/AIFF) and FLAC armor the same tree two
// different ways, so this decides by what the file actually carries rather than by
// extension: try the ID3 families first, and only open the file again for its Xiph
// comment if that came back empty (a FLAC has no ID3 tag to find in the first place, so
// readTraktorTree is a cheap, correct no-op there). Best-effort like every other cue path
// in this file — an unreadable file or a missing tree both come back as null.
export function readCueTree(file: string): Uint8Array | null {
  return readTraktorTree(file) ?? readFlacCueTree(file)
}

// Splits a rendered GEOB frame into the three NUL-terminated strings that describe the
// stored object and the payload itself: past the 10-byte frame header and the encoding
// byte come MIME type, filename and description.
export function geobParts(
  rendered: Uint8Array,
): { description: string; payload: Uint8Array } | null {
  let at = 11
  const fields: string[] = []
  for (let field = 0; field < 3; field++) {
    const start = at
    while (at < rendered.length && rendered[at] !== 0) at++
    fields.push(String.fromCharCode(...rendered.subarray(start, at)))
    at++
  }
  if (at >= rendered.length) return null
  return { description: fields[2], payload: rendered.subarray(at) }
}

// GEOB is a generic ID3 container, not Traktor's private frame: Mixed In Key stores "Key",
// "Energy", "CuePoints" and "BeatGrid" there, Serato its "Serato Overview" waveform and
// "Serato Markers2". Taking whichever GEOB came first shipped a 69-byte key string into
// the FLAC's Traktor cue field on a file Mixed In Key had touched — and which object won
// depended on the order the tools happened to write them in, so the same conversion gave
// different results on different tracks. Only Traktor's own object carries a TRMD tree.
function isTraktorGeob(description: string): boolean {
  return description === 'TRAKTOR4'
}

// Mixed In Key's cue object. Its payload is base64'd JSON, not the binary tree Traktor
// reads, so a track analysed only by Mixed In Key reached a FLAC with no cues at all —
// the positions were right there in the file, just in the wrong alphabet.
const MIK_CUE_GEOB = 'CuePoints'

function translateMixedInKey(payload: Uint8Array): Uint8Array | null {
  try {
    const json = Buffer.from(String.fromCharCode(...payload), 'base64').toString('utf8')
    return mixedInKeyCuesToTraktorTree(parseMixedInKeyCues(json))
  } catch {
    return null
  }
}

function isTraktorPriv(frame: Id3v2Frame): frame is Id3v2PrivateFrame {
  return frame instanceof Id3v2PrivateFrame && frame.owner === 'TRAKTOR4'
}

// The frames that carry Traktor's cues/beatgrid: the GEOB blob and the PRIV
// "TRAKTOR4" real Traktor MP3s use. The set to preserve when everything else is
// wiped — readCueFrames clones exactly these, clearExtras keeps exactly these.
function isTraktorCue(frame: Id3v2Frame): boolean {
  return frame.frameId.toString() === 'GEOB' || isTraktorPriv(frame)
}

// The cues an ID3 tag can actually be saved with: Traktor's PRIV, plus Traktor's own GEOB
// but not a foreign one. Read through the same geobParts/isTraktorGeob pair the cue reader
// uses, so "Traktor's object" means one thing in this file. A GEOB whose header won't
// parse is by definition not Traktor's and is the shape that throws on save.
//
// The render() here is not only a read: TagLib parses a frame lazily, and rendering it
// once leaves the object in the parsed state the save would otherwise reach halfway
// through writing. That is a side effect worth keeping deliberate rather than tidying
// into a cheaper header peek — measured against djotas' file, the four Mixed In Key
// objects throw when saved unrendered and survive when rendered first.
function isSafeCue(frame: Id3v2Frame): boolean {
  if (isTraktorPriv(frame)) return true
  if (frame.frameId.toString() !== 'GEOB') return false
  try {
    const parts = geobParts(frame.render(4).toByteArray())
    return parts !== null && isTraktorGeob(parts.description)
  } catch {
    return false
  }
}

function isSeratoGeob(frame: Id3v2Frame): boolean {
  if (frame.frameId.toString() !== 'GEOB') return false
  try {
    return geobParts(frame.render(4).toByteArray())?.description.startsWith('Serato ') === true
  } catch {
    return false
  }
}

// Drops the frames a cue carry-over is about to rewrite: every GEOB, and the
// Traktor PRIV specifically — other PRIV owners on the destination stay.
function removeCueFrames(tag: Id3v2Tag): void {
  tag.removeFrames(Id3v2FrameIdentifiers.GEOB)
  for (const frame of tag.frames.filter(isTraktorPriv)) tag.removeFrame(frame)
}

// The read half of copyCueFrames, also used by writeTags' cueSource merge: clones
// the source's GEOB frames (opaque blobs TagLib's attachment parser can choke on,
// so never parsed) plus the PRIV "TRAKTOR4" frame real Traktor MP3s carry.
// Best-effort like the copy itself — an unreadable source yields no cues.
// Whether an update that carries the source's cue frames over would drop some: a GEOB from
// Serato or Mixed In Key cannot be saved through TagLib (see isSafeCue). The conversion keeps
// a copy of the original then, since the update loses data even when the audio is copied.
export function dropsForeignCues(source: string): boolean {
  return readCueFrames(source).some((frame) => !isSafeCue(frame))
}

function readCueFrames(source: string, keep = isTraktorCue): Id3v2Frame[] {
  try {
    const src = TagFile.createFromPath(source)
    try {
      const tag = src.getTag(TagTypes.Id3v2, false) as Id3v2Tag | null
      const cues = tag?.frames.filter(keep) ?? []
      return cues.map((fr) => fr.clone())
    } finally {
      src.dispose()
    }
  } catch {
    return []
  }
}

// Applies a trim's re-anchoring to the carried frames; without a shift they pass
// through verbatim (a plain format change or gain never moves the cues in time).
// Dropping what cannot be re-anchored is right when the AUDIO moved under the cues: a
// trim leaves stored positions measuring from a start the file no longer has, and a
// ruler that is silently off is worse than none. It is wrong when nothing moved. The
// directional calibration (cueCalibration.ts) means the MP3 routes now always carry a
// shift, so without this distinction every frame this build cannot parse — another
// tool's blob, a future Traktor's — would be discarded on a plain format change. That is
// the v0.76 bug ("converting loses every cue") coming back through a new door.
//
// `movesAudio` is what tells the two apart: only a trim actually relocates the audio.
function applyCueShift(frames: Id3v2Frame[], shift?: CueShift): Id3v2Frame[] {
  if (!shift) return frames
  return frames.flatMap((frame) => {
    // A frame that is not Traktor's own is never ours to rewrite. It is dropped only
    // when a trim invalidated it; otherwise it rides across exactly as it arrived.
    if (!isTraktorPriv(frame)) return shift.movesAudio ? [] : [frame]
    const patched = shiftTraktorCues(
      frame.privateData.toByteArray(),
      shift.shiftMs,
      shift.maxMs,
      shift.bpm,
    )
    if (!patched) return shift.movesAudio ? [] : [frame]
    frame.privateData = ByteVector.fromByteArray(patched)
    return [frame]
  })
}

const toNumber = (value: string): number => {
  const n = Number(value)
  return value.trim() !== '' && Number.isFinite(n) ? n : 0
}

// The year field imports the source's `date` tag verbatim, which in FLAC/WAV rips is
// often a full date ("2024-03-01") that Number() turns into NaN — writing 0 and
// destroying the year. Take the leading 4-digit year; anything else falls back to the
// plain numeric parse.
export const toYear = (value: string): number => {
  const dated = value.trim().match(/^(\d{4})\b/)
  return dated ? Number(dated[1]) : toNumber(value)
}

const toArray = (value: string): string[] => (value.trim() ? [value] : [])

// The numeric track for TagLib's generic setter. A vinyl position ("A2") is not a
// number, so its digits are all that can ride the numeric slots (MP4's trkn atom
// holds integers only); the ID3 path rewrites the full text afterwards.
const toTrackNumber = (value: string): number => {
  const n = toNumber(value)
  if (n) return n
  // "3/12" is track 3 of 12, never 312: its digits only count for a position like "A2".
  const ofTotal = /^\s*(\d+)\s*\/\s*\d*\s*$/.exec(value)
  return ofTotal ? Number(ofTotal[1]) : toNumber(value.replace(/\D/g, ''))
}

// A disc given as "1/2" is disc 1 of 2; Number() alone dropped it.
const toDiscNumber = (value: string): number =>
  toNumber(value) || Number(/^\s*(\d+)\s*\/\s*\d*\s*$/.exec(value)?.[1] ?? 0)

// The total a "3/12" track or "1/2" disc number carries, for when no total of its own was
// given.
const totalInNumber = (value: string): number =>
  Number(/^\s*\d+\s*\/\s*(\d+)\s*$/.exec(value)?.[1] ?? 0)

// The fields no tag family gives a dedicated box: they ride TXXX descriptions in ID3 and
// "----" freeform atoms in MP4, under the names mp3tag writes so a collection tagged with
// that tool and one tagged here agree. One list for both containers, because the four
// collector fields were in TAG_FIELDS (so a plain ffmpeg convert wrote them) yet in no
// writeTags branch at all — which silently dropped them from every file the TagLib pass
// finishes: a rated MP3/AIFF, a WAV, an m4a.
function extendedFields(meta: TrackMetadata): Array<[string, string]> {
  return [
    ['CATALOGNUMBER', meta.catalogNumber],
    ['DISCOGS_RELEASE_ID', meta.discogsReleaseId ?? ''],
    ['MOOD', meta.mood ?? ''],
    ['ENERGY', meta.energy ?? ''],
    ['STYLE', meta.style ?? ''],
    ['COUNTRY', meta.country ?? ''],
    ['MEDIATYPE', meta.mediaType ?? ''],
    ['DISCOGS_RELEASE_URL', meta.discogsUrl ?? ''],
    ['QUALITY', meta.quality ?? ''],
    // The user's own fields, under the upper-case key (see shared/customFields).
    ...Object.entries(meta.custom ?? {}).map(([key, value]): [string, string] => [
      customTagName(key),
      value,
    ]),
  ]
}

export type Id3v2TextFrameId = (typeof Id3v2FrameIdentifiers)['TOPE']

// The fields with a standard ID3 text frame TagLib has no property for, and the name
// mp3tag gives each as an iTunes freeform atom (MP4 has no dedicated box for any of them).
function creditFields(meta: TrackMetadata): Array<[Id3v2TextFrameId, string, string]> {
  return [
    [Id3v2FrameIdentifiers.TOPE, 'ORIGARTIST', meta.originalArtist ?? ''],
    [Id3v2FrameIdentifiers.TEXT, 'LYRICIST', meta.lyricist ?? ''],
    [Id3v2FrameIdentifiers.TPE3, 'CONDUCTOR', meta.conductor ?? ''],
    [Id3v2FrameIdentifiers.TENC, 'ENCODEDBY', meta.encodedBy ?? ''],
  ]
}

// Replaces a standard ID3 text frame with the value, or removes it when the value is empty.
export function setTextFrame(tag: Id3v2Tag, frameId: Id3v2TextFrameId, value: string): void {
  tag.removeFrames(frameId)
  if (!value.trim()) return
  const frame = Id3v2TextInformationFrame.fromIdentifier(frameId)
  frame.text = [value]
  tag.addFrame(frame)
}

// ffmpeg's mp4 muxer writes only the atoms it has names for, so a same-format M4A update,
// copied through with no backup under "Only when the audio changes", lost every "----"
// atom the file had: the gapless iTunSMPB, Sound Check, MusicBrainz ids, other programs'
// own, and an M4A encoded again lost them just the same. Each comes back from the source
// unless it names a field Surco writes or reads, or one in `deleted`: what the user deleted,
// and the loudness figures of samples the file no longer holds. Serato's stay with
// carrySeratoCues, which keeps the cues and drops the analysis. Text atoms only, the kind
// TagLib can write back.
function carryFreeformAtoms(apple: Mpeg4AppleTag, source: string, deleted: string[]): void {
  const dropped = new Set(deleted.map((name) => name.toLowerCase()))
  const f = TagFile.createFromPath(source)
  try {
    const items =
      (
        f.tag as unknown as {
          _ilstBox?: { children: { boxType: ByteVector; children: unknown[] }[] }
        }
      )._ilstBox?.children ?? []
    for (const box of items) {
      if (box.boxType.toString(StringType.Latin1) !== '----') continue
      const children = box.children as { boxType: ByteVector; text?: string }[]
      const named = (type: string) =>
        children.find((c) => c.boxType.toString(StringType.Latin1) === type)?.text ?? ''
      const [mean, name] = [named('mean'), named('name')]
      const key = name.toLowerCase()
      if (!mean || mean === 'com.serato.dj' || MANAGED_ALIASES.has(key) || dropped.has(key))
        continue
      if (apple.getItunesStrings(mean, name).length > 0) continue
      const texts = (f.tag as Mpeg4AppleTag).getItunesStrings(mean, name)
      if (texts.length > 0) apple.setItunesStrings(mean, name, ...texts)
    }
  } finally {
    f.dispose()
  }
}

// The same remux lost these standard atoms too (measured 23/11/2026 with the bundled ffmpeg):
// the sort names Music sorts the library by, the classical work and movement, category,
// purchase date, director and narrator. Surco edits none of them, so each comes back from
// the source unless the user deleted it in the inspector, under the name ffmpeg lists it by.
// Left out on purpose, as fields Surco reads or writes: ©con (conductor), ©pub (label),
// ©enc (encoded by), rtng and stik (read as rating and media type), and ©too, the encoder
// stamp ffmpeg owns.
const CARRIED_ATOMS: [string, string?][] = [
  ['sonm', 'sort_name'],
  ['soar', 'sort_artist'],
  ['soaa', 'sort_album_artist'],
  ['soal', 'sort_album'],
  ['soco', 'sort_composer'],
  ['sosn', 'sort_show'],
  ['catg', 'category'],
  ['purd', 'purchase_date'],
  ['©dir', 'director'],
  ['akID', 'account_type'],
  ['©wrk'],
  ['©mvn'],
  ['©mvi'],
  ['©mvc'],
  ['shwm'],
  ['©nrt'],
]

type DataBoxes = { getQuickTimeDataBoxes(type: ByteVector): { data: ByteVector; flags: number }[] }

function carryStandardAtoms(apple: Mpeg4AppleTag, source: string, deleted: string[]): void {
  const dropped = new Set(deleted.map((name) => name.toLowerCase()))
  const f = TagFile.createFromPath(source)
  try {
    for (const [atom, listedAs] of CARRIED_ATOMS) {
      if (listedAs && dropped.has(listedAs)) continue
      const type = ByteVector.fromString(atom, StringType.Latin1)
      const boxes =
        (f.tag as unknown as { _ilstBox?: DataBoxes })._ilstBox?.getQuickTimeDataBoxes(type) ?? []
      if (boxes.length > 0)
        apple.setQuickTimeData(
          type,
          boxes.map((b) => b.data),
          boxes[0].flags,
        )
    }
  } finally {
    f.dispose()
  }
}

// The MP4 counterpart of setUserText: writes a freeform atom, or removes it when the value
// is empty. setItunesStrings with no data strings is TagLib's own way of clearing one, so
// an emptied field leaves nothing behind rather than keeping the previous value.
function setItunesText(apple: Mpeg4AppleTag, name: string, value: string): void {
  if (value.trim()) apple.setItunesStrings('com.apple.iTunes', name, value)
  else apple.setItunesStrings('com.apple.iTunes', name)
}

// TagLib's comment setter takes every COMM frame for the comment: emptied, it removed them
// all, iTunes' Sound Check (iTunNORM) and gapless counts (iTunSMPB, iTunPGAP) and another
// player's own field with them, and with no plain comment to reuse it wrote the new one
// over one of those. The comment is the COMM with no description, the one ffmpeg and the
// DJ software read, so the described ones are set aside while `write` sets it.
export function keepDescribedComments(f: TagFile, write: () => void): void {
  const id3 = f.getTag(TagTypes.Id3v2, false) as Id3v2Tag | null
  const described =
    id3
      ?.getFramesByClassType<Id3v2CommentsFrame>(Id3v2FrameClassType.CommentsFrame)
      .filter((frame) => frame.description) ?? []
  for (const frame of described) id3?.removeFrame(frame)
  write()
  for (const frame of described) id3?.addFrame(frame)
}

// node-taglib-sharp keeps its TXXX user-text accessors private, but the catalog
// number lives in a TXXX frame. This mirrors the library's own setUserTextAsString
// through its public frame API: an empty value clears the frame, otherwise it is
// created if missing and its text replaced.
// Every frame under the description is the field's, in any case: a second one an ID3v2.3
// tagger wrote for a second value would otherwise read back beside what the DJ set.
export function setUserText(tag: Id3v2Tag, description: string, text: string): void {
  const [found, ...extra] = tag
    .getFramesByClassType<Id3v2UserTextInformationFrame>(
      Id3v2FrameClassType.UserTextInformationFrame,
    )
    .filter((fr) => fr.description.toUpperCase() === description.toUpperCase())
  for (const fr of extra) tag.removeFrame(fr)
  let frame = found
  if (!text) {
    if (frame) tag.removeFrame(frame)
    return
  }
  if (!frame) {
    frame = Id3v2UserTextInformationFrame.fromDescription(description)
    tag.addFrame(frame)
  }
  frame.text = [text]
}

// The numeric year setter rewrites only the year, so a date the file already carried
// kept its old day and month beside the new year (TDAT in v2.3). The date frames are
// rebuilt from the field instead. By hand, because TagLib's own v2.3 rendering of a
// TDRC writes TDAT month-first, where the spec (and ffmpeg) put the day first.
export function setId3Date(id3: Id3v2Tag, value: string): void {
  for (const id of ['TYER', 'TDAT', 'TIME', 'TDRC'] as const)
    id3.removeFrames(Id3v2FrameIdentifiers[id])
  const date = fullDateOf(value)
  const year = toYear(value)
  const dateFrames: Array<[keyof typeof Id3v2FrameIdentifiers, string]> =
    id3.version === 3
      ? [
          ['TYER', year ? String(year) : ''],
          ['TDAT', date ? `${date.slice(8, 10)}${date.slice(5, 7)}` : ''],
        ]
      : [['TDRC', date || (year ? String(year) : '')]]
  for (const [id, text] of dateFrames) {
    if (!text) continue
    const frame = Id3v2TextInformationFrame.fromIdentifier(Id3v2FrameIdentifiers[id])
    frame.text = [text]
    id3.addFrame(frame)
  }
}

// The grouping's mirror goes the same way, and it rides GRP1 beside TIT1: Traktor and
// every other tagger read TIT1, Apple Music its own GRP1, which also wins when Surco
// reads the file back, so a stale one would undo the edit. Not on a WAV: Apple Music
// reads no tags from one at import, so a GRP1 there would only shadow the TIT1 another
// tool edits.
export function setId3Grouping(id3: Id3v2Tag, value: string, ext: string): void {
  for (const fr of id3.frames.filter((frame) => frame.frameId.toString() === 'GRP1'))
    id3.removeFrame(fr)
  if (value.trim() && ext !== '.wav') {
    const grp1 = Id3v2TextInformationFrame.fromIdentifier(GRP1)
    grp1.text = [value]
    id3.addFrame(grp1)
  }
}

// Upserts one POPM frame (keyed by its user/email) with the given 0–255 byte.
function setPopm(tag: Id3v2Tag, user: string, byte: number): void {
  const frames = tag.getFramesByClassType<Id3v2PopularimeterFrame>(
    Id3v2FrameClassType.PopularimeterFrame,
  )
  let frame = Id3v2PopularimeterFrame.find(frames, user)
  if (!frame) {
    frame = Id3v2PopularimeterFrame.fromUser(user)
    tag.addFrame(frame)
  }
  frame.rating = byte
}

// Writes the star rating into TWO POPM frames so it round-trips in both worlds:
// Traktor (its own user, linear steps of 51) and Windows Media Player / foobar's
// %RATING WMP% (the "Windows Media Player 9 Series" user, non-linear ramp). An
// empty rating is left untouched rather than cleared, so converting a file never
// wipes a rating we didn't surface in the editor — unless `clear` is set, the
// "clear metadata" intent that wants the rating gone like every other field.
function setRating(tag: Id3v2Tag, stars: string, clear: boolean): void {
  const n = Number(stars)
  if (!stars.trim() || !Number.isFinite(n) || n <= 0) {
    if (clear) tag.removeFrames(Id3v2FrameIdentifiers.POPM)
    return
  }
  setPopm(tag, TRAKTOR_RATING_USER, starsToRating(n))
  setPopm(tag, WMP_RATING_USER, starsToWmpRating(n))
}

// A malformed UFID kills the ENTIRE tag write, not just its own frame: TagLib's
// parseFields splits the payload on the null delimiter and demands exactly two
// fields, returning early — and leaving owner/identifier unset — when it gets
// anything else. renderFields then feeds that undefined to ByteVector.fromString
// and throws "Argument null: text was not provided", so every MP3→MP3 convert and
// every in-place update of the file failed outright, while the same file converted
// fine to FLAC/WAV/AIFF/ALAC (those never re-render the ID3). Measured on a user's
// files (21/09/2026): 8 of 9, and 12 of the 14 UFID-carrying MP3s in an 847-file
// library — Beatport leaves the identifier empty, jhutveckling.se puts nulls inside
// it. Only the broken ones go: a UFID that renders is a store's identifier doing no
// harm, and dropping it would be deleting someone else's data for no gain.
export function dropBrokenUfids(id3: Id3v2Tag): void {
  for (const frame of id3.frames.slice()) {
    if (frame.frameId.toString() !== 'UFID') continue
    const ufid = frame as unknown as { owner?: string; identifier?: unknown }
    if (ufid.owner == null || ufid.identifier == null) id3.removeFrame(frame)
  }
}

// TagLib writes every '(' of a v2.3 genre as '((' (the spec's escape for a refinement
// after an ID3v1 number), and it renders the genre on every save: Beatport's
// "Techno (Peak Time / Driving)" came back "Techno ((Peak Time / Driving)", doubling again
// on each later save. A genre holding one goes out as plain text instead, the way ffmpeg
// writes it; the rest keep TagLib's rendering, which round-trips an ID3v1 "(35)".
export function keepGenreParentheses(id3: Id3v2Tag): void {
  if (id3.version !== 3) return
  const [tcon] = id3.getFramesByIdentifier<Id3v2TextInformationFrame>(
    Id3v2FrameClassType.TextInformationFrame,
    Id3v2FrameIdentifiers.TCON,
  )
  const text = tcon?.text.join(';') ?? ''
  if (!text.includes('(')) return
  const data = ByteVector.concatenate(
    StringType.UTF16,
    ByteVector.fromString(text, StringType.UTF16),
  )
  id3.replaceFrame(tcon, Id3v2UnknownFrame.fromData(Id3v2FrameIdentifiers.TCON, data))
}

// Overwrites the metadata fields we manage and leaves every other frame — most
// importantly Traktor's GEOB cue/beatgrid blob — untouched. An empty field is
// written as empty so clearing a value in the editor clears it on disk too,
// matching the metadata the ffmpeg path would have produced. `removeCover` drops
// the embedded art with no replacement, for when the user clears the artwork.
// `cueSource` carries the cue frames over from that file in this same save —
// TagLib's save can rewrite the whole file, so a conversion that needs both the
// rating and the cues merges them into one pass instead of rewriting a 100MB+
// AIFF twice. `cueShift` re-anchors them when a trim moved the audio, exactly
// like copyCueFrames. ID3 targets only; the m4a early-return below ignores it,
// matching copyCueFrames' scope. `clearExtras` is the "clear metadata" intent: it
// wipes the rating that would otherwise be preserved-on-empty (the cover already
// goes via removeCover), so a cleared file keeps none of the fields we manage.
// `foreignRemoved` names the third-party tags the inspector's per-tag delete marked —
// applied on both ID3 and m4a regardless of clearExtras, unlike the fields above.
// `carryAtoms` brings an m4a cueSource's atoms back into the m4a written from it, copied
// through or encoded again (see carryFreeformAtoms).
export function writeTags(
  file: string,
  meta: TrackMetadata,
  coverPath?: string,
  removeCover = false,
  cueSource?: string,
  cueShift?: CueShift,
  clearExtras = false,
  foreignRemoved: string[] = [],
  carryAtoms = false,
): void {
  const bpm = bpmText(meta.bpm)
  const f = TagFile.createFromPath(file)
  try {
    if (extname(file).toLowerCase() === '.mp3') {
      f.removeTags(TagTypes.Id3v1)
      if (clearExtras) f.removeTags(TagTypes.Ape)
    }
    const tag = f.tag
    // M4A carries iTunes atoms in a single ILST box with no per-frame overwrite
    // semantics like ID3's frame IDs — Tag.clear() (AppleTag: _ilstBox.clearChildren())
    // is the only way to reach a foreign atom the app doesn't manage, so on clearExtras
    // it must run before the generic assignments below repopulate the managed atoms.
    if (extname(file).toLowerCase() === '.m4a' && clearExtras) tag.clear()
    // "Empty every metadata field" must reach frames the app never wrote — a foreign
    // NOTES/COMM/TXXX another tool left behind survived the managed-field overwrite and
    // read as junk the user couldn't clear. On clearExtras, drop every frame the file
    // carried, including the Traktor cue frames (GEOB, PRIV "TRAKTOR4") — "clear
    // everything" means the beatgrid too; a cueSource merge below still re-injects them for
    // a carry-over conversion. Up front, before this save writes anything: the clear stays
    // armed after the user refills the form, and wiping after the assignments below threw
    // the refilled title, artist and album away with the junk. Iterate a copy since
    // removeFrame mutates id3.frames as it goes.
    if (extname(file).toLowerCase() !== '.m4a' && clearExtras) {
      const old = f.getTag(TagTypes.Id3v2, true) as Id3v2Tag
      for (const frame of old.frames.slice()) old.removeFrame(frame)
    }
    tag.title = meta.title
    tag.performers = toArray(meta.artist)
    tag.album = meta.album
    tag.albumArtists = toArray(meta.albumArtist)
    tag.year = toYear(meta.year)
    tag.genres = toArray(meta.genre)
    tag.grouping = meta.grouping
    keepDescribedComments(f, () => {
      tag.comment = meta.comment
    })
    tag.track = toTrackNumber(meta.trackNumber)
    tag.trackCount = toNumber(meta.trackTotal ?? '') || totalInNumber(meta.trackNumber)
    tag.disc = toDiscNumber(meta.discNumber)
    tag.discCount = toNumber(meta.discTotal ?? '') || totalInNumber(meta.discNumber)
    tag.beatsPerMinute = Math.round(toNumber(bpm))
    tag.initialKey = meta.key
    tag.remixedBy = meta.remixArtist
    tag.publisher = meta.publisher
    tag.composers = toArray(meta.composer ?? '')
    tag.isrc = meta.isrc ?? ''
    tag.copyright = meta.copyright ?? ''
    tag.subtitle = meta.mixName ?? ''
    tag.isCompilation = meta.compilation === '1'
    if (extname(file).toLowerCase() === '.wav') {
      const info = f.getTag(TagTypes.RiffInfo, false) as InfoTag | null
      info?.setValuesFromStrings('IART', toArray(meta.artist))
    }

    // TagLib maps `publisher` to Vorbis ORGANIZATION, the canonical name for the record
    // label — and the one name Traktor does not look at. It reads LABEL, so on FLAC the
    // label Surco wrote was invisible there while the same field on MP3 (ID3 TPUB) worked,
    // which is exactly the asymmetry djotas hit. Write both aliases: LABEL for Traktor,
    // PUBLISHER for the shops and taggers that use it (his purchased FLACs carry both).
    // Cleared together too, or emptying the field in the editor leaves the old label in
    // whichever alias the next program happens to read.
    if (extname(file).toLowerCase() === '.flac') {
      const xiph = f.getTag(TagTypes.Xiph, true) as XiphComment
      for (const field of ['LABEL', 'PUBLISHER']) {
        if (meta.publisher.trim()) xiph.setFieldAsStrings(field, meta.publisher)
        else xiph.removeField(field)
      }
    }

    // M4A carries iTunes atoms, not ID3: the generic assignments above cover it
    // (TagLib maps bpm to tmpo, grouping to ©grp…), the cover rides the covr atom via
    // the generic pictures setter, and no Id3v2 tag is ever forced into the container —
    // that genuinely corrupts the file for strict readers. What the extras needed was not
    // ID3 but a home of their own: MP4 keeps arbitrary values in "----" freeform atoms,
    // the same route the foreign-tag clearing below already uses and the one TagLib writes
    // ReplayGain and MusicBrainz ids through. Without it a converted m4a came back with no
    // catalog number, Discogs ids, energy or mood at all.
    if (extname(file).toLowerCase() === '.m4a') {
      if (coverPath || removeCover) f.tag.pictures = []
      if (coverPath) {
        const picture = Picture.fromPath(coverPath)
        picture.type = PictureType.FrontCover
        f.tag.pictures = [picture]
      }
      // Foreign tags the user marked in the inspector: same "----" freeform route
      // TagLib itself uses to write every managed atom it doesn't have a dedicated
      // box for (ReplayGain, MusicBrainz ids…), under the MEAN every tagger writes.
      // Applies always, like the ID3 route below — independent of clearExtras. Ahead of
      // the writes, as there: names match regardless of case, so clearing VinylCondition
      // after writing a custom field's VINYLCONDITION erased it.
      // The rating is the one extra that stays behind: it lives in a POPM frame, an ID3
      // structure MP4 has no counterpart for, and the reader on the other side (readMeta)
      // only ever looks for POPM. Armoring it into a freeform atom would write bytes
      // nothing reads back — not even Surco itself.
      const apple = f.tag as Mpeg4AppleTag
      if (carryAtoms && cueSource && !clearExtras) {
        carryFreeformAtoms(apple, cueSource, foreignRemoved)
        carryStandardAtoms(apple, cueSource, foreignRemoved)
      }
      const date = fullDateOf(meta.year)
      if (date) apple.setQuickTimeString(Mpeg4BoxType.DAY, date)
      for (const name of foreignRemoved) apple.setItunesStrings('com.apple.iTunes', name)
      for (const [name, value] of extendedFields(meta)) setItunesText(apple, name, value)
      for (const [, name, value] of creditFields(meta)) setItunesText(apple, name, value)
      f.save()
      return
    }

    const id3 = f.getTag(TagTypes.Id3v2, true) as Id3v2Tag
    // Pin to ID3v2.3 so the tag matches the ffmpeg conversion path (-id3v2_version 3)
    // and stays readable on the CDJ/rekordbox/Serato setups that mishandle v2.4 —
    // and, for WAV, in mp3tag, which ignores a v2.4 "id3 " chunk entirely.
    if (ID3_V23.has(extname(file).toLowerCase())) id3.version = 3
    setId3Date(id3, meta.year)
    dropBrokenUfids(id3)
    // The foreign tags the user marked in the inspector: remove them by name. Covers
    // every TXXX and described COMM under that description, in any case as ffmpeg and the
    // inspector match it, and any frame whose id matches the name outright, or that the
    // inspector lists by ffmpeg's name for it (a TSOP as artist-sort). Applies always, not
    // just on clearExtras.
    for (const name of foreignRemoved) {
      const upper = name.toUpperCase()
      for (const fr of id3.frames.filter((frame) => {
        const id = frame.frameId.toString()
        return (
          id.toUpperCase() === upper ||
          FFMPEG_ID3_TEXT_NAMES[id] === upper ||
          ((id === 'TXXX' || id === 'COMM') &&
            (frame as Id3v2CommentsFrame).description.toUpperCase() === upper)
        )
      })) {
        id3.removeFrame(fr)
      }
    }
    // The extras with no standard frame, on the de-facto TXXX keys the ffmpeg path writes:
    // catalog number, Discogs ids, the DJ's mood/energy judgement and the collector fields
    // off the release. Shared with the m4a branch above so neither container can drift.
    for (const [name, value] of extendedFields(meta)) setUserText(id3, name, value)
    for (const [frameId, , value] of creditFields(meta)) setTextFrame(id3, frameId, value)
    // Original year has no TagLib property, so it rides the raw frame. The TDOR
    // identifier is version-aware: on the v2.3 tags pinned above it renders as
    // TORY, its v2.3 predecessor.
    id3.removeFrames(Id3v2FrameIdentifiers.TDOR)
    if (meta.originalYear?.trim()) {
      const tory = Id3v2TextInformationFrame.fromIdentifier(Id3v2FrameIdentifiers.TDOR)
      tory.text = [meta.originalYear]
      id3.addFrame(tory)
    }
    setRating(id3, meta.rating ?? '', clearExtras)
    // ffmpeg maps a source's Vorbis fields onto TXXX frames when it muxes the ID3 tag, and
    // for these two that mirrors a frame this pass writes natively: the comment lands in
    // COMM, the rating in POPM. Neither setter touches a TXXX, so both values ended up on
    // the file twice — mp3tag lists a second "COMMENT" and a second "RATING WMP" row, the
    // rating printed as its raw byte next to the same rating printed as stars. The native
    // frame is the one every DJ tool reads, so the text mirror goes.
    for (const mirrored of TXXX_NATIVE_MIRRORS) setUserText(id3, mirrored, '')
    setId3Grouping(id3, meta.grouping, extname(file).toLowerCase())
    // Mood and energy ride that same shared list. Mood's standard frame (TMOO) is
    // ID3v2.4-only — TagLib has no v2.3 equivalent, so on the v2.3 tags pinned above it
    // would be silently dropped on save. TXXX "MOOD" is what ffmpeg writes for a mood tag
    // anyway, and what mp3tag and Traktor read. Energy has no standard frame at all;
    // TXXX "ENERGY" is Mixed In Key's key.

    // A vinyl-position track number ("A2") or a zero-padded one ("01/09") is text the
    // numeric tag.track and tag.trackCount setters above cannot hold — they wrote the
    // bare digits. Rewrite the TRCK frame with the verbatim value so the side position
    // and the padding survive, matching what the ffmpeg conversion path writes with
    // `-metadata track=`.
    const trackNumber = meta.trackNumber.trim()
    if (trackNumber) {
      const total = (meta.trackTotal ?? '').trim()
      id3.removeFrames(Id3v2FrameIdentifiers.TRCK)
      const trck = Id3v2TextInformationFrame.fromIdentifier(Id3v2FrameIdentifiers.TRCK)
      trck.text = [total && /^\d+$/.test(trackNumber) ? `${trackNumber}/${total}` : trackNumber]
      id3.addFrame(trck)
    }
    // Same story for a fractional tempo ("150.55", what Traktor and Mixed In Key write):
    // the numeric bpm setter above only holds an unsigned integer, so it took the rounded
    // value and TagLib threw on the decimal before this fix. TBPM is a text frame, so the
    // ID3 path rewrites it verbatim — matching `-metadata TBPM=` on the ffmpeg path.
    if (!Number.isInteger(toNumber(bpm))) {
      id3.removeFrames(Id3v2FrameIdentifiers.TBPM)
      const tbpm = Id3v2TextInformationFrame.fromIdentifier(Id3v2FrameIdentifiers.TBPM)
      tbpm.text = [bpm]
      id3.addFrame(tbpm)
    }

    if (coverPath || removeCover) {
      // TagLib models APIC and GEOB as the same attachment kind, so the generic
      // `pictures` setter would wipe the GEOB cue frame along with the old art.
      // Removing only APIC leaves GEOB in place; the new picture (if any) is then
      // appended, so removeCover with no coverPath simply clears the art.
      id3.removeFrames(Id3v2FrameIdentifiers.APIC)
    }
    if (coverPath) {
      const picture = Picture.fromPath(coverPath)
      picture.type = PictureType.FrontCover
      picture.description = coverName(meta)
      id3.addFrame(Id3v2AttachmentFrame.fromPicture(picture))
    }

    // Skipped on clearExtras: the frame wipe above already dropped the cue, and a
    // re-encode to a different ID3 format folds this carry-over into the same
    // writeTags call as the rating (see ffmpeg.ts), so without this guard "clear
    // everything" would silently bring the cue right back.
    if (cueSource && !clearExtras) {
      const carried = applyCueShift(readCueFrames(cueSource), cueShift)
      // A GEOB is an opaque blob everywhere else, but saving an ID3 tag renders every
      // frame, and rendering a GEOB goes through TagLib's attachment parser, which throws
      // "Argument out of range" on objects it cannot read as an attachment. Serato's and
      // Mixed In Key's are exactly that, and real crates carry them alongside Traktor's —
      // djotas' own file has four — so one foreign object killed the whole conversion.
      // Traktor's own GEOB renders fine, so the file keeps that one (and the PRIV) and
      // drops only what would take it down.
      //
      // This was gated on WAV alone, the container where it first surfaced. AIFF renders
      // its frames on save just the same, so an MP3 with a Mixed In Key BeatGrid object
      // converted to AIFF died with that message and produced no file at all — the cue
      // carry-over taking an already-finished conversion down with it. The filter belongs
      // on every ID3 target, not on the container that happened to surface it first.
      const cues = carried.filter(isSafeCue)
      if (cues.length > 0) {
        removeCueFrames(id3)
        for (const frame of cues) id3.addFrame(frame)
      }
    }

    // A WAV can hold both a RIFF "INFO" chunk and an ID3v2 "id3 " chunk, and which one a
    // program reads is not ours to choose: ffmpeg's WAV demuxer reads INFO and ignores the
    // ID3 text frames, and so does Traktor. This used to delete INFO, so a converted WAV
    // showed no artist and its file name as the title in Traktor while mp3tag (an ID3
    // reader) showed it correctly — djotas hit exactly that. The deletion was there because
    // INFO has no grouping field, so a stale chunk left grouping unreadable on re-import;
    // but it traded a whole DJ program's view of the file for one field. Both tags stay
    // now. ffmpeg wrote this conversion's own INFO from the same metadata moments ago, so
    // nothing here is stale, and grouping keeps round-tripping through ID3 via the TIT1
    // fallback in readItunesGrouping.

    keepGenreParentheses(id3)
    f.save()
  } finally {
    f.dispose()
  }
}
