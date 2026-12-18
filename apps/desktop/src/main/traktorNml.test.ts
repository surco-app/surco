// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readTraktorMarkers } from './traktor4'
import { buildTraktorTree, traktorCue } from './traktor4Fixture'
import {
  applyPatches,
  attr,
  cuesToXml,
  cuesUnmoved,
  detachedOutputPaths,
  entryStates,
  escapeAttr,
  findEntries,
  matchedEntryFiles,
  matchedPatchCount,
  type NmlPatch,
  refreshedCoverIds,
  removeFromNml,
  replaceDuplicateInNml,
  spareEditedEntries,
  stayedRelocations,
  traktorDisksOf,
  volumeOf,
} from './traktorNml'

const NML = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<NML VERSION="19">
<COLLECTION ENTRIES="2">
<ENTRY MODIFIED_DATE="2026/7/26" TITLE="Uno" ARTIST="A">
<LOCATION DIR="/:Musica/:" FILE="uno.aiff" VOLUME="Macintosh HD"></LOCATION>
</ENTRY>
<ENTRY MODIFIED_DATE="2026/7/26" TITLE="Dos" ARTIST="B">
<LOCATION DIR="/:Musica/:" FILE="dos.flac" VOLUME="Macintosh HD"></LOCATION>
</ENTRY>
</COLLECTION>
</NML>`

describe('findEntries', () => {
  // El emparejado por ruta necesita VOLUME+DIR+FILE de cada ENTRY, y los índices
  // exactos del bloque para poder sustituirlo sin tocar el resto del documento.
  it('reads each entry location and its span in the text', () => {
    const entries = findEntries(NML)

    expect(entries).toHaveLength(2)
    expect(entries[0].file).toBe('uno.aiff')
    expect(entries[0].dir).toBe('/:Musica/:')
    expect(entries[0].volume).toBe('Macintosh HD')
    expect(NML.slice(entries[0].start, entries[0].end)).toContain('TITLE="Uno"')
    expect(NML.slice(entries[0].start, entries[0].end)).not.toContain('TITLE="Dos"')
  })

  // Un NML sin colección (o con una vacía) es válido: no hay nada que emparejar.
  it('returns nothing for a collection with no entries', () => {
    expect(findEntries('<NML VERSION="19"><COLLECTION ENTRIES="0"></COLLECTION></NML>')).toEqual([])
  })
})

describe('cuesToXml', () => {
  // La traducción binario→XML es la pieza nueva: el fichero guarda un árbol y el NML
  // elementos <CUE_V2>. START va en milisegundos con 6 decimales, como escribe Traktor.
  it('emits one CUE_V2 element per marker, with millisecond positions', () => {
    const tree = buildTraktorTree([traktorCue('Drop', 0, 79672.64, 1)])

    const xml = cuesToXml(tree)

    expect(xml).toContain('<CUE_V2')
    expect(xml).toContain('NAME="Drop"')
    expect(xml).toContain('HOTCUE="1"')
    expect(xml).toContain('START="79672.640000"')
  })

  // A cue name comes from the file, where a stray control byte or a broken UTF-16 pair is
  // just data. In the collection it would make the whole document ill-formed XML 1.0, and
  // a collection Traktor refuses to parse loses every track, not one cue name.
  it('drops characters XML 1.0 forbids from a cue name', () => {
    const tree = buildTraktorTree([traktorCue('D\u0001r\u000Bo\u001Fp', 0, 1000, 1)])

    expect(cuesToXml(tree)).toContain('NAME="Drop"')
    expect(escapeAttr('a\uFFFEb\uFFFFc\uD800d & e')).toBe('abcd &amp; e')
  })

  // Un árbol sin marcadores no debe producir un CUE_V2 vacío que Traktor luego lea
  // como un cue en el segundo 0.
  it('emits nothing for a tree with no markers', () => {
    expect(cuesToXml(buildTraktorTree([]))).toBe('')
  })

  // Varios marcadores, incluido el grid (TYPE=4): salen todos, en orden, y el grid
  // conserva su valor tal cual — es fase, no una posición que haya que corregir.
  it('emits every marker including the grid anchor, with its GRID child', () => {
    const xml = cuesToXml(
      buildTraktorTree([traktorCue('AutoGrid', 4, 143.38, 0), traktorCue('Drop', 0, 79672.64, 1)]),
      134.87,
    )

    expect(xml.match(/<CUE_V2/g)).toHaveLength(2)
    expect(xml).toContain('TYPE="4"')
    expect(xml).toContain('START="143.380000"')
    expect(xml).toContain('<GRID BPM="134.870000">')
  })

  // El BPM se formatea igual que START: 6 decimales, como escribe Traktor.
  it('formats the GRID BPM with six decimals', () => {
    const xml = cuesToXml(buildTraktorTree([traktorCue('AutoGrid', 4, 143.38, 0)]), 128)

    expect(xml).toContain('<GRID BPM="128.000000">')
  })

  // Un marcador que no es grid nunca lleva hijo GRID, tenga o no bpm disponible.
  it('does not add a GRID child to a non-grid marker', () => {
    const xml = cuesToXml(buildTraktorTree([traktorCue('Drop', 0, 79672.64, 1)]), 128)

    expect(xml).not.toContain('<GRID')
  })

  // Sin bpm utilizable, un TYPE=4 sin GRID es una ancla muerta que Traktor
  // descarta en silencio (ground truth: _grid_anchors salta TYPE=4 sin GRID o
  // con BPM<=0). Escribirlo igual daría la falsa impresión de que la rejilla
  // quedó guardada. Mejor no emitir el marcador que emitir uno que parece
  // válido y no lo es.
  it('omits the grid marker entirely when no usable bpm is available', () => {
    const xml = cuesToXml(
      buildTraktorTree([traktorCue('AutoGrid', 4, 143.38, 0), traktorCue('Drop', 0, 79672.64, 1)]),
    )

    expect(xml.match(/<CUE_V2/g)).toHaveLength(1)
    expect(xml).not.toContain('TYPE="4"')
    expect(xml).toContain('NAME="Drop"')
  })

  // bpm no finito o <= 0 cuenta como "no utilizable", igual que ausente.
  it('omits the grid marker when bpm is zero, negative, or non-finite', () => {
    const tree = buildTraktorTree([traktorCue('AutoGrid', 4, 143.38, 0)])

    expect(cuesToXml(tree, 0)).not.toContain('TYPE="4"')
    expect(cuesToXml(tree, -5)).not.toContain('TYPE="4"')
    expect(cuesToXml(tree, Number.NaN)).not.toContain('TYPE="4"')
    expect(cuesToXml(tree, Number.POSITIVE_INFINITY)).not.toContain('TYPE="4"')
  })
})

describe('readTraktorMarkers', () => {
  // La lectura comparte recorrido con shiftTraktorCues: un árbol que no es TRMD (o
  // viene corrupto) no debe lanzar, sino declarar que no hay marcadores que copiar.
  it('returns nothing for a tree that is not a valid TRMD', () => {
    expect(readTraktorMarkers(new Uint8Array([1, 2, 3, 4]))).toEqual([])
  })

  it('reads each marker back out of the tree', () => {
    const markers = readTraktorMarkers(buildTraktorTree([traktorCue('Drop', 0, 79672.64, 1)]))

    expect(markers).toHaveLength(1)
    expect(markers[0]).toMatchObject({ name: 'Drop', type: 0, hotcue: 1 })
    expect(markers[0].startMs).toBeCloseTo(79672.64)
  })
})

// Reported 07/09/2026, found by diffing the user's own backup against the collection
// Surco had written: the ONLY substantive change in the whole file was the grid tempo,
// 141.999619 -> 142.000000. Traktor had analysed the track to six decimals; meta.bpm is
// the rounded text of the BPM tag, and writing it over the analysed figure retunes the
// beatgrid. At 142 BPM that 0.000381 drifts about 7 ms across a five-minute track, which
// is the far end of the grid walking off the beat.
describe('grid tempo already in the collection', () => {
  const WITH_GRID = `<NML VERSION="20"><COLLECTION ENTRIES="1">
<ENTRY TITLE="Uno"><LOCATION DIR="/:M/:" FILE="uno.mp3" VOLUME="HD"></LOCATION>
<CUE_V2 NAME="AutoGrid" DISPL_ORDER="0" TYPE="4" START="10.187472" LEN="0.000000" REPEATS="-1" HOTCUE="-1"><GRID BPM="141.999619"></GRID></CUE_V2>
</ENTRY>
</COLLECTION></NML>`

  const tree = buildTraktorTree([traktorCue('AutoGrid', 4, 10.187472, -1)])

  it('keeps the analysed tempo instead of the rounded tag value', () => {
    const out = applyPatches(WITH_GRID, [
      { volume: 'HD', dir: '/:M/:', file: 'uno.mp3', cueTree: tree, bpm: 142 },
    ])

    expect(out).toContain('BPM="141.999619"')
    expect(out).not.toContain('BPM="142.000000"')
  })

  // An entry Traktor never analysed has no tempo of its own, so the tag is the only
  // figure available and still has to be written — otherwise the grid marker is dropped
  // for lack of a BPM and the DJ loses the anchor entirely.
  it('falls back to the tag when the entry carries no grid tempo', () => {
    const noGrid = WITH_GRID.replace('<GRID BPM="141.999619"></GRID>', '')

    const out = applyPatches(noGrid, [
      { volume: 'HD', dir: '/:M/:', file: 'uno.mp3', cueTree: tree, bpm: 142 },
    ])

    expect(out).toContain('BPM="142.000000"')
  })

  // Measured 29/10/2026 with Traktor Play 4.5.1: on quit Traktor writes TBPM into the file
  // as a whole number, 145 for a grid analysed at 144.855270. Saving the file again with
  // only a playlist change retuned the grid to 145.000000, a drift of ~374 ms by the end
  // of that 6:14 track. A tag that is the analysed tempo rounded is not the DJ's edit.
  it('keeps the analysed tempo when the tag is it rounded to a whole number', () => {
    const offBeat = WITH_GRID.replace('BPM="141.999619"', 'BPM="144.855270"')
    const out = applyPatches(offBeat, [
      { volume: 'HD', dir: '/:M/:', file: 'uno.mp3', cueTree: tree, bpm: 145 },
    ])

    expect(out).toContain('BPM="144.855270"')
    expect(out).not.toContain('BPM="145.000000"')
  })

  it('takes a tag that is close to the analysed tempo but not a rounding of it', () => {
    const offBeat = WITH_GRID.replace('BPM="141.999619"', 'BPM="144.855270"')
    const out = applyPatches(offBeat, [
      { volume: 'HD', dir: '/:M/:', file: 'uno.mp3', cueTree: tree, bpm: 144.5 },
    ])

    expect(out).toContain('BPM="144.500000"')
  })

  // Measured 29/10/2026 with Traktor Play 4.5.1: Traktor re-analysed a track and kept the
  // new grid in the collection only, while the file still carried an AutoGrid 51 ms off.
  // Converting it wrote the file's marker AND kept the collection's, two grid anchors a
  // fraction of a beat apart, which Traktor reads as a tempo change inside the first beat.
  // The collection is what Traktor plays from, so its grid is the one that stays.
  it('keeps the collection grid instead of adding a different one the file carries', () => {
    const stale = buildTraktorTree([
      traktorCue('AutoGrid', 4, 61.187472, -1),
      traktorCue('Drop', 0, 79672.64, 1),
    ])

    const out = applyPatches(WITH_GRID, [
      { volume: 'HD', dir: '/:M/:', file: 'uno.mp3', cueTree: stale, bpm: 142 },
    ])

    expect(out.match(/TYPE="4"/g)).toHaveLength(1)
    expect(out).toContain('START="10.187472"')
    expect(out).toContain('START="79672.640000"')
  })

  // The DJ retyping the BPM field is the one case where the tag SHOULD win: they are
  // telling Surco the analysed figure is wrong. Only a value that differs beyond the
  // rounding counts, or every track whose tag reads 142 would overwrite its own 141.9996.
  it('takes the tag when the DJ typed a genuinely different tempo', () => {
    const out = applyPatches(WITH_GRID, [
      { volume: 'HD', dir: '/:M/:', file: 'uno.mp3', cueTree: tree, bpm: 128 },
    ])

    expect(out).toContain('BPM="128.000000"')
  })
})

// Reported 07/09/2026 from a controlled A/B against AudioFinder on a real 8,321-entry
// collection: after one FLAC->MP3 conversion Surco left 8,320 unique paths for 8,321
// entries — one duplicate — while AudioFinder left none. Traktor indexes by path, so
// every conversion added another clone, and the DJ's own broken collection had the same
// track three times over. The cause is repointing: the FLAC's entry gets its FILE
// rewritten to .mp3, and if the collection already holds an entry for that .mp3 there
// are now two, the repointed one still carrying the FLAC's BITRATE and FILESIZE.
// Reported 10/09/2026: a converted AIFF showed 2 stars in Traktor where the DJ had set
// 5. The file's own POPM byte was correct — Traktor was reading the stars from the
// collection, which Surco never updated, so the ENTRY kept whatever RANKING it had from
// the last analysis. The collection wins over the file for a track already in the
// library, which is the whole reason this NML sync exists.
//
// Traktor stores stars in INFO@RANKING on the same 0-255 scale as its POPM frame, 51 per
// star (see shared/rating.ts, where that scale is already relied on for the file side).
describe('star rating in the collection', () => {
  const RATED = `<NML VERSION="20"><COLLECTION ENTRIES="1">
<ENTRY TITLE="Scratch"><LOCATION DIR="/:M/:" FILE="uno.aiff" VOLUME="HD"></LOCATION><INFO RANKING="102" BITRATE="1411000"></INFO></ENTRY>
</COLLECTION></NML>`

  const at = { volume: 'HD', dir: '/:M/:', file: 'uno.aiff' }

  it('writes the stars the DJ chose over the stale ranking', () => {
    const out = applyPatches(RATED, [{ ...at, ranking: 255 }])

    expect(out).toContain('RANKING="255"')
    expect(out).not.toContain('RANKING="102"')
  })

  // An ENTRY that never carried a rating still has to receive one, or setting stars on a
  // freshly imported track would silently do nothing.
  it('adds the ranking to an entry that has none', () => {
    const unrated = `<NML VERSION="20"><COLLECTION ENTRIES="1">
