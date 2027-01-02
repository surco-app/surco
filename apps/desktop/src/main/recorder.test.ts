import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  RECORDER_DEFAULTS,
  type RecorderInput,
  type RecorderLevels,
  type RecorderNews,
  type RecorderOptions,
  type RecorderState,
  type Recording,
} from '../shared/recorder'
import { createRecorder, type RecorderDeps, type RecorderProcess } from './recorder'
import { recorderPath } from './recorderPath'
import { exists, readRecordingLength, renameRecording } from './recordingFiles'

const MIXER: RecorderInput = {
  id: 'mixer',
  name: 'DJM-V10',
  channels: 12,
  rate: 44_100,
  rates: [44_100, 48_000, 96_000],
  default: false,
}
const MIC: RecorderInput = {
  id: 'mic',
  name: 'Webcam',
  channels: 1,
  rate: 48_000,
  rates: [48_000],
  default: true,
}

// surco-rec as seen from outside: lines in, lines out, and gone once its stdin closes.
class FakeProcess extends EventEmitter {
  stdin = new PassThrough()
  stdout = new PassThrough()
  kill = vi.fn(() => {
    this.exit()
    return true
  })
  orders: Record<string, unknown>[] = []
  exited = false

  constructor(
    readonly args: string[],
    private deaf = false,
  ) {
    super()
    this.stdin.on('data', (d: Buffer) => {
      for (const line of d.toString().trim().split('\n')) this.orders.push(JSON.parse(line))
    })
    this.stdin.on('end', () => {
      if (!this.deaf) this.exit()
    })
  }

  say(event: string, rest: object = {}): void {
    this.stdout.write(`${JSON.stringify({ event, ...rest })}\n`)
  }

  exit(code = 0): void {
    if (this.exited) return
    this.exited = true
    this.stdout.end(() => this.emit('close', code))
  }

  get closing(): boolean {
    return this.stdin.writableEnded
  }
}

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 5))

let dir = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'surco-rec-'))
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

function setup(over: Partial<RecorderDeps> = {}, options: Partial<RecorderOptions> = {}) {
  const world = {
    inputs: [MIC, MIXER] as RecorderInput[],
    granted: true,
    saved: undefined as string | undefined,
    options: { ...RECORDER_DEFAULTS, ...options },
    awake: 0,
    moves: 0,
    deaf: false,
    list: (child: FakeProcess): void => {
      child.say('devices', { devices: world.inputs })
      child.exit()
    },
    listen: (child: FakeProcess, id: string): void => {
      const input = world.inputs.find((i) => i.id === id)
      const rate = child.args.includes('--rate') ? Number(child.args.at(-1)) : input?.rate
      child.say('listening', { channels: input?.channels, rate })
    },
  }
  const run: string[] = []
  const warned: string[] = []
  const listening: FakeProcess[] = []
  const states: RecorderState[] = []
  const news: RecorderNews[] = []
  const levels: RecorderLevels[] = []
  const trashed: string[] = []
  const deps: RecorderDeps = {
    supported: true,
    run: (args) => {
      run.push(args[0])
      const child = new FakeProcess(args, world.deaf && args[0] !== 'list')
      if (args[0] === 'list') {
        setImmediate(() => world.list(child))
      } else {
        listening.push(child)
        world.listen(child, args[2])
      }
      return child as unknown as RecorderProcess
    },
    askPermission: async () => world.granted,
    savedInput: () => world.saved,
    saveInput: (id) => {
      world.saved = id
    },
    savedOptions: () => world.options,
    saveOptions: (options) => {
      world.options = options
    },
    folder: () => join(dir, 'Surco Recordings'),
    unsettledFile: join(dir, 'recordings.json'),
    trash: async (path) => {
      trashed.push(path)
      rmSync(path)
    },
    keepAwake: {
      hold: async (work) => {
        world.awake++
        try {
          return await work(() => {
            world.moves++
          })
        } finally {
          world.awake--
        }
      },
    },
    sendState: (s) => states.push(s),
    sendLevels: (l) => levels.push(l),
    sendNews: (n) => news.push(n),
    warn: (message) => warned.push(message),
    ...over,
  }
  const recorder = createRecorder(deps)
  const child = (): FakeProcess => listening[listening.length - 1]
  const peaks = (...loud: [number, number][]): number[] => {
    const all = Array(12).fill(0)
    for (const [channel, peak] of loud) all[channel] = peak
    return all
  }
  return {
    recorder,
    deps,
    run,
    world,
    listening,
    states,
    news,
    levels,
    trashed,
    warned,
    child,
    peaks,
    open: async () => {
      await recorder.open()
      await settle()
    },
    record: async () => {
      await recorder.start()
      await settle()
      const order = child().orders.find((o) => o.cmd === 'record') as { path: string }
      writeFileSync(order.path, header(MIXER.rate, 3))
      child().say('recording', { path: order.path, rate: MIXER.rate })
      await settle()
      return order.path
    },
    stopped: async (why: string, path: string, over: object = {}) => {
      child().say('stopped', {
        why,
        path,
        rate: 44_100,
        frames: 88_200,
        bits: 24,
        peak: 0.7,
        clips: 0,
        lost: 0,
        overloads: 0,
        ...over,
      })
      await settle()
    },
  }
}

// What surco-rec leaves on disk, as long as it was brought up to date `seconds` in.
function header(rate: number, seconds: number): Buffer {
  const b = Buffer.alloc(80)
  b.write('RIFF', 0)
  b.writeUInt32LE(rate, 60)
  b.writeUInt32LE(rate * seconds * 6, 76)
  return b
}

describe('opening', () => {
  it('listens to the input with most channels the first time', async () => {
    const { recorder, open, listening } = setup()
    await open()
    expect(listening.map((p) => p.args)).toEqual([['listen', '--device', 'mixer']])
    expect(recorder.state()).toMatchObject({
      phase: 'listening',
      inputs: [MIC, MIXER],
      input: 'mixer',
      rate: 44_100,
      problem: null,
    })
  })

  it('listens to the input chosen the last time', async () => {
    const { recorder, open, world } = setup()
    world.saved = 'mic'
    await open()
    expect(recorder.state().input).toBe('mic')
  })

  it('says it needs permission, and recovers once it is given and the window opens again', async () => {
    const { recorder, open, world, listening } = setup()
    world.granted = false
    await open()
    expect(recorder.state()).toMatchObject({ phase: 'off', problem: 'permission' })
    expect(listening).toHaveLength(0)
    world.granted = true
    await open()
    expect(recorder.state()).toMatchObject({ phase: 'listening', problem: null })
  })

  it('says there is nothing to record from', async () => {
    const { recorder, open, world } = setup()
    world.inputs = []
    await open()
    expect(recorder.state()).toMatchObject({ phase: 'off', input: null, problem: 'noInputs' })
  })

  it('says the recorder is missing in a build that came without it', async () => {
    const { recorder, open } = setup({ run: () => null })
    await open()
    expect(recorder.state()).toMatchObject({ phase: 'off', problem: 'missing' })
  })

  it('does nothing on Linux, where there is no recorder', async () => {
    const askPermission = vi.fn(async () => true)
    const { recorder, open, listening } = setup({ supported: false, askPermission })
    await open()
    expect(recorder.state()).toMatchObject({ supported: false, phase: 'off', problem: null })
    expect(askPermission).not.toHaveBeenCalled()
    expect(listening).toHaveLength(0)
  })

  // The recorder window and the foot of the vinyl label both open it.
  it('does not listen twice when it is opened twice', async () => {
    const { open, listening } = setup()
    await open()
    await open()
    expect(listening).toHaveLength(1)
  })

  it('does not listen when the window closed while the permission was being asked', async () => {
    let give = (_: boolean): void => {}
    const { recorder, listening } = setup({
      askPermission: () =>
        new Promise((r) => {
          give = r
        }),
    })
    const opening = recorder.open()
    await recorder.close()
    give(true)
    await opening
    await settle()
    expect(listening).toHaveLength(0)
    expect(recorder.state().phase).toBe('off')
  })

  // The recorder window and the foot of the vinyl label can both open it at once. The second
  // one used to close the process that had just started to record, and nothing ended it then.
  it('leaves a recording alone when a second opening was still waiting for the permission', async () => {
    const gives: ((granted: boolean) => void)[] = []
    const s = setup({ askPermission: () => new Promise((r) => gives.push(r)) })
    const ready = s.world.listen
    s.world.listen = () => {}
    const first = s.recorder.open()
    gives[0](true)
    await first
    const second = s.recorder.open()
    ready(s.child(), 'mixer')
    await settle()
    const path = await s.record()
    gives[1](true)
    await second
    await settle()
    expect(s.listening).toHaveLength(1)
    expect(s.child().closing).toBe(false)
    const stopping = s.recorder.finish()
    await s.stopped('asked', path)
    await stopping
    expect(s.recorder.state()).toMatchObject({ phase: 'done', recording: { path } })
  })

  it('says the recorder is missing, and logs why, when it cannot be run to list the inputs', async () => {
    const { recorder, open, world, warned } = setup()
    world.list = (child) => child.emit('error', new Error('spawn EACCES'))
    await open()
    expect(recorder.state()).toMatchObject({ phase: 'off', problem: 'missing' })
    expect(warned.join()).toContain('spawn EACCES')
  })

  it('says the recorder is missing, and logs why, when it cannot be run to listen', async () => {
    const { recorder, open, world, warned } = setup()
    world.listen = (child) => setImmediate(() => child.emit('error', new Error('spawn EACCES')))
    await open()
    await settle()
    expect(recorder.state()).toMatchObject({ phase: 'off', problem: 'missing' })
    expect(warned.join()).toContain('spawn EACCES')
  })

  // Saying there are no inputs would send the DJ to check a cable that is fine.
  it('does not take a failure of the audio system for a computer with no inputs', async () => {
    const { recorder, open, world, warned } = setup()
    world.list = (child) => {
      child.say('error', { kind: 'open', message: 'audio service down' })
      child.exit()
    }
    await open()
    expect(recorder.state()).toMatchObject({ phase: 'off', problem: 'device' })
    expect(warned.join()).toContain('audio service down')
    expect(warned).toHaveLength(1)
  })

  // A crash says nothing of its own: without the exit code the log would hold no trace of it.
  it('logs the exit code of a list that ends with no inputs and no error', async () => {
    const { recorder, open, world, warned } = setup()
    world.list = (child) => child.exit(101)
    await open()
    expect(recorder.state()).toMatchObject({ phase: 'off', problem: 'device' })
    expect(warned).toEqual([expect.stringContaining('101')])
  })

  it('gives up on an audio system that never answers', async () => {
    const { recorder, world, warned } = setup()
    let asked: FakeProcess | undefined
    world.list = (child) => {
      asked = child
    }
    vi.useFakeTimers()
    const opening = recorder.open()
    await vi.advanceTimersByTimeAsync(4900)
    expect(recorder.state().problem).toBeNull()
    await vi.advanceTimersByTimeAsync(200)
    await opening
    expect(asked?.kill).toHaveBeenCalled()
    expect(recorder.state()).toMatchObject({ phase: 'off', problem: 'device' })
    expect(warned).toHaveLength(1)
  })

  it('says the device is gone when it is unplugged while listening', async () => {
    const { recorder, open, child } = setup()
    await open()
    child().say('error', { kind: 'device', message: 'gone' })
    child().exit()
    await settle()
    expect(recorder.state()).toMatchObject({ phase: 'off', problem: 'device' })
  })
})

