# Match, raíl compuesto y Reproductor plano — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** que el Reproductor gire en torno a encontrar la B para la A que suena. Un icono Match junta parejas guardadas, historial y parecidas. El raíl se compone de iconos sueltos y el Reproductor solo lleva los programas DJ. Los decks quedan planos, con lo más usado junto al mezclador.

**Architecture:** el raíl pasa a ser un `Rail` contenedor con contexto y unos iconos (`RailItem` y sus envoltorios), que Lista y Reproductor componen cada uno a su manera. Match reutiliza la vista `similarTo` de `App.tsx`: un modo `match` sustituye a los modos `pairs` y deck-similar del raíl, y une las tres fuentes en una lista con orden congelado y un motivo por fila. El rediseño plano reordena `DeckPanel` en una sola fila sobre una rejilla de 32 px y saca «Guardar pareja» al centro.

**Tech Stack:** Electron, React 19, TS, Tailwind v4, Vitest (jsdom), Biome y react-i18next con 8 locales.

**Spec:** `docs/superpowers/specs/2026-12-06-match-reproductor-design.md`. Boceto aprobado: https://claude.ai/artifact/VrUpzHcyjiaK8K9SgJHya6

## Global Constraints

- Worktree `/Users/vicent/code/surco/.claude/worktrees/similar-show-more`, rama `mezcla-matching`, app en `apps/desktop`. Sin merge ni push.
- **TDD estricto:** el test va en rojo antes de implementar. Selectores por `data-testid`, nunca por clases CSS. Cada test lleva un comentario corto con el porqué.
- **Comentarios:** solo el porqué. El código que el cambio deja sin uso se borra en el mismo commit, claves de i18n incluidas.
- **Commits:** título descriptivo en inglés, sin cuerpo y sin co-autor. Nunca `--no-verify` ni `git commit -a`; se añade la ruta exacta.
- **Tests cambiados:** antes de invertir o borrar una aserción existente, anótalo en el informe con lo que la app deja de hacer.
- **Tareas pesadas** (suite entera, builds y apps de prueba) con `lockf /tmp/surco-heavy.lock`, una a la vez y con `caffeinate -dims`. Las apps de prueba nunca se activan (driver de `.claude/skills/run-desktop`).
- **Prohibido** borrar o mover nada bajo homedir, `$HOME` o `~/Library`. rekordbox solo en copia.
- **Comprobaciones por tarea**, desde `apps/desktop`:
  - los tests de los ficheros tocados con `node ../../node_modules/vitest/vitest.mjs run <ruta>`;
  - `tsc --noEmit -p tsconfig.web.json`;
  - `biome check` de los ficheros tocados.
- **Puerta final:**
  - los tres tsc (`web`, `node`, `scenarios`);
  - `biome lint src scripts`;
  - la suite completa con código de salida 0 y sin Unhandled Errors.
- **i18n:** cada cadena nueva va en los 8 locales (`src/renderer/src/i18n/locales/*.json`), con tuteo y sin «—» ni «:» explicativos.
- **UI:**
  - sin saltos y sin nada que cambie el ancho de un control;
  - atenuar, no ocultar;
  - estados como icono o color con `aria-label`;
  - solo tokens `--color-*` y `--duration-*`;
  - A es `--color-accent` y B es `--color-warn`.
- No subir namespaces de caché ni pedir reanálisis.
- Los ids de deck siguen siendo los del programa. Ninguna ruta pelada llega a main.

## Review Focus

1. **Match abierto y A cambia** (⇧← carga una sugerencia en A): la lista no se mueve y el chip ofrece rehacerla para la nueva A. Test en Task 3.
2. **Las parecidas llegan después que las parejas:** la lista no se ve a medias ni salta cuando llegan. Se queda en esqueleto hasta tener las tres fuentes. Test en Task 3.
3. **Guardar la pareja de una fila ∿ con Match abierto:** la fila no se mueve y su icono pasa a ★. Test en Task 3.
4. **Sin ningún programa DJ activo en Ajustes:** el interruptor sale atenuado con el motivo, y el raíl del Reproductor no queda vacío porque no se llega a entrar. Test en Task 2.
5. **Ventana baja (menos de 800 px) con el rediseño plano:** «Guardar pareja», el medidor de compás y Cuantizar caben en el centro sin empujar los decks. Se comprueba con medición en la app en Task 5.

---

### Task 1: Raíl por composición, sin cambiar nada visible

