import { extname } from 'node:path'
import {
  CombinedTag,
  Id3v2FrameClassType,
  Id3v2FrameIdentifiers,
  Id3v2Tag,
  type Id3v2UserTextInformationFrame,
  InfoTag,
  Mpeg4AppleDataBoxFlagType,
  Mpeg4AppleTag,
  Mpeg4BoxType,
  StringType,
  type Tag,
  File as TagFile,
  TagTypes,
  XiphComment,
} from 'node-taglib-sharp'
import { fullDateOf } from '../shared/tagFields'
import type { ReviewWriteField } from '../shared/types'
import {
  dropBrokenUfids,
  type Id3v2TextFrameId,
  id3GroupingOf,
  keepDescribedComments,
  keepGenreParentheses,
  setId3Date,
  setId3Grouping,
  setUserText as setId3UserText,
  setTextFrame,
  toYear,
} from './tags'

// Kept apart from musicFieldWrite so the analysis worker can load it without dragging in
// ffmpeg.ts, which pulls electron and the ffmpeg binaries into the worker thread.
export type FieldWrite = 'written' | 'unchanged'

export type TagWriteField = ReviewWriteField | 'comment'

export interface TagFieldChange {
  field: TagWriteField
  from: string
  to: string
}

const same = (a: string, b: string): boolean => a.normalize('NFC') === b.normalize('NFC')

const xiphCommentOf = (tag: XiphComment): string | undefined =>
  tag.getField('COMMENT')[0] || tag.getField('DESCRIPTION')[0]

const id3CommentOf = (tag: Id3v2Tag): string | undefined =>
  tag.comment ||
  tag
    .getFramesByClassType<Id3v2UserTextInformationFrame>(
      Id3v2FrameClassType.UserTextInformationFrame,
    )
    .find((frame) => frame.description.toLowerCase() === 'comment')?.text?.[0]

function valuesOf(tag: Tag, field: TagWriteField): string[] {
  switch (field) {
    case 'title':
      return tag.title ? [tag.title] : []
    case 'album':
      return tag.album ? [tag.album] : []
    case 'artist':
      return tag.performers
    case 'albumArtist':
      return tag.albumArtists
    case 'genre': {
      const genres = tag.genres
      if (genres.length < 2 || !(tag instanceof Mpeg4AppleTag)) return genres
      // TagLib splits an M4A genre on ";"; the review compares the text as the file has it.
      return tag
        .getQuickTimeData(Mpeg4BoxType.GEN, Mpeg4AppleDataBoxFlagType.ContainsText)
        .map((text) => text.toString(StringType.UTF8))
    }
    case 'year':
      return tag.year ? [String(tag.year)] : []
    case 'grouping': {
      const grouping = tag instanceof Id3v2Tag ? id3GroupingOf(tag) : tag.grouping
      return grouping ? [grouping] : []
    }
    case 'comment': {
      const comment =
        tag instanceof XiphComment
          ? xiphCommentOf(tag)
          : tag instanceof Id3v2Tag
            ? id3CommentOf(tag)
            : tag.comment
      return comment ? [comment] : []
    }
  }
}

// The INFO ids ffmpeg, Music and rekordbox read, each value a NUL-terminated string. TagLib
// reads album from DIRC and artist from ISTR, and takes IART as the album artist, so its own
// view of an INFO list reads a different file than the one every DJ program shows. TagLib's
// spellings are still checked and rewritten when present, since mp3tag and Surco's own
// writeTags put them there. No INFO id holds an album artist anyone reads.
const INFO_IDS: Record<TagWriteField, string[]> = {
  title: ['INAM'],
  artist: ['IART', 'ISTR'],
  album: ['IPRD', 'DIRC'],
  albumArtist: [],
  genre: ['IGNR'],
  year: ['ICRD'],
  grouping: [],
  comment: ['ICMT'],
}

const TAGLIB_INFO_ID: Partial<Record<TagWriteField, string>> = {
  title: 'INAM',
  artist: 'ISTR',
  album: 'DIRC',
  albumArtist: 'IART',
  genre: 'IGNR',
  year: 'ICRD',
  comment: 'ICMT',
}

