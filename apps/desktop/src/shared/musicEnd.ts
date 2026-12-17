const WORDS_PER_SECOND = 150
const BEATS_PER_BAR = 4
const heightOf = (w: number): number => (w >> 2) & 0x1f

// Measured on synthetic endings (docs in the Task 1 report): a wave column's height squares the
// peak, so a ring-out or a reverb tail after the last hit is gone before the last beat of the bar
// after it, while an outro 12 dB down still reads at 2 % of the track's typical bar or more. A bar
// whose last beat reads at 1 % of that is music.
const MUSIC_SHARE = 0.01
// A fade loses more than 4x of its level over the last four bars of music; a dry stop, a tail or
// a quiet outro at most 1.5x. Past 2.5x there is no bar where the music stops.
const FADE_FALL = 2.5
const FADE_BARS = 4

// The bar line where the music ends: the 1 after the last bar whose last beat still sounds. A
// final lone hit on a 1 sounds on that 1 only, so its bar is not music and the hit is the end. The
// bars run on past the grid's last 1, at its bar length, since a grid can stop with the music.
// Without the wave, or on a fade, there is no telling, and no cue counts from it.
export function musicEndMs(
  words: ArrayLike<number>,
  grid: { ms: number; beat: number }[],
): number | undefined {
  const downbeats = grid.filter((b) => b.beat === 1).map((b) => b.ms)
  if (words.length === 0 || downbeats.length < 2) return undefined
  const barMs = downbeats[downbeats.length - 1] - downbeats[downbeats.length - 2]
  const wordsEndMs = (words.length * 1000) / WORDS_PER_SECOND
  const bars = [...downbeats]
  while (bars[bars.length - 1] + barMs < wordsEndMs) bars.push(bars[bars.length - 1] + barMs)
  const column = (ms: number): number => Math.round((ms * WORDS_PER_SECOND) / 1000)
  const lastBeats = bars.map((from) => {
    const a = Math.max(0, column(from + (barMs * (BEATS_PER_BAR - 1)) / BEATS_PER_BAR))
    const b = Math.min(words.length, column(from + barMs))
    let sum = 0
    for (let c = a; c < b; c++) sum += heightOf(words[c])
    return b > a ? sum / (b - a) : 0
  })
  const sounding = lastBeats.filter((l) => l > 0).sort((a, b) => a - b)
  if (sounding.length === 0) return undefined
  const typical = sounding[Math.floor(sounding.length / 2)]
  const last = lastBeats.findLastIndex((l) => l >= MUSIC_SHARE * typical)
  if (last < FADE_BARS) return undefined
  if (lastBeats[last - FADE_BARS] > FADE_FALL * lastBeats[last]) return undefined
  return bars[last] + barMs
}

// The end of the last column with any height, as soundEndMs (anlz.ts) reads rekordbox's wave.
function soundEndOf(words: ArrayLike<number>): number | undefined {
  for (let c = words.length - 1; c >= 0; c--)
    if (heightOf(words[c]) > 0) return ((c + 1) * 1000) / WORDS_PER_SECOND
  return undefined
}

// The program's own reading of the end wins, which only rekordbox gives. For the other programs
// Surco's own wave of the file tells it, where a path already holds that wave.
export function endOfMusic(
  read: { soundToMs?: number; musicEndMs?: number },
  words: ArrayLike<number> | null | undefined,
  grid: { ms: number; beat: number }[],
): { soundToMs?: number; musicEndMs?: number } {
  if (read.soundToMs !== undefined || read.musicEndMs !== undefined)
    return { soundToMs: read.soundToMs, musicEndMs: read.musicEndMs }
  if (!words) return {}
  const soundToMs = soundEndOf(words)
  const end = musicEndMs(words, grid)
  return {
    ...(soundToMs === undefined ? {} : { soundToMs }),
    ...(end === undefined ? {} : { musicEndMs: end }),
  }
}
