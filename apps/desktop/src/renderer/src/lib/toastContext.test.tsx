// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import type React from 'react'
import { afterEach, expect, it } from 'vitest'
import { useToast } from './toastContext'

afterEach(cleanup)

// A component posting the library edit notice must not crash a render that has nowhere to say it.
it('says a notice without a provider and without throwing', () => {
  function Notice(): React.JSX.Element {
    const { reportNotice } = useToast()
    return (
      <button type="button" onClick={() => reportNotice('x')}>
        go
      </button>
    )
  }
  render(<Notice />)
  expect(() => screen.getByRole('button').click()).not.toThrow()
})