describe('the pair', () => {
  it('moves to the first pair that sounds, once there is sound', async () => {
    const { recorder, open, child, peaks } = setup()
    await open()
    for (let i = 0; i < 40; i++) child().say('levels', { peaks: peaks(), frames: 0, clips: 0 })
    await settle()
    expect(recorder.state().pair).toBe(0)
    for (let i = 0; i < 40; i++)
      child().say('levels', { peaks: peaks([4, 0.3], [10, 0.3]), frames: 0, clips: 0 })
    await settle()
    expect(recorder.state().pair).toBe(2)
  })

  it('stays where the DJ put it', async () => {
    const { recorder, open, child, peaks, listening } = setup()
    await open()
    await recorder.choose('mixer', 5)
    for (let i = 0; i < 40; i++)
      child().say('levels', { peaks: peaks([4, 0.3]), frames: 0, clips: 0 })
    await settle()
    expect(recorder.state().pair).toBe(5)
    expect(listening).toHaveLength(1)
  })

  it('remembers the device the DJ chose and listens to it, letting the other go', async () => {
    const { recorder, open, listening, world } = setup()
    await open()
    await recorder.choose('mic', 0)
    await settle()
    expect(world.saved).toBe('mic')
    expect(listening).toHaveLength(2)
    expect(listening[0].exited).toBe(true)
    expect(recorder.state()).toMatchObject({ phase: 'listening', input: 'mic', rate: 48_000 })
  })

  it('takes no pair nor device that is not there', async () => {
    const { recorder, open, listening } = setup()
    await open()
    await recorder.choose('mixer', 6)
    await recorder.choose('gone', 0)
    expect(recorder.state()).toMatchObject({ input: 'mixer', pair: 0 })
    expect(listening).toHaveLength(1)
  })
})

