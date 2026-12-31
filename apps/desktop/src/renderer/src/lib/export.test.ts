import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Verification } from '../../../shared/verification'
import type { TrackItem } from '../types'
import { autoRetiredFile } from './autoRetiredFile'
import { isStale, trackSignature } from './dirty'
import { exportedPatch, losesLaterTrim, restoredBackupPatch, sourceTrashedPatch } from './export'
import { hasStagedEdits } from './sessionEdits'
import type { TrackOutcome } from './trackOutcomes'

function track(over: Partial<TrackItem> = {}): TrackItem {
  return {
    id: 'a',
    inputPath: '/music/old name.wav',
    fileName: 'old name.wav',
    listLabel: 'Till I Come',
    query: '',
    status: 'processing',
    meta: {
      title: 'Till I Come',
      artist: 'ATB',
      album: '',
      albumArtist: 'ATB',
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
    },
    ...over,
  }
}

describe('exportedPatch', () => {
  // The row shows what main re-read, so the patch must carry it for both result shapes.
  it('exportedPatch keeps the verification main returned', () => {
    const verification: Verification = { status: 'checking', checks: [] }
    expect(
      exportedPatch(track(), { outputPath: '/out/a.aiff', inPlace: false, verification })
        .verification,
    ).toEqual(verification)
    expect(
      exportedPatch(track(), {
        outputPath: '',
        inPlace: false,
        addedToMusicOnly: true,
        verification,
      }).verification,
    ).toEqual(verification)
  })

  it('remembers the path an in-place export moved the file away from', () => {
    const patch = exportedPatch(track({ movedFrom: ['/music/older.wav'] }), {
      outputPath: '/music/ATB - Till I Come.aiff',
      inPlace: true,
    })
    expect(patch.movedFrom).toEqual(['/music/older.wav', '/music/old name.wav'])
  })

  // supersededFile reads it: an old Music entry that was kept still plays the old file.
  it('remembers that the old Music copy was kept, and forgets it on the next export', () => {
    expect(
      exportedPatch(track(), {
        outputPath: '/out/a.aiff',
        inPlace: false,
        oldMusicCopyKept: 'carry',
      }).oldMusicCopyKept,
    ).toBe('carry')
    expect(
      exportedPatch(track(), {
        outputPath: '',
        inPlace: false,
        addedToMusicOnly: true,
        oldMusicCopyKept: 'mismatch',
      }).oldMusicCopyKept,
    ).toBe('mismatch')
    const later = exportedPatch(track({ oldMusicCopyKept: 'carry' }), {
      outputPath: '/out/a.aiff',
      inPlace: false,
    })
    expect('oldMusicCopyKept' in later && later.oldMusicCopyKept === undefined).toBe(true)
  })

  it('remembers no move when the in-place export kept the path', () => {
    const patch = exportedPatch(track(), { outputPath: '/music/old name.wav', inPlace: true })
    expect(patch.movedFrom).toBeUndefined()
  })

  // Handed back on the next export, it is how main tells the track's own previous output
  // from a file another track has written over that path since.
  it('records the identity of the file the export wrote', () => {
    const patch = exportedPatch(track(), {
      outputPath: '/out/a.aiff',
      inPlace: false,
      outputIdentity: 'dev:7',
    })
    expect(patch.outputIdentity).toBe('dev:7')
  })

  // The applied config is what a later dial change is compared against (see
  // isNormalizeStale) — without it, re-normalizing never earns the Update button.
  it('records the normalization the export applied', () => {
    const normalize = { mode: 'loudness' as const, targetLufs: -9, truePeakDb: -1, peakDb: -1 }
    const patch = exportedPatch(track(), { outputPath: '/out/a.aiff', inPlace: false }, normalize)
    expect(patch.processedNormalize).toEqual(normalize)
  })

  // Same contract for click repair (isDeclickStale reads it back).
  it('records the click repair the export applied', () => {
    const patch = exportedPatch(track(), { outputPath: '/out/a.aiff', inPlace: false }, undefined, {
      mode: 'standard',
      noise: 'off',
    })
    expect(patch.processedDeclick).toEqual({ mode: 'standard', noise: 'off' })
  })

  it('repoints the track at the new file after an in-place export', () => {
    // The original was rewritten and renamed, so the path we loaded from is gone.
    // A later edit/re-export/playback must read the new file, not the deleted one.
    const t = track()
    const patch = exportedPatch(t, {
      outputPath: '/music/ATB - Till I Come.wav',
      inPlace: true,
    })
    expect(patch.status).toBe('done')
    expect(patch.outputPath).toBe('/music/ATB - Till I Come.wav')
    expect(patch.inputPath).toBe('/music/ATB - Till I Come.wav')
    expect(patch.fileName).toBe('ATB - Till I Come')
    expect(patch.processedSignature).toBe(trackSignature(t))
  })

  // A removed source leaves the row on the output, which already starts at the cut: a
  // staged trim kept on it would cut the cut file again on the next Update.
  it('clears the staged trim when the source was removed after the cut output was checked', () => {
    const t = track({ trim: { startSec: 3, endSec: 200 } })
    const patch = exportedPatch(t, {
      outputPath: '/out/ATB - Till I Come.aiff',
      inPlace: false,
      sourceRetired: true,
    })
    expect('trim' in patch).toBe(true)
    expect(patch.trim).toBeUndefined()
    expect(patch.processedSignature).toBe(trackSignature({ ...t, trim: undefined }))
  })

  // The in-place export baked the trim into the rewritten source, so the new
  // inputPath already starts at the cut. Leaving the trim staged would re-cut the
  // already-cut file on the next Update — swallowing the start of the track. The
  // patch clears it so the track reads as freshly trimmed at its real length.
  it('clears the staged trim after an in-place export baked it into the file', () => {
    const t = track({ trim: { startSec: 3, endSec: 200 } })
    const patch = exportedPatch(t, {
      outputPath: '/music/ATB - Till I Come.wav',
      inPlace: true,
    })
    expect('trim' in patch).toBe(true)
    expect(patch.trim).toBeUndefined()
    expect(
      exportedPatch({ ...t, duration: 210 }, { outputPath: t.inputPath, inPlace: true }),
    ).toHaveProperty('duration', 197)
    // The processed snapshot must describe the post-cut state, not the state that
    // still carried the trim — otherwise the track reads stale the instant it lands.
    expect(patch.processedSignature).toBe(trackSignature({ ...t, trim: undefined }))
    expect(patch.diskSignature).toBe(trackSignature({ ...t, trim: undefined }))
  })

  // No trim staged: an in-place export must not invent a trim clear.
  it('leaves the trim untouched after an in-place export with no trim', () => {
    const t = track({})
    const patch = exportedPatch(t, {
      outputPath: '/music/ATB - Till I Come.wav',
      inPlace: true,
    })
    expect(patch.trim).toBeUndefined()
  })

  // A real conversion left the source untouched, so the staged trim still describes
  // a valid cut of the (still-original) inputPath — clearing it would lose the edit.
  it('keeps the staged trim after a real conversion to a new file', () => {
    const t = track({ trim: { startSec: 3 } })
    const patch = exportedPatch(t, {
      outputPath: '/out/ATB - Till I Come.mp3',
      inPlace: false,
    })
    expect(patch.trim).toBeUndefined()
  })

  it('leaves the source path alone after a real conversion to a new file', () => {
    // WAV→MP3 kept the original untouched and wrote a copy elsewhere, so the track
    // must keep pointing at its source — only outputPath records the new copy.
    const t = track()
    const patch = exportedPatch(t, {
      outputPath: '/out/ATB - Till I Come.mp3',
      inPlace: false,
    })
    expect(patch.status).toBe('done')
    expect(patch.outputPath).toBe('/out/ATB - Till I Come.mp3')
    expect(patch.inputPath).toBeUndefined()
    expect(patch.fileName).toBeUndefined()
  })

  // Converting writes the staged state into a file, so nothing is at risk anymore:
  // re-stamping the disk snapshot is what makes the session store stop persisting
  // this track and lets the reopen offer expire freely again.
  // The written year is the file's date from now on: a row converted with the plain year must
  // not take back the whole date its source carried when the full release date is turned on.
  it('takes the date it wrote as the file date', () => {
    const dated = (year: string) =>
      track({ fileDate: '2020-12-01', meta: { ...track().meta, year } })
    for (const result of [
      { outputPath: '/out/a.aiff', inPlace: false },
      { outputPath: '', inPlace: false, addedToMusicOnly: true },
    ]) {
      expect(exportedPatch(dated('2020'), result)).toHaveProperty('fileDate', undefined)
      expect(exportedPatch(dated('2021-03-04'), result)).toHaveProperty('fileDate', '2021-03-04')
    }
  })

  // Once written, the clean-up is just the file's spelling: no mark, no count, nothing to undo.
  it('drops the load-time clean-up record once the values are written', () => {
    const cleaned = { title: { raw: 'Till  I Come', before: 'Till  I Come', to: 'Till I Come' } }
    for (const result of [
      { outputPath: '/out/a.aiff', inPlace: false },
      { outputPath: '', inPlace: false, addedToMusicOnly: true },
    ])
      expect(exportedPatch(track({ cleaned }), result)).toHaveProperty('cleaned', undefined)
  })

  // The library's own file got neither the tags nor the playlists: taken as saved, the edits
  // left the session, and Engine DJ was never told of the stars on the next Update.
  it('keeps the edits of a library track pending when only a copy of it was written', () => {
    const read = trackSignature(track())
    const edited = track({
      diskSignature: read,
      held: 'listed',
      meta: { ...track().meta, title: 'New' },
      playlists: { rekordbox: { base: ['Set'] } },
    })
    const copied = {
      ...edited,
      ...exportedPatch(
        edited,
        { outputPath: '/out/a.mp3', inPlace: false },
        undefined,
        undefined,
        true,
      ),
    }
    expect(copied.diskSignature).toBe(read)
    expect(hasStagedEdits(copied)).toBe(true)
    // The copy itself is up to date, so a run over the list does not write it again.
    expect(copied.processedSignature).toBe(trackSignature(edited))
  })

  it('marks the exported state as safely on disk', () => {
    const t = track()
    const patch = exportedPatch(t, { outputPath: '/out/a.mp3', inPlace: false })
    expect(patch.diskSignature).toBe(trackSignature(t))
    const musicOnly = exportedPatch(t, { outputPath: '', inPlace: false, addedToMusicOnly: true })
    expect(musicOnly.diskSignature).toBe(trackSignature(t))
  })

  it('records no file and marks the track added when it went to Apple Music only', () => {
    // "Apple Music only" removed the output-folder copy, so there is nothing to reveal:
    // the track must carry no outputPath and show as already in the library.
    const t = track()
    const patch = exportedPatch(t, {
      outputPath: '',
      inPlace: false,
      addedToMusicOnly: true,
    })
    expect(patch.status).toBe('done')
    expect(patch.outputPath).toBeUndefined()
    expect(patch.musicStatus).toBe('added')
    expect(patch.processedSignature).toBe(trackSignature(t))
  })

  it('stores the Apple Music persistent ID and marks the track added when the conversion put it in the library, so the footer offers update/reveal instead of an add that would duplicate it', () => {
    const t = track()
    const patch = exportedPatch(t, {
      outputPath: '/out/ATB - Till I Come.mp3',
      inPlace: false,
      musicPersistentId: 'ABCD1234',
    })
    expect(patch.musicPersistentId).toBe('ABCD1234')
    expect(patch.musicStatus).toBe('added')
  })

  it('keeps the persistent ID it already had when the conversion did not touch Apple Music (the setting is off), so a manual update later still finds the library copy', () => {
    const t = track({ musicPersistentId: 'ABCD1234' })
    const patch = exportedPatch(t, {
      outputPath: '/out/ATB - Till I Come.mp3',
      inPlace: false,
    })
    expect(patch.musicPersistentId).toBeUndefined()
    expect(patch.musicStatus).toBeUndefined()
  })

  // The done line names what happened in Music and to the file. Kept on the track so it
  // still reads right after switching away and back, and cleared by the next export.
  it('records what the Music step did and whether only the tags were written', () => {
    const t = track({ musicOp: 'added', exportedTagsOnly: true })
    const updated = exportedPatch(t, {
      outputPath: '/in/a.wav',
      inPlace: true,
      musicPersistentId: 'ABCD1234',
      musicOp: 'updated',
      tagsOnly: true,
    })
    expect(updated.musicOp).toBe('updated')
    expect(updated.exportedTagsOnly).toBe(true)
    const converted = exportedPatch(t, { outputPath: '/out/a.aiff', inPlace: false })
    expect(converted).toMatchObject({ musicOp: undefined, exportedTagsOnly: false })
    const musicOnly = exportedPatch(t, {
      outputPath: '',
      inPlace: false,
      addedToMusicOnly: true,
      musicOp: 'replaced',
    })
    expect(musicOnly.musicOp).toBe('replaced')
  })

  it('stores the persistent ID in Apple Music only mode too', () => {
    const t = track()
    const patch = exportedPatch(t, {
      outputPath: '',
      inPlace: false,
      addedToMusicOnly: true,
      musicPersistentId: 'ABCD1234',
    })
    expect(patch.musicPersistentId).toBe('ABCD1234')
  })

  // A conversion that replaced the Music entry in another format leaves the old file
  // referenced by nothing, so it is offered for trash. It must not land in replacesPath:
  // the next job sends that field, and a plain re-sync would replace the entry again and
  // repoint rekordbox from a file no library indexes any more.
  it('records the file a format change superseded apart from what the next job replaces', () => {
    const t = track({ supersededTrashed: true, supersededKept: true })
    const patch = exportedPatch(t, {
      outputPath: '/out/ATB - Till I Come.wav',
      inPlace: false,
      supersededPath: '/lib/Till I Come.aiff',
      verification: { status: 'ok', checks: [] },
    })
    expect(patch.replacesPath).toBeUndefined()
    expect(autoRetiredFile({ ...t, ...patch })).toBe('/lib/Till I Come.aiff')
  })

  it('records the superseded file in Apple Music only mode too', () => {
    const t = track()
    const patch = exportedPatch(t, {
      outputPath: '',
      inPlace: false,
      addedToMusicOnly: true,
      supersededPath: '/lib/Till I Come.aiff',
      verification: { status: 'ok', checks: [] },
    })
    expect(patch.replacesPath).toBeUndefined()
    expect(autoRetiredFile({ ...t, ...patch })).toBe('/lib/Till I Come.aiff')
  })

  // Opened from the Music tab, the row IS the AIFF Music played. Left on it, trashing the
  // AIFF leaves a row that plays nothing and the next conversion starts from a dead file.
  it('moves the row to the file Music landed when the superseded file was its own source', () => {
    const t = track({ inputPath: '/lib/Till I Come.aiff', fileName: 'Till I Come' })
    const patch = exportedPatch(t, {
      outputPath: '',
      inPlace: false,
      addedToMusicOnly: true,
      supersededPath: '/lib/Till I Come.aiff',
      verification: { status: 'ok', checks: [] },
      musicLandedPath: '/Music/Media/ATB/Till I Come.wav',
    })
    expect(patch.inputPath).toBe('/Music/Media/ATB/Till I Come.wav')
    expect(patch.fileName).toBe('Till I Come')
    expect(patch.movedFrom).toEqual(['/lib/Till I Come.aiff'])
    expect(autoRetiredFile({ ...t, ...patch, status: 'done' })).toBe('/lib/Till I Come.aiff')
  })

  // Music's copy was made with the cut, so the row now reads a file that already starts at it:
  // left staged, the next conversion would take the first seconds of the music.
  it('clears the staged trim when the row moves to the cut file Music landed', () => {
    const t = track({ inputPath: '/lib/Till I Come.aiff', trim: { startSec: 3 } })
    const done = {
      ...t,
      ...exportedPatch(t, {
        outputPath: '',
        inPlace: false,
        addedToMusicOnly: true,
        musicLandedPath: '/Music/Media/ATB/Till I Come.wav',
      }),
    }
    expect(done.trim).toBeUndefined()
    expect(isStale(done)).toBe(false)
    expect(hasStagedEdits(done)).toBe(false)
  })

  // The row stays on the untouched original, and every later conversion of it needs the cut.
  it('keeps the staged trim when Apple Music only left the row on its original', () => {
    const t = track({ trim: { startSec: 3 } })
    const done = {
      ...t,
      ...exportedPatch(t, { outputPath: '', inPlace: false, addedToMusicOnly: true }),
    }
    expect(done.trim).toEqual({ startSec: 3 })
    expect(isStale(done)).toBe(false)
  })
})

