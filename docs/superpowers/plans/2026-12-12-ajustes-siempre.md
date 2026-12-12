# Ajustes siempre se cumplen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every conversion setting (depth, sample rate, file-name pattern, ASCII names) acts the same on every track, library tracks and library-copy updates included, and the results matrix proves it.

**Architecture:** Delete the special cases that override settings for tracks a DJ program uses (`heldQuality`, `narrowOnly`, `sourceQuality`, `qualityPins`, `djProgramKeepsFile`, the library exception in naming). Change "Fixed 24" to never pad, in one place (`targetDepth`). Then widen the matrix so each setting has a cell where it changes the result, and add a test that fails when a conversion setting has no such cell.

**Tech Stack:** Electron main (TypeScript), React renderer, Vitest, ffmpeg, the scenario matrix in `apps/desktop/src/scenarios/matrix`.

**Spec:** Vicent's decisions of 12/12/2026, recorded in memory `ajustes-siempre-se-cumplen.md`:
- What the DJ picks in Settings is applied on every path, library tracks included. A rekordbox reanalysis is acceptable.
- «Corregida» (depth) applies in full to library tracks: 32-bit or float down to 24, proven 16-in-24 padding down to 16.
- Fixed 44.1/48 kHz and «Corregida» (rate) apply to library tracks.
- «Actualizar» on a library copy applies depth and rate. Normalize and declick are still not applied there.
- «24 fijos» never pads. A source of 24 bits or fewer keeps its depth; a wider or float source goes to 24. This holds for every track, loose included.
- ASCII names and the name pattern (Auto-apply file name) also apply to library tracks, which are renamed in their own folder, and the programs follow.

## Global Constraints

- All commands run from `apps/desktop` in the worktree `.claude/worktrees/ajustes-siempre`. Never filter vitest by path from the repo root.
- Heavy commands (whole suite, matrix, builds) are wrapped in `lockf /tmp/surco-heavy.lock`.
- Never delete or move paths under `$HOME`, `~/Library`, `~/Library/Pioneer` or `~/rekordbox-recuperacion`. Tests use temp dirs only.
- Comments explain why, never what (project CLAUDE.md). No em dash in UI copy, and no colon used to introduce an explanation.
- Unused code is removed in the commit that makes it unused.
- Commit titles are descriptive English sentences with no prefix. Stage exact paths, never `git commit -a`.
- When a test's assertion is inverted or deleted, the commit's task report says what the app stops doing.
- Gate before reporting a task done: `npx vitest run` exits 0, `npm run lint` is clean, and `npx tsc -p tsconfig.web.json --noEmit`, `-p tsconfig.node.json` and `-p tsconfig.scenarios.json` all exit 0.

## Review Focus

- A loose 16-bit file with «24 fijos» must keep 16 bits (it used to be padded). Task 1 pins this with a planner test.
- A float 32-bit source with «24 fijos» must go to 24-bit integer. Task 1.
- An MP3 library track under any depth or rate pin is still stream-copied, and no exception is thrown on a library-copy update. Task 2.
- A library-copy update with only normalize asked must still keep its audio, and nothing may throw. Task 2.
- A library track whose pattern name equals its current name must not be renamed or touched on disk beyond tags. Task 3.

---

### Task 1: «24 fijos» never pads

**Files:**
- Modify: `apps/desktop/src/main/ffmpeg.ts` (`targetDepth` ~1056, remove `narrowed` ~1062 and its call in `losslessPlan`)
- Modify: `apps/desktop/src/shared/types.ts` (remove `narrowOnly` from `ConversionQuality`)
- Modify: `apps/desktop/src/renderer/src/i18n/locales/*.json` (8 files, `settings.bitDepthChoice`)
- Test: `apps/desktop/src/main/ffmpeg.test.ts`

**Interfaces:**
- Produces: `targetDepth(src, '24')` returns `src` when `!src.float && src.bits <= 24`, else `{ float: false, bits: 24 }`. `ConversionQuality` no longer has `narrowOnly`.

