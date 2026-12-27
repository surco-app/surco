# Separar una cara en pistas Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Separar la grabación de una cara de vinilo en sus pistas y asignar a cada una la suya del disco elegido.

**Architecture:** Main mide el nivel de la grabación cada 100 ms y escribe los trozos con ffmpeg. La elección de cortes es código puro en `shared/`, así la ventana la recalcula al instante al cambiar el número de pistas o el disco. La ventana reutiliza la búsqueda (`useDiscogsBrowser`) y la asignación (`assignTracks`, `buildReleaseMeta`) de hoy.

**Tech Stack:** Electron, React 19, TypeScript, Tailwind v4, ffmpeg, Vitest.

**Spec:** docs/superpowers/specs/2026-12-26-separar-pistas-design.md

## Global Constraints

- Trabajar solo en el worktree `separar-pistas`. Nada de merge ni push: hay una release 1.57.0 en curso.
- La grabación original no se modifica nunca. No se sobrescribe ningún archivo.
- Entrada: una sola pista WAV, FLAC o AIFF. Salida: mismo formato, profundidad, frecuencia y canales.
- Los tests nunca escriben fuera de una carpeta temporal propia y nunca tocan `/Volumes/Public`.
- No subir ningún namespace de caché existente.
- Antes de tocar UI, leer `docs/guia-diseno.md`. Solo tokens y piezas existentes. Boceto: https://claude.ai/artifact/6TNbaz9LxTCKm54tYzuED6
- Textos en los ocho idiomas, de tú, sin guion largo ni dos puntos explicativos.
- Comentarios solo para explicar un porqué. Selectores de test por `data-testid`.
- Commits con título descriptivo en inglés, sin cuerpo ni trailers, y `git add` de rutas exactas.
- Suite entera, `tsc --build` y builds, con `lockf /tmp/surco-heavy.lock`. Tests sueltos desde `apps/desktop`.

## Medición previa

Prototipo en 60 caras montadas con canciones que no se usaron para ajustar, con ruido de −62 a −42 dB, clics, huecos de 0,4 a 4 s y un 12 % de uniones enlazadas:

| | Huecos acertados | Caras enteras bien |
|---|---|---|
| Sabiendo solo cuántas pistas hay | 103 de 115 | 37 de 60 |
| Con las duraciones del disco | 113 de 115 | 55 de 60 |

Sin disco ni número, el umbral de 25 acierta cuántas pistas hay en 66 de 120 caras. Por eso el número está siempre a la vista. Falta medir con grabaciones reales.

## Review Focus

- Grabación muy larga (cara de 45 min o más): se mide sin agotar el buffer de `decodePcm`.
- Archivo todo silencio o de menos de 90 s: la ventana abre con una pista y «Separar» apagado, sin error.
- Disco con cabeceras en la lista (posición vacía) o posiciones sin letra (CD): no cuentan como pistas de la cara, y un CD usa la lista entera.
- Dos grabaciones de la misma carpeta con el mismo nombre, o título con `/` o `:`: carpeta y archivos válidos en macOS y Windows, sin pisar nada.
- Disco lleno o cancelación a mitad: se borra solo lo creado en ese intento.

---

### Task 1: Elegir los cortes

**Files:**
- Create: `apps/desktop/src/shared/sideCuts.ts`
- Test: `apps/desktop/src/shared/sideCuts.test.ts`

**Interfaces:**
- Produces:
  - `SIDE_LEVEL_STEP_SEC = 0.1`
  - `interface SideGap { sec: number; score: number }`
  - `interface SideGaps { gaps: SideGap[]; startSec: number; endSec: number }`
  - `interface SideCut { sec: number; gap: boolean }`
  - `rankGaps(levelsDb: ArrayLike<number>, options?: { minTrackSec?: number; separationSec?: number }): SideGaps`, por defecto 45 y 45
  - `cutsForCount(levelsDb, count: number): SideCut[]`, ordenados por tiempo
  - `suggestedCount(levelsDb): number`, 1 más los huecos con `score >= 25`
  - `cutsForDurations(levelsDb, durationsSec: number[]): SideCut[]`, con candidatos de `{ minTrackSec: 20, separationSec: 4 }`
  - `trackRanges(levelsDb, cuts: SideCut[]): { startSec: number; endSec: number }[]`, con el silencio de los bordes fuera

El algoritmo es el del prototipo medido, sin cambiar constantes: `rankGaps` y `guided` del apéndice.

