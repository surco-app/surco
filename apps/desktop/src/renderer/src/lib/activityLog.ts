import type { ActivityEvent, ActivityParams } from '../../../shared/types'
import { errorKeyOf } from './ipcError'

// One row in the activity panel: a single unit of background work, folding its
// start and its later done/error into one entry the user watches resolve in
// place. `status` drives the row's spinner/checkmark/error mark.
//
// Text is held untranslated: `labelKey`/`labelParams` and `detailKey`/`detailParams`
// are i18n keys the panel resolves at render (so a language switch retranslates the
// whole feed); `label` and `detail` are raw strings for data that must not be keyed —
// a group's file name, a release title, a URL, a raw error. The panel prefers the key
// when present and falls back to the raw value.
//
// A grouped row (analyze sweep) carries `children`: the per-probe steps, each a plain
// row, with the parent's `status` derived from them — running while any child runs,
// error if any failed, done once all finished. `children` is undefined on a plain row.
export interface ActivityRow {
  id: string
  kind: ActivityEvent['kind']
  labelKey?: string
  labelParams?: ActivityParams
  // What follows the label after a middle dot: the other counts of a run.
  labelMore?: { key: string; params?: ActivityParams }[]
  label?: string
  status: 'running' | 'done' | 'warn' | 'error'
  detail?: string
  detailKey?: string
  detailParams?: ActivityParams
  ms?: number
  children?: ActivityRow[]
  // A web page the row links to (a release page), shown as an open-in-browser button.
  url?: string
}

// The label/detail fields shared by a row and its events, lifted into a helper so the
// start/done builders stay in sync as the i18n shape grows.
function textOf(
  event: ActivityEvent,
): Pick<ActivityRow, 'labelKey' | 'labelParams' | 'detail' | 'detailKey' | 'detailParams'> {
  return {
    labelKey: event.labelKey,
    labelParams: event.labelParams,
    detail: event.detail,
    detailKey: event.detailKey,
    detailParams: event.detailParams,
  }
}

// Newest-first, and capped: the panel is a live tail, not a full history, and an
// unbounded list would grow without limit across a long session. 200 rows is far
// more than fits on screen while staying cheap to render.
export const MAX_ROWS = 200

// A child step's own status from its phase. Used both for the leaf row and to roll
// the parent group's status up from its children.
function statusOf(phase: ActivityEvent['phase']): ActivityRow['status'] {
  return phase === 'start' ? 'running' : phase
}

// A group's status rolls up from its probes: error wins (a failed probe must show),
// else running while any is in flight, else done once all finished.
function groupStatus(children: ActivityRow[]): ActivityRow['status'] {
  if (children.some((c) => c.status === 'error')) return 'error'
  if (children.some((c) => c.status === 'running')) return 'running'
  if (children.some((c) => c.status === 'warn')) return 'warn'
  return 'done'
}

// Folds an incoming event into the row list. A grouped event (one carrying `group`)
// collapses onto a single row keyed by its group, with the individual steps as
// children; a plain event is one row. A `start` prepends a new running row (or a
// child under its group row); a `done`/`error` updates the matching row in place
// (by id) to its terminal state. A terminal event with no matching start (the start
// scrolled past the cap) is dropped rather than shown as a statusless orphan.
export function applyActivity(rows: ActivityRow[], event: ActivityEvent): ActivityRow[] {
  if (event.group) return applyGrouped(rows, event)
  if (event.phase === 'start') {
    const row: ActivityRow = {
      id: event.id,
      kind: event.kind,
      status: 'running',
      url: event.url,
      ...textOf(event),
    }
    return [row, ...rows].slice(0, MAX_ROWS)
  }
  const status = statusOf(event.phase)
  let matched = false
  const next = rows.map((row) => {
    if (row.id !== event.id) return row
    matched = true
    // The done/error event carries the resolved detail (a result count, a title, the
    // error), so its text replaces the start's; ms stamps the elapsed time.
    return { ...row, status, ms: event.ms, ...textOf(event) }
  })
  return matched ? next : rows
}

