# Borrar en Music sincroniza Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mover a la papelera una pista del tab de Apple Music la quita también de los programas DJ con la sincronización activa, luego de Music, y solo entonces tira el fichero.

**Architecture:** Un orquestador puro en main (`removeEverywhere.ts`) recorre los programas en `LIBRARY_ORDER`, después borra la entrada de Music y al final pregunta `holdsOf` y tira con `trashAsConfirmed`. Cada programa aporta un paso que recibe rutas y devuelve un resultado por ruta, construido en `libraryFlushes.ts` igual que `duplicateLibraryDeps`. `shell:trash` acepta un campo `music` opcional por fichero; con él, el fichero va por el orquestador.

**Tech Stack:** Electron, React 19, TypeScript, better-sqlite3 (rekordbox), sql.js (Engine), Vitest, Biome.

**Spec:** Decisiones de Vicent del 01/12 en este hilo, recogidas abajo. Memoria `borrar-en-music-sincroniza.md`.

## Decisiones (hacen de spec)

1. Borrar en el tab de Music quita la pista de rekordbox, Traktor, Engine DJ y VirtualDJ si tienen la sincronización activa. Sin aviso aparte; basta la confirmación del borrado.
2. Solo entradas que apuntan a ese mismo fichero, nunca por título.
3. Traktor y VirtualDJ: la entrada sale de la colección y de todas las playlists o listas.
4. rekordbox y Engine DJ: la pista sale de todas las playlists y la fila se queda (no está medido que borrar la fila sea seguro). En consecuencia el fichero se queda en disco y el diálogo lo dice como ya hace con `trashKeptListed`. Borrar la fila queda para después de las mediciones de la Tarea 10.
5. Serato no se escribe. Si lo usa, el fichero se queda.
6. Orden por fichero: programas DJ, Music, papelera. Si un programa sale `skipped` o `failed` para ese fichero, no se toca Music ni el fichero.
7. Las filas del tab de Music piden siempre confirmación, aunque el fichero sea recuperable, y no ofrecen Deshacer: Deshacer devolvería el fichero pero no las entradas.
8. Arreglo aparte en la misma rama: `applemusic:delete` (limpieza tras añadir otra versión) no tira un fichero que un programa DJ usa.

## Global Constraints

- Worktree `/Users/vicent/code/surco-borrar-sincroniza`, rama `borrar-sincroniza`. Las rutas cuelgan de `apps/desktop/`.
- NUNCA tocar bibliotecas reales: ni `~/Library/Pioneer`, ni la colección de Traktor, ni Engine, ni VirtualDJ, ni Music de Vicent. Los tests usan los fixtures temporales de cada programa. Nada de borrar ni mover rutas bajo `homedir()`, `$HOME` o `~/Library`.
- TDD estricto: ver el test fallar antes de implementar.
- Suite entera desde `apps/desktop` con `node ../../node_modules/vitest/vitest.mjs run src`, mirando el código de salida y `grep -E "Unhandled|Errors "`. Nunca filtrar por ruta desde la raíz.
- Tipos con los tres: `npx tsc -p tsconfig.web.json --noEmit`, `npx tsc -p tsconfig.node.json --noEmit`, `npx tsc -p tsconfig.scenarios.json --noEmit`. Lint con `npm run lint`.
- Comentarios solo para un porqué (CLAUDE.md de Surco).
- Si hay que invertir o borrar una aserción existente, parar y decir qué deja de hacer la app antes del commit.
- Sin textos nuevos visibles. Si hiciera falta alguno, en los 8 idiomas con tuteo, sin guion largo ni dos puntos.
- Un commit por tarea, título descriptivo en inglés, sin cuerpo ni prefijos, sin `--no-verify`, sin trailers.

## Tipos compartidos (Tarea 1 los crea, el resto los usa)

En `src/shared/types.ts`:

```ts
// What one DJ library did with a file the user threw away from the Music tab: its entry left
// the collection ('removed'), it left every playlist and the entry stays ('unlisted'), the
// library never had it ('none'), or nothing was written ('skipped' | 'failed').
export type LibraryRemoveOutcome = 'removed' | 'unlisted' | 'none' | 'skipped' | 'failed'

export interface MusicEntryRef {
  persistentId: string
}
```

