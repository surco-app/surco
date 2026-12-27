import log from 'electron-log/main'
import { type ProposalRefusal, sameRefusal } from '../shared/proposalRefusals'
import type { QueueStore } from './rekordboxQueue'

export const MAX_REFUSALS = 2000

export interface CueRefusals {
  refusals: () => ProposalRefusal[]
  refuse: (r: ProposalRefusal) => void
  forgetRefusals: (rs: ProposalRefusal[]) => void
}

export function isRefusal(r: unknown): r is ProposalRefusal {
  const x = r as Partial<ProposalRefusal> | null
  return typeof x?.track === 'string' && x.track !== '' && Number.isFinite(x.ms)
}

// Read as the app starts, so a file it cannot open costs the DJ his ✕ and never the start.
function readRefusals(store: Pick<QueueStore, 'read'>): ProposalRefusal[] {
  try {
    const text = store.read()
    if (!text) return []
    const refused = (JSON.parse(text) as { refused?: unknown } | null)?.refused
    return Array.isArray(refused) ? refused.filter(isRefusal) : []
  } catch (err) {
    log.warn(`cue refusals unreadable, starting empty: ${String(err)}`)
    return []
  }
}

// Refusals stay on this Mac: the ids they hash belong to this library, so another Mac's track
// with the same id is not the one the DJ answered.
export function createCueRefusals(store: Pick<QueueStore, 'read' | 'write'>): CueRefusals {
  let refused = readRefusals(store)
  const save = () => store.write(JSON.stringify({ version: 1, refused }))
  return {
    refusals: () => refused,
    refuse(r) {
      if (refused.some((x) => sameRefusal(x, r))) return
      refused = [...refused, r].slice(-MAX_REFUSALS)
      save()
    },
    forgetRefusals(rs) {
      const kept = refused.filter((x) => !rs.some((r) => sameRefusal(x, r)))
      if (kept.length === refused.length) return
      refused = kept
      save()
    },
  }
}
