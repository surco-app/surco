import { act } from '@testing-library/react'
import { vi } from 'vitest'

// jsdom lays nothing out, so a test that needs a text cut to fit hands every observed box
// the same width and measures each character at a fixed 7px.
export function stubTextMeasure(slotWidth: number): () => void {
  const observed: (() => void)[] = []
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private cb: ResizeObserverCallback) {}
      observe(): void {
        observed.push(() =>
          this.cb(
            [{ contentRect: { width: slotWidth } } as ResizeObserverEntry],
            this as unknown as ResizeObserver,
          ),
        )
      }
      unobserve(): void {}
      disconnect(): void {}
    },
  )
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      getContext() {
        return {
          font: '',
          letterSpacing: '',
          measureText: (s: string) => ({ width: s.length * 7 }),
        }
      }
    },
  )
  return () =>
    act(() => {
      for (const fire of observed) fire()
    })
}
