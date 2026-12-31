import type { RefObject } from 'react'
import { focusHeld } from '../lib/focusHold'
import { focusWhenMounted } from '../lib/focusWhenMounted'
import { jumpIndex, moveIndex, pageSize } from '../lib/keymap'
import { scrollBehavior } from '../lib/motion'
import { trackIdOfKey } from '../lib/playlistView'
import { pageScrollTop } from '../lib/scroll'
import type { Selection } from '../lib/selection'
import { sectionMaximized } from './useEditorSections'
import { useStableCallback } from './useStableCallback'

// A row's height plus the gap the list leaves under it, read off the list so a change to its
// gap can't leave paging behind (a long, windowed list pads each row by the same 2 px).
// "normal" (no gap) reads as NaN, hence the 0.
function rowStepOf(row: HTMLElement): number {
  const list = row.closest('[role="listbox"]')
  const gap = list ? Number.parseFloat(getComputedStyle(list).rowGap) || 0 : 0
  return row.getBoundingClientRect().height + gap
}

interface Params {
  // The rows on screen, in order and by row key (after the quality filter and search), which
  // the keyboard steps through: a track a playlist holds twice is two of them.
  visibleKeys: readonly string[]
  // The selection, by row key (a track's id for its first copy).
  selectedId: string | null
  selectedIds: ReadonlySet<string>
  // Whether the list shows every row of a selected track selected (Matching, where a removal
  // goes by track) and not each row by its own key. Asked at the key press.
  selectsByTrack?: () => boolean
  setSelection: (selection: Selection) => void
  continuousPlayback: boolean
  closePlayer: () => void
  // Starts the playing track over. The player follows the track selected, so it starts
  // nothing when the row that plays next is another copy of the track that just ended.
  replay: () => void
  // Row buttons by row key (a track's id for its first copy), the scroll pane, and the sticky
  // filter header — measured to page the list ourselves rather than let the browser nudge a
  // row flush to the margin.
  rowEls: RefObject<Map<string, HTMLButtonElement>>
  listScrollRef: RefObject<HTMLDivElement | null>
  qualityFilterRef: RefObject<HTMLDivElement | null>
  revealRowRef?: RefObject<((id: string) => void) | null>
}

interface ListNavigation {
  moveSelection: (delta: number) => void
  // Home/End — jump to the first or last visible row.
  jumpSelection: (to: 'first' | 'last') => void
  // PageUp/PageDown — step by a viewport's worth of rows.
  pageSelection: (dir: -1 | 1) => void
  // Jump straight to a track by id (the command palette), selecting it and paging it
  // into view. No-op if the id isn't in the current visible list.
  revealSelection: (id: string) => void
  // Scroll the already-selected row back into view without changing the selection or
  // needing a travel direction — the "scroll to selected" button, usable when the row
  // has been scrolled far off-screen.
  scrollToSelected: () => void
  // The same reveal with no smooth scroll, for when the rows themselves are changing height.
  revealSelectedNow: () => void
  onTrackEnded: () => void
}

// The floating player covers the list's foot, card and fade, and the list reserves that strip
// as its own bottom padding, which tracks the card's real height. A fixed guess fell short once
// the card grew, and a row stepped to landed half under the fade.
function playerReserve(container: HTMLElement): number {
  return Number.parseFloat(getComputedStyle(container).paddingBottom) || 0
}

