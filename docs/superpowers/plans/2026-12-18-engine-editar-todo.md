# Engine DJ: editar todo desde Surco — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Desde Surco se borran, renombran y mueven playlists y smart lists de Engine DJ, y se quitan y reordenan pistas de sus playlists, escribiendo exactamente lo que escribe Engine.

**Architecture:** Toda escritura va por `applyEngineEdit` (`src/main/engineEdits.ts`), que corre sobre una copia sql.js de `m.db` con los triggers de Engine dentro y la sustituye entera (`engineCuesWrite.ts`). Un módulo puro nuevo (`engineSiblings.ts`) calcula el orden mezclado de playlists y smart lists de un padre y vuelve a escribir los punteros de las smart lists, y lo usan tanto el lector como los escritores. La interfaz ya existe: cada tarea añade su `kind` a `SOURCE_PROGRAMS.engine.edit.kinds` en el mismo commit que su escritor.

**Tech Stack:** Electron main (TypeScript), better-sqlite3 (lectura), sql.js (escritura), React renderer, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-18-engine-editar-todo-design.md`. Lo medido manda sobre la spec: ver «Medido en Engine 5.3» abajo.

## Global Constraints

- Ejecutar vitest desde `apps/desktop` con `node /Users/vicent/code/surco/node_modules/vitest/vitest.mjs run <fichero>` (el worktree no tiene node_modules). La suite entera, `tsc` y los builds van con `lockf /tmp/surco-heavy.lock caffeinate -dims …`.
- Comprobación de tipos con los tres proyectos: `npx tsc -p tsconfig.web.json --noEmit`, `npx tsc -p tsconfig.node.json --noEmit`, `npx tsc -p tsconfig.scenarios.json --noEmit`.
- Lint: `npx biome check <ficheros>`.
- Comentarios solo para explicar por qué (regla de Engine, orden de escritura). Nada de comentarios que repitan el código.
- Commits con título descriptivo en inglés, sin cuerpo, sin prefijos ni trailers. `git add` con la ruta exacta de cada fichero, nunca `-a`.
- Antes de invertir o borrar una aserción de un test existente, avisar a Vicent de qué deja de hacer la app. El ejecutor se para y lo pregunta.
- Nunca tocar `~/Music/Engine Library` ni rutas de `$HOME` desde los tests. Solo fixtures temporales (`enginePlaylistsFixture.ts`, `mkdtemp`).
- Las operaciones nuevas solo escriben en bibliotecas con `Information.schemaVersionMajor >= 3`, que es el esquema medido (3.0.2). En las demás se rechazan con `{ applied: false, reason: 'read-only' }`. Crear, añadir y borrar playlists siguen como hoy. *Desviación de la spec:* la interfaz no sabe el esquema, así que ofrece la operación y es main quien la rechaza.
- `lastEditTime` se escribe en UTC, `'YYYY-MM-DD HH:MM:SS'`.

## Medido en Engine 5.3 (18/12, biblioteca restaurada idéntica)

- `Smartlist.nextPlaylistPath` es la ruta de la playlist que va justo detrás de la smart list. `nextListUuid` es la smart list que va detrás. Si los dos son `''`, va al final del padre. Las rutas son títulos desde la raíz terminados en `;` y cuentan también las playlists ocultas (`isPersisted = 0`).
- Renombrar una playlist cambia su `title` y su `lastEditTime`, y en cada smart list de debajo reescribe el prefijo de `parentPlaylistPath` y de `nextPlaylistPath`. Renombrar una smart list solo cambia su `title`.
- Mover una playlist cambia `parentListId` y su sitio en la cadena `nextListId`, y pone `lastEditTime` a la movida. Si cambia de padre, también al padre nuevo, salvo que sea la raíz. La carpeta vieja se recuenta, porque `membershipReference` baja y la fila sale si llega a 0. La nueva gana al final de su cadena las filas que le faltan.
- Mover una smart list cambia `parentPlaylistPath` y sus punteros. Borrarla es un `DELETE`, y la anterior hereda su puntero.
- Una smart list que apunta a una playlist que se mueve o se borra pasa a apuntar a lo que la seguía en el orden mezclado. Eso es la siguiente playlist de la cadena cruda, aunque esté oculta. Si no hay ninguna, es la primera smart list del final.
- Reordenar pistas solo cambia `nextEntityId` y el `lastEditTime` de la playlist. Quitar una pista es un `DELETE` de la fila (el trigger recose la cadena) más el recuento de las carpetas de encima. El `lastEditTime` de la carpeta no cambia.
- Borrar una playlist no pide confirmación en Engine. Se lleva sus hijas (eso lo hace un trigger) y las smart lists de debajo, y las carpetas de encima se recuentan.
- Engine no tiene «crear carpeta». Por eso **el objetivo 6 de la spec se cae** y `folders: false` se queda (decisión acordada en la spec).

## Review Focus

1. **Playlists ocultas (`isPersisted = 0`) entre las visibles.** Son parte de la cadena y de las rutas. Mover o borrar junto a ellas no debe romper su enlace ni dejar a una smart list apuntando a una ruta que ya no existe. Se cubre en la tarea 1 (lector) y en la tarea 6 (mover).
2. **Nombre repetido en el mismo padre.** Engine tiene `UNIQUE(title, parentListId)` y `UNIQUE(title, parentPlaylistPath)`. Renombrar o mover sobre un nombre que ya existe da `bad-name` y no `write-failed`. Tareas 5 y 6.
3. **Mover una carpeta dentro de sí misma o de una de sus hijas.** Se rechaza como `stale`. Tarea 6.
4. **La última playlist borrada o movida cuando hay smart lists al final.** El puntero pasa a la primera smart list del final, sin chocar con la restricción `UNIQUE(parentPlaylistPath, nextPlaylistPath, nextListUuid)`. Tareas 3 y 6.
5. **Una carpeta con hijas que también tiene pistas propias.** No se quitan ni se reordenan sus pistas (`read-only`), porque sus filas incluyen las de las hijas. Tarea 4.

---

### Tarea 1: orden mezclado de playlists y smart lists (lector)

**Files:**
- Create: `src/main/engineSiblings.ts`
- Test: `src/main/engineSiblings.test.ts`
- Modify: `src/main/enginePlaylists.ts` (`smartListsByParent`, `readEngineTree`)
- Test: `src/main/enginePlaylists.test.ts`

**Interfaces:**
- Produces:
  - `type EngineSibling = { list: number } | { smart: string }`
  - `interface ChainedList { id: number; path: string }`, que es una playlist del padre en orden de cadena, ocultas incluidas, con su ruta completa (`'Bases;Sub;'`).
  - `interface PointedSmart { id: string; nextPath: string; nextUuid: string }`
  - `mergeSiblings(lists: ChainedList[], smart: PointedSmart[]): EngineSibling[]`. Cada grupo de smart lists encadenadas por `nextUuid` va justo delante de la playlist a la que apunta la última del grupo (`nextPath`). Los grupos con `''` van al final. Si una smart list apunta a una ruta que no es de este padre, va al final. Dentro de cada grupo se respeta el orden de la cadena y se usa `chainOrder` contra ciclos.
  - `smartPointers(order: EngineSibling[], pathOf: (list: number) => string): Map<string, { nextPlaylistPath: string; nextListUuid: string }>`. Para cada smart list, mira lo que tiene detrás en `order`: una playlist da `{ nextPlaylistPath: pathOf(id), nextListUuid: '' }`, una smart list da `{ '', uuid }` y nada da `{ '', '' }`.

- [ ] **Step 1: tests de `engineSiblings`.** `engineSiblings.test.ts` lleva estos casos:
  - `mergeSiblings` pone `{smart:'s'}` delante de `{list:2}` cuando `s.nextPath` es la ruta de 2.
  - Una cadena `a→b` con `b.nextPath` = ruta de 2 da `[list1, smart a, smart b, list2]`.
  - Las de `''` van detrás de todas las playlists.
  - Una smart list que apunta a una playlist oculta queda delante de ella.
  - `smartPointers` es la inversa: `mergeSiblings(lists, smart)` seguido de `smartPointers` devuelve los punteros de entrada para los tres casos medidos (`'Canta;25;'`, uuid y `''`).
- [ ] **Step 2:** ejecutar `…/vitest.mjs run src/main/engineSiblings.test.ts`. Debe dar FAIL porque el módulo no existe.
- [ ] **Step 3:** implementar `engineSiblings.ts`, que es puro y no importa ninguna base de datos.
- [ ] **Step 4:** el test pasa.
- [ ] **Step 5: test del lector.** En `enginePlaylists.test.ts`, describe `readEngineTree with smart lists`, añadir `places a smart list Engine put between playlists before the playlist it points to, as Engine shows it`. Fixture: padre `Canta` con playlists `2K`, `25` y `All`, y una smart list con `nextPlaylistPath: 'Canta;25;'`. Se espera el orden de hijos `2K, smart, 25, All`. Añadir también `keeps a smart list pointing at a hidden playlist where Engine shows it`, con una oculta (`isPersisted: 0`) entre `2K` y `All` como destino: se espera `2K, smart, All`. Si `library()` del test no admite `isPersisted` ni `nextPlaylistPath`, añadirlos en `enginePlaylistsFixture.ts`.
- [ ] **Step 6:** FAIL, porque hoy van al final.
- [ ] **Step 7:** `readEngineTree` lee los hijos de cada padre en orden de cadena, ocultas incluidas, para construir `ChainedList`. Ordena con `mergeSiblings` y después quita las ocultas. Se mantienen la regla de la carpeta de la tarea 0 (`1f86c345b`) y la regla de «hermanas detrás de una playlist con pistas».
- [ ] **Step 8:** pasa todo `enginePlaylists.test.ts` y también `engineReads.test.ts`, `engineUsbExport.test.ts` y `engineUsbDb.test.ts`.
- [ ] **Step 9: commit** `Place Engine smart lists where Engine keeps them among playlists`.

### Tarea 2: `lastEditTime` en UTC

**Files:** Modify `src/main/engineEdits.ts` (`editTime`). Test: `src/main/engineEdits.test.ts`.

- [ ] **Step 1:** test `stamps a new Engine playlist with UTC time, as Engine itself does`: crear una playlist con `now = new Date('2026-12-18T23:30:00Z')` y esperar `lastEditTime = '2026-12-18 23:30:00'`. Este Mac está en Europe/Madrid, así que en hora local la fecha caería en otro día y el test falla.
- [ ] **Step 2:** FAIL (escribe '2026-12-19 00:30:00').
- [ ] **Step 3:** `editTime(now: Date): string` usa los `getUTC*`.
- [ ] **Step 4:** PASS.
- [ ] **Step 5: commit** `Stamp Engine lists with UTC edit times, as Engine does`.

### Tarea 3: borrar smart lists y no dejarlas huérfanas

**Files:** Modify `src/main/engineEdits.ts`, `src/renderer/src/components/SourceTree.tsx` (`smartEditable`). Tests: `src/main/engineEdits.test.ts`, `src/renderer/src/components/SourceTree.test.tsx`.

**Interfaces:**
- Consumes: `mergeSiblings` y `smartPointers` (tarea 1).
- Produces, en `engineEdits.ts`:
  - `pathOfList(db: Database, id: number): string`. Devuelve la ruta de títulos con `;` final, y `''` para la raíz.
  - `rewriteSmartPointers(db: Database, parent: number): void`. Lee los hermanos del padre con sql.js, ocultas incluidas, aplica `mergeSiblings` y escribe los `smartPointers` resultantes. Antes de escribir pone a `NULL` los punteros del padre, para que la restricción `UNIQUE` no salte a mitad de la escritura.
  - `schemaMeasured(db: Database): boolean`. Devuelve `schemaVersionMajor >= 3`.
  - Las tareas 4 a 6 lo reutilizan.

- [ ] **Step 1: tests en `engineEdits.test.ts`.**
  - `deletes an Engine smart list and hands its place to the one before it`. Con `a→b→c`, borrar `b` deja `a.nextListUuid = c`.
  - `deletes the smart lists under a deleted Engine folder, as Engine does`. Al borrar `Bases`, sus filas de `Smartlist` con `parentPlaylistPath` que empieza por `'Bases;'` desaparecen.
  - `repoints a smart list at what followed a deleted playlist`. Hay dos casos: el siguiente en la cadena (que puede estar oculto) y, si es el último, la primera smart list del final (medido: `''` + `nextListUuid` de esa smart list).
  - `refuses a delete of a smart list in a library older than the measured schema`, con `schemaVersionMajor = 2`, da `read-only`.
- [ ] **Step 2: avisar a Vicent.** El `it.each` existente `refuses %s on an Engine smart list as read-only` pierde el caso `its delete`. Avisar antes de cambiarlo y mover ese caso a los tests nuevos.
- [ ] **Step 3:** FAIL.
- [ ] **Step 4: implementar.**
  - `touchesSmartList` deja pasar `delete`.
  - `remove` ramifica según sea smart list o playlist. Una smart list se borra con `DELETE`, después se llama a `rewriteSmartPointers` de su padre y se pone su `lastEditTime`. Una playlist borra también las filas de `Smartlist` bajo su ruta y luego llama a `rewriteSmartPointers(parent)`.
  - El orden mezclado del padre se lee **antes** de borrar, y los punteros se escriben con la fila ya fuera.
- [ ] **Step 5:** en `SourceTree.tsx`, una smart list de Engine ya no queda fuera del menú, que ofrece Borrar. En `SourceTree.test.tsx`, test `offers Delete on an Engine smart list`, usando `data-testid`.
- [ ] **Step 6:** PASS en `engineEdits.test.ts`, `engineCuesWrite.test.ts` y `SourceTree.test.tsx`.
- [ ] **Step 7: commit** `Delete Engine smart lists, and the ones under a deleted folder`.

### Tarea 4: quitar y reordenar pistas

**Files:** Modify `src/main/enginePlaylists.ts` (`readPlaylistRows` y `readEnginePlaylist`, que pasan a dar `linkId`), `src/main/engineEdits.ts` y `src/renderer/src/lib/sourcePrograms.ts` (`kinds`). Tests: `src/main/enginePlaylists.test.ts` y `src/main/engineEdits.test.ts`.

**Interfaces:**
- Produces: cada fila de una playlist de Engine lleva `linkId = String(PlaylistEntity.id)`. Las de smart lists, Recently added y All tracks no lo llevan.

- [ ] **Step 1: tests.**
  - `names each Engine playlist row by its PlaylistEntity id, so edits can point at it`.
  - En `engineEdits.test.ts`:
    - `takes a track out of an Engine playlist and out of the folders above when no other list there holds it`. Comprueba `membershipReference` y que la fila de la carpeta sale cuando llega a 0.
    - `reorders an Engine playlist by relinking nextEntityId only`. Las filas son las mismas ids, la cadena tiene el orden pedido y la playlist lleva `lastEditTime`.
    - `moves rows before another row`.
    - `refuses to reorder or take tracks out of an Engine folder, whose rows are its lists'`, que da `read-only`.
