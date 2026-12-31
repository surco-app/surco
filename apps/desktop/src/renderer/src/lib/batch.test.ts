import { describe, expect, it } from 'vitest'
import type { TrackMetadata } from '../../../shared/types'
import i18n from '../i18n'
import type { TrackItem, TrackStatus } from '../types'
import { buildLibraryIndex } from './appleMusicLibrary'
import {
  type BatchPick,
  type BatchSummary,
  batchFormats,
  batchKeepsFormats,
  batchUpdatesInPlace,
  batchWritePlace,
  batchWritesTagsOnly,
  canProcessTrack,
  convertGate,
  convertReadiness,
  eligibleForBatch,
  leavesListAfterBatch,
  leftOutForMissing,
  leftOutNote,
  offersSourceFormat,
  runDestination,
  stillCounted,
  summarizeBatch,
} from './batch'
import { isDialStale } from './dirty'
import { exportedPatch, restoredBackupPatch } from './export'

function track(id: string, status: TrackStatus, meta: Partial<TrackMetadata> = {}): TrackItem {
  return {
    id,
    inputPath: `/${id}.wav`,
    fileName: id,
    listLabel: meta.title ?? id,
    query: '',
    status,
    meta: {
      title: '',
      artist: '',
      album: '',
      albumArtist: '',
      year: '',
      genre: '',
      grouping: '',
      comment: '',
      trackNumber: '',
      discNumber: '',
      bpm: '',
      key: '',
      publisher: '',
      catalogNumber: '',
      remixArtist: '',
      ...meta,
    },
  }
}

describe('eligibleForBatch', () => {
  it('includes idle and previously failed tracks', () => {
    const tracks = [track('a', 'idle'), track('b', 'error')]
    expect(eligibleForBatch(tracks, [])).toEqual(['a', 'b'])
  })

  it('skips tracks already done or currently processing', () => {
    const tracks = [track('a', 'done'), track('b', 'processing'), track('c', 'idle')]
    expect(eligibleForBatch(tracks, [])).toEqual(['c'])
  })

  it('returns an empty list when nothing is pending', () => {
    expect(eligibleForBatch([track('a', 'done')], [])).toEqual([])
  })

  it('re-includes a done track edited since it was converted (stale)', () => {
    // After converting, the user fills a tag Discogs lacked (e.g. the year) across the
    // selection; the file no longer matches the editor, so "Convert all" must pick the
    // track up again rather than skip it as already done — otherwise the edit never lands.
    const stale = { ...track('a', 'done', { year: '2000' }), processedSignature: 'old-snapshot' }
    expect(eligibleForBatch([stale], [])).toEqual(['a'])
  })

  it('leaves out a convertible track that is missing a required field', () => {
    // The toolbar "Convert (N)" used to count and enable on status alone, so it offered a
    // batch that would only error the incomplete track. The batch now skips it (it stays
    // flagged in the list) — the same gate the single-track convert button enforces.
    const tracks = [track('a', 'idle', { artist: 'Alex' }), track('b', 'idle')]
    expect(eligibleForBatch(tracks, ['artist'])).toEqual(['a'])
  })
})

// "le falta Título, Artista" reads as a list cut short; the language's own list words say
// it as a sentence would ("Título y Artista", "Title and Artist"), and the verb agrees with
// how many fields are missing ("le faltan" for two, "le falta" for one).
describe('leftOutNote', () => {
  const gate = (fields: string[]) => ({ missing: { count: 1, fields }, mixed: false })
  const noteIn = async (language: string, fields: string[]) => {
    await i18n.changeLanguage(language)
    try {
      return leftOutNote(gate(fields), i18n.getFixedT(language), language)
    } finally {
      await i18n.changeLanguage('en')
    }
  }

  it.each([
    ['en', 'Title and Artist'],
    ['es', 'le faltan Título y Artista'],
    ['ca', 'li falten Títol i Artista'],
    ['de', 'ihm fehlen Titel und Künstler'],
    ['it', 'mancano Titolo e Artista'],
    ['pt-BR', 'faltam Título e Artista'],
  ])(
    'joins several missing fields with the %s list words and a plural verb',
    async (language, said) => {
      expect(await noteIn(language, ['title', 'artist'])).toContain(said)
    },
  )

  it('keeps the singular verb for one missing field', async () => {
    expect(await noteIn('es', ['artist'])).toContain('le falta Artista')
  })

  // Three tracks out, one of them holding its title: «les faltan Título y Artista» told the
  // user all three lacked a title, a claim the selection itself denied. When the tracks do
  // not all lack every named field, the fields read as alternatives, with the verb a single
  // field takes.
  it.each([
    ['es', '3 pistas se quedan fuera porque les falta Título o Artista'],
    ['en', '3 tracks left out, they have no Title or Artist'],
  ])(
    'joins the fields as alternatives in %s when the tracks lack different ones',
    async (language, said) => {
      const tracks = [track('a', 'idle'), track('b', 'idle'), track('c', 'idle', { title: 'Song' })]
      await i18n.changeLanguage(language)
      try {
        const gate = convertGate(tracks, ['title', 'artist'])
        expect(leftOutNote(gate, i18n.getFixedT(language), language)).toBe(said)
      } finally {
        await i18n.changeLanguage('en')
      }
    },
  )
})

