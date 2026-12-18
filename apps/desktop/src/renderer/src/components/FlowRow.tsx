import type { TFunction } from 'i18next'
import type React from 'react'
import type { CueFlow, PhraseKind } from '../../../shared/cueFlows'
import type { CueSlots } from '../../../shared/cueRules'
import { hotCueColor, MEMORY_CUE_COLOR, padLetterColor } from '../../../shared/rekordboxCueColors'
import { flowDescription, flowName } from '../lib/cueFlowName'
import {
  type FlowTimeline,
  flowTimeline,
  TIMELINE_DROPS,
  TIMELINE_MS,
  TIMELINE_PHRASES,
} from '../lib/flowTimeline'
import { cueLetter } from '../lib/rowCues'
import type { SelectOption } from './Select'
import { Tooltip } from './Tooltip'

const WIDTH = 304
const HEIGHT = 44
const EDGE = 6
const BAND = 16
// How loud each phrase of the example track is drawn, so it reads as a track with two drops
// and not as a ruler.
const ENERGY: Record<PhraseKind, number> = {
  intro: 0.35,
  up: 0.6,
  chorus: 1,
  down: 0.4,
  outro: 0.3,
}
const xOf = (ms: number): number => EDGE + (ms / TIMELINE_MS) * (WIDTH - 2 * EDGE)

function Timeline({ plan, testid }: { plan: FlowTimeline; testid: string }): React.JSX.Element {
  return (
    <svg
      data-testid={`${testid}-timeline`}
      aria-hidden="true"
      width={WIDTH}
      height={HEIGHT}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      className="shrink-0 text-fg-faint"
    >
      {TIMELINE_PHRASES.map((p, i) => {
        const end = TIMELINE_PHRASES[i + 1]?.ms ?? TIMELINE_MS
        const h = BAND * ENERGY[p.kind]
        return (
          <rect
            key={p.ms}
            x={xOf(p.ms)}
            y={HEIGHT - h}
            width={xOf(end) - xOf(p.ms) - 1}
            height={h}
            rx={1}
            fill="currentColor"
            opacity={0.25}
          />
        )
      })}
      {TIMELINE_DROPS.map((ms) => (
        <path
          key={ms}
          d={`M${xOf(ms)} 24V${HEIGHT}`}
          stroke="currentColor"
          strokeDasharray="2 2"
          opacity={0.6}
        />
      ))}
      {plan.calls.map((ms) => (
        <path
          key={ms}
          data-testid={`${testid}-call`}
          data-ms={ms}
          d={`M${xOf(ms) - 4} 1h8l-4 6z`}
          fill={MEMORY_CUE_COLOR}
        />
      ))}
      {plan.hots.map((h) => {
        const fill = hotCueColor(h.color)
        const letter = cueLetter(h.kind)
        return (
          <g key={h.ms} data-testid={`${testid}-hot-${letter}`} data-ms={h.ms} fill={fill}>
            {/* Edged as a flow rule's own colour chip is, so a green or yellow square still
                stands out from the light theme's white row. Drawn inside the 11 px box. */}
            <rect
              data-testid={`${testid}-square-${letter}`}
              x={xOf(h.ms) - 5}
              y={10.5}
              width={10}
              height={10}
              rx={1.5}
              strokeWidth={1}
              style={{ '--cue': fill } as React.CSSProperties}
              className="stroke-[color:color-mix(in_srgb,var(--cue)_75%,var(--color-fg))]"
            />
            <text
              x={xOf(h.ms)}
              y={18.6}
              fontSize={8}
              fontWeight={600}
              textAnchor="middle"
              fill={padLetterColor(fill)}
            >
              {letter}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

function Tag({
  testid,
  label,
  hint,
}: {
  testid: string
  label: string
  hint: string
}): React.JSX.Element {
  return (
    <span
      data-testid={testid}
      aria-hidden="true"
      className="shrink-0 rounded px-[5px] text-label leading-4 text-fg-faint shadow-[inset_0_0_0_1px_var(--color-line-strong)]"
    >
      <Tooltip label={hint} />
      {label}
    </span>
  )
}

// One row of the flow picker: the name and its line, what the flow places on the example track
// and how many CALLs and hot cues that is. Its box is fixed, so no language or flow moves it.
export function flowOption(
  flow: CueFlow,
  tr: TFunction,
  testid: string,
  slots: CueSlots,
): SelectOption {
  const name = flowName(flow, tr)
  return { value: flow.id, label: name, row: () => flowRow(flow, name, tr, testid, slots) }
}

function flowRow(
  flow: CueFlow,
  name: string,
  tr: TFunction,
  testid: string,
  slots: CueSlots,
): { node: React.ReactNode; label: string; note?: string } {
  const id = `${testid}-option-${flow.id}`
  const plan = flowTimeline(flow, slots)
  const description = flowDescription(flow, tr)
  const calls = tr('editor.cues.twins.calls', { count: plan.calls.length })
  const hots = tr('editor.cues.twins.hot', { count: plan.hots.length })
  return {
    label: [name, description, `${calls}, ${hots}`].filter(Boolean).join('. '),
    note: plan.needsPhrases ? tr('cueFlows.tag.rekordboxHint') : undefined,
    node: (
      <span
        data-testid={`${id}-row`}
        className="grid h-11 grid-cols-[216px_304px_28px] items-center gap-3"
      >
        <span className="flex min-w-0 flex-col">
          <span className="flex min-w-0 items-center gap-1.5 leading-4">
            <span data-testid={`${id}-name`} className="truncate text-xs text-fg">
              {name}
            </span>
            {plan.needsPhrases && (
              <Tag
                testid={`${id}-tag-rekordbox`}
                label={tr('cueFlows.tag.rekordbox')}
                hint={tr('cueFlows.tag.rekordboxHint')}
              />
            )}
          </span>
          {description && (
            // Japanese has no spaces, and balancing broke it inside a word («アウト / ロ»).
            // auto-phrase breaks it between phrases instead; it acts only on text whose page
            // language is Japanese, so the other languages keep breaking at their spaces.
            <span
              data-testid={`${id}-description`}
              className="line-clamp-2 whitespace-normal text-balance [word-break:auto-phrase] text-label leading-[14px] text-fg-faint"
            >
              {/* «hot cue» is one term: split over the two lines it read as two words. */}
              {description.split(/(hot cue)/i).map((part, i) =>
                i % 2 ? (
                  <span
                    // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed string, never reordered.
                    key={i}
                    data-testid={`${id}-description-term`}
                    className="whitespace-nowrap"
                  >
                    {part}
                  </span>
                ) : (
                  part
                ),
              )}
            </span>
          )}
        </span>
        <Timeline plan={plan} testid={id} />
        <span
          aria-hidden="true"
          className="flex flex-col items-end gap-0.5 text-label tabular-nums text-fg-dim"
        >
          <span className="inline-flex items-center gap-1">
            <svg width={8} height={6} viewBox="0 0 8 6" aria-hidden="true">
              <path d="M0 0h8l-4 6z" fill={MEMORY_CUE_COLOR} />
            </svg>
            <span data-testid={`${id}-calls`}>{plan.calls.length}</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="size-2 rounded-[2px] bg-[var(--color-fg-muted)]" />
            <span data-testid={`${id}-hots`}>{plan.hots.length}</span>
          </span>
        </span>
      </span>
    ),
  }
}
