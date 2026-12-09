# What waits for rekordbox is shown at once, and is exactly what gets written

Date 07/12/2026. Branch `cola-rekordbox`. Plan in `docs/superpowers/plans/2026-12-07-cola-rekordbox-visible.md`.

## Open for the owner

These change what the DJ sees, so they are Vicent's. Each has my recommendation, and the plan is written for the recommended answer.

1. **A track converted while rekordbox is open shows in its playlists before rekordbox has it.** The conversion's picks wait in the queue, and by the rule «anything that will be written is shown» the track must appear as a row of those playlists at once. That row has a title, an artist and a duration but no waveform, cover or analysis, because rekordbox has no entry for it yet. It does not appear in «All tracks» or «Recently added», and their counts do not move, until rekordbox closes. Recommendation: yes to the row in its playlists, and leave «All tracks» and «Recently added» as they are (the pill of `esperan-a-rekordbox` is the place that counts tracks being added).
2. **No mark on what waits.** A playlist or row that waits looks like any other, and the queue pill stays the only sign that something is pending. The reads carry a `waiting` flag on queue-made playlists, so a mark can be added later without touching main. Recommendation: no mark.
3. **The playlists field of a track with picks not yet converted shows the truth plus the picks, not the picks alone.** Today, once a pick is staged, the field shows only the staged set and ignores what happens to the track afterwards in the list or in rekordbox, and the write later says «playlist-changed» about what the field never showed. In this design the field shows the playlists the track is in now (library plus queue), plus the ticks staged, minus the unticks staged. The «playlist-changed» notice then only fires for a real conflict (rekordbox changed that playlist since the pick). Recommendation: yes, for rekordbox only.
4. **Unticking a playlist whose add still waits takes the add back.** Today the tick goes and a toast says the add will land anyway when rekordbox closes. With this design the waiting row has an id of its own, so the untick queues its removal and nothing lands. The toast is no longer shown for rekordbox. Recommendation: yes.

## Why

While rekordbox is open Surco cannot write its library, so playlist edits wait in a queue and are written when it closes. Vicent, verbatim: «estoy arrastrando una pista a una playlist en el reproductor, con rekordbox abierto, y no se añade… debería aparecer, hacer optimistic update, y sincronizarse cuando se cierre rekordbox». And when told the current attempt had loose ends: «no quiero dejar nada flojo, tenemos que salir con un producto potente».

The attempt on this branch shows queued edits, but three reviews in a row each found important defects. They are not eight unrelated bugs. They come from four decisions in the structure, and this design changes those decisions instead of patching their effects.

## What the code does today, and where it breaks

### Why `opRank` exists

`applyRekordboxBatch` sorts the planned ops by `opRank` (rekordboxQueueOps.ts) before writing each in its own savepoint. The order came from the first spec (`2026-10-18-llevar-a-rekordbox-design.md`: «altas de pista, playlists nuevas, enlaces, renombrados, cues, borrados») and was changed once.

| Rank | Ops | What the rank protects | Still needed in queue order? |
|---|---|---|---|
| -1 | `create` | Commit 382a37498: a track op that names a new playlist by name and a tree create of the same name make one playlist, because the create runs first and the track op then finds it at the root. | Only for a queue file saved before this design. New ops reach the same result by order (see Order). |
| 0 | track | A new collection entry exists before anything else in the batch. In practice nothing depends on it: cues, comments and Matching ops carry the id of an entry that already exists, and an edit's tracks are resolved on the read-only handle before the write starts. | No. |
| 1 | tags, comment | «After new tracks land.» Same remark. | No. |
| 2 | `add`, `move`, `reorder`, `remove`, `insertSeparator`, Matching | Between creates and deletes. | No. |
| 3 | `rename`, `moveNode` | After links, before deletes. | No. |
| 4 | cues | After track adds. | No. |
| 5 | `delete` | The test «applies links before deletes whatever order the queue holds them in»: an add queued after a delete of the same playlist is still «applied» instead of refused. | No. The UI cannot add to a playlist it no longer shows. |

Among edit ops, rank order and the DJ's order give the same library for every sequence the UI can produce, because the ranks only move ops that commute. That is why the overlay could be «replayed in the writer's order» for edits. The rank only changes the result where track ops meet edits.

### Track ops and edit ops are two models

