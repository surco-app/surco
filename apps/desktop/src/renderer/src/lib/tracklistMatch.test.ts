import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { CollectionTrack } from '../../../shared/types'
import fixture from './fixtures/tracklistCollection.json'
import {
  absentLines,
  baseTitle,
  chosenTracks,
  matchTracklist,
  pickTrack,
  reviewRows,
  rowsTakenElsewhere,
  searchCollection,
  searchIndex,
  searchQuery,
  splitArtists,
} from './tracklistMatch'
import { parseTracklist } from './tracklistParse'

const SETS = join(
  __dirname,
  '..',
  '..',
  '..',
  '..',
  '..',
  '..',
  'docs',
  'superpowers',
  'specs',
  '2026-11-06-pegar-tracklist',
)
const set = (name: string): string => readFileSync(join(SETS, name), 'utf8')

const track = (artist: string, title: string): CollectionTrack => ({
  contentId: `${artist} - ${title}`,
  path: null,
  title,
  artist,
})
const line = (artist: string, title: string, suggested = false) => ({
  at: null,
  artist,
  title,
  suggested,
  raw: artist ? `${artist} - ${title}` : title,
})

const SMALL: CollectionTrack[] = [
  track('Sergi M, Solar System', 'Because Of You'),
  track('Jessy', 'Head Over Heels (Extended)'),
  track('3 Ways', 'Real Love (Extended Version)'),
  track('3 Ways', 'Real Love'),
  track('Stephan K', 'Action (Poky Mix)'),
  track('Jessy', 'Silent Tears (Extended Mix)'),
]

const match = (l: ReturnType<typeof line>, collection = SMALL) => matchTracklist([l], collection)[0]

describe('splitArtists', () => {
  it('splits on commas before folding, so the order of the artists does not matter', () => {
    expect(splitArtists('Solar System, Sergi M')).toEqual(['solar system', 'sergi m'])
  })

  it('splits on & and drops apostrophes', () => {
    expect(splitArtists("Head Horny's & Dj Miguel Serna")).toEqual([
      'head hornys',
      'dj miguel serna',
    ])
  })

  it('splits on presents', () => {
    expect(splitArtists('David Cabeza Presents Sadey')).toEqual(['david cabeza', 'sadey'])
  })

  it('treats Various Artists as nobody', () => {
    expect(splitArtists('Various Artists')).toEqual([])
  })

  it('treats Various Artists and Unknown as nobody in the other app languages too, as YouTube descriptions write them', () => {
    for (const nobody of [
      'Varios Artistas',
      'Vários Artistas',
      'Artistes divers',
      'Artisti vari',
      'Verschiedene Interpreten',
      'Desconocido',
      'Artista desconocido',
      'Unknown Artist',
      'Artistes diversos',
      'Desconegut',
      'Artiste inconnu',
      'Inconnu',
      'Artista sconosciuto',
      'Sconosciuto',
      'Unbekannt',
      'Unbekannter Künstler',
      'Artistas variados',
      'Desconhecido',
    ])
      expect(splitArtists(nobody)).toEqual([])
  })
})

describe('baseTitle', () => {
  it('drops a trailing dash and digits', () => {
    expect(baseTitle('So Easy to Love you-7356')).toBe('so easy to love you')
  })

  it('drops the mix in parentheses', () => {
    expect(baseTitle('Secret (Extended Vocal)')).toBe('secret')
  })

  it('drops punctuation', () => {
    expect(baseTitle('Fire!!!')).toBe('fire')
  })
})