**Files:**
- Create: `apps/desktop/src/renderer/src/components/rail/Rail.tsx`
- Create: `apps/desktop/src/renderer/src/components/rail/Rail.test.tsx`
- Modify: `apps/desktop/src/renderer/src/components/SourceRail.tsx`, which is deleted once App composes the `Rail` (move `SOURCE_ICON` into `rail/Rail.tsx` and update its importers)
- Modify: `apps/desktop/src/renderer/src/App.tsx` (the `<SourceRail …>` use around L6100)
- Modify: `apps/desktop/src/renderer/src/components/SourceRail.test.tsx`, which moves to `rail/Rail.test.tsx` with the same assertions

**Interfaces:**
- Produces:
  - `Rail({ width, showNames, onToggleNames?, sidebarShown, onToggleSidebar, onHide, children }): JSX.Element`. It renders today's `<nav data-testid="source-rail">`, its context menu (hide, names, sidebar) and a context `{ showNames, openMenu(source: PlaylistSource | null, x, y) }`.
  - `RailItem({ id, label, icon, on, onPick, hideable?, off?, dimmed?, dot?, dropOver?, testid?, end? }): JSX.Element`. It is today's `item(...)` as a component. `end` adds `mt-auto`, which pushes it to the bottom.
  - `RailTracks({ on, onPick, dropOver, off? })`, with testid `source-rail-tracks`.
  - `RailSource({ source, on, onPick, off? })`. It covers Music and every DJ program, with testid `source-rail-${source}`. **Ruling:** it is one component instead of separate `RailMusic` and `RailProgram`, because their behaviour is identical.
  - `RailBackups({ active, alert, onOpen })`, with the testids `source-rail-copies*` unchanged.
  - `RailDivider()`, the current `<hr>`.
- `onHide(source)` on `Rail` receives what `hide()` did: App deselects the active source if it is the hidden one, then hides it.

- [ ] **Step 1: Failing test** in `rail/Rail.test.tsx`: «a rail draws only the icons it is given». Render `<Rail …><RailSource source="rekordbox" …/><RailDivider/></Rail>`. Expect `source-rail-rekordbox` to exist, and `source-rail-tracks` and `source-rail-copies` to be null.
- [ ] **Step 2: Run it and see it fail** (`Rail` does not exist).
- [ ] **Step 3: Implement** `rail/Rail.tsx`.
  - Move the item, the menu and their positioning from `SourceRail` without changing classes or testids.
  - In App, Lista composes `RailTracks`, a `RailSource` per `sources`, and `RailBackups end`.
  - The player composes, **for now, exactly what it shows today** (tracks, sources, divider, `rail-similar`, `rail-pairs`, copies), with the same `off` and `dimmed`. Task 2 changes it. This task is a behavior-preserving refactor.
  - Delete `SourceRail.tsx`.
- [ ] **Step 4: Green.** Run `rail/Rail.test.tsx`, plus `App.test.tsx` and `App.*.test.tsx` that mention `source-rail` or `rail-` (`grep -l`).
  - **No existing assertion changes.** If one has to change, it is a bug in the refactor.
  - Then run tsc web and biome.
- [ ] **Step 5: Commit** «Build the source rail from separate icons each view composes».

### Task 2: Raíl del Reproductor con solo los programas DJ, e interruptor siempre disponible

It replaces the old Task 14 (`.superpowers/sdd/2026-12-05-reproductor/task-14-brief.md`) and keeps its decisions.

**Files:**
- Modify: `App.tsx`, covering the player's rail composition, the Lista | Reproductor switch, the last program used, and ⌘⇧P
- Modify: `components/Toolbar.tsx` (the switch)
- Modify: the i18n files, removing `player.needsLibrary` if it is left unused
- Test: `App.test.tsx`, or the App test file that holds the switch's tests today

**Interfaces:**
- Consumes:
  - `Rail`, `RailSource` and `RailDivider` from Task 1.
  - In this task the player keeps `rail-similar` and `rail-pairs` under the divider. Task 3 replaces them with Match.
- Produces:
  - `lastProgram: PlaylistSource | null`, a session state in App. It holds the last DJ program the DJ was in, whether in Lista or in the player.
  - `djSources = sources.filter(s => s !== 'appleMusic')`.

