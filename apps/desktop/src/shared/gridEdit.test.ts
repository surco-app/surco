import { describe, expect, it, vi } from 'vitest'
import {
  autoFitGrid,
  carryOntoGrid,
  detectedBeatNear,
  downbeatAt,
  type EditableGrid,
  editAt,
  editableGridOf,
  fitGrid,
  type GridFit,
  gridBeats,
  gridFingerprint,
  gridLayingOf,
  gridOffsets,
  gridTempos,
  isTouchUp,
  linesCarriedOver,
  pinGrid,
  queuedGridOf,
  readsOnOwnLines,
  retempoGrid,
  sameGrid,
  scaleGrid,
  shiftGrid,
  toggleAnchor,
} from './gridEdit'
import { basicGridEngine } from './gridEngine/basic'
import type { GridEngine } from './gridEngine/engine'
import { fixtureGridEngine } from './gridEngine/fixture'

const drawn = (grid: EditableGrid, durationMs: number) =>
  gridBeats(grid, durationMs).map((b) => b.ms)

const constantBeats = (bpm: number, from: number, count: number, firstBeat = 1) =>
  Array.from({ length: count }, (_, i) => ({
    ms: Math.round(from + (i * 60000) / bpm),
    beat: ((firstBeat - 1 + i) % 4) + 1,
  }))

describe('editableGridOf', () => {
  it('reads a constant rekordbox grid as its BPM and the first downbeat, so every edit starts from what the DJ has', () => {
    const grid = editableGridOf(constantBeats(150, 46, 400))
    expect(grid?.bpm).toBeCloseTo(150, 3)
    expect(grid?.anchorMs).toBe(46)
  })

  it('keeps the hundredth of a BPM that rekordbox stores, because a 0.01 error is the drift the DJ came to fix', () => {
    expect(editableGridOf(constantBeats(150.04, 46, 400))?.bpm).toBeCloseTo(150.04, 3)
  })

  it('keeps the fractions of a BPM that Traktor and Engine store, since rounding them drifts the grid 10 ms over a track', () => {
    expect(editableGridOf(constantBeats(127.9966, 46, 760))?.bpm).toBeCloseTo(127.9966, 3)
  })

  it('keeps bars that restart mid-track as a second zone, so the DJ downbeat is never renumbered', () => {
    const beats = constantBeats(150, 46, 400)
    const restarted = beats.map((b, i) => (i < 200 ? b : { ...b, beat: ((i + 1) % 4) + 1 }))
    const grid = editableGridOf(restarted)
    expect(grid?.zones).toHaveLength(1)
    expect(gridBeats(grid as EditableGrid, 400 * 400).map((b) => b.beat)).toEqual(
      restarted.map((b) => b.beat),
    )
  })

  it('anchors on the first downbeat even when the grid starts mid-bar', () => {
    expect(editableGridOf(constantBeats(150, 46, 400, 3))?.anchorMs).toBe(846)
  })

  it('keeps a grid with two tempos as two zones, because flattening it would erase work the DJ did by hand', () => {
    const first = constantBeats(150, 46, 200)
    const last = first[first.length - 1].ms
    const second = constantBeats(140, last + 60000 / 140, 200, 1)
    const grid = editableGridOf([...first, ...second])
    expect(grid?.bpm).toBeCloseTo(150, 2)
    expect(grid?.zones?.[0].bpm).toBeCloseTo(140, 2)
  })

  it('refuses fewer than two beats, since there is no tempo to read', () => {
    expect(editableGridOf([{ ms: 46, beat: 1 }])).toBeNull()
    expect(editableGridOf([])).toBeNull()
  })
})

describe('gridBeats', () => {
  it('draws the beats the program would draw, numbered within the bar', () => {
    const beats = gridBeats({ bpm: 150, anchorMs: 46 }, 2000)
    expect(beats.map((b) => b.ms)).toEqual([46, 446, 846, 1246, 1646])
    expect(beats.map((b) => b.beat)).toEqual([1, 2, 3, 4, 1])
  })

  it('keeps the bar numbering when the anchor is moved before the start of the track', () => {
    const beats = gridBeats({ bpm: 150, anchorMs: -354 }, 1000)
    expect(beats[0]).toEqual({ ms: 46, beat: 2 })
  })
})

describe('shiftGrid', () => {
  it('moves the whole grid without touching the tempo', () => {
    expect(shiftGrid({ bpm: 150, anchorMs: 46 }, -10)).toEqual({ bpm: 150, anchorMs: 36 })
  })
})

describe('retempoGrid', () => {
  it('keeps the beat nearest the playhead where it is, so what the DJ is looking at does not jump', () => {
    const grid = retempoGrid({ bpm: 150, anchorMs: 0 }, 149.99, 4000)
    expect(grid).not.toBeNull()
    const nearest = gridBeats(grid as NonNullable<typeof grid>, 10000).reduce((a, b) =>
      Math.abs(b.ms - 4000) < Math.abs(a.ms - 4000) ? b : a,
    )
    expect(Math.abs(nearest.ms - 4000)).toBeLessThanOrEqual(0.5)
    expect(nearest.beat).toBe(3)
  })

  it('refuses a tempo outside 40 to 300 BPM', () => {
    expect(retempoGrid({ bpm: 150, anchorMs: 0 }, 301, 0)).toBeNull()
    expect(retempoGrid({ bpm: 150, anchorMs: 0 }, 39, 0)).toBeNull()
  })
})

describe('downbeatAt', () => {
  it('puts a downbeat exactly at the playhead', () => {
    const beats = gridBeats(downbeatAt({ bpm: 150, anchorMs: 46 }, 1000), 3000)
    expect(beats).toContainEqual({ ms: 1000, beat: 1 })
  })
})

describe('fitGrid', () => {
  it('lands on the detected beats but keeps the DJ downbeat nearest the old one, since the detector cannot find the bar', () => {
    expect(fitGrid({ bpm: 150, anchorMs: 46 }, { bpm: 150, firstMs: 10 })).toEqual({
      bpm: 150,
      anchorMs: 10,
    })
    expect(fitGrid({ bpm: 150, anchorMs: 1246 }, { bpm: 150, firstMs: 10 }).anchorMs).toBe(1210)
  })

  it('takes the detected BPM when it is within 1% of the DJ one', () => {
    expect(fitGrid({ bpm: 150, anchorMs: 46 }, { bpm: 150.04, firstMs: 10 }).bpm).toBe(150.04)
  })

  it('keeps the DJ BPM when the detector found double or half, and only fixes the phase', () => {
    const grid = fitGrid({ bpm: 150, anchorMs: 46 }, { bpm: 300, firstMs: 10 })
    expect(grid.bpm).toBe(150)
    expect(grid.anchorMs).toBe(10)
  })
})

describe('Auto on a grid at another tempo than Surco hears', () => {
  // Bump In Car: rekordbox counts 75 BPM and Surco hears 150, so every other beat Surco hears has
  // no line. Measured from one of those, the grid moved half of its own beat onto the hat.
  it('lands a half-time grid on the kick nearest its lines, not on the beat in between that only Surco counts', () => {
    const grid = { bpm: 75, anchorMs: 446 }
    const fit = { bpm: 150, firstMs: 42.3 }
    const fitted = autoFitGrid(grid, fit, 0, drawn(grid, 60000), true)
    expect(fitted.bpm).toBe(75)
    expect(fitted.anchorMs).toBeCloseTo(442.3, 6)
  })

  // Someday: rekordbox counts 159.54 and Surco hears 79.77. A kick Surco hears half a rekordbox
  // beat from the lines is the off-beat question Auto leaves to the program, at either tempo.
  it('keeps a double-time grid on its own half of the beat, as it does when the tempos agree', () => {
    const grid = { bpm: 160, anchorMs: 100 }
    const fit = { bpm: 80, firstMs: 100 + 187.5 + 3.8 }
    const fitted = autoFitGrid(grid, fit, 0, drawn(grid, 60000), true)
    expect(fitted.bpm).toBe(160)
    expect(fitted.anchorMs).toBeCloseTo(103.8, 6)
  })

  // Love: rekordbox counts 136 and Surco heard 181.33, four thirds of it. Where Surco hears a
  // beat says nothing about a grid at another tempo, and Auto moved a good grid 58 ms.
  it('leaves the grid alone when the tempo Surco hears is neither its own nor double or half of it', () => {
    const grid = { bpm: 136, anchorMs: 200 }
    const fit = { bpm: 181.33, firstMs: 257.9 }
    expect(autoFitGrid(grid, fit, 0, drawn(grid, 60000), true)).toEqual(grid)
    expect(autoFitGrid(grid, fit, 0, drawn(grid, 60000), false)).toEqual(grid)
    expect(fitGrid(grid, fit, 0, drawn(grid, 60000))).toEqual(grid)
  })

  // An intro at 100 and the body at 128, which is what Surco hears: judged by the intro's tempo
  // alone, Auto did nothing on the body under the playhead.
  it('fits the zone under the playhead when Surco hears its tempo, whatever the first zone counts', () => {
    const grid = {
      bpm: 100,
      anchorMs: 0,
      zones: [{ fromMs: 60000, bpm: 128, anchorMs: 60000 }],
    }
    const fit = { bpm: 128, firstMs: 60000 + 12 - 128 * 468.75 }
    const fitted = autoFitGrid(grid, fit, 90000, [], false)
    expect(fitted.bpm).toBe(100)
    expect(fitted.anchorMs).toBe(0)
    expect(fitted.zones?.[0].anchorMs).toBeCloseTo(60012, 6)
  })

  // A short intro at 136 and the track at 138: with zones Auto lays the whole grid anew at the
  // tempo heard, so the body vouches for it even when the first zone does not.
  it('lays a zoned grid anew when any of its zones counts the tempo Surco hears', () => {
    const grid = {
      bpm: 136,
      anchorMs: 0,
      zones: [{ fromMs: 30000, bpm: 138, anchorMs: 30000 }],
    }
    const fit = { bpm: 138, firstMs: 7 }
    const fitted = autoFitGrid(grid, fit, 0, [], true)
    expect(fitted.bpm).toBeCloseTo(138, 6)
    expect(fitted.zones).toBeUndefined()
  })

  // The editor and the batch tell "Auto left it alone" by getting the very grid they gave.
  it('hands back the very grid it was given when it leaves it alone, zone under the playhead included', () => {
    const grid = {
      bpm: 128,
      anchorMs: 0,
      zones: [{ fromMs: 60000, bpm: 100, anchorMs: 60000 }],
    }
    const fit = { bpm: 128, firstMs: 12 }
    expect(autoFitGrid(grid, fit, 90000, [], false)).toBe(grid)
  })

  it('keeps the zones of a grid it cannot judge, since dropping them would retime the rest of the track', () => {
    const grid = {
      bpm: 136,
      anchorMs: 200,
      zones: [{ fromMs: 120200, bpm: 138, anchorMs: 120200 }],
    }
    const fit = { bpm: 181.33, firstMs: 257.9 }
    expect(autoFitGrid(grid, fit, 0, drawn(grid, 240000), true)).toEqual(grid)
  })
})

describe('gridOffsets', () => {
  it('shows the same offset here and at the end for a shifted grid, the common case', () => {
    expect(
      gridOffsets(
        drawn({ bpm: 150, anchorMs: 46 }, 345000),
        { bpm: 150, firstMs: 0 },
        26500,
        345000,
      ),
    ).toEqual({
      hereMs: 46,
      endMs: 46,
    })
  })

  it('shows the offset growing towards the end when the BPM is a hundredth off, so the DJ knows to touch the tempo', () => {
    const { hereMs, endMs } = gridOffsets(
      drawn({ bpm: 150.01, anchorMs: 0 }, 345000),
      { bpm: 150, firstMs: 0 },
      0,
      345000,
    )
    expect(hereMs).toBe(0)
    expect(Math.abs(endMs + 23)).toBeLessThanOrEqual(1)
  })
})

describe('scaleGrid', () => {
  it('keeps the old downbeat a downbeat when doubling, so the bar stays where the DJ had it', () => {
    expect(scaleGrid({ bpm: 120, anchorMs: 0 }, 2)).toEqual({ bpm: 240, anchorMs: 0 })
  })

  it('turns the old beats 1 and 3 into the new 1 and 2 when halving', () => {
    const half = scaleGrid({ bpm: 120, anchorMs: 0 }, 0.5)
    expect(half).toEqual({ bpm: 60, anchorMs: 0 })
    expect(gridBeats(half as NonNullable<typeof half>, 4100).map((b) => b.ms)).toEqual([
      0, 1000, 2000, 3000, 4000,
    ])
  })

  it('refuses to leave 40 to 300 BPM', () => {
    expect(scaleGrid({ bpm: 175, anchorMs: 0 }, 2)).toBeNull()
    expect(scaleGrid({ bpm: 70, anchorMs: 0 }, 0.5)).toBeNull()
  })
})

describe('sameGrid', () => {
  it('treats a nudge and its reverse as no change, though the float sum is off by a hair', () => {
    expect(sameGrid({ bpm: 150, anchorMs: 0.1 + 1 - 1 }, { bpm: 150, anchorMs: 0.1 })).toBe(true)
    expect(sameGrid({ bpm: 150, anchorMs: 1 }, { bpm: 150, anchorMs: 0 })).toBe(false)
    expect(sameGrid(null, null)).toBe(true)
    expect(sameGrid({ bpm: 150, anchorMs: 0 }, null)).toBe(false)
  })
})

