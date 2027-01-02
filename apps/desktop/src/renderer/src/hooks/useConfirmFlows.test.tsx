// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { emptyMetadata } from '../../../shared/metadata'
import type { Settings, TrimRange } from '../../../shared/types'
import i18n from '../i18n'
import { trackSignature } from '../lib/dirty'
import type { KeptFile, TrackOutcome } from '../lib/trackOutcomes'
import { installApi, oneByOne, type TrashOne } from '../test/api'
import type { TrackItem } from '../types'
import { trackRun, useConfirmFlows } from './useConfirmFlows'
import type { ConfirmModal } from './useOverlays'

function track(id: string, over: Partial<TrackItem> = {}): TrackItem {
  return {
    id,
    inputPath: `/${id}.wav`,
    fileName: `Artist - ${id}.wav`,
    listLabel: id,
    query: '',
    status: 'idle',
    meta: { ...emptyMetadata(), title: id, artist: 'A' },
    ...over,
  }
}

function setup(
  allTracks: TrackItem[],
  extra: {
    onOldMusicCopyRemoved?: ReturnType<typeof vi.fn<() => void>>
    onMusicEntriesRemoved?: ReturnType<typeof vi.fn<() => void>>
    reportOldCopyRemoveFailure?: ReturnType<typeof vi.fn<(id: string, mismatch: boolean) => void>>
    updateTrack?: ReturnType<typeof vi.fn<(id: string, patch: Partial<TrackItem>) => void>>
    removeTracks?: ReturnType<typeof vi.fn<(ids: string[], everywhere?: boolean) => void>>
    onFileGone?: (path: string) => void
    reportTrashFailure?: ReturnType<typeof vi.fn<(fileName: string) => void>>
    offerTrashUndo?: ReturnType<
      typeof vi.fn<(kept: { track: TrackItem; backupId: string }[]) => void>
    >
    settings?: Settings | null
    deriveTracks?: ReturnType<typeof vi.fn<(patches: unknown[]) => void>>
    onTrashKept?: ReturnType<typeof vi.fn<(kept: KeptFile[], line: string) => void>>
    sayResult?: ReturnType<typeof vi.fn<(message: string, tone?: 'warn') => void>>
    onTrimDropped?: ReturnType<typeof vi.fn<(id: string) => void>>
    onTrimBaked?: ReturnType<typeof vi.fn<(id: string, trim: TrimRange) => void>>
    refreshLength?: ReturnType<typeof vi.fn<(id: string, path: string) => void>>
    saveSettings?: ReturnType<typeof vi.fn<(patch: Partial<Settings>) => void>>
  } = {},
) {
  const opened: ConfirmModal[] = []
  const removeTracks = extra.removeTracks ?? vi.fn()
  const processAll = vi.fn()
  const { result } = renderHook(() =>
    useConfirmFlows({
      settings: extra.settings ?? null,
      removeTracks,
      updateTrack: extra.updateTrack ?? vi.fn(),
      deriveTracks: extra.deriveTracks ?? vi.fn(),
      onTrashKept: extra.onTrashKept ?? vi.fn(),
      sayResult: extra.sayResult ?? vi.fn(),
      onTrimDropped: extra.onTrimDropped ?? vi.fn(),
      onTrimBaked: extra.onTrimBaked ?? vi.fn(),
      refreshLength: extra.refreshLength ?? vi.fn(),
      saveSettings: extra.saveSettings ?? vi.fn(),
      processAll,
      openConfirm: (c) => opened.push(c),
      onFileGone: extra.onFileGone ?? vi.fn(),
      reportTrashFailure: extra.reportTrashFailure ?? vi.fn(),
      offerTrashUndo: extra.offerTrashUndo ?? vi.fn(),
      onOldMusicCopyRemoved: extra.onOldMusicCopyRemoved ?? vi.fn(),
      onMusicEntriesRemoved: extra.onMusicEntriesRemoved ?? vi.fn(),
      reportOldCopyRemoveFailure: extra.reportOldCopyRemoveFailure ?? vi.fn(),
      tracksRef: { current: allTracks },
    }),
  )
  return { flows: result.current, opened, removeTracks, processAll }
}

// A loose file is rewritten in place only by Edit the original or when it already lives in
// the output folder; elsewhere the output folder gets a copy and the original is left alone.
// The lossy warnings below are about a rewrite, so their files sit in the output folder.
const inOutputFolder = { outputDir: '/' } as Settings

describe('useConfirmFlows scope wording', () => {
  it('fills from the file names right away and opens no dialog', () => {
    const all = [track('a'), track('b'), track('c')]
    const deriveTracks = vi.fn()
    const { flows, opened } = setup(all, { deriveTracks })
    flows.askFillAll(all.slice(0, 2))
    expect(opened).toHaveLength(0)
    expect(deriveTracks).toHaveBeenCalledTimes(1)
    expect(deriveTracks.mock.calls[0][0]).toHaveLength(2)
  })

  it('says there is nothing to fill instead of asking when no name matches', () => {
    const all = [track('a', { fileName: 'untitled.wav' })]
    const deriveTracks = vi.fn()
    const sayResult = vi.fn()
    const { flows, opened } = setup(all, { deriveTracks, sayResult })
    flows.askFillAll(all)
    expect(opened).toHaveLength(0)
    expect(deriveTracks).not.toHaveBeenCalled()
    // The DJ asked for tags and got none, so it is a warning.
    expect(sayResult).toHaveBeenCalledWith('No file name matches a known pattern', 'warn')
  })
})

// A disk with no Trash (a NAS, and every Windows drive by main's own answer) sends the
// file to Surco's backups. The dialog promising the Trash there is how a file was lost
// on 15/09.
describe('useConfirmFlows move to Trash', () => {
  it('says a sweep that always asks keeps a file on a disk with no Trash in Backups', async () => {
    installApi({ keepsTrash: vi.fn().mockResolvedValue(false) })
    const a = track('a', { inputPath: '/Volumes/NAS/a.wav' })
    const { flows, opened } = setup([a])
    await flows.askTrash([a], { alwaysAsk: true })
    expect(opened[0].title).toBe('Move file to Backups › Music files?')
    expect(opened[0].message).toBe(
      'This disk has no Trash, so “Artist - a.wav” is kept in Backups › Music files and removed from the list. You can restore it from there.',
    )
    expect(opened[0].message).not.toContain('from the Trash')
  })

  it('says it on Windows too instead of naming the Recycle Bin', async () => {
    installApi({ platform: 'win32', keepsTrash: vi.fn().mockResolvedValue(false) })
    const a = track('a')
    const { flows, opened } = setup([a])
    await flows.askTrash([a], { alwaysAsk: true })
    expect(opened[0].title).toBe('Move file to Backups › Music files?')
    expect(opened[0].confirmLabel).toBe('Move to Backups › Music files')
    expect(`${opened[0].title} ${opened[0].message}`).not.toContain('Recycle Bin')
  })

  it('names both places when only some files sit on a disk with no Trash', async () => {
    installApi({ keepsTrash: vi.fn(async (path: string) => path !== '/Volumes/NAS/b.wav') })
    const a = track('a')
    const b = track('b', { inputPath: '/Volumes/NAS/b.wav' })
    const { flows, opened } = setup([a, b])
    await flows.askTrash([a, b], { alwaysAsk: true })
    expect(opened[0].title).toBe('Move 2 files to the Trash or Backups › Music files?')
    expect(opened[0].message).toBe(
      'This removes 2 files from the list. Those on a disk with no Trash are kept in Backups › Music files and the rest go to the Trash. You can restore them from there.',
    )
  })

  // Moving to the OS Trash is recoverable, like Cmd+Delete in Finder, so asking would only
  // slow the user down. Dialogs are for what cannot be undone.
  it('moves files to the Trash without a dialog when every file has a Trash', async () => {
    const trashFile = vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })
    installApi({ trashFiles: oneByOne(trashFile), keepsTrash: vi.fn().mockResolvedValue(true) })
    const a = track('a')
    const b = track('b')
    const { flows, opened, removeTracks } = setup([a, b])
    await flows.askTrash([a, b])
    expect(opened).toHaveLength(0)
    expect(trashFile).toHaveBeenCalledWith('/a.wav', false)
    expect(trashFile).toHaveBeenCalledWith('/b.wav', false)
    await waitFor(() => expect(removeTracks).toHaveBeenCalledWith(['a', 'b'], true))
  })

  // Main asks the DJ libraries and Apple Music once for what one call carries: sent file by
  // file, each reached Music on its own and read its whole library once per file.
  it('sends a whole trash or clean-up to main in one call', async () => {
    const trashFiles = vi.fn<Api['trashFiles']>(async (files) =>
      files.map(() => ({ where: 'trash' as const })),
    )
    installApi({ trashFiles, keepsTrash: vi.fn().mockResolvedValue(true) })
    const a = track('a', { status: 'done', replacesPath: '/old/a.mp3' })
    const b = track('b')
    const c = track('c')
    const { flows, opened, removeTracks } = setup([a, b, c])
    await flows.askTrash([b, c])
    await waitFor(() => expect(removeTracks).toHaveBeenCalledWith(['b', 'c'], true))
    expect(trashFiles).toHaveBeenCalledTimes(1)
    expect(trashFiles).toHaveBeenCalledWith([
      { path: '/b.wav', permanentConfirmed: false },
      { path: '/c.wav', permanentConfirmed: false },
    ])
    await flows.askCleanUp(a, {
      originalPath: '/a.wav',
      superseded: [{ trackId: 'a', path: '/old/a.mp3' }],
      staleMusicCopy: null,
    })
    opened[0].onConfirm()
    await waitFor(() => expect(trashFiles).toHaveBeenCalledTimes(2))
    expect(trashFiles.mock.calls[1][0].map(({ path }) => path)).toEqual(['/a.wav', '/old/a.mp3'])
  })

  // With no dialog to show, an empty selection would otherwise run the move over nothing
  // and still ask the app to remove an empty batch of rows.
  it('does nothing at all for an empty selection', async () => {
    const trashFile = vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })
    installApi({ trashFiles: oneByOne(trashFile), keepsTrash: vi.fn().mockResolvedValue(true) })
    const { flows, opened, removeTracks } = setup([])
    await flows.askTrash([])
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(opened).toHaveLength(0)
    expect(trashFile).not.toHaveBeenCalled()
    expect(removeTracks).not.toHaveBeenCalled()
  })

  it('moves to the Recycle Bin without a dialog on Windows too', async () => {
    installApi({
      platform: 'win32',
      keepsTrash: vi.fn().mockResolvedValue(true),
      trashFiles: oneByOne(vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })),
    })
    const a = track('a')
    const { flows, opened, removeTracks } = setup([a])
    await flows.askTrash([a])
    expect(opened).toHaveLength(0)
    await waitFor(() => expect(removeTracks).toHaveBeenCalledWith(['a'], true))
  })

  // Trashing the flagged rips reaches every flagged visible row, well beyond what the user
  // selected, so it keeps its dialog even where every file would land in the Trash.
  it('still asks before a sweep that must always ask, even when every file has a Trash', async () => {
    const trashFile = vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })
    installApi({ trashFiles: oneByOne(trashFile), keepsTrash: vi.fn().mockResolvedValue(true) })
    const a = track('a')
    const b = track('b')
    const { flows, opened, removeTracks } = setup([a, b])
    await flows.askTrash([a, b], { alwaysAsk: true })
    expect(opened[0].title).toBe('Move 2 files to Trash?')
    expect(trashFile).not.toHaveBeenCalled()
    opened[0].onConfirm()
    expect(trashFile).toHaveBeenCalledWith('/a.wav', false)
    await waitFor(() => expect(removeTracks).toHaveBeenCalledWith(['a', 'b'], true))
  })

  it('reports a failed move and keeps that row when no dialog was shown', async () => {
    installApi({
      keepsTrash: vi.fn().mockResolvedValue(true),
      trashFiles: oneByOne(vi.fn<TrashOne>().mockRejectedValue(new Error('busy'))),
    })
    const a = track('a')
    const reportTrashFailure = vi.fn()
    const { flows, removeTracks } = setup([a], { reportTrashFailure })
    await flows.askTrash([a])
    await waitFor(() => expect(removeTracks).toHaveBeenCalledWith([], true))
    expect(reportTrashFailure).toHaveBeenCalledWith('/a.wav', 'a', undefined)
  })

  it('moves a selection split between the Trash and a disk with none without a dialog, since Backups keeps the rest', async () => {
    const trashFile = vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })
    installApi({
      trashFiles: oneByOne(trashFile),
      keepsTrash: vi.fn(async (path: string) => path !== '/Volumes/NAS/b.wav'),
    })
    const a = track('a')
    const b = track('b', { inputPath: '/Volumes/NAS/b.wav' })
    const { flows, opened, removeTracks } = setup([a, b], { settings: keepsCopies })
    await flows.askTrash([a, b])
    expect(opened).toHaveLength(0)
    expect(trashFile).toHaveBeenCalledWith('/a.wav', false)
    expect(trashFile).toHaveBeenCalledWith('/Volumes/NAS/b.wav', false)
    await waitFor(() => expect(removeTracks).toHaveBeenCalledWith(['a', 'b'], true))
  })
})

