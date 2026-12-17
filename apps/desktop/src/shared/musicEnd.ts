const WORDS_PER_SECOND = 150
const BEATS_PER_BAR = 4
const heightOf = (w: number): number => (w >> 2) & 0x1f

// Measured on synthetic endings (docs in the Task 1 report): a wave column's height squares the
// peak, so a ring-out or a reverb tail after the last hit is gone before the last beat of the bar
// after it, while an outro 12 dB down still reads at 2 % of the track's typical bar or more. A bar
// whose last beat reads at 1 % of that is music.
const MUSIC_SHARE = 0.01
// A beat of music, played on, reads at 56 % of the typical bar or more; the loudest tail measured,
// a reverb 6 dB under the last hit and falling 60 dB in 6 s, at 33 % on the beat after the 1.
const PLAYED_SHARE = 0.4
// A fade loses more than 4x of its level over the last four bars of music; a dry stop, a tail or
// a quiet outro at most 1.5x. Past 2.5x there is no bar where the music stops. A fade so slow that
// four bars fall less (a 70-bar linear fade falls 2.5x) is told by the quiet stretch it ends:
// from its first bar under half the typical level to its last it falls by far more, while a quiet
// outro holds its level.
const FADE_FALL = 2.5
const FADE_BARS = 4
const QUIET_SHARE = 0.5
// A hit dying away over its bar reads 8x louder on its 1 than on its 4; a bar of music at most
// 1.3x.
const DYING_FALL = 3
// rekordbox gives a track's length in whole seconds; a wave short by more than that was cut.
const CUT_MS = 2000

// The bar line where the music ends: the 1 after the last bar whose last beat still sounds. A
// final lone hit on a 1 sounds on that 1 only, so its bar is not music and the hit is the end. The
// bars run on past the grid's last 1, at its bar length, since a grid can stop with the music.
// Whenever two bar lines could be said to be the end, there is none, and no cue counts from it: a
// fade, a last bar played in part, a final hit ringing on into its bar, or a wave cut short.
export function musicEndMs(
  words: ArrayLike<number>,
  grid: { ms: number; beat: number }[],
  durationMs?: number,
): number | undefined {
  const downbeats = grid.filter((b) => b.beat === 1).map((b) => b.ms)
  if (words.length === 0 || downbeats.length < 2) return undefined
  const barMs = downbeats[downbeats.length - 1] - downbeats[downbeats.length - 2]
  const beatMs = barMs / BEATS_PER_BAR
  const wordsEndMs = (words.length * 1000) / WORDS_PER_SECOND
  if (durationMs !== undefined && wordsEndMs < durationMs - CUT_MS) return undefined
  const bars = [...downbeats]
  while (bars[bars.length - 1] + barMs < wordsEndMs) bars.push(bars[bars.length - 1] + barMs)
  const column = (ms: number): number => Math.round((ms * WORDS_PER_SECOND) / 1000)
  const levelOf = (fromMs: number, toMs: number): number => {
    const a = Math.max(0, column(fromMs))
    const b = Math.min(words.length, column(toMs))
    let sum = 0
    for (let c = a; c < b; c++) sum += heightOf(words[c])
    return b > a ? sum / (b - a) : 0
  }
  const beatsOf = (from: number): number[] =>
    Array.from({ length: BEATS_PER_BAR }, (_, k) =>
      levelOf(from + k * beatMs, from + (k + 1) * beatMs),
    )
  const lastBeats = bars.map((from) => levelOf(from + barMs - beatMs, from + barMs))
  const sounding = lastBeats.filter((l) => l > 0).sort((a, b) => a - b)
  if (sounding.length === 0) return undefined
  const typical = sounding[Math.floor(sounding.length / 2)]
  if (levelOf(wordsEndMs - beatMs, wordsEndMs) >= PLAYED_SHARE * typical) return undefined
  const last = lastBeats.findLastIndex((l) => l >= MUSIC_SHARE * typical)
  if (last < FADE_BARS) return undefined
  if (lastBeats[last - FADE_BARS] > FADE_FALL * lastBeats[last]) return undefined
  let quiet = last
  while (quiet > 0 && lastBeats[quiet - 1] < QUIET_SHARE * typical) quiet--
  if (lastBeats[quiet] > FADE_FALL * lastBeats[last]) return undefined
  const lastBar = beatsOf(bars[last])
  if (lastBar[0] > DYING_FALL * lastBar[BEATS_PER_BAR - 1]) return undefined
  const after = bars[last + 1] === undefined ? [] : beatsOf(bars[last + 1]).slice(1)
  if (after.some((l) => l >= PLAYED_SHARE * typical)) return undefined
  return bars[last] + barMs
}

// The end of the last column with any height, as soundEndMs (anlz.ts) reads rekordbox's wave.
function soundEndOf(words: ArrayLike<number>): number | undefined {
  for (let c = words.length - 1; c >= 0; c--)
    if (heightOf(words[c]) > 0) return ((c + 1) * 1000) / WORDS_PER_SECOND
  return undefined
}

// Where the sound ends, rekordbox tells; for the other programs Surco's own wave of the file does,
// where a path already holds that wave. Where the music ends is always measured on the bars the
// cues will be placed on: rekordbox measured it on the bars it stored, which a draft may have put
// right since. On bars Surco only guessed, which may start on the wrong beat, there is no telling
// which bar line it is.
export function endOfMusic(
  read: { soundToMs?: number; durationMs?: number },
  words: ArrayLike<number> | null | undefined,
  grid: { ms: number; beat: number }[],
  guessed: boolean,
): { soundToMs?: number; musicEndMs?: number } {
  const soundToMs = read.soundToMs ?? (words ? soundEndOf(words) : undefined)
  const end = words && !guessed ? musicEndMs(words, grid, read.durationMs) : undefined
  return {
    ...(soundToMs === undefined ? {} : { soundToMs }),
    ...(end === undefined ? {} : { musicEndMs: end }),
  }
}
