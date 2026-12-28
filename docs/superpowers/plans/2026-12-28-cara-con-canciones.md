# Cara con canciones dentro: plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task, ONE subagent at a time. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tras separar una cara, la grabación es una fila padre con sus canciones dentro, desde la que se elige clics, ruido, volumen y cortes para todas.

**Architecture:** Las canciones siguen siendo `TrackItem` normales con su archivo. Un estado aparte, `sides: Side[]`, dice qué grabación es padre de qué ids. Reglas puras en `lib/sides.ts` y `lib/sideRows.ts`; `hooks/useSides.ts` las une a la app. Los ajustes de la cara se **estampan** en `track.normalize`/`track.declick` de cada canción, así el conversor, la sesión y «pendiente de actualizar» funcionan sin cambios. Un ajuste es propio cuando difiere del de la cara; no se guarda ninguna marca. «Toda la cara» se estampa como un pico objetivo por canción (`peakDb` = pico de la canción en la grabación + ganancia común), que el conversor ya sabe aplicar y que no se duplica sobre un archivo ya convertido.

**Tech Stack:** Electron, React 19, TypeScript, Tailwind v4, TanStack Query, Vitest, ffmpeg.

**Spec:** `docs/superpowers/specs/2026-12-28-cara-con-canciones-design.md`

## Global Constraints

- Trabajar solo en `.claude/worktrees/cara-con-canciones`, rama `cara-con-canciones`. Sin push ni merge.
- Rutas relativas a `apps/desktop/src`. Tests desde `apps/desktop`: `node /Users/vicent/code/surco/node_modules/vitest/vitest.mjs run <fichero>`. Nunca la suite entera dentro de una tarea.
- Tipos con los tres: `tsconfig.web.json`, `tsconfig.node.json`, `tsconfig.scenarios.json` (`tsc --noEmit -p`). Lint con `biome check` sobre los ficheros tocados.
- TDD: ver fallar cada test antes de implementar. Un commit por tarea, título descriptivo en inglés, sin cuerpo, sin prefijos y sin trailers. `git add` de rutas exactas, nunca `-a`. Nunca `--no-verify`.
- Los comentarios explican por qué, nunca qué (norma de Surco).
- Antes de tocar interfaz, leer `docs/guia-diseno.md`. Solo tokens existentes, ningún color nuevo, secundarios como palabra en acento sin caja, un botón relleno por vista, nada cambia de tamaño al cambiar de estado.
- Textos en todos los `i18n/locales/*.json`, tuteo, sin raya ni dos puntos de explicación. En español, literales: «Cara», «Cortes», «Cambiar los cortes», «Etiquetas», «Buscar el disco…», «Clics», «Ruido de fondo», «Volumen», «No», «Cada pista», «Toda la cara», «Como la cara», «Convertir N pistas», «Actualizar N pistas», «N pistas».
- Selectores de test por `data-testid`.
- La grabación nunca se escribe, mueve ni borra. Un test nunca borra una ruta del home; solo temporales creados por él.
- Con `sides` vacío, toda función nueva devuelve la misma referencia que recibió y no recorre la lista.
- No subir ningún namespace de caché existente.

## Review Focus

1. La misma grabación separada dos veces: la segunda cara sustituye a la primera como padre; las canciones viejas quedan sueltas, sin perderse. (Tarea 1)
2. Canción convertida «en su sitio» o importada a Music: al recortar, su archivo no entra en `retire`. (Tarea 7)
3. Una canción muda o que no se puede medir con «Toda la cara»: no arrastra a las demás y sale sin ganancia. (Tarea 6)
4. Selección con la cara y además canciones suyas u otras pistas: quitar y convertir no cuentan ninguna dos veces y nunca convierten la grabación. (Tarea 4)
5. Cara plegada con la canción seleccionada dentro: al plegar, la selección pasa a la cara, no a una fila que no se ve. (Tarea 3)

---

### Task 1: El modelo de la cara

**Files:** Create `shared/sides.ts`, `renderer/src/lib/sides.ts`; Test `renderer/src/lib/sides.test.ts`

**Interfaces (Produces):**

