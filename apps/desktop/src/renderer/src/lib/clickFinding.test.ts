import { describe, expect, it } from 'vitest'
import { clickFinding } from './clickFinding'

// The line over the wave tells the DJ whether there is one spot to listen to or the clicks run
// through the track. It says where they are and never what they are, which nothing measured
// can tell.
describe('clickFinding', () => {
  it('finds nothing in a track without clicks', () => {
    expect(clickFinding([])).toEqual({ kind: 'none' })
  })

  it('names the first click of a cluster, the place to start listening', () => {
    expect(clickFinding([260, 262, 284])).toEqual({ kind: 'together', atSec: 260 })
  })

  it('counts exactly 30 s as one stretch and anything past it as spread', () => {
    expect(clickFinding([10, 40])).toEqual({ kind: 'together', atSec: 10 })
    expect(clickFinding([10, 40.1])).toEqual({ kind: 'spread' })
  })

  it('says a track with clicks far apart has them spread', () => {
    expect(clickFinding([10, 200])).toEqual({ kind: 'spread' })
  })

  it('places a single click where it is', () => {
    expect(clickFinding([42])).toEqual({ kind: 'together', atSec: 42 })
  })
})
