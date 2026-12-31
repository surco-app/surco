// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { type QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type React from 'react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WaveformResult } from '../../../shared/types'
import { resetEditorSections, useMaximizedSection } from '../hooks/useEditorSections'
import { waveformOptions } from '../hooks/useWaveform'
import i18n from '../i18n'
import { resetAudioOutput, setAudioOutput } from '../lib/audioOutput'
import { stopAuditionsOf } from '../lib/auditionHolds'
import { resetEditorPlace } from '../lib/editorPlace'
import { createQueryClient } from '../lib/queryClient'
import { runKeyClaim } from '../lib/spaceClaim'
import { drawWaveform } from '../lib/waveform'

// TrimSection reads window.api.platform (isMacOS) at module scope; install a stub
// before importing it.
vi.hoisted(() => {
  ;(globalThis.window as unknown as { api: unknown }).api = { platform: 'darwin' }
})

import type { TrackItem } from '../types'
import { TrimSection } from './TrimSection'

const TRACK = { inputPath: '/in/track.wav', meta: { title: 'Dusty' } } as TrackItem

// jsdom has no canvas 2D context, so the real drawer bails early anyway; spying on it
// is what lets a test assert WHICH slice of the decoded peaks the lane asked for.
vi.mock('../lib/waveform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/waveform')>()),
  drawWaveform: vi.fn(),
}))

afterEach(() => {
  cleanup()
  resetEditorSections()
})

// 100 s track with 10 s of surface noise on each side of the music: the detector
// (pad 0.3 s) should suggest cutting ~9.7 s from the start and ~9.7 s from the end.
function noisyEndsWave(): WaveformResult {
  const peaks = Array.from({ length: 200 }, (_, i) => (i >= 20 && i < 180 ? 0.3 : 0.0005))
  return { peaks, rms: peaks, durationSec: 100 }
}

function musicOnlyWave(): WaveformResult {
  const peaks = Array.from({ length: 200 }, () => 0.3)
  return { peaks, rms: peaks, durationSec: 100 }
}

const play = vi.fn()
const pause = vi.fn()
const audios: {
  onloadedmetadata: (() => void) | null
  ontimeupdate: (() => void) | null
  currentTime: number
  setSinkId: ReturnType<typeof vi.fn>
}[] = []

let client: QueryClient
beforeEach(() => {
  resetEditorPlace()
  play.mockReset().mockResolvedValue(undefined)
  pause.mockReset()
  audios.length = 0
  resetAudioOutput()
  // jsdom has no audio pipeline; the audition only needs seek/play/pause and the
  // loadedmetadata hook the component waits on before seeking.
  vi.stubGlobal(
    'Audio',
    class {
      onloadedmetadata: (() => void) | null = null
      ontimeupdate: (() => void) | null = null
      onended: (() => void) | null = null
      currentTime = 0
      play = play
      pause = pause
      removeAttribute = vi.fn()
      load = vi.fn()
      setSinkId = vi.fn(async (_id: string) => {})
      constructor() {
        audios.push(this)
      }
    },
  )
  client = createQueryClient()
  ;(window as unknown as { api: unknown }).api = {
    waveform: vi.fn().mockResolvedValue(noisyEndsWave()),
    cancelAnalysis: vi.fn(),
    peekAnalysis: vi.fn().mockResolvedValue(null),
    // The magnet's precision pass; null keeps tests on the coarse onsets.
    waveformWindow: vi.fn().mockResolvedValue(null),
  }
})

function section(over: Partial<React.ComponentProps<typeof TrimSection>> = {}): React.JSX.Element {
  return (
    <QueryClientProvider client={client}>
      <TrimSection
        value={undefined}
        open
        onToggle={() => {}}
        onChange={() => {}}
        inputPath="/in/track.wav"
        item={TRACK}
        format="aiff"
        {...over}
      />
    </QueryClientProvider>
  )
}

