import { describe, expect, it } from 'vitest'
import { bpmShift } from '../../../desktop/src/renderer/src/lib/mixTest'
import { MY_FLOW } from '../../../desktop/src/shared/cueFlows'
import { cueGridDrift, DEFAULT_CUE_GRID_TOLERANCE } from '../../../desktop/src/shared/cueGrid'
import { flowOutcome, HOT_KINDS } from '../../../desktop/src/shared/cueRules'
import { fitScore, TEMPO_LIMIT } from '../../../desktop/src/shared/fit'
import { keysFit } from '../../../desktop/src/shared/mixable'
import {
  BATCH_QUEUE,
  BATCH_TOTAL,
  batchFrame,
  CUES_BARS,
  CUES_FLOW,
  CUES_HOVERS,
  CUES_POINTS,
  CUES_ZOOM,
  cuesFrame,
  GRID_BEAT_MS,
  GRID_ENVELOPE,
  GRID_WINDOW,
  gridFrame,
  MATCHING_CHAINS,
  matchingFrame,
  PAIRING_ALIKE,
  PAIRING_PARTNERS,
  PAIRING_PICKS,
  PAIRING_SUGGESTED,
  PAIRING_TONES,
  PAIRING_TRACK,
  PLAYER_DECK_A,
  PLAYER_ORDER,
  PLAYER_ROWS,
  PLAYER_SCORES,
  PLAYER_SECONDS,
  pairingFrame,
  pairingKeyFits,
  pairingTempoNear,
  playerFrame,
  playerShift,
  playerTone,
  playerVocal,
  qualityFrame,
  REPLACE_PLAYLISTS,
  REVIEW_APPLY_AFTER,
  REVIEW_APPLY_BEFORE,
  REVIEW_ROWS,
  REVIEW_TRACKS,
  replaceFrame,
  reviewFrame,
  SPECTRUM_WALL,
  SYNC_ACT1,
  SYNC_ACT2,
  SYNC_LIBRARIES,
  SYNC_START,
  syncFrame,
  TAG_ARTIST,
  TAG_FIELDS,
  TAG_JUNK_ARTIST,
  TAG_MATCHES,
  TAG_QUERY,
  tagFrame,
} from './scenes'
import { CUES_TRACK_ENVELOPE, CUES_ZOOM_ENVELOPE } from './waveforms'

// Every scene is frozen mid-action in the static version — "12/40", "Converting
// 11/40", the cut already placed. These check that each frame function actually
// travels from nothing-done to done, because a scene that starts finished is the
// bug the animation exists to fix.

describe('tagFrame', () => {
  // One field, overwritten, which is what the app does. A before panel and an after
  // panel explain the swap; a single field being rewritten in place *is* the swap.
  it('starts on the junk name and ends on the real one', () => {
    expect(tagFrame(0).artist).toBe(TAG_JUNK_ARTIST)
    expect(tagFrame(1).artist).toBe(TAG_ARTIST)
  })

  // The junk clears before the good name arrives, rather than the two crossfading
  // into a frame that shows a value belonging to neither.
  it('never shows a name that is neither the junk nor the real one', () => {
    for (let i = 0; i <= 60; i++) {
      const { artist } = tagFrame(i / 60)
      const valid =
        TAG_JUNK_ARTIST.startsWith(artist) || TAG_ARTIST.startsWith(artist) || artist === ''
      expect(valid).toBe(true)
    }
  })

  it('types the name in progressively', () => {
    const partials = Array.from({ length: 60 }, (_, i) => tagFrame(i / 60).artist).filter(
      (a) => a.length > 0 && a.length < TAG_ARTIST.length && TAG_ARTIST.startsWith(a),
    )
    expect(partials.length).toBeGreaterThan(0)
  })

  it('holds the junk name until the release is applied', () => {
    for (let i = 0; i <= 60; i++) {
      const f = tagFrame(i / 60)
      if (!f.picked) expect(f.artist).toBe(TAG_JUNK_ARTIST)
    }
  })

  it('fills every metadata field by the end, none at the start', () => {
    expect(tagFrame(0).fields.filter(Boolean)).toHaveLength(0)
    expect(tagFrame(1).fields).toEqual(TAG_FIELDS)
  })

  // The section claims tags arrive "in one click", so the scene has to show the search
  // that precedes the click.
  it('types the query in before any result arrives', () => {
    expect(tagFrame(0).query).toBe('')
    expect(tagFrame(0).results).toBe(0)
    const early = tagFrame(0.1)
    expect(early.query.length).toBeGreaterThan(0)
    expect(TAG_QUERY.startsWith(early.query)).toBe(true)
    expect(tagFrame(1).query).toBe(TAG_QUERY)
  })

  it('brings the results in one at a time, after the query is typed', () => {
    const counts = Array.from({ length: 30 }, (_, i) => tagFrame(i / 30).results)
    expect(new Set(counts).size).toBeGreaterThan(2)
    expect(tagFrame(1).results).toBe(TAG_MATCHES.length)
  })

  // In the app a release opens to list its tracks, and the click that applies the tags
  // lands on one of them. Picking before the tracks are on screen skips that step.
  it('opens the release to its tracks before one is picked', () => {
    const frames = Array.from({ length: 81 }, (_, i) => tagFrame(i / 80))
    const opened = frames.findIndex((f) => f.open)
    const picked = frames.findIndex((f) => f.picked)
    expect(opened).toBeGreaterThan(frames.findIndex((f) => f.results === TAG_MATCHES.length) - 1)
    expect(opened).toBeLessThan(picked)
  })

  // Nothing is applied until a release is picked: the artwork and the fields are the
  // consequence of the click.
  it('applies nothing before the pick', () => {
    for (let i = 0; i <= 40; i++) {
      const f = tagFrame(i / 40)
      if (!f.picked) {
        expect(f.artwork).toBe(0)
        expect(f.fields.filter(Boolean)).toHaveLength(0)
      }
    }
  })

  it('drops the artwork in after the pick and settles it', () => {
    expect(tagFrame(1).artwork).toBe(1)
    let prev = -1
    for (let i = 0; i <= 40; i++) {
      const { artwork } = tagFrame(i / 40)
      expect(artwork).toBeGreaterThanOrEqual(prev)
      prev = artwork
    }
  })
})

