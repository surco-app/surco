import type { CollectionTrack } from '../../../shared/types'
import { foldText } from './normalizeText'
import type { TracklistLine } from './tracklistParse'

export type MatchLevel = 'found' | 'doubtful' | 'similar' | 'absent'

export interface TracklistMatch {
  line: TracklistLine
  level: MatchLevel
  candidates: CollectionTrack[]
}

const NOBODY = new Set([
  'various artists',
  'va',
  'unknown',
  'unknown artist',
  'varios artistas',
  'artistes divers',
  'artisti vari',
  'verschiedene interpreten',
  'desconocido',
  'artista desconocido',
  'artistes diversos',
  'desconegut',
  'artiste inconnu',
  'inconnu',
  'artista sconosciuto',
  'sconosciuto',
  'unbekannt',
  'unbekannter kunstler',
  'artistas variados',
  'desconhecido',
])
const ARTIST_WORDS = /\b(feat\.?|ft\.?|presents|pres\.?|vs\.?|meets)\b/gi
const ARTIST_CUTS = /,|&| and | x |\//
const ARTICLES = new Set(['a', 'the', 'el', 'la', 'los', 'las'])
const DICE_MIN = 0.6
const TYPO_SHARE = 0.2
const ARTIST_TYPO_MIN = 6

