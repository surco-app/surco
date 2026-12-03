# Suenan parecido Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Surco encuentra, dentro de la colección del usuario, las pistas que suenan parecido a una pista dada, y las ofrece en la sección Matching de la ficha y en una vista «Parecidas a…» de la lista.

**Architecture:** Un motor YAMNet (ONNX) que corre con onnxruntime-web (WASM) en un worker del main, con el modelo y el .wasm descargados al activar la función. Las huellas (1024 floats por pista) viven en un almacén propio en `userData/embeddings`. El renderer pide al main las huellas que falten de la colección de la pestaña (en segundo plano, como Analizar) y el ranking de parecidas para una pista.

**Tech Stack:** Electron 45 main + worker_threads, onnxruntime-web 1.31.1 (exacta), ffmpeg (ya empaquetado), React 19, TanStack Query, i18next, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-03-suenan-parecido.md`

## Global Constraints

- Todo el código vive en `apps/desktop`. Rutas de abajo relativas a `apps/desktop/`.
- Nunca usar el nombre `fingerprint` ni `FINGERPRINT_NAMESPACE`: ya significan el MD5 del PCM para duplicados. Todo lo nuevo se llama `embedding` / `similar`.
- No subir ni tocar ningún namespace existente de `analysisCache.ts`. Las huellas no van a la caché de análisis.
- `onnxruntime-web` fijado a `1.31.1` exacto en `package.json` (sin `^`). El .wasm descargado debe ser el de esa versión; cambiar de versión obliga a un adjunto y un hash nuevos.
- Activos (constantes en `src/shared/embeddingAssets.ts`):
  - `yamnet.onnx`, 16 093 417 bytes, sha256 `9405d78c29473acbba0f53f9eced551d5d80a7f6e588cc81178ac0628102853c`
  - `ort-wasm-simd-threaded.wasm`, 14 848 852 bytes, sha256 `4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d`
  - URL base `https://raw.githubusercontent.com/surco-app/surco-releases/771433eb017812af468b8794ceb91cfb78556224/` (el commit de la rama `similar-assets`, no la rama)
- El instalador no lleva ningún .wasm de onnxruntime-web: `electron-builder.yml` excluye `node_modules/onnxruntime-web/dist/*.wasm`.
- Huella: 32 trozos de 2 s a 16 kHz mono, `start_i = round(i * (len - 32000) / 31)`, concatenados; media de las filas de `output_1`. Pista de menos de 2 s: un solo trozo con el audio completo relleno de ceros hasta 32 000 muestras.
- Parecido: coseno entre huellas centradas en la media del conjunto candidato.
- Tono que casa: `camelotDistance(camelotOf(a), camelotOf(b)) <= 1` (`src/shared/camelot.ts`). Tempo cerca: `|a - b| / b <= 0.06`.
- Ficha: 5 parecidas; vista: 100. Sin porcentajes visibles.
- Textos: tuteo en los 8 idiomas (`ca de en es fr it ja pt-BR`); sin guion largo ni dos puntos explicativos; ningún texto nuevo fuera de los listados en cada tarea.
- Ajustes nuevos en `LOCAL_KEYS` (dependen del equipo): `similarSound: boolean` (por defecto `false`), `similarInviteDismissed: boolean` (por defecto `false`).
- Tests nunca tocan `$HOME` real ni `~/Library`; usar `testTmpRoot` y `mkdtemp(tmpdir())`.
- Comentarios solo para el porqué (CLAUDE.md del proyecto). `data-testid` en todo lo nuevo que se pruebe.
- Comprobaciones antes de cada commit, desde `apps/desktop`: `node ../../node_modules/vitest/vitest.mjs run src` (o el vitest del worktree si tiene `node_modules` propio) con código de salida 0 y sin `Unhandled`; `npx tsc -p tsconfig.web.json --noEmit`, `-p tsconfig.node.json`, `-p tsconfig.scenarios.json`; `npx biome lint src`.

## Review Focus

- Pista sin huella todavía (recién importada, o el cálculo falló): la ficha no muestra el grupo y la vista muestra solo la pista de partida, sin error ni texto. Test en Task 8 y Task 10.
- Desactivar mientras se descarga o se calculan huellas: la descarga se aborta, no queda ningún fichero a medias y el cálculo se para. Test en Task 3 y Task 6.
- Descarga cortada o con hash distinto: no queda fichero en la carpeta de activos, el estado vuelve a `off` con un aviso, y un segundo intento empieza de cero. Test en Task 3.
- Pista editada fuera (mtime cambia) o reescrita por Surco: la huella se recalcula en el primer caso y se conserva en el segundo. Test en Task 4.
- Colecciones grandes (10 000 pistas): el ranking no relee ficheros por consulta y responde en menos de 100 ms. Test de tiempo en Task 5.

