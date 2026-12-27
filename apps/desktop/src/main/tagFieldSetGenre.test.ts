import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { type Id3v2Tag, File as TagFile, TagTypes } from 'node-taglib-sharp'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => '/tmp' } }))

import { emptyMetadata } from '../shared/metadata'
import { readTags } from './ffmpeg'
import { setTagFields, tagFieldsHeld } from './tagFieldSet'
import { snapshotTags } from './tagSnapshot'
import { writeTags } from './tags'

const FF = ffmpegStatic as unknown as string
const dir = mkdtempSync(join(tmpdir(), 'surco-fieldset-genre-'))
const BEATPORT = 'Techno (Peak Time / Driving)'

// Beatport genres carry parentheses, and TagLib writes every '(' of a v2.3 genre as '(('.
// The review's one-field edits save the whole tag, so the genre has to come through them
// as written, whether the edit was the genre or another field.
describe('setTagFields — a genre with parentheses on ID3 targets', () => {
  it.each(['mp3', 'aiff', 'wav'])('a %s keeps it through a title edit', (ext) => {
    const file = join(dir, `title.${ext}`)
    execFileSync(FF, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=d=1', file])
    writeTags(file, { ...emptyMetadata(), title: 'Old', genre: BEATPORT })
    expect(setTagFields(file, [{ field: 'title', from: 'Old', to: 'New' }])).toEqual(['written'])
    expect(snapshotTags(file).filter((l) => l.startsWith('id3 TCON'))).toEqual([
      `id3 TCON=${BEATPORT}`,
    ])
  })

  it.each(['mp3', 'aiff', 'wav'])('a %s takes it as written from a genre edit', (ext) => {
    const file = join(dir, `genre.${ext}`)
    execFileSync(FF, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=d=1', file])
    writeTags(file, { ...emptyMetadata(), title: 'T', genre: 'Trance' })
    expect(setTagFields(file, [{ field: 'genre', from: 'Trance', to: BEATPORT }])).toEqual([
      'written',
    ])
    expect(snapshotTags(file).filter((l) => l.startsWith('id3 TCON'))).toEqual([
      `id3 TCON=${BEATPORT}`,
    ])
  })
})

// The review fixes one genre of several by rewriting the whole text, so it only works if the
// file gives back that text as a single value.
describe('setTagFields — a genre text with several genres', () => {
  it.each(
    ['mp3', 'aiff', 'wav', 'flac', 'm4a'].flatMap((ext) => [', ', '; '].map((sep) => [ext, sep])),
  )('a %s joined with "%s" takes the fix', (ext, sep) => {
    const file = join(dir, `several-${sep.charCodeAt(0)}.${ext}`)
    execFileSync(FF, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=d=1', file])
    const from = ['Euro-disco', 'New Beat'].join(sep)
    const to = ['Euro-Disco', 'New Beat'].join(sep)
    writeTags(file, { ...emptyMetadata(), title: 'T', genre: from })
    expect(setTagFields(file, [{ field: 'genre', from, to }])).toEqual(['written'])
    expect(tagFieldsHeld(file, [{ field: 'genre', from, to }])).toEqual([true])
  })
})

// Other programs store each genre as its own value, and Surco reads them joined with ";".
describe('setTagFields — genres stored as separate values', () => {
  const genresOf = (file: string) => {
    const f = TagFile.createFromPath(file)
    try {
      return f.tag.genres
    } finally {
      f.dispose()
    }
  }

  it.each(['mp3', 'aiff', 'flac'])('a %s takes the fix and keeps them separate', async (ext) => {
    const file = join(dir, `separate.${ext}`)
    execFileSync(FF, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=d=1', file])
    const f = TagFile.createFromPath(file)
    const id3 = ext === 'flac' ? null : (f.getTag(TagTypes.Id3v2, true) as Id3v2Tag)
    if (id3) id3.version = 4
    f.tag.genres = ['Euro-disco', 'New Beat']
    f.save()
    f.dispose()
    const from = (await readTags(file)).genre ?? ''
    expect(from).toBe('Euro-disco;New Beat')
    const change = { field: 'genre' as const, from, to: 'Euro-Disco;New Beat' }
    expect(setTagFields(file, [change])).toEqual(['written'])
    expect(genresOf(file)).toEqual(['Euro-Disco', 'New Beat'])
    expect(tagFieldsHeld(file, [change])).toEqual([true])
    expect(setTagFields(file, [{ ...change, from: 'Pop;New Beat' }])).toEqual(['unchanged'])
  })

  // Two genres joined in one of the values had every fix of that track refused, as if the file
  // had changed since the review read it. A stray space must not do the same.
  it.each([
    ['House;techno', ['House ', 'techno'], 'House;Techno', ['House', 'Techno']],
    [
      'House; Funk;techno',
      ['House; Funk', 'techno'],
      'House;Funk;Techno',
      ['House', 'Funk', 'Techno'],
    ],
  ])('reads "%s" from a FLAC and takes the fix', async (read, stored, to, after) => {
    const file = join(dir, `stray-${stored.length}-${after.length}.flac`)
    execFileSync(FF, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=d=1', file])
    const f = TagFile.createFromPath(file)
    f.tag.genres = stored
    f.save()
    f.dispose()
    const from = (await readTags(file)).genre ?? ''
    expect(from).toBe(read)
    expect(setTagFields(file, [{ field: 'genre', from, to }])).toEqual(['written'])
    expect(genresOf(file)).toEqual(after)
  })
})
