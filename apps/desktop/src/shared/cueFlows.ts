export type PhraseKind = 'intro' | 'up' | 'down' | 'chorus' | 'outro'
export type FlowOrigin = 'drop' | 'first-beat' | 'last-beat' | PhraseKind
export type FlowDirection = 'back' | 'forward'
export type FlowRepeat = number | 'edge'
export type FlowCondition = 'always' | 'fits' | 'previous' | 'room' | 'clear' | 'first'
export type FlowPlace = 'hot' | 'call' | 'both'
export type FlowColor = { fixed: number } | { each: number[] }
export type FlowSection = PhraseKind

export interface RepeatWhen {
  fits: boolean
  before: number | null
  after: number | null
  sections: FlowSection[]
}

export interface CueRule {
  from: FlowOrigin
  direction: FlowDirection
  bars: number
  repeat: FlowRepeat
  when: FlowCondition
  place: FlowPlace
  color: FlowColor
  gap?: number
  whenEach?: string[]
  // Opt-in, so a rule saved before it places what it always did: no cue after the last beat
  // that sounds, where the program tells it.
  inMusic?: true
  // Opt-in too, for the way out: only the last run of the phrase counts, at its first phrase, and
  // only after the last drop. rekordbox may split one outro into phrases in a row, break it with
  // another and resume it, or call a stretch mid-track an outro.
  lastRun?: true
  // Opt-in for a rule that counts from drops: rekordbox leaves a CALL in the first bar of every
  // track it analyses, and that CALL is no drop to count from.
  pastFirstBar?: true
  // Opt-in for a start rule: a hot cue the track already has at the start is taken as the start
  // cue as it is, colour and letter, instead of being restyled or getting a second one beside it.
  keepsCue?: true
}

// The opt-ins have no control in Settings, so an edit that leaves a rule where one no longer
// fits drops it: the last run is the way out of an outro, the first bar is skipped among drops,
// and the DJ's own start is kept by a hot start cue on the first beat that sounds. Staying in
// the music fits every rule. A rule as shipped comes out unchanged.
export function withOptInsThatFit(rule: CueRule): CueRule {
  const { lastRun, pastFirstBar, keepsCue, ...rest } = rule
  return {
    ...rest,
    ...(lastRun && rule.from === 'outro' ? { lastRun } : {}),
    ...(pastFirstBar && rule.from === 'drop' ? { pastFirstBar } : {}),
    ...(keepsCue && rule.from === 'first-beat' && rule.bars === 0 && rule.place !== 'call'
      ? { keepsCue }
      : {}),
  }
}

export interface ForeignRule {
  at: number
  rule: Record<string, unknown>
}

export interface CueFlow {
  id: string
  name: string
  markPoint: boolean
  rules: CueRule[]
  foreign?: ForeignRule[]
}

export interface FlowPhrase {
  ms: number
  kind: PhraseKind
}

export interface PhraseSection {
  ms: number
  label: string
  kind: PhraseKind
}

export const MY_FLOW_ID = 'mine'
export const MANUAL_CUE_FLOW = 'manual'
export const RULE_BARS = [0, 1, 2, 4, 8, 12, 16, 24, 32, 48, 64, 96, 128]
export const MAX_RULE_REPEAT = 16
export const FLOW_ORIGINS: FlowOrigin[] = [
  'drop',
  'first-beat',
  'last-beat',
  'intro',
  'up',
  'down',
  'chorus',
  'outro',
]
export const FLOW_CONDITIONS: FlowCondition[] = [
  'always',
  'fits',
  'previous',
  'room',
  'clear',
  'first',
]
export const FLOW_SECTIONS: FlowSection[] = ['intro', 'up', 'down', 'chorus', 'outro']
export const NEAR_BARS = RULE_BARS.filter((b) => b > 0)
export const ROOM_GAP = 8
export const FLOW_PLACES: FlowPlace[] = ['hot', 'call', 'both']
const DIRECTIONS: FlowDirection[] = ['back', 'forward']

