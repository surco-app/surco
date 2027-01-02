# Grabadora Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record a vinyl or a set inside Surco at 24 bits, as a tool of its own that the vinyl label can also use.

**Architecture:** `surco-rec` (Rust, done) captures and writes the file, speaking JSON lines. The main process owns the one recorder and its state, so closing a window or reloading the page never stops it. The renderer draws that state in the Grabar window, in the foot of the vinyl label and in a pill of the bar.

**Tech Stack:** Rust + cpal 0.18.2, Electron 45, React 19, TypeScript, Vitest, Biome.

**Spec:** `docs/superpowers/specs/2027-01-01-grabadora-design.md`. Drawing to match: https://claude.ai/artifact/3MWkmSXU3DYbZ9cmHFYLvA, copied at `.superpowers/boceto-grabadora.html`.

## Global Constraints

- Read `docs/guia-diseno.md` before any UI. Reuse its pieces; a new one enters the guide in the same commit. Only palette tokens.
- Comments explain why, never what. In the code they are in English.
- Texts exist in the eight catalogues (`en es ca de fr it ja pt-BR`), informal address, no long dash and no explanatory colon. Say «grabación», never «cara».
- Every label on one line in every language. Nothing changes size or place when recording starts, pauses or stops.
- Tests select by `data-testid`. TDD: see the test fail first.
- Commit titles are one descriptive English sentence, no prefix, no body, no trailer. `git add` exact paths, never `-a`.
- Type-check with the three projects: `tsconfig.web.json`, `tsconfig.node.json`, `tsconfig.scenarios.json`. Plain `tsc` checks nothing.
- Run vitest from `apps/desktop`, only the files touched, under `lockf /tmp/surco-heavy.lock`. Never the whole suite.
- Tests never touch real paths of the home. Never open a real input: use `surco-rec pretend`.
- Never launch an app window that takes the focus.
- macOS and Windows only. On Linux nothing of this is shown.

## Review Focus

- The device is unplugged mid-recording: the file is kept, offered as if stopped, and the window says why. (Task 1)
- The disk fills up: same, with its own reason. (Task 1)
- Quitting Surco while recording: it asks, and the file is closed before the app goes. (Task 1)
- Permission denied, or given in System Settings with the window open: it says so and recovers when reopened. (Tasks 1 and 2)
- The chosen folder is gone, or the device no longer offers the chosen rate: it records anyway with the usual one and says so. (Task 6)
- B, R or Return pressed in the vinyl label while recording never stop or pause it. (Task 4)

---

### Task 1: The recorder in the main process

**Files:**
- Create: `apps/desktop/src/shared/recorder.ts`, `src/main/recorder.ts`, `src/main/recorderPath.ts`, `src/main/recorderIpc.ts`, with a test each
- Create: `scripts/build-rec.mjs`
- Modify: `src/main/index.ts`, `src/main/quitGuard.ts` and its dialog, `src/preload/api.ts`, `src/preload/index.ts`, `src/shared/types.ts` and `src/main/settings.ts` (setting `recorderInput`), `.gitignore`

**Interfaces:**
- Consumes: `surco-rec list | listen --device <id> | pretend`, events `devices listening levels recording stopped error`, orders `record pause resume stop` (see `native/surco-rec/src/main.rs`).
- Produces, in `shared/recorder.ts`:

```ts
export interface RecorderInput { id: string; name: string; channels: number; rate: number; default: boolean }
export interface Recording { path: string; rate: number; seconds: number; bits: number; peak: number; clips: number; lost: number; why: 'asked' | 'device' | 'write' | 'closed' }
export type RecorderProblem = 'permission' | 'noInputs' | 'device' | 'write' | 'missing'
export interface RecorderState {
  supported: boolean
  phase: 'off' | 'listening' | 'recording' | 'paused' | 'done'
  inputs: RecorderInput[]
  input: string | null
  pair: number
  rate: number
  seconds: number
  clipped: boolean
  recording: Recording | null
  problem: RecorderProblem | null
}
export interface RecorderLevels { peaks: number[]; seconds: number }
export const pairsOf: (channels: number) => string[]            // 12 -> '1/2'…'11/12', 1 -> '1'
export const firstSounding: (pairPeaks: number[]) => number      // first of the loudest, 0 in silence
export const preferredInput: (inputs: RecorderInput[], saved?: string) => RecorderInput | null
```

  and in the preload `window.api.recorder`: `state()`, `open()` (asks permission, lists, listens), `close()` (stops listening unless recording), `choose(id, pair)`, `start()`, `pause()`, `resume()`, `stop()`, `clearClip()`, `keep(name)` returning the final path, `discard()`, `openPrivacy()`, `onState(cb)`, `onLevels(cb)`. The last two return their unsubscribe.

