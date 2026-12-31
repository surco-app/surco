import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { HOT_KINDS } from '../shared/cueRules'
import { editableGridOf } from '../shared/gridEdit'
import { hotCueColor } from '../shared/rekordboxCueColors'
import { traktorContentId } from '../shared/traktorContent'
import {
  readTraktorTrackCues,
  traktorCueElements,
  traktorEntryBlock,
  traktorHasDjCues,
} from './traktorCues'
import { rekordboxColorOf } from './traktorNmlCues'
import { TRAKTOR_TYPE_COLOR } from './traktorPlaylists'

const KEY = 'Macintosh HD/:Users/:dj/:Music/:power.flac'
const ID = traktorContentId(KEY)

const GRID =
  '<CUE_V2 NAME="AutoGrid" DISPL_ORDER="0" TYPE="4" START="11.333358" LEN="0.000000" REPEATS="-1" HOTCUE="-1"><GRID BPM="128.000000"></GRID>\n</CUE_V2>'
const DJOTAS = [
  GRID,
  '<CUE_V2 NAME="AutoGrid" DISPL_ORDER="0" TYPE="0" START="11.333358" LEN="0.000000" REPEATS="-1" HOTCUE="0" COLOR="#FFFFFF"></CUE_V2>',
  '<CUE_V2 NAME="n.n." DISPL_ORDER="0" TYPE="3" START="13739.225711" LEN="0.000000" REPEATS="-1" HOTCUE="1"></CUE_V2>',
  '<CUE_V2 NAME="n.n." DISPL_ORDER="0" TYPE="0" START="92674.606740" LEN="0.000000" REPEATS="-1" HOTCUE="2"></CUE_V2>',
  '<CUE_V2 NAME="n.n." DISPL_ORDER="0" TYPE="1" START="133858.283798" LEN="0.000000" REPEATS="-1" HOTCUE="3"></CUE_V2>',
  '<CUE_V2 NAME="n.n." DISPL_ORDER="0" TYPE="5" START="187053.866666" LEN="1715.986544" REPEATS="-1" HOTCUE="4"></CUE_V2>',
]

const entry = (cues: string[], key = KEY) => {
  const file = key.slice(key.lastIndexOf('/:') + 2)
  const dir = key.slice('Macintosh HD'.length, key.lastIndexOf('/:') + 2)
  return `<ENTRY TITLE="The Power"><LOCATION DIR="${dir}" FILE="${file}" VOLUME="Macintosh HD" VOLUMEID="v"></LOCATION>\n<INFO PLAYTIME="240" PLAYTIME_FLOAT="240.000000" IMPORT_DATE="2026/10/1"></INFO>\n${cues.join('\n')}\n</ENTRY>`
}

