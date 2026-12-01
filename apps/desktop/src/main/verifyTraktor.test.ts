import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('./settings', () => ({ getSettings: () => ({ traktorNmlPath: '' }) }))

import { beginNmlBatch, endNmlBatch, recordNmlPatch, redirectNmlPatch } from './nmlBatch'
import {
  applyPatches,
  cuesUnmoved,
  cuesWritten,
  matchedEntryFacts,
  type NmlPatch,
  writtenKeys,
} from './traktorNml'
import { listsLost, playlistsNaming } from './traktorPlaylistModel'
import { readTraktorTree } from './traktorPlaylists'
import { checkTraktor, type TraktorExpect } from './verifyTraktor'

const BOOT = 'Macintosh HD'

const entry = (file: string, volume = 'Public', dir = '/:Musica/:Artist/:') =>
  `<ENTRY MODIFIED_DATE="2026/10/30" TITLE="Title" ARTIST="Artist">
<LOCATION DIR="${dir}" FILE="${file}" VOLUME="${volume}"></LOCATION>
</ENTRY>`

const withCue = (block: string, start: string) =>
  block.replace(
    '</LOCATION>',
    `</LOCATION><CUE_V2 NAME="Drop" DISPL_ORDER="0" TYPE="0" START="${start}.000000" LEN="0.000000" REPEATS="-1" HOTCUE="1"></CUE_V2>`,
  )

const nml = (...entries: string[]) => `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<NML VERSION="19">
<COLLECTION ENTRIES="${entries.length}">
${entries.join('\n')}
</COLLECTION>
</NML>`

const patch = (over: Partial<NmlPatch> = {}): NmlPatch => ({
  volume: 'Public',
  dir: '/:Musica/:Artist/:',
  file: 'Title.aiff',
  newFile: 'Title.wav',
  ...over,
})

// The output went to another folder: no rename, and the entry stays on the source.
const elsewhere: Partial<NmlPatch> = {
  newFile: undefined,
  outputVolume: 'Public',
  outputDir: '/:Out/:',
  outputFile: 'Title.aiff',
}

// What the flush does: read which entry each patch matches, write, judge what the write did
// to the cues, then check the result. written stands for a write that went wrong.
function flush(original: string, patches: NmlPatch[], written = applyPatches(original, patches)) {
  const { before, cues } = matchedEntryFacts(original, patches)
  const kept = cuesWritten(written, patches, before, cues, BOOT)
  const list: TraktorExpect[] = patches.map((p, i) => ({
    patch: p,
    before: before[i],
    cuesKept: kept[i],
  }))
  return { list, written }
}

const stillOld = (format: string) => ({
  place: 'traktor',
  state: 'mismatch',
  detail: { key: 'traktorStillOld', params: { format } },
})

