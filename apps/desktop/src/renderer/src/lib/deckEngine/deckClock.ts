export interface Clock {
  pos: number
  at: number
  rate: number
  running: boolean
}

export const positionAt = (c: Clock, now: number, duration: number): number =>
  c.running ? Math.min(duration, c.pos + (now - c.at) * c.rate) : c.pos

export const moved = (
  c: Clock,
  now: number,
  change: Partial<Pick<Clock, 'pos' | 'rate' | 'running'>>,
): Clock => ({
  pos: change.pos ?? positionAt(c, now, Number.POSITIVE_INFINITY),
  at: now,
  rate: change.rate ?? c.rate,
  running: change.running ?? c.running,
})

// The stretcher is not transparent even at unity (clicks came out 45 % louder), so it only
// plays when there is a key to hold.
export const voiceKind = (keyLock: boolean, rate: number): 'plain' | 'locked' =>
  keyLock && rate !== 1 ? 'locked' : 'plain'