```ts
// shared/sides.ts
export type SideVolume = 'none' | 'each' | 'whole'
export interface SideSong {
  // Id de la fila. Sin fila en la lista, la canción salió: su trozo sigue contando para el pico.
  trackId: string
  startSec: number
  endSec: number
  // Última reparación y recorte vistos antes de que un archivo los llevara dentro.
  declick: DeclickConfig
  trim?: TrimRange
}
export interface SideRelease { release: Release; side: ReleaseTrack[]; others: ReleaseTrack[]; cuts: SideCut[]; entries: (ReleaseTrack | null)[] }
export interface Side {
  recordingId: string
  collapsed: boolean
  cuts: PlacedCut[]        // PlacedCut se muda de lib/sideSplit.ts a shared/sideCuts.ts, reexportado
  release?: SideRelease
  declick: DeclickConfig
  volume: SideVolume
  each: NormalizeConfig    // lo que usa «Cada pista»; se conserva al pasar por «No» y «Toda la cara»
  songs: SideSong[]        // orden del disco
}
// renderer/src/lib/sides.ts
export function newSide(recording: TrackItem, songs: {trackId; startSec; endSec}[], cuts: PlacedCut[], release: SideRelease | undefined, defaults: Pick<Settings,'normalize'|'declick'>): Side
export function withSide(sides: Side[], side: Side): Side[]            // sustituye la de la misma grabación
export function sideOfRecording(sides: Side[], id: string): Side | undefined
export function sideOfSong(sides: Side[], id: string): Side | undefined
export function presentSongs(side: Side, tracks: TrackItem[]): TrackItem[]  // orden del disco
export function sideDial(side: Side): { normalize: NormalizeConfig; declick: DeclickConfig }
export function stampAll(side: Side, tracks: TrackItem[]): { id: string; patch: Partial<TrackItem> }[]
export function restamp(before: Side, after: Side, tracks: TrackItem[]): { id: string; patch: Partial<TrackItem> }[]
export function ownDials(side: Side, track: TrackItem): { normalize: boolean; declick: boolean }
export function syncSongs(sides: Side[], tracks: TrackItem[]): Side[]
```

Reglas: `newSide` toma `recording.normalize ?? defaults.normalize` y `recording.declick ?? defaults.declick`; volumen `'none'` si `mode === 'none'`, si no `'each'`; cuando es `'none'`, `each` es pico a −1 dBFS sin opciones extra. `NormalizeConfig` gana `wholeSide?: true`; `sideDial` con `'whole'` da `{mode:'peak', peakDb:-1, wholeSide:true}` (el pico por canción lo pone la Tarea 6). `ownDials.normalize` es falso si ambos llevan `wholeSide`, verdadero si solo uno, y si ninguno compara con `sameNormalize`. `restamp` cambia solo las canciones que seguían a `before`. `syncSongs` copia `declick`/`trim` de cada pista sin `inputBaked` y devuelve la misma referencia si nada cambia.

- [ ] Tests, uno por regla: `takes the dials the recording had`, `falls back to a −1 dBFS peak for each song when Settings normalize nothing`, `keeps a song's own dial when the side changes`, `a song set back to the side's value follows it again`, `whole side and a plain −1 dBFS peak are not the same dial`, `cutting the same recording again replaces its side`, `keeps the last repair of a song whose file already carries it`, `returns the same array with nothing to sync`.
- [ ] Verlos fallar, implementar, verlos pasar, tipos y lint.
- [ ] Commit: `Model a vinyl side as a recording that holds its songs`

### Task 2: La cara nace al separar y sobrevive al cerrar

**Files:** Create `renderer/src/hooks/useSides.ts` (+test), `renderer/src/lib/sideSession.ts` (+test); Modify `renderer/src/components/SplitSideModal.tsx`, `renderer/src/App.tsx` (`addSplitTracks`), `renderer/src/hooks/useSessionPersistence.ts`, `main/session.ts`, `main/index.ts:2140-2170`, `preload/api.ts`, `preload/index.ts`, `shared/types.ts`; Tests: los que ya tienen esos ficheros.

**Interfaces:**
- Consumes: Tarea 1.
- Produces:

```ts
// SplitSideModal: onSplit pasa a un objeto
export interface SideResult { paths: string[]; ranges: Stretch[]; cuts: PlacedCut[]; release?: SideRelease }
// shared/types.ts
export type SavedSide = Omit<Side,'recordingId'|'songs'> & { recording: string; songs: (Omit<SideSong,'trackId'> & { path: string | null })[] }
SessionData.sides?: SavedSide[]
// lib/sideSession.ts
export function savedSides(sides: Side[], tracks: TrackItem[]): SavedSide[]
export function restoredSides(saved: SavedSide[], tracks: TrackItem[]): Side[]
// hooks/useSides.ts
export function useSides(p: { tracks: TrackItem[]; updateTrack: (id: string, patch: Partial<TrackItem>) => void }): {
  sides: Side[]; add(side: Side): void; change(recordingId: string, patch: Partial<Side>): void; replaceAll(sides: Side[]): void }
```

`saveLastSession` y su variante síncrona ganan un último argumento `sides?: SavedSide[]`, incluido en la firma que evita escrituras repetidas. `change` aplica `restamp`. Al terminar de separar se crea la cara cuando existen las filas, se estampa, y se selecciona la grabación en vez de las canciones. Una cara sin fila de grabación, o sin ninguna canción presente, desaparece del estado, pero solo cuando el Deshacer de la retirada ya no está disponible.

Main valida: `recording` y cada `path` string presentes en `paths`, números finitos con `endSec > startSec`, `volume` conocido, diales con `isNormalizeConfig`/`parseDeclick`. Una cara malformada se descarta entera y sus pistas quedan sueltas. Falta un archivo de canción → `path: null` y el resto se conserva. Falta la grabación → sin cara.

- [ ] Tests: `keeps a side with its songs across a reopen`, `keeps the side when one song's file is gone`, `opens the songs loose when the recording is gone`, `opens a session of an earlier version as before`, `drops a malformed side and keeps its files`, `follows a song whose file moved on converting`, y en App `selects the recording after splitting and keeps the songs tagged`.
- [ ] Rojo, implementar, verde, tipos y lint.
- [ ] Commit: `Keep a split side together, also when Surco opens again`

### Task 3: Las filas dentro de la cara

**Files:** Create `renderer/src/lib/sideRows.ts` (+test); Modify `renderer/src/App.tsx` (tras `visibleRows`, ~3862-3910), `renderer/src/components/TrackList.tsx` (+test), `docs/guia-diseno.md`, `i18n/locales/*.json`

**Interfaces:**
- Produces:

```ts
export interface SideRowInfo { side?: { count: number; collapsed: boolean }; within?: string; own?: boolean }
export function groupSides(rows: TrackItem[], scope: TrackItem[], sides: Side[], o: { searching: boolean; matches: (t: TrackItem) => boolean }): { rows: TrackItem[]; info: ReadonlyMap<string, SideRowInfo>; dimmed: ReadonlySet<string> }
// TrackList props
sideInfo?: ReadonlyMap<string, SideRowInfo>
onFoldSide?: (recordingId: string, collapsed: boolean) => void
```

`groupSides` recibe las filas ya ordenadas y filtradas, sin caras en el filtro: quita las canciones de su sitio y las pone tras su cara en el orden del disco. `searching` es verdadero con texto o con algún filtro. Entonces: canción que coincide → su cara aparece, en `dimmed` si ella no coincide; cara que coincide por texto → todas sus canciones; plegado ignorado. Se aplica después de `holdOrder`, y todo lo que hoy lee `visibleRows` (rangos de Mayús, flechas, `aria-setsize`) lee el resultado. Solo en Pistas (`browser.source === null`) y fuera del reproductor.

Fila: la cara lleva flecha (botón visual dentro de la fila, clic distinguido como `[data-backup-mark]`), «N pistas» y duración; sin píldora de calidad ni de conversión. Las hijas van sangradas 24 px con la misma altura de fila. Punto de ajuste propio en un hueco reservado, con `aria-label`. Accesibilidad: el nombre de la fila hija incluye el de su cara y `aria-expanded` va en la fila de la cara. Flecha derecha despliega, flecha izquierda pliega o lleva a la cara. Plegar con una hija seleccionada selecciona la cara.

- [ ] Tests de `groupSides`: `keeps the songs in record order under any sort`, `shows a dimmed side for a matching song`, `shows every song of a side that matches`, `opens a folded side while searching`, `returns the very same rows with no sides`. De `TrackList`: flecha con ratón y teclado, `folding over the selected song selects its side`, `a list with no sides draws no indent`.
- [ ] Rojo, implementar, verde, tipos y lint. Añadir la pieza «Fila con hijas» a la guía.
- [ ] Commit: `Show the songs of a side inside its recording in the list`

