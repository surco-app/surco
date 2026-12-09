import { createRef, type ReactNode, type RefObject, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { CRATE } from '../../lib/crate'
import {
  PLAYER_DECK_A,
  PLAYER_ORDER,
  PLAYER_ROWS,
  PLAYER_SCORES,
  PLAYER_SECONDS,
  type PlayerKey,
  pairingKeyFits,
  playerFrame,
  playerShift,
  playerTone,
  playerVocal,
} from '../../lib/scenes'
import { useSceneProgress } from '../../lib/useSceneProgress'
import { CUES_TRACK_ENVELOPE, CUES_ZOOM_ENVELOPE } from '../../lib/waveforms'
import { AppWave, AppWindow, Cover, EASE, Glyph, ICONS, SceneCursor } from './AppChrome'

const ROW_HEIGHT = 34
const SPACED_PERCENT = ['es', 'ca', 'de', 'fr']
const HOT_CUES = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']
// The app paints a deck's hot cues in the colour each one was saved with; these are the
// palette's own, in the order the app's two decks show them.
const CUE_COLOURS: Record<string, string[]> = {
  a: ['amber', 'green', 'blue', 'green', 'blue', 'red'],
  b: ['amber', 'green', 'blue', 'green', 'blue'],
}
const REVERSED_OVERVIEW = [...CUES_TRACK_ENVELOPE].reverse()
const REVERSED_DETAIL = [...CUES_ZOOM_ENVELOPE].reverse()
const TICKS = Array.from({ length: 11 }, (_, i) => i)
// The range the app opens a deck on, which scales how far the cap sits from its centre.
const TEMPO_RANGE = 10
const BEAT_LINES = Array.from({ length: 16 }, (_, i) => i)

type Which = 'a' | 'b'

const TONE = {
  a: { text: 'text-blue', bg: 'bg-blue', border: 'border-blue', fill: 'fill-blue/80' },
  b: { text: 'text-amber', bg: 'bg-amber', border: 'border-amber', fill: 'fill-amber/80' },
} as const

const CHIP = {
  amber: 'bg-amber',
  green: 'bg-green',
  blue: 'bg-blue',
  red: 'bg-red',
} as const

const number = (language: string, value: number, digits: number, signed = false) =>
  new Intl.NumberFormat(language, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    signDisplay: signed ? 'exceptZero' : 'auto',
  }).format(value)

const percent = (language: string, text: string) =>
  `${text}${SPACED_PERCENT.includes(language.split('-')[0]) ? ' ' : ''}%`

function Knob({ label }: { label: string }) {
  return (
    <span className="flex flex-col items-center gap-0.5">
      <span className="relative block size-4 rounded-full border border-edge">
        <i className="absolute top-px left-1/2 block h-1.5 w-px -translate-x-1/2 bg-fg" />
      </span>
      <span className="text-[8px] tracking-wide text-faint">{label}</span>
    </span>
  )
}

function Transport({ which, labels }: { which: Which; labels: Record<string, string> }) {
  const pill = (text: string, label: string, flank: [string, string]) => (
    <span className="flex flex-col items-center gap-0.5">
      <span className="flex h-6 items-center gap-2 rounded-md bg-bg2 px-1.5 text-[11px] text-fg">
        <span className="text-faint">{flank[0]}</span>
        {text}
        <span className="text-faint">{flank[1]}</span>
      </span>
      <span className="text-[9px] text-faint">{label}</span>
    </span>
  )
  return (
    <div className="flex items-start justify-between gap-1.5">
      <span
        className={`grid h-6 w-11 place-items-center rounded-md border ${TONE[which].border} ${TONE[which].text}`}
      >
        <Glyph size={11}>{ICONS.play}</Glyph>
      </span>
      {pill('Cue', labels.call, ['‹', '›'])}
      {pill('8', labels.loop, ['‹', '›'])}
      {pill('16', labels.jump, ['«', '»'])}
    </div>
  )
}