function fold(text: string): string {
  return foldText(text.replace(/[’‘`´']/g, ''))
}

export function splitArtists(text: string): string[] {
  return text
    .toLowerCase()
    .replace(ARTIST_WORDS, ',')
    .split(ARTIST_CUTS)
    .map((part) => fold(part))
    .filter((part) => part && !NOBODY.has(part))
}

export function baseTitle(title: string): string {
  return fold(title.replace(/\s*[([][^)\]]*[)\]]/g, '').replace(/-\d+$/, ''))
}

interface Artist {
  name: string
  word: string
  plural: string
  compact: string
}

function artistsOf(text: string): Artist[] {
  return splitArtists(text).map((name) => ({
    name,
    word: ` ${name} `,
    plural: ` ${name}s `,
    compact: name.replace(/ /g, ''),
  }))
}

function startsWord(whole: Artist, part: Artist): boolean {
  return whole.word.includes(part.word) || whole.word.includes(part.plural)
}

function sameArtist(x: Artist, y: Artist): boolean {
  if (startsWord(x, y) || startsWord(y, x)) return true
  const a = x.compact
  const b = y.compact
  return a === b || (Math.min(a.length, b.length) >= ARTIST_TYPO_MIN && levenshtein(a, b) <= 1)
}

function overlap(a: Artist[], b: Artist[]): boolean {
  return a.some((x) => b.some((y) => sameArtist(x, y)))
}

function tokens(base: string): Set<string> {
  return new Set(base.split(' ').filter((w) => w && !ARTICLES.has(w)))
}

function mixTokens(title: string): Set<string> {
  const inside = [...title.matchAll(/[([]([^)\]]*)[)\]]/g)].map((m) => m[1]).join(' ')
  return tokens(fold(inside))
}

function mixScore(line: Set<string>, candidate: Set<string>): number {
  if (!line.size) return candidate.size ? 0 : 1
  return dice(line, candidate)
}

function dice(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0
  let shared = 0
  for (const w of a) if (b.has(w)) shared++
  return (2 * shared) / (a.size + b.size)
}

function levenshtein(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++)
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return prev[b.length]
}

function typo(a: string, b: string): boolean {
  const budget = Math.max(1, Math.floor(TYPO_SHARE * Math.max(a.length, b.length)))
  return levenshtein(a, b) <= budget
}

interface Indexed {
  track: CollectionTrack
  full: string
  base: string
  words: Set<string>
  mix: Set<string>
  artists: Artist[]
}

function index(collection: CollectionTrack[]): Indexed[] {
  return collection.map((track) => {
    const base = baseTitle(track.title)
    return {
      track,
      full: fold(track.title),
      base,
      words: tokens(base),
      mix: mixTokens(track.title),
      artists: artistsOf(track.artist),
    }
  })
}

function matchLine(
  line: TracklistLine,
  indexed: Indexed[],
  byBase: Map<string, Indexed[]>,
): TracklistMatch {
  const full = fold(line.title)
  const base = baseTitle(line.title)
  const words = tokens(base)
  const artists = artistsOf(line.artist)
  const named = artists.length > 0
  if (!base) return { line, level: 'absent', candidates: [] }
  const mix = mixTokens(line.title)
  const rank = (c: Indexed): number => (c.full === full ? 2 : 1 + dice(words, c.words))
  const sorted = (list: Indexed[]): CollectionTrack[] =>
    list
      .map((c, i) => ({ c, i }))
      .sort(
        (x, y) =>
          rank(y.c) - rank(x.c) || mixScore(mix, y.c.mix) - mixScore(mix, x.c.mix) || x.i - y.i,
      )
      .map(({ c }) => c.track)

  const byArtist = named ? indexed.filter((c) => overlap(artists, c.artists)) : []
  const exact = byArtist.filter((c) => c.full === full)
  if (exact.length === 1 && !line.suggested)
    return { line, level: 'found', candidates: [exact[0].track] }
  const bracketed = [...line.title.matchAll(/[([]([^)\]]*)[)\]]/g)].map((m) => fold(m[1]))
  const doubtful = byArtist.filter(
    (c) =>
      c.full === full ||
      c.base === base ||
      bracketed.includes(c.base) ||
      dice(words, c.words) >= DICE_MIN ||
      typo(base, c.base),
  )
  if (doubtful.length) return { line, level: 'doubtful', candidates: sorted(doubtful) }

  const similar = byBase.get(base) ?? []
  if (similar.length) return { line, level: 'similar', candidates: sorted(similar) }
  if (!named) {
    const ofArtist = indexed.filter((c) => c.artists.some((a) => a.name === full))
    if (ofArtist.length === 1) return { line, level: 'similar', candidates: [ofArtist[0].track] }
    const joined = indexed.filter((c) => c.artists.some((a) => `${a.name} ${c.base}` === full))
    if (joined.length) return { line, level: 'similar', candidates: sorted(joined) }
  }
  return { line, level: 'absent', candidates: [] }
}

export function matchTracklist(
  lines: TracklistLine[],
  collection: CollectionTrack[],
): TracklistMatch[] {
  const indexed = index(collection).filter((c) => c.base)
  const byBase = new Map<string, Indexed[]>()
  for (const c of indexed) {
    const same = byBase.get(c.base)
    if (same) same.push(c)
    else byBase.set(c.base, [c])
  }
  return lines.map((line) => matchLine(line, indexed, byBase))
}

export interface ReviewRow {
  match: TracklistMatch
  picked: number
  included: boolean
}

// A found or doubtful line goes in by default. A set can play a track twice, so a later line
// naming the same track goes in again; a different line landing on a track already taken
// (another mix of it, which the collection lacks) starts out, or the playlist would repeat a
// track the set never does. The user can still tick it. Two lines on one track name the same
// one when their whole titles, mix included, read the same: each already shares an artist
// with the track, and a set may credit it to one artist here and to another there.
// The found lines take their tracks first, wherever they sit: a doubtful line above the one
// that names the track would otherwise keep the tick and leave the sure line out.
// In a program whose playlists hold a track once (`repeats` false) no later line goes in
// again, same title or not: its writer would skip the row.
export function reviewRows(matches: TracklistMatch[], repeats = true): ReviewRow[] {
  const takenAs = new Map<string, string>()
  const included = matches.map(() => false)
  for (const level of ['found', 'doubtful'] as const) {
    matches.forEach((match, i) => {
      const track = match.candidates[0]
      if (match.level !== level || !track) return
      const title = fold(match.line.title)
      const first = takenAs.get(track.contentId)
      included[i] = first === undefined || (repeats && first === title)
      if (first === undefined) takenAs.set(track.contentId, title)
    })
  }
  return matches.map((match, i) => ({ match, picked: 0, included: included[i] }))
}

// A hand pick goes on top of what was offered instead of replacing it, so a wrong pick is
// one radio away from undone. Only a line with nothing offered changes level: the others
// stay where they were, or the filter the user is looking through would drop the row.
export function pickTrack(row: ReviewRow, track: CollectionTrack): ReviewRow {
  const { match } = row
  return {
    match: {
      ...match,
      level: match.level === 'absent' ? 'found' : match.level,
      candidates: [track, ...match.candidates.filter((c) => c.contentId !== track.contentId)],
    },
    picked: 0,
    included: true,
  }
}

const SEARCH_LIMIT = 8

export function searchQuery(line: TracklistLine): string {
  const artists = line.artist
    .replace(ARTIST_WORDS, ',')
    .split(new RegExp(ARTIST_CUTS.source, 'i'))
    .map((part) => part.replace(/^[\s.]+|[\s.]+$/g, ''))
    .filter((part) => part && !NOBODY.has(fold(part)))
  const title = line.title.replace(/\s*[([][^)\]]*[)\]]/g, '').trim()
  return [...artists, title].filter(Boolean).join(' ')
}

// fold() keeps only a-z and 0-9, which suits the match keys but would make a Japanese or
// Cyrillic name unsearchable, so the search keeps every letter of every script.
function searchWords(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[’‘`´']/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
}

export interface SearchEntry {
  track: CollectionTrack
  words: string[]
}

export function searchIndex(collection: CollectionTrack[]): SearchEntry[] {
  return collection.map((track) => ({
    track,
    words: searchWords(`${track.artist} ${track.title}`),
  }))
}

export function searchCollection(query: string, index: SearchEntry[]): CollectionTrack[] {
  const words = searchWords(query)
  if (!words.length) return []
  const found: CollectionTrack[] = []
  for (const entry of index) {
    if (words.every((w) => entry.words.some((o) => o.startsWith(w)))) found.push(entry.track)
    if (found.length === SEARCH_LIMIT) break
  }
  return found
}

// A set can play a track twice and most DJ programs hold it twice in a playlist, so two
// rows on the same track both go in. Where a playlist holds a track once (`repeats` false)
// it goes in once, so what is counted and sent is what the program will write.
export function chosenTracks(rows: ReviewRow[], repeats = true): CollectionTrack[] {
  const taken = new Set<string>()
  return rows.flatMap((row) => {
    const track = row.included ? row.match.candidates[row.picked] : undefined
    if (!track || (!repeats && taken.has(track.contentId))) return []
    taken.add(track.contentId)
    return [track]
  })
}

// Where a playlist holds a track once, the rows whose track another row adds: the first
// included row on a track keeps it, as chosenTracks sends it. Such a row cannot be ticked,
// since its tick would promise a row the program never writes; it can again once the row
// that keeps the track is unticked.
export function rowsTakenElsewhere(rows: ReviewRow[]): boolean[] {
  const keeper = new Map<string, number>()
  const trackOf = (row: ReviewRow): CollectionTrack | undefined => row.match.candidates[row.picked]
  rows.forEach((row, i) => {
    const track = trackOf(row)
    if (row.included && track && !keeper.has(track.contentId)) keeper.set(track.contentId, i)
  })
  return rows.map((row, i) => {
    const track = trackOf(row)
    const kept = track ? keeper.get(track.contentId) : undefined
    return kept !== undefined && kept !== i
  })
}

export function absentLines(matches: TracklistMatch[]): string {
  return matches
    .filter((match) => match.level === 'absent')
    .map((match) => match.line.raw)
    .join('\n')
}
