import { describe, expect, it } from 'vitest'
import i18n from '../i18n'
import {
  flaggedText,
  flagsRow,
  type KeptFile,
  noted,
  sortedOutcomes,
  type TrackOutcome,
  withoutOutcomes,
  withoutStayed,
  withStayed,
  worstOutcome,
} from './trackOutcomes'

const bad: TrackOutcome = { key: 'libraryCopyFailed', tone: 'bad', detail: 'Music is not running' }
const held: TrackOutcome = {
  key: 'originalHeld',
  tone: 'warn',
  params: { programs: 'rekordbox' },
}
const level: TrackOutcome = { key: 'normalizeSkipped', tone: 'warn' }
const clicks: TrackOutcome = { key: 'declicked', tone: 'neutral', params: { count: 12 } }

describe('worstOutcome', () => {
  // The footer has one line, so it has to hold the thing the DJ most needs to act on.
  it('puts a failure over a warning and a warning over what went as asked', () => {
    expect(worstOutcome([clicks, held, bad])).toBe(bad)
    expect(worstOutcome([clicks, held])).toBe(held)
    expect(worstOutcome([clicks])).toBe(clicks)
  })

  it('keeps the first of two that weigh the same', () => {
    expect(worstOutcome([held, level])).toBe(held)
  })

  it('has nothing to say of a track without notes', () => {
    expect(worstOutcome(undefined)).toBeUndefined()
    expect(worstOutcome([])).toBeUndefined()
  })

  it('gives the rest in that same order', () => {
    expect(sortedOutcomes([clicks, held, bad, level])).toEqual([bad, held, level, clicks])
  })
})

describe('flagsRow', () => {
  // A mark on the row asks the DJ to look, so what went as asked never puts one.
  it('marks a failure or a warning, never a neutral note', () => {
    expect(flagsRow([clicks, held])).toBe(true)
    expect(flagsRow([bad])).toBe(true)
    expect(flagsRow([clicks])).toBe(false)
    expect(flagsRow(undefined)).toBe(false)
  })
})

describe('noted', () => {
  // Pressing Trash twice on a file a program holds is one fact, not two.
  it('says a thing once however many times it happens', () => {
    const again = { ...held, params: { programs: 'Traktor' } }
    expect(noted([held, clicks], again)).toEqual([clicks, again])
    expect(noted(undefined, held)).toEqual([held])
  })

  it('drops what stopped being true and leaves the rest', () => {
    expect(withoutOutcomes([held, clicks], ['originalHeld'])).toEqual([clicks])
    expect(withoutOutcomes([held], ['originalHeld'])).toBeUndefined()
    expect(withoutOutcomes(undefined, ['originalHeld'])).toBeUndefined()
  })
})

describe('flaggedText', () => {
  const tr = i18n.getFixedT('en')

  // Activity and the row's tooltip are read away from the footer, so both need the reason.
  it('tells what happened and why, worst first, and leaves neutral notes out', () => {
    const text = flaggedText([clicks, held, bad], tr)
    expect(text).toBe(
      'The copy in your library was not updated · Music is not running · The original is still in its folder · Still in use in rekordbox',
    )
  })

  it('has nothing to tell of neutral notes alone', () => {
    expect(flaggedText([clicks], tr)).toBeUndefined()
  })
})

describe('withoutStayed', () => {
  const kept: TrackOutcome = {
    key: 'originalKept',
    tone: 'neutral',
    params: { path: '/m/Cafe\u0301.wav' },
  }

  // Music gives a path composed and the disk gives it decomposed.
  it('takes back that the original is in its folder once that very file went', () => {
    expect(withoutStayed([kept, level], '/m/Caf\u00e9.wav')).toEqual([level])
  })

  it('leaves it when what went was another file of the track', () => {
    expect(withoutStayed([kept], '/old/Caf\u00e9.mp3')).toEqual([kept])
  })
})

describe('withStayed', () => {
  // It says why this time, and that both files are there is as true as before.
  it('leaves that the original is in its folder when it was kept again', () => {
    const kept: TrackOutcome = { key: 'originalKept', tone: 'neutral', params: { path: '/a.wav' } }
    const file: KeptFile = { id: 'a', path: '/a.wav', name: 'a.wav', held: 'listed' }
    expect(withStayed([kept], file)).toHaveLength(2)
  })

  // The original and the file it replaced can both stay, and only one would be told.
  it('keeps a note for each file of a track that stayed, and one for a file asked twice', () => {
    const file = (path: string, held: KeptFile['held']): KeptFile => ({
      id: 'a',
      path,
      name: 'a.wav',
      held,
    })
    const both = [file('/a.wav', 'listed'), file('/old/a.wav', 'listed')].reduce(withStayed, [
      level,
    ] as TrackOutcome[] | undefined)
    expect(both).toHaveLength(3)
    const again = withStayed(both, file('/a.wav', 'music'))
    expect(again).toHaveLength(3)
    expect(again?.at(-1)?.key).toBe('trashKeptMusic')
  })
})
