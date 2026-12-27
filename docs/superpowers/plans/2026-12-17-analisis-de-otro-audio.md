# Análisis de otro audio: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que Surco detecte las pistas de rekordbox cuyo análisis es de otro audio, mida el desplazamiento por tramos, avise en el editor y en «Para revisar», y con un clic recoloque cues y rejilla y escriba la onda nueva al guardar.

**Architecture:** Un módulo puro compartido (`src/shared/analysisShift.ts`) decide sospecha, mide tramos correlando palabras PWV5 viejas contra las de hoy (`cueWaveWords`, mismo formato, 150/s) y desplaza cues y rejilla. Main lo alimenta (EXT, caché de palabras, ffprobe), lo expone por IPC, guarda las entradas en un store como `gridReviewStore` y barre la biblioteca con prioridad `renew`. El renderer pinta el aviso del boceto, añade la acción de borrador `relocate` y el guardado escribe las secciones de onda con `replaceSection` y copias como `writeGridFiles`.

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

### Task 1: Medida pura (`src/shared/analysisShift.ts`)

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

## Revisión 17/12 tras traer main (575aeb5bb)

Main ya tiene, de otro hilo (16/12), un «otro audio» grueso en `src/shared/otherAudio.ts`: `analysedOtherAudio({analysisMs, fileMs})` (más de 1 s y más de un 2 % aparte) con `analysisMs` = tramo de la PWV5 y `fileMs` = largo de la onda que Surco ya dibujó o, si no, la cabecera (`createFileLength`, `src/main/index.ts:1193`). Con eso main ya: bloquea todo guardado en esa pista (`readsOtherAudio`, `cuesIpc.otherAudioOf`), da `GridCheck {kind:'otherAudio'}`, aparta en el lote (`cueGridBatch.ts:45/85`), la deja en «Para revisar» como entrada de rejilla `OTHER_AUDIO_ASIDE` que solo sale cuando las dos longitudes cuadran (`gridReviewActions.ts:179`), y en el editor pinta `GridReviewNotice` «rekordbox analizó otro audio. Vuelve a analizarla allí.» y oculta cues y teclas de golpe (`CuesSection.tsx` ~790, ~2359).

**Ruling (controlador):** el aviso fino se construye encima, no al lado.
- Un nivel nuevo, «desplazada», para lo que main no ve: `spanSuspect(format, fileMs, analysisMs)` con las bandas por formato y **no** `analysedOtherAudio`. Usa los mismos `analysisMs`/`fileMs` que ya trae la lectura.
- La medida (`measureOtherAudio`) se pide para cualquier pista sospechosa, de los dos niveles. Si es segura, el aviso ofrece Recolocar en los dos; si no, el grueso sigue con el texto de main y el fino con «rekordbox analizó otro audio» + Revisada.
- Revisada solo en el nivel fino (decisión de Vicent de hoy). El grueso conserva lo que decidió el otro hilo: sale cuando las longitudes cuadran (al guardar tras recolocar, porque la onda escrita las hace cuadrar).
- El nivel fino también bloquea el guardado automático y aparta en el lote hasta Recolocar o Revisada, por el mismo camino que el grueso (`readsOtherAudio` pasa a mirar los dos niveles salvo pista revisada o borrador recolocado).
- Coste si es malo: el grueso cambia de comportamiento solo cuando la medida es segura (ofrece Recolocar), que es justo lo que Vicent pidió para estas pistas.

### Task 3: Nivel fino en main y medida por IPC

**Files:**
- Modify: `apps/desktop/src/shared/otherAudio.ts` (añadir `shiftedAudio(read: AudioLengths & {format: OtherAudioFormat}): boolean` = sospecha fina que no es gruesa), `apps/desktop/src/main/cuesIpc.ts` (IPC `cues:analysisShift(contentId)`), `apps/desktop/src/main/rekordboxCueSource.ts` (formato del fichero en la lectura si no lo trae), preload y tipos, `apps/desktop/src/main/analysisCache.ts` (namespace nuevo `ANALYSIS_SHIFT_NAMESPACE`).
- Create: `apps/desktop/src/main/analysisShiftMeasure.ts`.
- Test: junto a cada uno.

**Interfaces:**
- Consumes: Task 1 (`spanSuspect`, `measureOtherAudio`, `formatOfFile`); `colorWaveWords` (`anlz.ts`), `cachedCueWaveWords(file, priority)`, `rekordboxShiftOfFile`.
- Produces: `analysisShiftOf(contentId, priority: 'high' | 'renew'): Promise<OtherAudioShift | null>` (null si no hay PWV5 o no hay música), cacheado por huella (tamaño+mtime del fichero y del EXT); IPC `window.api.cues.analysisShift(contentId)`; `shiftedAudio`.

