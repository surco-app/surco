// El NML se edita como texto, no a través de un parser XML: un round-trip genérico
// normaliza comillas, entidades y espaciado del documento entero, y convertiría un
// cambio de tres atributos en un diff de toda la colección del usuario. Aquí cada
// ENTRY se localiza por posición y sólo se sustituyen los tramos que cambian.
import { keepsOwnName, sameName, sameText } from '../shared/sameName'
import type { TagChange } from '../shared/types'
import { stripXmlIllegal } from '../shared/xml'
import { readTraktorMarkers, shiftCueStart, type TraktorMarker } from './traktor4'

export interface NmlEntry {
  start: number
  end: number
  volume: string
  dir: string
  file: string
}

const ENTRY_RE = /<ENTRY\b[^>]*>[\s\S]*?<\/ENTRY>/g

// Attributes are read pair by pair from the start of the tag, so a value that happens to
// hold another attribute's name ("go HOTCUE=") or a longer name ending in the one asked
// for (MUSICAL_KEY for KEY) is never taken for it. Values cannot hold a raw quote:
// Traktor writes it as &quot;.
const ATTR_RE = /([A-Za-z_][\w.:-]*)="([^"]*)"/g

export function attr(fragment: string, name: string): string {
  for (const m of fragment.matchAll(ATTR_RE)) if (m[1] === name) return unescapeAttr(m[2])
  return ''
}

// The same pairing, to swap one attribute's value in place and leave the rest verbatim.
export function withAttr(fragment: string, name: string, value: string): string {
  for (const m of fragment.matchAll(ATTR_RE))
    if (m[1] === name) {
      const at = m.index + m[0].length - m[2].length - 1
      return `${fragment.slice(0, at)}${value}${fragment.slice(at + m[2].length)}`
    }
  return fragment
}

// Traktor XML-escapes attribute values on write (escapeAttr below is the same
// table in reverse), so a FILE/DIR/VOLUME read back raw would never match a
// patch built from the real filesystem name once it contains &, <, > or ".
// &apos; and numeric references are decoded too, for collections another tool
// wrote. One pass, so an escaped "&amp;lt;" stays the text "&lt;".
const ENTITIES: Record<string, string> = { quot: '"', lt: '<', gt: '>', amp: '&', apos: "'" }

function unescapeAttr(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-z]+);/g, (whole, ref: string) => {
    if (ref[0] !== '#') return ENTITIES[ref] ?? whole
    const code = ref[1] === 'x' ? Number.parseInt(ref.slice(2), 16) : Number(ref.slice(1))
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole
  })
}

export function findEntries(nml: string): NmlEntry[] {
  const entries: NmlEntry[] = []
  for (const match of nml.matchAll(ENTRY_RE)) {
    const block = match[0]
    const location = block.match(/<LOCATION\b[^>]*>/)?.[0] ?? ''
    entries.push({
      start: match.index,
      end: match.index + block.length,
      volume: attr(location, 'VOLUME'),
      dir: attr(location, 'DIR'),
      file: attr(location, 'FILE'),
    })
  }
  return entries
}