---

### Task 1: Activos, conversión reproducible y dependencia

**Files:**
- Create: `scripts/yamnet-onnx/convert.sh`, `scripts/yamnet-onnx/README.md`
- Create: `src/shared/embeddingAssets.ts`
- Modify: `package.json` (dependencia `onnxruntime-web: "1.31.1"`), `electron-builder.yml` (exclusión del .wasm en `files`)
- Test: `src/shared/embeddingAssets.test.ts`

**Interfaces:**
- Produces: `export interface EmbeddingAsset { name: string; bytes: number; sha256: string; url: string }`, `export const EMBEDDING_ASSETS: readonly EmbeddingAsset[]`, `export const EMBEDDING_TOTAL_MB: number` (redondeado, 31), `export const EMBEDDING_MODEL = 'yamnet-v1'`.

- [ ] **Step 1:** test `EMBEDDING_ASSETS` lista exactamente `yamnet.onnx` y `ort-wasm-simd-threaded.wasm` con los bytes y sha256 de Global Constraints, URLs bajo la URL base, y `EMBEDDING_TOTAL_MB === 31`. Otro test lee `package.json` y comprueba `dependencies['onnxruntime-web'] === '1.31.1'` (el .wasm fijado solo sirve con esa versión).
- [ ] **Step 2:** ejecutar, ver FAIL.
- [ ] **Step 3:** crear `embeddingAssets.ts`; `npm install onnxruntime-web@1.31.1 --save-exact -w apps/desktop`; añadir a los tres bloques `files` de `electron-builder.yml` la línea `!**/node_modules/onnxruntime-web/dist/*.wasm` (seguir el patrón de las exclusiones de better-sqlite3).
- [ ] **Step 4:** `convert.sh`: venv con `tensorflow==2.22.0 tensorflow_hub==0.16.1 tf2onnx==1.17.0 onnx==1.23.2 "setuptools<81"`, carga `https://tfhub.dev/google/yamnet/1` con `TFHUB_CACHE_DIR` en una carpeta temporal, `python -m tf2onnx.convert --saved-model <dir> --opset 17 --output yamnet.onnx`, imprime sha256. README de 5 líneas: de dónde sale, licencia Apache 2.0 (carpeta `/research` de tensorflow/models), cómo publicar el adjunto. No ejecutar la subida.
- [ ] **Step 5:** tests PASS, comprobaciones globales, commit «Pin the downloadable YAMNet model and WASM engine that power Suenan parecido».

### Task 2: Ajustes locales

**Files:**
- Modify: `src/main/settings.ts` (defaults ~:187, `LOCAL_KEYS` :237), `src/shared/types.ts` (Settings), `src/renderer/src/test/api.ts` si fija settings
- Test: `src/main/settings.test.ts`

**Interfaces:**
- Produces: `Settings.similarSound: boolean`, `Settings.similarInviteDismissed: boolean`, ambos `false` por defecto y en `LOCAL_KEYS`.

- [ ] **Step 1:** tests: defaults `false`; `LOCAL_KEYS` contiene las dos (el motor y las huellas son de este equipo; sincronizarlo activaría una descarga en otro Mac sin preguntar). Ajustes antiguos sin los campos cargan con `false`.
- [ ] **Step 2–4:** FAIL, implementar, PASS (arreglar los objetos de settings completos de los tests que tsc marque).
- [ ] **Step 5:** commit «Keep the Suenan parecido switch and its dismissed invite per machine».

### Task 3: Descarga de activos

**Files:**
- Create: `src/main/embeddingDownload.ts`
- Test: `src/main/embeddingDownload.test.ts`

**Interfaces:**
- Consumes: `EMBEDDING_ASSETS` (Task 1).
- Produces:
  - `downloadEmbeddingAssets(dir: string, opts: { assets?: readonly EmbeddingAsset[]; fetchImpl?: typeof fetch; signal?: AbortSignal; onProgress?: (received: number, total: number) => void }): Promise<void>`
  - `embeddingAssetsReady(dir: string, assets?: readonly EmbeddingAsset[]): Promise<boolean>` (todos presentes con el tamaño exacto; no rehashea)
  - `removeEmbeddingAssets(dir: string): Promise<void>`