describe('matchTracklist levels', () => {
  it('finds a track whose artists come in another order', () => {
    const m = match(line('Solar System, Sergi M', 'Because of You'))
    expect(m.level).toBe('found')
    expect(m.candidates).toHaveLength(1)
  })

  it('lowers a suggested line to doubtful even when it matches exactly', () => {
    expect(match(line('Jessy', 'Silent Tears (Extended Mix)', true)).level).toBe('doubtful')
  })

  it('offers another mix of the same title as doubtful', () => {
    const m = match(line('Jessy', 'Head over heels (Radio Edit)'))
    expect(m.level).toBe('doubtful')
    expect(m.candidates[0].title).toBe('Head Over Heels (Extended)')
  })

  it('lists every candidate of a doubtful title, the closest first', () => {
    const m = match(line('3 Ways', 'Real Love (Extended Remastered)'))
    expect(m.level).toBe('doubtful')
    expect(m.candidates.map((c) => c.title)).toEqual(['Real Love (Extended Version)', 'Real Love'])
  })

  it('calls the same title by another artist similar, never found', () => {
    const m = match(line('Dj Dbc', 'Action (Poky Mix)'))
    expect(m.level).toBe('similar')
    expect(m.candidates[0].artist).toBe('Stephan K')
  })

  it('reports a track the collection lacks as absent', () => {
    const m = match(line('Rave Allstars', 'Bitte Anschnallen (Charter Mix)'))
    expect(m.level).toBe('absent')
    expect(m.candidates).toEqual([])
  })

  it('calls a line without artist similar when the title is in the collection', () => {
    const m = match(line('', 'Dancer (Spacio Mix)'), [track('Spacio', 'Dancer (Spacio Mix)')])
    expect(m.level).toBe('similar')
  })

  it('calls a bare artist name similar when that artist has exactly one track', () => {
    const one = [track('P.I.K.', 'Speakerfreak')]
    expect(match(line('', 'P.I.K'), one).level).toBe('similar')
    expect(match(line('', 'P.I.K'), [...one, track('P.I.K.', 'Other')]).level).toBe('absent')
  })

  it('forgives a typo within a fifth of the title', () => {
    const m = match(line('TLD', 'Tom apart'), [track('TLD', 'Torn Apart (Extended Version)')])
    expect(m.level).toBe('doubtful')
  })

  it('ignores articles when comparing titles', () => {
    expect(match(line('Gigaman', 'The trip'), [track('Gigaman', 'A Trip')]).level).toBe('doubtful')
  })

  it('accepts a title sharing most of its words', () => {
    const m = match(line('Amadin', 'You Make Me Feel Alright'), [
      track('Amadin', 'U Make Me Feel Alright (Extended Version)'),
    ])
    expect(m.level).toBe('doubtful')
  })
})

describe('matchTracklist against the real collection', () => {
  const collection: CollectionTrack[] = (fixture as { artist: string; title: string }[]).map((t) =>
    track(t.artist, t.title),
  )
  const counts = (name: string) => {
    const matches = matchTracklist(parseTracklist(set(name)).lines, collection)
    const by = { found: 0, doubtful: 0, similar: 0, absent: 0 }
    for (const m of matches) by[m.level]++
    return { matches, by }
  }

  it('reproduces the playlist the user built by hand for the XTV set', () => {
    const { matches, by } = counts('set3-xtv-remember.txt')
    expect(by).toEqual({ found: 9, doubtful: 19, similar: 3, absent: 0 })
    const gold = set('set3-playlist-a-mano.txt').trim().split('\n')
    const similar = matches
      .filter((m) => m.level === 'similar')
      .map((m) => m.candidates[0].contentId)
    expect(similar).toEqual([
      'Spacio - Dancer (Spacio Mix)',
      'Hard House Hooligans - Unbelievable',
      'P.I.K. - Speakerfreak',
    ])
    const rows = matches.filter((m) => m.level !== 'similar')
    const expected = gold.filter((g) => !similar.includes(g))
    const seen = new Set<string>()
    const chosen = rows.flatMap((m) => {
      const own = m.candidates.map((c) => c.contentId)
      const pick = own.find((id) => expected.includes(id)) ?? own[0]
      if (seen.has(pick)) return []
      seen.add(pick)
      return [pick]
    })
    expect(chosen).toEqual(expected)
    expect(
      rows
        .filter((m) => m.candidates.length === 1)
        .every((m) => expected.includes(m.candidates[0].contentId)),
    ).toBe(true)
  })

  it('scores the YouTube set as measured', () => {
    expect(counts('set1-youtube.txt').by).toEqual({ found: 5, doubtful: 7, similar: 1, absent: 6 })
  })

  it('scores the sample.json set as measured', () => {
    expect(counts('set2-sample-json.txt').by).toEqual({
      found: 15,
      doubtful: 16,
      similar: 3,
      absent: 12,
    })
  })
})