<ENTRY TITLE="Scratch"><LOCATION DIR="/:M/:" FILE="uno.aiff" VOLUME="HD"></LOCATION><INFO BITRATE="1411000"></INFO></ENTRY>
</COLLECTION></NML>`

    const out = applyPatches(unrated, [{ ...at, ranking: 153 }])

    expect(out).toContain('RANKING="153"')
    expect(out).toContain('BITRATE="1411000"')
  })

  // Undefined is not zero: most patches carry no rating at all, and those must leave the
  // DJ's existing stars exactly where they are rather than clearing them to unrated.
  it('leaves the ranking alone when the patch carries none', () => {
    const out = applyPatches(RATED, [at])

    expect(out).toContain('RANKING="102"')
  })
})

// Reported 10/09/2026, with the collection in hand: converting Scratch.flac to
// Scratch.mp3 while keeping both left TWO ENTRY blocks carrying the same AUDIO_ID and
// COVERARTID. That coupled their artwork — changing the FLAC's cover changed the MP3's —
// and Traktor stopped opening until those two attributes were stripped from the MP3
// entry. Traktor identifies a track by AUDIO_ID and hangs its artwork off COVERARTID, so
// two files sharing them are one track as far as it is concerned.
//
// The rule, in the reporter's own words: a converted file that will COEXIST with its
// source inherits the musical metadata, cues, GRID and loops, but never the internal
// identity or the Traktor artwork. Only a real substitution keeps the identity and
// repoints LOCATION.
describe('identity of a converted file that coexists with its source', () => {
  const SHARED = `<NML VERSION="20"><COLLECTION ENTRIES="2">
<ENTRY MODIFIED_DATE="2026/9/10" TITLE="Scratch" AUDIO_ID="AYgFVndld3Vndmia"><LOCATION DIR="/:M/:" FILE="uno.flac" VOLUME="HD"></LOCATION><INFO COVERARTID="121/ZHCAA3BM" BITRATE="1042000"></INFO><CUE_V2 NAME="A" DISPL_ORDER="0" TYPE="0" START="1000.000000" LEN="0.000000" REPEATS="-1" HOTCUE="1"></CUE_V2></ENTRY>
<ENTRY MODIFIED_DATE="2026/9/10" TITLE="Scratch" AUDIO_ID="AYgFVndld3Vndmia"><LOCATION DIR="/:M/:" FILE="uno.mp3" VOLUME="HD"></LOCATION><INFO COVERARTID="121/ZHCAA3BM" BITRATE="320000"></INFO></ENTRY>
</COLLECTION></NML>`

  const patch = {
    volume: 'HD',
    dir: '/:M/:',
    file: 'uno.flac',
    outputVolume: 'HD',
    outputDir: '/:M/:',
    outputFile: 'uno.mp3',
    outputPath: '/M/uno.mp3',
  }

  // Slicing from FILE= would cut after the ENTRY tag that carries AUDIO_ID and measure
  // nothing; the whole block is what has to be inspected.
  function entryFor(nml: string, file: string): string {
    const at = nml.indexOf(`FILE="${file}"`)
    return nml.slice(nml.lastIndexOf('<ENTRY', at), nml.indexOf('</ENTRY>', at))
  }

  it('strips the inherited identity from the converted entry', () => {
    const out = applyPatches(SHARED, [patch])

    const mp3 = entryFor(out, 'uno.mp3')
    expect(mp3).not.toContain('AUDIO_ID')
    expect(mp3).not.toContain('COVERARTID')
  })

  // The source is still a real track with a valid cache entry: stripping ITS identity
  // would cost the DJ the artwork and analysis of a file nobody converted away.
  it('leaves the source entry untouched', () => {
    const out = applyPatches(SHARED, [patch])

    const flac = entryFor(out, 'uno.flac')
    expect(flac).toContain('AUDIO_ID="AYgFVndld3Vndmia"')
    expect(flac).toContain('COVERARTID="121/ZHCAA3BM"')
  })

  // Only the identity goes. Everything that makes the converted file playable the way
  // the DJ left it — cues, grid, loops, tags — is exactly what it was there to inherit.
  it('keeps the cues and tags it was meant to carry over', () => {
    const out = applyPatches(SHARED, [patch])

    expect(out).toContain('START="1000.000000"')
    expect(out).toContain('TITLE="Scratch"')
    expect(out).toContain('BITRATE="320000"')
  })

  // A substitution is the other operation entirely: one logical track that changed
  // format, so it keeps its identity and its LOCATION follows the file. Detaching there
  // would throw away the play counts and playlist membership of a track that still
  // exists — which is why this is decided by whether the two coexist, not by the
  // conversion having happened.
  it('keeps the identity when the source is not in the collection', () => {
    const onlyOne = `<NML VERSION="20"><COLLECTION ENTRIES="1">
<ENTRY TITLE="Scratch" AUDIO_ID="AYgFVndld3Vndmia"><LOCATION DIR="/:M/:" FILE="uno.flac" VOLUME="HD"></LOCATION><INFO COVERARTID="121/ZHCAA3BM"></INFO></ENTRY>
</COLLECTION></NML>`

    const out = applyPatches(onlyOne, [{ ...patch, newFile: 'uno.mp3' }])

    expect(out).toContain('AUDIO_ID="AYgFVndld3Vndmia"')
    expect(out).toContain('COVERARTID="121/ZHCAA3BM"')
    expect(out).toContain('FILE="uno.mp3"')
  })

  it('moves the playlist places of a converted track to its new file, or Traktor drops it from them', () => {
    const inPlaylist = `<NML VERSION="20"><COLLECTION ENTRIES="2">
<ENTRY TITLE="Scratch"><LOCATION DIR="/:M/:" FILE="uno.flac" VOLUME="HD"></LOCATION></ENTRY>
<ENTRY TITLE="Other"><LOCATION DIR="/:M/:" FILE="dos.flac" VOLUME="HD"></LOCATION></ENTRY>
</COLLECTION><PLAYLISTS><NODE TYPE="FOLDER" NAME="$ROOT"><SUBNODES COUNT="1">
<NODE TYPE="PLAYLIST" NAME="Set"><PLAYLIST ENTRIES="2" TYPE="LIST" UUID="set">
<ENTRY><PRIMARYKEY TYPE="TRACK" KEY="HD/:M/:uno.flac"></PRIMARYKEY></ENTRY>
<ENTRY><PRIMARYKEY TYPE="TRACK" KEY="HD/:M/:dos.flac"></PRIMARYKEY></ENTRY>
</PLAYLIST></NODE></SUBNODES></NODE></PLAYLISTS></NML>`

    const out = applyPatches(inPlaylist, [{ ...patch, newFile: 'uno.mp3' }])

    expect(out).toContain('KEY="HD/:M/:uno.mp3"')
    expect(out).not.toContain('KEY="HD/:M/:uno.flac"')
    expect(out).toContain('KEY="HD/:M/:dos.flac"')
    expect(out).toContain('<PLAYLIST ENTRIES="2"')
  })

  // The substitution already consumed: the collection holds the OUTPUT and no longer the
  // source, so this is one track that changed format and its identity is its own. A
  // guard that only asked "is the output present?" would strip it here — the source has
  // to be present too for the two to be coexisting files.
  // The source keeps a COVERARTID that is still correct for it, and the cache files
  // under that id are the source's own artwork. Rendering the CONVERTED file's cover
  // into the source's id would replace the artwork of a track nobody converted away —
  // the same coupling in the cache that stripping the attribute fixes in the collection.
  // The converted file has no id of its own yet; Traktor mints one when it re-reads it.
  it('does not repaint the source thumbnails with the converted cover', () => {
    const refreshes = refreshedCoverIds(SHARED, [{ ...patch, refreshCoverArt: true }])

    expect(refreshes).toEqual([])
  })

  // A substitution is still one track, so its cache entry is exactly the one that has to
  // be redrawn: the file behind that id really did change.
  it('still refreshes the thumbnails of a substituted track', () => {
    const onlyOne = `<NML VERSION="20"><COLLECTION ENTRIES="1">
<ENTRY TITLE="Scratch" AUDIO_ID="AYgFVndld3Vndmia"><LOCATION DIR="/:M/:" FILE="uno.flac" VOLUME="HD"></LOCATION><INFO COVERARTID="121/ZHCAA3BM"></INFO></ENTRY>
</COLLECTION></NML>`

    const refreshes = refreshedCoverIds(onlyOne, [
      { ...patch, newFile: 'uno.mp3', refreshCoverArt: true },
    ])

    expect(refreshes).toEqual([{ coverId: '121/ZHCAA3BM', file: '/M/uno.mp3' }])
  })

  // A detached output has no COVERARTID of its own, so Traktor has nothing cached to
  // show for it. It only mints one when it notices the audio is newer than the
  // collection, which is what the caller uses this list for.
  it('names the converted file whose identity was detached', () => {
    expect(detachedOutputPaths(SHARED, [patch])).toEqual(['/M/uno.mp3'])
  })

  // A substitution keeps its identity and its cache entry, so touching its mtime would
  // ask Traktor to redo work for a track whose artwork is already correct.
  it('names nothing for a substitution', () => {
    const onlyOne = `<NML VERSION="20"><COLLECTION ENTRIES="1">
<ENTRY TITLE="Scratch" AUDIO_ID="AYgFVndld3Vndmia"><LOCATION DIR="/:M/:" FILE="uno.flac" VOLUME="HD"></LOCATION><INFO COVERARTID="121/ZHCAA3BM"></INFO></ENTRY>
</COLLECTION></NML>`

    expect(detachedOutputPaths(onlyOne, [{ ...patch, newFile: 'uno.mp3' }])).toEqual([])
  })

  it('keeps the identity when only the output is in the collection', () => {
    const onlyOutput = `<NML VERSION="20"><COLLECTION ENTRIES="1">
<ENTRY TITLE="Scratch" AUDIO_ID="AYgFVndld3Vndmia"><LOCATION DIR="/:M/:" FILE="uno.mp3" VOLUME="HD"></LOCATION><INFO COVERARTID="121/ZHCAA3BM"></INFO></ENTRY>
</COLLECTION></NML>`

    const out = applyPatches(onlyOutput, [patch])

    expect(out).toContain('AUDIO_ID="AYgFVndld3Vndmia"')
    expect(out).toContain('COVERARTID="121/ZHCAA3BM"')
  })
})

describe('a cover id Traktor shares with other tracks', () => {
  const ALBUM = `<NML VERSION="20"><COLLECTION ENTRIES="2">
<ENTRY TITLE="Pneuma" AUDIO_ID="AYgFVndld3Vndmia"><LOCATION DIR="/:M/:" FILE="pneuma.flac" VOLUME="HD"></LOCATION><INFO COVERARTID="083/T45Z2CDD" BITRATE="1042000"></INFO></ENTRY>
<ENTRY TITLE="Hymn" AUDIO_ID="AZpqq7u7u7q6qqu6"><LOCATION DIR="/:M/:" FILE="hymn.flac" VOLUME="HD"></LOCATION><INFO COVERARTID="083/T45Z2CDD" BITRATE="1042000"></INFO></ENTRY>
</COLLECTION></NML>`

  const substitution = {
    volume: 'HD',
    dir: '/:M/:',
    file: 'pneuma.flac',
    newFile: 'pneuma.mp3',
    outputVolume: 'HD',
    outputDir: '/:M/:',
    outputFile: 'pneuma.mp3',
    outputPath: '/M/pneuma.mp3',
    refreshCoverArt: true,
  }

  function entryFor(nml: string, file: string): string {
    const at = nml.indexOf(`FILE="${file}"`)
    return nml.slice(nml.lastIndexOf('<ENTRY', at), nml.indexOf('</ENTRY>', at))
  }

  it('leaves the cached thumbnails of the rest of the album alone', () => {
    expect(refreshedCoverIds(ALBUM, [substitution])).toEqual([])
  })

  it('gives up only the cover id of the converted track so Traktor draws its own cover', () => {
    const out = applyPatches(ALBUM, [substitution])

    const converted = entryFor(out, 'pneuma.mp3')
    expect(converted).not.toContain('COVERARTID')
    expect(converted).toContain('AUDIO_ID="AYgFVndld3Vndmia"')
    expect(entryFor(out, 'hymn.flac')).toContain('COVERARTID="083/T45Z2CDD"')
  })

  it('names the converted file so Traktor reads its cover again', () => {
    expect(detachedOutputPaths(ALBUM, [substitution])).toEqual(['/M/pneuma.mp3'])
  })

  it('keeps the shared id of a track whose artwork the conversion did not carry', () => {
    const out = applyPatches(ALBUM, [{ ...substitution, refreshCoverArt: undefined }])

    expect(entryFor(out, 'pneuma.mp3')).toContain('COVERARTID="083/T45Z2CDD"')
    expect(detachedOutputPaths(ALBUM, [{ ...substitution, refreshCoverArt: undefined }])).toEqual(
      [],
    )
  })
})

// A conversion to another folder, or beside a source that stays, leaves the source's
// audio exactly as it was, so the cues Traktor keeps for it are still right. The tree read
// back from the converted file has been moved by the trim and the per-format calibration;
// writing it onto the source's ENTRY shifted the hotcues of a file nobody touched.
describe('cues of a conversion whose source survives', () => {
  const SOURCE_CUE =
    '<CUE_V2 NAME="Old" DISPL_ORDER="0" TYPE="0" START="10000.000000" LEN="0.000000" REPEATS="-1" HOTCUE="0"></CUE_V2>'
  const shifted = buildTraktorTree([traktorCue('Old', 0, 10051, 0)])
  const toFolder = {
    volume: 'HD',
    dir: '/:M/:',
    file: 'uno.flac',
    cueTree: shifted,
    outputVolume: 'HD',
    outputDir: '/:Out/:',
    outputFile: 'uno.mp3',
  }
  const onlySource = `<NML VERSION="20"><COLLECTION ENTRIES="1">
<ENTRY TITLE="Uno"><LOCATION DIR="/:M/:" FILE="uno.flac" VOLUME="HD"></LOCATION>${SOURCE_CUE}</ENTRY>
</COLLECTION></NML>`
  const both = `<NML VERSION="20"><COLLECTION ENTRIES="2">
