import { extname } from 'node:path'
import type { RekordboxPlaylistTarget, TagChange } from '../shared/types'
import type { PlaceCheck, VerifyDetailKey } from '../shared/verification'
import {
  attr,
  cuePlaces,
  entryCues,
  findEntries,
  locationKey,
  type NmlEntry,
  type NmlPatch,
} from './traktorNml'
import { type ModelNode, parsePlaylists } from './traktorPlaylistModel'
import { traktorCollectionIndex } from './traktorPlaylists'
import { formatOf } from './verifyFile'

// before is the FILE of the entry the patch matched in the collection read ahead of the
// write (matchedEntryFiles), null when Traktor had no entry for the track. cues are that
// entry's cues as the same read found them (matchedEntryFacts).
export interface TraktorAddExpect {
  add: true
  to: string
  playlists: RekordboxPlaylistTarget[]
}

export interface TraktorExpect {
  patch: NmlPatch
  before: string | null
  cues?: string | null
  names?: NmlPatch['tags']
  to?: string
  playlists?: RekordboxPlaylistTarget[]
  // The playlists naming the entry in the collection read before the write
  // (playlistsNaming), each of which must name the entry it became.
  listed?: { id: string; name: string }[]
}

const check = (
  state: PlaceCheck['state'],
  detailKey: VerifyDetailKey,
  params?: Record<string, string | number | string[]>,
): PlaceCheck => ({
  place: 'traktor',
  state,
  detail: params ? { key: detailKey, params } : { key: detailKey },
})

// One read of the collection for the whole batch, after its write. One result per
// expectation, in order; null where Traktor is not listed: it had no entry for the track, or
// no rename was asked of it and the write read no cues to hold it to. bootVolume names the
// internal disk, which Traktor stores by name and a patch leaves empty.
export function checkTraktor(
  nml: string,
  list: (TraktorExpect | TraktorAddExpect)[],
  bootVolume: string,
): (PlaceCheck | null)[] {
  const at = new Map<string, number>()
  const atAnyCase = new Map<string, number>()
  const last = new Map<string, NmlEntry>()
  for (const e of findEntries(nml)) {
    const k = locationKey(e.volume, e.dir, e.file)
    at.set(k, (at.get(k) ?? 0) + 1)
    atAnyCase.set(k.toLowerCase(), (atAnyCase.get(k.toLowerCase()) ?? 0) + 1)
    last.set(k, e)
  }
  const cuesAt = (k: string) => {
    const e = last.get(k)
    return e && entryCues(nml.slice(e.start, e.end))
  }
  const blockAt = (k: string) => {
    const e = last.get(k)
    return e && nml.slice(e.start, e.end)
  }
  let naming: Map<string, Set<string>> | undefined
  const keysIn = (id: string) => {
    if (!naming) {
      const lists = new Map<string, Set<string>>()
      const walk = (node: ModelNode): void => {
        if (node.kind === 'playlist')
          lists.set(node.id, new Set(node.rows.map((r) => r.key.normalize('NFC'))))
        node.children.forEach(walk)
      }
      const model = parsePlaylists(nml)
      if (model) walk(model.root)
      naming = lists
    }
    return naming.get(id)
  }
  // The DJ's own edit in the playlists field goes with the job and may take the track out of
  // one on purpose: then the job's list rules, not the one read before the write.
  const lostList = (e: TraktorExpect) => {
    if (!e.listed?.length || e.playlists) return undefined
    const now = last.get(entryKey(e, bootVolume))
    const key = now && `${now.volume}${now.dir}${now.file}`.normalize('NFC')
    return e.listed.find((l) => !key || !keysIn(l.id)?.has(key))
  }
  return list.map((e) => {
    if ('add' in e) return inPlaylists(nml, e.to, e.playlists, bootVolume)
    const result = judge(at, atAnyCase, cuesAt, e, bootVolume)
    if (result?.state !== 'ok' && result !== null) return result
    const names = e.names ?? e.patch.tags
    const stale = staleName(blockAt(entryKey(e, bootVolume)), names)
    if (stale !== null) return check('mismatch', 'traktorNameStale', { value: stale })
    const lost = result?.state === 'ok' ? lostList(e) : undefined
    if (lost) return check('mismatch', 'traktorPlaylistMissing', { playlist: lost.name })
    if (e.to && e.playlists?.length) return inPlaylists(nml, e.to, e.playlists, bootVolume)
    return result ?? (names && e.before !== null ? sameNameOk(e) : null)
  })
}

// The written file's one entry, filed in every playlist asked for. A playlist typed in the
// picker had no id: the write made it at the top under that name.
function inPlaylists(
  nml: string,
  to: string,
  wanted: RekordboxPlaylistTarget[],
  bootVolume: string,
): PlaceCheck {
  const keys = traktorCollectionIndex(nml, bootVolume).byPath.get(to.normalize('NFC')) ?? []
  if (keys.length === 0) return check('mismatch', 'traktorMissing')
  if (keys.length > 1) return check('mismatch', 'traktorAmbiguous', { count: keys.length })
  const lists: ModelNode[] = []
  const walk = (node: ModelNode): void => {
    if (node.kind === 'playlist') lists.push(node)
    node.children.forEach(walk)
  }
  const model = parsePlaylists(nml)
  if (model) walk(model.root)
  const holds = (t: RekordboxPlaylistTarget) =>
    lists.some(
      (l) =>
        (t.id ? l.id === t.id : l.parent === model?.root && l.name === t.name.trim()) &&
        l.rows.some((r) => r.key === keys[0]),
    )
  const missing = wanted.find((t) => !holds(t))
  if (missing) return check('mismatch', 'traktorPlaylistMissing', { playlist: missing.name })
  return check('ok', 'traktorOk', {
    format: formatOf(extname(to)),
    ...(wanted.length > 0 ? { playlists: wanted.map((t) => t.name) } : {}),
  })
}

