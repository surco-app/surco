// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { DjProgram } from '../../../shared/djProgram'
import type { CollectionTrack, SourceNode } from '../../../shared/types'
import i18n from '../i18n'
import { djReads, installApi, type ProgramReads } from '../test/api'
import { hoverTooltip } from '../test/tooltip'
import { PasteTracklistModal } from './PasteTracklistModal'

beforeAll(() => i18n.changeLanguage('es'))
afterEach(cleanup)

const SET1 = readFileSync(
  join(
    __dirname,
    '..',
    '..',
    '..',
    '..',
    '..',
    '..',
    'docs',
    'superpowers',
    'specs',
    '2026-11-06-pegar-tracklist',
    'set1-youtube.txt',
  ),
  'utf8',
)

const track = (artist: string, title: string): CollectionTrack => ({
  contentId: `${artist} - ${title}`,
  path: `/music/${title}.wav`,
  title,
  artist,
})
const SMALL: CollectionTrack[] = [
  track('Sergi M, Solar System', 'Because Of You'),
  track('Jessy', 'Head Over Heels (Extended)'),
  track('3 Ways', 'Real Love (Extended Version)'),
  track('3 Ways', 'Real Love'),
  track('Stephan K', 'Action (Poky Mix)'),
  track('Jessy', 'Silent Tears (Extended Mix)'),
]
const LEVELS = ['found', 'doubtful', 'similar'] as const
const NODE: SourceNode = { id: 'todo', name: 'Todo', kind: 'playlist', count: 3 }
const FOLDER: SourceNode = { id: 'sets', name: 'Sets', kind: 'folder', count: 1 }

function setup(
  over: {
    create?: boolean
    collection?: () => Promise<CollectionTrack[]>
    program?: DjProgram
  } = {},
) {
  const program = over.program ?? 'rekordbox'
  installApi({
    dj: djReads({
      [program]: {
        collection: vi
          .fn<ProgramReads['collection']>()
          .mockImplementation(over.collection ?? (async () => SMALL)),
      },
    }),
  })
  const onAdd = vi.fn()
  const onClose = vi.fn()
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <PasteTracklistModal
        program={program}
        node={over.create ? FOLDER : NODE}
        create={over.create ?? false}
        onAdd={onAdd}
        onClose={onClose}
      />
    </QueryClientProvider>,
  )
  return { onAdd, onClose }
}

const paste = (text: string) =>
  fireEvent.change(screen.getByTestId('paste-tracklist-text'), { target: { value: text } })
const search = () => fireEvent.click(screen.getByTestId('paste-tracklist-search'))
const review = async () => {
  search()
  await waitFor(() => expect(screen.getByTestId('paste-tracklist-summary')).toBeInTheDocument())
}

describe('PasteTracklistModal paste step', () => {
  it('counts the tracks and gaps as the text is pasted', () => {
    setup()
    paste(SET1)
    expect(screen.getByTestId('paste-tracklist-count')).toHaveTextContent('19 pistas, 2 huecos')
    expect(screen.getByTestId('paste-tracklist-search')).toBeEnabled()
  })

  it('keeps Search off when nothing pasted reads as a track', () => {
    setup()
    paste('https://www.youtube.com/watch?v=3TIb5Yin3Fw\nhola')
    expect(screen.getByTestId('paste-tracklist-count')).toHaveTextContent('0 pistas')
    expect(screen.getByTestId('paste-tracklist-search')).toBeDisabled()
  })

  it('asks for a name on a folder and keeps Search off until it has one', () => {
    setup({ create: true })
    paste(SET1)
    expect(screen.getByTestId('paste-tracklist-search')).toBeDisabled()
    fireEvent.change(screen.getByTestId('paste-tracklist-name'), { target: { value: 'Mi set' } })
    expect(screen.getByTestId('paste-tracklist-search')).toBeEnabled()
  })

  it('has no name field on a playlist', () => {
    setup()
    expect(screen.queryByTestId('paste-tracklist-name')).toBeNull()
  })
})

describe('PasteTracklistModal height', () => {
  // A long set ran the review past the window at 1080x620, hiding the title and Add. The
  // title and the buttons stay put and only the body between them scrolls.
  it('keeps the title and the buttons outside the part that scrolls, at both steps', async () => {
    setup()
    paste(SET1)
    const body = () => screen.getByTestId('paste-tracklist-body')
    expect(body()).toContainElement(screen.getByTestId('paste-tracklist-text'))
    expect(body()).not.toContainElement(screen.getByTestId('paste-tracklist-search'))
    await review()
    expect(body()).toContainElement(screen.getByTestId('paste-tracklist-row-0'))
    expect(body()).not.toContainElement(screen.getByTestId('paste-tracklist-add'))
    expect(body()).not.toContainElement(screen.getByRole('heading', { level: 2 }))
  })
})

