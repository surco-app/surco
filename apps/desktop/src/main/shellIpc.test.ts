import { beforeEach, describe, expect, it, vi } from 'vitest'

const openPath = vi.fn(async (_path: string) => '')
const trashItem = vi.fn(async (_path: string) => {})
const showItemInFolder = vi.fn((_path: string) => {})
const writeText = vi.fn((_text: string) => {})

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  clipboard: { writeText: (text: string) => writeText(text) },
  shell: {
    openPath: (path: string) => openPath(path),
    trashItem: (path: string) => trashItem(path),
    showItemInFolder: (path: string) => showItemInFolder(path),
  },
}))
vi.mock('electron-log/main', () => ({
  default: {
    warn: vi.fn(),
    transports: { file: { getFile: () => ({ path: '/logs/main.log' }) } },
  },
}))

// duplicateReplace pulls ffmpeg and the settings, which need a real Electron app.
vi.mock('./duplicateReplace', () => ({
  LIBRARY_ORDER: ['traktor', 'rekordbox', 'engine', 'virtualdj'],
}))

let keepsTrash = true
vi.mock('./trashSupport', () => ({ volumeKeepsTrash: () => keepsTrash }))

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ipcMain } from 'electron'
import type { LibraryRemoveOutcome } from '../shared/types'
import { fileIdentity } from './inplace'
import { setLibraryBackupRoot } from './libraryBackups'
import type { MediaAccess } from './mediaAccess'
import { configureBackupStore, configureOriginalKeeper } from './originalKeeper'
import { MUSIC_ANSWER_MS, registerShellIpc } from './shellIpc'

function handlerFor(channel: string): (e: unknown, ...args: unknown[]) => unknown {
  const call = (ipcMain.handle as ReturnType<typeof vi.fn>).mock.calls.find(
    ([ch]) => ch === channel,
  )
  if (!call) throw new Error(`no handler registered for ${channel}`)
  return call[1]
}

function fakeMediaAccess(allowed: string[]): MediaAccess {
  return {
    allow: vi.fn(),
    allowAll: vi.fn(),
    isAllowed: (path) => allowed.includes(path),
  }
}

const unused = async () => false
const free = async () => false as const

function trash(paths: string[], permanentConfirmed: unknown = false): Promise<unknown> {
  return handlerFor('shell:trash')(
    {},
    paths.map((path) => ({ path, permanentConfirmed })),
  ) as Promise<unknown>
}

beforeEach(() => {
  vi.clearAllMocks()
  keepsTrash = true
  configureOriginalKeeper(null)
})

// shell:open/trash/reveal take a renderer-supplied path straight into an OS call —
// a compromised renderer could trash or launch any file the OS user can touch,
// not just a track this app actually knows about. mediaAccess already tracks
// every path the app has handed the renderer as a real track or conversion
// output (see mediaAccess.ts), so it's the allowlist to reuse here too.
describe('registerShellIpc — path allowlist', () => {
  it('refuses to open a path the app never handed to the renderer', async () => {
    registerShellIpc(fakeMediaAccess(['/music/allowed.wav']), unused, free)
    const result = await handlerFor('shell:open')({}, '/etc/passwd')
    expect(openPath).not.toHaveBeenCalled()
    expect(result).toMatch(/^SURCO_ERR:pathNotAllowed/)
  })

  it('refuses to trash a path the app never handed to the renderer', async () => {
    registerShellIpc(fakeMediaAccess(['/music/allowed.wav']), unused, free)
    expect(await trash(['/Users/me/Desktop/important.docx'])).toEqual([{ where: 'failed' }])
    expect(trashItem).not.toHaveBeenCalled()
  })

  it('refuses to reveal a path the app never handed to the renderer', async () => {
    registerShellIpc(fakeMediaAccess(['/music/allowed.wav']), unused, free)
    await handlerFor('shell:reveal')({}, '/Users/me/.ssh/id_rsa')
    expect(showItemInFolder).not.toHaveBeenCalled()
  })

  it('opens, trashes and reveals a path the app did hand to the renderer', async () => {
    registerShellIpc(fakeMediaAccess(['/music/allowed.wav']), unused, free)
    await handlerFor('shell:open')({}, '/music/allowed.wav')
    await trash(['/music/allowed.wav'])
    await handlerFor('shell:reveal')({}, '/music/allowed.wav')
    expect(openPath).toHaveBeenCalledWith('/music/allowed.wav')
    expect(trashItem).toHaveBeenCalledWith('/music/allowed.wav')
    expect(showItemInFolder).toHaveBeenCalledWith('/music/allowed.wav')
  })
})

