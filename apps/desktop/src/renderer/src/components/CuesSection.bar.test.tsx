// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type React from 'react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { MY_FLOW } from '../../../shared/cueFlows'
import type { CueProgram } from '../../../shared/djProgram'
import type { GridReviewEntry } from '../../../shared/gridReview'
import type { QuitAsk } from '../../../shared/quitApi'
import type { TrackCues } from '../../../shared/types'
import { resetEditorSections, useMaximizedSection } from '../hooks/useEditorSections'
import { ActionLineContext, type ActionLineStore, createActionLineStore } from '../lib/actionLine'
import { clearActionUndo } from '../lib/actionUndo'
import { resetCueSession } from '../lib/cueSession'
import { type QueueNotice, REKORDBOX_QUEUE_WORDS } from '../lib/rekordboxQueueText'
import {
  dispatchRun,
  endReviewRun,
  reviewQueueOf,
  reviewRunNow,
  startReviewRun,
} from '../lib/reviewRun'
import { SettingsProvider } from '../lib/settingsContext'
import { installApi } from '../test/api'
import { CuesSection } from './CuesSection'
import { type MaximizedBar, MaximizedBarContext, MaximizedTopContext } from './MaximizedBarSlot'
import { QueuePill } from './QueuePill'
import { QuitConfirm } from './QuitConfirm'

const READ: TrackCues = {
  contentId: '101',
  analysed: true,
  grid: Array.from({ length: 800 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 })),
  strong: [],
  phrases: [],
  cues: [{ id: 'c1', ms: 32000, kind: 1, color: 0 }],
  wave: null,
  durationMs: 400000,
  fingerprint: 'f0',
  gridFingerprint: 'g0',
}

let line: ActionLineStore
let askToQuit: (question: QuitAsk) => void = () => {}
let asked: (CueProgram | undefined)[]
let notices: QueueNotice[]
const onDiscard = vi.fn()
const quitAnswer = vi.fn()
const escaped = vi.fn()

beforeEach(() => {
  line = createActionLineStore()
  asked = []
  notices = []
  onDiscard.mockReset()
  quitAnswer.mockReset()
  escaped.mockReset()
  window.addEventListener('keydown', escaped)
})

afterEach(() => {
  window.removeEventListener('keydown', escaped)
  cleanup()
  endReviewRun()
  clearActionUndo()
  resetEditorSections()
  resetCueSession()
})

const pillOf = (
  waits: boolean,
  ...[program, place]: Parameters<MaximizedBar['queuePill']>
): React.ReactNode => {
  asked.push(program)
  return (
    <QueuePill
      {...place}
      queues={[
        {
          testid: 'rekordbox-queue',
          words: REKORDBOX_QUEUE_WORDS,
          state: {
            tracks: waits ? 1 : 0,
            changes: 0,
            items: waits ? [{ key: 'track:/m/a.wav', label: 'a', parts: [{ kind: 'cues' }] }] : [],
          },
          notices,
          onCloseNotice: vi.fn(),
          onGoToCue: vi.fn(),
          busy: false,
          stillOpen: false,
          stillWaits: false,
          isOpen: async () => true,
          onApplyNow: async () => true,
          onDiscard,
        },
      ]}
    />
  )
}

