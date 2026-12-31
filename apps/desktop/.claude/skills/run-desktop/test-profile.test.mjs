import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { testProfile } from './test-profile.mjs'

let ud
beforeEach(() => {
  ud = mkdtempSync(join(tmpdir(), 'surco-test-profile-'))
})
afterEach(() => rmSync(ud, { recursive: true, force: true }))

const written = () => JSON.parse(readFileSync(join(ud, 'settings.json'), 'utf8'))

describe('testProfile', () => {
  it('keeps the real Music library and rekordbox collection out of a script that names neither', () => {
    testProfile(ud, { language: 'es' })
    expect(written()).toMatchObject({
      language: 'es',
      addToAppleMusic: false,
      hiddenSources: ['appleMusic'],
      rekordboxDbPath: join(ud, 'no-rekordbox', 'master.db'),
    })
  })

  it('lets a script point at its own copy, but never bring Music back', () => {
    testProfile(ud, {
      rekordboxDbPath: '/tmp/clone/master.db',
      hiddenSources: ['traktor'],
      addToAppleMusic: true,
    })
    expect(written()).toMatchObject({
      addToAppleMusic: false,
      hiddenSources: ['traktor', 'appleMusic'],
      rekordboxDbPath: '/tmp/clone/master.db',
    })
  })
})

describe('the scripts of this folder', () => {
  it('all write their profile through testProfile, since one that forgets writes to real music', () => {
    const here = import.meta.dirname
    const scripts = ['.', 'worst-case'].flatMap((dir) =>
      readdirSync(join(here, dir))
        .filter((f) => f.endsWith('.mjs') && !f.startsWith('test-profile'))
        .map((f) => join(dir, f)),
    )
    const own = scripts.filter((f) =>
      /writeFileSync\(\s*join\([^)]*'settings\.json'\)/.test(readFileSync(join(here, f), 'utf8')),
    )
    expect(own).toEqual([])
  })

  // Without one, Electron opens the profile every script shares in Application Support, which holds
  // the paths of the owner's real libraries.
  it('all launch the app on a profile of their own', () => {
    const here = import.meta.dirname
    // ui-audit.mjs gets its own in another branch.
    const others = ['quiet-launch.mjs', 'ui-audit.mjs']
    const launching = ['.', 'worst-case']
      .flatMap((dir) => readdirSync(join(here, dir)).map((f) => join(dir, f)))
      .filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs') && !others.includes(f))
      .map((f) => [f, readFileSync(join(here, f), 'utf8')])
      .filter(([, source]) => source.includes('quietLaunch('))
    expect(launching.length).toBeGreaterThan(5)
    const shared = launching.filter(([, source]) => !source.includes('--user-data-dir='))
    expect(shared.map(([f]) => f)).toEqual([])
  })
})