const INFO_MIRRORED: TagWriteField[] = ['title', 'artist', 'album', 'genre', 'comment']

// The rest of what ffprobe or TagLib reads from a list as a field of Surco's, each into the
// frame both read that field from. Left out: the encoder stamp (ISFT), which Surco never
// reads. The conductor's TPE3, which ffmpeg names "performer", is read as the field and
// cleared from a conversion's carried tags, so it doesn't come back as a foreign tag.
const INFO_FRAMES: [string, Id3v2TextFrameId][] = [
  ['ICNM', Id3v2FrameIdentifiers.TPE3],
  ['IWRI', Id3v2FrameIdentifiers.TCOM],
  ['ICOP', Id3v2FrameIdentifiers.TCOP],
  ['ITCH', Id3v2FrameIdentifiers.TENC],
  ['ILNG', Id3v2FrameIdentifiers.TLAN],
]

const yearOf = (value: string): string => value.trim().match(/^\d{4}/)?.[0] ?? value.trim()

const infoValues = (tag: InfoTag, id: string): string[] =>
  tag
    .getValuesAsStrings(id)
    .map((v) => v.replace(/\0+$/, ''))
    .filter((v) => v !== '')

const heldIds = (tag: InfoTag, field: TagWriteField): string[] =>
  INFO_IDS[field].filter((id) => infoValues(tag, id).length > 0)

function readValues(tag: Tag, field: TagWriteField): string[][] {
  if (!(tag instanceof InfoTag)) return [valuesOf(tag, field)]
  return heldIds(tag, field).map((id) => infoValues(tag, id))
}

const firstHeld = (f: TagFile, field: TagWriteField): string[] => {
  const tags = f.tag instanceof CombinedTag ? f.tag.tags : [f.tag]
  for (const tag of tags) {
    const held = readValues(tag, field).find((values) => values.length > 0)
    if (held) return held
  }
  return []
}

function assignInfo(tag: InfoTag, field: TagWriteField, to: string): void {
  const held = heldIds(tag, field)
  const targets = held.length > 0 ? held : INFO_IDS[field].slice(0, 1)
  for (const id of targets) {
    const nul = tag.getValuesAsStrings(id)[0]?.endsWith('\0') ? '\0' : ''
    const value = field === 'year' ? yearOf(to) : to
    if (value === '') tag.removeValue(id)
    else tag.setValuesFromStrings(id, [value + nul])
  }
}

const genresIn = (text: string): string[] =>
  text
    .split(';')
    .map((genre) => genre.trim())
    .filter(Boolean)

const matches = (field: TagWriteField, values: string[], from: string): boolean => {
  if (from === '') return values.length === 0
  // Surco reads genres stored as separate values joined with ";", so that is what the review saw.
  if (field === 'genre' && values.length > 1)
    return same(genresIn(values.join(';')).join(';'), genresIn(from).join(';'))
  if (values.length !== 1) return false
  return field === 'year' ? yearOf(values[0]) === yearOf(from) : same(values[0], from)
}

function assign(tag: Tag, field: TagWriteField, to: string, separateGenres = false): void {
  switch (field) {
    case 'title':
      tag.title = to
      return
    case 'album':
      tag.album = to
      return
    case 'artist':
      tag.performers = [to]
      return
    case 'albumArtist':
      tag.albumArtists = [to]
      return
    case 'genre':
      tag.genres = separateGenres ? genresIn(to) : [to]
      return
    case 'year':
      tag.year = toYear(to)
      return
    case 'grouping':
      tag.grouping = to
      return
    case 'comment':
      tag.comment = to
      return
  }
}

