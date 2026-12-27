import { describe, expect, it } from 'vitest'
import { playlistNameRefused } from './playlistNames'

describe('playlistNameRefused', () => {
  it('refuses in Serato and VirtualDJ a name with a slash, which they read as a path', () => {
    expect(playlistNameRefused('serato', 'Bases / Makina', 'darwin')).toBe(true)
    expect(playlistNameRefused('virtualdj', 'Bases / Makina', 'darwin')).toBe(true)
    expect(playlistNameRefused('rekordbox', 'Bases / Makina', 'darwin')).toBe(false)
    expect(playlistNameRefused('traktor', 'Bases / Makina', 'darwin')).toBe(false)
  })

  it('refuses the separators each program keeps for itself', () => {
    expect(playlistNameRefused('serato', 'a%%b', 'darwin')).toBe(true)
    expect(playlistNameRefused('engine', 'a;b', 'darwin')).toBe(true)
    expect(playlistNameRefused('virtualdj', 'a:b', 'darwin')).toBe(true)
    expect(playlistNameRefused('virtualdj', 'a?b', 'darwin')).toBe(false)
    expect(playlistNameRefused('virtualdj', 'a?b', 'win32')).toBe(true)
  })

  it('refuses an empty name everywhere', () => {
    for (const program of ['rekordbox', 'traktor', 'engine', 'serato', 'virtualdj'] as const)
      expect(playlistNameRefused(program, '  ', 'darwin')).toBe(true)
  })
})
