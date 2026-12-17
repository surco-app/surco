import { mkdirSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  AFTER_THE_DROP,
  CALLS_ONLY,
  type CueFlow,
  MIX_IN,
  MY_FLOW,
  ONE_AT_32,
  REKORDBOX_PHRASES,
  START_AND_DROP,
  START_AND_END,
} from '../shared/cueFlows'
import type { RekordboxQueueState } from '../shared/types'
import { anlzFile, pqtzSection, pssiSection } from './anlzFixture'
import { completableOps, completeOnClose } from './rekordboxCompleteOnClose'
import { openRekordboxDb } from './rekordboxDb'
import { ORGANISE_FIXTURE, writeRekordboxPlaylistFixture } from './rekordboxPlaylistsFixture'
import type { RekordboxQueue } from './rekordboxQueue'
import type { CuesOp } from './rekordboxQueueOps'

const ANLZ = '/PIONEER/USBANLZ/1/a/ANLZ0000.DAT'
const BEATS = Array.from({ length: 800 }, (_, i) => i * 500)

type CueRow = NonNullable<Parameters<typeof writeRekordboxPlaylistFixture>[1]['cueRows']>[number]

// rekordbox's phrases for the track: intro, a chorus at 1:04 and the outro at 2:40.
const PHRASES_EXT = anlzFile(
  pssiSection(1, [
    { beat: 1, kind: 1 },
    { beat: 129, kind: 5 },
    { beat: 321, kind: 6 },
  ]),
)

async function callsCollection(cueRows: CueRow[], ext?: Buffer): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'surco-rbcalls-'))
  const path = join(dir, 'master.db')
  writeRekordboxPlaylistFixture(path, {
    ...ORGANISE_FIXTURE,
    content: ORGANISE_FIXTURE.content.map((c) =>
      c.ID === '101' ? { ...c, AnalysisDataPath: ANLZ } : c,
    ),
    cueRows,
  })
  mkdirSync(join(dir, 'share/PIONEER/USBANLZ/1/a'), { recursive: true })
  writeFileSync(join(dir, 'share', ANLZ), anlzFile(pqtzSection(BEATS)))
  if (ext) writeFileSync(join(dir, 'share', ANLZ.replace('.DAT', '.EXT')), ext)
  return path
}

function opsOf(path: string, flow: CueFlow): CuesOp[] {
  const db = openRekordboxDb(path, { readonly: true })
  if (!db) throw new Error('did not open')
  try {
    return completableOps(db, join(path, '../share'), flow, () => 'op')
  } finally {
    db.close()
  }
}

async function collection(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'surco-rbcomplete-'))
  const path = join(dir, 'master.db')
  writeRekordboxPlaylistFixture(path, {
    ...ORGANISE_FIXTURE,
    content: ORGANISE_FIXTURE.content.map((c) =>
      ['101', '102', '103'].includes(c.ID) ? { ...c, AnalysisDataPath: ANLZ } : c,
    ),
    cueRows: [
      { ID: '11', ContentID: '101', InMsec: 128000, Kind: 0, ColorTableIndex: null },
      { ID: '12', ContentID: '102', InMsec: 128000, Kind: 0, ColorTableIndex: null },
      { ID: '13', ContentID: '102', InMsec: 1000, Kind: 1, ColorTableIndex: 32 },
      { ID: '14', ContentID: '104', InMsec: 128000, Kind: 0, ColorTableIndex: null },
    ],
  })
  mkdirSync(join(dir, 'share/PIONEER/USBANLZ/1/a'), { recursive: true })
  writeFileSync(join(dir, 'share', ANLZ), anlzFile(pqtzSection(BEATS)))
  return path
}

const EMPTY: RekordboxQueueState = { tracks: 0, changes: 0, items: [] }

function queue(state: RekordboxQueueState = EMPTY, queued: Record<string, CuesOp> = {}) {
  return {
    enqueue: vi.fn<RekordboxQueue['enqueue']>(),
    cuesOp: vi.fn<RekordboxQueue['cuesOp']>((id) => queued[id]),
    state: vi.fn<RekordboxQueue['state']>(() => state),
  }
}

