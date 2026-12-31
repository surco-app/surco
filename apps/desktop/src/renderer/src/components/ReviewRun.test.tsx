// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GridAside, GridReviewEntry } from '../../../shared/gridReview'
import i18n from '../i18n'
import {
  ADVANCE_MS,
  dispatchRun,
  endReviewRun,
  reviewQueueOf,
  reviewRunNow,
  startReviewRun,
  useReviewRun,
} from '../lib/reviewRun'
import { installApi } from '../test/api'
import {
  ReviewRunBar,
  ReviewRunEnd,
  ReviewRunHeader,
  ReviewRunStart,
  runProgress,
  useRunAdvance,
} from './ReviewRun'

beforeAll(() => i18n.changeLanguage('es'))
beforeEach(() => installApi())
afterEach(() => {
  cleanup()
  endReviewRun()
  vi.useRealTimers()
})

const asideEntry = (contentId: string, reason: GridAside): GridReviewEntry => ({
  collection: '',
  contentId,
  path: `/m/${contentId}.wav`,
  label: `Track ${contentId}`,
  at: 1,
  state: { kind: 'aside', reason },
})

const bar = (over: Partial<Parameters<typeof ReviewRunBar>[0]> = {}) => ({
  canPrev: true,
  canNext: true,
  canLeave: true,
  accept: 'on' as const,
  undoable: false,
  notBack: undefined,
  leaveFailed: null,
  onPrev: vi.fn(),
  onNext: vi.fn(),
  onLeave: vi.fn(),
  onAccept: vi.fn(),
  onUndo: vi.fn(),
  ...over,
})

const head = (over: Partial<Parameters<typeof ReviewRunHeader>[0]> = {}) => ({
  at: 0,
  total: 5,
  label: 'Track 101',
  entry: asideEntry('101', { kind: 'split' }),
  progress: { from: 0, to: null },
  onExit: vi.fn(),
  actions: null,
  ...over,
})

describe('ReviewRunStart', () => {
  it('offers one Review word, with its icon and no box', () => {
    const start = vi.fn()
    render(<ReviewRunStart onStart={start} />)
    const b = screen.getByTestId('review-run-start')
    expect(b).toHaveTextContent('Revisar')
    expect(b.querySelector('svg')).not.toBeNull()
    expect(b.className).not.toMatch(/\bborder\b|bg-\[var\(--color-accent\)\]/)
    fireEvent.click(b)
    expect(start).toHaveBeenCalledTimes(1)
  })

  // It sits among the header's icon buttons: their height, and it never gives up its own width
  // nor takes theirs.
  it('keeps the height of the header’s buttons and its own width on one line', () => {
    render(<ReviewRunStart onStart={vi.fn()} />)
    expect(screen.getByTestId('review-run-start')).toHaveClass(
      'h-8',
      'compact:h-7',
      'shrink-0',
      'whitespace-nowrap',
    )
  })
})

