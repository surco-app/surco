# Encaje Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every row of the player's list shows one fit score («Encaje», 0 to 100 %) against a reference deck (Auto, A or B), the list sorts by any column in both directions, and the player's list bar holds only what mixing needs.

**Architecture:** A pure score function in `shared/fit.ts` takes the parts a row can be judged on (type, key, tempo, sound, history). The main process answers type and sound for a whole playlist from the stored fingerprints in one IPC call. The renderer computes the scores for the reference deck's track, replaces the `bestWithA` sort with `fit`, and the player's header and rows are rebuilt around it.

**Tech Stack:** Electron, React 19, TypeScript, Tailwind v4, Vitest/jsdom, Biome, i18next (8 locales).

**Spec:** `docs/superpowers/specs/2026-12-07-encaje-reproductor-design.md` (read it; it is binding). Sketch: `/private/tmp/claude-501/s/616167982659/scratchpad/mixer/lista1.png` and `lista1.html`.

## Global Constraints

- All paths below are relative to `apps/desktop/`.
- Tests first and seen failing, selected by data-testid, never CSS classes. Report every changed or removed assertion and what the app stops doing.
- Comments explain why. Delete what you leave unused. Only `--color-*` tokens.
- Copy in all 8 locales (`src/renderer/src/i18n/locales/*.json`), tú, no «—», no explanatory «:».
- No size shifts when decks load or empty; dim instead of hiding.
- Zero React renders per playhead frame (the Profiler test in `MixDecks.test.tsx` must pass).
- Never force a reanalysis or bump a cache namespace.
- Never write to a real rekordbox db; never touch `$HOME/Library` beyond reading; tests never delete or move anything under the home dir.
- Heavy work (builds, full suite, app launches) one at a time inside `lockf /tmp/surco-heavy.lock caffeinate -dims ...`. Never activate an app. Don't kill the dev app running from this worktree. Spawn no subagents.
- Commits: one per step that says Commit, exact paths, never `-a` or `--no-verify`, descriptive English title, no body.
- Checks per task: touched tests (`node ../../node_modules/vitest/vitest.mjs run <file>` from `apps/desktop`), `tsc -p tsconfig.web.json --noEmit`, the same with `tsconfig.node.json` and `tsconfig.scenarios.json`, and `biome lint src scripts`.

## Review Focus

1. A track with no fingerprint, no key and no BPM: no score, cell «–», sorts last in both directions, never NaN.
2. Reference deck empties or changes while the pointer is over the list: scores update, rows do not move under the pointer.
3. An old persisted `sortBy: 'bestWithA'` loads as `fit` without a crash.
4. «Suenan parecido» off: scores still come from key and tempo; no error toast, no spinner forever.
5. The 13,280-row playlist: the IPC call never blocks the main process over 50 ms and the list stays within 100 ms per interaction.

---

### Task 1: The score function

**Files:**
- Create: `src/shared/fit.ts`
- Test: `src/shared/fit.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface FitWeights { type: number; key: number; tempo: number; sound: number }
  // Provisional until Task 3 measures them.
  export const FIT_WEIGHTS: FitWeights // { type: 0.35, key: 0.3, tempo: 0.25, sound: 0.1 }
  export const TEMPO_LIMIT = 6 // % shift at which the tempo part reaches 0
  export interface FitParts {
    complementary?: boolean // one vocal, the other not; undefined when either has no fingerprint
    keyFits?: boolean       // undefined when either has no key
    tempoShift?: number     // signed %, undefined when either has no BPM
    sound?: number          // 0..1 over the playlist, undefined without fingerprints
    history?: 'saved' | 'played'
  }
  export function fitScore(parts: FitParts, weights?: FitWeights): number | null // integer 0..100
  ```

- [ ] **Step 1: Write the failing tests** in `fit.test.ts`:
  - all four parts perfect → 100; all four worst (same type, clash, shift 6, sound 0) → 0;
  - tempo is linear: shift 3 with only tempo present → 50; shift −9 → 0 (clamped);
  - a missing part is left out and the rest rescaled: `{ keyFits: true, tempoShift: 0 }` → 100; `{ keyFits: false, tempoShift: 0 }` → `round(100 * 0.25 / 0.55)` = 45;
  - no part at all → `null`, also with `history: 'played'`;
  - `history: 'saved'` → 100 whatever the parts;
  - `history: 'played'` lifts halfway: parts worth 40 → 70;
  - never NaN: `tempoShift: NaN` counts as missing.
