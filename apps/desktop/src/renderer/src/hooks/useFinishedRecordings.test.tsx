// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Recording } from '../../../shared/recorder'
import i18n from '../i18n'
import { createActionLineStore } from '../lib/actionLine'
import { installApi } from '../test/api'
import { createFakeRecorder } from '../test/fakeRecorder'
import { useFinishedRecordings } from './useFinishedRecordings'

const TAKE: Recording = {
  path: '/rec/take.wav',
  rate: 44_100,
  seconds: 60,
  bits: 24,
  peak: 0.5,
  clips: 0,
  lost: 0,
  overloads: 0,
  why: 'asked',
}
const DONE = { phase: 'done', recording: TAKE } as const

let fake: ReturnType<typeof createFakeRecorder>
// What main and the list do, in the order they do it.
let log: string[]
// What the disk has of each recording main still lists.
let listed: Recording[]

function setup({
  initial = {} as Parameters<typeof createFakeRecorder>[0],
  shown = false,
  add = (paths: string[]): string[] | Promise<string[]> => paths,
} = {}) {
  fake = createFakeRecorder({ phase: 'off', ...initial })
  vi.mocked(fake.api.keep).mockImplementation(async (name) => {
    const { recording } = fake.state()
    if (!recording) return null
    log.push(`keep ${name}`)
    const path = `/rec/${name}.wav`
    listed = listed.map((r) => (r.path === recording.path ? { ...r, path } : r))
    fake.set({ phase: 'off', recording: null })
    return path
  })
  vi.mocked(fake.api.settle).mockImplementation(async (path) => {
    log.push(`settle ${path}`)
    listed = listed.filter((r) => r.path !== path)
  })
  vi.mocked(fake.api.pending).mockImplementation(async () => listed)
  installApi({ recorder: fake.api })
  const line = createActionLineStore()
  const onSplit = vi.fn()
  const addToTracks = vi.fn(async (paths: string[]) => {
    const added = await add(paths)
    log.push(`add ${paths.join()}`)
    return added.map((inputPath) => ({ inputPath }) as never)
  })
  const view = renderHook(
    (isShown: boolean) => useFinishedRecordings({ shown: isShown, addToTracks, onSplit, line }),
    { initialProps: shown },
  )
  return {
    ...view,
    addToTracks,
    onSplit,
    told: () => line.getState().message,
  }
}
const settled = (): Promise<void> =>
  act(async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve()
  })

beforeEach(async () => {
  log = []
  listed = []
  vi.useFakeTimers({ now: new Date(2027, 0, 1, 21, 0), toFake: ['Date'] })
  await i18n.changeLanguage('es')
})
afterEach(async () => {
  cleanup()
  vi.useRealTimers()
  await i18n.changeLanguage('en')
})

describe('a recording finished in the window', () => {
  it('is added and only then forgotten by the recorder, and split if that was asked', async () => {
    const { result, onSplit } = setup({ initial: DONE, shown: true })
    await settled()
    expect(log).toEqual([])
    await act(() => result.current.finishRecording('Warehouse', 'split'))
    expect(log).toEqual(['keep Warehouse', 'add /rec/Warehouse.wav', 'settle /rec/Warehouse.wav'])
    expect(onSplit).toHaveBeenCalledExactlyOnceWith({ inputPath: '/rec/Warehouse.wav' })
  })

  it('is only added when it is wanted whole', async () => {
    const { result, onSplit } = setup({ initial: DONE, shown: true })
    await act(() => result.current.finishRecording('Warehouse', 'add'))
    expect(log).toHaveLength(3)
    expect(onSplit).not.toHaveBeenCalled()
  })

  // Nothing else remembers it. It comes back the next time Surco opens.
  it('stays with the recorder when it does not get to the list', async () => {
    const { result, onSplit } = setup({ initial: DONE, shown: true, add: () => [] })
    await act(() => result.current.finishRecording('Warehouse', 'split'))
    expect(log).toEqual(['keep Warehouse', 'add /rec/Warehouse.wav'])
    expect(onSplit).not.toHaveBeenCalled()
  })

  it('is added once when its button also closes the window', async () => {
    const { result, rerender } = setup({ initial: DONE, shown: true })
    await settled()
    act(() => void result.current.finishRecording('Warehouse', 'split'))
    rerender(false)
    await settled()
    expect(log.filter((l) => l.startsWith('add'))).toEqual(['add /rec/Warehouse.wav'])
  })

  it('is added whole when the window closes without an answer, with the name it had', async () => {
    const { result, rerender, onSplit, told } = setup({
      initial: { ...DONE, recording: { ...TAKE, lost: 44_100 } },
      shown: true,
    })
    await settled()
    result.current.nameRecording(TAKE.path, 'Half written')
    rerender(false)
    await settled()
    expect(log).toEqual([
      'keep Half written',
      'add /rec/Half written.wav',
      'settle /rec/Half written.wav',
    ])
    expect(onSplit).not.toHaveBeenCalled()
    // The window had already said it.
    expect(told()).toBeNull()
  })
})