const keepsCopies = { backupPolicy: 'audioChanges' } as Settings

describe('useConfirmFlows move to Backups without asking', () => {
  it('moves a file to Backups on Windows without a dialog while copies are kept, since Undo brings it back', async () => {
    const trashFile = vi.fn<TrashOne>().mockResolvedValue({ where: 'surco', id: 'backup-a' })
    installApi({
      platform: 'win32',
      trashFiles: oneByOne(trashFile),
      keepsTrash: vi.fn().mockResolvedValue(false),
    })
    const a = track('a', { inputPath: 'C:\\Music\\a.wav' })
    const { flows, opened, removeTracks } = setup([a], { settings: keepsCopies })
    await flows.askTrash([a])
    expect(opened).toHaveLength(0)
    expect(trashFile).toHaveBeenCalledWith('C:\\Music\\a.wav', false)
    await waitFor(() => expect(removeTracks).toHaveBeenCalledWith(['a'], true))
  })

  it('asks before moving a file on a disk with no Trash while the settings are not loaded, since the policy could be never', async () => {
    const trashFile = vi.fn<TrashOne>().mockResolvedValue({ where: 'surco', id: 'k' })
    installApi({ trashFiles: oneByOne(trashFile), keepsTrash: vi.fn().mockResolvedValue(false) })
    const a = track('a', { inputPath: '/Volumes/NAS/a.wav' })
    const { flows, opened } = setup([a], { settings: null })
    await flows.askTrash([a])
    expect(opened).toHaveLength(1)
    expect(trashFile).not.toHaveBeenCalled()
    opened[0].onConfirm()
    expect(trashFile).toHaveBeenCalledWith('/Volumes/NAS/a.wav', false)
  })

  it('moves files that all keep a system Trash without asking even before the settings load', async () => {
    const trashFile = vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })
    installApi({ trashFiles: oneByOne(trashFile), keepsTrash: vi.fn().mockResolvedValue(true) })
    const a = track('a')
    const { flows, opened } = setup([a], { settings: null })
    await flows.askTrash([a])
    expect(opened).toHaveLength(0)
    expect(trashFile).toHaveBeenCalledWith('/a.wav', false)
  })

  it('still asks on Windows under never, where the file would be deleted for good', async () => {
    const trashFile = vi.fn<TrashOne>().mockResolvedValue({ where: 'deleted' })
    installApi({
      platform: 'win32',
      trashFiles: oneByOne(trashFile),
      keepsTrash: vi.fn().mockResolvedValue(false),
    })
    const a = track('a')
    const { flows, opened } = setup([a], { settings: { backupPolicy: 'never' } as Settings })
    await flows.askTrash([a])
    expect(opened[0].title).toBe('Delete file permanently?')
    expect(trashFile).not.toHaveBeenCalled()
  })

  it('still asks when one file of the selection would be deleted for good under never', async () => {
    const trashFile = vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })
    installApi({
      trashFiles: oneByOne(trashFile),
      keepsTrash: vi.fn(async (path: string) => path !== '/Volumes/NAS/b.wav'),
    })
    const a = track('a')
    const b = track('b', { inputPath: '/Volumes/NAS/b.wav' })
    const { flows, opened } = setup([a, b], { settings: { backupPolicy: 'never' } as Settings })
    await flows.askTrash([a, b])
    expect(opened).toHaveLength(1)
    expect(trashFile).not.toHaveBeenCalled()
  })

  it('keeps the row and says so when the copy to Backups fails, and offers no Undo for it', async () => {
    installApi({
      keepsTrash: vi.fn().mockResolvedValue(false),
      trashFiles: oneByOne(vi.fn<TrashOne>().mockRejectedValue(new Error('no room'))),
    })
    const a = track('a', { inputPath: '/Volumes/NAS/a.wav' })
    const reportTrashFailure = vi.fn()
    const offerTrashUndo = vi.fn()
    const { flows, removeTracks } = setup([a], {
      settings: keepsCopies,
      reportTrashFailure,
      offerTrashUndo,
    })
    await flows.askTrash([a])
    await waitFor(() => expect(removeTracks).toHaveBeenCalledWith([], true))
    expect(reportTrashFailure).toHaveBeenCalledWith('/Volumes/NAS/a.wav', 'a', undefined)
    expect(offerTrashUndo).not.toHaveBeenCalled()
  })

  it('offers Undo with the backup id of each file kept in Backups, and not for those in the system Trash', async () => {
    installApi({
      keepsTrash: vi.fn(async (path: string) => path === '/a.wav'),
      trashFiles: oneByOne(
        vi.fn<TrashOne>(async (path) =>
          path === '/a.wav' ? { where: 'trash' } : { where: 'surco', id: `backup-${path}` },
        ),
      ),
    })
    const a = track('a')
    const b = track('b', { inputPath: '/Volumes/NAS/b.wav' })
    const c = track('c', { inputPath: '/Volumes/NAS/c.wav' })
    const offerTrashUndo = vi.fn()
    const { flows, removeTracks } = setup([a, b, c], { settings: keepsCopies, offerTrashUndo })
    await flows.askTrash([a, b, c])
    await waitFor(() => expect(removeTracks).toHaveBeenCalledWith(['a', 'b', 'c'], true))
    expect(offerTrashUndo).toHaveBeenCalledTimes(1)
    expect(offerTrashUndo).toHaveBeenCalledWith([
      { track: b, backupId: 'backup-/Volumes/NAS/b.wav' },
      { track: c, backupId: 'backup-/Volumes/NAS/c.wav' },
    ])
  })

  it('offers no Undo when every file went to the system Trash, which keeps its own way back', async () => {
    installApi({ keepsTrash: vi.fn().mockResolvedValue(true) })
    const a = track('a')
    const offerTrashUndo = vi.fn()
    const { flows, removeTracks } = setup([a], { settings: keepsCopies, offerTrashUndo })
    await flows.askTrash([a])
    await waitFor(() => expect(removeTracks).toHaveBeenCalledWith(['a'], true))
    expect(offerTrashUndo).not.toHaveBeenCalled()
  })
})

// Under "Never" Surco keeps nothing, so a file on a disk with no Trash is deleted for
// good. The dialog has to say that before the click, and only that click carries the
// confirmation main needs to delete it.
describe('useConfirmFlows trashed row', () => {
  it('drops a trashed file’s row from every list, a playlist that listed it included', async () => {
    installApi({ trashFiles: oneByOne(vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })) })
    const a = track('a')
    const { flows, removeTracks } = setup([a])
    await flows.askTrash([a])
    await waitFor(() => expect(removeTracks).toHaveBeenCalledWith(['a'], true))
  })

  // One batch for the whole trashed selection: removed row by row, each removal judged a
  // cover shared by the selection against siblings still in the list, so its blob was never
  // freed, and every row cost a pass over the whole crate.
  it('drops every trashed row in one batch, leaving out the files that failed', async () => {
    installApi({
      trashFiles: oneByOne(
        vi.fn<TrashOne>((path) =>
          path === '/b.wav'
            ? Promise.reject(new Error('busy'))
            : Promise.resolve({ where: 'trash' as const }),
        ),
      ),
    })
    const tracks = [track('a'), track('b'), track('c')]
    const { flows, removeTracks } = setup(tracks)
    await flows.askTrash(tracks)
    await waitFor(() => expect(removeTracks).toHaveBeenCalled())
    expect(removeTracks).toHaveBeenCalledTimes(1)
    expect(removeTracks).toHaveBeenCalledWith(['a', 'c'], true)
  })
})

describe('useConfirmFlows delete for good', () => {
  const never = { backupPolicy: 'never' } as Settings

  it('says a file on a disk with no Trash is deleted for good under never', async () => {
    const trashFile = vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })
    installApi({ trashFiles: oneByOne(trashFile), keepsTrash: vi.fn().mockResolvedValue(false) })
    const a = track('a', { inputPath: '/Volumes/NAS/a.wav' })
    const { flows, opened } = setup([a], { settings: never })
    await flows.askTrash([a])
    expect(opened[0].title).toBe('Delete file permanently?')
    expect(opened[0].message).toBe(
      'This disk has no Trash and copies of originals are set to Never, so “Artist - a.wav” will be deleted for good. You won’t be able to get it back.',
    )
    expect(opened[0].confirmLabel).toBe('Delete permanently')
    expect(trashFile).not.toHaveBeenCalled()
    opened[0].onConfirm()
    expect(trashFile).toHaveBeenCalledWith('/Volumes/NAS/a.wav', true)
  })

  it('names both outcomes and confirms the permanent delete only for the file without a Trash', async () => {
    const trashFile = vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })
    installApi({
      trashFiles: oneByOne(trashFile),
      keepsTrash: vi.fn(async (path: string) => path !== '/Volumes/NAS/b.wav'),
    })
    const a = track('a')
    const b = track('b', { inputPath: '/Volumes/NAS/b.wav' })
    const { flows, opened } = setup([a, b], { settings: never })
    await flows.askTrash([a, b])
    expect(opened[0].title).toBe('Move 2 files to the Trash or delete them for good?')
    expect(opened[0].message).toBe(
      'This removes 2 files from the list. Those on a disk with a Trash go to the Trash. The rest are deleted for good because copies of originals are set to Never, and you won’t be able to get them back.',
    )
    expect(opened[0].confirmLabel).toBe('Move and delete')
    opened[0].onConfirm()
    expect(trashFile).toHaveBeenCalledWith('/a.wav', false)
    expect(trashFile).toHaveBeenCalledWith('/Volumes/NAS/b.wav', true)
  })

  it('moves to the Trash without a dialog under never when every file has a Trash', async () => {
    const trashFile = vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })
    installApi({ trashFiles: oneByOne(trashFile), keepsTrash: vi.fn().mockResolvedValue(true) })
    const a = track('a')
    const { flows, opened } = setup([a], { settings: never })
    await flows.askTrash([a])
    expect(opened).toHaveLength(0)
    expect(trashFile).toHaveBeenCalledWith('/a.wav', false)
  })

  it('still keeps it in Backups when the setting keeps copies, with no dialog', async () => {
    const trashFile = vi.fn<TrashOne>().mockResolvedValue({ where: 'surco', id: 'k' })
    installApi({ trashFiles: oneByOne(trashFile), keepsTrash: vi.fn().mockResolvedValue(false) })
    const a = track('a', { inputPath: '/Volumes/NAS/a.wav' })
    const { flows, opened } = setup([a], { settings: { backupPolicy: 'audioChanges' } as Settings })
    await flows.askTrash([a])
    expect(opened).toHaveLength(0)
    expect(trashFile).toHaveBeenCalledWith('/Volumes/NAS/a.wav', false)
  })

  it('says the clean-up deletes for good when no file has a Trash under never', async () => {
    const trashFile = vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })
    installApi({ trashFiles: oneByOne(trashFile), keepsTrash: vi.fn().mockResolvedValue(false) })
    const a = track('a', { status: 'done', replacesPath: '/Volumes/NAS/old/a.mp3' })
    const { flows, opened } = setup([a], { settings: never })
    await flows.askCleanUp(a, {
      originalPath: '/Volumes/NAS/a.wav',
      superseded: [{ trackId: 'a', path: '/Volumes/NAS/old/a.mp3' }],
      staleMusicCopy: null,
    })
    expect(opened[0].title).toBe('Delete 2 files permanently?')
    expect(opened[0].message).toBe(
      'Your converted file stays where it is. The items below are deleted for good because their disk has no Trash and copies of originals are set to Never. You won’t be able to get them back.',
    )
    expect(opened[0].confirmLabel).toBe('Delete permanently')
    opened[0].onConfirm()
    await waitFor(() => expect(trashFile).toHaveBeenCalledWith('/Volumes/NAS/a.wav', true))
    expect(trashFile).toHaveBeenCalledWith('/Volumes/NAS/old/a.mp3', true)
  })

  it('names both outcomes in the clean-up when only some files have a Trash under never', async () => {
    installApi({ keepsTrash: vi.fn(async (path: string) => path !== '/Volumes/NAS/old/a.mp3') })
    const a = track('a', { status: 'done', replacesPath: '/Volumes/NAS/old/a.mp3' })
    const { flows, opened } = setup([a], { settings: never })
    await flows.askCleanUp(a, {
      originalPath: '/a.wav',
      superseded: [{ trackId: 'a', path: '/Volumes/NAS/old/a.mp3' }],
      staleMusicCopy: null,
    })
    expect(opened[0].title).toBe('Move 2 files to the Trash or delete them for good?')
    expect(opened[0].message).toBe(
      'Your converted file stays where it is. Items on a disk with a Trash go to the Trash. The rest are deleted for good because copies of originals are set to Never, and you won’t be able to get them back.',
    )
  })
})

