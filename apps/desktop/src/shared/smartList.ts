import { camelotOf } from './camelot'
import { DEFAULT_SEPARATOR, GENRE_WHOLE, splitCsv } from './csv'
import type { DjProgram } from './djProgram'
import { yearFromDate } from './tagFields'
import type { PlaysByYear, TrackMetadata } from './types'

export type SmartOp =
  | 'is'
  | 'isNot'
  | 'contains'
  | 'notContains'
  | 'startsWith'
  | 'has'
  | 'hasNot'
  | 'eq'
  | 'gt'
  | 'lt'
  | 'between'
  | 'keyIs'
  | 'keyIn'
  | 'inLast'
  | 'notInLast'
  | 'since'
  | 'before'

export interface SmartRule {
  field: string
  op: SmartOp
  value: string
  value2?: string
  // Only on the plays; without it they are those of all time, and with several their sum.
  period?: SmartPeriod | SmartPeriod[]
}

// thisYear and lastYear move with the calendar, a number stays on its year.
export type SmartPeriod = 'thisYear' | 'lastYear' | number

export function isSmartPeriod(value: unknown): value is SmartPeriod {
  if (value === 'thisYear' || value === 'lastYear') return true
  return typeof value === 'number' && Number.isInteger(value) && value >= 1000 && value <= 9999
}

export function isSmartPeriods(value: unknown): value is SmartPeriod | SmartPeriod[] {
  return Array.isArray(value)
    ? value.length > 0 && value.every(isSmartPeriod)
    : isSmartPeriod(value)
}

// The years a rule counts, each once however many of its periods name it.
export function periodYears(period: SmartPeriod | SmartPeriod[], thisYear: number): number[] {
  const yearOf = (p: SmartPeriod): number =>
    p === 'thisYear' ? thisYear : p === 'lastYear' ? thisYear - 1 : p
  return [...new Set([period].flat().map(yearOf))]
}

// A track's plays by year, from a program that dates them, and the year it is today.
export interface DatedPlays {
  byYear: PlaysByYear
  thisYear: number
}

// When the program added a track, left out if it does not say, and what time it is now.
export interface AddedDate {
  at?: number
  now: number
}

export interface SmartListRules {
  match: 'all' | 'any'
  rules: SmartRule[]
}

// parentId and parentPath (the names from the top down to it): where the playlist was last
// put, kept only where a rename or a move of it or of a folder above changes its id.
// refusedName: the name the program refused, not asked for again until the list's name changes.
export type SmartLink =
  | { playlistId: string; parentId?: string; parentPath?: string[]; refusedName?: string }
  | { opId: string }
  | { dropped: true }
  | { refusedName: string }

export interface SmartList extends SmartListRules {
  id: string
  name: string
  // library: the one parentId belongs to; name: that folder's name, for any other library.
  placeIn?: { program: DjProgram; parentId: string; library?: string; name?: string }
  links: Partial<Record<DjProgram, SmartLink>>
}

// null: the program's collection is still being read, so a number would undercount.
export type SmartListCounts = Partial<Record<DjProgram, number | null>>

export type SmartFieldClass = 'multi' | 'number' | 'key' | 'date' | 'duration' | 'format' | 'text'

export interface SmartSeparators {
  grouping: string
  genre: string
}

// Fields the DJ programs cannot filter on, so a smart list on them could not be synced.
export const SMART_EXCLUDED_FIELDS: readonly string[] = [
  'comment',
  'trackNumber',
  'discNumber',
  'trackTotal',
  'discTotal',
  'copyright',
  'encodedBy',
  'isrc',
  'discogsReleaseId',
  'discogsUrl',
]

// How often the program that holds the playlist played the track: its library's, not the file's.
// The '@' keeps it apart from a field of the user's own, whose key can only hold letters, digits
// and '_'.
export const SMART_PLAYS_FIELD = '@plays'

// The day the program that holds the playlist added the track, its library's like the plays.
export const SMART_ADDED_FIELD = '@added'

