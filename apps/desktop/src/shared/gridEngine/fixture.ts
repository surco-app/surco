import type { GridEngine } from './engine'

// A stand-in for an engine that has an opinion, so the public plumbing can be tested without
// the private one: it reads every track, and lays on what it heard wherever the tempo holds.
export const fixtureGridEngine: GridEngine = {
  lays: true,
  measure: () => ({ lays: 1 }),
  laysOnHeard: ({ fit, sameTempo }) => fit.engineData?.lays === 1 && sameTempo,
  wantsMeasure: ({ fit, sameTempo }) => fit.engineData === undefined && sameTempo,
}
