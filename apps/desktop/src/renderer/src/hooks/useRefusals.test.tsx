// @vitest-environment jsdom
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { DjProgram } from '../../../shared/djProgram'
import type { RekordboxEditResult } from '../../../shared/types'
import i18n from '../i18n'
import { createActionLineStore, type LineText, wholeText } from '../lib/actionLine'
import { onAppliesLater } from '../lib/appliesLater'
import { tellEdit } from '../lib/editRefused'
import { useRefusals } from './useRefusals'

const read = (text: LineText): string =>
  typeof text === 'string' ? text : i18n.t(text.key, text.values)

function mount() {
  const told = vi.fn()
  const line = createActionLineStore(told)
  renderHook(() => useRefusals(line))
  return { told, said: () => line.getState().failures.map((f) => wholeText(f, read)) }
}

const refused = (reason: Extract<RekordboxEditResult, { reason: unknown }>['reason']) =>
  ({ applied: false, reason }) as const

describe('useRefusals', () => {
  it.each([
    [
      'unreadable',
      'rekordbox',
      "Changes not saved to rekordbox · Surco can't change its library right now",
    ],
    ['backup-failed', 'engine', "Changes not saved to Engine DJ · Surco couldn't back it up first"],
    ['write-failed', 'traktor', 'Changes not saved to Traktor · Its library is as it was'],
    ['read-only', 'serato', 'Changes not saved to Serato · Its library is read-only'],
    ['stale', 'virtualdj', 'Changes not saved to VirtualDJ · The list changed there. Try again'],
    ['no-separator', 'rekordbox', 'Changes not saved to rekordbox · No separator to copy'],
    ['bad-name', 'rekordbox', 'Changes not saved to rekordbox · Name empty or repeated'],
    ['bad-name', 'engine', 'Changes not saved to Engine DJ · Name empty or repeated in its folder'],
    ['bad-name', 'serato', 'Changes not saved to Serato · Name empty, repeated or with / or %%'],
    [
      'bad-name',
      'virtualdj',
      'Changes not saved to VirtualDJ · Name empty, repeated or with / or :',
    ],
  ] as const)(
    'keeps in the line that a change was refused as %s by %s, and why',
    (reason, program, text) => {
      const { said, told } = mount()
      tellEdit(program, refused(reason))
      expect(said()).toEqual([text])
      expect(told).toHaveBeenCalledOnce()
    },
  )

  // The writer answers 'unreadable' both for a collection it cannot open and for one whose layout
  // cannot take a new node, which it read fine.
  it('never says that an unreadable collection could not be read', () => {
    const { said } = mount()
    tellEdit('rekordbox', refused('unreadable'))
    expect(said()[0]).not.toMatch(/read/i)
  })

  // The change waits in the pill of the queue: in red it would read as lost.
  it.each(['cancelled', 'rekordbox-running'] as const)(
    'only tells that the change waits when it is refused as %s',
    (reason) => {
      const { said } = mount()
      const later = vi.fn<(program: DjProgram) => void>()
      const stop = onAppliesLater(later)
      tellEdit('traktor', refused(reason))
      stop()
      expect(later).toHaveBeenCalledExactlyOnceWith('traktor')
      expect(said()).toEqual([])
    },
  )

  // An add that found nothing to add says so itself, and one told in the notice of the queue has
  // its words there: twice, one change would read as two.
  it.each([refused('nothing-to-add'), { ...refused('write-failed'), told: true as const }])(
    'leaves to whoever tells it already %o',
    (result) => {
      const { said, told } = mount()
      tellEdit('rekordbox', result)
      expect(said()).toEqual([])
      expect(told).not.toHaveBeenCalled()
    },
  )

  // Both lines read the same, and the DJ could not tell which of the two lists to open.
  it('names each list when two are refused for the same reason', () => {
    const { said } = mount()
    tellEdit('rekordbox', refused('stale'), 'house', 'House')
    tellEdit('rekordbox', refused('stale'), 'techno', 'Techno')
    expect(said()).toEqual([
      'House not saved to rekordbox · The list changed there. Try again',
      'Techno not saved to rekordbox · The list changed there. Try again',
    ])
  })

  // Every other change is turned down too, and with a name it would read as being of that list.
  it('names no list when it is the whole library that takes no change', () => {
    const { said } = mount()
    tellEdit('rekordbox', refused('read-only'), 'house', 'House')
    expect(said()).toEqual(['Changes not saved to rekordbox · Its library is read-only'])
  })

  // That the program takes a change says its library can be written, and nothing of a name it did
  // not take or of a list that changed there.
  it('lets go of what was wrong with the whole library once the program takes any change', () => {
    const { said } = mount()
    for (const reason of ['unreadable', 'backup-failed', 'write-failed', 'read-only'] as const)
      tellEdit('rekordbox', refused(reason), 'house')
    tellEdit('serato', refused('read-only'), 'house')
    tellEdit('rekordbox', { applied: true }, 'techno')
    expect(said()).toEqual(['Changes not saved to Serato · Its library is read-only'])
  })

  it.each(['bad-name', 'stale', 'no-separator'] as const)(
    'keeps that a list was refused as %s until an edit of that list goes in',
    (reason) => {
      const { said } = mount()
      tellEdit('rekordbox', refused(reason), 'house')
      tellEdit('rekordbox', { applied: true }, 'techno')
      tellEdit('rekordbox', { applied: true })
      expect(said()).toHaveLength(1)
      tellEdit('rekordbox', { applied: true }, 'house')
      expect(said()).toEqual([])
    },
  )
})