export const MY_FLOW: CueFlow = {
  id: MY_FLOW_ID,
  name: '',
  markPoint: true,
  rules: [
    {
      from: 'drop',
      direction: 'back',
      bars: 16,
      repeat: 3,
      when: 'fits',
      place: 'both',
      color: { each: [1, 22, 42] },
    },
    {
      from: 'first-beat',
      direction: 'back',
      bars: 0,
      repeat: 1,
      when: 'first',
      place: 'both',
      color: { fixed: 32 },
    },
  ],
}

export const ONE_AT_32: CueFlow = {
  id: 'one-at-32',
  name: '',
  markPoint: true,
  rules: [
    {
      from: 'drop',
      direction: 'back',
      bars: 32,
      repeat: 1,
      when: 'fits',
      place: 'hot',
      color: { fixed: 22 },
    },
  ],
}

export const MIX_IN: CueFlow = {
  id: 'mix-in',
  name: '',
  markPoint: true,
  rules: [
    {
      from: 'drop',
      direction: 'back',
      bars: 16,
      repeat: 1,
      when: 'fits',
      place: 'hot',
      color: { fixed: 22 },
    },
  ],
}

export const MIX_IN_32: CueFlow = {
  ...MIX_IN,
  id: 'mix-in-32',
  rules: [{ ...MIX_IN.rules[0], bars: 8 }],
}

// The countdown the web guide teaches by hand, shipped so a new install has one flow that
// repeats and colours each repetition: blue 16 bars before the point, green at 32, red at 48.
export const MIX_IN_3X64: CueFlow = {
  id: 'mix-in-3x64',
  name: '',
  markPoint: true,
  rules: [
    {
      from: 'drop',
      direction: 'back',
      bars: 16,
      repeat: 3,
      when: 'fits',
      place: 'both',
      color: { each: [1, 22, 42] },
    },
  ],
}

export const CALLS_ONLY: CueFlow = { id: 'calls-only', name: '', markPoint: true, rules: [] }

// The same as the retired Solo CALL under a new id, so the migration that drops an untouched
// Solo CALL never takes this one away. The DJ who keeps the hot cues free marks drops only.
export const DROPS_ONLY: CueFlow = { id: 'solo-drops', name: '', markPoint: true, rules: [] }

// The way out: a red hot cue where rekordbox says the outro starts. Only rekordbox analyses
// phrases: on a track without them the rule finds no outro and places nothing, with nothing to
// say it failed. A hot cue and not a CALL, since Surco reads a lone CALL as a drop and another
// flow would count a mix-in cue back from it. Shared by every flow that mixes out there.
const OUTRO_CUE: CueRule = {
  from: 'outro',
  direction: 'back',
  bars: 0,
  repeat: 1,
  when: 'always',
  place: 'hot',
  color: { fixed: 42 },
  inMusic: true,
  lastRun: true,
}

export const REKORDBOX_PHRASES: CueFlow = {
  id: 'frases-rekordbox',
  name: '',
  markPoint: true,
  rules: [OUTRO_CUE],
}

export const AFTER_THE_DROP: CueFlow = {
  id: 'despues-del-drop',
  name: '',
  markPoint: true,
  rules: [
    {
      from: 'drop',
      direction: 'forward',
      bars: 16,
      repeat: 1,
      when: 'fits',
      place: 'hot',
      color: { fixed: 35 },
      inMusic: true,
      pastFirstBar: true,
    },
  ],
}

// The start cue reads where the sound starts, so it never loads the deck on silence. It is
// asked for always, not only when no countdown reaches before the first drop as Mi flujo's.
const START_CUE: CueRule = {
  from: 'first-beat',
  direction: 'back',
  bars: 0,
  repeat: 1,
  when: 'always',
  place: 'hot',
  color: { fixed: 32 },
  inMusic: true,
  keepsCue: true,
}

export const START_AND_DROP: CueFlow = {
  id: 'entrada-y-drop',
  name: '',
  markPoint: true,
  rules: [START_CUE, { ...structuredClone(MIX_IN.rules[0]), inMusic: true, pastFirstBar: true }],
}