function Deck({
  which,
  track,
  run,
  dropping,
  detailRef,
  labels,
  strip,
}: {
  which: Which
  track: PlayerKey | null
  run: number
  dropping: boolean
  detailRef?: RefObject<HTMLDivElement | null>
  labels: Record<string, string>
  strip: ReactNode
}) {
  const crate = track ? CRATE[track] : null
  const tone = track ? playerTone(track) : null
  const base = playerTone(PLAYER_DECK_A)
  const keyFits = which === 'b' && tone && base ? pairingKeyFits(tone.key, base.key) : false
  const cues = CUE_COLOURS[which]
  const wave = which === 'a' ? CUES_TRACK_ENVELOPE : REVERSED_OVERVIEW
  const close = which === 'a' ? CUES_ZOOM_ENVELOPE : REVERSED_DETAIL
  return (
    <div
      data-testid={`player-deck-${which}`}
      data-loaded={track ? 'true' : 'false'}
      className="flex min-w-0 flex-col gap-2"
    >
      <div className="flex h-10 items-center gap-2.5">
        <span className={`text-[11px] font-semibold ${TONE[which].text}`}>
          {which.toUpperCase()}
        </span>
        {crate && (
          <>
            <span className="size-10 flex-none overflow-hidden rounded-md">
              <Cover src={crate.cover} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-semibold text-fg">
                {crate.title}
              </span>
              <span className="block truncate text-[11.5px] text-muted">{crate.artist}</span>
            </span>
            <span className="flex flex-col items-end leading-tight">
              <span className="text-[13px] text-fg tabular-nums">−{crate.duration}</span>
              {tone && (
                <span
                  className={`text-[12px] font-semibold tabular-nums ${keyFits ? 'text-green' : 'text-fg'}`}
                >
                  {tone.key}
                </span>
              )}
            </span>
          </>
        )}
      </div>
      <div className="relative h-8 overflow-hidden rounded-sm bg-bg2">
        {crate && (
          <>
            <AppWave values={wave} className={TONE[which].fill} amp={36} />
            <i
              className="absolute inset-y-0 block w-px bg-fg"
              style={{ left: `${run * 40}%`, transition: 'none' }}
            />
          </>
        )}
      </div>
      <div className="grid grid-cols-8 gap-1">
        {HOT_CUES.map((letter, i) => {
          const colour = crate ? cues[i] : undefined
          return (
            <span
              key={letter}
              className={`flex h-5 items-center gap-1 rounded-sm px-1 text-[10px] font-semibold ${
                colour ? 'bg-highlight text-fg' : 'bg-bg2 text-faint/60'
              }`}
            >
              <i
                className={`grid size-3 place-items-center rounded-[2px] text-[8px] text-bg not-italic ${
                  colour ? CHIP[colour as keyof typeof CHIP] : 'bg-transparent'
                }`}
              >
                {letter}
              </i>
            </span>
          )
        })}
      </div>
      <div
        ref={detailRef}
        className={`relative h-24 overflow-hidden rounded-sm bg-bg2 transition-shadow duration-200 ${
          dropping ? 'shadow-[inset_0_0_0_1px_var(--color-blue)]' : ''
        }`}
      >
        {crate ? (
          <>
            <div
              className="absolute inset-y-0 left-0 w-[200%]"
              style={{ transform: `translateX(${-run * 30}%)` }}
            >
              <span className="absolute inset-x-0 top-5 bottom-1">
                <AppWave values={close} className={TONE[which].fill} />
              </span>
              {BEAT_LINES.map((n) => (
                <i
                  key={n}
                  className="absolute top-4 bottom-0 block w-px bg-red opacity-80"
                  style={{ left: `${(n / BEAT_LINES.length) * 100}%` }}
                />
              ))}
            </div>
            <i className="absolute inset-y-0 left-1/4 block w-px bg-fg/80" />
          </>
        ) : (
          <span className="absolute inset-0 grid place-items-center text-[11.5px] text-faint">
            {labels.drop}
          </span>
        )}
      </div>
      <Transport which={which} labels={labels} />
      <div className="lg:hidden">{strip}</div>
    </div>
  )
}

