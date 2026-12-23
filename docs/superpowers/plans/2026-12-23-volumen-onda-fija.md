# Igualar volumen con la onda fija: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In the editor's normalization section the wave sits above the controls and never moves, shows what each option does, and the section states the headroom found and offers to use it.

**Architecture:** Pure figures in `lib/quality.ts` and `lib/waveform.ts`; a new editor-only picker; `WaveformSolo`/`WaveformCompare` share one fixed-height slot; `NormalizeSection` assembles them. Settings keeps `NormalizeControls`.

**Tech Stack:** Electron, React 19, TypeScript, Tailwind v4, i18next, Vitest, Biome.

**Spec:** `docs/superpowers/specs/2026-12-23-volumen-onda-fija-design.md`

All paths are relative to `apps/desktop/src/renderer/src/` unless they start with `apps/` or `src/`.

## Global Constraints

- The wave's position AND the whole section's height are identical for every option. The section is last in a scrolling editor: a shorter section clamps the scroll and moves the wave.
- No change to `src/main`, to any measurement or to any cache namespace.
- Settings (`components/settings/ProcessingTab.tsx`, `NormalizeControls`) looks and behaves as today.
- Peak mode, the suggestion and the preview size the gain from the sample peak, as the conversion does: the loudest value of the two lanes in `WaveformScan.channels`, or `loudness.truePeakDb` when there is no exact reading. The dBTP figures are `loudness.truePeakDb` plus that gain. Never the drawn envelope's maximum (it averages the channels).
- The suggestion never uses the limiter and never lowers a track.
- 8 locales (`i18n/locales`), informal second person, no em dash, no explanatory colon, decimals through `formatDb`/`formatUpTo`.
- Theme tokens only; type 11/12/13/14/16/20; no filled cards; secondary action as accent text (see `SETTINGS_ACTION`).
- Comments only for why. Selectors by `data-testid`. Existing assertions that must change are listed in the report with what the app stops doing.
- Commit: descriptive English title only, no body, no trailer, exact paths in `git add`. Never `--no-verify`.
- Run vitest from `apps/desktop`. Whole suites and builds only under `lockf /tmp/surco-heavy.lock`.

## Review Focus

- Scrolled to the bottom, picking No after Custom: the wave must not move (section height constant). Task 4.
- Track with peaks above -1 dB or measurement still loading: no action, row keeps its height. Tasks 1 and 4.
- Silent file (`-Infinity`): no figures, no `NaN`, no suggestion. Task 1.
- Clicking options fast: the gain animation restarts from the gain on screen, not from the old target. Task 3.
- Saved config with -23 LUFS or ceiling -2: Custom lit, values untouched. Task 2.

---

### Task 1: Figures and drawing

**Files:**
- Modify: `lib/quality.ts`, `lib/waveform.ts`, call site in `components/WaveformCompare.tsx`
- Test: `lib/quality.test.ts`, `lib/waveform.test.ts`

