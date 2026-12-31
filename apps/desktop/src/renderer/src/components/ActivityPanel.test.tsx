// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type React from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { formatFixed } from '../lib/numberFormat'
import type { PanelGeometry } from '../lib/panelGeometry'
import { ActivityPanel } from './ActivityPanel'
import { ModalShell } from './ModalShell'

// jsdom implements neither PointerEvent nor pointer capture. Aliasing PointerEvent to
// MouseEvent lets fireEvent carry clientX/clientY (MouseEvent fields) into the handlers —
// same trick as the Waveform tests.
beforeAll(() => {
  ;(window as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent = window.MouseEvent
})

afterEach(cleanup)

function renderPanel(geometry: PanelGeometry, onGeometryChange = vi.fn()) {
  render(
    <ActivityPanel
      rows={[]}
      onClear={vi.fn()}
      onClose={vi.fn()}
      onCopy={vi.fn()}
      geometry={geometry}
      onGeometryChange={onGeometryChange}
    />,
  )
  return onGeometryChange
}

describe('ActivityPanel geometry persistence', () => {
  // The card used to reset to its default corner every open; reopening must restore
  // where the user parked and sized it last time.
  // The stored height is the most the card grows to: a feed of two steps reserved the whole
  // parked height as an empty block under them, a box with nothing in it.
  it('opens at the given position and width, its height up to the stored one', () => {
    renderPanel({ pos: { x: 111, y: 222 }, size: { width: 333, height: 444 } })
    const panel = screen.getByTestId('activity-panel')
    expect(panel).toHaveStyle({ left: '111px', top: '222px', width: '333px', maxHeight: '444px' })
    expect(panel.style.height).toBe('')
  })

  // A card shorter than its stored height starts the resize from what the eye sees, so the
  // grip answers at once instead of first walking through height nobody can see.
  it('resizes from the height on screen when the content is shorter than the stored one', () => {
    const onGeometryChange = renderPanel({
      pos: { x: 0, y: 0 },
      size: { width: 320, height: 600 },
    })
    const panel = screen.getByTestId('activity-panel')
    vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue({ height: 200 } as DOMRect)
    const grip = screen.getByTestId('activity-resize')
    grip.setPointerCapture = vi.fn()
    grip.releasePointerCapture = vi.fn()
    fireEvent.pointerDown(grip, { clientX: 0, clientY: 0, pointerId: 1 })
    fireEvent.pointerMove(grip, { clientX: 0, clientY: 20, pointerId: 1 })
    fireEvent.pointerUp(grip, { pointerId: 1 })
    expect(onGeometryChange).toHaveBeenCalledExactlyOnceWith({
      pos: { x: 0, y: 0 },
      size: { width: 320, height: 220 },
    })
  })

  // Widening a short card used to save the height on screen as the new maximum, so a long
  // batch later stopped at that short card instead of the height the user had parked.
  it('keeps the stored height when the grip only widens the card', () => {
    const onGeometryChange = renderPanel({ pos: { x: 0, y: 0 }, size: { width: 320, height: 600 } })
    const panel = screen.getByTestId('activity-panel')
    vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue({ height: 200 } as DOMRect)
    const grip = screen.getByTestId('activity-resize')
    grip.setPointerCapture = vi.fn()
    grip.releasePointerCapture = vi.fn()
    fireEvent.pointerDown(grip, { clientX: 0, clientY: 0, pointerId: 1 })
    fireEvent.pointerMove(grip, { clientX: 40, clientY: 0, pointerId: 1 })
    fireEvent.pointerUp(grip, { pointerId: 1 })
    expect(onGeometryChange).toHaveBeenCalledExactlyOnceWith({
      pos: { x: 0, y: 0 },
      size: { width: 360, height: 600 },
    })
  })

  // A card that fits its rows stays short under a maximum, so a drag down moved the stored
  // value and nothing on screen: while the grip is held the card takes that height for real.
  it('follows the grip on screen while it drags a short card taller', () => {
    renderPanel({ pos: { x: 0, y: 0 }, size: { width: 320, height: 600 } })
    const panel = screen.getByTestId('activity-panel')
    vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue({ height: 200 } as DOMRect)
    const grip = screen.getByTestId('activity-resize')
    grip.setPointerCapture = vi.fn()
    grip.releasePointerCapture = vi.fn()
    fireEvent.pointerDown(grip, { clientX: 0, clientY: 0, pointerId: 1 })
    fireEvent.pointerMove(grip, { clientX: 0, clientY: 50, pointerId: 1 })
    expect(panel.style.height).toBe('250px')
    fireEvent.pointerUp(grip, { pointerId: 1 })
    expect(panel.style.height).toBe('')
  })

  // The geometry is reported when a drag ends — reporting per pointer-move tick would
  // write the settings file for every pixel, and a mid-drag value is never what the
  // user chose.
  it('reports the new geometry only when the drag ends', () => {
    const onGeometryChange = renderPanel({
      pos: { x: 24, y: 80 },
      size: { width: 320, height: 360 },
    })
    const handle = screen.getByTestId('activity-panel-handle')
    handle.setPointerCapture = vi.fn()
    handle.releasePointerCapture = vi.fn()
    fireEvent.pointerDown(handle, { clientX: 30, clientY: 90, pointerId: 1 })
    fireEvent.pointerMove(handle, { clientX: 130, clientY: 190, pointerId: 1 })
    expect(onGeometryChange).not.toHaveBeenCalled()
    fireEvent.pointerUp(handle, { pointerId: 1 })
    expect(onGeometryChange).toHaveBeenCalledExactlyOnceWith({
      pos: { x: 124, y: 180 },
      size: { width: 320, height: 360 },
    })
  })
})

function startDrag(onGeometryChange = vi.fn()) {
  renderPanel({ pos: { x: 24, y: 80 }, size: { width: 320, height: 360 } }, onGeometryChange)
  const handle = screen.getByTestId('activity-panel-handle')
  handle.setPointerCapture = vi.fn()
  handle.releasePointerCapture = vi.fn()
  fireEvent.pointerDown(handle, { clientX: 30, clientY: 90, pointerId: 1 })
  return { handle, panel: screen.getByTestId('activity-panel') }
}

// The position is only read when the card opens, so narrowing the window under an open card
// left its close button and half of every step past the edge.
describe('ActivityPanel when the window shrinks under it', () => {
  const { innerWidth, innerHeight } = window
  afterEach(() => {
    window.innerWidth = innerWidth
    window.innerHeight = innerHeight
  })

  it('moves back inside the window, and returns to where the user parked it once it fits again', () => {
    window.innerWidth = 1440
    window.innerHeight = 900
    const onGeometryChange = renderPanel({
      pos: { x: 900, y: 500 },
      size: { width: 440, height: 360 },
    })
    const panel = screen.getByTestId('activity-panel')
    vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue({ height: 300 } as DOMRect)
    window.innerWidth = 1080
    window.innerHeight = 620
    fireEvent(window, new Event('resize'))
    expect(panel).toHaveStyle({ left: '632px', top: '312px' })
    window.innerWidth = 1440
    window.innerHeight = 900
    fireEvent(window, new Event('resize'))
    expect(panel).toHaveStyle({ left: '900px', top: '500px' })
    expect(onGeometryChange).not.toHaveBeenCalled()
  })

  it('keeps the parked spot when the grip resizes a card the window has pushed in', () => {
    window.innerWidth = 1440
    window.innerHeight = 900
    const onGeometryChange = renderPanel({
      pos: { x: 900, y: 80 },
      size: { width: 440, height: 360 },
    })
    window.innerWidth = 1080
    fireEvent(window, new Event('resize'))
    const grip = screen.getByTestId('activity-resize')
    grip.setPointerCapture = vi.fn()
    grip.releasePointerCapture = vi.fn()
    fireEvent.pointerDown(grip, { clientX: 0, clientY: 0, pointerId: 1 })
    fireEvent.pointerMove(grip, { clientX: -40, clientY: 0, pointerId: 1 })
    fireEvent.pointerUp(grip, { clientX: -40, clientY: 0, pointerId: 1 })
    expect(onGeometryChange).toHaveBeenCalledWith({
      pos: { x: 900, y: 80 },
      size: { width: 400, height: 360 },
    })
  })

  it('stays where it is while it still fits', () => {
    window.innerWidth = 1080
    window.innerHeight = 620
    renderPanel({ pos: { x: 100, y: 90 }, size: { width: 440, height: 360 } })
    fireEvent(window, new Event('resize'))
    expect(screen.getByTestId('activity-panel')).toHaveStyle({ left: '100px', top: '90px' })
  })
})

describe('ActivityPanel drag without a render per move', () => {
  it('follows the pointer through its transform without re-rendering left and top mid-drag', () => {
    const { handle, panel } = startDrag()
    fireEvent.pointerMove(handle, { clientX: 130, clientY: 190, pointerId: 1 })
    expect(panel).toHaveStyle({ left: '24px', top: '80px' })
    expect(panel.style.transform).toBe('translate(100px, 100px)')
  })

  it('resists at a fifth of the overshoot past the left edge instead of stopping dead', () => {
    const { handle, panel } = startDrag()
    fireEvent.pointerMove(handle, { clientX: -94, clientY: 90, pointerId: 1 })
    expect(panel.style.transform).toBe('translate(-44px, 0px)')
  })

  it('persists the clamped position, not the elastic overshoot, when released past the edge', () => {
    const onGeometryChange = vi.fn()
    const { handle } = startDrag(onGeometryChange)
    fireEvent.pointerMove(handle, { clientX: -94, clientY: 90, pointerId: 1 })
    fireEvent.pointerUp(handle, { pointerId: 1 })
    expect(onGeometryChange).toHaveBeenCalledExactlyOnceWith({
      pos: { x: 0, y: 80 },
      size: { width: 320, height: 360 },
    })
  })

  it('commits left and top and leaves no residual transform on release', () => {
    const { handle, panel } = startDrag()
    fireEvent.pointerMove(handle, { clientX: 130, clientY: 190, pointerId: 1 })
    fireEvent.pointerUp(handle, { pointerId: 1 })
    expect(panel).toHaveStyle({ left: '124px', top: '180px' })
    expect(panel.style.transform).toBe('')
  })
})

describe('ActivityPanel spring back after an edge release', () => {
  const frames = new Map<number, FrameRequestCallback>()
  let nextFrame = 0
  const flushFrames = () => {
    for (const [id, run] of frames) {
      frames.delete(id)
      run(0)
    }
  }
  afterEach(() => {
    frames.clear()
    vi.unstubAllGlobals()
  })
  const stubFrames = () => {
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => {
      nextFrame += 1
      frames.set(nextFrame, run)
      return nextFrame
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  }

  it('keeps a drag grabbed within a frame of the release free of the spring transition, so it still tracks the pointer one to one', () => {
    stubFrames()
    const { handle, panel } = startDrag()
    fireEvent.pointerMove(handle, { clientX: -94, clientY: 90, pointerId: 1 })
    fireEvent.pointerUp(handle, { pointerId: 1 })
    fireEvent.pointerDown(handle, { clientX: 30, clientY: 90, pointerId: 1 })
    flushFrames()
    expect(panel.style.transition).toBe('')
  })

  it('drops the pending spring when the panel closes right after the release', () => {
    stubFrames()
    const { handle } = startDrag()
    fireEvent.pointerMove(handle, { clientX: -94, clientY: 90, pointerId: 1 })
    fireEvent.pointerUp(handle, { pointerId: 1 })
    expect(frames.size).toBe(1)
    cleanup()
    expect(frames.size).toBe(0)
  })
})

describe('ActivityPanel visited from a count', () => {
  const run = {
    id: 'run',
    kind: 'batch' as const,
    status: 'error' as const,
    label: '1 failed',
    children: [
      { id: 'run-0', kind: 'batch' as const, status: 'error' as const, label: 'Rain', detail: 'x' },
    ],
  }
  const panel = (visited: { id: string; count: number } | null) => (
    <ActivityPanel
      rows={[{ id: 'a', kind: 'discogs', status: 'done', label: 'A' }, run]}
      onClear={vi.fn()}
      onClose={vi.fn()}
      onCopy={vi.fn()}
      visited={visited}
      geometry={{ pos: { x: 0, y: 0 }, size: { width: 320, height: 360 } }}
      onGeometryChange={vi.fn()}
    />
  )
  const runRow = () => screen.getAllByTestId('activity-row')[1]

  it('opens the row unfolded and scrolled to, and again on a new visit', () => {
    const offset = vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.contains(screen.queryAllByTestId('activity-row')[1] ?? null) &&
        this.tagName === 'LI'
        ? 500
        : 40
    })
    const { rerender } = render(panel(null))
    expect(screen.queryByTestId('activity-left-out')).toBeNull()
    rerender(panel({ id: 'run', count: 1 }))
    expect(screen.getByTestId('activity-left-out')).toHaveTextContent('Rain')
    expect(screen.getByTestId('activity-list').scrollTop).toBe(460)
    fireEvent.click(runRow())
    expect(runRow()).toHaveAttribute('aria-expanded', 'false')
    rerender(panel({ id: 'run', count: 2 }))
    expect(runRow()).toHaveAttribute('aria-expanded', 'true')
    offset.mockRestore()
  })
})

