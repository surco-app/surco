import { copyFileSync, existsSync, mkdirSync, realpathSync, renameSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { vi } from 'vitest'
import { engineDbPath } from '../../main/enginePlaylistsFixture'
import { isEngineDjRunning } from '../../main/engineProcess'
import { isRekordboxRunning } from '../../main/rekordboxProcess'
import { getSettings } from '../../main/settings'
import { isTraktorRunning } from '../../main/traktorProcess'
import { isVirtualdjRunning } from '../../main/virtualdjProcess'
import type { BatchOutcome } from '../../renderer/src/lib/batch'
import { fromDestination } from '../../renderer/src/lib/destination'
import { supersededFile } from '../../renderer/src/lib/supersededFile'
import type { OutputFormat, Settings } from '../../shared/types'
import { osTrash } from '../electronFake'
import { music } from '../fakeMusic'
import { scenarioDir } from '../fixtures'
import { type ConflictChoice, openSurco, type Sabotage, type Scenario } from '../harness'
import { type Cell, type CellGroup, cellSettings, type Origin, type SabotageId } from './cells'
import {
  buildLibraries,
  type LibrarySet,
  type SeededTrack,
  syncedPrograms,
  virtualdjDatabaseOf,
} from './libraries'
import {
  type Broken,
  type Expected,
  fileInvariants,
  libraryInvariants,
  looseSourceBroken,
  markerLagMs,
  originalBroken,
  pointingAt,
  rekordboxTimelineMs,
  traktorTimelineMs,
} from './oracle'
import type { CellOutcome } from './report'
import { SABOTAGES } from './sabotage'
import { makeSource, type SourceTrack, type TrickyTags } from './sources'

const EXTENSION: Record<OutputFormat, string> = {
  aiff: '.aiff',
  wav: '.wav',
  flac: '.flac',
  alac: '.m4a',
  mp3: '.mp3',
}
const SAME_FORMAT: Record<OutputFormat, string[]> = {
  aiff: ['.aif', '.aiff'],
  wav: ['.wav'],
  flac: ['.flac'],
  alac: ['.m4a'],
  mp3: ['.mp3'],
}
const LOSSLESS = new Set<Origin>([
  'wav16',
  'wav24',
  'wav32f',
  'wav16in24',
  'wav96up',
  'aif',
  'aiff',
  'flac',
  'alac',
])
const OCCUPIER: Record<OutputFormat, Origin> = {
  aiff: 'aiff',
  wav: 'wav16',
  flac: 'flac',
  alac: 'alac',
  mp3: 'mp3n',
}

const LIBRARY_EXTRA: Record<string, { nfdRow?: boolean; twinRows?: boolean }> = {
  K07: { nfdRow: true },
  K08: { twinRows: true },
}
const NAME_TAKEN = new Set(['K12'])
const TRIM_LEAD_SEC = 2

const toMusic = (cell: Cell): boolean =>
  cell.dest === 'appleMusic' || cell.dest === 'appleMusicCopy'

function destinationSettings(cell: Cell): Partial<Settings> {
  if (cell.dest === 'appleMusicCopy')
    return { ...fromDestination('appleMusic'), keepOutputCopy: true }
  return fromDestination(cell.dest)
}

const sameFormat = (cell: Cell, source: string): boolean =>
  SAME_FORMAT[cell.target].includes(extname(source).toLowerCase())

// Every cell's track is listed in the seeded libraries, so it is a library track converted
// with Replace in library: in its own format it is updated where it is, in another it is
// written in its own folder and the old file retired, ALAC too. A conversion sent to Music lands where Music
// files it, as before. A loose cell's track is in no library, so it goes to its destination.
const inPlace = (cell: Cell, source: string): boolean =>
  !cell.loose && (sameFormat(cell, source) || !toMusic(cell))

function writtenPath(cell: Cell, source: string, outputDir: string): string {
  const ext = EXTENSION[cell.target]
  const stem =
    cell.edit?.rename && !cell.edit.keptBy ? cell.edit.rename : basename(source, extname(source))
  if (cell.dest === 'beside') {
    const beside = join(dirname(source), `${stem}${ext}`)
    return existsSync(beside) ? join(dirname(source), `${stem} (2)${ext}`) : beside
  }
  return join(inPlace(cell, source) ? dirname(source) : outputDir, `${stem}${ext}`)
}

const spelled = (path: string): string => {
  try {
    return join(realpathSync(dirname(path)), basename(path)).normalize('NFC')
  } catch {
    return path.normalize('NFC')
  }
}

function musicPlays(set: LibrarySet, t: SeededTrack): string | null | undefined {
  const stem = basename(t.path, extname(t.path)).normalize('NFC')
  const seeded = new Set([...set.tracks, set.bystander].map((x) => x.musicPid))
  const named = (location: string | null) =>
    !!location &&
    spelled(location) !== spelled(t.path) &&
    basename(location).normalize('NFC').startsWith(stem)
  const added = music.state.entries.find((e) => !seeded.has(e.persistentId) && named(e.location))
  const kept = t.musicPid ? music.entry(t.musicPid) : undefined
  return (added ?? (kept && named(kept.location) ? kept : undefined))?.location
}

// A rename the programs cannot follow leaves the file under its own name, alone in its folder,
// and the DJ told which programs held it. Every notice of the run counts: a layer R group holds
// one track, and the label the notice names is the one the retitle then replaces.
function nameKeptInvariants(
  cell: Cell,
  source: string,
  held: { name: string; programs: string[] }[],
): Broken[] {
  const renamed = refusedPath(cell, source)
  const keptBy = cell.edit?.keptBy
  if (!renamed || !keptBy) return []
  const found: Broken[] = []
  if (existsSync(renamed))
    found.push({
      invariant: 'unique',
      detail: `únicos: renombrado a '${basename(renamed)}' aunque ${keptBy.join(', ')} no pueden seguirlo`,
    })
  const told = [...new Set(held.flatMap((h) => h.programs))]
  if ([...told].sort().join(', ') !== [...keptBy].sort().join(', '))
    found.push({
      invariant: 'names',
      detail: `nombres: el aviso nombra '${told.join(', ')}', se esperaba '${keptBy.join(', ')}'`,
    })
  return found
}

const judgedAs = (cell: Cell): Cell =>
  cell.settings?.keepMp3Sources && cell.origin.startsWith('mp3') ? { ...cell, target: 'mp3' } : cell

// `refused` is the name a cell expects the app to refuse: renamed anyway, the row follows that
// file, and the cell is still judged rather than lost.
function rowName(surco: Scenario, source: string, written: string, refused?: string): string {
  const row = surco
    .tracks()
    .find((t) =>
      [source, written, refused].some((path) => path && spelled(t.inputPath) === spelled(path)),
    )
  return basename(row?.inputPath ?? source)
}

const refusedPath = (cell: Cell, source: string): string | undefined =>
  cell.edit?.rename && cell.edit.keptBy
    ? join(dirname(source), `${cell.edit.rename}${extname(source)}`)
    : undefined

function unreadableOnce(set: LibrarySet, cell: Cell): { sabotage: Sabotage; restore: () => void } {
  const programs = syncedPrograms(cell.programs)
  const files = programs.map((program) => {
    if (program === 'rekordbox') return set.rekordboxDb
    if (program === 'engine') return set.engineDir && engineDbPath(set.engineDir)
    if (program === 'traktor') return set.traktorNml
    if (program === 'virtualdj') return set.virtualdjDir && virtualdjDatabaseOf(set.virtualdjDir)
    if (program === 'music') return undefined
    throw new Error(`scenario: a first ${program} read that fails is not modelled`)
  })
  const away = (file: string) => `${file}.lejos`
  let moved = false
  // Music has no file to take away: its first read fails the way a busy Music answers, timing
  // out (-1712), and it answers again once the run restores it, before Retry.
  let silenced = false
  return {
    sabotage: {
      beforeLibraryCheck: () => {
        if (moved) return
        moved = true
        for (const file of files) if (file) renameSync(file, away(file))
      },
      ...(programs.includes('music') && {
        beforeMusicCheck: () => {
          if (silenced) return
          silenced = true
          music.state.unresponsive = true
        },
      }),
    },
    restore: () => {
      music.state.unresponsive = false
      for (const file of files) if (file && existsSync(away(file))) renameSync(away(file), file)
    },
  }
}

type MakeSabotage = (typeof SABOTAGES)[SabotageId]

export interface RunHooks {
  afterSettled?: (set: LibrarySet, written: string[]) => void
  realMusic?: boolean
  prefix?: string
  tags?: Partial<TrickyTags>
  prepared?: (set: LibrarySet) => Promise<void>
  sabotages?: Partial<Record<SabotageId, MakeSabotage>>
  beforeJudge?: (set: LibrarySet) => Promise<void>
  lagMs?: (witness: string, output: string) => number
}

export interface GroupFixture {
  root: string
  sources: SourceTrack[]
  witnesses: SourceTrack[]
  set: LibrarySet
}

function sabotageOf(id: SabotageId, hooks: RunHooks): MakeSabotage {
  const make = hooks.sabotages?.[id] ?? SABOTAGES[id]
  if (!make) throw new Error(`scenario: no sabotage ${id}`)
  return make
}

function programsOpen(open: boolean): void {
  vi.mocked(isRekordboxRunning).mockResolvedValue(open)
  vi.mocked(isEngineDjRunning).mockResolvedValue(open)
  vi.mocked(isTraktorRunning).mockResolvedValue(open)
  vi.mocked(isVirtualdjRunning).mockResolvedValue(open)
}

export function witnessesOf(root: string, sources: SourceTrack[]): SourceTrack[] {
  return sources.map((s) => {
    const witness = join(root, 'Testigo', basename(s.path))
    mkdirSync(dirname(witness), { recursive: true })
    copyFileSync(s.path, witness)
    return { ...s, path: witness }
  })
}

export function startMusic(cell: Cell, root: string): void {
  music.reset()
  if (toMusic(cell)) music.state.mediaFolder = join(root, 'Music Media')
}

export async function runGroup(group: CellGroup, hooks: RunHooks = {}): Promise<CellOutcome[]> {
  const [first] = group.cells
  const root = scenarioDir(`matriz-${first.id}`)
  const sources = group.cells.map((cell) =>
    makeSource(join(root, 'Origen'), cell.origin, {
      fileName: hooks.prefix ? `${hooks.prefix} ${cell.id} Café Olé` : `${cell.id} Café Olé`,
      leadSilenceSec: cell.quality === 'trim' ? TRIM_LEAD_SEC : 0,
      tags: hooks.tags,
    }),
  )
  const witnesses = witnessesOf(root, sources)
  startMusic(first, root)
  const set = buildLibraries(root, first.programs, first.loose ? [] : sources, {
    ...LIBRARY_EXTRA[first.id],
    prefix: hooks.prefix,
  })
  await hooks.prepared?.(set)
  for (const [i, cell] of group.cells.entries())
    if (NAME_TAKEN.has(cell.id))
      makeSource(dirname(sources[i].path), OCCUPIER[cell.target], {
        fileName: basename(sources[i].path, extname(sources[i].path)),
        tags: { title: 'Ocupado', artist: 'Nadie' },
      })
  return runFixture(group, { root, sources, witnesses, set }, hooks)
}

export async function runFixture(
  group: CellGroup,
  { root, sources, witnesses, set }: GroupFixture,
  hooks: RunHooks = {},
): Promise<CellOutcome[]> {
  const [first] = group.cells
  const outputDir = join(root, 'Salida')
  const written = group.cells.map((cell, i) =>
    writtenPath(judgedAs(cell), sources[i].path, outputDir),
  )
  const refused = group.cells.map((cell, i) => refusedPath(cell, sources[i].path))
  const retry = first.state === 'retry' ? unreadableOnce(set, first) : undefined
  const sabotage = first.sabotage
    ? sabotageOf(first.sabotage, hooks)(set, set.tracks[0])
    : undefined
  const keepBoth = group.cells.some((cell) => NAME_TAKEN.has(cell.id))
  const surco = await openSurco({
    verify: true,
    realMusic: hooks.realMusic,
    sabotage: retry?.sabotage ?? sabotage,
    onConflict: keepBoth ? (): ConflictChoice => 'keepBoth' : undefined,
    settings: {
      ...set.settings,
      // Choosing a depth in Settings marks it as deliberate; without the flag a stored
      // «source» is read as the old default and migrated to «corrected».
      bitDepthMigrated: true,
      outputDir,
      outputFormat: first.target,
      autoApplyFilename: false,
      ...destinationSettings(first),
      ...cellSettings(first),
    },
  })
  const names = sources.map((s) => basename(s.path))
  const openUntil: number[] = []
  const retried: ('rerun-job' | 'rechecked')[] = []
  const unreadableFirst: boolean[] = []
  const updated: BatchOutcome[] = []
  try {
    if (first.state === 'open') programsOpen(true)
    await surco.drop(...sources.map((s) => s.path))
    for (const [i, cell] of group.cells.entries()) {
      if (cell.edit?.title) surco.editMeta(names[i], { title: cell.edit.title })
      if (cell.edit?.rename) surco.patchTrack(names[i], { outputName: cell.edit.rename })
      // The libraries' answer may land after the press, and a library track converted to
      // another format is a copy unless Replace in library is picked: the matrix measures the
      // Replace, so the row knows it is held and the run picks it.
      if (!cell.loose) surco.patchTrack(names[i], { held: 'listed' })
    }
    if (first.quality === 'trim') await surco.trimDetectedSilence()
    if (first.update)
      for (const [i, s] of sources.entries())
        updated[i] = await surco.updateLibraryCopy(names[i], { path: s.path, program: 'rekordbox' })
    else if (toMusic(first))
      for (const name of names)
        await surco.convertInEditor(name, 'convert', first.loose ? undefined : 'library')
    else await surco.convertAll('confirm', first.target, first.loose ? undefined : 'library')
    await surco.settled()
    hooks.afterSettled?.(set, written)
    if (first.state === 'open') {
      for (const [i, s] of sources.entries())
        openUntil[i] = surco.statuses(rowName(surco, s.path, written[i], refused[i])).length
      programsOpen(false)
      await surco.rekordboxClosed()
      await surco.engineClosed()
      await surco.traktorClosed()
      await surco.virtualdjClosed()
      await surco.settled()
    }
    if (retry) {
      for (const [i, s] of sources.entries())
        unreadableFirst[i] = !!surco
          .verification(rowName(surco, s.path, written[i], refused[i]))
          ?.checks.some((c) => c.state === 'unreadable')
      retry.restore()
      for (const [i, s] of sources.entries())
        retried[i] = await surco.retry(rowName(surco, s.path, written[i], refused[i]))
      await surco.settled()
    }
  } finally {
    programsOpen(false)
    retry?.restore()
    surco.close()
  }
  await hooks.beforeJudge?.(set)
  return Promise.all(
    group.cells.map(async (asked, i): Promise<CellOutcome> => {
      const cell = judgedAs(asked)
      const source = sources[i]
      const witness = witnesses[i]
      const track = set.tracks[i]
      const musicFile = (toMusic(cell) && musicPlays(set, track)) || undefined
      const finalPath = cell.dest === 'appleMusicCopy' ? written[i] : (musicFile ?? written[i])
      const name = rowName(surco, source.path, written[i], refused[i])
      const row = surco.tracks().find((t) => basename(t.inputPath) === name)
      const verdict = surco.verification(name)
      const fileExists = existsSync(finalPath)
      const consumed = inPlace(cell, source.path)
      const expected: Expected = {
        finalPath,
        at: {
          ...pointingAt(finalPath),
          music: musicFile ?? finalPath,
          traktor:
            spelled(dirname(finalPath)) === spelled(dirname(source.path)) ? finalPath : source.path,
        },
        lagMs: fileExists ? (hooks.lagMs ?? markerLagMs)(witness.path, finalPath) : 0,
        rekordboxStartMovedMs: fileExists
          ? rekordboxTimelineMs(finalPath) - rekordboxTimelineMs(witness.path)
          : 0,
        traktorStartMovedMs: fileExists
          ? traktorTimelineMs(finalPath) - traktorTimelineMs(witness.path)
          : 0,
        samplesKept:
          cell.quality === 'source' &&
          ((LOSSLESS.has(cell.origin) && cell.target !== 'mp3') || sameFormat(cell, source.path)),
        destGone: consumed,
      }
      return {
        cell: asked,
        finalPath,
        fileExists,
        verdict,
        statuses: surco.statuses(name),
        openUntil: openUntil[i],
        retry: retried[i],
        unreadableFirst: unreadableFirst[i],
        broken: [
          ...(cell.update && updated[i] !== 'converted'
            ? [{ invariant: 'format' as const, detail: `formato: Actualizar acabó ${updated[i]}` }]
            : []),
          ...nameKeptInvariants(cell, source.path, surco.namesHeld),
          ...fileInvariants(cell, witness, finalPath, source.coverSha1),
          ...libraryInvariants(cell, set, track, expected),
          ...(cell.loose
            ? looseSourceBroken({
                status: verdict?.status,
                sourcePath: source.path,
                removes: cellSettings(cell).removeSourceAfterOutput === true,
                originals: await surco.trash.list(),
              })
            : []),
          ...originalBroken({
            status: verdict?.status,
            sourcePath: source.path,
            finalPath,
            originals: (await surco.trash.list()).map((entry) => entry.originalPath),
            osTrash,
            offered: row ? supersededFile(row) : null,
            formatChanged: !sameFormat(cell, source.path),
            consumed,
            keepsNoCopy: getSettings().backupPolicy === 'never',
            stillUsed: syncedPrograms(cell.programs).some(
              (program) => spelled(expected.at[program]) === spelled(source.path),
            ),
          }),
        ],
      }
    }),
  )
}
