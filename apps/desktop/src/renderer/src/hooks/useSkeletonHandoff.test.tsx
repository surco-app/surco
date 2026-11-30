// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { useSkeletonHandoff } from './useSkeletonHandoff'

afterEach(cleanup)

function Panel({ loading }: { loading: boolean }): React.JSX.Element {
  const handoff = useSkeletonHandoff(loading)
  return loading ? (
    <div data-testid="skeleton" />
  ) : (
    <div data-testid="content" {...handoff}>
      <span data-testid="child" />
    </div>
  )
}

function endAnimation(el: HTMLElement): void {
  fireEvent(el, createEvent.animationEnd(el, { bubbles: true }))
}

describe('useSkeletonHandoff', () => {
  it('marks the content that replaces a skeleton, so it fades in instead of cutting over the placeholder', () => {
    const { rerender } = render(<Panel loading />)
    rerender(<Panel loading={false} />)
    expect(screen.getByTestId('content')).toHaveAttribute('data-arriving')
  })

  it('leaves content that was ready on mount alone, so switching to something already read stays instant', () => {
    render(<Panel loading={false} />)
    expect(screen.getByTestId('content')).not.toHaveAttribute('data-arriving')
  })

  it('drops the mark once the fade ends, so a later remount of the same content does not fade again', () => {
    const { rerender } = render(<Panel loading />)
    rerender(<Panel loading={false} />)
    endAnimation(screen.getByTestId('content'))
    expect(screen.getByTestId('content')).not.toHaveAttribute('data-arriving')
  })

  it('keeps the mark when an animation inside the content ends, so a child sweep cannot cut the fade short', () => {
    const { rerender } = render(<Panel loading />)
    rerender(<Panel loading={false} />)
    endAnimation(screen.getByTestId('child'))
    expect(screen.getByTestId('content')).toHaveAttribute('data-arriving')
  })

  it('fades again after a second skeleton, so every real wait ends the same way', () => {
    const { rerender } = render(<Panel loading />)
    rerender(<Panel loading={false} />)
    endAnimation(screen.getByTestId('content'))
    rerender(<Panel loading />)
    rerender(<Panel loading={false} />)
    expect(screen.getByTestId('content')).toHaveAttribute('data-arriving')
  })
})
