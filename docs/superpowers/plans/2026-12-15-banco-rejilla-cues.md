# Banco de pruebas de rejilla y cues: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dejar en el repo un banco que genera pistas sintéticas con verdad exacta, las pasa por el camino real de la rejilla automática y de Auto marcar, y falla si cualquier cifra empeora respecto a una línea base commiteada.

**Architecture:** Un generador de audio con semilla (`synthTrack`) devuelve PCM a 44.100 Hz y la verdad de la pista. Dos corredores puros (`runGrid`, `runCues`) llaman a las funciones de la app sin tocarlas y devuelven métricas. Un test compara las métricas con `baseline.json` como trinquete. Un script aparte de solo lectura pasa las mismas métricas sobre una copia de `master.db`.

**Tech Stack:** TypeScript, vitest 5, las funciones existentes de `src/main/beatGrid.ts`, `src/shared/gridEdit.ts`, `src/shared/gridAudit.ts`, `src/renderer/src/lib/gridAdjust.ts`, `src/main/cueWaveWords.ts`, `src/shared/autoMarkAccept.ts`, `src/shared/cueFlows.ts`. Sin dependencias nuevas.

**Spec:** `docs/superpowers/specs/2026-12-15-banco-rejilla-cues-design.md`. Léela entera antes de tu tarea.

## Global Constraints

- Directorio de trabajo: `/Users/vicent/code/surco/.claude/worktrees/banco-rejilla-cues/apps/desktop`. Nunca el checkout principal.
- Todo el código nuevo vive en `src/scenarios/gridCueBench/` (lo cubre `tsconfig.scenarios.json`), salvo el script de corpus en `scripts/`.
- Este proyecto no cambia el comportamiento de la app. La única edición permitida en código de la app es la extracción de la Tarea 5, que conserva el comportamiento.
- No se cambia ningún namespace de caché.
- Nada lee ni escribe en `~/Library`, `~/Library/Pioneer`, `~/rekordbox-recuperacion` ni en la colección real. Los ficheros temporales de test van por `src/testTmpRoot.ts`.
- `brain` es un symlink de solo lectura al motor privado. No se edita nada bajo `brain/` salvo crear `brain/bench-baseline.json` en la Tarea 7.
- Los tests se lanzan desde `apps/desktop` con `npx vitest run <ruta>`, nunca desde la raíz del repo.
- La suite entera, un build o `tsc --build` son tareas pesadas: solo con `lockf /tmp/surco-heavy.lock caffeinate -dims <comando>` y nunca dos a la vez. Un fichero de test suelto no necesita el cerrojo.
- Comprobación de tipos con los tres: `npx tsc -p tsconfig.web.json --noEmit`, `npx tsc -p tsconfig.node.json --noEmit`, `npx tsc -p tsconfig.scenarios.json --noEmit`. `tsc` a secas no comprueba nada.
- Comentarios solo de por qué, en inglés. Ninguno que repita lo que hace el código.
- Commits: `git add` de rutas exactas, nunca `-a`. Título descriptivo en inglés, sin cuerpo, sin prefijos `feat:`, sin trailers.
- TDD: el test rojo se ve fallar antes de escribir la implementación.
- Selectores y nombres en inglés, como el resto del código.

## Review Focus

1. Receta sin un solo bombo. Los dos corredores devuelven «sin medir» y cero cues, no lanzan ni dan NaN. Test en Tareas 3 y 5.
2. Motor que no propone nada (el público sin frases). `runCues` devuelve métricas con ceros y `perfect: false` solo si se esperaban cues. Test en Tarea 5.
3. `brain` ausente. `benchEngines()` devuelve solo el público y el test de la puerta pasa sin la línea base privada. Test en Tarea 7.
4. Receta nueva sin entrada en la línea base, o entrada huérfana. La puerta falla con un mensaje que nombra la receta y el script que regenera. Test en Tarea 7.
5. Pista más corta que una ventana de auditoría (menos de 30 s). `runGrid` devuelve «sin medir». Test en Tarea 3.

---

## Estructura de ficheros

```
src/scenarios/gridCueBench/
  recipe.ts          tipos Recipe, Section, Truth, SynthTrack
  synth.ts           synthTrack(recipe), toDetectorRate(pcm)
  programGrid.ts     programGridOf(truth, alteration, durationMs)
  gridRun.ts         runGrid(track, recipe, options)
  bandWords.ts       wordsOf(pcm, sampleRate)   gemelo de los filtros de ffmpeg
  engines.ts         benchEngines()
  cueRun.ts          runCues(track, recipe, engine, options)
  recipes.ts         CORE_RECIPES, SWEEP_RECIPES
  baseline.ts        compareToBaseline(run, baseline), runBench(recipes)
  baseline.json      línea base del repo
  *.test.ts          un test por fichero
  gridCueBench.test.ts   la puerta, entra en npm test
  sweep.test.ts      barrido ancho, solo con SURCO_BENCH_SWEEP=1
  update.test.ts     regenera baseline.json, solo con SURCO_BENCH_UPDATE=1
scripts/
  measure-grid-cues.mjs   corpus real, solo lectura
docs/
  banco-rejilla-cues.md   cómo se usa y resultado de la mutación
```