describe('reviewRows and chosenTracks', () => {
  const found = match(line('Solar System, Sergi M', 'Because of You'))
  const doubtful = match(line('3 Ways', 'Real Love (Extended Remastered)'))
  const similar = match(line('Dj Dbc', 'Action (Poky Mix)'))
  const absent = match(line('Rave Allstars', 'Bitte Anschnallen (Charter Mix)'))

  it('keeps found and doubtful in, similar and absent listed but out, so the set reads whole', () => {
    const rows = reviewRows([found, doubtful, similar, absent])
    expect(rows.map((r) => r.match.level)).toEqual(['found', 'doubtful', 'similar', 'absent'])
    expect(rows.map((r) => r.included)).toEqual([true, true, false, false])
    expect(rows.every((r) => r.picked === 0)).toBe(true)
  })

  it('adds a track at every line that lands on it, since a set can play a track twice and the playlist holds it twice', () => {
    const rows = reviewRows([doubtful, found, doubtful])
    expect(chosenTracks(rows).map((t) => t.contentId)).toEqual([
      '3 Ways - Real Love (Extended Version)',
      'Sergi M, Solar System - Because Of You',
      '3 Ways - Real Love (Extended Version)',
    ])
  })

  // Engine DJ and Serato hold a track once per playlist and their writers skip a repeat
  // without a word: offered ticked, the second line would promise a row that never lands.
  describe('for a program whose playlists hold a track once', () => {
    it('leaves out a later line that lands on a track an earlier line already adds', () => {
      const rows = reviewRows([doubtful, found, doubtful], false)
      expect(rows.map((r) => r.included)).toEqual([true, true, false])
    })

    it('adds a track once even when two lines on it are ticked, so the count is what lands', () => {
      const rows = reviewRows([doubtful, found, doubtful], false)
      rows[2].included = true
      expect(chosenTracks(rows, false).map((t) => t.contentId)).toEqual([
        '3 Ways - Real Love (Extended Version)',
        'Sergi M, Solar System - Because Of You',
      ])
    })
  })

  // The review shows which line adds a track that two lines land on: the others cannot be
  // ticked, since their row would never be written.
  describe('rowsTakenElsewhere', () => {
    it('marks a line left out whose track an included line adds, above it or below', () => {
      const rows = reviewRows([doubtful, found, doubtful], false)
      expect(rowsTakenElsewhere(rows)).toEqual([false, false, true])
      rows[0].included = false
      rows[2].included = true
      expect(rowsTakenElsewhere(rows)).toEqual([true, false, false])
    })

    it('marks no line while none that lands on the track is included, so either can be ticked', () => {
      const rows = reviewRows([doubtful, found, doubtful], false)
      rows[0].included = false
      expect(rowsTakenElsewhere(rows)).toEqual([false, false, false])
    })

    it('leaves the track to the first of two included lines, the one that is sent', () => {
      const rows = reviewRows([doubtful, found, doubtful], false)
      rows[2].included = true
      expect(rowsTakenElsewhere(rows)).toEqual([false, false, true])
    })

    it('goes by the candidate picked in each line, not the one offered first', () => {
      const rows = reviewRows([doubtful, found, doubtful], false)
      rows[2].picked = 1
      expect(rowsTakenElsewhere(rows)).toEqual([false, false, false])
    })

    it('marks no line that names nothing in the collection', () => {
      expect(rowsTakenElsewhere(reviewRows([absent, absent], false))).toEqual([false, false])
    })
  })

  it('still adds the track when only the second of two lines is included', () => {
    const rows = reviewRows([doubtful, found, doubtful])
    rows[0].included = false
    expect(chosenTracks(rows).map((t) => t.contentId)).toEqual([
      'Sergi M, Solar System - Because Of You',
      '3 Ways - Real Love (Extended Version)',
    ])
  })

  it('returns the candidate the user picked', () => {
    const rows = reviewRows([doubtful])
    rows[0].picked = 1
    expect(chosenTracks(rows)[0].contentId).toBe('3 Ways - Real Love')
  })
})

