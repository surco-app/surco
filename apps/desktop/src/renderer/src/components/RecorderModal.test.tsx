// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RecorderState, Recording } from '../../../shared/recorder'
import i18n from '../i18n'
import { ActionLineContext, createActionLineStore } from '../lib/actionLine'
import { createQueryClient } from '../lib/queryClient'
import { installApi } from '../test/api'
import { createFakeRecorder, MIXER } from '../test/fakeRecorder'
import { ModalExit } from './ModalShell'
import { RecorderModal } from './RecorderModal'

let fake: ReturnType<typeof createFakeRecorder>
const onClose = vi.fn()
const onFinish = vi.fn()
const onName = vi.fn()
const line = createActionLineStore()

const WINDOW = (
  <ActionLineContext value={line}>
    <QueryClientProvider client={createQueryClient()}>
      <RecorderModal onClose={onClose} onFinish={onFinish} onName={onName} />
    </QueryClientProvider>
  </ActionLineContext>
)

async function open(initial: Partial<RecorderState> = {}, platform: NodeJS.Platform = 'darwin') {
  fake = createFakeRecorder(initial)
  installApi({ recorder: fake.api, platform })
  const view = render(WINDOW)
  await act(async () => {})
  return view
}
const set = (patch: Partial<RecorderState>): void => act(() => fake.set(patch))
const levels = (...args: Parameters<typeof fake.levels>): void => act(() => fake.levels(...args))
const RECORDING: Recording = {
  path: '/r.wav',
  rate: 44_100,
  seconds: 75.5,
  bits: 24,
  peak: 0.5,
  clips: 0,
  lost: 0,
  overloads: 0,
  why: 'asked',
}
const finished = (over: Partial<Recording> = {}): Partial<RecorderState> => {
  const recording = { ...RECORDING, ...over }
  return { phase: 'done', seconds: recording.seconds, recording }
}
const ANSWERS = ['recorder-discard', 'recorder-add', 'recorder-split']
const text = (id: string): string | null => screen.getByTestId(id).textContent
const words = (id: string): string | undefined =>
  screen.getByTestId(id).querySelector('[data-shown="true"]')?.textContent?.trim()

beforeEach(async () => {
  onClose.mockClear()
  onFinish.mockClear()
  onName.mockClear()
  await i18n.changeLanguage('es')
})
afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('en')
})

describe('the window and the recorder', () => {
  it('opens it with the window and lets it go with it', async () => {
    const { unmount } = await open()
    expect(fake.api.open).toHaveBeenCalledTimes(1)
    expect(fake.api.close).not.toHaveBeenCalled()
    unmount()
    expect(fake.api.close).toHaveBeenCalledTimes(1)
  })

  it('never stops a recording by closing', async () => {
    const { unmount } = await open({ phase: 'recording' })
    fireEvent.click(screen.getByTestId('recorder-close'))
    expect(onClose).toHaveBeenCalledTimes(1)
    unmount()
    expect(fake.api.stop).not.toHaveBeenCalled()
  })
})