function assignNative(f: TagFile, field: TagWriteField, to: string, ext: string): void {
  if (field !== 'year' && field !== 'grouping' && field !== 'comment') return
  const id3 = f.getTag(TagTypes.Id3v2, false)
  if (id3 instanceof Id3v2Tag) {
    if (field === 'year') setId3Date(id3, to)
    else if (field === 'grouping') setId3Grouping(id3, to, ext)
    else setId3UserText(id3, 'comment', '')
  }
  const xiph = f.getTag(TagTypes.Xiph, false)
  if (field === 'comment' && xiph instanceof XiphComment) {
    xiph.removeField('DESCRIPTION')
    if (to.trim()) xiph.setFieldAsStrings('COMMENT', to)
    else xiph.removeField('COMMENT')
  }
  if (field === 'year' && xiph instanceof XiphComment) {
    if (to.trim()) xiph.setFieldAsStrings('DATE', to)
    else xiph.removeField('DATE')
  }
  const apple = f.getTag(TagTypes.Apple, false)
  const date = fullDateOf(to)
  if (field === 'year' && date && apple instanceof Mpeg4AppleTag)
    apple.setQuickTimeString(Mpeg4BoxType.DAY, date)
}

// The combined view answers with the first tag that has a value, so a WAV whose ID3 chunk
// says one thing and whose INFO list says another would pass on the ID3 alone and then
// have both overwritten. Every tag actually on disk has to agree with what the review saw,
// except ID3v1: a Latin-1 mirror cut to 30 characters, it can never match a long title or an
// accent, and comparing it would skip most MP3s. It is still rewritten when it exists.
function onDiskTags(f: TagFile): Tag[] {
  const tags: Tag[] = []
  for (let bit = 0; bit < 31; bit++) {
    const type = 1 << bit
    if (!(f.tagTypesOnDisk & type) || type === TagTypes.Id3v1) continue
    const tag = f.getTag(type, false)
    if (tag) tags.push(tag)
  }
  return tags
}

const truncatedDivXComment = (
  tag: Tag,
  field: TagWriteField,
  values: string[],
  value: string,
): boolean =>
  field === 'comment' &&
  tag.tagTypes === TagTypes.DivX &&
  values.length === 1 &&
  value.normalize('NFC').startsWith(values[0].normalize('NFC'))

function holds(f: TagFile, field: TagWriteField, value: string): boolean {
  if (!matches(field, firstHeld(f, field), value)) return false
  for (const tag of onDiskTags(f)) {
    for (const values of readValues(tag, field)) {
      if (values.length === 0 || matches(field, values, value)) continue
      if (!truncatedDivXComment(tag, field, values, value)) return false
    }
  }
  return true
}

const firstInfo = (tag: InfoTag, ...ids: string[]): string =>
  ids.map((id) => infoValues(tag, id)[0]).find((value) => value !== undefined) ?? ''

function mirrorInfoFrames(info: InfoTag, id3: Id3v2Tag): void {
  setId3Date(id3, firstInfo(info, ...INFO_IDS.year))
  // ffprobe reads the track from IPRT or ITRK; TagLib takes the count from IFRM.
  const track = firstInfo(info, 'IPRT', 'ITRK')
  const total = firstInfo(info, 'IFRM')
  setTextFrame(id3, Id3v2FrameIdentifiers.TRCK, track && total ? `${track}/${total}` : track)
  for (const [id, frame] of INFO_FRAMES) setTextFrame(id3, frame, firstInfo(info, id))
}

const beyondInfo = (onDisk: number): number => onDisk & ~(TagTypes.RiffInfo | TagTypes.Id3v1)

