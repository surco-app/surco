import { copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, nativeImage } from 'electron'
import log from 'electron-log/main'
import { isDeclickMode, isNoiseMode, normalizeDeclick, parseDeclick } from '../shared/declick'
import type { SideSong } from '../shared/sides'
import { normalizeTrim } from '../shared/trim'
import type {
  AppliedRelease,
  BakedDials,
  NormalizeConfig,
  NormalizeMode,
  SavedSide,
  SessionBaked,
  SessionData,
  SessionEdit,
} from '../shared/types'
import { createUnsettledLog, unsettledFile } from './recordingFiles'
import { isMissing, sourceStat } from './sourceStat'

// The last-loaded track paths plus each track's staged (not yet converted) edits, so
// a relaunch can offer to reopen where the user left off — edits included, because a
// crash mid-retag used to throw away hours of staged metadata. Always machine-local
// (userData, never the syncable config dir): these are absolute paths on this disk,
// meaningless on another machine.
function sessionPath(): string {
  return join(app.getPath('userData'), 'session.json')
}

function previousSessionPath(): string {
  return join(app.getPath('userData'), 'session.prev.json')
}

// Restored previews stay small: a locally picked cover can be a print-size scan, and
// the preview only feeds the editor's cover well.
const COVER_PREVIEW_MAX_PX = 512

// A locally picked cover was displayed through a blob: URL that died with the old
// renderer; only its file path survives the relaunch. Mint a fresh data: preview so
// the restored row shows the exact cover it will embed.
function coverPreview(path: string): string | undefined {
  try {
    const img = nativeImage.createFromPath(path)
    if (img.isEmpty()) return undefined
    const scaled =
      img.getSize().width > COVER_PREVIEW_MAX_PX ? img.resize({ width: COVER_PREVIEW_MAX_PX }) : img
    return scaled.toDataURL()
  } catch {
    return undefined
  }
}

// What one cover file resolved to, cached per distinct path across the whole restore.
// null means the file is gone (a pasted cover the OS temp cleaner took), which the
// caller turns into "this track falls back to its own artwork". `preview` is minted on
// first demand and remembered: a track that already carries a coverUrl needs none, so
// asking for it eagerly would decode a print-size scan nobody displays.
interface CoverEntry {
  preview?: string | undefined
  minted: boolean
}
type ResolvedCover = CoverEntry | null

// One filesystem question per distinct cover, however many tracks reference it.
function resolveCover(path: string, cache: Map<string, ResolvedCover>): ResolvedCover {
  const hit = cache.get(path)
  if (hit !== undefined) return hit
  const resolved: ResolvedCover = existsSync(path) ? { minted: false } : null
  cache.set(path, resolved)
  return resolved
}

// The preview for a resolved cover, decoded once across every track that shares it.
function mintPreview(entry: CoverEntry, path: string): void {
  if (entry.minted) return
  entry.preview = coverPreview(path)
  entry.minted = true
}

function mintedPreviews(cache: Map<string, ResolvedCover>): SessionData['coverPreviews'] {
  const minted = [...cache].flatMap(([path, entry]) =>
    entry?.preview ? [[path, entry.preview] as const] : [],
  )
  return minted.length > 0 ? Object.fromEntries(minted) : undefined
}

const NORMALIZE_MODES: NormalizeMode[] = ['none', 'loudness', 'peak']

function isNormalizeConfig(raw: unknown): raw is NormalizeConfig {
  if (typeof raw !== 'object' || raw === null) return false
  const n = raw as NormalizeConfig
  return (
    NORMALIZE_MODES.includes(n.mode) &&
    [n.targetLufs, n.truePeakDb, n.peakDb].every((v) => typeof v === 'number' && Number.isFinite(v))
  )
}

function isAppliedRelease(raw: unknown): raw is AppliedRelease {
  if (typeof raw !== 'object' || raw === null) return false
  const a = raw as AppliedRelease
  return [a.before, a.wrote].every((v) => typeof v === 'object' && v !== null)
}

function isPlainObject(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
}

function sanitizePlaylists(raw: unknown): SessionEdit['playlists'] {
  if (!isPlainObject(raw)) return undefined
  const kept: Record<string, Record<string, unknown>> = {}
  for (const [program, entry] of Object.entries(raw)) {
    if (!isPlainObject(entry)) continue
    const fields: Record<string, unknown> = {}
    if (Array.isArray(entry.targets)) fields.targets = entry.targets
    if (Array.isArray(entry.base)) fields.base = entry.base
    kept[program] = fields
  }
  return kept as SessionEdit['playlists']
}