describe('recording', () => {
  // The width of both words is always in the button, so it cannot change with the one it shows.
  it('starts with a button that becomes the one to stop, in the same box', async () => {
    await open()
    const button = screen.getByTestId('recorder-toggle')
    expect(words('recorder-toggle')).toBe('Grabar')
    expect(button).toHaveAccessibleName('Grabar')
    const sizers = button.textContent
    fireEvent.click(button)
    expect(fake.api.start).toHaveBeenCalledTimes(1)
    expect(fake.api.stop).not.toHaveBeenCalled()

    set({ phase: 'recording' })
    expect(screen.getByTestId('recorder-toggle')).toBe(button)
    expect(words('recorder-toggle')).toBe('Parar')
    expect(button).toHaveAccessibleName('Parar')
    expect(button.textContent).toBe(sizers)
    fireEvent.click(button)
    expect(fake.api.stop).toHaveBeenCalledTimes(1)
    expect(fake.api.start).toHaveBeenCalledTimes(1)
  })

  it('offers to pause only what is being recorded, and then to go on', async () => {
    await open()
    const pause = screen.getByTestId('recorder-pause')
    expect(pause).toBeDisabled()
    set({ phase: 'recording' })
    expect(pause).toHaveAccessibleName('Pausar')
    fireEvent.click(pause)
    expect(fake.api.pause).toHaveBeenCalledTimes(1)
    set({ phase: 'paused' })
    expect(pause).toHaveAccessibleName('Seguir')
    fireEvent.click(pause)
    expect(fake.api.resume).toHaveBeenCalledTimes(1)
    expect(fake.api.pause).toHaveBeenCalledTimes(1)
    expect(words('recorder-toggle')).toBe('Parar')
  })

  // Nothing is in the file yet, so there is nothing to pause, only to give up.
  it('waits for the sound with the button that stops', async () => {
    await open()
    set({ phase: 'waiting' })
    expect(screen.getByRole('img')).toHaveAccessibleName('Esperando a que suene')
    expect(text('recorder-time')).toBe('0:00')
    expect(text('recorder-format')).toBe('Esperando a que suene')
    expect(line.getState().announcements.at(-1)?.text).toBe('Esperando a que suene')
    expect(screen.getByTestId('recorder-input')).toBeDisabled()
    expect(screen.getByTestId('recorder-options')).toBeDisabled()
    expect(screen.getByTestId('recorder-pause')).toBeDisabled()
    levels([0.1, 0.1], 0)
    const [fill] = screen.getAllByTestId('recorder-meter-fill')
    expect(fill.style.transform).not.toBe('scaleX(0)')
    expect(words('recorder-toggle')).toBe('Parar')
    fireEvent.click(screen.getByTestId('recorder-toggle'))
    expect(fake.api.stop).toHaveBeenCalledTimes(1)
    expect(fake.api.start).not.toHaveBeenCalled()
    set({ phase: 'recording' })
    expect(text('recorder-format')).toBe('WAV · 24 bits · 44,1 kHz')
  })

  it('leaves the input alone while it records', async () => {
    await open()
    expect(screen.getByTestId('recorder-input')).toBeEnabled()
    set({ phase: 'recording' })
    expect(screen.getByTestId('recorder-input')).toBeDisabled()
  })

  it('chooses another pair', async () => {
    await open()
    fireEvent.click(screen.getByTestId('recorder-input'))
    fireEvent.click(screen.getAllByRole('option')[2])
    expect(fake.api.choose).toHaveBeenCalledExactlyOnceWith('mixer', 2)
  })

  it('cannot start before there is an input to listen to', async () => {
    await open({ phase: 'off', rate: 0 })
    expect(screen.getByTestId('recorder-toggle')).toBeDisabled()
  })
})

