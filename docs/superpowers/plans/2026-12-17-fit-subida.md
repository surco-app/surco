# Fit with: parte «subida» Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cuando la pista del deck de referencia tiene un subidón largo, «Fit with» puntúa más alto las pistas con una subida parecida (peso 0,25).

**Architecture:** Una función pura mide la subida (en compases) sobre las palabras de onda en color con formato PWV5 (150 por segundo), que existen para cada pista en el ANLZ de rekordbox (`colorWaveWords`) o en la caché de Surco (`CUE_WAVE_WORDS_NAMESPACE`). Un IPC `list:rises`, calcado de `list:rowWaves`, las lee sin decodificar nada y devuelve compases por pista. `fitScore` gana una quinta parte opcional que solo existe si la referencia tiene subida larga.

**Tech Stack:** TypeScript, Electron IPC, React 19 + TanStack Query, Vitest.

**Spec:** memoria `fit-subida-larga.md` y prototipo `wedge.py` del hilo (17/12). Lo esencial está copiado aquí.

## Global Constraints

- Peso de la subida: `0.25` en `FIT_WEIGHTS`; los demás pesos no cambian (type 0.45, key 0.2, tempo 0.25, sound 0.1).
- Subida larga: `LONG_RISE_BARS = 16` compases.
- Nada de decodificar audio nuevo ni subir namespaces de caché (no forzar reanálisis): solo se lee lo que ya existe; si no hay onda, la pista queda sin medir (neutra).
- Sin textos nuevos en la UI.
- Fixtures sintéticos: nunca datos de la biblioteca de Vicent en el repo.
- Comentarios solo de por qué (CLAUDE.md de Surco).
- Suites, builds y apps de prueba con `lockf /tmp/surco-heavy.lock`; vitest desde `apps/desktop`, nunca filtrando por ruta desde la raíz; tsc con los tres tsconfig (web, node, scenarios).
- Commits: título descriptivo en inglés como el historial, sin cuerpo ni trailers; `git add` con rutas exactas.

## Review Focus

- Referencia sin subida larga: todas las puntuaciones idénticas a las de hoy (la parte no entra en el total). Test en Task 3.
- Pista sin BPM o sin onda: sin medir → neutra (0,5), nunca 0. Tests en Tasks 1, 2 y 3.
- Un salto (de 5 a 23 en un compás y meseta, como Alexia) no es subida. Test en Task 1.
- Lista de cientos de filas: el IPC cede el hilo cada 25 pistas y memoriza por pista+BPM; no bloquea el main >100 ms. Test en Task 2.
- `analysisPath` fuera de la carpeta share de rekordbox: no se lee (igual que rowWaves). Test en Task 2.

---

### Task 1: Medir la subida

**Files:**
- Create: `apps/desktop/src/shared/rise.ts`
- Test: `apps/desktop/src/shared/rise.test.ts`

**Interfaces:**
- Produces: `export const LONG_RISE_BARS = 16`; `export function riseBars(words: ArrayLike<number>, bpm: number): number` (compases de la subida más larga; 0 si no hay o `bpm` no es finito > 0); `export function riseFit(reference: number | null | undefined, candidate: number | null | undefined): number | null | undefined`.

Algoritmo (`riseBars`), portado del prototipo validado:
1. Altura de palabra `(w >> 2) & 31`, graves `(w >> 13) & 7`. Compás = `150 * 4 * 60 / bpm` palabras. Por compás: `H` = percentil 90 de alturas, `L` = media de graves. Menos de 64 compases → 0.
2. `F` = mediana de la mitad alta de `H` ordenada. `ml` = mediana de `L` en los compases con `H >= mediana(H)`.
3. Compases sin bajo: `L < 0.7 * ml`. Agrupar en tramos; unir dos tramos si el hueco es `<= 4` compases.
4. Break válido `[i, j)`: `j - i >= 8`, `i >= 8`, `j <= n - 8`, y media de `L[j..j+8) >= 0.85 * ml`.
5. Para `s` de `i` a `j - 8`, la primera que cumpla da la subida `j - s`: `y` = mediana de 3 de `H` en `[s, j)`; recta de mínimos cuadrados con inicio `a <= 0.35 F`, final `b >= 0.75 F` y `R² >= 0.7`; `rise = max(últimos 4) - min(primeros 4) > 0`; ningún paso `y[k+1]-y[k] > 0.3 rise`; mayor caída acumulada `<= 0.25 rise`.
6. Devuelve el máximo entre breaks.

