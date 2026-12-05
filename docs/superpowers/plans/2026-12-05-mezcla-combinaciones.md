# Mezcla para probar combinaciones · Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rehacer la mezcla a pantalla completa de Matching según el boceto aprobado: barra
propia con el medidor 4×4, ondas bajas, decks con carátula y PLAY/CUE grandes, mezclador con
vúmetro y un buscador protagonista para probar pistas en B.

**Architecture:** La vista vive en `components/MixDecks.tsx`, que monta `MatchingSection.tsx`
solo en pantalla completa. El motor es `hooks/useMixDecks.ts`. Las piezas nuevas grandes van en
ficheros propios (`MixBar.tsx`, `MixBrowser.tsx`, `TrackCover.tsx`) para que `MixDecks.tsx`, que
ya tiene 1.086 líneas, no crezca. La lógica pura (tiempo del compás, filtros, orden del
buscador) va en `lib/mixTest.ts` y su test.

**Tech Stack:** Electron, React 19, TS, Tailwind v4, TanStack Query, i18next (en, es, ca, de,
fr, it, pt-BR, ja), Vitest con jsdom, Biome.

**Spec:** `docs/superpowers/specs/2026-12-05-mezcla-combinaciones-design.md`. El boceto es el
fichero `project/Combos.dc.html` del artifact https://claude.ai/artifact/1Hd4Wt3JBa6jPumf8prKeJ.
La copia local está en `/tmp/claude-501/s/616167982659/scratchpad/mix/project/Combos.dc.html`:
léela para medidas y colores.

## Global Constraints

- Worktree `/Users/vicent/code/surco/.claude/worktrees/similar-show-more`, rama
  `mezcla-matching`, app en `apps/desktop`. No mergear ni hacer push.
- **TDD estricto.** Ver el test en rojo antes de implementar. Selectores siempre por
  `data-testid`. Cada test lleva un comentario corto con el porqué.
- **Comentarios en Surco:** solo el porqué, nunca qué hace el código. El código que el cambio
  deja sin uso se borra en el mismo commit.
- **Commits:** título descriptivo en inglés, sin cuerpo, sin co-autor, nunca `--no-verify`. Un
  commit por tarea.
- **Tests cambiados:** antes de invertir o borrar una aserción existente, para y dime qué deja de
  hacer la app.
- **Tareas pesadas** (suite entera, builds, apps de prueba) siempre con
  `lockf /tmp/surco-heavy.lock <cmd>`, nunca dos a la vez.
- **Prohibido** borrar o mover nada bajo homedir, `$HOME` o `~/Library`. No tocar
  `~/Library/Pioneer` ni `~/rekordbox-recuperacion`.
- **Comprobaciones por tarea:**
  - tsc con `tsconfig.web.json`; con `.node` y `.scenarios` si tocas main o los escenarios.
  - `biome check` de los ficheros tocados.
  - Tests del fichero desde `apps/desktop` con `node ../../node_modules/vitest/vitest.mjs run <ruta>`.
- **Al final, la puerta entera:** los tres tsc, `biome lint src scripts` y la suite completa
  desde `apps/desktop`, con código de salida 0.
- **i18n:** toda cadena nueva en los 8 locales (`src/renderer/src/i18n/locales/*.json`), con
  tuteo. Sin «—» ni «:» explicativos.
- **UI sin saltos:** loaders y estados nunca cambian el tamaño de un control. Textos que cambian
  van en anchos reservados.
