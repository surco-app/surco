import { describe, expect, it, vi } from 'vitest'

const execFile = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', () => ({ execFile }))

async function holdersOn(platform: string, ...paths: string[]) {
  const original = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { value: platform, configurable: true })
  try {
    vi.resetModules()
    const { whoHolds } = await import('./fileHolders')
    return await whoHolds(...paths)
  } finally {
    if (original) Object.defineProperty(process, 'platform', original)
  }
}

function scriptOf(call: unknown[]): string {
  const args = call[1] as string[]
  return Buffer.from(args[args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le')
}

describe('whoHolds', () => {
  // Only Windows refuses to rename over a held file, so only there is it worth a
  // PowerShell start to ask who holds it.
  it('asks nothing outside Windows', async () => {
    execFile.mockReset()
    expect(await holdersOn('darwin', '/Engine Library/Database2/m.db')).toBeNull()
    expect(execFile).not.toHaveBeenCalled()
  })

  // EPERM alone left the DJ and us guessing between Engine DJ, an antivirus and Surco
  // itself: the Restart Manager names the program.
  it('names the programs Windows says hold the file', async () => {
    execFile.mockReset()
    execFile.mockImplementation((_c: string, _a: string[], _o: unknown, cb: unknown) =>
      (cb as (e: null, out: { stdout: string }) => void)(null, {
        stdout: 'Surco (pid 4242)\r\n',
      }),
    )
    expect(await holdersOn('win32', 'M:\\Engine Library\\Database2\\m.db')).toBe('Surco (pid 4242)')
    const script = scriptOf(execFile.mock.calls[0])
    expect(script).toContain('RmGetList')
    expect(script).toContain("[SurcoHolders]::Of('M:\\Engine Library\\Database2\\m.db')")
  })

  // Compiling the C# is most of the cost, and two PowerShells compiling at once on a slow
  // laptop ran past the time the write gives the answer.
  it('asks about several files in one PowerShell, each answer under its name', async () => {
    execFile.mockReset()
    execFile.mockImplementation((_c: string, _a: string[], _o: unknown, cb: unknown) =>
      (cb as (e: null, out: { stdout: string }) => void)(null, { stdout: 'x' }),
    )
    await holdersOn('win32', 'M:\\D\\m.db', 'M:\\D\\m.db.surco-tmp')
    expect(execFile).toHaveBeenCalledTimes(1)
    const script = scriptOf(execFile.mock.calls[0])
    expect(script).toContain("('m.db: ' + [SurcoHolders]::Of('M:\\D\\m.db'))")
    expect(script).toContain("('m.db.surco-tmp: ' + [SurcoHolders]::Of('M:\\D\\m.db.surco-tmp'))")
  })

  it('keeps a quote in a folder name inside the path it asks about', async () => {
    execFile.mockReset()
    execFile.mockImplementation((_c: string, _a: string[], _o: unknown, cb: unknown) =>
      (cb as (e: null, out: { stdout: string }) => void)(null, { stdout: 'nobody' }),
    )
    await holdersOn('win32', "D:\\DJ's\\m.db")
    expect(scriptOf(execFile.mock.calls[0])).toContain("[SurcoHolders]::Of('D:\\DJ''s\\m.db')")
  })

  it('says it could not tell when PowerShell fails, rather than nothing', async () => {
    execFile.mockReset()
    execFile.mockImplementation((_c: string, _a: string[], _o: unknown, cb: unknown) =>
      (cb as (e: Error) => void)(new Error('spawn powershell.exe ENOENT')),
    )
    expect(await holdersOn('win32', 'M:\\m.db')).toBe('unknown: spawn powershell.exe ENOENT')
  })
})
