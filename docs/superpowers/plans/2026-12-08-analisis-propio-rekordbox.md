# Análisis propio de Surco en rekordbox. Plan de construcción

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Surco genera los ficheros de análisis de rekordbox (DAT, EXT, 2EX) de una pista que acaba de dar de alta y los escribe en la colección cuando su rejilla es segura, con todo apagado hasta que la regla de «seguro» pase su medición.

**Architecture:** Tres capas puras (codificadores de sección, ondas desde PCM, señales de rejilla) y una capa de escritura que entra en la cola de rekordbox como operación nueva, `analysis`, aplicada con rekordbox cerrado y nunca sobre un análisis existente. El análisis se calcula de fondo tras el alta y se guarda en disco hasta que la operación se aplica. La puerta `gridIsSure` devuelve `false` en este plan. La regla real y la fila de Ajustes son un plan posterior, tras la medición con el NAS.

**Tech Stack:** Electron main (TypeScript), better-sqlite3-multiple-ciphers, ffmpeg, vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-analisis-propio-rekordbox-design.md`. Léelo entero antes de empezar una tarea.

## Global Constraints

- Worktree `/Users/vicent/code/surco-analisis-propio`, rama `analisis-propio-rekordbox`. No se mergea ni se hace push.
- **Nunca** leer ni escribir `~/Library/Pioneer`, `~/Library/Application Support/Pioneer`, `~/rekordbox-recuperacion` ni la colección real. Los tests usan colecciones de fixture en el temporal de la suite. Ningún test borra, mueve o sobrescribe una ruta derivada de `homedir()` o `$HOME`.
- Tests: `cd apps/desktop && node ../../node_modules/vitest/vitest.mjs run src/main/<fichero>.test.ts`. Nunca desde la raíz del repo. Un test que solo pasa suelto está roto.
- Tareas pesadas (suite entera, build, lint completo) una a la vez y con `lockf /tmp/surco-heavy.lock <comando>`. Sin subagentes en paralelo.
- Tipos: los tres, `npx tsc -p apps/desktop/tsconfig.web.json --noEmit`, `-p apps/desktop/tsconfig.node.json` y `-p apps/desktop/tsconfig.scenarios.json`. `tsc` a secas no comprueba nada.
- Commits: un cambio por commit, título descriptivo en inglés, sin cuerpo, sin prefijos, sin pie de IA. `git add <ruta exacta>`, nunca `-a` ni `-A`.
- TDD con fase roja vista. Tras el verde, romper la implementación a propósito (mutación) y ver caer el test nuevo antes del commit.
- Comentarios solo para explicar por qué (offsets, reglas de rekordbox). Ninguno que repita el código.
- Código que quede sin uso se borra en su commit.
- El análisis nunca corre en el proceso principal ni retiene un alta.
- Valores fijados por el spike: `Analysed = 105`, BPM en centésimas, carpeta `/PIONEER/USBANLZ/{UUID[0:3]}/{UUID[3:]}/`, PPTH `?/nombre.ext` en UTF-16BE con nulo final, 150 entradas por segundo en las ondas de detalle, 1200 columnas en PWV4 y PWV6, 400 en PWAV, 100 en PWV2.
- No se escriben PSSI, 3EX, `contentFile`, `djmdMixerParam`, `AnalysisUpdated` ni `TrackInfoUpdated`.
- No se añade ninguna fila a la interfaz de Ajustes en este plan.

## Review Focus

1. **Rekordbox analiza antes que Surco.** La fila ya tiene `AnalysisDataPath` o la carpeta existe al aplicar. Se espera que Surco no escriba nada y descarte la operación. Test en la tarea 8.
2. **El fichero cambió entre el análisis y la escritura** (reconvertido, repuntado, borrado). Se espera que la operación se descarte. Test en la tarea 8.
3. **Fallo a mitad de escribir los ficheros** (disco lleno, carpeta sin permiso). Se espera que no quede carpeta a medias, que la fila siga sin analizar y que el resto del lote se aplique. Test en la tarea 8.
4. **Pista sin bombo, muy corta o en silencio.** Se espera que no haya análisis ni error, y que el alta siga como hoy. Tests en las tareas 3, 6 y 7.
5. **Nombre de fichero con acentos, emoji o en forma NFD.** Se espera el PPTH que rekordbox leería, en NFC. Test en la tarea 2.

---

## Ficheros

| Fichero | Responsabilidad |
|---|---|
| `apps/desktop/src/main/fixtures/anlz/{wav,mp3,m4a}/ANLZ0000.{DAT,EXT,2EX}` | Los nueve ficheros que rekordbox 7 escribió para el audio sintético del spike |
| `apps/desktop/src/main/spikeAudioFixture.ts` | Genera ese audio sintético en memoria |
| `docs/anlz-secciones.md` | Disposición de cada sección, contrastada con los fixtures |
| `apps/desktop/src/main/anlzWrite.ts` (ampliar) | Codificadores de sección y montaje de los tres ficheros |
| `apps/desktop/src/main/anlzWaves.ts` | Ondas desde PCM |
| `apps/desktop/src/main/beatGrid.ts` (ampliar) | Rejilla numerada y señales de rejilla |
| `apps/desktop/src/shared/gridSure.ts` | La puerta `gridIsSure` |
| `apps/desktop/src/main/ownAnalysis.ts` | Calcula y guarda en disco el análisis de una pista |
| `apps/desktop/src/main/rekordboxAnalysisWrite.ts` | Plan y escritura de la operación `analysis` |
| `apps/desktop/src/main/rekordboxOwnAnalysed.ts` | Lista persistente de pistas analizadas por Surco |

---

### Task 1: Fixtures y referencia de formato

**Files:**
- Create: `apps/desktop/src/main/fixtures/anlz/{wav,mp3,m4a}/ANLZ0000.{DAT,EXT,2EX}` (copiar de `~/rekordbox-respaldo-spike-analisis/anlz-rekordbox`, sin los 3EX; única lectura permitida fuera del repo)
- Create: `apps/desktop/src/main/spikeAudioFixture.ts`
- Create: `docs/anlz-secciones.md`
- Test: `apps/desktop/src/main/anlzFixtures.test.ts`

**Interfaces:**
- Produces: `spikeAudio(sampleRate: number): Float32Array` (mono, mismo audio que `~/rekordbox-respaldo-spike-analisis/gen.mjs`: 128 BPM, primer golpe a 0,1 s, 56 compases, secciones intro 8, completo 16, pausa 8, completo 16, salida 8). `anlzFixture(kind: 'wav' | 'mp3' | 'm4a', ext: 'DAT' | 'EXT' | '2EX'): Buffer`.

- [ ] **Step 1: Copiar los nueve ficheros y portar `gen.mjs` a `spikeAudio`.**
- [ ] **Step 2: Escribir el test que fija lo que rekordbox escribió.**

```ts
it('lists the sections rekordbox 7 writes, in order', () => {
  const tags = (b: Buffer) => anlzSections(b).map((s) => s.tag)
  expect(tags(anlzFixture('wav', 'DAT'))).toEqual(['PPTH', 'PVBR', 'PQTZ', 'PWAV', 'PWV2', 'PCOB', 'PCOB'])
  expect(tags(anlzFixture('wav', 'EXT'))).toEqual(['PPTH', 'PWV3', 'PCOB', 'PCOB', 'PCO2', 'PCO2', 'PQT2', 'PWV5', 'PWV4', 'PSSI'])
  expect(tags(anlzFixture('wav', '2EX'))).toEqual(['PPTH', 'PWV7', 'PWV6', 'PWVC'])
})
it('keeps the grid rekordbox laid on the synthetic kick', () => {
  const beats = beatGrid(anlzFixture('wav', 'DAT'))
  expect(beats).toHaveLength(227)
  expect(beats[0]).toMatchObject({ ms: 99, beat: 1 })
  expect(beatGrid(anlzFixture('mp3', 'DAT'))[0].ms).toBe(150)
  expect(beatGrid(anlzFixture('m4a', 'DAT'))[0].ms).toBe(122)
})
```

- [ ] **Step 3: Verlo pasar.**
- [ ] **Step 4: Escribir `docs/anlz-secciones.md`.** Una tabla por sección con cabecera, tamaño de entrada y significado de cada campo, contrastada byte a byte con los fixtures y con el análisis público de Deep Symmetry. Tres campos no están resueltos y hay que resolverlos aquí comparando los tres fixtures entre sí: el cuerpo de PQT2 (2 bytes por golpe), los 6 bytes de PWVC (`0065 00e3 01f4` en WAV, `0068 00e8 01f4` en MP3) y PVBR en MP3 (todo ceros en WAV, cola `00477000` en MP3). Si un campo no se puede derivar del audio y la rejilla, el documento lo dice y la tarea se detiene y vuelve a quien dirige el plan, sin inventar valores.
- [ ] **Step 5: Commit** (`git add` de cada ruta). Título: `Add rekordbox 7 analysis fixtures and a section reference`.

### Task 2: Codificadores de las secciones mecánicas

**Files:**
- Modify: `apps/desktop/src/main/anlzWrite.ts`
- Modify: `apps/desktop/src/main/anlzFixture.ts` (quitar `pqt2Section` si queda sin uso tras usar el codificador real)
- Test: `apps/desktop/src/main/anlzWrite.test.ts`

**Interfaces:**
- Consumes: `anlzFixture`, `anlzSections`, `beatGrid`.
- Produces:
  - `encodePpth(fileName: string): Buffer`
  - `encodePqtz(beats, bpm)` (ya existe; debe escribir `beat` 1 a 4 tal como llega)
  - `encodePqt2(beats: { ms: number; beat: number }[], bpm: number): Buffer`
  - `encodeEmptyCues(): { pcob: [Buffer, Buffer]; pco2: [Buffer, Buffer] }`
  - `encodePvbr(): Buffer` (la forma de un fichero sin índice, la del WAV). Si la tarea 1 concluye que un MP3 necesita su índice para que rekordbox salte bien, esta tarea añade `encodePvbr(index: number[])` con su test de igualdad contra el fixture MP3, y la tarea 7 se lo pasa. Si concluye que no se puede derivar, las pistas MP3 quedan fuera del análisis propio en `planAnalysis` y se anota en el diseño.

- [ ] **Step 1: Tests de igualdad con el fixture.** Para cada sección, decodificar del fixture lo necesario, volver a codificar y exigir bytes iguales.

```ts
const sectionOf = (file: Buffer, tag: string, nth = 0) => {
  const s = anlzSections(file).filter((x) => x.tag === tag)[nth]
  return file.subarray(s.start, s.start + s.length)
}
it('writes the path section rekordbox writes', () => {
  expect(encodePpth('Surco spike WAV.wav')).toEqual(sectionOf(anlzFixture('wav', 'DAT'), 'PPTH'))
})
it('writes a decomposed name in its composed form', () => {
  expect(encodePpth('Canción 🎧.wav')).toEqual(encodePpth('Canción 🎧.wav'))
})
it('writes the beat grid rekordbox writes, bar numbers included', () => {
  const dat = anlzFixture('wav', 'DAT')
  expect(encodePqtz(beatGrid(dat), 128)).toEqual(sectionOf(dat, 'PQTZ'))
})
it('writes the extended grid rekordbox writes', () => {
  const beats = beatGrid(anlzFixture('wav', 'DAT'))
  expect(encodePqt2(beats, 128)).toEqual(sectionOf(anlzFixture('wav', 'EXT'), 'PQT2'))
})
it('writes the empty cue lists of a freshly analysed track', () => {
  const dat = anlzFixture('wav', 'DAT'), ext = anlzFixture('wav', 'EXT')
  const { pcob, pco2 } = encodeEmptyCues()
  expect(pcob).toEqual([sectionOf(dat, 'PCOB', 0), sectionOf(dat, 'PCOB', 1)])
  expect(pco2).toEqual([sectionOf(ext, 'PCO2', 0), sectionOf(ext, 'PCO2', 1)])
})
it('writes the seek index of a file that needs none', () => {
  expect(encodePvbr()).toEqual(sectionOf(anlzFixture('wav', 'DAT'), 'PVBR'))
})
```

- [ ] **Step 2: Verlos fallar** (funciones sin definir).
- [ ] **Step 3: Implementar** según `docs/anlz-secciones.md`. `encodePpth` normaliza a NFC.
- [ ] **Step 4: Verlos pasar. Mutar** (por ejemplo, cambiar el orden de bytes en PPTH) y ver caer el test.
- [ ] **Step 5: Commit.** `Encode the mechanical sections of a rekordbox analysis`.

### Task 3: Rejilla numerada con el 1 en el primer bombo sostenido

**Files:**
- Modify: `apps/desktop/src/main/beatGrid.ts`
- Test: `apps/desktop/src/main/beatGrid.test.ts`

**Interfaces:**
- Consumes: `fitBeatGrid`, `provisionalGrid`, `lowBand` (ya en el fichero).
- Produces: `numberedGrid(pcm: Float32Array, sampleRate: number, fit: BeatGridFit, shiftMs: number, durationMs: number): { ms: number; beat: number }[]`. `beat` va de 1 a 4. El 1 es el primer golpe de una racha de cuatro golpes seguidos cuyo nivel de graves (por debajo de 120 Hz, medido en la primera mitad del periodo) llega a la mitad del nivel mediano de la mitad más fuerte de los golpes. Se cuenta hacia atrás y hacia delante desde ahí. Sin ninguna racha, el 1 es el primer golpe.

- [ ] **Step 1: Tests.**

```ts
it('puts bar one on the first sustained kick', () => {
  const pcm = spikeAudio(11025)
  const fit = fitBeatGrid(pcm, 11025)!
  const grid = numberedGrid(pcm, 11025, fit, 0, 106100)
  expect(grid[0].beat).toBe(1)
  expect(grid.slice(0, 8).map((b) => b.beat)).toEqual([1, 2, 3, 4, 1, 2, 3, 4])
})
it('counts back from a kick that comes in after an intro', () => {
  // 6 golpes de solo platos y después el bombo: el séptimo golpe es el 1, así que el primero es el 3.
  const grid = numberedGrid(introThenKick(6), 11025, fitOf(introThenKick(6)), 0, 60000)
  expect(grid[6].beat).toBe(1)
  expect(grid[0].beat).toBe(3)
})
it('starts the bar on the first beat of a track with no kick', () => {
  const grid = numberedGrid(hatsOnly(), 11025, fitOf(hatsOnly()), 0, 60000)
  expect(grid[0].beat).toBe(1)
})
```

`introThenKick` y `hatsOnly` son ayudantes del test, con la misma síntesis que `spikeAudio`.

- [ ] **Step 2: Verlos fallar.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Verlos pasar. Mutar** (umbral de la racha de 4 a 1) y ver caer el segundo test.
- [ ] **Step 5: Commit.** `Number Surco's grid from the first sustained kick`.

