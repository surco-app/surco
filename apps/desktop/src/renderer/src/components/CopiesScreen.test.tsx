// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibraryProgram } from '../../../shared/djProgram'
import type { LibraryCopy, ProgramCopies, RestoreResult, TrashEntry } from '../../../shared/types'
import i18n from '../i18n'
import es from '../i18n/locales/es.json'
import { ActionLineContext, createActionLineStore } from '../lib/actionLine'
import { OpenSettingsProvider } from '../lib/openSettingsContext'
import { installApi } from '../test/api'
import { hoverTooltip } from '../test/tooltip'
import { CopiesScreen, formatBytes, type MusicFilesProps } from './CopiesScreen'

const NOW = new Date(2026, 10, 20, 12, 0)

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  installApi()
})

const copy = (over: Partial<LibraryCopy> = {}): LibraryCopy => ({
  id: 'c1',
  collectionPath: '/lib/master.db',
  takenAt: new Date(2026, 9, 29, 21, 40).getTime(),
  reason: 'run',
  files: [],
  ...over,
})

const program = (name: LibraryProgram, over: Partial<ProgramCopies> = {}): ProgramCopies => ({
  program: name,
  collectionPath: `/lib/${name}`,
  copies: [],
  restore: null,
  pending: 0,
  halted: false,
  copyFailed: false,
  untouched: false,
  ...over,
})

const trashEntry: TrashEntry = {
  id: 't1',
  name: 'Around the World.mp3',
  originalPath: '/Music/Around the World.mp3',
  storedPath: '/ud/trash/items/t1-Around the World.mp3',
  bytes: 1024 * 1024,
  trashedAt: NOW.getTime(),
  reason: 'replaced',
}

function when(ms: number): string {
  return new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(
    ms,
  )
}

function clock(ms: number): string {
  return new Intl.DateTimeFormat(i18n.language, { timeStyle: 'short' }).format(ms)
}

function musicTrash() {
  return {
    entries: [trashEntry],
    retentionDays: 7,
    maxBytes: 10 * 1024 * 1024 * 1024,
    onRestore: vi.fn(async () => null),
    onRemove: vi.fn(async () => null),
    onEmpty: vi.fn(async () => null),
    onReveal: vi.fn(),
  }
}

function renderScreen(
  programs: ProgramCopies[],
  over: Partial<Parameters<typeof CopiesScreen>[0]> = {},
) {
  const props = {
    programs,
    trash: musicTrash(),
    onRestore: vi.fn<(p: LibraryProgram, id: string) => Promise<RestoreResult>>(async () => ({
      ok: true,
    })),
    onReveal: vi.fn(),
    ...over,
  }
  const { rerender } = render(<CopiesScreen {...props} />)
  return {
    ...props,
    rerender: (next: ProgramCopies[]) => rerender(<CopiesScreen {...props} programs={next} />),
  }
}

const latest = copy({ id: 'new' })
const older = copy({ id: 'old', takenAt: new Date(2026, 9, 28, 23, 12).getTime(), reason: 'cues' })