describe('leftOutForMissing', () => {
  // "Convert 5 of 6" gave no reason, and the reason sat in the left-out track's own footer.
  // The count says how many a missing required field keeps out and which fields, in the
  // order Settings lists them; tracks out for their state are not this note's business.
  it('counts the tracks a missing required field keeps out and names the fields', () => {
    const tracks = [
      track('a', 'idle', { title: 'T', artist: 'A' }),
      track('b', 'idle', { title: 'T' }),
      track('c', 'idle'),
      track('d', 'done'),
    ]
    expect(leftOutForMissing(tracks, ['title', 'artist'])).toEqual({
      count: 2,
      fields: ['title', 'artist'],
      apart: true,
    })
  })

  // A big folder just dropped said "2,718 tracks are left out: Artist is missing" and counted
  // down as their tags arrived.
  it('leaves out of the count the tracks whose tags are still being read', () => {
    const reading = { ...track('a', 'idle', { title: 'T' }), loadingMeta: true }
    expect(leftOutForMissing([reading, track('b', 'idle', { title: 'T' })], ['artist'])).toEqual({
      count: 1,
      fields: ['artist'],
    })
  })
})

describe('convertGate', () => {
  // The header, the editor footer, ⌘⇧↵ and the palette each had their own answer to "what
  // does Convert do with this selection": the header converted 10 of 12 and named the two
  // out for a missing field, the footer refused all 12 for the same two, and only the
  // footer knew about Serato rows and mixed replace/add selections (06/11). One gate, read
  // by all of them, so the two buttons can't contradict each other over one selection.
  it('splits a selection into the rows ready to convert and why the rest stay out', () => {
    const tracks = [
      track('a', 'idle', { title: 'T', artist: 'A' }),
      track('b', 'idle', { title: 'T' }),
      { ...track('c', 'idle', { title: 'T', artist: 'A' }), programs: ['serato' as const] },
      track('d', 'done', { title: 'T', artist: 'A' }),
    ]
    const gate = convertGate(tracks, ['title', 'artist'])
    expect(gate.ready.map((t) => t.id)).toEqual(['a', 'c'])
    expect(gate.missing).toEqual({ count: 1, fields: ['artist'] })
    expect(gate.mixed).toBe(false)
  })

  // Serato follows a converted file to its new path and the cues travel inside the file, so a
  // track loaded from Serato converts like any other library track instead of staying out.
  it('counts Serato rows as ready to convert', () => {
    const tracks = [
      { ...track('s', 'idle', { title: 'T', artist: 'A' }), programs: ['serato' as const] },
      { ...track('v', 'idle', { title: 'T', artist: 'A' }), programs: ['virtualdj' as const] },
    ]
    const gate = convertGate(tracks, ['title', 'artist'])
    expect(gate.ready.map((t) => t.id)).toEqual(['s', 'v'])
    expect(eligibleForBatch(tracks, ['title', 'artist'])).toEqual(['s', 'v'])
    expect(leftOutNote(gate, i18n.getFixedT('en'), 'en')).toBeNull()
  })

  // A batch that would replace a library copy for some rows and add the others cannot be
  // honestly done by one click, so nothing is ready and the reason is the mix itself.
  it('holds the whole selection back when it mixes replacing a library copy with adding', () => {
    const index = buildLibraryIndex([{ title: 'Sunrise', artist: 'Halo', persistentId: 'PID2' }])
    const tracks = [
      track('a', 'idle', { title: 'Sunrise', artist: 'Halo' }),
      track('b', 'idle', { title: 'Unknown Song', artist: 'Nobody' }),
    ]
    const gate = convertGate(tracks, ['title', 'artist'], [], index)
    expect(gate.ready).toEqual([])
    expect(gate.mixed).toBe(true)
  })

  // A Music track is updated where it is: it neither replaces another copy nor is added. Read
  // by title, a song Music holds twice counted as ambiguous and held a WAV+AIFF pair back.
  it('leaves library tracks out of the replace or add decision', () => {
    const index = buildLibraryIndex([
      { title: 'Summer In Space', artist: '2 Fabiola', persistentId: 'PID1' },
      { title: 'Summer In Space', artist: '2 Fabiola', persistentId: 'PID2' },
    ])
    const music = (id: string, inputPath: string) => ({
      ...track(id, 'idle', { title: 'Summer In Space', artist: '2 Fabiola' }),
      inputPath,
      fromAppleMusic: true,
    })
    const tracks = [music('a', '/m/a.aiff'), music('b', '/m/b.wav')]
    const gate = convertGate(tracks, ['title', 'artist'], [], index)
    expect(gate.mixed).toBe(false)
    expect(gate.ready.map((t) => t.id)).toEqual(['a', 'b'])
  })

  it('still holds back loose tracks that mix replacing with adding beside a library track', () => {
    const index = buildLibraryIndex([{ title: 'Sunrise', artist: 'Halo', persistentId: 'PID2' }])
    const tracks = [
      track('a', 'idle', { title: 'Sunrise', artist: 'Halo' }),
      track('b', 'idle', { title: 'Unknown Song', artist: 'Nobody' }),
      { ...track('c', 'idle', { title: 'Other', artist: 'X' }), fromAppleMusic: true },
    ]
    expect(convertGate(tracks, ['title', 'artist'], [], index).mixed).toBe(true)
  })

  // The done menu's Convert is a deliberate re-run over converted tracks, so the
  // gate takes done rows too; the plain gate skipped them and the menu converted nothing.
  it('takes done tracks too when the run is a deliberate convert again', () => {
    const tracks = [
      track('a', 'idle', { title: 'T', artist: 'A' }),
      track('b', 'done', { title: 'T', artist: 'A' }),
      track('c', 'done', { title: 'T' }),
      track('d', 'processing', { title: 'T', artist: 'A' }),
    ]
    const gate = convertGate(tracks, ['title', 'artist'], [], null, true)
    expect(gate.ready.map((t) => t.id)).toEqual(['a', 'b'])
    expect(gate.missing).toEqual({ count: 1, fields: ['artist'] })
    expect(eligibleForBatch(tracks, ['title', 'artist'], [], true)).toEqual(['a', 'b'])
  })

  // Replace-vs-add is a question about a batch; a single track is never "mixed", and its
  // ambiguous match is handled where the single convert decides what to stamp.
  it('never calls a single track mixed', () => {
    const index = buildLibraryIndex([{ title: 'Sunrise', artist: 'Halo', persistentId: 'PID2' }])
    const gate = convertGate(
      [track('a', 'idle', { title: 'Sunrise', artist: 'Halo' })],
      ['title'],
      [],
      index,
    )
    expect(gate.ready.map((t) => t.id)).toEqual(['a'])
    expect(gate.mixed).toBe(false)
  })
})

