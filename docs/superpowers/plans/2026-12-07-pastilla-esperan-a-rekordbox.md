# Pastilla «esperan a rekordbox» Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Una pastilla en la barra superior dice cuántas pistas dio de alta Surco en rekordbox y siguen sin analizar, y deja verlas y abrir rekordbox.

**Architecture:** El proceso main lleva un registro persistente de altas pendientes (`rekordbox-awaiting.json`), hermano de `rekordbox-provisional.json`. Se apunta cuando una escritura da de alta una pista, se limpia leyendo la colección al arrancar y al cerrarse rekordbox, y su estado viaja al renderer por un canal propio. El renderer pinta una pastilla de la familia de `RekordboxQueuePill` y un filtro de atención nuevo para «Ver pistas».

**Tech Stack:** Electron, React 19, TypeScript, TanStack Query, Tailwind v4, Vitest, better-sqlite3-multiple-ciphers, react-i18next.

**Spec:** `docs/superpowers/specs/2026-12-07-esperan-a-rekordbox-design.md` (Pieza 1). La Pieza 2 tiene su plan aparte, `2026-12-07-rejilla-surco-en-reproductor.md`.

## Global Constraints

- Todo se hace en el worktree `/Users/vicent/code/surco-esperan-rekordbox`, rama `esperan-a-rekordbox`. Nada de merge a main hasta que Vicent lo pruebe.
- Surco nunca abre rekordbox sin un clic del DJ. Ningún toast ni aviso nuevo.
- Solo rekordbox. Los otros programas no cambian.
- El registro empieza vacío y no se rellena hacia atrás.
- La pastilla desaparece con cero pendientes y nunca cambia de ancho por un estado de carga.
- Nada de trabajo en el arranque que bloquee el main más de 100 ms. La limpieza del registro va fuera del camino de arranque de la ventana.
- Textos en los ocho idiomas (`ca de en es fr it ja pt-BR`), con tuteo, sin guion largo ni dos puntos de explicación.
- Selectores de test con `data-testid`. TDD, viendo fallar cada test antes de implementar.
- Comentarios solo para explicar un porqué (norma del proyecto). En inglés, como el resto del código.
- Commits con `git add` de rutas exactas, nunca `-a`. Título descriptivo en inglés, sin cuerpo ni prefijos.
- Tests y builds pesados de uno en uno con `lockf /tmp/surco-heavy.lock <comando>`, desde `apps/desktop`, suite entera (`npx vitest run`), mirando el código de salida. En un worktree recién creado, `node -e "require('electron')"` antes de la primera suite.
- Tipos con los tres proyectos: `npx tsc -p tsconfig.web.json --noEmit`, `-p tsconfig.node.json`, `-p tsconfig.scenarios.json`. `npm run lint` sin avisos.
- Ningún test toca `~/Library`, `homedir()` ni la colección real. Bases de prueba temporales.
- No subir ningún namespace de caché de análisis.

## Review Focus

1. La pista se da de alta con rekordbox abierto (queda en cola) y la escritura real llega minutos después. El número tiene que subir cuando el alta se escribe, no antes ni nunca. Test en Task 2.
2. El DJ borra de rekordbox una pista pendiente, o cambia de colección en Ajustes. El registro no puede quedarse con entradas huérfanas que mantengan la pastilla viva. Test en Task 1.
3. `rekordbox-awaiting.json` corrupto o de otra versión. Surco arranca con el registro vacío y sin romper nada. Test en Task 1.
4. La colección no se puede leer (disco desconectado, rekordbox abierto). El registro no se vacía por error, solo se deja como estaba. Test en Task 1.
5. Número de cuatro cifras y textos largos (alemán, francés). La pastilla no empuja ni encoge a sus vecinas. Comprobación visual en Task 6.

## File Structure

