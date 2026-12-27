# Listas inteligentes de Surco: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Listas con reglas que viven en Surco y llegan a rekordbox, Traktor, Engine DJ, Serato y VirtualDJ como playlists normales, siempre al día.

**Architecture:** Las reglas y el enlace con la playlist de cada programa se guardan en `smart-lists.json`. Un índice de etiquetas (`tag-index.json`, por ruta con `mtime:size`) evita releer la colección. Un planificador puro compara lo que debería tener cada playlist con lo que tiene y devuelve operaciones `RekordboxPlaylistEdit`. Un sincronizador las manda por el `DjMainTable` existente (`table[p].edit.save`), que ya serializa con `serialLibraryFlush` y encola si el programa está abierto. En el renderer, las listas se pintan en el `SourceTree` de cada programa, con el icono `ListFilter` en acento, y se crean y editan en un modal.

**Tech Stack:** Electron, React 19, TypeScript, Vitest, i18next (8 locales).

**Spec:** `docs/superpowers/specs/2026-12-20-listas-inteligentes-surco-design.md`. Boceto aprobado (variante A + «A · Editar»): https://claude.ai/artifact/MR74VLXt8jygd3TSXEEQo2

## Global Constraints

- Todo en el worktree `.claude/worktrees/listas-inteligentes-surco`, rama `listas-inteligentes-surco`. Nunca en main. No mergear: Vicent prueba antes.
- Tests de un fichero, desde `apps/desktop` del worktree: `node /Users/vicent/code/surco/node_modules/vitest/vitest.mjs run src/<ruta>.test.ts` (usar `../../node_modules/vitest/vitest.mjs` si el worktree tiene `node_modules` propio). Nunca desde la raíz del repo.
- Suite entera, tsc y builds con `lockf /tmp/surco-heavy.lock caffeinate -dims …`. tsc con los tres proyectos: `tsconfig.web.json`, `tsconfig.node.json` y `tsconfig.scenarios.json` (`npx tsc -p <cfg> --noEmit` desde `apps/desktop`). La suite se da por buena solo con código de salida 0.
- TDD: el test en rojo primero, y se ve fallar por el motivo correcto.
- Commits con un título descriptivo en inglés, sin cuerpo, sin prefijos ni trailer. `git add` de rutas exactas, nunca `-a`.
- Los comentarios explican el porqué (CLAUDE.md de Surco). No se escriben comentarios que repiten el código.
- Selectores de test por `data-testid`.
- Textos de UI en los 8 locales (`ca de en es fr it ja pt-BR`), con tuteo y sin guion largo ni dos puntos explicativos. `i18n/keys.test.ts` exige las mismas claves en todos.
- La UI no añade textos que no estén en el boceto. Los estados se muestran con icono y color, con `aria-label`.
- El hilo principal nunca queda bloqueado más de 100 ms. Lecturas de etiquetas asíncronas, en paralelo limitado (4).
- Nunca se dan de alta pistas en una colección. Solo se usan rutas que ya están en `collection()` de ese programa.
- No se sube ningún namespace de caché ni se fuerza reanálisis.
- Ninguna prueba toca las bibliotecas reales de Vicent. Las de main usan fixtures en `tmpdir()`.
- Una app de prueba, si se lanza, nunca se activa (salta de escritorio) y lleva un `rekordboxDbPath` inexistente.

## Review Focus

1. **NAS desmontado o fichero que falta:** la pista queda como «desconocida» y no se quita de la playlist (Task 5, `keeps unknown tracks`).
2. **Programa abierto:** `create` vuelve con `queued` y sin id. No se puede añadir ni quitar en esa lista hasta conocer el `createdId`, ni se crea dos veces (Task 6, `waits for a queued create`).
3. **Playlist borrada a mano en el programa:** no se vuelve a crear en ese programa (Task 5, `drops a playlist deleted in the program`).
4. **Etiqueta con mayúsculas distintas o espacios alrededor del separador:** «bases» encuentra `Bases / Makina` con separador `/` (Task 2, `matches grouping values case-insensitively across spacing`).
5. **Dos disparos a la vez** (fin de lote y guardar una lista): una sola pasada en curso más como mucho una pendiente, y nunca dos `create` de la misma lista (Task 6, `coalesces overlapping runs`).