// How long the track is, as the program that holds the playlist says, and what its file is. The
// sync puts both among the track's own fields (tagsIn in smartListSync.ts).
export const SMART_DURATION_FIELD = '@duration'
export const SMART_FORMAT_FIELD = '@format'

export const SMART_FORMATS: readonly string[] = [
  'MP3',
  'M4A',
  'MP4',
  'AAC',
  'AIFF',
  'WAV',
  'FLAC',
  'OGG',
  'OPUS',
]

const SAME_FORMAT: Record<string, string> = { AIF: 'AIFF', OGA: 'OGG' }

export function smartFormatOf(path: string): string {
  const extension = /\.([^./\\]+)$/.exec(path)?.[1]?.toUpperCase() ?? ''
  return SAME_FORMAT[extension] ?? extension
}

const NUMBER_FIELDS: readonly string[] = [
  'year',
  'originalYear',
  'bpm',
  'rating',
  'energy',
  SMART_PLAYS_FIELD,
]

export function smartFieldClass(field: string): SmartFieldClass {
  if (field === 'grouping' || field === 'genre') return 'multi'
  if (NUMBER_FIELDS.includes(field)) return 'number'
  if (field === 'key') return 'key'
  if (field === SMART_ADDED_FIELD) return 'date'
  if (field === SMART_DURATION_FIELD) return 'duration'
  if (field === SMART_FORMAT_FIELD) return 'format'
  return 'text'
}

const OPS: Record<SmartFieldClass, SmartOp[]> = {
  multi: ['has', 'hasNot', 'contains', 'notContains'],
  text: ['is', 'isNot', 'contains', 'notContains', 'startsWith'],
  number: ['eq', 'gt', 'lt', 'between'],
  key: ['keyIs', 'keyIn'],
  date: ['inLast', 'notInLast', 'since', 'before'],
  duration: ['gt', 'lt', 'between'],
  format: ['is', 'isNot'],
}

export function smartOpsFor(cls: SmartFieldClass): SmartOp[] {
  return [...OPS[cls]]
}

export function smartFields(visibleFields: string[]): string[] {
  return visibleFields.filter((f) => !SMART_EXCLUDED_FIELDS.includes(f))
}

const isNumber = (text: string): boolean =>
  text.trim() !== '' && Number.isFinite(Number(text.trim()))

// The seconds of a length typed as 7, 6:30 or 1:02:00, the first being minutes, or null.
function secondsOf(text: string): number | null {
  const found = /^(?:(\d{1,2}):(?=\d\d:))?(\d{1,3})(?::([0-5]\d))?$/.exec(text.trim())
  if (!found) return null
  const [hours, minutes, seconds] = found.slice(1).map((part) => Number(part ?? 0))
  if (found[1] !== undefined && (minutes > 59 || found[3] === undefined)) return null
  return hours * 3600 + minutes * 60 + seconds
}

export function tidyDuration(text: string): string {
  const total = secondsOf(text)
  if (total === null) return text
  const two = (n: number): string => String(n).padStart(2, '0')
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60
  return `${hours > 0 ? `${hours}:${two(minutes)}` : minutes}:${two(total % 60)}`
}

// Whether the rule counts days back from today rather than from a fixed day.
export const isDaysOp = (op: SmartOp): boolean => op === 'inLast' || op === 'notInLast'

// Local midnight of a day written as 2026-12-01, or null when the calendar has no such day.
function dayStart(text: string): number | null {
  const found = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim())
  if (!found) return null
  const [year, month, date] = found.slice(1).map(Number)
  const day = new Date(year, month - 1, date)
  return day.getMonth() === month - 1 && day.getDate() === date ? day.getTime() : null
}

