# Reproductor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sacar la mezcla de Matching a un modo Reproductor de toda la app, donde A y B se cargan
libremente desde el raíl, el árbol y la lista de siempre, para encontrar parejas rápido.

**Architecture:** el motor (`useMixDecks`, ya en `App.tsx`) deja de depender de la semilla de
Matching y gana `loadA`/`loadB`. El modo Reproductor es un estado de `App` que oculta el editor
y pone `MixBar` + `MixDecks` encima del `SidebarPanel` (que ya trae `SourceRail` y el árbol) y
de la `TrackList` de siempre. La lista gana acciones →A/→B y columnas y filtros respecto a A. El
raíl gana «Suenan como» y «Parejas». Matching pierde sus parecidas y su pantalla completa.

**Tech Stack:** Electron, React 19, TypeScript, Tailwind v4, TanStack Query, i18next (8
locales), Vitest con jsdom, Biome.

**Spec:** `docs/superpowers/specs/2026-12-05-reproductor-design.md`. Continúa
`docs/superpowers/specs/2026-12-05-mezcla-combinaciones-design.md` (tareas 1 a 8 hechas). Boceto:
tablero «Reproductor» del lienzo https://claude.ai/artifact/1Hd4Wt3JBa6jPumf8prKeJ, captura en
`/tmp/claude-501/s/616167982659/scratchpad/shot/player.png`.

## Global Constraints

- Worktree `/Users/vicent/code/surco/.claude/worktrees/similar-show-more`, rama
  `mezcla-matching`, app en `apps/desktop`. Sin merge ni push.
- **TDD estricto**, test en rojo antes de implementar. Selectores por `data-testid`. Cada test
  lleva un comentario corto con el porqué.
- **Comentarios:** solo el porqué. El código que el cambio deja sin uso se borra en el mismo
  commit.
- **Commits:** título descriptivo en inglés, sin cuerpo, sin co-autor, nunca `--no-verify`.
- **Tests cambiados:** antes de invertir o borrar una aserción existente, anótalo en el informe
  con lo que la app deja de hacer.
- **Tareas pesadas** (suite entera, builds, apps de prueba) con `lockf /tmp/surco-heavy.lock`,
  una a la vez. Las apps de prueba nunca se activan (`quiet-launch`).
- **Prohibido** borrar o mover nada bajo homedir, `$HOME` o `~/Library`. rekordbox solo en copia.
- **Comprobaciones por tarea**, desde `apps/desktop`:
  - tests del fichero con `node ../../node_modules/vitest/vitest.mjs run <ruta>`;
  - `tsc --noEmit -p tsconfig.web.json`;
  - `biome check` de los ficheros tocados.
- **Puerta final:** los tres tsc (`web`, `node`, `scenarios`), `biome lint src scripts` y la
  suite completa con código de salida 0.
- **i18n:** cada cadena nueva en los 8 locales (`src/renderer/src/i18n/locales/*.json`), con
  tuteo, sin «—» ni «:» explicativos.
- **UI:** sin saltos. Nada se quita de los decks. Ajustes que no aplican se atenúan, no se
  ocultan. Rojo solo para el compás 1, los drops y un knob cortado.
- **Colores:** A `--color-accent`, B `--color-warn`, «encaja» `--color-good-label`, «choca»
  `--color-warn-label`.
- **Foco del producto:** encontrar música y hacer parejas. Menos pasos entre «tengo A» y «he
  probado otra B».

## Review Focus

1. **Cambiar de pista en la lista con los decks sonando.** Los decks siguen con lo suyo. Hoy se
   cierran al cambiar la semilla. Lo cubre la tarea 1.
2. **Reproductor pequeño y decks a la vez.** Arrancar uno para el otro, en los dos sentidos. Lo
   cubre la tarea 9.
3. **A de un programa y B de otro.** «Guardar pareja» sale atenuado con su explicación, y
   «Parejas» y «Suenan como» buscan en el programa de A. Lo cubren las tareas 1 y 7.