---

### Task 1: Mover `splitCsv` a `shared`

Es una refactorización que conserva el comportamiento. Main necesita trocear Agrupación y Género con la misma regla que el editor.

**Files:**
- Create: `apps/desktop/src/shared/csv.ts` (contenido de `renderer/src/lib/csv.ts`, comentario incluido)
- Delete: `apps/desktop/src/renderer/src/lib/csv.ts`; su test pasa a `shared/csv.test.ts`
- Modify: los 6 importadores de `lib/csv` (`grep -rln "lib/csv'\|from './csv'" src/renderer/src`), que pasan a importar de `shared/csv`
- Modify: `renderer/src/lib/bulkEdit.ts:58`, que saca `['Folk, World, & Country']` a `export const GENRE_WHOLE` en `shared/csv.ts` y lo usa en `GENRE_TAGS`

**Interfaces:**
- Produces: `splitCsv(value: string, whole?: readonly string[], separator?: string): string[]`, `DEFAULT_SEPARATOR`, `GENRE_WHOLE: readonly string[]` en `shared/csv.ts`

- [ ] **Step 1:** Mover el fichero y el test con `git mv` y actualizar los imports.
- [ ] **Step 2:** Ejecutar `src/shared/csv.test.ts` y los tests de los 6 importadores. Todos en verde, sin cambiar ninguna aserción.
- [ ] **Step 3:** tsc web y node en verde.
- [ ] **Step 4:** Commit `Move the multi-value tag splitter to shared`

### Task 2: Reglas y evaluación (`shared/smartList.ts`)

**Files:**
- Create: `apps/desktop/src/shared/smartList.ts`
- Test: `apps/desktop/src/shared/smartList.test.ts`

**Interfaces:**
- Produces:
```ts
export type SmartOp = 'is' | 'isNot' | 'contains' | 'notContains' | 'startsWith'
  | 'has' | 'hasNot' | 'eq' | 'gt' | 'lt' | 'between' | 'keyIs' | 'keyIn'
export interface SmartRule { field: string; op: SmartOp; value: string; value2?: string }
export interface SmartListRules { match: 'all' | 'any'; rules: SmartRule[] }
export type SmartFieldClass = 'multi' | 'number' | 'key' | 'text'
export const SMART_EXCLUDED_FIELDS: readonly string[]
export function smartFieldClass(field: string): SmartFieldClass
export function smartOpsFor(cls: SmartFieldClass): SmartOp[]
export function smartFields(visibleFields: string[]): string[]
export interface SmartSeparators { grouping: string; genre: string }
export function matchesSmartList(list: SmartListRules, tags: TrackMetadata, separators: SmartSeparators): boolean
```
- `SMART_EXCLUDED_FIELDS` = `comment, trackNumber, discNumber, trackTotal, discTotal, copyright, encodedBy, isrc, discogsReleaseId, discogsUrl`.
- `multi` = `grouping` y `genre` (separadores `groupingSeparator` y `genreSeparator`, con `GENRE_WHOLE` para género). `number` = `year, originalYear, bpm, rating, energy`. `key` = `key`. El resto, campos de usuario de `customFields` incluidos (valor en `tags.custom[id]`), es `text`.
- Ops por clase: multi `has, hasNot`; text `is, isNot, contains, notContains, startsWith`; number `eq, gt, lt, between`; key `keyIs, keyIn`. `keyIn` lleva los valores separados por `,`.
- `smartFields` devuelve `visibleFields` en su orden y sin los excluidos.

