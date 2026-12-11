// @vitest-environment jsdom
import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { usePlayerColumns } from './usePlayerColumns'

describe('usePlayerColumns', () => {
  // Every save hands back the whole settings file, new arrays included. The list's rows are
  // memoized on this object, so a save of anything else must keep it or every row redraws.
  it('keeps the same object when a save brings back equal columns and widths', () => {
    const { result, rerender } = renderHook((props) => usePlayerColumns(props.cols, props.widths), {
      initialProps: {
        cols: ['title', 'cover', 'year'],
        widths: { title: 300 } as Record<string, number>,
      },
    })
    const first = result.current
    rerender({ cols: ['title', 'cover', 'year'], widths: { title: 300 } })
    expect(result.current).toBe(first)
    rerender({ cols: ['title', 'cover'], widths: { title: 300 } })
    expect(result.current).not.toBe(first)
    expect(result.current.shown).not.toContain('year')
  })
})