describe('ActivityPanel copy', () => {
  // The feed's whole trail — verdicts, per-step timings, the technical details folded
  // behind each row — pastes as plain text, so sharing it in a bug report or a chat
  // doesn't mean a screenshot that flattens exactly those details.
  it('hands the serialized feed to onCopy when the copy button is pressed', () => {
    const onCopy = vi.fn()
    render(
      <ActivityPanel
        rows={[
          {
            id: 'a',
            kind: 'discogs',
            status: 'done',
            label: 'Loading Discogs release #72490',
            ms: 2138,
          },
          { id: 'b', kind: 'match', status: 'done', label: 'No match: Airplay Edit', ms: 10980 },
        ]}
        onClear={vi.fn()}
        onClose={vi.fn()}
        onCopy={onCopy}
        geometry={{ pos: { x: 0, y: 0 }, size: { width: 320, height: 360 } }}
        onGeometryChange={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByTestId('activity-copy'))
    expect(onCopy).toHaveBeenCalledExactlyOnceWith(
      '[ok] Loading Discogs release #72490 — 2138 ms\n[ok] No match: Airplay Edit — 10980 ms',
    )
  })

  it('turns the icon of the copy button into a check for a second and a half', () => {
    vi.useFakeTimers()
    try {
      render(
        <ActivityPanel
          rows={[{ id: 'a', kind: 'match', status: 'done', label: 'No match', ms: 10 }]}
          onClear={vi.fn()}
          onClose={vi.fn()}
          onCopy={vi.fn()}
          geometry={{ pos: { x: 0, y: 0 }, size: { width: 320, height: 360 } }}
          onGeometryChange={vi.fn()}
        />,
      )
      expect(screen.queryByTestId('activity-copied')).toBeNull()
      fireEvent.click(screen.getByTestId('activity-copy'))
      expect(screen.getByTestId('activity-copied')).toBeInTheDocument()
      act(() => vi.advanceTimersByTime(1499))
      expect(screen.getByTestId('activity-copied')).toBeInTheDocument()
      act(() => vi.advanceTimersByTime(1))
      expect(screen.queryByTestId('activity-copied')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  // An empty feed has nothing to share; a disabled button says so instead of copying
  // an empty string that would paste as nothing and read as a broken button.
  it('disables the copy button while the feed is empty', () => {
    renderPanel({ pos: { x: 0, y: 0 }, size: { width: 320, height: 360 } })
    expect(screen.getByTestId('activity-copy')).toBeDisabled()
  })
})

describe('ActivityPanel timer alignment', () => {
  // Timers form a right-aligned column the eye scans down. A row without a detail
  // (no chevron) or without a release link (no open-in-browser button) used to let
  // its timer slide right into the freed space, so the column jittered row by row.
  // Every row must reserve those slots whether or not it fills them.
  it('keeps the timer column identical across expandable, linked and plain rows', () => {
    render(
      <ActivityPanel
        rows={[
          {
            id: 'expandable',
            kind: 'discogs',
            status: 'done',
            label: 'Searching Discogs',
            detail: 'GET /database/search',
            ms: 4660,
          },
          {
            id: 'linked',
            kind: 'discogs',
            status: 'done',
            label: 'Loading Discogs release #301797',
            url: 'https://www.discogs.com/release/301797',
            ms: 4382,
          },
          { id: 'plain', kind: 'match', status: 'done', label: 'No match', ms: 20 },
        ]}
        onClear={vi.fn()}
        onClose={vi.fn()}
        onCopy={vi.fn()}
        geometry={{ pos: { x: 0, y: 0 }, size: { width: 320, height: 360 } }}
        onGeometryChange={vi.fn()}
      />,
    )
    expect(screen.getAllByTestId('activity-chevron-slot')).toHaveLength(3)
    expect(screen.getAllByTestId('activity-url-slot')).toHaveLength(3)
  })
})

// A step's time is for the DJ, who reads seconds: «2138 ms» was a figure from the log.
describe('ActivityPanel step times', () => {
  it('shows how long each step took in seconds with one decimal, never in ms', () => {
    render(
      <ActivityPanel
        rows={[
          {
            id: 'g',
            kind: 'analyze',
            status: 'done',
            label: 'Analysing',
            ms: 2138,
            children: [{ id: 'c', kind: 'analyze', status: 'done', label: 'Loudness', ms: 420 }],
          },
        ]}
        onClear={vi.fn()}
        onClose={vi.fn()}
        onCopy={vi.fn()}
        geometry={{ pos: { x: 0, y: 0 }, size: { width: 320, height: 360 } }}
        onGeometryChange={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByTestId('activity-row'))
    const panel = screen.getByTestId('activity-panel')
    const seconds = (n: number) =>
      i18n.t('activity.elapsedSeconds', { seconds: formatFixed(n, 1, i18n.language) })
    expect(screen.getByTestId('activity-row')).toHaveTextContent(seconds(2.1))
    expect(screen.getByTestId('activity-child')).toHaveTextContent(seconds(0.4))
    expect(panel.textContent).not.toMatch(/\bms\b/)
  })
})

describe('ActivityPanel resize grip', () => {
  // The card ends at its last row, so the corner grip sat over that row's open-link button
  // and a click on it started a resize instead of opening the page.
  it('keeps the last row clear of the corner grip', () => {
    render(
      <ActivityPanel
        rows={[{ id: 'r', kind: 'discogs', status: 'done', label: 'Discogs', ms: 300 }]}
        onClear={vi.fn()}
        onClose={vi.fn()}
        onCopy={vi.fn()}
        geometry={{ pos: { x: 0, y: 0 }, size: { width: 320, height: 360 } }}
        onGeometryChange={vi.fn()}
      />,
    )
    expect(screen.getByTestId('activity-list')).toHaveClass('pb-4')
  })
})

describe('ActivityPanel instant steps', () => {
  // A step that took a few ms read «0,0 s», a figure that says nothing: it shows no time.
  it('shows no time for a step that rounds to 0.0 s', () => {
    render(
      <ActivityPanel
        rows={[{ id: 'i', kind: 'import', status: 'done', label: 'Importing', ms: 30 }]}
        onClear={vi.fn()}
        onClose={vi.fn()}
        onCopy={vi.fn()}
        geometry={{ pos: { x: 0, y: 0 }, size: { width: 320, height: 360 } }}
        onGeometryChange={vi.fn()}
      />,
    )
    const zero = i18n.t('activity.elapsedSeconds', { seconds: formatFixed(0, 1, i18n.language) })
    expect(screen.getByTestId('activity-row')).not.toHaveTextContent(zero)
  })
})

describe('ActivityPanel accessibility', () => {
  function renderRows(rows: React.ComponentProps<typeof ActivityPanel>['rows']): void {
    render(
      <ActivityPanel
        rows={rows}
        onClear={vi.fn()}
        onClose={vi.fn()}
        onCopy={vi.fn()}
        geometry={{ pos: { x: 0, y: 0 }, size: { width: 320, height: 360 } }}
        onGeometryChange={vi.fn()}
      />,
    )
  }

  // The floating card is a landmark a screen reader user should be able to jump to and
  // recognise, not an anonymous div at the end of the page.
  it('is a named region', () => {
    renderRows([])
    expect(screen.getByRole('region', { name: i18n.t('activity.title') })).toBe(
      screen.getByTestId('activity-panel'),
    )
  })

  // The spinner, check and alert were aria-hidden glyphs with no words: whether a step
  // was still running, done or failed was visible only as an icon.
  it('speaks each step as running, done or failed', () => {
    renderRows([
      { id: 'a', kind: 'discogs', status: 'running', label: 'Searching Discogs' },
      { id: 'b', kind: 'discogs', status: 'done', label: 'Loading release' },
      { id: 'c', kind: 'cover', status: 'error', label: 'Downloading cover' },
    ])
    const rows = screen.getAllByTestId('activity-row')
    expect(rows[0]).toHaveAccessibleName(new RegExp(i18n.t('activity.statusRunning')))
    expect(rows[1]).toHaveAccessibleName(new RegExp(i18n.t('activity.statusDone')))
    expect(rows[2]).toHaveAccessibleName(new RegExp(i18n.t('activity.statusError')))
  })

  // Most of the feed finishes fine, so a tick on every row was noise around the few that
  // matter: a finished step shows no mark, leaving the failure as the one the eye finds. Its
  // slot stays, so the labels of finished and failed rows line up.
  it('shows no mark on a finished step and keeps the red one on a failure, in the same slot', () => {
    renderRows([
      { id: 'b', kind: 'discogs', status: 'done', label: 'Loading release' },
      { id: 'c', kind: 'cover', status: 'error', label: 'Downloading cover' },
    ])
    const [done, failed] = screen.getAllByTestId('activity-row')
    expect(within(done).queryByTestId('activity-status-icon')).toBeNull()
    expect(within(done).getByTestId('activity-status-slot')).toBeInTheDocument()
    expect(within(failed).getByTestId('activity-status-icon')).toHaveAttribute(
      'data-tone',
      'danger',
    )
  })

  it('speaks a step that ended with a warning', () => {
    renderRows([{ id: 'a', kind: 'applemusic', status: 'warn', label: 'Funk Freak' }])
    expect(screen.getByTestId('activity-row')).toHaveAccessibleName(
      new RegExp(i18n.t('activity.statusWarn')),
    )
  })

  // A batch is reported from the renderer with a key, so its row follows the language like
  // every other row instead of freezing the words it was made with.
  it('writes a batch row from its key and count', () => {
    renderRows([
      {
        id: 'b',
        kind: 'batch',
        status: 'done',
        labelKey: 'activity.cuesSaved',
        labelParams: { count: 3 },
      },
    ])
    expect(screen.getByTestId('activity-row')).toHaveTextContent('Cues saved in 3 tracks')
  })

  // The rows fold their steps and details away; without aria-expanded nothing said a
  // row could open or whether it already had.
  it('marks the expandable rows as collapsed or expanded', () => {
    renderRows([
      {
        id: 'g',
        kind: 'discogs',
        status: 'done',
        label: 'Searching Discogs',
        children: [{ id: 'g1', kind: 'discogs', status: 'done', label: 'Page 1', detail: 'GET' }],
      },
      { id: 'p', kind: 'match', status: 'done', label: 'No match' },
    ])
    const [group, plain] = screen.getAllByTestId('activity-row')
    expect(group).toHaveAttribute('aria-expanded', 'false')
    expect(plain).not.toHaveAttribute('aria-expanded')
    fireEvent.click(group)
    expect(group).toHaveAttribute('aria-expanded', 'true')
    const child = screen.getByTestId('activity-child')
    expect(child).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(child)
    expect(child).toHaveAttribute('aria-expanded', 'true')
  })

  it('shows a failure stamped by main as its translated sentence', () => {
    renderRows([
      {
        id: 'r',
        kind: 'applemusic',
        status: 'error',
        label: 'Funk Freak',
        detailKey: 'activity.reviewFixFileFailed',
        detailParams: { error: 'SURCO_ERR:noBackup: /m/Funk Freak.mp3' },
      },
    ])
    fireEvent.click(screen.getByTestId('activity-row'))
    const detail = screen.getByTestId('activity-row-detail')
    expect(detail).toHaveTextContent(i18n.t('errors.noBackup'))
    expect(detail).not.toHaveTextContent('SURCO_ERR')
  })

  it('opens a detail inside the animated body, so it grows into place instead of shoving the rows below', () => {
    renderRows([
      { id: 'p', kind: 'match', status: 'done', label: 'Plain', detail: 'GET /x' },
      {
        id: 'g',
        kind: 'discogs',
        status: 'done',
        label: 'Searching Discogs',
        children: [{ id: 'g1', kind: 'discogs', status: 'done', label: 'Page 1', detail: 'GET' }],
      },
    ])
    const [plain, group] = screen.getAllByTestId('activity-row')
    fireEvent.click(plain)
    expect(
      screen.getByTestId('activity-row-detail').closest('[data-testid="section-body"]'),
    ).not.toBeNull()
    fireEvent.click(group)
    const child = screen.getByTestId('activity-child')
    expect(child.closest('[data-testid="section-body"]')).not.toBeNull()
    fireEvent.click(child)
    const ownBody = screen
      .getByTestId('activity-child-detail')
      .closest('[data-testid="section-body"]')
    expect(ownBody).not.toBeNull()
    expect(child.parentElement?.contains(ownBody)).toBe(true)
  })
})

// Opening Settings with the panel up left it floating sharp over the blurred backdrop, on
// top of the dialog it couldn't even be clicked through (the modal makes it inert). It is a
// tool window like the macOS ones: a modal covers it, while menus and toasts still open
// over it.
describe('ActivityPanel stacking', () => {
  const layer = (el: Element): number => Number((el as HTMLElement).style.zIndex)

  it('sits under a modal and its backdrop', () => {
    render(
      <ModalShell onClose={vi.fn()} backdropTestId="shell-backdrop" className="w-80">
        <p>dialog</p>
      </ModalShell>,
    )
    const overlay = screen.getByTestId('shell-backdrop').parentElement as Element
    renderPanel({ pos: { x: 0, y: 0 }, size: { width: 300, height: 300 } })
    expect(layer(screen.getByTestId('activity-panel'))).toBeLessThan(layer(overlay))
  })
})

// Opened with its shortcut, the card is the keystroke's answer on the next frame; opened
// with the pointer it keeps its pop.
describe('ActivityPanel entrance', () => {
  const geometry = { pos: { x: 10, y: 10 }, size: { width: 400, height: 300 } }

  it('opens without the pop when a key opened it', () => {
    fireEvent.keyDown(window, { key: 'a' })
    renderPanel(geometry)
    expect(screen.getByTestId('activity-panel')).toHaveAttribute('data-bare', 'true')
  })

  it('keeps the pop when a click opened it', () => {
    fireEvent.pointerDown(window)
    renderPanel(geometry)
    expect(screen.getByTestId('activity-panel')).toHaveAttribute('data-bare', 'false')
  })
})
