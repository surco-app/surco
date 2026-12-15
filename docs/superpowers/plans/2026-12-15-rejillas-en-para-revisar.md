# Rejillas ajustadas en «Para revisar» Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every grid the batch saves or sets aside leaves an entry in «Para revisar» with what was measured, reviewable and undoable one by one or all at once, with an Undo that never writes over the DJ's later work.

**Architecture:** Grid reviews live in their own small store in the main process (`grid-reviews.json`), keyed by content id, beside the path-keyed store of conversions, which is not touched. The renderer merges both into the existing To review list. One function puts grids back (`putGridsBack`) for the batch, the list and single Auto, and it only acts on a track that still reads as Surco left it.

**Tech Stack:** Electron main + preload IPC, React 19, TanStack Query, Vitest (jsdom), Tailwind v4, i18next (8 locales).

**Spec:** `docs/superpowers/specs/2026-12-15-rejillas-en-para-revisar-design.md`. One deviation, decided while planning: the spec adds a third class to `shared/toReview.ts` and `replacedStore`; this plan uses a separate store keyed by content id, because `replacedStore` assumes one entry per path in `add`, `review`, `restore` and `movePath`, and a grid review belongs to a track in a program, not to a file. Second deviation: spec rule 2 says a queued operation that is not Surco's gets the way back queued on top; that would write over the DJ's queued cues, against rule 1, so such a track is skipped and counted.

## Global Constraints

- All paths below are relative to `apps/desktop/`. Run tests from there with `node ../../node_modules/vitest/vitest.mjs run <file>`. Type check with `npx tsc -p tsconfig.web.json --noEmit` and `npx tsc -p tsconfig.node.json --noEmit` (bare `tsc` checks nothing).
- TDD: see each new test fail before the code exists. After green, break the implementation once on purpose and see the new test fail (mutation check), then restore.
- Comments only say why. No comment that repeats the code.
- UI text: 8 locales (`src/renderer/src/i18n/locales/{es,ca,en,de,fr,it,pt-BR,ja}.json`), informal address, no em dash, no explanatory colon. Keep text to the minimum; states are a dot or icon with colour.
- Flat UI: one boxed button per view; secondary actions are a word in accent (`ACTION` class in `GridBatchBlock.tsx`). Icons 12 px (`h-3 w-3`) beside 11/12 px text. Nothing changes size while loading.
- Selectors in tests: `data-testid` only.
- Never bump a cache namespace. Never touch `~/Library/Pioneer`, the real `master.db`, or anything under the home directory that is not a temp fixture.
- Never run the whole suite, a build or the app without `caffeinate -dims lockf /tmp/surco-heavy.lock <command>`; a task runs only its own test files unless it says otherwise.
- Commits: title only, no body, no trailers, `git add` of exact paths (never `-a`). Uncommitted edits already in `src/renderer/src/lib/cueSession.ts` (`GridBefore.left`, `keptDrafts().onQueue`, `pendingGridAdjusts`, `onCueSessionReset`) belong to Task 2.
- Unused code a task leaves behind is deleted in that task.
- An existing assertion that is inverted or deleted is listed in the task report with what the app stops doing.

## Review Focus

1. A track in the batch that the DJ edits (saved or unsaved) before pressing Undo: its cues and grid stay exactly as the DJ left them. (Task 2)
2. rekordbox open, so the batch's save waits in the queue merged with an earlier save of the DJ's cues: Undo leaves that queued operation alone. (Task 2)
3. Store file corrupt or unreadable: no entry is lost by a write built on a failed read, and the app does not crash. (Task 4)
4. «Para revisar» hidden in Settings: entries are still stored and the block offers no link to a list that is not there. (Task 8)
5. A track with an entry whose grid was changed outside Surco: opening it retires the entry and never offers a way back that would write a stale grid. (Task 7)

---

### Task 1: Why «Fuera de los golpes» came back after a batch (DONE, cause found)