describe('canProcessTrack', () => {
  // The keyboard shortcut and command palette must enforce the same gate as the
  // convert button, so a track with empty required fields can't slip through and
  // fail mid-process.
  it('allows converting an idle track whose required fields are filled', () => {
    expect(
      canProcessTrack(track('a', 'idle', { title: 'Gold', artist: 'Alex' }), ['title', 'artist']),
    ).toBe(true)
  })

  it('allows retrying a previously failed track', () => {
    expect(
      canProcessTrack(track('a', 'error', { title: 'Gold', artist: 'Alex' }), ['title', 'artist']),
    ).toBe(true)
  })

  it('blocks when a required field is empty', () => {
    expect(canProcessTrack(track('a', 'idle', { title: 'Gold' }), ['title', 'artist'])).toBe(false)
  })

  it('blocks tracks already done or currently processing', () => {
    expect(canProcessTrack(track('a', 'done', { title: 'x', artist: 'y' }), ['title'])).toBe(false)
    expect(canProcessTrack(track('a', 'processing', { title: 'x' }), ['title'])).toBe(false)
  })

  // A custom field marked required reads through the same resolution as the form: the
  // value the file carries counts, so a tagged track is not blocked by a field it fills.
  it('checks a required custom field against the value the file carries', () => {
    const fields = [{ key: 'vinylCondition', label: 'Estado del vinilo' }]
    const tagged = {
      ...track('a', 'idle', { title: 'x' }),
      foreignTags: [{ name: 'VINYLCONDITION', value: 'NM' }],
    }
    expect(canProcessTrack(tagged, ['title', 'vinylCondition'], fields)).toBe(true)
    expect(canProcessTrack(track('b', 'idle', { title: 'x' }), ['vinylCondition'], fields)).toBe(
      false,
    )
  })

  it('allows re-converting a done track edited since it was processed', () => {
    const stale = { ...track('a', 'done', { title: 'x', artist: 'y' }), processedSignature: 'old' }
    expect(canProcessTrack(stale, ['title', 'artist'])).toBe(true)
  })
})

describe('stillCounted', () => {
  const run = (over: Partial<BatchSummary> = {}): BatchSummary => ({
    converted: 1,
    skipped: 1,
    warned: 1,
    failed: 1,
    written: [],
    leftOut: [
      { id: 's', outcome: 'skipped', name: 's' },
      { id: 'f', outcome: 'failed', name: 'f' },
      { id: 'w', outcome: 'warned', name: 'w' },
    ],
    list: null,
    ...over,
  })
  const row = (id: string, over: Partial<TrackItem> = {}): TrackItem => ({
    ...track(id, 'error'),
    inFiles: true,
    ...over,
  })

  // The count leads to the files of its own run, so what failed before it is not in it.
  it('counts only the rows of the run', () => {
    expect(stillCounted(run(), 'failed', [row('f'), row('older')])).toBe(1)
  })

  it('counts a skipped row until its reason goes', () => {
    const skipped = row('s', { status: 'idle', skipReason: 'kept' })
    expect(stillCounted(run(), 'skipped', [skipped])).toBe(1)
    expect(stillCounted(run(), 'skipped', [{ ...skipped, skipReason: undefined }])).toBe(0)
  })

  // Converted again with nothing to warn about, it has gone from what the count leads to.
  it('counts a row with a warning until it has none', () => {
    const warned = row('w', { status: 'done', outcomes: [{ key: 'originalHeld', tone: 'warn' }] })
    expect(stillCounted(run(), 'warned', [warned])).toBe(1)
    expect(stillCounted(run(), 'warned', [{ ...warned, outcomes: undefined }])).toBe(0)
  })

  // Its own state is back to what it was, as only the copy of the library failed.
  it('counts as failed a row whose library copy was not updated', () => {
    const f = row('f', { status: 'done', outcomes: [{ key: 'libraryCopyFailed', tone: 'bad' }] })
    expect(stillCounted(run(), 'failed', [f])).toBe(1)
  })

  // With no row to tell of it, the count is what leads to its reason in Activity.
  it('goes on counting a row taken off the list before the run ended, until it is back and well', () => {
    const gone = run({ leftOut: [{ id: 'f', outcome: 'failed', name: 'f', gone: true }] })
    expect(stillCounted(gone, 'failed', [])).toBe(1)
    expect(stillCounted(gone, 'failed', [row('f')])).toBe(1)
    expect(stillCounted(gone, 'failed', [row('f', { status: 'done' })])).toBe(0)
    expect(stillCounted(gone, 'failed', [row('f', { inFiles: false })])).toBe(1)
  })

  // Its file can still be a row of a playlist, where the filter of Tracks does not show it.
  it('leaves out a row taken off Tracks after a run of Tracks, not after one of a playlist', () => {
    const rows = [row('f', { inFiles: false })]
    const playlist = { id: 'p', name: 'Techno', folders: [] }
    expect(stillCounted(run(), 'failed', rows)).toBe(0)
    expect(stillCounted(run({ list: { source: 'virtualdj', playlist } }), 'failed', rows)).toBe(1)
  })
})

