# Marcar solo al guardar: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Con el ajuste encendido, toda pista que el guardado de Surco añade a un programa DJ recibe los cues del flujo activo, guardados en ese programa, y aparece en To review.

**Architecture:** El aceptar de Auto marcar (reductor del borrador) pasa a `shared/` para que el proceso principal produzca exactamente lo mismo que el editor. Main guarda una lista de pendientes en disco, la rellena con las altas de `flushConversionBatch` y la intenta en cada momento en que un programa puede recibir cues (cola asentada, cierre del programa, arranque). Al asentarse el `CuesOp`, la pista entra en To review como entrada «marcada».

**Tech Stack:** Electron, TypeScript, React 19, TanStack Query, Vitest, Biome.

**Spec:** `docs/superpowers/specs/2026-12-03-auto-marcar-al-guardar-design.md` (leerlo antes de cada tarea). Recon con firmas: `/private/tmp/claude-501/s/622042069642/scratchpad/recon-auto-marcar.md`.

Rutas relativas a `apps/desktop/src` salvo que se diga otra cosa. Comandos desde `apps/desktop`.

## Global Constraints

- Ajuste nuevo `cueAutoMarkNew: boolean`, sincronizado (no en `LOCAL_KEYS`), **por defecto `false`**.
- Solo altas (`add: true`) del flush; las sustituciones no entran.
- «Ya tiene cues» = algún hot cue o cue de memoria (loops no cuentan), incluidos los que trae una copia. No cuentan el marcador de rejilla ni el cue «AutoGrid» de Traktor (`TYPE=0`, `HOTCUE=0`, `NAME="AutoGrid"`), ni el cue de memoria automático de rekordbox (heurística: es el **único** cue, `kind === 0`, a ≤ 50 ms del primer golpe de la rejilla).
- Flujo Manual activo (`getSettings().activeCueFlow === MANUAL_CUE_FLOW`, no `activeCueFlow()`, que nunca devuelve Manual) = no se marca y la entrada pendiente se borra.
- Pista con borrador sin guardar en Surco (`unsavedCueTracks`) = se espera.
- Sobre rejilla de Surco (rekordbox y VirtualDJ sin analizar): cuantizar a `'beat'` y guardar con `provisional: true`; en rekordbox además `provisionalCues.add`.
- La fila de To review aparece cuando la cola **ha aplicado** el `CuesOp` (`OpOutcome.applied`). Rechazado (`cues-changed` u otro) = la entrada pendiente se borra y no entra en To review.
- Comentarios solo de por qué (norma de Surco). Commits con título descriptivo, sin cuerpo, sin prefijos, sin trailers.
- Tests nunca tocan `homedir()`, `$HOME` ni `~/Library`; `src/testTmpRoot.ts` ya falsea HOME. Nunca el rekordbox real.
- Textos en los 8 locales (ca, de, en, es, fr, it, ja, pt-BR), tuteo, sin guion largo ni dos puntos explicativos.

## Review Focus

1. rekordbox abierto al guardar: la pista aún no existe en master.db. La entrada **no** se borra mientras la cola del programa tenga un `TrackOp` de esa ruta (Task 7).
2. El DJ guarda sus propios cues entre el alta y el marcado, o justo después de encolar: no se escribe encima (Task 7, `hasDjCues` y rechazo por huella).
3. La misma pista nueva en rekordbox y Traktor: una sola fila en To review con `pending` de los dos, añadidos en momentos distintos (Task 6).
4. El ajuste se apaga con pendientes esperando a Traktor: se vacían y no se marca nada después (Task 9).
5. Pista convertida otra vez (cambia de ruta) mientras espera: la entrada vieja se borra sin error al no encontrarse y no tener `TrackOp` en cola (Task 7).

---

### Task 1: Llevar el reductor del borrador y sus ayudas de rejilla a `shared/`

Refactor sin cambio de comportamiento. Ninguna línea nueva de lógica.

**Files:**
- Move: `renderer/src/lib/cueDraft.ts` → `shared/cueDraft.ts` (y su test `cueDraft.test.ts` al lado).
- Move: `withCutFirstBeat` y `quantizePoints` de `renderer/src/lib/cueWave.ts` → `shared/cueBeats.ts` (con sus tests y la constante `CUT_KICK_MS` con su comentario).
- Modify: todos los imports (≈36 ficheros en `renderer/src`). Sin re-exportar desde el sitio viejo.