// Which value of a number or date rule nothing could compare: a word, or a range that ends below its
// start and so matches no track. An empty value is unfinished, not wrong.
export function smartValueProblem(rule: SmartRule): 'value' | 'value2' | 'reversed' | null {
  const cls = smartFieldClass(rule.field)
  if (cls === 'date') {
    const value = rule.value.trim()
    const fits = isDaysOp(rule.op) ? /^\d+$/.test(value) : dayStart(value) !== null
    return value === '' || fits ? null : 'value'
  }
  if (cls !== 'number' && cls !== 'duration') return null
  const read =
    cls === 'duration' ? secondsOf : (text: string) => (isNumber(text) ? Number(text) : null)
  const start = read(rule.value)
  if (rule.value.trim() !== '' && start === null) return 'value'
  const typed = rule.value2 ?? ''
  if (rule.op !== 'between' || typed.trim() === '') return null
  const end = read(typed)
  if (end === null) return 'value2'
  return start !== null && start > end ? 'reversed' : null
}

function rawValue(field: string, tags: TrackMetadata): string {
  const own = (tags as unknown as Record<string, unknown>)[field]
  if (typeof own === 'string') return own
  return tags.custom?.[field] ?? ''
}

function lower(text: string): string {
  return text.trim().toLowerCase()
}

function matchesMulti(rule: SmartRule, raw: string, separators: SmartSeparators): boolean {
  if (rule.op === 'contains' || rule.op === 'notContains') return matchesText(rule, raw)
  const isGenre = rule.field === 'genre'
  const parts = splitCsv(
    raw,
    isGenre ? GENRE_WHOLE : [],
    (isGenre ? separators.genre : separators.grouping) || DEFAULT_SEPARATOR,
  )
  const wanted = lower(rule.value)
  const found = parts.some((p) => lower(p) === wanted)
  return rule.op === 'has' ? found : !found
}

function matchesText(rule: SmartRule, raw: string): boolean {
  const have = lower(raw)
  const wanted = lower(rule.value)
  switch (rule.op) {
    case 'is':
      return have === wanted
    case 'isNot':
      return have !== wanted
    case 'contains':
      return have.includes(wanted)
    case 'notContains':
      return !have.includes(wanted)
    case 'startsWith':
      return have.startsWith(wanted)
    default:
      return false
  }
}

function matchesNumber(rule: SmartRule, raw: string): boolean {
  const have = Number.parseFloat(
    rule.field === 'year' || rule.field === 'originalYear' ? yearFromDate(raw) : raw,
  )
  const a = Number.parseFloat(rule.value)
  if (Number.isNaN(have) || Number.isNaN(a)) return false
  switch (rule.op) {
    case 'eq':
      return have === a
    case 'gt':
      return have > a
    case 'lt':
      return have < a
    case 'between': {
      const b = Number.parseFloat(rule.value2 ?? '')
      return !Number.isNaN(b) && have >= a && have <= b
    }
    default:
      return false
  }
}

// By whole seconds, the ones the list shows.
function matchesDuration(rule: SmartRule, raw: string): boolean | null {
  const have = raw === '' ? Number.NaN : Math.floor(Number(raw))
  if (Number.isNaN(have)) return null
  const from = secondsOf(rule.value)
  if (from === null) return false
  if (rule.op === 'gt') return have > from
  if (rule.op === 'lt') return have < from
  const to = secondsOf(rule.value2 ?? '')
  return rule.op === 'between' && to !== null && have >= from && have <= to
}

function matchesKey(rule: SmartRule, raw: string): boolean {
  const have = camelotOf(raw)
  if (have === null) return false
  if (rule.op === 'keyIs') return camelotOf(rule.value) === have
  if (rule.op === 'keyIn') return rule.value.split(',').some((k) => camelotOf(k) === have)
  return false
}

// Some of its sessions have no readable date, so any year may have held more than it shows.
function hasUndatedPlays(plays: number | undefined, { byYear }: DatedPlays): boolean {
  return plays !== undefined && plays > Object.values(byYear).reduce((sum, n) => sum + n, 0)
}

// A rule cannot judge this track only for want of what the program will never say: the date of
// some of its plays, the one it was added on, or its length. A playlist keeps such a track as it is, and a
// new one is made without it rather than wait.
export function unknownForGood(
  list: SmartListRules,
  plays: number | undefined,
  dated: DatedPlays | undefined,
): boolean {
  return list.rules.every((rule) => {
    if (rule.field === SMART_ADDED_FIELD) return OPS.date.includes(rule.op)
    if (rule.field === SMART_DURATION_FIELD) return true
    if (rule.field !== SMART_PLAYS_FIELD || playsIn(rule.period, plays, dated) !== undefined)
      return true
    return isSmartPeriods(rule.period) && dated !== undefined && hasUndatedPlays(plays, dated)
  })
}