- **Colores del boceto:**
  - A: `--color-accent` (#7aa2f7).
  - B: el ámbar del badge actual (`BADGE.B` en `MixDecks.tsx`).
  - Rojo solo para el compás 1 y los drops.
  - Usar tokens `var(--color-…)` existentes, nunca hex sueltos si hay token.

## Review Focus

1. **Pista sin rejilla o sin BPM** en A o B. El medidor 4×4 apaga esa fila, sin casilla
   encendida. El % de BPM del buscador dice «—» y nada revienta (Tarea 1 y Tarea 7).
2. **B vacío** (todavía no hay candidata). La barra dice solo A y el deck B tiene el mismo
   tamaño, con plato de carátula neutra, anillo a 0 y PLAY deshabilitado (Tareas 2, 5 y 7).
3. **Fichero sin carátula, o lectura que falla.** Se queda el hueco neutro del mismo tamaño, sin
   reintentos en bucle (Tarea 3).
4. **Esc con texto en el buscador.** Borra el texto y no sale de la mezcla (Tarea 7).
5. **Espacio con el foco en el buscador.** Escribe un espacio y no arranca los decks (Tarea 7).

---

### Task 1: Tiempo del compás y medidor 4×4

**Files:**
- Modify: `apps/desktop/src/renderer/src/lib/mixTest.ts`, `lib/mixTest.test.ts`
- Modify: `apps/desktop/src/renderer/src/components/MixDecks.tsx`. `PhaseMeter` y la fase de
  `useMeeting` se sustituyen por `BeatMeter`; borra lo que deje de usarse.
- Test: `components/MixDecks.test.tsx`

**Interfaces:**
- Produces: `barBeat(grid: readonly { ms: number; beat: number }[], ms: number): 1 | 2 | 3 | 4 | null`
  en `lib/mixTest.ts`. Devuelve el `beat` del último golpe de la rejilla en `ms` o antes, y
  `null` si no hay rejilla o si `ms` cae antes del primer golpe.
- Produces: el componente `BeatMeter({ a, b }: { a: 1|2|3|4|null; b: 1|2|3|4|null })` en
  `MixDecks.tsx`. Por ahora no se monta en ningún sitio fijo: lo coloca la Tarea 2.
- Produces: `data-testid="mix-beat-a"` y `"mix-beat-b"` (filas) y `"mix-beat-a-3"` (casilla).
  La casilla encendida lleva `data-on="true"`. Cada fila lleva `aria-label` con el tiempo
  (clave i18n `editor.mixBeatOf`: «A, tiempo 3»).

- [ ] **Step 1: Tests en rojo.**
  - En `mixTest.test.ts`: `barBeat` con la rejilla `GRID` (golpes cada 500 ms, beat 1-4) da
    `1` en 0 ms, `2` en 500, `2` en 999, `1` en 2000 y `null` en -10. Con la rejilla vacía da
    `null`.
  - En `MixDecks.test.tsx`: «shows on which beat of the bar each deck is, the 1 on the red bar
    line». Con `a.position = () => 1000` y `b.position = () => 1500`, `mix-beat-a-3` tiene
    `data-on="true"` y `mix-beat-b-4` también. Con `b` sin rejilla, ninguna casilla de
    `mix-beat-b` está encendida.
- [ ] **Step 2: Ejecutar y ver el fallo.**
- [ ] **Step 3: Implementar.** `BeatMeter` lee la posición de cada deck con `useBothHeads`
  (como `useMeeting`) y solo vuelve a pintar cuando cambia el tiempo. La casilla 1 es 1,25 veces
  más ancha y lleva un borde rojo tenue. La encendida va en el color del deck. Tamaño del
  boceto: 132 × 25 px.
- [ ] **Step 4: Tests en verde, tsc y biome.**
- [ ] **Step 5: Commit** «Show each deck's beat of the bar in a CDJ-style four-step meter».

### Task 2: Barra propia de la mezcla

**Files:**
- Create: `apps/desktop/src/renderer/src/components/MixBar.tsx`
- Modify: `components/MatchingSection.tsx` (en pantalla completa no monta `SectionHeader`),
  `components/MixDecks.tsx` (`MixQuantize` pasa a la barra; `DropsPill` se mueve a la barra con
  su botón «Alinear»), i18n.
- Test: `components/MixDecks.test.tsx`

**Interfaces:**
- Consumes: `BeatMeter` (Tarea 1), `DropsPill`, `MixQuantize`.
- Produces: `MixBar({ a, b, meter, drops, mix, onExit })`, donde `a` y `b` son
  `CollectionTrack | undefined`, y `meter` y `drops` son `React.ReactNode`. Rejilla de tres
  columnas: título y A → B a la izquierda, `meter` en el centro exacto, y a la derecha `drops`,
  Quantize y «Salir» con `<kbd>esc</kbd>`. Testids: `mix-bar`, `mix-bar-a`, `mix-bar-b`,
  `mix-exit`.
- Produces: `onExit` llama a `setMaximized(null)` de `useMaximizedSection`.

- [ ] **Step 1: Tests en rojo.**
  - «replaces the section header with the mix's own bar»: en pantalla completa no existe
    `[data-maximize-for="matching"]` ni el título «Matching», y sí `mix-bar`.
  - «leaves full screen and stops both decks from Exit»: clic en `mix-exit` desmonta
    `mix-decks` y llama a `mix.a.pause` y `mix.b.pause`.
  - «names A and B in the bar, and A alone while B is empty».
  - Ajusta el helper `maximize()` del test para que pueda salir con `mix-exit`. Avísame si
    alguna aserción existente tiene que cambiar.
- [ ] **Step 2: Fallo.**
- [ ] **Step 3: Implementar.** Barra de 52 px con un borde inferior `--color-line`. Deja
  `padding-left` para los semáforos de macOS, igual que la cabecera actual en pantalla completa.
  Esc ya sale por el listener propio de la sección maximizada (ver el comentario en
  `App.tsx:5547`); no lo dupliques.
- [ ] **Step 4: Verde, tsc y biome.**
- [ ] **Step 5: Commit** «Give the full-screen mix its own bar with the beat meter, drops and
  exit».

### Task 3: Carátula de una pista de la colección

**Files:**
- Create: `apps/desktop/src/renderer/src/components/TrackCover.tsx`,
  `components/TrackCover.test.tsx`

**Interfaces:**
- Produces: `TrackCover({ path, size, radius, testid })`, con `path: string | null`,
  `size: number` en px y `radius: number`. Pide `window.api.readCover(path)` con `useQuery`
  (clave `['mix-cover', path]`, `staleTime: Infinity`, `retry: false`) y pinta `thumbUrl` en un
  `<img>` de `size` × `size`. Sin carátula, con error o mientras carga, pinta un hueco neutro del
  mismo tamaño (`bg-[var(--color-panel-2)]`). La imagen aparece con un fundido de opacidad, no
  con un cambio de tamaño.
- Testids: `${testid}` en el contenedor; `data-loaded="true"` cuando hay imagen.

- [ ] **Step 1: Tests en rojo.**
  - «draws the file's cover once it is read»: el mock `readCover` resuelve
    `{ thumbUrl: 'surco://cover/x' }` y aparece `img[src="surco://cover/x"]`.
  - «holds a neutral square the same size when the file has none or the read fails»: con
    `null` y con un rechazo, el contenedor mide `size` (por estilo) y no hay `img`.
  - «reads each file once however many times it is drawn»: dos `TrackCover` con la misma ruta
    llaman una vez a `readCover`.
  - «asks nothing for a track with no file»: `path` es `null`.
- [ ] **Step 2: Fallo.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Verde.**
- [ ] **Step 5: Commit** «Draw a collection track's cover at a fixed size while it loads».

### Task 4: Ondas bajas con la cuenta atrás dentro y B en ámbar

**Files:**
- Modify: `components/MixDecks.tsx` (`Lane`, rejilla del bloque de ondas), y `CueWave.tsx` solo
  si hace falta pasarle el color.
- Test: `components/MixDecks.test.tsx`

**Interfaces:**
- Produces: `Lane` mide 64 px de alto. La cuenta atrás va dentro, en una pastilla arriba a la
  izquierda con el badge, en `--color-fg` (no en rojo). Texto con la clave nueva
  `editor.mixDropIn`: «drop en {{bars}} compases» (sin drop: vacío y con el ancho reservado). La
  línea del «ahora» va en el centro horizontal. La onda de B va en ámbar.
- Si `CueWave` no acepta color, añádele una prop `tone?: 'accent' | 'amber'` que cambie su
  `body` (hoy sale de `--color-accent` en `CueWave.tsx:204`).

- [ ] **Step 1: Tests en rojo.**
  - «counts each lane down to its next drop inside the lane» (adapta el test actual «counts
    each lane down…»: mismo dato, nuevo texto; avísame del cambio de aserción).
  - «draws B's wave in B's colour» (`data-tone="amber"` en la onda de B).
- [ ] **Step 2: Fallo.**
- [ ] **Step 3: Implementar.** Quita la columna de 7rem de etiquetas: ahora van dentro de la
  onda.
- [ ] **Step 4: Verde, tsc y biome.**
- [ ] **Step 5: Commit** «Lower the mix waves and count down to the drop inside each lane».

### Task 5: Decks con carátula, PLAY/CUE debajo y «Guardar pareja» en B

> Hecha (08e7441c1..cf6f4bc3e). Su disposición en tarjeta la sustituye la Tarea 6 tras el
> rediseño moderno; se conservan `DeckPlay`, `mix-save-pair`, los pads con el tiempo en el
> `title` y las carátulas de la barra.

**Files:**
- Modify: `components/MixDecks.tsx` (`DeckPanel`), `components/MatchingSection.tsx` (el
  `onSave` de la tira pasa a la tarjeta B), i18n.
- Test: `components/MixDecks.test.tsx`

**Interfaces:**
- Consumes: `TrackCover` (Tarea 3).
- Produces: la tarjeta del deck es una rejilla.
  - **Columna izquierda, 112 px:**
    - `TrackCover` de 112 px y radio 10, con el badge de la letra arriba a la izquierda.
    - Debajo, PLAY: `data-testid="cues-play"`, píldora de 52 px de alto que ocupa lo que queda,
      del color del deck cuando suena (`aria-pressed`).
    - Al lado, CUE: `data-testid="mix-cue"`, círculo de 52 px con borde ámbar.
  - **Columna derecha:**
    - Cabecera (título, artista, tono con «encaja/choca», BPM, %, tiempo restante).
    - Vista general de 28 px.
    - Una fila con los 8 pads de 28 px, sin tiempo debajo y con el tiempo en el `title`. Los
      testids `mix-pad-A`… se mantienen. En la misma fila van salto, loop y MASTER/SYNC/key
      lock.
    - El tempo con ‹‹ ››, el rango y el key lock.
  - Borde interior de 1 px del color del deck al 35 %.
  - En B, botón `data-testid="mix-save-pair"` en la cabecera, que llama al `onSave` de hoy.
  - La tira `MixNext` pierde su botón de guardar (lo sustituye la Tarea 7).

- [ ] **Step 1: Tests en rojo.**
  - «puts each deck's cover above its PLAY and CUE».
  - «saves the pair from deck B».
  - «keeps an empty B the size of a loaded one, its PLAY disabled».
  - El test «shows each pad with its colour and time…» pasa a leer el tiempo del `title`:
    avísame del cambio.
- [ ] **Step 2: Fallo.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Verde, tsc y biome.**
- [ ] **Step 5: Commit** «Lay each mix deck out as a card with its cover above PLAY and CUE».

### Task 6: Ondas a todo lo ancho y cabeceras de deck en espejo

**Files:**
- Modify: `components/MixDecks.tsx` (`Lane`, `MixDecks`, `DeckPanel` y lo que salga de él),
  `components/MatchingSection.tsx` si el contenedor de pantalla completa pone márgenes.
- Test: `components/MixDecks.test.tsx`

**Interfaces:**
- Consumes: `TrackCover` (Tarea 3), `DeckPlay` y `mix-save-pair` (Tarea 5), `barBeat` y la
  rejilla `{ ms, beat }[]` de cada deck.
- Produces:
  - Bloque de ondas `data-testid="mix-lanes"` a todo lo ancho (sin padding lateral ni borde
    redondeado), dos filas de 88 px. La línea del «ahora» en el centro con un triángulo blanco
    arriba y otro abajo. Se mantiene todo lo de la Tarea 4 (pastilla con badge y cuenta atrás
    dentro, ahora abajo a la izquierda; B en ámbar).
  - Números de compás sobre cada onda: `data-testid="mix-bar-number"`, uno por cada tiempo 1
    visible de la rejilla, contados desde el primer tiempo 1 de la pista (el primero es 1). Sin
    rejilla, ninguno. Se pintan en `--color-fg` al 45 %.
  - Cabecera de deck `data-testid="mix-head-a"` / `"mix-head-b"`. B en espejo
    (`flex-row-reverse`, texto a la derecha):
    - carátula 40 px radio 8 con la letra en la esquina inferior;
    - título 15 px semibold; debajo, artista · tono, y solo en B «encaja/choca» frente a A;
    - tiempo restante 20 px tabular;
    - en B, `mix-save-pair` junto al tiempo.
  - La vista general queda debajo de su cabecera, a lo ancho de la mitad, 30 px.
  - Las dos cabeceras van en dos columnas iguales con 40 px de hueco central.
- Los controles del deck (pads, tempo, PLAY, CUE…) se quedan de momento debajo, en una fila
  sencilla; la Tarea 7 los coloca. No se borra ningún control ni testid.

- [ ] **Step 1: Tests en rojo.**
  - «numbers each bar from the track's first downbeat» (rejilla falsa con tiempos 1..4 que
    empieza en 3: el primer número es 1 en el primer tiempo 1).
  - «shows no bar numbers on a track without a grid».
  - «mirrors deck B's header and says whether its key fits A».
  - «says nothing about A's key fitting» (el veredicto solo en B).
  - Si un test existente lee el veredicto en A, dime qué aserción cambia antes de cambiarla.
