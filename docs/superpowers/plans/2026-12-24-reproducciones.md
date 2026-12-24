# Reproducciones por pista: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show and sort by each track's play count in the playlists of every DJ program and Apple Music.

**Architecture:** Every reader fills the existing `AppleMusicTrackMeta.playCount` when it is above 0. `playlistView` collects it in `playsOf`, beside `addedOf`, and the list follows the `dateAdded` path: sort, row figure and player column.

**Tech Stack:** Electron, React 19, TypeScript, Tailwind v4, i18next, Vitest, Biome.

**Spec:** `docs/superpowers/specs/2026-12-24-reproducciones-design.md`

Paths are relative to `apps/desktop/src/`.

## Global Constraints

- `playCount` is present only when above 0. Absent never reads as 0.
- Read only: nothing writes a play count anywhere. No cache namespace changes.
- Ids: sort, row figure and column are all `'plays'`. Row figure text is `41×`; the column shows `41`.
- Copy (es): sort and column menu «Reproducciones», column header «Reprod.». All 8 locales, informal second person, no em dash.
- Ascending order reads most played first (values negated, as `dateAdded`); no value sorts last in both directions.
- Column off by default, in the menu group of `dateAdded`, right after it.
- Theme tokens only. Comments only for why. Selectors by `data-testid`.
- An existing assertion that must change is listed in the report with what the app stops doing.
- Commits: descriptive English title only, no body, no trailer, exact paths in `git add`. Never `--no-verify`.
- Tests never touch real paths under the home folder. Never open a DJ program or Music, nor touch their libraries.
- Run vitest from `apps/desktop`, affected files only. Whole suites and builds are the controller's, under `lockf /tmp/surco-heavy.lock`.

## Review Focus

- A playlist with no plays at all and a saved `plays` sort: it opens in its own order. Task 3.
- The same track twice in a playlist: its count is taken once, from its first row. Task 3.
- A Serato `utpc` frame of a length other than 4: no count, and the track is still listed. Task 1.
- A Music row without the new field (older output): it parses as before, with no count. Task 2.
- A count of five digits in the narrow column: right aligned, cut inside its cell, no overlap. Task 4.

---

### Task 1: Serato and VirtualDJ

**Files:** Modify `main/seratoDatabase.ts`, `main/seratoLibrary.ts` (`metaOf`), `main/virtualdjDatabase.ts` (`parseSong`), `main/virtualdjLibrary.ts` (`metaOf`). Test: their `.test.ts`.

**Interfaces:** Produces `SeratoTrack.playCount?: number`, `VirtualdjSong.playCount: number | null`, and `meta.playCount` on both programs' entries.

- [ ] Failing tests. Serato: an `otrk` with `utpc` bytes `00 00 01 02` gives `playCount` 258; `utpc` 0, absent, or 2 bytes long leaves the key out and keeps the track. VirtualDJ: `<Infos PlayCount="7" />` gives `meta.playCount` 7; `"0"`, absent and `"x"` give an entry without the key.
- [ ] Run them, see them fail.
- [ ] Implement. `utpc` is a big-endian u32: read it from the frame's bytes, not through `textsOf`, which decodes UTF-16. Keep one pass over the frames per track.
- [ ] Run the four test files plus every test that builds a `SeratoTrack` or `VirtualdjSong`. Commit.

### Task 2: Apple Music

**Files:** Modify `main/appleMusicPlaylists.ts` (`buildPlaylistTracksScript`, `buildLibraryPlaylistScript`, `buildEntriesScript`, `parsePlaylistTracks`). Test: `main/appleMusicPlaylists.test.ts`.

**Interfaces:** Row field 11 is the play count in all three scripts. Field 10 stays the modified date, which only the library script fills: the two AppleScripts send it empty.

- [ ] Failing tests. A row with field 11 `12` gives `meta.playCount` 12; `0`, empty and an 11-field row give no key. The AppleScript reads `played count of tracks f thru u of theList` in bulk; the library script reads the column `playCount`; each script puts it at field 11.
- [ ] Run, see them fail, implement, run, commit.

### Task 3: View, sort and row figure

**Files:** Modify `renderer/src/lib/playlistView.ts`, `triage.ts`, `rowFigure.ts`, `sessionView.ts`, `renderer/src/App.tsx`, `renderer/src/components/TrackList.tsx`. Test: the matching tests.

**Interfaces:**
- Produces `PlaylistScope.playsOf: ReadonlyMap<string, number>`, `ListScope.hasPlays: boolean`, `TrackSort` and `RowFigure` member `'plays'`, TrackList prop `playsOf?: ReadonlyMap<string, number>`.
- `sortTracks(tracks, sort, dir?, addedOf?, fit?, playsOf?)`.
- `figureOfSort(sort, has: { addedDates: boolean; plays: boolean })` and `nextFigure(figure, has)`, replacing the boolean.

- [ ] Failing tests: `playsOf` is filled from `meta.playCount`, from the first row of a repeated track, and is refreshed when only the counts change; `plays` sorts `[3, none, 41]` as `[41, 3, none]` ascending and `[3, 41, none]` descending; a picked `plays` sort reads as `import` while `hasPlays` is false; the figure cycle ends `dateAdded`, `plays` and skips `plays` without data; the row shows `41×` with an accessible name from `trackList.plays` (plural), and the dash without a count.
- [ ] Run, see them fail, implement, run, commit.

### Task 4: Menu, column, languages and docs

**Files:** Modify `renderer/src/lib/playerColumns.ts`, `renderer/src/components/TrackListHeader.tsx`, `TrackList.tsx` (`cellOf`), `renderer/src/i18n/locales/*.json`, `App.tsx`, `docs/funcionalidades.md`. Test: the matching tests.

**Interfaces:** Consumes `hasPlays` and `playsOf` from Task 3. Produces header prop `hasPlays?: boolean`, column id `'plays'`, test ids `row-col-plays`, `list-column-plays`, `track-sort-option-plays`.

- [ ] Failing tests: the sort option comes right after `dateAdded` and is disabled without plays; the column is off by default, toggles from the menu, sorts from its name, is right aligned, shows `41` and is empty without a count; the menu says «Reproducciones» and the header «Reprod.».
- [ ] Implement. `OPTIONAL_WIDTH.plays` fits the longest of the 8 headers plus the 14 px arrow: measure, then pick. Sort icon: lucide `CirclePlay`.
- [ ] `funcionalidades.md`: the sort, the column, the source per program, and that the automatic session now counts plays in Serato and VirtualDJ.
- [ ] Run, commit.

### Task 5: Engine DJ (blocked)

Waits for a real history entry in `hm.db`: how its `Track` links to the library's and whether a repeat adds a row. Its steps are written once that is measured. Until then nothing claims Engine support.

### Close

Compiled app: list and player crops at 3× in dark, light and the longest language. Opening time of a large Music playlist before and after. Final review, the three tsc projects, lint, full suite, web build.
