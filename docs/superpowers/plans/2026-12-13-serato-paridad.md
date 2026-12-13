# Serato como los demás programas Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Serato takes part in every flow the other DJ programs do (duplicates review, remove everywhere, conversion of its own tracks, Copias), paying only the star rating when a track changes path, and the DJ is told before it happens.

**Architecture:** Serato keeps `write: false` and every flow that must also write Serato keys by `LibraryProgram` (all five programs) instead of `WritableProgram`. Serato writes keep going through the draft and commit in `main/seratoLibraryWrite.ts` (backup, stamps, rollback, Serato-closed guard), directly when Serato is closed (duplicates, removal, restore) or through the Serato program queue (conversions). Two new pure writers (`withSeratoTrackRemoved`, `withoutCrateTrack`) carry the measured fact of 13/12: an `otrk` deleted from `database V2` plus its crate rows makes Serato drop the asset from its sqlite files with no orphans.

**Tech Stack:** Electron main (TypeScript), React renderer, Vitest, i18next (8 locale files).

**Spec:** inline, see Spec section.

## Spec

Product owner decision of 13/12/2026 (option A, as in the existing replacement flow of `main/seratoRepoint.ts` and `editor.seratoLosesStars`):

- Serato behaves like the other writable DJ programs.
- When a track changes path, Serato loses its star rating (stars live only in `master.sqlite`, which nothing outside Serato can write). Surco goes ahead and warns the DJ first.
- When Serato already holds the kept file, nothing is lost.

Measured and known facts (Serato 5.0.0):

- With Serato closed, deleting a track's `otrk` from `_Serato_/database V2` and its rows from every `.crate` makes Serato, on next launch, remove the asset from `root.sqlite` and `master.sqlite`, with no orphans.
- Editing fields in `database V2` without touching `pfil` keeps the rating. Changing `pfil` deletes and recreates the track (rating lost).
- A crate listing a file that is not in the database makes Serato add it.
- Every Serato write needs Serato closed and goes through the draft and commit in `main/seratoLibraryWrite.ts` and the Serato program queue.

Gaps to close:

1. Duplicates review leaves Serato out. Serato rows are left out of the list review, a removed copy Serato lists stays on disk, and `repointSerato` refuses `occupied` when Serato holds both copies.
2. Remove everywhere has no Serato step.
3. Converting tracks loaded from Serato is blocked (`READ_ONLY_BLOCKED`), with a stale reason ("Serato would lose the track and its cues"; cues ride in the file and the queue repoints the entry and crates).
4. Copias neither lists nor restores Serato, and the queue and cue writes open no Copias point for it.
5. `activity.reviewDuplicateFileUsed` names only rekordbox, Engine DJ and Traktor.

## Global Constraints

- Work only in the worktree `/Users/vicent/code/surco/.claude/worktrees/serato-paridad`, branch `serato-paridad`. All commands run from `apps/desktop`. Never filter vitest by path from the repo root.
- Every heavy run (whole suite, builds, lint of the whole tree, scenarios, the app) is wrapped as `lockf -t 600 /tmp/surco-heavy.lock <command>`. Never two at once.
- TDD per task: the test is written first and seen failing before the code. Tests say why the behaviour matters. UI tests select by `data-testid`.
- Tests use temp dirs only. Never delete, move or write a path under `homedir()`, `$HOME`, `~/Library`, `~/Music`. The Serato fixtures in `main/seratoLibraryFixture.ts` and `main/seratoDatabaseFixture.ts` build libraries in `mkdtemp` dirs.
- Serato is written only while it is closed, only through `createSeratoDraft` and `commitSeratoDraft`.
- Never bump an analysis cache namespace.
- Comments explain why, never what (project CLAUDE.md overrides the global zero-comment rule). Code made unused by a task is deleted in that task's commit.
- UI copy uses tú, du, você, tu in every language, has no em dash and no colon introducing an explanation, and stays as short as it can (Apple-like). The 8 files in `src/renderer/src/i18n/locales/` (ca, de, en, es, fr, it, ja, pt-BR) change together; `usedKeys.test.ts` and `keys.test.ts` must stay green.
- One functionality per commit. Commit title only, a descriptive English sentence, no `feat:`/`fix:` prefix, no body, no trailer. Stage exact paths (`git add <path>…`), never `git commit -a`. Never `--no-verify`.
- When a task inverts or deletes an existing assertion, its report says what the app stops doing before the commit.
- Gate per task: the task's test files pass, and `npx tsc -p tsconfig.web.json --noEmit`, `npx tsc -p tsconfig.node.json --noEmit`, `npx tsc -p tsconfig.scenarios.json --noEmit` exit 0 (bare `tsc` checks nothing).
- Gate before merge: `npm run lint` in `apps/desktop` and in `apps/web` clean, `tsc --build` on the three configs, the full suite `lockf -t 600 /tmp/surco-heavy.lock npx vitest run` with exit code 0 (an Unhandled Error makes it 1 even with every test green), then `/code-review`, then merge to local `main` without push.