4. **Motor de parecidas desactivado.** «Suenan como» sale atenuado y pulsarlo invita a activarlo,
   igual que hoy (`enableSimilar`). Lo cubre la tarea 7.
5. **Ventana de 1080 × 620 en Reproductor.** La lista conserva al menos 5 filas de 44 px. Lo
   cubren las tareas 3 y 10.

---

### Task 1: Decks libres de la semilla, con `loadA` y `loadB`

**Files:**
- Modify: `apps/desktop/src/renderer/src/hooks/useMixDecks.ts`, `App.tsx` (llamada), y los
  usos de `mix.load`/`mix.mix` en `components/MatchingSection.tsx`.
- Test: el test de `useMixDecks` que ya existe (búscalo junto al hook).

**Interfaces:**
- Produces:
  - `useMixDecks(onStart: () => void): MixDecks`, sin semilla.
  - En `MixDecks`, `loadA(track: DeckTrack): void` y `loadB(track: DeckTrack): void`.
    - `loadB` hace lo que hoy hace `mix()`: alinea al drop con SYNC y, si suena, cambia en el
      compás sin parar A.
    - `loadA` abre A. Si A sonaba, la nueva entra en su compás y B no se toca.
  - `DeckTrack = CollectionTrack & { program: PairProgram }`, con
    `PairProgram = DjProgram | 'files'`. Usa el tipo de programa que ya exista para las parejas;
    si no lo hay, el de las fuentes.
  - `MixDeckControls.track: DeckTrack | null`.
  - `MixDecks.samePrograms: boolean`, que es cierto si A y B están cargadas y son del mismo
    programa.
  - Se borran `load` y `mix` si nadie más los usa.
- Al cambiar la selección de la lista no se cierra nada. Los decks solo se cierran con `close()`
  o al cargar otra pista en el mismo deck.

- [ ] **Step 1: Tests en rojo.**
  - «keeps both decks playing when the editor's track changes»: se vuelve a renderizar el hook
    con otro valor que antes era la semilla y `a.playing` sigue siendo cierto.
  - «loads any track on A and keeps B».
  - «swaps A on the bar while it plays».
  - «loads B in sync like the row's play did»: adapta el test de `mix()`.
  - «tells whether both decks hold the same program's tracks».
- [ ] **Step 2: Fallo.**
- [ ] **Step 3: Implementar.** `MatchingSection` pasa a llamar `loadA(semilla)` y
  `loadB(candidata)` donde antes llamaba `mix`/`load`.
- [ ] **Step 4: Verde**, también `MatchingSection.test.tsx` y `MixDecks.test.tsx`. tsc y biome.
- [ ] **Step 5: Commit** «Let the mix decks load any track on A or B».

### Task 2: Platos con proporciones de djay

**Files:**
- Modify: `components/MixDecks.tsx` (`Platter`, alto de pads y mezclador).
- Test: `components/MixDecks.test.tsx`

**Interfaces:**
- Produces: `mix-platter-a|b` con diámetro `clamp(112px, 10vw, 144px)`.
  - **Anillo:** de 3 px. Se mantiene `data-progress`.
  - **Marca de posición:** `data-testid="mix-platter-mark"`, de 6 × 16 px y del color del deck,
    girada `progress × 360°`.
  - **Disco interior:** del 72 %, sobre `--color-panel`, con el % de tempo, el BPM, una línea de
    1 px y el tono.
  - **Sin carátula de fondo.** `TrackCover` sale del plato.
  - **Resplandor:** suave, solo con `data-playing`.
  - **Alto:** pads y mezclador igualan el del plato. Teselas en una rejilla 4 × 2 que llena ese
    alto.
- Los tests de la tarea 7 anterior que miran la carátula del plato cambian. Anótalo.

- [ ] **Step 1: Tests en rojo.** «draws a djay-sized platter without a cover» y «turns the
  platter's mark with the track».
- [ ] **Step 2: Fallo.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Verde, tsc y biome.**
- [ ] **Step 5: Commit** «Size the mix platters like djay's».

### Task 3: Decks compactos en ventanas bajas

**Files:**
- Modify: `components/MixDecks.tsx`
- Test: `components/MixDecks.test.tsx`