describe('checkTraktor', () => {
  const retitle = { title: { from: 'Title', to: 'New Title' } }
  const staleTitle = {
    place: 'traktor',
    state: 'mismatch',
    detail: { key: 'traktorNameStale', params: { value: 'Title' } },
  }

  it('an entry renamed but still showing the title the conversion changed is a mismatch', () => {
    const p = patch({ tags: retitle })
    const { list } = flush(nml(entry('Title.aiff')), [p])
    expect(checkTraktor(nml(entry('Title.wav')), list, BOOT)).toEqual([staleTitle])
  })

  it('holds the entry to the names the conversion recorded even when the patch lost them', () => {
    const { list } = flush(nml(entry('Title.aiff')), [patch()])
    const recorded = list.map((e) => ({ ...e, names: retitle }))
    expect(checkTraktor(nml(entry('Title.wav')), recorded, BOOT)).toEqual([staleTitle])
  })

  it('an entry renamed and retitled by the write is traktorOk', () => {
    const { list, written } = flush(nml(entry('Title.aiff')), [patch({ tags: retitle })])
    expect(checkTraktor(written, list, BOOT)[0]?.state).toBe('ok')
  })

  // A rewrite in place under the same name has no rename to check, but its new title still
  // has to reach the entry.
  it('an entry rewritten in place under its own name is judged by its title', () => {
    const inPlace = patch({
      newFile: undefined,
      outputVolume: 'Public',
      outputDir: '/:Musica/:Artist/:',
      outputFile: 'Title.aiff',
      tags: retitle,
    })
    const { list, written } = flush(nml(entry('Title.aiff')), [inPlace])
    expect(checkTraktor(nml(entry('Title.aiff')), list, BOOT)).toEqual([staleTitle])
    expect(checkTraktor(written, list, BOOT)[0]?.state).toBe('ok')
  })

  // The rename is the whole point of the patch: the entry, its cues and its playlists now
  // name the file that exists.
  it('an entry renamed to the WAV is traktorOk', () => {
    const { list, written } = flush(nml(entry('Title.aiff')), [patch()])
    expect(checkTraktor(written, list, BOOT)).toEqual([
      { place: 'traktor', state: 'ok', detail: { key: 'traktorOk', params: { format: 'WAV' } } },
    ])
  })

  it('an entry still on the AIFF is traktorStillOld', () => {
    const original = nml(entry('Title.aiff'))
    const { list } = flush(original, [patch()])
    expect(checkTraktor(original, list, BOOT)).toEqual([stillOld('AIFF')])
  })

  // The collection already had an entry on the WAV, so the AIFF's entry was left alone:
  // Traktor still plays a file the conversion replaced.
  it('an entry on the WAV beside one still on the AIFF is traktorStillOld', () => {
    const { list, written } = flush(nml(entry('Title.aiff'), entry('Title.wav')), [patch()])
    expect(checkTraktor(written, list, BOOT)).toEqual([stillOld('AIFF')])
  })

  // On a case-insensitive volume a recased name is the same file: an entry left there is
  // still on the replaced file, never silence.
  it('an entry still on the source under another casing is traktorStillOld', () => {
    const { list } = flush(nml(entry('Title.aiff')), [patch()])
    expect(checkTraktor(nml(entry('Title.AIFF')), list, BOOT)).toEqual([stillOld('AIFF')])
  })

  // The entry the patch matched is gone from the collection: a lost track, not one Traktor
  // never had.
  it('an entry that was matched and is at neither name is traktorMissing', () => {
    const { list } = flush(nml(entry('Title.aiff')), [patch()])
    expect(checkTraktor(nml(entry('Other.aiff')), list, BOOT)).toEqual([
      { place: 'traktor', state: 'mismatch', detail: { key: 'traktorMissing' } },
    ])
  })

  // The entry Traktor had shares only the stem with the converted source; the old name to
  // look for is the entry's, not the patch's.
  it('an entry matched by stem follows the rename, and left behind is traktorStillOld', () => {
    const original = nml(entry('Title.aiff'))
    const { list, written } = flush(original, [patch({ file: 'Title.flac' })])
    expect(list[0].before).toBe('Title.aiff')
    expect(checkTraktor(written, list, BOOT)[0]?.detail.key).toBe('traktorOk')
    expect(checkTraktor(original, list, BOOT)).toEqual([stillOld('AIFF')])
  })

  // macOS and SMB hand Surco NFD names; Traktor keeps whatever it was given.
  it('an NFD FILE attribute matches', () => {
    const p = patch({ file: 'Café.aiff'.normalize('NFC'), newFile: 'Café.wav'.normalize('NFC') })
    const { list, written } = flush(nml(entry('Café.aiff'.normalize('NFD'))), [p])
    expect(checkTraktor(written, list, BOOT)[0]?.state).toBe('ok')
  })

  it('an NFD DIR attribute matches', () => {
    const p = patch({ dir: '/:Música/:'.normalize('NFC') })
    const original = nml(entry('Title.aiff', 'Public', '/:Música/:'.normalize('NFD')))
    const { list, written } = flush(original, [p])
    expect(checkTraktor(written, list, BOOT)[0]?.state).toBe('ok')
  })

  // Finder spelled the converted name decomposed and Traktor composed: one entry is both
  // the old name and the new one, and it is on the file.
  it('a new name that only differs in composition is traktorOk', () => {
    const p = patch({ file: 'Café.wav'.normalize('NFC'), newFile: 'Café.wav'.normalize('NFD') })
    const { list, written } = flush(nml(entry('Café.wav'.normalize('NFC'))), [p])
    expect(checkTraktor(written, list, BOOT)[0]?.state).toBe('ok')
  })

  // The output landed in another folder, so the entry stays on the source, whose audio did
  // not change: its cues have to read exactly as they did before the write.
  it('an entry left on the source with its cues as they were is traktorOk', () => {
    const { list, written } = flush(nml(withCue(entry('Title.mp3'), '10000')), [
      patch({ file: 'Title.mp3', ...elsewhere }),
    ])
    expect(checkTraktor(written, list, BOOT)).toEqual([
      { place: 'traktor', state: 'ok', detail: { key: 'traktorOk', params: { format: 'MP3' } } },
    ])
  })

  it('an entry left on the source whose cues the write moved is traktorCuesChanged', () => {
    const { list, written } = flush(
      nml(withCue(entry('Title.mp3'), '10000')),
      [patch({ file: 'Title.mp3', ...elsewhere })],
      nml(withCue(entry('Title.mp3'), '9949')),
    )
    expect(checkTraktor(written, list, BOOT)).toEqual([
      { place: 'traktor', state: 'mismatch', detail: { key: 'traktorCuesChanged' } },
    ])
  })

  // The check can come long after the write, on a Retry or once a queue applied: cues the DJ
  // moved, deleted or set in Traktor since are the DJ's, and the write left them alone.
  it('cues the DJ changed after a write that held them leave the entry traktorOk', () => {
    const { list } = flush(nml(withCue(entry('Title.mp3'), '10000')), [
      patch({ file: 'Title.mp3', ...elsewhere }),
    ])
    expect(checkTraktor(nml(withCue(entry('Title.mp3'), '9949')), list, BOOT)[0]?.detail.key).toBe(
      'traktorOk',
    )
    expect(checkTraktor(nml(entry('Title.mp3')), list, BOOT)[0]?.detail.key).toBe('traktorOk')
  })

  // The same cues in another spelling: another attribute order, closed on themselves, with the
  // position written shorter.
  it('the same cues in another spelling are traktorOk', () => {
    const rewritten = entry('Title.mp3').replace(
      '</LOCATION>',
      '</LOCATION><CUE_V2 HOTCUE="1" TYPE="0" START="10000" LEN="0" NAME="Drop" DISPL_ORDER="0" REPEATS="-1"/>',
    )
    const { list, written } = flush(
      nml(withCue(entry('Title.mp3'), '10000')),
      [patch({ file: 'Title.mp3', ...elsewhere })],
      nml(rewritten),
    )
    expect(checkTraktor(written, list, BOOT)[0]?.detail.key).toBe('traktorOk')
  })

  // Only the cues that were there are held to their place.
  it('a cue beside the ones the entry had leaves it traktorOk', () => {
    const analysed = withCue(entry('Title.mp3'), '10000').replace(
      '</ENTRY>',
      '<CUE_V2 NAME="AutoGrid" DISPL_ORDER="0" TYPE="4" START="31.5" LEN="0" REPEATS="-1" HOTCUE="-1"></CUE_V2></ENTRY>',
    )
    const { list, written } = flush(
      nml(withCue(entry('Title.mp3'), '10000')),
      [patch({ file: 'Title.mp3', ...elsewhere })],
      nml(analysed),
    )
    expect(checkTraktor(written, list, BOOT)[0]?.detail.key).toBe('traktorOk')
  })

  it('a cue the write lost is traktorCuesChanged', () => {
    const { list, written } = flush(
      nml(withCue(entry('Title.mp3'), '10000')),
      [patch({ file: 'Title.mp3', ...elsewhere })],
      nml(entry('Title.mp3')),
    )
    expect(checkTraktor(written, list, BOOT)[0]?.detail.key).toBe('traktorCuesChanged')
  })

  it('one of two cues on the same spot the write lost is traktorCuesChanged', () => {
    const twice = withCue(withCue(entry('Title.mp3'), '10000'), '10000')
    const { list, written } = flush(
      nml(twice),
      [patch({ file: 'Title.mp3', ...elsewhere })],
      nml(withCue(entry('Title.mp3'), '10000')),
    )
    expect(checkTraktor(written, list, BOOT)[0]?.detail.key).toBe('traktorCuesChanged')
  })

  // Reconverted in place under the same name (a trim, a quality change): the source entry IS
  // the output, and its cues were rewritten on purpose to follow the file.
  it('an entry the conversion rewrote in place produces no check', () => {
    const inPlace = patch({
      file: 'Title.mp3',
      newFile: undefined,
      outputVolume: 'Public',
      outputDir: '/:Musica/:Artist/:',
      outputFile: 'Title.mp3',
    })
    const { list } = flush(nml(withCue(entry('Title.mp3'), '10000')), [inPlace])
    expect(checkTraktor(nml(withCue(entry('Title.mp3'), '8000')), list, BOOT)).toEqual([null])
  })

  it('a patch that names no output produces no check', () => {
    const { list } = flush(nml(withCue(entry('Title.mp3'), '10000')), [
      patch({ file: 'Title.mp3', newFile: undefined }),
    ])
    expect(checkTraktor(nml(withCue(entry('Title.mp3'), '8000')), list, BOOT)).toEqual([null])
  })

  // Two entries on one file can hold different cues, and nothing says which one the write
  // read: the duplicate is the finding, like on a rename.
  it('two entries left on the source are traktorAmbiguous, never a cue change', () => {
    const original = nml(withCue(entry('Title.mp3'), '10000'), withCue(entry('Title.mp3'), '20000'))
    const { list, written } = flush(original, [patch({ file: 'Title.mp3', ...elsewhere })])
    expect(checkTraktor(written, list, BOOT)).toEqual([
      {
        place: 'traktor',
        state: 'mismatch',
        detail: { key: 'traktorAmbiguous', params: { count: 2 } },
      },
    ])
  })

  it('an entry left on the source that is gone is traktorMissing', () => {
    const { list } = flush(nml(entry('Title.mp3')), [patch({ file: 'Title.mp3', ...elsewhere })])
    expect(checkTraktor(nml(entry('Other.mp3')), list, BOOT)[0]?.detail.key).toBe('traktorMissing')
  })

  // A patch is recorded for every conversion while the sync is on; a track Traktor never
  // had was not touched there.
  describe('the playlists the conversion asked for', () => {
    const TO = '/Volumes/Public/Musica/Artist/Title.wav'
    const KEY = 'Public/:Musica/:Artist/:Title.wav'
    const list = (name: string, uuid: string, keys: string[]) =>
      `<NODE TYPE="PLAYLIST" NAME="${name}"><PLAYLIST ENTRIES="${keys.length}" TYPE="LIST" UUID="${uuid}">${keys
        .map((k) => `<ENTRY><PRIMARYKEY TYPE="TRACK" KEY="${k}"></PRIMARYKEY></ENTRY>`)
        .join('')}</PLAYLIST></NODE>`
    const withLists = (entries: string[], house: string[], peak: string[]) =>
      nml(...entries).replace(
        '</NML>',
        `<PLAYLISTS><NODE TYPE="FOLDER" NAME="$ROOT"><SUBNODES COUNT="2">${list('House', 'u1', house)}${list('Peak time', 'u2', peak)}</SUBNODES></NODE></PLAYLISTS>
</NML>`,
      )
    const idOf = (doc: string, name: string) =>
      readTraktorTree(doc).find((n) => n.name === name)?.id ?? ''
    const asked = (doc: string) => [
      { id: idOf(doc, 'House'), name: 'House' },
      { id: idOf(doc, 'Peak time'), name: 'Peak time' },
    ]
    const added = (playlists: TraktorExpect['playlists']): TraktorExpect => ({
      patch: patch(),
      before: null,
      to: TO,
      playlists,
    })

    // Traktor never had the track: the queue apply wrote its entry and filed it in the lists
    // the DJ picked. The shield says so by name, as Apple Music's line does.
    it('a new entry in both playlists asked for is ok and names them', () => {
      const doc = withLists([entry('Title.wav')], [KEY], [KEY])
      expect(checkTraktor(doc, [added(asked(doc))], BOOT)).toEqual([
        {
          place: 'traktor',
          state: 'ok',
          detail: {
            key: 'traktorOk',
            params: { format: 'WAV', playlists: ['House', 'Peak time'] },
          },
        },
      ])
    })

    it('an entry missing from one playlist asked for is a mismatch naming that playlist', () => {
      const doc = withLists([entry('Title.wav')], [KEY], [])
      expect(checkTraktor(doc, [added(asked(doc))], BOOT)[0]?.detail).toEqual({
        key: 'traktorPlaylistMissing',
        params: { playlist: 'Peak time' },
      })
    })

    it('a new entry the apply never wrote is traktorMissing', () => {
      const doc = withLists([entry('Other.wav')], [], [])
      expect(checkTraktor(doc, [added(asked(doc))], BOOT)[0]?.detail).toEqual({
        key: 'traktorMissing',
      })
    })

    // A playlist typed in the picker has no id until the write creates it at the top.
    it('a playlist asked for by name is found by its name at the top', () => {
      const doc = withLists([entry('Title.wav')], [], [KEY])
      expect(checkTraktor(doc, [added([{ name: 'Peak time' }])], BOOT)[0]?.state).toBe('ok')
    })

    // The matrix's blind spot: a playlist whose key no longer named the entry read as ok, and
    // Traktor showed the track gone from the DJ's playlist.
    describe('the playlists the entry was in', () => {
      const OLD = 'Public/:Musica/:Artist/:Title.aiff'
      const converted = () => {
        const original = withLists([entry('Title.aiff')], [OLD], [OLD])
        const { before, cues, keys } = matchedEntryFacts(original, [patch()])
        const listed = playlistsNaming(original, keys)
        const written = applyPatches(original, [patch()])
        const [cuesKept] = cuesWritten(written, [patch()], before, cues, BOOT)
        const list: TraktorExpect[] = [
          { patch: patch(), before: before[0], cuesKept, listed: listed[0] ?? undefined },
        ]
        return { list, written }
      }

      it('every playlist still naming the entry it became is ok', () => {
        const { list, written } = converted()
        expect(checkTraktor(written, list, BOOT)[0]?.state).toBe('ok')
      })

      it('a playlist whose key no longer names the entry is traktorPlaylistMissing', () => {
        const { list, written } = converted()
        const at = written.lastIndexOf(`KEY="${KEY}"`)
        const broken = `${written.slice(0, at)}KEY="${KEY}x"${written.slice(at + KEY.length + 6)}`
        expect(checkTraktor(broken, list, BOOT)[0]?.detail).toEqual({
          key: 'traktorPlaylistMissing',
          params: { playlist: 'Peak time' },
        })
      })

      // The write says itself which playlists it took the entry out of, on the collection it
      // puts on disk: a later read cannot tell them from the ones the DJ emptied since.
      describe('what the write did to them', () => {
        const lost = (written: string, original: string) => {
          const { before, keys } = matchedEntryFacts(original, [patch()])
          return listsLost(
            written,
            playlistsNaming(original, keys),
            writtenKeys(written, [patch()], before, BOOT),
          )
        }
        const original = withLists([entry('Title.aiff')], [OLD], [OLD])

        it('none when every playlist names the entry it became', () => {
          expect(lost(applyPatches(original, [patch()]), original)).toEqual([[]])
        })

        it('the one whose key no longer names it', () => {
          const written = applyPatches(original, [patch()])
          const at = written.lastIndexOf(`KEY="${KEY}"`)
          const broken = `${written.slice(0, at)}KEY="${KEY}x"${written.slice(at + KEY.length + 6)}`

          expect(lost(broken, original).map((l) => l?.map((x) => x.name))).toEqual([['Peak time']])
        })

        // The collection already held an entry on the converted file, so the patch's own
        // stayed where it was: the key found at the destination is another track's, and its
        // playlists say nothing about this one.
        it('nothing to say when the entry stayed and another holds the destination', () => {
          const both = withLists([entry('Title.aiff'), entry('Title.wav')], [OLD], [OLD])

          expect(lost(applyPatches(both, [patch()]), both)).toEqual([null])
        })

        it('a playlist the written collection no longer holds is lost and gone', () => {
          const written = applyPatches(original, [patch()]).replace('NAME="Peak time"', 'NAME=""')
          const none = written.replace(/<NODE TYPE="PLAYLIST" NAME=""[\s\S]*?<\/NODE>/, '')

          expect(lost(none, original)[0]?.find((l) => l.name === 'Peak time')?.gone).toBe(true)
        })

        it('nothing to say for a patch that matched no entry', () => {
          const other = withLists([entry('Other.aiff')], [], [])

          expect(lost(applyPatches(other, [patch()]), other)).toEqual([null])
        })
      })

      // By a later read the DJ may have deleted the playlist in Traktor: it names nothing any
      // more, and that is their doing, never a track the write lost.
      it('a playlist that is gone asks for nothing', () => {
        const { list, written } = converted()
        const { listed: _, ...rest } = list[0]
        const gone: TraktorExpect[] = [{ ...rest, lost: [{ id: 'gone', name: 'Deleted' }] }]

        expect(checkTraktor(written, gone, BOOT)[0]?.state).toBe('ok')
      })

      // The write itself left the collection without the playlist: nobody deleted it, and the
      // track is out of it until it is back.
      it('a playlist the write made vanish stays lost', () => {
        const { list, written } = converted()
        const { listed: _, ...rest } = list[0]
        const gone: TraktorExpect[] = [
          { ...rest, lost: [{ id: 'gone', name: 'Deleted', gone: true }] },
        ]

        expect(checkTraktor(written, gone, BOOT)[0]?.detail).toEqual({
          key: 'traktorPlaylistMissing',
          params: { playlist: 'Deleted' },
        })
      })

      it('a playlist the write took the entry out of is missed until it names it again', () => {
        const { list, written } = converted()
        const { listed, ...rest } = list[0]
        const at = written.lastIndexOf(`KEY="${KEY}"`)
        const broken = `${written.slice(0, at)}KEY="${KEY}x"${written.slice(at + KEY.length + 6)}`
        const lost: TraktorExpect[] = [{ ...rest, lost: listed }]

        expect(checkTraktor(broken, lost, BOOT)[0]?.detail).toEqual({
          key: 'traktorPlaylistMissing',
          params: { playlist: 'Peak time' },
        })
        expect(checkTraktor(written, lost, BOOT)[0]?.state).toBe('ok')
      })

      // The DJ's edit in the playlists field goes with the job and may take the track out on
      // purpose: the job's list rules then.
      it('a playlist the job took the track out of is not missed', () => {
        const { list, written } = converted()
        const at = written.lastIndexOf(`KEY="${KEY}"`)
        const broken = `${written.slice(0, at)}KEY="${KEY}x"${written.slice(at + KEY.length + 6)}`
        const house = [{ id: idOf(broken, 'House'), name: 'House' }]
        expect(
          checkTraktor(broken, [{ ...list[0], to: TO, playlists: house }], BOOT)[0]?.state,
        ).toBe('ok')
      })
    })

    it('a renamed entry is checked for the playlists too', () => {
      const { list: expects } = flush(nml(entry('Title.aiff')), [patch()])
      const doc = withLists([entry('Title.wav')], [KEY], [])
      const withPlaylists = expects.map((e) => ({ ...e, to: TO, playlists: asked(doc) }))
      expect(checkTraktor(doc, withPlaylists, BOOT)[0]?.detail).toEqual({
        key: 'traktorPlaylistMissing',
        params: { playlist: 'Peak time' },
      })
    })
  })

  it('a track the collection did not have produces no check', () => {
    const { list, written } = flush(nml(entry('Other.aiff')), [patch()])
    expect(list[0].before).toBeNull()
    expect(checkTraktor(written, list, BOOT)).toEqual([null])
  })

  // "Apple Music only": the conversion is recorded on a temp, then Music files it in its own
  // folder, where Traktor cannot follow (it renames FILE only). By design the entry stays on
  // the source, whose audio did not change, with its cues as they were.
  function landInMusic(collection: string, wrote?: string) {
    const temp = '/private/tmp/surco-x/Artist - Title.mp3'
    const media = '/Users/me/Music/Media/Music/Artist/Album/Artist - Title.mp3'
    beginNmlBatch()
    recordNmlPatch(
      {
        ...patch({ file: 'Title.flac', newFile: undefined }),
        outputVolume: '',
        outputDir: '/:private/:tmp/:surco-x/:',
        outputFile: 'Artist - Title.mp3',
      },
      { input: '/Volumes/Public/Musica/Artist/Title.flac', output: temp },
    )
    const followed = redirectNmlPatch(temp, media, {
      volume: '',
      dir: '/:Users/:me/:Music/:Media/:Music/:Artist/:Album/:',
      file: 'Artist - Title.mp3',
    })
    const patches = endNmlBatch().map((p) => ({
      ...p,
      volume: p.volume || BOOT,
      outputVolume: p.outputVolume || BOOT,
    }))
    expect(followed).toBe(false)
    return flush(collection, patches, wrote ?? applyPatches(collection, patches))
  }

  it('an entry left on the source by a conversion to Music is traktorOk', () => {
    const { list, written } = landInMusic(nml(withCue(entry('Title.flac'), '10000')))
    expect(checkTraktor(written, list, BOOT)).toEqual([
      { place: 'traktor', state: 'ok', detail: { key: 'traktorOk', params: { format: 'FLAC' } } },
    ])
  })

  it('an entry left on the source by a conversion to Music whose cues the write moved is traktorCuesChanged', () => {
    const moved = nml(withCue(entry('Title.flac'), '9949'))
    const { list, written } = landInMusic(nml(withCue(entry('Title.flac'), '10000')), moved)
    expect(checkTraktor(written, list, BOOT)).toEqual([
      { place: 'traktor', state: 'mismatch', detail: { key: 'traktorCuesChanged' } },
    ])
  })

  it('an entry left on the source by a conversion to Music whose cues the DJ moved since is traktorOk', () => {
    const { list } = landInMusic(nml(withCue(entry('Title.flac'), '10000')))
    expect(checkTraktor(nml(withCue(entry('Title.flac'), '9949')), list, BOOT)[0]?.state).toBe('ok')
  })

  it('an entry left on the source by a conversion to Music that is gone is traktorMissing', () => {
    const { list } = landInMusic(nml(withCue(entry('Title.flac'), '10000')))
    expect(checkTraktor(nml(entry('Other.flac')), list, BOOT)[0]?.detail.key).toBe('traktorMissing')
  })

  it('two entries on the WAV are traktorAmbiguous, never ok', () => {
    const { list, written } = flush(nml(entry('Title.aiff'), entry('Title.aiff')), [patch()])
    expect(checkTraktor(written, list, BOOT)[0]).toEqual({
      place: 'traktor',
      state: 'mismatch',
      detail: { key: 'traktorAmbiguous', params: { count: 2 } },
    })
  })

  // Traktor stores the internal disk by name; a patch built from the path leaves it empty.
  it('a patch on the boot volume matches the entry under its name', () => {
    const p = patch({ volume: '' })
    const list: TraktorExpect[] = [{ patch: p, before: 'Title.aiff' }]
    expect(checkTraktor(nml(entry('Title.wav', BOOT)), list, BOOT)[0]?.state).toBe('ok')
  })

  // Every collection write asks this, a tag sync or a rename included, and a big collection
  // takes a while to parse on the main process: a write that holds no cue must not pay for it.
  it('a write that holds no cue does not parse the written collection again', () => {
    const original = nml(withCue(entry('Title.aiff'), '1000'))
    const { before, cues } = matchedEntryFacts(original, [patch()])
    const written = applyPatches(original, [patch()])
    const matchAll = vi.spyOn(String.prototype, 'matchAll')
    try {
      expect(cuesWritten(written, [patch()], before, cues, BOOT)).toEqual([true])
      expect(matchAll).not.toHaveBeenCalled()
    } finally {
      matchAll.mockRestore()
    }
  })

  it('judges every track of the batch in order', () => {
    const a = patch()
    const b = patch({ file: 'B.aiff', newFile: 'B.wav' })
    const c = patch({ file: 'C.aiff', ...elsewhere })
    const original = nml(entry('Title.aiff'), entry('B.aiff'), entry('C.aiff'))
    const { before, cues } = matchedEntryFacts(original, [a, b, c])
    const written = applyPatches(original, [a])
    const kept = cuesWritten(written, [a, b, c], before, cues, BOOT)
    expect(
      checkTraktor(
        written,
        [a, b, c].map((p, i) => ({ patch: p, before: before[i], cuesKept: kept[i] })),
        BOOT,
      ).map((r) => r?.detail.key ?? null),
    ).toEqual(['traktorOk', 'traktorStillOld', 'traktorOk'])
  })
})

