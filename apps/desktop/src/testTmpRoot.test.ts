import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import log from 'electron-log/main'
import { expect, it } from 'vitest'
import { findRekordboxCollection } from './main/rekordboxPath'

it('writes every test file under a per-run folder that a later run sweeps away', () => {
  const runs = join(process.env.SURCO_SYSTEM_TMPDIR ?? '', 'surco-tests')
  expect(tmpdir().startsWith(`${runs}/run-`)).toBe(true)
})

it('logs into the run folder, never into the real app log', () => {
  expect(log.transports.file.getFile().path.startsWith(`${tmpdir()}/`)).toBe(true)
})

// 01/12/2026: a test that cleaned up `homedir()/Library` ran with the home folder of whoever
// launched it and emptied a real one. Every lookup with no path configured starts from the
// home folder too, which is how scenarios came to open a real rekordbox collection. This test
// only reads: it must never write or delete to prove its point.
it('sees a home folder inside the run folder, with no rekordbox collection in it', () => {
  expect(homedir().startsWith(`${tmpdir()}/`)).toBe(true)
  expect(findRekordboxCollection()).toBe('')
})