describe('summarizeBatch', () => {
  // After a batch the user needs to know the outcome without scanning the list,
  // so the run is reduced to how many converted, were skipped and failed.
  it('counts converted and failed tracks', () => {
    expect(summarizeBatch(['converted', 'failed', 'converted'])).toEqual({
      converted: 2,
      skipped: 0,
      failed: 1,
    })
  })

  it('reports zero failures when every track converted', () => {
    expect(summarizeBatch(['converted', 'converted'])).toEqual({
      converted: 2,
      skipped: 0,
      failed: 0,
    })
  })

  // A skip past a file conflict is a deliberate no-op, not an error, so it must
  // not inflate the failure count the user reads as "something went wrong".
  it('counts a skipped track on its own, not as a failure', () => {
    expect(summarizeBatch(['converted', 'skipped', 'failed'])).toEqual({
      converted: 1,
      skipped: 1,
      failed: 1,
    })
  })
})

// The batch button says what the run will do, so it has to work it out the way the run
// does, track by track: the format each file really ends in, where it really goes, and
// whether a library already holds it. Every case here was once answered by a shortcut
// that read "Convert" over a batch that only rewrote tags, or the other way round.
describe('batchWritesTagsOnly', () => {
  const quiet = (): object => ({})
  const base = {
    outputFormat: 'aiff' as const,
    keepMp3Sources: false,
    overwriteOriginal: false,
    convertBesideOriginal: false,
    addToAppleMusic: false,
    outputDir: '/out',
  }
  const pick = (over: Partial<BatchPick> = {}): BatchPick => ({
    format: 'source',
    formatByHand: true,
    settings: base,
    macOS: true,
    ...over,
  })
  const wav = track('a', 'idle')
  const mp3 = { ...track('b', 'idle'), inputPath: '/b.mp3' }
  const flac = { ...track('f', 'idle'), inputPath: '/f.flac' }

  it('holds when every file keeps its format and is rewritten where it is', () => {
    expect(batchWritesTagsOnly([wav, mp3], pick({ destination: 'overwrite' }), quiet)).toBe(true)
    expect(
      batchWritesTagsOnly([wav], pick({ format: 'wav', destination: 'overwrite' }), quiet),
    ).toBe(true)
  })

  it('fails as soon as one file changes format', () => {
    expect(
      batchWritesTagsOnly([wav, mp3], pick({ format: 'wav', destination: 'overwrite' }), quiet),
    ).toBe(false)
  })

  // The selection's button and its done menu say Update by the one track's rule: every file
  // rewritten where it is in its own format, a filter or not.
  it('updates in place with a filter, where it is no tags-only write', () => {
    const normalized = (): object => ({ normalize: { mode: 'peak' } })
    expect(batchUpdatesInPlace([wav, mp3], pick({ destination: 'overwrite' }), normalized)).toBe(
      true,
    )
    expect(
      batchUpdatesInPlace([wav, mp3], pick({ format: 'wav', destination: 'overwrite' }), quiet),
    ).toBe(false)
  })

  it('fails when the audio is processed', () => {
    const normalized = (): object => ({ normalize: { mode: 'peak' } })
    expect(batchWritesTagsOnly([wav], pick({ destination: 'overwrite' }), normalized)).toBe(false)
  })

  it('fails next to the original, which always leaves a new file', () => {
    expect(batchWritesTagsOnly([wav], pick({ destination: 'beside' }), quiet)).toBe(false)
  })

  // The file is tagged where it is and then added: Music does not get a copy made for it.
  // A FLAC, which Music refuses, goes to the output folder as a copy like any loose file.
  it('holds for Apple Music, and fails once a FLAC is copied to the output folder instead', () => {
    expect(batchWritesTagsOnly([wav, mp3], pick({ destination: 'appleMusic' }), quiet)).toBe(true)
    expect(batchWritesTagsOnly([wav, mp3, flac], pick({ destination: 'appleMusic' }), quiet)).toBe(
      false,
    )
  })

  // The destination is honoured for a loose file: kept in its format it is copied into the
  // output folder, a new file there, so the run converts. One already in that folder is
  // tagged where it sits, or the copy would land on itself.
  it('fails for the output folder, where a loose file in its own format is copied, unless it already lives there', () => {
    expect(batchWritesTagsOnly([wav, mp3], pick({ destination: 'folder' }), quiet)).toBe(false)
    const inside = { ...wav, inputPath: '/out/a.wav' }
    expect(batchWritesTagsOnly([inside], pick({ destination: 'folder' }), quiet)).toBe(true)
  })

  // One verb for a mixed selection: Update only when every track is updated in place, Convert
  // as soon as one is converted, a loose copy or a library track changing format.
  it('says Update for a mixed selection only when every track is updated in place', () => {
    const fromRekordbox = { ...flac, programs: ['rekordbox' as const] }
    const insideOut = { ...wav, inputPath: '/out/a.wav' }
    const mixed = { destination: 'folder' as const, looseInSelection: true }
    expect(batchWritesTagsOnly([fromRekordbox, insideOut], pick(mixed), quiet)).toBe(true)
    expect(batchWritesTagsOnly([fromRekordbox, wav], pick(mixed), quiet)).toBe(false)
    expect(
      batchWritesTagsOnly(
        [fromRekordbox, insideOut],
        pick({ ...mixed, format: 'wav', looseInSelection: false }),
        quiet,
      ),
    ).toBe(false)
  })

  // A library track has no destination: kept in its format it is tagged where it is.
  it('holds for library tracks kept in their format, whatever destination is picked', () => {
    const fromRekordbox = { ...flac, programs: ['rekordbox' as const] }
    const held = { ...wav, held: 'listed' as const }
    expect(batchWritesTagsOnly([fromRekordbox, held], pick({ destination: 'folder' }), quiet)).toBe(
      true,
    )
  })

  // A destination nobody picked is not the one the selector shows for the open track: the
  // run reads Settings for it, so the label has to as well.
  it('reads the destination from Settings when none was picked by hand', () => {
    const toMusic = { ...base, addToAppleMusic: true }
    expect(batchWritesTagsOnly([wav], pick({ settings: toMusic }), quiet)).toBe(true)
    expect(batchWritesTagsOnly([wav], pick({ settings: base }), quiet)).toBe(false)
    const beside = { ...base, convertBesideOriginal: true }
    expect(batchWritesTagsOnly([wav], pick({ settings: beside }), quiet)).toBe(false)
  })

  // AIFF highlighted because it is the Settings default is not AIFF asked for: with "keep
  // MP3" on, the MP3s stay MP3 and only get their tags.
  it('holds for MP3s the keep setting leaves as they are under a default format', () => {
    const keeps = { ...base, keepMp3Sources: true, overwriteOriginal: true }
    const byDefault = pick({ format: 'aiff', formatByHand: false, settings: keeps })
    expect(batchWritesTagsOnly([mp3], byDefault, quiet)).toBe(true)
    expect(batchWritesTagsOnly([mp3, wav], byDefault, quiet)).toBe(false)
  })

  it('fails for the same MP3s once another format is picked by hand', () => {
    const keeps = { ...base, keepMp3Sources: true, overwriteOriginal: true }
    const byHand = pick({ format: 'wav', formatByHand: true, settings: keeps })
    expect(batchWritesTagsOnly([mp3], byHand, quiet)).toBe(false)
  })

  // A track opened from an Apple Music playlist keeps its own format until a format is
  // picked for it by hand.
  it('holds for Apple Music playlist tracks under a default format, and fails once one is picked', () => {
    const fromMusic = { ...wav, fromAppleMusic: true }
    const over = { ...base, overwriteOriginal: true }
    expect(
      batchWritesTagsOnly(
        [fromMusic],
        pick({ format: 'aiff', formatByHand: false, settings: over }),
        quiet,
      ),
    ).toBe(true)
    expect(
      batchWritesTagsOnly(
        [fromMusic],
        pick({ format: 'aiff', formatByHand: true, settings: over }),
        quiet,
      ),
    ).toBe(false)
  })

  // "Same as source" skips a file with no format of its own to stay in: it is not part of
  // what the run writes, so it does not decide the label.
  it('leaves out a file the run will skip', () => {
    const opus = { ...track('c', 'idle'), inputPath: '/c.opus' }
    expect(batchWritesTagsOnly([wav, opus], pick({ destination: 'overwrite' }), quiet)).toBe(true)
    expect(batchWritesTagsOnly([opus], pick({ destination: 'overwrite' }), quiet)).toBe(false)
  })

  it('fails with nothing to write', () => {
    expect(batchWritesTagsOnly([], pick({ destination: 'overwrite' }), quiet)).toBe(false)
  })
})

