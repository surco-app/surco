# Renumerar: position numbers and «Renumber track order» in every DJ program

Decided with Vicent on 07/12/2026, in the player's list.

## Why

Vicent, verbatim: «echo en falta poder ordenar por la posición natural de rekordbox o el programa en cuestión. rekordbox las numera en orden: 1, 2, 3, 4, 5. Y tú puedes ordenarlas, por ejemplo, por año o lo que quieras, y puedes reordenar.» And of rekordbox's «Renumber Track Order»: «si le cambias el orden al que sea, puedes como volverlas a numerar, y la que está en ese momento la 1, es la 1». Asked where it writes: «de verdad en rekordbox», then «no solo en rekordbox, sino en cualquier programa. Si estamos en el tab de Traktor, también tiene que hacer lo mismo».

The «#» over the covers already goes back to the playlist's own order (20ba19e09). Two things are missing: the numbers, and making the order on screen the playlist's order.

## Goals

1. Each row of the player's list shows its position in the playlist, as rekordbox's «#» column does.
2. With the list sorted by another column, «Renumerar» makes the order on screen the playlist's own order, written into the DJ program.
3. It works the same in rekordbox, Traktor, Serato, Engine DJ and VirtualDJ.

## Non-goals

- No change to the «Lista» view (its Order menu and its «Mostrar números» option stay as they are). Mine: a later batch can add Renumerar there.
- No renumbering of smart playlists, «Todas las pistas», Matching or any list the program does not let Surco reorder today.

## Anti-goals

- Losing a row. Every row the playlist had is still in it afterwards.
- A write when nothing changes: no dialog asking to close the program, no backup.
- A list that jumps on screen after renumbering.

## The edit

A new kind of `RekordboxPlaylistEdit` (shared/types.ts), handled by the five writers:

```ts
// The rows named go first, in this order; every other row of the playlist follows in the order
// it had.
| { kind: 'reorder'; playlistId: string; linkIds: string[] }
```

- Surco's separators are not named by the renderer, so they end up together at the end, in their order. Vicent chose this («Dejarlos al final») over removing them or refusing.
- A link id the playlist does not have refuses the edit as `stale`, as a move does. A link named twice is refused the same way.
- An order equal to the one stored is no write (rekordbox checks it before asking to close the program, as `moveChangesOrder` does for a move).
- Backups, refusals, the program-open dialog and the undo are the ones a move already has in each program. Nothing new is invented there.
- The existing `move` cannot express this: Traktor, Serato and VirtualDJ keep the moved rows in their old relative order.

## The list

- **Numbers.** A narrow column left of the cover, under the «#»: the row's position in the playlist (1-based, counting tracks, not separators), in tabular figures, faint. It is the playlist's position, not the row's place on screen, so under another sort the numbers read shuffled, as in rekordbox. A list that is not a playlist («Todas las pistas») shows no numbers and keeps the column's room.
- **Renumerar.** A right-click on the «#» opens a menu with one item, «Renumerar» (en «Renumber track order»), as rekordbox's header menu does. Shift+F10 and the menu key open it too.
  - Enabled when the list is a playlist the program lets Surco reorder (`canEdit(sourceEdit, 'move')`), the order is not the playlist's own, and the search is empty.
  - Otherwise it is shown dimmed with the reason as its detail (already in order; search in use; this list cannot be reordered). Dimmed, never hidden.
  - On success the list goes back to the playlist's own order («#» in use), so the rows stay where they were and the numbers read 1, 2, 3.
  - With a deck loaded the order may be Encaje: renumbering then freezes the fit order of that moment into the playlist. That is what the DJ asked for.
- No confirmation: it has Undo, as a move has (rule: confirm only what cannot be undone).

## Approaches

1. **A new `reorder` edit in each writer.** One write, one backup, one undo. **Chosen.**
2. **A chain of `move` edits.** No new writer code, but n writes, n backups and n undos, and a failure halfway leaves the playlist half sorted.
3. **Reorder only inside Surco.** Rejected by Vicent: «de verdad en rekordbox».

## Constraints

- rekordbox is tested only on synthetic databases or a copy; never the real master.db. Tests never touch the home directory.
- Tests first, by data-testid, never CSS classes. Copy in all 8 locales, tú, no «—», no explanatory «:».
- No size shifts; dim instead of hiding; only `--color-*` tokens.

## Left to the builder

- The exact width of the number column and which column gives the room.
- How each writer shares code with its `move`.
