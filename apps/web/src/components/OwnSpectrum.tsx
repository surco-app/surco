import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { trackOwnSpectrum } from '../lib/analytics'
import { sampleRateOf, spectrogram } from '../lib/ownSpectrum'
import { btnPrimary } from '../lib/ui'
import { H2, TEXT } from './Wide'

const COLUMNS = 1200
const ROWS = 512
// Decoded, a file takes several times its size in memory, and a phone closes the page.
const MAX_BYTES = 300_000_000

type State = 'empty' | 'reading' | 'unsupported' | 'failed' | { name: string; top: number }

async function open(file: File) {
  if (file.size > MAX_BYTES) return null
  const data = await file.arrayBuffer()
  const rate = sampleRateOf(new Uint8Array(data))
  return rate ? { data, rate } : null
}

function paint(canvas: HTMLCanvasElement, levels: Uint8ClampedArray) {
  const context = canvas.getContext('2d') as CanvasRenderingContext2D
  // The colours come from the page's own tokens: a pixel of each says what they are in numbers.
  const colour = (token: string) => {
    context.fillStyle = getComputedStyle(canvas).getPropertyValue(token)
    context.fillRect(0, 0, 1, 1)
    return context.getImageData(0, 0, 1, 1).data
  }
  const quiet = colour('--color-blue')
  const loud = colour('--color-fg')
  const image = context.createImageData(COLUMNS, ROWS)
  levels.forEach((level, i) => {
    const share = (level / 255) ** 3
    for (let c = 0; c < 3; c++) image.data[i * 4 + c] = quiet[c] + (loud[c] - quiet[c]) * share
    image.data[i * 4 + 3] = level
  })
  context.putImageData(image, 0, 0)
}

export default function OwnSpectrum() {
  const { t } = useTranslation()
  const canvas = useRef<HTMLCanvasElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const turn = useRef(0)
  const [state, setState] = useState<State>('empty')
  const [over, setOver] = useState(false)
  const drawn = typeof state === 'object' ? state : null

  const read = async (file: File | undefined) => {
    if (!file) return
    // A second file dropped while the first is being read takes its place.
    turn.current += 1
    const mine = turn.current
    setState('reading')
    try {
      const opened = await open(file)
      if (mine !== turn.current) return
      if (!opened) {
        trackOwnSpectrum('unsupported')
        return setState('unsupported')
      }
      // Safari refuses the FLAC some converters write out of an MP3, whose header gives a block
      // size they do not use. Correcting it there makes Safari stop after a few seconds of music.
      const audio = await new OfflineAudioContext(1, 1, opened.rate).decodeAudioData(opened.data)
      const channels = Array.from({ length: audio.numberOfChannels }, (_, i) =>
        audio.getChannelData(i),
      )
      const levels = await spectrogram(channels, COLUMNS, ROWS)
      if (mine !== turn.current || !canvas.current) return
      paint(canvas.current, levels)
      setState({ name: file.name, top: opened.rate / 2 })
      trackOwnSpectrum('drawn')
    } catch {
      if (mine !== turn.current) return
      setState('failed')
      trackOwnSpectrum('failed')
    }
  }

  const step = drawn && drawn.top > 24000 ? 20000 : 5000
  const marks = drawn
    ? Array.from({ length: Math.ceil(drawn.top / step) - 1 }, (_, i) => (i + 1) * step)
    : []

  return (
    <>
      <div className="grid gap-x-16 gap-y-3.5 lg:grid-cols-[1fr_1.4fr]">
        <h2 className={H2}>{t('ownSpectrum.title')}</h2>
        <p className={TEXT}>{t('ownSpectrum.lede')}</p>
      </div>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the button inside does the same for whoever cannot drag. */}
      <div
        data-testid="own-spectrum"
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          void read(e.dataTransfer.files[0])
        }}
        className={`relative h-[clamp(260px,50vh,520px)] overflow-hidden rounded-[14px] border transition-colors ${
          over ? 'border-blue' : 'border-line'
        }`}
      >
        <canvas
          ref={canvas}
          width={COLUMNS}
          height={ROWS}
          role="img"
          aria-label={drawn ? t('ownSpectrum.alt', { name: drawn.name }) : undefined}
          aria-hidden={!drawn}
          className={`size-full ${drawn ? '' : 'invisible'}`}
        />
        {drawn &&
          marks.map((hz) => (
            <span
              key={hz}
              aria-hidden="true"
              style={{ bottom: `${(100 * hz) / drawn.top}%` }}
              className="absolute left-3 translate-y-1/2 rounded bg-bg px-1.5 font-mono text-xs text-muted"
            >
              {hz / 1000} kHz
            </span>
          ))}
        {!drawn && (
          <div className="absolute inset-0 grid place-items-center">
            <button
              type="button"
              onClick={() => input.current?.click()}
              disabled={state === 'reading'}
              className={`inline-flex px-5 py-3 ${btnPrimary}`}
            >
              {t(state === 'reading' ? 'ownSpectrum.reading' : 'ownSpectrum.choose')}
            </button>
          </div>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept=".flac,.wav"
        hidden
        data-testid="own-spectrum-file"
        onChange={(e) => {
          void read(e.target.files?.[0])
          // Choosing the same file again has to count as a change.
          e.target.value = ''
        }}
      />
      <div className="flex min-h-7 flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <p role="status" className="min-w-0 wrap-anywhere text-muted">
          {state === 'failed' || state === 'unsupported'
            ? t(`ownSpectrum.${state}`)
            : (drawn?.name ?? '')}
        </p>
        {drawn && (
          <button
            type="button"
            onClick={() => input.current?.click()}
            className="cursor-pointer font-medium text-blue"
          >
            {t('ownSpectrum.another')}
          </button>
        )}
      </div>
    </>
  )
}
