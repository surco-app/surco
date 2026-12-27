import { useEffect, useState } from 'react'
import { parseColor, type Ramp, spectrumRampTable } from '../lib/spectrumColors'

// Silence → mid → loud. The floor is a tone of its own, apart from the panel: in the
// panel's colour the silence over the highs read as a missing piece of the picture. In dark the accent carries the Tokyo Night blue through the mids and warn
// lifts loud content to the signature yellow; in light the mids climb through macOS grey and
// only the loudest content takes the accent, so the spectrum stops tinting the whole editor. spectrumRampTable folds in
// Spek's low-end correction so quiet noise sinks into the floor instead of reading as a
// colored haze above a codec wall.
const STOP_VARS = [
  '--color-spectrum-floor',
  '--color-spectrum-mid',
  '--color-spectrum-peak',
] as const

function readRamp(): Ramp {
  const cs = getComputedStyle(document.documentElement)
  return spectrumRampTable(STOP_VARS.map((v) => parseColor(cs.getPropertyValue(v))))
}

// The theme is written one-way to <html data-theme>; there is no React store for it, so we
// observe the attribute and re-read the tokens to re-tint the image when it changes.
export function useSpectrumDuotone(): Ramp {
  const [ramp, setRamp] = useState<Ramp>(readRamp)
  useEffect(() => {
    const update = (): void => setRamp(readRamp())
    const observer = new MutationObserver(update)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })
    update()
    return () => observer.disconnect()
  }, [])
  return ramp
}
