// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TrackMetadata } from '../../../shared/types'
import i18n from '../i18n'
import type { TrackItem } from '../types'
import { OutputNameSection } from './OutputNameSection'

afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('en')
})

const meta: TrackMetadata = {
  title: 'Title',
  artist: 'Artist',
  album: '',
  albumArtist: '',
  year: '',
  genre: '',
  grouping: '',
  comment: '',
  trackNumber: '',
  discNumber: '',
  bpm: '',
  key: '',
  publisher: '',
  catalogNumber: '',
  remixArtist: '',
}

const item: TrackItem = {
  id: 'a',
  inputPath: '/m/a.wav',
  fileName: 'a.wav',
  listLabel: 'a.wav',
  query: '',
  status: 'idle',
  meta,
}

function renderSection(autoApply: boolean, outputName?: string): void {
  render(
    <OutputNameSection
      item={{ ...item, outputName }}
      format="aiff"
      defaultOutputName="a"
      autoApply={autoApply}
      willEditInPlace={false}
      inSourceFolder={false}
      open={true}
      onToggle={vi.fn()}
      onChangeName={vi.fn()}
      onRegenerateName={vi.fn()}
      onOpenRename={vi.fn()}
    />,
  )
}

describe('OutputNameSection', () => {
  // In manual mode the name only updates on demand, so the Regenerate button is the user's
  // way to pull the metadata-derived name in — it must be there to press.
  it('shows the Regenerate button in manual mode', () => {
    renderSection(false)
    expect(screen.getByTestId('regenerate-output-name')).toBeInTheDocument()
    expect(screen.getByTestId('customize-output-name')).toBeInTheDocument()
  })

  // Two bare icons said neither what each did nor which was which.
  it('says what each action does in words, with the whole sentence in its description', async () => {
    await i18n.changeLanguage('es')
    renderSection(false)
    const reset = screen.getByRole('button', { name: 'Restablecer' })
    expect(reset).toBe(screen.getByTestId('regenerate-output-name'))
    expect(reset).toHaveTextContent('Restablecer')
    expect(reset).toHaveAccessibleDescription(i18n.t('editor.regenerateHint'))
    const pattern = screen.getByRole('button', { name: 'Cambiar patrón' })
    expect(pattern).toBe(screen.getByTestId('customize-output-name'))
    expect(pattern).toHaveTextContent('Cambiar patrón')
    expect(pattern).toHaveAccessibleDescription(i18n.t('editor.regenerateCustom'))
  })

  // At 197 px the two words squeezed the title to nothing and ran out of the editor. jsdom lays
  // nothing out, so the classes stand for it; narrowLabels.test.ts holds the widths.
  it('drops the words, not the title nor the names, where the header is too narrow for them', () => {
    renderSection(false)
    expect(screen.getByTestId('editor-output-name')).toHaveClass('@container')
    for (const word of ['Reset', 'Change pattern']) {
      const button = screen.getByRole('button', { name: word })
      expect(within(button).getByText(word)).toHaveClass('sr-only', '@[23rem]:not-sr-only')
    }
  })

  // With auto-apply on the pattern already fills the name, so a manual Regenerate is
  // redundant and is hidden — the pencil (custom pattern) stays for one-off tweaks.
  it('hides the Regenerate button when auto-apply is on, keeping the pencil', () => {
    renderSection(true)
    expect(screen.queryByTestId('regenerate-output-name')).not.toBeInTheDocument()
    expect(screen.getByTestId('customize-output-name')).toBeInTheDocument()
  })

  // The name is the very thing a DJ wants to verify before converting — the folded
  // header must show what the export will write without making them open the section.
  it('summarizes the resolved output name in the header while folded', () => {
    render(
      <OutputNameSection
        item={{ ...item, outputName: 'A1. In Your Eyes' }}
        format="aiff"
        defaultOutputName="a"
        autoApply={false}
        willEditInPlace={false}
        inSourceFolder={false}
        open={false}
        onToggle={vi.fn()}
        onChangeName={vi.fn()}
        onRegenerateName={vi.fn()}
        onOpenRename={vi.fn()}
      />,
    )
    expect(screen.getByTestId('output-name-summary')).toHaveTextContent('A1. In Your Eyes.aiff')
  })

  it('drops the summary once the section is open — the field below shows the name', () => {
    renderSection(false)
    expect(screen.queryByTestId('output-name-summary')).not.toBeInTheDocument()
  })

  // Regenerate and the pencil act on the name field below — folded, they fold too;
  // the header keeps only the summary of what will be written.
  it('hides the name actions while folded', () => {
    render(
      <OutputNameSection
        item={item}
        format="aiff"
        defaultOutputName="a"
        autoApply={false}
        willEditInPlace={false}
        inSourceFolder={false}
        open={false}
        onToggle={vi.fn()}
        onChangeName={vi.fn()}
        onRegenerateName={vi.fn()}
        onOpenRename={vi.fn()}
      />,
    )
    expect(screen.queryByTestId('regenerate-output-name')).not.toBeInTheDocument()
    expect(screen.queryByTestId('customize-output-name')).not.toBeInTheDocument()
  })
})

describe('OutputNameSection folder note', () => {
  // A slash in the name is a folder separator on disk: "AC/DC - Thunderstruck" typed by
  // hand saved the file inside a new "AC" folder, with nothing in the editor saying so.
  // It stays a folder (a naming pattern uses it on purpose), and the note names it.
  it('names the folder a slash in the name creates', () => {
    renderSection(false, 'AC/DC - Thunderstruck')
    expect(screen.getByTestId('output-name-folder')).toHaveTextContent('“AC”')
  })

  it('names every folder level', () => {
    renderSection(false, 'Album/Disc 1/Track')
    expect(screen.getByTestId('output-name-folder')).toHaveTextContent('“Album/Disc 1”')
  })

  it('says nothing for a plain name', () => {
    renderSection(false, 'AC-DC - Thunderstruck')
    expect(screen.queryByTestId('output-name-folder')).not.toBeInTheDocument()
  })
})

describe('OutputNameSection in the source folder', () => {
  function renderInSourceFolder(outputName: string, open: boolean): void {
    render(
      <OutputNameSection
        item={{ ...item, outputName }}
        format="aiff"
        defaultOutputName="a"
        autoApply={false}
        willEditInPlace={true}
        inSourceFolder={true}
        open={open}
        onToggle={vi.fn()}
        onChangeName={vi.fn()}
        onRegenerateName={vi.fn()}
        onOpenRename={vi.fn()}
      />,
    )
  }

  it('promises no folder the write will not create', () => {
    renderInSourceFolder('2026/11/Artist - Title', true)
    expect(screen.queryByTestId('output-name-folder')).not.toBeInTheDocument()
  })

  it('summarizes only the name the file takes in its own folder', () => {
    renderInSourceFolder('2026/11/Artist - Title', false)
    expect(screen.getByTestId('output-name-summary')).toHaveTextContent(/^Artist - Title\.aiff$/)
  })
})