**Interfaces:**
- Produces: `MixDecks` recibe `compact: boolean`. Con `compact`:
  - las ondas bajan de 88 a 64 px;
  - el plato baja a 112 px;
  - la columna exterior (`mix-side-*`) se parte en dos columnas estrechas: SYNC, MASTER y BPM en
    una, y tempo, nudge, rango y key lock en otra;
  - todos los testids siguen.

  Se marca con `data-compact="true"` en `mix-decks`.
- Produces: `useCompactDecks(): boolean`, cierto cuando `window.innerHeight < 860`. Escucha
  `resize` con un `matchMedia('(max-height: 859px)')`.

- [ ] **Step 1: Tests en rojo.**
  - «compacts the decks in a short window and keeps every control».
  - «returns to full decks when the window grows».
- [ ] **Step 2: Fallo.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Verde, tsc y biome.**
- [ ] **Step 5: Commit** «Compact the mix decks in short windows».

### Task 4: Modo Reproductor en la app

**Files:**
- Create: `components/PlayerSwitch.tsx`, el segmentado «Lista | Reproductor».
- Modify:
  - `App.tsx`, para el estado `playerMode` y la disposición;
  - `components/Toolbar.tsx`, para alojar el interruptor;
  - `components/MixBar.tsx`, donde «Salir» pasa a «Lista»;
  - `shared/shortcutDefaults.ts` y el registro de comandos, con el id `toggle-player`;
  - i18n.
- Test: `components/PlayerSwitch.test.tsx`, `components/MixBar.test.tsx` (o el de `MixDecks`
  donde ya se prueba la barra), y el test de App que monta la disposición si existe. Si no
  existe, un test de un componente `PlayerLayout` que extraigas de `App.tsx` para no engordarlo.

**Interfaces:**
- **Estado.** `playerMode: boolean` en `App`, global para todas las pestañas y no persistido:
  la app arranca en Lista.
- **Interruptor.** `PlayerSwitch({ on, onChange, disabled, disabledReason })` lleva los testids
  `player-switch-list` y `player-switch-player`, con `aria-pressed`. Se atenúa con su
  `aria-label` cuando el programa no puede.
- **Atajo.** `toggle-player` con `['mod', 'shift', 'p']`, en el grupo de la paleta de vista.
- **Disposición en Reproductor.**
  - Arriba van `MixBar` y `MixDecks`, a lo ancho del área de contenido, bajo la `Toolbar`.
  - Debajo, `SidebarPanel` y la lista de siempre. El editor no se monta.
  - Las teclas de la mezcla (`useMixKeys`) solo están activas en Reproductor.
- **Al entrar.** Si A está vacío y hay una pista elegida, `loadA(elegida)`.
- **MixBar.** `mix-exit` se queda con el texto «Lista» (clave nueva `player.list`) y Esc fuera
  de un campo vuelve a Lista.
- **Archivos.** El builder comprueba si los decks cargan una ruta suelta con onda y rejilla. Si
  no, en Archivos (`browser.source === null`) el interruptor sale atenuado y `disabledReason`
  explica por qué.

- [ ] **Step 1: Tests en rojo.**
  - «switches the tab to the player and back, keeping the list where it was».
  - «hides the editor in the player».
  - «loads the picked track on A when entering with A empty».
  - «goes back to the list with Escape from the player».
  - «toggles the player with ⌘⇧P».
- [ ] **Step 2: Fallo.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Verde, tsc y biome.**
- [ ] **Step 5: Commit** «Add a player mode that puts the mix decks over any tab's list».

### Task 5: Cargar en A o en B desde la lista

**Files:**
- Modify:
  - `components/TrackList.tsx` y su fila, para las acciones de la fila;
  - `App.tsx`, para traducir `TrackItem` a `DeckTrack` con `collectionById` o `programById`
    según el programa;
  - i18n.
- Test: `components/TrackList.test.tsx`