let showQueue: (waits: boolean) => void = () => {}
function Bar({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [waits, setWaits] = useState(true)
  const [top, setTop] = useState<HTMLElement | null>(null)
  showQueue = setWaits
  return (
    <MaximizedBarContext value={{ queuePill: (...asks) => pillOf(waits, ...asks) }}>
      <div ref={setTop} />
      <MaximizedTopContext value={top}>{children}</MaximizedTopContext>
    </MaximizedBarContext>
  )
}

function mount({ read = async () => READ }: { read?: () => Promise<TrackCues> } = {}) {
  installApi({
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(read),
      queued: vi.fn<Api['cues']['queued']>(async () => null),
      waveDetail: vi.fn<Api['cues']['waveDetail']>(async () => null),
      gridAudit: vi.fn<Api['cues']['gridAudit']>(async () => null),
      gridFit: vi.fn<Api['cues']['gridFit']>(async () => null),
      dropInput: vi.fn<Api['cues']['dropInput']>(async () => null),
    },
    quit: {
      onAsk: (cb) => {
        askToQuit = cb
        return () => {}
      },
      onWithdrawn: () => () => {},
      seen: vi.fn(),
      answer: quitAnswer,
    },
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  let open: ReturnType<typeof useMaximizedSection>['setMaximized'] = () => {}
  function Opener(): null {
    open = useMaximizedSection().setMaximized
    return null
  }
  render(
    <QueryClientProvider client={client}>
      <SettingsProvider settings={{ cueFlows: [MY_FLOW], activeCueFlow: 'mine' }}>
        <ActionLineContext.Provider value={line}>
          <Bar>
            <Opener />
            <CuesSection
              cue={{ contentId: '101', path: '/m/101.wav', label: 'Track 101' }}
              open
              onToggle={vi.fn()}
              track={{ title: 'Pray', artist: 'Gowan', bpm: '120', key: '6A' }}
            />
          </Bar>
          <QuitConfirm trackOf={() => undefined} nowPlaying={() => []} />
        </ActionLineContext.Provider>
      </SettingsProvider>
    </QueryClientProvider>,
  )
  act(() => open('cues'))
}

const editor = () =>
  waitFor(() => {
    const el = screen.getByTestId('cues-editor')
    expect(el).toHaveAttribute('data-maximized', 'true')
    return el
  })
const review = (ids = ['101']) => {
  const entries = ids.map(
    (contentId): GridReviewEntry => ({
      collection: '',
      contentId,
      path: `/m/${contentId}.wav`,
      label: `Track ${contentId}`,
      at: 1,
      state: { kind: 'aside', reason: { kind: 'split' } },
    }),
  )
  startReviewRun(reviewQueueOf(entries, ids))
}
const undo = (run = vi.fn()) =>
  act(() => void line.say({ text: 'removed', tone: 'done', action: { label: 'Undo', run } }))
const fail = (key = 'f') => act(() => line.fail({ key, text: `it broke ${key}` }))

describe('the cue editor at full window says what the toolbar it covers would', () => {
  it('in its heading, with the queue of its own program', async () => {
    mount()
    await editor()
    undo()
    const heading = screen.getByTestId('cues-header')
    expect(within(heading).getByTestId('action-line')).toHaveTextContent('removed')
    expect(within(heading).getByTestId('queue-pill')).toBeInTheDocument()
    expect(new Set(asked)).toEqual(new Set(['rekordbox']))
  })

  it('in its heading while the track is still read', async () => {
    mount({ read: () => new Promise(() => {}) })
    const skeleton = await screen.findByTestId('cues-skeleton')
    undo()
    expect(within(skeleton).getByTestId('action-line')).toBeInTheDocument()
    expect(within(skeleton).getByTestId('queue-pill')).toBeInTheDocument()
  })

  it.each([
    ['with the track on screen', 'cues-editor', async () => READ],
    ['while the track is read', 'cues-skeleton', () => new Promise<TrackCues>(() => {})],
  ])(
    'at the foot of a review run, whose heading is the reason’s, %s',
    async (_name, body, read) => {
      review()
      mount({ read })
      const foot = within(await screen.findByTestId(body)).getByTestId('review-run-bar')
      const before = [...foot.children].map((el) => [el, el.className])
      undo()
      fail()
      expect(screen.getAllByTestId('action-line')).toHaveLength(1)
      expect(screen.getAllByTestId('queue-pill')).toHaveLength(1)
      expect(within(foot).getByTestId('action-line')).toBeInTheDocument()
      expect(within(foot).getByTestId('queue-pill')).toBeInTheDocument()
      // Accept and Leave stay under the hands: the cell gives no width of its own to its row.
      expect([...foot.children].map((el) => [el, el.className])).toEqual(before)
      expect(foot.firstElementChild).toHaveClass('min-w-0')
      fireEvent.click(screen.getByTestId('action-line-failure'))
      expect(screen.getByTestId('action-line-failures')).toHaveClass('bottom-full', 'left-0')
      fireEvent.click(screen.getByTestId('queue-pill'))
      expect(screen.getByTestId('queue-menu')).toHaveClass('bottom-full', 'left-0')
    },
  )

  // Refused, the change is no longer waiting, and the toolbar that would say so is covered.
  it.each([
    ['its heading', () => {}],
    ['the foot of a review', review],
  ])('in %s, what the program did not take with nothing left waiting', async (_name, start) => {
    notices = [{ key: 'refused', tone: 'bad', text: 'Not saved in rekordbox', rows: [] }]
    start()
    mount()
    await editor()
    act(() => showQueue(false))
    const pill = screen.getByTestId('queue-pill')
    expect(screen.getByTestId('maximized-bar')).toContainElement(pill)
    expect(pill).toHaveAttribute('data-tone', 'bad')
    fireEvent.click(pill)
    expect(screen.getByTestId('rekordbox-queue-notice')).toHaveTextContent('Not saved in rekordbox')
  })

  // The run has moved on and its next track is not here yet. The one left has no beats to edit,
  // so the section had its own heading over the one of the run, and its queue came and went.
  it('once when a review leaves a track its program has not analysed', async () => {
    review(['101', '102'])
    mount({ read: async () => ({ ...READ, analysed: false, grid: [] }) })
    await screen.findByTestId('cues-unanalysed')
    undo()
    expect(screen.getAllByTestId('action-line')).toHaveLength(1)
    expect(screen.getAllByTestId('queue-pill')).toHaveLength(1)
    act(() => dispatchRun({ type: 'step', dir: 1 }))
    expect(screen.getByTestId('review-run-bar')).toBeInTheDocument()
    expect(screen.getAllByTestId('action-line')).toHaveLength(1)
    expect(screen.getAllByTestId('queue-pill')).toHaveLength(1)
  })

  // Nothing around it may move: the slot is as wide empty as full, and what it holds has no
  // width of its own.
  it('without a message adding or changing any box of its heading', async () => {
    mount()
    await editor()
    const heading = screen.getByTestId('cues-header')
    const slot = within(heading).getByTestId('maximized-bar')
    const before = [...heading.children].map((el) => [el, el.className])
    expect(slot).toHaveClass('flex-1')
    expect(slot.className).toMatch(/\bmin-w-(?!0)/)
    undo()
    fail()
    expect([...heading.children].map((el) => [el, el.className])).toEqual(before)
    expect(screen.getByTestId('action-line').closest('.\\@container\\/line')).not.toBeNull()
  })
})

// Every key at full window is the editor's, whatever has the focus in it. Return would mark a
// cue and Space would play instead of pressing what the DJ came to with the keyboard.
describe('the keys on the line and the queue inside the cue editor', () => {
  const cues = () => screen.queryAllByTestId(/^cue-wave-(hot|call)-/).length
  const press = (el: Element, key: string, more: KeyboardEventInit = {}): boolean =>
    fireEvent.keyDown(el, { key, ...more })

  it('leaves Return, Space and Tab to a button of the line and to the pill', async () => {
    mount()
    await editor()
    undo()
    const marked = cues()
    for (const id of ['action-line-action', 'queue-pill'])
      for (const key of ['Enter', ' ', 'Tab'])
        expect(press(screen.getByTestId(id), key), `${id} ${key}`).toBe(true)
    expect(cues()).toBe(marked)
  })

  it('leaves them in a review run too, where they would go on to the next track', async () => {
    review()
    mount()
    await editor()
    undo()
    act(() => void reviewRunNow())
    for (const key of ['Enter', ' ', 'Tab'])
      expect(press(screen.getByTestId('action-line-action'), key), key).toBe(true)
  })

  it.each([
    ['action-line-failure', 'action-line-failures', 'action-line-copy'],
    ['queue-pill', 'queue-menu', 'rekordbox-queue-discard'],
  ])(
    'keeps the other keys of an open menu from the editor behind it (%s)',
    async (opener, menu, inside) => {
      mount()
      await editor()
      fail()
      fireEvent.click(screen.getByTestId('cue-wave-hot-A'))
      const marked = cues()
      fireEvent.click(screen.getByTestId(opener))
      const control = within(screen.getByTestId(menu)).getByTestId(inside)
      control.focus()
      for (const key of ['Enter', ' ', 'Tab']) expect(press(control, key), key).toBe(true)
      for (const key of ['Backspace', '2', 'm']) expect(press(control, key), key).toBe(false)
      expect(cues()).toBe(marked)
    },
  )

  it('leaves ⌘Z to the editor from inside a menu too', async () => {
    mount()
    await editor()
    press(screen.getByTestId('cues-editor'), '2')
    const marked = cues()
    fireEvent.click(screen.getByTestId('queue-pill'))
    press(screen.getByTestId('rekordbox-queue-discard'), 'z', { metaKey: true })
    expect(cues()).toBe(marked - 1)
  })

  it('still answers the editor’s own keys with the focus on the line', async () => {
    mount()
    await editor()
    undo()
    const marked = cues()
    press(screen.getByTestId('action-line-action'), '2')
    expect(cues()).toBe(marked + 1)
  })

  it('does not decide a track of a review from inside a menu', async () => {
    review()
    mount()
    await editor()
    fireEvent.click(screen.getByTestId('queue-pill'))
    const control = screen.getByTestId('rekordbox-queue-discard')
    control.focus()
    press(control, 'd')
    await act(async () => {})
    expect(reviewRunNow()?.decided).toEqual({})
  })

  // Opened with a press, a menu leaves the focus on what opened it, with the cue still selected
  // behind it.
  it.each(['queue-pill', 'action-line-failure'])(
    'keeps them from the editor with the focus on what opened the menu (%s)',
    async (id) => {
      mount()
      await editor()
      fail()
      fireEvent.click(screen.getByTestId('cue-wave-hot-A'))
      const marked = cues()
      const opener = screen.getByTestId(id)
      opener.focus()
      fireEvent.click(opener)
      for (const key of ['Backspace', '2', 'm']) expect(press(opener, key), key).toBe(false)
      expect(cues()).toBe(marked)
      for (const key of ['Enter', ' ', 'Tab']) expect(press(opener, key), key).toBe(true)
      fireEvent.click(opener)
      press(opener, 'Backspace')
      expect(cues()).toBe(marked - 1)
    },
  )

  it.each([
    ['queue-pill', 'on screen', async () => READ],
    ['action-line-failure', 'on screen', async () => READ],
    ['queue-pill', 'still read', () => new Promise<TrackCues>(() => {})],
    ['action-line-failure', 'still read', () => new Promise<TrackCues>(() => {})],
  ])(
    'neither decides nor leaves a track of a review from what opened a menu (%s, the track %s)',
    async (id, _name, read) => {
      review()
      mount({ read })
      await screen.findByTestId('review-run-bar')
      await act(async () => {})
      fail()
      const opener = screen.getByTestId(id)
      opener.focus()
      fireEvent.click(opener)
      for (const key of ['d', 'a', 'ArrowRight', 'ArrowLeft']) {
        expect(press(opener, key), key).toBe(false)
        // A decision is told once its answer is kept, a moment later.
        await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
        expect(reviewRunNow(), key).toMatchObject({ at: 0, decided: {} })
      }
      fireEvent.click(opener)
      press(opener, 'ArrowRight')
      expect(reviewRunNow()?.at).toBe(1)
    },
  )

  // The menu may also be left open behind the focus, moved on to the line's action.
  it('keeps them from the editor while a menu is open, on the action beside it too', async () => {
    mount()
    await editor()
    fail()
    undo()
    const marked = cues()
    fireEvent.click(screen.getByTestId('action-line-failure'))
    screen.getByTestId('action-line-action').focus()
    expect(press(screen.getByTestId('action-line-action'), '2')).toBe(false)
    expect(cues()).toBe(marked)
  })

  // The words in a menu take no focus: a click on them leaves it on the editor, the menu open.
  it.each(['queue-pill', 'action-line-failure'])(
    'keeps them still with a menu open and the focus on the editor itself (%s)',
    async (id) => {
      mount()
      const el = await editor()
      fail()
      press(el, '2')
      fireEvent.click(screen.getByTestId('cue-wave-hot-A'))
      const marked = cues()
      fireEvent.click(screen.getByTestId(id))
      el.focus()
      for (const key of ['Backspace', 'Delete', 'Enter', ' ', '3', 'm', 'ArrowRight'])
        expect(press(el, key), key).toBe(false)
      expect(press(el, 'ArrowRight', { altKey: true })).toBe(false)
      expect(cues()).toBe(marked)
      press(el, 'z', { metaKey: true })
      expect(cues()).toBe(marked - 1)
      escaped.mockReset()
      press(el, 'Escape')
      expect(screen.getByTestId(id)).toHaveAttribute('aria-expanded', 'false')
      expect(escaped).not.toHaveBeenCalled()
      press(el, '3')
      expect(cues()).toBe(marked)
    },
  )

  it.each([
    ['on the editor', async () => READ],
    ['on the page, the track still read', () => new Promise<TrackCues>(() => {})],
  ])(
    'does not decide a track of a review with a menu open and the focus %s',
    async (_name, read) => {
      review()
      mount({ read })
      await screen.findByTestId('review-run-bar')
      await act(async () => {})
      fail()
      const at = screen.queryByTestId('cues-editor') ?? document.body
      fireEvent.click(screen.getByTestId('action-line-failure'))
      for (const key of ['d', 'a', 'ArrowRight', 'ArrowLeft']) {
        expect(press(at, key), key).toBe(false)
        await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
        expect(reviewRunNow(), key).toMatchObject({ at: 0, decided: {} })
      }
      press(at, 'Escape')
      expect(screen.queryByTestId('action-line-failures')).toBeNull()
      press(at, 'ArrowRight')
      expect(reviewRunNow()?.at).toBe(1)
    },
  )

  it('goes on answering with a menu open in the toolbar or in the bar of another section', async () => {
    mount()
    const el = await editor()
    render(
      <>
        <button type="button" aria-expanded="true" data-testid="queue-pill" />
        <div data-testid="maximized-bar">
          <button type="button" aria-expanded="true" />
        </div>
      </>,
    )
    const marked = cues()
    press(el, '2')
    expect(cues()).toBe(marked + 1)
  })

  it('gives Escape to the open menu before the panel of the grid left open behind it', async () => {
    mount()
    const el = await editor()
    fail()
    fireEvent.click(screen.getByTestId('cues-grid-fine'))
    fireEvent.click(screen.getByTestId('action-line-failure'))
    press(el, 'Escape')
    expect(screen.queryByTestId('action-line-failures')).toBeNull()
    expect(screen.getByTestId('cues-grid-fine')).toHaveAttribute('aria-expanded', 'true')
    press(el, 'Escape')
    expect(screen.getByTestId('cues-grid-fine')).toHaveAttribute('aria-expanded', 'false')
  })

  it('leaves its keys to the line of a review whose track is still read, and keeps the rest from it in a menu', async () => {
    review()
    mount({ read: () => new Promise(() => {}) })
    await screen.findByTestId('cues-skeleton')
    fireEvent.click(screen.getByTestId('queue-pill'))
    const control = screen.getByTestId('rekordbox-queue-discard')
    control.focus()
    for (const key of ['Enter', ' ', 'Tab']) expect(press(control, key), key).toBe(true)
    press(control, 'ArrowRight')
    expect(reviewRunNow()?.at).toBe(0)
    escaped.mockReset()
    expect(press(control, 'x')).toBe(false)
    expect(escaped).not.toHaveBeenCalled()
  })

  // The question to quit comes over a menu left open, which nobody can reach until it is answered.
  it.each([
    ['with the track on screen', 'cues-editor', async () => READ],
    ['while the track is read', 'cues-skeleton', () => new Promise<TrackCues>(() => {})],
  ])(
    'leaves the question to quit its own keys over an open menu of a review, %s',
    async (_name, body, read) => {
      review()
      mount({ read })
      await screen.findByTestId(body)
      fireEvent.click(screen.getByTestId('queue-pill'))
      act(() =>
        askToQuit({ id: 1, running: 1, exporting: false, playing: false, recording: false }),
      )
      expect(screen.getByTestId('queue-menu').closest('[inert]')).not.toBeNull()
      const cancel = screen.getByTestId('quit-cancel')
      cancel.focus()
      for (const key of ['Enter', ' ', 'Tab']) expect(press(cancel, key), key).toBe(true)
    },
  )

  it('closes with Escape only the last menu opened', async () => {
    mount()
    await editor()
    fail()
    for (const [first, second] of [
      ['action-line-failure', 'queue-pill'],
      ['queue-pill', 'action-line-failure'],
    ]) {
      fireEvent.click(screen.getByTestId(first))
      fireEvent.click(screen.getByTestId(second))
      press(screen.getByTestId(second), 'Escape')
      expect(screen.getByTestId(first)).toHaveAttribute('aria-expanded', 'true')
      expect(screen.getByTestId(second)).toHaveAttribute('aria-expanded', 'false')
      press(screen.getByTestId(first), 'Escape')
      expect(screen.getByTestId(first)).toHaveAttribute('aria-expanded', 'false')
    }
  })

  it.each([
    ['action-line-failure', 'action-line-failures'],
    ['queue-pill', 'queue-menu'],
  ])(
    'Escape closes the open menu and not the section, also with the grid ready to drag (%s)',
    async (opener, menu) => {
      mount()
      const el = await editor()
      fail()
      fireEvent.click(screen.getByTestId('cues-grid-drag'))
      expect(screen.getByTestId('cues-grid-drag')).toHaveAttribute('aria-pressed', 'true')
      fireEvent.click(screen.getByTestId(opener))
      screen.getByTestId(opener).focus()
      escaped.mockReset()
      press(screen.getByTestId(opener), 'Escape')
      expect(screen.queryByTestId(menu)).toBeNull()
      expect(screen.getByTestId('cues-grid-drag')).toHaveAttribute('aria-pressed', 'true')
      expect(escaped).not.toHaveBeenCalled()
      expect(el).toHaveFocus()
    },
  )
})

// Left on the page, or on a button that opens a menu, the next Space, A or ⌫ is not the
// editor's.
describe('the editor gets its keyboard back', () => {
  it('after the action of the line', async () => {
    mount()
    const el = await editor()
    const run = vi.fn()
    fail()
    undo(run)
    screen.getByTestId('action-line-action').focus()
    fireEvent.click(screen.getByTestId('action-line-action'))
    expect(run).toHaveBeenCalledOnce()
    expect(el).toHaveFocus()
  })

  it('after trying a failure again, whose button stays', async () => {
    mount()
    const el = await editor()
    act(() => line.fail({ key: 'f', text: 'it broke', action: { label: 'Retry', run: vi.fn() } }))
    screen.getByTestId('action-line-action').focus()
    fireEvent.click(screen.getByTestId('action-line-action'))
    expect(screen.getByTestId('action-line-action')).toBeInTheDocument()
    expect(el).toHaveFocus()
  })

  it('but not when the action took the focus somewhere else', async () => {
    mount()
    await editor()
    const elsewhere = document.body.appendChild(document.createElement('button'))
    undo(vi.fn(() => elsewhere.focus()))
    screen.getByTestId('action-line-action').focus()
    fireEvent.click(screen.getByTestId('action-line-action'))
    expect(elsewhere).toHaveFocus()
    elsewhere.remove()
  })

  it('but not from who is on the line when a failure arrives', async () => {
    mount()
    await editor()
    undo()
    screen.getByTestId('action-line-action').focus()
    fail()
    expect(screen.getByTestId('action-line-action')).toHaveFocus()
  })

  it('when the queue empties with the focus on its pill', async () => {
    mount()
    const el = await editor()
    screen.getByTestId('queue-pill').focus()
    act(() => showQueue(false))
    expect(screen.queryByTestId('queue-pill')).toBeNull()
    expect(el).toHaveFocus()
  })

  it('after closing the last failure', async () => {
    mount()
    const el = await editor()
    fail()
    screen.getByTestId('action-line-close').focus()
    fireEvent.click(screen.getByTestId('action-line-close'))
    expect(screen.queryByTestId('action-line')).toBeNull()
    expect(el).toHaveFocus()
  })

  it('after the last failure is settled with its menu in use, and not before', async () => {
    mount()
    const el = await editor()
    fail('f')
    fail('g')
    fireEvent.click(screen.getByTestId('action-line-failure'))
    const [close] = within(screen.getByTestId('action-line-failures')).getAllByTestId(
      'action-line-close',
    )
    close.focus()
    fireEvent.click(close)
    expect(screen.getByTestId('action-line-failure')).toHaveFocus()
    act(() => line.settle('f'))
    expect(screen.queryByTestId('action-line')).toBeNull()
    expect(el).toHaveFocus()
  })

  it('after the queue is applied or its menu closed on the pill', async () => {
    mount()
    const el = await editor()
    const pill = screen.getByTestId('queue-pill')
    fireEvent.click(pill)
    screen.getByTestId('rekordbox-queue-apply').focus()
    fireEvent.click(screen.getByTestId('rekordbox-queue-apply'))
    await waitFor(() => expect(el).toHaveFocus())
    pill.focus()
    fireEvent.click(pill)
    fireEvent.click(pill)
    expect(screen.queryByTestId('queue-menu')).toBeNull()
    expect(el).toHaveFocus()
  })
})