**Interfaces:**
- Produces: `shared/cueDraft.ts` con los mismos exports (`startDraft`, `reduceDraft`, `wantedOfDraft`, `beatsOfDraft`, `carriedMs`, `CueDraft`, `DraftContext`, `DraftAction`, …); `shared/cueBeats.ts` con `withCutFirstBeat(grid)` y `quantizePoints(grid, unit)`.

- [ ] **Step 1:** `git mv` de los ficheros y tests; actualizar imports.
- [ ] **Step 2:** `npx tsc --noEmit -p tsconfig.web.json && npx tsc --noEmit -p tsconfig.node.json && npx tsc --noEmit -p tsconfig.scenarios.json` sin errores (comprobar que `tsconfig.node.json` compila `shared/cueDraft.ts`).
- [ ] **Step 3:** `npm test` entero, código de salida 0, mismo número de tests que antes.
- [ ] **Step 4:** `npm run lint` limpio. Commit «Move the cue draft reducer and grid helpers to shared so the main process can mark cues».

### Task 2: Núcleo compartido de aceptar sugerencias

Refactor sin cambio de comportamiento: `acceptOne` (renderer/src/lib/cueAutoMark.ts:117) delega su parte pura.

**Files:**
- Create: `shared/autoMarkAccept.ts`, `shared/autoMarkAccept.test.ts`
- Modify: `renderer/src/lib/cueAutoMark.ts` (mover `dropsOnGrid` y `withoutCallInBar` aquí; `acceptOne` usa `acceptOnDraft`)

**Interfaces:**
- Produces:
  - `dropsOnGrid(input: DropInput, grid: { ms: number }[], taste: DropTaste | null): DropProposal[]` (movida tal cual)
  - `withoutCallInBar(proposed, cues, grid)` (movida tal cual)
  - `acceptOnDraft(kept: CueDraft, proposals: number[], grid: { ms: number; beat: number }[], ctx: DraftContext, flowId: string, manual: boolean): CueDraft` = `use-flow` (si no manual) → `withoutCallInBar` sobre `flowed.cues` → `batch` de `mark-drop` (o `add-call` si manual). Es exactamente el tramo de `acceptOne` desde `const flowed` hasta `const accepted`.

- [ ] **Step 1:** Test `acceptOnDraft gives the batch accept result` con una pista de fixture de `cueAutoMark.test.ts`: mismo `wantedOfDraft` que hoy produce `acceptAutoMarks` para esas sugerencias. Rojo (no existe).
- [ ] **Step 2:** Implementar moviendo código; `acceptOne` lo llama.
- [ ] **Step 3:** `npx vitest run` en `apps/desktop` (suite entera, nunca filtrar por ruta desde la raíz). Verde, incluidos los tests existentes de `cueAutoMark`.
- [ ] **Step 4:** Commit «Share the accept step of Auto mark between the batch and the main process».

### Task 3: Cues de una pista nueva con el flujo activo

**Files:**
- Create: `shared/cueSlots.ts` (`CUE_SLOTS: Record<DjProgram, CueSlots>` con los valores actuales de `CUE_PROGRAMS[*].slots`); `renderer/src/lib/cuePrograms.ts` lo usa.
- Create: `shared/autoMarkNew.ts`, `shared/autoMarkNew.test.ts`

**Interfaces:**
- Consumes: Task 1 y 2.
- Produces:
```ts
export interface NewTrackRead {
  cues: TrackCueRow[]
  grid: { ms: number; beat: number }[]
  strong: StrongPart[]
  phrases: FlowPhrase[]
}
export interface NewTrackMarking {
  read: NewTrackRead
  input: DropInput
  taste: DropTaste | null
  flowId: string
  flows: CueFlow[]
  quantize: CueQuantize
  lettersByTime: boolean
  slots: CueSlots
}
export function autoMarkNew(m: NewTrackMarking): WantedCue[] | null
```
  Pasos, como `autoMarkOne` + `acceptOne`: `grid = withCutFirstBeat(read.grid)`, `dropsOnGrid(input, grid, taste)` (todas, seguras y dudosas, igual que «Aceptar las N propuestas»), `startDraft(baseline, flowId, loopIds)`, `acceptOnDraft(...)` con `ctx = { beats, snapTo: quantizePoints(grid, quantize), strong, phrases, flows, lettersByTime, slots }`. `null` si no hay drops o el resultado es igual al baseline.

- [ ] **Step 1:** Tests rojos:
  - `marks like the editor accept` — misma lectura, flujo y sugerencias que un caso de `cueAutoMark.test.ts`: `toEqual` el `wantedOfDraft` del aceptar en lote. Por qué: el DJ debe encontrar lo mismo que si hubiera pulsado Aceptar.
  - `returns null when nothing is found` — `input.words` en silencio.
  - `keeps loops locked` — un loop en `read.cues` sigue igual en el resultado.
