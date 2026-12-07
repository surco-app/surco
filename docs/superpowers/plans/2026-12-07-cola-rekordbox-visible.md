# Cola de rekordbox visible Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** Every playlist edit that waits for rekordbox to close is on screen at once (tree, open playlist, counts, the editor's playlists field) and is exactly what gets written at the close.

**Architecture:** An op records the real rekordbox ids of what it makes when it is queued, and the writer uses them. The rekordbox queue becomes a log applied in the order made, with a track op's playlists read as a change at its place. One pure replay of the queue over the library, run in the worker, answers the tree, the playlist and the membership reads, and a differential test pins the replay against the writer. A flush generation in main keeps every read on one side of a flush, so the renderer needs no timer.

**Tech Stack:** Electron main (TypeScript, better-sqlite3-multiple-ciphers, worker thread), React 19 renderer with TanStack Query, Vitest.

**Spec:** docs/superpowers/specs/2026-12-07-cola-rekordbox-visible-design.md

## Global Constraints

- Work in the worktree `/Users/vicent/code/surco/.claude/worktrees/similar-show-more`, branch `cola-rekordbox`. Never `cd` to `/Users/vicent/code/surco`.
- All paths below are under `apps/desktop/`. Run checks from `apps/desktop`: `node ../../node_modules/vitest/vitest.mjs run <file>`, `../../node_modules/.bin/tsc -p tsconfig.web.json --noEmit`, `../../node_modules/.bin/tsc -p tsconfig.node.json --noEmit`, `../../node_modules/.bin/tsc -p tsconfig.scenarios.json --noEmit` (all three), `../../node_modules/.bin/biome lint src scripts`.
- The full suite runs once per task, under the lock, one heavy job at a time: `lockf /tmp/surco-heavy.lock caffeinate -dims node ../../node_modules/vitest/vitest.mjs run`. Exit code 0 is the pass. A test that only passes alone is broken.
- Tests first, seen red, then green. Selectors by `data-testid`, never CSS classes. Tests go through exported functions.
- Tests never open, write, move or delete a real DJ library, the home directory or `~/Library`. Only synthetic fixtures (`writeRekordboxPlaylistFixture`) in `mkdtemp(join(tmpdir(), …))`. Never launch the app or a DJ program.
- Traktor, Serato, VirtualDJ and Engine DJ must behave exactly as before. Every change to shared code (`rekordboxQueue.ts`, `rekordboxQueueOps.ts`, `lib/rekordboxPlaylists.ts`) is optional or behind a switch only rekordbox turns on, and each such task ends by running the other programs' queue and playlist tests.
- A queue file saved by any released version loads and writes what it wrote before. Never raise a cache namespace.
- Comments explain why, never what. Delete code your change leaves unused, in the same commit.
- One behaviour per commit, descriptive title only, no body, no co-author, never `--no-verify`, never `git commit -a` (add exact paths), never rewrite history.
- Report every existing assertion you change or delete, with what the app stops doing, before the commit. The known ones are listed in their task.
- Before the merge to main: the `/code-review` skill, then the CI steps on the result (desktop and web lint, `tsc --build`, web build).

## Review Focus

The five kinds of input most likely to bite, each with the test that pins it and the task that owns it.

1. **A queue file from a released version** (version 1; version 2 without `made`; version 2 whose result depended on the rank). Pinned by `loads a queue saved before the log in the order the old writer applied it` and its two neighbours, Task 4.
2. **A read that a flush overlaps** (library from before the commit with the queue from after, and the reverse). Pinned by `asks again when a flush began or ended while the view was read` and `waits for a flush that is writing before it reads`, Task 7, and by case 6 of Task 10.
3. **The same track queued more than once with edits between** (tick, list removal, untick, convert again). Pinned by `takes a track out of a playlist an earlier queued add put it in` (Task 3), `appends a second operation for a track already queued` (Task 4) and the seeded sequences of Task 6.
4. **A playlist as rekordbox really stores it**: a track linked twice, separators at the edges, a link whose entry is gone, a cloud-synced playlist, a smart list with the name a pick asks for. Pinned by the corpus of `queueAgreement.test.ts`, Task 6.
5. **A reserved id that is not free at the write** (taken by rekordbox, or already written by a flush that died before the queue was saved). Pinned by `takes a create whose playlist is already there as done` and `refuses a create whose id something else took, and what names it`, Task 2.

---

### Task 1: Ops record the ids of what they make

Builds on the branch. Adds, deletes nothing. After this task every new rekordbox edit op and track op carries `made`, and nothing reads it yet.

**Files:**
- Modify: `src/main/rekordboxQueueOps.ts` (types)
- Create: `src/main/queueMade.ts`, `src/main/queueMade.test.ts`
- Modify: `src/main/rekordboxReads.ts` (new read `freePlaylistIds`), `src/main/rekordboxReads.test.ts`
- Modify: `src/main/rekordboxPlaylistsIpc.ts` (`rekordboxEdit.save`), `src/main/rekordboxPlaylistsIpc.test.ts`
- Modify: `src/main/rekordboxQueueFromRun.ts` (`trackOpsFromRun`), `src/main/rekordboxQueueFromRun.test.ts`
- Modify: `src/main/libraryFlushes.ts` (the `readOps` call near line 1081 passes `reserved`)

**Interfaces:**
- Produces, in `rekordboxQueueOps.ts`:
  ```ts
  export interface EditMade { playlistId?: string; linkIds?: string[] }
  export interface TrackMade { playlistIds: (string | null)[]; linkIds: string[] }
  // EditOp gains `made?: EditMade`, TrackOp gains `made?: TrackMade`
  ```
- Produces, in `queueMade.ts`:
  ```ts
  export interface IdSource { playlist: () => string; link: () => string }
  // linkIds parallel to edit.tracks; one for insertSeparator; undefined for an edit that makes nothing.
  export function editMade(edit: RekordboxPlaylistEdit, ids: IdSource): EditMade | undefined
  // Both arrays parallel to wanted; playlistIds[i] is null for a target that has an id.
  export function trackMade(wanted: readonly RekordboxPlaylistTarget[], ids: IdSource): TrackMade
  export function reservedPlaylistIds(ops: readonly QueueOp[]): string[]
  // Draws until `count` ids are free in djmdPlaylist, in the XML (as hexId) and in `avoid`.
  export function freePlaylistIds(
    db: Db, xmlIds: ReadonlySet<string>, count: number, avoid: readonly string[],
    draw?: () => string,
  ): string[]
  ```
- Produces, in `rekordboxReads.ts`: `READS.freePlaylistIds`, arg `{ count: number; avoid: string[] }`, answer `string[]`, empty `[]`. It reads the XML ids with `xmlNodeIds` when the file is there.
- Changes: `trackOpsFromRun(collectionPath, repoints, opts)` takes `opts.reserved?: () => string[]` and sets `made` on every op it returns. It also passes the staged base for a track the collection does not have: `known = r.playlistsBase ?? (contentId ? trackPlaylists(db, contentId) : [])`.
- Consumes: `randomPlaylistId`, `hexId`, `xmlNodeIds`, `randomUUID`.

**Steps:**

- [ ] Write the failing tests in `queueMade.test.ts`:
  ```ts
  const ids = (): IdSource => {
    let n = 0
    return { playlist: () => String(700 + n++), link: () => `L${n++}` }
  }

  it('gives an add one row id per track, in the places of its tracks', () => {
    const made = editMade({ kind: 'add', playlistId: '3000', tracks: [NIGHT, GOWAN, VACATION] }, ids())
    expect(made?.linkIds).toHaveLength(3)
    expect(new Set(made?.linkIds).size).toBe(3)
    expect(made?.playlistId).toBeUndefined()
  })

  it('gives a create the id of its playlist and a row id per track', () => {
    const made = editMade({ kind: 'create', parentId: 'root', name: 'Bolo', folder: false, tracks: [NIGHT] }, ids())
    expect(made).toEqual({ playlistId: '700', linkIds: ['L1'] })
  })

  it('gives a separator one row id and an edit that makes nothing none', () => {
    expect(editMade({ kind: 'insertSeparator', playlistId: '3000', beforeLinkId: 'h1' }, ids())?.linkIds).toHaveLength(1)
    expect(editMade({ kind: 'rename', playlistId: '3000', name: 'X' }, ids())).toBeUndefined()
  })

  it('reserves a playlist only for a target named without an id', () => {
    const made = trackMade([{ id: '3000', name: 'House' }, { name: 'Nuevo' }], ids())
    expect(made.playlistIds).toEqual([null, '700'])
    expect(made.linkIds).toHaveLength(2)
  })

  it('never hands out an id the collection, the XML or the queue already holds', async () => {
    const path = await collection() // ORGANISE_FIXTURE with xml: true, in a temp dir
    const drawn = ['3000', '2748', '555', '777'] // 3000 is House; 2748 is ABC in hex, only in the XML; 555 is reserved
    const db = openRekordboxDb(path, { readonly: true })
    try {
      const xmlIds = new Set([...xmlNodeIds(readFileSync(playlistXmlPath(path), 'utf8')), 'ABC'])
      expect(freePlaylistIds(db, xmlIds, 1, ['555'], () => drawn.shift() as string)).toEqual(['777'])
    } finally {
      db.close()
    }
  })
  ```