const nml = (...entries: string[]) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>\n<NML VERSION="20"><COLLECTION ENTRIES="${entries.length}">\n${entries.join('\n')}\n</COLLECTION></NML>`

const colorOf = (type: number) => rekordboxColorOf(TRAKTOR_TYPE_COLOR[type])

describe('readTraktorTrackCues', () => {
  it('reads the hot cues on buttons 2 to 8 under letters A to G, keeping the DJ load, fade and loop cues locked', () => {
    const read = readTraktorTrackCues(nml(entry(DJOTAS)), ID)
    expect(read?.cues).toEqual([
      { id: '2', ms: 13739.225711, kind: HOT_KINDS[0], color: colorOf(3), loop: true },
      { id: '3', ms: 92674.60674, kind: HOT_KINDS[1], color: colorOf(0) },
      { id: '4', ms: 133858.283798, kind: HOT_KINDS[2], color: colorOf(1), loop: true },
      { id: '5', ms: 187053.866666, kind: HOT_KINDS[3], color: colorOf(5), loop: true },
    ])
  })

  it('shows a load cue in the yellow Traktor paints it, not the amber beside it', () => {
    const [load] = readTraktorTrackCues(nml(entry(DJOTAS)), ID)?.cues ?? []
    expect(hotCueColor(load.color)).toBe('#c3af04')
  })

  // Traktor has no CALL: a cue without a button is the DJ's own marker there, so Surco
  // leaves it out of the editor and never moves or deletes it.
  it('leaves cues without a button out of the editor', () => {
    const memory = (ms: number) =>
      `<CUE_V2 NAME="n.n." DISPL_ORDER="0" TYPE="0" START="${ms}" LEN="0.000000" REPEATS="-1" HOTCUE="-1"></CUE_V2>`
    const read = readTraktorTrackCues(nml(entry([GRID, memory(1000), memory(2000)])), ID)
    expect(read?.cues).toEqual([])
  })

  it('keeps whatever holds button 1 out of the editor even when it is not AutoGrid', () => {
    const intro =
      '<CUE_V2 NAME="Intro" DISPL_ORDER="0" TYPE="0" START="500.000000" LEN="0.000000" REPEATS="-1" HOTCUE="0"></CUE_V2>'
    expect(readTraktorTrackCues(nml(entry([GRID, intro])), ID)?.cues).toEqual([])
  })

  it('lays the beat grid from the grid marker as the first beat of a bar, across the whole track', () => {
    const read = readTraktorTrackCues(nml(entry(DJOTAS)), ID)
    expect(read?.analysed).toBe(true)
    expect(read?.durationMs).toBe(240000)
    expect(read?.grid[0]).toEqual({ ms: 11.333358, beat: 1 })
    const grid = read?.grid ?? []
    expect(grid[1].ms - grid[0].ms).toBeCloseTo(468.75, 6)
    expect(read?.grid.slice(0, 6).map((b) => b.beat)).toEqual([1, 2, 3, 4, 1, 2])
    expect(read?.grid.at(-1)?.ms).toBeLessThanOrEqual(240000)
  })

  it('extends the grid back before a marker that sits late in the track', () => {
    const late = GRID.replace('START="11.333358"', 'START="1000.000000"')
    const read = readTraktorTrackCues(nml(entry([late])), ID)
    expect(read?.grid[0].ms).toBeCloseTo(62.5, 6)
    expect(read?.grid.find((b) => Math.abs(b.ms - 1000) < 0.001)?.beat).toBe(1)
  })

  // A DJ adds a grid marker where the tempo changes or the beat drifts, and Traktor plays the
  // beats from each marker at its own tempo, the marker on a downbeat. Reading only the first
  // one showed a single tempo past the second marker, so the cues Surco snapped there fell
  // off the beats the DJ hears in Traktor.
  it('lays the beats of each grid marker from where it sits, at its own tempo', () => {
    const second =
      '<CUE_V2 NAME="Beat Marker" DISPL_ORDER="0" TYPE="4" START="60000.000000" LEN="0.000000" REPEATS="-1" HOTCUE="-1"><GRID BPM="120.000000"></GRID></CUE_V2>'
    const grid = readTraktorTrackCues(nml(entry([GRID, second])), ID)?.grid ?? []
    const before = grid.filter((b) => b.ms < 60000)
    const after = grid.filter((b) => b.ms >= 60000)
    expect(before[0]).toEqual({ ms: 11.333358, beat: 1 })
    expect(before[1].ms - before[0].ms).toBeCloseTo(468.75, 6)
    expect(after[0]).toEqual({ ms: 60000, beat: 1 })
    expect(after[1].ms - after[0].ms).toBeCloseTo(500, 6)
    expect(after.slice(0, 5).map((b) => b.beat)).toEqual([1, 2, 3, 4, 1])
    expect(after.at(-1)?.ms).toBeLessThanOrEqual(240000)
  })

  // Surco writes one marker back to Traktor: a grid with several is shown in zones, which the
  // editor keeps locked for Traktor instead of saving a single tempo over the DJ's markers.
  it('reads a grid with several markers as zones, so the editor does not offer it as one tempo', () => {
    const second =
      '<CUE_V2 NAME="Beat Marker" DISPL_ORDER="0" TYPE="4" START="60000.000000" LEN="0.000000" REPEATS="-1" HOTCUE="-1"><GRID BPM="120.000000"></GRID></CUE_V2>'
    const grid = readTraktorTrackCues(nml(entry([GRID, second])), ID)?.grid ?? []
    expect(editableGridOf(grid)?.zones?.length).toBeGreaterThan(0)
  })

  it('tells several markers apart even on one tempo, where the beats alone look like a plain grid', () => {
    const second =
      '<CUE_V2 NAME="Beat Marker" DISPL_ORDER="0" TYPE="4" START="60011.333358" LEN="0.000000" REPEATS="-1" HOTCUE="-1"><GRID BPM="128.000000"></GRID></CUE_V2>'
    const read = readTraktorTrackCues(nml(entry([GRID, second])), ID)
    expect(editableGridOf(read?.grid ?? [])?.zones).toBeUndefined()
    expect(read?.severalGridMarkers).toBe(true)
    expect(readTraktorTrackCues(nml(entry([GRID])), ID)?.severalGridMarkers).toBeUndefined()
  })

  it('says a track Traktor never analysed has no grid, so Auto mark asks for the analysis', () => {
    const read = readTraktorTrackCues(nml(entry([])), ID)
    expect(read).toMatchObject({ analysed: false, grid: [], phrases: [], wave: null })
  })

  it('reads nothing for a key the collection does not hold', () => {
    expect(readTraktorTrackCues(nml(entry(DJOTAS)), traktorContentId('X/:nope.mp3'))).toBeNull()
    expect(traktorEntryBlock(nml(entry(DJOTAS)), 'X/:nope.mp3')).toBeNull()
  })

  it('shows an extra grid marker set on a button as a locked cue, so that button is never given away', () => {
    const marker =
      '<CUE_V2 NAME="Beat Marker" DISPL_ORDER="0" TYPE="4" START="50000.000000" LEN="0.000000" REPEATS="-1" HOTCUE="2"><GRID BPM="128.000000"></GRID></CUE_V2>'
    expect(readTraktorTrackCues(nml(entry([GRID, marker])), ID)?.cues).toEqual([
      { id: '1', ms: 50000, kind: HOT_KINDS[1], color: expect.any(Number), loop: true },
    ])
  })

  it('leaves a cue on a button past 8 alone, since Surco has no letter for it', () => {
    const odd =
      '<CUE_V2 NAME="n.n." DISPL_ORDER="0" TYPE="0" START="1000.000000" LEN="0.000000" REPEATS="-1" HOTCUE="8"></CUE_V2>'
    expect(readTraktorTrackCues(nml(entry([GRID, odd])), ID)?.cues).toEqual([])
  })
})

describe('traktorHasDjCues', () => {
  const hasCues = (cues: string[]) =>
    traktorHasDjCues(traktorCueElements(traktorEntryBlock(nml(entry(cues)), KEY)?.block as string))

  it('Traktor AutoGrid and grid marker do not count', () => {
    expect(hasCues([GRID, DJOTAS[1]])).toBe(false)
  })

  it('a track Traktor only analysed in its real collection has none of the DJ', () => {
    const fixture = readFileSync(
      new URL('./fixtures/traktor-pro-4-collection.nml', import.meta.url),
      'utf8',
    )
    const analysed = traktorEntryBlock(
      fixture,
      'X:/:Music Library/:Beatport/:2018/:Top 100 Deep House (Nov 2018)/:05. Parfume (Dosem Remix).mp3',
    )
    expect(analysed).not.toBeNull()
    expect(traktorHasDjCues(traktorCueElements(analysed?.block as string))).toBe(false)
  })

  it("a Traktor loop alone does not count as the DJ's cues", () => {
    expect(hasCues([GRID, DJOTAS[1], DJOTAS[5]])).toBe(false)
  })

  it('a hot cue on a button counts', () => {
    expect(hasCues([GRID, DJOTAS[1], DJOTAS[3]])).toBe(true)
  })

  it('a Traktor cue with no button counts, since the DJ placed it', () => {
    expect(
      hasCues([
        GRID,
        '<CUE_V2 NAME="n.n." DISPL_ORDER="0" TYPE="0" START="5000.000000" LEN="0.000000" REPEATS="-1" HOTCUE="-1"></CUE_V2>',
      ]),
    ).toBe(true)
  })

  it('an AutoGrid-named cue the DJ moved onto a button still counts', () => {
    expect(
      hasCues([
        '<CUE_V2 NAME="AutoGrid" DISPL_ORDER="0" TYPE="0" START="5000.000000" LEN="0.000000" REPEATS="-1" HOTCUE="2"></CUE_V2>',
      ]),
    ).toBe(true)
  })
})

// A cue without a button or on button 1 stays out of the editor, but the track has it.
describe('the marks a Traktor track holds and the editor does not show', () => {
  const AUTO = DJOTAS[1]
  const cue = (hotcue: number, type = 0) =>
    `<CUE_V2 NAME="n.n." DISPL_ORDER="0" TYPE="${type}" START="5000.0" LEN="0.0" REPEATS="-1" HOTCUE="${hotcue}"></CUE_V2>`
  const left = (cues: string[]) => readTraktorTrackCues(nml(entry(cues)), ID)?.marksLeftOut

  it('tells of a cue without a button, one on button 1 and a loop without a button', () => {
    expect(left([GRID, AUTO, cue(-1)])).toBe(true)
    expect(left([GRID, cue(0)])).toBe(true)
    expect(left([GRID, cue(-1, 5)])).toBe(true)
  })

  it('does not count the grid, the cue Traktor puts on it or what the editor shows', () => {
    expect(left([GRID, AUTO])).toBe(undefined)
    expect(left(DJOTAS)).toBe(undefined)
  })
})