// Move to Trash and Clean up the previous file act on a path the renderer names, and a DJ
// program that still lists the file would be left pointing at nothing. Main asks the
// libraries itself, so no renderer, stale or wrong, can trash a file a program uses; a library
// that cannot be read counts as using it.
describe('registerShellIpc — a file a program uses', () => {
  function held(hold: 'listed' | 'unverified' | false): string {
    const file = join(mkdtempSync(join(tmpdir(), 'surco-shell-held-')), 'a.wav')
    writeFileSync(file, 'audio')
    registerShellIpc(fakeMediaAccess([file]), unused, async (path) =>
      path === file ? hold : false,
    )
    return file
  }

  it.each(['listed', 'unverified'] as const)(
    'keeps a file a library answers %s for, and says why',
    async (hold) => {
      const file = held(hold)
      expect(await trash([file])).toEqual([{ where: 'kept', held: hold }])
      expect(existsSync(file)).toBe(true)
      expect(trashItem).not.toHaveBeenCalled()
    },
  )

  it('moves a file no library uses to the Trash as before', async () => {
    const file = held(false)
    expect(await trash([file])).toEqual([{ where: 'trash' }])
    expect(trashItem).toHaveBeenCalledWith(file)
  })
})

// A file only Apple Music plays is a library file too: trashed, Music's entry points at
// nothing. Music is asked once for the whole selection, never for each file, and a file it
// plays is refused by the trash itself, not only left out by the dialog.
describe('registerShellIpc — a file Apple Music uses', () => {
  function files(): [string, string, string] {
    const dir = mkdtempSync(join(tmpdir(), 'surco-shell-music-'))
    return ['music.wav', 'listed.wav', 'loose.wav'].map((name) => {
      const file = join(dir, name)
      writeFileSync(file, 'audio')
      return file
    }) as [string, string, string]
  }

  it('asks Music once for the files no DJ program holds, and says which it keeps', async () => {
    const [music, listed, loose] = files()
    const musicHolds = vi.fn(async (paths: string[]) => paths.map((p) => p === music))
    registerShellIpc(
      fakeMediaAccess([music, listed, loose]),
      unused,
      async (path) => (path === listed ? 'listed' : false),
      musicHolds,
    )
    expect(await handlerFor('shell:trashHolds')({}, [music, listed, loose])).toEqual([
      'music',
      'listed',
      false,
    ])
    expect(musicHolds).toHaveBeenCalledTimes(1)
    expect(musicHolds).toHaveBeenCalledWith([music, loose])
  })

  it('refuses to trash a file Music plays, and says why', async () => {
    const [music, , loose] = files()
    registerShellIpc(fakeMediaAccess([music, loose]), unused, free, async (paths) =>
      paths.map((p) => p === music),
    )
    await handlerFor('shell:trashHolds')({}, [music, loose])
    expect(await trash([music, loose])).toEqual([
      { where: 'kept', held: 'music' },
      { where: 'trash' },
    ])
    expect(existsSync(music)).toBe(true)
  })

  // Main refuses on its own word, never on what an earlier look found: a second look for
  // other files, or no look at all, must not let a file Music plays go, nor keep one it
  // stopped playing.
  it('asks Music itself when trashing, whatever looks came before', async () => {
    const [music, , loose] = files()
    let plays = new Set([music])
    const musicHolds = vi.fn(async (paths: string[]) => paths.map((p) => plays.has(p)))
    registerShellIpc(fakeMediaAccess([music, loose]), unused, free, musicHolds)
    await handlerFor('shell:trashHolds')({}, [music])
    await handlerFor('shell:trashHolds')({}, [loose])
    expect(await trash([music])).toEqual([{ where: 'kept', held: 'music' }])
    plays = new Set([loose])
    expect(await trash([loose])).toEqual([{ where: 'kept', held: 'music' }])
    expect(existsSync(loose)).toBe(true)
  })

  // The libraries answer each file in a turn of its own (a realpath, then a queue that lets
  // the loop turn every 10 ms): files asked one by one reached Music apart, and each became a
  // lookup of its own, one names dump each behind the Music limiter.
  it('asks Music once for a whole selection however the libraries answer it', async () => {
    const [a, b, c] = files()
    const musicHolds = vi.fn(async (paths: string[]) => paths.map(() => false))
    const turns = new Map([
      [a, 5],
      [b, 10],
      [c, 15],
    ])
    registerShellIpc(
      fakeMediaAccess([a, b, c]),
      unused,
      (path) => new Promise((resolve) => setTimeout(() => resolve(false), turns.get(path))),
      musicHolds,
    )
    expect(await trash([a, b, c])).toEqual([
      { where: 'trash' },
      { where: 'trash' },
      { where: 'trash' },
    ])
    expect(musicHolds).toHaveBeenCalledTimes(1)
    expect(musicHolds).toHaveBeenCalledWith([a, b, c])
  })

  // A hung Music answers only when its Apple Event times out, minutes later: the trash and its
  // dialog do not wait for it, and a file Music did not answer for goes, as the Trash gives it
  // back.
  it('does not wait on a Music that does not answer', async () => {
    const [music] = files()
    registerShellIpc(fakeMediaAccess([music]), unused, free, () => new Promise(() => {}))
    vi.useFakeTimers()
    try {
      const holds = handlerFor('shell:trashHolds')({}, [music])
      const trashed = trash([music])
      await vi.advanceTimersByTimeAsync(MUSIC_ANSWER_MS)
      expect(await holds).toEqual([false])
      expect(await trashed).toEqual([{ where: 'trash' }])
    } finally {
      vi.useRealTimers()
    }
  })

  // Music that cannot answer is no reason to keep a file: the trash can give it back, and a
  // Music closed for the day would otherwise keep every file it ever played.
  it('lets the trash go on when Music cannot answer', async () => {
    const [music] = files()
    registerShellIpc(fakeMediaAccess([music]), unused, free, async () => {
      throw new Error('Music timed out')
    })
    expect(await handlerFor('shell:trashHolds')({}, [music])).toEqual([false])
  })
})