export function escapeAttr(value: string): string {
  return stripXmlIllegal(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export interface NmlPatch {
  volume: string
  dir: string
  file: string
  cueTree?: Uint8Array
  // How the conversion moved the file's cues (see cueShiftFor in ffmpeg.ts), so the
  // cues that only the collection holds move with them.
  cueShift?: { shiftMs: number; maxMs?: number }
  bpm?: number
  // The cues the shift is for, each as cuePlaces gives it, when it is not for all of them
  // (see spareEditedEntries). Only read where the patch carries no cue tree.
  cueShiftOnly?: string[]
  // Stars as Traktor's own 0-255 byte, 51 per star, the same scale it uses for the POPM
  // frame in the file (see shared/rating.ts). The collection wins over the file for a
  // track already in the library, so a rating written only to the file showed the DJ the
  // ENTRY's stale value instead. Undefined leaves the existing stars untouched; zero is
  // a real value that clears them.
  ranking?: number
  newFile?: string
  // A replace: the entry matching volume/dir/file (the replaced file's) moves whole onto
  // outputVolume/outputDir/outputFile, VOLUME, DIR and FILE together. Without it the
  // patch behaves as before and only newFile repoints.
  relocates?: true
  // Names fixed in the file's tags. Each applies only while the entry still says what the
  // review read, so a name the DJ edited in Traktor is left alone. Traktor keeps no album
  // artist.
  tags?: Partial<Record<'title' | 'artist' | 'album' | 'genre', TagChange>>
  // Asks for this track's cached thumbnails to be rewritten after the collection is
  // saved. The COVERARTID stays exactly as Traktor wrote it unless other entries share
  // it (see refreshedCoverIds).
  refreshCoverArt?: boolean
  // Where the converted file ended up, so the thumbnails can be rendered from the cover
  // it actually carries. Read at sync time rather than carried as an image: the temp
  // files a conversion works from are unlinked when it finishes, long before the batch
  // ends and the collection is written.
  outputPath?: string
  // The same output as Traktor addresses it. Present, and different from the source,
  // this is what tells a coexisting conversion apart from a substitution: if the
  // collection holds an ENTRY at this location as well as at the source's, the two files
  // are separate tracks and must not share a Traktor identity.
  outputVolume?: string
  outputDir?: string
  outputFile?: string
}

const baseName = (file: string): string => file.replace(/\.[^.]*$/, '')

// APFS treats NFC and NFD as the same file, so a raw byte comparison of the path
// pieces can miss a real match when the two sides were normalized differently
// (e.g. one written by Traktor, the other read back through Node's fs). The
// delimiter between the three parts has to be a byte no volume/dir/file value can
// ever contain — a space or "/" would let a value straddling the boundary collide
// with a different split of the same three strings. NUL can't appear in any real
// filesystem path, so it can't collide.
export const locationKey = (volume: string, dir: string, file: string): string =>
  `${volume.normalize('NFC')}\0${dir.normalize('NFC')}\0${file.normalize('NFC')}`

// A real collection can be tens of thousands of ENTRY blocks; scanning every patch
// for every entry is O(entries × patches) with an expensive normalize() on each side
// of each comparison. Two lookup tables — exact file, and base name for the
// AIFF→FLAC fallback — turn that into one O(1) lookup per entry instead.
//
// A patch whose file is an entry's own file speaks for that entry, so the exact match always
// wins and the base name is only the fallback for an entry still left on the file the patch
// replaced. A patch that has an entry of its own is never also taken by base name: Song.aiff
// and Song.mp3 are two tracks, and lending one's patch to the other left both entries on the
// same file. Within one table the latest patch wins, so converting a track twice in a batch
// leaves the collection on the last file produced, as the rekordbox batch does.
//
// A file the patch replaced is gone from disk, so an entry whose own file is still there is
// another track that only shares the stem: converting Song.wav, which Traktor never had,
// took Song.mp3's entry, playlists and all, onto Song.flac with the WAV's cues. Callers that
// cannot look at the disk pass nothing and every such entry counts as left behind.
export type OnDisk = (entry: NmlEntry) => boolean

interface PatchIndex {
  byFile: Map<string, NmlPatch>
  byBaseName: Map<string, NmlPatch>
  onDisk: OnDisk
}

function indexPatches(
  patches: NmlPatch[],
  entries: NmlEntry[],
  onDisk: OnDisk = () => false,
): PatchIndex {
  const byFile = new Map<string, NmlPatch>()
  for (const patch of patches) byFile.set(locationKey(patch.volume, patch.dir, patch.file), patch)
  const owned = new Set(entries.map((e) => locationKey(e.volume, e.dir, e.file)))
  const byBaseName = new Map<string, NmlPatch>()
  for (const patch of patches)
    if (!owned.has(locationKey(patch.volume, patch.dir, patch.file)))
      byBaseName.set(locationKey(patch.volume, patch.dir, baseName(patch.file)), patch)
  return { byFile, byBaseName, onDisk }
}

function matchPatch(entry: NmlEntry, index: PatchIndex): NmlPatch | undefined {
  const exact = index.byFile.get(locationKey(entry.volume, entry.dir, entry.file))
  if (exact) return exact
  const fallback = index.byBaseName.get(locationKey(entry.volume, entry.dir, baseName(entry.file)))
  return fallback && !index.onDisk(entry) ? fallback : undefined
}

// The FILE of the entry each patch is going to rewrite, read from the collection before the
// write with the matching applyPatches uses; null where the patch matches no entry, so the
// check after the write knows what Traktor had rather than guessing from the patch.
export function matchedEntryFiles(
  nml: string,
  patches: NmlPatch[],
  onDisk?: OnDisk,
): (string | null)[] {
  return matchedEntryFacts(nml, patches, onDisk).before
}

// The FILE of those entries and their cues as the collection held them, from one match: the
// cues let the check tell an entry the write was meant to leave alone from one it moved.
export function matchedEntryFacts(
  nml: string,
  patches: NmlPatch[],
  onDisk?: OnDisk,
): { before: (string | null)[]; cues: (string | null)[]; keys: (string | null)[] } {
  const entries = findEntries(nml)
  const index = indexPatches(patches, entries, onDisk)
  const found = new Map<NmlPatch, NmlEntry>()
  for (const entry of entries) {
    const patch = matchPatch(entry, index)
    if (patch) found.set(patch, entry)
  }
  const matched = patches.map((p) => found.get(p))
  return {
    before: matched.map((entry) => entry?.file ?? null),
    cues: matched.map((entry) => (entry ? entryCues(nml.slice(entry.start, entry.end)) : null)),
    // The key the playlists name each entry by (playlistsNaming).
    keys: matched.map((entry) => (entry ? `${entry.volume}${entry.dir}${entry.file}` : null)),
  }
}

export const entryCues = (block: string): string => (block.match(CUE_V2_RE) ?? []).join('')

// Each cue as Traktor places it, whatever spelling the collection was written in: its type,
// its slot, and its position and length to the thousandth of a millisecond.
function cuePlaces(cues: string): string[] {
  return (cues.match(CUE_V2_RE) ?? []).map((cue) => {
    const open = cue.match(/<CUE_V2\b[^>]*?\/?>/)?.[0] ?? cue
    const ms = (name: string) => Number(attr(open, name) || '0').toFixed(3)
    return [attr(open, 'TYPE'), attr(open, 'HOTCUE') || '-1', ms('START'), ms('LEN')].join('|')
  })
}

// Where a replace moved the entry: the file that took the replaced one's place, whose
// volume may be empty for the boot disk.
export function relocatedKey(patch: NmlPatch, bootVolume: string): string {
  return locationKey(
    patch.outputVolume || bootVolume,
    patch.outputDir ?? '',
    patch.outputFile ?? '',
  )
}

// The entry whose cues the write was to leave exactly where they were: the one a replace moved
// whole without a cueShift, or the one left on the source when the output went to another
// folder (Music's own included, see redirectNmlPatch), whose audio did not change. null where
// no cue is held: a rename, a shift that moves them on purpose, or a conversion in place under
// the same name, which rewrote the source itself, cues included.
function heldCuesKey(patch: NmlPatch, before: string, bootVolume: string): string | null {
  if (patch.relocates) return patch.cueShift ? null : relocatedKey(patch, bootVolume)
  if (patch.newFile || !patch.outputDir || !patch.outputFile) return null
  const volume = patch.volume || bootVolume
  const output = locationKey(patch.outputVolume || bootVolume, patch.outputDir, patch.outputFile)
  if (output === locationKey(volume, patch.dir, patch.file)) return null
  return locationKey(volume, patch.dir, before)
}

// What a write did to the cues it was to hold, judged on the collection it puts on disk
// against the one it read: a later read finds the cues the DJ set, moved or deleted in
// Traktor since, and cannot tell them from the write's. null where the write read no cues for
// the patch; true where none are held or the entry is not where it should be, which the
// check's own read reports.
export function cuesWritten(
  written: string,
  patches: NmlPatch[],
  before: (string | null)[],
  cues: (string | null)[],
  bootVolume: string,
): (boolean | null)[] {
  const keys = patches.map((patch, i) => {
    const file = before[i]
    return file == null || cues[i] == null ? null : heldCuesKey(patch, file, bootVolume)
  })
  // Every collection write comes through here, a tag sync or a rename included: the written
  // collection is parsed again only when some entry holds cues to judge.
  const last = new Map<string, NmlEntry>()
  if (keys.some((key) => key !== null))
    for (const e of findEntries(written)) last.set(locationKey(e.volume, e.dir, e.file), e)
  return patches.map((_, i) => {
    const was = cues[i]
    if (was == null || before[i] == null) return null
    const key = keys[i]
    const entry = key === null ? undefined : last.get(key)
    return entry ? cuesHeld(was, entryCues(written.slice(entry.start, entry.end))) : true
  })
}

// Every cue the entry had before the write is still where it was after it. Only the cues that
// were there are held to their place: one beside them is not a cue the DJ lost.
function cuesHeld(before: string, now: string): boolean {
  return placesHeld(cuePlaces(before), cuePlaces(now))
}

function placesHeld(before: string[], now: string[]): boolean {
  const left = [...now]
  return before.every((cue) => {
    const at = left.indexOf(cue)
    if (at !== -1) left.splice(at, 1)
    return at !== -1
  })
}

// The key the playlists name each patch's entry by once written (see playlistsNaming). null
// where there is none to give: the collection read had no entry, the written one does not
// hold it where the patch was to leave it, or an entry still sits where it was, in which case
// the one at the destination may be another track's that held the place already.
export function writtenKeys(
  written: string,
  patches: NmlPatch[],
  before: (string | null)[],
  bootVolume: string,
): (string | null)[] {
  if (before.every((file) => file === null)) return before.map(() => null)
  const at = new Map<string, NmlEntry>()
  for (const e of findEntries(written)) at.set(locationKey(e.volume, e.dir, e.file), e)
  return patches.map((patch, i) => {
    const file = before[i]
    if (file == null) return null
    const volume = patch.volume || bootVolume
    const from = locationKey(volume, patch.dir, file)
    const to = patch.relocates
      ? relocatedKey(patch, bootVolume)
      : locationKey(volume, patch.dir, patch.newFile ?? file)
    const entry = to !== from && at.has(from) ? undefined : at.get(to)
    return entry ? `${entry.volume}${entry.dir}${entry.file}` : null
  })
}

// Whether the write moved an entry onto the converted file and left every cue it had exactly
// where it was, for the check to hold against the shift the conversion owes them: the patch the
// write was handed may have lost it on the way (a held patch, a retry), and an entry on an MP3
// with its cues where they sat on the AIFF plays every one of them early. null where the write
// did not move the entry or read no cues for it, and false where no cue could tell: a grid
// follows its own phase and a cue at the start, as far as the collection's thousandths can
// say, stays there under a head trim.
export function cuesUnmoved(
  written: string,
  patches: NmlPatch[],
  before: (string | null)[],
  cues: (string | null)[],
  bootVolume: string,
): (boolean | null)[] {
  const keys = patches.map((patch, i) => {
    const file = before[i]
    if (file == null || cues[i] == null) return null
    const volume = patch.volume || bootVolume
    const to = patch.relocates
      ? relocatedKey(patch, bootVolume)
      : patch.newFile && locationKey(volume, patch.dir, patch.newFile)
    const from = locationKey(volume, patch.dir, file)
    return to && to !== from ? { from, to } : null
  })
  if (keys.every((key) => key === null)) return keys.map(() => null)
  const at = new Map<string, NmlEntry[]>()
  for (const e of findEntries(written)) {
    const k = locationKey(e.volume, e.dir, e.file)
    at.set(k, [...(at.get(k) ?? []), e])
  }
  return keys.map((key, i) => {
    const moved = key && !at.has(key.from) ? at.get(key.to) : undefined
    const was = cues[i]
    if (moved?.length !== 1 || was == null) return null
    const telling = (was.match(CUE_V2_RE) ?? []).some(
      (cue) => attr(cue, 'TYPE') !== '4' && Math.abs(Number(attr(cue, 'START'))) >= 0.0005,
    )
    return telling && cuesHeld(was, entryCues(written.slice(moved[0].start, moved[0].end)))
  })
}

// Traktor writes COVERARTID only on <INFO>, so the read is anchored there rather than
// to a bare `COVERARTID="..."` search — anchoring to the element it actually lives on is
// what makes taking the "first occurrence" correct instead of coincidental. Non-global:
// the schema has exactly one INFO per ENTRY.
const COVER_ID_RE = /<INFO\b[^>]*?\sCOVERARTID="([^"]*)"/