describe('PasteTracklistModal review step', () => {
  it('sums up the levels, missing lines included', async () => {
    setup()
    paste(SET1)
    await review()
    const summary = screen.getByTestId('paste-tracklist-summary')
    expect(summary).toHaveTextContent('2 encontradas')
    expect(summary).toHaveTextContent('2 dudosas')
    expect(summary).toHaveTextContent('1 parecida')
    expect(summary).toHaveTextContent('14 faltan')
    expect(screen.getByTestId('paste-tracklist-rules')).toHaveTextContent('Dudosa')
    expect(screen.getAllByTestId(/^paste-tracklist-row-\d+$/)).toHaveLength(19)
    expect(screen.getByTestId('paste-tracklist-add')).toHaveTextContent('Añadir 4 pistas')
  })

  it('names the count only on the Add button, so the footer does not repeat it', async () => {
    setup()
    paste(SET1)
    await review()
    expect(screen.getByTestId('paste-tracklist-add')).toHaveTextContent('Añadir 4 pistas')
    expect(screen.queryByText(/Se añadirán/)).toBeNull()
  })

  it('leaves a similar track out until the user takes it, and counts it then', async () => {
    setup()
    paste(SET1)
    await review()
    const similar = screen.getByTestId('paste-tracklist-row-17')
    expect(similar).toHaveTextContent('Action (Poky Mix)')
    expect(screen.getByTestId('paste-tracklist-include-17')).not.toBeChecked()
    fireEvent.click(screen.getByTestId('paste-tracklist-include-17'))
    expect(screen.getByTestId('paste-tracklist-include-17')).toBeChecked()
    expect(screen.getByTestId('paste-tracklist-add')).toHaveTextContent('Añadir 5 pistas')
  })

  it('sets the mix that differs apart in its own mark', async () => {
    setup()
    paste(SET1)
    await review()
    const row = screen
      .getAllByTestId(/^paste-tracklist-row-\d+$/)
      .find((r) => r.textContent?.includes('Head over heels (Radio Edit)'))
    const mix = within(row as HTMLElement).getByTestId('paste-tracklist-mix-diff')
    expect(mix).toHaveTextContent('(Extended)')
  })

  it('lets the user leave a found track out too, the one control every row shares', async () => {
    setup()
    paste(SET1)
    await review()
    expect(screen.getByTestId('paste-tracklist-include-2')).toBeChecked()
    fireEvent.click(screen.getByTestId('paste-tracklist-include-2'))
    expect(screen.getByTestId('paste-tracklist-add')).toHaveTextContent('Añadir 3 pistas')
  })

  it('narrows the list to one level from its count, so 13 similar can be checked without wading through 107', async () => {
    setup()
    paste(SET1)
    await review()
    fireEvent.click(screen.getByTestId('paste-tracklist-filter-doubtful'))
    expect(screen.getByTestId('paste-tracklist-filter-doubtful')).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getAllByTestId(/^paste-tracklist-row-\d+$/)).toHaveLength(2)
    fireEvent.click(screen.getByTestId('paste-tracklist-include-13'))
    expect(screen.getByTestId('paste-tracklist-add')).toHaveTextContent('Añadir 3 pistas')
    fireEvent.click(screen.getByTestId('paste-tracklist-filter-all'))
    expect(screen.getAllByTestId(/^paste-tracklist-row-\d+$/)).toHaveLength(19)
    expect(screen.getByTestId('paste-tracklist-filter-all')).toHaveTextContent('19 en total')
  })

  it('shows the time column when the pasted set has times, so each row says where it sits in the set', async () => {
    setup()
    paste(SET1)
    await review()
    expect(screen.getByTestId('paste-tracklist-at-0')).toBeInTheDocument()
  })

  it('drops the time column when no line has a time, so the rows do not start with an empty gap', async () => {
    setup()
    paste('Jessy - Silent Tears (Extended Mix)\nStephan K - Action (Poky Mix)')
    await review()
    expect(screen.getByTestId('paste-tracklist-row-0')).toBeInTheDocument()
    expect(screen.queryByTestId('paste-tracklist-at-0')).toBeNull()
  })

  it('hands over the picked candidate, in set order, as playlist refs', async () => {
    const { onAdd } = setup()
    paste(SET1)
    await review()
    fireEvent.click(screen.getByTestId('paste-tracklist-pick-13-1'))
    fireEvent.click(screen.getByTestId('paste-tracklist-add'))
    expect(onAdd).toHaveBeenCalledWith(
      [
        {
          contentId: 'Sergi M, Solar System - Because Of You',
          paths: ['/music/Because Of You.wav'],
        },
        {
          contentId: 'Jessy - Head Over Heels (Extended)',
          paths: ['/music/Head Over Heels (Extended).wav'],
        },
        { contentId: '3 Ways - Real Love', paths: ['/music/Real Love.wav'] },
        {
          contentId: 'Jessy - Silent Tears (Extended Mix)',
          paths: ['/music/Silent Tears (Extended Mix).wav'],
        },
      ],
      null,
    )
  })

  it('hands over the typed name when creating a playlist', async () => {
    const { onAdd } = setup({ create: true })
    paste(SET1)
    fireEvent.change(screen.getByTestId('paste-tracklist-name'), { target: { value: 'Mi set' } })
    await review()
    fireEvent.click(screen.getByTestId('paste-tracklist-add'))
    expect(onAdd).toHaveBeenCalledWith(expect.any(Array), 'Mi set')
  })

  it('shows an empty review with Add off when the collection cannot be read', async () => {
    setup({ collection: async () => Promise.reject(new Error('locked')) })
    paste(SET1)
    await review()
    expect(screen.getByTestId('paste-tracklist-summary')).toHaveTextContent('0 encontradas')
    expect(screen.getByTestId('paste-tracklist-hint')).toHaveTextContent(
      'No se pudo leer la colección',
    )
    expect(screen.getByTestId('paste-tracklist-add')).toBeDisabled()
  })

  it('keeps the pasted text when the user clicks outside the modal', async () => {
    const { onClose } = setup()
    paste(SET1)
    fireEvent.click(screen.getByTestId('paste-tracklist-backdrop'))
    expect(onClose).not.toHaveBeenCalled()
    await review()
    fireEvent.click(screen.getByTestId('paste-tracklist-backdrop'))
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByTestId('paste-tracklist-summary')).toBeInTheDocument()
  })

  it('still closes from the backdrop while nothing is pasted', () => {
    const { onClose } = setup()
    fireEvent.click(screen.getByTestId('paste-tracklist-backdrop'))
    expect(onClose).toHaveBeenCalled()
  })

  it('closes from the X at either step, pasted text or not, so the review is never a trap', async () => {
    const { onClose } = setup()
    paste(SET1)
    fireEvent.click(screen.getByTestId('paste-tracklist-close'))
    expect(onClose).toHaveBeenCalledTimes(1)
    await review()
    fireEvent.click(screen.getByTestId('paste-tracklist-close'))
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('goes back to the pasted text untouched', async () => {
    setup()
    paste(SET1)
    await review()
    fireEvent.click(screen.getByTestId('paste-tracklist-back'))
    expect(screen.getByTestId('paste-tracklist-text')).toHaveValue(SET1)
  })
})