export const START_AND_END: CueFlow = {
  id: 'entrada-y-salida',
  name: '',
  markPoint: true,
  rules: [...structuredClone(START_AND_DROP.rules), OUTRO_CUE],
}

// The flow a choice that is gone falls back to: every install before Entrada y drop shipped ran
// Mix in 64 there, so an existing install keeps marking the same cues.
export const DEFAULT_CUE_FLOW_ID = MIX_IN.id
export const NEW_INSTALL_CUE_FLOW_ID = START_AND_DROP.id
export const BUNDLED_FLOWS: CueFlow[] = [
  DROPS_ONLY,
  REKORDBOX_PHRASES,
  MIX_IN_32,
  MIX_IN,
  AFTER_THE_DROP,
  START_AND_DROP,
  START_AND_END,
  MIX_IN_3X64,
]
const LEGACY_FLOWS: CueFlow[] = [MY_FLOW, ONE_AT_32]

const HIGH_MOOD: Record<number, PhraseKind> = {
  1: 'intro',
  2: 'up',
  3: 'down',
  5: 'chorus',
  6: 'outro',
}
const OTHER_MOOD: Record<number, PhraseKind> = { 1: 'intro', 8: 'down', 9: 'chorus', 10: 'outro' }

const HIGH_LABEL: Record<number, string> = {
  1: 'Intro',
  2: 'Up',
  3: 'Down',
  5: 'Chorus',
  6: 'Outro',
}
const MID_LABEL: Record<number, string> = {
  1: 'Intro',
  2: 'Verse 1',
  3: 'Verse 2',
  4: 'Verse 3',
  5: 'Verse 4',
  6: 'Verse 5',
  7: 'Verse 6',
  8: 'Bridge',
  9: 'Chorus',
  10: 'Outro',
}
const LOW_LABEL: Record<number, string> = {
  ...MID_LABEL,
  3: 'Verse 1',
  4: 'Verse 1',
  5: 'Verse 2',
  6: 'Verse 2',
  7: 'Verse 2',
}

export function phraseLabelOf(mood: number, kind: number): string | null {
  const labels = mood === 1 ? HIGH_LABEL : mood === 2 ? MID_LABEL : LOW_LABEL
  return labels[kind] ?? null
}

export function phraseKindOf(mood: number, kind: number): PhraseKind | null {
  if (mood === 1) return HIGH_MOOD[kind] ?? null
  if (kind >= 2 && kind <= 7) return 'up'
  return OTHER_MOOD[kind] ?? null
}

const isColorIndex = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 62

function colorOf(value: unknown): FlowColor | null {
  if (!value || typeof value !== 'object') return null
  const c = value as { fixed?: unknown; each?: unknown }
  if (isColorIndex(c.fixed)) return { fixed: c.fixed }
  if (Array.isArray(c.each) && c.each.length > 0 && c.each.every(isColorIndex))
    return { each: [...c.each] }
  return null
}

function repeatOf(value: unknown): FlowRepeat | null {
  if (value === 'edge') return 'edge'
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_RULE_REPEAT
    ? value
    : null
}

function gapOf(value: unknown): number | null {
  if (value === undefined) return ROOM_GAP
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 128
    ? value
    : null
}

const isWordList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((w) => typeof w === 'string')

const NO_WHEN: RepeatWhen = { fits: false, before: null, after: null, sections: [] }
const SHARED_MARK = 'all:'
const LONE_SECTIONS: FlowSection[] = ['up', 'down', 'chorus']
const WHEN_PARTS = ['fits', 'before', 'after', 'in'] as const

const nearBarsOf = (text: string): number | null => {
  const bars = Number(text)
  return NEAR_BARS.includes(bars) && String(bars) === text ? bars : null
}

function sectionsOf(text: string): FlowSection[] | null {
  const sections = text.split('|') as FlowSection[]
  const known = sections.every((s) => FLOW_SECTIONS.includes(s))
  return known && new Set(sections).size === sections.length
    ? FLOW_SECTIONS.filter((s) => sections.includes(s))
    : null
}

