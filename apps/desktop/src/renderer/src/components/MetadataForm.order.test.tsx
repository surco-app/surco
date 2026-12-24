// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import '../i18n'
import type { FieldSpec } from '../lib/fieldSpecs'
import { createQueryClient } from '../lib/queryClient'
import { installApi } from '../test/api'
import type { TrackItem } from '../types'
import { MetadataForm } from './MetadataForm'

afterEach(cleanup)

const spec = (key: string, over: Partial<FieldSpec> = {}): FieldSpec => ({
  key,
  label: key,
  value: '',
  onChange: vi.fn(),
  ...over,
})

function renderForm(fields: FieldSpec[]): void {
  installApi()
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MetadataForm
        item={{ id: 'a', inputPath: '/a.wav', fileName: 'a.wav', meta: {} } as TrackItem}
        isMulti={false}
        selectedTracks={undefined}
        release={null}
        coverDims={null}
        setCoverDims={vi.fn()}
        onChange={vi.fn()}
        onRate={vi.fn()}
        fields={fields}
      />
    </QueryClientProvider>,
  )
}

const FIELDS = [
  spec('comment', { multiline: true }),
  spec('artist'),
  spec('bpm', { width: 'short' }),
  spec('key', { width: 'word' }),
  spec('title'),
  spec('album'),
]
const SEEN = ['title', 'artist', 'comment', 'bpm', 'key', 'album']

// The heading draws title and artist first whatever their place in Settings, so the keyboard
// has to find them there too: walking in the order of the list would jump up and down the form.
it('leaves the fields to Tab in the order they are seen', () => {
  renderForm(FIELDS)
  const boxes = screen.getAllByRole('textbox')
  expect(boxes.map((b) => b.dataset.testid)).toEqual(SEEN.map((key) => `field-${key}`))
  for (const box of boxes) expect(box.tabIndex).toBe(0)
})

it('walks them with Enter in the same order', () => {
  renderForm(FIELDS.filter((f) => !f.multiline))
  screen.getByTestId('field-title').focus()
  for (const key of SEEN.slice(1).filter((k) => k !== 'comment')) {
    fireEvent.keyDown(document.activeElement as Element, { key: 'Enter' })
    expect(screen.getByTestId(`field-${key}`)).toHaveFocus()
  }
})