<ENTRY TITLE="Uno"><LOCATION DIR="/:M/:" FILE="uno.flac" VOLUME="HD"></LOCATION>${SOURCE_CUE}</ENTRY>
<ENTRY TITLE="Uno"><LOCATION DIR="/:Out/:" FILE="uno.mp3" VOLUME="HD"></LOCATION></ENTRY>
</COLLECTION></NML>`

  function entryFor(nml: string, file: string): string {
    const at = nml.indexOf(`FILE="${file}"`)
    return nml.slice(nml.lastIndexOf('<ENTRY', at), nml.indexOf('</ENTRY>', at))
  }

  it('keeps the source entry cues when the output went to another folder', () => {
    const out = applyPatches(onlySource, [toFolder])

    expect(entryFor(out, 'uno.flac')).toContain('START="10000.000000"')
    expect(out).not.toContain('START="10051.000000"')
    expect(matchedPatchCount(onlySource, [toFolder])).toBe(0)
  })

  it('writes the shifted cues onto the converted file entry and not the source', () => {
    const out = applyPatches(both, [toFolder])

    expect(entryFor(out, 'uno.flac')).toContain('START="10000.000000"')
    expect(entryFor(out, 'uno.flac')).not.toContain('START="10051.000000"')
    expect(entryFor(out, 'uno.mp3')).toContain('START="10051.000000"')
    expect(matchedPatchCount(both, [toFolder])).toBe(1)
  })

  it('writes the shifted cues onto the converted file entry when the source is not in the collection', () => {
    const onlyOutput = `<NML VERSION="20"><COLLECTION ENTRIES="1">
<ENTRY TITLE="Uno"><LOCATION DIR="/:Out/:" FILE="uno.mp3" VOLUME="HD"></LOCATION></ENTRY>
</COLLECTION></NML>`

    expect(applyPatches(onlyOutput, [toFolder])).toContain('START="10051.000000"')
  })

  it('keeps the source entry cues when the converted file beside it already has its own entry', () => {
    const beside = { ...toFolder, outputDir: '/:M/:', newFile: 'uno.mp3' }
    const besideBoth = both.replace('DIR="/:Out/:"', 'DIR="/:M/:"')

    const out = applyPatches(besideBoth, [beside])

    expect(entryFor(out, 'uno.flac')).toContain('START="10000.000000"')
    expect(entryFor(out, 'uno.flac')).not.toContain('START="10051.000000"')
    expect(entryFor(out, 'uno.mp3')).toContain('START="10051.000000"')
  })

  it('moves the cues with the entry when it follows the converted file', () => {
    const beside = { ...toFolder, outputDir: '/:M/:', newFile: 'uno.mp3' }

    const out = applyPatches(onlySource, [beside])

    expect(out).toContain('FILE="uno.mp3"')
    expect(out).toContain('START="10051.000000"')
  })

  it('rewrites the cues of a file converted over itself', () => {
    const inPlace = { ...toFolder, outputDir: '/:M/:', outputFile: 'uno.flac' }

    expect(applyPatches(onlySource, [inPlace])).toContain('START="10051.000000"')
  })
})

describe('repointing onto a path the collection already has', () => {
  const BOTH = `<NML VERSION="20"><COLLECTION ENTRIES="2">
<ENTRY TITLE="Open Eyes"><LOCATION DIR="/:M/:" FILE="uno.flac" VOLUME="HD"></LOCATION><INFO BITRATE="1042000" PLAYTIME="369"></INFO></ENTRY>
<ENTRY TITLE="Open Eyes"><LOCATION DIR="/:M/:" FILE="uno.mp3" VOLUME="HD"></LOCATION><INFO BITRATE="320000" PLAYTIME="368"></INFO></ENTRY>
</COLLECTION></NML>`

  it('does not repoint when the target path is already in the collection', () => {
    const out = applyPatches(BOTH, [
      { volume: 'HD', dir: '/:M/:', file: 'uno.flac', newFile: 'uno.mp3' },
    ])

    const mp3s = out.match(/FILE="uno\.mp3"/g) ?? []
    expect(mp3s).toHaveLength(1)
    // The entry Traktor already had for the MP3 is the one that describes it correctly,
    // so that is the one that must survive intact.
    expect(out).toContain('BITRATE="320000"')
  })

  // The shape of the reporter's own collection, transcribed from the file he sent rather
  // than invented: LOCATION carries VOLUMEID next to VOLUME, and INFO the technical
  // fields repointing never updates. VOLUMEID is why the attribute reads are \b-anchored
  // — a VOLUME lookup that also matched VOLUMEID would compare the wrong strings and let
  // the duplicate through on exactly the collections this guard exists for.
  it('leaves both entries alone on a real-shaped collection', () => {
    const real = `<NML VERSION="20"><COLLECTION ENTRIES="2">
<ENTRY MODIFIED_DATE="2026/9/7" TITLE="Open Eyes" ARTIST="Sola Brothers"><LOCATION DIR="/:Users/:dj/:Music/:Surco/:" FILE="Open Eyes.flac" VOLUME="Mac_Os_Tahoe" VOLUMEID="Mac_Os_Tahoe"></LOCATION><INFO BITRATE="1042000" FILESIZE="47184" PLAYTIME="369" IMPORT_DATE="2026/9/7"></INFO></ENTRY>
<ENTRY MODIFIED_DATE="2026/9/7" TITLE="Open Eyes" ARTIST="Sola Brothers"><LOCATION DIR="/:Users/:dj/:Music/:Surco/:" FILE="Open Eyes.mp3" VOLUME="Mac_Os_Tahoe" VOLUMEID="Mac_Os_Tahoe"></LOCATION><INFO BITRATE="320000" FILESIZE="14598" PLAYTIME="368" PLAYCOUNT="1"></INFO></ENTRY>
</COLLECTION></NML>`

    const out = applyPatches(real, [
      {
        volume: 'Mac_Os_Tahoe',
        dir: '/:Users/:dj/:Music/:Surco/:',
        file: 'Open Eyes.flac',
        newFile: 'Open Eyes.mp3',
      },
    ])

    expect(out.match(/FILE="Open Eyes\.mp3"/g)).toHaveLength(1)
    expect(out).toContain('FILE="Open Eyes.flac"')
    // The MP3's own entry keeps describing the MP3: repointing never refreshed BITRATE or
    // FILESIZE, so a clone would have claimed 1042 kbps and 47 MB for a 320 kbps file.
    expect(out).toContain('BITRATE="320000"')
    expect(out).toContain('PLAYCOUNT="1"')
  })

  // The case repointing exists for: the source entry is the only one, so following the
  // file to its new extension keeps the track — with its playlists and play count — as
  // one track in Traktor instead of orphaning it.
  it('still repoints when nothing else claims that path', () => {
    const onlyFlac = `<NML VERSION="20"><COLLECTION ENTRIES="1">