- [ ] **Step 1: Tests en rojo**, con estos casos y su porqué en el nombre:
  - `matches grouping values case-insensitively across spacing`: grouping `Bases / Makina`, separador `' / '` → `has bases` true, `has Base` false, `hasNot Makina` false.
  - `does not split a value that only contains the word`: `Bases Raras` → `has Bases` false.
  - `treats genre as separate values`: `Deep House, Techno` (separador `', '`) → `has House` false, `has deep house` true; `Folk, World, & Country` → `has Folk, World, & Country` true.
  - `compares text without case`: artist `Head Horny's` → `contains horny` true, `is head horny's` true, `startsWith Head` true, `isNot X` true.
  - `uses strict greater-than like rekordbox`: year `2025` → `gt 2025` false, `gt 2024` true; year `2001-05-01` → `eq 2001` true (`yearFromDate`).
  - `includes both ends of between`: bpm `135.00` → `between 135 145` true; `145.5` false.
  - `never matches a number rule on a missing value`: bpm `''` → `lt 200` false.
  - `matches keys across notations`: key `8A` → `keyIs Am` true (`camelotOf`); `keyIn 8A,9A` true.
  - `combines with all or any`: dos reglas, una falla → `all` false, `any` true. Lista sin reglas: `all` true, `any` false.
  - `smartFields drops the excluded fields in form order`: `['title','comment','grouping','trackNumber']` → `['title','grouping']`.
- [ ] **Step 2:** Ejecutarlos y verlos fallar porque el módulo no existe.
- [ ] **Step 3:** Implementar. El valor vacío de la regla nunca casa en `has, is, contains, startsWith`.
- [ ] **Step 4:** En verde.
- [ ] **Step 5:** Commit `Evaluate smart list rules against a track's tags`

### Task 3: Almacén de listas (`main/smartListStore.ts`)

Sigue el patrón de `main/matchingStore.ts`: lectura con try/catch que cae a vacío y escritura en `.tmp` + `renameSync`.

**Files:**
- Create: `apps/desktop/src/main/smartListStore.ts`
- Test: `apps/desktop/src/main/smartListStore.test.ts`

**Interfaces:**
- Consumes: `SmartListRules` (Task 2), `DjProgram` (`shared/djProgram.ts`)
- Produces (los tipos van en `shared/smartList.ts` porque los usa el renderer):
```ts
export type SmartLink = { playlistId: string } | { opId: string } | { dropped: true }
export interface SmartList extends SmartListRules {
  id: string; name: string
  placeIn?: { program: DjProgram; parentId: string }
  links: Partial<Record<DjProgram, SmartLink>>
}
export interface SmartListStore {
  all(): SmartList[]
  get(id: string): SmartList | undefined
  save(list: Omit<SmartList, 'links'> & { links?: SmartList['links'] }): SmartList
  setLink(id: string, program: DjProgram, link: SmartLink): void
  remove(id: string): SmartList | undefined
}
export function createSmartListStore(file: string): SmartListStore
```
- `placeIn` es dónde la creó el usuario. Los demás programas usan la carpeta con el mismo nombre (Task 5).
- `save` de una lista existente conserva sus `links` si no se pasan. El fichero es `{ version: 1, lists }`.

- [ ] **Step 1: Tests en rojo:** `persists lists across instances`, `keeps links when rules are saved again`, `starts empty on a corrupt file`, `remove returns the list so its playlists can be deleted`.
- [ ] **Step 2:** Verlos fallar.
- [ ] **Step 3:** Implementar. Los ids con `randomUUID()`.
- [ ] **Step 4:** En verde.
- [ ] **Step 5:** Commit `Store Surco smart lists and their playlist in each program`

### Task 4: Índice de etiquetas (`main/tagIndex.ts`)

**Files:**
- Create: `apps/desktop/src/main/tagIndex.ts`
- Test: `apps/desktop/src/main/tagIndex.test.ts`

