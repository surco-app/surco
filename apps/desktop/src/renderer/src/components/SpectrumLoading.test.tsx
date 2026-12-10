// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import type React from 'react'
import { useEffect } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import '../i18n'
import { resetEditorSections, useMaximizedSection } from '../hooks/useEditorSections'
import { SpectrumLoading } from './SpectrumLoading'

afterEach(() => {
  cleanup()
  resetEditorSections()
})

describe('SpectrumLoading height', () => {
  function Maximized(): React.JSX.Element {
    const { setMaximized } = useMaximizedSection()
    useEffect(() => setMaximized('quality'), [setMaximized])
    return <SpectrumLoading />
  }

  it('grows with the maximized section like the spectrum it stands in for, so the frame does not jump when the analysis lands', () => {
    render(<Maximized />)
    expect(screen.getByTestId('spectrum-loading')).toHaveAttribute('data-tall', 'true')
  })

  it('keeps the compact height when not maximized, matching the compact spectrum', () => {
    render(<SpectrumLoading />)
    expect(screen.getByTestId('spectrum-loading')).toHaveAttribute('data-tall', 'false')
  })
})

describe('SpectrumLoading frame', () => {
  it('has no outline, so the wait and the finished spectrum are both bare pictures', () => {
    render(<SpectrumLoading />)
    expect(screen.getByTestId('spectrum-loading').className).not.toContain('border')
  })
})
