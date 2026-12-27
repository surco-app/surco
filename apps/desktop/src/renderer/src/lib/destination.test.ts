import { describe, expect, it } from 'vitest'
import { DEFAULT_DECLICK } from '../../../shared/declick'
import type { NormalizeConfig, TrackMetadata } from '../../../shared/types'
import type { TrackItem } from '../types'
import {
  copyOutOfLibrary,
  DESTINATIONS,
  type ExportDestinationContext,
  exportDestination,
  exportReadiness,
  fromDestination,
  isLibraryRow,
  LIBRARY_DESTINATIONS,
  landsOnlyInMusic,
  looseFacets,
  neverToMusic,
  plannedWrite,
  toDestination,
} from './destination'
import { trackSignature } from './dirty'

describe('toDestination', () => {
  it('reads the stored booleans back as the single radio choice', () => {
    expect(toDestination(false, false, false)).toBe('folder')
    expect(toDestination(true, false, false)).toBe('appleMusic')
    expect(toDestination(false, false, false, true)).toBe('beside')
  })

  // FLAC can't be added to Apple Music, so the choice falls back to the always-valid
  // output folder regardless of what the booleans say.
  it('pins to the output folder while FLAC is the format', () => {
    expect(toDestination(true, true, false)).toBe('folder')
  })

  // Overwrite is its own axis (it rewrites the source in place), so it wins over every
  // other flag — including the FLAC pin and any library booleans left set.
  it('reports overwrite whenever the flag is set, regardless of the other booleans', () => {
    expect(toDestination(false, false, true)).toBe('overwrite')
    expect(toDestination(true, true, true, true)).toBe('overwrite')
  })

  // Beside-original writes a fresh file next to the source, so it is FLAC-proof — the
  // pin to the output folder must not eat the choice.
  it('keeps beside-original while FLAC is the format', () => {
    expect(toDestination(false, true, false, true)).toBe('beside')
  })
})

describe('fromDestination', () => {
  it('maps each choice onto the stored booleans', () => {
    expect(fromDestination('folder')).toEqual({
      addToAppleMusic: false,
      keepOutputCopy: true,
      overwriteOriginal: false,
      convertBesideOriginal: false,
    })
    expect(fromDestination('appleMusic')).toEqual({
      addToAppleMusic: true,
      keepOutputCopy: false,
      overwriteOriginal: false,
      convertBesideOriginal: false,
    })
  })

  it('picking a destination never turns Engine off', () => {
    for (const d of DESTINATIONS) expect(fromDestination(d)).not.toHaveProperty('addToEngineDj')
  })

  // Overwrite leaves nothing in the output folder and adds nothing to any library: the
  // source file itself is rewritten, so the library booleans are cleared.
  it('clears the library booleans and sets the overwrite flag for overwrite', () => {
    expect(fromDestination('overwrite')).toEqual({
      addToAppleMusic: false,
      keepOutputCopy: true,
      overwriteOriginal: true,
      convertBesideOriginal: false,
    })
  })

  // Beside-original is the non-destructive sibling of overwrite: a fresh copy next to
  // the source, nothing added to any library, the original never touched.
  it('sets only the beside flag for beside', () => {
    expect(fromDestination('beside')).toEqual({
      addToAppleMusic: false,
      keepOutputCopy: true,
      overwriteOriginal: false,
      convertBesideOriginal: true,
    })
  })

  // Round-tripping any choice through both functions must return it unchanged, which is
  // what guarantees Settings and the wizard never drift apart.
  it('round-trips every choice', () => {
    for (const d of DESTINATIONS) {
      const { addToAppleMusic, overwriteOriginal, convertBesideOriginal } = fromDestination(d)
      expect(toDestination(addToAppleMusic, false, overwriteOriginal, convertBesideOriginal)).toBe(
        d,
      )
    }
  })
})

function track(inputPath: string, over: Partial<TrackItem> = {}): TrackItem {
  const meta: TrackMetadata = {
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
  }
  return {
    id: 'a',
    inputPath,
    fileName: 'a',
    listLabel: 'a',
    query: '',
    status: 'idle',
    meta,
    ...over,
  }
}

const NO_NORMALIZE: NormalizeConfig = { mode: 'none', targetLufs: -14, truePeakDb: -1, peakDb: -1 }