**Interfaces:**
- Produces:
```ts
export type IndexedTags = TrackMetadata | 'unknown'
export interface TagIndexDeps {
  stamp(path: string): Promise<string | null>
  read(path: string): Promise<TrackMetadata | null>
}
export interface TagIndex {
  refresh(paths: string[]): Promise<void>
  forget(paths: string[]): void
  tagsOf(path: string): IndexedTags
  complete(paths: string[]): boolean
}
export function createTagIndex(file: string, deps: TagIndexDeps): TagIndex
```
- `stamp` es `mtimeMs:size` con `fs.promises.stat`, o `null` si no existe. `read` en producción es `readMeta` de `main/ffmpeg.ts:791` (ya cacheado en disco por ruta y mtime): devuelve `tags`, o `null` si `failed` o `missing`.
- `refresh` relee solo las rutas cuyo stamp cambió, con 4 en paralelo, y guarda el fichero una vez al final (`{version:1, entries: Record<path, {stamp, tags}>}`, con rutas normalizadas en NFC como `matchingStore`).
- `tagsOf` devuelve `'unknown'` si la ruta no está, si su stamp fue `null` o si la lectura falló. Nunca devuelve etiquetas vacías inventadas.
- `complete(paths)` es true cuando todas las rutas han pasado por `refresh` alguna vez, aunque sea como `'unknown'`.

- [ ] **Step 1: Tests en rojo** con `deps` falsos que cuentan llamadas:
  - `rereads only files whose stamp changed`: dos `refresh` con el mismo stamp → `read` llamado 1 vez por ruta; al cambiar el stamp de una → 1 lectura más.
  - `marks missing files unknown instead of empty`: `stamp` → `null` → `tagsOf` `'unknown'`.
  - `marks unreadable files unknown`: `read` → `null` → `'unknown'`.
  - `survives a restart`: una instancia nueva sobre el mismo fichero no vuelve a leer.
  - `reads at most four at a time`: 10 rutas con `read` que espera; el máximo simultáneo observado es 4.
  - `complete only after every path was refreshed`.
- [ ] **Step 2:** Verlos fallar.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** En verde.
- [ ] **Step 5:** Commit `Index file tags by path and stamp for smart lists`

### Task 5: Planificador puro (`main/smartListPlan.ts`)

Decide, para una lista y un programa, qué operaciones hacen falta. No hace I/O.

**Files:**
- Create: `apps/desktop/src/main/smartListPlan.ts`
- Test: `apps/desktop/src/main/smartListPlan.test.ts`

**Interfaces:**
- Consumes: `SmartList`, `SmartLink` (Task 3), `IndexedTags` (Task 4), `matchesSmartList` (Task 2), `SourceNode`, `SourcePlaylistEntry`, `RekordboxPlaylistEdit` (`shared/types.ts`)
- Produces:
```ts
export interface PlanInput {
  list: SmartList
  program: DjProgram
  tree: SourceNode[]
  entries: SourcePlaylistEntry[] | null
  collection: string[]
  tagsOf(path: string): IndexedTags
  indexComplete: boolean
  separators: SmartSeparators
  placeInFolder: string | null
}
export type SmartPlan =
  | { kind: 'wait' }
  | { kind: 'drop' }
  | { kind: 'edits'; edits: RekordboxPlaylistEdit[] }
export function planSmartList(input: PlanInput): SmartPlan
export function placementParent(tree: SourceNode[], folderName: string | null): string
```
- **Sin enlace:** si `!indexComplete` → `wait`. Si no, un `create` con `parentId` igual a `placeIn.parentId` si `placeIn.program === program`, o `placementParent(tree, placeInFolder)` en los demás programas. Lleva `folder: false`, `name: list.name` y `tracks` con las rutas que cumplen (`{ paths: [path] }`, puede ir vacío).
- **`{ opId }`** → `wait`, porque Task 6 resuelve el id antes.
- **`{ dropped }`** → `edits: []`.
- **`{ playlistId }` y el id no está en `tree`** → `drop`, porque se borró a mano en el programa.
- **`{ playlistId }` presente:**
  - `rename` si el nombre del nodo ≠ `list.name`.
  - `add` con las rutas que cumplen y no están en `entries`, en el orden de `collection`.
  - `remove` con los `linkId` de las entradas cuya ruta no cumple. Una ruta `'unknown'` o una ruta que ya no está en `collection` nunca se quita.
  - Los separadores (`entry.separator`) nunca se quitan ni se cuentan.
  - Las pistas que siguen se quedan donde están.