// Keyboard/continuous-playback navigation over the visible list: move the selection by a
// step, follow it with DOM focus, and page the scroll pane to keep the row in view.
export function useListNavigation({
  visibleKeys,
  selectedId,
  selectedIds,
  selectsByTrack,
  setSelection,
  continuousPlayback,
  closePlayer,
  replay,
  rowEls,
  listScrollRef,
  qualityFilterRef,
  revealRowRef,
}: Params): ListNavigation {
  // Select the row at `next`, follow it with DOM focus, and page the scroll pane to keep
  // it in view. `delta` is the travel direction (sign) so paging lands the row at
  // the right edge. Shared by step (arrows/j-k), jump (Home/End) and page (PageUp/Down).
  function selectIndex(next: number, delta: number, takesFocus = true): void {
    if (next === -1) return
    setSelection({ ids: [visibleKeys[next]], anchor: visibleKeys[next] })
    // Move DOM focus with the selection so the native focus ring follows the
    // keyboard instead of staying on the last clicked row, which left two rows
    // looking highlighted at once. preventScroll: we page the list ourselves below
    // rather than let the browser nudge the row flush to the margin.
    // A section that plays the track itself (the cue editor) keeps the focus through a step:
    // the DJ is still working there, and Space on the row would start the mini-player instead.
    // Behind a section at full window the DJ would not see the row the next ⌫ takes out.
    const id = visibleKeys[next]
    const held = !takesFocus || focusHeld() || sectionMaximized()
    const row = rowEls.current.get(id)
    if (!row) {
      revealRowRef?.current?.(id)
      if (!held) focusWhenMounted(rowEls.current, id)
      return
    }
    if (!held) row.focus({ preventScroll: true })
    const container = listScrollRef.current
    if (!container) return
    const cRect = container.getBoundingClientRect()
    const rRect = row.getBoundingClientRect()
    const header = qualityFilterRef.current
    const top = pageScrollTop({
      delta,
      rowTop: rRect.top - cRect.top,
      rowBottom: rRect.bottom - cRect.top,
      viewport: container.clientHeight,
      headerH: header?.offsetHeight ?? 0,
      footerH: playerReserve(container),
      rowStep: rowStepOf(row),
      scrollTop: container.scrollTop,
    })
    // A held key repeats faster than a glide can finish, so the page jumps at once.
    if (top !== null) container.scrollTo({ top, behavior: 'instant' })
  }

  // The key of the row landed on tells continuous playback whether it is another copy of
  // the track that just ended, which the selected track alone cannot say.
  function stepSelection(delta: number, takesFocus = true): string | undefined {
    // Step through the rows the user can actually see (after the quality filter and the
    // search), so arrow/j-k navigation never lands on a track hidden by the current view —
    // and so the index lines up with the rendered rows queried below.
    const focused = [...rowEls.current.entries()].find(
      ([, el]) => el === document.activeElement,
    )?.[0]
    // The focused row is where the DJ is when the list shows it selected: the end of a
    // range, or the other row of a selected track where rows are selected with their track.
    const shownSelected = (key: string): boolean =>
      selectsByTrack?.()
        ? [...selectedIds].some((id) => trackIdOfKey(id) === trackIdOfKey(key))
        : selectedIds.has(key)
    const from = focused && shownSelected(focused) ? focused : selectedId
    const current = from ? visibleKeys.indexOf(from) : -1
    const next = moveIndex(visibleKeys.length, current, delta)
    selectIndex(next, delta, takesFocus)
    return visibleKeys[next]
  }

  function moveSelection(delta: number): void {
    stepSelection(delta)
  }

  function jumpSelection(to: 'first' | 'last'): void {
    selectIndex(jumpIndex(visibleKeys.length, to), to === 'first' ? -1 : 1)
  }

  function pageSelection(dir: -1 | 1): void {
    // A page is the rows that fit in the scroll pane; measure a real row (the selected one,
    // or the first rendered) so it tracks the row height instead of a guessed constant.
    const sample =
      rowEls.current.get(selectedId ?? visibleKeys[0] ?? '') ?? rowEls.current.values().next().value
    const rowStep = sample ? rowStepOf(sample) : 0
    const viewport = listScrollRef.current?.clientHeight ?? 0
    moveSelection(dir * pageSize(viewport, rowStep))
  }

  function revealSelection(id: string): void {
    const idx = visibleKeys.indexOf(id)
    if (idx === -1) return
    // Page toward the target from wherever the selection sits, so a far jump scrolls the
    // row into view rather than leaving it off-screen behind the (now-closing) palette.
    const current = selectedId ? visibleKeys.indexOf(selectedId) : -1
    selectIndex(idx, current === -1 ? 1 : idx - current)
  }

  // Reveal the selected row unconditionally. Unlike revealSelection (which pages with a
  // travel direction), centre the row in the visible band between the sticky header and
  // the floating player, and only scroll if it isn't already in view.
  function revealSelected(behavior: ScrollBehavior): void {
    if (!selectedId) return
    const row = rowEls.current.get(selectedId)
    if (!row) {
      revealRowRef?.current?.(selectedId)
      return
    }
    const container = listScrollRef.current
    if (!container) return
    const cRect = container.getBoundingClientRect()
    const rRect = row.getBoundingClientRect()
    const headerH = qualityFilterRef.current?.offsetHeight ?? 0
    const footerH = playerReserve(container)
    const rowTop = rRect.top - cRect.top
    const rowBottom = rRect.bottom - cRect.top
    const visibleBottom = container.clientHeight - footerH
    // Already comfortably in the visible band — nothing to do.
    if (rowTop >= headerH && rowBottom <= visibleBottom) return
    const band = visibleBottom - headerH
    const top = container.scrollTop + rowTop - headerH - Math.max(0, (band - rRect.height) / 2)
    container.scrollTo({ top, behavior })
  }

  function scrollToSelected(): void {
    revealSelected(scrollBehavior())
  }

  function revealSelectedNow(): void {
    revealSelected('auto')
  }

  // When a track finishes: in continuous mode advance to the next visible row —
  // the selection-follows-playback effect plays it and stepSelection scrolls it
  // into view. Otherwise, or once the list runs out, close the player.
  function onTrackEnded(): void {
    const idx = selectedId ? visibleKeys.indexOf(selectedId) : -1
    if (continuousPlayback && idx >= 0 && idx + 1 < visibleKeys.length) {
      // Nobody pressed a key: the focus goes along the list, and stays anywhere else.
      const focused = document.activeElement
      const onList =
        focused === document.body || [...rowEls.current.values()].some((row) => row === focused)
      const landed = stepSelection(1, onList)
      // The row below is another copy of the track that just ended: the selection moves and
      // its track does not, so that effect starts nothing.
      if (landed && selectedId && trackIdOfKey(landed) === trackIdOfKey(selectedId)) replay()
    } else {
      closePlayer()
    }
  }

  return {
    moveSelection: useStableCallback(moveSelection),
    jumpSelection: useStableCallback(jumpSelection),
    pageSelection: useStableCallback(pageSelection),
    revealSelection: useStableCallback(revealSelection),
    scrollToSelected: useStableCallback(scrollToSelected),
    revealSelectedNow: useStableCallback(revealSelectedNow),
    onTrackEnded: useStableCallback(onTrackEnded),
  }
}