describe('ReviewRunBar', () => {
  // Leave and Accept are where the hands rest for a whole run: a button that moved or shrank
  // between tracks would take the next press somewhere else.
  it('keeps every slot of the bar in every state, Accept dimmed in place when there is nothing to accept', () => {
    const { rerender } = render(<ReviewRunBar {...bar({ accept: 'on', undoable: false })} />)
    const SIZE = ['w-[132px]', 'h-9', 'shrink-0']
    for (const id of ['review-run-leave', 'review-run-accept'])
      expect(screen.getByTestId(id)).toHaveClass(...SIZE)
    for (const id of ['review-run-prev', 'review-run-next'])
      expect(screen.getByTestId(id)).toHaveClass('w-8', 'h-8', 'shrink-0')
    expect(screen.getByTestId('review-run-bar')).toHaveClass('h-16', 'grid-cols-[1fr_auto_1fr]')
    expect(screen.getByTestId('review-run-accept')).not.toHaveClass('opacity-40')
    rerender(<ReviewRunBar {...bar({ accept: 'off', undoable: true })} />)
    expect(screen.getByTestId('review-run-accept')).toBeDisabled()
    expect(screen.getByTestId('review-run-accept')).toHaveClass(...SIZE, 'opacity-40')
    expect(screen.getByTestId('review-run-undo').parentElement).not.toHaveClass('invisible')
    expect(screen.getByTestId('review-run-undo').parentElement).toHaveClass('w-36')
    rerender(<ReviewRunBar {...bar({ undoable: false })} />)
    expect(screen.getByTestId('review-run-undo').parentElement).toHaveClass('invisible', 'w-36')
  })

  it('names each control for the ear, with its key', () => {
    render(<ReviewRunBar {...bar()} />)
    expect(screen.getByTestId('review-run-accept')).toHaveAccessibleName('Cuadrar y guardar (A)')
    expect(screen.getByTestId('review-run-leave')).toHaveAccessibleName('Dejarla como está (D)')
    expect(screen.getByTestId('review-run-prev')).toHaveAccessibleName('Pista anterior (←)')
    expect(screen.getByTestId('review-run-next')).toHaveAccessibleName('Siguiente pista (→)')
    expect(screen.getByTestId('review-run-accept')).toHaveTextContent('AceptarA')
    expect(screen.getByTestId('review-run-leave')).toHaveTextContent('DejarD')
  })

  // The hands rest on the button and the eyes on the wave: the mark takes the place of its key, so
  // nothing moves, and its words rise once without being asked for.
  it('marks a Leave that failed on its own button, in the place of its key', () => {
    render(<ReviewRunBar {...bar({ leaveFailed: 'No se ha podido' })} />)
    const leave = screen.getByTestId('review-run-leave')
    expect(leave).toHaveTextContent(/^Dejar$/)
    expect(leave.querySelector('svg')).not.toBeNull()
    expect(leave).toHaveAccessibleName('No se ha podido Dejarla como está (D)')
    expect(leave).toBeEnabled()
    expect(screen.getByRole('tooltip')).toHaveTextContent('No se ha podido')
  })

  // A press answers at once, wherever the pointer lands on the button.
  it('runs each control once per press', () => {
    const p = bar({ undoable: true })
    render(<ReviewRunBar {...p} />)
    for (const id of [
      'review-run-prev',
      'review-run-next',
      'review-run-leave',
      'review-run-accept',
      'review-run-undo',
    ])
      fireEvent.click(screen.getByTestId(id))
    for (const f of [p.onPrev, p.onNext, p.onLeave, p.onAccept, p.onUndo])
      expect(f).toHaveBeenCalledTimes(1)
  })

  // Busy is not off: dimmed would say it cannot be used, and it is about to be.
  it('turns Accept busy with its spinner inside the same box', () => {
    render(<ReviewRunBar {...bar({ accept: 'busy' })} />)
    const accept = screen.getByTestId('review-run-accept')
    expect(accept).toHaveAttribute('aria-busy', 'true')
    expect(accept).toBeDisabled()
    expect(accept).toHaveClass('w-[132px]', 'h-9')
    expect(accept).not.toHaveClass('opacity-40')
    expect(screen.getByTestId('review-run-accept-busy')).toBeInTheDocument()
  })

  it('tells by a warn mark beside Undo that the grid could not be put back', () => {
    const { rerender } = render(<ReviewRunBar {...bar({ undoable: true })} />)
    expect(screen.getByTestId('review-run-not-back')).toHaveClass('invisible')
    rerender(<ReviewRunBar {...bar({ undoable: true, notBack: 'skipped' })} />)
    const mark = screen.getByTestId('review-run-not-back')
    expect(mark).not.toHaveClass('invisible')
    expect(mark).toHaveClass('text-warn')
    expect(mark).toHaveAccessibleName('1 no se pudo devolver porque cambió después')
  })

  it('speaks of no saved cues when it was a Leave that stayed', () => {
    render(<ReviewRunBar {...bar({ undoable: true, notBack: 'stillLeft' })} />)
    expect(screen.getByTestId('review-run-not-back')).toHaveAccessibleName('No se pudo deshacer')
  })

  it('leaves the arrows off at the ends of the queue', () => {
    render(<ReviewRunBar {...bar({ canPrev: false, canNext: false, canLeave: false })} />)
    expect(screen.getByTestId('review-run-prev')).toBeDisabled()
    expect(screen.getByTestId('review-run-next')).toBeDisabled()
    expect(screen.getByTestId('review-run-leave')).toBeDisabled()
  })
})