**Interfaces:**
- **Props nuevas de `TrackList`:** `onLoadA?(id)`, `onLoadB?(id)`, `onDeckA?: string` y
  `onDeckB?: string` (los ids cargados). Solo se pasan en Reproductor.
- **Botones de la fila.** `row-load-a` («→ A») y `row-load-b` («→ B»), visibles al pasar el
  ratón o en la fila elegida. Su hueco está siempre reservado, sin salto.
- **Teclado.** ↵ en una fila carga en B y ⇧↵ en A. En Reproductor, ↵ ya no reproduce en el
  reproductor pequeño.
- **Doble clic.** Carga en B.
- **Fila cargada.** La fila en B lleva `data-on-deck="b"` y una marca ámbar «En B». La de A
  lleva `data-on-deck="a"`.
- **Pistas que no se pueden cargar** (sin ruta): botones atenuados.

- [ ] **Step 1: Tests en rojo.**
  - «loads a row on B with Return and on A with Shift-Return».
  - «loads a row on B with a double click in the player».
  - «marks the rows on each deck».
  - «keeps Return playing in the mini player outside the player».
- [ ] **Step 2: Fallo.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Verde, tsc y biome.**
- [ ] **Step 5: Commit** «Load list rows onto either mix deck».

### Task 6: Columnas y filtros respecto a A

**Files:**
- Modify:
  - `lib/mixTest.ts` y su test, con `bpmShift`;
  - la definición de columnas de la lista (`lib/columnLayout.ts` o donde estén);
  - `components/TrackList.tsx`;
  - la barra de filtros si los filtros viven ahí;
  - i18n.
- Test: `lib/mixTest.test.ts`, `components/TrackList.test.tsx`

**Interfaces:**
- **`bpmShift(bpm?: number, bpmA?: number): number | null`.** Da el % de tempo que hay que
  mover, `(bpmA / bpm − 1) × 100`, o `null` si falta alguno.
  - `bpmShift(148, 144.44)` ≈ −2,41.
  - `bpmShift(undefined, 144)` = `null`.
  - El test fija el signo con el porqué: el % es el que marcaría el pitch de B para ir a
    tempo de A.
- **Columnas** que solo se ven mientras A tenga pista, en Lista y en Reproductor:
  - BPM con el % pequeño al lado: `row-bpm-shift`;
  - punto de tono verde o ámbar frente a A, según `keyHint`: `row-key-fit`, con
    `data-fit="fits|clashes"`.

  Sin BPM o sin tono no se muestra nada, con el hueco reservado.
- **Filtros de un toque** `filter-key-fits` y `filter-bpm-near`, con `aria-pressed`. Viven en
  la cabecera de la lista y solo salen con A cargada.
  - `bpm-near` cumple `|bpm/bpmA − 1| ≤ 0,06`.
  - Las filas sin dato pasan.
  - La búsqueda y el orden no cambian.

- [ ] **Step 1: Tests en rojo.**
  - `bpmShift`, con los valores de arriba.
  - «shows each row's tempo shift and key fit against A».
  - «hides the A columns while A is empty».
  - «filters to keys that fit A, keeping rows without a key».
  - «filters to tempos within 6 % of A».
- [ ] **Step 2: Fallo.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Verde, tsc y biome.**
- [ ] **Step 5: Commit** «Compare every list row with the track on A».

### Task 7: «Suenan como» y «Parejas» en el raíl

**Files:**
- Modify:
  - `components/SourceRail.tsx`, con los dos botones bajo un separador;
  - `App.tsx`, con la vista de parejas y la semilla de parecidas tomada del deck;
  - `components/TrackListHeader.tsx`, con el segmentado A | B;
  - `components/MixDecks.tsx`, con «Guardar pareja» atenuado entre programas;
  - i18n.
- Test: `components/SourceRail.test.tsx` (créalo si no existe),
  `components/TrackListHeader.test.tsx`, `components/MixDecks.test.tsx`

**Interfaces:**
- **Botones.** `rail-similar` y `rail-pairs` solo salen en Reproductor, y se atenúan sin pista
  en A.