// The collection often holds one mix of a track the set plays in another: that line lands on
// the mix it has as a doubt, and ticked by default next to the line that names that mix it
// would add the track twice to a set that never repeats it.
describe('reviewRows with two lines on one track', () => {
  const ONE = [track('Jessy, Kira', 'Silent Tears (Original Mix)')]
  const original = match(line('Jessy', 'Silent Tears (Original Mix)'), ONE)
  const dub = match(line('Jessy', 'Silent Tears (Dub Mix)'), ONE)

  it('leaves out a different line that lands on the track an earlier line already adds', () => {
    const rows = reviewRows([original, dub])
    expect(rows.map((r) => r.match.level)).toEqual(['found', 'doubtful'])
    expect(rows.map((r) => r.included)).toEqual([true, false])
    expect(chosenTracks(rows)).toEqual([ONE[0]])
  })

  // The line that names the mix the collection has is the one sure of its track: a doubt
  // above it took the tick, and the exact line of the set started out of the playlist.
  it('gives the track to the line that names it when a doubtful line above lands on it first', () => {
    const rows = reviewRows([dub, original])
    expect(rows.map((r) => r.match.level)).toEqual(['doubtful', 'found'])
    expect(rows.map((r) => r.included)).toEqual([false, true])
    expect(chosenTracks(rows)).toEqual([ONE[0]])
  })

  it('still ticks the first of two doubtful lines on a track no line names', () => {
    const club = match(line('Jessy', 'Silent Tears (Club Mix)'), ONE)
    expect(reviewRows([dub, club]).map((r) => r.included)).toEqual([true, false])
  })

  it('adds the track again once the user ticks the line left out, which is their call', () => {
    const rows = reviewRows([original, dub])
    rows[1].included = true
    expect(chosenTracks(rows)).toEqual([ONE[0], ONE[0]])
  })

  // Tracklists copied from two places spell the same play apart: case, accents, which of
  // its artists is credited.
  it('keeps in a later line that names the same track, since the set plays it twice', () => {
    const again = match(line('KIRA', 'silent tears (original mix)'), ONE)
    expect(reviewRows([original, dub, again]).map((r) => r.included)).toEqual([true, false, true])
  })

  it('keeps in a line on a track that an earlier line only offers without adding it', () => {
    const similar = match(line('Somebody Else', 'Silent Tears'), ONE)
    const rows = reviewRows([similar, dub])
    expect(rows.map((r) => r.match.level)).toEqual(['similar', 'doubtful'])
    expect(rows.map((r) => r.included)).toEqual([false, true])
  })
})

describe('pickTrack', () => {
  const absent = match(line('Odymel', 'My Favourite Game'))
  const picked = track('Odymel', 'My Favorite Game (Club Mix)')

  it('turns a line the user resolved by hand into a found track that goes in', () => {
    const [row] = reviewRows([absent])
    const resolved = pickTrack(row, picked)
    expect(resolved.match.level).toBe('found')
    expect(resolved.included).toBe(true)
    expect(chosenTracks([resolved])).toEqual([picked])
  })

  it('keeps the pasted line, so the row still says what the tracklist asked for', () => {
    const [row] = reviewRows([absent])
    expect(pickTrack(row, picked).match.line).toBe(absent.line)
  })

  it('keeps the offered candidates under the hand pick and the row in its level, so a wrong pick is one click from undone and the row stays where the user was looking', () => {
    const offered = [track('Jumahla', 'Fly Away'), track('Starsplash', 'Fly Away')]
    const [matched] = matchTracklist([line('The Thrillseekers', 'Fly Away')], offered)
    const [row] = reviewRows([matched])
    const resolved = pickTrack({ ...row, picked: 1, included: false }, picked)
    expect(resolved.match.candidates).toEqual([picked, ...matched.candidates])
    expect(resolved.match.level).toBe(matched.level)
    expect(chosenTracks([resolved])).toEqual([picked])
  })

  it('moves an offered candidate picked from the search to the top instead of listing it twice', () => {
    const offered = [track('Jumahla', 'Fly Away'), track('Starsplash', 'Fly Away')]
    const [matched] = matchTracklist([line('The Thrillseekers', 'Fly Away')], offered)
    const [row] = reviewRows([matched])
    const resolved = pickTrack(row, matched.candidates[1])
    expect(resolved.match.candidates).toEqual([matched.candidates[1], matched.candidates[0]])
  })
})