- An **edit op** is a gesture: one drop, one menu choice. It is appended to the queue in the order made and names playlists and rows by id.
- A **track op** is a wish for one file: «be in the collection, and be in these playlists». It is built at the end of a conversion run (`trackOpsFromRun`) from what the editor's playlists field staged on the track, as a wanted set plus `known`, the playlists the track was in when the field was first touched. The writer adds `wanted − current` and removes `current − wanted` when the playlist is in `known`, and raises «playlist-changed» for the rest. The queue keeps one track op per path and replaces it in place, so its position is the time of the first conversion, not of the last.
- The playlists field has two modes. For a track that already has a copy in rekordbox, a tick is sent at once as an edit op (`useCopyPlaylistEdits`). For any other track, a tick is staged on the track (`playlists.rekordbox = { targets, base }`) and becomes a track op when the track is converted.

### How the queue is persisted

`rekordbox-queue.json` holds `{ version: 2, queues: [{ collection, repoints, ops, halted? }] }`. Version 1 (one queue at the top level) is read as that collection's queue. An unreadable file is renamed `.unreadable` and the queue starts empty. The queue module is shared by the five programs.

### How the renderer learns of a flush

`useRekordboxQueue` listens to `dj:cueQueueChanged` (the state, on every change) and `dj:cueQueueApplied` (the result of a flush: counts, notices, `written`, `created`). On an applied result it invalidates the tree, the open playlist, the membership and the collection queries. `created` maps an op id to the id rekordbox gave the playlist, and the renderer uses it to rename the open playlist from `queued:<op>` to the real id.

### What the membership read is for

`dj.membership(paths)` answers «which playlists is each of these files in». It feeds the editor's playlists field (single and bulk), the base of a staged pick, the lock on playlists a program cannot take a track out of, and the copy of playlists to a new version of a track. It is asked with `staleTime: Infinity` and invalidated on focus, on every edit and on every flush. In main it is a snapshot of the whole collection memoised per state of the file.

### The four root causes

The brief named three. The code confirms them and adds a fourth.

- **(a) Identity.** A placeholder (`queued:<op>`) means something only inside the batch that holds its maker. Track ops give it up for a name at two places (`settledTargets` at enqueue, `playlistsEdit` in the renderer), and names resolve only at the root. Defects 1, 2, 3, 4 and 8.
- **(b) Order.** The writer applies by rank, the DJ acted in queue order, and a track op is replaced in place. Any view of «what will be written» has to second-guess the sort. Defects 2 and 5.
- **(c) Atomicity.** A reader cannot tell which side of a flush it read, and because ids change at the flush, the renderer cannot tell a renamed playlist from a deleted one without a timer. Defects 6 and 7.
- **(d) One wish in two places.** Correction to the brief: the track op is a full set computed against a view that did not include the queue, with a base pinned when the field was first touched, and the same wish lives on the track and in the queue at once until the flush. No overlay can order such an op against the edits around it. This is what sank the membership overlay (defect 5), more than the matching by path.

## Goals

1. Every playlist edit made while rekordbox is open is on screen at once, in the tree, in the open playlist, in the counts and in the editor's playlists field, and is written when rekordbox closes.
2. What is on screen while the queue waits is what the writer will write, op for op, including the ops it will refuse.
3. A queue-made playlist or row has one id for good: before the write, after it, across restarts and across flushes.
4. A read never mixes the two sides of a flush. The renderer needs no timer.
5. The editor's playlists field agrees with the list in every case.
6. Nil cost while nothing is queued.

## Non-goals

- **Traktor, Serato, VirtualDJ and Engine DJ stay exactly as they are**: their queues keep the rank order and keep one track op per file, and their reads show the library alone. What each would need to join:
  - Traktor names a row `uuid:index:key` and Serato and VirtualDJ `index:…`. A position is not an identity: a queued move shifts every later row's name. Each would need a stable row name first (for Traktor, the entry's `PRIMARYKEY` plus its occurrence number; for Serato and VirtualDJ, the path plus its occurrence number), a writer that resolves such names at its place in the queue, and a replay of its own.
  - Serato crates are named by their path in the tree (`Parent%%Child`), so a rename or a move changes the id. It would need an id that survives a rename (the op that made the crate, or a side table).
  - Engine DJ was not read for this design. Its playlist and row ids come from its own database and it would need the same question answered as rekordbox here: can Surco choose them ahead of the write.