- [ ] **Step 2:** Implementar.
- [ ] **Step 3:** Suite entera verde; tsc de los tres tsconfig.
- [ ] **Step 4:** Commit «Compute the active flow's cues for a new track the way Auto mark's accept does».

### Task 4: Saber si el DJ ya marcó la pista

**Files:**
- Create: `shared/djCues.ts`, `shared/djCues.test.ts`
- Modify: `main/traktorCues.ts` (lector de los `CUE_V2` crudos de una entrada), `main/cueSource.ts` (método opcional), `main/traktorCueSource.ts`

**Interfaces:**
- Produces:
  - `hasDjCues(cues: { ms: number; kind: number; loop?: boolean }[], grid: { ms: number }[]): boolean` — algún cue no-loop, salvo el caso automático de rekordbox (único, `kind 0`, ≤ 50 ms de `grid[0]`).
  - `traktorHasDjCues(raw: { type: number; hotcue: number; name: string }[]): boolean` — cuenta cualquier `CUE_V2` salvo `type === 4` (rejilla) y el `AutoGrid` (`type 0`, `hotcue 0`, `name 'AutoGrid'`). Los `HOTCUE=-1` del DJ cuentan.
  - `CueSource.djCues?(contentId: string): Promise<boolean>` — Traktor lo implementa con el crudo; para el resto el marcador usa `hasDjCues(read.cues, read.grid)`.

- [ ] **Step 1:** Tests rojos con el motivo en el nombre: `an analysed rekordbox track with only its automatic first-beat CALL is not marked by the DJ`, `a CALL elsewhere counts`, `a lone hot cue counts`, `loops do not count`, `Traktor AutoGrid and grid marker do not count`, `a Traktor cue with no button counts` (fixture `main/fixtures/traktor-pro-4-collection.nml`).
- [ ] **Step 2:** Implementar.
- [ ] **Step 3:** Suite entera verde. Commit «Tell the DJ's own cues from the ones a program adds on analysis».

### Task 5: Lista de pendientes en disco

**Files:**
- Create: `main/autoMarkPending.ts`, `main/autoMarkPending.test.ts`

**Interfaces:**
- Produces:
```ts
export interface PendingMark { path: string; program: DjProgram; addedAt: number; opId?: string }
export interface AutoMarkPending {
  all(): PendingMark[]
  of(program: DjProgram): PendingMark[]
  add(marks: Omit<PendingMark, 'opId'>[]): void   // dedupe por path+program
  queued(path: string, program: DjProgram, opId: string): void
  byOp(opId: string): PendingMark | undefined
  remove(path: string, program: DjProgram): void
  clear(): void
}
export function createAutoMarkPending(store: JsonStore): AutoMarkPending
```
  Mismo patrón de fichero que `createProvisionalList` (`main/rekordboxProvisional.ts`): `{ version: 1, entries }`, entradas inválidas fuera al leer. Fichero `userData/auto-mark-pending.json`.

- [ ] **Step 1:** Tests rojos con `memoryStore()` (como `rekordboxProvisional.test.ts:145`): sobrevive a recrear la lista con el mismo store (por qué: cerrar Surco no pierde pendientes), dedupe, `remove` solo de ese programa, `byOp`, fichero corrupto = lista vacía.
- [ ] **Step 2:** Implementar. Suite verde. Commit «Keep the new tracks waiting to be marked on disk».

### Task 6: Entradas «marcada por Surco» en To review

**Files:**
- Modify: `shared/toReview.ts`, `main/replacedStore.ts` (+test), `main/replacedIpc.ts` (+test), `renderer/src/lib/toReview.ts` (+test), los lectores de `shift`/`oldPath` (`App.tsx:3845`, `CuesSection.tsx:2485`, `:3131`, `:3157` y los que salgan con `grep -rn "\.shift\b\|oldPath" renderer/src main`).

**Interfaces:**
- Produces:
```ts
export interface MarkedEntry { newPath: string; marked: true; replacedAt: number; pending: DjProgram[] }
export type ToReviewEntry = ReplacedEntry | MarkedEntry
export const isMarked = (e: ToReviewEntry): e is MarkedEntry => 'marked' in e
```
  `ReplacedStore.add` acepta `ToReviewEntry`; `ReplacedStore.markedFor(path: string, program: DjProgram): void` añade o une `program` al `pending` de la entrada con ese `newPath` (marcada o sustitución). Las validaciones `isEntry` aceptan las dos formas. Las marcadas no muestran pastilla de desplazamiento ni aviso de cues movidos. Orden: las marcadas van con las movidas (después de las `unmoved`), por `replacedAt`.

