import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { basename } from 'node:path'
import log from 'electron-log/main'
import { freePlaylistIds, trackMade } from './queueMade'
import type { FlushResult } from './libraryRepointFlush'
import { REPOINT_PLAYLISTS, type RekordboxRepoint } from './rekordboxBatch'
import { type ContentProbe, readContentFacts } from './rekordboxContentAdd'
import { type FindOptions, openRekordboxDb } from './rekordboxDb'
import { nodeTimestamp, playlistXmlPath, xmlNodeIds } from './rekordboxMasterXml'
import { resolveTracks, trackPlaylists } from './rekordboxPlaylistEdit'
import type { TrackMade, TrackOp } from './rekordboxQueueOps'

function labelOf(r: RekordboxRepoint): string {
  const artist = r.meta?.artist.trim()
  const title = r.meta?.title.trim()
  return artist && title ? `${artist} - ${title}` : basename(r.to)
}

export async function trackOpsFromRun(
  collectionPath: string,
  repoints: RekordboxRepoint[],
  opts: {
    repointing: boolean
    probe: ContentProbe
    find: FindOptions
    newId?: () => string
    addNew?: boolean
    reserved?: () => string[]
  },
): Promise<TrackOp[]> {
  const wanted = repoints.filter((r) => r.playlists || (opts.addNew && r.meta))
  if (wanted.length === 0 || !collectionPath) return []
  const db = openRekordboxDb(collectionPath, { readonly: true })
  if (!db) return []
  const xmlPath = playlistXmlPath(collectionPath)
  const xml = existsSync(xmlPath) ? readFileSync(xmlPath, 'utf8') : null
  const read: {
    r: RekordboxRepoint
    contentId?: string
    known: string[]
    stamps: Record<string, number>
    made: TrackMade
  }[] = []
  const avoid = opts.reserved?.() ?? []
  const xmlIds = xml === null ? new Set<string>() : xmlNodeIds(xml)
  try {
    for (const r of wanted) {
      const paths = opts.repointing && r.from !== r.to ? [r.to, r.from] : [r.to]
      const contentId = resolveTracks(db, [{ paths }], { ...opts.find, quiet: true }).contentIds[0]
      if (!r.playlists && contentId) continue
      const known = r.playlistsBase ?? (contentId ? trackPlaylists(db, contentId) : [])
      const stamps: Record<string, number> = {}
      const touched = new Set([
        ...known,
        ...(r.playlists ?? []).flatMap((t) => (t.id ? [t.id] : [])),
      ])
      for (const pid of touched) {
        const stamp = xml === null ? null : nodeTimestamp(xml, pid)
        if (stamp !== null) stamps[pid] = stamp
      }
      const targets = r.playlists ?? []
      const fresh = freePlaylistIds(db, xmlIds, targets.filter((t) => !t.id).length, avoid)
      avoid.push(...fresh)
      const made = trackMade(targets, { playlist: () => fresh.shift() as string, link: randomUUID })
      read.push({ r, contentId, known, stamps, made })
    }
  } finally {
    db.close()
  }
  const newId = opts.newId ?? randomUUID
  const ops: TrackOp[] = []
  for (const { r, contentId, known, stamps, made } of read) {
    const facts = r.meta ? await readContentFacts(r.to, r.meta, opts.probe).catch(() => null) : null
    ops.push({
      id: newId(),
      kind: 'track',
      path: r.to,
      label: labelOf(r),
      ...(contentId ? { contentId } : {}),
      facts,
      wanted: r.playlists ?? [],
      known,
      stamps,
      ...(r.playlists ? {} : { add: true as const }),
      made,
    })
  }
  return ops
}

export function libraryTrackOps(
  repoints: RekordboxRepoint[],
  library: 'traktor' | 'engine' | 'serato' | 'virtualdj',
  newId: () => string = randomUUID,
  addNew = false,
  known?: (path: string, from?: string, replaced?: boolean) => boolean,
): TrackOp[] {
  return repoints.flatMap((r) => {
    const choice = REPOINT_PLAYLISTS[library](r)
    const adding = !choice && addNew && !!r.meta
    if (!choice && !adding) return []
    if (adding && known?.(r.to, r.from, r.replaced)) return []
    return [
      {
        id: newId(),
        kind: 'track',
        path: r.to,
        ...(r.from !== r.to ? { from: r.from } : {}),
        label: labelOf(r),
        facts: null,
        ...(r.meta ? { meta: r.meta } : {}),
        wanted: choice?.wanted ?? [],
        known: choice?.base ?? [],
        stamps: {},
        ...(adding ? { add: true as const } : {}),
      },
    ]
  })
}

export interface RunQueueDeps {
  collectionPath: string
  held?: boolean
  // The collection is on a drive that is not mounted now, so its repoints wait for it.
  unplugged?: boolean
  flushRepoints: (repoints: RekordboxRepoint[]) => Promise<FlushResult>
  readOps: (repoints: RekordboxRepoint[]) => Promise<TrackOp[]>
  enqueue: (ops: TrackOp[], repoints: RekordboxRepoint[]) => void
  apply: () => void
}

export async function queueConversionRun(
  repoints: RekordboxRepoint[],
  deps: RunQueueDeps,
): Promise<void> {
  const result = await deps.flushRepoints(repoints)
  const waiting =
    result.blocked === 'rekordbox-running' ||
    deps.held ||
    (result.blocked === 'collection-missing' && deps.unplugged)
      ? repoints
      : []
  const ops = deps.collectionPath
    ? await deps.readOps(repoints).catch((e) => {
        log.error('rekordbox queue: reading the run playlists failed', e)
        return []
      })
    : []
  if (ops.length === 0 && waiting.length === 0) return
  deps.enqueue(ops, waiting)
  deps.apply()
}