describe('useConfirmFlows clean up previous files', () => {
  const stale = { persistentId: 'OLDCOPY123456789', label: 'Djmofly - Save My Love (26 Rmx)' }

  // One link replaced three, so the one dialog must say everything it is about to move:
  // a single "clean up" that silently took the old Apple Music entry along with the
  // original would delete more than the user agreed to. Nothing moves before the answer.
  it('lists the original, the replaced file and the old library copy before touching any', async () => {
    const trashFile = vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })
    const deleteAppleMusic = vi
      .fn<Api['deleteAppleMusic']>()
      .mockResolvedValue({ outcome: 'deleted' })
    installApi({
      trashFiles: oneByOne(trashFile),
      deleteAppleMusic,
      keepsTrash: vi.fn().mockResolvedValue(true),
    })
    const a = track('a', { status: 'done', replacesPath: '/old/a.mp3' })
    const { flows, opened } = setup([a])
    await flows.askCleanUp(a, {
      originalPath: '/a.wav',
      superseded: [{ trackId: 'a', path: '/old/a.mp3' }],
      staleMusicCopy: stale,
    })
    expect(opened[0].destructive).toBe(true)
    expect(opened[0].items).toHaveLength(3)
    expect(opened[0].items?.join('\n')).toContain('a.wav')
    expect(opened[0].items?.join('\n')).toContain('a.mp3')
    expect(opened[0].items?.join('\n')).toContain('Djmofly - Save My Love (26 Rmx)')
    expect(trashFile).not.toHaveBeenCalled()
    expect(deleteAppleMusic).not.toHaveBeenCalled()
  })

  // Confirming runs the same three actions the separate links ran, and each row learns
  // its file is gone so the link retires instead of offering a file already in the Trash.
  it('runs every listed removal and marks the rows once confirmed', async () => {
    const trashFile = vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })
    const deleteAppleMusic = vi
      .fn<Api['deleteAppleMusic']>()
      .mockResolvedValue({ outcome: 'deleted' })
    installApi({
      trashFiles: oneByOne(trashFile),
      deleteAppleMusic,
      keepsTrash: vi.fn().mockResolvedValue(true),
    })
    const a = track('a', { status: 'done', replacesPath: '/old/a.mp3' })
    const updateTrack = vi.fn()
    const onOldMusicCopyRemoved = vi.fn()
    const { flows, opened } = setup([a], { updateTrack, onOldMusicCopyRemoved })
    await flows.askCleanUp(a, {
      originalPath: '/a.wav',
      superseded: [{ trackId: 'a', path: '/old/a.mp3' }],
      staleMusicCopy: stale,
    })
    opened[0].onConfirm()
    await waitFor(() => expect(updateTrack).toHaveBeenCalledWith('a', { originalTrashed: true }))
    await waitFor(() => expect(updateTrack).toHaveBeenCalledWith('a', { supersededTrashed: true }))
    expect(deleteAppleMusic).toHaveBeenCalledWith(stale.persistentId, stale.label)
    expect(trashFile).toHaveBeenCalledWith('/a.wav', false)
    expect(trashFile).toHaveBeenCalledWith('/old/a.mp3', false)
    expect(onOldMusicCopyRemoved).toHaveBeenCalled()
  })

  it('takes back that the original is in its folder once the clean-up sent it to the Trash', async () => {
    installApi({
      trashFiles: oneByOne(vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })),
      keepsTrash: vi.fn().mockResolvedValue(true),
    })
    const a = track('a', {
      status: 'done',
      supersededPath: '/old/a.wav',
      outcomes: [{ key: 'originalKept', tone: 'neutral', params: { path: '/old/a.wav' } }],
    })
    const updateTrack = vi.fn()
    const { flows, opened } = setup([a], { updateTrack })
    await flows.askCleanUp(a, {
      originalPath: null,
      superseded: [{ trackId: 'a', path: '/old/a.wav' }],
      staleMusicCopy: null,
    })
    opened[0].onConfirm()
    await waitFor(() =>
      expect(updateTrack).toHaveBeenCalledWith('a', {
        supersededTrashed: true,
        outcomes: undefined,
      }),
    )
  })

  // A multi-select replacement strands one file per track; each row is marked by its own
  // file so a partial failure leaves the rest of the offer standing.
  it('marks each replaced file on the row that replaced it', async () => {
    installApi({
      trashFiles: oneByOne(vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })),
      keepsTrash: vi.fn().mockResolvedValue(true),
    })
    const a = track('a', { status: 'done', replacesPath: '/old/a.mp3' })
    const b = track('b', { status: 'done', replacesPath: '/old/b.mp3' })
    const updateTrack = vi.fn()
    const { flows, opened } = setup([a, b], { updateTrack })
    await flows.askCleanUp(a, {
      originalPath: null,
      superseded: [
        { trackId: 'a', path: '/old/a.mp3' },
        { trackId: 'b', path: '/old/b.mp3' },
      ],
      staleMusicCopy: null,
    })
    opened[0].onConfirm()
    await waitFor(() => expect(updateTrack).toHaveBeenCalledWith('b', { supersededTrashed: true }))
    expect(updateTrack).toHaveBeenCalledWith('a', { supersededTrashed: true })
  })

  // Measured 15/09 on the user's NAS (smbfs, no .Trashes): a file was lost while the
  // dialog promised it was recoverable. A file on such a volume goes to Backups now, and the
  // dialog names the place each file really goes.
  it('names both places when only some files sit on a disk with no Trash', async () => {
    installApi({
      keepsTrash: vi.fn(async (path: string) => path !== '/Volumes/NAS/old/a.mp3'),
    })
    const a = track('a', { status: 'done', replacesPath: '/Volumes/NAS/old/a.mp3' })
    const { flows, opened } = setup([a])
    await flows.askCleanUp(a, {
      originalPath: '/a.wav',
      superseded: [{ trackId: 'a', path: '/Volumes/NAS/old/a.mp3' }],
      staleMusicCopy: null,
    })
    expect(opened[0].title).toBe('Move 2 files to the Trash or Backups › Music files?')
    expect(opened[0].message).toBe(
      'Your converted file stays where it is. Items on a disk with no Trash go to Backups › Music files and the rest to the Trash. You can restore them from there.',
    )
    expect(opened[0].confirmLabel).toBe('Move')
  })

  it('says every file goes to Backups when none has a Trash, on Windows too', async () => {
    installApi({ platform: 'win32', keepsTrash: vi.fn().mockResolvedValue(false) })
    const a = track('a', { status: 'done', replacesPath: 'Z:\\old\\a.mp3' })
    const { flows, opened } = setup([a])
    await flows.askCleanUp(a, {
      originalPath: 'Z:\\a.wav',
      superseded: [{ trackId: 'a', path: 'Z:\\old\\a.mp3' }],
      staleMusicCopy: null,
    })
    expect(opened[0].title).toBe('Move 2 files to Backups › Music files?')
    expect(opened[0].message).toBe(
      'Your converted file stays where it is. The items below go to Backups › Music files because their disk has no Trash. You can restore them from there.',
    )
    expect(opened[0].confirmLabel).toBe('Move to Backups › Music files')
    expect(`${opened[0].title} ${opened[0].message}`).not.toContain('Recycle Bin')
  })

  // Windows hands the renderer backslash paths; splitting on '/' alone listed the whole
  // route as the file's name in the dialog and in the failure toast.
  it('names Windows files by their base name', async () => {
    installApi({
      trashFiles: oneByOne(vi.fn<TrashOne>().mockRejectedValue(new Error('EPERM'))),
      keepsTrash: vi.fn().mockResolvedValue(true),
    })
    const reportTrashFailure = vi.fn()
    const a = track('a', { status: 'done' })
    const { flows, opened } = setup([a], { reportTrashFailure })
    await flows.askCleanUp(a, {
      originalPath: 'C:\\Music\\a.wav',
      superseded: [],
      staleMusicCopy: null,
    })
    expect(opened[0].items?.[0]).toContain('a.wav')
    expect(opened[0].items?.[0]).not.toContain('Music')
    opened[0].onConfirm()
    await waitFor(() =>
      expect(reportTrashFailure).toHaveBeenCalledWith('C:\\Music\\a.wav', 'a.wav', undefined),
    )
  })

  // The user confirmed a destructive dialog; a silent failure would read as done.
  it('reports a file that could not be moved out loud', async () => {
    installApi({
      trashFiles: oneByOne(vi.fn<TrashOne>().mockRejectedValue(new Error('EPERM'))),
      keepsTrash: vi.fn().mockResolvedValue(true),
    })
    const reportTrashFailure = vi.fn()
    const a = track('a', { status: 'done' })
    const { flows, opened } = setup([a], { reportTrashFailure })
    await flows.askCleanUp(a, { originalPath: '/a.wav', superseded: [], staleMusicCopy: null })
    opened[0].onConfirm()
    await waitFor(() =>
      expect(reportTrashFailure).toHaveBeenCalledWith('/a.wav', 'a.wav', undefined),
    )
  })

  it('says which files the clean up took, and not the one that stayed', async () => {
    installApi({
      trashFiles: vi
        .fn<Api['trashFiles']>()
        .mockResolvedValue([{ where: 'trash' }, { where: 'failed' }]),
      keepsTrash: vi.fn().mockResolvedValue(true),
    })
    const onFileGone = vi.fn()
    const a = track('a', { status: 'done' })
    const { flows, opened } = setup([a], { onFileGone })
    await flows.askCleanUp(a, {
      originalPath: '/a.wav',
      superseded: [{ path: '/old.wav', trackId: 'a' }],
      staleMusicCopy: null,
    })
    opened[0].onConfirm()
    await waitFor(() => expect(onFileGone.mock.calls).toEqual([['/a.wav']]))
  })

  it('reports a failed Apple Music removal out loud', async () => {
    installApi({
      deleteAppleMusic: vi
        .fn<Api['deleteAppleMusic']>()
        .mockRejectedValue(new Error('osascript failed')),
    })
    const reportOldCopyRemoveFailure = vi.fn()
    const a = track('a')
    const { flows, opened } = setup([], { reportOldCopyRemoveFailure })
    await flows.askCleanUp(a, { originalPath: null, superseded: [], staleMusicCopy: stale })
    opened[0].onConfirm()
    await waitFor(() => expect(reportOldCopyRemoveFailure).toHaveBeenCalledWith('a', false))
  })

  // The row said the old copy was still in Music. It no longer is, and what else there was to
  // tell of the track still stands.
  it('takes back that the old copy is in Apple Music once it is removed', async () => {
    installApi({ deleteAppleMusic: vi.fn<Api['deleteAppleMusic']>().mockResolvedValue(undefined) })
    const updateTrack = vi.fn()
    const level: TrackOutcome = { key: 'normalizeSkipped', tone: 'warn' }
    const a = track('a', {
      outcomes: [{ key: 'removeOldCopyError', tone: 'warn' }, level],
    })
    const { flows, opened } = setup([a], { updateTrack })
    await flows.askCleanUp(a, { originalPath: null, superseded: [], staleMusicCopy: stale })
    opened[0].onConfirm()
    await waitFor(() => expect(updateTrack).toHaveBeenCalledWith('a', { outcomes: [level] }))
  })

  // The delete script refused because the live Music track no longer matches the label
  // the user confirmed: nothing was deleted, and App must refresh the poisoned snapshot.
  it('reports a refused mismatched removal as a mismatch', async () => {
    installApi({
      deleteAppleMusic: vi
        .fn<Api['deleteAppleMusic']>()
        .mockRejectedValue(
          new Error("Error invoking remote method 'applemusic:delete': applemusic-delete-mismatch"),
        ),
    })
    const reportOldCopyRemoveFailure = vi.fn()
    const a = track('a')
    const { flows, opened } = setup([], { reportOldCopyRemoveFailure })
    await flows.askCleanUp(a, { originalPath: null, superseded: [], staleMusicCopy: stale })
    opened[0].onConfirm()
    await waitFor(() => expect(reportOldCopyRemoveFailure).toHaveBeenCalledWith('a', true))
  })

  // Trashing the original of a conversion left the row on it, and the editor, the player and
  // every probe kept asking for a file that is gone. It follows the converted copy.
  it('moves the row to its converted copy once its original is trashed', async () => {
    installApi({
      trashFiles: oneByOne(vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })),
      keepsTrash: vi.fn().mockResolvedValue(true),
    })
    const updateTrack = vi.fn()
    const a = track('a', { status: 'done', outputPath: '/out/Artist - a.aiff' })
    const { flows, opened } = setup([a], { updateTrack })
    await flows.askCleanUp(a, { originalPath: '/a.wav', superseded: [], staleMusicCopy: null })
    opened[0].onConfirm()
    await waitFor(() =>
      expect(updateTrack).toHaveBeenCalledWith('a', {
        originalTrashed: true,
        inputPath: '/out/Artist - a.aiff',
        fileName: 'Artist - a',
        movedFrom: ['/a.wav'],
        lengthUnread: true,
      }),
    )
  })

  it('takes no record from a copy someone replaced before its original went', async () => {
    const fileIdentity = vi.fn().mockResolvedValue('1:2')
    installApi({
      trashFiles: oneByOne(vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })),
      keepsTrash: vi.fn().mockResolvedValue(true),
      fileIdentity,
    })
    const outputBaked = { noise: { value: 'medium' as const, at: 1 } }
    const moved = async (outputIdentity: string) => {
      const updateTrack = vi.fn()
      const a = track('a', {
        status: 'done',
        outputPath: '/out/Artist - a.aiff',
        outputIdentity,
        outputBaked,
      })
      const { flows, opened } = setup([a], { updateTrack })
      await flows.askCleanUp(a, { originalPath: '/a.wav', superseded: [], staleMusicCopy: null })
      opened[0].onConfirm()
      await waitFor(() => expect(updateTrack).toHaveBeenCalled())
      return updateTrack.mock.calls[0][1].inputBaked
    }
    expect(await moved('1:1')).toEqual({})
    expect(await moved('1:2')).toEqual(outputBaked)
    // A NAS or USB disk mounted again can come back under another device number.
    fileIdentity.mockResolvedValue('9:1')
    expect(await moved('1:1')).toEqual(outputBaked)
    fileIdentity.mockResolvedValue('9:2')
    expect(await moved('1:1')).toEqual(outputBaked)
    fileIdentity.mockRejectedValue(new Error('EIO'))
    expect(await moved('1:1')).toEqual(outputBaked)
    expect(fileIdentity).toHaveBeenCalledWith('/out/Artist - a.aiff')
  })

  // The cut placed after the conversion never reached the copy and cannot: its seconds were
  // chosen on the original that just went. Said, or the DJ believes it is still waiting.
  it('says so when a cut placed after the conversion goes with the original', async () => {
    installApi({
      trashFiles: oneByOne(vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })),
      keepsTrash: vi.fn().mockResolvedValue(true),
    })
    const cut = track('a', {
      status: 'done',
      outputPath: '/out/Artist - a.aiff',
      trim: { startSec: 3 },
    })
    const done = { ...cut, processedSignature: trackSignature(cut) }
    const ask = async (t: TrackItem) => {
      const onTrimDropped = vi.fn()
      const onTrimBaked = vi.fn()
      const refreshLength = vi.fn()
      const updateTrack = vi.fn()
      const { flows, opened } = setup([t], {
        updateTrack,
        onTrimDropped,
        onTrimBaked,
        refreshLength,
      })
      await flows.askCleanUp(t, { originalPath: '/a.wav', superseded: [], staleMusicCopy: null })
      opened[0].onConfirm()
      await waitFor(() => expect(updateTrack).toHaveBeenCalled())
      expect(refreshLength).toHaveBeenCalledExactlyOnceWith('a', '/out/Artist - a.aiff')
      // The cut in the copy, whatever was staged since: a song's place on its side moves by it.
      expect(onTrimBaked).toHaveBeenCalledExactlyOnceWith('a', { startSec: 3 })
      return onTrimDropped
    }
    expect(await ask({ ...done, trim: { startSec: 5 } })).toHaveBeenCalledExactlyOnceWith(done.id)
    expect(await ask(done)).not.toHaveBeenCalled()
  })

  // Asking for the copy takes a stat, and a cut placed meanwhile was cleared without a word.
  it('says so when the cut was placed while the copy was being looked at', async () => {
    let answer: (identity: string) => void = () => {}
    const fileIdentity = vi.fn(() => new Promise<string>((resolve) => (answer = resolve)))
    installApi({
      trashFiles: oneByOne(vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })),
      keepsTrash: vi.fn().mockResolvedValue(true),
      fileIdentity,
    })
    const cut = track('a', {
      status: 'done',
      outputPath: '/out/Artist - a.aiff',
      outputIdentity: '1:1',
      outputBaked: { noise: { value: 'medium', at: 1 } },
      trim: { startSec: 3 },
    })
    const done = { ...cut, processedSignature: trackSignature(cut) }
    const rows = [done]
    const onTrimDropped = vi.fn()
    const { flows, opened } = setup(rows, { onTrimDropped })
    await flows.askCleanUp(done, { originalPath: '/a.wav', superseded: [], staleMusicCopy: null })
    opened[0].onConfirm()
    await waitFor(() => expect(fileIdentity).toHaveBeenCalled())
    rows[0] = { ...done, trim: { startSec: 5 } }
    answer('1:1')
    await waitFor(() => expect(onTrimDropped).toHaveBeenCalledExactlyOnceWith(done.id))
  })

  it('moves a row whose file the old library copy took with it to its converted copy', async () => {
    installApi({
      trashFiles: oneByOne(vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })),
      keepsTrash: vi.fn().mockResolvedValue(true),
      deleteAppleMusic: vi
        .fn<Api['deleteAppleMusic']>()
        .mockResolvedValue({ outcome: 'deleted', location: '/a.wav' }),
    })
    const updateTrack = vi.fn()
    const a = track('a', { status: 'done', outputPath: '/out/Artist - a.aiff' })
    const { flows, opened } = setup([a], { updateTrack })
    await flows.askCleanUp(a, { originalPath: null, superseded: [], staleMusicCopy: stale })
    opened[0].onConfirm()
    await waitFor(() =>
      expect(updateTrack).toHaveBeenCalledWith(
        'a',
        expect.objectContaining({ inputPath: '/out/Artist - a.aiff' }),
      ),
    )
  })

  // With Music's "copy files to the Media folder" off, the old entry's file can BE the
  // original listed beside it. Removing the entry already sent that file to the Trash,
  // so trashing it again would fail on a missing file and report a false error.
  it('does not trash the original again when the old library copy was that same file', async () => {
    const trashFile = vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })
    installApi({
      trashFiles: oneByOne(trashFile),
      keepsTrash: vi.fn().mockResolvedValue(true),
      deleteAppleMusic: vi
        .fn<Api['deleteAppleMusic']>()
        .mockResolvedValue({ outcome: 'deleted', location: '/a.wav' }),
    })
    const updateTrack = vi.fn()
    const a = track('a', { status: 'done' })
    const { flows, opened } = setup([a], { updateTrack })
    await flows.askCleanUp(a, {
      originalPath: '/a.wav',
      superseded: [],
      staleMusicCopy: stale,
    })
    opened[0].onConfirm()
    await waitFor(() => expect(updateTrack).toHaveBeenCalledWith('a', { originalTrashed: true }))
    expect(trashFile).not.toHaveBeenCalled()
  })
})

