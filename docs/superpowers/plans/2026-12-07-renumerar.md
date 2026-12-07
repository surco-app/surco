# Renumerar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** Position numbers in the player's list and a «Renumerar» action that writes the order on screen into the playlist of any of the five DJ programs.

**Architecture:** A new `reorder` kind of `RekordboxPlaylistEdit`, handled by each program's existing playlist writer next to its `move`, so backups, refusals, the program-open dialog and undo are the ones a move has. The renderer sends it through the existing `editRekordbox` and draws the numbers from the existing `listPositions`.

**Tech Stack:** Electron main (TypeScript, better-sqlite3 for rekordbox and Engine, NML/crate/XML writers), React 19 renderer, Vitest, i18next (8 locales).

**Spec:** docs/superpowers/specs/2026-12-07-renumerar-design.md

## Global Constraints

- All paths are under `apps/desktop/`. Run checks from `apps/desktop`: `node ../../node_modules/vitest/vitest.mjs run <file>`, `../../node_modules/.bin/tsc -p tsconfig.{web,node,scenarios}.json --noEmit` (all three), `../../node_modules/.bin/biome lint src scripts`.
- The full suite runs once per task, under the lock: `lockf /tmp/surco-heavy.lock caffeinate -dims node ../../node_modules/vitest/vitest.mjs run`; exit code 0 is the pass.
- Tests first, seen red. Selectors by data-testid, never CSS classes.
- Tests never delete, move or write anything under the home directory, `~/Library` or a real DJ library. Only synthetic fixtures in temporary directories, as the neighbouring tests do. Never open the real rekordbox master.db.
- Comments explain why, never what. Delete code your change leaves unused.
- One behaviour per commit, descriptive title only, no body, no co-author, never `--no-verify`, never `git commit -a`, never rewrite history (no rebase, no amend of earlier commits).
- Copy in all 8 locales (es, en, ca, de, fr, it, ja, pt-BR), informal address, no «—», no explanatory «:».
- No size shifts: dim instead of hiding. Only `--color-*` tokens.
- Report every existing assertion you change or delete, with what the app stops doing.

## Review Focus

- A playlist where one track is linked twice: both links keep their place in the new order and none is lost.
- A playlist with Surco separators: they end together at the end, in their order.
- A stale link id (the playlist changed in the program meanwhile): refused as `stale`, nothing written.
- An order equal to the stored one: no write, no close-the-program dialog, no backup.
- Renumerar with a search in use or on a list that cannot be reordered: dimmed with its reason, no edit sent.

---

### Task 1: The `reorder` edit and the rekordbox writer

**Files:**
- Modify: `src/shared/types.ts` (the `RekordboxPlaylistEdit` union, near line 1330)
- Modify: `src/main/rekordboxPlaylistEdit.ts` (next to `moveInPlaylist` and `moveChangesOrder`)
- Modify: `src/main/rekordboxPlaylistWrite.ts` (where `move` is handled, lines ~219 and ~433)
- Test: the test files beside them

**Interfaces:**
- Produces: `| { kind: 'reorder'; playlistId: string; linkIds: string[] }` in `RekordboxPlaylistEdit`, with the comment «The rows named go first, in this order; every other row of the playlist follows in the order it had.»
- Produces: `reorderPlaylist(db, playlistId, linkIds, ctx): void` and `reorderChangesOrder(db, playlistId, linkIds): boolean` in `rekordboxPlaylistEdit.ts`, built on the existing `links`, `requireLinks` and `writeOrder`.

Steps: failing tests for (a) named rows first in the given order, the rest after in their order, (b) a track linked twice keeps both links, (c) an unknown or repeated link id throws as a stale move does, (d) an equal order is no write and asks nothing (as the `moveChangesOrder` test does for a move); implement; every other `switch`/`if` over `edit.kind` in main and renderer that tsc now flags gets its `reorder` branch or an explicit refusal so the three tsc pass; run the touched tests, the three tsc, lint and the full suite; commit.

### Task 2: Traktor, Serato, VirtualDJ and Engine DJ writers

**Files:**
- Modify: `src/main/traktorPlaylistEdit.ts` (~line 227), `src/main/seratoCrateEdits.ts` (~line 286), `src/main/virtualdjListsWrite.ts` (~lines 241, 387, 514), `src/main/engineEdits.ts`
- Test: the test file beside each

**Interfaces:**
- Consumes: the `reorder` kind from Task 1.

For each program: failing tests for the same four cases as Task 1 (given order first, rest after; a track twice; stale id refused with nothing written; equal order writes nothing), then the `reorder` branch beside that writer's `move`, sharing its row lookup. Serato writes one crate file per playlist: a reorder that spans more than one crate is refused `stale`, as its move is. One commit per program. Then the three tsc, lint and the full suite.

### Task 3: Numbers and «Renumerar» in the player's list

**Files:**
- Modify: `src/renderer/src/components/ListRow.tsx` (`COLUMN_GRID`), `src/renderer/src/components/TrackList.tsx` (the row in columns), `src/renderer/src/components/TrackListHeader.tsx` (`COLUMNS`, `ColumnName`, the existing `ViewMenu`/menu pieces), `src/renderer/src/App.tsx` (next to `moveInRekordbox`, ~line 5300), `src/renderer/src/hooks/useRekordboxEdits.ts` (where a `move` updates the cached playlist), the 8 files in `src/renderer/src/i18n/locales/`
- Test: `TrackListHeader.test.tsx`, `TrackList.test.tsx`, `App.test.tsx`, `useRekordboxEdits.test.ts*`

**Interfaces:**
- Consumes: the `reorder` kind; `editRekordbox(edit, playlistName)`; `playlistScope.linksOf` (a row's links); `listPositions` (the position of each row on show); `canEdit(sourceEdit, 'move')`.
- Produces: `data-testid="list-position"` on each player row's number cell; `data-testid="list-column-order-menu"` for the menu and `data-testid="renumber"` for its item, with `aria-disabled` and a detail text when it cannot run.

Behaviour, each with its failing test first:
1. Each row of the player's list shows its position in the playlist in a narrow column left of the cover, under the «#»; with no playlist open the cell is empty and the column keeps its room. Tabular figures. The cover keeps its size. Measure the row at 1080 px wide in es and de: the title must keep at least the room it has now minus the new column, and nothing wraps.
2. A right-click on the «#», Shift+F10 or the menu key opens a menu with one item, «Renumerar».
3. The item sends `{ kind: 'reorder', playlistId, linkIds }` with the links of the rows on show, top to bottom (a row stands for every link it has, as `linksFor` does), and on success sets the order to `import`.
4. The item is dimmed, with its reason as detail and no edit sent, when: the order is already the playlist's own; the search is not empty; the list is not a playlist the program lets Surco reorder.
5. `useRekordboxEdits` treats a `reorder` as it treats a `move` for the cached playlist and for undo.

Copy (es / en; the other six locales translated to match, informal):
- item: «Renumerar» / «Renumber track order»
- already in order: «La lista ya está en el orden de la playlist» / «The list is already in the playlist's order»
- search in use: «Vacía la búsqueda para renumerar» / «Clear the search to renumber»
- cannot reorder: «Esta lista no se puede reordenar» / «This list can't be reordered»

Then the touched tests, the three tsc, lint and the full suite; one commit per behaviour.