En `src/main/removeEverywhere.ts`:

```ts
export type RemovalStep = (paths: string[]) => Promise<LibraryRemoveOutcome[]>
```

## Review Focus

- Pista del tab de Music que ningún programa DJ tiene. Debe salir de Music y llegar a la papelera igual que antes de este cambio (pasos devuelven `none`).
- Traktor abierto y el usuario no lo cierra. Ese fichero no sale de Music ni va a la papelera, y los demás de la selección siguen su camino.
- Misma canción en dos ficheros (AIFF en rekordbox, MP3 en Music). Solo se toca la entrada del fichero borrado.
- Ruta con acentos en NFD o a través de `~/Music/Music`. Un paso que no la encuentra devuelve `none` y `holdsOf` la sigue viendo, así que el fichero se queda; nunca se tira con una entrada viva.
- Selección mixta (filas de Music y sueltas). Las sueltas siguen exactamente el flujo de hoy, Deshacer incluido.

---

### Task 1: Traktor quita una entrada de la colección y de sus playlists

**Files:**
- Modify: `src/shared/types.ts` (tipos de arriba)
- Modify: `src/main/traktorNml.ts` (junto a `replaceDuplicateInNml`)
- Modify: `src/main/traktorNmlLibrary.ts` (junto a `replaceDuplicatesInCollection`)
- Test: `src/main/traktorNml.test.ts`, `src/main/traktorNmlLibrary.test.ts`

**Interfaces:**
- Produces: `removeFromNml(nml: string, loc: NmlLocation, bootVolume?: string): { nml: string; outcome: 'removed' | 'none' | 'failed' }` y `removeFromCollection(nmlPath: string, locs: NmlLocation[], session: SessionBackup): Promise<{ written: boolean; reason?: SyncResult['reason']; outcomes: LibraryRemoveOutcome[] }>`.

- [ ] **Step 1: Tests que fallan.** En `traktorNml.test.ts`, `describe('removeFromNml')`, con el fixture que ya usa `replaceDuplicateInNml`:
  - entrada en dos playlists: sale del `COLLECTION` (`ENTRIES` baja 1), sale de las dos playlists (`ENTRIES` de cada una baja 1), `outcome === 'removed'`, el resto del NML byte a byte igual.
  - ruta que no está: `outcome === 'none'`, `nml` idéntico.
  - dos entradas en la misma ruta, o `VOLUME` vacío con la entrada en otro volumen (mismo criterio que `elsewhere`): `outcome === 'failed'`, `nml` idéntico.
  - un `$` en el nombre del fichero no se expande.
  En `traktorNmlLibrary.test.ts`: Traktor abierto devuelve todo `skipped` sin escribir; escritura correcta pasa por `session.ensure` y `writeBackup` antes de escribir (mismo test que `replaceDuplicatesInCollection`).
- [ ] **Step 2:** Ejecutar y ver fallar.
- [ ] **Step 3: Implementar.** `removeFromNml` reutiliza `findEntries`, `at`, `keyOf`, `setCount`, `countOf`. Añadir a `rewritePlaylists` la posibilidad de soltar un key sin destino, o una función hermana `dropFromPlaylists(nml, keys)`; elegir la que no cambie el comportamiento de `rewritePlaylists`. `removeFromCollection` copia el esqueleto de `replaceDuplicatesInCollection`; `'removed'` que no llega a escribirse pasa a `'failed'` si `write-failed` y a `'skipped'` en otro caso.
- [ ] **Step 4:** Ejecutar la suite entera y los tres tsc.
- [ ] **Step 5: Commit** `Take a track out of the Traktor collection and every playlist that names its file`

### Task 2: VirtualDJ quita una canción de la base y de sus listas

**Files:**
- Create: `src/main/virtualdjRemove.ts`
- Modify: `src/main/virtualdjListsWrite.ts` (junto a `moveVirtualdjListRows`)
- Test: `src/main/virtualdjRemove.test.ts`, `src/main/virtualdjListsWrite.test.ts`

**Interfaces:**
- Produces: `removeVirtualdjSongs(paths: string[], deps: VirtualdjCommitDeps): Promise<LibraryRemoveOutcome[]>` y `dropVirtualdjListRows(paths: string[], deps: VirtualdjCommitDeps): Promise<VirtualdjCommit>`.

