import { Loader2, X } from 'lucide-react'
import type React from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DJ_PROGRAMS } from '../../../shared/djProgram'
import {
  isDaysOp,
  isSmartPeriod,
  periodYears,
  SMART_ADDED_FIELD,
  SMART_DURATION_FIELD,
  SMART_FORMAT_FIELD,
  SMART_FORMATS,
  SMART_PLAYS_FIELD,
  type SmartList,
  type SmartListCounts,
  type SmartListRules,
  type SmartOp,
  type SmartPeriod,
  type SmartRule,
  smartFieldClass,
  smartFields,
  smartOpsFor,
  smartValueProblem,
  tidyDuration,
} from '../../../shared/smartList'
import type { CustomField } from '../../../shared/types'
import { useDebouncedValue } from '../hooks/useDebouncedValue'
import { useLatest } from '../hooks/useLatest'
import { PRIMARY_BUTTON } from '../lib/buttons'
import { labeledFields } from '../lib/fields'
import { WIDEST_SPAN, yearSpan } from '../lib/playsYear'
import { WINDOW_SCROLL } from '../lib/windowScroll'
import { DIALOG_CHROME } from './ConfirmDialog'
import { ModalCloseButton, ModalHeader } from './ModalHeader'
import { ModalShell } from './ModalShell'
import { SegmentedControl } from './SegmentedControl'
import { Select, type SelectOption } from './Select'
import { LIBRARY_ICON } from './SourceIcons'

export interface SmartListModalProps {
  initial?: SmartList
  counts: SmartListCounts
  visibleFields: string[]
  customFields: readonly CustomField[]
  // Whether a program the lists are synced to dates its plays, so a rule can ask for a period.
  datedPlays: boolean
  playYears: readonly number[]
  // Whether a program the lists are synced to would refuse a playlist of this name.
  nameRefused(name: string): boolean
  // Whether a playlist where the list's goes has the name already, in a program that refuses a
  // second one there.
  nameTaken(name: string): Promise<boolean>
  onPreview(rules: SmartListRules): void
  onIncomplete(): void
  // Rejects when main could not save: the dialog stays open with what was typed.
  onSave(list: { name: string } & SmartListRules): void | Promise<void>
  onClose(): void
}

// hadPeriod: the control stays on a rule saved with a period, or going back to all time where
// no program dates the plays would take away the way to return.
type Row = { id: number; rule: SmartRule; hadPeriod: boolean }

const PREVIEW_WAIT_MS = 300

// What the programs' own lists of recent tracks take.
const RECENT_DAYS = '30'

const MATCHES = ['all', 'any'] as const

const ALL_OPS = [
  ...new Set(
    (['multi', 'text', 'number', 'key', 'date', 'duration', 'format'] as const).flatMap(
      smartOpsFor,
    ),
  ),
]

const FIELD =
  'rounded-md border bg-[var(--color-field)] px-2.5 outline-none focus:border-[var(--color-accent)]'
const NAME_INPUT = `${FIELD} h-[34px] text-sm`
const ROW_INPUT = `${FIELD} h-8 min-w-0 flex-1 text-section`
const fieldBorder = (wrong: boolean): string =>
  wrong ? 'border-[var(--color-danger)]' : 'border-[var(--color-line)]'
const LINK =
  'press text-sm text-[var(--color-accent)] hover:text-[var(--color-accent-hover)] disabled:opacity-40'

const filled = (text: string | undefined): boolean => (text ?? '').trim() !== ''

// The same checks main runs before it saves or counts: an empty value, a "between" without its
// second end, or no rule at all would be refused there.
const complete = (rules: readonly SmartRule[]): boolean =>
  rules.length > 0 &&
  rules.every((r) => filled(r.value) && (r.op !== 'between' || filled(r.value2)))

const periodsOf = ({ period }: SmartRule): SmartPeriod[] =>
  [period ?? []].flat().filter(isSmartPeriod)