### Task 4: Ondas de un canal (PWAV, PWV2, PWV3)

**Files:**
- Create: `apps/desktop/src/main/anlzWaves.ts`
- Test: `apps/desktop/src/main/anlzWaves.test.ts`

**Interfaces:**
- Produces: `monoWaves(pcm: Float32Array, sampleRate: number): { pwav: Buffer; pwv2: Buffer; pwv3: Buffer }`, cada uno la sección entera con su cabecera. PWAV 400 entradas, PWV2 100, PWV3 `floor(duración × 150)`.

- [ ] **Step 1: Tests contra el fixture WAV.**

```ts
const body = (section: Buffer) => section.subarray(section.readUInt32BE(4))
const heights = (b: Buffer) => Array.from(body(b), (v) => v & 0x1f)
it('writes as many entries as rekordbox for the same audio', () => {
  const w = monoWaves(spikeAudio(44100), 44100)
  expect(w.pwav.length).toBe(420)
  expect(w.pwv2.length).toBe(120)
  expect(w.pwv3.length).toBe(15939)
})
it('carries the headers rekordbox writes', () => {
  const w = monoWaves(spikeAudio(44100), 44100)
  const dat = anlzFixture('wav', 'DAT'), ext = anlzFixture('wav', 'EXT')
  for (const [mine, theirs] of [[w.pwav, sectionOf(dat, 'PWAV')], [w.pwv2, sectionOf(dat, 'PWV2')], [w.pwv3, sectionOf(ext, 'PWV3')]])
    expect(mine.subarray(0, mine.readUInt32BE(4))).toEqual(theirs.subarray(0, theirs.readUInt32BE(4)))
})
it('draws the envelope rekordbox draws', () => {
  const w = monoWaves(spikeAudio(44100), 44100)
  expect(correlation(heights(w.pwv3), heights(sectionOf(anlzFixture('wav', 'EXT'), 'PWV3')))).toBeGreaterThan(MIN_CORRELATION)
  expect(correlation(heights(w.pwav), heights(sectionOf(anlzFixture('wav', 'DAT'), 'PWAV')))).toBeGreaterThan(MIN_CORRELATION)
})
it('writes a flat wave for silence instead of failing', () => {
  expect(heights(monoWaves(new Float32Array(44100 * 5), 44100).pwv3).every((h) => h === 0)).toBe(true)
})
```