- Create `apps/desktop/src/main/rekordboxAwaiting.ts`. El registro y su limpieza contra la colección.
- Create `apps/desktop/src/main/rekordboxAwaiting.test.ts`.
- Create `apps/desktop/src/main/rekordboxLaunch.ts` y su test. Lanzar rekordbox.
- Modify `apps/desktop/src/main/index.ts`. Crear el registro, apuntar altas, limpiar al cerrar y al arrancar, IPC.
- Modify `apps/desktop/src/shared/djApi.ts`, `apps/desktop/src/shared/types.ts`, `apps/desktop/src/preload/dj.ts`. Canal y tipos.
- Create `apps/desktop/src/renderer/src/hooks/useRekordboxAwaiting.ts`.
- Create `apps/desktop/src/renderer/src/components/RekordboxAwaitingPill.tsx` y su test.
- Modify `apps/desktop/src/renderer/src/lib/triage.ts`, `components/QualityFilterBar.tsx`, `lib/sessionView.ts`. Filtro `awaitingRekordbox`.
- Modify `apps/desktop/src/renderer/src/App.tsx`, `components/Toolbar.tsx`. Colocar la pastilla y cablear los botones.
- Modify `apps/desktop/src/renderer/src/i18n/locales/*.json`.

---

### Task 1: Registro de altas pendientes

**Files:**
- Create: `apps/desktop/src/main/rekordboxAwaiting.ts`
- Test: `apps/desktop/src/main/rekordboxAwaiting.test.ts`

**Interfaces:**
- Consumes: `QueueStore` de `./rekordboxQueue`, `withCollection` de `./rekordboxPlaylistsIpc`, `ProvisionalList['all']`.
- Produces:

```ts
export interface AwaitingState { tracks: number; withCues: number; paths: string[] }
export interface AwaitingList {
  add: (paths: string[]) => void
  state: () => AwaitingState
  // Drops the tracks rekordbox has analysed or no longer lists. A collection that cannot be
  // read leaves the list as it was.
  settle: () => void
}
export function createAwaitingList(deps: {
  store: QueueStore
  collection: () => string
  provisional: () => { contentId: string }[]
  onChange: (state: AwaitingState) => void
}): AwaitingList
```

El fichero guarda `{ version: 1, collection: string, paths: string[] }`. Una pista está analizada cuando su fila de `djmdContent` tiene `AnalysisDataPath` no vacío, la misma regla que `unanalysedIn`. `withCues` es el número de pendientes cuyo `contentId` está en `provisional()`.

- [ ] **Step 1: Tests que fallan.** Sobre una base temporal como la de `rekordboxProvisional.test.ts`:

```ts
it('counts a track Surco added until rekordbox analyses it')          // add → tracks 1; pon AnalysisDataPath; settle → tracks 0
it('forgets a track rekordbox no longer lists')                       // rb_local_deleted = 1 o fila borrada; settle → 0
it('keeps the list when the collection cannot be read')               // collection() devuelve ruta inexistente; settle → sigue 1
it('starts empty when the stored list is unreadable')                 // store.read() devuelve '{'; state().tracks === 0
it('starts empty when the stored list belongs to another collection') // collection distinta a la guardada
it('counts only waiting tracks as having cues')                       // provisional con un id pendiente y otro ajeno → withCues 1
it('does not count the same path twice')                              // add dos veces → 1
it('tells its listener on every change and not when nothing changed')
```

- [ ] **Step 2:** `lockf /tmp/surco-heavy.lock npx vitest run` desde `apps/desktop`. Esperado, fallan los ocho por módulo inexistente.
- [ ] **Step 3:** Implementar `createAwaitingList`. La búsqueda de la fila por ruta usa el mismo criterio que ya usa el proyecto para encontrar una pista de rekordbox por su fichero (`libraryTracksIn` en `libraryFileUse.ts`, que cubre `FolderPath` y `FileNameL` desfasado). No escribir una consulta por ruta nueva.
- [ ] **Step 4:** Suite entera en verde, código de salida 0.
- [ ] **Step 5:** Mutar a propósito (que `settle` vacíe la lista cuando la colección no se lee) y ver caer el test 3. Deshacer.
- [ ] **Step 6:** Commit `Keep a list of the tracks Surco added to rekordbox that it has not analysed yet`.

### Task 2: Cablear el registro en main