describe('gridFingerprint', () => {
  const beats = [
    { ms: 46, beat: 1 },
    { ms: 446, beat: 2 },
  ]

  it('stays the same for the same grid and changes when a beat moves a millisecond or is renumbered', () => {
    expect(gridFingerprint(beats)).toBe(gridFingerprint(beats.map((b) => ({ ...b }))))
    expect(gridFingerprint(beats)).not.toBe(gridFingerprint([beats[0], { ms: 447, beat: 2 }]))
    expect(gridFingerprint(beats)).not.toBe(gridFingerprint([beats[0], { ms: 446, beat: 3 }]))
  })

  it('is empty when there is no grid', () => {
    expect(gridFingerprint([])).toBe('')
  })
})

const windows = (fromMs: number, toMs: number, firstMs: number) =>
  Array.from({ length: Math.floor((toMs - fromMs) / 6400) + 1 }, (_, i) => ({
    ms: fromMs + i * 6400,
    firstMs,
  }))

describe('gridOffsets with the phase measured along the track', () => {
  const fit = {
    bpm: 150,
    firstMs: 0,
    phases: [...windows(3200, 60000, 25), ...windows(66400, 345000, 0)],
  }

  it('compares the grid with the beats near the playhead, not with one fit of the whole track', () => {
    expect(gridOffsets(drawn({ bpm: 150, anchorMs: 0 }, 345000), fit, 12000, 345000)).toEqual({
      hereMs: -25,
      endMs: 0,
    })
  })
})

describe('fitting around the playhead', () => {
  const fit = {
    bpm: 150,
    firstMs: 0,
    phases: [
      ...windows(3200, 60000, 25),
      ...windows(66400, 280000, 0),
      ...windows(286400, 345000, 200),
    ],
  }

  // Auto used to fit the five stretches nearest the playhead, so each press from another place
  // gave another grid (Miracle, 09/11). One tempo gets one answer from the whole track; a
  // spliced intro is fixed by opening a zone there and pressing Auto inside it.
  it('gives a grid of one tempo the same answer wherever the playhead is', () => {
    expect(fitGrid({ bpm: 150, anchorMs: 46 }, fit, 31000)).toEqual({ bpm: 150, anchorMs: 0 })
    expect(fitGrid({ bpm: 150, anchorMs: 46 }, fit, 199000)).toEqual({ bpm: 150, anchorMs: 0 })
  })

  it('fits a zone from the stretches inside it, so a spliced intro is fixed once a zone opens there', () => {
    const zoned = toggleAnchor({ bpm: 150, anchorMs: 46 }, 63000)
    const intro = fitGrid(zoned, fit, 31000)
    expect(intro.anchorMs).toBe(25)
    expect(fitGrid(intro, fit, 199000).zones?.[0].anchorMs).toBeCloseTo(0, 6)
  })

  it('ignores a stretch where the detector locked half a beat away, and uses the whole-track fit there', () => {
    expect(fitGrid({ bpm: 150, anchorMs: 46 }, fit, 300000).anchorMs).toBe(0)
    expect(gridOffsets(drawn({ bpm: 150, anchorMs: 0 }, 300000), fit, 300000, 300000)).toEqual({
      hereMs: 0,
      endMs: 0,
    })
  })
})

describe('zones', () => {
  const spliced = () => [
    ...constantBeats(150, 46, 300),
    ...constantBeats(150, 46 + 300 * 400 + 25, 500),
  ]

  it('reads a grid spliced in two as two zones instead of refusing it, so an edit with a moved intro can be fixed', () => {
    const grid = editableGridOf(spliced())
    expect(grid?.anchorMs).toBe(46)
    expect(grid?.zones).toHaveLength(1)
    expect(grid?.zones?.[0].fromMs).toBe(46 + 300 * 400 + 25)
    expect(grid?.zones?.[0].bpm).toBeCloseTo(150, 2)
  })

  it('draws each zone from its own anchor and ends a zone where the next begins', () => {
    const grid = editableGridOf(spliced())
    const beats = gridBeats(grid as EditableGrid, 800 * 400).map((b) => b.ms)
    expect(beats.slice(298, 302).map(Math.round)).toEqual([119246, 119646, 120071, 120471])
    expect(beats).toHaveLength(800)
  })

  it('straightens a grid rekordbox bent a few ms along the track, so a track the bad-grid filter flags can be fixed', () => {
    const bent = Array.from({ length: 694 }, (_, i) => ({
      ms: Math.round(425 + i * 457.47 + 14 * Math.cos((i / 693) * 2 * Math.PI)),
      beat: ((2 + i) % 4) + 1,
    }))
    const grid = editableGridOf(bent)
    expect(grid?.zones).toBeUndefined()
    expect(grid?.bpm).toBeCloseTo(60000 / 457.47, 2)
  })

  it('measures the offset against the lines drawn, so a bent grid shows where its beats really are', () => {
    const bent = Array.from({ length: 694 }, (_, i) =>
      Math.round(425 + i * 457.47 + 14 * Math.sin((i / 694) * 2 * Math.PI)),
    )
    const fit = { bpm: 60000 / 457.47, firstMs: 425 }
    expect(gridOffsets(bent, fit, 425 + 173 * 457.47, 320000).hereMs).toBe(14)
  })

  it('still refuses a grid too irregular to split into a few zones, like a live drummer analysed beat by beat', () => {
    const drifting = Array.from({ length: 200 }, (_, i) => ({
      ms: i * 400 + (i % 2) * 7,
      beat: (i % 4) + 1,
    }))
    expect(editableGridOf(drifting)).toBeNull()
  })

  it('opens a zone at the beat nearest the playhead without moving any beat, and closes it again there', () => {
    const one = { bpm: 150, anchorMs: 46 }
    const two = toggleAnchor(one, 40010)
    expect(two.zones?.map((z) => z.fromMs)).toEqual([40046])
    expect(gridBeats(two, 80000)).toEqual(gridBeats(one, 80000))
    expect(toggleAnchor(two, 40100)).toEqual(one)
  })

  it('applies an edit only to the zone under the playhead', () => {
    const two = toggleAnchor({ bpm: 150, anchorMs: 46 }, 40046)
    const moved = editAt(two, 60000, (z) => shiftGrid(z, 25))
    const beats = gridBeats(moved as EditableGrid, 80000)
    expect(beats.find((b) => b.ms > 20000 && b.ms < 20400)?.ms).toBe(20046)
    expect(beats.find((b) => b.ms > 60000 && b.ms < 60400)?.ms).toBe(60071)
  })

  it('compares zones too when deciding whether the grid changed', () => {
    const two = toggleAnchor({ bpm: 150, anchorMs: 46 }, 40046)
    expect(sameGrid(two, { bpm: 150, anchorMs: 46 })).toBe(false)
    expect(sameGrid(two, toggleAnchor({ bpm: 150, anchorMs: 46 }, 40046))).toBe(true)
  })

  it('measures the offset against the zone under each point', () => {
    const two = editAt(toggleAnchor({ bpm: 150, anchorMs: 0 }, 40000), 60000, (z) =>
      shiftGrid(z, 25),
    )
    expect(
      gridOffsets(drawn(two as EditableGrid, 100000), { bpm: 150, firstMs: 0 }, 10000, 100000),
    ).toEqual({
      hereMs: 0,
      endMs: 25,
    })
  })
})

describe('a stretch that disagrees with its neighbours', () => {
  const fit = {
    bpm: 150,
    firstMs: 0,
    phases: [{ ms: 6900, firstMs: 338 }, ...windows(34300, 345000, 0)],
  }

  it('does not anchor Auto on one stretch that disagrees with the ones around it, since the detector misreads quiet intros', () => {
    expect(fitGrid({ bpm: 150, anchorMs: 46 }, fit, 0).anchorMs).toBe(0)
  })

  it('does not bend the tempo Auto picks because of that stretch, so the end of the track stays on the beat', () => {
    expect(fitGrid({ bpm: 150, anchorMs: 46 }, fit, 0).bpm).toBe(150)
  })

  it('reads the offset at the playhead from the stretches around it, not from that one', () => {
    expect(gridOffsets(drawn({ bpm: 150, anchorMs: 46 }, 345000), fit, 0, 345000).hereMs).toBe(46)
  })
})

describe('fitting the tempo from the drift along the track', () => {
  const drifting = {
    bpm: 124,
    firstMs: 0,
    phases: Array.from({ length: 40 }, (_, i) => {
      const ms = 3200 + i * 7500
      return { ms, firstMs: (ms * 15) / 300000 }
    }),
  }

  it('corrects the BPM the detector guessed when its beats drift steadily, so Auto never opens the end of the track', () => {
    const fitted = fitGrid({ bpm: 124, anchorMs: 0 }, drifting, 25000)
    const { hereMs, endMs } = gridOffsets(drawn(fitted, 300000), drifting, 25000, 300000)
    expect(Math.abs(hereMs)).toBeLessThanOrEqual(1)
    expect(Math.abs(endMs)).toBeLessThanOrEqual(1)
  })
})

describe('pinGrid', () => {
  const TRUE_BPM = 150
  const kick = (k: number) => 24 + (k * 60000) / TRUE_BPM
  const nearest = (grid: EditableGrid, ms: number) =>
    Math.min(...drawn(grid, 345000).map((b) => Math.abs(b - ms)))
  const shifted = { bpm: 149.95, anchorMs: 24 + 46 }

  // The usual bad grid is only shifted: one pin on a kick has to put the whole grid there
  // without touching a tempo that was already right.
  it('moves the whole grid onto the first pinned beat and keeps its tempo', () => {
    const pinned = pinGrid(shifted, [], kick(75), true) as EditableGrid
    expect(nearest(pinned, kick(75))).toBeLessThan(0.01)
    expect(pinned.bpm).toBe(149.95)
  })

  // A wrong tempo opens the grid along the track. Counting the beats between two pins far
  // apart gives the tempo exactly, so the DJ never nudges ±0.01 and checks the end again.
  it('takes the tempo from the beats between two pins, so the grid lands on every kick between and beyond', () => {
    const first = pinGrid(shifted, [], kick(75), true) as EditableGrid
    const second = pinGrid(first, [kick(75)], kick(825), true) as EditableGrid
    expect(second.bpm).toBeCloseTo(TRUE_BPM, 6)
    for (const k of [0, 75, 400, 825, 850]) expect(nearest(second, kick(k))).toBeLessThan(0.01)
  })

  it('opens a zone at the last pin when a third one lands on another tempo, keeping the part already fixed', () => {
    const first = pinGrid(shifted, [], kick(75), true) as EditableGrid
    const second = pinGrid(first, [kick(75)], kick(825), true) as EditableGrid
    const third = pinGrid(second, [kick(75), kick(825)], kick(825) + 20 * 405, true) as EditableGrid
    expect(third.zones).toHaveLength(1)
    expect(third.zones?.[0].fromMs).toBeCloseTo(kick(825), 6)
    expect(third.zones?.[0].bpm).toBeCloseTo(60000 / 405, 6)
    expect(third.bpm).toBeCloseTo(TRUE_BPM, 6)
  })

  it('keeps one tempo where the program has no zones, bending around the nearest pin instead', () => {
    const first = pinGrid(shifted, [], kick(75), false) as EditableGrid
    const second = pinGrid(first, [kick(75)], kick(825), false) as EditableGrid
    const third = pinGrid(
      second,
      [kick(75), kick(825)],
      kick(825) + 20 * 405,
      false,
    ) as EditableGrid
    expect(third.zones).toBeUndefined()
  })

  it('refuses a second pin on the beat of the first, which gives no tempo', () => {
    const first = pinGrid(shifted, [], kick(75), true) as EditableGrid
    expect(pinGrid(first, [kick(75)], kick(75) + 3, true)).toBeNull()
  })
})

describe('detectedBeatNear', () => {
  it('gives the beat the detector heard nearest a moment, so a pin lands on the kick and not where the click fell', () => {
    expect(detectedBeatNear({ bpm: 120, firstMs: 130 }, 10400, [])).toBe(10630)
    expect(detectedBeatNear({ bpm: 120, firstMs: 130 }, 10100, [])).toBe(10130)
  })

  // On Onirik the detector hears the offbeat, so pinning the beat it heard put the grid half
  // a beat off the kick. Of the beat heard and the one half a beat away, the one nearer the
  // grid is the kick the grid already follows.
  it('gives the beat half a beat away when that one sits nearer the grid, since the detector cannot tell kick from offbeat', () => {
    const grid = Array.from({ length: 100 }, (_, i) => 3 + i * 500)
    expect(detectedBeatNear({ bpm: 120, firstMs: 253 }, 10000, grid)).toBe(10003)
    expect(detectedBeatNear({ bpm: 120, firstMs: 63 }, 10000, grid)).toBe(10063)
  })
})

describe('Auto on a detector that hears two phases a few ms apart', () => {
  const period = 60000 / 142
  const phases = Array.from({ length: 56 }, (_, i) => ({
    ms: 6762 * (i + 1),
    firstMs: i % 3 === 0 ? 4.2 : period - 0.19,
  }))
  const fit = { bpm: 142, firstMs: period - 0.19, phases }

  it('gives the same grid from every place in the track, so pressing it again changes nothing', () => {
    const grid = { bpm: 142, anchorMs: 0 }
    const answers = [0, 30000, 120000, 250000, 380000].map((ms) => fitGrid(grid, fit, ms))
    for (const a of answers) expect(sameGrid(a, answers[0])).toBe(true)
    expect(sameGrid(fitGrid(answers[0], fit, 200000), answers[0])).toBe(true)
  })
})

