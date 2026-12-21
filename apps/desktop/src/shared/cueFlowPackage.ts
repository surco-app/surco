import { type CueFlow, normalizeFlowBody, type SharedFlow } from './cueFlows'

export type { SharedFlow }

export const CUE_FLOW_PACKAGE_VERSION = 1
export const CUE_FLOW_EXT = '.surcoflow'

const WEB_LINK = 'https://getsurco.app/marcar#'
const WEB_LINK_PATTERN = /^https?:\/\/(?:www\.)?getsurco\.app\/marcar\/?#/i
const APP_LINK = 'surcoapp://flow/'
const FRAGMENT = /^[A-Za-z0-9_-]+$/

export function packCueFlow(flow: CueFlow, name: string): string {
  const { id: _id, ...body } = flow
  return JSON.stringify({ surcoflow: CUE_FLOW_PACKAGE_VERSION, flow: { ...body, name } })
}

export type Unpacked = { ok: true; flow: SharedFlow } | { ok: false; reason: 'invalid' | 'newer' }

export function unpackCueFlow(text: string): Unpacked {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'invalid' }
  }
  if (!parsed || typeof parsed !== 'object') return { ok: false, reason: 'invalid' }
  const { surcoflow, flow } = parsed as Record<string, unknown>
  if (typeof surcoflow !== 'number' || !Number.isInteger(surcoflow) || surcoflow < 1)
    return { ok: false, reason: 'invalid' }
  if (surcoflow > CUE_FLOW_PACKAGE_VERSION) return { ok: false, reason: 'newer' }
  if (!flow || typeof flow !== 'object') return { ok: false, reason: 'invalid' }
  const body = flow as Record<string, unknown>
  if (!Array.isArray(body.rules)) return { ok: false, reason: 'invalid' }
  return { ok: true, flow: normalizeFlowBody(body) }
}

// Buffer does not exist in the renderer, and the website reads these links in a browser too.
function toFragment(pack: string): string {
  const bytes = new TextEncoder().encode(pack)
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromFragment(fragment: string): string | null {
  if (!FRAGMENT.test(fragment)) return null
  try {
    const binary = atob(fragment.replace(/-/g, '+').replace(/_/g, '/'))
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0))
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

export const cueFlowWebLink = (pack: string): string => WEB_LINK + toFragment(pack)

export const cueFlowAppLink = (pack: string): string => APP_LINK + toFragment(pack)

export function packOfLink(link: string): string | null {
  const text = link
    .trim()
    .replace(/[).,;]+$/, '')
    .replace(/%23/gi, '#')
  if (text.startsWith(APP_LINK)) return fromFragment(text.slice(APP_LINK.length))
  const web = WEB_LINK_PATTERN.exec(text)
  if (web) return fromFragment(text.slice(web[0].length))
  return text.includes('/') || text.includes('#') ? null : fromFragment(text)
}

const rulesOf = (flow: SharedFlow): string =>
  JSON.stringify({ markPoint: flow.markPoint, rules: flow.rules, foreign: flow.foreign })

export function addImportedFlow(
  flows: CueFlow[],
  incoming: SharedFlow,
  newId: string,
  nameOf: (f: CueFlow) => string,
): { flows: CueFlow[]; id: string } {
  const same = flows.find((f) => rulesOf(f) === rulesOf(incoming))
  if (same) return { flows, id: same.id }
  const taken = new Set(flows.map(nameOf))
  let name = incoming.name
  for (let n = 2; taken.has(name); n++) name = `${incoming.name} ${n}`
  return { flows: [...flows, { ...incoming, id: newId, name }], id: newId }
}