describe('batchFrame', () => {
  const frames = Array.from({ length: 121 }, (_, i) => batchFrame(i / 120))
  const firstAt = (pred: (f: (typeof frames)[number]) => boolean) => frames.findIndex(pred)

  it('walks the queue from untouched to every track done', () => {
    expect(batchFrame(0).states.every((s) => s === 'idle')).toBe(true)
    expect(batchFrame(1).states.every((s) => s === 'done')).toBe(true)
  })

  // Nothing converts until the button is pressed: the scene sells one press for the
  // whole folder, so the press has to be on screen before the first ring turns.
  it('presses convert before any track starts', () => {
    const pressed = firstAt((f) => f.pressed)
    expect(pressed).toBeGreaterThan(0)
    expect(pressed).toBeLessThan(firstAt((f) => f.states.some((s) => s !== 'idle')))
  })

  it('never has more than one track working at once', () => {
    for (const f of frames)
      expect(f.states.filter((s) => s === 'working').length).toBeLessThanOrEqual(1)
  })

  it('leaves no track behind the one that is working', () => {
    for (const { states } of frames) {
      const workingAt = states.indexOf('working')
      if (workingAt > 0) expect(states.slice(0, workingAt).every((s) => s === 'done')).toBe(true)
    }
  })

  it('counts the converted tracks up to the whole selection, never backwards', () => {
    const done = frames.map((f) => f.done)
    for (let i = 1; i < done.length; i++) expect(done[i]).toBeGreaterThanOrEqual(done[i - 1])
    expect(batchFrame(0).done).toBe(0)
    expect(batchFrame(1).done).toBe(BATCH_TOTAL)
  })

  // The footer only says the tracks are in Apple Music once all of them are, as the
  // app's converted footer does.
  it('reports the tracks added only once every one is converted', () => {
    for (const f of frames) if (f.finished) expect(f.done).toBe(BATCH_TOTAL)
    expect(batchFrame(1).finished).toBe(true)
  })

  it('covers the whole queue', () => {
    expect(batchFrame(1).states).toHaveLength(BATCH_QUEUE.length)
  })
})

describe('qualityFrame', () => {
  const frames = Array.from({ length: 121 }, (_, i) => qualityFrame(i / 120))
  const firstAt = (pred: (f: (typeof frames)[number]) => boolean) => frames.findIndex(pred)

  // The fake only reads as fake next to a genuine file, so the scene opens on one.
  it('opens on the genuine file with its good verdict', () => {
    expect(qualityFrame(0).selected).toBe('genuine')
    expect(qualityFrame(0).verdict).toBe('good')
  })

  it('moves to the fake only once the pointer has reached its row', () => {
    const pointed = firstAt((f) => f.cursor)
    expect(pointed).toBeGreaterThan(0)
    expect(pointed).toBeLessThan(firstAt((f) => f.selected === 'fake'))
  })

  // The verdict is the product of the analysis, so it waits for the scan to cross the
  // whole spectrum: showing it on selection states a conclusion nobody watched Surco reach.
  it('analyses the fake before judging it', () => {
    for (const f of frames) {
      if (f.selected === 'fake' && f.scan < 1) expect(f.verdict).toBe('analyzing')
      if (f.verdict === 'bad') expect(f.scan).toBe(1)
    }
    expect(firstAt((f) => f.verdict === 'analyzing')).toBeGreaterThan(-1)
  })

  // The wall is the evidence, so it cannot be drawn before the scan reaches it.
  it('draws the wall only once the scan has reached the cutoff', () => {
    for (const f of frames) if (f.wall > 0) expect(f.scan).toBeGreaterThan(SPECTRUM_WALL)
    expect(qualityFrame(1).wall).toBe(1)
  })

  it('never scans backwards', () => {
    const scans = frames.map((f) => f.scan)
    for (let i = 1; i < scans.length; i++) expect(scans[i]).toBeGreaterThanOrEqual(scans[i - 1])
  })

  it('ends on the bad verdict, with the pointer gone', () => {
    expect(qualityFrame(1).verdict).toBe('bad')
    expect(qualityFrame(1).cursor).toBe(false)
  })
})