// Read as "already in the file", an unknown value would leave out a filter the file needs.
function sanitizeDials({ normalize, clicks, noise }: BakedDials): BakedDials {
  const dated = (dial: { at: number } | undefined): boolean => typeof dial?.at === 'number'
  return {
    ...(dated(normalize) && isNormalizeConfig(normalize?.value) && { normalize }),
    ...(dated(clicks) && isDeclickMode(clicks?.value) && { clicks }),
    ...(dated(noise) && isNoiseMode(noise?.value) && { noise }),
  }
}

function sanitizeBaked(raw: unknown, paths: string[]): SessionData['baked'] {
  if (!isPlainObject(raw)) return undefined
  const baked: Record<string, SessionBaked> = {}
  for (const path of paths) {
    const entry = raw[path]
    if (!isPlainObject(entry) || !isPlainObject(entry.dials)) continue
    baked[path] = {
      dials: sanitizeDials(entry.dials),
      ...(typeof entry.duration === 'number' && { duration: entry.duration }),
    }
  }
  return Object.keys(baked).length > 0 ? baked : undefined
}

const SIDE_VOLUMES: SavedSide['volume'][] = ['none', 'each', 'whole']

function isListOf(raw: unknown, valid: (item: unknown) => boolean): raw is unknown[] {
  return Array.isArray(raw) && raw.every(valid)
}

function isCut(raw: unknown): boolean {
  return isPlainObject(raw) && Number.isFinite(raw.sec) && typeof raw.gap === 'boolean'
}

function isSideRelease(raw: unknown): boolean {
  return (
    isPlainObject(raw) &&
    isPlainObject(raw.release) &&
    isListOf(raw.release.tracklist, isPlainObject) &&
    isListOf(raw.side, isPlainObject) &&
    isListOf(raw.others, isPlainObject) &&
    isListOf(raw.cuts, isCut) &&
    isListOf(raw.entries, (entry) => entry === null || isPlainObject(entry))
  )
}

function isSavedSong(raw: unknown, listed: Set<unknown>): boolean {
  return (
    isPlainObject(raw) &&
    (raw.path === null || listed.has(raw.path)) &&
    Number.isFinite(raw.startSec) &&
    Number.isFinite(raw.endSec) &&
    (raw.endSec as number) > (raw.startSec as number) &&
    parseDeclick(raw.declick) !== undefined &&
    (raw.trim === undefined || normalizeTrim(raw.trim) !== undefined)
  )
}

function isSavedSide(raw: unknown, listed: Set<unknown>): raw is SavedSide {
  return (
    isPlainObject(raw) &&
    listed.has(raw.recording) &&
    typeof raw.collapsed === 'boolean' &&
    isListOf(raw.cuts, isCut) &&
    (raw.release === undefined || isSideRelease(raw.release)) &&
    parseDeclick(raw.declick) !== undefined &&
    SIDE_VOLUMES.includes(raw.volume as SavedSide['volume']) &&
    isNormalizeConfig(raw.each) &&
    isListOf(raw.songs, (song) => isSavedSong(song, listed))
  )
}

// Only a whole cut says where the song came from; without one it goes by its range.
function savedCut({
  cutStartSec,
  cutEndSec,
}: Pick<SideSong, 'cutStartSec' | 'cutEndSec'>): Pick<SideSong, 'cutStartSec' | 'cutEndSec'> {
  const whole =
    Number.isFinite(cutStartSec) &&
    Number.isFinite(cutEndSec) &&
    (cutEndSec as number) > (cutStartSec as number)
  return whole ? { cutStartSec, cutEndSec } : {}
}