- [ ] **Step 2: Fallo.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Verde, tsc y biome.**
- [ ] **Step 5: Commit** «Run the mix waves edge to edge with bar numbers and mirrored deck headers».

### Task 7: Platos, pads en teselas, columna exterior y fila de transporte

**Files:**
- Modify: `components/MixDecks.tsx`, i18n si hace falta una etiqueta («SALTO», «LOOP» ya existen
  como claves? usa las existentes; si no, claves nuevas en los 8 locales).
- Test: `components/MixDecks.test.tsx`

**Interfaces:**
- Consumes: `TrackCover`, `Played`/`useDeckHead` para la posición, `DeckPlay`, `TempoSlider`,
  `Nudge`, `SizeSelect`, `mix-cue`, `mix-call-*`, MASTER/SYNC/key lock tal como están.
- Produces (fila del deck, A de izquierda a derecha y B en espejo):
  - **Columna exterior, 64 px** `data-testid="mix-side-a|b"`: SYNC (relleno del color del deck
    si activo), MASTER, BPM 16 px tabular, tempo vertical (el `TempoSlider` de hoy girado o en
    `writing-mode: vertical-lr`, con el mismo rango y testids), ‹‹ ›› del nudge, el rango y el
    key lock.
  - **Pads** `data-testid="mix-pads-a|b"`: rejilla 4 × 2, teselas de 44 px de alto, radio 8.
    Cada una: la letra en un cuadrito de su color, el nombre del cue (`name`) en una línea con
    elipsis si lo tiene, y el tiempo debajo en tabular. Vacías: borde punteado y letra en
    `--color-fg-faint`. Los testids `mix-pad-A`… y el `title` con el tiempo se mantienen.
  - **Plato** `data-testid="mix-platter-a|b"`: círculo de `clamp(128px, 20vh, 176px)`.
    - Fondo: `TrackCover` a tamaño completo y redondo, con un velo radial oscuro.
    - Anillo de 5 px con `conic-gradient` del color del deck hasta la fracción sonada
      (`data-progress` con la fracción a dos decimales) y `--color-panel-2` el resto.
    - Resplandor del color del deck solo mientras suena (`data-playing`).
    - En el centro: % de tempo (11 px), BPM (28 px, tabular, −0,02em), tono (12 px; en B, ámbar
      si choca y verde si encaja; en A, `--color-fg`).
    - El anillo se pinta por fotograma con el mismo `useDeckHead` que el resto, sin estado de
      React por fotograma.
  - **Fila de transporte** `data-testid="mix-transport-a|b"`: PLAY (`DeckPlay`, 84 × 44, radio
    12, relleno del color del deck mientras suena), CUE (72 × 44, texto ámbar), SALTO ‹ n ›,
    LOOP ‹ n ›, CALL ‹ ›. En espejo en B. El crossfader va entre las dos filas (la Tarea 8 lo
    deja en su sitio final; aquí basta con moverlo).
  - Orden de la franja: `[lado A][pads A][plato A][mezclador][plato B][pads B][lado B]`.