describe('the first beat', () => {
  // Auto put Miracle's first beat 0.19 ms before the track began. rekordbox keeps whole ms, so
  // it is the beat at 0, and dropping it lost the line under hot cue A.
  it('keeps a beat that falls less than half a millisecond before the start, at the start', () => {
    const beats = gridBeats({ bpm: 142, anchorMs: -0.19 }, 10000)
    expect(beats[0]).toEqual({ ms: 0, beat: 1 })
    expect(beats[1].ms).toBeCloseTo(-0.19 + 60000 / 142, 6)
  })

  it('still leaves out a beat that is really before the start', () => {
    expect(gridBeats({ bpm: 142, anchorMs: -3 }, 10000)[0].beat).toBe(2)
  })
})

describe('carrying a cue on the first beat', () => {
  // After Auto, Miracle's hot cue A went to −0.19 ms with its beat and stopped being drawn.
  it('keeps a cue on the first beat at the start when that beat moves a fraction of a ms before it', () => {
    expect(carryOntoGrid({ bpm: 142, anchorMs: 0 }, { bpm: 142, anchorMs: -0.19 }, 0, 20)).toBe(0)
  })

  it('does not carry a cue onto a beat that is really before the start', () => {
    expect(carryOntoGrid({ bpm: 142, anchorMs: 0 }, { bpm: 142, anchorMs: -3 }, 0, 20)).toBeNull()
  })
})

describe('a detector locked on the offbeat', () => {
  // Onirik (09/11): rekordbox's grid sat on the kick at 3 ms, the detector heard the offbeat in
  // 46 of 50 stretches, and Auto moved the grid half a beat. The detector cannot tell kick
  // from offbeat, so it only ever moves the grid by less than a quarter beat.
  const period = 60000 / 140
  const offbeat = (ms: number) => ({ ms, firstMs: 3 + period / 2 })
  const fit = {
    bpm: 140,
    firstMs: 3 + period / 2,
    phases: Array.from({ length: 50 }, (_, i) => offbeat(6800 * (i + 1))),
  }

  it('keeps a grid on the kick where it is when the detector heard the offbeat', () => {
    const fitted = fitGrid({ bpm: 140, anchorMs: 3 }, fit, 0)
    expect(Math.abs(fitted.anchorMs - 3)).toBeLessThan(0.01)
  })

  it('still moves a grid a little off the kick onto it, reading the offbeat half a beat away', () => {
    const fitted = fitGrid({ bpm: 140, anchorMs: 63 }, fit, 0)
    expect(Math.abs(fitted.anchorMs - 3)).toBeLessThan(0.01)
  })

  it('reads a grid on the kick as on the beat, so Auto is not offered to break it', () => {
    const { hereMs, endMs } = gridOffsets(
      drawn({ bpm: 140, anchorMs: 3 }, 300000),
      fit,
      30000,
      300000,
    )
    expect(Math.abs(hereMs)).toBeLessThanOrEqual(1)
    expect(Math.abs(endMs)).toBeLessThanOrEqual(1)
  })
})

describe('a grid a little more than a quarter beat from the kick heard', () => {
  // The grid tells the kick from the offbeat by which of the two its lines sit nearer. Just past
  // a quarter beat they sit about as near either, and the audit, folded at a quarter beat, cannot
  // tell either: laid on the offbeat, the grid was saved half a beat off.
  for (const bpm of [128, 140]) {
    const period = 60000 / bpm
    const fit = {
      bpm,
      firstMs: 3,
      phases: Array.from({ length: 50 }, (_, i) => ({ ms: 6800 * (i + 1), firstMs: 3 })),
    }

    it(`hands the grid back as it was at ${bpm} BPM, late or early`, () => {
      for (const off of [period / 4 + 2, period / 4 + 8, -(period / 4 + 2), -(period / 4 + 8)]) {
        const grid = { bpm, anchorMs: 3 + 4 * period + off }
        const program = drawn(grid, 300000)
        expect(fitGrid(grid, fit, 0, program), `${off}`).toBe(grid)
        expect(fitGrid(grid, fit, 30000, program), `${off}`).toBe(grid)
        expect(autoFitGrid(grid, fit, 0, program, true), `${off}`).toBe(grid)
        expect(autoFitGrid(grid, fit, 0, program, false), `${off}`).toBe(grid)
      }
    })

    it(`still lays a grid a little short of a quarter beat on the kick at ${bpm} BPM`, () => {
      for (const off of [period / 4 - 8, -(period / 4 - 8)]) {
        const grid = { bpm, anchorMs: 3 + 4 * period + off }
        const fitted = fitGrid(grid, fit, 0, drawn(grid, 300000))
        expect(fitted.anchorMs, `${off}`).toBeCloseTo(3 + 4 * period, 6)
      }
    })

    // Past a sixteenth beat beyond the quarter the program's lines sit clearly nearer one side,
    // and that is the kick the program analysed: on Onirik the detector hears the offbeat. A
    // wider band would hand those grids back off the kick for good.
    it(`still moves a grid just past that band onto the beat its lines sit nearer at ${bpm} BPM`, () => {
      for (const off of [period * (1 / 4 + 1 / 16) + 2, -(period * (1 / 4 + 1 / 16) + 2)]) {
        const grid = { bpm, anchorMs: 3 + 4 * period + off }
        const program = drawn(grid, 300000)
        const nearer = 3 + 4 * period + (Math.sign(off) * period) / 2
        expect(fitGrid(grid, fit, 0, program).anchorMs, `${off}`).toBeCloseTo(nearer, 6)
        expect(autoFitGrid(grid, fit, 0, program, true).anchorMs, `${off}`).toBeCloseTo(nearer, 6)
        expect(Math.abs(nearer - grid.anchorMs)).toBeLessThan(period / 4)
      }
    })
  }
})

// The grid engine decides where a grid goes only through what it is asked: the stand-in engine
// lays on the beat it hears wherever the tempo holds. The plumbing has to put the grid there in
// front of the DJ, leave it where it was in a batch nobody watches, and tell whoever reads the
// grid after that it sits on its own lines, and nothing else.
describe('a grid the engine lays on the beat it hears', () => {
  for (const bpm of [128, 140]) {
    const period = 60000 / bpm
    const heard = 3 + 4 * period
    const readings = (count: number) =>
      Array.from({ length: count }, (_, i) => ({ ms: 6800 * (i + 1), firstMs: 3 }))
    const fit: GridFit = { bpm, firstMs: 3, phases: readings(50), engineData: { lays: 1 } }
    const past = [(3 / 8) * period, -(3 / 8) * period]
    const laid = (grid: EditableGrid, zones: boolean, watched?: boolean, on = fit) =>
      autoFitGrid(grid, on, 0, drawn(grid, 300000), zones, null, {
        engine: fixtureGridEngine,
        watched,
      })

    it(`puts a grid across the program's lines onto the beat heard in front of the DJ, and tells it, at ${bpm} BPM`, () => {
      for (const off of past) {
        const grid = { bpm, anchorMs: heard + off }
        for (const zones of [false, true]) {
          const fitted = laid(grid, zones, true)
          expect(fitted.anchorMs, `${off} ${zones}`).toBeCloseTo(heard, 6)
          expect(readsOnOwnLines(fitted), `${off} ${zones}`).toBe(true)
        }
        const at = fitGrid(grid, fit, 30000, drawn(grid, 300000), null, {
          engine: fixtureGridEngine,
          watched: true,
        })
        expect(at.anchorMs, `${off}`).toBeCloseTo(heard, 6)
        expect(readsOnOwnLines(at), `${off}`).toBe(true)
      }
    })

    // Where the engine and the program's lines name different beats, a batch saves with nobody
    // to see the move: it hands back the very grid, which is how callers tell nothing moved.
    it(`hands back the very grid it was given with nobody watching at ${bpm} BPM`, () => {
      for (const off of past) {
        const grid = { bpm, anchorMs: heard + off }
        for (const zones of [false, true]) {
          expect(laid(grid, zones), `${off} ${zones}`).toBe(grid)
          expect(readsOnOwnLines(laid(grid, zones)), `${off} ${zones}`).toBe(false)
        }
      }
    })

    // A grid moved without crossing the program's lines reads on them as ever.
    it(`tells nothing of a grid it moved without crossing the program's lines at ${bpm} BPM`, () => {
      const grid = { bpm, anchorMs: heard + 12 }
      for (const zones of [false, true])
        for (const watched of [false, true]) {
          const fitted = laid(grid, zones, watched)
          expect(fitted.anchorMs, `${zones} ${watched}`).toBeCloseTo(heard, 6)
          expect(readsOnOwnLines(fitted), `${zones} ${watched}`).toBe(false)
        }
      expect(readsOnOwnLines({ bpm, anchorMs: heard })).toBe(false)
      expect(readsOnOwnLines(null)).toBe(false)
    })

    it(`lays a fit the engine has no data on as it ever did at ${bpm} BPM`, () => {
      const { engineData: _, ...kept } = fit
      for (const off of past) {
        const grid = { bpm, anchorMs: heard + off }
        for (const zones of [false, true])
          expect(laid(grid, zones, true, kept), `${off} ${zones}`).toEqual(
            autoFitGrid(grid, kept, 0, drawn(grid, 300000), zones),
          )
      }
    })

    // At a tempo that is not the grid's the beat heard is no line of it, so there is nothing to
    // lay on the beat heard and the engine is not asked.
    it(`does not ask the engine about a grid at another tempo at ${bpm} BPM`, () => {
      const engine: GridEngine = { ...fixtureGridEngine, laysOnHeard: vi.fn(() => true) }
      for (const gridBpm of [bpm / 2, bpm * 1.03]) {
        const grid = { bpm: gridBpm, anchorMs: heard + (3 / 8) * period }
        for (const zones of [false, true])
          expect(
            autoFitGrid(grid, fit, 0, drawn(grid, 300000), zones, null, { engine, watched: true }),
            `${gridBpm} ${zones}`,
          ).toEqual(autoFitGrid(grid, fit, 0, drawn(grid, 300000), zones))
      }
      expect(engine.laysOnHeard).not.toHaveBeenCalled()
    })

    // The engine is another module, out of the public tests' reach: one that fails lays as the
    // basic one does, and Cuadrar, the batch and Accept carry on.
    it(`lays as the basic engine where the engine fails at ${bpm} BPM`, () => {
      const engine: GridEngine = {
        ...fixtureGridEngine,
        laysOnHeard: () => {
          throw new Error('engine')
        },
      }
      const grid = { bpm, anchorMs: heard + (3 / 8) * period }
      const lay = { engine, watched: true }
      const basic = { engine: basicGridEngine, watched: true }
      for (const zones of [false, true]) {
        const auto = autoFitGrid(grid, fit, 0, drawn(grid, 300000), zones, null, lay)
        expect(auto, `${zones}`).toEqual(
          autoFitGrid(grid, fit, 0, drawn(grid, 300000), zones, null, basic),
        )
        expect(readsOnOwnLines(auto)).toBe(false)
      }
      expect(fitGrid(grid, fit, 0, drawn(grid, 300000), null, lay)).toEqual(
        fitGrid(grid, fit, 0, drawn(grid, 300000), null, basic),
      )
    })

    it(`asks the engine once for each grid it lays at ${bpm} BPM`, () => {
      const engine: GridEngine = { ...fixtureGridEngine, laysOnHeard: vi.fn(() => false) }
      const grid = { bpm, anchorMs: heard + (3 / 8) * period }
      for (const zones of [false, true])
        autoFitGrid(grid, fit, 0, drawn(grid, 300000), zones, null, { engine })
      expect(engine.laysOnHeard).toHaveBeenCalledTimes(2)
    })

    // The engine the app is built with without the private one lays nothing, and every Cuadrar,
    // batch and bench pass lays grids: reading the track for it would be work thrown away.
    it(`neither reads the track for an engine that lays nothing nor asks it at ${bpm} BPM`, () => {
      const phases = readings(50)
      const read = vi.spyOn(phases, 'map')
      const engine: GridEngine = {
        ...fixtureGridEngine,
        lays: false,
        laysOnHeard: vi.fn(() => true),
        wantsMeasure: vi.fn(() => true),
      }
      const grid = { bpm, anchorMs: heard + (3 / 8) * period }
      for (const zones of [false, true])
        expect(
          autoFitGrid(grid, { ...fit, phases }, 0, drawn(grid, 300000), zones, null, {
            engine,
            watched: true,
          }),
          `${zones}`,
        ).toEqual(
          autoFitGrid(grid, fit, 0, drawn(grid, 300000), zones, null, { engine: basicGridEngine }),
        )
      expect(read).not.toHaveBeenCalled()
      expect(engine.laysOnHeard).not.toHaveBeenCalled()
      expect(engine.wantsMeasure).not.toHaveBeenCalled()
    })
  }

  it('tells which engines lay anything', () => {
    expect(basicGridEngine.lays).toBe(false)
    expect(fixtureGridEngine.lays).toBe(true)
  })

  // What the engine is handed is the tempo and, for each reading, the beat heard and the
  // program's line nearest it along the track, so it can tell where the lines sit everywhere and
  // not only at the playhead.
  it('hands the engine each beat heard with the program line nearest it, and whether the tempo holds', () => {
    const bpm = 128
    const period = 60000 / bpm
    const phases = Array.from({ length: 5 }, (_, i) => ({ ms: 6800 * (i + 1), firstMs: 3 }))
    const fit: GridFit = { bpm, firstMs: 3, phases }
    const grid = { bpm, anchorMs: 3 + (3 / 8) * period }
    const laying = gridLayingOf(grid, fit, 0, drawn(grid, 300000), false)
    expect(laying.fit).toBe(fit)
    expect(laying.sameTempo).toBe(true)
    expect(laying.readings).toHaveLength(5)
    for (const [i, { heardMs, lineMs }] of laying.readings.entries()) {
      expect(heardMs - 3 - Math.round((heardMs - 3) / period) * period).toBeCloseTo(0, 6)
      expect(Math.abs(heardMs - phases[i].ms)).toBeLessThanOrEqual(period / 2)
      expect(lineMs - heardMs).toBeCloseTo((3 / 8) * period, 6)
    }
    const lines = gridLayingOf(grid, fit, 0, [], false).readings
    expect(lines.map((r) => r.lineMs - r.heardMs)).toEqual(
      laying.readings.map((r) => r.lineMs - r.heardMs),
    )
    expect(gridLayingOf({ bpm: bpm * 1.03, anchorMs: 3 }, fit, 0, [], false).sameTempo).toBe(false)
    expect(
      gridLayingOf(
        { bpm: 100, anchorMs: 0, zones: [{ fromMs: 60000, bpm, anchorMs: 60000 }] },
        fit,
        0,
        [],
        true,
      ).sameTempo,
    ).toBe(true)
  })
})

