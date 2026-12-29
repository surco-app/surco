import { describe, expect, it } from 'vitest'
import { createReplacements, landedPath } from './landedPath'

describe('landedPath', () => {
  // «Apple Music only» leaves no file of its own: outputPath is empty, and a list that followed
  // it would point its track at nothing.
  it.each([
    [{ outputPath: '/m/a.aiff' }, '/m/a.aiff'],
    [{ outputPath: '', musicLandedPath: '/music/a.aiff' }, '/music/a.aiff'],
    [{ outputPath: '', replacementLandedPath: '/music/b.aiff' }, '/music/b.aiff'],
    [{ outputPath: '' }, undefined],
    [{ outputPath: '/m/a.aiff', skipped: true }, undefined],
  ])('reads %o as %s', (result, path) => {
    expect(landedPath(result)).toBe(path)
  })
})

describe('createReplacements', () => {
  it('knows the file in the place of each one a conversion left behind', () => {
    const replacements = createReplacements()
    replacements.note(
      { inputPath: '/dl/new.wav', replacesPath: '/m/caf\u00e9.mp3' },
      { outputPath: '', replacementLandedPath: '/music/b.aiff', supersededPath: '/m/old.mp3' },
    )
    expect(replacements.of('/m/cafe\u0301.mp3')).toBe('/music/b.aiff')
    expect(replacements.of('/m/old.mp3')).toBe('/music/b.aiff')
    expect(replacements.of('/m/other.mp3')).toBeUndefined()
  })

  it('knows nothing of a file rewritten where it was, or of a job that wrote none', () => {
    const replacements = createReplacements()
    replacements.note({ inputPath: '/m/a.mp3' }, { outputPath: '/m/a.mp3' })
    replacements.note({ inputPath: '/m/b.mp3' }, { outputPath: '' })
    expect(replacements.of('/m/a.mp3')).toBeUndefined()
    expect(replacements.of('/m/b.mp3')).toBeUndefined()
  })
})
