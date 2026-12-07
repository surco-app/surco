// 20 segments from -36 to +9 dBFS of sample peak. A mastered track peaks at about 0 dBFS, so
// a ladder that ended there kept every channel in the red and hid real overs: the scale runs
// past full scale, and red is only the part above it, where the DJ must lower the trim.
export const VU_SEGMENTS = 20
const FLOOR_DB = -36
const CEILING_DB = 9
const AMBER_DB = -6
const RED_DB = 0
const HOLD_MS = 1000
const FALL_DB_PER_S = 20

export type VuZone = 'green' | 'amber' | 'red'

const thresholdOf = (segment: number): number =>
  FLOOR_DB + (segment * (CEILING_DB - FLOOR_DB)) / VU_SEGMENTS

export const zoneOf = (segment: number): VuZone => {
  const db = thresholdOf(segment)
  return db >= RED_DB ? 'red' : db >= AMBER_DB ? 'amber' : 'green'
}

const litOfDb = (db: number): number => {
  let lit = 0
  while (lit < VU_SEGMENTS && db > thresholdOf(lit)) lit++
  return lit
}

// Mutated in place every frame, so a playing meter makes no garbage.
export interface Needle {
  db: number
  peakDb: number
  heldAt: number
  at: number
}

export const needle = (): Needle => ({ db: -Infinity, peakDb: -Infinity, heldAt: 0, at: 0 })

// Rises at once and falls at a steady rate, as a VU's ballistics do; the highest point stays
// put for HOLD_MS before it falls the same way.
export function ride(n: Needle, peak: number, now: number): void {
  const fall = (FALL_DB_PER_S * Math.max(0, now - n.at)) / 1000
  n.at = now
  n.db = Math.max(20 * Math.log10(peak), n.db - fall)
  if (n.db >= n.peakDb) {
    n.peakDb = n.db
    n.heldAt = now
  } else if (now - n.heldAt >= HOLD_MS) n.peakDb = Math.max(n.db, n.peakDb - fall)
}

export const litOfNeedle = (n: Needle): number => litOfDb(n.db)

export const peakSegmentOf = (n: Needle): number => litOfDb(n.peakDb) - 1

export const resting = (n: Needle): boolean => peakSegmentOf(n) < 0