### Task 4: La grabación deja de contar como pista

**Files:** Modify `renderer/src/App.tsx`, `renderer/src/lib/sides.ts` (+test), `renderer/src/hooks/useConfirmFlows.ts` si lo pide el flujo; Test `renderer/src/App.test.tsx`

**Interfaces (Produces):**

```ts
export function withoutRecordings(tracks: TrackItem[], sides: Side[]): TrackItem[]
export function convertTargets(picked: TrackItem[], sides: Side[], tracks: TrackItem[]): TrackItem[] // cara → sus canciones, sin repetir, nunca la grabación
export function removalTargets(picked: TrackItem[], sides: Side[], tracks: TrackItem[]): TrackItem[] // cara → ella y sus canciones
export function emptiedRecordings(leaving: TrackItem[], sides: Side[], tracks: TrackItem[]): TrackItem[] // grabaciones cuya última canción se va
```

Usar `withoutRecordings` en `qualityCounts`, `facetCounts`, `formatBuckets`, totales, barridos de análisis y de búsqueda, y «Convertir todo». `convertTargets` en todas las entradas de conversión: botón, menú, atajo y paleta. `removalTargets` en ⌫, menú, deslizar y papelera de la lista, con un solo Deshacer. `emptiedRecordings` solo en `clearChecked` (vaciado automático). Quitar a mano la última canción deja la grabación como pista normal.

- [ ] Tests: `counts the songs and not the recording`, `converting a side converts its songs once, also with one of them selected`, `never converts the recording`, `removing a side takes its songs and one undo brings all back`, `removing the last song leaves the recording as a track`, `clearing after a conversion takes the side with its last song`.
- [ ] Rojo, implementar, verde, tipos y lint.
- [ ] Commit: `Count, convert and remove a side by its songs`

### Task 5: El editor de la cara

**Files:** Create `renderer/src/components/SideEditor.tsx` (+test); Modify `renderer/src/App.tsx` (~8525), `renderer/src/components/{DeclickSection,NormalizeSection,Editor}.tsx`, `i18n/locales/*.json`, `docs/guia-diseno.md`

**Interfaces (Produces):**

```ts
export function SideEditor(p: {
  side: Side; recording: TrackItem; songs: TrackItem[]
  onChange: (patch: Partial<Side>) => void
  onRecut: () => void; onFindRelease: () => void; onConvert: () => void
  converting: boolean
}): React.JSX.Element
// Editor, solo para una canción dentro de una cara
sideDial?: { own: { normalize: boolean; declick: boolean }; onFollow: (what: 'normalize' | 'declick') => void; volume: SideVolume }
```

Se muestra cuando la única fila seleccionada es una cara. Filas en este orden: Cortes, Etiquetas, Clics, Ruido de fondo, Volumen, y el botón relleno «Convertir N pistas» en el pie, donde lo tiene el editor. Reutiliza `SectionHeader`, `SegmentedControl`, `DeclickControls` y `SECONDARY_BUTTON_SMALL`. Bajo «Cada pista» se lee su objetivo con el texto que ya usa Igualar volumen. Etiquetas dice el catálogo de `release` o «Buscar el disco…», que selecciona las canciones y abre la columna de búsqueda. `NormalizeSection` de una canción de la cara gana el segmento «Toda la cara». «Como la cara» aparece en un hueco ya reservado. Durante esta tarea `onRecut` abre la ventana actual solo si la cara no tiene cortes guardados; la Tarea 8 la conecta.

- [ ] Tests: `sets the clicks of every song that follows the side`, `leaves a song with its own volume alone`, `Como la cara gives the song back to its side`, `says what each song aims for`, `converts the songs from the side`, `offers to find the record when split without one`.
- [ ] Rojo, implementar, verde, tipos y lint, y `narrowLabels.test.ts`.
- [ ] Commit: `Edit a whole side from its recording`

### Task 6: El volumen de toda la cara

**Files:** Create `main/sidePeaks.ts` (+test), `renderer/src/hooks/useSidePeaks.ts` (+test); Modify `main/audioIpc.ts`, `preload/api.ts`, `preload/index.ts`, `renderer/src/lib/sides.ts` (+test), `renderer/src/hooks/useTrackProcessing.ts` (+test), `renderer/src/App.tsx`

**Interfaces (Produces):**