- [ ] **Step 1: Tests que fallan.** `shiftedAudio` true para AIFF a +132 ms, false para MP3 a −64 ms, false cuando `analysedOtherAudio` ya es true (lo cubre el grueso), false sin `fileMs`. `analysisShiftOf` con `anlzFixture` en un tmp: devuelve la medida; EXT sin PWV5 → null sin lanzar; fichero ilegible → null; segunda llamada con la misma huella no decodifica (espía).
- [ ] **Step 2:** FALLA. **Step 3:** implementar. **Step 4:** PASA, tres tsc. **Step 5: Commit** «Tell a rekordbox analysis a few frames off its file and measure it by pieces on request».

### Task 4: El nivel fino entra en el camino del grueso (bloqueo, lote, «Para revisar», Revisada)

**Files:**
- Modify: `apps/desktop/src/renderer/src/lib/saveCueDrafts.ts` (`readsOtherAudio`), `apps/desktop/src/renderer/src/lib/cueGridBatch.ts` (~45, ~85), `apps/desktop/src/shared/gridReview.ts` (motivo `{kind:'shiftedAudio'}` en `GridAside` y su estado), `apps/desktop/src/renderer/src/lib/gridReviewActions.ts` (~165-185), `apps/desktop/src/renderer/src/hooks/useGridChecks.ts` (~15), fila de «Para revisar» y locales.
- Test: los `.test.ts(x)` de esos ficheros.

**Interfaces:**
- Consumes: `shiftedAudio` (Task 3); `gridReviews.accept(ref, gridFingerprint)` como memoria de Revisada.
- Produces: `readsOtherAudio` cierto también para el nivel fino salvo revisada o recolocada; motivo de lote y de «Para revisar» `shiftedAudio`.

- [ ] **Step 1: Tests que fallan.** Lote de Auto y de Auto marcar sobre una pista fina: `review` con `shiftedAudio`, sin guardar. Revisada (accept con la huella) → el lote la vuelve a tratar y sale de «Para revisar»; con otra huella vuelve. La fila de «Para revisar» lleva punto ámbar con `aria-label`. El grueso sigue igual que hoy (sus tests no cambian).
- [ ] **Step 2:** FALLA. **Step 3:** implementar. **Step 4:** PASA; suite entera bajo `lockf` con 0. **Step 5: Commit** «Set aside and list for review a track whose analysis sits a few frames off its file».

### Task 5: Aviso del editor con la medida, Recolocar y Revisada

**Files:**
- Modify: `apps/desktop/src/renderer/src/components/CuesSection.tsx` (aviso ~2359 y lo que oculta con `otherAudio` ~790-2000), componente nuevo `AnalysisShiftNotice` junto a `GridReviewNotice` con los estilos del boceto, locales.
- Test: `CuesSection.otherAudio.test.tsx` y uno nuevo para el nivel fino.

**Interfaces:**
- Consumes: IPC `cues:analysisShift` (Task 3), acción `relocate` (Task 2), Revisada (Task 4), rejilla guardada de la lectura.
- Produces: `data-testid="cues-analysis-shift-notice"` con `data-state` = `measured` | `relocated` | `unsure`; `data-testid="cues-analysis-shift-relocate"`.

- [ ] **Step 1: Tests que fallan.**
  - Fino y segura: `measured`, cifra «−75 ms · +70 ms desde 2:39», Recolocar. Clic: despacha `relocate` con la rejilla guardada, `relocated` verde «Recolocada en el audio de hoy», cues y teclas de golpe vuelven a mostrarse, el guardado deja de estar bloqueado; ⌘Z vuelve a `measured`.
  - Fino no segura: `unsure`, Revisada, sin Recolocar.
  - Grueso y segura: el aviso de main más Recolocar (mismo comportamiento tras el clic). Grueso no segura: exactamente el aviso de hoy.
  - Sin sospecha: ningún aviso.
- [ ] **Step 2:** FALLA. **Step 3:** implementar según el boceto; textos en todos los idiomas con tuteo. **Step 4:** PASA; comprobación visual en la app compilada (run-desktop, perfil temporal con `rekordboxDbPath` hacia una copia, sin activar la app) con recorte 3× de los estados y al ancho real en todos los idiomas. **Step 5: Commit** «Offer in the cues editor to relocate a track onto today's audio when the measure is sure».