// The engine the app is built without has no opinion, and Auto has to lay every grid exactly as
// v1.54.0 did: these are the grids it laid then, from on the beat heard to 7/16 of a beat off it
// on either side, with the playhead's zone and over the whole track. A fit carrying engine data
// and a DJ watching change nothing.
describe('Auto with the basic grid engine', () => {
  const shares = Array.from({ length: 15 }, (_, i) => (i - 7) / 16)
  const laidByV154: (EditableGrid | 'same')[][] = [
    [
      { bpm: 128, anchorMs: 1643.625 },
      { bpm: 128, anchorMs: 1643.625 },
      { bpm: 128, anchorMs: 1643.625 },
    ],
    [
      { bpm: 128, anchorMs: 1643.625 },
      { bpm: 128, anchorMs: 1643.625 },
      { bpm: 128, anchorMs: 1643.625 },
    ],
    [
      { bpm: 128, anchorMs: 1643.625 },
      { bpm: 128, anchorMs: 1643.625 },
      { bpm: 128, anchorMs: 1643.625 },
    ],
    [
      { bpm: 128, anchorMs: 1878 },
      { bpm: 128, anchorMs: 1878 },
      { bpm: 128, anchorMs: 1878 },
    ],
    [
      { bpm: 128, anchorMs: 1878 },
      { bpm: 128, anchorMs: 1878 },
      { bpm: 128, anchorMs: 1878 },
    ],
    [
      { bpm: 128, anchorMs: 1878 },
      { bpm: 128, anchorMs: 1878 },
      { bpm: 128, anchorMs: 1878 },
    ],
    [
      { bpm: 128, anchorMs: 1878 },
      { bpm: 128, anchorMs: 1878 },
      { bpm: 128, anchorMs: 1878 },
    ],
    [
      { bpm: 128, anchorMs: 1878 },
      { bpm: 128, anchorMs: 1878 },
      { bpm: 128, anchorMs: 1878 },
    ],
    [
      { bpm: 128, anchorMs: 1878 },
      { bpm: 128, anchorMs: 1878 },
      { bpm: 128, anchorMs: 1878 },
    ],
    [
      { bpm: 128, anchorMs: 1878 },
      { bpm: 128, anchorMs: 1878 },
      { bpm: 128, anchorMs: 1878 },
    ],
    [
      { bpm: 128, anchorMs: 1878 },
      { bpm: 128, anchorMs: 1878 },
      { bpm: 128, anchorMs: 1878 },
    ],
    [
      { bpm: 128, anchorMs: 1878 },
      { bpm: 128, anchorMs: 1878 },
      { bpm: 128, anchorMs: 1878 },
    ],
    [
      { bpm: 128, anchorMs: 2112.375 },
      { bpm: 128, anchorMs: 2112.375 },
      { bpm: 128, anchorMs: 2112.375 },
    ],
    [
      { bpm: 128, anchorMs: 2112.375 },
      { bpm: 128, anchorMs: 2112.375 },
      { bpm: 128, anchorMs: 2112.375 },
    ],
    [
      { bpm: 128, anchorMs: 2112.375 },
      { bpm: 128, anchorMs: 2112.375 },
      { bpm: 128, anchorMs: 2112.375 },
    ],
    [
      { bpm: 140, anchorMs: 1503 },
      { bpm: 140, anchorMs: 1503 },
      { bpm: 140, anchorMs: 1503 },
    ],
    [
      { bpm: 140, anchorMs: 1503 },
      { bpm: 140, anchorMs: 1503 },
      { bpm: 140, anchorMs: 1503 },
    ],
    [
      { bpm: 140, anchorMs: 1503 },
      { bpm: 140, anchorMs: 1503 },
      { bpm: 140, anchorMs: 1503 },
    ],
    ['same', 'same', { bpm: 140, anchorMs: 1717.2857142857138 }],
    [
      { bpm: 140, anchorMs: 1717.2857142857142 },
      { bpm: 140, anchorMs: 1717.2857142857142 },
      { bpm: 140, anchorMs: 1717.2857142857138 },
    ],
    [
      { bpm: 140, anchorMs: 1717.2857142857142 },
      { bpm: 140, anchorMs: 1717.2857142857142 },
      { bpm: 140, anchorMs: 1717.2857142857138 },
    ],
    [
      { bpm: 140, anchorMs: 1717.2857142857142 },
      { bpm: 140, anchorMs: 1717.2857142857142 },
      { bpm: 140, anchorMs: 1717.2857142857138 },
    ],
    [
      { bpm: 140, anchorMs: 1717.2857142857142 },
      { bpm: 140, anchorMs: 1717.2857142857142 },
      { bpm: 140, anchorMs: 1717.2857142857138 },
    ],
    [
      { bpm: 140, anchorMs: 1717.2857142857142 },
      { bpm: 140, anchorMs: 1717.2857142857142 },
      { bpm: 140, anchorMs: 1717.2857142857138 },
    ],
    [
      { bpm: 140, anchorMs: 1717.2857142857142 },
      { bpm: 140, anchorMs: 1717.2857142857142 },
      { bpm: 140, anchorMs: 1717.2857142857138 },
    ],
    [
      { bpm: 140, anchorMs: 1717.2857142857142 },
      { bpm: 140, anchorMs: 1717.2857142857142 },
      { bpm: 140, anchorMs: 1717.2857142857138 },
    ],
    [
      { bpm: 140, anchorMs: 1717.2857142857142 },
      { bpm: 140, anchorMs: 1717.2857142857142 },
      'same',
    ],
    ['same', 'same', { bpm: 140, anchorMs: 1931.5714285714275 }],
    [
      { bpm: 140, anchorMs: 1931.5714285714284 },
      { bpm: 140, anchorMs: 1931.5714285714284 },
      { bpm: 140, anchorMs: 1931.5714285714275 },
    ],
    [
      { bpm: 140, anchorMs: 1931.5714285714284 },
      { bpm: 140, anchorMs: 1931.5714285714284 },
      { bpm: 140, anchorMs: 1931.5714285714275 },
    ],
  ]
  const bentByV154: (EditableGrid | 'same')[] = [
    {
      bpm: 142.10432026813595,
      anchorMs: 33.09266057304376,
      zones: [{ fromMs: 266879.3386070362, bpm: 142.17173020033852, anchorMs: 266879.3386070362 }],
    },
    {
      bpm: 142.10432026813595,
      anchorMs: 244.20564824404482,
      zones: [
        { fromMs: 267090.35102109157, bpm: 142.17173020033852, anchorMs: 267090.35102109157 },
      ],
    },
    {
      bpm: 142.10432026813595,
      anchorMs: 455.3186359150459,
      zones: [{ fromMs: 266879.3386065829, bpm: 142.17173020033852, anchorMs: 265613.2641222508 }],
    },
  ]
  const of = (grid: EditableGrid, laid: EditableGrid): EditableGrid | 'same' =>
    laid === grid ? 'same' : laid

  it('lays every grid a fixed number of sixteenths off the beat heard as v1.54.0 did', () => {
    const laid: (EditableGrid | 'same')[][] = []
    for (const bpm of [128, 140]) {
      const period = 60000 / bpm
      const readings = (count: number) =>
        Array.from({ length: count }, (_, i) => ({ ms: 6800 * (i + 1), firstMs: 3 }))
      const fit: GridFit = {
        bpm,
        firstMs: 3,
        phases: readings(50),
        fine: readings(60),
        engineData: { lays: 1 },
      }
      for (const share of shares) {
        const grid = { bpm, anchorMs: 3 + 4 * period + share * period }
        const program = drawn(grid, 300000)
        for (const lay of [undefined, { engine: basicGridEngine, watched: true }]) {
          const row = [
            of(grid, autoFitGrid(grid, fit, 0, program, false, null, lay)),
            of(grid, autoFitGrid(grid, fit, 0, program, true, null, lay)),
            of(grid, fitGrid(grid, fit, 30000, program, null, lay)),
          ]
          for (const g of row) if (g !== 'same') expect(readsOnOwnLines(g)).toBe(false)
          if (lay) laid.push(row)
          else expect(row).toEqual(laidByV154[laid.length])
        }
      }
    }
    expect(laid).toEqual(laidByV154)
  })

  it('bends a grid over the whole track as v1.54.0 did', () => {
    const P_142 = 60000 / 142.104
    const fit: GridFit = {
      bpm: 142.104,
      firstMs: 244,
      engineData: { lays: 1 },
      phases: Array.from({ length: Math.floor((372000 - 6800) / 6757) + 1 }, (_, i) => {
        const ms = 6800 + i * 6757
        return { ms, firstMs: 244 + (ms < 264000 ? 0 : (-(ms - 264000) * 50) / 108000) }
      }),
    }
    const bent = [-3 / 8, 0, 3 / 8].map((share) => {
      const grid = { bpm: 142.13, anchorMs: 244 + share * P_142 }
      const program = drawn(grid, 381000)
      const today = of(grid, autoFitGrid(grid, fit, 0, program, true))
      expect(of(grid, autoFitGrid(grid, fit, 0, program, true, null, { watched: true }))).toEqual(
        today,
      )
      return today
    })
    expect(bent).toEqual(bentByV154)
  })
})

describe('telling the kick by the grid the program analysed', () => {
  // Onirik (09/11): an earlier Auto left the draft half a beat off, on the offbeat. Folding the
  // detector toward that draft kept the error and read it as 0 ms. The program's own grid is
  // what tells kick from offbeat.
  const period = 60000 / 140
  const fit = {
    bpm: 140,
    firstMs: 3 + period / 2,
    phases: Array.from({ length: 50 }, (_, i) => ({ ms: 6800 * (i + 1), firstMs: 3 + period / 2 })),
  }
  const program = drawn({ bpm: 140, anchorMs: 3 }, 300000)
  const offbeatDraft = { bpm: 140, anchorMs: 3 + period / 2 }

  it('puts a draft left on the offbeat back on the kick the program analysed', () => {
    const fitted = fitGrid(offbeatDraft, fit, 0, program)
    const phase = (((fitted.anchorMs - 3) % period) + period) % period
    expect(Math.min(phase, period - phase)).toBeLessThan(0.01)
  })

  it('reads a draft on the offbeat as half a beat off, so Auto is offered', () => {
    const { hereMs } = gridOffsets(drawn(offbeatDraft, 300000), fit, 30000, 300000, program)
    expect(Math.abs(hereMs)).toBeGreaterThan(200)
  })

  it('pins on the kick the program analysed, not on the offbeat the draft follows', () => {
    expect(detectedBeatNear(fit, 30000, program)).toBeCloseTo(3 + 70 * period, 6)
  })
})

const BPM_142 = 142.104
const P_142 = 60000 / BPM_142
const stretchesEvery = (fromMs: number, toMs: number, phaseAt: (ms: number) => number) =>
  Array.from({ length: Math.floor((toMs - fromMs) / 6757) + 1 }, (_, i) => {
    const ms = fromMs + i * 6757
    return { ms, firstMs: 244 + phaseAt(ms) }
  })

describe('a detector that hears sixteenths in a break', () => {
  const fit = {
    bpm: BPM_142,
    firstMs: 244,
    phases: [
      ...stretchesEvery(6800, 196000, () => 0),
      ...stretchesEvery(202700, 223000, () => -P_142 / 4 + 9),
      ...stretchesEvery(229700, 257000, () => -P_142 / 2 + 13),
      ...stretchesEvery(263500, 372000, () => 0),
    ],
  }

  it('reads a grid on the kick as on the beat inside the break, so the readout does not ask to fix what is right', () => {
    const { hereMs } = gridOffsets(
      drawn({ bpm: BPM_142, anchorMs: 244 }, 381000),
      fit,
      220000,
      381000,
    )
    expect(Math.abs(hereMs)).toBeLessThanOrEqual(13)
  })
})

