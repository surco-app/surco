import { readFile } from 'node:fs/promises'
import log from 'electron-log/main'
import { HOT_KINDS, validWantedSet, type WantedCue } from '../shared/cueRules'
import { type EditableGrid, GRID_BPM_MAX, GRID_BPM_MIN } from '../shared/gridEdit'
import { TRAKTOR_HOT_OFFSET, traktorKey } from '../shared/traktorContent'
import type { RekordboxEditRefusal, RekordboxQueueNotice } from '../shared/types'
import type {
  AnalysisOp,
  BatchResult,
  CommentOp,
  CuesOp,
  MatchOp,
  OpOutcome,
  QueueOp,
  TagsOp,
} from './rekordboxQueueOps'
import type { SessionBackup } from './rekordboxSessionBackup'
import {
  traktorCueElements,
  traktorCueRows,
  traktorCuesIntact,
  traktorTrackCuesOf,
} from './traktorCues'
import { attr, escapeAttr, findEntries, withAttr } from './traktorNml'
import { bootVolumeName, markNewerThanCollection, writeCollection } from './traktorNmlLibrary'
import { applyTraktorEdits } from './traktorPlaylistEdit'

const NO_BUTTON = HOT_KINDS[HOT_KINDS.length - 1]

export interface TraktorCuesWriteDeps {
  ensureClosed: () => Promise<boolean>
  session: SessionBackup
  write?: typeof writeCollection
  bootVolume?: string
  now?: () => Date
  stillQueued?: (id: string) => boolean
}

function buttonOf(kind: number): number {
  return kind === 0 ? -1 : HOT_KINDS.indexOf(kind) + TRAKTOR_HOT_OFFSET
}

// A cue the DJ named keeps its name when Surco moves it: "n.n." is only Traktor's own name
// for a cue nobody named.
function newCue(w: WantedCue, name = 'n.n.'): string {
  return `<CUE_V2 NAME="${name}" DISPL_ORDER="0" TYPE="0" START="${w.ms.toFixed(6)}" LEN="0.000000" REPEATS="-1" HOTCUE="${buttonOf(w.kind)}"></CUE_V2>`
}

// Rewrites only the cues Surco edits. The grid marker, button 1 and anything kept as it
// was are copied verbatim; a cue Surco adds or moves is a plain Traktor cue (TYPE 0),
// the one type the DJ asked Surco to write. Cue H has no Traktor button and is left out.
export function withTraktorCues(block: string, wanted: WantedCue[]): string {
  const rows = traktorCueRows(block)
  const editable = new Set(rows.map((r) => r.start))
  const elements = traktorCueElements(block)
  const kept = elements.filter((el) => !editable.has(el.start)).map((el) => el.element)
  let changed = false
  const cues = wanted
    .filter((w) => w.kind !== NO_BUTTON && w.kind !== 0)
    .map((w) => {
      const was = rows.find((r) => r.id === w.id)
      if (!was || was.ms !== w.ms) {
        changed = true
        const name = was && attr(was.element, 'NAME')
        return name ? newCue(w, escapeAttr(name)) : newCue(w)
      }
      if (was.kind === w.kind) return was.element
      changed = true
      return withAttr(was.element, 'HOTCUE', String(buttonOf(w.kind)))
    })
  if (!changed && cues.length === rows.length) return block
  const all = [...kept, ...cues]
  const eol = block.includes('\r\n') ? '\r\n' : '\n'
  if (elements.length === 0) {
    const close = block.lastIndexOf('</ENTRY>')
    return `${block.slice(0, close)}${all.map((el) => `${el}${eol}`).join('')}${block.slice(close)}`
  }
  const first = elements[0]
  const last = elements[elements.length - 1]
  const separator = elements[1] ? block.slice(first.end, elements[1].start) : eol
  return `${block.slice(0, first.start)}${all.join(separator)}${block.slice(last.end)}`
}

const TRAKTOR_GRID_FILE = /\.(wav|aif|aiff|flac|mp3)$/i
const GRID_MARKER_RE = /<CUE_V2\b[^>]*\bTYPE="4"[^>]*>[\s\S]*?<\/CUE_V2>/
const TEMPO_RE = /<TEMPO\b[^>]*>/

const pad = (n: number): string => String(n).padStart(2, '0')

function lockStamp(at: Date): string {
  const day = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
  return `${day}T${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}`
}