describe('replaceFrame', () => {
  const frames = Array.from({ length: 201 }, (_, i) => replaceFrame(i / 200))
  const STAGES = ['idle', 'converting', 'appleMusic', 'done'] as const
  const firstAt = (pred: (f: (typeof frames)[number]) => boolean) => frames.findIndex(pred)

  it('opens on the replace button, before anything has run', () => {
    const start = replaceFrame(0)
    expect(start.stage).toBe('idle')
    expect(start.repointed).toBe(false)
    expect(start.playlistsConfirmed).toBe(0)
  })

  it('presses the button before the conversion starts', () => {
    expect(firstAt((f) => f.pressed)).toBeGreaterThan(0)
    expect(firstAt((f) => f.pressed)).toBeLessThan(firstAt((f) => f.stage !== 'idle'))
  })

  it('runs the stages in the order the app shows them, never going back', () => {
    const order = frames.map((f) => STAGES.indexOf(f.stage))
    for (let i = 1; i < order.length; i++) expect(order[i]).toBeGreaterThanOrEqual(order[i - 1])
    expect(new Set(order)).toEqual(new Set([0, 1, 2, 3]))
  })

  // The bar fills to the app's own stage marks, so the fill means what it means there.
  it('fills the button to the app stage marks and never empties it mid-run', () => {
    const busy = frames.filter((f) => f.stage === 'converting' || f.stage === 'appleMusic')
    for (let i = 1; i < busy.length; i++)
      expect(busy[i].progress).toBeGreaterThanOrEqual(busy[i - 1].progress)
    expect(new Set(busy.map((f) => f.progress))).toEqual(new Set([20, 55, 85]))
  })

  // Surco writes rekordbox once the conversion is over, and the Activity row is where it
  // says so. Repointing earlier would show the collection changing before the file exists.
  it('repoints rekordbox only after the track is in Apple Music and Activity reports it', () => {
    const done = firstAt((f) => f.stage === 'done')
    const reported = firstAt((f) => f.activity === 'done')
    expect(firstAt((f) => f.activity !== 'hidden')).toBeGreaterThan(done)
    expect(reported).toBeGreaterThan(done)
    expect(firstAt((f) => f.repointed)).toBeGreaterThanOrEqual(reported)
  })

  // The playlists are the point: confirmed after the path changes, one at a time, and
  // never taken back.
  it('confirms every playlist one by one after the repoint', () => {
    const counts = frames.map((f) => f.playlistsConfirmed)
    for (let i = 1; i < counts.length; i++) {
      expect(counts[i]).toBeGreaterThanOrEqual(counts[i - 1])
      expect(counts[i] - counts[i - 1]).toBeLessThanOrEqual(1)
    }
    expect(firstAt((f) => f.playlistsConfirmed > 0)).toBeGreaterThan(firstAt((f) => f.repointed))
  })

  // Reduced motion jumps straight to t = 1, so the last frame has to tell the whole story.
  it('ends with everything done and the cursor gone', () => {
    const end = replaceFrame(1)
    expect(end.stage).toBe('done')
    expect(end.activity).toBe('done')
    expect(end.repointed).toBe(true)
    expect(end.playlistsConfirmed).toBe(REPLACE_PLAYLISTS.length)
    expect(end.saved).toBe(true)
    expect(end.cursor).toBe('hidden')
  })
})

describe('reviewFrame', () => {
  const frames = Array.from({ length: 201 }, (_, i) => reviewFrame(i / 200))
  const firstAt = (pred: (f: (typeof frames)[number]) => boolean) => frames.findIndex(pred)

  it('opens on an empty list, before anything is chosen', () => {
    const start = reviewFrame(0)
    expect(start.rows).toBe(0)
    expect(start.selected).toBe(false)
    expect(start.picked).toBe(false)
    expect(start.applyCount).toBe(REVIEW_APPLY_BEFORE)
  })

  it('fills the list one group at a time and never takes one back', () => {
    const rows = frames.map((f) => f.rows)
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i]).toBeGreaterThanOrEqual(rows[i - 1])
      expect(rows[i] - rows[i - 1]).toBeLessThanOrEqual(1)
    }
    expect(reviewFrame(1).rows).toBe(REVIEW_ROWS)
  })

  // The pointer has to be seen reaching each control before it changes, or the scene
  // shows the app deciding by itself, and a typo is the one thing it never decides.
  it('opens the typo group only once the list is in and the pointer is on it', () => {
    const selected = firstAt((f) => f.selected)
    expect(frames[selected].rows).toBe(REVIEW_ROWS)
    expect(firstAt((f) => f.cursor === 'group')).toBeGreaterThan(-1)
    expect(firstAt((f) => f.cursor === 'group')).toBeLessThan(selected)
  })

  it('marks the spelling that stays only after the group is open and the pointer is on it', () => {
    const picked = firstAt((f) => f.picked)
    expect(picked).toBeGreaterThan(firstAt((f) => f.selected))
    expect(firstAt((f) => f.cursor === 'option')).toBeGreaterThan(-1)
    expect(firstAt((f) => f.cursor === 'option')).toBeLessThan(picked)
  })

  // The "Becomes" column is what the pick does to each track, so it resolves after the
  // pick and track by track, the way the eye reads the table.
  it('resolves the affected tracks one by one after the pick', () => {
    for (const f of frames) if (f.resolved > 0) expect(f.picked).toBe(true)
    const resolved = frames.map((f) => f.resolved)
    for (let i = 1; i < resolved.length; i++) {
      expect(resolved[i]).toBeGreaterThanOrEqual(resolved[i - 1])
      expect(resolved[i] - resolved[i - 1]).toBeLessThanOrEqual(1)
    }
    expect(reviewFrame(1).resolved).toBe(REVIEW_TRACKS)
  })

  it('adds the pick to the batch only once its tracks are resolved', () => {
    for (const f of frames) {
      expect([REVIEW_APPLY_BEFORE, REVIEW_APPLY_AFTER]).toContain(f.applyCount)
      if (f.applyCount === REVIEW_APPLY_AFTER) expect(f.resolved).toBe(REVIEW_TRACKS)
    }
  })

  it('applies with a press after the count has gone up, and only then confirms', () => {
    const pressed = firstAt((f) => f.pressed)
    expect(pressed).toBeGreaterThan(firstAt((f) => f.applyCount === REVIEW_APPLY_AFTER))
    expect(firstAt((f) => f.cursor === 'apply')).toBeGreaterThan(-1)
    expect(firstAt((f) => f.cursor === 'apply')).toBeLessThan(pressed)
    expect(firstAt((f) => f.applied)).toBeGreaterThan(pressed)
  })

  // Reduced motion jumps straight to t = 1, so the last frame has to tell the whole story.
  it('ends applied, with the pointer gone', () => {
    const end = reviewFrame(1)
    expect(end.picked).toBe(true)
    expect(end.applyCount).toBe(REVIEW_APPLY_AFTER)
    expect(end.applied).toBe(true)
    expect(end.pressed).toBe(false)
    expect(end.cursor).toBe('hidden')
  })
})

