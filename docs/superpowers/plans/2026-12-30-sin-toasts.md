# Surco sin toasts, plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cada resultado se dice donde ocurre y `ToastStack` desaparece.

**Architecture:** Una línea en la barra (`ActionLine`) lee un almacén propio (`lib/actionLine.ts`) con un mensaje actual y una lista de fallos. Una pila de acciones (`lib/actionUndo.ts`) comparte reloj con `useMetaUndo`, así ⌘Z gasta siempre el paso más reciente de los dos sin fundirlos. Lo demás va a la pista (`outcomes`), a su sección o a una pastilla. Los toasts conviven con lo nuevo hasta la última tarea.

**Tech Stack:** Electron, React 19, TypeScript, Tailwind v4, i18next (8 idiomas), Vitest, Biome.

**Spec:** `docs/superpowers/specs/2026-12-30-sin-toasts-design.md`. Sus tablas de destinos son la lista de trabajo de las tareas 4 a 10. Léela entera antes de empezar.

## Global Constraints

- Trabajo solo en `/Users/vicent/code/surco-sin-toasts`, rama `sin-toasts`. Nada de push ni de merge.
- Rutas de este plan relativas a `apps/desktop/src/renderer/src/`.
- TDD. Cada commit lleva una sola función, título en inglés descriptivo, sin cuerpo, sin `feat:`, sin pie de IA. `git add` con rutas exactas, nunca `-a`. Nunca `--no-verify`.
- Se escriben comentarios solo para explicar un porqué. Selectores de test por `data-testid`.
- Antes de tocar interfaz se lee `docs/guia-diseno.md`. Una pieza nueva entra en la guía en su mismo commit. Solo colores y tamaños de la paleta.
- Textos en `en, es, fr, de, it, pt-BR, ca, ja`, de tú, sin guion largo ni dos puntos de explicación. Se dice «grabación», nunca «cara».
- Nada cambia de posición al llegar un mensaje. Una acción nunca se corta.
- Cada mensaje conserva su clave i18n mientras su texto sirva. Las claves sin uso se borran en la tarea que las deja sin uso.
- Si un test de hoy cambia de aserción o se borra, el informe de la tarea dice cuál y qué deja de hacer la app.
- Tests desde `apps/desktop` con `lockf /tmp/surco-heavy.lock npx vitest run <ficheros>`. Se mira el código de salida, también con todo en verde. Tipos con los tres, `npx tsc -p tsconfig.web.json --noEmit`, `tsconfig.node.json` y `tsconfig.scenarios.json`. Lint con `npm run lint`. Las cuatro comprobaciones pasan antes de cada commit.
- La app de prueba usa un perfil temporal con las rutas de los programas DJ a ficheros inexistentes o copias. Nunca la biblioteca real, y sin activarse en el escritorio de Vicent.

## Review Focus

1. **⌘Z tras mezclar pasos.** Quitar pistas, editar etiquetas y volver a quitar se deshace en ese orden exacto. (Tarea 1)
2. **⌘Z dentro del editor de cues.** Nunca devuelve algo hecho antes de abrirlo. (Tarea 2)
3. **Un fallo mientras hay un Deshacer en la línea.** Se ven los dos y el Deshacer sigue pulsable. (Tarea 3)
4. **Un lote que vacía la lista y tiene fallos.** Un solo mensaje, con el recuento y su Deshacer. (Tarea 5)
5. **El programa DJ rechaza un cambio con la cola ya vacía.** La pastilla sale igual, en ámbar. (Tarea 8)

---

### Task 1: ⌘Z recorre todos los pasos en orden

**Files:**
- Create: `lib/actionUndo.ts`, `lib/actionUndo.test.ts`
- Modify: `hooks/useMetaUndo.ts` y su test, `App.tsx` (~8160-8185, 8528), `components/ReplacedReview.tsx`, `hooks/useCopyPlaylistEdits.ts`, `components/CuesSection.tsx` (solo el import, sin cambiar conducta)
- Delete: `lib/shortcutUndo.ts` y su test