- [ ] **Step 1:** Tests rojos: `a marked track shows in its program's To review`, `marking a converted track adds the program to its replacement entry instead of a second row`, `marking in Traktor after rekordbox joins pending`, `Reviewed clears a marked entry`, `a marked entry shows no shift pill` (render con `data-testid`), `a stored marked entry survives the file check`.
- [ ] **Step 2:** Implementar; `tsc` de los tres tsconfig obliga a estrechar cada lector de `shift`.
- [ ] **Step 3:** Suite verde. Commit «List the tracks Surco marked on its own in To review».

### Task 7: Marcar los pendientes de un programa

**Files:**
- Create: `main/autoMarkNew.ts`, `main/autoMarkNew.test.ts`

**Interfaces:**
- Consumes: Tasks 3-6.
- Produces:
```ts
export interface AutoMarkDeps {
  enabled: () => boolean
  settings: () => Pick<Settings, 'activeCueFlow' | 'cueFlows' | 'cueQuantize' | 'cueLettersByTime'>
  pending: AutoMarkPending
  trackOf: (path: string, program: DjProgram) => Promise<string | undefined>   // libraryTracksOf
  source: (program: DjProgram) => CueSource
  queue: (program: DjProgram) => Pick<RekordboxQueue, 'enqueue' | 'queuedOps' | 'cuesOp' | 'state'> & { applyQuietly: () => void }
  taste: () => DropTaste | null
  unsaved: () => ReadonlySet<string>
  provisional: Pick<ProvisionalList, 'add'>
  newId?: () => string
}
export async function markPending(program: DjProgram, deps: AutoMarkDeps): Promise<void>
export function settleMarks(program: DjProgram, outcomes: OpOutcome[], deps: { pending: AutoMarkPending; review: Pick<ReplacedStore, 'markedFor'> }): void
```
  `markPending`, por cada entrada sin `opId` de ese programa, en serie:
  1. Ajuste apagado → nada. Flujo activo Manual → `remove`.
  2. `queue.state().halted` → nada.
  3. `trackOf` sin resultado: si `queuedOps()` tiene un `TrackOp` con esa ruta, esperar; si no, `remove`.
  4. `unsaved().has(contentId)` o `queue.cuesOp(contentId)` → esperar.
  5. `source.trackCues(contentId)`. Si tiene cues del DJ (`source.djCues` o `hasDjCues`) → `remove`.
  6. Lectura: analizada con rejilla → rejilla del programa, `input` = `source.dropInput` (o `{ grid, phrases, words: waveDetail }` en rekordbox, como `dropInputOf`). Sin analizar y `source.surcoGrid` devuelve algo → `grid = withBars(surco.grid, surco.words)`, `input = { grid, phrases: [], words: surco.words }`, cuantizar `'beat'`, `provisional: true`. Si no → esperar.
  7. `autoMarkNew(...)`; `null` → `remove`. Si no, `enqueue([{ id, kind: 'cues', contentId, path, label, wanted, fingerprint: read.fingerprint, provisional? }])`, `provisional.add` en rekordbox provisional, `pending.queued(path, program, id)`.
  8. Al final, `applyQuietly()` si se encoló algo.
  `settleMarks`: por cada `outcome` cuyo `id` sea un `opId` pendiente: `applied` → `review.markedFor(path, program)`; siempre → `remove`.

- [ ] **Step 1:** Tests rojos con fuentes y colas falsas (`vi.fn`, patrón de `rekordboxCompleteOnClose.test.ts`), cada uno con el porqué en el nombre: `marks an unanalysed rekordbox track on Surco's grid as provisional`, `waits while the add is still queued` (Review Focus 1), `drops an entry whose track left the program` (Review Focus 5), `leaves a track the DJ already marked` (Review Focus 2), `waits for an unsaved draft`, `waits for Traktor to analyse`, `manual flow drops the entry and writes nothing`, `writes nothing when the setting is off`, `settle lists an applied mark in To review`, `settle drops a refused mark without listing it` (Review Focus 2).
- [ ] **Step 2:** Implementar. Suite verde. Commit «Mark waiting new tracks with the active flow once their program can take cues».

### Task 8: Anotar las altas de Engine DJ y Serato en el flush

**Files:**
- Modify: `main/verifyRegistry.ts:97` (`FlushOutcome.added` pasa a `Partial<Record<DjProgram, string[]>>`), `main/libraryFlushes.ts` (envolver con `noting` también la cola de Engine (:1156) y la de Serato en `queueSeratoRun` (:884)), su test.

