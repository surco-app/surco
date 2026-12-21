// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { refusalTrackOf } from '../../../shared/proposalRefusals'
import { installApi } from '../test/api'
import { cueRefusalsQuery, refuseProposal } from './proposalRefusals'

const T103 = refusalTrackOf('103', 400000)

function setup(refuse: Api['refuseProposal'] = async () => {}) {
  const refuseProposalApi = vi.fn<Api['refuseProposal']>(refuse)
  const logError = vi.fn<Api['logError']>()
  installApi({ refuseProposal: refuseProposalApi, logError })
  return { refuseProposalApi, logError, client: new QueryClient() }
}

describe('refuseProposal', () => {
  // The editor and the batch read the refusals from the cache, so a ✕ counts at once,
  // before main has written it.
  it('remembers the refusal in the cache and in the taste file', async () => {
    const { client, refuseProposalApi } = setup()
    client.setQueryData(cueRefusalsQuery.queryKey, [{ track: T103, ms: 1000 }])
    refuseProposal(client, '103', 400000, 128000)
    expect(client.getQueryData(cueRefusalsQuery.queryKey)).toEqual([
      { track: T103, ms: 1000 },
      { track: T103, ms: 128000 },
    ])
    expect(refuseProposalApi).toHaveBeenCalledWith({ track: T103, ms: 128000 })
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