- `placementParent` busca a cualquier profundidad la primera carpeta (`kind: 'folder'`) con ese nombre, sin distinguir mayúsculas. Con `null` o sin coincidencia devuelve `'root'`. `placeInFolder` es el nombre de la carpeta `placeIn.parentId` en el árbol de `placeIn.program`, que resuelve Task 6 (`null` si es `'root'`).

- [ ] **Step 1: Tests en rojo:**
  - `creates the playlist where the user made it`: `placeIn {rekordbox, '42'}`, programa rekordbox → `create` con `parentId '42'`.
  - `creates in a same-name folder in other programs`: Traktor con carpeta `bases` anidada → su id; sin carpeta → `'root'`.
  - `waits for the first full index before creating`.
  - `adds matching tracks the playlist lacks, in collection order`.
  - `removes tracks that stopped matching`.
  - `keeps unknown tracks`: entrada con `tagsOf` `'unknown'` → no hay `remove`.
  - `never adds tracks outside the program's collection`: la ruta cumple pero no está en `collection` → no hay `add`.
  - `restores the Surco name after a rename in the program`.
  - `drops a playlist deleted in the program`.
  - `leaves a dropped program alone`.
  - `ignores separators`.
  - `returns no edits when already in sync`.
- [ ] **Step 2:** Verlos fallar.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** En verde.
- [ ] **Step 5:** Commit `Plan the playlist edits that keep a smart list in sync`

### Task 6: Sincronizador (`main/smartListSync.ts`)

**Files:**
- Create: `apps/desktop/src/main/smartListSync.ts`
- Test: `apps/desktop/src/main/smartListSync.test.ts`

**Interfaces:**
- Consumes: Tasks 2 a 5, `DjMainTable` (`shared/djApi.ts`), `editResultOfOutcome` (`main/rekordboxQueueOps.ts:184`)
- Produces:
```ts
export interface SmartSyncDeps {
  store: SmartListStore
  index: TagIndex
  table: DjMainTable
  enabled(): DjProgram[]
  separators(): SmartSeparators
  createdIdOf(program: DjProgram, opId: string): string | null | undefined
  changed(): void
}
export interface SmartSync {
  run(only?: string[]): Promise<void>
  remove(list: SmartList): Promise<void>
  previewCounts(rules: SmartListRules): Promise<Partial<Record<DjProgram, number>>>
}
export function createSmartSync(deps: SmartSyncDeps): SmartSync
```
- `enabled()` son los programas con `table[p].edit` y su ajuste activo: `syncRekordbox`, `syncTraktor`, `syncEngineDj`, `syncSerato`, `syncVirtualdj`.
- `createdIdOf` en producción lee la cola de cada programa (`outcomeOf(opId)` → `editResultOfOutcome`): devuelve el id, `null` si la operación falló o se descartó (el enlace se borra y se vuelve a crear), o `undefined` si sigue esperando.
- `run`, por programa habilitado:
  1. Leer `collection()`.
  2. `index.refresh(rutas)`.
  3. Leer `tree()`.
  4. Por cada lista (o solo las de `only`): resolver un `{opId}` pendiente con `createdIdOf`, leer `playlist(id)` si hay `playlistId` presente y llamar a `planSmartList`.
  5. Mandar cada edit con `table[p].edit.save(edit, list.name)` en orden. Un `create` aplicado guarda `{playlistId: createdId}`, uno encolado guarda `{opId}`, y `drop` guarda `{dropped:true}`.
  6. Llamar a `changed()` si algo se escribió.
- Un error en un programa no impide los demás (como `syncLibraryTags`). Se registra con `console.warn` y sigue.
- Concurrencia: una pasada a la vez. Una llamada durante una pasada deja una sola pendiente, que une los `only` (si alguna llamada pide todas, todas).
- `remove(list)` manda `delete` a cada `playlistId` presente en los programas habilitados.