// The button names one format only when the run really writes one: a label read off the
// format picked or off Settings promised AIFF over MP3s the keep setting leaves as MP3.
describe('batchFormats', () => {
  const quiet = (): object => ({})
  const base = {
    outputFormat: 'aiff' as const,
    keepMp3Sources: false,
    overwriteOriginal: false,
    convertBesideOriginal: false,
    addToAppleMusic: false,
    outputDir: '/out',
  }
  const pick = (over: Partial<BatchPick> = {}): BatchPick => ({
    format: 'aiff',
    formatByHand: false,
    settings: base,
    macOS: true,
    ...over,
  })
  const flacA = { ...track('a', 'idle'), inputPath: '/a.flac' }
  const flacB = { ...track('b', 'idle'), inputPath: '/b.flac' }
  const mp3 = { ...track('m', 'idle'), inputPath: '/m.mp3' }
  const opus = { ...track('o', 'idle'), inputPath: '/o.opus' }

  it('resolves every track to the one format picked', () => {
    expect(batchFormats([flacA, flacB], pick(), quiet)).toEqual(['aiff'])
    expect(batchFormats([flacA, mp3], pick({ format: 'alac', formatByHand: true }), quiet)).toEqual(
      ['alac'],
    )
  })

  it('lists the MP3 the keep setting leaves as it is beside the format the rest take', () => {
    const keeps = { ...base, keepMp3Sources: true }
    expect(batchFormats([mp3, flacA], pick({ settings: keeps }), quiet).sort()).toEqual([
      'aiff',
      'mp3',
    ])
  })

  // The batch's button names what the run writes: an m4a analysed as ALAC is lossless and
  // converts with the rest, an AAC one stays as it is.
  it('lists an m4a measured as ALAC under the format the rest take and an AAC one as kept', () => {
    const keeps = { ...base, keepMp3Sources: true }
    const codecs: Record<string, string> = { '/l.m4a': 'alac', '/c.m4a': 'aac' }
    const measured = pick({ settings: keeps, codecOf: (path) => codecs[path] })
    const alac = { ...track('l', 'idle'), inputPath: '/l.m4a' }
    const aac = { ...track('c', 'idle'), inputPath: '/c.m4a' }
    expect(batchFormats([alac, flacA], measured, quiet)).toEqual(['aiff'])
    expect(batchFormats([aac, flacA], measured, quiet).sort()).toEqual(['aiff', 'alac'])
  })

  it('lists each format a mixed selection keeps under Same as source', () => {
    expect(batchFormats([flacA, mp3], pick({ format: 'source' }), quiet).sort()).toEqual([
      'flac',
      'mp3',
    ])
  })

  it('keeps a DJ library track in its own format under the Settings default, so organising a crate converts nothing', () => {
    const fromTraktor = { ...flacA, programs: ['traktor' as const] }
    expect(batchFormats([fromTraktor], pick(), quiet)).toEqual(['flac'])
    expect(batchFormats([fromTraktor], pick({ formatByHand: true }), quiet)).toEqual(['aiff'])
  })

  // With a loose track selected the menu is the loose one, so the format picked is theirs; a
  // library track travels along in its own. Alone, library tracks take the pick.
  it('keeps a library track in its own format beside a loose one, and converts it when only library tracks are picked', () => {
    const fromRekordbox = { ...flacA, programs: ['rekordbox' as const] }
    const byHand = { format: 'aiff' as const, formatByHand: true }
    expect(
      batchFormats([fromRekordbox, mp3], pick({ ...byHand, looseInSelection: true }), quiet).sort(),
    ).toEqual(['aiff', 'flac'])
    expect(batchFormats([fromRekordbox], pick(byHand), quiet)).toEqual(['aiff'])
  })

  it('leaves out a track the run skips, so it does not decide the label', () => {
    expect(batchFormats([flacA, opus], pick({ format: 'source' }), quiet)).toEqual(['flac'])
  })

  it('names nothing with nothing to write', () => {
    expect(batchFormats([], pick(), quiet)).toEqual([])
  })
})