- [ ] Run `node ../../node_modules/vitest/vitest.mjs run src/main/queueMade.test.ts`. Expected: fails, the module does not exist.
- [ ] Add the types and implement `queueMade.ts`. Run again. Expected: passes.
- [ ] Failing test in `rekordboxPlaylistsIpc.test.ts`, `queues a create with the id its playlist will have and an add with the ids of its rows`: with `isRunning` true, `save({ kind: 'create', parentId: 'root', name: 'Bolo', folder: false, tracks: [NIGHT] }, 'Bolo')` leaves `queue.queuedOps()[0].made` with a numeric `playlistId` of at least 100 that is in none of the fixture's playlists and a `linkIds` of length 1. A second create while the first waits gets a different `playlistId`. Run red.
- [ ] In `save`, before building the op: for a `create`, ask `readRekordbox(path, await keyOf(path), 'freePlaylistIds', { count: 1, avoid: reservedPlaylistIds(host.queue.queuedOps()) })`; build `made` with `editMade(edit, { playlist: () => id, link: randomUUID })`; put it on the op when defined. Run green.
- [ ] Failing tests in `rekordboxQueueFromRun.test.ts`: `reserves the ids a run's playlists will need` (a repoint with `playlists: [{ id: '3000', name: 'House' }, { name: 'Nuevo' }]` gives `made.playlistIds` `[null, <free id>]` and two row ids) and `keeps the staged base of a track the collection does not have yet` (`playlistsBase: ['3000']` on a file with no entry gives `known: ['3000']`; today it is `[]`). Run red, implement, run green. In `libraryFlushes.ts` pass `reserved: () => reservedPlaylistIds(queue.queuedOps())`.
- [ ] The three tsc, lint, the full suite under the lock.
- [ ] Commit: `Record in each queued rekordbox operation the ids of the playlists and rows it will make`.

---

### Task 2: The writer uses the recorded ids

