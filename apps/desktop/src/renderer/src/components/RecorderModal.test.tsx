// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RecorderState } from '../../../shared/recorder'
import i18n from '../i18n'
import { ActionLineContext, createActionLineStore } from '../lib/actionLine'
import { installApi } from '../test/api'
import { createFakeRecorder, MIXER } from '../test/fakeRecorder'
import { RecorderModal } from './RecorderModal'

let fake: ReturnType<typeof createFakeRecorder>
const onClose = vi.fn()
const line = createActionLineStore()

async function open(initial: Partial<RecorderState> = {}, platform: NodeJS.Platform = 'darwin') {
  fake = createFakeRecorder(initial)
  installApi({ recorder: fake.api, platform })
  const view = render(
    <ActionLineContext value={line}>
      <RecorderModal onClose={onClose} />
    </ActionLineContext>,
  )
  await act(async () => {})
  return view
}
const set = (patch: Partial<RecorderState>): void => act(() => fake.set(patch))
const levels = (...args: Parameters<typeof fake.levels>): void => act(() => fake.levels(...args))
const text = (id: string): string | null => screen.getByTestId(id).textContent
const words = (id: string): string | undefined =>
  screen.getByTestId(id).querySelector('[data-shown="true"]')?.textContent?.trim()

beforeEach(async () => {
  onClose.mockClear()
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

  // What to do with the recording is the view that takes this place.
  it('keeps the last time once it is stopped, with its buttons off', async () => {
    await open()
    set({ phase: 'recording' })
    levels([0.5, 0.5], 75.4)
    set({
      phase: 'done',
      seconds: 75.5,
      recording: {
        path: '/r.wav',
        rate: 44_100,
        seconds: 75.5,
        bits: 24,
        peak: 0.5,
        clips: 0,
        lost: 0,
        overloads: 0,
        why: 'asked',
      },
    })
    // The input goes on being listened to, from zero.
    levels([0.1, 0.1], 0, 0.9)
    expect(text('recorder-time')).toBe('1:15')
    expect(text('recorder-peak')).toBe('-6,0 dB')
    expect(screen.getByTestId('recorder-toggle')).toBeDisabled()
    expect(screen.getByTestId('recorder-pause')).toBeDisabled()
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
    render(
      <ActionLineContext value={line}>
        <RecorderModal onClose={onClose} />
      </ActionLineContext>,
    )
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