<ENTRY TITLE="Open Eyes"><LOCATION DIR="/:M/:" FILE="uno.flac" VOLUME="HD"></LOCATION></ENTRY>
</COLLECTION></NML>`

    const out = applyPatches(onlyFlac, [
      { volume: 'HD', dir: '/:M/:', file: 'uno.flac', newFile: 'uno.mp3' },
    ])

    expect(out).toContain('FILE="uno.mp3"')
    expect(out).not.toContain('FILE="uno.flac"')
  })
})

describe('matchedEntryFiles', () => {
  const at = (file: string) => ({ volume: 'Macintosh HD', dir: '/:Musica/:', file })

  // The check after the write needs to know which entry each patch was going to move,
  // decided exactly as applyPatches decides it.
  it('names the entry each patch matches, exact or by stem, and null for none', () => {
    expect(matchedEntryFiles(NML, [at('dos.flac'), at('uno.wav'), at('tres.aiff')])).toEqual([
      'dos.flac',
      'uno.aiff',
      null,
    ])
  })

  it('an entry whose own file is still on disk is not matched by stem', () => {
    expect(matchedEntryFiles(NML, [at('uno.wav')], () => true)).toEqual([null])
  })
})

describe('applyPatches', () => {
  // El caso AIFF→FLAC: la ENTRY existe pero apunta al fichero viejo. Se reapunta
  // LOCATION para que la pista siga siendo UNA en Traktor, con sus playlists.
  it('repoints LOCATION when the conversion changed the extension', () => {
    const out = applyPatches(NML, [
      { volume: 'Macintosh HD', dir: '/:Musica/:', file: 'uno.aiff', newFile: 'uno.flac' },
    ])

    expect(out).toContain('FILE="uno.flac"')
    expect(out).not.toContain('FILE="uno.aiff"')
    expect(out).toContain('FILE="dos.flac"')
  })

  // El COVERARTID se CONSERVA. Borrarlo sólo pide a Traktor que relea, y lo que relee
  // es la miniatura que ya tiene cacheada: la imagen vieja sobrevive igual. El usuario
  // recorrió ese camino y lo abandonó. Lo que retira de verdad la portada antigua es
  // reescribir los ficheros bajo el id que Traktor ya tiene (ver traktorCoverCache.ts),
  // y para eso el id tiene que seguir ahí.
  it('keeps COVERARTID so the ENTRY still points at the cache being refreshed', () => {
    const withCover = NML.replace(
      '<ENTRY MODIFIED_DATE="2026/7/26" TITLE="Uno" ARTIST="A">',
      '<ENTRY MODIFIED_DATE="2026/7/26" TITLE="Uno" ARTIST="A"><INFO COVERARTID="042/ABC" BITRATE="1411"></INFO>',
    )

    const out = applyPatches(withCover, [
      { volume: 'Macintosh HD', dir: '/:Musica/:', file: 'uno.aiff', refreshCoverArt: true },
    ])

    expect(out).toContain('COVERARTID="042/ABC"')
    expect(out).toContain('BITRATE="1411"')
  })

  // Lo esencial del enfoque por texto: una pista que no está en la colección no
  // produce ningún cambio. Ni una coma del documento del usuario se mueve. El
  // volume y el dir difieren cada uno por separado para que un guard que sólo
  // comprobara uno de los dos (una regresión real) no lo dejara pasar sin más.
  it('leaves the document byte-for-byte identical when nothing matches', () => {
    expect(applyPatches(NML, [{ volume: 'Otro', dir: '/:Musica/:', file: 'uno.aiff' }])).toBe(NML)
    expect(applyPatches(NML, [{ volume: 'Macintosh HD', dir: '/:X/:', file: 'uno.aiff' }])).toBe(
      NML,
    )
  })

  // El caso central de la feature: una pista que hasta ahora no tenía cues en
  // Traktor recibe las suyas. Si el reemplazo depende de que ya exista un
  // CUE_V2 previo que sustituir, esta ENTRY se queda muda para siempre.
  it('writes cues into an entry that had none before', () => {
    const tree = buildTraktorTree([traktorCue('Drop', 0, 79672.64, 1)])

    const out = applyPatches(NML, [
      { volume: 'Macintosh HD', dir: '/:Musica/:', file: 'uno.aiff', cueTree: tree },
    ])

    expect(out).toContain('<CUE_V2')
    expect(out).toContain('NAME="Drop"')
  })

  // Los CUE_V2 existentes pueden no ser un único tramo contiguo (otro elemento del
  // esquema, aquí simulado con un comentario, se cuela entre dos de ellos). Una
  // sustitución no-global sólo se lleva la primera tanda: la segunda sobrevive
  // duplicada junto a las nuevas. Deben desaparecer todas.
  it('replaces every CUE_V2 even when they are not one contiguous run', () => {
    const withSplitCues = NML.replace(
      '<LOCATION DIR="/:Musica/:" FILE="uno.aiff" VOLUME="Macintosh HD"></LOCATION>',
      '<LOCATION DIR="/:Musica/:" FILE="uno.aiff" VOLUME="Macintosh HD"></LOCATION>' +
        '<CUE_V2 NAME="Old1" DISPL_ORDER="0" TYPE="0" START="1000.000000" LEN="0.000000" REPEATS="-1" HOTCUE="0"></CUE_V2>' +
        '<!-- gap --><CUE_V2 NAME="Old2" DISPL_ORDER="0" TYPE="0" START="2000.000000" LEN="0.000000" REPEATS="-1" HOTCUE="1"></CUE_V2>',
    )
    const tree = buildTraktorTree([
      traktorCue('Drop', 0, 79672.64, 1),
      traktorCue('Lift', 0, 1500, 0),
    ])

    const out = applyPatches(withSplitCues, [
      { volume: 'Macintosh HD', dir: '/:Musica/:', file: 'uno.aiff', cueTree: tree },
    ])

    expect(out).not.toContain('Old1')
    expect(out).not.toContain('Old2')
    expect(out.match(/<CUE_V2/g)).toHaveLength(2)
    expect(out).toContain('NAME="Drop"')
  })

  // Hallazgo crítico 2: traktor_nml_cleaner.py (herramienta propia del usuario)
  // serializa con ElementTree, que auto-cierra los elementos vacíos —
  // `<LOCATION ... />` en vez de `<LOCATION ...></LOCATION>`. El ancla de cues
  // buscaba literalmente `</LOCATION>`, que no existe en ese caso: applyPatches
  // devolvía el documento sin tocar y el caller reportaba "no-matches" (lee como
  // "Traktor no tiene esta pista") en vez de escribir los cues.
  it('inserts cues after a self-closing LOCATION element', () => {
    const selfClosing = NML.replace(
      '<LOCATION DIR="/:Musica/:" FILE="uno.aiff" VOLUME="Macintosh HD"></LOCATION>',
      '<LOCATION DIR="/:Musica/:" FILE="uno.aiff" VOLUME="Macintosh HD" />',
    )
    const tree = buildTraktorTree([traktorCue('Drop', 0, 79672.64, 1)])

    const out = applyPatches(selfClosing, [
      { volume: 'Macintosh HD', dir: '/:Musica/:', file: 'uno.aiff', cueTree: tree },
    ])

    expect(out).toContain('<CUE_V2')
    expect(out).toContain('NAME="Drop"')
  })

  // Mismo hallazgo, la otra mitad: un CUE_V2 viejo auto-cerrado (`<CUE_V2 ... />`)
  // no lo alcanza la regex de borrado (que exige `</CUE_V2>`), así que sobrevive
  // junto a los recién escritos — cues duplicados en Traktor.
  it('removes an old self-closing CUE_V2 instead of leaving a duplicate', () => {
    const selfClosingCue = NML.replace(
      '<LOCATION DIR="/:Musica/:" FILE="uno.aiff" VOLUME="Macintosh HD"></LOCATION>',
      '<LOCATION DIR="/:Musica/:" FILE="uno.aiff" VOLUME="Macintosh HD"></LOCATION>' +
        '<CUE_V2 NAME="Old" DISPL_ORDER="0" TYPE="0" START="1000.000000" LEN="0.000000" REPEATS="-1" HOTCUE="1" />',
    )
    const tree = buildTraktorTree([traktorCue('Drop', 0, 79672.64, 1)])

    const out = applyPatches(selfClosingCue, [
      { volume: 'Macintosh HD', dir: '/:Musica/:', file: 'uno.aiff', cueTree: tree },
    ])

    expect(out).not.toContain('Old')
    expect(out.match(/<CUE_V2/g)).toHaveLength(1)
    expect(out).toContain('NAME="Drop"')
  })

  // El caso ya cubierto arriba ('writes cues into an entry that had none before',
  // etc.) usa siempre el par abierto/cerrado — se deja constancia aquí de que el
  // fix de las dos pruebas anteriores no puede depender de asumir SIEMPRE
  // auto-cierre: el documento con pares `></LOCATION>`/`></CUE_V2>` sigue
  // funcionando igual (ver 'replaces every CUE_V2 even when they are not one
  // contiguous run' y 'writes cues into an entry that had none before').

  // El fichero que Surco tiene en disco tras la conversión es el .flac; la ENTRY
  // de Traktor todavía apunta al .aiff viejo. El emparejado exacto (file === file)
  // no casa aquí — sólo lo hace el fallback por nombre base. Si alguien quitara
  // el fallback, este patch dejaría de encontrar la ENTRY y el test debe notarlo.
  it('matches via the base-name fallback when the patch already holds the converted file', () => {
    const out = applyPatches(NML, [
      { volume: 'Macintosh HD', dir: '/:Musica/:', file: 'uno.flac', newFile: 'uno.flac' },
    ])

    expect(out).toContain('FILE="uno.flac"')
    expect(out).not.toContain('FILE="uno.aiff"')
  })

  // El nombre real en disco lleva un '&' literal, pero el XML lo guarda escapado
  // como &amp;. La lectura debe decodificarlo para que el emparejado con la ruta
  // del filesystem siga funcionando en vez de fallar en silencio.
  it('matches a file name containing an ampersand written as an XML entity', () => {
    const withAmpersand = NML.replace('FILE="uno.aiff"', 'FILE="uno&amp;dos.aiff"')

    const out = applyPatches(withAmpersand, [
      { volume: 'Macintosh HD', dir: '/:Musica/:', file: 'uno&dos.aiff', newFile: 'uno&dos.flac' },
    ])

    expect(out).toContain('FILE="uno&amp;dos.flac"')
  })

  // Traktor only writes the four entities above, but a collection that went through
  // another tool (Rekordbox exports, a script, a text editor) can carry &apos; or a
  // numeric reference for the same character. Read raw, that entry would never match
  // the real file name and its conversion would silently miss the collection.
  it('matches a file name written with &apos; or numeric character references', () => {
    const encoded = NML.replace('FILE="uno.aiff"', 'FILE="it&apos;s &#38; caf&#xE9;.aiff"')

    expect(findEntries(encoded)[0].file).toBe("it's & café.aiff")
    const out = applyPatches(encoded, [
      {
        volume: 'Macintosh HD',
        dir: '/:Musica/:',
        file: "it's & café.aiff",
        newFile: "it's & café.flac",
      },
    ])
    expect(out).toContain('FILE="it\'s &amp; café.flac"')
  })

  // A literal "&amp;#38;" is the text "&#38;", not an ampersand: decoding in one pass
  // keeps an escaped reference from being decoded twice.
  it('decodes an escaped character reference only once', () => {
    const encoded = NML.replace('FILE="uno.aiff"', 'FILE="a&amp;#38;b.aiff"')

    expect(findEntries(encoded)[0].file).toBe('a&#38;b.aiff')
  })

  // String.replace expande $&, $`, $' y $n dentro del texto de reemplazo, así que un
  // nombre de fichero con un dólar empalmaría texto del propio documento dentro del
  // atributo y escribiría XML inválido en la colección del DJ. El '$' es legal en los
  // tres sistemas y sanitizeOutputName no lo filtra, así que llega hasta aquí intacto.
  // Ojo: el fixture se monta con una función, porque montarlo con un replace de string
  // expandiría los mismos dólares al construir el caso y taparía el fallo.
  it('writes a file name containing a dollar sign literally', () => {
    const cases: [string, string][] = [
      ['a $& b.flac', 'a $&amp; b.flac'],
      ['a $` b.flac', 'a $` b.flac'],
      ["a $' b.flac", "a $' b.flac"],
      ['a $1 b.flac', 'a $1 b.flac'],
    ]

    for (const [newFile, expected] of cases) {
      const out = applyPatches(NML, [
        { volume: 'Macintosh HD', dir: '/:Musica/:', file: 'uno.aiff', newFile },
      ])

      expect(out).toContain(`FILE="${expected}"`)
    }
  })

  // Sustitución de atrás hacia adelante: si dos ENTRY se parchean y la primera
  // cambia de longitud (nombre de fichero más largo), un bucle de-adelante-hacia-
  // atrás desplazaría los índices ya calculados para la segunda y corrompería su
  // FILE. Aquí "uno.aiff" (8) pasa a "uno-largo-convertido.flac" (25), y luego
  // "dos.flac" debe seguir intacto.
  it('patches multiple entries whose block lengths change without corrupting later spans', () => {
    // Cada ENTRY lleva su propio INFO y crece al parchearse: si un patch posterior
    // no cambiara bytes, escribir su bloque sobre un rango ya desplazado devolvería
    // el mismo texto y el test no distinguiría un bucle correcto de uno roto.
    const three = `<NML VERSION="19"><COLLECTION ENTRIES="3">
<ENTRY TITLE="Uno"><LOCATION DIR="/:M/:" FILE="uno.aiff" VOLUME="HD"></LOCATION><INFO COVERARTID="1/A" BITRATE="1411"></INFO></ENTRY>
<ENTRY TITLE="Dos"><LOCATION DIR="/:M/:" FILE="dos.aiff" VOLUME="HD"></LOCATION><INFO COVERARTID="2/B" BITRATE="1411"></INFO></ENTRY>
<ENTRY TITLE="Tres"><LOCATION DIR="/:M/:" FILE="tres.aiff" VOLUME="HD"></LOCATION><INFO COVERARTID="3/C" BITRATE="1411"></INFO></ENTRY>
</COLLECTION></NML>`
    const grow = (file: string, newFile: string) => ({
      volume: 'HD',
      dir: '/:M/:',
      file,
      newFile,
      refreshCoverArt: true,
    })

    const out = applyPatches(three, [
      grow('uno.aiff', 'uno-nombre-mucho-mas-largo-tras-convertir.flac'),
      grow('dos.aiff', 'dos-nombre-mucho-mas-largo-tras-convertir.flac'),
      grow('tres.aiff', 'tres-nombre-mucho-mas-largo-tras-convertir.flac'),
    ])

    expect(out).toContain('FILE="uno-nombre-mucho-mas-largo-tras-convertir.flac"')
    expect(out).toContain('FILE="dos-nombre-mucho-mas-largo-tras-convertir.flac"')
    expect(out).toContain('FILE="tres-nombre-mucho-mas-largo-tras-convertir.flac"')
    expect(out).toContain('COVERARTID="3/C"')
    expect(out).toContain('TITLE="Tres"')
    expect(out).toContain('BITRATE="1411"')
  })

  // Guardarraíl del hallazgo crítico 1: una ENTRY con una rejilla guardada
  // (TYPE=4 con GRID real) no puede perderla sólo porque el patch que le toca
  // llega sin bpm. cuesToXml omite el TYPE=4 sin bpm, y replaceCues borraba TODOS
  // los CUE_V2 antes de insertar — la rejilla existente desaparecía sin que nada
  // lo señalara. La rejilla vieja debe seguir presente después del patch.
  it('does not delete an existing beatgrid when the patch cue tree has no usable bpm', () => {
    const withGrid = NML.replace(
      '<LOCATION DIR="/:Musica/:" FILE="uno.aiff" VOLUME="Macintosh HD"></LOCATION>',
      '<LOCATION DIR="/:Musica/:" FILE="uno.aiff" VOLUME="Macintosh HD"></LOCATION>' +
        '<CUE_V2 NAME="AutoGrid" DISPL_ORDER="0" TYPE="4" START="143.380000" LEN="0.000000" ' +
        'REPEATS="-1" HOTCUE="0"><GRID BPM="128.000000"></GRID></CUE_V2>',
    )
    const tree = buildTraktorTree([
      traktorCue('AutoGrid', 4, 143.38, 0),
      traktorCue('Drop', 0, 79672.64, 1),
    ])

    const out = applyPatches(withGrid, [
      { volume: 'Macintosh HD', dir: '/:Musica/:', file: 'uno.aiff', cueTree: tree },
    ])

    expect(out).toContain('<GRID BPM="128.000000">')
  })

  // La rejilla rescatada se saca del propio documento y se reinserta. Pasarla como
  // string de reemplazo hacía que String.replace expandiera $&, $` y $' dentro de
  // ella, empalmando texto del documento en el elemento: un cue con un dólar en el
  // nombre acababa escribiendo XML inválido en la colección. Ese nombre lo teclea el
  // DJ, así que es dato del usuario, no un caso de laboratorio.
  it('keeps a rescued grid intact when its cue name contains replacement patterns', () => {
    const named = "$&amp; Beat $` $' $1"
    // El fixture se construye por concatenación, nunca con NML.replace(): el
    // reemplazo por string expandiría estos mismos $& y $` al montarlo, y el test
    // acabaría midiendo la corrupción de su propio andamiaje en vez de la del
    // código bajo prueba.
    const withGrid =
      '<NML><COLLECTION>' +
      '<ENTRY TITLE="Uno"><LOCATION DIR="/:M/:" FILE="uno.aiff" VOLUME="HD"></LOCATION>' +
      `<CUE_V2 NAME="${named}" DISPL_ORDER="0" TYPE="4" START="143.380000" LEN="0.000000" ` +
      'REPEATS="-1" HOTCUE="0"><GRID BPM="128.000000"></GRID></CUE_V2>' +
      '</ENTRY></COLLECTION></NML>'
    // Con un cue normal además del grid, el bloque sí cambia y el rescate se
    // reinserta de verdad; un árbol sólo-grid sin bpm no toca nada (ver el test
    // anterior) y no ejercitaría la reinserción.
    const tree = buildTraktorTree([
      traktorCue('AutoGrid', 4, 143.38, 0),
      traktorCue('Drop', 0, 79672.64, 1),
    ])

    // Sin bpm en el patch, el tempo sale del propio ENTRY (ver gridBpmFor), así que la
    // rejilla se reescribe con su nombre normalizado en vez de rescatarse tal cual. Lo
    // que sigue importando es que ni un nombre lleno de patrones de reemplazo ni el
    // tempo analizado se pierdan por el camino.
    const out = applyPatches(withGrid, [
      { volume: 'HD', dir: '/:M/:', file: 'uno.aiff', cueTree: tree },
    ])

    expect(out).not.toContain('NAME="$&amp; Beat <')
    expect(out).toContain('<GRID BPM="128.000000">')
    expect(out).toContain('START="79672.640000"')
  })

  // El mismo caso desde matchedPatchCount/syncCollection: si la rejilla se
  // conserva no tocando el patch, éste no puede seguir contando como aplicado —
  // el caller reportaría éxito sin haber escrito nada de lo que el patch pedía.
  it('does not count a cue patch as matched when its grid could not be written safely', () => {
    const withGrid = NML.replace(
      '<LOCATION DIR="/:Musica/:" FILE="uno.aiff" VOLUME="Macintosh HD"></LOCATION>',
      '<LOCATION DIR="/:Musica/:" FILE="uno.aiff" VOLUME="Macintosh HD"></LOCATION>' +
        '<CUE_V2 NAME="AutoGrid" DISPL_ORDER="0" TYPE="4" START="143.380000" LEN="0.000000" ' +
        'REPEATS="-1" HOTCUE="0"><GRID BPM="128.000000"></GRID></CUE_V2>',
    )
    const tree = buildTraktorTree([traktorCue('AutoGrid', 4, 143.38, 0)])

    const count = matchedPatchCount(withGrid, [
      { volume: 'Macintosh HD', dir: '/:Musica/:', file: 'uno.aiff', cueTree: tree },
    ])

    expect(count).toBe(0)
  })

  // Hallazgo crítico 2: readTraktorMarkers nunca lanza — devuelve [] ante CUALQUIER
  // fallo de parseo (checksum malo, variante desconocida, árbol truncado). Antes,
  // replaceCues borraba TODOS los CUE_V2 incondicionalmente y no insertaba nada en
  // su lugar, así que un árbol que Surco no sabe leer BORRABA los hotcues que ya
  // tenía la ENTRY — y syncCollection lo reportaba como written: true. Un árbol sin
  // marcadores no aporta ninguna información que merezca la pena escribir; se deja
  // el bloque tal cual, igual que ya hace el rescate de droppedGrid con el mismo
  // árbol vacío.
  it('leaves existing hotcues untouched when the cue tree cannot be parsed', () => {
    const withHotcues = NML.replace(
      '<LOCATION DIR="/:Musica/:" FILE="uno.aiff" VOLUME="Macintosh HD"></LOCATION>',
      '<LOCATION DIR="/:Musica/:" FILE="uno.aiff" VOLUME="Macintosh HD"></LOCATION>' +
        '<CUE_V2 NAME="Intro" DISPL_ORDER="0" TYPE="0" START="1000.000000" LEN="0.000000" ' +
        'REPEATS="-1" HOTCUE="0"></CUE_V2>' +
        '<CUE_V2 NAME="Drop" DISPL_ORDER="0" TYPE="0" START="79672.640000" LEN="0.000000" ' +
        'REPEATS="-1" HOTCUE="1"></CUE_V2>',
    )
    const garbage = new Uint8Array(20).fill(0)
    garbage.set([0x54, 0x52, 0x4d, 0x44], 0) // "TRMD" tag, garbage body

    const out = applyPatches(withHotcues, [
      { volume: 'Macintosh HD', dir: '/:Musica/:', file: 'uno.aiff', cueTree: garbage },
    ])

    expect(out).toContain('NAME="Intro"')
    expect(out).toContain('NAME="Drop"')
  })

  // Converting one track twice in a batch (a retry, an edit followed by a convert)
  // records two patches for the same source. The collection has to end on the last file
  // produced and its cues, as rekordbox does, not on the first attempt's leftovers.
  it('applies the latest of two patches for the same source', () => {
    const out = applyPatches(NML, [
      {
        volume: 'Macintosh HD',
        dir: '/:Musica/:',
        file: 'uno.aiff',
        newFile: 'uno.mp3',
        cueTree: buildTraktorTree([traktorCue('First', 0, 1000, 1)]),
      },
      {
        volume: 'Macintosh HD',
        dir: '/:Musica/:',
        file: 'uno.aiff',
        newFile: 'uno.flac',
        cueTree: buildTraktorTree([traktorCue('Second', 0, 2000, 1)]),
      },
    ])

    expect(out).toContain('FILE="uno.flac"')
    expect(out).toContain('NAME="Second"')
    expect(out).not.toContain('NAME="First"')
  })

  // Un patch que casa la ENTRY por su fichero exacto habla de esa pista; el nombre base es
  // solo el respaldo de una ENTRY que aún apunta al fichero anterior. Si el orden del array
  // decidiera, un patch de otra pista con el mismo nombre base (x&y.aiff junto a x&y.mp3)
  // se llevaría la ENTRY de x&y.mp3 a su fichero.
  it('prefers the exact match over a base-name match, wherever each sits in the array', () => {
    const nml =
      '<NML VERSION="19"><COLLECTION ENTRIES="1">' +
      '<ENTRY TITLE="X"><LOCATION DIR="/:M/:" FILE="x&amp;y.mp3" VOLUME="HD"></LOCATION></ENTRY>' +
      '</COLLECTION></NML>'

    for (const patches of [
      [
        { volume: 'HD', dir: '/:M/:', file: 'x&y.mp3', refreshCoverArt: true },
        { volume: 'HD', dir: '/:M/:', file: 'x&y.aiff', newFile: 'FROM_A.flac' },
      ],
      [
        { volume: 'HD', dir: '/:M/:', file: 'x&y.aiff', newFile: 'FROM_A.flac' },
        { volume: 'HD', dir: '/:M/:', file: 'x&y.mp3', refreshCoverArt: true },
      ],
    ]) {
      const out = applyPatches(nml, patches)
      expect(out).not.toContain('FILE="FROM_A.flac"')
      expect(out).toContain('FILE="x&amp;y.mp3"')
    }
  })

  // Convertida en su sitio (A.aiff a A.flac) y actualizada después en el mismo formato
  // (A.flac, sin cambio de nombre): el segundo patch casa la ENTRY solo por nombre base.
  // Si ganara, la ENTRY se quedaría en A.aiff, un fichero que ya no existe.
  it('moves the entry to the converted file when a later update of that file follows', () => {
    const nml =
      '<NML VERSION="19"><COLLECTION ENTRIES="1">' +
      '<ENTRY TITLE="A"><LOCATION DIR="/:M/:" FILE="A.aiff" VOLUME="HD"></LOCATION></ENTRY>' +
      '</COLLECTION></NML>'

    const out = applyPatches(nml, [
      { volume: 'HD', dir: '/:M/:', file: 'A.aiff', newFile: 'A.flac' },
      { volume: 'HD', dir: '/:M/:', file: 'A.flac', refreshCoverArt: true },
    ])

    expect(out).toContain('FILE="A.flac"')
  })

  // Song.aiff y Song.mp3 son dos pistas en Traktor. Convertidas las dos, cada ENTRY va a su
  // propio fichero: el patch de una, que ya tiene su ENTRY exacta, no puede llevarse la
  // otra por nombre base y dejar dos ENTRY en el mismo fichero.
  it('keeps two tracks that share a base name on their own converted files', () => {
    const nml =
      '<NML VERSION="19"><COLLECTION ENTRIES="2">' +
      '<ENTRY TITLE="S1"><LOCATION DIR="/:M/:" FILE="Song.aiff" VOLUME="HD"></LOCATION></ENTRY>' +
      '<ENTRY TITLE="S2"><LOCATION DIR="/:M/:" FILE="Song.mp3" VOLUME="HD"></LOCATION></ENTRY>' +
      '</COLLECTION></NML>'

    const out = applyPatches(nml, [
      { volume: 'HD', dir: '/:M/:', file: 'Song.aiff', newFile: 'Song.flac' },
      { volume: 'HD', dir: '/:M/:', file: 'Song.mp3', newFile: 'Song (2).flac' },
    ])

    expect(out).toMatch(/TITLE="S1"><LOCATION[^>]*FILE="Song\.flac"/)
    expect(out).toMatch(/TITLE="S2"><LOCATION[^>]*FILE="Song \(2\)\.flac"/)
  })

  // El respaldo sigue: una ENTRY que aún apunta al AIFF recibe el patch del FLAC que lo
  // sustituyó cuando ninguna otra ENTRY es ese FLAC.
  it('still reaches an entry left on the old file by base name', () => {
    const nml =
      '<NML VERSION="19"><COLLECTION ENTRIES="1">' +
      '<ENTRY TITLE="A"><LOCATION DIR="/:M/:" FILE="A.aiff" VOLUME="HD"></LOCATION></ENTRY>' +
      '</COLLECTION></NML>'

    const out = applyPatches(nml, [
      { volume: 'HD', dir: '/:M/:', file: 'A.flac', newFile: 'A (edit).flac' },
    ])

    expect(out).toContain('FILE="A (edit).flac"')
  })

  // Two stale copies of one track (Song.aiff and Song.wav, neither on disk) both match a
  // conversion Traktor never had by name. Renamed together they leave two entries on the one
  // new file, the clones Traktor stacks for a path it indexes once; only one may take it.
  it('renames only one of two stale entries matched by name onto the new file', () => {
    const nml =
      '<NML VERSION="19"><COLLECTION ENTRIES="2">' +
      '<ENTRY TITLE="S1"><LOCATION DIR="/:M/:" FILE="Song.aiff" VOLUME="HD"></LOCATION></ENTRY>' +
      '<ENTRY TITLE="S2"><LOCATION DIR="/:M/:" FILE="Song.wav" VOLUME="HD"></LOCATION></ENTRY>' +
      '</COLLECTION></NML>'
    const patches = [{ volume: 'HD', dir: '/:M/:', file: 'Song.mp3', newFile: 'Song.flac' }]

    const out = applyPatches(nml, patches, () => false)

    expect(findEntries(out).filter((e) => e.file === 'Song.flac')).toHaveLength(1)
    expect(matchedPatchCount(nml, patches, () => false)).toBe(1)
  })
})