**Interfaces — Produces:**
```ts
// lib/actionUndo.ts
export const MAX_ACTION_UNDO = 20
export function nextStepAt(): number // reloj creciente, común a las dos pilas
export interface ActionStep { undo: () => void | Promise<void>; onSettle?: () => void; shortcut?: boolean }
export interface PushedStep { run: () => void; drop: () => void }
export function pushActionUndo(step: ActionStep): PushedStep
export function topActionAt(floor?: number): number | undefined // solo pasos con shortcut !== false
export function takeActionUndo(floor?: number): (() => void) | null
export function clearActionUndo(): void // al desmontar App y entre tests
// useMetaUndo: undo(tagsOnly?: boolean, floor?: number): number, y topAt(): number | undefined
```
Reglas: `run`, `takeActionUndo` y `drop` sacan el paso de la pila, y el segundo intento no hace nada. `onSettle` se llama una vez, al gastarse, soltarse, salir por el tope o limpiar. Un paso con `shortcut: false` cuenta para el tope, y ⌘Z lo salta. En `useMetaUndo` cada entrada guarda su `nextStepAt()`, que se renueva cuando un `group` se une a ella. Con `floor`, `undo` no baja de los pasos anteriores a esa marca aunque los de encima no cambien nada, para no saltarse una acción intermedia.

- [ ] **Step 1: Tests que fallan.** En `actionUndo.test.ts`, «undoes the newest step first», «drops the oldest past 20 and settles it», «the button and the shortcut spend the same step», «skips a step the DJ did not take», «stops at the floor». En `App.test.tsx`, «⌘Z walks removals and tag edits in the order they were made»: quitar A, borrar etiquetas de B, quitar C, tres ⌘Z; tras cada una se comprueba que vuelve C, luego las etiquetas de B, luego A. Otro, «⌘Z passes over a tag step that changes nothing without skipping the removal above the older one».
- [ ] **Step 2:** Ejecutarlos y ver que fallan por el módulo o la conducta que falta.
- [ ] **Step 3: Implementar.** `onUndo` en App compara `topActionAt()` con `metaUndo.topAt()` y gasta el mayor; si gana etiquetas, pasa `topActionAt()` como `floor`. `reportUndo` usa `pushActionUndo`, y cerrar o caducar un toast ya no gasta su paso. Los `onSettle` que hoy sueltan carátulas o filas al cerrar el toast pasan al paso.
- [ ] **Step 4:** Los cuatro controles en verde, con `App.test.tsx`, `useMetaUndo.test`, `ReplacedReview.test` y `useCopyPlaylistEdits.test`.
- [ ] **Step 5: Commit** `Let ⌘Z walk back through removals, playlists and tag edits in the order they were made`

### Task 2: El editor de cues deshace por orden de tiempo

**Files:** Modify `components/CuesSection.tsx` (~1024, 2223) y su test

**Interfaces — Consumes:** `nextStepAt`, `topActionAt(floor)`, `takeActionUndo(floor)` de la tarea 1.

- [ ] **Step 1: Tests que fallan.** «⌘Z in the editor never brings back what was done before it opened», «a cue added after Reviewed is undone before it», «Reviewed pressed after a cue is undone before the cue».
- [ ] **Step 2:** Verlos fallar.
- [ ] **Step 3: Implementar.** El editor guarda `openedAt = nextStepAt()` al montarse y al cambiar de pista. Lleva una pila de marcas a la par del historial del borrador, una por paso que ese historial gana y una menos por cada deshacer. ⌘Z gasta la acción si `topActionAt(openedAt)` es mayor que la última marca. Los guardados de Auto (`autoSaved`) llevan su marca igual. Editar un cue ya no tira la pila.
- [ ] **Step 4:** Controles en verde. **Step 5: Commit** `Keep ⌘Z in the cue editor to what was done since it opened`

