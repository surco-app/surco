import { describe, expect, it, vi } from 'vitest'
import { membershipFollowingQueue } from './queuedMembership'

// With the program open, a conversion's repoint waits in its queue and the library still lists
// the old file: the field asks for the new one, and must get the playlists the program will
// carry over to it rather than none.
describe('membershipFollowingQueue', () => {
  const library: Record<string, string[]> = { '/m/a.wav': ['77'], '/m/b.wav': ['5'] }
  const read = vi.fn(async (paths: string[]) =>
    Object.fromEntries(paths.flatMap((p) => (library[p] ? [[p, library[p]]] : []))),
  )

  it('answers a queued repoint’s new file with the playlists of the file the library still lists', async () => {
    const membership = membershipFollowingQueue(read, () => new Map([['/m/a.wav', '/m/a.aiff']]))
    expect(await membership(['/m/a.aiff', '/m/b.wav'])).toEqual({
      '/m/a.aiff': ['77'],
      '/m/b.wav': ['5'],
    })
  })

  it('reads the new file itself once nothing is queued for it', async () => {
    const membership = membershipFollowingQueue(read, () => new Map())
    expect(await membership(['/m/a.aiff'])).toEqual({})
  })

  it('tells the new file apart however its name was composed', async () => {
    const composed = '/m/Café.aiff'
    const membership = membershipFollowingQueue(read, () => new Map([['/m/a.wav', composed]]))
    expect(await membership([composed.normalize('NFC')])).toEqual({
      [composed.normalize('NFC')]: ['77'],
    })
  })

  // Converted twice with the program open, the second repoint starts from a file the library
  // has never listed: only the first one's source holds the playlists.
  it('follows a track converted twice back to the file the library still lists', async () => {
    const membership = membershipFollowingQueue(
      read,
      () =>
        new Map([
          ['/m/a.wav', '/m/a.aiff'],
          ['/m/a.aiff', '/m/a.flac'],
        ]),
    )
    expect(await membership(['/m/a.flac'])).toEqual({ '/m/a.flac': ['77'] })
  })

  it('stops on moves that lead back to where they started', async () => {
    const membership = membershipFollowingQueue(
      read,
      () =>
        new Map([
          ['/m/x.aiff', '/m/y.aiff'],
          ['/m/y.aiff', '/m/x.aiff'],
        ]),
    )
    expect(await membership(['/m/y.aiff'])).toEqual({})
  })
})