export interface CoverRefresh {
  coverId: string
  file: string
}

// Each entry whose artwork this patch set refreshes, paired with the converted file its
// new cover lives in. An id no other entry shares is kept: Traktor serves the library's
// artwork from its own thumbnail cache, so removing the id only asks it to re-read that
// same stale cache — what actually retires the old picture is overwriting the files
// under the id it already has (see traktorCoverCache.ts).
export function refreshedCoverIds(
  nml: string,
  patches: NmlPatch[],
  onDisk?: OnDisk,
): CoverRefresh[] {
  const entries = findEntries(nml)
  const index = indexPatches(patches, entries, onDisk)
  // The id read below comes from the entry the patch MATCHED, which is the source's. For a
  // coexisting conversion that id is still the source's own and its cache files still hold
  // the source's artwork, so rendering the converted cover into it would repaint a track
  // nobody converted away, and do it twice over, once per entry sharing the id. The
  // converted file has no id yet; Traktor mints one when it re-reads the file.
  const coexisting = coexistingOutputs(entries, patches)
  const detached = new Set([...coexisting.values()])
  const sharedCover = sharedCoverSubstitutions(nml, entries, patches, onDisk)
  const out: CoverRefresh[] = []
  for (const entry of entries) {
    const patch = matchPatch(entry, index)
    if (!patch?.refreshCoverArt || !patch.outputPath) continue
    if (detached.has(patch)) continue
    if (sharedCover.has(locationKey(entry.volume, entry.dir, entry.file))) continue
    const coverId = nml.slice(entry.start, entry.end).match(COVER_ID_RE)?.[1]
    if (coverId) out.push({ coverId, file: patch.outputPath })
  }
  return out
}

// Traktor treats AUDIO_ID as the track's identity and hangs its artwork off COVERARTID,
// so two ENTRY blocks carrying the same pair are one track to it — which is how a
// conversion that kept its source ended up coupling their covers and, reported
// 10/09/2026 with the collection in hand, stopping Traktor from opening at all. Only
// those two attributes go: cues, grid, loops, playlists and every other byte stay, since
// what the converted file was meant to inherit is the music, not the identity.
// AUDIO_ID sits on ENTRY, COVERARTID on INFO.
function detachSharedIdentity(block: string): string {
  return detachCoverId(block.replace(/(<ENTRY\b[^>]*?)\s+AUDIO_ID="[^"]*"/, '$1'))
}

function detachCoverId(block: string): string {
  return block.replace(/(<INFO\b[^>]*?)\s+COVERARTID="[^"]*"/, '$1')
}

function sharedCoverSubstitutions(
  nml: string,
  entries: NmlEntry[],
  patches: NmlPatch[],
  onDisk?: OnDisk,
): Map<string, NmlPatch> {
  const ids = entries.map((e) => nml.slice(e.start, e.end).match(COVER_ID_RE)?.[1])
  const counts = new Map<string, number>()
  for (const id of ids) if (id) counts.set(id, (counts.get(id) ?? 0) + 1)
  const index = indexPatches(patches, entries, onDisk)
  const detached = new Set(coexistingOutputs(entries, patches).values())
  const out = new Map<string, NmlPatch>()
  entries.forEach((entry, i) => {
    const id = ids[i]
    if (!id || (counts.get(id) ?? 0) < 2) return
    const patch = matchPatch(entry, index)
    if (!patch?.refreshCoverArt || !patch.outputPath || detached.has(patch)) return
    out.set(locationKey(entry.volume, entry.dir, entry.file), patch)
  })
  return out
}

// The patches whose output has its own ENTRY alongside the source's — the coexisting
// case. A substitution (the source is gone, LOCATION follows the file) is deliberately
// not here: there the identity is the same track's and has to survive.
function coexistingOutputs(entries: NmlEntry[], patches: NmlPatch[]): Map<string, NmlPatch> {
  const present = new Set(entries.map((e) => locationKey(e.volume, e.dir, e.file)))
  const out = new Map<string, NmlPatch>()
  for (const patch of patches) {
    // A replace is not a conversion living beside its source: the source entry moves onto
    // the output, so nobody's AUDIO_ID or COVERARTID is stripped.
    if (patch.relocates) continue
    if (!patch.outputVolume || !patch.outputDir || !patch.outputFile) continue
    const source = locationKey(patch.volume, patch.dir, patch.file)
    const output = locationKey(patch.outputVolume, patch.outputDir, patch.outputFile)
    if (source === output || !present.has(output) || !present.has(source)) continue
    if (!out.has(output)) out.set(output, patch)
  }
  return out
}

// The converted files that lost the inherited identity, so the caller can make each one
// newer than the collection it was just written into. Stripping AUDIO_ID/COVERARTID
// leaves the output with no artwork Traktor knows about, and it only mints a fresh id
// and cache entry when it sees the audio is newer than the NML — without that the
// converted track shows no cover at all rather than the one embedded in it.
export function detachedOutputPaths(nml: string, patches: NmlPatch[], onDisk?: OnDisk): string[] {
  const entries = findEntries(nml)
  const detached = coexistingOutputs(entries, patches)
  const out = new Set<string>()
  for (const patch of [
    ...detached.values(),
    ...sharedCoverSubstitutions(nml, entries, patches, onDisk).values(),
  ]) {
    if (patch.outputPath) out.add(patch.outputPath)
  }
  return [...out]
}

// CUE_V2 has no children in the schema Traktor itself writes (see cuesToXml),
// so a serializer that self-closes empty elements — confirmed against the
// user's own traktor_nml_cleaner.py, which runs his collection through
// Python's ElementTree — emits `<CUE_V2 ... />` instead of the paired
// `<CUE_V2 ...></CUE_V2>` form. Same for LOCATION below. Both forms must be
// recognized or the removal/anchor silently misses every entry the user's own
// tool has touched.
const CUE_V2_RE = /<CUE_V2\b[^>]*?(?:\/>|>[\s\S]*?<\/CUE_V2>)/g
const LOCATION_END_RE = /<LOCATION\b[^>]*?(?:\/>|>(?:(?!<\/LOCATION>)[\s\S])*<\/LOCATION>)/

// CUE_V2 elements are not always one contiguous run — another element can sit
// between two of them — so a single non-global replace can leave a later run
// behind, coexisting with the freshly written set. Global removal, then insert
// the fresh XML back where the first one stood, falling back to right after
// LOCATION's close for an ENTRY that had no CUE_V2 at all, so the new cues still
// land somewhere instead of being silently discarded.
//
// cuesToXml drops TYPE=4 when no usable bpm was passed (see its own comment) —
// but the removal above is unconditional, so without this guard a track that
// already had a saved beatgrid would lose it the moment it's patched with any
// cueTree and no bpm, which is the default today since no caller passes bpm
// yet. shiftTraktorCues faces the identical question (re-anchor a grid without
// a usable bpm) and refuses by returning null rather than writing a guess; the
// same refusal here means keeping whatever GRID element was already on disk
// instead of letting the unconditional removal above delete it for nothing.
// The tempo Traktor already analysed for this entry, to six decimals. meta.bpm is the
// rounded text of the BPM tag, so writing that over the analysed figure retunes the grid:
// the reported case was 141.999619 becoming 142.000000, which drifts ~7 ms across a
// five-minute track. Reading it back is what lets the analysed value stand.
const GRID_BPM_RE = /<GRID\b[^>]*\sBPM="([^"]*)"/

// Past this the two figures are not the same tempo rounded differently but a genuinely
// different one — the DJ retyped the BPM field, and their value has to win. Half a
// hundredth covers every rounding of a six-decimal analysis without swallowing an edit.
const SAME_TEMPO_MS = 0.005

// Traktor itself writes the file's BPM tag as a whole number on quit (145 for a grid at
// 144.855270), and a field showing one or two decimals rounds the same way, so a tag that
// is the analysed figure rounded to any of those is that figure, however far it lands.
const TAG_DECIMALS = [0, 1, 2]

