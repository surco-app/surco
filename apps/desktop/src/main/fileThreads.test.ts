import { execFile, execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

// A pipe nobody writes to holds the thread that opens it, as a NAS that does not answer does.
const PROBE = `
const { open } = await import('node:fs')
const { createServer } = await import('node:http')
const [module, ...pipes] = process.argv.slice(1)
if (module) await import(module)
const server = createServer((_, res) => res.end('ok')).listen(0, async () => {
  for (const pipe of pipes) open(pipe, 'r', () => {})
  const url = 'http://localhost:' + server.address().port
  const answer = await fetch(url, { signal: AbortSignal.timeout(2000) }).then(
    () => 'answered',
    (err) => err.name,
  )
  process.stdout.write(answer, () => process.kill(process.pid, 'SIGKILL'))
})`

describe('file threads', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'surco-threads-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  async function searchWithStuckReads(module: string): Promise<string> {
    const held = mkdtempSync(join(dir, 'held-'))
    const pipes = ['a', 'b', 'c', 'd'].map((name) => join(held, name))
    execFileSync('mkfifo', pipes)
    const { UV_THREADPOOL_SIZE: _, ...env } = process.env
    const run = promisify(execFile)(
      process.execPath,
      ['--input-type=module', '-e', PROBE, module, ...pipes],
      { env },
    )
    return run.then(
      ({ stdout }) => stdout,
      (err: { stdout: string }) => err.stdout,
    )
  }

  // Windows has no named pipes to hold a thread with.
  it.skipIf(process.platform === 'win32')(
    'lets a search answer while four reads wait on a share that does not',
    async () => {
      expect(await searchWithStuckReads('')).toBe('TimeoutError')
      const module = pathToFileURL(join(__dirname, 'fileThreads.ts')).href
      expect(await searchWithStuckReads(module)).toBe('answered')
    },
    20_000,
  )

  // Any import ahead of it may use the pool, which then stays at four for the whole session.
  it('is set before anything else the app loads', () => {
    const index = readFileSync(join(__dirname, 'index.ts'), 'utf8')
    expect(/^import .*$/m.exec(index)?.[0]).toBe("import './fileThreads'")
  })
})
