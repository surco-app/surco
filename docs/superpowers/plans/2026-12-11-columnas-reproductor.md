# Columnas configurables del reproductor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The player's track list shows the columns the DJ picks from a right-click menu on the column names, and a double-click on a name fits that column to its content.

**Architecture:** One pure module (`lib/playerColumns.ts`) owns the column ids, their groups, defaults, widths and the CSS grid template built from the shown set. Settings persist the shown ids and the fitted widths. The header, the rows, the skeleton and the review overlay all take the grid template from that module through an inline `gridTemplateColumns` style instead of the fixed `COLUMN_GRID` class.

**Tech Stack:** Electron + React 19 + TS + Tailwind v4 + TanStack Query + Vitest + Biome. All paths below are under `apps/desktop/src/`.

**Spec:** `docs/superpowers/specs/2026-12-11-columnas-reproductor-design.md`. Sketch: https://claude.ai/artifact/FYY6Uj8W16CGsstpLP1UsC

## Global Constraints

- Flat style of the ongoing «plano» work: the menu is a floating panel (rounded-lg, shadow, no border), rows with no boxes. Tokyo Night tokens only, type scale and `disabled:opacity-40` as `designScale.test.ts` enforces.
- Default shown set = today's columns, so a user who never opens the menu sees no change: order, cover, title, artist, genre, time, bpm, key, type, fit (+ the unnamed deck cell after fit, which always stays).
- Title and Artwork cannot be hidden: listed checked and `aria-disabled`, opacity-40.
- Menu groups, in this order, a hairline between groups: [preview, cover] [title, artist, album, genre, label, remixer, mixName, year] [time, bpm, key, rating, comment] [fileType, bitrate, sampleRate] [dateAdded, fit]; then a hairline and «Restore Default Columns».
- Order of the cells in the row is the menu order above, except `order` (#) is always first and the cover sits where it does today (after #). Preview goes right after the cover.
- When room runs short (variant B, no horizontal scroll): number columns keep fixed widths; text columns are `minmax(0, Nfr)` except Title `minmax(8rem, 3fr)` and Artist `minmax(5rem, 2fr)`, so every other text column gives way before Artist, and Artist before Title.
- Every user-visible string in all 8 locales (ca de en es fr it ja pt-BR), tuteo, no em dash and no explanatory colon in copy.
- Nothing blocks the list: file properties only load for mounted (visible) rows and only while one of fileType/bitrate/sampleRate is shown. No cache namespace bump, no forced reanalysis.
- Comments only for the why (project CLAUDE.md). Tests never touch real home paths. Heavy runs (whole suite, builds, app) under `lockf /tmp/surco-heavy.lock`. Commit with `git add <exact paths>`, never `-a`.

## Review Focus

- A saved setting holding an id this build doesn't know (an older or newer Surco) must be dropped, not crash or draw an empty cell: test in Task 1 (`shownColumns`).
- A saved setting missing title or cover (hand-edited file) still shows both: test in Task 1.
- Double-click on a name the list can't sort by (Label, Comments…) fits the column and never sorts: test in Task 5.
- Fitting a column with a huge comment must not eat the list: width capped at `FIT_MAX_PX`: test in Task 1 (`fitWidth`).
- Right-click on «#» keeps opening the renumber menu, not the columns menu (renumber is its own feature): test in Task 4.

---

### Task 1: Column model

**Files:**
- Create: `renderer/src/lib/playerColumns.ts`
- Test: `renderer/src/lib/playerColumns.test.ts`

**Interfaces:**
- Produces:
  - `type PlayerColumnId = 'order' | 'cover' | 'preview' | 'title' | 'artist' | 'album' | 'genre' | 'label' | 'remixer' | 'mixName' | 'year' | 'time' | 'bpm' | 'key' | 'rating' | 'comment' | 'fileType' | 'bitrate' | 'sampleRate' | 'dateAdded' | 'type' | 'fit' | 'deck'`
  - `const MENU_GROUPS: PlayerColumnId[][]` (the five groups of Global Constraints)
  - `const LOCKED: ReadonlySet<PlayerColumnId>` = title, cover
  - `const DEFAULT_COLUMNS: PlayerColumnId[]` = order, cover, title, artist, genre, time, bpm, key, type, fit, deck
  - `function shownColumns(saved: readonly string[] | undefined): PlayerColumnId[]`: drops unknown ids, adds locked and always-on ids (order, type, deck follow fit/key as today: `type` is shown with `key`, `deck` always), returns them in row order. `undefined` → `DEFAULT_COLUMNS`.
  - `function toggleColumn(shown: readonly PlayerColumnId[], id: PlayerColumnId): PlayerColumnId[]` (locked ids unchanged)
  - `function gridTemplate(shown: readonly PlayerColumnId[], widths: Partial<Record<PlayerColumnId, number>>): string`
  - `const SORT_OF: Partial<Record<PlayerColumnId, TrackSort>>`: order→import, title→name, artist, album, genre, year, time→duration, bpm, key, rating, fileType→format, dateAdded, fit. No entry = not sortable.
  - `const FIT_MAX_PX = 480`, `function fitWidth(texts: readonly string[], measure: (s: string) => number, label: number): number`: max of label and texts + 8 px of breathing room, capped at FIT_MAX_PX.

- [ ] **Step 1: Write the failing tests**

```ts
it("draws today's player list for a user who never picked columns", () => {
  expect(gridTemplate(shownColumns(undefined), {})).toBe(
    '2rem 1.75rem minmax(8rem,3fr) minmax(5rem,2fr) minmax(0,1.25fr) 3.5rem 4.75rem 4.5rem 1.5rem 7rem 3rem',
  )
})
it('drops ids it does not know and keeps title and cover a hand-edited file left out', () => {
  expect(shownColumns(['artist', 'tempoWobble', 'year'])).toEqual(['order', 'cover', 'title', 'artist', 'year', 'deck'])
})
it('never hides title or cover', () => {
  expect(toggleColumn(DEFAULT_COLUMNS, 'title')).toEqual(DEFAULT_COLUMNS)
})
it('gives a fitted text column its width, still free to give way', () => {
  expect(gridTemplate(['order', 'cover', 'title', 'comment', 'deck'], { comment: 210 })).toContain('minmax(0,210px)')
})
it('caps a fitted column so one long comment cannot take the list', () => {
  expect(fitWidth(['x'.repeat(400)], (s) => s.length * 7, 40)).toBe(FIT_MAX_PX)
})
```

The first test pins the default template to today's `COLUMN_GRID` (`ListRow.tsx:27`) value by value: if they differ, `COLUMN_GRID` is the truth. Add a test that `shownColumns` returns ids in row order whatever order `saved` had.

- [ ] **Step 2: Run and see them fail**

Run: `cd apps/desktop && npx vitest run src/renderer/src/lib/playerColumns.test.ts` (from apps/desktop, never filter from the repo root). Expected: FAIL, module not found.

- [ ] **Step 3: Implement `playerColumns.ts`** with the interfaces above. Fixed widths for the new columns: preview 8rem, year 3rem, rating 4.5rem, fileType 3rem, bitrate 3.5rem, sampleRate 3rem, dateAdded 5.5rem; text columns album 1.5fr, label 1fr, remixer 1fr, mixName 1fr, comment 1.5fr, all with a 0 floor. Task 6 checks these in the 8 locales.

- [ ] **Step 4: Run and see them pass**, then mutate: change the title floor to 0, see the default-template test fail, put it back.

- [ ] **Step 5: Commit** `git add` both files, `git commit -m "Model the player's columns, their groups and their grid"`

### Task 2: Settings keep the choice

**Files:**
- Modify: `shared/types.ts` (Settings, near `showListWaves` at :393), `main/settings.ts` (defaults at :182)
- Test: `main/settings.test.ts`

**Interfaces:**
- Produces: `Settings.playerColumns?: string[]` (undefined = defaults), `Settings.playerColumnWidths: Record<string, number>` (default `{}`), both saved with `saveSettings` and synced like `showListWaves`.

- [ ] **Step 1:** Failing test in `settings.test.ts`: saving `{ playerColumns: ['title', 'year'], playerColumnWidths: { comment: 200 } }` reads back equal after a fresh `getSettings()`; a settings file without the keys gives `playerColumns` undefined and widths `{}`. Use the temp settings dir the file already uses.
- [ ] **Step 2:** Run `npx vitest run src/main/settings.test.ts`, see it fail.
- [ ] **Step 3:** Add the keys. Not in `MENU_SETTINGS` (the app menu does not show them).
- [ ] **Step 4:** Run, pass. Run the three tsc configs (`npx tsc --noEmit -p tsconfig.web.json`, `.node.json`, `.scenarios.json`).
- [ ] **Step 5:** Commit `"Keep the player's columns and fitted widths in the settings"`

### Task 3: Rows draw the shown columns

**Files:**
- Modify: `renderer/src/components/ListRow.tsx:22-29` (COLUMN_GRID/COLUMN_ROW become the base classes without the template), `renderer/src/components/TrackList.tsx` (cells at ~1358-1420, review overlay ~1571, props), `renderer/src/components/TrackListSkeleton.tsx:70`, `renderer/src/App.tsx` (pass the shown columns and widths from settings where `columns` is passed to TrackList)
- Test: `renderer/src/components/TrackList.test.tsx` (or the file that already covers `row-col-*`)

**Interfaces:**
- Consumes: Task 1 `shownColumns`, `gridTemplate`; Task 2 settings keys.
- Produces: TrackList prop `playerColumns: { shown: PlayerColumnId[]; widths: Partial<Record<PlayerColumnId, number>> }` (only read when `columns`); cells with `data-testid="row-col-<id>"` for every id (`row-col-preview`, `row-col-album`, `row-col-label`, `row-col-remixer`, `row-col-mixName`, `row-col-year`, `row-col-rating`, `row-col-comment`, `row-col-fileType`, `row-col-bitrate`, `row-col-sampleRate`, `row-col-dateAdded`). TrackList also needs `addedOf` (from `playlistScope.addedOf`, `lib/playlistView.ts:41`) for Date Added.

- [ ] **Step 1: Failing tests**
  - With `shown` = defaults, the row's cells are exactly today's testids in today's order (guards against regressions for everyone who never opens the menu).
  - With year, label, comment and rating on, a track with `meta.year '1996'`, `publisher 'Max Music'`, `comment 'Cierre'`, `rating '3'` shows those in `row-col-year`, `row-col-label`, `row-col-comment`, and `row-col-rating` has `aria-label` naming 3 stars (rating drawn as stars, as the editor draws it).
  - With `dateAdded` on and `addedOf` holding the track, the cell shows the date in the app language's short date; without an entry the cell is empty.
  - With `bitrate` on, `window.api.properties` is called for the row's path and the cell shows `320`; with none of fileType/bitrate/sampleRate on, `window.api.properties` is never called.
  - The row's `style.gridTemplateColumns` equals `gridTemplate(shown, widths)`.
- [ ] **Step 2:** Run the file, see the new tests fail.
- [ ] **Step 3:** Implement. Cells render in `shown` order from one map id → node; text cells take `ROW_DETAIL`, number cells `ROW_TRAILING`. Preview reuses `RowWave` with the same props as the two-line row (`TrackList.tsx:1500`) in a cell of fixed height `h-7`. File properties come from `useTrackProperties(t.inputPath, wantsProperties)` (`hooks/useTrackProperties.ts`), sample rate shown as kHz with `formatUpTo` (decimals by language), file type from `container` upper-cased. Skeleton and the review-spark overlay use the same template, so the spark still lands on the title's end.
- [ ] **Step 4:** Run the file and `components/` tests touching rows (`TrackList*.test.tsx`, `TrackListSkeleton*.test.tsx`), pass. Mutate: render cells in a fixed order instead of `shown`, see the order test fail.
- [ ] **Step 5:** Commit `"Draw the player's rows with the columns the DJ picked"`

### Task 4: Header and the columns menu

**Files:**
- Modify: `renderer/src/components/TrackListHeader.tsx` (COLUMNS at :260-275, list-columns at :829-857), `renderer/src/components/ViewMenu.tsx` (optional `separatorBefore?: boolean` on `ViewMenuItem`, and an `actions?: { id; label; onPick }[]` section after a hairline), all 8 `renderer/src/i18n/locales/*.json` (`trackList.columns.*` for the new ids, `trackList.columns.menu`, `trackList.columns.restore`), `renderer/src/App.tsx` (save handler)
- Test: `renderer/src/components/TrackListHeader.test.tsx`, `renderer/src/i18n` key tests that already exist

**Interfaces:**
- Consumes: Task 1 `MENU_GROUPS`, `LOCKED`, `SORT_OF`, `toggleColumn`, `DEFAULT_COLUMNS`; Task 2 keys.
- Produces: TrackListHeader props `playerColumns` (as Task 3) and `onColumnsChange: (next: { shown: PlayerColumnId[]; widths: Partial<Record<PlayerColumnId, number>> }) => void`. App saves it with `saveSettings({ playerColumns, playerColumnWidths })`.

- [ ] **Step 1: Failing tests**
  - Right-click on `list-column-title` opens a menu (`role="menu"`) whose `menuitemcheckbox` items follow MENU_GROUPS with separators between groups, checked for the shown ids; Title and Artwork `aria-disabled`.
  - Clicking «Year» calls `onColumnsChange` with year added; clicking «Restore Default Columns» calls it with `DEFAULT_COLUMNS` and `{}` widths.
  - Right-click on `list-column-order` («#») still opens the renumber menu.
  - The header row's `gridTemplateColumns` equals the rows' for the same `shown`, and the names of non-sortable columns (label, remixer, mixName, comment, bitrate, sampleRate, preview) are plain text, not buttons.
  - Right-click on empty header space between names opens the columns menu too.
- [ ] **Step 2:** Run, fail.
- [ ] **Step 3:** Implement. The `ContextMenu`/Shift+F10 keys already handled by `ColumnName` open the columns menu for every name except «#». Translations in all 8 locales; the column names follow rekordbox's (Album, Label, Remixer, Mix Name, Year, Rating, Comments, Type, Bitrate, Sample Rate, Date Added, Preview) translated, with no label repeated elsewhere in a different meaning.
- [ ] **Step 4:** Run the header tests and the i18n key tests, pass.
- [ ] **Step 5:** Commit `"Pick the player's columns from a menu on their names"`

### Task 5: Double-click fits a column

**Files:**
- Modify: `renderer/src/components/TrackListHeader.tsx` (ColumnName :277-360)
- Test: `renderer/src/components/TrackListHeader.test.tsx`

**Interfaces:**
- Consumes: Task 1 `fitWidth`, `SORT_OF`; Task 4 `onColumnsChange`; the header needs the rows' texts for a column: prop `columnTexts: (id: PlayerColumnId) => string[]` built in App from the playlist's tracks (all rows, not only the visible ones).

- [ ] **Step 1: Failing tests**
  - Double-click on `list-column-artist` calls `onColumnsChange` with `widths.artist = fitWidth(texts, measure, labelWidth)`; `measure` uses a canvas 2D context with the row text's computed font (stub `getContext` in the test).
  - The sort after a double-click is the one held before it: start sorted by name ascending, double-click Artist (click detail 1, click detail 2, dblclick), expect `setSortBy` back to `'name'` and the direction unchanged, and `setSortBy('artist')` called at most once in between.
  - Double-click on «Label» (not sortable) fits it and never calls `setSortBy`.
  - Only text columns fit (title, artist, album, genre, label, remixer, mixName, comment); double-click on BPM does nothing but sort once.
- [ ] **Step 2:** Run, fail.
- [ ] **Step 3:** Implement: the first click sorts at once (no delay); a click with `detail >= 2` is ignored; `onDoubleClick` restores the sort and direction captured just before the first click and fits.
- [ ] **Step 4:** Run, pass. Mutate: drop the restore, see the sort test fail.
- [ ] **Step 5:** Commit `"Fit a column of the player's list to its words on a double-click"`

### Task 6: Gate, look and merge

- [ ] **Step 1:** Under `lockf /tmp/surco-heavy.lock`: whole desktop suite (check the exit code, not only the summary), `npm run lint` in desktop and web, the three tsc configs, `tsc --build`, the web build.
- [ ] **Step 2:** Build and open the app (never activated, it lives in Desktop 2) on Vicent's copied data, player view, MDT-sized playlist. Screenshot cropped at 3×: defaults (must match today pixel for pixel in the header), year + preview + date added on, all columns on at 1280 px, a fitted Comments. Measure every new name at real width in the 8 languages: no clipped header names at the default set.
- [ ] **Step 3:** `/code-review` on the branch diff, fix what it finds.
- [ ] **Step 4:** Merge `columnas-reproductor` and `drops-mas-cercanos` into local main (no push), re-run the tests of the files touched after the merge.
