# Secciones del editor: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** Five editor sections show their result first and never move when an option changes.

**Architecture:** Renderer only. Pure helpers in `lib/`, sections recomposed in place, copy in the 8 desktop locales. `src/main` and the analysis caches are not touched.

**Tech Stack:** React 19, TypeScript, Tailwind v4, TanStack Query, Vitest.

**Spec:** docs/superpowers/specs/2026-12-24-secciones-editor-design.md

## Global Constraints

- Paths are under `apps/desktop/src/renderer/src/`. Do not touch `src/main` or any cache namespace.
- Changing an option never moves the wave or changes the section's height. Space is reserved, not animated.
- No function disappears: zoom, maximize, exact second, nudge, listen, clear each cut, keyboard and Space behaviour stay.
- Copy in ca, de, en, es, fr, it, ja, pt-BR. Informal address, no em dash, no explanatory colon. Remove keys left unused.
- Settings keeps its controls and explanations. With several tracks each section behaves as today.
- Only design tokens; no filled cards. Selectors by data-testid. Comments only for why.
- TDD. Commits: English descriptive title only, exact paths.

## Review Focus

- A track with hundreds of clicks: the finding stays one phrase and drawing stays smooth. Task 1.
- Changing the mode while a render runs: the row keeps its height and the old render is not offered as the new one. Task 1.
- A track with a silent or unmeasurable loudness: the big figures keep their place. Task 2.
- A cut on one side only, and a suggestion on both sides: the line and its button say exactly what happens. Task 3.
- Matching results open near the bottom of the editor: they can be reached by scroll and keyboard. Task 4.

### Task 1: Reparación de vinilo

**Files:** Modify `components/DeclickSection.tsx`, `components/DeclickControls.tsx`, locales; create `lib/clickFinding.ts`; tests beside each.

**Interfaces:** Produces `clickFinding(marks: number[]): { kind: 'none' } | { kind: 'together'; atSec: number } | { kind: 'spread' }`, together when last minus first is at most 30 s.

- [ ] Failing tests for `clickFinding`: `[]` none; `[260, 262, 284]` together at 260; `[10, 200]` spread; `[42]` together at 42.
- [ ] Failing section tests: order finding, wave, listening row, controls; `declick-finding` text; `declick-hear` seeks the first mark and plays; marks carry `data-repaired` with a click mode on; the listening row exists in every state (idle, rendering, preview, failed) with one fixed height; no mode hint in the editor, still in Settings; nothing claims dust or music.
- [ ] Implement, run the section, controls, settings and i18n tests, commit.

### Task 2: Calidad de audio

**Files:** Modify `components/LoudnessReadout.tsx`, its skeleton, `components/QualitySection.tsx`, `lib/quality.ts`, locales; tests.

- [ ] Failing tests: `gradeCrest(11.6)` and `gradeCrest(8)` good, `gradeCrest(7.9)` bad; volume and peak in `loudness-main`, the other four in `loudness-rest`; no mark on a figure graded good; a peak over 0 shows `loudness-peak-note`, whose line is reserved otherwise; the corrected-rate plan is one line, not a card. Check every other caller of `gradeCrest` and list what changes.
- [ ] Implement with the skeleton matching the new heights, run the related tests, commit.

### Task 3: Recorte de silencio

**Files:** Modify `components/TrimSection.tsx`, `components/TrimSkeleton.tsx`, locales; tests.

- [ ] Failing tests: `trim-line` says the cut and `7:08 → 7:04`, or the detected silence; `trim-line-action` applies every suggestion or clears both cuts; each lane's controls come after its wave; `trim-plan` is gone; `trim-cue-warning` only for ALAC, its line reserved in every format.
- [ ] Implement, delete `TrimPlan` and its keys, run the related tests, commit.

### Task 4: Matching, Nombre de salida, Propiedades e Igualar volumen