function withGridLock(block: string, at: Date): string {
  const open = block.match(/<ENTRY\b[^>]*>/)?.[0] ?? ''
  const bare = open.replace(/ LOCK(_MODIFICATION_TIME)?="[^"]*"/g, '')
  const lock = ` LOCK="1" LOCK_MODIFICATION_TIME="${lockStamp(at)}"`
  const after =
    bare.match(/<ENTRY\b(?: MODIFIED_DATE="[^"]*")?(?: MODIFIED_TIME="[^"]*")?/)?.[0] ?? '<ENTRY'
  return block.replace(open, () => `${after}${lock}${bare.slice(after.length)}`)
}

export function withTraktorGrid(block: string, grid: EditableGrid, at: Date): string {
  const bar = (4 * 60000) / grid.bpm
  const start = (((grid.anchorMs % bar) + bar) % bar).toFixed(6)
  const bpm = grid.bpm.toFixed(6)
  const eol = block.includes('\r\n') ? '\r\n' : '\n'
  const locked = withGridLock(block, at)
  const marker = locked.match(GRID_MARKER_RE)?.[0]
  let out = marker
    ? locked.replace(marker, () => {
        const open = marker.match(/<CUE_V2\b[^>]*>/)?.[0] ?? ''
        return marker
          .replace(open, withAttr(open, 'START', start))
          .replace(/<GRID\b[^>]*>/, (tag) => withAttr(tag, 'BPM', bpm))
      })
    : locked.replace(
        /(<CUE_V2\b|<\/ENTRY>)/,
        (at) =>
          `<CUE_V2 NAME="AutoGrid" DISPL_ORDER="0" TYPE="4" START="${start}" LEN="0.000000" REPEATS="-1" HOTCUE="-1"><GRID BPM="${bpm}"></GRID>${eol}</CUE_V2>${eol}${at}`,
      )
  const tempo = out.match(TEMPO_RE)?.[0]
  out = tempo
    ? out.replace(tempo, withAttr(tempo, 'BPM', bpm))
    : out.replace(
        /<\/INFO>/,
        (info) => `${info}${eol}<TEMPO BPM="${bpm}" BPM_QUALITY="100.000000"></TEMPO>`,
      )
  return out
}

const saneGrid = (grid: EditableGrid): boolean =>
  !grid.zones &&
  Number.isFinite(grid.bpm) &&
  grid.bpm >= GRID_BPM_MIN &&
  grid.bpm <= GRID_BPM_MAX &&
  Number.isFinite(grid.anchorMs)

// withTraktorGrid rewrites a single marker: over several it would move the first and leave
// the DJ's later ones setting the tempo from where they sit.
const gridMarkerCount = (block: string): number =>
  traktorCueElements(block).filter((el) => attr(el.element, 'TYPE') === '4').length

function refusalOf(reason: string): RekordboxEditRefusal {
  if (reason === 'traktor-running') return 'rekordbox-running'
  if (reason === 'backup-failed' || reason === 'unreadable') return reason
  return 'write-failed'
}

