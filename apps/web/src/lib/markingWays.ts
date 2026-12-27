import {
  cueFlowAppLink,
  cueFlowWebLink,
  packCueFlow,
  type SharedFlow,
  unpackCueFlow,
} from '@surco/shared/cueFlowPackage'
import { BUNDLED_FLOWS, sameFlowRules } from '@surco/shared/cueFlows'
import type { CueFlowWords } from './cueFlowWords'
import { SHARED_FLOW_PATH } from './nav'

export type MarkingWay = { bundled: string } | { pack: string }

// Vicent adds { pack } entries from the links DJs send him.
export const MARKING_WAYS: MarkingWay[] = BUNDLED_FLOWS.map((flow) => ({ bundled: flow.id }))

export type MarkingWayRow = {
  pack: string
  flow: SharedFlow
  name: string
  description: string | null
  href: string
  openHref: string
}

function packOf(way: MarkingWay, words: CueFlowWords): { pack: string; shippedId?: string } {
  if ('pack' in way) return { pack: way.pack }
  const flow = BUNDLED_FLOWS.find((f) => f.id === way.bundled)
  if (!flow) throw new Error(`No bundled flow ${way.bundled}`)
  return { pack: packCueFlow(flow, words(`cueFlows.builtIn.${flow.id}`)), shippedId: flow.id }
}

export function markingWayRows(ways: MarkingWay[], words: CueFlowWords): MarkingWayRow[] {
  return ways.map((way) => {
    const { pack, shippedId } = packOf(way, words)
    const read = unpackCueFlow(pack)
    if (!read.ok) throw new Error(`A marking way does not unpack: ${read.reason}`)
    const id = shippedId ?? BUNDLED_FLOWS.find((b) => sameFlowRules(b, read.flow))?.id
    const key = `cueFlows.description.${id}`
    const description = id && words(key) !== key ? words(key) : null
    return {
      pack,
      flow: read.flow,
      name: read.flow.name,
      description,
      href: `${SHARED_FLOW_PATH}#${cueFlowWebLink(pack).split('#')[1]}`,
      openHref: cueFlowAppLink(pack),
    }
  })
}
