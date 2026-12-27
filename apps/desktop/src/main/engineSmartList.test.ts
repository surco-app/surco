import Database from 'better-sqlite3-multiple-ciphers'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ENGINE_3_SCHEMA } from './engine3Fixture'
import { engineSmartListContent } from './engineSmartList'

interface Row {
  filename: string
  title?: string
  artist?: string
  album?: string
  genre?: string
  comment?: string
  label?: string | null
  fileType?: string
  bpmAnalyzed?: number
  year?: number
  length?: number
  rating?: number | null
  dateAdded?: number
  key?: number
  isAnalyzed?: number
}

const DAY = 1797289200
const NEXT_DAY = 1797375599

const ROWS: Row[] = [
  { filename: 'extended', album: 'Club Extended Edition', bpmAnalyzed: 119.4, rating: 80 },
  { filename: 'remix', album: 'Summer Remix', bpmAnalyzed: 120, rating: 60 },
  { filename: 'no-album', album: undefined, bpmAnalyzed: 128, rating: 0 },
  { filename: 'fast', album: 'Alpha', bpmAnalyzed: 128.6, rating: null },
  {
    filename: 'a-b',
    album: 'Atlas',
    artist: 'Bob',
    genre: 'Techno',
    comment: 'Promo',
    label: 'Dial',
  },
  {
    filename: 'a-b-house',
    album: 'Axis',
    artist: 'Rob',
    genre: 'House',
    comment: 'Promo',
    label: 'Dial',
  },
  { filename: 'unlabelled', label: null },
  { filename: 'blank-label', label: '' },
  { filename: 'mp3', fileType: 'mp3', year: 2019, length: 330, title: 'Late Night Mix' },
  { filename: 'wav', fileType: 'wav', year: 2021, length: 331, title: 'Dawn' },
  { filename: 'on-day', dateAdded: DAY + 10, key: 11, isAnalyzed: 1 },
  { filename: 'next-day', dateAdded: NEXT_DAY + 10, key: 12, isAnalyzed: 0 },
  { filename: 'compatible', key: 10 },
  { filename: 'far-key', key: 5 },
  { filename: 'percent', title: '50% off' },
  { filename: 'plain', title: '500 off' },
]

let db: Database.Database

beforeAll(() => {
  db = new Database(':memory:')
  db.exec(ENGINE_3_SCHEMA)
  const insert = db.prepare(
    `INSERT INTO Track (path, filename, title, artist, album, genre, comment, label, fileType,
       bpmAnalyzed, year, length, rating, dateAdded, key, isAnalyzed)
     VALUES (@filename, @filename, @title, @artist, @album, @genre, @comment, @label, @fileType,
       @bpmAnalyzed, @year, @length, @rating, @dateAdded, @key, @isAnalyzed)`,
  )
  for (const row of ROWS) {
    insert.run({
      title: null,
      artist: null,
      album: null,
      genre: null,
      comment: null,
      label: null,
      fileType: null,
      bpmAnalyzed: null,
      year: null,
      length: null,
      rating: null,
      dateAdded: null,
      key: null,
      isAnalyzed: null,
      ...Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined)),
    })
  }
})

afterAll(() => db.close())

const wrap = (match: string, ...rules: object[]) =>
  JSON.stringify({ match, rules: rules.map((r) => ({ ...r, v: '2.20.0' })), rv: 2 })

const rule = (col: string, con: string, param: string) => wrap('all', { col, con, param })

function found(rules: string): string[] {
  const content = engineSmartListContent(rules)
  if (content === null || content === 'stems') throw new Error(`not translated: ${content}`)
  const rows = db
    .prepare(`SELECT t.filename FROM Track t WHERE ${content.where} ORDER BY t.id`)
    .all(...content.params) as { filename: string }[]
  return rows.map((r) => r.filename)
}

