import { access, stat } from 'node:fs/promises'
import log from 'electron-log/main'
import type { MetaRead, Settings } from '../shared/types'
import {
  type Rewritten,
  rewriteTagFields,
  type TmpTracking,
  tagRewriteBusy,
} from './musicFieldWrite'
import {
  type GroupingFillDeps,
  groupingFillEnabled,
  groupingFillWritable,
  type MusicTrackGrouping,
} from './musicGroupingFill'
import { runInWorker } from './worker'

export interface GroupingFillEnv {
  platform: NodeJS.Platform
  settings: () => Pick<Settings, 'hiddenSources' | 'addToAppleMusic'>
  musicRunning: () => Promise<boolean>
  // The one read of Music's library at a time, which the DJ's playlist reads also wait on.
  musicReads: { run: <T>(task: () => Promise<T>, priority: 'low') => Promise<T> }
  readRows: () => Promise<MusicTrackGrouping[]>
  locateTracks: (tracks: MusicTrackGrouping[]) => Promise<Map<string, string>>
  locationNow: (persistentId: string) => Promise<string | null>
  // A deck or an audition holds the file, a stream or decode has it open, or a conversion is on it.
  held: (path: string) => boolean
  // Resolves once no other write of Surco's is landing on the file.
  writing: (path: string) => Promise<void>
  readMeta: (path: string) => Promise<MetaRead>
  // The file's date from the disk now, told to every view showing the file when it changed.
  fresh: (path: string) => Promise<number>
  carry: (path: string, from: number, to: number) => Promise<void>
  forget: (paths: string[]) => void
  syncSmartLists: (only: undefined, paths: string[]) => void
  idle: () => Promise<void>
  reachable: (volume: string) => Promise<boolean>
  // Where the tracks already looked at are kept between sessions.
  looked: { read: () => string | null; write: (text: string) => void }
  tmp?: TmpTracking
  followLibrarySize?: Rewritten
}

export function groupingFillDeps(env: GroupingFillEnv): GroupingFillDeps {
  return {
    enabled: () => groupingFillEnabled(env.platform, env.settings()),
    musicRunning: env.musicRunning,
    readMusic: () => env.musicReads.run(env.readRows, 'low'),
    locate: (tracks) => env.musicReads.run(() => env.locateTracks(tracks), 'low'),
    // Another rewrite would only queue it behind a write the DJ asked for: it waits a round.
    busy: (path) => env.held(path) || tagRewriteBusy(path),
    writable: groupingFillWritable,
    // The file as it is now, not the date remembered from an earlier session: readMeta's cache
    // is keyed by that date, and a stale one would answer with the tags read back then.
    readGrouping: async (path) => {
      try {
        await env.fresh(path)
      } catch {
        return null
      }
      const meta = await env.readMeta(path)
      return meta.failed || meta.missing ? null : (meta.tags.grouping ?? '')
    },
    // As a comment count written into a file: the analyses move to the new date, since the
    // audio is the same, and only then is the change told, so no view reads it before.
    write: async (path, grouping) => {
      await env.writing(path)
      const from = (await stat(path)).mtimeMs
      // Checked again after the last wait: a deck may have loaded the file meanwhile.
      if (env.held(path) || tagRewriteBusy(path)) return 'busy'
      const { outcomes } = await rewriteTagFields(
        path,
        [{ field: 'grouping', from: '', to: grouping }],
        env.tmp,
        env.followLibrarySize,
        'setTagFields',
        false,
      )
      if (outcomes[0] !== 'written') return 'unchanged'
      const [landed] = await runInWorker<boolean[]>({
        type: 'tagFieldsHeld',
        file: path,
        changes: [{ field: 'grouping', from: '', to: grouping }],
      })
      if (!landed) throw new Error(`the grouping did not reach ${path}`)
      await env.carry(path, from, (await stat(path)).mtimeMs)
      await env.fresh(path)
      return 'written'
    },
    forget: env.forget,
    sync: (paths) => env.syncSmartLists(undefined, paths),
    idle: env.idle,
    reachable: env.reachable,
    stillAt: async (persistentId, path) => {
      const now = await env.musicReads.run(() => env.locationNow(persistentId), 'low')
      return now !== null && now.normalize('NFC') === path.normalize('NFC')
    },
    recall: () => {
      try {
        return env.looked.read()
      } catch {
        return null
      }
    },
    remember: env.looked.write,
    log,
  }
}

// Each round starts everyMs after the previous one ended, so a slow one on a NAS never
// overlaps the next. Returns the stop.
export function scheduleGroupingFill(
  round: () => Promise<string[]>,
  firstMs: number,
  everyMs: number,
): () => void {
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const next = (ms: number): void => {
    if (stopped) return
    timer = setTimeout(() => {
      round()
        .then((written) => {
          if (written.length > 0)
            log.info(`grouping from Music written into ${written.length} files`)
        })
        .catch((err) => log.warn(`grouping from Music not written: ${String(err)}`))
        .finally(() => next(everyMs))
    }, ms)
    timer.unref?.()
  }
  next(firstMs)
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}

// A share asleep can hold a check for the SMB timeout, tens of seconds; one that has not
// answered within the wait counts as gone for the round.
export function volumeAnswers(
  volume: string,
  waitMs = 2000,
  check: (path: string) => Promise<unknown> = access,
): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), waitMs)
    check(volume)
      .then(
        () => resolve(true),
        () => resolve(false),
      )
      .finally(() => clearTimeout(timer))
  })
}