## Review Focus

- Serato open while the duplicates review or a removal runs. Nothing is written, the file stays on disk, and the Activity row says Serato was open. Task 6 and Task 8 pin this.
- A `pfil` stored decomposed (NFD) in `database V2` while Surco holds the NFC path. Removal and the duplicates merge must still find the entry. Task 2 pins this.
- A crate listing the removed file while the database does not. The crate rows must still go, or Serato adds the file back on launch. Task 5 and Task 8 pin this.
- A Serato track whose tags change in place (same path). No stars note, no repoint. With "Auto-apply file name" on, the pattern renames it, and the note must show. Task 9 pins both.
- A `database V2` or crate cut short. Nothing is written and the file stays. Task 5 and Task 8 pin this.

---

### Task 1: The duplicates file note names no subset of programs

**Files:**
- Modify: `src/renderer/src/i18n/locales/{ca,de,en,es,fr,it,ja,pt-BR}.json` (`activity.reviewDuplicateFileUsed`)
- Test: `src/renderer/src/i18n/duplicateFileUsedWording.test.ts` (new, same shape as `awayWording.test.ts`)

**Interfaces:** none.

- [ ] **Step 1: Test** `it('says a DJ program keeps the file without naming some of them, since any of the five can')`: for every locale, `activity.reviewDuplicateFileUsed` contains none of `rekordbox`, `Engine DJ`, `Traktor`, `Serato`, `VirtualDJ`.
- [ ] **Step 2: Run** `npx vitest run src/renderer/src/i18n/duplicateFileUsedWording.test.ts`. Expected: FAIL in all 8 locales.
- [ ] **Step 3: Copy.** en `Stays on disk because a DJ program uses it`, es `Se queda en disco porque lo usa un programa de DJ`, ca `Es queda al disc perquè el fa servir un programa de DJ`, de `Bleibt auf der Festplatte, weil ein DJ-Programm sie nutzt`, fr `Reste sur le disque car un logiciel de DJ l’utilise`, it `Resta sul disco perché lo usa un programma DJ`, ja `DJ ソフトが使用しているためディスク上に残ります`, pt-BR `Fica no disco porque um programa de DJ o usa`.
- [ ] **Step 4: Run** the test and the gate. Expected: PASS.
- [ ] **Step 5: Commit** `Say a DJ program keeps a removed duplicate without naming only three`.

### Task 2: Pure writers that take a track out of database V2 and out of a crate

**Files:**
- Modify: `src/main/seratoDatabaseWrite.ts` (add `withSeratoTrackRemoved`)
- Modify: `src/main/seratoCrateFile.ts` (add `withoutCrateTrack`, moved from the private `withoutTrack` in `seratoRepoint.ts`)
- Modify: `src/main/seratoRepoint.ts` (use `withoutCrateTrack`, delete `withoutTrack`)
- Test: `src/main/seratoDatabaseWrite.test.ts`, `src/main/seratoCrateFile.test.ts`

**Interfaces:**
- Produces: `withSeratoTrackRemoved(bytes: Uint8Array, pfil: string): Uint8Array | null` returns the database without every `otrk` whose `pfil` equals `pfil` under NFC, every other byte untouched; `null` when the bytes do not parse or no entry matched.
- Produces: `withoutCrateTrack(bytes: Uint8Array, paths: string[], path: string): Uint8Array | null` returns the crate without the rows of `path` (NFC compare); `null` when the crate never listed it.

- [ ] **Step 1: Tests.** `it('drops only the entry of that file, so every other track keeps its BPM, key and plays byte for byte')`: database with three `track({...})` entries, remove the middle one, expect the result to equal `concat([first, third])`. `it('finds an entry Serato stored decomposed')`: `pfil` `Musica/Café.mp3` stored NFD, removed by its NFC path. `it('answers null when the file is not in the database, so nothing is written')`. `it('answers null for a database cut short')`. In `seratoCrateFile.test.ts`: `it('drops every row of the file and keeps the order of the rest')` and `it('answers null for a crate that never listed it')`.
- [ ] **Step 2: Run** `npx vitest run src/main/seratoDatabaseWrite.test.ts src/main/seratoCrateFile.test.ts`. Expected: FAIL, functions not exported.
- [ ] **Step 3: Implement** both, mirroring the frame walk of `withSeratoTrackRepointed`. Move the comment of `withoutTrack` along with it.
- [ ] **Step 4: Run** those two files plus `src/main/seratoRepoint.test.ts` and the gate. Expected: PASS.
- [ ] **Step 5: Commit** `Add writers that take a track out of the Serato database and out of a crate`.