**Interfaces (produces):**
- `SUGGESTED_PEAK_DB = -1`, `MIN_HEADROOM_DB = 1` and `headroomDb(samplePeak: number | null): number | null` in `lib/quality.ts`. Returns `-1 - samplePeak`; null when not finite.
- `previewPeaks(peaks: number[], cfg: NormalizeConfig, measured: { integratedLufs: number | null; samplePeakDb: number | null } | null | undefined): { peaks: number[]; limitDb: number; gainDb: number } | null`. Peak mode sizes the gain from `samplePeakDb`. Loudness mode clamps target to [-70,-5] and ceiling to [-9,0] as `predictNormalized` does.
- `drawWaveform` option `limitMarks?: 'line' | 'tip'` (default `'line'`, today's full-height strike). `'tip'` paints red only the outer end of each clamped bar.
- `drawOutline(canvas: HTMLCanvasElement, peaks: number[], color: string): void`, a 1 px line along both edges of the envelope, one point per pixel column taking the column's max.

- [ ] **Step 1: Failing tests**

```ts
expect(headroomDb(-5.5)).toBeCloseTo(4.5)
expect(headroomDb(0.3)).toBeCloseTo(-1.3)
expect(headroomDb(Number.NEGATIVE_INFINITY)).toBeNull()
expect(headroomDb(null)).toBeNull()
// the envelope averages the channels and tops out at 0.4 (-8 dB) while the loudest sample is -5.5
expect(previewPeaks([0.4], cfg({ mode: 'peak', peakDb: -1 }), { integratedLufs: -18.8, samplePeakDb: -5.5 })?.gainDb).toBeCloseTo(4.5)
expect(previewPeaks([0.4], cfg({ mode: 'peak' }), null)).toBeNull()
expect(previewPeaks([0.4], cfg({ mode: 'loudness', targetLufs: -2 }), { integratedLufs: -10, samplePeakDb: -3 })?.gainDb).toBeCloseTo(5)
```

Drawing, with a fake 2D context recording `fillRect` and `fillStyle`: in `'tip'` a bar over the limit has a red rect that does not span the lane height; in `'line'` it does; with `marks: false` neither paints red.

- [ ] **Step 2:** Run `npx vitest run src/renderer/src/lib/quality.test.ts src/renderer/src/lib/waveform.test.ts`; expect the new tests to fail.
- [ ] **Step 3:** Implement. Update the call site to pass `source.loudness`.
- [ ] **Step 4:** Same command plus `src/renderer/src/components/WaveformCompare.test.tsx`; all pass.
- [ ] **Step 5:** Commit `Size the peak preview from the measured peak and mark only what the limiter holds`.

### Task 2: The editor's option picker

**Files:**
- Create: `components/NormalizePicker.tsx`, `components/NormalizePicker.test.tsx`, `components/NumberField.tsx` (moved unchanged out of `NormalizeControls.tsx`, exported, plus an optional `disabled` prop and an optional `inline` layout with the unit after the input)
- Modify: `components/NormalizeControls.tsx` (imports it), the 8 locales

**Interfaces (produces):**
- `NormalizePicker({ value, onChange }: { value: NormalizeConfig; onChange: (next: NormalizeConfig) => void })`
- Row 1: `SegmentedControl` with `testidPrefix="normalize-option"`, options `none | peak | streaming | club | custom`. New label key `normalize.option.peak`: "Pico −1" / "Peak −1"; the rest reuse `normalize.mode.none` and `normalize.preset.*`.
- Row 2: `SegmentedControl` `testidPrefix="normalize-mode"`, options `loudness | peak`; fields `normalize-target-lufs`, `normalize-true-peak`, `normalize-peak`; checkboxes `normalize-peak-per-channel`, `normalize-remove-dc`. Same ids as today.

Behaviour:
- `peak` sets `{ mode: 'peak', peakDb: -1 }`; `streaming` and `club` set mode loudness, -14 or -9, ceiling -1; every other key of the config is kept.
- `custom` keeps the numbers and lights Custom; from `none` it restores the mode last used in this mount, loudness if none.
- Editing a number or pressing a row 2 mode lights Custom. Toggling a checkbox does not.
- Row 2 is disabled (opacity-40, controls `disabled`) only with `none`; per-channel is also disabled in loudness mode.
- Both field groups are always laid out in one grid cell, the inactive one `invisible` and out of the tab order, so the row's height never changes.

- [ ] **Step 1: Failing tests**, one per behaviour line above, plus: `{mode:'loudness',targetLufs:-23,truePeakDb:-1}` and `{mode:'loudness',targetLufs:-14,truePeakDb:-2}` mount with `normalize-option-custom` `aria-pressed="true"` and no `onChange` call; `streaming` picked over `removeDcOffset: true` keeps it true.
- [ ] **Step 2:** Run `npx vitest run src/renderer/src/components/NormalizePicker.test.tsx`; fails on the missing module.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run it with `NormalizeControls.test.tsx`, `settings/ProcessingTab.test.tsx` and the i18n tests; all pass, the first two unedited.
- [ ] **Step 5:** Commit `Add a one-row volume picker for the editor`.

### Task 3: One wave slot

**Files:**
- Create: `hooks/useAnimatedNumber.ts`, `hooks/useAnimatedNumber.test.ts`
- Modify: `components/WaveformCompare.tsx`, `components/WaveformCompare.test.tsx`

**Interfaces (produces):**
- `useAnimatedNumber(target: number, ms: number): number`. Starts at `target` on mount; retargets from the value on screen; jumps under reduced motion (reuse `lib/motion`).
- `WaveformSolo` and `WaveformCompare` keep their props. Both render the wave FIRST and their legend row after it, inside a wrapper `data-testid="normalize-wave-slot"` whose height does not depend on the option or on which of the two is mounted.

Behaviour:
- Preview: result in accent, original as `drawOutline` in `--color-fg` over it, `limitMarks: 'tip'`, gain through `useAnimatedNumber(gain, 240)`. A track with no option shows the source wave as today, with gain 0, so turning an option on grows from it.
- Under the wave, one fixed line (`waveform-figures`): volume, peak and gain, before and after, for every option including none (gain 0.0). Zoom stepper, split toggle and `ClippedFlag` stay at its right, with room reserved when absent.
- The overlay view's fade slider fits in the reserved height.

- [ ] **Step 1: Failing tests:** the slot's first element child holds the canvas in solo and compare; `waveform-figures` exists for none, peak and loudness; for -18.8/-5.5 it reads -14.3, -1.0 and +4.5 with peak -1, and -9.0, -1.0 and +9.8 with club; `useAnimatedNumber` with fake rAF retargeted halfway from 0→10 to 0 first returns a value ≤5 and never 10; reduced motion returns the target at once.
- [ ] **Step 2:** Run the two test files; new tests fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Both files pass.
- [ ] **Step 5:** Commit `Keep the volume wave in one slot above its figures`.

### Task 4: The section

**Files:**
- Create: `components/NormalizeFinding.tsx`, `components/NormalizeFinding.test.tsx`
- Modify: `components/NormalizeSection.tsx` and test, the 8 locales, `components/Editor.test.tsx`, `App.test.tsx`, `src/scenarios/normalizePlan.test.tsx`
- Delete: `components/NormalizePlan.tsx`, and the locale keys nothing reads any more

**Interfaces:**
- Consumes: `headroomDb`, `MIN_HEADROOM_DB`, `SUGGESTED_PEAK_DB`, `predictNormalized`, `NormalizePicker`, the wave slot.
- Produces: `NormalizeFinding({ samplePeakDb, value, onApply })`, testids `normalize-finding`, `normalize-suggest`; sentence `normalize-outcome` with `data-plan="none|gain|limited"`.

Order in the section: finding, wave slot, outcome sentence, picker, cue warning (row reserved, invisible when it does not apply).

Copy (es / en), the other six translated in the same register:
- `normalize.finding.room`: "Hay margen para subir {{gain}} dB sin limitador." / "There is room to go up {{gain}} dB without the limiter."
- `normalize.finding.full`: "No queda margen para subirla sin limitador." / "There is no room to raise it without the limiter."
- `normalize.finding.apply`: "Subir {{gain}} dB" / "Raise {{gain}} dB"; `normalize.finding.applied`: "Aplicado" / "Applied"
- `normalize.outcome.none`: "Se queda como está." / "It stays as it is."
- `normalize.outcome.gain`: "Cambia toda la pista {{gain}} dB por igual, sin limitador." / "Moves the whole track {{gain}} dB evenly, without the limiter."
- `normalize.outcome.limited`: "Cambia {{gain}} dB y el limitador contiene hasta {{over}} dB de picos, en rojo." / "Moves it {{gain}} dB and the limiter holds back up to {{over}} dB of peaks, in red."
- `normalize.outcome.limitedTouch`, when `over` rounds to zero: "Cambia {{gain}} dB y el limitador apenas roza los picos." / "Moves it {{gain}} dB and the limiter barely grazes the peaks."
- `normalize.editorHint` gains: "El limitador y el MP3 pueden mover un poco los picos. Surco mide el archivo y, si pasan del techo, lo repite con los picos más abajo, así que puede quedar algo por debajo del objetivo." / "The limiter and MP3 encoding can move the peaks a little. Surco measures the file and, if they pass the ceiling, renders it again with the peaks held lower, so it can land slightly under the target."

Behaviour:
- Action offered at headroom ≥ 1; applying calls `onChange({ ...value, mode: 'peak', peakDb: -1 })`. With that config it reads "Applied", disabled, same width.
- No measurement: the finding row is empty and keeps its height.
- `showHints` false hides the outcome sentence only.
- Converted track: `WaveformCompare` in the slot; any `onChange` after that swaps to the preview, and a new `outputPath` or a finished conversion brings the pair back.
- Multi-selection: scope line and picker only.
- `NormalizeSection` no longer scrolls anything into view.
- `onHideHints` disappears with the card's X; remove its now unused thread through `Editor` and `App` if nothing else uses it. The Settings checkbox stays.

- [ ] **Step 1: Failing tests** for each behaviour line, plus document order (`compareDocumentPosition`): slot before `normalize-option-none`; and the warning row present but `invisible` for a format that keeps cues. Applying the suggestion on -5.5 calls `onChange` with peak -1; on -1.5 no `normalize-suggest` action exists.
- [ ] **Step 2:** Run the two component test files; new tests fail.
- [ ] **Step 3:** Implement; delete `NormalizePlan.tsx`; adapt the scenario to read `normalize-outcome` and `waveform-figures`, keeping its comparison with the converted file, and add one case: apply the suggestion, convert, and find the gain announced within 0.5 dB in the file.
- [ ] **Step 4:** Run the section, finding, Editor, App, i18n and `src/scenarios/normalizePlan.test.tsx` tests, `npx tsc --noEmit` for `tsconfig.web.json`, `tsconfig.node.json` and `tsconfig.scenarios.json`, and `npm run lint`; all clean.
- [ ] **Step 5:** Commit `Lead the volume section with the wave and what the track allows`.

### Task 5: Check it in the built app (controller)

- [ ] Whole suite under the lock with `caffeinate -dims`; exit code 0.
- [ ] Built app with a throwaway profile (`rekordboxDbPath` nonexistent, `hiddenSources: ['appleMusic']`), window never activated, synthetic tracks.
- [ ] Real clicks through every option, scrolled to the bottom: `getBoundingClientRect` of the wave and the section height identical; the same after converting and touching an option.
- [ ] Both picker rows fit at the editor's normal width in the 8 languages; crops at 3× in dark and light.