- [ ] **Step 2: avisar a Vicent.** El test existente `a reorder of a playlist, since Engine has no writer for the order of its rows` deja de valer. Hay que avisar antes de quitarlo.
- [ ] **Step 3:** FAIL.
- [ ] **Step 4: implementar.**
  - `removeRows(db, edit)`: `DELETE` de cada fila (los triggers recosen), `recountFolder` de cada `foldersAbove` por cada pista quitada y `lastEditTime` de la playlist.
  - `relinkRows(db, listId, order: number[])`: reescribe `nextEntityId` para que la cadena siga `order`, con `0` al final. Para no chocar con el índice, primero pone las filas a valores negativos.
  - `move` y `reorder` calculan el orden final igual que lo hace el lector de reordenación de rekordbox (`rekordboxPlaylistWrite.ts:770-790`), sobre la cadena actual.
  - Se añaden `'remove', 'move', 'reorder'` a `kinds`.
- [ ] **Step 5:** PASS, más `src/renderer/src/lib/playlistView.test.ts`.
- [ ] **Step 6: commit** `Take tracks out of Engine playlists and reorder them`.

### Tarea 5: renombrar

**Files:** Modify `src/main/engineEdits.ts` y `sourcePrograms.ts` (`'rename'`). Tests: `engineEdits.test.ts`, `SourceTree.test.tsx`.