- [ ] **Step 1: Tests que fallan**, con `virtualdjFixtures/` copiado a un directorio temporal como en `virtualdjDuplicates.test.ts`:
  - canción presente y en dos listas: sale de `database.xml` y de las dos listas; resultado `'removed'`.
  - canción ausente: `'none'`, nada escrito.
  - VirtualDJ abierto (`virtualdjOpen` → true): todo `'skipped'`, nada escrito.
  - la base cambia durante la escritura (`commitVirtualdjDraft` → `'changed'` tres veces): todo `'skipped'`.
  - copia de seguridad (`sessionBackup`) llamada antes de escribir.
- [ ] **Step 2:** Ver fallar.
- [ ] **Step 3: Implementar** con `songIn` + `withVirtualdjSongRemoved` + `createVirtualdjDraft`/`commitVirtualdjDraft`, mismo bucle de `ATTEMPTS` que `replaceVirtualdjDuplicates`. Las listas después de la base, como allí. `dropVirtualdjListRows` copia `moveVirtualdjListRows` pero descarta las filas cuyo `virtualdjPathKey` está en `paths`. Si las listas fallan, `'failed'`.
- [ ] **Step 4:** Suite entera y tsc.
- [ ] **Step 5: Commit** `Take a song out of the VirtualDJ database and every list that holds its file`

### Task 3: rekordbox saca una pista de todas sus playlists

**Files:**
- Create: `src/main/rekordboxUnlist.ts`
- Modify: `src/main/rekordboxDuplicates.ts` (extraer el borrado con renumeración de `replace()` a una función exportada que usen los dos; sin cambio de comportamiento)
- Test: `src/main/rekordboxUnlist.test.ts`

**Interfaces:**
- Produces: `unlistRekordboxTracks(collectionPath: string, paths: string[], options?: ReplaceOptions): Promise<LibraryRemoveOutcome[]>`.

- [ ] **Step 1: Tests que fallan**, con `makeDb()` de `rekordboxDuplicates.test.ts` (moverlo a un fixture compartido si hace falta, sin tocar sus aserciones):
  - pista en dos playlists en las posiciones 2 y 1: salen las dos entradas, las demás quedan numeradas 1..n sin huecos, todas las filas tocadas llevan el mismo `rb_local_usn` nuevo; `djmdContent` y `djmdCue` intactos; resultado `'unlisted'`.
  - pista en la colección sin playlists: `'unlisted'` sin escribir nada.
  - pista ausente: `'none'`. Dos filas para la ruta (`isAmbiguous`): `'failed'`.
  - rekordbox abierto: `'skipped'`. `held()` verdadero: `'skipped'`.
  - `sessionBackup` y `writeBackup` antes de escribir; `rekordboxDuplicates.test.ts` sigue verde sin cambios.
- [ ] **Step 2:** Ver fallar.
- [ ] **Step 3: Implementar** con el mismo esqueleto que `writeReplaces` (checkpoint, backups, segunda comprobación de rekordbox abierto, una transacción, `stampPlaylists` de las playlists tocadas). Mapear las razones: `rekordbox-running`, `write-unknown` y `backup-failed` → `'skipped'`; el resto → `'failed'`.
- [ ] **Step 4:** Suite entera y tsc.
- [ ] **Step 5: Commit** `Take a track out of every rekordbox playlist while keeping its row and cues`

### Task 4: Engine DJ saca una pista de todas sus listas

**Files:**
- Create: `src/main/engineUnlist.ts`
- Modify: `src/main/engineDuplicates.ts` (extraer el borrado de una `PlaylistEntity` con su relink; sin cambio de comportamiento)
- Test: `src/main/engineUnlist.test.ts`

**Interfaces:**
- Produces: `unlistEngineTracks(libraryDir: string, paths: string[], options?: EngineDuplicateOptions): Promise<LibraryRemoveOutcome[]>`.

- [ ] **Step 1: Tests que fallan**, con `ENGINE_3_SCHEMA` y el helper `library()` de `engineDuplicates.test.ts`:
  - pista en mitad de una lista A→B→C: sale B y A apunta a C (`nextEntityId`); la fila `Track` sigue; `'unlisted'`.
  - pista en dos listas: sale de las dos.
  - ausente: `'none'`. Engine abierto: `'skipped'`.
  - backup antes de escribir; escritura a `m.db.surco-tmp` y `renameWithRetry`.