describe('ReviewRunHeader', () => {
  it('says where the DJ is and why the track is here', () => {
    render(
      <ReviewRunHeader
        {...head({ at: 2, total: 11, entry: asideEntry('101', { kind: 'split' }) })}
      />,
    )
    expect(screen.getByTestId('review-run-position')).toHaveTextContent('3 de 11')
    expect(screen.getByTestId('review-run-pill')).toHaveAccessibleName('Cuádrala en el editor')
    expect(screen.getByTestId('review-run-name')).toHaveTextContent('Track 101')
    expect(screen.getByTestId('review-run-exit')).toHaveAccessibleName('Salir de la revisión (Esc)')
  })

  // The pill came out as a mark alone, or a mark and a figure: the sketch says why in words.
  it('says the reason in its short words, with the figure there is', () => {
    const { rerender } = render(
      <ReviewRunHeader {...head({ entry: asideEntry('101', { kind: 'editor', beforeMs: 47 }) })} />,
    )
    expect(screen.getByTestId('review-run-pill')).toHaveTextContent('Cuádrala en el editor47 ms')
    rerender(<ReviewRunHeader {...head({ entry: asideEntry('101', { kind: 'split' }) })} />)
    expect(screen.getByTestId('review-run-pill')).toHaveTextContent(/^Cuádrala en el editor$/)
    rerender(
      <ReviewRunHeader {...head({ entry: asideEntry('101', { kind: 'cueJump', ms: -48 }) })} />,
    )
    expect(screen.getByTestId('review-run-pill')).toHaveTextContent(/^Un cue se movería 48 ms$/)
  })

  // In Japanese the tempo reason was cut by 0.2 px and the ellipsis took rekordbox's BPM: what
  // is cut is the words, and the figure is whole beside them, in every language.
  it.each(['es', 'en', 'ca', 'de', 'fr', 'it', 'pt-BR', 'ja'])(
    'keeps the figure of the reason whole beside the words that are cut, in %s',
    async (language) => {
      await i18n.changeLanguage(language)
      try {
        const { rerender } = render(
          <ReviewRunHeader
            {...head({
              entry: asideEntry('101', { kind: 'tempo', heardBpm: 134, programBpm: 135.2 }),
            })}
          />,
        )
        const bpm = new Intl.NumberFormat(language).format(135.2)
        expect(screen.getByTestId('review-run-pill-figure')).toHaveTextContent(bpm)
        expect(screen.getByTestId('review-run-pill-figure')).toHaveClass('shrink-0')
        expect(screen.getByTestId('review-run-pill-words')).not.toHaveTextContent(bpm)
        expect(screen.getByTestId('review-run-pill-words')).toHaveClass('truncate')
        rerender(
          <ReviewRunHeader {...head({ entry: asideEntry('101', { kind: 'cueJump', ms: 48 }) })} />,
        )
        expect(screen.getByTestId('review-run-pill-figure')).toHaveTextContent(/48 ms/)
        expect(screen.getByTestId('review-run-pill-words')).not.toHaveTextContent('48')
      } finally {
        await i18n.changeLanguage('es')
      }
    },
  )

  // At 1080 in German a fixed room of 320 px shrank to 134 beside the name, cutting the reason
  // with free room left of the actions. The pill takes what the count, the name and the actions
  // leave, which holds in every state as each of them holds its width; past that it is cut with
  // the whole sentence on the pill.
  it('gives the pill the room between the name and the actions, cut with the whole reason told', () => {
    render(
      <ReviewRunHeader
        {...head({
          entry: asideEntry('101', { kind: 'tempo', heardBpm: 138, programBpm: 146.2 }),
        })}
      />,
    )
    const slot = screen.getByTestId('review-run-pill-slot')
    expect(slot).toHaveClass('min-w-0', 'flex-1')
    expect(slot).not.toHaveClass('w-80')
    expect(slot.nextElementSibling).toBe(screen.getByTestId('review-run-actions'))
    expect(screen.getByTestId('review-run-pill')).toHaveClass('min-w-0', 'max-w-full')
    expect(screen.getByTestId('review-run-pill-words')).toHaveClass('truncate')
    expect(screen.getByTestId('review-run-pill')).toHaveAccessibleName(
      'Surco oye 138 BPM y rekordbox dice 146,2',
    )
  })

  // The pill and the name hold their place at the end of the run, so nothing moves along.
  it('keeps the name and pill slots at the end, empty', () => {
    render(<ReviewRunHeader {...head({ at: 5, total: 5, label: null, entry: null })} />)
    expect(screen.getByTestId('review-run-name')).toHaveClass('invisible', 'w-56', 'shrink-0')
    expect(screen.getByTestId('review-run-pill-slot')).toHaveClass('invisible')
    expect(screen.getByTestId('review-run-position')).toHaveTextContent('5 de 5')
  })

  // The count reserves the room of its widest figures in the language on screen.
  it('holds the count to the room of its widest figures', () => {
    render(<ReviewRunHeader {...head({ at: 0, total: 3 })} />)
    expect(screen.getByTestId('review-run-position-sizer')).toHaveTextContent('88 de 88')
    expect(screen.getByTestId('review-run-position-sizer')).toHaveClass('invisible')
  })

  it('keeps one height in every state and leaves on Exit', () => {
    const exit = vi.fn()
    render(<ReviewRunHeader {...head({ onExit: exit })} />)
    expect(screen.getByTestId('review-run-header')).toHaveClass('h-12', 'shrink-0')
    expect(screen.getByTestId('review-run-progress')).toHaveClass('h-0.5', 'shrink-0')
    fireEvent.click(screen.getByTestId('review-run-exit'))
    expect(exit).toHaveBeenCalledTimes(1)
  })

  // The line fills as far as the tracks done, and grows to the next one while the run waits.
  it('grows the progress line toward the next track only while the run moves on', () => {
    const { rerender } = render(
      <ReviewRunHeader {...head({ progress: { from: 0.2, to: null } })} />,
    )
    expect(screen.getByTestId('review-run-progress-done')).toHaveStyle({ transform: 'scaleX(0.2)' })
    expect(screen.queryByTestId('review-run-progress-next')).not.toBeInTheDocument()
    rerender(<ReviewRunHeader {...head({ progress: { from: 0.2, to: 0.4 } })} />)
    const next = screen.getByTestId('review-run-progress-next')
    expect(next).toHaveClass('review-run-grow')
    expect(next.style.animationDuration).toBe(`${ADVANCE_MS}ms`)
  })
})