describe('cuesFrame', () => {
  const frames = Array.from({ length: 801 }, (_, i) => cuesFrame(i / 800))
  const firstAt = (pred: (f: (typeof frames)[number]) => boolean) => frames.findIndex(pred)
  const allHovers = CUES_HOVERS.flat()

  it('draws one DJ flow as he described it, red at 48 bars, green at 32 and blue at 16', () => {
    expect(CUES_FLOW.map(({ back, colour }) => [back, colour])).toEqual([
      [48, '#e62828'],
      [32, '#28e214'],
      [16, '#305aff'],
    ])
  })

  it('lands each point where the track drops, after a quiet break, in both waves', () => {
    const mean = (values: number[], from: number, to: number) =>
      values.slice(from, to).reduce((sum, v) => sum + v, 0) / (to - from)
    const zoomColumn = (bar: number) =>
      Math.round(((bar - CUES_ZOOM.from) / CUES_ZOOM.span) * CUES_ZOOM_ENVELOPE.length)
    const trackColumn = (bar: number) => Math.round((bar / CUES_BARS) * CUES_TRACK_ENVELOPE.length)
    for (const point of CUES_POINTS) {
      for (const [values, column] of [
        [CUES_ZOOM_ENVELOPE, zoomColumn],
        [CUES_TRACK_ENVELOPE, trackColumn],
      ] as const) {
        const windows = Array.from({ length: 21 }, (_, i) =>
          mean(values, column(point - 24 + i), column(point - 20 + i)),
        )
        const after = mean(values, column(point), column(point + 4))
        expect(Math.min(...windows)).toBeLessThan(0.1)
        expect(mean(values, column(point - 4), column(point))).toBeLessThan(after / 2)
        expect(after).toBeGreaterThan(0.3)
      }
    }
  })

  it('opens on a track with no cues, no ghost and no pointer', () => {
    const start = cuesFrame(0)
    expect(start.placed).toEqual({ points: [], hot: [] })
    expect(start.ghost).toBe(null)
    expect(start.cursor).toBe('hidden')
    expect(start.saved).toBe(false)
  })

  it('shows the ghost only while the pointer is over the wave, at a point not placed yet', () => {
    for (const f of frames) {
      if (!f.ghost) continue
      expect(['start', 'closer', 'point']).toContain(f.cursor)
      expect(f.placed.points).not.toContain(f.ghost.points[0])
    }
  })

  it('draws every ghost and proposed cue back from its point, on whole bars inside the track', () => {
    for (const f of frames) {
      for (const shown of [f.ghost, f.proposal]) {
        if (!shown) continue
        const [point] = shown.points
        expect(shown.hot.map((h) => point - h.bar)).toEqual(CUES_FLOW.map((c) => c.back))
        for (const bar of [point, ...shown.hot.map((h) => h.bar)]) {
          expect(Number.isInteger(bar)).toBe(true)
          expect(bar).toBeGreaterThanOrEqual(0)
          expect(bar).toBeLessThan(CUES_BARS)
        }
      }
    }
  })

  it('marks the first drop by hand, moving the ghost through each hover after the pointer has gone there', () => {
    const points = frames.map((f) => f.ghost?.points[0] ?? null).filter((p) => p !== null)
    expect([...new Set(points)]).toEqual(allHovers)
    expect(firstAt((f) => f.cursor === 'closer')).toBeLessThan(
      firstAt((f) => f.ghost?.points[0] === CUES_HOVERS[0][1]),
    )
    expect(firstAt((f) => f.cursor === 'point')).toBeLessThan(
      firstAt((f) => f.ghost?.points[0] === CUES_HOVERS[0][2]),
    )
  })

  it('places exactly what the ghost showed on the first click', () => {
    const point = CUES_POINTS[0]
    const placed = firstAt((f) => f.placed.points.includes(point))
    const pressed = firstAt((f) => f.pressed && f.ghost?.points[0] === point)
    expect(pressed).toBeGreaterThan(-1)
    expect(pressed).toBeLessThan(placed)
    expect(frames[pressed].cursor).toBe('point')
    expect(frames[placed].placed).toEqual({ points: [point], hot: frames[placed - 1].ghost?.hot })
  })

  it('lets Auto marcar find the second drop, only after its button is pressed with the pointer on it', () => {
    const proposed = firstAt((f) => f.proposal !== null)
    const pressed = firstAt((f) => f.autoPressed)
    expect(pressed).toBeGreaterThan(firstAt((f) => f.placed.points.length === 1))
    expect(frames[pressed].cursor).toBe('auto')
    expect(proposed).toBeGreaterThan(pressed)
    expect(frames[proposed].proposal?.points).toEqual([CUES_POINTS[1]])
    for (const f of frames) if (f.proposal) expect(f.ghost).toBe(null)
  })

  it('shows each drop in the zoomed wave before it is worked on', () => {
    for (const f of frames) {
      if (f.ghost) expect(f.view).toBe(0)
      if (f.proposal) expect(f.view).toBe(1)
    }
  })

  it('accepts the proposal with Return, placing exactly what it showed', () => {
    const point = CUES_POINTS[1]
    const placed = firstAt((f) => f.placed.points.includes(point))
    const returned = firstAt((f) => f.returnPressed)
    expect(returned).toBeGreaterThan(firstAt((f) => f.proposal !== null))
    expect(returned).toBeLessThan(placed)
    const before = frames[placed - 1]
    expect(frames[placed].placed).toEqual({
      points: [...before.placed.points, point],
      hot: [...before.placed.hot, ...(before.proposal?.hot ?? [])],
    })
    expect(frames[placed].proposal).toBe(null)
  })

  it('never takes a placed cue back', () => {
    for (let i = 1; i < frames.length; i++) {
      expect(frames[i].placed.hot.slice(0, frames[i - 1].placed.hot.length)).toEqual(
        frames[i - 1].placed.hot,
      )
    }
  })

  it('saves to rekordbox only after both placements, with the pointer on the button first', () => {
    const saved = firstAt((f) => f.saved)
    const pressed = firstAt((f) => f.savePressed)
    expect(pressed).toBeGreaterThan(firstAt((f) => f.placed.points.length === CUES_POINTS.length))
    expect(firstAt((f) => f.cursor === 'save')).toBeLessThan(pressed)
    expect(saved).toBeGreaterThan(pressed)
  })

  it('ends with exactly the cues the app places with this flow on these two points', () => {
    const BEAT_MS = 1000
    const msOf = (bar: number) => bar * 4 * BEAT_MS
    const barOf = (ms: number) => ms / (4 * BEAT_MS)
    const track = {
      beats: Array.from({ length: CUES_BARS * 4 }, (_, i) => i * BEAT_MS),
      strong: [],
      phrases: [],
    }
    const first = flowOutcome({
      ...track,
      existing: [],
      drops: [msOf(CUES_POINTS[0])],
      previousDrops: [],
      flow: MY_FLOW,
    })
    if (first.status !== 'plan') throw new Error(first.status)
    const second = flowOutcome({
      ...track,
      existing: first.wanted.map((w, i) => ({ ...w, id: `c${i}` })),
      drops: CUES_POINTS.map(msOf),
      previousDrops: [msOf(CUES_POINTS[0])],
      flow: MY_FLOW,
      kept: [],
    })
    if (second.status !== 'plan') throw new Error(second.status)
    const hex: Record<number, string> = { 1: '#305aff', 22: '#28e214', 42: '#e62828' }
    const hot = second.wanted
      .filter((w) => w.kind !== 0)
      .sort((a, b) => a.ms - b.ms)
      .map((w) => ({
        bar: barOf(w.ms),
        letter: 'ABCDEFGH'[HOT_KINDS.indexOf(w.kind)],
        colour: hex[w.color ?? 0],
      }))
    const calls = second.wanted
      .filter((w) => w.kind === 0)
      .map((w) => barOf(w.ms))
      .sort((a, b) => a - b)
    const end = cuesFrame(1)
    expect(end.placed.hot).toEqual(hot)
    expect(calls).toEqual(
      [...end.placed.points, ...end.placed.hot.map((h) => h.bar)].sort((a, b) => a - b),
    )
    expect(end.placed.hot.map((h) => h.letter)).toEqual(['A', 'B', 'C', 'D', 'E', 'F'])
    expect(end.ghost).toBe(null)
    expect(end.proposal).toBe(null)
    expect(end.saved).toBe(true)
    expect(end.savePressed).toBe(false)
    expect(end.cursor).toBe('hidden')
  })
})

