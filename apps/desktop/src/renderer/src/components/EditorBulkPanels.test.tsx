// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { Scissors } from 'lucide-react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import { stubTextMeasure } from '../test/measureText'
import { BulkActionSection } from './EditorBulkPanels'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function renderTrim(): void {
  render(
    <BulkActionSection
      testid="trim-multi"
      buttonTestid="trim-detect-all"
      title="Trim"
      label="Trim 6 tracks"
      verb="Trim"
      tip="Trim detected silence on every track"
      icon={Scissors}
      onClick={() => {}}
    />,
  )
}

describe('BulkActionSection', () => {
  it('says the action with its count when that fits', () => {
    const fire = stubTextMeasure(300)
    renderTrim()
    fire()

    expect(screen.getByTestId('trim-detect-all')).toHaveTextContent(/^Trim 6 tracks$/)
  })

  it('falls back to the verb alone, keeping the count in the name, when the count does not fit', () => {
    const fire = stubTextMeasure(100)
    renderTrim()
    fire()

    const button = screen.getByTestId('trim-detect-all')
    expect(button).toHaveTextContent(/^Trim$/)
    expect(button).toHaveAccessibleName('Trim 6 tracks')
  })
})
