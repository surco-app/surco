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
    const text = await tracklistText(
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
    const text = await tracklistText(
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
    const text = await tracklistText(
      [entry('/m/a.mp3', { contentId: '1' }), entry('/m/sep.mp3', { separator: true })],
      [track('1', '/m/a.mp3', 'Tina Cousins', 'Pray')],
      noTags,
    )
    expect(text).toBe('Tina Cousins - Pray')
  })

  it('finds a track by its path when the entry carries no collection id', async () => {
    const text = await tracklistText(
      [entry('/m/a.mp3')],
      [track('9', '/m/a.mp3', 'Tina Cousins', 'Pray')],
      noTags,
    )
    expect(text).toBe('Tina Cousins - Pray')
  })

  it('never takes another track for an entry with no path nor id', async () => {
    const text = await tracklistText(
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
    const text = await tracklistText(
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
    expect(await tracklistText([entry('/m/a.mp3')], undefined, readTags)).toBe(
      'Tina Cousins - Pray',
    )
  })

  it('writes the title alone when no artist is known', async () => {
    const readTags = vi.fn(async () => ({ title: 'Untitled Dub' }))
    expect(await tracklistText([entry('/m/a.mp3')], [], readTags)).toBe('Untitled Dub')
  })

  it('names a track with no tags by its file name, so no line is lost', async () => {
    expect(await tracklistText([entry('/m/sets/02 Pray.mp3')], [], noTags)).toBe('02 Pray')
  })

  it('names a track with no tags by its file name on Windows paths too', async () => {
    expect(await tracklistText([entry('C:\\Music\\Pray.flac')], [], noTags)).toBe('Pray')
  })

  it('names a track whose tags cannot be read by its file name', async () => {
    const readTags = vi.fn(async () => {
      throw new Error('gone')
    })
    expect(await tracklistText([entry('/m/Pray.mp3')], [], readTags)).toBe('Pray')
  })
})
