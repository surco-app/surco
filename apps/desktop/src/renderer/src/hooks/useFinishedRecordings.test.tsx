// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Recording } from '../../../shared/recorder'
import i18n from '../i18n'
import { createActionLineStore, type LineAction } from '../lib/actionLine'
import { installApi } from '../test/api'
import { createFakeRecorder } from '../test/fakeRecorder'
import type { TrackItem } from '../types'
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

// What the list shows.
let rows: string[]
const same = (path: string): string => path.normalize('NFC')
// A row goes on being the same one under another name.
let ids: Map<string, string>
const idOf = (path: string): string => ids.get(path) ?? path
// What the saved session has.
const ALL = { has: () => true } as unknown as ReadonlySet<string>
const NOTHING: ReadonlySet<string> = new Set()

function setup({
  initial = {} as Parameters<typeof createFakeRecorder>[0],
  shown = false,
  saved = ALL,
  reopen = null as LineAction | null,
  recalled = Promise.resolve(),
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
  vi.mocked(fake.api.settle).mockImplementation(async (path, movedTo) => {
    log.push(movedTo ? `moved ${path} ${movedTo}` : `settle ${path}`)
    listed = listed.filter((r) => r.path !== path)
  })
  vi.mocked(fake.api.pending).mockImplementation(async () => listed)
  installApi({ recorder: fake.api })
  const line = createActionLineStore()
  const onSplit = vi.fn()
  const addToTracks = vi.fn(async (paths: string[], _quiet: boolean) => {
    const added = await add(paths)
    log.push(`add ${paths.join()}`)
    rows = [...rows, ...added]
  })
  const rowsOf = (paths: string[]): TrackItem[] =>
    rows
      .filter((row) => paths.some((path) => same(path) === same(row)))
      .map((inputPath) => ({ id: idOf(inputPath), inputPath }) as TrackItem)
  const followFile = vi.fn((from: string, to: string) => {
    log.push(`follow ${from} ${to}`)
    ids.set(to, idOf(from))
    rows = rows.map((row) => (row === from ? to : row))
  })
  const onRecovered = vi.fn()
  const recallEdits = vi.fn((paths: string[]) => {
    log.push(`recall ${paths.join()}`)
    return recalled
  })
  let props = { shown, saved, reopen, reopening: false }
  const view = renderHook(
    (now: typeof props) =>
      useFinishedRecordings({
        shown: now.shown,
        saved: now.saved,
        recallEdits,
        reopen: now.reopen,
        reopening: now.reopening,
        tracks: rowsOf(rows),
        rowsOf,
        rowById: (id) => rowsOf(rows).find((row) => row.id === id),
        addToTracks,
        followFile,
        onRecovered,
        onSplit,
        line,
      }),
    { initialProps: props },
  )
  const change = (next: Partial<typeof props>): void => {
    props = { ...props, ...next }
    view.rerender(props)
  }
  return {
    ...view,
    rerender: (isShown: boolean) => change({ shown: isShown }),
    change,
    addToTracks,
    followFile,
    onRecovered,
    onSplit,
    line,
    told: () => line.getState().message,
  }
}
const settled = (): Promise<void> =>
  act(async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve()
  })

beforeEach(async () => {
  log = []
  rows = []
  ids = new Map()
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
    expect(onSplit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ inputPath: '/rec/Warehouse.wav' }),
    )
  })

  it('is only added when it is wanted whole', async () => {
    const { result, onSplit } = setup({ initial: DONE, shown: true })
    await act(() => result.current.finishRecording('Warehouse', 'add'))
    expect(log).toHaveLength(3)
    expect(onSplit).not.toHaveBeenCalled()
  })

  // Nothing else remembers it. It comes back the next time Surco opens.
  it('stays with the recorder when it does not get to the list', async () => {
    const { result, onSplit, told } = setup({ initial: DONE, shown: true, add: () => [] })
    await act(() => result.current.finishRecording('Warehouse', 'split'))
    expect(log).toEqual(['keep Warehouse', 'add /rec/Warehouse.wav'])
    expect(onSplit).not.toHaveBeenCalled()
    expect(told()).toMatchObject({
      tone: 'warn',
      text: 'La grabación está guardada, pero no ha llegado a la lista',
    })
  })

  it('is told as safe also when the files cannot even be asked for', async () => {
    const { result, told } = setup({
      initial: DONE,
      shown: true,
      add: () => Promise.reject(new Error('EIO')),
    })
    await act(() => result.current.finishRecording('Warehouse', 'add'))
    expect(told()).toMatchObject({ tone: 'warn' })
    expect(log).toEqual(['keep Warehouse'])
  })

  // On a disk that is gone nobody answers, neither yes nor no.
  it('is told as safe while its disk does not answer, and no longer once it is in the list', async () => {
    let found = (_: string[]): void => {}
    const { result, told } = setup({
      initial: DONE,
      shown: true,
      add: () =>
        new Promise((resolve) => {
          found = resolve
        }),
    })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    act(() => void result.current.finishRecording('Warehouse', 'add'))
    await settled()
    act(() => vi.advanceTimersByTime(9_000))
    expect(told()).toBeNull()
    act(() => vi.advanceTimersByTime(1_000))
    expect(told()).toMatchObject({ tone: 'warn' })
    found(['/rec/Warehouse.wav'])
    await settled()
    expect(told()).toBeNull()
    expect(log.at(-1)).toBe('settle /rec/Warehouse.wav')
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
    const { result, rerender, onSplit, told, addToTracks } = setup({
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
    // Closing it is an answer, so the list may come forward with it.
    expect(addToTracks).toHaveBeenLastCalledWith(['/rec/Half written.wav'], false)
  })
})