`MIN_CORRELATION` empieza en 0,9. Si no se alcanza, se ajustan la ganancia y la curva de altura hasta alcanzarlo. Si con una curva razonable no llega a 0,9, se baja como mucho a 0,8 y se anota el motivo en el commit siguiente del documento de formato. Por debajo de 0,8 la tarea se detiene.

- [ ] **Step 2: Verlos fallar.**
- [ ] **Step 3: Implementar.** Altura en los 5 bits bajos y blancura en los 3 altos, según `docs/anlz-secciones.md`.
- [ ] **Step 4: Verlos pasar. Mutar** (150 por 100 entradas por segundo) y ver caer el primero.
- [ ] **Step 5: Commit.** `Draw rekordbox's single-channel waveforms from audio`.

### Task 5: Ondas de color y de tres bandas (PWV4, PWV5, PWV6, PWV7, PWVC)

**Files:**
- Modify: `apps/desktop/src/main/anlzWaves.ts`
- Test: `apps/desktop/src/main/anlzWaves.test.ts`

**Interfaces:**
- Consumes: `createCueWaveWords(sampleRate)` de `cueWaveWords.ts`, que ya produce palabras de 16 bits con la disposición de PWV5 a 150 por segundo. Es el punto de partida de PWV5, no se duplica.
- Produces: `colourWaves(pcm: Float32Array, sampleRate: number): { pwv4: Buffer; pwv5: Buffer; pwv6: Buffer; pwv7: Buffer; pwvc: Buffer }`.