- [ ] **Step 1: Tests que fallan.** Con un ayudante `side(parts: { sec: number; db: number }[])` que devuelve niveles:
  - `it('ranks a gap between two songs above a short stop inside one')`: `[-15×120 s, -55×0.4 s, -15×120 s, -55×2.5 s, -15×200 s]`, `cutsForCount(l, 2)` da un corte a menos de 0,5 s de 241,65.
  - `it('finds a gap whose floor is loud surface noise')`: huecos a −42 y música a −18, mismo resultado.
  - `it('asks for no cut inside the lead-in or run-out')`: 6 s a −55 al principio y 12 s al final, `suggestedCount` 1.
  - `it('returns fewer cuts than asked when the side has no more gaps')`: una canción continua y `count` 4, no lanza y da `[]`.
  - `it('puts a cut by length, marked without gap, where two songs run together')`: 600 s continuos con duraciones `[240, 360]`, corte en 240 ± 1 y `gap: false`.
  - `it('keeps to the real gap when a stop sits seconds before it')`: parón de 1,5 s a los 222 s y hueco de 2 s a los 240, duraciones `[240, 200]`, corte en el hueco con `gap: true`.
  - `it('lets each length drift by the turntable speed')`: tres pistas, con duraciones un 1 % y 2 s fuera, los dos huecos exactos.
  - `it('leaves the silence between two songs out of both')`: `trackRanges` acaba y empieza a menos de 0,2 s de los bordes del hueco, y con `gap: false` las dos se tocan.
  - `it('answers one whole track for silence or a very short file')`: 60 s de −90, `suggestedCount` 1 y `cutsForCount(l, 1)` vacío.
- [ ] **Step 2:** `npx vitest run src/shared/sideCuts.test.ts`. Falla porque no existe el módulo.
- [ ] **Step 3: Implementar** las firmas de arriba.
- [ ] **Step 4:** Mismo comando, todo en verde. Quitar la condición de «los dos lados» en `rankGaps` y ver caer al menos un test; devolverla.
- [ ] **Step 5: Commit** «Choose where a recorded side splits into tracks».

### Task 2: Medir la cara y escribir las pistas

**Files:**
- Modify: `apps/desktop/src/main/ffmpeg.ts` (junto a `measureWaveformWindow`)
- Create: `apps/desktop/src/main/splitSide.ts`
- Modify: `apps/desktop/src/shared/audioIpcContract.ts`, `apps/desktop/src/main/audioIpc.ts`, `apps/desktop/src/preload/index.ts`
- Test: `apps/desktop/src/main/splitSide.test.ts`, `apps/desktop/src/main/audioIpc.test.ts`

**Interfaces:**
- Consumes: `SIDE_LEVEL_STEP_SEC`
- Produces:
  - `measureSideLevels(input: string, signal?: AbortSignal): Promise<number[] | null>`, dB RMS a 4 kHz mono, leído por tramos de 10 min
  - `interface SplitPiece { name: string; startSec: number; endSec: number }` en `shared/types.ts`
  - `splitSide(input: string, pieces: SplitPiece[], signal?: AbortSignal): Promise<string[]>`, rutas en orden
  - `window.api.sideLevels(path)`, `window.api.splitSide(path, pieces)`, `window.api.cancelSplitSide(path)`

Carpeta: nombre de la grabación sin extensión, junto a ella; si existe, « 2», « 3»… Corte con `trimFilter` de `shared/trim.ts`. Profundidad con `sourceDepth` y `pcmCodec`. Los nombres se limpian con la función de nombres de salida que ya usa la conversión.

- [ ] **Step 1: Tests que fallan**, con WAV sintéticos en `mkdtemp`:
  - `it('writes each piece with the samples of the recording')`: WAV de 24 bits y 96 kHz con rampa, dos trozos; las muestras coinciden fuera de los 20 ms de cada borde.
  - `it.each(['wav', 'flac', 'aiff'])('keeps the format, depth, rate and channels of a %s')`
  - `it('leaves the recording untouched')`: mismo hash y `mtimeMs`.
  - `it('makes a second folder when the first exists')`: la primera conserva su contenido.
  - `it('removes only what it wrote when a piece fails')`: segundo trozo fuera del archivo; rechaza, no queda la carpeta y la grabación sigue.
  - `it('writes a title with slashes and colons as a valid name')`
  - `it('measures a side longer than one read')`: tramo reducido por parámetro a 2 s sobre un WAV de 5 s, 50 niveles y sin salto en la unión.