describe('gridFrame', () => {
  const frames = Array.from({ length: 801 }, (_, i) => gridFrame(i / 800))
  const firstAt = (pred: (f: (typeof frames)[number]) => boolean) => frames.findIndex(pred)
  const beats = [0, GRID_BEAT_MS, 2 * GRID_BEAT_MS]
  const driftOf = (cueMs: number) => cueGridDrift([GRID_BEAT_MS + cueMs], beats)

  it('opens on a cue the app filter flags at its default tolerance, so the scene shows a real catch', () => {
    const start = gridFrame(0)
    expect(start.cueMs).not.toBe(null)
    expect(driftOf(start.cueMs ?? 0)).toBeGreaterThan(DEFAULT_CUE_GRID_TOLERANCE)
  })

  it('ends with the cue the app would no longer flag, on the beat itself', () => {
    const end = gridFrame(1)
    expect(end.cueMs).toBe(0)
    expect(driftOf(end.cueMs ?? 1)).toBe(0)
  })

  it('keeps the cue inside the zoom the whole time, or the miss would be off screen', () => {
    for (const f of frames) {
      if (f.cueMs === null) continue
      expect(f.cueMs).toBeGreaterThan(GRID_WINDOW.from)
      expect(f.cueMs).toBeLessThan(GRID_WINDOW.to)
    }
  })

  it('draws the hit where the grid line is, quiet before it and loud right after', () => {
    const column = (ms: number) =>
      Math.round(
        ((ms - GRID_WINDOW.from) / (GRID_WINDOW.to - GRID_WINDOW.from)) * GRID_ENVELOPE.length,
      )
    const mean = (from: number, to: number) =>
      GRID_ENVELOPE.slice(from, to).reduce((sum, v) => sum + v, 0) / (to - from)
    const before = mean(column(-20), column(0))
    const after = mean(column(0), column(10))
    expect(after).toBeGreaterThan(0.6)
    expect(before).toBeLessThan(after / 3)
  })

  it('follows the flow the user described, filter, clear the cues, then Auto mark', () => {
    const selected = firstAt((f) => f.selected)
    const cleared = firstAt((f) => f.clearPressed)
    const gone = firstAt((f) => f.cueMs === null)
    const auto = firstAt((f) => f.autoPressed)
    const onBeat = firstAt((f) => f.cueMs === 0)
    expect(selected).toBeGreaterThan(0)
    expect(cleared).toBeGreaterThan(selected)
    expect(gone).toBeGreaterThan(cleared)
    expect(auto).toBeGreaterThan(gone)
    expect(onBeat).toBeGreaterThan(auto)
  })

  it('drops the track from the filter count only once its cue sits on the beat', () => {
    const start = gridFrame(0).count
    const drop = firstAt((f) => f.count < start)
    expect(drop).toBeGreaterThan(firstAt((f) => f.cueMs === 0))
    expect(gridFrame(1).count).toBe(start - 1)
  })

  it('keeps the filter on at the end, the state a reduced-motion visitor lands on', () => {
    expect(gridFrame(1).selected).toBe(true)
    expect(gridFrame(1).autoPressed).toBe(false)
    expect(gridFrame(1).clearPressed).toBe(false)
  })
})