export function parseRepeatWhen(word: string): RepeatWhen | null {
  if (word === 'rule') return NO_WHEN
  if (LONE_SECTIONS.includes(word as FlowSection))
    return { ...NO_WHEN, sections: [word as FlowSection] }
  const when = { ...NO_WHEN }
  let reached = -1
  for (const part of word.split('+')) {
    const [name, value] = part.split(/:(.*)/s)
    const at = WHEN_PARTS.indexOf(name as (typeof WHEN_PARTS)[number])
    if (at <= reached || (name === 'fits') !== (value === undefined)) return null
    reached = at
    if (name === 'fits') when.fits = true
    else if (name === 'in') {
      const sections = sectionsOf(value)
      if (sections === null) return null
      when.sections = sections
    } else {
      const bars = nearBarsOf(value)
      if (bars === null) return null
      when[name as 'before' | 'after'] = bars
    }
  }
  return when
}

export function formatRepeatWhen(when: RepeatWhen): string {
  const sections = FLOW_SECTIONS.filter((s) => when.sections.includes(s))
  const parts = [
    ...(when.fits ? ['fits'] : []),
    ...(when.before === null ? [] : [`before:${when.before}`]),
    ...(when.after === null ? [] : [`after:${when.after}`]),
  ]
  if (parts.length === 0 && sections.length === 1 && LONE_SECTIONS.includes(sections[0]))
    return sections[0]
  if (sections.length > 0) parts.push(`in:${sections.join('|')}`)
  return parts.length === 0 ? 'rule' : parts.join('+')
}

const readWhen = (word: string): RepeatWhen | null =>
  parseRepeatWhen(word.startsWith(SHARED_MARK) ? word.slice(SHARED_MARK.length) : word)

const hasNewerWord = (value: unknown): boolean =>
  isWordList(value) && value.some((w) => readWhen(w) === null)

const sharesWhen = (rule: Pick<CueRule, 'bars' | 'color'>): boolean =>
  rule.bars === 0 || 'fixed' in rule.color

function whenEachOf(value: unknown, rule: Pick<CueRule, 'bars' | 'repeat' | 'color'>): string[] {
  if (!isWordList(value)) return []
  const words = value.map((w) => formatRepeatWhen(readWhen(w) ?? NO_WHEN))
  if (sharesWhen(rule)) return !words[0] || words[0] === 'rule' ? [] : [SHARED_MARK + words[0]]
  const each = words.slice(0, rule.repeat === 'edge' ? MAX_RULE_REPEAT : rule.repeat)
  while (each[each.length - 1] === 'rule') each.pop()
  return each
}

export function fitWhenEach(rule: CueRule, words: string[] = rule.whenEach ?? []): CueRule {
  const { whenEach: _, ...rest } = rule
  const each = whenEachOf(words, rule)
  return each.length === 0 ? rest : { ...rest, whenEach: each }
}

export function colorAt(color: FlowColor, slot: number): number {
  if ('fixed' in color) return color.fixed
  return color.each[slot] ?? color.each[color.each.length - 1] ?? 1
}

export function slotCount(rule: Pick<CueRule, 'repeat' | 'color'>): number {
  if ('fixed' in rule.color) return 1
  return rule.repeat === 'edge' ? 3 : Math.min(rule.repeat, MAX_RULE_REPEAT, 8)
}

export function repeatWhenOf(rule: CueRule, repetition: number): RepeatWhen {
  const word = rule.whenEach?.[sharesWhen(rule) ? 0 : repetition - 1]
  return (word === undefined ? null : readWhen(word)) ?? NO_WHEN
}

export function withRepeatWhen(rule: CueRule, slot: number, when: RepeatWhen): CueRule {
  const words = Array.from(
    { length: Math.max(slot + 1, rule.whenEach?.length ?? 0) },
    (_, i) => rule.whenEach?.[i] ?? 'rule',
  )
  words[sharesWhen(rule) ? 0 : slot] = formatRepeatWhen(when)
  return fitWhenEach(rule, words)
}