function withoutPeriod({ period: _, ...rest }: SmartRule): SmartRule {
  return rest
}

// A length typed as 7 reads as seconds as easily as minutes: written 7:00 it is plain.
function tidied(rule: SmartRule): SmartRule {
  if (smartFieldClass(rule.field) !== 'duration') return rule
  const value = tidyDuration(rule.value)
  const value2 = rule.value2 === undefined ? undefined : tidyDuration(rule.value2)
  if (value === rule.value && value2 === rule.value2) return rule
  return { ...rule, value, ...(value2 !== undefined && { value2 }) }
}

// What a field starts on when nothing typed for another one means anything there.
const OWN_VALUES: Record<string, { op: SmartOp; value: string }> = {
  [SMART_ADDED_FIELD]: { op: 'inLast', value: RECENT_DAYS },
  [SMART_DURATION_FIELD]: { op: 'gt', value: '' },
  [SMART_FORMAT_FIELD]: { op: 'is', value: SMART_FORMATS[0] },
}

// One period is stored alone, as a version that knew only one reads it.
function withPeriod(rule: SmartRule, value: string): SmartRule {
  if (value === 'always') return withoutPeriod(rule)
  const picked: SmartPeriod = value === 'thisYear' || value === 'lastYear' ? value : Number(value)
  const had = periodsOf(rule)
  const all = had.includes(picked) ? had.filter((p) => p !== picked) : [...had, picked]
  const periods = [
    ...(['thisYear', 'lastYear'] as const).filter((p) => all.includes(p)),
    ...all.filter((p) => typeof p === 'number').sort((a, b) => b - a),
  ]
  if (periods.length === 0) return withoutPeriod(rule)
  return { ...rule, period: periods.length === 1 ? periods[0] : periods }
}

function withOp(rule: SmartRule, op: SmartOp): SmartRule {
  const { value2, ...rest } = rule
  // A number of days is no date, nor a date a number of days.
  if (smartFieldClass(rule.field) === 'date' && isDaysOp(op) !== isDaysOp(rule.op))
    return { ...rest, op, value: isDaysOp(op) ? RECENT_DAYS : '' }
  return op === 'between' ? { ...rest, op, value2: value2 ?? '' } : { ...rest, op }
}