function playsIn(
  period: SmartPeriod | SmartPeriod[] | undefined,
  plays: number | undefined,
  dated: DatedPlays | undefined,
): number | undefined {
  if (period === undefined) return plays
  // A period stored by a later version is one nobody here can count.
  if (!isSmartPeriods(period) || !dated) return undefined
  if (hasUndatedPlays(plays, dated)) return undefined
  const { byYear, thisYear } = dated
  return periodYears(period, thisYear).reduce((sum, year) => sum + (byYear[year] ?? 0), 0)
}

const DAY_MS = 86_400_000

// By calendar days, so nothing leaves a list in the middle of a night. Rounded, since the day
// the clocks change is not 24 hours long.
function matchesAdded(rule: SmartRule, added: AddedDate | undefined): boolean | null {
  if (added?.at === undefined) return null
  const day = new Date(added.at).setHours(0, 0, 0, 0)
  if (isDaysOp(rule.op)) {
    const ago = Math.round((new Date(added.now).setHours(0, 0, 0, 0) - day) / DAY_MS)
    return ago <= Number(rule.value) === (rule.op === 'inLast')
  }
  const from = dayStart(rule.value)
  if (from === null || (rule.op !== 'since' && rule.op !== 'before')) return null
  return day >= from === (rule.op === 'since')
}

// Whether what the list holds changes on its own from one day to the next.
export function movesWithTheDay({ rules }: SmartListRules): boolean {
  return rules.some(
    ({ field, op, period }) =>
      (field === SMART_ADDED_FIELD && isDaysOp(op)) ||
      [period].flat().some((p) => p === 'thisYear' || p === 'lastYear'),
  )
}

function matchesRule(
  rule: SmartRule,
  tags: TrackMetadata,
  separators: SmartSeparators,
  plays: number | undefined,
  dated: DatedPlays | undefined,
  added: AddedDate | undefined,
): boolean | null {
  // An empty value is an incomplete rule, so it matches nothing, negative ops included.
  if (rule.value.trim() === '') return false
  if (rule.field === SMART_PLAYS_FIELD) {
    const count = playsIn(rule.period, plays, dated)
    return count === undefined ? null : matchesNumber(rule, String(count))
  }
  if (rule.field === SMART_ADDED_FIELD) return matchesAdded(rule, added)
  const raw = rawValue(rule.field, tags)
  switch (smartFieldClass(rule.field)) {
    case 'multi':
      return matchesMulti(rule, raw, separators)
    case 'number':
      return matchesNumber(rule, raw)
    case 'key':
      return matchesKey(rule, raw)
    case 'duration':
      return matchesDuration(rule, raw)
    default:
      return matchesText(rule, raw)
  }
}

// null: the plays, the day added or the length decide it and the program could not tell them, so nobody knows. A rule that
// settles the answer without them still does.
export function matchesSmartList(
  list: SmartListRules,
  tags: TrackMetadata,
  separators: SmartSeparators,
  plays?: number,
  dated?: DatedPlays,
  added?: AddedDate,
): boolean | null {
  const answers = list.rules.map((rule) => matchesRule(rule, tags, separators, plays, dated, added))
  const settling = list.match === 'any'
  if (answers.includes(settling)) return settling
  return answers.includes(null) ? null : !settling
}

// The playlists Surco's lists own in one program. Their rules decide what they hold, so they
// are never a target for tracks added by hand, which the next sync would take out again.
export function smartPlaylistIds(lists: readonly SmartList[], program: DjProgram): Set<string> {
  return new Set(
    lists.flatMap((list) => {
      const link = list.links[program]
      return link && 'playlistId' in link ? [link.playlistId] : []
    }),
  )
}