describe('useConfirmFlows single-track overwrite', () => {
  // Overwriting one source in place is exactly as destructive as overwriting many — the
  // original is unlinked, not trashed. The batch path already confirms; the single path
  // must not fire straight into the conversion just because only one track is selected,
  // or the same irreversible write behaves differently by selection size.
  it('confirms before an in-place single-track convert', () => {
    const { flows, opened } = setup([track('a')])
    const run = vi.fn()
    flows.askConvertOne(run, { destination: 'overwrite' })
    expect(opened[0].destructive).toBe(true)
    expect(run).not.toHaveBeenCalled()
    opened[0].onConfirm()
    expect(run).toHaveBeenCalledTimes(1)
  })

  // Overwrite is a choice made once in Settings. Asking again on every ⌘⏎ through a crate
  // stopped the flow at each track (and Enter, on Cancel, ended it); once the user has
  // confirmed it this session, the next converts go straight through.
  it('asks once per session before overwriting, not on every track', () => {
    const { flows, opened } = setup([track('a'), track('b')])
    const first = vi.fn()
    flows.askConvertOne(first, { destination: 'overwrite', track: track('a') })
    opened[0].onConfirm()
    const second = vi.fn()
    flows.askConvertOne(second, { destination: 'overwrite', track: track('b') })
    expect(opened).toHaveLength(1)
    expect(second).toHaveBeenCalledTimes(1)
  })

  // Cancelling is not consent: the next convert asks again.
  it('asks again after the overwrite prompt was cancelled', () => {
    const { flows, opened } = setup([track('a')])
    flows.askConvertOne(vi.fn(), { destination: 'overwrite', track: track('a') })
    flows.askConvertOne(vi.fn(), { destination: 'overwrite', track: track('a') })
    expect(opened).toHaveLength(2)
  })

  // Every non-overwrite destination only writes new files, so a single convert there stays
  // one action with no dialog — the confirmation is reserved for the irreversible case.
  it('fires straight through for a non-overwrite single-track convert', () => {
    const { flows, opened } = setup([track('a')])
    const run = vi.fn()
    flows.askConvertOne(run, { destination: 'beside' })
    expect(opened).toHaveLength(0)
    expect(run).toHaveBeenCalledTimes(1)
  })

  // With no one-shot destination override the live setting decides, exactly as the batch
  // path resolves it — an overwrite setting must still confirm a single convert.
  it('confirms a single convert when the overwrite setting is on and no override is given', () => {
    const { flows, opened } = setup([track('a')], {
      settings: { overwriteOriginal: true } as Settings,
    })
    const run = vi.fn()
    flows.askConvertOne(run)
    expect(opened[0].destructive).toBe(true)
    expect(run).not.toHaveBeenCalled()
  })
})

// The MP3 question is about the master a Replace retires under "Never". A copy out of the
// library leaves the master where it is, so asking about losing it would be a false alarm.
describe('useConfirmFlows single library track to MP3', () => {
  const never = { backupPolicy: 'never' } as Settings
  const rb = track('a', { inputPath: '/m/a.aiff', programs: ['rekordbox'] })
  beforeEach(() => installApi())

  it('copies next to the original without asking about the master', () => {
    const { flows, opened } = setup([rb], { settings: never })
    const run = vi.fn()
    flows.askConvertOne(run, { destination: 'beside', track: rb, format: 'mp3' })
    expect(opened).toHaveLength(0)
    expect(run).toHaveBeenCalledWith(undefined)
  })

  it('asks before Replace in library retires the master for an MP3', () => {
    const { flows, opened } = setup([rb], { settings: never })
    const run = vi.fn()
    flows.askConvertOne(run, { destination: 'library', track: rb, format: 'mp3' })
    expect(opened).toHaveLength(1)
    expect(run).not.toHaveBeenCalled()
    opened[0].onConfirm()
    expect(run).toHaveBeenCalledWith(true)
  })
})

// The run the dialogs read must be the one the job sends: a pick carried from a loose track
// (Edit the original) lands a library track's copy next to the original, so the facets the run
// reads are the copy's, not the pick's.
describe('trackRun for a library track copied out', () => {
  beforeEach(() => installApi())

  it('reads the copy next to the original from a carried Edit the original pick', () => {
    const rb = track('a', { inputPath: '/m/a.aiff', programs: ['rekordbox'] })
    const run = trackRun(
      rb,
      {
        format: 'mp3',
        destination: 'overwrite',
        normalize: undefined,
        declick: undefined,
        keepMp3: false,
        loose: false,
      },
      null,
    )
    expect(run.write).toMatchObject({ library: false, inSourceFolder: true, overwrites: false })
    expect(run.copiesToFolder).toBe(true)
  })
})