- [ ] **Step 2:** Ver fallar.
- [ ] **Step 3: Implementar** dentro de `withEngineDatabase`, con el ciclo de `writeEngineDuplicates`/`writeReplaces`.
- [ ] **Step 4:** Suite entera y tsc.
- [ ] **Step 5: Commit** `Take a track out of every Engine DJ playlist while keeping its row`

### Task 5: El orquestador: programas DJ, Music y papelera, por fichero

**Files:**
- Create: `src/main/removeEverywhere.ts`
- Test: `src/main/removeEverywhere.test.ts`

**Interfaces:**
- Consumes: `LibraryRemoveOutcome`, `MusicEntryRef`, `TrashHold`, `TrashOutcome`, `LIBRARY_ORDER` (exportarlo de `duplicateReplace.ts` o repetir `writableInOrder(['traktor','rekordbox','engine','virtualdj'])`; preferir exportarlo).
- Produces:

```ts
export interface RemoveEverywhereDeps {
  libraries: Partial<Record<WritableProgram, RemovalStep>>
  deleteMusic: (persistentId: string, location: string) => Promise<string | null>
  holds: (paths: string[]) => Promise<TrashHold[]>
  trash: (path: string, permanentConfirmed: boolean) => Promise<TrashOutcome>
  serial: <T>(task: () => Promise<T>) => Promise<T>
  warn: (message: string, error: unknown) => void
}
export function removeEverywhere(
  files: { path: string; permanentConfirmed: boolean; music: MusicEntryRef }[],
  deps: RemoveEverywhereDeps,
): Promise<TrashOutcome[]>
```

- [ ] **Step 1: Tests que fallan** (deps falsas, sin disco):
  - orden de llamadas: Traktor, rekordbox, Engine, VirtualDJ, `deleteMusic`, `holds`, `trash`.
  - solo se llama a los programas presentes en `libraries`.
  - un programa `'skipped'` o `'failed'` para un fichero: ese fichero no llama a `deleteMusic` ni a `trash` y sale `{ where: 'kept', held: 'listed' }`; otro fichero de la misma llamada sigue hasta la papelera.
  - un paso que lanza cuenta como `'failed'` para todos sus ficheros y llama a `warn`.
  - `deleteMusic` lanza (`applemusic-delete-mismatch` u otro): fichero `{ where: 'failed' }`, sin `trash`.
  - `deleteMusic` devuelve `null` (ya no estaba en Music): sigue a `holds` y `trash`.
  - `holds` dice `'listed'` (rekordbox con la fila, Serato): `{ where: 'kept', held: 'listed' }` sin `trash`.
  - todo libre: devuelve lo que diga `trash`, con `permanentConfirmed` pasado tal cual.
  - todo dentro de un solo `serial`.
- [ ] **Step 2:** Ver fallar.
- [ ] **Step 3: Implementar.** Los pasos reciben de una vez las rutas aún vivas, en orden; `holds` se pregunta una vez para todos los ficheros que llegan a ese punto.
- [ ] **Step 4:** Suite entera y tsc.
- [ ] **Step 5: Commit** `Remove a Music tab track from the DJ libraries and Music before its file goes to the trash`

### Task 6: Pasos por programa con sus diálogos y filas de Actividad

**Files:**
- Modify: `src/main/libraryFlushes.ts` (nueva `removalLibraryDeps` junto a `duplicateLibraryDeps`)
- Modify: `src/main/duplicateReplace.ts` o nuevo `src/main/removalSteps.ts` (envoltorios `traktorRemovalStep`, `virtualdjRemovalStep` hermanos de `traktorDuplicateStep` y `virtualdjDuplicateStep`)
- Test: `src/main/libraryFlushes.test.ts`, test del fichero de envoltorios

**Interfaces:**
- Consumes: Tareas 1 a 4.
- Produces: `removalLibraryDeps(host: LibraryHost, sessions: Sessions, rootLibraries: () => RootLibraries): Partial<Record<WritableProgram, RemovalStep>>`.

