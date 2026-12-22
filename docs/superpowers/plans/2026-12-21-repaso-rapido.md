# Repaso rápido de las pistas apartadas · plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un modo de repaso a pantalla completa sobre el editor de cues. Recorre las pistas que el lote apartó, con la propuesta ya dibujada. A acepta y guarda, D la deja. Tras decidir avanza sola a los 600 ms, y ⌘Z deshace.

**Architecture:**
- **Persistencia.** El lote guarda en la entrada `aside` de `grid-reviews.json` la rejilla que pondría Cuadrar, ya juzgada, en un campo opcional `proposed`. Solo para `split` y `editor`.
- **Estado.** La cola y la máquina de estados son puras, en `lib/reviewRun.ts`, con un almacén de módulo como `gridBatchRun`. App mueve la selección por la cola y abre el editor maximizado.
- **Editor.** `CuesSection` juzga la propuesta al llegar con su propio `judgeOnScreen`. Dibuja la propuesta sin tocar el borrador. Aceptar la coloca y guarda por el mismo camino que el autoguardado de Cuadrar, extraído a `saveFitted`. La cabecera y la barra son componentes nuevos, en `components/ReviewRun.tsx`.

**Tech Stack:** Electron, React 19, TypeScript, TanStack Query, Tailwind v4, i18next, Vitest con Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-21-repaso-rapido/design.md`. Boceto aprobado: `docs/superpowers/specs/2026-12-21-repaso-rapido/boceto.html`, pestañas 1 a 4, V1, avance solo. Decisiones del dueño: `.superpowers/sdd/repaso-rapido/progress.md`.

Rutas: `D` = `/Users/vicent/code/surco/.claude/worktrees/repaso-rapido/apps/desktop`. En las tareas, `R` = `D/src/renderer/src`.

## Global Constraints

- **`L`** = `lockf -t 3600 /tmp/surco-heavy.lock caffeinate -dims`. Las suites enteras, el build, la app de prueba y las medidas van debajo, de una en una.
- **Tests:**
  - Desde `D`, con `npx vitest run <rutas>`. Nunca desde la raíz ni filtrando por ruta desde la raíz.
  - TDD con el rojo visto. El motivo del rojo se apunta en el informe de la tarea.
- **Tipos:** los tres, `npx tsc --noEmit -p tsconfig.web.json`, `-p tsconfig.node.json` y `-p tsconfig.scenarios.json`.
- **Lint:** `npx biome check <ficheros tocados>`, sin avisos.
- **Commits:**
  - Un asunto, solo título en inglés, sin cuerpo.
  - `git add <rutas exactas>`, nunca `-a`. Nada del scratchpad.
- **Comentarios:** solo de porqué (norma de Surco).
- **Tests:**
  - Ninguno escribe bajo el home.
  - Ningún título real de pista: etiquetas como `Track 1`.
  - Controles nuevos con `data-testid`.
- **Auto nunca empeora:**
  - Aceptar solo guarda tras un veredicto `adjusted` de `judgeAuto` (`R/lib/gridAdjust.ts`), pedido con `judgeOnScreen` de `CuesSection`: la misma función y los mismos parámetros que el botón Cuadrar.
  - Ningún otro camino guarda una rejilla.
  - Motivos con propuesta: `split`, `editor`, `unsaved`. El resto no tiene propuesta (tabla del diseño).
- **Sin reanalizar y sin subir namespaces de caché.**
  - `proposed` es opcional, y `grid-reviews.json` sigue en `version: 1`.
  - Un fichero viejo se lee igual. Un `proposed` mal formado se ignora sin invalidar la entrada.
- **Instantáneo:**
  - Al llegar a la pista `i` se precargan en reposo (`requestIdleCallback`, con `setTimeout(…, 0)` de reserva) las consultas de la `i+1`: `trackCuesQuery`, `queuedCuesQuery`, `cueWaveDetailQuery`, `cueWaveFineQuery`, `gridFitQuery` y `gridAuditQuery` sobre los golpes del programa.
  - Nada de más de 100 ms en el hilo del renderer.
- **Guardado:**
  - Aceptar usa `saveDraft(…, false)`, `saveTaken` y `keepRefused` de `CuesSection`, con la cola de rekordbox y la barrera de otro audio intactas.
  - Solo con la pista sola (`aloneNow`): sin borrador del DJ, sin cola, sin propuestas de cues.
- **Nada suena fuera de pantalla.** Cambiar de pista desmonta el editor como hoy, y salir es cerrar el maximizado.
- **La lista Para revisar no gana avance automático.** `ADVANCE_MS = 600` vale solo en el repaso.
- **UI:**
  - Plano, como djay. Una sola caja (Aceptar).
  - Nada cambia de tamaño entre estados: los huecos se reservan con `invisible`, no se quitan del árbol.
  - Estados por icono y color con `aria-label`.
- **Textos:**
  - En los 8 idiomas (es, en, ca, de, fr, it, pt-BR, ja), con tuteo, sin guion largo y sin dos puntos explicativos.
  - Claves reutilizadas: `editor.cues.auto.acceptOne` (Aceptar), `editor.cues.gridBatch.undo` (Deshacer), `editor.cues.gridBatch.progress` (`{{done}} de {{total}}`), `commands.prev` y `commands.next`, `editor.cues.gridBatch.notBack_one`, `common.close`.
- **Teclas:** A, D, ←, →, ⌘Z y Esc según la tabla del diseño. Nada se dispara con un campo enfocado (`ownsKeystroke`).
- **Motor privado:** nada de él se describe en el repo público.
- **Datos reales:** solo una copia de `master.db` fuera del home (scratchpad), con `rekordboxDbPath` de un perfil temporal. Nunca `~/Library/Pioneer`, y la app de prueba nunca se activa.

## Review Focus

1. **El editor se remonta a mitad de Aceptar.**
   - Un guardado por la cola de rekordbox monta el editor de nuevo («a save Auto made by itself passes through the program's queue, which mounts the editor anew»). La decisión no puede vivir en el estado del componente.
   - Test en **T6**: el `send` simulado remonta el editor antes de resolver, y al final el almacén tiene `decided['101'] === 'accepted'` con su `before`.
2. **Llega otra pista mientras se juzga.**
   - Al pasar con → mientras `judgeOnScreen` aún mide, el veredicto de la anterior no puede pintar propuesta ni habilitar Aceptar en la nueva.
   - Test en **T6**: el `gridAudit` de la 101 se resuelve tras pasar a la 102, y en la 102 no aparece `review-run-accept` habilitado ni la rejilla de antes dibujada.
3. **La propuesta guardada no es de la rejilla de hoy.**
   - El DJ volvió a analizar o editó en rekordbox después del lote (huella distinta), o hay un borrador. Dibujarla sería mentir.
   - Test en **T6**: con `on` ≠ `read.gridFingerprint` se calcula con `squareAt` y se juzga esa, no la guardada.
4. **Teclas que se escapan del repaso.**
   - Una ↓ o una `j` pasa a la lista y deja el editor en una pista fuera de la cola. Una A escrita en el campo de BPM acepta.
   - Tests en **T3** (`runKeyOf` con `typing: true` da `null` para `a`, y `ArrowDown` da `swallow`) y en **T7** (A con el foco en `cues-grid-bpm-input` no llama a `send`).
5. **Deshacer cuando el programa ya no tiene lo guardado.**
   - El DJ tocó la pista en rekordbox entre Aceptar y ⌘Z. `putGridsBack` la salta, y el repaso no puede dar la decisión por deshecha ni restaurar la entrada.
   - Test en **T4**: con `putGridsBack` → `{ back: [], skipped: ['101'] }`, `undoDecision` devuelve `'skipped'` y no llama a `gridReviews.add`.

## Decisiones del plan (mías, para marcar)

- **`locked` sin propuesta.**
  - El editor la cuadraría, pero en un repaso de tecla rápida la A escribiría sobre el candado del DJ. Solo Dejar.
- **`unsaved` con propuesta calculada al llegar**, no guardada. El lote no tenía a mano el ajuste de Cuadrar.
- **Propuesta guardada = el ajuste de Cuadrar en 0 ms** (`squareAt`, `watched: true`, `bars` = rejilla del programa), juzgado por el lote con `judgeAuto`. Se guarda solo si da `adjusted`.
  - Así el lote deja en `grid-audit-v1` las lecturas que el editor pedirá al llegar.
  - Coste extra en el lote: una o dos lecturas por pista `split` o `editor`.
- **Entradas viejas sin `proposed`.** Las de `split`, `editor` y `unsaved` se calculan al llegar, con «Midiendo» y sin cambiar tamaños. Las demás caen en «sin propuesta» sin medir nada.
  - No hay datos de coste en el repo. T9 los mide.
- **La propuesta se dibuja sin tocar el borrador** (sale de `verdict.draft`).
  - Nada queda «sin guardar» si sales sin decidir.
  - El campo de BPM sigue diciendo el del programa hasta Aceptar, como en el boceto.
- **Aceptar exige `aloneNow`.**
  - Con trabajo propio del DJ en la pista, Aceptar sale deshabilitado y la marca de «sin guardar» de hoy lo explica.
  - No exige `beforeMs !== null` ni prohíbe los tramos. Eso es para lo que Surco guarda sin preguntar, y aquí pregunta el DJ con la A.
- **Auto marcar al abrir no se lanza en el repaso.** Sus propuestas quitarían `aloneNow` a todas las pistas.
- **Cuadrar en el repaso hace lo mismo que Aceptar**, para que ninguna rejilla se guarde fuera de la historia del repaso. Está deshabilitado cuando lo está Aceptar.
- **Una pista ya decidida**, revisitada con ←, deja Dejar y Aceptar deshabilitados. Para cambiarla, ⌘Z.
- **⌘Z** deshace el borrador si tiene pasos. Si no, deshace la última decisión del repaso.
- **Barra**:
  - Bare ←/→ cambian de pista. Buscar queda en ⇧←/→ y en el clic en la onda.
  - ↑, ↓, j, k, Inicio, Fin, AvPág y RePág se tragan.
  - ⌘S guarda y se queda.
- **La cabecera del repaso sustituye a la del editor maximizado.** Lleva a la derecha el grupo `actions` de hoy (sin guardar, deshacer, descartar y guardar), para que una edición a mano se pueda guardar.
- **La línea del bloque.** Si hay apartadas, la palabra pasa de «Verlas» a «Repasar» y abre el repaso. Sin apartadas, sigue «Verlas» y lleva a la lista.
- **Salir** devuelve la selección y la lista que había al entrar.
- **Orden de la cola:** el de la lista donde estás. Desde el bloque, el de la selección; desde Para revisar, el de sus filas.
- **Textos en inglés:** «Keep» para Dejar, «Review» para Repasar, «Aligned» y «Untouched» en el hueco, siguiendo `adjustedRow` y `asideRow` de en.

## Aserciones existentes de main que cambian

| Fichero · test | Cambio | Qué deja de hacer la app |
|---|---|---|
| `R/components/GridBatchBlock.test.tsx` · «takes the DJ to To review from what the batch saved or set aside» | `'Las 2 están en Para revisarVerlas'` pasa a `'Las 2 están en Para revisarRepasar'`. `onShowReview` se espera 2 veces, no 3, y la tercera pulsación arranca el repaso con `['202']` | La línea del pie ya no lleva a la lista Para revisar cuando hay apartadas: abre el repaso |
| `R/components/GridBatchBlock.test.tsx` · «speaks of the one track when a single one is in To review» | `'Está en Para revisarVerla'` pasa a `'Está en Para revisarRepasar'` | Lo mismo con una sola pista |
| `R/lib/cueGridBatch.test.ts` y `R/lib/cueGridBatch.gridEngine.test.ts` · los que cuentan llamadas a `window.api.cues.gridAudit` en pistas que acaban en `split` o `editor` | Las cuentas suben en una o dos. **El implementador las lista en el rojo de T2 antes de tocarlas** | El lote lee una o dos veces más esas pistas, para juzgar la propuesta |
| Ninguna en `gridAdjust.test.ts` | `propose` es opcional y sin él `adjustGrid` no cambia: el `toEqual({ kind: 'review', reason: { kind: 'split' } })` de la línea 929 sigue igual | Nada |

---

### Task 1: La propuesta en el modelo y en el fichero

**Files:**
- Modify: `D/src/shared/gridReview.ts:91-114` (tipo de la entrada) y su sección de validación
- Test: `D/src/shared/gridReview.test.ts` y `D/src/main/gridReviewStore.test.ts`

**Interfaces:**
- Consumes: `EditableGrid` (`shared/gridEdit`).
- Produces:
```ts
export interface GridProposal { grid: EditableGrid; heardBpm: number; on: string }
// GridReviewEntry['state'] aside pasa a: { kind: 'aside'; reason: GridAside; proposed?: GridProposal }
export const mayPropose = (reason: GridAside): boolean          // split | editor | unsaved
export function proposalOf(entry: GridReviewEntry): GridProposal | null  // valida; mal formado → null
```

- [ ] **Step 1: Write the failing tests**
```ts
// gridReview.test.ts
it('reads a proposal kept on a set-aside entry', () => {
  const e = aside({ kind: 'split' }, { grid: { bpm: 128, anchorMs: 12 }, heardBpm: 128, on: 'fp1' })
  expect(proposalOf(e)).toEqual({ grid: { bpm: 128, anchorMs: 12 }, heardBpm: 128, on: 'fp1' })
})
it('keeps an entry whose proposal is malformed, and reads no proposal from it', () => {
  const e = { ...aside({ kind: 'editor', beforeMs: 40 }), state: { kind: 'aside', reason: { kind: 'editor', beforeMs: 40 }, proposed: { grid: { bpm: 'x' } } } }
  expect(isGridReviewEntry(e)).toBe(true)
  expect(proposalOf(e as GridReviewEntry)).toBeNull()
})
it('proposes only for a split, a grid for the editor and a save the program did not take', () => {
  expect(['split', 'editor', 'unsaved'].every((k) => mayPropose(reasonOf(k)))).toBe(true)
  expect(['tempo', 'cueJump', 'noBetter', 'locked', 'otherAudio', 'shiftedAudio', 'gate'].some((k) => mayPropose(reasonOf(k)))).toBe(false)
})
// gridReviewStore.test.ts (fichero en un tmpdir, como el resto del test)
it('keeps the proposal of an entry through add and list, at version 1', () => {
  store.add([withProposal]); expect(store.list().entries[0]).toEqual(withProposal)
  expect(JSON.parse(readFileSync(file, 'utf8')).version).toBe(1)
})
it('reads a file written before proposals as it did', () => { /* fichero de main sin proposed */ expect(store.list().entries).toEqual(old.entries) })
```
- [ ] **Step 2:** `npx vitest run src/shared/gridReview.test.ts src/main/gridReviewStore.test.ts`. Esperado: FAIL, `proposalOf is not a function`.
- [ ] **Step 3:** Implementar los tres en `shared/gridReview.ts`. `isGridReviewEntry` no cambia: `proposalOf` valida al leer, con `isGrid` más `isNumber(heardBpm)` e `isName(on)`.
- [ ] **Step 4:** La misma orden. Esperado: PASS. Después tipos y `biome`.
- [ ] **Step 5: Commit**
```bash
git add src/shared/gridReview.ts src/shared/gridReview.test.ts src/main/gridReviewStore.test.ts
git commit -m "Keep on a set-aside grid the proposal Cuadrar would lay"
```

### Task 2: El lote guarda la propuesta que el editor aceptaría

**Files:**
- Modify:
  - `R/lib/gridAdjust.ts`: `adjustGrid` (`:62-117`), el tipo `Fitted` (`:15-19`) y la función nueva `editorFitOf`.
  - `R/lib/cueSession.ts:44-53`: la rama `review` de `GridAdjust` gana `proposed?`.
  - `R/lib/cueGridBatch.ts`: `adjustOne` (`:94-120`, pasa `propose`) y `asideOf` / `keepGridAsides` (`:208-239`).
  - `R/components/CuesSection.tsx:2633-2634`: `squareAt` pasa a llamar a `editorFitOf`, sin cambiar lo que hace.
- Test: `R/lib/gridAdjust.test.ts` y `R/lib/cueGridBatch.test.ts`.

**Interfaces:**
- Consumes: `GridProposal` (T1).
- Produces:
```ts
export function editorFitOf(grid: EditableGrid, fit: GridFit, atMs: number, programBeats: number[],
  rekordboxGrid: boolean, programGrid: EditableGrid | null, engine?: GridEngine): EditableGrid