describe('recording', () => {
  // Opening the device again would leave a hole at the start and could ask for permission.
  it('records with the process that was already listening', async () => {
    const { recorder, open, record, listening, child } = setup()
    await open()
    await recorder.choose('mixer', 5)
    const path = await record()
    expect(listening).toHaveLength(1)
    expect(child().orders).toEqual([{ cmd: 'record', path, pair: 5 }])
    expect(recorder.state()).toMatchObject({ phase: 'recording', recording: null, seconds: 0 })
    expect(path.startsWith(join(dir, 'Surco Recordings'))).toBe(true)
  })

  it('ignores a second start', async () => {
    const { recorder, open, record, child } = setup()
    await open()
    await Promise.all([recorder.start(), recorder.start()])
    await record()
    await recorder.start()
    await settle()
    expect(child().orders.filter((o) => o.cmd === 'record')).toHaveLength(1)
  })

  it('cannot start with nothing open', async () => {
    const { recorder } = setup()
    await recorder.start()
    expect(recorder.state().phase).toBe('off')
    expect(existsSync(join(dir, 'Surco Recordings'))).toBe(false)
  })

  it('goes on when the window closes, and stops listening once it ends', async () => {
    const { recorder, open, record, stopped, child } = setup()
    await open()
    const path = await record()
    await recorder.close()
    expect(child().closing).toBe(false)
    expect(recorder.state().phase).toBe('recording')
    await stopped('asked', path)
    expect(child().exited).toBe(true)
    expect(recorder.state().phase).toBe('done')
  })

  it('goes on listening after the recording when the window was opened again meanwhile', async () => {
    const { recorder, open, record, stopped, child, listening } = setup()
    await open()
    const path = await record()
    await recorder.close()
    await recorder.open()
    await stopped('asked', path)
    expect(child().closing).toBe(false)
    expect(listening).toHaveLength(1)
    await recorder.keep('Side')
    expect(recorder.state().phase).toBe('listening')
  })

  it('stops listening when the window closes with no recording', async () => {
    const { recorder, open, child } = setup()
    await open()
    await recorder.close()
    expect(child().exited).toBe(true)
    expect(child().kill).not.toHaveBeenCalled()
    expect(recorder.state().phase).toBe('off')
  })

  it('kills a process that does not leave when it is told to', async () => {
    const { recorder, open, child, world } = setup()
    world.deaf = true
    await open()
    vi.useFakeTimers()
    const closing = recorder.close()
    // As long as a device can take to open at one rate and go back to its own.
    await vi.advanceTimersByTimeAsync(6000)
    expect(child().kill).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(3000)
    await closing
    expect(child().kill).toHaveBeenCalledTimes(1)
  })

  // A thread waiting for a disk that is gone can keep a process there whatever it is told.
  it('goes on without a process that not even killing it makes leave', async () => {
    const { recorder, open, child, world, listening, warned } = setup()
    world.deaf = true
    await open()
    const stuck = child()
    stuck.kill.mockReturnValue(true)
    world.deaf = false
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    void recorder.close()
    const opening = recorder.open()
    await vi.advanceTimersByTimeAsync(9000)
    expect(stuck.kill.mock.calls).toEqual([[]])
    await vi.advanceTimersByTimeAsync(2000)
    expect(stuck.kill.mock.calls).toEqual([[], ['SIGKILL']])
    vi.useRealTimers()
    await opening
    await settle()
    expect(listening).toHaveLength(2)
    expect(recorder.state()).toMatchObject({ phase: 'listening', problem: null })
    // It may have gone by now: nobody has waited to see.
    expect(warned).toEqual([
      'surco-rec had not left and was sent SIGKILL. Surco goes on without waiting for it',
    ])
  })

  // Quitting asks only for the file. surco-rec leaves on its own, and can take seconds.
  it('does not make quitting wait for a process that takes its time to leave', async () => {
    const { recorder, open, record, stopped, world, child } = setup()
    world.deaf = true
    await open()
    const path = await record()
    void recorder.close()
    const quitting = recorder.finish()
    await stopped('asked', path)
    await quitting
    expect(child().closing).toBe(true)
    expect(child().exited).toBe(false)
    await recorder.finish()
  })

  // Another input would cut the recording.
  it('does not change the input while recording', async () => {
    const { recorder, open, record, listening } = setup()
    await open()
    await record()
    await recorder.choose('mic', 0)
    expect(recorder.state().input).toBe('mixer')
    expect(listening).toHaveLength(1)
  })

  it('pauses and goes on, with the time recorded so far', async () => {
    const { recorder, open, record, child, peaks } = setup()
    await open()
    await record()
    child().say('levels', { peaks: peaks(), frames: 44_100 * 7, clips: 0 })
    await settle()
    await recorder.pause()
    expect(recorder.state()).toMatchObject({ phase: 'paused', seconds: 7 })
    await recorder.pause()
    await recorder.resume()
    expect(recorder.state().phase).toBe('recording')
    await settle()
    expect(child().orders.map((o) => o.cmd)).toEqual(['record', 'pause', 'resume'])
  })

  it('tells the levels apart from the state, which twenty times a second would redraw the window', async () => {
    const { open, record, child, peaks, states, levels } = setup()
    await open()
    await record()
    const before = states.length
    for (let i = 1; i <= 20; i++)
      child().say('levels', { peaks: peaks([0, 0.5]), frames: 2205 * i, clips: 0 })
    await settle()
    expect(states).toHaveLength(before)
    expect(levels[levels.length - 1]).toEqual({ peaks: peaks([0, 0.5]), peak: 0.5, seconds: 1 })
  })

  // Counted here and not in the page, which starts from nothing each time its window opens.
  it('tells the highest peak of the chosen pair, from the moment it is listened to', async () => {
    const { recorder, open, child, peaks, levels } = setup()
    await open()
    await recorder.choose('mixer', 1)
    const hear = async (...loud: [number, number][]): Promise<number> => {
      child().say('levels', { peaks: peaks(...loud), frames: 0, clips: 0 })
      await settle()
      return levels[levels.length - 1].peak
    }
    expect(await hear([0, 0.9], [2, 0.4], [3, 0.6])).toBe(0.6)
    expect(await hear([2, 0.1])).toBe(0.6)
    await recorder.choose('mixer', 2)
    expect(await hear([2, 0.5], [4, 0.2])).toBe(0.2)
  })

  it('counts the highest peak of a recording from its start, and leaves out what sounds in a pause', async () => {
    const { recorder, open, record, stopped, child, peaks, levels } = setup()
    const hear = async (peak: number): Promise<number> => {
      child().say('levels', { peaks: peaks([0, peak]), frames: 1, clips: 0 })
      await settle()
      return levels[levels.length - 1].peak
    }
    await open()
    expect(await hear(0.9)).toBe(0.9)
    const path = await record()
    expect(await hear(0.3)).toBe(0.3)
    recorder.pause()
    expect(await hear(0.8)).toBe(0.3)
    recorder.resume()
    await recorder.close()
    await recorder.open()
    expect(await hear(0.1)).toBe(0.3)
    await stopped('asked', path)
    await recorder.discard()
    expect(await hear(0.05)).toBe(0.05)
  })

  it('keeps the clip mark until it is pressed, and sets it again on the next clip', async () => {
    const { recorder, open, record, child, peaks } = setup()
    await open()
    await record()
    const clips = async (n: number): Promise<void> => {
      child().say('levels', { peaks: peaks(), frames: 1, clips: n })
      await settle()
    }
    await clips(2)
    expect(recorder.state().clipped).toBe(true)
    recorder.clearClip()
    await clips(2)
    expect(recorder.state().clipped).toBe(false)
    await clips(3)
    expect(recorder.state().clipped).toBe(true)
  })

  // The level of the mixer is set before anything is recorded.
  it('marks a clip of the chosen pair while listening too, until it is pressed', async () => {
    const { recorder, open, child, peaks } = setup()
    await open()
    await recorder.choose('mixer', 1)
    const hear = async (...loud: [number, number][]): Promise<boolean> => {
      child().say('levels', { peaks: peaks(...loud), frames: 0, clips: 0 })
      await settle()
      return recorder.state().clipped
    }
    // The next step down of 24 bits is still sound.
    expect(await hear([0, 1], [2, 8_388_606 / 8_388_608])).toBe(false)
    // The highest a 24-bit sample can be, which falls short of 1.
    expect(await hear([3, 8_388_607 / 8_388_608])).toBe(true)
    expect(await hear([3, 0.1])).toBe(true)
    recorder.clearClip()
    expect(await hear([3, 0.1])).toBe(false)
    expect(await hear([2, 1])).toBe(true)
  })

  it('begins a recording, and any other pair or input, without the clip of before', async () => {
    const { recorder, open, record, child, peaks } = setup()
    await open()
    const clip = async (): Promise<void> => {
      child().say('levels', { peaks: Array(12).fill(1), frames: 0, clips: 0 })
      await settle()
      expect(recorder.state().clipped).toBe(true)
    }
    await recorder.choose('mixer', 1)
    await clip()
    await recorder.choose('mixer', 2)
    expect(recorder.state().clipped).toBe(false)
    await clip()
    await recorder.choose('mic', 0)
    expect(recorder.state().clipped).toBe(false)
    await recorder.choose('mixer', 0)
    await clip()
    await record()
    expect(recorder.state()).toMatchObject({ phase: 'recording', clipped: false })
    child().say('levels', { peaks: peaks(), frames: 1, clips: 0 })
    await settle()
    expect(recorder.state().clipped).toBe(false)
  })

  // It would be shown, and said out loud, when the window opens again.
  it('does not keep a clip once it stops listening', async () => {
    const { recorder, open, child } = setup()
    const clip = async (): Promise<void> => {
      await open()
      await recorder.choose('mixer', 1)
      child().say('levels', { peaks: Array(12).fill(1), frames: 0, clips: 0 })
      await settle()
      expect(recorder.state().clipped).toBe(true)
    }
    await clip()
    await recorder.close()
    expect(recorder.state()).toMatchObject({ phase: 'off', clipped: false })
    await clip()
    child().exit()
    await settle()
    expect(recorder.state()).toMatchObject({ phase: 'off', clipped: false })
  })

  // The window asks when it opens, and the last change of state can be an hour old.
  it('says how long the recording is at the moment it is asked', async () => {
    const { recorder, open, record, child, peaks, states } = setup()
    await open()
    await record()
    const before = states.length
    child().say('levels', { peaks: peaks(), frames: 44_100 * 75, clips: 0 })
    await settle()
    expect(recorder.state().seconds).toBe(75)
    expect(states).toHaveLength(before)
  })

  it('keeps the computer awake from the start to the end, pauses included', async () => {
    const { recorder, open, record, stopped, world, child, peaks } = setup()
    await open()
    expect(world.awake).toBe(0)
    const path = await record()
    await recorder.pause()
    expect(world.awake).toBe(1)
    // keepAwake lets go of a job that has not moved in two hours, and a session can last longer.
    child().say('levels', { peaks: peaks(), frames: 0, clips: 0 })
    await settle()
    expect(world.moves).toBe(1)
    await stopped('asked', path)
    expect(world.awake).toBe(0)
  })
})

describe('the end of a recording', () => {
  it('says what surco-rec measured', async () => {
    const { recorder, open, record, stopped, child } = setup()
    await open()
    const path = await record()
    const stopping = recorder.finish()
    await stopped('asked', path, { bits: 16, clips: 3, lost: 9, overloads: 2 })
    await stopping
    expect(child().orders[1]).toEqual({ cmd: 'stop' })
    expect(recorder.state()).toMatchObject({ phase: 'done', seconds: 2, problem: null })
    expect(recorder.state().recording).toEqual({
      path,
      rate: 44_100,
      seconds: 2,
      bits: 16,
      peak: 0.7,
      clips: 3,
      lost: 9,
      overloads: 2,
      why: 'asked',
    })
  })

  // Quitting waits for this: the app must not go before the file is closed.
  it('finishes only once the file is closed', async () => {
    const { recorder, open, record, stopped } = setup()
    await open()
    const path = await record()
    let finished = false
    const finishing = recorder.finish().then(() => {
      finished = true
    })
    await settle()
    expect(finished).toBe(false)
    expect(recorder.recording()).toBe(true)
    await stopped('asked', path)
    await finishing
    expect(recorder.recording()).toBe(false)
  })

  it('finishes at once when nothing is being recorded', async () => {
    const { recorder, open } = setup()
    await recorder.finish()
    await open()
    await recorder.finish()
    expect(recorder.state().phase).toBe('listening')
  })

  it('finishes a recording stopped before it had begun', async () => {
    const { recorder, open, child, stopped } = setup()
    await open()
    await recorder.start()
    const finishing = recorder.finish()
    await settle()
    expect(child().orders.map((o) => o.cmd)).toEqual(['record', 'stop'])
    const { path } = child().orders[0] as { path: string }
    child().say('recording', { path, rate: 44_100 })
    await stopped('asked', path)
    await finishing
    expect(recorder.state().phase).toBe('done')
  })

  it('keeps the file and says why when the device is unplugged', async () => {
    const { recorder, open, record, stopped, child } = setup()
    await open()
    const path = await record()
    await stopped('device', path)
    child().say('error', { kind: 'device', message: 'gone' })
    child().exit()
    await settle()
    expect(recorder.state()).toMatchObject({
      phase: 'done',
      problem: 'device',
      recording: { path, why: 'device', seconds: 2 },
    })
  })

  it('keeps the file and says why when the disk is full', async () => {
    const { recorder, open, record, stopped, child } = setup()
    await open()
    const path = await record()
    child().say('error', { kind: 'write', message: 'no space left' })
    await stopped('write', path)
    expect(recorder.state()).toMatchObject({
      phase: 'done',
      problem: 'write',
      recording: { path, why: 'write', seconds: 2 },
    })
  })

  // surco-rec closes the file on a full disk, and that can fail too: it then says `write`
  // twice, never `stopped`, and goes on listening.
  it('keeps the file when not even closing it fits on the disk', async () => {
    const { recorder, open, record, child, peaks } = setup()
    await open()
    const path = await record()
    child().say('error', { kind: 'write', message: 'no space left' })
    child().say('error', { kind: 'write', message: 'no space left' })
    child().say('levels', { peaks: peaks(), frames: 0, clips: 0 })
    await settle()
    expect(recorder.state()).toMatchObject({
      phase: 'done',
      problem: 'write',
      recording: { path, why: 'write', seconds: 3 },
    })
  })

  // Its header is brought up to date every second, so the file opens with what was recorded.
  it('keeps the file when surco-rec dies on its own', async () => {
    const { recorder, open, record, child, peaks } = setup()
    await open()
    const path = await record()
    child().say('levels', { peaks: peaks([0, 0.25]), frames: 44_100 * 3.5, clips: 2 })
    child().exit()
    await settle()
    expect(recorder.state()).toMatchObject({
      phase: 'done',
      problem: 'device',
      seconds: 3,
      recording: {
        path,
        why: 'device',
        rate: 44_100,
        seconds: 3,
        bits: null,
        lost: null,
        overloads: null,
        peak: 0.25,
        clips: 2,
      },
    })
    await recorder.finish()
  })

  it('goes back to listening when the file cannot be created', async () => {
    const { recorder, open, child, world } = setup()
    await open()
    await recorder.start()
    child().say('error', { kind: 'write', message: 'denied' })
    await settle()
    expect(recorder.state()).toMatchObject({ phase: 'listening', problem: 'write' })
    expect(recorder.recording()).toBe(false)
    expect(world.awake).toBe(0)
    expect(await recorder.pending()).toEqual([])
  })

  // The input has gone on all the while, and its levels are hidden under the problem.
  it('leaves behind a folder that could not be made when a pair of the same input is chosen', async () => {
    const { recorder, open } = setup({
      folder: () => {
        throw new Error('denied')
      },
    })
    await open()
    await recorder.start()
    expect(recorder.state()).toMatchObject({ phase: 'listening', problem: 'write' })
    await recorder.choose('mixer', 2)
    expect(recorder.state()).toMatchObject({ phase: 'listening', pair: 2, problem: null })
  })

  it('stops listening when it could not begin and the window has closed meanwhile', async () => {
    const { recorder, open, child } = setup()
    await open()
    await recorder.start()
    await recorder.close()
    expect(child().closing).toBe(false)
    child().say('error', { kind: 'write', message: 'denied' })
    await settle()
    expect(child().exited).toBe(true)
    expect(recorder.state().phase).toBe('off')
  })

  it('says it cannot write when there is no folder to record in', async () => {
    writeFileSync(join(dir, 'Surco Recordings'), 'a file in its place')
    const { recorder, open, child } = setup()
    await open()
    await recorder.start()
    expect(recorder.state()).toMatchObject({ phase: 'listening', problem: 'write' })
    await settle()
    expect(child().orders).toEqual([])
  })
})