describe('completableOps', () => {
  it('completes only tracks with drops, no hot cue at all and a grid, the only ones fits_plan can never refuse', async () => {
    const path = await collection()
    const db = openRekordboxDb(path, { readonly: true })
    if (!db) throw new Error('did not open')
    const ops = completableOps(db, join(path, '../share'), MY_FLOW, () => 'op')
    expect(ops).toEqual([
      {
        id: 'op',
        kind: 'cues',
        contentId: '101',
        path: '/Volumes/Public/Music/Night Train.aiff',
        label: 'Night Train',
        wanted: [
          { id: '11', ms: 128000, kind: 0, color: null },
          { ms: 32000, kind: 1, color: 42 },
          { ms: 32000, kind: 0, color: null },
          { ms: 64000, kind: 2, color: 22 },
          { ms: 64000, kind: 0, color: null },
          { ms: 96000, kind: 3, color: 1 },
          { ms: 96000, kind: 0, color: null },
        ],
        fingerprint: '11|0|128000|',
      },
    ])
    db.close()
  })

  it('completes with the flow the DJ chose, one green cue at 32 bars and no CALL under it', async () => {
    const path = await collection()
    const db = openRekordboxDb(path, { readonly: true })
    if (!db) throw new Error('did not open')
    expect(completableOps(db, join(path, '../share'), ONE_AT_32, () => 'op')[0].wanted).toEqual([
      { id: '11', ms: 128000, kind: 0, color: null },
      { ms: 64000, kind: 1, color: 22 },
    ])
    db.close()
  })

  it('completes a flow with a CALL rule once, so the CALLs it placed never read as drops on the next close', async () => {
    const callBack: CueFlow = {
      id: 'c',
      name: '',
      markPoint: true,
      rules: [
        {
          from: 'drop',
          direction: 'back',
          bars: 16,
          repeat: 2,
          when: 'fits',
          place: 'call',
          color: { fixed: 1 },
        },
      ],
    }
    let rows: CueRow[] = [
      { ID: '11', ContentID: '101', InMsec: 128000, Kind: 0, ColorTableIndex: null },
    ]
    const first = opsOf(await callsCollection(rows), callBack)
    expect(first).toHaveLength(1)
    rows =
      first[0].wanted?.map((w, i) => ({
        ID: w.id ?? `n${i}`,
        ContentID: '101',
        InMsec: w.ms,
        Kind: w.kind,
        ColorTableIndex: w.color,
      })) ?? []
    for (let close = 0; close < 3; close++)
      expect(opsOf(await callsCollection(rows), callBack)).toEqual([])
  }, 30_000)

  it('never counts down to a memory loop, which is a loop and not a drop', async () => {
    const path = await callsCollection([
      { ID: '11', ContentID: '101', InMsec: 128000, Kind: 0, ColorTableIndex: null },
      {
        ID: 'l',
        ContentID: '101',
        InMsec: 200000,
        Kind: 0,
        ColorTableIndex: null,
        OutMsec: 204000,
      },
    ])
    const [op] = opsOf(path, MY_FLOW)
    expect(op.wanted?.filter((w) => w.kind !== 0).map((w) => w.ms)).toEqual([32000, 64000, 96000])
    expect(op.wanted).toContainEqual({ id: 'l', ms: 200000, kind: 0, color: null })
  })

  // rekordbox shows only the first 10 memory cues of a track and hides the rest, so the twins
  // the flow puts under its hot cues stop at ten while the hot cues themselves still go in.
  it('adds the twins of its hot cues only up to the ten CALLs rekordbox shows', async () => {
    const loops: CueRow[] = Array.from({ length: 8 }, (_, i) => ({
      ID: `l${i}`,
      ContentID: '101',
      InMsec: 200000 + i * 8000,
      Kind: 0,
      ColorTableIndex: null,
      OutMsec: 204000 + i * 8000,
    }))
    const [op] = opsOf(
      await callsCollection([
        { ID: '11', ContentID: '101', InMsec: 128000, Kind: 0, ColorTableIndex: null },
        ...loops,
      ]),
      MY_FLOW,
    )
    expect(op.wanted?.filter((w) => w.kind !== 0).map((w) => w.ms)).toEqual([32000, 64000, 96000])
    expect(op.wanted?.filter((w) => w.kind === 0)).toHaveLength(10)
  })

  // Completion fills in the countdown to the drops a track has. rekordbox leaves a CALL on the
  // first beat of every track it analyses; a start cue alone on top of it is no countdown, and
  // writing it on close would touch every analysed track of the library.
  it('leaves a track whose flow would add only the start cue', async () => {
    const path = await callsCollection([
      { ID: '11', ContentID: '101', InMsec: 0, Kind: 0, ColorTableIndex: null },
    ])
    expect(opsOf(path, START_AND_DROP)).toEqual([])
  })

  // rekordbox leaves a CALL in the first bar of every track it analyses. Under the new flows that
  // CALL is no drop to complete: an outro cue, a cue after it or a start written there would
  // touch every analysed track of the library on close.
  it.each([START_AND_DROP, START_AND_END, AFTER_THE_DROP, REKORDBOX_PHRASES])(
    'leaves a track whose only CALL is in the first bar under $id',
    async (flow) => {
      const path = await callsCollection(
        [{ ID: '11', ContentID: '101', InMsec: 1000, Kind: 0, ColorTableIndex: null }],
        PHRASES_EXT,
      )
      expect(opsOf(path, flow)).toEqual([])
    },
  )

  // Hot cues the DJ placed further on are no drop either: the track still has only rekordbox's CALL.
  it.each([START_AND_END, REKORDBOX_PHRASES])(
    'leaves a track with the DJ’s hot cues whose only CALL is in the first bar under $id',
    async (flow) => {
      const path = await callsCollection(
        [
          { ID: '11', ContentID: '101', InMsec: 1000, Kind: 0, ColorTableIndex: null },
          { ID: '12', ContentID: '101', InMsec: 48000, Kind: 1, ColorTableIndex: 5 },
        ],
        PHRASES_EXT,
      )
      expect(opsOf(path, flow)).toEqual([])
    },
  )

  it('completes a track with a drop CALL under Entrada y salida, outro cue included', async () => {
    const path = await callsCollection(
      [{ ID: '11', ContentID: '101', InMsec: 64000, Kind: 0, ColorTableIndex: null }],
      PHRASES_EXT,
    )
    const [op] = opsOf(path, START_AND_END)
    expect(op.wanted?.filter((w) => w.kind !== 0).map((w) => [w.ms, w.color])).toEqual([
      [0, 32],
      [32000, 22],
      [160000, 42],
    ])
  })

  // rekordbox's own CALL in the first bar is no drop under the new flows: Después del drop
  // counts 16 bars after the real drop only, and the CALL stays as it is.
  it('places the hot cue after the real drop only with Después del drop, not after rekordbox’s first-bar CALL', async () => {
    const path = await callsCollection([
      { ID: '10', ContentID: '101', InMsec: 1000, Kind: 0, ColorTableIndex: null },
      { ID: '11', ContentID: '101', InMsec: 64000, Kind: 0, ColorTableIndex: null },
    ])
    const [op] = opsOf(path, AFTER_THE_DROP)
    expect(op.wanted).toEqual([
      { id: '10', ms: 1000, kind: 0, color: null },
      { id: '11', ms: 64000, kind: 0, color: null },
      { ms: 96000, kind: 1, color: 35 },
    ])
  })

  it('writes with Mix in 64 what it always wrote on a track with rekordbox’s first-bar CALL', async () => {
    const path = await callsCollection([
      { ID: '10', ContentID: '101', InMsec: 1000, Kind: 0, ColorTableIndex: null },
      { ID: '11', ContentID: '101', InMsec: 64000, Kind: 0, ColorTableIndex: null },
    ])
    expect(opsOf(path, MIX_IN)[0].wanted).toEqual([
      { id: '10', ms: 1000, kind: 0, color: null },
      { id: '11', ms: 64000, kind: 0, color: null },
      { ms: 32000, kind: 1, color: 22 },
    ])
  })

  it('writes the start cue along with the countdown to a drop', async () => {
    const path = await callsCollection([
      { ID: '11', ContentID: '101', InMsec: 128000, Kind: 0, ColorTableIndex: null },
    ])
    const [op] = opsOf(path, START_AND_DROP)
    expect(op.wanted?.filter((w) => w.kind !== 0).map((w) => [w.ms, w.color])).toEqual([
      [0, 32],
      [96000, 22],
    ])
  })

  it('writes with Mix in 64 the countdown it always wrote', async () => {
    const path = await callsCollection([
      { ID: '11', ContentID: '101', InMsec: 128000, Kind: 0, ColorTableIndex: null },
    ])
    expect(opsOf(path, MIX_IN)[0].wanted).toEqual([
      { id: '11', ms: 128000, kind: 0, color: null },
      { ms: 96000, kind: 1, color: 22 },
    ])
  })

  it('has nothing to complete with Solo CALL, since the drops already are the CALLs', async () => {
    const path = await collection()
    const db = openRekordboxDb(path, { readonly: true })
    if (!db) throw new Error('did not open')
    expect(completableOps(db, join(path, '../share'), CALLS_ONLY)).toEqual([])
    db.close()
  })
})