// The tempo to write: the entry's own analysed figure whenever the caller's only differs
// from it by rounding, and the caller's otherwise (nothing analysed yet, or the DJ typed
// a real change).
function gridBpmFor(block: string, bpm: number | undefined): number | undefined {
  const analysed = Number(block.match(GRID_BPM_RE)?.[1])
  if (!Number.isFinite(analysed) || analysed <= 0) return bpm
  if (bpm === undefined) return analysed
  const rounded = TAG_DECIMALS.some((d) => Number(analysed.toFixed(d)) === bpm)
  return rounded || Math.abs(analysed - bpm) < SAME_TEMPO_MS ? analysed : bpm
}

// A cue within this of a file marker of the same kind is that marker: the NML keeps six
// decimals of the same double the tree holds.
export const SAME_CUE_MS = 1

// The entry's own cues that the file does not carry, moved the way the conversion moved
// the file's. The file wins a hotcue slot both sides use, since it is what was just
// written; a memory cue (no slot) is the file's own when it sits where one of the file's
// markers of the same type does.
function collectionOnlyCues(
  block: string,
  markers: TraktorMarker[],
  shift: NmlPatch['cueShift'],
  bpm: number | undefined,
  skip: string | undefined,
  only?: string[],
): string {
  const slots = new Set(markers.filter((m) => m.hotcue >= 0).map((m) => m.hotcue))
  const beatMs = bpm !== undefined && bpm > 0 ? 60000 / bpm : undefined
  const left = only && shiftable(only, block, shift, beatMs)
  let out = ''
  for (const cue of block.match(CUE_V2_RE) ?? []) {
    if (cue === skip) continue
    if (left) {
      const at = left.indexOf(cuePlaces(cue)[0])
      if (at === -1) {
        out += cue
        continue
      }
      left.splice(at, 1)
    }
    const open = cue.match(/<CUE_V2\b[^>]*?\/?>/)?.[0] ?? cue
    const hotcue = Number(attr(open, 'HOTCUE') || '-1')
    if (hotcue >= 0 && slots.has(hotcue)) continue
    const type = Number(attr(open, 'TYPE'))
    const start = Number(attr(open, 'START'))
    const next = shift ? shiftCueStart(type, start, shift.shiftMs, shift.maxMs, beatMs) : start
    if (next === null) continue
    const known = markers.some(
      (m) => m.hotcue < 0 && m.type === type && Math.abs(m.startMs - next) < SAME_CUE_MS,
    )
    if (hotcue < 0 && known) continue
    out +=
      next === start
        ? cue
        : cue.replace(/(\sSTART)="[^"]*"/, (_m, prefix) => `${prefix}="${next.toFixed(6)}"`)
  }
  return out
}

// The cues a shift meant for some of them goes to. Where the shift takes one of them onto
// the place another of them had, a cue already shifted reads as that other one still to be
// moved, so they are trusted only while every one of them is still where it was: one missing
// may be one the write already moved, and then none moves.
function shiftable(
  only: string[],
  block: string,
  shift: NmlPatch['cueShift'],
  beatMs: number | undefined,
): string[] {
  const landsOnAnother = only.some((place) => {
    const [type, slot, start, len] = place.split('|')
    const next =
      shift && shiftCueStart(Number(type), Number(start), shift.shiftMs, shift.maxMs, beatMs)
    if (next === null || next === undefined) return false
    const landed = [type, slot, next.toFixed(3), len].join('|')
    return landed !== place && only.includes(landed)
  })
  return landsOnAnother && !placesHeld(only, cuePlaces(entryCues(block))) ? [] : [...only]
}

// A grid marker the entry keeps carries the tempo gridBpmFor settled on, which is the DJ's
// own when they retyped it; any other cue passes through untouched.
function withGridTempo(cue: string, bpm: number): string {
  if (attr(cue, 'TYPE') !== '4') return cue
  const grid = `<GRID BPM="${bpm.toFixed(6)}"></GRID>`
  if (/<GRID\b/.test(cue)) return cue.replace(/<GRID\b[^>]*>(?:<\/GRID>)?/, () => grid)
  if (cue.endsWith('/>')) return `${cue.slice(0, -2)}>${grid}</CUE_V2>`
  return cue.replace(/<\/CUE_V2>$/, () => `${grid}</CUE_V2>`)
}

function replaceCues(
  block: string,
  tree: Uint8Array,
  bpm: number | undefined,
  shift?: NmlPatch['cueShift'],
): string {
  const markers = readTraktorMarkers(tree)
  // readTraktorMarkers never throws: a bad checksum, an unknown Traktor variant or
  // a truncated blob all come back as [] (see walkTraktorTree's `return null` paths
  // and the catch here). Removal below is unconditional, so treating [] the same as
  // "a tree with real cues to write" would wipe every hotcue the ENTRY already had
  // and insert nothing — an unreadable tree carries no information worth writing,
  // so leave the block as it is instead of erasing what Traktor already has. The cues it has
  // still sit on the source's audio, and move with the conversion's shift as they do for a
  // file with no tree at all, one past the end of a trimmed file dropped.
  if (markers.length === 0) return shift ? shiftEntryCues(block, shift, bpm) : block
  const tempo = gridBpmFor(block, bpm)
  // Traktor can re-analyse a track and keep the new grid in the collection alone, so the
  // file's marker may sit a fraction of a beat from the one Traktor plays from. With a
  // grid of its own the entry keeps it, moved like its other cues, and the file's is left
  // out: written together they are two anchors, a tempo change inside the first beat.
  const ownGrid = (block.match(CUE_V2_RE) ?? []).some((cue) => attr(cue, 'TYPE') === '4')
  const fromFile = ownGrid ? markers.filter((m) => m.type !== 4) : markers
  const newCues = cuesToXml(tree, ownGrid ? undefined : tempo)
  const droppedGrid = !ownGrid && markers.some((m) => m.type === 4) && !newCues.includes('TYPE="4"')
  const existingGrid = droppedGrid
    ? block.match(new RegExp(CUE_V2_RE.source.replace('[^>]*?', '[^>]*?TYPE="4"[^>]*?')))?.[0]
    : undefined

  const kept = collectionOnlyCues(block, fromFile, shift, tempo, existingGrid)
  const cuesXml =
    (existingGrid ?? '') +
    newCues +
    (ownGrid && tempo !== undefined
      ? kept.replace(CUE_V2_RE, (cue) => withGridTempo(cue, tempo))
      : kept)
  // Where the ENTRY already kept its cues, when it had any. The fixed anchor below is
  // right after LOCATION, which is the FIRST child of an ENTRY — so using it for a block
  // that already had cues further down moves them ahead of INFO, TEMPO, LOUDNESS and
  // everything else Traktor wrote between the two. That turns the tight diff this module
  // exists to produce (see the file header) into a rewrite of the whole block, on every
  // entry that gets patched. Reinserting where they were keeps the rest of the ENTRY
  // byte-identical.
  const firstCue = block.match(CUE_V2_RE)?.[0]
  const withoutCues = block.replace(CUE_V2_RE, '')
  if (firstCue) {
    // Sliced, not replaced: the surrounding text is the DJ's own document and cuesXml
    // carries the cue NAMEs they typed, so neither side may be handed to a replacement
    // that expands $&, $`, $' and $n (a marker named with a dollar sign would splice
    // document text into the element and write invalid XML into the collection).
    const at = block.indexOf(firstCue)
    return withoutCues.slice(0, at) + cuesXml + withoutCues.slice(at)
  }
  // No cues on this ENTRY: land them after LOCATION, the one element every entry that
  // reaches here is guaranteed to have (matches() requires it), rather than discarding
  // them for want of an anchor.
  const location = withoutCues.match(LOCATION_END_RE)?.[0]
  if (!location) return withoutCues
  // Replacement as a function, not a string, for the reason stated above.
  return withoutCues.replace(location, () => `${location}${cuesXml}`)
}