function ruleOf(value: unknown): CueRule | null {
  if (!value || typeof value !== 'object') return null
  const r = value as Record<string, unknown>
  const color = colorOf(r.color)
  const repeat = repeatOf(r.repeat)
  const gap = r.when === 'room' ? gapOf(r.gap) : undefined
  const bars = r.bars
  if (
    !FLOW_ORIGINS.includes(r.from as FlowOrigin) ||
    !DIRECTIONS.includes(r.direction as FlowDirection) ||
    !FLOW_CONDITIONS.includes(r.when as FlowCondition) ||
    !FLOW_PLACES.includes(r.place as FlowPlace) ||
    typeof bars !== 'number' ||
    !Number.isInteger(bars) ||
    bars < 0 ||
    bars > 128 ||
    color === null ||
    repeat === null ||
    gap === null ||
    hasNewerWord(r.whenEach)
  )
    return null
  const whenEach = whenEachOf(r.whenEach, { bars, repeat, color })
  return {
    from: r.from as FlowOrigin,
    direction: r.direction as FlowDirection,
    bars,
    repeat,
    when: r.when as FlowCondition,
    place: r.place as FlowPlace,
    color,
    ...(gap === undefined ? {} : { gap }),
    ...(whenEach.length === 0 ? {} : { whenEach }),
    ...(r.inMusic === true ? { inMusic: true as const } : {}),
    ...(r.lastRun === true ? { lastRun: true as const } : {}),
    ...(r.pastFirstBar === true ? { pastFirstBar: true as const } : {}),
    ...(r.keepsCue === true ? { keepsCue: true as const } : {}),
  }
}

const WORDS: [string, readonly string[]][] = [
  ['from', FLOW_ORIGINS],
  ['direction', DIRECTIONS],
  ['when', FLOW_CONDITIONS],
  ['place', FLOW_PLACES],
]

function isForeign(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false
  const r = value as Record<string, unknown>
  const unknown = WORDS.filter(
    ([key, known]) => typeof r[key] === 'string' && r[key] !== '' && !known.includes(r[key]),
  )
  if (unknown.length === 0 && !hasNewerWord(r.whenEach)) return false
  const stand = Object.fromEntries(unknown.map(([key, known]) => [key, known[0]]))
  return ruleOf({ ...r, ...stand, gap: undefined, whenEach: undefined }) !== null
}

function storedRules(f: Record<string, unknown>): unknown[] {
  const all = [...(f.rules as unknown[])]
  const aside = Array.isArray(f.foreign) ? f.foreign : []
  const placed = aside
    .filter((x): x is ForeignRule => !!x && typeof x === 'object' && Number.isInteger(x.at))
    .sort((a, b) => a.at - b.at)
  for (const x of placed) all.splice(Math.max(0, Math.min(x.at, all.length)), 0, x.rule)
  return all
}

function rulesOf(f: Record<string, unknown>): Pick<CueFlow, 'rules' | 'foreign'> {
  const rules: CueRule[] = []
  const foreign: ForeignRule[] = []
  for (const raw of storedRules(f)) {
    const rule = ruleOf(raw)
    if (rule) rules.push(rule)
    else if (isForeign(raw)) foreign.push({ at: rules.length + foreign.length, rule: raw })
  }
  return foreign.length > 0 ? { rules, foreign } : { rules }
}

export type SharedFlow = Omit<CueFlow, 'id'>

// Keys sorted, so the same rules rebuilt by an edit in another key order give the same key.
const sortedKeys = (_: string, value: unknown): unknown =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : value

const rulesKey = (flow: SharedFlow): string =>
  JSON.stringify(
    { markPoint: flow.markPoint, rules: flow.rules, foreign: flow.foreign },
    sortedKeys,
  )

export const sameFlowRules = (a: SharedFlow, b: SharedFlow): boolean => rulesKey(a) === rulesKey(b)

export function normalizeFlowBody(raw: Record<string, unknown>): SharedFlow {
  return {
    name: typeof raw.name === 'string' ? raw.name : '',
    markPoint: typeof raw.markPoint === 'boolean' ? raw.markPoint : true,
    ...rulesOf(raw),
  }
}