// = autoFitGrid(grid, fit, atMs, programBeats, rekordboxGrid, programGrid, { watched: true, engine })
// adjustGrid input: propose?: { bars: EditableGrid | null; on: string }
// GridAdjustResult review: { kind: 'review'; reason: GridReview; proposed?: GridProposal }
```

- [ ] **Step 1: Write the failing tests** (en `gridAdjust.test.ts`, con los montajes que ya usan los tests de `split` (`:929`) y `editor` (`:1064`))
```ts
it('keeps for a split the grid Cuadrar would lay, judged as Cuadrar judges it', async () => {
  const r = await adjustGrid({ ...splitCase, propose: { bars: null, on: 'fp1' } })
  expect(r).toMatchObject({ kind: 'review', reason: { kind: 'split' },
    proposed: { heardBpm: splitCase.fit.bpm, on: 'fp1' } })
  expect((r as { proposed: GridProposal }).proposed.grid).toEqual(
    editorFitOf(splitCase.draft.grid, splitCase.fit, 0, splitCase.kicks, true, null))
})
it('keeps no proposal for a grid left to the editor that Cuadrar would not adjust either', async () => {
  const r = await adjustGrid({ ...editorCaseNoBetterOnOwnLines, propose: { bars: null, on: 'fp1' } })
  expect(r).toEqual({ kind: 'review', reason: { kind: 'editor', beforeMs: expect.any(Number) } })
})
it('reads nothing more and keeps no proposal without propose, as before', async () => {
  const calls = checkOf.mock.calls.length
  expect(await adjustGrid(splitCase)).toEqual({ kind: 'review', reason: { kind: 'split' } })
  expect(checkOf.mock.calls.length - calls).toBe(splitCaseReadsToday)
})
it('keeps no proposal for a cue that would move or another tempo', async () => {
  expect(await adjustGrid({ ...cueJumpCase, propose: P })).not.toHaveProperty('proposed')
  expect(await adjustGrid({ ...tempoCase, propose: P })).not.toHaveProperty('proposed')
})
// cueGridBatch.test.ts
it('writes the proposal into the set-aside entry of a split, and none into a locked one', async () => {
  await runBatch(['201', '202'])  // 201 split, 202 locked
  expect(entryOf('201').state).toMatchObject({ kind: 'aside', reason: { kind: 'split' }, proposed: { on: FP_201 } })
  expect(entryOf('202').state).not.toHaveProperty('proposed')
})
```
- [ ] **Step 2:** `npx vitest run src/renderer/src/lib/gridAdjust.test.ts src/renderer/src/lib/cueGridBatch.test.ts src/renderer/src/lib/cueGridBatch.gridEngine.test.ts`.
  - Esperado: FAIL en los nuevos.
  - **Apunta en el informe qué tests existentes cuentan lecturas y cambiarán** (tabla de aserciones).
- [ ] **Step 3: Implementar.**
  - **En `adjustGrid`.** Solo con `propose`, y solo cuando sale `split` o `editor` con `heard` no nulo, calcula `editorFitOf(draft.grid, heard, 0, kicks, zones, propose.bars, engine)`.
    - Juzga ese ajuste con `judgeAuto` (mismos `ctx`, `was`, `stored`, `durationMs`, `toleranceMs`, `wholeMs` y `checkOf`; `fitted` devuelve ese ajuste con `heardBpm: heard.bpm`).
    - Solo con `adjusted` añade `proposed: { grid, heardBpm: heard.bpm, on: propose.on }`.
  - **En `adjustOne`.** Pasa `propose: { bars: programGrid, on: read.gridFingerprint }`. La rama `locked` no lleva propuesta.
  - **En `keepGridAsides`.** Copia `adjust.proposed` a `state.proposed` si lo hay.
- [ ] **Step 4:** La misma orden más `npx vitest run src/renderer/src/components/CuesSection.autoGrid.test.tsx src/renderer/src/components/CuesSection.gridFit.test.tsx`. Esperado: PASS; `squareAt` no cambia nada.
- [ ] **Step 5: Commit**
```bash
git add src/renderer/src/lib/gridAdjust.ts src/renderer/src/lib/gridAdjust.test.ts src/renderer/src/lib/cueSession.ts src/renderer/src/lib/cueGridBatch.ts src/renderer/src/lib/cueGridBatch.test.ts src/renderer/src/components/CuesSection.tsx
git commit -m "Keep the judged Cuadrar fit of a track the batch leaves to the DJ"
```
  - Más los tests de cuentas que hayan cambiado, con su ruta exacta.

### Task 3: La cola y la máquina del repaso, puras

**Files:**
- Create: `R/lib/reviewRun.ts` y `R/lib/reviewRun.test.ts`.

**Interfaces:**
- Consumes: `GridReviewEntry`, `GridProposal`, `proposalOf` y `mayPropose` (T1). `GridBefore` (`lib/cueSession`).
- Produces:
```ts
export const ADVANCE_MS = 600
export interface ReviewItem { contentId: string; label: string; path: string; entry: GridReviewEntry }
export type ReviewDecision = 'accepted' | 'left'
export interface ReviewStep { contentId: string; kind: ReviewDecision; before?: GridBefore }
export interface ReviewRun {
  id: number; queue: ReviewItem[]; at: number   // at === queue.length: final
  decided: Record<string, ReviewDecision>; history: ReviewStep[]; advancing: boolean
}
export type RunEvent =
  | { type: 'decided'; step: ReviewStep } | { type: 'advance' }
  | { type: 'step'; dir: 1 | -1 } | { type: 'undone'; contentId: string }