`riseFit`: referencia `null`/`undefined` o `< LONG_RISE_BARS` → `undefined` (la parte no existe); candidata `null`/`undefined` → `null` (sin medir); candidata `< LONG_RISE_BARS` → `0`; si no `min/max` de las dos.

- [ ] **Step 1: Write the failing tests** — un helper `wordsOf(bars: {h: number; low: number}[], bpm)` que repite `cueWaveWord(low, 3, 3, h)` (de `main/cueWaveWords.ts`, o la misma fórmula local) las palabras de cada compás. Tema de 140 BPM: 40 compases llenos (h 28, low 6), break de 32 compases (low 1) con alturas que suben en línea de 4 a 28, 40 compases llenos.
  - `it('measures a straight climb out of a break as a rise as long as the climb')` → `riseBars(...)` entre 28 y 32.
  - `it('does not take a jump to full height and a plateau for a rise')`: break que se queda a 5 y salta a 23 en un compás → `0`.
  - `it('finds no rise in a track that never drops its bass')` → `0`.
  - `it('finds no rise in a climb that never reaches the track full height')`: sube de 4 a 14 → `0`.
  - `it('measures nothing without a tempo')`: `bpm` 0 y `NaN` → `0`.
  - `riseFit`: `(10, 30)` → `undefined`; `(30, undefined)` → `null`; `(30, 0)` → `0`; `(30, 60)` → `0.5`; `(30, 30)` → `1`.
- [ ] **Step 2: Run, expect FAIL** — `cd apps/desktop && npx vitest run src/shared/rise.test.ts` → módulo no encontrado.
- [ ] **Step 3: Implement `riseBars` and `riseFit` in `shared/rise.ts`.** Comentario de por qué en los umbrales (rampa continua frente a salto; caso Alexia).
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `Measure how long a track climbs out of its break`.

### Task 2: Leer la subida de cada pista sin decodificar

**Files:**
- Create: `apps/desktop/src/main/risesIpc.ts`
- Test: `apps/desktop/src/main/risesIpc.test.ts`
- Modify: `apps/desktop/src/shared/types.ts` (junto a `RowWaveRequest`), `apps/desktop/src/main/index.ts` (registro junto a `registerRowWavesIpc`), `apps/desktop/src/preload/index.ts`, `apps/desktop/src/preload/api.ts`

**Interfaces:**
- Consumes: `riseBars` (Task 1); `colorWaveWords(ext: Buffer)` de `main/anlz.ts`; `insideShare`, `rekordboxShareDir` de `main/rekordboxArtwork.ts`; `peekAnalysis`, `CUE_WAVE_WORDS_NAMESPACE` de `main/analysisCache.ts`.
- Produces: `export interface RiseRequest extends RowWaveRequest { bpm: number }` en `shared/types.ts`; `export interface RiseSources { share: string; readExt: (file: string) => Promise<Buffer | null>; peekWords: (path: string) => Promise<number[] | null> }`; `export async function rises(requests: RiseRequest[], sources: RiseSources): Promise<Record<string, number>>` con clave `analysisPath ?? path` (como `rowWaveKey`); `registerRisesIpc(collection: () => string)` con canal `list:rises`; `window.api.rises(requests: RiseRequest[]): Promise<Record<string, number>>`.

Orden: ANLZ de rekordbox (`analysisPath` dentro de share, `.DAT` → `.EXT`, `colorWaveWords`), si no la caché de Surco (`peekWords`). Sin palabras → la clave no aparece (sin medir). Memoria en el módulo por `clave + bpm`. Cede con `setImmediate` cada 25 peticiones.