describe('a recording on its way to the trash', () => {
  const DISCARDED = '/rec/take.wav'

  it.each(['discarding', 'discardingLate', 'naming'] as const)(
    'is not added when the window closes while it is %s',
    async (going) => {
      const { rerender } = setup({ initial: { ...DONE, going }, shown: true })
      await settled()
      rerender(false)
      await settled()
      expect(log).toEqual([])
    },
  )

  // The trash said no, so it is a recording like any other.
  it('is added when its window closes after the trash did not take it', async () => {
    const { rerender } = setup({ initial: { ...DONE, going: 'notDiscarded' }, shown: true })
    await settled()
    rerender(false)
    await settled()
    expect(log).toHaveLength(3)
  })

  it('is told in the bar when the trash does not take it with no window left to say it', async () => {
    const { told } = setup()
    await settled()
    act(() => fake.news({ what: 'notDiscarded', path: DISCARDED }))
    expect(told()).toMatchObject({
      tone: 'warn',
      text: 'La grabación no se ha podido mover a la papelera',
    })
  })
})

describe('a name that lands once the recording was handed over', () => {
  const named = { what: 'named', path: '/rec/take.wav', to: '/rec/Warehouse.wav' } as const
  // Main gives the old path back when the disk does not answer in time.
  const late = (): void => {
    vi.mocked(fake.api.keep).mockImplementation(async () => {
      fake.set({ phase: 'off', recording: null })
      return named.path
    })
  }

  it('takes the row to the file, and adds no other', async () => {
    const { result } = setup({ initial: DONE, shown: true })
    late()
    await act(() => result.current.finishRecording('Warehouse', 'add'))
    expect(log).toEqual(['add /rec/take.wav', 'settle /rec/take.wav'])
    act(() => fake.news(named))
    await settled()
    expect(log.slice(2)).toEqual([
      'follow /rec/take.wav /rec/Warehouse.wav',
      'settle /rec/Warehouse.wav',
    ])
    expect(rows).toEqual(['/rec/Warehouse.wav'])
  })

  it('adds the file where it is when the name lands on its way to the list', async () => {
    let found = (_: string[]): void => {}
    const { result, onSplit } = setup({
      initial: DONE,
      shown: true,
      add: (paths) =>
        paths[0] === named.path
          ? new Promise((resolve) => {
              found = resolve
            })
          : paths,
    })
    late()
    act(() => void result.current.finishRecording('Warehouse', 'split'))
    await settled()
    act(() => fake.news(named))
    await settled()
    expect(rows).toEqual([])
    found([])
    await settled()
    expect(rows).toEqual(['/rec/Warehouse.wav'])
    expect(log.at(-1)).toBe('settle /rec/Warehouse.wav')
    expect(onSplit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ inputPath: '/rec/Warehouse.wav' }),
    )
  })

  it('takes the row to the file when the name lands just after it was found', async () => {
    let found = (_: string[]): void => {}
    const { result } = setup({
      initial: DONE,
      shown: true,
      add: () =>
        new Promise((resolve) => {
          found = resolve
        }),
    })
    late()
    act(() => void result.current.finishRecording('Warehouse', 'add'))
    await settled()
    act(() => fake.news(named))
    found([named.path])
    await settled()
    expect(rows).toEqual(['/rec/Warehouse.wav'])
    expect(listed).toEqual([])
    expect(log.at(-1)).toBe('settle /rec/Warehouse.wav')
  })

  it('brings one that did not get to the list, and no longer says so', async () => {
    const { result, told } = setup({
      initial: DONE,
      shown: true,
      add: (paths) => (paths[0] === named.path ? [] : paths),
    })
    late()
    await act(() => result.current.finishRecording('Warehouse', 'add'))
    expect(told()).not.toBeNull()
    act(() => fake.news(named))
    await settled()
    expect(rows).toEqual(['/rec/Warehouse.wav'])
    expect(told()).toBeNull()
  })

  // Taken out of the list by hand, it was not forgotten by mistake.
  it('does not bring back one that was taken out of the list', async () => {
    const { result } = setup({ initial: DONE, shown: true })
    late()
    await act(() => result.current.finishRecording('Warehouse', 'add'))
    rows = []
    act(() => fake.news(named))
    await settled()
    expect(rows).toEqual([])
    // An undo can still bring it back.
    expect(log).toContain('follow /rec/take.wav /rec/Warehouse.wav')
    expect(log.at(-1)).toBe('settle /rec/Warehouse.wav')
  })

  // Its row is now what the conversion wrote, and what it was made from would be in no list.
  it('brings the recording when its row was converted to another file meanwhile', async () => {
    const { result } = setup({ initial: DONE, shown: true })
    late()
    await act(() => result.current.finishRecording('Warehouse', 'add'))
    rows = ['/rec/take.aiff']
    ids.set('/rec/take.aiff', '/rec/take.wav')
    act(() => fake.news(named))
    await settled()
    expect(rows).toEqual(['/rec/take.aiff', '/rec/Warehouse.wav'])
  })

  // The name was typed by hand, and only the recorder had it.
  it('tells the name that could not be put', async () => {
    const { told } = setup()
    await settled()
    act(() => fake.news({ what: 'notNamed', path: named.path, name: 'Warehouse' }))
    expect(told()).toMatchObject({
      tone: 'warn',
      text: 'La grabación no se ha podido llamar «Warehouse»',
    })
  })
})

