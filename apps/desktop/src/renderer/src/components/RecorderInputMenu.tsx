import type React from 'react'
import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { pairsOf, type RecorderLevels, type RecorderState } from '../../../shared/recorder'
import { RecorderMeter } from './RecorderMeter'
import { Select } from './Select'

// The pair goes first, as an id can hold any character.
const pairKey = (id: string | null, pair: number): string => `${pair} ${id}`

// Every pair of every input. Those of the one listened to show their level, which is how a DJ
// finds the one the mixer comes in by.
export function RecorderInputMenu({
  state: { inputs, input, pair, phase },
  levels,
  onChoose,
}: {
  state: RecorderState
  levels: RefObject<RecorderLevels | null>
  onChoose: (id: string, pair: number) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  return (
    <Select
      fullWidth
      label={tr('recorder.input')}
      testid="recorder-input"
      disabled={inputs.length === 0 || (phase !== 'listening' && phase !== 'off')}
      value={pairKey(input, pair)}
      options={inputs.flatMap(({ id, name, channels }) =>
        pairsOf(channels).map((channelNames, n) => ({
          value: pairKey(id, n),
          title: n === 0 ? name : undefined,
          label: `${name} · ${channelNames}`,
          short: name,
          tail: `· ${channelNames}`,
          row: () => ({
            label: `${name} · ${channelNames}`,
            node: (
              <span className="flex h-5 flex-1 items-center gap-2">
                <span className="w-12 shrink-0 tabular-nums">{channelNames}</span>
                {id === input && phase === 'listening' && (
                  <RecorderMeter levels={levels} channels={[n * 2, n * 2 + 1]} />
                )}
              </span>
            ),
          }),
        })),
      )}
      onChange={(value) => {
        const gap = value.indexOf(' ')
        onChoose(value.slice(gap + 1), Number(value.slice(0, gap)))
      }}
    />
  )
}