describe('useConfirmFlows do not ask again', () => {
  // The two convert warnings guard files on disk, so they stay, but a DJ who has read them
  // once must be able to stop seeing them for good, across restarts.
  it('saves that the overwrite warning is silenced when confirmed with the box ticked', () => {
    const saveSettings = vi.fn()
    const { flows, opened } = setup([track('a')], { saveSettings })
    flows.askConvertOne(vi.fn(), { destination: 'overwrite', track: track('a') })
    expect(opened[0].dontAskAgainLabel).toBe("Don't ask again")
    opened[0].onConfirm(true)
    expect(saveSettings).toHaveBeenCalledWith({ silenceInPlaceWarning: true })
  })

  // Ticking the box and then backing out is not consent to anything.
  it('saves nothing when the box is not ticked on confirm', () => {
    const saveSettings = vi.fn()
    const { flows, opened } = setup([track('a')], { saveSettings })
    flows.askConvertOne(vi.fn(), { destination: 'overwrite', track: track('a') })
    opened[0].onConfirm(false)
    expect(saveSettings).not.toHaveBeenCalled()
  })

  // Silenced in an earlier session means the saved setting alone decides, no session memory.
  it('runs an overwrite convert without asking once its warning is silenced', () => {
    const { flows, opened } = setup([track('a')], {
      settings: { silenceInPlaceWarning: true } as Settings,
    })
    const run = vi.fn()
    flows.askConvertOne(run, { destination: 'overwrite', track: track('a') })
    expect(opened).toHaveLength(0)
    expect(run).toHaveBeenCalledTimes(1)
  })

  // Silencing the overwrite warning must not hide the quality-loss one: they warn of
  // different damage.
  it('still asks about a lossy re-encode when only the overwrite warning is silenced', () => {
    const mp3 = track('m', { inputPath: '/m.mp3', fileName: 'm.mp3', trim: { startSec: 1 } })
    const { flows, opened } = setup([mp3], {
      settings: { silenceInPlaceWarning: true, outputDir: '/' } as Settings,
    })
    const run = vi.fn()
    flows.askConvertOne(run, { track: mp3, format: 'source' })
    expect(opened).toHaveLength(1)
    expect(run).not.toHaveBeenCalled()
  })

  it('saves the lossy warning as silenced on its own key', () => {
    const saveSettings = vi.fn()
    const mp3 = track('m', { inputPath: '/m.mp3', fileName: 'm.mp3', trim: { startSec: 1 } })
    const { flows, opened } = setup([mp3], { saveSettings, settings: inOutputFolder })
    flows.askConvertOne(vi.fn(), { track: mp3, format: 'source' })
    opened[0].onConfirm(true)
    expect(saveSettings).toHaveBeenCalledWith({ silenceLossyWarning: true })
  })

  it('skips the batch overwrite dialog once silenced and saves the choice when ticked', () => {
    const saveSettings = vi.fn()
    const a = track('a')
    const asked = setup([a], { saveSettings, settings: { overwriteOriginal: true } as Settings })
    asked.flows.askConvertAll([a])
    asked.opened[0].onConfirm(true)
    expect(saveSettings).toHaveBeenCalledWith({ silenceInPlaceWarning: true })
    const silenced = setup([a], {
      settings: { overwriteOriginal: true, silenceInPlaceWarning: true } as Settings,
    })
    silenced.flows.askConvertAll([a])
    expect(silenced.opened).toHaveLength(0)
  })
})

describe('useConfirmFlows lossy in-place re-encode', () => {
  // 'source' on an .mp3 resolves to mp3 and formatMatchesInput calls that in-place —
  // with normalize active planConversion loses copyOk and re-encodes the only copy,
  // permanently degrading it. The user asked to keep the file's format, not to have it
  // silently quality-downgraded, so this must ask before firing, exactly like overwrite.
  it('confirms a batch convert that would re-encode an mp3 in place under source with normalize on', () => {
    const mp3 = track('a', { inputPath: '/a.mp3', fileName: 'a.mp3' })
    const { flows, opened } = setup([mp3], { settings: inOutputFolder })
    flows.askConvertAll([mp3], 'source', {
      mode: 'peak',
      targetLufs: -14,
      truePeakDb: -1,
      peakDb: -1,
    })
    expect(opened[0].destructive).toBe(true)
  })

  // Same in-place mp3 rewrite, but nothing alters the samples: planConversion keeps
  // copyOk and just stream-copies + rewrites tags, so there is no quality loss to warn
  // about and the batch must fire straight through like any non-destructive convert.
  it('does not confirm a batch convert of an in-place mp3 under source with no filters active', () => {
    const mp3 = track('a', { inputPath: '/a.mp3', fileName: 'a.mp3' })
    const { flows, opened } = setup([mp3], { settings: inOutputFolder })
    flows.askConvertAll([mp3], 'source')
    expect(opened).toHaveLength(0)
  })

  // A .wav has no lossy generation to lose, so even in place with a filter running it
  // must not trip the mp3-only warning.
  it('does not confirm a batch convert of an in-place wav under source with normalize on', () => {
    const wav = track('a', { inputPath: '/a.wav', fileName: 'a.wav' })
    const { flows, opened } = setup([wav], { settings: inOutputFolder })
    flows.askConvertAll([wav], 'source', {
      mode: 'peak',
      targetLufs: -14,
      truePeakDb: -1,
      peakDb: -1,
    })
    expect(opened).toHaveLength(0)
  })

  // A trim counts as an active filter exactly like normalize: it also forces
  // planConversion off the stream-copy path (see reapply.ts's declick/normalize
  // comment on what "alters samples" means for copyOk).
  it('confirms a single convert that would re-encode an mp3 in place under source with a trim staged', () => {
    const mp3 = track('a', { inputPath: '/a.mp3', fileName: 'a.mp3', trim: { startSec: 1 } })
    const { flows, opened } = setup([mp3], { settings: inOutputFolder })
    const run = vi.fn()
    flows.askConvertOne(run, { track: mp3, format: 'source' })
    expect(opened[0].destructive).toBe(true)
    expect(run).not.toHaveBeenCalled()
  })

  // A concrete mp3 pick under overwrite is the same in-place lossy re-encode as
  // 'source' resolving to mp3 — the warning must fire either way the format got there.
  // The lossy-specific wording wins over the generic overwrite dialog here: only it
  // names the actual risk (a lossy generation lost), which the plain "replaced and
  // cannot be recovered" copy never mentions.
  it('confirms a single convert that would re-encode an mp3 in place under overwrite with declick on, with the lossy wording', () => {
    const mp3 = track('a', { inputPath: '/a.mp3', fileName: 'a.mp3' })
    const { flows, opened } = setup([mp3], { settings: { overwriteOriginal: true } as Settings })
    const run = vi.fn()
    flows.askConvertOne(run, {
      track: mp3,
      format: 'mp3',
      declick: { mode: 'standard', noise: 'off' },
    })
    expect(opened[0].destructive).toBe(true)
    expect(opened[0].title).toBe('Re-encode the lossy original?')
    expect(run).not.toHaveBeenCalled()
  })

  // The editor reports no format until the user picks one by hand, so App passes undefined
  // on the common path. The file still converts under the Settings format, and with
  // 'source' a trimmed mp3 is re-encoded in place: Convert all warned, the single convert
  // of the very same track did not.
  it('confirms a single convert with no format pick when the Settings format re-encodes an mp3 in place', () => {
    const mp3 = track('a', { inputPath: '/a.mp3', fileName: 'a.mp3', trim: { startSec: 1 } })
    const { flows, opened } = setup([mp3], {
      settings: { overwriteOriginal: false, outputFormat: 'source', outputDir: '/' } as Settings,
    })
    const run = vi.fn()
    flows.askConvertOne(run, { track: mp3 })
    expect(opened[0].destructive).toBe(true)
    expect(run).not.toHaveBeenCalled()
  })

  // The lossy re-encode changes the audio, so under the default backup policy the original
  // is kept and can be restored. Saying it "cannot be undone" scared users off a safe step.
  it('says the original is backed up when the backup policy keeps it', () => {
    const mp3 = track('a', { inputPath: '/a.mp3', fileName: 'a.mp3', trim: { startSec: 1 } })
    const { flows, opened } = setup([mp3], { settings: inOutputFolder })
    flows.askConvertOne(vi.fn(), { track: mp3, format: 'source' })
    expect(opened[0].message).toMatch(/backup/i)
    expect(opened[0].message).not.toMatch(/cannot be undone/i)
  })

  it('says the re-encode cannot be undone when no backup is kept', () => {
    const mp3 = track('a', { inputPath: '/a.mp3', fileName: 'a.mp3', trim: { startSec: 1 } })
    const { flows, opened } = setup([mp3], {
      settings: { overwriteOriginal: false, backupPolicy: 'never', outputDir: '/' } as Settings,
    })
    flows.askConvertOne(vi.fn(), { track: mp3, format: 'source' })
    expect(opened[0].message).toMatch(/cannot be undone/i)
  })

  // No filter, no warning: a plain in-place mp3 convert is a byte copy, and the single
  // path must stay one-click just as it does for any other non-destructive convert.
  it('does not confirm a single convert of an in-place mp3 under source with no filters active', () => {
    const mp3 = track('a', { inputPath: '/a.mp3', fileName: 'a.mp3' })
    const { flows, opened } = setup([mp3], { settings: inOutputFolder })
    const run = vi.fn()
    flows.askConvertOne(run, { track: mp3, format: 'source' })
    expect(opened).toHaveLength(0)
    expect(run).toHaveBeenCalledTimes(1)
  })

  // With nothing selected the editor reports no picks, so App passes normalize/declick
  // as undefined — exactly like processTrack falling back to settings.normalize when
  // the job carries none. A filter configured only in Settings degrades the file the
  // same as one chosen in the editor, so it must trip the same warning.
  it('confirms a batch convert-all with no picks when Settings normalize is on', () => {
    const mp3 = track('a', { inputPath: '/a.mp3', fileName: 'a.mp3' })
    const { flows, opened } = setup([mp3], {
      settings: {
        overwriteOriginal: false,
        outputDir: '/',
        normalize: { mode: 'peak', targetLufs: -14, truePeakDb: -1, peakDb: -1 },
      } as Settings,
    })
    flows.askConvertAll([mp3], 'source', undefined, undefined, undefined)
    expect(opened).toHaveLength(1)
    expect(opened[0].destructive).toBe(true)
  })

  // Same fallback, for declick instead of normalize, and through the single-convert path.
  it('confirms a single convert with no picks when Settings declick is on', () => {
    const mp3 = track('a', { inputPath: '/a.mp3', fileName: 'a.mp3' })
    const { flows, opened } = setup([mp3], {
      settings: {
        overwriteOriginal: false,
        outputDir: '/',
        declick: { mode: 'standard', noise: 'off' },
      } as Settings,
    })
    const run = vi.fn()
    flows.askConvertOne(run, { track: mp3, format: 'source' })
    expect(opened).toHaveLength(1)
    expect(opened[0].destructive).toBe(true)
    expect(run).not.toHaveBeenCalled()
  })

  // The deliberate exemption must survive the settings fallback: a track reading its
  // own prior in-place export skips the filter (it is already baked in and won't run
  // again), even when Settings still has normalize turned on globally.
  it('does not confirm when the track reads its own export, even with Settings normalize on', () => {
    const mp3 = track('a', {
      inputPath: '/a.mp3',
      fileName: 'a.mp3',
      outputPath: '/a.mp3',
      status: 'done',
      processedNormalize: { mode: 'peak', targetLufs: -14, truePeakDb: -1, peakDb: -1 },
      inputBaked: {
        normalize: {
          value: { mode: 'peak', targetLufs: -14, truePeakDb: -1, peakDb: -1 },
          at: 1,
        },
      },
    })
    const { flows, opened } = setup([mp3], {
      settings: {
        overwriteOriginal: false,
        outputDir: '/',
        normalize: { mode: 'peak', targetLufs: -14, truePeakDb: -1, peakDb: -1 },
      } as Settings,
    })
    flows.askConvertAll([mp3], 'source', undefined, undefined, undefined)
    expect(opened).toHaveLength(0)
  })

  // With keep on and a filter running, the UI's "convert to AIFF" is actually an
  // mp3-to-mp3 re-encode over the original: the generational-loss dialog must fire
  // even though the batch format says aiff.
  it('confirms a keep-mp3 batch whose filter forces a lossy re-encode', () => {
    const mp3 = track('a', { inputPath: '/a.mp3', fileName: 'a.mp3' })
    const { flows, opened } = setup([mp3], {
      settings: {
        outputFormat: 'aiff',
        keepMp3Sources: true,
        overwriteOriginal: false,
        outputDir: '/',
        normalize: { mode: 'peak', targetLufs: -14, truePeakDb: -1, peakDb: -1 },
      } as Settings,
    })
    flows.askConvertAll([mp3])
    expect(opened).toHaveLength(1)
    expect(opened[0].destructive).toBe(true)
  })

  // Without the setting, the same batch writes a fresh AIFF and never touches the
  // original: nothing to confirm. The contrast pins the warning to the rule, not the filter.
  it('does not confirm the same batch with keep mp3 off', () => {
    const mp3 = track('a', { inputPath: '/a.mp3', fileName: 'a.mp3' })
    const { flows, opened } = setup([mp3], {
      settings: {
        outputFormat: 'aiff',
        keepMp3Sources: false,
        overwriteOriginal: false,
        outputDir: '/',
        normalize: { mode: 'peak', targetLufs: -14, truePeakDb: -1, peakDb: -1 },
      } as Settings,
    })
    flows.askConvertAll([mp3])
    expect(opened).toHaveLength(0)
  })

  // The dial the user set on THIS track counts as an active filter exactly like the
  // batch pick and the Settings default already do above. hasActiveFilters asks
  // `normalize ?? settings?.normalize` and never looks at track.normalize, so a track
  // carrying its own normalization reads as filter-free: planConversion will still lose
  // copyOk and re-encode the mp3 in place, but the warning that exists to catch exactly
  // that never fires. The user loses a lossy generation on the only copy, unasked.
  it('confirms an in-place mp3 whose normalization was dialled on the track itself', () => {
    const mp3 = track('a', {
      inputPath: '/a.mp3',
      fileName: 'a.mp3',
      normalize: { mode: 'peak', targetLufs: -14, truePeakDb: -1, peakDb: -1 },
    })
    const { flows, opened } = setup([mp3], { settings: inOutputFolder })

    flows.askConvertAll([mp3], 'source')

    expect(opened[0]?.destructive).toBe(true)
  })

  // Same for the click repair: it alters samples the same way, so the track's own
  // declick has to reach the check too.
  it('confirms an in-place mp3 whose declick was dialled on the track itself', () => {
    const mp3 = track('a', {
      inputPath: '/a.mp3',
      fileName: 'a.mp3',
      declick: { mode: 'strong', noise: 'off' },
    })
    const { flows, opened } = setup([mp3], { settings: inOutputFolder })

    flows.askConvertAll([mp3], 'source')

    expect(opened[0]?.destructive).toBe(true)
  })

  // An iTunes purchase is AAC inside an .m4a, as lossy as an MP3, and a filter re-encodes
  // it over the only copy just the same. The extension can't tell AAC from ALAC, so the
  // flow asks the file what it holds before deciding.
  describe('an .m4a under a filter', () => {
    const normalize = { mode: 'peak' as const, targetLufs: -14, truePeakDb: -1, peakDb: -1 }

    it('asks before a batch re-encodes an AAC .m4a in place', async () => {
      installApi({ properties: vi.fn().mockResolvedValue({ codec: 'aac' }) })
      const m4a = track('a', { inputPath: '/a.m4a', fileName: 'a.m4a' })
      const { flows, opened } = setup([m4a], { settings: inOutputFolder })
      flows.askConvertAll([m4a], 'source', normalize)
      await waitFor(() => expect(opened).toHaveLength(1))
      expect(opened[0].destructive).toBe(true)
      expect(opened[0].title).toBe('Re-encode the lossy original?')
    })

    it('asks before a single convert re-encodes an AAC .m4a in place', async () => {
      installApi({ properties: vi.fn().mockResolvedValue({ codec: 'aac' }) })
      const m4a = track('a', { inputPath: '/a.m4a', fileName: 'a.m4a', trim: { startSec: 1 } })
      const { flows, opened } = setup([m4a], { settings: inOutputFolder })
      const run = vi.fn()
      flows.askConvertOne(run, { track: m4a, format: 'source' })
      await waitFor(() => expect(opened).toHaveLength(1))
      expect(run).not.toHaveBeenCalled()
    })

    // ALAC is lossless: re-encoding it loses nothing, and calling it lossy would be false.
    it('converts an ALAC .m4a straight through', async () => {
      installApi({ properties: vi.fn().mockResolvedValue({ codec: 'alac' }) })
      const m4a = track('a', { inputPath: '/a.m4a', fileName: 'a.m4a', trim: { startSec: 1 } })
      const { flows, opened } = setup([m4a], { settings: inOutputFolder })
      const run = vi.fn()
      flows.askConvertOne(run, { track: m4a, format: 'source' })
      await waitFor(() => expect(run).toHaveBeenCalledTimes(1))
      expect(opened).toHaveLength(0)
    })
  })

  // The conversion keeps a track imported from Apple Music in its own format unless a
  // format was picked by hand, so a Music MP3 under an AIFF setting is rewritten in place
  // as an MP3. The warning has to see the same format, or that re-encode goes unasked.
  it('asks before re-encoding an Apple Music MP3 kept in its own format', () => {
    const mp3 = track('a', { inputPath: '/a.mp3', fileName: 'a.mp3', fromAppleMusic: true })
    const { flows, opened } = setup([mp3], { settings: { outputFormat: 'aiff' } as Settings })
    flows.askConvertAll([mp3], undefined, {
      mode: 'peak',
      targetLufs: -14,
      truePeakDb: -1,
      peakDb: -1,
    })
    expect(opened[0]?.destructive).toBe(true)
  })
})