describe('exportDestination', () => {
  const ctx = (over: Partial<ExportDestinationContext> = {}): ExportDestinationContext => ({
    item: track('/music/a.wav'),
    isMulti: false,
    picked: fromDestination('folder'),
    format: 'aiff',
    normalizeCfg: NO_NORMALIZE,
    declickCfg: DEFAULT_DECLICK,
    normalize: NO_NORMALIZE,
    declick: DEFAULT_DECLICK,
    destinationPicked: false,
    destination: 'folder',
    addToAppleMusic: false,
    formatPick: 'aiff',
    overwriteOriginal: false,
    convertBesideOriginal: false,
    macOS: true,
    outputDir: '/out',
    ...over,
  })

  // Exporting to the source's own format rewrites the original and renames it, so the
  // warning has to appear before the click, and only when no copy is made beside it.
  it('warns of an in-place edit only when the format is the source one and no copy is made', () => {
    const inPlace = exportDestination(
      ctx({ item: track('/music/a.wav'), format: 'wav', picked: fromDestination('overwrite') }),
    )
    expect(inPlace.willEditInPlace).toBe(true)
    expect(inPlace.inSourceFolder).toBe(true)
    const beside = exportDestination(
      ctx({ item: track('/music/a.wav'), format: 'wav', picked: fromDestination('beside') }),
    )
    expect(beside.willEditInPlace).toBe(false)
    expect(beside.inSourceFolder).toBe(true)
    const folder = exportDestination(ctx({ format: 'aiff' }))
    expect(folder.willEditInPlace).toBe(false)
    expect(folder.inSourceFolder).toBe(false)
  })

  it('flags only a lossless master overwritten with mp3 as lossy', () => {
    const picked = fromDestination('overwrite')
    expect(exportDestination(ctx({ picked, format: 'mp3' })).lossyOverwrite).toBe(true)
    expect(
      exportDestination(ctx({ picked, format: 'mp3', item: track('/music/a.mp3') })).lossyOverwrite,
    ).toBe(false)
    expect(exportDestination(ctx({ picked, format: 'wav' })).lossyOverwrite).toBe(false)
    expect(exportDestination(ctx({ format: 'mp3' })).lossyOverwrite).toBe(false)
  })

  it('exports only tags for one track already in the target format and never for a selection', () => {
    expect(
      exportDestination(ctx({ format: 'wav', item: track('/music/a.wav') })).tagsOnlyExport,
    ).toBe(true)
    expect(exportDestination(ctx({ format: 'aiff' })).tagsOnlyExport).toBe(false)
    expect(
      exportDestination(ctx({ format: 'wav', item: track('/music/a.wav'), isMulti: true }))
        .tagsOnlyExport,
    ).toBe(false)
  })

  // A batch without a hand-picked destination goes where Settings say, which is not always
  // where the open track goes; Apple Music only counts on macOS.
  it('uses the hand pick for a batch and otherwise reads the Settings', () => {
    expect(
      exportDestination(ctx({ destinationPicked: true, destination: 'beside' })).batchDestination,
    ).toBe('beside')
    expect(exportDestination(ctx({ addToAppleMusic: true, macOS: true })).batchDestination).toBe(
      'appleMusic',
    )
    expect(exportDestination(ctx({ addToAppleMusic: true, macOS: false })).batchDestination).toBe(
      'folder',
    )
    expect(
      exportDestination(ctx({ addToAppleMusic: true, formatPick: 'flac' })).batchDestination,
    ).toBe('folder')
    expect(
      exportDestination(ctx({ overwriteOriginal: true, convertBesideOriginal: true }))
        .batchDestination,
    ).toBe('overwrite')
  })
})

function onDisk(over: Partial<TrackItem> = {}): TrackItem {
  const read = track('/music/a.wav')
  return { ...read, diskSignature: trackSignature(read), fillSignature: 'filled', ...over }
}

