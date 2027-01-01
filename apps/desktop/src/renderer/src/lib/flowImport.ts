import type { Unpacked } from '../../../shared/cueFlowPackage'

type FlowRefusal = Extract<Unpacked, { ok: false }>['reason']

let pressed: ((reason: FlowRefusal) => void) | null = null

// Every flow reaches App by the same road, a file opened from the desktop and a link too. One
// picked inside a window is told there when it is not a flow, as the window covers the bar.
export async function importFlow(onRefused: (reason: FlowRefusal) => void): Promise<void> {
  pressed = onRefused
  try {
    await window.api.importCueFlow()
  } finally {
    if (pressed === onRefused) pressed = null
  }
}

// False with nobody waiting for it in a window.
export function refusedInWindow(reason: FlowRefusal): boolean {
  pressed?.(reason)
  return pressed !== null
}

export const FLOW_REFUSED: Record<FlowRefusal, string> = {
  invalid: 'settings.cueFlows.notAFlow',
  newer: 'settings.cueFlows.newerFlow',
}