// The file carries no cue tree of its own, so the collection holds every cue this entry
// has: all of them move the way the conversion moved the audio, left where they sit.
function shiftEntryCues(
  block: string,
  shift: NonNullable<NmlPatch['cueShift']>,
  bpm?: number,
  only?: string[],
) {
  const firstCue = block.match(CUE_V2_RE)?.[0]
  if (!firstCue) return block
  const shifted = collectionOnlyCues(block, [], shift, gridBpmFor(block, bpm), undefined, only)
  const at = block.indexOf(firstCue)
  const withoutCues = block.replace(CUE_V2_RE, '')
  return withoutCues.slice(0, at) + shifted + withoutCues.slice(at)
}

// Traktor writes RANKING on <INFO>, like COVERARTID, so an entry that has never been
// rated has the attribute absent rather than zero and needs it inserted.
function replaceRanking(block: string, ranking: number): string {
  const value = String(Math.max(0, Math.min(255, Math.round(ranking))))
  if (/<INFO\b[^>]*\sRANKING="[^"]*"/.test(block)) {
    return block.replace(/(<INFO\b[^>]*\sRANKING)="[^"]*"/, `$1="${value}"`)
  }
  return block.replace(/<INFO\b/, `<INFO RANKING="${value}"`)
}

interface Relocation {
  volume: string
  volumeId?: string
  dir: string
  file: string
}

function patchEntry(block: string, patch: NmlPatch & { relocation?: Relocation }): string {
  let out = block
  if (patch.relocation) out = relocateEntry(out, patch.relocation)
  if (patch.newFile) {
    // Callback form for the same reason replaceCues uses it: the file name is the DJ's
    // own, and a string replacement expands $&, $`, $' and $n inside it — a track named
    // with a dollar sign would splice surrounding document text into the attribute and
    // write invalid XML into the collection.
    const newFile = escapeAttr(patch.newFile)
    out = out.replace(/(<LOCATION\b[^>]*\bFILE)="[^"]*"/, (_m, prefix) => `${prefix}="${newFile}"`)
  }
  if (patch.cueTree) {
    out = replaceCues(out, patch.cueTree, patch.bpm, patch.cueShift)
  } else if (patch.cueShift) {
    out = shiftEntryCues(out, patch.cueShift, patch.bpm, patch.cueShiftOnly)
  }
  if (patch.ranking !== undefined) {
    out = replaceRanking(out, patch.ranking)
  }
  if (patch.tags) out = replaceTags(out, patch.tags)
  return out
}

// The whitespace before the name is what keeps TITLE from matching inside another
// attribute, and [^>]* keeps each spot inside its own opening tag (the album's TITLE is
// not the entry's).
const TAG_SPOTS: Record<'title' | 'artist' | 'album' | 'genre', RegExp> = {
  title: /(<ENTRY\b[^>]*\sTITLE=")([^"]*)(")/,
  artist: /(<ENTRY\b[^>]*\sARTIST=")([^"]*)(")/,
  album: /(<ALBUM\b[^>]*\sTITLE=")([^"]*)(")/,
  genre: /(<INFO\b[^>]*\sGENRE=")([^"]*)(")/,
}

const TAG_HOSTS: Record<keyof typeof TAG_SPOTS, [RegExp, string]> = {
  title: [/<ENTRY\b/, 'TITLE'],
  artist: [/<ENTRY\b/, 'ARTIST'],
  album: [/<ALBUM\b/, 'TITLE'],
  genre: [/<INFO\b/, 'GENRE'],
}

// Traktor leaves out the attribute of a field it holds empty, so a name the DJ fills in
// there has to be written or the collection keeps saying empty, which the check reads as
// the old name never replaced. Only when the review read it as empty (an absent attribute
// is empty); a name the review read stays untouched when its attribute is gone. The tag
// itself must exist: no ALBUM or INFO element is invented.
function replaceTags(block: string, tags: NonNullable<NmlPatch['tags']>): string {
  let out = block
  for (const [field, change] of Object.entries(tags) as [keyof typeof TAG_SPOTS, TagChange][]) {
    if (TAG_SPOTS[field].test(out)) {
      out = out.replace(TAG_SPOTS[field], (whole, open, value, close) =>
        sameName(unescapeAttr(value), change.from)
          ? `${open}${escapeAttr(change.to)}${close}`
          : whole,
      )
    } else if (change.from === '' && change.to !== '') {
      const [host, name] = TAG_HOSTS[field]
      out = out.replace(host, (tag) => `${tag} ${name}="${escapeAttr(change.to)}"`)
    }
  }
  return out
}

// How many tracks keep a name replaceTags leaves alone, the DJ's own in Traktor. Only the
// entry of the file itself counts, the one patchFor lets the names reach.
export function namesKept(nml: string, patches: NmlPatch[], bootVolume: string): number {
  const named = patches.filter((p) => p.tags)
  if (named.length === 0) return 0
  const matched = matchedEntries(nml, named, bootVolume)
  return named.filter((patch, i) => {
    const entry = matched[i]
    if (
      !entry ||
      locationKey(entry.volume, entry.dir, entry.file) !==
        locationKey(patch.volume || bootVolume, patch.dir, patch.file)
    )
      return false
    const block = nml.slice(entry.start, entry.end)
    return (Object.entries(patch.tags ?? {}) as [keyof typeof TAG_SPOTS, TagChange][]).some(
      ([field, change]) =>
        keepsOwnName(unescapeAttr(block.match(TAG_SPOTS[field])?.[2] ?? ''), change),
    )
  }).length
}

// Matches each patch against the collection and rewrites only the ENTRY blocks
// that changed. Substitution runs back-to-front (descending index) so editing
// one entry never shifts the start/end span findEntries already computed for
// an earlier one still waiting to be patched.
// Repointing an entry onto a path the collection ALREADY holds would leave two entries
// for one file. Traktor indexes by path, so that duplicate is not cosmetic: measured on
// a real 8,321-entry collection, one conversion left 8,320 unique paths, and repeated
// conversions of the same track stacked up more clones. The entry that already describes
// the output is also the accurate one — it carries the real BITRATE and FILESIZE, which
// repointing does not update — so the right move is to leave both alone and let the cues
// land on whichever entry matched.
function pathTaken(entries: NmlEntry[], patch: NmlPatch, self: NmlEntry): boolean {
  const target = patch.relocates ? outputKey(patch) : patchedFileKey(patch)
  if (target === undefined) return false
  return entries.some((e) => e !== self && locationKey(e.volume, e.dir, e.file) === target)
}

const patchedFileKey = (patch: NmlPatch): string | undefined =>
  patch.newFile ? locationKey(patch.volume, patch.dir, patch.newFile) : undefined

const outputKey = (patch: NmlPatch): string | undefined =>
  patch.outputVolume && patch.outputDir && patch.outputFile
    ? locationKey(patch.outputVolume, patch.outputDir, patch.outputFile)
    : undefined

// What the patch may do to the entry it matched. The cue tree was read back from the
// converted file, shifted by its trim and calibration, so it and the shift only belong on
// an entry that describes that file: one at the output's own location, or one the patch
// repoints there. An entry left pointing at a source that stayed where it was keeps its
// own cues, since that audio did not change.
function patchFor(
  nml: string,
  entries: NmlEntry[],
  patch: NmlPatch,
  entry: NmlEntry,
  claimed = new Set<string>(),
): NmlPatch & { relocation?: Relocation } {
  const relocation = patch.relocates
    ? relocationFor(nml, entries, patch, entry, claimed)
    : undefined
  // The names are the file's own; a same-stem sibling is another file the review never read.
  const exact =
    locationKey(entry.volume, entry.dir, entry.file) ===
    locationKey(patch.volume, patch.dir, patch.file)
  // Two stale entries matched by name would both land on the new file; only the first takes it.
  const renamed = patchedFileKey(patch)
  const repoints = patch.relocates
    ? relocation !== undefined
    : renamed !== undefined && !pathTaken(entries, patch, entry) && (exact || !claimed.has(renamed))
  if (!patch.relocates && !exact && repoints && renamed) claimed.add(renamed)
  const safe = {
    ...patch,
    newFile: repoints ? patch.newFile : undefined,
    tags: exact ? patch.tags : undefined,
    relocation,
  }
  const output = outputKey(patch)
  if (
    repoints ||
    output === undefined ||
    output === locationKey(entry.volume, entry.dir, entry.file)
  )
    return safe
  return { ...safe, cueTree: undefined, cueShift: undefined }
}