- [ ] **Step 1:** Tests rojos: `flush reports the tracks it adds to Engine DJ` y `… to Serato`, como el test existente de rekordbox/Traktor.
- [ ] **Step 2:** Implementar sin cambiar qué se encola. Suite verde. Commit «Report the tracks a flush adds to Engine DJ and Serato».

### Task 9: Conectarlo en el proceso principal

**Files:**
- Modify: `main/index.ts`, `main/settings.ts` y su test

- [ ] **Step 1:** Sacar las cinco `CueSource` de dentro de `registerCuesIpc` (index.ts:1841-1920) a constantes del módulo; `registerCuesIpc` las recibe igual. Suite verde.
- [ ] **Step 2:** Crear `autoMarkPending` (fileStore en userData) y `autoMarkDeps` (`trackOf` = `libraryTracksOf` con las mismas `LibraryLocations` y `realPath` que `twins` en :1857, quedándose con el id de ese programa; `taste` = `cueTaste.profile()?.taste ?? null`; `unsaved` = `unsavedCueTracks`).
- [ ] **Step 3:** Disparadores:
  - Tras `flushConversionBatch` en `endConversionBatch` (:2082): si `getSettings().cueAutoMarkNew`, `pending.add` con `outcome.added` por programa, y `markPending` de cada programa con altas.
  - En `programQueueDeps.settled` y los `onSettled` de las secciones (:631, :1729…): `settleMarks(program, result.outcomes, …)`, y si hubo altas aplicadas de ese programa, `markPending(program)`.
  - `onClosed` de las cinco colas → `markPending(program)` (rekordbox: después de `completeOnClose` y `adjustProvisionalCues`). `alwaysWatch` de cada cola también devuelve `true` si `pending.of(program).length > 0` (rekordbox: unido con su condición actual).
  - Arranque: `markPending` de cada programa con pendientes, junto a `adjustProvisionalCuesOnLaunch`.
- [ ] **Step 4:** Al guardar ajustes con `cueAutoMarkNew` pasando a `false`: `pending.clear()` (Review Focus 4). Test en el sitio donde main aplica cambios de ajustes.
- [ ] **Step 5:** Suite entera, lint y tsc de los tres tsconfig en verde. Commit «Mark new tracks after saving when Auto mark new tracks is on».

### Task 10: Interruptor en Ajustes → Cues

**Files:**
- Modify: `shared/types.ts`, `main/settings.ts`, `renderer/src/…/settingsContext.tsx`, `renderer/src/lib/settingsDraft.ts`, `renderer/src/components/settings/CuesTab.tsx` (junto a `cueAutoMarkOnOpen`, :626-633), `renderer/src/lib/settingsSearchIndex.ts`, los 8 locales.

- [ ] **Step 1:** Tests rojos: el interruptor (`data-testid="settings-cue-auto-mark-new"`) arranca apagado; con flujo Manual activo está visible y deshabilitado (norma: deshabilitar, no ocultar); el buscador de Ajustes lo encuentra.
- [ ] **Step 2:** Implementar siguiendo `cueAutoMarkOnOpen` en cada fichero. Texto en `en`: «Mark new tracks with my flow»; ayuda corta: «After saving, Surco places your flow and lists the track in To review». Traducir a los otros 7 con tuteo.
- [ ] **Step 3:** Medir el control en los 5 idiomas más largos al ancho real del panel (sin cortes ni saltos de línea raros).
- [ ] **Step 4:** Suite verde. Commit «Add the Mark new tracks with my flow switch to Cues settings».

### Task 11: Puertas y prueba en la app

- [ ] **Step 1:** Mezclar `main` en la rama. En `apps/desktop` y en la web: `npm run lint`; `npx tsc --build` (o los tres tsconfig); build web; `npm test` entero con código de salida 0 (Unhandled Errors cuentan como fallo).
- [ ] **Step 2:** `/code-review` sobre la rama; arreglar lo que salga.
- [ ] **Step 3:** App empaquetada o dev con perfil desechable, **copia** de master.db fuera de `~/Library`, Traktor/Engine/Serato/VirtualDJ de prueba. Sin activar la ventana (Escritorio 2). Casos: pista nueva con rekordbox cerrado (provisional, en To review, cues en la copia); con rekordbox abierto (espera, marca al cerrar); Traktor (espera al análisis, marca al cerrar Traktor); pista con cues de su original (no se toca); flujo Manual (no se toca); apagar el ajuste con pendientes.
- [ ] **Step 4:** Merge local a `main` sin push solo cuando Vicent lo diga.