### Task 3: La línea de la barra

**Files:**
- Create: `lib/actionLine.ts`, `lib/actionLine.test.ts`, `components/ActionLine.tsx`, `components/ActionLine.test.tsx`
- Modify: `components/Toolbar.tsx`, `App.tsx`, `docs/guia-diseno.md`, los ocho locales

**Interfaces — Produces:**
```ts
// lib/actionLine.ts
export type LineText = string | { key: string; values?: Record<string, unknown> }
export interface LineAction { label: LineText; run: () => void }
export interface LineMessage { text: LineText; tone: 'done' | 'plain' | 'warn'; action?: LineAction; testid?: string }
export interface LineFailure { key: string; text: LineText; detail?: string; action?: LineAction; onClose?: () => void; testid?: string }
export interface ActionLineStore {
  getState(): { message: (LineMessage & { id: number }) | null; failures: LineFailure[] }
  subscribe(fn: () => void): () => void
  say(message: LineMessage): () => void   // la función devuelta la quita si aún es la actual
  fail(failure: LineFailure): void        // misma key, se sustituye
  settle(key: string): void               // la operación salió bien, sin onClose
  close(key: string): void                // la ✕, llama a onClose
  announce(text: LineText): void          // solo para la región hablada
}
export function createActionLineStore(): ActionLineStore
export const ActionLineContext: React.Context<ActionLineStore>
export function useActionLine(): ActionLineStore // fuera del proveedor, fail escribe en console.error y el resto no hace nada
export function lineDuration(text: string): number // 6000, y 8000 si pasa de 60 letras
// components/ActionLine.tsx
export function ActionLine(props: { store: ActionLineStore }): React.JSX.Element | null
export function ActionLineAnnouncer(props: { store: ActionLineStore }): React.JSX.Element
```
Testids `action-line`, `action-line-action`, `action-line-failure`, `action-line-failures` (menú), `action-line-copy`, `action-line-close`, `action-line-live`.

- [ ] **Step 1: Tests que fallan.** Almacén: sustitución, clave repetida, `settle` sin `onClose`, `close` con él. Componente con reloj falso: «a message without an action leaves after 6 s, 8 s past 60 letters», «the clock stops under the pointer and the focus», «a message with an action never leaves on its own», «a failure shrinks to its mark and leaves the action pressable» (menú con texto completo, detalle y Copiar), «a failure stays until it is closed or settled», «two failures share one mark and the menu lists both», «one live region reads messages, failures and announcements».
- [ ] **Step 2:** Verlos fallar.
- [ ] **Step 3: Implementar.** Va la primera del grupo derecho de `Toolbar`, antes de `SweepsPill`. `text-xs`, sin caja, ✓ en `good` o la marca de `GRADE_MARK`. Acción con `SECONDARY_BUTTON_SMALL`, menú con `MENU_SURFACE`. Texto `truncate` con `min-w-0` y `Tooltip`; acción `shrink-0`. Fundido de 200 ms sin desplazamiento. `ActionLineAnnouncer` se monta una vez en App, fuera de la barra. Guía de diseño, sección «Dónde se dice cada cosa» con las cinco reglas del diseño y la pieza.
- [ ] **Step 4:** Controles en verde.
- [ ] **Step 5: Medir en la app compilada** a 1080, 1280 y 1440, claro y oscuro, en alemán e italiano, con una pastilla de cola, un trabajo en marcha y un Deshacer a la vez. Recortes a 3×. Nada se solapa, se sale ni se mueve. Si no cabe, se para y se informa con la captura.
- [ ] **Step 6: Commit** `Add a line in the toolbar that says the last thing done and keeps a failure until it is seen`

**Corrección tras medir (30/12, aprobada por Vicent).** La pastilla de la cola pasa a reloj y número, una sola para todos los programas (ver «La cola, en corto» en el diseño). Las tareas 4 y 8 parten de esa pastilla: donde dicen `RekordboxQueuePill` por programa, se entiende la parte de ese programa dentro de la pastilla única, y el editor de cues ampliado la dibuja solo con el suyo.

