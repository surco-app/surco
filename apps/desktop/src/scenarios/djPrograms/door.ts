import { app } from 'electron'
import type { CueSource } from '../../main/cueSource'
import { registerCuesIpc } from '../../main/cuesIpc'
import { registerDjIpc } from '../../main/djIpc'
import { engineCueSource } from '../../main/engineCueSource'
import { engineEdit } from '../../main/enginePlaylistEditIpc'
import { engineRead } from '../../main/enginePlaylistsIpc'
import { rekordboxCollectionPath } from '../../main/libraryFlushes'
import { serialLibraryFlush } from '../../main/libraryTagSync'
import { rekordboxCueSource } from '../../main/rekordboxCueSource'
import { rekordboxEdit, rekordboxRead } from '../../main/rekordboxPlaylistsIpc'
import type { RekordboxQueue } from '../../main/rekordboxQueue'
import { rekordboxQueueSection } from '../../main/rekordboxQueueIpc'
import { seratoCueSource } from '../../main/seratoCueSource'
import { seratoEdit } from '../../main/seratoPlaylistEditIpc'
import { seratoRead } from '../../main/seratoPlaylistsIpc'
import { getSettings } from '../../main/settings'
import { traktorCueSource } from '../../main/traktorCueSource'
import { bootVolumeName } from '../../main/traktorNmlLibrary'
import { traktorEdit } from '../../main/traktorPlaylistEditIpc'
import { traktorRead } from '../../main/traktorPlaylistsIpc'
import { virtualdjCueSource } from '../../main/virtualdjCueSource'
import { virtualdjEdit } from '../../main/virtualdjPlaylistEditIpc'
import { virtualdjRead } from '../../main/virtualdjPlaylistsIpc'
import { waitingCueQueueSection } from '../../main/waitingCueQueueIpc'
import { activeCueFlow } from '../../shared/cueFlows'
import type { DjMainTable } from '../../shared/djApi'
import type { DjProgram } from '../../shared/djProgram'
import { type Queues, seratoRoots, virtualdjRoots } from '../harness'

const none = async () => null

export function registerDoor(
  current: () => Queues,
  isRunning: (program: DjProgram) => Promise<boolean> = async () => false,
): { settled: () => Promise<void> } {
  const lazy = <P extends keyof Queues>(program: P): Queues[P] =>
    new Proxy({} as Queues[P], {
      get: (_target, key) => (current()[program] as unknown as Record<PropertyKey, unknown>)[key],
    })
  const queues: Queues = {
    rekordbox: lazy('rekordbox'),
    engine: lazy('engine'),
    traktor: lazy('traktor'),
    serato: lazy('serato'),
    virtualdj: lazy('virtualdj'),
  }
  const inFlight = new Set<Promise<unknown>>()
  const applying = (program: DjProgram) => () => {
    const queue: Pick<RekordboxQueue, 'apply'> = queues[program]
    const work = serialLibraryFlush(() => queue.apply(async () => !(await isRunning(program))))
    inFlight.add(work)
    work.then(
      () => inFlight.delete(work),
      () => inFlight.delete(work),
    )
  }
  const settled = async (): Promise<void> => {
    while (inFlight.size > 0) await Promise.allSettled([...inFlight])
  }
  const engineDir = () => getSettings().engineLibraryDir
  const traktorNml = () => getSettings().traktorNmlPath
  const running = (program: DjProgram) => () => isRunning(program)
  const section = (program: DjProgram) => ({
    isClosed: async () => !(await isRunning(program)),
    onWaiting: () => {},
    onReady: () => {},
  })
  const table: DjMainTable = {
    rekordbox: {
      read: rekordboxRead(rekordboxCollectionPath, rekordboxCollectionPath, {}),
      edit: rekordboxEdit(rekordboxCollectionPath, {
        isRunning: running('rekordbox'),
        queue: queues.rekordbox,
      }),
      running: running('rekordbox'),
      cueQueue: rekordboxQueueSection(queues.rekordbox, section('rekordbox')),
    },
    engine: {
      read: engineRead(engineDir, { artDir: () => app.getPath('userData') }),
      edit: engineEdit({
        libraryDir: engineDir,
        queue: queues.engine,
        isRunning: running('engine'),
      }),
      running: running('engine'),
      cueQueue: rekordboxQueueSection(queues.engine, section('engine')),
    },
    traktor: {
      read: traktorRead(traktorNml, { bootVolume: bootVolumeName }),
      edit: traktorEdit({
        collection: traktorNml,
        queue: queues.traktor,
        isRunning: running('traktor'),
      }),
      running: running('traktor'),
      cueQueue: rekordboxQueueSection(queues.traktor, section('traktor')),
    },
    serato: {
      read: seratoRead({ roots: seratoRoots }),
      edit: seratoEdit({ roots: seratoRoots, queue: queues.serato, isRunning: running('serato') }),
      running: running('serato'),
      cueQueue: waitingCueQueueSection(queues.serato, {
        isRunning: running('serato'),
        onWaiting: () => {},
        onReady: () => {},
      }),
    },
    virtualdj: {
      read: virtualdjRead({ roots: virtualdjRoots }),
      edit: virtualdjEdit({
        roots: virtualdjRoots,
        queue: queues.virtualdj,
        isRunning: running('virtualdj'),
      }),
      running: running('virtualdj'),
      cueQueue: waitingCueQueueSection(queues.virtualdj, {
        isRunning: running('virtualdj'),
        onWaiting: () => {},
        onReady: () => {},
      }),
    },
  }
  const sources: Record<DjProgram, CueSource> = {
    rekordbox: rekordboxCueSource({
      collection: rekordboxCollectionPath,
      queue: queues.rekordbox,
      applyQuietly: applying('rekordbox'),
      beatGrid: none,
      gridAudit: none,
      words: none,
      ownAnalysed: () => false,
    }),
    engine: engineCueSource(
      {
        libraryDir: engineDir,
        queue: queues.engine,
        applyQuietly: applying('engine'),
        words: none,
      },
      rekordboxCollectionPath,
      none,
      none,
    ),
    traktor: traktorCueSource(
      {
        nml: traktorNml,
        bootVolume: bootVolumeName,
        queue: queues.traktor,
        applyQuietly: applying('traktor'),
        words: none,
      },
      rekordboxCollectionPath,
      none,
      none,
    ),
    serato: seratoCueSource(
      { words: none, queue: queues.serato, applyQuietly: applying('serato') },
      rekordboxCollectionPath,
    ),
    virtualdj: virtualdjCueSource(
      {
        roots: virtualdjRoots,
        words: none,
        beatGrid: none,
        queue: queues.virtualdj,
        applyQuietly: applying('virtualdj'),
      },
      rekordboxCollectionPath,
    ),
  }
  registerDjIpc(table)
  registerCuesIpc({
    collection: rekordboxCollectionPath,
    flow: () => activeCueFlow(getSettings()),
    provisional: { add: () => {} },
    twins: async () => ({}),
    writeCommentToFile: async () => true,
    sources,
    settle: settled,
  })
  return { settled }
}