// Los ids que hay que refrescar se leen de la colección, que es lo único que sabe qué
// portada tiene cada pista. Sin ellos no se puede localizar la caché que Traktor sirve.
describe('refreshedCoverIds', () => {
  const withCovers = NML.replace(
    '<ENTRY MODIFIED_DATE="2026/7/26" TITLE="Uno" ARTIST="A">',
    '<ENTRY MODIFIED_DATE="2026/7/26" TITLE="Uno" ARTIST="A"><INFO COVERARTID="042/ABC"></INFO>',
  ).replace(
    '<ENTRY MODIFIED_DATE="2026/7/26" TITLE="Dos" ARTIST="B">',
    '<ENTRY MODIFIED_DATE="2026/7/26" TITLE="Dos" ARTIST="B"><INFO COVERARTID="099/XYZ"></INFO>',
  )

  it('pairs each refreshed cover id with the converted file it came from', () => {
    const ids = refreshedCoverIds(withCovers, [
      {
        volume: 'Macintosh HD',
        dir: '/:Musica/:',
        file: 'uno.aiff',
        refreshCoverArt: true,
        outputPath: '/Music/uno.flac',
      },
    ])

    expect(ids).toEqual([{ coverId: '042/ABC', file: '/Music/uno.flac' }])
  })

  // Una pista que el patch no toca no puede perder su miniatura por el camino.
  it('ignores entries whose patch does not refresh the art', () => {
    const ids = refreshedCoverIds(withCovers, [
      { volume: 'Macintosh HD', dir: '/:Musica/:', file: 'uno.aiff', newFile: 'uno.flac' },
    ])

    expect(ids).toEqual([])
  })

  // Una ENTRY sin COVERARTID no tiene caché que refrescar: Traktor nunca le dibujó una.
  it('skips an entry that carries no COVERARTID', () => {
    const ids = refreshedCoverIds(NML, [
      {
        volume: 'Macintosh HD',
        dir: '/:Musica/:',
        file: 'uno.aiff',
        refreshCoverArt: true,
        outputPath: '/Music/uno.flac',
      },
    ])

    expect(ids).toEqual([])
  })

  // Sin la ruta del fichero convertido no hay imagen de la que sacar las miniaturas:
  // refrescar tendría que inventarse una portada.
  it('skips a patch that does not say where the converted file is', () => {
    const ids = refreshedCoverIds(withCovers, [
      { volume: 'Macintosh HD', dir: '/:Musica/:', file: 'uno.aiff', refreshCoverArt: true },
    ])

    expect(ids).toEqual([])
  })
})

describe('matchedPatchCount', () => {
  // Dos patches contendiendo por la misma ENTRY sólo aplican uno (el exacto): el conteo
  // tiene que reflejar eso, no "cuántos patches podrían casar".
  it('counts one match when two patches contend for the same entry', () => {
    const nml =
      '<NML VERSION="19"><COLLECTION ENTRIES="1">' +
      '<ENTRY TITLE="X"><LOCATION DIR="/:M/:" FILE="x&amp;y.mp3" VOLUME="HD"></LOCATION></ENTRY>' +
      '</COLLECTION></NML>'

    const count = matchedPatchCount(nml, [
      { volume: 'HD', dir: '/:M/:', file: 'x&y.mp3', newFile: 'x&y.flac' },
      { volume: 'HD', dir: '/:M/:', file: 'x&y.aiff', newFile: 'FROM_A.flac' },
    ])

    expect(count).toBe(1)
  })
})

describe('applyPatches with tags', () => {
  const entry = (artist: string) =>
    `<ENTRY TITLE="Bleeding Love" ARTIST="${artist}"><LOCATION DIR="/:m/:" FILE="c.mp3" VOLUME="Mac"></LOCATION><ALBUM TITLE="Need You"></ALBUM><INFO GENRE="electronic"></INFO></ENTRY>`
  const nml = (artist: string) => `<NML><COLLECTION ENTRIES="1">${entry(artist)}</COLLECTION></NML>`
  const patch = (tags: NmlPatch['tags']): NmlPatch => ({
    volume: 'Mac',
    dir: '/:m/:',
    file: 'c.mp3',
    tags,
  })

  it('rewrites the artist, album and genre of the entry', () => {
    const out = applyPatches(nml('Dj Lara'), [
      patch({
        artist: { from: 'Dj Lara', to: 'DJ Lara' },
        album: { from: 'Need You', to: 'NEED YOU' },
        genre: { from: 'electronic', to: 'Electronic' },
      }),
    ])
    expect(out).toContain('ARTIST="DJ Lara"')
    expect(out).toContain('<ALBUM TITLE="NEED YOU">')
    expect(out).toContain('GENRE="Electronic"')
  })

  it('escapes what it writes', () => {
    const out = applyPatches(nml('Dj Lara'), [
      patch({ artist: { from: 'Dj Lara', to: 'A & "B"' } }),
    ])
    expect(out).toContain('ARTIST="A &amp; &quot;B&quot;"')
  })

  // Traktor may already spell it otherwise (the DJ edited it there); that is theirs.
  it('leaves a field Traktor already spells otherwise', () => {
    const out = applyPatches(nml('DJ LARA'), [
      patch({ artist: { from: 'Dj Lara', to: 'DJ Lara' } }),
    ])
    expect(out).toContain('ARTIST="DJ LARA"')
  })

  it('reads the current value unescaped, so an ampersand in the name still matches', () => {
    const out = applyPatches(nml('A &amp; B'), [
      patch({ artist: { from: 'A & B', to: 'A and B' } }),
    ])
    expect(out).toContain('ARTIST="A and B"')
  })

  it('does not mistake the album title for the entry title, nor the reverse', () => {
    const titleOnly = applyPatches(nml('Dj Lara'), [
      patch({ title: { from: 'Bleeding Love', to: 'Bleeding Love (Live)' } }),
    ])
    expect(titleOnly).toContain('<ENTRY TITLE="Bleeding Love (Live)"')
    expect(titleOnly).toContain('<ALBUM TITLE="Need You">')

    const albumOnly = applyPatches(nml('Dj Lara'), [
      patch({ album: { from: 'Need You', to: 'Need You Now' } }),
    ])
    expect(albumOnly).toContain('<ENTRY TITLE="Bleeding Love"')
    expect(albumOnly).toContain('<ALBUM TITLE="Need You Now">')
  })

  it('does not create an ALBUM or INFO element the entry never had', () => {
    const bare = `<NML><COLLECTION ENTRIES="1"><ENTRY TITLE="X"><LOCATION DIR="/:m/:" FILE="c.mp3" VOLUME="Mac"></LOCATION></ENTRY></COLLECTION></NML>`
    const out = applyPatches(bare, [
      patch({ album: { from: '', to: 'New' }, genre: { from: '', to: 'House' } }),
    ])
    expect(out).toBe(bare)
  })

  // A DJ who fills in a field Traktor never held (a bare entry has no ARTIST) must see it in
  // the collection, or the check reads the missing attribute as the old empty name and the
  // replaced file is never retired.
  it('adds an attribute the entry never had when the review read it as empty', () => {
    const bare = `<NML><COLLECTION ENTRIES="1"><ENTRY TITLE="X"><LOCATION DIR="/:m/:" FILE="c.mp3" VOLUME="Mac"></LOCATION><ALBUM></ALBUM><INFO RANKING="102"></INFO></ENTRY></COLLECTION></NML>`
    const out = applyPatches(bare, [
      patch({
        artist: { from: '', to: 'A & B' },
        album: { from: '', to: 'New' },
        genre: { from: '', to: 'House' },
      }),
    ])
    expect(out).toContain('<ENTRY ARTIST="A &amp; B" TITLE="X">')
    expect(out).toContain('<ALBUM TITLE="New">')
    expect(out).toContain('<INFO GENRE="House" RANKING="102">')
  })

  it('does not add an attribute when the review read a name there', () => {
    const bare = `<NML><COLLECTION ENTRIES="1"><ENTRY TITLE="X"><LOCATION DIR="/:m/:" FILE="c.mp3" VOLUME="Mac"></LOCATION></ENTRY></COLLECTION></NML>`
    const out = applyPatches(bare, [patch({ artist: { from: 'Dj Lara', to: 'DJ Lara' } })])
    expect(out).toBe(bare)
  })

  it('changes nothing but the attribute when the patch carries only tags', () => {
    const rich = `<NML><COLLECTION ENTRIES="1"><ENTRY TITLE="Bleeding Love" ARTIST="Dj Lara"><LOCATION DIR="/:m/:" FILE="c.mp3" VOLUME="Mac"></LOCATION><ALBUM TITLE="Need You"></ALBUM><INFO GENRE="electronic" RANKING="102"></INFO><CUE_V2 NAME="Drop" START="79672.640000" TYPE="0"></CUE_V2></ENTRY></COLLECTION></NML>`
    const out = applyPatches(rich, [patch({ artist: { from: 'Dj Lara', to: 'DJ Lara' } })])
    expect(out).toBe(rich.replace('ARTIST="Dj Lara"', 'ARTIST="DJ Lara"'))
  })

  // The same-stem match exists for a conversion's AIFF to FLAC repoint. A sibling file is
  // another track whose names the review never read, so it keeps its own.
  it('rewrites only the entry at the exact location, not a sibling with the same stem', () => {
    const flac = `<ENTRY TITLE="Bleeding Love" ARTIST="Dj Lara"><LOCATION DIR="/:m/:" FILE="c.flac" VOLUME="Mac"></LOCATION></ENTRY>`
    const both = `<NML><COLLECTION ENTRIES="1">${flac}</COLLECTION></NML>`
    const out = applyPatches(both, [patch({ artist: { from: 'Dj Lara', to: 'DJ Lara' } })])
    expect(out).toBe(both)
    expect(matchedPatchCount(both, [patch({ artist: { from: 'Dj Lara', to: 'DJ Lara' } })])).toBe(0)
  })
})