describe('ReviewRunEnd', () => {
  it('sums up the run and leaves on Exit', () => {
    const exit = vi.fn()
    render(
      <ReviewRunEnd
        summary={{ reviewed: 11, accepted: 8, left: 3, notReviewed: 0 }}
        onExit={exit}
      />,
    )
    expect(screen.getByTestId('review-run-end')).toHaveTextContent(
      '11 revisadas · 8 cuadradas · 3 sin tocar',
    )
    expect(screen.getByTestId('review-run-end-exit')).toHaveAccessibleName(
      'Salir de la revisión (Esc)',
    )
    fireEvent.click(screen.getByTestId('review-run-end-exit'))
    expect(exit).toHaveBeenCalledTimes(1)
  })

  it('speaks of one track in the singular and says nothing of what is none', () => {
    render(
      <ReviewRunEnd
        summary={{ reviewed: 1, accepted: 1, left: 0, notReviewed: 2 }}
        onExit={vi.fn()}
      />,
    )
    expect(screen.getByTestId('review-run-end-summary')).toHaveTextContent(
      '1 revisada · 1 cuadrada · 2 sin revisar',
    )
  })

  // The end of a run where nothing was decided put the tick over «11 sin revisar»: a tick says
  // something was done. Its place is kept, so the lines under it do not move.
  it('shows no tick at an end where nothing was decided', () => {
    const { rerender } = render(
      <ReviewRunEnd
        summary={{ reviewed: 0, accepted: 0, left: 0, notReviewed: 11 }}
        onExit={vi.fn()}
      />,
    )
    expect(screen.getByTestId('review-run-end-tick')).toHaveClass('invisible')
    rerender(
      <ReviewRunEnd
        summary={{ reviewed: 1, accepted: 0, left: 1, notReviewed: 10 }}
        onExit={vi.fn()}
      />,
    )
    expect(screen.getByTestId('review-run-end-tick')).not.toHaveClass('invisible')
  })

  // It stands where the wave stood, as tall: the bar under it does not move.
  it('takes the place and size of the wave', () => {
    render(
      <ReviewRunEnd
        summary={{ reviewed: 0, accepted: 0, left: 0, notReviewed: 1 }}
        onExit={vi.fn()}
      />,
    )
    const end = screen.getByTestId('review-run-end')
    expect(end).toHaveClass('flex', 'min-h-0', 'flex-1', 'flex-col')
    expect(end).toHaveStyle({ maxHeight: '360px' })
  })
})