describe('searchQuery', () => {
  it('starts from artist and title without the mix, so a mix named differently is still found', () => {
    expect(searchQuery(line('Cascada', 'How Do You Do (Radio Edit)'))).toBe('Cascada How Do You Do')
  })

  it('is just the title when the line has no artist', () => {
    expect(searchQuery(line('', 'Desconocido'))).toBe('Desconocido')
  })

  it('drops the words that join artists, which a track rarely spells the same way', () => {
    expect(searchQuery(line('Sergi M & Solar System feat. Noe', 'Because Of You'))).toBe(
      'Sergi M Solar System Noe Because Of You',
    )
  })

  it('drops a placeholder artist, which no track in the collection carries', () => {
    expect(searchQuery(line('Unknown', 'Some Title'))).toBe('Some Title')
  })
})

describe('searchCollection', () => {
  const collection = [
    track('Odymel', 'My Favorite Game (Club Mix)'),
    track('The Cardigans', 'My Favourite Game'),
    track('Alexia', 'Número Uno'),
  ]

  it('finds a track from the start of its words in artist and title, folding accents and case', () => {
    expect(searchCollection('alexia numero', searchIndex(collection))).toEqual([collection[2]])
    expect(searchCollection('odym fav', searchIndex(collection))).toEqual([collection[0]])
  })

  it('needs every typed word, so adding a word narrows the list', () => {
    expect(searchCollection('my game', searchIndex(collection))).toHaveLength(2)
    expect(searchCollection('my game cardigans', searchIndex(collection))).toEqual([collection[1]])
  })

  it('shows nothing for an empty query rather than the whole collection', () => {
    expect(searchCollection('  ', searchIndex(collection))).toEqual([])
  })

  it('stops at the limit, so a short word does not list thousands of rows', () => {
    const many = Array.from({ length: 30 }, (_, i) => track('DJ', `Track ${i}`))
    expect(searchCollection('dj', searchIndex(many))).toHaveLength(8)
  })

  it('finds a title in Japanese or Cyrillic, scripts the folded match keys throw away', () => {
    const own = [track('坂本龍一', '戦場のメリークリスマス'), track('Кино', 'Группа крови')]
    expect(searchCollection('坂本', searchIndex(own))).toEqual([own[0]])
    expect(searchCollection('группа', searchIndex(own))).toEqual([own[1]])
  })
})

describe('matchTracklist guards', () => {
  it('matches a Japanese title to the same title only, never to another one', () => {
    const m = match(line('Perfume', 'ポリリズム'), [
      track('Perfume', 'チョコレイト・ディスコ'),
      track('Perfume', 'ポリリズム'),
    ])
    expect(m.level).toBe('found')
    expect(m.candidates.map((c) => c.title)).toEqual(['ポリリズム'])
  })

  it('needs a whole word for an artist to overlap, so Ian is not Brian', () => {
    expect(match(line('Ian', 'Go'), [track('Brian', 'Go (Mix)')]).level).toBe('similar')
    expect(match(line('Javi Pirata', 'Go'), [track("Javi Pirata's", 'Go')]).level).toBe('found')
  })
})