Reproduced 15/12 on a copy of `master.db` with track 209918178. The batch fitted the grid (52.7 ms off to 1.0 ms), called `cues.save`, got no error and said «1 ajustada y guardada». rekordbox refused the write: the track has more than 8 hot cues, which the writer answers with the queue notice `cues-too-many` (`src/main/rekordboxPlaylistWrite.ts:410`). `cues:save` only enqueues and applies quietly, so a refusal is never a failed save. The draft was forgotten, the list went back to the grid on disk, and the row came back. The list and the batch never disagreed: the batch claimed a save that did not happen.

Fix, in Task 5 (batch) and Task 2 (single Auto): **a grid counts as saved only after the track reads as `left`, or its save is waiting in the queue.** A track whose save was refused becomes an aside with reason `{ kind: 'unsaved' }`.

### Task 2: One way back that never writes over the DJ

**Files:**
- Create: `src/shared/gridReview.ts`, `src/renderer/src/lib/putGridsBack.ts`, `src/renderer/src/lib/putGridsBack.test.ts`
- Modify: `src/renderer/src/lib/autoSavedGrid.ts`, `src/renderer/src/lib/cueSession.ts`, `src/renderer/src/lib/cueGridBatch.ts` (~113, ~172), `src/renderer/src/lib/saveCueDrafts.ts`, `src/renderer/src/components/CuesSection.tsx` (~1740 `send`, ~1898, ~1910), `src/renderer/src/components/GridBatchBlock.tsx`
- Test: `src/renderer/src/lib/cueGridBatch.test.ts`, `src/renderer/src/components/CuesSection.gridFit.test.tsx`

**Interfaces:**
- Produces, in `src/shared/gridReview.ts`:
```ts
export interface GridWas { grid: EditableGrid; cues: { ms: number; kind: number; color: number | null }[]; flowId: string }
export interface GridLeft { grid: EditableGrid; cues: { ms: number; kind: number }[] }
export function readsAsLeft(read: { grid: Beat[]; cues: { ms: number; kind: number }[] }, left: GridLeft): boolean
```
`readsAsLeft`: `sameGrid(editableGridOf(read.grid), left.grid)` and the same number of cues, each matching one of `left.cues` by kind within 1 ms.
- `GridBefore` in `cueSession.ts` becomes `{ contentId; path; label } & GridWas & { left: GridLeft }` (same field names as today plus `left`).
- Produces, in `src/renderer/src/lib/putGridsBack.ts`:
```ts
export interface PutBack { back: string[]; skipped: string[]; failed: boolean }
export async function putGridsBack(client: QueryClient, settings: TwinSettings, savable: (contentId: string) => boolean, items: GridBefore[]): Promise<PutBack>
```
- `saveCueDrafts(client, settings, pick, savable, opts?: { answered?: boolean })`, default `true`.
- `undoAutoSavedGrid(...)` and `undoAdjustedGrids(...)` return `PutBack`.

Rules `putGridsBack` implements, one test each in `putGridsBack.test.ts` (mock `window.api.cues` as `cueGridBatch.test.ts` does):
- [ ] A track with a kept draft (`keptDrafts()`) is `skipped` and its draft is untouched.
- [ ] A track that does not read as `left` (a cue added, a cue moved 20 ms, another grid) is `skipped`; nothing is saved for it.
- [ ] A queued save whose `grid` and `wanted` match `left` is dropped with `cues.undo` and counts as `back`; one that does not match is `skipped` and `cues.undo` is not called.
- [ ] A track that reads as `left` gets `was` saved (grid and cues at their old ms, ids of today) and is in `back`.
- [ ] When the save fails, `failed` is true, `back` is empty and `keptDrafts()` holds none of the drafts it made.
- [ ] The save it makes passes `answered: false`, so `autoMarkAnswered(contentId)` stays false.