- «All tracks», «Recently added» and the collection counts do not show a track before rekordbox has it (open item 1).
- No new notice at the moment rekordbox changes a playlist that has edits waiting. The notice comes at the flush, as today.
- The session builder keeps opening its playlist when the queue is written. With permanent ids it could open it at once. That is a follow-up, not needed for anything here to be correct.
- No change to cue, tag, comment or Matching ops beyond keeping their place in the queue.

## Anti-goals

- **Something shown that will not be written.** If the writer will refuse an op, the view must not show it.
- **Something written that was not shown.** No op may land in a playlist, or make a playlist, that the view did not show.
- **A queue on disk misread.** A queue saved by any released version loads and writes the same library it would have written before, with a test for each format.
- **A real library touched in tests.** Synthetic fixtures in temporary directories only.
- A second playlist with the same name made by accident (defects 1 and 2), and a track filed into a playlist of the same name (defect 1).
- A wall-clock wait anywhere in the path from a flush to the screen.
- Any work in the main thread that grows with the collection.

## Constraints

- rekordbox ids: a playlist id is a decimal number below 2^28 and at least 100 (`randomPlaylistId`, pyrekordbox's rule), unique in `djmdPlaylist` and, as hexadecimal, among the nodes of `masterPlaylists6.xml`. A playlist row id is a UUID (`insertLink`, measured on 9432 links). Surco already makes both itself at write time. Nothing in rekordbox's rules says when an id is drawn.
- rekordbox wins conflicts: an op on a playlist whose XML `Timestamp` moved since the op was queued is refused with a notice. That stays.
- A batch with nothing to write never asks the DJ to close rekordbox. That stays.
- One transaction per batch, a savepoint per op, backups first. That stays.
- Reads run in the worker. Main only passes messages.
- The queue module, `TrackOp` and `EditOp` are shared with four other programs. Every change is optional or behind a switch that only rekordbox turns on.
- Never raise a cache namespace and never force a reanalysis.

## Approaches

### A. Keep placeholders, persist the map, teach the overlay the ranks

Keep `queued:<op>` ids. Persist a placeholder to real id map in the queue file so a late track op can resolve a maker already written. Keep the rank sort and make the overlay order track ops the way the writer does. Carry a generation with every read so the renderer can tell a rename from a delete.

- For: the smallest change to the writer.
- Against: the map has no natural lifetime. A staged pick can sit on a track for days and name a placeholder whose op is long gone, so the map can never be pruned safely, and every reader of an id (the field, the session, undo) needs it. The id still changes at the flush, so every piece of renderer state that holds one needs a rename path and a way to wait for it. Root cause (d) is untouched: a full-set track op replaced in place cannot be ordered against edits whatever the overlay does. This is the road the last three reviews were on.

### B. Ids chosen when the op is queued, a queue applied in the order made, one replay (chosen)

Draw the real rekordbox ids when the op enters the queue and have the writer use them. Apply the queue in the order it holds. Turn the track op's playlists into a change (adds and removes) applied at its place. Compute the view with one pure replay of the queue over the library, used by the tree, the playlist rows and the membership alike, and pin «replay equals writer» with a differential test.

- For: an id never changes, so there is no map, no rename, and a flush is invisible on screen when nothing is refused. Order has one definition. The field and the list read the same replay, so they cannot disagree. Late ops, renames and folders stop being special cases.
- Against: the writer's order changes, which inverts two existing assertions (named in the plan). A reserved playlist id can, in theory, be taken by rekordbox before the write (see Failure handling). The replay and the writer remain two implementations, held together by a test instead of by the type system.

### C. One implementation: the writer writes the difference the replay computed

Replay the queue in memory inside the transaction and write the difference between the library and the result.

- For: «shown equals written» literally by construction.
- Against: it replaces a writer measured against real collections (one change number per gesture, renumbering only the rows that moved, the XML timestamps) with a new one, in the one library the DJ cannot rebuild. Per-op savepoints, per-op outcomes and per-op notices would all have to be rebuilt on top. The risk is out of proportion to what the differential test of B buys for far less.

A fourth idea, applying the queue to a private copy of `master.db` and reading the copy, was dropped early: it copies hundreds of megabytes on every queue change and goes stale the moment rekordbox writes.

## The design

### 1. Identity: ids are chosen when the op is queued

My call. An op records the ids of everything it makes, in a new optional field `made`, and the writer uses them as the real ids.

- `EditOp.made = { playlistId?, linkIds? }`. `playlistId` is the id of the playlist or folder a `create` makes. `linkIds` has one UUID per track of an `add` or a `create`, in the same positions as `tracks` (so a track the collection does not have leaves a hole, as the placeholder index did), and one UUID for an `insertSeparator`.
- `TrackOp.made = { playlistIds, linkIds }`, both parallel to `wanted`. `linkIds[i]` is the row the track gets in target `i`. `playlistIds[i]` is the id target `i` gets if it is named without an id and has to be made, and `null` otherwise.
- Row ids are `randomUUID()`. Playlist ids are drawn by rekordbox's own rule and checked free against `djmdPlaylist`, the XML and the ids already reserved by queued ops, at enqueue time, through a read in the worker (`freePlaylistIds`). `trackOpsFromRun` reserves with the read-only handle it already has open.
- The tree, the rows and the membership show these ids from the moment the op is queued. An edit made on a waiting playlist or row names the same id it will name after the write. The id in a staged pick stays valid whether its maker is still queued, was written by an earlier flush, was renamed, or sits in a folder.
- `shared/queuedIds.ts`, the `queued:` prefix, `resolvedEdit`, `settledTargets`, `makersQueued` and `XmlDraft.placeholders` are deleted. Nothing resolves anything.

At the write, for a reserved id:

- **Free**: used.
- **Already there as what this op makes** (a playlist with this id, the same name, parent and kind; a row with this id in this playlist): the op was written by a flush that died before the queue file was saved. It is taken as done and the rest of the op goes on (its tracks are added under the usual «already there» rule). A crash between the commit and the save used to duplicate every create. It no longer can.
- **Taken by something else**: the op is refused as `stale` with the «edit-changed» notice, every later edit of the batch that names the id is refused the same way, and a later track op skips that target with «playlist-gone» and applies the rest of its change, so what was meant for the playlist that could not be made never lands in whatever holds its id. The replay applies the same test, so the view stops showing the playlist as soon as a read sees the clash, and from then on the id is, on screen and in the field, the playlist rekordbox gave it to. See Failure handling for the odds.

A `create` saved by an older version has no `made`. The first read through the queue reserves ids for it and saves them (`queue.assign`). A flush that comes before any read draws them at write time, as before.

### 2. Order: the queue is a log, applied as written

My call. For rekordbox the queue is an append-only log of what the DJ did, and the writer applies it in that order. `opRank` is no longer used by the rekordbox writer (Traktor and Serato keep it).

**Track ops become changes at a place.**

- A track op's playlists are read as a change: `adds = wanted − known` and `removes = known − wanted`. The fields on disk do not change. The writer applies the change at the op's place in the queue: for each add, put the track in that playlist if it is not there; for each remove, take it out if it is there. Any other playlist the track is in is left alone, without a notice, because the field showed it (section 6).
- A target with an id is that playlist, wherever it sits and whatever it is called now. If it is gone, or is not a plain playlist: «playlist-gone» notice, as today.
- A target without an id is «the first plain playlist with this name at the root, as the library and the queue stand at this op's place», and if there is none, a new root playlist with the reserved `made.playlistIds[i]`.
- The stamp rule stays: a playlist the change touches whose XML `Timestamp` moved since the op was queued is skipped with «playlist-changed».
- A second track op for a file already queued is **appended**, and the first stays where it is. Each carries the change made at its moment. The earlier ones get the newer file facts (`facts`, `meta`, `label`), so whichever runs first inserts the collection entry as the latest conversion left the file. One wish, composed in order, instead of one wish that overwrites its own past.
- When a track op enters the queue, the pick on the track is cleared in the renderer (section 6). From then on the wish lives in the queue alone.

**Planning.** Before asking to close rekordbox, the writer still plans every op on a read-only handle, so a batch with nothing to write asks nothing. An op is decided there only when nothing earlier in the batch touches what it names (a playlist it names or a playlist or row an earlier op makes). Otherwise it is planned to write and decided at its place inside the transaction, where a refusal rolls back its savepoint alone. This generalises what the branch already does for ops that name a `queued:` id.

**Tracks of an edit.** An edit's tracks are resolved against the collection on the read-only handle, as today. One addition: a track that does not resolve but is the file of a track op earlier in the same batch resolves, at the write, to the entry that op just inserted (exact match on the NFC path). The replay applies the same rule, so a row that waits for its collection entry can be dragged to another playlist and both are written.

**What the DJ can do, in order, always applies in order.** Each gesture is built from the view, the view is the replay of everything before it, and the writer applies the same sequence. A gesture built from a view that went stale (a race, or rekordbox changing things) is refused at its place with a notice, as today.

### 3. One replay

`main/queueReplay.ts`, pure, no database and no Electron. It takes the library as plain data and the ops in queue order, and returns the library as it will be.

- Input: the tree as read; for each playlist the queue touches, its rows as the writer sees them (every live link in order, with its entry id, whether it is a separator and whether its entry is live); the XML stamps; for each op, what its tracks resolve to (an entry id, a waiting entry, nothing, or «two entries for one file»); for each track op, whether its file is there.
- For each op, in order, it applies the writer's rule or skips the op when the writer would refuse it: stale stamp, a row or playlist that is not there, a blank name, a folder moved into itself, a reserved id taken. It uses the shared rules that already exist (`editedTree`, `moveBefore`, `reorderedEntries`, `settleSeparators`) and one new shared helper, `trackChange(op)`.
- A track the collection does not have yet is a **waiting entry**, keyed by its NFC path. It can be a row and it has a membership.
- Output: the tree (queue-made nodes carry `waiting: true`, counts recomputed for touched playlists), the rows of each touched playlist, the playlists that are gone, and per op whether it applied and why not.

The tree read, the playlist read and the membership read all answer from this one result. That is what makes the field agree with the list: they are the same computation.

**Agreement with the writer** is pinned by `queueAgreement.test.ts`: for a corpus of sequences (one per rule, plus every defect in this document) and for seeded random sequences, the test replays the ops over the fixture as read, writes the same ops with `applyRekordboxBatch` into a copy, reads it back, and requires the same tree (ids, names, parents, order, counts), the same rows (row id and entry, in order) in every playlist, the same membership for every file, and the same applied or refused per op. A new kind of op cannot be added without passing it.

### 4. The writer

Builds on `rekordboxPlaylistWrite.ts` and `rekordboxPlaylistEdit.ts`.

- `insertLink`, `addToPlaylist`, `insertSeparator` and `createNode` take the id to use. Without one they draw one, as today (ops from an old file, and the other callers).
- The write loop iterates the planned ops in the order given, not sorted.
- `writeTrack` computes adds and removes at its place from `trackChange(op)` and the track's playlists on the write handle. `planTrack` keeps only the checks that do not depend on order (ambiguous file, missing file, nothing to do at all).
- The batch keeps `inserted`, the NFC path of every entry it inserted, for the late track rule of section 2.
- `XmlDraft.created` (name to id, per batch) goes: a by-name target finds the playlist an earlier op made because that playlist is in the database by then.

### 5. Reads: one snapshot, never across a flush

**In the worker.** A new read, `queueView`, takes the ops and what is asked (the tree, one playlist, or the membership of some paths). In one read transaction on one handle it loads what the replay needs, replays, and answers. The result is memoised per (collection file state, XML file state, queue revision), so the tree, the open playlist and the field asked one after another cost one replay. Rows the queue brings get their preview from `readEntriesOfContent`. A waiting entry's row is built from the track op (path, title, artist, duration).

**In main**, `readThroughQueue` wraps the rekordbox reads (replacing `readWithQueuedEdits`):

```
tree / playlist(id) / membership(paths):
  loop
    wait while a flush is writing
    g    = queue.flushGeneration()
    ops  = queue.queuedOps()
    if ops has no edit or track op: return the plain read
    answer = queueView(ops, ask)
    if queue.flushGeneration() == g: return answer
```

`flushGeneration` is a counter the queue bumps when a flush is first told rekordbox is closed (the earliest moment it may write) and again when that flush has settled and its ops have left the queue. Odd means writing. A read that starts during a flush waits for it. A read that a flush overlaps is thrown away and asked again. So every answer pairs a library and a queue from the same side of every flush, with no clock. A flush happens once per close of rekordbox, so the loop runs twice at most in practice. Ops joining the queue during a read do not tear anything: the answer is the state just before them, and the edit that queued them invalidates the read.

**In the renderer** nothing needs to know. Before a flush the open playlist `X` is in the tree because the replay puts it there. After, it is there because rekordbox has it. Same id, same rows, same row ids. `QUEUED_GRACE_MS`, `arriving`, `renamePlaylist` and the `created` rename are deleted. `created` itself stays in the applied notice for the session builder.

### 6. The editor's playlists field

It reads the same membership as before, which now comes from the replay, so it shows queued adds, removes, deletes, renames and makes with no code of its own. Matching is by collection entry (or waiting entry), done once per replay in the worker, not per read.

- **A track with a copy in rekordbox** (ticks are edits sent at once): no change in the code. The local `queued` map of `useCopyPlaylistEdits` empties itself as soon as the membership agrees, which is now the next read. An untick finds the waiting row in the playlist read and queues its removal (open item 4).
- **A track with staged picks** (rekordbox only, behind `SOURCE_PROGRAMS.rekordbox.stagesChanges`):
  - The field shows `(membership now − staged removes) + staged adds`, where `staged adds = targets − base` and `staged removes = base − targets`.
  - A change in the field stores `targets = what the field shows after the change` and `base = membership now`. The stored pair is therefore always «the change against the present», and stays right when the present moves.
  - A staged target keeps its id, queue-made or not. Its key in the field is the id, so a waiting playlist is never offered a second time as new.
  - A staged target whose playlist is gone is not shown as ticked. If the track is converted anyway, the write says «playlist-gone».
- **When the conversion queues the track op**, the queue state names it in `filed` and the renderer clears the pick from the track (the same `clearWrittenPlaylists` that runs after a write). The field keeps showing the same playlists, now from the replay.
- **If the flush refuses that track op**, the applied notice names it in `unfiled` and the renderer stages the pick again, so nothing the DJ chose is lost silently.

`trackOpsFromRun` is fixed to pass the staged base as `known` for a track the collection does not have yet (today it passes an empty list, which would lose an untick of a waiting add).

### 7. The tree and the open playlist

- A queue-made playlist is in the tree with its real id and `waiting: true`.
- Deleting it removes it from the optimistic tree and the open list closes at once, as for any playlist Surco deletes itself. There is no grace.
- If an open playlist that was `waiting` when last seen leaves the tree (the queue was discarded, or its create was refused at the flush), the list closes without the «deleted in rekordbox» toast. A refusal has its own notice. A discard is the DJ's own act.

### 8. The queue file

My call: no version bump. A version 3 would make any older Surco set the whole queue aside as unreadable after a downgrade. Instead:

- `CollectionQueue.ordered?: true` marks a queue whose ops are in the order to apply. A queue gets it when it starts empty.
- A queue loaded without it (any file from a released version) has its ops sorted once, stably, by `opRank`, and is marked. That is exactly the order the old writer would have applied them in, so the old file writes the same library. A track op in such a file is read as a change like any other. The only difference from the old writer is that «playlist-changed» is no longer raised for a playlist the op neither adds nor removes.
- `made` is optional everywhere.
- Only the rekordbox queue turns this on (`QueueDeps.ordered`). The other four programs' files are loaded and written as before.
- An older Surco reading a file written by this one ignores the new fields and applies by rank. An op that names a reserved id is then refused as stale with its notice. Loud, and nothing is written in the wrong place.

Tests: a version 1 file, a version 2 file without `made`, and a version 2 file whose result depended on the rank (a track op naming «Makina 2» before a create of «Makina 2») each load and write the library the old code wrote.

### 9. What the DJ sees, case by case

1. **Ticking a track into a queue-made playlist inside a folder.** The pick holds the playlist's id. The track lands in that playlist. No root playlist is made and no namesake is touched.
2. **Renaming a queue-made playlist, then ticking it.** The pick holds the id. The order is create, rename, track. One playlist, with the new name, holding the track.
3. **The field and a waiting playlist.** The ticked playlist is shown once, under its id, wherever it sits. It is not offered again.
4. **A conversion that finishes after rekordbox closed and the maker was written.** The id in the pick is the playlist's real id. The track op finds it. Nothing to resolve.
5. **The field against the queue.** A waiting add shows as a tick. A waiting remove shows as no tick. A playlist waiting to be deleted is not listed. Unticking a waiting add, in either mode, ends with the track out of the playlist at the close, because the untick comes after the add in the log. «playlist-changed» fires only when rekordbox really changed that playlist. A change made in rekordbox shows in the field at the next read, because the membership is the library plus the queue, not a stored guess.
6. **A read across the write.** Cannot happen (section 5). A waiting playlist is on screen once before, once after, never twice and never missing, and it stays open.
7. **Deleting an open queue-made playlist.** It closes at once.
8. **A pick whose playlist is gone.** The field stops showing the tick when the playlist goes. If the track is converted, the write says «X was not added to P: P is no longer there».

### 10. Failure handling

- **An op refused at the close** (rekordbox changed the playlist, a row is gone, a file is missing): its savepoint rolls back, the notice names it, and the next read shows the library without it. Later ops that needed it are refused at their place the same way. The replay refuses the same ops for the same reasons as soon as a read sees the cause, so in most cases the view already stopped showing them. What cannot be known before the close (see Not verified) is said by the notice.
- **A track op refused**: the pick goes back to the track (`unfiled`).
- **The queue discarded**: its ops are gone, the next read is the library alone, waiting playlists leave the tree and an open one closes quietly. Staged picks that name them stop showing as ticked.
- **The collection changed in rekordbox meanwhile**: the membership and the rows come from the library as it is now plus the queue, so outside changes show. An op whose playlist's stamp moved is stale for the replay and for the writer.
- **A reserved playlist id taken by rekordbox before the write**: rekordbox would have to draw, out of 2^28, the very id Surco reserved, for a playlist made while the queue waits. About one in 270 million per playlist made in rekordbox. The create and what names it are refused with a notice. Nothing lands anywhere else. Row ids are UUIDs.
- **A crash between the commit and the save of the queue file**: on the next run the creates are found already made and are not duplicated; the other ops are refused as stale because their playlists' stamps moved, each with its notice.
- **The whole batch fails** (`write-failed`, `read-only`, `backup-failed`, `write-unknown`): unchanged. Nothing is written, the queue keeps everything, the view keeps showing it, and `halted` works as today.
- **The view read fails**: the query fails as a plain read does and keeps what it had.

### 11. Performance budget

- **Nothing queued** (or only cue, tag, comment and Matching ops): each read does one array check in main and is then the plain read. No worker job, no file read, no allocation added.
- **n ops queued, r rows in the playlists they touch**: one replay per (collection state, XML state, queue revision), costing one rows query per touched playlist, one preview query for the rows brought, one resolve per distinct track named, and O(n + r) in memory. Every further read until one of the three changes is a lookup. The membership snapshot is the one already memoised.
- **Main thread**: a counter read, an array copy and a message to the worker. Reserving a playlist id for a tree create is one worker round trip per create.
- **Renderer**: no new queries and no new invalidations. One fewer effect and one fewer timer.
- Pinned by tests that count calls (the plain read alone with an empty queue; one replay for a tree read, a playlist read and a membership read in a row), not by wall-clock.

### 12. Code that goes

`shared/queuedIds.ts` and its test; `main/queuedPlaylistOverlay.ts` and `main/queuedPlaylistRead.ts` and their tests (rules and cases move to the replay and the view); `main/rekordboxQueuePlaceholders.test.ts` (cases move to the made-ids and agreement tests); the `queuedRows` read, `rekordboxQueuedRows` and `rekordboxStamp`; `settledTrack` in the queue; `XmlDraft.placeholders` and `XmlDraft.created`; in the renderer `QUEUED_GRACE_MS`, `arriving`, `renamePlaylist` and the `isQueuedId` branches.

## Decisions that are mine

Permanent ids instead of a persisted map. Queue order instead of ranks, for rekordbox only. Track ops appended and read as changes, with the fields on disk unchanged. The `ordered` flag instead of a version bump. One replay in the worker feeding the three reads. The flush generation kept inside main. Refusing, with a notice, an op whose reserved id was taken. The differential test as the guard of «shown equals written».

## Not verified by reading

- **When rekordbox moves a playlist's `Timestamp` in `masterPlaylists6.xml`**: at the change or only when it exits. If only at exit, the replay cannot know before the close that an op went stale, and the row stays on screen until the flush refuses it with its notice. The design is correct either way. Only how early the view follows differs.
- **Whether rekordbox ever draws an id Surco reserved** was reasoned from the id rule, not measured.
- **Engine DJ's row and playlist ids** were not read.
- **`rekordboxCollectionNow` against `rekordboxCollectionPath`**: the tree and playlist reads use the first, the membership read and the queue the second. They are assumed to name the same file whenever a collection is in use. The view reads the collection the queue is for.
- **The session builder** (`useSessionRun`) was read only where it meets `created`.
- **How a row without a collection entry behaves in the player and the cue editor** (open item 1) was not traced. The row carries a path and no entry id, like a file rekordbox does not have.
- Nothing here was run. Every claim about the code comes from reading it on `cola-rekordbox` at 8016f515a.