**Files:**
- Modify: `apps/desktop/src/main/index.ts` (junto a `provisionalCues`, línea ~958; `onClosed` de rekordbox, ~772; `autoMarker.afterFlush(outcome.added)`, ~2222; `queueSettled`, ~702)
- Modify: `apps/desktop/src/main/rekordboxPlaylistWrite.ts` (`writeTrack`, ~505), `apps/desktop/src/main/rekordboxQueueOps.ts` (`OpOutcome`)
- Modify: `apps/desktop/src/shared/djApi.ts`, `apps/desktop/src/shared/types.ts`, `apps/desktop/src/preload/dj.ts`, `apps/desktop/src/preload/dj.test.ts`, `apps/desktop/src/renderer/src/test/api.ts`
- Test: los de `rekordboxPlaylistWrite` y `preload/dj` que ya existen, ampliados

**Interfaces:**
- Consumes: `createAwaitingList` (Task 1).
- Produces: `OpOutcome.added?: true` cuando `writeTrack` insertó la fila (`plan.entry` era `undefined`). Canal `DJ_REKORDBOX_AWAITING_CHANGED = 'dj:rekordboxAwaitingChanged'`. En `window.api.dj`: `rekordboxAwaiting(): Promise<AwaitingState>` y `onRekordboxAwaitingChanged(cb: (s: AwaitingState) => void): () => void`. `AwaitingState` pasa a `shared/types.ts`.

Puntos donde se apunta un alta. Hay dos rutas y las dos cuentan.
1. Escritura inmediata de una tanda: donde hoy se llama `autoMarker.afterFlush(outcome.added)`, apuntar `outcome.added?.rekordbox`.
2. Escritura desde la cola: en `queueSettled`, para `program === 'rekordbox'` y resultado `applied`, apuntar las rutas de los `outcomes` con `added`.

Antes de implementar, comprobar leyendo el código si la ruta 2 ya pasa por la 1. Si pasa, apuntar solo en la 1 y decirlo en el commit. El registro deduplica, así que apuntar en las dos no rompe nada.

Limpieza. `awaiting.settle()` en `onClosed` de rekordbox y en `adjustProvisionalCuesOnLaunch` (solo si rekordbox no está abierto), que ya corre cuando el renderer tiene su cola y no en el camino de arranque. `alwaysWatch` de rekordbox añade `awaiting.state().tracks > 0`, para que el cierre se vea aunque la cola esté vacía.

- [ ] **Step 1: Tests que fallan.**

```ts
// rekordboxPlaylistWrite.test.ts
it('says a track op added the track when the collection did not have it')   // outcome.added === true
it('does not say so when the track was already in the collection')          // outcome.added === undefined
// preload/dj.test.ts, en la tabla de canales existente
['onRekordboxAwaitingChanged', DJ_REKORDBOX_AWAITING_CHANGED]
```

- [ ] **Step 2:** Suite, ver fallar los tres.
- [ ] **Step 3:** Implementar `added` en `writeTrack`, el canal, el handler `ipcMain.handle('dj:rekordboxAwaiting', …)`, el `broadcast` en `onChange` y los puntos de alta y limpieza de arriba.
- [ ] **Step 4:** Suite verde y los tres `tsc`.
- [ ] **Step 5:** Commit `Note each track written into rekordbox as waiting and settle the list when rekordbox closes`.

### Task 3: Abrir rekordbox

**Files:**
- Create: `apps/desktop/src/main/rekordboxLaunch.ts`
- Test: `apps/desktop/src/main/rekordboxLaunch.test.ts`
- Modify: `apps/desktop/src/main/index.ts`, `apps/desktop/src/preload/dj.ts`, `apps/desktop/src/renderer/src/test/api.ts`

**Interfaces:**
- Produces: `launchRekordbox(run?: typeof execFile-promisificado, platform?: NodeJS.Platform): Promise<boolean>`. En `window.api.dj`: `openRekordbox(): Promise<boolean>` y `rekordboxRunning(): Promise<boolean>` (este último sobre `DJ_PROCESSES.rekordbox.isRunning`, si no existe ya uno equivalente en el preload; si existe, usar ese).