### Task 3: Serato copies that Copias can list and restore

**Files:**
- Create: `src/main/seratoCopies.ts` (mirror `virtualdjCopies.ts`)
- Modify: `src/main/seratoLibraryWrite.ts` (export `SERATO_HISTORY = 'history'`; `takeBackups` passes it as `spared` to `takeRotatedBackups`, so the rotation of write backups never deletes the copies)
- Test: `src/main/seratoCopies.test.ts`

**Interfaces:**
- Produces: `SeratoCopiesDeps = { backupDir: string; roots: () => SeratoLibraryRoot[]; now?: () => Date }`; `seratoCopyKey(roots): string` (the home root's `database V2`, else the first root's, else `''`); `takeSeratoCopy(deps, reason: CopyReason): LibraryCopy` (copies each root's `database V2` and `Subcrates/*.crate` under `<backupDir>/history/<stamp>`, label from `backupPathOf`'s rule, manifest `copy.json`, rotation by `HISTORY_KEEP` as VirtualDJ); `listSeratoCopies(deps): { copies: LibraryCopy[]; restore: LibraryCopy | null }`; `restoreSeratoCopy(copyId: string, deps: SeratoCopiesDeps & Pick<RestoreDeps, 'ensureClosed' | 'isRunning' | 'discardQueue' | 'busy'> & { seratoOpen: () => Promise<boolean> }): Promise<RestoreResult>` (takes a `'restore'` copy first, then writes the copied files and removes crates the copy did not have, through one Serato draft and commit); `recoverSeratoCopies(deps): void`.

