import { describe, expect, it } from 'vitest'
import { foldText } from './normalizeText'

describe('foldText', () => {
  it('folds accents so an accented title matches its plain spelling', () => {
    // The whole point: a Spanish/Latin catalogue (canción, niña, Tiësto) must match
    // a Discogs title or a search typed without accents.
    expect(foldText('Canción')).toBe('cancion')
    expect(foldText('La Niña')).toBe('la nina')
    expect(foldText('Tiësto')).toBe('tiesto')
    expect(foldText('Müller')).toBe('muller')
  })

  it('treats "&" as "and" so the two spellings compare equal', () => {
    expect(foldText('Above & Beyond')).toBe(foldText('Above and Beyond'))
  })

  it('lowercases and collapses every other separator to single spaces', () => {
    expect(foldText('  Rank 1  -  Airwave ')).toBe('rank 1 airwave')
  })

  it('returns an empty string when there is nothing alphanumeric left', () => {
    expect(foldText('—')).toBe('')
  })

  it('keeps letters of any alphabet so a non-Latin title can be searched', () => {
    expect(foldText('坂本龍一')).toBe('坂本龍一')
    expect(foldText('Кино — Группа крови')).toBe('кино группа крови')
    expect(foldText('Âme · Rej')).toBe('ame rej')
  })

  it('keeps two different non-Latin titles apart', () => {
    expect(foldText('坂本龍一')).not.toBe(foldText('細野晴臣'))
    expect(foldText('かな')).not.toBe(foldText('がな'))
  })

  it('keeps the vowel signs of Indic and Thai words so two different words stay apart', () => {
    // Their vowel signs are combining marks; turning them into spaces made किताब and कीताब
    // the same key (a false duplicate) and split a Thai word into pieces.
    expect(foldText('किताब')).not.toBe(foldText('कीताब'))
    expect(foldText('किताब')).toBe('किताब'.normalize('NFC'))
    expect(foldText('สวัสดี')).toBe('สวัสดี'.normalize('NFC'))
  })

  // й and ї are letters of their own, not и and і with an accent: folded, «Мой» and «Мои»
  // were one title. ё is the exception, since Russian is mostly typed and searched with е.
  it('keeps й and ї apart from и and і, and folds ё into е as Russian is typed', () => {
    expect(foldText('Мой')).not.toBe(foldText('Мои'))
    expect(foldText('Їжак')).not.toBe(foldText('Іжак'))
    expect(foldText('Мой')).toBe('мой')
    expect(foldText('Мой'.normalize('NFD'))).toBe('мой')
    expect(foldText('ещё')).toBe(foldText('еще'))
    expect(foldText('ЁЛКА'.normalize('NFD'))).toBe('елка')
    expect(foldText('моя́')).toBe('моя')
    expect(foldText('é')).toBe('e')
    expect(foldText('Ελλάδα')).toBe('ελλαδα')
  })
})