- Ningún control desaparece: los tests existentes de SYNC, MASTER, key lock, nudge, rangos,
  loops, saltos, CALL y pads siguen en verde sin cambiar aserciones, salvo las de colocación,
  que debes listar antes de cambiar.

- [ ] **Step 1: Tests en rojo.**
  - «turns the platter's ring with the track» (`data-progress` sube al avanzar la posición).
  - «lights the platter only while its deck plays».
  - «names a pad after its cue and keeps an empty pad's letter».
  - «shows tempo, BPM and key in the platter, the key's verdict only on B».
  - «keeps every deck control, mirrored on B» (los testids de siempre existen en ambos decks).
- [ ] **Step 2: Fallo.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Verde, tsc y biome.**
- [ ] **Step 5: Commit** «Give each mix deck a platter, pad tiles and a transport row».

### Task 8: Mezclador estrecho con vúmetro, entre los platos

**Files:**
- Modify: `hooks/useMixDecks.ts` (un `AnalyserNode` por deck tras el fader),
  `hooks/useMixDecks.test.tsx`, `components/MixDecks.tsx` (`Channel`, `Mixer`).
- Test: los dos tests anteriores y `components/MixDecks.test.tsx`

**Interfaces:**
- Produces: `MixDeckControls.level(): number`, de 0 a 1. Es el pico de la última lectura del
  analizador de ese deck, y vale 0 si no está conectado o parado.
