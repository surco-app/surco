import { describe, expect, it } from 'vitest'
import type { ActivityEvent } from '../../../shared/types'
import {
  type ActivityRow,
  activityFeedText,
  applyActivity,
  type LocalActivityReport,
  MAX_ROWS,
  reportRow,
} from './activityLog'

const start = (id: string, labelKey = 'activity.searchDiscogs'): ActivityEvent => ({
  id,
  kind: 'discogs',
  phase: 'start',
  labelKey,
})
const done = (id: string, extra: Partial<ActivityEvent> = {}): ActivityEvent => ({
  id,
  kind: 'discogs',
  phase: 'done',
  labelKey: 'activity.searchDiscogs',
  ms: 12,
  ...extra,
})

describe('applyActivity', () => {
  it('prepends a started step as a running row carrying its key and params', () => {
    const rows = applyActivity([], { ...start('a'), labelParams: { query: 'bonobo' } })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      id: 'a',
      status: 'running',
      labelKey: 'activity.searchDiscogs',
      labelParams: { query: 'bonobo' },
    })
  })

  it('resolves the matching row in place on done, keeping its position', () => {
    // The user is watching a specific row; its done must update *that* row, not add a
    // second one — otherwise a search would show as two lines (pending + finished).
    let rows = applyActivity([], start('a'))
    rows = applyActivity(rows, start('b'))
    rows = applyActivity(
      rows,
      done('a', { detailKey: 'activity.resultCount', detailParams: { count: 12 } }),
    )

    const a = rows.find((r) => r.id === 'a')
    expect(rows).toHaveLength(2)
    expect(a).toMatchObject({
      status: 'done',
      detailKey: 'activity.resultCount',
      detailParams: { count: 12 },
      ms: 12,
    })
  })

  it('marks the row errored and carries the raw message into detail', () => {
    let rows = applyActivity([], start('a'))
    rows = applyActivity(rows, {
      id: 'a',
      kind: 'discogs',
      phase: 'error',
      labelKey: 'activity.searchDiscogs',
      detail: 'Discogs devolvió 429',
      ms: 5,
    })
    expect(rows[0]).toMatchObject({ status: 'error', detail: 'Discogs devolvió 429' })
  })

  it('keeps the running row url through its done so the open link survives completion', () => {
    // Regression: a release row's "open in browser" link must not vanish when the load
    // finishes and the title replaces the detail.
    let rows = applyActivity([], {
      ...start('a', 'activity.loadBandcampRelease'),
      url: 'https://x.bandcamp.com/album/y',
    })
    rows = applyActivity(rows, {
      id: 'a',
      kind: 'bandcamp',
      phase: 'done',
      labelKey: 'activity.loadBandcampRelease',
      url: 'https://x.bandcamp.com/album/y',
      detail: 'Funky Feelings',
      ms: 9,
    })
    expect(rows[0].url).toBe('https://x.bandcamp.com/album/y')
  })

  it('drops a terminal event whose start was already evicted, leaving no orphan row', () => {
    // Past the cap the start is gone; a late done must not resurrect a statusless row.
    const rows = applyActivity([], done('ghost'))
    expect(rows).toEqual([])
  })

  it('caps the list so a long session never grows it without bound', () => {
    let rows: ActivityRow[] = []
    for (let i = 0; i < MAX_ROWS + 50; i++) rows = applyActivity(rows, start(`s${i}`))
    expect(rows).toHaveLength(MAX_ROWS)
    // Newest kept, oldest dropped.
    expect(rows[0].id).toBe(`s${MAX_ROWS + 49}`)
  })
})

const analyze = (
  id: string,
  phase: ActivityEvent['phase'],
  labelKey: string,
  extra: Partial<ActivityEvent> = {},
): ActivityEvent => ({
  id,
  kind: 'analyze',
  phase,
  labelKey,
  group: '/music/kerala.wav',
  groupLabel: 'kerala.wav',
  ...extra,
})

