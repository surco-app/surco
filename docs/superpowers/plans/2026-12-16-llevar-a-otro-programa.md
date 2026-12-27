# Llevar a otro programa Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** From the tree or the track list, «Llevar a ›» a program takes the selected tracks (with cues and grid) and, when playlists were selected, the playlists, from one DJ program to any other.

**Architecture:** Measure every clock first. Then a pure planner (shared) turns what the source holds and what the destination already has into ops; a main-side reader feeds it; a main-side runner hands the ops to the destination's existing queue in two passes (adds and existing cues, then new tracks' cues and playlists). The renderer gets a modal and a store on the UsbExportModal pattern, opened from two context menus.

**Tech Stack:** Electron, TypeScript, React 19, Vitest, i18next (8 locales).

**Spec:** `docs/superpowers/specs/2026-12-16-llevar-a-otro-programa-design.md` (read it whole first). Sketches: https://claude.ai/artifact/3SaLFrVAurHBVNCatyupL4, page «Final».

## Global Constraints

- Every path below is under `apps/desktop/src/` unless it starts with `docs/`.
- Run vitest from `apps/desktop` (`npx vitest run <file>`), never from the repo root (the setup is skipped there).
- Type-check with all three: `npx tsc -p tsconfig.web.json --noEmit`, `npx tsc -p tsconfig.node.json --noEmit`, `npx tsc -p tsconfig.scenarios.json --noEmit`. Bare `tsc` checks nothing.
- Full suites, builds, the app and scale runs go under `lockf /tmp/surco-heavy.lock` and `caffeinate -dims`; never two at once. Check the exit code: Unhandled Errors leave it at 1 with every test green.
- rekordbox: only ever a copy of master.db (plus `-wal`, `-shm`) outside `~/Library/Pioneer`; never move or clone that folder; never touch `~/rekordbox-recuperacion`. Traktor, Engine and Serato libraries may be used for tests with a copy; VirtualDJ's may be used without one.
- Tests never delete or move anything under `homedir()`, `$HOME` or `~/Library` unless the path is proven temporary.
- A test app of Surco is never activated (it pulls Vicent off his desktop). A test profile sets `rekordboxDbPath` to a path that does not exist.
- No cache namespace is bumped (no forced reanalysis). New stored fields are optional.
- Comments only say why (codec offsets, ffmpeg order, per-program rules). No comment that repeats the code.
- Selectors in tests: `data-testid` first; never CSS classes.
- Copy: tuteo in every locale; Spanish uses «»; no em dash; no explanatory colon; counts grouped by locale (8.012). New keys in all 8 locales (ca, de, en, es, fr, it, ja, pt-BR); `keys.test.ts`, `usedKeys.test.ts`, `esQuotes.test.ts`, `pluralOne.test.ts`, `countFormat.test.ts` must pass.
- UI follows the style guide: Tokyo Night tokens, no filled boxes, nothing changes width with its state, states as icon or colour with `aria-label`, text only where nothing mute says it.
- Commits: descriptive title only, no prefix, no body, no AI trailer; `git add` exact paths, never `-a`.
- Work stays on branch `llevar-a-otro-programa`; no merge to main until Vicent has tried it.

## Review Focus

1. A track whose file is in the destination twice: Serato and VirtualDJ never report ambiguity (`fileFinder` returns the first match), so a Serato/VirtualDJ destination must not count such a file as «ya está» without a check of its own. Test in Task 5.
2. Quitting Surco between pass 1 and pass 2: pass 2 must run on the next start once the destination is closed. Test in Task 6.
3. The DJ edits the destination's cues in the program while pass 1 waits: the fingerprint check in each writer refuses the stale op; the result must count it, not report success. Test in Task 6.
4. A playlist selected inside a folder that is not selected: it is rebuilt inside its folder path, creating the folders, not at the root. Test in Task 4.
5. The same track in several selected playlists: one addition, one cue write, every playlist gets it. Test in Task 4.

---

### Task 1: One clock per program

**Files:**
- Create: `main/programClock.ts`
- Test: `main/programClock.test.ts`

