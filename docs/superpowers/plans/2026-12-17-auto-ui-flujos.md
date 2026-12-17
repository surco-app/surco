# Cuadrar y Auto marcar, flujos e interfaz: plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** Five more default cue flows with «Entrada y drop» as the new install's flow, one «Cuadrar» control whose result reads without a tooltip (words beside it and the before/after on the wave), Auto mark proposals that never push the wave, and one batch block for grid and cues.

**Architecture:** Presentation only, on top of the judgement and rule engines that exist. Flows are data in `src/shared/cueFlows.ts`. The grid result is one view model (kind, icon, short words, full sentence) built from the verdicts `gridAdjust.ts` already returns and rendered by both layouts. The batch block renders a fixed list of rows from the counts the two batches already compute.

**Tech Stack:** Electron, React 19, TypeScript, Tailwind v4 tokens of `index.css`, vitest, biome.

**Spec:** `docs/superpowers/specs/2026-12-17-auto-ui-flujos-design.md`; visual reference `docs/superpowers/specs/2026-12-17-auto-ui-flujos/boceto.html` (open it; sizes, icons and words come from it).

## Global Constraints

- No control changes width or height between states; space is reserved from the first paint. A main control never shrinks for a neighbour.
- Every state is understood without a tooltip; the tooltip and aria-label carry the full sentence.
- Nothing lies: no green that was not verified; counts not shown as final while measuring.
- What grid and cue engines measure, decide and write does not change, except Task 6.
- An existing install keeps its active flow. Only a new install starts on «Entrada y drop».
- New strings in all eight locales (es, en, ca, de, fr, it, pt-BR, ja), informal address, no em dashes, no explanatory colons; same keys in all (parity tests).
- Same controls with one track and with several; folded and maximized show the same control.
- Tokens of the app win over the sketch's literal values. Style guide: flat, Tokyo Night, no boxes around toggles.
- Selectors in tests: `data-testid`. TDD, one behaviour per commit, title-only commits, exact-path `git add`, never `git stash`.
- An existing assertion is not inverted or deleted without listing it first (test, what it asserts, what the app stops doing).
- Heavy runs only under `lockf -t 3600 /tmp/surco-heavy.lock caffeinate -dims …`. Tests never touch the home folder. `apps/desktop/brain` is private, read-only, never described. No real track titles.

## Review Focus

- A flow whose rule lands before the first sounding beat or after the last beat: no cue placed, nothing thrown.
- A track with no rekordbox phrases under «Frases de rekordbox»: the drop CALLs still go, the outro CALL does not, and nothing says it failed.
- Eight hot cues already used: flows stop at the cap as today.
- The longest result words in German and Japanese inside the fixed slot: they fit or the words are shortened, never clipped, never widening the slot.
- A verdict arriving after the track changed: the slot shows nothing for the new track.

---

### Task 1: The five new default flows and the new install's flow

**Files:** `src/shared/cueFlows.ts`, where the active flow is resolved (`activeCueFlow`), the eight locale files, their tests; the bench recipes in `src/scenarios/gridCueBench/` only if they enumerate default flows.

**Interfaces — Produces:** the ordered list of built-in flows (fewest marks first) with stable ids: `solo-drops`, `frases-rekordbox`, `mix-32`, `mix-64`, `despues-del-drop`, `entrada-y-drop`, `entrada-y-salida`, `mix-64-x3` (keep the ids the three existing flows already have; these names are for the new ones).

- [ ] Failing tests, one per new flow, on a synthetic 6-minute track at 128 BPM with drops at 2:00 and 4:15, first sound at 0:00 and rekordbox phrases with an outro: exact marks expected.
  - «Solo drops»: a CALL at each drop, no hot cue.
  - «Frases de rekordbox»: a CALL at each drop and a CALL where the outro phrase starts; without phrases, only the drop CALLs.
  - «Después del drop»: CALL at each drop and a hot cue 16 bars after it.
  - «Entrada y drop»: a hot cue at the first sounding beat, a hot cue 16 bars before each drop, CALL at each drop.
  - «Entrada y salida»: the same plus a hot cue 32 bars before the last beat.