// A replace moves the entry to the file that took the old one's place, in another folder or
// volume. If the check looked only at the old folder it would call a moved entry missing, or
// let the old file be retired while Traktor still points at it and the DJ loses the track.
describe('a replace', () => {
  const NEW_DIR = '/:New/:'
  const replace = (over: Partial<NmlPatch> = {}): NmlPatch => ({
    volume: 'Public',
    dir: '/:Musica/:Artist/:',
    file: 'Song.mp3',
    relocates: true,
    outputVolume: 'Public',
    outputDir: NEW_DIR,
    outputFile: 'Song.aiff',
    ...over,
  })
  const twoCues = withCue(withCue(entry('Song.mp3'), '1000'), '2000')
  const cuesOf = (block: string) => matchedEntryFacts(nml(block), [replace()]).cues[0]
  const keptBy = (written: string, over: Partial<NmlPatch> = {}) =>
    cuesWritten(written, [replace(over)], ['Song.mp3'], [cuesOf(twoCues)], BOOT)[0]

  // The entry followed the file, so the old one can go.
  it('an entry moved whole to the new file is traktorOk', () => {
    const list: TraktorExpect[] = [{ patch: replace(), before: 'Song.mp3' }]
    expect(checkTraktor(nml(entry('Song.aiff', 'Public', NEW_DIR)), list, BOOT)).toEqual([
      { place: 'traktor', state: 'ok', detail: { key: 'traktorOk', params: { format: 'AIFF' } } },
    ])
  })

  // Retiring the old file now would leave Traktor with a track that does not exist.
  it('an entry still on the replaced file is traktorStillOld, so the old file is kept', () => {
    const list: TraktorExpect[] = [{ patch: replace(), before: 'Song.mp3' }]
    expect(checkTraktor(nml(entry('Song.mp3')), list, BOOT)).toEqual([stillOld('MP3')])
  })

  // The DJ would lose a hot cue they had set.
  it('an entry the write moved without a cue it had is traktorCuesChanged', () => {
    const moved = nml(withCue(entry('Song.aiff', 'Public', NEW_DIR), '1000'))
    const cuesKept = keptBy(moved)
    const list: TraktorExpect[] = [{ patch: replace(), before: 'Song.mp3', cuesKept }]
    expect(checkTraktor(moved, list, BOOT)[0]?.detail.key).toBe('traktorCuesChanged')
  })

  // The replacement kept the old file's own name, so old and new are the same place.
  it("a replace that landed on the old file's own path is judged by its one entry", () => {
    const p = replace({ outputDir: '/:Musica/:Artist/:', outputFile: 'Song.mp3' })
    const list: TraktorExpect[] = [{ patch: p, before: 'Song.mp3' }]
    expect(checkTraktor(nml(entry('Song.mp3')), list, BOOT)[0]?.detail.key).toBe('traktorOk')
  })

  // A title fixed in the tags must show in the entry that now stands for the track.
  it('reads the names from the entry at the new location', () => {
    const p = replace({ tags: { title: { from: 'Old', to: 'New' } } })
    const list: TraktorExpect[] = [{ patch: p, before: 'Song.mp3' }]
    const moved = entry('Song.aiff', 'Public', NEW_DIR).replace('TITLE="Title"', 'TITLE="Old"')
    expect(checkTraktor(nml(moved), list, BOOT)[0]?.detail).toEqual({
      key: 'traktorNameStale',
      params: { value: 'Old' },
    })
  })

  const keyOf = (block: string, over: Partial<NmlPatch> = {}, cuesKept?: boolean | null) =>
    checkTraktor(nml(block), [{ patch: replace(over), before: 'Song.mp3', cuesKept }], BOOT)[0]
  const moved = () => entry('Song.aiff', 'Public', NEW_DIR)

  // Two entries on the new file: retiring the old one could orphan either.
  it('more than one entry at the new location is traktorAmbiguous', () => {
    expect(keyOf(`${moved()}\n${moved()}`)?.detail).toEqual({
      key: 'traktorAmbiguous',
      params: { count: 2 },
    })
  })

  // Traktor knows neither file: the track is lost and nothing may be retired.
  it('neither the old nor the new entry is traktorMissing', () => {
    expect(keyOf(entry('Other.mp3'))?.detail.key).toBe('traktorMissing')
  })

  // The DJ dragged the download in first: the old entry stayed, so the old file must stay.
  it('the old entry still present beside one at the new location is traktorStillOld', () => {
    expect(keyOf(`${entry('Song.mp3')}\n${moved()}`)?.detail.key).toBe('traktorStillOld')
  })

  // Traktor stores the internal disk by name; an empty output volume means that disk.
  it('an empty output volume resolves to the boot volume', () => {
    const onBoot = entry('Song.aiff', BOOT, NEW_DIR)
    expect(keyOf(onBoot, { outputVolume: '' })?.detail.key).toBe('traktorOk')
  })

  // A case-insensitive volume still holds the old file under another spelling.
  it('an old entry spelled in another case is still traktorStillOld', () => {
    expect(keyOf(entry('SONG.MP3'))?.detail.key).toBe('traktorStillOld')
  })

  // With a cue shift the cues moved on purpose, so their positions are not compared here.
  it('a patch with a cueShift does not compare cue positions', () => {
    const shifted = { cueShift: { shiftMs: 50 } }
    expect(keyOf(moved(), shifted, keptBy(nml(moved()), shifted))?.detail.key).toBe('traktorOk')
  })
})