describe('landsOnlyInMusic', () => {
  const settings = { addToAppleMusic: true, keepOutputCopy: false, addToEngineDj: true }
  const folder = { addToAppleMusic: false, keepOutputCopy: true }

  // A library row sends no destination: main reads Settings for it, and a row Music replaces
  // gets nothing for Engine DJ, so it lands only in Music whatever the editor's pick says.
  it('reads Settings and leaves Engine DJ out for a library row', () => {
    expect(
      landsOnlyInMusic({
        track: track('/m/a.wav', { programs: ['rekordbox'] }),
        picked: folder,
        settings,
        macOS: true,
        format: 'aiff',
        inPlace: false,
      }),
    ).toBe(true)
  })

  // A copy out of the library never goes to Music: it lands where its own destination says.
  it('keeps a copy out of the library out of Music, whatever Settings say', () => {
    expect(
      landsOnlyInMusic({
        track: track('/m/a.wav', { programs: ['rekordbox'] }),
        picked: { addToAppleMusic: true, keepOutputCopy: false },
        settings: { ...settings, addToEngineDj: false },
        macOS: true,
        format: 'aiff',
        inPlace: false,
        destination: 'folder',
      }),
    ).toBe(false)
  })

  it('gives a loose row the copy Engine DJ needs and its own pick', () => {
    const loose = { track: track('/m/a.wav'), macOS: true, format: 'aiff' as const, inPlace: false }
    expect(
      landsOnlyInMusic({
        ...loose,
        picked: { addToAppleMusic: true, keepOutputCopy: false },
        settings,
      }),
    ).toBe(false)
    expect(
      landsOnlyInMusic({
        ...loose,
        picked: folder,
        settings: { ...settings, addToEngineDj: false },
      }),
    ).toBe(false)
    expect(
      landsOnlyInMusic({
        ...loose,
        picked: { addToAppleMusic: true, keepOutputCopy: false },
        settings: { ...settings, addToEngineDj: false },
      }),
    ).toBe(true)
  })
})

describe('isLibraryRow', () => {
  it('gives the library button to a row a library uses, in a format it can keep', () => {
    expect(isLibraryRow(track('/m/a.flac', { programs: ['rekordbox'] }))).toBe(true)
    expect(isLibraryRow(track('/m/a.aiff', { held: 'listed' }))).toBe(true)
    expect(isLibraryRow(track('/m/a.aiff'))).toBe(false)
  })

  // A library that could not be checked proves nothing about a download: its row stays loose,
  // and main still keeps the file in place for a copy in its own format.
  it('leaves a row whose library could not be checked on the loose button', () => {
    expect(isLibraryRow(track('/m/a.aiff', { held: 'unverified' }))).toBe(false)
  })

  // Main converts a file with no format of its own (.opus) as a loose one, so its button is too.
  it('leaves a library file with no format of its own on the loose button', () => {
    expect(isLibraryRow(track('/m/a.opus', { programs: ['traktor'] }))).toBe(false)
  })
})

describe('neverToMusic', () => {
  // Nothing adds a library track to Music, unless Music already lists it.
  it('holds when every track is a library one Music does not list', () => {
    expect(neverToMusic([track('/m/a.flac', { programs: ['rekordbox'] })])).toBe(true)
    expect(neverToMusic([track('/m/a.flac', { fromAppleMusic: true })])).toBe(false)
    expect(neverToMusic([track('/m/a.flac', { programs: ['rekordbox'] }), track('/m/b.wav')])).toBe(
      false,
    )
  })

  // A file with no format of its own converts as a loose one, Music offer included.
  it('keeps the offer for a library file with no format of its own', () => {
    expect(neverToMusic([track('/m/a.opus', { programs: ['rekordbox'] })])).toBe(false)
  })
})

