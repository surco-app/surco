// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { startDraft } from '../../../shared/cueDraft'
import { type ProposalRefusal, refusalTrackOf } from '../../../shared/proposalRefusals'
import type { TrackCues } from '../../../shared/types'
import { installApi } from '../test/api'
import { cueRefusalsQuery, forgetCoveredRefusals, refuseProposal } from './proposalRefusals'

const T103 = refusalTrackOf('103', 400000)
const T104 = refusalTrackOf('104', 400000)
const GRID = Array.from({ length: 800 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
const bar = (n: number) => n * 2000
const READ: TrackCues = {
  contentId: '103',
  analysed: true,
  grid: GRID,
  strong: [],
  phrases: [],
  cues: [],
  wave: null,
  durationMs: 400000,
  fingerprint: 'f0',
  gridFingerprint: '',
}
const drafted = (cues: { ms: number; kind: number }[]) =>
  startDraft(
    cues.map((c) => ({ ...c, color: c.kind === 0 ? null : 1 })),
    'mine',
  )

function setup(refuse: Api['refuseProposal'] = async () => {}) {
  const refuseProposalApi = vi.fn<Api['refuseProposal']>(refuse)
  const logError = vi.fn<Api['logError']>()
  installApi({ refuseProposal: refuseProposalApi, logError })
  return { refuseProposalApi, logError, client: new QueryClient() }
}

describe('refuseProposal', () => {
  // The editor and the batch read the refusals from the cache, so a ✕ counts at once,
  // before main has written it.
  it('remembers the refusal in the cache and in its file', async () => {
    const { client, refuseProposalApi } = setup()
    client.setQueryData(cueRefusalsQuery.queryKey, [{ track: T103, ms: 1000 }])
    refuseProposal(client, '103', 400000, 128000)
    expect(client.getQueryData(cueRefusalsQuery.queryKey)).toEqual([
      { track: T103, ms: 1000 },
      { track: T103, ms: 128000 },
    ])
    expect(refuseProposalApi).toHaveBeenCalledWith({ track: T103, ms: 128000 })
  })

  // Auto mark waits for this answer before it can be pressed: a call that throws before it
  // returns a promise must still answer, or the button stays off for good.
  it('reads no refusals when asking for them throws at once', async () => {
    const { client } = setup()
    vi.mocked(window.api).cueRefusals = vi.fn<Api['cueRefusals']>(() => {
      throw new Error('not wired')
    })
    await expect(client.fetchQuery(cueRefusalsQuery)).resolves.toEqual([])
  })

  // The first read of the refusals can still be on its way when the DJ gives a ✕: landing
  // after it, that read would drop the ✕ and the suggestion would come back.
  it('keeps a ✕ given while the first read of the refusals is on its way', async () => {
    const { client } = setup()
    let answer: (r: ProposalRefusal[]) => void = () => {}
    vi.mocked(window.api).cueRefusals = vi.fn<Api['cueRefusals']>(
      () =>
        new Promise((r) => {
          answer = r
        }),
    )
    const reading = client.prefetchQuery(cueRefusalsQuery)
    refuseProposal(client, '103', 400000, 128000)
    answer([])
    await reading
    expect(client.getQueryData(cueRefusalsQuery.queryKey)).toEqual([{ track: T103, ms: 128000 }])
  })

  // The read it stopped held the ✕ given on other days: read again once main keeps the new one.
  it('reads again the refusals it stopped reading, the new ✕ among them', async () => {
    const { client } = setup()
    const old = { track: T104, ms: 1000 }
    let first = true
    vi.mocked(window.api).cueRefusals = vi.fn<Api['cueRefusals']>(async () => {
      if (!first) return [old, { track: T103, ms: 128000 }]
      first = false
      return new Promise(() => {})
    })
    void client.prefetchQuery(cueRefusalsQuery)
    refuseProposal(client, '103', 400000, 128000)
    await vi.waitFor(() =>
      expect(client.getQueryData(cueRefusalsQuery.queryKey)).toEqual([
        old,
        { track: T103, ms: 128000 },
      ]),
    )
  })

  it('logs a refusal main could not keep instead of failing the ✕', async () => {
    const { client, logError } = setup(async () => {
      throw new Error('disk full')
    })
    refuseProposal(client, '103', 400000, 128000)
    await vi.waitFor(() => expect(logError).toHaveBeenCalledWith('Error: disk full'))
  })
})

describe('cueRefusalsQuery', () => {
  // An unreadable file must not keep Auto mark from proposing on its own: it waits for this.
  it('reads none when main cannot answer', async () => {
    installApi({
      cueRefusals: vi.fn<Api['cueRefusals']>(async () => {
        throw new Error('gone')
      }),
    })
    expect(await new QueryClient().fetchQuery(cueRefusalsQuery)).toEqual([])
  })
})

describe('forgetCoveredRefusals', () => {
  const REFUSED: ProposalRefusal[] = [
    { track: T103, ms: bar(64) },
    { track: T103, ms: bar(128) },
    { track: T104, ms: bar(64) },
  ]

  function covering(refusals: ProposalRefusal[] = REFUSED) {
    const forgetRefusals = vi.fn<Api['forgetRefusals']>(async () => {})
    const trackCues = vi.fn<Api['cues']['trackCues']>(async (id) => ({ ...READ, contentId: id }))
    installApi({
      forgetRefusals,
      cueRefusals: vi.fn<Api['cueRefusals']>(async () => refusals),
      cues: { trackCues },
    })
    return { forgetRefusals, trackCues, client: new QueryClient() }
  }

  // A drop the DJ saved where they once removed a suggestion is their answer now: the ✕ no
  // longer stands, so the suggestion may come back if that drop is taken away again.
  it('forgets the refusals a saved drop lands on, and only those', async () => {
    const { client, forgetRefusals } = covering()
    client.setQueryData(cueRefusalsQuery.queryKey, REFUSED)
    await forgetCoveredRefusals(client, [
      { contentId: '103', draft: drafted([{ ms: bar(64) + 500, kind: 0 }]) },
    ])
    expect(forgetRefusals).toHaveBeenCalledWith([{ track: T103, ms: bar(64) }])
    expect(client.getQueryData(cueRefusalsQuery.queryKey)).toEqual([
      { track: T103, ms: bar(128) },
      { track: T104, ms: bar(64) },
    ])
  })

  it('forgets a ✕ given while the track read a second longer', async () => {
    const at246 = { track: refusalTrackOf('103', 245600), ms: bar(64) }
    const save = async (durationMs: number) => {
      const { client, forgetRefusals } = covering([at246])
      vi.mocked(window.api.cues.trackCues).mockResolvedValue({ ...READ, durationMs })
      client.setQueryData(cueRefusalsQuery.queryKey, [at246])
      await forgetCoveredRefusals(client, [
        { contentId: '103', draft: drafted([{ ms: bar(64), kind: 0 }]) },
      ])
      return { forgetRefusals, left: client.getQueryData(cueRefusalsQuery.queryKey) }
    }
    const near = await save(245400)
    expect(near.forgetRefusals).toHaveBeenCalledTimes(1)
    expect(near.left).toEqual([])
    const far = await save(243400)
    expect(far.forgetRefusals).not.toHaveBeenCalled()
    expect(far.left).toEqual([at246])
  })

  // A ✕ is kept on the program's grid: a drop saved on a grid the DJ moved a bar lands on it
  // where that drop sits on the program's grid, not where the moved grid drew it.
  it('forgets the refusal a drop saved on a grid moved a bar lands on, measured on the program grid', async () => {
    const { client, forgetRefusals } = covering()
    const moved = {
      ...drafted([{ ms: bar(64) + 2000, kind: 0 }]),
      grid: { bpm: 120, anchorMs: 2000 },
    }
    await forgetCoveredRefusals(client, [{ contentId: '103', draft: moved }])
    expect(forgetRefusals).toHaveBeenCalledWith([{ track: T103, ms: bar(64) }])
  })

  it('reads the refusals when nothing read them yet', async () => {
    const { client, forgetRefusals } = covering()
    await forgetCoveredRefusals(client, [
      { contentId: '103', draft: drafted([{ ms: bar(64), kind: 0 }]) },
    ])
    expect(forgetRefusals).toHaveBeenCalledWith([{ track: T103, ms: bar(64) }])
  })

  it('forgets nothing for a draft with only hot cues, since a hot cue is no drop', async () => {
    const { client, forgetRefusals } = covering()
    await forgetCoveredRefusals(client, [
      { contentId: '103', draft: drafted([{ ms: bar(64), kind: 1 }]) },
    ])
    expect(forgetRefusals).not.toHaveBeenCalled()
  })

  // Every save of the batch passes here: reading the cues of tracks with no ✕ would cost a
  // read per track for nothing.
  it('reads nothing of a track without refusals', async () => {
    const { client, trackCues } = covering([{ track: T104, ms: bar(64) }])
    await forgetCoveredRefusals(client, [
      { contentId: '103', draft: drafted([{ ms: bar(64), kind: 0 }]) },
    ])
    expect(trackCues).not.toHaveBeenCalled()
  })
})
