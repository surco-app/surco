import { describe, expect, it } from 'vitest'
import { pathMoves } from './pathMoves'

// Serato keeps a track's stars against its path, so only a write that lands on another path
// costs them; a rewrite under the same name and extension keeps them.
describe('pathMoves', () => {
  it('stays put when the name and the format are the ones the file has', () => {
    expect(pathMoves('/s/Tantra - Hills.aiff', 'Tantra - Hills', 'aiff')).toBe(false)
  })

  it('moves when the format writes another extension', () => {
    expect(pathMoves('/s/Tantra - Hills.wav', 'Tantra - Hills', 'aiff')).toBe(true)
  })

  it('stays put for an .mp4 kept in its own container', () => {
    expect(pathMoves('/s/Hills.mp4', 'Hills', 'alac')).toBe(false)
  })

  it('moves when the name changes', () => {
    expect(pathMoves('/s/Hills.aiff', 'Tantra - Hills', 'aiff')).toBe(true)
  })

  it('keeps the folder of the file and drops the subfolders a pattern names, as an in-place write does', () => {
    expect(pathMoves('/s/Hills.aiff', 'Tantra/Hills', 'aiff')).toBe(false)
  })

  // macOS hands names back decomposed while a typed name is composed: the same file both ways.
  it('stays put for a decomposed path naming the same file', () => {
    expect(pathMoves('/s/Café.aiff'.normalize('NFD'), 'Café'.normalize('NFC'), 'aiff')).toBe(false)
  })

  // Windows hands paths with backslashes, and the folder is the one the file sits in there too.
  it('stays put for a Windows path naming the same file', () => {
    expect(pathMoves('C:\\Music\\Hills.aiff', 'Hills', 'aiff')).toBe(false)
  })
})
