// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import type { RekordboxQueueState } from '../../../shared/types'
import {
  ENGINE_QUEUE_WORDS,
  type QueueNotice,
  type QueueWords,
  REKORDBOX_QUEUE_WORDS,
  SERATO_QUEUE_WORDS,
  TRAKTOR_QUEUE_WORDS,
} from '../lib/rekordboxQueueText'
import { type ProgramQueue, QueuePill } from './QueuePill'

afterEach(cleanup)

const STATE: RekordboxQueueState = {
  tracks: 1,
  changes: 1,
  items: [
    {
      key: 'track:/m/a.wav',
      label: 'Sister Nancy - Bam Bam',
      parts: [{ kind: 'collection' }, { kind: 'playlists', names: ['Makina', 'Cierre'] }],
    },
    { key: 'edit:e1', label: 'House', parts: [{ kind: 'tree', edit: 'rename' }] },
  ],
}

const EMPTY: RekordboxQueueState = { tracks: 0, changes: 0, items: [] }

function queueOf(
  state: RekordboxQueueState,
  testid = 'rekordbox-queue',
  words: QueueWords = REKORDBOX_QUEUE_WORDS,
): ProgramQueue {
  return {
    testid,
    words,
    state,
    notices: [],
    onCloseNotice: vi.fn(),
    onGoToCue: vi.fn(),
    busy: false,
    stillOpen: false,
    stillWaits: false,
    isOpen: async () => true,
    onApplyNow: vi.fn(async () => true),
    onDiscard: vi.fn(),
  }
}

function setup(state = STATE, words?: QueueWords): ProgramQueue {
  const queue = queueOf(state, 'rekordbox-queue', words)
  render(<QueuePill queues={[queue]} />)
  return queue
}

function setupTwo(first = STATE, second: RekordboxQueueState = { ...STATE, tracks: 4 }) {
  const rekordbox = queueOf(first)
  const engine = queueOf(second, 'engine-queue', ENGINE_QUEUE_WORDS)
  render(<QueuePill queues={[rekordbox, engine]} />)
  return { rekordbox, engine }
}

const settled = () => act(async () => {})