describe('matchTracklist proposes the mix the set names', () => {
  it('puts the candidate sharing the mix words first, so a tie is not left to collection order', () => {
    const m = match(line('3 Ways', 'Real Love (Extended Remastered)'), [
      track('3 Ways', 'Real Love'),
      track('3 Ways', 'Real Love (Extended Version)'),
    ])
    expect(m.candidates.map((c) => c.title)).toEqual(['Real Love (Extended Version)', 'Real Love'])
  })

  it('reads the mix words wherever the collection spells them', () => {
    const m = match(
      line(
        'Tess',
        'The Second You Sleep (I Stay to Watch You Fade Away) (Silverroom Extended Mix)',
      ),
      [
        track('Tess', 'The Second You Sleep'),
        track(
          'Tess',
          'The Second You Sleep (I Stay To Watch You Fade Away) (Extended - Silverroom)',
        ),
      ],
    )
    expect(m.candidates[0].title).toBe(
      'The Second You Sleep (I Stay To Watch You Fade Away) (Extended - Silverroom)',
    )
  })

  it('keeps the plain title first when the set names no mix', () => {
    const m = match(line('Wand', 'Happiness'), [
      track('Wand', 'Happiness (Club Mix)'),
      track('Wand', 'Happiness'),
    ])
    expect(m.candidates[0].title).toBe('Happiness')
  })
})

describe('matchTracklist against the DJ spelling of an artist', () => {
  it('ignores spaces and dots inside an artist name', () => {
    expect(match(line('Motiv8', 'Golden Eye'), [track('Motiv 8', 'Golden Eye')]).level).toBe(
      'found',
    )
    expect(match(line('A. Kay-B.J.', 'Destiny'), [track('A Kay BJ', 'Destiny')]).level).toBe(
      'found',
    )
    expect(match(line('Dj Frank', 'Dinner'), [track('DJ F.R.A.N.K.', 'Dinner (Mix)')]).level).toBe(
      'doubtful',
    )
  })

  it('forgives one letter in an artist of six or more', () => {
    expect(
      match(line('Committe', 'Drop the bass'), [track('Committee', 'Drop The Bass')]).level,
    ).toBe('found')
    expect(
      match(line('Diamon', 'Reason'), [track('Diamond', 'Reason (Kareema Remix)')]).level,
    ).toBe('doubtful')
    expect(match(line('Ian', 'Go'), [track('Iam', 'Go')]).level).toBe('similar')
  })

  it('tries the bracketed part of the line as the title, since the DJ may have swapped them', () => {
    const m = match(line('The Soca Boys', "Bumpin' (Keep On Bumpin')"), [
      track('Soca Boys', "Keep On Bumpin' (Marco V Remix)"),
    ])
    expect(m.level).toBe('doubtful')
  })

  it('reads a line without separator as artist plus title when the collection spells it so', () => {
    const m = match(line('', 'E.X.E.L Wonderland'), [
      track('E.X.E.L.', 'Wonderland (Extended Mix)'),
    ])
    expect(m.level).toBe('similar')
    expect(m.candidates[0].title).toBe('Wonderland (Extended Mix)')
  })
})

describe('matchTracklist cost', () => {
  function rewritesFor(lines: number, collection: CollectionTrack[]): number {
    const pasted = Array.from({ length: lines }, (_, i) => line(`Somebody Else ${i}`, `Other ${i}`))
    const replace = vi.spyOn(String.prototype, 'replace')
    try {
      matchTracklist(pasted, collection)
      return replace.mock.calls.length
    } finally {
      replace.mockRestore()
    }
  }

  // Every pasted line is checked against the whole collection, tens of thousands of tracks.
  // Rebuilding each collection artist's text for every line made a long set crawl; that work
  // belongs to the collection, done once, so one more line costs the same in any library.
  it('does the text work of a line once, not once per collection track', () => {
    const collection = Array.from({ length: 400 }, (_, i) =>
      track(`Artist Number ${i}`, `Title ${i}`),
    )
    const perLine = (rewritesFor(101, collection) - rewritesFor(1, collection)) / 100
    expect(perLine).toBeLessThan(50)
  })
})

describe('absentLines', () => {
  const absentA = match(line('Rave Allstars', 'Bitte Anschnallen (Charter Mix)'))
  const absentB = match(line('Nobody', 'Unknown Track'))
  const found = match(line('Solar System, Sergi M', 'Because of You'))

  it('returns the absent lines as pasted, in order, so they can be searched elsewhere', () => {
    expect(absentLines([absentA, found, absentB])).toBe(
      'Rave Allstars - Bitte Anschnallen (Charter Mix)\nNobody - Unknown Track',
    )
  })

  it('is empty when every line is in the collection', () => {
    expect(absentLines([found])).toBe('')
  })
})
