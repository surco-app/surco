// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { ALL_TRACKS_ID } from '../../../shared/allTracks'
import type { TransferApi } from '../../../shared/transferApi'
import type { TransferPlan, TransferRequest } from '../../../shared/transferPlan'
import type { SourceNode } from '../../../shared/types'
import i18n from '../i18n'
import { createTransferStore, type TransferAction, type TransferStore } from '../lib/transferStore'
import { stubApi } from '../test/api'
import { TransferModal } from './TransferModal'

beforeAll(async () => {
  await i18n.changeLanguage('es')
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const NODES: SourceNode[] = [
  {
    id: 'bases',
    name: 'BASES',
    kind: 'folder',
    count: 1,
    children: [{ id: 'mak', name: 'Makina', kind: 'playlist', count: 7 }],
  },
  { id: 'house', name: 'House', kind: 'playlist', count: 32 },
]

const PLAYLISTS: TransferRequest = { from: 'traktor', to: 'rekordbox', playlistIds: ['mak'] }
const TRACKS: TransferRequest = { from: 'traktor', to: 'rekordbox', paths: ['/a.mp3', '/b.mp3'] }

const plan = (over: Partial<TransferPlan> = {}): TransferPlan => ({
  existing: [],
  added: [],
  playlists: [],
  counts: { tracks: 8012, existing: 7796, added: 216, playlists: 31 },
  warnings: {
    missing: [],
    unreadable: [],
    ambiguous: [],
    noGrid: [],
    unanalysed: [],
    unknownDisk: [],
    networkPath: [],
    readOnlyDisk: [],
    formatRefused: [],
    silentDisk: [],
    unmeasuredFrom: [],
    unmeasuredTo: [],
    calls: 0,
    slots: 0,
    callsIn: [],
    slotsIn: [],
    repeats: 0,
    repeatsIn: [],
  },
  ...over,
})

let transfer: { [K in keyof TransferApi]: ReturnType<typeof vi.fn<TransferApi[K]>> }
beforeEach(() => {
  transfer = {
    plan: vi.fn<TransferApi['plan']>(async () => plan()),
    start: vi.fn<TransferApi['start']>(async () => ({ ok: true })),
    undo: vi.fn<TransferApi['undo']>(async () => ({ ok: true })),
    forget: vi.fn<TransferApi['forget']>(async () => {}),
    onEvent: vi.fn<TransferApi['onEvent']>(() => () => {}),
  }
  ;(window as unknown as { api: Api }).api = stubApi({ transfer })
})

async function settle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400)
  })
}

async function show(request: TransferRequest = PLAYLISTS, store?: TransferStore) {
  vi.useFakeTimers()
  const onClose = vi.fn()
  const own = store ?? createTransferStore()
  render(<TransferModal request={request} nodes={NODES} onClose={onClose} store={own} />)
  await settle()
  return { onClose, store: own }
}

const summary = () => screen.getByTestId('transfer-summary')

