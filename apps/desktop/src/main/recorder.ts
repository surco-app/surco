import { unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import type { Readable, Writable } from 'node:stream'
import {
  firstSounding,
  pairsOf,
  preferredInput,
  type RecorderInput,
  type RecorderLevels,
  type RecorderNews,
  type RecorderOptions,
  type RecorderProblem,
  type RecorderState,
  type Recording,
} from '../shared/recorder'
import type { KeepAwake } from './keepAwake'
import {
  createUnsettledLog,
  deletedEmpty,
  EXT,
  exists,
  isEmptyRecording,
  newRecordingPath,
  readRecordingLength,
  recordingName,
  renameRecording,
  type UnsettledLog,
} from './recordingFiles'

// What surco-rec says, one JSON line each (native/surco-rec/src/main.rs).
type RecorderEvent =
  | { event: 'devices'; devices: RecorderInput[] }
  | { event: 'listening'; channels: number; rate: number }
  | { event: 'levels'; peaks: number[]; frames: number; clips: number }
  | { event: 'waiting' }
  // Stopped while it waited, so there is no file.
  | { event: 'unheard' }
  | { event: 'recording'; path: string; rate: number }
  | ({ event: 'stopped'; frames: number } & Omit<Recording, 'seconds'>)
  | {
      event: 'error'
      kind: 'open' | 'rate' | 'device' | 'write' | 'busy' | 'order'
      message: string
    }

type Order =
  // It goes to `spare` when `path` cannot be written, and to the next free name in either.
  | { cmd: 'record'; path: string; spare?: string; pair: number; onSound?: boolean }
  | { cmd: 'pause' }
  | { cmd: 'resume' }
  | { cmd: 'stop' }

export interface RecorderProcess {
  stdin: Writable
  stdout: Readable
  kill: (signal?: NodeJS.Signals) => boolean
  on(event: 'close', cb: (code: number | null) => void): unknown
  on(event: 'error', cb: (err: Error) => void): unknown
}

export interface RecorderDeps {
  supported: boolean
  // Null when surco-rec did not come with this build.
  run: (args: string[]) => RecorderProcess | null
  askPermission: () => Promise<boolean>
  savedInput: () => string | undefined
  saveInput: (id: string) => void
  savedOptions: () => RecorderOptions
  saveOptions: (options: RecorderOptions) => void
  // The usual one, for who has not chosen another.
  folder: () => string
  // Where the recordings nobody has kept nor discarded are listed.
  unsettledFile: string
  trash: (path: string) => Promise<void>
  // What is asked of the disk a recording is on, which a test can make not answer.
  disk?: typeof DISK
  keepAwake: Pick<KeepAwake, 'hold'>
  sendState: (state: RecorderState) => void
  sendLevels: (levels: RecorderLevels) => void
  sendNews: (news: RecorderNews) => void
  warn: (message: string) => void
}

export interface Recorder {
  state: () => RecorderState
  // Whether a recording is going on, paused or not, its first and last moments included. One that
  // waits for the sound has nothing to lose yet.
  recording: () => boolean
  waiting: () => boolean
  open: () => Promise<void>
  close: () => Promise<void>
  choose: (id: string, pair: number) => Promise<void>
  start: () => Promise<void>
  pause: () => void
  resume: () => void
  // Stops the recording and resolves once its file is closed.
  finish: () => Promise<void>
  clearClip: () => void
  setOptions: (patch: Partial<RecorderOptions>) => Promise<void>
  keep: (name: string) => Promise<string | null>
  discard: () => Promise<void>
  pending: () => Promise<Recording[]>
  settle: (path: string, movedTo?: string) => void
}

// A recording from the order to start it until its file is closed.
interface Take {
  path: string
  // It has no file until something sounds.
  waits: boolean
  begun: boolean
  // The disk failed. surco-rec closes the file next, unless that fails as well.
  broken: boolean
  // Its file is being asked how it ended.
  asking: boolean
  rate: number
  frames: number
  peak: number
  clips: number
  // The clips the DJ has already seen and cleared.
  seenClips: number
  moved: () => void
  ended: Promise<void>
  end: () => void
}

// What macOS can take to open a device at another rate. Told to leave meanwhile, surco-rec finishes
// opening it and then puts it back at its own, which is another as long. Killed halfway, the device
// stays at the other rate for the whole computer.
const RATE_MS = 3000
const LEAVE_MS = 3 * RATE_MS
// Killed for good it goes at once, unless it waits for a disk that does not answer.
const DIE_MS = 2000
// What a recording's disk may take to answer. It can be on the network, and one that is gone can
// take minutes to say so. Enough for a file somebody holds to get its name (renameRetry.ts).
const DISK_MS = 5000
// What a file may take to close once it is told to. surco-rec holds ten seconds of sound for a
// disk that lags, and quitting waits for this well within its own limit (quitGuard.ts).
const FINISH_MS = 20_000
// Far longer than an audio system takes to say what it has. One that hangs never will.
const LIST_MS = 5000
// Levels come 20 times a second. A second of them tells a pair with music from one where a
// needle has just clicked.
const HEAR_TICKS = 20
// -60 dB. Under it a pair brings only the noise of its own inputs.
const AUDIBLE = 0.001
// The last step of 24 bits, as surco-rec counts the clips of a recording (take.rs).
const CLIP = 8_388_607 / 8_388_608

const DISK = { exists, length: readRecordingLength, rename: renameRecording }

const LATE = Symbol('late')

// The work goes on all the same, as nothing takes back what was asked of a disk.
async function inTime<T>(work: Promise<T>, ms: number): Promise<T | typeof LATE> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<typeof LATE>((resolve) => {
    timer = setTimeout(resolve, ms, LATE)
  })
  try {
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}

// Windows can have no music folder at all. That is for whoever records in it to say, and not a
// reason for Surco not to open.
const usualFolder = (deps: RecorderDeps): string => {
  try {
    return deps.folder()
  } catch {
    return ''
  }
}

// What is known of a recording from its first moment, for when nobody can say how it ended.
const cutShort = (path: string, rate: number): Recording => ({
  path,
  rate,
  seconds: 0,
  bits: null,
  peak: 0,
  clips: 0,
  lost: null,
  overloads: null,
  why: 'closed',
})

// Resolves once the process is gone, with its exit code if it ever ran.
function listenTo(
  child: RecorderProcess,
  onEvent: (e: RecorderEvent) => void,
  warn: (message: string) => void,
): Promise<{ code: number | null } | 'unrunnable'> {
  // An order written to a process that has just died must not take Surco with it.
  child.stdin.on('error', () => {})
  createInterface({ input: child.stdout }).on('line', (line) => {
    let e: RecorderEvent
    try {
      e = JSON.parse(line)
    } catch {
      return
    }
    onEvent(e)
  })
  return new Promise((gone) => {
    child.on('close', (code) => gone({ code }))
    child.on('error', (err) => {
      warn(`surco-rec did not run: ${err}`)
      gone('unrunnable')
    })
  })
}

export function createRecorder(deps: RecorderDeps): Recorder {
  const unsettled = createUnsettledLog(deps.unsettledFile)
  const disk = deps.disk ?? DISK
  let state: RecorderState = {
    supported: deps.supported,
    phase: 'off',
    inputs: [],
    input: null,
    pair: 0,
    rate: 0,
    seconds: 0,
    clipped: false,
    recording: null,
    going: null,
    problem: null,
    notice: null,
    options: deps.savedOptions(),
    usualFolder: usualFolder(deps),
  }
  let listening: { child: RecorderProcess; gone: Promise<unknown> } | null = null
  // The last one told to leave. It puts the device back at its own rate on its way out.
  let leaving: Promise<void> = Promise.resolve()
  let take: Take | null = null
  // Files asked for in a folder that did not take them.
  let late: string[] = []
  // Whether a window is showing the recorder.
  let wanted = false
  // Opening, choosing and closing wait for things in between, and the last one wins.
  let turn = 0
  // The turn of an opening that has not looked at the inputs yet.
  let opening = 0
  // A recording is getting its name.
  let naming = false
  // The names they are to have, each held by an empty file until the disk has renamed it.
  const held = new Set<string>()
  // On their way to the trash, until it answers whatever it takes. Whoever were given one of them
  // would lose its file.
  const discarding = new Set<string>()
  // What each channel has brought since the last look, until a pair is settled on.
  let heard: { peaks: number[]; ticks: number } | null = null
  // The highest the chosen pair has brought since it is listened to. A recording counts its own.
  let highest = 0

  const askedRate = (input: RecorderInput): number | null => {
    const { rate } = state.options
    return rate !== null && input.rates.includes(rate) ? rate : null
  }
  const rateOf = (input: RecorderInput): number => askedRate(input) ?? input.rate

  const set = (patch: Partial<RecorderState>): void => {
    // What was measured belongs to the pair it came by, and is over once nobody listens.
    const anew =
      patch.pair !== undefined ||
      patch.phase === 'listening' ||
      patch.phase === 'waiting' ||
      patch.phase === 'off'
    if (anew) highest = 0
    state = { ...state, ...(anew && { clipped: false, notice: null }), ...patch }
    deps.sendState(state)
  }
  const tell = (order: Order): void => {
    listening?.child.stdin.write(`${JSON.stringify(order)}\n`)
  }
  // A disk too full to write the list must not stop the recording from being closed and shown.
  const remember = (recording: Parameters<UnsettledLog['put']>[0]): boolean => {
    try {
      unsettled.put(recording)
      return true
    } catch (err) {
      deps.warn(`recording not listed: ${err}`)
      return false
    }
  }
  const forget = (path: string): void => {
    try {
      unsettled.drop(path)
    } catch (err) {
      deps.warn(`recording still listed: ${err}`)
    }
  }

  // A disk that answers once surco-rec has gone can still make the file it was asked for, with
  // nothing in it. Looked for only after another recording has begun there: the disk is back.
  const clearLate = async (began: string): Promise<void> => {
    const here = late.filter((path) => dirname(path) === dirname(began))
    late = late.filter((path) => !here.includes(path))
    for (const path of here) {
      if (unsettled.list().some((r) => r.path === path)) continue
      try {
        if (await isEmptyRecording(path)) await unlink(path)
      } catch (err) {
        deps.warn(`empty recording not deleted: ${err}`)
      }
    }
  }

  // surco-rec leaves on its own once nobody writes to it, closing what it had open.
  const hush = async (): Promise<void> => {
    if (listening) {
      const { child, gone } = listening
      listening = null
      child.stdin.end()
      leaving = new Promise((go) => {
        let timer = setTimeout(() => {
          child.kill()
          timer = setTimeout(() => {
            child.kill('SIGKILL')
            deps.warn(
              'surco-rec had not left and was sent SIGKILL. Surco goes on without waiting for it',
            )
            go()
          }, DIE_MS)
        }, LEAVE_MS)
        void gone.then(() => {
          clearTimeout(timer)
          go()
        })
      })
    }
    await leaving
  }

  const endTake = (recording: Recording, problem: RecorderProblem | null): void => {
    const ended = take
    take = null
    remember(recording)
    set({
      phase: 'done',
      recording,
      going: null,
      seconds: recording.seconds,
      clipped: false,
      problem,
    })
    ended?.end()
    if (!wanted) void hush()
  }

  // There is no file to show for it.
  const dropTake = (problem: RecorderProblem | null): void => {
    const dropped = take
    take = null
    if (dropped && !dropped.waits) forget(dropped.path)
    const phase = listening && wanted ? 'listening' : 'off'
    set({ phase, seconds: 0, clipped: false, problem })
    dropped?.end()
    if (!wanted) void hush()
  }

  const endUnmeasured = (
    from: Take,
    why: 'device' | 'write',
    read: { rate: number; seconds: number } | null,
  ): void => {
    const { path, rate, frames, peak, clips } = from
    const length = read ?? { rate, seconds: frames / rate }
    endTake({ path, ...length, bits: null, peak, clips, lost: null, overloads: null, why }, why)
  }

  // With nobody to say how it ended, the file itself does. What it could have lost, and how
  // deep its samples were, is not known then.
  const endFromFile = async (from: Take, why: 'device' | 'write'): Promise<void> => {
    if (from.asking) return
    from.asking = true
    const length = await inTime(disk.length(from.path), DISK_MS)
    if (take !== from) return
    if (!length && from.frames === 0) return dropTake(why)
    endUnmeasured(from, why, length === LATE ? null : length)
  }

  // Its disk does not let surco-rec close it. What came until then is there when it is back.
  const giveUp = (on: Take): void => {
    deps.warn('the recording did not close in time')
    void hush()
    if (on.begun) endUnmeasured(on, 'write', null)
    else {
      if (!on.waits) late.push(on.path)
      dropTake('write')
    }
  }

  const hear = (peaks: number[]): void => {
    if (!heard) return
    const before = heard.peaks
    heard = { peaks: peaks.map((p, i) => Math.max(p, before[i] ?? 0)), ticks: heard.ticks + 1 }
    if (heard.ticks < HEAR_TICKS) return
    const all = heard.peaks
    if (Math.max(...all) < AUDIBLE) {
      heard = { peaks: [], ticks: 0 }
      return
    }
    heard = null
    const pair = firstSounding(
      pairsOf(all.length).map((_, n) => Math.max(...all.slice(n * 2, n * 2 + 2))),
    )
    if (pair !== state.pair) set({ pair })
  }

  const onLevels = (peaks: number[], frames: number, clips: number): void => {
    // With its file closed they no longer count what it holds.
    if (take?.broken) return void endFromFile(take, 'write')
    const loudest = Math.max(0, ...peaks.slice(state.pair * 2, state.pair * 2 + 2))
    if (take?.waits) {
      take.moved()
      highest = Math.max(highest, loudest)
    } else if (take) {
      take.moved()
      take.frames = frames
      take.clips = clips
      if (state.phase === 'recording') take.peak = Math.max(take.peak, loudest)
      if (clips > take.seenClips && !state.clipped) set({ clipped: true })
    } else if (state.phase === 'listening') {
      highest = Math.max(highest, loudest)
      if (loudest >= CLIP && !state.clipped) set({ clipped: true })
      hear(peaks)
    }
    deps.sendLevels({
      peaks,
      peak: take && !take.waits ? take.peak : highest,
      seconds: take ? frames / take.rate : 0,
    })
  }

  const onError = (kind: string, message: string): void => {
    deps.warn(`surco-rec ${kind}: ${message}`)
    if (kind !== 'write' || !take) return
    if (take.begun) take.broken = true
    else dropTake('write')
  }

  const onEvent = (e: RecorderEvent): void => {
    switch (e.event) {
      case 'listening':
        set({ phase: 'listening', rate: e.rate })
        break
      case 'levels':
        onLevels(e.peaks, e.frames, e.clips)
        break
      case 'recording': {
        if (!take) break
        const elsewhere = dirname(e.path) !== dirname(take.path)
        // Listed already, unless it waited for this or it is not where it was going to be.
        if (take.waits || e.path !== take.path) remember(cutShort(e.path, e.rate))
        if (!take.waits && e.path !== take.path) forget(take.path)
        void clearLate(e.path)
        if (elsewhere) late.push(take.path)
        take.waits = false
        take.path = e.path
        take.begun = true
        take.rate = e.rate
        set({
          phase: 'recording',
          seconds: 0,
          clipped: false,
          problem: null,
          notice: elsewhere ? 'folder' : null,
        })
        break
      }
      case 'waiting':
        if (take) set({ phase: 'waiting', problem: null })
        break
      case 'unheard':
        if (take) dropTake(null)
        break
      case 'stopped': {
        if (!take) break
        const { path, rate, frames, bits, peak, clips, lost, overloads, why } = e
        endTake(
          { path, rate, seconds: frames / rate, bits, peak, clips, lost, overloads, why },
          why === 'device' || why === 'write' ? why : null,
        )
        break
      }
      case 'error':
        onError(e.kind, e.message)
    }
  }

  const listen = async (id: string): Promise<void> => {
    // Listening again begins by closing the process there is, which is the one recording.
    if (take) return
    const mine = turn
    await hush()
    if (mine !== turn) return
    const input = state.inputs.find((i) => i.id === id)
    // With none asked for, the device stays at its own.
    const rate = input ? askedRate(input) : null
    const child = deps.run([
      'listen',
      '--device',
      id,
      ...(rate === null ? [] : ['--rate', String(rate)]),
    ])
    if (!child) return set({ phase: 'off', problem: 'missing' })
    const gone = listenTo(
      child,
      (e) => {
        if (listening?.child === child) onEvent(e)
      },
      deps.warn,
    )
    listening = { child, gone }
    void gone.then((how) => {
      if (listening?.child !== child) return
      listening = null
      if (take) void endFromFile(take, take.broken ? 'write' : 'device')
      else if (state.phase !== 'done')
        set({ phase: 'off', problem: how === 'unrunnable' ? 'missing' : 'device' })
    })
  }

  // The inputs there are, which can be none, or why nobody could tell.
  const list = async (): Promise<RecorderInput[] | 'missing' | 'device'> => {
    const child = deps.run(['list'])
    if (!child) return 'missing'
    let inputs: RecorderInput[] | null = null
    let explained = false
    const gone = listenTo(
      child,
      (e) => {
        if (e.event === 'devices') inputs = e.devices
        else if (e.event === 'error') {
          explained = true
          onError(e.kind, e.message)
        }
      },
      deps.warn,
    )
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => {
        deps.warn('surco-rec did not list the inputs in time')
        child.kill()
        resolve('late')
      }, LIST_MS)
    })
    const how = await Promise.race([gone, late])
    clearTimeout(timer)
    if (how === 'unrunnable') return 'missing'
    if (how !== 'late' && !inputs && !explained)
      deps.warn(`surco-rec left without listing the inputs, exit code ${how.code}`)
    return inputs ?? 'device'
  }

  const open = async (): Promise<void> => {
    if (!deps.supported) return
    wanted = true
    if (take || state.phase === 'done' || state.phase === 'listening') return
    const mine = ++turn
    opening = mine
    const granted = await deps.askPermission()
    if (mine !== turn) return
    if (!granted) {
      opening = 0
      return set({ problem: 'permission' })
    }
    // The rate it reads is not the device's own until the last one is out.
    await hush()
    if (mine !== turn) return
    const inputs = await list()
    if (mine !== turn) return
    opening = 0
    if (typeof inputs === 'string') return set({ problem: inputs })
    const input = preferredInput(inputs, deps.savedInput())
    heard = { peaks: [], ticks: 0 }
    set({
      inputs,
      input: input?.id ?? null,
      pair: 0,
      rate: input ? rateOf(input) : 0,
      problem: input ? null : 'noInputs',
    })
    if (input) await listen(input.id)
  }

  // The finished recording has gone somewhere: ready for the next one.
  const release = (): void => {
    set({
      phase: listening ? 'listening' : 'off',
      recording: null,
      going: null,
      seconds: 0,
      problem: null,
    })
    if (!listening && wanted) void open()
  }

  return {
    // Its seconds go with the levels, and who has just opened has had none yet.
    state: () => (take ? { ...state, seconds: take.frames / take.rate } : state),
    recording: () => take !== null && !take.waits,
    waiting: () => take?.waits ?? false,
    open,
    close: async () => {
      wanted = false
      if (take) return
      turn++
      // One on its way to the trash has its answer, and a disk that never gives its own would keep
      // the next one from being recorded.
      const answered = state.recording && discarding.has(state.recording.path)
      if (state.phase !== 'done' || answered)
        set({ phase: 'off', recording: null, going: null, problem: null })
      await hush()
    },
    choose: async (id, pair) => {
      const input = state.inputs.find((i) => i.id === id)
      if (take || state.phase === 'done' || !input) return
      if (pair < 0 || pair >= pairsOf(input.channels).length) return
      heard = null
      deps.saveInput(id)
      if (id === state.input && listening) return set({ pair, problem: null })
      turn++
      set({ phase: 'off', input: id, pair, rate: rateOf(input), problem: null })
      await listen(id)
    },
    start: async () => {
      if (take || !listening || state.phase !== 'listening') return
      const { onSound, folder } = state.options
      const now = new Date()
      let path: string
      let spare: string | undefined
      try {
        // A folder of the DJ can be gone, or on a network that does not answer, which would stop
        // all of Surco. Only surco-rec looks at it, and when it is going to record.
        if (folder) {
          const name = recordingName(now) + EXT
          path = join(folder, name)
          if (state.usualFolder) spare = join(state.usualFolder, name)
        } else path = newRecordingPath(deps.folder(), now)
      } catch (err) {
        deps.warn(`no folder to record in: ${err}`)
        return set({ problem: 'write' })
      }
      heard = null
      // An opening still waiting for something must not go on over the recording.
      turn++
      let end = (): void => {}
      const ended = new Promise<void>((resolve) => {
        end = resolve
      })
      const started: Take = {
        path,
        waits: onSound,
        begun: false,
        broken: false,
        asking: false,
        rate: state.rate,
        frames: 0,
        peak: 0,
        clips: 0,
        seenClips: 0,
        moved: () => {},
        ended,
        end,
      }
      take = started
      void deps.keepAwake.hold((moved) => {
        started.moved = moved
        return ended
      })
      // One that waits has no file to come back to, and may never have it.
      if (!onSound) remember(cutShort(path, state.rate))
      tell({ cmd: 'record', path, spare, pair: state.pair, ...(onSound && { onSound }) })
    },
    pause: () => {
      if (!take || state.phase !== 'recording') return
      tell({ cmd: 'pause' })
      set({ phase: 'paused', seconds: take.frames / take.rate })
    },
    resume: () => {
      if (!take || state.phase !== 'paused') return
      tell({ cmd: 'resume' })
      set({ phase: 'recording', seconds: take.frames / take.rate })
    },
    finish: async () => {
      const stopping = take
      if (!stopping) return
      tell({ cmd: 'stop' })
      const how = await inTime(stopping.ended, FINISH_MS)
      if (how === LATE && take === stopping) giveUp(stopping)
    },
    clearClip: () => {
      if (take) take.seenClips = take.clips
      if (state.clipped) set({ clipped: false })
    },
    setOptions: async (patch) => {
      if (take || state.phase === 'done') return
      // The usual one picked by hand is still the usual one.
      const folder = patch.folder === state.usualFolder ? null : patch.folder
      deps.saveOptions({
        ...state.options,
        ...patch,
        ...(folder !== undefined && { folder }),
      })
      set({ options: deps.savedOptions() })
      const input = state.inputs.find((i) => i.id === state.input)
      // An opening listens at the rate there is by then.
      if (patch.rate === undefined || !input || !wanted || opening === turn) return
      const rate = rateOf(input)
      if (listening && rate === state.rate) return
      turn++
      set({ phase: 'off', rate, problem: null })
      await listen(input.id)
    },
    keep: async (name) => {
      const { recording } = state
      if (!recording || naming || discarding.has(recording.path)) return null
      const { path } = recording
      naming = true
      set({ going: 'naming' })
      let answered = false
      let holder = ''
      const holding = {
        late: () => answered,
        took: (to: string) => {
          holder = to
          held.add(to)
          remember({ ...recording, path: to, reserved: true })
        },
        gave: forget,
      }
      const done = disk.rename(path, name, holding).finally(() => held.delete(holder))
      const renaming = done.then(
        (named) => {
          if (named === path) return path
          // Listed until the page has it under this name, even if it had it under the other.
          remember({ ...recording, path: named })
          forget(path)
          if (answered) deps.sendNews({ what: 'named', path, to: named })
          return named
        },
        (err) => {
          deps.warn(`recording not renamed: ${err}`)
          deps.sendNews({ what: 'notNamed', path, name })
          return path
        },
      )
      const named = await inTime(renaming, DISK_MS)
      answered = true
      if (named === LATE) deps.warn('recording not renamed: its disk does not answer')
      naming = false
      if (state.recording?.path === path) release()
      return named === LATE ? path : named
    },
    discard: async () => {
      const { recording } = state
      if (!recording || discarding.has(recording.path)) return
      if (naming) throw new Error('the recording is getting its name')
      const { path } = recording
      const here = (): boolean => state.recording?.path === path
      discarding.add(path)
      set({ going: 'discarding' })
      const trashing = async (): Promise<void> => {
        let refused = false
        try {
          await deps.trash(path)
        } catch (err) {
          // Gone already, by hand or from another program: that is what was asked for.
          refused = await disk.exists(path)
          if (refused) deps.warn(`recording not thrown away: ${err}`)
        }
        discarding.delete(path)
        if (!refused) {
          forget(path)
          if (here()) release()
        } else if (here()) set({ going: 'notDiscarded' })
        else deps.sendNews({ what: 'notDiscarded', path })
      }
      if ((await inTime(trashing(), DISK_MS)) === LATE && here()) set({ going: 'discardingLate' })
    },
    pending: async () => {
      const there: Recording[] = []
      // Each look at a disk that does not answer takes a thread, and there are few.
      const stuck = new Set<string>()
      for (const r of unsettled.list()) {
        if (stuck.has(dirname(r.path)) || held.has(r.path)) continue
        const look = async (): Promise<Recording | null> => {
          if (!(await disk.exists(r.path))) return null
          const { reserved, ...recording } = r
          // Surco died before the recording got the name, or just after.
          if (reserved) {
            const empty = await deletedEmpty(r.path).catch(() => null)
            if (empty) forget(r.path)
            if (empty !== false) return null
          }
          // It never said how it ended, so its file does.
          return r.why === 'closed' ? { ...recording, ...(await disk.length(r.path)) } : recording
        }
        const found = await inTime(look(), DISK_MS)
        if (found === LATE) stuck.add(dirname(r.path))
        else if (found) there.push(found)
      }
      // Looking takes time, and a recording can have been settled or begun meanwhile.
      const ours = take?.path ?? (wanted ? state.recording?.path : undefined)
      const listed = new Set(unsettled.list().map((r) => r.path))
      return there.filter((r) => r.path !== ours && listed.has(r.path) && !discarding.has(r.path))
    },
    settle: (path, movedTo) => {
      if (take?.path === path) return
      const listed = movedTo && unsettled.list().find((r) => r.path === path)
      // Its first file is all there is to find it by while the other is not listed.
      if (!listed || remember({ ...listed, path: movedTo })) forget(path)
      if (state.recording?.path === path) release()
    },
  }
}
