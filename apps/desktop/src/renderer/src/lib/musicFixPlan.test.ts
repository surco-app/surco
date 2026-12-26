import { describe, expect, it } from 'vitest'
import type { ReviewEntry } from '../../../shared/types'
import { planFixes, summarizeFixes } from './musicFixPlan'
import { spellingGroups } from './musicSpelling'

const e = (id: string, over: Partial<ReviewEntry>): ReviewEntry => ({
  id,
  title: 'T',
  artist: '',
  albumArtist: '',
  album: '',
  genre: '',
  ...over,
})

describe('planFixes', () => {
  it('rewrites the act inside the full credit Music holds', () => {
    const entries = [
      e('A', { artist: 'DJ Lara' }),
      e('B', { artist: 'DJ Lara' }),
      e('C', { artist: 'Dj Lara, DJ Sergi Val' }),
    ]
    const [group] = spellingGroups(entries)
    expect(planFixes(entries, [{ group, to: 'DJ Lara' }])).toEqual([
      {
        id: 'C',
        field: 'artist',
        from: 'Dj Lara, DJ Sergi Val',
        to: 'DJ Lara, DJ Sergi Val',
      },
    ])
  })

  it('folds two choices that touch the same credit into one change', () => {
    const entries = [
      e('A', { artist: 'DJ Lara' }),
      e('B', { artist: 'DJ Lara' }),
      e('C', { artist: 'Dj Lara & dj sergi val' }),
      e('D', { artist: 'DJ Sergi Val' }),
      e('F', { artist: 'DJ Sergi Val' }),
    ]
    const groups = spellingGroups(entries).filter((g) => g.field === 'artist')
    const fixes = planFixes(
      entries,
      groups.map((group) => ({ group, to: group.suggested as string })),
    )
    expect(fixes).toEqual([
      {
        id: 'C',
        field: 'artist',
        from: 'Dj Lara & dj sergi val',
        to: 'DJ Lara & DJ Sergi Val',
      },
    ])
  })

  const fixGenre = (genre: string, separator?: string) => {
    const entries = [
      e('A', { genre: 'Euro-Disco' }),
      e('B', { genre: 'Euro-Disco' }),
      e('C', { genre }),
    ]
    const [group] = spellingGroups(entries, separator)
    return planFixes(entries, [{ group, to: 'Euro-Disco' }], separator).map((f) => f.to)
  }

  it('rewrites one genre of several and leaves the others as they were written', () => {
    expect(fixGenre('Euro-disco, New Beat,Synth-pop')).toEqual(['Euro-Disco, New Beat,Synth-pop'])
    expect(fixGenre('New Beat;Euro-disco', '; ')).toEqual(['New Beat;Euro-Disco'])
    expect(fixGenre('Folk, World, & Country, Euro-disco')).toEqual([
      'Folk, World, & Country, Euro-Disco',
    ])
  })

  it('does not leave the same genre twice in a track that had both spellings', () => {
    expect(fixGenre('Euro-Disco, House, Euro-disco')).toEqual(['Euro-Disco, House'])
    expect(fixGenre('Euro-disco, House, Euro-Disco')).toEqual(['House, Euro-Disco'])
  })

  it('replaces a whole album or genre only where it equals the variant', () => {
    const entries = [
      e('A', { genre: 'Electronic' }),
      e('B', { genre: 'Electronic' }),
      e('C', { genre: 'electronic' }),
    ]
    const [group] = spellingGroups(entries)
    expect(planFixes(entries, [{ group, to: 'Electronic' }])).toEqual([
      { id: 'C', field: 'genre', from: 'electronic', to: 'Electronic' },
    ])
  })

  it('plans nothing when the chosen spelling is what every track already has', () => {
    const entries = [e('A', { genre: 'Electronic' }), e('C', { genre: 'electronic' })]
    const [group] = spellingGroups(entries)
    const onlyChosen = {
      ...group,
      variants: group.variants.filter((v) => v.value === 'Electronic'),
    }
    expect(planFixes(entries, [{ group: onlyChosen, to: 'Electronic' }])).toEqual([])
  })
})

describe('planFixes on a typo group', () => {
  it('changes only the tracks of the misspelled representative, not its other spellings', () => {
    const entries = [
      e('A', { artist: 'Álex Cervera' }),
      e('B', { artist: 'Álex Cervera' }),
      e('C', { artist: 'Alex Cervera' }),
      e('D', { artist: 'Álex Cevera' }),
    ]
    const typo = spellingGroups(entries).find((g) => g.kind === 'typo')
    if (!typo) throw new Error('no typo group')
    expect(planFixes(entries, [{ group: typo, to: 'Álex Cervera' }])).toEqual([
      { id: 'D', field: 'artist', from: 'Álex Cevera', to: 'Álex Cervera' },
    ])
  })
})

describe('summarizeFixes', () => {
  it('counts tracks once and changes per field', () => {
    expect(
      summarizeFixes([
        { id: 'A', field: 'artist', from: 'a', to: 'b' },
        { id: 'A', field: 'genre', from: 'a', to: 'b' },
        { id: 'B', field: 'artist', from: 'a', to: 'b' },
      ]),
    ).toEqual({ tracks: 2, byField: { artist: 2, genre: 1 } })
  })
})