describe('rules Engine DJ 5.3 wrote', () => {
  it('opens a LIKE on the album with the pattern Engine already padded', () => {
    expect(
      found(
        '{"match":"all","rules":[{"col":"album","con":"LIKE","param":"\'%Extended%\'","v":"2.20.0"}],"rv":2}',
      ),
    ).toEqual(['extended'])
  })

  it('joins a BETWEEN on the rounded BPM and a NOT LIKE with OR when match is one', () => {
    const rules =
      '{"match":"one","rules":[{"col":"ROUND(bpmAnalyzed)","con":"BETWEEN","param":"120 AND 128","v":"2.20.0"},{"col":"album","con":"NOT LIKE","param":"\'%Remix%\'","v":"2.20.0"}],"rv":2}'
    const names = found(rules)
    expect(names).toContain('fast')
    expect(names).toContain('no-album')
    expect(names).toContain('remix')
    expect(names).not.toContain('far-key')
  })

  it('opens the begins, ends, equals, differs and not-empty rules together, as one AND', () => {
    const rules =
      '{"match":"all","rules":[{"col":"album","con":"BEGINSWITH","param":"\'A%\'","v":"2.20.0"},{"col":"artist","con":"ENDSWITH","param":"\'%B\'","v":"2.20.0"},{"col":"comment","con":"=","param":"\'Promo\'","v":"2.20.0"},{"col":"genre","con":"!=","param":"\'Techno\'","v":"2.20.0"},{"col":"label","con":"IS NOT","param":"\'false\'","v":"2.20.0"}],"rv":2}'
    expect(found(rules)).toEqual(['a-b-house'])
  })

  it('accepts the contradictory date, file type, grid and key rule and finds nothing, as Engine does', () => {
    const rules =
      '{"match":"all","rules":[{"col":"dateAdded","con":">","param":"1797375599","v":"2.20.0"},{"col":"dateAdded","con":"<","param":"1797289200","v":"2.20.0"},{"col":"fileType","con":"LIKE","param":"\'mp3\'","v":"2.20.0"},{"col":"isAnalyzed","con":"=","param":"true","v":"2.20.0"},{"col":"key","con":"=","param":"11","v":"2.20.0"},{"col":"key","con":"IN","param":"(12,13,10,14)","v":"2.20.0"}],"rv":2}'
    expect(found(rules)).toEqual([])
  })

  it('opens the rating, year, length, title and empty-label rule, with an unrated track counted as 0', () => {
    const rules =
      '{"match":"all","rules":[{"col":"IFNULL(rating, 0)","con":">","param":"60","v":"2.20.0"},{"col":"year","con":"<","param":"2020","v":"2.20.0"},{"col":"length","con":"=","param":"330","v":"2.20.0"},{"col":"title","con":"LIKE","param":"\'%Mix%\'","v":"2.20.0"},{"col":"label","con":"IS","param":"\'true\'","v":"2.20.0"}],"rv":2}'
    expect(found(rules)).toEqual([])
    expect(found(rule('IFNULL(rating, 0)', '>', '60'))).toEqual(['extended'])
  })

  it('opens the dateAdded BETWEEN with both ends included', () => {
    const rules =
      '{"match":"all","rules":[{"col":"dateAdded","con":"BETWEEN","param":"1797289200 AND 1797375599","v":"2.20.0"}],"rv":2}'
    expect(found(rules)).toEqual(['on-day'])
  })
})