const NAME_SPOTS: Record<'title' | 'artist' | 'album' | 'genre', [RegExp, string]> = {
  title: [/<ENTRY\b[^>]*>/, 'TITLE'],
  artist: [/<ENTRY\b[^>]*>/, 'ARTIST'],
  album: [/<ALBUM\b[^>]*>/, 'TITLE'],
  genre: [/<INFO\b[^>]*>/, 'GENRE'],
}

function entryKey(e: TraktorExpect, bootVolume: string): string {
  const { patch, before } = e
  if (patch.relocates) return relocatedKey(patch, bootVolume)
  return locationKey(patch.volume || bootVolume, patch.dir, patch.newFile ?? before ?? patch.file)
}

// Where a replace moved the entry: the file that took the replaced one's place, whose
// volume may be empty for the boot disk.
function relocatedKey(patch: NmlPatch, bootVolume: string): string {
  return locationKey(
    patch.outputVolume || bootVolume,
    patch.outputDir ?? '',
    patch.outputFile ?? '',
  )
}

function staleName(block: string | undefined, tags: NmlPatch['tags']): string | null {
  if (!block || !tags) return null
  for (const [field, change] of Object.entries(tags) as [keyof typeof NAME_SPOTS, TagChange][]) {
    if (!change || change.from === change.to) continue
    const [spot, name] = NAME_SPOTS[field]
    const tag = block.match(spot)?.[0]
    if (!tag) continue
    const now = attr(tag, name).normalize('NFC')
    if (now === change.from.normalize('NFC') && now !== change.to.normalize('NFC')) return now
  }
  return null
}

function sameNameOk(e: TraktorExpect): PlaceCheck {
  return check('ok', 'traktorOk', { format: formatOf(extname(e.before ?? e.patch.file)) })
}

function judge(
  at: Map<string, number>,
  atAnyCase: Map<string, number>,
  cuesAt: (key: string) => string | undefined,
  e: TraktorExpect,
  bootVolume: string,
): PlaceCheck | null {
  const { patch, before } = e
  if (before === null) return null
  const volume = patch.volume || bootVolume
  // A replace moves the entry whole onto the output, so it is looked for there. Still on
  // the replaced file means the move did not happen and the old file must be kept.
  if (patch.relocates) {
    const oldKey = locationKey(volume, patch.dir, before).toLowerCase()
    const newKey = relocatedKey(patch, bootVolume)
    const old = atAnyCase.get(oldKey) ?? 0
    const on = at.get(newKey) ?? 0
    const format = formatOf(extname(patch.outputFile ?? ''))
    if (old > 0 && oldKey !== newKey.toLowerCase()) {
      return check('mismatch', 'traktorStillOld', { format: formatOf(extname(before)) })
    }
    if (on > 1) return check('mismatch', 'traktorAmbiguous', { count: on })
    if (on === 0) return check('mismatch', 'traktorMissing')
    // With a cueShift (a later phase) the cues moved on purpose, so their places are not
    // compared here.
    const now = cuesAt(newKey)
    if (!patch.cueShift && e.cues != null && now !== undefined && !cuesHeld(e.cues, now)) {
      return check('mismatch', 'traktorCuesChanged')
    }
    return check('ok', 'traktorOk', { format })
  }
  // The output went to another folder (Music's own included, see redirectNmlPatch) and the
  // entry stays on the source, whose audio did not change: the write was to leave its cues
  // exactly as they were. A conversion in place under the same name rewrote the source
  // itself, cues included, so there is nothing to hold.
  if (!patch.newFile) {
    if (e.cues == null || !patch.outputDir || !patch.outputFile) return null
    const output = locationKey(patch.outputVolume || bootVolume, patch.outputDir, patch.outputFile)
    if (output === locationKey(volume, patch.dir, patch.file)) return null
    const source = locationKey(volume, patch.dir, before)
    const count = at.get(source) ?? 0
    if (count > 1) return check('mismatch', 'traktorAmbiguous', { count })
    const now = cuesAt(source)
    if (now === undefined) return check('mismatch', 'traktorMissing')
    if (!cuesHeld(e.cues, now)) return check('mismatch', 'traktorCuesChanged')
    return check('ok', 'traktorOk', { format: formatOf(extname(before)) })
  }
  // The old name in any casing: on a case-insensitive volume an entry spelled Title.AIFF is
  // still on the replaced file.
  const oldKey = locationKey(volume, patch.dir, before).toLowerCase()
  const old = atAnyCase.get(oldKey) ?? 0
  const stillOld = check('mismatch', 'traktorStillOld', { format: formatOf(extname(before)) })
  const newKey = locationKey(volume, patch.dir, patch.newFile)
  const on = at.get(newKey) ?? 0
  if (on > 1) return check('mismatch', 'traktorAmbiguous', { count: on })
  // A rename that only recomposed or recased the name leaves one entry that is both the old
  // name and the new one.
  if (old > 0 && oldKey !== newKey.toLowerCase()) return stillOld
  if (on === 1) return check('ok', 'traktorOk', { format: formatOf(extname(patch.newFile)) })
  return check('mismatch', 'traktorMissing')
}

// Every cue the entry had before the write is still where it was. A cue added since, a grid
// Traktor analysed or one the DJ set before a retry, is not the write's doing.
function cuesHeld(before: string, now: string): boolean {
  const left = cuePlaces(now)
  return cuePlaces(before).every((cue) => {
    const at = left.indexOf(cue)
    if (at !== -1) left.splice(at, 1)
    return at !== -1
  })
}