// Deck B plays at A's tempo once Sync is on, so it reads A's BPM and the pitch the fader
// must carry to get there; until then both decks read their own file's tempo.
function tempoOf(which: Which, track: PlayerKey | null, synced: boolean) {
  const own = track ? playerTone(track) : null
  const reference = playerTone(PLAYER_DECK_A)
  const follows = which === 'b' && synced && reference
  return {
    bpm: follows ? reference.bpm : own?.bpm,
    shift: follows && track ? (playerShift(track) ?? 0) : 0,
    lit: which === 'b' && synced,
    master: which === 'a',
  }
}

function TempoStrip({
  which,
  track,
  synced,
  language,
}: {
  which: Which
  track: PlayerKey | null
  synced: boolean
  language: string
}) {
  const { bpm, shift, lit } = tempoOf(which, track, synced)
  return (
    <div className="flex items-center gap-3 text-[12px] tabular-nums">
      <span
        data-testid={`player-sync-strip-${which}`}
        data-on={lit ? 'true' : 'false'}
        className={`grid h-6 w-14 place-items-center rounded-md border text-[10px] font-semibold transition-colors duration-300 ${
          lit ? 'border-amber bg-amber/15 text-amber' : 'border-line text-faint/70'
        }`}
      >
        Sync
      </span>
      <span className="text-[14px] font-semibold text-fg">
        {bpm ? number(language, bpm, 2) : '–'}
      </span>
      <span className="text-muted">
        {track ? percent(language, number(language, shift, 2, true)) : ''}
      </span>
      {which === 'a' && track && <span className="text-[9px] font-semibold text-blue">Master</span>}
    </div>
  )
}

function Tempo({
  which,
  track,
  synced,
  language,
}: {
  which: Which
  track: PlayerKey | null
  synced: boolean
  language: string
}) {
  const { bpm, shift, lit, master } = tempoOf(which, track, synced)
  const at = (shift / TEMPO_RANGE) * 50
  return (
    <div className="flex w-16 flex-none flex-col items-center gap-1.5 pt-2">
      <span
        data-testid={`player-sync-${which}`}
        data-on={lit ? 'true' : 'false'}
        className={`grid h-6 w-full place-items-center rounded-md border text-[10px] font-semibold transition-colors duration-300 ${
          lit ? 'border-amber bg-amber/15 text-amber' : 'border-line text-faint/70'
        }`}
      >
        Sync
      </span>
      <span className="text-[15px] font-semibold text-fg tabular-nums">
        {bpm ? number(language, bpm, 2) : '–'}
      </span>
      <span className="text-[10px] text-muted tabular-nums">
        {track ? percent(language, number(language, shift, 2, true)) : ''}
      </span>
      <span
        className={`rounded px-1.5 text-[9px] font-semibold ${
          master && track ? `${TONE[which].bg}/20 ${TONE[which].text}` : 'bg-bg2 text-faint/70'
        }`}
      >
        Master
      </span>
      <span className="flex h-24 w-full">
        <span className="flex w-4 flex-none items-center justify-center">
          <i className="block size-1 rounded-full bg-faint/60" />
        </span>
        <span className="relative flex flex-1 justify-center">
          <span className="pointer-events-none absolute inset-y-1 inset-x-0 flex flex-col justify-between">
            {TICKS.map((n) => (
              <i
                key={n}
                className={`block h-px self-center bg-line ${n === 5 ? 'w-full' : 'w-3/4'}`}
              />
            ))}
          </span>
          <i className="absolute inset-y-0 block w-1 rounded-full bg-line" />
          <i
            className={`absolute block w-1 rounded-full ${TONE[which].bg}`}
            style={{
              top: `${50 + Math.min(at, 0)}%`,
              height: `${Math.abs(at)}%`,
              transition: `top 0.6s ${EASE}, height 0.6s ${EASE}`,
            }}
          />
          <i
            className="absolute left-1/2 block h-3 w-10 -translate-x-1/2 -translate-y-1/2 rounded-[3px] bg-[color-mix(in_srgb,var(--color-fg)_38%,var(--color-bg))]"
            style={{ top: `${50 + at}%`, transition: `top 0.6s ${EASE}` }}
          >
            <b
              className={`absolute top-1/2 left-1/2 block h-0.5 w-3 -translate-x-1/2 -translate-y-1/2 ${TONE[which].bg}`}
            />
          </i>
        </span>
        <span
          className={`flex w-5 flex-none items-center justify-center ${TONE[which].text} ${track ? '' : 'opacity-40'}`}
        >
          <Glyph size={14}>{ICONS.note}</Glyph>
        </span>
      </span>
      <span className="flex w-full justify-center gap-1 text-faint">
        <span className="grid h-6 flex-1 place-items-center rounded-md bg-bg2">
          <Glyph size={11}>
            <path d="M5 12h14" />
          </Glyph>
        </span>
        <span className="grid h-6 flex-1 place-items-center rounded-md bg-bg2">
          <Glyph size={11}>
            <path d="M5 12h14M12 5v14" />
          </Glyph>
        </span>
      </span>
    </div>
  )
}

