import { mkdtemp, readFile, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import log from 'electron-log/main'
import { describe, expect, it, vi } from 'vitest'
import { HOT_KINDS, type WantedCue } from '../shared/cueRules'
import { emptyMetadata } from '../shared/metadata'
import { traktorContentId } from '../shared/traktorContent'
import { rekordboxMetaFrom } from './rekordboxMetadata'
import type { CuesOp, EditOp, TrackOp } from './rekordboxQueueOps'
import { createSessionBackup } from './rekordboxSessionBackup'
import { withTraktorCues, withTraktorGrid } from './traktorBatchPlan'
import { readTraktorTrackCues, traktorEntryBlock } from './traktorCues'
import { applyTraktorBatch } from './traktorCuesWrite'
import { runTraktorBatchPlan } from './worker'

// The write checks for a running Traktor with a real pgrep, so on a machine with Traktor
// open every write here was refused and the suite failed for a reason outside the code.
vi.mock('./traktorProcess', () => ({ isTraktorRunning: vi.fn().mockResolvedValue(false) }))
vi.mock('./worker', async (importOriginal) => {
  const real = await importOriginal<typeof import('./worker')>()
  return { ...real, runTraktorBatchPlan: vi.fn(real.runTraktorBatchPlan) }
})

const session = createSessionBackup({})

const KEY = 'Macintosh HD/:Users/:dj/:Music/:power.flac'
const ID = traktorContentId(KEY)
const GRID =
  '<CUE_V2 NAME="AutoGrid" DISPL_ORDER="0" TYPE="4" START="11.333358" LEN="0.000000" REPEATS="-1" HOTCUE="-1"><GRID BPM="128.000000"></GRID>\n</CUE_V2>'
const AUTOGRID =
  '<CUE_V2 NAME="AutoGrid" DISPL_ORDER="0" TYPE="0" START="11.333358" LEN="0.000000" REPEATS="-1" HOTCUE="0" COLOR="#FFFFFF"></CUE_V2>'
const LOAD =
  '<CUE_V2 NAME="n.n." DISPL_ORDER="0" TYPE="3" START="13739.225711" LEN="0.000000" REPEATS="-1" HOTCUE="1"></CUE_V2>'
const BLUE =
  '<CUE_V2 NAME="n.n." DISPL_ORDER="0" TYPE="0" START="92674.606740" LEN="0.000000" REPEATS="-1" HOTCUE="2"></CUE_V2>'

const entry = (cues: string[]) =>
  `<ENTRY TITLE="The Power"><LOCATION DIR="/:Users/:dj/:Music/:" FILE="power.flac" VOLUME="Macintosh HD" VOLUMEID="v"></LOCATION>\n<INFO PLAYTIME="240" PLAYTIME_FLOAT="240.000000"></INFO>\n${cues.join('\n')}\n<STEMS STEMS="x"></STEMS>\n</ENTRY>`
const nml = (cues: string[]) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>\n<NML VERSION="20"><COLLECTION ENTRIES="1">\n${entry(cues)}\n</COLLECTION></NML>\n`

const read = (doc: string) => readTraktorTrackCues(doc, ID)
const asWanted = (doc: string): WantedCue[] =>
  (read(doc)?.cues ?? []).map(({ id, ms, kind, color }) => ({ id, ms, kind, color }))
const block = (doc: string) => traktorEntryBlock(doc, KEY)?.block as string

const op = (
  doc: string,
  wanted: WantedCue[],
  fingerprint = read(doc)?.fingerprint ?? '',
): CuesOp => ({
  id: 'op1',
  kind: 'cues',
  contentId: ID,
  path: '/Users/dj/Music/power.flac',
  label: 'The Power',
  wanted,
  fingerprint,
})

async function onDisk(doc: string): Promise<string> {
  const file = join(await mkdtemp(join(tmpdir(), 'surco-traktorcues-')), 'collection.nml')
  await writeFile(file, doc)
  return file
}

describe('withTraktorCues', () => {
  const doc = nml([GRID, AUTOGRID, LOAD, BLUE])

  it('leaves the entry byte for byte as it was when the set is saved as read', () => {
    expect(withTraktorCues(block(doc), asWanted(doc))).toBe(block(doc))
  })

  it('moves a blue cue and keeps the load cue, button 1 and the grid exactly as they were', () => {
    const moved = asWanted(doc).map((c) => (c.id === '3' ? { ...c, ms: 100000 } : c))
    const out = withTraktorCues(block(doc), moved)
    for (const kept of [GRID, AUTOGRID, LOAD]) expect(out).toContain(kept)
    expect(out).not.toContain('START="92674.606740"')
    expect(out).toContain(
      '<CUE_V2 NAME="n.n." DISPL_ORDER="0" TYPE="0" START="100000.000000" LEN="0.000000" REPEATS="-1" HOTCUE="2"></CUE_V2>',
    )
    expect(out).toContain('<STEMS STEMS="x"></STEMS>')
  })

  // A moved cue was written as a fresh Traktor cue, so the DJ's "Drop" came back "n.n."
  // after Onto the beat. Its name is the DJ's, and a new place does not make it another cue.
  it('keeps the name of a cue it moves', () => {
    const named = nml([GRID, AUTOGRID, LOAD, BLUE.replace('NAME="n.n."', 'NAME="Drop &amp; Roll"')])
    const moved = asWanted(named).map((c) => (c.id === '3' ? { ...c, ms: 100000 } : c))
    expect(withTraktorCues(block(named), moved)).toContain(
      '<CUE_V2 NAME="Drop &amp; Roll" DISPL_ORDER="0" TYPE="0" START="100000.000000" LEN="0.000000" REPEATS="-1" HOTCUE="2"></CUE_V2>',
    )
  })

  it('adds a new cue as a normal Traktor cue on the button after AutoGrid', () => {
    const bare = nml([GRID, AUTOGRID])
    const out = withTraktorCues(block(bare), [{ ms: 60000, kind: HOT_KINDS[0], color: 5 }])
    expect(out).toContain('TYPE="0" START="60000.000000" LEN="0.000000" REPEATS="-1" HOTCUE="1"')
    expect(out).toContain(GRID)
    expect(out).toContain(AUTOGRID)
  })

  it('writes no CALL, since Traktor has none, and keeps the DJ’s own cues without a button', () => {
    const own =
      '<CUE_V2 NAME="Break" DISPL_ORDER="0" TYPE="0" START="92674.606740" LEN="0.000000" REPEATS="-1" HOTCUE="-1"></CUE_V2>'
    const doc = nml([GRID, own])
    const out = withTraktorCues(block(doc), [
      { ms: 5000, kind: 0, color: null },
      { ms: 6000, kind: HOT_KINDS[0], color: 5 },
    ])
    expect(out).not.toContain('START="5000.000000"')
    expect(out).toContain(own)
    expect(out).toContain('START="6000.000000" LEN="0.000000" REPEATS="-1" HOTCUE="1"')
  })

  it('adds cues to an entry that had none at all, before it closes', () => {
    const out = withTraktorCues(block(nml([])), [{ ms: 5000, kind: HOT_KINDS[1], color: 5 }])
    expect(out).toMatch(/HOTCUE="2"><\/CUE_V2>\n<\/ENTRY>$/)
  })

  it('removes a cue left out of the set', () => {
    const out = withTraktorCues(
      block(doc),
      asWanted(doc).filter((c) => c.id !== '3'),
    )
    expect(out).not.toContain('START="92674.606740"')
    expect(out).toContain(LOAD)
  })

  it('moves a cue to another button without touching its place', () => {
    const relettered = asWanted(doc).map((c) => (c.id === '3' ? { ...c, kind: HOT_KINDS[4] } : c))
    const out = withTraktorCues(block(doc), relettered)
    expect(out).toContain('START="92674.606740" LEN="0.000000" REPEATS="-1" HOTCUE="5"')
  })
})

describe('applyTraktorBatch', () => {
  const doc = nml([GRID, AUTOGRID, LOAD, BLUE])

  it('writes nothing, and asks nothing, when the set is the one Traktor holds', async () => {
    const file = await onDisk(doc)
    const ensureClosed = vi.fn(async () => true)
    const write = vi.fn(async () => null)
    const result = await applyTraktorBatch(file, [op(doc, asWanted(doc))], {
      session,
      ensureClosed,
      write,
    })
    expect(result).toMatchObject({ ok: true, wrote: false })
    expect(ensureClosed).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
  })

  it('writes the new set into the collection on disk', async () => {
    const file = await onDisk(doc)
    const wanted = [...asWanted(doc), { ms: 60000, kind: HOT_KINDS[2], color: 5 }]
    const result = await applyTraktorBatch(file, [op(doc, wanted)], {
      session,
      ensureClosed: async () => true,
      write: async (path, text) => {
        await writeFile(path, text)
        return null
      },
    })
    expect(result).toMatchObject({ ok: true, wrote: true, outcomes: [{ applied: true }] })
    expect(read(await readFile(file, 'utf8'))?.cues.map((c) => c.ms)).toContain(60000)
  })

  // An undo can drop the op while the write waits for Traktor to close, after the queue
  // handed it over: what it took back must not land.
  it('writes nothing of an op taken out of the queue while Traktor was closing', async () => {
    const file = await onDisk(doc)
    let queued = true
    const write = vi.fn(async () => null)
    const wanted = [...asWanted(doc), { ms: 60000, kind: HOT_KINDS[2], color: 5 }]
    const result = await applyTraktorBatch(file, [op(doc, wanted)], {
      session,
      ensureClosed: async () => {
        queued = false
        return true
      },
      stillQueued: () => queued,
      write,
    })
    expect(result).toMatchObject({
      ok: true,
      wrote: false,
      outcomes: [{ id: 'op1', applied: false, reason: 'cancelled' }],
    })
    expect(write).not.toHaveBeenCalled()
  })

  it('does not ask Traktor to close for a batch whose every op was taken out of the queue', async () => {
    const file = await onDisk(doc)
    const ensureClosed = vi.fn(async () => true)
    const write = vi.fn(async () => null)
    const wanted = [...asWanted(doc), { ms: 60000, kind: HOT_KINDS[2], color: 5 }]
    const result = await applyTraktorBatch(file, [op(doc, wanted)], {
      session,
      ensureClosed,
      stillQueued: () => false,
      write,
    })
    expect(result).toMatchObject({
      ok: true,
      wrote: false,
      outcomes: [{ id: 'op1', applied: false, reason: 'cancelled' }],
    })
    expect(ensureClosed).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
  })

  it('drops cue H, which has no Traktor button, and says so', async () => {
    const file = await onDisk(doc)
    const wanted = [...asWanted(doc), { ms: 60000, kind: HOT_KINDS[7], color: 5 }]
    const result = await applyTraktorBatch(file, [op(doc, wanted)], {
      session,
      ensureClosed: async () => true,
      write: async () => null,
    })
    expect(result).toMatchObject({
      ok: true,
      outcomes: [{ applied: true, notices: [{ code: 'cues-slot-dropped', track: 'The Power' }] }],
    })
  })

  it('leaves a rekordbox comment alone instead of reading it as an edit, and writes nothing', async () => {
    const file = await onDisk(doc)
    const write = vi.fn(async () => null)
    const result = await applyTraktorBatch(
      file,
      [
        {
          id: 'k',
          kind: 'comment',
          contentId: ID,
          path: '/Users/dj/Music/power.flac',
          label: 'The Power',
          count: '8',
          mode: 'prepend',
        },
      ],
      { session, ensureClosed: async () => true, write },
    )
    expect(result).toMatchObject({
      ok: true,
      wrote: false,
      outcomes: [{ id: 'k', applied: false }],
    })
    expect(write).not.toHaveBeenCalled()
  })

  it('refuses a set built on cues Traktor changed since', async () => {
    const file = await onDisk(doc)
    const result = await applyTraktorBatch(file, [op(doc, asWanted(doc), 'stale')], {
      session,
      ensureClosed: async () => true,
    })
    expect(result).toMatchObject({
      ok: true,
      wrote: false,
      outcomes: [{ applied: false, notices: [{ code: 'cues-changed' }] }],
    })
  })

  it('refuses a set that moves the DJ load cue', async () => {
    const file = await onDisk(doc)
    const moved = asWanted(doc).map((c) => (c.id === '2' ? { ...c, ms: 1 } : c))
    const result = await applyTraktorBatch(file, [op(doc, moved)], {
      session,
      ensureClosed: async () => true,
    })
    expect(result).toMatchObject({
      outcomes: [{ applied: false, notices: [{ code: 'cues-invalid' }] }],
    })
  })

  it('refuses without a confirmed collection', async () => {
    expect(
      await applyTraktorBatch('', [op(doc, asWanted(doc))], {
        ensureClosed: async () => true,
        session,
      }),
    ).toEqual({ ok: false, reason: 'unreadable' })
  })

  it('reports Traktor opening mid-write as busy, so the queue waits for it to close', async () => {
    const file = await onDisk(doc)
    const wanted = asWanted(doc).filter((c) => c.id !== '3')
    const result = await applyTraktorBatch(file, [op(doc, wanted)], {
      session,
      ensureClosed: async () => true,
      write: async () => 'traktor-running',
    })
    expect(result).toEqual({ ok: false, reason: 'rekordbox-running' })
  })

  it('stops when the DJ declines to close Traktor', async () => {
    const file = await onDisk(doc)
    const wanted = asWanted(doc).filter((c) => c.id !== '3')
    const write = vi.fn(async () => null)
    const result = await applyTraktorBatch(file, [op(doc, wanted)], {
      session,
      ensureClosed: async () => false,
      write,
    })
    expect(result).toEqual({ ok: false, reason: 'cancelled' })
    expect(write).not.toHaveBeenCalled()
  })

  it('refuses to rewrite an entry holding a cue it cannot read, rather than dropping that cue', async () => {
    const odd =
      '<CUE_V2 NAME="a>b" DISPL_ORDER="0" TYPE="0" START="5000.000000" LEN="0.000000" REPEATS="-1" HOTCUE="-1"/>'
    const strange = nml([GRID, odd, BLUE])
    const file = await onDisk(strange)
    const write = vi.fn(async () => null)
    const wanted = asWanted(strange).filter((c) => c.ms !== 92674.60674)
    const result = await applyTraktorBatch(file, [op(strange, wanted)], {
      session,
      ensureClosed: async () => true,
      write,
    })
    expect(result).toMatchObject({
      ok: true,
      wrote: false,
      outcomes: [{ applied: false, notices: [{ code: 'cues-invalid' }] }],
    })
    expect(write).not.toHaveBeenCalled()
  })

  it('refuses a cue on the button an extra grid marker holds, so no button carries two cues', async () => {
    const marker =
      '<CUE_V2 NAME="Beat Marker" DISPL_ORDER="0" TYPE="4" START="50000.000000" LEN="0.000000" REPEATS="-1" HOTCUE="2"><GRID BPM="128.000000"></GRID></CUE_V2>'
    const doc2 = nml([GRID, AUTOGRID, marker])
    const file = await onDisk(doc2)
    const wanted = [...asWanted(doc2), { ms: 60000, kind: HOT_KINDS[1], color: 5 }]
    const result = await applyTraktorBatch(file, [op(doc2, wanted)], {
      session,
      ensureClosed: async () => true,
      write: async () => null,
    })
    expect(result).toMatchObject({
      outcomes: [{ applied: false, notices: [{ code: 'cues-invalid' }] }],
    })
  })

  it('moves a cue to another button even when its name holds the text HOTCUE=', async () => {
    const odd =
      '<CUE_V2 NAME="go HOTCUE=" DISPL_ORDER="0" TYPE="0" START="1000.000000" LEN="0.000000" REPEATS="-1" HOTCUE="2"></CUE_V2>'
    const strange = nml([GRID, AUTOGRID, odd])
    const relettered = asWanted(strange).map((c) => ({ ...c, kind: HOT_KINDS[4] }))
    const out = withTraktorCues(block(strange), relettered)
    expect(out).toContain(
      '<CUE_V2 NAME="go HOTCUE=" DISPL_ORDER="0" TYPE="0" START="1000.000000" LEN="0.000000" REPEATS="-1" HOTCUE="5"></CUE_V2>',
    )
  })

  it('keeps Windows line endings when it adds the first cue to an entry', () => {
    const crlf = nml([GRID]).replace(/\n/g, '\r\n')
    const out = withTraktorCues(block(crlf), [{ ms: 5000, kind: HOT_KINDS[1], color: 5 }])
    expect(out.replace(/\r\n/g, '')).not.toContain('\n')
  })

  it('writes a cue save and a playlist edit queued together in one write, both landing', async () => {
    const withList = doc.replace(
      '</COLLECTION></NML>',
      '</COLLECTION><PLAYLISTS><NODE TYPE="FOLDER" NAME="$ROOT"><SUBNODES COUNT="1"><NODE TYPE="PLAYLIST" NAME="Friday"><PLAYLIST ENTRIES="0" TYPE="LIST" UUID="fri"></PLAYLIST></NODE></SUBNODES></NODE></PLAYLISTS></NML>',
    )
    const file = await onDisk(withList)
    const write = vi.fn(async (path: string, text: string) => {
      await writeFile(path, text)
      return null
    })
    const edit: EditOp = {
      id: 'e1',
      kind: 'edit',
      edit: { kind: 'add', playlistId: 'fri', tracks: [{ contentId: ID, paths: [] }] },
      stamps: {},
    }
    const cues = op(
      withList,
      asWanted(withList).filter((c) => c.id !== '3'),
    )
    const result = await applyTraktorBatch(file, [cues, edit], {
      session,
      ensureClosed: async () => true,
      write,
      bootVolume: 'Macintosh HD',
    })
    expect(result).toMatchObject({ ok: true, wrote: true })
    expect(write).toHaveBeenCalledTimes(1)
    const after = await readFile(file, 'utf8')
    expect(after).not.toContain('START="92674.606740"')
    expect(after).toContain(`KEY="${KEY}"`)
  })

  // The batch is worked out twice when it waits for Traktor to close; the DJ reads the log
  // for what was written, so the lost breaks are told once, at the write.
  it('says once, at the write, that a new playlist lost its breaks', async () => {
    const other = entry([]).replace('power.flac', 'other.flac')
    const withRoot = doc.replace(
      '</COLLECTION></NML>',
      `${other}\n</COLLECTION><PLAYLISTS><NODE TYPE="FOLDER" NAME="$ROOT"><SUBNODES COUNT="0"></SUBNODES></NODE></PLAYLISTS></NML>`,
    )
    const file = await onDisk(withRoot)
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    try {
      const edit: EditOp = {
        id: 'e1',
        kind: 'edit',
        edit: {
          kind: 'create',
          parentId: 'root',
          name: 'Bolo',
          folder: false,
          tracks: [
            { contentId: ID, paths: [] },
            { separator: true, paths: [] },
            { contentId: traktorContentId(KEY.replace('power.flac', 'other.flac')), paths: [] },
          ],
        },
        stamps: {},
      }
      const result = await applyTraktorBatch(file, [edit], {
        session,
        ensureClosed: async () => true,
        write: async (path: string, text: string) => {
          await writeFile(path, text)
          return null
        },
        bootVolume: 'Macintosh HD',
      })
      expect(result).toMatchObject({ ok: true, wrote: true })
      expect(warn.mock.calls.filter(([m]) => /without separators/.test(String(m)))).toHaveLength(1)
    } finally {
      warn.mockRestore()
    }
  })

  it('writes the playlists the editor chose for a converted track', async () => {
    const withList = doc.replace(
      '</COLLECTION></NML>',
      '</COLLECTION><PLAYLISTS><NODE TYPE="FOLDER" NAME="$ROOT"><SUBNODES COUNT="1"><NODE TYPE="PLAYLIST" NAME="Friday"><PLAYLIST ENTRIES="0" TYPE="LIST" UUID="fri"></PLAYLIST></NODE></SUBNODES></NODE></PLAYLISTS></NML>',
    )
    const file = await onDisk(withList)
    const track: TrackOp = {
      id: 't1',
      kind: 'track',
      path: '/Users/dj/Music/power.flac',
      label: 'The Power',
      facts: null,
      wanted: [{ id: 'fri', name: 'Friday' }],
      known: [],
      stamps: {},
    }
    const result = await applyTraktorBatch(file, [track], {
      session,
      ensureClosed: async () => true,
      bootVolume: 'Macintosh HD',
    })
    expect(result).toMatchObject({ ok: true, wrote: true, outcomes: [{ id: 't1', applied: true }] })
    expect(await readFile(file, 'utf8')).toContain(`KEY="${KEY}"`)
  })

  // macOS mounts a second disk named USB as «USB 1»: Traktor names the disk by its own name,
  // read once per disk before the collection is worked out on its thread.
  it('names a new track’s disk by its volume name, asking every disk once, and tells a disk that does not answer', async () => {
    const file = await onDisk(
      doc.replace(
        '</COLLECTION></NML>',
        '</COLLECTION><PLAYLISTS><NODE TYPE="FOLDER" NAME="$ROOT"><SUBNODES COUNT="0"></SUBNODES></NODE></PLAYLISTS></NML>',
      ),
    )
    const volumeNames = vi.fn(async (_mounts: string[]) => ({
      names: { 'USB 1': 'USB' },
      silent: ['Gone'],
    }))
    let written = ''
    const track = (id: string, path: string): TrackOp => ({
      id,
      kind: 'track',
      path,
      label: id,
      facts: null,
      meta: rekordboxMetaFrom({ ...emptyMetadata(), artist: 'Danny Gibson', title: id }),
      add: true,
      wanted: [],
      known: [],
      stamps: {},
    })
    // The write is refused so nothing touches the audio files, which name a real mount.
    await applyTraktorBatch(
      file,
      [
        track('a', '/Volumes/USB 1/a.flac'),
        track('b', '/Volumes/USB 1/b.flac'),
        track('c', '/Volumes/Gone/c.flac'),
      ],
      {
        session,
        ensureClosed: async () => true,
        bootVolume: 'Macintosh HD',
        volumeNames,
        write: async (_path, text) => {
          written = text
          return 'write-failed' as const
        },
      },
    )
    expect(written).toContain('FILE="a.flac" VOLUME="USB" VOLUMEID="USB"')
    expect(written).toContain('FILE="b.flac" VOLUME="USB" VOLUMEID="USB"')
    expect(written).not.toContain('c.flac')
    const planned = await vi.mocked(runTraktorBatchPlan).mock.results.at(-1)?.value
    expect(planned.outcomes).toEqual([
      { id: 'a', applied: true, contentId: 'traktor:USB/:a.flac', notices: [] },
      { id: 'b', applied: true, contentId: 'traktor:USB/:b.flac', notices: [] },
      { id: 'c', applied: false, notices: [{ code: 'disk-not-answering', track: 'c' }] },
    ])
    expect(volumeNames).toHaveBeenCalledTimes(1)
    expect(volumeNames.mock.calls[0][0].sort()).toEqual(['Gone', 'USB 1'])
  })

  // Measured 29/10/2026 with Traktor Play 4.5.1: a track Surco added to the collection
  // showed no cover, loaded and analysed or not, while the same file imported by Traktor
  // did. Traktor only builds a cover for a file it finds newer than the collection it
  // read, and the audio was written before the collection that names it.
  it('leaves a track it adds to the collection newer than the collection, so Traktor builds its cover', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-traktoradd-'))
    const audio = join(dir, 'love.flac')
    await writeFile(audio, 'audio')
    const past = new Date(Date.now() - 3600_000)
    await utimes(audio, past, past)
    const withList = doc.replace(
      '</COLLECTION></NML>',
      '</COLLECTION><PLAYLISTS><NODE TYPE="FOLDER" NAME="$ROOT"><SUBNODES COUNT="1"><NODE TYPE="PLAYLIST" NAME="Friday"><PLAYLIST ENTRIES="0" TYPE="LIST" UUID="fri"></PLAYLIST></NODE></SUBNODES></NODE></PLAYLISTS></NML>',
    )
    const file = await onDisk(withList)
    const track: TrackOp = {
      id: 't1',
      kind: 'track',
      path: audio,
      label: 'Love Ya',
      facts: null,
      meta: rekordboxMetaFrom({ ...emptyMetadata(), artist: 'Danny Gibson', title: 'Love Ya' }),
      wanted: [{ id: 'fri', name: 'Friday' }],
      known: [],
      stamps: {},
    }
    const result = await applyTraktorBatch(file, [track], {
      session,
      ensureClosed: async () => true,
      bootVolume: 'Macintosh HD',
    })
    expect(result).toMatchObject({ ok: true, wrote: true })
    expect(await readFile(file, 'utf8')).toContain('FILE="love.flac"')
    expect((await stat(audio)).mtimeMs).toBeGreaterThan((await stat(file)).mtimeMs)
  })

  // Vicent, 18/12: Llevar a never changes the DJ's audio, not even its date for a cover. The
  // files are often on a NAS rekordbox reads too, and a new date reads as a changed file.
  it('leaves the date of a track Llevar a carries as it was', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-traktorcarry-'))
    const audio = join(dir, 'love.flac')
    await writeFile(audio, 'audio')
    const past = new Date(Date.now() - 3600_000)
    await utimes(audio, past, past)
    const file = await onDisk(
      doc.replace(
        '</COLLECTION></NML>',
        '</COLLECTION><PLAYLISTS><NODE TYPE="FOLDER" NAME="$ROOT"><SUBNODES COUNT="1"><NODE TYPE="PLAYLIST" NAME="Friday"><PLAYLIST ENTRIES="0" TYPE="LIST" UUID="fri"></PLAYLIST></NODE></SUBNODES></NODE></PLAYLISTS></NML>',
      ),
    )
    const track: TrackOp = {
      id: 't1',
      kind: 'track',
      path: audio,
      label: 'Love Ya',
      facts: null,
      meta: rekordboxMetaFrom({ ...emptyMetadata(), artist: 'Danny Gibson', title: 'Love Ya' }),
      wanted: [{ id: 'fri', name: 'Friday' }],
      known: [],
      stamps: {},
      carried: true,
    }
    const result = await applyTraktorBatch(file, [track], {
      session,
      ensureClosed: async () => true,
      bootVolume: 'Macintosh HD',
    })
    expect(result).toMatchObject({ ok: true, wrote: true })
    expect(await readFile(file, 'utf8')).toContain('FILE="love.flac"')
    expect((await stat(audio)).mtimeMs).toBe(past.getTime())
  })

  it('reads the collection again after Traktor quits, so what Traktor saved on quitting is kept and a set it changed is refused', async () => {
    const file = await onDisk(doc)
    const savedByTraktor = doc.replace('START="92674.606740"', 'START="99999.000000"')
    const result = await applyTraktorBatch(
      file,
      [
        op(
          doc,
          asWanted(doc).filter((c) => c.id !== '3'),
        ),
      ],
      {
        session,
        ensureClosed: async () => {
          await writeFile(file, savedByTraktor)
          return true
        },
        write: async (path, text) => {
          await writeFile(path, text)
          return null
        },
      },
    )
    expect(result).toMatchObject({
      ok: true,
      wrote: false,
      outcomes: [{ applied: false, notices: [{ code: 'cues-changed' }] }],
    })
    expect(await readFile(file, 'utf8')).toBe(savedByTraktor)
  })

  it('applies to what Traktor saved on quitting when the set it touches did not change', async () => {
    const file = await onDisk(doc)
    const elsewhere = doc.replace('<STEMS STEMS="x">', '<STEMS STEMS="y">')
    await applyTraktorBatch(
      file,
      [
        op(
          doc,
          asWanted(doc).filter((c) => c.id !== '3'),
        ),
      ],
      {
        session,
        ensureClosed: async () => {
          await writeFile(file, elsewhere)
          return true
        },
        write: async (path, text) => {
          await writeFile(path, text)
          return null
        },
      },
    )
    const after = await readFile(file, 'utf8')
    expect(after).toContain('<STEMS STEMS="y">')
    expect(after).not.toContain('START="92674.606740"')
  })
})

describe('working a Traktor batch out', () => {
  // On the main process, working out a batch of 8.000 new tracks over the collection froze
  // Surco for minutes; the collection thread does it while the app stays responsive.
  it('hands the collection thread what it read and again what Traktor saved on quitting', async () => {
    const doc = nml([GRID, AUTOGRID, LOAD, BLUE])
    const file = await onDisk(doc)
    const savedByTraktor = doc.replace('<STEMS STEMS="x">', '<STEMS STEMS="y">')
    const plans = vi.mocked(runTraktorBatchPlan)
    plans.mockClear()
    const result = await applyTraktorBatch(
      file,
      [
        op(
          doc,
          asWanted(doc).filter((c) => c.id !== '3'),
        ),
      ],
      {
        session,
        ensureClosed: async () => {
          await writeFile(file, savedByTraktor)
          return true
        },
        write: async (path, text) => {
          await writeFile(path, text)
          return null
        },
      },
    )
    expect(result).toMatchObject({ ok: true, wrote: true })
    expect(plans.mock.calls.map(([text]) => text)).toEqual([doc, savedByTraktor])
  })
})

// The batch is worked out on the collection thread, so time passes between reading the
// collection and replacing it. A save landing in that gap (Traktor, another Surco write) must
// never be overwritten with a collection worked out on what was there before it.
describe('a save landing while the batch is worked out', () => {
  it('works the batch out again on what was saved, and keeps both', async () => {
    const doc = nml([GRID, AUTOGRID, LOAD, BLUE])
    const file = await onDisk(doc)
    const savedMeanwhile = doc.replace('<STEMS STEMS="x">', '<STEMS STEMS="saved meanwhile">')
    const plans = vi.mocked(runTraktorBatchPlan)
    const real = plans.getMockImplementation()
    if (!real) throw new Error('no plan')
    let calls = 0
    plans.mockImplementation(async (...args) => {
      const planned = await real(...args)
      if (++calls === 2) await writeFile(file, savedMeanwhile)
      return planned
    })
    try {
      const result = await applyTraktorBatch(
        file,
        [
          op(
            doc,
            asWanted(doc).filter((c) => c.id !== '3'),
          ),
        ],
        { session, ensureClosed: async () => true },
      )
      expect(result).toMatchObject({ ok: true, wrote: true })
      const written = await readFile(file, 'utf8')
      expect(written).toContain('STEMS="saved meanwhile"')
      expect(read(written)?.cues.map((c) => c.id)).not.toContain('3')
    } finally {
      plans.mockImplementation(real)
    }
  })

  // Traktor is closed by then: the ops wait for the next try under the reason the watch
  // retries on, and the log says why, since that reason names the program being open.
  it('leaves the ops queued and logs it when the collection keeps changing under every try', async () => {
    const doc = nml([GRID, AUTOGRID, LOAD, BLUE])
    const file = await onDisk(doc)
    const plans = vi.mocked(runTraktorBatchPlan)
    const real = plans.getMockImplementation()
    if (!real) throw new Error('no plan')
    let calls = 0
    plans.mockImplementation(async (...args) => {
      const planned = await real(...args)
      await writeFile(file, doc.replace('<STEMS STEMS="x">', `<STEMS STEMS="save ${++calls}">`))
      return planned
    })
    const warn = vi.spyOn(log, 'warn')
    try {
      const result = await applyTraktorBatch(
        file,
        [
          op(
            doc,
            asWanted(doc).filter((c) => c.id !== '3'),
          ),
        ],
        { session, ensureClosed: async () => true },
      )
      expect(result).toEqual({ ok: false, reason: 'rekordbox-running' })
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('kept changing'))
    } finally {
      plans.mockImplementation(real)
      warn.mockRestore()
    }
  })
})

describe('saving an edited grid to Traktor', () => {
  const NOW = new Date(2026, 10, 8, 18, 5, 9)
  const doc = nml([GRID, AUTOGRID, LOAD, BLUE])
  const entryTag = (text: string) => text.match(/<ENTRY\b[^>]*>/)?.[0] ?? ''
  const write = async (path: string, text: string) => {
    await writeFile(path, text)
    return null
  }
  const gridOp = (over: Partial<CuesOp> = {}): CuesOp => ({
    ...op(doc, asWanted(doc)),
    grid: { bpm: 128.5, anchorMs: 40 },
    gridFingerprint: read(doc)?.gridFingerprint,
    ...over,
  })

  it('moves the grid marker to the first downbeat and writes the tempo on it and on the track', () => {
    const out = withTraktorGrid(block(doc), { bpm: 128.5, anchorMs: 40 + (4 * 60000) / 128.5 }, NOW)
    expect(out).toContain('TYPE="4" START="40.000000"')
    expect(out).toContain('<GRID BPM="128.500000">')
    expect(out).toContain('<TEMPO BPM="128.500000"')
    for (const kept of [AUTOGRID, LOAD, BLUE]) expect(out).toContain(kept)
  })

  it('adds a grid marker when the track has none', () => {
    const out = withTraktorGrid(block(nml([LOAD])), { bpm: 120, anchorMs: 500 }, NOW)
    expect(out).toContain('TYPE="4" START="500.000000"')
    expect(out).toContain('<GRID BPM="120.000000">')
    expect(out).toContain(LOAD)
  })

  it('writes the grid into the collection on disk, where Traktor reads it', async () => {
    const file = await onDisk(doc)
    const result = await applyTraktorBatch(file, [gridOp()], {
      session,
      ensureClosed: async () => true,
      write,
    })
    expect(result).toMatchObject({ ok: true, wrote: true, outcomes: [{ applied: true }] })
    const grid = read(await readFile(file, 'utf8'))?.grid ?? []
    expect(grid[0]).toMatchObject({ beat: 1 })
    expect(Math.round(grid[0].ms)).toBe(40)
  })

  it('refuses the grid when Traktor moved it after Surco read it', async () => {
    const file = await onDisk(doc)
    const result = await applyTraktorBatch(file, [gridOp({ gridFingerprint: 'stale' })], {
      session,
      ensureClosed: async () => true,
      write,
    })
    expect(result).toMatchObject({ outcomes: [{ applied: false }] })
    expect(await readFile(file, 'utf8')).toBe(doc)
  })

  it('locks the grid in Traktor, stamped the way Traktor stamps it, so an analysis there cannot wipe the one fixed in Surco', () => {
    const out = withTraktorGrid(block(doc), { bpm: 128.5, anchorMs: 40 }, NOW)
    expect(entryTag(out)).toBe(
      '<ENTRY LOCK="1" LOCK_MODIFICATION_TIME="2026-11-08T18:05:09" TITLE="The Power">',
    )
  })

  it('puts the lock where Traktor writes it, after the modification time', () => {
    const stamped = doc.replace(
      '<ENTRY TITLE',
      '<ENTRY MODIFIED_DATE="2026/10/29" MODIFIED_TIME="56466" TITLE',
    )
    const out = withTraktorGrid(block(stamped), { bpm: 128.5, anchorMs: 40 }, NOW)
    expect(entryTag(out)).toBe(
      '<ENTRY MODIFIED_DATE="2026/10/29" MODIFIED_TIME="56466" LOCK="1" LOCK_MODIFICATION_TIME="2026-11-08T18:05:09" TITLE="The Power">',
    )
  })

  it('saves a new grid over one already locked, since editing it in Surco is the DJ asking for the change', async () => {
    const locked = doc.replace(
      '<ENTRY TITLE',
      '<ENTRY LOCK="1" LOCK_MODIFICATION_TIME="2024-06-18T16:00:05" TITLE',
    )
    const file = await onDisk(locked)
    const result = await applyTraktorBatch(
      file,
      [{ ...gridOp(), fingerprint: readTraktorTrackCues(locked, ID)?.fingerprint ?? '' }],
      { session, ensureClosed: async () => true, write, now: () => NOW },
    )
    expect(result).toMatchObject({ outcomes: [{ applied: true }] })
    const saved = await readFile(file, 'utf8')
    expect(Math.round(read(saved)?.grid[0].ms ?? 0)).toBe(40)
    expect(entryTag(saved)).toBe(
      '<ENTRY LOCK="1" LOCK_MODIFICATION_TIME="2026-11-08T18:05:09" TITLE="The Power">',
    )
  })

  it('leaves the lock alone when only cues are saved, since the grid was not touched', async () => {
    const file = await onDisk(doc)
    await applyTraktorBatch(
      file,
      [op(doc, [...asWanted(doc), { ms: 120000, kind: HOT_KINDS[2], color: null }])],
      { session, ensureClosed: async () => true, write, now: () => NOW },
    )
    const saved = await readFile(file, 'utf8')
    expect(saved).not.toBe(doc)
    expect(entryTag(saved)).toBe('<ENTRY TITLE="The Power">')
  })

  it('refuses an impossible tempo', async () => {
    const file = await onDisk(doc)
    const result = await applyTraktorBatch(file, [gridOp({ grid: { bpm: -1, anchorMs: 0 } })], {
      session,
      ensureClosed: async () => true,
      write,
    })
    expect(result).toMatchObject({ outcomes: [{ applied: false }] })
  })

  // Surco writes a single marker, so it would move only the first and leave the DJ's later
  // ones setting the tempo from where they sit: the beats past them would not be the ones
  // Surco showed. The DJ's markers stay exactly as they were.
  it('refuses a grid on a track with several grid markers and leaves every marker in place', async () => {
    const second =
      '<CUE_V2 NAME="Beat Marker" DISPL_ORDER="0" TYPE="4" START="60000.000000" LEN="0.000000" REPEATS="-1" HOTCUE="-1"><GRID BPM="120.000000"></GRID></CUE_V2>'
    const marked = nml([GRID, second, AUTOGRID, LOAD, BLUE])
    const file = await onDisk(marked)
    const result = await applyTraktorBatch(
      file,
      [
        {
          ...op(marked, asWanted(marked)),
          grid: { bpm: 128.5, anchorMs: 40 },
          gridFingerprint: read(marked)?.gridFingerprint,
        },
      ],
      { session, ensureClosed: async () => true, write },
    )
    expect(result).toMatchObject({ outcomes: [{ applied: false }] })
    expect(await readFile(file, 'utf8')).toBe(marked)
  })

  it('refuses a grid on a format whose clock in Traktor is not measured yet', async () => {
    const file = await onDisk(doc)
    const result = await applyTraktorBatch(file, [gridOp({ path: '/Users/dj/Music/power.m4a' })], {
      session,
      ensureClosed: async () => true,
      write,
    })
    expect(result).toMatchObject({ outcomes: [{ applied: false }] })
  })
})