- [ ] **Step 1: Medir antes de decidir.** En macOS, `mdfind "kMDItemCFBundleIdentifier == 'com.pioneerdj.rekordboxdj'"` y `ls /Applications | grep -i rekordbox`, sin abrir nada, para ver nombre de bundle e identificador cuando conviven rekordbox 6 y 7. Apuntar el resultado en el mensaje de la tarea. No lanzar rekordbox en esta tarea.
- [ ] **Step 2: Tests que fallan.**

```ts
it('asks macOS to open rekordbox by name')            // run llamado con 'open', ['-a', 'rekordbox']
it('answers false when the system cannot open it')    // run rechaza → false
it('never launches on its own')                       // importar el módulo no llama a run
```

- [ ] **Step 3:** Implementar. macOS con `open -a rekordbox` (o por identificador si el Step 1 muestra que el nombre es ambiguo). Windows no tiene medición hecha, así que `launchRekordbox` devuelve `false` en `win32` y el botón queda atenuado allí. Dejarlo dicho en un comentario de porqué y avisar a Vicent al cerrar la tarea.
- [ ] **Step 4:** Suite verde, `tsc` node.
- [ ] **Step 5:** Commit `Open rekordbox when the DJ asks for it`.

### Task 4: Filtro «Esperan a rekordbox»

**Files:**
- Modify: `apps/desktop/src/renderer/src/lib/triage.ts` (tipo de atención ~96, `TrackFacts` ~137, pestaña ~182, criba ~290)
- Modify: `apps/desktop/src/renderer/src/components/QualityFilterBar.tsx` (listas ~130 y ~140, icono ~175), `apps/desktop/src/renderer/src/lib/sessionView.ts` (~139)
- Create: `apps/desktop/src/renderer/src/hooks/useRekordboxAwaiting.ts`
- Modify: `apps/desktop/src/renderer/src/i18n/locales/*.json`
- Test: `apps/desktop/src/renderer/src/lib/triage.test.ts`

**Interfaces:**
- Consumes: `window.api.dj.rekordboxAwaiting`, `onRekordboxAwaitingChanged` (Task 2).
- Produces: modo de atención `'awaitingRekordbox'`, `TrackFacts.awaiting: (track: TrackItem) => boolean`, y `useRekordboxAwaiting(): AwaitingState` (lee una vez y se suscribe, con el mismo patrón que `useRekordboxQueue`).

El filtro solo existe en la pestaña rekordbox y solo se ofrece en la barra de filtros cuando hay pendientes. Texto del filtro en español «Esperan a rekordbox». Icono, el anillo discontinuo de la Task 5 si ya existe como componente, si no `Hourglass` como sus vecinos.

- [ ] **Step 1: Tests que fallan.**

```ts
it('keeps only the tracks Surco added that rekordbox has not analysed')  // awaiting(track) true/false
it('offers the filter on the rekordbox tab only')
it('leaves out a track rekordbox has not analysed that Surco never added')
```

- [ ] **Step 2:** Suite, ver fallar.
- [ ] **Step 3:** Implementar. `awaiting` compara la ruta de la pista con `AwaitingState.paths`.
- [ ] **Step 4:** Suite verde, `tsc` web.
- [ ] **Step 5:** Commit `Add a filter for the tracks waiting on rekordbox's analysis`.

### Task 5: La pastilla

**Files:**
- Create: `apps/desktop/src/renderer/src/components/RekordboxAwaitingPill.tsx`
- Test: `apps/desktop/src/renderer/src/components/RekordboxAwaitingPill.test.tsx`
- Modify: `apps/desktop/src/renderer/src/components/RowWave.tsx` (sacar el anillo `track-unanalyzed-mark` a un componente compartido, sin cambiar su aspecto ni su testid)
- Modify: `apps/desktop/src/renderer/src/i18n/locales/*.json`

**Interfaces:**
- Produces:

```tsx
export function RekordboxAwaitingPill(props: {
  state: AwaitingState
  running: boolean          // rekordbox abierto: el botón de abrir queda visible y atenuado
  canOpen: boolean          // false en plataformas sin lanzador
  onShow: () => void
  onOpen: () => void
}): React.JSX.Element | null
```

