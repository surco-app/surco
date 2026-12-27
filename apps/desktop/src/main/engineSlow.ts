const SLOW_MS = 2000
const SAY_AGAIN_AFTER_MS = 60_000

// A DJ who sees Surco stuck on Engine can only say so: the log tells which read or write it was.
// A warning, since a report carries no lesser line of its own, and one a minute at most, since
// it carries only the latest forty and a slow drive would fill them.
export function slowEngineLog(warn: (line: string) => void): (ms: number, line: string) => void {
  let saidAt = Number.NEGATIVE_INFINITY
  return (ms, line) => {
    if (ms < SLOW_MS || performance.now() - saidAt < SAY_AGAIN_AFTER_MS) return
    saidAt = performance.now()
    warn(line)
  }
}