- Produces: en `Channel`, un vúmetro vertical `data-testid="mix-meter-a"` /
  `"mix-meter-b"` que se pinta por fotograma con `requestAnimationFrame` mientras el deck suena,
  y se para cuando no suena. Verde hasta 0,8, ámbar por encima.
- Produces: un knob en su mínimo (−26 dB) se ve en rojo (`data-cut="true"`).
- Ancho del mezclador: unos 170 px. Va entre los dos platos (Tarea 7) y el crossfader en el
  centro de la fila de transporte.

- [ ] **Step 1: Tests en rojo.**
  - Motor: «reads each deck's level after its fader», con un `AnalyserNode` falso en el
    `AudioContext` del test que devuelve un pico conocido.
  - Vista: «shows a level meter per channel while it plays» y «marks a knob turned all the way
    down».
- [ ] **Step 2: Fallo.**
- [ ] **Step 3: Implementar.** Conecta el analizador a la salida del fader, antes del
  crossfader, como en el DJM. Recuerda poner `frame.current = null` al limpiar el rAF, por
  StrictMode (ver `useDeckHead`).
- [ ] **Step 4: Verde.**
- [ ] **Step 5: Commit** «Meter each mix channel's level and mark a cut EQ band».

### Task 9: Buscador protagonista

**Files:**
- Create: `apps/desktop/src/renderer/src/components/MixBrowser.tsx`
- Modify: `components/MatchingSection.tsx` (sustituye a `MixNext`, que se borra con
  `searchCollection` si deja de usarse), `lib/mixTest.ts` y su test, i18n.
