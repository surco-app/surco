import { describe, expect, it, vi } from 'vitest'
import { createActionLineStore } from './actionLine'
import { createImportLine } from './importNotices'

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

  // «No audio» and «1 skipped, not audio» say the same thing of the same files.
  it('says once that nothing was audio, as a warning that waits to be closed', () => {
    const { line, said, text } = setup()
    said.say('not-audio-skipped', '1 skipped, not audio')
    said.noAudio('No audio there')
    expect(text()).toBe('No audio there')
    expect(line.getState().message?.tone).toBe('warn')
  })

  // Left there, it would deny the audio that comes in now.
  it('takes back that nothing was audio when another import starts', () => {
    const { line, said } = setup()
    said.noAudio('No audio Surco can read')
    said.start()
    expect(line.getState().message).toBeNull()
  })

  it('starts another import without taking what else the line says', () => {
    const { line, said, text } = setup()
    said.noAudio('No audio Surco can read')
    line.say({ text: '2 left out', tone: 'warn' })
    said.start()
    expect(text()).toBe('2 left out')
  })

  it('takes the count back when it was said somewhere else that nothing was audio', () => {
    const { line, said } = setup()
    said.say('not-audio-skipped', '1 skipped, not audio')
    said.noAudio()
    expect(line.getState().message).toBeNull()
  })

  it('leaves alone what the line says of something else when nothing was audio', () => {
    const { line, said, text } = setup()
    said.say('duplicates-skipped', '2 already in the list')
    line.say({ text: '2 tracks removed', tone: 'done' })
    said.noAudio()
    expect(text()).toBe('2 tracks removed')
  })

  it('begins again once another message took its place', () => {
    const { line, said, text } = setup()
    said.say('not-audio-skipped', '3 skipped, not audio')
    line.say({ text: '2 tracks removed', tone: 'done' })
    said.say('duplicates-skipped', '2 already in the list')
    expect(text()).toBe('2 already in the list')
  })
})

describe('the files of an import whose tags could not be read', () => {
  // Each folder of a walk closes its own count: a row each would fill Activity, and only the
  // last one would leave the files of the others untold.
  it('adds up the folders of one import in one row', () => {
    const { said } = setup()
    const tell = vi.fn().mockReturnValueOnce('row-1').mockReturnValueOnce('row-2')
    said.unread(['a'], tell)
    said.unread(['b', 'c'], tell)
    expect(tell.mock.calls).toEqual([
      [['a'], undefined],
      [['a', 'b', 'c'], 'row-1'],
    ])
  })

  it('counts a later import on its own, and leaves the row of the one before', () => {
    const { said } = setup()
    const tell = vi.fn().mockReturnValue('row')
    said.unread(['a', 'b'], tell)
    said.start()
    said.unread(['c'], tell)
    expect(tell).toHaveBeenLastCalledWith(['c'], undefined)
  })

  // Other counts of the same import begin the line again, and have nothing to do with these.
  it('keeps adding up when the line says something else of the import', () => {
    const { said } = setup()
    const tell = vi.fn().mockReturnValue('row')
    said.unread(['a', 'b'], tell)
    said.say('duplicates-skipped', '2 already in the list')
    said.unread(['c'], tell)
    expect(tell).toHaveBeenLastCalledWith(['a', 'b', 'c'], 'row')
  })
})