function Mixer({ playing }: { playing: Record<Which, boolean> }) {
  const channel = (which: Which) => (
    <span className="flex items-stretch gap-1">
      <span className="relative block w-3">
        <i className="absolute inset-y-0 left-1/2 block w-[3px] -translate-x-1/2 rounded-full bg-line" />
        <i className="absolute top-0 left-1/2 block h-2.5 w-3 -translate-x-1/2 rounded-[3px] bg-fg/70" />
      </span>
      <span className="flex items-end gap-px">
        {[0, 1].map((bar) => (
          <i
            key={bar}
            className="block w-[3px] rounded-full bg-green transition-[height] duration-500"
            style={{ height: playing[which] ? `${64 + bar * 12}%` : '6%' }}
          />
        ))}
      </span>
    </span>
  )
  const knobs = (
    <span className="flex flex-col gap-2.5">
      <Knob label="TRIM" />
      <Knob label="HI" />
      <Knob label="MID" />
      <Knob label="LOW" />
    </span>
  )
  return (
    <div className="flex w-44 flex-none flex-col items-center gap-3 pt-2">
      <div className="flex h-44 items-stretch justify-center gap-3">
        {knobs}
        {channel('a')}
        {channel('b')}
        {knobs}
      </div>
      <span className="relative block h-3 w-full">
        <i className="absolute inset-x-0 top-1/2 block h-[3px] -translate-y-1/2 rounded-full bg-line" />
        <i className="absolute top-0 left-1/2 block h-3 w-3.5 -translate-x-1/2 rounded-[3px] bg-fg/70" />
      </span>
    </div>
  )
}