describe('QueuePill', () => {
  // Once the program is found closed the queue is being written: a clock would say it waits.
  it('spins a wheel in place of its clock while it writes', () => {
    setup({ ...STATE, writing: true })
    expect(screen.getByTestId('queue-pill-writing')).toBeInTheDocument()
    expect(screen.queryByTestId('queue-pill-waiting')).toBeNull()
  })

  it('keeps its clock while what it holds waits for the program to close', () => {
    setup()
    expect(screen.getByTestId('queue-pill-waiting')).toBeInTheDocument()
    expect(screen.queryByTestId('queue-pill-writing')).toBeNull()
  })

  // Nothing moves until the DJ chooses, so neither the clock nor the wheel is true.
  it('marks a queue on hold as a failure, whatever the other programs are doing', () => {
    setupTwo({ ...STATE, writing: true, halted: true }, { ...STATE, writing: true })
    expect(screen.getByTestId('queue-pill')).toHaveAttribute('data-tone', 'bad')
    expect(screen.getByTestId('queue-pill').querySelector('[data-shape=circle]')).not.toBeNull()
    expect(screen.queryByTestId('queue-pill-waiting')).toBeNull()
    expect(screen.queryByTestId('queue-pill-writing')).toBeNull()
  })

  it('spins its wheel while one program is written and another still waits', () => {
    setupTwo(STATE, { ...STATE, writing: true })
    expect(screen.getByTestId('queue-pill-writing')).toBeInTheDocument()
  })

  it('is not there when nothing waits', () => {
    setup({ tracks: 0, changes: 0, items: [] })
    expect(screen.queryByTestId('queue-pill')).toBeNull()
  })

  it('explains a queue on hold and that only Apply now or Discard moves it', () => {
    setup({ ...STATE, halted: true })
    fireEvent.click(screen.getByTestId('queue-pill'))
    expect(screen.getByTestId('rekordbox-queue-halted')).toHaveTextContent(
      'The last change could not be saved or undone. Surco will not touch the collection until you choose Apply now or Discard. Apply now replaces the backup copy master.db.surco-backup, so if anything looks wrong, restore from it first',
    )
  })

  it('offers only Discard on a held queue with nothing left in it, since Discard is what lifts the hold', () => {
    setup({ tracks: 0, changes: 0, items: [], halted: true })
    fireEvent.click(screen.getByTestId('queue-pill'))
    expect(screen.queryByTestId('rekordbox-queue-apply')).toBeNull()
    expect(screen.getByTestId('rekordbox-queue-discard')).toBeInTheDocument()
  })

  it('counts what waits for another collection apart from what this one will get', () => {
    setup({ ...STATE, elsewhere: 2 })
    fireEvent.click(screen.getByTestId('queue-pill'))
    expect(screen.getByTestId('rekordbox-queue-elsewhere')).toHaveTextContent(
      '2 changes wait for another rekordbox collection. They will be applied when you go back to it',
    )
    expect(screen.getByTestId('rekordbox-queue-item-edit:e1')).toBeInTheDocument()
  })

  it('shows what waits for another collection when nothing waits for this one, so it can be discarded', () => {
    setup({ tracks: 0, changes: 0, items: [], elsewhere: 1 })
    fireEvent.click(screen.getByTestId('queue-pill'))
    expect(screen.getByTestId('rekordbox-queue-elsewhere')).toHaveTextContent(
      '1 change waits for another rekordbox collection. It will be applied when you go back to it',
    )
    expect(screen.queryByTestId('rekordbox-queue-apply')).toBeNull()
    expect(screen.getByTestId('rekordbox-queue-discard')).toBeInTheDocument()
  })

  // The sentence left no room in the bar for the last thing done, so it is one hover away.
  it('shows only how many wait, and says for what in its name and its tooltip', () => {
    setup()
    const pill = screen.getByTestId('queue-pill')
    expect(pill.textContent).toBe('1')
    expect(pill).toHaveAccessibleName('1 track waits for you to close rekordbox')
    act(() => pill.focus())
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      '1 track waits for you to close rekordbox',
    )
  })

  it('takes its tooltip down while its menu says the same', () => {
    setup()
    const pill = screen.getByTestId('queue-pill')
    act(() => pill.focus())
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
    fireEvent.click(pill)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('adds up what each program counts, so five programs take the room of one', () => {
    const queues = [
      queueOf({ ...EMPTY, tracks: 3, changes: 9 }),
      queueOf({ ...EMPTY, changes: 2 }, 'engine-queue', ENGINE_QUEUE_WORDS),
      queueOf({ ...EMPTY, elsewhere: 5 }, 'traktor-queue', TRAKTOR_QUEUE_WORDS),
      queueOf(EMPTY, 'serato-queue', SERATO_QUEUE_WORDS),
    ]
    render(<QueuePill queues={queues} />)
    expect(screen.getAllByTestId('queue-pill')).toHaveLength(1)
    expect(screen.getByTestId('queue-pill').textContent).toBe('10')
    expect(screen.getByTestId('queue-pill')).toHaveAccessibleName(
      '3 tracks wait for you to close rekordbox · 2 changes wait for you to close Engine DJ · 5 waiting for another Traktor collection',
    )
  })

  it('writes no 0 on a held queue with nothing left in it', () => {
    setup({ ...EMPTY, halted: true })
    expect(screen.getByTestId('queue-pill').textContent).toBe('')
    expect(screen.getByTestId('queue-pill')).toHaveAccessibleName('rekordbox changes on hold')
  })

  it('heads what waits for each program with its sentence and leaves out the ones with nothing', () => {
    render(
      <QueuePill
        queues={[
          queueOf(STATE),
          queueOf(EMPTY, 'traktor-queue', TRAKTOR_QUEUE_WORDS),
          queueOf({ ...STATE, tracks: 4 }, 'engine-queue', ENGINE_QUEUE_WORDS),
        ]}
      />,
    )
    fireEvent.click(screen.getByTestId('queue-pill'))
    expect(screen.queryByTestId('traktor-queue-part')).toBeNull()
    const parts = screen.getAllByTestId(/^(rekordbox|engine)-queue-part$/)
    expect(parts.map((part) => part.dataset.testid)).toEqual([
      'rekordbox-queue-part',
      'engine-queue-part',
    ])
    expect(screen.getByRole('region', { name: '1 track waits for you to close rekordbox' })).toBe(
      parts[0],
    )
    expect(screen.getByRole('region', { name: '4 tracks wait for you to close Engine DJ' })).toBe(
      parts[1],
    )
    expect(within(parts[1]).getByTestId('engine-queue-item-edit:e1')).toBeInTheDocument()
  })

  it('applies and discards only the program whose buttons are pressed', async () => {
    const { rekordbox, engine } = setupTwo()
    fireEvent.click(screen.getByTestId('queue-pill'))
    fireEvent.click(screen.getByTestId('engine-queue-apply'))
    await settled()
    expect(engine.onApplyNow).toHaveBeenCalledOnce()
    expect(rekordbox.onApplyNow).not.toHaveBeenCalled()
    expect(screen.queryByTestId('queue-menu')).toBeNull()
    fireEvent.click(screen.getByTestId('queue-pill'))
    fireEvent.click(screen.getByTestId('rekordbox-queue-discard'))
    expect(screen.queryByTestId('engine-queue-discard-yes')).toBeNull()
    fireEvent.click(screen.getByTestId('rekordbox-queue-discard-yes'))
    expect(rekordbox.onDiscard).toHaveBeenCalledOnce()
    expect(engine.onDiscard).not.toHaveBeenCalled()
    expect(screen.queryByTestId('queue-menu')).toBeNull()
  })

  it('asks again after the menu closed on the question, so a late press discards nothing', () => {
    setup()
    fireEvent.click(screen.getByTestId('queue-pill'))
    fireEvent.click(screen.getByTestId('rekordbox-queue-discard'))
    fireEvent.click(screen.getByTestId('queue-pill'))
    fireEvent.click(screen.getByTestId('queue-pill'))
    expect(screen.queryByTestId('rekordbox-queue-discard-yes')).toBeNull()
    expect(screen.getByTestId('rekordbox-queue-discard')).toBeInTheDocument()
  })

  it('lists each track and what happens to it so the DJ checks what will land before closing rekordbox', () => {
    setup()
    fireEvent.click(screen.getByTestId('queue-pill'))
    expect(screen.getByTestId('rekordbox-queue-item-track:/m/a.wav')).toHaveTextContent(
      'Sister Nancy - Bam Bam',
    )
    expect(screen.getByTestId('rekordbox-queue-item-track:/m/a.wav')).toHaveTextContent(
      'added to the collection, to Makina, Cierre',
    )
    expect(screen.getByTestId('rekordbox-queue-item-edit:e1')).toHaveTextContent('House')
  })

  it('words what waits for Serato in library and crates', () => {
    setup(
      {
        ...STATE,
        items: [
          { key: 'track:/m/a.wav', label: 'Bam Bam', parts: [{ kind: 'collection' }] },
          { key: 'track:/m/b.wav', label: 'Tengo', parts: [{ kind: 'playlists', names: [] }] },
        ],
      },
      SERATO_QUEUE_WORDS,
    )
    fireEvent.click(screen.getByTestId('queue-pill'))
    expect(screen.getByTestId('rekordbox-queue-item-track:/m/a.wav')).toHaveTextContent(
      'added to the library',
    )
    expect(screen.getByTestId('rekordbox-queue-item-track:/m/b.wav')).toHaveTextContent(
      'out of its crates',
    )
  })

  it('applies now from the menu', () => {
    const { onApplyNow } = setup()
    fireEvent.click(screen.getByTestId('queue-pill'))
    fireEvent.click(screen.getByTestId('rekordbox-queue-apply'))
    expect(onApplyNow).toHaveBeenCalled()
  })

  it('asks before discarding because the edits go back to what rekordbox says and that cannot be undone', () => {
    const { onDiscard } = setup()
    fireEvent.click(screen.getByTestId('queue-pill'))
    fireEvent.click(screen.getByTestId('rekordbox-queue-discard'))
    expect(onDiscard).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('rekordbox-queue-discard-no'))
    expect(onDiscard).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('rekordbox-queue-discard'))
    fireEvent.click(screen.getByTestId('rekordbox-queue-discard-yes'))
    expect(onDiscard).toHaveBeenCalled()
  })

  const REFUSED: QueueNotice = {
    key: 'refused',
    tone: 'bad',
    text: 'Changes not saved to rekordbox',
    why: 'Its library is as it was',
    rows: [],
  }
  const LEFT: QueueNotice = {
    key: 'left',
    tone: 'warn',
    text: 'Done in rekordbox · 2 tracks',
    rows: [
      { title: '1 cue off the beats', sub: 'Pray', goTo: { contentId: '7', ms: 1000 } },
      { title: 'Cues of 1 track not saved', sub: 'Tengo' },
    ],
  }
  const withNotices = (notices: QueueNotice[], state = EMPTY): ProgramQueue => {
    const queue = { ...queueOf(state), notices }
    render(<QueuePill queues={[queue]} />)
    return queue
  }

  // Refused, a repoint or an applied save leave nothing waiting: with no pill the DJ would take
  // the library for updated.
  it('shows a refused change with an empty queue, as a failure and with no figure', () => {
    withNotices([REFUSED])
    const pill = screen.getByTestId('queue-pill')
    expect(pill).toHaveAttribute('data-tone', 'bad')
    expect(pill).toHaveTextContent('')
    expect(pill).toHaveAccessibleName('Changes not saved to rekordbox')
    fireEvent.click(pill)
    expect(screen.getByTestId('rekordbox-queue-notice')).toHaveTextContent(
      'Changes not saved to rekordboxIts library is as it was',
    )
    expect(screen.queryByTestId('rekordbox-queue-discard')).toBeNull()
  })

  it('turns amber for what a program left out, and red wins over it', () => {
    withNotices([LEFT], STATE)
    expect(screen.getByTestId('queue-pill')).toHaveAttribute('data-tone', 'warn')
    expect(screen.getByTestId('queue-pill')).toHaveTextContent('1')
    cleanup()
    withNotices([REFUSED, LEFT], STATE)
    expect(screen.getByTestId('queue-pill')).toHaveAttribute('data-tone', 'bad')
  })

  it('takes the DJ to the cue left off the beats from the menu, and keeps the notice for the rest', () => {
    const queue = withNotices([LEFT])
    fireEvent.click(screen.getByTestId('queue-pill'))
    expect(screen.getAllByTestId('rekordbox-queue-notice-row')).toHaveLength(2)
    fireEvent.click(screen.getByTestId('rekordbox-queue-notice-go'))
    expect(queue.onGoToCue).toHaveBeenCalledWith({ contentId: '7', ms: 1000 })
    expect(queue.onCloseNotice).not.toHaveBeenCalled()
    expect(screen.queryByTestId('queue-menu')).toBeNull()
  })

  it('closes only the notice whose cross is pressed', () => {
    const queue = withNotices([REFUSED, LEFT])
    fireEvent.click(screen.getByTestId('queue-pill'))
    fireEvent.click(screen.getAllByTestId('rekordbox-queue-notice-close')[1])
    expect(queue.onCloseNotice).toHaveBeenCalledExactlyOnceWith('left')
  })

  // The way to get the library back: cut to one line it would be no use.
  it('writes whole what to do about a library left unknown', () => {
    withNotices([{ ...REFUSED, key: 'unknown', why: undefined, detail: 'Restore from the copy' }])
    fireEvent.click(screen.getByTestId('queue-pill'))
    expect(screen.getByText('Restore from the copy').tagName).toBe('P')
  })

  const closable = (over: Partial<ProgramQueue> = {}, state = STATE): ProgramQueue => {
    const queue = { ...queueOf(state), onCloseProgram: vi.fn(async () => true), ...over }
    render(<QueuePill queues={[queue]} />)
    fireEvent.click(screen.getByTestId('queue-pill'))
    return queue
  }

  it('closes the program from the menu, which goes once it is closed', async () => {
    const queue = closable()
    await settled()
    expect(screen.queryByTestId('rekordbox-queue-apply')).toBeNull()
    fireEvent.click(screen.getByTestId('rekordbox-queue-close-program'))
    await settled()
    expect(queue.onCloseProgram).toHaveBeenCalledOnce()
    expect(queue.onApplyNow).not.toHaveBeenCalled()
    expect(screen.queryByTestId('queue-menu')).toBeNull()
  })

  // The DJ kept it playing: a menu that goes away would say that the change went in.
  it('keeps the menu there when the program does not close', async () => {
    closable({ onCloseProgram: async () => false })
    fireEvent.click(screen.getByTestId('rekordbox-queue-close-program'))
    await settled()
    expect(screen.getByTestId('queue-menu')).toBeInTheDocument()
  })

  it('says in the menu that the program is still open', () => {
    closable({ stillOpen: true })
    expect(screen.getByTestId('rekordbox-queue-still-open')).toHaveTextContent(
      'rekordbox is still open',
    )
    expect(screen.getByTestId('rekordbox-queue-close-program')).toBeInTheDocument()
  })

  it('says in the menu that what was asked for still waits', () => {
    closable({ stillWaits: true, isOpen: async () => false })
    expect(screen.getByTestId('rekordbox-queue-still-waits')).toHaveTextContent(
      'Not saved yet, still waiting',
    )
    expect(screen.queryByTestId('rekordbox-queue-still-open')).toBeNull()
  })

  // The program is closed by then, so asking to close it contradicts the line below.
  it('does not ask to close a program that is closed while the change still waits', () => {
    closable({ stillWaits: true, isOpen: async () => false })
    expect(screen.getByTestId('queue-menu')).not.toHaveTextContent(/for you to close|to close/)
    expect(screen.getByRole('heading', { name: 'rekordbox' })).toBeInTheDocument()
  })

  // Nothing to close: after a write that failed the change waits with the program closed.
  it('writes from the menu when the program is already closed', async () => {
    const queue = closable({ isOpen: async () => false })
    await settled()
    expect(screen.queryByTestId('rekordbox-queue-close-program')).toBeNull()
    fireEvent.click(screen.getByTestId('rekordbox-queue-apply'))
    await settled()
    expect(queue.onApplyNow).toHaveBeenCalledOnce()
  })

  // rekordbox closed by hand with the menu open: Close now would close nothing and write nothing.
  it.each([
    ['its write is refused', { notices: [REFUSED] }],
    ['what waits changes', { state: { ...STATE, changes: 2 } }],
  ])('offers to write once the program closed by hand and %s', async (_when, change) => {
    const isOpen = vi.fn(async () => true)
    const queue = { ...queueOf(STATE), onCloseProgram: vi.fn(async () => true), isOpen }
    const { rerender } = render(<QueuePill queues={[queue]} />)
    fireEvent.click(screen.getByTestId('queue-pill'))
    await settled()
    expect(screen.getByTestId('rekordbox-queue-close-program')).toBeInTheDocument()
    isOpen.mockResolvedValue(false)
    rerender(<QueuePill queues={[{ ...queue, ...change }]} />)
    await settled()
    expect(screen.getByTestId('rekordbox-queue-apply')).toBeInTheDocument()
  })

  // The answer comes after the menu is drawn, and a button that changes width moves Discard
  // under the pointer.
  it('keeps the room of the longer of its two words, whichever it shows', async () => {
    closable({ isOpen: async () => false })
    await settled()
    const sizers = screen.getAllByTestId('rekordbox-queue-go-sizer')
    expect(sizers.map((s) => s.textContent)).toEqual(['Close now', 'Apply now'])
    expect(screen.getByTestId('rekordbox-queue-apply')).toHaveAccessibleName('Apply now')
    cleanup()
    setup()
    fireEvent.click(screen.getByTestId('queue-pill'))
    expect(screen.queryByTestId('rekordbox-queue-go-sizer')).toBeNull()
  })

  it('writes from the menu a queue on hold, which closing the program does not move', async () => {
    closable({}, { ...STATE, halted: true })
    await settled()
    expect(screen.getByTestId('rekordbox-queue-apply')).toBeInTheDocument()
  })

  it('takes one press while it closes the program', () => {
    const queue = closable({ busy: true })
    fireEvent.click(screen.getByTestId('rekordbox-queue-close-program'))
    expect(queue.onCloseProgram).not.toHaveBeenCalled()
  })

  it('closes the menu on Escape', () => {
    setup()
    fireEvent.click(screen.getByTestId('queue-pill'))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByTestId('queue-menu')).toBeNull()
  })

  // Left on the page, the keyboard would start again from the top of the window.
  it('gives the focus back to the pill when the menu closes from inside', async () => {
    const queue = queueOf(STATE)
    const { rerender } = render(<QueuePill queues={[queue]} />)
    for (const close of [
      () => fireEvent.keyDown(document, { key: 'Escape' }),
      () => fireEvent.click(screen.getByTestId('rekordbox-queue-apply')),
    ]) {
      fireEvent.click(screen.getByTestId('queue-pill'))
      act(() => screen.getByTestId('rekordbox-queue-apply').focus())
      // The queue moves on while the menu is read, and the focus is still known.
      rerender(<QueuePill queues={[{ ...queue }]} />)
      close()
      await settled()
      expect(screen.queryByTestId('queue-menu')).toBeNull()
      expect(screen.getByTestId('queue-pill')).toHaveFocus()
    }
  })

  // The keyboard of the place that draws it is taken back only once its menu is closed.
  it('keeps the focus on the pill while the menu is open, wherever it goes after', () => {
    const queue = queueOf(STATE)
    const home = { current: document.body.appendChild(document.createElement('button')) }
    const { rerender } = render(<QueuePill queues={[queue]} home={home} />)
    fireEvent.click(screen.getByTestId('queue-pill'))
    act(() => screen.getByTestId('rekordbox-queue-apply').focus())
    rerender(<QueuePill queues={[{ ...queue, state: { ...STATE, items: [] } }]} home={home} />)
    expect(screen.getByTestId('queue-menu')).toBeInTheDocument()
    expect(screen.getByTestId('queue-pill')).toHaveFocus()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(home.current).toHaveFocus()
    home.current.remove()
  })

  it('gives the focus back to the pill when the program it was on has nothing left', () => {
    const rekordbox = queueOf(STATE)
    const engine = queueOf(STATE, 'engine-queue', ENGINE_QUEUE_WORDS)
    const { rerender } = render(<QueuePill queues={[rekordbox, engine]} />)
    fireEvent.click(screen.getByTestId('queue-pill'))
    act(() => screen.getByTestId('engine-queue-apply').focus())
    rerender(<QueuePill queues={[rekordbox, { ...engine, state: EMPTY }]} />)
    expect(screen.getByTestId('queue-menu')).toBeInTheDocument()
    expect(screen.getByTestId('queue-pill')).toHaveFocus()
  })

  it('gives the focus back to the pill when the queue empties while its program is in front', () => {
    const rekordbox = queueOf(STATE)
    const engine = queueOf(STATE, 'engine-queue', ENGINE_QUEUE_WORDS)
    const { rerender } = render(<QueuePill queues={[rekordbox, engine]} />)
    fireEvent.click(screen.getByTestId('queue-pill'))
    const apply = screen.getByTestId('engine-queue-apply')
    act(() => apply.focus())
    fireEvent.blur(apply)
    rerender(<QueuePill queues={[rekordbox, { ...engine, state: EMPTY }]} />)
    expect(screen.getByTestId('queue-pill')).toHaveFocus()
  })

  it('takes the focus to the answer that keeps everything, and back to Discard', () => {
    setup()
    fireEvent.click(screen.getByTestId('queue-pill'))
    const discard = screen.getByTestId('rekordbox-queue-discard')
    act(() => discard.focus())
    fireEvent.click(discard)
    expect(screen.getByTestId('rekordbox-queue-discard-no')).toHaveFocus()
    fireEvent.click(screen.getByTestId('rekordbox-queue-discard-no'))
    expect(screen.getByTestId('rekordbox-queue-discard')).toHaveFocus()
  })

  it('leaves the focus alone when a press on an empty place had already taken it', () => {
    setup()
    fireEvent.click(screen.getByTestId('queue-pill'))
    const apply = screen.getByTestId('rekordbox-queue-apply')
    act(() => apply.focus())
    act(() => apply.blur())
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(document.body).toHaveFocus()
  })

  // React says no blur when a field that opens with the focus arrives as the button goes.
  it('leaves the focus with a field that opens as the menu closes', () => {
    function Opening(): React.JSX.Element {
      const [asked, setAsked] = useState(false)
      return (
        <>
          {/* biome-ignore lint/a11y/noAutofocus: it is the case under test. */}
          {asked && <input data-testid="field" autoFocus />}
          <QueuePill
            queues={[
              {
                ...queueOf(STATE),
                onApplyNow: async () => {
                  setAsked(true)
                  return true
                },
              },
            ]}
          />
        </>
      )
    }
    render(<Opening />)
    fireEvent.click(screen.getByTestId('queue-pill'))
    act(() => screen.getByTestId('rekordbox-queue-apply').focus())
    fireEvent.click(screen.getByTestId('rekordbox-queue-apply'))
    expect(screen.getByTestId('field')).toHaveFocus()
  })

  it('does not take the focus when its menu opens', () => {
    setup()
    act(() => screen.getByTestId('queue-pill').focus())
    fireEvent.click(screen.getByTestId('queue-pill'))
    expect(screen.getByTestId('queue-pill')).toHaveFocus()
  })

  it('closes the menu on a pointer press outside it but not inside', () => {
    setup()
    fireEvent.click(screen.getByTestId('queue-pill'))
    fireEvent.pointerDown(screen.getByTestId('queue-menu'))
    expect(screen.getByTestId('queue-menu')).toBeInTheDocument()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByTestId('queue-menu')).toBeNull()
  })

  it('does not come back already open after the queue empties and fills again', () => {
    const view = render(<QueuePill queues={[queueOf(STATE)]} />)
    fireEvent.click(screen.getByTestId('queue-pill'))
    fireEvent.click(screen.getByTestId('rekordbox-queue-discard'))
    view.rerender(<QueuePill queues={[queueOf(EMPTY)]} />)
    view.rerender(<QueuePill queues={[queueOf(STATE)]} />)
    expect(screen.queryByTestId('queue-menu')).toBeNull()
  })

  it('keeps Escape to itself so the app behind does not also react', () => {
    setup()
    const behind = vi.fn()
    window.addEventListener('keydown', behind)
    fireEvent.click(screen.getByTestId('queue-pill'))
    fireEvent.keyDown(document.body, { key: 'Escape' })
    window.removeEventListener('keydown', behind)
    expect(behind).not.toHaveBeenCalled()
  })
})

// A keystroke gets its menu on the next frame; a click keeps the pop.
describe('QueuePill menu entrance', () => {
  it('opens without the pop when a key opened it', () => {
    setup()
    fireEvent.keyDown(window, { key: 'Enter' })
    fireEvent.click(screen.getByTestId('queue-pill'))
    expect(screen.getByTestId('queue-menu')).toHaveAttribute('data-bare', 'true')
  })

  it('keeps the pop when a click opened it', () => {
    setup()
    fireEvent.pointerDown(window)
    fireEvent.click(screen.getByTestId('queue-pill'))
    expect(screen.getByTestId('queue-menu')).toHaveAttribute('data-bare', 'false')
  })
})