// A row left on a source that went to the Trash keeps the editor, the player and every probe
// asking for a file that is gone. With a converted copy it follows that copy; without one
// there is nothing to follow and it only learns its source is gone.
// The next job must know whether the replacement it was stamped for has happened: Music
// holding the new copy is the proof, so a replacement whose Music step failed is tried again.
describe('exportedPatch and a replacement', () => {
  it('marks the replacement carried out once Music holds the new copy', () => {
    const t = track({ replacesPath: '/m/old.aiff', musicPersistentId: 'PID1' })
    expect(
      exportedPatch(t, {
        outputPath: '',
        inPlace: false,
        addedToMusicOnly: true,
        musicPersistentId: 'PID2',
      }),
    ).toMatchObject({ replaceDone: true, musicPersistentId: 'PID2' })
  })

  it('leaves the replacement to do again when the Music step failed', () => {
    const t = track({ replacesPath: '/m/old.aiff', musicPersistentId: 'PID1' })
    const patch = exportedPatch(t, {
      outputPath: '/out/a.aiff',
      inPlace: false,
      appleMusicFailed: true,
    })
    expect(patch.replaceDone).toBeUndefined()
  })
})

describe('sourceTrashedPatch', () => {
  it('moves the row to its converted copy', () => {
    expect(
      sourceTrashedPatch(track({ status: 'done', outputPath: '/out/Till I Come.aiff' })),
    ).toEqual({
      originalTrashed: true,
      inputPath: '/out/Till I Come.aiff',
      fileName: 'Till I Come',
      movedFrom: ['/music/old name.wav'],
      lengthUnread: true,
    })
  })

  // Left on the row, it would go on saying the original is there after it was trashed.
  it('takes back that the original is still in its folder, and nothing else', () => {
    const level: TrackOutcome = { key: 'normalizeSkipped', tone: 'warn' }
    const params = { path: '/music/old name.wav' }
    for (const key of [
      'originalKept',
      'originalHeld',
      'originalHeldRenamed',
      'trashKeptListed',
      'trashKeptMusic',
      'trashKeptUnverified',
    ])
      for (const outputPath of ['/out/a.aiff', undefined])
        expect(
          sourceTrashedPatch(
            track({ status: 'done', outputPath, outcomes: [{ key, tone: 'warn', params }, level] }),
          ).outcomes,
        ).toEqual([level])
  })

  // A replaced file is often called the same, in another folder.
  it('leaves the note of another file of the track that stayed', () => {
    const other: TrackOutcome = {
      key: 'trashKeptListed',
      tone: 'warn',
      params: { path: '/old/old name.wav' },
    }
    expect(sourceTrashedPatch(track({ status: 'done', outcomes: [other] })).outcomes).toEqual([
      other,
    ])
  })

  // Someone put another file where the copy was. What Surco wrote is not in it, and taken as if
  // it were, the next conversion leaves the loudness and the repair out.
  it('takes no record from a copy that is no longer the file Surco wrote', () => {
    const t = track({ inputBaked: { clicks: { value: 'strong', at: 1 } } })
    const result = { outputPath: '/out/a.wav', inPlace: false }
    const copied = {
      ...t,
      ...exportedPatch(t, result, undefined, { mode: 'off', noise: 'medium' }),
    }
    expect({ ...copied, ...sourceTrashedPatch(copied) }.inputBaked).toEqual(copied.outputBaked)
    expect({ ...copied, ...sourceTrashedPatch(copied, true) }.inputBaked).toEqual({})
  })

  it('only marks the source gone when there is no copy elsewhere', () => {
    expect(sourceTrashedPatch(track({ status: 'done' }))).toEqual({ originalTrashed: true })
    expect(
      sourceTrashedPatch(track({ status: 'done', outputPath: '/music/old name.wav' })),
    ).toEqual({ originalTrashed: true })
  })

  const converted = (over: Partial<TrackItem>): TrackItem => {
    const t = track(over)
    return { ...t, ...exportedPatch(t, { outputPath: '/out/Till I Come.aiff', inPlace: false }) }
  }

  // The copy was written with the cut: applied again to it, the cut eats the music.
  it('clears a trim the converted copy already carries', () => {
    const done = converted({ trim: { startSec: 3, endSec: 200 } })
    const moved = { ...done, ...sourceTrashedPatch(done) }
    expect(moved.inputPath).toBe('/out/Till I Come.aiff')
    expect(moved.trim).toBeUndefined()
    expect(isStale(moved)).toBe(false)
    expect(hasStagedEdits(moved)).toBe(false)
  })

  // The row shows the length of the copy, and a later read of it finds the length it expects.
  it('takes the length of the cut copy', () => {
    const done = converted({ duration: 210, trim: { startSec: 3, endSec: 200 } })
    expect({ ...done, ...sourceTrashedPatch(done) }.duration).toBe(197)
    const tail = converted({ duration: 210, trim: { startSec: 3 } })
    expect({ ...tail, ...sourceTrashedPatch(tail) }.duration).toBe(207)
  })

  // With no copy to go to, the row stays on its original and the cut is still staged.
  it('loses no cut on a row with no copy to follow', () => {
    const done = converted({ duration: 210, trim: { startSec: 3 } })
    const later = { ...done, trim: { startSec: 5 } }
    expect(losesLaterTrim(later)).toBe(true)
    expect(losesLaterTrim({ ...later, outputPath: undefined })).toBe(false)
    expect(losesLaterTrim({ ...later, outputPath: later.inputPath })).toBe(false)
  })

  // Its seconds were chosen on the whole original, which is gone: on the cut copy they fall
  // somewhere else.
  it('clears a trim changed after the copy was cut', () => {
    const done = { ...converted({ trim: { startSec: 3 } }), trim: { startSec: 5 } }
    expect({ ...done, ...sourceTrashedPatch(done) }.trim).toBeUndefined()
  })

  it('leaves nothing to update when the trim had been taken off after the copy was cut', () => {
    const done = { ...converted({ trim: { startSec: 3 } }), trim: undefined }
    expect(isStale({ ...done, ...sourceTrashedPatch(done) })).toBe(false)
  })

  // The copy is as long as the original was, so a cut it never got still means what it says.
  it('keeps a trim staged after a copy that was not cut', () => {
    const done = { ...converted({}), trim: { startSec: 3 } }
    const moved = { ...done, ...sourceTrashedPatch(done) }
    expect(moved.trim).toEqual({ startSec: 3 })
    expect(isStale(moved)).toBe(true)
  })

  it('keeps a tag edit pending when it clears the trim', () => {
    const done = converted({ trim: { startSec: 3 } })
    const edited = { ...done, meta: { ...done.meta, title: 'Edited' } }
    const moved = { ...edited, ...sourceTrashedPatch(edited) }
    expect(moved.meta.title).toBe('Edited')
    expect(isStale(moved)).toBe(true)
    expect(hasStagedEdits(moved)).toBe(true)
  })
})

