// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { MY_FLOW } from '../../../shared/cueFlows'
import type { CueProgram } from '../../../shared/djProgram'
import type { GridReviewEntry } from '../../../shared/gridReview'
import type { TrackCues } from '../../../shared/types'
import { resetEditorSections, useMaximizedSection } from '../hooks/useEditorSections'
import { ActionLineContext, type ActionLineStore, createActionLineStore } from '../lib/actionLine'
import { clearActionUndo } from '../lib/actionUndo'
import { resetCueSession } from '../lib/cueSession'
import { REKORDBOX_QUEUE_WORDS } from '../lib/rekordboxQueueText'
import { endReviewRun, reviewQueueOf, startReviewRun } from '../lib/reviewRun'
import { SettingsProvider } from '../lib/settingsContext'
import { installApi } from '../test/api'
import { CuesSection } from './CuesSection'
import { type MaximizedBar, MaximizedBarContext } from './MaximizedBarSlot'
import { QueuePill } from './QueuePill'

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
let asked: (CueProgram | undefined)[]
const onDiscard = vi.fn()
const escaped = vi.fn()

beforeEach(() => {
  line = createActionLineStore()
  asked = []
  onDiscard.mockReset()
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

const queuePill: MaximizedBar['queuePill'] = (program, up) => {
  asked.push(program)
  return (
    <QueuePill
      up={up}
      queues={[
        {
          testid: 'rekordbox-queue',
          words: REKORDBOX_QUEUE_WORDS,
          state: {
            tracks: 1,
            changes: 0,
            items: [{ key: 'track:/m/a.wav', label: 'a', parts: [{ kind: 'cues' }] }],
          },
          onApplyNow: vi.fn(),
          onDiscard,
        },
      ]}
    />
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
          <MaximizedBarContext value={{ queuePill }}>
            <Opener />
            <CuesSection
              cue={{ contentId: '101', path: '/m/101.wav', label: 'Track 101' }}
              open
              onToggle={vi.fn()}
              track={{ title: 'Pray', artist: 'Gowan', bpm: '120', key: '6A' }}
            />
          </MaximizedBarContext>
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
const review = () => {
  const entry: GridReviewEntry = {
    collection: '',
    contentId: '101',
    path: '/m/101.wav',
    label: 'Track 101',
    at: 1,
    state: { kind: 'aside', reason: { kind: 'split' } },
  }
  startReviewRun(reviewQueueOf([entry], ['101']))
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

  // Nothing around it may move: the slot is as wide empty as full, and what it holds has no
  // width of its own.
  it('without its heading moving when a message arrives', async () => {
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
    expect(screen.getByTestId('action-line').closest('.contain-inline-size')).not.toBeNull()
  })
})
