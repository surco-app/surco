import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Recording } from '../shared/recorder'
import { releaseMediaFile } from './mediaStreams'
import {
  createUnsettledLog,
  newRecordingPath,
  readRecordingLength,
  renameRecording,
} from './recordingFiles'
import { renameWithRetry } from './renameRetry'

vi.mock('./mediaStreams', () => ({ releaseMediaFile: vi.fn(async () => {}) }))
vi.mock('./renameRetry', async (original) => {
  const real = await original<typeof import('./renameRetry')>()
  return { ...real, renameWithRetry: vi.fn(real.renameWithRetry) }
})

let dir = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'surco-rec-'))
})

const AT = new Date(2027, 0, 1, 9, 5, 7)

// The header surco-rec writes (native/surco-rec/src/wav.rs).
function header(rate: number, frames: bigint): Buffer {
  const b = Buffer.alloc(80)
  const data = frames * 6n
  const big = data + 72n > 0xffffffffn
  b.write(big ? 'RF64' : 'RIFF', 0)
  b.write('WAVE', 8)
  b.write(big ? 'ds64' : 'JUNK', 12)
  b.writeUInt32LE(28, 16)
  if (big) b.writeBigUInt64LE(data, 28)
  b.write('fmt ', 48)
  b.writeUInt32LE(rate, 60)
  b.write('data', 72)
  b.writeUInt32LE(big ? 0xffffffff : Number(data), 76)
  return b
}

describe('newRecordingPath', () => {
  it('names the file by the day and the time, in a folder it makes if needed', () => {
    const path = newRecordingPath(join(dir, 'Surco Recordings'), AT)
    expect(basename(path)).toBe('2027-01-01 09.05.07.wav')
    expect(existsSync(dirname(path))).toBe(true)
  })

  it('never gives the name of a recording that is there', () => {
    writeFileSync(join(dir, '2027-01-01 09.05.07.wav'), 'one')
    writeFileSync(join(dir, '2027-01-01 09.05.07 2.wav'), 'two')
    expect(basename(newRecordingPath(dir, AT))).toBe('2027-01-01 09.05.07 3.wav')
  })
})

