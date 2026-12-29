# Lista de preparación Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que el DJ mande pistas a una lista propia de Surco, «Preparación», con P, el clic derecho o un arrastre, y la guarde después como playlist de su programa.

**Architecture:** El proceso principal guarda en userData una lista ordenada por programa y es el único que la cambia (añadir, quitar, reponer). El renderer cruza esa lista con «Todas las pistas» del programa, dibuja el resultado como una lista especial del árbol, igual que «Para revisar», y la guarda con la operación `create` que ya existe. El Deshacer usa lo que devuelve cada operación, retenido en el propio aviso.

**Tech Stack:** Electron, React 19, TypeScript, TanStack Query, Tailwind v4, i18next, Vitest y Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-29-lista-preparacion-design.md`

Las rutas de código son relativas a `apps/desktop/src`. `R/` es `renderer/src`.

## Conflictos con el diseño

Hay que resolverlos antes de empezar. El plan está escrito con la resolución recomendada.

1. **Un atajo tiene un solo ámbito, y `player` no significa «foco en una fila».** `ShortcutDef.scope` es un `string` (`shared/shortcutDefaults.ts:18`) y el ámbito `player` se añade siempre que se ven los decks, esté donde esté el foco (`R/hooks/useKeyboardShortcuts.ts:82`). El diseño pide los dos ámbitos y a la vez que P solo actúe en una fila. Las filas del Reproductor son las de `TrackList` y ya llevan `track-list` (`R/components/TrackList.tsx:1673`). **Recomendado:** solo `track-list`, que cubre Lista y Reproductor.
2. **Con Recorte abierto, P deja de recortar cuando el foco está en una fila de un programa DJ.** Las teclas de Recorte actúan sin foco en la sección (`R/components/TrimSection.tsx:1197`), y el foco se queda en la fila al elegir una pista. O seguirá moviendo el corte y P mandará a Preparación. Es lo que dice el diseño («gana el ámbito del foco»), pero cambia un gesto actual. **Recomendado:** aceptarlo y que Vicent lo sepa. En Pistas y Apple Music, donde Preparación no existe, P sigue recortando también desde la fila (tarea 3).
3. **`create` pide el nombre antes de escribir.** No crea la playlist para renombrarla después: el árbol abre el campo y solo escribe al confirmar (`R/components/SourceTree.tsx:217-226`). **Recomendado:** usar ese campo, vacío, como «Nueva playlist». Esc o sin nombre no escribe ni vacía nada. No se propone un nombre porque al salir del campo se confirma, y un clic fuera crearía una playlist que el DJ no pidió.
4. **Traktor ya tiene una playlist suya llamada «Preparation»** (`shared/traktorContent.ts:12`). En inglés habría dos filas con el mismo nombre. **Recomendado:** «Prepare» en inglés, el nombre que usa Engine DJ. Los otros idiomas no chocan.
5. **El identificador de contenido no basta para reconocer una pista.** En Engine DJ es un número de fila (`shared/engineContent.ts:3`) y en otra biblioteca nombra otra pista, como avisa `shared/gridReview.ts:73`. **Recomendado:** reconocer por ruta, y por identificador solo si el nombre de fichero sin extensión también coincide. Así sobrevive a una reubicación y nunca sale una pista ajena.
6. **Con el programa abierto, guardar deja la playlist en cola y Preparación ya se ha vaciado.** Si el DJ descarta la cola después, Deshacer ya no está. **Recomendado:** aceptarlo, porque descartar es un gesto suyo y el diseño pide usar la cola.

Decisiones menores tomadas aquí:

- Los avisos de P comparten tarjeta. `offerUndo` no pasa clave y diez pulsaciones apilarían diez tarjetas.
- Quitar varias pistas no pregunta, porque tiene Deshacer. En una playlist del programa sí pregunta (`R/App.tsx`, `removeFromPlaylist`).
- En Serato la entrada dice «Guardar como crate», como el resto de su árbol.
- La fila sale cuando «Todas las pistas» está leída, como «Para revisar». El programa se abre en esa lista, así que normalmente ya lo está.
- Dentro de Preparación, P responde «Ya estaba en Preparación». La entrada «Quitar de Preparación» no enseña tecla.
- El icono es `ListPlus`, el del boceto, ya importado en `SourceTree`.

## Global Constraints

- Comentarios solo para explicar un PORQUÉ (norma de `CLAUDE.md` del proyecto).
- En los tests, selectores `data-testid` solamente.
- Los tests se lanzan desde `apps/desktop` con `npx vitest run <file>`, nunca desde la raíz del repo y nunca la suite entera. Todo vitest, tsc o build va envuelto en `lockf /tmp/surco-heavy.lock`.
- Los tres proyectos de tsc: `tsconfig.node.json`, `tsconfig.web.json`, `tsconfig.scenarios.json`. `tsc` a secas no comprueba nada.
- Biome sobre los ficheros tocados.
- `git add` con rutas exactas. Commit en inglés, solo título, sin prefijo, sin pie de IA y nunca `--no-verify`.
- Un worktree nuevo necesita `npm ci` y después `node -e "require('electron')"` en `apps/desktop` antes del primer test.
- Los tests escriben solo en carpetas `mkdtemp` y nunca tocan el home ni una biblioteca DJ real.
- Ningún color nuevo, solo tokens. Ninguna pieza de UI compartida nueva: si hiciera falta, parar e informar.
- Nada cambia de tamaño: el sitio de la cifra está reservado.
- Una acción secundaria es una palabra en acento, sin caja.
- Lo que tiene Deshacer no pregunta nunca.
- El código que el cambio deje sin uso se borra.
- Una y varias pistas funcionan igual: P y la entrada del menú hacen lo mismo con una que con muchas.
- Tuteo en todos los idiomas, sin guion largo ni dos puntos de explicación.
- Si hay que cambiar una aserción existente, parar e informar antes del commit.

**Verificación de cada tarea**, antes de su commit, desde `apps/desktop`:

```bash
lockf /tmp/surco-heavy.lock npx vitest run <los ficheros de la tarea>
for p in node web scenarios; do lockf /tmp/surco-heavy.lock npx tsc --noEmit -p tsconfig.$p.json || break; done
npx biome check <ficheros tocados>
```

Se espera código de salida 0 en los tres, sin «Unhandled Errors».

## Review Focus

1. P mantenida, o pulsada dos veces por error: entra una vez y el Deshacer del alta sigue a la vista (tarea 3).
2. P con el foco en una fila de Pistas y Recorte abierto: sigue recortando (tarea 3).
3. Una pista de Preparación que Surco convierte o renombra: sigue en la lista, en su sitio (tarea 1).
4. Otra biblioteca elegida en Ajustes, donde el mismo número es otra pista: no sale una pista ajena (tarea 2).
5. Un fichero del Finder que no está en la biblioteca, soltado sobre la fila: no entra y se dice (tarea 5).

## Lo que haría de esto un fallo

| Del diseño | Test que lo fija |
|---|---|
| Que mandar una pista pida más de un gesto | `sends the focused row to Prepare with one press of P in %s` (tarea 3) |
| Que una pista acabe en una playlist sin pedirlo | `never edits the program while tracks go in and out of Prepare` (tarea 4) y `writes nothing and keeps the list when the name is left empty` (tarea 6) |
| Que P deje de recortar con el foco en Recorte | `keeps P trimming with the focus inside the trim section` (tarea 3) |

---

### Task 1: La lista en disco y su IPC

**Files:**
- Create: `shared/prepare.ts`, `main/prepareStore.ts`, `main/prepareIpc.ts`
- Modify: `main/index.ts` (junto a `replacedStore`, ~749; registro, ~2416; tras `keepReplacedForReview`, ~3323), `preload/api.ts`, `preload/index.ts`, `R/test/api.ts` (~453)
- Test: `shared/prepare.test.ts`, `main/prepareStore.test.ts`, `main/prepareIpc.test.ts`

**Interfaces:**
- Consumes: `DjProgram`, `DJ_PROGRAMS` de `shared/djProgram`.
- Produces, en `shared/prepare.ts`:

```ts
export const PREPARE_ID = 'surco:prepare'
export interface PreparedTrack { contentId?: string; path: string }
// at: su sitio en la lista antes de quitarla
export interface PlacedTrack extends PreparedTrack { at: number }
export type PreparedLists = Partial<Record<DjProgram, PreparedTrack[]>>
export function isPreparedTrack(v: unknown): v is PreparedTrack
export function samePrepared(a: PreparedTrack, b: PreparedTrack): boolean
export function withPrepared(list: readonly PreparedTrack[], tracks: readonly PreparedTrack[]): { list: PreparedTrack[]; added: PreparedTrack[] }
export function withoutPrepared(list: readonly PreparedTrack[], tracks: readonly PreparedTrack[]): { list: PreparedTrack[]; removed: PlacedTrack[] }
export function withRestored(list: readonly PreparedTrack[], placed: readonly PlacedTrack[]): PreparedTrack[]
```

- Produces, en `preload/api.ts`, `prepare: PrepareApi` dentro de `Api`:

```ts
export interface PrepareApi {
  list: () => Promise<PreparedLists>
  // null: no se pudo escribir
  add: (program: DjProgram, tracks: PreparedTrack[]) => Promise<PreparedTrack[] | null>
  remove: (program: DjProgram, tracks: PreparedTrack[]) => Promise<PlacedTrack[] | null>
  restore: (program: DjProgram, placed: PlacedTrack[]) => Promise<boolean>
  onChanged: (cb: () => void) => () => void
}
```

- Produces, en `main/prepareStore.ts`: `createPrepareStore(file: string): PrepareStore`, con `list`, `add`, `remove` y `restore` síncronos de las mismas formas, y `movePath(from: string, to: string): boolean`; y `followPrepared(store: PrepareStore, job: { inputPath: string; replacesPath?: string }, result: { outputPath: string; skipped?: boolean }, exists: (path: string) => boolean): boolean`.

- [ ] **Step 1: Tests de la lógica pura que fallan** (`shared/prepare.test.ts`)

```ts
const a = { contentId: 'engine:1', path: '/m/a.flac' }
const b = { contentId: 'engine:2', path: '/m/b.flac' }
const c = { contentId: 'engine:3', path: '/m/c.flac' }