describe('the options', () => {
  const MUSIC = '/Volumes/Crates/Takes'
  const record = (child: FakeProcess) =>
    child.orders.find((o) => o.cmd === 'record') as { path: string; spare: string }

  const recorded = (): string[] =>
    JSON.parse(readFileSync(join(dir, 'recordings.json'), 'utf8')).map((r: Recording) => r.path)

  it('starts with the ones of the last time', async () => {
    const first = setup()
    await first.recorder.setOptions({ onSound: true, rate: 96_000, folder: MUSIC })
    const { recorder } = setup({ savedOptions: () => first.world.options })
    expect(recorder.state().options).toEqual({ onSound: true, rate: 96_000, folder: MUSIC })
  })

  it('change one at a time', async () => {
    const { recorder, world } = setup()
    await recorder.setOptions({ folder: MUSIC })
    await recorder.setOptions({ onSound: true })
    expect(world.options).toEqual({ onSound: true, rate: null, folder: MUSIC })
    expect(recorder.state().options).toEqual(world.options)
  })

  // Another rate would cut the recording, and the rest would only hold for the next one.
  it.each(['recording', 'waiting', 'done'])('do not change while it is %s', async (phase) => {
    const s = setup({}, { onSound: phase === 'waiting' })
    await s.open()
    if (phase === 'waiting') {
      await s.recorder.start()
      s.child().say('waiting')
      await settle()
    } else {
      const path = await s.record()
      if (phase === 'done') await s.stopped('asked', path)
    }
    expect(s.recorder.state().phase).toBe(phase)
    const before = s.recorder.state().options
    await s.recorder.setOptions({ rate: 96_000, folder: MUSIC, onSound: false })
    expect(s.recorder.state().options).toEqual(before)
    expect(s.world.options).toEqual(before)
    expect(s.listening).toHaveLength(1)
  })

  describe('the rate', () => {
    it('is asked of an input that offers it', async () => {
      const { recorder, open, child } = setup({}, { rate: 96_000 })
      await open()
      expect(child().args).toEqual(['listen', '--device', 'mixer', '--rate', '96000'])
      expect(recorder.state().rate).toBe(96_000)
    })

    // Asking would leave the DJ with no input at all.
    it('is left out with an input that does not, and kept for the one that does', async () => {
      const { recorder, open, world, child } = setup({}, { rate: 96_000 })
      world.saved = 'mic'
      await open()
      expect(child().args).toEqual(['listen', '--device', 'mic'])
      expect(recorder.state()).toMatchObject({ rate: 48_000, options: { rate: 96_000 } })
      await recorder.choose('mixer', 0)
      await settle()
      expect(child().args).toEqual(['listen', '--device', 'mixer', '--rate', '96000'])
    })

    it('listens again when it changes, on the same pair', async () => {
      const { recorder, open, listening } = setup()
      await open()
      await recorder.choose('mixer', 5)
      await recorder.setOptions({ rate: 48_000 })
      await settle()
      expect(listening).toHaveLength(2)
      expect(listening[0].exited).toBe(true)
      expect(recorder.state()).toMatchObject({ phase: 'listening', pair: 5, rate: 48_000 })
    })

    it('does not listen again for a rate it already has, nor for another option', async () => {
      const { recorder, open, listening } = setup()
      await open()
      await recorder.setOptions({ rate: 44_100 })
      await recorder.setOptions({ onSound: true, folder: MUSIC })
      await settle()
      expect(listening).toHaveLength(1)
    })

    // surco-rec leaves the device as it found it.
    it('asks for none to go back to its own', async () => {
      const { recorder, open, child } = setup()
      await open()
      expect(child().args).toEqual(['listen', '--device', 'mixer'])
      await recorder.setOptions({ rate: 96_000 })
      await settle()
      await recorder.setOptions({ rate: null })
      await settle()
      expect(child().args).toEqual(['listen', '--device', 'mixer'])
      expect(recorder.state().rate).toBe(44_100)
    })

    // Until then the device is still at the rate of Surco, and it would be taken for its own.
    it('lists the inputs only once the last one is let go', async () => {
      const { recorder, open, world, child, run } = setup({}, { rate: 96_000 })
      world.deaf = true
      await open()
      const before = child()
      const closing = recorder.close()
      const opening = recorder.open()
      await settle()
      expect(run).toEqual(['list', 'listen'])
      before.exit()
      await Promise.all([closing, opening])
      await settle()
      expect(run).toEqual(['list', 'listen', 'list', 'listen'])
      expect(recorder.state().phase).toBe('listening')
    })

    // The input would not take it, and it is listened to all the same.
    it('tells the one it is listened to at, and can be tried again', async () => {
      const { recorder, open, world, listening } = setup()
      await open()
      const ready = world.listen
      world.listen = (child) => {
        child.say('error', { kind: 'rate', message: 'fewer channels' })
        child.say('listening', { channels: 12, rate: 44_100 })
      }
      await recorder.setOptions({ rate: 96_000 })
      await settle()
      expect(recorder.state()).toMatchObject({
        phase: 'listening',
        rate: 44_100,
        problem: null,
        options: { rate: 96_000 },
      })
      world.listen = ready
      await recorder.setOptions({ rate: 96_000 })
      await settle()
      expect(listening).toHaveLength(3)
      expect(recorder.state().rate).toBe(96_000)
    })

    it('tries again with another rate after the input did not take one', async () => {
      const { recorder, open, world, listening } = setup()
      await open()
      const ready = world.listen
      world.listen = (child) => child.exit(1)
      await recorder.setOptions({ rate: 96_000 })
      await settle()
      expect(recorder.state()).toMatchObject({ phase: 'off', problem: 'device' })
      world.listen = ready
      await recorder.setOptions({ rate: 48_000 })
      await settle()
      expect(listening).toHaveLength(3)
      expect(recorder.state()).toMatchObject({ phase: 'listening', rate: 48_000, problem: null })
    })

    // The inputs on show are the ones of the last time, and the mixer may be another.
    it('is left to the window that is opening, which has the inputs yet to look at', async () => {
      const { recorder, open, world, child } = setup()
      await open()
      await recorder.close()
      world.inputs = [{ ...MIXER, id: 'other' }]
      const opening = recorder.open()
      await recorder.setOptions({ rate: 96_000 })
      await opening
      await settle()
      expect(recorder.state()).toMatchObject({ phase: 'listening', input: 'other', rate: 96_000 })
      expect(child().args).toEqual(['listen', '--device', 'other', '--rate', '96000'])
    })

    it('listens again once an opening has ended with no inputs to show', async () => {
      const { recorder, open, world, listening } = setup()
      await open()
      await recorder.close()
      const ready = world.list
      world.list = (child) => child.exit(1)
      await open()
      expect(recorder.state().problem).toBe('device')
      world.list = ready
      await recorder.setOptions({ rate: 96_000 })
      await settle()
      expect(listening).toHaveLength(2)
    })

    it('opens nothing when no window shows the recorder', async () => {
      const { recorder, open, listening } = setup()
      await open()
      await recorder.close()
      await recorder.setOptions({ rate: 96_000 })
      expect(listening).toHaveLength(1)
    })
  })

  describe('the folder', () => {
    it('takes the recording, with the usual one in reserve', async () => {
      const { recorder, open, child } = setup({}, { folder: MUSIC })
      await open()
      await recorder.start()
      await settle()
      const { path, spare } = record(child())
      expect(path.startsWith(MUSIC)).toBe(true)
      expect(spare).toBe(join(dir, 'Surco Recordings', basename(path)))
      // A folder nobody has needed yet is not left empty in the music of the DJ.
      expect(existsSync(join(dir, 'Surco Recordings'))).toBe(false)
      child().say('recording', { path, rate: 44_100 })
      await settle()
      expect(recorder.state()).toMatchObject({ phase: 'recording', notice: null })
    })

    // A network disk that is gone can take minutes to answer, and all of Surco with it. surco-rec
    // looks for the name that is free.
    it('is not looked at by Surco itself', async () => {
      const taken = join(dir, 'taken')
      const { recorder, open, child } = setup({}, { folder: taken })
      mkdirSync(taken)
      vi.setSystemTime(new Date(2027, 0, 1, 9, 5, 7))
      writeFileSync(join(taken, '2027-01-01 09.05.07.wav'), 'another')
      await open()
      await recorder.start()
      vi.useRealTimers()
      await settle()
      expect(record(child()).path).toBe(join(taken, '2027-01-01 09.05.07.wav'))
      const path = join(taken, '2027-01-01 09.05.07 2.wav')
      child().say('recording', { path, rate: 44_100 })
      await settle()
      expect(recorder.state()).toMatchObject({ phase: 'recording', notice: null })
      expect(recorded()).toEqual([path])
    })

    it('says so too when the recording went there under another name', async () => {
      const { recorder, open, child } = setup({}, { folder: MUSIC })
      await open()
      await recorder.start()
      await settle()
      const path = record(child()).spare.replace('.wav', ' 2.wav')
      child().say('recording', { path, rate: 44_100 })
      await settle()
      expect(recorder.state().notice).toBe('folder')
      expect(recorded()).toEqual([path])
    })

    // surco-rec was gone by the time the disk answered, and could not take back what it had asked
    // for. Nothing looks at the folder until it has just proved that it is there.
    describe('once it answers again', () => {
      const comeBack = async (left: (path: string) => void) => {
        const disk = join(dir, 'disk')
        mkdirSync(disk)
        const s = setup({}, { folder: disk })
        vi.setSystemTime(new Date(2027, 0, 1, 9, 5, 7))
        await s.open()
        await s.recorder.start()
        vi.useRealTimers()
        await settle()
        const { path, spare } = record(s.child())
        s.child().say('recording', { path: spare, rate: 44_100 })
        await settle()
        await s.stopped('asked', spare)
        await s.recorder.close()
        left(path)
        await s.recorder.keep('Kept')
        expect(existsSync(path)).toBe(true)
        await s.open()
        await s.record()
        return path
      }

      it('loses the empty file that came too late', async () => {
        const path = await comeBack((p) => writeFileSync(p, header(44_100, 0)))
        await vi.waitFor(() => expect(existsSync(path)).toBe(false))
      })

      it('keeps one that has any sound', async () => {
        const path = await comeBack((p) =>
          writeFileSync(p, Buffer.concat([header(44_100, 0), Buffer.alloc(6)])),
        )
        await settle()
        expect(existsSync(path)).toBe(true)
      })

      it('keeps one that is still waiting to be kept or discarded', async () => {
        const path = await comeBack((p) => {
          writeFileSync(p, header(44_100, 0))
          writeFileSync(join(dir, 'recordings.json'), JSON.stringify([{ path: p }]))
        })
        await settle()
        expect(existsSync(path)).toBe(true)
      })
    })

    it('is the usual one when that is the one picked', async () => {
      const { recorder } = setup()
      await recorder.setOptions({ folder: MUSIC })
      await recorder.setOptions({ folder: join(dir, 'Surco Recordings') })
      expect(recorder.state().options.folder).toBeNull()
    })

    it('says so when it was not there and the recording went to the usual one', async () => {
      const s = setup({}, { folder: MUSIC })
      await s.open()
      await s.recorder.start()
      await settle()
      const { spare } = record(s.child())
      s.child().say('recording', { path: spare, rate: 44_100 })
      await settle()
      expect(s.recorder.state()).toMatchObject({
        phase: 'recording',
        notice: 'folder',
        problem: null,
      })
      await s.stopped('asked', spare)
      expect(s.recorder.state()).toMatchObject({ phase: 'done', notice: 'folder' })
      s.recorder.settle(spare)
      expect(s.recorder.state()).toMatchObject({ phase: 'listening', notice: null })
      expect(s.recorder.state().options.folder).toBe(MUSIC)
    })

    it('finds the recording where it went after a crash', async () => {
      const s = setup({}, { folder: MUSIC })
      await s.open()
      await s.recorder.start()
      await settle()
      const { spare } = record(s.child())
      mkdirSync(join(dir, 'Surco Recordings'), { recursive: true })
      writeFileSync(spare, header(44_100, 3))
      s.child().say('recording', { path: spare, rate: 44_100 })
      await settle()
      expect(await setup().recorder.pending()).toMatchObject([{ path: spare, seconds: 3 }])
      expect(JSON.parse(readFileSync(join(dir, 'recordings.json'), 'utf8'))).toHaveLength(1)
    })
  })

  describe('starting when it sounds', () => {
    const wait = async () => {
      const s = setup({}, { onSound: true })
      await s.open()
      await s.recorder.start()
      s.child().say('waiting')
      await settle()
      return { ...s, path: record(s.child()).path }
    }

    it('waits with the input still listening, and records once it sounds', async () => {
      const { recorder, child, levels, peaks, path, listening } = await wait()
      expect(child().orders).toEqual([{ cmd: 'record', path, pair: 0, onSound: true }])
      expect(recorder.state()).toMatchObject({ phase: 'waiting', seconds: 0, clipped: false })
      child().say('levels', { peaks: peaks([0, 0.002]), frames: 0, clips: 0 })
      await settle()
      expect(levels.at(-1)).toEqual({ peaks: peaks([0, 0.002]), peak: 0.002, seconds: 0 })
      child().say('recording', { path, rate: 44_100 })
      child().say('levels', { peaks: peaks([0, 0.5]), frames: 46_305, clips: 0 })
      await settle()
      expect(recorder.state().phase).toBe('recording')
      expect(levels.at(-1)).toMatchObject({ peak: 0.5, seconds: 1.05 })
      expect(listening).toHaveLength(1)
    })

    it('shows neither the clip nor the peak of before', async () => {
      const s = setup({}, { onSound: true })
      await s.open()
      await s.recorder.choose('mixer', 0)
      s.child().say('levels', { peaks: Array(12).fill(1), frames: 0, clips: 0 })
      await s.recorder.start()
      s.child().say('waiting')
      s.child().say('levels', { peaks: s.peaks(), frames: 0, clips: 0 })
      await settle()
      expect(s.recorder.state().clipped).toBe(false)
      expect(s.levels.at(-1)?.peak).toBe(0)
    })

    it('goes back to listening when it is stopped, with nothing to keep', async () => {
      const { recorder, child, world } = await wait()
      const stopping = recorder.finish()
      await settle()
      expect(child().orders.at(-1)).toEqual({ cmd: 'stop' })
      child().say('unheard')
      await stopping
      expect(recorder.state()).toMatchObject({ phase: 'listening', recording: null, problem: null })
      expect(await recorder.pending()).toEqual([])
      expect(existsSync(join(dir, 'recordings.json'))).toBe(false)
      expect(world.awake).toBe(0)
    })

    // It can sound in the very moment it is stopped, and then there is a file.
    it('keeps what it recorded when the sound came before the order to stop', async () => {
      const { recorder, child, stopped, path } = await wait()
      const stopping = recorder.finish()
      child().say('recording', { path, rate: 44_100 })
      await stopped('asked', path)
      await stopping
      expect(recorder.state()).toMatchObject({ phase: 'done', recording: { path } })
    })

    it('changes neither the input nor the pair, and has nothing to pause', async () => {
      const { recorder, child } = await wait()
      await recorder.choose('mixer', 3)
      await recorder.choose('mic', 0)
      recorder.pause()
      await recorder.start()
      await settle()
      expect(recorder.state()).toMatchObject({ phase: 'waiting', input: 'mixer', pair: 0 })
      expect(child().orders).toHaveLength(1)
    })

    it('goes on waiting with the window closed, and the computer awake', async () => {
      const { recorder, child, world } = await wait()
      await recorder.close()
      expect(child().closing).toBe(false)
      expect(recorder.state().phase).toBe('waiting')
      expect(world.awake).toBe(1)
    })

    // There is nothing to lose yet, so quitting does not ask.
    it('is not a recording until it sounds', async () => {
      const { recorder, child, path } = await wait()
      expect(recorder.recording()).toBe(false)
      child().say('recording', { path, rate: 44_100 })
      await settle()
      expect(recorder.recording()).toBe(true)
      expect(recorder.waiting()).toBe(false)
    })

    // Quitting Surco stops it, and it can sound in that very moment.
    it('is over once it is stopped, and what came of it is listed for the next start', async () => {
      const silent = await wait()
      expect(silent.recorder.waiting()).toBe(true)
      const stopping = silent.recorder.finish()
      silent.child().say('unheard')
      await stopping
      expect(silent.recorder.waiting()).toBe(false)
      expect(await silent.recorder.pending()).toEqual([])

      const sounded = await wait()
      const closing = sounded.recorder.finish()
      writeFileSync(sounded.path, header(44_100, 3))
      sounded.child().say('recording', { path: sounded.path, rate: 44_100 })
      await sounded.stopped('asked', sounded.path)
      await closing
      expect(sounded.recorder.waiting()).toBe(false)
      expect(await setup().recorder.pending()).toMatchObject([{ path: sounded.path, why: 'asked' }])
    })

    it('leaves nothing to offer after a crash, and the recording once it has begun', async () => {
      const { child, path } = await wait()
      const list = join(dir, 'recordings.json')
      expect(existsSync(list)).toBe(false)
      writeFileSync(path, header(44_100, 3))
      child().say('recording', { path, rate: 44_100 })
      await settle()
      expect(await setup().recorder.pending()).toMatchObject([{ path, seconds: 3, why: 'closed' }])
    })

    it('says the device is gone when it is unplugged meanwhile', async () => {
      const { recorder, child, world } = await wait()
      child().say('error', { kind: 'device', message: 'gone' })
      child().exit()
      await settle()
      expect(recorder.state()).toMatchObject({ phase: 'off', problem: 'device' })
      expect(world.awake).toBe(0)
    })
  })
})