- [ ] **Step 1: Tests que fallan** en `libraryFlushes.test.ts`, con `SETTINGS`/`STATUS` como en el test de `duplicateLibraryDeps` (:719):
  - solo aparecen los programas con la sincronización activa y biblioteca encontrada.
  - colección de Traktor perdida (`collectionMissing`): paso que devuelve todo `'skipped'` con la fila `activity.traktorSyncCollectionMissing`.
  - Traktor abierto y el usuario no lo cierra: `showBlockedDialog`, `logKeptOpen`, todo `'skipped'`.
  - rekordbox y Engine pasan por `flushLibraryRepoints` (cierre, diálogo y fila de Actividad compartidos), como en `duplicateLibraryDeps`.
  - las sesiones (`sessions.<programa>.ensure`) se usan como copia del momento.
- [ ] **Step 2:** Ver fallar.
- [ ] **Step 3: Implementar** copiando la forma de `duplicateLibraryDeps`. Fila de Actividad: reutilizar `activity.traktorSync` / `activity.virtualdjSync` con los `detailKey` existentes; si hace falta uno nuevo para «quitada», crearlo en los 8 idiomas.
- [ ] **Step 4:** Suite entera y tsc.
- [ ] **Step 5: Commit** `Build the library steps a Music tab removal runs, with the same prompts as a sync`

### Task 7: `shell:trash` acepta la entrada de Music y Music borra por ubicación

**Files:**
- Modify: `src/main/applemusic.ts` (`buildDeleteScript`, `deleteFromAppleMusic`)
- Modify: `src/main/shellIpc.ts` (`registerShellIpc`, `shell:trash`)
- Modify: `src/main/index.ts` (pasar las deps nuevas)
- Modify: `src/scenarios/fakeMusic.ts`, `src/scenarios/harness.tsx` si su firma cambia
- Test: `src/main/applemusic.test.ts`, `src/main/shellIpc.test.ts`

**Interfaces:**
- Consumes: `removeEverywhere`, `removalLibraryDeps`.
- Produces: `deleteFromAppleMusic(persistentId: string, expectedLabel: string | null, location?: string)`; con `null` el script no compara el título y exige `location`. `shell:trash` acepta por fichero `music?: { persistentId: string }`. `registerShellIpc` recibe un quinto parámetro `removal?: { steps: () => Partial<Record<WritableProgram, RemovalStep>>; deleteMusic: RemoveEverywhereDeps['deleteMusic']; serial: RemoveEverywhereDeps['serial'] }` (ausente fuera de macOS).

- [ ] **Step 1: Tests que fallan.**
  - `buildDeleteScript(pid, null, '/a/b.mp3')` no contiene la comparación `artist ... & " - " & name` y sí la de `loc`.
  - `shell:trash` con un fichero con `music`: no llama a `holdsOf` antes, llama a `removeEverywhere` con ese fichero, `holds` y `trashAsConfirmed`; los ficheros sin `music` de la misma llamada siguen el camino de hoy; el resultado vuelve en el orden de entrada.
  - fichero con `music` fuera del allowlist (`mediaAccess`): `{ where: 'failed' }` sin tocar nada.
  - sin `removal` (Windows): un fichero con `music` sigue el camino de hoy.
- [ ] **Step 2:** Ver fallar.
- [ ] **Step 3: Implementar.** En `index.ts`, `deleteMusic` va por `appleMusicLimiter.run(() => deleteFromAppleMusic(pid, null, location))` y `serial` es `serialLibraryFlush`.
- [ ] **Step 4:** Suite entera y tsc.
- [ ] **Step 5: Commit** `Send a Music tab file to the trash through its DJ libraries and Music entry`

### Task 8: El renderer manda las filas de Music por el camino nuevo

**Files:**
- Modify: `src/renderer/src/hooks/useConfirmFlows.ts` (`askTrash`, `trashAll`)
- Modify: `src/preload/api.ts`, `src/preload/index.ts` (tipo de `trashFiles`)
- Modify: `src/renderer/src/test/api.ts` si hace falta
- Test: `src/renderer/src/hooks/useConfirmFlows.test.tsx`

**Interfaces:**
- Consumes: `shell:trash` con `music`.