describe('replaceDuplicateInNml', () => {
  const FROM_KEY = 'Public/:Music/:Old/:this rap.aiff'
  const TO_KEY = 'Public/:Music/:New/:this rap.aiff'
  const entry = (dir: string, file: string, title: string) =>
    `<ENTRY TITLE="${title}">\n<LOCATION DIR="${dir}" FILE="${file}" VOLUME="Public" VOLUMEID="Public"></LOCATION>\n<CUE_V2 NAME="n.n." TYPE="0" START="1.0"></CUE_V2>\n</ENTRY>\n`
  const item = (key: string) =>
    `<ENTRY>\n<PRIMARYKEY TYPE="TRACK" KEY="${key}"></PRIMARYKEY>\n</ENTRY>\n`
  const playlist = (name: string, keys: string[]) =>
    `<NODE TYPE="PLAYLIST" NAME="${name}">\n<PLAYLIST ENTRIES="${keys.length}" TYPE="LIST" UUID="${name}">\n${keys.map(item).join('')}</PLAYLIST>\n</NODE>\n`
  const OTHER = 'Public/:Music/:x.aiff'
  const nml = (withTo: boolean) =>
    `<NML VERSION="19">\n<COLLECTION ENTRIES="${withTo ? 3 : 2}">\n` +
    entry('/:Music/:Old/:', 'this rap.aiff', 'Old') +
    (withTo ? entry('/:Music/:New/:', 'this rap.aiff', 'New') : '') +
    entry('/:Music/:', 'x.aiff', 'X') +
    `</COLLECTION>\n<PLAYLISTS>\n<NODE TYPE="FOLDER" NAME="$ROOT">\n<SUBNODES COUNT="2">\n` +
    playlist('A', [FROM_KEY, OTHER]) +
    playlist('B', withTo ? [TO_KEY, FROM_KEY, OTHER] : [OTHER]) +
    `</SUBNODES>\n</NODE>\n</PLAYLISTS>\n</NML>\n`
  const from = { volume: 'Public', dir: '/:Music/:Old/:', file: 'this rap.aiff' }
  const to = { volume: 'Public', dir: '/:Music/:New/:', file: 'this rap.aiff' }
  const keysOf = (out: string, name: string) => {
    const block =
      out.match(new RegExp(`<PLAYLIST [^>]*UUID="${name}">[\\s\\S]*?</PLAYLIST>`))?.[0] ?? ''
    return {
      count: block.match(/ENTRIES="(\d+)"/)?.[1],
      keys: [...block.matchAll(/KEY="([^"]*)"/g)].map((m) => m[1]),
    }
  }

  // The playlist keeps its order: the kept copy takes the removed one's place.
  it('points a playlist at the kept copy when it does not hold it yet', () => {
    const { nml: out, outcome } = replaceDuplicateInNml(nml(true), { from, to })
    expect(outcome).toBe('replaced')
    expect(keysOf(out, 'A')).toEqual({ count: '2', keys: [TO_KEY, OTHER] })
  })

  it('drops the removed copy from a playlist that already holds the kept one and fixes its count', () => {
    const { nml: out } = replaceDuplicateInNml(nml(true), { from, to })
    expect(keysOf(out, 'B')).toEqual({ count: '2', keys: [TO_KEY, OTHER] })
  })

  it('removes the removed copy from the collection and fixes the collection count', () => {
    const { nml: out } = replaceDuplicateInNml(nml(true), { from, to })
    expect(
      findEntries(out)
        .filter((e) => e.file)
        .map((e) => e.dir),
    ).toEqual(['/:Music/:New/:', '/:Music/:'])
    expect(out).toContain('<COLLECTION ENTRIES="2">')
    expect(out).not.toContain('TITLE="Old"')
    expect(out).toContain('TITLE="New"')
  })

  // Repointing keeps the entry, so its cues, beatgrid and playlists stay with the track.
  it('repoints the entry and its playlist keys when only the removed copy is there', () => {
    const { nml: out, outcome } = replaceDuplicateInNml(nml(false), { from, to })
    expect(outcome).toBe('repointed')
    expect(out).toContain(
      '<ENTRY TITLE="Old">\n<LOCATION DIR="/:Music/:New/:" FILE="this rap.aiff" VOLUME="Public" VOLUMEID="Public"></LOCATION>\n<CUE_V2 NAME="n.n." TYPE="0" START="1.0"></CUE_V2>',
    )
    expect(out).toContain('<COLLECTION ENTRIES="2">')
    expect(keysOf(out, 'A')).toEqual({ count: '2', keys: [TO_KEY, OTHER] })
  })

  // A measured move goes through the patch a Replace records: the entry moves whole and its
  // cues follow the shift, here the kept file's audio 120 ms later.
  it('repoints a measured lone copy as a Replace does, its cues moved by the shift', () => {
    const { nml: out, outcome } = replaceDuplicateInNml(nml(false), {
      from,
      to,
      asReplace: { cueShift: { shiftMs: -120 } },
    })
    expect(outcome).toBe('repointed')
    const moved = out.match(/<ENTRY TITLE="Old">[\s\S]*?<\/ENTRY>/)?.[0] ?? ''
    expect(moved).toContain('DIR="/:Music/:New/:" FILE="this rap.aiff"')
    expect(Number(moved.match(/<CUE_V2 [^>]*START="([^"]*)"/)?.[1])).toBeCloseTo(121, 3)
    expect(out).toContain('<COLLECTION ENTRIES="2">')
    expect(keysOf(out, 'A')).toEqual({ count: '2', keys: [TO_KEY, OTHER] })
  })

  // A measure that moves nothing records no shift, as a Replace records none: the entry is the
  // one the plain repoint writes, CUE_V2 byte for byte.
  it('repoints a measured lone copy with no shift exactly as the plain repoint does', () => {
    expect(replaceDuplicateInNml(nml(false), { from, to, asReplace: {} })).toEqual(
      replaceDuplicateInNml(nml(false), { from, to }),
    )
  })

  it('matches the boot disk whatever Traktor calls it', () => {
    const boot = nml(true).replaceAll('Public', 'Macintosh HD')
    const { outcome, nml: out } = replaceDuplicateInNml(
      boot,
      { from: { ...from, volume: '' }, to: { ...to, volume: '' } },
      'Macintosh HD',
    )
    expect(outcome).toBe('replaced')
    expect(keysOf(out, 'A').keys[0]).toBe('Macintosh HD/:Music/:New/:this rap.aiff')
  })

  it('does not take another volume for the boot disk when the folder and file are the same', () => {
    const doc = nml(true)
    const pair = { from: { ...from, volume: '' }, to: { ...to, volume: '' } }
    expect(replaceDuplicateInNml(doc, pair, 'Macintosh HD')).toEqual({
      nml: doc,
      outcome: 'failed',
    })
  })

  it('fails closed when the boot disk name is unknown and the entry names a volume', () => {
    const doc = nml(true)
    const pair = { from: { ...from, volume: '' }, to: { ...to, volume: '' } }
    expect(replaceDuplicateInNml(doc, pair)).toEqual({ nml: doc, outcome: 'failed' })
  })

  it('leaves the collection alone when the removed copy is not in it', () => {
    const doc = nml(true)
    const result = replaceDuplicateInNml(doc, {
      from: { ...from, file: 'none.aiff' },
      to,
    })
    expect(result).toEqual({ nml: doc, outcome: 'none' })
  })

  // Another volume carries another VOLUMEID, which this does not know.
  it('refuses to repoint across volumes', () => {
    const doc = nml(false)
    expect(replaceDuplicateInNml(doc, { from, to: { ...to, volume: 'Other' } })).toEqual({
      nml: doc,
      outcome: 'failed',
    })
    expect(replaceDuplicateInNml(doc, { from, to: { ...to, volume: '' } })).toEqual({
      nml: doc,
      outcome: 'failed',
    })
  })

  // The first removed copy takes the kept file's place; the next one finds it there and
  // hands over its playlists, so the collection never names the kept file twice.
  it('replaces a second removed copy once the first was repointed onto the kept file', () => {
    const two = nml(false).replace(
      '<ENTRY TITLE="X">',
      `<ENTRY TITLE="Other">\n<LOCATION DIR="/:Music/:Other/:" FILE="this rap.aiff" VOLUME="Public" VOLUMEID="Public"></LOCATION>\n</ENTRY>\n<ENTRY TITLE="X">`,
    )
    const first = replaceDuplicateInNml(two, { from, to })
    const second = replaceDuplicateInNml(first.nml, {
      from: { ...from, dir: '/:Music/:Other/:' },
      to,
    })
    expect([first.outcome, second.outcome]).toEqual(['repointed', 'replaced'])
    expect(findEntries(second.nml).filter((e) => e.dir === to.dir)).toHaveLength(1)
  })

  it('leaves an empty self-closing playlist and the one after it alone', () => {
    const doc = nml(true).replace(
      '<NODE TYPE="PLAYLIST" NAME="B">',
      '<NODE TYPE="PLAYLIST" NAME="E">\n<PLAYLIST ENTRIES="0" TYPE="LIST" UUID="E"/>\n</NODE>\n<NODE TYPE="PLAYLIST" NAME="B">',
    )
    const { nml: out } = replaceDuplicateInNml(doc, { from, to })
    expect(out).toContain('<PLAYLIST ENTRIES="0" TYPE="LIST" UUID="E"/>')
    expect(keysOf(out, 'A')).toEqual({ count: '2', keys: [TO_KEY, OTHER] })
    expect(keysOf(out, 'B')).toEqual({ count: '2', keys: [TO_KEY, OTHER] })
  })

  it('keeps names with XML entities intact', () => {
    const doc = nml(true).replaceAll('this rap', 'R&amp;B')
    const { nml: out } = replaceDuplicateInNml(doc, {
      from: { ...from, file: 'R&B.aiff' },
      to: { ...to, file: 'R&B.aiff' },
    })
    expect(keysOf(out, 'A').keys[0]).toBe('Public/:Music/:New/:R&amp;B.aiff')
    expect(keysOf(out, 'B')).toEqual({
      count: '2',
      keys: ['Public/:Music/:New/:R&amp;B.aiff', OTHER],
    })
  })
})

describe('removeFromNml', () => {
  const KEY = 'Public/:Music/:Old/:gone.aiff'
  const OTHER = 'Public/:Music/:x.aiff'
  const entry = (dir: string, file: string, title: string) =>
    `<ENTRY TITLE="${title}">\n<LOCATION DIR="${dir}" FILE="${file}" VOLUME="Public" VOLUMEID="Public"></LOCATION>\n<CUE_V2 NAME="n.n." TYPE="0" START="1.0"></CUE_V2>\n</ENTRY>\n`
  const item = (key: string) =>
    `<ENTRY>\n<PRIMARYKEY TYPE="TRACK" KEY="${key}"></PRIMARYKEY>\n</ENTRY>\n`
  const playlist = (name: string, keys: string[]) =>
    `<NODE TYPE="PLAYLIST" NAME="${name}">\n<PLAYLIST ENTRIES="${keys.length}" TYPE="LIST" UUID="${name}">\n${keys.map(item).join('')}</PLAYLIST>\n</NODE>\n`
  const doc = (collection: string[], count: number, a: string[], b: string[]) =>
    `<NML VERSION="19">\n<COLLECTION ENTRIES="${count}">\n${collection.join('')}</COLLECTION>\n<PLAYLISTS>\n<NODE TYPE="FOLDER" NAME="$ROOT">\n<SUBNODES COUNT="2">\n` +
    playlist('A', a) +
    playlist('B', b) +
    `</SUBNODES>\n</NODE>\n</PLAYLISTS>\n</NML>\n`
  const gone = entry('/:Music/:Old/:', 'gone.aiff', 'Gone')
  const kept = entry('/:Music/:', 'x.aiff', 'X')
  const loc = { volume: 'Public', dir: '/:Music/:Old/:', file: 'gone.aiff' }

  it('takes the entry out of the collection and every playlist and fixes the counts', () => {
    const before = doc([gone, kept], 2, [KEY, OTHER], [OTHER, KEY])
    const { nml: out, outcome } = removeFromNml(before, loc)
    expect(outcome).toBe('removed')
    expect(out).toBe(doc([kept], 1, [OTHER], [OTHER]))
  })

  it('leaves the collection alone when the file is not in it', () => {
    const before = doc([kept], 1, [OTHER], [OTHER])
    expect(removeFromNml(before, loc)).toEqual({ nml: before, outcome: 'none' })
  })

  it('fails closed when two entries name the same file', () => {
    const before = doc([gone, gone, kept], 3, [KEY], [OTHER])
    expect(removeFromNml(before, loc)).toEqual({ nml: before, outcome: 'failed' })
  })

  it('fails closed when the volume is unknown and the entry lives on another volume', () => {
    const before = doc([gone, kept], 2, [KEY], [OTHER])
    expect(removeFromNml(before, { ...loc, volume: '' }, 'Macintosh HD')).toEqual({
      nml: before,
      outcome: 'failed',
    })
  })

  it('finds an entry and its playlist items written in NFD when the location is NFC', () => {
    const nfc = 'caf\u00e9.aiff'
    const nfd = nfc.normalize('NFD')
    const accented = entry('/:Music/:Old/:', nfd, 'Cafe')
    const key = `Public/:Music/:Old/:${nfd}`
    const before = doc([accented, kept], 2, [key, OTHER], [OTHER, key])
    const { nml: out, outcome } = removeFromNml(before, { ...loc, file: nfc })
    expect(outcome).toBe('removed')
    expect(out).toBe(doc([kept], 1, [OTHER], [OTHER]))
  })

  it('counts every item when a playlist lists the song twice', () => {
    const before = doc([gone, kept], 2, [KEY, OTHER, KEY], [OTHER])
    const { nml: out } = removeFromNml(before, loc)
    expect(out).toBe(doc([kept], 1, [OTHER], [OTHER]))
  })

  it('does not expand a dollar sign in the file name', () => {
    const name = "it's $& $1.aiff"
    const dollar = entry('/:Music/:Old/:', name, 'Dollar')
    const key = `Public/:Music/:Old/:${name}`
    const before = doc([dollar, kept], 2, [key, OTHER], [OTHER])
    const { nml: out } = removeFromNml(before, { ...loc, file: name })
    expect(out).toBe(doc([kept], 1, [OTHER], [OTHER]))
  })
})

describe('attr', () => {
  it('reads an attribute by its own name, not by text inside another attribute’s value', () => {
    const cue = '<CUE_V2 NAME="go HOTCUE=" DISPL_ORDER="0" TYPE="0" START="1000.000000" HOTCUE="2">'
    expect(attr(cue, 'HOTCUE')).toBe('2')
    expect(attr(cue, 'START')).toBe('1000.000000')
    expect(attr(cue, 'NAME')).toBe('go HOTCUE=')
  })

  it('never takes a longer attribute name that ends in the one asked for', () => {
    expect(attr('<INFO MUSICAL_KEY="7" KEY="8A">', 'KEY')).toBe('8A')
  })
})

// A conversion's patch can wait in the queue while Traktor stays open, and the DJ keeps
// working: new hot cues, a changed rating, another cover. Written later as it was taken,
// the patch put the conversion's cues and stars back over that work. What the patch can
// overwrite is noted when it is held; if the entry no longer reads the same when it is
// written, only the move to the converted file goes in.
describe('patches written after the DJ edited the entry', () => {
  const entryWith = (cue: string, ranking: string) =>
    '<NML VERSION="19"><COLLECTION ENTRIES="1">' +
    '<ENTRY TITLE="Uno"><LOCATION DIR="/:Musica/:" FILE="uno.aiff" VOLUME="Macintosh HD"></LOCATION>' +
    `<INFO RANKING="${ranking}"></INFO>` +
    `<CUE_V2 NAME="${cue}" DISPL_ORDER="0" TYPE="0" START="500" LEN="0" REPEATS="-1" HOTCUE="0"></CUE_V2>` +
    '</ENTRY></COLLECTION></NML>'
  const converted = (): NmlPatch => ({
    volume: 'Macintosh HD',
    dir: '/:Musica/:',
    file: 'uno.aiff',
    newFile: 'uno.flac',
    ranking: 51,
    cueTree: buildTraktorTree([traktorCue('Converted', 0, 1000, 1)]),
  })

  it('writes the whole patch while the entry is as it was when held', () => {
    const held = entryWith('Mine', '153')
    const states = entryStates(held, [converted()], 'Macintosh HD')

    const out = applyPatches(held, spareEditedEntries(held, [converted()], states, 'Macintosh HD'))

    expect(out).toContain('FILE="uno.flac"')
    expect(out).toContain('NAME="Converted"')
    expect(out).toContain('RANKING="51"')
  })

  it('only moves the entry once the DJ changed its cues or stars', () => {
    const states = entryStates(entryWith('Mine', '153'), [converted()], 'Macintosh HD')
    const edited = entryWith('Set at the gig', '255')

    const out = applyPatches(
      edited,
      spareEditedEntries(edited, [converted()], states, 'Macintosh HD'),
    )

    expect(out).toContain('FILE="uno.flac"')
    expect(out).toContain('NAME="Set at the gig"')
    expect(out).toContain('RANKING="255"')
    expect(out).not.toContain('NAME="Converted"')
  })

  // A name fixed in the review waits while Traktor stays open and the DJ sets a hot cue.
  // The cue is what changed, not the name, and each name change already holds back where
  // the entry no longer says what it was read from. Dropped with the cues, the fix never
  // reached the collection and the queue let it go without a word.
  it('still writes a name fixed in the review once the DJ changed the cues', () => {
    const renamed: NmlPatch = {
      volume: 'Macintosh HD',
      dir: '/:Musica/:',
      file: 'uno.aiff',
      tags: { title: { from: 'Uno', to: 'Uno (Original Mix)' } },
    }
    const states = entryStates(entryWith('Mine', '153'), [renamed], 'Macintosh HD')
    const edited = entryWith('Set at the gig', '153')

    const out = applyPatches(edited, spareEditedEntries(edited, [renamed], states, 'Macintosh HD'))

    expect(out).toContain('TITLE="Uno (Original Mix)"')
    expect(out).toContain('NAME="Set at the gig"')
  })

  // A crash between the write and the queue clearing replays the patch: the entry already
  // carries its cues, so they are not shifted or replaced a second time.
  it('does not shift the cues twice when a patch is replayed', () => {
    const shifted: NmlPatch = {
      volume: 'Macintosh HD',
      dir: '/:Musica/:',
      file: 'uno.aiff',
      newFile: 'uno.flac',
      cueShift: { shiftMs: -51 },
    }
    const held = entryWith('Mine', '153')
    const states = entryStates(held, [shifted], 'Macintosh HD')
    const once = applyPatches(held, spareEditedEntries(held, [shifted], states, 'Macintosh HD'))
    expect(once).toContain('START="551')

    expect(applyPatches(once, spareEditedEntries(once, [shifted], states, 'Macintosh HD'))).toBe(
      once,
    )
  })

  // A replace whose new file takes the very path of the one it replaces leaves the entry
  // where it was: sitting on the source says nothing there, and a replay shifted it again.
  it('does not shift the cues twice when a replace onto the same path is replayed', () => {
    const samePath: NmlPatch = {
      volume: 'Macintosh HD',
      dir: '/:Musica/:',
      file: 'uno.aiff',
      relocates: true,
      outputVolume: 'Macintosh HD',
      outputDir: '/:Musica/:',
      outputFile: 'uno.aiff',
      cueShift: { shiftMs: -51 },
    }
    const held = entryWith('Mine', '153')
    const states = entryStates(held, [samePath], 'Macintosh HD')
    const once = applyPatches(held, spareEditedEntries(held, [samePath], states, 'Macintosh HD'))
    expect(once).toContain('START="551')

    expect(applyPatches(once, spareEditedEntries(once, [samePath], states, 'Macintosh HD'))).toBe(
      once,
    )
  })

  // A file rewritten in place (a silence trim) or replaced onto its own path leaves the entry
  // where it was, and Traktor already plays the new audio while the patch waits. The cues
  // still where they were when it was held sit on the old audio and are owed the shift; one
  // the DJ set or moved since was placed on the new audio and is right as it is.
  describe('a move that changes no place, edited while it waited', () => {
    const inPlace: NmlPatch = {
      volume: 'Macintosh HD',
      dir: '/:Musica/:',
      file: 'uno.aiff',
      cueShift: { shiftMs: -51 },
    }
    const samePath: NmlPatch = {
      ...inPlace,
      relocates: true,
      outputVolume: 'Macintosh HD',
      outputDir: '/:Musica/:',
      outputFile: 'uno.aiff',
    }
    const second =
      '<CUE_V2 NAME="Two" DISPL_ORDER="0" TYPE="0" START="60000" LEN="0" REPEATS="-1" HOTCUE="1"></CUE_V2>'
    const withSecond = (nml: string) => nml.replace('</ENTRY>', `${second}</ENTRY>`)
    const spared = (patch: NmlPatch, held: string, edited: string) => {
      const states = entryStates(held, [patch], 'Macintosh HD')
      const write = (nml: string) =>
        applyPatches(nml, spareEditedEntries(nml, [patch], states, 'Macintosh HD'))
      const once = write(edited)
      // A crash before the queue lets go replays the patch: nothing moves a second time.
      expect(write(once)).toBe(once)
      return once
    }

    it('shifts the cues of a rewrite in place after the stars changed', () => {
      const out = spared(inPlace, entryWith('Mine', '153'), entryWith('Mine', '204'))

      expect(out).toContain('START="551')
    })

    it('shifts the cues of a replace onto the same path after the stars changed', () => {
      const out = spared(samePath, entryWith('Mine', '153'), entryWith('Mine', '204'))

      expect(out).toContain('START="551')
    })

    it('leaves a cue the DJ moved where they put it', () => {
      const moved = entryWith('Mine', '153').replace('START="500"', 'START="700"')

      expect(spared(inPlace, entryWith('Mine', '153'), moved)).toContain('START="700"')
    })

    it('shifts the cues that were there and leaves the one the DJ added', () => {
      const out = spared(inPlace, entryWith('Mine', '153'), withSecond(entryWith('Mine', '153')))

      expect(out).toContain('START="551')
      expect(out).toContain('START="60000"')
    })

    // Two cues of a kind as far apart as the shift: the first lands where the second was,
    // and a replay took it for the second one, still to be moved.
    it('does not shift a cue again when it landed where another one was', () => {
      const memory = (start: string) =>
        `<CUE_V2 NAME="n." DISPL_ORDER="0" TYPE="0" START="${start}" LEN="0" REPEATS="-1" HOTCUE="-1"></CUE_V2>`
      const pair = (ranking: string) =>
        entryWith('Mine', ranking).replace('</ENTRY>', `${memory('4000')}${memory('3949')}</ENTRY>`)

      const out = spared(inPlace, pair('153'), pair('204'))

      expect(out).toContain('START="4051')
      expect(out).toContain('START="4000.000000"')
    })

    it('shifts the cues left after the DJ deleted one', () => {
      const out = spared(inPlace, withSecond(entryWith('Mine', '153')), entryWith('Mine', '153'))

      expect(out).toContain('START="551')
    })
  })

  // Traktor may write the moved entry's name in another case than the patch asked for: it is
  // on the converted file all the same, and a replay must not take it for one still to move.
  it('does not shift the cues twice when the moved entry is spelt in another case', () => {
    const shifted: NmlPatch = {
      volume: 'Macintosh HD',
      dir: '/:Musica/:',
      file: 'uno.aiff',
      newFile: 'uno.flac',
      cueShift: { shiftMs: -51 },
    }
    const held = entryWith('Mine', '153')
    const states = entryStates(held, [shifted], 'Macintosh HD')
    const once = applyPatches(
      held,
      spareEditedEntries(held, [shifted], states, 'Macintosh HD'),
    ).replace('FILE="uno.flac"', 'FILE="uno.FLAC"')
    expect(once).toContain('START="551')

    const again = applyPatches(once, spareEditedEntries(once, [shifted], states, 'Macintosh HD'))

    expect(again).toContain('START="551')
  })

  // Traktor can spell the file another way than the disk does (uno.AIFF): the patch finds
  // the entry by name all the same, and its cues are owed the shift like any other's.
  it('shifts the cues of an edited entry the patch found under another spelling', () => {
    const shifted: NmlPatch = {
      volume: 'Macintosh HD',
      dir: '/:Musica/:',
      file: 'uno.aiff',
      newFile: 'uno.mp3',
      cueShift: { shiftMs: -51 },
    }
    const spelt = (nml: string) => nml.replace('FILE="uno.aiff"', 'FILE="uno.AIFF"')
    const states = entryStates(spelt(entryWith('Mine', '153')), [shifted], 'Macintosh HD')
    const edited = spelt(entryWith('Set at the gig', '153'))

    const out = applyPatches(edited, spareEditedEntries(edited, [shifted], states, 'Macintosh HD'))

    expect(out).toContain('FILE="uno.mp3"')
    expect(out).toContain('START="551')
  })

  // Rewritten in place under the same name, the entry is still on the source after the
  // write: where it sits cannot say the shift already went in, so a replay leaves it be.
  it('does not shift the cues twice when a rewrite in place is replayed', () => {
    const inPlace: NmlPatch = {
      volume: 'Macintosh HD',
      dir: '/:Musica/:',
      file: 'uno.aiff',
      cueShift: { shiftMs: -51 },
    }
    const held = entryWith('Mine', '153')
    const states = entryStates(held, [inPlace], 'Macintosh HD')
    const once = applyPatches(held, spareEditedEntries(held, [inPlace], states, 'Macintosh HD'))
    expect(once).toContain('START="551')

    expect(applyPatches(once, spareEditedEntries(once, [inPlace], states, 'Macintosh HD'))).toBe(
      once,
    )
  })
})

// The converted file may carry a cue tree with nothing in it to read (empty, cut short, a
// Traktor variant not known): the cues then live in the collection alone, set on the source's
// audio, and the move to the converted file owes them the conversion's shift all the same.
describe('a conversion whose file carries no readable cues', () => {
  const nml =
    '<NML VERSION="19"><COLLECTION ENTRIES="1">' +
    '<ENTRY TITLE="Uno"><LOCATION DIR="/:Musica/:" FILE="uno.aiff" VOLUME="Macintosh HD"></LOCATION>' +
    '<CUE_V2 NAME="Mine" DISPL_ORDER="0" TYPE="0" START="2000.000000" LEN="0" REPEATS="-1" HOTCUE="0"></CUE_V2>' +
    '</ENTRY></COLLECTION></NML>'
  const patch: NmlPatch = {
    volume: 'Macintosh HD',
    dir: '/:Musica/:',
    file: 'uno.aiff',
    newFile: 'uno.mp3',
    cueTree: buildTraktorTree([]),
    cueShift: { shiftMs: -51 },
  }

  it('shifts the cues the collection holds', () => {
    const out = applyPatches(nml, [patch])

    expect(out).toContain('FILE="uno.mp3"')
    expect(out).toContain('START="2051.000000"')
  })

  it('keeps them untouched when the conversion moved nothing', () => {
    const { cueShift: _, ...still } = patch

    expect(applyPatches(nml, [still])).toContain('START="2000.000000"')
  })
})

// A cue a hair after the start lands on the start under a head trim and is written as
// 0.000000 either way: it cannot tell a shift that went in from one that did not, and read
// as "left where it was" it turned a sound track red.
describe('cues that cannot tell whether a shift went in', () => {
  it('a lone cue under a thousandth of a millisecond says nothing', () => {
    const cue = (start: string) =>
      `<CUE_V2 NAME="A" DISPL_ORDER="0" TYPE="0" START="${start}" LEN="0.000000" REPEATS="-1" HOTCUE="0"></CUE_V2>`
    const written =
      '<NML VERSION="19"><COLLECTION ENTRIES="1">' +
      '<ENTRY TITLE="Uno"><LOCATION DIR="/:Musica/:" FILE="uno.mp3" VOLUME="Macintosh HD"></LOCATION>' +
      `${cue('0.000000')}</ENTRY></COLLECTION></NML>`
    const patch: NmlPatch = {
      volume: 'Macintosh HD',
      dir: '/:Musica/:',
      file: 'uno.aiff',
      newFile: 'uno.mp3',
    }

    expect(cuesUnmoved(written, [patch], ['uno.aiff'], [cue('0.000400')], 'Macintosh HD')).toEqual([
      false,
    ])
    expect(
      cuesUnmoved(
        written.replace('START="0.000000"', 'START="-0.000400"'),
        [patch],
        ['uno.aiff'],
        [cue('-0.000400')],
        'Macintosh HD',
      ),
    ).toEqual([false])
  })
})

// A replace swaps the file a track lives in for a better one. Traktor identifies a track
// by its ENTRY (cues, grid, play count, playlists), so the DJ keeps all of it only if that
// same ENTRY follows the file instead of being orphaned at the old path.
describe('a replace moves the entry whole', () => {
  const OLD = { volume: 'Macintosh HD', dir: '/:Music/:Old/:', file: 'Song.mp3' }
  const NEW = { outputVolume: 'Macintosh HD', outputDir: '/:Music/:New/:', outputFile: 'Song.aiff' }
  const HOTCUE =
    '<CUE_V2 NAME="Drop" DISPL_ORDER="0" TYPE="0" START="10000.000000" LEN="0.000000" REPEATS="-1" HOTCUE="0"></CUE_V2>'
  const GRID =
    '<CUE_V2 NAME="AutoGrid" DISPL_ORDER="0" TYPE="4" START="25.000000" LEN="0.000000" REPEATS="-1" HOTCUE="-1"><GRID BPM="128.000000"></GRID></CUE_V2>'
  const SONG = `<ENTRY TITLE="Song"><LOCATION DIR="/:Music/:Old/:" FILE="Song.mp3" VOLUME="Macintosh HD" VOLUMEID="Macintosh HD"></LOCATION>${HOTCUE}${GRID}</ENTRY>`
  const NAS = `<ENTRY TITLE="Other"><LOCATION DIR="/:Set/:" FILE="Other.mp3" VOLUME="NAS" VOLUMEID="nas-1234"></LOCATION></ENTRY>`
  const TAKEN = `<ENTRY TITLE="Song again" AUDIO_ID="taken-audio"><LOCATION DIR="/:Music/:New/:" FILE="Song.aiff" VOLUME="Macintosh HD" VOLUMEID="Macintosh HD"></LOCATION></ENTRY>`
  const collect = (...entries: string[]) =>
    `<NML VERSION="20"><COLLECTION ENTRIES="${entries.length}">${entries.join('')}</COLLECTION>` +
    '<PLAYLISTS><NODE TYPE="FOLDER" NAME="$ROOT"><SUBNODES COUNT="1">' +
    '<NODE TYPE="PLAYLIST" NAME="Set"><PLAYLIST ENTRIES="1" TYPE="LIST" UUID="u1">' +
    '<ENTRY><PRIMARYKEY TYPE="TRACK" KEY="Macintosh HD/:Music/:Old/:Song.mp3"></PRIMARYKEY></ENTRY>' +
    '</PLAYLIST></NODE></SUBNODES></NODE></PLAYLISTS></NML>'
  const NML_ = collect(SONG, NAS)
  const replace = (extra: Partial<NmlPatch> = {}): NmlPatch => ({
    ...OLD,
    relocates: true,
    ...NEW,
    ...extra,
  })
  const locationOf = (nml: string, file: string) =>
    nml.match(new RegExp(`<LOCATION[^>]*FILE="${file}"[^>]*>`))?.[0]
  const entryCues = (nml: string) => (nml.match(/<CUE_V2\b[\s\S]*?<\/CUE_V2>/g) ?? []).join('')

  it('moves VOLUME, DIR and FILE of the replaced entry to the new file', () => {
    const out = applyPatches(NML_, [replace()])

    expect(locationOf(out, 'Song.aiff')).toContain('DIR="/:Music/:New/:"')
    expect(out).not.toContain('FILE="Song.mp3"')
    expect(findEntries(out).filter((e) => e.file === 'Song.aiff')).toHaveLength(1)
  })

  // The DJ's hotcues and grid are the work a replace must not cost him.
  it('keeps every CUE_V2 of the entry byte for byte', () => {
    expect(entryCues(applyPatches(NML_, [replace()]))).toBe(entryCues(NML_))
  })

  // A playlist item names the track by its path; left on the old one, the track would drop
  // out of every playlist the DJ built.
  it('rewrites the playlist key so the track stays in its playlists', () => {
    const out = applyPatches(NML_, [replace()])

    expect(out).toContain('KEY="Macintosh HD/:Music/:New/:Song.aiff"')
    expect(out).not.toContain('KEY="Macintosh HD/:Music/:Old/:Song.mp3"')
  })

  // Traktor locates a file by VOLUMEID as well as by VOLUME; the name alone leaves it lost.
  it('takes the VOLUMEID of another entry on the new volume', () => {
    const out = applyPatches(NML_, [replace({ outputVolume: 'NAS' })])

    const location = locationOf(out, 'Song.aiff')
    expect(location).toContain('VOLUME="NAS"')
    expect(location).toContain('VOLUMEID="nas-1234"')
  })

  // Only Traktor knows a volume's id: guessing one would point at a disk that is not there.
  it('leaves the entry where it was when no entry names the new volume', () => {
    const out = applyPatches(NML_, [replace({ outputVolume: 'USB' })])

    expect(locationOf(out, 'Song.mp3')).toBe(locationOf(NML_, 'Song.mp3'))
    expect(out).not.toContain('Song.aiff')
  })

  // Two entries on one path is a duplicate Traktor indexes badly; the entry that already
  // holds the output keeps its own identity.
  it('does not move onto a location another entry already holds', () => {
    const both = collect(SONG, NAS, TAKEN)

    const out = applyPatches(both, [replace()])

    expect(locationOf(out, 'Song.mp3')).toBe(locationOf(both, 'Song.mp3'))
    expect(locationOf(out, 'Song.aiff')).toBe(locationOf(both, 'Song.aiff'))
    expect(findEntries(out).filter((e) => e.file)).toHaveLength(3)
    expect(out).toContain('AUDIO_ID="taken-audio"')
  })

  // The replace of phase 3 carries a shift when the new file is cut differently.
  it('moves the entry cues by the shift a replace carries', () => {
    const out = applyPatches(NML_, [replace({ cueShift: { shiftMs: 120 } })])

    expect(out).toContain('START="9880.000000"')
  })

  it('counts a moved entry as a patch that changed the collection', () => {
    expect(matchedPatchCount(NML_, [replace()])).toBe(1)
  })

  // The DJ touches a cue while the replace waits for Traktor to close; the move still has to
  // happen or the track shows as missing. His edit is not overwritten, and it moves with the
  // replace's shift: he set it on the replaced file's audio, like every other cue it holds.
  it('an entry edited while the replace waited still moves to the new file', () => {
    const patch = replace({ cueShift: { shiftMs: 120 } })
    const states = entryStates(NML_, [patch], 'Macintosh HD')
    const edited = NML_.replace('START="10000.000000"', 'START="12000.000000"')

    const out = applyPatches(edited, spareEditedEntries(edited, [patch], states, 'Macintosh HD'))

    expect(locationOf(out, 'Song.aiff')).toContain('DIR="/:Music/:New/:"')
    expect(out).toContain('START="11880.000000"')
  })

  // Finder hands paths decomposed while the collection may spell the volume composed (or the
  // other way round). The entry has to carry the spelling Traktor already uses for that
  // volume, or Traktor reads it as another disk and the track shows as missing.
  it('writes the new volume as the collection spells it', () => {
    const decomposed = 'Mu\u0301sica'
    const other = NAS.replaceAll('NAS', decomposed)
    const out = applyPatches(collect(SONG, other), [replace({ outputVolume: 'M\u00fasica' })])

    expect(locationOf(out, 'Song.aiff')).toContain(`VOLUME="${decomposed}"`)
    expect(out).toContain(`KEY="${decomposed}/:Music/:New/:Song.aiff"`)
  })

  // Two stale copies of one track (same name, other extension, neither on disk) both match a
  // replace by name. Moved together they would leave two entries on one file, the duplicate
  // Traktor indexes badly; only one may take the new path.
  it('moves only one of two stale entries matched by name onto the new file', () => {
    const stale = (ext: string) =>
      `<ENTRY TITLE="Song"><LOCATION DIR="/:Music/:Old/:" FILE="Song.${ext}" VOLUME="Macintosh HD" VOLUMEID="Macintosh HD"></LOCATION></ENTRY>`

    const out = applyPatches(collect(stale('wav'), stale('flac')), [replace()], () => false)

    expect(findEntries(out).filter((e) => e.file === 'Song.aiff')).toHaveLength(1)
  })

  it('names a replace whose entry stays on the old file because no entry names the new volume, so To review does not say its cues moved', () => {
    const patch = replace({ outputVolume: 'USB', cueShift: { shiftMs: 120 } })

    expect(stayedRelocations(NML_, [patch])).toEqual([patch])
  })

  it('names a replace whose entry stays because another entry already holds the new file', () => {
    const patch = replace({ cueShift: { shiftMs: 120 } })
    const both = collect(SONG, NAS, TAKEN)

    expect(entryCues(applyPatches(both, [patch]))).toBe(entryCues(both))
    expect(stayedRelocations(both, [patch])).toEqual([patch])
  })

  it('names a replace Traktor has no entry for, so a track it never held is not left in its To review', () => {
    const patch = replace({ cueShift: { shiftMs: 120 } })

    expect(stayedRelocations(collect(NAS), [patch])).toEqual([patch])
  })

  it('does not name a replace whose entry moved to the new file', () => {
    expect(stayedRelocations(NML_, [replace({ cueShift: { shiftMs: 120 } })])).toEqual([])
  })

  it('does not name a replace when one of two stale entries matched by name moved', () => {
    const stale = (ext: string) =>
      `<ENTRY TITLE="Song"><LOCATION DIR="/:Music/:Old/:" FILE="Song.${ext}" VOLUME="Macintosh HD" VOLUMEID="Macintosh HD"></LOCATION></ENTRY>`

    expect(
      stayedRelocations(collect(stale('wav'), stale('flac')), [replace()], () => false),
    ).toEqual([])
  })

  // Why the move is opt-in: a plain conversion into another folder never repointed the entry.
  it('an ordinary conversion into another folder still leaves LOCATION alone', () => {
    const { relocates: _relocates, ...plain } = replace()

    const out = applyPatches(NML_, [plain])

    expect(locationOf(out, 'Song.mp3')).toBe(locationOf(NML_, 'Song.mp3'))
  })
})

// The plan asks which Windows drives the collection knows once per Llevar: reading the
// collection once for each of 26 letters froze main on a collection of tens of thousands.
describe('traktorDisksOf', () => {
  const location = (volume: string, id = 'x') =>
    `<ENTRY><LOCATION DIR="/:m/:" FILE="a.mp3" VOLUME="${volume}" VOLUMEID="${id}"></LOCATION></ENTRY>`
  const nml = (...entries: string[]) =>
    `<NML><COLLECTION ENTRIES="${entries.length}">${entries.join('')}</COLLECTION><PLAYLISTS><NODE><LOCATION VOLUME="F:" VOLUMEID="y"></LOCATION></NODE></PLAYLISTS></NML>`

  it('names, upper case, every drive letter a collection entry lends an id, as volumeOf finds them', () => {
    const doc = nml(location('C:'), location('d:'), location('E:', ''), location('Macintosh HD'))
    const { letters } = traktorDisksOf(doc)
    expect([...letters].sort()).toEqual(['C', 'D'])
    for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ')
      expect(letters.includes(letter)).toBe(volumeOf(doc, `${letter}:`, '') !== null)
  })

  // A disk the collection already names lends its id to a new track there, name read or not.
  it('names, composed, every Mac disk a collection entry lends an id, as volumeOf finds them', () => {
    const doc = nml(location('USB 1'), location('Cafe\u0301'), location('Gone', ''), location('C:'))
    const { volumes } = traktorDisksOf(doc)
    expect([...volumes].sort()).toEqual(['Caf\u00e9', 'USB 1'])
    for (const name of ['USB 1', 'Caf\u00e9', 'Gone'])
      expect(volumes.includes(name)).toBe(volumeOf(doc, name, '') !== null)
  })
})