// The trash and clean-up dialogs say "deleted for good" before the user confirms, under
// "Never" on a disk with no Trash. The confirmation travels with the call, and without
// it main refuses rather than delete a file the dialog promised to keep.
describe('registerShellIpc — a delete for good', () => {
  const stash = vi.fn(async () => null)

  function nasFile(): string {
    const file = join(mkdtempSync(join(tmpdir(), 'surco-shell-trash-')), 'a.mp3')
    writeFileSync(file, 'audio')
    keepsTrash = false
    configureBackupStore({ stash, remove: async () => {} }, () => 'never')
    registerShellIpc(fakeMediaAccess([file]), unused, free)
    return file
  }

  it('refuses it when the user did not confirm a permanent delete', async () => {
    const file = nasFile()
    expect(await trash([file], undefined)).toEqual([{ where: 'failed' }])
    expect(await trash([file], 'yes')).toEqual([{ where: 'failed' }])
    expect(existsSync(file)).toBe(true)
    expect(trashItem).not.toHaveBeenCalled()
  })

  it('hands the renderer the backup id of a file kept on a disk with no Trash, so Undo can put it back', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'surco-shell-trash-')), 'a.mp3')
    writeFileSync(file, 'audio')
    keepsTrash = false
    const entry = {
      id: 'backup-1',
      name: 'a.mp3',
      originalPath: file,
      storedPath: '',
      bytes: 0,
      trashedAt: 0,
      reason: 'deleted' as const,
    }
    configureBackupStore(
      { stash: vi.fn(async () => entry), remove: async () => {} },
      () => 'audioChanges',
    )
    registerShellIpc(fakeMediaAccess([file]), unused, free)
    expect(await trash([file])).toEqual([{ where: 'surco', id: 'backup-1' }])
  })

  it('deletes the file when the user confirmed it under never on a disk with no Trash', async () => {
    const file = nasFile()
    await trash([file], true)
    expect(existsSync(file)).toBe(false)
    expect(trashItem).not.toHaveBeenCalled()
  })
})