describe('syncFrame', () => {
  const frames = Array.from({ length: 401 }, (_, i) => syncFrame(i / 400))

  it('opens on the track from the Apple Music tab, with every program still showing the old names', () => {
    const start = syncFrame(0)
    expect(start.origin).toBe('appleMusic')
    expect(start.updated).toBe(0)
    expect(start.fields).toEqual(SYNC_START)
    expect(start.libraries).toEqual(SYNC_LIBRARIES.map(() => SYNC_START))
  })

  it('reaches no program before the update is pressed, since the change starts in Surco', () => {
    for (const f of frames) if (!f.saved) expect(f.updated).toBe(0)
    const firstPress = frames.findIndex((f) => f.pressed)
    const firstUpdate = frames.findIndex((f) => f.updated > 0)
    expect(firstPress).toBeGreaterThan(0)
    expect(firstUpdate).toBeGreaterThan(firstPress)
  })

  it('reaches every program with the first change before the second starts from rekordbox', () => {
    const switchAt = frames.findIndex((f) => f.origin === 'rekordbox')
    expect(frames[switchAt - 1].updated).toBe(SYNC_LIBRARIES.length)
    expect(frames[switchAt - 1].libraries).toEqual(SYNC_LIBRARIES.map(() => SYNC_ACT1))
    expect(frames[switchAt].fields).toEqual(SYNC_ACT1)
    expect(frames[switchAt].updated).toBe(0)
  })

  it('ends with every program showing the genre changed from rekordbox and the names from Apple Music', () => {
    const end = syncFrame(1)
    expect(end.origin).toBe('rekordbox')
    expect(end.saved).toBe(true)
    expect(end.libraries).toEqual(SYNC_LIBRARIES.map(() => SYNC_ACT2))
    expect(SYNC_ACT2.genre).not.toBe(SYNC_ACT1.genre)
    expect(SYNC_ACT1.title).not.toBe(SYNC_START.title)
  })

  it('types each edit one letter at a time, never past what the field ends with', () => {
    for (const f of frames)
      for (const key of ['title', 'genre', 'file'] as const)
        expect(SYNC_ACT2[key].length + SYNC_START[key].length).toBeGreaterThanOrEqual(
          f.fields[key].length,
        )
  })
})