describe('CopiesScreen', () => {
  // An up-to-date program is the calm case: a green dot says it at a glance and the words
  // stay for a screen reader, so only a program that needs attention reads as a sentence.
  it("shows each program's state, last copy and how many are kept, leaving the limit of five to the footer", () => {
    renderScreen([
      program('rekordbox', { copies: [latest, older] }),
      program('traktor', { pending: 3, copies: [latest] }),
      program('engine'),
    ])
    const ids = screen
      .getAllByTestId(/^copies-section-/)
      .map((el) => el.getAttribute('data-testid'))
    expect(ids).toEqual([
      'copies-section-rekordbox',
      'copies-section-traktor',
      'copies-section-engine',
      'copies-section-music',
    ])
    expect(screen.getByTestId('copies-state-rekordbox')).toHaveTextContent(
      i18n.t('copies.state.ok'),
    )
    expect(
      within(screen.getByTestId('copies-state-rekordbox')).getByTestId('copies-state-ok-rekordbox'),
    ).toBeInTheDocument()
    expect(screen.queryByTestId('copies-state-ok-traktor')).not.toBeInTheDocument()
    expect(screen.getByTestId('copies-last-rekordbox')).toHaveTextContent(when(latest.takenAt))
    expect(screen.getByTestId('copies-kept-rekordbox')).toHaveTextContent(
      i18n.t('copies.savedCount', { count: 2 }),
    )
    expect(screen.getByTestId('copies-state-traktor')).toHaveTextContent(
      i18n.t('copies.state.pending', { count: 3, program: i18n.t('sources.traktor') }),
    )
    expect(screen.queryByTestId('copies-last-engine')).not.toBeInTheDocument()
  })

  // "Last backup: No backups yet" beside "Saved: 0" said the same thing twice; before its
  // first copy a program keeps its state and count and drops the date it does not have.
  it('lists VirtualDJ after the others, telling its database copies from its lists copies, and restores one', async () => {
    const tracks = copy({ id: 'tracks/a', reason: 'tracks' })
    const lists = copy({ id: 'lists/b', reason: 'lists', takenAt: older.takenAt })
    const { onRestore } = renderScreen([
      program('virtualdj', { copies: [tracks, lists] }),
      program('engine', { copies: [latest] }),
    ])
    expect(
      screen.getAllByTestId(/^copies-section-/).map((el) => el.getAttribute('data-testid')),
    ).toEqual(['copies-section-engine', 'copies-section-virtualdj', 'copies-section-music'])
    fireEvent.click(screen.getByTestId('copies-toggle-virtualdj'))
    expect(screen.getByTestId('copies-item-tracks/a')).toHaveTextContent(
      i18n.t('copies.reason.tracks'),
    )
    expect(screen.getByTestId('copies-item-lists/b')).toHaveTextContent(
      i18n.t('copies.reason.lists'),
    )
    const name = i18n.t('sources.virtualdj')
    fireEvent.click(screen.getByTestId('copies-restore-item-tracks/a'))
    expect(screen.getByRole('dialog')).toHaveTextContent(
      i18n.t('copies.confirm.bodyTracks', { program: name }),
    )
    fireEvent.click(screen.getByTestId('confirm-cancel'))
    fireEvent.click(screen.getByTestId('copies-restore-item-lists/b'))
    expect(screen.getByRole('dialog')).toHaveTextContent(
      i18n.t('copies.confirm.bodyLists', { program: name }),
    )
    expect(screen.getByRole('dialog')).not.toHaveTextContent(
      i18n.t('copies.confirm.body', { program: name }),
    )
    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-ok'))
    })
    expect(onRestore).toHaveBeenCalledWith('virtualdj', 'lists/b')
  })

  it('shows Serato in Copias between Engine DJ and VirtualDJ and restores one of its copies, so a bad Serato write can be undone like in the other programs', async () => {
    const { onRestore } = renderScreen([
      program('virtualdj', { copies: [latest] }),
      program('serato', { copies: [latest] }),
      program('engine', { copies: [latest] }),
    ])
    expect(
      screen.getAllByTestId(/^copies-section-/).map((el) => el.getAttribute('data-testid')),
    ).toEqual([
      'copies-section-engine',
      'copies-section-serato',
      'copies-section-virtualdj',
      'copies-section-music',
    ])
    fireEvent.click(screen.getByTestId('copies-restore-serato'))
    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-ok'))
    })
    expect(onRestore).toHaveBeenCalledWith('serato', 'new')
  })

  // "0 saved" beside a program that has never been backed up is a number that says
  // nothing; the line keeps only its state until there is something to count.
  it('says how many backups only when there are some', () => {
    renderScreen([program('engine'), program('rekordbox', { copies: [latest, older] })], {
      trash: { ...musicTrash(), entries: [] },
    })
    expect(screen.getByTestId('copies-state-engine')).toBeInTheDocument()
    expect(screen.queryByTestId('copies-last-engine')).not.toBeInTheDocument()
    expect(screen.queryByTestId('copies-kept-engine')).not.toBeInTheDocument()
    expect(screen.getByTestId('copies-section-engine')).not.toHaveTextContent(/\d/)
    expect(screen.getByTestId('copies-kept-rekordbox')).toHaveTextContent('2 saved')
  })

  // Uppercase labels over every value turned each program into a form; the one muted line
  // under the name reads as a sentence instead.
  it('shows no capitalised fact labels', () => {
    renderScreen([program('rekordbox', { copies: [latest] }), program('engine')])
    const screenText = screen.getByTestId('copies-screen')
    expect(screenText).not.toHaveTextContent('Status')
    expect(screenText).not.toHaveTextContent('Saved')
    expect(screen.getByTestId('copies-last-rekordbox')).toHaveTextContent(
      i18n.t('copies.lastBackup', { when: `on ${when(latest.takenAt)}` }),
    )
  })

  it('offers no buttons for a program with nothing to show or restore, so none of them is dead', () => {
    renderScreen([program('rekordbox', { copies: [latest] }), program('engine')])
    expect(screen.queryByTestId('copies-toggle-engine')).not.toBeInTheDocument()
    expect(screen.queryByTestId('copies-restore-engine')).not.toBeInTheDocument()
    expect(screen.getByTestId('copies-toggle-rekordbox')).toBeEnabled()
    expect(screen.getByTestId('copies-restore-rekordbox')).toBeEnabled()
  })

  it('lists the copy taken before restoring even when it is the only one, without a restore of the latest', () => {
    const before = copy({ id: 'pre', reason: 'restore' })
    renderScreen([program('traktor', { restore: before })])
    expect(screen.queryByTestId('copies-restore-traktor')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('copies-toggle-traktor'))
    expect(screen.getByTestId('copies-restore-item-pre')).toBeEnabled()
  })

  it('never says there are no copies while the copy taken before restoring can be restored', () => {
    const before = copy({
      id: 'pre',
      reason: 'restore',
      takenAt: new Date(2026, 10, 2, 9, 30).getTime(),
    })
    renderScreen([program('traktor', { restore: before })])
    expect(screen.getByTestId('copies-last-traktor')).toHaveTextContent(when(before.takenAt))
    expect(screen.getByTestId('copies-kept-traktor')).toHaveTextContent(
      i18n.t('copies.reason.restore'),
    )
  })

  it('dates the last copy by the newest one listed, the slot or the latest copy', () => {
    const before = copy({
      id: 'pre',
      reason: 'restore',
      takenAt: new Date(2026, 10, 2, 9, 30).getTime(),
    })
    const newer = copy({ id: 'n', takenAt: new Date(2026, 10, 5, 18, 0).getTime() })
    renderScreen([program('traktor', { restore: before, copies: [newer] })])
    expect(screen.getByTestId('copies-last-traktor')).toHaveTextContent(when(newer.takenAt))
    expect(screen.getByTestId('copies-kept-traktor')).toHaveTextContent(
      `${i18n.t('copies.savedCount', { count: 1 })} · ${i18n.t('copies.reason.restore')}`,
    )
  })

  it('names today and yesterday instead of making the DJ work out the date', () => {
    const today = copy({ id: 'today', takenAt: new Date(2026, 10, 20, 8, 2).getTime() })
    const yesterday = copy({ id: 'yday', takenAt: new Date(2026, 10, 19, 13, 8).getTime() })
    const before = copy({ id: 'before', takenAt: new Date(2026, 10, 18, 23, 59).getTime() })
    renderScreen([program('rekordbox', { copies: [today, yesterday, before] })])
    expect(screen.getByTestId('copies-last-rekordbox')).toHaveTextContent(
      i18n.t('copies.inSentence.today', { time: clock(today.takenAt) }),
    )
    fireEvent.click(screen.getByTestId('copies-toggle-rekordbox'))
    expect(screen.getByTestId('copies-item-yday')).toHaveTextContent(
      i18n.t('copies.yesterday', { time: clock(yesterday.takenAt) }),
    )
    expect(screen.getByTestId('copies-item-before')).toHaveTextContent(when(before.takenAt))
  })

  it('the confirmation and the outcome name the day as part of the sentence', async () => {
    const today = copy({ id: 'today', takenAt: new Date(2026, 10, 20, 8, 2).getTime() })
    const yesterday = copy({ id: 'yday', takenAt: new Date(2026, 10, 19, 13, 8).getTime() })
    const name = i18n.t('sources.rekordbox')
    const inToday = i18n.t('copies.inSentence.today', { time: clock(today.takenAt) })
    renderScreen([program('rekordbox', { copies: [today, yesterday] })])
    fireEvent.click(screen.getByTestId('copies-restore-rekordbox'))
    expect(screen.getByRole('dialog')).toHaveTextContent(
      i18n.t('copies.confirm.title', { program: name, when: inToday }),
    )
    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-ok'))
    })
    expect(screen.getByTestId('copies-restored-rekordbox')).toHaveTextContent(
      i18n.t('copies.restored', { program: name, when: inToday }),
    )
    fireEvent.click(screen.getByTestId('copies-toggle-rekordbox'))
    fireEvent.click(screen.getByTestId('copies-restore-item-yday'))
    expect(screen.getByRole('dialog')).toHaveTextContent(
      i18n.t('copies.confirm.title', {
        program: name,
        when: i18n.t('copies.inSentence.yesterday', { time: clock(yesterday.takenAt) }),
      }),
    )
    expect(es.copies.inSentence).toEqual({
      today: 'hoy a las {{time}}',
      yesterday: 'ayer a las {{time}}',
      date: 'el {{date}}',
    })
  })

  it('restoring asks first, says what is lost and that the current state is kept', () => {
    const props = renderScreen([program('rekordbox', { copies: [latest], pending: 3 })])
    fireEvent.click(screen.getByTestId('copies-restore-rekordbox'))
    expect(props.onRestore).not.toHaveBeenCalled()
    const name = i18n.t('sources.rekordbox')
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent(i18n.t('copies.confirm.body', { program: name }))
    expect(dialog).toHaveTextContent(i18n.t('copies.confirm.safety'))
    expect(dialog).toHaveTextContent(i18n.t('copies.confirm.queue', { count: 3, program: name }))
    fireEvent.click(screen.getByTestId('confirm-ok'))
    expect(props.onRestore).toHaveBeenCalledWith('rekordbox', 'new')
  })

  it('does not mention waiting changes when there are none', () => {
    renderScreen([program('rekordbox', { copies: [latest] })])
    fireEvent.click(screen.getByTestId('copies-restore-rekordbox'))
    const name = i18n.t('sources.rekordbox')
    expect(screen.getByRole('dialog')).not.toHaveTextContent(
      i18n.t('copies.confirm.queue', { count: 1, program: name }),
    )
  })

  it('a refused restore says why and leaves the screen as it was', async () => {
    renderScreen([program('rekordbox', { copies: [latest] })], {
      onRestore: vi.fn(async () => ({ ok: false, reason: 'running' }) as RestoreResult),
    })
    fireEvent.click(screen.getByTestId('copies-restore-rekordbox'))
    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-ok'))
    })
    expect(screen.getByTestId('copies-refused-rekordbox')).toHaveTextContent(
      i18n.t('copies.refused.running', { program: i18n.t('sources.rekordbox') }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByTestId('copies-kept-rekordbox')).toHaveTextContent(
      i18n.t('copies.savedCount', { count: 1 }),
    )
  })

  it('the confirmation names the time the library goes back to', () => {
    renderScreen([program('rekordbox', { copies: [latest, older] })])
    fireEvent.click(screen.getByTestId('copies-restore-rekordbox'))
    expect(screen.getByRole('dialog')).toHaveTextContent(
      i18n.t('copies.confirm.title', {
        program: i18n.t('sources.rekordbox'),
        when: i18n.t('copies.inSentence.date', { date: when(latest.takenAt) }),
      }),
    )
  })

  it('the confirmation counts the waiting changes there are when it is read, not when it opened', () => {
    const view = renderScreen([program('rekordbox', { copies: [latest], pending: 1 })])
    fireEvent.click(screen.getByTestId('copies-restore-rekordbox'))
    view.rerender([program('rekordbox', { copies: [latest], pending: 4 })])
    const name = i18n.t('sources.rekordbox')
    expect(screen.getByRole('dialog')).toHaveTextContent(
      i18n.t('copies.confirm.queue', { count: 4, program: name }),
    )
    fireEvent.click(screen.getByTestId('confirm-ok'))
    expect(view.onRestore).toHaveBeenCalledWith('rekordbox', 'new')
  })

  it('closes the confirmation when the copy it would restore is gone', async () => {
    const view = renderScreen([program('rekordbox', { copies: [latest] })])
    fireEvent.click(screen.getByTestId('copies-restore-rekordbox'))
    view.rerender([program('rekordbox', { copies: [older] })])
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    view.rerender([program('rekordbox', { copies: [latest, older] })])
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('a restore that throws says the library did not change', async () => {
    renderScreen([program('rekordbox', { copies: [latest] })], {
      onRestore: vi.fn(async (): Promise<RestoreResult> => {
        throw new Error('ipc gone')
      }),
    })
    fireEvent.click(screen.getByTestId('copies-restore-rekordbox'))
    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-ok'))
    })
    expect(screen.getByTestId('copies-refused-rekordbox')).toHaveTextContent(
      i18n.t('copies.refused.failed'),
    )
  })

  // A Serato library on a drive that is not connected stays as it is, and the DJ would
  // otherwise believe that drive went back too.
  it('a restore that left a disconnected drive out names that drive', async () => {
    const onRestore = vi.fn(async (): Promise<RestoreResult> => ({ ok: true, skipped: ['Gig'] }))
    renderScreen([program('serato', { copies: [latest] })], { onRestore })
    fireEvent.click(screen.getByTestId('copies-restore-serato'))
    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-ok'))
    })
    expect(screen.getByTestId('copies-restored-serato')).toBeInTheDocument()
    expect(screen.getByTestId('copies-skipped-serato')).toHaveTextContent(
      i18n.t('copies.skipped', { drives: 'Gig', count: 1 }),
    )
  })

  it('a restore that worked says to when, until the next attempt', async () => {
    const onRestore = vi
      .fn<(p: LibraryProgram, id: string) => Promise<RestoreResult>>()
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: false, reason: 'running' })
    renderScreen([program('rekordbox', { copies: [latest, older] })], { onRestore })
    fireEvent.click(screen.getByTestId('copies-toggle-rekordbox'))
    fireEvent.click(screen.getByTestId('copies-restore-item-old'))
    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-ok'))
    })
    expect(screen.getByTestId('copies-restored-rekordbox')).toHaveTextContent(
      i18n.t('copies.restored', {
        program: i18n.t('sources.rekordbox'),
        when: i18n.t('copies.inSentence.date', { date: when(older.takenAt) }),
      }),
    )
    fireEvent.click(screen.getByTestId('copies-restore-rekordbox'))
    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-ok'))
    })
    expect(screen.queryByTestId('copies-restored-rekordbox')).not.toBeInTheDocument()
    expect(screen.getByTestId('copies-refused-rekordbox')).toBeInTheDocument()
  })

  it('every restore button waits while a restore is running, so two can never overlap', async () => {
    let finish: (result: RestoreResult) => void = () => {}
    const onRestore = vi.fn(
      () =>
        new Promise<RestoreResult>((resolve) => {
          finish = resolve
        }),
    )
    renderScreen(
      [
        program('rekordbox', { copies: [latest, older] }),
        program('traktor', { copies: [copy({ id: 't1' })] }),
      ],
      { onRestore },
    )
    fireEvent.click(screen.getByTestId('copies-toggle-rekordbox'))
    fireEvent.click(screen.getByTestId('copies-restore-rekordbox'))
    fireEvent.click(screen.getByTestId('confirm-ok'))
    expect(screen.getByTestId('copies-restore-rekordbox')).toBeDisabled()
    expect(screen.getByTestId('copies-restore-traktor')).toBeDisabled()
    expect(screen.getByTestId('copies-restore-item-old')).toBeDisabled()
    await act(async () => finish({ ok: true }))
    expect(screen.getByTestId('copies-restore-rekordbox')).toBeEnabled()
    expect(screen.getByTestId('copies-restore-traktor')).toBeEnabled()
    expect(screen.getByTestId('copies-restore-item-old')).toBeEnabled()
  })

  it('a restore refused during a conversion says to wait for it', async () => {
    renderScreen([program('engine', { copies: [latest] })], {
      onRestore: vi.fn(async () => ({ ok: false, reason: 'busy' }) as RestoreResult),
    })
    fireEvent.click(screen.getByTestId('copies-restore-engine'))
    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-ok'))
    })
    expect(screen.getByTestId('copies-refused-engine')).toHaveTextContent(
      i18n.t('copies.refused.busy'),
    )
    expect(i18n.t('copies.refused.busy')).toBe(
      'Surco is converting tracks. Wait for it to finish and try again.',
    )
  })

  it('a restore left half done says so and how to finish or undo it, never that nothing changed', async () => {
    renderScreen([program('traktor', { copies: [latest] })], {
      onRestore: vi.fn(async () => ({ ok: false, reason: 'partial' }) as RestoreResult),
    })
    fireEvent.click(screen.getByTestId('copies-restore-traktor'))
    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-ok'))
    })
    const name = i18n.t('sources.traktor')
    expect(screen.getByTestId('copies-refused-traktor')).toHaveTextContent(
      i18n.t('copies.refused.partial', { program: name }),
    )
    expect(i18n.t('copies.refused.partial', { program: name })).toBe(
      'The restore of Traktor was left half done. Close it and restore this copy again, or go back with “Before restoring”.',
    )
  })

  it('restore stays available for a program set to "No tocar"', () => {
    renderScreen([program('engine', { untouched: true, copies: [latest] })])
    expect(screen.getByTestId('copies-state-engine')).toHaveTextContent(
      i18n.t('copies.state.untouched'),
    )
    expect(screen.getByTestId('copies-restore-engine')).toBeEnabled()
  })

  // Every program Surco leaves alone repeated the same link; one in the footer, beside
  // the folder link, reaches the same tab without saying it four times.
  it('links to Settings once, from the footer, not from every program', () => {
    const open = vi.fn()
    render(
      <OpenSettingsProvider open={open}>
        <CopiesScreen
          programs={[
            program('engine', { untouched: true }),
            program('traktor', { untouched: true }),
            program('rekordbox'),
          ]}
          trash={musicTrash()}
          onRestore={vi.fn()}
          onReveal={vi.fn()}
        />
      </OpenSettingsProvider>,
    )
    expect(screen.getByTestId('copies-state-engine')).toHaveTextContent(
      i18n.t('copies.state.untouched'),
    )
    expect(screen.getAllByTestId(/^copies-settings/)).toHaveLength(1)
    expect(screen.queryByTestId('copies-settings-engine')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('copies-settings'))
    expect(open).toHaveBeenCalledWith('programs')
  })

  it('keeps a closed list out of reach and gives it back when opened', () => {
    renderScreen([program('rekordbox', { copies: [latest, older] })])
    const list = screen.getByTestId('copies-list-rekordbox')
    expect(list).toHaveAttribute('inert')
    fireEvent.click(screen.getByTestId('copies-toggle-rekordbox'))
    expect(list).not.toHaveAttribute('inert')
    fireEvent.click(screen.getByTestId('copies-toggle-rekordbox'))
    expect(list).toHaveAttribute('inert')
  })

  it('lists the copy taken before restoring first and restores any copy from the list', () => {
    const before = copy({ id: 'pre', reason: 'restore', takenAt: Date.now() })
    const props = renderScreen([program('rekordbox', { copies: [latest, older], restore: before })])
    expect(screen.getByTestId('copies-list-rekordbox')).toHaveAttribute('inert')
    fireEvent.click(screen.getByTestId('copies-toggle-rekordbox'))
    expect(screen.getByTestId('copies-list-rekordbox')).not.toHaveAttribute('inert')
    const items = within(screen.getByTestId('copies-section-rekordbox')).getAllByTestId(
      /^copies-item-/,
    )
    expect(items.map((el) => el.getAttribute('data-testid'))).toEqual([
      'copies-item-pre',
      'copies-item-new',
      'copies-item-old',
    ])
    expect(items[0]).toHaveTextContent(i18n.t('copies.reason.restore'))
    expect(items[2]).toHaveTextContent(i18n.t('copies.reason.cues'))
    fireEvent.click(screen.getByTestId('copies-restore-item-old'))
    fireEvent.click(screen.getByTestId('confirm-ok'))
    expect(props.onRestore).toHaveBeenCalledWith('rekordbox', 'old')
  })

  it('shows how many music originals are kept, how much they weigh and the room they get', () => {
    renderScreen([])
    expect(screen.getByTestId('copies-kept-music')).toHaveTextContent(
      i18n.t('copies.music.summary', { count: 1, size: '1 MB', max: '10 GB' }),
    )
    expect(screen.getByTestId('copies-toggle-music')).toHaveTextContent(i18n.t('copies.music.show'))
    expect(screen.getByTestId('copies-list-music')).toHaveAttribute('inert')
    fireEvent.click(screen.getByTestId('copies-toggle-music'))
    expect(screen.getByTestId('copies-list-music')).not.toHaveAttribute('inert')
    expect(screen.getByTestId('copies-toggle-music')).toHaveTextContent(i18n.t('copies.music.hide'))
  })

  it("opening from a track's backup mark lands on that file, even in a short list, and lets it go", () => {
    const other = { ...trashEntry, id: 't2', name: 'Jaguar.wav', originalPath: '/Music/Jaguar.wav' }
    renderScreen([program('rekordbox')], {
      openMusic: true,
      trash: { ...musicTrash(), entries: [trashEntry, other], initialQuery: 'Around the World' },
    })
    expect(screen.getByTestId('trash-search')).toHaveValue('Around the World')
    expect(screen.getAllByTestId('trash-row')).toHaveLength(1)
    fireEvent.change(screen.getByTestId('trash-search'), { target: { value: '' } })
    expect(screen.getAllByTestId('trash-row')).toHaveLength(2)
  })

  it('shows the folder with every copy', () => {
    const props = renderScreen([])
    fireEvent.click(screen.getByTestId('copies-reveal'))
    expect(props.onReveal).toHaveBeenCalled()
    expect(screen.getByTestId('copies-screen')).toHaveTextContent(
      i18n.t('copies.footer', { days: 7 }),
    )
  })
})