- [ ] **Step 1: Failing tests** in App:
  - «the player's rail lists the DJ programs enabled in Settings and never a hidden one». Expect `source-rail-rekordbox` and `source-rail-traktor` to exist, and a source in `hiddenSources` to be absent.
  - «the player's rail leaves out Tracks, Music and backups». Expect `source-rail-tracks`, `source-rail-appleMusic` and `source-rail-copies` to be null inside the player.
  - «the switch takes Tracks into the player on the last DJ program and back to Tracks». Start on Tracks after having visited traktor, enter the player and expect the traktor tab. Back to Lista, expect Tracks.
  - «the switch is dimmed only when no DJ program is enabled». With only Music, expect `aria-disabled` with its reason. With rekordbox, expect it enabled from Tracks.
  - «⌘⇧P enters the player from Music on the last DJ program».
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement.**
  - The player composes `djSources.map(RailSource)`, `RailDivider` and the two current buttons.
  - Entering the player from Tracks or Music remembers the tab and selects `lastProgram ?? djSources[0]` with its tree open. Leaving restores the tab exactly as it was.
  - The rail keeps its width.
  - Delete `needsLibrary` and anything left unused.
- [ ] **Step 4: Green.** Run the App tests on the switch and rail, plus tsc and biome.
  - Note every changed assertion in the report. These are the tests that expected the switch dimmed in Tracks or Music, and the dimmed Tracks and Music icons in the player.
- [ ] **Step 5: Commit** «Open the player from any tab with only the DJ programs in its rail».

### Task 3: Match, la vista que junta parejas, historial y parecidas

**Files:**
- Modify: `App.tsx`. This covers `similarTo` (L685), `similarEntries` (L2693), `showDeckView` and `findDeckSimilar` (L4527), `pairViewPaths` (L4703), the SimilarLead props (L6273) and the player's rail.
- Modify: `components/TrackList.tsx`, in the `row-pair-slot` slot (L1276)
- Modify: `components/QualityFilterBar.tsx` (`SimilarLead`)
- Modify: `lib/shortcutDefaults.ts` and `commands.ts` (the `player-match` key)
- Modify: the 8 locales
- Test: `App.test.tsx` (or the App file with the `rail-similar` and `rail-pairs` tests), `TrackList.test.tsx` and `QualityFilterBar.test.tsx`