Then:
- [ ] Fill `left` where `GridBefore` is built: `cueGridBatch.ts` (from `result.draft`) and `CuesSection.tsx` `autoFit` (from the draft sent).
- [ ] `autoSavedGrid.ts`: delete `saveGridsBack` and `cuesBack` (moved into `putGridsBack.ts`); `undoAutoSavedGrid` forgets `kept` only when `back` holds the track; register `onCueSessionReset(() => forgetAutoSavedGrid())`. Tests in `CuesSection.gridFit.test.tsx`: a failed undo leaves the undo button enabled and no unsaved mark; a collection change (`resetCueSession()`) disables it.
- [ ] `autoFit` checks its own save the same way (read again, `readsAsLeft` or queued): when the program did not take it, no undo is kept and the existing save-failed notice shows. Test in `CuesSection.gridFit.test.tsx`: save resolves, the read is unchanged, `cues-save-failed` (the existing testid, check its name) is shown and undo stays disabled.
- [ ] `autoFit`'s own save passes `answered: false` through `send` (new last parameter, default `true`). Test: after Auto saves by itself, `autoMarkAnswered` is false.
- [ ] `saveAdjustedGrids` passes `answered: false`.
- [ ] `undoAdjustedGrids`: forgets only the adjusts in `back`, always undoes the pending ones, returns `PutBack`. `GridBatchBlock` shows `editor.cues.gridBatch.notBack` with the count of `skipped` (new key, 8 locales, es «{{count}} no se pudo devolver porque la cambiaste después» / plural) when `skipped.length > 0`, and the existing save-failed line when `failed`. Tests in `cueGridBatch.test.ts` and `GridBatchBlock.test.tsx`.
- [ ] `adjustGrids`: a target whose adjust is `adjusted` with `saved` is not passed to `adjustOne`. Test: a second run keeps `was` and `saved`.
- [ ] `GridBatchBlock`: `pending` counts `pendingGridAdjusts(ids).length`. Test: a pending adjust whose draft was saved elsewhere (`forgetDraft`) no longer shows the pending line.
- [ ] Run the six test files above plus `src/renderer/src/lib/saveCueDrafts.test.ts` if it exists, both tsc configs. Commit in two: `Put grids back only where the track still reads as Surco left it`, `Keep the undo, the suggestions and the pending count honest after a grid Surco saved`.

### Task 3: The batch's run outlives its block

**Files:** Modify `src/renderer/src/lib/cueGridBatch.ts`, `src/renderer/src/components/GridBatchBlock.tsx`; Test `src/renderer/src/components/GridBatchBlock.test.tsx`, `src/renderer/src/lib/cueGridBatch.test.ts`

**Interfaces — Produces:**
```ts
export interface GridBatchRun { index: number; total: number; label: string }
export function useGridBatchRun(): GridBatchRun | null          // useSyncExternalStore
export function runGridBatch(client, targets, settings): Promise<{ saved: boolean | null }>  // adjustGrids + saveAdjustedGrids; a call while one runs returns the running promise
```
- [ ] Test: unmounting and remounting `GridBatchBlock` mid-run still shows `grid-batch-progress` and a disabled `grid-batch-adjust`.
- [ ] Test: two `runGridBatch` calls in a row call `window.api.cues.save` once.
- [ ] Move `busy`/`at` out of `useState` into the module; the block reads `useGridBatchRun()`.
- [ ] Commit: `Keep the grid batch running when its block is mounted again`.

### Task 4: The grid review store (main)

**Files:**
- Create: `src/main/gridReviewStore.ts`, `src/main/gridReviewStore.test.ts`, `src/main/gridReviewIpc.ts`, `src/main/gridReviewIpc.test.ts`
- Modify: `src/shared/gridReview.ts`, `src/main/index.ts` (register beside `registerReplacedIpc`), `src/preload/index.ts`, `src/renderer/src/test/api.ts`, `src/renderer/src/lib/gridAdjust.ts` (import the reason types from shared)