- [ ] **Step 1:** tests con un `fetchImpl` falso que sirve `Response` con cuerpos en trozos:
  - descarga ambos a `dir`, `onProgress` llega a `total` = suma de bytes, `embeddingAssetsReady` true;
  - un cuerpo con sha256 distinto rechaza con `Error('embedding asset hash mismatch: yamnet.onnx')` y no deja ni ese fichero ni su `.part` (un fichero que no casa nunca debe poder cargarse);
  - abortar con `signal` a mitad rechaza con AbortError y no deja `.part`;
  - un fichero ya presente con el tamaño exacto no se vuelve a pedir;
  - `removeEmbeddingAssets` deja la carpeta sin activos.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** escribir a `<name>.part` con hash incremental (`crypto.createHash('sha256')`), renombrar solo si casa. Secuencial, un fichero cada vez.
- [ ] **Step 4:** PASS. **Step 5:** commit «Download the Suenan parecido engine and model only when switched on, checked against pinned hashes».

### Task 4: Almacén de huellas

**Files:**
- Create: `src/main/embeddingStore.ts`
- Test: `src/main/embeddingStore.test.ts`

**Interfaces:**
- Produces: `openEmbeddingStore(dir: string): Promise<EmbeddingStore>` con
  - `get(path: string, mtimeMs: number): Float32Array | undefined` (undefined si el mtime guardado difiere)
  - `put(path: string, mtimeMs: number, vec: Float32Array): Promise<void>`
  - `carry(path: string, toMtimeMs: number): Promise<void>` (Surco reescribió etiquetas: el audio no cambió)
  - `entries(): ReadonlyMap<string, Float32Array>` (solo vigentes en memoria)
  - `clear(): Promise<void>`
  - Ficheros: `<dir>/yamnet-v1.f32` (filas de 1024 float32) y `<dir>/yamnet-v1.json` (`{ rows: { [path]: { row: number; mtimeMs: number } } }`), índice escrito con renombrado atómico. Una ruta re-puesta reutiliza su fila.

- [ ] **Step 1:** tests: put/get ida y vuelta tras reabrir; mtime distinto da undefined (la pista se editó fuera, la huella ya no vale); `carry` mantiene la huella con el mtime nuevo; índice corrupto abre vacío sin lanzar; `clear` borra ambos ficheros; reabrir 2 000 entradas tarda menos de 200 ms.
- [ ] **Step 2–4:** FAIL, implementar (lectura completa del .f32 al abrir), PASS.
- [ ] **Step 5:** commit «Keep sound embeddings in their own store so the analysis cache budget never evicts hours of work».

### Task 5: Ranking de parecidas y reglas de mezcla

**Files:**
- Create: `src/shared/similar.ts`, `src/shared/mixable.ts`
- Test: `src/shared/similar.test.ts`, `src/shared/mixable.test.ts`

**Interfaces:**
- Produces:
  - `rankSimilar(seed: string, vectors: ReadonlyMap<string, Float32Array>, candidates: readonly string[], limit: number): { id: string; score: number }[]` (sin la semilla, orden descendente, centrado en la media de `candidates` con vector; candidatos sin vector se ignoran; semilla sin vector devuelve `[]`)
  - `keysFit(a: string | undefined, b: string | undefined): boolean`
  - `tempoNear(bpm: number | undefined, seedBpm: number | undefined): boolean` (false si falta alguno)

- [ ] **Step 1:** tests: con vectores sintéticos (dos racimos en 1024 dims) los de su racimo salen primero; `limit` corta; semilla sin vector da `[]`; centrado cambia el orden respecto al coseno bruto en un caso construido para ello (sin centrar, una componente común a todo domina); 10 000 vectores en menos de 100 ms. `keysFit('C#','F#')` true, `keysFit('C#','C#m')` false, `keysFit('8A','8B')` true, `keysFit(undefined,'8A')` false. `tempoNear(150,142.7)` true, `tempoNear(134,142.7)` false.
- [ ] **Step 2–4:** FAIL, implementar con `camelotOf`/`camelotDistance`, PASS.
- [ ] **Step 5:** commit «Rank a collection by sound against one track and tell which keys and tempos mix».

### Task 6: Motor en el worker e IPC