describe('TrimSection', () => {
  it('lets the lanes grow with the window once the section is maximized, redrawn at that height', async () => {
    function Maximize(): React.JSX.Element {
      const { setMaximized } = useMaximizedSection()
      return (
        <button type="button" data-testid="maximize-trim" onClick={() => setMaximized('trim')} />
      )
    }
    render(
      <>
        <Maximize />
        {section({ open: true })}
      </>,
    )
    const lane = await screen.findByTestId('trim-lane-start', undefined, { timeout: 3000 })
    expect(lane).toHaveAttribute('height', '96')
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(500)
    act(() => screen.getByTestId('maximize-trim').click())
    const tall = screen.getByTestId('trim-lane-start')
    expect(Number(tall.getAttribute('height'))).toBeGreaterThan(96)
    vi.restoreAllMocks()
  })

  it('draws a wave already decoded on disk before its live probe answers', async () => {
    const api = window as unknown as {
      api: { waveform: unknown; peekAnalysis: unknown; cancelAnalysis: unknown }
    }
    api.api.waveform = vi.fn(() => new Promise(() => {}))
    api.api.cancelAnalysis = vi.fn()
    api.api.peekAnalysis = vi.fn(async (family: string) =>
      family === 'waveform' ? noisyEndsWave() : null,
    )
    render(section())
    expect(await screen.findByTestId('trim-lane-start')).toBeInTheDocument()
  })

  // Every other editor section folds through SectionBody, which tweens the height over
  // 240 ms and keeps the children mounted through the collapse. This one used to render
  // its body inline, so it was the one section that snapped open and shut — jarring
  // precisely where the user opens and closes most while trimming.
  it('folds through the shared animated body, like every other section', async () => {
    const { rerender } = render(section({ open: true }))
    await screen.findByTestId('trim-lane-start', undefined, { timeout: 3000 })
    rerender(section({ open: false }))
    // Mid-collapse the lanes are still in the tree: that is what makes the shrink visible
    // instead of the panel vanishing on the first frame.
    expect(screen.queryByTestId('trim-lane-start')).not.toBeNull()
  })

  it('shows the loading skeleton immediately on open, before the wave decodes', () => {
    // A waveform that never resolves, so the only thing that can be on screen is the
    // pre-decode loading state.
    ;(window as unknown as { api: { waveform: unknown } }).api.waveform = vi
      .fn()
      .mockReturnValue(new Promise(() => {}))
    render(section())
    // The two-lane placeholder: a START and an END wave, mirroring the split layout.
    expect(screen.getByTestId('trim-skeleton')).toBeInTheDocument()
    const start = screen.getByTestId('trim-loading-start')
    const end = screen.getByTestId('trim-loading-end')
    expect(start).toBeInTheDocument()
    expect(end).toBeInTheDocument()
  })

  it('fades the waves, their handles and their controls in while the wave boxes stay put, so the field the skeleton already showed does not blink', async () => {
    let decoded: (wave: WaveformResult) => void = () => {}
    ;(window as unknown as { api: { waveform: unknown } }).api.waveform = vi.fn(
      () =>
        new Promise((resolve) => {
          decoded = resolve
        }),
    )
    render(section())
    screen.getByTestId('trim-skeleton')
    await act(async () => decoded(noisyEndsWave()))
    await screen.findByTestId('trim-lanes')
    expect(screen.getByTestId('trim-lane-start')).toHaveAttribute('data-arriving')
    expect(screen.getByTestId('trim-lane-end')).toHaveAttribute('data-arriving')
    expect(screen.getByTestId('trim-overlay-start')).toHaveAttribute('data-arriving')
    expect(screen.getByTestId('trim-controls-start')).toHaveAttribute('data-arriving')
    expect(screen.getByTestId('trim-lanes')).not.toHaveAttribute('data-arriving')
  })

  it('shows a wave already decoded at once, since no skeleton stood in for it', () => {
    client.setQueryData(waveformOptions('/in/track.wav', 'urgent').queryKey, noisyEndsWave())
    render(section())
    expect(screen.getByTestId('trim-lane-start')).not.toHaveAttribute('data-arriving')
  })

  // The detection only suggests — nothing is staged until a scissors marker is
  // clicked, and each side stages alone, so "only the end" is one click.
  it('stages each side from its scissors marker', async () => {
    const onChange = vi.fn()
    render(section({ onChange }))
    const start = await screen.findByTestId('trim-apply-start', undefined, { timeout: 3000 })
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.click(start)
    expect(onChange).toHaveBeenCalledWith({ startSec: 9.9 })
    fireEvent.click(screen.getByTestId('trim-apply-end'))
    expect(onChange).toHaveBeenCalledWith({ endSec: 90.1 })
    // A suggestion hugging the track edge must keep its button reachable: the
    // center clamps a half-button inside the strip instead of clipping under
    // the edge handle.
    expect(screen.getByTestId('trim-apply-end').style.left).toContain('clamp(')
  })

  // The scissors are an aimed placement. Zoomed out, the drag-edge snap (2 % of the lane)
  // swallowed a short head silence, so the click staged nothing and said nothing.
  it('stages a short detected cut from its scissors even zoomed all the way out', async () => {
    const peaks = Array.from({ length: 200 }, (_, i) => (i >= 3 ? 0.3 : 0.0005))
    ;(window.api as unknown as { waveform: ReturnType<typeof vi.fn> }).waveform.mockResolvedValue({
      peaks,
      rms: peaks,
      durationSec: 100,
    })
    const onChange = vi.fn()
    render(section({ onChange }))
    const start = await screen.findByTestId('trim-apply-start', undefined, { timeout: 3000 })
    act(() => {
      runKeyClaim('trim-start-zoom-out', {})
    })
    act(() => {
      runKeyClaim('trim-start-zoom-out', {})
    })
    fireEvent.click(start)
    expect(onChange).toHaveBeenCalledWith({ startSec: expect.any(Number) })
  })

  // Applying the detection fills in what is still uncut. Replacing the whole range threw
  // away an end the user had just placed by hand.
  it('applies the detection without overwriting a cut placed by hand', async () => {
    const onChange = vi.fn()
    render(section({ value: { endSec: 80 }, onChange }))
    await screen.findByTestId('trim-apply-start', undefined, { timeout: 3000 })
    act(() => {
      runKeyClaim('trim-apply', {})
    })
    expect(onChange).toHaveBeenLastCalledWith({ startSec: 9.9, endSec: 80 })
  })

  // A file that cannot be decoded (moved, damaged) resolves no wave. Read as "still
  // loading", the skeleton pulsed forever and the section never said why.
  it('says the wave could not be read instead of loading forever', async () => {
    ;(window.api as unknown as { waveform: ReturnType<typeof vi.fn> }).waveform.mockResolvedValue(
      null,
    )
    render(section())
    expect(
      await screen.findByTestId('trim-wave-failed', undefined, { timeout: 3000 }),
    ).toHaveTextContent('The waveform of this track could not be read')
  })

  it('says there is nothing to cut when the track starts and ends on music', async () => {
    ;(window as unknown as { api: { waveform: unknown } }).api.waveform = vi
      .fn()
      .mockResolvedValue(musicOnlyWave())
    render(section())
    expect(await screen.findByText('No leading or trailing silence detected.')).toBe(
      screen.getByTestId('trim-line'),
    )
    expect(screen.queryByTestId('trim-line-action')).not.toBeInTheDocument()
    expect(screen.queryByTestId('trim-apply-start')).not.toBeInTheDocument()
  })

  // The whole point of the section: it shows the two places a trim ever happens —
  // the head and the tail — already framed on the cut, so nobody has to zoom and
  // scrub a ten-minute track to reach a spot the detector already found.
  it('frames each lane on its own cut instead of showing the whole track', async () => {
    render(section({ value: { startSec: 9.7, endSec: 90.3 } }))
    // Default context is ±5 s, so the head lane spans 4.7–14.7 s and the tail
    // lane 85.3–95.3 s. The minutes in between are never drawn.
    expect(
      await screen.findByTestId('trim-lane-start', undefined, { timeout: 3000 }),
    ).toHaveAttribute('data-window', '4.70-14.70')
    expect(screen.getByTestId('trim-lane-end')).toHaveAttribute('data-window', '85.30-95.30')
    expect(screen.getByTestId('trim-lane-start')).toBeInTheDocument()
    expect(screen.getByTestId('trim-lane-end')).toBeInTheDocument()
  })

  // With no cut staged, the lanes frame what the DETECTOR found — so opening the
  // section already shows the silence it is telling you about.
  it('frames the lanes on the detected silence when nothing is staged yet', async () => {
    render(section())
    // With nothing staged the handle sits on the track's own edge (0 s), so the
    // window slides to hold it — which also keeps the suggestion at 9.9 s, and its
    // scissors, inside the lane where they can actually be clicked.
    expect(
      await screen.findByTestId('trim-lane-start', undefined, { timeout: 3000 }),
    ).toHaveAttribute('data-window', '0.00-10.00')
    expect(screen.getByTestId('trim-lane-end')).toHaveAttribute('data-window', '90.00-100.00')
  })

  // El caso que reportó el usuario con una captura: corte en 0,412 s y lupa a
  // ±0,25 s. La ventana se colocaba desde el foco viejo y se topaba con el inicio
  // de la pista (no puede empezar en negativo), así que salía 0,000–0,500 y el
  // corte quedaba al 82% — casi todo el contexto era el silencio de la izquierda y
  // el ataque del golpe quedaba pegado al borde derecho, medio fuera. Cortando así
  // es facilísimo pasarse y comerse el primer bombo. El corte tiene que quedar
  // centrado siempre que la pista dé margen para ello.
  // El lag que el usuario notó paneando: keepPreviousData mantiene en pantalla la
  // onda de la ventana ANTERIOR mientras se decodifica la nueva, y el carril la
  // dibujaba a lo ancho como si fuera la nueva. La línea del corte se movía al
  // instante y la onda se quedaba atrás hasta pegar un salto al llegar los datos.
  // Los datos vienen sellados con el tramo que cubren de verdad (startSec/durSec),
  // así que el dibujado tiene que mapearlos por ese sello — es justo lo que avisa el
  // comentario de useWaveformWindow.
  it('draws stale window data over the stretch it really covers', async () => {
    // Datos de 0–1 s entregados cuando el carril ya mira 0.5–1.5 s: sólo la segunda
    // mitad de esos picos cae en la ventana visible.
    const stale = {
      peaks: Array.from({ length: 100 }, () => 0.5),
      rms: Array.from({ length: 100 }, () => 0.4),
      startSec: 0,
      durSec: 1,
    }
    ;(window as unknown as { api: { waveformWindow: unknown } }).api.waveformWindow = vi
      .fn()
      .mockResolvedValue(stale)
    vi.mocked(drawWaveform).mockClear()
    render(section({ value: { startSec: 1 } }))
    await screen.findByTestId('trim-lane-start', undefined, { timeout: 3000 })

    await vi.waitFor(() => {
      const withStale = vi
        .mocked(drawWaveform)
        .mock.calls.filter((c) => (c[1] as number[])?.length === 100)
      expect(withStale.length).toBeGreaterThan(0)
      // Mapeado por el sello: no puede pintarse el array entero como si cubriera la
      // ventana pedida, porque no la cubre.
      const opts = withStale.at(-1)?.[2] as { window?: { from: number; to: number } }
      expect(opts?.window).toBeDefined()
    })
  })

  // Mirar la onda alrededor del corte sin moverlo: dos dedos en horizontal (o la
  // rueda lateral) desplazan la ventana. Se eligió este gesto justo porque el
  // arrastre sobre el carril YA coloca el corte — cualquier cosa que compartiera el
  // botón izquierdo se arriesgaba a mover el corte al intentar mirar.
  // Paneando lejos del corte, el handle se quedaba clavado al borde del carril: una
  // línea pegada al filo que parece decir "el corte está aquí" cuando el corte está
  // fuera de plano. El usuario lo vio al panear a la izquierda — la línea se plantaba
  // en el borde y sólo volvía a moverse cuando el corte reentraba en la ventana.
  // Fuera de plano no se pinta: la ausencia dice la verdad, un borde no.
  it('hides the cut line when the pan leaves the cut off screen', async () => {
    render(section({ value: { startSec: 9.7 } }))
    await screen.findByTestId('trim-handle-start', undefined, { timeout: 3000 })

    for (let i = 0; i < 10; i++) {
      fireEvent.wheel(screen.getByTestId('trim-overlay-start'), { deltaX: 300, deltaY: 0 })
    }

    const [from] = (screen.getByTestId('trim-lane-start').getAttribute('data-window') ?? '')
      .split('-')
      .map(Number)
    // Sanidad: el paneo llegó de verdad más allá del corte.
    expect(from).toBeGreaterThan(9.7)
    expect(screen.queryByTestId('trim-handle-start')).not.toBeInTheDocument()
  })

  // Sin corte puesto la línea está en el filo de la pista, y desde la tira de la canción se
  // llega lejos de él de un solo gesto.
  it('hides the line of an uncut end too when the lane is taken away from it', async () => {
    render(section())
    expect(await screen.findByTestId('trim-handle-start')).toBeInTheDocument()
    for (let i = 0; i < 10; i++) {
      fireEvent.wheel(screen.getByTestId('trim-overlay-start'), { deltaX: 300, deltaY: 0 })
    }
    expect(screen.queryByTestId('trim-handle-start')).not.toBeInTheDocument()
  })

  // El mismo comportamiento en el carril de la cola: Lane se instancia dos veces
  // (start y end), así que el arreglo es compartido por construcción — pero eso hay
  // que comprobarlo, no deducirlo. Aquí se panea hacia la izquierda, alejándose del
  // corte de fin, que es el sentido contrario al del carril de cabeza.
  it('hides the end cut line too when the pan leaves it off screen', async () => {
    render(section({ value: { endSec: 90.3 } }))
    await screen.findByTestId('trim-handle-end', undefined, { timeout: 3000 })

    for (let i = 0; i < 10; i++) {
      fireEvent.wheel(screen.getByTestId('trim-overlay-end'), { deltaX: -300, deltaY: 0 })
    }

    const [, to] = (screen.getByTestId('trim-lane-end').getAttribute('data-window') ?? '')
      .split('-')
      .map(Number)
    expect(to).toBeLessThan(90.3)
    expect(screen.queryByTestId('trim-handle-end')).not.toBeInTheDocument()
  })

  it('pans the lane with a horizontal wheel without touching the cut', async () => {
    const onChange = vi.fn()
    render(section({ value: { startSec: 9.7 }, onChange }))
    await screen.findByTestId('trim-lane-start', undefined, { timeout: 3000 })
    const before = screen.getByTestId('trim-lane-start').getAttribute('data-window')

    fireEvent.wheel(screen.getByTestId('trim-overlay-start'), { deltaX: 120, deltaY: 0 })

    const after = screen.getByTestId('trim-lane-start').getAttribute('data-window')
    expect(after).not.toBe(before)
    // El corte no se ha tocado: panear es mirar, no editar.
    expect(onChange).not.toHaveBeenCalled()
  })

  describe('pinch to zoom', () => {
    const spanOf = (side: 'start' | 'end') => {
      const [from, to] = (screen.getByTestId(`trim-lane-${side}`).getAttribute('data-window') ?? '')
        .split('-')
        .map(Number)
      return to - from
    }

    it('narrows the lane with a pinch in and cancels the event so the window does not zoom', async () => {
      render(section({ value: { startSec: 9.7 } }))
      await screen.findByTestId('trim-lane-start', undefined, { timeout: 3000 })
      const before = spanOf('start')

      const notCancelled = fireEvent.wheel(screen.getByTestId('trim-overlay-start'), {
        deltaY: -60,
        ctrlKey: true,
      })

      expect(notCancelled).toBe(false)
      expect(spanOf('start')).toBeLessThan(before)
    })

    it('widens the lane with command and the wheel out', async () => {
      render(section({ value: { startSec: 9.7 } }))
      await screen.findByTestId('trim-lane-start', undefined, { timeout: 3000 })
      const before = spanOf('start')

      fireEvent.wheel(screen.getByTestId('trim-overlay-start'), { deltaY: 60, metaKey: true })

      expect(spanOf('start')).toBeGreaterThan(before)
    })

    it('waits for small steps to add up, so one swipe is one zoom step', async () => {
      render(section({ value: { startSec: 9.7 } }))
      await screen.findByTestId('trim-lane-start', undefined, { timeout: 3000 })
      const overlay = screen.getByTestId('trim-overlay-start')
      const before = spanOf('start')

      fireEvent.wheel(overlay, { deltaY: -25, ctrlKey: true })
      expect(spanOf('start')).toBe(before)
      fireEvent.wheel(overlay, { deltaY: -25, ctrlKey: true })
      expect(spanOf('start')).toBeLessThan(before)
    })

    it('leaves a plain vertical wheel alone so the editor can still scroll', async () => {
      render(section({ value: { startSec: 9.7 } }))
      await screen.findByTestId('trim-lane-start', undefined, { timeout: 3000 })
      const before = spanOf('start')

      const notCancelled = fireEvent.wheel(screen.getByTestId('trim-overlay-start'), {
        deltaY: -200,
      })

      expect(notCancelled).toBe(true)
      expect(spanOf('start')).toBe(before)
    })

    it('zooms only the lane that was pinched', async () => {
      render(section({ value: { startSec: 9.7 } }))
      await screen.findByTestId('trim-lane-end', undefined, { timeout: 3000 })
      const endBefore = spanOf('end')
      const startBefore = spanOf('start')

      fireEvent.wheel(screen.getByTestId('trim-overlay-start'), { deltaY: -60, ctrlKey: true })

      expect(spanOf('end')).toBe(endBefore)
      expect(spanOf('start')).toBeLessThan(startBefore)
    })
  })

  // El paneo tiene que AGUANTAR. La ventana se recentra sola sobre el corte cuando
  // éste se sale de plano (contain), así que un paneo que se alejara del corte se
  // desharía solo en el siguiente render — un gesto que parece funcionar y no
  // funciona, que es peor que no tenerlo.
  it('keeps the panned window even when it leaves the cut behind', async () => {
    render(section({ value: { startSec: 9.7 } }))
    await screen.findByTestId('trim-lane-start', undefined, { timeout: 3000 })

    // Varios golpes en la misma dirección: lo bastante para sacar el corte de plano.
    for (let i = 0; i < 8; i++) {
      fireEvent.wheel(screen.getByTestId('trim-overlay-start'), { deltaX: 240, deltaY: 0 })
    }

    const [from] = (screen.getByTestId('trim-lane-start').getAttribute('data-window') ?? '')
      .split('-')
      .map(Number)
    expect(from).toBeGreaterThan(9.7)
  })

  // Swiping past the end of the track kept counting, so coming back moved nothing until
  // all of that overshoot was spent: a dead zone that read as a broken gesture.
  it('turns back at once after a pan runs past the end of the track', async () => {
    render(section({ value: { startSec: 9.7 } }))
    await screen.findByTestId('trim-lane-start', undefined, { timeout: 3000 })
    const lane = screen.getByTestId('trim-lane-start')
    for (let i = 0; i < 200; i++) {
      fireEvent.wheel(screen.getByTestId('trim-overlay-start'), { deltaX: 400, deltaY: 0 })
    }
    const atEnd = lane.getAttribute('data-window')
    fireEvent.wheel(screen.getByTestId('trim-overlay-start'), { deltaX: -400, deltaY: 0 })
    expect(lane.getAttribute('data-window')).not.toBe(atEnd)
  })

  // After a pan the only way back to the cut was zooming in and out again: the reset sat
  // disabled because the zoom itself had not changed.
  it('offers the reset after a pan and brings the lane back onto the cut', async () => {
    render(section({ value: { startSec: 9.7 } }))
    await screen.findByTestId('trim-handle-start', undefined, { timeout: 3000 })
    expect(screen.getByTestId('trim-context-start')).toBeDisabled()
    for (let i = 0; i < 10; i++) {
      fireEvent.wheel(screen.getByTestId('trim-overlay-start'), { deltaX: 300, deltaY: 0 })
    }
    expect(screen.queryByTestId('trim-handle-start')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('trim-context-start'))
    expect(screen.getByTestId('trim-handle-start')).toBeInTheDocument()
  })

  // Un scroll vertical es la página desplazándose, no una intención de panear: el
  // panel de recorte vive en un editor con scroll y robarle la rueda vertical haría
  // que la onda se moviera sola mientras el usuario baja por la ficha.
  // Moving the cut re-aims the view: after a pan away, a nudge moved the cut out of
  // frame and hid its handle, so the key looked dead while it was working off screen.
  it('brings the panned lane back onto the cut when the cut moves', async () => {
    render(section({ value: { startSec: 9.7 } }))
    await screen.findByTestId('trim-handle-start', undefined, { timeout: 3000 })
    for (let i = 0; i < 10; i++) {
      fireEvent.wheel(screen.getByTestId('trim-overlay-start'), { deltaX: 300, deltaY: 0 })
    }
    expect(screen.queryByTestId('trim-handle-start')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('trim-nudge-forward-start'))
    expect(screen.getByTestId('trim-handle-start')).toBeInTheDocument()
  })

  // The zoom keys must aim like the zoom buttons: on the cut, dropping any pan. Going
  // straight to the context index zoomed around a stale spot with the cut out of frame.
  it('zooms from the keyboard onto the cut, like the buttons', async () => {
    render(section({ value: { startSec: 9.7 } }))
    await screen.findByTestId('trim-handle-start', undefined, { timeout: 3000 })
    for (let i = 0; i < 10; i++) {
      fireEvent.wheel(screen.getByTestId('trim-overlay-start'), { deltaX: 300, deltaY: 0 })
    }
    act(() => {
      runKeyClaim('trim-start-zoom-in', {})
    })
    expect(screen.getByTestId('trim-handle-start')).toBeInTheDocument()
  })

  it('ignores a vertical wheel so the editor can still scroll', async () => {
    render(section({ value: { startSec: 9.7 } }))
    await screen.findByTestId('trim-lane-start', undefined, { timeout: 3000 })
    const before = screen.getByTestId('trim-lane-start').getAttribute('data-window')

    // Con algo de deriva lateral, que es como sale un gesto vertical real en un
    // trackpad: manda el eje dominante, no la presencia de deltaX.
    fireEvent.wheel(screen.getByTestId('trim-overlay-start'), { deltaX: 18, deltaY: 200 })

    expect(screen.getByTestId('trim-lane-start').getAttribute('data-window')).toBe(before)
  })

  it('centres a tight lane on the cut instead of pinning it near the edge', async () => {
    // Como lo hace el usuario: la sección se abre SIN corte (el foco queda en 0),
    // él coloca el corte mirando la onda, y sólo entonces amplía para afinar.
    const { rerender } = render(section({ value: undefined }))
    await screen.findByTestId('trim-context-start', undefined, { timeout: 3000 })
    rerender(section({ value: { startSec: 0.412 } }))
    for (let i = 0; i < 4; i++) fireEvent.click(screen.getByTestId('trim-zoom-in-start'))

    expect(screen.getByTestId('trim-context-start')).toHaveTextContent('±0.25s')
    expect(screen.getByTestId('trim-lane-start')).toHaveAttribute('data-window', '0.16-0.66')
  })

  // El fallo que el usuario documentó con tres capturas: ajusta el corte pegado al
  // ataque a ±0,5 s, amplía, y la onda aparece corrida — la línea queda ANTES del
  // transitorio, con un hueco. Medido en la app: con la ventana 0,14–0,64 la onda se
  // pintaba 41 ms tarde. La causa es que el decodificado se pedía cuantizado a la
  // décima (0,14 → 0,1) pero se dibujaba como si empezara en 0,14, así que el desfase
  // del redondeo se pintaba tal cual. Ajustando contra esa onda mentirosa se acaba
  // cortando dentro del golpe: el bombo que se comía. Lo que se pide tiene que ser lo
  // que se dibuja.
  it('decodes exactly the window it draws, without rounding the start away', async () => {
    const waveformWindow = vi.fn().mockResolvedValue(null)
    ;(window as unknown as { api: { waveformWindow: unknown } }).api.waveformWindow = waveformWindow
    render(section({ value: { startSec: 0.394 } }))
    await screen.findByTestId('trim-context-start', undefined, { timeout: 3000 })
    for (let i = 0; i < 4; i++) fireEvent.click(screen.getByTestId('trim-zoom-in-start'))
    // La ventana se pide cuando el encuadre reposa (ver el settle en TrimLane), así que
    // los cuatro zooms se funden en una sola petición: la de la ventana final.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120))
    })

    // data-window se publica con dos decimales para que el test sea legible, así que
    // la comparación va contra la ventana real: corte 0,394 centrado en ±0,25 s.
    const asked = waveformWindow.mock.calls.at(-1)
    expect(asked).toBeDefined()
    expect(screen.getByTestId('trim-context-start')).toHaveTextContent('±0.25s')
    // Sin margen: el inicio pedido es el inicio dibujado, al milisegundo.
    expect(asked?.[1]).toBeCloseTo(0.394 - 0.25, 3)
    expect(asked?.[2]).toBeCloseTo(0.5, 3)
  })

  // Every distinct (startSec, durSec) is its own cache entry AND its own ffmpeg decode,
  // so a wheel pan that wrote the window per event enqueued one decode per wheel tick —
  // dozens for a single swipe, with the lane lagging seconds behind the gesture. The
  // Strip has a settle for exactly this; the trim lanes did not, and the comment above
  // startLane claimed they only re-framed on zoom or a released drag, which was true of
  // the handle drag and not of the wheel.
  it('decodes once for a wheel pan instead of once per wheel event', async () => {
    const waveformWindow = vi.fn().mockResolvedValue(null)
    ;(window as unknown as { api: { waveformWindow: unknown } }).api.waveformWindow = waveformWindow
    render(section({ value: { startSec: 30 } }))
    await screen.findByTestId('trim-context-start', undefined, { timeout: 3000 })
    const overlay = screen.getByTestId('trim-overlay-start')
    const before = waveformWindow.mock.calls.length

    // One swipe: the wheel fires many events in quick succession. deltaX must beat
    // deltaY or the handler defers to the page's own vertical scroll.
    for (let i = 0; i < 12; i++) {
      fireEvent.wheel(overlay, { deltaX: 20, deltaY: 0 })
    }
    // Long enough for the settle to fire and its decode to be requested.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120))
    })

    // The lane has moved — the pan is not being swallowed — but the twelve intermediate
    // windows it passed through never reached ffmpeg.
    expect(screen.getByTestId('trim-lane-start')).not.toHaveAttribute('data-window', '25.00-35.00')
    expect(waveformWindow.mock.calls.length - before).toBeLessThanOrEqual(2)
  })

  // Each lane zooms on its own: a dense head and a silent tail want different
  // windows, and one shared control forced a compromise that fit neither.
  it('zooms each lane independently of the other', async () => {
    render(section({ value: { startSec: 9.7, endSec: 90.3 } }))
    const context = await screen.findByTestId('trim-context-start', undefined, { timeout: 3000 })
    expect(context).toHaveTextContent('±5s')
    expect(screen.getByTestId('trim-context-end')).toHaveTextContent('±5s')
    // Narrowing the head lane leaves the tail lane exactly where it was.
    fireEvent.click(screen.getByTestId('trim-zoom-in-start'))
    fireEvent.click(screen.getByTestId('trim-zoom-in-start'))
    expect(screen.getByTestId('trim-context-start')).toHaveTextContent('±1s')
    expect(screen.getByTestId('trim-lane-start')).toHaveAttribute('data-window', '8.70-10.70')
    expect(screen.getByTestId('trim-context-end')).toHaveTextContent('±5s')
    expect(screen.getByTestId('trim-lane-end')).toHaveAttribute('data-window', '85.30-95.30')
  })

  // Trimming a crate is the same cut judged track after track at the same zoom: the
  // editor remounts per track and every lane came back at ±5 s, a click or two away.
  it("keeps each lane's zoom on the next track", async () => {
    render(section({ value: { startSec: 9.7, endSec: 90.3 } }))
    await screen.findByTestId('trim-context-start', undefined, { timeout: 3000 })
    fireEvent.click(screen.getByTestId('trim-zoom-in-start'))
    fireEvent.click(screen.getByTestId('trim-zoom-in-start'))
    cleanup()
    render(section({ value: { startSec: 9.7, endSec: 90.3 } }))
    const context = await screen.findByTestId('trim-context-start', undefined, { timeout: 3000 })
    expect(context).toHaveTextContent('±1s')
    expect(screen.getByTestId('trim-context-end')).toHaveTextContent('±5s')
  })

  // The tightest windows are where a cut is actually judged, and a DJ's trim is
  // usually a hair either side of the first beat: at ±0.05 s the lane spans a tenth
  // of a second, so its 1200 px put a pixel well under the millisecond the cut is
  // stored in. The zoom bottoms out there — one more click must do nothing.
  it('narrows a lane down to fifty milliseconds of context', async () => {
    render(section({ value: { startSec: 9.7, endSec: 90.3 } }))
    await screen.findByTestId('trim-context-start', undefined, { timeout: 3000 })
    for (let i = 0; i < 6; i++) fireEvent.click(screen.getByTestId('trim-zoom-in-start'))
    expect(screen.getByTestId('trim-context-start')).toHaveTextContent('±0.05s')
    expect(screen.getByTestId('trim-lane-start')).toHaveAttribute('data-window', '9.65-9.75')
    expect(screen.getByTestId('trim-zoom-in-start')).toBeDisabled()
  })

  // The lane is a FRAME, not a follower: committing a cut must not re-window the
  // lane, because re-windowing re-decodes — the wave jumped and stalled the moment
  // the handle was released. The cut moves inside the window; the window holds.
  it('holds the lane window still when the cut moves', async () => {
    const onChange = vi.fn()
    const { rerender } = render(section({ value: { startSec: 9.7, endSec: 90.3 }, onChange }))
    expect(
      await screen.findByTestId('trim-lane-start', undefined, { timeout: 3000 }),
    ).toHaveAttribute('data-window', '4.70-14.70')
    // The app feeds a moved cut back in as `value` — the window must not follow it.
    rerender(section({ value: { startSec: 6.2, endSec: 90.3 }, onChange }))
    expect(screen.getByTestId('trim-lane-start')).toHaveAttribute('data-window', '4.70-14.70')
    expect(screen.getByTestId('trim-cut-time-start')).toHaveValue('6.200')
    // Zooming IS a request for a new view, so it re-frames on where the cut now is.
    fireEvent.click(screen.getByTestId('trim-zoom-in-start'))
    expect(screen.getByTestId('trim-lane-start')).toHaveAttribute('data-window', '4.20-8.20')
  })

  // The frame must never lose what it frames: nudging a cut far enough (or zooming
  // around an older focus) pushed the handle clean out of view — the lane showed
  // 399.6–401.6 s while the cut sat at 408.3 s, pinned uselessly against the edge,
  // and the scissors went with it. The window slides to hold the cut, with a margin.
  it('slides the window to keep a moved cut inside the lane', async () => {
    const onChange = vi.fn()
    const { rerender } = render(section({ value: { startSec: 9.7, endSec: 90.3 }, onChange }))
    expect(
      await screen.findByTestId('trim-lane-start', undefined, { timeout: 3000 }),
    ).toHaveAttribute('data-window', '4.70-14.70')
    // A cut dragged well past the window's right edge: the lane must follow it.
    rerender(section({ value: { startSec: 20, endSec: 90.3 }, onChange }))
    const lane = screen.getByTestId('trim-lane-start')
    const [from, to] = (lane.getAttribute('data-window') as string).split('-').map(Number)
    expect(20).toBeGreaterThan(from)
    expect(20).toBeLessThan(to)
    // And it keeps the full context span, sliding rather than stretching.
    expect(to - from).toBeCloseTo(10, 5)
  })

  // Dragging must not rebuild the wave. The window follows the COMMITTED cut, never
  // the live draft — fed the draft, the lane re-framed on every pointermove, and a
  // re-framed window is a re-decoded one, so the wave flickered and stalled under
  // the finger.
  it('never re-frames the lane while a handle is being dragged', async () => {
    const onChange = vi.fn()
    render(section({ value: { startSec: 9.7, endSec: 90.3 }, onChange }))
    const lane = await screen.findByTestId('trim-lane-start', undefined, { timeout: 3000 })
    const before = lane.getAttribute('data-window')
    const handle = screen.getByTestId('trim-handle-start')
    const overlay = screen.getByTestId('trim-overlay-start')
    vi.spyOn(overlay, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      width: 1000,
      top: 0,
      height: 64,
      right: 1000,
      bottom: 64,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect)
    fireEvent(handle, new MouseEvent('pointerdown', { bubbles: true, clientX: 500 }))
    for (const x of [400, 300, 200, 100]) {
      fireEvent(handle, new MouseEvent('pointermove', { bubbles: true, clientX: x }))
      // The window has not moved a hair, so no window decode was ever requested.
      expect(screen.getByTestId('trim-lane-start')).toHaveAttribute('data-window', before)
    }
    fireEvent(handle, new MouseEvent('pointerup', { bubbles: true }))
  })

  // The end cut naturally sits hard against the right edge of its lane — that IS
  // where the music stops. So "near the edge" can never be the trigger for moving
  // the window, or every commit would slide (and re-decode) the wave: the exact
  // "the wave keeps changing when I move the trim line" the user reported.
  it('leaves the window alone when a committed cut moves inside it', async () => {
    const onChange = vi.fn()
    const { rerender } = render(section({ value: { endSec: 90.3 }, onChange }))
    const lane = await screen.findByTestId('trim-lane-end', undefined, { timeout: 3000 })
    const before = lane.getAttribute('data-window')
    // Several commits, each moving the cut but keeping it inside the frame.
    for (const endSec of [90.0, 89.4, 88.2, 86.5]) {
      rerender(section({ value: { endSec }, onChange }))
      expect(screen.getByTestId('trim-lane-end')).toHaveAttribute('data-window', before)
    }
  })

  // A staged trim reads off the strip: shaded discard regions, the cuts readout,
  // and the reset that clears the whole range in one click.
  it('shades the staged cuts and clears them from the reset button', async () => {
    const onChange = vi.fn()
    render(section({ value: { startSec: 9.7, endSec: 90.3 }, onChange }))
    expect(
      await screen.findByTestId('trim-shade-start', undefined, { timeout: 3000 }),
    ).toBeInTheDocument()
    expect(screen.getByTestId('trim-shade-end')).toBeInTheDocument()
    expect(screen.getByTestId('trim-line')).toHaveTextContent(
      'Removes 9.7 s from the start and 9.7 s from the end.',
    )
    // The lane's own button clears that lane alone: the cut at the other end may have been
    // dialled in by hand. Clearing both is the line's action, whose label says so.
    fireEvent.click(screen.getByTestId('trim-clear-start'))
    expect(onChange).toHaveBeenCalledWith({ endSec: 90.3 })
  })

  // A bare aria-valuenow is read as a unitless number; the value text says it is a time,
  // in the same seconds the field beside the lane shows, so both read the same cut.
  it('reads each handle out as the cut time the field shows', async () => {
    render(section({ value: { startSec: 9.7, endSec: 90.3 } }))
    const start = await screen.findByTestId('trim-handle-start', undefined, { timeout: 3000 })
    expect(start).toHaveAttribute('aria-valuetext', '9.700 s')
    expect(screen.getByTestId('trim-handle-end')).toHaveAttribute('aria-valuetext', '90.300 s')
  })

  // The time field and the handle were both called "Trim start", so a screen reader's
  // list of controls showed two identical names for two different things, and jumping
  // to one by name could land on the other. The field says it holds the time.
  it('names the time field apart from the handle it sets', async () => {
    render(section({ value: { startSec: 9.7, endSec: 90.3 } }))
    await screen.findByTestId('trim-handle-start', undefined, { timeout: 3000 })
    expect(screen.getByRole('slider', { name: 'Trim start' })).toHaveAttribute(
      'data-testid',
      'trim-handle-start',
    )
    expect(screen.getByRole('textbox', { name: 'Trim start time' })).toHaveAttribute(
      'data-testid',
      'trim-cut-time-start',
    )
    expect(screen.getByRole('textbox', { name: 'Trim end time' })).toHaveAttribute(
      'data-testid',
      'trim-cut-time-end',
    )
  })

  // Clearing the last remaining cut leaves the track with no trim at all.
  it('drops the trim entirely when the last cut is cleared', async () => {
    const onChange = vi.fn()
    render(section({ value: { endSec: 90.3 }, onChange }))
    fireEvent.click(await screen.findByTestId('trim-clear-end', undefined, { timeout: 3000 }))
    expect(onChange).toHaveBeenCalledWith(undefined)
  })

  // Dragging commits once on release (not per pixel), with the seconds read from
  // the handle's position across ITS LANE — the start lane is a window around the
  // cut (9.7 s ± the 5 s context), so 1000 px spans 4.7–14.7 s: 100 px is a second.
  it('commits a handle drag on release', async () => {
    const onChange = vi.fn()
    render(section({ value: { startSec: 9.7, endSec: 90.3 }, onChange }))
    const start = await screen.findByTestId('trim-handle-start', undefined, { timeout: 3000 })
    const overlay = screen.getByTestId('trim-overlay-start')
    vi.spyOn(overlay, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      width: 1000,
      top: 0,
      height: 64,
      right: 1000,
      bottom: 64,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect)
    // jsdom has no PointerEvent, and the plain-Event fallback drops clientX; a
    // MouseEvent with the pointer type carries the coordinate React reads.
    fireEvent(start, new MouseEvent('pointerdown', { bubbles: true, clientX: 500 }))
    // 330 px into a 4.7–14.7 s window is 8.0 s.
    fireEvent(start, new MouseEvent('pointermove', { bubbles: true, clientX: 330 }))
    expect(onChange).not.toHaveBeenCalled()
    fireEvent(start, new MouseEvent('pointerup', { bubbles: true }))
    expect(onChange).toHaveBeenCalledWith({ startSec: 8, endSec: 90.3 })
  })

  // The trackpad-haptics stand-in: dragging near where the music actually starts
  // pulls the handle onto it (the onset, not the padded suggestion) and the handle
  // glows while caught — landing the cut "at the wave" without pixel-hunting.
  it('snaps a dragged handle onto the music onset and glows', async () => {
    const onChange = vi.fn()
    render(section({ value: { startSec: 9.7, endSec: 90.3 }, onChange }))
    const start = await screen.findByTestId('trim-handle-start', undefined, { timeout: 3000 })
    const overlay = screen.getByTestId('trim-overlay-start')
    vi.spyOn(overlay, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      width: 1000,
      top: 0,
      height: 64,
      right: 1000,
      bottom: 64,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect)
    fireEvent(start, new MouseEvent('pointerdown', { bubbles: true, clientX: 500 }))
    // 528 px is 9.98 s — inside the magnet's catch of the onset at 10.0 s.
    fireEvent(start, new MouseEvent('pointermove', { bubbles: true, clientX: 528 }))
    expect(screen.getByTestId('trim-snapped-start')).toBeInTheDocument()
    fireEvent(start, new MouseEvent('pointerup', { bubbles: true }))
    expect(onChange).toHaveBeenCalledWith({ startSec: 10, endSec: 90.3 })
  })

  // A click on the wave, to focus it or by accident, moved the cut there and the magnet
  // pulled it to the onset. The cut moves only once the pointer travels, so a press
  // that stays put changes nothing; each lane still owns its one bound.
  function mockLane(overlay: HTMLElement): void {
    vi.spyOn(overlay, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      width: 1000,
      top: 0,
      height: 64,
      right: 1000,
      bottom: 64,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect)
  }

  it('leaves the cut alone on a click in the wave', async () => {
    const onChange = vi.fn()
    render(section({ value: { startSec: 9.7, endSec: 90.3 }, onChange }))
    const overlay = await screen.findByTestId('trim-overlay-start', undefined, { timeout: 3000 })
    mockLane(overlay)
    fireEvent(overlay, new MouseEvent('pointerdown', { bubbles: true, clientX: 130 }))
    fireEvent(overlay, new MouseEvent('pointermove', { bubbles: true, clientX: 132 }))
    fireEvent(overlay, new MouseEvent('pointerup', { bubbles: true }))
    expect(onChange).not.toHaveBeenCalled()
  })

  it("places a lane's cut where a press in the wave is dragged to", async () => {
    const onChange = vi.fn()
    render(section({ value: { startSec: 9.7, endSec: 90.3 }, onChange }))
    const overlay = await screen.findByTestId('trim-overlay-start', undefined, { timeout: 3000 })
    mockLane(overlay)
    fireEvent(overlay, new MouseEvent('pointerdown', { bubbles: true, clientX: 140 }))
    // 130 px into the 4.7–14.7 s window is 6.0 s.
    fireEvent(overlay, new MouseEvent('pointermove', { bubbles: true, clientX: 130 }))
    fireEvent(overlay, new MouseEvent('pointerup', { bubbles: true }))
    expect(onChange).toHaveBeenCalledWith({ startSec: 6, endSec: 90.3 })
  })

  // Parking the start handle back on the left edge means "cut nothing here": the
  // bound drops rather than persisting a hair's-width trim.
  // El recorte de un DJ suele ser un pelo antes del primer golpe, así que la escala
  // baja hasta ±0,05 s. Ese nivel sólo sirve si un corte de esa magnitud se GUARDA:
  // el umbral que descarta un bound ("lo he devuelto a su borde, aquí no corto")
  // medía 0,05 s en tiempo absoluto, justo el carril entero del zoom más fino, así
  // que cualquier corte colocado ahí se tiraba y la pista arrancaba desde cero.
  it('keeps a cut of a few milliseconds at the head of the track', async () => {
    const onChange = vi.fn()
    render(section({ value: { startSec: 0.02 }, onChange }))
    await screen.findByTestId('trim-handle-start', undefined, { timeout: 3000 })
    // Zoomed all the way in, which is where a cut this small is placed: the lane
    // spans 0.1 s, so 20 ms is a fifth of the way across it — plainly a deliberate
    // position, not a handle parked back on the track's edge.
    for (let i = 0; i < 6; i++) fireEvent.click(screen.getByTestId('trim-zoom-in-start'))

    fireEvent.click(screen.getByTestId('trim-nudge-forward-start'))

    const last = onChange.mock.calls.at(-1)?.[0]
    expect(last).toBeDefined()
    expect(last?.startSec).toBeGreaterThan(0)
  })

  it('drops a bound dragged back to its own edge', async () => {
    const onChange = vi.fn()
    render(section({ value: { startSec: 9.7 }, onChange }))
    const start = await screen.findByTestId('trim-handle-start', undefined, { timeout: 3000 })
    const overlay = screen.getByTestId('trim-overlay-start')
    vi.spyOn(overlay, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      width: 1000,
      top: 0,
      height: 64,
      right: 1000,
      bottom: 64,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect)
    fireEvent(start, new MouseEvent('pointerdown', { bubbles: true, clientX: 500 }))
    // The lane's left edge is 4.7 s, so dragging past it clamps to the track's
    // own start — a bound that cuts nothing, which must drop entirely.
    fireEvent(start, new MouseEvent('pointermove', { bubbles: true, clientX: -600 }))
    fireEvent(start, new MouseEvent('pointerup', { bubbles: true }))
    expect(onChange).toHaveBeenCalledWith(undefined)
  })

  // The by-ear check: the start audition must open exactly at the cut-in — what
  // the converted file will start with — and a second click stops it.
  it('auditions the track from the cut-in and stops on a second click', async () => {
    render(section({ value: { startSec: 9.7, endSec: 90.3 } }))
    const btn = await screen.findByTestId('trim-audition-start', undefined, { timeout: 3000 })
    fireEvent.click(btn)
    const audio = audios.at(-1)
    expect(audio).toBeDefined()
    act(() => audio?.onloadedmetadata?.())
    expect(audio?.currentTime).toBe(9.7)
    expect(play).toHaveBeenCalledOnce()
    fireEvent.click(btn)
    expect(pause).toHaveBeenCalledOnce()
  })

  it('auditions through the chosen output device and lets the element go once it stops', async () => {
    setAudioOutput('dev-1')
    render(section({ value: { startSec: 9.7, endSec: 90.3 } }))
    const btn = await screen.findByTestId('trim-audition-start', undefined, { timeout: 3000 })
    fireEvent.click(btn)
    const audio = audios.at(-1)
    expect(audio?.setSinkId).toHaveBeenCalledWith('dev-1')
    fireEvent.click(btn)
    setAudioOutput('dev-2')
    expect(audio?.setSinkId).not.toHaveBeenCalledWith('dev-2')
  })

  it('starts the audition only once the switch to the chosen output device has landed', async () => {
    setAudioOutput('dev-1')
    render(section({ value: { startSec: 9.7, endSec: 90.3 } }))
    const btn = await screen.findByTestId('trim-audition-start', undefined, { timeout: 3000 })
    let land: () => void = () => {}
    const realAudio = globalThis.Audio
    vi.stubGlobal(
      'Audio',
      class extends (realAudio as unknown as new () => object) {
        setSinkId = vi.fn(() => new Promise<void>((r) => (land = r)))
      },
    )
    fireEvent.click(btn)
    const audio = audios.at(-1)
    act(() => audio?.onloadedmetadata?.())
    expect(play).not.toHaveBeenCalled()
    await act(async () => land())
    expect(play).toHaveBeenCalledOnce()
  })

  // On Windows the audition's stream holds the source open and a conversion's rename over
  // it failed blaming "another program", which was Surco. Releasing the file for the job
  // has to silence the audition and let go of its stream.
  it('stops the audition when its file is released for a conversion', async () => {
    render(section({ value: { startSec: 9.7, endSec: 90.3 } }))
    fireEvent.click(await screen.findByTestId('trim-audition-start', undefined, { timeout: 3000 }))
    act(() => {
      expect(stopAuditionsOf('/in/track.wav')).toBe(true)
    })
    expect(pause).toHaveBeenCalledOnce()
    expect(stopAuditionsOf('/in/track.wav')).toBe(false)
  })

  // The cut is judged by ear, so it has to be the only thing sounding: the mini-player
  // carried on under the audition and the boundary was heard through another track.
  it('pauses the mini-player while a cut is auditioned', async () => {
    const shared = document.body.appendChild(document.createElement('audio'))
    const pauseShared = vi.fn()
    shared.pause = pauseShared
    try {
      render(section({ value: { startSec: 9.7, endSec: 90.3 } }))
      fireEvent.click(
        await screen.findByTestId('trim-audition-start', undefined, { timeout: 3000 }),
      )
      expect(pauseShared).toHaveBeenCalled()
    } finally {
      shared.remove()
    }
  })

  // Stopping, or jumping to the other cut, before the file had loaded left the first element
  // alive: it started playing on its own once loaded and ran to the end of the track,
  // and its clock, reaching its own stop point, cut the audition the user was hearing.
  it('silences an audition dropped before its file loaded', async () => {
    render(section({ value: { startSec: 9.7, endSec: 90.3 } }))
    const start = await screen.findByTestId('trim-audition-start', undefined, { timeout: 3000 })
    fireEvent.click(start)
    fireEvent.click(screen.getByTestId('trim-audition-end'))
    const orphan = audios[0]
    act(() => orphan?.onloadedmetadata?.())
    expect(play).not.toHaveBeenCalled()
    pause.mockClear()
    if (orphan) orphan.currentTime = 99
    act(() => orphan?.ontimeupdate?.())
    expect(pause).not.toHaveBeenCalled()
  })

  // The detection proposes a cut; hearing it before taking it is the whole judgement. The
  // listen and nudge buttons were dead until the cut was staged, so the user had to apply,
  // listen, and undo — while the keys already worked on the suggested line.
  it('auditions and nudges the suggested cut before it is staged', async () => {
    const onChange = vi.fn()
    render(section({ onChange }))
    await screen.findByTestId('trim-apply-start', undefined, { timeout: 3000 })
    const listen = screen.getByTestId('trim-audition-start')
    expect(listen).toBeEnabled()
    fireEvent.click(listen)
    act(() => audios.at(-1)?.onloadedmetadata?.())
    expect(audios.at(-1)?.currentTime).toBe(9.9)
    fireEvent.click(screen.getByTestId('trim-nudge-forward-start'))
    expect(onChange).toHaveBeenCalledWith({ startSec: 9.901 })
  })

  // The end check is about what is cut: the media clock reports only every ~250 ms, so a
  // stop waiting on it let the cut audio play on past the line. It stops on time instead.
  it('stops the end audition right at the cut, not on the next clock report', async () => {
    render(section({ value: { startSec: 9.7, endSec: 90.3 } }))
    const btn = await screen.findByTestId('trim-audition-end', undefined, { timeout: 3000 })
    vi.useFakeTimers()
    try {
      fireEvent.click(btn)
      await act(async () => audios.at(-1)?.onloadedmetadata?.())
      expect(pause).not.toHaveBeenCalled()
      await act(async () => {
        vi.advanceTimersByTime(4000)
      })
      expect(pause).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  // Space is the player's key everywhere. Pressed while a cut was being auditioned, it
  // started the mini-player too, and the two audios played over each other. While the
  // audition runs, Space stops it instead.
  it('stops the audition on Space instead of starting the player over it', async () => {
    render(section({ value: { startSec: 9.7, endSec: 90.3 } }))
    fireEvent.click(await screen.findByTestId('trim-audition-start', undefined, { timeout: 3000 }))
    let claimed = false
    act(() => {
      claimed = runKeyClaim('play', {})
    })
    expect(claimed).toBe(true)
    expect(pause).toHaveBeenCalledOnce()
  })

  // The arrows give the precision a drag on the coarse strip can't: tenths of a
  // second, a whole second with Shift.
  it('nudges the focused handle with the arrow keys', async () => {
    const onChange = vi.fn()
    render(section({ value: { startSec: 9.7, endSec: 90.3 }, onChange }))
    const start = await screen.findByTestId('trim-handle-start', undefined, { timeout: 3000 })
    // A bare arrow is the fine step (10 ms) — a cut is judged in milliseconds, and
    // the old tenth was too blunt to place one. Shift takes the coarse tenth.
    fireEvent.keyDown(start, { key: 'ArrowRight' })
    expect(onChange).toHaveBeenCalledWith({ startSec: 9.701, endSec: 90.3 })
    fireEvent.keyDown(start, { key: 'ArrowLeft', shiftKey: true })
    expect(onChange).toHaveBeenCalledWith({ startSec: 9.6, endSec: 90.3 })
  })

  // The edge-snap drops a cut that sits too close to the track's own edge, which is right
  // for a drag that lands there but not for a key: trimming the head walks inward from the
  // edge, so a deliberate press must survive. Without this the first presses compute a
  // value, commit throws it away, and the key reads as dead where the work begins.
  it('keeps a keyboard nudge that lands next to the very edge of the track', async () => {
    const onChange = vi.fn()
    render(section({ value: { startSec: 0.05 }, onChange }))
    const start = await screen.findByTestId('trim-handle-start', undefined, { timeout: 3000 })
    fireEvent.keyDown(start, { key: 'ArrowRight' })
    expect(onChange).toHaveBeenCalledWith({ startSec: 0.051 })
  })

  // The cut's time is a FIELD: type the second you want. It replaced a ‹ time ›
  // stepper whose three controls duplicated the handle and the arrow keys, in a lane
  // that had no room for them — and typing is the only way to land an exact value in
  // one go.
  it('shows the cut time and takes a typed second', async () => {
    const onChange = vi.fn()
    render(section({ value: { startSec: 9.7, endSec: 90.3 }, onChange }))
    const start = await screen.findByTestId('trim-cut-time-start', undefined, { timeout: 3000 })
    expect(start).toHaveValue('9.700')
    expect(screen.getByTestId('trim-cut-time-end')).toHaveValue('90.300')
    // A half-typed value must not commit mid-keystroke; Enter (or blur) does.
    fireEvent.change(start, { target: { value: '12.345' } })
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.keyDown(start, { key: 'Enter' })
    expect(onChange).toHaveBeenCalledWith({ startSec: 12.345, endSec: 90.3 })
  })

  // Every other readout of the cut speaks the app language's decimal mark; the field alone
  // showed "9.700" next to "9,7 s", and a Spanish user editing it typed into a format the
  // rest of the panel never used. It shows the comma and takes it back.
  it('shows the cut time in the app language and takes its decimal mark', async () => {
    const before = i18n.language
    await act(() => i18n.changeLanguage('es'))
    try {
      const onChange = vi.fn()
      render(section({ value: { startSec: 9.7, endSec: 90.3 }, onChange }))
      const start = await screen.findByTestId('trim-cut-time-start', undefined, { timeout: 3000 })
      expect(start).toHaveValue('9,700')
      fireEvent.change(start, { target: { value: '12,345' } })
      fireEvent.keyDown(start, { key: 'Enter' })
      expect(onChange).toHaveBeenCalledWith({ startSec: 12.345, endSec: 90.3 })
    } finally {
      await act(() => i18n.changeLanguage(before))
    }
  })

  // Mid-typing, the arrows are text keys: ← to fix a digit moved the cut instead, and the
  // typed text then committed on blur over the nudge. Escape gives the value back.
  it('lets the arrows move the caret while a time is being typed', async () => {
    const onChange = vi.fn()
    render(section({ value: { startSec: 9.7, endSec: 90.3 }, onChange }))
    const start = await screen.findByTestId('trim-cut-time-start', undefined, { timeout: 3000 })
    fireEvent.change(start, { target: { value: '41.5' } })
    expect(fireEvent.keyDown(start, { key: 'ArrowLeft' })).toBe(true)
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.keyDown(start, { key: 'Escape' })
    expect(start).toHaveValue('9.700')
    fireEvent.blur(start)
    expect(onChange).not.toHaveBeenCalled()
  })

  // The arrows still give the fine step, now from the field where the value is.
  // Left/right AND up/down both nudge: the cut moves along a horizontal wave, so the
  // horizontal arrows are the intuitive ones, but a field's arrows are up/down by
  // habit — so both do the same thing rather than making the user guess.
  it('nudges the cut with the arrows from the time field', async () => {
    const onChange = vi.fn()
    render(section({ value: { startSec: 9.7, endSec: 90.3 }, onChange }))
    const start = await screen.findByTestId('trim-cut-time-start', undefined, { timeout: 3000 })
    fireEvent.keyDown(start, { key: 'ArrowUp' })
    expect(onChange).toHaveBeenLastCalledWith({ startSec: 9.701, endSec: 90.3 })
    fireEvent.keyDown(start, { key: 'ArrowDown', shiftKey: true })
    expect(onChange).toHaveBeenLastCalledWith({ startSec: 9.6, endSec: 90.3 })
    onChange.mockClear()
    fireEvent.keyDown(start, { key: 'ArrowRight' })
    expect(onChange).toHaveBeenLastCalledWith({ startSec: 9.701, endSec: 90.3 })
    fireEvent.keyDown(start, { key: 'ArrowLeft', shiftKey: true })
    expect(onChange).toHaveBeenLastCalledWith({ startSec: 9.6, endSec: 90.3 })
  })

  // The nudge is also two buttons flanking the time, for the mouse-only user who
  // never learns the arrows: back moves the cut earlier, forward moves it later, by
  // the same fine step (10 ms) the arrows use.
  it('nudges the cut with the visible back/forward buttons', async () => {
    const onChange = vi.fn()
    render(section({ value: { startSec: 9.7, endSec: 90.3 }, onChange }))
    const back = await screen.findByTestId('trim-nudge-back-start', undefined, { timeout: 3000 })
    const forward = screen.getByTestId('trim-nudge-forward-start')
    fireEvent.click(forward)
    expect(onChange).toHaveBeenCalledWith({ startSec: 9.701, endSec: 90.3 })
    fireEvent.click(back)
    expect(onChange).toHaveBeenLastCalledWith({ startSec: 9.699, endSec: 90.3 })
  })

  // The sentence already says how much goes from each end, so a total badge beside it
  // only repeated the same cut as one number.
  it('states the staged cut in words alone, without a total badge', () => {
    const { rerender } = render(
      section({ value: { startSec: 9.7, endSec: 90.3 }, open: false, durationSec: 100 }),
    )
    expect(screen.getByTestId('trim-row-sentence')).toHaveTextContent(
      'Removes 9.7 s at the start and 9.7 s at the end',
    )
    expect(screen.getByTestId('trim-row-sentence')).toHaveAttribute('data-tone', 'change')
    expect(screen.queryByTestId('trim-active-badge')).toBeNull()
    // A staged cut is wherever the user put it, often into the music up to the first
    // beat, so it is not called silence: only what the detection found is.
    rerender(section({ value: { endSec: 96.4 }, open: false, durationSec: 100 }))
    expect(screen.getByTestId('trim-row-sentence')).toHaveTextContent('Removes 3.6 s at the end')
    expect(screen.getByTestId('trim-row-sentence')).not.toHaveTextContent('silence')
  })

  // It read as a cut about to happen: a sentence about the section, not about the track.
  it('says there is no cut without decoding while nothing has been measured', () => {
    render(section({ open: false, durationSec: 100 }))
    expect(screen.getByTestId('trim-row-sentence')).toHaveTextContent(/^No cut$/)
    expect(window.api.waveform).not.toHaveBeenCalled()
  })

  // The length of the track was not read, so the cut cannot be measured, but it is made.
  it('still says the end is cut when how much cannot be told', () => {
    render(section({ value: { endSec: 96.4 }, open: false, durationSec: undefined }))
    expect(screen.getByTestId('trim-row-sentence')).toHaveTextContent(/^Cuts the end$/)
    expect(screen.getByTestId('trim-row-sentence')).toHaveAttribute('data-tone', 'change')
  })

  it('says what silence was found once the wave is known, once and not twice when folded', async () => {
    const { rerender } = render(section())
    await screen.findByTestId('trim-apply-start', undefined, { timeout: 3000 })
    rerender(section({ open: false }))
    expect(screen.getByTestId('trim-row-sentence')).toHaveTextContent(
      '9.9 s of silence at the start and 9.9 s at the end',
    )
    // Found but left in: neither the accent of a cut nor the shade of having nothing to say.
    expect(screen.getByTestId('trim-row-sentence')).not.toHaveAttribute('data-tone')
    expect(screen.queryByTestId('trim-detected-pill')).not.toBeInTheDocument()
  })

  it('says there is nothing to cut when the track starts and ends on music', async () => {
    ;(window as unknown as { api: { waveform: unknown } }).api.waveform = vi
      .fn()
      .mockResolvedValue(musicOnlyWave())
    const { rerender } = render(section())
    await screen.findByText('No leading or trailing silence detected.')
    rerender(section({ open: false }))
    expect(screen.getByTestId('trim-row-sentence')).toHaveTextContent('No silence to remove')
    expect(screen.getByTestId('trim-row-sentence')).toHaveAttribute('data-tone', 'muted')
  })

  it('marca el handle enfocado aunque el foco haya llegado con el ratón', async () => {
    render(section({ value: { startSec: 9.7, endSec: 90.3 } }))
    const start = await screen.findByTestId('trim-handle-start', undefined, { timeout: 3000 })
    act(() => {
      start.focus()
    })
    expect(start).toHaveAttribute('data-focused', 'true')
  })

  it('no marca el handle sin foco', async () => {
    render(section({ value: { startSec: 9.7, endSec: 90.3 } }))
    const start = await screen.findByTestId('trim-handle-start', undefined, { timeout: 3000 })
    expect(start).not.toHaveAttribute('data-focused', 'true')
  })

  // The five trim commands, bound to the FOCUSED handle: a macropad key must act on
  // whichever side the user is looking at, never both.
  describe('keyboard shortcuts on the focused handle', () => {
    it('nudges the focused handle, fine on a bare key and coarse with Shift', async () => {
      const onChange = vi.fn()
      render(section({ value: { startSec: 9.7, endSec: 90.3 }, onChange }))
      const start = await screen.findByTestId('trim-handle-start', undefined, { timeout: 3000 })
      fireEvent.keyDown(start, { key: 'ArrowRight' })
      expect(onChange).toHaveBeenCalledWith({ startSec: 9.701, endSec: 90.3 })
      fireEvent.keyDown(start, { key: 'ArrowLeft', shiftKey: true })
      expect(onChange).toHaveBeenCalledWith({ startSec: 9.6, endSec: 90.3 })
    })

    // Each handle answers only for itself, so a focused slider can never move the other
    // cut — the same guarantee the claimed keys give by having one key per side.
    it('nudges only the handle that holds the focus', async () => {
      const onChange = vi.fn()
      render(section({ value: { startSec: 9.7, endSec: 90.3 }, onChange }))
      const end = await screen.findByTestId('trim-handle-end', undefined, { timeout: 3000 })
      fireEvent.keyDown(end, { key: 'ArrowLeft' })
      expect(onChange).toHaveBeenCalledWith({ startSec: 9.7, endSec: 90.299 })
    })

    // Letters belong to the claimed keys now, which act with no focus at all. A focused
    // handle must not answer them a second time, or one press would fire twice.
    it('leaves the letter keys to the claimed handlers', async () => {
      const onChange = vi.fn()
      render(section({ value: { startSec: 9.7, endSec: 90.3 }, onChange }))
      const start = await screen.findByTestId('trim-handle-start', undefined, { timeout: 3000 })
      start.focus()
      fireEvent.keyDown(start, { key: 'a' })
      fireEvent.keyDown(start, { key: 'c' })
      expect(onChange).not.toHaveBeenCalled()
      expect(audios).toHaveLength(0)
    })
  })

  // El modelo nuevo: con la sección abierta las teclas actúan sobre la pista abierta SIN
  // foco en ninguna parte. Es lo que pide un teclado de macros — se pulsa y el corte se
  // mueve — y lo que el modelo anterior (actuar sobre el tirador enfocado) no daba: había
  // que pinchar antes el corte, un paso invisible que se leía como "las teclas no van".
  describe('claimed keys with no focus', () => {
    // Ajustar la lupa es parte del recorte, no un paso aparte: se acerca para colocar el
    // corte al milisegundo y se aleja para ver dónde cae dentro de la pista. Sin tecla
    // había que ir al ratón en mitad de un flujo que ya era de teclado.
    it('acerca y aleja la vista de cada lado con su propia tecla', async () => {
      render(section({ value: { startSec: 9.7, endSec: 90.3 } }))
      const lane = await screen.findByTestId('trim-lane-start', undefined, { timeout: 3000 })
      const ventana = (): number => {
        const [from, to] = (lane.getAttribute('data-window') ?? '0-0').split('-').map(Number)
        return to - from
      }
      const inicial = ventana()
      act(() => {
        runKeyClaim('trim-start-zoom-in', {})
      })
      expect(ventana()).toBeLessThan(inicial)
      act(() => {
        runKeyClaim('trim-start-zoom-out', {})
      })
      expect(ventana()).toBe(inicial)
    })

    it('ajusta la lupa del lado de salida sin tocar la del de entrada', async () => {
      render(section({ value: { startSec: 9.7, endSec: 90.3 } }))
      const start = await screen.findByTestId('trim-lane-start', undefined, { timeout: 3000 })
      const antes = start.getAttribute('data-window')
      act(() => {
        runKeyClaim('trim-end-zoom-in', {})
      })
      expect(start.getAttribute('data-window')).toBe(antes)
      expect(screen.getByTestId('trim-lane-end').getAttribute('data-window')).not.toBe(antes)
    })

    it('mueve el corte de entrada sin que nada tenga el foco', async () => {
      const onChange = vi.fn()
      render(section({ value: { startSec: 9.7, endSec: 90.3 }, onChange }))
      await screen.findByTestId('trim-handle-start', undefined, { timeout: 3000 })
      expect(document.activeElement).toBe(document.body)
      expect(runKeyClaim('trim-start-forward', {})).toBe(true)
      expect(onChange).toHaveBeenCalledWith({ startSec: 9.701, endSec: 90.3 })
    })

    // Con la pista todavía sin recortar, la línea del corte se dibuja sobre el silencio
    // que Surco ha detectado, no sobre el segundo cero. La tecla tiene que partir de ahí:
    // arrancando desde cero movía un milisegundo al principio de la pista mientras la
    // línea seguía quieta a nueve segundos, y se leía como que la tecla no hacía nada.
    it('parte de la línea dibujada cuando aún no hay corte puesto', async () => {
      const onChange = vi.fn()
      render(section({ value: undefined, onChange }))
      await screen.findByTestId('trim-handle-start', undefined, { timeout: 3000 })
      runKeyClaim('trim-start-forward', { shift: true })
      expect(onChange).toHaveBeenCalledWith({ startSec: 10 })
    })

    it('parte de la línea dibujada también en el corte de salida', async () => {
      const onChange = vi.fn()
      render(section({ value: undefined, onChange }))
      await screen.findByTestId('trim-handle-end', undefined, { timeout: 3000 })
      runKeyClaim('trim-end-back', { shift: true })
      expect(onChange).toHaveBeenCalledWith({ endSec: 90 })
    })

    it('mueve el corte de salida con su propia tecla, nunca el de entrada', async () => {
      const onChange = vi.fn()
      render(section({ value: { startSec: 9.7, endSec: 90.3 }, onChange }))
      await screen.findByTestId('trim-handle-end', undefined, { timeout: 3000 })
      runKeyClaim('trim-end-back', {})
      expect(onChange).toHaveBeenCalledWith({ startSec: 9.7, endSec: 90.299 })
    })

    it('aplica el paso grueso cuando la pulsación lleva shift', async () => {
      const onChange = vi.fn()
      render(section({ value: { startSec: 9.7, endSec: 90.3 }, onChange }))
      await screen.findByTestId('trim-handle-start', undefined, { timeout: 3000 })
      runKeyClaim('trim-start-forward', { shift: true })
      expect(onChange).toHaveBeenCalledWith({ startSec: 9.8, endSec: 90.3 })
    })

    it('audiciona cada lado con su tecla, sin foco', async () => {
      render(section({ value: { startSec: 9.7, endSec: 90.3 } }))
      await screen.findByTestId('trim-handle-end', undefined, { timeout: 3000 })
      runKeyClaim('trim-end-audition', {})
      const audio = audios.at(-1)
      expect(audio).toBeDefined()
      act(() => audio?.onloadedmetadata?.())
      expect(audio?.currentTime).toBe(Math.max(0, 90.3 - 4))
    })

    it('limpia cada lado con su tecla, sin foco', async () => {
      const onChange = vi.fn()
      render(section({ value: { startSec: 9.7, endSec: 90.3 }, onChange }))
      await screen.findByTestId('trim-handle-start', undefined, { timeout: 3000 })
      runKeyClaim('trim-start-clear', {})
      expect(onChange).toHaveBeenCalledWith({ endSec: 90.3 })
    })
  })
})

// The one line over the waves: what the conversion will do to each end, or what silence
// there is, with the press that takes it or undoes it.
describe('trim line', () => {
  const lanes = (): Promise<HTMLElement> =>
    screen.findByTestId('trim-lanes', undefined, { timeout: 3000 })
  const line = (): HTMLElement => screen.getByTestId('trim-line')
  const action = (): HTMLElement => screen.getByTestId('trim-line-action')
  const wave = (durationSec: number, quietHead: boolean, quietTail: boolean): void => {
    const peaks = Array.from({ length: 200 }, (_, i) =>
      (quietHead && i < 20) || (quietTail && i >= 180) ? 0.0005 : 0.3,
    )
    ;(window as unknown as { api: { waveform: unknown } }).api.waveform = vi
      .fn()
      .mockResolvedValue({ peaks, rms: peaks, durationSec })
  }

  afterEach(async () => {
    await act(() => i18n.changeLanguage('en'))
  })

  it('says how much goes from the end and the duration before and after', async () => {
    wave(428.2, false, false)
    await act(() => i18n.changeLanguage('es'))
    render(section({ value: { endSec: 424.6 } }))
    await lanes()
    expect(line()).toHaveTextContent('Quita 3,6 s del final. 7:08 → 7:04')
    expect(action()).toHaveTextContent('Quitar el corte')
  })

  it('names both ends when both are cut, and its action clears both', async () => {
    const onChange = vi.fn()
    render(section({ value: { startSec: 0.8, endSec: 97.5 }, onChange }))
    await lanes()
    expect(line()).toHaveTextContent(
      'Removes 0.8 s from the start and 2.5 s from the end. 1:40 → 1:36',
    )
    expect(action()).toHaveTextContent('Remove both cuts')
    fireEvent.click(action())
    expect(onChange).toHaveBeenCalledExactlyOnceWith(undefined)
  })

  it('says where the silence is and applies every suggestion', async () => {
    const onChange = vi.fn()
    render(section({ onChange }))
    await lanes()
    expect(line()).toHaveTextContent('There is 9.9 s of silence at the start and 9.9 s at the end.')
    expect(line()).not.toHaveTextContent('→')
    expect(action()).toHaveTextContent('Trim both')
    fireEvent.click(action())
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ startSec: 9.9, endSec: 90.1 })
  })

  it('says how much its action trims when only one end is silent', async () => {
    const onChange = vi.fn()
    wave(100, false, true)
    render(section({ onChange }))
    await lanes()
    expect(line()).toHaveTextContent('There is 9.9 s of silence at the end.')
    expect(action()).toHaveTextContent('Trim 9.9 s')
    fireEvent.click(action())
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ endSec: 90.1 })
  })

  // The line speaks for what will happen, and only the cut that is set will.
  it('states only the cut that is set while the other end still has its suggestion', async () => {
    const onChange = vi.fn()
    render(section({ value: { startSec: 9.9 }, onChange }))
    await lanes()
    expect(line()).toHaveTextContent('Removes 9.9 s from the start. 1:40 → 1:30')
    expect(action()).toHaveTextContent('Remove the cut')
    expect(screen.getByTestId('trim-apply-end')).toBeInTheDocument()
    expect(screen.queryByTestId('trim-apply-start')).not.toBeInTheDocument()
    fireEvent.click(action())
    expect(onChange).toHaveBeenCalledExactlyOnceWith(undefined)
  })

  // To one decimal a cut of a few milliseconds, which the tight zoom is there to place,
  // read as removing nothing.
  it('writes a cut under a tenth to the millisecond', async () => {
    render(section({ value: { startSec: 0.02 } }))
    await lanes()
    expect(line()).toHaveTextContent('Removes 0.020 s from the start.')
  })

  it('stays empty while the wave is read, holding the same room', async () => {
    let decoded: (wave: WaveformResult) => void = () => {}
    ;(window as unknown as { api: { waveform: unknown } }).api.waveform = vi.fn(
      () =>
        new Promise((resolve) => {
          decoded = resolve
        }),
    )
    const reserved = (): string[] =>
      screen.getAllByTestId('trim-line-sizer').map((el) => el.outerHTML)
    const { rerender } = render(section({ durationSec: 100 }))
    expect(line()).toBeEmptyDOMElement()
    expect(screen.queryByTestId('trim-line-action')).not.toBeInTheDocument()
    const empty = reserved()
    expect(empty).toHaveLength(2)
    await act(async () => decoded(noisyEndsWave()))
    await lanes()
    expect(line()).not.toBeEmptyDOMElement()
    expect(reserved()).toEqual(empty)
    rerender(section())
    expect(reserved()).toEqual(empty)
  })

  // The cut is still applied when the file is converted, and with no lanes this is the only
  // place left to see it and take it off.
  it('still states a staged cut, and can remove it, when the wave could not be read', async () => {
    const onChange = vi.fn()
    ;(window as unknown as { api: { waveform: unknown } }).api.waveform = vi
      .fn()
      .mockResolvedValue(null)
    render(section({ value: { endSec: 97.5 }, durationSec: 100, onChange }))
    await screen.findByTestId('trim-wave-failed', undefined, { timeout: 3000 })
    expect(line()).toHaveTextContent('Removes 2.5 s from the end. 1:40 → 1:37')
    fireEvent.click(action())
    expect(onChange).toHaveBeenCalledWith(undefined)
  })

  // Nothing about a cut that is already set waits for the wave.
  it('states a staged cut at once while the wave is read, and can remove it', () => {
    const onChange = vi.fn()
    ;(window as unknown as { api: { waveform: unknown } }).api.waveform = vi.fn(
      () => new Promise(() => {}),
    )
    const value = { startSec: 0.8, endSec: 97.5 }
    render(section({ value, durationSec: 100, onChange }))
    expect(screen.getByTestId('trim-skeleton')).toBeInTheDocument()
    expect(line()).toHaveTextContent(
      'Removes 0.8 s from the start and 2.5 s from the end. 1:40 → 1:36',
    )
    fireEvent.click(action())
    expect(onChange).toHaveBeenCalledExactlyOnceWith(undefined)
  })

  // Without the length of the track there is no "how much" for the end, only where.
  it.each<[string, { startSec?: number; endSec?: number }, string, string]>([
    ['the start', { startSec: 0.8 }, 'Removes 0.8 s from the start.', 'Remove the cut'],
    ['the end', { endSec: 97.5 }, 'Removes everything after 1:37.5.', 'Remove the cut'],
    [
      'both ends',
      { startSec: 0.8, endSec: 97.5 },
      'Removes 0.8 s from the start and everything after 1:37.5.',
      'Remove both cuts',
    ],
  ])(
    'states a cut on %s without durations when the length is not known',
    async (_, value, text, label) => {
      const onChange = vi.fn()
      ;(window as unknown as { api: { waveform: unknown } }).api.waveform = vi
        .fn()
        .mockResolvedValue(null)
      render(section({ value, onChange }))
      expect(line().textContent?.replace(/\u00a0/g, ' ')).toBe(text)
      await screen.findByTestId('trim-wave-failed', undefined, { timeout: 3000 })
      expect(line().textContent?.replace(/\u00a0/g, ' ')).toBe(text)
      expect(action()).toHaveTextContent(label)
      fireEvent.click(action())
      expect(onChange).toHaveBeenCalledExactlyOnceWith(undefined)
    },
  )

  // The length in the tags can fall short of the audio's; an end cut past it is still set.
  it('does not lose an end cut that lies past the length the track claims', () => {
    ;(window as unknown as { api: { waveform: unknown } }).api.waveform = vi.fn(
      () => new Promise(() => {}),
    )
    render(section({ value: { endSec: 97.5 }, durationSec: 97 }))
    expect(line()).toHaveTextContent('Removes everything after 1:37.5.')
  })

  // "3:20 → 3:20" beside a cut reads as if nothing happened.
  it('writes both durations with tenths when they read the same in whole seconds', async () => {
    wave(200.8, false, false)
    await act(() => i18n.changeLanguage('es'))
    render(section({ value: { endSec: 200.3 } }))
    await lanes()
    expect(line()).toHaveTextContent('Quita 0,5 s del final. 3:20,8 → 3:20,3')
  })

  it('holds room for the durations with their tenths', () => {
    render(section())
    expect(screen.getAllByTestId('trim-line-sizer')[0]).toHaveTextContent('8:88:88.8 → 8:88:88.8')
  })

  // The button is the same one through a press, so the keyboard stays on it.
  it('keeps the focus on the action when a press turns it into the opposite one', async () => {
    const { rerender } = render(section())
    await lanes()
    const button = action()
    button.focus()
    rerender(section({ value: { startSec: 9.9, endSec: 90.1 } }))
    expect(action()).toBe(button)
    expect(button).toHaveFocus()
  })

  // With no silence to offer the action goes with the cut it removed; the focus dropped to
  // the page and the next Tab started from the top of the window.
  it('leaves the focus on the line when removing the cut leaves nothing to offer', async () => {
    wave(100, false, false)
    let rerender: (ui: React.JSX.Element) => void = () => {}
    const onChange = vi.fn(() => rerender(section({ onChange })))
    ;({ rerender } = render(section({ value: { startSec: 2 }, onChange })))
    await lanes()
    action().focus()
    fireEvent.click(action())
    expect(screen.queryByTestId('trim-line-action')).not.toBeInTheDocument()
    expect(document.activeElement).toContainElement(line())
    expect(document.body).not.toHaveFocus()
  })

  // Applying from the line moves the cut, and a lane panned away would not show it.
  it('brings a panned lane back onto the cut it applies', async () => {
    let rerender: (ui: React.JSX.Element) => void = () => {}
    const onChange = vi.fn((value) => rerender(section({ value, onChange })))
    ;({ rerender } = render(section({ onChange })))
    await lanes()
    for (let i = 0; i < 10; i++) {
      fireEvent.wheel(screen.getByTestId('trim-overlay-start'), { deltaX: 300, deltaY: 0 })
    }
    fireEvent.click(action())
    expect(screen.getByTestId('trim-handle-start')).toBeInTheDocument()
  })

  it('says it once with the section open, with no pill beside the title', async () => {
    render(section())
    await lanes()
    expect(screen.queryByTestId('trim-detected-pill')).not.toBeInTheDocument()
    expect(screen.queryByTestId('trim-row-sentence')).not.toBeInTheDocument()
  })
})