// The overwrite prompt said the original "is replaced and cannot be recovered", but with
// the default backup policy Surco keeps a full copy first: the dialog scared users off a
// safe action and contradicted the backups panel. It has to say what the policy does.
describe('useConfirmFlows overwrite wording follows the backup policy', () => {
  function messageFor(backupPolicy: Settings['backupPolicy']): string {
    const { flows, opened } = setup([track('a')], {
      settings: { overwriteOriginal: true, backupPolicy } as Settings,
    })
    flows.askConvertOne(vi.fn())
    return String(opened[0].message)
  }

  it('says a backup is kept when every rewrite keeps one', () => {
    const message = messageFor('always')
    expect(message).toMatch(/backup/i)
    expect(message).not.toMatch(/cannot be recovered/i)
  })

  it('says only audio changes are backed up under that policy', () => {
    expect(messageFor('audioChanges')).toMatch(/only the tags/i)
  })

  it('keeps the warning that nothing comes back when no backup is kept', () => {
    expect(messageFor('never')).toMatch(/cannot be recovered/i)
  })
})

describe('useConfirmFlows two buttons', () => {
  beforeEach(() => installApi())
  const normalize = { mode: 'peak' as const, targetLufs: -14, truePeakDb: -1, peakDb: -1 }
  const rekordboxFlac = track('a', {
    inputPath: '/m/a.flac',
    fileName: 'a.flac',
    programs: ['rekordbox'],
  })

  // The output folder gets a copy of a loose MP3; the original is not touched, so no
  // re-encode of it to warn about.
  it('does not warn of a lossy re-encode for a loose MP3 copied to the output folder', () => {
    const mp3 = track('m', { inputPath: '/m/m.mp3', fileName: 'm.mp3', trim: { startSec: 1 } })
    const { flows, opened } = setup([mp3], { settings: { outputDir: '/out' } as Settings })
    const run = vi.fn()
    flows.askConvertOne(run, { track: mp3, format: 'source', destination: 'folder' })
    expect(opened).toHaveLength(0)
    expect(run).toHaveBeenCalledTimes(1)
  })

  // A library MP3 is updated where it is whatever destination is picked, so a filter
  // re-encodes the only copy.
  it('warns of a lossy re-encode for a library MP3 with a filter on', () => {
    const mp3 = track('m', {
      inputPath: '/m/m.mp3',
      fileName: 'm.mp3',
      programs: ['traktor'],
      trim: { startSec: 1 },
    })
    const { flows, opened } = setup([mp3], { settings: { outputDir: '/out' } as Settings })
    flows.askConvertOne(vi.fn(), { track: mp3, destination: 'folder' })
    expect(opened[0]?.title).toBe('Re-encode the lossy original?')
  })

  // Edit the original is a destination; the library button has none, so it never asks that.
  it('does not ask the Edit the original question for a library track', () => {
    const { flows, opened } = setup([rekordboxFlac], {
      settings: { overwriteOriginal: true } as Settings,
    })
    const run = vi.fn()
    flows.askConvertOne(run, { track: rekordboxFlac, format: 'aiff', destination: 'overwrite' })
    expect(opened).toHaveLength(0)
    expect(run).toHaveBeenCalledTimes(1)
  })

  // With backups on the old file goes to Copias: nothing is lost, nothing to confirm.
  it('converts a library track to MP3 without asking while backups keep the original', () => {
    const { flows, opened } = setup([rekordboxFlac], {
      settings: { backupPolicy: 'audioChanges' } as Settings,
    })
    const run = vi.fn()
    flows.askConvertOne(run, { track: rekordboxFlac, format: 'mp3' })
    expect(opened).toHaveLength(0)
    expect(run).toHaveBeenCalledWith(undefined)
  })

  // Under "Never" nothing keeps the lossless master once the MP3 replaces it, and main
  // refuses the job unless it carries the DJ's yes.
  it('asks before an MP3 replaces a lossless library track under Never, and carries the yes', () => {
    const { flows, opened } = setup([rekordboxFlac], {
      settings: { backupPolicy: 'never' } as Settings,
    })
    const run = vi.fn()
    flows.askConvertOne(run, { track: rekordboxFlac, format: 'mp3' })
    expect(opened).toHaveLength(1)
    expect(opened[0].destructive).toBe(true)
    expect(String(opened[0].message)).toMatch(/MP3/)
    expect(run).not.toHaveBeenCalled()
    opened[0].onConfirm()
    expect(run).toHaveBeenCalledWith(true)
  })

  // A format picked by hand is one the job carries as picked, even when it is the Settings
  // format too: the dialog has to see the MP3 the job will write.
  it('asks under Never when MP3 is picked by hand and is also the Settings format', () => {
    const wav = track('w', { inputPath: '/m/w.wav', fileName: 'w.wav', programs: ['rekordbox'] })
    const { flows, opened } = setup([wav], {
      settings: { backupPolicy: 'never', outputFormat: 'mp3' } as Settings,
    })
    const run = vi.fn()
    flows.askConvertOne(run, { track: wav, format: 'mp3' })
    expect(opened).toHaveLength(1)
    opened[0].onConfirm()
    expect(run).toHaveBeenCalledWith(true)
  })

  // The dialog names the MP3 the run will really write, at the quality Settings pin.
  it('names the MP3 quality Settings pin, not a fixed 320 kbps', () => {
    const { flows, opened } = setup([rekordboxFlac], {
      settings: { backupPolicy: 'never', mp3Quality: 'v0' } as Settings,
    })
    flows.askConvertOne(vi.fn(), { track: rekordboxFlac, format: 'mp3' })
    expect(String(opened[0].message)).toContain('V0 MP3')
    expect(String(opened[0].message)).not.toContain('320')
  })

  it('does not ask under Never when the library track keeps its format', () => {
    const { flows, opened } = setup([rekordboxFlac], {
      settings: { backupPolicy: 'never' } as Settings,
    })
    const run = vi.fn()
    flows.askConvertOne(run, { track: rekordboxFlac, format: 'flac' })
    expect(opened).toHaveLength(0)
  })

  it('asks once for a batch that replaces lossless library tracks with MP3 under Never', () => {
    const { flows, opened, processAll } = setup([rekordboxFlac], {
      settings: { backupPolicy: 'never' } as Settings,
    })
    flows.askConvertAll([rekordboxFlac], 'mp3', undefined, 'library')
    expect(opened).toHaveLength(1)
    expect(processAll).not.toHaveBeenCalled()
    opened[0].onConfirm()
    expect(processAll).toHaveBeenCalledWith(
      [rekordboxFlac],
      'mp3',
      undefined,
      'library',
      undefined,
      false,
      true,
    )
  })

  // With no pick a selection of library tracks is copied next to the originals, as its menu
  // shows: the masters stay, so there is no loss to ask about.
  it('copies a library batch with no pick next to the originals without asking', () => {
    const { flows, opened, processAll } = setup([rekordboxFlac], {
      settings: { backupPolicy: 'never' } as Settings,
    })
    flows.askConvertAll([rekordboxFlac], 'mp3')
    expect(opened).toHaveLength(0)
    expect(processAll).toHaveBeenCalledWith(
      [rekordboxFlac],
      'mp3',
      undefined,
      'beside',
      undefined,
      false,
    )
  })

  // Beside a loose track the format picked is the loose one's: the library track stays FLAC.
  it('does not ask for a library track a mixed batch keeps in its own format', () => {
    const loose = track('b', { inputPath: '/m/b.wav', fileName: 'b.wav' })
    const { flows, opened, processAll } = setup([rekordboxFlac, loose], {
      settings: { backupPolicy: 'never' } as Settings,
    })
    flows.askConvertAll([rekordboxFlac, loose], 'mp3', normalize)
    expect(opened).toHaveLength(0)
    expect(processAll).toHaveBeenCalledTimes(1)
  })
})