it('adds in the order sent and leaves out the ones already there', () => {
  expect(withPrepared([a], [b, a, c])).toEqual({ list: [a, b, c], added: [b, c] })
})
it('adds once a track sent twice in the same gesture', () => {
  expect(withPrepared([], [a, a]).added).toEqual([a])
})
it('knows a track by its path in either Unicode form', () => {
  expect(samePrepared({ path: '/m/é.flac'.normalize('NFD') }, { path: '/m/é.flac'.normalize('NFC') })).toBe(true)
})
it('knows a relocated track by its program id while its file keeps its name', () => {
  expect(samePrepared(a, { contentId: 'engine:1', path: '/nas/a.aiff' })).toBe(true)
  expect(samePrepared(a, { contentId: 'engine:1', path: '/other/z.flac' })).toBe(false)
})
it('puts removed tracks back in their places, after what came in meanwhile', () => {
  const { list, removed } = withoutPrepared([a, b, c], [a, c])
  expect(list).toEqual([b])
  expect(removed).toEqual([{ ...a, at: 0 }, { ...c, at: 2 }])
  expect(withRestored(list, removed)).toEqual([a, b, c])
  expect(withRestored([a, b], removed)).toEqual([a, b, c])
})
```

- [ ] **Step 2: Lanzarlo.** `lockf /tmp/surco-heavy.lock npx vitest run src/shared/prepare.test.ts`. Se espera FAIL, el módulo no existe.
- [ ] **Step 3: Implementar `shared/prepare.ts`** con las firmas de arriba. `samePrepared` es la regla del conflicto 5. `withRestored` inserta por `at` ascendente, acotado al largo de la lista, sin duplicar y sin guardar `at`.
- [ ] **Step 4: Tests del almacén y del IPC que fallan.** Mismo estilo que `main/gridReviewStore.test.ts` y `main/gridReviewIpc.test.ts`, con `mkdtemp` y `electron-log/main` simulado.

```ts
// prepareStore.test.ts
it('keeps each program its own list across a restart', async () => {
  const file = await fileIn()
  createPrepareStore(file).add('engine', [a, b])
  createPrepareStore(file).add('traktor', [t])
  expect(createPrepareStore(file).list()).toEqual({ engine: [a, b], traktor: [t] })
})
it('answers with what went in and what came out', ...)
  // add('engine', [a]); add('engine', [a, b]) toEqual [b]; remove('engine', [a]) toEqual [{ ...a, at: 0 }]
