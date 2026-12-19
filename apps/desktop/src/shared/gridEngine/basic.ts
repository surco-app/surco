import type { GridEngine } from './engine'

export const basicGridEngine: GridEngine = {
  measure: () => undefined,
  laysOnHeard: () => false,
  wantsMeasure: () => false,
}

export default basicGridEngine