// Main keeps a file a DJ program uses, or one whose library it could not read, out of the
// Trash. The flow then keeps that row, says why in one line, and goes on with the rest:
// no new dialog, since nothing irreversible happened.
describe('useConfirmFlows a file a program still uses', () => {
  const kept = (held: 'listed' | 'unverified') => ({ where: 'kept' as const, held })

  it('keeps the row of a file a program uses and says why', async () => {
    installApi({
      keepsTrash: vi.fn().mockResolvedValue(true),
      trashFiles: oneByOne(vi.fn<TrashOne>().mockResolvedValue(kept('listed'))),
    })
    const a = track('a')
    const onTrashKept = vi.fn()
    const { flows, removeTracks } = setup([a], { onTrashKept })
    await flows.askTrash([a])
    await waitFor(() => expect(removeTracks).toHaveBeenCalledWith([], true))
    expect(onTrashKept).toHaveBeenCalledWith(
      expect.anything(),
      'File kept, a DJ program uses it · Artist - a.wav',
    )
  })

  it('trashes the files nobody uses and says only how many were kept, whose rows have the reasons', async () => {
    const trashFile = vi.fn<TrashOne>(async (path) =>
      path === '/a.wav'
        ? { where: 'trash' }
        : path === '/d.wav'
          ? kept('unverified')
          : kept('listed'),
    )
    installApi({ keepsTrash: vi.fn().mockResolvedValue(true), trashFiles: oneByOne(trashFile) })
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => track(id))
    const onTrashKept = vi.fn()
    const { flows, removeTracks } = setup([a, b, c, d], { onTrashKept })
    await flows.askTrash([a, b, c, d])
    await waitFor(() => expect(removeTracks).toHaveBeenCalledWith(['a'], true))
    expect(onTrashKept).toHaveBeenCalledWith(expect.anything(), '3 files are still in their folder')
  })

  // The line goes and the rows stay, so each keeps its own reason.
  it('gives the row and the reason of each file kept, once what went is said', async () => {
    const trashFile = vi.fn<TrashOne>(async (path) =>
      path === '/a.wav' ? { where: 'surco', id: 'backup-a' } : kept('unverified'),
    )
    installApi({
      keepsTrash: vi.fn().mockResolvedValue(true),
      trashFiles: oneByOne(trashFile),
      trashHolds: vi.fn(async (paths: string[]) =>
        paths.map((p) => (p === '/c.wav' ? ('music' as const) : false)),
      ),
    })
    const [a, b, c] = ['a', 'b', 'c'].map((id) => track(id))
    const onTrashKept = vi.fn()
    const offerTrashUndo = vi.fn()
    const { flows } = setup([a, b, c], { onTrashKept, offerTrashUndo })
    await flows.askTrash([a, b, c])
    await waitFor(() => expect(onTrashKept).toHaveBeenCalledTimes(1))
    expect(onTrashKept.mock.calls[0][0]).toEqual([
      { id: 'c', path: '/c.wav', name: 'Artist - c.wav', held: 'music' },
      { id: 'b', path: '/b.wav', name: 'Artist - b.wav', held: 'unverified' },
    ])
    // The Undo of what went would take its place in the line.
    expect(offerTrashUndo.mock.invocationCallOrder[0]).toBeLessThan(
      onTrashKept.mock.invocationCallOrder[0],
    )
  })

  // Read in the dialog a moment ago, the line would say it twice. The row still has it after.
  it('notes on its row a file the dialog already said would stay, with nothing in the line', async () => {
    installApi({
      keepsTrash: vi.fn().mockResolvedValue(true),
      trashFiles: oneByOne(vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })),
      trashHolds: vi.fn(async (paths: string[]) =>
        paths.map((p) => (p === '/a.wav' ? ('listed' as const) : false)),
      ),
    })
    const [a, b] = ['a', 'b'].map((id) => track(id))
    const onTrashKept = vi.fn()
    const { flows, opened } = setup([a, b], { onTrashKept })
    await flows.askTrash([a, b], { alwaysAsk: true })
    opened[0].onConfirm()
    await waitFor(() =>
      expect(onTrashKept).toHaveBeenCalledWith(
        [{ id: 'a', path: '/a.wav', name: 'Artist - a.wav', held: 'listed' }],
        '',
      ),
    )
  })

  // Following the copy asks the disk, so it lands after the note of the file that stayed.
  it('leaves the note of the file that stayed when the original beside it goes', async () => {
    const stayed: TrackOutcome = {
      key: 'trashKeptListed',
      tone: 'warn',
      params: { name: 'a.wav', path: '/old/a.wav' },
    }
    const rows = [
      track('a', { status: 'done', outputPath: '/out/a.aiff', replacesPath: '/old/a.wav' }),
    ]
    installApi({
      keepsTrash: vi.fn().mockResolvedValue(true),
      trashFiles: oneByOne(
        vi.fn<TrashOne>(async (path) =>
          path === '/old/a.wav' ? kept('listed') : { where: 'trash' },
        ),
      ),
    })
    const updateTrack = vi.fn((id: string, patch: Partial<TrackItem>) => {
      const at = rows.findIndex((t) => t.id === id)
      rows[at] = { ...rows[at], ...patch }
    })
    const onTrashKept = vi.fn(() => updateTrack('a', { outcomes: [stayed] }))
    const { flows, opened } = setup(rows, { updateTrack, onTrashKept })
    await flows.askCleanUp(rows[0], {
      originalPath: '/a.wav',
      superseded: [{ trackId: 'a', path: '/old/a.wav' }],
      staleMusicCopy: null,
    })
    opened[0].onConfirm()
    await waitFor(() => expect(rows[0].inputPath).toBe('/out/a.aiff'))
    expect(rows[0].outcomes).toEqual([stayed])
  })

  // Its row would go on saying the file is there after a second try took it.
  it('takes the note back once a second try removes the previous file', async () => {
    installApi({
      trashFiles: oneByOne(vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })),
      keepsTrash: vi.fn().mockResolvedValue(true),
    })
    const level: TrackOutcome = { key: 'normalizeSkipped', tone: 'warn' }
    const a = track('a', {
      status: 'done',
      replacesPath: '/old/a.mp3',
      outcomes: [
        { key: 'trashKeptListed', tone: 'warn', params: { name: 'a.mp3', path: '/old/a.mp3' } },
        level,
      ],
    })
    const updateTrack = vi.fn()
    const { flows, opened } = setup([a], { updateTrack })
    await flows.askCleanUp(a, {
      originalPath: null,
      superseded: [{ trackId: 'a', path: '/old/a.mp3' }],
      staleMusicCopy: null,
    })
    opened[0].onConfirm()
    await waitFor(() =>
      expect(updateTrack).toHaveBeenCalledWith('a', {
        supersededTrashed: true,
        outcomes: [level],
      }),
    )
  })

  it('says nothing when every file went', async () => {
    installApi({
      keepsTrash: vi.fn().mockResolvedValue(true),
      trashFiles: oneByOne(vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })),
    })
    const a = track('a')
    const onTrashKept = vi.fn()
    const { flows, removeTracks } = setup([a], { onTrashKept })
    await flows.askTrash([a])
    await waitFor(() => expect(removeTracks).toHaveBeenCalledWith(['a'], true))
    expect(onTrashKept).not.toHaveBeenCalled()
  })

  // The dialog weighs what goes: counting a file main will keep promised a trash that does not
  // happen. It says how many stay instead, and only the rest is sent.
  it('counts only the files that go and says which stay', async () => {
    const trashFile = vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })
    installApi({
      keepsTrash: vi.fn().mockResolvedValue(true),
      trashFiles: oneByOne(trashFile),
      trashHolds: vi.fn(async (paths: string[]) =>
        paths.map((p) => (p === '/a.wav' ? ('listed' as const) : false)),
      ),
    })
    const [a, b, c] = ['a', 'b', 'c'].map((id) => track(id))
    const { flows, opened, removeTracks } = setup([a, b, c])
    await flows.askTrash([a, b, c], { alwaysAsk: true })
    expect(opened[0].title).toBe('Move 2 files to Trash?')
    expect(opened[0].message).toContain('“Artist - a.wav” stays. A DJ program uses it.')
    opened[0].onConfirm()
    await waitFor(() => expect(removeTracks).toHaveBeenCalledWith(['b', 'c'], true))
    expect(trashFile.mock.calls.map(([path]) => path)).toEqual(['/b.wav', '/c.wav'])
  })

  // Trashed, Music's entry would point at nothing: a file only Music plays stays like one a DJ
  // program lists, asked once for the whole selection.
  it('keeps a file Apple Music plays and says so', async () => {
    const trashFile = vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })
    const trashHolds = vi.fn(async (paths: string[]) => paths.map(() => 'music' as const))
    installApi({
      keepsTrash: vi.fn().mockResolvedValue(true),
      trashFiles: oneByOne(trashFile),
      trashHolds,
    })
    const a = track('a')
    const onTrashKept = vi.fn()
    const { flows, opened } = setup([a], { onTrashKept })
    await flows.askTrash([a])
    expect(opened).toHaveLength(0)
    expect(trashFile).not.toHaveBeenCalled()
    expect(trashHolds).toHaveBeenCalledTimes(1)
    expect(onTrashKept).toHaveBeenCalledWith(
      expect.anything(),
      'File kept, Apple Music uses it · Artist - a.wav',
    )
  })

  it('leaves a previous file Apple Music plays out of the clean-up', async () => {
    const trashFile = vi.fn<TrashOne>().mockResolvedValue({ where: 'trash' })
    const trashHolds = vi.fn(async (paths: string[]) =>
      paths.map((p) => (p === '/a.wav' ? ('music' as const) : false)),
    )
    installApi({
      trashFiles: oneByOne(trashFile),
      trashHolds,
      keepsTrash: vi.fn().mockResolvedValue(true),
    })
    const a = track('a', { status: 'done', replacesPath: '/old/a.mp3' })
    const updateTrack = vi.fn()
    const onTrashKept = vi.fn()
    const { flows, opened } = setup([a], { updateTrack, onTrashKept })
    await flows.askCleanUp(a, {
      originalPath: '/a.wav',
      superseded: [{ trackId: 'a', path: '/old/a.mp3' }],
      staleMusicCopy: null,
    })
    opened[0].onConfirm()
    await waitFor(() =>
      expect(onTrashKept).toHaveBeenCalledWith(
        expect.anything(),
        'File kept, Apple Music uses it · a.wav',
      ),
    )
    expect(trashFile.mock.calls.map(([path]) => path)).toEqual(['/old/a.mp3'])
    expect(trashHolds).toHaveBeenCalledTimes(1)
    expect(updateTrack).toHaveBeenCalledWith('a', { supersededTrashed: true })
  })

  it('leaves the clean-up offer standing for a previous file a program uses', async () => {
    const trashFile = vi.fn<TrashOne>(async (path) =>
      path === '/a.wav' ? kept('unverified') : { where: 'trash' },
    )
    installApi({ trashFiles: oneByOne(trashFile), keepsTrash: vi.fn().mockResolvedValue(true) })
    const a = track('a', { status: 'done', replacesPath: '/old/a.mp3' })
    const updateTrack = vi.fn()
    const onTrashKept = vi.fn()
    const { flows, opened } = setup([a], { updateTrack, onTrashKept })
    await flows.askCleanUp(a, {
      originalPath: '/a.wav',
      superseded: [{ trackId: 'a', path: '/old/a.mp3' }],
      staleMusicCopy: null,
    })
    opened[0].onConfirm()
    await waitFor(() =>
      expect(onTrashKept).toHaveBeenCalledWith(
        expect.anything(),
        'File kept, DJ programs not checked · a.wav',
      ),
    )
    expect(updateTrack).toHaveBeenCalledWith('a', { supersededTrashed: true })
    expect(updateTrack).not.toHaveBeenCalledWith('a', { originalTrashed: true })
  })
})