// The converted file's own entry, when the collection already has one apart from the
// source's: the patch matches the source, so this is the only way its cues reach it.
function producedOutputs(patches: NmlPatch[]): Map<string, NmlPatch> {
  const out = new Map<string, NmlPatch>()
  for (const patch of patches) {
    const output = outputKey(patch)
    if (!output || !patch.cueTree || output === locationKey(patch.volume, patch.dir, patch.file))
      continue
    if (!out.has(output)) out.set(output, patch)
  }
  return out
}

function rewriteEntry(
  block: string,
  entry: NmlEntry,
  entries: NmlEntry[],
  patch: NmlPatch | undefined,
  produced: NmlPatch | undefined,
  nml: string,
  claimed?: Set<string>,
): string {
  let out = patch ? patchEntry(block, patchFor(nml, entries, patch, entry, claimed)) : block
  if (produced?.cueTree && produced !== patch)
    out = replaceCues(out, produced.cueTree, produced.bpm)
  return out
}

// Where a replace sends the entry, or undefined when it has to stay. Traktor locates a file
// by VOLUMEID as well as by VOLUME, and only the collection knows a volume's id, so an
// output on a volume no entry names cannot be pointed at without guessing it. An output
// another entry already holds is left alone for the reason given at pathTaken.
//
// claimed holds the paths earlier moves in the same pass took: two stale entries matched by
// name would otherwise both move onto the one new file, the duplicate pathTaken prevents.
// The volume is written as the collection spells it (Finder hands paths decomposed, the
// collection may hold them composed): another spelling reads to Traktor as another disk.
function relocationFor(
  nml: string,
  entries: NmlEntry[],
  patch: NmlPatch,
  entry: NmlEntry,
  claimed: Set<string>,
): Relocation | undefined {
  const { outputVolume: volume, outputDir: dir, outputFile: file } = patch
  if (volume === undefined || !dir || !file || pathTaken(entries, patch, entry)) return undefined
  const target = locationKey(volume, dir, file)
  if (claimed.has(target)) return undefined
  const claim = (relocation: Relocation): Relocation => {
    claimed.add(target)
    return relocation
  }
  if (sameText(volume, entry.volume)) return claim({ volume: entry.volume, dir, file })
  const known = volumeOf(nml, volume, '')
  return known ? claim({ volume: known.volume, volumeId: known.id, dir, file }) : undefined
}

const LOCATION_TAG_RE = /<LOCATION\b[^>]*>/

export function stayedRelocations(nml: string, patches: NmlPatch[], onDisk?: OnDisk): NmlPatch[] {
  const entries = findEntries(nml)
  const index = indexPatches(patches, entries, onDisk)
  const claimed = new Set<string>()
  const moved = new Set<NmlPatch>()
  for (let i = entries.length - 1; i >= 0; i--) {
    const patch = matchPatch(entries[i], index)
    if (!patch?.relocates) continue
    if (relocationFor(nml, entries, patch, entries[i], claimed)) moved.add(patch)
  }
  return patches.filter((patch) => patch.relocates && !moved.has(patch))
}

export function applyPatches(nml: string, patches: NmlPatch[], onDisk?: OnDisk): string {
  const entries = findEntries(nml)
  const index = indexPatches(patches, entries, onDisk)
  const coexisting = coexistingOutputs(entries, patches)
  const sharedCover = sharedCoverSubstitutions(nml, entries, patches, onDisk)
  const produced = producedOutputs(patches)
  const moves: [string, string][] = []
  const claimed = new Set<string>()
  let out = nml
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i]
    const block = out.slice(entry.start, entry.end)
    const at = locationKey(entry.volume, entry.dir, entry.file)
    // The converted file's own ENTRY is not the one the patch matches (that is the
    // source's), so the detach is keyed on the entry's location rather than on a match.
    const detached = coexisting.has(at)
      ? detachSharedIdentity(block)
      : sharedCover.has(at)
        ? detachCoverId(block)
        : block
    const patched = rewriteEntry(
      detached,
      entry,
      entries,
      matchPatch(entry, index),
      produced.get(at),
      nml,
      claimed,
    )
    if (patched === block) continue
    const tag = patched.match(LOCATION_TAG_RE)?.[0] ?? ''
    const now = tag
      ? { volume: attr(tag, 'VOLUME'), dir: attr(tag, 'DIR'), file: attr(tag, 'FILE') }
      : entry
    // Only a replace changes VOLUME or DIR; any other patch moves FILE alone.
    if (!sameText(keyOf(now), keyOf(entry))) moves.push([keyOf(entry), keyOf(now)])
    out = out.slice(0, entry.start) + patched + out.slice(entry.end)
  }
  return rewritePlaylists(out, moves)
}

// What a patch can overwrite in the entry it matches: the cues, the stars and the cover.
// Tags are left out, since each tag change already applies only while the entry still says
// what the change was read from.
function editableState(block: string): string {
  const info = block.match(/<INFO\b[^>]*>/)?.[0] ?? ''
  return JSON.stringify([
    block.match(CUE_V2_RE) ?? [],
    info.match(/\sRANKING="([^"]*)"/)?.[1] ?? null,
    info.match(/\sCOVERARTID="([^"]*)"/)?.[1] ?? null,
  ])
}

// The cues of a state taken by editableState, each as cuePlaces gives it. None for a state
// that does not read: a queue file cut short must not stop every patch behind it.
function heldCuePlaces(state: string): string[] {
  try {
    const [cues] = JSON.parse(state) as [unknown]
    return Array.isArray(cues) ? cuePlaces(cues.join('')) : []
  } catch {
    return []
  }
}

// The state of the entry each patch matches when it is held, to be compared when it is
// written (see spareEditedEntries). Undefined for a patch no entry matches. bootVolume names
// the internal disk, which Traktor stores by name and a patch leaves empty.
export function entryStates(
  nml: string,
  patches: NmlPatch[],
  bootVolume: string,
): (string | undefined)[] {
  return matchedEntries(nml, patches, bootVolume).map(
    (entry) => entry && editableState(nml.slice(entry.start, entry.end)),
  )
}

// The first entry each patch matches by its place or its name. The write also looks at the
// disk (see indexPatches), which this does not.
function matchedEntries(
  nml: string,
  patches: NmlPatch[],
  bootVolume: string,
): (NmlEntry | undefined)[] {
  const entries = findEntries(nml)
  const located = patches.map((p) => (p.volume ? p : { ...p, volume: bootVolume }))
  const index = indexPatches(located, entries)
  const matched = new Map<NmlPatch, NmlEntry>()
  for (const entry of entries) {
    const patch = matchPatch(entry, index)
    if (patch && !matched.has(patch)) matched.set(patch, entry)
  }
  return located.map((p) => matched.get(p))
}

// A patch held while Traktor stayed open is written once it closes, and by then the DJ may
// have set new cues, changed the stars or the cover. Written whole, the patch put the
// conversion's back over that work, and a patch replayed after a crash shifted the cues a
// second time. An entry that no longer reads as it did when held gets only the move to the
// converted file, which is what keeps it from showing as missing. Name fixes go in too:
// each one already yields to a name the DJ edited (see editableState).
//
// The move still carries the conversion's cue shift while it is owed: every cue the entry
// holds, the DJ's included, was set on the source's audio, and on the converted file without
// the shift they all played 51 ms early after an MP3. An entry already where the move takes
// it says the write went in, and the shift would go in twice.
//
// A move that changes no place (a rewrite in place, a replace onto the very path it leaves)
// says nothing that way, and Traktor plays the new audio from the moment the file is
// rewritten. There the shift is for the cues still where they were when the patch was held,
// which sit on the old audio. One set or moved since was placed on the new audio, and one a
// replayed write already shifted is no longer where it was: neither moves.
export function spareEditedEntries(
  nml: string,
  patches: NmlPatch[],
  states: (string | undefined)[],
  bootVolume: string,
): NmlPatch[] {
  const matched = matchedEntries(nml, patches, bootVolume)
  let places: Set<string> | undefined
  return patches.map((patch, i) => {
    const held = states[i]
    const entry = matched[i]
    if (held === undefined || entry === undefined) return patch
    const block = nml.slice(entry.start, entry.end)
    if (editableState(block) === held) return patch
    const { volume, dir, file, newFile, relocates, tags, cueShift, bpm } = patch
    const { outputPath, outputVolume, outputDir, outputFile } = patch
    const from = locationKey(volume || bootVolume, dir, file).toLowerCase()
    const to = relocates
      ? relocatedKey(patch, bootVolume).toLowerCase()
      : newFile
        ? locationKey(volume || bootVolume, dir, newFile).toLowerCase()
        : from
    places ??= new Set(
      findEntries(nml).map((e) => locationKey(e.volume, e.dir, e.file).toLowerCase()),
    )
    const owed = to === from || !places.has(to)
    const only = to === from ? heldCuePlaces(held) : undefined
    return {
      volume,
      dir,
      file,
      newFile,
      relocates,
      tags,
      ...(owed && cueShift ? { cueShift, bpm, ...(only && { cueShiftOnly: only }) } : {}),
      outputPath,
      outputVolume,
      outputDir,
      outputFile,
    }
  })
}

