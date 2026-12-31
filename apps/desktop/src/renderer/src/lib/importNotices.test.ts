import { describe, expect, it, vi } from 'vitest'
import { createActionLineStore } from './actionLine'
import { createAppStore } from './appStore'
import { createImportLine, pushMetaReadFailed } from './importNotices'

const setup = () => {
  const line = createActionLineStore()
  return { line, said: createImportLine(line), text: () => line.getState().message?.text }
}

describe('createImportLine', () => {
  // A folder walk closes one count per folder, with what is left out so far.
  it('says a count again in its place instead of adding one per folder', () => {
    const { said, text } = setup()
    said.say('duplicates-skipped', '2 already in the list')
    said.say('duplicates-skipped', '5 already in the list')
    expect(text()).toBe('5 already in the list')
  })

  // The line holds one message, so the second thing an import says would hide the first.
  it('joins what one import has to say, with the way to review it', () => {
    const { line, said, text } = setup()
    const run = vi.fn()
    said.say('review', '1 duplicate', { label: 'Review', run })
    said.say('not-audio-skipped', '3 skipped, not audio')
    expect(text()).toBe('1 duplicate · 3 skipped, not audio')
    expect(line.getState().message?.action?.run).toBe(run)
  })

  it('says nothing of an earlier import with a later one', () => {
    const { line, said, text } = setup()
    said.say('review', '1 duplicate', { label: 'Review', run: vi.fn() })
    said.start()
    said.say('duplicates-skipped', '2 already in the list')
    expect(text()).toBe('2 already in the list')
    expect(line.getState().message?.action).toBeUndefined()
  })

  it('begins again once another message took its place', () => {
    const { line, said, text } = setup()
    said.say('not-audio-skipped', '3 skipped, not audio')
    line.say({ text: '2 tracks removed', tone: 'done' })
    said.say('duplicates-skipped', '2 already in the list')
    expect(text()).toBe('2 already in the list')
  })
})

describe('pushMetaReadFailed', () => {
  // Hundreds of unreadable folders would stack a card each while the import runs.
  it('replaces the previous card, which leaves on its own', () => {
    const store = createAppStore()
    pushMetaReadFailed(store, 'could not read 1 file')
    pushMetaReadFailed(store, 'could not read 3 files')
    const { toasts } = store.getState()
    expect(toasts.map((t) => t.message)).toEqual(['could not read 3 files'])
    expect(toasts[0].duration).toBeGreaterThan(0)
  })
})