describe('TransferModal choosing', () => {
  // Every tick changes what travels, so the numbers on the right must follow the tree.
  it('the plan is worked out again when ticks change', async () => {
    await show()
    expect(transfer.plan).toHaveBeenLastCalledWith(PLAYLISTS)
    fireEvent.click(screen.getByTestId('check-node-house'))
    await settle()
    expect(transfer.plan).toHaveBeenLastCalledWith({ ...PLAYLISTS, playlistIds: ['house', 'mak'] })
  })

  // Replacing the destination's cues is the one line that loses something, so it leads.
  it('the replacement line comes first', async () => {
    await show()
    const text = summary().textContent ?? ''
    expect(text).toContain('8.012 pistas')
    expect(text).toContain('7.796 ya están, sus cues se sustituyen')
    expect(text).toContain('216 nuevas en rekordbox')
    expect(text).toContain('31 playlists')
    expect(text.indexOf('ya están')).toBeLessThan(text.indexOf('nuevas'))
    expect(text.indexOf('ya están')).toBeLessThan(text.indexOf('playlists'))
  })

  // A press on a stale plan would carry what the DJ just unticked.
  it('Llevar stays off while the plan is worked out', async () => {
    let answer: (p: TransferPlan) => void = () => {}
    await show()
    expect(screen.getByTestId('transfer-start')).toBeEnabled()
    transfer.plan.mockImplementation(() => new Promise((r) => (answer = r)))
    fireEvent.click(screen.getByTestId('check-node-house'))
    expect(screen.getByTestId('transfer-start')).toBeDisabled()
    await settle()
    expect(screen.getByTestId('transfer-start')).toBeDisabled()
    await act(async () => answer(plan()))
    expect(screen.getByTestId('transfer-start')).toBeEnabled()
  })

  // Colección carries every playlist, so the tree never shows less than what travels: each
  // row reads ticked and cannot be unticked while Colección is, and comes back with it off.
  it('Colección ticked draws every playlist ticked and locked', async () => {
    vi.useFakeTimers()
    const all: SourceNode = { id: ALL_TRACKS_ID, name: 'Colección', kind: 'playlist', count: 900 }
    render(
      <TransferModal
        request={{ from: 'traktor', to: 'rekordbox', playlistIds: [ALL_TRACKS_ID] }}
        nodes={[all, ...NODES]}
        onClose={vi.fn()}
        store={createTransferStore()}
      />,
    )
    await settle()
    for (const id of ['house', 'bases', 'mak']) {
      fireEvent.click(screen.getByLabelText('BASES', { selector: 'button' }))
      expect(screen.getByTestId(`check-node-${id}`)).toBeChecked()
      expect(screen.getByTestId(`check-node-${id}`)).toBeDisabled()
      fireEvent.click(screen.getByLabelText('BASES', { selector: 'button' }))
    }
    fireEvent.click(screen.getByTestId(`check-node-${ALL_TRACKS_ID}`))
    expect(screen.getByTestId('check-node-house')).not.toBeChecked()
    expect(screen.getByTestId('check-node-house')).toBeEnabled()
  })

  // Nothing ticked carries nothing: there is no plan to ask for.
  it('Llevar stays off with nothing ticked', async () => {
    await show({ ...PLAYLISTS, playlistIds: [] })
    expect(transfer.plan).not.toHaveBeenCalled()
    expect(screen.getByTestId('transfer-start')).toBeDisabled()
  })

  // A selection of tracks has no playlists to choose or to count.
  it('the tracks variant shows no tree and no playlists', async () => {
    await show(TRACKS)
    expect(transfer.plan).toHaveBeenLastCalledWith(TRACKS)
    expect(screen.queryByTestId('transfer-tree')).toBeNull()
    expect(summary()).not.toHaveTextContent('playlists')
    expect(screen.getByTestId('transfer-modal')).toHaveTextContent('Llevar a rekordbox')
  })

  // Each warning says how many, folded, so the DJ sees the size before opening the list.
  it('folds each warning with its count', async () => {
    transfer.plan.mockResolvedValue(
      plan({
        warnings: {
          missing: ['/m/Gone.mp3'],
          unreadable: ['/m/Locked.mp3'],
          ambiguous: ['/m/Twin.mp3', '/m/Twin2.mp3'],
          noGrid: [],
          unanalysed: [],
          unknownDisk: [],
          networkPath: [],
          readOnlyDisk: [],
          formatRefused: [],
          silentDisk: [],
          unmeasuredFrom: [],
          unmeasuredTo: [],
          calls: 312,
          slots: 9,
          callsIn: ['/m/Calls.mp3'],
          slotsIn: ['/m/Slots.mp3'],
          repeats: 0,
          repeatsIn: [],
        },
      }),
    )
    await show()
    expect(screen.getByTestId('transfer-warning-missing')).toHaveTextContent(
      '1 no se encuentra en el disco',
    )
    expect(screen.getByTestId('transfer-warning-unreadable')).toHaveTextContent('1 no se pudo leer')
    expect(screen.getByTestId('transfer-warning-ambiguous')).toHaveTextContent(
      '2 repetidas en rekordbox',
    )
    expect(screen.getByTestId('transfer-warning-calls')).toHaveTextContent(
      '312 CALL se quedan fuera',
    )
    expect(screen.getByTestId('transfer-warning-slots')).toHaveTextContent(
      '9 hot cues no caben en rekordbox',
    )
    expect(screen.queryByTestId('transfer-warning-noGrid')).toBeNull()
    expect(screen.getByTestId('transfer-warning-missing')).toHaveTextContent('Gone.mp3')
  })

  // A warning hides its files the same way whatever it counts, so none reads as a plain line.
  it('folds every warning the same way, counted ones with the tracks they belong to', async () => {
    transfer.plan.mockResolvedValue(
      plan({
        warnings: {
          ...plan().warnings,
          missing: ['/m/Gone.mp3'],
          calls: 3,
          callsIn: ['/m/Calls.mp3'],
          slots: 1,
          slotsIn: ['/m/Slots.mp3'],
        },
      }),
    )
    await show()
    for (const kind of ['missing', 'calls', 'slots'])
      expect(screen.getByTestId(`transfer-warning-${kind}`).tagName).toBe('DETAILS')
    expect(screen.getByTestId('transfer-warning-calls')).toHaveTextContent('Calls.mp3')
    expect(screen.getByTestId('transfer-warning-slots')).toHaveTextContent('Slots.mp3')
  })

  // A Serato crate holds a track once: the DJ must know before Llevar that the rows a playlist
  // repeats do not arrive, and which tracks they repeat.
  it('says how many repeated rows do not fit in the program, folded over their tracks', async () => {
    transfer.plan.mockResolvedValue(
      plan({ warnings: { ...plan().warnings, repeats: 8, repeatsIn: ['/m/Again.wav'] } }),
    )
    await show({ ...PLAYLISTS, to: 'serato' })
    const repeats = screen.getByTestId('transfer-warning-repeats')
    expect(repeats.tagName).toBe('DETAILS')
    expect(repeats).toHaveTextContent('8 filas repetidas no caben en Serato')
    expect(repeats).toHaveTextContent('Again.wav')
  })

  // Engine refuses cues on a track it has not analysed: the DJ must know before Llevar that
  // these arrive bare, and that analysing them in Engine and taking them again fixes it.
  it('says which tracks reach Engine DJ without cues until it analyses them', async () => {
    transfer.plan.mockResolvedValue(
      plan({
        counts: { tracks: 3, existing: 0, added: 3, playlists: 0 },
        warnings: { ...plan().warnings, unanalysed: ['/m/Alba.wav', '/m/Bruma.wav'] },
      }),
    )
    await show({ ...PLAYLISTS, to: 'engine' })
    const line = screen.getByTestId('transfer-warning-unanalysed')
    expect(line).toHaveTextContent('2 en Engine DJ sin cues hasta que las analice')
    expect(line).toHaveTextContent('Alba.wav')
    const text = summary().textContent ?? ''
    expect(text.indexOf('nuevas')).toBeLessThan(text.indexOf('sin cues'))
  })

  // A track the destination cannot add is not counted as new: the line says which ones and why
  // before Llevar, so the result never refuses what the plan promised.
  it('lists the tracks the destination cannot add, each line with its reason and program', async () => {
    transfer.plan.mockResolvedValue(
      plan({
        warnings: {
          ...plan().warnings,
          unknownDisk: ['D:\\Music\\Eco.mp3'],
          networkPath: ['\\\\nas\\music\\Duna.mp3', '\\\\nas\\music\\Sol.mp3'],
        },
      }),
    )
    await show({ ...PLAYLISTS, to: 'traktor' })
    const disk = screen.getByTestId('transfer-warning-unknownDisk')
    expect(disk).toHaveTextContent('1 en un disco que Traktor aún no conoce')
    expect(disk).toHaveTextContent('Eco.mp3')
    expect(screen.getByTestId('transfer-warning-networkPath')).toHaveTextContent(
      '2 en una ruta de red que Surco aún no sabe escribir en Traktor',
    )
  })

  // Main refuses Serato on Windows outright; the modal says why instead of a bare failure.
  it('says Surco cannot take tracks to Serato on Windows yet when main refuses the plan', async () => {
    transfer.plan.mockResolvedValue({ error: 'not-on-windows' })
    await show({ ...PLAYLISTS, to: 'serato' })
    expect(screen.getByTestId('transfer-modal')).toHaveTextContent(
      'Surco aún no sabe llevar a Serato en Windows',
    )
  })

  // A file on a clock still to measure carries no cues, and the line says so before Llevar:
  // the DJ must not find it in the set expecting the cues he set. One the destination already
  // holds keeps its own there, so the line says none are carried, not that it has none. Each
  // program missing a clock is named for its own files.
  it('says the files whose clock is not measured yet travel without cues, per program, and still lets them go', async () => {
    transfer.plan.mockResolvedValue(
      plan({
        warnings: {
          ...plan().warnings,
          unmeasuredFrom: ['/m/Eco.m4a'],
          unmeasuredTo: ['/m/Duna.mp3'],
        },
      }),
    )
    await show({ ...PLAYLISTS, to: 'engine' })
    const from = screen.getByTestId('transfer-warning-unmeasuredFrom')
    expect(from).toHaveTextContent('1 no lleva cues · reloj de Traktor sin medir')
    expect(from).toHaveTextContent('Eco.m4a')
    const to = screen.getByTestId('transfer-warning-unmeasuredTo')
    expect(to).toHaveTextContent('1 no lleva cues · reloj de Engine DJ sin medir')
    expect(to).toHaveTextContent('Duna.mp3')
    expect(screen.getByTestId('transfer-start')).toBeEnabled()
  })

  // The headline counts only what gets something written; playlists still go when every track
  // is held back, and with neither there is nothing to take.
  it('Llevar stays on for playlists alone and off with nothing to write', async () => {
    transfer.plan.mockResolvedValue(
      plan({ counts: { tracks: 0, existing: 0, added: 0, playlists: 2 } }),
    )
    await show()
    expect(screen.getByTestId('transfer-start')).toBeEnabled()
    cleanup()
    transfer.plan.mockResolvedValue(
      plan({ counts: { tracks: 0, existing: 0, added: 0, playlists: 0 } }),
    )
    await show()
    expect(screen.getByTestId('transfer-start')).toBeDisabled()
  })

  // main keeps what this modal's plans read only while it is open.
  it('lets main forget its reads once it closes', async () => {
    await show()
    expect(transfer.forget).not.toHaveBeenCalled()
    cleanup()
    expect(transfer.forget).toHaveBeenCalledTimes(1)
  })

  it('names why a plan could not be worked out', async () => {
    transfer.plan.mockResolvedValue({ error: 'busy' })
    await show()
    expect(summary()).toHaveTextContent('Ya se está llevando otra selección')
    expect(screen.getByTestId('transfer-start')).toBeDisabled()
  })

  it('names the destination it could not read', async () => {
    transfer.plan.mockResolvedValue({ error: 'unreadable' })
    await show()
    expect(summary()).toHaveTextContent('No se pudo leer rekordbox')
  })

  // An error must not leave the summary blank while the next selection is worked out.
  it('shows the plan being worked out again after an error', async () => {
    transfer.plan.mockResolvedValue({ error: 'busy' })
    await show()
    transfer.plan.mockImplementation(() => new Promise(() => {}))
    fireEvent.click(screen.getByTestId('check-node-house'))
    expect(screen.getByLabelText('Leyendo Traktor')).toBeInTheDocument()
    expect(summary()).not.toHaveTextContent('Ya se está llevando')
  })

  // A long list must scroll under the buttons, never push them out of the window.
  it('keeps the buttons outside the scrolling summary', async () => {
    await show(TRACKS)
    const scroll = screen.getByTestId('transfer-scroll')
    expect(scroll).toContainElement(summary())
    expect(scroll).not.toContainElement(screen.getByTestId('transfer-start'))
    expect(scroll).not.toContainElement(screen.getByTestId('transfer-cancel'))
  })

  it('starts the transfer with what is ticked and reads while main plans again', async () => {
    let accept: (r: { ok: true }) => void = () => {}
    transfer.start.mockImplementation(() => new Promise((r) => (accept = r)))
    const { store } = await show()
    fireEvent.click(screen.getByTestId('transfer-start'))
    expect(transfer.start).toHaveBeenCalledWith(PLAYLISTS)
    expect(store.getState().phase).toBe('reading')
    expect(screen.getByTestId('transfer-modal')).toHaveTextContent('Leyendo Traktor')
    await act(async () => accept({ ok: true }))
  })

  // The summary stays where the DJ read it: the steps take its place in the right column and
  // the tree stays beside them, no longer to be ticked.
  it('keeps the tree beside the steps after Llevar, locked', async () => {
    transfer.start.mockImplementation(() => new Promise(() => {}))
    const { store } = await show()
    fireEvent.click(screen.getByTestId('transfer-start'))
    act(() => store.dispatch({ phase: 'waiting', to: 'rekordbox', tracks: 3, copied: false }))
    expect(screen.getByTestId('transfer-tree')).toHaveAttribute('inert')
    expect(screen.getByTestId('transfer-column')).toContainElement(
      screen.getByTestId('transfer-background'),
    )
  })

  // Llevar, En segundo plano and Cerrar take turns in one place: the button keeps the width of
  // the longest so the one beside it never moves.
  it('reserves the longest of its labels in the bottom-right button', async () => {
    await show()
    const slot = within(screen.getByTestId('transfer-start')).getByTestId('transfer-button-slot')
    for (const label of ['Llevar', 'En segundo plano', 'Cerrar'])
      expect(slot).toHaveTextContent(label)
    expect(screen.getByRole('button', { name: 'Llevar' })).toBe(
      screen.getByTestId('transfer-start'),
    )
  })

  it('shows why main refused to start', async () => {
    transfer.start.mockResolvedValue({ ok: false, reason: 'busy' })
    await show()
    await act(async () => fireEvent.click(screen.getByTestId('transfer-start')))
    expect(screen.getByTestId('transfer-modal')).toHaveTextContent(
      'Ya se está llevando otra selección',
    )
  })
})