describe('Auto over the whole track', () => {
  const DURATION = 381000
  const steadyThenFaster = {
    bpm: BPM_142,
    firstMs: 244,
    phases: stretchesEvery(6800, 372000, (ms) =>
      ms < 264000 ? 0 : (-(ms - 264000) * 50) / 108000,
    ),
  }
  const offsetsAlong = (grid: EditableGrid, fit: typeof steadyThenFaster) =>
    [20000, 90000, 150000, 230000, 280000, 320000, 360000].map(
      (ms) => gridOffsets(drawn(grid, DURATION), fit, ms, DURATION).hereMs,
    )

  it('opens a zone where the outro speeds up, so the grid stays on the kick to the very end', () => {
    const auto = autoFitGrid({ bpm: 142.13, anchorMs: 270 }, steadyThenFaster, 0, [], true)
    expect(auto.zones).toHaveLength(1)
    expect(Math.abs((auto.zones?.[0].fromMs ?? 0) - 264000)).toBeLessThan(7000)
    for (const off of offsetsAlong(auto, steadyThenFaster))
      expect(Math.abs(off)).toBeLessThanOrEqual(3)
  })

  // Bending into zones lays the first zone by the same side the grid names, and a little past a
  // quarter beat the grid names neither the kick nor the offbeat.
  it('hands back a grid a little more than a quarter beat off the kick, though the track bends into a zone', () => {
    for (const off of [P_142 / 4 + 2, P_142 / 4 + 8, -(P_142 / 4 + 2), -(P_142 / 4 + 8)]) {
      const grid = { bpm: 142.13, anchorMs: 244 + off }
      expect(autoFitGrid(grid, steadyThenFaster, 0, drawn(grid, DURATION), true), `${off}`).toBe(
        grid,
      )
    }
  })

  it('bends a grid 3/8 of a beat off onto the beat heard in front of the DJ when the engine lays it there, and the batch leaves it', () => {
    const laysThere = { ...steadyThenFaster, engineData: { lays: 1 } }
    const engine = fixtureGridEngine
    for (const off of [(3 / 8) * P_142, -(3 / 8) * P_142]) {
      const grid = { bpm: 142.13, anchorMs: 244 + off }
      const program = drawn(grid, DURATION)
      const auto = autoFitGrid(grid, laysThere, 0, program, true, null, { engine, watched: true })
      expect(auto.zones, `${off}`).toHaveLength(1)
      expect(readsOnOwnLines(auto), `${off}`).toBe(true)
      for (const at of offsetsAlong(auto, steadyThenFaster))
        expect(Math.abs(at), `${off}`).toBeLessThanOrEqual(3)
      expect(autoFitGrid(grid, laysThere, 0, program, true, null, { engine }), `${off}`).toBe(grid)
    }
  })

  // The measured stretches are prepared once per fit and shared, so a kick lookup in between
  // must leave them in track order for the zones Auto finds.
  it('finds the same zone after the magnet looked for kicks on the same fit', () => {
    const fit = { ...steadyThenFaster }
    const before = autoFitGrid({ bpm: 142.13, anchorMs: 270 }, { ...fit }, 0, [], true)
    detectedBeatNear(fit, 300000, [])
    expect(autoFitGrid({ bpm: 142.13, anchorMs: 270 }, fit, 0, [], true)).toEqual(before)
  })

  it('keeps the bars counting across the new zone, so the downbeats after it are still beat 1', () => {
    for (const downbeat of [0, 1, 2, 3]) {
      const grid = { bpm: 142.13, anchorMs: 270 + downbeat * P_142 }
      const auto = autoFitGrid(grid, steadyThenFaster, 0, [], true)
      const beats = gridBeats(auto, DURATION)
      const at = beats.findIndex((b) => b.ms >= (auto.zones?.[0].fromMs ?? 0))
      expect(beats.slice(at - 2, at + 2).map((b) => b.beat)).toEqual(
        [0, 1, 2, 3].map((i) => ((beats[at - 2].beat - 1 + i) % 4) + 1),
      )
    }
  })

  it('keeps beat 1 where the program had it when it opens zones on a grid the DJ moved more than half a beat', () => {
    const program = { bpm: 142.13, anchorMs: 244 + 4 * P_142 }
    const kicks = drawn(program, DURATION)
    const auto = autoFitGrid(
      shiftGrid(program, -0.7 * P_142),
      steadyThenFaster,
      0,
      kicks,
      true,
      program,
    )
    expect(auto.zones).toHaveLength(1)
    expect(auto.anchorMs).toBeCloseTo(program.anchorMs, 0)
  })

  it('leaves a track of one tempo in one zone, though each stretch reads a few ms either way', () => {
    const jitter = {
      bpm: BPM_142,
      firstMs: 244,
      phases: stretchesEvery(
        6800,
        372000,
        (ms) => [4, -9, 0, 9, -4, 13, -9][Math.round(ms / 6757) % 7],
      ),
    }
    expect(autoFitGrid({ bpm: 142.13, anchorMs: 270 }, jitter, 0, [], true).zones).toBeUndefined()
  })

  it('opens no zone for a stretch the detector hears early and then leaves, since a real change of tempo never comes back', () => {
    const wandering = {
      bpm: 140.015,
      firstMs: 244,
      phases: stretchesEvery(6800, 330000, (ms) =>
        (ms > 180000 && ms < 220000) || (ms > 258000 && ms < 272000) ? -36 : 0,
      ),
    }
    expect(
      autoFitGrid({ bpm: 140.015, anchorMs: 250 }, wandering, 0, [], true).zones,
    ).toBeUndefined()
  })

  it('keeps one tempo where the program has no zones', () => {
    const auto = autoFitGrid({ bpm: 142.13, anchorMs: 270 }, steadyThenFaster, 0, [], false)
    expect(auto.zones).toBeUndefined()
  })

  it('keeps the DJ downbeat in the first zone, since the detector cannot find the bar', () => {
    const auto = autoFitGrid(
      { bpm: 142.13, anchorMs: 270 + 2 * P_142 },
      steadyThenFaster,
      0,
      [],
      true,
    )
    expect(Math.abs(auto.anchorMs - (244 + 2 * P_142))).toBeLessThan(5)
  })
})