describe('what it tells', () => {
  it('says whether it records or waits in a pause, in words for who cannot see the dot', async () => {
    await open()
    expect(screen.queryByRole('img')).toBeNull()
    set({ phase: 'recording' })
    expect(screen.getByRole('img')).toHaveAccessibleName('Grabando')
    set({ phase: 'paused' })
    expect(screen.getByRole('img')).toHaveAccessibleName('En pausa')
  })

  it('runs the time with the levels, and back to zero when a recording comes to nothing', async () => {
    await open()
    expect(text('recorder-time')).toBe('0:00')
    set({ phase: 'recording' })
    levels([0, 0], 252)
    expect(text('recorder-time')).toBe('4:12')
    set({ phase: 'off', seconds: 0, problem: 'device' })
    expect(text('recorder-time')).toBe('0:00')
  })

  // The answer about the state can come after levels that are newer than it.
  it('does not go back in time when it opens over a recording', async () => {
    fake = createFakeRecorder({ phase: 'recording', seconds: 12 })
    installApi({ recorder: fake.api, platform: 'darwin' })
    render(WINDOW)
    levels([0.5, 0.5], 14)
    await act(async () => {})
    expect(text('recorder-time')).toBe('0:14')
  })

  it('describes the file with the rate the input really has', async () => {
    await open()
    expect(text('recorder-format')).toBe('WAV · 24 bits · 44,1 kHz')
    set({ rate: 96_000 })
    expect(text('recorder-format')).toBe('WAV · 24 bits · 96 kHz')
    // Half of it would move when the rate comes.
    set({ rate: 0 })
    expect(text('recorder-format')).toBe('')
  })

  it('moves one level for each side of the chosen pair', async () => {
    await open({ pair: 1 })
    levels([1, 1, 1, 0.001])
    const fills = within(screen.getByTestId('recorder-levels')).getAllByTestId(
      'recorder-meter-fill',
    )
    expect(fills.map((f) => f.style.transform)).toEqual(['scaleX(1)', 'scaleX(0)'])
  })

  // It goes to both sides of the file.
  it('moves both with an input of one channel', async () => {
    await open({ inputs: [{ ...MIXER, channels: 1 }] })
    levels([1])
    const fills = within(screen.getByTestId('recorder-levels')).getAllByTestId(
      'recorder-meter-fill',
    )
    expect(fills.map((f) => f.style.transform)).toEqual(['scaleX(1)', 'scaleX(1)'])
  })

  it('shows the highest peak so far and not the one of now', async () => {
    await open()
    levels([0.1, 0.1], 0, 0.5)
    expect(text('recorder-peak')).toBe('-6,0 dB')
  })

  it('marks a clip with its shape and its word until it is pressed', async () => {
    await open({ phase: 'recording' })
    expect(screen.queryByTestId('recorder-clipped')).toBeNull()
    set({ clipped: true })
    const mark = screen.getByTestId('recorder-clipped')
    expect(mark).toHaveTextContent('Satura')
    expect(within(mark).getByTestId('recorder-clip-mark')).toHaveAttribute('data-shape', 'square')
    fireEvent.click(mark)
    expect(fake.api.clearClip).toHaveBeenCalledTimes(1)
    set({ clipped: false })
    expect(screen.queryByTestId('recorder-clipped')).toBeNull()
  })

  // Not to the button that stops, where a second Return would end the recording.
  it('keeps the keyboard in the window when the mark it cleared goes', async () => {
    await open({ phase: 'recording', clipped: true })
    screen.getByTestId('recorder-clipped').focus()
    set({ clipped: false })
    expect(document.activeElement).not.toBe(document.body)
    expect(screen.getByTestId('recorder-modal')).toContainElement(
      document.activeElement as HTMLElement,
    )
    expect(screen.getByTestId('recorder-toggle')).not.toHaveFocus()
  })

  it('says out loud that it records and that it clips', async () => {
    await open()
    const said = () => line.getState().announcements.at(-1)?.text
    set({ phase: 'recording' })
    expect(said()).toBe('Grabando')
    set({ clipped: true })
    expect(said()).toBe('Satura')
    set({ clipped: false })
    set({ clipped: true })
    expect(
      line
        .getState()
        .announcements.slice(-2)
        .map((a) => a.text),
    ).toEqual(['Satura', 'Satura'])
  })
})