export function reviewQueueOf(entries: readonly GridReviewEntry[], order: readonly string[]): ReviewItem[]
export function stepRun(run: ReviewRun, e: RunEvent): ReviewRun
export function runSummary(run: ReviewRun): { reviewed: number; accepted: number; left: number; notReviewed: number }
export type RunKey = 'accept' | 'leave' | 'next' | 'prev' | 'undo' | 'advance' | 'swallow' | null
export function runKeyOf(e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean },
  at: { typing: boolean; draftSteps: number; advancing: boolean }): RunKey
export function proposalToJudge(item: ReviewItem, at: { gridFingerprint: string; onProgramGrid: boolean }):
  GridProposal | 'compute' | null
export function openDuringRun(selected: ReadonlySet<string>, run: ReviewRun | null): ReadonlySet<string>
// almacén de módulo
export function startReviewRun(queue: ReviewItem[]): void
export function dispatchRun(e: RunEvent): void
export function endReviewRun(): void
export function useReviewRun(): ReviewRun | null
export function reviewRunNow(): ReviewRun | null
```

- [ ] **Step 1: Write the failing tests**
```ts
it('queues only the tracks set aside, in the order of the list', () => {
  const q = reviewQueueOf([aside('3'), adjusted('1'), aside('2')], ['1', '2', '3'])
  expect(q.map((i) => i.contentId)).toEqual(['2', '3'])
})
it('moves on by itself only after a decision, and a key cuts the wait', () => {
  let r = run(['1', '2'])
  r = stepRun(r, { type: 'decided', step: { contentId: '1', kind: 'left' } })
  expect(r).toMatchObject({ at: 0, advancing: true, decided: { '1': 'left' } })
  expect(stepRun(r, { type: 'advance' })).toMatchObject({ at: 1, advancing: false })
})
it('goes back to the track a decision is undone on, and forgets it', () => {
  let r = decide(decide(run(['1', '2', '3']), '1', 'accepted'), '2', 'left')  // at 2
  r = stepRun(r, { type: 'undone', contentId: '2' })
  expect(r).toMatchObject({ at: 1, decided: { '1': 'accepted' }, advancing: false })
  expect(r.history.map((s) => s.contentId)).toEqual(['1'])
})
it('ends past the last track and comes back to it with ←', () => {
  const end = stepRun(run(['1']), { type: 'step', dir: 1 })
  expect(end.at).toBe(1)
  expect(stepRun(end, { type: 'step', dir: -1 }).at).toBe(0)
  expect(stepRun(run(['1']), { type: 'step', dir: -1 }).at).toBe(0)
})
it('counts reviewed, squared, untouched and not reviewed', () => {
  expect(runSummary(decide(decide(run(['1', '2', '3']), '1', 'accepted'), '2', 'left')))
    .toEqual({ reviewed: 2, accepted: 1, left: 1, notReviewed: 1 })
})
it('takes A and D but never while typing, and swallows the list keys', () => {
  const at = { typing: false, draftSteps: 0, advancing: false }
  expect(runKeyOf(k('a'), at)).toBe('accept'); expect(runKeyOf(k('D'), at)).toBe('leave')
  expect(runKeyOf(k('a'), { ...at, typing: true })).toBeNull()
  for (const key of ['ArrowUp', 'ArrowDown', 'j', 'k', 'Home', 'End', 'PageUp', 'PageDown'])
    expect(runKeyOf(k(key), at)).toBe('swallow')
  expect(runKeyOf(k('ArrowRight'), at)).toBe('next'); expect(runKeyOf(k('ArrowRight', { shiftKey: true }), at)).toBeNull()
  expect(runKeyOf(k('ArrowLeft', { altKey: true }), at)).toBeNull()
})
it('undoes the editor first while the draft has steps, then the last decision', () => {
  expect(runKeyOf(k('z', { metaKey: true }), { typing: false, draftSteps: 1, advancing: false })).toBeNull()
  expect(runKeyOf(k('z', { metaKey: true }), { typing: false, draftSteps: 0, advancing: false })).toBe('undo')
})
it('moves on at once on any key while advancing, but ⌘Z and Esc keep their own', () => {
  const at = { typing: false, draftSteps: 0, advancing: true }
  expect(runKeyOf(k('x'), at)).toBe('advance'); expect(runKeyOf(k('a'), at)).toBe('advance')
  expect(runKeyOf(k('z', { metaKey: true }), at)).toBe('undo'); expect(runKeyOf(k('Escape'), at)).toBeNull()
})
it('judges the kept proposal only on the grid it was fitted on, with no draft', () => {
  const item = itemWith({ kind: 'split' }, { grid: G, heardBpm: 128, on: 'fp1' })
  expect(proposalToJudge(item, { gridFingerprint: 'fp1', onProgramGrid: true })).toEqual({ grid: G, heardBpm: 128, on: 'fp1' })
  expect(proposalToJudge(item, { gridFingerprint: 'fp2', onProgramGrid: true })).toBe('compute')
  expect(proposalToJudge(item, { gridFingerprint: 'fp1', onProgramGrid: false })).toBe('compute')
  expect(proposalToJudge(itemWith({ kind: 'cueJump', ms: 40 }), { gridFingerprint: 'fp1', onProgramGrid: true })).toBeNull()
  expect(proposalToJudge(itemWith({ kind: 'unsaved' }), { gridFingerprint: 'fp1', onProgramGrid: true })).toBe('compute')
})
it('keeps every row of the queue open in To review while the run lasts', () => {
  expect([...openDuringRun(new Set(['/a']), run(['1', '2'], { paths: ['/b', '/c'] }))].sort()).toEqual(['/a', '/b', '/c'])
  expect(openDuringRun(new Set(['/a']), null)).toEqual(new Set(['/a']))
})
```
- [ ] **Step 2:** `npx vitest run src/renderer/src/lib/reviewRun.test.ts`. Esperado: FAIL, no se encuentra el módulo.
- [ ] **Step 3: Implementar.**
  - El almacén va con `useSyncExternalStore`, como `autoSavedGrid.ts`. `startReviewRun` incrementa `id`. `onCueSessionReset` termina el repaso, porque los ids nombran otra colección.
  - `stepRun('decided')` sobre una pista ya decidida no hace nada.
  - `runKeyOf`:
    - ⌘Z o Ctrl+Z sin ⇧ → `'undo'` si `draftSteps === 0`.
    - Con ⌥ o con ⇧ en flechas → `null`.
    - Esc → `null` (lo cierra el maximizado).
- [ ] **Step 4:** La misma orden. Esperado: PASS. Después `biome`.
- [ ] **Step 5: Commit**
```bash
git add src/renderer/src/lib/reviewRun.ts src/renderer/src/lib/reviewRun.test.ts
git commit -m "Add the queue and steps of a quick review of the tracks set aside"
```

### Task 4: Deshacer una decisión

**Files:**
- Create: `R/lib/reviewRunActions.ts` y `R/lib/reviewRunActions.test.ts`.

**Interfaces:**
- Consumes: `ReviewStep` y `ReviewItem` (T3), `putGridsBack` (`lib/putGridsBack`), `restoreGridReview` (`lib/gridReviewActions`), `TwinSettings`.
- Produces:
```ts
export async function undoDecision(client: QueryClient, settings: TwinSettings,
  savable: (contentId: string) => boolean, step: ReviewStep, entry: GridReviewEntry
): Promise<'undone' | 'skipped' | 'failed'>
```

- [ ] **Step 1: Write the failing tests** (`window.api.gridReviews` y `putGridsBack` simulados)
```ts
it('puts back the grid an Accept saved and sets the track aside again, proposal and all', async () => {
  putBack.mockResolvedValue({ back: ['101'], skipped: [], failed: false })
  expect(await undoDecision(client, S, ok, { contentId: '101', kind: 'accepted', before: B }, ENTRY)).toBe('undone')
  expect(putBack).toHaveBeenCalledWith(client, S, ok, [B])
  expect(window.api.gridReviews.add).toHaveBeenCalledWith([ENTRY])
})
it('sets a track left as it was aside again, which takes its acceptance back', async () => {
  expect(await undoDecision(client, S, ok, { contentId: '101', kind: 'left' }, ENTRY)).toBe('undone')
  expect(putBack).not.toHaveBeenCalled(); expect(window.api.gridReviews.add).toHaveBeenCalledWith([ENTRY])
})
it('keeps the decision when the program no longer holds what was saved', async () => {
  putBack.mockResolvedValue({ back: [], skipped: ['101'], failed: false })
  expect(await undoDecision(client, S, ok, { contentId: '101', kind: 'accepted', before: B }, ENTRY)).toBe('skipped')
  expect(window.api.gridReviews.add).not.toHaveBeenCalled()
})
it('tells a failed put back as failed', async () => {
  putBack.mockResolvedValue({ back: [], skipped: [], failed: true })
  expect(await undoDecision(client, S, ok, acceptedStep, ENTRY)).toBe('failed')
})
```
- [ ] **Step 2:** `npx vitest run src/renderer/src/lib/reviewRunActions.test.ts`. Esperado: FAIL.
- [ ] **Step 3:** Implementar. Envuelve `putGridsBack` en `surcoSavesGrid(contentId)` como hace `undoAutoSavedGrid`, para que nada retire la entrada a medias.
- [ ] **Step 4:** La misma orden. Esperado: PASS.
- [ ] **Step 5: Commit**
```bash
git add src/renderer/src/lib/reviewRunActions.ts src/renderer/src/lib/reviewRunActions.test.ts
git commit -m "Undo a review decision by putting the grid and its entry back"
```

### Task 5: Entrar y salir del repaso

**Files:**
- Modify:
  - `R/components/GridBatchBlock.tsx:484-505`: la línea del pie.
  - `R/App.tsx`, en tres puntos:
    - `:4731-4735`: `toReviewNode` y `showGridReview`, junto a los que va `startRunHere`.
    - `listAction` del `TrackListHeader` (`:7745`).
    - Un efecto nuevo junto a los de `revealing` (`:7175-7238`).
  - `R/hooks/useSourceBrowser.ts:293-302`: `keepOpenRows` con `openDuringRun`.
  - `R/lib/reviewRun.ts`: `runSelectStep`.
- Create: `R/components/ReviewRun.tsx`, con `ReviewRunStart` solamente.
- Test: `R/components/GridBatchBlock.test.tsx`, `R/lib/reviewRun.test.ts` y `R/components/ReviewRun.test.tsx`.

**Interfaces:**
- Consumes: `reviewQueueOf`, `startReviewRun`, `useReviewRun`, `endReviewRun` y `openDuringRun` (T3).
- Produces:
```ts
export function runSelectStep(contentId: string, view: { contentOf: ReadonlyMap<string, string> | undefined;
  visible: readonly string[] }): { do: 'select'; id: string } | { do: 'show' } | { do: 'give-up' }