describe('renameRecording', () => {
  const recorded = (): string => {
    const path = join(dir, 'take.wav')
    writeFileSync(path, 'audio')
    return path
  }

  it('gives the file the name the DJ wrote', async () => {
    const path = await renameRecording(recorded(), 'Night B')
    expect(path).toBe(join(dir, 'Night B.wav'))
    expect(readFileSync(path, 'utf8')).toBe('audio')
    expect(readdirSync(dir)).toEqual(['Night B.wav'])
  })

  // A slash would otherwise send the file to another folder.
  it('replaces what a file name cannot hold', async () => {
    expect(basename(await renameRecording(recorded(), '../A/B: what?'))).toBe('-A-B- what-.wav')
  })

  it('does not write the extension twice', async () => {
    expect(basename(await renameRecording(recorded(), 'Live.WAV'))).toBe('Live.wav')
  })

  it('never goes over another file of that name', async () => {
    writeFileSync(join(dir, 'Live.wav'), 'another')
    expect(basename(await renameRecording(recorded(), 'Live'))).toBe('Live 2.wav')
    expect(readFileSync(join(dir, 'Live.wav'), 'utf8')).toBe('another')
  })

  // Two recordings of one day are offered the same name.
  it('gives two recordings named at once a file each', async () => {
    const two = ['a', 'b'].map((name) => {
      writeFileSync(join(dir, `${name}.wav`), name)
      return renameRecording(join(dir, `${name}.wav`), 'Live')
    })
    expect((await Promise.all(two)).map((path) => basename(path))).toEqual([
      'Live.wav',
      'Live 2.wav',
    ])
    expect(readFileSync(join(dir, 'Live.wav'), 'utf8')).toBe('a')
    expect(readFileSync(join(dir, 'Live 2.wav'), 'utf8')).toBe('b')
  })

  // Another program, or another Surco on the same network folder.
  it('never goes over a file that comes while it is being named', async () => {
    const path = recorded()
    let another = ''
    vi.mocked(releaseMediaFile).mockImplementationOnce(async () => {
      try {
        writeFileSync(join(dir, 'Live.wav'), 'another', { flag: 'wx' })
        another = 'written'
      } catch {
        another = 'refused'
      }
    })
    const named = await renameRecording(path, 'Live')
    expect(readFileSync(named, 'utf8')).toBe('audio')
    expect(another).toBe('refused')
  })

  it('leaves nothing behind when it cannot be renamed, and names the next one', async () => {
    const path = recorded()
    vi.mocked(renameWithRetry).mockRejectedValueOnce(new Error('EACCES'))
    await expect(renameRecording(path, 'Live')).rejects.toThrow('EACCES')
    expect(readdirSync(dir)).toEqual(['take.wav'])
    expect(basename(await renameRecording(path, 'Live'))).toBe('Live.wav')
  })

  // A server can move the file and its answer get lost. What is there is then the recording.
  it('takes as named one that moved though the disk said it did not', async () => {
    const path = recorded()
    vi.mocked(renameWithRetry).mockImplementationOnce(async (from, to) => {
      renameSync(from, to)
      throw Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' })
    })
    const named = await renameRecording(path, 'Live')
    expect(named).toBe(join(dir, 'Live.wav'))
    expect(readFileSync(named, 'utf8')).toBe('audio')
  })

  // A network disk can go on giving the empty file it remembers.
  it('deletes nothing when the recording is no longer where it was', async () => {
    const path = recorded()
    vi.mocked(renameWithRetry).mockImplementationOnce(async (from) => {
      rmSync(from)
      throw new Error('timed out')
    })
    await expect(renameRecording(path, 'Live')).rejects.toThrow('timed out')
    expect(readdirSync(dir)).toEqual(['Live.wav'])
  })

  // Whoever asked has gone on with the first name: a file that moved then would move from under
  // the list, and from under whatever is being done with it.
  it('renames nothing once it is late, and holds no name', async () => {
    const path = recorded()
    let late = false
    vi.mocked(releaseMediaFile).mockImplementationOnce(async () => {
      late = true
    })
    await expect(renameRecording(path, 'Live', { late: () => late })).rejects.toThrow('late')
    await expect(renameRecording(path, 'Live', { late: () => late })).rejects.toThrow('late')
    expect(readdirSync(dir)).toEqual(['take.wav'])
  })

  it('leaves the file as it is when the name is the same or empty', async () => {
    expect(await renameRecording(recorded(), 'take')).toBe(join(dir, 'take.wav'))
    expect(await renameRecording(join(dir, 'take.wav'), '  ')).toBe(join(dir, 'take.wav'))
  })
})

describe('readRecordingLength', () => {
  const written = (bytes: Buffer): string => {
    const path = join(dir, 'cut.wav')
    writeFileSync(path, bytes)
    return path
  }

  it('reads how long a recording that was cut short is', async () => {
    expect(await readRecordingLength(written(header(48_000, 96_000n)))).toEqual({
      rate: 48_000,
      seconds: 2,
    })
  })

  // A session of hours outgrows the 32-bit sizes and the real one moves to another chunk.
  it('reads the length of one past 4 GB', async () => {
    expect(await readRecordingLength(written(header(96_000, 960_000_000n)))).toEqual({
      rate: 96_000,
      seconds: 10_000,
    })
  })

  it('knows nothing of a file that is gone or is no recording', async () => {
    expect(await readRecordingLength(join(dir, 'gone.wav'))).toBeNull()
    expect(await readRecordingLength(written(Buffer.from('RIFF')))).toBeNull()
  })
})

describe('createUnsettledLog', () => {
  const take = (path: string, seconds = 0): Recording => ({
    path,
    rate: 48_000,
    seconds,
    bits: 24,
    peak: 0.5,
    clips: 0,
    lost: 0,
    overloads: 0,
    why: 'asked',
  })

  it('still lists the recordings nobody kept after Surco opens again', () => {
    const file = join(dir, 'recordings.json')
    const log = createUnsettledLog(file)
    log.put(take('/a.wav'))
    log.put(take('/b.wav'))
    log.put(take('/a.wav', 12))
    log.drop('/b.wav')
    expect(createUnsettledLog(file).list()).toEqual([take('/a.wav', 12)])
  })

  it('starts empty with no file, or with one it cannot read', () => {
    expect(createUnsettledLog(join(dir, 'none.json')).list()).toEqual([])
    writeFileSync(join(dir, 'bad.json'), '{"half')
    expect(createUnsettledLog(join(dir, 'bad.json')).list()).toEqual([])
    writeFileSync(join(dir, 'odd.json'), '{}')
    expect(createUnsettledLog(join(dir, 'odd.json')).list()).toEqual([])
  })
})