- [ ] **Step 1: Tests en rojo** con un `DjMainTable` falso en memoria (árbol, colección y playlists como arrays; `save` aplica `create/add/remove/rename/delete` y puede responder `queued`):
  - `writes a new list into every enabled program`, y no en uno con el ajuste apagado.
  - `waits for a queued create`: `save` responde `{applied:false, queued:true, opId:'q1'}` → enlace `{opId:'q1'}`; siguiente `run` con `createdIdOf` `undefined` → ninguna llamada a `save`; con `'77'` → enlace `{playlistId:'77'}` y luego `add`.
  - `recreates after a discarded queued create`: `createdIdOf` `null` → nuevo `create`.
  - `coalesces overlapping runs`: tres `run()` seguidos mientras el primero espera → `collection()` llamado 2 veces por programa y un solo `create` por lista.
  - `keeps going when one program fails`: `tree()` de Traktor lanza → rekordbox sigue recibiendo sus edits.
  - `deletes the playlist in every program when the list is removed`.
- [ ] **Step 2:** Verlos fallar.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** En verde.
- [ ] **Step 5:** Commit `Sync Surco smart lists into each DJ program`

### Task 7: IPC, preload y disparadores

**Files:**
- Create: `apps/desktop/src/main/smartListIpc.ts` (patrón de `main/matchingIpc.ts`)
- Test: `apps/desktop/src/main/smartListIpc.test.ts`
- Modify: `apps/desktop/src/main/index.ts`. Crear el almacén (`userData/smart-lists.json`) y el índice (`userData/tag-index.json`) junto a `createMatchingStore` (~:643). Crear el `SmartSync` con `djTable` (~:2325). Registrar el IPC junto a `registerMatchingIpc` (~:2180).
- Modify: `apps/desktop/src/preload/index.ts`, `preload/api.ts`, `preload/index.d.ts`
- Modify: `apps/desktop/src/renderer/src/test/api.ts` (stub de la API para tests del renderer)

**Interfaces:**
- Produces (canales y API):
  - `smartLists:list` → `SmartList[]` · `window.api.smartLists.list()`
  - `smartLists:save` `(list)` → `SmartList` y lanza `sync.run([id])` sin esperar · `window.api.smartLists.save(list)`
  - `smartLists:remove` `(id)` → `void` y lanza `sync.remove` · `window.api.smartLists.remove(id)`
  - `smartLists:duplicate` `(id)` → `SmartList` (copia sin `links`, nombre igual) · `window.api.smartLists.duplicate(id)`
  - `smartLists:preview` `(rules)` → `Partial<Record<DjProgram, number>>`. Evalúa contra el índice y la `collection()` de cada programa habilitado, y cuenta solo pistas conocidas · `window.api.smartLists.preview(rules)`. Se añade `previewCounts(rules)` a `SmartSync`.
  - evento `smartLists:changed` → `window.api.smartLists.onChanged(cb): () => void`
- `smartLists:save` valida la forma (nombre no vacío y ops de `smartOpsFor` según `smartFieldClass`) y rechaza lo demás.
- Disparadores de `sync.run()` en `index.ts`:
  - al arrancar, cuando la ventana termina de cargar, con `setTimeout(…, 0)` tras la primera pintura y sin bloquear;
  - tras `library:syncTags` (~:2588) con `only` vacío, porque cambiaron etiquetas;
  - al final de `finishConversionBatch` (~:2525);
  - en el `onClosed` de los vigilantes de cola de cada programa (`watchRekordboxQueue` y los de Traktor, Engine, Serato y VirtualDJ), porque al cerrar el programa puede haber pistas nuevas y la cola se aplica;
  - al cambiar `sync*`, `groupingSeparator`, `genreSeparator` o `visibleFields` en `saveSettings` (Ajustes siempre se cumplen: al activar un programa se crean allí todas las listas).
- `followConversion`: cuando una conversión sustituye un fichero, `index.forget([inputPath])` (las playlists las reapunta ya el flujo de cada programa).