- [ ] **Step 1: tests.**
  - `renames an Engine playlist and rewrites the path of every smart list under it, in both pointers`. Fixture medido: `Cantaditas` pasa a `Canta`, y `'Cantaditas;'` / `'Cantaditas;25;'` pasan a `'Canta;'` / `'Canta;25;'`. También cuenta un nivel más abajo: `'Cantaditas;Sub;'` pasa a `'Canta;Sub;'`.
  - `renames an Engine smart list without touching its edit time`.
  - `refuses a name already taken in the same parent as bad-name`, en los dos tipos.
  - `refuses an empty name`, que da `bad-name`.
- [ ] **Step 2: avisar a Vicent.** Los tests `a rename, not written to Engine yet` y `its rename` en el `it.each` de smart list dejan de valer.
- [ ] **Step 3:** FAIL.
- [ ] **Step 4:** implementar `rename`, con `name.trim()`. Para las smart lists, se reescribe el prefijo en las que tienen `parentPlaylistPath LIKE old || '%'` y en las que tienen `nextPlaylistPath LIKE old || '%'`, usando `substr` y no `LIKE` con comodines del título.
- [ ] **Step 5:** el menú ofrece Renombrar en las smart lists de Engine. Se añade `'rename'` a `kinds`.
- [ ] **Step 6:** PASS.
- [ ] **Step 7: commit** `Rename Engine playlists and smart lists`.