describe('TransferModal after Llevar', () => {
  // The DJ is waiting for himself to close the program: a bar would promise progress.
  it('waiting shows no progress bar', async () => {
    const store = createTransferStore()
    store.dispatch({ phase: 'reading', from: 'traktor', to: 'rekordbox', tracks: 8012 })
    store.dispatch({ phase: 'waiting', to: 'rekordbox', tracks: 8012, copied: false })
    const { onClose } = await show(PLAYLISTS, store)
    expect(transfer.plan).not.toHaveBeenCalled()
    const modal = screen.getByTestId('transfer-modal')
    expect(within(modal).queryByRole('progressbar')).toBeNull()
    expect(modal).toHaveTextContent('Leído de Traktor')
    expect(modal).toHaveTextContent('Copia de seguridad de rekordbox')
    expect(modal).toHaveTextContent('Se escribe al cerrar rekordbox')
    fireEvent.click(screen.getByTestId('transfer-background'))
    expect(onClose).toHaveBeenCalled()
    expect(store.getState().phase).toBe('waiting')
  })

  // Ticked before the first write settled, the backup would promise a way back that may not
  // exist yet; while writing, «al cerrar» would tell the DJ to close what is already closed.
  it('ticks the backup only once it exists, and says it is writing while it writes', async () => {
    const store = createTransferStore()
    store.dispatch({ phase: 'reading', from: 'traktor', to: 'rekordbox', tracks: 3 })
    store.dispatch({ phase: 'writing', to: 'rekordbox', tracks: 3, copied: false })
    await show(PLAYLISTS, store)
    const modal = screen.getByTestId('transfer-modal')
    expect(screen.getByTestId('transfer-step-backup')).toHaveAttribute('data-done', 'false')
    expect(modal).toHaveTextContent('Escribiendo en rekordbox')
    expect(modal).not.toHaveTextContent('Se escribe al cerrar')
    act(() => store.dispatch({ phase: 'waiting', to: 'rekordbox', tracks: 3, copied: true }))
    expect(screen.getByTestId('transfer-step-backup')).toHaveAttribute('data-done', 'true')
    expect(modal).toHaveTextContent('Se escribe al cerrar rekordbox')
  })

  // Before the write, nothing says the program is open: «al cerrar» would ask the DJ to close
  // what may already be closed. It is said only once the transfer is waiting for it.
  it('names the write without asking to close the program until it waits for it', async () => {
    const store = createTransferStore()
    store.dispatch({ phase: 'reading', from: 'traktor', to: 'rekordbox', tracks: 3 })
    await show(PLAYLISTS, store)
    const modal = screen.getByTestId('transfer-modal')
    expect(modal).toHaveTextContent('Escribir en rekordbox')
    expect(modal).not.toHaveTextContent('Se escribe al cerrar')
  })

  // Closing by Esc or the backdrop while waiting is the same as En segundo plano.
  it('the backdrop while waiting leaves the transfer going', async () => {
    const store = createTransferStore()
    store.dispatch({ phase: 'reading', from: 'traktor', to: 'rekordbox', tracks: 3 })
    store.dispatch({ phase: 'waiting', to: 'rekordbox', tracks: 3, copied: false })
    const { onClose } = await show(PLAYLISTS, store)
    fireEvent.click(screen.getByTestId('transfer-backdrop'))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
    expect(store.getState().phase).toBe('waiting')
  })

  // The ✕ is the backdrop's way out: a waiting transfer goes on, and a restore under way holds
  // the window until it says whether the way back worked.
  it('the ✕ leaves a waiting transfer going and waits while Deshacer runs', async () => {
    const store = createTransferStore()
    store.dispatch({ phase: 'reading', from: 'traktor', to: 'rekordbox', tracks: 3 })
    store.dispatch({ phase: 'waiting', to: 'rekordbox', tracks: 3, copied: false })
    const { onClose } = await show(PLAYLISTS, store)
    fireEvent.click(screen.getByTestId('transfer-dismiss'))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(store.getState().phase).toBe('waiting')

    act(() => store.dispatch({ phase: 'undoing', on: true }))
    fireEvent.click(screen.getByTestId('transfer-dismiss'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  // Nothing was written yet, so Cancelar takes the transfer out of the queue.
  it('Cancelar while waiting takes the transfer back and closes', async () => {
    transfer.undo.mockResolvedValue({ ok: true, cancelled: true })
    const store = createTransferStore()
    store.dispatch({ phase: 'reading', from: 'traktor', to: 'rekordbox', tracks: 3 })
    store.dispatch({ phase: 'waiting', to: 'rekordbox', tracks: 3, copied: false })
    const { onClose } = await show(PLAYLISTS, store)
    await act(async () => fireEvent.click(screen.getByTestId('transfer-cancel')))
    expect(transfer.undo).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
    expect(store.getState().phase).toBe('idle')
  })

  // main keeps the transfer going when the restore is refused, so the view stays on it.
  it('Cancelar that could not undo says so and keeps showing the transfer', async () => {
    transfer.undo.mockResolvedValue({ ok: false, reason: 'running' })
    const store = createTransferStore()
    store.dispatch({ phase: 'reading', from: 'traktor', to: 'rekordbox', tracks: 3 })
    store.dispatch({ phase: 'waiting', to: 'rekordbox', tracks: 3, copied: false })
    const { onClose } = await show(PLAYLISTS, store)
    await act(async () => fireEvent.click(screen.getByTestId('transfer-cancel')))
    expect(onClose).not.toHaveBeenCalled()
    expect(store.getState().phase).toBe('waiting')
    expect(screen.getByTestId('transfer-modal')).toHaveTextContent('No se pudo deshacer')
  })

  // Leaving mid-cancel would hide whether the transfer came out of the queue.
  it('En segundo plano waits while Cancelar runs', async () => {
    transfer.undo.mockImplementation(() => new Promise(() => {}))
    const store = createTransferStore()
    store.dispatch({ phase: 'reading', from: 'traktor', to: 'rekordbox', tracks: 3 })
    store.dispatch({ phase: 'waiting', to: 'rekordbox', tracks: 3, copied: false })
    const { onClose } = await show(PLAYLISTS, store)
    fireEvent.click(screen.getByTestId('transfer-cancel'))
    expect(screen.getByTestId('transfer-background')).toBeDisabled()
    fireEvent.click(screen.getByTestId('transfer-background'))
    expect(onClose).not.toHaveBeenCalled()
  })

  const done = (store: TransferStore, over: Record<string, unknown> = {}) => {
    store.dispatch({ phase: 'reading', from: 'traktor', to: 'rekordbox', tracks: 3 })
    store.dispatch({
      phase: 'done',
      to: 'rekordbox',
      tracks: 8000,
      playlists: 31,
      notFound: ['/m/Spastik.mp3'],
      unreadable: [],
      refused: [],
      refusedPlaylists: [],
      cannotAdd: {},
      failed: [],
      failedPlaylists: [],
      incompletePlaylists: [],
      warnings: plan().warnings,
      ...over,
    })
  }

  // Every write is undoable, so the result offers the way back instead of a question first.
  it('done offers Deshacer', async () => {
    const store = createTransferStore()
    done(store)
    const { onClose } = await show(PLAYLISTS, store)
    const modal = screen.getByTestId('transfer-modal')
    expect(modal).toHaveTextContent('8.000 pistas en rekordbox')
    expect(modal).toHaveTextContent('31 playlists')
    expect(modal).toHaveTextContent('1 no se encontró')
    expect(modal).toHaveTextContent('Spastik.mp3')
    expect(modal).not.toHaveTextContent('cambiaron')
    const scroll = screen.getByTestId('transfer-scroll')
    expect(scroll).toHaveTextContent('Spastik.mp3')
    expect(scroll).not.toContainElement(screen.getByTestId('transfer-undo'))
    expect(scroll).not.toContainElement(screen.getByTestId('transfer-close'))
    expect(screen.getByTestId('transfer-undo')).toHaveTextContent('Deshacer')
    await act(async () => fireEvent.click(screen.getByTestId('transfer-undo')))
    expect(transfer.undo).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it('tells apart the tracks it could not read from those that changed', async () => {
    const store = createTransferStore()
    done(store, { unreadable: ['/m/x.mp3', '/m/y.mp3'] })
    await show(PLAYLISTS, store)
    const modal = screen.getByTestId('transfer-modal')
    expect(modal).toHaveTextContent('2 no se pudieron leer')
    expect(modal).not.toHaveTextContent('cambiaron')
  })

  it('says what the destination changed meanwhile and kept', async () => {
    const store = createTransferStore()
    done(store, { refused: ['/m/a.mp3'], refusedPlaylists: ['Bolos/Fabrik'] })
    await show(PLAYLISTS, store)
    const modal = screen.getByTestId('transfer-modal')
    expect(modal).toHaveTextContent('2 no se escribieron porque cambiaron en rekordbox')
    expect(modal).toHaveTextContent('a.mp3')
    expect(modal).not.toHaveTextContent('/m/a.mp3')
    expect(modal).toHaveTextContent('Bolos/Fabrik')
  })

  // Only a change in the program is reported as one; anything else the writer refused is
  // said as not written, with how many.
  it('tells what changed in the program apart from what could not be written', async () => {
    const store = createTransferStore()
    done(store, { refused: ['/m/a.mp3'], failed: ['/m/b.mp3'], failedPlaylists: ['Sets'] })
    await show(PLAYLISTS, store)
    expect(screen.getByTestId('transfer-done-refused')).toHaveTextContent(
      '1 no se escribió porque cambió en rekordbox',
    )
    const failed = screen.getByTestId('transfer-done-failed')
    expect(failed).toHaveTextContent('2 no se pudieron escribir en rekordbox')
    expect(failed).toHaveTextContent('b.mp3')
    expect(failed).toHaveTextContent('Sets')
    expect(failed).not.toHaveTextContent('cambi')
  })

  // A file a NAS kept busy needs only another go: the line names that reason, apart from
  // what could not be written, and the headline is amber.
  it('says a track whose file stayed busy was not written for that, apart from the failures', async () => {
    const store = createTransferStore()
    done(store, { busy: ['/m/Love.wav'], failed: ['/m/b.mp3'] })
    await show(PLAYLISTS, store)
    const busy = screen.getByTestId('transfer-done-busy')
    expect(busy).toHaveTextContent('1 no se pudo escribir porque su archivo estaba ocupado')
    expect(busy).toHaveTextContent('Love.wav')
    expect(screen.getByTestId('transfer-done-failed')).not.toHaveTextContent('Love.wav')
    cleanup()
    const alone = createTransferStore()
    done(alone, { busy: ['/m/Love.wav'] })
    await show(PLAYLISTS, alone)
    expect(screen.getByTestId('transfer-done-alert')).toBeInTheDocument()
  })

  // The destination wrote the playlist, short of some rows: «could not write» would be false,
  // and the DJ would look for a playlist that is there.
  it('says a playlist made short of rows is incomplete, apart from what could not be written', async () => {
    const store = createTransferStore()
    done(store, { incompletePlaylists: ['Bolos/Set'], failedPlaylists: ['Sets'] })
    await show(PLAYLISTS, store)
    const incomplete = screen.getByTestId('transfer-done-incomplete')
    expect(incomplete).toHaveTextContent('1 playlist incompleta en rekordbox')
    expect(incomplete).toHaveTextContent('Bolos/Set')
    expect(screen.getByTestId('transfer-done-failed')).not.toHaveTextContent('Bolos/Set')
  })

  // The file reads fine; a refusal for its disk said as «could not write» or «could not read»
  // would send the DJ to the file or the program instead of the disk.
  it('says a track refused for its disk was refused for its disk, in the plan’s own words', async () => {
    const store = createTransferStore()
    done(store, { cannotAdd: { unknownDisk: ['D:\\m\\Eco.mp3'] } })
    await show(PLAYLISTS, store)
    const disk = screen.getByTestId('transfer-warning-unknownDisk')
    expect(disk).toHaveTextContent('1 en un disco que rekordbox aún no conoce')
    expect(disk).toHaveTextContent('Eco.mp3')
    expect(screen.queryByTestId('transfer-done-failed')).not.toBeInTheDocument()
    expect(screen.queryByTestId('transfer-warning-unreadable')).not.toBeInTheDocument()
  })

  it('says a track refused for a disk Surco cannot write on was refused for that disk', async () => {
    const store = createTransferStore()
    done(store, { cannotAdd: { readOnlyDisk: ['/Volumes/NTFS/Eco.mp3'] } })
    await show(PLAYLISTS, store)
    const disk = screen.getByTestId('transfer-warning-readOnlyDisk')
    expect(disk).toHaveTextContent('1 en un disco donde Surco no puede escribir')
    expect(disk).toHaveTextContent('Eco.mp3')
    expect(screen.queryByTestId('transfer-done-failed')).not.toBeInTheDocument()
  })

  it('says a track refused for its format was refused for its format', async () => {
    const store = createTransferStore()
    done(store, { to: 'serato', cannotAdd: { formatRefused: ['/m/Eco.opus'] } })
    await show({ ...PLAYLISTS, to: 'serato' }, store)
    const format = screen.getByTestId('transfer-warning-formatRefused')
    expect(format).toHaveTextContent('1 en un formato que Serato no acepta')
    expect(format).toHaveTextContent('Eco.opus')
  })

  // A green check over nothing reads as success.
  it('leads with a check only when something reached the program', async () => {
    const store = createTransferStore()
    done(store)
    await show(PLAYLISTS, store)
    expect(screen.getByTestId('transfer-done-tracks')).toHaveTextContent(
      '8.000 pistas en rekordbox',
    )
    expect(screen.getByTestId('transfer-done-check')).toBeInTheDocument()
    cleanup()
    const none = createTransferStore()
    done(none, { tracks: 0, playlists: 0 })
    await show(PLAYLISTS, none)
    expect(screen.queryByTestId('transfer-done-check')).toBeNull()
  })

  // A green «54 pistas en Serato» over «1 no se pudo escribir» reads as all done: the DJ
  // closes the window and never looks at the lines that say otherwise.
  it('leads with the amber alert when something could not be written or a playlist is incomplete', async () => {
    for (const over of [
      { failed: ['/m/b.mp3'] },
      { failedPlaylists: ['Sets'] },
      { refused: ['/m/a.mp3'] },
      { incompletePlaylists: ['MATCHING/90s'] },
    ]) {
      const store = createTransferStore()
      done(store, over)
      await show(PLAYLISTS, store)
      expect(screen.getByTestId('transfer-done-tracks')).toHaveTextContent(
        '8.000 pistas en rekordbox',
      )
      expect(screen.queryByTestId('transfer-done-check')).toBeNull()
      expect(screen.getByTestId('transfer-done-alert')).toBeInTheDocument()
      cleanup()
    }
  })

  // «0 pistas» over a plan that still writes playlists reads as nothing to do: the playlists
  // take the headline, once.
  it('leads with the playlists when no track gets anything written', async () => {
    transfer.plan.mockResolvedValue(
      plan({ counts: { tracks: 0, existing: 0, added: 0, playlists: 2 } }),
    )
    await show()
    expect(screen.getByRole('status')).toHaveTextContent('2 playlists')
    expect(summary()).not.toHaveTextContent('0 pistas')
    expect(screen.queryByTestId('transfer-plan-playlists')).toBeNull()
    cleanup()
    const store = createTransferStore()
    done(store, { tracks: 0, playlists: 2, notFound: [] })
    await show(PLAYLISTS, store)
    expect(screen.getByTestId('transfer-done-tracks')).toHaveTextContent('2 playlists')
    expect(screen.getByTestId('transfer-done-tracks')).not.toHaveTextContent('0 pistas')
    expect(screen.getByTestId('transfer-done-check')).toBeInTheDocument()
    expect(screen.queryByTestId('transfer-done-playlists')).toBeNull()
  })

  // The playlists line reads the same before and after the run.
  it('draws the playlists line of the result with the icon of the plan', async () => {
    await show()
    expect(screen.getByTestId('transfer-plan-playlists').querySelector('svg')).not.toBeNull()
    cleanup()
    const store = createTransferStore()
    done(store)
    await show(PLAYLISTS, store)
    expect(screen.getByTestId('transfer-done-playlists').querySelector('svg')).not.toBeNull()
  })

  // What did not fit was counted in the plan; the result lists it again.
  it('repeats on the result what the plan said did not fit', async () => {
    const store = createTransferStore()
    done(store, {
      to: 'traktor',
      warnings: {
        ...plan().warnings,
        slots: 1,
        slotsIn: ['/m/Alba.wav'],
        noGrid: ['/m/Cierzo.flac'],
        unanalysed: ['/m/Eco.wav'],
      },
    })
    await show(PLAYLISTS, store)
    expect(screen.getByTestId('transfer-warning-slots')).toHaveTextContent(
      '1 hot cue no cabe en Traktor',
    )
    expect(screen.getByTestId('transfer-warning-noGrid')).toHaveTextContent('Cierzo.flac')
    expect(screen.getByTestId('transfer-warning-unanalysed')).toHaveTextContent('Eco.wav')
  })

  // Closing mid-restore would hide whether the way back worked.
  it('Cerrar waits while Deshacer runs', async () => {
    transfer.undo.mockImplementation(() => new Promise(() => {}))
    const store = createTransferStore()
    done(store)
    const { onClose } = await show(PLAYLISTS, store)
    fireEvent.click(screen.getByTestId('transfer-undo'))
    expect(screen.getByTestId('transfer-close')).toBeDisabled()
    fireEvent.click(screen.getByTestId('transfer-backdrop'))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
    expect(store.getState().phase).toBe('done')
  })

  it('stays open and says so when Deshacer fails', async () => {
    transfer.undo.mockResolvedValue({ ok: false, reason: 'not-found' })
    const store = createTransferStore()
    done(store)
    const { onClose } = await show(PLAYLISTS, store)
    await act(async () => fireEvent.click(screen.getByTestId('transfer-undo')))
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByTestId('transfer-modal')).toHaveTextContent('No se pudo deshacer')
  })

  it('Cerrar leaves the result behind for the next transfer', async () => {
    const store = createTransferStore()
    done(store)
    const { onClose } = await show(PLAYLISTS, store)
    fireEvent.click(screen.getByTestId('transfer-close'))
    expect(onClose).toHaveBeenCalled()
    expect(store.getState().phase).toBe('idle')
  })

  // Reopened from the menu on a transfer under way, there is no choice of its own to show.
  it('shows a transfer it did not start without a tree', async () => {
    const store = createTransferStore()
    store.dispatch({ phase: 'reading', from: 'traktor', to: 'rekordbox', tracks: 3 })
    store.dispatch({ phase: 'waiting', to: 'rekordbox', tracks: 3, copied: false })
    await show(PLAYLISTS, store)
    expect(screen.queryByTestId('transfer-tree')).toBeNull()
  })

  // The modal fades out after it is told to close: the choice must not flash back meanwhile.
  it.each([
    ['Deshacer', 'transfer-undo'],
    ['Cerrar', 'transfer-close'],
  ])('keeps showing the result while it closes after %s', async (_label, button) => {
    const store = createTransferStore()
    done(store)
    const { onClose } = await show(PLAYLISTS, store)
    await act(async () => fireEvent.click(screen.getByTestId(button)))
    expect(onClose).toHaveBeenCalled()
    expect(store.getState().phase).toBe('idle')
    expect(screen.getByTestId('transfer-done-tracks')).toBeInTheDocument()
    expect(screen.queryByTestId('transfer-start')).toBeNull()
    await settle()
    expect(transfer.plan).not.toHaveBeenCalled()
  })

  // A run that only takes playlists writes no track: «0 pistas» would read as nothing to take.
  it.each([
    ['reading', [{ phase: 'reading', from: 'traktor', to: 'rekordbox', tracks: 0, playlists: 2 }]],
    [
      'waiting',
      [
        {
          phase: 'waiting',
          to: 'rekordbox',
          from: 'traktor',
          tracks: 0,
          playlists: 2,
          copied: false,
        },
      ],
    ],
    [
      'failed',
      [
        { phase: 'reading', from: 'traktor', to: 'rekordbox', tracks: 0, playlists: 2 },
        { phase: 'failed', reason: 'discarded' },
      ],
    ],
  ] as [string, TransferAction[]][])(
    'leads the %s view with the playlists when no track is written',
    async (_label, actions) => {
      const store = createTransferStore()
      for (const a of actions) store.dispatch(a)
      await show(PLAYLISTS, store)
      const modal = screen.getByTestId('transfer-modal')
      expect(modal).toHaveTextContent('2 playlists')
      expect(modal).not.toHaveTextContent('0 pistas')
    },
  )

  it('names why a transfer failed', async () => {
    const store = createTransferStore()
    store.dispatch({ phase: 'reading', from: 'traktor', to: 'rekordbox', tracks: 3 })
    store.dispatch({ phase: 'failed', reason: 'discarded' })
    await show(PLAYLISTS, store)
    expect(screen.getByTestId('transfer-failed-reason')).toHaveTextContent(
      'Se descartó desde la cola',
    )
    expect(screen.queryByTestId('transfer-undo')).toBeNull()
  })

  // A big rekordbox batch goes in several writes: the tracks of the earlier ones are there
  // when a later one fails, and the view must not read as if none went in.
  it('leads a failure after some tracks went in with how many are in the destination', async () => {
    const store = createTransferStore()
    store.dispatch({ phase: 'reading', from: 'traktor', to: 'rekordbox', tracks: 310 })
    store.dispatch({ phase: 'failed', reason: 'read-only', wrote: true, landed: 300 })
    await show(PLAYLISTS, store)
    expect(screen.getByTestId('transfer-failed-tracks')).toHaveTextContent(
      '300 pistas en rekordbox',
    )
  })

  // «No se pudo llevar a rekordbox» under «300 pistas en rekordbox» contradicts it: the red line
  // says what the toast says, that the rest could not be saved.
  it('says under what went in that the rest could not be saved, as the notice does', async () => {
    const store = createTransferStore()
    store.dispatch({ phase: 'reading', from: 'traktor', to: 'rekordbox', tracks: 310 })
    store.dispatch({ phase: 'failed', reason: 'read-only', wrote: true, landed: 300 })
    await show(PLAYLISTS, store)
    expect(screen.getByTestId('transfer-failed-reason')).toHaveTextContent(
      'El resto no se pudo guardar',
    )
    act(() => store.dispatch({ phase: 'failed', reason: 'read-only', wrote: true }))
    expect(screen.getByTestId('transfer-failed-reason')).toHaveTextContent(
      'No se pudo llevar a rekordbox',
    )
  })

  // What reached the destination before the failure must not be left there with no way back.
  it('a failure after a write offers Deshacer', async () => {
    const store = createTransferStore()
    store.dispatch({ phase: 'reading', from: 'traktor', to: 'rekordbox', tracks: 3 })
    store.dispatch({ phase: 'failed', reason: 'unreadable', wrote: true })
    const { onClose } = await show(PLAYLISTS, store)
    await act(async () => fireEvent.click(screen.getByTestId('transfer-undo')))
    expect(transfer.undo).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
    expect(store.getState().phase).toBe('idle')
  })
})