- [ ] **Step 1: Invert the padding assertion.** In `it('pins the output bit depth when the settings ask for one, …')` (~967), the `probe16` + `bitDepth: '24'` case to `flac` now expects exactly the object the test's third expectation (`probe16` + `bitDepth: '16'` to `flac`) expects, since a 16-bit source with 24 fixed is planned like 16→16. Replace its comment with why: padding to 24 changes no sound and makes the file half again as big. Add `it('writes a float source at 24 bits when 24 is fixed')` with a `pcm_f32le` probe to `wav`, expecting `codec: 'pcm_s24le', bitDepth: 24`. Delete the two `narrowOnly` tests in `planConversion samplesKept`.
- [ ] **Step 2: Run** `npx vitest run src/main/ffmpeg.test.ts`. Expected: the padding case FAILS.
- [ ] **Step 3: Implement** the `targetDepth` rule above. Remove `narrowed`, `narrowOnly` and their uses. Update the comment above `targetDepth` (it says padding is the user's explicit ask).
- [ ] **Step 4: Add the hint** `"24"` under `settings.bitDepthChoice` in all 8 locale files. en: `"Writes 24-bit. A file of 24 bits or fewer keeps its depth."` es: `"Escribe a 24 bits. Un fichero de 24 bits o menos conserva su profundidad."`, and the same meaning in ca, de, fr, it, ja, pt-BR, using tú/du/você/tu forms if a verb addresses the DJ.
- [ ] **Step 5: Run** the gate. Expected: green.
- [ ] **Step 6: Commit** `Keep a file's depth when 24 bits are fixed and it has no more`. Report that the app no longer pads 16-bit files to 24.

### Task 2: Depth and rate act on library tracks and library-copy updates

**Files:**
- Modify: `apps/desktop/src/main/ffmpeg.ts` (remove `heldQuality` ~2504 and `qualityPins` ~2494; `resolveConversionQuality` uses `quality` directly; the guard at ~3308)
- Modify: `apps/desktop/src/main/index.ts` (~2549-2578: drop the `sourceQuality` parameter; quality is always `{ mp3Quality, bitDepth: s.outputBitDepth, sampleRate: s.outputSampleRate, flacCompression }`)
- Modify: `apps/desktop/src/main/processTrack.ts` (remove `djProgramKeepsFile` ~574, `analysedElsewhere` ~1260, the `sourceQuality` slot of `keepAudioArgs`/`tailArgs` ~1435-1441 and from the `convertAudio` dep type ~113)
- Modify: `apps/desktop/src/scenarios/harness.tsx` (~390-410, the same adapter change)
- Test: `apps/desktop/src/main/ffmpeg.test.ts`, `apps/desktop/src/main/processTrack.test.ts`

**Interfaces:**
- Consumes: Task 1's `targetDepth`.
- Produces: `convertAudio(..., keepAudio?, reviewAgainst?)` (the `sourceQuality` argument is gone). `keepAudio` now means only "no processing re-renders the audio". The guard throws `libraryCopyAudioWouldChange` only when `keepAudio` is set and the plan re-encodes while `resolvedQuality` has `bitDepth` and `sampleRate` both `'source'` (a re-encode no setting asked for).

- [ ] **Step 1: Tests.** Delete the `heldQuality` and `qualityPins` describes. In `processTrack.test.ts`, in `describe('runProcessTrack — Edit the original that only updates the tags')` (from 17e207ac3), replace `'keeps the source depth and rate of a file a DJ program uses'` with `'applies the pins to a file a DJ program uses'`, asserting `convertAudio` is called with the same argument count as the loose case and that `libraryHolds` is not called. Delete the tests that only check when `libraryHolds` is read (`'reads no library when the settings keep the source'`, `'reads no library for an MP3'`, `'applies the pins when a library could not be checked'`, `'applies the pins when reading the libraries fails'`), since the read goes away. Add to `ffmpeg.test.ts` a test through the exported conversion entry used by existing keepAudio tests (find them with `grep -n "libraryCopyAudioWouldChange" src/main/*.test.ts`): a keepAudio conversion of a 24-bit WAV to `wav` with `bitDepth: '16'` resolves with a 16-bit plan and does not throw. Also add: keepAudio of an MP3 with `sampleRate: '44100'` stream-copies and does not throw.
- [ ] **Step 2: Run** `npx vitest run src/main/ffmpeg.test.ts src/main/processTrack.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the removals and the guard above. Keep `tagsInPlace` stripping normalize, declick and trim (`processing = {}` in `planDestination`).
- [ ] **Step 4: Run** the gate. Expected: green.
- [ ] **Step 5: Commit** `Apply the depth and rate settings to every track a DJ program uses`. Report that library tracks, and library-copy updates, are now re-encoded to the pinned depth or rate, and that rekordbox reanalyses them.

### Task 3: Name pattern and ASCII names on library tracks

**Files:**
- Modify: `apps/desktop/src/renderer/src/lib/outputName.ts:21-28` (`autoNamesFile` returns `autoApplyFilename`; drop the `track` parameter and update its callers in `Editor.tsx` ~410, ~1678, ~1686, ~2787)
- Modify: `apps/desktop/src/main/processTrack.ts` ~685-707 (`requestedName`: a library track uses `fileNamePart(job.outputName)` like any in-place write; ASCII folds whenever `settings.asciiFileNames` is on, `keepsName` no longer exempts it)
- Test: `apps/desktop/src/renderer/src/lib/outputName.test.ts` (or where `autoNamesFile` is tested), `apps/desktop/src/main/processTrack.test.ts`

**Interfaces:**
- Produces: `autoNamesFile(autoApplyFilename: boolean): boolean`, or inline it if that leaves a one-line function with a single meaning (prefer removing it and using the boolean).

- [ ] **Step 1: Tests.** Find the tests asserting a library track keeps its name (`grep -n "keeps the name\|outputNameByHand" src/main/processTrack.test.ts` and the `autoNamesFile` tests). Invert them: a library track with a pattern name is renamed in its own folder to `fileNamePart(outputName)`. Add: `asciiFileNames: true` + a library track `/lib/Café.aiff` whose name does not change writes `/lib/Cafe.aiff`. Add: a library track whose pattern name equals its current name keeps its exact path (no rename).
- [ ] **Step 2: Run** the two test files. Expected: FAIL.
- [ ] **Step 3: Implement.** Keep the NFC/NFD reasoning in the comment above `currentName` accurate after the change.
- [ ] **Step 4: Run** the gate, plus `npx vitest run src/scenarios` (the scenarios exercise renames with the programs). Expected: green; a scenario that asserted a library track keeps its name gets inverted and reported.
- [ ] **Step 5: Commit** `Rename a library track by the name pattern and ASCII setting like any other`. Report that library tracks are now renamed by the pattern and the programs follow.

### Task 4: The matrix judges every depth and rate setting on library tracks

**Files:**
- Modify: `apps/desktop/src/scenarios/matrix/sources.ts` (~80: add `wav32f` float 32-bit at 44100 with `['-c:a', 'pcm_f32le']`, and `wav16in24`: 16-bit audio padded into 24 bits; build it by generating s16 then re-encoding to `pcm_s24le` with no filter)
- Modify: `apps/desktop/src/scenarios/matrix/cells.ts` (`Quality` gains `'bits24' | 'corrected' | 'rate44'`; `QUALITY_SETTINGS` gains `bits24: { outputBitDepth: '24' }`, `corrected: { outputBitDepth: 'corrected', outputSampleRate: 'corrected' }`, `rate44: { outputSampleRate: '44100' }`; layer Q gains pairs `['wav32f', 'wav']` and `['wav16in24', 'wav']`; names in Spanish for each new quality)
- Modify: `apps/desktop/src/scenarios/matrix/oracle.ts` ~176-190 (expected rate and depth now follow the pins in the same format too; depth rule: `bits16` → 16; `bits24` → min(src, 24) with float → 24; `corrected` → float or >24 → 24, padded 16-in-24 → 16, else src; rate: `rate48` → 48000, `rate44` → 44100, `corrected` → src unless the source is a measured upsample (none of the fixtures is, so src); mp3 rules unchanged)
- Modify: `apps/desktop/src/scenarios/harness.tsx` (pass `keepAudio` through to `convertAudio` instead of `_keepAudio`)
- Test: `apps/desktop/src/scenarios/matrix/cells.test.ts`, `oracle.test.ts`

**Interfaces:**
- Consumes: Tasks 1 and 2 behaviour.
- Produces: `Quality` union and `QUALITY_SETTINGS` keys above, used by Task 5.

- [ ] **Step 1: Update** `cells.test.ts` counts and the layer Q shape list for the new pairs and qualities, and `oracle.test.ts` for the new depth and rate rules.
- [ ] **Step 2: Implement** sources, cells, oracle and the harness change.
- [ ] **Step 3: Run** `npx vitest run src/scenarios/matrix/` then `lockf /tmp/surco-heavy.lock env SURCO_MATRIX=1 npx vitest run src/scenarios/matrix/full.test.tsx`. Expected: all cells pass.
- [ ] **Step 4: Mutation check.** Temporarily make `index.ts`/harness pass `bitDepth: 'source'` for library tracks and rerun the full matrix. Expected: the `bits16`, `bits24` and `corrected` cells on `wav24`, `wav32f` and `wav16in24` fail. Revert.
- [ ] **Step 5: Commit** `Judge every depth and rate setting on library tracks in the results matrix`.

### Task 5: A conversion setting with no matrix cell fails the suite

**Files:**
- Modify: `apps/desktop/src/scenarios/matrix/cells.ts` (export `MATRIX_EXEMPT: Record<string, string>`, setting key to its reason in Spanish)
- Test: `apps/desktop/src/scenarios/matrix/coverage.test.ts` (new)

**Interfaces:**
- Consumes: `QUALITY_SETTINGS`, `CELLS` from Task 4.

- [ ] **Step 1: Write the test** `it('gives every value of a conversion setting a cell or a reason')`. For `outputBitDepth` it takes `['source', '16', '24', 'corrected']`, and for `outputSampleRate` it takes `['source', '44100', '48000', 'corrected']`. Every value must appear in some cell's `qualitySettings(cell.quality)` (`'source'` is the default, so it is covered by `quality: 'source'` cells), or the pair `key=value` must be a key of `MATRIX_EXEMPT`. The lists are typed `OutputBitDepth[]`/`OutputSampleRate[]` with `satisfies` against an exhaustive record, so adding a value to the union breaks compilation until the test lists it.
- [ ] **Step 2: Run** it. Expected: PASS if Task 4 covered every value; otherwise add the missing cell or an exemption with a real reason.
- [ ] **Step 3: Mutation check.** Remove `rate44` from `QUALITY_SETTINGS`, run, expect FAIL naming `outputSampleRate=44100`. Revert.
- [ ] **Step 4: Run** the gate.
- [ ] **Step 5: Commit** `Fail the suite when a depth or rate setting has no cell in the results matrix`.