**Interfaces:**
- Consumes: `rekordboxLeadOfFile` (`main/rekordboxTimeline.ts:336`), `traktorLeadOfFile` (`main/traktorTimeline.ts:20`), `seratoLeadOfFile` (`main/seratoClock.ts:27`), `SAME_CLOCK_FILE` (`shared/gridEdit`).
- Produces: `programLeadOfFile(program: DjProgram, file: string): Promise<number | null>`, the lead in ms of the clock that `CueSource.trackCues` returns for that program and that its writer takes, against decoded audio; `null` = not measured. Serato returns 0 (its reader and writer already convert). Engine returns 0 for `SAME_CLOCK_FILE`, else `null`. VirtualDJ returns 0 for `SAME_CLOCK_FILE`; for MP3 `seratoLeadOfFile(file, rate) − 1152 / rate × 1000` (docs/virtualdj-medidas.md: VirtualDJ places MP3 cues 26.12 ms, one frame at 44.1 kHz, before Serato); else `null`.

- [ ] **Step 1: Write the failing tests** `programClock.test.ts`: a WAV gives 0 for all five; a LAME MP3 fixture gives `rekordboxLeadOfFile`'s value for rekordbox, `traktorLeadOfFile`'s for Traktor, 0 for Serato, `null` for Engine, and `seratoLeadOfFile − 26.12` (±0.01) at 44.1 kHz for VirtualDJ; an M4A gives `null` for Engine, Traktor and VirtualDJ. Reuse the MP3 fixtures the `traktorTimeline.test.ts` and `seratoClock` tests use.
- [ ] **Step 2: Run** `npx vitest run src/main/programClock.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `programLeadOfFile`** as a switch on program.
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/main/programClock.ts src/main/programClock.test.ts && git commit -m "Give every DJ program one clock lead per file"`

### Task 2: Measure what is missing (with Vicent; GATE)

**Files:**
- Create: `docs/llevar-a-otro-programa-medidas.md`
- Modify: `main/programClock.ts`, `main/programClock.test.ts`

**Interfaces:**
- Consumes: `programLeadOfFile` (Task 1); the click synthesiser in `scenarios/gridCueBench/synth.ts`; each program's `CueSource.trackCues` to read the grid the program analysed.
- Produces: `programLeadOfFile` with no `null` left for MP3 (with and without gapless tag), M4A, WAV, AIFF, FLAC in any program, or a stop.