- [ ] **Step 1: Tests**, con la misma forma que la tarea 4: longitudes (`pwv4` 7224, `pwv5` 31854, `pwv6` 3620, `pwv7` 47769, `pwvc` 20), cabeceras iguales al fixture, correlación de la altura de PWV5 y de cada una de las tres bandas de PWV7 por encima de `MIN_CORRELATION`, y silencio sin error. Además:

```ts
it('reads back through the reader the cue editor uses', () => {
  const w = colourWaves(spikeAudio(44100), 44100)
  const ext = anlzFile(encodePpth('x.wav'), w.pwv5)
  expect(colorWaveWords(ext)).toHaveLength(15915)
})
```

- [ ] **Step 2: Verlos fallar.**
- [ ] **Step 3: Implementar.** PWVC según lo resuelto en la tarea 1.
- [ ] **Step 4: Verlos pasar. Mutar** (intercambiar graves y agudos en PWV7) y ver caer la correlación por banda.
- [ ] **Step 5: Commit.** `Draw rekordbox's colour and three-band waveforms from audio`.

### Task 6: Señales de rejilla y la puerta

**Files:**
- Modify: `apps/desktop/src/main/beatGrid.ts`
- Create: `apps/desktop/src/shared/gridSure.ts`
- Test: `apps/desktop/src/main/beatGrid.test.ts`, `apps/desktop/src/shared/gridSure.test.ts`