### Task 6: Guardar escribe la onda del audio de hoy

(Sin cambios respecto a la versión anterior del plan salvo nombres.) Tras guardar bien, `fileMs` y `analysisMs` cuadran, así que el grueso sale de «Para revisar» por su propio camino y el fino deja de ser sospechoso.

**Files:**
- Create: `apps/desktop/src/main/rekordboxWaveWrite.ts`
- Modify: `apps/desktop/src/main/rekordboxGridWrite.ts` (compartir `replaceAtomically`), `apps/desktop/src/main/rekordboxPlaylistWrite.ts` (~1025 tras `writeGridFiles`; restauración ~1077), petición de guardado (campo opcional `waves?: true` si el borrador tiene `relocated`), `CuesSection.tsx` `send()`, y `cuesIpc.otherAudioOf` para dejar pasar el guardado de un borrador recolocado.
- Test: `rekordboxWaveWrite.test.ts` y el de la transacción.

**Interfaces:**
- Consumes: `monoWaves`, `colourWaves` (`anlzWaves.ts`), `replaceSection` (`anlzWrite.ts:115`), la decodificación de `ownAnalysis.ts`.
- Produces: `writeWaveFiles(paths: { dat: string; ext: string; ex2: string | null }, file: string): Promise<WaveFilesBackup>` y `restoreWaveFiles(backup)`.

- [ ] **Step 1: Tests que fallan** (ANLZ de `anlzFixture` en un tmp): tras `writeWaveFiles`, `colorWaveSpanMs` = duración nueva (±7 ms) y PQTZ, PQT2, PCOB y PCO2 idénticos byte a byte; sección ausente no se añade ni lanza; fallo de la transacción → `restoreWaveFiles` deja los tres ficheros como estaban; guardar un borrador recolocado pasa el bloqueo de `otherAudioOf` y manda `waves: true`; uno sin recolocar en pista sospechosa sigue bloqueado.
- [ ] **Step 2:** FALLA. **Step 3:** implementar con las copias `session`/`backup` de `writeGridFiles`; decodificación fuera del main. **Step 4:** PASA; suite entera bajo `lockf` con 0; biome; tres tsconfig. **Step 5: Commit** «Write today's waveform into a relocated track's rekordbox analysis when it is saved».

### Task 7: Medida en la colección y bandas con la fuente de `fileMs` de main

- [ ] **Step 1:** Sobre la copia `/private/tmp/claude-501/s/173701866312/scratchpad/corpus/master.db` y `.../corpus/share` (script en la scratchpad con el patrón de `kiu/run.mjs`, `lockf`, `caffeinate -dims`, concurrencia 1): para cada pista, `analysisMs` y `fileMs` como los calcula main (onda de Surco o cabecera, no ffprobe), `shiftedAudio`, `analysedOtherAudio` y, para las sospechosas, `analysisShiftOf`. Recuento por formato sin títulos ni rutas.
- [ ] **Step 2:** Esperado: ningún MP3 ni M4A normal sospechoso con la fuente de main (si la fuente de main mueve las bandas, ajustarlas con su test antes de seguir); las 8 AIFF raras sospechosas; Music After Death segura con ≈ −76/+69. Las sanas nunca «seguras con salto».
- [ ] **Step 3:** Anotar el recuento en el registro del plan.

### Task 8: Rejilla propia en pistas con salto

Hallazgo de la revisión del merge del salto: `ownBeatGrid` (`beatGrid.ts` ~722) ajusta una sola recta (`driftLine`) a las ventanas, que ahora conservan un salto real sin plegar, y en una pista con salto la recta se inclina entre las dos partes (ningún tramo en los bombos). No llega a usuarios mientras `gridIsSure` sea false, pero se arregla.

- [ ] **Step 1: Test que falla** en `beatGrid.test.ts` con la pista sintética `jumpAt` (140 BPM, 0,44 de golpe tras el salto): la rejilla propia queda a ≤ 15 ms de los bombos en la parte más larga, o se declara no ajustable; nunca a 80-100 ms de los dos lados.
- [ ] **Step 2:** FALLA. **Step 3:** ajustar `driftLine` por racha (la más larga) o plegar solo para esa recta. **Step 4:** PASA; banco sin savedWorse; suite bajo `lockf` con 0. **Step 5: Commit** «Fit Surco's own grid on the longest part of a track that jumps».
