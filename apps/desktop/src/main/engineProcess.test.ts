import { describe, expect, it, vi } from 'vitest'

const execFile = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', () => ({ execFile }))
const warn = vi.hoisted(() => vi.fn())
vi.mock('electron-log/main', () => ({ default: { warn, info: vi.fn(), error: vi.fn() } }))

function respond(impl: (cmd: string, args: string[]) => { stdout: string } | Error): void {
  execFile.mockImplementation((cmd: string, args: string[], _opts: unknown, cb: unknown) => {
    const done = (typeof _opts === 'function' ? _opts : cb) as (
      err: Error | null,
      out?: { stdout: string },
    ) => void
    const result = impl(cmd, args)
    if (result instanceof Error) done(result)
    else done(null, result)
  })
}

function failure(code: number | string): Error {
  return Object.assign(new Error('failed'), { code })
}

async function runningOn(platform: string, times = 1): Promise<boolean> {
  const original = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { value: platform, configurable: true })
  try {
    vi.resetModules()
    const { isEngineDjRunning } = await import('./engineProcess')
    let running = false
    for (let i = 0; i < times; i++) running = await isEngineDjRunning()
    return running
  } finally {
    if (original) Object.defineProperty(process, 'platform', original)
  }
}

describe('isEngineDjRunning', () => {
  it('reports Engine DJ running when pgrep finds it', async () => {
    execFile.mockReset()
    respond(() => ({ stdout: '4242\n' }))
    expect(await runningOn('darwin')).toBe(true)
  })

  it('reports Engine DJ closed only on the "nothing matched" answer of pgrep', async () => {
    execFile.mockReset()
    respond(() => failure(1))
    expect(await runningOn('darwin')).toBe(false)
  })

  it('treats a pgrep that could not answer as Engine DJ running, since writing m.db under it loses the library', async () => {
    execFile.mockReset()
    respond(() => failure(2))
    expect(await runningOn('darwin')).toBe(true)
    execFile.mockReset()
    respond(() => failure('ENOENT'))
    expect(await runningOn('darwin')).toBe(true)
  })

  it('reports Engine DJ closed when the Windows listing comes back empty', async () => {
    execFile.mockReset()
    respond(() => ({
      stdout: 'INFO: No tasks are running which match the specified criteria.\r\n',
    }))
    expect(await runningOn('win32')).toBe(false)
  })

  it('treats a Windows listing that failed as Engine DJ running', async () => {
    execFile.mockReset()
    respond(() => failure(1))
    expect(await runningOn('win32')).toBe(true)
  })

  // A listing that fails reads as Engine running, and the DJ only ever sees "Engine DJ is
  // open": with Engine uninstalled and nothing in the log, there was no telling why. The
  // failure is logged, once while it stays the same, since the queue asks every 5 s.
  it('logs why a Windows listing failed, once while the failure stays the same', async () => {
    execFile.mockReset()
    warn.mockReset()
    respond(() =>
      Object.assign(new Error('Command failed: tasklist'), {
        code: 1,
        stderr: 'ERROR: Invalid class',
      }),
    )
    expect(await runningOn('win32', 3)).toBe(true)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0])).toContain('ERROR: Invalid class')
  })

  // A DJ on Engine DJ's public beta had Surco write the library under it: only the stable
  // app's image was asked for.
  it('finds Engine DJ Beta on Windows, and asks it to quit as well', async () => {
    const asked: string[] = []
    execFile.mockReset()
    respond((cmd, args) => {
      asked.push(`${cmd} ${args.join(' ')}`)
      return asked.some((a) => a.startsWith('taskkill'))
        ? { stdout: 'INFO: No tasks are running which match the specified criteria.\r\n' }
        : { stdout: '\r\nEngine DJ Beta.exe            7384 Console        1    512.000 K\r\n' }
    })
    expect(await runningOn('win32')).toBe(true)
    expect(asked).toEqual(['tasklist /FI IMAGENAME eq Engine DJ* /NH'])
    const original = Object.getOwnPropertyDescriptor(process, 'platform')
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    try {
      const { quitEngineDj } = await import('./engineProcess')
      expect(await quitEngineDj()).toBe(true)
    } finally {
      if (original) Object.defineProperty(process, 'platform', original)
    }
    expect(asked[1]).toBe('taskkill /FI IMAGENAME eq Engine DJ*')
  })

  // tasklist filters by image name, and a match is only a line that starts with it: any
  // other answer naming Engine DJ (a message quoting the filter) is not Engine running.
  it('reads Engine DJ as running on Windows only from a listing line of its image', async () => {
    execFile.mockReset()
    respond(() => ({
      stdout:
        '\r\nEngine DJ.exe                 4242 Console                    1    512.000 K\r\n',
    }))
    expect(await runningOn('win32')).toBe(true)
    execFile.mockReset()
    respond(() => ({ stdout: 'INFO: No tasks match "IMAGENAME eq Engine DJ.exe".\r\n' }))
    expect(await runningOn('win32')).toBe(false)
  })
})