describe('Auto on the fine measurements', () => {
  const BPM = 140
  const DURATION = 380000
  const fineEvery = (fromMs: number, toMs: number, phaseAt: (ms: number) => number) =>
    Array.from({ length: Math.floor((toMs - fromMs) / 1714) + 1 }, (_, i) => {
      const ms = fromMs + i * 1714
      return { ms, firstMs: 100 + phaseAt(ms) }
    })
  const fitOf = (fine: { ms: number; firstMs: number }[]) => ({ bpm: BPM, firstMs: 100, fine })
  const worstAlong = (grid: EditableGrid, fit: ReturnType<typeof fitOf>) =>
    Math.max(
      ...Array.from({ length: 36 }, (_, i) =>
        Math.abs(gridOffsets(drawn(grid, DURATION), fit, 10000 + i * 10000, DURATION).hereMs),
      ),
    )

  it('follows a master whose tempo breathes with as many zones as it takes, more than eight if it must', () => {
    const fit = fitOf(fineEvery(1000, 378000, (ms) => 10 * Math.sin((2 * Math.PI * ms) / 60000)))
    const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fit, 0, [], true)
    expect(auto.zones?.length).toBeGreaterThan(8)
    expect(worstAlong(auto, fit)).toBeLessThanOrEqual(5)
  })

  it('keeps one zone on a steady track whose readings wobble a bin either way', () => {
    const fit = fitOf(
      fineEvery(1000, 378000, (ms) => [0, 2.2, 0, -2.2, 2.2][Math.round(ms / 1714) % 5]),
    )
    expect(autoFitGrid({ bpm: BPM, anchorMs: 120 }, fit, 0, [], true).zones).toBeUndefined()
  })

  it('ignores a build the detector hears 12 ms late for twenty seconds and then leaves, since a tempo never jumps and jumps back', () => {
    const fit = fitOf(fineEvery(1000, 378000, (ms) => (ms > 200000 && ms < 220000 ? 12 : 0)))
    const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fit, 0, [], true)
    expect(auto.zones).toBeUndefined()
    expect(worstAlong(auto, fit)).toBeLessThanOrEqual(1)
  })

  it('reads the grid as on the beat through a run of scattered misreadings', () => {
    const junk = [-18, 14, -44, 9, 15, -12, -8]
    const fit = fitOf(
      fineEvery(1000, 378000, (ms) =>
        ms > 140000 && ms < 152000 ? junk[Math.round(ms / 1714) % junk.length] : 0,
      ),
    )
    expect(worstAlong({ bpm: BPM, anchorMs: 100 }, fit)).toBeLessThanOrEqual(1)
  })

  it('reads a grid saved with many zones back as those zones, so the next nudge does not flatten what Auto fitted', () => {
    const fit = fitOf(fineEvery(1000, 378000, (ms) => 10 * Math.sin((2 * Math.PI * ms) / 60000)))
    const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fit, 0, [], true)
    const tempos = gridTempos(auto, DURATION)
    const saved = gridBeats(auto, DURATION).map((b, i) => ({
      ms: Math.round(b.ms),
      beat: b.beat,
      bpm: Math.round(tempos[i] * 100) / 100,
    }))
    const read = editableGridOf(saved) as EditableGrid
    expect(read.zones?.length).toBe(auto.zones?.length)
    const again = drawn(read, DURATION)
    for (const [i, b] of saved.entries()) {
      expect(Math.abs(Math.round(again[i]) - b.ms)).toBeLessThanOrEqual(1)
    }
  })

  it('tells two zones apart by the tempo stored on their beats when the beats alone bend too little to show it', () => {
    const two = editAt(toggleAnchor({ bpm: 140, anchorMs: 100 }, 190000), 300000, (z) =>
      retempoGrid(z, 140.1, 190000),
    ) as EditableGrid
    const tempos = gridTempos(two, DURATION)
    const saved = gridBeats(two, DURATION).map((b, i) => ({
      ms: Math.round(b.ms),
      beat: b.beat,
      bpm: Math.round(tempos[i] * 100) / 100,
    }))
    const read = editableGridOf(saved) as EditableGrid
    expect(read.zones).toHaveLength(1)
    expect(read.zones?.[0].bpm).toBeCloseTo(140.1, 2)
  })

  it('still straightens a grid whose stored tempo changes every couple of beats, as a dynamic analysis leaves it, instead of refusing it', () => {
    const dynamic = constantBeats(140, 100, 600).map((b, i) => ({
      ...b,
      bpm: Math.floor(i / 2) % 2 ? 140.01 : 139.99,
    }))
    expect(editableGridOf(dynamic)?.bpm).toBeCloseTo(140, 1)
  })

  it('keeps a grid editable after saving when two zones round to the same hundredth of a BPM, as rekordbox stores them', () => {
    const first = toggleAnchor({ bpm: 141, anchorMs: 100 }, 100000)
    const second = editAt(first, 150000, (z) => retempoGrid(z, 140.004, 100000)) as EditableGrid
    const third = editAt(toggleAnchor(second, 190000), 300000, (z) =>
      retempoGrid(z, 139.996, 190000),
    ) as EditableGrid
    const tempos = gridTempos(third, DURATION)
    const saved = gridBeats(third, DURATION).map((b, i) => ({
      ms: Math.round(b.ms),
      beat: b.beat,
      bpm: Math.round(tempos[i] * 100) / 100,
    }))
    expect(new Set(saved.map((b) => b.bpm))).toEqual(new Set([141, 140]))
    const read = editableGridOf(saved) as EditableGrid
    expect(read.zones?.length).toBeGreaterThanOrEqual(1)
  })

  it('uses the long stretches where the beat is never clear enough for a fine one, so a tilt heard in the intro never bends the rest of the track', () => {
    const fit = {
      bpm: BPM,
      firstMs: 100,
      fine: fineEvery(1000, 55000, (ms) => (ms < 25000 ? 0 : 3)),
      phases: Array.from({ length: 55 }, (_, i) => ({ ms: 7000 + i * 6857, firstMs: 100 })),
    }
    const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fit, 0, [], true)
    const end = gridOffsets(drawn(auto, DURATION), fit, 370000, DURATION).hereMs
    expect(Math.abs(end)).toBeLessThanOrEqual(3)
  })

  it('drops an intro the detector hears 36 ms early when the rest of the track agrees on the beat, as it does inside the track', () => {
    const fit = fitOf(fineEvery(1000, 378000, (ms) => (ms < 27000 || ms > 360000 ? -36 : 0)))
    const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fit, 0, [], true)
    expect(auto.zones).toBeUndefined()
    expect(worstAlong(auto, fit)).toBeLessThanOrEqual(1)
  })

  const offAt = (grid: EditableGrid, ms: number, phase: number) => {
    const period = 60000 / BPM
    const truth = 100 + phase + Math.round((ms - 100 - phase) / period) * period
    return Math.min(...drawn(grid, DURATION).map((b) => Math.abs(b - truth)))
  }

  it('keeps a short stretch that carries on from the trusted part beside it, though a line across the gap says otherwise', () => {
    const fit = fitOf([
      ...fineEvery(1000, 200000, () => 0),
      { ms: 250000, firstMs: 120 },
      ...fineEvery(300000, 312000, () => 0),
      ...fineEvery(330000, 378000, () => -40),
    ])
    const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fit, 0, [], true)
    expect(offAt(auto, 306000, 0)).toBeLessThanOrEqual(2)
  })

  it('keeps a short stretch that sits on the way from one trusted part to the next, though neither neighbour agrees with it', () => {
    const fit = fitOf([
      ...fineEvery(1000, 150000, () => 0),
      ...fineEvery(195000, 207000, () => 20),
      ...fineEvery(250000, 378000, () => 40),
    ])
    const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fit, 0, [], true)
    expect(offAt(auto, 201000, 20)).toBeLessThanOrEqual(3)
  })

  // A master that speeds up for a few seconds and slows back later (Symbol "Innocence") was cut
  // into zones fitted each on its own, and the grid jumped 12-16 ms in one beat where the audio
  // runs on: a deck synced to it is yanked there and the beats after the change sit 10 ms off.
  it('bends the grid through a tempo that wanders instead of jumping at the zone change, so a synced deck is never yanked', () => {
    const corners: [number, number][] = [
      [0, 8],
      [63000, 8],
      [72000, -12],
      [118000, -12],
      [160000, -2],
      [380000, -2],
    ]
    const phaseAt = (ms: number) => {
      const after = corners.findIndex(([at]) => at >= ms)
      if (after <= 0) return corners[0][1]
      const [a, da] = corners[after - 1]
      const [b, db] = corners[after]
      return da + ((db - da) * (ms - a)) / (b - a)
    }
    const fit = fitOf([...fineEvery(1000, 118000, phaseAt), ...fineEvery(141000, 378000, phaseAt)])
    const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fit, 0, [], true)
    const beats = drawn(auto, DURATION)
    const steps = beats.slice(1).map((b, i) => b - beats[i])
    const bends = steps.slice(1).map((s, i) => Math.abs(s - steps[i]))
    expect(Math.max(...bends)).toBeLessThanOrEqual(2)
    for (const ms of [30000, 60000, 66000, 69000, 90000, 150000, 250000, 370000])
      expect(offAt(auto, ms, phaseAt(ms))).toBeLessThanOrEqual(3)
  })

  // Symbol "Innocence" speeds up over its last half minute, 25 ms ahead by the end, and a
  // dozen seconds without a reading before it made the ramp look like a jump: Auto dropped it
  // as a misreading and left the outro, where the DJ mixes out, off the kick. A stray reading
  // in the fade after it must not hide that the ramp is the outro.
  it('follows an outro that speeds up after a few seconds without a reading, instead of dropping it as a misreading', () => {
    const phaseAt = (ms: number) => (ms < 327000 ? 0 : (-(ms - 327000) * 25) / 40000)
    const fit = fitOf([
      ...fineEvery(1000, 327000, phaseAt),
      ...fineEvery(340000, 372000, phaseAt),
      { ms: 378000, firstMs: 100 + 30 },
    ])
    const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fit, 0, [], true)
    const beats = drawn(auto, DURATION)
    const steps = beats.slice(1).map((b, i) => b - beats[i])
    const bends = steps.slice(1).map((s, i) => Math.abs(s - steps[i]))
    expect(Math.max(...bends)).toBeLessThanOrEqual(2)
    for (const ms of [300000, 350000, 365000, 374000])
      expect(offAt(auto, ms, phaseAt(ms))).toBeLessThanOrEqual(3)
  })

  // Symbol's outro read on the kick alone: the tempo climbs for ten seconds, 25 ms in all, and
  // the readings on the way are too far apart to pass for neighbours, so each stood alone and
  // the half minute after them, where the DJ mixes out, was dropped as a misreading.
  it('follows an outro reached through a few readings that walk there, though no two of them are neighbours', () => {
    const fit = fitOf([
      ...fineEvery(1000, 328000, () => 0),
      { ms: 330000, firstMs: 100 - 19 },
      { ms: 332000, firstMs: 100 - 6 },
      { ms: 334000, firstMs: 100 - 12 },
      { ms: 335500, firstMs: 100 - 15 },
      { ms: 337000, firstMs: 100 - 15 },
      ...fineEvery(339000, 364000, () => -26),
      { ms: 371000, firstMs: 100 - 30 },
    ])
    const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fit, 0, [], true)
    for (const ms of [260000, 320000, 326000]) expect(offAt(auto, ms, 0)).toBeLessThanOrEqual(4)
    for (const ms of [344000, 355000, 363000]) expect(offAt(auto, ms, -26)).toBeLessThanOrEqual(4)
  })

  // Three jumps in ten seconds are a tempo on the move and not a master spliced three times:
  // stepping at each one left a two second zone at 135 BPM in a 140 BPM track, which a synced
  // deck would have followed.
  it('rides the readings on the way to that outro as a bend, with no zone at a tempo the track never has', () => {
    const fit = fitOf([
      ...fineEvery(1000, 328000, () => 0),
      { ms: 330000, firstMs: 100 - 19 },
      { ms: 332000, firstMs: 100 - 6 },
      { ms: 334000, firstMs: 100 - 12 },
      { ms: 335500, firstMs: 100 - 15 },
      { ms: 337000, firstMs: 100 - 15 },
      ...fineEvery(339000, 364000, () => -26),
    ])
    const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fit, 0, [], true)
    for (const bpm of gridTempos(auto, DURATION))
      expect(Math.abs(bpm / BPM - 1)).toBeLessThan(0.005)
    const beats = drawn(auto, DURATION)
    const steps = beats.slice(1).map((b, i) => b - beats[i])
    const bends = steps.slice(1).map((s, i) => Math.abs(s - steps[i]))
    expect(Math.max(...bends)).toBeLessThanOrEqual(2)
  })

  // What sets that outro apart from a misreading: the readings between walk from one level to
  // the other. Ones that land outside the two levels say nothing of a ramp, and the ending is
  // too short for the list to warn of it on its own.
  it('drops a displaced ending whose way there is not walked by the readings between', () => {
    const fit = fitOf([
      ...fineEvery(1000, 328000, () => 0),
      { ms: 330000, firstMs: 100 + 19 },
      { ms: 332000, firstMs: 100 - 40 },
      { ms: 334000, firstMs: 100 + 12 },
      { ms: 337000, firstMs: 100 - 45 },
      ...fineEvery(339000, 356000, () => -26),
    ])
    const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fit, 0, [], true)
    for (const ms of [260000, 320000, 350000]) expect(offAt(auto, ms, 0)).toBeLessThanOrEqual(3)
  })

  // The list warns of an ending that holds off the line for eight of its windows, 56 beats. Auto
  // dropped that same ending as a misreading unless it lasted 40 s, so the warning never went
  // out and the batch set the track aside as no better.
  it('follows an ending that holds displaced for as long as the list takes to warn of it', () => {
    const fit = fitOf([...fineEvery(1000, 328000, () => 0), ...fineEvery(330000, 360000, () => 19)])
    const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fit, 0, [], true)
    for (const ms of [260000, 320000]) expect(offAt(auto, ms, 0)).toBeLessThanOrEqual(3)
    for (const ms of [336000, 348000, 358000]) expect(offAt(auto, ms, 19)).toBeLessThanOrEqual(3)
  })

  // One tempo for the whole track cannot step, and leaning its line towards that ending would
  // slide the rest of the track off the kick.
  it('keeps a single tempo on the body of the track when only its ending holds displaced', () => {
    const fit = fitOf([...fineEvery(1000, 328000, () => 0), ...fineEvery(330000, 360000, () => 19)])
    const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fit, 0, [], false)
    for (const ms of [20000, 160000, 320000]) expect(offAt(auto, ms, 0)).toBeLessThanOrEqual(1)
  })

  // Symbol's own outro: three readings still on the ramp after the break, then the kicks hold.
  // Carried back into the break, the line through them misses the one before it as a splice
  // would, yet the kicks never settled, so the grid must bend and not yank a synced deck.
  it('bends into an outro whose kicks are still moving right after a break, though its lines miss like a splice', () => {
    const fit = fitOf([
      ...fineEvery(1000, 330000, () => 0),
      { ms: 342000, firstMs: 100 - 9 },
      { ms: 347000, firstMs: 100 - 16 },
      { ms: 349000, firstMs: 100 - 20 },
      ...fineEvery(354000, 378000, () => -20),
    ])
    const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fit, 0, [], true)
    const beats = drawn(auto, DURATION)
    const steps = beats.slice(1).map((b, i) => b - beats[i])
    const bends = steps.slice(1).map((s, i) => Math.abs(s - steps[i]))
    expect(Math.max(...bends)).toBeLessThanOrEqual(2)
  })

  // The ramp allowance is for the end of the track alone: an offbeat run after a break in the
  // middle, with only scraps of readings after it, must still be dropped as a misreading.
  it('drops an offbeat run after a break in the middle though only scraps are heard after it', () => {
    const fit = fitOf([
      ...fineEvery(1000, 200000, () => 0),
      ...fineEvery(212000, 230000, () => -9),
      ...fineEvery(260000, 264000, () => 12),
      ...fineEvery(300000, 304000, () => -12),
      ...fineEvery(340000, 344000, () => 12),
    ])
    const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fit, 0, [], true)
    for (const ms of [100000, 220000]) expect(offAt(auto, ms, 0)).toBeLessThanOrEqual(3)
  })

  // Readings carried a whole minute into a breakdown miss each other by more than a jump from
  // slope noise alone; a steady track must not step inside its breakdown for that.
  it('never steps inside a long breakdown of a steady track for the noise of its readings', () => {
    let seed = 22
    const noise = new Map<number, number>()
    const phaseAt = (ms: number) => {
      if (!noise.has(ms)) {
        seed = (seed * 16807) % 2147483647
        noise.set(ms, Math.round(((seed / 2147483647) * 2 - 1) * 5))
      }
      return noise.get(ms) as number
    }
    const fit = fitOf([...fineEvery(1000, 150000, phaseAt), ...fineEvery(220000, 378000, phaseAt)])
    const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fit, 0, [], true)
    const beats = drawn(auto, DURATION)
    const steps = beats.slice(1).map((b, i) => b - beats[i])
    const bends = steps.slice(1).map((s, i) => Math.abs(s - steps[i]))
    expect(Math.max(...bends)).toBeLessThanOrEqual(2)
  })

  // Eternity (Orphean Original Mix) plays its middle minute and a half at a slower tempo, so its
  // kicks fall behind the track's tempo by 2 ms more every second, 200 ms by the end of it.
  // Auto dropped every reading past an eighth of a beat as a misreading and left that minute
  // 13-30 ms off the kick; it must follow the drift as long as each reading carries on from the
  // one before.
  it('follows a part at another tempo that drifts further than an eighth of a beat, reading by reading', () => {
    const phaseAt = (ms: number) =>
      ms < 169000 ? 0 : ms < 264000 ? ((ms - 169000) * 2.2) / 1000 : 209
    const fit = fitOf(fineEvery(1000, 378000, phaseAt))
    const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fit, 0, [], true)
    for (const ms of [100000, 190000, 220000, 250000, 300000, 370000])
      expect(offAt(auto, ms, phaseAt(ms))).toBeLessThanOrEqual(3)
  })

  // One noisy reading near the line in the middle of that drift must not become the reading the
  // rest is followed from, or every reading after it is dropped and the grid steps half a beat.
  it('keeps following a drift past one stray reading near the line', () => {
    const phaseAt = (ms: number) =>
      ms < 169000 ? 0 : ms < 264000 ? ((ms - 169000) * 2.2) / 1000 : 209
    const fine = fineEvery(1000, 378000, phaseAt).map((p) =>
      Math.abs(p.ms - 237000) < 900 ? { ...p, firstMs: 103 } : p,
    )
    const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fitOf(fine), 0, [], true)
    for (const ms of [230000, 245000, 255000, 300000])
      expect(offAt(auto, ms, phaseAt(ms))).toBeLessThanOrEqual(3)
  })

  // Readings after a long break are no drift to follow: half a beat either way fits as well
  // across it, and the allowance a break earns belongs to the outro alone.
  it('never carries a drift across a long break into readings past an eighth of a beat', () => {
    const phaseAt = (ms: number) => (ms < 60000 ? 0 : ms < 100000 ? ((ms - 60000) * 1) / 1000 : 40)
    const fine = [...fineEvery(1000, 130000, phaseAt), ...fineEvery(250000, 378000, () => 90)]
    const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fitOf(fine), 0, [], true)
    for (const ms of [120000, 260000, 370000]) expect(offAt(auto, ms, 40)).toBeLessThanOrEqual(3)
  })

  // Do iT: two short parts drifting the same way, nearly three minutes apart. Followed reading
  // by reading, the second leans a one-tempo grid towards it and slides the first 95 ms off;
  // only a grid that may open zones can follow a part at another tempo.
  it('keeps a one-tempo Auto on the kicks of both parts, never leaning it towards a drift it cannot follow', () => {
    const phaseAt = (ms: number) =>
      ms < 100000 ? -28 + ((ms - 2000) * 1.5) / 1000 : -173 + ((ms - 192000) * 1.5) / 1000
    const fit = fitOf([...fineEvery(2000, 26000, phaseAt), ...fineEvery(192000, 221000, phaseAt)])
    const once = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fit, 0, [], false)
    for (const ms of [5000, 20000, 195000, 215000])
      expect(offAt(once, ms, phaseAt(ms))).toBeLessThanOrEqual(12)
  })

  // Bin noise as the detector reads it, a different draw for every seed, so a rule that only
  // holds for one lucky pattern fails on another.
  const binsOf = (seed: number) => {
    let state = seed * 7919 + 17
    return () => {
      state = (state * 16807) % 2147483647
      return [-2.2, -1.1, 0, 1.1, 2.2][state % 5]
    }
  }
  const SEEDS = Array.from({ length: 32 }, (_, i) => i + 1)
  const period = 60000 / BPM
  const beatsOf = (from: number, to: number, count: number) =>
    Array.from({ length: count }, (_, i) => from + Math.round(((to - from) * i) / (count - 1)))
  const clusters = [...beatsOf(4, 60, 13), ...beatsOf(143, 173, 4), ...beatsOf(707, 735, 7)]

  // A fixed-tempo track whose coarse tempo was misheard 0.15 % fast: every reading walks 1.5 ms
  // a second, the fold keeps three short parts of the walk minutes apart, and the one tempo laid
  // through them asking for no cut landed half a beat off over the gaps. The grid the track had
  // was the better guess.
  it('leaves the grid as it was when the one tempo it would lay misses readings it heard', () => {
    const noise = [-2.2, -2.2, -1.1, 0, 1.1, 2.2, 2.2]
    const fit = {
      bpm: BPM * 1.0015,
      firstMs: 200,
      fine: clusters.map((n, i) => ({
        ms: 100 + n * period,
        firstMs: 100 + n * period + (i >= 17 ? noise[i - 17] : 0),
      })),
    }
    const given = { bpm: BPM, anchorMs: 100 }
    expect(autoFitGrid(given, fit, 0, [], true)).toBe(given)
  })

  // Whatever Auto does with zones on these, it either lays what it always laid or leaves the grid:
  // the single tempo it lays is the one Auto without zones lays on the same grid, and a master
  // that breathes keeps every zone it follows.
  const sameGridAs = (a: EditableGrid, b: EditableGrid) => JSON.stringify(a) === JSON.stringify(b)
  const laysOnlyWhatItAlwaysLaid = (fit: GridFit, anchorMs: number) => {
    const given = { bpm: BPM, anchorMs }
    const auto = autoFitGrid(given, fit, 0, [], true)
    return (
      auto === given ||
      auto.zones !== undefined ||
      sameGridAs(auto, autoFitGrid(given, fit, 0, [], false))
    )
  }

  it('lays only what it always laid, or nothing, on three short parts of a walk whatever the noise and the tempo heard', () => {
    for (const err of [0.0015, -0.0015])
      for (const near of [false, true])
        for (const seed of SEEDS) {
          const bin = binsOf(seed)
          const fit = {
            bpm: BPM * (1 + err),
            firstMs: near ? 100 + ((seed * 7) % 21) - 10 : 100 + ((seed * 37) % Math.round(period)),
            fine: clusters.map((n) => ({
              ms: 100 + n * period,
              firstMs: 100 + n * period + bin(),
            })),
          }
          expect(laysOnlyWhatItAlwaysLaid(fit, 100), `err ${err} near ${near} seed ${seed}`).toBe(
            true,
          )
        }
  })

  it('follows a master whose tempo breathes through any draw of bin noise, heard all along or with windows unheard', () => {
    for (const unheard of [false, true])
      for (const seed of SEEDS) {
        const bin = binsOf(seed)
        const fit = fitOf(
          fineEvery(1000, 378000, (ms) => 10 * Math.sin((2 * Math.PI * ms) / 60000) + bin()).filter(
            (_, i) => !unheard || ![3, 4].includes(i % 7),
          ),
        )
        const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fit, 0, [], true)
        expect(auto.zones?.length, `unheard ${unheard} seed ${seed}`).toBeGreaterThan(8)
        expect(laysOnlyWhatItAlwaysLaid(fit, 120), `unheard ${unheard} seed ${seed}`).toBe(true)
      }
  }, 60000)

  // Music After Death comes back 0.44 of a beat late after a pause: folded, the kicks after it
  // read 26 ms before the line, and the zone Auto laid there sat on the off-beat hats.
  it('lays the part after a jump of nearly half a beat on its kicks, whichever side the fit heard', () => {
    const jump = 0.44 * (60000 / BPM)
    for (const lineAfter of [false, true]) {
      const phaseAt = (ms: number) => (ms < 130000 ? 0 : jump) - (lineAfter ? jump : 0)
      const fit = fitOf([
        ...fineEvery(1000, 120000, phaseAt),
        ...fineEvery(140000, 378000, phaseAt),
      ])
      const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 + phaseAt(0) }, fit, 0, [], true)
      for (const ms of [30000, 110000, 145000, 250000, 370000])
        expect(
          offAt(auto, ms, phaseAt(ms)),
          `line after ${lineAfter} at ${ms}`,
        ).toBeLessThanOrEqual(3)
    }
  })

  // One tempo cannot follow both sides of that jump. Folded, the side 0.44 of a beat away read
  // 26 ms off the line and leaned the tempo towards it, sliding the side it lays off its kicks
  // towards the hats; it has to be left out, as any part a single tempo cannot follow.
  it('keeps a one-tempo Auto on the kicks of the side it lays, never leaning it towards the side a jump of nearly half a beat away', () => {
    const jump = 0.44 * (60000 / BPM)
    const wobble = (ms: number) => (Math.round(ms / 1714) % 3) - 1
    const phaseAt = (ms: number) => (ms < 130000 ? -jump : 0)
    const fit = fitOf([
      ...fineEvery(1000, 120000, (ms) => phaseAt(ms) + wobble(ms)),
      ...fineEvery(140000, 378000, (ms) => phaseAt(ms) + wobble(ms) / 2),
    ])
    const once = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fit, 0, [], false)
    for (const ms of [145000, 250000, 370000])
      expect(offAt(once, ms, phaseAt(ms)), `at ${ms}`).toBeLessThanOrEqual(3)
  })

  // The owner's rule: a detector on the off-beat for stretches at the kicks' folded level still
  // reads on the line. Kicks heard between two longer hat stretches, with no pause where the
  // music could have jumped, must not be taken for hats and move a right grid half a beat.
  it('leaves a grid on the kicks where the detector hears the hats around a stretch of kicks', () => {
    const hats = 30000 / BPM
    const read = (parts: [number, number][]) =>
      fitOf(
        parts
          .flatMap(([phase, count]) => Array<number>(count).fill(phase))
          .map((phase, i) => ({ ms: 1000 + i * 1714, firstMs: 100 + phase })),
      )
    const probes: [number, number][][] = [
      [
        [12, 30],
        [hats, 25],
        [0, 18],
        [hats, 25],
      ],
      [
        [15, 20],
        [hats, 20],
        [0, 15],
        [hats, 20],
        [15, 20],
      ],
    ]
    for (const [p, parts] of probes.entries())
      for (const zones of [false, true]) {
        const fit = read(parts)
        const auto = autoFitGrid({ bpm: BPM, anchorMs: 100 }, fit, 0, [], zones)
        const end = fit.fine[fit.fine.length - 1].ms
        for (const ms of [5000, end / 2, end - 2000])
          expect(offAt(auto, ms, 0), `probe ${p}, zones ${zones}, at ${ms}`).toBeLessThanOrEqual(16)
      }
  })

  // Owner's ruling 17/12: after a pause only a stretch as short as Music After Death's hats, six
  // readings, is taken for the hats. Ten or twelve readings of kicks between hat stretches after
  // a pause are the kicks, and a grid on them must stay there.
  it('leaves a grid on the kicks where the detector hears the hats around longer kicks after a pause', () => {
    const hats = 30000 / BPM
    const PAUSE = Number.NaN
    const read = (parts: [number, number][]) =>
      fitOf(
        parts
          .flatMap(([phase, count]) => Array<number>(count).fill(phase))
          .map((phase, i) => ({ ms: 1000 + i * 1714, firstMs: 100 + phase }))
          .filter((p) => !Number.isNaN(p.firstMs)),
      )
    const probes: [number, number][][] = [
      [
        [15, 20],
        [PAUSE, 8],
        [hats, 20],
        [0, 10],
        [hats, 20],
        [15, 20],
      ],
      [
        [12, 30],
        [PAUSE, 8],
        [hats, 25],
        [0, 12],
        [hats, 25],
      ],
    ]
    for (const [p, parts] of probes.entries())
      for (const zones of [false, true]) {
        const fit = read(parts)
        const auto = autoFitGrid({ bpm: BPM, anchorMs: 100 }, fit, 0, [], zones)
        for (const { ms } of fit.fine.filter((_, i) => i % 5 === 0))
          expect(offAt(auto, ms, 0), `probe ${p}, zones ${zones}, at ${ms}`).toBeLessThanOrEqual(16)
      }
  })

  // The accepted limit (owner, 17/12): six readings of kicks between hat runs of a jump's length
  // after a pause read as Music After Death's hats do. With zones Auto lays the part after the
  // pause on the hats; with one tempo it stays on the kicks of the longer side.
  it('lays six readings of kicks between long hat runs after a pause on the hats, with zones only', () => {
    const hats = 30000 / BPM
    const parts: [number, number][] = [
      [12, 30],
      [Number.NaN, 8],
      [hats, 25],
      [0, 6],
      [hats, 25],
    ]
    const fit = fitOf(
      parts
        .flatMap(([phase, count]) => Array<number>(count).fill(phase))
        .map((phase, i) => ({ ms: 1000 + i * 1714, firstMs: 100 + phase }))
        .filter((p) => !Number.isNaN(p.firstMs)),
    )
    const once = autoFitGrid({ bpm: BPM, anchorMs: 100 }, fit, 0, [], false)
    const split = autoFitGrid({ bpm: BPM, anchorMs: 100 }, fit, 0, [], true)
    for (const ms of [10000, 80000, 150000])
      expect(offAt(once, ms, 12), `one tempo at ${ms}`).toBeLessThanOrEqual(1)
    expect(offAt(split, 10000, 12)).toBeLessThanOrEqual(1)
    for (const ms of [80000, 150000])
      expect(offAt(split, ms, hats), `zones at ${ms}`).toBeLessThanOrEqual(1)
  })

  // The audit reads every eight beats and drops a window it is not sure of, so a run held for
  // minutes after a jump often misses a reading; one missing reading is no silence.
  it('opens the level a jump leaves though a reading of it is missing every few', () => {
    const step = (8 * 60000) / BPM
    const phaseAt = (ms: number) => (ms < 130000 ? 0 : 60)
    const fine = Array.from({ length: Math.floor(377000 / step) }, (_, i) => 1000 + i * step)
      .filter((ms) => ms < 120000 || ms > 140000)
      .filter((ms, i) => ms < 130000 || i % 4 !== 3)
      .map((ms) => ({ ms, firstMs: 100 + phaseAt(ms) }))
    const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fitOf(fine), 0, [], true)
    for (const ms of [30000, 110000, 145000, 250000, 370000])
      expect(offAt(auto, ms, phaseAt(ms)), `at ${ms}`).toBeLessThanOrEqual(3)
  })

  // Two scraps of misreadings at one level with a silence between them span the 56 beats from
  // first to last, but nothing was heard holding that level in between, so they open no zone.
  it('opens no level for two scraps of stray readings at one level a silence apart', () => {
    const at = (ms: number, phase: number) => ({ ms, firstMs: 100 + phase })
    const fit = fitOf([
      ...fineEvery(1000, 149000, () => 0),
      at(150000, 60),
      at(152000, 60),
      at(154000, 60),
      at(195000, 61),
      at(197000, 61),
      at(199000, 61),
      ...fineEvery(200000, 378000, () => 0),
    ])
    const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fit, 0, [], true)
    for (const ms of [100000, 152000, 175000, 197000, 250000])
      expect(offAt(auto, ms, 0), `at ${ms}`).toBeLessThanOrEqual(3)
  })

  // A step past an eighth of a beat after a break: no reading after it carries on from one
  // before, yet two minutes of readings that hold together are the music, not a misreading.
  it('lays the part after a step past an eighth of a beat on its kicks when it holds for minutes', () => {
    const phaseAt = (ms: number) => (ms < 130000 ? 0 : 60)
    const fit = fitOf([...fineEvery(1000, 120000, phaseAt), ...fineEvery(140000, 378000, phaseAt)])
    const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fit, 0, [], true)
    for (const ms of [30000, 110000, 145000, 250000, 370000])
      expect(offAt(auto, ms, phaseAt(ms)), `at ${ms}`).toBeLessThanOrEqual(3)
  })

  // Music After Death comes back after a 20 s pause 180 ms off, its first reading 6 ms past the
  // rest. A step waited for the kicks to settle from that first reading, and the line bent
  // through the pause instead, 25-37 ms off the last kicks before it. A first reading off the
  // way a ramp takes is no ramp.
  it('steps across a pause when only the first reading after it is still settling, off the way a ramp takes', () => {
    const phaseAt = (ms: number) => (ms < 130000 ? 0 : 60)
    const settling = [6, 0, 0, -2]
    const after = fineEvery(140000, 378000, phaseAt).map((p, i) => ({
      ...p,
      firstMs: p.firstMs + (settling[i] ?? 0),
    }))
    const fit = fitOf([...fineEvery(1000, 120000, phaseAt), ...after])
    const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fit, 0, [], true)
    for (const ms of [100000, 116000, 119000, 150000, 250000])
      expect(offAt(auto, ms, phaseAt(ms)), `at ${ms}`).toBeLessThanOrEqual(3)
  })

  // Blackhole's master was spliced in a 23 s break: the kicks sit 13 ms later after it and
  // stay there. Bending through the break instead would leave the minute after it off the kick.
  it('steps at a splice hidden in a break when the kicks settle right after it', () => {
    const phaseAt = (ms: number) => (ms < 75000 ? -10 : 3)
    const fit = fitOf([...fineEvery(1000, 63000, phaseAt), ...fineEvery(86000, 378000, phaseAt)])
    const auto = autoFitGrid({ bpm: BPM, anchorMs: 120 }, fit, 0, [], true)
    for (const ms of [30000, 62000, 87000, 95000, 200000])
      expect(offAt(auto, ms, phaseAt(ms))).toBeLessThanOrEqual(3)
  })

  it('carries every cue onto the beat beside it when Auto opens zones, never counting its beats from another anchor', () => {
    const fit = fitOf(fineEvery(1000, 378000, (ms) => 10 * Math.sin((2 * Math.PI * ms) / 60000)))
    const before = { bpm: BPM, anchorMs: 100 }
    const auto = autoFitGrid(before, fit, 0, [], true)
    expect(auto.zones?.length).toBeGreaterThan(1)
    for (const ms of drawn(before, DURATION).filter((_, i) => i % 37 === 0)) {
      const carried = carryOntoGrid(before, auto, ms, 20)
      expect(Math.abs((carried ?? Number.NaN) - ms)).toBeLessThanOrEqual(15)
    }
  })

  it('carries every cue onto the beat beside it from a grid read back with zones, so a second Auto never throws them minutes away', () => {
    const fit = fitOf(fineEvery(1000, 378000, (ms) => 10 * Math.sin((2 * Math.PI * ms) / 60000)))
    const auto = autoFitGrid({ bpm: BPM, anchorMs: 100 }, fit, 0, [], true)
    const tempos = gridTempos(auto, DURATION)
    const saved = gridBeats(auto, DURATION).map((b, i) => ({
      ms: Math.round(b.ms),
      beat: b.beat,
      bpm: Math.round(tempos[i] * 100) / 100,
    }))
    const read = editableGridOf(saved) as EditableGrid
    const again = autoFitGrid(read, fit, 0, [], true)
    for (const b of saved.filter((_, i) => i % 37 === 0)) {
      const carried = carryOntoGrid(read, again, b.ms, 20)
      expect(Math.abs((carried ?? Number.NaN) - b.ms)).toBeLessThanOrEqual(15)
    }
  })
})