**Interfaces:**
- Consumes: the rail from Tasks 1 and 2, plus `savedPairsOf`, `matchingSuggestions`, `suggestionTracks`, `useSimilarTracks`, `similarStatus` and `enableSimilar`.
- Produces:
  - `showMatch(deck)` keeps what `showDeckView` does today: if the deck's track is from another program, it brings that tab forward first, so it searches the seed's program. The A | B segmented control in the SimilarLead (`onPick`) calls `showMatch(deck)`.
  - `type MatchReason = 'saved' | 'played' | 'sounds'`.
  - The player variant of `similarTo` becomes `{ …, deck, deckTrack, match: true }`. The fields `pairs` and the player's deck-similar disappear. The row menu's «Buscar parecidas» in Lista (`showSimilar`) stays as it is.
  - `showMatch(deck: 'a' | 'b'): void`, which replaces `showDeckView` and `findDeckSimilar`.
  - TrackList prop `matchReason?: ReadonlyMap<string, MatchReason>`, keyed by row id. In the slot it draws `data-testid="row-match-reason" data-reason={reason}` with an icon: `Star` for saved, `History` for played, `AudioWaveform` for sounds. It carries `aria-label` and a tooltip. Without `matchReason` the slot behaves as today (`row-pair` for A's pairs).
  - `RailMatch({ on, onPick, off?, deck })`, with testid `rail-match`, the `MatchingIcon` icon and tooltip `player.matchFor` («Qué poner con A», or with B). It is dimmed only with A empty (`player.needsA`), never by the engine.
- **Copy (es)**, the same in the other 7 with tuteo:
  - `player.matchFor` «Qué poner con {{deck}}»
  - `player.matchOf` «Match de {{title}}»
  - `player.reasonSaved` «Pareja guardada»
  - `player.reasonPlayed` «La pinchas con ella»
  - `player.reasonSounds` «Suena bien con ella»
  - `player.matchEmpty` «Aún no hay sugerencias para esta pista»
  - `player.matchEnableSimilar` «Activar Suenan parecido»
  - Delete `player.soundsLike`, `player.pairs` and `player.pairsOf` if they are left unused.

**Algorithm, which the tests alone do not fix:**
- **Sources.**
  - `saved = savedPairsOf(self)` paths.
  - `played` = the history partners (same as `pairViewPaths` today).
  - `sounds = useSimilarTracks(seedPath, collection, SIMILAR_VIEW_LIMIT)`, only if `similarStatus.state === 'ready'`. Its order already puts the opposite type first.
- **Ready** when saved is read (`!== undefined`) and the collection is read, and the engine is not ready or `sounds` has resolved. Until then `similarEntries` is `undefined`, which shows the skeleton. A failed collection read gives `[]`.
- **Order.** Concatenate saved, played and sounds. Normalise with NFC and dedupe, so each path keeps its first group. Remove the seed. At the first ready moment for each `seedId`, **freeze** that path list and its reasons in a `useRef`. While Match stays open, later changes to the sources do not reorder anything.
- **Live reason:** a frozen row whose path is now in `saved` reads as `'saved'`. That is the only change allowed.
- **Stale seed:** if `mix[deck].track.contentId !== similarTo.deckTrack.contentId`, the chip shows the button `match-refresh` with `player.matchOf` and the new title. Clicking it, or pressing `rail-match` again, calls `showMatch(deck)` with a new `seedId`, which unfreezes the list.
- **Focus:** the first suggestion takes the focus as the list opens, using `focusSeedId` on its id. One Esc closes Match.

- [ ] **Step 1: Failing tests.**
  - App «Match lists saved pairs, then pairs from the history, then sound-alikes, each once and without the seed». Use a fixture with one saved pair, one history pair that is also a sound-alike, and two sound-alikes. Expect the rows in order [saved, history, sound1, sound2], with `data-reason` = saved, played, sounds, sounds, and no seed row.
  - App «Match waits in its skeleton until the sound-alikes arrive». Resolve the pairs and hold the similar result. Expect the skeleton and no rows. Then resolve it and expect all rows at once.
  - App «saving the pair of a sound-alike keeps its row in place and marks it saved». Save from B with the row in position 3. Expect the same row order and `data-reason="saved"` on it.
  - App «loading a suggestion on A keeps Match still and offers it for the new track». Press ⇧← on a suggestion. Expect the order to be unchanged and `match-refresh` to show the new title. Clicking it rebuilds the list for the new A.
  - App «with the sound engine off Match shows pairs and offers to turn it on». Expect only saved and played rows. `match-enable-similar` calls `window.api.similar.enable` or opens the same confirm as today.
  - App «a track with nothing to suggest says so». Expect `match-empty`.
  - App «the player's rail has one Match icon dimmed only with A empty». `rail-similar` and `rail-pairs` are null. `rail-match` has `aria-disabled` without A and never because of the engine.
  - App «Esc leaves Match at the first press and brings the playlist and its sort back».
  - TrackList «a Match row shows why it is suggested».
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement** following the algorithm above.
  - Add the `player-match` key in player scope. Pick a free key and write it down in the report.
  - Delete `rail-similar`, `rail-pairs`, `showDeckView`, `findDeckSimilar` and the `pairs` branch if they are left unused.
- [ ] **Step 4: Green.** Run the touched tests, tsc and biome.
  - Note every changed assertion. These include the old `rail-similar` and `rail-pairs` tests, which become Match tests.
- [ ] **Step 5: Commit** «Find what goes with A in one Match view that joins pairs, history and sound-alikes».

### Task 4: Decks planos con lo más usado junto al mezclador

**Files:**
- Modify: `components/MixDecks.tsx` (`DeckPanel`, from L810, and its pads, transport, side and platter parts)
- Test: `components/MixDecks.test.tsx`

**Interfaces:**
- Consumes: today's `deckActions`. Every control keeps its testid (`mix-pad-*`, `mix-cue`, `mix-transport-*`, `mix-sync`, `mix-master`, `mix-tempo`, `mix-key-lock`, `mix-loop`, `mix-call-*`, `mix-jump-*`, `mix-platter-*`, `mix-side-*`).
- Produces:
  - Each deck's control row carries `data-testid="mix-controls-${id}"`, with its groups as direct children in DOM order.
  - Deck A goes pads, loop, cue-play, platter, side.
  - B is the exact mirror: side, platter, cue-play, loop, pads.
  - Each group carries `data-group` with the value `pads`, `loop`, `cueplay`, `platter` or `side`.

**Values, from the spec:**
- **Grid:** one 146 px row on a 32 px grid with 6 px gaps.
- **Sizes:**
  - every button is 32 px tall;
  - Cue and Play are 70 px each;
  - the platter is 146 px;
  - the tempo fader covers the four rows.
- **Groups:**
  - pads are 2 columns by 4 rows (A E / B F / C G / D H);
  - loop is Call, jump 16, loop 8 and the loop toggle;
  - side is Sync, Master, ±10, the lock and the fader.
- **Flat style:**
  - the same neutral fill and no border on every button;
  - the active state uses the deck's soft tint and its colour on the text;
  - empty pads have no dashes;
  - no `uppercase`, so the text reads Sync, Master, Cue and Call.

- [ ] **Step 1: Failing tests.**
  - «deck A runs pads, loop, cue and play, platter, then sync next to the mixer». Read the `data-group` values of `mix-controls-a` and expect `['pads','loop','cueplay','platter','side']`.
  - «deck B mirrors A so its most used controls also sit next to the mixer». Expect `['side','platter','cueplay','loop','pads']`.
  - «every deck control keeps its action». Click `mix-cue`, `mix-sync`, `mix-pad-A`, `mix-loop` and `mix-call-next` on each deck and check that each one calls the same thing as before.
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement** the order and the grid. Use the flat style and the sizes above. The compact deck (`compact`) keeps the same single row and only narrows widths.
- [ ] **Step 4: Green.** Run `MixDecks.test.tsx`, tsc and biome.
- [ ] **Step 5: Measure in the app**, inside lockf, with the build and the run-desktop driver.
  - With two tracks loaded, at 1440×900 and 1280×800:
    - every `button` inside `mix-controls-*` is 32 ± 1 px tall, except Cue and Play at 70 ± 1;
    - no `textTransform` is `uppercase`;
    - nothing overflows its deck (`scrollWidth <= clientWidth`).
  - In the 8 languages, no deck label is cut.
  - Keep the screenshots in the scratchpad and put their paths in the report.
- [ ] **Step 6: Commit** «Lay each deck in one flat row with the controls used most next to the mixer».

### Task 5: Barra, centro y estados vacíos planos

**Files:**
- Modify: `components/MixDecks.tsx` (`MixBar`, `PlayerDecks`, the root grid around L1655, `Mixer` and `Lane`)
- Modify: `App.tsx` (`onList` towards `PlayerDecks`, if it is left unused)
- Test: `components/MixDecks.test.tsx` and `App.test.tsx`

**Interfaces:**
- Consumes: Task 4.
- Produces:
  - `mix-save-pair` lives in the centre column, in row 1, above the mixer.
  - `MixBar` loses its list button and the `onList` prop. Esc still returns to Lista.
  - `MixQuantize` turns into an icon toggle (`aria-pressed`, `aria-label` with the existing word).

**Values:**
- **Deck header:** artwork with the letter, title and artist, remaining time and «BPM · tono», and the pencil.
- **Empty deck header:** the current `player.dropHint`.
- **Empty lanes and pads:** a flat field, with no dotted or dashed edge.
- **EQ labels:** sentence case.
- **Short windows (under 800 px):**
  - the centre column stacks «Guardar pareja» and then the meter, Quantize and drops in one 40 px row;
  - the decks do not move.
  - **Ruling:** both go in the centre, because the pair belongs to A and B together.

- [ ] **Step 1: Failing tests.**
  - MixDecks «the pair is saved from the middle, between the decks». Expect `mix-save-pair` to be a descendant of `mix-center` (a new testid for the centre column) and not of `mix-deck-b`.
  - MixDecks «the bar has no list button of its own». The button the bar drew today (its current testid) is null.
  - App «Esc still takes the player back to Lista».
  - MixDecks «Quantize is a toggle icon». `mix-quantize` has `aria-pressed` and flips it on click.
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement.** Delete `onList` and anything left unused.
- [ ] **Step 4: Green.** Run the touched tests, tsc and biome.
- [ ] **Step 5: Measure in the app** (lockf, driver).
  - At 1440×900, 1280×800 and 1280×720 (short):
    - the decks keep their x and width with and without the bar;
    - `mix-save-pair` does not overlap the mixer or the decks;
    - the empty state shows no `border-style: dashed` or `dotted` inside `player-decks`.
  - Take screenshots in es and de.
- [ ] **Step 6: Commit** «Save the pair from the middle and keep the player's bar and empty decks flat».
