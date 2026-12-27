import { type OtherAudioPiece, shiftAt } from '../shared/analysisShift'
import { anlzSections, PSSI_KEY } from './anlz'

// Where an entry keeps beats besides its start (docs/anlz-secciones.md, PSSI): the three fill
// beats from byte 12 and the fill's own from byte 22. Zero where the phrase has none.
const ENTRY_BEATS = [2, 12, 14, 16, 22]
const ENTRY = 24
const END_BEAT = 26

const mask = (t: Buffer, count: number): void => {
  for (let x = 18; x < t.length; x++) t[x] ^= (PSSI_KEY[(x - 18) % 19] + count) & 0xff
}

// rekordbox's phrases point at beats of its grid by number. A relocated save moves the audio the
// grid sits on, so each beat a phrase names goes to the beat of the new grid nearest the same
// music: the old beat's time, moved with its piece. A shift under half a beat leaves every
// number as it was, and the section is not rewritten at all.
export function reindexedPhrases(
  ext: Buffer,
  oldBeatsMs: number[],
  newBeatsMs: number[],
  pieces: OtherAudioPiece[],
): Buffer | null {
  const s = anlzSections(ext).find((x) => x.tag === 'PSSI')
  if (!s || oldBeatsMs.length === 0 || newBeatsMs.length === 0) return null
  const t = Buffer.from(ext.subarray(s.start, s.start + s.length))
  const count = t.readUInt16BE(16)
  const rawMood = t.readUInt16BE(18)
  const masked = rawMood < 1 || rawMood > 3
  if (masked) mask(t, count)
  const last = oldBeatsMs.length
  const step = last > 1 ? oldBeatsMs[last - 1] - oldBeatsMs[last - 2] : 0
  // The end of the last phrase may name the beat just past the grid's last.
  const timeOf = (beat: number): number =>
    beat <= last ? oldBeatsMs[beat - 1] : oldBeatsMs[last - 1] + (beat - last) * step
  const nearest = (ms: number): number => {
    let best = 0
    for (let i = 1; i < newBeatsMs.length; i++)
      if (Math.abs(newBeatsMs[i] - ms) < Math.abs(newBeatsMs[best] - ms)) best = i
    const past = newBeatsMs.length - 1
    return best === past && step > 0 && ms > newBeatsMs[past]
      ? past + 1 + Math.round((ms - newBeatsMs[past]) / step)
      : best + 1
  }
  const moved = (beat: number): number => {
    const ms = timeOf(beat)
    return Math.min(0xffff, nearest(ms + shiftAt(ms, pieces)))
  }
  let changed = false
  const put = (at: number): void => {
    const beat = t.readUInt16BE(at)
    if (beat === 0) return
    const to = moved(beat)
    if (to === beat) return
    t.writeUInt16BE(to, at)
    changed = true
  }
  put(END_BEAT)
  const header = t.readUInt32BE(4)
  for (let i = 0; i < count; i++) {
    const at = header + i * ENTRY
    if (at + ENTRY > t.length) break
    for (const offset of ENTRY_BEATS) put(at + offset)
  }
  if (!changed) return null
  if (masked) mask(t, count)
  return t
}
