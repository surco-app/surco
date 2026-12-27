import type React from 'react'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpectrumResult } from '../../../shared/types'
import { useMaximizedSection } from '../hooks/useEditorSections'
import type { useSkeletonHandoff } from '../hooks/useSkeletonHandoff'
import { useSpectrumDuotone } from '../hooks/useSpectrumDuotone'
import { cutoffLabel, formatKHz } from '../lib/quality'
import { freqAtFraction, spectrumTopHz, spectrumViewTopHz } from '../lib/spectrumAxis'

const FREQ_MARKS = [0, 5000, 10000, 15000, 20000]
// Closer than this to the cutoff line, an axis mark would sit on the line's own figure.
const MARK_CLEARANCE_HZ = 1000
// The share of the picture's height the cutoff's label needs to fit over its line.
const LABEL_ROOM = 0.065

export function Spectrogram({
  spectrum,
  transcoded = false,
  handoff,
}: {
  spectrum: SpectrumResult
  handoff?: ReturnType<typeof useSkeletonHandoff>
  // A fake lossless: the band above the cutoff is dead, so it gets shaded red and the
  // cutoff line reads as a wall. The caller (QualitySection) already resolves this from
  // the container + knee, so the picture reuses that verdict rather than recomputing it.
  transcoded?: boolean
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const ramp = useSpectrumDuotone()
  const { maximized } = useMaximizedSection()
  // Per-instance, because `url(#id)` resolves to the FIRST matching filter in the
  // document: two pictures sharing one id means one recolors through the other's ramp,
  // and the ramps differ by theme. Two do coexist for real — the editor remounts per
  // track before the old subtree unmounts, and the maximized section renders through a
  // portal appended to document.body, i.e. after any inline one. The colons useId puts
  // in its value are not valid in a url() fragment, so strip them.
  const filterId = `spectrum-duotone-${useId().replace(/:/g, '')}`
  // Maximized, the Audio Quality box fills the window; the image must grow with it so the
  // frequency marks (positioned by percent of this box) and the picture keep the same
  // height. Fixed at h-80 while maximized, the picture flattened into a thin band stretched
  // across the window — the "waveform smeared across the background" report. A viewport
  // height (not h-full, which would need the whole portal→section chain to be a flex column)
  // grows the box to most of the window the same way the maximized trim does.
  const tall = maximized === 'quality'
  const heightClass = tall ? 'h-[70vh]' : 'h-80'
  // The top of what is shown. Everything that reads the axis scales against this one number,
  // and the picture, which can run higher, is drawn taller than its frame from the bottom up.
  const topHz = spectrumViewTopHz(spectrum)
  const imageTopHz = spectrumTopHz(spectrum.sampleRateHz, spectrum.imageTopHz)
  const imagePct = topHz > 0 ? (imageTopHz / topHz) * 100 : 100
  // Over the line the label sits in the silence and covers no music.
  const labelOver =
    spectrum.cutoffHz !== null && topHz > 0 && 1 - spectrum.cutoffHz / topHz >= LABEL_ROOM
  const chip =
    spectrum.cutoffHz !== null
      ? cutoffLabel({ ...spectrum, cutoffHz: spectrum.cutoffHz }, i18n.language)
      : null
  // The stretch the caption argues the verdict with, in the caption's own priority: the
  // counted rises first, else the valley at the cutoff up to the hump's crest.
  const evidenceBand =
    spectrum.teethFromHz !== undefined && spectrum.teethToHz !== undefined
      ? { fromHz: spectrum.teethFromHz, toHz: spectrum.teethToHz }
      : spectrum.humpPeakHz !== undefined && spectrum.cutoffHz !== null
        ? { fromHz: spectrum.cutoffHz, toHz: spectrum.humpPeakHz }
        : null
  const humpPeakHz = spectrum.teethFromHz === undefined ? spectrum.humpPeakHz : undefined
  // The hover crosshair: where the cursor sits as a percent from the top, and the frequency
  // that row maps to. Null while the cursor is outside, so the line shows only when reading.
  const [hover, setHover] = useState<{ topPct: number; hz: number } | null>(null)
  const onMove = (e: React.MouseEvent<HTMLDivElement>): void => {
    const rect = e.currentTarget.getBoundingClientRect()
    const fraction = (e.clientY - rect.top) / rect.height
    const hz = freqAtFraction(fraction, spectrum.sampleRateHz, topHz)
    if (hz === null) return
    setHover({ topPct: Math.min(100, Math.max(0, fraction * 100)), hz })
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a pointer-only crosshair that reads the frequency under the cursor on a decorative spectrogram — there is no keyboard analogue and it carries no semantics, the value is informational for the eye following the mouse
    <div
      data-testid="spectrogram-frame"
      className={`relative w-full overflow-hidden rounded-lg bg-[var(--color-spectrum-floor)] ${heightClass}`}
      onMouseMove={onMove}
      onMouseLeave={() => setHover(null)}
    >
      {/* Everything drawn from the analysis fades in together on arrival; only the framed
          field stays, since the skeleton already showed it. */}
      <div data-testid="spectrogram-layers" className="absolute inset-0" {...handoff}>
        {/* sRGB interpolation keeps the table values mapping straight to the token colors;
            the default linearRGB would darken the mid-blue and wash the ramp. */}
        <svg aria-hidden className="absolute h-0 w-0">
          <title>spectrum duotone</title>
          <filter id={filterId} colorInterpolationFilters="sRGB">
            <feComponentTransfer>
              <feFuncR type="table" tableValues={ramp.r} />
              <feFuncG type="table" tableValues={ramp.g} />
              <feFuncB type="table" tableValues={ramp.b} />
            </feComponentTransfer>
          </filter>
        </svg>
        <img
          data-testid="spectrogram"
          data-tall={tall}
          // undefined, not '', when there's no rendered image yet: an empty src makes the
          // browser refetch the whole page.
          src={spectrum.image || undefined}
          alt={tr('editor.spectrumAlt')}
          // The ramp's accent at full chroma made a hundred pixels of solid blue the loudest thing
          // in the editor. Muting it after the ramp keeps every stop's lightness, which is what
          // the eye reads the wall and the cutoff by, and lets the main action lead the screen.
          style={{ filter: `url(#${filterId}) saturate(0.7)`, height: `${imagePct}%` }}
          className="absolute inset-x-0 bottom-0 w-full max-w-none object-fill"
        />
        {topHz > 0 &&
          FREQ_MARKS.filter(
            (f) =>
              f <= topHz &&
              (spectrum.cutoffHz === null || Math.abs(f - spectrum.cutoffHz) >= MARK_CLEARANCE_HZ),
          ).map((f) => (
            <span
              key={f}
              style={{ top: `${(1 - f / topHz) * 100}%` }}
              className={`pointer-events-none absolute left-1 ${f === 0 ? '-mt-0.5 -translate-y-full' : '-translate-y-1/2'} rounded bg-[var(--color-panel)]/80 px-1 text-label tabular-nums text-[var(--color-fg)]`}
            >
              {f / 1000}k
            </span>
          ))}
        {/* The dead band above a fake lossless's cutoff: synthetic silence sold as lossless.
            Shading it red — a faint diagonal wash from the cutoff line to the top of the
            frame — turns the verdict into something you read at a glance, without decoding
            the picture. Only for a real transcode, so a genuine dark master is never dressed
            up as a fake. */}
        {transcoded && topHz > 0 && spectrum.cutoffHz !== null && (
          <div
            data-testid="spectrum-deadband"
            aria-hidden="true"
            style={{ height: `${(1 - spectrum.cutoffHz / topHz) * 100}%` }}
            className="spectrum-deadband pointer-events-none absolute inset-x-0 top-0"
          />
        )}
        {topHz > 0 && evidenceBand && (
          <div
            data-testid="spectrum-evidence-band"
            aria-hidden="true"
            style={{
              top: `${(1 - evidenceBand.toHz / topHz) * 100}%`,
              height: `${((evidenceBand.toHz - evidenceBand.fromHz) / topHz) * 100}%`,
            }}
            className="pointer-events-none absolute inset-x-0 border-y border-dashed border-warn/60 bg-warn/15"
          />
        )}
        {topHz > 0 && humpPeakHz !== undefined && (
          <div
            data-testid="spectrum-hump-peak"
            aria-hidden="true"
            style={{ top: `${(1 - humpPeakHz / topHz) * 100}%` }}
            className="pointer-events-none absolute inset-x-0 border-t border-warn"
          />
        )}
        {topHz > 0 && spectrum.cutoffHz !== null && chip && (
          <div
            style={{ top: `${(1 - spectrum.cutoffHz / topHz) * 100}%` }}
            className={`pointer-events-none absolute inset-x-0 border-t border-dashed ${
              transcoded ? 'border-[var(--color-danger)]' : 'border-[var(--color-fg-muted)]'
            }`}
          >
            <span
              data-testid="spectrum-cutoff-label"
              data-side={labelOver ? 'over' : 'under'}
              className={`absolute right-1 ${labelOver ? 'bottom-0.5' : 'top-0.5'} rounded border bg-[var(--color-panel)]/80 px-1 text-label font-medium ${
                transcoded
                  ? 'border-[var(--color-danger)]/40 text-[var(--color-danger)]'
                  : 'border-[var(--color-line)] text-[var(--color-fg)]'
              }`}
            >
              {/* The line marks a codec wall only when a knee was actually found; a knee-free
                  taper just shows how far the genuine highs reach, so calling it a "cutoff"
                  there would contradict the "no codec cut" caption below and read as a fake. */}
              {tr(chip.key, { cutoff: chip.cutoff })}
            </span>
          </div>
        )}
        {hover && (
          <div
            data-testid="spectrum-crosshair"
            style={{ top: `${hover.topPct}%` }}
            className="pointer-events-none absolute inset-x-0 border-t border-[var(--color-fg)]/40"
          >
            <span className="absolute right-1 -top-2 rounded border border-[var(--color-line)] bg-[var(--color-panel)]/90 px-1 text-label font-medium tabular-nums text-[var(--color-fg)]">
              {formatKHz(hover.hz, i18n.language)}
            </span>
          </div>
        )}
      </div>
    </div>
  )
}