export function SmartListModal({
  initial,
  counts,
  visibleFields,
  customFields,
  datedPlays,
  playYears,
  nameRefused,
  nameTaken,
  onPreview,
  onIncomplete,
  onSave,
  onClose,
}: SmartListModalProps): React.JSX.Element {
  const { t: tr } = useTranslation()
  const labels = useMemo(
    () =>
      new Map([
        ...labeledFields(customFields, tr).map((f): [string, string] => [f.key, f.label]),
        ['rating', tr('fields.rating')],
        [SMART_DURATION_FIELD, tr('sidebar.sort.duration')],
        [SMART_FORMAT_FIELD, tr('sidebar.sort.format')],
        [SMART_PLAYS_FIELD, tr('sidebar.sort.plays')],
        [SMART_ADDED_FIELD, tr('sidebar.sort.dateAdded')],
      ]),
    [customFields, tr],
  )
  // Only fields with a form label: the playlist fields also sit in visibleFields, and they are
  // not tags a rule can read. The stars sit under the cover rather than among the fields, and
  // the length, the format, the plays and the day added are no tags, so no setting hides them.
  const offered = useMemo(
    () => [
      ...smartFields(visibleFields).filter((key) => labels.has(key) && key !== 'rating'),
      'rating',
      SMART_DURATION_FIELD,
      SMART_FORMAT_FIELD,
      SMART_PLAYS_FIELD,
      SMART_ADDED_FIELD,
    ],
    [visibleFields, labels],
  )
  const offeredOptions = useMemo(
    (): SelectOption[] => offered.map((key) => ({ value: key, label: labels.get(key) ?? key })),
    [offered, labels],
  )
  const nextId = useRef(0)
  const row = (rule: SmartRule): Row => {
    nextId.current += 1
    return { id: nextId.current, rule, hadPeriod: rule.period !== undefined }
  }
  // Offered for as long as the dialog is open: taken off, one the library has no plays in any more
  // would leave the open menu, and could not be picked again.
  const [savedYears] = useState(() =>
    (initial?.rules ?? []).flatMap(periodsOf).filter((p) => typeof p === 'number'),
  )
  const blank = (): SmartRule => {
    const field = offered[0] ?? 'title'
    return { field, op: smartOpsFor(smartFieldClass(field))[0], value: '' }
  }
  const [name, setName] = useState(initial?.name ?? '')
  const [match, setMatch] = useState<SmartListRules['match']>(initial?.match ?? 'all')
  const [rows, setRows] = useState<Row[]>(() => (initial?.rules ?? [blank()]).map(row))

  const rules = useMemo(() => rows.map((r) => r.rule), [rows])
  const typed = name.trim()
  // The last name found taken: asked once the DJ stops typing, and again on save, since a name
  // saved before the answer would be refused with nothing shown.
  const [taken, setTaken] = useState<string | null>(null)
  const askTaken = useLatest(nameTaken)
  const settledName = useDebouncedValue(typed, PREVIEW_WAIT_MS)
  useEffect(() => {
    if (!filled(settledName)) return
    let live = true
    askTaken.current(settledName).then(
      (yes) => {
        if (live && yes) setTaken(settledName)
      },
      () => {},
    )
    return () => {
      live = false
    }
  }, [settledName, askTaken])
  const badName = filled(name) && (nameRefused(typed) || taken === typed)
  const valid =
    filled(name) &&
    !badName &&
    complete(rules) &&
    rules.every((rule) => smartValueProblem(rule) === null)

  const asked = useMemo(() => ({ match, rules }), [match, rules])
  const settled = useDebouncedValue(asked, PREVIEW_WAIT_MS)
  const preview = useLatest(onPreview)
  useEffect(() => {
    if (complete(settled.rules)) preview.current(settled)
  }, [settled, preview])
  // At once, not after the wait: the counts shown belong to rules that are no longer there.
  const isComplete = complete(rules)
  const incomplete = useLatest(onIncomplete)
  useEffect(() => {
    if (!isComplete) incomplete.current()
  }, [isComplete, incomplete])

  // Leaving a field changes nothing in most rules, and rows made anew would take the refusal of
  // a save off the screen and ask for the counts again.
  function tidy(id: number): void {
    const rule = rows.find((r) => r.id === id)?.rule
    if (rule && tidied(rule) !== rule) change(id, tidied)
  }

  function change(id: number, next: (rule: SmartRule) => SmartRule): void {
    setRows((all) =>
      all.map((r) => {
        if (r.id !== id) return r
        const rule = next(r.rule)
        return { ...r, rule, hadPeriod: r.hadPeriod && rule.field === SMART_PLAYS_FIELD }
      }),
    )
  }

  function setField(rule: SmartRule, field: string): SmartRule {
    const ops = smartOpsFor(smartFieldClass(field))
    const kept = field === SMART_PLAYS_FIELD ? rule : withoutPeriod(rule)
    if (field === rule.field) return rule
    const { value2: _, ...alone } = kept
    const own = OWN_VALUES[field]
    if (own) return { ...alone, field, ...own }
    if (OWN_VALUES[rule.field]) return { ...alone, field, op: ops[0], value: '' }
    return withOp({ ...kept, field }, ops.includes(rule.op) ? rule.op : ops[0])
  }

  // A saved year the library no longer has plays in keeps its place among the others.
  function periodOptions(rule: SmartRule): SelectOption[] {
    const picked = periodsOf(rule)
    const years = new Set([...playYears, ...savedYears])
    const option = (value: SmartPeriod, label: string, divided = false): SelectOption => ({
      value: String(value),
      label,
      divided,
      checked: picked.includes(value),
      stays: true,
    })
    return [
      {
        value: 'always',
        label: tr('sidebar.sort.always'),
        checked: rule.period === undefined,
        stays: true,
      },
      option('thisYear', tr('sources.smart.thisYear')),
      option('lastYear', tr('sources.smart.lastYear')),
      ...[...years].sort((a, b) => b - a).map((year, i) => option(year, String(year), i === 0)),
    ]
  }

  // Several periods have no option of their own to name them.
  function periodShown(rule: SmartRule): string | undefined {
    if (!Array.isArray(rule.period)) return undefined
    const years = periodYears(periodsOf(rule), new Date().getFullYear())
    return yearSpan(years) ?? tr('sources.smart.years', { count: years.length })
  }

  // The name check reads every program's tree: a second Enter while it runs would save the
  // list twice.
  const saving = useRef(false)
  // From the save sent to main until it answers there is no leaving: closed then, the list
  // would be saved all the same. Before that, during the name check, Cancel gives the save up.
  const [busy, setBusy] = useState(false)
  // The refusal is of what was sent: it goes, and the counts come back, once that changes.
  const [refused, setRefused] = useState<{ name: string; asked: SmartListRules } | null>(null)
  const failed = refused?.name === typed && refused.asked === asked
  const left = useRef(false)
  useEffect(() => {
    left.current = false
    return () => {
      left.current = true
    }
  }, [])
  async function save(): Promise<void> {
    if (!valid || saving.current) return
    saving.current = true
    setRefused(null)
    const isTaken = await nameTaken(typed).catch(() => false)
    if (left.current) return
    if (isTaken) {
      saving.current = false
      setTaken(typed)
      return
    }
    setBusy(true)
    try {
      await onSave({ name: typed, match, rules: rules.map(tidied) })
    } catch {
      saving.current = false
      setBusy(false)
      setRefused({ name: typed, asked })
      return
    }
    // Gone meanwhile, this close would shut whatever dialog was opened after it.
    if (!left.current) onClose()
  }
  const close = (): void => {
    if (busy) return
    left.current = true
    onClose()
  }

  // The refusal takes the counts' place in the row: beside five of them it would be cut short.
  const shown = failed ? [] : DJ_PROGRAMS.filter((p) => counts[p] !== undefined)

  return (
    <ModalShell
      onClose={close}
      backdropTestId="smart-backdrop"
      dialogTestId="smart-modal"
      labelledBy="smart-title"
      className={`flex w-[600px] flex-col gap-4 ${DIALOG_CHROME}`}
      onSubmit={() => void save()}
    >
      <ModalHeader id="smart-title" title={tr('sources.smart.title')} flush>
        <ModalCloseButton testid="smart-close" onClose={close} />
      </ModalHeader>
      <label className="flex flex-col gap-1.5">
        <span className="text-xs text-fg-muted">{tr('sources.smart.name')}</span>
        <input
          data-testid="smart-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={badName}
          aria-label={badName ? tr('sources.smart.nameRefused') : undefined}
          spellCheck={false}
          className={`${NAME_INPUT} ${badName ? 'border-[var(--color-danger)]' : 'border-[var(--color-input-border)]'}`}
        />
      </label>

      <div className="flex items-center gap-2.5 text-sm">
        <span className="text-fg-muted">{tr('sources.smart.match')}</span>
        <SegmentedControl
          compact
          options={MATCHES}
          value={match}
          onChange={setMatch}
          testidPrefix="smart-match"
          label={tr('sources.smart.matchLabel')}
          labelFor={(m) => tr(`sources.smart.${m}`)}
        />
      </div>

      <div className="flex min-h-0 flex-col">
        <div className={`${WINDOW_SCROLL} max-h-[245px]`}>
          {rows.map(({ id, rule, hadPeriod }, i) => {
            // A field hidden from the form after the rule was made stays the rule's field,
            // dimmed in its menu, so the list keeps matching what it matched.
            const fieldOptions = offered.includes(rule.field)
              ? offeredOptions
              : [
                  ...offeredOptions,
                  {
                    value: rule.field,
                    label: labels.get(rule.field) ?? rule.field,
                    disabled: true,
                  },
                ]
            const opOptions = smartOpsFor(smartFieldClass(rule.field)).map((op) => ({
              value: op,
              label: tr(`sources.smart.ops.${op}`),
            }))
            const problem = smartValueProblem(rule)
            const dated = smartFieldClass(rule.field) === 'date'
            const days = dated && isDaysOp(rule.op)
            const timed = smartFieldClass(rule.field) === 'duration'
            const wrong = timed ? 'sources.smart.notTime' : 'sources.smart.notNumber'
            const formats = SMART_FORMATS.includes(rule.value)
              ? SMART_FORMATS
              : [...SMART_FORMATS, rule.value]
            return (
              <div
                key={id}
                className="flex items-center gap-2 border-b border-[var(--color-line)] py-2"
              >
                <div className="w-[140px] shrink-0">
                  <Select
                    fullWidth
                    value={rule.field}
                    options={fieldOptions}
                    onChange={(field) => change(id, (r) => setField(r, field))}
                    label={tr('sources.smart.field')}
                    labelClass="text-section"
                    testid={`smart-rule-${i}-field`}
                  />
                </div>
                {rule.field === SMART_PLAYS_FIELD && (datedPlays || hadPeriod) && (
                  <div className="shrink-0">
                    <Select
                      portal
                      steady
                      value={String([rule.period ?? 'always'].flat()[0])}
                      shown={periodShown(rule)}
                      room={WIDEST_SPAN}
                      options={periodOptions(rule)}
                      onChange={(value) => change(id, (r) => withPeriod(r, value))}
                      label={tr('sources.smart.period')}
                      labelClass="text-section tabular-nums"
                      testid={`smart-rule-${i}-period`}
                    />
                  </div>
                )}
                {/* Sized by every op of every field class, in this language, so no op is ever
                    cut and picking another op or field never moves the value beside it. */}
                <div className="grid shrink-0">
                  {ALL_OPS.map((op) => (
                    <span
                      key={op}
                      aria-hidden="true"
                      data-testid={`smart-rule-${i}-op-sizer`}
                      className="invisible col-start-1 row-start-1 flex h-0 items-center gap-1.5 overflow-hidden whitespace-nowrap border pr-1.5 pl-2 text-section"
                    >
                      {tr(`sources.smart.ops.${op}`)}
                      <span className="size-3.5 shrink-0" />
                    </span>
                  ))}
                  <div className="col-start-1 row-start-1">
                    <Select
                      fullWidth
                      value={rule.op}
                      options={opOptions}
                      onChange={(op) => change(id, (r) => withOp(r, op as SmartOp))}
                      label={tr('sources.smart.op')}
                      labelClass="text-section"
                      testid={`smart-rule-${i}-op`}
                    />
                  </div>
                </div>
                {rule.field === SMART_FORMAT_FIELD ? (
                  <div className="min-w-0 flex-1">
                    <Select
                      fullWidth
                      value={rule.value}
                      options={formats.map((format) => ({ value: format, label: format }))}
                      onChange={(value) => change(id, (r) => ({ ...r, value }))}
                      label={tr('sources.smart.value')}
                      labelClass="text-section"
                      testid={`smart-rule-${i}-value`}
                    />
                  </div>
                ) : (
                  <input
                    data-testid={`smart-rule-${i}-value`}
                    aria-label={tr(problem === 'value' ? wrong : 'sources.smart.value')}
                    aria-invalid={problem === 'value'}
                    type={dated && !days ? 'date' : 'text'}
                    // Without it the field takes years of six figures.
                    max={dated && !days ? '9999-12-31' : undefined}
                    inputMode={days ? 'numeric' : undefined}
                    value={rule.value}
                    onChange={(e) => {
                      const value = days
                        ? e.target.value.replace(/\D/g, '').slice(0, 5)
                        : e.target.value
                      change(id, (r) => ({ ...r, value }))
                    }}
                    onBlur={() => tidy(id)}
                    placeholder={timed ? '0:00' : undefined}
                    spellCheck={false}
                    className={`${ROW_INPUT} ${dated || timed ? 'tabular-nums' : ''} ${fieldBorder(problem === 'value')}`}
                  />
                )}
                {days && (
                  <span
                    data-testid={`smart-rule-${i}-unit`}
                    className="shrink-0 text-section text-fg-muted"
                  >
                    {tr('sources.smart.days', { count: Number(rule.value) })}
                  </span>
                )}
                {rule.op === 'between' && (
                  <input
                    data-testid={`smart-rule-${i}-value2`}
                    aria-label={tr(
                      problem === 'value2'
                        ? wrong
                        : problem === 'reversed'
                          ? 'sources.smart.rangeReversed'
                          : 'sources.smart.valueTo',
                    )}
                    aria-invalid={problem === 'value2' || problem === 'reversed'}
                    value={rule.value2 ?? ''}
                    onChange={(e) => change(id, (r) => ({ ...r, value2: e.target.value }))}
                    onBlur={() => tidy(id)}
                    placeholder={timed ? '0:00' : undefined}
                    spellCheck={false}
                    className={`${ROW_INPUT} ${timed ? 'tabular-nums' : ''} ${fieldBorder(problem === 'value2' || problem === 'reversed')}`}
                  />
                )}
                <button
                  type="button"
                  data-testid={`smart-rule-${i}-remove`}
                  aria-label={tr('sources.smart.removeRule')}
                  onClick={() => setRows((all) => all.filter((r) => r.id !== id))}
                  className="press flex size-7 shrink-0 items-center justify-center rounded-md text-fg-faint hover:bg-[var(--color-hover)] hover:text-fg"
                >
                  <X aria-hidden="true" className="size-4" />
                </button>
              </div>
            )
          })}
        </div>
        <button
          type="button"
          data-testid="smart-add-rule"
          onClick={() => setRows((all) => [...all, row(blank())])}
          className={`${LINK} self-start pt-2.5`}
        >
          {tr('sources.smart.addRule')}
        </button>
      </div>

      <div className="flex items-center gap-4 pt-1">
        {shown.map((p) => {
          const Icon = LIBRARY_ICON[p]
          const count = counts[p]
          const program = tr(`sources.${p}`)
          return (
            <span
              key={p}
              role="img"
              data-testid={`smart-count-${p}`}
              aria-label={
                count === null
                  ? tr('sources.smart.counting', { program })
                  : tr('sources.smart.count', { program, count })
              }
              className="flex items-center gap-1.5 text-section text-fg-muted tabular-nums"
            >
              <Icon size={14} />
              {count === null ? (
                <Loader2
                  data-testid={`smart-count-${p}-pending`}
                  aria-hidden="true"
                  className="size-3 shrink-0 animate-spin text-fg-faint motion-reduce:animate-none"
                />
              ) : (
                count
              )}
            </span>
          )
        })}
        {failed ? (
          <p
            role="alert"
            data-testid="smart-save-failed"
            className="line-clamp-2 min-w-0 flex-1 text-xs text-danger"
          >
            {tr('sources.editVirtualdj.refused.writeFailed')}
          </p>
        ) : (
          <span className="flex-1" />
        )}
        <button
          type="button"
          data-testid="smart-cancel"
          disabled={busy}
          onClick={close}
          className={LINK}
        >
          {tr('common.cancel')}
        </button>
        <button type="submit" data-testid="smart-save" disabled={!valid} className={PRIMARY_BUTTON}>
          {tr(initial ? 'sources.smart.save' : 'sources.smart.create')}
        </button>
      </div>
    </ModalShell>
  )
}