**Files:** Modify `components/MatchingSection.tsx`, `components/OutputNameSection.tsx`, `components/PropertiesReadout.tsx`, `components/WaveformCompare.tsx`, `components/NormalizeFinding.tsx`, `components/QualitySection.tsx`, `components/LoudnessSkeleton.tsx`, `components/LoudnessHelpModal.tsx`, `lib/quality.ts`, locales; tests.

- [ ] Volume, seen in the real app: with Peak at -1 already on and `peakPerChannel` checked, the finding must not offer the same gain again; the two checkboxes stay together at 447 and 548 px instead of one floating right and the other dropping to its own line.
- [ ] Audio quality, seen in the real app and measured on 10,854 of the user's tracks:
  - Range loses its amber step (49 % of tracks hit it): only below 3 LU is flagged. Help text in the 8 locales.
  - `roundDb` rounds negative halves the way `formatDb` prints them (-44.95 shows "-45.0" and is graded as -45.0); test both sides of every limit, negative halves included.
  - `gradeDcOffset` grades the percentage it shows: what reads "0.2 %" gets the grade the help gives 0.2 %.
  - A track with no signal at all never says "Good quality" nor "highs ≥ 22 kHz": there is nothing to judge, so it says there is no audio, with a neutral mark. A quiet track is not a silent one.
  - The section keeps its height when the first analysis lands (it grew 24 px: 563 to 587, and 603 to 627 when narrow); the row under the spectrum is reserved from the skeleton on.
  - The comment at `LoudnessHelpModal.tsx:51` claims copy and marks cannot drift apart; say only what is true.
- [ ] Failing tests: `matching-search` precedes the partners and its results sit in an overlay that does not change the section's height; `regenerate-output-name` and `customize-output-name` show their words; `pcm_s16le`, `pcm_s24be` and `pcm_f32le` read "PCM" and other codecs stay; with mode none each figure prints once and its slot keeps the width it has with an option on.
- [ ] Implement, run the related tests, commit.

### Task 5: Metadatos en ficha

**Files:** Modify `components/MetadataForm.tsx`, `components/Field.tsx`, the playlist fields, the form skeleton if any, locales; tests.

- [ ] Failing tests: title and artist render in `metadata-heading` whatever their place in `fields`, and only when visible; the other fields keep the given order; playlists render in `metadata-playlists` after every tag; a long title wraps to two lines with that height reserved for a short one; empty title and artist show their name as placeholder; restore, the insert menu, genre chips, mixed values, numbering and custom fields still work in the heading and in the rows; Tab follows the visual order.
- [ ] Implement, run the form, field, playlist, Editor and i18n tests, commit.

### Task 6: Cinta de título

**Files:** Modify `components/SectionHeader.tsx`, `components/SectionGroupHeading.tsx`, `components/Editor.tsx`, the section roots that carry `border-t`, `index.css` for one new tone token in both themes; tests.

- [ ] Failing tests: every editor section's header sits in `section-strip`, edge to edge; no section root keeps a divider line; the group heading has no line; Settings and any other user of `SectionHeader` look as before.
- [ ] The strip is sticky inside the editor's scroller and opaque, above the section's own content and under menus, tooltips and the maximized view. Focusing a control by keyboard never leaves it hidden under the strip (`scroll-padding-top`). A maximized section shows one header.
- [ ] Folding while the strip is stuck leaves that section's strip in view. Compact density keeps its tighter rhythm. Title text and tone meet AA contrast in both themes.
- [ ] Implement, run the header, Editor, Settings and i18n tests, commit.

### Task 7: Comprobación

- [ ] Guide texts in `apps/web` and `docs/funcionalidades.md` that describe the old sections.
- [ ] Built app, es and de, dark and light, 1440x900 and 1080x620: position and height constant with real clicks, one track, several tracks, L/R, zoom. Look at every capture.
- [ ] Whole suite, three tsc configs, lint, web lint, tests and build. Final review, one fix wave.
