import { describe, expect, it, vi } from 'vitest'
import { createMissingFiles } from './missingFiles'

const FILE = '/Volumes/NAS/_Serato_'

// Every write to Serato and VirtualDJ looks for their libraries on each disk, and a disk that
// sleeps without having one froze the window each time.
describe('createMissingFiles', () => {
  it('asks no disk for a file it was told is missing, and any other as before', () => {
    const files = createMissingFiles(() => 'mounted')
    const ask = vi.fn(() => true)
    expect(files.exists(FILE, ask)).toBe(true)
    files.noting()(FILE, 'missing')
    ask.mockClear()
    expect(files.exists(FILE, ask)).toBe(false)
    expect(ask).not.toHaveBeenCalled()
    expect(files.exists('/Volumes/USB/_Serato_', ask)).toBe(true)
  })

  // Left out of a write, a library the DJ just made on that disk would keep the old file names.
  it('asks again once the file turned up or the disk gave an error', () => {
    const files = createMissingFiles(() => 'mounted')
    for (const answer of ['there', 'unsure'] as const) {
      files.noting()(FILE, 'missing')
      files.noting()(FILE, answer)
      expect(files.exists(FILE, () => true)).toBe(true)
    }
  })

  // Another disk may take the same name.
  it('forgets everything once a disk is mounted or leaves, an answer on its way included', () => {
    let disks = 'one'
    const files = createMissingFiles(() => disks)
    files.noting()(FILE, 'missing')
    const late = files.noting()
    disks = 'two'
    expect(files.exists(FILE, () => true)).toBe(true)
    late(FILE, 'missing')
    expect(files.exists(FILE, () => true)).toBe(true)
  })

  it('trusts nothing where it cannot tell whether the disks changed', () => {
    const files = createMissingFiles(() => undefined)
    files.noting()(FILE, 'missing')
    expect(files.exists(FILE, () => true)).toBe(true)
  })

  // Surco makes the first library of a drive itself, and its tracks have to show at once.
  it('forgets one disk, or all of them', () => {
    const files = createMissingFiles(() => 'mounted')
    const usb = '/Volumes/USB/_Serato_'
    const note = files.noting()
    for (const file of [FILE, usb]) note(file, 'missing')
    files.forget(['/Volumes/USB'])
    expect(files.exists(usb, () => true)).toBe(true)
    expect(files.exists(FILE, () => true)).toBe(false)
    files.forget()
    expect(files.exists(FILE, () => true)).toBe(true)
  })
})