// ReviewRun.tsx
export function ReviewRunStart({ onStart }: { onStart: () => void }): React.JSX.Element  // data-testid="review-run-start"
```

- [ ] **Step 1: Write the failing tests**
```ts
// GridBatchBlock.test.tsx: cambian los dos de la tabla, y entra este
it('starts a review of the tracks it set aside from its line, in the order of the selection', async () => {
  setup({ toReview: true, entries: [adjustedEntry('201'), asideEntry('203'), asideEntry('202')] })
  fireEvent.click(await screen.findByTestId('grid-batch-in-review'))
  expect(reviewRunNow()?.queue.map((i) => i.contentId)).toEqual(['202', '203'])
})
it('still shows To review from its line when nothing was set aside', async () => {
  const { onShowReview } = setup({ toReview: true, entries: [adjustedEntry('201')] })
  expect(await screen.findByTestId('grid-batch-in-review')).toHaveTextContent('Está en Para revisarVerla')
  fireEvent.click(screen.getByTestId('grid-batch-in-review')); expect(onShowReview).toHaveBeenCalled()
})
// reviewRun.test.ts
it('selects the row of the track, shows a hidden one first, and gives up on one not listed', () => {
  const contentOf = new Map([['t1', '101'], ['t2', '102']])
  expect(runSelectStep('102', { contentOf, visible: ['t1', 't2'] })).toEqual({ do: 'select', id: 't2' })
  expect(runSelectStep('102', { contentOf, visible: ['t1'] })).toEqual({ do: 'show' })
  expect(runSelectStep('109', { contentOf, visible: ['t1', 't2'] })).toEqual({ do: 'give-up' })
})
// ReviewRun.test.tsx
it('offers one Review word, with its icon and no box', () => {
  render(<ReviewRunStart onStart={start} />)
  const b = screen.getByTestId('review-run-start'); expect(b).toHaveTextContent('Repasar')
  fireEvent.click(b); expect(start).toHaveBeenCalledTimes(1)
})
```
- [ ] **Step 2:** `npx vitest run src/renderer/src/components/GridBatchBlock.test.tsx src/renderer/src/lib/reviewRun.test.ts src/renderer/src/components/ReviewRun.test.tsx`. Esperado: FAIL, incluidos los dos tests cambiados.
- [ ] **Step 3: Implementar.**
  - **Pie del bloque.** Con `inRow('aside') > 0`, la palabra es `editor.cues.reviewRun.start` y la pulsación hace `startReviewRun(reviewQueueOf(reviews.entries, ids))`. Sin apartadas, todo queda como hoy.
  - **`ReviewRunStart`.** Va en `listAction` cuando `inToReview && !inPlayer` y la cola de las filas de Para revisar no está vacía (`?? ` lo de Matching). La cola se arma con las filas en su orden (`playlistScope.contentOf`).
  - **Efecto de App** sobre `useReviewRun()`:
    - **Con un `id` nuevo:** guarda `{ selection, filter, search }`, lleva a la primera pista con `runSelectStep` (`show` → quitar filtro y búsqueda, como `showRevealed`) y abre `setMaximized('cues')`.
    - **Con `at` cambiado:** lleva a `queue[at]`. En el final no mueve nada.
    - **Con `maximized === null`** o la pista seleccionada fuera de la cola: `endReviewRun()` y restaura lo guardado.
  - **`useSourceBrowser`.** Pasa `openDuringRun(selectedPaths, run)` a `keepOpenRows`. Las filas decididas no se van de Para revisar mientras dura el repaso.
  - **Textos.** Clave `editor.cues.reviewRun.start` en los 8 idiomas (es «Repasar», en «Review»). Los otros seis los traduce el implementador con tuteo, un verbo corto, sin dos puntos.
- [ ] **Step 4:** La misma orden, más `npx vitest run src/renderer/src/lib/toReview.test.ts src/renderer/src/components/TrackListHeader.test.tsx`. Esperado: PASS.
- [ ] **Step 5: Commit**
```bash
git add src/renderer/src/components/GridBatchBlock.tsx src/renderer/src/components/GridBatchBlock.test.tsx src/renderer/src/App.tsx src/renderer/src/hooks/useSourceBrowser.ts src/renderer/src/lib/reviewRun.ts src/renderer/src/lib/reviewRun.test.ts src/renderer/src/components/ReviewRun.tsx src/renderer/src/components/ReviewRun.test.tsx src/renderer/src/i18n/locales/*.json
git commit -m "Start a quick review from the batch and from To review"
```

### Task 6: La propuesta al llegar, y Aceptar y Dejar en el editor

**Files:**
- Modify: `R/components/CuesSection.tsx`, en estos puntos:
  - `autoFit` `:2551-2632`: se extrae `saveFitted`.
  - El efecto de Auto marcar al abrir, `:1420-1443`: no corre en el repaso.
  - `gridNotice` `:2803`: oculto en el repaso.
  - `fitGridControl` `:3325-3341`: en el repaso, Cuadrar = Aceptar.
  - `detail` y `strip` `:3360-3420`: dibujan la propuesta.
- Test: Create `R/components/CuesSection.reviewRun.test.tsx`. Los montajes salen de `CuesSection.gridReview.test.tsx` y `CuesSection.autoGrid.test.tsx`.

**Interfaces:**
- Consumes:
  - `proposalToJudge`, `dispatchRun`, `useReviewRun` y `ReviewItem` (T3).
  - `editorFitOf` (T2), `reviewGrid` (`lib/gridReviewActions`), `GridBefore`.
- Produces (internos de `CuesSection`, nombres fijos para T7):
```ts
const reviewing: ReviewItem | null          // ítem actual si maximized && run.queue[run.at]?.contentId === cue.contentId
const reviewProposal: { grid: EditableGrid; verdict: GridAdjustResult & { kind: 'adjusted' } } | null
const reviewMeasuring: boolean              // calculando o juzgando la propuesta de esta pista
const reviewAcceptable: boolean             // reviewProposal && aloneNow && !decided && !saving
const acceptReviewed: () => Promise<void>
const leaveReviewed: () => Promise<void>
const saveFitted: (next: EditableGrid, verdict: GridAdjustResult & { kind: 'adjusted' },
  shown: CueDraft) => Promise<GridBefore | null>   // extraído de autoFit; null = no tomado
```

- [ ] **Step 1: Write the failing tests** (`window.api.cues.*` simulados, pista `101` de rekordbox, run arrancado con `startReviewRun`)
```ts
it('draws the program grid and the kept proposal on arriving, with nothing pressed and nothing unsaved', async () => {
  arrive(item('101', { kind: 'split' }, { grid: FIT, heardBpm: 128, on: FP }))
  expect(await screen.findByTestId('cue-detail-grid-before')).toBeInTheDocument()
  expect(screen.queryByTestId('cues-unsaved')).not.toBeInTheDocument()
  expect(screen.getByTestId('review-run-accept')).toBeEnabled()
})
it('accepts by judging with Cuadrar’s own judgement and saving through the editor’s save', async () => {
  arrive(item('101', { kind: 'split' }, PROPOSAL)); await enabled('review-run-accept')
  fireEvent.click(screen.getByTestId('review-run-accept'))
  await waitFor(() => expect(window.api.cues.save).toHaveBeenCalledTimes(1))
  expect(savedGridOf(window.api.cues.save)).toEqual(PROPOSAL.grid)
  expect(reviewRunNow()?.decided['101']).toBe('accepted')
  expect(reviewRunNow()?.history[0].before).toMatchObject({ contentId: '101', grid: PROGRAM_GRID })
})
it('offers nothing to accept where Cuadrar would not adjust, and saves nothing', async () => {
  arrive(item('101', { kind: 'split' }, PROPOSAL), { judged: 'noBetter' })
  await waitFor(() => expect(screen.getByTestId('review-run-accept')).toBeDisabled())
  expect(screen.queryByTestId('cue-detail-grid-before')).not.toBeInTheDocument()
})
it('measures nothing for a cue that would move and leaves Accept off', async () => {
  arrive(item('101', { kind: 'cueJump', ms: 48 }))
  expect(screen.getByTestId('review-run-accept')).toBeDisabled()
  expect(window.api.cues.gridAudit).not.toHaveBeenCalledWith('101', expect.anything(), 'high', true)
})
it('works the proposal out as Cuadrar lays it when the kept one is of another grid', async () => {
  arrive(item('101', { kind: 'split' }, { ...PROPOSAL, on: 'old' }))
  await enabled('review-run-accept')
  expect(judgedGrids()).toContainEqual(editorFitOf(PROGRAM_GRID, FIT_READ, 0, BEATS, true, PROGRAM_GRID))
})
it('leaves a track as reviewed without writing anything', async () => {
  arrive(item('101', { kind: 'cueJump', ms: 48 }))
  fireEvent.click(screen.getByTestId('review-run-leave'))
  await waitFor(() => expect(window.api.gridReviews.accept).toHaveBeenCalledWith({ collection: C, contentId: '101' }, FP))
  expect(window.api.cues.save).not.toHaveBeenCalled(); expect(reviewRunNow()?.decided['101']).toBe('left')
})
it('keeps Accept off while the DJ has unsaved work of their own on the track', async () => {
  arrive(item('101', { kind: 'split' }, PROPOSAL), { keptDraft: true })
  await waitFor(() => expect(screen.getByTestId('review-run-accept')).toBeDisabled())
})
it('runs no Auto mark on opening a track under review', async () => {
  arrive(item('101', { kind: 'split' }, PROPOSAL), { settings: { cueAutoMarkOnOpen: true } })
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(window.api.cues.dropInput).not.toHaveBeenCalled()
})
// Review Focus 1
it('records the Accept even when the save mounts the editor anew before it answers', async () => { /* send remonta → decided['101'] === 'accepted' */ })
// Review Focus 2
it('lays no verdict of the track left on the next one', async () => { /* gridAudit de 101 resuelto tras →; 102 sin grid-before ni Aceptar */ })
// Review Focus 3: cubierto por «works the proposal out…»
```
- [ ] **Step 2:** `npx vitest run src/renderer/src/components/CuesSection.reviewRun.test.tsx`. Esperado: FAIL; todavía no hay `review-run-accept`.
- [ ] **Step 3: Implementar.**
  - **Al llegar.** Un efecto por `cue.contentId` y `run.id` toma `proposalToJudge(reviewing, { gridFingerprint: read.gridFingerprint, onProgramGrid: unchanged && sameGrid(state.grid, programGrid) })`:
    - `GridProposal` → `judgeOnScreen(state.grid, p.grid, p.heardBpm)`.
    - `'compute'` → espera `gridFit` no nulo ni `stale`. Calcula `editorFitOf(state.grid, gridFit, 0, programBeats, rekordboxGrid, programGrid)` y juzga con `gridFit.bpm`. Si `gridEngine.wantsMeasure` lo pide, oye antes con `window.api.cues.gridFit(id, 'engine')`, como `pressCuadrar`.
    - El veredicto solo se guarda si `shownTrack.current` sigue siendo esa pista.
  - **Dibujo.** Con `reviewProposal` y la pista sin decidir:
    - `CueWaveDetail` recibe `grid = gridBeats(verdict.draft.grid, read.durationMs)` y los cues de `verdict.draft`.
    - Recibe también `gridBefore = { beats: grid, moveMs: gridMoveMs(state.grid, proposal, read.durationMs) }`.
    - La tira, igual. El borrador no se toca.
  - **`acceptReviewed`.** Requiere `reviewAcceptable`.
    1. `finishGridJump()`.
    2. `flushSync(() => fitGridTo(proposal))`.
    3. `saveFitted(proposal, verdict, latest.current)`.
    4. Con un `GridBefore`, `dispatchRun({ type: 'decided', step: { contentId, kind: 'accepted', before } })` desde el cierre, aunque el editor ya se haya remontado.
    - `autoFit` llama a `saveFitted` y luego a `keepAutoSavedGrid` como hoy.
  - **`leaveReviewed`.** `reviewGrid(queryClient, reviewing.entry, read.gridFingerprint)` y `dispatchRun(decided left)`.
  - **Cuadrar en el repaso.** Llama a `acceptReviewed` y está deshabilitado si `!reviewAcceptable`.
  - **Botones mínimos** para estos tests: `review-run-accept` y `review-run-leave`, con su texto. T7 les da forma.
- [ ] **Step 4:**
  - Esta tarea: `npx vitest run src/renderer/src/components/CuesSection.reviewRun.test.tsx`.
  - Sin repaso nada cambia: `L npx vitest run src/renderer/src/components/CuesSection.autoGrid.test.tsx src/renderer/src/components/CuesSection.gridFit.test.tsx src/renderer/src/components/CuesSection.gridReview.test.tsx src/renderer/src/components/CuesSection.autoMark.test.tsx src/renderer/src/components/CuesSection.maximized.test.tsx`.
  - Esperado: PASS.
- [ ] **Step 5: Commit**
```bash
git add src/renderer/src/components/CuesSection.tsx src/renderer/src/components/CuesSection.reviewRun.test.tsx
git commit -m "Show the judged proposal of a track under review and accept or leave it"
```

### Task 7: La pantalla del repaso, sus teclas y el avance

**Files:**
- Modify:
  - `R/components/ReviewRun.tsx`: `ReviewRunHeader`, `ReviewRunBar`, `ReviewRunEnd` y `useRunAdvance`.
  - `R/components/CuesSection.tsx`:
    - `onKey` `:2040-2052`: `runKeyOf` antes de `cueKeyAction`.
    - El maximizado `:3714-3790`: cabecera en lugar de `header`, barra bajo `{detail}` y final en lugar del cuerpo.
  - `R/lib/gridResultView.ts:66-82`: gana `decided?`.
  - Las 8 `R/i18n/locales/*.json`.
- Test: `R/components/ReviewRun.test.tsx`, `R/lib/gridResultView.test.ts` y `R/components/CuesSection.reviewRun.test.tsx`.

**Interfaces:**
- Consumes: T3 (`runKeyOf`, `stepRun`, `runSummary`, `ADVANCE_MS`), T4 (`undoDecision`) y T6 (`acceptReviewed`, `leaveReviewed`, `reviewAcceptable`, `reviewMeasuring`).
- Produces:
```ts
export function ReviewRunHeader(p: { at: number; total: number; label: string | null;
  entry: GridReviewEntry | null; progress: { from: number; to: number | null }; onExit: () => void;
  actions: React.ReactNode }): React.JSX.Element
export function ReviewRunBar(p: { canPrev: boolean; canNext: boolean; canLeave: boolean;
  accept: 'on' | 'off' | 'busy'; undoable: boolean; notBack: boolean;
  onPrev(): void; onNext(): void; onLeave(): void; onAccept(): void; onUndo(): void }): React.JSX.Element
export function ReviewRunEnd(p: { summary: ReturnType<typeof runSummary>; onExit: () => void }): React.JSX.Element
export function useRunAdvance(run: ReviewRun | null): void   // ADVANCE_MS tras decidir → dispatchRun({ type: 'advance' })
// gridResultView at: { …; decided?: ReviewDecision }
```
- `data-testid`:
  - Cabecera: `review-run-header`, `review-run-exit`, `review-run-position`, `review-run-name`, `review-run-pill`, `review-run-progress`.
  - Barra: `review-run-bar`, `review-run-prev`, `review-run-next`, `review-run-leave`, `review-run-accept`, `review-run-undo`.
  - Final: `review-run-end`, `review-run-end-exit`.

- [ ] **Step 1: Write the failing tests**
```ts
// ReviewRun.test.tsx
it('keeps every slot of the bar in every state, Accept dimmed in place when there is nothing to accept', () => {
  const { rerender } = render(<ReviewRunBar {...bar({ accept: 'on', undoable: false })} />)
  const SIZE = ['w-[132px]', 'h-9']
  for (const id of ['review-run-leave', 'review-run-accept']) expect(screen.getByTestId(id)).toHaveClass(...SIZE)
  rerender(<ReviewRunBar {...bar({ accept: 'off', undoable: true })} />)
  expect(screen.getByTestId('review-run-accept')).toBeDisabled()
  expect(screen.getByTestId('review-run-accept')).toHaveClass(...SIZE)
  expect(screen.getByTestId('review-run-undo').parentElement).not.toHaveClass('invisible')
  rerender(<ReviewRunBar {...bar({ undoable: false })} />)
  expect(screen.getByTestId('review-run-undo').parentElement).toHaveClass('invisible')
})
it('names each control for the ear, with its key', () => {
  render(<ReviewRunBar {...bar()} />)
  expect(screen.getByTestId('review-run-accept')).toHaveAccessibleName('Cuadrar y guardar (A)')
  expect(screen.getByTestId('review-run-leave')).toHaveAccessibleName('Dejarla como está (D)')
  expect(screen.getByTestId('review-run-prev')).toHaveAccessibleName('Pista anterior (←)')
})
it('turns Accept busy with its spinner inside the same box', () => { /* accept: 'busy' → aria-busy, mismo className de tamaño */ })
it('says where the DJ is and why the track is here', () => {
  render(<ReviewRunHeader {...head({ at: 2, total: 11, entry: asideEntry('101', { kind: 'split' }) })} />)
  expect(screen.getByTestId('review-run-position')).toHaveTextContent('3 de 11')
  expect(screen.getByTestId('review-run-pill')).toHaveAccessibleName('Cuadrarla la parte en tramos')
})
it('keeps the name and pill slots at the end, empty', () => {
  render(<ReviewRunHeader {...head({ label: null, entry: null })} />)
  expect(screen.getByTestId('review-run-name')).toHaveClass('invisible')
})
it('sums up the run and leaves on Exit', () => {
  render(<ReviewRunEnd summary={{ reviewed: 11, accepted: 8, left: 3, notReviewed: 0 }} onExit={exit} />)
  expect(screen.getByTestId('review-run-end')).toHaveTextContent('11 repasadas · 8 cuadradas · 3 sin tocar')
})
// gridResultView.test.ts
it('says Squared or Untouched once the DJ decided, before anything else', () => {
  expect(gridResultView(tr, 'es', '101', { ...idle, decided: 'accepted' }).sentence).toBe('Cuadrada')
  expect(gridResultView(tr, 'es', '101', { ...idle, otherAudio: true, decided: 'left' }).sentence).toBe('Sin tocar')
})
// CuesSection.reviewRun.test.tsx
it('accepts with A, moves on by itself after 600 ms, and a key cuts the wait', async () => {
  arriveRun(['101', '102']); await enabled('review-run-accept')
  key('a'); await waitFor(() => expect(reviewRunNow()?.advancing).toBe(true))
  await act(() => vi.advanceTimersByTimeAsync(599)); expect(reviewRunNow()?.at).toBe(0)
  key('x'); expect(reviewRunNow()?.at).toBe(1)
})
it('undoes the last decision with ⌘Z and goes back to that track', async () => { /* D en 101, ⌘Z en 102 → undoDecision, at 0 */ })
it('does not accept with an A typed in the BPM field', async () => {
  arriveRun(['101']); await enabled('review-run-accept')
  fireEvent.keyDown(screen.getByTestId('cues-grid-bpm-input'), { key: 'a' })
  expect(window.api.cues.save).not.toHaveBeenCalled()
})
it('steps tracks with ← and → without deciding, and keeps ↓ from the list', async () => {
  arriveRun(['101', '102']); key('ArrowRight'); expect(reviewRunNow()).toMatchObject({ at: 1, decided: {} })
  key('ArrowDown'); expect(onStepTrack).not.toHaveBeenCalled()
})
it('stops what plays when it moves to the next track', async () => {
  arriveRun(['101', '102']); key(' '); key('ArrowRight')
  await waitFor(() => expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled())
})
it('ends the run when the full screen closes', async () => {
  arriveRun(['101']); fireEvent.click(screen.getByTestId('review-run-exit'))
  expect(reviewRunNow()).toBeNull()
})
```
- [ ] **Step 2:** `npx vitest run src/renderer/src/components/ReviewRun.test.tsx src/renderer/src/lib/gridResultView.test.ts src/renderer/src/components/CuesSection.reviewRun.test.tsx`. Esperado: FAIL.
- [ ] **Step 3: Implementar.**
  - **Medidas** (del boceto; se comprueban en la app en T9):
    - Cabecera de 48 px. El contador en `tabular-nums`, con ancho fijo para «88 de 88».
    - Línea de progreso de 2 px. Crece `ADVANCE_MS` en lineal durante el avance.
    - Barra de 64 px, en rejilla `1fr auto 1fr`. Dejar y Aceptar de 132×36, los ‹ › de 32×32 y el hueco de Deshacer de 124 px a la derecha.
    - El final ocupa el alto del cuerpo.
  - **Movimiento.**
    - Entrada de pista: 160 ms, `cubic-bezier(.2,0,0,1)`, con desplazamiento de 16 px. Con `prefers-reduced-motion`, solo opacidad.
    - El avance sigue en 600 ms también con movimiento reducido.
  - **Hueco de Cuadrar.** `decided` gana a todo. «Cuadrada» en acento con ✓ y «Sin tocar» en tenue con ○, ambos con `aria-label`.
  - **Deshacer.** `undoDecision` y, con `'undone'`, `dispatchRun({ type: 'undone' })`. Con `'skipped'`, el hueco de Deshacer enseña `gridBatch.notBack_one` en ámbar, con el mismo ancho, y la decisión se queda.
  - **Esc y ✕.** Los dos `setMaximized(null)`; el efecto de T5 termina el repaso.
  - **Claves nuevas** en `editor.cues.reviewRun`. Texto exacto en es y en:

    | Clave | es | en |
    |---|---|---|
    | `start` | Repasar | Review |
    | `leave` | Dejar | Keep |
    | `leaveLabel` | Dejarla como está ({{key}}) | Leave it as it is ({{key}}) |
    | `acceptLabel` | Cuadrar y guardar ({{key}}) | Align and save ({{key}}) |
    | `accepted` | Cuadrada | Aligned |
    | `left` | Sin tocar | Untouched |
    | `reviewed_one` / `_other` | {{count}} repasada / {{count}} repasadas | {{count}} reviewed |
    | `squared_one` / `_other` | {{count}} cuadrada / {{count}} cuadradas | {{count}} aligned |
    | `untouched` | {{count}} sin tocar | {{count}} untouched |
    | `notReviewed` | {{count}} sin repasar | {{count}} not reviewed |
    | `exit` | Salir | Exit |
    | `exitLabel` | Salir del repaso (Esc) | Leave the review (Esc) |

    - Se reutilizan Aceptar (`editor.cues.auto.acceptOne`), Deshacer (`editor.cues.gridBatch.undo`), «{{done}} de {{total}}» (`gridBatch.progress`) y las pistas anterior y siguiente (`commands.prev` y `commands.next`, con ` (←)` y ` (→)`).
    - Los otros seis idiomas los escribe el implementador con este criterio:
      - Tuteo.
      - El verbo de Cuadrar el mismo que ya usa cada idioma en `gridBatch.adjustedRow`.
      - El de Dejar, el más corto que diga «la dejo como está».
      - Sin guion largo ni dos puntos.
      - En ja, sin espacios entre cifra y palabra si `adjustedRow` no los lleva.
- [ ] **Step 4:** La misma orden, más `npx vitest run src/renderer/src/i18n` (paridad de claves). Esperado: PASS. Después tipos y `biome`.
- [ ] **Step 5: Commit**
```bash
git add src/renderer/src/components/ReviewRun.tsx src/renderer/src/components/ReviewRun.test.tsx src/renderer/src/components/CuesSection.tsx src/renderer/src/components/CuesSection.reviewRun.test.tsx src/renderer/src/lib/gridResultView.ts src/renderer/src/lib/gridResultView.test.ts src/renderer/src/i18n/locales/*.json
git commit -m "Review the tracks set aside with A and D, moving on by itself"
```

### Task 8: Precargar la siguiente

**Files:**
- Create: `R/lib/reviewPrefetch.ts` y `R/lib/reviewPrefetch.test.ts`.
- Modify: `R/components/CuesSection.tsx`, con un efecto que lo llama al llegar a cada pista del repaso.

**Interfaces:**
- Consumes: `trackCuesQuery`, `queuedCuesQuery`, `cueWaveDetailQuery`, `cueWaveFineQuery`, `gridFitQuery` y `gridAuditQuery` (`hooks/useTrackCues`), y `ReviewRun` (T3).
- Produces:
```ts
export function nextToPrefetch(run: ReviewRun): string | null      // queue[at+1] o null
export async function prefetchReviewTrack(client: QueryClient, contentId: string): Promise<void>
export function prefetchWhenIdle(client: QueryClient, contentId: string): () => void   // cancela
```

- [ ] **Step 1: Write the failing tests**
```ts
it('prefetches the next track only, and nothing past the last', () => {
  expect(nextToPrefetch(runAt(['1', '2', '3'], 0))).toBe('2'); expect(nextToPrefetch(runAt(['1'], 0))).toBeNull()
})
it('reads the next track’s cues, queue, waves, fit and the audit of its program beats', async () => {
  await prefetchReviewTrack(client, '102')
  expect(keysPrefetched()).toEqual(expect.arrayContaining([
    trackCuesQuery('102').queryKey, queuedCuesQuery('102').queryKey, cueWaveDetailQuery('102').queryKey,
    cueWaveFineQuery('102').queryKey, gridFitQuery('102').queryKey, gridAuditQuery('102', BEATS_102).queryKey]))
})
it('waits for idle and can be called off', () => { /* requestIdleCallback simulado; cancel → nada pedido */ })
```
- [ ] **Step 2:** `npx vitest run src/renderer/src/lib/reviewPrefetch.test.ts`. Esperado: FAIL.
- [ ] **Step 3:** Implementar. `gridAuditQuery` va tras resolver `trackCuesQuery`, con sus `grid.map(b => b.ms)`. Los errores van a `window.api.logError` y nunca a la pantalla.
- [ ] **Step 4:** La misma orden, más `npx vitest run src/renderer/src/components/CuesSection.reviewRun.test.tsx`. Esperado: PASS.
- [ ] **Step 5: Commit**
```bash
git add src/renderer/src/lib/reviewPrefetch.ts src/renderer/src/lib/reviewPrefetch.test.ts src/renderer/src/components/CuesSection.tsx
git commit -m "Read the next track of a review while the DJ looks at this one"
```

### Task 9: Verificación en la app compilada

**Files:** ninguno del repo. Las salidas van al scratchpad.

- [ ] **Step 1: Puerta.**
  - `L npx vitest run` desde `D`, mirando el código de salida.
  - Los tres `tsc` y `npx biome check .`.
  - `L npm run build`.
  - Esperado: salida 0 en todo, sin Unhandled Errors.
- [ ] **Step 2: Biblioteca de prueba.**
  - Copia con `cp -c` la copia de trabajo de `master.db` al scratchpad. Perfil temporal con `rekordboxDbPath` apuntando a ella.
  - Lanza la app con la skill `run-desktop`, sin activarla (Escritorio 2).
  - Pasa el lote de rejilla sobre una lista de 15 a 20 pistas propias que dé al menos una apartada de `split` o `editor`, una sin propuesta y una `cueJump`.
- [ ] **Step 3: Tamaños idénticos.**
  - Recorta al triple la cabecera, la barra, el hueco de Cuadrar y la onda en seis estados: midiendo, con propuesta, sin propuesta, guardando, decidida avanzando y final.
  - Mide con `getBoundingClientRect` `review-run-header`, `review-run-bar`, `review-run-leave`, `review-run-accept`, `review-run-undo` y `cue-detail`.
  - Lo mismo en es, de y ja, a 1280 px y al ancho mínimo de la ventana.
  - Esperado: cada medida, igual en todos los estados y sin texto cortado.
- [ ] **Step 4: Tiempos.** En el registro de la app, con `performance.now()` en un script del driver, no en el código:
  - De → a la onda nueva pintada, con la precarga hecha.
  - De → a Aceptar habilitado, con propuesta guardada y sin ella.
  - De la A al «Cuadrada».
  - Abrir una apartada fuera del repaso y pulsar Cuadrar, como referencia que hoy no existe.
  - Presupuesto: onda nueva ≤ 100 ms con precarga, y ningún bloqueo > 100 ms (`longtask`). Lo que pase se apunta y se para.
- [ ] **Step 5: Teclas y guardado sobre la copia.**
  - A en una `split` → rekordbox abierto y cerrado (cola y escritura directa): la copia tiene la rejilla propuesta (`gridTaken`).
  - ⌘Z la devuelve y la pista vuelve a Para revisar con su pastilla.
  - D → la huella queda en `accepted`.
  - ←, →, Esc y ✕ hacen lo suyo. ↓ y j no se salen de la cola.
  - A y D escritas en el campo de BPM no hacen nada.
  - Espacio y → paran el audio.
- [ ] **Step 6: Informe.** Cifras, recortes y lo que no pasó, en el informe de la tarea. Sin commit.