describe('what each rule means', () => {
  it('IS counts both NULL and an empty string as empty, whatever the quoted param says', () => {
    const empty = found(rule('label', 'IS', "'true'"))
    expect(empty).toContain('unlabelled')
    expect(empty).toContain('blank-label')
    expect(empty).not.toContain('a-b')
    expect(found(rule('label', 'IS', "'false'"))).toEqual(empty)
  })

  it('IS NOT leaves out a NULL label and an empty one, and returns only the tracks that have one', () => {
    const labelled = found(rule('label', 'IS NOT', "'false'"))
    expect(labelled).toEqual(['a-b', 'a-b-house'])
    expect(found(rule('label', 'IS NOT', "'true'"))).toEqual(labelled)
  })

  it('compares = and != on the whole text, not on a part of it', () => {
    expect(found(rule('comment', '=', "'Promo'"))).toEqual(['a-b', 'a-b-house'])
    expect(found(rule('comment', '=', "'Prom'"))).toEqual([])
    expect(found(rule('genre', '!=', "'Techno'"))).toEqual(['a-b-house'])
  })

  it('reads a doubled quote in the text as one quote', () => {
    const content = engineSmartListContent(rule('title', '=', "'Don''t Stop'"))
    expect(content).toEqual({ where: expect.any(String), params: ["Don't Stop"] })
  })

  it('keeps a literal % or _ of the user from acting as a wildcard through ESCAPE', () => {
    const content = engineSmartListContent(rule('title', 'LIKE', "'%50\\%%'"))
    if (content === null || content === 'stems') throw new Error('not translated')
    expect(content.where).toContain("ESCAPE '\\'")
    expect(content.params).toEqual(['%50\\%%'])
  })

  it('treats a \\% in the pattern as a literal percent sign, so 50% off does not open 500 off', () => {
    expect(found(rule('title', 'LIKE', "'%50\\%%'"))).toEqual(['percent'])
  })

  it('separates BPM 119, 120, 128 and 129 after rounding the analysed tempo', () => {
    expect(found(rule('ROUND(bpmAnalyzed)', 'BETWEEN', '120 AND 128'))).toEqual([
      'remix',
      'no-album',
    ])
    expect(found(rule('ROUND(bpmAnalyzed)', '=', '119'))).toEqual(['extended'])
    expect(found(rule('ROUND(bpmAnalyzed)', '=', '129'))).toEqual(['fast'])
  })

  it('separates 3 stars (60) from 4 stars (80), and counts an unrated track as 0', () => {
    expect(found(rule('IFNULL(rating, 0)', '>', '60'))).toEqual(['extended'])
    expect(found(rule('IFNULL(rating, 0)', '<', '1'))).toContain('fast')
    expect(found(rule('IFNULL(rating, 0)', '<', '1'))).toContain('no-album')
  })

  it('matches the compatible keys Engine listed and no other', () => {
    expect(found(rule('key', 'IN', '(12,13,10,14)'))).toEqual(['next-day', 'compatible'])
    expect(found(rule('key', '=', '11'))).toEqual(['on-day'])
  })

  it('reads isAnalyzed true and false as the Grid exists rule, a track never analysed counting as false', () => {
    expect(found(rule('isAnalyzed', '=', 'true'))).toEqual(['on-day'])
    expect(found(rule('isAnalyzed', '=', 'false'))).toContain('next-day')
    expect(found(rule('isAnalyzed', '=', 'false'))).toContain('far-key')
    expect(found(rule('isAnalyzed', '=', 'false'))).not.toContain('on-day')
  })

  it('compares year and length as plain numbers', () => {
    expect(found(rule('year', '<', '2020'))).toEqual(['mp3'])
    expect(found(rule('length', '=', '330'))).toEqual(['mp3'])
    expect(found(rule('fileType', 'LIKE', "'mp3'"))).toEqual(['mp3'])
  })

  it('binds every value as a parameter and never pastes it into the SQL', () => {
    const content = engineSmartListContent(rule('album', 'LIKE', "'%x%'; DROP TABLE Track"))
    expect(content).toBeNull()
    const ok = engineSmartListContent(rule('album', 'LIKE', "'%x'' OR 1=1 --%'"))
    if (ok === null || ok === 'stems') throw new Error('not translated')
    expect(ok.where).not.toContain('OR 1=1')
    expect(ok.params).toEqual(["%x' OR 1=1 --%"])
  })
})

describe('stems', () => {
  it('reports stems for a stemsStatus rule, since Surco cannot compute it and must not show tracks Engine would not', () => {
    expect(engineSmartListContent(rule('stemsStatus', '=', 'false'))).toBe('stems')
  })

  it('reports stems even when the other rules are ones Surco would translate', () => {
    const rules = wrap(
      'all',
      { col: 'year', con: '<', param: '2020' },
      { col: 'stemsStatus', con: '=', param: 'true' },
    )
    expect(engineSmartListContent(rules)).toBe('stems')
  })
})