function setOne(
  f: TagFile,
  { field, from, to }: TagFieldChange,
  ext: string,
  keep: { types: number },
): FieldWrite {
  if (!holds(f, field, from)) return 'unchanged'
  const separateGenres = field === 'genre' && firstHeld(f, field).length > 1
  const info = f.getTag(TagTypes.RiffInfo, false)
  if (info instanceof InfoTag) {
    if (INFO_IDS[field].length === 0 && !beyondInfo(f.tagTypesOnDisk)) {
      if (field !== 'grouping' || ext !== '.wav') return 'unchanged'
      const id3 = f.getTag(TagTypes.Id3v2, true) as Id3v2Tag
      // A player reading the chunk before the list needs every field of the list in it, but
      // TagLib fills it with its own view of the list, where IART is the album artist and
      // IPRD is not the album: the artist landed in TPE2 with no TPE1 and the album was lost.
      // The chunk mirrors what every reader sees in the list instead.
      id3.clear()
      for (const mirrored of INFO_MIRRORED) {
        const value = readValues(info, mirrored).find((values) => values.length > 0)?.[0]
        if (value) assign(id3, mirrored, value)
      }
      id3.version = 3
      mirrorInfoFrames(info, id3)
      id3.grouping = to
      setId3Grouping(id3, to, ext)
      keep.types |= TagTypes.Id3v2
      return 'written'
    }
    const taglibId = TAGLIB_INFO_ID[field]
    const before = taglibId ? info.getValues(taglibId) : []
    keepDescribedComments(f, () => assign(f.tag, field, to, separateGenres))
    if (taglibId && before.length > 0) info.setValues(taglibId, before)
    else if (taglibId) info.removeValue(taglibId)
    assignInfo(info, field, to)
    assignNative(f, field, to, ext)
    return 'written'
  }
  keepDescribedComments(f, () => assign(f.tag, field, to, separateGenres))
  assignNative(f, field, to, ext)
  return 'written'
}

export function setTagFields(file: string, changes: TagFieldChange[]): FieldWrite[] {
  const f = TagFile.createFromPath(file)
  try {
    const keep = { types: f.tagTypesOnDisk }
    const outcomes = changes.map((change) => setOne(f, change, extname(file).toLowerCase(), keep))
    if (!outcomes.includes('written')) return outcomes
    // The combined setter materializes a tag of every type the format could carry, and
    // save() writes them all: an MP3 with no ID3v1 gained one (the ghost of v0.99.6) and a
    // WAV with only an "id3 " chunk gained LIST INFO, MID and IDVX chunks. Only tags the
    // file already had are rewritten.
    f.removeTags(f.tagTypes & ~keep.types)
    const id3 = f.getTag(TagTypes.Id3v2, false) as Id3v2Tag | null
    if (id3 && extname(file).toLowerCase() === '.mp3') dropBrokenUfids(id3)
    if (id3) keepGenreParentheses(id3)
    f.save()
    return outcomes
  } finally {
    f.dispose()
  }
}

export function heldComment(file: string): string {
  const f = TagFile.createFromPath(file)
  try {
    return firstHeld(f, 'comment')[0] ?? ''
  } finally {
    f.dispose()
  }
}

// Whether every tag on disk already says what each change asks for: Music, which rewrites
// its file as it sets the field, may have written the fix before Surco got to it.
export function tagFieldsHeld(file: string, changes: TagFieldChange[]): boolean[] {
  const f = TagFile.createFromPath(file)
  try {
    return changes.map(({ field, to }) => holds(f, field, to))
  } finally {
    f.dispose()
  }
}

// The tag that holds a grouping in each format. setTagFields only saves the tags a file
// already has, so a grouping for a file without that tag would be dropped on save. A WAV
// whose only tag is an INFO list is the one exception: setOne gives it a new ID3 chunk that
// mirrors the list, so a program reading the chunk first still sees what it saw before.
const GROUPING_HOME: Record<string, TagTypes> = {
  '.mp3': TagTypes.Id3v2,
  '.aif': TagTypes.Id3v2,
  '.aiff': TagTypes.Id3v2,
  '.wav': TagTypes.Id3v2,
  '.flac': TagTypes.Xiph,
  '.m4a': TagTypes.Apple,
}

export function groupingHome(file: string): boolean {
  const home = GROUPING_HOME[extname(file).toLowerCase()]
  if (home === undefined) return false
  const f = TagFile.createFromPath(file)
  try {
    const onDisk = f.tagTypesOnDisk
    if (onDisk & home) return true
    return (onDisk & TagTypes.RiffInfo) !== 0 && !beyondInfo(onDisk)
  } finally {
    f.dispose()
  }
}
