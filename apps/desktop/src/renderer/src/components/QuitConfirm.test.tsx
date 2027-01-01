// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import { startDraft } from '../../../shared/cueDraft'
import { MIX_IN } from '../../../shared/cueFlows'
import type { QuitApi, QuitAsk } from '../../../shared/quitApi'
import { trackCuesQuery } from '../hooks/useTrackCues'
import { cueDraftKey, keepDraft, resetCueSession } from '../lib/cueSession'
import type { CueDraftsSaveAll } from '../lib/saveCueDrafts'
import { installApi } from '../test/api'
import { QuitConfirm, type QuitTrack } from './QuitConfirm'

const saveAllCueDrafts = vi.hoisted(() => vi.fn<() => Promise<CueDraftsSaveAll>>())
const quitSaveRunning = vi.hoisted(() => vi.fn(() => false))
const quitSaveSettled = vi.hoisted(() => vi.fn(async (): Promise<CueDraftsSaveAll | null> => null))
vi.mock('../lib/saveCueDrafts', async (actual) => ({
  readsOtherAudio: (await actual<typeof import('../lib/saveCueDrafts')>()).readsOtherAudio,
  saveAllCueDrafts,
  quitSaveRunning,
  quitSaveSettled,
}))

let ask: (question: QuitAsk) => void = () => {}
let withdraw: (id: number) => void = () => {}
const seen = vi.fn<QuitApi['seen']>()
const answer = vi.fn<QuitApi['answer']>()

beforeEach(() => {
  seen.mockClear()
  answer.mockClear()
  saveAllCueDrafts.mockReset()
  quitSaveRunning.mockReturnValue(false)
  installApi({
    quit: {
      onAsk: (cb) => {
        ask = cb
        return () => {
          ask = () => {}
        }
      },
      onWithdrawn: (cb) => {
        withdraw = cb
        return () => {
          withdraw = () => {}
        }
      },
      seen,
      answer,
    },
  })
})

afterEach(() => {
  sounding = []
  cleanup()
  resetCueSession()
})

const LIBRARY: Record<string, QuitTrack> = {
  '/m/strings.wav': { title: 'Strings of Life', artist: 'Rhythim Is Rhythim' },
  '/m/spastik.wav': { title: 'Spastik', artist: 'Plastikman' },
}

function unsaved(path: string, label = path): void {
  const contentId = `id:${path}`
  keepDraft(contentId, cueDraftKey(contentId, 'f0', null), startDraft([], MIX_IN.id), {
    path,
    label,
    fingerprint: 'f0',
  })
}

let sounding: string[] = []

function mount(client = new QueryClient()) {
  return render(
    <QueryClientProvider client={client}>
      <QuitConfirm trackOf={(path) => LIBRARY[path]} nowPlaying={() => sounding} />
    </QueryClientProvider>,
  )
}

function askNow(question: Partial<QuitAsk> = {}, mounted = false): void {
  if (!mounted) mount()
  act(() =>
    ask({ id: 4, running: 0, exporting: false, playing: false, recording: false, ...question }),
  )
}

const pending = (): { resolve: (result: CueDraftsSaveAll) => void } => {
  let resolve: (result: CueDraftsSaveAll) => void = () => {}
  saveAllCueDrafts.mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r
      }),
  )
  return { resolve: (result) => act(() => resolve(result)) }
}