### Task 4: La línea en una sección a toda la ventana

**Files:** Modify `components/MaximizedSection.tsx`, `components/CuesSection.tsx` (~4259), `components/RekordboxQueuePill.tsx`, `App.tsx`, sus tests

**Interfaces — Consumes:** `ActionLine`, `useActionLine`. **Produces:** `MaximizedBarSlot`, contexto con `{ queuePill(program?: CueProgram): React.ReactNode }`, y `maximizedOpen: boolean` que la barra usa para no dibujar su `ActionLine`.

- [ ] **Step 1: Tests que fallan.** «a maximized section shows the line and the toolbar does not», «saving cues with rekordbox open shows its queue pill in the maximized editor», «the heading does not move when a message arrives».
- [ ] **Step 2:** Verlos fallar. **Step 3: Implementar** en el hueco `flex-1` de `maximized-heading` y en la misma fila del editor de cues ampliado. El título de la pista cede con `truncate`; el botón de reducir no se mueve. Fuera del editor de cues no hay pastilla de cola.
- [ ] **Step 4:** Controles en verde y recorte 3× a 1080 en alemán. **Step 5: Commit** `Show the toolbar's line and the queue inside a section that fills the window`

### Task 5: Deshacer y resultados pasan a la línea

**Files:** Modify `App.tsx`, `lib/toastContext.tsx`, `lib/importNotices.ts`, `components/Toolbar.tsx`, `components/ReplacedReview.tsx`, `hooks/useTrackProcessing.ts`, `useMetadataClipboard.ts`, `useMatchingEdit.ts`, `useMusicReview.ts`, `useCopyPlaylistEdits.ts`, `useRekordboxPlaylists.ts`, `useConfirmFlows.ts`, `useListReviewNotice.ts`, `components/ActivityPanel.tsx`, locales y tests

**Interfaces — Consumes:** tareas 1 y 3. **Produces:** `reportUndo(message, onUndo, opts?: { onSettle?: () => void; shortcut?: boolean; testid?: string }): () => void`, que apila el paso y lo dice en la línea con la misma acción.

- [ ] **Step 1: Tests que fallan,** uno por mensaje de «No se dice», «Línea de la barra, con Deshacer» y «Línea de la barra, sin acción» del diseño. Además «numbering tracks says one thing, with Undo», «pasting tags offers Undo», «a batch that empties the list says the count, the failures and Undo in one line», «undoing an automatic clear leaves ⌘Z on the last edit», «the bar does not repeat what BatchDoneLine says», «an undo the program refused says so and the next ⌘Z takes the step before».
- [ ] **Step 2:** Verlos fallar.
- [ ] **Step 3: Implementar.** `batchSummary` se dibuja dentro de `ActionLine` conservando los testids `batch-summary`, `batch-skipped-count` y `batch-failed-count`; se va a los 6 s si todo salió bien y si no, con la siguiente acción. ✓ de 1,5 s en el botón de copiar de Actividad. `trimDetecting` pasa a `SweepsPill` como `kind: 'trim'`.
- [ ] **Step 4:** Controles en verde.
- [ ] **Step 5: Commits,** uno por bloque: `Offer Undo in the toolbar's line`, `Say plain results in the toolbar's line`, `Stop confirming what the screen already shows`, `Fold the batch summary into the toolbar's line`

### Task 6: Lo que le pasó a una pista se lee en su fila y en su pie

**Files:** Modify `types.ts`, `hooks/useTrackProcessing.ts`, `hooks/useConfirmFlows.ts`, `App.tsx` (~2700-2870), `lib/batch.ts`, `lib/triage.ts`, `components/TrackList.tsx`, `components/ConvertFooter.tsx`, `components/VerifiedPopover.tsx`, locales y tests. Create `lib/trackOutcomes.ts` y su test.