Estructura y clases, las de `RekordboxQueuePill.tsx` (botón con borde, desplegable `w-80`, cierre con Escape y clic fuera). `data-testid`: `rekordbox-awaiting-pill`, `rekordbox-awaiting-menu`, `rekordbox-awaiting-with-cues`, `rekordbox-awaiting-show`, `rekordbox-awaiting-open`.

Textos (clave `rekordboxAwaiting`, español; los otros siete idiomas traducidos con tuteo):

| Clave | Texto |
|---|---|
| `pill_one` / `pill_other` (aria-label) | «{{count}} pista espera a que rekordbox la analice» / «{{count}} pistas esperan a que rekordbox las analice» |
| `title_one` / `title_other` | «{{count}} pista sin analizar en rekordbox» / «{{count}} pistas sin analizar en rekordbox» |
| `withCues_one` / `withCues_other` | «{{count}} tiene cues puestos con la rejilla de Surco. Se ajustarán solos cuando rekordbox la analice.» / «{{count}} tienen cues puestos con la rejilla de Surco. Se ajustarán solos cuando rekordbox las analice.» |
| `show` | «Ver pistas» |
| `open` | «Abrir rekordbox» |

El número va con `tabular-nums` y la pastilla con ancho mínimo fijo, para que pasar de 9 a 10 no mueva a las vecinas más que un dígito.

- [ ] **Step 1: Tests que fallan.**

```tsx
it('is not there when no track waits')                              // tracks 0 → null
it('shows how many tracks wait')                                    // texto '12', aria-label con 12
it('opens on a click and closes on Escape and on a click outside')
it('says how many have cues, and nothing about cues when none do') // withCues 0 → sin testid with-cues
it('asks to show the tracks and closes')                            // onShow llamado, menú cerrado
it('asks to open rekordbox')                                        // onOpen llamado
it('keeps the open button there and dimmed while rekordbox is open') // aria-disabled, onOpen no llamado
it('closes when the last track stops waiting')
```

- [ ] **Step 2:** Suite, ver fallar.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Suite verde, `tsc` web, `npm run lint`.
- [ ] **Step 5:** Commit `Show the tracks waiting on rekordbox as a pill with their count`.

### Task 6: Colocarla en la barra y comprobar en la app

**Files:**
- Modify: `apps/desktop/src/renderer/src/App.tsx` (junto al `queuePill`, ~1402), `apps/desktop/src/renderer/src/components/Toolbar.tsx` (~320)
- Test: el de `App` o `Toolbar` que ya cubre `queuePill`

**Interfaces:**
- Consumes: `useRekordboxAwaiting` (Task 4), `RekordboxAwaitingPill` (Task 5), `window.api.dj.openRekordbox` y `rekordboxRunning` (Task 3).

La pastilla va antes de `queuePill`. «Ver pistas» cambia a la pestaña rekordbox y pone la atención `awaitingRekordbox`, por el mismo camino que usa hoy un comando de `lib/commands.ts` para cambiar de pestaña con filtro. `running` se consulta al abrir el desplegable, no en un intervalo.

- [ ] **Step 1: Test que falla.** `it('takes the DJ to the rekordbox tab with only the waiting tracks')`, con el api de test devolviendo dos pendientes.
- [ ] **Step 2:** Suite, ver fallar.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Suite verde, los tres `tsc`, `npm run lint`.
- [ ] **Step 5: En la app compilada.** Con el driver, perfil propio y una COPIA de `master.db` fuera de `~/Library` con pistas propias. Dar de alta dos pistas, ver la pastilla con «2», abrir el desplegable, «Ver pistas». Recorte 3× de la barra en `es`, `de` y `fr`, y con el registro forzado a 1 y a 1234 pistas, comprobando que ninguna vecina se mueve ni se encoge. La app de prueba no se activa ni cambia de escritorio. «Abrir rekordbox» no se pulsa en esta prueba, lo prueba Vicent.
- [ ] **Step 6:** Commit `Put the waiting pill in the toolbar and take Show tracks to rekordbox's tab`.
- [ ] **Step 7:** `/code-review` sobre la rama. No mergear. Avisar a Vicent de lo que queda por probar a mano (abrir rekordbox, que el número baje al cerrarlo) y de que en Windows el botón queda atenuado.