**Interfaces — Produces**, in `src/shared/gridReview.ts`:
```ts
export type GridReview =
  | { kind: 'tempo'; heardBpm: number; programBpm: number }
  | { kind: 'cueJump'; ms: number }
  | { kind: 'noBetter'; beforeMs: number; afterMs: number }
export type GridAside = GridReview | { kind: 'gate'; key: string } | { kind: 'unsaved' }
export interface GridReviewEntry {
  contentId: string; path: string; label: string; at: number
  state:
    | { kind: 'adjusted'; beforeMs: number; afterMs: number; zones: number; was: GridWas; left: GridLeft }
    | { kind: 'aside'; reason: GridAside }
}
export interface GridReviews { entries: GridReviewEntry[]; accepted: Record<string, string> }  // contentId -> gridFingerprint
```
`window.api.gridReviews`: `list(): Promise<GridReviews>`, `add(entries: GridReviewEntry[]): Promise<void>` (replaces an entry of the same contentId), `remove(contentIds: string[]): Promise<void>`, `accept(contentId: string, gridFingerprint: string): Promise<void>` (removes the entry and records the fingerprint), `onChanged(cb): () => void`. Channels `gridReviews:list|add|remove|accept`, event `gridReviews:changed` sent to every window after a change.

- [ ] `gridReviewStore.ts`: `createGridReviewStore(file)` with the same read/mutate/atomic-save shape as `replacedStore.ts` (unreadable read refuses the change; corrupt file is moved to `<file>.corrupt-<ms>`). File `grid-reviews.json` in `app.getPath('userData')`. Tests: add then list; add of the same contentId replaces; remove; accept records and removes; an invalid entry in the file is dropped on read; unreadable file refuses a change and keeps the file; corrupt file is moved aside.
- [ ] `gridReviewIpc.ts`: validates every argument (`isGridReviewEntry` exported from shared, strings non-empty) and ignores bad input. Tests per channel, including a malformed entry.
- [ ] Preload and `test/api.ts` default (`list` resolves `{ entries: [], accepted: {} }`).
- [ ] Both tsc configs. Commit: `Keep the grids Surco adjusted or set aside in a store of their own`.

### Task 5: The batch writes its entries

**Files:** Modify `src/renderer/src/lib/gridAdjust.ts`, `src/renderer/src/lib/cueGridBatch.ts`, `src/renderer/src/lib/cueSession.ts`; Create `src/renderer/src/hooks/useGridReviews.ts`; Test `src/renderer/src/lib/gridAdjust.test.ts`, `src/renderer/src/lib/cueGridBatch.test.ts`

