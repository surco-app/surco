// Canonical text key for comparing and searching titles/artists. Folds accents
// (so "canción" matches "cancion"), treats "&" as "and", lowercases, and reduces
// every other separator to a single space. Letters of any alphabet are kept. Used both
// to score Discogs matches and to filter the track list, so the two never disagree on
// what counts as equal.
export function foldText(s: string): string {
  return (
    s
      .normalize('NFD')
      // NFD splits "á" into "a" + a combining accent; dropping U+0300-036F leaves "a". Only
      // those accents go: the marks of kana, Hangul, Indic and Thai scripts are part of the
      // word, which is why the separator class below keeps \p{M}.
      .replace(/[\u0300-\u036f]/g, '')
      .normalize('NFC')
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
      .trim()
  )
}