describe('a recording of this run in the list', () => {
  const finish = async () => {
    const s = setup({ initial: DONE, shown: true, saved: NOTHING })
    await act(() => s.result.current.finishRecording('Warehouse', 'add'))
    await settled()
    return s
  }

  // The session waits for every row to have its tags, and a crash meanwhile would leave the
  // recording in neither place.
  it('stays with the recorder until the saved session has it', async () => {
    const { change } = await finish()
    expect(log).toEqual(['keep Warehouse', 'add /rec/Warehouse.wav'])
    change({ saved: new Set(['/music/another.wav']) })
    await settled()
    expect(log).toHaveLength(2)
    change({ saved: new Set(['/rec/Warehouse.wav']) })
    await settled()
    expect(log.slice(2)).toEqual(['settle /rec/Warehouse.wav'])
  })

  // Dropping its changes puts a new row in the place of the one it had.
  it('stays with the recorder when its row is made anew', async () => {
    const { change } = await finish()
    for (const id of ['second', 'third']) {
      ids.set('/rec/Warehouse.wav', id)
      change({})
      await settled()
    }
    expect(log).toHaveLength(2)
    change({ saved: new Set(['/rec/Warehouse.wav']) })
    await settled()
    expect(log.slice(2)).toEqual(['settle /rec/Warehouse.wav'])
  })

  it('is forgotten once it is taken out of the list', async () => {
    const { change } = await finish()
    rows = []
    change({})
    await settled()
    expect(log.slice(2)).toEqual(['settle /rec/Warehouse.wav'])
  })

  it('is listed under the name that lands late until the session has that one', async () => {
    const { change } = await finish()
    act(() => fake.news({ what: 'named', path: '/rec/Warehouse.wav', to: '/rec/Later.wav' }))
    change({ saved: new Set(['/rec/Warehouse.wav']) })
    await settled()
    expect(log.filter((l) => l.startsWith('settle'))).toEqual([])
    change({ saved: new Set(['/rec/Later.wav']) })
    await settled()
    expect(log.at(-1)).toBe('settle /rec/Later.wav')
  })
})