describe('plannedWrite', () => {
  const folder = { ...fromDestination('folder'), outputDir: '/out' }
  const write = (over: Partial<Parameters<typeof plannedWrite>[0]>) =>
    plannedWrite({
      track: track('/m/a.aiff'),
      format: 'aiff',
      picked: fromDestination('folder'),
      settings: folder,
      macOS: true,
      ...over,
    })

  // The destination is always honoured for a loose file: in its own format to the output
  // folder it is a copy there, the original left alone. Only a file already inside that
  // folder is updated where it is, or the copy would land on itself.
  it('copies a loose file in its own format to the output folder, unless it already lives there', () => {
    expect(write({})).toMatchObject({ library: false, inPlace: false, inSourceFolder: false })
    expect(write({ track: track('/out/sub/a.aiff') })).toMatchObject({
      library: false,
      inPlace: true,
    })
  })

  it('edits a loose file in place only by Edit the original, or in its own format beside nothing', () => {
    expect(write({ picked: fromDestination('overwrite'), format: 'wav' })).toMatchObject({
      inPlace: true,
      overwrites: true,
    })
    expect(write({ picked: fromDestination('beside') })).toMatchObject({
      inPlace: false,
      inSourceFolder: true,
    })
    expect(write({ picked: fromDestination('appleMusic') })).toMatchObject({ inPlace: true })
  })

  // A library track has no destination: kept in its format it is updated where it is, and
  // converted it is written in its own folder with the old file retired, whatever is picked.
  it('writes a library track in its own folder whatever destination is picked', () => {
    const rb = track('/m/a.flac', { programs: ['rekordbox'] })
    expect(write({ track: rb, format: 'flac' })).toMatchObject({ library: true, inPlace: true })
    expect(write({ track: rb, format: 'aiff', picked: fromDestination('beside') })).toMatchObject({
      library: true,
      inPlace: true,
      inSourceFolder: true,
    })
    expect(write({ track: track('/m/a.wav', { held: 'listed' }), format: 'wav' })).toMatchObject({
      library: true,
      inPlace: true,
    })
  })

  // ALAC goes in the track's own folder like any format, as main writes it, the old file retired.
  it('writes ALAC for a library track in its own folder', () => {
    expect(
      write({ track: track('/m/a.flac', { programs: ['rekordbox'] }), format: 'alac' }),
    ).toMatchObject({ library: true, inPlace: true, inSourceFolder: true })
  })

  // A Music entry the track already has is replaced through Music on a format change, as
  // main plans it: the new file lands where Music files it, not in the track's folder.
  it('sends a format change of a track Music holds by id to Music when Settings add there', () => {
    const music = track('/m/a.mp3', { fromAppleMusic: true, musicPersistentId: 'P1' })
    expect(
      write({
        track: music,
        format: 'aiff',
        settings: { ...fromDestination('appleMusic'), outputDir: '/out' },
      }),
    ).toMatchObject({ library: false, inPlace: false })
    expect(write({ track: music, format: 'aiff' })).toMatchObject({ library: true, inPlace: true })
  })

  // Music's replacement is the one file: Next to the original or Edit the original in Settings
  // do not add a second beside the first, as main plans it.
  it('writes one file for a Music replacement whatever Settings say about the original', () => {
    const music = track('/m/a.mp3', { fromAppleMusic: true, musicPersistentId: 'P1' })
    for (const facet of [{ convertBesideOriginal: true }, { overwriteOriginal: true }])
      expect(
        write({
          track: music,
          format: 'aiff',
          settings: { ...fromDestination('appleMusic'), ...facet, outputDir: '/out' },
        }),
      ).toMatchObject({ library: false, inPlace: false, inSourceFolder: false, overwrites: false })
  })
})

// The library button converting to another format (23/12): the DJ wanted an MP3 to send and
// "Convert" retired the AIFF. Next to the original and Output folder write a copy as a loose
// track with that destination would; only Replace in library does what the button did before.
describe('copyOutOfLibrary', () => {
  const rb = track('/m/a.aiff', { programs: ['rekordbox'] })

  it('copies a library track converted to another format where the pick says', () => {
    expect(copyOutOfLibrary(rb, 'mp3', 'beside')).toBe('beside')
    expect(copyOutOfLibrary(rb, 'mp3', 'folder')).toBe('folder')
  })

  // Apple Music would add a second entry of the same song, and Edit the original is what
  // Replace does: a copy goes to neither, so a pick carried over from a loose track lands beside.
  it('never sends the copy to Apple Music or over the original', () => {
    expect(copyOutOfLibrary(rb, 'mp3', 'appleMusic')).toBe('beside')
    expect(copyOutOfLibrary(rb, 'mp3', 'overwrite')).toBe('beside')
  })

  it('is no copy when Replace in library is picked, the format is kept or the track is loose', () => {
    expect(copyOutOfLibrary(rb, 'mp3', 'library')).toBeUndefined()
    expect(copyOutOfLibrary(rb, 'aiff', 'beside')).toBeUndefined()
    expect(copyOutOfLibrary(track('/m/a.aiff'), 'mp3', 'beside')).toBeUndefined()
  })

  // A batch sends a destination only when one was picked by hand, and its menu offers a
  // library track none yet: with no pick its job stays the library one it was.
  it('leaves a job with no destination the library job it was', () => {
    expect(copyOutOfLibrary(rb, 'mp3', undefined)).toBeUndefined()
  })

  it('offers next to the original first, then the output folder, then Replace in library', () => {
    expect(LIBRARY_DESTINATIONS).toEqual(['beside', 'folder', 'library'])
  })

  // Replace in library is no place for a loose file: a loose job under it reads Settings.
  it('gives Replace in library no facets of its own', () => {
    expect(looseFacets('library')).toBeUndefined()
    expect(looseFacets(undefined)).toBeUndefined()
    expect(looseFacets('beside')).toEqual(fromDestination('beside'))
  })
})