- [ ] **Step 2: Run them, see them fail.**
- [ ] **Step 3: Implement `fitScore`.** Weighted mean of the present parts, then the history rules, rounded.
- [ ] **Step 4: Run tests, tsc, biome.**
- [ ] **Step 5: Commit** `src/shared/fit.ts src/shared/fit.test.ts`.

### Task 2: Type and sound for a whole playlist from the main process

**Files:**
- Modify: `src/shared/similar.ts` (extract the centred-cosine scoring that `rankSimilar` does into a helper both use; `rankSimilar`'s results must not change)
- Modify: `src/main/embeddingIpc.ts`, `src/preload/index.ts` and the preload API type next to the other `similar` calls
- Test: `src/shared/similar.test.ts`, the existing `embeddingIpc` test file

**Interfaces:**
- Produces in `shared/similar.ts`:
  ```ts
  export interface FitSounds {
    seedVocal: boolean | null // null when the seed has no fingerprint
    rows: { id: string; vocal: boolean; sound: number }[] // only candidates with a fingerprint; sound 0..1, min-max over them
  }
  export function fitSounds(seed: string, vectors: ReadonlyMap<string, Float32Array>, candidates: readonly string[], isVocal: (v: Float32Array) => boolean): FitSounds
  ```
  With a seed that has no fingerprint, `rows` still carries each candidate's `vocal` and `sound: 0` is omitted (make `sound` optional in that case).
- Produces IPC `similar:fit(seedPath: string, paths: string[]) => Promise<FitSounds>` (ids are paths), exposed as `window.api.similar.fit`. On error it logs and returns `{ seedVocal: null, rows: [] }`.

- [ ] **Step 1: Failing tests** for `fitSounds`: sound is 1 for the nearest and 0 for the farthest; candidates without a vector are absent; duplicates and the seed itself are skipped; a single candidate gets sound 1; seed without a vector gives `seedVocal: null` and rows with `vocal` only; `rankSimilar`'s existing tests still pass untouched.
- [ ] **Step 2: See them fail. Step 3: Implement.** No listening, only the stored vectors.
- [ ] **Step 4: IPC handler and preload**, with a test in the pattern of `similar:rank`'s.
- [ ] **Step 5: Measure** `similar:fit` on 13,280 paths with a synthetic store of 1024-dim vectors in a test or a scratch script: report the ms. If over 50 ms, yield between chunks of rows (`setImmediate`) so the main process never blocks over 50 ms, with a test.
- [ ] **Step 6: Tests, three tsc, biome. Commit.**

### Task 3: Measure the weights

**Files:**
- Create: `scripts/measure-fit.mjs` (or `.ts`, as the other scripts in `scripts/` are run)
- Modify: `src/shared/fit.ts` (the constants and their comment), `src/shared/fit.test.ts` (expected numbers that depend on weights)

**Interfaces:**
- Consumes: `fitScore`, `fitSounds`, `isVocal` (`shared/voice.ts`), `keyHint` and `bpmShift` (find them from `lib/triage.ts`'s `bestWithA`).
- Produces: measured `FIT_WEIGHTS`.

The data, all read only:
- A copy of Vicent's rekordbox db: the APFS clone the soak fixture keeps in `$TMPDIR/surco-soak` (see `.claude/skills/run-desktop/SKILL.md`, «Memory load test (rekordbox)»). If it is missing, make a fresh copy of `master.db` into the scratchpad with `cp -c` and read the copy. Never open the real file for writing, never move or clone the rekordbox folder.
- The fingerprint store Surco keeps in its real userData (find its path in `embeddingIpc.ts` / the store module). Open read only; copy it to the scratchpad first.
- Ground truth: the saved Matching pairs (find how the app reads them: `matchingPartners.ts`, `savedPairsOf` in `App.tsx`) and consecutive tracks in session/history playlists (find how `matchingSuggestions` is built).

- [ ] **Step 1: Write the script.** For each true pair (a → b), candidates are the other tracks of b's source playlist (or, without one, 300 random tracks of the collection, seeded). Score every candidate against a with `fitScore` WITHOUT the history part. Record b's rank. Report top-1, top-10 rate and mean reciprocal rank for: today's `bestWithA` order without reasons, the provisional weights, and every weight combination on a grid of 0.05 steps summing to 1. Also report how many pairs had fingerprints, keys and BPMs.
- [ ] **Step 2: Run it** under the lock. Save the full output to `.superpowers/sdd/2026-12-07-encaje-reproductor/measure-fit.txt`.
- [ ] **Step 3: Set `FIT_WEIGHTS`** to the best combination, rounded to 0.05, with a comment giving the date, the number of pairs, and the top-10 rate against today's order. If there are fewer than 50 usable pairs, or the best combination does not beat the provisional weights by more than 2 points of top-10 rate, keep the provisional weights and say so in the report: do not fit noise.
- [ ] **Step 4: Update the weight-dependent expectations in `fit.test.ts`**, tests, tsc, biome. Commit the script and the constants (never the data or the output).

### Task 4: The reference deck and the `fit` sort

**Files:**
- Create: `src/renderer/src/lib/fitReference.ts` + test
- Create: `src/renderer/src/hooks/useFitScores.ts` + test
- Modify: `src/renderer/src/lib/triage.ts` (+ test), `lib/orderOnDeckA.ts` (+ test), `lib/playlistView.ts`, `lib/sessionView.ts`, `src/renderer/src/App.tsx` (+ `App.test.tsx`)

**Interfaces:**
- Consumes: `fitScore`, `window.api.similar.fit`, `mix.master` / `pair.master` from `useMixDecks`, `keyHint`, `bpmShift`, `bpmOf`, the saved and played pairs App already derives for A (`savedPairsOf`, `matchingSuggestions`).
- Produces:
  ```ts
  // lib/fitReference.ts
  export type FitMode = 'auto' | 'a' | 'b'
  // The deck the list is scored against: the picked one; in auto the master if it holds a track, else the one that does.
  export function referenceDeck(mode: FitMode, master: 'a' | 'b', loaded: { a: boolean; b: boolean }): 'a' | 'b' | null
  // hooks/useFitScores.ts
  export interface RowFit { score: number | null; vocal?: boolean; shift: number | null; keyFit: 'fits' | 'clashes' | null; history?: 'saved' | 'played' }
  export function useFitScores(reference: { path: string; bpm?: number; key?: string } | null, scope: SettledScope | undefined, pairs: { saved: string[]; played: string[] } | undefined): ReadonlyMap<string, RowFit> | undefined // by row id
  // lib/triage.ts
  type TrackSort = ... | 'fit'   // replaces 'bestWithA'
  sortTracks(tracks, sort, dir, addedOf, fit?: ReadonlyMap<string, RowFit> | null) // 'fit': best first on 'desc'... see below
  ```
- `fit` sorts by score; `dir: 'asc'` means best first (as `rating` does, so «ascending reads best first» stays true in this file); a `null` score is last in both directions; ties keep list order. `orderOnDeckA` becomes `orderOnDecks(wasLoaded: boolean, loaded: boolean, ...)` where loaded means either deck holds a track; same contract otherwise.
- `'bestWithA'` disappears from `TrackSort`. Wherever a persisted or saved-view sort is read, `'bestWithA'` maps to `'fit'` (test it).
- App: `fitMode` state (session only, default `'auto'`); the reference track is the deck `referenceDeck` gives; saved and played pairs are derived for that deck's track, not always A's; the hover hold (`heldOrder`, `contentKey`) uses the fit map where it used `bestReasons`; the settle/debounce pattern (`settledScope`, 150 ms, placeholder data only for the same seed) is kept; `matchReasons`'s `sounds` reason and `useSimilarTracks`'s use for the order go away if nothing else uses them (the Similar-to view still does: do not break it).
- With «Suenan parecido» off (`similar:status` not ready) the hook does not call the IPC and scores come from key and tempo.

- [ ] **Step 1: Failing tests:** `referenceDeck` (auto→master, master empty→other, none→null, fixed a/b even if empty→that deck only when loaded else null); `sortTracks` with `fit` (order, both directions, nulls last, old value mapping); `orderOnDecks`; `useFitScores` (scores from the IPC rows, no IPC when off, placeholder only for the same reference, reference null → undefined); App tests: loading B alone switches the order to `fit` and scores against B; mode `a` scores against A while B is master; rows do not reorder under the pointer when the reference changes.
- [ ] **Step 2: See them fail. Step 3: Implement. Step 4: Tests, three tsc, biome.**
- [ ] **Step 5: Commit**, one commit for the lib + hook, one for the App wiring.

### Task 5: The player's list bar, sortable columns and row cells

**Files:**
- Modify: `src/renderer/src/components/TrackListHeader.tsx` (+ test), `components/ListRow.tsx`, `components/TrackList.tsx` (+ tests), `src/renderer/src/App.tsx`, the 8 locale files, `lib/commands.ts` if a palette entry names the old order

**Interfaces:**
- Consumes: `FitMode`, `RowFit` map, `sortBy`/`sortDir` setters from Task 4.
- Produces (testids):
  - `fit-reference` (a `role="radiogroup"` labelled «Encaje con»), with `fit-reference-auto`, `fit-reference-a`, `fit-reference-b` (`role="radio"`, `aria-checked`); in auto, the followed deck's button carries `data-following="true"`. With no deck loaded the group is `aria-disabled` and dimmed.
  - `list-column-title|artist|genre|time|bpm|key|fit`: buttons in `list-columns` with `aria-sort="ascending|descending|none"`; a click sorts by that column, a second click reverses it. Encaje's first click gives best first. The type column has no name and does not sort.
  - `row-fit` with `data-score` (or `data-score=""` and «–» when null), holding the bar, the percentage and `row-fit-history` (`data-history="saved|played"`); its tooltip and aria-label name the parts in words (new i18n keys, e.g. es «Cantadita sobre tu base · el tono encaja · −0,7 % de tempo» built from separate keys per part).
  - `row-type` with `data-type="vocal|base|unknown"`: a microphone icon with aria-label for vocal, empty for base, «–» for unknown.
  - `row-tempo-shift` beside the BPM, small and muted.
- In the player only (`player` prop), these are no longer rendered: the quality filter select, the Order select and direction button, the selected counter, the «•••» menu, the Format column, the `vs A` column and `row-match-reason`. The Lista view renders exactly what it does today (assert it).
- A quality filter set in Lista does not narrow the player's list: only the search does. Find where `filterSelection` is applied and skip it while `inPlayer` (test it in `App.test.tsx`).
- Locale names: es «Encaje», en «Fit», ca «Encaix», de «Passung», fr «Accord», it «Intesa», pt-BR «Encaixe», ja «相性». «Encaje con» likewise. Remove the keys left unused (`sidebar.sort.bestWithA`, `player.needsA`, `trackList.columns.vsA`, the reason labels if unused).
- The row's key-fit dot and shift now compare against the reference deck (props renamed from `vsA`/`deckA` to the reference).

- [ ] **Step 1: Failing tests** for each bullet above, including: the bar in the player has exactly title, `fit-reference` and the search; Lista unchanged; clicking `list-column-bpm` twice flips `aria-sort`; `fit-reference-b` click fixes the mode; no size shift between empty and loaded decks (same elements present, dimmed).
- [ ] **Step 2: See them fail. Step 3: Implement** to the sketch. Column grid for the player: cover, title (flexible), artist, genre, time, BPM with shift, key, type (narrow), Encaje. Decide widths so nothing overlaps at 1080×620; genre truncates first, then artist.
- [ ] **Step 4:** Tests, three tsc, biome. Commit (UI), commit (locales and removed keys) if separable.
- [ ] **Step 5: Build and shoot** with the run-desktop driver (quiet launch) at 1440×900, 1280×720 and 1080×620, in es and fr, with A loaded, with only B loaded, and with both empty; suffix `-encaje`, saved to `/private/tmp/claude-501/s/616167982659/scratchpad/mixer/`. Look at them next to `lista1.png`. Measure on the 13,280-row fixture: main never blocked over 50 ms by `similar:fit`, switching reference and sorting each paint within 100 ms.
- [ ] **Step 6: Full suite** once under the lock, exit 0 (rerun files that timed out under load).
