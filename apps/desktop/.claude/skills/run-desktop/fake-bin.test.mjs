import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const pgrep = fileURLToPath(new URL('fake-bin/pgrep', import.meta.url))

describe('fake-bin/pgrep', () => {
  it('reports rekordbox as not running, so Surco writes to the clone instead of asking to quit the real one', () => {
    expect(spawnSync(pgrep, ['-x', 'rekordbox']).status).toBe(1)
  })

  it('reports rekordbox as not running whatever flags come first, since only the name decides', () => {
    expect(spawnSync(pgrep, ['-q', '-x', 'rekordbox']).status).toBe(1)
  })

  it('answers every other process for real, so the other DJ programs are still seen when they run', () => {
    const running = spawn('sleep', ['30'])
    try {
      expect(spawnSync(pgrep, ['-x', 'sleep']).status).toBe(0)
    } finally {
      running.kill()
    }
  })
})