**Files:**
- Create: `src/main/embeddingEngine.ts`, `src/main/embeddingIpc.ts`
- Modify: `src/main/workerJobs.ts` (nuevo `WorkerJob` `{ kind: 'embedding'; assetsDir: string; pcm: Float32Array }`), `src/main/ffmpeg.ts` (exportar `decodeMono16k(input: string, signal?: AbortSignal): Promise<Float32Array>` sobre `decodePcm`), `src/main/index.ts` (registrar IPC; llamar a `store.carry` donde se usa `carryAnalysis` ~:1853), `src/preload/index.ts`, `src/preload/api.ts`, `src/renderer/src/test/api.ts`
- Test: `src/main/embeddingEngine.test.ts`, `src/main/embeddingIpc.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 3, 4, 5.
- Produces:
  - `windowsOf(pcm: Float32Array): Float32Array` y `meanRows(data: Float32Array, rows: number, cols: number): Float32Array` en `embeddingEngine.ts`; `embedPcm(assetsDir, pcm): Promise<Float32Array>` que carga la sesión una vez por worker (`ort.env.wasm.numThreads = 1`, `ort.env.wasm.wasmPaths = { wasm: pathToFileURL(join(assetsDir,'ort-wasm-simd-threaded.wasm')).href }`, entrada `waveform`, salida `output_1`).
  - `type SimilarStatus = { state: 'off' } | { state: 'downloading'; received: number; total: number } | { state: 'ready' } | { state: 'failed' }`
  - `window.api.similar`: `status(): Promise<SimilarStatus>`, `onStatus(cb): () => void`, `enable(): Promise<void>`, `disable(): Promise<void>`, `compute(path: string): Promise<boolean>` (true si quedó huella; no recalcula una vigente), `missing(paths: string[]): Promise<string[]>`, `rank(seedPath: string, paths: string[], limit: number): Promise<{ path: string; score: number }[]>`.
  - Carpeta `join(app.getPath('userData'), 'embeddings')`, activos en `assets/` dentro.
  - La URL base de los activos se puede sustituir con la variable de entorno `SURCO_SIMILAR_BASE_URL`, solo para probar a mano antes de publicar los adjuntos.

- [ ] **Step 1:** tests puros de `windowsOf` (32 × 32 000 muestras; extremos en el primer y último trozo; pista de 1 s rellena de ceros a 32 000) y `meanRows`. Tests de IPC con `ipcMain` y `embedPcm`/`decodeMono16k` simulados (patrón de `audioIpc.test.ts`): `enable` descarga y pasa a `ready` emitiendo `downloading`; `disable` durante la descarga la aborta, borra activos y huellas y queda `off`; `compute` sin `ready` devuelve false sin decodificar; `compute` dos veces decodifica una; `rank` usa solo el almacén en memoria.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** implementar; `compute` va por `analysisLimiter.run(..., 'low')`; la inferencia por `runInWorker`. Arranque: si `similarSound` y los activos están, estado `ready`.
- [ ] **Step 4:** PASS. Prueba manual una vez con los activos del scratchpad copiados a una carpeta temporal y una pista sintética de `sineTone.fixture.ts`: vector de 1024 sin NaN. Anotar el resultado en el informe, no en el repo.
- [ ] **Step 5:** commit «Compute and rank sound embeddings in a worker with the downloaded YAMNet engine».

### Task 7: Casilla en Ajustes y cálculo en segundo plano

**Files:**
- Modify: `src/renderer/src/components/settings/EditorTab.tsx` (debajo de `settings-auto-analyze`), `src/renderer/src/lib/progress.ts` (`kind: 'similar'`), `src/renderer/src/components/SweepsPill.tsx`, i18n de los 8 idiomas
- Create: `src/renderer/src/hooks/useSimilarIndex.ts`
- Test: `EditorTab.test.tsx`, `hooks/useSimilarIndex.test.tsx`, `progress.test.ts`, `SweepsPill.test.tsx`

**Interfaces:**
- Consumes: `window.api.similar` (Task 6), settings (Task 2).
- Rutas que se indexan: las de las entradas de `ALL_TRACKS_ID` de la pestaña abierta (la query `['source-playlist', source, ALL_TRACKS_ID]`, como `programAll` en `App.tsx:3795`), sin las nulas. En Pistas no se indexa nada.
- Produces: `useSimilarIndex(paths: readonly string[] | undefined): { done: number; total: number } | null` (null si no está `ready` o no hay pendientes); `useSimilarStatus(): SimilarStatus`.
- Textos: `settings.similarSound` es «Buscar pistas que suenan parecido» / en «Find tracks that sound alike»; `settings.similarSoundHint` es «Descarga {{mb}} MB y escucha tu música en segundo plano.» / «Downloads {{mb}} MB and listens to your music in the background.»; `sweeps.similar` es «Suenan parecido» / «Sound alike».

- [ ] **Step 1:** tests: marcar la casilla llama `similar.enable` y guarda `similarSound`; desmarcar llama `disable`; durante `downloading` la casilla sigue visible y marcada (Ajustes no oculta nada). `useSimilarIndex` pide `missing`, calcula de una en una, espera a `focusGate` como `useQualityAnalysis`, para al cambiar `paths` o pasar a `off`. La pastilla muestra el icono de onda (`sweep-icon-similar`) con su fila y Parar.
- [ ] **Step 2–4:** FAIL, implementar, PASS.
- [ ] **Step 5:** commit «Switch Suenan parecido on from Options and listen to the open collection in the background».

### Task 8: Datos de mezcla en la colección y grupo en la ficha

**Files:**
- Modify: `src/shared/types.ts` (`CollectionTrack` + `bpm?: number; key?: string`), `src/main/rekordboxPlaylists.ts:201-224` (seleccionar `c.BPM`, `c.ScaleName` con `bpmText`/trim como `metaOf`), `src/renderer/src/App.tsx` (`programCollection` :3809 conserva `e.meta.bpm/key`; `editorMatching` :4123 añade `similar`, `similarState`, `onShowSimilar`, `onEnableSimilar`, `onDismissSimilar`), `src/renderer/src/components/MatchingSection.tsx`, i18n
- Create: `src/renderer/src/hooks/useSimilarTracks.ts`
- Test: `MatchingSection.test.tsx`, `rekordboxPlaylists.test.ts`, `hooks/useSimilarTracks.test.tsx`

**Interfaces:**
- Consumes: `rank` (Task 6), `keysFit`/`tempoNear` (Task 5).
- Produces:
  - `useSimilarTracks(seedPath: string | undefined, collection: readonly CollectionTrack[] | undefined, limit: number): CollectionTrack[] | undefined` (query `['similar', seedPath, limit, collection.length]`)
  - `MatchingSection` props nuevas: `similar?: readonly CollectionTrack[]`, `seedKey?: string`, `seedBpm?: number`, `similarInvite?: boolean`, `onEnableSimilar?: () => void`, `onDismissSimilar?: () => void`, `onShowSimilar?: () => void`.
- Testids: `matching-similar`, `matching-similar-match`, `matching-similar-key` (`data-fits="true|false"`), `matching-similar-bpm` (`data-near`), `matching-similar-more`, `matching-similar-invite`, `matching-similar-enable`, `matching-similar-dismiss`.
- Textos: `editor.matchingSimilar` «Suenan parecido» / «Sound alike»; `editor.matchingSimilarSize` «{{mb}} MB»; `editor.matchingSimilarEnable` «Activar» / «Turn on». Reutilizar `sources.matchingMore`, `sources.matchingDismiss`, `trackList.context.matching`.

- [ ] **Step 1:** tests: 5 tarjetas, sin las que ya son pareja; ◎◎ llama `onAdd(track)`; el tono casa da `data-fits="true"` y color de acento, el BPM lejano `data-near="false"`; «Mostrar más» llama `onShowSimilar`; `similar` vacío o undefined no pinta grupo ni texto; con `similarInvite` sale la tarjeta de invitación y no el grupo, «Activar» llama `onEnableSimilar`, × llama `onDismissSimilar`; las tarjetas de «Las pinchas con este tema» usan ahora el botón icono `matching-suggested-match` con `aria-label` «Hacer matching» (avisar a Vicent: cambia la aserción existente de texto visible). `readRekordboxCollection` devuelve `bpm: 150` y `key: 'Am'` de una fila con BPM 15000.
- [ ] **Step 2–4:** FAIL, implementar siguiendo el boceto A (tarjeta discontinua existente, tono `max-w` fijo de 36 px, BPM 26 px a la derecha, columnas alineadas), PASS.
- [ ] **Step 5:** commit «Show the tracks that sound like the chosen one under Matching in the sheet».

### Task 9: Diálogo de activación y «Buscar parecidas»

**Files:**
- Modify: `src/renderer/src/components/ConfirmDialog.tsx` (prop opcional `cancelLabel?: string`), `src/renderer/src/components/TrackContextMenu.tsx` (item tras «Hacer matching»), `src/renderer/src/App.tsx` (`renderTrackMenu` :4467, estado del diálogo), i18n
- Test: `ConfirmDialog.test.tsx`, `TrackContextMenu.test.tsx` (actualizar la lista de orden :62-79), `App.test.tsx`

**Interfaces:**
- Produces: `TrackContextMenu` prop `onFindSimilar?: () => void`, item `track-menu-similar`, `disabled={multi}`. App: `askSimilar(then: () => void)` abre el diálogo si `similarSound` es false; «Descargar» llama `similar.enable()`, guarda `similarSound: true` y después `then`.
- Textos: `trackList.context.similar` «Buscar parecidas» / «Find similar»; `confirm.similarTitle` «¿Activar «Suenan parecido»?»; `confirm.similarMessage` «Surco descarga {{mb}} MB y escucha tu música en segundo plano para encontrar las pistas que suenan parecido. Todo se queda en tu ordenador.»; `confirm.similarConfirm` «Descargar»; `confirm.similarCancel` «Ahora no».

- [ ] **Step 1:** tests: con la función apagada, el item abre el diálogo y «Ahora no» no descarga; con ella encendida, el item abre la vista directamente (Task 10 la completa; aquí se comprueba la llamada). Con varias seleccionadas, el item está deshabilitado.
- [ ] **Step 2–4:** FAIL, implementar, PASS.
- [ ] **Step 5:** commit «Ask once before downloading Suenan parecido and offer Find similar on right-click».

### Task 10: Vista «Parecidas a…»

**Files:**
- Modify: `src/renderer/src/App.tsx` (estado `similarTo: { seedId: string; seedPath: string; title: string; key?: string } | null`; `scopeRows` :2613 lo sustituye por `[semilla, ...ranking]`; `viewKey` :2921 lo incluye; `onEscape` :4949 lo cierra antes de limpiar la selección; `selectSource`/`selectPlaylist` lo cierran), `src/renderer/src/components/QualityFilterBar.tsx` (pastilla `active-filter-similar` con icono de onda y título), `src/renderer/src/components/TrackList.tsx` (prop `fitsKey?: string`: la pastilla de tono de cada fila que casa usa el color de acento)
- Test: `App.test.tsx`, `QualityFilterBar.test.tsx`, `TrackList.test.tsx`

**Interfaces:**
- Consumes: `useSimilarTracks` (Task 8, `limit` 100), `keysFit` (Task 5).
- Produces: entrar a la vista guarda `sortBy` anterior y pone `'import'`; salir lo restaura. Las filas de colección que aún no son `TrackItem` se cargan como hace «Todas las pistas» (`ALL_TRACKS_ID`).

- [ ] **Step 1:** tests de App: clic derecho «Buscar parecidas» muestra la semilla primera y seleccionada y después las parecidas en orden del ranking simulado; la pastilla lleva el título; su × y Esc vuelven a la playlist anterior con su orden; buscar filtra dentro; cambiar de pestaña cierra la vista; semilla sin huella muestra solo la semilla. TrackList: con `fitsKey="C#"` la fila `F#` tiene `data-fits` en su pastilla de tono y la `Cm` no.
- [ ] **Step 2–4:** FAIL, implementar, PASS.
- [ ] **Step 5:** commit «Open a Similar to list from the sheet or right-click, ordered by sound».

### Task 11: Comprobación en la app y cierre

- [ ] **Step 1:** subir los dos activos a la rama `similar-assets` de `surco-app/surco-releases` SOLO tras el sí explícito de Vicent (es público). Hasta entonces, probar con un servidor local que sirva los ficheros del scratchpad y `SURCO_SIMILAR_BASE_URL` apuntando a él (Task 6).
- [ ] **Step 2:** con la skill `run-desktop` (la app nunca se activa: memoria «App en el Escritorio 2»), activar desde Ajustes, ver la descarga y la pastilla, abrir una pista de una colección de prueba de Traktor y ver el grupo; abrir la vista con clic derecho; desactivar y comprobar que `userData/embeddings` queda vacía.
- [ ] **Step 3:** medir el ancho de la tarjeta de invitación, el grupo y el item del menú en los 8 idiomas a la anchura real de la ficha; nada cortado.
- [ ] **Step 4:** revisión con `apple-design` del resultado en la app, skill `/code-review`, pasos de CI sobre el resultado (`npm run lint -w apps/desktop`, `npm run lint -w apps/web`, `npx tsc --build` desde `apps/desktop`, `npm test` con código 0).
- [ ] **Step 5:** merge local a main sin push; avisar a Vicent con lo probado y lo que no.