### Tarea 6: mover en el árbol

**Files:** Modify `src/main/engineEdits.ts`, `SourceTree.tsx` (arrastrar smart lists de Engine; no soltar dentro de una smart list) y `sourcePrograms.ts` (`'moveNode'`). Tests: `engineEdits.test.ts`, `SourceTree.test.tsx`.

**Interfaces:**
- Consumes: `pathOfList`, `rewriteSmartPointers` y `mergeSiblings`.
- `moveNode.beforeId` es el id de un hermano visible del padre de destino, playlist o `engine-smart:…`, o bien `null` para el final. La posición se resuelve sobre el orden mezclado del destino, ocultas incluidas: justo delante de `beforeId`.

- [ ] **Step 1: tests.**
  - `moves an Engine playlist into another folder: chain, parent, edit times and both folders' counts, as Engine wrote them`. Recrea en un fixture el caso medido de `House` dentro de `Bases2`, con sus filas añadidas con ref 1 y las de la carpeta vieja recontadas.
  - `reorders an Engine playlist among its siblings, stamping only the moved list`.
  - `moves an Engine playlist between two smart lists`. La smart list que la precede pasa a apuntarle.
  - `carries the smart lists under a moved playlist to its new path`.
  - `repoints a smart list that pointed at a moved playlist at what followed it`.
  - `moves an Engine smart list to another folder and among playlists`. Comprueba `parentPlaylistPath` y los punteros en los dos padres.
  - `refuses a move into the moved list itself or below it as stale`.
  - `refuses a move into a playlist with tracks and no children as read-only`, igual que `create`.
  - `refuses a name already taken in the destination as bad-name`.