function ListRow({
  rowKey,
  index,
  fitShown,
  referenced,
  sorted,
  onB,
  language,
  rowRef,
}: {
  rowKey: PlayerKey
  index: number
  fitShown: boolean
  referenced: boolean
  sorted: boolean
  onB: boolean
  language: string
  rowRef?: RefObject<HTMLDivElement | null>
}) {
  const { t } = useTranslation()
  const crate = CRATE[rowKey]
  const tone = playerTone(rowKey)
  const base = playerTone(PLAYER_DECK_A)
  const score = PLAYER_SCORES[rowKey]
  const shift = referenced && rowKey !== PLAYER_DECK_A ? playerShift(rowKey) : null
  const keyFits =
    referenced && rowKey !== PLAYER_DECK_A && tone && base
      ? pairingKeyFits(tone.key, base.key)
      : null
  const vocal = referenced && playerVocal(rowKey)
  const shown = fitShown && score !== null
  return (
    <div
      ref={rowRef}
      data-testid="player-row"
      data-key={rowKey}
      data-order={index}
      data-fit={shown ? score : ''}
      className={`absolute inset-x-0 top-0 flex items-center gap-2 rounded-md px-2 text-[12.5px] sm:gap-2.5 ${
        onB ? 'bg-blue/15 shadow-[inset_0_0_0_1px_var(--color-blue)]' : ''
      }`}
      style={{
        height: ROW_HEIGHT,
        transform: `translateY(${index * ROW_HEIGHT}px)`,
        transition: sorted ? `transform 0.7s ${EASE}` : 'none',
      }}
    >
      <span className="size-6 flex-none overflow-hidden rounded">
        <Cover src={crate.cover} />
      </span>
      <span className="min-w-0 flex-[2.2] truncate text-fg">
        {crate.title}
        <span className="block truncate text-[11px] text-muted md:hidden">{crate.artist}</span>
      </span>
      <span className="hidden min-w-0 flex-1 truncate text-muted md:block">{crate.artist}</span>
      <span className="flex w-[4.5rem] flex-none items-baseline gap-1 tabular-nums text-fg sm:w-24">
        {tone ? tone.bpm : ''}
        {shift !== null && (
          <span className="text-[10px] text-faint">
            {percent(language, number(language, shift, 1, true))}
          </span>
        )}
      </span>
      <span className="hidden w-14 flex-none items-center gap-1.5 sm:flex">
        {tone && (
          <>
            <i
              className={`block size-1.5 flex-none rounded-full ${
                keyFits === null ? 'bg-transparent' : keyFits ? 'bg-green' : 'bg-amber'
              }`}
            />
            <span
              className={`rounded px-1 text-[11px] ring-1 ring-inset ${
                keyFits ? 'text-blue ring-blue/60' : 'text-subtle ring-line'
              }`}
            >
              {tone.key}
            </span>
          </>
        )}
      </span>
      <span className="grid w-4 flex-none place-items-center text-faint">
        {vocal && (
          <span data-testid="player-mic" role="img" aria-label={t('home.player.ui.vocal')}>
            <Glyph size={12}>
              <rect x="9" y="2" width="6" height="11" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0M12 18v4" />
            </Glyph>
          </span>
        )}
      </span>
      <span className="flex w-[4.5rem] flex-none items-center justify-end gap-1.5 sm:w-24">
        <span className="h-1 w-6 overflow-hidden rounded-full bg-line sm:w-10">
          <i
            className="block h-full rounded-full bg-blue"
            style={{
              width: shown ? `${score}%` : '0%',
              opacity: score !== null && score >= 60 ? 1 : 0.5,
              transition: `width 0.5s ${EASE}`,
            }}
          />
        </span>
        <span
          className="w-9 text-right text-xs font-semibold text-fg tabular-nums transition-opacity duration-300"
          style={{ opacity: fitShown ? 1 : 0 }}
        >
          {referenced && score === null
            ? '–'
            : score !== null
              ? percent(language, String(score))
              : ''}
        </span>
      </span>
    </div>
  )
}