describe('plannedWrite for a library track converted to another format', () => {
  const rb = track('/m/a.aiff', { programs: ['rekordbox'] })
  const write = (destination: Parameters<typeof plannedWrite>[0]['destination']) =>
    plannedWrite({
      track: rb,
      format: 'mp3',
      picked: fromDestination('appleMusic'),
      settings: { ...fromDestination('appleMusic'), outputDir: '/out' },
      macOS: true,
      destination,
    })

  it('writes the copy as a loose track with that destination, the original untouched', () => {
    expect(write('beside')).toMatchObject({ library: false, inPlace: false, inSourceFolder: true })
    expect(write('folder')).toMatchObject({
      library: false,
      inPlace: false,
      inSourceFolder: false,
      overwrites: false,
    })
  })

  it('replaces the track in its own folder when Replace in library is picked', () => {
    expect(write('library')).toMatchObject({ library: true, inPlace: true, inSourceFolder: true })
  })
})

describe('exportDestination for a library track', () => {
  const ctx = (over: Partial<ExportDestinationContext> = {}): ExportDestinationContext => ({
    item: track('/music/a.flac', { programs: ['rekordbox'] }),
    isMulti: false,
    picked: fromDestination('overwrite'),
    format: 'mp3',
    normalizeCfg: NO_NORMALIZE,
    declickCfg: DEFAULT_DECLICK,
    normalize: NO_NORMALIZE,
    declick: DEFAULT_DECLICK,
    destinationPicked: false,
    destination: 'overwrite',
    addToAppleMusic: false,
    formatPick: 'mp3',
    overwriteOriginal: true,
    convertBesideOriginal: false,
    macOS: true,
    outputDir: '/out',
    ...over,
  })

  // The Edit the original notice describes a destination a library track does not have: its
  // copy never writes over the original, and Replace in library retires it whole.
  it('raises no Edit the original warning, whatever destination is picked', () => {
    expect(exportDestination(ctx()).lossyOverwrite).toBe(false)
    const plan = exportDestination(ctx({ destination: 'library' }))
    expect(plan.library).toBe(true)
    expect(plan.lossyOverwrite).toBe(false)
    expect(plan.willEditInPlace).toBe(true)
  })

  it('tells a loose same-format copy to the output folder from an edit in place', () => {
    const loose = exportDestination(
      ctx({ item: track('/music/a.wav'), format: 'wav', picked: fromDestination('folder') }),
    )
    expect(loose.library).toBe(false)
    expect(loose.willEditInPlace).toBe(false)
  })
})