- [ ] **Step 2: avisar a Vicent.** Los tests `a move of a list, not written to Engine yet` e `its move` dejan de valer.
- [ ] **Step 3:** FAIL.
- [ ] **Step 4: implementar `moveNode`.**
  - Leer el orden mezclado del padre viejo y del nuevo.
  - Para una playlist, en este orden:
    1. Sacarla de la cadena vieja: el anterior hereda su `nextListId`.
    2. Insertarla delante del siguiente playlist en el orden mezclado de destino. Es `0` si no hay ninguno detrás. Al actualizar, ojo con `UNIQUE(parentListId, nextListId)`: primero se suelta la fila.
    3. Reescribir el prefijo de las smart lists de debajo.
    4. Hacer el recuento: por cada pista del subárbol, `recountFolder` en las carpetas de encima vieja y nueva.
    5. Poner `lastEditTime` según lo medido.
    6. Llamar a `rewriteSmartPointers` en los dos padres.
  - Para una smart list: cambiar `parentPlaylistPath` y llamar a `rewriteSmartPointers` en los dos padres, con la smart list colocada en su sitio del orden de destino antes de codificar.
- [ ] **Step 5: renderer.** En `SourceTree.tsx`, las smart lists de Engine se pueden arrastrar y se puede soltar delante o detrás de ellas, pero nunca dentro. Las de rekordbox siguen como hoy. Test en `SourceTree.test.tsx` con `data-testid`. Se añade `'moveNode'` a `kinds`.
- [ ] **Step 6:** PASS en todos los tests de Engine y de `SourceTree`.
- [ ] **Step 7: commit** `Move Engine playlists and smart lists in the tree`.

### Tarea 7: actualizar la spec

- [ ] Hay que apuntar en la spec que el objetivo 6 («crear carpetas») se cae porque Engine no tiene carpetas, que la interfaz ofrece las operaciones y main rechaza las de esquema antiguo, y las correcciones medidas (`nextPlaylistPath`).
- [ ] **Commit** `Note what measuring Engine changed in the design`.

### Tarea 8: puerta y prueba real

- [ ] Suite entera, tres `tsc`, `biome` de desktop y web, y build web, todo con el candado (`ci-pasos-antes-de-main`). Mirar el código de salida, no solo el resumen.
- [ ] Prueba real en Engine. Antes, copia de `~/Music/Engine Library/Database2`. Con la app compilada en el Escritorio 2 (`quietLaunch`), hacer desde Surco cada operación:
  - quitar una pista
  - reordenar
  - renombrar una carpeta con una smart list dentro
  - mover una playlist y una smart list
  - borrar una smart list
  - borrar una playlist

  Después cerrar Surco, abrir Engine y capturar que lo enseña igual. Comparar con `snap.sh` el resultado contra lo que habría escrito Engine. Al final, restaurar la copia y comprobar con `diff -rq` que todo queda idéntico.
- [ ] `/code-review` medium sobre la rama y arreglar lo que salga.
- [ ] Merge a main local sin push, cuando Vicent lo pruebe.