describe('what goes wrong', () => {
  // The recording goes on, so its levels stay in sight.
  it('says the recording is not in the folder that was chosen, and goes on', async () => {
    await open({ phase: 'recording' })
    expect(screen.queryByTestId('recorder-notice')).toBeNull()
    set({ notice: 'folder' })
    const said = 'No se puede usar tu carpeta. Va a la de siempre'
    expect(screen.getByTestId('recorder-notice')).toHaveTextContent(said)
    expect(line.getState().announcements.at(-1)?.text).toBe(said)
    expect(screen.getByTestId('recorder-levels')).toBeInTheDocument()
  })

  it.each([
    ['permission', 'Surco no tiene permiso para usar el micrófono'],
    ['noInputs', 'No hay ninguna entrada de audio conectada'],
    ['device', 'La entrada no responde. Comprueba que está conectada'],
    ['write', 'El disco no deja escribir. Comprueba que queda espacio'],
    ['missing', 'La grabadora no arranca. Vuelve a instalar Surco'],
  ] as const)('says %s in the place of the levels, and out loud', async (problem, said) => {
    await open({ phase: 'off', problem })
    expect(screen.queryByTestId('recorder-levels')).toBeNull()
    expect(screen.getByTestId('recorder-problem')).toHaveTextContent(said)
    expect(line.getState().announcements.at(-1)?.text).toBe(said)
  })

  it.each([
    ['darwin', 'Abrir Ajustes del Sistema'],
    ['win32', 'Abrir Configuración'],
  ] as const)(
    'opens the privacy settings of %s, only for the permission',
    async (platform, name) => {
      await open({ phase: 'off', problem: 'permission' }, platform)
      const button = screen.getByTestId('recorder-privacy')
      expect(button).toHaveTextContent(name)
      fireEvent.click(button)
      expect(fake.api.openPrivacy).toHaveBeenCalledTimes(1)
      set({ problem: 'noInputs' })
      expect(screen.queryByTestId('recorder-privacy')).toBeNull()
    },
  )

  // A folder that could not be made, with the input still there: the next try may go well.
  it('can try again after a failure that leaves the input listening', async () => {
    await open({ phase: 'listening', problem: 'write' })
    expect(screen.getByTestId('recorder-toggle')).toBeEnabled()
  })
})

class FakeAudio extends EventTarget {
  currentTime = 0
  paused = true
  onloadedmetadata: (() => void) | null = null
  constructor(readonly src: string) {
    super()
    audios.push(this)
  }
  play = vi.fn(async () => {})
  pause = vi.fn()
  load = vi.fn()
  removeAttribute = vi.fn()
  setSinkId = vi.fn(async () => {})
}
let audios: FakeAudio[] = []