**Interfaces — Produces:**
```ts
// lib/trackOutcomes.ts
export type OutcomeTone = 'bad' | 'warn' | 'neutral'
export interface TrackOutcome { key: string; tone: OutcomeTone; params?: Record<string, unknown>; detail?: string }
export function worstOutcome(outcomes: TrackOutcome[] | undefined): TrackOutcome | undefined // bad, warn, neutral; a igual tono, la primera
export function flagsRow(outcomes: TrackOutcome[] | undefined): boolean // algún bad o warn
// types.ts: TrackItem.outcomes?: TrackOutcome[]   lib/triage.ts: AttentionFilter gana 'outcomes'
```

- [ ] **Step 1: Tests que fallan.** Uno por fila de la tabla «La fila y el pie del editor». Además «the next conversion clears the notes», «the session does not keep them», «an unverified track with notes still opens the popover», «a selection does not detail notes», «the bar counts warnings and its button filters the list», «one track and a batch are told the same way», «clear after convert keeps a track with a warning and lets a neutral one go».
- [ ] **Step 2:** Verlos fallar.
- [ ] **Step 3: Implementar.** `leavesListAfterBatch` añade `&& !flagsRow(track.outcomes)`. La línea del resultado del pie sigue siendo una y no crece. Textos nuevos en dos partes, qué ha pasado (hasta 60 letras) y por qué.
- [ ] **Step 4:** Controles en verde y recortes 3× de fila y pie, en los ocho idiomas al ancho mínimo. **Step 5: Commits:** `Keep what happened to a track with the track`, `Keep a track that converted with a warning in the list`

### Task 7: Secciones, decks y ventanas dicen lo suyo

**Files:** Modify `components/MixDecks.tsx` y `hooks/useMixDecks.ts`, `components/QualitySection.tsx`, `components/CoverPicker.tsx`, `components/settings/StatsTab.tsx`, la vista de Copias, la sección «En tu biblioteca», `hooks/useLibraryCheckToast.ts`, la pantalla vacía en `App.tsx`, locales y tests

**Interfaces — Consumes:** `useActionLine().announce`, `fail`, `settle`.

- [ ] **Step 1: Tests que fallan,** uno por fila de «Su sección, su deck o su ventana». Además «the deck forgets the failure on the next load», «the other deck keeps playing», «a library that cannot be read is said in the section and in the bar, and both go when it reads», «a stats image that fails is said inside Settings».
- [ ] **Step 2:** Verlos fallar. **Step 3: Implementar.** Deck vacío con el título de la pista y el porqué, en el sitio del texto de deck vacío. Cada uno llama a `announce`. Los de sección usan el hueco que ya existe o lo reservan.
- [ ] **Step 4:** Controles en verde. **Step 5: Commits,** uno por sitio, con título `Say in <place> that …`

### Task 8: Pastillas

**Files:** Create `components/UpdatePill.tsx`, `components/NewTracksPill.tsx` y tests. Modify `components/RekordboxQueuePill.tsx`, `components/UsbExportPill.tsx`, `hooks/useRekordboxQueue.ts`, `useRekordboxEdits.ts`, `useAppNotifications.ts`, `useAppliesLaterToasts.ts`, `useUsbExportToasts.ts`, `lib/rekordboxQueueText.ts`, `App.tsx`, `components/Toolbar.tsx`, `docs/guia-diseno.md`, locales y tests

**Interfaces — Produces:** `RekordboxQueuePill` gana `notice?: QueueNotice`, `onCloseNotice(): void`, `onCloseProgram?(): void`, con `interface QueueNotice { tone: 'warn' | 'bad'; text: string; rows: { title: string; sub: string; action?: LineAction }[]; detail?: string }`.