describe('keeping and discarding', () => {
  const done = async (over: Partial<RecorderDeps> = {}) => {
    const s = setup(over)
    await s.open()
    const path = await s.record()
    await s.stopped('asked', path)
    return { ...s, path }
  }

  it('gives the file its name and is ready for the next one', async () => {
    const { recorder, path, listening } = await done()
    const kept = await recorder.keep('Warehouse / B')
    expect(basename(kept ?? '')).toBe('Warehouse - B.wav')
    expect(existsSync(kept ?? '')).toBe(true)
    expect(existsSync(path)).toBe(false)
    expect(recorder.state()).toMatchObject({ phase: 'listening', recording: null, seconds: 0 })
    expect(listening).toHaveLength(1)
  })

  it('has nothing to keep nor discard while recording', async () => {
    const { recorder, open, record, trashed } = setup()
    await open()
    const path = await record()
    expect(await recorder.keep('Early')).toBeNull()
    await recorder.discard()
    expect(trashed).toEqual([])
    expect(existsSync(path)).toBe(true)
    expect(recorder.state().phase).toBe('recording')
  })

  // The player can be holding the file on Windows, where it cannot be renamed then.
  it('keeps the recording under its first name when it cannot be renamed', async () => {
    const { recorder, path } = await done()
    rmSync(join(dir, 'Surco Recordings'), { recursive: true })
    expect(await recorder.keep('Warehouse')).toBe(path)
    expect(recorder.state().recording).toBeNull()
  })

  it('sends a discarded recording to the trash', async () => {
    const { recorder, path, trashed } = await done()
    await recorder.discard()
    expect(trashed).toEqual([path])
    expect(recorder.state()).toMatchObject({ phase: 'listening', recording: null })
    expect(await recorder.pending()).toEqual([])
  })

  it('still holds a recording the trash did not take', async () => {
    const { recorder, path } = await done({ trash: () => Promise.reject(new Error('busy')) })
    await recorder.discard()
    expect(recorder.state()).toMatchObject({
      phase: 'done',
      recording: { path },
      going: 'notDiscarded',
    })
    expect(await setup().recorder.pending()).toMatchObject([{ path }])
  })

  it('throws away at the second try one the trash did not take', async () => {
    const trash = vi.fn(async (path: string) => rmSync(path))
    trash.mockRejectedValueOnce(new Error('busy'))
    const { recorder } = await done({ trash })
    await recorder.discard()
    await recorder.discard()
    expect(recorder.state()).toMatchObject({ phase: 'listening', recording: null, going: null })
  })

  it('tells the name a recording could not get, which is lost otherwise', async () => {
    const { recorder, path, news } = await done()
    rmSync(join(dir, 'Surco Recordings'), { recursive: true })
    await recorder.keep('Warehouse')
    expect(news).toEqual([{ what: 'notNamed', path, name: 'Warehouse' }])
  })

  // The window can close on a question already answered.
  it('never keeps a recording that is on its way to the trash', async () => {
    let answer = (): void => {}
    const { recorder, path, states } = await done({
      trash: (at) =>
        new Promise((resolve) => {
          answer = () => {
            rmSync(at)
            resolve()
          }
        }),
    })
    const discarding = recorder.discard()
    expect(states.at(-1)).toMatchObject({ phase: 'done', going: 'discarding' })
    expect(await recorder.keep('Warehouse')).toBeNull()
    expect(existsSync(path)).toBe(true)
    answer()
    await discarding
    expect(recorder.state()).toMatchObject({ phase: 'listening', recording: null })
    expect(await setup().recorder.pending()).toEqual([])
  })

  // Thrown away halfway through, it would be looked for under a name it no longer has.
  it('throws away no recording that is getting its name', async () => {
    let answer = (): void => {}
    const rename = vi.fn(async (from: string, name: string) => {
      await new Promise<void>((resolve) => {
        answer = resolve
      })
      return renameRecording(from, name)
    })
    const { recorder, trashed, states } = await done({
      disk: { exists, length: readRecordingLength, rename },
    })
    const keeping = recorder.keep('Warehouse')
    expect(states.at(-1)).toMatchObject({ phase: 'done', going: 'naming' })
    await expect(recorder.discard()).rejects.toThrow('getting its name')
    answer()
    expect(basename((await keeping) ?? '')).toBe('Warehouse.wav')
    expect(trashed).toEqual([])
    expect(recorder.state().going).toBeNull()
  })

  it('looks for an input again after the device went, with the window still open', async () => {
    const { recorder, open, record, stopped, child, world } = setup()
    await open()
    const path = await record()
    await stopped('device', path)
    child().exit()
    await settle()
    world.inputs = [MIC]
    await recorder.keep('Half')
    await new Promise((r) => setTimeout(r, 30))
    expect(recorder.state()).toMatchObject({ phase: 'listening', input: 'mic', problem: null })
  })
})

