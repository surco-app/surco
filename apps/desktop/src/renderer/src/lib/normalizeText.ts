// Canonical text key for comparing and searching titles/artists. Folds accents
// (so "canción" matches "cancion"), treats "&" as "and", lowercases, and reduces
// every other separator to a single space. Letters of any alphabet are kept. Used both
// to score Discogs matches and to filter the track list, so the two never disagree on
// what counts as equal.
export function foldText(s: string): string {
  return (
    s
      .normalize('NFD')
      // Russian is mostly typed and searched with е for ё, so ё folds like an accent.
      .replace(/([еЕ])\u0308/g, '$1')
      // NFD splits "á" into "a" + a combining accent; dropping U+0300-036F leaves "a". Only
      // those accents go: the marks of kana, Hangul, Indic and Thai scripts are part of the
      // word, which is why the separator class below keeps \p{M}. On a Cyrillic letter the
      // breve and the diaeresis make another letter (й is not и, ї is not і), so they stay
      // there; a stress mark is an accent and goes.
      .replace(/[\u0300-\u0305\u0307\u0309-\u036f]/g, '')
      .replace(/(^|\P{Script=Cyrillic})[\u0306\u0308]+/gu, '$1')
      .normalize('NFC')
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
      .trim()
  )
}