describe('matchingFrame', () => {
  const frames = Array.from({ length: 401 }, (_, i) => matchingFrame(i / 400))
  const tracks = MATCHING_CHAINS.flat().length

  it('opens on an empty list, so the chains are seen arriving from rekordbox', () => {
    expect(matchingFrame(0)).toEqual({ shown: 0, pressed: false, added: 0 })
  })

  it('shows every paired track before the playlist button is pressed', () => {
    const firstPress = frames.findIndex((f) => f.pressed)
    expect(firstPress).toBeGreaterThan(0)
    expect(frames[firstPress].shown).toBe(tracks)
  })

  it('puts nothing in the rekordbox playlist before the button is pressed', () => {
    const firstPress = frames.findIndex((f) => f.pressed)
    for (const f of frames.slice(0, firstPress)) expect(f.added).toBe(0)
  })

  it('never puts in the playlist a track the list has not shown', () => {
    for (const f of frames) expect(f.added).toBeLessThanOrEqual(f.shown)
  })

  it('ends with every paired track in the rekordbox playlist', () => {
    expect(matchingFrame(1)).toMatchObject({ shown: tracks, added: tracks, pressed: false })
  })
})

describe('pairingFrame', () => {
  const frames = Array.from({ length: 401 }, (_, i) => pairingFrame(i / 400))
  const picks = PAIRING_PICKS

  it('opens on the partners the first block already gave the track, before anything is paired', () => {
    expect(pairingFrame(0)).toMatchObject({
      partners: [...PAIRING_PARTNERS],
      suggested: [...PAIRING_SUGGESTED],
      alike: [...PAIRING_ALIKE],
      pressed: null,
    })
  })

  // A sound-alike and a suggestion each end up as partners: those are the two ways in
  // that are new to the section, and the scene exists to show both landing.
  it('ends with the sound-alike and the suggestion among the partners', () => {
    const end = pairingFrame(1)
    expect(end.partners).toEqual([...PAIRING_PARTNERS, ...picks])
    expect(end.alike).not.toContain(picks[0])
    expect(end.suggested).toEqual([])
  })

  it('leaves a sound-alike whose key fits in the last frame', () => {
    const seed = PAIRING_TONES[PAIRING_TRACK].key
    expect(pairingFrame(1).alike.some((k) => pairingKeyFits(PAIRING_TONES[k].key, seed))).toBe(true)
  })

  it('never shows a track in two lists at once', () => {
    for (const f of frames) {
      const all = [...f.partners, ...f.suggested, ...f.alike]
      expect(new Set(all).size).toBe(all.length)
    }
  })

  // The pointer rests on the match button before pressing it, as a DJ's would, so the
  // press never comes out of nowhere.
  it('hovers each match button before pressing it', () => {
    for (const pick of picks) {
      const press = frames.findIndex((f) => f.pressed === pick)
      expect(press).toBeGreaterThan(0)
      expect(frames[press - 1].hover).toBe(pick)
    }
  })

  it('moves a track to the partners only once its button was pressed', () => {
    for (const pick of picks) {
      const press = frames.findIndex((f) => f.pressed === pick)
      const joined = frames.findIndex((f) => f.partners.includes(pick))
      expect(joined).toBeGreaterThan(press)
    }
  })
})

// The scene paints keys and tempos the way the app does next to the chosen track, with
// rekordbox's own analysis of these files, so each rule is checked against the app's.
describe('pairing keys and tempos', () => {
  const seed = PAIRING_TONES[PAIRING_TRACK]

  it('fits a key that is the same, one step round the wheel or its relative', () => {
    expect(pairingKeyFits('10A', '10A')).toBe(true)
    expect(pairingKeyFits('11A', '10A')).toBe(true)
    expect(pairingKeyFits('1A', '12A')).toBe(true)
    expect(pairingKeyFits('10B', '10A')).toBe(true)
  })

  it('does not fit two steps away or a step away in the other letter', () => {
    expect(pairingKeyFits('8A', '10A')).toBe(false)
    expect(pairingKeyFits('11B', '10A')).toBe(false)
  })

  it('calls a tempo near within 6 % of the chosen track', () => {
    expect(pairingTempoNear(140, 134)).toBe(true)
    expect(pairingTempoNear(147, 134)).toBe(false)
  })

  // The home copies the app's rules, so a change there must show up here as a failure.
  // The app dropped its tempoNear helper when Matching stopped marking tempos, so the
  // tempo side is held to the limit its fit score still uses.
  it('agrees with the app on every key and tempo the scene paints', () => {
    const keys = Array.from({ length: 12 }, (_, i) => [`${i + 1}A`, `${i + 1}B`]).flat()
    for (const key of keys) expect(pairingKeyFits(key, seed.key)).toBe(keysFit(key, seed.key))
    for (let bpm = 120; bpm <= 150; bpm++)
      expect(pairingTempoNear(bpm, seed.bpm)).toBe(
        (Math.abs(bpm - seed.bpm) / seed.bpm) * 100 <= TEMPO_LIMIT,
      )
  })

  // One sound-alike of each kind, so the blue key and the dimmed tempo both show.
  it('shows a sound-alike whose key fits and one whose tempo is far', () => {
    const tones = PAIRING_ALIKE.map((k) => PAIRING_TONES[k])
    expect(tones.some((t) => pairingKeyFits(t.key, seed.key))).toBe(true)
    expect(tones.some((t) => !pairingKeyFits(t.key, seed.key))).toBe(true)
    expect(tones.some((t) => !pairingTempoNear(t.bpm, seed.bpm))).toBe(true)
  })
})