describe('the recordings of an earlier run', () => {
  it('hands over the ones nobody kept, with their length, until the page settles them', async () => {
    const first = setup()
    await first.open()
    const cut = await first.record()
    // Surco dies here, and its recorder with it.
    const again = setup().recorder
    const left = { path: cut, rate: 44_100, seconds: 3, bits: null, lost: null, why: 'closed' }
    expect(await again.pending()).toMatchObject([left])
    // A page that reloads before it has added them asks again.
    expect(await again.pending()).toMatchObject([left])
    again.settle(cut)
    expect(await again.pending()).toEqual([])
    expect(await setup().recorder.pending()).toEqual([])
    expect(existsSync(cut)).toBe(true)
  })

  it('keeps what was measured of one that did end', async () => {
    const first = setup()
    await first.open()
    const path = await first.record()
    await first.stopped('asked', path, { lost: 9 })
    expect(await setup().recorder.pending()).toMatchObject([
      { path, seconds: 2, bits: 24, lost: 9 },
    ])
  })

  // The music folder can be on a disk that is not connected today.
  it('leaves out one whose file is not there now, and hands it over when it is back', async () => {
    const first = setup()
    await first.open()
    const path = await first.record()
    rmSync(path)
    const { recorder } = setup()
    expect(await recorder.pending()).toEqual([])
    writeFileSync(path, header(44_100, 3))
    expect(await recorder.pending()).toMatchObject([{ path, seconds: 3 }])
  })

  // The page can go before it has it in the list, and nobody else would remember it.
  it('lists a recording that was kept, under its name, until the page has it', async () => {
    const first = setup()
    await first.open()
    await first.stopped('asked', await first.record())
    const kept = await first.recorder.keep('Kept')
    expect(basename(kept ?? '')).toBe('Kept.wav')
    expect(await setup().recorder.pending()).toMatchObject([{ path: kept, seconds: 2, bits: 24 }])
    first.recorder.settle(kept ?? '')
    expect(await setup().recorder.pending()).toEqual([])
  })

  // Converted in its place before any session had it, the first file is gone.
  it('lists the file a recording was converted to in its place', async () => {
    const first = setup()
    await first.open()
    const path = await first.record()
    await first.stopped('asked', path)
    await first.recorder.keep('')
    const to = join(dir, 'left.aiff')
    writeFileSync(to, 'x')
    first.recorder.settle(path, to)
    expect(await setup().recorder.pending()).toMatchObject([{ path: to, seconds: 2, bits: 24 }])
    // One it does not list is somebody else's.
    first.recorder.settle('/music/other.wav', '/music/other.aiff')
    expect(JSON.parse(readFileSync(join(dir, 'recordings.json'), 'utf8'))).toHaveLength(1)
  })

  // A full disk takes the shorter list and not the longer one.
  it('goes on listing the first file when the one it was converted to cannot be listed', async () => {
    const blocked = join(dir, 'recordings.json.tmp')
    const s = setup({ warn: () => rmSync(blocked, { recursive: true, force: true }) })
    await s.open()
    const path = await s.record()
    await s.stopped('asked', path)
    await s.recorder.keep('')
    mkdirSync(blocked)
    s.recorder.settle(path, join(dir, 'left.aiff'))
    expect(JSON.parse(readFileSync(join(dir, 'recordings.json'), 'utf8'))).toMatchObject([{ path }])
  })

  // The page can reload while the recording goes on in the main process.
  it('leaves out the one being recorded, and still remembers it', async () => {
    const s = setup()
    await s.open()
    const path = await s.record()
    expect(await s.recorder.pending()).toEqual([])
    s.recorder.settle(path)
    expect(await setup().recorder.pending()).toMatchObject([{ path }])
  })

  // Closing the window of a Mac leaves Surco running: nobody would see that recording again.
  it('hands over the one that ended with every window closed', async () => {
    const s = setup()
    await s.open()
    const path = await s.record()
    await s.recorder.close()
    await s.stopped('asked', path)
    expect(await s.recorder.pending()).toMatchObject([{ path, seconds: 2 }])
    expect(s.recorder.state().phase).toBe('done')
    s.recorder.settle(path)
    expect(await s.recorder.pending()).toEqual([])
    expect(s.recorder.state()).toMatchObject({ phase: 'off', recording: null })
  })
})