- Test: `components/MixDecks.test.tsx` (o `MixBrowser.test.tsx` si queda más claro)

**Interfaces:**
- Consumes: `TrackCover` (Tarea 3), `keyHint` (`lib/mixTest.ts`), y `MatchingPartner`,
  `suggested` y `similar` de `MatchingSection`.
- Produces: `browserRows(input): BrowserRow[]` en `lib/mixTest.ts`, con
  `BrowserRow = { track: CollectionTrack; why: 'pair' | 'suggested' | 'alike' }`.
  - **Vista «Para esta pista»:** primero las parejas guardadas (buscadas en la colección por
    `contentId` para tener el BPM), después las sugeridas y después las que suenan parecido.
    Sin duplicados y sin la pista A.
  - **Vista «Toda la biblioteca»:** búsqueda por palabras sobre artista, título, tono y BPM
    redondeado (misma regla `foldText` que `searchCollection`), con un máximo de 50 filas.
  - **Filtros:** `keyFits` usa `keyHint(...) === 'fits'`, con la misma regla que el aviso.
    `bpmNear` cumple `|bpm/bpmA − 1| ≤ 0,06`.
  - **Filas sin BPM o sin tono:** pasan los filtros como «no se sabe» y no se ocultan.
- Produces: `bpmShift(bpm?: number, bpmA?: number): number | null` en `lib/mixTest.ts`, el % de
  tempo que habría que mover.
