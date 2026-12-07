import { describe, expect, it } from 'vitest'
import { stretchWorkletSource } from './stretchWorklet'

describe('stretchWorkletSource', () => {
  it('returns the worklet module the package would have put in a blob, so it can be served from the app origin instead', async () => {
    const code = await stretchWorkletSource()
    expect(code).toContain('registerProcessor')
    expect(code).toContain('signalsmith-stretch')
  })
})