---

### Task 1: Generador de pistas sintéticas

**Files:**
- Create: `src/scenarios/gridCueBench/recipe.ts`, `src/scenarios/gridCueBench/synth.ts`
- Test: `src/scenarios/gridCueBench/synth.test.ts`

**Interfaces:**
- Produces:

```ts
export type SectionKind = 'silence' | 'pads' | 'kicks' | 'break' | 'build' | 'drop' | 'outro'
export interface Section { kind: SectionKind; bars: number }
export type Meter = '4/4' | '3/4' | '6/8'
export interface Percussion {
  offbeatBass?: boolean
  lateBassLouder?: boolean      // Jetlag: bass a sixteenth after the kick, louder than it
  sixteenthHats?: boolean
  denseOffKick?: boolean        // the MDT-2 tracks that come out unmeasured
  shuffle?: number              // 0..0.3 of a sixteenth
}
export type TempoChange =
  | { kind: 'drift'; msPerMinute: number }
  | { kind: 'ramp'; fromBar: number; toBar: number; toBpm: number }
  | { kind: 'zone'; fromBar: number; bpm: number }
  | { kind: 'splice'; atBar: number; ms: number }
export type GridAlteration =
  | { kind: 'exact' }
  | { kind: 'shifted'; ms: number }
  | { kind: 'halfBeat' }
  | { kind: 'barOn'; beat: 2 | 3 | 4 }
  | { kind: 'tempoTimes'; factor: 0.5 | 2 }
  | { kind: 'singleTempo' }
export interface Recipe {
  id: string
  bpm: number
  firstBeatMs: number
  sections: Section[]
  meter?: Meter
  pickupBeats?: number
  percussion?: Percussion
  tempo?: TempoChange[]
  leadSilenceMs?: number
  tailSilenceMs?: number
  seed?: number
  programGrid: GridAlteration
  phrases?: { bar: number; kind: PhraseKind }[]   // PhraseKind from src/shared/cueFlows
  expect: RecipeExpectation
  knownGap?: string
}
export interface RecipeExpectation {
  before: 'fine' | 'shifted' | 'partial' | 'tempo' | 'unmeasured'
  outcome: 'untouched' | 'saved' | 'review' | 'unmeasured'
}
export interface Truth {
  beats: { ms: number; beat: number }[]
  zones: { fromMs: number; bpm: number }[]
  soundFromMs: number
  soundUntilMs: number
  firstKickMs: number | null
  lastKickMs: number | null
  sections: { kind: SectionKind; fromMs: number; bar: number }[]
  drops: number[]            // ms of beat 1 of the first bar of each 'drop' section
  durationMs: number
}
export interface SynthTrack { pcm: Float32Array; sampleRate: 44100; truth: Truth }
export function synthTrack(recipe: Recipe): SynthTrack
export function toDetectorRate(pcm: Float32Array): Float32Array   // 44100 -> 11025
```

- [ ] **Step 0: Preparar el worktree.** `npm ci` en la raíz del worktree bajo el cerrojo, y después `node -e "require('electron')"` desde `apps/desktop` para que Electron termine de instalarse antes del primer test.

- [ ] **Step 1: Tests rojos** en `synth.test.ts`. Cada uno con su aserción:
  - `is the same track for the same seed`: dos llamadas dan `pcm` idéntico byte a byte; otra semilla cambia el ruido.
  - `puts every kick where the truth says`: receta 140 BPM, `firstBeatMs: 250`, 32 compases de `kicks`. Para cada golpe de la verdad, la muestra de mayor subida de energía en ±5 ms está a ≤1 ms.
  - `numbers the beats by the meter`: 4/4 da 1,2,3,4; 3/4 da 1,2,3; con `pickupBeats: 2` los dos primeros golpes son 3 y 4.
  - `keeps a break free of kicks and a silence free of sound`: en `break` la energía por debajo de 150 Hz es <5 % de la de `kicks`; en `silence` todas las muestras son 0.
  - `says where the sound starts and ends`: con `leadSilenceMs: 5000` y `tailSilenceMs: 3000`, `soundFromMs` es 5000 ±1 y `soundUntilMs` es `durationMs - 3000` ±1.
  - `marks a drop on beat 1 of each drop section`: dos secciones `drop` dan dos entradas en `drops`, cada una igual al `ms` de un golpe con `beat === 1`.
  - `moves the truth with the tempo`: `zone` a otro BPM cambia el periodo desde ese compás y aparece en `truth.zones`; `splice` de 12 ms desplaza todos los golpes posteriores 12 ms; `drift` de 6 ms/min deja el último golpe de una pista de 5 min a 30 ms ±1 del tempo fijo.
  - `keeps the kick onsets when resampled`: tras `toDetectorRate`, la subida de cada bombo sigue a ≤1 ms de la verdad.