// A Music tab row leaves Music and the DJ libraries along with its file (main does that once
// the call names its entry), and Undo would bring the file back without those entries: so it
// always asks, never offers Undo, and is not held back ahead, since main takes its entries out
// instead of keeping the file for them.
describe('useConfirmFlows a Music tab row', () => {
  const musicRow = (id: string, over: Partial<TrackItem> = {}) =>
    track(id, { fromAppleMusic: true, musicPersistentId: `PID-${id}`, ...over })

  it('asks even when the file is recoverable and sends its Music entry once confirmed', async () => {
    const trashFiles = vi.fn<Api['trashFiles']>(async (files) =>
      files.map(() => ({ where: 'trash' as const })),
    )
    const trashHolds = vi.fn(async (paths: string[]) => paths.map(() => 'music' as const))
    installApi({ trashFiles, trashHolds, keepsTrash: vi.fn().mockResolvedValue(true) })
    const m = musicRow('m')
    const { flows, opened, removeTracks } = setup([m], { settings: keepsCopies })
    await flows.askTrash([m], { musicTab: true })
    expect(trashHolds).not.toHaveBeenCalled()
    expect(opened).toHaveLength(1)
    expect(trashFiles).not.toHaveBeenCalled()
    opened[0].onConfirm()
    expect(trashFiles).toHaveBeenCalledWith([
      { path: '/m.wav', permanentConfirmed: false, music: { persistentId: 'PID-m' } },
    ])
    await waitFor(() => expect(removeTracks).toHaveBeenCalledWith(['m'], true))
  })

  it('treats a row Surco added to Music but did not load from the Music tab as loose', async () => {
    const trashFiles = vi.fn<Api['trashFiles']>(async (files) =>
      files.map(() => ({ where: 'trash' as const })),
    )
    installApi({ trashFiles, keepsTrash: vi.fn().mockResolvedValue(true) })
    const a = track('a', { musicPersistentId: 'PID-a' })
    const { flows, opened } = setup([a], { settings: keepsCopies })
    await flows.askTrash([a], { musicTab: true })
    expect(opened).toHaveLength(0)
    expect(trashFiles).toHaveBeenCalledWith([{ path: '/a.wav', permanentConfirmed: false }])
  })

  it('reports a kept Music row as today and leaves it in the list', async () => {
    installApi({
      keepsTrash: vi.fn().mockResolvedValue(true),
      trashFiles: vi.fn<Api['trashFiles']>(async (files) =>
        files.map(() => ({ where: 'kept' as const, held: 'listed' as const })),
      ),
    })
    const m = musicRow('m')
    const onTrashKept = vi.fn()
    const { flows, opened, removeTracks } = setup([m], { onTrashKept })
    await flows.askTrash([m], { musicTab: true })
    opened[0].onConfirm()
    await waitFor(() => expect(removeTracks).toHaveBeenCalledWith([], true))
    expect(onTrashKept).toHaveBeenCalledWith(
      expect.anything(),
      'File kept, a DJ program uses it · Artist - m.wav',
    )
  })

  // rekordbox and Engine keep their row, so the daily case ends here: the entry left Music and
  // the file stays. A row left in the Music tab would stand for a track Music no longer has.
  it('drops a Music row whose entry left Music though its file stays, and says why it stays', async () => {
    installApi({
      keepsTrash: vi.fn().mockResolvedValue(true),
      trashFiles: vi.fn<Api['trashFiles']>(async (files) =>
        files.map(() => ({
          where: 'kept' as const,
          held: 'listed' as const,
          musicGone: true as const,
        })),
      ),
    })
    const m = musicRow('m')
    const onTrashKept = vi.fn()
    const onMusicEntriesRemoved = vi.fn()
    const { flows, opened, removeTracks } = setup([m], { onTrashKept, onMusicEntriesRemoved })
    await flows.askTrash([m], { musicTab: true })
    opened[0].onConfirm()
    await waitFor(() => expect(removeTracks).toHaveBeenCalledWith(['m'], true))
    expect(onTrashKept).toHaveBeenCalledWith(
      expect.anything(),
      'File kept, a DJ program uses it · Artist - m.wav',
    )
    expect(onMusicEntriesRemoved).toHaveBeenCalledTimes(1)
  })

  it('drops a Music row whose entry left Music before its trash failed, and reports the failure', async () => {
    installApi({
      keepsTrash: vi.fn().mockResolvedValue(true),
      trashFiles: vi.fn<Api['trashFiles']>(async (files) =>
        files.map(() => ({ where: 'failed' as const, musicGone: true as const })),
      ),
    })
    const m = musicRow('m')
    const reportTrashFailure = vi.fn()
    const { flows, opened, removeTracks } = setup([m], { reportTrashFailure })
    await flows.askTrash([m], { musicTab: true })
    opened[0].onConfirm()
    await waitFor(() => expect(removeTracks).toHaveBeenCalledWith(['m'], true))
    expect(reportTrashFailure).toHaveBeenCalledWith(m.inputPath, 'm', undefined)
  })

  it('refreshes the library membership once a Music row went, and not for loose files alone', async () => {
    installApi({
      keepsTrash: vi.fn().mockResolvedValue(true),
      trashHolds: vi.fn(async (paths: string[]) => paths.map(() => false as const)),
      trashFiles: vi.fn<Api['trashFiles']>(async (files) =>
        files.map(() => ({ where: 'trash' as const })),
      ),
    })
    const m = musicRow('m')
    const a = track('a')
    const onMusicEntriesRemoved = vi.fn()
    const first = setup([m], { onMusicEntriesRemoved })
    await first.flows.askTrash([m], { musicTab: true })
    first.opened[0].onConfirm()
    await waitFor(() => expect(onMusicEntriesRemoved).toHaveBeenCalledTimes(1))
    const loose = vi.fn()
    const second = setup([a], { onMusicEntriesRemoved: loose, settings: keepsCopies })
    await second.flows.askTrash([a], { musicTab: true })
    await waitFor(() => expect(second.removeTracks).toHaveBeenCalledWith(['a'], true))
    expect(loose).not.toHaveBeenCalled()
  })

  it('offers no Undo for a Music row kept in Backups, while a loose row beside it keeps its own', async () => {
    const trashFiles = vi.fn<Api['trashFiles']>(async (files) =>
      files.map(({ path }) => ({ where: 'surco' as const, id: `backup-${path}` })),
    )
    const trashHolds = vi.fn(async (paths: string[]) => paths.map(() => false as const))
    installApi({ trashFiles, trashHolds, keepsTrash: vi.fn().mockResolvedValue(false) })
    const m = musicRow('m', { inputPath: '/Volumes/NAS/m.wav' })
    const a = track('a', { inputPath: '/Volumes/NAS/a.wav' })
    const offerTrashUndo = vi.fn()
    const { flows, opened, removeTracks } = setup([m, a], {
      settings: keepsCopies,
      offerTrashUndo,
    })
    await flows.askTrash([m, a], { musicTab: true })
    expect(trashHolds).toHaveBeenCalledWith(['/Volumes/NAS/a.wav'])
    expect(opened).toHaveLength(1)
    expect(opened[0].title).toBe('Delete 2 tracks?')
    expect(opened[0].confirmLabel).toBe('Delete')
    expect(opened[0].message).toBe('')
    opened[0].onConfirm()
    expect(trashFiles).toHaveBeenCalledWith([
      {
        path: '/Volumes/NAS/m.wav',
        permanentConfirmed: false,
        music: { persistentId: 'PID-m' },
      },
      { path: '/Volumes/NAS/a.wav', permanentConfirmed: false },
    ])
    await waitFor(() => expect(removeTracks).toHaveBeenCalledWith(['m', 'a'], true))
    expect(offerTrashUndo).toHaveBeenCalledWith([
      { track: a, backupId: 'backup-/Volumes/NAS/a.wav' },
    ])
  })

  it('counts a loose row held ahead apart from a Music row, which still goes', async () => {
    const trashFiles = vi.fn<Api['trashFiles']>(async (files) =>
      files.map(() => ({ where: 'trash' as const })),
    )
    installApi({
      trashFiles,
      keepsTrash: vi.fn().mockResolvedValue(true),
      trashHolds: vi.fn(async (paths: string[]) => paths.map(() => 'listed' as const)),
    })
    const m = musicRow('m')
    const a = track('a')
    const { flows, opened } = setup([m, a])
    await flows.askTrash([m, a], { musicTab: true })
    expect(opened[0].title).toBe('Delete the track?')
    expect(opened[0].message).toBe('“Artist - a.wav” stays. A DJ program uses it.')
    opened[0].onConfirm()
    expect(trashFiles).toHaveBeenCalledWith([
      { path: '/m.wav', permanentConfirmed: false, music: { persistentId: 'PID-m' } },
    ])
  })

  // The call says it comes from the Music tab: the marks alone are not enough, since a loose
  // file or a DJ row whose path Music also plays carries them too, and there the Trash
  // must stay a Trash with its Undo.
  it('sends a row marked from Music as a loose file outside the Music tab, Undo included', async () => {
    const trashFiles = vi.fn<Api['trashFiles']>(async (files) =>
      files.map(({ path }) => ({ where: 'surco' as const, id: `backup-${path}` })),
    )
    const trashHolds = vi.fn(async (paths: string[]) => paths.map(() => false as const))
    installApi({ trashFiles, trashHolds, keepsTrash: vi.fn().mockResolvedValue(false) })
    const m = musicRow('m', { inputPath: '/Volumes/NAS/m.wav' })
    const offerTrashUndo = vi.fn()
    const { flows, opened } = setup([m], { settings: keepsCopies, offerTrashUndo })
    await flows.askTrash([m])
    expect(trashHolds).toHaveBeenCalledWith(['/Volumes/NAS/m.wav'])
    expect(opened).toHaveLength(0)
    expect(trashFiles).toHaveBeenCalledWith([
      { path: '/Volumes/NAS/m.wav', permanentConfirmed: false },
    ])
    await waitFor(() =>
      expect(offerTrashUndo).toHaveBeenCalledWith([
        { track: m, backupId: 'backup-/Volumes/NAS/m.wav' },
      ]),
    )
  })

  // Neither the Trash nor Backups gets the Music and DJ entries back, so the dialog promises
  // no way back: it names the tracks and its button says what it does.
  it('asks to delete the tracks with no word about a way back', async () => {
    installApi({ keepsTrash: vi.fn().mockResolvedValue(true) })
    const m = musicRow('m')
    const { flows, opened } = setup([m], { settings: keepsCopies })
    await flows.askTrash([m], { musicTab: true })
    expect(opened[0]).toMatchObject({
      title: 'Delete the track?',
      message: '',
      confirmLabel: 'Delete',
      destructive: true,
    })
  })

  // The click deletes for good on a disk with no Trash under «Never», and a dialog that kept
  // quiet about it is how a file was lost on 15/09.
  it('says a Music row on a disk with no Trash under Never is deleted for good', async () => {
    const m = musicRow('m', { inputPath: '/Volumes/NAS/m.wav' })
    const a = track('a', { inputPath: '/Volumes/NAS/a.wav' })
    installApi({
      keepsTrash: vi.fn().mockResolvedValue(false),
      trashHolds: vi.fn(async (paths: string[]) => paths.map(() => 'listed' as const)),
    })
    const { flows, opened } = setup([m, a], { settings: { backupPolicy: 'never' } as Settings })
    await flows.askTrash([m, a], { musicTab: true })
    expect(opened[0].title).toBe('Delete the track?')
    expect(opened[0].message).toBe(
      'This disk has no Trash and copies of originals are set to Never, so “Artist - m.wav” will be deleted for good. You won’t be able to get it back. “Artist - a.wav” stays. A DJ program uses it.',
    )
  })

  it('keeps today’s copy for a call from the Music tab with no Music row', async () => {
    installApi({ keepsTrash: vi.fn().mockResolvedValue(true) })
    const a = track('a')
    const { flows, opened } = setup([a])
    await flows.askTrash([a], { alwaysAsk: true, musicTab: true })
    expect(opened[0].title).toBe('Move file to Trash?')
    expect(opened[0].confirmLabel).toBe(i18n.t('confirm.trashConfirm'))
  })

  it('drops the Music row that went and keeps the one a program holds, saying why', async () => {
    installApi({
      keepsTrash: vi.fn().mockResolvedValue(true),
      trashFiles: vi.fn<Api['trashFiles']>(async (files) =>
        files.map(({ path }) =>
          path === '/m.wav'
            ? { where: 'trash' as const }
            : { where: 'kept' as const, held: 'listed' as const },
        ),
      ),
    })
    const m = musicRow('m')
    const n = musicRow('n')
    const onTrashKept = vi.fn()
    const { flows, opened, removeTracks } = setup([m, n], { onTrashKept })
    await flows.askTrash([m, n], { musicTab: true })
    expect(opened[0].title).toBe('Delete 2 tracks?')
    opened[0].onConfirm()
    await waitFor(() => expect(removeTracks).toHaveBeenCalledWith(['m'], true))
    expect(onTrashKept).toHaveBeenCalledWith(
      expect.anything(),
      'File kept, a DJ program uses it · Artist - n.wav',
    )
  })
})