// The automatic retirement after a format change: no dialog stands before it, so main asks
// the DJ libraries itself, right before the file goes.
describe('shell:retireSuperseded', () => {
  function file(): string {
    const path = join(mkdtempSync(join(tmpdir(), 'surco-shell-retire-')), 'a.mp3')
    writeFileSync(path, 'audio')
    return path
  }

  it('refuses a path the app never handed to the renderer', async () => {
    const path = file()
    registerShellIpc(fakeMediaAccess([]), unused, free)
    await expect(handlerFor('shell:retireSuperseded')({}, path)).rejects.toThrow(
      /^SURCO_ERR:pathNotAllowed/,
    )
    expect(trashItem).not.toHaveBeenCalled()
  })

  it('leaves a file a DJ library still uses where it is', async () => {
    const path = file()
    const usedByLibrary = vi.fn(async () => true)
    registerShellIpc(fakeMediaAccess([path]), usedByLibrary, free)
    expect(await handlerFor('shell:retireSuperseded')({}, path, ['A', 'a.mp3'])).toBe('used')
    expect(usedByLibrary).toHaveBeenCalledWith(path, ['A', 'a.mp3'])
    expect(trashItem).not.toHaveBeenCalled()
  })

  it('asks with no titles when the renderer sent something else', async () => {
    const path = file()
    const usedByLibrary = vi.fn(async () => true)
    registerShellIpc(fakeMediaAccess([path]), usedByLibrary, free)
    await handlerFor('shell:retireSuperseded')({}, path, 'A')
    expect(usedByLibrary).toHaveBeenCalledWith(path, [])
  })

  it('sends a file no library uses to the Trash', async () => {
    const path = file()
    registerShellIpc(fakeMediaAccess([path]), unused, free)
    expect(await handlerFor('shell:retireSuperseded')({}, path)).toBe('retired')
    expect(trashItem).toHaveBeenCalledWith(path)
  })

  // A list that names the old file, such as Prepare, would lose the track with it.
  it('tells which file took the place of the one retired, and nothing of one it keeps', async () => {
    const [gone, kept, next] = [file(), file(), file()]
    const onRetired = vi.fn()
    registerShellIpc(
      fakeMediaAccess([gone, kept, next]),
      async (path) => path === kept,
      free,
      undefined,
      undefined,
      onRetired,
    )
    await handlerFor('shell:retireSuperseded')({}, kept, [], next)
    expect(onRetired).not.toHaveBeenCalled()
    await handlerFor('shell:retireSuperseded')({}, gone, [], next)
    expect(onRetired.mock.calls).toEqual([[gone, next]])
  })

  it('names no replacement the app never handed to the renderer', async () => {
    const path = file()
    const onRetired = vi.fn()
    registerShellIpc(fakeMediaAccess([path]), unused, free, undefined, undefined, onRetired)
    expect(await handlerFor('shell:retireSuperseded')({}, path, [], '/etc/passwd')).toBe('retired')
    expect(onRetired).not.toHaveBeenCalled()
  })

  it('deletes it for good under never on a disk with no Trash', async () => {
    const path = file()
    keepsTrash = false
    configureBackupStore({ stash: vi.fn(async () => null), remove: async () => {} }, () => 'never')
    registerShellIpc(fakeMediaAccess([path]), unused, free)
    expect(await handlerFor('shell:retireSuperseded')({}, path)).toBe('retired')
    expect(existsSync(path)).toBe(false)
  })
})

describe('backups:reveal', () => {
  // A DJ who never had a write go wrong has no copies yet: the button still opens the
  // folder rather than failing on one that does not exist.
  it('opens the library backups folder, creating it when there is none yet', async () => {
    const root = join(mkdtempSync(join(tmpdir(), 'surco-reveal-')), 'backups')
    setLibraryBackupRoot(root)
    registerShellIpc(fakeMediaAccess([]), unused, free)
    await handlerFor('backups:reveal')({})
    expect(existsSync(root)).toBe(true)
    expect(openPath).toHaveBeenCalledWith(root)
  })

  // Serato and VirtualDJ keep their copies in folders of their own beside it: without a way in
  // from the folder the button opens, a DJ recovering by hand never finds them.
  it('reaches the Serato and VirtualDJ copies from the folder it opens', async () => {
    const data = mkdtempSync(join(tmpdir(), 'surco-reveal-'))
    const root = join(data, 'backups')
    mkdirSync(join(data, 'serato-backups', 'history'), { recursive: true })
    setLibraryBackupRoot(root)
    registerShellIpc(fakeMediaAccess([]), unused, free)
    await handlerFor('backups:reveal')({})
    await handlerFor('backups:reveal')({})
    expect(realpathSync(join(root, 'Serato'))).toBe(realpathSync(join(data, 'serato-backups')))
    expect(existsSync(join(root, 'VirtualDJ'))).toBe(false)
  })
})

