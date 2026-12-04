import { describe, expect, it, vi } from 'vitest'
import { buildArtworkScript, fetchOpenMusicArtwork, missingArtwork } from './appleMusicArtwork'
import { MUSIC_CLOSED, whileMusicOpen } from './applemusic'

// Which imported tracks need their cover fetched from Apple Music. Measured on the real
// library: 53% of the tracks carry no embedded picture — almost all of them WAVs — while
// Music holds the artwork for the very same track. Those are the ones that imported with
// an empty cover slot.

// Each build names its side file afresh, so scripts are compared without that name.
const sameRun = (script: unknown): string =>
  String(script).replace(/\.[0-9a-f]{8}\.part"/g, '.part"')

describe('missingArtwork', () => {
  it('asks for the tracks whose file carries no picture', async () => {
    const hasEmbedded = vi.fn(async (p: string) => p.endsWith('.mp3'))

    const need = await missingArtwork(
      [
        { path: '/m/one.wav', persistentId: 'PID1' },
        { path: '/m/two.mp3', persistentId: 'PID2' },
      ],
      { hasEmbedded },
    )

    expect(need).toEqual([{ path: '/m/one.wav', persistentId: 'PID1' }])
  })

  // Half the library already carries its own art, and extracting it again would be work
  // for nothing — the file's own picture is full resolution and already what gets shown.
  it('asks for nothing when every file already carries its own', async () => {
    const hasEmbedded = vi.fn(async () => true)

    expect(
      await missingArtwork([{ path: '/m/one.mp3', persistentId: 'PID1' }], { hasEmbedded }),
    ).toEqual([])
  })

  // A track Surco did not import from a playlist has no library entry to ask, so there is
  // nowhere to fetch the art from even though the file has none.
  it('skips a track with no library copy', async () => {
    const hasEmbedded = vi.fn(async () => false)

    expect(await missingArtwork([{ path: '/m/one.wav' }], { hasEmbedded })).toEqual([])
  })

  // A file that cannot be probed is left alone rather than queued: fetching art for it
  // would risk stamping a picture onto a track whose own state is unknown.
  it('skips a file it cannot probe', async () => {
    const hasEmbedded = vi.fn(async () => {
      throw new Error('unreadable')
    })

    expect(
      await missingArtwork([{ path: '/m/one.wav', persistentId: 'PID1' }], { hasEmbedded }),
    ).toEqual([])
  })
})

describe('buildArtworkScript', () => {
  // A fetch cut short (Music quit, a write that failed, osascript killed on its timeout) left
  // a half-written cover under its final name, served as kept and embedded broken. The cover
  // is written beside it and takes its name only once whole.
  it('writes each cover beside its path and moves it into place only once written', () => {
    const script = buildArtworkScript([{ persistentId: 'PID1', outPath: "/tmp/a/it's.jpg" }])
    const lines = script.split('\n').map((line) => line.trim())
    const open = lines.findIndex((line) => line.startsWith('set theFile to (open for access'))
    const close = lines.indexOf('close access theFile')
    const move = lines.findIndex((line) => line.includes('do shell script'))
    const part = lines[open].match(/"(\/tmp\/a\/it's\.jpg\.[^"]+\.part)"/)?.[1]
    expect(part).toBeDefined()
    expect(move).toBeGreaterThan(close)
    expect(lines[move]).toBe(
      `tell current application to do shell script "mv -f " & quoted form of "${part}" & " " & quoted form of "/tmp/a/it's.jpg"`,
    )
  })

  // The editor's fetch runs outside the list's queue; two fetches of one cover writing the
  // same side file could move one's half-written bytes into place.
  it('writes each fetch beside its path under a name of its own', () => {
    const job = [{ persistentId: 'PID1', outPath: '/tmp/a/PID1.jpg' }]
    const partOf = (script: string) => script.match(/"(\/tmp\/a\/PID1\.jpg\.[^"]+\.part)"/)?.[1]
    expect(partOf(buildArtworkScript(job))).not.toBe(partOf(buildArtworkScript(job)))
  })

  it('writes the picture of each track to its own file, addressed by persistent ID', () => {
    const script = buildArtworkScript([{ persistentId: 'PID1', outPath: '/tmp/a/PID1.bin' }])

    expect(script).toContain('"PID1"')
    expect(script).toContain('"/tmp/a/PID1.bin"')
  })

  // A track whose artwork vanished between the listing and the fetch must not take the
  // whole batch down with it: the rest still get their covers.
  it('keeps going when one track has no artwork', () => {
    const script = buildArtworkScript([
      { persistentId: 'PID1', outPath: '/tmp/a/PID1.bin' },
      { persistentId: 'PID2', outPath: '/tmp/a/PID2.bin' },
    ])

    expect(script).toContain('count of artworks')
    // One try per track, not one around the loop.
    expect(script.match(/on error/g)?.length).toBe(2)
  })

  // The per-track try swallowed a -609 from a Music quitting mid-fetch, and the next track's
  // question opened Music again.
  it('lets a Music quitting mid-fetch stop every track after it', () => {
    const script = buildArtworkScript([
      { persistentId: 'PID1', outPath: '/tmp/a/PID1.bin' },
      { persistentId: 'PID2', outPath: '/tmp/a/PID2.bin' },
    ])

    expect(script.match(/if errNum is -609 then error errText number errNum/g)?.length).toBe(2)
  })

  // A quote in a path would close the AppleScript string and turn the rest of the path
  // into code — the same class of bug as the dollar sign in a Traktor file name.
  it('escapes quotes in a path instead of breaking out of the string', () => {
    const script = buildArtworkScript([
      { persistentId: 'PID1', outPath: '/tmp/a/say "hi"/PID1.bin' },
    ])

    expect(script).toContain('\\"hi\\"')
  })
})

describe('fetchOpenMusicArtwork', () => {
  // The cover of a track opened on its own is fetched after its entry was read: a Music the
  // user quit in between must stay closed, so the fetch asks only while Music is open.
  it('asks only while Music is open and fetches nothing from a closed Music', async () => {
    const jobs = [{ persistentId: 'PID1', outPath: '/nonexistent/surco/PID1.bin' }]
    const run = vi.fn(async (_script: string) => MUSIC_CLOSED)

    expect(await fetchOpenMusicArtwork(jobs, run)).toEqual([])
    expect(sameRun(run.mock.calls[0]?.[0])).toBe(sameRun(whileMusicOpen(buildArtworkScript(jobs))))
  })

  it('fetches nothing from a Music quitting mid-fetch', async () => {
    const jobs = [{ persistentId: 'PID1', outPath: '/nonexistent/surco/PID1.bin' }]
    const run = vi.fn(async (_script: string): Promise<string> => {
      throw new Error('execution error: Music got an error: Connection is invalid. (-609)')
    })

    expect(await fetchOpenMusicArtwork(jobs, run)).toEqual([])
  })
})