describe('PasteTracklistModal missing lines', () => {
  const PASTED = 'Sergi M, Solar System - Because Of You\nOdymel - My Favourite Game'
  const ODYMEL = track('Odymel', 'My Favorite Game (Club Mix)')
  const withOdymel = async () => [...SMALL, ODYMEL]

  it('lists a missing line in its place, dimmed and left out, so the set reads whole', async () => {
    setup()
    paste(PASTED)
    await review()
    expect(screen.getByTestId('paste-tracklist-row-1')).toHaveTextContent(
      'Odymel - My Favourite Game',
    )
    expect(screen.queryByTestId('paste-tracklist-include-1')).toBeNull()
    expect(screen.getByTestId('paste-tracklist-filter-absent')).toHaveTextContent('1 falta')
    expect(screen.getByTestId('paste-tracklist-add')).toHaveTextContent('Añadir 1 pista')
  })

  it('no longer spells out the skipped lines above the list, the missing count says it', async () => {
    setup()
    paste(PASTED)
    await review()
    expect(screen.queryByTestId('paste-tracklist-hint')).toBeNull()
  })

  it('lets the user find the missing track in the collection and add it', async () => {
    const { onAdd } = setup({ collection: withOdymel })
    paste('Nadie - Nada\nDJ Odymel - Mi juego favorito')
    await review()
    const find = screen.getByTestId('paste-tracklist-find-1')
    expect(find).toHaveAttribute('aria-label', 'Buscar DJ Odymel - Mi juego favorito en rekordbox')
    expect(hoverTooltip(find)).toBe('Buscar en rekordbox')
    fireEvent.click(screen.getByTestId('paste-tracklist-find-1'))
    const input = screen.getByTestId('paste-tracklist-query-1')
    expect(input).toHaveFocus()
    fireEvent.change(input, { target: { value: 'odymel fav' } })
    fireEvent.click(screen.getByTestId('paste-tracklist-result-1-0'))
    expect(screen.queryByTestId('paste-tracklist-query-1')).toBeNull()
    expect(screen.getByTestId('paste-tracklist-row-1')).toHaveTextContent(
      'Odymel - My Favorite Game',
    )
    expect(screen.getByTestId('paste-tracklist-row-1')).toHaveTextContent(
      'DJ Odymel - Mi juego favorito',
    )
    expect(screen.getByTestId('paste-tracklist-include-1')).toBeChecked()
    expect(screen.getByTestId('paste-tracklist-filter-absent')).toHaveTextContent('1 falta')
    expect(screen.getByTestId('paste-tracklist-filter-found')).toHaveTextContent('1 encontrada')
    fireEvent.click(screen.getByTestId('paste-tracklist-add'))
    expect(onAdd).toHaveBeenCalledWith(
      [{ contentId: ODYMEL.contentId, paths: [ODYMEL.path] }],
      null,
    )
  })

  it('opens the search already holding the line without its mix, so one keystroke is rarely needed', async () => {
    setup({ collection: withOdymel })
    paste('Cascada - How Do You Do (Radio Edit)')
    await review()
    fireEvent.click(screen.getByTestId('paste-tracklist-find-0'))
    expect(screen.getByTestId('paste-tracklist-query-0')).toHaveValue('Cascada How Do You Do')
  })

  it('clears the prefilled search in one click and keeps typing in it, so a new query needs no select-all', async () => {
    setup({ collection: withOdymel })
    paste('Nadie - Nada')
    await review()
    fireEvent.click(screen.getByTestId('paste-tracklist-find-0'))
    const clear = screen.getByTestId('paste-tracklist-query-clear-0')
    expect(clear).toHaveAttribute('aria-label', 'Borrar búsqueda')
    expect(fireEvent.mouseDown(clear)).toBe(false)
    fireEvent.click(clear)
    expect(screen.getByTestId('paste-tracklist-query-0')).toHaveValue('')
    expect(screen.getByTestId('paste-tracklist-query-0')).toHaveFocus()
    expect(screen.queryByTestId('paste-tracklist-query-clear-0')).toBeNull()
  })

  it('picks with the arrows and Enter without submitting the dialog', async () => {
    const { onAdd } = setup({ collection: withOdymel })
    paste('Nadie - Nada')
    await review()
    fireEvent.click(screen.getByTestId('paste-tracklist-find-0'))
    const input = screen.getByTestId('paste-tracklist-query-0')
    fireEvent.change(input, { target: { value: 'real love' } })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(false)
    expect(onAdd).not.toHaveBeenCalled()
    expect(screen.getByTestId('paste-tracklist-row-0')).toHaveTextContent('3 Ways - Real Love')
    expect(screen.getByTestId('paste-tracklist-row-0')).not.toHaveTextContent('Extended')
  })

  it('closes the search with Escape and leaves the dialog open, so Escape steps back one level', async () => {
    const { onClose } = setup({ collection: withOdymel })
    paste('Nadie - Nada')
    await review()
    fireEvent.click(screen.getByTestId('paste-tracklist-find-0'))
    const input = screen.getByTestId('paste-tracklist-query-0')
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    input.dispatchEvent(esc)
    expect(esc.defaultPrevented).toBe(true)
    await waitFor(() => expect(screen.queryByTestId('paste-tracklist-query-0')).toBeNull())
    expect(screen.getByTestId('paste-tracklist-find-0')).toHaveFocus()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('keeps two identical missing lines apart, so each opens its own search', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    setup({ collection: withOdymel })
    paste('ID - ID\nID - ID')
    await review()
    fireEvent.click(screen.getByTestId('paste-tracklist-find-1'))
    expect(screen.getByTestId('paste-tracklist-query-1')).toBeInTheDocument()
    expect(screen.queryByTestId('paste-tracklist-query-0')).toBeNull()
    expect(error.mock.calls.flat().join(' ')).not.toMatch(/same key/)
    error.mockRestore()
  })

  it('does not pick while an input method is still composing, the Enter only confirms the text', async () => {
    setup({ collection: withOdymel })
    paste('Nadie - Nada')
    await review()
    fireEvent.click(screen.getByTestId('paste-tracklist-find-0'))
    const input = screen.getByTestId('paste-tracklist-query-0')
    fireEvent.change(input, { target: { value: 'real love' } })
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    expect(screen.getByTestId('paste-tracklist-query-0')).toBeInTheDocument()
    expect(screen.queryByTestId('paste-tracklist-include-0')).toBeNull()
  })

  it('moves focus to the next missing line when the picked row leaves the missing filter', async () => {
    setup({ collection: withOdymel })
    paste('Nadie - Nada\nOtro - Cosa')
    await review()
    fireEvent.click(screen.getByTestId('paste-tracklist-filter-absent'))
    fireEvent.click(screen.getByTestId('paste-tracklist-find-0'))
    fireEvent.change(screen.getByTestId('paste-tracklist-query-0'), {
      target: { value: 'real love' },
    })
    fireEvent.click(screen.getByTestId('paste-tracklist-result-0-0'))
    await waitFor(() => expect(screen.getByTestId('paste-tracklist-find-1')).toHaveFocus())
  })

  it('lets a second row take a track another row already adds, since a playlist can hold the same track twice', async () => {
    const { onAdd } = setup({ collection: withOdymel })
    paste('Sergi M, Solar System - Because Of You\nNadie - Nada')
    await review()
    fireEvent.click(screen.getByTestId('paste-tracklist-find-1'))
    fireEvent.change(screen.getByTestId('paste-tracklist-query-1'), {
      target: { value: 'because' },
    })
    fireEvent.click(screen.getByTestId('paste-tracklist-result-1-0'))
    expect(screen.getByTestId('paste-tracklist-add')).toHaveTextContent('Añadir 2 pistas')
    fireEvent.click(screen.getByTestId('paste-tracklist-add'))
    const same = {
      contentId: 'Sergi M, Solar System - Because Of You',
      paths: ['/music/Because Of You.wav'],
    }
    expect(onAdd).toHaveBeenCalledWith([same, same], null)
  })

  // An Engine DJ playlist holds a track once and its writer skips a repeat without a word:
  // the second line starts out and cannot be ticked, so no tick promises a row that would
  // never land.
  it('offers a track once for Engine DJ when the set plays it twice, and counts what will be added', async () => {
    const { onAdd } = setup({ program: 'engine' })
    paste('Sergi M, Solar System - Because Of You\nSergi M, Solar System - Because Of You')
    await review()
    expect(screen.getByTestId('paste-tracklist-include-0')).toBeChecked()
    expect(screen.getByTestId('paste-tracklist-include-1')).not.toBeChecked()
    expect(screen.getByTestId('paste-tracklist-include-1')).toBeDisabled()
    expect(screen.getByTestId('paste-tracklist-add')).toHaveTextContent('Añadir 1 pista')
    fireEvent.click(screen.getByTestId('paste-tracklist-add'))
    expect(onAdd).toHaveBeenCalledWith(
      [
        {
          contentId: 'Sergi M, Solar System - Because Of You',
          paths: ['/music/Because Of You.wav'],
        },
      ],
      null,
    )
  })

  // A tick there did nothing: the track went in once and the count stayed, so the box looked
  // broken. It is shown off and dimmed while another line adds the track, and is back the
  // moment that line is unticked.
  describe.each(['engine', 'serato'] as const)(
    'in %s, where a playlist holds a track once',
    (program) => {
      const include = (i: number) => screen.getByTestId(`paste-tracklist-include-${i}`)
      const BECAUSE = {
        contentId: 'Sergi M, Solar System - Because Of You',
        paths: ['/music/Because Of You.wav'],
      }

      it('lets the second line on a track be ticked only once the first is unticked, and then holds the first', async () => {
        const { onAdd } = setup({ program })
        paste('Sergi M, Solar System - Because Of You\nSergi M, Solar System - Because Of You')
        await review()
        expect(include(1)).toBeDisabled()
        expect(include(0)).toBeEnabled()
        fireEvent.click(include(0))
        expect(include(0)).toBeEnabled()
        expect(include(1)).toBeEnabled()
        fireEvent.click(include(1))
        expect(include(1)).toBeChecked()
        expect(include(0)).toBeDisabled()
        expect(include(0)).not.toBeChecked()
        fireEvent.click(screen.getByTestId('paste-tracklist-add'))
        expect(onAdd).toHaveBeenCalledWith([BECAUSE], null)
      })

      // The line picked by hand comes after the one that already adds the track, so the
      // first keeps it. The box shown off is off: unticking the first does not tick this
      // line by itself and add a track the user never saw ticked there.
      it('leaves a line unticked when its track is picked by hand and a line above already adds it, until the user ticks it', async () => {
        const { onAdd } = setup({ program, collection: withOdymel })
        paste('Sergi M, Solar System - Because Of You\nNadie - Nada')
        await review()
        fireEvent.click(screen.getByTestId('paste-tracklist-find-1'))
        fireEvent.change(screen.getByTestId('paste-tracklist-query-1'), {
          target: { value: 'because' },
        })
        fireEvent.click(screen.getByTestId('paste-tracklist-result-1-0'))
        expect(include(0)).toBeChecked()
        expect(include(1)).not.toBeChecked()
        expect(include(1)).toBeDisabled()
        expect(screen.getByTestId('paste-tracklist-add')).toHaveTextContent('Añadir 1 pista')
        fireEvent.click(include(0))
        expect(include(1)).not.toBeChecked()
        expect(include(1)).toBeEnabled()
        expect(screen.getByTestId('paste-tracklist-add')).toBeDisabled()
        fireEvent.click(include(1))
        expect(include(1)).toBeChecked()
        expect(include(0)).toBeDisabled()
        fireEvent.click(screen.getByTestId('paste-tracklist-add'))
        expect(onAdd).toHaveBeenCalledWith([BECAUSE], null)
      })

      // The same when the line was ticked on another candidate: moved by its radio onto a
      // track a line above adds, its tick goes, and does not come back on its own.
      it('leaves a ticked line unticked once its radio moves it onto a track a line above already adds', async () => {
        const { onAdd } = setup({ program })
        paste('Sergi M, Solar System - Because Of You\nJessy - Silent Tears (Extended Mix)')
        await review()
        fireEvent.click(screen.getByTestId('paste-tracklist-find-1'))
        fireEvent.change(screen.getByTestId('paste-tracklist-query-1'), {
          target: { value: 'because' },
        })
        fireEvent.click(screen.getByTestId('paste-tracklist-result-1-0'))
        fireEvent.click(screen.getByTestId('paste-tracklist-pick-1-1'))
        if (!(include(1) as HTMLInputElement).checked) fireEvent.click(include(1))
        expect(include(1)).toBeChecked()
        fireEvent.click(screen.getByTestId('paste-tracklist-pick-1-0'))
        expect(include(1)).not.toBeChecked()
        expect(include(1)).toBeDisabled()
        fireEvent.click(include(0))
        expect(include(1)).not.toBeChecked()
        expect(include(1)).toBeEnabled()
        expect(screen.getByTestId('paste-tracklist-add')).toBeDisabled()
        expect(onAdd).not.toHaveBeenCalled()
      })

      // The first included line on a track keeps it, so a pick by hand above the line that
      // was adding it takes it over.
      it('unticks the line that was adding a track when a line above it takes that track by hand', async () => {
        setup({ program, collection: withOdymel })
        paste('Nadie - Nada\nSergi M, Solar System - Because Of You')
        await review()
        expect(include(1)).toBeChecked()
        fireEvent.click(screen.getByTestId('paste-tracklist-find-0'))
        fireEvent.change(screen.getByTestId('paste-tracklist-query-0'), {
          target: { value: 'because' },
        })
        fireEvent.click(screen.getByTestId('paste-tracklist-result-0-0'))
        expect(include(0)).toBeChecked()
        expect(include(0)).toBeEnabled()
        expect(include(1)).not.toBeChecked()
        expect(include(1)).toBeDisabled()
        expect(screen.getByTestId('paste-tracklist-add')).toHaveTextContent('Añadir 1 pista')
      })
    },
  )

  it('lets both lines on a track be ticked and unticked for rekordbox, which holds it twice', async () => {
    setup()
    paste('Sergi M, Solar System - Because Of You\nSergi M, Solar System - Because Of You')
    await review()
    expect(screen.getByTestId('paste-tracklist-include-0')).toBeEnabled()
    expect(screen.getByTestId('paste-tracklist-include-1')).toBeEnabled()
  })

  it('offers a track at both lines for rekordbox when the set plays it twice', async () => {
    setup()
    paste('Sergi M, Solar System - Because Of You\nSergi M, Solar System - Because Of You')
    await review()
    expect(screen.getByTestId('paste-tracklist-include-1')).toBeChecked()
    expect(screen.getByTestId('paste-tracklist-add')).toHaveTextContent('Añadir 2 pistas')
  })

  // The Dub Mix is not in the collection and lands, as a doubt, on the Extended Mix the line
  // above already adds: ticked too it would put that track twice in a set that plays it once.
  it('leaves unticked a line that lands on the track another line already adds, until the user ticks it', async () => {
    const { onAdd } = setup()
    paste('Jessy - Silent Tears (Extended Mix)\nJessy - Silent Tears (Dub Mix)')
    await review()
    expect(screen.getByTestId('paste-tracklist-include-0')).toBeChecked()
    expect(screen.getByTestId('paste-tracklist-include-1')).not.toBeChecked()
    expect(screen.getByTestId('paste-tracklist-add')).toHaveTextContent('Añadir 1 pista')
    fireEvent.click(screen.getByTestId('paste-tracklist-include-1'))
    expect(screen.getByTestId('paste-tracklist-add')).toHaveTextContent('Añadir 2 pistas')
    fireEvent.click(screen.getByTestId('paste-tracklist-add'))
    const same = {
      contentId: 'Jessy - Silent Tears (Extended Mix)',
      paths: ['/music/Silent Tears (Extended Mix).wav'],
    }
    expect(onAdd).toHaveBeenCalledWith([same, same], null)
  })

  it('leaves a line found by hand out of the copied missing ones', async () => {
    setup({ collection: withOdymel })
    const copyText = vi.fn().mockResolvedValue(undefined)
    window.api.copyText = copyText
    paste('DJ Odymel - Mi juego favorito\nNadie - Nada')
    await review()
    fireEvent.click(screen.getByTestId('paste-tracklist-find-0'))
    fireEvent.change(screen.getByTestId('paste-tracklist-query-0'), { target: { value: 'odymel' } })
    fireEvent.click(screen.getByTestId('paste-tracklist-result-0-0'))
    fireEvent.click(screen.getByTestId('paste-tracklist-copy-absent'))
    expect(copyText).toHaveBeenCalledWith('Nadie - Nada')
  })
})

describe('PasteTracklistModal wrong candidates', () => {
  const withThrillseekers = async () => [
    ...SMALL,
    track('Vincent De Moor', 'Fly Away (Original Mix)'),
    track('Jumahla', 'Fly Away (Extended Club Mix)'),
    track('The Thrillseakers', 'Fly Awya'),
  ]

  it('lets the user search by hand when none of the offered candidates is the track, since a typo in the collection hides the right one', async () => {
    const { onAdd } = setup({ collection: withThrillseekers })
    paste('The Thrillseekers - Fly Away')
    await review()
    expect(screen.getByTestId('paste-tracklist-pick-0-1')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('paste-tracklist-find-0'))
    const input = screen.getByTestId('paste-tracklist-query-0')
    fireEvent.change(input, { target: { value: 'thrillseakers' } })
    fireEvent.click(screen.getByTestId('paste-tracklist-result-0-0'))
    expect(screen.getByTestId('paste-tracklist-pick-0-0')).toBeChecked()
    expect(screen.getByTestId('paste-tracklist-pick-0-2')).toBeInTheDocument()
    expect(screen.getByTestId('paste-tracklist-include-0')).toBeChecked()
    await waitFor(() => expect(screen.getByTestId('paste-tracklist-find-0')).toHaveFocus())
    fireEvent.click(screen.getByTestId('paste-tracklist-add'))
    expect(onAdd).toHaveBeenCalledWith(
      [{ contentId: 'The Thrillseakers - Fly Awya', paths: ['/music/Fly Awya.wav'] }],
      null,
    )
  })

  it('keeps the search in the same place on every row, so a found line can be swapped too', async () => {
    setup()
    paste('Sergi M, Solar System - Because Of You\nNadie - Nada')
    await review()
    for (const i of [0, 1]) {
      const row = screen.getByTestId(`paste-tracklist-row-${i}`)
      expect(row.children[row.children.length - 1]).toBe(
        screen.getByTestId(`paste-tracklist-find-${i}`),
      )
      expect(row.children).toHaveLength(4)
    }
    expect(screen.getByTestId('paste-tracklist-include-0')).toBeInTheDocument()
    expect(screen.queryByTestId('paste-tracklist-include-1')).toBeNull()
  })

  it('keeps a row swapped by hand under the filter it was in, so the user sees what they just chose', async () => {
    setup({ collection: withThrillseekers })
    paste('The Thrillseekers - Fly Away')
    await review()
    const level = LEVELS.find(
      (l) => !screen.getByTestId(`paste-tracklist-filter-${l}`).textContent?.startsWith('0'),
    )
    fireEvent.click(screen.getByTestId(`paste-tracklist-filter-${level}`))
    fireEvent.click(screen.getByTestId('paste-tracklist-find-0'))
    fireEvent.change(screen.getByTestId('paste-tracklist-query-0'), {
      target: { value: 'thrillseakers' },
    })
    fireEvent.click(screen.getByTestId('paste-tracklist-result-0-0'))
    expect(screen.getByTestId('paste-tracklist-row-0')).toHaveTextContent('The Thrillseakers')
  })

  it('hands the focus back to the search button without raising its tooltip, which would cover the row just edited', async () => {
    setup()
    paste('Sergi M, Solar System - Because Of You')
    await review()
    fireEvent.click(screen.getByTestId('paste-tracklist-find-0'))
    fireEvent.keyDown(screen.getByTestId('paste-tracklist-query-0'), { key: 'Escape' })
    await waitFor(() => expect(screen.getByTestId('paste-tracklist-find-0')).toHaveFocus())
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('offers the track the row already holds, so the search of a matched row never opens empty', async () => {
    setup()
    paste('Sergi M, Solar System - Because Of You')
    await review()
    fireEvent.click(screen.getByTestId('paste-tracklist-find-0'))
    expect(screen.getByTestId('paste-tracklist-result-0-0')).toHaveTextContent('Because Of You')
  })

  it('closes an open search when the filter changes, so it does not reopen later with the typed text gone', async () => {
    setup()
    paste('Sergi M, Solar System - Because Of You')
    await review()
    fireEvent.click(screen.getByTestId('paste-tracklist-find-0'))
    fireEvent.click(screen.getByTestId('paste-tracklist-filter-absent'))
    fireEvent.click(screen.getByTestId('paste-tracklist-filter-all'))
    expect(screen.queryByTestId('paste-tracklist-query-0')).toBeNull()
  })
})

describe('PasteTracklistModal nobody as artist', () => {
  it('does not call Various Artists another artist, since the line names no artist at all', async () => {
    setup()
    paste('Varios Artistas - Because Of You')
    await review()
    expect(screen.getByTestId('paste-tracklist-row-0')).toHaveTextContent(
      'Sergi M, Solar System - Because Of You',
    )
    expect(screen.getByTestId('paste-tracklist-row-0')).not.toHaveTextContent('otro artista')
  })
})

describe('PasteTracklistModal copy absent', () => {
  it('copies the lines the collection lacks, as pasted, so they can be looked for elsewhere', async () => {
    setup()
    const copyText = vi.fn().mockResolvedValue(undefined)
    window.api.copyText = copyText
    paste(SET1)
    await review()
    const button = screen.getByTestId('paste-tracklist-copy-absent')
    expect(button).toHaveAttribute('aria-label', 'Copiar las que faltan')
    fireEvent.click(button)
    expect(copyText).toHaveBeenCalledTimes(1)
    const copied = copyText.mock.calls[0][0] as string
    expect(copied.split('\n')).toHaveLength(14)
    expect(copied).not.toContain('Because Of You')
  })

  it('names the icon on hover, so it is not a mystery button', async () => {
    setup()
    paste(SET1)
    await review()
    expect(hoverTooltip(screen.getByTestId('paste-tracklist-copy-absent'))).toBe(
      'Copiar las que faltan',
    )
  })

  it('has no button when nothing is missing', async () => {
    setup()
    paste('Sergi M, Solar System - Because Of You')
    await review()
    expect(screen.queryByTestId('paste-tracklist-copy-absent')).toBeNull()
  })
})