export default function PlayerScene() {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const ref = useRef<HTMLDivElement>(null)
  const win = useRef<HTMLDivElement>(null)
  const detailA = useRef<HTMLDivElement>(null)
  const rows = useRef(
    Object.fromEntries(PLAYER_ROWS.map((r) => [r.key, createRef<HTMLDivElement>()])),
  ).current as Record<PlayerKey, RefObject<HTMLDivElement | null>>
  const frame = playerFrame(useSceneProgress(ref, PLAYER_SECONDS * 1000))
  const order = PLAYER_ORDER(frame)
  const scored = PLAYER_ROWS.filter((r) => r.key !== PLAYER_DECK_A).map((r) => r.key)
  const onB: PlayerKey | null = frame.b ? order[0] : null
  const deckA: PlayerKey | null = frame.a ? PLAYER_DECK_A : null
  const ui = (key: string) => t(`home.player.ui.${key}`)
  const labels = { call: ui('call'), loop: ui('loop'), jump: ui('jump'), drop: ui('drop') }
  const target =
    frame.cursor === 'hidden'
      ? null
      : frame.cursor === 'deckA'
        ? detailA
        : frame.cursor === 'baseRow'
          ? rows[PLAYER_DECK_A]
          : rows[order[0]]
  const playing = { a: frame.a && frame.run > 0, b: frame.b && frame.run > 0 }

  return (
    <div ref={ref}>
      <AppWindow
        windowRef={win}
        action={
          <span className="inline-flex rounded-[9px] border border-line bg-field p-0.5 text-[12.5px]">
            <span className="rounded-[7px] px-2.5 py-0.5 text-subtle">{ui('list')}</span>
            <span className="rounded-[7px] bg-highlight px-2.5 py-0.5 text-fg shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-fg)_16%,transparent)]">
              {ui('player')}
            </span>
          </span>
        }
      >
        <div className="grid gap-y-3 px-3 pt-3 pb-2 lg:grid-cols-[minmax(0,1fr)_auto_auto_auto_minmax(0,1fr)] lg:gap-x-3 lg:px-4">
          <Deck
            which="a"
            track={deckA}
            run={frame.run}
            dropping={frame.cursor === 'deckA'}
            detailRef={detailA}
            labels={labels}
            strip={<TempoStrip which="a" track={deckA} synced={false} language={language} />}
          />
          <div className="hidden lg:block">
            <Tempo which="a" track={deckA} synced={false} language={language} />
          </div>
          <div className="hidden lg:block">
            <Mixer playing={playing} />
          </div>
          <div className="hidden lg:block">
            <Tempo which="b" track={onB} synced={frame.sync} language={language} />
          </div>
          <Deck
            which="b"
            track={onB}
            run={frame.run}
            dropping={false}
            labels={labels}
            strip={<TempoStrip which="b" track={onB} synced={frame.sync} language={language} />}
          />
        </div>

        <div className="flex flex-col gap-1 border-t border-line px-3 pt-2.5 pb-3 lg:px-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-1 text-[12px] text-muted">
            <span className="tabular-nums">
              {t('home.player.ui.tracks', { count: PLAYER_ROWS.length })}
            </span>
            <span className="flex-1" />
            <span data-testid="player-fit" className="flex items-center gap-1.5">
              {ui('fitWith')}
              <span className="inline-flex rounded-md bg-field p-0.5 text-[11px]">
                <span data-testid="player-fit-off" className="px-2 py-0.5 text-faint">
                  {ui('off')}
                </span>
                <span
                  data-testid="player-fit-auto"
                  data-checked=""
                  className="rounded bg-highlight px-2 py-0.5 text-fg"
                >
                  {ui('auto')}
                </span>
                <span data-testid="player-fit-a" className="px-2 py-0.5 text-faint">
                  A
                </span>
                <span data-testid="player-fit-b" className="px-2 py-0.5 text-faint">
                  B
                </span>
              </span>
            </span>
            <span className="hidden h-7 w-36 items-center gap-1.5 rounded-lg border border-line bg-field px-2 text-faint sm:flex">
              <Glyph size={12}>{ICONS.search}</Glyph>
              {ui('search')}
            </span>
          </div>
          <div className="flex items-center gap-2 px-2 text-[11px] text-faint sm:gap-2.5">
            <span className="w-6 flex-none" />
            <span className="min-w-0 flex-[2.2] truncate">{ui('title')}</span>
            <span className="hidden min-w-0 flex-1 truncate md:block">{ui('artist')}</span>
            <span className="w-[4.5rem] flex-none sm:w-24">{ui('bpm')}</span>
            <span className="hidden w-14 flex-none sm:block">{ui('key')}</span>
            <span className="w-4 flex-none" />
            <span className="w-[4.5rem] flex-none text-right font-semibold text-fg sm:w-24">
              {ui('fit')}
              {frame.sorted ? ' ↓' : ''}
            </span>
          </div>
          <div className="relative" style={{ height: PLAYER_ROWS.length * ROW_HEIGHT }}>
            {PLAYER_ROWS.map(({ key }) => (
              <ListRow
                key={key}
                rowKey={key}
                index={order.indexOf(key)}
                fitShown={key === PLAYER_DECK_A ? frame.a : scored.indexOf(key) < frame.fits}
                referenced={frame.a}
                sorted={frame.sorted}
                onB={onB === key}
                language={language}
                rowRef={rows[key]}
              />
            ))}
          </div>
        </div>
        <SceneCursor container={win} target={target} />
      </AppWindow>
    </div>
  )
}