```ts
// main
export interface SidePiece { startSec: number; endSec: number; declick: DeclickConfig }
export function sidePeaks(input: string, pieces: SidePiece[], signal?: AbortSignal): Promise<(number | null)[]>
// preload: sidePeaks: (path: string, pieces: SidePiece[]) => Promise<(number | null)[]>
// lib/sides.ts
export function sidePieces(side: Side): SidePiece[]    // recorte de la canción sumado al inicio de su trozo
export function wholeSideTargets(peaks: (number | null)[], uses: boolean[]): (number | null)[]
// useTrackProcessing
settleDial?: (track: TrackItem) => Promise<NormalizeConfig | undefined>
```

`sidePeaks` mide cada trozo con `trimFilter` + `declickFilter` + `astats`, en el mismo orden que `normalizeFilter`, y guarda cada uno con `cachedAnalysis` en un namespace nuevo `side-peak-v1`. `−inf` se devuelve como `null`. `wholeSideTargets`: ganancia = −1 − máximo de los picos con `uses`; objetivo = pico + ganancia, a 2 decimales; `null` para lo que no se midió o no la usa. `uses` incluye las canciones convertidas y las que ya no tienen fila. Al llegar los picos se estampa `{mode:'peak', peakDb: objetivo, wholeSide: true}`; con `null` se estampa `mode:'none'` conservando `wholeSide`. Antes de construir un trabajo con `wholeSide`, la conversión espera a `settleDial`; si la medida falla, la canción sale sin ganancia y se avisa por el camino de `normalizeSkipped`.

- [ ] Tests con audio real de ffmpeg: grabación con dos tonos a −20 y −8 dBFS → tras convertir ambas canciones con sus objetivos, la diferencia medida sigue siendo 12 dB ± 0,05 y la mayor queda en −1 dBFS ± 0,05. `converting one song alone gives it the same level as with the others`, `converting again over a file already levelled does not raise it twice`, `a click repaired away does not hold the side down`, `a silent song neither fails nor counts`, `measures before a conversion that came first`.
- [ ] Rojo, implementar, verde, tipos y lint.
- [ ] Commit: `Raise a whole side by one gain so its songs keep their differences`

### Task 7: Escribir de nuevo los cortes

**Files:** Create `renderer/src/lib/recut.ts` (+test); Modify `main/splitSide.ts` (+test), `main/audioIpc.ts`, `main/index.ts`, `preload/api.ts`, `preload/index.ts`

**Interfaces (Produces):**

```ts
// lib/recut.ts
export type RecutPiece =
  | { kind: 'keep'; trackId: string }                 // mismos límites (±0,001 s)
  | { kind: 'write'; from?: string }                  // from: canción de la que hereda
  | { kind: 'gone'; trackId: string }                 // salió de la lista: no vuelve
export function planRecut(songs: SideSong[], ranges: Stretch[], present: ReadonlySet<string>): RecutPiece[]
export function isConverted(track: TrackItem): boolean
export function retiredPaths(plan: RecutPiece[], side: Side, tracks: TrackItem[]): string[]
// main
export function resplitSide(input: string, pieces: SplitPiece[], retire: string[], folder: string | null, deps: { trash: Pick<SurcoTrash,'stash'|'restore'>; tmpFiles? }, signal?: AbortSignal): Promise<{ paths: string[]; backups: string[] }>
export function undoResplit(paths: string[], backups: string[], deps): Promise<void>
```

`planRecut` empareja por solape de audio, de mayor a menor; cada vieja va a una sola nueva; en empate gana la más larga y luego la primera. `retiredPaths` incluye solo trozos de canciones reescritas o desaparecidas cuyo archivo no es una entrega: fuera los que tienen `inputBaked`, `musicPersistentId`, o `inputPath === outputPath`.

`resplitSide` comparte con `splitSide` la escritura a temporales y la prueba de duración (extraerlo a una función común), admite una sola pieza y trozos no contiguos, y sigue este orden: escribir y probar todo → pasar `retire` a Copias → dar nombre a los nuevos. Lo que no cabe en Copias se queda donde está y el nuevo toma «(2)». Un fallo tras retirar restaura lo retirado y borra lo nuevo. Con `folder` nulo o desaparecido usa una carpeta nueva, como al separar. IPC `audio:resplitSide` y `audio:undoResplit` con los mismos permisos, bloqueo de trabajos y cancelación que `audio:splitSide`; `retire` y `folder` se validan con `media.isAllowed`.