describe('files:sameFile', () => {
  // A file opened through a symlinked folder has another path than the one Music or a DJ
  // program indexed for it: by the path text it looked like a separate copy, and Replace
  // put the file in place of itself.
  it('tells a file opened through a symlinked folder is the library copy', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-same-'))
    mkdirSync(join(dir, 'Music'))
    const real = join(dir, 'Music', 'Strobe.wav')
    writeFileSync(real, 'x')
    symlinkSync(join(dir, 'Music'), join(dir, 'Linked'))
    const opened = join(dir, 'Linked', 'Strobe.wav')
    registerShellIpc(fakeMediaAccess([opened]), unused, free)
    expect(await handlerFor('files:sameFile')({}, opened, real)).toBe(true)
  })

  it('tells two different files apart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-same-'))
    const a = join(dir, 'a.wav')
    const b = join(dir, 'b.wav')
    writeFileSync(a, 'x')
    writeFileSync(b, 'x')
    registerShellIpc(fakeMediaAccess([a]), unused, free)
    expect(await handlerFor('files:sameFile')({}, a, b)).toBe(false)
  })

  // Stat answers about any file on disk: only a path the app handed out may be asked about.
  it('answers nothing about a file the app never handed out', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-same-'))
    const a = join(dir, 'a.wav')
    writeFileSync(a, 'x')
    registerShellIpc(fakeMediaAccess([]), unused, free)
    expect(await handlerFor('files:sameFile')({}, a, a)).toBe(false)
  })
})

describe('files:identity', () => {
  it('changes when another file takes the path, and only for a path the app handed out', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-identity-'))
    const copy = join(dir, 'a.wav')
    const other = join(dir, 'b.wav')
    writeFileSync(copy, 'x')
    writeFileSync(other, 'y')
    registerShellIpc(fakeMediaAccess([copy]), unused, free)
    const identity = () => handlerFor('files:identity')({}, copy)
    const first = await identity()
    expect(first).toBe(await fileIdentity(copy))
    renameSync(other, copy)
    expect(await identity()).not.toBe(first)
    expect(await handlerFor('files:identity')({}, dir)).toBeUndefined()
  })
})