- [ ] **Step 2:** `npx vitest run src/main/splitSide.test.ts`. Falla.
- [ ] **Step 3: Implementar** y conectar los tres canales con su test en `audioIpc.test.ts`.
- [ ] **Step 4:** Los dos ficheros en verde.
- [ ] **Step 5: Commit** «Write the tracks of a recorded side beside it».

### Task 3: Pistas del disco para una cara

**Files:**
- Create: `apps/desktop/src/renderer/src/lib/sideRelease.ts`
- Test: `apps/desktop/src/renderer/src/lib/sideRelease.test.ts`

**Interfaces:**
- Consumes: `cutsForDurations`, `cutsForCount`, `trackRanges`, `parseDuration`, `assignTracks`
- Produces:
  - `sideTracks(release: Release, soundSec: number): ReleaseTrack[]`, la cara cuya suma más se acerca a lo que suena; sin letras de cara, la lista entera sin cabeceras
  - `cutsForRelease(levelsDb: number[], tracks: ReleaseTrack[]): SideCut[]`, por duraciones si están todas y por número si falta alguna
  - `pieceName(index: number, track?: ReleaseTrack): string`, «A1 Título» o «A1»

- [ ] **Step 1: Tests que fallan:** elige la B cuando la grabación dura como la B; ignora una fila de cabecera sin posición; usa la lista entera en un CD; reparte por número si falta una duración; una cara con una pista de menos en el disco deja la sobrante sin asignar al pasar por `assignTracks`.
- [ ] **Step 2:** Ver que fallan. **Step 3:** Implementar. **Step 4:** Verde.
- [ ] **Step 5: Commit** «Pick the side of a release that a recording holds».

### Task 4: La ventana

**Files:**
- Create: `apps/desktop/src/renderer/src/components/SplitSideModal.tsx`, `apps/desktop/src/renderer/src/components/SplitSideWave.tsx`
- Modify: `TrackContextMenu.tsx`, `TrimSection.tsx`, `App.tsx`, los ocho catálogos, `docs/guia-diseno.md` si nace una pieza
- Test: `SplitSideModal.test.tsx`, `TrackContextMenu.test.tsx`

**Interfaces:**
- Consumes: todo lo anterior
- Produces: `SplitSideModal({ track, onClose, onSplit }: { track: TrackItem; onClose: () => void; onSplit: (paths: string[]) => void })` y `onSplitSide?: () => void` en el menú y en Recorte

- [ ] **Step 1: Tests que fallan:** abre con `suggestedCount` pistas; «más» y «menos» recalculan; las flechas mueven el corte 0,1 s y con mayúsculas 1 s; un corte movido a mano sigue en su sitio al cambiar el número; un corte sin hueco lleva su aviso; con una sola pista el botón está apagado; Cancelar durante la escritura llama a `cancelSplitSide`; la entrada no sale con varias pistas ni con un MP3.
- [ ] **Step 2:** Ver que fallan. **Step 3:** Implementar según el boceto con `ModalShell`, `ModalHeader`, `PRIMARY_BUTTON`, `SECONDARY_BUTTON` y `drawWaveform`. **Step 4:** Verde, más `designScale.test.ts` y los tests de catálogos.
- [ ] **Step 5: Commit** «Split a recorded side in its own window».

### Task 5: El disco en la ventana

**Files:**
- Modify: `SplitSideModal.tsx`, `App.tsx`
- Create: `apps/desktop/src/renderer/src/components/SplitSideSearch.tsx`
- Test: `SplitSideModal.test.tsx`, `App.test.tsx`

**Interfaces:**
- Consumes: `useDiscogsBrowser`, `sideTracks`, `cutsForRelease`, `buildReleaseMeta`, `onApplyMatches`
- Produces: `onSplit(paths: string[], match?: { release: Release; tracks: (ReleaseTrack | undefined)[] })`

- [ ] **Step 1: Tests que fallan:** la búsqueda ocupa el hueco de la lista sin cambiar su alto; elegir un disco pone número, títulos y cortes; los cortes movidos a mano se respetan; cambiar una fila en su desplegable cambia lo que se aplica; al terminar, las pistas nuevas entran todas seleccionadas; con disco reciben el parche por `onApplyMatches` y ⌘Z lo deshace; sin disco no se aplica nada.
- [ ] **Step 2:** Ver que fallan. **Step 3:** Implementar. **Step 4:** Verde.
- [ ] **Step 5: Commit** «Match a split side to its release before cutting».