describe('trim help', () => {
  // Nothing else in the section says that the cues follow the cut.
  it('explains in the title help what the cut does to the Traktor cues, without describing the button with it', () => {
    render(section({ open: false }))
    const help = screen.getByTestId('section-help')
    expect(help).toHaveTextContent(i18n.t('trim.hint'))
    expect(help).toHaveTextContent(i18n.t('trim.cueWarning'))
    expect(screen.getByRole('button', { name: 'Silence trim' })).toHaveAccessibleDescription(
      `${screen.getByTestId('trim-row-sentence').textContent} ${i18n.t('trim.hint')}`,
    )
  })
})

describe('trim layout', () => {
  const inOrder = (...ids: string[]): void => {
    const all = ids.map((id) => screen.getByTestId(id))
    for (const [i, el] of all.slice(1).entries()) {
      expect(
        all[i].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING,
        `${ids[i]} before ${ids[i + 1]}`,
      ).toBeTruthy()
    }
  }

  // The wave is what the cut is decided on, so it comes first and its controls under it.
  it('puts the controls of each lane under its own wave', async () => {
    render(section())
    await screen.findByTestId('trim-lanes', undefined, { timeout: 3000 })
    inOrder('trim-line', 'trim-lane-start', 'trim-controls-start', 'trim-cue-slot')
    inOrder('trim-lane-end', 'trim-controls-end', 'trim-cue-slot')
  })

  // The zoom is about the wave and not the cut, and under it the two did not fit on one line.
  it('puts the zoom of each lane beside its name, over the wave', async () => {
    render(section())
    await screen.findByTestId('trim-lanes', undefined, { timeout: 3000 })
    inOrder('trim-zoom-in-start', 'trim-lane-start', 'trim-controls-start')
    inOrder('trim-zoom-in-end', 'trim-lane-end', 'trim-controls-end')
  })

  // A control that comes and goes would move the ones beside it under the pointer.
  it('keeps every control in place whatever is cut, off while it does not apply', async () => {
    ;(window as unknown as { api: { waveform: unknown } }).api.waveform = vi
      .fn()
      .mockResolvedValue(musicOnlyWave())
    const ids = (): (string | null)[] =>
      [...screen.getByTestId('trim-controls-start').querySelectorAll('[data-testid]')].map((el) =>
        el.getAttribute('data-testid'),
      )
    const { rerender } = render(section())
    await screen.findByTestId('trim-lanes', undefined, { timeout: 3000 })
    const idle = ids()
    expect(idle).toEqual([
      'trim-nudge-back-start',
      'trim-cut-time-start',
      'trim-nudge-forward-start',
      'trim-audition-start',
      'trim-clear-start',
    ])
    expect(screen.getByTestId('trim-nudge-back-start')).toBeDisabled()
    // Nothing to hear and nothing to undo: they keep their place and are not drawn.
    for (const id of ['trim-audition-start', 'trim-clear-start']) {
      expect(screen.getByTestId(id)).toBeDisabled()
      expect(screen.getByTestId(id)).toHaveClass('disabled:invisible')
    }
    rerender(section({ value: { startSec: 2 } }))
    expect(ids()).toEqual(idle)
    expect(screen.getByTestId('trim-clear-start')).toBeEnabled()
  })

  // Only ALAC drops the Traktor cues on the re-encode; an amber warning on the formats
  // that re-anchor them teaches the DJ to skip past the one that matters.
  it('warns about the cues only for a cut in ALAC, holding its line in every format', async () => {
    const value = { startSec: 0.8, endSec: 97.5 }
    const { rerender } = render(section({ value, format: 'alac' }))
    await screen.findByTestId('trim-lanes', undefined, { timeout: 3000 })
    expect(screen.getByTestId('trim-cue-warning')).toHaveTextContent(i18n.t('trim.cueWarningShort'))
    const reserved = screen.getByTestId('trim-cue-sizer').outerHTML
    for (const format of ['mp3', 'aiff', 'flac', 'wav'] as const) {
      rerender(section({ value, format }))
      expect(screen.queryByTestId('trim-cue-warning')).not.toBeInTheDocument()
      expect(screen.getByTestId('trim-cue-sizer').outerHTML).toBe(reserved)
    }
    rerender(section({ format: 'alac' }))
    expect(screen.queryByTestId('trim-cue-warning')).not.toBeInTheDocument()
    expect(screen.getByTestId('trim-cue-sizer').outerHTML).toBe(reserved)
  })
})