// A rekordbox WAV and a rekordbox AIFF under an AIFF default both stay as they are, yet the
// button read AIFF and the DJ believed the WAV had been converted.
describe('batchKeepsFormats', () => {
  const quiet = (): object => ({})
  const pick = (over: Partial<BatchPick> = {}): BatchPick => ({
    format: 'aiff',
    formatByHand: false,
    settings: {
      outputFormat: 'aiff',
      keepMp3Sources: false,
      overwriteOriginal: false,
      convertBesideOriginal: false,
      addToAppleMusic: false,
      outputDir: '/out',
    },
    macOS: true,
    ...over,
  })
  const wav = { ...track('w', 'idle'), inputPath: '/w.wav', programs: ['rekordbox' as const] }
  const aiff = { ...track('a', 'idle'), inputPath: '/a.aiff', programs: ['rekordbox' as const] }
  const looseWav = { ...track('l', 'idle'), inputPath: '/l.wav' }

  it('holds when every track the run writes stays in its own format', () => {
    expect(batchKeepsFormats([wav, aiff], pick(), quiet)).toBe(true)
  })

  it('fails when any track is converted', () => {
    expect(batchKeepsFormats([wav, looseWav], pick(), quiet)).toBe(false)
    expect(batchKeepsFormats([wav, aiff], pick({ formatByHand: true }), quiet)).toBe(false)
  })

  it('fails with nothing to write', () => {
    expect(batchKeepsFormats([], pick(), quiet)).toBe(false)
  })
})