- [ ] **Step 1: Tests que fallan.** Una fila es «de Music» si `fromAppleMusic && musicPersistentId`.
  - fila de Music: `trashHolds` no se le pregunta y no sale como retenida de antemano; se abre el diálogo aunque el fichero sea recuperable; al confirmar, `trashFiles` recibe `{ path, permanentConfirmed, music: { persistentId } }`.
  - fila de Music que vuelve `kept`: se informa como hoy (`reportKept`) y la fila se queda en la lista.
  - fila de Music que vuelve `surco`: no se ofrece Deshacer para ella.
  - selección mixta: la fila suelta sigue con `trashHolds`, sin `music` y con Deshacer; el diálogo cuenta las dos.
  - selección solo de filas sueltas recuperables: sigue sin diálogo (comportamiento de hoy intacto).
  - Decisión de Vicent del 01/12 (2ª parte): en el tab de Apple Music el menú contextual de una pista tiene UN solo ítem destructivo, «Eliminar» (`data-testid="track-menu-delete"`), en lugar de «Quitar de Surco» (`track-menu-remove`) y «Mover a la papelera» (`track-menu-trash`). Hace el camino completo de arriba. En los demás tabs siguen los dos ítems como hoy. Test: con `browser.source === 'appleMusic'` el menú tiene `track-menu-delete` y no tiene `track-menu-remove` ni `track-menu-trash`; en otro tab, al revés.
  - Mismo criterio para el teclado y ⌘K con el tab de Music activo: los comandos `remove` y `trash-selected` (sobre la selección) no quitan solo la fila; van a «Eliminar» (con su diálogo). Test por comando.
  - `remove-all` («Vaciar», `askClearAll`) NO cambia: sigue quitando solo filas de la lista de Surco, sin preguntar, también en el tab de Music. Test: en el tab de Music, Vaciar no llama a `trashFiles` ni a nada de Music o programas DJ. Mandarlo a «Eliminar» tiraría toda la biblioteca visible.
  - «Eliminar» en los 8 idiomas con tuteo (reutilizar una clave existente si ya dice exactamente eso).
- [ ] **Step 2:** Ver fallar.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4:** Suite entera, tsc y lint.
- [ ] **Step 5: Commit** `Ask before trashing a Music tab track and send it through its libraries`

### Task 9: La limpieza tras añadir otra versión no tira un fichero que un programa DJ usa

**Files:**
- Modify: `src/main/appleMusicIpc.ts` (`applemusic:delete`)
- Modify: `src/main/index.ts` (pasar `libraryHolds`)
- Test: `src/main/appleMusicIpc.test.ts`

- [ ] **Step 1: Test que falla.** `applemusic:delete` con una ubicación que `libraryHolds` da como `'listed'` o `'unverified'`: borra la entrada de Music, NO llama a `trashRecoverably` y devuelve `{ outcome: 'deleted', location: undefined }`. Con `false`, sigue tirándolo como hoy.
- [ ] **Step 2:** Ver fallar.
- [ ] **Step 3: Implementar.** El renderer ya pasa entonces ese fichero por `trashHolds` en `trashFiles(undefined)`, que lo retiene y lo dice.
- [ ] **Step 4:** Suite entera y tsc.
- [ ] **Step 5: Commit** `Keep the old Music copy's file when a DJ library still lists it`

### Task 10: Pruebas de verdad (las hace el controlador, no un subagente)

- [ ] **Step 1:** Escenario del harness (`src/scenarios/`) de punta a punta con `fakeMusic` y Traktor de prueba: borrar desde el tab de Music una pista que está en una playlist de Traktor; la entrada sale del NML de prueba, de Music falsa, y el fichero va a la papelera.
- [ ] **Step 2:** Preparar para Vicent un script de medición de rekordbox (marcar o borrar la fila de una pista suya de prueba con copia antes, y cómo deshacerlo) y otro de Engine DJ (borrar la fila `Track` en su biblioteca de pruebas). No ejecutarlos. Sus resultados deciden si `unlist` pasa a `removed` en otra rama.
- [ ] **Step 3:** `/code-review` sobre la rama, arreglar lo que salga, suite entera, tsc, lint de escritorio y web, `tsc --build` y build web sobre el resultado.
- [ ] **Step 4:** Prueba en la app con el driver, con Traktor de prueba y una pista desechable añadida a Music para la prueba, solo con el visto bueno de Vicent para tocar su Music.