- [ ] **Step 1: Tests.** `it('copies the database and every crate of each Serato library')`; `it('keeps the copies when the write backups rotate')`; `it('brings the database and crates back and removes crates made after the copy')`; `it('saves how the library is before restoring')`; `it('refuses while Serato is open and changes nothing')` (→ `{ ok: false, reason: 'running' }`); `it('drops a copy left half taken')`.
- [ ] **Step 2: Run** `npx vitest run src/main/seratoCopies.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it, `src/main/seratoLibraryWrite.test.ts` and the gate. Expected: PASS.
- [ ] **Step 5: Commit** `Take Serato copies that can be listed and restored`.

### Task 4: Copias shows Serato and opens a copy before each Serato write

**Files:**
- Modify: `src/main/index.ts` (`seratoSessionBackup = createSessionBackup({ take: … takeSeratoCopy … })` as `virtualdjSessionBackup`; `seratoSessionCopy = () => seratoSessionBackup.ensure(seratoCopyKey(seratoRoots()))`; `sessions.serato`; a `serato` entry in `registerCopiesIpc` with `ensureClosed: async () => !(await DJ_PROCESSES.serato.isRunning())`, `queue: seratoCueQueue`, `untouched: () => libraryUntouched('serato')`, `history` from Task 3)
- Modify: `src/main/seratoLibraryWrite.ts` (delete `createSeratoSessionCopy` and `takeSessionCopy`, now unused)
- Modify: `src/main/libraryFlushes.ts` (`Sessions = Record<LibraryProgram, SessionBackup>`, `libraryUntouched(program: LibraryProgram)`)
- Modify: `src/main/moments.ts` (`Record<LibraryProgram, SessionBackup>`, `PROGRAMS = LIBRARY_PROGRAMS`)
- Modify: `src/main/programQueue.ts` (~75 begin the moment for any program with a non-empty queue)
- Modify: `src/main/cuesIpc.ts` (~145 begin the moment for every target program)
- Modify: `src/main/copiesIpc.ts`, `src/preload/api.ts`, `src/preload/index.ts`, `src/renderer/src/components/CopiesScreen.tsx`, `src/renderer/src/hooks/useCopies.ts` (`WritableProgram` → `LibraryProgram`, order `LIBRARY_PROGRAMS`)
- Test: `src/main/moments.test.ts`, `src/main/programQueue.test.ts`, `src/main/cuesIpc.test.ts`, `src/main/copiesIpc.test.ts`, `src/renderer/src/components/CopiesScreen.test.tsx`

**Interfaces:**
- Consumes: Task 3.
- Produces: none for later tasks.

- [ ] **Step 1: Tests.** `it('opens a Serato copy before its queue writes')` (programQueue), `it('opens a Serato copy before Serato cues are saved')` (cuesIpc), `it('lists and restores Serato copies')` (copiesIpc), `it('shows Serato in Copias')` (CopiesScreen, by `data-testid`). Delete the `createSeratoSessionCopy` tests and report it.
- [ ] **Step 2: Run** those files. Expected: FAIL.
- [ ] **Step 3: Implement.** Fix every fake `Sessions` the compiler names.
- [ ] **Step 4: Run** them and the gate. Expected: PASS.
- [ ] **Step 5: Commit** `List and restore Serato in Copias and take its copy before each Serato write`.

### Task 5: Serato moves a removed duplicate onto the kept copy, also when it holds both

**Files:**
- Create: `src/main/seratoDuplicates.ts`
- Test: `src/main/seratoDuplicates.test.ts`

**Interfaces:**
- Consumes: Task 2 writers; `createSeratoDraft`, `commitSeratoDraft`, `SeratoCommitDeps` (`seratoLibraryWrite.ts`); `seratoRootOf`, `seratoPathOn`, `crateTrackPaths`, `withCrateTrackRepointed` (`seratoCrateFile.ts`); `withSeratoTrackRepointed`, `seratoDatabaseHas`; `seratoDatabaseTruncated`.
- Produces: `replaceSeratoDuplicates(pairs: DuplicatePair[], deps: SeratoCommitDeps): Promise<DuplicateReplaceResult[]>` in one draft and one commit for all pairs. Per pair:
  - Serato holds only `from`: the entry is repointed to `to` and every crate row follows → `{ written: true, outcome: 'repointed' }`.
  - Serato holds both: the `from` entry is deleted (`withSeratoTrackRemoved`); a crate that lists `to` loses the `from` rows (`withoutCrateTrack`); any other crate has its `from` rows repointed → `{ written: true, outcome: 'replaced' }`.
  - Database lacks `from` but a crate lists it: the crate rows follow as above → `'repointed'`.
  - Nothing names `from` → `{ written: false, reason: 'no-match' }`. `to` on another volume → `'other-volume'`.
  - Any database or crate cut short → every pair `'unreadable'`. Commit `'cancelled'` → `'serato-running'`; `'backup-failed'` → `'backup-failed'`; otherwise `'write-failed'`.

- [ ] **Step 1: Tests** (temp Serato home built like `seratoRepoint.test.ts` does):
  - `it('moves the entry and its crate rows to the kept copy when Serato only holds the removed one')`
  - `it("deletes the removed copy's entry when Serato holds both, so Serato drops it with no orphan and the kept one keeps its stars")`: after the call `seratoDatabaseHas(db, from)` is false, the `to` entry's bytes are unchanged, and a crate that held both lists `to` once.
  - `it('repoints the crate rows of the removed copy in crates that lack the kept one')`
  - `it('drops crate rows of a removed copy the database never had, or Serato would add it back')`
  - `it('writes nothing while Serato is open')`: `seratoOpen: async () => true`, files' stamps unchanged, every result `{ written: false, reason: 'serato-running' }`.
  - `it('writes nothing past a database cut short')`.
  - `it('backs up what it rewrites before writing')` with `onlyBackupOf`.
- [ ] **Step 2: Run** `npx vitest run src/main/seratoDuplicates.test.ts`. Expected: FAIL, module missing.
- [ ] **Step 3: Implement.** A header comment says why the merge deletes the entry (measured 13/12, Serato drops the asset from its sqlite files with no orphans) and why `repointSerato` keeps refusing `occupied` in conversions (the conversion's new file can already carry its own analysis).
- [ ] **Step 4: Run** the test and the gate. Expected: PASS.
- [ ] **Step 5: Commit** `Move a removed duplicate's Serato entry and crates onto the kept copy, merging when Serato holds both`.

### Task 6: The duplicates review runs a Serato step

**Files:**
- Modify: `src/shared/djProgram.ts` (a why-comment above `serato: { write: false, … }`: Serato is written only through its queue or while closed, with no prompt to quit it, so it stays out of `WritableProgram`, whose writers ask the program to quit; flows that write Serato too key by `LibraryProgram`)
- Modify: `src/shared/types.ts` (`DuplicateReplaceOutcome extends Partial<Record<LibraryProgram, LibraryReplaceOutcome>>`, `LibraryCopyInfo = Partial<Record<LibraryProgram, LibraryCopyPresence>>`)
- Modify: `src/shared/keepsReplaced.ts` (`Record<LibraryProgram, boolean>`, `serato: false` since the merge deletes the removed entry)
- Modify: `src/main/duplicateReplace.ts` (`LIBRARY_ORDER = programsInOrder(['traktor','rekordbox','engine','serato','virtualdj'])`, `Library = LibraryProgram`, `RUNNING_REASON.serato = 'serato-running'`, new `seratoDuplicateStep`, `SERATO_SKIP_KEYS`)
- Modify: `src/main/libraryFlushes.ts` (`DuplicateSteps` keyed by `LibraryProgram`; `serato` step when `getSettings().syncSerato && rootLibraries().serato.length > 0`; the loop at ~1488 walks `LIBRARY_PROGRAMS`)
- Modify: `src/main/removeEverywhere.ts` (its readiness loop imports `LIBRARY_ORDER`; type `libraries` as `Partial<Record<LibraryProgram, RemovalStep>>` here, the Serato step comes in Task 8)
- Modify: locales (8 files, new `activity.serato*` keys below)
- Test: `src/main/duplicateReplace.test.ts`, `src/main/seratoDuplicates.test.ts` (wiring)

