// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import '../i18n'
import { resetEditorSections } from '../hooks/useEditorSections'
import { SpectrumLoading } from './SpectrumLoading'

afterEach(() => {
  cleanup()
  resetEditorSections()
})

describe('SpectrumLoading height', () => {
  it('fills like the spectrum it stands in for, so the frame does not jump when the analysis lands', () => {
    render(<SpectrumLoading fill />)
    expect(screen.getByTestId('spectrum-loading')).toHaveAttribute('data-fill', 'true')
  })

  it('keeps the compact height otherwise, matching the compact spectrum', () => {
    render(<SpectrumLoading />)
    expect(screen.getByTestId('spectrum-loading')).not.toHaveAttribute('data-fill')
  })
})

describe('SpectrumLoading frame', () => {
  it('has no outline, so the wait and the finished spectrum are both bare pictures', () => {
    render(<SpectrumLoading />)
    expect(screen.getByTestId('spectrum-loading').className).not.toContain('border')
  })
})