- [ ] **Step 2: Verlos fallar.** `npx vitest run src/scenarios/gridCueBench/synth.test.ts`. Esperado: fallo por módulo inexistente.

- [ ] **Step 3: Implementar.** Parte de los instrumentos de `danceTrack` y `kickThenBass` (`src/main/beatGrid.test.ts:24-75`) y de `addKick`, `addHat`, `addBass`, `hatNoise` (`src/main/spikeAudioFixture.ts`). Qué suena en cada sección:

  | Sección | Bombo | Bajo | Hats | Pad |
  |---|---|---|---|---|
  | silence | no | no | no | no |
  | pads | no | no | no | sí |
  | kicks | sí | no | sí | no |
  | break | no | no | no | sí |
  | build | no | no | sí, crecientes | sí |
  | drop | sí | sí | sí | sí |
  | outro | sí | no | sí | no |

  El ruido sale de un generador congruencial con la semilla (por defecto 1). `toDetectorRate` filtra paso bajo por debajo de 5 kHz antes de quedarse con una muestra de cada cuatro.

- [ ] **Step 4: Verlos pasar** con el mismo comando.

- [ ] **Step 5: Commit.** `git add src/scenarios/gridCueBench/recipe.ts src/scenarios/gridCueBench/synth.ts src/scenarios/gridCueBench/synth.test.ts` y `git commit -m "Synthesize seeded dance tracks that carry their own truth"`.

---

### Task 2: La rejilla del programa a partir de la verdad

**Files:**
- Create: `src/scenarios/gridCueBench/programGrid.ts`
- Test: `src/scenarios/gridCueBench/programGrid.test.ts`

**Interfaces:**
- Consumes: `Truth`, `GridAlteration` (Tarea 1); `EditableGrid`, `gridBeats` de `src/shared/gridEdit.ts`.
- Produces:

```ts
export interface ProgramGrid { grid: EditableGrid; beats: { ms: number; beat: number }[] }
export function programGridOf(truth: Truth, alteration: GridAlteration): ProgramGrid
```

`beats` es siempre `gridBeats(grid, truth.durationMs)`, para que el banco vea la rejilla como la ve la app.

- [ ] **Step 1: Tests rojos.**
  - `exact`: cada golpe de `beats` a ≤0,5 ms del de la verdad y con el mismo número, también con dos zonas de tempo.
  - `shifted 15`: todos a +15 ms ±0,5.
  - `halfBeat`: todos a medio periodo.
  - `barOn 3`: mismos instantes, y el golpe que en la verdad es 1 lleva el número 3.
  - `tempoTimes 0.5`: la mitad de golpes, los que quedan coinciden con golpes de la verdad.
  - `singleTempo` sobre una verdad con deriva: `grid.zones` vacío o ausente y el primer golpe en su sitio.

- [ ] **Step 2: Verlos fallar.**
- [ ] **Step 3: Implementar** `programGridOf`.
- [ ] **Step 4: Verlos pasar.**
- [ ] **Step 5: Commit** `"Derive the program's grid from a track's truth, right or wrong on purpose"`.

---

### Task 3: Corredor de rejilla

**Files:**
- Create: `src/scenarios/gridCueBench/gridRun.ts`
- Test: `src/scenarios/gridCueBench/gridRun.test.ts`

**Interfaces:**
- Consumes: `SynthTrack`, `Recipe`, `toDetectorRate`, `programGridOf`. De la app: `fitBeatGrid`, `auditGrid`, `ownBeatGrid`, `REKORDBOX_BEAT_AFTER_RISE_MS` (`src/main/beatGrid.ts`); `checkOfAudit`, `needsGridFix`, `gridVerdictOf` (`src/shared/gridAudit.ts`); `autoFitGrid`, `gridBeats` (`src/shared/gridEdit.ts`); `adjustGrid`, `judgeFitted` (`src/renderer/src/lib/gridAdjust.ts`); `startDraft` (`src/shared/cueDraft.ts`). Lee `src/main/beatGridCache.ts:58-75` para montar un `GridAudit` completo (`periodMs`, `heardPerMinute`) igual que la app, y `src/renderer/src/lib/cueGridBatch.ts:60-100` y `src/renderer/src/components/CuesSection.tsx:1855-1905`, `:2325-2340` para copiar las dos llamadas.
- Produces:

```ts
export type GridCaller = 'batch' | 'editor'
export interface GridRunOptions {
  zones: boolean            // true as rekordbox, false as Traktor and Engine
  caller: GridCaller
  atMs?: number             // editor playhead; default 0
  toleranceMs?: number      // default 10
}
export interface GridMetrics {
  before: 'fine' | 'shifted' | 'partial' | 'tempo' | 'unmeasured'
  outcome: 'untouched' | 'saved' | 'review' | 'unmeasured'
  review?: 'tempo' | 'cueJump' | 'noBetter'
  errorBeforeMs: { p50: number; p90: number; max: number } | null
  errorAfterMs: { p50: number; p90: number; max: number } | null
  barKept: boolean | null
  savedWorse: boolean       // saved and errorAfter.p90 > errorBefore.p90 + 1
  secondPassMoves: boolean
  own: { p90: number; barRight: boolean; signals: GridSignals | null } | null
}
export function runGrid(track: SynthTrack, recipe: Recipe, options: GridRunOptions): Promise<GridMetrics>
export function beatErrors(beats: number[], truth: number[]): { p50: number; p90: number; max: number }
```

  El error de un golpe es la distancia al golpe verdadero más cercano, midiendo solo los golpes dentro de `[soundFromMs, soundUntilMs]`. El desfase de 2 ms de rekordbox (`REKORDBOX_BEAT_AFTER_RISE_MS`) se resta antes de comparar. El borrador lleva un hot cue en cada `truth.drops` y en el primer golpe 1 de cada sección.

- [ ] **Step 1: Tests rojos.**
  - `leaves a clean grid alone`: 140 BPM limpia, rejilla `exact`, `zones: true`, `batch`. `before: 'fine'`, `outcome: 'untouched'`, `errorBeforeMs.p90 ≤ 3`.
  - `saves a grid that was 15 ms late`: rejilla `shifted 15`. `before: 'shifted'`, `outcome: 'saved'`, `errorAfterMs.p90 < errorBeforeMs.p90`, `savedWorse: false`, `barKept: true`.
  - `sends a cue that would leave its beat to review`: rejilla `halfBeat`. `outcome: 'review'` y `review: 'cueJump'`, o `saved` con los cues en su golpe verdadero; el test fija lo que haga hoy la app y lo anota en un comentario de por qué.
  - `does not move again on a second pass`: tras `saved`, `secondPassMoves: false` en la receta de 15 ms.
  - `calls as the editor does`: `caller: 'editor'`, `zones: false`, con `atMs` 0 y a mitad de pista devuelve métricas (sin exigir que coincidan).
  - `measures Surco's own grid`: `own` no es nulo en la limpia y `own.barRight` es `true`.
  - Review Focus 1: receta solo de `pads`. `before: 'unmeasured'`, `outcome: 'unmeasured'`, sin NaN en ningún campo.
  - Review Focus 5: receta de 20 s. `outcome: 'unmeasured'`, sin lanzar.

- [ ] **Step 2: Verlos fallar.**
- [ ] **Step 3: Implementar.** `checkOf` es una función local que hace `auditGrid` + `checkOfAudit` sobre el PCM a 11.025 Hz; `fitOf` devuelve `fitBeatGrid`. Para `batch` se llama a `adjustGrid`. Para `editor` se reproduce `autoFit` del editor: `autoFitGrid(grid, fit, atMs, kicks, zones, programGrid)` y `judgeFitted` solo si el `before` es `measured`.
- [ ] **Step 4: Verlos pasar.**
- [ ] **Step 5: Commit** `"Run a synthetic track through Auto and say how far each beat ends from the truth"`.

---

### Task 4: La onda de los cues sin ffmpeg

**Files:**
- Create: `src/scenarios/gridCueBench/bandWords.ts`
- Test: `src/scenarios/gridCueBench/bandWords.test.ts`

**Interfaces:**
- Consumes: `createCueWaveWords`, `runCueWaveWords` (`src/main/cueWaveWords.ts`); el grafo `BANDS` de `src/main/cueWaveWords.ts:67-78`.
- Produces: `export function wordsOf(pcm: Float32Array, sampleRate: number): Uint16Array`

