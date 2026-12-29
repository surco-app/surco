// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type React from 'react'
import { useCallback, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Side, SideRelease } from '../../../shared/sides'
import type { DeclickConfig, NormalizeConfig } from '../../../shared/types'
import { useSides } from '../hooks/useSides'
import i18n from '../i18n'
import type { ConvertGate } from '../lib/batch'
import { trackSignature } from '../lib/dirty'
import { presentSongs } from '../lib/sides'
import type { TrackItem } from '../types'
import { SideEditor } from './SideEditor'

beforeEach(() => {
  Object.assign(window, { api: { platform: 'win32' } })
})
afterEach(cleanup)

const each: NormalizeConfig = { mode: 'loudness', targetLufs: -9, truePeakDb: -1, peakDb: -1 }
const off: DeclickConfig = { mode: 'off', noise: 'off' }

function track(id: string, over: Partial<TrackItem> = {}): TrackItem {
  return {
    id,
    inputPath: `/music/${id}.wav`,
    fileName: `${id}.wav`,
    listLabel: id,
    query: '',
    status: 'idle',
    meta: { title: id, artist: 'A' } as TrackItem['meta'],
    ...over,
  }
}

const side: Side = {
  recordingId: 'rec',
  collapsed: false,
  cuts: [{ sec: 201, gap: true }],
  declick: off,
  volume: 'each',
  each,
  songs: [
    { trackId: 'one', startSec: 0, endSec: 200, declick: off },
    { trackId: 'two', startSec: 202, endSec: 400, declick: off },
  ],
}

type Props = React.ComponentProps<typeof SideEditor>

// The side as App keeps it, so what a control does is read on the songs and not on a mock.
function mount(made: Side = side, over: Partial<Props> = {}) {
  const spies = {
    onRecut: vi.fn(),
    onFindRelease: vi.fn(),
    onConvert: vi.fn(),
    onConvertAgain: vi.fn(),
    onAddToAppleMusic: vi.fn(),
    onCleanUp: vi.fn(),
    onExportCollection: vi.fn(),
  }
  const held: {
    tracks: TrackItem[]
    update: (id: string, patch: Partial<TrackItem>) => void
    show: (props: Partial<Props>) => void
  } = { tracks: [], update: () => {}, show: () => {} }
  function Harness(): React.JSX.Element | null {
    const [tracks, setTracks] = useState([track('rec'), track('one'), track('two')])
    const [shown, setShown] = useState(over)
    const updateTrack = useCallback(
      (id: string, patch: Partial<TrackItem>) =>
        setTracks((now) => now.map((t) => (t.id === id ? { ...t, ...patch } : t))),
      [],
    )
    const { sides, add, change } = useSides({ tracks, updateTrack })
    held.tracks = tracks
    held.update = updateTrack
    held.show = setShown
    if (sides.length === 0)
      return <button type="button" data-testid="split" onClick={() => add(made)} />
    const songs = presentSongs(sides[0], tracks)
    return (
      <SideEditor
        side={sides[0]}
        recording={tracks[0]}
        songs={songs}
        asked={songs}
        libraryIndex={null}
        gate={{ ready: songs, missing: { count: 0, fields: [], apart: false }, mixed: false }}
        onChange={(patch) => change('rec', patch)}
        batchRun={null}
        onCancelBatch={vi.fn()}
        {...spies}
        {...shown}
      />
    )
  }
  render(<Harness />)
  fireEvent.click(screen.getByTestId('split'))
  const song = (id: string): TrackItem => held.tracks.find((t) => t.id === id) as TrackItem
  return {
    ...spies,
    song,
    update: (id: string, p: Partial<TrackItem>) => act(() => held.update(id, p)),
    show: (props: Partial<Props>) => act(() => held.show(props)),
  }
}

const press = (testid: string): void => {
  fireEvent.click(screen.getByTestId(testid))
}