describe('TrimSection split entry', () => {
  const sideLong = 8 * 60

  it('offers to split a recording as long as the side of a record', async () => {
    const onSplitSide = vi.fn()
    render(section({ durationSec: sideLong, onSplitSide }))
    fireEvent.click(await screen.findByTestId('trim-split-side'))
    expect(onSplitSide).toHaveBeenCalledTimes(1)
  })

  // An ordinary song keeps the section as it is, and a lossy file would be encoded twice.
  it.each([
    ['a song', { durationSec: sideLong - 1 }],
    ['a lossy file', { durationSec: sideLong, inputPath: '/in/side.mp3' }],
  ])('does not offer it for %s', async (_case, over) => {
    render(section({ onSplitSide: vi.fn(), ...over }))
    await screen.findByTestId('trim-lanes')
    expect(screen.queryByTestId('trim-split-side')).toBeNull()
  })

  // The slot is there on every track, so going from a song to a side moves nothing.
  it('stands in the line kept for the cue warning', async () => {
    render(
      section({
        durationSec: sideLong,
        onSplitSide: vi.fn(),
        format: 'alac',
        value: { startSec: 5 },
      }),
    )
    const slot = await screen.findByTestId('trim-cue-slot')
    expect(slot).toContainElement(screen.getByTestId('trim-split-side'))
    expect(slot).toContainElement(screen.getByTestId('trim-cue-warning'))
  })
})

