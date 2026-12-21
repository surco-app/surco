import {
  EXAMPLE_DROP,
  EXAMPLE_DURATION_MS,
  EXAMPLE_WAVE,
  examplePlan,
} from '@surco/shared/cueExampleTrack'
import type { SharedFlow } from '@surco/shared/cueFlowPackage'
import { HOT_KINDS } from '@surco/shared/cueRules'
import { hotCueColor, MEMORY_CUE_COLOR, padLetterColor } from '@surco/shared/rekordboxCueColors'
import { useTranslation } from 'react-i18next'

const LETTERS = 'ABCDEFGH'

const left = (ms: number): string => `${(ms / EXAMPLE_DURATION_MS) * 100}%`

// examplePlan wants a flow of the DJ's own list; a shared one has no id there.
const SHARED_ID = 'shared'

export default function FlowWave({ flow, height }: { flow: SharedFlow; height: number }) {
  const { t } = useTranslation()
  const plan = examplePlan({ ...flow, id: SHARED_ID })
  const cues = plan.status === 'too-many' ? [] : plan.wanted
  const hot = cues.filter((c) => c.kind !== 0)
  const calls = [...new Set(cues.filter((c) => c.kind === 0).map((c) => c.ms))]

  return (
    <div data-testid="flow-wave" aria-hidden="true">
      <div className="rounded-xl border border-line bg-surface px-3" style={{ height }}>
        <div className="relative h-full">
          <svg
            aria-hidden="true"
            viewBox={`0 0 ${EXAMPLE_WAVE.length} 100`}
            preserveAspectRatio="none"
            className="absolute inset-x-0 top-6 h-[calc(100%-2.5rem)] w-full text-edge"
          >
            {EXAMPLE_WAVE.map((column, i) => (
              <rect
                // biome-ignore lint/suspicious/noArrayIndexKey: the example wave is fixed, one column per bar
                key={i}
                x={i + 0.15}
                width={0.7}
                y={50 - column.h * 50}
                height={column.h * 100}
                fill="currentColor"
              />
            ))}
          </svg>
          {calls.map((ms) => (
            <span
              key={`c${ms}`}
              data-testid={`flow-wave-call-${ms}`}
              data-colour={MEMORY_CUE_COLOR}
              style={{ left: left(ms), borderBottomColor: MEMORY_CUE_COLOR }}
              className="absolute bottom-0 h-0 w-0 -translate-x-1/2 border-x-4 border-b-[6px] border-x-transparent"
            />
          ))}
          {hot.map((c) => {
            const colour = hotCueColor(c.color)
            const letter = LETTERS[HOT_KINDS.indexOf(c.kind)]
            return (
              <span
                key={`h${c.kind}`}
                data-testid={`flow-wave-hot-${letter}`}
                data-colour={colour}
                style={{ left: left(c.ms) }}
                className="absolute inset-y-0 flex -translate-x-1/2 flex-col items-center"
              >
                <span
                  style={{ backgroundColor: colour, color: padLetterColor(colour) }}
                  className="mt-1 flex size-4 items-center justify-center rounded-[3px] text-[0.625rem] leading-none font-semibold"
                >
                  {letter}
                </span>
                <span style={{ backgroundColor: colour }} className="mb-1.5 w-px flex-1" />
              </span>
            )
          })}
        </div>
      </div>
      <div className="relative mx-3 h-5">
        <span
          data-testid="flow-wave-drop"
          style={{ left: left(EXAMPLE_DROP) }}
          className="absolute top-1 -translate-x-1/2 text-xs text-faint"
        >
          {t('sharedFlow.drop')}
        </span>
      </div>
    </div>
  )
}