- **«Suenan como».** `rail-similar` llama a `showSimilar` con la pista del deck A como semilla.
  - El segmentado `similar-seed-a|b` de la cabecera cambia la semilla a B.
  - Si el motor no está listo, el botón se ve atenuado y pulsarlo llama a `enableSimilar`.
  - La semilla sale de `mix.a.track`, no de la fila elegida.
- **«Parejas».** `rail-pairs` abre una vista de lista, como la de parecidas, con las parejas
  guardadas y las sugeridas de A, en ese orden y sin duplicados. Se busca en el programa de A.
  - Tiene la misma cabecera que parecidas, con «Parejas de {{title}}» y salida con Esc.
  - Reutiliza el mecanismo de vista de la lista que usa `similarTo`.
- **Marca de pareja.** Mientras A tenga pista, la fila de una pareja guardada de A lleva
  `data-testid="row-pair"`, el icono de Matching tenue en un hueco siempre reservado.
- **«Guardar pareja».** `mix-save-pair` se atenúa con `samePrograms === false`. Su `aria-label`
  y su tooltip dicen «Están en programas distintos» (clave nueva).

- [ ] **Step 1: Tests en rojo.**
  - «lists the tracks that sound like A, and like B when switched».
  - «invites to turn on the similar engine when it is off».
  - «lists A's saved and suggested pairs».
  - «keeps the pair button off when A and B come from different programs».
  - «marks the rows already paired with A».
- [ ] **Step 2: Fallo.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Verde, tsc y biome.**
- [ ] **Step 5: Commit** «Find tracks that sound like A and A's pairs from the rail».

### Task 8: Matching aligerado, con «Probar» que lleva al Reproductor

**Files:**
- Modify:
  - `components/MatchingSection.tsx`, que pierde el bloque de parecidas, su invitación y la
    pantalla completa;
  - `App.tsx`, donde las props de parecidas de Matching se quitan si quedan sin uso;
  - `components/Editor.tsx` si pasa props que desaparecen;
  - i18n, borrando las claves que queden sin uso.
- Test: `components/MatchingSection.test.tsx`

**Interfaces:**
- **Qué muestra Matching:** solo las parejas guardadas y las sugeridas del historial.
- **El botón de probar** (`matching-mix` o el testid que tenga hoy) llama a
  `onTry(partner)`, que en `App` hace tres cosas: `loadA(pista del editor)`,
  `loadB(partner)` y `playerMode = true`.
- **Pantalla completa de la sección.** Matching deja de maximizarse. Se borran `maximized ===
  'matching'` y el código que quede sin uso. `MixDecks` ya no se monta dentro de
  `MatchingSection`.
- **Tests que se borran:** las parecidas, la invitación y la pantalla completa de Matching.
  Lista cada uno en el informe con lo que hacía; son los que se mueven al Reproductor.

- [ ] **Step 1: Tests en rojo.**
  - «offers only saved and suggested pairs».
  - «opens the player with the editor's track on A and the pair on B».
- [ ] **Step 2: Fallo.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Verde, tsc y biome.**
- [ ] **Step 5: Commit** «Keep Matching to the pairs you play and try them in the player».

### Task 9: Lista y decks conviven: pastilla, «Editar» y un solo sonido

**Files:**
- Modify:
  - `App.tsx`;
  - `components/Toolbar.tsx`, con la pastilla;
  - el reproductor pequeño, donde arranca;
  - `components/MixDecks.tsx`, con «Editar» en la cabecera del deck;
  - `components/TrackList.tsx`, con «Editar» en la fila en Reproductor;
  - i18n.
- Test: `components/Toolbar.test.tsx`, `components/MixDecks.test.tsx`, el test del
  reproductor pequeño, y el de App o `PlayerLayout`.

**Interfaces:**
- **Pastilla.** En Lista, mientras suene algún deck, la `Toolbar` muestra `player-pill` con
  «▶ A · B».
  - Un clic en ella vuelve al Reproductor.
  - Su ■ (`player-pill-stop`) para los dos.
  - Va en un hueco reservado, sin salto.