**Interfaces:**
- Produces:

```ts
export interface GridSignals {
  heardShare: number      // ventanas oídas sobre el total, de auditGrid
  spreadP90Ms: number     // percentil 90 de la desviación de los desfases respecto a su mediana
  fineP90Ms: number       // lo mismo sobre fit.fine
  driftMs: number         // diferencia entre la mediana del primer y del último tercio de las ventanas
  onBeatShare: number     // ventanas con bombo donde la subida de graves en el golpe supera a la de medio periodo
  onBeatMargin: number    // mediana del cociente golpe / medio periodo en esas ventanas
}
export function gridSignals(pcm: Float32Array, sampleRate: number, grid: { ms: number }[], fit: BeatGridFit, leadMs: number): GridSignals | null
export function gridIsSure(signals: GridSignals | null): boolean
```

`gridSignals` devuelve `null` con menos de 6 ventanas oídas. `gridIsSure` devuelve siempre `false` en este plan, con un comentario que explique que los umbrales salen de la medición sobre la colección y que hasta entonces Surco no escribe ningún análisis.

- [ ] **Step 1: Tests.**

```ts
it('sees the kick on the beat of a grid laid on it', () => {
  const s = signalsOf(spikeAudio(11025), 0)!
  expect(s.onBeatShare).toBeGreaterThan(0.9)
  expect(s.onBeatMargin).toBeGreaterThan(2)
  expect(s.spreadP90Ms).toBeLessThan(5)
})
it('sees the kick off the beat of a grid laid half a beat late', () => {
  // El fallo que auditGrid no distingue: la rejilla entre bombo y bombo.
  const s = signalsOf(spikeAudio(11025), 60000 / 128 / 2)!
  expect(s.onBeatShare).toBeLessThan(0.1)
})
it('measures the drift of a grid at the wrong tempo', () => {
  expect(Math.abs(signalsOf(spikeAudio(11025), 0, 128.2)!.driftMs)).toBeGreaterThan(20)
})
it('has nothing to say about a track with no kick', () => {
  expect(signalsOf(new Float32Array(11025 * 60), 0)).toBeNull()
})
it('lets no analysis through until its thresholds are measured', () => {
  expect(gridIsSure(signalsOf(spikeAudio(11025), 0))).toBe(false)
})
```

`signalsOf(pcm, shiftMs, bpm?)` es un ayudante del test que ajusta la rejilla y la desplaza.

- [ ] **Step 2: Verlos fallar.**
- [ ] **Step 3: Implementar**, reutilizando el plegado por ventanas y `lowBand` de `auditGrid`.
- [ ] **Step 4: Verlos pasar. Mutar** (comparar graves a un cuarto de periodo en vez de a medio) y ver caer el segundo.
- [ ] **Step 5: Commit.** `Measure whether a grid sits on the kick, and hold the door shut`.

### Task 7: Calcular y guardar el análisis de una pista

**Files:**
- Modify: `apps/desktop/src/main/anlzWrite.ts` (montaje)
- Create: `apps/desktop/src/main/ownAnalysis.ts`
- Modify: `apps/desktop/src/main/workerJobs.ts`
- Test: `apps/desktop/src/main/anlzWrite.test.ts`, `apps/desktop/src/main/ownAnalysis.test.ts`