describe('autoFitGrid keeps the bar of the program grid', () => {
  const program = { bpm: 150, anchorMs: 1600 }
  const fit = { bpm: 150, firstMs: 0 }
  const kicks = drawn(program, 360000)

  // A DJ nudging the grid more than half a beat away and pressing Auto got every line back on
  // a kick but beat 1 on the kick before, and the bars and phrases counted from the wrong one.
  it('puts beat 1 back on the kick the program had it on, however far the DJ moved the grid before', () => {
    for (const shift of [-150, -250, -290, 250])
      for (const zones of [true, false])
        expect(
          autoFitGrid(shiftGrid(program, shift), fit, 30000, kicks, zones, program).anchorMs,
        ).toBeCloseTo(1600, 3)
  })

  it('keeps the beat 1 the DJ chose with the downbeat button, a whole beat or more from the program one', () => {
    for (const [anchorMs, want] of [
      [2000, 2000],
      [2400, 2400],
      [1970, 2000],
      [800, 800],
    ])
      expect(
        autoFitGrid({ bpm: 150, anchorMs }, fit, 30000, kicks, true, program).anchorMs,
      ).toBeCloseTo(want, 3)
  })

  it('counts the bar from the draft when there is no program grid to go by', () => {
    expect(
      autoFitGrid(shiftGrid(program, -250), fit, 30000, kicks, true, null).anchorMs,
    ).toBeCloseTo(1200, 3)
  })
})