describe('exportReadiness', () => {
  const ctx = (over: Partial<Parameters<typeof exportReadiness>[0]> = {}) => ({
    item: onDisk(),
    isMulti: false,
    picked: fromDestination('overwrite'),
    format: 'wav' as const,
    inLibrary: 'yes' as const,
    willEditInPlace: true,
    tagsOnlyExport: true,
    defaultOutputName: 'a',
    incomplete: false,
    batchAddsToMusic: false,
    batchTagsOnly: true,
    selectionHeld: true,
    library: false,
    asciiFileNames: false,
    ...over,
  })

  it('adds to Music only when an in-place edit of a file Music lacks would land there', () => {
    const base = ctx({
      picked: { ...fromDestination('folder'), addToAppleMusic: true },
      inLibrary: 'no',
    })
    expect(exportReadiness(base).addsToMusic).toBe(true)
    expect(exportReadiness({ ...base, inLibrary: 'yes' }).addsToMusic).toBe(false)
    expect(exportReadiness({ ...base, willEditInPlace: false }).addsToMusic).toBe(false)
    expect(exportReadiness({ ...base, format: 'aiff' }).addsToMusic).toBe(false)
    expect(
      exportReadiness({ ...base, item: { ...base.item, fromAppleMusic: true } }).addsToMusic,
    ).toBe(false)
    expect(exportReadiness({ ...base, isMulti: true }).addsToMusic).toBe(false)
  })

  // A library track is never newly added to Music from the convert button.
  it('never adds a library track to Music', () => {
    const base = ctx({
      picked: { ...fromDestination('folder'), addToAppleMusic: true },
      inLibrary: 'no',
      library: true,
    })
    expect(exportReadiness(base).addsToMusic).toBe(false)
  })

  // The footer goes quiet only when running would write nothing: the file already holds
  // the tags, nothing would be added to Music and no required field is empty.
  it('is up to date for one track whose file already holds it', () => {
    expect(exportReadiness(ctx()).upToDate).toBe(true)
    expect(exportReadiness(ctx({ incomplete: true })).upToDate).toBe(false)
    expect(exportReadiness(ctx({ tagsOnlyExport: false })).upToDate).toBe(false)
    expect(exportReadiness(ctx({ willEditInPlace: false })).upToDate).toBe(false)
    expect(
      exportReadiness(
        ctx({ item: track('/music/a.wav', { diskSignature: 's', fillSignature: 's' }) }),
      ).upToDate,
    ).toBe(false)
  })

  // A program that cannot follow a rename kept the file under its own name. Offering the same
  // rename again would rewrite the file and read every library on each press for nothing,
  // while a name the pattern gives anew is a rename worth trying.
  it('is up to date under the name a program kept, until the pattern gives another', () => {
    const held = onDisk({ nameHeld: 'Artist - Title' })
    expect(exportReadiness(ctx({ item: held, defaultOutputName: 'Artist - Title' })).upToDate).toBe(
      true,
    )
    expect(exportReadiness(ctx({ item: held, defaultOutputName: 'Other' })).upToDate).toBe(false)
    expect(exportReadiness(ctx({ defaultOutputName: 'Artist - Title' })).upToDate).toBe(false)
  })

  // The writer folds the name under «ASCII file names» and keeps a name equal to the one on
  // disk in either Unicode spelling. Judged on the raw pattern instead, a file already named
  // in plain letters kept asking for an update that renames nothing, and one with accents
  // looked done while the run would still rename it.
  it('judges the name by the one the writer would give the file', () => {
    const plain = onDisk({ fileName: 'Cafe del Mar' })
    expect(
      exportReadiness(ctx({ item: plain, defaultOutputName: 'Café del Mar', asciiFileNames: true }))
        .upToDate,
    ).toBe(true)
    expect(exportReadiness(ctx({ item: plain, defaultOutputName: 'Café del Mar' })).upToDate).toBe(
      false,
    )
    const accented = onDisk({ fileName: 'Café del Mar' })
    expect(
      exportReadiness(
        ctx({ item: accented, defaultOutputName: 'Café del Mar', asciiFileNames: true }),
      ).upToDate,
    ).toBe(false)
    const decomposed = onDisk({ fileName: 'Café del Mar'.normalize('NFD') })
    expect(
      exportReadiness(ctx({ item: decomposed, defaultOutputName: 'Café del Mar' })).upToDate,
    ).toBe(true)
    const held = onDisk({ fileName: 'Old', nameHeld: 'Café del Mar' })
    expect(
      exportReadiness(ctx({ item: held, defaultOutputName: 'Café del Mar', asciiFileNames: true }))
        .upToDate,
    ).toBe(true)
  })

  // The writer also cleans the name of what a disk cannot hold ("?" becomes "-", a device
  // name gets "_"). Judged on the raw pattern, a file the run already wrote as
  // "Where Are You-" kept asking for an update that renames nothing.
  it('judges the name by the one the writer would clean it to', () => {
    const cleaned = onDisk({ fileName: 'Where Are You-' })
    expect(
      exportReadiness(ctx({ item: cleaned, defaultOutputName: 'Where Are You?' })).upToDate,
    ).toBe(true)
    const device = onDisk({ fileName: 'Aux_' })
    expect(exportReadiness(ctx({ item: device, defaultOutputName: 'Aux' })).upToDate).toBe(true)
    const other = onDisk({ fileName: 'Where Are You' })
    expect(
      exportReadiness(ctx({ item: other, defaultOutputName: 'Where Are You?' })).upToDate,
    ).toBe(false)
  })

  it('is up to date for a selection by the batch memos, not by the open track', () => {
    const multi = ctx({ isMulti: true, tagsOnlyExport: false, willEditInPlace: false })
    expect(exportReadiness(multi).upToDate).toBe(true)
    expect(exportReadiness({ ...multi, batchAddsToMusic: true }).upToDate).toBe(false)
    expect(exportReadiness({ ...multi, incomplete: true }).upToDate).toBe(false)
    expect(exportReadiness({ ...multi, batchTagsOnly: false }).upToDate).toBe(false)
    expect(exportReadiness({ ...multi, selectionHeld: false }).upToDate).toBe(false)
  })
})