// A backup puts older audio back under the same path, so what the row knew of the file it
// replaced stops being true, unless the backup was taken after that audio was written.
describe('restoredBackupPatch', () => {
  afterEach(() => {
    vi.useRealTimers()
  })
  const loud = { mode: 'loudness' as const, targetLufs: -9, truePeakDb: -1, peakDb: -1 }
  const quieter = { ...loud, targetLufs: -14 }
  const noise = { mode: 'off' as const, noise: 'medium' as const }
  const rewrittenAt = (t: TrackItem, now: number, normalize = loud): TrackItem => {
    vi.useFakeTimers({ now })
    return {
      ...t,
      ...exportedPatch(t, { outputPath: t.inputPath, inPlace: true }, normalize, noise),
    }
  }
  const restored = (t: TrackItem, trashedAt: number): TrackItem => ({
    ...t,
    ...restoredBackupPatch(t, t.duration, { trashedAt }),
  })

  it('forgets what the restored original never had, so the next update applies it', () => {
    expect(restored(rewrittenAt(track(), 1000), 900).inputBaked).toEqual({})
  })

  // Tags updated later keep the audio, and so does the backup taken by that update.
  it('remembers it when the backup was taken by a later update of the tags', () => {
    const done = rewrittenAt(rewrittenAt(track(), 1000), 5000)
    expect(restored(done, 4900).inputBaked).toEqual(done.inputBaked)
    expect(done.inputBaked?.normalize?.value).toEqual(loud)
  })

  // The second update sent the loudness alone, so its backup already had the noise reduction:
  // forgotten with the rest, the denoiser took from the music a second time.
  it('forgets only the dial written after the backup', () => {
    const done = rewrittenAt(rewrittenAt(track(), 1000), 5000, quieter)
    expect(restored(done, 4900).inputBaked).toEqual({ noise: { value: 'medium', at: 1000 } })
  })

  it('knows when a copy got its dials once the original is in the Trash', () => {
    vi.useFakeTimers({ now: 1000 })
    const t = track()
    const copied = {
      ...t,
      ...exportedPatch(t, { outputPath: '/out/a.wav', inPlace: false }, loud, noise),
    }
    const moved = { ...copied, ...sourceTrashedPatch(copied) }
    expect(restored(moved, 900).inputBaked).toEqual({})
    expect(restored(moved, 1100).inputBaked).toEqual(moved.inputBaked)
  })

  // Written again from the original over the last copy, the noise reduction is the same one the
  // copy set aside already had.
  it('dates a dial of a copy from the first copy that had it', () => {
    const copyAt = (t: TrackItem, now: number): TrackItem => {
      vi.useFakeTimers({ now })
      const result = { outputPath: '/out/a.wav', inPlace: false }
      return { ...t, ...exportedPatch(t, result, loud, noise) }
    }
    const copied = copyAt(copyAt(track(), 1000), 5000)
    const moved = { ...copied, ...sourceTrashedPatch(copied) }
    expect(restored(moved, 4900).inputBaked).toEqual(moved.inputBaked)
  })

  // Going back to the version a restore set aside brings its noise reduction back with it, and
  // going back again to the original takes it away.
  it('takes what the version set aside carried from its own entry', () => {
    const done = rewrittenAt(track(), 1000)
    const original = restored(done, 900)
    const baked = done.inputBaked
    const back = { ...original, ...restoredBackupPatch(original, 200, { trashedAt: 6000, baked }) }
    expect(back.inputBaked).toEqual(baked)
    const again = { ...back, ...restoredBackupPatch(back, 200, { trashedAt: 7000, baked: {} }) }
    expect(again.inputBaked).toEqual({})
  })

  // Placed on the file the first cut had shortened, its seconds fall elsewhere on the whole one.
  it('clears a trim placed on audio of another length', () => {
    const t = track({ duration: 197, trim: { startSec: 1 } })
    expect({ ...t, ...restoredBackupPatch(t, 200, { trashedAt: 900 }) }.trim).toBeUndefined()
  })

  // An MP3 with no Xing header read before the tags at its end were left out of its length.
  it('keeps a trim when only the tags at the end tell the two lengths apart', () => {
    const t = track({ duration: 230, trim: { startSec: 1 } })
    const back = (withTags?: number) => restoredBackupPatch(t, 200, { trashedAt: 900 }, withTags)
    expect('trim' in back(230)).toBe(false)
    expect('trim' in back(231)).toBe(false)
    expect('trim' in back(210)).toBe(true)
    expect('trim' in back()).toBe(true)
  })

  it('leaves nothing pending for a trim it clears', () => {
    const t = track({ status: 'done', duration: 197, trim: { startSec: 1 } })
    const done = { ...t, processedSignature: trackSignature(t), diskSignature: trackSignature(t) }
    const back = { ...done, ...restoredBackupPatch(done, 200, { trashedAt: 900 }) }
    expect(isStale(back)).toBe(false)
    expect(hasStagedEdits(back)).toBe(false)
  })

  it('keeps the trim when the restored audio is as long', () => {
    const t = track({ duration: 200, trim: { startSec: 1 } })
    expect({ ...t, ...restoredBackupPatch(t, 200, { trashedAt: 900 }) }.trim).toEqual({
      startSec: 1,
    })
    expect({ ...t, ...restoredBackupPatch(t, undefined, { trashedAt: 900 }) }.trim).toEqual({
      startSec: 1,
    })
  })
})