describe('what Surco does not understand', () => {
  it('hides a stems rule whose condition or value is not the one Engine writes', () => {
    expect(engineSmartListContent(rule('stemsStatus', '>', 'true'))).toBeNull()
    expect(engineSmartListContent(rule('stemsStatus', '=', 'maybe'))).toBeNull()
  })

  it('accepts the largest safe integer and hides the first one past it', () => {
    expect(engineSmartListContent(rule('year', '<', '9007199254740991'))).not.toBeNull()
    expect(engineSmartListContent(rule('year', '<', '9007199254740993'))).toBeNull()
  })

  it('hides a list that mixes a stems rule with an unknown one, since unknown wins over stems', () => {
    const rules = wrap(
      'all',
      { col: 'stemsStatus', con: '=', param: 'true' },
      { col: 'nope', con: '=', param: '1' },
    )
    expect(engineSmartListContent(rules)).toBeNull()
  })

  it('hides a list whose JSON is broken, so nothing is guessed from it', () => {
    expect(engineSmartListContent('{"match":"all","rules":[')).toBeNull()
    expect(engineSmartListContent('')).toBeNull()
    expect(engineSmartListContent('[]')).toBeNull()
  })

  it('hides a list with an empty rule set, which Engine itself logs as empty', () => {
    expect(engineSmartListContent('{"match":"all","rules":[],"rv":2}')).toBeNull()
  })

  it('hides a list with a column Surco does not know, so it cannot show tracks Engine would not', () => {
    expect(engineSmartListContent(rule('playCount', '>', '3'))).toBeNull()
    expect(engineSmartListContent(rule('1; DROP TABLE Track', '>', '3'))).toBeNull()
  })

  it('hides a column or condition that is only an inherited property name of a plain object', () => {
    expect(engineSmartListContent(rule('constructor', '=', '1'))).toBeNull()
    expect(engineSmartListContent(rule('__proto__', '=', '1'))).toBeNull()
    expect(engineSmartListContent(rule('year', 'toString', '1'))).toBeNull()
    expect(engineSmartListContent(rule('album', 'constructor', "'x'"))).toBeNull()
  })

  it('hides a list with a condition Surco does not know', () => {
    expect(engineSmartListContent(rule('album', 'REGEXP', "'x'"))).toBeNull()
    expect(engineSmartListContent(rule('year', 'LIKE', '2020'))).toBeNull()
    expect(engineSmartListContent(rule('album', 'BETWEEN', "'a' AND 'b'"))).toBeNull()
  })

  it('hides a list with an unknown match, since AND or OR would be a guess', () => {
    expect(
      engineSmartListContent(wrap('none', { col: 'year', con: '<', param: '2020' })),
    ).toBeNull()
  })

  it('hides a list whose text param has no quotes, as Engine never writes that', () => {
    expect(engineSmartListContent(rule('album', 'LIKE', '%Extended%'))).toBeNull()
    expect(engineSmartListContent(rule('album', '=', 'Promo'))).toBeNull()
  })

  it('hides a list whose number param is not a whole number', () => {
    expect(engineSmartListContent(rule('year', '<', "'2020'"))).toBeNull()
    expect(engineSmartListContent(rule('year', '<', '2020 OR 1=1'))).toBeNull()
    expect(engineSmartListContent(rule('year', 'BETWEEN', '1 AND'))).toBeNull()
    expect(engineSmartListContent(rule('key', 'IN', '()'))).toBeNull()
    expect(engineSmartListContent(rule('key', 'IN', '(1,x)'))).toBeNull()
    expect(engineSmartListContent(rule('isAnalyzed', '=', 'maybe'))).toBeNull()
    expect(engineSmartListContent(rule('year', '<', '99999999999999999999'))).toBeNull()
  })

  it('hides the whole list when only one of its rules is not understood', () => {
    const rules = wrap(
      'one',
      { col: 'year', con: '<', param: '2020' },
      { col: 'nope', con: '=', param: '1' },
    )
    expect(engineSmartListContent(rules)).toBeNull()
  })
})