- [ ] Failing test: a fresh settings object resolves to «Entrada y drop»; a settings object that already names a flow, a learned flow or the inherited «Mi flujo» resolves to what it resolved to before.
- [ ] Implement as data with the rule engine as it is. If a flow cannot be expressed without changing the engine, stop and report which rule is missing.
- [ ] Names and one-line descriptions in eight locales; the bench gate still passes with no figure moved (run it under the lock).

### Task 2: The flow picker with a drawn timeline per flow

**Files:** the flow picker in `CuesSection.tsx` (and Settings if it lists flows), a small pure function that turns a flow into the marks of the example track.

- [ ] Each row of the picker shows the name, the one-line description, a tiny timeline of the example track with exactly the marks Task 1's tests expect (CALLs above, hot cues below with letter and colour) and the two counts. The picker's width and each row's height are fixed. Custom and learned flows show their timeline from the same function.
- [ ] Tests: the timeline of each built-in flow has the marks of Task 1; keyboard navigation and selection work as today.

### Task 3: «Cuadrar», one control with its result in words

**Files:** `CueGridControls.tsx`, `CuesSection.tsx`, a new view-model function beside `gridAdjust.ts`, locale files.

- [ ] One view model for the result: `{ kind, tone, icon, words, sentence }` for the twelve states of the sketch (idle, off the beats with ms, measuring, already on, adjusted with ms, no better, tempo differs with both tempos, would move a cue with letter and ms, needs sections, no beats, locked, other audio). Test each from the verdicts the judgement returns today.
- [ ] Both layouts render the same button, named «Cuadrar», and a slot of fixed width beside it. The grid notice row goes away where the slot now says the same; the other-audio and tempo notices keep whatever action they have (e.g. «Revisado») inside the slot's affordance or stay if they carry an action the slot cannot. List what you removed.
- [ ] Tests: the button's and slot's box classes are identical in all twelve states; no state renders outside the slot; aria-label carries the sentence.
- [ ] Rename in eight locales, including the batch («Cuadrar N pistas»), the web's `docs`/changelog untouched.

### Task 4: The before and after drawn on the wave

**Files:** the zoomed wave component of the editor.

- [ ] After «Cuadrar» adjusts, the previous grid is drawn dashed and dim under the new one for as long as the result is shown, with the shift in ms on the ruler; for a tempo that differs, the heard beats over rekordbox's; for other audio nothing of the program's is drawn (as today). No layout change; drawn on the existing canvas layers. Performance: no extra work per frame while playing beyond today's (measure with the existing wave tests or profile script; report).

### Task 5: Auto mark at a fixed width, proposals that are easy to remove

**Files:** `CuesSection.tsx` and the proposal rendering on the waves.

- [ ] The button that opens the flow picker has one fixed width whatever the flow's name (the name truncates inside it, full name in its aria-label), and the toolbar never wraps to a second line when the flow changes. Measured in the compiled app on 17/12: the button went from 75 to 149 px with the name and four of the eight flows pushed Auto mark to a second line, moving the wave 40 px; the picker was also seen closing by itself right after such a shift, check it is gone.
- [ ] The Auto mark button keeps one width in idle, working and proposals («N · accept · remove» in the same box); no extra bar pushes the wave in the folded layout.
- [ ] Proposals are outlined, own cues filled; an unsure one is dashed with its time between «¿?»; each carries one reason line; remove comes first and is the larger target; one tap removes it and the count updates.
- [ ] Tests for each, and that accepting or discarding leaves the layout's boxes unchanged.

### Task 6: One batch block for grid and cues; the cue batch marks only the sure ones

**Files:** `GridBatchBlock.tsx`, the cue batch block, their libs and tests.

- [ ] One block with the twelve rows of the sketch always present (zero counts dim), a «Cuadrar y marcar» button of fixed width with a fixed slot for its number, the To review link in a fixed place, the five moments of the sketch. Same height in all of them.
- [ ] The batch accepts only sure proposals; unsure ones stay as proposals in the editor. Existing «accept all» in the batch goes away: list the assertions this changes before committing.