export function normalizeCueFlows(value: unknown): CueFlow[] {
  if (!Array.isArray(value)) return structuredClone(BUNDLED_FLOWS)
  const seen = new Set<string>()
  const flows: CueFlow[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const f = item as Record<string, unknown>
    if (
      typeof f.id !== 'string' ||
      f.id === '' ||
      f.id === MANUAL_CUE_FLOW ||
      seen.has(f.id) ||
      !Array.isArray(f.rules)
    )
      continue
    seen.add(f.id)
    flows.push({ id: f.id, ...normalizeFlowBody(f) })
  }
  const bundled = BUNDLED_FLOWS.map((b) => {
    const stored = flows.find((f) => f.id === b.id)
    return !stored || sameFlow(withoutOptIns(stored), withoutOptIns(b))
      ? structuredClone(b)
      : stored
  })
  return [...bundled, ...flows.filter((f) => !BUNDLED_FLOWS.some((b) => b.id === f.id))]
}

const sameFlow = (a: CueFlow, b: CueFlow): boolean => JSON.stringify(a) === JSON.stringify(b)

// An older Surco sharing the synced folder writes a shipped flow back without the fields it does
// not know. Equal to the shipped one but for them, it is the shipped one, fields included; a flow
// the DJ edited differs in something else and stays as stored.
const withoutOptIns = (f: CueFlow): CueFlow => ({
  ...f,
  rules: f.rules.map(({ inMusic, lastRun, pastFirstBar, keepsCue, ...r }) => r),
})

const MIX_IN_AT_64: CueFlow = { ...MIX_IN, rules: [{ ...MIX_IN.rules[0], bars: 64 }] }

export function fixShippedMixIn(flows: CueFlow[]): CueFlow[] {
  return flows.map((f) =>
    f.id === MIX_IN.id && sameFlow(f, MIX_IN_AT_64) ? structuredClone(MIX_IN) : f,
  )
}

export function migrateBundledFlow(
  flows: CueFlow[],
  active: string,
): { flows: CueFlow[]; active: string } {
  const retired = [ONE_AT_32, CALLS_ONLY]
  const untouched = (f: CueFlow): boolean => retired.some((r) => f.id === r.id && sameFlow(f, r))
  const kept = flows.filter((f) => !untouched(f))
  const stranded = active === CALLS_ONLY.id && !kept.some((f) => f.id === active)
  const gone = flows.filter(untouched).map((f) => f.id)
  return {
    flows: kept,
    active: gone.includes(active) || stranded ? MIX_IN.id : active,
  }
}

export function keepLegacyFlow(flows: CueFlow[], active: string): CueFlow[] {
  const legacy = LEGACY_FLOWS.find((f) => f.id === active)
  if (!legacy || flows.some((f) => f.id === active)) return flows
  return [...flows, structuredClone(legacy)]
}

export function activeCueFlow(settings: { cueFlows?: CueFlow[]; activeCueFlow?: string }): CueFlow {
  const flows = settings.cueFlows ?? normalizeCueFlows(undefined)
  const fresh = settings.activeCueFlow === undefined && flows.every((f) => isBundledFlow(f.id))
  const fallback = fresh ? START_AND_DROP : MIX_IN
  return (
    flows.find((f) => f.id === settings.activeCueFlow) ??
    flows.find((f) => f.id === MY_FLOW_ID) ??
    flows.find((f) => f.id === fallback.id) ??
    structuredClone(fallback)
  )
}

export function isBundledFlow(id: string): boolean {
  return BUNDLED_FLOWS.some((b) => b.id === id)
}

export function restoreDefaultFlow(flows: CueFlow[], id = DEFAULT_CUE_FLOW_ID): CueFlow[] {
  const shipped = BUNDLED_FLOWS.find((b) => b.id === id)
  return flows.map((f) => (shipped && f.id === id ? structuredClone(shipped) : f))
}

export function followsPoint(flow: CueFlow): boolean {
  return flow.markPoint || flow.rules.some((r) => r.from === 'drop' || r.when === 'first')
}