- [ ] **Step 1: Test rojo de paridad** `hears the same wave as the app's ffmpeg graph`: sintetiza la receta de manual (intro, break, drop, break, drop, outro, unos 3 min), la escribe como WAV mono de 16 bits a 44.100 Hz bajo `testTmpRoot`, la pasa por `runCueWaveWords(file, ffmpegStatic, 44100, 60000)` y por `wordsOf`. Exige la misma longitud ±1 palabra, y en al menos el 98 % de las palabras altura a ±1 y cada banda a ±1. Mira `src/main/cueWaveWords.test.ts` para escribir el WAV y localizar ffmpeg.
- [ ] **Step 2: Segundo test rojo** `tells a break from a drop`: la altura media y la banda grave de las palabras de un `drop` superan a las de un `break`.
- [ ] **Step 3: Verlos fallar.**
- [ ] **Step 4: Implementar.** Los filtros `lowpass` y `highpass` de ffmpeg son bicuadráticos de segundo orden con Q 0,707; cada banda encadena dos, como el grafo. Las cuatro señales (completa, grave, media, aguda) se entrelazan y se empujan a `createCueWaveWords(sampleRate)`. Si la paridad no llega al 98 %, mira primero la ganancia y el orden de los canales antes de tocar los umbrales del test. Un comentario dice por qué existe el gemelo y qué test lo vigila.
- [ ] **Step 5: Verlos pasar.**
- [ ] **Step 6: Commit** `"Hear the cue wave of a synthetic track without launching ffmpeg"`.

---

### Task 5: Corredor de cues

**Files:**
- Create: `src/scenarios/gridCueBench/engines.ts`, `src/scenarios/gridCueBench/cueRun.ts`
- Modify: `src/shared/autoMarkAccept.ts:17-27`
- Test: `src/scenarios/gridCueBench/cueRun.test.ts`, `src/scenarios/gridCueBench/engines.test.ts`

**Interfaces:**
- Consumes: `SynthTrack`, `Recipe`, `programGridOf`, `wordsOf`. De la app: `AutoCueEngine`, `DropInput`; `basicEngine` (`src/shared/autoCue/basic.ts`); `acceptOnDraft`; `startDraft`, `DraftContext`; `BUNDLED_FLOWS` (`src/shared/cueFlows.ts`); `CUE_SLOTS.rekordbox` (`src/shared/cueSlots.ts`); `quantizePoints` (`src/shared/cueBeats.ts`). Lee `src/shared/autoMarkNew.ts:31-70` y copia su contexto de aceptación.
- Produces:

```ts
export interface BenchEngine { name: 'basic' | 'brain'; engine: AutoCueEngine }
export function benchEngines(root?: string): Promise<BenchEngine[]>
export interface CueRunOptions {
  flowId: string
  grid: 'truth' | 'program'
  accept: 'sure' | 'all'
}
export interface CueMetrics {
  drops: { expected: number; found: number; right: number; sure: number; sureRight: number }
  cues: {
    expected: number; exact: number; otherBeat: number
    barsOff: { 8: number; 16: number; 32: number }
    inSilence: number; extra: number; missing: number; offDownbeat: number; outside: number
  }
  perfect: boolean
}
export function runCues(track: SynthTrack, recipe: Recipe, engine: AutoCueEngine, options: CueRunOptions): CueMetrics
```

  Extracción en `autoMarkAccept.ts`, sin cambiar lo que hace: `export function proposalsOnGrid(proposals: DropProposal[], grid: { ms: number }[]): DropProposal[]`, usada por `dropsOnGrid` y por el banco, que así puede pasar las propuestas de cualquier motor por el mismo ajuste a golpes.

  Reglas de las métricas:
  - Un drop está «encontrado» si hay una propuesta a menos de un compás, y «acertado» si cae en su mismo golpe (±10 ms).
  - Los cues esperados salen de `acceptOnDraft` sobre la rejilla verdadera con `truth.drops` como propuestas.
  - `exact` a ±10 ms; `otherBeat` en el mismo compás y otro golpe; `barsOff` a 8, 16 o 32 compases ±10 ms.
  - `inSilence` son cues antes de `soundFromMs` o después de `soundUntilMs`. `outside` son cues fuera de `[0, durationMs]`. `offDownbeat` son cues de flujo que no caen en un golpe 1 verdadero (±10 ms).
  - `soundFromMs` del contexto sale de las palabras con la regla de `soundStartMs` (`src/main/anlz.ts:128-133`): primera palabra con altura mayor que 0, a 150 palabras por segundo.
  - `perfect` es todo exacto, sin sobra ni falta, y `expected > 0` o ninguna propuesta.

- [ ] **Step 1: Tests rojos.**
  - `proposalsOnGrid keeps what dropsOnGrid did`: mismo resultado que el `dropsOnGrid` de antes en un caso de `src/shared/autoMarkAccept.test.ts` (si no existe ese fichero, crea el caso).
  - `counts a perfect track as perfect`: motor falso que devuelve `truth.drops` como seguras, rejilla `truth`, flujo `mix-in`. `perfect: true`, `exact === expected`, `expected > 0`.
  - `counts a cue before the sound as in silence`: receta con `leadSilenceMs: 5000` y el drop a 12 compases; con el motor falso y el flujo `mix-in`, el test fija cuántos cues caen en silencio hoy (el conteo, no cero) y que `inSilence` los cuenta.
  - `counts a grid whose 1 is on beat 3`: rejilla `barOn 3`, `grid: 'program'`. `offDownbeat > 0`.
  - `counts a drop found 16 bars late`: motor falso que devuelve el drop 16 compases después. `barsOff[16] > 0`, `drops.right === 0`.
  - `accepts only the sure ones when asked`: motor falso con una segura y una dudosa; `accept: 'sure'` deja menos cues que `'all'`.
  - Review Focus 2: `basicEngine` sin frases. Ceros, sin lanzar, `perfect: false` porque se esperaban cues.
  - Review Focus 1: receta solo de `pads`, cualquier motor. Cero cues esperados y encontrados.
  - `engines`: `benchEngines(dirSinBrain)` devuelve solo `basic`; con una carpeta que tiene `brain/index.ts` que exporta un motor por defecto, devuelve los dos.