**Interfaces:**
- Consumes: todo lo anterior, `rekordboxShiftOfFile`, `detectKey` (`KeyResult`), `decodePcm`.
- Produces:

```ts
export function buildAnlzFiles(input: {
  fileName: string
  beats: { ms: number; beat: number }[]
  bpm: number
  mono: ReturnType<typeof monoWaves>
  colour: ReturnType<typeof colourWaves>
}): { dat: Buffer; ext: Buffer; twoEx: Buffer }

export interface OwnAnalysis {
  path: string
  size: number
  mtimeMs: number
  bpm: number
  key: KeyResult | null
  dir: string // carpeta en userData con ANLZ0000.DAT, .EXT y .2EX
}
export function createOwnAnalysis(deps: {
  root: string // userData/own-analysis
  run: (path: string) => Promise<{ files: { dat: Buffer; ext: Buffer; twoEx: Buffer }; bpm: number; key: KeyResult | null; signals: GridSignals | null } | null>
  sure: (signals: GridSignals | null) => boolean
}): {
  analyse: (path: string) => Promise<OwnAnalysis | null>
  discard: (analysis: Pick<OwnAnalysis, 'dir'>) => Promise<void>
}
```

Nuevo trabajo del worker `{ type: 'ownAnalysis'; input: string; ffmpegPath: string; sampleRate: number; shiftMs: number; durationMs: number }`, con prioridad baja. Las ondas se decodifican a la frecuencia del fichero y se desplazan `shiftMs` para ir en la línea de tiempo de rekordbox. `analyse` devuelve `null` y no deja nada en disco si `run` devuelve `null` o `sure` dice que no.

- [ ] **Step 1: Tests del montaje.**

```ts
it('assembles the sections in the order rekordbox writes them, without phrases', () => {
  const f = buildAnlzFiles(spikeInput())
  expect(tags(f.dat)).toEqual(['PPTH', 'PVBR', 'PQTZ', 'PWAV', 'PWV2', 'PCOB', 'PCOB'])
  expect(tags(f.ext)).toEqual(['PPTH', 'PWV3', 'PCOB', 'PCOB', 'PCO2', 'PCO2', 'PQT2', 'PWV5', 'PWV4'])
  expect(tags(f.twoEx)).toEqual(['PPTH', 'PWV7', 'PWV6', 'PWVC'])
})
it('writes files Surco reads back as it reads rekordbox ones', () => {
  const f = buildAnlzFiles(spikeInput())
  expect(beatGrid(f.dat)).toEqual(spikeInput().beats.map((b) => expect.objectContaining(b)))
  expect(wavePreview(f.dat)).not.toBeNull()
  expect(colorWave(f.ext)).not.toBeNull()
  expect(f.dat.readUInt32BE(8)).toBe(f.dat.length)
})
```

- [ ] **Step 2: Tests de `createOwnAnalysis`** con `run` y `sure` inyectados y `root` en el temporal de la suite: guarda los tres ficheros cuando es seguro, no deja carpeta cuando no lo es, no deja carpeta cuando `run` devuelve `null`, y `discard` borra solo su carpeta (el test crea una vecina y comprueba que sigue).
- [ ] **Step 3: Verlos fallar.**
- [ ] **Step 4: Implementar.**
- [ ] **Step 5: Verlos pasar. Mutar** (incluir la carpeta aunque `sure` diga que no) y ver caer el test.
- [ ] **Step 6: Commit en dos** (montaje, después análisis y worker). `Assemble the three analysis files rekordbox reads` y `Analyse a track in the background and keep the result on disk`.

### Task 8: La operación `analysis` de la cola

**Files:**
- Modify: `apps/desktop/src/main/rekordboxQueueOps.ts`
- Create: `apps/desktop/src/main/rekordboxAnalysisWrite.ts`
- Modify: `apps/desktop/src/main/rekordboxPlaylistWrite.ts` (`planOp`, `writeOp`, `needsNode`, escritura de ficheros antes de `BEGIN`, limpieza en el fallo)
- Test: `apps/desktop/src/main/rekordboxAnalysisWrite.test.ts`

**Interfaces:**
- Produces:

```ts
export interface AnalysisOp {
  id: string
  kind: 'analysis'
  contentId: string
  path: string
  label: string
  size: number
  mtimeMs: number
  bpm: number
  key: { camelot: string; name: string } | null
  dir: string
}
// QueueOp pasa a incluir AnalysisOp. opRank(analysis) = 1.
export function planAnalysis(probe: Db, op: AnalysisOp, shareDir: string): { op: AnalysisOp; target: string } | { outcome: OpOutcome }
export async function writeAnalysisFiles(dir: string, target: string, written: string[]): Promise<void>
export async function removeAnalysisFiles(written: string[]): Promise<void>
export function applyAnalysisRow(db: Db, op: AnalysisOp, analysisPath: string, ctx: { now: Date }): void
export function isRekordbox7(db: Db): boolean
```

