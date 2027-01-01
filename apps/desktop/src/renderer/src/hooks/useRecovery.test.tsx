// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DjProgram } from '../../../shared/djProgram'
import i18n from '../i18n'
import {
  createActionLineStore,
  type FailureTold,
  type LineText,
  wholeText,
} from '../lib/actionLine'
import { announceUnknown, tellEdit } from '../lib/editRefused'
import { useRecovery } from './useRecovery'

const read = (text: LineText): string =>
  typeof text === 'string' ? text : i18n.t(text.key, text.values)

afterEach(() => {
  cleanup()
  document.body.replaceChildren()
})

function mount() {
  const kept = vi.fn<(failure: FailureTold) => void>()
  const line = createActionLineStore(kept)
  const open = vi.fn()
  const hook = renderHook(({ held }: { held: DjProgram[] }) => useRecovery(line, open, held), {
    initialProps: { held: [] as DjProgram[] },
  })
  const failures = () => line.getState().failures
  return { kept, line, open, failures, hook, said: () => failures().map((f) => wholeText(f, read)) }
}

const UNKNOWN = { applied: false, reason: 'write-unknown' } as const

describe('useRecovery', () => {
  it('opens the steps when a change could be neither saved nor undone, and leaves the way back to them', () => {
    const { open, failures, said, line } = mount()
    act(() => tellEdit('traktor', UNKNOWN))
    expect(open).toHaveBeenCalledExactlyOnceWith('traktor', 'lists')
    expect(said()).toEqual(['Changes not saved to Traktor · Its library may have changed'])
    act(() => failures()[0].action?.run())
    expect(open).toHaveBeenCalledTimes(2)
    act(() => line.close('write-unknown:traktor'))
    expect(said()).toEqual([])
  })

  // The dialog is closed in a second, and the files are put back an hour later.
  it('leaves the whole of it in Activity', () => {
    const { kept } = mount()
    act(() => announceUnknown('serato', { about: 'library' }))
    expect(kept).toHaveBeenCalledOnce()
    expect(kept.mock.calls[0][0].whole).toContain('serato-backups')
  })

  // The program closes again with the queue on hold and it answers the same each time.
  it('says one hold once, though the queue answers it again each time the program closes', () => {
    const { open, kept } = mount()
    act(() => announceUnknown('rekordbox', { about: 'library' }))
    act(() => announceUnknown('rekordbox', { about: 'library' }))
    expect(open).toHaveBeenCalledOnce()
    expect(kept).toHaveBeenCalledOnce()
  })

  it('says each edit that the hold turns down, without opening the steps again', () => {
    const { open, kept, said } = mount()
    act(() => announceUnknown('rekordbox', { about: 'library' }))
    act(() => tellEdit('rekordbox', UNKNOWN))
    expect(open).toHaveBeenCalledOnce()
    expect(kept).toHaveBeenCalledTimes(2)
    expect(said()).toHaveLength(1)
  })

  it('opens them again when the DJ tries to write it and it fails again', () => {
    const { open, kept } = mount()
    act(() => announceUnknown('rekordbox', { about: 'library' }))
    act(() => announceUnknown('rekordbox', { about: 'library', asked: true }))
    expect(open).toHaveBeenCalledTimes(2)
    expect(kept).toHaveBeenCalledTimes(2)
  })

  // The files VirtualDJ has to get back are others.
  it('goes by the lists once an edit of them is what failed', () => {
    const { failures, open, hook } = mount()
    act(() => announceUnknown('virtualdj', { about: 'library' }))
    act(() => tellEdit('virtualdj', UNKNOWN))
    act(() => failures()[0].action?.run())
    expect(open).toHaveBeenLastCalledWith('virtualdj', 'lists')
    act(() => hook.result.current('virtualdj'))
    expect(open).toHaveBeenLastCalledWith('virtualdj', 'lists')
  })

  it('opens the steps of a hold from another day, which only the pill shows', () => {
    const { open, hook } = mount()
    act(() => hook.result.current('engine'))
    expect(open).toHaveBeenCalledExactlyOnceWith('engine', 'library')
  })

  it.each([
    [
      'a field being typed in',
      () => document.body.appendChild(document.createElement('input')).focus(),
    ],
    [
      'another dialog',
      () =>
        document.body.appendChild(document.createElement('div')).setAttribute('aria-modal', 'true'),
    ],
  ])('does not open over %s, and only the line says it', (_, before) => {
    const { open, said } = mount()
    before()
    act(() => tellEdit('rekordbox', UNKNOWN))
    expect(open).not.toHaveBeenCalled()
    expect(said()).toHaveLength(1)
  })

  // The cues are saved from there, and the steps open over it like any other window.
  it('opens over a section at full window', () => {
    const { open } = mount()
    const section = document.body.appendChild(document.createElement('div'))
    section.setAttribute('aria-modal', 'true')
    section.dataset.shortcutScope = 'editor'
    act(() => tellEdit('rekordbox', UNKNOWN))
    expect(open).toHaveBeenCalledOnce()
  })

  it('takes it away once the hold is over, and the next one is told again', () => {
    const { open, said, hook } = mount()
    act(() => tellEdit('rekordbox', UNKNOWN))
    hook.rerender({ held: ['rekordbox'] })
    expect(said()).toHaveLength(1)
    hook.rerender({ held: [] })
    expect(said()).toEqual([])
    act(() => announceUnknown('rekordbox', { about: 'library' }))
    expect(open).toHaveBeenCalledTimes(2)
  })

  it('says what earlier writes put in, with what it was told of them', () => {
    const { said } = mount()
    act(() =>
      announceUnknown('rekordbox', {
        about: 'library',
        text: 'Not all saved to rekordbox',
        why: 'Done in rekordbox · 300 tracks',
      }),
    )
    expect(said()).toEqual(['Not all saved to rekordbox · Done in rekordbox · 300 tracks'])
  })
})