- [ ] **Step 1: Tests en rojo** de `smartListIpc.test.ts`: `rejects a rule whose op does not fit its field` (`grouping` + `gt`), `rejects an empty name`, `saves and starts a sync for that list only`, `duplicate copies rules without links`.
- [ ] **Step 2:** Verlos fallar.
- [ ] **Step 3:** Implementar el IPC, el preload y el cableado.
- [ ] **Step 4:** En verde, y tsc web, node y scenarios en verde.
- [ ] **Step 5:** Commit `Expose smart lists to the renderer and sync them on tag changes`

### Task 8: Modal de reglas (`SmartListModal.tsx`)

Ventana de la variante A del boceto: nombre, «Cumple todas/alguna», filas campo · regla · valor con quitar, «Añadir regla», recuentos por programa (icono + número) y Cancelar + Crear/Guardar.

**Files:**
- Create: `apps/desktop/src/renderer/src/components/SmartListModal.tsx` (sobre `ModalShell`, con las clases `DIALOG_*` de `ConfirmDialog.tsx`, como `RenameModal.tsx`)
- Test: `apps/desktop/src/renderer/src/components/SmartListModal.test.tsx`
- Modify: los 8 `renderer/src/i18n/locales/*.json`, con las claves nuevas bajo `sources.smart.*`

**Interfaces:**
- Consumes: `smartFields`, `smartFieldClass`, `smartOpsFor`, `matchesSmartList` (Task 2); `Settings.visibleFields`, `customFields`; la etiqueta de cada campo, del mismo sitio que usa el formulario (`lib/fields.ts` / `lib/fieldSpecs.ts`)
- Produces:
```ts
export interface SmartListModalProps {
  initial?: SmartList
  counts: Partial<Record<DjProgram, number>>
  onPreview(rules: SmartListRules): void
  onSave(list: { name: string } & SmartListRules): void
  onClose(): void
}
```
- `counts` viene de `window.api.smartLists.preview` (Task 7), pedido por quien abre el modal al cambiar las reglas (`onPreview`, con 300 ms de espera).
- Los campos de una regla existente que ya no están en `visibleFields` aparecen en el menú atenuados (`opacity-40`) y siguen siendo válidos.
- Valor: un input de texto. Para `between`, dos inputs. Para `keyIn`, texto separado por comas.
- testids: `smart-modal`, `smart-name`, `smart-match-all`, `smart-match-any`, `smart-rule-<i>-field`, `smart-rule-<i>-op`, `smart-rule-<i>-value`, `smart-rule-<i>-value2`, `smart-rule-<i>-remove`, `smart-add-rule`, `smart-count-<program>`, `smart-save`.
- Textos visibles: Nombre, Cumple, todas, alguna, Añadir regla, Cancelar, Crear o Guardar, y los nombres de las ops (es: es, no es, contiene, no contiene, empieza por, tiene, no tiene, es, mayor que, menor que, entre, es, es una de). Nada más.

- [ ] **Step 1: Tests en rojo:**
  - `offers only the form's visible fields without the excluded ones`.
  - `changes the rule menu with the field class`: elegir `bpm` → ops `eq gt lt between`.
  - `shows a hidden field already used as dimmed, not gone`.
  - `disables save without a name`.
  - `saves the rules as typed`: rellenar `Bases makina`, Agrupación tiene Bases, BPM entre 135 y 145 → `onSave` con esa forma exacta.
  - `opens an existing list ready to edit with Save`.
- [ ] **Step 2:** Verlos fallar.
- [ ] **Step 3:** Implementar, con las claves i18n en los 8 locales.
- [ ] **Step 4:** En verde, más `i18n/keys.test.ts`.
- [ ] **Step 5:** Commit `Add the smart list rules dialog`

### Task 9: Listas en el árbol de cada programa