// "Same as source" only does something a real format does not when the files differ: over
// two FLACs it is FLAC, a second name for one choice.
describe('offersSourceFormat', () => {
  const flacA = { ...track('a', 'idle'), inputPath: '/a.flac' }
  const flacB = { ...track('b', 'idle'), inputPath: '/b.FLAC' }
  const mp3 = { ...track('m', 'idle'), inputPath: '/m.mp3' }
  const aif = { ...track('c', 'idle'), inputPath: '/c.aif' }
  const aiff = { ...track('d', 'idle'), inputPath: '/d.aiff' }

  it('is held back over files that all share one format', () => {
    expect(offersSourceFormat([flacA, flacB], 'aiff')).toBe(false)
    expect(offersSourceFormat([aif, aiff], 'aiff')).toBe(false)
  })

  // A dot in a folder name is no extension: files without one share a single "format".
  it('reads a file with no extension as one format, whatever its folder is called', () => {
    const bare = { ...track('e', 'idle'), inputPath: '/Mix.2024/intro' }
    const other = { ...track('g', 'idle'), inputPath: '/Set.v2/outro' }
    expect(offersSourceFormat([bare, other], 'aiff')).toBe(false)
  })

  it('is offered once the files have more than one format', () => {
    expect(offersSourceFormat([flacA, mp3], 'aiff')).toBe(true)
  })

  // Settings may already say Same as source: the menu must still show it, checked.
  it('stays offered while it is the format in use', () => {
    expect(offersSourceFormat([flacA, flacB], 'source')).toBe(true)
  })
})

// A selection of library tracks gets the one track's button (single y multi homogéneos):
// converted to another format each one is a copy next to the original unless the menu says
// otherwise, since a batch Convert retired every AIFF a crate used (23/12). Beside a loose
// track the menu is the loose one, so only its picks reach the run.
describe('a selection of library tracks converted to another format', () => {
  const quiet = {}
  const pick = (over: Partial<BatchPick> = {}): BatchPick => ({
    format: 'mp3',
    formatByHand: true,
    settings: {
      outputFormat: 'aiff',
      keepMp3Sources: false,
      overwriteOriginal: false,
      convertBesideOriginal: false,
      addToAppleMusic: false,
      outputDir: '/out',
    },
    macOS: true,
    ...over,
  })
  const aiff = {
    ...track('a', 'idle'),
    inputPath: '/crate/a.aiff',
    programs: ['rekordbox' as const],
  }

  it('writes a copy next to the original when nothing was picked, and leaves the AIFF where it is', () => {
    expect(batchWritePlace(aiff, pick(), quiet)).toEqual({ inPlace: false, inSourceFolder: true })
  })

  it('follows the pick the menu shows: the output folder, or Replace in library', () => {
    expect(batchWritePlace(aiff, pick({ destination: 'folder' }), quiet)).toEqual({
      inPlace: false,
      inSourceFolder: false,
    })
    expect(batchWritePlace(aiff, pick({ destination: 'library' }), quiet)).toEqual({
      inPlace: true,
      inSourceFolder: true,
    })
  })

  it('takes the menu default for a loose pick carried over that the library menu does not show', () => {
    expect(runDestination(false, 'overwrite')).toBe('beside')
    expect(runDestination(false, 'appleMusic')).toBe('beside')
    expect(runDestination(false, undefined)).toBe('beside')
    expect(runDestination(false, 'folder')).toBe('folder')
    expect(runDestination(false, 'library')).toBe('library')
  })

  // The loose menu has no Replace in library: carried into it the pick would leave nothing
  // checked, and the loose tracks would go where Settings say while the menu said nowhere.
  it('drops Replace in library beside a loose track, which then goes where Settings say', () => {
    expect(runDestination(true, 'library')).toBeUndefined()
    expect(runDestination(true, undefined)).toBeUndefined()
    expect(runDestination(true, 'overwrite')).toBe('overwrite')
  })
})

// Ten converted tracks given a new loudness target together must be offered again: the
// batch took them for finished and there was no way to apply the change.
describe('a converted track whose own dial changed', () => {
  const loud = (targetLufs: number) =>
    ({ mode: 'loudness', targetLufs, truePeakDb: -1, peakDb: -1 }) as const
  const redialled = {
    ...track('a', 'done', { title: 'x', artist: 'y' }),
    processedNormalize: loud(-14),
    normalize: loud(-9),
  }
  const untouched = {
    ...track('b', 'done', { title: 'x', artist: 'y' }),
    processedNormalize: loud(-14),
  }

  it('can be converted again from the shortcut', () => {
    expect(canProcessTrack(redialled, [])).toBe(true)
    expect(canProcessTrack(untouched, [])).toBe(false)
  })

  it('enters a batch, and the one left as it was stays out', () => {
    expect(eligibleForBatch([redialled, untouched], [])).toEqual(['a'])
    expect(convertGate([redialled, untouched], []).ready.map((t) => t.id)).toEqual(['a'])
  })
})

