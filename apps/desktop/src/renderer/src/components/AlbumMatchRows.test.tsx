// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import type { Release, TrackMetadata } from '../../../shared/types'
import { readLabelPage } from '../lib/labelPage'
import { SettingsProvider } from '../lib/settingsContext'
import { hoverTooltip } from '../test/tooltip'
import type { TrackItem } from '../types'
import { AlbumMatchRows } from './AlbumMatchRows'

const tierOverride = vi.hoisted(() => ({ tier: undefined as 'high' | 'review' | undefined }))
vi.mock('../lib/release', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/release')>()
  return {
    ...actual,
    confidenceTier: (c: number) => tierOverride.tier ?? actual.confidenceTier(c),
  }
})
afterEach(() => {
  tierOverride.tier = undefined
})

afterEach(cleanup)

beforeEach(() => {
  ;(window as unknown as { api: unknown }).api = { recordStat: vi.fn() }
})

const emptyMeta: TrackMetadata = {
  title: '',
  artist: '',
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

function track(id: string, title: string, durationSec: number): TrackItem {
  return {
    id,
    inputPath: `/music/${id}.flac`,
    fileName: `${id}.flac`,
    listLabel: title,
    query: '',
    status: 'idle',
    duration: durationSec,
    meta: { ...emptyMeta, title },
  }
}

const release: Release = {
  provider: 'discogs',
  id: 5,
  title: 'Hard House Nation',
  artists: [{ name: 'Various' }],
  year: 2000,
  tracklist: [
    { position: 'A1', title: 'Radio Edit', duration: '3:00' },
    { position: 'A2', title: 'Extended Mix', duration: '6:00' },
  ],
}

function renderRows(files: TrackItem[], onApply = vi.fn()) {
  render(<AlbumMatchRows files={files} release={release} onApply={onApply} />)
  return { onApply }
}

// The picker is the app's themed Select (a button + popover, not a native <select>): open
// it, then click the option whose value indexes the tracklist.
function pickTrack(id: string, optionValue: string): void {
  fireEvent.click(screen.getByTestId(`match-select-${id}`))
  fireEvent.click(screen.getByTestId(`match-select-${id}-option-${optionValue}`))
}

describe('AlbumMatchRows', () => {
  it('auto-assigns each file to the tracklist entry nearest in duration', async () => {
    renderRows([track('short', 'radio edit', 181), track('long', 'extended mix', 359)])
    await waitFor(() =>
      expect(screen.getByTestId('match-select-short')).toHaveTextContent('Radio Edit'),
    )
    expect(screen.getByTestId('match-select-long')).toHaveTextContent('Extended Mix')
  })

  // Shift-clicking one more track into the selection re-ran the matching for every file
  // and threw away the rows the user had just corrected by hand.
  it('keeps the rows corrected by hand when the selection grows', async () => {
    const short = track('short', 'radio edit', 181)
    const long = track('long', 'extended mix', 359)
    const { rerender } = render(
      <AlbumMatchRows files={[short]} release={release} onApply={vi.fn()} />,
    )
    await waitFor(() =>
      expect(screen.getByTestId('match-select-short')).toHaveTextContent('Radio Edit'),
    )
    pickTrack('short', '1')
    expect(screen.getByTestId('match-select-short')).toHaveTextContent('Extended Mix')
    rerender(<AlbumMatchRows files={[short, long]} release={release} onApply={vi.fn()} />)
    await screen.findByTestId('match-select-long')
    expect(screen.getByTestId('match-select-short')).toHaveTextContent('Extended Mix')
  })

  // The confidence tick is the only signal a row was auto-suggested; as a bare icon it
  // was invisible to a screen reader, so it carries an explicit name.
  it('announces the suggested-match badge to screen readers', async () => {
    renderRows([track('short', 'radio edit', 181)])
    expect(await screen.findByTestId('match-confidence-short')).toHaveAccessibleName()
  })

  // A check reads as "already applied", but nothing is until the button is pressed; the
  // sparkle is the same mark the result column uses for its suggestions.
  it('marks a suggestion with a sparkle, not a check, and says which tier it is', async () => {
    tierOverride.tier = 'high'
    renderRows([track('short', 'radio edit', 181)])
    const badge = await screen.findByTestId('match-confidence-short')
    expect(badge).toHaveAttribute('data-confidence', 'high')
    expect(within(badge).getByTestId('match-sparkle-short')).toBeInTheDocument()
  })

  // Both tiers were named "Suggested match", with only green versus amber to tell a
  // confident pick from one worth checking; the name has to carry the difference.
  it('names a confident match and one to confirm differently', async () => {
    tierOverride.tier = 'high'
    renderRows([track('short', 'radio edit', 181)])
    expect(await screen.findByTestId('match-confidence-short')).toHaveAccessibleName(
      'Suggested match',
    )
    cleanup()
    tierOverride.tier = 'review'
    renderRows([track('short', 'radio edit', 181)])
    expect(await screen.findByTestId('match-confidence-short')).toHaveAccessibleName(
      'Match to confirm',
    )
  })

  // The button's flip to "Applied" is only seen: focus stays on it and a screen reader
  // doesn't re-read a label that changed under it, so the apply sounded like nothing.
  // A status region, mounted empty before the click so it is listened to, says it.
  it('announces the apply through a status region', async () => {
    renderRows([track('short', 'radio edit', 181)])
    await screen.findAllByTestId('match-row')
    const status = screen.getByTestId('match-status')
    expect(status).toHaveAttribute('role', 'status')
    expect(status).toBeEmptyDOMElement()
    fireEvent.click(screen.getByTestId('match-apply'))
    expect(status).toHaveTextContent('Applied')
  })

  // Remixes of one track share a long prefix, so cut to the column they look identical
  // exactly when each file has to be told apart to pick its track.
  it('shows each file full name on hover', async () => {
    renderRows([track('a', 'Track Name (Some Remixer Extended Vocal Mix)', 181)])
    await screen.findAllByTestId('match-row')
    expect(hoverTooltip(screen.getByText('Track Name (Some Remixer Extended Vocal Mix)'))).toBe(
      'Track Name (Some Remixer Extended Vocal Mix)',
    )
  })

  // Matching a whole album is the fastest way to write a genre on many files, so the
  // genres the DJ listed as unwanted have to stay out here as they do in the editor.
  it('leaves out the genres the DJ ignores on every file', async () => {
    const onApply = vi.fn()
    render(
      <SettingsProvider settings={{ ignoredGenres: ['electronic'] }}>
        <AlbumMatchRows
          files={[track('short', 'radio edit', 181)]}
          release={{ ...release, genres: ['Electronic'], styles: ['Hard House'] }}
          onApply={onApply}
        />
      </SettingsProvider>,
    )
    await screen.findAllByTestId('match-row')
    fireEvent.click(screen.getByTestId('match-apply'))
    const patches = onApply.mock.calls[0][0] as { id: string; patch: { meta: TrackMetadata } }[]
    expect(patches[0].patch.meta.genre).toBe('Hard House')
  })

  it('applies the matched track title to each file when confirmed', async () => {
    const { onApply } = renderRows([
      track('short', 'radio edit', 181),
      track('long', 'extended mix', 359),
    ])
    await screen.findAllByTestId('match-row')
    fireEvent.click(screen.getByTestId('match-apply'))
    const patches = onApply.mock.calls[0][0] as { id: string; patch: { meta: TrackMetadata } }[]
    expect(patches.find((p) => p.id === 'short')?.patch.meta.title).toBe('Radio Edit')
    expect(patches.find((p) => p.id === 'long')?.patch.meta.title).toBe('Extended Mix')
  })

  // The album path applies to many files at once, so a wrong release applied to them
  // earlier must lose its label here just as it does in the single-track editor.
  it('takes back the label the previously applied release wrote', async () => {
    const file = {
      ...track('short', 'radio edit', 181),
      appliedRelease: { before: { publisher: '' }, wrote: { publisher: 'Wrong Records' } },
    }
    file.meta = { ...file.meta, publisher: 'Wrong Records' }
    const { onApply } = renderRows([file])
    await screen.findAllByTestId('match-row')
    fireEvent.click(screen.getByTestId('match-apply'))
    expect(onApply.mock.calls[0][0][0].patch.meta.publisher).toBe('')
  })

  // The editor reads the release against the focused file's artist only. On a label EP with
  // two acts the other act's file would get "Other Act - Tune" as its title, so every file is
  // read against its own artist before it is assigned and written.
  it('reads a two-act label EP against each file own artist', async () => {
    const page: Release = {
      provider: 'bandcamp',
      id: 9,
      title: 'Label Traxx EP',
      artists: [{ name: 'Label Traxx' }],
      tracklist: [
        { position: '1', title: 'Da Crew - Song', duration: '3:00' },
        { position: '2', title: 'Other Act - Tune', duration: '6:00' },
      ],
    }
    const crew = track('crew', 'Song', 181)
    crew.meta = { ...crew.meta, artist: 'Da Crew' }
    const other = track('other', 'Tune', 359)
    other.meta = { ...other.meta, artist: 'Other Act' }
    const onApply = vi.fn()
    render(
      <AlbumMatchRows
        files={[crew, other]}
        release={readLabelPage(page, 'Da Crew')}
        onApply={onApply}
      />,
    )
    await screen.findAllByTestId('match-row')
    fireEvent.click(screen.getByTestId('match-apply'))
    const patches = onApply.mock.calls[0][0] as { id: string; patch: { meta: TrackMetadata } }[]
    const metaOf = (id: string) => patches.find((p) => p.id === id)?.patch.meta
    expect(metaOf('crew')).toMatchObject({ title: 'Song', artist: 'Da Crew' })
    expect(metaOf('other')).toMatchObject({ title: 'Tune', artist: 'Other Act' })
  })

  it('acknowledges the apply by flashing the button to "Applied"', async () => {
    renderRows([track('short', 'radio edit', 181)])
    await screen.findAllByTestId('match-row')
    const button = screen.getByTestId('match-apply')
    expect(button).toHaveTextContent('Apply to 1')
    fireEvent.click(button)
    expect(button).toHaveTextContent('Applied')
  })

  // Bug report: after applying once you can't apply again without reloading. Re-applying —
  // and re-applying after correcting an assignment — must keep firing.
  it('can apply again, including after changing a track, without reloading', async () => {
    const { onApply } = renderRows([track('short', 'radio edit', 181)])
    await screen.findAllByTestId('match-row')
    fireEvent.click(screen.getByTestId('match-apply'))
    expect(onApply).toHaveBeenCalledTimes(1)
    // Change the assignment, then apply again.
    pickTrack('short', '1')
    fireEvent.click(screen.getByTestId('match-apply'))
    expect(onApply).toHaveBeenCalledTimes(2)
    expect(onApply.mock.calls[1][0][0].patch.meta.title).toBe('Extended Mix')
  })

  // The file's title must be cleaned (feat./bracket noise stripped) before scoring, the
  // same as the single-track tick and the editor browser. Here the two cuts share a
  // duration, so the title is the only thing that can tell them apart: an uncleaned
  // "Sunrise (feat. Moonlight Drive)" matches the decoy "Moonlight Drive" better than the
  // real "Sunrise" and lands on the wrong track. Cleaning collapses it back to "Sunrise".
  it('cleans feat./bracket noise off the title before matching', async () => {
    const sameDuration: Release = {
      provider: 'discogs',
      id: 9,
      title: 'Night Cuts',
      artists: [{ name: 'Various' }],
      year: 2001,
      tracklist: [
        { position: 'A1', title: 'Sunrise', duration: '3:00' },
        { position: 'A2', title: 'Moonlight Drive', duration: '3:00' },
      ],
    }
    render(
      <AlbumMatchRows
        files={[track('noisy', 'Sunrise (feat. Moonlight Drive)', 181)]}
        release={sameDuration}
        onApply={vi.fn()}
      />,
    )
    await waitFor(() =>
      expect(screen.getByTestId('match-select-noisy')).toHaveTextContent('Sunrise'),
    )
  })

  it('reassigns only the chosen file, leaving the others put', async () => {
    // Duplicates are allowed, so pointing the short file at the extended mix must not
    // reshuffle the long file — a manual pick touches exactly one row.
    renderRows([track('short', 'radio edit', 181), track('long', 'extended mix', 359)])
    await waitFor(() =>
      expect(screen.getByTestId('match-select-short')).toHaveTextContent('Radio Edit'),
    )
    pickTrack('short', '1')
    expect(screen.getByTestId('match-select-short')).toHaveTextContent('Extended Mix')
    expect(screen.getByTestId('match-select-long')).toHaveTextContent('Extended Mix')
  })

  it('marks a file auto-paired with a track whose length is off so a different edit is not applied across the album unnoticed', async () => {
    renderRows([track('short', 'radio edit', 192)])
    await waitFor(() =>
      expect(screen.getByTestId('match-select-short')).toHaveTextContent('Radio Edit'),
    )
    expect(screen.getByTestId('match-length-mismatch-short')).toHaveAccessibleName(
      'Track length (3:00) differs from your file (3:12)',
    )
  })

  it('stays quiet on a file whose length agrees with its track so only real mismatches draw the eye', async () => {
    renderRows([track('short', 'radio edit', 181), track('long', 'extended mix', 359)])
    await waitFor(() =>
      expect(screen.getByTestId('match-select-short')).toHaveTextContent('Radio Edit'),
    )
    expect(screen.queryByTestId('match-length-mismatch-short')).toBeNull()
    expect(screen.queryByTestId('match-length-mismatch-long')).toBeNull()
  })

  it('follows a hand correction so the warning always describes the pairing about to be applied', async () => {
    renderRows([track('short', 'radio edit', 181)])
    await waitFor(() =>
      expect(screen.getByTestId('match-select-short')).toHaveTextContent('Radio Edit'),
    )
    expect(screen.queryByTestId('match-length-mismatch-short')).toBeNull()
    pickTrack('short', '1')
    expect(screen.getByTestId('match-length-mismatch-short')).toHaveAccessibleName(
      'Track length (6:00) differs from your file (3:01)',
    )
    pickTrack('short', '0')
    expect(screen.queryByTestId('match-length-mismatch-short')).toBeNull()
  })

  it('makes no length claim for an unassigned row or a file of unknown length', async () => {
    renderRows([
      track('short', 'radio edit', 181),
      { ...track('unknown', 'extended mix', 0), duration: undefined },
    ])
    await waitFor(() =>
      expect(screen.getByTestId('match-select-unknown')).toHaveTextContent('Extended Mix'),
    )
    pickTrack('short', '1')
    pickTrack('short', '')
    expect(screen.queryByTestId('match-length-mismatch-short')).toBeNull()
    expect(screen.queryByTestId('match-length-mismatch-unknown')).toBeNull()
  })
})