- [ ] Tests de `planRecut`: `keeps the songs whose edges did not move`, `gives the longer half of a split song its tags`, `gives a joined song the tags of the longer one`, `does not bring back a song taken off the list`. De `retiredPaths`: `never retires a file converted in place nor one in Music`. De main con archivos reales: `rewrites one song and leaves the others byte for byte`, `a failure halfway leaves the old files where they were`, `leaves in place what Backups cannot take`, `undo puts the old files back`, `never touches the recording` (contenido y mtime).
- [ ] Rojo, implementar, verde, tipos y lint.
- [ ] Commit: `Write again only the songs whose cuts moved`

### Task 8: Cambiar los cortes desde la cara

**Files:** Modify `renderer/src/components/SplitSideModal.tsx` (+test), `renderer/src/components/SplitSideWave.tsx` si hace falta para el trozo atenuado, `renderer/src/App.tsx` (+test), `renderer/src/lib/overlayLayers.ts`, `i18n/locales/*.json`

**Interfaces:**
- Consumes: Tareas 1, 2, 5 y 7.
- Produces: `SplitSideModal` gana `recut?: { side: Side; tracks: TrackItem[]; onRecut: (r: { result: SideResult; plan: RecutPiece[]; backups: string[]; releaseChanged: boolean }) => void }`; `SplitSideOpening` gana `side?: Side`.

Se abre con los cortes, el disco y la asignación guardados. El botón dice «Actualizar N pistas», donde N son las canciones que quedarán, sin las `gone`, que se ven atenuadas; está desactivado si nada cambió. Si alguna canción convertida se reescribe, una línea lo avisa antes con el número. Al aceptar: las `keep` siguen con su fila; las `write` entran como filas nuevas con `meta`, carátula, `matched`, `handEdited`, `appliedRelease` y los ajustes propios de `from`, sin `trim`, cues por guardar ni análisis; las viejas salen de la lista. Posición y número se actualizan en las que cambian de puesto, salvo con `handEdited`. El disco solo se vuelve a aplicar con `releaseChanged`, y no sobre pistas con `handEdited`. Un único Deshacer restaura archivos (`undoResplit`), filas y cara.

- [ ] Tests: `opens with the cuts and the record it was split with`, `cannot update with nothing moved`, `warns how many converted songs come back as new`, `a rewritten song keeps its typed tags and its own volume but not its trim`, `renumbers the songs after a new cut and leaves typed numbers alone`, `one undo brings back the cuts, the songs and their files`, `cancelling changes nothing`.
- [ ] Rojo, implementar, verde, tipos y lint.
- [ ] Commit: `Change the cuts of a side after splitting it`

### Task 9: Comprobar en la app y contarlo

**Files:** Modify `docs/funcionalidades.md` (sección de separar), `apps/web/src/i18n/locales/*.json` (`guide` de `#separar` y receta de vinilo), capturas `separar` y de la receta; Create `apps/desktop/.claude/skills/run-desktop/side-shots.mjs` solo si `guide-shots.mjs` no sirve.

- [ ] Compilar con `lockf /tmp/surco-heavy.lock` y recorrer con ratón y teclado reales, en perfil temporal con `hiddenSources: ['appleMusic']`, `addToAppleMusic: false`, `rekordboxDbPath` inexistente y `hasSeenOnboarding: true`, siempre con `quietLaunch`: separar, plegar, ordenar, filtrar, cambiar clics y volumen, ajuste propio, convertir, cambiar los cortes, deshacer, cerrar y reabrir.
- [ ] Mirar capturas en claro y oscuro, a 1080×620 y en los ocho idiomas, con recorte 3×. Comparar con el boceto.
- [ ] Medir con 13.000 filas sin caras el tiempo de ordenar y filtrar contra `main`: sin diferencia apreciable.
- [ ] Actualizar inventario, Guía y capturas. Tests, lint y build de `apps/web`.
- [ ] Commit: `Tell how a split side keeps its songs together`

## Al terminar

Revisión de la rama entera, `/code-review`, merge a main en local, suite entera una vez sobre main y versión 1.59.0. El changelog de la 1.59.0 ya está en main: añadir esta función a esa entrada en los ocho idiomas.