describe('QuitConfirm', () => {
  // Main waits 1500 ms for this and then takes the question back to ask it in the native
  // box, so a page that shows the dialog but forgets to say so asks twice.
  it('tells main the question arrived as soon as it shows it', () => {
    unsaved('/m/strings.wav')
    askNow()
    expect(seen).toHaveBeenCalledWith(4)
    expect(screen.getByTestId('quit-dialog')).toBeInTheDocument()
  })

  it('names each track with unsaved cues by title and artist, so the DJ knows what would be lost', () => {
    unsaved('/m/strings.wav')
    unsaved('/m/spastik.wav')
    askNow()
    const rows = screen.getAllByTestId('quit-track')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('Strings of Life')
    expect(rows[0]).toHaveTextContent('Rhythim Is Rhythim')
    expect(rows[1]).toHaveTextContent('Spastik')
  })

  // Save all leaves out a track whose program analysed another audio, so listing it would
  // promise a save that never happens; its draft, made before Surco knew, goes with the quit.
  it('lists no track whose program analysed another audio, as Save and quit leaves it unsaved', () => {
    const client = new QueryClient()
    client.setQueryData(trackCuesQuery('id:/m/spastik.wav').queryKey, {
      analysisMs: 389_170,
      fileMs: 411_340,
    })
    unsaved('/m/strings.wav')
    unsaved('/m/spastik.wav')
    mount(client)
    act(() => ask({ id: 4, running: 0, exporting: false, playing: false, recording: false }))
    const rows = screen.getAllByTestId('quit-track')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toHaveTextContent('Strings of Life')
  })

  // A few frames off, what the DJ placed by ear is on today's audio and his save goes through:
  // the dialog lists it as any other.
  it('lists a track whose analysis sits a few frames off its file, as Save and quit saves it', () => {
    const client = new QueryClient()
    client.setQueryData(trackCuesQuery('id:/m/spastik.wav').queryKey, {
      analysisMs: 389_170,
      fileMs: 389_302,
      format: 'lossless',
    })
    unsaved('/m/spastik.wav')
    mount(client)
    act(() => ask({ id: 4, running: 0, exporting: false, playing: false, recording: false }))
    expect(screen.getByTestId('quit-track')).toHaveTextContent('Spastik')
  })

  it('quits at once when the only unsaved track is one whose program analysed another audio', () => {
    const client = new QueryClient()
    client.setQueryData(trackCuesQuery('id:/m/spastik.wav').queryKey, {
      analysisMs: 389_170,
      fileMs: 411_340,
    })
    unsaved('/m/spastik.wav')
    mount(client)
    act(() => ask({ id: 4, running: 0, exporting: false, playing: false, recording: false }))
    expect(screen.queryByTestId('quit-dialog')).not.toBeInTheDocument()
    expect(answer).toHaveBeenCalledWith(4, true)
  })

  it('falls back to the label the editor kept for a track the list no longer shows', () => {
    unsaved('/elsewhere/energy.wav', 'Energy Flash')
    askNow()
    expect(screen.getByTestId('quit-track')).toHaveTextContent('Energy Flash')
  })

  // A long session can leave dozens of tracks unsaved; the dialog must still fit the window.
  it('shows at most five tracks and counts the rest', () => {
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) unsaved(`/m/${n}.wav`)
    askNow()
    expect(screen.getAllByTestId('quit-track')).toHaveLength(5)
    expect(screen.getByTestId('quit-more')).toHaveTextContent('+3')
  })

  // With only cues at stake, saving is what the DJ almost always wants, so Enter does it.
  it('puts the default on Save and quit when only cues are unsaved', () => {
    unsaved('/m/strings.wav')
    askNow()
    expect(screen.getByTestId('quit-save')).toHaveFocus()
    expect(screen.getByTestId('quit-discard')).toHaveTextContent('Quit without saving')
  })

  // A conversion can have run for minutes; a reflex Enter must not be what kills it.
  it('puts the default on Cancel when conversions are running too', () => {
    unsaved('/m/strings.wav')
    askNow({ running: 2, exporting: true })
    expect(screen.getByTestId('quit-cancel')).toHaveFocus()
    expect(screen.getByTestId('quit-converting')).toHaveTextContent('2 running conversions stop')
    expect(screen.getByTestId('quit-usb')).toBeInTheDocument()
    expect(screen.getByTestId('quit-cues')).toBeInTheDocument()
    expect(screen.getByTestId('quit-save')).toBeInTheDocument()
  })

  it('answers no on Cancel, so Surco stays open with the cues still pending', () => {
    unsaved('/m/strings.wav')
    askNow()
    fireEvent.click(screen.getByTestId('quit-cancel'))
    expect(answer).toHaveBeenCalledWith(4, false)
  })

  // The quit can come while a sheet is open (Copies, Music review) whose own Escape listens
  // on window in capture too; one Escape must answer only the question.
  it('answers no on Escape, without also closing the sheet behind it', async () => {
    unsaved('/m/strings.wav')
    mount()
    const sheet = vi.fn()
    window.addEventListener('keydown', sheet, true)
    try {
      askNow({}, true)
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
      expect(answer).toHaveBeenCalledWith(4, false)
      expect(sheet).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener('keydown', sheet, true)
    }
    await waitFor(() => expect(screen.queryByTestId('quit-dialog')).not.toBeInTheDocument())
  })

  it('quits without saving when the DJ chooses to lose the cues', () => {
    unsaved('/m/strings.wav')
    askNow()
    fireEvent.click(screen.getByTestId('quit-discard'))
    expect(saveAllCueDrafts).not.toHaveBeenCalled()
    expect(answer).toHaveBeenCalledWith(4, true)
  })

  it('quits only once every cue is saved', async () => {
    unsaved('/m/strings.wav')
    askNow()
    const save = pending()
    fireEvent.click(screen.getByTestId('quit-save'))
    expect(answer).not.toHaveBeenCalled()
    save.resolve({ ok: true })
    await waitFor(() => expect(answer).toHaveBeenCalledWith(4, true))
  })

  // Clicking Cancel or Quit without saving mid-save would answer a question whose save is
  // still writing; and the button must not change width, or the row jumps under the pointer.
  it('locks quitting without saving while saving and keeps the button its size', () => {
    unsaved('/m/strings.wav')
    askNow()
    pending()
    fireEvent.click(screen.getByTestId('quit-save'))
    expect(screen.getByTestId('quit-discard')).toBeDisabled()
    expect(screen.getByTestId('quit-cancel')).toBeEnabled()
    expect(screen.getByTestId('quit-save')).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByTestId('quit-save-label')).toHaveTextContent('Save and quit')
    expect(screen.getByTestId('quit-save-label')).toHaveStyle({ visibility: 'hidden' })
    expect(screen.getByTestId('quit-saving')).toBeInTheDocument()
  })

  // A save that never lands must not trap the DJ in a quit that never ends: Cancel still
  // answers, and the save carries on behind, so if it lands the cues are simply saved.
  it('lets the DJ cancel the quit while saving, without quitting once the save lands', async () => {
    unsaved('/m/strings.wav')
    askNow()
    const save = pending()
    fireEvent.click(screen.getByTestId('quit-save'))
    fireEvent.click(screen.getByTestId('quit-cancel'))
    expect(answer).toHaveBeenCalledWith(4, false)
    await waitFor(() => expect(screen.queryByTestId('quit-dialog')).not.toBeInTheDocument())
    save.resolve({ ok: true })
    await Promise.resolve()
    expect(answer).toHaveBeenCalledTimes(1)
  })

  // After Cancel the save carries on, so the next quit question finds it still writing. Quit
  // without saving would then stop the app halfway through a write the DJ asked for.
  const earlierSave = (): { land: (result?: CueDraftsSaveAll) => Promise<void> } => {
    let land = (_: CueDraftsSaveAll): void => {}
    const landed = new Promise<CueDraftsSaveAll>((r) => (land = r))
    quitSaveRunning.mockReturnValue(true)
    quitSaveSettled.mockImplementation(() => landed)
    return {
      land: async (result = { ok: true }) => {
        quitSaveRunning.mockReturnValue(false)
        await act(async () => land(result))
      },
    }
  }

  // Main turns away cue saves once the DJ agrees to quit and waits for those already queued,
  // so quitting here never stops a write halfway; a save stuck on a prompt must not keep the
  // app open. Enter would do nothing on Save, so it cancels instead.
  it('waits for an earlier save still running, leaving quit without saving open', () => {
    unsaved('/m/strings.wav')
    earlierSave()
    askNow({ id: 5 })
    expect(screen.getByTestId('quit-cancel')).toHaveFocus()
    expect(screen.getByTestId('quit-cancel')).toBeEnabled()
    expect(screen.getByTestId('quit-save')).toHaveAttribute('aria-busy', 'true')
    fireEvent.click(screen.getByTestId('quit-save'))
    expect(saveAllCueDrafts).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('quit-discard'))
    expect(answer).toHaveBeenCalledWith(5, true)
  })

  // That save was the DJ's Save and quit; once it has written everything, quitting loses
  // nothing, as when nothing was pending.
  it('quits once the earlier save has written every track', async () => {
    unsaved('/m/strings.wav')
    const save = earlierSave()
    askNow({ id: 5 })
    resetCueSession()
    await save.land()
    expect(answer).toHaveBeenCalledWith(5, true)
  })

  it('asks again with the tracks still unsaved when the earlier save left some', async () => {
    unsaved('/m/strings.wav')
    unsaved('/m/spastik.wav')
    const save = earlierSave()
    askNow({ id: 5 })
    resetCueSession()
    unsaved('/m/spastik.wav')
    await save.land()
    expect(answer).not.toHaveBeenCalled()
    expect(screen.getAllByTestId('quit-track')).toHaveLength(1)
    expect(screen.getByTestId('quit-track')).toHaveTextContent('Spastik')
    expect(screen.getByTestId('quit-discard')).toBeEnabled()
    expect(screen.getByTestId('quit-save')).toHaveAttribute('aria-busy', 'false')
  })

  // The question arrives over IPC, outside React's batching, and the save's reply can come
  // before React draws it; the dialog must still learn the save is done.
  it('quits when the earlier save lands before the question is drawn', async () => {
    unsaved('/m/strings.wav')
    mount()
    quitSaveRunning.mockReturnValue(true)
    quitSaveSettled.mockImplementation(async () => {
      resetCueSession()
      return { ok: true }
    })
    ask({ id: 5, running: 0, exporting: false, playing: false, recording: false })
    await waitFor(() => expect(answer).toHaveBeenCalledWith(5, true))
  })

  // With no track left to save, the earlier save has nothing to do with this question.
  it('quits at once when an earlier save runs but no track is unsaved', () => {
    earlierSave()
    askNow({ id: 5 })
    expect(answer).toHaveBeenCalledWith(5, true)
    expect(screen.queryByTestId('quit-dialog')).not.toBeInTheDocument()
  })

  it('asks only about the conversion when an earlier save runs but no track is unsaved', () => {
    earlierSave()
    askNow({ id: 5, running: 1 })
    expect(screen.getByTestId('quit-discard')).toBeEnabled()
    expect(screen.queryByTestId('quit-save')).not.toBeInTheDocument()
  })

  it('says the earlier save failed once it lands, with its tracks still listed', async () => {
    unsaved('/m/strings.wav')
    const save = earlierSave()
    askNow({ id: 5 })
    await save.land({ ok: false, program: 'traktor' })
    expect(screen.getByRole('alert')).toHaveTextContent('Could not save to Traktor')
    expect(screen.getByTestId('quit-track')).toHaveTextContent('Strings of Life')
    expect(answer).not.toHaveBeenCalled()
  })

  // Main withdraws a question it replaces, but if one is ever left behind, the earlier save
  // landing must not answer it yes as well as the question on screen.
  it('answers only the question on screen when the earlier save lands', async () => {
    unsaved('/m/strings.wav')
    const save = earlierSave()
    askNow({ id: 5 })
    act(() => ask({ id: 6, running: 0, exporting: false, playing: false, recording: false }))
    resetCueSession()
    await save.land()
    expect(answer).toHaveBeenCalledWith(6, true)
    expect(answer).not.toHaveBeenCalledWith(5, true)
  })

  // A conversion still running is the DJ's to stop: the saved cues do not answer for it.
  it('does not quit over a running conversion when the earlier save lands', async () => {
    unsaved('/m/strings.wav')
    const save = earlierSave()
    askNow({ id: 5, running: 1 })
    resetCueSession()
    await save.land()
    expect(answer).not.toHaveBeenCalled()
    expect(screen.getByTestId('quit-dialog')).toBeInTheDocument()
  })

  // Quitting after a failed save would throw away exactly what the DJ asked to keep.
  it('stays open after a failed save and says which program refused it', async () => {
    unsaved('/m/strings.wav')
    askNow()
    const save = pending()
    fireEvent.click(screen.getByTestId('quit-save'))
    save.resolve({ ok: false, program: 'traktor' })
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save to Traktor')
    expect(answer).not.toHaveBeenCalled()
    expect(screen.getByTestId('quit-cancel')).toBeEnabled()
    expect(screen.getByTestId('quit-discard')).toBeEnabled()
    expect(screen.getByTestId('quit-save-label')).toHaveStyle({ visibility: 'visible' })
  })

  it('says the save failed even when no single program is to blame', async () => {
    unsaved('/m/strings.wav')
    askNow()
    saveAllCueDrafts.mockResolvedValue({ ok: false })
    fireEvent.click(screen.getByTestId('quit-save'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save.')
    expect(answer).not.toHaveBeenCalled()
  })

  // Without cues there is nothing to save, so the dialog keeps the buttons the native box had.
  it('asks only to quit or keep converting when no cues are pending', () => {
    askNow({ running: 1 })
    expect(screen.queryByTestId('quit-save')).not.toBeInTheDocument()
    expect(screen.queryByTestId('quit-cues')).not.toBeInTheDocument()
    expect(screen.getByTestId('quit-cancel')).toHaveTextContent('Keep converting')
    expect(screen.getByTestId('quit-cancel')).toHaveFocus()
    fireEvent.click(screen.getByTestId('quit-discard'))
    expect(answer).toHaveBeenCalledWith(4, true)
  })

  it('offers to keep exporting when the USB export is what runs', () => {
    askNow({ exporting: true })
    expect(screen.getByTestId('quit-cancel')).toHaveTextContent('Keep exporting')
    expect(screen.getByTestId('quit-discard')).toHaveTextContent('Quit anyway')
  })

  // What is recorded so far is kept, but the record goes on turning with nobody recording it.
  it('asks before stopping a recording, and a reflex Enter goes on recording', () => {
    askNow({ recording: true })
    expect(screen.getByTestId('quit-recording')).toHaveTextContent(
      'The recording stops and is saved',
    )
    expect(screen.getByTestId('quit-discard')).toHaveTextContent('Quit anyway')
    expect(screen.getByTestId('quit-cancel')).toHaveTextContent('Keep recording')
    expect(screen.getByTestId('quit-cancel')).toHaveFocus()
    fireEvent.click(screen.getByTestId('quit-discard'))
    expect(answer).toHaveBeenCalledWith(4, true)
  })

  // Quitting cut the music in the room with no word, as rekordbox never does. Only the music
  // is at stake, so the dialog says just that, and a reflex Enter keeps it playing.
  it('asks to quit or keep listening while music plays', () => {
    askNow({ playing: true })
    expect(screen.getByRole('heading')).toHaveTextContent('Quit Surco?')
    expect(screen.getByTestId('quit-discard')).toHaveTextContent('Quit')
    expect(screen.getByTestId('quit-cancel')).toHaveTextContent('Keep listening')
    expect(screen.getByTestId('quit-cancel')).toHaveFocus()
    expect(screen.queryByTestId('quit-save')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('quit-cancel'))
    expect(answer).toHaveBeenCalledWith(4, false)
  })

  // The question says what stops, so the DJ answers knowing which track the room loses.
  it('names the track that stops playing', () => {
    sounding = ['Strings of Life']
    askNow({ playing: true })
    expect(screen.getByTestId('quit-playing')).toHaveTextContent(
      'Strings of Life will stop playing.',
    )
  })

  it('says both decks stop when both are playing', () => {
    sounding = ['Strings of Life', 'Spastik']
    askNow({ playing: true })
    expect(screen.getByTestId('quit-playing')).toHaveTextContent('Both decks will stop playing.')
  })

  it('quits when the DJ chooses to stop the music', () => {
    askNow({ playing: true })
    fireEvent.click(screen.getByTestId('quit-discard'))
    expect(answer).toHaveBeenCalledWith(4, true)
  })

  // The cues are what is lost; the music stops either way, so the question stays the cues one.
  it('asks about the unsaved cues when music plays too', () => {
    unsaved('/m/strings.wav')
    askNow({ playing: true })
    expect(screen.getByTestId('quit-save')).toHaveFocus()
    expect(screen.getByTestId('quit-discard')).toHaveTextContent('Quit without saving')
  })

  // German's «Ohne Speichern beenden» broke onto three lines; a button label must stay on one
  // line in every language, and the dialog widens for it instead.
  it('keeps every button label on one line', () => {
    unsaved('/m/strings.wav')
    askNow()
    for (const id of ['quit-discard', 'quit-cancel', 'quit-save'])
      expect(screen.getByTestId(id)).toHaveClass('whitespace-nowrap')
  })

  it('keeps the busy buttons on one line too', () => {
    askNow({ running: 1 })
    for (const id of ['quit-discard', 'quit-cancel'])
      expect(screen.getByTestId(id)).toHaveClass('whitespace-nowrap')
  })

  // Main's count of unsaved cues is only what this page reported, so with no draft left here
  // and nothing running, quitting loses nothing; asking would offer a save of nothing and a
  // dialog whose focus lands on quitting anyway.
  // No seen: main shows a hidden window on seen, and here there is nothing to show.
  it('quits at once without a dialog when nothing is pending or running', () => {
    askNow()
    expect(seen).not.toHaveBeenCalled()
    expect(answer).toHaveBeenCalledWith(4, true)
    expect(screen.queryByTestId('quit-dialog')).not.toBeInTheDocument()
  })

  // Escape is Cancel while saving too, and as at any other time it closes nothing behind.
  it('cancels the quit on Escape while saving, without closing the sheet behind it', () => {
    unsaved('/m/strings.wav')
    mount()
    const sheet = vi.fn()
    window.addEventListener('keydown', sheet, true)
    try {
      askNow({}, true)
      pending()
      fireEvent.click(screen.getByTestId('quit-save'))
      fireEvent.keyDown(document.body, { key: 'Escape' })
      expect(answer).toHaveBeenCalledWith(4, false)
      expect(sheet).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener('keydown', sheet, true)
    }
  })

  // Main stops waiting for its native fallback once the page says it shows the question, so a
  // dialog torn down with it (the error screen replacing the app) must still answer, or the
  // quit hangs until Force Quit.
  it('answers no to an open question when it is torn down', () => {
    unsaved('/m/strings.wav')
    const { unmount } = mount()
    askNow({}, true)
    expect(seen).toHaveBeenCalledWith(4)
    unmount()
    expect(answer).toHaveBeenCalledWith(4, false)
  })

  it('answers nothing more on teardown once the question was answered', () => {
    unsaved('/m/strings.wav')
    const { unmount } = mount()
    askNow({}, true)
    fireEvent.click(screen.getByTestId('quit-discard'))
    unmount()
    expect(answer).toHaveBeenCalledTimes(1)
    expect(answer).toHaveBeenCalledWith(4, true)
  })

  // Main already answered it in the native box; answering again would be a second reply.
  it('closes a question main took back, without answering it', async () => {
    unsaved('/m/strings.wav')
    askNow()
    act(() => withdraw(4))
    await waitFor(() => expect(screen.queryByTestId('quit-dialog')).not.toBeInTheDocument())
    expect(answer).not.toHaveBeenCalled()
  })
})
