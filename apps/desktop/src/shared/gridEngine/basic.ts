import type { GridEngine } from './engine'

export const basicGridEngine: GridEngine = {
  lays: false,
  measure: () => undefined,
  laysOnHeard: () => false,
  wantsMeasure: () => false,
}

export default basicGridEngine