// The line filled at the end of a run where nothing was decided, as if all were done.
describe('runProgress', () => {
  const run = (at: number, decided: Record<string, 'accepted' | 'left'>) => ({
    id: 1,
    queue: ['101', '102', '103', '104'].map((id) => ({
      contentId: id,
      label: id,
      path: `/m/${id}.wav`,
      entry: asideEntry(id, { kind: 'split' }),
    })),
    at,
    decided,
    history: [],
    advancing: false,
  })

  it('fills on the way as far as the tracks decided, not as far as the DJ stepped', () => {
    expect(runProgress(run(2, {})).from).toBe(0)
    expect(runProgress(run(2, { '101': 'left' })).from).toBe(0.25)
    expect(
      runProgress({ ...run(2, { '101': 'left', '103': 'accepted' }), advancing: true }),
    ).toEqual({ from: 0.25, to: 0.5 })
  })

  it('fills at the end as far as the tracks decided', () => {
    expect(runProgress(run(4, {})).from).toBe(0)
    expect(runProgress(run(4, { '101': 'left' })).from).toBe(0.25)
  })
})

describe('useRunAdvance', () => {
  const queue = () =>
    reviewQueueOf(
      [asideEntry('1', { kind: 'split' }), asideEntry('2', { kind: 'split' })],
      ['1', '2'],
    )

  // Long enough to read what was decided, and no longer: the next track is not waited for.
  it('moves on by itself ADVANCE_MS after a decision', () => {
    vi.useFakeTimers()
    startReviewRun(queue())
    renderHook(() => useRunAdvance(useReviewRun()))
    act(() => dispatchRun({ type: 'decided', step: { at: 1, contentId: '1', kind: 'left' } }))
    act(() => vi.advanceTimersByTime(ADVANCE_MS - 1))
    expect(reviewRunNow()?.at).toBe(0)
    act(() => vi.advanceTimersByTime(1))
    expect(reviewRunNow()).toMatchObject({ at: 1, advancing: false })
  })

  it('moves on once when a key already cut the wait', () => {
    vi.useFakeTimers()
    startReviewRun(queue())
    renderHook(() => useRunAdvance(useReviewRun()))
    act(() => dispatchRun({ type: 'decided', step: { at: 1, contentId: '1', kind: 'left' } }))
    act(() => dispatchRun({ type: 'advance' }))
    act(() => vi.advanceTimersByTime(ADVANCE_MS * 2))
    expect(reviewRunNow()?.at).toBe(1)
  })
})
