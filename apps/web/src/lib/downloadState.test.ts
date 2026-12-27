import { describe, expect, it } from 'vitest'
import { downloadState } from './downloadState'

describe('downloadState', () => {
  it('is ready once an installer URL resolved', () => {
    expect(downloadState({ href: 'https://example.test/Surco-arm64.dmg' })).toBe('ready')
  })

  it('is pending while the fetch is still in flight', () => {
    expect(downloadState({ href: null, settled: false })).toBe('pending')
  })

  // A successful fetch that carries no installer for this platform is a genuine gap
  // (a brand-new OS, or a release whose assets are still uploading), not an outage.
  it('is unsupported when the request succeeded but carried no installer', () => {
    expect(downloadState({ href: null, settled: true })).toBe('unsupported')
  })
})
