import { describe, expect, it } from 'vitest'
import de from './locales/de.json'

// The two Activity rows of one Music tab delete sit side by side, and German named the same
// tracks "Titel" in one and "Tracks" in the other, as if they were different things.
describe('the Music tab removal rows in German', () => {
  it('name the deleted tracks with the same word', () => {
    const { activity } = de
    for (const label of [
      activity.musicRemovalWritten_one,
      activity.musicRemovalWritten_other,
      activity.musicRemovalUnlisted_one,
      activity.musicRemovalUnlisted_other,
    ]) {
      expect(label).toMatch(/\bTracks?\b/)
      expect(label).not.toContain('Titel')
    }
  })
})
