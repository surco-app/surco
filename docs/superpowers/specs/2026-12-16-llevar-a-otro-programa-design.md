# Take tracks and playlists from one DJ program to another

Date 16/12/2026. Branch `llevar-a-otro-programa`. Sketches: https://claude.ai/artifact/3SaLFrVAurHBVNCatyupL4 (page «Final»; page «Exploración» holds what was discarded).

## Why

A DJ wrote to Vicent by voice message: about 8,000 tracks in Traktor, with their cues, and he wants them in rekordbox through Surco, «colocado igual» (same playlists). Asked whether he wants only cues or playlists too: «Las dos cosas si es posible y sino los cue».

Vicent widened it: from any program to any other, in both directions. The ideal is Surco as the single source of truth for cues, copying them to every program. That is the cue synchroniser parked on 22/10 (`2026-10-22-sincronizador-cues-design.md`) and it is still too much now. This design is the middle step: the DJ chooses what to take and where, once, by hand. Nothing watches the programs afterwards.

## Goals

- From any of rekordbox, Traktor, Engine DJ, Serato DJ and VirtualDJ to any other of them.
- Take what the DJ selects: tracks in the list, a playlist, a folder, or the whole collection.
- Each track carries its cues and its beat grid.
- Playlists travel when playlists were selected, rebuilt with the same folder structure.
- Works for 8,000 tracks and about 30 playlists in one go.

## Non-goals

- Keeping programs in sync afterwards. A cue changed later in either program does not travel by itself; the DJ takes it again.
- Tags, star rating and track colour. They live in the file or each program keeps them its own way, and nobody asked.
- Recognising a track that is a different file (an AIFF in rekordbox, the MP3 in Traktor). Different file, different track: a cue set is only valid for the file it was measured on.
- Apple Music. It has no cues.

## Anti-goals

- Surco becoming a monster. Reuse the readers, writers, queues and backups that exist; no second set of guards.
- Losing the DJ's work without a way back. Every write goes through the existing backup, and the result screen offers Deshacer.
- A cue landing off the beat. No program is written before its MP3 offset is measured (see Measure first).
- Writing a library while its program is open. Same rule as today: the write waits in that program's queue.

## Decided with Vicent

1. **A track already in the destination gets its cues replaced**, not merged and not skipped, with a backup before the write. «Todo igual» means the destination ends like the source.
2. **The track is the unit.** It travels once, with its cues and grid, however many playlists it is in. A track in 5 Traktor playlists is one rekordbox track with one cue set.
3. **Playlists travel only when playlists were selected.** Tracks selected in the list land in the destination's collection and no playlist is created or touched. A playlist or folder selected is rebuilt in the destination. Taking only 1 of the 5 playlists a track is in leaves the other 4 out. A playlist that already exists in the destination with the same name is replaced, like the cues.
4. **Playlists come in the first delivery**, together with cues. «Da igual empezar por la playlist que tiene todas las pistas o por otras más pequeñas, la lógica es la misma.»
5. **Same track = same file**, as Surco already decides with `libraryTracksOf` (`main/libraryFileUse.ts`), resolved path, NAS symlinks included. The DJ is not asked whether his tracks are already there; the modal counts it.
6. **Entry point: right click, «Llevar a ›» with the destination program**, in the playlist tree (on a playlist, a folder or Colección) and in the track list (one or several tracks, same menu, per the single/multi norm). No toolbar icon, no drag to the rail.
7. **Measure the offsets first.** Vicent agreed to measure whether Traktor, Engine and VirtualDJ offsets on MP3 match rekordbox's.
8. **Smart and special playlists stay out**: rekordbox intelligent playlists, Engine smart lists, Serato smart crates, VirtualDJ filters and Traktor history cannot be ticked in the modal's tree, also when Colección is ticked.
9. **Sketches approved** after the /apple-design review: Deshacer on the result instead of «Mostrar» the backup; no progress bar while waiting for the program to close; every warning carries a count.

## What the DJ sees

See the sketches, page «Final». In words:

- **Menu.** «Llevar a ›» under «Añadir a playlist» in the track menu, and between separators in the tree menu. The submenu lists the four other programs Surco reads on this machine; the source program is not listed.
- **Modal for playlists.** Title «Llevar a rekordbox». Left: the source tree with checkboxes, what was right-clicked already ticked (Colección ticks everything). Right: the plan, worked out live as ticks change:
  - total tracks (20 px),
  - «N ya están, sus cues se sustituyen» (amber icon, first: it is the line that loses something),
  - «N nuevas en rekordbox» (green),
  - «N playlists»,
  - folded warnings, each with a count: tracks whose file is missing, CALLs that the destination does not have, hot cues past the destination's slots.
  - Cancelar and Llevar.
- **Modal for tracks.** Same right column, no tree, no playlists line.
- **Destination open.** The modal shows the steps done (read, backup) and «Se escribe al cerrar rekordbox». «En segundo plano» closes it and the existing queue pill carries on.
- **Done.** «N pistas en rekordbox», playlists count, tracks not found (unfolded list), Deshacer and Cerrar.

## What each program accepts

| | Hot cue slots | CALL (memory cue) | Grid written by Surco |
|---|---|---|---|
| rekordbox | 8 (A to H) | yes | yes |
| Traktor | 7 (pads 2 to 8; pad 1 is the grid marker) | no (decided 29/10: Traktor gets hot cues only) | yes |
| Engine DJ | 8 | no | yes |
| Serato DJ | 8 | no | no (its writer refuses any grid) |
| VirtualDJ | 8 | no | no (its writer refuses any grid) |