Method (rekordbox's own measurement used it): synthesise one click track (clicks on a known grid from a known first beat) and encode it as WAV, AIFF, FLAC, MP3 LAME, MP3 without a Xing/LAME tag, and M4A. Vicent adds the six files to Engine DJ, Traktor and VirtualDJ and lets each analyse them (the agent prepares the files in the scratchpad and says exactly what to do; it does not open the programs). For each program and format, read the first beat of the program's grid; lead = first beat(format) − first beat(WAV). Do it on two sample rates (44.1 and 48 kHz). Cross-check one value by writing a cue through Surco at a click and having Vicent confirm it sits on the click in the program.

- [ ] **Step 1:** Generate the 12 files and a short instruction for Vicent in the measurement doc.
- [ ] **Step 2:** After Vicent's import, read the grids and fill a table program × format × rate in `docs/llevar-a-otro-programa-medidas.md`.
- [ ] **Step 3: GATE.** If any cell cannot be measured or does not follow a rule (a constant, a frame, a codec priming), stop and report the table to Vicent; do not continue.
- [ ] **Step 4:** Add a failing test per measured cell to `programClock.test.ts`, then the rule to `programLeadOfFile`; run; PASS.
- [ ] **Step 5: Commit** the doc and the two files: `git commit -m "Measure the clock of every format in Engine, Traktor and VirtualDJ"`

### Task 3: Measure scale (GATE)

**Files:**
- Create: `scenarios/transferScale.ts` (run with the scenarios tsconfig; read how `scenarios/gridCueBench` scripts are run)
- Modify: `docs/llevar-a-otro-programa-medidas.md`

Run under the heavy lock. On copies in the scratchpad: 8.000 synthetic short files with distinct names; for each destination, one batch of 8.000 TrackOps through its batch applier (`applyRekordboxBatch` `main/rekordboxPlaylistWrite.ts:900`, `applyTraktorBatch` `main/traktorCuesWrite.ts:234`, `applyEngineCuesBatch` `main/engineCuesWrite.ts:232`, `applySeratoBatch` `main/seratoBatch.ts:47`, `applyVirtualdjBatch` `main/virtualdjBatch.ts:23`), then 30 playlists with 300 tracks each, then 8.000 CuesOps. Record wall time per stage and peak memory. Also time `CueSource.trackCues` over 8.000 tracks of a copy of Vicent's rekordbox collection (read only).

- [ ] **Step 1:** Write and run the script; fill the scale table.
- [ ] **Step 2:** Ask Vicent to open the Traktor, Engine, Serato and VirtualDJ copies in their programs (agent prepares; Vicent opens) and note whether each opens cleanly. rekordbox: ask Vicent explicitly before swapping in the copy; follow his procedure (backup master.db, -wal, -shm, masterPlaylists6.xml; rekordbox closed; restore after).
- [ ] **Step 3: GATE.** Report the numbers. If a stage takes over 60 s or a program fails to open the result, stop; Vicent decides (spec: that program's additions may wait for a later delivery).
- [ ] **Step 4: Commit** `git commit -m "Measure taking 8.000 tracks into each DJ program"`

### Task 4: The planner

**Files:**
- Create: `shared/transferPlan.ts`
- Test: `shared/transferPlan.test.ts`

**Interfaces:**
- Consumes: `TrackCues`, `TrackCueRow`, `WantedCue`, `EditableGrid`, `CUE_SLOTS`, `HOT_KINDS`, `editableGridOf` (`shared/gridEdit`).
- Produces:

```ts
export interface TransferSourceTrack {
  path: string
  cues: TrackCues | null            // null = file missing on disk
  leadFrom: number | null           // programLeadOfFile(from, path)
  leadTo: number | null             // programLeadOfFile(to, path)
}
export interface TransferPlaylist { path: string[]; tracks: string[] }   // path = folder names + playlist name
export interface TransferInput {
  from: DjProgram; to: DjProgram
  tracks: TransferSourceTrack[]
  playlists: TransferPlaylist[]     // empty when tracks were selected in the list
  inDestination: Map<string, { contentId: string; fingerprint: string; gridFingerprint: string }>
  ambiguous: Set<string>
  existingPlaylists: Set<string>    // destination playlist paths joined with '\u0000'
}
export interface CarriedTrack { path: string; wanted: WantedCue[]; grid?: EditableGrid }
export interface TransferPlan {
  existing: (CarriedTrack & { contentId: string; fingerprint: string; gridFingerprint: string })[]
  added: CarriedTrack[]
  playlists: (TransferPlaylist & { replaces: boolean })[]
  counts: { tracks: number; existing: number; added: number; playlists: number }
  warnings: { missing: string[]; ambiguous: string[]; noGrid: string[]; calls: number; slots: number }
}
export function carryCues(cues: TrackCueRow[], to: DjProgram, shiftMs: number):
  { wanted: WantedCue[]; calls: number; slots: number }
export function planTransfer(input: TransferInput): TransferPlan
```

Rules (spec, «What each program accepts» and «Builder questions settled»): shift = `leadTo − leadFrom`; a `null` lead throws `Error('unmeasured-clock')` (Task 2 leaves none). Kind 0 stays kind 0 only when `to === 'rekordbox'`, else counted in `calls`. A hot kind not in `CUE_SLOTS[to].kinds` is counted in `slots` (into Traktor that is H, kind 9); nothing is renumbered. Grid: from the source's `TrackCues.grid` via `editableGridOf`; none for Serato and VirtualDJ; `noGrid` when the source is not analysed, when it has tempo zones and `to` is Traktor or Engine, or when `to` is Engine and the file is not `SAME_CLOCK_FILE`. A path in `ambiguous` is neither existing nor added. A playlist whose joined path is in `existingPlaylists` gets `replaces: true`. Smart playlists never reach the planner (Task 5 filters them).

- [ ] **Step 1: Write the failing tests**, each named for why it matters:
  - `carries a Traktor cue to rekordbox on rekordbox's clock` (MP3, leadFrom 0, leadTo 51.18: 30000 → 30051.18 rounded as the writer rounds).
  - `drops CALLs into a program that has none and counts them` (rekordbox → Traktor, 3 kind 0 → `calls: 3`, none in wanted).
  - `drops H into Traktor without renumbering` (8 hot kinds → 7 wanted with kinds 1..8, `slots: 1`).
  - `a Traktor cue without a pad becomes a CALL in rekordbox` (kind 0 from Traktor → kind 0 wanted).
  - `a track in five selected playlists is added once and listed in all five`.
  - `a playlist inside an unselected folder keeps its folder path`.
  - `a same-name destination playlist is replaced`.
  - `a file twice in the destination is skipped and listed`.
  - `a missing file is listed and not planned`.
  - `no grid travels to Serato or VirtualDJ and no warning says so`.
  - `a grid with tempo changes into Traktor leaves the cues and warns noGrid`.
  - `an unmeasured clock fails loud`.
- [ ] **Step 2: Run** `npx vitest run src/shared/transferPlan.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `carryCues` and `planTransfer` in `shared/transferPlan.ts`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Plan taking tracks and playlists into another DJ program"`

### Task 5: Read the source and the destination

**Files:**
- Create: `main/transferRead.ts`
- Test: `main/transferRead.test.ts`

**Interfaces:**
- Consumes: `cueSources: Record<CueProgram, CueSource>` (`main/index.ts:1180`), the per-program `DjReadMain` (`tree()`, `playlist(id)`; registered at `main/index.ts:2058`), `ALL_TRACKS_ID` (`shared/allTracks.ts`), `libraryTracksIn(program, libraries, paths)` (`main/libraryFileUse.ts:520`), `libraryLocations()` (`main/index.ts:740`), `programLeadOfFile` (Task 1), `planTransfer` (Task 4).
- Produces:

```ts
export type TransferRequest =
  { from: DjProgram; to: DjProgram; playlistIds: string[] } |   // ALL_TRACKS_ID = the whole collection and every playlist
  { from: DjProgram; to: DjProgram; paths: string[] }
export function readTransfer(req: TransferRequest, deps: TransferReadDeps): Promise<TransferPlan>
```

`TransferReadDeps` is the builder's, injected so tests use fakes. Selecting a folder selects every playlist under it. Nodes with `smart` or `unsupported`, and Traktor's built-ins (`TRAKTOR_BUILT_IN`, `shared/traktorContent.ts:12`, history and preparation included), are left out. Missing files by `fs.stat`. For a Serato or VirtualDJ destination, ambiguity is found by matching every path the destination holds (their readers return the first match only). Reading must not block the main thread for more than 100 ms at a stretch (yield between tracks).

- [ ] **Step 1: Failing tests** with fake readers: `the whole collection selects every playlist but the smart ones`, `Traktor history never travels`, `a selected folder brings its playlists with their folder path`, `paths selected in the list bring no playlists`, `a Serato destination holding a file twice reports it ambiguous`.
- [ ] **Step 2: Run** `npx vitest run src/main/transferRead.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `readTransfer`.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Read what to take to another DJ program"`

### Task 6: Run it in two passes, with undo

**Files:**
- Create: `main/transferRun.ts`
- Test: `main/transferRun.test.ts`
- Modify: `shared/types.ts` (`CopyReason` gains `'transfer'`), the 8 locales (`copies.reason.transfer`)

**Interfaces:**
- Consumes: `programQueues` (`main/index.ts:883`): `queue.enqueue(ops)`, `applyQuietly()`; `QueueOp` variants (`main/rekordboxQueueOps.ts`): `TrackOp` (:43), `EditOp` with `create`/`delete` edits (:31, edit type `shared/types.ts:1365`), `CuesOp` (:59); `readContentFacts` (`main/rekordboxContentAdd.ts:63`) for rekordbox additions and the `libraryTrackOps` shape (`facts: null`, `meta`) for the others; `moments.begin('transfer', [to])`; the `DJ_CUE_QUEUE_APPLIED` broadcast; the restore used by `copies:restore` (`main/copiesIpc.ts:85`, `main/libraryRestore.ts:67`, the per-program `history.restore` for Serato and VirtualDJ); `libraryTracksIn`; `cueSources[to].trackCues`.
- Produces:

```ts
export type TransferEvent =
  | { phase: 'reading' } | { phase: 'waiting'; to: DjProgram } | { phase: 'writing'; to: DjProgram }
  | { phase: 'done'; to: DjProgram; tracks: number; playlists: number; notFound: string[]; refused: string[] }
  | { phase: 'failed'; reason: string }
export function createTransferRunner(deps: TransferRunDeps): {
  start(plan: TransferPlan, to: DjProgram): Promise<void>
  resume(): Promise<void>     // on app start: runs a saved pass 2 when its program is closed
  undo(): Promise<void>       // restores the copy taken at start
}
```

Pass 1 enqueues TrackOps for `added` and CuesOps (with `grid`, `fingerprint`, `gridFingerprint`) for `existing`, saves pass 2 (`to`, `added`, `playlists`, the copy id) to `userData/transfer-pending.json`, and calls `applyQuietly()`. When the destination's queue reports applied, pass 2 re-reads the added paths with `libraryTracksIn`, takes each new track's fingerprints from `trackCues`, enqueues their CuesOps, then for each playlist the folder `create` edits as needed, a `delete` when `replaces`, and a `create` with its tracks as `PlaylistTrackRef { paths }`; applies; clears the pending file; emits `done`. Ops refused by a writer (`cues-changed`, fingerprint mismatch, `not-in-library`) are listed in `refused`.

- [ ] **Step 1: Failing tests** with a fake queue: `pass 1 adds new tracks and writes cues of tracks already there`, `pass 2 waits for pass 1 to be applied`, `new tracks get their cues in pass 2 under their new ids`, `a replaced playlist is deleted before it is created again`, `quitting between passes runs pass 2 on the next start`, `cues the DJ changed in the program meanwhile are refused and listed, not reported done`, `undo restores the copy taken at start`.
- [ ] **Step 2: Run** `npx vitest run src/main/transferRun.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Add `'transfer'` to `CopyReason` and `copies.reason.transfer` in 8 locales («Llevar a otro programa» in es).
- [ ] **Step 4: Run** the test and the i18n tests (`npx vitest run src/renderer/src/i18n`). Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Take tracks into another DJ program in two passes, with undo"`

### Task 7: IPC, preload and wiring in main

**Files:**
- Create: `main/transferIpc.ts`, `preload/transfer.ts`
- Modify: `main/index.ts` (register, call `resume()` at start), `preload/index.ts`, `preload/api.ts`
- Test: `main/transferIpc.test.ts`

**Interfaces:**
- Produces on `window.api.transfer`: `plan(req: TransferRequest): Promise<TransferPlan | { error: string }>`, `start(req: TransferRequest): Promise<{ ok: true } | { ok: false; reason: string }>` (re-plans in main, never trusts a plan sent back from the renderer), `undo(): Promise<void>`, `onEvent(cb: (e: TransferEvent) => void): () => void`. Channels `transfer:plan`, `transfer:start`, `transfer:undo`, event `transfer:event`. A second `start` while one runs answers `{ ok: false, reason: 'busy' }`.

- [ ] **Step 1: Failing tests**: `start re-plans in main`, `a second start while one runs is refused as busy`, `events reach the renderer`.
- [ ] **Step 2: Run.** FAIL.
- [ ] **Step 3: Implement and wire.**
- [ ] **Step 4: Run** the test and `npx tsc -p tsconfig.node.json --noEmit` and `npx tsc -p tsconfig.web.json --noEmit`. PASS, no errors.
- [ ] **Step 5: Commit** `git commit -m "Wire taking tracks to another DJ program through IPC"`

### Task 8: The modal

**Files:**
- Create: `renderer/src/lib/transferStore.ts`, `renderer/src/components/TransferModal.tsx`
- Test: `renderer/src/lib/transferStore.test.ts`, `renderer/src/components/TransferModal.test.tsx`
- Modify: the 8 locales (`transfer.*`)

**Interfaces:**
- Consumes: `window.api.transfer` (Task 7); `CheckTree`, `playlistIdsUnder` (`renderer/src/components/CheckTree.tsx`); `ModalShell`; the store pattern of `renderer/src/lib/usbExportStore.ts` (`getState/subscribe/dispatch`, `useSyncExternalStore`, a `connect…Feed`).
- Produces: `TransferModal({ request, nodes, onClose })` where `request: TransferRequest`; `transferStore`, `useTransferState(selector)`, `connectTransferFeed()`.

Copy (es; translate the rest with tuteo): title «Llevar a {{program}}»; «{{count}} pistas»; «{{count}} ya están, sus cues se sustituyen»; «{{count}} nuevas en {{program}}»; «{{count}} playlists»; warnings «{{count}} no se encuentran en el disco», «{{count}} repetidas en {{program}}», «{{count}} sin rejilla», «{{count}} CALL se quedan fuera», «{{count}} pistas con más hot cues de los que caben»; buttons «Cancelar», «Llevar», «En segundo plano», «Deshacer», «Cerrar»; steps «Leído de {{program}}», «Copia de seguridad de {{program}}», «Se escribe al cerrar {{program}}»; done «{{count}} pistas en {{program}}», «{{count}} no se encontraron». Layout, order, icons and colours as in the sketch (page «Final», artboards 3 to 7): the replacement line first with the amber icon; warnings folded, each with its count; no progress bar while waiting; the tracks variant has no tree and no playlists line. testids: `transfer-modal`, `transfer-tree`, `transfer-summary`, `transfer-warning-<kind>`, `transfer-start`, `transfer-cancel`, `transfer-background`, `transfer-undo`, `transfer-close`.

- [ ] **Step 1: Failing tests**: `the plan is worked out again when ticks change`, `the replacement line comes first`, `Llevar stays off while the plan is worked out`, `waiting shows no progress bar`, `done offers Deshacer`, `the tracks variant shows no tree and no playlists`.
- [ ] **Step 2: Run** `npx vitest run src/renderer/src/components/TransferModal.test.tsx src/renderer/src/lib/transferStore.test.ts`. FAIL.
- [ ] **Step 3: Implement** and add the keys to 8 locales.
- [ ] **Step 4: Run** the tests and `npx vitest run src/renderer/src/i18n`. PASS.
- [ ] **Step 5: Commit** `git commit -m "Show what taking tracks to another DJ program will do"`

### Task 9: «Llevar a ›» in both menus

**Files:**
- Modify: `renderer/src/components/SourceTree.tsx` (context menu, :961-1100), `renderer/src/components/TrackContextMenu.tsx` (next to the «Añadir a playlist» submenu, :624-652), `renderer/src/App.tsx` (lazy `TransferModal`, state like `usbModal` :1687, `<ModalExit>` like :8179, `connectTransferFeed`)
- Test: `renderer/src/components/SourceTree.test.tsx`, `renderer/src/components/TrackContextMenu.test.tsx`, `renderer/src/App.test.tsx`

**Interfaces:**
- Consumes: `useProgramsAvailable()` (`renderer/src/hooks/useProgramsAvailable.ts:5`), `TransferModal` (Task 8).
- Produces: `SourceTree` prop `onTakeTo?: (node: SourceNode, to: DjProgram) => void` and `takeTargets?: DjProgram[]`; `TrackContextMenu` prop `takeTo?: { targets: DjProgram[]; onTake: (to: DjProgram) => void }`. testids `source-tree-take-to`, `source-tree-take-to-<program>`, `track-menu-take-to`, `track-menu-take-to-<program>`. Key `sources.menu.takeTo` («Llevar a»).

The submenu lists available programs minus the source, in rail order. The tree item shows on playlists, folders and the collection node, not on smart playlists. The track item shows for one or many selected tracks of a DJ program source (same item either way).

- [ ] **Step 1: Failing tests**: `the tree offers every other available program`, `a smart playlist offers no Llevar a`, `one track and several tracks get the same item`, `choosing a program opens the modal with that selection and destination`.
- [ ] **Step 2: Run** the three test files. FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** them, the i18n tests and the three tsc configs. PASS.
- [ ] **Step 5: Commit** `git commit -m "Offer Llevar a in the playlist tree and the track menu"`

### Task 10: Gate before Vicent tries it

- [ ] **Step 1:** Under the heavy lock and `caffeinate -dims`, from `apps/desktop`: `npx vitest run` (exit code 0), the three tsc configs, desktop lint and web lint, `tsc --build`, the web build and `apps/web` tests (CI steps before main).
- [ ] **Step 2:** In the built app with a test profile (`rekordboxDbPath` pointing nowhere; never activated), with Traktor and Engine copies: take a 3-track selection and a 2-playlist folder from Traktor to Engine and back; look at a 3× crop of each modal state at real width in es and de; check nothing changes width between states.
- [ ] **Step 3:** `/code-review` at level low on the branch; fix everything it finds.
- [ ] **Step 4:** Tell Vicent what to try and on what (his Traktor libraries and the DJ's case need his hands); no merge until he says so.
