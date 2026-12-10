import log from 'electron-log/main'
import type { QueueApply, RekordboxQueue } from './rekordboxQueue'

export interface WatchDeps {
  queue: Pick<RekordboxQueue, 'isEmpty' | 'apply'>
  collection: () => string
  isRunning: () => Promise<boolean>
  onApplied: (result: QueueApply) => void
  intervalMs?: number
  retryAfterMs?: number
  alwaysWatch?: () => boolean
  onClosed?: () => void
  // Every tick that finds rekordbox still closed after the one that saw it close.
  onStillClosed?: () => void
}

export function stillWaiting(result: QueueApply): boolean {
  return (
    result.status === 'refused' &&
    (result.reason === 'cancelled' || result.reason === 'rekordbox-running')
  )
}

// A write that failed for a reason other than the program being open (a full disk, a
// file another program held) is not retried every 5 s, but it is retried: waiting only
// for the program to open again left it queued for good when the program never did,
// under a pill that said the changes wait for it to close. The wait doubles after each
// retry that fails again, which is told only when its reason changed, so a lasting
// failure costs neither a toast nor a dated copy of the collection every few minutes. A
// halted queue ('write-unknown') refuses every automatic apply until the DJ chooses, so
// it is not retried at all.
const RETRY_AFTER_MS = 10 * 60_000

export function watchRekordboxQueue(deps: WatchDeps): { poke: () => void; stop: () => void } {
  let timer: ReturnType<typeof setInterval> | null = null
  let armed = true
  let disarmedAt = 0
  let retryWait = 0
  let told: string | null = null
  const rearm = (): void => {
    armed = true
    retryWait = 0
    told = null
  }
  const disarm = (reason: string): boolean => {
    armed = false
    disarmedAt = Date.now()
    const retrying = retryWait > 0
    retryWait =
      reason === 'write-unknown'
        ? Number.POSITIVE_INFINITY
        : retrying
          ? retryWait * 2
          : (deps.retryAfterMs ?? RETRY_AFTER_MS)
    const tell = told !== reason
    told = reason
    return tell
  }
  let busy = false
  let seenRunning = false
  const shouldWatch = (): boolean => !deps.queue.isEmpty() || (deps.alwaysWatch?.() ?? false)

  const stop = (): void => {
    if (timer) clearInterval(timer)
    timer = null
    seenRunning = false
  }

  const tick = async (): Promise<void> => {
    if (busy) return
    if (!shouldWatch()) {
      stop()
      return
    }
    if (!deps.collection()) return
    busy = true
    try {
      let running: boolean
      try {
        running = await deps.isRunning()
      } catch (error) {
        log.warn('rekordbox queue watch could not check whether rekordbox runs', error)
        return
      }
      if (running) {
        rearm()
        seenRunning = true
        return
      }
      if (seenRunning) {
        seenRunning = false
        try {
          deps.onClosed?.()
        } catch (error) {
          log.warn('rekordbox close handler threw', error)
        }
      } else {
        try {
          deps.onStillClosed?.()
        } catch (error) {
          log.warn('rekordbox still closed handler threw', error)
        }
      }
      if (!armed && Date.now() - disarmedAt >= retryWait) armed = true
      if (deps.queue.isEmpty() || !armed) return
      let result: QueueApply
      try {
        result = await deps.queue.apply(async () => !(await deps.isRunning()))
      } catch (error) {
        log.warn('rekordbox queue apply threw', error)
        if (disarm('write-failed')) deps.onApplied({ status: 'refused', reason: 'write-failed' })
        return
      }
      if (stillWaiting(result)) return
      if (result.status === 'refused') {
        if (disarm(result.reason)) deps.onApplied(result)
      } else {
        rearm()
        if (result.status !== 'empty') deps.onApplied(result)
      }
      if (!shouldWatch()) stop()
    } finally {
      busy = false
    }
  }

  return {
    poke() {
      if (!shouldWatch()) return
      if (!timer) timer = setInterval(() => void tick(), deps.intervalMs ?? 5000)
      void tick()
    },
    stop,
  }
}
