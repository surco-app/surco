import { camelotOf } from './camelot'
import { DEFAULT_SEPARATOR, GENRE_WHOLE, splitCsv } from './csv'
import type { DjProgram } from './djProgram'
import { yearFromDate } from './tagFields'
import type { TrackMetadata } from './types'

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

export interface SmartRule {
  field: string
  op: SmartOp
  value: string
  value2?: string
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

export type SmartFieldClass = 'multi' | 'number' | 'key' | 'text'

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

const NUMBER_FIELDS: readonly string[] = ['year', 'originalYear', 'bpm', 'rating', 'energy']

export function smartFieldClass(field: string): SmartFieldClass {
  if (field === 'grouping' || field === 'genre') return 'multi'
  if (NUMBER_FIELDS.includes(field)) return 'number'
  if (field === 'key') return 'key'
  return 'text'
}

const OPS: Record<SmartFieldClass, SmartOp[]> = {
  multi: ['has', 'hasNot', 'contains', 'notContains'],
  text: ['is', 'isNot', 'contains', 'notContains', 'startsWith'],
  number: ['eq', 'gt', 'lt', 'between'],
  key: ['keyIs', 'keyIn'],
}

export function smartOpsFor(cls: SmartFieldClass): SmartOp[] {
  return [...OPS[cls]]
}

export function smartFields(visibleFields: string[]): string[] {
  return visibleFields.filter((f) => !SMART_EXCLUDED_FIELDS.includes(f))
}

const isNumber = (text: string): boolean =>
  text.trim() !== '' && Number.isFinite(Number(text.trim()))

// Which value of a number rule nothing could compare: a word, or a range that ends below its
// start and so matches no track. An empty value is unfinished, not wrong.
export function smartNumberProblem(rule: SmartRule): 'value' | 'value2' | 'reversed' | null {
  if (smartFieldClass(rule.field) !== 'number') return null
  if (rule.value.trim() !== '' && !isNumber(rule.value)) return 'value'
  const end = rule.value2 ?? ''
  if (rule.op !== 'between' || end.trim() === '') return null
  if (!isNumber(end)) return 'value2'
  return isNumber(rule.value) && Number(rule.value) > Number(end) ? 'reversed' : null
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

function matchesKey(rule: SmartRule, raw: string): boolean {
  const have = camelotOf(raw)
  if (have === null) return false
  if (rule.op === 'keyIs') return camelotOf(rule.value) === have
  if (rule.op === 'keyIn') return rule.value.split(',').some((k) => camelotOf(k) === have)
  return false
}

function matchesRule(rule: SmartRule, tags: TrackMetadata, separators: SmartSeparators): boolean {
  // An empty value is an incomplete rule, so it matches nothing, negative ops included.
  if (rule.value.trim() === '') return false
  const raw = rawValue(rule.field, tags)
  switch (smartFieldClass(rule.field)) {
    case 'multi':
      return matchesMulti(rule, raw, separators)
    case 'number':
      return matchesNumber(rule, raw)
    case 'key':
      return matchesKey(rule, raw)
    default:
      return matchesText(rule, raw)
  }
}

export function matchesSmartList(
  list: SmartListRules,
  tags: TrackMetadata,
  separators: SmartSeparators,
): boolean {
  const test = (rule: SmartRule) => matchesRule(rule, tags, separators)
  return list.match === 'all' ? list.rules.every(test) : list.rules.some(test)
}

// The playlists Surco's lists own in one program. Their rules decide what they hold, so they
// are never a target for tracks added by hand, which the next sync would take out again.
// synced: the programs the lists are kept up to date in. What a list left in any other is no
// longer filled by Surco, and is the DJ's own playlist everywhere.
export function smartPlaylistIds(
  lists: readonly SmartList[],
  program: DjProgram,
  synced: readonly DjProgram[],
): Set<string> {
  if (!synced.includes(program)) return new Set()
  return new Set(
    lists.flatMap((list) => {
      const link = list.links[program]
      return link && 'playlistId' in link ? [link.playlistId] : []
    }),
  )
}

// The playlists of one program a transfer to another leaves behind: the ones Surco's lists own
// there, and the one a list left there while its sync was off when the list is alive where the
// transfer goes. Carried, that one would be made again under the list's own name, fixed, beside
// the playlist Surco fills.
export function smartPlaylistIdsLeaving(
  lists: readonly SmartList[],
  from: DjProgram,
  to: DjProgram,
  synced: readonly DjProgram[],
): Set<string> {
  const alive = lists.filter((list) => {
    const there = list.links[to]
    return there !== undefined && ('playlistId' in there || 'opId' in there)
  })
  return new Set([
    ...smartPlaylistIds(lists, from, synced),
    ...(synced.includes(to) ? smartPlaylistIds(alive, from, [from]) : []),
  ])
}