const DAY = 24 * 60 * 60 * 1000

const entry = (over: Partial<TrashEntry> = {}): TrashEntry => ({
  id: 'e1',
  name: 'Track.aiff',
  originalPath: '/Music/Crate/Track.aiff',
  storedPath: '/ud/trash/items/e1-Track.aiff',
  bytes: 60 * 1024 * 1024,
  trashedAt: Date.now(),
  reason: 'replaced',
  ...over,
})

const crate = (n: number, over: Partial<TrashEntry> = {}): TrashEntry[] =>
  Array.from({ length: n }, (_, i) => entry({ id: `c${i}`, name: `Crate ${i}.aiff`, ...over }))

function renderMusic(entries: TrashEntry[]) {
  const trash = {
    entries,
    retentionDays: 30,
    maxBytes: 10 * 1024 * 1024 * 1024,
    onRestore: vi.fn(async () => null),
    onRemove: vi.fn(async () => null),
    onEmpty: vi.fn(async () => null),
    onReveal: vi.fn(),
  }
  renderScreen([], { trash, openMusic: true })
  return trash
}

describe('CopiesScreen music files that fail', () => {
  const setup = (entries: TrashEntry[], over: Partial<MusicFilesProps> = {}) => {
    const line = createActionLineStore()
    const announced = () => line.getState().announcements.at(-1)?.text
    const trash: MusicFilesProps = {
      entries,
      retentionDays: 30,
      maxBytes: 10 * 1024 * 1024 * 1024,
      onRestore: vi.fn(async () => null),
      onRemove: vi.fn(async () => null),
      onEmpty: vi.fn(async () => null),
      onReveal: vi.fn(),
      ...over,
    }
    const screenOf = (left: TrashEntry[]) => (
      <ActionLineContext.Provider value={line}>
        <CopiesScreen
          programs={[]}
          trash={{ ...trash, entries: left }}
          openMusic
          onRestore={vi.fn()}
          onReveal={vi.fn()}
        />
      </ActionLineContext.Provider>
    )
    const view = render(screenOf(entries))
    return {
      line,
      announced,
      unmount: view.unmount,
      left: (next: TrashEntry[]) => view.rerender(screenOf(next)),
    }
  }
  const settled = () => act(async () => {})

  // A list of copies that look alike: at the other end of the window nobody knew which of them had
  // not come back. Its own row says it, in the line that said why it is here, whose room it keeps.
  it('says on its own row that a copy was not restored, and lets go of it on the next try', async () => {
    const onRestore = vi
      .fn<MusicFilesProps['onRestore']>()
      .mockResolvedValueOnce('EBUSY')
      .mockResolvedValueOnce(null)
    const { announced } = setup([entry(), entry({ id: 'e2', name: 'Other.wav' })], { onRestore })
    fireEvent.click(screen.getAllByTestId('trash-restore')[1])
    await settled()

    const [first, second] = screen.getAllByTestId('trash-row').map((row) => within(row))
    expect(second.getByTestId('trash-failure')).toHaveTextContent(
      i18n.t('trash.notRestored', { reason: 'EBUSY' }),
    )
    expect(second.getByTestId('trash-reason')).toBeInTheDocument()
    expect(second.getByTestId('trash-reason')).not.toBeVisible()
    expect(first.queryByTestId('trash-failure')).toBeNull()
    expect(first.getByTestId('trash-reason')).toBeVisible()
    expect(screen.queryByTestId('copies-music-failure')).toBeNull()
    expect(announced()).toBe(i18n.t('trash.restoreFailed', { name: 'Other.wav', reason: 'EBUSY' }))

    fireEvent.click(second.getByTestId('trash-restore'))
    await settled()
    expect(second.queryByTestId('trash-failure')).toBeNull()
  })

  it('says on its own row that a copy was not deleted', async () => {
    const { announced } = setup([entry()], { onRemove: vi.fn(async () => 'EBUSY') })
    fireEvent.click(screen.getByTestId('trash-remove'))
    fireEvent.click(screen.getByTestId('trash-remove-confirm'))
    await settled()
    expect(screen.getByTestId('trash-failure')).toHaveTextContent(
      i18n.t('trash.notDeleted', { reason: 'EBUSY' }),
    )
    expect(announced()).toBe(i18n.t('trash.removeFailed', { name: 'Track.aiff', reason: 'EBUSY' }))
  })

  // The copy is no longer on disk, so the list read again has no row for it to be said on.
  it('says in the header what failed on a copy whose row has gone, by its name', async () => {
    const { left } = setup([entry(), entry({ id: 'e2', name: 'Other.wav' })], {
      onRestore: vi.fn(async () => 'gone'),
    })
    fireEvent.click(screen.getAllByTestId('trash-restore')[0])
    await settled()
    left([entry({ id: 'e2', name: 'Other.wav' })])
    expect(screen.queryByTestId('trash-failure')).toBeNull()
    expect(screen.getByTestId('copies-music-failure')).toHaveTextContent(
      i18n.t('trash.restoreFailed', { name: 'Track.aiff', reason: 'gone' }),
    )
    fireEvent.click(screen.getByTestId('trash-remove'))
    fireEvent.click(screen.getByTestId('trash-remove-confirm'))
    await settled()
    expect(screen.queryByTestId('copies-music-failure')).toBeNull()
  })

  // Pressed at the foot of what may be a long list: the header is brought into view, in the line
  // of its figures, whose room it keeps.
  it('says in the header that the copies were not all deleted, until the next try', async () => {
    const seen = vi.fn()
    Element.prototype.scrollIntoView = seen
    const onEmpty = vi
      .fn<MusicFilesProps['onEmpty']>()
      .mockResolvedValueOnce('EBUSY')
      .mockResolvedValueOnce(null)
    const { announced } = setup([entry()], { onEmpty })
    seen.mockClear()
    const empty = async () => {
      fireEvent.click(screen.getByTestId('trash-empty-button'))
      fireEvent.click(screen.getByTestId('trash-empty-confirm'))
      await settled()
    }
    await empty()
    const text = i18n.t('trash.emptyFailed', { reason: 'EBUSY' })
    expect(screen.getByTestId('copies-music-failure')).toHaveTextContent(text)
    expect(screen.getByTestId('copies-kept-music')).not.toBeVisible()
    expect(seen).toHaveBeenCalledWith({ block: 'nearest' })
    expect(announced()).toBe(text)
    await empty()
    expect(screen.queryByTestId('copies-music-failure')).toBeNull()
    expect(screen.getByTestId('copies-kept-music')).toBeVisible()
  })

  // Copies was closed while the file was being put back.
  it('says it on the line when Copies has been closed', async () => {
    let answer: ((reason: string) => void) | undefined
    const { line, unmount } = setup([entry()], {
      onRestore: vi.fn(() => new Promise<string>((res) => (answer = res))),
    })
    fireEvent.click(screen.getByTestId('trash-restore'))
    unmount()
    await act(async () => answer?.('EBUSY'))
    expect(line.getState().message).toMatchObject({
      text: i18n.t('trash.restoreFailed', { name: 'Track.aiff', reason: 'EBUSY' }),
      tone: 'warn',
    })
  })
})

