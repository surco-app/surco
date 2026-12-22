// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  fastDurationMs,
  panelDurationMs,
  prefersReducedMotion,
  scrollBehavior,
  standardEasing,
} from './motion'

afterEach(() => {
  vi.unstubAllGlobals()
  document.documentElement.removeAttribute('style')
})

function stubMotion(reduce: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduce && query === '(prefers-reduced-motion: reduce)',
  }))
}

// Script-driven motion (a height tween, a smooth scroll) is invisible to the CSS media
// query, so it has to ask the OS itself; asking wrong means animating for someone who
// said motion makes them ill.
describe('prefersReducedMotion', () => {
  it('reports the reduce request', () => {
    stubMotion(true)
    expect(prefersReducedMotion()).toBe(true)
  })

  it('reports no request when motion is allowed', () => {
    stubMotion(false)
    expect(prefersReducedMotion()).toBe(false)
  })

  // Without matchMedia there is no way to know, and the app's default is its designed
  // motion, not a crash.
  it('treats a missing matchMedia as no request', () => {
    vi.stubGlobal('matchMedia', undefined)
    expect(prefersReducedMotion()).toBe(false)
  })
})

// Every scripted scroll in the app was hard-coded smooth, gliding the list or the editor
// for someone who asked for no motion. The behaviour is chosen per scroll from the request.
describe('scrollBehavior', () => {
  it('jumps under reduced motion', () => {
    stubMotion(true)
    expect(scrollBehavior()).toBe('auto')
  })

  it('glides when motion is allowed', () => {
    stubMotion(false)
    expect(scrollBehavior()).toBe('smooth')
  })
})

function setRoot(name: string, value: string): void {
  document.documentElement.style.setProperty(name, value)
}

describe('script-driven motion reads the same duration and curve as the CSS, so a retuned token moves both', () => {
  it.each(['0.24s', '.24s', '240ms', ' 240ms '])(
    'reads the panel duration %j as 240 ms',
    (value) => {
      setRoot('--duration-panel', value)
      expect(panelDurationMs()).toBe(240)
    },
  )

  it('reads a retuned panel duration instead of the fallback', () => {
    setRoot('--duration-panel', '0.5s')
    expect(panelDurationMs()).toBe(500)
  })

  it.each(['', 'soon'])('falls back to 240 ms when the panel duration is %j', (value) => {
    setRoot('--duration-panel', value)
    expect(panelDurationMs()).toBe(240)
  })

  it('reads the fast duration, and falls back to 120 ms without it', () => {
    setRoot('--duration-fast', '0.2s')
    expect(fastDurationMs()).toBe(200)
    setRoot('--duration-fast', '')
    expect(fastDurationMs()).toBe(120)
  })

  it('returns the standard curve set on the root', () => {
    setRoot('--ease-standard', 'cubic-bezier(0.1, 0.2, 0.3, 0.4)')
    expect(standardEasing()).toBe('cubic-bezier(0.1, 0.2, 0.3, 0.4)')
  })

  it('falls back to the standard curve when none is set', () => {
    expect(standardEasing()).toBe('cubic-bezier(0.2, 0, 0, 1)')
  })
})