describe('SideEditor', () => {
  it('sets the clicks of every song that follows the side', () => {
    const { song, update } = mount()
    update('two', { declick: { mode: 'strong', noise: 'off' } })
    press('declick-mode-soft')
    press('declick-noise-medium')
    expect(song('one').declick).toEqual({ mode: 'soft', noise: 'medium' })
    expect(song('two').declick).toEqual({ mode: 'strong', noise: 'off' })
    expect(song('rec').declick).toBeUndefined()
  })

  it('leaves a song with its own volume alone', () => {
    const { song, update } = mount()
    const own: NormalizeConfig = { ...each, targetLufs: -14 }
    update('two', { normalize: own })
    press('side-volume-none')
    expect(song('one').normalize?.mode).toBe('none')
    expect(song('two').normalize).toEqual(own)
    press('side-volume-whole')
    expect(song('one').normalize?.wholeSide).toBe(true)
    press('side-volume-each')
    expect(song('one').normalize).toEqual(each)
    expect(song('two').normalize).toEqual(own)
  })

  it('says what each song aims for', () => {
    mount()
    const target = screen.getByTestId('side-volume-target')
    expect(target).toHaveTextContent(i18n.t('normalize.row.target', { target: '-9' }))
    expect(target).toHaveAttribute('data-shown', 'true')
    // Its line keeps its place under the other two, so picking one moves nothing below.
    press('side-volume-whole')
    expect(screen.getByTestId('side-volume-target')).toHaveAttribute('data-shown', 'false')
  })

  // Picking the whole recording starts a read of the file that nothing showed.
  it('says the recording is being measured, and then how far its songs go', () => {
    const { show } = mount({ ...side, volume: 'whole' }, { wholeGain: 'measuring' })
    const line = (): HTMLElement => screen.getByTestId('side-volume-target')
    expect(line()).toHaveTextContent('Measuring the recording…')
    expect(line()).toHaveAttribute('data-shown', 'true')
    show({ wholeGain: 3.24 })
    expect(line()).toHaveTextContent('2 tracks go up 3.2 dB')
    show({ wholeGain: -1.5 })
    expect(line()).toHaveTextContent('2 tracks go down 1.5 dB')
    show({ wholeGain: 0.04 })
    expect(line()).toHaveTextContent('The volume stays as it is')
    show({ wholeGain: undefined })
    expect(line()).toHaveAttribute('data-shown', 'false')
  })

  it('says the peak each song goes to when that is what the side carries', () => {
    mount({ ...side, each: { ...each, mode: 'peak', peakDb: -2 } })
    expect(screen.getByTestId('side-volume-target')).toHaveTextContent(
      i18n.t('normalize.row.peak', { db: '-2' }),
    )
  })

  it('converts the songs from the side', () => {
    const { onConvert } = mount()
    expect(screen.getByTestId('process-btn')).toHaveTextContent(
      i18n.t('editor.convertTracks', { count: 2 }),
    )
    press('process-btn')
    expect(onConvert).toHaveBeenCalledTimes(1)
  })

  it('shows the run in the place of its button, which can stop it', () => {
    const onCancelBatch = vi.fn()
    mount(side, { batchRun: { done: 1, total: 2 }, onCancelBatch })
    expect(screen.queryByTestId('process-btn')).toBeNull()
    press('batch-run-cancel')
    expect(onCancelBatch).toHaveBeenCalledTimes(1)
  })

  // A record split without its release has songs with no artist, and a dead button would not say why.
  it('says why no song can be converted', () => {
    const gate: ConvertGate = {
      ready: [],
      missing: { count: 2, fields: ['artist'], apart: false },
      mixed: false,
    }
    const { onConvert } = mount(side, { gate })
    expect(screen.getByTestId('process-btn')).toBeDisabled()
    expect(screen.getByTestId('process-btn')).toHaveTextContent(
      i18n.t('editor.convertTracks', { count: 2 }),
    )
    expect(screen.getByTestId('side-left-out')).toHaveTextContent(i18n.t('fields.artist'))
    press('process-btn')
    expect(onConvert).not.toHaveBeenCalled()
  })

  const nothingLeft: ConvertGate = {
    ready: [],
    missing: { count: 0, fields: [], apart: false },
    mixed: false,
  }
  const convertedSide = () => {
    const made = mount(side, { gate: nothingLeft })
    for (const id of ['one', 'two'])
      made.update(id, {
        status: 'done',
        outputPath: `/out/${id}.aiff`,
        processedSignature: trackSignature(made.song(id)),
      })
    return made
  }

  // A dimmed button over songs already converted read as a conversion that could not be done.
  it('says its songs are converted in the place of its button', () => {
    convertedSide()
    expect(screen.getByTestId('export-success')).toHaveTextContent(
      i18n.t('verify.plainLine.exportedCount', { count: 2 }),
    )
    expect(screen.queryByTestId('process-btn')).toBeNull()
  })

  it('gives its button back once a converted song is edited', () => {
    const { song, update } = convertedSide()
    update('one', { meta: { ...song('one').meta, title: 'Other' } })
    expect(screen.queryByTestId('export-success')).toBeNull()
    expect(screen.getByTestId('process-btn')).toBeInTheDocument()
  })

  it('says it too when a search leaves a single song', () => {
    const { song } = convertedSide()
    cleanup()
    mount(side, { gate: nothingLeft, asked: [song('one')] })
    expect(screen.getByTestId('export-success')).toHaveTextContent(
      i18n.t('verify.plainLine.exportedCount', { count: 1 }),
    )
  })

  const oneConverted = (over: Partial<TrackItem>, gate: ConvertGate = nothingLeft): void => {
    const { song } = convertedSide()
    const asked = [{ ...song('one'), ...over }]
    cleanup()
    mount(side, { gate, asked })
  }

  // Read as a conversion like any other, a song whose file came out wrong went unnoticed.
  it('says the check of its only converted song failed', () => {
    oneConverted({
      verification: {
        status: 'mismatch',
        checks: [{ place: 'file', state: 'mismatch', detail: { key: 'fileMissing' } }],
      },
    })
    expect(screen.getByTestId('verify-batch-mismatch')).toHaveTextContent(
      i18n.t('verify.batch.mismatch', { count: 1 }),
    )
    expect(screen.getByTestId('export-success')).not.toHaveTextContent(
      i18n.t('verify.plainLine.exportedCount', { count: 1 }),
    )
  })

  it('says the check of its only converted song went well, and never offers to trash its cut', () => {
    oneConverted({ verification: { status: 'ok', checks: [] } })
    expect(screen.getByTestId('verify-batch-verified')).toHaveTextContent(
      `✓ ${i18n.t('verify.batch.verified', { count: 1 })}`,
    )
    expect(screen.queryByTestId('clean-up-previous')).toBeNull()
  })

  // Asked for alone, a song no try could measure is tried again, so its button has work to do.
  it('keeps its button over a single song that is asked to be measured again', () => {
    const unmeasured = { ...track('one'), status: 'done' as const, normalize: each }
    const asked = [{ ...unmeasured, normalizeUnmeasured: each }]
    mount(side, {
      asked,
      gate: { ...nothingLeft, ready: asked },
    })
    expect(screen.getByTestId('process-btn')).toBeEnabled()
  })

  it('hands the focus from its button to the run, and on to what the run leaves', () => {
    const { show } = mount()
    screen.getByTestId('process-btn').focus()
    show({ batchRun: { done: 0, total: 2 } })
    expect(screen.getByTestId('batch-run-cancel')).toHaveFocus()
    show({ batchRun: null })
    expect(screen.getByTestId('process-btn')).toHaveFocus()
  })

  // The focus goes from the button to Cancel while the key is still down.
  it('does not stop the run with the same Enter that started it', () => {
    const { show } = mount()
    screen.getByTestId('process-btn').focus()
    show({ batchRun: { done: 0, total: 2 } })
    const cancel = screen.getByTestId('batch-run-cancel')
    expect(fireEvent.keyDown(cancel, { key: 'Enter', repeat: true })).toBe(false)
    expect(fireEvent.keyDown(cancel, { key: 'Enter' })).toBe(true)
  })

  it('hands the focus from the run to its converted songs, and back when they convert again', () => {
    const { show } = convertedSide()
    show({ gate: nothingLeft, batchRun: { done: 1, total: 2 } })
    screen.getByTestId('batch-run-cancel').focus()
    show({ gate: nothingLeft, batchRun: null })
    expect(screen.getByTestId('done-more')).toHaveFocus()
    press('done-more')
    expect(screen.getByTestId('process-format-aiff')).toHaveFocus()
    show({ gate: nothingLeft, batchRun: { done: 0, total: 2 } })
    expect(screen.getByTestId('batch-run-cancel')).toHaveFocus()
  })

  it('leaves the focus alone when it was not on what the run replaced', () => {
    const { show } = mount()
    screen.getByTestId('side-recut').focus()
    show({ batchRun: { done: 0, total: 2 } })
    expect(screen.getByTestId('side-recut')).toHaveFocus()
    show({ batchRun: null })
    expect(screen.getByTestId('side-recut')).toHaveFocus()
  })

  it('converts again with what is picked in its menu, and as Settings say with nothing picked', () => {
    const { onConvertAgain } = convertedSide()
    press('done-more')
    press('process-btn')
    expect(onConvertAgain).toHaveBeenLastCalledWith(undefined, undefined)
    press('done-more')
    press('process-format-mp3')
    press('process-destination-beside')
    press('process-btn')
    expect(onConvertAgain).toHaveBeenLastCalledWith('mp3', 'beside')
  })

  it('drops Apple Music as the destination once FLAC is picked, which Music does not take', () => {
    Object.assign(window, { api: { platform: 'darwin' } })
    const { onConvertAgain } = convertedSide()
    press('done-more')
    press('process-destination-appleMusic')
    press('process-format-flac')
    press('process-btn')
    expect(onConvertAgain).toHaveBeenLastCalledWith('flac', 'folder')
  })

  it('offers to find the record when split without one', () => {
    const { onFindRelease } = mount()
    expect(screen.queryByTestId('side-catalog')).toBeNull()
    press('side-find-release')
    expect(onFindRelease).toHaveBeenCalledTimes(1)
  })

  it('names the catalogue the tags came from', () => {
    const release = { release: { provider: 'musicbrainz' } } as SideRelease
    mount({ ...side, release })
    expect(screen.getByTestId('side-catalog')).toHaveTextContent('MusicBrainz')
    expect(screen.queryByTestId('side-find-release')).toBeNull()
  })

  it('counts the songs still there and opens their cuts', () => {
    const { onRecut } = mount()
    expect(screen.getByTestId('side-song-count')).toHaveTextContent(
      i18n.t('trackList.headCount', { count: 2, shown: '2' }),
    )
    press('side-recut')
    expect(onRecut).toHaveBeenCalledTimes(1)
  })
})
