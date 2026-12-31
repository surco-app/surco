// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type React from 'react'
import { cloneElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { FormatSetting } from '../../../shared/types'
import {
  type PlaceCheck,
  type VerifyDetailKey,
  verificationStatus,
} from '../../../shared/verification'
import i18n from '../i18n'
import type { Destination } from '../lib/destination'
import { onFeedbackRequested } from '../lib/feedback'
import type { LibraryCopyOffer } from '../lib/libraryCopy'
import type { BatchVerification, SelectionStatus } from '../lib/selectionStatus'
import type { TrackOutcome } from '../lib/trackOutcomes'
import { stubTextMeasure } from '../test/measureText'
import { hoverTooltip } from '../test/tooltip'
import type { TrackItem } from '../types'
import { ConvertFooter } from './ConvertFooter'

afterEach(cleanup)

beforeEach(() => {
  ;(window as unknown as { api: Record<string, unknown> }).api = { platform: 'linux' }
})

function status(showDone: boolean): SelectionStatus {
  return {
    showDone,
    inMusicLibraryOnly: false,
    canDeleteOriginal: false,
    musicAdding: false,
    musicAdded: false,
  } as SelectionStatus
}

function footer(
  showDone: boolean,
  incompleteReason?: string,
  incompleteSummary?: string,
): React.JSX.Element {
  return (
    <ConvertFooter
      item={{ id: 't1', status: 'idle', inputPath: '/a.wav', meta: {} } as TrackItem}
      spectrum={undefined}
      isMulti={false}
      selectedCount={1}
      status={status(showDone)}
      stale={false}
      done={showDone}
      incomplete={incompleteReason !== undefined}
      incompleteReason={incompleteReason}
      incompleteSummary={incompleteSummary}
      willEditInPlace={false}
      tagsOnly={false}
      sameFormat={false}
      upToDate={false}
      destination={'beside' as Destination}
      destinations={['beside' as Destination]}
      format="aiff"
      exportedFormat={showDone ? 'aiff' : null}
      musicExt={null}
      normalizeCfg={{ mode: 'none', targetLufs: -14, truePeakDb: -1, peakDb: -1 }}
      onOpenNormalize={vi.fn()}
      onSelectFormat={vi.fn()}
      onSelectDestination={vi.fn()}
      onProcess={vi.fn()}
      onExportCollection={vi.fn()}
    />
  )
}

describe('ConvertFooter state swap', () => {
  // The editor remounts the footer on every track switch — stepping through a crate
  // must not replay an entrance each time. The rise is reserved for the moment the
  // footer actually changes shape: the convert button giving way to the done line.
  it('does not animate the state block on mount, even when already done', () => {
    render(footer(true))
    expect(screen.getByTestId('footer-state')).toHaveAttribute('data-swapped', 'false')
  })

  it('animates the state block in when convert flips to done', () => {
    const { rerender } = render(footer(false))
    rerender(footer(true))
    expect(screen.getByTestId('footer-state')).toHaveAttribute('data-swapped', 'true')
  })

  // The swap replaces the button the keyboard user pressed, so focus fell to <body> the
  // moment the conversion finished and the next Tab started over from the window's top.
  // It has to land on the new state's "•••" instead, the menu that holds Convert.
  it('keeps keyboard focus in the footer when convert flips to done', () => {
    const { rerender } = render(footer(false))
    screen.getByTestId('process-btn').focus()
    rerender(footer(true))
    expect(screen.getByTestId('done-more')).toHaveFocus()
  })

  it('hands focus to the done state when the disabled convert button dropped it to body', () => {
    const { rerender } = render(footer(false))
    const button = screen.getByTestId('process-btn') as HTMLButtonElement
    button.focus()
    button.disabled = true
    Object.defineProperty(document, 'activeElement', {
      get: () => document.body,
      configurable: true,
    })
    rerender(footer(true))
    Reflect.deleteProperty(document, 'activeElement')
    expect(screen.getByTestId('done-more')).toHaveFocus()
  })

  it('leaves focus on the page when the DJ clicked away from the footer before the swap', () => {
    const { rerender } = render(footer(false))
    const button = screen.getByTestId('process-btn')
    button.focus()
    button.blur()
    expect(document.body).toHaveFocus()
    rerender(footer(true))
    expect(document.body).toHaveFocus()
  })

  it('does not take focus from the page on the swap back to convert', () => {
    const { rerender } = render(footer(true))
    expect(document.body).toHaveFocus()
    rerender(footer(false))
    expect(document.body).toHaveFocus()
  })

  // Focus that was elsewhere (the metadata form) must stay there: the footer only restores
  // what its own swap took away.
  it('leaves focus alone when it was outside the footer', () => {
    const { rerender } = render(
      <>
        <input data-testid="elsewhere" />
        {footer(false)}
      </>,
    )
    screen.getByTestId('elsewhere').focus()
    rerender(
      <>
        <input data-testid="elsewhere" />
        {footer(true)}
      </>,
    )
    expect(screen.getByTestId('elsewhere')).toHaveFocus()
  })
})

// The outcome of a conversion only showed up as coloured text in the footer; a screen reader
// user who pressed Convert heard nothing when it finished or failed. Success is a polite
// status, a failure an assertive alert.
describe('ConvertFooter announcements', () => {
  it('announces a finished conversion as a status', () => {
    render(footer(true))
    expect(screen.getByRole('status')).toBe(screen.getByTestId('export-success'))
  })

  it('announces a failed conversion as an alert', () => {
    render(
      <ConvertFooter
        {...footer(false).props}
        item={
          {
            id: 't1',
            status: 'error',
            error: 'Disk full',
            inputPath: '/a.wav',
            meta: {},
          } as TrackItem
        }
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('Disk full')
  })

  // Conversion errors run to 200+ characters, and the part that says what to do comes
  // last. Cut to one line with nothing to hover, the user could not read the fix.
  it('keeps the whole conversion error readable when it does not fit', () => {
    const error =
      'Apple Music could not copy the file into its media folder. Turn on "Copy files to Music Media folder" in Music settings and convert again.'
    render(
      <ConvertFooter
        {...footer(false).props}
        item={{ id: 't1', status: 'error', error, inputPath: '/a.wav', meta: {} } as TrackItem}
      />,
    )
    expect(hoverTooltip(screen.getByRole('alert'))).toEqual(error)
  })

  it('announces a failed Apple Music add as an alert', () => {
    render(
      <ConvertFooter
        {...footer(true).props}
        status={{ ...status(true), musicError: 'Music is not running' }}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('Music is not running')
  })
})

// Reported 14/09 with a screenshot in French: a translated label longer than its share
// wrapped and left a ragged row. Reported again 04/10: with "Clean up the previous file" the
// converted footer broke into two misaligned lines, and centring each line was no better.
// The user wants it on one line, always, so everything past the outcome is an icon named by
// its tooltip and accessible label: no translation can push it onto a second line.
describe('ConvertFooter done footer stays on one line', () => {
  // Redesigned 15/10 after macOS: a bare ↻ read as "reload" and a disc as nothing at all,
  // so the follow-ups moved into a menu where each one is a full phrase. The row keeps one
  // icon for all of them, and no translation can widen it.
  it('gathers the follow-up actions in one menu where each says what it does', () => {
    render(footer(true))
    const more = screen.getByTestId('done-more')
    expect(more).toHaveAccessibleName('More actions')
    expect(screen.queryByTestId('process-btn')).toBeNull()
    fireEvent.click(more)
    expect(screen.getByTestId('process-btn')).toHaveTextContent(/^Convert$/)
    expect(screen.getByTestId('export-collection')).toHaveTextContent('Export to DJ app…')
  })

  // A blocked Convert in the done menu is still a stop, so the keyboard user lands on it and hears
  // the missing tags that block it; picking it converts nothing and the menu stays open.
  // A selection updated where it is repeats as an Update, as one track does: the done menu
  // said Convert for every selection whatever it had written.
  it('repeats an update of a selection as Update', () => {
    render(
      cloneElement(footer(true), {
        isMulti: true,
        selectedCount: 2,
        readyCount: 2,
        status: { ...status(true), superseded: [] },
        batchUpdates: true,
      }),
    )
    fireEvent.click(screen.getByTestId('done-more'))
    expect(screen.getByTestId('process-btn')).toHaveTextContent(/^Update$/)
  })

  it('lets the keyboard reach a blocked Convert and read why, and does nothing when picked', () => {
    const onProcess = vi.fn()
    render(<ConvertFooter {...footer(true, 'Missing artist').props} onProcess={onProcess} />)
    fireEvent.click(screen.getByTestId('done-more'))
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Home' })
    const again = screen.getByTestId('process-btn')
    expect(again).toHaveFocus()
    expect(again).toHaveAttribute('aria-disabled', 'true')
    expect(again).toHaveAccessibleDescription('Missing artist')
    // jsdom does not turn Enter into a click: this checks no menu key handler acts, and the click below is what guards activation.
    fireEvent.keyDown(again, { key: 'Enter' })
    fireEvent.click(again)
    expect(onProcess).not.toHaveBeenCalled()
    expect(screen.getByRole('menu')).toBeInTheDocument()
  })

  it('offers the file from the menu by name', () => {
    render(
      <ConvertFooter
        {...footer(true).props}
        status={{ ...status(true), revealPath: '/crate/a.aiff' }}
      />,
    )
    expect(screen.queryByTestId('show-file')).toBeNull()
    fireEvent.click(screen.getByTestId('done-more'))
    expect(screen.getByTestId('show-file')).toHaveTextContent('Show file')
  })

  // Picking a format only moves the mark in this menu, so it has to stay open for the
  // user to see that and press it; closing on the pick hid the one place it shows.
  it('keeps the menu open while a format is picked', () => {
    const onSelectFormat = vi.fn()
    render(<ConvertFooter {...footer(true).props} onSelectFormat={onSelectFormat} />)
    fireEvent.click(screen.getByTestId('done-more'))
    fireEvent.click(screen.getByTestId('process-format-mp3'))
    expect(onSelectFormat).toHaveBeenCalledWith('mp3')
    expect(screen.getByTestId('process-btn')).toBeInTheDocument()
  })

  // A file left behind is the step most often forgotten after a conversion, so its button
  // says what it removes instead of hiding behind a trash can.
  it('names the clean-up of the previous file on its button', () => {
    render(
      <ConvertFooter
        {...footer(true).props}
        status={{ ...status(true), canDeleteOriginal: true }}
      />,
    )
    expect(screen.getByTestId('clean-up-previous')).toHaveTextContent('Clean up the previous file')
  })

  it('ends the clean-up label in an ellipsis, since it asks where the file goes before touching it', () => {
    render(
      <ConvertFooter
        {...footer(true).props}
        status={{ ...status(true), canDeleteOriginal: true }}
      />,
    )
    expect(screen.getByTestId('clean-up-previous')).toHaveAccessibleName(/…$/)
  })

  // A replacement retires the file it replaced on its own, so a trash can beside it read as
  // that file still waiting to be removed.
  it('offers no clean-up once a track replaced another', () => {
    const { props } = footer(true)
    render(
      <ConvertFooter
        {...props}
        item={{ ...props.item, replacesPath: '/old/song.wav', outputPath: '/new/song.aiff' }}
        status={{ ...status(true), canDeleteOriginal: true }}
      />,
    )
    expect(screen.queryByTestId('clean-up-previous')).toBeNull()
  })
})

describe('ConvertFooter blocked by missing fields', () => {
  // The full reason can list every required field; its short form rides the main button's
  // name while the face keeps its verb, so the footer stays one control tall and the
  // button still reads as the button.
  it('names the short form of what is missing on the main button', () => {
    render(
      footer(
        false,
        'Missing required fields: Title, Artist, Year, Genre, Grouping, Album',
        '6 required fields missing',
      ),
    )
    expect(screen.getByTestId('process-btn')).toHaveAccessibleName(/^6 required fields missing · /)
    expect(screen.getByTestId('process-btn')).not.toHaveTextContent('missing')
  })

  it('keeps the action on the button when the track is ready to convert', () => {
    render(footer(false))
    expect(screen.getByTestId('process-btn')).not.toHaveTextContent('missing')
  })
})

// Reported 29/09 with a screenshot: once converted, the footer spent two rows on "Added to
// Apple Music" plus three equal buttons, and the first of them, "Show in Apple Music", only
// restated the green line above it. Revealing a copy that is already in sync is a look at
// the result, not a next step, so it rides the outcome line; the action row keeps only what
// still changes something.
describe('ConvertFooter done layout', () => {
  function inMusic(libraryOnly: boolean, added: boolean): React.JSX.Element {
    return (
      <ConvertFooter
        {...footer(true).props}
        item={
          {
            id: 't1',
            status: 'done',
            inputPath: '/a.wav',
            meta: {},
            musicPersistentId: 'ABCD1234',
            verification: { status: 'ok', checks: [] as PlaceCheck[] },
          } as TrackItem
        }
        status={{ ...status(true), inMusicLibraryOnly: libraryOnly, musicAdded: added }}
      />
    )
  }

  beforeEach(() => {
    ;(window as unknown as { api: Record<string, unknown> }).api = { platform: 'darwin' }
  })

  it('puts the reveal of a synced Apple Music copy on the outcome line', () => {
    render(inMusic(false, true))
    const outcome = screen.getByTestId('done-outcome')
    expect(within(outcome).getByTestId('add-apple-music')).toHaveAccessibleName(
      'Show in Apple Music',
    )
    expect(within(screen.getByTestId('done-actions')).queryByTestId('add-apple-music')).toBeNull()
  })

  // "Added to Apple Music · Show ↗" still spent two items on one fact: where the track now
  // lives. When the confirmation already names the library, the confirmation is the way there.
  it('makes the confirmation itself the reveal when it already names Apple Music', () => {
    const revealAppleMusic = vi.fn().mockResolvedValue(undefined)
    ;(window as unknown as { api: Record<string, unknown> }).api = {
      platform: 'darwin',
      revealAppleMusic,
    }
    render(inMusic(true, true))
    const reveal = within(screen.getByRole('status')).getByTestId('add-apple-music')
    expect(reveal).toHaveAccessibleName('✓ Added to Apple Music · Show in Apple Music')
    expect(screen.getByTestId('done-outcome').textContent?.match(/Apple Music/g)).toHaveLength(1)
    fireEvent.click(reveal)
    expect(revealAppleMusic).toHaveBeenCalledWith('ABCD1234')
  })

  // Reported 02/10 with two screenshots: the same "send to Apple Music" read "Added to Apple
  // Music ↗" on one track and "Exported as AIFF · Show in Apple Music · Show file" over two
  // rows on another. The second was an AIFF updated in place, so a file stayed behind, but
  // the user sent it to their library: the folder is where it came from, not where it went.
  function sentToMusic(destination: Destination, isMulti = false): React.JSX.Element {
    return (
      <ConvertFooter
        {...inMusic(false, true).props}
        isMulti={isMulti}
        selectedCount={isMulti ? 9 : 1}
        destination={destination}
        status={{
          ...status(true),
          revealPath: '/crate/a.aiff',
          musicAdded: true,
          musicOp: 'added',
          superseded: [],
        }}
      />
    )
  }

  it('reads an in-place export sent to Apple Music as added there, with no file to show', () => {
    render(sentToMusic('appleMusic'))
    expect(screen.getByRole('status')).toHaveTextContent('✓ Added to Apple Music')
    expect(screen.queryByTestId('show-file')).toBeNull()
  })

  it('counts a batch sent to Apple Music as added there, with no file to show', () => {
    render(sentToMusic('appleMusic', true))
    expect(screen.getByRole('status')).toHaveTextContent(/^9 tracks added to Apple Music$/)
    expect(screen.queryByTestId('show-file')).toBeNull()
  })

  // Reported 02/11 with a screenshot: editing a track already in Apple Music, the button
  // said "Update" and the line said "Added to Apple Music", as if a second copy landed.
  function didInMusic(
    musicOp: 'added' | 'updated' | 'replaced' | undefined,
    isMulti = false,
  ): React.JSX.Element {
    const el = sentToMusic('appleMusic', isMulti)
    return cloneElement(el, {
      item: { ...el.props.item, musicOp },
      status: { ...el.props.status, musicOp },
    })
  }

  it.each([
    ['added', '✓ Added to Apple Music'],
    ['updated', '✓ Updated in Apple Music'],
    ['replaced', '✓ Replaced in Apple Music'],
  ] as const)('says the track was %s in Apple Music', (op, line) => {
    render(didInMusic(op))
    expect(screen.getByRole('status')).toHaveTextContent(line)
  })

  it.each([
    ['updated', /^9 tracks updated in Apple Music$/],
    ['replaced', /^9 tracks replaced in Apple Music$/],
    [undefined, /^9 tracks in Apple Music$/],
  ] as const)('counts a batch %s in Apple Music', (op, line) => {
    render(didInMusic(op, true))
    expect(screen.getByRole('status')).toHaveTextContent(line)
  })

  // The file was not converted when only its tags were rewritten.
  it('says the tags were updated when only the tags were written', () => {
    const el = sentToMusic('folder')
    render(cloneElement(el, { status: { ...el.props.status, tagsOnly: true } }))
    expect(screen.getByRole('status')).toHaveTextContent('✓ Tags updated')
  })

  it('counts a batch whose tags were updated', () => {
    const el = sentToMusic('folder', true)
    render(cloneElement(el, { status: { ...el.props.status, tagsOnly: true } }))
    expect(screen.getByRole('status')).toHaveTextContent(/^Tags updated on 9 tracks$/)
  })

  it('offers the next tags update as an update, not as a conversion', () => {
    const el = sentToMusic('folder')
    render(cloneElement(el, { tagsOnly: true, willEditInPlace: true }))
    fireEvent.click(screen.getByTestId('done-more'))
    expect(screen.getByTestId('process-btn')).toHaveTextContent(/^Update$/)
  })

  // An AAC m4a written as ALAC kept its AAC: "Converted to ALAC" named a conversion that never ran.
  it('names the m4a an AAC source was written as', () => {
    const el = footer(true)
    render(
      cloneElement(el, {
        item: { ...el.props.item, inputPath: '/a.m4a' },
        spectrum: { cutoffHz: 16000, sampleRateHz: 44100, processed: false, codec: 'aac' },
        format: 'alac',
        exportedFormat: 'alac',
      }),
    )
    expect(screen.getByRole('status')).toHaveTextContent('Converted to M4A')
  })

  it('still shows the file when the destination is a folder', () => {
    render(sentToMusic('folder'))
    expect(screen.getByRole('status')).toHaveTextContent('Converted to AIFF')
    fireEvent.click(screen.getByTestId('done-more'))
    expect(screen.getByTestId('show-file')).toBeInTheDocument()
  })

  // The one step still left is the only filled button, and it wears its name: a tinted
  // music note said "update" only to whoever hovered it.
  it('makes an update that is still pending the named main action', () => {
    render(inMusic(false, false))
    expect(
      within(screen.getByTestId('done-actions')).getByTestId('add-apple-music'),
    ).toHaveTextContent('Update in Apple Music')
  })

  // Pressed, the button says it is adding: longer words in every language, so the button grew
  // and pushed the more-actions menu beside it. It holds both its words from the start.
  it.each([
    ['an add', false, ['Add to Apple Music', 'Adding to Apple Music…']],
    ['an update', true, ['Update in Apple Music', 'Updating in Apple Music…']],
  ] as const)('is as wide for %s while it runs as before', (_, update, words) => {
    render(
      <ConvertFooter
        {...footer(true).props}
        item={
          {
            id: 't1',
            status: 'done',
            inputPath: '/a.wav',
            meta: {},
            musicPersistentId: update ? 'ABCD1234' : undefined,
          } as TrackItem
        }
        musicExt="aiff"
        destination="appleMusic"
        status={status(true)}
      />,
    )
    const button = within(screen.getByTestId('done-actions')).getByTestId('add-apple-music')
    const sizers = within(button).getAllByTestId('add-apple-music-sizer')
    expect(sizers.map((sizer) => sizer.textContent)).toEqual(words)
    for (const sizer of sizers) expect(sizer).toHaveAttribute('aria-hidden', 'true')
  })

  // Reported in the UX audit: a track converted to the output folder came back with "Add to
  // Apple Music" as the filled button, pushing the library the DJ had just chosen not to use.
  function convertedTo(destination: Destination, cleanUp = false): React.JSX.Element {
    return (
      <ConvertFooter
        {...footer(true).props}
        musicExt="aiff"
        destination={destination}
        status={{ ...status(true), canDeleteOriginal: cleanUp }}
      />
    )
  }

  // A DJ who converts to a folder for rekordbox or Traktor still had a Music button in the
  // footer after every track. The add stays one click away in the more-actions menu, beside
  // Show file, and the footer keeps only what this destination is about.
  it('moves the Apple Music add into the menu after converting to a folder', () => {
    const onAddToAppleMusic = vi.fn()
    render(
      <ConvertFooter
        {...footer(true).props}
        musicExt="aiff"
        destination="folder"
        onAddToAppleMusic={onAddToAppleMusic}
        status={{ ...status(true), canDeleteOriginal: false }}
      />,
    )
    expect(within(screen.getByTestId('done-actions')).queryByTestId('add-apple-music')).toBeNull()
    fireEvent.click(screen.getByTestId('done-more'))
    fireEvent.click(screen.getByTestId('menu-add-apple-music'))
    expect(onAddToAppleMusic).toHaveBeenCalledOnce()
  })

  it('dims the Apple Music add in the menu and drops its hover while it is adding', () => {
    render(
      <ConvertFooter
        {...footer(true).props}
        musicExt="aiff"
        destination="folder"
        onAddToAppleMusic={vi.fn()}
        status={{ ...status(true), canDeleteOriginal: false, musicAdding: true }}
      />,
    )
    fireEvent.click(screen.getByTestId('done-more'))
    const add = screen.getByTestId('menu-add-apple-music')
    expect(add).toHaveAttribute('aria-disabled', 'true')
  })

  it('keeps the Apple Music add the main action when Apple Music is the destination', () => {
    render(convertedTo('appleMusic'))
    expect(
      within(screen.getByTestId('done-actions')).getByTestId('add-apple-music'),
    ).toHaveAttribute('data-variant', 'primary')
  })

  // The trash sat flush against the next step, one slip from a delete prompt instead of it.
  it('sets the clean-up apart from the next steps', () => {
    render(convertedTo('folder', true))
    const divider = screen.getByTestId('done-divider')
    expect(
      screen.getByTestId('clean-up-previous').compareDocumentPosition(divider) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      divider.compareDocumentPosition(screen.getByTestId('done-actions')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  // A finished add leaves nothing to do: the green line already says so and leads there.
  it('drops the Apple Music button once the selection was added', () => {
    render(
      <ConvertFooter
        {...footer(true).props}
        isMulti
        selectedCount={3}
        musicExt="aiff"
        status={{ ...status(true), musicAdded: true, superseded: [] }}
      />,
    )
    expect(within(screen.getByTestId('done-actions')).queryByTestId('add-apple-music')).toBeNull()
  })
})

// A target typed with a decimal (-14.5 LUFS) went into the note above the button as the
// raw number, so a Spanish UI read "-14.5 LUFS" beside copy that writes "-14,5".
describe('ConvertFooter normalize note', () => {
  it('writes a decimal target with the mark of the app language', async () => {
    await i18n.changeLanguage('es')
    try {
      render(
        cloneElement(footer(false), {
          normalizeCfg: { mode: 'loudness', targetLufs: -14.5, truePeakDb: -1, peakDb: -1 },
        }),
      )
      expect(screen.getByTestId('convert-normalize-note')).toHaveTextContent('-14,5 LUFS')
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})

// The peak of such a song is worked out from its side: «Peak · -1.6 dBFS» named an option
// nobody picked, with a figure that is nowhere else on screen.
describe('ConvertFooter note of a song that goes by its whole recording', () => {
  it('says the option its editor shows, not the peak behind it', () => {
    render(
      cloneElement(footer(false), {
        normalizeCfg: {
          mode: 'peak',
          targetLufs: -14,
          truePeakDb: -1,
          peakDb: -1.6,
          wholeSide: true,
        },
      }),
    )
    const note = screen.getByTestId('convert-normalize-note')
    expect(note).toHaveTextContent(i18n.t('side.volume.whole'))
    expect(note).not.toHaveTextContent('dBFS')
  })
})

describe('ConvertFooter library reveal', () => {
  // The DJ picked rekordbox playlists for the track to set its cues there next; once the
  // track has reached rekordbox, the footer takes them to it instead of a hunt through tabs.
  it('takes the DJ to each library the track reached, named for the library', () => {
    const onRevealIn = vi.fn()
    render(cloneElement(footer(true), { revealIn: ['rekordbox'], onRevealIn }))
    const reveal = within(screen.getByTestId('done-outcome')).getByTestId('reveal-in-rekordbox')
    expect(reveal).toHaveAccessibleName('Show in rekordbox')
    fireEvent.click(reveal)
    expect(onRevealIn).toHaveBeenCalledWith('rekordbox')
  })

  it('offers no library the track has not reached', () => {
    render(cloneElement(footer(true), { revealIn: [], onRevealIn: vi.fn() }))
    expect(screen.queryByTestId('reveal-in-rekordbox')).toBeNull()
  })
})

describe('ConvertFooter lossy source note', () => {
  function converting(
    inputPath: string,
    format: 'aiff' | 'mp3',
    spectrum?: TrackItem['spectrum'],
  ): React.JSX.Element {
    return cloneElement(footer(false), {
      item: { id: 't1', status: 'idle', inputPath, meta: {} } as TrackItem,
      spectrum,
      format,
    })
  }
  const cut = (cutoffHz: number): TrackItem['spectrum'] =>
    ({ image: '', cutoffHz, sampleRateHz: 44100, processed: false }) as TrackItem['spectrum']

  // A 1.2 MB MP3 came out a 5.3 MB AIFF without a word: a lossless container looks like an
  // upgrade, and the DJ deserves to know it is only a bigger copy of the same audio.
  it('says a lossy source converted to a lossless format keeps its quality', () => {
    render(converting('/crate/a.mp3', 'aiff'))
    expect(screen.getByTestId('convert-lossy-note')).toHaveTextContent(
      i18n.t('editor.lossyToLossless', { format: 'AIFF' }),
    )
    expect(screen.getByTestId('process-btn')).not.toHaveAttribute('aria-disabled')
  })

  it('says the same of a lossless file measured as a lossy source', () => {
    render(converting('/crate/a.flac', 'aiff', cut(16000)))
    expect(screen.getByTestId('convert-lossy-note')).toBeInTheDocument()
  })

  it('stays quiet for a genuine lossless source', () => {
    render(converting('/crate/a.flac', 'aiff', cut(21000)))
    expect(screen.queryByTestId('convert-lossy-note')).toBeNull()
  })

  it('stays quiet when the output is lossy too', () => {
    render(converting('/crate/a.mp3', 'mp3'))
    expect(screen.queryByTestId('convert-lossy-note')).toBeNull()
  })
})

describe('ConvertFooter Serato stars note', () => {
  const replacing: LibraryCopyOffer = {
    name: 'Serato',
    format: 'AIFF 16/44.1',
    action: 'replace',
    better: false,
    held: false,
  }
  const withStars = (over: { libraryCopy?: LibraryCopyOffer }): React.JSX.Element =>
    cloneElement(footer(false), {
      item: { id: 't1', status: 'idle', inputPath: '/crate/a.aiff', meta: {} } as TrackItem,
      libraryCopy: replacing,
      seratoLosesStars: true,
      ...over,
    })

  // Serato re-imports a repointed track as new and the stars live where Surco cannot write,
  // so the DJ must read the loss before pressing Replace, not after.
  it('says Serato will lose the stars before a replacement of a Serato track', () => {
    render(withStars({}))
    expect(screen.getByTestId('convert-serato-stars-note')).toHaveTextContent(
      i18n.t('editor.seratoLosesStars'),
    )
  })

  // With several tracks the footer warns as it does with one: the stars of every Serato
  // track the batch replaces are lost the same way.
  it('says Serato will lose the stars before several tracks replace a Serato track', () => {
    render(
      cloneElement(withStars({ libraryCopy: undefined }), {
        isMulti: true,
        selectedCount: 2,
        readyCount: 2,
        status: { ...status(false), superseded: [] },
      }),
    )
    expect(screen.getByTestId('convert-serato-stars-note')).toHaveTextContent(
      i18n.t('editor.seratoLosesStars'),
    )
  })

  // A track stamped to replace a file is converted over that file whatever the lookup finds
  // now, as each track of a selection is: alone it has to warn as it does in a selection.
  it('says Serato will lose the stars when the track is stamped to replace a Serato track', () => {
    render(
      cloneElement(withStars({ libraryCopy: undefined }), {
        item: {
          id: 't1',
          status: 'idle',
          inputPath: '/crate/a.aiff',
          replacesPath: '/s/old.wav',
          meta: {},
        } as TrackItem,
      }),
    )
    expect(screen.getByTestId('convert-serato-stars-note')).toHaveTextContent(
      i18n.t('editor.seratoLosesStars'),
    )
  })

  // A conversion that renames or reformats the file in place moves it with no replacement in
  // sight, and Serato loses the stars all the same: the editor knows which paths move, so the
  // footer follows its word instead of looking for a Replace.
  it('says Serato will lose the stars when the conversion moves the file it holds', () => {
    render(withStars({ libraryCopy: undefined }))
    expect(screen.getByTestId('convert-serato-stars-note')).toHaveTextContent(
      i18n.t('editor.seratoLosesStars'),
    )
  })

  // Update rewrites the copy's tags where it sits, so Serato keeps the same file and its stars.
  it('does not warn about Serato stars when nothing Serato holds is replaced or moved', () => {
    render(
      cloneElement(withStars({ libraryCopy: { ...replacing, action: 'update' } }), {
        seratoLosesStars: false,
      }),
    )
    expect(screen.queryByTestId('convert-serato-stars-note')).toBeNull()
  })
})

describe('ConvertFooter damaged source note', () => {
  const converting = (spectrum: TrackItem['spectrum']): React.JSX.Element =>
    cloneElement(footer(false), {
      item: {
        id: 't1',
        status: 'idle',
        inputPath: '/crate/a.flac',
        meta: {},
      } as TrackItem,
      spectrum,
      format: 'aiff',
    })
  const measured = (damaged: boolean): TrackItem['spectrum'] =>
    ({
      image: '',
      cutoffHz: 21000,
      sampleRateHz: 44100,
      processed: false,
      damaged,
    }) as TrackItem['spectrum']

  it('warns that a damaged source makes a damaged copy, without blocking the conversion', () => {
    render(converting(measured(true)))
    expect(screen.getByTestId('convert-damaged-note')).toHaveTextContent(
      i18n.t('editor.damagedSource'),
    )
    expect(screen.getByTestId('process-btn')).not.toHaveAttribute('aria-disabled')
  })

  it('stays quiet for an intact source', () => {
    render(converting(measured(false)))
    expect(screen.queryByTestId('convert-damaged-note')).toBeNull()
  })
})

describe('ConvertFooter verification', () => {
  beforeEach(() => i18n.changeLanguage('es'))
  afterEach(() => i18n.changeLanguage('en'))

  const fileOk: PlaceCheck = {
    place: 'file',
    state: 'ok',
    detail: { key: 'fileIdentical', params: { format: 'WAV' } },
  }
  const ok = (place: 'rekordbox' | 'engine' | 'traktor'): PlaceCheck => ({
    place,
    state: 'ok',
    detail: { key: `${place}Ok`, params: { format: 'WAV', cues: 4 } },
  })
  const pending = (place: PlaceCheck['place'], program: string): PlaceCheck => ({
    place,
    state: 'pending',
    detail: { key: 'pending', params: { program } },
  })

  function verified(
    checks: PlaceCheck[],
    opts: { music?: boolean; processing?: boolean } = {},
  ): React.JSX.Element {
    const item = {
      id: 't1',
      status: opts.processing ? 'processing' : 'done',
      stage: opts.processing ? 'verify' : undefined,
      inputPath: '/a.aiff',
      meta: {},
      verification: { status: verificationStatus(checks), checks },
    } as TrackItem
    return cloneElement(footer(!opts.processing), {
      item,
      exportedFormat: opts.processing ? null : 'wav',
      status: { ...status(!opts.processing), inMusicLibraryOnly: !!opts.music },
    })
  }

  // "Done" was said before anything was re-read. Until the checks come back the row says
  // it is still checking, and the success line, the one that promises it worked, waits.
  it('while checking the done row shows verify-checking and no export-success', () => {
    render(
      verified([fileOk, { place: 'rekordbox', state: 'checking', detail: { key: 'checking' } }]),
    )
    expect(within(screen.getByTestId('done-row')).getByTestId('verify-checking')).toHaveTextContent(
      'Comprobando…',
    )
    expect(screen.queryByTestId('export-success')).toBeNull()
    expect(screen.queryByTestId('verify-shield')).toBeNull()
  })

  // The re-read runs inside the job as its last stage. Swapping the bar for a centred line
  // at that point cut the progress off at 85% in one frame; the bar carries on to the end
  // and names the check itself, with the same word the done row keeps if it is still going.
  it('keeps the bar through the verify stage, naming the check inside it', () => {
    render(verified([], { processing: true }))
    expect(screen.getByTestId('process-btn')).toHaveTextContent('Comprobando…')
    expect(screen.getByTestId('process-progress')).toHaveStyle({ transform: 'scaleX(0.95)' })
    expect(screen.queryByTestId('verify-checking')).toBeNull()
  })

  it('once ok the success line shows with the verify-shield button', () => {
    render(verified([fileOk]))
    expect(screen.getByTestId('export-success')).toHaveTextContent('✓ Convertido a WAV')
    expect(screen.queryByTestId('verify-checking')).toBeNull()
    // Beside the line it vouches for, not lost among the library icons at the far end.
    expect(screen.getByTestId('export-success').nextElementSibling).toContainElement(
      screen.getByTestId('verify-shield'),
    )
  })

  // A write queued behind an open rekordbox is not done yet: no check mark, and the line
  // says which program it waits on.
  it('a pending rekordbox shows the success text without the check mark and names rekordbox', () => {
    render(verified([fileOk, pending('rekordbox', 'rekordbox')], { music: true }))
    const line = screen.getByTestId('export-success')
    expect(line).toHaveTextContent(/^Añadido a Apple Music · rekordbox al cerrarlo$/)
    expect(line.textContent).not.toContain('✓')
    expect(screen.getByTestId('verify-pending-icon')).toBeInTheDocument()
    expect(screen.getByTestId('verify-shield')).toBeInTheDocument()
  })

  it.each([
    ['updated', /^Actualizado en Apple Music · rekordbox al cerrarlo$/],
    ['replaced', /^Sustituido en Apple Music · rekordbox al cerrarlo$/],
  ] as const)('a pending line keeps what was %s in Apple Music', (musicOp, line) => {
    const el = verified([fileOk, pending('rekordbox', 'rekordbox')], { music: true })
    render(cloneElement(el, { status: { ...el.props.status, musicOp } }))
    expect(screen.getByTestId('export-success')).toHaveTextContent(line)
  })

  it('a pending tags update says so instead of naming a conversion', () => {
    const el = verified([fileOk, pending('rekordbox', 'rekordbox')])
    render(cloneElement(el, { status: { ...el.props.status, tagsOnly: true } }))
    expect(screen.getByTestId('export-success')).toHaveTextContent(
      /^Etiquetas actualizadas · rekordbox al cerrarlo$/,
    )
  })

  it('a tags update never re-read reads without the check mark', () => {
    render(
      cloneElement(footer(true), {
        item: { id: 't1', status: 'done', inputPath: '/a.aiff', meta: {} } as TrackItem,
        status: { ...status(true), tagsOnly: true },
      }),
    )
    expect(screen.getByTestId('export-success')).toHaveTextContent(/^Etiquetas actualizadas$/)
  })

  it('two programs pending are joined in the line', () => {
    render(
      verified([fileOk, pending('rekordbox', 'rekordbox'), pending('engine', 'Engine DJ')], {
        music: true,
      }),
    )
    expect(screen.getByTestId('export-success')).toHaveTextContent(
      'Añadido a Apple Music · rekordbox y Engine DJ al cerrarlos',
    )
  })

  it('two programs pending on an exported file agree in number too', () => {
    render(verified([fileOk, pending('rekordbox', 'rekordbox'), pending('engine', 'Engine DJ')]))
    expect(screen.getByTestId('export-success')).toHaveTextContent(
      /^Convertido a WAV · rekordbox y Engine DJ al cerrarlos$/,
    )
  })

  it('a pending converted file reads Convertido a WAV · rekordbox al cerrarlo without ✓', () => {
    render(verified([fileOk, pending('rekordbox', 'rekordbox')]))
    const line = screen.getByTestId('export-success')
    expect(line).toHaveTextContent(/^Convertido a WAV · rekordbox al cerrarlo$/)
    expect(line.textContent).not.toContain('✓')
  })

  it('the check mark appears only when the queue applied and every place is ok', () => {
    const { rerender } = render(
      verified([fileOk, pending('rekordbox', 'rekordbox')], { music: true }),
    )
    rerender(verified([fileOk, ok('rekordbox')], { music: true }))
    expect(screen.getByTestId('export-success')).toHaveTextContent(/^✓ Añadido a Apple Music$/)
    expect(screen.queryByTestId('verify-pending-icon')).toBeNull()
  })

  // Nothing re-read is nothing vouched for: a done track without a verification (one the
  // job never got to check) reads plain, with no ✓ and no shield, and never hangs on
  // "Comprobando…" waiting for a result that is not coming.
  it('a done track with no verification never shows ✓ nor stays on Comprobando', () => {
    const plain = (music: boolean): React.JSX.Element =>
      cloneElement(footer(true), {
        item: { id: 't1', status: 'done', inputPath: '/a.aiff', meta: {} } as TrackItem,
        exportedFormat: 'wav',
        status: { ...status(true), inMusicLibraryOnly: music },
      })
    const { rerender } = render(plain(false))
    expect(screen.getByTestId('export-success')).toHaveTextContent(/^Convertido a WAV$/)
    expect(screen.queryByTestId('verify-checking')).toBeNull()
    expect(screen.queryByTestId('verify-shield')).toBeNull()
    rerender(plain(true))
    expect(screen.getByTestId('export-success')).toHaveTextContent(/^Añadido a Apple Music$/)
  })

  it('a single track never re-read reads in the quiet tone, a verified one in green', () => {
    const plain = cloneElement(footer(true), {
      item: { id: 't1', status: 'done', inputPath: '/a.aiff', meta: {} } as TrackItem,
      exportedFormat: 'wav',
    })
    const { rerender } = render(plain)
    expect(screen.getByTestId('export-success')).toHaveAttribute('data-tone', 'dim')
    rerender(verified([fileOk]))
    expect(screen.getByTestId('export-success')).toHaveAttribute('data-tone', 'good')
    rerender(verified([fileOk, pending('rekordbox', 'rekordbox')]))
    expect(screen.getByTestId('export-success')).toHaveAttribute('data-tone', 'dim')
  })

  it('a pending track never shows the amber line or Reintentar', () => {
    render(verified([fileOk, pending('rekordbox', 'rekordbox')]))
    expect(screen.queryByTestId('verify-mismatch')).toBeNull()
    expect(screen.queryByTestId('verify-retry')).toBeNull()
  })

  const bad = (
    place: PlaceCheck['place'],
    key: VerifyDetailKey,
    params?: Record<string, string | number>,
    state: PlaceCheck['state'] = 'mismatch',
  ): PlaceCheck => ({ place, state, detail: params ? { key, params } : { key } })

  function mismatched(
    checks: PlaceCheck[],
    props: Partial<React.ComponentProps<typeof ConvertFooter>> = {},
  ): React.JSX.Element {
    return cloneElement(verified(checks), props)
  }

  // Something did not add up: the line that promises it worked must not show, and the
  // amber line names the one place that matters most. A wrong answer outranks a place
  // that could not be read, and among wrong answers the file comes before the libraries
  // that follow it, so the DJ fixes the root first.
  it("a mismatch shows verify-mismatch with the worst place's text and no success line", () => {
    render(
      mismatched([
        fileOk,
        bad('rekordbox', 'rekordboxUnreadable', undefined, 'unreadable'),
        bad('traktor', 'traktorStillOld', { format: 'AIFF' }),
        bad('engine', 'engineStillOld', { format: 'AIFF' }),
      ]),
    )
    expect(screen.getByTestId('verify-mismatch')).toHaveTextContent(/^Engine DJ sigue en el AIFF$/)
    expect(screen.queryByTestId('export-success')).toBeNull()
    expect(screen.getByTestId('done-row').textContent).not.toContain('✓')
    expect(screen.queryByTestId('verify-pending-icon')).toBeNull()
  })

  // The amber line names one place; the shield still lists every one, so the DJ can see
  // what else was checked and what still holds.
  it('a mismatch keeps the shield beside the amber line', () => {
    render(mismatched([fileOk, bad('rekordbox', 'rekordboxStillOld', { format: 'AIFF' })]))
    expect(screen.getByTestId('verify-mismatch').nextElementSibling).toContainElement(
      screen.getByTestId('verify-shield'),
    )
  })

  it('Reintentar calls retryVerification once with the track id', () => {
    const onRetryVerification = vi.fn<(id: string) => Promise<void>>(async () => {})
    render(
      mismatched([fileOk, bad('rekordbox', 'rekordboxStillOld', { format: 'AIFF' })], {
        onRetryVerification,
      }),
    )
    fireEvent.click(screen.getByTestId('verify-retry'))
    expect(onRetryVerification).toHaveBeenCalledTimes(1)
    expect(onRetryVerification).toHaveBeenCalledWith('t1')
  })

  // A library with no row from before the write reads the same at every retry: the button
  // would promise something it cannot do. Beside a place a retry can fix, it stays.
  it('Reintentar is offered only while a retry can change the answer', () => {
    const noPhoto: PlaceCheck = {
      ...bad('rekordbox', 'rekordboxUnreadable', undefined, 'unreadable'),
      final: true,
    }
    const { rerender } = render(mismatched([fileOk, noPhoto]))
    expect(screen.getByTestId('verify-mismatch')).toBeInTheDocument()
    expect(screen.queryByTestId('verify-retry')).toBeNull()

    rerender(mismatched([fileOk, noPhoto, bad('engine', 'engineStillOld', { format: 'AIFF' })]))
    expect(screen.getByTestId('verify-retry')).toBeInTheDocument()
  })

  // A second press while the first retry still runs would queue the same work twice; the
  // line says it is checking again until the answer is back.
  it('Reintentar is disabled while checking', async () => {
    let settle = (): void => {}
    const onRetryVerification = vi.fn<(id: string) => Promise<void>>(
      () =>
        new Promise<void>((resolve) => {
          settle = resolve
        }),
    )
    render(
      mismatched([fileOk, bad('rekordbox', 'rekordboxStillOld', { format: 'AIFF' })], {
        onRetryVerification,
      }),
    )
    screen.getByTestId('verify-retry').focus()
    fireEvent.click(screen.getByTestId('verify-retry'))
    // aria-disabled, not disabled: a disabled button drops the keyboard user's focus to <body>.
    expect(screen.getByTestId('verify-retry')).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByTestId('verify-retry')).toHaveFocus()
    expect(screen.getByTestId('verify-checking')).toHaveTextContent('Comprobando…')
    expect(screen.queryByTestId('verify-mismatch')).toBeNull()
    fireEvent.click(screen.getByTestId('verify-retry'))
    expect(onRetryVerification).toHaveBeenCalledTimes(1)
    await act(async () => settle())
    expect(screen.getByTestId('verify-retry')).not.toHaveAttribute('aria-disabled', 'true')
  })

  // Once the retry answered, focus lands on the shield that lists what was checked again.
  it('a retry that answered hands focus to the shield', async () => {
    const onRetryVerification = vi.fn<(id: string) => Promise<void>>(async () => {})
    render(
      mismatched([fileOk, bad('rekordbox', 'rekordboxStillOld', { format: 'AIFF' })], {
        onRetryVerification,
      }),
    )
    screen.getByTestId('verify-retry').focus()
    await act(async () => fireEvent.click(screen.getByTestId('verify-retry')))
    expect(screen.getByTestId('verify-shield')).toHaveFocus()
  })

  // The place is Apple Music but its keys say music: the line must read as words, never a key.
  it('a failed retry on Apple Music says it could not check Apple Music', async () => {
    const onRetryVerification = vi.fn<(id: string) => Promise<void>>(async () => {
      throw new Error('verifyUnknownTrack')
    })
    render(
      mismatched([fileOk, bad('appleMusic', 'musicWrongFile', { format: 'AIFF' })], {
        onRetryVerification,
      }),
    )
    await act(async () => fireEvent.click(screen.getByTestId('verify-retry')))
    expect(screen.getByTestId('verify-mismatch')).toHaveTextContent(
      /^No se pudo comprobar Apple Music$/,
    )
  })

  // Main can refuse the retry with a bare Error whose message was never meant for the DJ:
  // the line says only that the place could not be checked, and the button stays offered.
  it('a retry that fails says it could not check, never the error, and can be tried again', async () => {
    const onRetryVerification = vi.fn<(id: string) => Promise<void>>(async () => {
      throw new Error('verifyUnknownTrack')
    })
    render(
      mismatched([fileOk, bad('rekordbox', 'rekordboxStillOld', { format: 'AIFF' })], {
        onRetryVerification,
      }),
    )
    await act(async () => fireEvent.click(screen.getByTestId('verify-retry')))
    expect(screen.getByTestId('verify-mismatch')).toHaveTextContent(
      /^No se pudo comprobar rekordbox$/,
    )
    expect(screen.getByTestId('done-row').textContent).not.toContain('verifyUnknownTrack')
    expect(screen.getByTestId('verify-retry')).not.toHaveAttribute('aria-disabled', 'true')
  })

  // Whatever main says next is the answer: a fresh verification replaces the failed retry's
  // line instead of the footer holding on to it.
  it("the next verification replaces a failed retry's line", async () => {
    const checks = [fileOk, bad('rekordbox', 'rekordboxStillOld', { format: 'AIFF' })]
    const onRetryVerification = vi.fn<(id: string) => Promise<void>>(async () => {
      throw new Error('verifyUnknownTrack')
    })
    const { rerender } = render(mismatched(checks, { onRetryVerification }))
    await act(async () => fireEvent.click(screen.getByTestId('verify-retry')))
    rerender(mismatched([...checks], { onRetryVerification }))
    expect(screen.getByTestId('verify-mismatch')).toHaveTextContent(/^rekordbox sigue en el AIFF$/)
  })

  it('an unreadable place reads No se pudo comprobar', () => {
    render(mismatched([fileOk, bad('rekordbox', 'rekordboxUnreadable', undefined, 'unreadable')]))
    expect(screen.getByTestId('verify-mismatch')).toHaveTextContent(
      /^No se pudo comprobar rekordbox$/,
    )
    expect(screen.getByTestId('verify-retry')).toBeInTheDocument()
  })

  // Converted in place, the suspect file is the only source left: the line says so, and
  // when a copy of the original was kept it takes the DJ straight to it.
  it('with the source gone the amber line says the original is gone and points to Originales', () => {
    const onOpenOriginals = vi.fn<() => void>()
    render(
      mismatched([bad('file', 'fileSourceGone', { kept: 1 })], {
        onOpenOriginals,
        onRetryVerification: async () => {},
      }),
    )
    expect(screen.getByTestId('verify-mismatch')).toHaveTextContent(
      /^El original ya no está, hay una copia en Copias$/,
    )
    fireEvent.click(screen.getByTestId('verify-open-originals'))
    expect(onOpenOriginals).toHaveBeenCalledTimes(1)
  })

  // Under «Nunca» nothing is normally kept, so a DJ who finds the original in Copias
  // needs to know why it is there and that it is the way back from a file that is wrong.
  function held(checks: PlaceCheck[], originalHeld: 'kept' | 'noRoom'): React.JSX.Element {
    const el = mismatched(checks, { onOpenOriginals: vi.fn<() => void>() })
    const item = (el.props as { item: TrackItem }).item
    return cloneElement(el, {
      item: { ...item, verification: { ...item.verification, originalHeld } } as TrackItem,
    })
  }

  it('under Nunca the amber line says the original was kept in Copias because of the mismatch', () => {
    render(held([fileOk, bad('rekordbox', 'rekordboxStillOld', { format: 'AIFF' })], 'kept'))
    expect(screen.getByTestId('verify-mismatch')).toHaveTextContent(
      /^Algo no cuadra, así que el original se ha guardado en Copias aunque las copias de los originales están en «Nunca»$/,
    )
    expect(screen.getByTestId('verify-open-originals')).toBeInTheDocument()
  })

  it('under Nunca with no room in Copias the amber line says the original could not be kept', () => {
    render(held([bad('file', 'fileTruncated')], 'noRoom'))
    expect(screen.getByTestId('verify-mismatch')).toHaveTextContent(
      /^Algo no cuadra y no quedaba sitio en Copias para guardar el original$/,
    )
    expect(screen.queryByTestId('verify-open-originals')).toBeNull()
  })

  it('without a kept copy it only says the original is gone', () => {
    render(
      mismatched([bad('file', 'fileSourceGone', { kept: 0 })], {
        onOpenOriginals: vi.fn<() => void>(),
      }),
    )
    expect(screen.getByTestId('verify-mismatch')).toHaveTextContent(/^El original ya no está$/)
    expect(screen.queryByTestId('verify-open-originals')).toBeNull()
  })

  // Reconverting from the suspect file would bake its fault into a fresh copy: the footer
  // only asks for the re-read, never for a new conversion.
  it('Reintentar is still offered and only re-reads', () => {
    const onRetryVerification = vi.fn<(id: string) => Promise<void>>(async () => {})
    const onProcess = vi.fn<(format: FormatSetting) => void>()
    render(
      mismatched([bad('file', 'fileSourceGone', { kept: 0 })], {
        onRetryVerification,
        onProcess,
      }),
    )
    fireEvent.click(screen.getByTestId('verify-retry'))
    expect(onRetryVerification).toHaveBeenCalledWith('t1')
    expect(onProcess).not.toHaveBeenCalled()
  })
})

// A batch said "✓ 40 pistas exportadas" for what was sent. It now counts what was re-read:
// the check mark vouches for the verified tracks once nothing is still on its way, and the
// tracks that do not add up, wait on a program or were never re-read are named for what they are.
describe('ConvertFooter batch verification', () => {
  beforeEach(() => i18n.changeLanguage('es'))
  afterEach(() => i18n.changeLanguage('en'))

  const none: BatchVerification = {
    ok: 0,
    mismatch: 0,
    pending: 0,
    checking: 0,
    unverified: 0,
    pendingPlaces: [],
  }

  function batchFooter(
    batch: Partial<BatchVerification>,
    destination: Destination = 'beside' as Destination,
  ): React.JSX.Element {
    const tally = { ...none, ...batch }
    return cloneElement(footer(true), {
      isMulti: true,
      selectedCount: tally.ok + tally.mismatch + tally.pending + tally.checking + tally.unverified,
      destination,
      status: {
        ...status(true),
        revealPath: '/out/a.wav',
        musicAdded: destination === 'appleMusic',
        musicOp: destination === 'appleMusic' ? 'added' : undefined,
        superseded: [],
        batch: tally,
      },
    })
  }

  // The pill after a batch names the format the batch wrote (MP3 sources kept as MP3), so the
  // ••• menu must not mark the AIFF the setting says instead.
  it('marks in the done menu the one format the batch wrote, as the pill names it', () => {
    render(
      cloneElement(batchFooter({ ok: 2 }), {
        format: 'aiff',
        batchFormats: ['mp3'],
      }),
    )
    fireEvent.click(screen.getByTestId('done-more'))
    expect(screen.getByTestId('process-format-mp3')).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('process-format-aiff')).toHaveAttribute('aria-checked', 'false')
  })

  it('the batch line counts verified and mismatched', () => {
    render(batchFooter({ ok: 38, mismatch: 2 }))
    expect(screen.getByTestId('export-success')).toHaveTextContent(
      /^✓ 38 comprobadas · 2 no cuadran$/,
    )
    expect(screen.getByTestId('verify-batch-mismatch')).toHaveAttribute('data-tone', 'warn')
  })

  it('all verified shows only the verified count', () => {
    render(batchFooter({ ok: 40 }))
    expect(screen.getByTestId('export-success')).toHaveTextContent(/^✓ 40 comprobadas$/)
    expect(screen.queryByTestId('verify-batch-mismatch')).toBeNull()
  })

  it('a single verified track agrees in number', () => {
    render(batchFooter({ ok: 1, mismatch: 1 }))
    expect(screen.getByTestId('export-success')).toHaveTextContent(/^✓ 1 comprobada · 1 no cuadra$/)
  })

  it('a batch with pending tracks shows no check mark', () => {
    render(batchFooter({ ok: 36, pending: 2, pendingPlaces: ['rekordbox'] }))
    const line = screen.getByTestId('export-success')
    expect(line).toHaveTextContent(/^36 comprobadas · 2 al cerrar rekordbox$/)
    expect(line.textContent).not.toContain('✓')
    expect(screen.getByTestId('verify-pending-icon')).toBeInTheDocument()
  })

  // The batch says what waits the way the single line does, in English as in Spanish.
  it('the English batch line names the pending tracks the way the single line does', async () => {
    await i18n.changeLanguage('en')
    render(batchFooter({ ok: 36, pending: 2, pendingPlaces: ['rekordbox'] }))
    expect(screen.getByTestId('export-success')).toHaveTextContent(
      /^36 checked · 2 in rekordbox once closed$/,
    )
  })

  it('names every program the pending tracks wait on', () => {
    render(batchFooter({ ok: 3, pending: 2, pendingPlaces: ['rekordbox', 'engine'] }))
    expect(screen.getByTestId('export-success')).toHaveTextContent(
      /^3 comprobadas · 2 al cerrar rekordbox y Engine DJ$/,
    )
  })

  it('the batch check mark appears once the pending ones are verified', () => {
    const { rerender } = render(batchFooter({ ok: 36, pending: 2, pendingPlaces: ['rekordbox'] }))
    rerender(batchFooter({ ok: 38 }))
    expect(screen.getByTestId('export-success')).toHaveTextContent(/^✓ 38 comprobadas$/)
    expect(screen.queryByTestId('verify-pending-icon')).toBeNull()
  })

  // The library re-read runs once after the whole batch, so for a moment every track is
  // still checking: the line says so the way a single track does, not "0 comprobadas".
  it('a batch still being checked says so, and counts the rest once some are back', () => {
    const { rerender } = render(batchFooter({ checking: 40 }))
    expect(screen.getByTestId('verify-checking')).toHaveTextContent(/^Comprobando…$/)
    expect(screen.queryByTestId('export-success')).toBeNull()
    rerender(batchFooter({ ok: 30, checking: 10 }))
    const line = screen.getByTestId('export-success')
    expect(line).toHaveTextContent(/^30 comprobadas · 10 comprobándose$/)
    expect(line.textContent).not.toContain('✓')
  })

  // Nothing re-read is nothing vouched for: the sent count stays, without the check mark.
  it('a batch never re-read counts what was sent without the check mark', () => {
    const { rerender } = render(batchFooter({ unverified: 9 }))
    expect(screen.getByTestId('export-success')).toHaveTextContent(/^9 pistas convertidas$/)
    rerender(batchFooter({ unverified: 9 }, 'appleMusic' as Destination))
    expect(screen.getByTestId('export-success')).toHaveTextContent(
      /^9 pistas añadidas a Apple Music$/,
    )
  })

  it('counts the tracks never re-read apart from the verified ones', () => {
    render(batchFooter({ ok: 10, unverified: 30 }))
    expect(screen.getByTestId('export-success')).toHaveTextContent(
      /^✓ 10 comprobadas · 30 sin comprobar$/,
    )
  })

  // Green vouches for a check that came back ok. What is still on its way or was never
  // re-read is told in the quiet tone, so the colour never claims more than the count.
  it('only the verified count reads in the success colour', () => {
    const { rerender } = render(
      batchFooter({ ok: 3, pending: 2, checking: 1, unverified: 4, pendingPlaces: ['rekordbox'] }),
    )
    expect(screen.getByTestId('export-success')).toHaveAttribute('data-tone', 'dim')
    expect(screen.getByTestId('verify-batch-verified')).toHaveAttribute('data-tone', 'good')
    expect(screen.getByTestId('verify-batch-verified')).toHaveTextContent(/^3 comprobadas$/)

    rerender(batchFooter({ unverified: 9 }))
    expect(screen.getByTestId('export-success')).toHaveAttribute('data-tone', 'dim')
  })

  it('a batch where nothing adds up has no check mark', () => {
    render(batchFooter({ mismatch: 2 }))
    expect(screen.getByTestId('export-success')).toHaveTextContent(/^2 no cuadran$/)
  })
})

describe('ConvertFooter up to date', () => {
  const idle = footer(false)

  it('hands focus to Update anyway when a finished track goes back to having nothing to write', () => {
    const quiet = { upToDate: true, willEditInPlace: true, tagsOnly: true, sameFormat: true }
    const { rerender } = render(cloneElement(footer(true), quiet))
    screen.getByTestId('done-more').focus()
    rerender(cloneElement(idle, quiet))
    expect(screen.getByTestId('convert-update-anyway')).toHaveFocus()
  })
})

describe('ConvertFooter one track shortcut hint', () => {
  it('shows the convert shortcut on hover, as a selection does', () => {
    render(cloneElement(footer(false), { processHint: '⌘⏎' }))
    expect(hoverTooltip(screen.getByTestId('process-btn'))).toMatch(/⌘⏎$/)
  })
})

describe('ConvertFooter selection split button', () => {
  function plan(over: Record<string, unknown> = {}): React.JSX.Element {
    return cloneElement(footer(false), {
      isMulti: true,
      selectedCount: 2,
      readyCount: 2,
      status: { ...status(false), superseded: [] },
      onConvertSelection: vi.fn(),
      ...over,
    })
  }
  const openMenu = (): void => {
    fireEvent.click(screen.getByTestId('process-format-toggle'))
  }

  // One track and a selection drew two different footers for one job: a button with its
  // menu for one, a row of pills, a loose destination and a switch for several.
  it('converts a selection from the same split button as one track, the format on its dropdown', () => {
    render(plan({ batchFormats: ['aiff'] }))
    expect(screen.getByTestId('process-btn')).toHaveTextContent(
      new RegExp(`^${i18n.t('editor.convertTracks', { count: 2 })}$`),
    )
    expect(screen.getByTestId('process-format-current')).toHaveTextContent('AIFF')
    openMenu()
    expect(screen.getByTestId('process-format-aiff')).toHaveAttribute('role', 'menuitemradio')
    expect(screen.getByTestId('process-format-aiff')).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('process-destination-beside')).toBeInTheDocument()
    expect(screen.queryByTestId('batch-destination-toggle')).toBeNull()
  })

  // Two MP3s with an AIFF setting write MP3 (kept sources), as a single track already shows:
  // the dropdown must not promise AIFF next to an "Update" that rewrites MP3 tags.
  it('shows on the dropdown and marks in the menu the one format the plan writes', () => {
    render(plan({ format: 'aiff', batchFormats: ['mp3'] }))
    expect(screen.getByTestId('process-format-current')).toHaveTextContent('MP3')
    openMenu()
    expect(screen.getByTestId('process-format-mp3')).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('process-format-aiff')).toHaveAttribute('aria-checked', 'false')
  })

  it('shows and marks the picked format when the plan writes exactly that', () => {
    render(plan({ format: 'aiff', batchFormats: ['aiff'] }))
    expect(screen.getByTestId('process-format-current')).toHaveTextContent('AIFF')
    openMenu()
    expect(screen.getByTestId('process-format-aiff')).toHaveAttribute('aria-checked', 'true')
  })

  it('shows and marks the one real format a "Same as source" pick resolves to', () => {
    render(plan({ format: 'source', batchFormats: ['mp3'] }))
    expect(screen.getByTestId('process-format-current')).toHaveTextContent('MP3')
    openMenu()
    expect(screen.getByTestId('process-format-mp3')).toHaveAttribute('aria-checked', 'true')
  })

  // Library tracks of two formats each stay in their own: the dropdown read the AIFF setting
  // and the DJ believed the WAV had been converted.
  it('shows "Same as source" when every track of the selection keeps its own format', () => {
    render(plan({ format: 'aiff', batchFormats: ['wav', 'aiff'], batchKeepsFormats: true }))
    expect(screen.getByTestId('process-format-current')).toHaveTextContent(
      i18n.t('editor.formatSourceShort'),
    )
  })

  it('keeps showing the picked format when the plan writes several', () => {
    render(plan({ format: 'aiff', batchFormats: ['aiff', 'mp3'] }))
    expect(screen.getByTestId('process-format-current')).toHaveTextContent('AIFF')
  })

  it('says on its face how many tracks it converts and to a screen reader out of how many', () => {
    render(plan({ batchFormats: ['aiff'], selectedCount: 3 }))
    expect(screen.getByTestId('process-btn')).toHaveTextContent(
      new RegExp(`^${i18n.t('editor.convertTracks', { count: 2 })}$`),
    )
    expect(screen.getByTestId('process-btn')).toHaveAccessibleName(
      i18n.t('header.convertSomeSelected', { ready: 2, total: 3 }),
    )
  })

  // Replace in library over a selection of library tracks says Replace, as one track's button
  // does, and its note names every format the run removes.
  it('says Replace for a selection of library tracks under Replace in library, out of how many too', () => {
    render(
      plan({
        batchFormats: ['mp3'],
        selectedCount: 3,
        library: true,
        destination: 'library',
        destinations: ['beside', 'folder', 'library'],
        replacedSources: ['/m/a.aiff', '/m/b.wav', '/m/c.aiff'],
      }),
    )
    expect(screen.getByTestId('process-btn')).toHaveTextContent(
      new RegExp(`^${i18n.t('editor.replaceTracks', { count: 2 })}$`),
    )
    expect(screen.getByTestId('process-btn')).toHaveAccessibleName(
      i18n.t('header.replaceSomeSelected', { ready: 2, total: 3 }),
    )
    openMenu()
    expect(screen.getByTestId('process-destination-library-note')).toHaveTextContent(
      /^Removes the AIFF and WAV files$/,
    )
  })

  // Kept MP3s or "Same as source" over a mix write more than one format: the dropdown still
  // shows the pick, so the button says on hover what the run really writes.
  it('says on hover which formats a selection writes when it writes more than one', () => {
    render(plan({ batchFormats: ['aiff', 'mp3'] }))
    expect(screen.getByTestId('process-format-current')).toHaveTextContent('AIFF')
    expect(hoverTooltip(screen.getByTestId('process-btn'))).toBe(
      `${i18n.t('editor.convertTracks', { count: 2 })} · AIFF · MP3`,
    )
  })

  it('says how many it updates when the batch only rewrites tags', () => {
    render(plan({ batchFormats: ['flac'], batchUpdates: true, selectedCount: 3, readyCount: 3 }))
    expect(screen.getByTestId('process-btn')).toHaveTextContent(
      new RegExp(`^${i18n.t('editor.updateTracks', { count: 3 })}$`),
    )
  })

  // Too narrow for the count, the button named another action: an update that rewrites the
  // files where they are read as a conversion that would leave new ones.
  it('keeps the verb of what it will do when the count does not fit', () => {
    const fire = stubTextMeasure(60)
    render(plan({ batchFormats: ['flac'], batchUpdates: true, selectedCount: 3, readyCount: 3 }))
    fire()
    const button = screen.getByTestId('process-btn')
    expect(button).toHaveTextContent(new RegExp(`^${i18n.t('editor.update')}$`))
    expect(button).toHaveAccessibleName(i18n.t('editor.updateTracks', { count: 3 }))
    vi.unstubAllGlobals()
  })

  // One track rewritten where it is in its own format says Update, a filter or not; a selection
  // doing the same said Convert.
  it('says it updates a selection rewritten where it is, with a filter too', () => {
    render(plan({ batchFormats: ['flac'], batchUpdates: true, selectedCount: 3, readyCount: 3 }))
    expect(screen.getByTestId('process-btn')).toHaveTextContent(
      new RegExp(`^${i18n.t('editor.updateTracks', { count: 3 })}$`),
    )
  })

  it('says on its face how many it updates and to a screen reader out of how many when a tags-only batch leaves some out', () => {
    render(plan({ batchUpdates: true, selectedCount: 3 }))
    expect(screen.getByTestId('process-btn')).toHaveTextContent(
      new RegExp(`^${i18n.t('editor.updateTracks', { count: 2 })}$`),
    )
    expect(screen.getByTestId('process-btn')).toHaveAccessibleName(
      i18n.t('header.updateSomeSelected', { ready: 2, total: 3 }),
    )
  })

  it('converts the selection, not the open track, from the button', () => {
    const onConvertSelection = vi.fn()
    const onProcess = vi.fn()
    render(plan({ onConvertSelection, onProcess }))
    fireEvent.click(screen.getByTestId('process-btn'))
    expect(onConvertSelection).toHaveBeenCalledOnce()
    expect(onProcess).not.toHaveBeenCalled()
  })

  it('picks the format and the destination from the menu', () => {
    const onSelectFormat = vi.fn()
    const onSelectDestination = vi.fn()
    render(
      plan({
        destinations: ['beside', 'overwrite'] as Destination[],
        onSelectFormat,
        onSelectDestination,
      }),
    )
    openMenu()
    fireEvent.click(screen.getByTestId('process-format-mp3'))
    expect(onSelectFormat).toHaveBeenCalledWith('mp3')
    openMenu()
    fireEvent.click(screen.getByTestId('process-destination-overwrite'))
    expect(onSelectDestination).toHaveBeenCalledWith('overwrite')
  })

  it('offers Same as source only when the editor says the selection has a use for it', () => {
    const { rerender } = render(plan({ offerSource: false }))
    openMenu()
    expect(screen.queryByTestId('process-format-source')).toBeNull()
    rerender(plan({ offerSource: true }))
    expect(screen.getByTestId('process-format-source')).toBeInTheDocument()
  })

  // The setting lived only in Settings, across the app from the button that starts the
  // batch; it now sits last in the button's own menu, marked while it is on.
  it('switches clearing the list after a batch from the menu, marked while it is on', () => {
    const onToggleClearAfterBatch = vi.fn()
    const { rerender } = render(plan({ clearAfterBatch: false, onToggleClearAfterBatch }))
    openMenu()
    const item = (): HTMLElement => screen.getByTestId('process-clear-after')
    expect(item()).toHaveAttribute('role', 'menuitemcheckbox')
    expect(item()).toHaveAttribute('aria-checked', 'false')
    expect(item()).toHaveTextContent(i18n.t('settings.clearListAfterConvert'))
    fireEvent.click(item())
    expect(onToggleClearAfterBatch).toHaveBeenCalledOnce()
    rerender(plan({ clearAfterBatch: true, onToggleClearAfterBatch }))
    expect(item()).toHaveAttribute('aria-checked', 'true')
  })

  // The setting only acts on the working list, so a library tab must not offer an option
  // that would do nothing there, and one track never offers it.
  it('offers no clearing where it does not apply', () => {
    render(plan())
    openMenu()
    expect(screen.queryByTestId('process-clear-after')).toBeNull()
    cleanup()
    render(cloneElement(footer(false), { onToggleClearAfterBatch: vi.fn() }))
    openMenu()
    expect(screen.queryByTestId('process-clear-after')).toBeNull()
  })

  it('shows the convert-all shortcut on hover, as the toolbar button did', () => {
    render(plan({ convertHint: '⌘⇧⏎' }))
    expect(hoverTooltip(screen.getByTestId('process-btn'))).toBe(
      `${i18n.t('editor.convertTracks', { count: 2 })}⌘⇧⏎`,
    )
  })

  // With nothing ready the button wore a greyed "Convert 0 of 2" that did nothing; one
  // track in the same spot names what is missing and takes the DJ to it.
  it('names what one track is missing when nothing is ready, and a press goes to the field', () => {
    const onBlockedPress = vi.fn()
    const onConvertSelection = vi.fn()
    render(
      plan({
        readyCount: 0,
        incompleteSummary: 'Falta Artista',
        leftOut: '2 fuera',
        onBlockedPress,
        onConvertSelection,
      }),
    )
    expect(screen.getByTestId('process-btn')).toHaveAccessibleName(/^Falta Artista · /)
    expect(screen.getByTestId('process-btn')).not.toHaveTextContent('Falta Artista')
    expect(screen.getByTestId('batch-plan-blocked')).toHaveTextContent('2 fuera')
    fireEvent.click(screen.getByTestId('process-btn'))
    expect(onBlockedPress).toHaveBeenCalledOnce()
    expect(onConvertSelection).not.toHaveBeenCalled()
  })

  // The count keeps to one line and says itself whole on hover. The mixed selection's reason
  // ends in what to do about it, and cut to one line that was the part that went.
  it('cuts the count of the tracks left out, never an explanation', () => {
    const { rerender } = render(plan({ leftOut: '2 fuera' }))
    expect(screen.getByText('2 fuera')).toHaveAttribute('title', '2 fuera')
    rerender(plan({ leftOut: 'Mixed. Separate them to convert.', leftOutWraps: true }))
    expect(screen.getByText('Mixed. Separate them to convert.')).not.toHaveAttribute('title')
  })

  // A format or destination can be what leaves every track out ("Same as source" over
  // files with no format of their own): the menu that undoes it must stay reachable.
  it('keeps the menu reachable while nothing is ready', () => {
    render(plan({ readyCount: 0 }))
    expect(screen.getByTestId('process-format-toggle')).toBeEnabled()
  })

  it('carries no summary sentence', () => {
    render(plan())
    expect(screen.queryByTestId('batch-plan')).toBeNull()
  })
})

describe('ConvertFooter running batch', () => {
  const run = { done: 3, total: 12 }

  it.each([
    ['one track', footer(false)],
    ['one finished track', footer(true)],
    [
      'a selection',
      cloneElement(footer(false), {
        isMulti: true,
        selectedCount: 3,
        readyCount: 3,
        status: { ...status(false), superseded: [] },
      }),
    ],
  ])('shows the batch progress and its cancel in place of convert over %s', (_, base) => {
    const onCancelBatch = vi.fn()
    const onProcess = vi.fn()
    render(cloneElement(base, { batchRun: run, onCancelBatch, onProcess }))
    expect(screen.getByTestId('batch-run-progress')).toHaveTextContent(
      i18n.t('header.convertingCount', run),
    )
    expect(screen.queryByTestId('process-btn')).toBeNull()
    expect(screen.queryByTestId('done-more')).toBeNull()
    const cancel = screen.getByTestId('batch-run-cancel')
    expect(cancel).toHaveTextContent(i18n.t('common.cancel'))
    expect(cancel).toHaveAccessibleName(i18n.t('header.cancelConvert'))
    fireEvent.click(cancel)
    expect(onCancelBatch).toHaveBeenCalledOnce()
    expect(onProcess).not.toHaveBeenCalled()
  })

  it('carries the count and a fill at the share done inside the cancel button, as one track does, so no line of text sits above it', () => {
    render(cloneElement(footer(false), { batchRun: run, onCancelBatch: vi.fn() }))
    const cancel = screen.getByTestId('batch-run-cancel')
    expect(cancel).toContainElement(screen.getByTestId('batch-run-progress'))
    expect(within(cancel).getByTestId('batch-run-fill')).toHaveStyle({ transform: 'scaleX(0.25)' })
  })

  it('jumps to each share of the batch where less motion is asked for', () => {
    render(cloneElement(footer(false), { batchRun: run, onCancelBatch: vi.fn() }))
    expect(screen.getByTestId('batch-run-fill')).toHaveClass('motion-reduce:transition-none')
  })

  it('still says how far the batch has come to a screen reader, once the count lives inside the button', () => {
    render(cloneElement(footer(false), { batchRun: run, onCancelBatch: vi.fn() }))
    expect(screen.getByTestId('batch-run-cancel')).toHaveAccessibleDescription(
      i18n.t('header.convertingCount', run),
    )
  })
})

// A batch that only rewrote tags in place read "Converting… 1/2" under a button that had said
// Update, and the DJ believed the files had been converted.
describe('ConvertFooter batch verb', () => {
  const run = { done: 1, total: 2 }
  const selection = cloneElement(footer(false), {
    isMulti: true,
    selectedCount: 2,
    readyCount: 2,
    status: { ...status(false), superseded: [] },
    onConvertSelection: vi.fn(),
    onCancelBatch: vi.fn(),
  })

  // App fixes the verb when the batch starts, so the footer shows that one, not what the
  // selection would do now that tracks have left the plan.
  it('says it updates while running a batch App started as an update', () => {
    render(cloneElement(selection, { batchRun: run, batchUpdating: true, batchUpdates: false }))
    expect(screen.getByTestId('batch-run-progress')).toHaveTextContent(
      i18n.t('header.updatingCount', run),
    )
  })

  it('says it converts while running a batch the button called Convert', () => {
    const { rerender } = render(selection)
    rerender(cloneElement(selection, { batchRun: run }))
    expect(screen.getByTestId('batch-run-progress')).toHaveTextContent(
      i18n.t('header.convertingCount', run),
    )
  })
})

describe('ConvertFooter focus across a batch', () => {
  const run = { done: 0, total: 3 }
  const selection = cloneElement(footer(false), {
    isMulti: true,
    selectedCount: 3,
    readyCount: 3,
    status: { ...status(false), superseded: [] },
    onConvertSelection: vi.fn(),
    onCancelBatch: vi.fn(),
  })

  it('moves focus from Convert to Cancel when the batch starts, and back when it ends', () => {
    const { rerender } = render(selection)
    screen.getByTestId('process-btn').focus()
    rerender(cloneElement(selection, { batchRun: run }))
    expect(document.activeElement).toBe(screen.getByTestId('batch-run-cancel'))
    rerender(cloneElement(selection, { batchRun: null }))
    expect(document.activeElement).toBe(screen.getByTestId('process-btn'))
  })

  it('hands focus back to the track convert button when a batch ends over one track', () => {
    const single = cloneElement(footer(false), { onCancelBatch: vi.fn() })
    const { rerender } = render(cloneElement(single, { batchRun: run }))
    screen.getByTestId('batch-run-cancel').focus()
    rerender(cloneElement(single, { batchRun: null }))
    expect(document.activeElement).toBe(screen.getByTestId('process-btn'))
  })

  it('leaves focus where it is when it was outside the footer as the batch starts', () => {
    const { rerender } = render(selection)
    expect(document.activeElement).toBe(document.body)
    rerender(cloneElement(selection, { batchRun: run }))
    expect(document.activeElement).toBe(document.body)
  })
})

describe('ConvertFooter notes of the last conversion', () => {
  const held: TrackOutcome = {
    key: 'originalHeld',
    tone: 'warn',
    params: { programs: 'rekordbox' },
  }
  const clicks: TrackOutcome = { key: 'declicked', tone: 'neutral', params: { count: 12 } }
  const fileOk: PlaceCheck = {
    place: 'file',
    state: 'ok',
    detail: { key: 'fileIdentical', params: { format: 'WAV' } },
  }
  const waiting: PlaceCheck = {
    place: 'rekordbox',
    state: 'pending',
    detail: { key: 'pending', params: { program: 'rekordbox' } },
  }
  const wrong: PlaceCheck = {
    place: 'rekordbox',
    state: 'mismatch',
    detail: { key: 'rekordboxMissing' },
  }
  const done = (
    outcomes: TrackOutcome[] | undefined,
    checks: PlaceCheck[] = [],
    over: Partial<React.ComponentProps<typeof ConvertFooter>> = {},
  ): React.JSX.Element =>
    cloneElement(footer(true), {
      item: {
        id: 't1',
        status: 'done',
        inputPath: '/a.wav',
        meta: {},
        outcomes,
        ...(checks.length > 0 && {
          verification: { status: verificationStatus(checks), checks },
        }),
      } as TrackItem,
      ...over,
    })

  // A second line would push the editor up as the conversion ends.
  it('says the one that matters most in the line of the result, which stays one', () => {
    render(done(undefined, [fileOk]))
    const without = screen.getByTestId('footer-state').childElementCount
    cleanup()
    render(done([clicks, held], [fileOk]))
    expect(screen.getByTestId('export-note')).toHaveTextContent(
      /^The original is still in its folder$/,
    )
    expect(screen.queryByTestId('export-success')).toBeNull()
    expect(screen.getByTestId('footer-state').childElementCount).toBe(without)
  })

  // What was done and why is one press away, for all of them, beside what was checked.
  it('lists every note with its reason in the popover, before the places checked', () => {
    render(done([clicks, held], [fileOk]))
    fireEvent.click(screen.getByTestId('verify-shield'))
    const popover = within(screen.getByTestId('verify-popover'))
    expect(popover.getAllByTestId('outcome-line').map((l) => l.textContent)).toEqual([
      'The original is still in its folderStill in use in rekordbox',
      'Clicks repaired12 samples rebuilt',
    ])
    expect(popover.getAllByTestId('verify-line')).toHaveLength(1)
  })

  // Music was the only thing written, or the check was never run: the notes are all there is.
  it('an unverified track with notes still opens the popover', () => {
    render(done([clicks]))
    expect(screen.getByTestId('export-note')).toHaveTextContent('Clicks repaired')
    fireEvent.click(screen.getByTestId('verify-shield'))
    expect(screen.getByTestId('verify-popover')).toHaveAccessibleName('What happened')
    expect(screen.getAllByTestId('outcome-line')).toHaveLength(1)
    cleanup()
    render(done(undefined))
    expect(screen.queryByTestId('verify-shield')).toBeNull()
  })

  it('marks the shield when a note asks to be looked at, and not for a neutral one', () => {
    render(done([held], [fileOk]))
    expect(screen.getByTestId('verify-shield')).toHaveAttribute('data-icon', 'alert')
    cleanup()
    render(done([clicks], [fileOk]))
    expect(screen.getByTestId('verify-shield')).toHaveAttribute('data-icon', 'check')
  })

  // What did not add up is worse than a warning, and a program still to be closed is something
  // for the DJ to do, which repaired clicks are not.
  it('gives the line to a failed check over a warning, and to a waiting program over a neutral note', () => {
    render(done([held], [fileOk, wrong]))
    expect(screen.getByTestId('verify-mismatch')).toBeInTheDocument()
    expect(screen.queryByTestId('export-note')).toBeNull()
    cleanup()
    render(done([clicks], [fileOk, waiting]))
    expect(screen.getByTestId('export-success')).toHaveTextContent('rekordbox')
    cleanup()
    render(done([held], [fileOk, waiting]))
    expect(screen.getByTestId('export-note')).toBeInTheDocument()
  })

  const MANY = {
    isMulti: true,
    selectedCount: 2,
    status: {
      ...status(true),
      superseded: [],
      batch: { ok: 0, mismatch: 0, pending: 0, checking: 0, unverified: 2, pendingPlaces: [] },
    },
  }

  // The rows and the filter are for that; a line about one of forty would be read as all forty.
  it('a selection does not detail notes', () => {
    render(done([held], [], MANY))
    expect(screen.queryByTestId('export-note')).toBeNull()
    expect(screen.queryByTestId('verify-shield')).toBeNull()
    cleanup()
    render(done([{ key: 'libraryCopyFailed', tone: 'bad', detail: 'denied' }], [], MANY))
    expect(screen.queryByTestId('report-error')).toBeNull()
  })

  // The copy of a library failed, not the row, whose own state and Convert button are back.
  it('tells a failure in the row of its own the footer has for errors', () => {
    render(
      cloneElement(footer(false), {
        item: {
          id: 't1',
          status: 'idle',
          inputPath: '/a.wav',
          meta: {},
          outcomes: [{ key: 'libraryCopyFailed', tone: 'bad', detail: 'Music is not running' }],
        } as TrackItem,
      }),
    )
    expect(screen.getByTestId('footer-error')).toHaveTextContent(
      'The copy in your library was not updated · Music is not running',
    )
    expect(screen.getByTestId('process-btn')).toBeInTheDocument()
  })

  // Without it a report says only what the DJ could already read, and the cause is lost.
  it('reports the technical detail of a library copy that failed', () => {
    const technical = "EACCES: permission denied, rename '/r/Song.aif'"
    const opened = vi.fn()
    const stop = onFeedbackRequested(opened)
    onTestFinished(stop)
    render(
      cloneElement(footer(false), {
        item: {
          id: 't1',
          status: 'idle',
          inputPath: '/a.wav',
          meta: {},
          outcomes: [{ key: 'libraryCopyFailed', tone: 'bad', detail: 'No permission', technical }],
        } as TrackItem,
      }),
    )
    expect(screen.getByTestId('footer-error')).not.toHaveTextContent('EACCES')
    fireEvent.click(screen.getByTestId('report-error'))
    expect(opened.mock.calls[0][0]).toBe(technical)
  })

  // The note stands when a conversion does not start, whose own reason is why it did not.
  it('gives the error of the row beside the failure of its library copy', () => {
    render(
      cloneElement(footer(false), {
        item: {
          id: 't1',
          status: 'error',
          error: 'Title is missing',
          inputPath: '/a.wav',
          meta: {},
          outcomes: [{ key: 'libraryCopyFailed', tone: 'bad', detail: 'No permission' }],
        } as TrackItem,
      }),
    )
    const error = screen.getByTestId('footer-error')
    expect(error).toHaveTextContent('Title is missing')
    expect(error).toHaveTextContent('No permission')
  })
})
