import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { dialogVerdict, isolateHome, quietLines } from './quiet-launch.mjs'

// Electron asks macOS for these folders and pays no heed to HOME: a run with a home of its own
// listed the Serato library of whoever launched it.
describe('isolateHome', () => {
  const REAL = '/Users/dj'
  let home
  const electronApp = (setPath) => {
    const paths = {
      home: REAL,
      appData: `${REAL}/Library/Application Support`,
      userData: `${REAL}/Library/Application Support/Electron`,
      ...Object.fromEntries(
        ['desktop', 'documents', 'downloads', 'music', 'pictures', 'videos'].map((k) => [k, `${REAL}/${k}`]),
      ),
    }
    return { getPath: (k) => paths[k], setPath: setPath ?? ((k, v) => (paths[k] = v)), paths }
  }
  const temporaryHome = () => {
    home = mkdtempSync(join(tmpdir(), 'surco-home-test-'))
    return home
  }
  afterEach(() => {
    if (home) rmSync(home, { recursive: true, force: true })
    home = undefined
  })

  it('moves the home and every folder of the user into the temporary one, all there to be used', () => {
    const app = electronApp()
    isolateHome(app, temporaryHome(), home)
    const { userData, ...moved } = app.paths
    for (const path of Object.values(moved)) {
      expect(path.startsWith(realpathSync(home))).toBe(true)
      expect(existsSync(path)).toBe(true)
    }
    // The profile is what --user-data-dir says, which each script chooses.
    expect(userData).toBe(`${REAL}/Library/Application Support/Electron`)
  })

  it('stops when a folder still points at the real home, before Surco can read it', () => {
    const app = electronApp(() => {})
    expect(() => isolateHome(app, temporaryHome(), home)).toThrow(/home.*\/Users\/dj/)
  })

  it('stops with no home of its own, or one that is not temporary', () => {
    expect(() => isolateHome(electronApp(), undefined, undefined)).toThrow(/temporary/)
    expect(() => isolateHome(electronApp(), REAL, REAL)).toThrow(/temporary/)
  })

  it('stops when Node still answers with the real home, where part of Surco looks', () => {
    expect(() => isolateHome(electronApp(), temporaryHome(), REAL)).toThrow(/temporary/)
  })
})

describe('quietLaunch with the window on screen', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('has a home of its own too, since a window shown reads the same libraries', async () => {
    vi.stubEnv('SURCO_TEST_FOREGROUND', '1')
    vi.resetModules()
    const { quietLaunch } = await import('./quiet-launch.mjs')
    const { executablePath, entry, env } = quietLaunch('/app/out/main/index.js', '/electron')
    expect(executablePath).toBe('/electron')
    expect(entry).toMatch(/background-entry\.mjs$/)
    expect(env.SURCO_MAIN_ENTRY).toBe('file:///app/out/main/index.js')
    expect(env.HOME).not.toBe(homedir())
    expect(env.HOME.startsWith(realpathSync(tmpdir()))).toBe(true)
  })
})

describe('dialogVerdict', () => {
  it('answers a notice with no buttons, since nothing waits on it and the run can go on', () => {
    expect(dialogVerdict('showMessageBox', { type: 'info', message: 'Up to date' })).toBe('answer')
  })

  it('answers a notice with a single OK button, which has only one possible answer', () => {
    expect(dialogVerdict('showMessageBoxSync', { message: 'Done', buttons: ['OK'] })).toBe('answer')
  })

  it('refuses a real question, because picking an answer for the script could quit a DJ program or overwrite a file', () => {
    expect(
      dialogVerdict('showMessageBox', { message: 'rekordbox is open', buttons: ['Later', 'Now'] }),
    ).toBe('refuse')
  })

  it('refuses open and save dialogs, which can only be answered by a person choosing a path', () => {
    expect(dialogVerdict('showOpenDialog', { title: 'Pick a folder' })).toBe('refuse')
    expect(dialogVerdict('showSaveDialogSync', {})).toBe('refuse')
  })
})

describe('quietLines', () => {
  it('passes on a quiet-launch line split across chunks whole, so the reason a run stopped is never cut', () => {
    const seen = []
    const push = quietLines((line) => seen.push(line))
    push('[quiet launch] native dialog ref')
    push('used: showMessageBox "rekordbox is open"\n')
    expect(seen).toEqual(['[quiet launch] native dialog refused: showMessageBox "rekordbox is open"'])
  })

  it('drops every other line, so Chromium noise on stderr stays out of the script output', () => {
    const seen = []
    const push = quietLines((line) => seen.push(line))
    push('[1203/131200.1:ERROR:gpu] noise\n[quiet launch] native dialog answered: showMessageBox "Up to date"\nmore noise\n')
    expect(seen).toEqual(['[quiet launch] native dialog answered: showMessageBox "Up to date"'])
  })

  it('waits for the end of a line before passing it on', () => {
    const seen = []
    const push = quietLines((line) => seen.push(line))
    push('[quiet launch] native dialog refused: showOpenDialog')
    expect(seen).toEqual([])
  })
})