The writers already drop CALLs and report `cues-calls-dropped` (`engineCuesWrite.ts`, `seratoCuesWrite.ts`, `virtualdjCuesWrite.ts`). What does not fit is counted in the plan and listed on the result, once per batch, never per track. Traktor cue types (Fade-in, Fade-out, Load) become plain hot cues elsewhere; this is not shown (it loses nothing the other program could hold). Loops do not travel: no cue writer takes a loop today (`WantedCue` has no length). Corrected 16/12 while planning; it was my line, not a decision of Vicent's.

## Approaches

- **A. Track by track through the editor's Save.** Reuses everything, but 8,000 separate queue entries; the rekordbox queue has never been measured near that (opening a 999-track playlist took 133 s).
- **B. A new bulk writer per program.** One NML write, one master.db transaction. Fastest, but five new writers that repeat the guards, backups and queue that exist. Rejected: it is the monster.
- **C. Plan in bulk, write through the existing queues. Chosen.** Read the source once (its cues, grids and playlists), match twins once with `libraryTracksOf`, build the plan, then hand all ops to the destination's queue in one go (`createProgramQueue` in `programQueue.ts`, `rekordboxQueue.ts`, `traktorPatchQueue.ts`), which already applies a batch as one write when the program is closed, takes the session backup through `moments.begin`, and verifies. New code is the planner, the modal and whatever the queues lack at this size.

## Measure first (before any write code)

Both on copies, never on Vicent's libraries (see memory: rekordbox only on a copy of master.db, nothing under `~/Library/Pioneer`).

1. **Offset per program and format.** What exists today: rekordbox is measured (an MP3 with a LAME header reads about 51 ms ahead of the decoded audio, an M4A by the AAC priming). Traktor is measured for MP3s with a gapless tag and for files on the same clock (`traktorLeadOfFile` in `traktorTimeline.ts`, Traktor Pro 4.5.1, 31/10) and answers «unknown» (`null`) for M4A and MP3s without that tag. Engine knows only WAV, AIFF and FLAC (`engineCueSource.ts`). Serato is measured (MP3 +51.2 ms, M4A −23.2 ms). VirtualDJ is not measured at all. Measure what is missing (VirtualDJ; Engine MP3 and M4A; Traktor M4A and MP3 without a gapless tag) on real tracks in each program, so that every format in every program has a known adjustment; the planner converts each cue from the source's clock to the destination's. Vicent, 16/12, on tracks whose offset is unknown: «para eso tenemos que medir, para ver si caen bien o mal, y saber los ajustes que aplicar entre apps». So the design has no «unknown offset» path: if a case still cannot be measured, it goes back to Vicent with the numbers before any write code for it.
2. **Scale.** 8,000 additions and 30 playlists into a copy of master.db and into an NML of that size, and the same for Engine, Serato and VirtualDJ libraries: time to write, time the program takes to open it, and whether it opens it cleanly. If one program fails, that program gets cues and playlists for tracks it already has, and its additions wait for a later delivery; decided with the number in hand.

## Builder questions settled (my calls, for Vicent to check)

- **Which grid travels:** the source program's grid, because the source's cues sit on it. It replaces the destination's grid on a track already there, like the cues (decision 1, «todo igual»).
- **Serato and VirtualDJ get no grid** and no warning about it: their writers refuse any grid, and the DJ cannot expect one there.
- **A grid the destination cannot take** (Traktor refuses tempo changes and entries with more than one grid marker; a track the source never analysed has no grid): the cues still travel, the grid does not, and the plan counts it in a folded warning («N sin rejilla»).
- **Cues without a slot:** a Traktor cue without a pad (`HOTCUE -1`) becomes a CALL in rekordbox and is dropped elsewhere (counted with the CALLs). 8 hot cues into Traktor's 7 pads: H is dropped, nothing is renumbered, as the sketch says.
- **A file that is twice in the destination** (`libraryTracksIn` marks it ambiguous): neither «ya está» nor «nueva»; it is skipped and counted in a folded warning. Adding it would make a third entry, and rekordbox already refuses such files.

## Two passes (found while planning)

A cue write names the destination's track id and the fingerprint of its current cues (`SaveCuesRequest`), so cues for a track the destination does not have yet cannot be queued with its addition. The run is two passes through the destination's queue:
1. Add the new tracks, and write cues and grid of the tracks already there.
2. Once pass 1 is applied: re-read the new tracks' ids, write their cues and grid, and build the playlists (folders, playlists with their tracks; a same-name playlist is deleted and created again).

If the destination is open, pass 1 waits for it to close as today, and pass 2 follows right after. What pass 2 needs is saved in userData, so quitting Surco in between does not lose it.

## Constraints that already hold

- Never write a library while its program runs; the queue waits for it to close (`processes.isRunning`).
- Traktor: write only to the NML the user accepted (`settings.traktorNmlPath`); never touch the grid marker (`TYPE=4`) or pad 1.
- Serato: never write `master.sqlite`; adding through database V2 keeps rating only if `pfil` is untouched.
- rekordbox: a file with two entries is refused, not guessed (`rekordboxDb.ts`).
- Programs not installed are not offered.
- Cache namespaces are not bumped (no forced reanalysis).

## Left to the builder

- Where the planner runs (main, with the source read off the main thread per the «instantáneo» goal) and how the plan is cached while ticks change.
- How a playlist with the same name in the destination is matched (same path in the tree, by name) and replaced.
- How Deshacer maps onto the existing session backup restore.
- Batch size per queue if a single 8,000-op apply proves too slow in the scale measurement.
- Copy in the 8 locales (tuteo; no em dash, no explanatory colon).