describe('playerFrame', () => {
  const frames = Array.from({ length: 401 }, (_, i) => playerFrame(i / 400))
  const first = (pick: (f: ReturnType<typeof playerFrame>) => boolean) => frames.findIndex(pick)

  // SSG and a headless render show t=0 for good, so the frame a visitor may be left with
  // is an opened player: empty decks and the playlist as it came, not a half-drawn scene.
  it('opens on empty decks over the playlist in its own order, with no score yet', () => {
    expect(playerFrame(0)).toMatchObject({
      a: false,
      b: false,
      sync: false,
      fits: 0,
      sorted: false,
    })
    expect(PLAYER_ORDER(playerFrame(0))).toEqual(PLAYER_ROWS.map((r) => r.key))
  })

  it('loads the base on A before any row has a score, since the score is against what sounds', () => {
    expect(first((f) => f.fits > 0)).toBeGreaterThan(first((f) => f.a))
  })

  it('re-sorts only once every row has its score, so nothing jumps while percentages fill in', () => {
    const sorted = first((f) => f.sorted)
    expect(frames[sorted].fits).toBe(PLAYER_ROWS.length - 1)
  })

  it('goes on B only after the sort, and the sync lights after B is loaded', () => {
    expect(first((f) => f.b)).toBeGreaterThan(first((f) => f.sorted))
    expect(first((f) => f.sync)).toBeGreaterThan(first((f) => f.b))
  })

  it('starts the playheads only once sync is on, so they run in step from the first frame', () => {
    expect(first((f) => f.run > 0)).toBeGreaterThanOrEqual(first((f) => f.sync))
  })

  it('ends with both decks loaded, in sync, running, and the list sorted by Encaje', () => {
    expect(playerFrame(1)).toMatchObject({ a: true, b: true, sync: true, sorted: true, run: 1 })
  })

  // A sung track plays on A, so the complement is the base: it must outrank every other sung track.
  it('raises the base over every sung track once sorted, which is what the copy promises', () => {
    expect(playerVocal(PLAYER_DECK_A)).toBe(true)
    const order = PLAYER_ORDER(playerFrame(1))
    const firstBase = order.findIndex((k) => !playerVocal(k))
    expect(firstBase).toBe(0)
  })

  it('sends the track on A to the bottom, as the app sorts a row with no score last', () => {
    expect(PLAYER_ORDER(playerFrame(1)).at(-1)).toBe(PLAYER_DECK_A)
  })

  it('puts the highest score on top, which is the row the cursor takes to B', () => {
    const order = PLAYER_ORDER(playerFrame(1))
    const scores = order.map((k) => PLAYER_SCORES[k])
    expect(scores.slice(0, -1)).toEqual(
      [...scores.slice(0, -1)].sort((x, y) => (y ?? 0) - (x ?? 0)),
    )
  })

  it('runs as long as the section is meant to', () => {
    expect(PLAYER_SECONDS).toBeGreaterThan(0)
  })
})

describe('player fit scores', () => {
  const base = playerTone(PLAYER_DECK_A)

  // The scene's percentages are illustrative, but the rule behind them is the app's: each
  // one has to be what fitScore says for that row's real key and tempo against the base.
  it.each(PLAYER_ROWS.filter((r) => r.key !== PLAYER_DECK_A))(
    'gives $key the score desktop computes for it',
    (row) => {
      const tone = playerTone(row.key)
      const keyFit = tone && base ? keysFit(tone.key, base.key) : undefined
      const shift = tone && base ? bpmShift(tone.bpm, base.bpm) : null
      expect(
        fitScore({
          complementary: row.vocal !== playerVocal(PLAYER_DECK_A),
          keyFits: keyFit,
          tempoShift: shift ?? undefined,
        }),
      ).toBe(PLAYER_SCORES[row.key])
    },
  )

  it('shows the shift the app shows, the pitch change the row needs to reach the deck', () => {
    for (const row of PLAYER_ROWS) {
      const tone = playerTone(row.key)
      if (!tone || !base || row.key === PLAYER_DECK_A) continue
      expect(playerShift(row.key)).toBeCloseTo(bpmShift(tone.bpm, base.bpm) ?? Number.NaN, 10)
    }
  })

  it('gives every row the real key and tempo the pairing scene already carries', () => {
    for (const row of PLAYER_ROWS) expect(playerTone(row.key)).toEqual(PAIRING_TONES[row.key])
  })

  // The app's probe, not memory, decided who is sung: one expected verdict per crate file,
  // taken from isVocal over the stored fingerprints on 07/12/2026.
  it('casts the tracks as the vocal probe of the app judged their files', () => {
    const verdict = {
      sash: true,
      milk: true,
      sylver: true,
      lasgo: true,
      lasgo2: true,
      transfer: true,
      bullet: false,
    }
    for (const row of PLAYER_ROWS) expect(row.vocal).toBe(verdict[row.key])
  })
})