// A completed unit of renderer-side work reported straight into the feed (an auto-match
// verdict). It has no start event to stream — the decision only exists once made — so it
// skips the start/done fold and lands as a single finished row.
export interface LocalActivityReport {
  kind: ActivityEvent['kind']
  labelKey?: string
  labelParams?: ActivityParams
  label?: string
  labelMore?: ActivityRow['labelMore']
  // How it ended, when it is not a plain success.
  status?: 'warn' | 'error'
  detail?: string
  detailKey?: string
  detailParams?: ActivityParams
  ms?: number
  url?: string
  // The tracks a run has something to tell of, each with its reason.
  leftOut?: { label: string; detail?: string; status: 'done' | 'warn' | 'error' }[]
  // The id of a row this one takes the place of.
  replaces?: string
}

export function reportRow(
  rows: ActivityRow[],
  id: string,
  { leftOut, replaces, ...report }: LocalActivityReport,
): ActivityRow[] {
  const children = leftOut?.map((left, i) => ({ id: `${id}-${i}`, kind: report.kind, ...left }))
  const row: ActivityRow = { id, status: 'done', ...report, ...(children?.length && { children }) }
  return [row, ...rows.filter((r) => r.id !== replaces)].slice(0, MAX_ROWS)
}

function applyGrouped(rows: ActivityRow[], event: ActivityEvent): ActivityRow[] {
  const groupId = `group:${event.group}`
  const child: ActivityRow = {
    id: event.id,
    kind: event.kind,
    status: statusOf(event.phase),
    ms: event.ms,
    ...textOf(event),
  }
  const existing = rows.find((r) => r.id === groupId)

  if (!existing) {
    // A terminal event with no group row means its start was evicted — drop it.
    if (event.phase !== 'start') return rows
    const group: ActivityRow = {
      id: groupId,
      kind: event.kind,
      // The group's title is the raw file name, unless the step names it by key.
      label: event.groupLabel ?? event.group,
      labelKey: event.groupLabelKey,
      labelParams: event.groupLabelParams,
      status: 'running',
      children: [child],
    }
    return [group, ...rows].slice(0, MAX_ROWS)
  }

  const children =
    event.phase === 'start'
      ? [...(existing.children ?? []), child]
      : (existing.children ?? []).map((c) =>
          c.id === event.id ? { ...c, status: child.status, ms: event.ms, ...textOf(event) } : c,
        )
  const updated: ActivityRow = { ...existing, children, status: groupStatus(children) }
  return rows.map((r) => (r.id === groupId ? updated : r))
}

// The feed as plain text, for the header's copy button: one line per row —
// status, resolved label, timing — with children and technical details indented
// beneath. What a bug report or a support chat needs, where a screenshot flattens
// the very details (URLs, errors, per-step timings) the panel folds away.
type Translate = (key: string, params?: ActivityParams) => string

// A row's translatable text: a key wins, else the raw fallback (a file name, release title,
// URL, error) passes through verbatim.
export function rowLabel(row: ActivityRow, tr: Translate): string {
  const label = row.labelKey ? tr(row.labelKey, row.labelParams) : (row.label ?? '')
  const more = row.labelMore?.map(({ key, params }) => tr(key, params)) ?? []
  return [label, ...more].join(' · ')
}

// A param carrying a failure main stamped with a key is said with the catalogue's sentence,
// the way mainErrorMessage says one a rejected call carries.
export function rowDetailText(row: ActivityRow, tr: Translate): string | undefined {
  if (!row.detailKey) return row.detail
  const params = row.detailParams
    ? Object.fromEntries(
        Object.entries(row.detailParams).map(([name, value]) => {
          const key = typeof value === 'string' ? errorKeyOf(value) : null
          return [name, key ? tr(`errors.${key}`) : value]
        }),
      )
    : undefined
  return tr(row.detailKey, params)
}

const STATUS_TAG: Record<ActivityRow['status'], string> = {
  done: '[ok]',
  warn: '[warn]',
  error: '[error]',
  running: '[running]',
}

function rowLine(row: ActivityRow, tr: Translate, depth: number): string[] {
  const label = rowLabel(row, tr)
  const ms = row.ms !== undefined ? ` — ${tr('activity.elapsedMs', { ms: row.ms })}` : ''
  const pad = '  '.repeat(depth)
  const lines = [`${pad}${STATUS_TAG[row.status]} ${label}${ms}`]
  const detail = rowDetailText(row, tr)
  if (detail) lines.push(`${'  '.repeat(depth + 1)}${detail}`)
  for (const child of row.children ?? []) lines.push(...rowLine(child, tr, depth + 1))
  return lines
}

export function activityFeedText(rows: ActivityRow[], tr: Translate): string {
  return rows.flatMap((row) => rowLine(row, tr, 0)).join('\n')
}