- [ ] Failing tests for the pure functions: `pairsOf(12)` ends in `'11/12'`; `firstSounding([.2,.2,0,0,0,.2])` is `0`; `preferredInput` takes the saved id, then the one with most channels.
- [ ] Failing tests for `createRecorder(deps)` with a fake child process: recording does not spawn again; `close()` while recording keeps the process; a `device` stop leaves `phase: 'done'`, its file and the problem; a second `start()` is ignored; `finish()` resolves only after `stopped`.
- [ ] Implement. Files go to `app.getPath('music')/Surco Recordings`, named by date and time, never over another. `keep(name)` renames with the characters files cannot hold replaced. `discard()` moves to the trash.
- [ ] The Mac permission is asked with `systemPreferences.askForMediaAccess('microphone')` only in `open()`.
- [ ] `keepAwake` holds while recording. The quit guard asks while recording, and a confirmed quit waits for `finish()`.
- [ ] At startup, recordings left without `keep` or `discard` (a small json in userData lists them) are offered through `pending()`, one call, paths that still exist.
- [ ] `scripts/build-rec.mjs` builds to `apps/desktop/resources/rec/`, runs `cargo test` with `REC_TEST=1`, does nothing on Linux. `recorderPath` follows `bakenPath`.
- [ ] One test runs the built binary with `pretend` and records a second to a temporary folder; it is skipped, saying so, when the binary is not built.
- [ ] Commit, one per functionality.

### Task 2: The Grabar window

**Files:**
- Create: `src/renderer/src/components/RecorderModal.tsx`, `RecorderInputMenu.tsx`, `RecorderWave.tsx`, `hooks/useRecorder.ts`, with tests
- Modify: `App.tsx`, `hooks/useOverlays.ts`, `lib/commands.ts`, `src/main/appMenu.ts`, `src/main/i18n.ts`, the catalogues, `docs/guia-diseno.md`

**Interfaces:**
- Consumes: `window.api.recorder` of Task 1.
- Produces: `useRecorder(): { state: RecorderState; levels: RefObject<RecorderLevels> }`, where levels never re-render; `<RecorderInputMenu state onChoose />`; `<RecorderWave levels height />`; `overlays.openRecorder()`.

- [ ] Failing tests: «Grabar» starts and becomes «Parar» with the same box; pause is off until recording; the input is off while recording; `clipped` shows the square mark and «Satura», and pressing it clears it; no permission shows its words and the button to System Settings.
- [ ] Implement as the drawing: 720×464, time at `text-figure`, format line from the real rate, wave, two levels with their peak in dB, input. The red dot enters the guide as the one use of `danger` that is not a failure.
- [ ] «Grabar…» goes first in Herramientas and in ⌘K, above «Etiqueta de vinilo…», enabled with an empty list, absent on Linux.
- [ ] Measure the texts in the eight languages. Commit.

### Task 3: After stopping, and the pill

**Files:**
- Create: `src/renderer/src/components/RecorderPill.tsx`, with tests
- Modify: `RecorderModal.tsx`, `App.tsx`, the catalogues, `docs/guia-diseno.md`

**Interfaces:**
- Consumes: Task 2, `addToWorkingList`, `openSplitSide`.
- Produces: `finishRecording(name: string, then: 'split' | 'add'): Promise<void>` in `App.tsx`.

- [ ] Failing tests: «Separar en pistas…» adds the recording and opens that window on it; «Añadir entera» only adds it; «Descartar» asks first; closing with ✕ adds it; a recording with `lost > 0` says so; `bits` under 24 are told as they are.
- [ ] The pill shows the red dot and the time while recording with no recorder or label window open, and opens the recorder. It obeys `Pill`, and its width does not change as the time runs.
- [ ] What `pending()` returns at startup is added to the list, told in the bar line.
- [ ] Commit.

### Task 4: Recording from the vinyl label

**Files:**
- Create: `src/renderer/src/components/RecorderFoot.tsx`, `src/shared/recordingLabels.ts`, with tests
- Modify: `VinylLabelModal.tsx`, `SplitSideModal.tsx`, `App.tsx`, the catalogues

**Interfaces:**
- Consumes: Tasks 1 to 3, `printLabel`, `vinylLabelText`.
- Produces:

```ts
export interface RecordingLabel { startSec: number; rows: VinylRow[]; block: VinylBlock }
export const labelsOfPieces: (labels: RecordingLabel[], pieces: { startSec: number; endSec: number }[]) => (RecordingLabel | null)[]
```

- [ ] Failing tests for `labelsOfPieces`: a label goes to the piece holding its `startSec`; two in one piece keep the last; one outside every piece is dropped.
- [ ] Failing tests for the entries: «Grabar y contar…» sits between «Grabar…» and «Etiqueta de vinilo…» in Herramientas and ⌘K, absent on Linux, and opens the label window with the foot; «Etiqueta de vinilo…» opens it without the foot, unless a recording is going on or has just ended there; none of the three stops a recording.
- [ ] Parar from the label leads to the finished view of the recorder, with the count kept.
- [ ] Failing tests for the foot: the same recording as the recorder; «Grabar» with its input when opened from «Grabar y contar…» and there is none; nothing with no inputs; the keys of counting leave it alone; printing failures still fit in their place.
- [ ] While recording, the first stroke of a count keeps its second, and «Contar otro disco» reads «Contar otra canción». Outside a recording the window is as today.
- [ ] In the split window each row has the place of its label icon, drawn only when it has one. It prints it with the saved printer, format and font.
- [ ] Commit.

### Task 5: Shipping it

**Files:**
- Modify: `apps/desktop/electron-builder.yml`, `apps/desktop/build/entitlements.mac.plist`, `.github/workflows/{ci,build-test,release,warm-caches}.yml`, `apps/desktop/package.json`, `docs/funcionalidades.md`

- [ ] `extraResources` takes `resources/rec` to `rec`. `NSMicrophoneUsageDescription` is `Surco records the audio input you choose.` and the entitlement is `com.apple.security.device.audio-input`.
- [ ] Each workflow builds it beside baken, with its own cargo cache keyed by `native/surco-rec/**`. Windows CI runs its Rust tests.
- [ ] The licences of its crates ship with it, as baken's do.
- [ ] A test reads the yml and the plist and fails if either of the two permissions is missing, since without them macOS gives silence and no error.
- [ ] Commit.

### Task 6: Advanced options (runs after Task 2 and before Task 3)

**Files:**
- Create: `src/renderer/src/components/RecorderOptions.tsx`, with tests
- Modify: `native/surco-rec/src/{main,take}.rs`, `src/shared/recorder.ts`, `src/main/recorder.ts`, `src/main/recorderIpc.ts`, `src/preload/recorder.ts`, `src/shared/types.ts`, `src/main/settings.ts`, `RecorderModal.tsx`, the catalogues, `docs/guia-diseno.md`

**Interfaces:**
- `surco-rec list` adds `rates: number[]` to each device. `listen --device <id> [--rate <n>]`. `record` takes `"onSound": bool` and `"quiet": seconds`. New event `waiting`. `stopped.why` adds `quiet`.
- Produces, in `shared/recorder.ts`:

```ts
export interface RecorderOptions { onSound: boolean; quiet: 0 | 10 | 30 | 60; rate: number | null; folder: string | null }
export const RECORDER_DEFAULTS: RecorderOptions = { onSound: false, quiet: 0, rate: null, folder: null }
```

  `RecorderInput` adds `rates`, `RecorderState` adds `options` and the phase `'waiting'`, `Recording.why` adds `'quiet'`, and `window.api.recorder` adds `setOptions(patch: Partial<RecorderOptions>)` and `pickFolder()`. They are saved in the setting `recorderOptions`, local to each computer.

- [ ] Failing Rust tests in `take.rs`: on sound, the file holds the second before the first loud sample, or what there was; stopping while waiting leaves no file; quiet never stops before something has sounded; a loud sample restarts the quiet count; a pause does not count as quiet.
- [ ] The level that tells sound from silence is one constant, measured on a real record by the controller, who gives its value in the dispatch.
- [ ] Failing tests in main: the rate is passed only if the device offers it; a missing folder falls back and sets a notice in the state; options survive a restart; they cannot change while recording or waiting.
- [ ] The popover as drawn: icon `SlidersHorizontal` at the end of the input row, accent when anything differs from `RECORDER_DEFAULTS`, off while recording. `Select` for the first three rows. Escape closes it and returns the focus. Nothing in the window moves.
- [ ] While waiting: hollow dot, 00:00, «Esperando a que suene» in the place of the format, button «Parar», pause off.
- [ ] Measure the texts in the eight languages. Commit, one per functionality.