describe('a recording that ends with its window closed', () => {
  it('is added whole with the name it would have been offered', async () => {
    const { told, addToTracks } = setup({ initial: { phase: 'recording' } })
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
    // Nobody asked for it, so it takes the DJ from nothing.
    expect(addToTracks).toHaveBeenLastCalledWith(['/rec/Grabación 1 ene 2027.wav'], true)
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
    const { told, onSplit, addToTracks, onRecovered } = setup()
    await settled()
    expect(addToTracks).toHaveBeenCalledExactlyOnceWith(['/rec/left.wav', '/rec/other.wav'], true)
    expect(onRecovered).toHaveBeenCalledExactlyOnceWith(['/rec/left.wav', '/rec/other.wav'])
    expect(onRecovered.mock.invocationCallOrder[0]).toBeLessThan(
      addToTracks.mock.invocationCallOrder[0],
    )
    // What was typed for them the last time is there before their rows are.
    expect(log).toEqual([
      'recall /rec/left.wav,/rec/other.wav',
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
      text: 'Grabación recuperada. Puede que falte sonido',
    })
  })

  it('are told with what is wrong with any of them, once', async () => {
    const cut = { bits: null, lost: null, overloads: null }
    listed = [{ ...LEFT, ...cut }, { ...OTHER, ...cut }, TAKE]
    const { told } = setup()
    await settled()
    expect(told()).toMatchObject({
      tone: 'warn',
      text: '3 grabaciones recuperadas. Puede que falte sonido',
    })
  })

  it('stay with the recorder when they do not get to the list', async () => {
    listed = [LEFT, OTHER]
    const { told } = setup({ add: (paths) => paths.slice(0, 1) })
    await settled()
    expect(log.slice(1)).toEqual(['add /rec/left.wav,/rec/other.wav', 'settle /rec/left.wav'])
    expect(told()).toMatchObject({
      tone: 'warn',
      text: 'La grabación está guardada, pero no ha llegado a la lista',
    })
  })

  // The session that is offered back does not hold them, and nothing else would remember them.
  it('stay with the recorder until the saved session has them', async () => {
    listed = [LEFT]
    const { change } = setup({ saved: NOTHING })
    await settled()
    expect(rows).toEqual([LEFT.path])
    expect(log.slice(1)).toEqual(['add /rec/left.wav'])
    change({ saved: new Set([LEFT.path]) })
    await settled()
    expect(log.at(-1)).toBe('settle /rec/left.wav')
  })

  // The list can be on a share that is gone, and the DJ would not know that they are safe.
  it.each(['the last session', 'the disk'] as const)(
    'are told as safe while %s does not answer, and as recovered once they are in the list',
    async (what) => {
      listed = [LEFT, OTHER]
      let answer = (): void => {}
      const wait = new Promise<void>((resolve) => {
        answer = resolve
      })
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const { told } = setup(
        what === 'the disk' ? { add: (paths) => wait.then(() => paths) } : { recalled: wait },
      )
      await settled()
      act(() => vi.advanceTimersByTime(9_000))
      expect(told()).toBeNull()
      act(() => vi.advanceTimersByTime(1_000))
      expect(told()).toMatchObject({
        tone: 'warn',
        text: '2 grabaciones están guardadas, pero no han llegado a la lista',
      })
      answer()
      await settled()
      expect(told()).toMatchObject({ text: '2 grabaciones recuperadas' })
    },
  )

  it('come without what was typed for them when the last session cannot be read', async () => {
    listed = [LEFT]
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    const recalled = Promise.reject(new Error('no session'))
    recalled.catch(() => {})
    setup({ recalled })
    await settled()
    expect(rows).toEqual([LEFT.path])
  })

  // The last session can be on a share that takes long, and its edits are waited for.
  it('are followed to a name that lands while the last session is read', async () => {
    listed = [LEFT]
    let read = (): void => {}
    setup({
      recalled: new Promise((resolve) => {
        read = resolve
      }),
      add: (paths) => paths.filter((path) => path !== LEFT.path),
    })
    await settled()
    act(() => fake.news({ what: 'named', path: LEFT.path, to: '/rec/Warehouse.wav' }))
    read()
    await settled()
    expect(rows).toEqual(['/rec/Warehouse.wav'])
    expect(log.at(-1)).toBe('settle /rec/Warehouse.wav')
  })

  it('are forgotten when the DJ takes them out of the list', async () => {
    listed = [LEFT, OTHER]
    const { change, onRecovered } = setup({ saved: NOTHING })
    await settled()
    change({})
    rows = [OTHER.path]
    change({})
    await settled()
    expect(log.slice(2)).toEqual(['settle /rec/left.wav'])
    // An undo would bring it back as something the DJ wants in the list.
    expect(onRecovered).toHaveBeenLastCalledWith([OTHER.path])
  })

  it('go on being recovered when their row is made anew, and converted after that', async () => {
    listed = [LEFT]
    const { change, onRecovered } = setup({ saved: NOTHING })
    await settled()
    ids.set(LEFT.path, 'second')
    change({})
    await settled()
    expect(log.slice(2)).toEqual([])
    expect(onRecovered).toHaveBeenCalledTimes(1)
    rows = ['/rec/left.aiff']
    ids.set('/rec/left.aiff', 'second')
    change({})
    await settled()
    expect(log.slice(2)).toEqual(['moved /rec/left.wav /rec/left.aiff'])
  })

  // Converted in its place it is another file, and it is that one what a crash would leave behind.
  it('are remembered by the recorder under the file they are converted to', async () => {
    listed = [LEFT]
    const { change, onRecovered } = setup({ saved: NOTHING })
    await settled()
    rows = ['/rec/left.aiff']
    ids.set('/rec/left.aiff', LEFT.path)
    change({})
    await settled()
    expect(log.slice(2)).toEqual(['moved /rec/left.wav /rec/left.aiff'])
    expect(onRecovered).toHaveBeenLastCalledWith(['/rec/left.aiff'])
    change({ saved: new Set(['/rec/left.aiff']) })
    await settled()
    expect(log.slice(3)).toEqual(['settle /rec/left.aiff'])
  })

  describe('with a session to reopen', () => {
    const reopen = { label: 'Reabrir', run: vi.fn() }

    it('are told with the way back to it, which stays there', async () => {
      listed = [LEFT]
      const { told, line } = setup({ saved: NOTHING, reopen })
      await settled()
      expect(told()).toMatchObject({ text: 'Grabación recuperada', action: reopen })
      // Something that comes with nothing done in Surco does not take it away.
      act(() => void line.arrive({ text: 'x', tone: 'done' }))
      expect(told()).toMatchObject({ action: reopen })
    })

    it('offer it again once another message has left the line, or the one that was there', async () => {
      listed = [LEFT]
      const { told, line } = setup({ saved: NOTHING, reopen })
      line.arrive({ text: 'two were left out', tone: 'warn' })
      await settled()
      expect(told()?.action).toBeUndefined()
      act(() => line.leave(told()?.id ?? 0))
      expect(told()).toMatchObject({ action: reopen })
      act(() => void line.say({ text: 'removed 1', tone: 'done' }))
      act(() => line.leave(told()?.id ?? 0))
      expect(told()).toMatchObject({ text: 'Grabación recuperada', action: reopen })
    })

    // Its drive was not connected, and the DJ can connect it and try again.
    it('offer it again when it could not be reopened', async () => {
      listed = [LEFT]
      const { told, change, line } = setup({ saved: NOTHING, reopen })
      await settled()
      act(() => line.leave(told()?.id ?? 0))
      change({ reopen: null, reopening: true })
      expect(told()).toBeNull()
      act(() => void line.say({ text: 'nothing to open', tone: 'plain' }))
      change({ reopen, reopening: false })
      expect(told()?.text).toBe('nothing to open')
      act(() => line.leave(told()?.id ?? 0))
      expect(told()).toMatchObject({ action: reopen })
    })

    it('stop offering it once it is reopened', async () => {
      listed = [LEFT]
      const { told, change, line } = setup({ saved: NOTHING, reopen })
      await settled()
      act(() => line.leave(told()?.id ?? 0))
      change({ reopen: null, reopening: true })
      change({ reopening: false })
      expect(told()).toBeNull()
      change({ reopen })
      expect(told()).toBeNull()
    })

    // The saved list can take longer to read than the recordings.
    it('offer it when the session is known later', async () => {
      listed = [LEFT]
      const { told, change } = setup({ saved: NOTHING })
      await settled()
      expect(told()?.action).toBeUndefined()
      change({ reopen })
      expect(told()).toMatchObject({ text: 'Grabación recuperada', action: reopen })
    })

    it('stop offering it once it is not there to reopen', async () => {
      listed = [LEFT]
      const { told, change } = setup({ saved: NOTHING, reopen })
      await settled()
      change({ reopen: null })
      expect(told()).toBeNull()
    })

    it('go on telling what is wrong with them without it', async () => {
      listed = [{ ...LEFT, bits: null, lost: null, overloads: null }]
      const { told, change, line } = setup({ saved: NOTHING, reopen })
      await settled()
      change({ reopen: null })
      expect(told()?.tone).toBe('warn')
      expect(told()?.action).toBeUndefined()
      line.leave(told()?.id ?? 0)
      change({ reopen })
      expect(told()).toBeNull()
    })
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