describe('applyActivity grouping', () => {
  it('folds many probes of one track into a single group row titled by groupLabel', () => {
    // An analyze sweep fires six probes per track; as flat rows they'd bury the feed.
    // They must collapse onto one row titled by the raw file name instead.
    let rows = applyActivity([], analyze('p1', 'start', 'activity.probeSpectrogram'))
    rows = applyActivity(rows, analyze('p2', 'start', 'activity.probeLoudness'))

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: 'group:/music/kerala.wav', label: 'kerala.wav' })
    expect(rows[0].children).toHaveLength(2)
    expect(rows[0].children?.map((c) => c.labelKey)).toEqual([
      'activity.probeSpectrogram',
      'activity.probeLoudness',
    ])
  })

  it('keeps the group running until every probe finishes, then marks it done', () => {
    let rows = applyActivity([], analyze('p1', 'start', 'activity.probeSpectrogram'))
    rows = applyActivity(rows, analyze('p2', 'start', 'activity.probeLoudness'))
    rows = applyActivity(rows, analyze('p1', 'done', 'activity.probeSpectrogram', { ms: 1200 }))
    expect(rows[0].status).toBe('running')

    rows = applyActivity(rows, analyze('p2', 'done', 'activity.probeLoudness', { ms: 400 }))
    expect(rows[0].status).toBe('done')
    // The child carries its own timing for the expanded breakdown.
    expect(rows[0].children?.find((c) => c.id === 'p1')).toMatchObject({ status: 'done', ms: 1200 })
  })

  it('marks the group errored when any probe fails, even if others succeed', () => {
    // One failed probe (an unreadable file) must surface on the group, not hide behind
    // the successful ones — that's the whole point of seeing what went wrong.
    let rows = applyActivity([], analyze('p1', 'start', 'activity.probeSpectrogram'))
    rows = applyActivity(rows, analyze('p2', 'start', 'activity.probeBpm'))
    rows = applyActivity(rows, analyze('p1', 'done', 'activity.probeSpectrogram', { ms: 900 }))
    rows = applyActivity(
      rows,
      analyze('p2', 'error', 'activity.probeBpm', { detail: 'ffmpeg: invalid data', ms: 5 }),
    )

    expect(rows[0].status).toBe('error')
  })

  it('separates tracks into their own group rows by path', () => {
    let rows = applyActivity([], analyze('p1', 'start', 'activity.probeSpectrogram'))
    rows = applyActivity(
      rows,
      analyze('q1', 'start', 'activity.probeSpectrogram', { group: '/music/other.wav' }),
    )
    expect(rows).toHaveLength(2)
  })
})

describe('a step that ends in a warning', () => {
  it('marks its row as a warning', () => {
    let rows = applyActivity([], start('a'))
    rows = applyActivity(rows, done('a', { phase: 'warn' }))
    expect(rows[0].status).toBe('warn')
  })

  // A warning must show on the group without hiding a failure or a step still running.
  it('rolls a warning up to its group below an error and a running step', () => {
    const step = (id: string, phase: ActivityEvent['phase']): ActivityEvent => ({
      id,
      kind: 'applemusic',
      phase,
      labelKey: 'activity.reviewRun',
      group: 'review-1',
      groupLabelKey: 'activity.reviewRun',
      groupLabelParams: { count: 2 },
    })
    let rows = applyActivity([], step('a', 'start'))
    rows = applyActivity(rows, step('b', 'start'))
    rows = applyActivity(rows, step('a', 'warn'))
    expect(rows[0].status).toBe('running')
    rows = applyActivity(rows, step('b', 'done'))
    expect(rows[0].status).toBe('warn')
    expect(rows[0]).toMatchObject({ labelKey: 'activity.reviewRun', labelParams: { count: 2 } })
    rows = applyActivity(rows, step('c', 'start'))
    rows = applyActivity(rows, step('c', 'error'))
    expect(rows[0].status).toBe('error')
  })

  it('tags a warning in the copied feed', () => {
    const row: ActivityRow = { id: 'a', kind: 'applemusic', status: 'warn', label: 'Funk Freak' }
    expect(activityFeedText([row], (k) => k)).toBe('[warn] Funk Freak')
  })
})

describe('reportRow', () => {
  const verdict: LocalActivityReport = {
    kind: 'match',
    labelKey: 'activity.autoMatchApplied',
    labelParams: { track: 'My Song' },
    detailKey: 'activity.autoMatchAppliedDetail',
    ms: 120,
  }

  // A renderer-side verdict (the auto-match decision) has no start event to stream — the
  // decision only exists once made — so it lands directly as a finished row on top.
  it('prepends a completed row carrying the report', () => {
    const rows = reportRow([{ id: 'a', kind: 'discogs', status: 'running' }], 'local-0', verdict)
    expect(rows[0]).toMatchObject({
      id: 'local-0',
      kind: 'match',
      status: 'done',
      labelKey: 'activity.autoMatchApplied',
      ms: 120,
    })
    expect(rows[1].id).toBe('a')
  })

  it('takes how a run ended and gives each track it left out an id of its own', () => {
    const [row] = reportRow([], 'local-7', {
      kind: 'batch',
      labelKey: 'header.batchConverted',
      status: 'error',
      leftOut: [
        { label: 'Rain', detail: 'disk full', status: 'error' },
        { label: 'Rain', status: 'warn' },
      ],
    })
    expect(row.status).toBe('error')
    expect(row.children).toEqual([
      { id: 'local-7-0', kind: 'batch', label: 'Rain', detail: 'disk full', status: 'error' },
      { id: 'local-7-1', kind: 'batch', label: 'Rain', status: 'warn' },
    ])
  })

  it('respects the feed cap like streamed events do', () => {
    let rows: ActivityRow[] = []
    for (let i = 0; i <= MAX_ROWS; i++) rows = reportRow(rows, `local-${i}`, verdict)
    expect(rows).toHaveLength(MAX_ROWS)
    expect(rows[0].id).toBe(`local-${MAX_ROWS}`)
  })
})