// "Clear the list when a batch finishes" takes the finished tracks away. Anything the DJ
// still has to look at or act on must stay: once the row is gone there is nowhere left
// that says it.
describe('leavesListAfterBatch', () => {
  const done = { ...track('a', 'done', { title: 'x' }), outputPath: '/out/a.aiff' }

  it('lets go of a converted track with nothing left to say', () => {
    expect(leavesListAfterBatch(done)).toBe(true)
    expect(leavesListAfterBatch({ ...done, verification: { status: 'ok', checks: [] } })).toBe(true)
  })

  it('keeps a track whose check did not add up, is still running or waits for a DJ app', () => {
    for (const status of ['mismatch', 'checking', 'pending'] as const)
      expect(leavesListAfterBatch({ ...done, verification: { status, checks: [] } })).toBe(false)
  })

  // The row is where "Add to Apple Music" can be tried again.
  it('keeps a track Apple Music refused', () => {
    expect(leavesListAfterBatch({ ...done, musicStatus: 'error' })).toBe(false)
  })

  // Its row is where the warning is read, and there would be none.
  it('keeps a track that converted with a warning, not one with a neutral note', () => {
    const noted = (tone: 'warn' | 'neutral') =>
      leavesListAfterBatch({ ...done, outcomes: [{ key: 'normalizeSkipped', tone }] })
    expect(noted('warn')).toBe(false)
    expect(noted('neutral')).toBe(true)
  })

  // A tag fixed while the batch was still running has not been written anywhere yet.
  it('keeps a track edited since it converted', () => {
    expect(leavesListAfterBatch({ ...done, processedSignature: 'before-the-edit' })).toBe(false)
  })

  it('keeps a track that did not finish', () => {
    expect(leavesListAfterBatch(track('b', 'error'))).toBe(false)
    expect(leavesListAfterBatch(track('c', 'idle'))).toBe(false)
  })
})

describe('convertReadiness', () => {
  const tr = i18n.getFixedT('en')
  const ctx = (item: TrackItem, over: Partial<Parameters<typeof convertReadiness>[0]> = {}) => ({
    isMulti: false,
    resolvedMeta: item.meta,
    requiredFields: ['title', 'artist'],
    multiGate: null,
    againLeftOut: null,
    tr,
    language: 'en',
    ...over,
  })

  // The convert button is disabled while a required field is empty, so the reason has to
  // be readable from the editor itself: the first empty field gets focus and the tooltip
  // names every one.
  it('names the empty required fields of a single track and points at the first', () => {
    const r = convertReadiness(ctx(track('a', 'idle', { title: 'T' })))
    expect(r.incomplete).toBe(true)
    expect(r.firstMissing).toBe('artist')
    expect(r.incompleteReason).toBe('Missing required fields: Artist')
    expect(r.otherSummary).toBe('Missing Artist')
  })

  it('reports a complete single track as ready', () => {
    const r = convertReadiness(ctx(track('a', 'idle', { title: 'T', artist: 'A' })))
    expect(r.incomplete).toBe(false)
    expect(r.firstMissing).toBeUndefined()
    expect(r.incompleteReason).toBeUndefined()
    expect(r.otherSummary).toBeUndefined()
  })

  it('takes the selection gate for a multi selection', () => {
    const tracks = [track('a', 'idle', { title: 'T' }), track('b', 'idle', { title: 'T' })]
    const multiGate = convertGate(tracks, ['title', 'artist'])
    const r = convertReadiness(
      ctx(tracks[0], { isMulti: true, multiGate, againLeftOut: 'two out' }),
    )
    expect(r.incomplete).toBe(true)
    expect(r.firstMissing).toBe('artist')
    expect(r.incompleteReason).toBe('two out')
    expect(r.otherSummary).toBeUndefined()
  })

  it('is not incomplete for a multi selection with nothing left out', () => {
    const r = convertReadiness(ctx(track('a', 'idle'), { isMulti: true, againLeftOut: null }))
    expect(r.incomplete).toBe(false)
    expect(r.incompleteReason).toBeUndefined()
  })

  it('gives no field to fill when the selection mixes replacing and adding', () => {
    const multiGate = { ...convertGate([], ['title']), mixed: true }
    multiGate.missing = { count: 1, fields: ['title'] }
    const r = convertReadiness(ctx(track('a', 'idle'), { isMulti: true, multiGate }))
    expect(r.firstMissing).toBeUndefined()
  })
})

// Nothing in the file changes between two tries, so the measure fails again, and each one cost
// an MP3 rewritten in place another generation.
describe('a track whose loudness could not be measured', () => {
  const loudness = { mode: 'loudness' as const, targetLufs: -9, truePeakDb: -1, peakDb: -1 }
  const base = { ...track('a', 'idle'), normalize: loudness }
  const skipped: TrackItem = {
    ...base,
    ...exportedPatch(
      base,
      { outputPath: base.inputPath, inPlace: true, normalizeSkipped: true },
      loudness,
    ),
  }
  const other = track('b', 'idle')

  it('stays pending but out of a plain batch', () => {
    expect(isDialStale(skipped)).toBe(true)
    expect(eligibleForBatch([skipped, other], [])).toEqual(['b'])
    expect(convertGate([skipped, other], []).ready).toEqual([other])
  })

  it('is tried again when asked for by itself or converted again', () => {
    expect(canProcessTrack(skipped, [])).toBe(true)
    expect(eligibleForBatch([skipped], [])).toEqual(['a'])
    expect(eligibleForBatch([skipped, other], [], [], true)).toEqual(['a', 'b'])
  })

  it('goes back in with another target, another edit or another file', () => {
    const quieter = { ...skipped, normalize: { ...loudness, targetLufs: -14 } }
    const edited = { ...skipped, meta: { ...skipped.meta, genre: 'House' } }
    const restored = { ...skipped, ...restoredBackupPatch(skipped, undefined, { trashedAt: 1 }) }
    for (const t of [quieter, edited, restored])
      expect(eligibleForBatch([t, other], [])).toEqual(['a', 'b'])
  })
})
