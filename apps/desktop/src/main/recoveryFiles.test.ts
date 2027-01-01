import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { BrokenFile, BrokenStore } from '../shared/recovery'
import { folderToPutBack, joinBroken, stillBroken, toMoveOut, toPutBack } from './recoveryFiles'

let dir: string
let path: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'surco-recovery-'))
  path = join(dir, 'a.crate')
  writeFileSync(path, 'half')
})

const library = (...files: BrokenFile[]): BrokenStore[] => [{ store: 'library', files }]
const broken = (copy: string, of = path) => toPutBack([[of, copy]])
const copiesAfter = (before: BrokenStore[], now: BrokenStore[]) =>
  Object.fromEntries(
    joinBroken(stillBroken(before), now).flatMap(({ files }) => files.map((f) => [f.path, f.copy])),
  )

describe('a second write that breaks inside one hold', () => {
  // It copied the half written file before writing over it.
  it('keeps the first copy of a file nobody put back', () => {
    const first = library(...broken('/copies/first'))
    expect(copiesAfter(first, library(...broken('/copies/second')))).toEqual({
      [path]: '/copies/first',
    })
  })

  it('takes the second copy once the file was put back, which holds what was done since', () => {
    const first = library(...broken('/copies/first'))
    writeFileSync(path, 'put back and worked on')
    const again = stillBroken(first)
    expect(joinBroken(again, library(...broken('/copies/second')))[0].files).toMatchObject([
      { copy: '/copies/second' },
    ])
  })

  // Which disks these are is not known, and the first copy is good for certain.
  it('keeps the first copy when the disk did not say how the file was left', () => {
    const first = library({ path, copy: '/copies/first', left: { [path]: null } })
    writeFileSync(path, 'who knows')
    expect(copiesAfter(first, library(...broken('/copies/second')))).toEqual({
      [path]: '/copies/first',
    })
  })

  it('keeps what else the first write left broken', () => {
    const other = join(dir, 'b.crate')
    writeFileSync(other, 'half')
    expect(copiesAfter(library(...broken('/1/a')), library(...broken('/2/b', other)))).toEqual({
      [path]: '/1/a',
      [other]: '/2/b',
    })
  })

  // Going back to its copy would take away what the DJ did with it afterwards.
  it('lets go of a file put back that the second write did not break', () => {
    const other = join(dir, 'b.crate')
    writeFileSync(other, 'half')
    const first = library(...broken('/1/a'))
    writeFileSync(path, 'put back and worked on')
    expect(copiesAfter(first, library(...broken('/2/b', other)))).toEqual({ [other]: '/2/b' })
  })

  // The second write backed it up as if it had always been there.
  it('still takes out a file that the first write left where there was none', () => {
    expect(
      copiesAfter(library(...toMoveOut([path])), library(...broken('/copies/second'))),
    ).toEqual({
      [path]: null,
    })
  })

  it('does not trust a copy made after a hold that did not say what broke', () => {
    const unknown: BrokenStore[] = [{ store: 'library', files: [], unknown: true }]
    expect(joinBroken(stillBroken(unknown), library(...broken('/copies/second')))).toEqual(unknown)
  })

  // VirtualDJ saving another list does not put right the one left half written.
  it('keeps the first copy of a folder while any file of the failed write is as it was left', () => {
    const lists = join(dir, 'MyLists')
    mkdirSync(lists)
    const [one, other] = ['one', 'other'].map((name) => join(lists, name))
    writeFileSync(one, 'half')
    writeFileSync(other, 'mine')
    const first = library(folderToPutBack(lists, '/1/MyLists', [one]))
    writeFileSync(other, 'saved by VirtualDJ')
    expect(stillBroken(first)).toEqual(first)
    writeFileSync(one, 'put back whole')
    expect(stillBroken(first)[0].files).toEqual([])
  })
})

it('asks to take out what may be on a disk that went away, and not what is known to be gone', () => {
  rmSync(path)
  const away = join(dir, 'USB', 'a.crate')
  expect(toMoveOut([path, away])).toEqual([{ path: away, copy: null, left: { [away]: null } }])
})
