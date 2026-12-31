// @vitest-environment jsdom
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { emptyMetadata } from '../../../shared/metadata'
import type { CopiedTags } from '../types'
import { useMetadataClipboard } from './useMetadataClipboard'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

function setup(copiedMeta: CopiedTags | null = null) {
  const patchTracks = vi.fn()
  const step = { undo: () => 0, onGone: () => {} }
  const recordMetaUndo = vi.fn(() => step)
  const offerUndo = vi.fn()
  const { result } = renderHook(() =>
    useMetadataClipboard({
      copiedMeta,
      setCopiedMeta: vi.fn(),
      tracksRef: { current: [] },
      selectedIds: ['a', 'b'],
      selected: null,
      filenameFormat: '{artist} - {title}',
      customFields: [],
      recordMetaUndo,
      updateTracksMeta: vi.fn(),
      patchTracks,
      setNotice: vi.fn(),
      offerUndo,
    }),
  )
  return { ...result.current, patchTracks, recordMetaUndo, offerUndo, step }
}

const copied: CopiedTags = {
  meta: { ...emptyMetadata(), title: 'Your Love' },
  coverUrl: 'https://i.discogs.com/cover.jpg',
}

describe('useMetadataClipboard cover on a selection', () => {
  // Arrow presses through a release's images arrive as many stamps; the group lets them
  // join one undo step instead of one per press.
  it('passes the step group on to the undo record', () => {
    const { onApplyCoverAll, recordMetaUndo } = setup()
    onApplyCoverAll('blob:cover', undefined, { group: 'g' })
    expect(recordMetaUndo).toHaveBeenCalledWith(['a', 'b'], { cover: true, group: 'g' })
  })

  // Removing every track's cover asks nothing, so ⌘Z must be able to bring each one back.
  it('removes the cover from every selected track as an undoable step', () => {
    const { onRemoveCoverAll, recordMetaUndo, patchTracks } = setup()
    onRemoveCoverAll()
    expect(recordMetaUndo).toHaveBeenCalledWith(['a', 'b'], { cover: true })
    expect(patchTracks).toHaveBeenCalledWith(['a', 'b'], {
      coverUrl: undefined,
      coverPath: undefined,
      coverRemoved: true,
    })
  })
})

// A cover the DJ stamps by hand is their choice, so a library copy found later must not put
// its own picture over it.
describe('useMetadataClipboard and the DJ cover choice', () => {
  it('marks a cover stamped on a whole selection as picked by hand', () => {
    const { onApplyCoverAll, patchTracks } = setup()
    onApplyCoverAll('blob:cover', '/img/c.png')
    expect(patchTracks).toHaveBeenCalledWith(['a', 'b'], {
      coverUrl: 'blob:cover',
      coverPath: '/img/c.png',
      coverPicked: true,
    })
  })

  it('marks a pasted cover as picked by hand', () => {
    const { onPasteMeta, onPasteMetaAll, patchTracks } = setup(copied)
    onPasteMeta({ id: 'a' } as never)
    onPasteMetaAll(['a', 'b'])
    expect(patchTracks).toHaveBeenNthCalledWith(
      1,
      ['a'],
      expect.objectContaining({ coverPicked: true }),
    )
    expect(patchTracks).toHaveBeenNthCalledWith(
      2,
      ['a', 'b'],
      expect.objectContaining({ coverPicked: true }),
    )
  })
})

// Pasting was the one edit of many tags that said so with no way back beside it.
describe('useMetadataClipboard and its Undo', () => {
  it('offers to undo the paste on one track and on a selection, with how many it wrote', () => {
    const { onPasteMeta, onPasteMetaAll, offerUndo, step } = setup(copied)
    onPasteMeta({ id: 'a' } as never)
    expect(offerUndo).toHaveBeenLastCalledWith('notices.pastedMeta', step)
    onPasteMetaAll(['a', 'b'])
    expect(offerUndo).toHaveBeenCalledTimes(2)
  })
})
