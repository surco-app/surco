import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { BrokenStore } from '../shared/recovery'
import { joinBroken, type LeftFile, toMoveOut, toPutBack } from './recoveryFiles'

const library = (...files: LeftFile[]) => [{ store: 'library' as const, files }]
const copiesOf = (broke: BrokenStore[]) =>
  Object.fromEntries(
    broke.flatMap(({ files }) => files.map((f) => [f.path, f.copies.map((c) => [c.path, c.at])])),
  )

describe('a second write that breaks inside one hold', () => {
  const first = joinBroken([], library(...toPutBack([['/a', '/1/a']])), 1)

  // Whether the DJ had put it back in between is for him to say.
  it('adds its copy after the first one, each with when it failed', () => {
    const second = joinBroken(first, library(...toPutBack([['/a', '/2/a']])), 2)
    expect(copiesOf(second)).toEqual({
      '/a': [
        ['/1/a', 1],
        ['/2/a', 2],
      ],
    })
  })

  it('keeps what only the first one broke, and adds what only the second did', () => {
    const second = joinBroken(first, library(...toPutBack([['/b', '/2/b']])), 2)
    expect(copiesOf(second)).toEqual({ '/a': [['/1/a', 1]], '/b': [['/2/b', 2]] })
  })

  // The second write backed it up as if it had always been there.
  it('remembers that there was nothing before the first', () => {
    const made = joinBroken([], library({ path: '/a', copy: null }), 1)
    expect(copiesOf(joinBroken(made, library(...toPutBack([['/a', '/2/a']])), 2))).toEqual({
      '/a': [
        [null, 1],
        ['/2/a', 2],
      ],
    })
  })

  it('does not trust a copy made after a hold that did not say what broke', () => {
    const unknown: BrokenStore[] = [{ store: 'library', files: [], unknown: true }]
    expect(joinBroken(unknown, library(...toPutBack([['/a', '/2/a']])), 2)).toEqual(unknown)
  })
})

it('asks to take out what may be on a disk that went away, and not what is known to be gone', () => {
  const dir = mkdtempSync(join(tmpdir(), 'surco-recovery-'))
  const left = join(dir, 'left.crate')
  writeFileSync(left, 'half')
  const away = join(dir, 'USB', 'a.crate')
  expect(toMoveOut([left, join(dir, 'gone.crate'), away])).toEqual([
    { path: left, copy: null },
    { path: away, copy: null },
  ])
})
