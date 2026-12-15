// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { startDraft } from '../../../shared/cueDraft'
import type { GridCheck } from '../../../shared/gridAudit'
import i18n from '../i18n'
import type { AutoMarkTarget } from '../lib/cueAutoMark'
import type {
  adjustGrids as AdjustGrids,
  saveAdjustedGrids as SaveAdjustedGrids,
  undoAdjustedGrids as UndoAdjustedGrids,
} from '../lib/cueGridBatch'
import {
  forgetDraft,
  type GridAdjust,
  keepDraft,
  keepGridAdjust,
  resetCueSession,
  undoGridAdjusts,
} from '../lib/cueSession'
import { SettingsProvider } from '../lib/settingsContext'
import { installApi } from '../test/api'
import { GridBatchBlock } from './GridBatchBlock'

const adjustGrids = vi.hoisted(() => vi.fn<typeof AdjustGrids>())
const saveAdjustedGrids = vi.hoisted(() => vi.fn<typeof SaveAdjustedGrids>())
const undoAdjustedGrids = vi.hoisted(() => vi.fn<typeof UndoAdjustedGrids>())
vi.mock('../lib/cueGridBatch', () => ({
  adjustGrids,
  keepGridAsides: async () => {},
  saveAdjustedGrids,
  undoAdjustedGrids,
}))

const fingerprints = vi.hoisted(() => new Map<string, string>())
vi.mock('../hooks/useGridChecks', () => ({
  gridFingerprintOf: (contentId: string) => fingerprints.get(contentId),
}))

const ON_BEATS: GridCheck = { kind: 'measured', medianMs: 2, sustainedMs: -3 }
const LATE: GridCheck = { kind: 'measured', medianMs: -102, sustainedMs: -101 }

const TARGETS: AutoMarkTarget[] = [
  { contentId: '201', path: '/m/club.wav', label: 'Club Robbers' },
  { contentId: '202', path: '/m/maniac.wav', label: 'Maniac' },
  { contentId: '203', path: '/m/sky.wav', label: 'Summer Sky' },
]

const AFTER = startDraft([], 'mine', [], { bpm: 145, anchorMs: 0 }, 'g0')

beforeAll(() => i18n.changeLanguage('es'))

afterEach(() => {
  cleanup()
  resetCueSession()
  adjustGrids.mockReset()
  saveAdjustedGrids.mockReset()
  undoAdjustedGrids.mockReset()
  fingerprints.clear()
})

function setup({
  checks = { '201': LATE, '202': ON_BEATS, '203': ON_BEATS },
  results = {},
  targets = TARGETS,
  accepted = {},
}: {
  checks?: Record<string, GridCheck | null | undefined>
  results?: Record<string, GridAdjust>
  targets?: AutoMarkTarget[]
  accepted?: Record<string, string>
} = {}) {
  installApi({
    gridReviews: {
      list: async () => ({ entries: [], accepted }),
      add: async () => {},
      remove: async () => {},
      accept: async () => {},
      onChanged: () => () => {},
    },
  })
  adjustGrids.mockImplementation(async (_client, picked) => {
    for (const t of picked) {
      const result = results[t.contentId] ?? { kind: 'fine' }
      // A saved adjustment has no draft left: the save forgot it.
      if (result.kind === 'adjusted' && !result.saved)
        keepDraft(t.contentId, `k${t.contentId}`, result.after, { ...t, fingerprint: 'f0' })
      keepGridAdjust(t.contentId, result)
    }
  })
  saveAdjustedGrids.mockImplementation(async () => null)
  undoAdjustedGrids.mockImplementation(async (_client, ids) => {
    undoGridAdjusts(ids)
    return { back: [], skipped: [], failed: false }
  })
  const onShowInList = vi.fn()
  const onOpen = vi.fn()
  const client = new QueryClient()
  const tree = () => (
    <QueryClientProvider client={client}>
      <SettingsProvider settings={{ cueGridTolerance: 10 }}>
        <GridBatchBlock
          targets={targets}
          checkOf={(contentId) => checks[contentId]}
          onShowInList={onShowInList}
          onOpen={onOpen}
        />
      </SettingsProvider>
    </QueryClientProvider>
  )
  const { rerender, unmount } = render(tree())
  return {
    onShowInList,
    onOpen,
    rerenderBlock: () => rerender(tree()),
    remountBlock: () => {
      unmount()
      render(tree())
    },
  }
}