**Files:**
- Modify: `apps/desktop/src/renderer/src/components/SourceTree.tsx`
  - Nuevo botón de cabecera tras `ListPlus` (~:951), `data-testid="source-tree-new-smart"`, con un icono de filtro con «+» (trazo del boceto: `M3 6h11M6 12h8M9 18h5M19 4v6M16 7h6`), tooltip y `aria-label` `sources.smart.new`. Sale atenuado (`disabled`, `opacity-40`) si no hay ningún programa con la sincronización activada.
  - Un nodo cuyo id es el `playlistId` de una lista de Surco en este programa lleva `ListFilter` en `text-[var(--color-accent)]` con `data-testid="source-node-surco-smart-icon"`. Se arrastra, se suelta en carpetas y se reordena como una playlist (`onMove` normal). No admite soltar pistas encima, porque su contenido lo deciden las reglas.
  - Menú contextual de ese nodo: `Editar reglas…` (`source-tree-edit-smart`), Renombrar, `Duplicar` (`source-tree-duplicate-smart`) y Eliminar. Renombrar y Eliminar van a `smartLists.save` y `smartLists.remove`, no a `onRename`/`onDelete` del programa, porque afectan a todos los programas. Doble clic abre el modal.
  - Menú de carpeta: `Nueva lista inteligente` (`source-tree-new-smart-inside`), con `placeIn` igual a esa carpeta.
- Modify: `apps/desktop/src/renderer/src/App.tsx` (~:6142 `treeEdit`) y `SidebarPanel.tsx:76`: pasar `smartLists` (query `['smart-lists']`, invalidada con `onChanged` junto con la query del árbol de cada programa) y los callbacks que abren `SmartListModal`.
- Test: `apps/desktop/src/renderer/src/components/SourceTree.smart.test.tsx`

**Interfaces:**
- Consumes: Task 7 (`window.api.smartLists.*`) y Task 8 (`SmartListModal`)
- Produces: props nuevas de `SourceTree`:
```ts
smart?: {
  idsHere: ReadonlySet<string>
  canCreate: boolean
  onCreate(parentId: string): void
  onEdit(playlistId: string): void
  onRename(playlistId: string, name: string): void
  onDuplicate(playlistId: string): void
  onDelete(playlistId: string): void
}
```

- [ ] **Step 1: Tests en rojo:**
  - `marks Surco lists with the accent filter icon and native ones in grey`.
  - `opens the rules on double click and from Edit rules`.
  - `moves a Surco list like a playlist`: arrastre a una carpeta → `onMove`.
  - `refuses dropping tracks on a Surco list`.
  - `renames and deletes through the smart list, not the program`.
  - `dims the create button when no program syncs`.
- [ ] **Step 2:** Verlos fallar.
- [ ] **Step 3:** Implementar, con las claves i18n que falten en los 8 locales.
- [ ] **Step 4:** En verde. Después, con el candado, la suite entera, tsc de los tres proyectos y el lint (`npm run lint` desde `apps/desktop`, más `npx biome check src` sin `--write`), todo con código de salida 0.
- [ ] **Step 5:** Commit `Show Surco smart lists in each program's playlist tree`

### Task 10: Prueba de punta a punta sobre copias

No tiene código nuevo salvo los arreglos que salgan. Comprueba lo que los tests con fakes no ven.

- [ ] **Step 1:** Crear un `master.db` de fixture con `writeRekordboxPlaylistFixture` y una NML de Traktor de prueba en `tmpdir()`, con 6 pistas reales generadas (ffmpeg, Agrupación `Bases / Makina`, `Bases`, `Melodía`…). Escribir un test de integración `smartListSync.integration.test.ts` que use los `rekordboxEdit`/`traktorEdit` reales sobre esos ficheros y compruebe que tras `run()` la playlist leída con `readRekordboxTree` / `readTraktorTree` tiene exactamente las pistas que cumplen, y que tras cambiar la Agrupación de una (reescribiendo el fichero) y volver a hacer `run()` la pista entra o sale.
- [ ] **Step 2:** En verde. Commit `Check smart lists end to end on rekordbox and Traktor fixtures`.
- [ ] **Step 3:** Pasar `/code-review` a nivel medium (no es una feature pequeña) y arreglar todo lo que salga.
- [ ] **Step 4:** Avisar a Vicent para que lo pruebe en su app. No mergear.
