import { describe, expect, it } from 'vitest'
import { diskOf } from './diskOf'

// What is asked of a disk that stopped answering must not hold back the files of another.
describe('diskOf', () => {
  it('tells mounted volumes, drives and shares apart', () => {
    expect(diskOf('/Volumes/Public/Music/a.wav')).toBe(diskOf('/Volumes/Public/b.wav'))
    const disks = [
      '/Volumes/Public/a.wav',
      '/Volumes/USB/a.wav',
      '/Users/dj/Music/a.wav',
      'C:\\Music\\a.wav',
      'D:\\Music\\a.wav',
      '\\\\nas\\music\\a.wav',
      '\\\\nas\\backup\\a.wav',
    ].map(diskOf)
    expect(new Set(disks).size).toBe(disks.length)
  })

  it('takes a drive for the same one whatever the case it is written in', () => {
    expect(diskOf('c:\\a.wav')).toBe(diskOf('C:\\b.wav'))
  })
})
