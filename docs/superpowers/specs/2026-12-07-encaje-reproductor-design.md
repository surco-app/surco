# Encaje: one fit score and a simpler list bar in the player

Decided with Vicent on 07/12/2026. Sketch: /private/tmp/claude-501/s/616167982659/scratchpad/mixer/lista1.html (published at https://claude.ai/artifact/Tp813s3Edf2CpCBB6JqtZC).

## Why

A DJ playing a base looks for a cantadita next, and one playing a cantadita looks for a base. Today the player cannot do that:

- «Mejor con A» only compares with deck A, so a track playing on B gets no help.
- It ranks by saved pair, then key, then tempo. Nothing looks at base against cantadita outside the 50 nearest by sound.
- Its direction cannot be reversed.
- The list bar is the editor's bar reused: the quality filter «Todas», the edit and export menu «•••» and the selected counter mean nothing while mixing.

Vicent, verbatim: «Lo que tenemos que ser capaces es de poder ordenar por ese porcentaje de "matching" o de acierto que nosotros creemos.»

## Goals

1. Every row in the player shows one score, «Encaje», from 0 to 100 %, against a reference deck.
2. The score favours the opposite type: cantaditas for a base, bases for a cantadita.
3. The list sorts by that score, and by any other column, in both directions.
4. The reference deck is Auto (the Master), A or B.
5. The player's list bar holds only what mixing needs.

## Non-goals

- No change to the «Lista» view: its bar, filters, menu and columns stay as they are.
- No new audio analysis and no cache namespace bump. The type comes from the stored sound fingerprint, as «Suenan parecido» already does.
- No per-user learning of the weights (see Approaches).

## Anti-goals

- A score that looks precise but is arbitrary. The weights are measured, and the tooltip says what the score is made of.
- Rows jumping under the pointer when the reference changes. The existing hover hold stays.
- Hiding tracks. Nothing is filtered out; a track that cannot be judged gets a lower or empty score and sorts last.

## The score

`fit(candidate, reference)` is a weighted mean of the parts that can be judged, times 100, rounded:

| Part | Value 0 to 1 | When it cannot be judged |
|---|---|---|
| Type | 1 if one is vocal and the other is not, 0 if both are the same | either track has no fingerprint |
| Key | 1 if `keyHint` says it fits, 0 if it clashes | either has no key |
| Tempo | 1 at a 0 % shift, falling in a straight line to 0 at ±6 % and beyond (`bpmShift`) | either has no BPM |
| Sound | the sound-alike similarity, scaled over the playlist | either has no fingerprint |

- A part that cannot be judged counts as neutral, 0.5, instead of dropping out, so an unanalysed track can never outrank a fully judged good one and an unknown still beats a known clash. A row with no judged part at all has no score.
- A track with no part to judge has no score: the cell shows «–» and it sorts last in both directions.
- History is applied after the mean, as fixed rules (my call, not measured, because history is also the ground truth of the measurement):
  - a saved pair scores 100 %;
  - two tracks played together are lifted halfway to 100 %.
- Type, key and tempo reuse the functions the row already uses (`isVocal`, `keyHint`, `bpmShift`), so the score and the row's own marks never disagree.
- The score lives in one pure function in `shared/`, with its weights as named constants and the measurement that chose them in a comment.

### Measuring the weights

- Ground truth: Vicent's saved Matching pairs and the consecutive tracks of his sessions, read from a copy of his rekordbox db (never the real one) and the stored fingerprints (read only).
- For each true pair, the partner competes against the other tracks of the same playlist or session source. The measure is how high the true partner ranks (top-10 rate and mean reciprocal rank).
- A sweep over weight combinations picks the best; the report gives the table and the chosen weights, compared with today's «Mejor con A» order on the same data.
- The measuring script lives in `scripts/` and takes paths as arguments. Tests use synthetic fixtures only.
- Risk, as with the vocal probe: the weights fit Vicent's style. If a user of another genre complains, measure with their data before touching them.

## The reference deck

A switch and a segmented control in the bar: «**Encaje con**  Auto · A · B». The words «Encaje con» are the switch, a button with `aria-pressed`.

Why the switch (Vicent, 07/12/2026, verbatim): «si yo estoy en una playlist que la tengo ordenada del 1 al 10 y pongo una canción, automáticamente se me reordenan por ese matching que hemos hecho. Entonces, eso no está bien. Creo que es mejor que esa funcionalidad esté on u off y después ya Fit with Auto A B.»

- **Off** (default each time the player is entered, never persisted): no score is computed or shown, the Encaje cells are empty, the column name is dimmed and inert, and the list keeps the order it has. If the order on screen was Encaje, it goes back to the order remembered when the switch was turned on, or to the playlist's own order. An order the DJ picked by hand meanwhile is left alone.
- **On**: the percentages show and the list sorts by Encaje, best first, remembering the order it had. With no deck loaded the switch can be turned on, the cells stay empty and the column name stays dimmed; the order changes once a deck holds a track. An order the DJ picks by hand while it is on is theirs.
- The BPM shift and the key dot against the reference deck do not depend on the switch.
- Auto · A · B never leave the bar, so nothing changes size. Off, they are dimmed and inert, and the line under A or B is not drawn.
- **Auto** (default): the Master deck. If the Master is empty, the deck that holds a track. A line under A or B shows which deck Auto is following.
- **A** or **B**: fixed on that deck, also while it is stopped.
- With no deck loaded the control and the column stay visible and dimmed, and the cells are empty.
- The choice is remembered for the session, not persisted; leaving the player puts the switch off and Auto back.
- When the reference track changes, the scores and the order update, held while the pointer is over the list as today.

## The list bar and columns in the player

Bar, one row: playlist name and count, the reference control, the search field.

Columns: cover, Title, Artist, Genre, Time, BPM, Key, type icon, Encaje.

- **BPM** shows the tempo and, small and muted, the shift against the reference («148 −2,7 %»).
- **Key** keeps its fit dot, now against the reference deck.
- **Type** is an icon with an aria-label and tooltip: a microphone for a cantadita, nothing for a base, a dash when the track has no fingerprint.
- **Encaje** shows a small bar, the percentage and the history mark (star for a saved pair, clock for played together). Its tooltip names the parts in words: «Cantadita sobre tu base · el tono encaja · −0,7 % de tempo».
- **Sorting:** clicking a column name sorts by it, clicking again reverses it, and the active column shows an arrow. Column names are buttons with `aria-sort`. Encaje starts best first.
- Loading a track on a deck never changes the order by itself. Encaje is a switch, off by default each time the player is entered; turned on, the list sorts by Encaje best first and remembers the order it had, which comes back when it is turned off or both decks are empty. An order the DJ picks meanwhile is kept. This replaces the automatic switch, rejected on 07/12/2026 (see «The reference deck»).

Leaving the player, and staying in «Lista»:

- the quality filter «Todas» (a filter set in Lista does not apply in the player: it lists the whole playlist, narrowed only by the search);
- the «•••» menu;
- the selected counter;
- the Order menu and the direction button;
- the Format column;
- the «vs A» column, replaced by Encaje and the shift beside the BPM.

The row's context menu and the keyboard shortcuts are not touched.

## Data flow

- The renderer asks the main process for the playlist's types and sound similarities against the reference track in one call, from the stored fingerprints, with no listening. It must not block the main process more than 50 ms on the 13,280-row fixture; if it does, it is chunked.
- The call is debounced and settled as today's reasons are (`settledScope`, 150 ms), and placeholder data is kept only for the same reference track.
- With «Suenan parecido» off, or before a track is fingerprinted, type and sound are left out of the score.
- `bestWithA` as a sort value is replaced by `fit`. An old persisted `bestWithA` loads as `fit` and never crashes.

## Approaches

1. **Weights measured on Vicent's history, fixed in the app.** Works from day one for every user, and can be checked. Fits his style first. **Chosen** («vamos a probar como dices»).
2. **Weights learned per DJ from their own history.** Adapts to each DJ, but a new user has no history, and it is far more work and harder to test.
3. **Weights by eye now, measured later.** Fastest, but the score would not be trustworthy.

For sorting, Vicent chose clickable column names over keeping the Order menu, and asked for Auto, A and B as the reference.

## Constraints

- Tests first, by data-testid, never CSS classes. Every changed or removed assertion is reported with what the app stops doing.
- Copy in all 8 locales, tú, no «—», no explanatory «:».
- No size shifts; dim instead of hiding. Only `--color-*` tokens.
- Zero React renders per playhead frame still holds.
- Never write to a real rekordbox db; never touch the home directory beyond reading.
- Measured at 1440×900, 1280×720 and 1080×620, in es and fr.

## Left to the builder

- Exact column widths and what truncates first at 1080.
- The shape of the IPC call and where the score is memoised.
- The English and other locale names for «Encaje» («Fit» in English).