// A side that cannot be trusted whole is dropped whole: its files are in the list anyway, as loose
// tracks. A song whose file is gone keeps its place, since its piece is still in the recording.
function sanitizeSides(raw: unknown, listed: string[], paths: string[]): SessionData['sides'] {
  if (!Array.isArray(raw)) return undefined
  const known = new Set<unknown>(listed)
  const present = new Set(paths)
  const sides = raw
    .filter((side) => isSavedSide(side, known) && present.has(side.recording))
    .map((side: SavedSide) => ({
      ...side,
      declick: normalizeDeclick(side.declick),
      songs: side.songs.map(({ cutStartSec, cutEndSec, ...song }) => ({
        ...song,
        ...savedCut({ cutStartSec, cutEndSec }),
        path: song.path !== null && present.has(song.path) ? song.path : null,
        declick: normalizeDeclick(song.declick),
        ...(song.trim && { trim: normalizeTrim(song.trim) }),
      })),
    }))
    .filter((side) => side.songs.some((song) => song.path !== null))
  return sides.length > 0 ? sides : undefined
}

// An edit written by this app is well-formed, but the file is hand-editable and old
// versions wrote no edits at all — anything that isn't the expected shape degrades to
// "no staged edits for this track" instead of poisoning the restore.
function sanitizeEdit(raw: unknown, previews: Map<string, ResolvedCover>): SessionEdit | null {
  if (typeof raw !== 'object' || raw === null) return null
  const edit = { ...(raw as SessionEdit) }
  if (typeof edit.meta !== 'object' || edit.meta === null) return null
  // Pasted covers live in an OS temp dir that a reboot clears; a vanished file can't
  // be embedded, so the track falls back to its own artwork.
  //
  // Resolved through the same per-file cache as the preview, not ahead of it. A cover
  // applied across a multi-selection is one file referenced by every track in it, so
  // the old order asked the filesystem once per TRACK — and this runs inside a load the
  // comment below calls async precisely so the window can paint. Local that is
  // microseconds; for a cover picked off a NAS it is a round trip apiece.
  if (edit.coverPath) {
    const resolved = resolveCover(edit.coverPath, previews)
    if (!resolved) delete edit.coverPath
    else if (!edit.coverUrl) mintPreview(resolved, edit.coverPath)
  }
  // A malformed trim (hand-edited, or an inverted range) would make atrim emit an
  // empty stream at the next conversion — repair it to "no trim" here so every
  // consumer downstream can trust the shape.
  const trim = normalizeTrim(edit.trim)
  if (trim) edit.trim = trim
  else delete edit.trim
  // The dials feed the next conversion's filters directly, so a hand-edited value that
  // is not a known shape reads as "never dialled" and the Settings default applies.
  if (!isNormalizeConfig(edit.normalize)) delete edit.normalize
  // The next release applied reads it field by field, so an unknown shape reads as "no
  // release remembered".
  if (!isAppliedRelease(edit.appliedRelease)) delete edit.appliedRelease
  if (!Array.isArray(edit.programs) || !edit.programs.every((p) => typeof p === 'string'))
    delete edit.programs
  if (
    !Array.isArray(edit.copyPlaylistsFilled) ||
    !edit.copyPlaylistsFilled.every((p) => typeof p === 'string')
  )
    delete edit.copyPlaylistsFilled
  const playlists = sanitizePlaylists(edit.playlists)
  if (playlists) edit.playlists = playlists
  else delete edit.playlists
  const declick = parseDeclick(edit.declick)
  if (declick) edit.declick = declick
  else delete edit.declick
  // Sessions written before the beatgrid feature was removed still carry a
  // beatgrid key; drop it so the stale grid never rides the restore.
  delete (edit as Record<string, unknown>).beatgrid
  return edit
}

function sanitizeRecovered(
  raw: unknown,
  previews: Map<string, ResolvedCover>,
): SessionData['recovered'] {
  if (!isPlainObject(raw)) return undefined
  // One the recorder no longer waits for does not come back, and would be kept for ever.
  const unsettled = new Set(
    createUnsettledLog(unsettledFile(app.getPath('userData')))
      .list()
      .map((r) => r.path.normalize('NFC')),
  )
  const waitedFor = (all: unknown): [string, unknown][] =>
    Object.entries(isPlainObject(all) ? all : {}).filter(([path]) =>
      unsettled.has(path.normalize('NFC')),
    )
  const edits: Record<string, SessionEdit> = {}
  for (const [path, entry] of waitedFor(raw.edits)) {
    const edit = sanitizeEdit(entry, previews)
    if (edit) edits[path] = edit
  }
  const baked = sanitizeBaked(
    raw.baked,
    waitedFor(raw.baked).map(([path]) => path),
  )
  if (!baked && Object.keys(edits).length === 0) return undefined
  return { edits, ...(baked && { baked }) }
}