- Produces: `MixBrowser({ collection, program, partners, suggested, similar, a, onB, playing, onLoad, onSwap })`.
  - Campo de 40 px `data-testid="mix-search"`, que ⌘F enfoca.
  - Segmentado con `mix-view-for` y `mix-view-all`.
  - Filtros `mix-filter-key` y `mix-filter-bpm` con `aria-pressed`.
  - Lista con `role="listbox"`; filas `data-testid="mix-row"` con `role="option"` y
    `aria-selected`. La fila cargada en B lleva `data-on-b="true"`.
  - Botón `mix-row-load` con el texto «Probar en B».
  - Pie con los atajos (`mix-keys`).
- **Teclado:**
  - ↑ ↓ desde el campo o la lista mueven la selección.
  - ↵ en una fila llama a `onLoad`, o a `onSwap` si `playing`, como hacían los chips.
  - Esc en el campo con texto lo borra y para la propagación. Con el campo vacío, Esc lo suelta
    (`blur`) y deja salir.
  - Espacio en el campo escribe: no lo reclama la mezcla, porque `isTypingTarget` ya lo deja
    pasar.
  - Comprueba que el Enter de `useMixKeys` (en `MixDecks.tsx`) no se come el ↵ de una fila:
    una fila es `role="option"` y ya está excluida.

- [ ] **Step 1: Tests en rojo.**
  - `mixTest`:
    - orden y sin duplicados de «Para esta pista»;
    - búsqueda por tono («8A») y por BPM («128»);
    - tope de 50;
    - filtros, incluida una fila sin BPM;
    - `bpmShift(148, 144.44)` ≈ 2,46 y `bpmShift(undefined, 144)` = `null`.
  - Vista:
    - «loads the picked row onto B with Return» y «swaps it on the beat while B plays»;
    - «clears the search with Escape before leaving full screen»;
    - «types a space in the search instead of starting the decks»;
    - «focuses the search with ⌘F»;
    - «marks the row on B»;
    - «filters to keys that fit A».
  - Sustituyen a los tests de `MixNext` (chips, «loads the first track found on Enter»,
    flechas): lista cada uno y dime qué hacía antes de borrarlo.
- [ ] **Step 2: Fallo.**
- [ ] **Step 3: Implementar.**
  - Filas de 44 px con estas columnas:
    - ▶ (o el badge B si está cargada),
    - `TrackCover` de 30 px,
    - título · artista,
    - BPM con el %,
    - tono con punto verde o ámbar y «encaja/choca»,
    - por qué («Pareja guardada», «Sugerida», «Suena parecido»; sin porcentaje, porque `similar`
      no trae puntuación),
    - «Probar en B», visible al pasar el ratón o en la fila elegida.
  - El buscador ocupa todo el alto que sobra (`flex-1 min-h-0`) y la lista hace scroll.
  - Cabeceras de columna (Título, Artista, BPM, Tono, Por qué) con las claves que ya existan en
    la lista de pistas si las hay; atajos al pie en una línea de 28 px.
- [ ] **Step 4: Verde, tsc y biome.**
- [ ] **Step 5: Commit** «Make the mix's track browser the place to try tracks on B».

### Task 10: Medir y revisar en la app real

**Files:**
- Modify: `apps/desktop/.claude/skills/run-desktop/shoot-mix.tmp.mjs`, que es temporal, sin
  seguimiento y se borra antes del merge.

- [ ] **Step 1:** Puerta entera (los tres tsc, `biome lint src scripts` y la suite completa) con
  código de salida 0.
- [ ] **Step 2:** Compilar con `electron-vite build`, dentro de `lockf`.
- [ ] **Step 3:** Capturas con `shoot-mix.tmp.mjs` en los 8 idiomas, a 1440 × 900, 1280 × 800
  y la ventana mínima 1080 × 620 (el plato baja a 128 px y el buscador conserva sus filas),
  en estos estados:
  - parada;
  - las dos sonando;
  - alineadas;
  - con texto en el buscador.

  El script ya registra los elementos `mix-*` que desbordan. La lista debe salir vacía.
- [ ] **Step 4:** Revisión visual contra el boceto `Modern.dc.html` y los criterios de diseño de
  Apple del spec.
  Corrige lo que se desvíe, con su test si es comportamiento, en commits propios.
- [ ] **Step 5:** Informe: capturas, desbordes por idioma y qué se corrigió.