// The two lanes stopped at 360 px and left half the window empty under them.
describe('TrimSection on the whole window', () => {
  function Maximize(): null {
    const { setMaximized } = useMaximizedSection()
    useEffect(() => setMaximized('trim'), [setMaximized])
    return null
  }
  const mount = (over: Partial<React.ComponentProps<typeof TrimSection>> = {}): void => {
    render(
      <>
        <Maximize />
        {section(over)}
      </>,
    )
  }

  it('says which track it is and keeps every control', async () => {
    mount({ value: { startSec: 5 }, durationSec: 600, onSplitSide: () => {} })
    expect(await screen.findByTestId('maximized-heading')).toHaveTextContent('Dusty')
    for (const id of [
      'trim-line',
      'trim-line-action',
      'trim-cut-time-start',
      'trim-cut-time-end',
      'trim-audition-end',
      'trim-context-start',
      'trim-split-side',
    ])
      expect(await screen.findByTestId(id)).toBeInTheDocument()
  })

  // Two lanes of a few seconds each say nothing of where in the song they are.
  it('marks on the whole song the two stretches the lanes show', async () => {
    mount({ value: { startSec: 9.7, endSec: 90.3 } })
    await screen.findByTestId('trim-overview')
    // 100 s of track, ±5 s round each cut.
    const [start, end] = await screen.findAllByTestId('trim-overview-window')
    expect(Number.parseFloat(start.style.left)).toBeCloseTo(4.7, 1)
    expect(Number.parseFloat(end.style.left)).toBeCloseTo(85.3, 1)
    expect(Number.parseFloat(start.style.width)).toBeCloseTo(10, 1)
  })

  it('moves the nearer lane from there, and only that one', async () => {
    mount()
    const overview = await screen.findByTestId('trim-overview')
    overview.getBoundingClientRect = () => ({ left: 0, width: 1000 }) as DOMRect
    const before = screen.getByTestId('trim-lane-end').getAttribute('data-window')
    fireEvent(overview, new MouseEvent('pointerdown', { clientX: 300, bubbles: true }))
    expect(screen.getByTestId('trim-lane-start')).toHaveAttribute('data-window', '25.00-35.00')
    expect(screen.getByTestId('trim-lane-end')).toHaveAttribute('data-window', before)
  })

  it('says a wave that failed to decode once, with no strip', async () => {
    const api = window as unknown as { api: { waveform: unknown } }
    api.api.waveform = vi.fn().mockResolvedValue(null)
    mount()
    expect(await screen.findByTestId('trim-wave-failed')).toBeInTheDocument()
    expect(screen.queryByTestId('trim-overview')).not.toBeInTheDocument()
  })
})