- [ ] **Step 2: Verlos fallar.**
- [ ] **Step 3: Implementar.** `benchEngines` comprueba `existsSync(join(root, 'brain', 'index.ts'))` y hace `await import()` de esa ruta; no usa el alias `@surco/auto-cue-impl` ni toca `vitest.config.ts`.
- [ ] **Step 4: Verlos pasar**, más `npx vitest run src/shared/autoMarkAccept.test.ts src/shared/autoMarkNew.test.ts` para confirmar que la extracción no cambió nada.
- [ ] **Step 5: Commit** en dos: primero `"Let any engine's proposals take the same snap to the grid"` con `autoMarkAccept.ts` y su test, después `"Run a synthetic track through Auto mark and count where each cue lands"`.

---

### Task 6: Recetas con nombre

**Files:**
- Create: `src/scenarios/gridCueBench/recipes.ts`
- Test: `src/scenarios/gridCueBench/recipes.test.ts`

**Interfaces:**
- Consumes: `Recipe`.
- Produces: `export const CORE_RECIPES: Recipe[]`, `export const SWEEP_RECIPES: Recipe[]`, `export function sweepOf(recipe: Recipe): Recipe[]` (cada receta por los tempos 124, 128, 138, 140, 150, los desplazamientos de primer golpe 0, 137 y 411 ms y las semillas 1, 2, 3).

  Las recetas de la spec, sección «Recetas con nombre», todas. Cada una con un comentario que nombra el caso real y qué se espera. Identificadores:

  Rejilla: `clean-80`, `clean-128`, `clean-140`, `clean-180`, `shifted-15`, `half-beat`, `half-tempo`, `late-bass-louder` (Jetlag), `dense-percussion` (MDT-2 sin medir), `long-break` (Carte Blanche), `splice-in-gap-and-late-outro` (Symbol), `analog-drift` (Rachel Auburn), `long-stretch-other-tempo` (Eternity), `long-gap-with-noise` (Arnika), `pads-intro-5min`, `tempo-70`, `tempo-190`, `three-four`, `forty-minutes`, `no-kick`.

  Cues: `textbook`, `silence-then-early-drop`, `slow-rise-intro`, `bar-on-beat-3` (Carte Blanche), `two-breaks-8-and-16`, `break-labelled-chorus`, `no-drop`, `short-intro`, `grid-15-late`.

  `CORE_RECIPES` son las que duran menos de 4 min de audio; `forty-minutes` y `pads-intro-5min` van solo en `SWEEP_RECIPES`. `knownGap` no se rellena en esta tarea: lo pone la Tarea 7 con las cifras delante.

- [ ] **Step 1: Tests rojos.** `every recipe has a unique id`; `every recipe synthesizes with a truth that has beats` (salvo `no-kick`, que tiene golpes en la verdad pero `firstKickMs: null`); `the core is short enough` (suma de duraciones de `CORE_RECIPES` ≤ 75 min de audio); `the spec's list is all there` (los 29 identificadores de arriba existen).
- [ ] **Step 2: Verlos fallar.**
- [ ] **Step 3: Escribir las recetas.**
- [ ] **Step 4: Verlos pasar.**
- [ ] **Step 5: Commit** `"Name the real failures of grid and cues as synthetic recipes"`.

---

### Task 7: Línea base y puerta

**Files:**
- Create: `src/scenarios/gridCueBench/baseline.ts`, `src/scenarios/gridCueBench/baseline.json`, `src/scenarios/gridCueBench/gridCueBench.test.ts`, `src/scenarios/gridCueBench/sweep.test.ts`, `src/scenarios/gridCueBench/update.test.ts`, `brain/bench-baseline.json` (fuera de git)
- Modify: `package.json` (scripts `bench:update` y `bench:sweep`), `src/scenarios/gridCueBench/recipes.ts` (rellenar `knownGap`)
- Test: `src/scenarios/gridCueBench/baseline.test.ts`

**Interfaces:**
- Consumes: todo lo anterior.
- Produces:

```ts
export interface RecipeRun {
  id: string
  grid: Record<string, GridMetrics>      // keys 'zones-batch', 'zones-editor', 'single-batch', 'single-editor-0', 'single-editor-mid'
  cues: Record<string, CueMetrics>       // keys `${flowId}/${'truth'|'program'}/${'sure'|'all'}`
}
export interface BenchRun { engine: 'basic' | 'brain'; recipes: RecipeRun[]; summary: BenchSummary }
export interface BenchSummary {
  gridP90Ms: number; barKeptShare: number; savedWorse: number
  wrongBefore: number; wrongOutcome: number
  cuesExactShare: number; cuesInSilence: number; cuesExtra: number; perfectTracks: number
}
export function runBench(recipes: Recipe[], engine: BenchEngine): Promise<BenchRun>
export type Drift = { recipe: string; metric: string; was: number | string; now: number | string; kind: 'worse' | 'better' | 'missing' | 'orphan' }
export function compareToBaseline(run: BenchRun, baseline: BenchRun): Drift[]
export const SLACK_MS = 0.5
```

  Reglas de `compareToBaseline`: una métrica en ms cuenta como cambio si se mueve más de `SLACK_MS`; un recuento o un veredicto, con cualquier cambio. `savedWorse` que sube es siempre `worse`. Receta en la pasada sin entrada en la línea base es `missing`; al revés, `orphan`.

- [ ] **Step 1: Tests rojos** en `baseline.test.ts`: una pasada idéntica no da nada; p90 que sube 2 ms da `worse`; p90 que baja 2 ms da `better`; un veredicto que cambia da `worse` o `better` según se acerque a `recipe.expect`; Review Focus 4 (`missing` y `orphan` con el nombre de la receta).
- [ ] **Step 2: Verlos fallar. Implementar `baseline.ts`. Verlos pasar.**
- [ ] **Step 3: `update.test.ts`.** Un test que solo corre con `SURCO_BENCH_UPDATE=1` (como `sweep.test.ts`): corre `runBench(CORE_RECIPES, …)` para cada motor de `benchEngines()` y escribe `src/scenarios/gridCueBench/baseline.json` (motor público) y, si existe, `brain/bench-baseline.json`. Script `"bench:update": "SURCO_BENCH_UPDATE=1 vitest run src/scenarios/gridCueBench/update.test.ts"`, el mismo patrón que `matrix` en `package.json:28`.
- [ ] **Step 4: La puerta** `gridCueBench.test.ts`:
  - `holds every figure the baseline has`: `compareToBaseline` vacío para el motor público. El mensaje de fallo lista cada `Drift` y termina con `npm run bench:update`.
  - `holds the private engine's figures when it is there`: lo mismo con `brain/bench-baseline.json`; se salta con `it.skipIf` si `benchEngines()` no trae `brain`. Review Focus 3: un test aparte comprueba que sin `brain` la puerta pública pasa.
  - `gives the same figures twice`: dos `runBench` seguidos de tres recetas son iguales con `toEqual`.
  - `fails a known gap that no longer fails`: una receta con `knownGap` cuyo `before` y `outcome` coinciden con `expect` hace fallar el test con el mensaje de quitar la marca.
  - `stays fast`: la pasada del núcleo tarda menos de 20 000 ms.
- [ ] **Step 5: `sweep.test.ts`**, que solo corre con `SURCO_BENCH_SWEEP=1`: pasa `SWEEP_RECIPES` y `sweepOf` de cada receta del núcleo, con tolerancias 5, 10 y 20, e imprime la tabla resumen. No compara con línea base. Script `"bench:sweep": "SURCO_BENCH_SWEEP=1 vitest run src/scenarios/gridCueBench/sweep.test.ts"`.
- [ ] **Step 6: Generar la línea base** con `npm run bench:update` bajo el cerrojo.
- [ ] **Step 7: Marcar los fallos conocidos.** Para cada receta cuyo resultado no coincide con su `expect`, lee qué la tumba (qué ventana descarta `kickedWindows`, qué rama de `checkOfAudit`, qué regla de flujo) y escribe en `knownGap` una frase con ese motivo y la referencia `fichero:línea`. Si una receta de fallo real acierta hoy, NO la cambies: apúntala para la lista «no reproducido» de la Tarea 8. Regenera la línea base.
- [ ] **Step 8: Si el núcleo pasa de 20 s**, mueve las recetas más largas a `SWEEP_RECIPES` hasta que quepa y dilo en el informe.
- [ ] **Step 9: Commit** en dos: `"Compare a bench run with its baseline and name what drifted"` y `"Gate grid and cue figures on a committed baseline"`.

---

### Task 8: Comprobar el propio banco y documentarlo

**Files:**
- Create: `docs/banco-rejilla-cues.md` (en la raíz del repo, junto a `docs/rejilla-propia-medicion.md`)

