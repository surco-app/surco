import { describe, expect, it, vi } from 'vitest'
import type { DjProgram } from '../shared/djProgram'
import { createHeldOriginals } from './heldOriginals'
import type { QueueApply } from './rekordboxQueue'

const applied: QueueApply = {
  status: 'applied',
  tracks: 1,
  changes: 1,
  notices: [],
  written: [],
  outcomes: [],
}

function held(keeping: (from: string, to: string) => Promise<DjProgram[]>) {
  const deps = {
    keepingWhenClosed: vi.fn(async (): Promise<DjProgram[]> => []),
    keeping: vi.fn(keeping),
    retire: vi.fn(async () => {}),
    retired: vi.fn(),
  }
  return { deps, originals: createHeldOriginals(deps) }
}

// The owner's rule (31/10): a converted original goes once no program remains on it. One kept
// only because rekordbox was open and its repoint waited goes once that repoint is written.
describe('heldOriginals', () => {
  it('retires the original and says so once the waiting program has followed', async () => {
    const { deps, originals } = held(async () => [])
    await originals.consider('/c/a.flac', '/c/a.aiff', ['rekordbox'])
    await originals.applied('rekordbox', applied)

    expect(deps.retire).toHaveBeenCalledWith('/c/a.flac', '/c/a.aiff')
    expect(deps.retired).toHaveBeenCalledWith('/c/a.flac', '/c/a.aiff')
  })

  it('keeps it while another program still plays it', async () => {
    const { deps, originals } = held(async () => ['traktor'])
    await originals.consider('/c/a.flac', '/c/a.aiff', ['rekordbox'])
    await originals.applied('rekordbox', applied)

    expect(deps.retire).not.toHaveBeenCalled()
    expect(deps.retired).not.toHaveBeenCalled()
  })

  it('keeps it when the apply did not go through', async () => {
    const { deps, originals } = held(async () => [])
    await originals.consider('/c/a.flac', '/c/a.aiff', ['rekordbox'])
    await originals.applied('rekordbox', { status: 'refused', reason: 'rekordbox-running' })
    await originals.applied('rekordbox', 'threw')

    expect(deps.retire).not.toHaveBeenCalled()
  })

  it('waits for every program it waited on, and only for one apply of each', async () => {
    const { deps, originals } = held(async () => [])
    await originals.consider('/c/a.flac', '/c/a.aiff', ['rekordbox', 'traktor'])
    await originals.applied('rekordbox', applied)
    expect(deps.retire).not.toHaveBeenCalled()
    await originals.applied('traktor', applied)
    await originals.applied('traktor', applied)
    expect(deps.retire).toHaveBeenCalledOnce()
  })

  // The program may apply its queue while the libraries are still being read for the original:
  // registered only after that read, the apply found nothing waiting and the original stayed
  // for the whole session.
  it('retires the original when its program follows while the libraries are being read', async () => {
    const { deps, originals } = held(async () => [])
    let answer: (programs: DjProgram[]) => void = () => {}
    deps.keepingWhenClosed.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const considered = originals.consider('/c/a.flac', '/c/a.aiff', ['rekordbox'])
    await originals.applied('rekordbox', applied)
    answer([])
    await considered

    expect(deps.retire).toHaveBeenCalledWith('/c/a.flac', '/c/a.aiff')
  })

  // Held for a program that never follows (sync off, Serato), it is the DJ's call: nothing
  // here waits on it.
  it('remembers nothing for an original a program keeps for good', async () => {
    const { deps, originals } = held(async () => [])
    deps.keepingWhenClosed.mockResolvedValue(['serato'])
    await originals.consider('/c/a.flac', '/c/a.aiff', ['rekordbox', 'serato'])
    await originals.applied('rekordbox', applied)

    expect(deps.retire).not.toHaveBeenCalled()
  })
})