Builds on the branch. The `queued:` placeholders keep working until Task 7 (the branch's overlay still shows them); the writer records each placeholder against the id it actually used.

**Files:**
- Modify: `src/main/rekordboxPlaylistEdit.ts` (`insertLink`, `addToPlaylist`, `insertSeparator`, `createNode`), `src/main/rekordboxPlaylistEdit.test.ts`
- Modify: `src/main/rekordboxPlaylistWrite.ts` (`writeEdit`, `writeTrack`)
- Create: `src/main/rekordboxQueueMade.test.ts`

**Interfaces:**
- Consumes: `EditOp.made`, `TrackOp.made` from Task 1.
- Changes, in `rekordboxPlaylistEdit.ts` (every new parameter optional, so no other caller changes):
  ```ts
  function insertLink(db, playlistId, contentId, trackNo, stamp, usn?, id?: string): Link
  export function addToPlaylist(
    db, playlistId, contentIds, ctx, separator?,
    linkIds?: readonly (string | undefined)[],   // parallel to contentIds
  ): { added: number; already: number; placed: (string | null)[] }
  export function insertSeparator(db, playlistId, beforeLinkId, ctx, separator?, linkId?: string): string
  export function createNode(db, parentId, name, folder, ctx, id?: string): { id: string; attribute: 0 | 1 }
  ```
- Rules, each thrown as `EditRefused('stale')` when it refuses:
  - `createNode` with an `id`: free in `djmdPlaylist` → used. A live node with that id, the same trimmed name, parent and kind → returned as made, nothing inserted. Anything else with that id → refused.
  - `insertLink` with an `id`: a row with that id in this playlist → the row counts as already there and nothing is inserted. A row with that id in another playlist → refused.
  - In `writeEdit`, a `create` whose id is among the XML's nodes (`draft.taken`) while the database does not have it → refused.
  - `XmlDraft.unmade: Set<string>`: the recorded playlist id of every make the batch refused. An op later in the batch that names an id in it is refused as `stale` before it touches anything, so what was meant for a playlist that could not be made never lands in whatever holds its id. The set is saved and restored with the savepoint like the rest of the draft.
- `writeEdit` passes `op.made.playlistId` to `createNode` and the row ids to `addToPlaylist`/`insertSeparator`, picked by `planned.refs` (the place of each track among the edit's tracks). `writeTrack` passes `made.linkIds[i]` and `made.playlistIds[i]` for target `i` of `op.wanted`.

**Steps:**

- [ ] Write the failing tests in `rekordboxQueueMade.test.ts` (same `collection`, `run`, `query`, `contentsOf` helpers as `rekordboxQueuePlaceholders.test.ts`; `edit(id, e, made)` sets `made`):
  ```ts
  it('makes a playlist under the id its op recorded, in the database and in the XML', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit('c1', { kind: 'create', parentId: 'root', name: 'Bolo', folder: false }, { playlistId: '777' }),
    ])
    expect(outcomes[0]).toMatchObject({ applied: true, createdId: '777' })
    expect(query(path, 'SELECT Name FROM djmdPlaylist WHERE ID = ?', '777')).toEqual([{ Name: 'Bolo' }])
    expect(xmlNodeIds(readFileSync(playlistXmlPath(path), 'utf8')).has('309')).toBe(true) // 777 in hex
  })

  it('gives each added row the id recorded for its track, leaving out the track the collection lacks', async () => {
    const path = await collection()
    await run(path, [
      edit('a1', { kind: 'add', playlistId: '3000', tracks: [MISSING, GOWAN, NIGHT] }, { linkIds: ['u0', 'u1', 'u2'] }),
    ])
    expect(query(path, 'SELECT ID FROM djmdSongPlaylist WHERE PlaylistID = ? ORDER BY TrackNo', '3000'))
      .toEqual([{ ID: 'h1' }, { ID: 'h2' }, { ID: 'u1' }, { ID: 'u2' }])
  })

  it('takes a create whose playlist is already there as done', async () => {
    const path = await collection()
    const create = edit('c1', { kind: 'create', parentId: 'root', name: 'Bolo', folder: false, tracks: [NIGHT] },
      { playlistId: '777', linkIds: ['u0'] })
    await run(path, [create])
    const again = await run(path, [create]) // the flush that died before the queue file was saved
    expect(again[0]).toMatchObject({ applied: true, createdId: '777' })
    expect(query(path, 'SELECT ID FROM djmdPlaylist WHERE Name = ?', 'Bolo')).toHaveLength(1)
    expect(contentsOf(path, '777')).toEqual(['101'])
  })

  it('refuses a create whose id something else took, and what names it', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit('c1', { kind: 'create', parentId: 'root', name: 'Bolo', folder: false }, { playlistId: '3000' }), // House
      edit('a1', { kind: 'add', playlistId: '3000', tracks: [NIGHT] }, { linkIds: ['u0'] }), // meant for Bolo
      edit('n1', { kind: 'rename', playlistId: '3000', name: 'Mine' }),
    ])
    expect(outcomes.map((o) => [o.applied, o.reason])).toEqual([[false, 'stale'], [false, 'stale'], [false, 'stale']])
    expect(query(path, 'SELECT ID FROM djmdPlaylist WHERE Name = ?', 'Bolo')).toEqual([])
    expect(query(path, 'SELECT Name FROM djmdPlaylist WHERE ID = ?', '3000')).toEqual([{ Name: 'House' }])
    expect(contentsOf(path, '3000')).toEqual(['102', '110'])
  })

  it('refuses a row whose recorded id another playlist already holds', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit('a1', { kind: 'add', playlistId: '3000', tracks: [NIGHT] }, { linkIds: ['f1'] }), // f1 is in Factory
    ])
    expect(outcomes[0]).toMatchObject({ applied: false, reason: 'stale' })
    expect(contentsOf(path, '3000')).toEqual(['102', '110'])
  })

  it('files a track into a new playlist under the id its op recorded for that name', async () => {
    // a track op with wanted [{ name: 'Nuevo' }] and made { playlistIds: ['888'], linkIds: ['t0'] }
    // expects djmdPlaylist ID 888 named Nuevo at the root and a row t0 in it
  })
  ```
- [ ] Run red. Implement the four signatures and the rules, then `writeEdit`/`writeTrack`. Keep `draft.placeholders.set(queuedPlaylistId(op.id), created.id)` and `remember` as they are. Run green, plus `rekordboxQueuePlaceholders.test.ts`, `rekordboxPlaylistEdit.test.ts`, `rekordboxPlaylistWrite.test.ts`, `rekordboxQueueTrack.test.ts`.
- [ ] The three tsc, lint, the full suite under the lock.
- [ ] Commit: `Write the playlists and rows of a queued rekordbox operation under the ids it recorded`.

---

### Task 3: The writer applies the queue in the order made

Builds on the branch's writer and replaces its ordering. Deleted here: the `opRank` sort in `applyRekordboxBatch` and its import there, and `XmlDraft.created` with its uses. `opRank` itself stays (Traktor, Serato and the legacy load of Task 4 use it).

**Files:**
- Create: `src/shared/trackChange.ts`, `src/shared/trackChange.test.ts`
- Modify: `src/main/queueMade.ts` (`touchedBy`), `src/main/queueMade.test.ts`
- Modify: `src/main/rekordboxPlaylistWrite.ts` (`planEdit`, `planTrack`, `writeTrack`, `writeEdit`, the write loop), `src/main/rekordboxQueueOps.ts` (`XmlDraft`)
- Create: `src/main/rekordboxQueueOrder.test.ts`
- Modify: `src/main/rekordboxPlaylistWrite.test.ts`, `src/main/rekordboxQueueTrack.test.ts` (the two assertions below)

**Interfaces:**
- Produces, in `shared/trackChange.ts`:
  ```ts
  export interface TrackChange {
    adds: { target: RekordboxPlaylistTarget; at: number }[]   // `at` is the place in `wanted`
    removes: string[]
  }
  // adds: the targets not in `known` by id, and every target without an id, blank names left out.
  // removes: the ids in `known` that no target names.
  export function trackChange(wanted: readonly RekordboxPlaylistTarget[], known: readonly string[]): TrackChange
  ```
- Produces, in `queueMade.ts`: `export function touchedBy(op: QueueOp): string[]`: the ids of the playlists an op names or makes (an edit's `playlistId`, `parentId` and `made.playlistId`; a track op's target ids, `known` and `made.playlistIds`). Empty for cues, tags, comments and Matching.
- Changes in the writer:
  - The write loop runs `stillPlanned` in the order of `ops`.
  - An op is decided on the read-only handle only when no earlier op of the batch has an id of `touchedBy` in common with it and it names no id an earlier op makes. Otherwise it is planned and decided inside the transaction. This replaces the `namesQueued` test.
  - `planTrack` keeps: ambiguous file, missing file or no facts, `op.add` with an entry already there, and «no entry, nothing wanted». It no longer computes adds and removes.
  - `writeTrack` computes them at its place: for each `trackChange(op.wanted, op.known).adds`, the playlist is the target's id, or for a name the first live plain root playlist of that name (`liveRootPlaylist` on the write handle), or a new root playlist under `made.playlistIds[at]`. A target id that is not a live plain playlist gives `playlist-gone`. A playlist whose stamp moved gives `playlist-changed`. The track goes in when it is not there. For each `removes`, same stamp rule, and the track comes out when it is there. Nothing else is touched and nothing else is noticed.
  - An op that neither adds, removes nor inserts reports `applied: !!entry`, as `finish(!!entry)` does today.
  - `inserted: Map<string, string>` on the draft: NFC path of each entry the batch inserted, to its id. In `writeEdit`, a track of an `add` or `create` that did not resolve at plan time and whose first path is in `inserted` resolves to that entry. `planned` keeps the unresolved paths for this.
  - The `unmade` rule of Task 2 also covers a track op: a target whose id is in `unmade` gives `playlist-gone`.

**Existing assertions this task changes. Report both before the commit.**
1. `rekordboxPlaylistWrite.test.ts`, «applies links before deletes whatever order the queue holds them in»: `[delete 3000, add to 3000]` gave `[true, true]`. It becomes `[true, false]` with reason `stale`, renamed «refuses an add queued after the delete of its playlist». What the app stops doing: writing rows into a playlist in the same batch that deletes it. The UI cannot queue that order.
2. `rekordboxQueueTrack.test.ts`, «makes one playlist when the tree and the field both create the same name in one batch»: the ops were `[track naming Makina 2, create Makina 2]`. Keep the name and the single playlist, with the ops in the order `[create, track]`. Add «makes a second playlist when a tree create of the same name is queued after the track that already made it», which is what the DJ now sees in the tree before creating. What the app stops doing: merging a later tree create into a playlist an earlier track op made. A queue file saved in the old order keeps the old result (Task 4).

**Steps:**

- [ ] Failing tests in `trackChange.test.ts`:
  ```ts
  it('adds what was not known and removes what is no longer wanted', () => {
    expect(trackChange([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], ['a', 'c'])).toEqual({
      adds: [{ target: { id: 'b', name: 'B' }, at: 1 }],
      removes: ['c'],
    })
  })
  it('always adds a target named without an id, and never a blank one', () => {
    expect(trackChange([{ name: 'Nuevo' }, { name: '  ' }], []).adds).toEqual([{ target: { name: 'Nuevo' }, at: 0 }])
  })
  it('leaves alone a playlist that is both known and wanted', () => {
    expect(trackChange([{ id: 'a', name: 'A' }], ['a'])).toEqual({ adds: [], removes: [] })
  })
  ```
  Run red, implement, run green.
- [ ] Failing tests in `rekordboxQueueOrder.test.ts` (fixture and helpers as Task 2; `trackOp(id, over)` builds a `TrackOp` for `Night Train.aiff`, entry `101`, with `facts: null`, `stamps: {}`):
  ```ts
  it('takes a track out of a playlist an earlier queued add put it in', async () => {
    const path = await collection()
    await run(path, [
      edit('a1', { kind: 'add', playlistId: '3000', tracks: [NIGHT] }, { linkIds: ['u0'] }),
      trackOp('t1', { contentId: '101', wanted: [], known: ['3000'] }),
    ])
    expect(contentsOf(path, '3000')).toEqual(['102', '110'])
  })

  it('files a track into a playlist made and then renamed in the queue, and makes no other', async () => {
    const path = await collection()
    await run(path, [
      edit('c1', { kind: 'create', parentId: 'root', name: 'Bolo', folder: false }, { playlistId: '777' }),
      edit('n1', { kind: 'rename', playlistId: '777', name: 'Bolo 2' }),
      trackOp('t1', { contentId: '101', wanted: [{ id: '777', name: 'Bolo' }], known: [] }),
    ])
    expect(query(path, 'SELECT ID, Name FROM djmdPlaylist WHERE Name LIKE ?', 'Bolo%')).toEqual([{ ID: '777', Name: 'Bolo 2' }])
    expect(contentsOf(path, '777')).toEqual(['101'])
  })

  it('files a track into a queue-made playlist inside a folder, not into a root playlist of the same name', async () => {
    const path = await collection()
    await run(path, [
      edit('f1', { kind: 'create', parentId: 'root', name: 'Sets', folder: true }, { playlistId: '700' }),
      edit('c1', { kind: 'create', parentId: '700', name: 'House', folder: false }, { playlistId: '777' }),
      trackOp('t1', { contentId: '101', wanted: [{ id: '777', name: 'House' }], known: [] }),
    ])
    expect(contentsOf(path, '777')).toEqual(['101'])
    expect(contentsOf(path, '3000')).toEqual(['102', '110']) // the root House
    expect(query(path, 'SELECT ID FROM djmdPlaylist WHERE Name = ?', 'House')).toHaveLength(2)
  })

  it('finds in a later batch the playlist an earlier batch made', async () => {
    const path = await collection()
    await run(path, [edit('c1', { kind: 'create', parentId: 'root', name: 'Bolo', folder: false }, { playlistId: '777' })])
    await run(path, [trackOp('t1', { contentId: '101', wanted: [{ id: '777', name: 'Bolo' }], known: [] })])
    expect(contentsOf(path, '777')).toEqual(['101'])
  })

  it('says so when the playlist a track was to go into is gone', async () => {
    const path = await collection()
    const outcomes = await run(path, [trackOp('t1', { contentId: '101', wanted: [{ id: '999', name: 'Lost' }], known: [] })])
    expect(outcomes[0].notices).toEqual([{ code: 'playlist-gone', track: 'Night Train', playlist: 'Lost' }])
  })

  it('leaves a playlist the change does not name alone and says nothing about it', async () => {
    const path = await collection() // 101 is in Factory (2000)
    const outcomes = await run(path, [trackOp('t1', { contentId: '101', wanted: [{ id: '3000', name: 'House' }], known: [] })])
    expect(outcomes[0].notices).toEqual([])
    expect(contentsOf(path, '2000')).toContain('101')
    expect(contentsOf(path, '3000')).toEqual(['102', '110', '101'])
  })

  it('makes one playlist for two tracks that name the same new one', async () => {
    // trackOp A wanted [{ name: 'Nuevo' }] made.playlistIds ['888']; trackOp B (Gowan, 103) the same name, made ['889']
    // expects one playlist named Nuevo, id 888, holding 101 and 103
  })

  it('lets a later edit of the batch file a track the batch itself adds to the collection', async () => {
    // a real file in the temp dir with facts; trackOp wanted [{ id: '3000' }]; then
    // edit add to 2000 with tracks [{ paths: [file] }]. Expects the new entry's id in 2000 and in 3000.
  })
  ```
- [ ] Run red (the first, second and third fail today for the reasons in the spec's defects 5, 2 and 1). Implement. Run green.
- [ ] Change the two existing assertions listed above. Run `rekordboxPlaylistWrite.test.ts`, `rekordboxQueueTrack.test.ts`, `rekordboxQueuePlaceholders.test.ts`, `rekordboxQueueMade.test.ts`.
- [ ] Mutation check: put the `opRank` sort back and see «takes a track out of a playlist an earlier queued add put it in» fail. Restore.
- [ ] The three tsc, lint, the full suite under the lock (Traktor and Serato batch tests included: they still sort by rank).
- [ ] Commit: `Apply queued rekordbox operations in the order they were made, a track's playlists as a change at its place`.

---

### Task 4: The rekordbox queue is a log

Builds on the branch's queue. Everything is behind `QueueDeps.ordered`, which only the rekordbox queue sets.

**Files:**
- Modify: `src/main/rekordboxQueue.ts`, `src/main/rekordboxQueue.test.ts`
- Modify: `src/main/index.ts` (the rekordbox spec of `programQueues`, near line 761: `ordered: true`)
- Modify: `src/shared/types.ts` (`RekordboxQueueState.filed`, `RekordboxQueueUnfiled`, `RekordboxQueueApplied.unfiled`)
- Modify: `src/main/rekordboxQueueIpc.ts` (`appliedNotice`), `src/main/rekordboxQueueIpc.test.ts`

**Interfaces:**
- Produces, in `shared/types.ts`:
  ```ts
  export interface RekordboxQueueUnfiled { path: string; wanted: RekordboxPlaylistTarget[]; base: string[] }
  // RekordboxQueueState gains `filed?: RekordboxQueueWritten[]`
  // the applied variant of RekordboxQueueApplied gains `unfiled?: RekordboxQueueUnfiled[]`
  ```
- Produces, in `rekordboxQueue.ts`:
  ```ts
  // QueueDeps gains:
  ordered?: true
  // CollectionQueue gains:
  ordered?: true
  // RekordboxQueue gains:
  flushGeneration: () => number   // even at rest, odd from the moment a flush may write until it settled
  revision: () => number          // moves whenever the ops of the collection in use change
  assign: (made: ReadonlyMap<string, EditMade | TrackMade>) => void
  // the applied variant of QueueApply gains `unfiled?: RekordboxQueueUnfiled[]`
  ```
- Behaviour with `ordered`:
  - `enqueue`: a track op is appended even when one for the same path waits; the earlier ones take the newer `facts`, `meta`, `label` and, when the newer has it, `contentId`. Every other kind keeps its key rule (cues, comment and Matching ops are replaced in place as today).
  - A queue that starts empty is marked `ordered: true`. On load, a queue without the mark has its ops sorted, stably, by `opRank`, and is marked.
  - `stateOf` merges the `playlists` parts of several track ops of one path into one part (the union of their names, in order), so the pill still lists a track once.
  - `state().filed`: for each path, the `wanted` of its last queued track op that has playlists.
  - `run`: the `ensureClosed` handed to `deps.repoint`'s gate and to `deps.applyBatch` is wrapped so the first `true` it returns bumps the generation to odd; a `finally` around the rest of `run` bumps it back to even after the ops left the queue and the file was saved.
  - `unfiled`: every track op of the batch whose outcome is not applied and that has playlists, as `{ path, wanted, base: op.known }`.
  - `assign` sets `made` on the queued ops named, saves, and moves `revision`.
- `settledTrack` stays until Task 7.

**Steps:**

- [ ] Failing tests in `rekordboxQueue.test.ts`, in a `describe('as a log', …)` whose `deps` add `ordered: true`:
  ```ts
  it('appends a second operation for a track already queued, and gives the first the newer file facts', () => {
    const d = deps({ ordered: true })
    const q = createRekordboxQueue(d)
    q.enqueue([track('a', '/m/a.wav', { wanted: [{ id: '3000', name: 'House' }] })])
    q.enqueue([rename])
    q.enqueue([track('b', '/m/a.wav', { wanted: [], known: ['3000'], label: 'A (new)' })])
    expect(q.queuedOps().map((o) => o.id)).toEqual(['a', 'e1', 'b'])
    expect((q.queuedOps()[0] as TrackOp).label).toBe('A (new)')
    expect(q.state().items.filter((i) => i.key === 'track:/m/a.wav')).toHaveLength(1)
  })

  it('loads a queue saved before the log in the order the old writer applied it', () => {
    const create: QueueOp = { id: 'c', kind: 'edit', stamps: {},
      edit: { kind: 'create', parentId: 'root', name: 'Makina 2', folder: false } }
    const store = memoryStore(JSON.stringify({ version: 2, queues: [{
      collection: '/c/master.db', repoints: [],
      ops: [track('t', '/m/a.wav', { wanted: [{ name: 'Makina 2' }] }), create],
    }] }))
    const q = createRekordboxQueue(deps({ store, ordered: true }))
    expect(q.queuedOps().map((o) => o.id)).toEqual(['c', 't'])
    expect(q.queuedOps().every((o) => !('made' in o))).toBe(true)
  })

  it('loads a version 1 file as the log of its collection', () => {
    const store = memoryStore(JSON.stringify({ version: 1, repoints: [], ops: [rename], collection: '/c/master.db' }))
    expect(createRekordboxQueue(deps({ store, ordered: true })).queuedOps()).toEqual([rename])
  })

  it('keeps what is queued from now on in the order it was queued, across a restart', () => {
    const d = deps({ ordered: true })
    const q = createRekordboxQueue(d)
    const create: QueueOp = { id: 'c', kind: 'edit', stamps: {}, edit: { kind: 'create', parentId: 'root', name: 'X', folder: false } }
    q.enqueue([track('t', '/m/a.wav')])
    q.enqueue([create])
    expect(createRekordboxQueue({ ...d, onChange: vi.fn() }).queuedOps().map((o) => o.id)).toEqual(['t', 'c'])
  })

  it('is odd from the moment a flush may write until its operations left the queue', async () => {
    const seen: number[] = []
    const d = deps({ ordered: true })
    const q = createRekordboxQueue(d)
    d.applyBatch.mockImplementation(async (_c, ops, ensureClosed) => {
      seen.push(q.flushGeneration())
      await ensureClosed()
      seen.push(q.flushGeneration())
      return applied(ops)
    })
    q.enqueue([rename])
    const before = q.flushGeneration()
    await q.apply(closed)
    expect(before % 2).toBe(0)
    expect(seen).toEqual([before, before + 1])
    expect(q.flushGeneration()).toBe(before + 2)
    expect(q.queuedOps()).toEqual([])
  })

  it('does not move when rekordbox stayed open and nothing could be written', async () => {
    const d = deps({ ordered: true })
    const q = createRekordboxQueue(d)
    d.applyBatch.mockImplementation(async (_c, _ops, ensureClosed) => {
      await ensureClosed()
      return { ok: false, reason: 'cancelled' }
    })
    q.enqueue([rename])
    const before = q.flushGeneration()
    await q.apply(async () => false)
    expect(q.flushGeneration()).toBe(before)
  })

  it('names the picks a queued track carries, and those a flush could not write', async () => {
    const d = deps({ ordered: true })
    const q = createRekordboxQueue(d)
    q.enqueue([track('t', '/m/a.wav', { wanted: [{ id: '3000', name: 'House' }], known: ['2000'] })])
    expect(q.state().filed).toEqual([{ path: '/m/a.wav', wanted: [{ id: '3000', name: 'House' }] }])
    d.applyBatch.mockResolvedValue({ ok: true, wrote: false,
      outcomes: [{ id: 't', applied: false, notices: [{ code: 'file-missing', track: 'a.wav' }] }] })
    const result = await q.apply(closed)
    expect(result.status === 'applied' && result.unfiled).toEqual([
      { path: '/m/a.wav', wanted: [{ id: '3000', name: 'House' }], base: ['2000'] },
    ])
  })

  it('keeps the ids assigned to an operation saved without them', () => {
    const d = deps({ ordered: true })
    const q = createRekordboxQueue(d)
    q.enqueue([{ id: 'c', kind: 'edit', stamps: {}, edit: { kind: 'create', parentId: 'root', name: 'X', folder: false } }])
    const rev = q.revision()
    q.assign(new Map([['c', { playlistId: '777' }]]))
    expect(createRekordboxQueue({ ...d, onChange: vi.fn() }).queuedOps()[0]).toMatchObject({ made: { playlistId: '777' } })
    expect(q.revision()).toBeGreaterThan(rev)
  })
  ```
  And one outside the describe, so the default stays pinned: the existing «keeps only the latest operation for one track…» is untouched and must still pass.
- [ ] Run red. Implement. Run green.
- [ ] Failing test in `rekordboxQueueIpc.test.ts`, `passes on the picks a flush could not write`: `appliedNotice` of an applied result with `unfiled` carries it. Run red, implement, run green.
- [ ] Set `ordered: true` on the rekordbox queue in `index.ts`. Run the other programs' queue tests (`programQueue.test.ts`, `traktor*Queue*.test.ts`, `serato*`, `engine*`, `virtualdj*` under `src/main`) to see them untouched.
- [ ] The three tsc, lint, the full suite under the lock.
- [ ] Commit: `Keep the rekordbox queue as a log in the order made, loading older files in the order they were applied`.

---

### Task 5: The replay

New. Replaces `queuedPlaylistOverlay.ts`, which stays in use until Task 7; its cases are ported here.

**Files:**
- Create: `src/main/queueReplay.ts`, `src/main/queueReplay.test.ts`

**Interfaces:**
- Consumes: `trackChange`, `editedTree`, `moveBefore`, `reorderedEntries`' rule, `settleSeparators`, `EditMade`, `TrackMade`.
- Produces:
  ```ts
  // An entry is a collection entry id, or `waitingEntry(path)` for a file a queued track op will add.
  export const waitingEntry = (path: string): string => `path:${path.normalize('NFC')}`
  export interface ReplayRow { linkId: string; entry: string; separator: boolean; live: boolean }
  export type Resolved = { entry: string } | 'twins' | null
  export interface ReplayInput {
    tree: SourceNode[]
    rows: ReadonlyMap<string, ReplayRow[]>                 // every live link, in order, of each playlist in playlistsNamed
    stamps: Readonly<Record<string, number>> | null        // the XML's node stamps; null without an XML
    refs: ReadonlyMap<string, Resolved[]>                  // edit op id → one per track of the edit
    tracks: ReadonlyMap<string, { entry: Resolved; fileThere: boolean }>   // track op id
    separator: string | null                               // the collection's own separator entry
    linkHomes: ReadonlyMap<string, string>                 // a recorded row id the library already holds → its playlist
    xmlOnly: ReadonlySet<string>                           // playlist ids the XML holds and the database does not
  }
  export interface ReplayOutcome { applied: boolean; reason?: RekordboxEditRefusal; notices: RekordboxQueueNotice[] }
  export interface ReplayResult {
    tree: SourceNode[]                     // queue-made nodes carry `waiting: true`; counts recomputed for touched playlists
    rows: Map<string, ReplayRow[]>
    gone: Set<string>                      // playlists the queue deletes
    outcomes: Map<string, ReplayOutcome>
  }
  // The ids whose rows the replay needs: every id an op names or makes, and every plain root playlist
  // whose name a track op asks for.
  export function playlistsNamed(ops: readonly QueueOp[], tree: readonly SourceNode[]): string[]
  export function replayQueue(input: ReplayInput, ops: readonly QueueOp[]): ReplayResult
  // The playlists of one entry once the queue is written, from the playlists the library gives it.
  export function membershipAfter(entry: string, base: readonly string[], result: ReplayResult): string[]
  ```
- Adds `waiting?: true` to `SourceNode` in `src/shared/types.ts`.
- Rules: exactly the writer's after Tasks 2 and 3, the `unmade` rule included. Per op, in order: stale stamp → skipped (`stale`, `edit-changed` or `playlist-changed`); otherwise the kind's rule from the spec, section 3. A track of an edit that resolves to nothing but whose first path is the path of a track op earlier in `ops` that inserts an entry resolves to `waitingEntry(path)`. A track op with a real entry and `add` does nothing. A track op with no entry and no file, or no facts, is refused as the writer refuses it. Counts are the distinct live non-separator entries, as the branch's `recounted` does.

**Steps:**

- [ ] Port every case of `queuedPlaylistOverlay.test.ts` to `queueReplay.test.ts`, with recorded ids in place of `queued:` ids and a `library(...)` helper that builds a `ReplayInput` from literals. Keep the names. Add:
  ```ts
  it('shows a track in the playlist its queued operation files it into, under the recorded row id', () => {
    const result = replayQueue(
      library({ rows: { '3000': [row('h1', '102')] }, tracks: { t1: { entry: { entry: '101' }, fileThere: true } } }),
      [trackOp('t1', { wanted: [{ id: '3000', name: 'House' }], known: [], made: { playlistIds: [null], linkIds: ['u0'] } })],
    )
    expect(result.rows.get('3000')).toEqual([row('h1', '102'), row('u0', '101')])
    expect(membershipAfter('101', [], result)).toEqual(['3000'])
  })

  it('shows a file the collection does not have yet as a waiting entry', () => {
    const result = replayQueue(
      library({ rows: { '3000': [] }, tracks: { t1: { entry: null, fileThere: true } } }),
      [trackOp('t1', { path: '/m/new.wav', facts: FACTS, wanted: [{ id: '3000', name: 'House' }], known: [],
        made: { playlistIds: [null], linkIds: ['u0'] } })],
    )
    expect(result.rows.get('3000')).toEqual([row('u0', waitingEntry('/m/new.wav'))])
  })

  it('does not show an untick as undone when the add was queued before it', () => {
    const result = replayQueue(
      library({ rows: { '3000': [] }, refs: { a1: [{ entry: '101' }] }, tracks: { t1: { entry: { entry: '101' }, fileThere: true } } }),
      [add('a1', '3000', [NIGHT], ['u0']), trackOp('t1', { wanted: [], known: ['3000'] })],
    )
    expect(result.rows.get('3000')).toEqual([])
    expect(membershipAfter('101', [], result)).toEqual([])
  })

  it('drops from the view what rekordbox changed since it was queued', () => {
    const result = replayQueue(
      library({ rows: { '3000': [] }, stamps: { '3000': 9 }, refs: { a1: [{ entry: '101' }] } }),
      [{ ...add('a1', '3000', [NIGHT], ['u0']), stamps: { '3000': 5 } }],
    )
    expect(result.rows.get('3000')).toEqual([])
    expect(result.outcomes.get('a1')).toMatchObject({ applied: false, reason: 'stale' })
  })

  it('marks a queue-made playlist as waiting and counts its tracks', () => {
    const result = replayQueue(
      library({ refs: { c1: [{ entry: '101' }] } }),
      [create('c1', 'root', 'Bolo', [NIGHT], { playlistId: '777', linkIds: ['u0'] })],
    )
    expect(result.tree.at(-1)).toEqual({ id: '777', name: 'Bolo', kind: 'playlist', count: 1, waiting: true })
  })

  it('finds by name the root playlist an earlier operation made, and makes none', () => { /* two track ops, one name */ })
  it('takes the playlists of a deleted folder out of every membership', () => { /* delete of 1000; membershipAfter('101', ['2000'], …) is [] */ })
  it('returns the tree it was given when nothing in the queue touches playlists', () => { /* cues op only: result.tree toBe input.tree */ })
  ```
- [ ] Run red (no module). Implement. Run green.
- [ ] The three tsc, lint, the full suite under the lock.
- [ ] Commit: `Replay the rekordbox queue over the library as the writer applies it`.

---

### Task 6: Load the replay's input, and pin the replay against the writer

New. This is the guard of «shown equals written». Where the two disagree, the writer is right unless the spec says otherwise; fix the replay, or the writer when the spec's rule is the one broken, and say which in the report.

**Files:**
- Create: `src/main/queueView.ts` (only `loadReplayInput` in this task), `src/main/queueAgreement.test.ts`
- Modify: `src/main/queueReplay.ts` or `src/main/rekordboxPlaylistWrite.ts` as the test demands

**Interfaces:**
- Consumes: `replayQueue`, `playlistsNamed`, `membershipAfter`, `applyRekordboxBatch`, `resolveEach`, `separatorFor`, `readRekordboxTree`, `nodeTimestamps`, `xmlNodeIds`.
- Produces, in `queueView.ts`:
  ```ts
  // Everything the replay needs, from one handle. The caller holds a read transaction around it.
  export function loadReplayInput(
    db: Db, collectionPath: string, ops: readonly QueueOp[], find: FindOptions,
    exists?: (path: string) => boolean,
  ): ReplayInput
  ```
  One rows query per playlist of `playlistsNamed` (the writer's own `links` query, exported from `rekordboxPlaylistEdit.ts` for this), one `resolveEach` per edit with tracks, one per track op.

**Steps:**

- [ ] Write `queueAgreement.test.ts`:
  ```ts
  // The library as both sides can be compared: the tree, the rows of every playlist, the playlists of every entry.
  function libraryOf(path: string): { tree: SourceNode[]; rows: Record<string, [string, string][]>; membership: Record<string, string[]> }

  function agree(name: string, ops: QueueOp[], fixture = ORGANISE_FIXTURE): void {
    it(name, async () => {
      const path = await collection(fixture)
      const db = openRekordboxDb(path, { readonly: true })
      const input = loadReplayInput(db, path, ops, TWIN_PATHS, () => true)
      db.close()
      const shown = replayQueue(input, ops)
      const result = await applyRekordboxBatch(path, ops, writeDeps())
      if (!result.ok) throw new Error(result.reason)
      const written = libraryOf(path)
      expect(treeOf(shown)).toEqual(withoutWaiting(written.tree))
      for (const [id, rows] of shown.rows) expect(liveRows(rows)).toEqual(written.rows[id] ?? [])
      for (const id of shown.gone) expect(written.rows[id]).toBeUndefined()
      for (const [entry, lists] of Object.entries(written.membership))
        expect(membershipAfter(entry, baseMembership[entry] ?? [], shown).sort()).toEqual(lists.sort())
      expect(result.outcomes.map((o) => [o.id, o.applied])).toEqual(ops.map((op) => [op.id, shown.outcomes.get(op.id)?.applied]))
    })
  }
  ```
  A waiting entry is compared by path: `libraryOf` maps an entry the batch inserted back to `waitingEntry(its path)`.
- [ ] The corpus, one `agree(...)` each: every kind of edit alone; add then move, reorder, remove and separator on the added rows; create in a queue-made folder, rename, nest, delete; the eight cases of the spec's section 9 that are sequences of ops (1, 2, 4, 5, 8); a track linked twice in the playlist (Factory's `102`) with a remove, a move and a reorder; separators at the start, at the end and twice in a row in an add and in a create; a playlist with a link whose entry is gone (extend the fixture in the test); the cloud-synced playlist (`4000`) as a target; a smart list with the name a by-name target asks for (extend the fixture); a stale stamp on an edit and on a track change; a recorded playlist id already taken and already made; a track op for a file the collection lacks, followed by an edit that files that file elsewhere; two track ops for one file with an edit between.
- [ ] Seeded sequences: a small generator that, from a seed, builds 12 ops by picking a kind and naming ids from the current replay result (so most ops are valid and a few are stale on purpose). Run `agree` for seeds 1 to 200. On a failure the test name carries the seed.
- [ ] Run. Every disagreement is a defect on one side: fix it, with a focused test in that side's own test file first. Typical ones to expect: counts of a playlist with a track linked twice; a remove that takes every link of a track; separators settled at the edges; the order of a by-name make among root nodes.
- [ ] Mutation check: change one rule in the replay (drop the «already there» skip in an add) and see the corpus fail. Restore.
- [ ] The three tsc, lint, the full suite under the lock.
- [ ] Commit: `Hold the replay of the rekordbox queue to what the writer writes, over a corpus and seeded sequences`.

---

### Task 7: The three reads answer from the replay, on one side of every flush

Replaces the branch's read layer. Deleted here: `src/main/queuedPlaylistOverlay.ts`, `src/main/queuedPlaylistOverlay.test.ts`, `src/main/queuedPlaylistRead.ts`, `src/main/queuedPlaylistRead.test.ts`, `src/main/rekordboxQueuePlaceholders.test.ts`; the `queuedRows` read and its test in `rekordboxReads.ts`; `rekordboxQueuedRows`, `rekordboxStamp` and the `makersQueued` check in `rekordboxPlaylistsIpc.ts` with their tests; `settledTrack` and the describe «a track operation naming a queued playlist» in the queue; `XmlDraft.placeholders`, `resolvedEdit`, `remember`, `namesQueued`, `queuedLinkId` and `queuedPlaylistId` in the writer. After this task main imports nothing from `shared/queuedIds.ts`.

**Files:**
- Modify: `src/main/queueView.ts`, create `src/main/queueView.test.ts`
- Create: `src/main/queueRead.ts`, `src/main/queueRead.test.ts`
- Modify: `src/main/rekordboxReads.ts` (`READS.queueView`), `src/main/rekordboxPlaylistsIpc.ts`, `src/main/index.ts` (the rekordbox entry of `registerDjIpc`, near line 1902), `src/main/rekordboxPlaylistWrite.ts`, `src/main/rekordboxQueue.ts`, `src/main/rekordboxQueueOps.ts`
- Delete: the files named above

**Interfaces:**
- Produces, in `queueView.ts`:
  ```ts
  export type QueueAsk =
    | { kind: 'tree' }
    | { kind: 'playlist'; id: string }
    | { kind: 'membership'; paths: string[] }
  export interface QueueViewArg { ops: QueueOp[]; revision: number; ask: QueueAsk }
  export type QueueViewAnswer = SourceNode[] | SourcePlaylistEntry[] | Record<string, string[]>
  // Memoised per (collection file state, XML file state, revision). `load` is the seam the tests count.
  export function createQueueView(load?: typeof loadReplayInput): (
    path: string, key: string | undefined, arg: QueueViewArg,
  ) => QueueViewAnswer
  ```
  - `tree`: the replay's tree.
  - `playlist`: for a playlist the queue does not touch, the plain read. Otherwise the replay's live rows as `SourcePlaylistEntry`: a row the library had keeps the entry `readRekordboxPlaylistWithPreview` gave it; a row the queue brings gets its entry from `readEntriesOfContent`, or, for a waiting entry, `{ path, separator: false, meta: { title, artist }, preview: { title, artist, durationSec } }` from the track op's `meta` and `facts`, with no `contentId`. Each carries the recorded `linkId`. Special lists (All tracks, Recently added, Matching, smart lists) are the plain read.
  - `membership`: each path's entry from the memoised `membership` snapshot's finder, else the waiting entry of a queued track op with that NFC path; then `membershipAfter`.
  - The whole build runs between `BEGIN` and `COMMIT` on the read-only handle.
- Produces, in `rekordboxReads.ts`: `READS.queueView`, arg `QueueViewArg`, run by a module-level `createQueueView()`.
- Produces, in `queueRead.ts`:
  ```ts
  export interface QueueReadDeps {
    queue: Pick<RekordboxQueue, 'queuedOps' | 'flushGeneration' | 'revision' | 'settled' | 'assign'>
    view: (arg: QueueViewArg) => Promise<QueueViewAnswer>
    freeIds: (count: number, avoid: string[]) => Promise<string[]>
    allowMedia?: (paths: string[]) => void
  }
  export function readThroughQueue<R extends DjReadMain>(read: R, deps: QueueReadDeps): R
  ```
  Each of `tree`, `playlist` and `membership`: wait for `queue.settled()` while the generation is odd; take the generation and the ops; with no edit or track op among them, return the plain read; give ids to ops saved without them (`freeIds`, `editMade`/`trackMade`, `queue.assign`) and take the ops again; ask the view; return the answer when the generation is the same, else go round again. `playlist` answers pass through `allowMedia` as the plain read's do.
- Wiring in `index.ts`: `read: readThroughQueue(readFollowingQueue(rekordboxRead(...), () => queuedMovesOf('rekordbox')), { queue: rekordboxQueue, view, freeIds, allowMedia })`, with the membership of the view wrapped by `membershipFollowingQueue` so a file whose repoint waits is still asked by the file the library lists.

**Steps:**

- [ ] Failing tests in `queueRead.test.ts` (a fake queue with settable `ops`, `generation`, and a `settled` promise; `read` and `view` are `vi.fn`):
  ```ts
  it('is the plain read, and asks the worker nothing more, while nothing is queued', async () => {
    const { read, deps } = setup({ ops: [] })
    await readThroughQueue(read, deps).tree()
    await readThroughQueue(read, deps).playlist('3000')
    await readThroughQueue(read, deps).membership(['/m/a.wav'])
    expect(deps.view).not.toHaveBeenCalled()
    expect(deps.freeIds).not.toHaveBeenCalled()
    expect(read.tree).toHaveBeenCalledTimes(1)
  })

  it('is the plain read while only cues, comments and Matching wait', async () => { /* same, ops: [cuesOp, matchOp] */ })

  it('asks again when a flush began or ended while the view was read', async () => {
    const { read, deps, queue } = setup({ ops: [add('a1', '3000', [NIGHT], ['u0'])] })
    deps.view
      .mockImplementationOnce(async () => { queue.generation += 2; queue.ops = []; return STALE_TREE })
      .mockResolvedValueOnce(FRESH_TREE)
    read.tree.mockResolvedValue(FRESH_TREE)
    expect(await readThroughQueue(read, deps).tree()).toBe(FRESH_TREE)
  })

  it('waits for a flush that is writing before it reads', async () => {
    const { read, deps, queue } = setup({ ops: [add('a1', '3000', [NIGHT], ['u0'])] })
    queue.generation = 1
    let done = false
    const asked = readThroughQueue(read, deps).tree().then(() => { done = true })
    await Promise.resolve()
    expect(deps.view).not.toHaveBeenCalled()
    expect(done).toBe(false)
    queue.generation = 2
    queue.ops = []
    queue.settle()
    await asked
    expect(read.tree).toHaveBeenCalledTimes(1)
  })

  it('gives ids once to operations saved without them, and shows them from then on', async () => {
    const { read, deps, queue } = setup({ ops: [create('c1', 'root', 'Bolo')] }) // no made
    deps.freeIds.mockResolvedValue(['777'])
    await readThroughQueue(read, deps).tree()
    expect(queue.assign).toHaveBeenCalledWith(new Map([['c1', { playlistId: '777' }]]))
    expect(deps.view.mock.calls[0][0].ops[0].made).toEqual({ playlistId: '777' })
  })
  ```
- [ ] Failing tests in `queueView.test.ts` (real fixture in a temp dir, `createQueueView(counted)` where `counted` wraps `loadReplayInput` in a `vi.fn`):
  ```ts
  it('replays once for the tree, the open playlist and the field asked one after another', async () => {
    const path = await collection()
    const load = vi.fn(loadReplayInput)
    const view = createQueueView(load)
    const ops = [add('a1', '3000', [NIGHT], ['u0'])]
    view(path, undefined, { ops, revision: 4, ask: { kind: 'tree' } })
    view(path, undefined, { ops, revision: 4, ask: { kind: 'playlist', id: '3000' } })
    view(path, undefined, { ops, revision: 4, ask: { kind: 'membership', paths: [NIGHT.paths[0]] } })
    expect(load).toHaveBeenCalledTimes(1)
    view(path, undefined, { ops, revision: 5, ask: { kind: 'tree' } })
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('shows the same queued add in the playlist, in its count and in the field', async () => {
    const path = await collection()
    const view = createQueueView()
    const ops = [add('a1', '3000', [NIGHT], ['u0'])]
    const rows = view(path, undefined, { ops, revision: 1, ask: { kind: 'playlist', id: '3000' } }) as SourcePlaylistEntry[]
    expect(rows.map((r) => r.linkId)).toEqual(['h1', 'h2', 'u0'])
    expect(rows[2].preview?.title).toBe('Night Train')
    const tree = view(path, undefined, { ops, revision: 1, ask: { kind: 'tree' } }) as SourceNode[]
    expect(tree.find((n) => n.id === '3000')?.count).toBe(2)
    expect(view(path, undefined, { ops, revision: 1, ask: { kind: 'membership', paths: [NIGHT.paths[0]] } }))
      .toEqual({ [NIGHT.paths[0]]: expect.arrayContaining(['2000', '3000']) })
  })

  it('answers the field for a file the collection does not have yet', async () => { /* track op with facts; membership of its path is its target */ })
  it('reads a playlist the queue does not touch as the library has it, with its previews', async () => { /* equals readRekordboxPlaylistWithPreview */ })
  it('leaves All tracks and Recently added as the library has them', async () => { /* track op waiting; ALL_TRACKS_ID rows unchanged */ })
  ```
- [ ] Run red. Implement `createQueueView`, `READS.queueView`, `readThroughQueue`. Run green.
- [ ] Wire `index.ts`. Delete everything named at the top of this task and the tests of what was deleted. `rekordboxQueueMade.test.ts`, `rekordboxQueueOrder.test.ts` and `queueAgreement.test.ts` already hold the writer's cases; check each `it` of `rekordboxQueuePlaceholders.test.ts` has its counterpart there before deleting it, and port any that has none.
- [ ] `grep -rn "queuedIds" src/main` must print nothing.
- [ ] The three tsc, lint, the full suite under the lock.
- [ ] Commit: `Answer the rekordbox tree, playlist and membership from one replay of the queue, never across a flush`.

---

### Task 8: The playlists field stages a change, and agrees with the list

Builds on the renderer. Behind `SOURCE_PROGRAMS[library].stagesChanges`, true for rekordbox alone.

**Files:**
- Modify: `src/renderer/src/lib/sourcePrograms.ts` (`stagesChanges` on `SourceProgram`, set for the five programs)
- Modify: `src/renderer/src/lib/rekordboxPlaylists.ts`, `src/renderer/src/lib/rekordboxPlaylists.test.ts`
- Modify: `src/renderer/src/hooks/useRekordboxQueue.ts` (`onUnfiled`), `src/renderer/src/hooks/useRekordboxQueue.test.tsx`
- Modify: `src/renderer/src/App.tsx` (near line 1303), `src/renderer/src/App.test.tsx`

**Interfaces:**
- Consumes: `RekordboxQueueState.filed`, `RekordboxQueueApplied.unfiled` from Task 4; the membership that now comes from the replay.
- Changes, in `lib/rekordboxPlaylists.ts`:
  ```ts
  // With stagesChanges: (membership now − (base − targets)) + (targets − base), each id once.
  // A staged add whose id is not among `options` is left out. Without stagesChanges: as today.
  export function effectivePlaylists(track, membership, options, library?): RekordboxPlaylistTarget[] | undefined
  // With stagesChanges: targets = next as given (ids kept), base = membership[path] ?? [].
  // Without: as today (base pinned to the first one).
  export function playlistsEdit(track, membership, next, library?): PlaylistsEdit
  export function restagePlaylists(
    tracks: TrackItem[], unfiled: RekordboxQueueUnfiled[], library?: PlaylistLibrary,
  ): TrackItem[]   // sets { targets: wanted, base } on the track of each path that has no pick now
  ```
- Changes: `useRekordboxQueue` takes `onUnfiled?: (unfiled: RekordboxQueueUnfiled[]) => void` as its last parameter and calls it from `announce`. `App` clears picks when `rekordboxQueue.state.filed` names them (`clearWrittenPlaylists(prev, filed)`) and restages on `onUnfiled`.
- Deletes: the `isQueuedId` mapping in `playlistsEdit` and its test «stages a queue-made playlist by its name».

**Existing assertions this task changes.** The test of `playlistsEdit` that pins `base` to the first membership, for rekordbox: it becomes «stores the change against the membership now». What the app stops doing: remembering what the track was in when the field was first touched. The same test stays as it is for Traktor (pass `'traktor'`).

**Steps:**

- [ ] Failing tests in `rekordboxPlaylists.test.ts`:
  ```ts
  const OPTIONS = [
    { id: '3000', name: 'House', path: '' },
    { id: '2000', name: 'Factory', path: 'COMBOS' },
    { id: '777', name: 'Bolo', path: 'Sets' }, // queue-made, inside a folder
  ]
  const staged = (targets: RekordboxPlaylistTarget[], base: string[]) =>
    ({ ...TRACK, playlists: { rekordbox: { targets, base } } })

  it('shows what the track is in now plus the ticks staged, minus the unticks staged', () => {
    const track = staged([{ id: '3000', name: 'House' }], ['2000']) // +House, −Factory
    const now = { [PATH]: ['2000', '777'] }                           // Bolo arrived since
    expect(effectivePlaylists(track, now, OPTIONS)?.map((t) => t.id)).toEqual(['777', '3000'])
  })

  it('shows a ticked queue-made playlist once, under its id, and offers it no more', () => {
    const track = staged([{ id: '777', name: 'Bolo' }], [])
    const value = effectivePlaylists(track, { [PATH]: [] }, OPTIONS) ?? []
    expect(value).toEqual([{ id: '777', name: 'Bolo' }])
    expect(matchingOptions(OPTIONS, 'bolo', value)).toEqual([])
  })

  it('stores the change against the membership now, keeping the id of every target', () => {
    const track = staged([{ id: '3000', name: 'House' }], [])
    const now = { [PATH]: ['2000'] }
    const next = [{ id: '2000', name: 'Factory' }, { id: '3000', name: 'House' }, { id: '777', name: 'Bolo' }]
    expect(playlistsEdit(track, now, next).playlists?.rekordbox).toEqual({ targets: next, base: ['2000'] })
  })

  it('unticks for good a playlist the track is in now, whatever the first base was', () => {
    const track = staged([{ id: '3000', name: 'House' }], [])   // staged before the track was in Factory
    const now = { [PATH]: ['2000'] }
    const shown = effectivePlaylists(track, now, OPTIONS) ?? []  // Factory, House
    const after = { ...track, ...playlistsEdit(track, now, shown.filter((t) => t.id !== '2000')) }
    expect(effectivePlaylists(after, now, OPTIONS)?.map((t) => t.id)).toEqual(['3000'])
  })

  it('stops showing a staged tick whose playlist is gone', () => {
    const track = staged([{ id: '999', name: 'Lost' }], [])
    expect(effectivePlaylists(track, { [PATH]: [] }, OPTIONS)).toEqual([])
  })

  it('keeps showing only the staged set for a program that does not stage changes', () => {
    const track = { ...TRACK, playlists: { traktor: { targets: [{ id: 'a', name: 'A' }], base: ['b'] } } }
    expect(effectivePlaylists(track, { [PATH]: ['b', 'c'] }, TRAKTOR_OPTIONS, 'traktor')).toEqual([{ id: 'a', name: 'A' }])
  })

  it('stages again the pick of a track a flush could not file', () => {
    const [track] = restagePlaylists([TRACK], [{ path: PATH, wanted: [{ id: '3000', name: 'House' }], base: ['2000'] }])
    expect(track.playlists?.rekordbox).toEqual({ targets: [{ id: '3000', name: 'House' }], base: ['2000'] })
  })
  ```
- [ ] Run red. Add `stagesChanges`, implement. Run green, with the bulk tests (`bulkPlaylistState`, `withTarget`) of the same file.
- [ ] Failing test in `App.test.tsx`, `keeps the playlists of a converted track ticked from the queue once its pick is filed`: a track with a staged pick; the queue state arrives with `filed` naming it; the membership mock now answers the playlist; the field (`data-testid` of the rekordbox playlists field chips, as the neighbouring tests select them) still shows the playlist, and the track no longer holds `playlists.rekordbox` (assert through what the next conversion sends, as the neighbouring tests do). And `stages the pick again when the flush could not file the track`. Run red, implement in `App.tsx` and `useRekordboxQueue.ts`, run green.
- [ ] The three tsc, lint, the full suite under the lock (the Traktor, Engine, Serato and VirtualDJ field tests included).
- [ ] Commit: `Show in the playlists field what the track is in plus the change staged, and hand the pick to the queue when it is filed`.

---

### Task 9: The tree and the open playlist need no timer

Replaces the branch's renderer handling. Deleted here: `QUEUED_GRACE_MS`, `arriving`, `renamePlaylist` (from `SourceBrowser` too) and the `isQueuedId` branch in `useSourceBrowser.ts`; the `renamePlaylist` loop in `App.tsx`'s `noteSessionCreated` and the `queuedPlaylistId` import; `src/shared/queuedIds.ts` and `src/shared/queuedIds.test.ts`; the tests of the grace and of the rename in `useSourceBrowser.test.tsx` and `App.test.tsx`.

**Files:**
- Modify: `src/renderer/src/hooks/useSourceBrowser.ts`, `src/renderer/src/hooks/useSourceBrowser.test.tsx`
- Modify: `src/renderer/src/App.tsx`, `src/renderer/src/App.test.tsx`
- Delete: `src/shared/queuedIds.ts`, `src/shared/queuedIds.test.ts`

**Interfaces:**
- Consumes: `SourceNode.waiting` from Task 5.
- Behaviour: the effect that closes an open playlist the tree no longer holds remembers, in a ref, whether the open playlist's node was `waiting` the last time the tree held it. When the node leaves the tree: it closes at once; `onPlaylistGone` is called only when the node was not waiting and Surco did not remove it (`takeOwnRemoval`), as today.

**Existing assertions this task deletes.** «Keep a queued playlist open through a tree read that holds neither it nor the real one» and «keeps a playlist made while rekordbox was open on screen when the queue gives it its real id»: the situations cannot arise (the id does not change, and Task 7 makes the tree read consistent). What the app stops doing: waiting 3 s before closing a playlist that left the tree.

**Steps:**

- [ ] Failing tests in `useSourceBrowser.test.tsx`:
  ```ts
  it('keeps a waiting playlist open when the queue is written, with no rename', async () => {
    tree.mockResolvedValue([{ id: '777', name: 'Bolo', kind: 'playlist', count: 1, waiting: true }])
    const { result } = renderBrowser()
    // select rekordbox and open 777, as the neighbouring tests do
    tree.mockResolvedValue([{ id: '777', name: 'Bolo', kind: 'playlist', count: 1 }])
    await refetchTree()
    expect(result.current.playlist?.id).toBe('777')
    expect(onPlaylistGone).not.toHaveBeenCalled()
  })

  it('closes a waiting playlist at once and says nothing when it leaves the tree', async () => {
    vi.useFakeTimers()
    // open 777 (waiting), then the tree comes back without it (the queue was discarded)
    await refetchTree()
    expect(result.current.playlist).toBeNull()   // no timer was advanced
    expect(onPlaylistGone).not.toHaveBeenCalled()
  })

  it('still tells when a playlist rekordbox had is deleted there', async () => { /* not waiting → onPlaylistGone('House', 'rekordbox') */ })
  ```
- [ ] Run red (the second fails: the branch waits 3 s; the first passes or fails depending on the rename test it replaces). Implement, delete what is listed. Run green.
- [ ] `grep -rn "queuedIds\|QUEUED_GRACE\|renamePlaylist\|isQueuedId" src` must print nothing.
- [ ] The three tsc, lint, the full suite under the lock.
- [ ] Commit: `Close and keep open playlists by what the tree holds, without a grace timer or a rename`.

---

### Task 10: The eight cases, end to end, and the gates

New test, no product code unless a case fails.

**Files:**
- Create: `src/main/queueCases.test.ts`

**Interfaces:**
- Consumes: `createRekordboxQueue` with `ordered: true` and a memory store, `applyRekordboxBatch` as its `applyBatch`, `createQueueView`, `readThroughQueue`, the fixture in a temp dir. No mocks of Surco's own code except `isRekordboxRunning`.

**Steps:**

- [ ] One test per case of the spec's section 9, each in three parts: queue the ops with rekordbox «open»; read the tree, the playlist and the membership through `readThroughQueue` and keep them; «close» rekordbox, apply, read again; assert the two readings are equal (ignoring `waiting`) and the specific fact of the case.
  ```ts
  it('1. a track ticked into a queue-made playlist inside a folder lands in that playlist', async () => {
    const { queue, read, path } = await setup()
    queue.enqueue([create('f1', 'root', 'Sets', { playlistId: '700' }, true)])
    queue.enqueue([create('c1', '700', 'House', { playlistId: '777' })])
    queue.enqueue([trackOp('t1', { contentId: '101', wanted: [{ id: '777', name: 'House' }], known: [] })])
    const before = await snapshot(read, ['777', '3000'], [NIGHT.paths[0]])
    expect(before.membership[NIGHT.paths[0]]).toEqual(expect.arrayContaining(['777']))
    expect(before.membership[NIGHT.paths[0]]).not.toContain('3000')
    await queue.apply(async () => true)
    expect(withoutWaiting(await snapshot(read, ['777', '3000'], [NIGHT.paths[0]]))).toEqual(withoutWaiting(before))
    expect(query(path, 'SELECT count(*) AS n FROM djmdPlaylist WHERE ParentID = ? AND Name = ?', 'root', 'House')[0]).toEqual({ n: 1 })
  })
  ```
  2: create, rename, track op naming the id → one playlist, new name, the track in it, the same before and after. 3 is a renderer fact, pinned in Task 8; here assert the tree holds `777` once before and once after. 4: create applied in one flush, track op queued and applied in the next. 5: add edit, then a track op that unticks it → not in the playlist before or after, and no notice. 6: start `read.tree()` while `applyBatch` is held open on a promise after `ensureClosed`; release; the answer holds `777` exactly once. 7 is a renderer fact, pinned in Task 9; here assert a delete of `777` queued after its create leaves the tree without it before and after and writes nothing (`wrote` false is not required; no playlist named Bolo is). 8: track op naming an id nothing makes → the membership does not show it and the applied result carries `playlist-gone`.
- [ ] A ninth: `a queue file from a released version writes what it wrote before`: a version 2 store with `[track naming Makina 2, create Makina 2]` and no `made`; apply; one playlist named Makina 2 holding the track.
- [ ] A tenth: `costs nothing while nothing is queued`: with an empty queue, `readThroughQueue` calls the plain reads and `view` is never called (a spy on `createQueueView`'s result).
- [ ] Run. A red case is a defect in an earlier task: fix it there, test first.
- [ ] The three tsc, lint, the full suite under the lock. Then, from the repository root of the worktree, the CI steps: desktop and web lint, `tsc --build`, web build.
- [ ] Commit: `Pin the eight cases of the visible rekordbox queue from the gesture to the collection`.
- [ ] Run the `/code-review` skill on `main..cola-rekordbox`. Fix what it finds, each with its test. Do not merge: the branch stays until Vicent has tried it in the app on a copy of the collection.

## What to check by hand before the merge (for Vicent, on a copy of `master.db`, never the real one)

With rekordbox open: drag a track to a playlist in the player and see it there; make a playlist inside a folder, rename it, tick it in the editor for a track not yet converted, convert; untick a waiting add; delete an open waiting playlist. Close rekordbox and see nothing move on screen except the pill going away. Open rekordbox and see the same playlists and rows.