it('puts a broken file aside and starts over, keeping the copy', ...)
  // fichero '{' : add devuelve [a], y queda una copia prepare.json.corrupt-*
it('refuses a change over a file it cannot read, and answers null', ...)
  // la ruta es una carpeta: add y remove devuelven null, restore devuelve false
it('drops malformed rows and keeps the good ones', ...)
  // engine: [a, { path: 7 }, null] se lee como [a]
it('follows a track Surco converts, in every program and in its place', ...)
  // engine [a, b], traktor [a]; followPrepared(store, { inputPath: '/m/a.flac' }, { outputPath: '/m/New name.aiff' }, () => false) toBe(true)
  // list().engine.map((x) => x.path) toEqual ['/m/New name.aiff', '/m/b.flac'], y traktor también
it('stays on the original when the conversion leaves it on disk or was skipped', ...)
  // exists () => true devuelve false; skipped: true devuelve false; la lista no cambia

// prepareIpc.test.ts
it('adds through the renderer and tells every window once', ...)
  // devuelve [a]; changed llamado 1 vez
it('tells nobody when nothing changed', ...)
  // añadir otra vez a devuelve []; changed sigue en 1
it('ignores an unknown program or a malformed list', ...)
  // 'appleMusic', 'bogus', y tracks null: add y remove null, restore false; list() toEqual {}
