import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false } }))

import { beginNmlBatch, endNmlBatch, recordNmlPatch } from './nmlBatch'
import { beginRekordboxBatch, endRekordboxBatch, recordRekordboxRepoint } from './rekordboxBatch'
import type { VerifyEntry } from './verifyRegistry'
import { withRecordedRun } from './verifyRun'

afterEach(() => {
  endNmlBatch()
  endRekordboxBatch()
})

const META = {
  title: 'New',
  artist: 'A',
  album: 'B',
  albumArtist: 'A',
  genre: 'House',
  label: 'L',
  remixer: '',
  comment: '',
  year: '2026',
  trackNumber: '1',
  discNumber: '1',
}

describe('withRecordedRun', () => {
  // The app and the scenario harness both hand the registry a conversion through this one
  // function: each built its own copy, and the harness copy dropped the names and sizes,
  // so the matrix judged a verifier that never knew what to expect.
  it('hands the registry everything the run recorded for the converted file', () => {
    beginNmlBatch()
    beginRekordboxBatch()
    recordNmlPatch(
      { volume: 'HD', dir: '/:M:/', file: 'a.mp3' },
      { input: '/m/a.mp3', output: '/m/b.mp3' },
    )
    recordRekordboxRepoint({
      from: '/m/a.mp3',
      to: '/m/b.mp3',
      audio: { cueShiftMs: 12 },
      engineShift: { trimmedMs: 5 },
      fromBytes: 100,
      engineRating: 0,
      names: { title: { from: 'Old', to: 'New' } },
      meta: META,
    })

    const entry = withRecordedRun({ source: '/m/a.mp3', to: '/m/b.mp3' } as VerifyEntry)

    expect(entry).toMatchObject({
      traktorPatch: { file: 'a.mp3' },
      cueShiftMs: 12,
      engineShift: { trimmedMs: 5 },
      fromBytes: 100,
      engineRating: 0,
      names: { title: { from: 'Old', to: 'New' } },
      meta: META,
    })
  })

  // A retry hands the move again from what the registry kept: the snap has to be in it.
  it('hands the registry that the run settles the cues of another master on its grid', () => {
    beginRekordboxBatch()
    recordRekordboxRepoint({ from: '/m/a.mp3', to: '/m/b.aiff', replaced: true, snapToGrid: true })

    expect(withRecordedRun({ source: '/m/a.mp3', to: '/m/b.aiff' } as VerifyEntry)).toMatchObject({
      snapToGrid: true,
    })
  })

  // Without it the check reads the analysis the write emptied on purpose as data the DJ lost.
  it('hands the registry that the run has Engine analyse a replacement again', () => {
    beginRekordboxBatch()
    recordRekordboxRepoint({ from: '/m/a.mp3', to: '/m/b.aiff', replaced: true, reanalyse: true })

    expect(withRecordedRun({ source: '/m/a.mp3', to: '/m/b.aiff' } as VerifyEntry)).toMatchObject({
      reanalyse: true,
    })
  })
})
