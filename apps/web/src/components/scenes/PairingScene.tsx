import { type ReactNode, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { CRATE } from '../../lib/crate'
import {
  PAIRING_ALIKE,
  PAIRING_PARTNERS,
  PAIRING_PICKS,
  PAIRING_SECONDS,
  PAIRING_SUGGESTED,
  PAIRING_TONES,
  PAIRING_TRACK,
  pairingFrame,
  pairingKeyFits,
  pairingTempoNear,
} from '../../lib/scenes'
import { useSceneProgress } from '../../lib/useSceneProgress'
import { Cover, EASE, Glyph, ICONS } from './AppChrome'

const RINGS = (
  <>
    <circle cx="8.5" cy="12" r="5.5" />
    <circle cx="15.5" cy="12" r="5.5" />
  </>
)

const SEED = CRATE[PAIRING_TRACK]
const SEED_TONE = PAIRING_TONES[PAIRING_TRACK]
const SUGGESTED_TIMES = 3

type Key = keyof typeof CRATE

// Rows that come and go fold their height instead of vanishing, so the rows below glide
// into place the way they do when the app takes a track out of one list into another.
function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div
      className="grid"
      style={{
        gridTemplateRows: open ? '1fr' : '0fr',
        opacity: open ? 1 : 0,
        transition: `grid-template-rows 0.5s ${EASE}, opacity 0.3s ease`,
      }}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  )
}

function KeyPill({ tone, fits = false }: { tone: string; fits?: boolean }) {
  return (
    <span
      className={`rounded px-[5px] text-[11px] leading-4 ring-1 ring-inset ${
        fits ? 'text-blue ring-blue/60' : 'text-muted ring-line'
      }`}
    >
      {tone}
    </span>
  )
}

function MatchButton({ hover, pressed }: { hover: boolean; pressed: boolean }) {
  return (
    <span
      className={`grid size-7 flex-none place-items-center rounded-md border transition-[background-color,border-color,color,transform] duration-150 ${
        pressed
          ? 'border-blue bg-blue text-bg'
          : hover
            ? 'border-blue/60 text-blue'
            : 'border-transparent text-blue'
      }`}
      style={{ transform: pressed ? 'scale(0.92)' : 'none' }}
    >
      <Glyph size={15}>{RINGS}</Glyph>
    </span>
  )
}

function Line({ track }: { track: Key }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block truncate text-[13px] font-medium text-fg">{CRATE[track].title}</span>
      <span className="block truncate text-[11.5px] text-muted">{CRATE[track].artist}</span>
    </span>
  )
}

function Heading({ children }: { children: ReactNode }) {
  return <p className="pt-4 pb-1 text-[11.5px] font-medium text-muted">{children}</p>
}

export default function PairingScene() {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  const frame = pairingFrame(useSceneProgress(ref, PAIRING_SECONDS * 1000))

  return (
    <div
      ref={ref}
      data-testid="pairing-scene"
      className="grid gap-4 md:grid-cols-[17rem_minmax(0,1fr)]"
    >
      <div
        aria-hidden="true"
        className="flex items-center gap-3 self-start rounded-xl border border-line bg-bg p-3 text-left"
      >
        <span className="size-14 flex-none overflow-hidden rounded-lg">
          <Cover src={SEED.cover} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] font-semibold text-fg">{SEED.title}</span>
          <span className="block truncate text-[11.5px] text-muted">{SEED.artist}</span>
          <span className="mt-1.5 flex items-center gap-2 text-[11.5px] text-muted tabular-nums">
            <KeyPill tone={SEED_TONE.key} />
            {SEED_TONE.bpm}
          </span>
        </span>
      </div>

      <div
        aria-hidden="true"
        className="min-w-0 rounded-xl border border-line bg-bg px-4 pt-4 pb-4 text-left"
      >
        <p className="flex items-center gap-2 text-sm font-semibold text-fg">
          <Glyph size={13}>{ICONS.chevron}</Glyph>
          Matching
        </p>

        <div className="mt-3 overflow-hidden rounded-lg border border-line">
          {[...PAIRING_PARTNERS, ...PAIRING_PICKS].map((key, i) => (
            <Fold key={key} open={frame.partners.includes(key)}>
              <div
                className={`flex items-center gap-3 bg-surface px-3 py-2 ${i > 0 ? 'border-t border-line' : ''}`}
              >
                <span className="text-blue">
                  <Glyph size={14}>{RINGS}</Glyph>
                </span>
                <Line track={key} />
                <KeyPill tone={PAIRING_TONES[key].key} />
              </div>
            </Fold>
          ))}
        </div>

        <Fold open={frame.suggested.length > 0}>
          <Heading>{t('home.matching.editor.suggested')}</Heading>
          {PAIRING_SUGGESTED.map((key) => (
            <div key={key} className="flex items-center gap-2.5 py-1.5 pr-1.5 pl-3">
              <Line track={key} />
              <span className="min-w-[22px] text-right text-xs text-muted tabular-nums">
                {SUGGESTED_TIMES}×
              </span>
              <MatchButton hover={frame.hover === key} pressed={frame.pressed === key} />
            </div>
          ))}
        </Fold>

        <Heading>{t('home.matching.editor.alike')}</Heading>
        {PAIRING_ALIKE.map((key) => {
          const tone = PAIRING_TONES[key]
          return (
            <Fold key={key} open={frame.alike.includes(key)}>
              <div className="flex items-center gap-2.5 py-1.5 pr-1.5 pl-3">
                <Line track={key} />
                <span className="flex w-10 justify-end">
                  <KeyPill tone={tone.key} fits={pairingKeyFits(tone.key, SEED_TONE.key)} />
                </span>
                <span
                  className={`w-[26px] text-right text-xs tabular-nums ${
                    pairingTempoNear(tone.bpm, SEED_TONE.bpm) ? 'text-muted' : 'text-faint'
                  }`}
                >
                  {tone.bpm}
                </span>
                <MatchButton hover={frame.hover === key} pressed={frame.pressed === key} />
              </div>
            </Fold>
          )
        })}
        <p className="px-3 pt-0.5 text-xs text-muted">{t('home.matching.editor.more')}</p>

        <div className="mt-3 flex h-8 items-center gap-2 rounded-md border border-line bg-field px-2.5 text-[12.5px] text-faint">
          <Glyph size={13}>{ICONS.search}</Glyph>
          {t('home.matching.editor.search')}
        </div>
      </div>
    </div>
  )
}