// A network disk that is gone can take minutes to say so, and Surco has to go on meanwhile.
describe('with a disk that does not answer', () => {
  const never = (): Promise<never> => new Promise(() => {})
  const real = { exists, length: readRecordingLength, rename: renameRecording }
  // No time to wait for: the clock only runs as far as Surco is ready to wait.
  const waiting = async <T>(work: Promise<T>): Promise<T> => {
    await vi.advanceTimersByTimeAsync(5000)
    return work
  }
  const clock = (): unknown => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

  const done = async (disk: Partial<typeof real>, over: Partial<RecorderDeps> = {}) => {
    const s = setup({ disk: { ...real, ...disk }, ...over })
    await s.open()
    const path = await s.record()
    await s.stopped('asked', path)
    return { ...s, path }
  }

  it('goes on with the first name, and still lists the recording', async () => {
    const { recorder, path, warned } = await done({ rename: never })
    clock()
    expect(await waiting(recorder.keep('Warehouse'))).toBe(path)
    expect(recorder.state()).toMatchObject({ phase: 'listening', recording: null })
    expect(warned.join()).toContain('not renamed')
    vi.useRealTimers()
    expect(await setup().recorder.pending()).toMatchObject([{ path }])
  })

  it('follows the file when it gets its name in the end', async () => {
    let answer = (): void => {}
    const { recorder, path } = await done({
      rename: async (from, name) => {
        await new Promise<void>((resolve) => {
          answer = resolve
        })
        return renameRecording(from, name)
      },
    })
    clock()
    expect(await waiting(recorder.keep('Warehouse'))).toBe(path)
    vi.useRealTimers()
    answer()
    const named = join(dir, 'Surco Recordings', 'Warehouse.wav')
    await vi.waitFor(async () => expect(await recorder.pending()).toMatchObject([{ path: named }]))
  })

  it('does not rename it any more once the page has it under its first name', async () => {
    let answer = (): void => {}
    const { recorder, path, news } = await done({
      rename: async (from, name, holding) => {
        await new Promise<void>((resolve) => {
          answer = resolve
        })
        return renameRecording(from, name, holding)
      },
    })
    clock()
    expect(await waiting(recorder.keep('Warehouse'))).toBe(path)
    vi.useRealTimers()
    answer()
    await vi.waitFor(() => expect(news).toEqual([{ what: 'notNamed', path, name: 'Warehouse' }]))
    expect(existsSync(path)).toBe(true)
    expect(readdirSync(join(dir, 'Surco Recordings'))).toEqual([basename(path)])
  })

  describe('when Surco dies while it is getting its name', () => {
    const to = () => join(dir, 'Surco Recordings', 'Warehouse.wav')
    const died = async (at: (from: string) => void) => {
      const s = await done({
        rename: (from, _name, holding) => {
          writeFileSync(to(), '')
          holding?.took?.(to())
          at(from)
          return never()
        },
      })
      void s.recorder.keep('Warehouse')
      return s
    }

    it('takes away the empty file that held the name, at the next start and not before', async () => {
      const { recorder, path } = await died(() => {})
      await recorder.pending()
      expect(existsSync(to())).toBe(true)
      expect(await setup().recorder.pending()).toMatchObject([{ path }])
      expect(existsSync(to())).toBe(false)
      expect(JSON.parse(readFileSync(join(dir, 'recordings.json'), 'utf8'))).toMatchObject([
        { path },
      ])
    })

    it('finds the recording under its name when it had got it', async () => {
      await died((from) => renameSync(from, to()))
      const [found, ...more] = await setup().recorder.pending()
      expect(more).toEqual([])
      expect(found).toEqual({
        path: to(),
        rate: 44_100,
        seconds: 2,
        bits: 24,
        peak: 0.7,
        clips: 0,
        lost: 0,
        overloads: 0,
        why: 'asked',
      })
    })
  })

  it('renames once however many times it is asked', async () => {
    const rename = vi.fn(renameRecording)
    const { recorder } = await done({ rename })
    const [first, second] = await Promise.all([recorder.keep('One'), recorder.keep('Two')])
    expect(basename(first ?? '')).toBe('One.wav')
    expect(second).toBeNull()
    expect(rename).toHaveBeenCalledTimes(1)
  })

  it('still holds a recording that is not in the trash yet, and lets it go once it is', async () => {
    let answer = (): void => {}
    const trashed = new Promise<void>((resolve) => {
      answer = resolve
    })
    const trash = vi.fn(() => trashed)
    const { recorder, path } = await done({}, { trash })
    clock()
    await waiting(recorder.discard())
    expect(recorder.state()).toMatchObject({
      phase: 'done',
      recording: { path },
      going: 'discardingLate',
    })
    vi.useRealTimers()
    // It may be gone the next moment, so it is neither added nor asked about.
    expect(await recorder.keep('Warehouse')).toBeNull()
    await recorder.discard()
    expect(trash).toHaveBeenCalledTimes(1)
    expect(JSON.parse(readFileSync(join(dir, 'recordings.json'), 'utf8'))).toMatchObject([{ path }])
    answer()
    await settle()
    expect(recorder.state()).toMatchObject({ phase: 'listening', recording: null })
    expect(await recorder.pending()).toEqual([])
  })

  // The trash says no long after the DJ was told that it was still on its way.
  const refusedLate = async (meanwhile: (s: Awaited<ReturnType<typeof done>>) => unknown) => {
    let refuse = (): void => {}
    const s = await done(
      {},
      {
        trash: () =>
          new Promise((_, reject) => {
            refuse = () => reject(new Error('no trash'))
          }),
      },
    )
    clock()
    await waiting(s.recorder.discard())
    vi.useRealTimers()
    await meanwhile(s)
    refuse()
    await settle()
    return s
  }

  it('offers it again in its window when the trash refuses it in the end', async () => {
    const { recorder, path, news } = await refusedLate(() => {})
    expect(recorder.state()).toMatchObject({
      phase: 'done',
      recording: { path },
      going: 'notDiscarded',
    })
    expect(news).toEqual([])
    expect(await recorder.keep('Warehouse')).toBe(join(dir, 'Surco Recordings', 'Warehouse.wav'))
  })

  // With a disk that never answers the recorder would be of no use until Surco opens again.
  it('lets go of one on its way to the trash when its window closes, and lists it until it is there', async () => {
    const { recorder, path, news } = await refusedLate(async ({ recorder, path }) => {
      await recorder.close()
      expect(recorder.state()).toMatchObject({ phase: 'off', recording: null, going: null })
      // The page that asks now would bring it to the list.
      expect(await recorder.pending()).toEqual([])
      expect(JSON.parse(readFileSync(join(dir, 'recordings.json'), 'utf8'))).toMatchObject([
        { path },
      ])
      await recorder.open()
      await settle()
      expect(recorder.state().phase).toBe('listening')
    })
    expect(recorder.state()).toMatchObject({ phase: 'listening', recording: null })
    expect(news).toEqual([{ what: 'notDiscarded', path }])
    expect(await recorder.pending()).toMatchObject([{ path }])
  })

  // Nothing else knows by then where the file is: the page has the old name, and main none.
  it('remembers and tells the name that lands once the page has the recording', async () => {
    let answer = (): void => {}
    const { recorder, path, news } = await done({
      rename: async (from, name) => {
        await new Promise<void>((resolve) => {
          answer = resolve
        })
        return renameRecording(from, name)
      },
    })
    clock()
    expect(await waiting(recorder.keep('Warehouse'))).toBe(path)
    vi.useRealTimers()
    recorder.settle(path)
    expect(await recorder.pending()).toEqual([])
    answer()
    const to = join(dir, 'Surco Recordings', 'Warehouse.wav')
    await vi.waitFor(() => expect(news).toEqual([{ what: 'named', path, to }]))
    expect(await recorder.pending()).toMatchObject([{ path: to }])
  })

  // Each look takes a thread until the system gives up, and there are few.
  it('hands over the recordings of the others, asking the one that is stuck once', async () => {
    const entry = { rate: 44_100, seconds: 2, bits: 24, peak: 0.5, clips: 0, lost: 0 }
    const listed = ['/nas/a.wav', '/nas/b.wav', join(dir, 'here.wav')].map((path) => ({
      path,
      ...entry,
      overloads: 0,
      why: 'asked',
    }))
    writeFileSync(join(dir, 'here.wav'), header(44_100, 2))
    writeFileSync(join(dir, 'recordings.json'), JSON.stringify(listed))
    const asked = vi.fn((path: string) => (path.startsWith('/nas') ? never() : exists(path)))
    const { recorder } = setup({ disk: { ...real, exists: asked } })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const pending = recorder.pending()
    await vi.advanceTimersByTimeAsync(5000)
    vi.useRealTimers()
    expect(await pending).toMatchObject([{ path: join(dir, 'here.wav') }])
    expect(asked.mock.calls.filter(([path]) => path.startsWith('/nas'))).toHaveLength(1)
    expect(JSON.parse(readFileSync(join(dir, 'recordings.json'), 'utf8'))).toHaveLength(3)
  })

  it('ends a recording that lost its recorder with what had come until then', async () => {
    const s = setup({ disk: { ...real, length: never } })
    await s.open()
    const path = await s.record()
    s.child().say('levels', { peaks: s.peaks([0, 0.25]), frames: 44_100 * 3.5, clips: 0 })
    await settle()
    clock()
    s.child().exit()
    await vi.waitFor(() => expect(s.child().stdout.readableEnded).toBe(true))
    await vi.advanceTimersByTimeAsync(5000)
    vi.useRealTimers()
    expect(s.recorder.state()).toMatchObject({
      phase: 'done',
      problem: 'device',
      recording: { path, seconds: 3.5, bits: null, lost: null, peak: 0.25 },
    })
    expect(await s.recorder.pending()).toMatchObject([])
    expect(await setup().recorder.pending()).toMatchObject([{ path }])
  })

  // Its file closed by surco-rec as it could, the levels go on with no recording to count.
  it('ends one the disk broke with what had come until then', async () => {
    const { recorder, open, record, child, peaks, levels } = setup({
      disk: { ...real, length: never },
    })
    await open()
    const path = await record()
    child().say('levels', { peaks: peaks([0, 0.25]), frames: 44_100 * 3.5, clips: 2 })
    child().say('error', { kind: 'write', message: 'gone' })
    clock()
    for (let n = 0; n < 3; n++) child().say('levels', { peaks: peaks(), frames: 0, clips: 0 })
    await new Promise((r) => setImmediate(r))
    await vi.advanceTimersByTimeAsync(5000)
    vi.useRealTimers()
    expect(recorder.state()).toMatchObject({
      phase: 'done',
      recording: { path, seconds: 3.5, clips: 2, why: 'write' },
    })
    expect(Math.min(...levels.map((l) => l.seconds))).toBe(3.5)
  })

  // Ten seconds can be waiting to be written, and some more the folder itself.
  it('stops waiting for a file that never closes, and lets its recorder go', async () => {
    const { recorder, open, record, child, peaks, warned, world } = setup()
    await open()
    const path = await record()
    child().say('levels', { peaks: peaks([0, 0.25]), frames: 44_100 * 3.5, clips: 0 })
    await settle()
    clock()
    let finished = false
    const finishing = recorder.finish().then(() => {
      finished = true
    })
    await vi.advanceTimersByTimeAsync(19_000)
    expect(finished).toBe(false)
    expect(recorder.state().phase).toBe('recording')
    await vi.advanceTimersByTimeAsync(1000)
    await finishing
    vi.useRealTimers()
    expect(recorder.state()).toMatchObject({
      phase: 'done',
      problem: 'write',
      recording: { path, seconds: 3.5, bits: null, lost: null, overloads: null, why: 'write' },
    })
    expect(child().closing).toBe(true)
    expect(world.awake).toBe(0)
    expect(warned.join()).toContain('did not close')
    expect(await setup().recorder.pending()).toMatchObject([{ path }])
  })

  it('stops waiting for a wait that never ends, with nothing to keep', async () => {
    const { recorder, open, child } = setup({}, { onSound: true })
    await open()
    await recorder.start()
    child().say('waiting')
    await settle()
    clock()
    const finishing = recorder.finish()
    await vi.advanceTimersByTimeAsync(20_000)
    await finishing
    vi.useRealTimers()
    expect(recorder.state()).toMatchObject({ phase: 'off', problem: 'write', recording: null })
    expect(await recorder.pending()).toEqual([])
  })

  // An unmounted disk answers at once that there is no such file.
  it('does not forget a recording whose disk has gone', async () => {
    const { recorder, open, record, child, peaks } = setup()
    await open()
    const path = await record()
    child().say('levels', { peaks: peaks(), frames: 44_100 * 3, clips: 0 })
    await settle()
    rmSync(path)
    child().exit()
    await settle()
    expect(recorder.state()).toMatchObject({ phase: 'done', recording: { path, seconds: 3 } })
    writeFileSync(path, header(44_100, 3))
    expect(await setup().recorder.pending()).toMatchObject([{ path, seconds: 3 }])
  })
})