// Async, and deliberately so: this answers session:get on the main process, which is also
// the thread that paints the window. The existence check below used to be a synchronous
// existsSync per path, so a crate loaded from a network (SMB) volume blocked the main
// process for one stat round trip per track — ~4s measured for 622 paths — with the window
// created but unable to paint, which is the black window at launch. Worse, it was spent
// before the user had answered the reopen prompt at all: work for a decision not yet made.
// The awaits let the event loop (and the paint) run. The network volume answers the stats
// one after another however many are in flight, so sending them all at once saved nothing
// and held every other file read behind them.
async function loadSessionFile(file: string): Promise<SessionData> {
  try {
    const raw = JSON.parse(await readFile(file, 'utf-8')) as {
      paths?: unknown
      edits?: unknown
      view?: unknown
      baked?: unknown
      sides?: unknown
      recovered?: unknown
    }
    if (!Array.isArray(raw.paths)) return { paths: [], edits: {} }
    // Files deleted or unmounted since last quit would come back as broken rows;
    // dropping them here keeps the reopen offer's count honest. Checked at most three at
    // a time through sourceStat, so local reads are not queued behind the network, and
    // never blocks the paint.
    const candidates = raw.paths.filter((p): p is string => typeof p === 'string')
    const present = await Promise.all(
      candidates.map((p) =>
        sourceStat(p).then(
          () => true,
          async (err: NodeJS.ErrnoException) => !(await isMissing(p, err)),
        ),
      ),
    )
    const paths = candidates.filter((_, i) => present[i])
    const edits: Record<string, SessionEdit> = {}
    const previews = new Map<string, ResolvedCover>()
    if (typeof raw.edits === 'object' && raw.edits !== null) {
      for (const path of paths) {
        const edit = sanitizeEdit((raw.edits as Record<string, unknown>)[path], previews)
        if (edit) edits[path] = edit
      }
    }
    const view = typeof raw.view === 'object' && raw.view !== null ? raw.view : undefined
    const baked = sanitizeBaked(raw.baked, paths)
    const sides = sanitizeSides(raw.sides, candidates, paths)
    const recovered = sanitizeRecovered(raw.recovered, previews)
    const coverPreviews = mintedPreviews(previews)
    return {
      paths,
      edits,
      ...(view && { view }),
      ...(baked && { baked }),
      ...(sides && { sides }),
      ...(recovered && { recovered }),
      ...(coverPreviews && { coverPreviews }),
    }
  } catch {
    return { paths: [], edits: {} }
  }
}

export function loadLastSession(): Promise<SessionData> {
  return loadSessionFile(sessionPath())
}

export async function loadPreviousSession(): Promise<SessionData | null> {
  const session = await loadSessionFile(previousSessionPath())
  return session.paths.length > 0 ? session : null
}

let storedPaths: string[] | null = null
let previousKept = false

function readStoredPaths(path: string): string[] {
  try {
    const raw = JSON.parse(readFileSync(path, 'utf-8')) as { paths?: unknown }
    return Array.isArray(raw.paths) ? raw.paths.filter((p) => typeof p === 'string') : []
  } catch {
    return []
  }
}

function keepPreviousSession(path: string, paths: string[]): void {
  if (previousKept) return
  const stored = storedPaths ?? readStoredPaths(path)
  const next = new Set(paths)
  if (stored.length === 0 || (stored.length === next.size && stored.every((p) => next.has(p))))
    return
  previousKept = true
  try {
    copyFileSync(path, previousSessionPath())
  } catch (err) {
    log.warn(`previous session not kept: ${err}`)
  }
}

// Write-then-rename like the settings store: a crash mid-write must never truncate
// the file into unparseable JSON that would silently discard the session.
export function saveLastSession(
  paths: string[],
  edits: Record<string, SessionEdit>,
  view?: unknown,
  baked?: SessionData['baked'],
  sides?: SavedSide[],
  recovered?: SessionData['recovered'],
): void {
  const path = sessionPath()
  const tmp = `${path}.tmp`
  keepPreviousSession(path, paths)
  writeFileSync(tmp, JSON.stringify({ paths, edits, view, baked, sides, recovered }), 'utf-8')
  renameSync(tmp, path)
  storedPaths = paths
}