// Everything the batch would write, worked out on one reading of the collection.
function planBatch(
  text: string,
  ops: QueueOp[],
  bootVolume: string,
  now: Date,
): { nml: string; outcomes: OpOutcome[]; added: string[]; warnings: string[] } {
  const edits = applyTraktorEdits(
    text,
    ops.filter(
      (op): op is Exclude<QueueOp, CuesOp | TagsOp | MatchOp | CommentOp | AnalysisOp> =>
        op.kind !== 'cues' &&
        op.kind !== 'tags' &&
        op.kind !== 'match' &&
        op.kind !== 'comment' &&
        op.kind !== 'analysis',
    ),
    bootVolume,
  )
  const blocks = new Map<string, { start: number; end: number; block: string }>()
  for (const e of findEntries(edits.nml)) {
    const key = `${e.volume}${e.dir}${e.file}`
    if (!blocks.has(key))
      blocks.set(key, { start: e.start, end: e.end, block: edits.nml.slice(e.start, e.end) })
  }
  const rewritten = new Set<string>()
  const outcomes: OpOutcome[] = ops.map((op) => {
    const edited = edits.outcomes.get(op.id)
    if (edited) return edited
    const refused = (code: 'cues-changed' | 'cues-invalid'): OpOutcome => ({
      id: op.id,
      applied: false,
      notices: [{ code, track: op.kind === 'edit' ? '' : op.label }],
    })
    if (op.kind !== 'cues') return refused('cues-invalid')
    const key = traktorKey(op.contentId)
    const entry = key === null ? undefined : blocks.get(key)
    const read = entry && traktorTrackCuesOf(entry.block, op.contentId)
    if (!entry || !read || read.fingerprint !== op.fingerprint) return refused('cues-changed')
    if (!traktorCuesIntact(entry.block)) {
      log.warn(`Traktor cues: an unreadable CUE_V2 in ${op.contentId}, left as it was`)
      return refused('cues-invalid')
    }
    if (op.wanted === undefined) return refused('cues-invalid')
    const valid = validWantedSet(op.wanted, read.cues)
    if (!valid.ok) {
      log.warn(`Traktor cues: refused the queued set for ${op.contentId} (${valid.reason})`)
      return refused('cues-invalid')
    }
    const notices: RekordboxQueueNotice[] = op.wanted.some((w) => w.kind === NO_BUTTON)
      ? [{ code: 'cues-slot-dropped', track: op.label }]
      : []
    if (
      op.grid &&
      (!saneGrid(op.grid) || !TRAKTOR_GRID_FILE.test(op.path) || gridMarkerCount(entry.block) > 1)
    )
      return refused('cues-invalid')
    if (op.grid && read.gridFingerprint !== op.gridFingerprint) return refused('cues-changed')
    const cued = withTraktorCues(entry.block, op.wanted)
    const next = op.grid ? withTraktorGrid(cued, op.grid, now) : cued
    if (next !== entry.block && key !== null) {
      entry.block = next
      rewritten.add(key)
    }
    return { id: op.id, applied: true, notices }
  })
  const { added, warnings } = edits
  if (rewritten.size === 0) return { nml: edits.nml, outcomes, added, warnings }
  const parts: string[] = []
  let from = 0
  for (const entry of [...rewritten]
    .map((key) => blocks.get(key))
    .filter((entry) => entry !== undefined)
    .sort((a, b) => a.start - b.start)) {
    parts.push(edits.nml.slice(from, entry.start), entry.block)
    from = entry.end
  }
  parts.push(edits.nml.slice(from))
  return { nml: parts.join(''), outcomes, added, warnings }
}

// Playlist edits and cue saves queued while Traktor was open go out together, in one
// write: the edits first, since they rewrite only <PLAYLISTS>, which sits after every
// ENTRY the cue saves then locate afresh.
export async function applyTraktorBatch(
  nmlPath: string,
  ops: QueueOp[],
  deps: TraktorCuesWriteDeps,
): Promise<BatchResult> {
  if (!nmlPath) return { ok: false, reason: 'unreadable' }
  const read = async (): Promise<string | null> =>
    readFile(nmlPath, 'utf8').catch((e) => {
      log.warn(`Traktor cues: cannot read ${nmlPath}: ${(e as Error).message}`)
      return null
    })
  const bootVolume = deps.bootVolume ?? bootVolumeName()
  const original = await read()
  if (original === null) return { ok: false, reason: 'unreadable' }
  const now = deps.now?.() ?? new Date()
  // An op taken out of the queue after the queue handed it over (an undo) is left out, both
  // before asking Traktor to close and again once it has.
  const plan = (nml: string): ReturnType<typeof planBatch> => {
    const kept = ops.filter((op) => !deps.stillQueued || deps.stillQueued(op.id))
    const planned = planBatch(nml, kept, bootVolume, now)
    const keptIds = new Set(kept.map((op) => op.id))
    const cancelled = ops
      .filter((op) => !keptIds.has(op.id))
      .map((op): OpOutcome => ({ id: op.id, applied: false, reason: 'cancelled', notices: [] }))
    return { ...planned, outcomes: [...planned.outcomes, ...cancelled] }
  }
  const first = plan(original)
  if (first.nml === original) return { ok: true, wrote: false, outcomes: first.outcomes }
  // Closing Traktor makes it save the collection on its way out, so what was read above
  // is out of date the moment it quits: the batch is worked out again on what it saved,
  // which is also what catches a set the DJ changed in Traktor meanwhile.
  if (!(await deps.ensureClosed())) return { ok: false, reason: 'cancelled' }
  const fresh = await read()
  if (fresh === null) return { ok: false, reason: 'unreadable' }
  const { nml, outcomes, added, warnings } = plan(fresh)
  if (nml === fresh) return { ok: true, wrote: false, outcomes }
  const failure = await (deps.write ?? writeCollection)(nmlPath, nml, deps.session)
  if (failure) return { ok: false, reason: refusalOf(failure) }
  for (const warning of warnings) log.warn(warning)
  await markNewerThanCollection(nmlPath, added)
  return { ok: true, wrote: true, outcomes }
}