describe('Auto on a track whose kicks come back 0.45 of a beat late after a pause', () => {
  // Music After Death (Di Carlo Roller Mix): the fine readings of the real file, every four beats,
  // as [first reading, readings in a row, ms from the line of one tempo]. The kicks sit 13-22 ms
  // after the line until the pause at 2:25 and come back 180 ms later at 2:45, so they read near
  // half a beat either side of the line; the hats are heard instead at 3:01-3:09.
  const BPM = 150.98375194454513
  const LINE_MS = 382.9054401909019
  const P = 60000 / BPM
  const READ: [number, number, number][] = [
    [1, 14, 13.5],
    [15, 13, 15.5],
    [28, 5, 17.6],
    [33, 1, 19.7],
    [34, 1, 17.6],
    [35, 5, 19.7],
    [40, 4, -179],
    [47, 2, 17.6],
    [49, 23, 19.7],
    [72, 1, 21.7],
    [73, 1, 19.7],
    [74, 3, 21.7],
    [77, 2, 19.7],
    [79, 10, 21.7],
    [90, 1, 15.5],
    [91, 1, 13.5],
    [104, 1, -191.5],
    [105, 2, -197.7],
    [107, 1, 197.7],
    [108, 5, -197.7],
    [113, 1, -193.5],
    [114, 6, 1],
    [120, 2, -195.6],
    [122, 2, 5.2],
    [124, 1, -193.5],
    [127, 1, -187.3],
    [128, 1, -197.7],
    [129, 3, -193.5],
    [132, 6, -191.5],
    [138, 3, -193.5],
    [141, 1, -195.6],
    [142, 6, -193.5],
    [148, 10, -195.6],
    [158, 1, -197.7],
    [159, 1, -195.6],
    [160, 3, -197.7],
    [163, 3, 197.7],
    [166, 1, -197.7],
    [167, 2, 197.7],
    [169, 2, -1],
    [175, 1, 195.6],
    [176, 2, 197.7],
    [178, 2, 195.6],
    [180, 2, 197.7],
    [182, 6, 195.6],
    [188, 5, 193.5],
    [193, 7, 191.5],
    [200, 5, 189.4],
    [205, 4, 187.3],
  ]
  const fine = READ.flatMap(([from, count, d]) =>
    Array.from({ length: count }, (_, i) => ({ ms: (from + i) * 4 * P, firstMs: LINE_MS + d })),
  )
  const fit = { bpm: BPM, firstMs: LINE_MS, fine }
  const program = { bpm: 150.96, anchorMs: 75 }
  const kicks = drawn(program, 335000)
  const offKick = (grid: EditableGrid, ms: number, d: number) => {
    const kick = LINE_MS + d + Math.round((ms - LINE_MS - d) / P) * P
    return Math.min(...drawn(grid, 335000).map((b) => Math.abs(b - kick)))
  }

  // Auto laid the whole part after the pause on the hats, half a beat off the kicks, with
  // zones at 1:31, 2:12, 2:54 and 3:33 and none where the kicks jump; followed onto the kicks, it
  // still bent through the pause and left the kicks before it 16 ms off at 2:17.
  it('lays the part after the pause on its kicks and the part before on its own', () => {
    const auto = autoFitGrid(program, fit, 0, kicks, true, program)
    for (const [ms, d] of [
      [30000, 15.5],
      [120000, 21.7],
      [136700, 21.7],
      [175000, -197.7],
      [230000, -193.5],
      [300000, 193.5],
      [325000, 189.4],
    ])
      expect(offKick(auto, ms, d), `at ${ms}`).toBeLessThanOrEqual(5)
  })
})

// A grid read on its own lines stays so while the DJ only touches it up: the lines it was read
// on are still the ones it has. Past a quarter beat a line sits nearer another beat, and a grid
// of another shape is another grid, so there the reading starts again on the program's lines.
describe('a touch-up of a grid', () => {
  const bpm = 120
  const grid: EditableGrid = { bpm, anchorMs: 187.5 }
  const until = 400000
  const zoned: EditableGrid = { ...grid, zones: [{ fromMs: 200000, bpm, anchorMs: 200187.5 }] }

  it.each([
    ['nudged 5 ms', shiftGrid(grid, 5), true],
    ['nudged back 5 ms', shiftGrid(grid, -5), true],
    ['moved just short of a quarter beat', shiftGrid(grid, 124), true],
    ['on its downbeat a beat on', shiftGrid(grid, 500), true],
    ['laid from a line two beats on, 5 ms back', shiftGrid(grid, 995), true],
    ['at a tempo a hair off over the track', { bpm: 120.005, anchorMs: 187.5 }, true],
    ['moved a quarter beat', shiftGrid(grid, 125), false],
    ['moved half a beat', shiftGrid(grid, 250), false],
    [
      'at a tempo that drifts a quarter beat away along the track',
      { bpm: 120.1, anchorMs: 187.5 },
      false,
    ],
    ['at double the tempo', { bpm: 240, anchorMs: 187.5 }, false],
    ['at half the tempo', { bpm: 60, anchorMs: 187.5 }, false],
    ['with an anchor added where its lines already are', zoned, true],
    [
      'with an anchor added and the zone after it moved half a beat',
      { ...grid, zones: [{ fromMs: 200000, bpm, anchorMs: 200437.5 }] },
      false,
    ],
    [
      'with two anchors added at once',
      {
        ...grid,
        zones: [
          { fromMs: 100000, bpm, anchorMs: 100187.5 },
          { fromMs: 200000, bpm, anchorMs: 200187.5 },
        ],
      },
      false,
    ],
  ])('is a touch-up %s: %s', (_case, now, touched) => {
    expect(isTouchUp(grid, now as EditableGrid, until)).toBe(touched)
  })

  it('is no touch-up where a zone is taken away', () => {
    expect(isTouchUp(zoned, grid, until)).toBe(false)
  })

  it('is a touch-up of a zoned grid nudged in one zone', () => {
    const nudged = { ...zoned, zones: [{ fromMs: 200000, bpm, anchorMs: 200192.5 }] }
    expect(isTouchUp(zoned, nudged, until)).toBe(true)
  })

  it('says nothing of grids with no line to compare', () => {
    expect(isTouchUp(grid, shiftGrid(grid, 5), 0)).toBe(false)
  })

  // A first line a few ms into the track nudged back falls before 0, and one a few ms before it
  // nudged on comes in: the line is the same, only the track's edge cuts it from one grid.
  it.each([
    ['a first line at 3 ms nudged back 10 ms', { bpm, anchorMs: 3 }, -10, true],
    ['a first line at -3 ms nudged on 10 ms', { bpm, anchorMs: -3 }, 10, true],
    ['a first line at 3 ms moved back a quarter beat', { bpm, anchorMs: 3 }, -125, false],
    ['a first line at -3 ms moved on half a beat', { bpm, anchorMs: -3 }, 250, false],
  ])('at the start of the track, is a touch-up %s: %s', (_case, start, by, touched) => {
    expect(isTouchUp(start, shiftGrid(start, by as number), until)).toBe(touched)
  })

  // A zone's first line can sit a few ms past where the zone begins: nudged back, the zone before
  // takes that span and the line is cut, though it moved no more than the rest.
  it.each([
    ['nudged back over the start of its zone', 200253, 200243, true],
    ['nudged on over the start of its zone', 200243, 200253, true],
    ['moved half a beat over the start of its zone', 200253, 200003, false],
  ])('is a touch-up of a zone %s: %s', (_case, wasAnchor, nowAnchor, touched) => {
    const base = { bpm, anchorMs: 437.5 }
    const zone = (anchorMs: number): EditableGrid => ({
      ...base,
      zones: [{ fromMs: 200000, bpm, anchorMs }],
    })
    expect(isTouchUp(zone(wasAnchor as number), zone(nowAnchor as number), until)).toBe(touched)
  })

  const laid = autoFitGrid(
    grid,
    {
      bpm,
      firstMs: 0,
      phases: Array.from({ length: 40 }, (_, i) => ({ ms: 9000 * (i + 1), firstMs: 0 })),
      engineData: { lays: 1 },
    },
    0,
    drawn(grid, until),
    false,
    null,
    { engine: fixtureGridEngine, watched: true },
  )

  it('carries the reading on its own lines over to a touch-up of a grid read so', () => {
    expect(readsOnOwnLines(laid)).toBe(true)
    expect(readsOnOwnLines(linesCarriedOver(laid, shiftGrid(laid, 5), until))).toBe(true)
  })

  it('carries nothing past a touch-up, nor from a grid read on the program’s lines', () => {
    expect(readsOnOwnLines(linesCarriedOver(laid, shiftGrid(laid, 250), until))).toBe(false)
    expect(readsOnOwnLines(linesCarriedOver(grid, shiftGrid(grid, 5), until))).toBe(false)
    expect(readsOnOwnLines(linesCarriedOver(null, shiftGrid(grid, 5), until))).toBe(false)
  })
})

// A save waits in the program's queue as data: it comes back over IPC, or after a restart, as
// another object than the grid the editor read on its own lines, and only its flag tells so.
describe('a grid back from the program’s queue', () => {
  const grid: EditableGrid = { bpm: 120, anchorMs: 0 }

  it('reads on its own lines when it was saved so', () => {
    const back = queuedGridOf({ grid: { ...grid }, ownLines: true })
    expect(back).toEqual(grid)
    expect(readsOnOwnLines(back ?? null)).toBe(true)
  })

  it('reads on the program’s lines when it was saved with no flag', () => {
    expect(readsOnOwnLines(queuedGridOf({ grid: { ...grid } }) ?? null)).toBe(false)
  })

  it('is no grid where the save carries none', () => {
    expect(queuedGridOf({ ownLines: true })).toBeUndefined()
  })
})