Reglas:
- `planAnalysis` descarta con `reason: 'stale'` si la fila no existe o está borrada, si `FolderPath` no es `op.path`, si el fichero en disco no tiene `op.size` y `op.mtimeMs`, si `AnalysisDataPath` no está vacío, si la carpeta destino existe, si faltan los ficheros de `op.dir` o si `isRekordbox7` es falso.
- La carpeta destino es `shareDir + /PIONEER/USBANLZ/{UUID[0:3]}/{UUID[3:]}`, con `UUID` de la fila, y debe quedar dentro de `shareDir` (`insideShare`).
- `isRekordbox7` lee `agentRegistry` y mira que `str_1` de la fila `LangPath` contenga `/rekordbox 7/`. Sin tabla o sin fila, falso.
- `writeAnalysisFiles` crea la carpeta y copia los tres ficheros con `flag: 'wx'`, antes de `BEGIN`, igual que `writeGridFiles`. `removeAnalysisFiles` borra esos ficheros y su carpeta si queda vacía.
- `applyAnalysisRow` pone `BPM = round(bpm × 100)`, `KeyID`, `AnalysisDataPath = <ruta relativa>/ANLZ0000.DAT`, `Analysed = 105`, `rb_local_usn` y `updated_at`, solo si `AnalysisDataPath` sigue vacío. Si no cambia ninguna fila lanza `EditRefused('stale')`.
- `KeyID`. Si alguna fila de `djmdKey` tiene un `ScaleName` de la forma `^\d{1,2}[AB]$`, se busca o crea con `key.camelot`. Si no, con `key.name`. Crear sigue el patrón de `applyRekordboxMeta` para artistas. Con `key` nulo, `KeyID` queda como está.
- Si la operación se descarta al aplicar o su savepoint se deshace, sus ficheros se borran y el resto del lote sigue.

- [ ] **Step 1: Tests** sobre una colección de fixture (`rekordboxPlaylistsFixture.ts`, ampliada con `agentRegistry` si no la tiene) y `applyRekordboxBatch`:
  - `writes the analysis of a track rekordbox has not analysed`: fila con BPM 12800, `Analysed` 105, ruta correcta, y los tres ficheros iguales a los de `op.dir`.
  - `leaves a track rekordbox analysed first as it was`: fila con `AnalysisDataPath` previo, resultado `stale`, ficheros previos intactos byte a byte.
  - `leaves an analysis folder that already exists untouched`.
  - `drops the analysis of a file that changed since`: tamaño o fecha distintos.
  - `drops the analysis of a track repointed to another file`.
  - `writes nothing into a rekordbox 6 collection`.
  - `leaves no folder behind when the files cannot be written` (destino de solo lectura en el temporal), y otra operación del mismo lote sí se aplica.
  - `removes its files when the batch rolls back` (fallo provocado con `onWrite`).
  - `points the key at the collection's own notation`, con una colección en Camelot y otra en nombres.
  - `never writes outside the share folder`: `UUID` con `../`.
- [ ] **Step 2: Verlos fallar.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Verlos pasar. Mutar** dos veces (quitar la guarda de `AnalysisDataPath` vacío; quitar la de carpeta existente) y ver caer cada test.
- [ ] **Step 5: Commit.** `Write Surco's analysis into rekordbox as a queued operation`.

### Task 9: Lanzar el análisis tras el alta, con el ajuste oculto

**Files:**
- Modify: `apps/desktop/src/shared/types.ts` (`Settings.rekordboxOwnAnalysis: boolean`)
- Modify: `apps/desktop/src/main/settings.ts` (valor por defecto `false`)
- Create: `apps/desktop/src/main/rekordboxOwnAnalysed.ts`
- Modify: `apps/desktop/src/main/rekordboxAwaiting.ts`, `apps/desktop/src/main/index.ts`
- Test: `apps/desktop/src/main/rekordboxOwnAnalysed.test.ts`, `apps/desktop/src/main/rekordboxAwaiting.test.ts`

**Interfaces:**
- Consumes: `createOwnAnalysis`, `AnalysisOp`, `QueueStore`, `settledAdditions`.
- Produces:

```ts
export interface OwnAnalysedList {
  add: (entry: { contentId: string; analysisPath: string }) => void
  has: (contentId: string) => boolean
  // Deja fuera las pistas que rekordbox reanalizó (otra ruta de análisis) o ya no lista.
  settle: (rows: { contentId: string; analysisPath: string }[]) => void
}
export function createOwnAnalysedList(store: QueueStore): OwnAnalysedList

export function analyseAdditions(deps: {
  enabled: () => boolean
  analyse: (path: string) => Promise<OwnAnalysis | null>
  enqueue: (op: AnalysisOp) => void
  newId?: () => string
}): (added: { path: string; id: string }[]) => Promise<void>
```

- Tras cada lote aplicado, `analyseAdditions` recibe las altas (`settledAdditions`). Con `enabled()` falso no hace nada. Las analiza de una en una y encola una `AnalysisOp` por cada resultado no nulo. No bloquea `noteSettled`.
- Cuando una `AnalysisOp` se aplica, su pista entra en `OwnAnalysedList` y sale de la lista de espera en ese momento (`awaiting.settle({ byIdOnly: true })`), y su carpeta de `userData` se descarta. Si se descarta sin aplicar, la carpeta también.
- `OwnAnalysedList.settle` se llama donde ya se asienta la lista de espera (al cerrar rekordbox y al arrancar).
- No se toca ningún componente de Ajustes. `rekordboxOwnAnalysis` no aparece en la interfaz.

- [ ] **Step 1: Tests.**
  - `analyses nothing while the setting is off`.
  - `queues the analysis of each track it added, one at a time` (dos altas; la segunda no empieza hasta acabar la primera).
  - `queues nothing for a track it is not sure of`.
  - `stops counting a track as awaiting the moment its analysis is written`.
  - `forgets a track rekordbox analysed again`, `forgets a track that left the collection`.
  - `starts empty from a list it cannot read`.
  - `keeps the setting off by default`.
- [ ] **Step 2: Verlos fallar.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Verlos pasar. Mutar** (ignorar `enabled`) y ver caer el primero.
- [ ] **Step 5: Commit en dos.** `Remember the tracks Surco analysed itself` y `Analyse a track once Surco has added it to rekordbox`.

### Task 10: El marcado automático cuantiza a golpes en las pistas de Surco

**Files:**
- Modify: `apps/desktop/src/main/autoMarkNew.ts`
- Test: `apps/desktop/src/main/autoMarkNew.test.ts`

**Interfaces:**
- Consumes: `OwnAnalysedList.has`.
- Produces: `AutoMarkDeps.ownAnalysed: (contentId: string) => boolean`. En `readingOf`, una pista analizada cuyo `contentId` está en la lista se lee como analizada (su rejilla y su onda vienen de los ficheros), pero con `quantize` a golpes, igual que la rama de rejilla propia, y `provisional: false`.

- [ ] **Step 1: Test** `snaps cues to beats on a track Surco analysed itself`, junto al test existente de cuantizar a compases, que debe seguir pasando sin tocarlo.
- [ ] **Step 2: Verlo fallar.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Verlo pasar. Mutar** (ignorar `ownAnalysed`) y verlo caer.
- [ ] **Step 5: Commit.** `Snap auto marked cues to beats on tracks Surco analysed`.

### Task 11: Escenario de punta a punta y puertas

**Files:**
- Test: `apps/desktop/src/main/ownAnalysisFlow.test.ts`

- [ ] **Step 1: Test de flujo** con `sure` inyectado a `true`, colección de fixture y `spikeAudio` escrito como WAV en el temporal: alta aplicada, análisis calculado, operación aplicada, fila analizada, la pista fuera de la lista de espera y dentro de `OwnAnalysedList`, y los ficheros leídos por `beatGrid` con el primer golpe a 100 ms ± 3 y `beat` 1.
- [ ] **Step 2: Segundo test** con el `gridIsSure` real: mismo flujo, y la pista sigue sin analizar y en la lista de espera.
- [ ] **Step 3: Verlos pasar** tras ver el primero fallar con la guarda de `enabled` invertida.
- [ ] **Step 4: Puertas**, de una en una y con `lockf /tmp/surco-heavy.lock`: lint de escritorio (`npm run lint -w apps/desktop`), los tres `tsc`, y la suite entera desde `apps/desktop` mirando el código de salida. Antes de la primera suite de este worktree, leer `apps/desktop/src/testTmpRoot.ts` y confirmar que solo borra bajo `tmpdir()/surco-tests`, y ejecutar `node -e "require('electron')"` desde `apps/desktop`.
- [ ] **Step 5: Commit.** `Cover the own analysis flow from the added track to the analysed row`.

## Fuera de este plan

- La segunda pasada de medición, los umbrales de `gridIsSure` y la fila de Ajustes con sus textos. Plan aparte, cuando haya NAS.
- La prueba final en la colección real de Vicent (tres altas con análisis de Surco, sin PSSI, y un USB). La hace quien dirige el plan con Vicent, con respaldo.