describe('the copied text of a run', () => {
  it('has its counts, and each track it left out with the reason', () => {
    const rows = reportRow([], 'r', {
      kind: 'batch',
      labelKey: 'converted',
      labelMore: [{ key: 'failed' }],
      status: 'error',
      leftOut: [{ label: 'Rain', detail: 'disk full', status: 'error' }],
    })
    expect(activityFeedText(rows, (key) => key)).toBe(
      ['[error] converted · failed', '  [error] Rain', '    disk full'].join('\n'),
    )
  })
})

describe('activityFeedText', () => {
  // A fake translator with the same call shape as i18next's t: resolves the two key
  // kinds the serializer meets predictably, so assertions read as the copied text would.
  const tr = (key: string, params?: Record<string, unknown>): string => {
    if (key === 'activity.elapsedMs') return `${params?.ms} ms`
    if (params && 'query' in params) return `Searching: ${params.query}`
    return key
  }

  // The whole point of the copy button: the feed pastes as readable plain text — one
  // line per row with its status, resolved label and timing — instead of a screenshot.
  it('renders each row as one line with status, label and timing', () => {
    const rows: ActivityRow[] = [
      {
        id: 'a',
        kind: 'discogs',
        status: 'done',
        labelKey: 'activity.searchDiscogs',
        labelParams: { query: 'bonobo' },
        ms: 6569,
      },
      { id: 'b', kind: 'match', status: 'error', label: 'No match: Love Calls', ms: 33662 },
      { id: 'c', kind: 'discogs', status: 'running', label: 'Loading release #72490' },
    ]
    const text = activityFeedText(rows, tr)
    expect(text.split('\n')).toEqual([
      '[ok] Searching: bonobo — 6569 ms',
      '[error] No match: Love Calls — 33662 ms',
      '[running] Loading release #72490',
    ])
  })

  // A verdict row folds its probe trail as children; the pasted text must keep that
  // structure (indented) so the trail reads under the verdict it explains.
  it("indents a grouped row's children under it, with their details", () => {
    const rows: ActivityRow[] = [
      {
        id: 'g',
        kind: 'match',
        status: 'done',
        label: 'Auto-matched: Rushin',
        ms: 6614,
        children: [
          { id: 'g1', kind: 'discogs', status: 'done', label: 'Candidate A', ms: 300 },
          { id: 'g2', kind: 'discogs', status: 'error', label: 'Candidate B', detail: 'HTTP 429' },
        ],
      },
    ]
    const text = activityFeedText(rows, tr)
    expect(text.split('\n')).toEqual([
      '[ok] Auto-matched: Rushin — 6614 ms',
      '  [ok] Candidate A — 300 ms',
      '  [error] Candidate B',
      '    HTTP 429',
    ])
  })

  // A top-level row's own detail (the API endpoint, an error) travels too — it's the
  // technical line a bug report needs and exactly what a screenshot can't convey.
  it("appends a plain row's detail line indented under it", () => {
    const rows: ActivityRow[] = [
      {
        id: 'a',
        kind: 'discogs',
        status: 'error',
        label: 'Loading release',
        detail: 'Discogs devolvió 500',
      },
    ]
    expect(activityFeedText(rows, tr)).toBe('[error] Loading release\n  Discogs devolvió 500')
  })
})

// A failure from main reaches a row as its raw message. One stamped with a key is a sentence
// in every catalogue, and a DJ reading the row or the pasted feed gets that sentence instead.
describe('activity detail with a main-process error', () => {
  it('says a stamped error in the reader language', () => {
    const row: ActivityRow = {
      id: 'r',
      kind: 'applemusic',
      status: 'error',
      label: 'Funk Freak',
      detailKey: 'activity.reviewFixFileFailed',
      detailParams: { error: 'SURCO_ERR:noBackup: /m/Funk Freak.mp3' },
    }
    const text = activityFeedText([row], (key, params) =>
      key === 'errors.noBackup' ? 'NO ROOM IN BACKUPS' : `${key} (${params?.error})`,
    )
    expect(text.split('\n')[1]).toBe('  activity.reviewFixFileFailed (NO ROOM IN BACKUPS)')
  })
})

describe('reportRow in place of an earlier one', () => {
  // A folder walk tells of its unreadable files once per folder, and hundreds of rows would push
  // everything else out of the feed.
  it('leaves only the newest, on top', () => {
    const told = (count: number, replaces?: string) => ({
      kind: 'batch' as const,
      labelKey: 'notices.metaReadFailed',
      labelParams: { count },
      replaces,
    })
    const rows = reportRow(reportRow([], 'a', told(1)), 'other', { ...told(9) })
    const after = reportRow(rows, 'b', told(3, 'a'))
    expect(after.map((r) => r.id)).toEqual(['b', 'other'])
    expect(after[0]).not.toHaveProperty('replaces')
  })
})
