# Análisis de otro audio: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que Surco detecte las pistas de rekordbox cuyo análisis es de otro audio, mida el desplazamiento por tramos, avise en el editor y en «Para revisar», y con un clic recoloque cues y rejilla y escriba la onda nueva al guardar.

**Architecture:** Un módulo puro compartido (`src/shared/otherAudio.ts`) decide sospecha, mide tramos correlando palabras PWV5 viejas contra las de hoy (`cueWaveWords`, mismo formato, 150/s) y desplaza cues y rejilla. Main lo alimenta (EXT, caché de palabras, ffprobe), lo expone por IPC, guarda las entradas en un store como `gridReviewStore` y barre la biblioteca con prioridad `renew`. El renderer pinta el aviso del boceto, añade la acción de borrador `relocate` y el guardado escribe las secciones de onda con `replaceSection` y copias como `writeGridFiles`.

**Tech Stack:** Electron, TypeScript, React, Vitest, Biome.

**Spec:** `docs/superpowers/specs/2026-12-17-analisis-de-otro-audio-design.md` (boceto https://claude.ai/artifact/QJs4nuQc7RGeQTH4uP6e7J).

## Global Constraints

- Solo rekordbox. Traktor, Engine, Serato y VirtualDJ no cambian.
- Nada se mueve sin el clic en Recolocar; con medida no segura no hay Recolocar.
- Bandas de sospecha (duración real − tramo PWV5): sin pérdida (wav, aif, aiff, flac, alac/m4a sin pérdida) fuera de −20 … +20 ms; mp3 fuera de −120 … +40 ms; m4a/aac fuera de −90 … +20 ms.
- Medida: ventanas de 10 s, paso 5 s, alcance ±1,5 s, pico ≥ 0,9 y margen sobre el segundo pico; mismo tramo ±3 ms; segura si ≥ 80 % de las ventanas con música valen, ≤ 4 tramos, cada tramo ≥ 20 s y cada salto en una pausa de la onda de hoy. `shiftMs` = dónde suena hoy − dónde estaba. `fromMs` de un tramo = mitad de la pausa del salto, en la línea de tiempo vieja.
- Tras Revisada: se recuerda por huella (fichero y análisis); sin aviso, fuera de «Para revisar», el lote vuelve a trabajarla. Huella cambiada = se vuelve a mirar.
- Recolocar parte de la rejilla guardada en rekordbox, no de la del borrador; el candado del DJ se conserva; un bucle mueve inicio y fin cada uno con su tramo.
- rekordbox: pruebas solo en copias de master.db y share fuera de ~/Library; ningún test borra ni mueve rutas de homedir; la escritura va por la cola que exige rekordbox cerrado.
- Campos nuevos opcionales; ningún namespace de caché existente cambia (uno nuevo para este resultado sí).
- Trabajo pesado nunca en el main fuera de la cola de análisis; el barrido usa prioridad `renew`, una pista a la vez.
- Textos en todos los idiomas, tuteo, sin guion largo ni dos puntos explicativos. Comentarios explican el porqué.
- Suites, banco y apps de prueba bajo `lockf /tmp/surco-heavy.lock`. Commits por funcionalidad, rutas exactas, título solo.

## Review Focus

- Un MP3 con su desfase de códec normal (−64 ms) no debe avisar nunca.
- Una pista sin sección PWV5 (análisis viejo o vacío) ni avisa ni falla.
- El NAS se desmonta a mitad del barrido: sin errores visibles, la pista se reintenta otra vez, nada se marca como revisado.
- ⌘Z tras Recolocar devuelve cues y rejilla del borrador anteriores, incluido un Auto previo.
- Guardar con rekordbox abierto: no se escribe ni la onda ni la rejilla, y el aviso sigue (no se da por recolocada en disco).

---

### Task 1: Medida pura (`src/shared/otherAudio.ts`)

**Files:**
- Create: `apps/desktop/src/shared/otherAudio.ts`
- Test: `apps/desktop/src/shared/otherAudio.test.ts`

**Interfaces:**
- Produces:
  - `type OtherAudioFormat = 'lossless' | 'mp3' | 'aac'`
  - `formatOfFile(path: string, lossless?: boolean): OtherAudioFormat`
  - `spanSuspect(format: OtherAudioFormat, fileMs: number, spanMs: number): boolean`
  - `interface OtherAudioPiece { fromMs: number; shiftMs: number }`
  - `interface OtherAudioShift { pieces: OtherAudioPiece[]; sure: boolean }`
  - `measureOtherAudio(was: Uint16Array, now: Uint16Array): OtherAudioShift | null` (palabras PWV5 de 150/s; null si no hay música que medir)
  - `shiftAt(ms: number, pieces: OtherAudioPiece[]): number`

- [ ] **Step 1: Tests que fallan.** Palabras sintéticas con `cueWaveWord` (bombos cada 400 ms con altura, silencio entre partes):
  - `spanSuspect('mp3', 300000 - 64, 300000)` es false; `spanSuspect('lossless', 300132, 300000)` es true; `spanSuspect('lossless', 299994, 300000)` es false.
  - Una pista desplazada entera +40 ms: un tramo `{fromMs: 0, shiftMs: 40±1}`, `sure: true`.
  - Pausa de 150 ms en la línea vieja a 159 s que en la nueva dura 295 ms, todo empezando 75 ms antes: tramos `[−75±1, +70±1]`, el segundo con `fromMs` dentro de la pausa vieja, `sure: true`.
  - El mismo salto sin pausa (en plena música): `sure: false`.
  - Un tramo de 12 s: `sure: false`.
  - Ruido sin parecido entre `was` y `now`: `sure: false`.
  - Todo silencio: `null`.
  - `shiftAt` usa el tramo cuyo `fromMs` es el último ≤ ms.
- [ ] **Step 2:** `npx vitest run src/shared/otherAudio.test.ts` desde `apps/desktop`: FALLA (módulo no existe).
- [ ] **Step 3: Implementar.** Señal = altura de la palabra (bits de altura de `cueWaveWord`). Correlación normalizada por ventana con alcance ±1,5 s (225 columnas) y afinado parabólico; margen de pico como `REPLACE_PEAK_MARGIN` (0,05) de `replaceShiftMeasure.ts`. Pausa = columnas de la onda de hoy por debajo de un nivel bajo durante ≥ 10 columnas; fija nivel y longitud con el test de la pausa y deja el porqué en un comentario. Constantes exportadas con nombre.
- [ ] **Step 4:** el mismo comando PASA.
- [ ] **Step 5: Comprobación con la pista real (no se publica).** Con el patrón de `/private/tmp/claude-501/s/173701866312/scratchpad/kiu/run.mjs` (empaquetador con sustitutos de Electron; cambiar `root` a este worktree), sobre la copia `/private/tmp/claude-501/s/173701866312/scratchpad/kiu/master.db` y `.../kiu/share`, pista 209918178, fichero `/Volumes/Public/Music/Music/Media.localized/Music/Kiu's Dance Club, Di Carlo/Vol.I/Kiu's Dance Club, Di Carlo - Music After Death (Di Carlo Roller Mix).aiff`: `colorWaveWords` de su EXT contra `measureCueWaveWords` del fichero (con `rekordboxShiftOfFile`). Esperado: dos tramos ≈ −75 y ≈ +70, salto entre 159 y 164 s, `sure: true`. Si no sale, ajustar umbrales y añadir un test que lo explique. Bajo `lockf`.
- [ ] **Step 6: Commit** `src/shared/otherAudio.ts` y su test: «Measure how far a rekordbox analysis of other audio sits from the file, piece by piece».

### Task 2: Desplazar cues y rejilla, acción de borrador `relocate`

**Files:**
- Modify: `apps/desktop/src/shared/otherAudio.ts`, `apps/desktop/src/shared/cueDraft.ts` (unión `DraftAction` ~79, reductor)
- Test: `apps/desktop/src/shared/otherAudio.test.ts`, `apps/desktop/src/shared/cueDraft.test.ts`

**Interfaces:**
- Consumes: `OtherAudioPiece`, `shiftAt` (Task 1); `EditableGrid`, `gridBeats` de `gridEdit.ts`.
- Produces:
  - `relocatedGrid(grid: EditableGrid, pieces: OtherAudioPiece[]): EditableGrid` — cada tramo desplazado; en cada salto una zona nueva que empieza en el primer golpe tras `fromMs + shiftMs`, mismo tempo.
  - `DraftAction` `{ type: 'relocate'; pieces: OtherAudioPiece[]; grid: EditableGrid }` (la rejilla guardada en rekordbox, ya pasada por `relocatedGrid` la hace el reductor) y el campo opcional del borrador `relocated?: OtherAudioPiece[]`.

- [ ] **Step 1: Tests que fallan.**
  - `relocatedGrid` de una rejilla de 151 BPM con tramos `[{0,−75},{159000,+70}]`: los golpes antes de 159 s quedan 75 ms antes; los de después, 70 ms después; hay una zona nueva y `gridBeats` no repite ni pierde golpes alrededor del salto.
  - `relocate` sobre un borrador con un cue a 100 s y otro a 200 s: quedan a 99 925 y 200 070; un bucle de 158 s a 166 s mueve inicio −75 y fin +70; la rejilla del borrador es la relocada de la `grid` de la acción aunque el borrador tuviera otra (Auto previo); `relocated` queda puesto.
  - `undo` tras `relocate` devuelve cues, rejilla y `relocated` anteriores.
- [ ] **Step 2:** `npx vitest run src/shared/otherAudio.test.ts src/shared/cueDraft.test.ts`: FALLA.
- [ ] **Step 3:** Implementar `relocatedGrid` y el caso `relocate` en el reductor, en el historial como cualquier edición; el candado no se toca aquí (lo lleva la rejilla guardada).
- [ ] **Step 4:** el mismo comando PASA.
- [ ] **Step 5: Commit** los cuatro ficheros: «Relocate a draft's cues and the stored grid piece by piece onto today's audio».

### Task 3: Main: medida de una pista, caché, IPC y store de «Para revisar»

**Files:**
- Create: `apps/desktop/src/main/otherAudioMeasure.ts`, `apps/desktop/src/main/otherAudioStore.ts`, `apps/desktop/src/shared/otherAudioReview.ts`
- Modify: `apps/desktop/src/main/analysisCache.ts` (namespace nuevo `OTHER_AUDIO_NAMESPACE`), `apps/desktop/src/main/cuesIpc.ts`, el preload y su tipo (donde está `cues:waveDetail`)
- Test: `otherAudioMeasure.test.ts`, `otherAudioStore.test.ts` junto a ellos

**Interfaces:**
- Consumes: Task 1; `colorWaveWords`, `colorWaveSpanMs` (`anlz.ts`); `cachedCueWaveWords(file, priority)`; `probeDuration`; `rekordboxShiftOfFile`.
- Produces:
  - `otherAudioOf(contentId: string, priority: 'high' | 'renew'): Promise<OtherAudioCheck>` con `type OtherAudioCheck = { kind: 'same' } | { kind: 'other'; shift: OtherAudioShift | null; fingerprint: string } | { kind: 'unknown' }`. `same` sin decodificar cuando la duración cae en banda. `fingerprint` = tamaño+mtime del fichero y del EXT.
  - IPC `cues:otherAudio(contentId)` → `OtherAudioCheck` (prioridad high), y `otherAudio:list` / `otherAudio:review(entry)` / `otherAudio:restore(entry)`.
  - `OtherAudioEntry { contentId: string; path: string; shift: OtherAudioShift | null; fingerprint: string; relocated?: true }`, store con `list()`, `add(e)`, `review(contentId, fingerprint)`, `restore(e)`; revisada = guardada su huella en `accepted`, como `gridReviewStore.accept`.

- [ ] **Step 1: Tests que fallan** (con `anlzFixture` y ficheros temporales en el tmp del test, nunca en homedir):
  - Pista con duración en banda: `same` y nunca se pide `cachedCueWaveWords` (espía).
  - Duración fuera de banda: `other` con la medida de Task 1.
  - EXT sin PWV5: `unknown`, sin lanzar.
  - Fichero inaccesible (ffprobe devuelve null): `unknown`.
  - Store: `add` de una entrada ya revisada con la misma huella no la lista; con otra huella sí; `restore` deshace `review`; fichero corrupto se lee vacío sin lanzar (como `gridReviewStore`).
- [ ] **Step 2:** vitest de esos dos ficheros: FALLA.
- [ ] **Step 3:** Implementar; resultado cacheado con `cachedAnalysis(OTHER_AUDIO_NAMESPACE, file, …)` y la huella dentro.
- [ ] **Step 4:** PASA. `npx tsc -p tsconfig.node.json --noEmit` y `tsconfig.web.json` limpios.
- [ ] **Step 5: Commit** «Tell in main whether a rekordbox analysis is of other audio and keep those tracks for review».

### Task 4: Barrido de fondo, fila en «Para revisar» y lote que aparta

**Files:**
- Modify: donde arranca el barrido `renew` de la rejilla (`beatGridCache.ts` y su llamador), `apps/desktop/src/renderer/src/lib/toReview.ts` (`toReviewEntriesFor` ~80), `apps/desktop/src/shared/gridReview.ts` (`GridAside` + `{ kind: 'otherAudio' }`), `apps/desktop/src/renderer/src/lib/cueGridBatch.ts` (~107), el camino del lote de Auto marcar, hook nuevo `useOtherAudio.ts`, la fila de «Para revisar» y los textos de todos los locales.
- Test: los `.test.ts(x)` de esos ficheros.

**Interfaces:**
- Consumes: Task 3 (IPC y store).
- Produces: `useOtherAudio()` (lista y `review`/`restore`), motivo de lote `{ kind: 'otherAudio' }`.

- [ ] **Step 1: Tests que fallan.**
  - El barrido pide `otherAudioOf(id, 'renew')` de cada pista de rekordbox con análisis, una a la vez, y añade al store solo las `other`.
  - `toReviewEntriesFor` incluye las entradas con punto ámbar (`relocated` ausente) o verde; desaparecen tras `review`.
  - El lote de Auto y el de Auto marcar devuelven `review` con `otherAudio` para una pista listada y no guardan; tras `review` la tratan como cualquier otra.
- [ ] **Step 2:** FALLA.
- [ ] **Step 3:** Implementar. El punto de la fila con `aria-label` («rekordbox analizó otro audio» / «Recolocada»).
- [ ] **Step 4:** PASA. Suite entera bajo `lockf` con código de salida 0.
- [ ] **Step 5: Commit** «Sweep the library for analyses of other audio, list them for review and set them aside in the batch».

### Task 5: Aviso del editor con Recolocar y Revisada

**Files:**
- Modify: `apps/desktop/src/renderer/src/components/ReplacedPill.tsx` (componente nuevo `OtherAudioNotice` con los estilos de `ReplacedNotice` 74-112), `apps/desktop/src/renderer/src/components/CuesSection.tsx` (franja de avisos ~3158; ⌘Z ~1826 sin cambios), locales.
- Test: `ReplacedPill.test.tsx`, `CuesSection` tests existentes del aviso sustituido como modelo.

**Interfaces:**
- Consumes: IPC `cues:otherAudio` (Task 3), acción `relocate` (Task 2), `useOtherAudio().review` (Task 4), `trackCues` (rejilla guardada).
- Produces: `data-testid="cues-other-audio-notice"` con `data-state` = `measured` | `relocated` | `unsure`; botones `data-testid="cues-other-audio-relocate"` y el `ReviewedButton` existente.

- [ ] **Step 1: Tests que fallan.**
  - Medida segura: estado `measured`, la cifra «−75 ms · +70 ms desde 2:39» (formato con `shiftLabel` y el tiempo del salto `m:ss`), botón Recolocar.
  - Clic en Recolocar: despacha `relocate` con la rejilla guardada, estado `relocated`, verde, texto «Recolocada en el audio de hoy», sin Recolocar; ⌘Z vuelve a `measured`.
  - No segura: estado `unsure`, sin cifra ni Recolocar, con Revisada.
  - Revisada: llama a `review` y el aviso desaparece.
  - Pista con `same` o `unknown`: no hay aviso.
- [ ] **Step 2:** FALLA.
- [ ] **Step 3:** Implementar según el boceto. Textos (es): «rekordbox analizó otro audio», «Recolocar», «Recolocada en el audio de hoy»; en los demás idiomas con tuteo.
- [ ] **Step 4:** PASA. Comprobación visual en la app compilada (skill run-desktop, perfil temporal con `rekordboxDbPath` hacia una copia, app sin activarse), recorte 3× del aviso en los tres estados y al ancho real en todos los idiomas: nada cambia de tamaño, nada se corta.
- [ ] **Step 5: Commit** «Warn in the cues editor when rekordbox analysed other audio and relocate with one click».

### Task 6: Guardar escribe la onda del audio de hoy

**Files:**
- Create: `apps/desktop/src/main/rekordboxWaveWrite.ts`
- Modify: `apps/desktop/src/main/rekordboxGridWrite.ts` (exportar o compartir `replaceAtomically`), `apps/desktop/src/main/rekordboxPlaylistWrite.ts` (~1025, tras `writeGridFiles`; restauración ~1077), la petición de guardado de cues (campo opcional `waves?: true` cuando el borrador tiene `relocated`), `CuesSection.tsx` `send()` ~1946, el store para marcar `relocated` y revisar al guardar.
- Test: `rekordboxWaveWrite.test.ts`, y el test de la transacción de `rekordboxPlaylistWrite`.

**Interfaces:**
- Consumes: `monoWaves(pcm, sampleRate)` → `{pwav, pwv2, pwv3}`, `colourWaves(pcm, sampleRate)` → `{pwv4, pwv5, pwv6, pwv7, pwvc}` (`anlzWaves.ts`); `replaceSection(file, tag, section)` (`anlzWrite.ts:115`); la decodificación de `ownAnalysis.ts`.
- Produces: `writeWaveFiles(paths: { dat: string; ext: string; ex2: string | null }, file: string): Promise<WaveFilesBackup>` y `restoreWaveFiles(backup)`.

- [ ] **Step 1: Tests que fallan** (ficheros ANLZ de `anlzFixture` en un tmp):
  - Tras `writeWaveFiles` sobre un análisis de 300 s y un fichero de 300,132 s, `colorWaveSpanMs` del EXT es la duración nueva (±7 ms) y PQTZ, PQT2, PCOB y PCO2 son byte a byte los de antes.
  - Una sección que el fichero no tenía (sin 2EX, o sin PWV7) no se añade y no lanza.
  - Si la transacción falla después, `restoreWaveFiles` deja los tres ficheros como estaban.
  - Guardar un borrador con `relocated` manda `waves: true`; sin `relocated` no; tras guardar bien, la entrada queda revisada y `otherAudioOf` devuelve `same`.
- [ ] **Step 2:** FALLA.
- [ ] **Step 3:** Implementar con las copias `session`/`backup` de `writeGridFiles`; decodificación fuera del main (como `ownAnalysis`).
- [ ] **Step 4:** PASA; suite entera bajo `lockf` con 0; biome; los tres tsconfig.
- [ ] **Step 5: Commit** «Write today's waveform into a relocated track's rekordbox analysis when it is saved».

### Task 7: Medida en la colección

**Files:** ninguno del producto; resultados en el registro del plan y en `docs/banco-rejilla-cues.md` si aporta.

- [ ] **Step 1:** Sobre la copia `/private/tmp/claude-501/s/173701866312/scratchpad/corpus/master.db` y `.../corpus/share`, recorrer todas las pistas con `otherAudioOf` (script en la scratchpad con el patrón de `kiu/run.mjs`, `lockf`, `caffeinate -dims`, concurrencia 1). Contar `same`/`other` (segura y no segura)/`unknown` por formato, sin títulos ni rutas.
- [ ] **Step 2:** Esperado: ningún MP3 ni M4A dentro de su banda normal avisa; las 8 AIFF fuera de banda salen `other`; Music After Death `sure: true` con ≈ −75/+70. Cualquier sorpresa se explica antes de seguir.
- [ ] **Step 3:** Anotar el recuento en el registro del plan.