- [ ] **Step 1: Mutación a mano.** Una a una, cambia cada constante, corre `npx vitest run src/scenarios/gridCueBench/gridCueBench.test.ts`, apunta qué `Drift` salen y devuelve la constante con `git checkout -- <fichero>`:
  - `FINE_SURE_RATIO` 2 → 1,2 (`src/main/beatGrid.ts`)
  - `KICK_RISE_SHARE` 0,5 → 0,9 (`src/main/beatGrid.ts`)
  - `KEPT_SHARE` 0,3 → 0,6 (`src/shared/gridAudit.ts`)
  - `JUMP_MS` 8 → 30 (`src/shared/gridAudit.ts:24`)
  - `JUMP_MS` 7 → 30 (`src/shared/gridEdit.ts:360`)
  - `MIN_BARS_APART` 24 → 4 (`src/shared/autoCue/basic.ts`)
  - Con `brain` presente, su umbral de «segura» NO se edita (es un repo aparte de solo lectura): en su lugar envuelve el motor en el test con uno que marca todas como seguras y comprueba que las cifras `sure` se mueven.

  Si una mutación no mueve ninguna cifra, falta una receta: añádela en `recipes.ts` con su test, regenera la línea base y repite.
- [ ] **Step 2: `git status` limpio** de cambios en `src/main` y `src/shared` tras las mutaciones.
- [ ] **Step 3: Escribir `docs/banco-rejilla-cues.md`** en castellano, sin guiones largos: qué mide, cómo se lanza (`npm test`, `npm run bench:update`, `npm run bench:sweep`), cómo se lee un fallo de la puerta, la tabla de recetas con su caso real, la tabla de fallos conocidos con su motivo, la lista «no reproducido», el resultado de cada mutación, y las cifras resumen de hoy para los dos motores.
- [ ] **Step 4: Commit** `"Document the grid and cue bench and what breaking each constant does to it"`.

---

### Task 9: Script de corpus real

**Files:**
- Create: `scripts/measure-grid-cues.mjs`, `scripts/measureGridCues.test.ts`

**Interfaces:**
- Consumes: `beatErrors` (Tarea 3), las reglas de `CueMetrics` (Tarea 5), el patrón de `scripts/measure-fit.mjs:1-60` (esbuild en memoria, `openRekordboxDb(path, { readonly: true })`).
- Produces: `node scripts/measure-grid-cues.mjs --db <copia de master.db> --share <copia o ruta de solo lectura de la carpeta de análisis> [--limit N] [--playlist <id>]`

  Qué mide, sobre las pistas con `Analysed = 233` (rejilla bloqueada por el DJ):
  - Veredicto de `checkOfAudit` de la rejilla del programa, y cuántas salen «sin medir».
  - Qué haría Auto (`adjustGrid` por el camino del lote) y cuántas guardaría, revisaría o dejaría.
  - Coincidencia de tempo y del 1 entre `ownBeatGrid` y la rejilla bloqueada.
  - Cues en silencio entre los hot cues guardados.
  Aplica el adelanto de cada fichero con `rekordboxShiftOfFile` (`src/main/rekordboxCueSource.ts:43-55`). Decodifica el audio en solo lectura con la misma función que usa la app (`auditPcm`, `src/main/ffmpeg.ts:4887`). Imprime solo recuentos y porcentajes, nunca un título ni una ruta. Se niega a arrancar si `--db` está bajo `~/Library`.

- [ ] **Step 1: Tests rojos** en `measureGridCues.test.ts`, con una base de datos de fixture y dos pistas sintéticas escritas a WAV bajo `testTmpRoot` (mira cómo montan una `master.db` de prueba los escenarios de `src/scenarios/djPrograms`): imprime los recuentos esperados; la salida no contiene ni el título ni la ruta de las pistas del fixture; con `--db` bajo `~/Library` sale con error sin abrir nada.
- [ ] **Step 2: Verlos fallar. Implementar. Verlos pasar.**
- [ ] **Step 3: Commit** `"Measure grid and cue figures on a copy of a real collection, counts only"`.
- [ ] **Step 4: No lo lances sobre la colección real.** Esa pasada la hace el coordinador con rekordbox cerrado.

---

### Cierre (lo hace el coordinador, no un implementador)

- [ ] Los tres `tsc`, `npm run lint` de escritorio y de web, build web y `npm test` entero sobre la rama, cada uno bajo el cerrojo y con `caffeinate -dims`, mirando el código de salida.
- [ ] Pasada del script de corpus sobre una copia de `master.db` con rekordbox cerrado; contrastar con `docs/rejilla-propia-medicion.md` y añadir las cifras a `docs/banco-rejilla-cues.md`.
- [ ] `/code-review` con el nombre de la rama (`banco-rejilla-cues`), aplicar todo lo que salga.
- [ ] Merge a main local, sin push.
