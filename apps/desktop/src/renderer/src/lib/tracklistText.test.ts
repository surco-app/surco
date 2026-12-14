import { describe, expect, it, vi } from 'vitest'
import type { CollectionTrack, SourcePlaylistEntry } from '../../../shared/types'
import { parseTracklist } from './tracklistParse'
import { tracklistText } from './tracklistText'

const entry = (
  path: string | null,
  extra: Partial<SourcePlaylistEntry> = {},
): SourcePlaylistEntry => ({
  path,
  separator: false,
  meta: {},
  ...extra,
})
const track = (
  contentId: string,
  path: string,
  artist: string,
  title: string,
): CollectionTrack => ({
  contentId,
  path,
  artist,
  title,
})
const noTags = vi.fn(async () => ({}))

describe('tracklistText', () => {
  it('writes one Artist - Title line per track, in the playlist order', async () => {
    const { text } = await tracklistText(
      [entry('/m/b.mp3', { contentId: '2' }), entry('/m/a.mp3', { contentId: '1' })],
      [
        track('1', '/m/a.mp3', 'Tina Cousins', 'Pray'),
        track('2', '/m/b.mp3', 'Alice DJ', 'Better Off Alone'),
      ],
      noTags,
    )
    expect(text).toBe('Alice DJ - Better Off Alone\nTina Cousins - Pray')
  })

  // What a DJ copies from one program must paste into another through Paste tracklist,
  // which reads untimed lines as Artist - Title: a leading number would end up in the artist.
  it('pastes back through Paste tracklist as the same artists and titles', async () => {
    const { text } = await tracklistText(
      [entry('/m/a.mp3', { contentId: '1' }), entry('/m/b.mp3', { contentId: '2' })],
      [
        track('1', '/m/a.mp3', 'Tina Cousins', 'Pray'),
        track('2', '/m/b.mp3', 'Alice DJ', 'Better Off Alone'),
      ],
      noTags,
    )
    expect(parseTracklist(text).lines.map((l) => [l.artist, l.title])).toEqual([
      ['Tina Cousins', 'Pray'],
      ['Alice DJ', 'Better Off Alone'],
    ])
  })

  it('leaves the separators of a playlist out, since they are no track', async () => {
    const { text } = await tracklistText(
      [entry('/m/a.mp3', { contentId: '1' }), entry('/m/sep.mp3', { separator: true })],
      [track('1', '/m/a.mp3', 'Tina Cousins', 'Pray')],
      noTags,
    )
    expect(text).toBe('Tina Cousins - Pray')
  })

  it('finds a track by its path when the entry carries no collection id', async () => {
    const { text } = await tracklistText(
      [entry('/m/a.mp3')],
      [track('9', '/m/a.mp3', 'Tina Cousins', 'Pray')],
      noTags,
    )
    expect(text).toBe('Tina Cousins - Pray')
  })

  it('names a streamed rekordbox track by what rekordbox holds, though it has no file', async () => {
    const { text, skipped } = await tracklistText(
      [
        entry('/m/a.mp3', { contentId: '1' }),
        entry(null, { contentId: '2', streamed: { artist: 'Sister Nancy', title: 'Bam Bam' } }),
        entry(null, { contentId: '3', streamed: { artist: '', title: 'Untitled Dub' } }),
      ],
      [track('1', '/m/a.mp3', 'Tina Cousins', 'Pray')],
      noTags,
    )
    expect(text).toBe('Tina Cousins - Pray\nSister Nancy - Bam Bam\nUntitled Dub')
    expect(skipped).toBe(0)
  })

  it('never takes another track for an entry with no path nor id', async () => {
    const { text } = await tracklistText(
      [entry(null), entry('/m/a.mp3', { contentId: '1' })],
      [
        { contentId: '9', path: null, artist: 'Someone', title: 'Else' },
        track('1', '/m/a.mp3', 'Tina Cousins', 'Pray'),
      ],
      noTags,
    )
    expect(text).toBe('Tina Cousins - Pray')
  })

  // rekordbox keeps an empty title for a track it imported untagged: the file may say more.
  it('reads the tags when the collection knows the track but not its title', async () => {
    const readTags = vi.fn(async () => ({ artist: 'Tina Cousins', title: 'Pray' }))
    const { text } = await tracklistText(
      [entry('/m/a.mp3', { contentId: '1' })],
      [track('1', '/m/a.mp3', '', '')],
      readTags,
    )
    expect(text).toBe('Tina Cousins - Pray')
  })

  // Apple Music lists give paths only, with no collection behind them: the tags say who plays.
  it('reads the file tags for a track the collection does not know', async () => {
    const readTags = vi.fn(async (path: string) =>
      path === '/m/a.mp3' ? { artist: 'Tina Cousins', title: 'Pray' } : {},
    )
    expect((await tracklistText([entry('/m/a.mp3')], undefined, readTags)).text).toBe(
      'Tina Cousins - Pray',
    )
  })

  // An untagged file is often named Artist - Title: that line reads back through Paste
  // tracklist, which leaves out a line with no dash in it.
  it('uses a file name shaped Artist - Title for a track with no artist', async () => {
    const readTags = vi.fn(async () => ({ title: 'Pray' }))
    const { text } = await tracklistText([entry('/m/Tina Cousins - Pray.mp3')], [], readTags)
    expect(text).toBe('Tina Cousins - Pray')
    expect(parseTracklist(text).lines.map((l) => [l.artist, l.title])).toEqual([
      ['Tina Cousins', 'Pray'],
    ])
  })

  // A leading track number is no artist: Paste tracklist would search for an artist "01".
  it('keeps the title tag over a file name led by a track number', async () => {
    const readTags = vi.fn(async () => ({ title: 'Better Off Alone' }))
    const { text } = await tracklistText([entry('/m/01 - Better Off Alone.mp3')], [], readTags)
    expect(text).toBe('Better Off Alone')
  })

  it('writes the artist once when the title comes from a file name that already names it', async () => {
    const readTags = vi.fn(async () => ({ artist: 'Tina Cousins' }))
    const { text } = await tracklistText([entry('/m/Tina Cousins - Pray.wav')], [], readTags)
    expect(text).toBe('Tina Cousins - Pray')
  })

  it('keeps the artist tag before a file name that names a mix rather than the artist', async () => {
    const readTags = vi.fn(async () => ({ artist: 'Tina Cousins' }))
    const { text } = await tracklistText([entry('/m/Pray - Extended Mix.mp3')], [], readTags)
    expect(text).toBe('Tina Cousins - Pray - Extended Mix')
  })

  it('keeps both tags over a file name that names the same artist', async () => {
    const readTags = vi.fn(async () => ({ artist: 'Tina Cousins', title: 'Pray (Radio Edit)' }))
    const { text } = await tracklistText([entry('/m/Tina Cousins - Pray.mp3')], [], readTags)
    expect(text).toBe('Tina Cousins - Pray (Radio Edit)')
  })

  it('puts the artist before a file name that is only a title', async () => {
    const readTags = vi.fn(async () => ({ artist: 'Tina Cousins' }))
    const { text } = await tracklistText([entry('/m/Pray.wav')], [], readTags)
    expect(text).toBe('Tina Cousins - Pray')
  })

  it.each(['/m/01 Pray - Radio Edit.mp3', '/m/01. Tina Cousins - Pray.mp3'])(
    'keeps the title tag over %s, which a track number leads',
    async (path) => {
      const readTags = vi.fn(async () => ({ title: 'Pray - Radio Edit' }))
      expect((await tracklistText([entry(path)], [], readTags)).text).toBe('Pray - Radio Edit')
    },
  )

  // macOS can store a name decomposed (NFD) while the tag is composed: the artist must still
  // be found in the name, and the line must not reach the clipboard decomposed.
  it('matches and writes an accented file name composed, as the tags are', async () => {
    const readTags = vi.fn(async () => ({ artist: 'Rosalía' }))
    const path = '/m/Rosali\u0301a - Malamente.mp3'
    const { text } = await tracklistText([entry(path)], [], readTags)
    expect(text).toBe('Rosalía - Malamente')
  })

  // A newer copy replaces this one: its tag reads would only hold up the NAS for nothing.
  it('stops reading tags once its copy is called off', async () => {
    const calledOff = new AbortController()
    const readTags = vi.fn(async () => {
      calledOff.abort()
      return {}
    })
    const paths = Array.from({ length: 40 }, (_, i) => entry(`/m/${i}.mp3`))
    await tracklistText(paths, [], readTags, calledOff.signal).catch(() => {})
    expect(readTags.mock.calls.length).toBeLessThanOrEqual(8)
  })

  it.each([
    ['808 State - Pacific', 'Pacific'],
    ['2 Unlimited - Get Ready', 'Get Ready'],
  ])(
    'keeps %s, an artist that starts with a number, whose title the tag confirms',
    async (name, title) => {
      const readTags = vi.fn(async () => ({ title }))
      expect((await tracklistText([entry(`/m/${name}.aiff`)], [], readTags)).text).toBe(name)
    },
  )

  // rekordbox can hold a title with no artist for a file whose tags name it.
  it('reads the artist from the tags when the collection has none', async () => {
    const readTags = vi.fn(async () => ({ artist: 'Bicep', title: 'Glue' }))
    const { text } = await tracklistText(
      [entry('/m/03 Glue.flac', { contentId: '1' })],
      [track('1', '/m/03 Glue.flac', '', 'Glue')],
      readTags,
    )
    expect(text).toBe('Bicep - Glue')
  })

  it('writes the title alone when no artist is known', async () => {
    const readTags = vi.fn(async () => ({ title: 'Untitled Dub' }))
    expect((await tracklistText([entry('/m/a.mp3')], [], readTags)).text).toBe('Untitled Dub')
  })

  it('names a track with no tags by its file name, so no line is lost', async () => {
    expect((await tracklistText([entry('/m/sets/02 Pray.mp3')], [], noTags)).text).toBe('02 Pray')
  })

  it('names a track with no tags by its file name on Windows paths too', async () => {
    expect((await tracklistText([entry('C:\\Music\\Pray.flac')], [], noTags)).text).toBe('Pray')
  })

  // Music's cloud-only tracks come with no file and nothing else: nothing names them, so
  // they are counted for the notice instead of being dropped in silence.
  it('counts the tracks it cannot name instead of dropping them in silence', async () => {
    const result = await tracklistText(
      [entry('/m/a.mp3', { contentId: '1' }), entry(null), entry(null)],
      [track('1', '/m/a.mp3', 'Tina Cousins', 'Pray')],
      noTags,
    )
    expect(result).toEqual({ text: 'Tina Cousins - Pray', skipped: 2 })
  })

  it('does not count a separator as a track it could not name', async () => {
    const result = await tracklistText([entry(null, { separator: true })], [], noTags)
    expect(result).toEqual({ text: '', skipped: 0 })
  })

  // A Music playlist is named by its tags alone, one file read per track: read one by one, a
  // long set on a NAS took tens of seconds.
  it('reads the tags of several tracks at once and keeps the playlist order', async () => {
    let open = 0
    let most = 0
    const readTags = vi.fn(async (path: string) => {
      open++
      most = Math.max(most, open)
      await new Promise((r) => setTimeout(r, path.endsWith('0.mp3') ? 5 : 1))
      open--
      return { artist: 'A', title: path.slice(3, -4) }
    })
    const paths = Array.from({ length: 20 }, (_, i) => `/m/${i}.mp3`)
    const { text } = await tracklistText(
      paths.map((p) => entry(p)),
      undefined,
      readTags,
    )
    expect(text.split('\n')).toEqual(paths.map((_, i) => `A - ${i}`))
    expect(most).toBeGreaterThan(1)
    expect(most).toBeLessThanOrEqual(8)
  })

  it('names a track whose tags cannot be read by its file name', async () => {
    const readTags = vi.fn(async () => {
      throw new Error('gone')
    })
    expect((await tracklistText([entry('/m/Pray.mp3')], [], readTags)).text).toBe('Pray')
  })
})