```

- [ ] **Step 5: Lanzarlos.** Se espera FAIL, los módulos no existen.
- [ ] **Step 6: Implementar el almacén y `registerPrepareIpc(store: PrepareStore, changed: () => void): void`** en `main/prepareIpc.ts`. El fichero es `{ version: 1, lists: PreparedLists }`, escrito en `.tmp` y renombrado, con las mismas reglas de lectura fallida que `createGridReviewStore`. Canales `prepare:list`, `prepare:add`, `prepare:remove` y `prepare:restore`. `followPrepared` sigue `inputPath` y `replacesPath` como `followConversion` (`main/matchingStore.ts`) y nunca lanza.
- [ ] **Step 7: Conectar.** En `main/index.ts`, `join(app.getPath('userData'), 'prepare.json')`, el registro y la llamada a `followPrepared` tras convertir. Los cambios emiten `broadcast('prepare:changed', null)`. En `preload/index.ts`, `prepare` con `onChanged` como `gridReviews`. En `R/test/api.ts`, un doble con `list: async () => ({})`, `add: async (_p, tracks) => tracks`, `remove: async () => []`, `restore: async () => true` y `onChanged: () => () => {}`.
- [ ] **Step 8: Verificación de la tarea**, con los tres ficheros de test. PASS.
- [ ] **Step 9: Commit** con las rutas exactas. Título: `Keep a prepare list per DJ program`

---

### Task 2: La fila del árbol y la lista abierta

**Files:**
- Create: `R/lib/prepare.ts`, `R/hooks/usePreparedLists.ts`, `R/test/prepare.ts`
- Modify: `R/lib/toReview.ts` (exportar `reviewableByPath` y `rowsByContent`), `R/hooks/useSourceBrowser.ts` (~241-440), `R/lib/playlistView.ts:198`, `R/components/SourceTree.tsx` (~568-680, 805-855), `R/App.tsx` (~1339, 7494, 7516), los 8 `R/i18n/locales/*.json`
- Test: `R/lib/prepare.test.ts`, `R/hooks/useSourceBrowser.test.tsx`, `R/components/SourceTree.test.tsx`, `R/App.test.tsx`

**Interfaces:**
- Consumes: todo `shared/prepare.ts` y `window.api.prepare` (tarea 1).
- Produces:
  - `preparedEntriesFor(all: readonly SourcePlaylistEntry[], tracks: readonly PreparedTrack[]): SourcePlaylistEntry[]` en `R/lib/prepare.ts`.
  - `usePreparedLists(): PreparedLists` en `R/hooks/usePreparedLists.ts`.
  - Opción `preparedLists?: PreparedLists` de `useSourceBrowser`, y campo `prepared: SourcePlaylistEntry[]` de `SourceBrowser`, vacío mientras no se haya leído la colección.
  - `fakePrepare(initial?: PreparedLists): Api['prepare'] & { lists: () => PreparedLists }` en `R/test/prepare.ts`, un doble con memoria que aplica las funciones de `shared/prepare.ts` y avisa a `onChanged`.
  - En `App.tsx`, `const inPrepare = browser.playlist?.id === PREPARE_ID && similarTo === null`.
  - Texto `sources.prepare`.

- [ ] **Step 1: Tests de `preparedEntriesFor` que fallan**

```ts
it('lists the tracks in the order they went in, as the library holds them', ...)
  // all [c, a, b], tracks [b, a] → rutas ['/m/b.flac', '/m/a.flac'], las mismas filas de all
it('leaves out a track the library no longer has', ...)
  // tracks [a, gone] → 1 fila
it('finds a relocated track by its id', ...)
  // all [{ contentId: 'engine:1', path: '/nas/a.flac' }], tracks [a] → ['/nas/a.flac']
it('never shows a track of another library that shares the id', ...)
  // all [{ contentId: 'engine:1', path: '/other/z.flac' }], tracks [a] → []
it('lists once a track two entries lead to', ...)
```

- [ ] **Step 2: Tests del hook que fallan** (`useSourceBrowser.test.tsx`, `describe('Prepare')`, con las lecturas de `describe` de To review)

```ts
it('adds Prepare right below To review, counting its tracks', ...)
  // ids de tree.slice(0, 4) toEqual [ALL_TRACKS_ID, RECENTLY_ADDED_ID, TO_REVIEW_ID, PREPARE_ID]
  // tree[3] toEqual { id: PREPARE_ID, name: 'sources.prepare', kind: 'playlist', count: 2 }
it('draws no Prepare while it is empty', ...)
it('shows each program only its own list', ...)
  // preparedLists { traktor: [a] }, fuente rekordbox: sin PREPARE_ID
it('stops counting a track deleted from the program', ...)
  // 2 en la lista, 1 en la colección: count 1. Ninguna: sin fila
it('opens Prepare in its own order without asking the program for it', ...)
  // entries en orden de entrada; playlist no llamado con PREPARE_ID
it('keeps Prepare in the player', ...)
  // player: true → la fila sigue en el árbol y sigue abierta
it('goes back to the starting playlist without a notice when Prepare empties', ...)
  // playlist.id toBe ALL_TRACKS_ID; onPlaylistGone no llamado
it('keeps Prepare open while the collection is read again from scratch', ...)
  // removeQueries de All tracks con Prepare abierta: playlist.id sigue PREPARE_ID
```

- [ ] **Step 3: Tests del árbol y de App que fallan**

```ts
// SourceTree.test.tsx
it('draws Prepare with its icon and its count, and never renames, drags or moves it', ...)
  // 'source-node-prepare-icon' presente; `source-node-count-${PREPARE_ID}` con texto '4'
  // sin draggable; un nodo arrastrado encima no marca data-drop-target ni llama a onMove
// App.test.tsx, describe('Prepare')
it.each(['Lista', 'the player'])('opens Prepare in %s as any playlist, with no reorder on its rows', ...)
  // titles() en orden de entrada; expectNoReorderLine()
it('never offers Prepare among the playlists to add a track to', ...)
  // `track-menu-playlist-${PREPARE_ID}` ausente
```

- [ ] **Step 4: Lanzar los cuatro ficheros.** Se espera FAIL en lo nuevo y PASS en lo anterior.
- [ ] **Step 5: Implementar `R/lib/prepare.ts` y `usePreparedLists`.** La regla de reconocer es la de `samePrepared`, buscada por ruta y después por `contentId` con los índices de `toReview.ts`, sin recorrer la colección por pista. El hook copia `useReplacedTracks`.
- [ ] **Step 6: Implementar en `useSourceBrowser`.** Leer «Todas las pistas» también cuando la lista del programa tenga pistas, con o sin decks, y extender a Preparación las reglas de `onlyCounted` y de releer al abrir. Preparación no pasa por `keepOpenRows`: lo quitado se va al momento.
- [ ] **Step 7: Implementar el dibujo y las exclusiones.** `PREPARE_ID` entra en `listsCollection`, en las condiciones de `SourceTree` donde están `recent` y `review`, y en los dos filtros de `App.tsx`. Icono `ListPlus` de 13 px en `text-fg-faint`. Añadir `prepare: fakePrepare()` a `setApi` de `App.test.tsx`.
- [ ] **Step 8: Añadir `sources.prepare`**

| es | en | ca | de | fr | it | pt-BR | ja |
|---|---|---|---|---|---|---|---|
| Preparación | Prepare | Preparació | Vorbereitung | Préparation | Preparazione | Preparação | 準備 |

- [ ] **Step 9: Verificación de la tarea**, sumando `src/renderer/src/lib/toReview.test.ts`, `src/renderer/src/lib/playlistView.test.ts` y `src/renderer/src/i18n/keys.test.ts`. PASS.
- [ ] **Step 10: Commit.** Título: `Show the prepare list in the tree and open it as a playlist`

---

### Task 3: Mandar pistas con P y con el clic derecho

**Files:**
- Modify: `shared/shortcutDefaults.ts`, `R/lib/commands.ts`, `R/hooks/useKeyboardShortcuts.ts` (~99), `R/components/TrackContextMenu.tsx` (~676), `R/App.tsx` (`offerUndo` ~5984, `renderTrackMenu` ~7570, `getCommands` ~8010, `useKeyboardShortcuts` ~8368), los 8 locales
- Test: `shared/shortcutDefaults.test.ts`, `R/hooks/useKeyboardShortcuts.test.tsx`, `R/lib/commands.test.ts`, `R/components/TrackContextMenu.test.tsx`, `R/App.test.tsx`

**Interfaces:**
- Consumes: `window.api.prepare`, `preparedEntriesFor`, `fakePrepare`, `inPrepare`.
- Produces:
  - Atajo `{ id: 'add-to-prepare', chord: ['p'], scope: 'track-list' }`.
  - `withoutCommand(bindings: Map<string, Chord>, id: string): Map<string, Chord>` en `shared/shortcutDefaults.ts`, una copia con ese comando sin tecla.
  - `CommandDeps.prepareSelected: (() => void) | null`. Con `null` el comando `add-to-prepare` (grupo `library`) no se registra.
  - Prop `prepare?: { inside: boolean; shortcut: string; onPick: () => void }` de `TrackContextMenu`.
  - En `App.tsx`: `preparedOf(t: TrackItem): PreparedTrack`, `prepareTargets(rowKey: string | null): TrackItem[]`, `sendToPrepare(program: DjProgram, tracks: PreparedTrack[], titleOf: (t: PreparedTrack) => string): Promise<void>`, y `offerUndo(message: string, undo: () => void, key?: string): void`.

- [ ] **Step 1: Tests de la tecla que fallan**

```ts
// shortcutDefaults.test.ts, describe('the prepare key')
const b = resolveBindings()
it('sends to Prepare from a row, in Lista and in the player', () => {
  expect(matchChord(b, ['p'], false, ['track-list'])).toBe('add-to-prepare')
  expect(matchChord(b, ['p'], false, ['track-list', 'player'])).toBe('add-to-prepare')
})
it('keeps P trimming with the focus inside the trim section', () => {
  expect(matchChord(b, ['p'], false, ['trim', 'editor'])).toBe('trim-end-forward')
  expect(matchChord(b, ['p'], false, null)).toBe('trim-end-forward')
})
it('gives P back to the trim on a row where there is no Prepare', () => {
  expect(matchChord(withoutCommand(b, 'add-to-prepare'), ['p'], false, ['track-list'])).toBe('trim-end-forward')
})
it('is no conflict with the trim key in Settings', () => {
  expect(findConflicts(b)).toEqual([])
})
// useKeyboardShortcuts.test.tsx
it('sends once for a held P', ...)
  // fila enfocada con data-shortcut-scope="track-list"; P y tres P con repeat: run llamado 1 vez
// commands.test.ts
it('offers Add to Prepare in the palette only in a DJ program', ...)
  // prepareSelected null: sin comando. Función: enabled con selección y grupo 'library'
```

- [ ] **Step 2: Tests del menú y de App que fallan**

```ts
// TrackContextMenu.test.tsx
it.each([false, true])('puts Add to Prepare right above Add to playlist, with its key (multi %s)', ...)
  // 'track-menu-prepare' justo antes de 'track-menu-add-to'; 'track-menu-prepare-key' con texto 'P'
it('has no Prepare entry where the view has no program', ...)
// App.test.tsx, describe('Prepare')
it.each(['Lista', 'the player'])('sends the focused row to Prepare with one press of P in %s', ...)
  // P en Alpha: fila del árbol con cifra '1'; aviso con i18n.t('notices.prepared', { title: 'Alpha' })
it('sends the whole selection in the order on screen', ...)
  // orden por título descendente, tres filas: lists().rekordbox con rutas c, b, a; aviso preparedMany count 3
it('sends the focused row alone when it is not in the selection', ...)
it('says it was already there, without Undo or a second copy', ...)
  // aviso alreadyPrepared sin 'app-notice-action'; cifra '1'
it('leaves the first press its Undo when P is pressed again by mistake', ...)
  // tras dos P el aviso de alta sigue; su Deshacer deja la lista vacía
it('counts only the new ones of a mix', ...)
  // Alpha ya dentro, van Alpha y Bravo: aviso prepared con 'Bravo'; cifra '2'
it('takes out only what the gesture added on Undo', ...)
  // tras la mezcla, Deshacer: queda Alpha
it('keeps one notice for a run of presses', ...)
  // P en Alpha y P en Bravo: un solo 'app-notice', el de Bravo
it('undoes in the program it was sent in after changing tab', ...)
it('does the same from the right-click menu', ...)
  // con una y con tres pistas, mismas aserciones de cifra y aviso
it('tells when the list could not be kept', ...)
  // add devuelve null: 'app-error' con notices.prepareFailed
it.each(['tracks', 'appleMusic'])('has neither the entry nor the key in %s, and P still trims', ...)
  // claimKeys({ 'trim-end-forward': trim }) y liberar al final: P en la fila llama a trim; prepare.add no se llama
```

- [ ] **Step 3: Lanzarlos.** Se espera FAIL en lo nuevo.
- [ ] **Step 4: Implementar atajo, comando y repetición.** Una P mantenida hace `preventDefault` y nada más. En `App.tsx`, `useKeyboardShortcuts` recibe `sourceProgram === null ? withoutCommand(bindings, 'add-to-prepare') : bindings`, memorizado.
- [ ] **Step 5: Implementar el envío en `App.tsx`.** `preparedOf` toma `contentId` y ruta de `playlistScope.contentOf` y `rowPathOf`, también con la colección en solo lectura. `prepareTargets` sigue la regla de `menuTargets` y ordena como `visibleTracks`; la tecla le pasa la fila enfocada y la paleta `null`, que es la selección. `sendToPrepare` avisa según lo que devuelve `add`, con la clave `prepare` en el alta y `prepare-already` en «ya estaba».
- [ ] **Step 6: Implementar la entrada del menú.** Con `inside: false` dice `commands.addToPrepare` y lleva la tecla. Sale con cualquier `sourceProgram`, también en Traktor de solo lectura.
- [ ] **Step 7: Añadir los textos**

| Clave | es | en | ca | de |
|---|---|---|---|---|
| `commands.addToPrepare` | Añadir a Preparación | Add to Prepare | Afegir a Preparació | Zu Vorbereitung hinzufügen |
| `notices.prepared` | {{title}} está en Preparación | {{title}} is in Prepare | {{title}} és a Preparació | {{title}} ist in Vorbereitung |
| `notices.preparedMany_one` | {{count}} pista está en Preparación | {{count}} track is in Prepare | {{count}} pista és a Preparació | {{count}} Track ist in Vorbereitung |
| `notices.preparedMany_other` | {{count}} pistas están en Preparación | {{count}} tracks are in Prepare | {{count}} pistes són a Preparació | {{count}} Tracks sind in Vorbereitung |
| `notices.alreadyPrepared` | Ya estaba en Preparación | Already in Prepare | Ja era a Preparació | Schon in Vorbereitung |
| `notices.prepareFailed` | No se ha podido guardar Preparación | Prepare could not be saved | No s'ha pogut desar Preparació | Vorbereitung konnte nicht gespeichert werden |

| Clave | fr | it | pt-BR | ja |
|---|---|---|---|---|
| `commands.addToPrepare` | Ajouter à Préparation | Aggiungi a Preparazione | Adicionar à Preparação | 準備に追加 |
| `notices.prepared` | {{title}} est dans Préparation | {{title}} è in Preparazione | {{title}} está em Preparação | {{title}} を準備に追加しました |
| `notices.preparedMany_one` | {{count}} morceau est dans Préparation | {{count}} brano è in Preparazione | {{count}} faixa está em Preparação | {{count}} トラックを準備に追加しました |
| `notices.preparedMany_other` | {{count}} morceaux sont dans Préparation | {{count}} brani sono in Preparazione | {{count}} faixas estão em Preparação | {{count}} トラックを準備に追加しました |
| `notices.alreadyPrepared` | Déjà dans Préparation | Già in Preparazione | Já estava em Preparação | すでに準備にあります |
| `notices.prepareFailed` | Impossible d'enregistrer Préparation | Impossibile salvare Preparazione | Não foi possível salvar Preparação | 準備を保存できませんでした |

- [ ] **Step 8: Verificación de la tarea**, sumando `src/renderer/src/components/settings/ShortcutsTab.test.tsx` y `src/renderer/src/i18n/`. PASS.
- [ ] **Step 9: Commit.** Título: `Send tracks to the prepare list with P or a right click`

---

### Task 4: Quitar pistas de Preparación

**Files:**
- Modify: `R/App.tsx` (`removeLabel` ~7364, `removeTargets` ~7427, `renderTrackMenu`), `R/components/TrackContextMenu.tsx` (~676, ~870), los 8 locales
- Test: `R/components/TrackContextMenu.test.tsx`, `R/App.test.tsx`

**Interfaces:**
- Consumes: `prepare` de `TrackContextMenu`, `inPrepare`, `preparedOf`, `prepareTargets`, `offerUndo` con clave.
- Produces: `removeFromPrepare(targets: TrackItem[], onRemoved?: () => void): Promise<void>` en `App.tsx`.

- [ ] **Step 1: Tests que fallan**

```ts
// TrackContextMenu.test.tsx
it('says Remove from Prepare inside it, once and with no key', ...)
  // 'track-menu-prepare' con sources.menu.removeFromPrepare; sin 'track-menu-prepare-key' ni 'track-menu-remove'
// App.test.tsx, describe('Prepare')
it.each(['Backspace', 'Delete'])('takes the focused row out with %s and puts it back in its place on Undo', ...)
  // [a, b, c], tecla en Bravo: titles() Alpha, Charlie; aviso unprepared 'Bravo'; Deshacer: Alpha, Bravo, Charlie
it('takes several out at once without asking', ...)
  // sin 'confirm-message'; aviso unpreparedMany count 2; Deshacer repone el orden
it('takes them out from the menu and from the remove command too', ...)
it('never edits the program while tracks go in and out of Prepare', ...)
  // P, ⌫, Deshacer: editPlaylist no llamado
it('ranks similar tracks over Prepare without offering to take them out of it', ...)
  // con similares abiertos sobre Preparación la entrada es Añadir a Preparación
```

- [ ] **Step 2: Lanzarlos.** Se espera FAIL.
- [ ] **Step 3: Implementar.** `removeTargets` y la entrada con `inside: true` llaman a `removeFromPrepare`, que llama a `onRemoved` para que la selección pase a la fila vecina. El aviso usa la clave `prepare` y su Deshacer llama a `restore` con el programa de entonces. `removeLabel` dice `sources.menu.removeFromPrepare` cuando `inPrepare`. En esa vista no se pasa `onStartSession`: main no conoce la lista y la sesión saldría vacía.
- [ ] **Step 4: Añadir los textos**

| Clave | es | en | ca | de |
|---|---|---|---|---|
| `sources.menu.removeFromPrepare` | Quitar de Preparación | Remove from Prepare | Treure de Preparació | Aus Vorbereitung entfernen |
| `notices.unprepared` | {{title}} ya no está en Preparación | {{title}} is no longer in Prepare | {{title}} ja no és a Preparació | {{title}} ist nicht mehr in Vorbereitung |
| `notices.unpreparedMany_one` | {{count}} pista ya no está en Preparación | {{count}} track is no longer in Prepare | {{count}} pista ja no és a Preparació | {{count}} Track ist nicht mehr in Vorbereitung |
| `notices.unpreparedMany_other` | {{count}} pistas ya no están en Preparación | {{count}} tracks are no longer in Prepare | {{count}} pistes ja no són a Preparació | {{count}} Tracks sind nicht mehr in Vorbereitung |

| Clave | fr | it | pt-BR | ja |
|---|---|---|---|---|
| `sources.menu.removeFromPrepare` | Retirer de Préparation | Togli da Preparazione | Remover de Preparação | 準備から削除 |
| `notices.unprepared` | {{title}} n'est plus dans Préparation | {{title}} non è più in Preparazione | {{title}} não está mais em Preparação | {{title}} を準備から削除しました |
| `notices.unpreparedMany_one` | {{count}} morceau n'est plus dans Préparation | {{count}} brano non è più in Preparazione | {{count}} faixa não está mais em Preparação | {{count}} トラックを準備から削除しました |
| `notices.unpreparedMany_other` | {{count}} morceaux ne sont plus dans Préparation | {{count}} brani non sono più in Preparazione | {{count}} faixas não estão mais em Preparação | {{count}} トラックを準備から削除しました |

- [ ] **Step 5: Verificación de la tarea**, sumando `src/renderer/src/i18n/`. PASS.
- [ ] **Step 6: Commit.** Título: `Take tracks out of the prepare list with undo`

---

### Task 5: Soltar pistas sobre la fila

**Files:**
- Modify: `R/components/SourceTree.tsx` (~590, 671-690), `R/components/SidebarPanel.tsx`, `R/App.tsx` (`dropOnRekordbox` ~6999)
- Test: `R/components/SourceTree.test.tsx`, `R/App.test.tsx`

**Interfaces:**
- Consumes: `sendToPrepare`, `preparedEntriesFor`, `readAllTracksOf` de `useSourceBrowser`.
- Produces:
  - Prop `prepare?: PrepareNode` de `SourceTree` y `SidebarPanel`, exportada desde `SourceTree.tsx`:

```ts
export interface PrepareNode {
  onDropTracks: (files: File[]) => void
}
```

  - `droppedRefs(playlistId: string, files: File[]): PlaylistTrackRef[]` en `App.tsx`, sacada de `dropOnRekordbox` sin cambiar lo que hace. Vacía cuando las filas son de la propia lista abierta.

- [ ] **Step 1: Tests que fallan**

```ts
// SourceTree.test.tsx
it('takes tracks dropped on Prepare, even in a library Surco cannot write', ...)
  // sin edit y con prepare: dragOver marca data-drop-target y 'source-drop-count' '+1'; drop llama a onDropTracks una vez y nunca a edit.onDropTracks
// App.test.tsx, describe('Prepare')
it('adds the dragged rows as P does', ...)
  // dos filas sobre `source-node-${PREPARE_ID}`: cifra sube 2, aviso preparedMany count 2, editPlaylist no llamado
it('leaves its own rows alone when they are dropped back on it', ...)
  // sin aviso y sin llamada a prepare.add
it('keeps out a Finder file the library does not have, and tells', ...)
  // /m/x.wav fuera de la colección: cifra igual; 'rekordbox-edit-notice' con sources.edit.notInCollection count 1
it('lets in a Finder file the library has', ...)
```

- [ ] **Step 2: Lanzarlos.** Se espera FAIL.
- [ ] **Step 3: Sacar `droppedRefs`** y lanzar los tests de soltar que ya existen en `App.test.tsx`. PASS sin tocar ninguno.
- [ ] **Step 4: Implementar el destino.** Las pistas con `contentId` del programa entran tal cual. El resto se cruza con «Todas las pistas» (`queryClient.ensureQueryData`) y lo que no está se cuenta con el texto `notInCollection` del prefijo del programa. Se pasa `prepare` con cualquier `sourceProgram`.
- [ ] **Step 5: Verificación de la tarea.** PASS.
- [ ] **Step 6: Commit.** Título: `Drop tracks on the prepare list`

---

### Task 6: Guardar como playlist y vaciar

**Files:**
- Modify: `R/components/SourceTree.tsx` (menú, ~745-770 y ~1206-1224), `R/App.tsx`, los 8 locales
- Test: `R/components/SourceTree.test.tsx`, `R/App.test.tsx`

**Interfaces:**
- Consumes: `PrepareNode` (tarea 5), `browser.prepared`, `usePreparedLists`, `offerUndo` con clave, `editRekordbox`.
- Produces: `PrepareNode` gana dos campos:

```ts
  // Sin él, la biblioteca es de solo lectura y el menú solo ofrece Vaciar.
  onSave?: (name: string) => void
  onEmpty: () => void
```

- [ ] **Step 1: Tests del árbol que fallan**

```ts
it('offers only Save as playlist and Empty on Prepare', ...)
  // testids del menú toEqual ['source-tree-save-prepare', 'source-tree-empty-prepare']
it('offers only Empty where the library cannot be written', ...)
it('says crate in Serato', ...)
  // edit.crates: texto sources.tree.savePrepareCrate
it('names the playlist in the same empty field as a new one', ...)
  // 'source-tree-name' con foco y valor ''; 'Viernes' y Enter: onSave('Viernes'), edit.onCreate no llamado
it('writes nothing and keeps the list when the name is left empty', ...)
  // Enter vacío, Escape y blur vacío: onSave y onEmpty no llamados
it('moves the focus to the next row once Prepare is emptied', ...)
```

- [ ] **Step 2: Tests de App que fallan**

```ts
it.each(DJ_PROGRAMS)('saves Prepare at the root of %s in its order and empties it', ...)
  // editPlaylist llamado con ({ kind: 'create', parentId: 'root', name: 'Viernes', folder: false,
  //   tracks: [{ contentId, paths: [path] }, ...] }, 'Viernes'), en orden de entrada; fila ausente
it('fills it again on Undo and leaves the saved playlist alone', ...)
  // aviso prepareEmptied; Deshacer: misma lista y orden; editPlaylist sigue en 1 llamada
it('empties it too when the program is open and the playlist waits in its queue', ...)
  // { applied: false, queued: true, opId: 'q1' }
it('keeps Prepare when the program refuses the playlist', ...)
  // { applied: false, reason: 'bad-name' }: la cifra no cambia y no hay aviso prepareEmptied
it('keeps a track sent while the playlist was being written', ...)
  // P en Charlie antes de resolver editPlaylist: después queda solo Charlie
it('empties without asking and fills it again on Undo', ...)
```

- [ ] **Step 3: Lanzarlos.** Se espera FAIL.
- [ ] **Step 4: Implementar el menú.** «Guardar» usa `startCreating('root', false, { name: '', onName: prepare.onSave })`. El traslado del foco de «Ocultar» se saca a una función del componente y lo usan las dos entradas. Las dos siguen el estilo de las filas del menú, sin rojo: Vaciar tiene Deshacer.
- [ ] **Step 5: Implementar en `App.tsx`.** Guardar manda `browser.prepared` y, si el programa la escribe o la encola, quita de la lista las pistas que había al confirmar el nombre, incluidas las que ya no están en la biblioteca. Vaciar quita todas. Los dos ofrecen el mismo Deshacer con `restore`. `onSave` solo se pasa con `editableSource`.
- [ ] **Step 6: Añadir los textos**

| Clave | es | en | ca | de |
|---|---|---|---|---|
| `sources.tree.savePrepare` | Guardar como playlist | Save as playlist | Desar com a playlist | Als Playlist speichern |
| `sources.tree.savePrepareCrate` | Guardar como crate | Save as crate | Desar com a crate | Als Crate speichern |
| `sources.tree.emptyPrepare` | Vaciar | Empty | Buidar | Leeren |
| `notices.prepareEmptied` | Preparación vacía | Prepare emptied | Preparació buida | Vorbereitung geleert |

| Clave | fr | it | pt-BR | ja |
|---|---|---|---|---|
| `sources.tree.savePrepare` | Enregistrer comme playlist | Salva come playlist | Salvar como playlist | プレイリストとして保存 |
| `sources.tree.savePrepareCrate` | Enregistrer comme crate | Salva come crate | Salvar como crate | クレートとして保存 |
| `sources.tree.emptyPrepare` | Vider | Svuota | Esvaziar | 空にする |
| `notices.prepareEmptied` | Préparation vidée | Preparazione svuotata | Preparação esvaziada | 準備を空にしました |

- [ ] **Step 7: Verificación de la tarea**, sumando `src/renderer/src/i18n/`. PASS.
- [ ] **Step 8: Commit.** Título: `Save the prepare list as a playlist or empty it`

---

### Task 7: La app compilada y el inventario

**Files:**
- Modify: `docs/funcionalidades.md` («Organizar rekordbox desde Surco», ~2877, y la cuenta de comandos con atajo, ~5886)

**Interfaces:**
- Consumes: la función completa.
- Produces: nada para otras tareas.

No se toca el changelog. No hay fichero de cambios sin publicar: `apps/web/src/i18n/changelog/*.json` se escribe al sacar versión (`.claude/commands/release.md`, paso 3). La fecha y la versión de «Última revisión» también las pone ese paso. `docs/guia-diseno.md` no cambia, porque no hay pieza nueva.

- [ ] **Step 1: Preparar la app** con la skill `run-desktop`, compilando con `lockf /tmp/surco-heavy.lock`. Perfil temporal, bibliotecas copiadas fuera, `rekordboxDbPath` inexistente salvo que apunte a la copia, y `hiddenSources: ['appleMusic']` escrito antes de arrancar. La app no debe activarse ni robar el escritorio.
- [ ] **Step 2: Gestos reales** en Lista y en el Reproductor: P con una y con varias, clic derecho, arrastre sobre la fila, ⌫, Guardar, Vaciar y cada Deshacer. Cerrar y abrir: la lista sigue. Con el foco dentro de Recorte, P mueve el corte.
- [ ] **Step 3: Mirarlo** con recortes a 3×, en oscuro y claro, en italiano y alemán, con el árbol al ancho mínimo y en densidad normal y compacta. La cifra acaba en el borde como las de encima, y ni la fila ni el menú cambian de tamaño al pasar de 9 a 10 pistas. Si algo falla, se arregla en la tarea dueña con su test y su commit.
- [ ] **Step 4: Escribir el inventario.** Un apartado «**Lista de preparación**» con el estilo de los vecinos (qué hace, dónde sale, límites y evidencia `fichero:símbolo`): lista de Surco por programa en `prepare.json`, P, menú y arrastre, Guardar y Vaciar con Deshacer, y que no está en Apple Music ni en Pistas. Volver a contar los comandos con atajo en `SHORTCUT_DEFAULTS` y corregir la cifra.
- [ ] **Step 5: Commit** de `docs/funcionalidades.md`. Título: `List the prepare list in the feature inventory`