describe('Grid over several selected tracks', () => {
  it('offers to adjust only the tracks that need it', () => {
    setup()
    expect(screen.getByTestId('grid-batch-adjust')).toHaveTextContent('Ajustar 1 pista')
    expect(screen.getByTestId('grid-batch-show')).toHaveTextContent('Fuera de los golpes1')
    expect(screen.getByTestId('grid-batch-on')).toHaveTextContent('Con los golpes2')
  })

  // The DJ reviewed that grid and took it as it is: the block asking to adjust it again
  // would undo their answer. Another grid on the same track is one nobody accepted.
  it('counts a grid the DJ accepted with the ones on the beats, while the track still has that grid', async () => {
    fingerprints.set('201', 'g-201')
    fingerprints.set('202', 'g-202-now')
    setup({
      checks: { '201': LATE, '202': LATE, '203': ON_BEATS },
      accepted: { '201': 'g-201', '202': 'g-202-before' },
    })
    await waitFor(() =>
      expect(screen.getByTestId('grid-batch-show')).toHaveTextContent('Fuera de los golpes1'),
    )
    expect(screen.getByTestId('grid-batch-on')).toHaveTextContent('Con los golpes2')
    expect(screen.getByTestId('grid-batch-adjust')).toHaveTextContent('Ajustar 1 pista')
  })

  it('says every track already sits on the beats and offers nothing to adjust', () => {
    setup({ checks: { '201': ON_BEATS, '202': ON_BEATS, '203': ON_BEATS } })
    expect(screen.getByTestId('grid-batch-on')).toHaveTextContent('Con los golpes3')
    expect(screen.queryByTestId('grid-batch-show')).not.toBeInTheDocument()
    expect(screen.queryByTestId('grid-batch-adjust')).not.toBeInTheDocument()
  })

  it('waits while measuring so nobody adjusts half a playlist', () => {
    setup({ checks: { '201': LATE, '202': undefined, '203': ON_BEATS } })
    expect(screen.getByTestId('grid-batch-adjust')).toBeDisabled()
    expect(screen.getByTestId('grid-batch-measuring')).toHaveTextContent(
      'Midiendo la rejilla… 2 de 3',
    )
  })

  it('lists Club Robbers with the tempo Surco hears and the one rekordbox says', async () => {
    setup({
      results: {
        '201': { kind: 'review', reason: { kind: 'tempo', heardBpm: 137.9, programBpm: 145 } },
      },
    })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    const row = await screen.findByTestId('grid-batch-review-201')
    expect(row).toHaveTextContent('Club Robbers')
    expect(row).toHaveTextContent('Surco oye 137,9 BPM y rekordbox dice 145')
    expect(screen.getByTestId('grid-batch-review')).toHaveTextContent('Para revisar a mano1')
    expect(screen.getByTestId('grid-batch-on')).toHaveTextContent('Con los golpes2')
  })

  // 38 fine above and "7 were already fine" below: the count of a past run sat under the
  // count of the grids as they are, and the two never agreed.
  it('counts every track in one row only, so the rows add up to the selection', async () => {
    setup({
      results: {
        '201': { kind: 'review', reason: { kind: 'noBetter', beforeMs: 40, afterMs: 45 } },
      },
    })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    await screen.findByTestId('grid-batch-review-201')
    expect(screen.queryByTestId('grid-batch-show')).not.toBeInTheDocument()
    expect(screen.queryByTestId('grid-batch-adjust')).not.toBeInTheDocument()
    expect(screen.getByTestId('grid-batch')).not.toHaveTextContent('Ya estaban bien')
  })

  it('names the cue jump and the fit that does not help as the reasons', async () => {
    setup({
      checks: { '201': LATE, '202': LATE, '203': ON_BEATS },
      results: {
        '201': { kind: 'review', reason: { kind: 'cueJump', ms: -812.4 } },
        '202': { kind: 'review', reason: { kind: 'noBetter', beforeMs: 40, afterMs: 45 } },
      },
    })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    expect(await screen.findByTestId('grid-batch-review-201')).toHaveTextContent(
      'Un cue se movería 812 ms',
    )
    expect(screen.getByTestId('grid-batch-review-202')).toHaveTextContent('El ajuste no la mejora')
  })

  // The batch said «1 ajustada y guardada» over a save rekordbox had refused, and the track
  // came back as off the beats with nothing to say why.
  it('names the program that did not save the grid as the reason', async () => {
    setup({ results: { '201': { kind: 'review', reason: { kind: 'unsaved' } } } })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    expect(await screen.findByTestId('grid-batch-review-201')).toHaveTextContent(
      'rekordbox no guardó el cambio',
    )
  })

  // 257 tracks off a NAS take minutes, and the greyed button alone read as a press that did nothing.
  it('says which track it is on and how far along while it adjusts, and clears it when done', async () => {
    let release = () => {}
    setup()
    adjustGrids.mockImplementation(async (_client, picked, _settings, onTrack) => {
      onTrack?.(1, picked[1])
      await new Promise<void>((resolve) => {
        release = resolve
      })
    })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    await waitFor(() =>
      expect(screen.getByTestId('grid-batch-progress-track')).toHaveTextContent('Maniac'),
    )
    expect(screen.getByTestId('grid-batch-progress')).toHaveTextContent('2 de 3')
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1')
    await act(async () => release())
    await waitFor(() => expect(screen.queryByTestId('grid-batch-progress')).toBeNull())
  })

  // Leaving the selection and coming back mounts the block anew. With the run kept in the
  // block, it came back idle over a batch still going, and a second press ran it twice.
  it('still says how far along it is, with the button off, when mounted again mid-run', async () => {
    let release = () => {}
    const { remountBlock } = setup()
    adjustGrids.mockImplementation(async (_client, picked, _settings, onTrack) => {
      onTrack?.(1, picked[1])
      await new Promise<void>((resolve) => {
        release = resolve
      })
    })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    await waitFor(() =>
      expect(screen.getByTestId('grid-batch-progress-track')).toHaveTextContent('Maniac'),
    )
    remountBlock()
    expect(screen.getByTestId('grid-batch-progress')).toHaveTextContent('2 de 3')
    expect(screen.getByTestId('grid-batch-adjust')).toBeDisabled()
    await act(async () => release())
    await waitFor(() => expect(screen.queryByTestId('grid-batch-progress')).toBeNull())
    expect(screen.getByTestId('grid-batch-adjust')).toBeEnabled()
  })

  // Adjusted below and saved with the button of the section above, the two read as unrelated.
  it('saves what it adjusted once the last track is done, and says so when the save fails', async () => {
    setup()
    saveAdjustedGrids.mockImplementation(async () => false)
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    await waitFor(() => expect(saveAdjustedGrids).toHaveBeenCalledTimes(1))
    expect(saveAdjustedGrids.mock.calls[0][1]).toEqual(TARGETS)
    expect(await screen.findByTestId('grid-batch-save-failed')).toBeInTheDocument()
  })

  it('counts apart the grids it saved from the ones left pending', async () => {
    setup({
      results: {
        '201': { kind: 'adjusted', before: null, after: AFTER, saved: true },
        '202': { kind: 'adjusted', before: AFTER, after: AFTER },
      },
      checks: { '201': LATE, '202': LATE, '203': ON_BEATS },
    })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    const result = await screen.findByTestId('grid-batch-result')
    expect(result).toHaveTextContent('1 ajustada y guardada')
    expect(result).toHaveTextContent('1 ajustada sin guardar')
  })

  it('takes back the saved grids too when the adjustment is undone', async () => {
    setup({ results: { '201': { kind: 'adjusted', before: null, after: AFTER } } })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    fireEvent.click(await screen.findByTestId('grid-batch-undo'))
    await waitFor(() => expect(undoAdjustedGrids).toHaveBeenCalledTimes(1))
    expect(undoAdjustedGrids.mock.calls[0][1]).toEqual(['201', '202', '203'])
    expect(screen.queryByTestId('grid-batch-save-failed')).toBeNull()
  })

  // A track the DJ changed after the batch is left as they have it. Saying nothing, the undo
  // read as done for every track and the grids that stayed adjusted went unnoticed.
  it('says how many tracks could not be put back because they were changed afterwards', async () => {
    setup({ results: { '201': { kind: 'adjusted', before: null, after: AFTER } } })
    undoAdjustedGrids.mockImplementation(async () => ({
      back: ['201'],
      skipped: ['202', '203'],
      failed: false,
    }))
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    fireEvent.click(await screen.findByTestId('grid-batch-undo'))
    expect(await screen.findByTestId('grid-batch-not-back')).toHaveTextContent(
      '2 no se pudieron devolver porque las cambiaste después',
    )
    expect(screen.queryByTestId('grid-batch-save-failed')).toBeNull()
    undoAdjustedGrids.mockImplementation(async () => ({
      back: [],
      skipped: ['202'],
      failed: false,
    }))
    fireEvent.click(screen.getByTestId('grid-batch-undo'))
    await waitFor(() =>
      expect(screen.getByTestId('grid-batch-not-back')).toHaveTextContent(
        '1 no se pudo devolver porque la cambiaste después',
      ),
    )
  })

  it('says nothing about tracks left as they are when every one went back', async () => {
    setup({ results: { '201': { kind: 'adjusted', before: null, after: AFTER } } })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    fireEvent.click(await screen.findByTestId('grid-batch-undo'))
    await waitFor(() => expect(undoAdjustedGrids).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByTestId('grid-batch-undo')).toBeNull())
    expect(screen.queryByTestId('grid-batch-not-back')).toBeNull()
  })

  it('says the save failed when the grids could not be saved back', async () => {
    setup({ results: { '201': { kind: 'adjusted', before: null, after: AFTER } } })
    undoAdjustedGrids.mockImplementation(async () => ({ back: [], skipped: [], failed: true }))
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    fireEvent.click(await screen.findByTestId('grid-batch-undo'))
    expect(await screen.findByTestId('grid-batch-save-failed')).toBeInTheDocument()
    expect(screen.queryByTestId('grid-batch-not-back')).toBeNull()
  })

  // Saved from the editor or with Save all, an adjusted track is no longer waiting, and the
  // line went on counting it as unsaved.
  it('stops counting as unsaved an adjusted track once it is saved from somewhere else', async () => {
    setup({
      checks: { '201': LATE, '202': LATE, '203': ON_BEATS },
      results: {
        '201': { kind: 'adjusted', before: null, after: AFTER },
        '202': { kind: 'adjusted', before: null, after: AFTER },
      },
    })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    expect(await screen.findByTestId('grid-batch-pending')).toHaveTextContent(
      '2 ajustadas sin guardar',
    )
    act(() => forgetDraft('201'))
    expect(screen.getByTestId('grid-batch-pending')).toHaveTextContent('1 ajustada sin guardar')
    act(() => forgetDraft('202'))
    expect(screen.queryByTestId('grid-batch-pending')).toBeNull()
  })

  it('opens a set-aside track in the editor', async () => {
    const { onOpen } = setup({
      results: {
        '201': { kind: 'review', reason: { kind: 'noBetter', beforeMs: 40, afterMs: 45 } },
      },
    })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    fireEvent.click(await screen.findByTestId('grid-batch-open-201'))
    expect(onOpen).toHaveBeenCalledWith('201')
  })

  it('turns on the bad grid filter from the panel', () => {
    const { onShowInList } = setup()
    fireEvent.click(screen.getByTestId('grid-batch-show'))
    expect(onShowInList).toHaveBeenCalled()
  })

  it('offers to undo only while a selected track holds an adjustment', async () => {
    setup({ results: { '201': { kind: 'adjusted', before: null, after: AFTER } } })
    expect(screen.queryByTestId('grid-batch-undo')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    fireEvent.click(await screen.findByTestId('grid-batch-undo'))
    await waitFor(() => expect(screen.queryByTestId('grid-batch-undo')).not.toBeInTheDocument())
    expect(screen.queryByTestId('grid-batch-result')).not.toBeInTheDocument()
  })

  it('drops the undo once the adjusted draft is saved, since there is nothing left to give back', async () => {
    setup({ results: { '201': { kind: 'adjusted', before: null, after: AFTER } } })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    await screen.findByTestId('grid-batch-undo')
    act(() => forgetDraft('201'))
    expect(screen.queryByTestId('grid-batch-undo')).not.toBeInTheDocument()
  })

  it('drops the undo once every adjusted track was retouched in the editor, which undo leaves as it is', async () => {
    const { rerenderBlock } = setup({
      checks: { '201': LATE, '202': LATE, '203': ON_BEATS },
      results: {
        '201': { kind: 'adjusted', before: null, after: AFTER },
        '202': { kind: 'adjusted', before: null, after: AFTER },
      },
    })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    await screen.findByTestId('grid-batch-undo')
    const retouch = (contentId: string) =>
      keepDraft(contentId, `k${contentId}`, { ...AFTER }, { ...TARGETS[0], fingerprint: 'f0' })
    act(() => retouch('201'))
    rerenderBlock()
    expect(screen.getByTestId('grid-batch-undo')).toBeInTheDocument()
    act(() => retouch('202'))
    rerenderBlock()
    expect(screen.queryByTestId('grid-batch-undo')).not.toBeInTheDocument()
  })

  it('counts the tracks with no beats to measure apart from the ones on the beats', () => {
    setup({ checks: { '201': LATE, '202': null, '203': ON_BEATS } })
    expect(screen.getByTestId('grid-batch-show')).toHaveTextContent('Fuera de los golpes1')
    expect(screen.getByTestId('grid-batch-on')).toHaveTextContent('Con los golpes1')
    expect(screen.getByTestId('grid-batch-unmeasurable')).toHaveTextContent('Sin golpes que medir1')
  })

  it('never counts as on the beats a track that could not be measured', () => {
    setup({ checks: { '201': ON_BEATS, '202': null, '203': ON_BEATS } })
    expect(screen.getByTestId('grid-batch-on')).toHaveTextContent('Con los golpes2')
    expect(screen.getByTestId('grid-batch-unmeasurable')).toHaveTextContent('Sin golpes que medir1')
    expect(screen.queryByTestId('grid-batch-adjust')).not.toBeInTheDocument()
  })

  it('shows only the unmeasurable row when no track could be measured', () => {
    setup({ checks: { '201': null, '202': null, '203': null } })
    expect(screen.queryByTestId('grid-batch-on')).not.toBeInTheDocument()
    expect(screen.getByTestId('grid-batch-unmeasurable')).toHaveTextContent('Sin golpes que medir3')
  })

  it('stays out of a selection whose grids all come from Serato', () => {
    setup({
      targets: [{ contentId: 'serato:/m/a.mp3', path: '/m/a.mp3', label: 'A' }],
      checks: { 'serato:/m/a.mp3': null },
    })
    expect(screen.queryByTestId('grid-batch')).not.toBeInTheDocument()
  })
})