describe('CopiesScreen music files', () => {
  // The music section exists for one moment: a conversion went wrong and the user wants the
  // file back. The row has to name the file, where it lived and why it is here, and put
  // the way back one click away.
  it('lists each original with its folder and reason, and restores on click', () => {
    const props = renderMusic([entry(), entry({ id: 'e2', name: 'Other.wav', reason: 'renamed' })])
    const rows = screen.getAllByTestId('trash-row')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('Track.aiff')
    expect(rows[0]).toHaveTextContent('/Music/Crate')
    expect(screen.getByTestId('copies-kept-music')).toHaveTextContent('2')
    fireEvent.click(screen.getAllByTestId('trash-restore')[1])
    expect(props.onRestore).toHaveBeenCalledWith(expect.objectContaining({ id: 'e2' }))
  })

  // "Replaced by a conversion" without naming the file that took its place sends the user
  // to the folder to work out what happened. outputPath is already on the entry.
  it('names the file that took the original place', () => {
    renderMusic([entry({ outputPath: '/Music/Crate/Track.flac' })])
    expect(screen.getByTestId('trash-reason')).toHaveTextContent(
      i18n.t('copies.music.replacedBy', { name: 'Track.flac' }),
    )
  })

  // "Track (Original Mix)" and "Track (Extended Mix)" cut at the same width look alike, and
  // restoring the wrong one is the mistake this section exists to undo. Hovering shows it all.
  it('shows the full name and folder of a cut row on hover', () => {
    renderMusic([entry({ name: 'Track (Extended Mix).aiff' })])
    expect(hoverTooltip(screen.getByText('Track (Extended Mix).aiff'))).toBe(
      'Track (Extended Mix).aiff',
    )
    expect(hoverTooltip(screen.getByText('/Music/Crate'))).toBe('/Music/Crate')
  })

  it('falls back to the bare reason when nothing replaced the original', () => {
    renderMusic([entry({ reason: 'deleted' })])
    const row = screen.getByTestId('trash-row')
    expect(row).toHaveTextContent(/deleted from Surco/i)
  })

  it('filters by reason from the chips without changing the counts', () => {
    renderMusic([...crate(8), entry({ id: 'b', name: 'Renamed.mp3', reason: 'renamed' })])
    expect(screen.getByTestId('trash-filter-replaced')).toHaveTextContent('8')
    fireEvent.click(screen.getByTestId('trash-filter-renamed'))
    const rows = screen.getAllByTestId('trash-row')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toHaveTextContent('Renamed.mp3')
    expect(screen.getByTestId('trash-filter-replaced')).toHaveTextContent('8')
    expect(screen.getByTestId('trash-filter-renamed')).toHaveAttribute('aria-pressed', 'true')
  })

  it('goes back to every file once the chosen reason runs out, and stays there', () => {
    const trash = (entries: TrashEntry[]) => ({ ...musicTrash(), entries })
    const renamed = entry({ id: 'r', name: 'Renamed.mp3', reason: 'renamed' })
    const view = (entries: TrashEntry[]) => (
      <CopiesScreen
        programs={[]}
        trash={trash(entries)}
        openMusic
        onRestore={vi.fn()}
        onReveal={vi.fn()}
      />
    )
    const { rerender } = render(view([...crate(9), renamed]))
    fireEvent.click(screen.getByTestId('trash-filter-renamed'))
    expect(screen.getAllByTestId('trash-row')).toHaveLength(1)
    rerender(view(crate(9)))
    expect(screen.getByTestId('trash-filter-all')).toHaveAttribute('aria-pressed', 'true')
    rerender(view([...crate(9), renamed]))
    expect(screen.getAllByTestId('trash-row')).toHaveLength(10)
    expect(screen.getByTestId('trash-filter-all')).toHaveAttribute('aria-pressed', 'true')
  })

  it('offers a chip only for the reasons that hold something', () => {
    renderMusic([...crate(8), entry({ id: 'b', reason: 'renamed' })])
    expect(screen.getByTestId('trash-filter-all')).toHaveTextContent('9')
    expect(screen.getByTestId('trash-filter-renamed')).toBeInTheDocument()
    expect(screen.queryByTestId('trash-filter-deleted')).not.toBeInTheDocument()
    expect(screen.queryByTestId('trash-filter-restored-over')).not.toBeInTheDocument()
  })

  it('keeps a short list plain and brings filters and search to a long one', () => {
    renderMusic(crate(8))
    expect(screen.queryByTestId('trash-search')).not.toBeInTheDocument()
    expect(screen.queryByTestId('trash-filter-all')).not.toBeInTheDocument()
    cleanup()
    renderMusic(crate(9))
    expect(screen.getByTestId('trash-search')).toBeInTheDocument()
    expect(screen.getByTestId('trash-filter-all')).toBeInTheDocument()
  })

  // A replaced crate is looked up by the crate, not by each file's name.
  it('searches the name and the folder', () => {
    renderMusic([
      ...crate(8, { originalPath: '/Music/House/Crate.aiff' }),
      entry({ id: 'b', name: 'Jaguar.wav', originalPath: '/Music/Detroit/Jaguar.wav' }),
    ])
    fireEvent.change(screen.getByTestId('trash-search'), { target: { value: 'detroit' } })
    const rows = screen.getAllByTestId('trash-row')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toHaveTextContent('Jaguar.wav')
  })

  it('says when a search matches nothing', () => {
    renderMusic(crate(9))
    fireEvent.change(screen.getByTestId('trash-search'), { target: { value: 'zzzz' } })
    expect(screen.getByTestId('trash-no-matches')).toHaveTextContent(i18n.t('trash.noMatches'))
    expect(screen.queryByTestId('trash-row')).not.toBeInTheDocument()
  })

  // The trash deletes files by itself, which no OS trash does by default. The warning is
  // drawn only in the last week, where it means something — on every row it would be noise.
  it('warns only on the entries the sweep is about to take', () => {
    renderMusic([
      entry({ id: 'fresh', trashedAt: Date.now() }),
      entry({ id: 'soon', name: 'Soon.aiff', trashedAt: Date.now() - 28 * DAY }),
    ])
    const badges = screen.getAllByTestId('trash-expiring')
    expect(badges).toHaveLength(1)
    expect(badges[0]).toHaveTextContent('2')
  })

  // The badge only appears on some rows, so it has to occupy a reserved lane rather than
  // push the buttons left: without one, Restore sits at a different x on every row that
  // is about to expire, and a long list has a column that wobbles as you scan it.
  it('keeps the actions in a fixed column whether or not a row warns', () => {
    renderMusic([
      entry({ id: 'fresh', trashedAt: Date.now() }),
      entry({ id: 'soon', trashedAt: Date.now() - 28 * DAY }),
    ])
    const lanes = screen.getAllByTestId('trash-expiring-lane')
    expect(lanes).toHaveLength(2)
    expect(lanes[0]).toBeEmptyDOMElement()
    expect(lanes[1]).not.toBeEmptyDOMElement()
  })

  it('has no list to open when no music file is kept', () => {
    renderMusic([])
    expect(screen.queryByTestId('copies-toggle-music')).not.toBeInTheDocument()
    expect(screen.queryByTestId('trash-list')).not.toBeInTheDocument()
  })

  // Status, last backup and "0 files · 0 B" all said "nothing yet" three times over the
  // sentence that says what will land here; that sentence alone answers it.
  it('never says originals are kept when none is, and only says what will land here', () => {
    renderMusic([])
    expect(screen.queryByTestId('copies-state-music')).not.toBeInTheDocument()
    expect(screen.queryByTestId('copies-last-music')).not.toBeInTheDocument()
    expect(screen.queryByTestId('copies-kept-music')).not.toBeInTheDocument()
    expect(screen.getByTestId('copies-music-empty')).toHaveTextContent(i18n.t('trash.emptyBody'))
  })

  it('says originals are kept once there is one, without the empty explanation', () => {
    renderMusic([entry()])
    expect(screen.getByTestId('copies-state-music')).toHaveTextContent(i18n.t('copies.music.state'))
    expect(screen.queryByTestId('copies-music-empty')).not.toBeInTheDocument()
  })

  it('says under the files how long they stay', () => {
    renderMusic([entry()])
    expect(screen.getByTestId('trash-footer')).toHaveTextContent(
      i18n.t('copies.music.expires', { days: 30, size: '10 GB' }),
    )
    expect(screen.queryByTestId('trash-usage')).not.toBeInTheDocument()
    expect(screen.getByTestId('trash-footer')).toHaveTextContent('10 GB')
    expect(es.copies.music.expires).toBe(
      'Se borran solos a los {{days}} días, o antes si pasan de {{size}}.',
    )
  })

  it('names what a renamed original became, in the words of the list', () => {
    renderMusic([entry({ reason: 'renamed', outputPath: '/Music/Crate/Track.flac' })])
    expect(screen.getByTestId('trash-reason')).toHaveTextContent(
      i18n.t('copies.music.renamedTo', { name: 'Track.flac' }),
    )
    expect(es.copies.music.renamedTo).toBe('Renombrado por una conversión a «{{name}}»')
  })

  // A source removed once its copy reached the output folder was neither renamed nor
  // converted when the copy kept its format: the row says where it went, and its own chip
  // finds those sources apart from what conversions renamed.
  it('says a removed source went to the output folder, under a chip of its own', () => {
    renderMusic([
      ...crate(8, { reason: 'renamed', outputPath: '/Music/Crate/Track.flac' }),
      entry({ id: 'm', reason: 'moved', outputPath: '/Out/Track.aiff' }),
    ])
    const rows = screen.getAllByTestId('trash-reason').map((r) => r.textContent)
    expect(rows).toContain(i18n.t('copies.music.movedTo', { name: 'Track.aiff' }))
    expect(es.copies.music.movedTo).toBe('Llevado a la carpeta de salida como «{{name}}»')
    expect(screen.getByTestId('trash-filter-moved')).toHaveTextContent('1')
    fireEvent.click(screen.getByTestId('trash-filter-moved'))
    expect(screen.getAllByTestId('trash-row')).toHaveLength(1)
  })

  it('names the reason of a removed source with nothing written in its place', () => {
    renderMusic([entry({ reason: 'moved' })])
    expect(screen.getByTestId('trash-reason')).toHaveTextContent(
      new RegExp(`^${i18n.t('trash.reason.moved')}$`),
    )
    expect(es.trash.reason.moved).toBe('llevado a la carpeta de salida')
  })

  // A store written by a newer version can hold a reason this one does not know: the row is
  // still listed and the screen still opens.
  it('still lists an entry whose reason it does not know', () => {
    renderMusic([entry({ reason: 'later' as TrashEntry['reason'] })])
    expect(screen.getAllByTestId('trash-row')).toHaveLength(1)
  })

  it('spells out the whole new name of a long rename instead of cutting it', () => {
    const long = 'HH Traxx – Nia Owen – The funk (Original mix) [Extended Club Version].aiff'
    renderMusic([entry({ reason: 'renamed', outputPath: `/Music/Crate/${long}` })])
    const reason = screen.getByTestId('trash-reason')
    expect(reason.textContent).toBe(i18n.t('copies.music.renamedTo', { name: long }))
  })

  it('says only what happened when the conversion kept the name', () => {
    renderMusic([entry({ reason: 'replaced', outputPath: '/Music/Crate/Track.aiff' })])
    expect(screen.getByTestId('trash-reason')).toHaveTextContent(
      new RegExp(`^${i18n.t('trash.reason.replaced')}$`),
    )
    expect(es.trash.reason).toEqual({
      replaced: 'sustituido por una conversión',
      renamed: 'renombrado por una conversión',
      deleted: 'borrado desde Surco',
      'restored-over': 'apartado al restaurar otro',
      moved: 'llevado a la carpeta de salida',
    })
  })

  // Emptying is the one irreversible action here, so it asks once, in place, and only
  // the second press fires.
  it('empties only after an inline confirmation', () => {
    const props = renderMusic([entry()])
    fireEvent.click(screen.getByTestId('trash-empty-button'))
    expect(props.onEmpty).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('trash-empty-confirm'))
    expect(props.onEmpty).toHaveBeenCalledTimes(1)
  })

  // The confirm appears where Delete all was, so a double-click armed it and fired it in
  // one gesture: every backup gone for good. The second click of a double-click is not
  // a confirmation.
  it('does not empty on the second click of a double-click', () => {
    const props = renderMusic([entry()])
    fireEvent.click(screen.getByTestId('trash-empty-button'), { detail: 1 })
    fireEvent.click(screen.getByTestId('trash-empty-confirm'), { detail: 2 })
    expect(props.onEmpty).not.toHaveBeenCalled()
    expect(screen.getByTestId('trash-empty-confirm')).toBeInTheDocument()
  })

  // Deleting one backup is as irreversible as emptying them all, and the X sits right
  // beside Restore, so a stray click must not destroy the only copy of an original.
  it('removes one entry only after an inline confirmation on that row', () => {
    const props = renderMusic([entry(), entry({ id: 'e2', name: 'Other.aiff' })])
    fireEvent.click(screen.getAllByTestId('trash-remove')[0])
    expect(props.onRemove).not.toHaveBeenCalled()
    expect(screen.getAllByTestId('trash-remove-confirm')).toHaveLength(1)
    fireEvent.click(screen.getByTestId('trash-remove-confirm'))
    expect(props.onRemove).toHaveBeenCalledTimes(1)
    expect(props.onRemove).toHaveBeenCalledWith(expect.objectContaining({ id: 'e1' }))
  })

  // The confirm takes the X's place, so a double-click on the X must not fire it.
  it('does not remove an entry on the second click of a double-click', () => {
    const props = renderMusic([entry()])
    fireEvent.click(screen.getByTestId('trash-remove'), { detail: 1 })
    fireEvent.click(screen.getByTestId('trash-remove-confirm'), { detail: 2 })
    expect(props.onRemove).not.toHaveBeenCalled()
  })

  it('drops an armed confirmation when the list is hidden, so it neither eats Escape nor comes back armed', () => {
    const props = renderMusic([entry()])
    fireEvent.click(screen.getByTestId('trash-remove'))
    fireEvent.click(screen.getByTestId('trash-empty-button'))
    fireEvent.click(screen.getByTestId('copies-toggle-music'))
    const press = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
    window.dispatchEvent(press)
    expect(press.defaultPrevented).toBe(false)
    fireEvent.click(screen.getByTestId('copies-toggle-music'))
    expect(screen.queryByTestId('trash-remove-confirm')).not.toBeInTheDocument()
    expect(screen.queryByTestId('trash-empty-confirm')).not.toBeInTheDocument()
    expect(screen.getByTestId('trash-remove')).toBeInTheDocument()
    expect(screen.getByTestId('trash-empty-button')).toBeInTheDocument()
    expect(props.onRemove).not.toHaveBeenCalled()
    expect(props.onEmpty).not.toHaveBeenCalled()
  })

  it('reveals the folder', () => {
    const props = renderMusic([entry()])
    fireEvent.click(screen.getByTestId('trash-reveal'))
    expect(props.onReveal).toHaveBeenCalledTimes(1)
  })
})

describe('formatBytes', () => {
  it('picks the unit a DJ reads sizes in', () => {
    expect(formatBytes(512, 'en')).toBe('512 B')
    expect(formatBytes(60 * 1024 * 1024, 'en')).toBe('60 MB')
    expect(formatBytes(1.5 * 1024 * 1024 * 1024, 'en')).toBe('1.5 GB')
  })
})