### Task 6: Comprobarlo entero

- [ ] Medir el código final con las caras montadas: no por debajo de 103 y 113 de 115.
- [ ] App compilada con perfil temporal, `rekordboxDbPath` inexistente y `hiddenSources ['appleMusic']`, sin activarse: separar una cara montada con y sin disco, arrastrar cortes con ratón real, claro y oscuro, tres tamaños, alemán e italiano.
- [ ] `docs/funcionalidades.md` con la función nueva. Commit «Document splitting a recorded side».
- [ ] `/code-review`, arreglar todo lo que salga, suite entera, lint y los tres tsconfig.
- [ ] Merge a main local solo cuando la 1.57.0 tenga su etiqueta.

## Apéndice: prototipo medido

```js
export const STEP = 0.1
const db = (p) => 10 * Math.log10(p + 1e-10)
export function levels(pcm, rate) {
  const n = Math.round(rate * STEP), out = new Float64Array(Math.floor(pcm.length / n))
  for (let i = 0; i < out.length; i++) { let s = 0; for (let k = i * n; k < (i + 1) * n; k++) s += pcm[k] * pcm[k]; out[i] = db(s / n) }
  return out
}
const pct = (L, a, b, q) => { a = Math.max(0, a); b = Math.min(L.length, b); if (b - a < 20) return -100; const s = Array.from(L.slice(a, b)).sort((x, y) => x - y); return s[Math.floor(s.length * q)] }
// gaps ranked by how far and how long the level falls below the music on BOTH sides
export function rankGaps(L, { margin = 10, cap = 25, minTrack = 45, sep = minTrack, ctx = 20 } = {}) {
  const c = Math.round(ctx / STEP), hole = Math.round(3 / STEP), half = Math.round(3 / STEP)
  const loud = pct(L, 0, L.length, 0.5)
  let first = L.findIndex((v) => v > loud - 20), last = L.length - 1
  while (last > 0 && L[last] <= loud - 20) last--
  const cand = []
  const LC = [], RC = []
  for (let i = first; i <= last; i += 5) { LC[i] = pct(L, i - hole - c, i - hole, 0.6); RC[i] = pct(L, i + hole, i + hole + c, 0.6) }
  for (let i = first + minTrack / STEP; i <= last - minTrack / STEP; i++) {
    const j = first + Math.round((i - first) / 5) * 5
    const music = Math.min(LC[j] ?? -100, RC[j] ?? -100)
    let area = 0, w = 0, m = 0
    for (let k = i - half; k <= i + half; k++) { const d = Math.min(cap, Math.max(0, music - L[k] - margin)); area += d; w += d * k; m = Math.max(m, d) }
    if (area > 0) cand.push({ i, at: w / area, area: area * STEP })
  }
  cand.sort((a, b) => b.area - a.area)
  const out = []
  for (const x of cand) if (out.every((o) => Math.abs(o.i - x.i) * STEP >= sep)) out.push(x)
  return { gaps: out.map((o) => ({ sec: (o.at + 0.5) * STEP, score: o.area })), startSec: first * STEP, endSec: (last + 1) * STEP }
}
// durations known: choose one cut per boundary, near where the lengths put it
export function guided({ gaps, startSec, endSec }, durs, { near = 15, wGap = 1, wOff = 1.5 } = {}) {
  let best = [{ t: startSec, cost: 0, path: [] }]
  for (let b = 0; b < durs.length - 1; b++) {
    const next = []
    for (const s of best) {
      const want = s.t + durs[b]
      for (const g of gaps) { const off = Math.abs(g.sec - want); if (off <= near) next.push({ t: g.sec, cost: s.cost + wOff * Math.max(0, off - 2) - wGap * Math.min(30, g.score), path: [...s.path, { sec: g.sec, gap: true }] }) }
      next.push({ t: want, cost: s.cost + 0, path: [...s.path, { sec: want, gap: false }] })
    }
    next.sort((x, y) => x.cost - y.cost); best = next.slice(0, 200)
  }
  let r = null
  for (const s of best) { const c = s.cost + 1.5 * Math.max(0, Math.abs(endSec - s.t - durs.at(-1)) - 3); if (!r || c < r.c) r = { c, path: s.path } }
  return r.path
}
```