- [ ] **Step 1: Tests que fallan.** Uno por fila de «Pastillas de la barra». Además «a refused change shows the pill with an empty queue», «Close now appears only for rekordbox, Traktor and Engine DJ», «Go to the cue lives in the pill's menu», «the new tracks offer waits until it is answered», «every save that waits leaves an entry in its queue» recorriendo quien llama a `askToApply`.
- [ ] **Step 2:** Verlos fallar. **Step 3: Implementar.** Si un camino anuncia `later` sin entrada en la cola, se arregla antes en su propio commit. La pastilla sale si hay elementos o `notice`. `UpdatePill` muestra la versión y Reiniciar, y sus fallos llevan Reintentar en su menú. Mismas medidas que `RekordboxQueuePill`.
- [ ] **Step 4:** Controles en verde. Se repite la medida de la tarea 3 con todas las pastillas a la vez. **Step 5: Commits,** uno por pastilla.

### Task 9: La última sesión, en la lista vacía

**Files:** Modify `hooks/useSessionPersistence.ts`, `App.tsx` (~9880), locales y tests

- [ ] **Step 1: Tests que fallan.** «the empty list offers the last session and keeps offering it», «loading a track takes the offer away», «pressing it does not open the file dialog», «the panel does not move when the offer arrives».
- [ ] **Step 2:** Verlos fallar. **Step 3: Implementar.** Botón `reopen-session`, hermano de `add-files` y nunca dentro, con palabra en acento y hueco reservado mientras se lee. Se quita el rechazo definitivo de la ✕ y lo que solo servía para él. La orden de ⌘K sigue.
- [ ] **Step 4:** Controles en verde. **Step 5: Commit** `Offer the last session in the empty list instead of a notice that expires`

### Task 10: Fallos y Actividad

**Files:** Modify `App.tsx`, `lib/actionLine.ts`, `hooks/useActivityLog.ts`, `lib/activityLog.ts`, `hooks/useCopyPlaylistEdits.ts`, el diálogo de confirmación, locales y tests

- [ ] **Step 1: Tests que fallan,** uno por clave de «Fallos en la línea de la barra». Además «a failure leaves its row in Activity with the technical detail», «a failure raised under an open modal is still there when it closes», «saving Settings again clears its failure», «a failed undo of a recording's cuts can be tried again from the line, and closing it lets its files go», «writeUnknown opens a dialog with the whole instruction».
- [ ] **Step 2:** Verlos fallar. **Step 3: Implementar.** `fail` y los `outcomes` con `bad` o `warn` escriben en Actividad por un único camino, `reportFailure`.
- [ ] **Step 4:** Controles en verde. **Step 5: Commit** `Keep every failure in the toolbar until it is seen, and in Activity with its detail`

### Task 11: Se borran los toasts

**Files:** Delete `components/ToastStack.tsx`, `lib/toastQueue.ts`, `lib/toastContext.tsx`, `lib/importNotices.ts` y sus tests, y los hooks que se queden vacíos. Modify `index.css`, `index.css.test.ts`, `lib/appStore.ts`, `hooks/useFocusTrap.ts` si `data-above-modals` se queda sin uso, los `data-toast-*`, locales, `docs/guia-diseno.md`, `docs/funcionalidades.md`

- [ ] **Step 1:** `grep -rniE "toast" apps/desktop/src/renderer/src` lista lo que queda. Todo mensaje que aún salga por ahí es un hueco de una tarea anterior y se arregla en ella, no se borra.
- [ ] **Step 2: Borrar.** El grep queda vacío.
- [ ] **Step 3:** Controles en verde con todos los tests del renderer, partidos en dos mitades, una detrás de otra.
- [ ] **Step 4: Commit** `Remove toasts from the app`
- [ ] **Step 5: Comprobar en la app compilada** los once casos de la maqueta en Lista, Reproductor y sección ampliada, a 1080, 1280 y 1440, en claro y oscuro, con recortes 3× y posiciones medidas antes y después de cada mensaje.

## Cierre

Revisión de toda la rama con `/code-review`. Después Vicent lo prueba. El merge a main local, con la suite entera una vez, espera a su visto bueno.