describe('with the real surco-rec', () => {
  const appPath = resolve(__dirname, '../..')
  const binary = recorderPath({
    platform: process.platform,
    packaged: false,
    resourcesPath: '',
    appPath,
    exists: existsSync,
  })

  // `pretend` opens no device, so nobody is asked for the microphone.
  const pretending = (options: Partial<RecorderOptions> = {}, ...pretend: string[]) => {
    const run: RecorderDeps['run'] = (args) => {
      if (args[0] !== 'list') return spawn(binary as string, ['pretend', ...pretend])
      const list = new FakeProcess(args)
      setImmediate(() => {
        list.say('devices', { devices: [{ ...MIXER, rate: 48_000 }] })
        list.exit()
      })
      return list as unknown as RecorderProcess
    }
    return setup({ run }, options)
  }

  it('records a second of a mixer that is not there', async ({ skip }) => {
    skip(!binary, 'surco-rec is not built: run node scripts/build-rec.mjs')
    const { recorder } = pretending()
    await recorder.open()
    await vi.waitFor(() => expect(recorder.state().phase).toBe('listening'), 5000)
    await recorder.choose('mixer', 5)
    await recorder.start()
    await vi.waitFor(() => expect(recorder.state().phase).toBe('recording'), 5000)
    await new Promise((r) => setTimeout(r, 1000))
    await recorder.finish()
    const { phase, recording } = recorder.state()
    expect(phase).toBe('done')
    expect(recording).toMatchObject({ rate: 48_000, bits: 24, clips: 0, why: 'asked' })
    expect(recording).toMatchObject({ lost: 0, overloads: 0 })
    expect(recording?.peak).toBeCloseTo(0.5, 2)
    expect(recording?.seconds).toBeGreaterThan(0.8)
    const path = (await recorder.keep('Pretended')) ?? ''
    expect((await readRecordingLength(path))?.seconds).toBe(recording?.seconds)
    expect(statSync(path).size).toBe(80 + Math.round((recording?.seconds ?? 0) * 48_000) * 6)
    await recorder.close()
    expect(readdirSync(join(dir, 'Surco Recordings'))).toEqual(['Pretended.wav'])
  })

  it('starts the file a second before the sound it waited for, in the usual folder when the other is gone', async ({
    skip,
  }) => {
    skip(!binary, 'surco-rec is not built: run node scripts/build-rec.mjs')
    const { recorder } = pretending({ onSound: true, folder: join(dir, 'gone') }, '--silence', '2')
    await recorder.open()
    await vi.waitFor(() => expect(recorder.state().phase).toBe('listening'), 5000)
    await recorder.choose('mixer', 5)
    await recorder.start()
    await vi.waitFor(() => expect(recorder.state().phase).toBe('waiting'), 5000)
    await vi.waitFor(() => expect(recorder.state().phase).toBe('recording'), 5000)
    expect(recorder.state().notice).toBe('folder')
    await recorder.finish()
    const path = recorder.state().recording?.path ?? ''
    const samples = readFileSync(path).subarray(80)
    expect(samples.findIndex((byte) => byte !== 0)).toBeGreaterThanOrEqual(48_000 * 6)
    expect(samples.findIndex((byte) => byte !== 0)).toBeLessThan(48_001 * 6)
    expect(readdirSync(join(dir, 'Surco Recordings'))).toEqual([basename(path)])
    await recorder.close()
  })
})
