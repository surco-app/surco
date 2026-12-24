import { describe, expect, it } from 'vitest'
import type { DeclickConfig, NormalizeConfig } from '../../../shared/types'
import type { TrackItem } from '../types'
import { isNormalizeStale } from './dirty'
import { exportedPatch, sourceTrashedPatch } from './export'
import { declickApplied, declickForJob, normalizeApplied, normalizeForJob } from './reapply'

const loudness: NormalizeConfig = {
  mode: 'loudness',
  targetLufs: -9,
  truePeakDb: -1,
  peakDb: -1,
}
const peak: NormalizeConfig = { mode: 'peak', peakDb: -0.3, targetLufs: -9, truePeakDb: -1 }
const none: NormalizeConfig = { mode: 'none', targetLufs: -9, truePeakDb: -1, peakDb: -1 }

function track(over: Partial<TrackItem> = {}): TrackItem {
  return {
    id: 'a',
    inputPath: '/music/ATB - Till I Come.mp3',
    fileName: 'ATB - Till I Come.mp3',
    listLabel: 'Till I Come',
    query: '',
    status: 'done',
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

// An in-place export rewrote the source and repointed the track at it: the filters were
// already baked into the file the row reads.
function exportedInPlace(
  normalize: NormalizeConfig | undefined,
  declick?: DeclickConfig,
): TrackItem {
  const t = track()
  const result = { outputPath: t.inputPath, inPlace: true }
  return { ...t, ...exportedPatch(t, result, normalize, declick) }
}

describe('normalizeForJob', () => {
  // The bug Djotas hit: normalize, export in place, then fix a tag and press Update.
  // The gain is already in the file, so re-sending the filter would run a second
  // loudnorm pass over already-normalized audio — and, worse, force a re-encode
  // where a pure tag edit could have been a stream copy (see planConversion's
  // copyOk). Nothing about the audio changed, so the job must ask for no filter.
  // Explicitly 'none' rather than absent: main falls back to the Settings default
  // when the job carries no config, which would re-apply the very filter we skip.
  it('asks for no normalization when the in-place file already has it baked in', () => {
    const t = exportedInPlace(loudness)
    expect(normalizeForJob(t, loudness)).toEqual({ ...loudness, mode: 'none' })
  })

  // Peak rides the same field and the same filter chain as loudness, so it must be
  // dropped on the same terms — the reason it re-applies is not mode-specific.
  it('asks for no normalization when a peak export is already baked in', () => {
    const t = exportedInPlace(peak)
    expect(normalizeForJob(t, peak)).toEqual({ ...peak, mode: 'none' })
  })

  // Dialing a different target is the user asking for new audio, which is exactly
  // the flow isNormalizeStale exists to protect. The measurement pass re-reads the
  // current (already-normalized) file, so applying it again lands on the new target
  // rather than stacking gain.
  it('re-applies when the user dialed a different target', () => {
    const t = exportedInPlace(loudness)
    expect(normalizeForJob(t, { ...loudness, targetLufs: -14 })).toEqual({
      ...loudness,
      targetLufs: -14,
    })
  })

  // Switching mode is a dial change like any other.
  it('re-applies when the user switched from loudness to peak', () => {
    const t = exportedInPlace(loudness)
    expect(normalizeForJob(t, peak)).toEqual(peak)
  })

  // A real conversion left the source untouched: the next export re-reads the
  // original, so the filter must go out or the copy would ship un-normalized.
  it('keeps the normalization when the export wrote a separate copy', () => {
    const t = track({ inputPath: '/music/orig.wav', outputPath: '/out/a.mp3' })
    expect(normalizeForJob({ ...t, processedNormalize: loudness }, loudness)).toEqual(loudness)
  })

  // Nothing was exported yet, so there is nothing baked in to skip.
  it('keeps the normalization for a track that was never processed', () => {
    expect(normalizeForJob(track({ status: 'idle' }), loudness)).toEqual(loudness)
  })

  // No dial set means main would fall back to the Settings default — which is the
  // very config already baked into this file, so it must still be suppressed.
  it('suppresses the Settings fallback when the file already carries that filter', () => {
    const t = exportedInPlace(loudness)
    expect(normalizeForJob(t, undefined)).toEqual({ ...loudness, mode: 'none' })
  })

  // Nothing was applied and no dial is set: the caller's fallback to Settings is the
  // right behaviour and must not be shadowed by a spurious config.
  it('passes an absent dial through on a track that was never processed', () => {
    expect(normalizeForJob(track({ status: 'idle' }), undefined)).toBeUndefined()
  })

  // 'none' is not something that gets baked in, so it never needs skipping — but it
  // must also not be mistaken for "already applied" and silently swallowed.
  it('passes mode none through untouched', () => {
    const t = exportedInPlace(none)
    expect(normalizeForJob(t, none)).toEqual(none)
  })
})

describe('declickForJob', () => {
  // Click repair alters samples exactly like the other two filters (ffmpeg.ts says
  // so where it builds the chain), so an in-place file already carries it.
  // Explicitly 'off' for the same reason normalize sends 'none': an absent config
  // would fall back to the Settings default in main and run the filter again.
  it('asks for no click repair when it is already baked into the in-place file', () => {
    const t = exportedInPlace(undefined, { mode: 'standard', noise: 'off' })
    expect(declickForJob(t, { mode: 'standard', noise: 'off' })).toEqual({
      mode: 'off',
      noise: 'off',
    })
  })

  it('re-applies when the user changed the intensity', () => {
    const t = exportedInPlace(undefined, { mode: 'standard', noise: 'off' })
    expect(declickForJob(t, { mode: 'strong', noise: 'off' })).toEqual({
      mode: 'strong',
      noise: 'off',
    })
  })

  it('keeps the click repair when the export wrote a separate copy', () => {
    const t = track({ inputPath: '/music/orig.wav', outputPath: '/out/a.mp3' })
    expect(
      declickForJob(
        { ...t, processedDeclick: { mode: 'standard', noise: 'off' } },
        { mode: 'standard', noise: 'off' },
      ),
    ).toEqual({ mode: 'standard', noise: 'off' })
  })

  // A highpass and a denoiser run twice cut twice: the in-place file already lost its noise.
  it('asks for no noise reduction when it is already baked into the in-place file', () => {
    const t = exportedInPlace(undefined, { mode: 'off', noise: 'medium' })
    expect(declickForJob(t, { mode: 'off', noise: 'medium' })).toEqual({
      mode: 'off',
      noise: 'off',
    })
  })

  // 'off' means no filter ran, so it is never "already applied".
  it('passes off through untouched', () => {
    const t = exportedInPlace(undefined, { mode: 'off', noise: 'off' })
    expect(declickForJob(t, { mode: 'off', noise: 'off' })).toEqual({
      mode: 'off',
      noise: 'off',
    })
  })
})

// A file keeps what was written into it whatever happens to its row afterwards. Run again, a
// denoiser takes more of the music and a re-encode costs a lossy file another generation.
describe('a dial already baked into the file the row reads', () => {
  const noise: DeclickConfig = { mode: 'off', noise: 'medium' }
  const asks = (t: TrackItem) => ({
    normalize: normalizeForJob(t, loudness)?.mode,
    declick: declickForJob(t, noise),
  })
  const nothing = { normalize: 'none', declick: { mode: 'off', noise: 'off' } }
  const everything = { normalize: 'loudness', declick: noise }

  it('is not sent again after an update that failed or was cancelled', () => {
    const done = exportedInPlace(loudness, noise)
    expect(asks({ ...done, status: 'error' })).toEqual(nothing)
    expect(asks({ ...done, status: 'idle' })).toEqual(nothing)
  })

  it('is not sent again once Music filed the rewritten file somewhere else', () => {
    const done = exportedInPlace(loudness, noise)
    expect(asks({ ...done, inputPath: '/Music/Media/ATB/Till I Come.mp3' })).toEqual(nothing)
  })

  it('is not sent again to the copy Music landed', () => {
    const t = track()
    const landed = {
      outputPath: '',
      inPlace: false,
      addedToMusicOnly: true,
      musicLandedPath: '/Music/Media/ATB/Till I Come.wav',
    }
    expect(asks({ ...t, ...exportedPatch(t, landed, loudness, noise) })).toEqual(nothing)
  })

  it('is not sent again to the copy left once the original went to the Trash', () => {
    const t = track()
    const copied = {
      ...t,
      ...exportedPatch(t, { outputPath: '/out/a.wav', inPlace: false }, loudness, noise),
    }
    expect(asks(copied)).toEqual(everything)
    expect(asks({ ...copied, ...sourceTrashedPatch(copied) })).toEqual(nothing)
  })

  it('is not sent again after the rewritten file was also converted to a copy', () => {
    const done = exportedInPlace(loudness, noise)
    const copy = { outputPath: '/out/a.wav', inPlace: false }
    expect(asks({ ...done, ...exportedPatch(done, copy, loudness, noise) })).toEqual(nothing)
  })

  // Apple Music took the copy and the row stayed on the original, which carries nothing.
  it('is sent again while the row still reads its original', () => {
    const t = track()
    const musicOnly = { outputPath: '', inPlace: false, addedToMusicOnly: true }
    expect(asks({ ...t, ...exportedPatch(t, musicOnly, loudness, noise) })).toEqual(everything)
  })

  const inPlace = (t: TrackItem, n?: NormalizeConfig, d?: DeclickConfig): TrackItem => ({
    ...t,
    ...exportedPatch(t, { outputPath: t.inputPath, inPlace: true }, n, d),
  })
  const off: DeclickConfig = { mode: 'off', noise: 'off' }

  // Off only leaves the filter out of the next pass: it cannot give back what one already took.
  it('stays on record after the dial was turned off and the file updated', () => {
    const silenced = inPlace(exportedInPlace(loudness, noise), none, off)
    expect(asks(silenced)).toEqual(nothing)
  })

  it('stays on record in a copy made with the dial off, once its original is gone', () => {
    const t = exportedInPlace(loudness, noise)
    const copied = {
      ...t,
      ...exportedPatch(t, { outputPath: '/out/a.wav', inPlace: false }, none, off),
    }
    expect(asks({ ...copied, ...sourceTrashedPatch(copied) })).toEqual(nothing)
  })

  // The file went out at its own level, so the next update still owes it the loudness, and the
  // row says so instead of reading as done.
  it('is not on record when the loudness could not be measured', () => {
    const t = track({ normalize: loudness })
    const result = { outputPath: t.inputPath, inPlace: true, normalizeSkipped: true }
    const skipped = { ...t, ...exportedPatch(t, result, loudness, noise) }
    expect(asks(skipped)).toEqual({ normalize: 'loudness', declick: off })
    expect(isNormalizeStale(skipped, loudness)).toBe(true)
  })

  it('leaves the noise out when only the click repair changes, and the other way round', () => {
    const t = exportedInPlace(undefined, { mode: 'standard', noise: 'medium' })
    expect(declickForJob(t, { mode: 'strong', noise: 'medium' })).toEqual({
      mode: 'strong',
      noise: 'off',
    })
    expect(declickForJob(t, { mode: 'standard', noise: 'strong' })).toEqual({
      mode: 'off',
      noise: 'strong',
    })
  })

  it('keeps the noise on record when an update wrote only a new click repair', () => {
    const t = exportedInPlace(undefined, { mode: 'standard', noise: 'medium' })
    const updated = inPlace(t, undefined, { mode: 'strong', noise: 'medium' })
    expect(declickForJob(updated, { mode: 'strong', noise: 'medium' })).toEqual(off)
  })
})

// The settings a job was sent with no pick of its own fall to the Settings default, except on
// a file that already carries one, which is asked for nothing: what is recorded is that one.
describe('the dial recorded for a job with no pick', () => {
  const quieter: NormalizeConfig = { ...loudness, targetLufs: -14 }

  it('is the default on a file that carries none', () => {
    expect(normalizeApplied(track(), undefined, quieter)).toEqual(quieter)
    expect(declickApplied(track(), undefined, { mode: 'soft', noise: 'off' })).toEqual({
      mode: 'soft',
      noise: 'off',
    })
  })

  it('is the one the file carries, not a default changed since', () => {
    const t = exportedInPlace(loudness, { mode: 'off', noise: 'medium' })
    expect(normalizeApplied(t, undefined, quieter)).toEqual(loudness)
    expect(declickApplied(t, undefined, { mode: 'strong', noise: 'strong' })).toEqual({
      mode: 'off',
      noise: 'medium',
    })
  })

  it('is the pick whenever there is one', () => {
    expect(normalizeApplied(exportedInPlace(loudness), quieter, loudness)).toEqual(quieter)
  })
})