// Same matching rules as applyPatches, in one pass over the entries instead of
// one applyPatches (itself a full sweep) per patch — a caller that ran the
// per-patch version against a real collection (tens of thousands of entries,
// hundreds of patches) paid for a second full rewrite of the document per
// patch just to count. This never rewrites the document it returns, only
// counts how many distinct patches actually changed the bytes of some entry —
// syncCollection reports this number as "N tracks updated", so a patch that
// matched an entry but produced no real change (e.g. a cueTree whose only
// marker was a grid dropped for lack of bpm, see replaceCues) must not count,
// or the caller would claim a write that never happened.
export function matchedPatchCount(nml: string, patches: NmlPatch[], onDisk?: OnDisk): number {
  const entries = findEntries(nml)
  const index = indexPatches(patches, entries, onDisk)
  const produced = producedOutputs(patches)
  const matched = new Set<NmlPatch>()
  const claimed = new Set<string>()
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i]
    const patch = matchPatch(entry, index)
    const output = produced.get(locationKey(entry.volume, entry.dir, entry.file))
    if (!patch && !output) continue
    // Same rewrite applyPatches makes, or the count would claim a rename or a cue write
    // that the write itself declines to make.
    const block = nml.slice(entry.start, entry.end)
    if (patch && patchEntry(block, patchFor(nml, entries, patch, entry, claimed)) !== block)
      matched.add(patch)
    if (output && rewriteEntry(block, entry, entries, undefined, output, nml) !== block)
      matched.add(output)
  }
  return matched.size
}

// Traktor writes CUE_V2 as a self-closing-style pair with no children, START in
// milliseconds with exactly six decimals. TYPE=4's startMs is a phase (see
// traktor4.ts), copied through verbatim — clamping it here would desync the grid
// from what readTraktorMarkers already carried through unchanged.
//
// A TYPE=4 marker without a GRID child (or a GRID with BPM<=0) is not a real
// anchor to Traktor's own tooling — it gets skipped when the grid is read back
// (ground truth: traktor_nml_cleaner.py's _grid_anchors). The BPM isn't in the
// binary cue tree; it has to come from the caller (track metadata), same as
// shiftTraktorCues gets it from meta.bpm. When it isn't available, we drop the
// TYPE=4 marker rather than write a dead anchor: a CUE_V2 that looks like a
// saved beatgrid but that Traktor silently ignores is worse than no marker at
// all, since it hides the fact that nothing usable was written.
export function cuesToXml(tree: Uint8Array, bpm?: number): string {
  const hasGrid = Number.isFinite(bpm) && (bpm as number) > 0
  return readTraktorMarkers(tree)
    .filter((m) => m.type !== 4 || hasGrid)
    .map((m) => {
      const grid = m.type === 4 ? `<GRID BPM="${(bpm as number).toFixed(6)}"></GRID>` : ''
      return (
        `<CUE_V2 NAME="${escapeAttr(m.name)}" DISPL_ORDER="0" TYPE="${m.type}" ` +
        `START="${m.startMs.toFixed(6)}" LEN="0.000000" REPEATS="-1" HOTCUE="${m.hotcue}">${grid}</CUE_V2>`
      )
    })
    .join('')
}

export interface NmlLocation {
  volume: string
  dir: string
  file: string
}

export type NmlReplaceOutcome = 'repointed' | 'replaced' | 'none' | 'failed'