// A file thrown away from the Music tab leaves the DJ libraries and Music before the trash, so
// no program is left pointing at it. Loose files in the same call keep today's path, Undo
// included, since Undo brings back the file but not the entries.
describe('registerShellIpc — a file from the Music tab', () => {
  function setup() {
    const dir = mkdtempSync(join(tmpdir(), 'surco-shell-tab-'))
    const [tabFile, other, loose] = ['tab.mp3', 'other.mp3', 'loose.mp3'].map((name) => {
      const file = join(dir, name)
      writeFileSync(file, 'audio')
      return file
    }) as [string, string, string]
    const order: string[] = []
    const libraryHolds = vi.fn(async () => false as const)
    const step = vi.fn(async (paths: string[]): Promise<LibraryRemoveOutcome[]> => {
      order.push('library')
      return paths.map(() => 'removed')
    })
    const deleteMusic = vi.fn(async (_pid: string, _location: string) => {
      order.push('music')
      return null
    })
    const musicHolds = vi.fn(async (paths: string[]) => paths.map(() => false))
    const checkMusic = vi.fn(async (_pid: string, _location: string) => true)
    const removal = {
      steps: vi.fn(() => ({ traktor: { ready: async () => true, run: step } })),
      checkMusic,
      deleteMusic,
      serial: <T>(task: () => Promise<T>) => task(),
    }
    return { tabFile, other, loose, order, libraryHolds, step, deleteMusic, musicHolds, removal }
  }

  const ref = { persistentId: 'PID' }

  it('takes the file through the libraries and its Music entry, then the trash, without a look first', async () => {
    const s = setup()
    registerShellIpc(
      fakeMediaAccess([s.tabFile]),
      unused,
      s.libraryHolds,
      s.musicHolds,
      s.removal as never,
    )
    const result = await handlerFor('shell:trash')({}, [
      { path: s.tabFile, permanentConfirmed: false, music: ref },
    ])
    expect(result).toEqual([{ where: 'trash' }])
    expect(s.order).toEqual(['library', 'music'])
    expect(s.removal.checkMusic).toHaveBeenCalledWith('PID', s.tabFile)
    expect(s.deleteMusic).toHaveBeenCalledWith('PID', s.tabFile)
    expect(s.libraryHolds).toHaveBeenCalledTimes(1)
    expect(trashItem).toHaveBeenCalledWith(s.tabFile)
  })

  it('keeps the loose files of the same call on today path and answers in input order', async () => {
    const s = setup()
    registerShellIpc(
      fakeMediaAccess([s.tabFile, s.loose, s.other]),
      unused,
      async (path) => (path === s.other ? 'listed' : false),
      s.musicHolds,
      s.removal as never,
    )
    const result = await handlerFor('shell:trash')({}, [
      { path: s.loose, permanentConfirmed: false },
      { path: s.tabFile, permanentConfirmed: false, music: ref },
      { path: s.other, permanentConfirmed: false },
    ])
    expect(result).toEqual([
      { where: 'trash' },
      { where: 'trash' },
      { where: 'kept', held: 'listed' },
    ])
    expect(s.deleteMusic).toHaveBeenCalledTimes(1)
    expect(s.step).toHaveBeenCalledWith([s.tabFile])
  })

  it('does not touch a Music file the app never handed out', async () => {
    const s = setup()
    registerShellIpc(fakeMediaAccess([]), unused, s.libraryHolds, s.musicHolds, s.removal as never)
    const result = await handlerFor('shell:trash')({}, [
      { path: s.tabFile, permanentConfirmed: false, music: ref },
    ])
    expect(result).toEqual([{ where: 'failed' }])
    expect(s.step).not.toHaveBeenCalled()
    expect(s.deleteMusic).not.toHaveBeenCalled()
    expect(trashItem).not.toHaveBeenCalled()
  })

  it('leaves the file and its Music entry when a library could not be written', async () => {
    const s = setup()
    s.step.mockResolvedValueOnce(['skipped'])
    registerShellIpc(
      fakeMediaAccess([s.tabFile]),
      unused,
      s.libraryHolds,
      s.musicHolds,
      s.removal as never,
    )
    const result = await handlerFor('shell:trash')({}, [
      { path: s.tabFile, permanentConfirmed: false, music: ref },
    ])
    expect(result).toEqual([{ where: 'kept', held: 'unverified' }])
    expect(s.deleteMusic).not.toHaveBeenCalled()
    expect(trashItem).not.toHaveBeenCalled()
  })

  it('builds the steps before trashing anything and fails only the routed files when that throws', async () => {
    const s = setup()
    s.removal.steps.mockImplementation(() => {
      throw new Error('no host')
    })
    registerShellIpc(
      fakeMediaAccess([s.tabFile, s.loose]),
      unused,
      s.libraryHolds,
      s.musicHolds,
      s.removal as never,
    )
    const result = await handlerFor('shell:trash')({}, [
      { path: s.loose, permanentConfirmed: false },
      { path: s.tabFile, permanentConfirmed: false, music: ref },
    ])
    expect(result).toEqual([{ where: 'trash' }, { where: 'failed' }])
    expect(s.deleteMusic).not.toHaveBeenCalled()
    expect(trashItem).not.toHaveBeenCalledWith(s.tabFile)
  })

  it('routes every copy of a path through its Music entry when only one copy names it', async () => {
    const s = setup()
    trashItem.mockImplementation(async () => {
      s.order.push('trash')
    })
    registerShellIpc(
      fakeMediaAccess([s.tabFile]),
      unused,
      s.libraryHolds,
      s.musicHolds,
      s.removal as never,
    )
    const result = await handlerFor('shell:trash')({}, [
      { path: s.tabFile, permanentConfirmed: false },
      { path: s.tabFile, permanentConfirmed: false, music: ref },
    ])
    expect(result).toEqual([{ where: 'trash' }, { where: 'trash' }])
    expect(s.order).toEqual(['library', 'music', 'trash'])
    expect(s.deleteMusic).toHaveBeenCalledTimes(1)
  })

  it('follows today path for a Music file when there is no removal (Windows)', async () => {
    const s = setup()
    registerShellIpc(fakeMediaAccess([s.tabFile]), unused, s.libraryHolds, s.musicHolds)
    const result = await handlerFor('shell:trash')({}, [
      { path: s.tabFile, permanentConfirmed: false, music: ref },
    ])
    expect(result).toEqual([{ where: 'trash' }])
    expect(trashItem).toHaveBeenCalledWith(s.tabFile)
  })
})