- **Un solo sonido.**
  - Arrancar el reproductor pequeño pausa los dos decks, con `mix.a.pause()` y `mix.b.pause()`.
  - Arrancar un deck ya pausa el reproductor pequeño (`onStart` de `useMixDecks`). Se mantiene.
- **«Editar».** `mix-edit-a|b` en la cabecera del deck, y `row-edit` en la fila en Reproductor.
  Las dos llaman a `editTrack(id)`, que:
  - pone `playerMode = false`;
  - elige esa fila;
  - abre el editor.

  Los decks no se paran.

- [ ] **Step 1: Tests en rojo.**
  - «shows a pill to go back to the playing decks from the list».
  - «stops both decks from the pill».
  - «pauses the decks when the mini player starts».
  - «edits a deck's track in the list without stopping the decks».
- [ ] **Step 2: Fallo.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Verde, tsc y biome.**
- [ ] **Step 5: Commit** «Keep the decks playing in the list with a pill, one sound at a time».

### Task 10: Vúmetro estéreo como el de djay

Pedido por Vicent el 05/12 con una captura del vúmetro de djay 6.

**Files:**
- Modify: `hooks/useMixDecks.ts`, donde está el analizador por deck tras el fader;
  `components/MixDecks.tsx`, en `Meter` y `Channel`.
- Test: el test de `useMixDecks` y `components/MixDecks.test.tsx`.

**Interfaces:**
- **Motor.** `MixDeckControls.levels(): [number, number]` da el pico de izquierda y derecha, de
  0 a 1. Sale de un `ChannelSplitter` con un `AnalyserNode` por canal, después del fader, y vale
  `[0, 0]` parado. Sustituye a `level()`, que se borra si queda sin uso. Cada analizador
  reutiliza un solo `Float32Array`, no uno por fotograma.
- **Vista.** `mix-meter-a|b` son dos barras finas juntas, `mix-meter-a-l` y `mix-meter-a-r`, de
  20 segmentos de 3 px con 1 px de hueco.
  - **Escala en dB:** de −48 a 0 dBFS. Un segmento se enciende si `20·log10(pico) ≥` su umbral.
  - **Colores:** verde hasta −9 dB, ámbar de −9 a −3 dB, rojo por encima.
  - **Marca de pico:** el segmento más alto alcanzado se queda encendido 1 s y luego cae.
  - **Caída:** suave, de unos 20 dB por segundo, como un VU de verdad.
  - Se pinta por fotograma con rAF solo mientras suena, sin estado de React.

- [ ] **Step 1: Tests en rojo.**
  - «reads each side's peak after the fader».
  - «lights the segments on a dB scale».
  - «holds the peak for a second».
  - «lets the level fall smoothly when the deck stops».
- [ ] **Step 2: Fallo.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Verde, tsc y biome.**
- [ ] **Step 5: Commit** «Meter each mix channel in stereo on a dB scale like djay».

### Task 11: Medir y revisar en la app real

**Files:**
- Modify: `apps/desktop/.claude/skills/run-desktop/shoot-mix.tmp.mjs`. Es temporal, sin
  seguimiento, y se borra antes del merge. Que entre en Reproductor con el atajo o con el
  interruptor.

- [ ] **Step 1:** Puerta entera, con los tres tsc, `biome lint src scripts` y la suite
  completa, con código de salida 0.
- [ ] **Step 2:** `electron-vite build` dentro de `lockf`.
- [ ] **Step 3:** Capturas en Reproductor en los 8 idiomas, a 1440 × 900, 1280 × 800 y
  1080 × 620. Estados:
  - A sola;
  - A y B sonando;
  - «Suenan como»;
  - «Parejas»;
  - filtros activos.

  La lista conserva 5 filas o más. Sin desbordes `mix-*`, `row-*`, `rail-*` ni `player-*`.
- [ ] **Step 4:** Revisión visual frente a `player.png` y los criterios de Apple del spec.
  Corrige lo que se desvíe en commits propios, con test si es comportamiento.
- [ ] **Step 5:** Informe con las capturas, los desbordes por idioma y lo corregido. Incluye
  los deferred minors del ledger para el review final.