const COLLECTION_RE = /<COLLECTION\b[^>]*>[\s\S]*?<\/COLLECTION>/
// An empty playlist can be written self-closed; without the first branch the match would
// run on into the next playlist.
const PLAYLIST_RE = /<PLAYLIST\b[^>]*?(?:\/>|>[\s\S]*?<\/PLAYLIST>)/g
const ITEM_RE = /<ENTRY\b[^>]*>(?:(?!<\/ENTRY>)[\s\S])*<\/ENTRY>\r?\n?/g
const ITEM_KEY_RE = /(<PRIMARYKEY\b[^>]*\sKEY=")([^"]*)(")/

// An empty volume is the boot disk, which Traktor stores under its own name.
const atAnyVolume = (entry: NmlEntry, loc: NmlLocation) =>
  sameText(entry.dir, loc.dir) && sameText(entry.file, loc.file)

const at = (entry: NmlEntry, loc: NmlLocation, bootVolume?: string) =>
  atAnyVolume(entry, loc) &&
  (loc.volume
    ? sameText(entry.volume, loc.volume)
    : bootVolume === undefined || sameText(entry.volume, bootVolume))

const keyOf = (loc: NmlLocation) => `${loc.volume}${loc.dir}${loc.file}`

const setCount = (open: string, count: number) =>
  open.replace(/(\sENTRIES=")\d+(")/, (_m, a, b) => `${a}${count}${b}`)

const countOf = (open: string) => Number(open.match(/\sENTRIES="(\d+)"/)?.[1] ?? 0)

// Playlists name tracks by VOLUME + DIR + FILE, so they follow a moved entry only when
// their keys are rewritten too. A playlist that already holds the kept copy loses the
// removed one instead of playing the song twice.
function rewritePlaylists(nml: string, moves: [fromKey: string, toKey: string][]): string {
  if (moves.length === 0) return nml
  const itemKey = (item: string) =>
    unescapeAttr(item.match(ITEM_KEY_RE)?.[2] ?? '').normalize('NFC')
  const to = new Map(moves.map(([from, dest]) => [from.normalize('NFC'), dest]))
  return nml.replace(PLAYLIST_RE, (block) => {
    const keys = [...block.matchAll(ITEM_RE)].map((m) => itemKey(m[0]))
    if (!keys.some((k) => to.has(k))) return block
    const held = new Set(keys)
    let removed = 0
    const out = block.replace(ITEM_RE, (item) => {
      const dest = to.get(itemKey(item))
      if (dest === undefined) return item
      if (held.has(dest.normalize('NFC'))) {
        removed += 1
        return ''
      }
      return item.replace(ITEM_KEY_RE, (_m, a, _k, b) => `${a}${escapeAttr(dest)}${b}`)
    })
    if (removed === 0) return out
    const open = out.match(/<PLAYLIST\b[^>]*>/)?.[0] ?? ''
    return out.replace(open, () => setCount(open, countOf(open) - removed))
  })
}

// Unlike a move, nothing takes the place of a dropped key, so every playlist that names the
// file just loses that item.
function dropFromPlaylists(nml: string, keys: string[]): string {
  const dropped = new Set(keys.map((k) => k.normalize('NFC')))
  const itemKey = (item: string) =>
    unescapeAttr(item.match(ITEM_KEY_RE)?.[2] ?? '').normalize('NFC')
  return nml.replace(PLAYLIST_RE, (block) => {
    let removed = 0
    const out = block.replace(ITEM_RE, (item) => {
      if (!dropped.has(itemKey(item))) return item
      removed += 1
      return ''
    })
    if (removed === 0) return block
    const open = out.match(/<PLAYLIST\b[^>]*>/)?.[0] ?? ''
    return out.replace(open, () => setCount(open, countOf(open) - removed))
  })
}

// The whole address of the entry: VOLUME, DIR and FILE, plus VOLUMEID when the volume is
// another one. Callback replacements, as everywhere here, so a `$` in a name is not expanded.
function relocateEntry(block: string, to: Relocation): string {
  return block.replace(LOCATION_TAG_RE, (tag) => {
    const moved = tag
      .replace(/(\sVOLUME=")[^"]*(")/, (_m, a, b) => `${a}${escapeAttr(to.volume)}${b}`)
      .replace(/(\sDIR=")[^"]*(")/, (_m, a, b) => `${a}${escapeAttr(to.dir)}${b}`)
      .replace(/(\sFILE=")[^"]*(")/, (_m, a, b) => `${a}${escapeAttr(to.file)}${b}`)
    return to.volumeId === undefined
      ? moved
      : moved.replace(
          /(\sVOLUMEID=")[^"]*(")/,
          (_m, a, b) => `${a}${escapeAttr(to.volumeId ?? '')}${b}`,
        )
  })
}

function replaceLocation(block: string, dir: string, file: string): string {
  return block.replace(/<LOCATION\b[^>]*>/, (tag) =>
    tag
      .replace(/(\sDIR=")[^"]*(")/, (_m, a, b) => `${a}${escapeAttr(dir)}${b}`)
      .replace(/(\sFILE=")[^"]*(")/, (_m, a, b) => `${a}${escapeAttr(file)}${b}`),
  )
}

// When the user removes a duplicate copy from Music, Traktor moves to the copy they kept:
// the removed copy's entry is repointed when it is the only one, and otherwise its
// playlist places go to the kept entry and the entry leaves the collection. A measured pair
// (asReplace) is repointed with the patch a Replace records, its cues moved by the shift.
export function replaceDuplicateInNml(
  nml: string,
  pair: { from: NmlLocation; to: NmlLocation; asReplace?: Pick<NmlPatch, 'cueShift'> },
  bootVolume = '',
): { nml: string; outcome: NmlReplaceOutcome } {
  const collection = nml.match(COLLECTION_RE)
  if (!collection || collection.index === undefined) return { nml, outcome: 'none' }
  const base = collection.index
  const entries = findEntries(collection[0]).filter((e) => e.file)
  const sources = entries.filter((e) => at(e, pair.from, bootVolume))
  const kept = entries.filter((e) => at(e, pair.to, bootVolume))
  const elsewhere = (loc: NmlLocation, found: NmlEntry[]) =>
    !loc.volume && found.length === 0 && entries.some((e) => atAnyVolume(e, loc))
  if (elsewhere(pair.from, sources) || elsewhere(pair.to, kept)) return { nml, outcome: 'failed' }
  if (sources.length > 1 || kept.length > 1) return { nml, outcome: 'failed' }
  if (sources.length === 0 || sources[0] === kept[0]) return { nml, outcome: 'none' }
  const source = sources[0]
  const block = nml.slice(base + source.start, base + source.end)

  if (kept.length === 0) {
    // Another volume has another VOLUMEID, which only Traktor knows.
    const volume = pair.to.volume || (pair.from.volume ? '' : source.volume)
    if (!volume || !sameText(volume, source.volume)) return { nml, outcome: 'failed' }
    if (pair.asReplace) {
      const patch: NmlPatch = {
        volume: source.volume,
        dir: source.dir,
        file: source.file,
        relocates: true,
        outputVolume: source.volume,
        outputDir: pair.to.dir,
        outputFile: pair.to.file,
        ...pair.asReplace,
      }
      return { nml: applyPatches(nml, [patch]), outcome: 'repointed' }
    }
    const moved =
      nml.slice(0, base + source.start) +
      replaceLocation(block, pair.to.dir, pair.to.file) +
      nml.slice(base + source.end)
    return {
      nml: rewritePlaylists(moved, [[keyOf(source), keyOf({ ...pair.to, volume: source.volume })]]),
      outcome: 'repointed',
    }
  }

  const trailing = nml.slice(base + source.end).match(/^\r?\n/)?.[0] ?? ''
  const without = nml.slice(0, base + source.start) + nml.slice(base + source.end + trailing.length)
  const open = without.match(/<COLLECTION\b[^>]*>/)?.[0] ?? ''
  const counted = without.replace(open, () => setCount(open, countOf(open) - 1))
  return { nml: rewritePlaylists(counted, [[keyOf(source), keyOf(kept[0])]]), outcome: 'replaced' }
}

// When the user throws a file away from Music, Traktor forgets it: the entry leaves the
// collection and every playlist that names its file. Two entries on one file, or an entry
// on another volume when the volume is unknown, are refused rather than guessed at.
export function removeFromNml(
  nml: string,
  loc: NmlLocation,
  bootVolume = '',
): { nml: string; outcome: 'removed' | 'none' | 'failed' } {
  const collection = nml.match(COLLECTION_RE)
  if (!collection || collection.index === undefined) return { nml, outcome: 'none' }
  const base = collection.index
  const entries = findEntries(collection[0]).filter((e) => e.file)
  const found = entries.filter((e) => at(e, loc, bootVolume))
  if (found.length === 0 && !loc.volume && entries.some((e) => atAnyVolume(e, loc))) {
    return { nml, outcome: 'failed' }
  }
  if (found.length > 1) return { nml, outcome: 'failed' }
  if (found.length === 0) return { nml, outcome: 'none' }
  const entry = found[0]
  const trailing = nml.slice(base + entry.end).match(/^\r?\n/)?.[0] ?? ''
  const without = nml.slice(0, base + entry.start) + nml.slice(base + entry.end + trailing.length)
  const open = without.match(/<COLLECTION\b[^>]*>/)?.[0] ?? ''
  const counted = without.replace(open, () => setCount(open, countOf(open) - 1))
  return { nml: dropFromPlaylists(counted, [keyOf(entry)]), outcome: 'removed' }
}

// How many cues (the beatgrid marker aside) and playlists the collection holds for a file,
// or null when the collection does not have it.
export function nmlCopyInfo(
  nml: string,
  loc: NmlLocation,
): { cues: number; playlists: number } | null {
  const collection = nml.match(COLLECTION_RE)
  if (!collection) return null
  const found = findEntries(collection[0]).filter((e) => e.file && at(e, loc))
  if (found.length !== 1) return null
  const block = collection[0].slice(found[0].start, found[0].end)
  const cues = [...block.matchAll(/<CUE_V2\b[^>]*>/g)].filter(
    (m) => !/\sTYPE="4"/.test(m[0]),
  ).length
  const key = keyOf(found[0])
  const playlists = [...nml.matchAll(PLAYLIST_RE)].filter((m) =>
    [...m[0].matchAll(ITEM_RE)].some((item) =>
      sameText(unescapeAttr(item[0].match(ITEM_KEY_RE)?.[2] ?? ''), key),
    ),
  ).length
  return { cues, playlists }
}

export function volumeOf(
  nml: string,
  volume: string | null,
  bootVolume: string,
): { volume: string; id: string } | null {
  const collection = nml.match(/<COLLECTION\b[^>]*>[\s\S]*?<\/COLLECTION>/)?.[0] ?? ''
  for (const [tag] of collection.matchAll(/<LOCATION\b[^>]*>/g)) {
    const name = attr(tag, 'VOLUME')
    const id = attr(tag, 'VOLUMEID')
    if (!id) continue
    const same =
      volume === null
        ? name === '' || name === bootVolume
        : /^[A-Za-z]:$/.test(volume)
          ? name.toUpperCase() === volume.toUpperCase()
          : name.normalize('NFC') === volume.normalize('NFC')
    if (same) return { volume: name, id }
  }
  return null
}

// The disks whose entries lend an id, as volumeOf finds them, read in one pass over the
// collection: Windows drive letters upper case, and Mac disk names composed.
export function traktorDisksOf(nml: string): { letters: string[]; volumes: string[] } {
  const collection = nml.match(/<COLLECTION\b[^>]*>[\s\S]*?<\/COLLECTION>/)?.[0] ?? ''
  const letters = new Set<string>()
  const volumes = new Set<string>()
  for (const [tag] of collection.matchAll(/<LOCATION\b[^>]*>/g)) {
    const name = attr(tag, 'VOLUME')
    if (!attr(tag, 'VOLUMEID') || !name) continue
    if (/^[A-Za-z]:$/.test(name)) letters.add(name[0].toUpperCase())
    else volumes.add(name.normalize('NFC'))
  }
  return { letters: [...letters], volumes: [...volumes] }
}