**Interfaces:**
- Consumes: Task 4 API, Task 2 `GridBefore`, `readsAsLeft`.
- Produces: `GridAdjustResult` `adjusted` gains `beforeMs: number; afterMs: number`; `GridAdjust` `adjusted` in `cueSession.ts` gains `measured?: { beforeMs; afterMs; zones }`. `useGridReviews(): GridReviews` (query key `['grid-reviews']`, `staleTime: Infinity`, invalidated on `onChanged`, as `useReplacedTracks`), `gridReviewsQuery`.
- [ ] `judgeFitted` returns `worstMsOf(before)` and `worstMsOf(after)` rounded to whole ms on `adjusted`. Test with a 38 → 3 case.
- [ ] `zones` = `grid.zones?.length ?? 1` of the saved `EditableGrid` (check the field's real name in `shared/gridEdit.ts`).
- [ ] `saveAdjustedGrids`: after a save that went through, `gridReviews.add` one `adjusted` entry per written track. Test: three tracks, two written, two entries with their figures; a failed save adds none.
- [ ] Before an entry is written, each written track is read again (`trackCuesQuery`, `staleTime: 0`, and `queuedCuesQuery`): it is saved only if it `readsAsLeft` or a queued save matching `left` waits. Otherwise its adjust becomes `{ kind: 'review', reason: { kind: 'unsaved' } }`, it gets an `aside` entry and no `adjusted` one. Text for the reason, 8 locales, es «{{program}} no guardó el cambio». Test: `cues.save` resolves but the read still returns the old grid, so no track is reported saved.
- [ ] `runGridBatch`: at the end, `gridReviews.add` one `aside` entry per target whose adjust is `review`. Test.
- [ ] `adjustGrids`: a target with an `adjusted` entry that `readsAsLeft` is skipped (no `adjustOne`); one that no longer reads so has its entry removed and is adjusted as new. A target whose `accepted[contentId] === read.gridFingerprint` is skipped and gets `{ kind: 'fine' }`. Tests for the three.
- [ ] `undoAdjustedGrids(client, contentIds, settings)`: items come from the `adjusted` entries of those ids (not from session adjusts), so it works after a restart; `gridReviews.remove(back)`. Asides of those ids are removed too. Test: entries only, no session adjust, undo puts the grid back.
- [ ] Commit: `Leave an entry in To review for every grid the batch saved or set aside`.

### Task 6: Grid entries in the To review list

**Files:** Modify `src/renderer/src/lib/toReview.ts`, `src/renderer/src/hooks/useSourceBrowser.ts`, `src/renderer/src/App.tsx` (~4841 `replacedShifts`), `src/renderer/src/components/TrackList.tsx` (~172, ~2316), `src/renderer/src/components/ReplacedPill.tsx`; Create `src/renderer/src/components/GridReviewPill.tsx` + test; Test `src/renderer/src/lib/toReview.test.ts`, `src/renderer/src/hooks/useSourceBrowser.test.ts`, `src/renderer/src/components/TrackList.test.tsx`

**Interfaces — Produces:**
```ts
export function toReviewEntriesFor(all, replaced, program, grids?: readonly GridReviewEntry[]): SourcePlaylistEntry[]
export function GridReviewPill({ state }: { state: GridReviewEntry['state'] }): JSX.Element   // data-testid="grid-review-pill", data-state="adjusted|aside"
```
- [ ] `toReviewEntriesFor`: grid entries of `program` (by `programOf(contentId)`) are matched to rows by path through the existing index. Order: asides, then adjusted by `beforeMs - afterMs` descending, then today's order. A row that is in both stores appears once. Tests for order, dedupe and another program's entries left out.
- [ ] Pill: adjusted is the green shape of `ReplacedPill` with `«38 → 3 ms»` (figures untranslated, `tabular-nums`); aside is amber with the measured `beforeMs` + ` ms` for `noBetter`, the jump for `cueJump`, and the locale word for tempo (`editor.cues.gridReview.tempo`, es «tempo») otherwise.
- [ ] `TrackList` takes `gridReviews?: ReadonlyMap<string, GridReviewEntry['state']>` beside `replacedShifts` and shows both marks when a row has both. `App.tsx` builds it only in the To review playlist.
- [ ] `keepOpenRows` keeps working unchanged (a reviewed grid row stays until another is chosen): test with a grid row.
- [ ] Commit: `List the grids Surco adjusted or set aside in To review`.

### Task 7: The open track: notice, way back, reviewed, accepted

**Files:** Create `src/renderer/src/components/GridReviewNotice.tsx` + test, `src/renderer/src/lib/gridReviewActions.ts` + test; Modify `src/renderer/src/components/CuesSection.tsx` (where `ReplacedNotice`/`ReplacedPill` render, ~2704 and ~3445, and `send` ~1772), `src/renderer/src/hooks/useGridChecks.ts`, `src/renderer/src/App.tsx` (badGrid filter ~3404)

**Interfaces — Produces**, in `gridReviewActions.ts`:
```ts
export async function reviewGrid(client, entry: GridReviewEntry, gridFingerprint: string): Promise<void>   // aside -> accept; adjusted -> remove
export async function putGridBack(client, settings, savable, entries: GridReviewEntry[]): Promise<PutBack>  // putGridsBack + remove(back)
export function acceptedGrid(reviews: GridReviews, contentId: string, gridFingerprint: string): boolean
```
- [ ] Notice (`data-testid="grid-review-notice"`), folded and maximized editor, shaped like `ReplacedNotice`: pill, one line (`adjusted`: «Surco ajustó esta rejilla» + date + « · N tramos» when `zones > 1`; `aside`: the reason, reusing the `gridBatch.tempo|cueJump|noBetter` strings), then accent words `grid-review-back` («Volver a la anterior», adjusted only) and `grid-review-done` («Revisada»). Keys under `editor.cues.gridReview`, 8 locales.
- [ ] On open, an `adjusted` entry whose track does not `readsAsLeft` (with no kept draft and nothing queued) is removed and no notice shows. Test.
- [ ] `grid-review-back` calls `putGridBack`; skipped shows the `notBack` line; while saving both words are disabled.
- [ ] A save from the editor removes the track's grid entry (next to `savedReviews` in `send`), and the existing Reviewed of a conversion removes it too. Test both.
- [ ] Accepted: the measured check stays as it is. The three consumers gate with `acceptedGrid(...)`: the block's `rowOf` (counts as `on`), `adjustGrids` (Task 5) and the badGrid filter. `useGridChecks` exposes the `gridFingerprint` it read per track (`gridFingerprintOf(contentId): string | undefined`) so the filter needs no extra read. Tests: an accepted grid is not in the filter; changing `gridFingerprint` brings it back.
- [ ] Commit in two: `Say what Surco did to a grid on the track it did it to, with the way back`, `Stop flagging a grid the DJ accepted as it is`.

### Task 8: The block after a batch, and several tracks in To review

**Files:** Modify `src/renderer/src/components/GridBatchBlock.tsx` + test, `src/renderer/src/components/CuesBatchSection.tsx`, `src/renderer/src/App.tsx`, `src/renderer/src/components/Editor.tsx`, locales

**Interfaces:** `GridBatchBlock` props become `{ targets; checkOf; onShowInList; onShowReview?: () => void; inReview: boolean }`. `onOpen` goes.
- [ ] Rows, each track in exactly one, in this order: `grid-batch-adjusted` (check icon, «Ajustadas y guardadas», tracks with an `adjusted` entry), `grid-batch-aside` (warn dot, «Sin tocar, para revisar a mano», `aside` entry), `grid-batch-pending` (accent dot, «Ajustadas sin guardar», `pendingGridAdjusts`, with accent word `grid-batch-save` «Guardar» that saves them), `grid-batch-show` («Fuera de los golpes»: off, no entry, not accepted), `grid-batch-on` («Ya iban con los golpes» when any entry exists in the selection, else today's «Con los golpes»), `grid-batch-unmeasurable`. A row with 0 is not rendered. Test: rows add up to the selection for a mixed case of six tracks.
- [ ] `grid-batch-adjusted` and `grid-batch-aside` are buttons with a chevron when `onShowReview` is given; the line `grid-batch-in-review` («Las {{count}} están en Para revisar» + accent word «Verlas») too. `App.tsx` passes `onShowReview` only when `toReviewShown` is on and the program has the list; it selects `TO_REVIEW_ID`. Test both settings.
- [ ] `grid-batch-undo` («Deshacer el ajuste») shows when the selection has any `adjusted` entry or pending adjust.
- [ ] Delete the review sub-list, `onOpen`, and, if nothing else uses them (grep first), `openedFrom`/`backToSelection` in `App.tsx`/`Editor.tsx` with their tests and the `editor.backToSelection` key. List the deleted tests in the report.
- [ ] `inReview` (the selection is in the To review playlist): the primary button is not rendered and two accent words show instead, `grid-batch-back` («Volver a la anterior», acts on the `adjusted` entries selected) and `grid-batch-done` («Revisadas», `reviewGrid` on every entry selected). Test.
- [ ] When `src/renderer/src/components/batchRows.ts` exists in the branch (it comes from another branch through main), import `ROW`, `LINED`, `ACTION` from it and delete the local constants; otherwise leave them.
- [ ] Commit in two: `Count in the grid block what the batch saved, set aside and left pending`, `Review or put back several grids at once from To review`.

### Task 9: Whole-branch gate (controller)

- [ ] `caffeinate -dims lockf /tmp/surco-heavy.lock` full suite, `npm run lint`, `npx tsc --build`, the three tsconfigs, web lint and web build. All exit 0.
- [ ] Compiled app on a copy of `master.db` (quiet launch, dark, 2×): run a batch of five, check the store file, the rows, the list with its pills, open one, way back, reviewed, accept an aside, restart the app and undo the batch. Look at 3× crops of the block, a list row and the notice in es and de.
- [ ] `/code-review` of the branch against main; fix what it finds; merge to local main, no push.