- [ ] **Step 1: Write the failing tests** (mock de electron como `rowWavesIpc.test.ts`; EXT con `anlzFile(pwv5Section(...))` de `anlzFixture.ts`, con la rampa sintética de Task 1):
  - `it('reads the rise from rekordbox own colour wave')` → clave = analysisPath, valor > 0.
  - `it('falls back to the wave Surco already measured')` → sin analysisPath, `peekWords` devuelve palabras → clave = path.
  - `it('leaves a track with no wave unmeasured instead of calling it flat')` → la clave no está.
  - `it('never reads an analysis file outside the share folder')` → `readExt` no llamado.
  - `it('reads each track once for the same tempo')` → dos llamadas, `readExt` una vez.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement `rises`, `registerRisesIpc`, el tipo, el registro en `index.ts` y el puente de preload.**
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `Read each track rise from the colour wave already on disk`.

### Task 3: La parte «subida» en la puntuación

**Files:**
- Modify: `apps/desktop/src/shared/fit.ts`
- Test: `apps/desktop/src/shared/fit.test.ts`

**Interfaces:**
- Produces: `FitWeights.rise: number`; `FIT_WEIGHTS.rise = 0.25`; `FitParts.rise?: number | null` (`undefined` = la parte no existe y no entra en el total; `null` = sin medir, neutra 0,5; número = 0..1).

- [ ] **Step 1: Write the failing tests:**
  - `it('scores exactly as before when the track on the deck has no long rise')`: para varias `FitParts` sin `rise`, el resultado es el mismo que con los pesos viejos (los tests existentes deben seguir verdes sin tocarlos).
  - `it('ranks a candidate with a like rise above one without when the deck track has a long rise')`: mismas partes, `rise: 1` > `rise: 0`.
  - `it('counts a candidate whose rise could not be read as neutral')`: `rise: null` queda entre `rise: 0` y `rise: 1`.
  - Comentario de por qué junto al peso: parejas de Matching del 17/12 (55 % frente a 12 %), 0,25 elegido por Vicent.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS** (incluidos los tests viejos de `fit.test.ts`).
- [ ] **Step 5: Commit** — `Weigh a like rise in the fit when the deck track climbs for long`.

### Task 4: Fit pide las subidas y las usa

**Files:**
- Modify: `apps/desktop/src/renderer/src/hooks/useFitScores.ts`
- Test: `apps/desktop/src/renderer/src/hooks/useFitScores.test.tsx`

**Interfaces:**
- Consumes: `window.api.rises` (Task 2), `riseFit` (Task 1), `FitParts.rise` (Task 3), `bpmOf` de `lib/triage`.

Peticiones: una por fila del scope con BPM (`{ path: rowPathOf, analysisPath: track.sourcePreview?.analysisPath, bpm }`) más la de la referencia (`reference.path`, `reference.bpm`, y el `analysisPath` de su fila si está en el scope). Query `['fitRises', settledPath, files]`, solo con `scored`, independiente del estado de YAMNet; el resultado solo vale para la referencia actual (como `sounds`). Por fila: `rise: riseFit(rises[refKey], rises[rowKey])`.

- [ ] **Step 1: Write the failing tests** (con el mock de `window.api` que ya usa el test):
  - `it('raises the row whose rise matches a deck track that climbs for long')`: referencia con 30, filas con 30 y 0, mismo tono y tempo → la de 30 puntúa más.
  - `it('leaves the scores alone when the deck track has no long rise')`: referencia con 0 → puntuaciones iguales a sin `rises`.
  - `it('never scores with the rises of the previous reference')`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Puertas** (con `lockf /tmp/surco-heavy.lock`): suite entera de `apps/desktop` (mirar código de salida), lint de escritorio y web, `tsc` con tsconfig.web/.node/.scenarios.
- [ ] **Step 6: Commit** — `Rank the fit by rise when the deck track climbs for long`.

### Después

- `/code-review low`, arreglar lo que salga.
- Probar en la app compilada con perfil propio y copia de master.db (rekordboxDbPath que no sea el real), sin activar la ventana: Kadoc en A, Fit en Auto; esperar Face The Enemy, Blackhole, Mi Nombre arriba y Alexia Me And You no.
- No mergear hasta que Vicent lo pruebe.