// The Traktor side of the bug a Retry hid: the entry moved onto the MP3 with every cue where it
// sat on the AIFF, 51 ms early, and the check said ok. What the conversion owes the cues is its
// own shift, whatever patch the write was handed; the write says whether it left them where
// they were.
describe('a conversion that owes the cues a shift', () => {
  const owed = (over: Partial<NmlPatch> = {}) => patch({ cueShift: { shiftMs: -51 }, ...over })
  const judged = (start: string, conversion: NmlPatch, handed: NmlPatch) => {
    const original = nml(withCue(entry('Title.aiff'), start))
    const { before, cues } = matchedEntryFacts(original, [handed])
    const written = applyPatches(original, [handed])
    const [unmoved] = cuesUnmoved(written, [handed], before, cues, BOOT)
    const list: TraktorExpect[] = [{ patch: conversion, before: before[0], cuesUnmoved: unmoved }]
    return checkTraktor(written, list, BOOT)[0]?.detail.key
  }

  it('a write that moved the entry but left its cues where they were is traktorCuesChanged', () => {
    expect(judged('2000', owed(), patch())).toBe('traktorCuesChanged')
  })

  it('a replace that moved the entry but left its cues where they were is traktorCuesChanged', () => {
    const replace = patch({
      newFile: undefined,
      relocates: true,
      outputVolume: 'Public',
      outputDir: '/:New/:',
      outputFile: 'Title.mp3',
    })
    expect(judged('2000', { ...replace, cueShift: { shiftMs: -51 } }, replace)).toBe(
      'traktorCuesChanged',
    )
  })

  it('a write that shifted them is traktorOk', () => {
    expect(judged('2000', owed(), owed())).toBe('traktorOk')
  })

  // Never a false alarm: without a known shift, or one too small to tell, nothing is judged.
  it('a conversion that owes no shift is not judged on its cues', () => {
    expect(judged('2000', patch(), patch())).toBe('traktorOk')
    expect(judged('2000', owed({ cueShift: { shiftMs: -0.4 } }), patch())).toBe('traktorOk')
  })

  // A head trim moves cues earlier and stops them at the start: one already there stays put.
  it('an entry whose only cue a trim cannot move is not judged', () => {
    const trim = owed({ cueShift: { shiftMs: 1000 } })
    expect(judged('0', trim, trim)).toBe('traktorOk')
  })

  // A grid is a phase within the beat: shifted by a whole beat it lands where it was.
  it('an entry whose only cue is a grid is not judged', () => {
    const grid =
      '</LOCATION><CUE_V2 NAME="AutoGrid" DISPL_ORDER="0" TYPE="4" START="100.000000" LEN="0.000000" REPEATS="-1" HOTCUE="-1"><GRID BPM="120.000000"></GRID></CUE_V2>'
    const original = nml(entry('Title.aiff').replace('</LOCATION>', grid))
    const beat = owed({ cueShift: { shiftMs: -500 } })
    const { before, cues } = matchedEntryFacts(original, [beat])
    const written = applyPatches(original, [beat])
    expect(written).toContain('START="100.000000"')
    expect(cuesUnmoved(written, [beat], before, cues, BOOT)).toEqual([false])
  })

  // The write could not take the new name: the entry stayed, and staying is judged elsewhere.
  it('an entry the write did not move is not judged on its cues', () => {
    const original = nml(withCue(entry('Title.aiff'), '2000'))
    const { before, cues } = matchedEntryFacts(original, [patch()])
    expect(cuesUnmoved(original, [patch()], before, cues, BOOT)).toEqual([null])
  })

  // Another entry already held the new name, with the same cue: the write left both alone, and
  // the one on the new name is not the entry it was asked to move.
  it('an entry left on the source beside one already on the new name is not judged', () => {
    const original = nml(withCue(entry('Title.aiff'), '2000'), withCue(entry('Title.wav'), '2000'))
    const { before, cues } = matchedEntryFacts(original, [patch()])
    const written = applyPatches(original, [patch()])
    expect(cuesUnmoved(written, [patch()], before, cues, BOOT)).toEqual([null])
  })
})
