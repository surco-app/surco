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
})