describe('a recording that ends with its window closed', () => {
  it('is added whole with the name it would have been offered', async () => {
    const { told } = setup({ initial: { phase: 'recording' } })
    await settled()
    expect(log).toEqual([])
    act(() => fake.set(DONE))
    await settled()
    expect(log).toEqual([
      'keep Grabación 1 ene 2027',
      'add /rec/Grabación 1 ene 2027.wav',
      'settle /rec/Grabación 1 ene 2027.wav',
    ])
    expect(told()).toBeNull()
  })

  // There was no window to say it in, and a gap nobody tells is a fault.
  it('says what went wrong with it', async () => {
    const { told } = setup({ initial: { phase: 'recording' } })
    await settled()
    act(() => fake.set({ ...DONE, recording: { ...TAKE, why: 'device', lost: 13_230 } }))
    await settled()
    expect(told()).toMatchObject({
      tone: 'warn',
      text: 'Se ha parado al desconectarse la entrada. Falta sonido, 0,3 s en total',
    })
  })

  // Its name is the second it began, which a clock set back repeats.
  it('adds the next one too, with a name of its own, when its file is called the same', async () => {
    const { result, rerender } = setup({ initial: DONE, shown: true })
    await settled()
    result.current.nameRecording(TAKE.path, 'First')
    rerender(false)
    await settled()
    act(() => fake.set({ ...DONE, recording: { ...TAKE, lost: 44_100 } }))
    await settled()
    expect(log.filter((l) => l.startsWith('keep'))).toEqual([
      'keep First',
      'keep Grabación 1 ene 2027',
    ])
  })

  // The name belongs to the recording it was written for.
  it('does not take the name of the one before', async () => {
    const { result } = setup({ initial: { phase: 'recording' } })
    await settled()
    result.current.nameRecording('/rec/other.wav', 'Other')
    act(() => fake.set(DONE))
    await settled()
    expect(log[0]).toBe('keep Grabación 1 ene 2027')
  })
})

describe('the recordings nobody took charge of', () => {
  const LEFT: Recording = { ...TAKE, path: '/rec/left.wav', why: 'closed' }
  const OTHER: Recording = { ...TAKE, path: '/rec/other.wav', why: 'asked' }
  const adds = (): string[] => log.filter((l) => l.startsWith('add'))

  it('are added when Surco opens, forgotten only then, and told', async () => {
    listed = [LEFT, OTHER]
    const { told, onSplit } = setup()
    await settled()
    expect(log).toEqual([
      'add /rec/left.wav,/rec/other.wav',
      'settle /rec/left.wav',
      'settle /rec/other.wav',
    ])
    expect(told()).toMatchObject({ tone: 'done', text: '2 grabaciones recuperadas' })
    expect(onSplit).not.toHaveBeenCalled()
  })

  it('are told with what is wrong with the only one', async () => {
    listed = [{ ...LEFT, bits: null, lost: null, overloads: null }]
    const { told } = setup()
    await settled()
    expect(told()).toMatchObject({
      tone: 'warn',
      text: 'Grabación recuperada. No se sabe si falta sonido',
    })
  })

  it('are told with what is wrong with any of them, once', async () => {
    const cut = { bits: null, lost: null, overloads: null }
    listed = [{ ...LEFT, ...cut }, { ...OTHER, ...cut }, TAKE]
    const { told } = setup()
    await settled()
    expect(told()).toMatchObject({
      tone: 'warn',
      text: '3 grabaciones recuperadas. No se sabe si falta sonido',
    })
  })

  it('stay with the recorder when they do not get to the list', async () => {
    listed = [LEFT, OTHER]
    const { told } = setup({ add: (paths) => paths.slice(0, 1) })
    await settled()
    expect(log).toEqual(['add /rec/left.wav,/rec/other.wav', 'settle /rec/left.wav'])
    expect(told()).toMatchObject({ text: 'Grabación recuperada' })
  })

  // A network disk can hand back the accents of a name in its own way.
  it('are forgotten by the name main knows them by', async () => {
    listed = [{ ...LEFT, path: '/rec/Sesión.wav'.normalize('NFC') }]
    setup({ add: (paths) => paths.map((path) => path.normalize('NFD')) })
    await settled()
    expect(listed).toEqual([])
  })

  it('leave the list and the line alone when there are none', async () => {
    const { addToTracks, told } = setup()
    await settled()
    expect(addToTracks).not.toHaveBeenCalled()
    expect(told()).toBeNull()
  })

  // Main gives it twice: as what it has just finished, and as one nobody took charge of.
  it('are added once when the page comes back with one just finished', async () => {
    listed = [TAKE, LEFT]
    setup({ initial: DONE })
    await settled()
    expect(adds()).toEqual(['add /rec/Grabación 1 ene 2027.wav', 'add /rec/left.wav'])
    expect(listed).toEqual([])
  })

  it('are added once when they are given before the one just finished has its name', async () => {
    listed = [TAKE]
    setup({ initial: { phase: 'recording' } })
    const keep = vi.mocked(fake.api.keep).getMockImplementation()
    vi.mocked(fake.api.keep).mockImplementation(async (name) => {
      await vi.waitFor(() => expect(fake.api.pending).toHaveResolved())
      return keep?.(name) ?? null
    })
    act(() => fake.set(DONE))
    await settled()
    await vi.waitFor(() => expect(listed).toEqual([]))
    await settled()
    expect(adds()).toEqual(['add /rec/Grabación 1 ene 2027.wav'])
  })

  // A disk that does not answer can hold the first one for long.
  it('do not wait for the one just finished to get to the list', async () => {
    listed = [TAKE, LEFT]
    setup({
      initial: DONE,
      add: (paths) => (paths[0].includes('Grabación') ? new Promise(() => {}) : paths),
    })
    await settled()
    expect(log).toContain('settle /rec/left.wav')
    expect(adds()).toEqual(['add /rec/left.wav'])
  })

  // It was being recorded when the page asked what was left.
  it('do not keep out one that ends after the page came back', async () => {
    setup({ initial: { phase: 'recording' } })
    await settled()
    listed = [TAKE]
    act(() => fake.set(DONE))
    await settled()
    expect(adds()).toEqual(['add /rec/Grabación 1 ene 2027.wav'])
  })

  it('are not asked for where there is no recorder', async () => {
    setup({ initial: { supported: false } })
    await settled()
    expect(fake.api.pending).not.toHaveBeenCalled()
  })
})