**Interfaces:**
- Consumes: `replaceSeratoDuplicates` (Task 5).
- Produces: `seratoDuplicateStep(pairs: DuplicatePair[], deps: { track: Activity['track']; replace: (pairs: DuplicatePair[]) => Promise<DuplicateReplaceResult[]> }): Promise<LibraryReplaceOutcome[]>`, shaped like `virtualdjDuplicateStep` but with no `ensureClosed` (Serato has no quit prompt; the commit's guard refuses while it is open). `DuplicateReplaceOutcome.serato` and `KEEPS_REPLACED.serato` for Task 7.
- Produces copy (es / en; ca, de, fr, it, ja, pt-BR copy the matching `virtualdjSync*` string of that locale with Serato in place of VirtualDJ):
  - `activity.seratoSync` `Actualizando la biblioteca de Serato` / `Updating Serato's library`
  - `activity.seratoSyncRunning` `Omitido, Serato estaba abierto` / `Skipped, Serato was open`
  - `activity.seratoSyncBackupFailed` `Omitido, no se pudo hacer la copia de la biblioteca` / `Skipped, couldn't back up the library`
  - `activity.seratoSyncNothing` `Ninguna de estas pistas está en Serato` / `None of these tracks are in Serato`
  - `activity.seratoSyncUnreadable` `Omitido, no se pudo leer la biblioteca` / `Skipped, couldn't read the library`
  - `activity.seratoSyncWriteFailed` `Omitido, no se pudo escribir la biblioteca` / `Skipped, couldn't write the library`

- [ ] **Step 1: Tests.** In `duplicateReplace.test.ts`: `describe('seratoDuplicateStep')` with `it('reports Serato open as skipped, so the removed copy stays on disk')` (results `'serato-running'` → every outcome `'skipped'`, Activity summary `activity.seratoSyncRunning`, status `warn`) and `it('counts moved and merged copies in its Activity row')`. In `describe('replaceDuplicates')`: `it('trashes a removed copy once Serato has let go of it')` (a `serato` step answering `'replaced'`, `usedByLibrary` false → `fileTrashed: true`, `result.serato === 'replaced'`) and `it('keeps the file when the Serato step was skipped')` (→ `keptForLibrary: true`).
- [ ] **Step 2: Run** `npx vitest run src/main/duplicateReplace.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the types, the step, the wiring in `duplicateLibraryDeps` (deps: `backupDir: join(app.getPath('userData'), 'serato-backups')`, `roots: () => rootLibraries().serato`, `seratoOpen: isSeratoRunning`, `sessionBackup: () => sessions.serato.ensure(seratoCopyKey(rootLibraries().serato))` from Task 4) and the copy. Fix every `Record`/fake the compiler names (test fakes included).
- [ ] **Step 4: Run** the two test files, `src/main/removeEverywhere.test.ts`, `src/main/libraryFlushes.test.ts` and the gate. Expected: PASS.
- [ ] **Step 5: Commit** `Run a Serato step in the duplicates review`.

### Task 7: The duplicates review shows Serato and warns about its stars

**Files:**
- Modify: `src/main/libraryFileUse.ts` (`COPY_INFO.serato`: per path `null` when no root lists it, else `{ playlists: <crates listing it> }`; `LIBRARY_ORDER` becomes `programsInOrder` with `serato`; `COPY_INFO` typed over `LibraryProgram`; `libraryCopyInfo(paths, libraries: SyncedLibraries & { serato: SeratoLibraryRoot[] }, options)`; `SyncedLibraries` itself and `librariesKeepingOriginal` stay as they are)
- Modify: `src/main/index.ts` (~2419 `library:copyInfo` passes `serato: getSettings().syncSerato ? seratoRoots() : []`)
- Modify: `src/renderer/src/lib/reviewLibraries.ts` (delete `REVIEW_LIBRARIES`; it would equal `TAG_LIBRARIES`)
- Modify: `src/renderer/src/components/MusicReviewDetail.tsx` (use `TAG_LIBRARIES`; group note `seratoStars`)
- Modify: `src/renderer/src/components/MusicReview.tsx` (~389 and ~514 drop the `isWritable` guard so the Serato row counts `replaced`/`repointed`)
- Modify: `src/renderer/src/hooks/useMusicReview.ts` (~742 `LIBRARY_PROGRAMS` instead of `WRITABLE_PROGRAMS`)
- Modify: locales (8 files, `musicReview.detail.seratoStars`)
- Test: `src/main/libraryFileUse.test.ts`, `src/renderer/src/components/MusicReviewDetail.test.tsx`, `src/renderer/src/components/MusicReview.test.tsx`

**Interfaces:**
- Consumes: `DuplicateReplaceOutcome.serato` (Task 6).
- Produces copy: `musicReview.detail.seratoStars` es `Si la copia que se queda no está en Serato, Serato pierde sus estrellas.` en `If the copy that stays is not in Serato, Serato loses its stars.` Others to translate with the same meaning and tú forms.

- [ ] **Step 1: Tests.** `it('tells the duplicate detail which copies Serato lists and in how many crates')` (libraryFileUse). `it('warns that Serato loses the stars when Serato lists some copies of a group but not all')` with `data-testid="music-review-serato-stars-note"`, and `it('says nothing about stars when Serato lists every copy or none')`. In MusicReview: `it('shows the Serato row as replaced after the review moved its entries')`.
- [ ] **Step 2: Run** the three test files. Expected: FAIL.
- [ ] **Step 3: Implement.** The note sits next to `music-review-cues-note`, same classes.
- [ ] **Step 4: Run** them and the gate. Expected: PASS.
- [ ] **Step 5: Commit** `Show Serato in the duplicates review and warn when its stars are lost`.

### Task 8: Remove everywhere takes the track out of Serato

**Files:**
- Create: `src/main/seratoRemove.ts`
- Modify: `src/main/removalSteps.ts` (add `seratoRemovalStep`, `SERATO_REMOVAL_KEYS`, as `virtualdjRemovalStep`)
- Modify: `src/main/removeEverywhere.ts` (`RUN_ORDER = programsInOrder(['rekordbox','engine','traktor','serato','virtualdj'])`; the comment above it keeps saying why the unlisting ones run first)
- Modify: `src/main/libraryFlushes.ts` (`removalLibraryDeps` returns `Partial<Record<LibraryProgram, RemovalStep>>` with a `serato` step)
- Modify: `src/main/shellIpc.ts` (~51 type)
- Modify: `src/renderer/src/App.tsx` (~2860 invalidate every `LIBRARY_PROGRAMS` membership key, so the Serato tab drops the removed rows)
- Test: `src/main/seratoRemove.test.ts`, `src/main/removalSteps.test.ts`

**Interfaces:**
- Consumes: Task 2 writers, Task 6 copy keys, `sessions.serato` (Task 4) for its `sessionBackup` as in Task 6.
- Produces: `removeSeratoTracks(paths: string[], deps: SeratoCommitDeps): Promise<LibraryRemoveReport[]>`, one draft for all: database entry gone → `'removed'`; only crate rows gone → `'unlisted'`; nothing named it → `'none'`; commit `'cancelled'` → `{ outcome: 'skipped', reason: 'serato-running' }`; `'backup-failed'` → skipped; cut short → `{ outcome: 'failed', reason: 'unreadable' }`; write failure → failed.
- Produces: the `serato` removal step is `undefined` when `syncSerato` is off, `notReady(async () => {})` with no roots, otherwise `ready` answers false (with the `activity.seratoSyncRunning` row) only when Serato is open **and** a root's database or crate names one of the paths; a Serato that lists none of them never blocks the removal.

- [ ] **Step 1: Tests.** `it('deletes the entry and every crate row, so Serato drops the asset on launch with no orphan')`; `it('finds an entry stored decomposed')`; `it('drops crate rows of a file the database never had, or Serato would add it back')`; `it('writes nothing while Serato is open')`; `it('writes nothing past a crate cut short')`. In `removalSteps.test.ts`: `it('lets a removal through while Serato is open when Serato lists none of the files')` and `it('stops the removal when Serato is open and lists a file')`.
- [ ] **Step 2: Run** `npx vitest run src/main/seratoRemove.test.ts src/main/removalSteps.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** and wire.
- [ ] **Step 4: Run** them, `src/main/removeEverywhere.test.ts`, `src/main/shellIpc.test.ts` if present, and the gate. Expected: PASS.
- [ ] **Step 5: Commit** `Take a removed track out of Serato's database and crates`.

### Task 9: Warn before a conversion moves a file Serato holds

**Files:**
- Modify: `src/renderer/src/hooks/useSeratoLosesStars.ts`
- Create: `src/renderer/src/lib/pathMoves.ts`
- Modify: `src/renderer/src/components/Editor.tsx` (~2394)
- Modify: `src/renderer/src/components/ConvertFooter.tsx` (~786, the note shows whenever the hook says so; update the comment above it)
- Test: `src/renderer/src/hooks/useSeratoLosesStars.test.tsx`, `src/renderer/src/lib/pathMoves.test.ts`, `src/renderer/src/components/ConvertFooter.test.tsx`

**Interfaces:**
- Produces: `pathMoves(inputPath: string, outputName: string, format: OutputFormat): boolean` (`fileNamePart`, `formatExtension` from `shared/format.ts`), true when `dirname(inputPath)/fileNamePart(outputName).formatExtension(format)` differs from `inputPath` under NFC.
- Produces: `useSeratoLosesStars(paths: { replaced: string[]; moved: string[] }): boolean`. `replaced` counts with `syncSerato || addToSerato` (today's rule); `moved` counts only with `syncSerato`, the only setting that makes Serato follow a plain move (Task 10). Editor passes, for one track with `willEditInPlace && pathMoves(...)`, `moved: [item.inputPath]`; for a selection, the `inputPath` of each library track (`isLibraryTrack`) whose format differs from its own or whose pattern name differs from its current name with `autoApplyFilename` on.
- Reuses `editor.seratoLosesStars`; no new copy.

- [ ] **Step 1: Tests.** `it('warns when a conversion renames or reformats a file Serato holds, since Serato re-imports it without its stars')`; `it('stays quiet for a tags-only update in place, which keeps the path and the stars')`; `it('ignores a moved file with Sync Serato off, since Serato does not follow it')`; `pathMoves` cases for same name and format, other extension, other name, NFD input.
- [ ] **Step 2: Run** the three test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** them and the gate. Expected: PASS.
- [ ] **Step 5: Commit** `Warn that Serato loses its stars before a conversion moves a file it holds`.

### Task 10: Serato follows a plain conversion of a file it holds

**Files:**
- Modify: `src/main/libraryFlushes.ts` (`queueSeratoRun` ~894: a repoint moves Serato when `r.from !== r.to`, Serato holds `r.from`, `!r.seratoCarryFailed`, and either `r.replaced` with `syncSerato || addToSerato`, or `syncSerato`; update the comment)
- Modify: `src/main/ffmpeg.ts` (~3499 set `seratoCarryFailed` on any carry failure, not only with `replacesPath`, so a move never runs past cues left behind)
- Test: `src/main/libraryFlushes.test.ts`, `src/main/ffmpeg.test.ts`

**Interfaces:**
- Consumes: the warning of Task 9.
- Produces: a plain conversion of a Serato-held file queues a Serato move, so `librariesKeepingOriginal` (~555) finds the original free once the queue applies (`settleSeratoRepoint`) and retires it instead of keeping it for good.

- [ ] **Step 1: Tests.** Invert `'does not repoint Serato for a plain conversion, which keeps its original instead'` into `it('repoints Serato for a plain conversion with Sync Serato on, so the original can be retired like in every other program')`. Invert `'does not queue the output of a conversion whose source Serato holds…'` the same way (the output is moved onto, not added). Add `it('does not move Serato for a plain conversion with only Add to Serato on')` and `it('does not move Serato when the cues could not be carried into a plain conversion')`. In `ffmpeg.test.ts`: `it('flags a failed Serato carry on a plain conversion too')`.
- [ ] **Step 2: Run** `npx vitest run src/main/libraryFlushes.test.ts src/main/ffmpeg.test.ts`. Expected: the new and inverted tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** them, `src/main/seratoRepoint.test.ts`, `src/main/verifyRegistry.test.ts` and the gate. Expected: PASS.
- [ ] **Step 5: Report** before committing that the app stops keeping the original of a converted file Serato lists when Sync Serato is on; Serato now follows the new file and loses that track's stars. **Commit** `Make Serato follow a conversion that moves a file it holds`.

### Task 11: Tracks from Serato convert like any other library track

**Files:**
- Modify: `src/shared/trackOrigin.ts` (delete `fromReadOnlyProgram`, `readOnlyProgramsOf`, `READ_ONLY_BLOCKED`)
- Modify: `src/shared/errorKeys.ts` (delete `seratoBlocked`)
- Modify: `src/main/processTrack.ts` (~1214 drop the refusal)
- Modify: `src/renderer/src/lib/batch.ts` (drop the read-only gate, `LEFT_OUT_KEY`, the `Record<ReadOnlyProgram, number>` part of `ConvertGate`, and its note)
- Modify: `src/renderer/src/hooks/useTrackProcessing.ts` (~347)
- Modify: `src/renderer/src/lib/listReviewSource.ts`, `src/renderer/src/lib/reviewSource.ts`, `src/renderer/src/hooks/useMusicReview.ts`, `src/renderer/src/components/MusicReview.tsx` (delete `leftOut`, `LEFT_OUT_KEY`, `ALL_LEFT_OUT_KEY`, `emptyListKey`; Serato rows enter the list review)
- Modify: locales (8 files, delete `errors.seratoBlocked`, `header.leftOutSerato_*`, `listReview.emptySerato`, `listReview.emptyReadOnly`, `listReview.seratoLeftOut_*`)
- Test: `src/main/processTrack.test.ts`, `src/renderer/src/lib/batch.test.ts`, `src/renderer/src/lib/listReviewSource.test.ts`, `src/renderer/src/hooks/useTrackProcessing.test.tsx` (whichever exist; find them with `grep -rln "seratoBlocked\|leftOutSerato\|seratoLeftOut\|fromReadOnlyProgram" src`)

**Interfaces:**
- Consumes: Tasks 6, 8, 9, 10 (Serato merges, removes, warns and follows).
- `READ_ONLY_PROGRAMS` and `ReadOnlyProgram` stay, still used by `librariesKeepingOriginal`.

- [ ] **Step 1: Tests.** Replace the refusal tests with `it('converts a track loaded from Serato, since Serato follows the new file and the cues ride in it')` (processTrack: a job with `programs: ['serato']` reaches the conversion), `it('counts Serato rows as ready to convert')` (batch), `it('reviews the Serato rows of a list')` (listReviewSource).
- [ ] **Step 2: Run** those files. Expected: FAIL.
- [ ] **Step 3: Implement** the deletions. `usedKeys.test.ts` flags any key left behind.
- [ ] **Step 4: Run** them, `src/renderer/src/i18n`, and the gate. Expected: PASS.
- [ ] **Step 5: Report** before committing that the app stops leaving Serato tracks out of Convert, the editor and the list review. **Commit** `Convert and review tracks loaded from Serato like any library track`.

### Task 12: Whole gate, real Serato test, review and merge

- [ ] **Step 1: Gate.** `npm run lint` (desktop and `apps/web`), `npx tsc --build` of the three configs, `lockf -t 600 /tmp/surco-heavy.lock npx vitest run`, exit code 0.
- [ ] **Step 2: Real test** only on `~/Music/Serato Pruebas` (the Pray files), never another track of Vicent's library. Launch Serato with `open -g -j -a "Serato DJ Pro"` (it must never activate) and the packaged or dev Surco the same way. With Serato closed: (a) convert a Pray track loaded from the Serato tab to FLAC, see the stars note, open Serato and see the track on the FLAC in its crates with no orphan; (b) duplicates review on two Pray copies Serato both holds, keep one, see the other gone from Serato and in the Trash, stars of the kept one intact; (c) remove everywhere a Pray copy, see it gone from Serato with no orphan; (d) restore a Serato copy in Copias. Repeat (b) with Serato open and see the file stay with "Skipped, Serato was open". Look at a 3× crop of each screen touched.
- [ ] **Step 3:** `/code-review` on the branch; fix what it finds in its own commits.
- [ ] **Step 4:** merge to local `main` without push, then rerun the full suite on `main` with `lockf`.

## Decision on `write: false`

Keep `PROGRAM_CAN.serato.write = false` and key the Serato-aware flows by `LibraryProgram`. Flipping it to `true` would put Serato into about 25 consumers of `WritableProgram`: the quit prompts (`QUIT_REASONS`, `QUIT_TEXT`, `QUIT_PROMPT_SHARING` in `djProcesses.ts`, which Serato has no flow or text for), the conversion flushers (`FLUSH_ORDER`, `ConversionFlusher`, while Serato has its own `queueSeratoRun`), the results matrix (`MATRIX_PROGRAMS` is `writableInOrder`, so it would refuse to compile until the matrix and harness learn Serato), `PLACE_PROGRAMS` (Serato is already verified on its own path), `SYNC_BLOCKED_KEY`, `REPORTS_SYNC_ISSUES`, damage scan and repair, `RUNNING` in the harness, notifications and `librariesKeepingOriginal`, whose Serato branch would silently move to the writable loop. That diff is several times this plan and changes flows the spec does not ask about. The flag then means only "Surco can ask it to quit and write while the DJ waits", which Task 6 writes down next to it.