describe('once it is stopped', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(2027, 0, 1, 21, 0), toFake: ['Date'] })
    audios = []
    vi.stubGlobal('Audio', FakeAudio)
    // jsdom has none, and without it no pointer says where it is.
    vi.stubGlobal('PointerEvent', MouseEvent)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  const name = (): HTMLInputElement => screen.getByTestId('recorder-name')
  const PROPOSED = 'Grabación 1 ene 2027'

  // Return, pressed again by habit, must not choose what to do with the recording.
  it('takes the focus that Parar had, and to no button', async () => {
    await open({ phase: 'recording' })
    screen.getByTestId('recorder-toggle').focus()
    set(finished())
    expect(screen.queryByTestId('recorder-toggle')).toBeNull()
    expect(screen.queryByTestId('recorder-pause')).toBeNull()
    expect(document.activeElement).not.toBe(document.body)
    expect(document.activeElement?.tagName).toBe('DIV')
    expect(screen.getByTestId('recorder-modal')).toContainElement(
      document.activeElement as HTMLElement,
    )
  })

  it('says how long it is and what it is made of', async () => {
    await open(finished())
    expect(text('recorder-time')).toBe('1:15')
    expect(text('recorder-format')).toBe('WAV · 24 bits · 44,1 kHz')
    // The input goes on being listened to, and it is not this.
    levels([0.1, 0.1], 0, 0.9)
    expect(text('recorder-time')).toBe('1:15')
  })

  it('offers a name and gives the one written', async () => {
    await open(finished())
    expect(name().value).toBe(PROPOSED)
    expect(name()).toHaveAccessibleName('Nombre')
    expect(onName).toHaveBeenLastCalledWith('/r.wav', PROPOSED)
    fireEvent.change(name(), { target: { value: '  Warehouse  ' } })
    // For who closes the window without any of its buttons.
    expect(onName).toHaveBeenLastCalledWith('/r.wav', 'Warehouse')
    fireEvent.click(screen.getByTestId('recorder-split'))
    expect(onFinish).toHaveBeenCalledExactlyOnceWith('Warehouse', 'split')
  })

  it('keeps the name it offered when it is left empty', async () => {
    await open(finished())
    fireEvent.change(name(), { target: { value: '   ' } })
    expect(onName).toHaveBeenLastCalledWith('/r.wav', PROPOSED)
    fireEvent.click(screen.getByTestId('recorder-add'))
    expect(onFinish).toHaveBeenCalledExactlyOnceWith(PROPOSED, 'add')
  })

  it('goes on to split it with Return in the name, but not while a word is composed', async () => {
    await open(finished())
    fireEvent.keyDown(name(), { key: 'Enter', isComposing: true })
    expect(onFinish).not.toHaveBeenCalled()
    fireEvent.keyDown(name(), { key: 'Enter' })
    expect(onFinish).toHaveBeenCalledExactlyOnceWith(PROPOSED, 'split')
  })

  it('plays it from where the wave is pressed, and stops with the window', async () => {
    const { unmount } = await open(finished())
    const wave = screen.getByTestId('waveform')
    wave.setPointerCapture = vi.fn()
    wave.getBoundingClientRect = () => ({ left: 0, width: 755 }) as DOMRect
    fireEvent.pointerDown(wave, { clientX: 300 })
    fireEvent.pointerUp(wave)
    const hear = screen.getByTestId('recorder-hear')
    expect(hear).toHaveAccessibleName('Oír la grabación')
    fireEvent.click(hear)
    expect(hear).toHaveAttribute('aria-pressed', 'true')
    act(() => audios[0].onloadedmetadata?.())
    expect(audios[0].src).toContain('r.wav')
    expect(audios[0].currentTime).toBeCloseTo(30)
    expect(audios[0].play).toHaveBeenCalledTimes(1)
    audios[0].pause.mockClear()
    unmount()
    expect(audios[0].pause).toHaveBeenCalled()
  })

  it('asks before it throws it away, and Escape only answers that', async () => {
    await open(finished())
    fireEvent.click(screen.getByTestId('recorder-discard'))
    expect(fake.api.discard).not.toHaveBeenCalled()
    expect(screen.getByTestId('confirm-message')).toHaveTextContent('Va a la papelera')
    expect(screen.getByTestId('confirm-ok')).toHaveAttribute('data-destructive', 'true')
    const behind = vi.fn()
    window.addEventListener('keydown', behind)
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    window.removeEventListener('keydown', behind)
    expect(behind).not.toHaveBeenCalled()
    expect(screen.queryByTestId('confirm-message')).toBeNull()
    expect(fake.api.discard).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId('recorder-discard'))
    await act(async () => fireEvent.click(screen.getByTestId('confirm-ok')))
    expect(fake.api.discard).toHaveBeenCalledTimes(1)
    expect(onFinish).not.toHaveBeenCalled()
  })

  // Windows throws away no file that somebody has open.
  it('stops playing it before it throws it away', async () => {
    await open(finished())
    fireEvent.click(screen.getByTestId('recorder-hear'))
    fireEvent.click(screen.getByTestId('recorder-discard'))
    let held = true
    vi.mocked(fake.api.discard).mockImplementation(async () => {
      held = audios[0].removeAttribute.mock.calls.length === 0
    })
    await act(async () => fireEvent.click(screen.getByTestId('confirm-ok')))
    expect(fake.api.discard).toHaveBeenCalledTimes(1)
    expect(held).toBe(false)
  })

  it('goes back to recording once it is thrown away, with the keyboard in the window', async () => {
    await open(finished())
    fireEvent.click(screen.getByTestId('recorder-discard'))
    vi.mocked(fake.api.discard).mockImplementation(async () => {
      fake.set({ phase: 'listening', recording: null, seconds: 0 })
    })
    await act(async () => fireEvent.click(screen.getByTestId('confirm-ok')))
    expect(screen.getByTestId('recorder-toggle')).toBeEnabled()
    expect(screen.getByTestId('recorder-modal')).toContainElement(
      document.activeElement as HTMLElement,
    )
  })

  // A network disk can have no trash.
  it('says beside its button that it could not be thrown away, and keeps offering what to do with it', async () => {
    await open(finished())
    set({ going: 'notDiscarded' })
    const said = 'No se ha podido mover a la papelera'
    expect(text('recorder-discard-note')).toBe(said)
    expect(line.getState().announcements.at(-1)?.text).toBe(said)
    for (const id of ANSWERS) expect(screen.getByTestId(id)).toBeEnabled()
  })

  // Its file may be gone the next moment, and added then it would be a row with nothing behind.
  it.each(['naming', 'discarding', 'discardingLate'] as const)(
    'takes no other answer while it is %s',
    async (going) => {
      await open(finished())
      screen.getByTestId('recorder-discard').focus()
      set({ going })
      for (const id of ANSWERS) expect(screen.getByTestId(id)).toBeDisabled()
      fireEvent.keyDown(name(), { key: 'Enter' })
      expect(onFinish).not.toHaveBeenCalled()
      // The button that had the keyboard no longer takes it.
      expect(screen.getByTestId('recorder-modal')).toContainElement(
        document.activeElement as HTMLElement,
      )
    },
  )

  it('says that it is still on its way when the disk takes long, and not that it failed', async () => {
    await open(finished())
    set({ going: 'discarding' })
    expect(screen.queryByTestId('recorder-discard-note')).toBeNull()
    set({ going: 'discardingLate' })
    expect(text('recorder-discard-note')).toBe('Aún va camino de la papelera')
    expect(line.getState().announcements.at(-1)?.text).toBe('Aún va camino de la papelera')
  })

  // The room under the name holds two rows of two.
  it('never has more than four things to say under the name', async () => {
    await open({
      ...finished({ why: 'write', lost: 13_230, overloads: 2, bits: 16 }),
      notice: 'folder',
      going: 'notDiscarded',
    })
    expect(screen.getAllByTestId('recorder-note')).toHaveLength(4)
    expect(screen.getByTestId('recorder-notes')).not.toContainElement(
      screen.getByTestId('recorder-discard-note'),
    )
  })

  it('says nothing when all went well', async () => {
    await open(finished())
    expect(screen.getByTestId('recorder-notes')).toBeEmptyDOMElement()
  })

  it('says what went wrong with it, and out loud', async () => {
    await open({ phase: 'recording' })
    set({
      ...finished({ why: 'device', lost: 13_230, bits: 16 }),
      problem: 'device',
      notice: 'folder',
    })
    const said = [
      'Se ha parado al desconectarse la entrada',
      'Falta sonido, 0,3 s en total',
      'Solo han llegado 16 bits',
      'No se puede usar tu carpeta. Va a la de siempre',
    ]
    const notes = screen.getAllByTestId('recorder-note')
    expect(notes.map((n) => n.textContent)).toEqual(said)
    expect(text('recorder-format')).toBe('WAV · 16 bits · 44,1 kHz')
    expect(line.getState().announcements.at(-1)?.text).toBe(said.join('. '))
  })
})

// Its own exit lasts a moment, and by then the recorder is already listening again.
it('leaves as it was, without showing the recorder behind on its way out', async () => {
  fake = createFakeRecorder(finished())
  installApi({ recorder: fake.api })
  const at = (isOpen: boolean) => (
    <QueryClientProvider client={createQueryClient()}>
      <ModalExit>
        {isOpen && <RecorderModal onClose={onClose} onFinish={onFinish} onName={onName} />}
      </ModalExit>
    </QueryClientProvider>
  )
  const { rerender } = render(at(true))
  await act(async () => {})
  fireEvent.pointerDown(document.body)
  rerender(at(false))
  set({ phase: 'listening', recording: null })
  expect(screen.getByTestId('recorder-split')).toBeInTheDocument()
  expect(screen.queryByTestId('recorder-toggle')).toBeNull()
})