describe('completeOnClose', () => {
  it('queues the completion of the collection it reads when the option is on', async () => {
    const path = await collection()
    const q = queue()
    await completeOnClose({
      enabled: () => true,
      collection: () => path,
      queue: q,
      flow: () => MY_FLOW,
    })
    expect(q.enqueue).toHaveBeenCalledWith([expect.objectContaining({ contentId: '101' })])
  })

  it('queues the set of the flow it is given, not the fixed one', async () => {
    const path = await collection()
    const q = queue()
    await completeOnClose({
      enabled: () => true,
      collection: () => path,
      queue: q,
      flow: () => ONE_AT_32,
    })
    expect(q.enqueue).toHaveBeenCalledWith([
      expect.objectContaining({
        wanted: [
          { id: '11', ms: 128000, kind: 0, color: null },
          { ms: 64000, kind: 1, color: 22 },
        ],
      }),
    ])
  })

  it('never replaces cues the user queued for a track, since enqueue swaps an op with the same key', async () => {
    const path = await collection()
    const mine: CuesOp = {
      id: 'mine',
      kind: 'cues',
      contentId: '101',
      path: '/Volumes/Public/Music/Night Train.aiff',
      label: 'Night Train',
      wanted: [{ id: '11', ms: 128000, kind: 0, color: null }],
      fingerprint: '11|0|128000|',
    }
    const q = queue(EMPTY, { '101': mine })
    await completeOnClose({
      enabled: () => true,
      collection: () => path,
      queue: q,
      flow: () => MY_FLOW,
    })
    expect(q.enqueue).not.toHaveBeenCalled()
  })

  // The DJ is editing that track in Surco: writing the flow under the draft would change
  // the track the draft was built on, and the draft would be thrown away with their work.
  it('leaves alone a track the DJ holds unsaved cues for in Surco', async () => {
    const path = await collection()
    const q = queue()
    await completeOnClose({
      enabled: () => true,
      collection: () => path,
      queue: q,
      flow: () => MY_FLOW,
      unsaved: () => new Set(['101']),
    })
    expect(q.enqueue).not.toHaveBeenCalled()
  })

  // rekordbox's phrases and grid on that row are another audio's: a flow laid on them puts the
  // DJ's hot cues where this file has no such moment.
  it('writes no flow onto a track whose analysis is of another audio', async () => {
    const path = await collection()
    const q = queue()
    const otherAudio = vi.fn(async (_ids: string[]) => new Set(['101']))
    await completeOnClose({
      enabled: () => true,
      collection: () => path,
      queue: q,
      flow: () => MY_FLOW,
      otherAudio,
    })
    expect(otherAudio).toHaveBeenCalledWith(['101'])
    expect(q.enqueue).not.toHaveBeenCalled()
  })

  it('adds nothing to a halted queue, whose next write would replace the only good backup', async () => {
    const path = await collection()
    const q = queue({ ...EMPTY, halted: true })
    await completeOnClose({
      enabled: () => true,
      collection: () => path,
      queue: q,
      flow: () => MY_FLOW,
    })
    expect(q.enqueue).not.toHaveBeenCalled()
  })

  // What waits for another collection stays in that collection's own queue, so it no longer
  // keeps this one from being completed.
  it('completes the collection in use while another collection has changes waiting', async () => {
    const path = await collection()
    const q = queue({ ...EMPTY, elsewhere: 3 })
    await completeOnClose({
      enabled: () => true,
      collection: () => path,
      queue: q,
      flow: () => MY_FLOW,
    })
    expect(q.enqueue).toHaveBeenCalledWith([expect.objectContaining({ contentId: '101' })])
  })

  it('does nothing when the option is off, which is the default', async () => {
    const path = await collection()
    const q = queue()
    await completeOnClose({
      enabled: () => false,
      collection: () => path,
      queue: q,
      flow: () => MY_FLOW,
    })
    expect(q.enqueue).not.toHaveBeenCalled()
  })

  it('does nothing without a collection and survives one that cannot be opened', async () => {
    const q = queue()
    await completeOnClose({
      enabled: () => true,
      collection: () => '',
      queue: q,
      flow: () => MY_FLOW,
    })
    await completeOnClose({
      enabled: () => true,
      collection: () => join(tmpdir(), 'surco-missing', 'master.db'),
      queue: q,
      flow: () => MY_FLOW,
    })
    expect(q.enqueue).not.toHaveBeenCalled()
  })
})
