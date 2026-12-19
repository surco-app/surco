// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import { stubTextMeasure } from '../test/measureText'
import { hoverTooltip } from '../test/tooltip'
import { PathField } from './PathField'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('PathField', () => {
  it('shows the path and asks the caller to change it', () => {
    const onChange = vi.fn()
    render(<PathField value="/dj/master.db" onChange={onChange} testid="f" />)

    expect(screen.getByTestId('f')).toHaveTextContent('/dj/master.db')
    fireEvent.click(screen.getByTestId('f-change'))
    expect(onChange).toHaveBeenCalled()
  })

  // The path is often wider than the panel, and the panel's width is the user's own. The
  // whole value stays reachable as a tooltip rather than being lost to the truncation.
  it('carries the whole path for reading even when it is truncated', () => {
    render(<PathField value="/very/long/path/master.db" onChange={vi.fn()} testid="f" />)

    expect(hoverTooltip(screen.getByTestId('f'))).toEqual('/very/long/path/master.db')
  })

  // An empty box says nothing about what it wants. Reported 14/09 alongside the request to
  // join the two halves: the Traktor field sat blank with the button floating beside it.
  it('says what it needs when no path is set', () => {
    render(<PathField value="" onChange={vi.fn()} testid="f" emptyLabel="Sin elegir" />)

    expect(screen.getByTestId('f')).toHaveTextContent('Sin elegir')
  })

  // "Change" promises something to replace; with nothing set yet the button is the first
  // pick, and says so.
  it('asks to choose when nothing is set yet, and to change once there is a path', () => {
    const { rerender } = render(<PathField value="" onChange={vi.fn()} testid="f" />)
    expect(screen.getByTestId('f-change')).toHaveTextContent('Choose…')

    rerender(<PathField value="/dj/master.db" onChange={vi.fn()} testid="f" />)
    expect(screen.getByTestId('f-change')).toHaveTextContent('Change')
  })

  // Nothing can be typed here — the value only ever comes from the picker. As a real input
  // it took a caret and scrolled the text sideways on click, hiding the start of the path.
  it('is not a text input', () => {
    render(<PathField value="/dj/master.db" onChange={vi.fn()} testid="f" />)

    expect(screen.getByTestId('f').tagName).not.toBe('INPUT')
  })

  // Every path starts with the same few folders (/Users/you/…), so cutting the end hid
  // the one part that tells two paths apart: the folder or file it names.
  it('cuts a long path in the middle so the folder it names stays in sight', () => {
    const fire = stubTextMeasure(210)
    const path = '/var/folders/bx/s98wgcyn5f/T/Surco Exports'
    render(<PathField value={path} onChange={vi.fn()} testid="f" />)
    fire()

    expect(screen.getByTestId('path-fit')).toHaveTextContent(/^\/var\/folders\/bx…\/Surco Exports$/)
    expect(screen.getByTestId('path-fit')).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByTestId('f')).toHaveTextContent(path)
    expect(hoverTooltip(screen.getByTestId('f'))).toEqual(path)
  })
})
